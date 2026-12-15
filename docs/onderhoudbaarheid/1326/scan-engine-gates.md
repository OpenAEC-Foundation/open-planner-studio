# Scan engine-gates — src/engine/

Scope: `src/engine/` (130 bestanden, 27.925 regels TS), worktree `chore/1326-architectuur-entropy` (gelijk aan origin/main).
Methode: (a) de drie verify-scripts gedraaid in de worktree met `export PATH="$HOME/.local/bin:$PATH"` en `flock /tmp/ops-zwaar.lock node scripts/verify-*.mjs`; (b–d) per functienaam grep over `src/engine/` (`export (function|const|class)`), plus patronen (`MS_PER_MIN`/`DAY_MS`, `Math.min/max`-clamps, `slice(0, 10)`, ISO-validators, `hoursPerDay * 60`, engine-cache `Map<string, CalendarEngine>`, `failure(`, `export * from`), importer-counts over `src/` + `tests/`, en elke bevinding geverifieerd door de code echt te lezen met pad:regel. Per-directory: scheduler 9.431 (36 files), taskGrid 7.152 (28), renderer 4.081 (18), reports 2.133 (16), root 1.545 (12), work 1.262 (6), calendar 928 (5), view 792 (4), contour 601 (5).

## (a) Verify-gates — alle drie GROEN (exit 0)

### A1. `verify-conventions.mjs` — exit 0 — [BEVESTIGD]
Output (integraal):
```
OK — conventiegrens bewaakt in 131 motorbestanden; 29 conventies + 11 projectopties als enige opties-sleutels, elke conventie gelezen; datagates: p6ProjectId=13, p6TaskId=8, p6ActivityType=9, p6ExplicitTargetWindow=7, p6CompletePctType=6, p6DurationType=6, p6SuspendResume=9, p6ExpectedFinish=9, manuallyScheduled=10, levelingDelayMinutes=7, levelingDelayElapsed=2, timephasedStartAnchor=6, timephasedFinishFloor=7, timephasedDurationWalks=11, resume=9, mspTaskType=1, p6StartAtPredecessorFinishBoundary=5
  te herpinnen (omlaag): levelingDelayElapsed 3→2 — draai met --write-baseline
```
Wel een (niet-fatale) drift-melding: de baseline `scripts/verify-conventions.datagates.json:12` pint `levelingDelayElapsed` op 3 lezingen in `src/engine`, de scan telt er 2. Script exit 0, dus de gate is groen; de baseline is alleen achterhaald.
- **Refactorvoorstel:** geen code-wijziging in engine nodig; draai `node scripts/verify-conventions.mjs --write-baseline` om de datagate-baseline naar 2 te herpinnen (pas op: dit treft een bestand buiten dit rapportbestand — alleen doen met expliciete toestemming).

### A2. `verify-store-boundaries.mjs` — exit 0 — [BEVESTIGD]
```
OK — store-runtimegrenzen bewaakt in 22 storegebonden modules, 2 kernmodules, 4 modules van de opslagworker, 16 modules van de headless MCP-server en 139 modules die de IFCX-kern bij het draaien laadt.
```
Geen violaties; engine-modules mogen de IFCX-kern alleen runtime laden, geen store-imports.

### A3. `verify-gantt-boundaries.mjs` — exit 0 — [BEVESTIGD]
```
OK — Gantt-renderer-, viewport-, pointer- en tabelgrenzen bewaakt.
```
Geen violaties.

## (b) Grootste bestanden (>1000 regels) en hun interne structuur

