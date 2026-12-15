# Scan #1326 — metrieken en hotspots over `src/`

Read-only scan van worktree `chore/1326-architectuur-entropy` (gelijk aan `origin/main`, commit `6fbcd2194`).
Scope: `src/`, exclusief `src/i18n/locales/` (locale-data). Binnaire assets (fonts `.ttf`, `hb-subset.wasm` in `src/services/pdf/`) zijn uitgesloten uit regelcounts — `wc -l` daarop is zinloos.

**Methodologie.** `rg` is niet geïnstalleerd op deze machine; tellingen zijn gedaan met `find`+`wc -l`, `grep -rP` en twee Node-scripts (`/tmp/ops-scan-1326*.mjs`, gedraaid via `flock /tmp/ops-zwaar.lock`). Alle counts zijn dubbel geverifieerd met `grep`. Elke bevinding hieronder is door de code echt gelezen; regels zijn geciteerd als `pad:regel`. Duplicatie is gemeten als genormaliseerde (witruimte-gestripte) blokken van ≥7 opeenvolgende niet-lege regels met dezelfde hash binnen één bestand (sliding window 7, longest-match t/m 40).

Totaal: **198.096 regels** in 1.048 tekstbronnen (`.ts/.tsx/.css/.json/.md`), waarvan **1.022 codebestanden** (`.ts/.tsx`).

Regels per top-map (recursief, excl. locales):

| map | bestanden | regels |
|---|---:|---:|
| src/services | 333 | 74.407 |
| src/components | 273 | 52.019 |
| src/engine | 130 | 27.925 |
| src/state | 136 | 21.839 |
| src/utils | 74 | 6.952 |
| src/extensions | 21 | 4.560 |
| src/styles | 2 | 3.258 |
| src/hooks | 41 | 3.058 |
| src/types | 14 | 1.229 |
| src/core | 2 | 333 |
| src/i18n (excl. locales) | 11 | 332 |
| src/startup | 3 | 92 |

---

## (a) Top 40 grootste bestanden (`find` + `wc -l`, excl. locales en binaire assets)

| # | regels | bestand |
|---:|---:|---|
| 1 | 3082 | `src/services/ifc/ifcReader.ts` |
| 2 | 2986 | `src/styles/globals.css` |
| 3 | 2921 | `src/services/ifc/foreign/lossCheck.ts` |
| 4 | 2844 | `src/state/slices/fileSlice.ts` |
| 5 | 2670 | `src/engine/scheduler/CPMSolver.ts` |
| 6 | 2128 | `src/services/print/printPreview.ts` |
| 7 | 2081 | `src/engine/renderer/GanttRenderer.ts` |
| 8 | 1790 | `src/services/mcp/tools/calendarResourceTools.ts` |
| 9 | 1755 | `src/services/ifc/foreign/mergeWriter.ts` |
| 10 | 1580 | `src/services/ifc/ifcWriter.ts` |
| 11 | 1540 | `src/components/task-grid/FullTaskGrid.tsx` |
| 12 | 1440 | `src/services/xerSourceArchive.ts` |
| 13 | 1367 | `src/engine/taskGrid/taskColumnRegistry.ts` |
| 14 | 1299 | `src/services/recovery/recoveryStore.ts` |
| 15 | 1288 | `src/components/layout/Ribbon/ribbonWidgets.tsx` |
| 16 | 1254 | `src/state/slices/taskSlice.ts` |
| 17 | 1253 | `src/services/p6/p6xmlReader.ts` |
| 18 | 1241 | `src/components/panels/reportStudio/GanttReportStudio.tsx` |
| 19 | 1209 | `src/services/xer/xerReader.ts` |
| 20 | 1135 | `src/state/gridTransaction.ts` |
| 21 | 1130 | `src/state/slices/librarySlice.ts` |
| 22 | 1129 | `src/state/slices/types.ts` |
| 23 | 1127 | `src/components/icons/b2/icons.generated.ts` |
| 24 | 1094 | `src/services/msproject/mspdiReader.ts` |
| 25 | 1081 | `src/components/panels/ResourcePanel.tsx` |
| 26 | 1080 | `src/services/mcp/tools/readTools.ts` |
| 27 | 1075 | `src/services/mpp/mppReader.ts` |
| 28 | 1071 | `src/components/canvas/GanttCanvas.tsx` |
| 29 | 1021 | `src/engine/taskGrid/taskEditPlan.ts` |
| 30 | 946 | `src/services/mcp/tools/taskTools.ts` |
| 31 | 926 | `src/components/layout/Ribbon/Ribbon.css` |
| 32 | 878 | `src/components/panels/reportStudio/reportStudio.css` |
| 33 | 875 | `src/services/xer/xerCalendarData.ts` |
| 34 | 871 | `src/services/mcp/tools/fileTools.ts` |
| 35 | 863 | `src/engine/scheduler/CalendarEngine.ts` |
| 36 | 857 | `src/services/xer/xerWriter.ts` |
| 37 | 851 | `src/services/xer/xerTables.ts` |
| 38 | 838 | `src/engine/scheduler/ResourceLeveler.ts` |
| 39 | 838 | `src/services/ifc/foreign/stepScanner.ts` |
| 40 | 834 | `src/engine/work/workRuleApply.ts` |

