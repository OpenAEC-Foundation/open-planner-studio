# components→engine value-edges: classificatie, geaccepteerd patroon en gate-voorstel (issue #1326)

Scope: item 15 + sectie gate-gaten uit `scan-cycli-imports.md` — de 177 components→engine value-edges (146 in niet-hook componentbestanden). **Docs-only**: geen code-wijzigingen; dit rapport classificeert de edges en stelt een AST-gate voor.
Datum: 2026-12-01, branch `chore/1326-cenginedoc` (= origin/main `9fe4fc5d0`).
Analyse-script (eenmalig, reproduceerbaar): `components-engine-edges-analyse.mjs` in deze map — zie §6.

---

## 1. Methode

AST-analyse met het TypeScript-compiler-API via `scripts/lib/ts-imports.mjs` (zelfde patroon als `scripts/verify-gantt-boundaries.mjs`):

1. Alle `src/components/**/*.ts(x)` parsen; per `import`-declaratie de **value-bindings** (type-only excluded) nemen waarvan de genormaliseerde module onder `src/engine/` valt → edge `bestand:regel → engine-module#symbol`.
2. Per binding het **gebruik** in het componentbestand bepalen via AST-walk: `call@regel` (CallExpression op de local), `new@regel` (NewExpression), of `ref@regel` (alleen als waarde/type gerefereerd, bv. constanten en type-annotaties).
3. Per binding het **symbool resolven** in het engine-module (inclusief `export { x } from '...'`, `export * from '...'` en `index`-resolutie) en de **purity transitief** analyseren:
   - *hard effect*: schrijf naar outer/module-scope, timer-globals (`setTimeout`/`requestAnimationFrame`/…), aanroep van een `src/state/*`-import, store-achtige call (`.setState(`/`.dispatch(`/…) op een non-cache object, directe arg-mutatie (`param.x = …`, `delete param.x`, `++param.x`) in de top-level functie;
   - *arg-mutaties van aangeroepen helpers worden niet doorgepropageerd* — helpers muteren clones (bv. `cloneTasksForSolve` in `engine/externalRefreshPreview`), dus `mutates-arg` diep in de keten is geen component-zichtbaar effect;
   - *benign* (telt niet als effect): memo-caches (`Map.set` op cache-params/locals, `engineCache`), DOM-reads (`getComputedStyle`), pure package-calls (immer `isDraft`/`current` via `utils/wbs`), recursie.
4. Edge-klasse: `aanroep-puur` (call, purity pure), `new-puur` (constructor met pure ctor), `const-ref`, `ref-fn`, of `EFFECT` (call/new met hard effect).

**Drift t.o.v. de scan:** de scan telde 177 file→module-edges (146 niet-hook) op branch `chore/1326-architectuur-entropy` (`09ccc42f5`). Deze analyse telt **182 file→module-edges (151 niet-hook, 31 hook)** op huidige main — het hook-aantal is exact gelijk (31), het niet-hook aantal is +5 gegroeid door commits sinds de scan. Op binding-niveau (per geïmporteerd symbol) zijn het **327 edges**.

## 2. Cijfers

Binding-niveau, 327 edges in 68 componentbestanden (58 niet-hook, 10 hook), over 78 engine-modules, 209 distinct aangeroepen symbols:

| klasse | niet-hook | hook | totaal |
|---|---:|---:|---:|
| `aanroep-puur` (call, geverifieerd puur) | 234 | 48 | 282 |
| `new-puur` (constructor, pure ctor) | 6 | 4 | 10 |
| `const-ref` (constante gerefereerd) | 26 | 3 | 29 |
| `ref-fn` (functie/class als waarde/type-ref) | 2 | 3 | 5 |
| **`EFFECT` (call met side effects)** | **1** | 0 | **1** |

Per engine-topmap (bindings): taskGrid 89, scheduler 73, renderer 41, reports 24, view 23, contour 22, calendar 16, work 11, taskMilestoneTransition 8, startEditConstraint 7, externalLinks 6, variance 3, baselineOldDay 2, progressEntry 1, externalRefreshPreview 1.

**Conclusie item 15:** het vermoeden uit de scan wordt bevestigd — vrijwel alle components→engine edges zijn pure reads. Slechts **1** van de 327 is een aanroep met side effects.

## 3. Het geaccepteerde patroon: welke engine-reads uit components acceptabel zijn, en waarom

**Basisfeit:** `src/engine/` is value-puur ten opzichte van de rest van de app: **0 value-imports uit `src/state/`** en slechts **1 uit `src/services/`** (`engine/renderer/GanttRenderer.ts:16-18` → `services/print/barColors`, al finding 2 in de scan). Engine kan de store dus niet rechtsreeks muteren; elke engine-aanroep vanuit een component is een berekening over meegegeven data, geen state-wijziging.

Geaccepteerde categorieën (alle geverifieerd puur door de AST-analyse in §1):

| categorie | voorbeelden | waarom acceptabel |
|---|---|---|
| selectors/getters `engine/view/*` | `isTreeMode` (GanttCanvas.tsx:35), `computeViewRows`, `evaluate`, `layoutPresets`, `barColorCategories` | pure functies van view-state → rows; read-only |
| immutable-update helpers | `splitEdit#removeGap/setGapLength/splitAt` (GanttCanvas.tsx:65, useBarDrag.ts:15), `selection#updateGridSelection` (FullTaskGrid.tsx:38), `preferences#add/remove/move/setTaskGridColumn*/applyAutoFitWidths` (TaskGrid.tsx:2), `contourPhases#set*/split/merge/movePhaseBoundary` | retourneren **nieuwe** waarden (`SplitEditResult`, `GridSelectionState`, `ContourPhase[]`); de meegegeven state wordt niet gemuteerd |
| command-object builders | `startEditConstraint#startConstraintAfterEdit` (TaskTimeFields.tsx:6) | retourneert een `StartConstraintEdit`-descriptor; de component commit via de state-laag |
| constanten | `TASK_ROW_HEIGHT` (GanttCanvas.tsx:67), `OVERLAY_SCROLLBAR_SIZE` (:68), `GHOST_ROW_KEY`, `CONVENTIONS`, `BUILT_IN_PROFILE_IDS` | read-only waarden |
| rapport-/berekeningsfuncties | `engine/reports/*` (17 edges), `ResourceLoad#computeResourceLoad` (GanttCanvas.tsx:24), `variance`, `work/*`, `scheduler/duration`, `resolveCalendar` | pure berekeningen; de zware (`solveProject`-keten) werken op clones (`cloneTasksForSolve`) |
| drag/geometrie-math | `renderer/barDragMath`, `hourBarDragMath`, `splitBarGeometry`, `timelineTiers` | pure math over args |
| constructors met pure ctor | `new CalendarEngine(...)`, `new MiniMapRenderer(...)` | ctor heeft geen hard effects (wel DOM-reads via `themePalette`, benign) |

