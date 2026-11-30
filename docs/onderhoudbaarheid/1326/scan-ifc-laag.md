# Scan IFC-laag — entropie & duplicatie in `src/services/ifc/`

**Datum:** 2026-06-26
**Scope:** `src/services/ifc/` (reader, writer, `foreign/`, `ifcx/`, `saveWorker/`, `stepFileGrammar`)
**Regels:** alleen echte duplicatie/onlogische spreiding gerapporteerd; feature-flag-grenzen (`ifcx`, `ifcForeignContent`) zijn ontwerpkeuzes en géén entropy.

---

## Top 15bevindingen

### 1. `unquote()` drie keer identiek gedupliceerd — Ernst: Hoog — [BEVESTIGD]

Dezelfde functie staat woordelijk in drie bestanden:

- `src/services/ifc/foreign/lossCheck.ts:2902-2905`
- `src/services/ifc/foreign/mergeWriter.ts:1475-1478`
- `src/services/ifc/foreign/ownGroups.ts:116-119` (variant: met `decodeStepText` erin)

```ts
// identiek in alle drie:
function unquote(token: string | undefined): string {
  const t = (token ?? '').trim();
  return t.startsWith("'") && t.endsWith("'") && t.length >= 2
    ? t.slice(1, -1).replace(/''/g, "'") : '';
}
```

**Refactorvoorstel:** verplaats naar `stepLexical.ts` (of een nieuwe `stepToken.ts`) als `export function unquoteStep(token)`, importeer in alle drie. `ownGroups` kan `decodeStepText(unquoteStep(t))` aanroepen.

---

### 2. `LINE` regex + regel-parse gedupliceerd (`parseLine` vs `parseOutLine`) — Ernst: Hoog — [BEVESTIGD]

- `src/services/ifc/foreign/ownLine.ts:24` — `const LINE = /^#(\d+)=([A-Z0-9_]+)\(([\s\S]*)\);$/` + `parseLine()` (gooit error)
- `src/services/ifc/foreign/lossCheck.ts:297` — identieke `const LINE` + `parseOutLine()` (geeft `undefined`)

Beide gebruiken `splitStepArgs` uit `stepScanner.ts` voor de args. De regex is 100% identiek.

**Refactorvoorstel:** één gedeelde `parseStepLine(text, { strict })` in `stepScanner.ts` (of `ownLine.ts` exporteert en `lossCheck` importeert). `OutLine` en `OwnLine` kunnen op één interface worden genormeerd.

---

### 3. `splitArgs()` gedupliceerd: `ifcReader.ts` vs `stepScanner.ts` — Ernst: Hoog — [BEVESTIGD]

- `src/services/ifc/ifcReader.ts:917-936` — `function splitArgs(argsStr, literalStrings = true)` (string-gebaseerd, gebruikt `skipQuotedOrComment`)
- `src/services/ifc/foreign/stepScanner.ts:402-428` — `function splitArgs(argsStr)` + `export function splitStepArgs()` wrapper (string-gebaseerd, eigen quote-tracking)

Beide splitsen STEP-args op komma's op depth 0, met quote-awareness. De ifcReader-versie is iets eleganter (gebruikt `stepStringEnd`), de stepScanner-versie heeft eigen `inString` state. `splitArgs(` wordt 4× aangeroepen in `ifcReader.ts`.

