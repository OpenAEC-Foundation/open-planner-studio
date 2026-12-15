# Scan importnetwerk `src/` — cycli, ketens en cross-layer leaks (issue #1326)

Scope: alle 1022 bestanden `src/**/*.ts(x)` (plus `headless/mcp-server/src/` en `integrations/` alleen voor de cycle-check).
Datum: 2026-11-28, branch `chore/1326-architectuur-entropy` (= origin/main `09ccc42f5`).

Methode: (a) `flock /tmp/ops-zwaar.lock node scripts/verify-cycles.mjs` uitgevoerd. (b) Eigen Node-script in `/tmp/ops-import-graph.mjs` (TypeScript AST via `scripts/lib/ts-imports.mjs`-patroon, `@/` → `src/`, ook `export … from` en dynamische `import()`): graaf gebouwd, Tarjan-SCC, langste ketens in de gecondenseerde DAG vanaf `src/main.tsx`, per top-map edges. (c) `/tmp/ops-leaks.mjs` voor cross-layer edges en directe aanroepen in components. Alles read-only; geen repo-bestanden aangepast behalve dit rapport.

---

## (a) Resultaat `verify:cycles`

```
$ flock /tmp/ops-zwaar.lock node scripts/verify-cycles.mjs
OK — geen circulaire imports in 1141 modules onder src/ en headless/mcp-server/src/.
```

Exit 0. **Geen runtime- (value-)cycli.** Mijn eigen graaf bevestigt dit: over value-edges zijn er 0 SCCs — de value-graaf van `src/` is een DAG (1022 modules, 4548 value-edges, 1500 type-only edges). Wél cycli als type-only edges meegeteld worden — zie (b) en finding 1.

## (b) Importgraaf `src/`

### Sterk-verbonden componenten (Tarjan, alle edges incl. `import type`)

| SCC-grootte | Aantal | Lagen in de SCC |
|---|---|---|
| **199 modules** | 1 | services 108, state 82, types 6, engine 6, utils 5, i18n 4, extensions 1, components 1 |
| 5 | 1 | `engine/calendar/{canadianHolidays,holidays}` + `types/{calendar,library,resource}` |
| 3 | 1 | `types/{barColor,taskGrid,view}` |
| 2 | 6 | `engine/scheduler/scheduleAnalysis ↔ CPMSolver`, `engine/scheduler/ResourceLeveler ↔ utils/taskDefaults`, `services/ifc/ifcx/fields/sequenceSourceFields ↔ sequenceFields`, `services/fileAccess/superCloudHost ↔ siteHost`, `components/layout/Ribbon/useCommandBinding ↔ ribbonConfig.tsx`, `extensions/helpApi ↔ extensionApi` |

Op value-only edges: geen SCCs (>1) — consistent met `verify:cycles`.

### 15 langste importketens vanaf `src/main.tsx` naar `engine/`/`services/` (lengte = aantal modules)

Alle 15 delen dezelfde romp: `main.tsx → App.tsx → components/canvas/GanttWorkspace → task-grid/{GanttTaskGrid,FullTaskGrid,TaskCellEditor,RelationCellEditor} → canvas/TaskTooltipContent → hooks/displayDate → state/appStore → appStoreFactory → slices/fileSlice → openSourceDocument → externalSource → documentActivation → services/library/{index,libraryIfc} → services/formatRegistry → services/ifc/foreign/ifcBytesRoute → ifcReadWithXer → xer/xerReader → xerScheduleOptions → xerResources → xerResourceAssignments → p6/p6xmlWriter → ifc/minuteModelWrite → state/migrations/minuteModel → engine/work/workRuleApply → utils/taskDefaults → utils/taskDuration → services/subdayIo → …`