Getolereerde *benign* effects (tellen niet als mutatie): memo-caches (12 edges: `Map.set` op cache-params, `engineCache`), DOM-reads (`getComputedStyle`), pure package-calls (immer `isDraft`/`current`).

**Waarom dit patroon acceptabel is:** het is eenrichtingsverkeer — componenten *lezen* engine, engine *pusht* niet naar state. Alle state-mutaties lopen via de state-laag vanuit hooks (die richting dekt scan-finding 4 af: `contextMenuScope.ts`, `GanttCanvas.tsx:348+`, `ribbonWidgets.tsx:254+`). De 182 edges zijn daarmee geen onomkeerbare leak: engine is ten opzichte van components een pure bibliotheek.

## 4. Follow-up pool: mutatie-achtige aanroepen

### 4.1 Hard effect (1 edge) — direct actiepunt

| edge | gebruik | effect |
|---|---|---|
| `src/components/task-grid/TaskGrid.tsx:18` → `engine/taskGrid/autoFitScheduler#startAutoFitScheduler` | `call@141` (in `useEffect`, met cleanup-return) | `timer:setTimeout; timer:clearTimeout` + release-subscription + async run |

Enige aanroep met side effects vanuit een niet-hook component. **Follow-up:** verpak in een hook (patroon van `useGanttPointerCoordinator`/`useGanttRendererHost`), bv. `src/components/task-grid/hooks/useAutoFitScheduler.ts`; tot dan is dit de enige baseline-regel voor de gate uit §5.

### 4.2 Watch-list: mutatie-achtige namen (22 symbols, waarvan 21 geverifieerd puur + 1 effect)

Geen actie nodig — maar de gate moet ze via AST-purity toestaan, niet via naam (anders breekt de gate bij elke `set*`/`remove*` helper):

```
engine/contour/contourPhases#mergePhaseWithNext / movePhaseBoundary / setPhaseDays / setPhaseUnits / splitPhase
engine/contour/curveState#assignmentCurveState
engine/renderer/splitBarGeometry#splitEngineFor
engine/scheduler/splitEdit#removeGap / setGapLength / setWorkLength / splitAt / splitUnitMinutes
engine/startEditConstraint#startConstraintAfterEdit
engine/taskGrid/autoFitScheduler#startAutoFitScheduler   (effect — zie 4.1)
engine/taskGrid/editors#opensListEditor
engine/taskGrid/preferences#addTaskGridColumn / applyAutoFitWidths / moveTaskGridColumn / removeTaskGridColumn / setTaskGridColumnPinned
engine/taskGrid/selection#updateGridSelection
engine/work/assignmentWorkDeviation#assignmentWorkDeviation
```
Call-sites: ContourDialog.tsx:18, ContourPhaseStrip.tsx:3, TaskAssignmentsSection.tsx:12,17, TaskSplitsSection.tsx:9,13, GanttCanvas.tsx:65, useBarDrag.ts:15, useSplitGesture.ts:9, TaskTimeFields.tsx:6, TaskGrid.tsx:2,18, FullTaskGrid.tsx:29,38, TaskCellEditor.tsx:10.

### 4.3 Constructors in niet-hook bestanden (6 edges)

`new MiniMapRenderer()` @ MiniMap.tsx:51 — analoog aan de GanttRenderer-constructorgate in `verify-gantt-boundaries` (die staat alleen `useGanttRendererHost` toe); `new CalendarEngine()` @ ganttRenderOptions.ts:30, ContourDialog.tsx:64, VarianceReport.tsx:19, useReportColumnDomain.ts:43, FullTaskGrid.tsx:426. Pure ctors, maar dezelfde categorie als de al geblokkeerde renderer-constructies.

### 4.4 Layering-note: engine→services indirect

`engine/baselineOldDay` (FullTaskGrid.tsx:58) → `utils/taskDuration#effHoursPerDay` → `services/subdayIo#deriveHoursPerDay`. Pure call, maar een engine→services-pad dat geen enkele gate ziet (finding 2 dekt alleen de directe `GanttRenderer`-edge). Niet mutatie-achtig; bij de gate-implementatie wel meenemen als losse regel (engine→services), zie §5 R4.

## 5. Voorstel: AST-gate `verify:component-engine-boundaries`

Naar voorbeeld van `verify-gantt-boundaries.mjs` (zelfde `scripts/lib/ts-imports.mjs`-helpers, zelfde `pad:regel — bericht`-output, exit 1 bij overtredingen):

- **Bestand:** `scripts/verify-component-engine-boundaries.mjs` + npm-script `verify:component-engine-boundaries`, invoegen in de `verify`-chain ná `verify:gantt-boundaries`.
- **Baseline:** `scripts/verify-component-engine-boundaries.baseline.json` (formaat als `verify-conventions.datagates.json`), één `file:line`-sleutel per getolereerde overtreding; `--write-baseline` schrijft de huidige stand (zelfde UX als `verify-conventions.mjs`).
- **Regels** (voor niet-hook bestanden onder `src/components/`; `hooks/` is de gesanctioneerde brug en mag alles, EFFECT-calls daar worden wel gelogd als info):
  - **R1 import:** een value-import uit `src/engine/` mag alleen uit een module die de AST-purity-analyse (regels uit §1, cache over `src/engine/`) read-only vindt. Modules met hard effects zijn verboden. *Nu:* alleen `engine/taskGrid/autoFitScheduler` faalt → baseline-grootte 1.
  - **R2 call:** aanroep/`new` van een export met hard effect (timer, state-call, write-outer, directe arg-mutatie) is verboden buiten hooks. Mutatie-naam + geverifieerd puur = toegestaan — **de AST wint van de naam** (de 21 symbols uit §4.2 blijven dus legaal).
  - **R3 constructor:** `new` op een engine-class alleen vanuit bestanden op een allowlist (nu: `useGanttRendererHost.ts` voor GanttRenderer/HistogramRenderer — al gedekt door `verify-gantt-boundaries`; na fix van 4.3 ook `MiniMap.tsx` of verplaatst naar een hook).
  - **R4 (los, optioneel):** directe value-imports `src/engine/` → `src/services/` blokkeren (nu 1: `GanttRenderer.ts:16`); de indirecte paden (§4.4) via een `utils→services` regel of rapport-only.
- **Implementatieschets** (analoog aan verify-gantt-boundaries.mjs):

```
for each file in sourceFiles(src/components):
  skip if pad bevat /hooks/  (log EFFECT-calls als info)
  for each import-declaration with valueBindings:
    module = normalizedModule(file, specifier)
    if module startsWith src/engine/:
      if purityCache.isEffectfulModule(module) and not in baseline: report R1
      for each binding: resolve export; if called/new in file and symbol has hard effects: report R2
      if NewExpression on engine class and file not in ctorAllowlist: report R3
purityCache: parse src/engine/**, transitief met cycle-guard (dezelfde regels als §1)
```