### B1. `src/engine/scheduler/CPMSolver.ts` — 2.670 regels — ernst: hoog — [BEVESTIGD]
- Structuur: 9 top-level functies/constanten (o.a. `snapWorkInstantOnOrAfter` :155-157, `engineForTaskCalendar` :159-168, `resolveEffectiveLagDays` :171) + `export class CPMSolver` (:278) met **95 methods**; geen sectie-banners of interne inde sostenible — één monolithische klasse.
- Interne overlap:
  - De private snap-methods `:631-646` (`snapOnOrAfter`, `snapOnOrBefore`, `snapStrictAfter`, `snapStrictBefore`) zijn 1-regels wrappers rond `snapWorkInstantOnOrAfter` (:155) en `CalendarEngine.nextWorkInstantAfter/prevWorkInstant/prevWorkInstantBefore` (`CalendarEngine.ts:513,517,530`). Dezelfde vier closures worden **twee keer** als adapter-object-literal gebouwd: `:777-780` en `:1278-1281`.
  - `engineForTaskCalendar(cache, cal)` (:159-168) is een kopie van het get-or-create engine-cache-patroon (zie C6); `addDuration`/`addDurationChecked` (:784-810) dupliceren qua vorm `CalendarEngine.addWorkDaysChecked` (`CalendarEngine.ts:170`).
- **Refactorvoorstel:** verplaats de snap-wrappers naar één `SnapOps`-object (of gebruik `CalendarEngine` direct), bouw de adapter-literals één keer (factory), en dedupliceer de engine-cache (zie C6). Split de klasse in fasen (forward pass / backward pass / progress / resolve) met sectie-banners.

### B2. `src/engine/renderer/GanttRenderer.ts` — 2.081 regels, 73 methods — ernst: middel — [BEVESTIGD]
- Structuur: `export class GanttRenderer` (:224), draw-methods gegroepeerd rond grid/header/bars/labels, maar zonder banners.
- Interne overlap: `private ellipsize` (:964-966) is een pure delegate naar `textFit.ellipsize`; `dateToX`/`rowToY` (:333-339) zijn delegates naar `this.axis`/opts; `private engineFor` (:361-374) is de **derde** kopie van het engine-cache-patroon (met key-hack `` `${cal.id}\u0000effective-hour` ``).
- **Refactorvoorstel:** engine-cache vervangen door `createTaskEngineCache` (zie C6); de dunne method-wrappers (ellipsize/dateToX/rowToY) magistraal houden of inline callen.

### B3. `src/engine/taskGrid/taskColumnRegistry.ts` — 1.367 regels, 89 column-descriptors — ernst: middel — [BEVESTIGD]
- Structuur: helper-factories (`readonlyColumn` :194, `editableColumn` :225, parsers/validators :266-428) + 89 descriptors in `fixedTaskColumns`/etc., samengebracht in `buildTaskColumnRegistry` (:1346).
- Duplicaten binnen het bestand en met taskEditPlan: `TASK_TYPES`/`TASK_STATUSES`/`MILESTONE_KINDS`/`CONSTRAINT_TYPES` (:430-436) zijn **identiek** aan `taskEditPlan.ts:65-72`; `failure()` (:134) is 1 van 7 kopieën in taskGrid (zie C3); `isValidIso` (:315) vs `validIsoAnchor` in `relationFormat.ts:348` (zie C11).
- **Refactorvoorstel:** enum-lijsten uit `types/` halen (of één gedeelde const in taskGrid); `failure`/`success` Aufnahme in een gedeelde `gridResult.ts`.

### B4. `src/engine/taskGrid/taskEditPlan.ts` — 1.021 regels — ernst: middel — [BEVESTIGD]
- Structuur: route-dispatch `task-field`/`task-schedule`/`task-milestone`/`task-progress`/`task-constraint`/`task-hammock` (:864-897), batch-logica rond :956-1003.
- Overlap: lokale `applyProgressEdit` (:547, signatuur `(task, CellEditIntent, environment) → GridResult`) botst in naam met de geëxporteerde `applyProgressEdit` in `src/engine/progressEntry.ts:23` (signatuur `(task, ProgressEdit, statusDate, …) → void`) — zelfde naam, andere semantiek (zie C8). `TASK_TYPES`-duplicaat :65-72; `failure()` :109.
- **Refactorvoorstel:** hernoem de lokale variant (bijv. `applyProgressCellEdit`) of delegeer naar `progressEntry.ts`; enum-lijsten delen (zie B3).