| # | lengte | eindpunt |
|---|---|---|
| 1 | 33 | `src/services/ifc/ifcErrors.ts` |
| 2 | 32 | `src/engine/scheduler/duration.ts` |
| 3 | 32 | `src/engine/scheduler/CalendarEngine.ts` |
| 4 | 32 | `src/services/ifc/isoDuration.ts` |
| 5 | 32 | `src/services/ifc/ifcClock.ts` |
| 6 | 31 | `src/services/fileAccess/superCloudHost.ts` |
| 7 | 31 | `src/engine/scheduler/resolveCalendar.ts` |
| 8 | 31 | `src/engine/scheduler/conventions/registry.ts` |
| 9 | 31 | `src/services/subdayIo.ts` |
| 10 | 31 | `src/engine/calendar/workdayRules.ts` |
| 11 | 31 | `src/engine/scheduler/splitWalk.ts` |
| 12 | 30 | `src/services/fileAccess/siteHost.ts` |
| 13 | 30 | `src/engine/scheduler/splitEdit.ts` |
| 14 | 30 | `src/engine/contour/contourEngine.ts` |
| 15 | 30 | `src/engine/work/workTriangle.ts` |

### Per top-map: nodes en in/out edges

| top-map | nodes | out | in | outValue | inValue |
|---|---|---|---|---|---|
| services | 333 | 1833 | 1488 | 1382 | 1178 |
| components | 254 | 1710 | 638 | 1481 | 608 |
| state | 136 | 1085 | 939 | 757 | 739 |
| engine | 130 | 675 | 897 | 422 | 758 |
| utils | 74 | 191 | 866 | 141 | 851 |
| types | 14 | 19 | 840 | 0 | 174 |
| hooks | 41 | 172 | 133 | 159 | 127 |
| extensions | 21 | 108 | 72 | 67 | 50 |
| i18n | 11 | 12 | 62 | 7 | 58 |
| core | 2 | 15 | 1 | 11 | 0 |

Grootste cross-map value-edges: components→state 260, components→utils 257, services→utils 202, components→engine 177, services→engine 155, engine→utils 153, **state→engine 145**, **state→services 144**, state→utils 113, components→hooks 92, **components→services 76**, **services→state 64**, hooks→state 56, **utils→engine 28**, utils→services 19, utils→state 11, **engine→services 1**, **services→components 1**, hooks→engine 3, i18n→services 2.

Grootste hubs (inkomende value-imports): `state/appStore.ts` **185**, `utils/dateUtils.ts` 118, `components/icons/index.ts` 103, `utils/taskDates.ts` 56, `utils/taskDuration.ts` 52, `utils/taskHierarchy.ts` 52, `engine/scheduler/duration.ts` 51, `state/helpArticles.ts` 49, `utils/settingsStore.ts` 46, `components/common/Dialog.tsx` 44.

## (c) Cross-layer leaks die de AST-gates niet dekken

Bestaande gates: `verify:conventions` (alleen `src/engine/` + `utils/p6SuspendResume.ts`: geen bronformaat-lezen), `verify:store-boundaries` (ifcx-closure en `documentData.ts` mogen niet bij state/slices/components/hooks; `core/`, `state/runtime/`, `mcp/tools`, saveWorker, headless MCP mogen geen appStore-singleton; adapters geen `.getState/.setState`), `verify:gantt-boundaries` (GanttRenderer mag geen react/zustand/components; FullTaskGrid geen renderer). **Niet gedekt:** engine→services, services→state (buiten ifcx), services→components, components→services, components→engine, components→state-mutaties buiten hooks, state→engine, utils→engine, i18n→services.

### De 15 interessantste findings

1. **Ernst: hoog** [BEVESTIGD] — Type-only mega-SCC van **199 modules** die over álle lagen heen cyclisch is (services 108, state 82, types 6, engine 6, utils 5, i18n 4, extensions 1, components 1). Voorbeelden: `src/state/documentContract.ts:10-12` importeert type uit `engine/scheduler/{CPMSolver,recordedDates,ResourceLoad}`; `src/services/xer/xerReader.ts:38` type uit `engine/scheduler/recordedDates`; `src/engine/view/visibleRows.ts:2-4` type (`FieldRef`, `ViewState`) uit `state/slices/types`. Runtime is dit onschadelijk (esbuild/tsc wissen type-imports, vandaar `verify:cycles` OK), maar type-cycli over lagen zijn precies waar import-cycli beginnen zodra iemand `import type` vergeet.
   **Refactorvoorstel:** verplaats de gedeelde types naar `src/types/` (bladtypes) en breek state↔services↔engine type-edges; voeg een `verify:cycles --type-only` modus toe die SCCs >2 op type-edges blokkeert.