- **Verwachte output bij intro** (baseline leeg na fix van 4.1):

```
XX 1 overtreding van component→engine grenzen:
  - src/components/task-grid/TaskGrid.tsx:18 — value-import uit effectful engine-module 'engine/taskGrid/autoFitScheduler#startAutoFitScheduler' (timer:setTimeout) in niet-hook component
```

De gate is dus groen implementeerbaar met baseline-grootte 1 (of 0 na de hook-fix), en dicht het gate-gat "components→engine" uit de scan.

## 6. Appendix: alle 327 edges geclassificeerd

Gegenereerd met (run vanaf de repo-root):

```
node docs/onderhoudbaarheid/1326/components-engine-edges-analyse.mjs --markdown
```

Klassen: `aanroep-puur` = call van geverifieerd-puur symbol · `new-puur` = constructor met pure ctor · `const-ref` = constante gerefereerd · `ref-fn` = functie/class als waarde- of type-referentie · `EFFECT` = call/new met side effects. `call@regel`/`new@regel`/`ref@regel` = gebruik in het componentbestand.


### src/components/canvas/contextMenuScope.ts
- L6 → engine/taskMilestoneTransition#hasMilestoneBlockingAssignments — aanroep-puur  (call@46)
- L6 → engine/taskMilestoneTransition#milestoneRefusal — aanroep-puur  (call@44)
- L6 → engine/taskMilestoneTransition#taskMilestoneTransition — aanroep-puur  (call@55)
- L8 → engine/scheduler/summaryProgress#descendantLeaves — aanroep-puur  (call@77)

### src/components/canvas/GanttCanvas.tsx
- L15 → engine/renderer/HistogramRenderer#histogramPlotInsets — aanroep-puur  (call@708)
- L24 → engine/scheduler/ResourceLoad#computeResourceLoad — aanroep-puur  (call@209)
- L25 → engine/scheduler/conventions/registry#effectiveSchedulingOptions — aanroep-puur  (call@181 call@215)
- L26 → engine/scheduler/resolveCalendar#resolveCalendar — aanroep-puur  (call@324)
- L35 → engine/view/visibleRows#isTreeMode — aanroep-puur  (call@944 ref@944)
- L57 → engine/taskGrid/trace#buildTrace — aanroep-puur  (call@470)
- L58 → engine/startEditConstraint#isLooseDayEndMilestone — aanroep-puur  (call@183)
- L58 → engine/startEditConstraint#predecessorDrivenTaskIds — aanroep-puur  (call@128)
- L65 → engine/scheduler/splitEdit#removeGap — aanroep-puur  (call@1035)
- L67 → engine/taskGrid/rowHeight#TASK_ROW_HEIGHT — const-ref  (ref@74)
- L68 → engine/taskGrid/scrollExtent#OVERLAY_SCROLLBAR_SIZE — const-ref  (ref@893,924)

### src/components/canvas/ganttRenderOptions.ts
- L10 → engine/renderer/workdayAxis#resolveGanttAxis — aanroep-puur  (call@31)
- L11 → engine/scheduler/CalendarEngine#CalendarEngine — new-puur  (new@30)
- L14 → engine/scheduler/drivingInfo#knownDrivingSequenceIds — aanroep-puur  (call@146)
- L15 → engine/scheduler/capacityTolerance#exceedsCapacity — aanroep-puur  (call@122)

### src/components/canvas/hooks/timelineSnap.ts (hook)
- L1 → engine/renderer/timelineTiers#MAX_DAY_ZOOM — const-ref  (ref@10)
- L1 → engine/renderer/timelineTiers#pickTiers — aanroep-puur  (call@11)
- L1 → engine/renderer/timelineTiers#TIER_CONFIG — const-ref  (ref@12)
- L4 → engine/scheduler/CalendarEngine#CalendarEngine — ref-fn  (ref@23,29,30)
- L5 → engine/renderer/barDragMath#shiftByDisplayedColumns — aanroep-puur  (call@35)
- L6 → engine/calendar/workdayRules#workdayOfInstant — aanroep-puur  (call@24 call@34 call@56 call@61 call@75 call@116)

### src/components/canvas/hooks/useBarDrag.ts (hook)
- L3 → engine/scheduler/CalendarEngine#CalendarEngine — new-puur  (new@87 new@182 new@235 new@256 new@301 new@302 new@325 new@390 new@437 ref@54)
- L5 → engine/renderer/workdayAxis#isCompressedEffective — aanroep-puur  (call@303)
- L6 → engine/renderer/barDragMath#shiftByDisplayedColumns — aanroep-puur  (call@563 call@564 call@578 call@590)
- L7 → engine/renderer/hourBarDragMath#ELAPSED_DRAG_CLOCK — const-ref  (ref@398)
- L7 → engine/renderer/hourBarDragMath#milestoneDragLanding — aanroep-puur  (call@344)
- L7 → engine/renderer/hourBarDragMath#milestoneSitsAtFinish — aanroep-puur  (call@234 call@256)
- L7 → engine/renderer/hourBarDragMath#resolveDayMeasureBarDrag — aanroep-puur  (call@443)
- L7 → engine/renderer/hourBarDragMath#resolveHourBarDrag — aanroep-puur  (call@397)
- L7 → engine/renderer/hourBarDragMath#resolveMilestoneDayDrag — aanroep-puur  (call@335)
- L7 → engine/renderer/hourBarDragMath#resolveMilestoneHourDrag — aanroep-puur  (call@336)
- L11 → engine/renderer/splitBarGeometry#taskSplitMeasure — aanroep-puur  (call@181)
- L13 → engine/scheduler/duration#durationMinutesOf — aanroep-puur  (call@89)
- L13 → engine/scheduler/duration#isElapsedTask — aanroep-puur  (call@298)
- L13 → engine/scheduler/duration#isZeroDurationMilestone — aanroep-puur  (call@231 call@232 call@247 call@322)
- L13 → engine/scheduler/duration#taskDurationUnit — aanroep-puur  (call@86 call@183 call@295)
- L14 → engine/scheduler/conventions/durationMeasure#taskCountsInWorkdays — aanroep-puur  (call@297)
- L15 → engine/scheduler/splitEdit#canSplitTask — aanroep-puur  (call@88)
- L15 → engine/scheduler/splitEdit#setGapLength — aanroep-puur  (call@491)
- L15 → engine/scheduler/splitEdit#setWorkLength — aanroep-puur  (call@492)
- L15 → engine/scheduler/splitEdit#splitUnitMinutes — aanroep-puur  (call@196 call@203)
- L15 → engine/scheduler/splitEdit#toSplitPieces — aanroep-puur  (call@89)
- L15 → engine/scheduler/splitEdit#workAxisMinutesBetween — aanroep-puur  (call@483 call@484)
- L25 → engine/startEditConstraint#constraintBlockingStart — aanroep-puur  (call@226 call@261)
- L25 → engine/startEditConstraint#constraintForDraggedStart — aanroep-puur  (call@309)

