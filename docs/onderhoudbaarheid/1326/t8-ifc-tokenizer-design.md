# T8 — Design-doc: consolidatie van de STEP-tokenizer-lagen in `src/services/ifc/`

**Issue:** #1326 (doorlopende architectuur-entropy-reductie) · **Taak:** T8
**Status:** design-doc, read-only onderzoek — geen `src/`-wijzigingen in deze PR
**Onderzoeksstand:** `origin/main` @ `f1dc65c20` (worktree `chore/1326-t8-ifc-design`)
**Conventie:** codeverwijzingen zijn `pad:regel`, geverifieerd tegen de code op dit commit. Bestandsnamen zijn relatief aan de repo-root.

---

## 0. Samenvatting

De scan van #1326 vond drie parallelle lagen in `src/services/ifc/` die elk STEP/IFC-tekst tokeniseren, elk met eigen kopieën van dezelfde kleine helpers:

| Laag | Bestand(en) | Grootte | Werkt op | Hoofddoel |
|---|---|---|---|---|
| **L1 — string-lezer** | `src/services/ifc/ifcReader.ts` | 3082 regels | `string` | Volledig IFC-bestand lezen naar een `Project` (`readIFC`, :146) |
| **L2 — grammaticascan** | `src/services/ifc/stepFileGrammar.ts` (+ gedeelde lexiconen `stepLexical.ts`, `stepText.ts`, `stepDataSection.ts`) | 594 + 62 + 55 + 102 regels | `string` (char-per-char) en bytes (`new StepFileGrammar(true)`) | Validatie van de ISO-10303-21-grammatica, detectie letterlijke strings, vervroegde gebouwmodel-detectie |
| **L3 — bytes-scanner** | `src/services/ifc/foreign/stepScanner.ts`, `src/services/ifc/foreign/targetModelScan.ts` | 838 + 762 regels | `Uint8Array` (streaming, chunk-gewijs) | Indexeren van externe/doelbestanden in een Worker zonder het hele bestand te parsen; streaming modelscan van doelbestanden |

Daarnaast: twee quasi-identieke worker-runners (`foreign/foreignScanRunner.ts` 166 regels, `saveWorker/ifcSaveWorker.ts` 180 regels) en `foreign/lossCheck.ts` (2932 regels) met **16×** een inline `decodeStepText(unquote(...))`-patroon (:528, :820, :821, :1010, :1282, :2002, :2008, :2013, :2051, :2127, :2238, :2330, :2349, :2875, :2900, :2909) rond een eigen `unquote()` (:2913).

De helpers die per laag gedupliceerd zijn (alle locaties geverifieerd):

| Helper | L1 ifcReader | L2 stepFileGrammar | L3 stepScanner / targetModelScan / lossCheck |
|---|---|---|---|
| `unquote` (apostrof-stripping + `''`→`'`) | `stripQuotes` :978 (76× gebruikt) | — (via `stepLexical`) | `StepIndex.#text` :302-308 (`stepScanner.ts`), `unquote` `lossCheck.ts`:2913 |
| `splitArgs` (komma-gesplitst op diepte 0, quote-veilig) | :917 | — | `splitArgs`/`splitStepArgs` `stepScanner.ts`:402, :406 |
| `skipQuotedOrComment` | :760 (string, `literalStrings`-param) | — (eigen lex-states, wel `stepLexical.skipStepComment`) | `stepScanner.ts`:49 (bytes) en :482 (strict, gooit `StepScanError`) |
| commentaar-strippen | `stripStepComments` :792 | ingebouwde `Lex.Comment` | `stripComments` `stepScanner.ts`:430 |
| char-class helpers (`isWord`, `isSpace`, `isDigit`, upper) | `isWordCode` :753, `isSpaceCode` :756, `startsWithTokenCI` :770 | `upper`/`isUpper`/`isDigit`/`isWordChar` :31-36 | `stepScanner.ts`:28-37; `targetModelScan.ts` `WORD`-tabel :42-45 + `isWord`/`isSpace`/`upper` :56-59 |
| FNV-1a hash-tabel over `IFC_BUILDING_MODEL_TYPES` | alleen `IFC_BUILDING_MODEL_TYPES.has(...)` :158 | `FNV_OFFSET`/`FNV_PRIME`/`MODEL_HASH` :40-48, `wordHash` :97/:231/:259, `isModelWord` :311 | `FNV_OFFSET`/`FNV_PRIME`/`MODEL_HASH` `targetModelScan.ts`:46-54, `typeHash` :122/:483/:689, `isModelType` :61 |
| `decodeStepText` | import + re-export :1, :976 | — | import `stepScanner.ts`:1, `lossCheck.ts`:106, `targetForeignScan.ts`:12 |

Wat al **wel** canoniek is (de consolidatie is hier al voor een groot deel doorgevoerd): het lexicon van STEP-strings en de tekst-decodering:

- `src/services/ifc/stepLexical.ts` (62 regels): `StepStringState`, `stepString`, `stepStringEnd`, `skipStepComment`, `unescapeStepQuotes`, `isStepControl` — gebruikt door L1 (:1), L2 (`stepFileGrammar.ts`:1, `stepDataSection.ts`:2) en L3 (`targetModelScan.ts`:1).
- `src/services/ifc/stepText.ts` (55 regels): `decodeStepText`, `stepTextIsValid` — gebruikt door L1 (:30, re-export :976), L3 (`stepScanner.ts`:1, `lossCheck.ts`:106).
- `src/services/ifc/stepDataSection.ts` (102 regels): `STEP_HEADER`, `startsWithStepHeader`, `StepDataSectionFinder` — gebruikt door L1 (:31) en L3 (`targetModelScan.ts`:3).
- `src/services/ifc/ifcBuildingModelTypes.ts` (394 regels, gegenereerd door `scripts/ifc-product-types.py`): de ene bron van `IFC_BUILDING_MODEL_TYPES`.

De resterende duplicatie zit in de ** glue** rond dat lexicon: unquote, splitArgs, skipQuotedOrComment, char-classes, de FNV-tabel, de worker-runners en het lossCheck-patroon.

---

## 1. Laag 1 — `ifcReader.ts`: de string-lezer (eigen planningbestand openen)

**Wat de laag doet.** `readIFC(content, labels, options)` (:146) is de hoofdingang voor het openen van een eigen IFC-bestand: integriteitscontrole (`assertIfcIntegrity` :126 — kop `ISO-10303-21;` en terminator `END-ISO-10303-21;`), dan `stepFileGrammar(content)` (:154) voor validatie/letterlijke-string-detectie/gebouwmodel-vlag, dan `parseSTEP` (:867) die de `DATA;`-sectie lokaliseert (`indexOfDataSection` :892 → `indexOfStepDataSection`), commentaar stript (`stripStepComments` :792) en entiteiten leest (`readEntity` :811) met eigen `skipQuotedOrComment` (:760), en splitst op `splitArgs` (:917). Daarna: gebouwmodel-weigering via `IFC_BUILDING_MODEL_TYPES.has` (:158), string-decodering (`decodeEntityStrings` :948 → `decodeQuotedSegments` :957 → `decodeStepText(unescapeStepQuotes(...))` :964), en extractie van project/taken/kalenders/etc. Ook `readFileSchemaName` (:894, grammar op :896) en `readSchedulingProfile` (:2970, grammar op :2971) gebruiken dezelfde twee functies.

**Gedupliceerde helpers in deze laag.**
- Char-constanten `CH_*` :744-752 + `isWordCode` :753 + `isSpaceCode` :756 — `isWordCode`/`isSpaceCode` hebben dezelfde semantiek als `stepScanner.isWord`/`isStepSpaceChar` (:15-37); de twee AFWIJKENDE predikaten — `stepScanner.isUpperWord` (alleen hoofdletters) en `stepFileGrammar.isWordChar` (breder token-predikaat incl. `# . - +` etc., :31-36) — zijn géén equivalente checks, zie V6.
- `skipQuotedOrComment(text, i, literalStrings)` :760 — string-variant; delegeert aan canoniek `stepStringEnd`/`skipStepComment`, maar verpakt ze met de `literalStrings`-flag die elders ontbreekt.
- `startsWithTokenCI` :770 / `indexOfCode` :781 — case-insensitive token-zoek met quote/comment-skip.
- `stripStepComments` :792 — eigen commentaar-stripper.
- `splitArgs` :917 — quote-veilig via `skipQuotedOrComment`, met `literalStrings`.
- `stripQuotes` :978 — de `unquote`; 76 aanroepen in dit bestand alleen (o.a. `ifcSlotText` :985, `parseDateFromIFC` :1000, `stringsAreStepEncoded` :939-943).
- `decodeQuotedSegments` :957 — inline unquote+decode per `'`-segment.

**Entropy hier.** De laag is de enige die een volledig `Project` produceert; dat deel is uniek en moet blijven. De duplicatie zit in de tokenizing-glue, niet in de extractie.

## 2. Laag 2 — `stepFileGrammar.ts`: de char-grammatica (validatie + vroege detectie)

**Wat de laag doet.** `StepFileGrammar` (:75) is een char-per-char state machine (`step(c, at)`, `run(content)`, `end(at)`) die een volledig STEP-bestand valideert tegen de ISO-10303-21-grammatica (`Sec`/`P`/`X`/`Ctx`/`W` enums :57-71) en daarbij drie dingen vastlegt: `failed`/`failedAt` (ongeldig), `literalStrings` (OPS-oude letterlijke codering, via `opsApplicationLiteral`/`opsPset`), en `model` — of er een gebouwmodel-type in de data-sectie staat. Daarvoor bouwt hij een **FNV-1a hash-tabel** over `IFC_BUILDING_MODEL_TYPES` (`FNV_OFFSET`/`FNV_PRIME`/`MODEL_HASH` :40-48) en hasht elk woord on-the-fly (`wordHash` :97, `wordChar` :259) met `isModelWord()` :311 als filter (`MODEL_HASH[wordHash & 0xffff]` + `Set.has` als confirmatie). Factory: `stepFileGrammar(content)` :589.

