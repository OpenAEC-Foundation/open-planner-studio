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
- Char-constanten `CH_*` :744-752 + `isWordCode` :753 + `isSpaceCode` :756 — zelfde semantiek als `stepScanner.ts`:15-37 en `stepFileGrammar.ts`:31-36.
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

Beide runners implementeren hetzelfde skelet: maak een module-Worker (`new Worker(new URL(...), { type: 'module' })`) als `Worker` bestaat, wacht op een `started`-bericht binnen een start-timeout, stel per verzoek een rekentimeout in, luister naar `onmessage`/`onerror`/`onmessageerror`, `terminate()` in `finally`, en val bij transport-falen terug op synchrone berekening in de hoofdthread.

| | `foreign/foreignScanRunner.ts` (166) | `saveWorker/ifcSaveWorker.ts` (180) |
|---|---|---|
| API | `withScanWorker(opts, work, fallback)` :73, `runForeignScan` :164 | `createIfcSaveWorker(opts)` :38 → `{ compute, classifyIfcx, dispose }` |
| Levensduur | één Worker per scan, verzoeken 1-voor-1 (`session.outcome/opened/step`) | persistent Worker, seriële `tail`-queue, `AbortSignal` |
| Start-timeout | `FOREIGN_SCAN_START_TIMEOUT_MS` 3 s :37 | `IFC_SAVE_START_TIMEOUT_MS` 10 s :11 |
| Per-verzoek timeout | `timeoutMs` (default 120 s) | `ifcSaveTimeoutMs(job)` (60 s + 1 s/MiB merge-bron) |
| Fouttypen | `ForeignScanFailure` (inhoudelijk → géén terugval), `ScanWorkerUnavailable` (transport → terugval) | `IfcSaveWorkerError` codes (`not-started`/`timeout`/`crashed`/`transport`/`disposed`), `IfcSaveWorkerNotStarted` → terugval, behalve `workerOnly`-jobs (merge na start, ifcx-writer) |
| Terugval | `fallback()` — zelfde functies in hoofdthread | `computeIfcOutputHere(job)` |

Gedeelde structuur: `started`-handshake, `arm()`-timeout-wissel, `fail()`/`reject`, `postMessage`-try/catch, cleanup van luisteraars + `terminate`. Verschillend (ontwerp, zie §6): levensduur, seriïsatie, abort, worker-only jobs.

## 5. `lossCheck.ts` — de 16× inline decode-patroon