### src/components/canvas/hooks/useBoxSelect.ts (hook)
- L2 → engine/renderer/GanttRenderer#GanttRenderer — ref-fn  (ref@22)
- L5 → engine/view/visibleRows#uniqueTaskIds — aanroep-puur  (call@69 call@71 call@73)

### src/components/canvas/hooks/useDependencyDraw.ts (hook)
- L2 → engine/renderer/GanttRenderer#GanttRenderer — ref-fn  (ref@18)

### src/components/canvas/hooks/useGanttHistogramPickerScroll.ts (hook)
- L2 → engine/renderer/HistogramRenderer#histogramLayout — aanroep-puur  (call@45)
- L2 → engine/renderer/HistogramRenderer#histogramPickerMaxScroll — aanroep-puur  (call@34 call@47)
- L2 → engine/renderer/HistogramRenderer#histogramPickerRowHeight — aanroep-puur  (call@50 call@67)
- L2 → engine/renderer/HistogramRenderer#histogramPickerTrackHeight — aanroep-puur  (call@51 call@70)
- L2 → engine/renderer/HistogramRenderer#isInHistogramPicker — aanroep-puur  (call@46)

### src/components/canvas/hooks/useGanttPointerCoordinator.ts (hook)
- L9 → engine/scheduler/splitEdit#canSplitTask — aanroep-puur  (call@144)
- L10 → engine/scheduler/relationRules#isSummaryTask — aanroep-puur  (call@144)

### src/components/canvas/hooks/useGanttRendererHost.ts (hook)
- L2 → engine/renderer/GanttRenderer#GanttRenderer — new-puur  (new@23 ref@35,37)
- L3 → engine/renderer/HistogramRenderer#HistogramRenderer — new-puur  (new@128 ref@39)

### src/components/canvas/hooks/useGanttViewportCoordinator.ts (hook)
- L27 → engine/taskGrid/ghostRow#hasGhostRow — aanroep-puur  (call@50)
- L28 → engine/taskGrid/scrollExtent#taskListScrollContentHeight — aanroep-puur  (call@50)
- L29 → engine/renderer/timelineTiers#maxGanttZoom — aanroep-puur  (call@387)
- L32 → engine/renderer/HistogramRenderer#histogramPlotInsets — aanroep-puur  (call@103)

### src/components/canvas/hooks/useSplitGesture.ts (hook)
- L3 → engine/scheduler/CalendarEngine#CalendarEngine — new-puur  (new@99 ref@46,55,110)
- L8 → engine/scheduler/duration#durationMinutesOf — aanroep-puur  (call@104)
- L8 → engine/scheduler/duration#taskDurationUnit — aanroep-puur  (call@100)
- L9 → engine/scheduler/splitEdit#completedWorkMinutes — aanroep-puur  (call@138)
- L9 → engine/scheduler/splitEdit#splitAt — aanroep-puur  (call@142 call@205)
- L9 → engine/scheduler/splitEdit#splitUnitMinutes — aanroep-puur  (call@105)
- L9 → engine/scheduler/splitEdit#toSplitPieces — aanroep-puur  (call@128)
- L9 → engine/scheduler/splitEdit#workAxisMinutesBetween — aanroep-puur  (call@58)
- L9 → engine/scheduler/splitEdit#workOffsetAtDate — aanroep-puur  (call@136)
- L20 → engine/renderer/splitBarGeometry#taskSplitMeasure — aanroep-puur  (call@98)

### src/components/canvas/MiniMap.tsx
- L4 → engine/renderer/MiniMapRenderer#MiniMapRenderer — new-puur  (new@51 ref@31)

### src/components/common/TaskDateTimeInput.tsx
- L5 → engine/calendar/workdayRules#dayEndInstant — aanroep-puur  (call@35)
- L5 → engine/calendar/workdayRules#dayStartInstant — aanroep-puur  (call@34)
- L6 → engine/scheduler/resolveCalendar#resolveCalendar — aanroep-puur  (call@70)

### src/components/dialogs/ActualStartDialog.tsx
- L1 → engine/scheduler/duration#isElapsedTask — aanroep-puur  (call@28)
- L9 → engine/scheduler/resolveCalendar#resolveCalendar — aanroep-puur  (call@28)
- L10 → engine/progressEntry#actualStartAnswerIssue — aanroep-puur  (call@28)

### src/components/dialogs/CalendarDialog.tsx
- L6 → engine/calendar/defaultCalendar#createNewCalendar — aanroep-puur  (call@91)
- L8 → engine/calendar/generateCalendarHolidays#computeGenerateSpan — aanroep-puur  (call@51)

### src/components/dialogs/CalendarForm.tsx
- L24 → engine/calendar/generateCalendarHolidays#materializeHolidays — aanroep-puur  (call@215 call@230 call@236)
- L24 → engine/calendar/generateCalendarHolidays#computeGenerateSpan — aanroep-puur  (call@208)
- L24 → engine/calendar/generateCalendarHolidays#DEFAULT_GEN_PARAMS — const-ref  (ref@202)

### src/components/dialogs/CalendarGeneratorFields.tsx
- L6 → engine/calendar/holidays#HOLIDAY_COUNTRIES — const-ref  (ref@48,53)
- L6 → engine/calendar/holidays#HOLIDAY_SETS — const-ref  (ref@49)
- L7 → engine/calendar/generateCalendarHolidays#materializeHolidays — aanroep-puur  (call@59)

### src/components/dialogs/ContourDialog.tsx
- L7 → engine/scheduler/CalendarEngine#CalendarEngine — new-puur  (new@64)
- L8 → engine/scheduler/resolveCalendar#resolveCalendar — aanroep-puur  (call@64)
- L10 → engine/scheduler/ResourceLoad#contourLookup — aanroep-puur  (call@66)
- L12 → engine/scheduler/conventions/registry#effectiveSchedulingOptions — aanroep-puur  (call@67)
- L14 → engine/contour/contourEdit#EDITABLE_CONTOUR_SHAPES — const-ref  (ref@210)
- L14 → engine/contour/contourEdit#shapeSlotWork — aanroep-puur  (call@135)
- L15 → engine/contour/contourDays#contourDayModel — aanroep-puur  (call@67)
- L15 → engine/contour/contourDays#contourPeriodsFromRates — aanroep-puur  (call@155)
- L15 → engine/contour/contourDays#ratesFromShapeWork — aanroep-puur  (call@135)
- L15 → engine/contour/contourDays#remainingMinutesOfRates — aanroep-puur  (call@110 call@130 call@134)
- L18 → engine/contour/contourPhases#fitPhasesToDays — aanroep-puur  (call@70 call@136)
- L18 → engine/contour/contourPhases#mergePhaseWithNext — aanroep-puur  (call@151)
- L18 → engine/contour/contourPhases#phaseStartDay — aanroep-puur  (call@122 call@128 call@260)
- L18 → engine/contour/contourPhases#phasesFromSlots — aanroep-puur  (call@70 call@136)
- L18 → engine/contour/contourPhases#phasesTotalDays — aanroep-puur  (call@108)
- L18 → engine/contour/contourPhases#setPhaseDays — aanroep-puur  (call@148)
- L18 → engine/contour/contourPhases#setPhaseUnits — aanroep-puur  (call@144)
- L18 → engine/contour/contourPhases#slotsFromPhases — aanroep-puur  (call@109)
- L18 → engine/contour/contourPhases#splitPhase — aanroep-puur  (call@150)

