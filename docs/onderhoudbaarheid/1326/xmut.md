# #1326 T7 — cross-slice veld-mutaties gereduceerd (xmut)

## Wat

Scan `scan-store-state.md` telde ~56 directe cross-slice veld-mutaties in slice-bestanden
(bijvoorbeeld `librarySlice` die `s.project.companyId/companyName/modifiedAt` schrijft, 11×).
De gedeelde veld-logica is verplaatst uit de slices naar helpers in `src/state/` (buiten
`src/state/slices/`), zodat een slice alleen nog zijn eigen velden beschreven krijgt via
een gedeelde helper. Gedrag is ongewijzigd: elke helper kopieert exact de oorspronkelijke
mutatie (zelfde velden, zelfde volgorde, zelfde `new Date().toISOString()`).

## Voor / na

Gemeten met de nieuwe poort in `scripts/verify-store-boundaries.mjs` (detecteert in slice-units:
directe write `s.<veld> = …`, `set({ <veld>: … })`, `Object.assign(s.<veld>, …)`, `delete s.<veld>`,
`++`/`--` op `s.<veld>`, waarbij `<veld>` een top-level key van een andere slice is):

| | aantal cross-slice veld-writes in slice-units |
|---|---|
| **voor** (base `a80ee1a20` = origin/main bij start) | **98** (15 bestanden; scan telde ~56 individuele veld-mutaties) |
| **na** (branch `chore/1326-xmut`) | **0** — `verify:store-boundaries` groen: 22 slice-units zonder cross-slice veld-mutaties |

Verdeling "voor" per schrijver-bestand: librarySlice 24, documentSlice 16, taskSlice 11,
projectSlice 7, resourceSlice 5, historySlice 5, fileSlice/exportImport 5, structureSlice 4,
scheduleSlice 4, fileSlice/saveFlow 4, gridTransaction 4, selectionSlice 3,
schedulingProfileSlice 3, uiSlice 2, fileSlice/index 1.
Per eigenaar: ui 33, project 18, viewRows 8, resourceLoadResult 7, view 6, taskTypesVisible 6,
resources 3, tasks 2, knownTargetFingerprint 2, ifcLiteralCalendarIds 2, calendar 2, calendars 2,
selectedTaskIds 1, scheduleShift 1, recordedDates 1, isDirty 1, baselines 1, autoSaveToFile 1,
activeTaskId 1.

## Nieuwe / uitgebreide helpers in `src/state/`

| helper | eigenaar-veld(en) | gebruik |
|---|---|---|
| `projectCompanyBinding.ts` (nieuw) | `project.companyId/companyName/modifiedAt` | `bindProjectCompany`, `clearProjectCompany`, `renameBoundProjectCompany` — o.a. de 11 librarySlice→project-mutaties |
| `uiFields.ts` (nieuw) | `ui.*` | `setPendingPhaseAssignmentQuestion`, `setSelectionAnchor`, `rememberSelectionAnchor`, `setGridActiveRowKey`, `setSavingBeforeClose`, `setPendingFormatNotice`, `setShowScheduleShiftPanel`, `applyUiPatch` |
| `documentScopedUi.ts` (nieuw) | `ui.*` + `scheduleShift` | `resetDocumentScopedUI` (was 12 resets in documentSlice) |
| `collectionFields.ts` (nieuw) | `tasks/resources/calendars/baselines/recordedDates` | `replaceTasks`, `replaceResources`, `appendResource`, `replaceCalendars`, `appendCalendar`, `replaceBaselines`, `assignRecordedDates` |
| `viewRows.ts` | `viewRows`, `resourceLoadResult` | `setViewRows`, `setResourceLoadResult`, `applyDerivedResults` |
| `viewArrangement.ts` | `view.group/sort/zoom` | `pruneViewGroupSort`, `clampViewZoom`, `applyViewPatch` |
| `projectPatch.ts` | `project.statusDate/modifiedAt`, `taskTypesVisible`, `knownTargetFingerprint`, `isDirty`, `autoSaveToFile` | `touchProjectStatusDate`, `setTaskTypesVisible`, `clearKnownTargetFingerprint`, `clearProjectDirty`, `setProjectAutoSave` |
| `syncProjectCalendar.ts` | `project.calendarId`, `calendar` | `setProjectCalendarId`, `promoteCalendarToProject`, `resetProjectCalendarCache` |
| `scheduleShift.ts` | `scheduleShift`, `ui.notifications` | `clearScheduleShift`, `dismissScheduleShiftNotification` |
| `schedulingProfileDraft.ts` | `project.schedulingProfile/schedulingOptions/modifiedAt` | `applySchedulingProfileToProject` |
| `selectionAfterRowChange.ts` | `selectedTaskIds`, `activeTaskId` | `selectSingleTask` |
| `savedLiteralCalendars.ts` | `ifcLiteralCalendarIds` | `mergeProjectLiteralCalendarIds` |
| `documentActivation.ts` | `ui.showLibraryLinkDialog/libraryRefreshNotice` + derived results | `applyActivationSignals`, `applyActivationResults`, `clearLibraryBoundarySignals` |