## (c) Gedupliceerde helpers binnen engine

### C1. `MS_PER_MIN = 60_000` in 4 kopieën — ernst: laag — [BEVESTIGD]
- `src/engine/scheduler/relationMath.ts:6` (export), `src/engine/scheduler/deadlineBound.ts:4`, `src/engine/scheduler/duration.ts:74`, `src/engine/calendar/workdayRules.ts:26`.
- `src/utils/dateUtils.ts:9` exporteert wel `MS_PER_DAY` maar géén `MS_PER_MIN`.
- **Refactorvoorstel:** voeg `export const MS_PER_MIN = 60_000` toe aan `dateUtils.ts` en importeer in de vier engine-bestanden. Canoniek: `dateUtils.ts`.

### C2. `DAY_MS = 86_400_000` in 2 engine-kopieën — ernst: laag — [BEVESTIGD]
- `src/engine/reports/progressCurve.ts:60`, `src/engine/reports/reportCommon.ts:62`; canoniek is `MS_PER_DAY` in `src/utils/dateUtils.ts:9`.
- **Refactorvoorstel:** beide vervangen door `MS_PER_DAY`. Canoniek: `dateUtils.ts:9`.

### C3. `failure()` in 7 taskGrid-kopieën — ernst: middel — [BEVESTIGD]
- `taskColumnRegistry.ts:134`, `editors.ts:46`, `taskEditPlan.ts:109`, `taskGridAdapter.ts:192`, `assignmentPlan.ts:63`, `relationCell.ts:20` (alle `GridResult<never, …>`-variant) en `relationFormat.ts:58` (variant met `code, message` → `ExternalRelationClipboardResult`).
- `success()` idem (`taskColumnRegistry.ts:130` en andere).
- **Refactorvoorstel:** één `gridResult.ts` in `taskGrid/` met `success`/`failure` (en evt. de relationFormat-variant als `clipboardFailure`). Canoniek: nieuwe `src/engine/taskGrid/gridResult.ts`.

### C4. Afrond-helpers `round1`/`round2` in 3 bestanden — ernst: laag — [BEVESTIGD]
- `reportCommon.ts:139` (`export function round1`), `dcmaAssessment.ts:73-74` (`round1` + `round2` als consts), `progressCurve.ts:117` (`round2`).
- **Refactorvoorstel:** importeer `round1`/`round2` uit `reportCommon.ts`; voeg `round2` toe als export daar. Canoniek: `reports/reportCommon.ts`.

### C5. Enum-constanten `TASK_TYPES`/`TASK_STATUSES`/`MILESTONE_KINDS`/`CONSTRAINT_TYPES` dubbel — ernst: middel — [BEVESTIGD]
- `taskColumnRegistry.ts:430-436` vs `taskEditPlan.ts:65-72` — inhoud identiek (diff toont alleen formattering van `CONSTRAINT_TYPES`).
- **Refactorvoorstel:** definieer de lijsten één keer bij de types (`src/types/task.ts`) of in een gedeelde `taskGrid/taskEnums.ts`; beide bestanden importeren. Risico nu: de twee lijsten kunnen divergent raken bij een nieuw enum-waarde.

### C6. Engine-cache-patroon (`Map<string, CalendarEngine>` get-or-create) in 3 kopieën — ernst: middel — [BEVESTIGD]
- `CPMSolver.engineForTaskCalendar` (`CPMSolver.ts:159-168`; callers: `CPMSolver.ts:372`, `recordedDates.ts:211`, `projectStartAnchorClamp.ts:41`, `baselineOldDay.ts:55`)
- `createTaskEngineCache` (`taskEngineCache.ts:12-29`; callers: `ResourceLeveler.ts:106`, `ResourceLoad.ts:243,380`, `reportCommon.ts:144`)
- `GanttRenderer.engineFor` (`GanttRenderer.ts:361-374`, eigen cache + key-suffix hack)
- **Refactorvoorstel:** één canonieke implementatie in `taskEngineCache.ts` (bijv. `engineFor(cache, calendar)` next to `createTaskEngineCache`), de CPMSolver- en renderer-varianten delegeren hierheen. Canoniek: `scheduler/taskEngineCache.ts`.