**Gebruikers.** L1 (`ifcReader.ts`:154, :896, :2971). L3-streaming scanner (`targetModelScan.ts`:110 — `new StepFileGrammar(true)`, bytes-mode met BOM-afhandeling :107-119).

**Gedupliceerde helpers in deze laag.**
- Char-classes `upper`/`isUpper`/`isDigit`/`isWordChar` :31-36 — derde kopie (na L1, L3).
- De FNV-tabel :40-48 — exacte kopie van `targetModelScan.ts`:46-54 (zelfde constants, zelfde lus, zelfde `h & 0xffff`-index). `ifcReader` gebruikt ondertussen zonder hash gewoon `Set.has` (:158) — drie implementaties van "is dit een gebouwmodel-type".

## 3. Laag 3 — `foreign/stepScanner.ts` + `foreign/targetModelScan.ts`: de bytes-scanner (Worker, streaming)

**Wat de laag doet.**
- `scanStep(bytes): StepIndex` (`stepScanner.ts`:521) — een single-pass scanner over `Uint8Array` die chunks (`kop`/`data`/`entiteit`/`staart`) indexeert met `Int32Array`-offsets, type-namen internt, refs (`#id`) en out-args bijhoudt, en per entiteit de args splitst. Levert `StepIndex` (:95) met lazy accessors: `type` :156, `argTokens` :204, `tokenText` :206 → `#text` :302-308 (unquote + `decodeStepText` :306, met `literalText` :268/#literal :311 die de codering per stuk afleidt uit `IFCOWNERHISTORY`/`IFCAPPLICATION`).
- `TargetModelScanner` (`targetModelScan.ts`:73) — streaming modelscan van een doelbestand in chunks (`push(chunk)` :127), met `TargetSource` (`next`/`seek`/`close`) voor terugspoelen; eigen entiteit-lus (`Ent` enum :69) met **een tweede FNV-tabel** (:46-54) en `isModelType` :61. Bebedt óók een `StepFileGrammar(true)` (:110) voor kop-validatie en `StepDataSectionFinder` (:111-112). Exports: `targetScanPush` :719, `driveTargetScan` :724, `scanTargetBlob` :744, `scanTargetBytes` :754.
- `foreignScan.ts` (254 regels) combineert `scanStep` + `classify` tot een Worker-overdraagbaar resultaat; `targetForeignScan.ts` (238 regels) drive-t de doelscan via de worker (`withScanWorker` :208) met synchrone terugval (`onMain` :202-206) — bij `ForeignScanFailure` wordt de scan **opnieuw in de hoofdthread** gedaan (:210-212), zodat de uitkomst altijd die van de synchrone weg is.

**Gedupliceerde helpers in deze laag.**
- Char-classes `isWord`/`isSpace`/`isUpperWord`/`isDigit` :28-37 (bytes-variant), plus `WORD`-tabel + `isWord`/`isSpace`/`upper` in `targetModelScan.ts`:42-59 — vierde/vijfde kopie.
- `skipQuotedOrComment` :49 (bytes, quote-pair scanning, gooit niet) en `skipQuotedOrCommentStrict` :482 (gooit `StepScanError`) — semantisch verwant aan L1 :760 maar zonder `literalStrings`/STEP-escape-state-machine.
- `skipBlank` :40 / `skipBlankStrict` :507 — wit+commentaar-skip.
- `splitArgs` :406 (+ export `splitStepArgs` :402) — eigen quote-pair `inString`-logica, geen `literalStrings`.
- `stripComments` :430 — eigen commentaar-stripper op string.
- `#text` :302-308 — de derde `unquote`+`decodeStepText` inline (:306).
- FNV-tabel :46-54 — kopie van L2 :40-48.

## 4. De worker-runners (twee quasi-identieke ~160-regel patronen)

Beide runners delen alléén de request-mechanics: maak een module-Worker (`new Worker(new URL(...), { type: 'module' })`) als `Worker` bestaat, wacht op een `started`-bericht binnen een start-timeout, stel per verzoek een rekentimeout in, en handel responses af via `onmessage`/`onerror`/`onmessageerror` + `postMessage`-try/catch.
Terminatie- en fallback-beleid zijn per-runner apart (zie V7): de scan-runner terminate't zijn worker in `finally` en valt bij transport-falen terug op synchrone berekening; de save-runner hergebruikt zijn worker na een geslaagde plain IFC-write (`startedOnce`), terminate't bij `onmessageerror` en propageert de transport-fout (`ifcSaveWorker.ts:138-139`), en valt alléén bij in aanmerking komende startup-falen terug.

| | `foreign/foreignScanRunner.ts` (166) | `saveWorker/ifcSaveWorker.ts` (180) |
|---|---|---|
| API | `withScanWorker(opts, work, fallback)` :73, `runForeignScan` :164 | `createIfcSaveWorker(opts)` :38 → `{ compute, classifyIfcx, dispose }` |
| Levensduur | één Worker per scan, verzoeken 1-voor-1 (`session.outcome/opened/step`) | persistent Worker, seriële `tail`-queue, `AbortSignal` |
| Start-timeout | `FOREIGN_SCAN_START_TIMEOUT_MS` 3 s :37 | `IFC_SAVE_START_TIMEOUT_MS` 10 s :11 |
| Per-verzoek timeout | `timeoutMs` (default 120 s) | `ifcSaveTimeoutMs(job)` (60 s + 1 s/MiB merge-bron) |
| Fouttypen | `ForeignScanFailure` (inhoudelijk → géén terugval), `ScanWorkerUnavailable` (transport → terugval) | `IfcSaveWorkerError` codes (`not-started`/`timeout`/`crashed`/`transport`/`disposed`), `IfcSaveWorkerNotStarted` → terugval, behalve `workerOnly`-jobs (merge na start, ifcx-writer) |
| Terugval | `fallback()` — zelfde functies in hoofdthread | `computeIfcOutputHere(job)` |

Gedeelde structuur (request-mechanics alléén): `started`-handshake, `arm()`-timeout-wissel, `fail()`/`reject`, `postMessage`-try/catch, cleanup van luisteraars. `terminate()` is géén gedeelde structuur — het is per-runner beleid (scan: in `finally`; save: hergebruik na plain write, terminate bij `onmessageerror`), zie §4/V7. Verschillend (ontwerp, zie §6): levensduur, seriïsatie, abort, worker-only jobs.

## 5. `lossCheck.ts` — de 16× inline decode-patroon

`foreign/lossCheck.ts` (2932 regels) is de verliesbewaking van de merge-writer (#804 fase 1b). Het importeert al canoniek `decodeStepText`/`stepTextIsValid` uit `../stepText` (:106) en `splitStepArgs` uit `stepScanner`, maar heeft een **eigen `unquote`** (:2913-2917: trim → apostrof-strip → `''`→`'`, lege string bij non-quote) en roept daarom **16×** inline `decodeStepText(unquote(...))` aan (:528, :820, :821, :1010, :1282, :2002, :2008, :2013, :2051, :2127, :2238, :2330, :2349, :2875, :2900, :2909). Semantisch is dit `stripQuotes` (L1 :978) + `decodeStepText` — met één expres verschil: `unquote` geeft non-quote → `''` waar `stripQuotes` de bare input ongewijzigd laat (zie V2) — en de `stepScanner.#text`-variant (:302-308) plus `literalText`: drie implementaties van "token → leesbare tekst", elk met eigen bare-token-gedrag op zijn call site.

## 6. Feature-flag- en worker-grenzen: ontwerp, geen entropy

Dit is bewust **geen** consolidatiedoel:

- **Flag `ifcForeignContent`** (`src/utils/featureFlags.ts`:30, `ifcForeignContentEnabled` :109): gate voor de hele L3-bytes-route (openen van bestanden met gebouwmodel/vreemde inhoud, #804). De app neemt de flag-beslissing op het entrypoint: `readOptionsFor(featureFlags)` (`src/services/formatRegistry.ts`:28) levert `{ ifcBytes: ifcForeignContentEnabled(featureFlags) }` als `FormatReadOptions`, en de IFC-format-lezer `IFC_FORMAT.read` (`formatRegistry.ts`:97-102) routeert bij `opts.ifcBytes` + bytes naar de bytes-route (`readIfcViaBytesRoute` :105-110) en anders naar de string-lezer (`readIFCWithXerReconstruction`; `readIfcFromText` :112-117 encodeert tekst op de bytes-route eerst naar bytes). De bytes-route roept daarna zelf de string-lezer aan op de geselecteerde planningstekst: `ifcBytesRoute.ts` decodeert `readerText = new TextDecoder('utf-8').decode(readerBytes(bytes, scan))` (:102) en leest daarmee `readIFCWithXerReconstruction(readerText, …)` (:115) — L3 omhult L1; het zijn geen wederzijds exclusieve flag-routes. Headless entrypoint staat los: `src/core/index.ts` `openIfcBytes` (:75) roept `readIfcBytes` direct aan (:88, met `createWorker: () => null`) zonder de app-instelling te raadplegen. De flag-beslisboom (`ifcForeignGuard.ts`) is bewuste productlogica en mag qua *flag-route* niet "geconsolideerd" worden; `openDocumentFor.ts`:44 (`oneTabPerFile` :43) is een aparte regel (één tab per bestand), geen flag-beslissing.
- **Flag `ifcx`** (`featureFlags.ts`:86, `ifcxEnabled` :113): het `ifcx/`-formaat (`ifcxReader.ts` etc.) is een ánder formaat (geen STEP-tokenizer); zijn eigen parser hoort niet in deze consolidatie.
- **Worker-grenzen**: de synchrone terugval in `foreignScanRunner.ts` (docblock :1-16, §4.13 van het ontwerp) en de re-compute van `ForeignScanFailure` in `targetForeignScan.ts`:210-212 zijn ontwerp: zelfde code in Worker en hoofdthread, één Worker per scan, geen geheugen vast na afloop. De *duplicatie van het runner-skelet* is wél entropy (§7, voorstel W), de worker/fallback-grens zelf niet.
- **String vs bytes**: L1 werkt op `string`, L3 op `Uint8Array` (300 MB in ~6 s, `IFC_FOREIGN_SCAN_MAX_BYTES` `foreignScan.ts`:20). Dat verschil is performance-ontwerp, geen entropy; wél entropy is dat de *zelfde* string-helpers (unquote/splitArgs/char-classes) in beide werelden apart zijn geïmplementeerd.

## 7. Consolidatie-voorstel, gerangschikt op risico (laag → hoog)

Alle voorstellen zijn puur intern in `src/services/ifc/`; geen publieke API, geen flag- of worker-grens raakt. Per voorstel: canonieke module, seams, dekkende tests.

### V1 (laag risico) — Één FNV/model-type-check naast de gegenereerde set
**Wat:** verplaats `FNV_OFFSET`/`FNV_PRIME` en de `MODEL_HASH`-bouw van `stepFileGrammar.ts`:40-48 én `targetModelScan.ts`:46-54 naar `ifcBuildingModelTypes.ts` (of een kleine nieuwe `stepModelTypes.ts` ernaast — niet hand-editbaar, dus liever in de script-gegenereerde file via `scripts/ifc-product-types.py`, óf in een handgeschreven module die de set importeert). Exporteer `isBuildingModelTypeName(word: string)` (Set-lookup) en `createModelTypeHashFilter(): (hash: number, length: number, text: () => string) => boolean` voor de streaming-grammatica.
**Seams:** `StepFileGrammar.isModelWord` :311 en `targetModelScan.isModelType` :61 delegeren; `ifcReader.ts`:158 en `foreignScan.ts`:174/`elementLinks.ts`:39 schakelen over op `isBuildingModelTypeName` (Set-gebaseerd, geen hash — gedrag identiek).
**Dekking:** `tests/planning/check-ifc-target-model-scan.ts` (corpus-pariteit: scanner zegt "model" precies als `readIFC` weigert — 1-5 in de header), `check-ifc-building-model-guard.ts`, `check-ifc-lexical-boundaries.ts`.

### V2 (laag risico) — Eén gedeelde apostrof-verwijdering + unescaping; bare-token-gedrag blijft per call site
**Wat:** definieer in `stepLexical.ts` (of `stepText.ts`) alléén de gedeelde operatie: apostroffen eraf + `''`→`'` (unescaping) van een gequote token. Vervang daarmee de unquote-stap in `ifcReader.stripQuotes` :978 (76 aanroepen), `stepScanner.#text` :302-308 (de `literalText`-conditie :306 blijft lokaal) en `lossCheck.unquote` :2913.
**Wat géén onderdeel van de gedeelde helper is (gedrag behouden):** de retourwaarde voor non-quote input is per call site verschillend en blijft dat. De lezer behoudt zijn pass-through: `stripQuotes` :978-983 geeft een bare token ongewijzigd terug, zodat een bare duur zoals `P1D` via `stripQuotes` naar `parseIfcDuration` :1012 doorstroomt — een lege string zou die duur weggooien. De scanner en de loss check houden hun strikte gequote-token-gedrag op hun eigen call sites: `StepIndex.tokenText` (:206 → `#text` :302-308) geeft voor letterlijke tokens zoals `$` een lege string terug, en `lossCheck.unquote` :2913-2917 doet hetzelfde (non-quote → `''`).
**Seams:** binnen de bestaande quoted-check (non-quote → `''` bij scanner/lossCheck, pass-through bij de lezer) wordt de unquote-stap gedeeld: `StepIndex.#text` wordt `this.#literal(i) ? unquoteQuotedStepToken(token) : decodeStepText(unquoteQuotedStepToken(token))` — merk op dat dit exact de 16 lossCheck-patronen formaliseert als `decodeStepToken(token)`; de bare-token-beslissing zit vóór die aanroep en blijft per call site.
**Dekking:** `check-ifc-step-encoding.ts` (encode/decode round-trip incl. `''`), `check-ifc-lexical-boundaries.ts`, `check-ifc-roundtrip.ts` (volledige write→read), `check-ifc-foreign-pariteit.ts`/`check-ifc-foreign-herleestoets.ts` (lossCheck-gedrag).

### V3 (laag risico, quick win) — Één lokale alias in `lossCheck.ts`
**Wat:** zonder enige import-wijziging: `const decodeToken = (tok: string | undefined) => decodeStepText(unquote(tok));` bovenaan `lossCheck.ts` en de 16 inline aanroepen vervangen. Nul gedragswijziging, 16 regels korter, en het patroon wordt grijpbaar voor V2.
**Dekking:** alle `check-ifc-foreign-*` merge/loss-proeven (m.n. `check-ifc-foreign-telling-verschil.ts`, `check-ifc-foreign-pariteit.ts`).

### V4 (middel risico) — `splitArgs` unificeren op één string-implementatie
**Wat:** één `splitStepArgs(argsStr, literalStrings?)` in `stepLexical.ts` (quote-skip via canonieke `stepStringEnd`, diepte-teller, komma-split). Vervang `ifcReader.splitArgs` :917 (heeft al `literalStrings`) en `stepScanner.splitArgs` :406.
**Scanners quote-pair modus blijft expliciet:** de scanner splitst met een quote-pair `inString` zónder escape-state-machine en mag NIET door de default-modus van `stepStringEnd` — op `'a\S\',b',#42` splitst de scanner bij de komma vóór `b`, terwijl de lezer in encoded-modus de apostrof na `\S\` als string-data leest en splitst vóór `#42`. Commentaar-skipping blijft op zijn bestaande stage (de scanner stript commentaar afgezonderlijk op gedecodeerde tekst, `stripComments` :430 — niet ín de splitter; geen van beide bestaande splitters skipped comments zelf). Beide split-resultaten zijn gepind door de parity-blokken in `tests/planning/check-ifc-step-encoding.ts` (toegevoegd in #1486).
**Verwachte split-resultaten (beide pinnen vóór consolidatie):** op `'a\S\',b',#42` geeft de scanner (quote-pair modus) de tokens [`'a\S\'`, `b'`, `#42`] — split bij de komma vóór `b`; de lezer in encoded-modus splitst vóór `#42`. Beide arrays zijn geassert in de parity-blokken van `tests/planning/check-ifc-step-encoding.ts` (geland in #1486).
**Seams:** de `literalStrings`-flag is de seam: L1 passed hem door (:857, :924); de scanner call site (:402) moet expliciet de quote-pair modus selecteren (géén default-modus van `stepStringEnd`), en gebruikt de args daarna via `#text` met per-stuk `literalText`. Gedrag moet per laag identiek blijven.
**Dekking:** scanner-proeven `check-ifc-target-model-scan.ts` (chunk-grootten 1 en 7 bytes, terugspoelen), `check-ifc-foreign-strikt.ts`, `check-ifc-source-slots.ts`, `check-ifc-slotsoorten.ts`; L1-zijde `check-ifc-roundtrip.ts`, `check-ifc-arity.ts`, `check-ifc-legacy-arity.ts`.

### V5 (middel risico) — `skipQuotedOrComment`/`stripComments` op één string-implementatie
**Wat:** canonieke string-variant in `stepLexical.ts` (nu al `skipStepComment` + `stepStringEnd`); `ifcReader.skipQuotedOrComment` :760 en `stripStepComments` :792 delegeren. In de scanner zijn de byte-scan en het commentaar-strippen aparte stappen, geen twee kopieën van één ding: `skipQuotedOrComment` :49/:482 scant bytes, maar `stripComments` :430 is een string-functie — `StepIndex.#rawArgs` :270-288 decodeert eerst het argument-slice als UTF-8 (`this.#utf8.decode(b.subarray(argsStart, argsEnd))` :288) en roept dáárna `stripComments` aan op de gedecodeerde tekst. Houd die scheiding in stand bij consolidatie (byte-scan vs commentaar-strippen op gedecodeerde tekst), in plaats van `stripComments` bij de byte-helpers te groeperen.
**Delimiter-regels die elke string-implementatie moet behouden:** de twee string-implementaties verschillen expres in delimiters. De canonieke `skipStepComment` (`stepLexical.ts`:39) herkent een controle-teken (`isStepControl` :2: `c < 0x20 || c === 0x7f`) tussen `/` en `*` (:42-43) en tussen `*` en `/` (:46-47); de scanner-`stripComments` :430 vereist direct aangrenzende tekens (`c === CH_SLASH && text.charCodeAt(i + 1) === CH_STAR` :446, `text.indexOf('*/', i + 2)` :448). Een gedeelde spec moet beide regels documenteren, niet één ervan uitrollen; anders gedeelde *spec* (docblock) + gedeelde test-fixture.
**Seam:** als de bytes-varianten ooit óók `literalStrings` moeten begrijpen, is dat de seam.
**Dekking:** `check-ifc-lexical-boundaries.ts` (commentaar/string-randen), `check-ifc-target-model-scan.ts` §3 (typenaam in string/commentaar telt niet), `check-ifc-crlf.ts`, `check-ifc-bom-eigen-bestand.ts`.

### V6 (middel risico) — Gedeelde char-class module voor namen, cijfers, case en wit
**Wat:** één `stepCharClasses.ts` (of in `stepLexical.ts`) met alléén de identieke ASCII-checks die lezer en scanner écht delen: naam-teken (`isStepNameChar`: ASCII letter, cijfer, underscore — `ifcReader.isWordCode` :753, `stepScanner.isWord` :28-36, `targetModelScan` `WORD`-tabel :42-46 + `isWord` :57), cijfer (`isStepDigit`), case (`toUpperAscii`/`isUpper`) en wit (`isStepSpaceChar`).
**`isUpperWord` is géén gedeelde check:** `stepScanner.isUpperWord` (:28-36, :586-587) stopt bij een kleine letter en is daarmee strenger dan `isWord` — bij `IfcTask` faalt `isUpperWord` en wijst `isWord` de entiteit af. De scanner houdt dit uppercase-only predikaat als eigen definitie; het wordt NIET met `isWord` samengenomen of door het gedeelde naam-predikaat vervangen. Vervang die kopieën: `ifcReader.ts`:753-756, `stepScanner.ts`:28-39, `targetModelScan.ts`:42-59 (`WORD`-tabel is een geoptimaliseerde byte-variant — mag blijven, maar gedelegeerd aan dezelfde definities of gedocumenteerd als byte-tabel van de canonieke classes).
**Wat expliciet NIET gedeeld wordt:** de grammatica houdt een eigen, breder token-predikaat. `stepFileGrammar.isWordChar` :35-36 telt naast upper/digit/underscore óók `- + . $ * # @ !` mee, zodat `#42` en `.T.` als complete tokens `wordKind` (:266) bereiken. Met het smallere naam-predikaat in de grammatica zouden gewone STEP-referenties en enums breken; met het grammatica-predikaat in de lezer/scanners zou veranderen waar entiteitnamen eindigen. De grammatica houdt dat bredere predikaat expliciet als eigen definitie (bv. `isStepTokenChar`), los van de gedeelde naam/cijfer/case/wit-checks.
**Dekking:** alles onder V1/V4/V5 plus `check-ifc-lexical-boundaries.ts`.

### V7 (hoog risico — alleen na V1-V6, met staging) — Gedeelde worker-runner-skelet: alleen request-mechanics
**Wat:** extraheer alléén de request-mechanics naar één generieke helper, bv. `services/worker/runWithWorkerPort<Req, Res>(opts, port, ask)`: `started`-handshake, start-timeout, per-verzoek timeout en response-afhandeling (`onmessage`/`onerror`/`onmessageerror`, `postMessage`-try/catch). `foreignScanRunner.withScanWorker` :73 en `ifcSaveWorker.createIfcSaveWorker` :38 worden dunne protocol-adapters (hun eigen request/response-types en foutklassen blijven per-runner).
**Wat NIET in de gedeelde helper thuishoort (beleid blijft in de callers):** worker-levensduur en elk fallback-besluit. De scan-runner doet beide zelf: `terminate()` in `finally` (`foreignScanRunner.ts`:154-159) en bij transport-falen de fallback in de hoofdthread (:84, :118-119, :152-153 → `return fallback()` :161). De save-runner hergebruikt zijn persistent Worker na een succesvolle plain IFC-write (`startedOnce` :44, :80, :115) en propageert transport-fouten voor `workerOnly`-jobs (merge ná start, ifcx-writer) in plaats van terug te vallen (:134) — `check-ifc-document-save.ts`:1879-1902 stuurt tijdens "Exporteren → IFC" een message error (:1896 `onmessageerror`) en assert dat het verzoek faalt zónder download (:1902 `browser.downloads.length === 0`). Een generieke transport-fallback in de gedeelde helper zou de writer op de hoofdthread kunnen aanroepen en die gefaalde export omzeilen.
**Seams:** de protocollen (`ForeignScanWorkerRequest/Response` vs `IfcSaveWorkerRequest/Response`), de levensduuren (per-scan vs persistent + `tail`-queue + AbortSignal) en de `workerOnly`-uitzondering in de save-worker zijn ontwerp en blijven per-runner.
**Dekking:** `tests/planning/fakeScanWorker.ts` (modi `ok`/`transport`/`indeling`/`stil`/`gestart-stil`/`laat`/`halverwege`) met `check-ifc-foreign-open.ts` en `check-ifc-foreign-target.ts`; save-zijde `check-ifc-document-save.ts`, `check-ifc-prepared-write.ts`, `check-minute-model-ifc.ts`.

### Wat níet consolideren (expliciet)
- De string-vs-bytes split zelf (L1 vs L3) — performance-ontwerp, zie §6.
- De worker/fallback-grens en de flag-grenzen (`ifcForeignContent`, `ifcx`) — productontwerp, zie §6.
- `ifcBuildingModelTypes.ts` is script-gegenereerd (`scripts/ifc-product-types.py`); wijzigingen gaan via dat script, niet handmatig.
- `ifcx/` (eigen formaat, eigen reader) — buiten scope van de STEP-tokenizer.
- De extractie-logica van `ifcReader` (project/taken/kalenders) en de classificatie van `foreignScan.ts`/`lossCheck.ts` zijn domeinlogica, geen tokenizer-glue.

## 8. Tests die de consolidatie dekken (samenvatting)

| Test | Dekt |
|---|---|
| `tests/planning/check-ifc-roundtrip.ts` | L1 write→read round-trip (unquote/decode/splitArgs/skip) |
| `tests/planning/check-document-contract.ts` | K3-keten: store → `writeIFC` → `readIFC` → recovery (L1 + L2) |
| `tests/planning/check-ifc-target-model-scan.ts` | L3 streaming scanner, corpus-pariteit met `readIFC`, chunk-grootten 1/7 B, FNV/model-detectie (V1) |
| `tests/planning/check-ifc-lexical-boundaries.ts` | `stepLexical`/`stepText` randen (V2, V5, V6) |
| `tests/planning/check-ifc-step-encoding.ts` | encode/decode STEP-tekst incl. `''` (V2) |
| `tests/planning/check-ifc-foreign-*.ts` + `fakeScanWorker.ts` | L3 scanner/classificatie/lossCheck + worker-runners incl. alle fallback-modi (V3, V4, V7) |
| `tests/planning/check-ifc-building-model-guard.ts`, `check-file-ifc-bytes.ts` | model-weigering en bytes-route (V1, §6) |
| `tests/planning/check-ifc-arity.ts`, `check-ifc-legacy-arity.ts`, `check-ifc-crlf.ts`, `check-ifc-bom-eigen-bestand.ts` | arg-split en byte-randen (V4, V5) |

## 9. Bronnen (alle geverifieerd op `f1dc65c20`)

- `src/services/ifc/ifcReader.ts` (:146 `readIFC`, :154/:896/:2971 grammar, :158 model-set, :753-756/:760/:792/:917/:948/:957/:978 glue, :976 re-export, :978-983 `stripQuotes` pass-through, :1012 `parseIfcDuration(stripQuotes(...))`)
- `src/services/ifc/stepLexical.ts` (:2 `isStepControl`, :39-48 `skipStepComment`), `stepText.ts`, `stepDataSection.ts`, `stepFileGrammar.ts` (:32-36 char-classes incl. :35-36 `isWordChar`, :40-48 FNV, :97/:231/:259/:266 `wordKind`/:311/:589), `ifcBuildingModelTypes.ts`
- `src/services/ifc/foreign/stepScanner.ts` (:15-39, :49, :95, :204/:206/:268, :270-288 `#rawArgs` incl. :288 UTF-8-decode + `stripComments`, :302-308, :402/:406, :430/:446/:448 `stripComments`, :482, :521), `targetModelScan.ts` (:42-63, :73, :110-112, :661/:700/:719/:724/:744/:754), `foreignScan.ts` (:20, :164-174), `targetForeignScan.ts` (:186-212), `lossCheck.ts` (:106, 16× `decodeStepText(unquote(` incl. :2913-2917)
- `src/services/ifc/foreign/foreignScanRunner.ts` (:37, :73, :84, :118-119, :152-161 `terminate`/`fallback`, :164), `src/services/ifc/saveWorker/ifcSaveWorker.ts` (:11, :38, :44/:80/:115 `startedOnce`/`workerOnly`, :134)
- `src/utils/featureFlags.ts` (:30 `ifcForeignContent`, :86 `ifcx`, :109, :113)
- App-entrypoint flag-route (§6): `src/services/formatRegistry.ts` (:28 `readOptionsFor`, :97-102 `IFC_FORMAT.read`, :105-110 `readIfcViaBytesRoute`, :112-117 `readIfcFromText`), `src/services/ifc/foreign/ifcBytesRoute.ts` (:67-68 `readIfcBytes`, :102 `readerText`, :115 string-lezer-aanroep), `src/core/index.ts` (:75 `openIfcBytes`, :88 `readIfcBytes`), `src/state/openDocumentFor.ts` (:43-44 `oneTabPerFile`)
- Worker-beleid (§7 V7): `tests/planning/check-ifc-document-save.ts` (:1879-1902 transport-fout tijdens "Exporteren → IFC", :1896 `onmessageerror`, :1902 geen download)
- `tests/planning/`: `check-ifc-roundtrip.ts`, `check-document-contract.ts`, `check-ifc-target-model-scan.ts`, `check-ifc-lexical-boundaries.ts`, `check-ifc-step-encoding.ts`, `fakeScanWorker.ts`, `check-ifc-foreign-*.ts`