Round 2 voegde toe:

| helper | veld(en) | gebruik |
|---|---|---|
| `savedWriteStamp.ts` (nieuw) | `filePath/fileHandle/siteFileId/siteFileVersion/fileFormat/autoSaveToFile`, `ifcSource/xerImportMetadata/xerSourceArchive/xerSourceProjectId/ifcxReferences/foreignSourceMark`, `project.ifcSchemaUnconfirmed`, `knownTargetFingerprint` | `applySaveDestination`, `applyPreparedSourceStamp` — o.a. de 17 saveFlow-writes |
| `collectionFields.ts` | `tasks/resources/calendars` per index | `replaceTaskAt`, `assignTaskTimeAt`, `assignTaskStatusAt`, `replaceResourceAt`, `assignResourceLibraryOriginAt`, `replaceCalendarAt` |
| `layoutView.ts` | `taskGridSurfaces` | `setTaskGridSurface` |
| `projectPatch.ts` | `knownTargetFingerprint` | `setKnownTargetFingerprint` |

## Poort (verify:store-boundaries)

`scripts/verify-store-boundaries.mjs` scant nu ook alle slice-units
(`src/state/slices/**` + `src/state/gridTransaction.ts`): elke write op een top-level veld
van een andere slice wordt gemeld ("gedeelde veld-logica hoort in de owning slice of een
helper in src/state/"). Een gedeelde helper buiten `src/state/slices/` mag het veld wel muteren.

Round 2 (review PR #1525) maakte de walk scherper:

- **geïndexeerde writes**: de walk daalt nu door `s.<veld>[idx]…` heen (element access),
  dus `s.resources[idx].libraryOrigin = …` en `Object.assign(s.tasks[i].time, …)` worden gevolgd;
- **drafts naar same-file lokale functies**: een draft-root die als argument wordt doorgegeven
  aan een lokale functie van hetzelfde bestand (bijv. `grid → applyCellEdits`) bindt
  transitief de corresponding parameter als draft-root;
- **alleen `StoreRuntime.mutate`**: een `.mutate(...)`-call telt alleen als drafttransactie als
  de receiver een StoreRuntime-gebonden naam is (parameter/property/variabele met
  `StoreRuntime`-annotatie of de eerste parameter van een `AppSliceFactory`-fabriek); een
  ongerelateerde `data.mutate(...)` is geen store-draft.

`tests/planning/check-store-runtime-boundaries.ts` telt nu 21 checks: bovenop de round-1-fixtures
komen een geïndexeerde write in een `StoreRuntime.mutate`-draft (gemeld), een draft die aan een
same-file lokale functie wordt doorgegeven (gemeld) en een `data.mutate`-fixture op een
ongerelateerd object (toegestaan). De round-1 `runtime.mutate`-fixture is getypt als
`StoreRuntime`, zodat de poort alleen echte runtime-transacties herkent.

## Round 2: resterende cross-slice writes (31 gedetecteerd, 0 na fix)

Met de vergrote walk meldde de poort 31 writes in slice-units die round 1 miste
(allemaal via index-toegang of een lokale draft-binding):

| schrijver-bestand | aantal | verplaatst naar |
|---|---|---|
| fileSlice/saveFlow.ts | 17 | `savedWriteStamp.ts` (nieuw: `applySaveDestination`, `applyPreparedSourceStamp`) + `projectPatch.ts` (`setKnownTargetFingerprint`) |
| librarySlice.ts | 8 | `collectionFields.ts` (`replaceResourceAt`, `assignResourceLibraryOriginAt`, `replaceCalendarAt`) |
| scheduleSlice.ts | 2 | `collectionFields.ts` (`assignTaskTimeAt`, `assignTaskStatusAt`) |
| gridTransaction.ts | 2 | `collectionFields.ts` (`replaceTaskAt`) |
| projectSlice.ts | 1 | `collectionFields.ts` (`replaceCalendarAt`) |
| historySlice.ts | 1 | `layoutView.ts` (`setTaskGridSurface`) |

Na de fix: `verify:store-boundaries` groen — 22 slice-units zonder cross-slice veld-mutaties.

## Round 2: `projectTaskTypeRename.ts` dupliceerde catalogs over undo-snapshots

`renameUnusedProjectTaskTypeInState` keyte de renamed-catalogus op de per-snapshot
Immer-proxy- of array-identity: bij 2000 tasks en 30 edits (64 snapshot-slots) entstanden
64 aparte renamed arrays (292 ms, +51,7 MiB). De fix bouwt de renamed catalogus en de
geschiedenis vanaf de originele committed state (`original()` per snapshot/catalogus), zodat
gedeelde catalogs gedeeld blijven en één store-update beide velden publiceert. Meting
(repro: 2000 tasks, 30 edits): distincte catalogusarrays in history 64 → 5 (gelijk aan vóór
de rename), 292 ms → 14 ms, +51,7 MiB → −6,7 MiB. `tests/planning/check-custom-task-types.ts`
controleert de identity-invariant (gedeelde arrays blijven gedeeld; per gedeelde basis hooguit
één renamed array) — met de oude code faalt die check met 45 identity-breaks.

## Verificatie (lokaal, deze worktree, na merge van origin/main + round 2)

- `flock /tmp/ops-zwaar.lock npm run typecheck` — EXIT=0
- `flock /tmp/ops-zwaar.lock npm run verify:store-boundaries` — OK, 22 slice-units zonder cross-slice veld-mutaties (met de round-2 walk: geïndexeerde writes, lokale draft-bindings, alleen StoreRuntime.mutate)
- `flock /tmp/ops-zwaar.lock npm run verify:comments` — OK, geen nieuw commentaar
- `flock /tmp/ops-zwaar.lock npm run verify:cycles` — OK, geen circulaire imports
- `flock /tmp/ops-zwaar.lock npm run verify:conventions` — OK
- `bash tests/planning/run.sh check-store-runtime-boundaries.ts` — GROEN, 21 checks (nieuw: 12 geïndexeerde write, 13 draft-naar-same-file-functie, 14 unrelated data.mutate toegestaan)
- `bash tests/planning/run.sh check-custom-task-types.ts` — GROEN (nieuw: identity-invariant renameUnusedProjectTaskType; oude code faalt hierop)
- `bash tests/planning/run.sh check-store-factory.ts` — GROEN
- `bash tests/planning/run.sh check-store-runtime-isolation.ts` — GROEN
- `bash tests/planning/run.sh check-task-slice.ts` — GROEN
- `bash tests/planning/run.sh check-split-edit-store.ts` — GROEN
- `bash tests/library/run.sh` — GROEN, 14 checks (library-slice 550/550)