2. **Ernst: hoog** [BEVESTIGD] — engine→services value-lek: `src/engine/renderer/GanttRenderer.ts:16` `import { assignmentsForTask, computeBarColors } from '@/services/print/barColors'` (plus `:17` type `BarColorContext` uit `services/print/barColorCategories`). `verify-gantt-boundaries.mjs:150-162` blokkeert in GanttRenderer alleen react/zustand/components — niet `src/services/`.
   **Refactorvoorstel:** verplaats `barColors`/`barColorCategories` naar `engine/renderer/` (of de gedeelde types naar `types/barColor.ts`) en voeg `src/services/` toe aan de GanttRenderer-gate.

3. **Ernst: hoog** [BEVESTIGD] — services→components: `src/services/print/barColorCategories.ts:1` `import { fieldsEqual, groupFieldList } from '@/components/viewControls/fieldCatalog'`; `fieldCatalog.ts:3` importeert op zijn beurt type uit `state/slices/types`. Samen met finding 2 ontstaat een indirecte keten engine→services→components die `verify-gantt-boundaries` niet ziet (die checkt alleen directe imports).
   **Refactorvoorstel:** verplaats `fieldsEqual`/`groupFieldList` naar `utils/collections.ts`; voeg een gate toe: `src/services/` mag niets uit `src/components/` importeren.

4. **Ernst: middel** [BEVESTIGD] — 71 componentbestanden buiten `hooks/` roepen direct state/service-functies aan (119 calls naar `src/state/*`, 127 naar `src/services/*`). Duidelijkste slice-mutaties buiten hooks: `src/components/canvas/contextMenuScope.ts:30,34,51,93,123,127` (`insertTaskRelativeToScope`, `addTaskNearSelection`, `appTaskBulkActions.*`, `planStoredProgressEdit`, `deleteTasksBulk`, `dissolveTasksBulk`), `src/components/canvas/GanttCanvas.tsx:348-357,975,1063` (`addTaskAtEnd`, `settleNewTaskMeasure`, `requestRelationAssign`, `createRelationDraftWithFeedback`), `src/components/layout/Ribbon/ribbonWidgets.tsx:254,323,367,379,422` (`addTaskNearSelection`, `chainOrder`, `linkTasksInChain`, `requestRelationAssign`, `searchDependentProjectsManually`).
   **Refactorvoorstel:** verplaats deze aanroepen naar hooks (`components/canvas/hooks/`, `components/layout/Ribbon/hooks/`); componenten consumeren alleen hooks. Gate: niet-hook bestanden onder `components/` mogen geen value-imports uit `state/` (behalve `appStore`, `slices/types`) hebben.

5. **Ernst: middel** [BEVESTIGD] — components→services: 76 value-edges, o.a. `src/components/ribbon/ai/AiServerGroup.tsx:5` (`startMcpServer`/`stopMcpServer`, aangeroepen `:48-49`), `src/components/settings/catalog/settingsCatalog.tsx:14` (`applyAiModeLive`), `src/components/panels/IFCPanel.tsx:4-5` (`writeIFC` via `ifcWriter`, aangeroepen `:38`), `src/components/panels/ReportPanel.tsx:6-13,223,225` (print/pdf/fileAccess; `paginateCanvasToPdfBytes` `:210`), `AiSafetyGroup.tsx:8-9`, `AiConnectionGroup.tsx:6`, `Backstage.tsx:247-248,409,419`. Geen gate dekt dit.
   **Refactorvoorstel:** verpak in hooks (`useMcpServerToggle`, `useReportExport`, `useIfcExport`) en voeg een AST-gate toe: `components/` mag `services/` alleen via `hooks/` bereiken.

