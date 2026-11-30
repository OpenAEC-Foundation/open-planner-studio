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

Baseline (`origin/main` `a070898ce`, 1050 modules): 4627 value-edges, 1527 type-only edges.
Value-graaf: **0 SCCs** (DAG — klopt met groene `verify:cycles`, 1148 modules). Volledige graaf:
**9 SCCs > 1** (grootste **145** modules, plus een 3-SCC en zeven 2-SCCs) en **31 2-cycli**.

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

## Resultaat (zelfde scanner, na de fix)

| Meting | voor (`a070898ce`) | na (deze branch) |
|---|---|---|
| modules (src+headless+integrations) | 1050 | 1067 (17 nieuwe leaves) |
| value-edges / type-only edges | 4627 / 1527 | 4628 / 1557 |
| **value-graaf SCCs** (`verify:cycles`) | **0** | **0** (1149 modules, OK) |
| **volledige-graaf SCCs > 1** | **9** (145 + 3 + 7×2) | **2** (127 + 3) |
| grootste SCC | 145 modules | 127 modules |
| **type-only 2-cycli** | **31** | **6** |
| fileAccess-modules in de mega-SCC | 10 | 1 (`foreignSourceTarget`, via ifc/foreign — niet via de barrel) |

Alle zeven losse 2-SCCs (`CPMSolver⇄scheduleAnalysis`, `ResourceLeveler⇄taskDefaults`,
`holidays⇄canadianHolidays`, `siteHost⇄superCloudHost`, `sequenceFields⇄sequenceSourceFields`,
`ribbonConfig⇄useCommandBinding`, `extensionApi⇄helpApi`) zijn opgelost; de hele fileAccess-barrel
en de ifcx-ster evenzo.

## Resterend (gedocumenteerd, expres niet gebroken)

De zes resterende 2-cycli en de 127-mega-SCC delen één inhibitiefactor: **recursieve type-clusters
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
4. `fileSlice/{index, saveFlow, exportImport}` (3-SCC, `FileSlice`) — `FileSlice` refereert
   exportImport-types (`ExportResult`, `ExportOptions`, …) en exportImport/saveFlow refereren `FileSlice`;
   intra-slice, lage urgentie.

Aanbeveling voor een volgende batch: de state-hub (`slices/types` als UI-type-hub en `AppState`-compositie)
is de grootste resterende bron van type-cycli; dat vraagt een aparte ontwerpstap (bv. UI-types naar
`src/types/view.ts` en een facade voor de store), niet nog meer leaf-modules.

## Verificatie (lokaal, deze worktree)

- SCC-scanner: tabel hierboven (SCCs 9 → 2, 2-cycli 31 → 6, value-SCCs 0 → 0).
- `flock npm run verify:cycles` — OK, geen circulaire imports in **1149** modules (baseline: 1148; de 17 nieuwe leaf-modules tellen mee waar ze gebundeld worden).
- `flock npm run typecheck` — groen (app + tests).
- `npm run verify:comments` — OK, geen nieuw commentaar in 76 gewijzigde bestanden.
- `npm run verify:conventions` / `verify:store-boundaries` / `verify:gantt-boundaries` — OK (exit 0).
- Gerichte planning-checks (alle `EINDOORDEEL planningssuite: GROEN`): `check-document-contract`,
  `check-holidays`, `check-calendar-hours`, `check-ifc-foreign-open`, `check-ifc-own-file-replace`,
  `check-ifc-foreign-target`, `check-ifc-foreign-detached`, `check-ifc-foreign-merge-telling`,
  `check-ifc-foreign-classify`, `check-extension-lifecycle`, `check-cpm-writeback`,
  `check-ifcx-velden`, `check-xer-archive-readmodel`, `check-recorded-times-formats`.
