# #1326 T10 (vervolg) — resterende type-only SCCs opruimen (foreign mega-SCC, fileAccess)

**Batch:** T10 vervolg van #1459 (`t10-type-scc.md`). Deze PR breekt de resterende type-only
clusters op `origin/main` `a070898ce`: de fileAccess-barrel-cycli, de ifcx-fields-ster, de zeven
losse 2-cycli, de foreign-kerntype-edges en de fileAccess↔state-brug (`TargetFingerprint`).

## Meetmethode

Zelfde methode als `t10-type-scc.md`: eigen scanner (`/tmp/t10b-scc.mjs`, TS-compiler-API,
`ts.isPartOfTypeNode`): een edge telt als **type-only** als het `import type` / `export type` is
(of `export type {…} from`, via `ExportDeclaration.isTypeOnly`), óf een value-import waarvan alle
namen in het bestand alléén in type-positie gebruikt worden. Tarjan-SCC op de value-graaf
(= wat `verify:cycles` bewaakt) en op de volledige graaf (value + type-only). Scope:
`src/` + `headless/mcp-server/src/` + `integrations/`.

**Round 1 (review #1494) — meetmethode gecorrigeerd naar TS-module-resolutie.** De scanner
(`/tmp/t10b-scc3.mjs`) behandelt sindsdien (a) een `index`-bestand als één knooppunt mét zijn
map-alias (zoals TS module resolution: `@/services/fileAccess` en `…/fileAccess/index` zijn
eenzelfde module), en (b) inline import types `import('…').T` (`ts.isImportTypeNode`) als
type-only edge. De eerste versie telde die twee niet mee en onderschatte daardoor de
fileAccess-cycli (zie de round-1 sectie bij Resultaat).

Baseline (`origin/main` `a070898ce`, 1050 modules, gecorrigeerde scanner): 4627 value-edges,
1537 type-only edges. Value-graaf: **0 SCCs** (DAG — klopt met groene `verify:cycles`,
1148 modules). Volledige graaf: **8 SCCs > 1** (grootste **200** modules, plus zeven 2-SCCs)
en **32 2-cycli**. **Dit is de historische baseline** — round 4 (review #1494) meet
opnieuw tegen de actuele merge-base met main, `a89e4e192` (zie Resultaat en round 4).

## Methode van de fix

Alleen type-only edges gebroken via **leaf-type-modules**: de gedeelde type-declaratie verhuist
naar een nieuwe bladmodule (geen eigen imports uit de SCC), de oorspronkelijke module importeert
 én re-exporteert (`export type … from`) zodat geen enkele externe importer wijzigt, en de
SCC-importers worden naar de leaf geherpoint. Er is geen runtime-gedrag veranderd: de value-graaf
is gedurende de hele batch een DAG gebleven (`verify:cycles` groen, zie verificatie).

## Nieuwe leaf-modules (17)

| Leaf | Bevat (verhuisd uit) |
|---|---|
| `src/services/fileAccess/fileAccessTypes.ts` | `FileFilter, FileRef, SaveTargetFields, OpenedFile, OpenDialogOpts, SaveDialogOpts, SaveTargetCheck, RefuseBeforePlace, FileData, SaveOutcome, PickedSaveTarget` (uit `fileAccess/index.ts`), `RemnantEvent, ReplaceCopyKind, ReplaceCopyLabel` (uit `ownFileReplace.ts`), `ReplaceRecord` (uit `replaceRecords.ts`), `SiteFileInfo, SiteVersionInfo, SiteStorage, SITE_CONFLICT_CODE` (uit `siteHost.ts`) |
| `src/services/ifc/ifcx/fields/documentTargets.ts` | `DocumentWriteSource, DocumentReadTarget` (uit `documentFields.ts`), `PlanningStructure` (uit `structureFields.ts`) |
| `src/services/ifc/ifcx/fields/taskTargets.ts` | `TaskWriteSource, TaskReadTarget` (uit `taskFields.ts`) |
| `src/services/ifc/ifcx/fields/calendarTargets.ts` | `CalendarWriteSource, CalendarReadTarget` (uit `calendarFields.ts`) |
| `src/services/ifc/ifcx/fields/sequenceTargets.ts` | `SequenceWriteSource, SequenceReadTarget, SharedLag` (uit `sequenceFields.ts`) |
| `src/engine/scheduler/cpmResultTypes.ts` | `CPMResult, CPMTaskResult, CpmBackwardFloatTrace, CpmTaskBackwardFloatTrace, CpmProjectEndSource, CpmLateFinishSource, CpmLateStartSource, CpmFreeFloatSource, CPMPlannedFloorTrace, TaskDateDriver, ScheduleErrorCode, ScheduleErrorInfo` (uit `CPMSolver.ts`) |
| `src/engine/scheduler/levelingTypes.ts` | `LevelingResult, LevelingReason, LevelingShift, LevelingIntrinsicOverrun` (uit `ResourceLeveler.ts`) |
| `src/engine/calendar/holidayRules.ts` | `HolidayRule, HolidayDef, HolidaySet` (uit `holidays.ts`) |
| `src/components/layout/Ribbon/ribbonTypes.ts` | `RibbonButtonBinding` (uit `ribbonConfig.tsx`) |
| `src/extensions/extensionHostBinding.ts` | `ExtensionHostBinding` (uit `extensionApi.ts`) |
| `src/services/ifc/foreign/mergePhase2Kind.ts` | `MergePhase2Kind` (uit `mergeWriter.ts`) |
| `src/services/ifc/foreign/outLine.ts` | `OutLine` (uit `lossCheck.ts`) |
| `src/services/ifc/foreign/elementLinkTypes.ts` | `ElementLink, StepElementLink, TaskElementLinks, ElementLinkDirection` (uit `elementLinks.ts`) |
| `src/services/ifc/foreign/sourceSlotsTypes.ts` | `SourcePieceSlots, SourceSlots` (uit `sourceSlots.ts`) |
| `src/services/ifc/foreign/detachedTypes.ts` | `Detached, DetachedObject, DetachedRelation, DetachedPiece, PieceTarget` (uit `detached.ts`) |
| `src/services/xer/xerReadResultTypes.ts` | `XerReadResult` (uit `xerReader.ts`) |
| `src/state/documentContractTypes.ts` | `TargetFingerprint, DocumentFileFormat` (uit `documentContract.ts`) |

## Gebroken cycli (deze PR)

| Cluster | Wat er Cyclisch was | Oplossing |
|---|---|---|
| fileAccess-barrel | `index ⇄ tauriBackend/webBackend/siteBackend/tauriOpenPath/atomicWrite/ownFileReplace/foreignSourceTarget/fileDrop/recentFiles` (alleen type-edges naar de barrel) | barrel-types naar `fileAccessTypes.ts`; alle interne type-imports geherpoint |
| fileAccess replace | `index ⇄ ownFileReplace` (`RemnantEvent`/`RefuseBeforePlace`), `ownFileReplace ⇄ replaceRecords` (`ReplaceRecord`), `ownFileReplace ⇄ tauriBackend` (`RemnantEvent`) | `RemnantEvent`, `ReplaceRecord`, `RefuseBeforePlace` naar de leaf |
| fileAccess site | `siteHost ⇄ superCloudHost` (`SiteFileInfo/SiteStorage/SiteVersionInfo/SITE_CONFLICT_CODE` vs values) | site-types + `SITE_CONFLICT_CODE` naar de leaf; `superCloudHost` importeert van de leaf |
| i18n↔fileAccess | `i18n/replaceCopyName → ownFileReplace` (`ReplaceCopyKind/ReplaceCopyLabel`) | types naar de leaf, i18n herpoint |
| ifcx fields-ster | `documentFields ⇄ {projectSettingsFields, schedulingFields, structureFields}`, `taskFields ⇄ {taskNoteFields, taskScheduleFields, taskSourceFields, structureFields}`, `calendarFields ⇄ calendarSourceFields`, `sequenceFields ⇄ sequenceSourceFields` (ReadTarget/WriteSource-types vs veld-consts) | 4 target-leaves; children importeren van de leaf |
| CPM | `CPMSolver ⇄ scheduleAnalysis` (`CPMResult` etc. vs `computeScheduleResults`) | 12 result-types naar `cpmResultTypes.ts`; `scheduleAnalysis` herpoint |
| Leveling | `ResourceLeveler ⇄ utils/taskDefaults` (`LevelingResult` vs `hasLevelingOutput`) | `levelingTypes.ts`; `taskDefaults` herpoint |
| Holidays | `holidays ⇄ canadianHolidays` (`HolidayDef/Rule/Set` vs `CA_SET`) | `holidayRules.ts`; `canadianHolidays` herpoint |
| Ribbon | `ribbonConfig ⇄ useCommandBinding` (`RibbonButtonBinding` vs `useCommandBinding`) | `ribbonTypes.ts`; `useCommandBinding` herpoint |
| Extensions | `extensionApi ⇄ helpApi` (`ExtensionHostBinding` vs `createHelpApi`) | `extensionHostBinding.ts`; `helpApi` herpoint |
| foreign kern | `lossCheck ⇄ mergeWriter` (`MergePhase2Kind`), `detached → lossCheck` (`OutLine`), `modelReferences → elementLinks` (`ElementLink/TaskElementLinks`), `sourceSlotWrite → sourceSlots` (`SourcePieceSlots`), `ifcSource → {detached, elementLinks, sourceSlots}` | 5 foreign-type-leaves; SCC-importers herpoint |
| xer | `xerMultiProject ⇄ xerReader` (`XerReadResult` vs `assembleXerMultiProjectImport`) | `xerReadResultTypes.ts`; `xerMultiProject` herpoint |
| fileAccess↔state | `fileAccess/{index, knownTargetContent, tauriBackend} → state/documentContract` (`TargetFingerprint`), `state/{versionGuard, ifcxGuard, knownTargetGuard, prepareIfcOutput, fileSlice/*}` → `documentContract` (`TargetFingerprint`/`DocumentFileFormat`) | `state/documentContractTypes.ts`; alle type-imports van die twee namen herpoint |

## Resultaat (gecorrigeerde scanner, na de fix incl. round 1)

| Meting | historisch: `a070898ce` | base `86328cf3d` (merge-base met main) | head `51e633569` |
|---|---|---|---|
| modules (src+headless+integrations) | 1050 | 1091 | 1108 (17 nieuwe leaves) |
| value-edges / type-only edges | 4627 / 1537 | 4805 / 1615 | 4806 / 1647 |
| **value-graaf SCCs** (`verify:cycles`) | **0** | **0** | **0** (1189 modules, OK) |
| **volledige-graaf SCCs > 1** | **8** (200 + 7×2) | **9** (208 + 8×2) | **2** (194 + 1×2) |
| grootste SCC | 200 modules | 208 modules | 194 modules |
| **2-cycli in de volledige graaf** | **32** | **35** | **9** |
| fileAccess-modules in de mega-SCC | 11 | 10 (+ `siteHost`/`superCloudHost` als losse 2-SCC) | 7 (via value-edges naar de barrel — zie round 1) |

Alle zeven losse 2-SCCs (`CPMSolver⇄scheduleAnalysis`, `ResourceLeveler⇄taskDefaults`,
`holidays⇄canadianHolidays`, `siteHost⇄superCloudHost`, `sequenceFields⇄sequenceSourceFields`,
`ribbonConfig⇄useCommandBinding`, `extensionApi⇄helpApi`) zijn opgelost. De directe type-only
barrel-cycli van fileAccess zijn wél doorbroken (round 1), maar de barrel zelf zit nog in de
mega-SCC. Op de merge-base `a89e4e192` vormden `siteHost` en `superCloudHost` dáárnaast een
eigen 2-component (vandaar 10 en niet 12 in de base-kolom). De achtste 2-SCC,
`reportCommon⇄reportTaskScope` (beide type-only), bestaat op **beide** commits en is
pre-existent op main — samen met de mega-SCC geeft dat 9 → 2 SCCs > 1.

### Round 1 (review #1494): de fileAccess-barrel zat wél in de mega-SCC

De eerste scanner telde barrel-edges naar `src/services/fileAccess/index` en naar de alias
`src/services/fileAccess` als twee losse knooppunten, en miste inline import types. Met
TS-module-resolutie (één knooppunt per module) + inline import types mat de reviewer op HEAD
(`d388531be`) één component van **189 modules met 7 fileAccess-modules** — gereproduceerd met
`/tmp/t10b-scc3.mjs` (HEAD: 1 SCC van 189, 6 2-cycli; de 7 fileAccess-modules: `index` (barrel),
`tauriBackend`, `tauriOpenPath`, `replaceRecords`, `ownFileReplace`, `knownTargetContent`,
`foreignSourceTarget`). De oude tabelregel "1 fileAccess-module in de mega-SCC" was dus een
onderschatting.

**Fix (deze round):** de 11 resterende type-only edges naar de barrel in `src/` (10
`import type`-regels + de inline `import()`) zijn geherpoint naar de leaf `fileAccessTypes.ts` —
o.a. `state/documentContract.ts:81` (`RecoveryIfcxMark.modelLocation`
gebruikte inline `import('@/services/fileAccess').FileRef`; nu top-level
`import type { FileRef } from '@/services/fileAccess/fileAccessTypes'`), plus
`utils/devOpenLink.ts`, `state/openDocumentFor.ts`, `state/prepareIfcOutput.ts`,
`state/ifcForeignGuard.ts`, `state/savedLiteralCalendars.ts`, `state/browserSaveNotice.ts`,
`state/slices/fileSlice/index.ts`, `services/actualAutosave/actualAutoSave.ts`,
`services/formatRegistry.ts`, `services/ifc/ifcxModelSession.ts` (en 4 inline type-imports in
`tests/planning/`).

**Hermeting na de fix:** nog steeds 1 SCC van 189 modules met dezelfde 7 fileAccess-modules —
het weghalen van de cited `recoveryPaths -TYPE→ documentContract`-edge verandert de component niet;
de barrel bereikt `documentContract` ook via `foreignSourceTarget`, de IFCX-barrel, `ifcxWriter` en
`documentData`. `recoveryPaths` is dus één van de overlevende terugwegen, niet de enige. De
overlevende paden zijn **value-edges** vanuit SCC-leden naar de barrel — die kunnen niet naar
een type-leaf, omdat de runtime-functies zelf in de barrel wonen:

- `state/ifcxGuard:1` (`saveTargetRef`), `state/knownTargetGuard:1` (`knownTargetContent`),
  `state/ownFileReplace:8` (`replaceHandleWithBytes`, `sourceTargetContent`),
  `state/slices/fileSlice/shared:1`, `state/slices/fileSlice/exportImport:13`,
  `state/slices/fileSlice/saveFlow:1` — alle `→ src/services/fileAccess` (VAL)
- terugweg binnen de component: `fileAccess/index:7 → tauriOpenPath:3 → replaceRecords:12 →
  recoveryPaths:3 -TYPE→ state/documentContract` (`RecoveryIfcxMark`), en vandaar binnen de
  189-SCC terug naar de bovenstaande state-modules.

De value-graaf is ondertussen wél een DAG (`verify:cycles`: 0 SCCs) — de cyclus bestaat alleen
in de volledige (value + type) graaf, via meerdere type-only terugwegen naar `documentContract`;
`recoveryPaths:3 → documentContract` is er één van (de barrel bereikt `documentContract` ook via
`foreignSourceTarget`, de IFCX-barrel, `ifcxWriter` en `documentData`).

### Round 4 (review #1494): hermeting tegen de actuele merge-base

De round-1/3-metingen waren afgezet tegen de toenmalige baseline `a070898ce`; main is
hard opgeschoven (o.a. `fileRef.ts` met `FileRef`/`sameFileRef` uit #1548). Opnieuw
scan (`/tmp/t10b-scc3.mjs`, TS-module-resolutie + inline import types) van de merge-base
`a89e4e192` en van HEAD:

- **merge-base `a89e4e192`:** 1076 modules, 4710 value-edges, 1567 type-only edges; value-graaf
  0 SCCs; volledige graaf **9 SCCs > 1** (200 + 8×2) en **33 2-cycli**.
- **HEAD vóór de round-4 fix:** 1093 modules, 4711 value-edges, 1599 type-only edges; value-graaf
  0 SCCs; volledige graaf **2 SCCs > 1** (190 + `reportCommon`/`reportTaskScope`) en **7 2-cycli**.
- De head had nog één type-only edge naar de fileAccess-barrel:
  `src/services/recovery/recoveryIfcSource.ts:1` (`import type { FileRef } from
  '@/services/fileAccess'` — ingevoerd via main, waar `FileRef` intussen in de leaf
  `fileAccess/fileRef.ts` leeft). **Fix:** geherpoint naar
  `@/services/fileAccess/fileRef`. Hermeting na de fix: 4711 value-edges, 1599 type-only
  edges (de edge is verplaatst naar de leaf, niet verdwenen), 0 type-only barrel-imports in scope, nog steeds 2 SCCs > 1 (190 + 1×2) en 7 2-cycli —
  de barrel blijft in de mega-SCC via de value-edges vanuit `state/` (zie round 1), de
  type-only terugweg is nu helemaal weg.
- De 7 overlevende 2-cycli op HEAD: `reportCommon⇄reportTaskScope`, `documentData⇄documentContract`,
  `importTypes⇄xerSourceArchive`, `appStore⇄gridTransaction`, `documentContract⇄minuteModel`,
  `fileSlice⇄exportImport`, `fileSlice⇄saveFlow` — precies de clusters onder "Resterend".

### Findings round 1 (review 2026-12-05): exacte base/head + RecordedSourceFormat uit de SCC

De reviewer mat de tabel op de toenmalige merge-base `a89e4e192`/`f322780` als stale.
Opnieuw gescand met `/tmp/t10b-scc3.mjs` (TS-module-resolutie: `index`-alias canoniek,
statische imports, re-exports, dynamische imports met string-literal, inline
`import('…').T`; type-only = `import type`/`export type` óf value-import die alléén in
type-positie wordt gebruikt) op de exacte commits:

- **base `86328cf3d`** (merge-base met `origin/main`): 1091 modules, 4805 value-edges,
  1615 type-only edges; value-graaf 0 SCCs; volledige graaf **9 SCCs > 1** (208 + 8×2)
  en **35 2-cycli**.
- **head `51e633569`**: 1108 modules, 4806 value-edges, 1647 type-only edges; value-graaf
  0 SCCs; volledige graaf **2 SCCs > 1** (194 + `reportCommon`/`reportTaskScope`) en
  **9 2-cycli**.

Finding 1 (documentTargets bleef in de mega-SCC): `RecordedSourceFormat` is nu gedefinieerd
naast `RecordedDatesState` in `src/engine/scheduler/recordedDates.ts`;
`src/services/importTypes.ts` exporteert het alleen nog door (`export type { … }`) en
`documentTargets.ts` importeert het van de engine-leaf. Na de fix staat
`documentTargets` niet meer in de SCC. De mega-SCC kromp **PR-breed 208 → 194** (base `86328cf3d`
→ head); de `RecordedSourceFormat`-fix op zichzelf is **198 → 194** (gemeten op `09c5b65ce`, direct
vóór de fix; de 189 in de tussenmeting op `d388531be` is historisch).

De 9 overlevende 2-cycli op head: `reportCommon⇄reportTaskScope`, `documentData⇄documentContract`,
`mergeErrors⇄mergeWriter`, `ifcSaveProtocol⇄mergeRenameWorker`, `importTypes⇄xerSourceArchive`,
`appStore⇄gridTransaction`, `documentContract⇄minuteModel`, `fileSlice⇄exportImport`,
`fileSlice⇄saveFlow` — alle negen waren al aanwezig in de PR-base `86328cf3d` (eigen scan: 35
2-cycli, inclusief deze drie; het historische baseline `a070898ce` gaat aan alle drie vooraf en
`a89e4e192` bevat `reportCommon⇄reportTaskScope` al); de zes die bij de mega-SCC horen mappen op
de clusters onder "Resterend".

## Resterend (gedocumenteerd, expres niet gebroken)

Op head `27eae23fa` (eigen her scan met `/tmp/t10b-scc3.mjs`): **2 SCCs > 1** — een mega-SCC van
**194 modules** plus `reportCommon`/`reportTaskScope` als eigen 2-module-component — en **9 2-cycli**.
De 189-module-count in de tussenmetingen hierboven is **historisch** (gemeten op `d388531be`);
PR-breed kromp de mega-SCC **208 (base `86328cf3d`) → 194 (head)**, waarvan **198 → 194** door de
`RecordedSourceFormat`-fix (gemeten op `09c5b65ce`, direct vóór de fix).

Zes van de negen 2-cycli horen bij de mega-SCC en delen één inhibitiefactor: **recursieve type-clusters
waarin een type van module A een type van module B nodig heeft en omgekeerd**, zodat elke leaf-tussenlaag
de cyclus in stand houdt:

1. `importTypes ⇄ xerSourceArchive ⇄ ifcSource ⇄ ifcWriter ⇄ importTypes` — `ImportResult.ifcSource?: IfcSource`,
   `IfcSource.opened?: WriteIFCInput`, `WriteIFCInput = ImportResult & …`, `XerSourceArchive` refereert
   importTypes-metadata. Een leaf breekt deze recursie niet (leaf→importTypes→ifcSource→leaf). Oplossing
   vergt een refactor van de recursieve type-relaties zelf (bv. `opened` als apart writer-type), niet goedkoop.
2. `documentData ⇄ documentContract ⇄ minuteModel` (`DocumentPayload`) — `DocumentPayload.ifcSource?: IfcSource`
   en `ifcxReferences` binden documentContract aan de foreign/ifcx-laag; verhuizen naar een leaf
   recreëert de cyclus via die references. Zie ook cluster 1.
3. `appStore ⇄ gridTransaction` (`AppState`) — `AppState` is de compositie van alle slice-types
   (`appStoreFactory.ts:29`) en `slices/types` heeft `AppState` nodig voor `AppSliceFactory`; de
   store-kern is inherent cyclisch op type-niveau (zustand-slices ⇄ AppState). De mega-SCC blijft
  eries via `slices/types ⇄ appStore ⇄ appStoreFactory ⇄ slices` plus de bridges
   `slices/types → services/{mcp/contracts, ifcSchemaQuestion, …}`.
4. `fileSlice/{index, saveFlow, exportImport}` (`FileSlice`; met de gecorrigeerde scanner deel van
   de 194-mega-SCC) — `FileSlice` refereert exportImport-types (`ExportResult`, `ExportOptions`, …)
   en exportImport/saveFlow refereren `FileSlice`; intra-slice, lage urgentie.

De **drie overige** overlevende 2-cycli vallen buiten deze clusters:

- `reportCommon ⇄ reportTaskScope` — eigen 2-module-component (niet in de mega-SCC);
  twee type-only edges (`ReportTaskScope` ⇄ `ReportContext`).
- `mergeErrors ⇄ mergeWriter` en `ifcSaveProtocol ⇄ mergeRenameWorker` — de twee
  save-worker/merge-paren, nieuw ten opzichte van main (round 1).

Aanbeveling voor een volgende batch: de state-hub (`slices/types` als UI-type-hub en `AppState`-compositie)
is de grootste resterende bron van type-cycli; dat vraagt een aparte ontwerpstap (bv. UI-types naar
`src/types/view.ts` en een facade voor de store), niet nog meer leaf-modules.

## Verificatie (lokaal, deze worktree)

- SCC-scanner (gecorrigeerd, `/tmp/t10b-scc3.mjs`): tabel hierboven. Findings round 1:
  base `86328cf3d` → 9 SCCs > 1 (208 + 8×2), 35 2-cycli; head `51e633569` → 2 SCCs > 1
  (194 + 1×2), 9 2-cycli, value-SCCs 0 → 0; type-only barrel-imports in scope: 0.
- Findings round 2: scanner opnieuw gedraaid op head `27eae23fa` — 2 SCCs > 1 (194 + 1×2
  `reportCommon`/`reportTaskScope`), 9 2-cycli, value-SCCs 0; dit zijn de actuele cijfers
  in "Resterend" (de 189 aldaar is als historisch gemarkeerd).
- Findings round 3: scanner gedraaid op de PR-base `86328cf3d` (worktree `/tmp/base-86328`) —
  9 SCCs > 1 (208 + 8×2), 35 2-cycli, alle drie de "nieuwe" paren (`reportCommon⇄reportTaskScope`,
  `mergeErrors⇄mergeWriter`, `ifcSaveProtocol⇄mergeRenameWorker`) zitten er al in; de tekst
  nennt nu 208→194 als PR-breed en 198→194 (vanaf `09c5b65ce`) als het RecordedSourceFormat-aandeel.
- `flock npm run verify:cycles` — OK, geen circulaire imports in **1189** modules (head `51e633569`).
- `flock npm run typecheck` — groen (app + tests, round 4, HEAD).
- Round 1: targeted typecheck van de 15 geraakte bestanden onder flock (tijdelijke tsconfig met
  `include` = de geraakte bestanden + de ambient `.d.ts` van `src/`, achtereenvolgens voor `src/`
  en `tests/`) — groen (exit 0).
- `npm run verify:comments` — OK, geen nieuw commentaar in 87 gewijzigde bestanden ten opzichte van `a070898ce`.
- `npm run verify:conventions` / `verify:store-boundaries` / `verify:gantt-boundaries` — OK (exit 0).
- Gerichte planning-checks (alle `EINDOORDEEL planningssuite: GROEN`): `check-document-contract`,
  `check-holidays`, `check-calendar-hours`, `check-ifc-foreign-open`, `check-ifc-own-file-replace`,
  `check-ifc-foreign-target`, `check-ifc-foreign-detached`, `check-ifc-foreign-classify`,
  `check-extension-lifecycle`, `check-cpm-writeback`, `check-ifcx-velden`,
  `check-xer-archive-readmodel`, `check-recorded-times-formats`.
- Round 1: `check-document-contract`, `check-recovery-ifc-source`, `check-site-storage` opnieuw
  gedraaid onder flock — alle `EINDOORDEEL planningssuite: GROEN`.
