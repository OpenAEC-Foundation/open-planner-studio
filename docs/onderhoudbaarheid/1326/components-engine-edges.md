# components→engine value-edges: classificatie, geaccepteerd patroon en gate-voorstel (issue #1326)

Scope: item 15 + sectie gate-gaten uit `scan-cycli-imports.md` — de components→engine value-edges. **Docs-only**: geen code-wijzigingen; dit rapport classificeert de edges en stelt een AST-gate voor.
Datum: 2026-12-06 (review round 3 van findings op PR #1547 verwerkt — zie "Findings round 3" onder §5; round 2 staat in "Findings round 2": `import type` telt niet als runtime-rij, propagated arg-mutaties blijven aan de geraakte parameter gekoppeld, alias-chains resolven met cycle-guard, direct aangeroepen returned-callbacks tellen mee, namespace-sites classificeren per member, R3 checkt namespace-`new` per site, R1 dekt top-level writes en calls naar lokale helpers, R1 per importdeclaratie; round 1 van de findings staat in "Findings round 1"; review round 3 was: callable const-exports houden hun callback-sites (`SchedulingProfileSection.tsx:48` → `callback@48`), R2-ref-check loopt onafhankelijk van directe calls, `document.cookie` als property-read herkend, per-occurrence id (`#n`) in de baseline-sleutel bij meerdere sites op één regel; round 2 was: baseline per rule+file+binding+call-site, callback-invocaties in R2, ambient reads; round 1 was verwerkt in `1ea487431`), branch `chore/1326-cenginedoc` (origin/main gemerged t/m `a198393b4`).
Analyse-script (eenmalig, reproduceerbaar): `components-engine-edges-analyse.mjs` in deze map — zie §6.

---

## 1. Methode

AST-analyse met het TypeScript-compiler-API via `scripts/lib/ts-imports.mjs` (zelfde patroon als `scripts/verify-gantt-boundaries.mjs`):

1. Alle `src/components/**/*.ts(x)` parsen; per `import`-declaratie de **syntactisch value-capable bindings** (expliciete `import type` excluded) nemen waarvan de genormaliseerde module onder `src/engine/` valt → edge `bestand:regel → engine-module#symbol`. De tellingen in §2 zijn **syntactische value-edges**; een binding die alléén in type-positie wordt gebruikt (compile-time erased — geverifieerd voor `timelineSnap.ts:4`, `useBoxSelect.ts:2`, `useDependencyDraw.ts:2` via transpilatie met de repo-compileropties: de import verdwijnt uit de emitted JS) wordt apart gelabeld als `type-only` en **telt niet mee in de runtime-edge-rapportage** (`runtimeFileModuleEdges` in de summary). **Buiten scope:** instance-method calls — de analyzer telt alleen geïmporteerde module-bindings, geen methods op geïnstantieerde objecten; bv. `renderer.render()` op een `new MiniMapRenderer()` in `MiniMap.tsx:62` schrijft naar het canvas, maar is géén imported-binding-edge en komt in §6 niet voor.
2. Per binding het **gebruik** in het componentbestand bepalen via AST-walk: `call@regel` (CallExpression op de local), `new@regel` (NewExpression), `callback@regel` (de local als **argument** van een call/new — bv. `layouts.filter(isFilterOnlyLayout)`; dit is een invocatie die aan directe call-analyse ontsnapt en onder R2 valt; bij een **niet-callable** const-binding (plain waarde, geen arrow/function-initializer) is een arg-pass géén invocatie en blijft het `ref@regel`, maar een **callable** const-export (`export const f = (…) => …`) houdt zijn callback-sites wél — ook als de binding óók direct wordt aangeroepen: `isOffInEveryBuiltIn` in `SchedulingProfileSection.tsx` staat als `call@46` én `callback@48` (`CONVENTIONS.filter(isOffInEveryBuiltIn)`)), `ref@regel` (waarde-gerefereerd), of `type@regel` (alleen type-positie — compile-erased). Bij meerdere sites van dezelfde binding op één regel krijgt de site een occurrence-suffix: `call@90#2` = tweede call van die binding op regel 90 (anders zouden twee calls op één regel identieke baseline-sleutels krijgen, §5).
3. Per binding het **symbool resolven** in het engine-module (inclusief `export { x } from '...'`, `export * from '...'` en `index`-resolutie) en de **purity transitief** analyseren:
   - *hard effect*: schrijf naar outer/module-scope, timer-globals (`setTimeout`/`requestAnimationFrame`/…), aanroep van een `src/state/*`-import, store-achtige call (`.setState(`/`.dispatch(`/…) op een non-cache object, directe arg-mutatie (`param.x = …`, `delete param.x`, `++param.x`) in de top-level functie;
   - *lokale callable-aliases worden transitief opgelost*: `const f = input.f ?? fallbackFn` analyseert ook de `??`-fallback (net als `?:`-takken, arrow-initializers en module-scope aliases). Zo wordt `computeTaskGridAutoFitWidth` (FullTaskGrid.tsx:962) → lokale alias `yieldToMain` → fallback `defaultAutoFitYield` → `requestIdleCallback`/`setTimeout` als timer-effect herkend (`via-alias yieldToMain: timer:…`), ook als de aanroep voorwaardelijk is (pas bij meer dan `chunkSize` = 250 rijen vuurt de `await yieldToMain()`);
   - *arg-mutaties van aangeroepen helpers worden niet doorgepropageerd* — helpers muteren clones (bv. `cloneTasksForSolve` in `engine/externalRefreshPreview`), dus `mutates-arg` diep in de keten is geen component-zichtbaar effect;
   - *ambient reads zijn geen effect maar worden wel gelogd*: `localStorage/sessionStorage.getItem`, een `document.cookie`-lees (als property-read in de property-access visitor, niet alleen als callee van een call; een write `document.cookie = …` blijft een hard effect `write:browser-settings:document.cookie`), `new Date()` zonder args en `Date.now()` — ook in parameter-defaults (bv. `createDefaultCalendar(anchorYear = new Date().getFullYear())`, `defaultCalendar.ts:7`) — leveren `read:browser-settings:…` / `read:clock:…` (§4.5). **Writes** naar browser-opslag (`localStorage.setItem`/`removeItem`/`clear`) zijn wél een hard effect (`write:browser-settings:…`);
   - *benign* (telt niet als effect): memo-caches (`Map.set` op cache-params/locals, `engineCache`), DOM-reads (`getComputedStyle`), pure package-calls (immer `isDraft`/`current` via `utils/wbs`), recursie.
4. Edge-klasse: `aanroep-puur` (call, purity pure), `callback-puur` (callable als callback-argument meegegeven, geverifieerd puur), `aanroep-read` (aanroep met alleen ambient reads — browser-settings en/of clock; **geen** pure compute, §4.5), `new-puur` (constructor met pure ctor), `const-ref`, `ref-fn`, `type-only` (alleen type-positie; compile-erased), of `EFFECT`/`EFFECT-callback` (call/new/callback met hard effect — inclusief via alias-opgeloste fallbacks).

**Drift t.o.v. de scan:** de scan telde 177 file→module-edges (146 niet-hook) op branch `chore/1326-architectuur-entropy` (`09ccc42f5`). Deze analyse telt **183 file→module-edges (152 niet-hook, 31 hook)** op huidige main — het hook-aantal is exact gelijk (31), het niet-hook aantal is +6 gegroeid door commits sinds de scan. Op binding-niveau (per geïmporteerd symbol) zijn het **329 syntactische value-bindings**; daarvan zijn **326 runtime binding-edges** — de 3 hook-bindings (`timelineSnap.ts:4`, `useBoxSelect.ts:2`, `useDependencyDraw.ts:2`) zijn `type-only` en vallen bij compilatie weg (§1). `import type`-declaraties (ook met inline type-specifiers) zijn erased en leveren geen rij op (findings round 2 finding 1, round 3 finding 2). Op file→module-niveau zijn er **183 edges**, waarvan **180 runtime** (152 niet-hook, 28 hook).

## 2. Cijfers

Binding-niveau, 329 edges in 68 componentbestanden (58 niet-hook, 10 hook), over engine-modules, 235 distinct symbols (211 distinct aangeroepen). Beide tellingen gebruiken dezelfde identity: per (importmodule, exportnaam); re-exports worden per importpath geteld (zie findings round 1, finding 10):

| klasse | niet-hook | hook | totaal |
|---|---:|---:|---:|
| `aanroep-puur` (call, geverifieerd puur) | 229 | 48 | 277 |
| `callback-puur` (callable als callback-arg, bv. `Array.filter`) | 2 | 0 | 2 |
| `aanroep-read` (aanroep met alleen ambient reads: browser-settings/clock, §4.5) | 6 | 0 | 6 |
| `new-puur` (constructor, pure ctor) | 6 | 4 | 10 |
| `const-ref` (constante gerefereerd) | 26 | 3 | 29 |
| `ref-fn` (functie/class als waarde gerefereerd) | 0 | 0 | 0 |
| `type-only` (alleen type-positie; compile-erased, telt niet als runtime-edge) | 0 | 3 | 3 |
| **`EFFECT` (call met side effects)** | **2** | 0 | **2** |

De 51 `ref-fn`-rijen uit de vorige revisie waren alle `import type`-declaraties (o.a. `Backstage.tsx:24`); die zijn erased en de analyzer skipt ze nu (findings round 2, finding 1), dus `ref-fn` is leeg. Const-aliases resolven naar hun callable target, incl. chains met cycle-guard (findings round 1 finding 6, round 2 finding 4).

Per engine-topmap (bindings): taskGrid 89, scheduler 73, renderer 41, reports 24, view 23, contour 22, calendar 18, work 11, taskMilestoneTransition 8, startEditConstraint 7, externalLinks 6, variance 3, baselineOldDay 2, progressEntry 1, externalRefreshPreview 1.

**Conclusie item 15:** het vermoeden uit de scan wordt bevestigd — vrijwel alle components→engine edges zijn pure reads. Slechts **2** van de 329 zijn een aanroep met side effects (§4.1: de auto-fit-scheduler én de auto-fit-breedteberekening, beide timer-gebaseerd). Daarnaast lezen **6** edges alleen ambient browser-state (localStorage-read en/of klok) — geen pure compute, maar ook geen effect (§4.5).

## 3. Het geaccepteerde patroon: welke engine-reads uit components acceptabel zijn, en waarom

**Basisfeit (scope: de geanalyseerde imported bindings en hun uses, §1/§6):** `src/engine/` is value-puur ten opzichte van de rest van de app: **0 value-imports uit `src/state/`** en slechts **1 uit `src/services/`** (`engine/renderer/GanttRenderer.ts:16-18` → `services/print/barColors`, al finding 2 in de scan). Engine kan de store dus niet rechtsreeks muteren. De conclusie "elke component→engine-aanroep is een berekening over meegegeven data" geldt **binnen de inventory van deze analyse** — de 329 geïmporteerde bindings en hun call/new/callback/ref-uses in §6 — met twee expliciete excepties: de **twee timer-gebaseerde EFFECT-edges** (§4.1: de auto-fit-scheduler en de auto-fit-breedteberekening; timers zijn side effects, zij het geen state-wijziging) en de **zes ambient-read-edges** (§4.5: localStorage-read en/of klok — read-only, geen mutatie). **Buiten scope vallen instance-method calls**: `renderer.render()` in `MiniMap.tsx:62` schrijft naar het canvas van een `new MiniMapRenderer()`, maar valt buiten de inventory omdat de analyzer alleen geïmporteerde module-bindings telt, geen methods op instanties (§1).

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
| ambient reads (browser-settings + clock) | `createNewCalendar` (CalendarDialog.tsx:6, ResourceCalendarDialog.tsx:5), `computeGenerateSpan` (4 edges) | read-only van localStorage en de klok; geen mutatie — **R2 staat dit toe** (§4.5, §5 R2) |

Getolereerde *benign* effects (tellen niet als mutatie): memo-caches (12 edges: `Map.set` op cache-params, `engineCache`), DOM-reads (`getComputedStyle`), ambient reads (`localStorage.getItem`, `document.cookie`-lees, `new Date()`/`Date.now()` — §4.5), diagnostische logging (`console.*`/waarschuwing — bv. `resolveGanttAxis` logt via `workdayAxis.ts:177` bij een kalender zonder werkdagen; de gate tolereert console-I/O), pure package-calls (immer `isDraft`/`current`).

**Waarom dit patroon acceptabel is:** het is eenrichtingsverkeer — componenten *lezen* engine, engine *pusht* niet naar state. Vanuit components gaan state-mutaties nu nog op twee manieren: via hooks, maar ook direct via `useAppStore.getState()` — bv. `contextMenuScope.ts:22` (`indentTasks`) en `:123` (`deleteTasksBulk`). Component-state-writes via hooks routeren is daarom het *voorgestelde* patroon uit scan-finding 4, geen                                                            bestaand feit. Binnen de geanalyseerde inventory (§1) zijn de edges daarmee geen onomkeerbare leak: engine is ten opzichte van components een pure bibliotheek — afgezien van de twee timer-effecten en de zes ambient reads (§4.1/§4.5), met instance-method calls zoals `renderer.render()` (`MiniMap.tsx:62`) buiten scope.

**Gemengde module:** `engine/taskGrid/preferences` bevat zowel pure helpers (bovenstaande tabel) als één effectful export (`computeTaskGridAutoFitWidth`, §4.1). De gate uit §5 checkt daarom **per binding** (R2), niet per module — pure imports uit `preferences` (`ColumnChooser.tsx:14`, `LayoutsDialog.tsx:19`, `TaskGrid.tsx:2`) blijven toegestaan.

## 4. Follow-up pool: mutatie-achtige aanroepen

### 4.1 Hard effects (2 edges) — direct actiepunt

| edge | gebruik | effect |
|---|---|---|
| `src/components/task-grid/TaskGrid.tsx:18` → `engine/taskGrid/autoFitScheduler#startAutoFitScheduler` | `call@141` (in `useEffect`, met cleanup-return) | `timer:setTimeout; timer:clearTimeout` + release-subscription + async run |
| `src/components/task-grid/FullTaskGrid.tsx:30` → `engine/taskGrid/preferences#computeTaskGridAutoFitWidth` | `call@962` (dubbelklik op kolomresize-handle; geen `yieldToMain` meegegeven) | `via-alias yieldToMain: timer:requestIdleCallback; via-alias yieldToMain: timer:setTimeout` — voorwaardelijk: bij meer dan `chunkSize` (default **250**) rijen vuurt `await yieldToMain()` en plant de `??`-fallback `defaultAutoFitYield` een timer vóór de breedte wordt committed |

Twee aanroepen met side effects vanuit niet-hook componenten (review round 1: de tweede zat eerst verstopt achter de lokale alias `yieldToMain = input.yieldToMain ?? defaultAutoFitYield` in `engine/taskGrid/preferences.ts:310`, die de analyzer nu transitief oplost). **Follow-up:** verpak beide in een hook (patroon van `useGanttPointerCoordinator`/`useGanttRendererHost`), bv. `src/components/task-grid/hooks/useAutoFitScheduler.ts` en een auto-fit-hook die `yieldToMain` injecteert; tot dan zijn dit de twee baseline-regels voor de gate uit §5.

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

- `new MiniMapRenderer()` @ MiniMap.tsx:51 — analoog aan de GanttRenderer-constructorgate in `verify-gantt-boundaries` (die staat alleen `useGanttRendererHost` toe). Dit is de **enige R3-violatie** (zie §5): renderer-constructor buiten een renderer-host.
- `new CalendarEngine()` @ ganttRenderOptions.ts:30, ContourDialog.tsx:64, VarianceReport.tsx:19, useReportColumnDomain.ts:43, FullTaskGrid.tsx:426 — **5 toegestane constructor-sites** (review round 1): pure ctor, geen renderer-lifecycle. R3 scope't daarom op renderer-klassen (§5); deze vijf sites vallen buiten de R3-check en horen niet in de baseline.

### 4.4 Layering-note: engine→services indirect

`engine/baselineOldDay` (FullTaskGrid.tsx:58) → `utils/taskDuration#effHoursPerDay` → `services/subdayIo#deriveHoursPerDay`. Pure call, maar een engine→services-pad dat geen enkele gate ziet (finding 2 dekt alleen de directe `GanttRenderer`-edge). Niet mutatie-achtig; bij de gate-implementatie wel meenemen als losse regel (engine→services), zie §5 R4.

### 4.5 Ambient reads: browser-settings + clock (6 edges) — geen pure compute

`createNewCalendar` ("New" in de kalenderdialoog; `CalendarDialog.tsx:6` call@91, `ResourceCalendarDialog.tsx:5` call@43) is **geen pure compute**: via `createDefaultCalendar` (`engine/calendar/defaultCalendar.ts:7`) leest het het **huidige jaar** uit de klok (`anchorYear: number = new Date().getFullYear()`) en de **ops-constructionMode**-flag uit **localStorage** via `loadConstructionMode` → `readLocal` → `tryReadLocal` → `localStorage.getItem('ops-constructionMode')` (`utils/settingsStore.ts:516-521`). Daarnaast leest `computeGenerateSpan` (`engine/calendar/generateCalendarHolidays.ts:59`; 4 edges: `CalendarDialog.tsx:8` call@51, `CalendarForm.tsx:24` call@208, `ResourceCalendarDialog.tsx:7` call@35, `ProjectInfoPanelContent.tsx:19` call@198) bij een startdatum zonder parsebaar jaar de klok (`yearOf(startDate) ?? new Date().getFullYear()`). In de appendix (§6) staan deze 6 edges geclassificeerd als **`aanroep-read`** met `read:clock:…` en/of `read:browser-settings:localStorage.getItem`.

**R2-stance (expliciet):** R2 staat deze reads **toe**. Het zijn read-only accessen van ambient browser-state (localStorage-read, `document.cookie`-lees, klok) — analoog aan de getolereerde DOM-reads (`getComputedStyle`); ze muteren geen app-state. Alleen **writes** naar browser-opslag (`localStorage.setItem`/`removeItem`/`clear`) zijn een hard effect (`write:browser-settings:…`) en vallen onder R2 als violatie.

### 4.6 Callback-invocaties (R2-dekking)

R2 dekt niet alleen directe `call@`/`new@`, maar ook **callback-args**: een callable binding die als argument van een call/new wordt meegegeven (`callback@regel`) is een invocatie die aan directe call-analyse ontsnapt. Gevonden (alle geverifieerd puur):

- `FilterDialog.tsx:291` — `layouts.filter(isFilterOnlyLayout)` → `engine/view/layoutPresets#isFilterOnlyLayout` — nu `callback-puur` (was `ref-fn`)
- `barColorFieldOptions.ts:10` — `groupFieldList(ctx).filter(isBarColorCandidate)` → `engine/view/barColorCategories#isBarColorCandidate` — nu `callback-puur` (was `ref-fn`)
- `ribbonWidgets.tsx:1209` — `loadLayouts().then(all => all.filter(isFilterOnlyLayout))` (naast call@1035)
- `SchedulingProfileSection.tsx:46+48` — `!isOffInEveryBuiltIn(d)` (call@46) én `CONVENTIONS.filter(isOffInEveryBuiltIn)` (callback@48): `isOffInEveryBuiltIn` is een **callable const-export** (`export const isOffInEveryBuiltIn = (d) => …`, `engine/scheduler/conventions/registry.ts:131`), dus de binding houdt zijn callback-site náást de directe call (review round 3; daarvoor werd de arg-pass gedowngrade naar `ref@48`)
- `FullTaskGrid.tsx:381` — `useState(createEmptyGridSelection)` (initializer-callback)

Conservatieve regel: een `ref@` naar een **effectful** callable (die dus ergens aangeroepen kan worden waar de analyzer geen directe call ziet) wordt als `R2-ref` geflagd — **onafhankelijk van directe calls** (een binding met zowel `call@` als `ref@` krijgt dus álle R2-sites plus de R2-ref; review round 3, daarvoor werd de ref-check overgeslagen zodra er een directe call was) — nu 0 gevallen, maar de rule dekt het gat af. Arg-passes van **niet-callable consts** (bv. `minimalScrollTopForRow(…, OVERLAY_SCROLLBAR_SIZE)` in DataGridCore.tsx:388) zijn géén invocaties en blijven `ref@`.

## 5. Voorstel: AST-gate `verify:component-engine-boundaries`

Naar voorbeeld van `verify-gantt-boundaries.mjs` (zelfde `scripts/lib/ts-imports.mjs`-helpers, zelfde `pad:regel — bericht`-output, exit 1 bij overtredingen):

- **Bestand:** `scripts/verify-component-engine-boundaries.mjs` + npm-script `verify:component-engine-boundaries`, invoegen in de `verify`-chain ná `verify:gantt-boundaries`.
- **Baseline:** `scripts/verify-component-engine-boundaries.baseline.json`, één sleutel per getolereerde overtreding in het formaat **`rule|file:line|module#symbol|call-site`** — per rule + file + **binding** + **call-site**, niet alleen `file:line`. Bij meerdere sites van dezelfde binding op één regel krijgt de call-site een **occurrence-suffix** (`call@90#2` = tweede call van die binding op regel 90), zodat twee calls op één regel niet dezelfde sleutel krijgen; het regelnummer blijft in de sleutel én in de diagnostic. `--write-baseline` schrijft de huidige stand (zelfde UX als `verify-conventions.mjs`). Reden: `FullTaskGrid.tsx:30` importeert drie bindings uit `engine/taskGrid/preferences`; een `file:line`-sleutel zou de `computeTaskGridAutoFitWidth`-exceptie ook over `defaultTaskGridSurfaceColumns` en `taskGridAutoFitValueVersion` op diezelfde regel leggen. **Excepties worden pas toegepast NADAT alle regels (R1-R4) hun violaties hebben verzameld** (collect-then-filter): de gate verzamelt eerst alle violaties met hun volledige sleutel en filtert daarna de baseline-treffers eruit. Huidige baseline (de 3 geaccepteerde violaties):

```json
{
  "R2|src/components/task-grid/TaskGrid.tsx:18|engine/taskGrid/autoFitScheduler#startAutoFitScheduler|call@141": "geaccepteerd: timer-gestuurde auto-fit; follow-up = verplaatsen naar hook (§4.1)",
  "R2|src/components/task-grid/FullTaskGrid.tsx:30|engine/taskGrid/preferences#computeTaskGridAutoFitWidth|call@962": "geaccepteerd: auto-fit-breedte met voorwaardelijke yieldToMain-timer; follow-up = hook met geïnjecteerde yieldToMain (§4.1)",
  "R3|src/components/canvas/MiniMap.tsx:4|engine/renderer/MiniMapRenderer#MiniMapRenderer|new@51": "geaccepteerd: MiniMap-constructor buiten renderer-host; follow-up = verplaatsen naar hook (§4.3)"
}
```

- **Regels** (voor niet-hook bestanden onder `src/components/`; `hooks/` is de gesanctioneerde brug en mag alles, EFFECT-calls daar worden wel gelogd als info):
  - **R1 import (module-breed, alleen evaluate-time):** een value-import uit `src/engine/` is verboden als de module zelf **top-level side effects** heeft bij evaluatie (timer/state-call/write-outer in module-scope, niet in een functie). Functie-level effects vallen onder R2. *Nu:* geen enkele engine-module heeft evaluate-time effects → R1 faalt nergens (baseline 0). Een module als `engine/taskGrid/preferences` is **gemengd** (nu één effectful export) en blijft daarom import-legal.
  - **R2 call (per geïmporteerde binding, niet per module):** aanroep/`new` **én callback-gebruik** van een binding met hard effect (timer, state-call, write-outer, write naar browser-opslag, directe arg-mutatie — inclusief via alias-opgeloste fallbacks, §1) is verboden buiten hooks. Een `callback@`-site van een effectful binding is een R2-violatie (`FilterDialog.tsx:291`-achtige filter-uses vallen hieronder, §4.6), en een `ref@` naar een effectful callable wordt conservatief als `R2-ref` geflagd. **Ambient reads staan R2 expliciet toe**: `localStorage.getItem`/`document.cookie`-lees en `new Date()`/`Date.now()` zijn read-only en géén violatie (§4.5); writes naar browser-opslag zijn dat wel. **Pure imports uit een gemengde module zijn toegestaan**: `ColumnChooser.tsx:14` (`preferences#recentAvailableTaskColumnIds`) en `LayoutsDialog.tsx:19` (`preferences#taskGridSurfaceForRibbonTab`) blijven legaal, ook al importeert dezelfde module nu `computeTaskGridAutoFitWidth` met een timer-effect. Mutatie-naam + geverifieerd puur = toegestaan — **de AST wint van de naam** (de 21 symbols uit §4.2 blijven dus legaal). *Nu:* 2 R2-violaties — `TaskGrid.tsx:18` (`autoFitScheduler#startAutoFitScheduler`, call@141) en `FullTaskGrid.tsx:30` (`preferences#computeTaskGridAutoFitWidth`, call@962) → baseline 2 (sleutels incl. call-site, zie baseline-blok hierboven).
  - **R3 constructor (gescope'd op renderer-klassen):** `new` op een **renderer-klasse** (`GanttRenderer`/`HistogramRenderer`/`MiniMapRenderer` — de klassen wier lifecycle de gate beschermt) alleen vanuit bestanden op een allowlist (nu: `useGanttRendererHost.ts` voor GanttRenderer/HistogramRenderer — al gedekt door `verify-gantt-boundaries`); deze allowlist-check loopt vóór de `/hooks/`-exemptie, dus een `new MiniMapRenderer()` in een hook valt er ook onder. De **5 toegestane `CalendarEngine`-constructor-sites** (§4.3: `ganttRenderOptions.ts:30`, `ContourDialog.tsx:64`, `VarianceReport.tsx:19`, `useReportColumnDomain.ts:43`, `FullTaskGrid.tsx:426`) vallen buiten deze scope en zijn expliciet toegestaan (pure ctor, geen renderer-lifecycle). *Nu:* 1 R3-violatie — `MiniMap.tsx:51` (`new MiniMapRenderer()`) → baseline 1 (of verplaats naar een hook).
  - **R4 (los, optioneel):** directe value-imports `src/engine/` → `src/services/` blokkeren (nu 1: `GanttRenderer.ts:16`); de indirecte paden (§4.4) via een `utils→services` regel of rapport-only.
- **Implementatieschets** (analoog aan verify-gantt-boundaries.mjs):

```
violations = []   // Eerst ALLE regels verzamelen — de baseline wordt pas daarna toegepast
for each file in sourceFiles(src/components):
  // R3 loopt VÓÓR de hooks-exemptie: een renderer-constructor in een hook valt ook onder de allowlist
  for each NewExpression on renderer-class in file:
    if file not in ctorAllowlist: violations.push({ key: `R3|${file}:${line}|…`, ... })
  skip if pad bevat /hooks/  (log EFFECT-calls als info)
  for each runtime import-declaration (ook bare imports zonder bindings):
    module = normalizedModule(file, specifier)
    if module startsWith src/engine/:
      if moduleHasEvaluateTimeEffects(module): violations.push({ key: `R1|${file}:${line}|${module}#*|evaluate`, ... })  // R1 ook bij nul bindings
      for each binding: resolve export
        sites = call@/new@/callback@-sites van de binding in file (incl. #n-occurrence bij meerdere sites op één regel)
        ref@-check op een effectful callable -> R2-ref, onafhankelijk van directe calls
        if symbol has hard effects and sites.length:
          per site: violations.push({ key: `R2|${file}:${line}|${module}#${imported}|${site}`, ... })
      (R3 wordt alléén in de file-wide pass hierboven verzameld — niet nogmaals per binding)
purityCache: parse src/engine/**, transitief met cycle-guard + lokale-alias/fallback-resolutie + ambient-read-detectie (dezelfde regels als §1)
baseline = load(baseline.json)
uncovered = violations.filter(v => !baseline[v.key])   // collect-then-filter: één sleutel dekt nooit een andere binding/rule
report uncovered (pad:regel — bericht); exit 1 als uncovered.length > 0
```

- **Verwachte output — lege baseline** (nu; de analyzer drukt dit af in `=== VIOLATIONS ===`, met precies deze sleutels — de twee R3 in de allowlist `useGanttRendererHost.ts` worden door de ctorAllowlist gefilterd, de R3 in een hook wordt wél door de analyzer gemeld sinds findings round 1):

```
5 gate-input rijen (2×R2 + 3×R3, waarvan 2×R3 in ctorAllowlist):
  - R2|src/components/task-grid/FullTaskGrid.tsx:30|engine/taskGrid/preferences#computeTaskGridAutoFitWidth|call@962 — via-alias yieldToMain: timer:requestIdleCallback; via-alias yieldToMain: timer:setTimeout
  - R2|src/components/task-grid/TaskGrid.tsx:18|engine/taskGrid/autoFitScheduler#startAutoFitScheduler|call@141 — timer:setTimeout; timer:clearTimeout
  - R3|src/components/canvas/MiniMap.tsx:4|engine/renderer/MiniMapRenderer#MiniMapRenderer|new@51 — renderer-constructor buiten ctorAllowlist
  - R3|src/components/canvas/hooks/useGanttRendererHost.ts:2|engine/renderer/GanttRenderer#GanttRenderer|new@23 — in allowlist
  - R3|src/components/canvas/hooks/useGanttRendererHost.ts:3|engine/renderer/HistogramRenderer#HistogramRenderer|new@128 — in allowlist
```

- **Verwachte output — met de 3 geaccepteerde violaties in de baseline** (de sleutels hierboven; de `FullTaskGrid.tsx:30`-sleutel dekt alléén `computeTaskGridAutoFitWidth`, niet de andere twee bindings op L30):

```
0 overtredingen van component→engine grenzen (baseline dekt 3 geaccepteerde violaties: 2×R2 + 1×R3)
```

De gate is dus groen implementeerbaar met baseline-grootte 3 (2×R2 + 1×R3; 0 na de hook-fixes), en dicht het gate-gat "components→engine" uit de scan.

## Findings round 1 (review 2026-12-05) — analyzer-fixes

De analyzer (`components-engine-edges-analyse.mjs`) is op tien punten gecorrigeerd:
JSX-attribute-namen en non-shorthand object keys tellen niet meer als `ref@` (1);
R3 wordt vóór de `/hooks/`-exemptie verzameld, dus een `new MiniMapRenderer()` in een
hook wordt gemeld (3); module-evaluate-effects worden per importregel (R1) gemeten,
ook bij bare imports — top-level calls naar module-locals/imports tellen niet mee (4);
arg-mutaties van helpers propageren naar de call-site als het argument geen bekende
lokale kopie is (5); const-aliases (`export const alias = withTimer`) resolven naar
hun callable target (6); namespace-calls classificeren per member (`ns:member: …`) (7);
`queueMicrotask` heeft één classificatie (timer, niet benign) (8); returned callbacks
worden als `deferred` getrackt, niet als directe effects van de factory (9); de appendix
en §2-cijfers zijn geregenereerd met dezelfde identity voor beide symboltellingen (10);
de gate-sketch verzamelt R3 nog maar één keer (2). Resultaat: 380 bindings, 5 violations
(2× R2 auto-fit timers, 3× R3 waarvan 2 in de allowlist `useGanttRendererHost.ts`).

## Findings round 2 (review 2026-12-06) — analyzer-fixes

De analyzer is op elf punten gecorrigeerd:
`import type`-declaraties leveren geen runtime-rij op en kunnen geen R1 triggeren (1);
een doorgestuurde parameter of een alias daarvan (`const alias = input`) telt als
caller-owned, dus een helper-mutatie wordt niet onderdrukt (2); propagated arg-mutaties
(`propagated-mutates-arg:p<-root`) blijven aan de geraakte parameter gekoppeld per
propagatiestap, dus een caller met fresh data (`wrap({ item: … })`) onderdrukt ze wel (3);
alias-chains (`const a = arrow; const b = a`) resolven met cycle-guard naar het finale
callable target, voor zowel effect- als callability-analyse (4); een direct aangeroepen
returned callback (`make()()`) krijgt de effects van de callback (`returned: …`) (5);
namespace-sites classificeren per aangeroepen member — `other.pure()` krijgt niet het
effect van `other.timer()` (6); R3 checkt de geresolvede constructor per `new`-site, dus
`new renderer.MiniMapRenderer()` via een namespace-import valt ook onder de allowlist (7);
R1 dekt top-level writes (`module-eval-write:…`) (8); R1 resolvet top-level calls naar
module-lokale helpers en src-imports en neemt hun effects mee (9); module-evaluatie gebruikt
dezelfde ambient-classificatie als de functie-analyse, dus `localStorage.getItem` in
module-scope is een read en geen R1 (10); R1 emit per runtime-importdeclaratie
(bestand+module+regel), niet per bestand+module (11). Resultaat: **329 bindings, 5 violations**
(2× R2 auto-fit timers, 3× R3 waarvan 2 in de allowlist `useGanttRendererHost.ts`) — de 51
`import type`-rijen uit round 1 zijn uit de appendix verdwenen, de gate-input is gelijk.

## Findings round 3 (review 2026-12-06) — analyzer-fixes

De analyzer is opnieuw op elf punten gecorrigeerd (alle met fixtures geverifieerd):
§1/§2 tellen **329 syntactische bindings**, waarvan **326 runtime** (3 `type-only`) — los van de
**180 runtime file→module-edges** (1); een import met alléén inline type-specifiers
(`import { type X }`) is erased en levert geen rij/R1 op (2); een propagated mutatie via een
lokale alias (`const alias = input`) resolvet naar de oorspronkelijke parameter (3); een spread-kopie
(`{ …input }`) is géén fresh allocatie — genesteelde gedeelde objecten blijven gemuteerd (4);
de alias-cycle-guard is per binding (`bestand@naam`), niet per identifier-tekst (5); concise arrow
bodies (`() => setTimeout(…)`) worden geanalyseerd vanaf de body-expressie zelf (6); returned-effects
tellen bij module-evaluatie alleen mee als de geretourneerde callable direct wordt aangeroepen (7);
de occurrence-suffix (`#2`) wordt van de member-naam gestript vóór resolutie, dus twee calls op één
regel krijgen beide een diagnostic (8); module-evaluatie resolvet de aangeroepen member
(namespace-member, static method — een static call draait níet de ctor) (9); writes/incdec/delete
via een geïmporteerd object zijn een R1 (`module-eval-*:import:…`) (10); elke runtime-importdeclaratie
krijgt een eigen occurrence-id in dedup én baseline-sleutel (`evaluate#2`), ook op één regel (11).
Resultaat op de echte repo: ongewijzigd **329 bindings, 5 gate-input rijen** (2×R2 + 3×R3, waarvan
2×R3 in ctorAllowlist).

## 6. Appendix: alle 329 edges geclassificeerd

Gegenereerd met (run vanaf de repo-root):

```
node docs/onderhoudbaarheid/1326/components-engine-edges-analyse.mjs --markdown
```

Klassen: `aanroep-puur` = call van geverifieerd-puur symbol · `callback-puur` = callable als callback-argument meegegeven (bv. `Array.filter`), geverifieerd puur · `aanroep-read` = aanroep met alleen ambient reads (`read:browser-settings:…`/`read:clock:…`; geen pure compute, §4.5) · `new-puur` = constructor met pure ctor · `const-ref` = constante gerefereerd · `ref-fn` = functie/class als waarde-referentie · `type-only` = alléén type-positie (compile-erased; telt niet mee in de runtime-edges) · `EFFECT`/`EFFECT-callback` = call/new/callback met side effects (incl. via alias-opgeloste fallback, bv. de auto-fit-timer). `call@regel`/`new@regel`/`callback@regel`/`ref@regel`/`type@regel` = gebruik in het componentbestand; `read: …` = ambient reads binnen het engine-symbol. Een `#n`-suffix (`call@90#2`) is de n-de occurrence van dezelfde binding op dezelfde regel — de occurrence-id zit in de baseline-sleutel (§5), het regelnummer blijft in de diagnostic.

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
- L35 → engine/view/visibleRows#isTreeMode — aanroep-puur  (call@944)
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
- L4 → engine/scheduler/CalendarEngine#CalendarEngine — type-only  (type@23,29,30)
- L5 → engine/renderer/barDragMath#shiftByDisplayedColumns — aanroep-puur  (call@35)
- L6 → engine/calendar/workdayRules#workdayOfInstant — aanroep-puur  (call@24 call@34 call@56 call@61 call@75 call@116)

### src/components/canvas/hooks/useBarDrag.ts (hook)
- L3 → engine/scheduler/CalendarEngine#CalendarEngine — new-puur  (new@87 new@182 new@235 new@256 new@301 new@302 new@325 new@390 new@437 type@54)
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
- L2 → engine/renderer/GanttRenderer#GanttRenderer — type-only  (type@22)
- L5 → engine/view/visibleRows#uniqueTaskIds — aanroep-puur  (call@69 call@71 call@73)

### src/components/canvas/hooks/useDependencyDraw.ts (hook)
- L2 → engine/renderer/GanttRenderer#GanttRenderer — type-only  (type@18)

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
- L2 → engine/renderer/GanttRenderer#GanttRenderer — new-puur  (new@23 type@35,37)
- L3 → engine/renderer/HistogramRenderer#HistogramRenderer — new-puur  (new@128 type@39)

### src/components/canvas/hooks/useGanttViewportCoordinator.ts (hook)
- L27 → engine/taskGrid/ghostRow#hasGhostRow — aanroep-puur  (call@50)
- L28 → engine/taskGrid/scrollExtent#taskListScrollContentHeight — aanroep-puur  (call@50)
- L29 → engine/renderer/timelineTiers#maxGanttZoom — aanroep-puur  (call@387)
- L32 → engine/renderer/HistogramRenderer#histogramPlotInsets — aanroep-puur  (call@103)

### src/components/canvas/hooks/useSplitGesture.ts (hook)
- L3 → engine/scheduler/CalendarEngine#CalendarEngine — new-puur  (new@99 type@46,55,110)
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
- L4 → engine/renderer/MiniMapRenderer#MiniMapRenderer — new-puur  (new@51 type@31)

### src/components/common/TaskDateTimeInput.tsx
- L5 → engine/calendar/workdayRules#dayEndInstant — aanroep-puur  (call@35)
- L5 → engine/calendar/workdayRules#dayStartInstant — aanroep-puur  (call@34)
- L6 → engine/scheduler/resolveCalendar#resolveCalendar — aanroep-puur  (call@70)

### src/components/dialogs/ActualStartDialog.tsx
- L1 → engine/scheduler/duration#isElapsedTask — aanroep-puur  (call@28)
- L9 → engine/scheduler/resolveCalendar#resolveCalendar — aanroep-puur  (call@28)
- L10 → engine/progressEntry#actualStartAnswerIssue — aanroep-puur  (call@28)

### src/components/dialogs/CalendarDialog.tsx
- L6 → engine/calendar/defaultCalendar#createNewCalendar — aanroep-read  (call@91 read: via-local createDefaultCalendar: read:clock:new Date(); via-local createDefaultCalendar: via loadConstructionMode: via-local readLocal: via-local tryReadLocal: read:browser-settings:localStorage.getItem)
- L8 → engine/calendar/generateCalendarHolidays#computeGenerateSpan — aanroep-read  (call@51 read: read:clock:new Date())

### src/components/dialogs/CalendarForm.tsx
- L24 → engine/calendar/generateCalendarHolidays#materializeHolidays — aanroep-puur  (call@220 call@235 call@241)
- L24 → engine/calendar/generateCalendarHolidays#computeGenerateSpan — aanroep-read  (call@208 read: read:clock:new Date())
- L24 → engine/calendar/generateCalendarHolidays#DEFAULT_GEN_PARAMS — const-ref  (ref@199,201)
- L27 → engine/calendar/holidays#isHolidayCountry — aanroep-puur  (call@201 call@212)

### src/components/dialogs/CalendarGeneratorFields.tsx
- L6 → engine/calendar/holidays#HOLIDAY_COUNTRIES — const-ref  (ref@53)
- L6 → engine/calendar/holidays#HOLIDAY_SETS — const-ref  (ref@49)
- L6 → engine/calendar/holidays#isHolidayCountry — aanroep-puur  (call@48 call@49)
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
- L6 → engine/externalLinks#externalSourceSide — aanroep-puur  (call@227 call@228)
- L6 → engine/externalLinks#sourceAnchorDate — aanroep-puur  (call@224)
- L8 → engine/taskGrid/relationFormat#formatExternalLagShort — aanroep-puur  (call@94)
- L8 → engine/taskGrid/relationFormat#parseExternalLagInput — aanroep-puur  (call@226)

### src/components/dialogs/ExternalSourceReviewDialog.tsx
- L8 → engine/externalLinks#externalSourceScope — aanroep-puur  (call@83)
- L8 → engine/externalLinks#refreshExternalAnchors — aanroep-puur  (call@83)
- L9 → engine/externalRefreshPreview#previewExternalRefresh — aanroep-puur  (call@84)
- L10 → engine/taskGrid/relationFormat#externalSourceSide — aanroep-puur  (call@97)

### src/components/dialogs/FilterDialog.tsx
- L16 → engine/view/layoutPresets#isFilterOnlyLayout — callback-puur  (callback@291)

### src/components/dialogs/LayoutsDialog.tsx
- L10 → engine/view/fieldLists#groupFieldList — aanroep-puur  (call@72)
- L14 → engine/view/layoutPresets#layoutParts — aanroep-puur  (call@98)
- L14 → engine/view/layoutPresets#pickLayoutParts — aanroep-puur  (call@128)
- L19 → engine/taskGrid/preferences#taskGridSurfaceForRibbonTab — aanroep-puur  (call@66)

### src/components/dialogs/LevelingPreviewTable.tsx
- L4 → engine/taskGrid/virtualization#computeVirtualWindow — aanroep-puur  (call@36)

### src/components/dialogs/ResourceCalendarDialog.tsx
- L5 → engine/calendar/defaultCalendar#createNewCalendar — aanroep-read  (call@43 read: via-local createDefaultCalendar: read:clock:new Date(); via-local createDefaultCalendar: via loadConstructionMode: via-local readLocal: via-local tryReadLocal: read:browser-settings:localStorage.getItem)
- L7 → engine/calendar/generateCalendarHolidays#computeGenerateSpan — aanroep-read  (call@35 read: read:clock:new Date())

### src/components/dialogs/TaskDialog.tsx
- L19 → engine/taskMilestoneTransition#hasMilestoneBlockingAssignments — aanroep-puur  (call@187)
- L19 → engine/taskMilestoneTransition#milestoneRefusal — aanroep-puur  (call@185)

### src/components/layout/Ribbon/ribbonConfig.tsx
- L8 → engine/view/visibleRows#isTreeMode — aanroep-puur  (call@92 call@388 call@397)

### src/components/layout/Ribbon/ribbonWidgets.tsx
- L8 → engine/renderer/timelineTiers#scaleFromZoom — aanroep-puur  (call@1146)
- L21 → engine/externalLinks#remainingUnreadSources — aanroep-puur  (call@357)
- L35 → engine/view/fieldLists#groupFieldList — aanroep-puur  (call@902)
- L46 → engine/view/layoutPresets#isBuiltinLayoutId — aanroep-puur  (call@1021)
- L46 → engine/view/layoutPresets#isFilterOnlyLayout — aanroep-puur  (call@1035 callback@1209)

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
- L8 → engine/reports#isIsoDay — aanroep-puur  (call@90 call@90#2 call@95 call@95#2)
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
- L42 → engine/reports/layoutReport#computeLayoutReportRows — aanroep-puur  (call@237)
- L42 → engine/reports/layoutReport#groupIsMultiBand — aanroep-puur  (call@249)
- L42 → engine/reports/layoutReport#resourceBandShape — aanroep-puur  (call@219 call@227)
- L43 → engine/reports/reportPeriodRows#leavesOutsidePeriod — aanroep-puur  (call@271)
- L43 → engine/reports/reportPeriodRows#taskInPeriod — aanroep-puur  (call@254)
- L43 → engine/reports/reportPeriodRows#treeRowsInPeriod — aanroep-puur  (call@269)
- L45 → engine/view/visibleRows#computeViewRows — aanroep-puur  (call@265)
- L47 → engine/view/filterEval#evaluate — aanroep-puur  (call@260 call@267)
- L49 → engine/view/layoutPresets#isFilterOnlyLayout — aanroep-puur  (call@637)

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
- L8 → engine/variance#signedWorkDaysBetween — aanroep-puur  (call@72)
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
- L19 → engine/calendar/generateCalendarHolidays#computeGenerateSpan — aanroep-read  (call@198 read: read:clock:new Date())

### src/components/settings/SchedulingProfileSection.tsx
- L7 → engine/scheduler/conventions/registry#BUILT_IN_PROFILE_IDS — const-ref  (ref@120)
- L7 → engine/scheduler/conventions/registry#CONVENTIONS — const-ref  (ref@46,48,172)
- L7 → engine/scheduler/conventions/registry#CONVENTION_THEMES — const-ref  (ref@44)
- L7 → engine/scheduler/conventions/registry#builtInConventions — aanroep-puur  (call@105)
- L7 → engine/scheduler/conventions/registry#isOffInEveryBuiltIn — aanroep-puur  (call@46 callback@48)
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
- L31 → engine/taskGrid/scrollExtent#OVERLAY_SCROLLBAR_SIZE — const-ref  (ref@345,560,689)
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
- L30 → engine/taskGrid/preferences#computeTaskGridAutoFitWidth — EFFECT  (call@962)
- L30 → engine/taskGrid/preferences#defaultTaskGridSurfaceColumns — aanroep-puur  (call@572)
- L30 → engine/taskGrid/preferences#taskGridAutoFitValueVersion — aanroep-puur  (call@976)
- L35 → engine/taskGrid/menuNavigation#nextTaskGridMenuIndex — aanroep-puur  (call@1204)
- L36 → engine/taskGrid/relationCell#buildRelationCellItems — aanroep-puur  (call@1145)
- L37 → engine/taskGrid/relationIndex#taskRelations — aanroep-puur  (call@1148)
- L38 → engine/taskGrid/selection#createEmptyGridSelection — aanroep-puur  (call@418 call@596 call@630 call@632 call@850 call@871 call@1250 call@1270 callback@381)
- L38 → engine/taskGrid/selection#reconcileGridSelection — aanroep-puur  (call@639)
- L38 → engine/taskGrid/selection#sameCellAddress — aanroep-puur  (call@732 call@1092)
- L38 → engine/taskGrid/selection#syncActiveCellToPublishedTask — aanroep-puur  (call@660)
- L38 → engine/taskGrid/selection#withSelectionAnchor — aanroep-puur  (call@261)
- L38 → engine/taskGrid/selection#updateGridSelection — aanroep-puur  (call@263 call@595 call@631 call@735 call@794 call@850 call@871 call@1109 call@1250 call@1270)
- L47 → engine/taskGrid/clipboard#copyTaskGridSelection — aanroep-puur  (call@1299)
- L47 → engine/taskGrid/clipboard#planTaskGridClear — aanroep-puur  (call@813)
- L47 → engine/taskGrid/clipboard#planTaskGridPaste — aanroep-puur  (call@1314)
- L54 → engine/view/visibleRows#isTreeMode — aanroep-puur  (call@887 call@947 call@1429)
- L56 → engine/scheduler/CalendarEngine#CalendarEngine — new-puur  (new@426)
- L57 → engine/variance#signedWorkDaysBetween — aanroep-puur  (call@461)
- L58 → engine/baselineOldDay#createBaselineOldDayCheck — aanroep-puur  (call@463)
- L63 → engine/taskGrid/ghostRow#appendGhostRow — aanroep-puur  (call@375)
- L63 → engine/taskGrid/ghostRow#GHOST_ROW_KEY — const-ref  (ref@257,594,628)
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
- L27 → engine/taskGrid/relationCell#relationTaskOptions — aanroep-puur  (call@305 type@357)
- L39 → engine/externalLinks#externalAnchorProvenance — aanroep-puur  (call@96 type@91)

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
- L6 → engine/view/barColorCategories#isBarColorCandidate — callback-puur  (callback@10)

### src/components/viewControls/builtinLayouts.ts
- L2 → engine/view/layoutPresets#HIDE_COMPLETED_LAYOUT_ID — const-ref  (ref@15)
- L2 → engine/view/layoutPresets#RESOURCE_DIAGRAM_LAYOUT_ID — const-ref  (ref@7)

### src/components/viewControls/fieldCatalog.ts
- L4 → engine/view/fieldLists#fieldsEqual — aanroep-puur  (call@54 call@54#2)

### src/components/viewControls/layoutSnapshot.ts
- L1 → engine/renderer/timelineTiers#scaleFromZoom — aanroep-puur  (call@21)