6. **Ernst: middel** [BEVESTIGD] — state→engine: **145 value-edges (+33 type-only)**, en geen enkele gate dekt dit. Ook UI-slices leunen op engine-internals: `src/state/slices/uiSlice.ts:9,11,15` (`maxGanttZoom` uit `engine/renderer/timelineTiers`, `milestoneRunHeads`/`uniqueTaskIds` uit `engine/view/visibleRows`), `src/state/slices/viewSlice.ts:3,7,12,16` (`timelineTiers`, `visibleRows`, `layoutPresets`, `taskGrid/preferences`). Orchestratie (bijv. `scheduleSlice.ts:7` → `solveProject` in `runCPM`; `documentActivation.ts:2-13`) is by design, maar de breedte niet.
   **Refactorvoorstel:** gate "state mag alleen engine-entrypoints importeren" (bijv. `engine/scheduler/{solveProject,solveInput,resolveCalendar}`); verplaats `maxGanttZoom`/`TIMESCALE_ZOOM` naar een engine-onafhankelijke constantsmodule (`types/view.ts` of `utils/` zonder engine-imports).

7. **Ernst: middel** [BEVESTIGD] — utils→engine: 28 value-edges vanuit de drukst-geïmporteerde laag (utils: 851 in-edges): `src/utils/taskDefaults.ts:5-16` (`resolveCalendar`, `CalendarEngine`, `duration`, `splitEdit`, `contourEngine`, `workTriangle`), `utils/taskDuration.ts:8-10`, `utils/ganttViewport.ts:5-7`, `utils/settingsStore.ts:22,35`, `utils/taskDateLabel.ts:4-6`, `utils/reportSettings.ts:9,12`. Hierdoor is engine indirect vanaf álle lagen bereikbaar — dit verklaart de lange ketens in (b).
   **Refactorvoorstel:** splits `utils/` in puur (dateUtils, collections, …) en engine-gebonden helpers; verplaats de engine-gebonden naar `engine/` of een `utils/engineBridge.ts` die wél als enige utils→engine mag.

8. **Ernst: middel** [BEVESTIGD] — services→state: 64 value-edges buiten de gates. `verify-store-boundaries` dekt alleen de ifcx-closure + `documentData.ts` en het appStore-singleton in mcp/tools. Niet gedekt: `src/services/actualAutosave/fileAutoSave.ts:13-46` (12 state-imports: `prepareIfcOutput`, `ifcSaveInput`, `documentSaveState`, `dialogStack`, `ifcForeignGuard`, `knownTargetGuard`, …), `src/services/library/libraryIfc.ts:3` (`createDefaultProject` uit `state/slices/projectSlice`), `services/recovery/*`, `services/mcp/{server,backup,freshness}.ts` (appStoreContext buiten de toegestane compositiefuncties).
   **Refactorvoorstel:** breid `verify-store-boundaries` uit met een expliciete allowlist voor services→state; verplaats `createDefaultProject` naar een engine/types-bladmodule.

9. **Ernst: laag** [BEVESTIGD] — i18n→services: 2 value-edges: `src/i18n/config.ts:4` (`runsEmbedded`, `siteLanguageHints` uit `services/fileAccess/siteHost`), `src/i18n/activityFieldText.ts:1` (`FIELD_CAP`, `TRUNCATE_MARKER` uit `services/mcp/activityLog`). i18n wordt als een van de eersten geladen (`src/main.tsx:3`).
   **Refactorvoorstel:** verplaats de constanten naar `i18n/` zelf of `types/`; gate i18n→services.

10. **Ernst: laag** [BEVESTIGD] — engine→state type-only: `src/engine/view/visibleRows.ts:2-4` importeert `FieldRef`, `FilterNode`, `GroupLevel`, `SortLevel`, `ViewState` uit `state/slices/types`. De engine leent UI-typen uit de state-laag.
    **Refactorvoorstel:** `ViewState`/`FilterNode`/`FieldRef` horen in `src/types/view.ts` (bestaat al) — laat engine en state dáárvandaan importeren.

11. **Ernst: laag** [BEVESTIGD] — 6 type-only 2-cycli: `engine/scheduler/scheduleAnalysis.ts:5 ↔ CPMSolver.ts:19`, `engine/scheduler/ResourceLeveler.ts:12 ↔ utils/taskDefaults.ts:6`, `services/ifc/ifcx/fields/sequenceSourceFields ↔ sequenceFields`, `services/fileAccess/superCloudHost ↔ siteHost`, `components/layout/Ribbon/useCommandBinding ↔ ribbonConfig.tsx`, `extensions/helpApi ↔ extensionApi`.
    **Refactorvoorstel:** bij de type-only helft het gedeelde type naar `types/` verplaatsen; bij `ribbonConfig`/`useCommandBinding` de gedeelde constanten in een derde module zetten.