### C7. Snap-wrapperlaag in CPMSolver dubbel gelegt — ernst: middel — [BEVESTIGD]
- Module-fn `snapWorkInstantOnOrAfter` (`CPMSolver.ts:155-157`) + 4 private wrappers (`:631-646`) + 2 adapter-literals (`:777-780`, `:1278-1281`).
- **Refactorvoorstel:** aléén de module-fn houden; adapter-literals via één factory; verwijs direct naar `CalendarEngine` elders. Zie B1.

### C8. `applyProgressEdit` — zelfde naam, twee implementaties — ernst: middel — [BEVESTIGD]
- `src/engine/progressEntry.ts:23` (export, `(task, ProgressEdit, statusDate, actualStart?, calendar?, planned?) → void`) vs `src/engine/taskGrid/taskEditPlan.ts:547` (lokaal, `(task, CellEditIntent, environment) → GridResult`).
- **Refactorvoorstel:** hernoem de grid-variant naar `applyProgressCellEdit` (of delegeer intern naar `progressEntry.ts`). Canoniek voor progress-logica: `progressEntry.ts`/`taskMutationRules.ts`.

### C9. `projectSpan` — zelfde naam, andere semantiek — ernst: laag — [VERMOED]
- `renderer/MiniMapRenderer.ts:45` (`(rows: ViewRow[], dayOf) → Span | null`) vs `reports/reportCommon.ts:147` (`(tasks: readonly Task[]) → ResolvedPeriod | undefined`).
- **Refactorvoorstel:** hernoem één van beide (bijv. `miniMapSpan` / `reportProjectSpan`) om verwarring bij grep te voorkomen.

### C10. ISO-dag-extractie `slice(0, 10)` op ≥9 plekken — ernst: laag — [BEVESTIGD]
- Gedeelde helper `dayOf` bestaat al: `reports/reportCommon.ts:40-42` (`iso.slice(0, 10)`), maar inline `slice(0, 10)` staat o.a. in `taskMutationRules.ts:199`, `view/filterEval.ts:195`, `scheduler/ResourceLoad.ts:508-509`, `scheduler/shiftExplanation.ts:58`, `renderer/milestoneGroups.ts:20`, `taskGrid/taskEditPlan.ts:318-319,425`, `reports/progressCurve.ts:62`.
- **Refactorvoorstel:** verplaats `dayOf(iso)` naar `src/utils/dateUtils.ts` (next to `parseDate`/`formatDate`) en vervang alle inline slices. Canoniek: `dateUtils.ts`.

### C11. ISO-validators in 3 varianten — ernst: laag — [BEVESTIGD]
- `taskColumnRegistry.ts:315` (`isValidIso` → `isStrictIsoDateTime(value, { maxFractionDigits: 3, offsetColonOptional: true })`), `relationFormat.ts:348` (`validIsoAnchor` → `isStrictIsoDateTime(value, { maxFractionDigits: 9 })` + lengtecheck), `reports/reportingPeriod.ts:21-27` (`isIsoDay`: eigen regex + parse/format-roundtrip).
- **Refactorvoorstel:** canonieke validators in `dateUtils.ts` (`isIsoDateTime`, `isIsoDay`) met optie-args; engine-wrappers delegeren. Canoniek: `dateUtils.ts`.