### src/components/dialogs/ContourPhaseStrip.tsx
- L3 → engine/contour/contourPhases#movePhaseBoundary — aanroep-puur  (call@48)
- L3 → engine/contour/contourPhases#phaseStartDay — aanroep-puur  (call@62)
- L3 → engine/contour/contourPhases#phasesTotalDays — aanroep-puur  (call@24)
- L3 → engine/contour/contourPhases#setPhaseUnits — aanroep-puur  (call@52)

### src/components/dialogs/ExternalLinkDialog.tsx
- L7 → engine/externalLinks#externalSourceSide — aanroep-puur  (call@285 call@286)
- L7 → engine/externalLinks#sourceAnchorDate — aanroep-puur  (call@282)
- L9 → engine/taskGrid/relationFormat#formatExternalLagShort — aanroep-puur  (call@153)
- L9 → engine/taskGrid/relationFormat#parseExternalLagInput — aanroep-puur  (call@284)

### src/components/dialogs/ExternalSourceReviewDialog.tsx
- L8 → engine/externalLinks#externalSourceScope — aanroep-puur  (call@83)
- L8 → engine/externalLinks#refreshExternalAnchors — aanroep-puur  (call@83)
- L9 → engine/externalRefreshPreview#previewExternalRefresh — aanroep-puur  (call@84)
- L10 → engine/taskGrid/relationFormat#externalSourceSide — aanroep-puur  (call@97)

### src/components/dialogs/FilterDialog.tsx
- L16 → engine/view/layoutPresets#isFilterOnlyLayout — ref-fn  (ref@291)

### src/components/dialogs/LayoutsDialog.tsx
- L10 → engine/view/fieldLists#groupFieldList — aanroep-puur  (call@72)
- L14 → engine/view/layoutPresets#layoutParts — aanroep-puur  (call@98)
- L14 → engine/view/layoutPresets#pickLayoutParts — aanroep-puur  (call@128)
- L19 → engine/taskGrid/preferences#taskGridSurfaceForRibbonTab — aanroep-puur  (call@66)

### src/components/dialogs/LevelingPreviewTable.tsx
- L4 → engine/taskGrid/virtualization#computeVirtualWindow — aanroep-puur  (call@36)

### src/components/dialogs/ResourceCalendarDialog.tsx
- L5 → engine/calendar/defaultCalendar#createNewCalendar — aanroep-puur  (call@43)
- L7 → engine/calendar/generateCalendarHolidays#computeGenerateSpan — aanroep-puur  (call@35)

### src/components/dialogs/TaskDialog.tsx
- L19 → engine/taskMilestoneTransition#hasMilestoneBlockingAssignments — aanroep-puur  (call@187)
- L19 → engine/taskMilestoneTransition#milestoneRefusal — aanroep-puur  (call@185)

### src/components/layout/Ribbon/ribbonConfig.tsx
- L8 → engine/view/visibleRows#isTreeMode — aanroep-puur  (call@92 call@388 call@397)

### src/components/layout/Ribbon/ribbonWidgets.tsx
- L8 → engine/renderer/timelineTiers#scaleFromZoom — aanroep-puur  (call@1122)
- L21 → engine/externalLinks#remainingUnreadSources — aanroep-puur  (call@475)
- L35 → engine/view/fieldLists#groupFieldList — aanroep-puur  (call@878)
- L46 → engine/view/layoutPresets#isBuiltinLayoutId — aanroep-puur  (call@997)
- L46 → engine/view/layoutPresets#isFilterOnlyLayout — aanroep-puur  (call@1011 ref@1185)

### src/components/layout/StatusBar/StatusBar.tsx
- L5 → engine/renderer/timelineTiers#scaleFromZoom — aanroep-puur  (call@94)

### src/components/layout/StructureLockedNotice.tsx
- L4 → engine/view/visibleRows#isTreeMode — aanroep-puur  (call@13)

### src/components/panels/hooks/useTableRowDrag.ts (hook)
- L18 → engine/view/dropTarget#resolveDropTarget — aanroep-puur  (call@134 call@142)
- L19 → engine/taskGrid/rowDragIntent#shouldPromoteToRowDrag — aanroep-puur  (call@160)

### src/components/panels/MilestoneReport.tsx
- L5 → engine/calendar/workdayRules#constraintDateSide — aanroep-puur  (call@39)

### src/components/panels/reports/ReportingPeriodField.tsx
- L8 → engine/reports#REPORTING_PERIOD_PRESETS — const-ref  (ref@63)
- L8 → engine/reports#isIsoDay — aanroep-puur  (call@90 call@90 call@95 call@95)
- L8 → engine/reports#projectSpan — aanroep-puur  (call@26)
- L8 → engine/reports#referenceDayOf — aanroep-puur  (call@25)
- L8 → engine/reports#resolveReportingPeriod — aanroep-puur  (call@26)

### src/components/panels/reports/useTableReportSpec.tsx
- L13 → engine/scheduler/solveInput#solveOptionsFor — aanroep-puur  (call@83)
- L24 → engine/reports#makeTaskDateLabeler — aanroep-puur  (call@603)
- L24 → engine/reports#DCMA_DAYS — const-ref  (ref@446)
- L24 → engine/reports#computeLookAhead — aanroep-puur  (call@165)
- L24 → engine/reports#computeCriticalReport — aanroep-puur  (call@194)
- L24 → engine/reports#computeProgressReport — aanroep-puur  (call@221)
- L24 → engine/reports#computeScheduleHealth — aanroep-puur  (call@429)
- L24 → engine/reports#computeResourceLoading — aanroep-puur  (call@493)
- L24 → engine/reports#computeResourceAssignments — aanroep-puur  (call@532)
- L24 → engine/reports#computeWbsSummary — aanroep-puur  (call@563)
- L24 → engine/reports#computeProgressCurve — aanroep-puur  (call@273)
- L24 → engine/reports#narrowReportContext — aanroep-puur  (call@617)
- L24 → engine/reports#scopedActivityCounts — aanroep-puur  (call@148)