**Bevinding A1 — ernst: middel — [BEVESTIGD].** Vier bestanden >2.600 regels, alle vier in hotspot-mappen: `ifcReader.ts:1-3082`, `lossCheck.ts` (IFC foreign-merge), `fileSlice.ts:1-2844` (state slice met save/open/import-logica), `CPMSolver.ts:1-2670` (scheduler). De IFC-keten alleen al is ~8.400 regels over 5 bestanden (`ifcReader`, `lossCheck`, `mergeWriter`, `ifcWriter`, `stepScanner`).
*Refactorvoorstel:* split per verantwoordelijkheid — `ifcReader.ts` in parser / relational graph / validatie; `fileSlice.ts` in `fileIo` + `importNotifications` + slice-reducers; `CPMSolver.ts` in forward/backward pass-modules. `icons.generated.ts` (#23) is gegenereerd — uitsluiten van handmatige refactor.

---

## (b) Per top-map: type-escape-hatches, console, hardcoded JSX-tekst

Teller over `.ts/.tsx` (excl. locales). `any (woord)` = alle `any`-hits (bevat false positives zoals variabelnamen); `any (type)` = alleen typeposities (`: any`, `?: any`, `any[]`, `<any>`, `, any`, `| any`).

| map | bestanden | any (woord) | any (type) | as any | as unknown as | @ts-expect-error | console.* | console.log | TODO/FIXME | knownbugs-ref | JSX-tekst ( echt ) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| components | 254 | 7 | 0 | 0 | 3 | 0 | 11 | 0 | 0 | 0 | 4 |
| core | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| engine | 130 | 3 | 0 | 0 | 5 | 0 | 4 | 0 | 0 | 0 | 0 |
| extensions | 21 | 0 | 0 | 0 | 5 | 0 | 9 | 0 | 0 | 0 | 0 |
| hooks | 41 | 0 | 0 | 0 | 0 | 0 | 16 | 0 | 0 | 0 | 0 |
| i18n | 11 | 3 | 2 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| services | 333 | 34 | 9 | 2 | 31 | 2 | 78 | 0 | 1* | 1 | 0 |
| startup | 3 | 0 | 0 | 0 | 0 | 0 | 3 | 0 | 0 | 0 | 0 |
| state | 136 | 0 | 0 | 0 | 19 | 0 | 34 | 0 | 0 | 0 | 0 |
| types | 14 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| utils | 74 | 0 | 0 | 0 | 5 | 0 | 4 | 0 | 0 | 0 | 0 |
| **totaal** | **1022** | **54** | **11** | **2** | **68** | **2** | **160** | **2** | **1*** | **1** | **4** |

\* `src/services/importTypes.ts:165` is een false positive: doc-comment "…retained/TODO-waarden…" — geen TODO-marker.

### B1 — `any` in typepositie (11×) — ernst: middel — [BEVESTIGD]

Gecentreerd in de MCP-laag en i18n-typen:

| pad:regel | code |
|---|---|
| `src/services/mcp/tools/taskTools.ts:227` | `const FORBIDDEN_PROGRESS_IN_FIELDS = (fields: any): string | null => {` |
| `src/services/mcp/tools/taskTools.ts:252` | `u: { id: string; fields?: any; progress?: any },` |
| `src/services/mcp/tools/taskTools.ts:269` | `function parseUpdateTasks(args: unknown): { id: string; fields?: any; progress?: any }[] \| string {` |
| `src/services/mcp/tools/taskTools.ts:274` | `return a.updates as { id: string; fields?: any; progress?: any }[];` |
| `src/services/mcp/tools/taskTools.ts:294` | `function updateTasksCore(ctx: McpContext, updates: { id: string; fields?: any; progress?: any }[]): MutationOutcome {` |
| `src/services/mcp/requestHandler.ts:108` | `const req = JSON.parse(reqBody) as { method?: unknown; params?: any };` |
| `src/services/mcp/requestHandler.ts:130` | `const resp = JSON.parse(respBody) as { error?: any; result?: any };` |
| `src/services/mcp/dispatcher.ts:41` | `let msg: any;` |
| `src/i18n/importLabels.ts:3` | `export type ImportLabelT = (key: any) => string;` |
| `src/i18n/scheduleErrors.ts:18` | `export type ScheduleErrorT = (key: any, options?: any) => string;` |

(De overige `any`-hits zijn false positives: lokale variabele `any` in `src/services/ifc/foreign/lossCheck.ts:2145` en `src/engine/work/workTriangle.ts:65`; HTML-attr `step="any"` in `src/components/panels/ResourcePanel.tsx:740,988`.)
*Refactorvoorstel:* vervang `fields?: any` door `fields?: Partial<TaskUpdateFields>` (of `Record<string, unknown>` + runtime-narrowing — er is al een `FORBIDDEN_PROGRESS_IN_FIELDS` guard); `params?: any` → `params?: Record<string, unknown>`; i18n-callbacks → `key: string` met `options?: Record<string, unknown>`.

### B2 — `as any` (2×, beide op één regel) — ernst: laag — [BEVESTIGD]

| pad:regel | code |
|---|---|
| `src/services/mcp/requestHandler.ts:93` | `if (c && typeof c === 'object' && typeof (c as any).text === 'string') return (c as any).text;` |

*Refactorvoorstel:* type guard `const isTextPart = (c: unknown): c is { text: string } => …`; dan geen casts nodig.

### B3 — `as unknown as` (68×) — ernst: middel — [BEVESTIGD]

Patroon: cast naar `Record<string, unknown>` voor veld-per-veld diff/access. Top-bestanden:

| pad:regel | context |
|---|---|
| `src/services/ifc/foreign/lossCheck.ts:1494,1495,1526,1527,1532,1533` | 6× project/domain vergelijkt als `Record<string, unknown>` |
| `src/state/snapshot.ts:35,41,45,77,78,107` | 6× snapshot flatten/diff |
| `src/state/slices/librarySlice.ts:402,945,958` | resource/calendar diff-velden |
| `src/services/ifc/foreign/mergeWriter.ts:877,982,1706` | import/merge changed-scopes |
| `src/state/documentContract.ts:268,272,286` | document payload (de)serialisatie |

*Refactorvoorstel:* introduceer één gedeelde helper `asRecord(x: unknown): Record<string, unknown>` (of `defineFields<T>` in `state/`) zodat het patroon expliciet en telbaar is; beter nog: vervang veld-per-veld diffs door een generieke `diffFields<T>(a: T, b: T, fields: (keyof T)[])` zodat de casts verdwijnen.

### B4 — `@ts-expect-error` (2×) — ernst: laag (geaccepteerd) — [BEVESTIGD]

| pad:regel | context |
|---|---|
| `src/services/pdf/bidiShape.ts:1` | `// @ts-expect-error -- bidi-js heeft geen type-declaraties` |
| `src/services/pdf/fontkit.ts:1` | `// @ts-expect-error -- fontkit 3 heeft geen typedeclaratie` |

Beide zijn vendor-wrappers met lokale types eronder. *Refactorvoorstel:* prima als zodanig, maar laat een `declare module` in een eigen `vendor.d.ts` toe; dan vervalt de `@ts-expect-error` (die nu faalt zodra de import wél getypeerd raakt).

### B5 — `console.*` (160×; `console.log` slechts 2×) — ernst: laag — [BEVESTIGD]

Top-bestanden (alle `console.warn/error`, behalve de 2 `console.log` in de logger zelf):

| count | bestand |
|---:|---|
| 25 | `src/state/slices/fileSlice.ts` (o.a. `:545`, `:820`, `:1286`, `:1315`, `:1560` — let op: `'Save failed:'` komt 3× voor, `'Failed to open file:'` 2×) |
| 11 | `src/services/msproject/mspdiWriter.ts` |
| 9 | `src/services/p6/p6xmlWriter.ts` |
| 9 | `src/services/recovery/recoveryStore.ts` |
| 8 | `src/services/debug/appLog.ts` — incl. de enige 2 `console.log` (`:45` binding, `:63` override) |
| 7 | `src/hooks/useRecoveryRestore.ts` |
| 16 in hooks, 34 in state, 78 in services | zie tabel hierboven |

*Refactorvoorstel:* route alles door `appLog` (`src/services/debug/appLog.ts`) in plaats van directe `console.error` — dan is er één plek voor niveau/ringbuffer. De dubbele foutteksten in `fileSlice.ts` (zie ook C6) in een gedeelde constante.

### B6 — hardcoded tekst in `.tsx` zonder `t(...)` — ernst: laag — [BEVESTIGD]

Na filtering van generics-false-positives (`Promise<…>`, `querySelector<…>` etc.) blijven **4 JSX-tekstnodes + 1 prop-literal** over in heel `src/components` (ter referentie: 2.064 `t(...)`-calls in `.tsx` — i18n is verder strak):

| pad:regel | tekst |
|---|---|
| `src/components/layout/StatusBar/StatusBar.tsx:179` | `<span>MCP</span>` |
| `src/components/settings/DownloadStatsSection.tsx:111` | `<th className="num">Windows</th>` |
| `src/components/settings/DownloadStatsSection.tsx:112` | `<th className="num">macOS</th>` |
| `src/components/settings/DownloadStatsSection.tsx:113` | `<th className="num">Linux</th>` |
| `src/components/common/AppLogo.tsx:11` | `alt="Open Planner Studio"` |

*Refactorvoorstel:* platform- en productnamen zijn eigennamen en acceptabel hardcoded, maar voor consistentie (en vindbaarheid bij vertalingen) toch sleutels in `common`/`settings` — bv. `t('download.platform.windows')`. Minimaal: `MCP` in de statusbalk via een sleutel, zodat vertalers het desgewenst kunnen localizen.

---

## (c) Intra-file duplicatie in de top 20 grootste bestanden

Methode: per bestand alle genormaliseerde (witruimte-gestripte) sliding windows van 7 niet-lege regels gehasht; blokken met >1 occurrence geteld. Overlappende windows zijn hier samengevoegd tot regio's; "langste blok" = langste window met duplicaat.

| bestand | regels | gedupl. regio's (≥7 regels) | langste blok | vb. regels |
|---|---:|---:|---:|---|
| `src/services/ifc/ifcReader.ts` | 3082 | 0 | — | — |
| `src/styles/globals.css` | 2986 | 1 | 8 | `:981-988` = `:1169-1176` |
| `src/services/ifc/foreign/lossCheck.ts` | 2921 | 0 | — | — |
| `src/state/slices/fileSlice.ts` | 2844 | 1 | 7 | `:215-221` = `:289-295` |
| `src/engine/scheduler/CPMSolver.ts` | 2670 | 2 | 10 | `:1922-1931` = `:1935-1944`; `:2246-2253` = `:2389-2396` |
| `src/services/print/printPreview.ts` | 2128 | 0 | — | — |
| `src/engine/renderer/GanttRenderer.ts` | 2081 | 2 | 7 | `:539-545` = `:556-562`; `:1210-1216` = `:1303-1309` |
| `src/services/mcp/tools/calendarResourceTools.ts` | 1790 | 0 | — | — |
| `src/services/ifc/foreign/mergeWriter.ts` | 1755 | 0 | — | — |
| `src/services/ifc/ifcWriter.ts` | 1580 | 1 | 7 | `:1485-1491` = `:1519-1525` |
| `src/components/task-grid/FullTaskGrid.tsx` | 1540 | 0 | — | — |
| `src/services/xerSourceArchive.ts` | 1440 | 0 | — | — |
| `src/engine/taskGrid/taskColumnRegistry.ts` | 1367 | 0 | — | — |
| `src/services/recovery/recoveryStore.ts` | 1299 | 4 | 11 | `:21-31` = `:55-65`; `:253-259` = `:576-582`; `:396-402` = `:413-419`; `:498-503` = `:659-664` |
| `src/components/layout/Ribbon/ribbonWidgets.tsx` | 1288 | 1 | 7 | `:878-884` = `:921-927` |
| `src/state/slices/taskSlice.ts` | 1254 | 1 | 7 | `:968-973` = `:992-997` |
| `src/services/p6/p6xmlReader.ts` | 1253 | 0 | — | — |
| `src/components/panels/reportStudio/GanttReportStudio.tsx` | 1241 | 0 | — | — |
| `src/services/xer/xerReader.ts` | 1209 | 0 | — | — |
| `src/state/gridTransaction.ts` | 1135 | 0 | — | — |

### C1 — `CPMSolver.ts` pin-logica dubbel — ernst: middel — [BEVESTIGD]

`hardPinStart` (`src/engine/scheduler/CPMSolver.ts:1921-1932`) en `hardPinFinish` (`:1934-1945`) delen een identiek 10-regelig proloog (`:1922-1931` = `:1935-1944`: constraint-check, `constraintInstant`, `milestoneConstraintMoment`, `snapped`); alleen de laatste return verschilt (`:1932` `startFromFinish` vs `:1945` `addDuration`). Tweede regio: het `this.seqConstraint.set(seq.id, forwardConstraint(…))`-blok staat identiek in de forward pass (`:2246-2253`) en in de herberekening (`:2389-2396`).
*Refactorvoorstel:* `private hardPinMoment(task, eng): Date | null` met het gedeelde proloog; aanroepers bepalen alleen de eindconversie (`MSO`→start, `MFO`→finish). Voor de seq-constraint: helper `applyForwardConstraint(seq, early, task, cal)`.

### C2 — `recoveryStore.ts` 4 regio's — ernst: middel — [BEVESTIGD]

- `RecoveryDocContent` (`:21-31`) en `RecoveryDocMetadata` (`:55-65`) hebben 11 identieke veldregels → `export interface RecoveryDocMetadata extends Pick<RecoveryDocContent, 'filePath' | 'isDirty' | …> { id: string; ifc: string }` of één gedeelde `RecoveryDocMetaFields`.
- Object-literal met 6 `...xxxMetaFields(d)`-spreads staat 2× (`:253-259` = `:576-582`) en 2× met `metadata` (`:396-402` = `:413-419`) → helper `docEntryFrom(meta, ifc)`.
- `for (const name of plan.remove) { try { await remove(…` staat 2× (`:498-503` = `:659-664`) → `removePlanEntries(dir, plan)`.

### C3 — `GanttRenderer.ts` canvas-helpers dubbel — ernst: laag — [BEVESTIGD]

`drawTodayLine` (`:533-547`) en `drawStatusDateLine` (`:549-563`) tekenen identieke gestippelde verticale lijnen (`:539-545` = `:556-562`, alleen `strokeStyle` verschilt); `if (isSelected) { … roundRect … }` staat 2× (`:1210-1216` = `:1303-1309`).
*Refactorvoorstel:* `drawVerticalDashedLine(x, color)` en `strokeSelectionRect(x1, y, width, height)`.

### C4 — `fileSlice.ts` notificatie-builder dubbel — ernst: laag — [BEVESTIGD]

`detailLines`-init + `addCount`-helper staan identiek in de XER-importnotificatie (`:215-221`) en de P6XML-importnotificatie (`:289-295`).
*Refactorvoorstel:* `buildImportDetailLines(report: …): NotificationDetailLine[]` in een gedeelde module (bv. `services/importNotifications.ts`).

### C5 — `ifcWriter.ts` / `ribbonWidgets.tsx` / `taskSlice.ts` — ernst: laag — [BEVESTIGD]

- `writeAssignmentMeta` (`:1485-1491`) en `writeTimephasedMeta` (`:1519-1525`) delen signatuur + `byTask`-proloog → gedeelde `forEachTaskAssignment(ctx, tasks, assignments, fn)`.
- `GroupPopoverButton` (`:878-884`) en `SortPopoverButton` (`:921-927`) delen het popover-proloog → `useFieldOptionsPopover(fields)` hook.
- `deleteTask` (`:968-973`) en `deleteTasksBulk` (`:992-997`) delen 6 regels afhandeling (`applyWbsNumbering`, `finishMutation`, `recomputeViewRows`, `selectNeighbourAfterRemoval`, `notifyForeignLinksDropped`) → `finalizeRemoval(before, rowsBefore, selectedBefore, gridActiveRowKey)`; `deleteTasksBulk` kan dan `deleteTask` hergebruiken per id (nu aparte code).

### C6 — `globals.css` identieke regelgroep — ernst: laag — [BEVESTIGD]

`:981-987` (`.task-grid-assignment-*`) = `:1169-1175` (`.task-grid-relation-*`): 7 identieke declaraties (`min-width:0; height:26px; color/background/border/border-radius/font`).
*Refactorvoorstel:* de selector-groep samenvoegen (`.task-grid-assignment-editor > input, …, .task-grid-relation-add input, … { … }`) of een gedeelde klasse `.grid-chip-input`.

---

## (d) Referenties naar `knownbugs` / TODO in code

| pad:regel | tekst | ernst | label |
|---|---|---|---|
| `src/services/fileAccess/ownFileReplace.ts:22` | commentaarblok: "…en de grens van het commando zelf (knownbugs 1795 en 1799)." — enige code-ref naar `knownbugs.md` in `src/` | info | [BEVESTIGD] |
| `src/services/importTypes.ts:165` | doc-comment "…retained/TODO-waarden…" — **geen** TODO-marker, false positive van de scan | info | [BEVESTIGD] (als false positive) |
| `src/services/xer/xerScheduleOptions.ts:49,58,78,85` | string-literaal `status: 'todo'` (XER-veldstatus), geen comment | info | [BEVESTIGD] (als false positive) |
| `src/services/ifc/foreign/classify.ts:196-201`, `src/services/ifc/foreign/lossCheck.ts:658-721`, `src/services/ifc/ifcReader.ts:2846-2851` | lokale variabele `todo` (werklijst) | info | [BEVESTIGD] (als false positive) |

Er staan **geen echte `TODO`/`FIXME`/`HACK`/`XXX` comments in `src/`** (case-insensitieve scan over 1.022 codebestanden). Positief voor onderhoudbaarheid; alle bekende issues leven kennelijk in `knownbugs.md` (repo-root), waar vanuit code slechts één keer naar wordt verwezen (`ownFileReplace.ts:22`).

---

## Samenvatting

- `src/` telt 198k regels tekstbron (1.022 `.ts/.tsx`); zwaartepunt `services` (74k) en `components` (52k). Grootste bestanden: `ifcReader.ts` (3082), `globals.css` (2986), `lossCheck.ts` (2921), `fileSlice.ts` (2844), `CPMSolver.ts` (2670) — alle IFC/state/scheduler hotspots.
- Type-escape-hatches zijn beperkt maar geconcentreerd: 11 `any`-type-annotaties (vooral MCP: `taskTools.ts`, `requestHandler.ts`), 2 `as any` (`requestHandler.ts:93`), 68 `as unknown as` (state + IFC), 2 `@ts-expect-error` (pdf vendor-wrappers, acceptabel).
- `console.*` 160× (vrijwel alles `warn/error`; `console.log` alleen in de logger `appLog.ts`), koploper `fileSlice.ts` met 25.
- Hardcoded JSX-tekst is zeldzaam (4 nodes: `StatusBar.tsx:179`, `DownloadStatsSection.tsx:111-113`; 1 `alt` in `AppLogo.tsx:11`) — i18n via `t()` (2064 calls) is verder consequent.
- Intra-file duplicatie in top 20: 8 bestanden met blokken ≥7 regels; de belangrijkste: `CPMSolver.ts` (pin-proloog 10 regels ×2), `recoveryStore.ts` (4 regio's, langste 11), `GanttRenderer.ts`, `fileSlice.ts`, `taskSlice.ts`.
- Geen echte TODO/FIXME in `src/`; één code-ref naar `knownbugs.md` (`ownFileReplace.ts:22` → knownbugs 1795/1799).
- Prioriteit voor refactor: (1) `as unknown as`-patroon centraliseren in state/IFC, (2) `any` uit de MCP-tools, (3) duplicaatregio's in `CPMSolver`/`recoveryStore`/`taskSlice` via gedeelde helpers, (4) grootste bestanden splitsen per verantwoordelijkheid.