### C12. Geen gedeelde `clamp` in engine; inline `Math.min(Math.max(...))` op ≥8 plekken — ernst: middel — [BEVESTIGD]
- Inline clamps: `scheduler/summaryProgress.ts:68`, `contour/contourPhases.ts:88`, `scheduler/splitEdit.ts:184-185`, `scheduler/splitWalk.ts:80`, `scheduler/workPlacement.ts:190,363`, `renderer/barPaint.ts:28`, `scheduler/CalendarEngine.ts:348`; lokale `clampX` in `renderer/baselineStrip.ts:285`; private `clampElapsedMinutes` in `scheduler/duration.ts:77-82`.
- `src/utils/collections.ts` heeft `minOf`/`maxOf` maar geen `clamp`; `utils/ganttViewport.ts:225` heeft `clampGanttScroll`.
- **Refactorvoorstel:** voeg `export function clamp(v, min, max)` toe aan `utils/collections.ts` en vervang de engine-inline clamps (de semantiek van `clampElapsedMinutes` — incl. `MAX_ELAPSED_MINUTES`-cap — blijft een aparte, goed benoemde helper in `duration.ts`).

### C13. Minuten-per-dag inline `hoursPerDay * 60` op ≥7 plekken — ernst: laag — [BEVESTIGD]
- `scheduler/splitWalk.ts:20,120`, `scheduler/workPlacement.ts:70,206`, `scheduler/splitEdit.ts:103,165,183`, `contour/contourDays.ts:30`, `scheduler/summaryProgress.ts:19` (via `effHoursPerDay(cal) * 60`).
- **Refactorvoorstel:** één `minutesPerDay(hoursPerDay: number): number` (met `Math.max(1, …)`-normalisatie zoals splitWalk.ts:20/workPlacement.ts:206 nu doen) in `scheduler/duration.ts` of `utils/taskDuration.ts`. Canoniek: `scheduler/duration.ts` (duur-conversies) of `utils/taskDuration.ts` (`effHoursPerDay` staat al in `utils/taskDuration.ts:33`).

### C14. Workday-enumeratie dubbel: `enumerateWorkDays` vs `enumerateTaskWorkDays` — ernst: middel — [BEVESTIGD]
- `scheduler/ResourceLoad.ts:557-569` (`enumerateWorkDays(engine, startIso, finishIso)`: loop met `guard`/`MAX_DAYS = 200_000`) vs `scheduler/splitWalk.ts:114+` (`enumerateTaskWorkDays(gaps, engine, startIso, durationDays)`: zelfde loop+guard, plus split-pattern).
- **Refactorvoorstel:** de kale loop extraheren naar één helper (bijv. `collectWorkDayIsos(engine, from, to)` in `splitWalk.ts` of `ResourceLoad.ts`), de split-variant roept die aan. Canoniek: `scheduler/splitWalk.ts`.

### C15. Lag-semantiek verspreid over ≥5 plekken — ernst: middel — [VERMOED]
- `CPMSolver.resolveEffectiveLagDays` (`CPMSolver.ts:171-185`), `relationMath.finishStartLaggedStart` (`relationMath.ts:244`), `expandSummaryRelations.ts:168,172` (`nonNegativeLag`/`wholeDayLag`), `scheduler/conventions/durationMeasure.ts:14` (`lagCountsInWorkdays`), `taskGrid/relationFormat.ts:186-220` (externe lag: `externalLagDays`/`canonicalLag`/`parseExternalLagInput`).
- **Refactorvoorstel:** één `lagSemantics`-sectie in `relationMath.ts` met gedeelde definities (werkdagen vs elapsed vs uur); de P6/externe varianten als dunne adapters erboven. Verifieer per aanroeper welk regime bedoeld is — nu is dat uit de naam niet af te leiden.

## (d) Ondiepe wrapper-modules — top 15 (deletion-test)