### src/components/panels/reportStudio/GanttReportStudio.tsx
- L42 → engine/reports/layoutReport#computeLayoutReportRows — aanroep-puur  (call@236)
- L42 → engine/reports/layoutReport#groupIsMultiBand — aanroep-puur  (call@248)
- L42 → engine/reports/layoutReport#resourceBandShape — aanroep-puur  (call@218 call@226)
- L43 → engine/reports/reportPeriodRows#leavesOutsidePeriod — aanroep-puur  (call@270)
- L43 → engine/reports/reportPeriodRows#taskInPeriod — aanroep-puur  (call@253)
- L43 → engine/reports/reportPeriodRows#treeRowsInPeriod — aanroep-puur  (call@268)
- L45 → engine/view/visibleRows#computeViewRows — aanroep-puur  (call@264)
- L47 → engine/view/filterEval#evaluate — aanroep-puur  (call@259 call@266)
- L49 → engine/view/layoutPresets#isFilterOnlyLayout — aanroep-puur  (call@636)

### src/components/panels/reportStudio/reportColumns.ts
- L1 → engine/taskGrid/taskColumnRegistry#taskColumnLabel — aanroep-puur  (call@66)
- L2 → engine/taskGrid/taskGridAdapter#taskGridCellText — aanroep-puur  (call@60)

### src/components/panels/reportStudio/reportLayouts.ts
- L1 → engine/view/layoutPresets#RESOURCE_DIAGRAM_LAYOUT_ID — const-ref  (ref@11)
- L2 → engine/reports/layoutReport#groupIsMultiBand — aanroep-puur  (call@40)

### src/components/panels/reportStudio/useReportColumnDomain.ts
- L4 → engine/taskGrid/taskGridAdapter#createTaskGridAdapterDomain — aanroep-puur  (call@51)
- L5 → engine/taskGrid/columnLabel#resolveColumnLabel — aanroep-puur  (call@40)
- L7 → engine/scheduler/CalendarEngine#CalendarEngine — new-puur  (new@43)
- L8 → engine/variance#signedWorkDaysBetween — aanroep-puur  (call@72 ref@72)
- L9 → engine/baselineOldDay#createBaselineOldDayCheck — aanroep-puur  (call@73)

### src/components/panels/reportStudio/useStudioPrintOptions.ts
- L16 → engine/scheduler/drivingInfo#knownDrivingSequenceIds — aanroep-puur  (call@198)

### src/components/panels/ResourceOccupancyView.tsx
- L17 → engine/scheduler/ResourceLoad#maxUnitsOn — aanroep-puur  (call@500)
- L18 → engine/scheduler/conventions/registry#effectiveSchedulingOptions — aanroep-puur  (call@181)

### src/components/panels/ResourcePanel.tsx
- L13 → engine/renderer/resourcePalette#resourceDisplayColor — aanroep-puur  (call@599)
- L13 → engine/renderer/resourcePalette#nextFreePaletteColor — aanroep-puur  (call@431 call@489)

### src/components/panels/ResourcePanelCompact.tsx
- L7 → engine/renderer/resourcePalette#ensureThemeVisible — aanroep-puur  (call@38)
- L7 → engine/renderer/resourcePalette#resourceDisplayColor — aanroep-puur  (call@38)

### src/components/panels/VarianceReport.tsx
- L4 → engine/scheduler/CalendarEngine#CalendarEngine — new-puur  (new@19)
- L5 → engine/variance#computeVariance — aanroep-puur  (call@21)

### src/components/panels/WarningsPanel.tsx
- L8 → engine/taskGrid/relationFormat#formatExternalLagShort — aanroep-puur  (call@114)
- L9 → engine/scheduler/expandSummaryRelations#effectiveExternalLinks — aanroep-puur  (call@61)
- L13 → engine/scheduler/scheduleWarnings#collectScheduleWarnings — aanroep-puur  (call@51)
- L13 → engine/scheduler/scheduleWarnings#summarizeScheduleWarnings — aanroep-puur  (call@54)
- L13 → engine/scheduler/scheduleWarnings#hasScheduleWarningTarget — aanroep-puur  (call@223)

### src/components/settings/ProjectInfoPanelContent.tsx
- L19 → engine/calendar/generateCalendarHolidays#computeGenerateSpan — aanroep-puur  (call@198)

### src/components/settings/SchedulingProfileSection.tsx
- L7 → engine/scheduler/conventions/registry#BUILT_IN_PROFILE_IDS — const-ref  (ref@120)
- L7 → engine/scheduler/conventions/registry#CONVENTIONS — const-ref  (ref@46,48,172)
- L7 → engine/scheduler/conventions/registry#CONVENTION_THEMES — const-ref  (ref@44)
- L7 → engine/scheduler/conventions/registry#builtInConventions — aanroep-puur  (call@105)
- L7 → engine/scheduler/conventions/registry#isOffInEveryBuiltIn — aanroep-puur  (call@46 ref@48)
- L7 → engine/scheduler/conventions/registry#resolveConventions — aanroep-puur  (call@103)

### src/components/task-grid/ColumnChooser.tsx
- L13 → engine/taskGrid/taskColumnRegistry#TASK_COLUMN_CATEGORY_ORDER — const-ref  (ref@67)
- L14 → engine/taskGrid/preferences#recentAvailableTaskColumnIds — aanroep-puur  (call@58)

### src/components/task-grid/DataGridCore.tsx
- L13 → engine/taskGrid/virtualization#computeVirtualWindow — aanroep-puur  (call@323)
- L13 → engine/taskGrid/virtualization#minimalScrollTopForRow — aanroep-puur  (call@388)
- L14 → engine/taskGrid/navigation#resolveTaskGridCommand — aanroep-puur  (call@467)
- L15 → engine/taskGrid/editLifecycle#shouldRequestTaskGridCellFocus — aanroep-puur  (call@422)
- L16 → engine/taskGrid/nameIndent#GROUPED_NAME_INDENT_UNIT — const-ref  (ref@620)
- L28 → engine/taskGrid/selection#sameCellAddress — aanroep-puur  (call@666)
- L31 → engine/taskGrid/scrollExtent#OVERLAY_SCROLLBAR_SIZE — const-ref  (ref@345,389,560)
- L31 → engine/taskGrid/scrollExtent#TASK_GRID_CHOOSER_STRIP — const-ref  (ref@337)
- L31 → engine/taskGrid/scrollExtent#taskListScrollContentHeight — aanroep-puur  (call@340)

