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
| `collectionFields.ts` (nieuw) | `tasks/resources/calendars/baselines/recordedDates` | `replaceTasks`, `replaceResources`, `appendResource`, `appendCalendar`, `replaceBaselines`, `assignRecordedDates` |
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

`tests/planning/check-store-runtime-boundaries.ts` telde na round 2 21 checks: bovenop de round-1-fixtures
kwamen een geïndexeerde write in een `StoreRuntime.mutate`-draft (gemeld), een draft die aan een
same-file lokale functie wordt doorgegeven (gemeld) en een `data.mutate`-fixture op een
ongerelateerd object (toegestaan). De round-1 `runtime.mutate`-fixture is getypt als
`StoreRuntime`, zodat de poort alleen echte runtime-transacties herkent.

Round 3 (laatste reviewronde van PR #1525) maakte de walk opnieuw scherper:

- **draft-item-aliases**: een lokale variabele die items van een draft-veld bindt — via een
  lookup (`const src = s.resources.find(...)`), index-toegang (`const pool = s.pools[companyId]`)
  of iteratie (`for (const task of s.tasks) ...`) — wordt getrackt met het top-level veld waarvan
  de items komen. Een write/delete door zo'n alias (`src.libraryOrigin = …`,
  `delete task.activityCodes[id]`) wordt gemeld als mutatie van dat veld;
- **per-identity resolving**: receivers/callees worden opgelost naar hun LEXICALE declaratie en
  per identity getrackt (name-identifier nodes, geparseerd één keer per bestand). Een unrelated
  param genaamd `runtime` triggert niet als elders een `StoreRuntime`-naam staat, en een nested
  functie met dezelfde naam als de echte draft-helper vervangt die niet.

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

## Round 3: resterende writes via draft-item-aliases (22 gedetecteerd, 0 na fix)

Met de round-3 walk meldde de poort 22 writes die via een lokale item-alias liepen
(lookup `s.<veld>.find(...)`, index `s.<veld>[i]`, of `for..of s.<veld>`):

| schrijver-bestand | aantal | verplaatst naar |
|---|---|---|
| librarySlice.ts | 10 | `collectionFields.ts` (`assignCalendarLibraryOriginAt` nieuw, `assignResourceLibraryOriginAt`), `documentContract.ts` (`assignDocumentRecordedDates`, `renameBoundCompanyInDocuments`, `clearBoundCompanyInDocuments`, `replaceDocumentResources`, `replaceDocumentPayload`, `mergeDocumentPayload`), `calendarTasks.ts` (`mergeDocumentPendingWorkRuleSettle` nieuw), `sessionHistory.ts` (`setSessionHistoryEventState` nieuw) |
| fileSlice/saveFlow.ts | 4 | `savedLiteralCalendars.ts` (`mergeDocumentLiteralCalendarIds` nieuw), `documentContract.ts` (`clearDocumentKnownTargetFingerprint`, `clearDocumentPayloadDirty`) |
| resourceSlice.ts | 3 | `collectionFields.ts` (`assignTaskTimephasedContoursAt` nieuw), `calendarTasks.ts` (`detachTasksFromCalendars` nieuw) |
| structureSlice.ts | 3 | `collectionFields.ts` (`pruneTaskActivityCode`, `pruneTaskCustomField`) |
| uiSlice.ts | 2 | `versionGuard.ts` (`clearUnguardedDocumentMarkers` nieuw) |

Nieuwe helpers in round 3:

| helper | bestand | veld(en) |
|---|---|---|
| `assignCalendarLibraryOriginAt` | `collectionFields.ts` | `calendars` per index |
| `assignTaskTimephasedContoursAt` | `collectionFields.ts` | `tasks` per index |
| `pruneTaskActivityCode`, `pruneTaskCustomField` | `collectionFields.ts` | items van `tasks` (iteratie-delete) |
| `detachTasksFromCalendars` | `calendarTasks.ts` | items van `tasks` (calendarId wissen + timephased/leveling-meegaves) |
| `mergeDocumentPendingWorkRuleSettle` | `calendarTasks.ts` | `documents[i].pendingWorkRuleSettle` |
| `replaceDocumentPayload`, `mergeDocumentPayload`, `assignDocumentRecordedDates`, `clearDocumentKnownTargetFingerprint`, `clearDocumentPayloadDirty`, `replaceDocumentResources`, `renameBoundCompanyInDocuments`, `clearBoundCompanyInDocuments` | `documentContract.ts` | `documents[i].payload.*` / `documents[i].pendingWorkRuleSettle`-achtige entry-velden |
| `mergeDocumentLiteralCalendarIds` | `savedLiteralCalendars.ts` | `documents[i].payload.ifcLiteralCalendarIds` |
| `setSessionHistoryEventState` | `sessionHistory.ts` | items van `historyEvents` |
| `clearUnguardedDocumentMarkers` | `versionGuard.ts` | items van `documents` (payload-fingerprint + `changedOnDisk`) |

Na de fix: `verify:store-boundaries` groen — 22 slice-units zonder cross-slice veld-mutaties,
nu mét item-alias-detectie. `tests/planning/check-store-runtime-boundaries.ts` telt 25 checks
(nieuw: 15 item-alias write via lookup, 16 iteratie-delete via `for..of`, 17 shadowed
`runtime`-param is geen drafttransactie, 18 nested functie met dubbele naam vervangt de
lexicale helper niet).

## Round 2/3: `projectTaskTypeRename.ts` publiceert zonder Immer-producer

Round 2 keyte de renamed-catalogus op de per-snapshot Immer-proxy- of array-identity: bij
2000 tasks en 30 edits (64 snapshot-slots) entstanden 64 aparte renamed arrays (292 ms,
+51,7 MiB). Round 3 fosseert de actie zélf: `renameUnusedProjectTaskType` opende nog een
Immer-producer (`set((s) => …)`) om history te traverseren. Nu berekent de gedeelde helper
(`computeUnusedProjectTaskTypeRenamePatch`) de catalog+history patch vanaf de committed state
(`get()` — de caller heeft die al), en publiceert `publishUnusedProjectTaskTypeRename` beide
velden (`customTaskTypes` + `historyEvents`) in één store-update via `set({ ... })`, zonder
producer. De identity-memoization keyt nu rechtstreeks op de committed arrays (geen
`original()` meer nodig). Meting (repro: 2000 tasks, 30 edits): distincte catalogusarrays in
history 64 → 5 (gelijk aan vóór de rename), 292 ms → 14 ms, +51,7 MiB → −6,7 MiB.
`tests/planning/check-custom-task-types.ts` controleert de identity-invariant (gedeelde arrays
blijven gedeeld; per gedeelde basis hooguit één renamed array) — met de oude code faalt die
check met 45 identity-breaks.

## Round 4 (review PR #1525): array-mutators, casts/literal keys, helper-callbacks, detached copies

De round-4 walk scherpt de poort op vier punten:

- **array-mutators**: `push/pop/shift/unshift/splice/sort/reverse/fill/copyWithin` op een
  draft-veld of item-alias wordt als mutatie herkend (`s.sequences.push(…)`, `item.tags.push(…)`);
- **genormaliseerde write-target**: parens/`as`/`satisfies`/non-null worden bij elke stap
  van de walk afgepeld, en een element access met string-literal key telt mee als veldnaam
  (`delete (s.view as …).columns`, `s["betas"][0].label = …`, `Object.assign(item, …)` op een
  alias-receiver);
- **alleen draft-behoudende call-results**: de alias-walk volgt nog slechts `find`/`filter`/`at`/`slice`;
  `map(b => ({ …b }))` kopieert en levert een detached copy op — daarop schrijven is géén
  draft-mutatie (geen false positive meer);
- **callbacks naar geimporteerde helpers** worden niet gevolgd: de helper in `src/state/` is
  eigenaar van de mutatie (alleen `set`/`produce`/`StoreRuntime.mutate` en same-file lokale
  functies binden draft-roots).

Nieuwe helpers in round 4:

| helper | bestand | veld(en) |
|---|---|---|
| `appendTasks` | `collectionFields.ts` | `tasks` (paste: `selectionSlice` pushed eerst direct in `s.tasks`) |
| `appendChildLinks` | `taskTree.ts` | items van `tasks` (`parent.childIds.push` bij paste) |
| `appendAssignments` | `assignmentMutations.ts` | `assignments` (paste: `selectionSlice` pushte direct) |
| `appendSequences` | `taskTree.ts` | `sequences` (dissolve-brug in `taskSlice`, plus `s.sequences.push` in de transfer-helper van `taskSlice:277`) |
| `clearLegacyViewColumns` | `layoutView.ts` | `view.columns` (legacy-delete uit `taskGridSlice` — de cast omzeilde de oude walk) |
| `replaceCalendarsFromLibrary` | `calendarTasks.ts` | `calendars` + `calendar`-cache (rond `applyCalendarLibraryChange`; de callbacks in `librarySlice:738/:763` schreven eerst `d.calendars` inline) |

`tests/planning/check-store-runtime-boundaries.ts` telt nu 26 checks (nieuw: 19 push op
cross-slice veld, 20 push op item-alias, 21 delete via cast, 22 string-literal key,
23 Object.assign op alias — alle gemeld; 24 detached copy via `map` toegestaan,
25 draft-callback naar geimporteerde helper niet gevolgd, 26 push op eigen veld toegestaan).

## Findings round 1 (review 2026-12-05)

- **argument-limit bij bulk-paste**: `appendTasks`/`appendAssignments`/`appendSequences`/`appendChildLinks`
  spreadden de hele collectie in één `push(...items)`; bij ~150k items geeft dat `RangeError`.
  Nu appenden ze per element in een lus.
- **drie resterende calendar-writes in librarySlice** (579, 854, 902) gaan nu via
  `replaceCalendarsAtFromLibrary` (`calendarTasks.ts`); de gate volgt callbacks die de draft
  relayeren via `applyCalendarLibraryChange` (fixture 33).
- **gate**: `??=`/`&&=`/`||=` herkend (fixture 27); string-literal keys in `set({ "veld": … })`
  (fixture 28); destructuring `const { veld } = s` trackt het veld (fixture 29);
  `slice()`/`filter()` produceren een items-only alias — mutators op de kopie zijn geen
  store-write (fixture 30), element-writes erdoorheen wel (fixture 31); lokale helper-params
  tracken álle field-origins (fixture 32); `StoreRuntime` via destructuring uit een host-type
  zoals `FileSliceShared` wordt herkend (fixture 34).

`tests/planning/check-store-runtime-boundaries.ts` telt nu 34 checks.

## Verificatie (lokaal, deze worktree, na round 4)

- `flock /tmp/ops-zwaar.lock npm run typecheck` — EXIT=0
- `flock /tmp/ops-zwaar.lock npm run verify:store-boundaries` — OK, 22 slice-units zonder cross-slice veld-mutaties (met de round-4 walk: array-mutators, genormaliseerde casts/literal keys, alleen draft-behoudende call-results)
- `flock /tmp/ops-zwaar.lock npm run verify:comments` — OK, geen nieuw commentaar
- `flock /tmp/ops-zwaar.lock npm run verify:cycles` — OK, geen circulaire imports
- `flock /tmp/ops-zwaar.lock npm run verify:conventions` — OK
- `bash tests/planning/run.sh check-store-runtime-boundaries.ts` — GROEN, 34 checks (round 4: 19-26; findings round 1: 27 ??=, 28 quoted set-key, 29 destructuring, 30 slice-kopie sort ok, 31 slice-kopie element-write, 32 multi-origin helper, 33 relaying callback, 34 destructured runtime)
- `bash tests/planning/run.sh check-custom-task-types.ts` — GROEN (nieuw: identity-invariant renameUnusedProjectTaskType; oude code faalt hierop)
- `bash tests/planning/run.sh check-store-factory.ts` — GROEN
- `bash tests/planning/run.sh check-store-runtime-isolation.ts` — GROEN
- `bash tests/planning/run.sh check-task-slice.ts` — GROEN
- `bash tests/planning/run.sh check-split-edit-store.ts` — GROEN
- `bash tests/library/run.sh` — GROEN, 14 checks (library-slice 550/550)