12. **Ernst: middel** [BEVESTIGD] — hub-concentratie: `src/state/appStore.ts` heeft **185** inkomende value-imports (verreweg de grootste hub), `utils/dateUtils.ts` 118, `components/icons/index.ts` 103. Elke nieuwe module landt in deze knopen, wat de graaf ondoorzichtig maakt en toekomstige cycli verbergt.
    **Refactorvoorstel:** façade per domein (componenten importeren `useTaskStore()`/`useViewStore()` in plaats van alles uit `useAppStore`); niet dringend, wel de hoogste leverage voor de graafstructuur.

13. **Ernst: info** [BEVESTIGD] — de 15 langste ketens (30-33 modules) delen één romp die eindigt in `state/documentActivation.ts` (engine-imports `:2-13`) → `services/library` → `formatRegistry` → ifc/xer/p6 → `state/migrations/minuteModel.ts:6-13` → `engine/work/workRuleApply` → `utils/taskDefaults` → `utils/taskDuration` → `subdayIo`. Merk op: de keten loopt via **state/migrations/minuteModel** het engine in — een migratie die engine implementeert.
    **Refactorvoorstel:** splits `documentActivation` per formaat/route; verplaats `minuteModel`-migratie naar `engine/` of een dedicated `migrations/` met alleen engine+types als dependencies.

14. **Ernst: info** [BEVESTIGD] — `verify:cycles` werkt en is groen (1141 modules, geen cycli; exit 0). Aanbeveling: voeg de type-only modus toe uit finding 1 — dáár zitten wél de cycli (199-module SCC).

15. **Ernst: middel** [VERMOED] — components→engine: 177 value-edges in totaal, waarvan 146 in niet-hook componentbestanden, o.a. `src/components/canvas/GanttCanvas.tsx:35,54-55` (`engine/view/visibleRows`, `engine/taskGrid/trace`, `engine/startEditConstraint`). `verify-gantt-boundaries` dekt alleen FullTaskGrid→renderer. Vermoed (niet hard) dat veel engine/view-reads pure getters zijn en acceptabel; de mutatie-achtige engine-aanroepen zijn het probleem.
    **Refactorvoorstel:** definieer een read-façade `engine/view/selectors` die componenten wél mogen importeren; gate de rest van `engine/` voor components.

---

## Samenvatting

- `verify:cycles` is groen: **geen runtime-cycli** in 1141 modules; de value-graaf van `src/` (1022 modules, 4548 value-edges) is een DAG — mijn eigen Tarjan bevestigt 0 SCCs.
- Wél een **type-only mega-SCC van 199 modules** over services/state/types/engine/utils/i18n heen (finding 1) — de kiem voor toekomstige runtime-cycli; voeg `verify:cycles --type-only` toe.
- De langste ketens (30-33 modules) delen één romp via `appStore → fileSlice → documentActivation → services/library → ifc/xer/p6 → state/migrations/minuteModel → engine`; `documentActivation` is de dikke orchestrator om te splitsen (finding 13).
- Gate-gaten: engine→services (1 edge, `GanttRenderer.ts:16`), services→components (`barColorCategories.ts:1`), services→state (64 edges, o.a. `fileAutoSave.ts`, `libraryIfc.ts:3`), components→services (76), components→engine (177), state→engine (145), utils→engine (28), i18n→services (2) — geen van deze richtingen wordt door een AST-gate gedekt.
- Componenten roepen direct slice-mutaties aan buiten hooks in 71 bestanden (o.a. `contextMenuScope.ts`, `GanttCanvas.tsx:348+`, `ribbonWidgets.tsx:254+`) — verplaats naar hooks.
- Hubs: `appStore.ts` 185 in-edges, `dateUtils.ts` 118 — façade-per-slice verkleint de graaf.
- Top refactor-leverage: (1) gedeelde types naar `src/types/`, (2) `barColors`/`fieldCatalog` uit services/components naar engine/utils, (3) `documentActivation` splitsen, (4) gates toevoegen voor de zes ongedekte richtingen.