Deletion-test-methode: per bestand importerende bestanden geteld via `grep -rlE "(from|import)\s*\(?\s*['\"][^'\"]*/<basename>['\"]" src tests`. Als het module wordt verwijderd, breken precies die N import-sites; als alle exports pure pass-through/constanten zijn, is herpointen of inlinen mechanisch en gaat geen logica verloren.

| # | Module | regels | importers | wat er gebeurt bij deletion |
|---|--------|-------:|----------:|------------------------------|
| 1 | `src/engine/reports/index.ts` | 14 | ≥8 via `@/engine/reports` (`components/panels/reports/*`, `tests/planning/check-*.ts`) | 14 pure `export * from`-regels; alle import-sites herpointen naar het specifieke report-bestand — [BEVESTIGD] puur barrel-bestand, de enige in engine |
| 2 | `src/engine/taskGrid/rowHeight.ts` | 1 | 2 | één const `TASK_ROW_HEIGHT = 32`; inline of verplaatsen naar `taskGrid/preferences.ts` — [BEVESTIGD] |
| 3 | `src/engine/taskGrid/rowDragIntent.ts` | 3 | 2 | één fn `shouldPromoteToRowDrag`; inlinen bij de 2 callers — [BEVESTIGD] |
| 4 | `src/engine/work/workDeviation.ts` | 3 | 2 | één fn `storedWorkDeviates`; verplaatsen naar `work/assignmentWorkDeviation.ts` (28 regels, 4 importers, zelfde domein) — [BEVESTIGD] |
| 5 | `src/engine/scheduler/capacityTolerance.ts` | 5 | 7 | const `CAPACITY_EPS` + fn `exceedsCapacity` (gebruikt door `renderer/HistogramRenderer.ts:6`); verplaatsen naar `scheduler/ResourceLoad.ts` — [BEVESTIGD] |
| 6 | `src/engine/taskGrid/scrollExtent.ts` | 7 | 6 | 2 consts + 1 fn `taskListScrollContentHeight`; consts passen in `preferences.ts`, fn inlinen — [BEVESTIGD] |
| 7 | `src/engine/scheduler/drivingInfo.ts` | 8 | 8 | één fn `knownDrivingSequenceIds` (pure guard rond `CPMResult`); verplaatsen naar `CPMSolver.ts` (definieert het type) — [BEVESTIGD] |
| 8 | `src/engine/scheduler/resolveCalendar.ts` | 10 | 44 bestanden / 68 call sites | één fn `resolveCalendar`; de **meest-gebruikte** mini-module van engine. Niet verwijderen, maar wel consolideren in `calendar/` (bijv. `calendar/resolveCalendar.ts`) — [BEVESTIGD] als wrapper-kandidaat, [VERMOED] dat het in de calendar-map hoort |
| 9 | `src/engine/renderer/barDragMath.ts` | 11 | 2 | één fn `shiftByDisplayedColumns` (3-regels body); samenvoegen met `renderer/hourBarDragMath.ts` (zelfde domein bar-drag) — [BEVESTIGD] |
| 10 | `src/engine/actualDatesOrder.ts` | 13 | 3 | één fn `orderActualsAfterDerivedFinish`; past thematisch in `taskMutationRules.ts` (behandelt actualStart/actualFinish) — [BEVESTIGD] |
| 11 | `src/engine/taskGrid/menuNavigation.ts` | 15 | 2 | type + één fn `nextTaskGridMenuIndex`; verplaatsen naar `taskGrid/editLifecycle.ts` (zelfde domein) — [BEVESTIGD] |
| 12 | `src/engine/renderer/textRoles.ts` | 17 | 2 | const-map `TEXT_ROLE_PX` + `canvasFont`; `GanttRenderer.font` (:290) en `HistogramRenderer` gebruiken dit; verplaatsen naar `renderer/textFit.ts` of eigen `renderer/text.ts` — [BEVESTIGD] |
| 13 | `src/engine/taskGrid/nameIndent.ts` | 18 | 3 | 3 consts + 2 fns (`taskNameIndent`/`taskNameFixedWidth`); geen wrapper maar klein; opgaan in `taskGrid/rowIndex.ts`/`ghostRow.ts`-familie — [VERMOED] |
| 14 | `src/engine/contour/curveState.ts` | 19 | 5 | 2 fns, beide 1-regel delegates rond `contourEngine.matchContoursToAssignments` — [BEVESTIGD] wrapper-achtig; opgaan in `contour/contourEngine.ts` |
| 15 | `src/engine/renderer/textFit.ts` | 19 | 5 | één fn `ellipsize` (binary search); `GanttRenderer.ellipsize` (:964-966) delegeert hierheen — [BEVESTIGD]; juist wél een gedeelde helper, maar zo klein dat het in `renderer/textRoles.ts`-familie kan — [VERMOED] |