`foreign/lossCheck.ts` (2932 regels) is de verliesbewaking van de merge-writer (#804 fase 1b). Het importeert al canoniek `decodeStepText`/`stepTextIsValid` uit `../stepText` (:106) en `splitStepArgs` uit `stepScanner`, maar heeft een **eigen `unquote`** (:2913-2917: trim → apostrof-strip → `''`→`'`, lege string bij non-quote) en roept daarom **16×** inline `decodeStepText(unquote(...))` aan (:528, :820, :821, :1010, :1282, :2002, :2008, :2013, :2051, :2127, :2238, :2330, :2349, :2875, :2900, :2909). Semantisch is dit precies `stripQuotes` (L1 :978) + `decodeStepText`, en de `stepScanner.#text`-variant (:302-308) plus `literalText` — drie keer "token → leesbare tekst".

## 6. Feature-flag- en worker-grenzen: ontwerp, geen entropy

Dit is bewust **geen** consolidatiedoel:

- **Flag `ifcForeignContent`** (`src/utils/featureFlags.ts`:30, `ifcForeignContentEnabled` :109): gate voor de hele L3-bytes-route (openen van bestanden met gebouwmodel/vreemde inhoud, #804). De L3-laag bestaat alleen achter deze flag; L1 is de niet-flag route. De twee lagen mogen qua *flag-route* niet "geconsolideerd" worden — de flag-beslisboom (`ifcForeignGuard.ts`, `openDocumentFor.ts`:44) is bewuste productlogica.
- **Flag `ifcx`** (`featureFlags.ts`:86, `ifcxEnabled` :113): het `ifcx/`-formaat (`ifcxReader.ts` etc.) is een ánder formaat (geen STEP-tokenizer); zijn eigen parser hoort niet in deze consolidatie.
- **Worker-grenzen**: de synchrone terugval in `foreignScanRunner.ts` (docblock :1-16, §4.13 van het ontwerp) en de re-compute van `ForeignScanFailure` in `targetForeignScan.ts`:210-212 zijn ontwerp: zelfde code in Worker en hoofdthread, één Worker per scan, geen geheugen vast na afloop. De *duplicatie van het runner-skelet* is wél entropy (§7, voorstel W), de worker/fallback-grens zelf niet.
- **String vs bytes**: L1 werkt op `string`, L3 op `Uint8Array` (300 MB in ~6 s, `IFC_FOREIGN_SCAN_MAX_BYTES` `foreignScan.ts`:20). Dat verschil is performance-ontwerp, geen entropy; wél entropy is dat de *zelfde* string-helpers (unquote/splitArgs/char-classes) in beide werelden apart zijn geïmplementeerd.

## 7. Consolidatie-voorstel, gerangschikt op risico (laag → hoog)

Alle voorstellen zijn puur intern in `src/services/ifc/`; geen publieke API, geen flag- of worker-grens raakt. Per voorstel: canonieke module, seams, dekkende tests.

### V1 (laag risico) — Één FNV/model-type-check naast de gegenereerde set
**Wat:** verplaats `FNV_OFFSET`/`FNV_PRIME` en de `MODEL_HASH`-bouw van `stepFileGrammar.ts`:40-48 én `targetModelScan.ts`:46-54 naar `ifcBuildingModelTypes.ts` (of een kleine nieuwe `stepModelTypes.ts` ernaast — niet hand-editbaar, dus liever in de script-gegenereerde file via `scripts/ifc-product-types.py`, óf in een handgeschreven module die de set importeert). Exporteer `isBuildingModelTypeName(word: string)` (Set-lookup) en `createModelTypeHashFilter(): (hash: number, length: number, text: () => string) => boolean` voor de streaming-grammatica.
**Seams:** `StepFileGrammar.isModelWord` :311 en `targetModelScan.isModelType` :61 delegeren; `ifcReader.ts`:158 en `foreignScan.ts`:174/`elementLinks.ts`:39 schakelen over op `isBuildingModelTypeName` (Set-gebaseerd, geen hash — gedrag identiek).
**Dekking:** `tests/planning/check-ifc-target-model-scan.ts` (corpus-pariteit: scanner zegt "model" precies als `readIFC` weigert — 1-5 in de header), `check-ifc-building-model-guard.ts`, `check-ifc-lexical-boundaries.ts`.

### V2 (laag risico) — Één canonieke `unquoteStepToken`
**Wat:** definieer `unquoteStepToken(token: string | undefined): string` in `stepLexical.ts` (of `stepText.ts`) als de gedeelde semantiek: trim, apostroffen eraf, `''`→`'`, non-quote → `''` (lossCheck-semantiek; `stripQuotes` geeft non-quote ongewijzigd terug — kies één, gedekt door tests). Vervang `ifcReader.stripQuotes` :978 (76 aanroepen), `stepScanner.#text` :302-308 (de unquote-stap; de `literalText`-conditie :306 blijft lokaal), en `lossCheck.unquote` :2913.
**Seams:** `StepIndex.#text` wordt `this.#literal(i) ? unquoteStepToken(token) : decodeStepText(unquoteStepToken(token))` — merk op dat dit exact de 16 lossCheck-patronen formaliseert als `decodeStepToken(token)`.
**Dekking:** `check-ifc-step-encoding.ts` (encode/decode round-trip incl. `''`), `check-ifc-lexical-boundaries.ts`, `check-ifc-roundtrip.ts` (volledige write→read), `check-ifc-foreign-pariteit.ts`/`check-ifc-foreign-herleestoets.ts` (lossCheck-gedrag).

### V3 (laag risico, quick win) — Één lokale alias in `lossCheck.ts`
**Wat:** zonder enige import-wijziging: `const decodeToken = (tok: string | undefined) => decodeStepText(unquote(tok));` bovenaan `lossCheck.ts` en de 16 inline aanroepen vervangen. Nul gedragswijziging, 16 regels korter, en het patroon wordt grijpbaar voor V2.
**Dekking:** alle `check-ifc-foreign-*` merge/loss-proeven (m.n. `check-ifc-foreign-telling-verschil.ts`, `check-ifc-foreign-pariteit.ts`).

### V4 (middel risico) — `splitArgs` unificeren op één string-implementatie
**Wat:** één `splitStepArgs(argsStr, literalStrings?)` in `stepLexical.ts` (quote-skip via canonieke `stepStringEnd`/`skipStepComment`, diepte-teller, komma-split). Vervang `ifcReader.splitArgs` :917 (heeft al `literalStrings`) en `stepScanner.splitArgs` :406 (heeft quote-pair `inString` zónder escape-state-machine — subtiel verschil bij `\'` en letterlijke strings).
**Seams:** de `literalStrings`-flag is de seam: L1 passed hem door (:857, :924), L3's `splitStepArgs` :402 called zonder. Gedrag moet per laag identiek blijven; de scanner gebruikt de args daarna via `#text` met per-stuk `literalText`.
**Dekking:** scanner-proeven `check-ifc-target-model-scan.ts` (chunk-grootten 1 en 7 bytes, terugspoelen), `check-ifc-foreign-strikt.ts`, `check-ifc-source-slots.ts`, `check-ifc-slotsoorten.ts`; L1-zijde `check-ifc-roundtrip.ts`, `check-ifc-arity.ts`, `check-ifc-legacy-arity.ts`.

### V5 (middel risico) — `skipQuotedOrComment`/`stripComments` op één string-implementatie
**Wat:** canonieke string-variant in `stepLexical.ts` (nu al `skipStepComment` + `stepStringEnd`); `ifcReader.skipQuotedOrComment` :760 en `stripStepComments` :792 delegeren; `stepScanner.skipQuotedOrComment` :49/:482 (bytes) en `stripComments` :430 blijven bytes-gebaseerd voor performance, maar met een gedeelde *spec* (docblock) en bij voorkeur een gedeelde test-fixture. Als de bytes-varianten ooit óók `literalStrings` moeten begrijpen, is dat de seam.
**Dekking:** `check-ifc-lexical-boundaries.ts` (commentaar/string-randen), `check-ifc-target-model-scan.ts` §3 (typenaam in string/commentaar telt niet), `check-ifc-crlf.ts`, `check-ifc-bom-eigen-bestand.ts`.

### V6 (middel risico) — Gedeelde char-class module
**Wat:** één `stepCharClasses.ts` (of in `stepLexical.ts`): `isStepWordChar`, `isStepSpaceChar`, `isStepDigit`, `toUpperAscii`. Vervang de vier kopieën: `ifcReader.ts`:753-756, `stepFileGrammar.ts`:31-36, `stepScanner.ts`:28-37, `targetModelScan.ts`:42-59 (`WORD`-tabel is een geoptimaliseerde variant — mag blijven, maar gedelegeerd aan dezelfde definities of gedocumenteerd als byte-tabel van de canonieke classes).
**Dekking:** alles onder V1/V4/V5 plus `check-ifc-lexical-boundaries.ts`.

### V7 (hoog risico — alleen na V1-V6, met staging) — Gedeelde worker-runner-skelet
**Wat:** extraheer het gedeelde skelet (started-handshake, start-timeout, per-verzoek timeout, onerror/onmessageerror, terminate-in-finally, transport-fout → fallback) naar één generieke helper, bv. `services/worker/runWithWorkerPort<Req, Res>(opts, port, ask)`; `foreignScanRunner.withScanWorker` :73 en `ifcSaveWorker.createIfcSaveWorker` :38 worden dunne protocol-adapters (hun eigen request/response-types, foutklassen en fallback-logica blijven).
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

- `src/services/ifc/ifcReader.ts` (:146 `readIFC`, :154/:896/:2971 grammar, :158 model-set, :753-756/:760/:792/:917/:948/:957/:978 glue, :976 re-export)
- `src/services/ifc/stepLexical.ts`, `stepText.ts`, `stepDataSection.ts`, `stepFileGrammar.ts` (:31-48, :97/:231/:259/:311/:589), `ifcBuildingModelTypes.ts`
- `src/services/ifc/foreign/stepScanner.ts` (:15-37, :49, :95, :204/:206/:268, :302-308, :402/:406, :430, :482, :521), `targetModelScan.ts` (:42-63, :73, :110-112, :661/:700/:719/:724/:744/:754), `foreignScan.ts` (:20, :164-174), `targetForeignScan.ts` (:186-212), `lossCheck.ts` (:106, 16× `decodeStepText(unquote(` incl. :2913)
- `src/services/ifc/foreign/foreignScanRunner.ts` (:37, :73, :164), `src/services/ifc/saveWorker/ifcSaveWorker.ts` (:11, :38)
- `src/utils/featureFlags.ts` (:30 `ifcForeignContent`, :86 `ifcx`, :109, :113)
- `tests/planning/`: `check-ifc-roundtrip.ts`, `check-document-contract.ts`, `check-ifc-target-model-scan.ts`, `check-ifc-lexical-boundaries.ts`, `check-ifc-step-encoding.ts`, `fakeScanWorker.ts`, `check-ifc-foreign-*.ts`