**Refactorvoorstel:** één implementatie in `stepLexical.ts` of `stepScanner.ts` die beide paden bedient; `ifcReader` importeert `splitStepArgs`.
**Voorwaarde (review #1426 round 2):** de gedeelde tokenizer moet beide string-modi behouden — de encoded-string modus van `ifcReader` (`literalStrings = false`, waarin `\S\` de apostrof-quote verschuift) én de legacy literal-string modus. Voorbeeld dat pariteit moet halen: args `'a\S\',b',42` → in encoded-modus blijft de eerste komma ín de string en is `42` het tweede argument; de scanner splitst bij de verkeerde komma. Voeg hiervoor een parity-case met de verschoven apostrof toe aan de tokenizer-checks.

---

### 4. `skipQuotedOrComment()` in drie varianten — Ernst: Medium — [BEVESTIGD]

- `src/services/ifc/ifcReader.ts:760-766` — string versie, gebruikt `stepStringEnd` + `skipStepComment` uit `stepLexical`
- `src/services/ifc/foreign/stepScanner.ts:49-67` — `Uint8Array` versie, eigen quote-loop (18× `CH_QUOTE` in het bestand)
- `src/services/ifc/foreign/stepScanner.ts:482-499` — `skipQuotedOrCommentStrict`, intern in hetzelfde bestand, **identiek** aan regel 49-67 behalve dat het `throw StepScanError` doet ipv `return n`

**Refactorvoorstel:** één generic implementatie met een `onUnterminated` callback (`'lenient' | 'strict'`). De strict-variant binnen `stepScanner.ts` kan de lenient versie aanroepen en danach throws doen.

---

### 5. `stripComments()` / `stripStepComments()` gedupliceerd — Ernst: Medium — [BEVESTIGD]

- `src/services/ifc/ifcReader.ts:792-809` — `stripStepComments(text, literalStrings)`
- `src/services/ifc/foreign/stepScanner.ts:430-456` — `stripComments(text)`

Beide verwijderen `/* … */` commentaren met quote-awareness. De ifcReader-versie is string-gebaseerd met `skipStepComment`; de stepScanner-versie heeft een eigen inline implementatie (zie ook bevinding 4).

**Refactorvoorstel:** verenig in één module (`stepLexical.ts`), importeer in beide.

---

### 6. FNV-1a hash + `MODEL_HASH` tabel dubbel gebouwd — Ernst: Medium — [BEVESTIGD]

- `src/services/ifc/stepFileGrammar.ts:40-48` — `FNV_OFFSET`, `FNV_PRIME`, `MODEL_HASH` (65536-entry tabel), iteratie over `IFC_BUILDING_MODEL_TYPES`
- `src/services/ifc/foreign/targetModelScan.ts:48-53` — **identieke** code, plus `isModelType()` (regel 61-65) die funct IEL equivalent is aan `stepFileGrammar.wordIs()` + `MODEL_HASH` check (regel 305-313)

**Refactorvoorstel:** exporteer `MODEL_HASH`, `FNV_OFFSET`, `FNV_PRIME`, en een gedeelde `isModelTypeHash(hash, len)` uit één module (bv. `ifcBuildingModelTypes.ts` — die al de bronset bevat). `stepFileGrammar` en `targetModelScan` importeren dan alleen de hash-lookup.

---

### 7. Char-class helpers (`upper`, `isSpace`, `isWord`, `isDigit`) in 4 bestanden — Ernst: Medium — [BEVESTIGD]

- `src/services/ifc/stepFileGrammar.ts:30-34` — `upper`, `isUpper`, `isDigit`, `isWordChar`
- `src/services/ifc/foreign/targetModelScan.ts:56-58` — `upper`, `isWord`, `isSpace` (identieke definities)
- `src/services/ifc/foreign/stepScanner.ts:28-37` — `isWord`, `isSpace`, `isUpperWord`, `isDigit`
- `src/services/ifc/ifcReader.ts:753-757` — `isWordCode`, `isSpaceCode`

**Refactorvoorstel:** verplaats naar `stepLexical.ts` als `stepUpper(c)`, `isStepSpace(c)`, `isStepWord(c)`, `isStepDigit(c)`. Let op: `isWordChar` in stepFileGrammar heeft een bredere set (MINUS, PLUS, DOT, DOLLAR, STAR, HASH, AT, BANG) dan `isWord` in stepScanner — dat is een semantisch verschil (STEP keyword chars vs. word chars), maar de `upper`/`isSpace`/`isDigit` zijn 100% gelijk.

---

### 8. `refsInText()` vs `refsOutsideText()` — twee implementaties van "#id refs buiten quotes" — Ernst: Hoog — [BEVESTIGD]

- `src/services/ifc/foreign/mergeWriter.ts:1450-1473` — `refsInText(text)`: scant een hele regel (`#id=TYPE(...)`) en skipt quotes
- `src/services/ifc/foreign/lossCheck.ts:1384-1415` — `refsOutsideText(token)` + `replaceRefsOutsideText(token, f)`: scant een enkele token, met `replaceRefsOutsideText` als generalized versie

Beide implementeren dezelfde quote-skip-logica (`''` als escape) en `#(\d+)` matching, maar `refsInText` start na `=` (regel-breed) en `refsOutsideText` werkt op arbitrary token. `mergeWriter` importeert `refsOutsideText` uit `lossCheck` (regel 50) maar gebruikt óók zijn eigen `refsInText` (regel 189, 196, 1019).

**Refactorvoorstel:** vervang `refsInText` in mergeWriter door `refsOutsideText(line.text.slice(line.text.indexOf('=') + 1))` of een gedeelde helper in `stepScanner.ts`. De quote-skip-logica is nu 2× geïmplementeerd.

---

### 9. `refOf()`/`refList()` vs `parseRef()`/`parseRefs()` — Ernst: Laag — [BEVESTIGD]

- `src/services/ifc/foreign/ownLine.ts:36-47` — `refOf(token): number` (regex `/^#(\d+)$/`), `refList(token): number[]`
- `src/services/ifc/ifcReader.ts:990-1000` — `parseRef(s): string | null` (regex `/^#(\w+)$/`), `parseRefs(s): string[]` (matchAll `/#(\w+)/g`)

Zelfde operatie, ander returntype (`number` vs `string`). `parseRefs` matcht álle `#id` in een string (ook in lists), `refList` splitst eerst op args.

**Refactorvoorstel:** één `parseStepRef(token): number` in `stepScanner.ts`; `parseRefs` kan `matchAll` + `parseStepRef` gebruiken.

---

### 10. `STEP_HEADER` + `startsWithStepHeader` dubbel definiert — Ernst: Laag — [BEVESTIGD]

- `src/services/ifc/stepDataSection.ts:5-8` — `export const STEP_HEADER = 'ISO-10303-21;'` + `startsWithStepHeader(text, at)`
- `src/core/index.ts:40,120-124` — eigen `const STEP_HEADER = 'ISO-10303-21;'` + `STEP_HEADER_BYTES` + `startsWithStepHeader(bytes)` (Uint8Array versie met BOM/whitespace skip)

**Refactorvoorstel:** de core-versie importeert `STEP_HEADER` uit `stepDataSection.ts` en breidt `startsWithStepHeader` uit met een `Uint8Array` overload (of exporteert een `stepHeaderBytes()`).

---

### 11. Worker-afhandelingspatroon dubbel geïmplementeerd — Ernst: Medium — [BEVESTIGD]

Twee quasi-identieke worker-runners met `started` flag, `onmessage`/`onerror`/`onmessageerror`, timeout/arm, en `terminate` cleanup:

- `src/services/ifc/foreign/foreignScanRunner.ts:87-160` — `withScanWorker()` (166 regels)
- `src/services/ifc/saveWorker/ifcSaveWorker.ts:43-160` — eigen implementatie (180 regels)

Beide hebben: `started`/`startedOnce`, `arm()` met timeout, `postMessage` met `id`, `finally { terminate() }`, error classes (`ScanWorkerUnavailable` vs `IfcSaveWorkerNotStarted`).

**Refactorvoorstel:** extraheer een generieke `runWithWorker<TReq, TRes>(opts, work, fallback)` in een gedeelde module (bv. `src/services/workerPool.ts`) die de transport-laag (start/timeout/message-id/terminate) afhandelt; de twee callers leveren alleen hun request/response types en fallback.

---

### 12. `lossCheck.ts` (2921 regels) — interne patronen herhalen zich — Ernst: Hoog — [BEVESTIGD]

In één bestand:
- 22× aanroep van `unquote(` (eigen lokale kop, zie bevinding 1)
- 16× `decodeStepText(unquote(...))` — dit is een genommerde helper geworden: `const stepText = (tok) => decodeStepText(unquote(tok))`
- 12× `startsWith("'")` inline checks
- 11 `explain*` functies (regel 1833-2650) met gelijkaardige structuur: `explainO1`, `explainImportProvenance`, `explainCodeDefinitions`, `explainOwnMapGrowth`, `explainActiveBaseline`, `explainScope`, `explainTaskPset`, `explainRelation`, `explainMembers`, `explainField`, `explainSettingsMembers` — elk met `O1Context` + `LossDiff` en een `string | false | undefined` return

Grootste functies: `pairOutput` (258 regels, regel 519), `compareOutput` (223 regels, regel 1002), `lossCheck` (134 regels, regel 336), `changedScopes` (95 regels, regel 1441).

**Refactorvoorstel:** (a) `const stepText = (tok: string) => decodeStepText(unquoteStep(tok))` op module-niveau; (b) de `explain*` familie kan via een dispatch-table (`Record<LossDiff['kind'], Explainer>`) in plaats van 11 losse functies met if-chains.

---

### 13. `mergeWriter.ts` (1755 regels) — `prepareIfcWrite` is één 736-regel functie — Ernst: Medium — [BEVESTIGD]

`src/services/ifc/foreign/mergeWriter.ts:368-1104` — `prepareIfcWrite` doet: id-plan, buildLines (met writeIfcMergeLines aanroep), lossCheck aanroep, edits toepassen, assemble, checkMergeOutput, eigen groups, sourceFormPlan, etc. Plus `unchangedPlanningNumberProblem` (88 regels, regel 1359) en `checkedBytes` (56 regels, regel 1213) als geneste helpers.

**Refactorvoorstel:** split in `planMerge()`, `buildMergeLines()`, `applyLossCheck()`, `assembleMerge()`, `validateMerge()` — elk als aparte functie met een `MergeContext` object. De geneste `buildLines` (regel 482-~1100, ~600 regels) is de grootste interna.

---

### 14. `ifcReader.ts` (3082 regels) — eigen STEP-helpers dupliceren `stepScanner`/`stepLexical` — Ernst: Medium — [BEVESTIGD]

- `ifcReader.ts:917` eigen `splitArgs` (zie bevinding 3)
- `ifcReader.ts:760` eigen `skipQuotedOrComment` (zie bevinding 4)
- `ifcReader.ts:792` eigen `stripStepComments` (zie bevinding 5)
- `ifcReader.ts:753-757` eigen `isWordCode`/`isSpaceCode` (zie bevinding 7)
- `ifcReader.ts:978` eigen `stripQuotes` (vergelijkbaar met `unquote`, zie bevinding 1)

Grootste functies: `buildCalendarFromEntity` (236 regels, regel 2299), `extractStructure` (179 regels, regel 1678), `extractAssignments` (152 regels, regel 2627).

**Refactorvoorstel:** importeer de gedeelde helpers uit `stepLexical.ts`/`stepScanner.ts` in plaats van eigen kopieën. `stripQuotes` → `unquoteStep`.

---

### 15. Shim/doorlus-bestanden zonder eigen logica — Ernst: Laag — [BEVESTIGD]

- `src/services/ifc/foreign/foreignScan.worker.ts` (4 regels) — puur doorgeef naar `createForeignScanHandler`
- `src/services/ifc/ifcReadWithXer.ts` (20 regels) — conditionele dynamic import + `readIFC` doorsturen
- `src/services/ifc/foreign/oldOwnHeader.ts` (22 regels) — wrapper rond `../oldOwnHeader.ts` die `scanForeignStep` toevoegt (de root-versie op regel 72 is de echte implementatie)
- `src/services/ifc/saveWorker/ifcSaveWorkerError.ts` (7 regels) — één error class

**Refactorvoorstel:** deze shims zijn verdedigbaar als worker-entrypoints (`*.worker.ts` moeten los staan), maar `ifcReadWithXer.ts` kan worden geïnlined in `formatRegistry.ts` (de enige exporteur) als de conditionele XER-check daar acceptabel is. `foreign/oldOwnHeader.ts` kan blijven als namespace-scheiding, maar de naam suggereert duplicatie — overweeg `foreignStepScan.ts`.

---

## Niet-bevindingen (bewust niet gerapporteerd)

- **Feature-flag-grenzen (`ifcx/`, `ifcForeignContent`)**: dit zijn expliciete ontwerpkeuzes (zie `prepareIfcOutput.ts:32-33`, `featureFlags`), geen entropy.
- **`ifcx/fields/*` KEY_CARRIED patronen**: elk bestand heeft een handmatig bijgehouden `*_KEYS_CARRIED` array, maar dit is een bewuste "carried keys"-lijst per domein — geen duplicatie.
- **`stepFileGrammar` class + `stepFileGrammar()` wrapper**: de wrapper (regel 594-598) is een convenience voor synchrone string-parsing; geen duplicatie.
- **`mspdi/xer/xml parsers** (`mspdiReader.ts`, `xerReader.ts`): géén duplicatie met `stepFileGrammar` gevonden — ze parsen XML/XER, niet STEP. De enige gedeelde patronen zijn generieke datum/duration-parsers, die thuishoren in hun eigen domein.

---

## Samenvatting (max 15 regels)

1. De IFC-laag heeft **drie lagen STEP-tokenizers** (ifcReader, stepScanner, stepFileGrammar/targetModelScan) die elk hun eigen `splitArgs`, `skipQuotedOrComment`, `unquote`, char-helpers en FNV-hash-table dupliceren — dit is de grootste entropiebron.
2. `unquote()` staat 3× identiek, `LINE`-regex 2×, `splitArgs` 2×, `skipQuotedOrComment` 3× (incl. strict-variant in zelfde bestand).
3. `refsInText` (mergeWriter) en `refsOutsideText` (lossCheck) zijn twee implementaties van "#id refs buiten quotes"; mergeWriter gebruikt beide.
4. Worker-afhandeling (`withScanWorker` vs `ifcSaveWorker`) is twee keer ~160 regels quasi-identieke transportcode.
5. `lossCheck.ts` (2921 regels) heeft 16× `decodeStepText(unquote(...))` inline en 11 gelijksoortige `explain*` functies — een `stepText()` helper en een dispatch-table zouden hier Alpen van regels schelen.
6. `mergeWriter.prepareIfcWrite` (736 regels in één functie) en `ifcReader` (3082 regels met eigen STEP-helpers) zijn de twee grootste bestanden; beide profiteren van extractie naar gedeelde modules.
7. Aanbevolen eerste stap: **maak `stepLexical.ts` (of nieuwe `stepToken.ts`) de enige bron van `unquoteStep`, `splitStepArgs`, `skipQuotedOrComment`, `isStepSpace/Word/Digit/Upper`, `parseStepRef`, en `STEP_HEADER`** — dit raakt 8 van de 15 bevindingen tegelijk.
8. Daarna: gedeelde `MODEL_HASH`/`isModelType` uit `ifcBuildingModelTypes.ts`, en een generieke `runWithWorker` voor de twee worker-runners.