Notities bij de deletion-test:
- `src/engine/scheduler/levelingWorker.ts` (15 regels) heeft 0 `from`-importers maar is wél entrypoint: `new Worker(new URL('../../engine/scheduler/levelingWorker.ts', import.meta.url))` in `src/services/leveling/backgroundLeveling.ts:31` — [BEVESTIGD] geen wrapper, niet zomaar te verplaatsen.
- Grensgeval met echte logica (géén pure wrappers, wél klein): `scheduler/deadlineBound.ts` (23, 3 importers), `scheduler/projectDuration.ts` (27, 2), `scheduler/levelingQueue.ts` (36, 2, priority-queue), `work/shownWork.ts` (19, 2), `taskGrid/editLifecycle.ts` (21, 3). Deze houden eigen logica en zijn alleen merge-kandidaten, geen deletion-kandidaten — [BEVESTIGD].

## Samenvatting

(a) Alle drie de gates zijn groen (exit 0): verify-conventions (131 motorbestanden, 29 conventies + 11 projectopties, datagates OK — mét één niet-fatale drift-melding `levelingDelayElapsed 3→2` vs baseline `scripts/verify-conventions.datagates.json:12`), verify-store-boundaries (22+2+4+16+139 modules OK) en verify-gantt-boundaries (OK). (b) De vier grootste bestanden — CPMSolver.ts (2.670, 95 methods), GanttRenderer.ts (2.081, 73 methods), taskColumnRegistry.ts (1.367, 89 descriptors), taskEditPlan.ts (1.021) — zijn monolithisch zonder sectie-banners en delen overlap: CPMSolver's snap-wrappers/adapter-literals (:631-646, :777-780, :1278-1281), de derde engine-cache in GanttRenderer (:361-374), en identieke enum-lijsten in taskColumnRegistry:430-436 vs taskEditPlan:65-72. (c) Gedupliceerde helpers: `MS_PER_MIN` ×4, `DAY_MS` ×2, `failure()` ×7, `round1/round2` ×3, engine-cache ×3, ISO-slice/validators, inline clamps (≥8) en `hoursPerDay*60` (≥7), plus naamcollisies `applyProgressEdit` (progressEntry.ts:23 vs taskEditPlan.ts:547) en `projectSpan`. (d) Top shallow wrappers: reports/index.ts (pure barrel), rowHeight.ts (1 regel), rowDragIntent.ts, workDeviation.ts, capacityTolerance.ts, scrollExtent.ts, drivingInfo.ts, resolveCalendar.ts (10 regels, 68 call sites — consolideren, niet verwijderen) en 7 renderer/taskGrid-mini-modules; levelingWorker.ts is worker-entry, geen wrapper. Aanbevolen canonieke locaties: `utils/dateUtils.ts` (MS_PER_MIN, dayOf, ISO-validators), `utils/collections.ts` (clamp), `scheduler/taskEngineCache.ts` (engine-cache), `taskGrid/gridResult.ts` (nieuw; success/failure), types of `taskGrid/taskEnums.ts` (enum-lijsten), `scheduler/splitWalk.ts` (workday-enumeratie).