### src/components/task-grid/FullTaskGrid.tsx
- L19 → engine/taskGrid/trace#buildTrace — aanroep-puur  (call@434)
- L22 → engine/taskGrid/taskGridAdapter#createTaskGridAdapter — aanroep-puur  (call@529)
- L22 → engine/taskGrid/taskGridAdapter#createTaskGridAdapterDomain — aanroep-puur  (call@437)
- L23 → engine/taskGrid/columnLabel#humanizeTaskGridKey — aanroep-puur  (call@206)
- L23 → engine/taskGrid/columnLabel#resolveColumnLabel — aanroep-puur  (call@472)
- L24 → engine/taskGrid/rowIndex#createTaskGridRowIndex — aanroep-puur  (call@561 call@850 call@871)
- L26 → engine/taskGrid/nameIndent#taskNameFixedWidth — aanroep-puur  (call@949)
- L26 → engine/taskGrid/nameIndent#taskNameIndent — aanroep-puur  (call@1021 call@1073)
- L27 → engine/taskGrid/cellTitle#GRID_CLIP_ATTRIBUTE — const-ref  (ref@1085,1184)
- L28 → engine/taskGrid/editLifecycle#shouldCancelTaskGridEdit — aanroep-puur  (call@684)
- L29 → engine/taskGrid/editors#opensListEditor — aanroep-puur  (call@1254)
- L30 → engine/taskGrid/preferences#computeTaskGridAutoFitWidth — aanroep-puur  (call@962)
- L30 → engine/taskGrid/preferences#defaultTaskGridSurfaceColumns — aanroep-puur  (call@572)
- L30 → engine/taskGrid/preferences#taskGridAutoFitValueVersion — aanroep-puur  (call@976)
- L35 → engine/taskGrid/menuNavigation#nextTaskGridMenuIndex — aanroep-puur  (call@1204)
- L36 → engine/taskGrid/relationCell#buildRelationCellItems — aanroep-puur  (call@1145)
- L37 → engine/taskGrid/relationIndex#taskRelations — aanroep-puur  (call@1148)
- L38 → engine/taskGrid/selection#createEmptyGridSelection — aanroep-puur  (call@418 call@596 call@630 call@632 call@850 call@871 call@1250 call@1270 ref@381)
- L38 → engine/taskGrid/selection#reconcileGridSelection — aanroep-puur  (call@639)
- L38 → engine/taskGrid/selection#sameCellAddress — aanroep-puur  (call@732 call@1092)
- L38 → engine/taskGrid/selection#syncActiveCellToPublishedTask — aanroep-puur  (call@660)
- L38 → engine/taskGrid/selection#withSelectionAnchor — aanroep-puur  (call@261)
- L38 → engine/taskGrid/selection#updateGridSelection — aanroep-puur  (call@263 call@595 call@631 call@735 call@794 call@850 call@871 call@1109 call@1250 call@1270)
- L47 → engine/taskGrid/clipboard#copyTaskGridSelection — aanroep-puur  (call@1299)
- L47 → engine/taskGrid/clipboard#planTaskGridClear — aanroep-puur  (call@813)
- L47 → engine/taskGrid/clipboard#planTaskGridPaste — aanroep-puur  (call@1314)
- L54 → engine/view/visibleRows#isTreeMode — aanroep-puur  (call@887 call@947 call@1429 ref@1429)
- L56 → engine/scheduler/CalendarEngine#CalendarEngine — new-puur  (new@426)
- L57 → engine/variance#signedWorkDaysBetween — aanroep-puur  (call@461 ref@461)
- L58 → engine/baselineOldDay#createBaselineOldDayCheck — aanroep-puur  (call@463)
- L63 → engine/taskGrid/ghostRow#appendGhostRow — aanroep-puur  (call@375)
- L63 → engine/taskGrid/ghostRow#GHOST_ROW_KEY — const-ref  (ref@257,257,594)
- L63 → engine/taskGrid/ghostRow#GHOST_TASK_ID — const-ref  (ref@361)
- L63 → engine/taskGrid/ghostRow#hasGhostRow — aanroep-puur  (call@356)
- L63 → engine/taskGrid/ghostRow#intentsTouchGhost — aanroep-puur  (call@543 call@815)
- L63 → engine/taskGrid/ghostRow#isGhostTaskId — aanroep-puur  (call@232 call@719 call@721)
- L63 → engine/taskGrid/ghostRow#lastTaskRow — aanroep-puur  (call@358)
- L63 → engine/taskGrid/ghostRow#retargetGhostIntents — aanroep-puur  (call@511)
- L92 → engine/taskGrid/rowHeight#TASK_ROW_HEIGHT — const-ref  (ref@1191)

### src/components/task-grid/GridCell.tsx
- L4 → engine/taskGrid/cellTitle#GRID_CLIP_ATTRIBUTE — const-ref  (ref@101)
- L4 → engine/taskGrid/cellTitle#isGridCellTruncated — aanroep-puur  (call@46)
- L4 → engine/taskGrid/cellTitle#resolveGridCellTitle — aanroep-puur  (call@48)

### src/components/task-grid/RelationCellEditor.tsx
- L21 → engine/taskGrid/relationFormat#externalAnchorSideIsCompatible — aanroep-puur  (call@428)
- L21 → engine/taskGrid/relationFormat#formatExternalLagShort — aanroep-puur  (call@296)
- L21 → engine/taskGrid/relationFormat#parseExternalLagInput — aanroep-puur  (call@345 call@467)
- L27 → engine/taskGrid/relationCell#normalizeRelationTokenSources — aanroep-puur  (call@348 call@353 call@366)
- L27 → engine/taskGrid/relationCell#RELATION_WARNING_KEYS — const-ref  (ref@64)
- L27 → engine/taskGrid/relationCell#relationTaskOptions — aanroep-puur  (call@305 ref@357)
- L39 → engine/externalLinks#externalAnchorProvenance — aanroep-puur  (call@96 ref@91)

### src/components/task-grid/TaskCellEditor.tsx
- L9 → engine/taskGrid/relationCell#buildRelationCellItems — aanroep-puur  (call@175)
- L10 → engine/taskGrid/editors#formatGridDate — aanroep-puur  (call@266)
- L10 → engine/taskGrid/editors#formatGridDateTime — aanroep-puur  (call@265)
- L10 → engine/taskGrid/editors#opensListEditor — aanroep-puur  (call@140)
- L10 → engine/taskGrid/editors#parseGridDate — aanroep-puur  (call@156)
- L10 → engine/taskGrid/editors#parseGridDateTime — aanroep-puur  (call@157)

### src/components/task-grid/TaskGrid.tsx
- L2 → engine/taskGrid/preferences#addTaskGridColumn — aanroep-puur  (call@254)
- L2 → engine/taskGrid/preferences#applyAutoFitWidths — aanroep-puur  (call@157)
- L2 → engine/taskGrid/preferences#cloneColumns — aanroep-puur  (call@146 call@167 call@250)
- L2 → engine/taskGrid/preferences#moveTaskGridColumn — aanroep-puur  (call@210)
- L2 → engine/taskGrid/preferences#removeTaskGridColumn — aanroep-puur  (call@193)
- L2 → engine/taskGrid/preferences#resizeTaskGridColumn — aanroep-puur  (call@170 call@230)
- L2 → engine/taskGrid/preferences#sameTaskGridColumns — aanroep-puur  (call@132 call@156 call@158 call@169 call@171 call@231 call@249)
- L2 → engine/taskGrid/preferences#setTaskGridColumnPinned — aanroep-puur  (call@201)
- L18 → engine/taskGrid/autoFitScheduler#startAutoFitScheduler — EFFECT  (call@141)
- L22 → engine/taskGrid/scrollExtent#TASK_GRID_CHOOSER_STRIP — const-ref  (ref@181)

