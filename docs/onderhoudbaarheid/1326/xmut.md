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

## Poort (verify:store-boundaries)

`scripts/verify-store-boundaries.mjs` scant nu ook alle slice-units
(`src/state/slices/**` + `src/state/gridTransaction.ts`): elke write op een top-level veld
van een andere slice wordt gemeld ("gedeelde veld-logica hoort in de owning slice of een
helper in src/state/"). Een gedeelde helper buiten `src/state/slices/` mag het veld wel muteren.
`tests/planning/check-store-runtime-boundaries.ts` kreeg drie nieuwe fixtures: directe
cross-slice write melden, `Object.assign` op een cross-slice veld melden, en helper-buiten-de-slices
toestaan.

## Verificatie (lokaal, deze worktree, na merge van origin/main)

- `flock /tmp/ops-zwaar.lock npm run typecheck` — EXIT=0
- `flock /tmp/ops-zwaar.lock npm run verify:store-boundaries` — OK, 22 slice-units zonder cross-slice veld-mutaties
- `flock /tmp/ops-zwaar.lock npm run verify:comments` — OK, geen nieuw commentaar
- `flock /tmp/ops-zwaar.lock npm run verify:cycles` — OK, geen circulaire imports
- `flock /tmp/ops-zwaar.lock npm run verify:conventions` — OK
- `bash tests/planning/run.sh check-store-runtime-boundaries.ts` — GROEN
- `bash tests/planning/run.sh check-store-factory.ts` — GROEN
- `bash tests/planning/run.sh check-store-runtime-isolation.ts` — GROEN
- `bash tests/planning/run.sh check-task-slice.ts` — GROEN
- `bash tests/planning/run.sh check-work-rule-store.ts` — GROEN
- `bash tests/planning/run.sh check-session-history-store.ts` — GROEN
- `bash tests/planning/run.sh check-split-edit-store.ts` — GROEN