### src/components/task-sections/TaskAssignmentsSection.tsx
- L12 → engine/contour/curveState#assignmentCurveState — aanroep-puur  (call@163)
- L12 → engine/contour/curveState#contouredAssignmentIds — aanroep-puur  (call@96)
- L14 → engine/contour/contourEngine#matchContoursToAssignments — aanroep-puur  (call@97)
- L15 → engine/work/workRuleApply#effectiveWorkRule — aanroep-puur  (call@102)
- L15 → engine/work/workRuleApply#workRuleApplies — aanroep-puur  (call@105)
- L16 → engine/work/shownWork#shownRemainingWorkMinutes — aanroep-puur  (call@108)
- L16 → engine/work/shownWork#shownWorkHours — aanroep-puur  (call@108)
- L17 → engine/work/assignmentWorkDeviation#assignmentWorkDeviation — aanroep-puur  (call@183)
- L17 → engine/work/assignmentWorkDeviation#workDeviationEffectKey — aanroep-puur  (call@261)
- L18 → engine/work/workTriangle#ruleProtectsWork — aanroep-puur  (call@104)
- L23 → engine/renderer/resourcePalette#ensureThemeVisible — aanroep-puur  (call@204)
- L23 → engine/renderer/resourcePalette#resourceDisplayColor — aanroep-puur  (call@204)

### src/components/task-sections/TaskConstraintFields.tsx
- L4 → engine/scheduler/constraintValidation#validateConstraintPair — aanroep-puur  (call@32)
- L4 → engine/scheduler/constraintValidation#withPrimaryConstraint — aanroep-puur  (call@53)
- L6 → engine/calendar/workdayRules#constraintDateSide — aanroep-puur  (call@66 call@145)

### src/components/task-sections/TaskDependenciesSection.tsx
- L11 → engine/scheduler/drivingInfo#knownDrivingSequenceIds — aanroep-puur  (call@118)
- L12 → engine/renderer/themePalette#GANTT_TRACE_COLORS — const-ref  (ref@224)
- L13 → engine/taskGrid/relationCell#relationTaskOptions — aanroep-puur  (call@114)

### src/components/task-sections/TaskDependentsSection.tsx
- L3 → engine/taskGrid/relationFormat#formatExternalLagShort — aanroep-puur  (call@27)

### src/components/task-sections/TaskDurationField.tsx
- L20 → engine/work/workRuleApply#effectiveWorkRule — aanroep-puur  (call@41)
- L20 → engine/work/workRuleApply#workRuleApplies — aanroep-puur  (call@41)
- L21 → engine/scheduler/duration#isZeroDurationMilestone — aanroep-puur  (call@51)

### src/components/task-sections/TaskFreePeriodWarning.tsx
- L6 → engine/scheduler/freePeriods#findLongFreePeriods — aanroep-puur  (call@22)

### src/components/task-sections/TaskMilestoneFields.tsx
- L5 → engine/taskMilestoneTransition#hasMilestoneBlockingAssignments — aanroep-puur  (call@14)
- L5 → engine/taskMilestoneTransition#milestoneRefusal — aanroep-puur  (call@26)
- L5 → engine/taskMilestoneTransition#taskMilestoneTransition — aanroep-puur  (call@32)

### src/components/task-sections/TaskSplitsSection.tsx
- L6 → engine/scheduler/duration#durationMinutesOf — aanroep-puur  (call@95)
- L6 → engine/scheduler/duration#taskDurationUnit — aanroep-puur  (call@92)
- L7 → engine/scheduler/relationRules#isSummaryTask — aanroep-puur  (call@89)
- L8 → engine/scheduler/resolveCalendar#resolveCalendar — aanroep-puur  (call@97)
- L9 → engine/scheduler/splitEdit#canSplitTask — aanroep-puur  (call@89)
- L9 → engine/scheduler/splitEdit#completedWorkMinutes — aanroep-puur  (call@160)
- L9 → engine/scheduler/splitEdit#removeGap — aanroep-puur  (call@201)
- L9 → engine/scheduler/splitEdit#setGapLength — aanroep-puur  (call@191)
- L9 → engine/scheduler/splitEdit#setWorkLength — aanroep-puur  (call@183)
- L9 → engine/scheduler/splitEdit#splitAt — aanroep-puur  (call@160)
- L9 → engine/scheduler/splitEdit#splitUnitMinutes — aanroep-puur  (call@93)
- L9 → engine/scheduler/splitEdit#toSplitPieces — aanroep-puur  (call@96)
- L13 → engine/renderer/splitBarGeometry#splitEngineFor — aanroep-puur  (call@67)
- L13 → engine/renderer/splitBarGeometry#taskSplitSegments — aanroep-puur  (call@65)

### src/components/task-sections/TaskTimeFields.tsx
- L6 → engine/startEditConstraint#constraintBlockingStart — aanroep-puur  (call@55)
- L6 → engine/startEditConstraint#predecessorDrivenTaskIds — aanroep-puur  (call@54)
- L6 → engine/startEditConstraint#startConstraintAfterEdit — aanroep-puur  (call@60)

### src/components/task-sections/TaskWorkRuleField.tsx
- L6 → engine/work/workRuleApply#effectiveWorkRule — aanroep-puur  (call@21)
- L6 → engine/work/workRuleApply#workRuleApplies — aanroep-puur  (call@20)

### src/components/viewControls/barColorFieldOptions.ts
- L5 → engine/view/fieldLists#groupFieldList — aanroep-puur  (call@10)
- L6 → engine/view/barColorCategories#effectiveBarColorSelection — aanroep-puur  (call@14)
- L6 → engine/view/barColorCategories#isBarColorCandidate — ref-fn  (ref@10)

### src/components/viewControls/builtinLayouts.ts
- L2 → engine/view/layoutPresets#HIDE_COMPLETED_LAYOUT_ID — const-ref  (ref@15)
- L2 → engine/view/layoutPresets#RESOURCE_DIAGRAM_LAYOUT_ID — const-ref  (ref@7)

### src/components/viewControls/fieldCatalog.ts
- L4 → engine/view/fieldLists#fieldsEqual — aanroep-puur  (call@54 call@54)

### src/components/viewControls/layoutSnapshot.ts
- L1 → engine/renderer/timelineTiers#scaleFromZoom — aanroep-puur  (call@21)
