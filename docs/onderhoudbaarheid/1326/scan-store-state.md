# Scan `src/state/` — onderhoudbaarheid (issue #1326)

Scope: 136 bestanden, ~21.839 regels in `src/state/` (slices, runtime, losse modules, migrations).
Datum: scan uitgevoerd op branch `chore/1326-architectuur-entropy` (= origin/main).

---

## (a) Slice-cohesie — cross-slice humedad

### Directe cross-slice imports
Slechts één geval van een slice die een andere slice importeert:

- **Severity: laag** [BEVESTIGD]
  `src/state/slices/historySlice.ts:13` — `import { persistedTaskGridPreferences } from './taskGridSlice'`
  Enige directe slice→slice import. verder konsekwent: alle andere slices praten alleen via de gedeelde `AppState`.

### Cross-slice mutaties (een slice schrijft velden van een andere slice)
Dit is het echte cohesie-probleem. In totaal ~56 directe cross-slice veld-mutaties, verdeeld over 11 slices:

| Slice-schrijver | Slice-eigenaar | Aantal | Voorbeelden (pad:regel) |
|---|---|---|---|
| `librarySlice` | `project` | **11** | `src/state/slices/librarySlice.ts:279,295-297,488-490,743,890-891` — `s.project.companyId/companyName/modifiedAt` |
| `documentSlice` | `ui` | **12** | `src/state/slices/documentSlice.ts:64-74` — `resetDocumentScopedUI()` reset 9 ui-velden + `scheduleShift` |
| `taskSlice` | `project` | 4 | `src/state/slices/taskSlice.ts:559-560,1234-1235` — `s.project.statusDate`, `s.project.modifiedAt` |
| `taskSlice` | `ui` | 2 | `src/state/slices/taskSlice.ts:628,659` — `s.ui.pendingPhaseAssignmentQuestion` |
| `structureSlice` | `view` | 4 | `src/state/slices/structureSlice.ts:136-137,238-239` — `s.view.group/sort` filteren bij verwijderen type |
| `resourceSlice` | `project` | 4 | `src/state/slices/resourceSlice.ts:334-337,374-376` — `s.project.calendarId` fallback bij verwijderen calendar |
| `librarySlice` | `ui` | 4 | `src/state/slices/librarySlice.ts:640-641,673-674` — `s.ui.showLibraryLinkDialog`, `s.ui.libraryRefreshNotice` |
| `projectSlice` | `ui` | 4 | `src/state/slices/projectSlice.ts:366-367,425-426` — idem als librarySlice |
| `scheduleSlice` | `ui` | 4 | `src/state/slices/scheduleSlice.ts:151,179,200-201` — notifications filter + `showScheduleShiftPanel` |
| `selectionSlice` | `ui` | 3 | `src/state/slices/selectionSlice.ts:86,134,153` — `s.ui.selectionAnchor`, `s.ui.gridActiveRowKey` |
| `fileSlice` | `ui` | 3 | `src/state/slices/fileSlice.ts:1230,1917-1918` — `s.ui.pendingFormatNotice`, library-dialog velden |
| `uiSlice` | `view` | 1 | `src/state/slices/uiSlice.ts:369` — `s.view.zoom` clamping |
| `schedulingProfileSlice` | `project` | 3 | `src/state/slices/schedulingProfileSlice.ts:48-50` — `s.project.schedulingProfile/schedulingOptions/modifiedAt` |

**Refactorvoorstel (leverage: 11 callers in librarySlice + 4 in projectSlice):**
De `librarySlice ↔ projectSlice` koppeling rond `companyId/companyName` is de grootste. Voorstel: verplaats het "bind project aan company"-gedrag naar een gedeelde actie in `projectSlice` (bijv. `bindCompany(companyId, companyName)`), zodat `librarySlice` die aanroept in plaats van direct `s.project.*` te muteren. Leverage: 11 mutaties in librarySlice + 4 in projectSlice worden dan 1 gedeelde actie. Vergelijkbaar voor `showLibraryLinkDialog/libraryRefreshNotice` (4+4+3+2 = 13 mutaties over 4 slices) → een `publishActivationSignals(signals)` helper in uiSlice.

**Refactorvoorstel (leverage: 12 resets in documentSlice):** `resetDocumentScopedUI` in `documentSlice.ts:62-75` reset 9 ui-velden + 1 schedule-veld. Voorstel: verplaats naar `uiSlice` als `resetDocumentScopedUI()` zodat documentSlice alleen `s.ui.resetDocumentScopedUI()` aanroept — of beter: een event/queue-patroon waarbij documentSlice een "documentWillActivate" publiceert en uiSlice zichzelf reset.

### Cross-slice reads (leest state van andere slice)
- **Severity: medium** [BEVESTIGD]
  `fileSlice.ts` leest `state.ui.featureFlags` **17×** (`fileSlice.ts:323,511,513-518,1035,1385,1532,1599,1632,1662,1668,1727,1750,1756,1761,2336`) en `state.ui.*` in totaal 21×. De file/import/export-laag is zo verweven met feature-flags dat elke flag-check een cross-slice read is.
  - **Refactorvoorstel:** injecteer `featureFlags` als parameter aan de import/export-functies (dependency injection), of maak een `selectors.ts` met `selectFeatureFlags(state)` zodat de afhankelijkheid expliciet is. Leverage: 21 call sites in fileSlice.
- `taskSlice.ts` leest `s.project.*` 17× (`taskSlice.ts:134,504,559,706,747,786,819,822,968,992,1030,1108,1160,1232`) — statusDate, startDate, wbsAutoNumber, defaultWorkRule. Dit is acceptabel (project is een "config"-slice), maar `s.project.statusDate = ...` muteren vanuit taskSlice (4×) is het probleem.
- `viewSlice.ts:131,138` leest `s.ui.enableQuarterHourZoom` — view leunt op ui-config.

---

## (b) Dubbele action-patronen — `beginUndoable`/`finishMutation`/`markScheduleStale` wrapping

### Telling

| Patroon | Aantal in slices | Bestanden |
|---|---|---|
| `runtime.beginUndoable(s)` | **79×** | taskSlice:18, structureSlice:14, resourceSlice:14, librarySlice:11, projectSlice:7, baselineSlice:5, sequenceSlice:3, scheduleSlice:3, fileSlice:2, selectionSlice:1, schedulingProfileSlice:1 |
| `runtime.finishMutation(s, …)` | **77×** | idem, plus storeRuntime.ts:194 (definitie) |
| `markScheduleStale(s)` / `markDateMutation(s)` | **9× direct** (20× incl. re-export) | scheduleSlice:104,194, librarySlice:758,783,923, documentActivation:123, gridTransaction:409,450,677 |

Het dominante patroon is:
```ts
set((s) => {
  runtime.beginUndoable(s);
  // ...mutatie...
  runtime.finishMutation(s, { stale: true });  // of zonder stale
});
```

**Severity: hoog** [BEVESTIGD] — 79 handmatige `beginUndoable` + 77 `finishMutation` paren over 11 slices. Elke slice herhaalt dezelfde 3-regel wrapping. Voorbeelden:
- `taskSlice.ts:501-506`, `taskSlice.ts:1116-1118`, `taskSlice.ts:938-940`
- `structureSlice.ts:70-72`, `structureSlice.ts:80-82`, `structureSlice.ts:109-111`
- `resourceSlice.ts` — 14× identieke wrapping

**Refactorvoorstel (leverage: 79 call sites):** Voeg een helper toe aan `StoreRuntime` (of een wrapper rond `set`):
```ts
runtime.mutate(set, (s) => { /* mutatie */ }, { stale: true, coalesceKey, label });
```
Dan wordt elke call site 1 regel in plaats van 3, en kan `beginUndoable`/`finishMutation` niet vergeten worden (nu 79/77 — het verschil van 2 suggereert dat er handmatig geteld moet worden of er een paar fehlen). De `finishMutation` in `storeRuntime.ts:194-201` doet al `markDocumentEdited` + `markDateMutation` + `finishUndoable` — dit kan verder verdicht worden tot één `commitMutation` die alles afhandelt.

**markScheduleStale:** 9 directe aanroepen verspreid over 5 bestanden, allemaal met hetzelfde doel: "schedule is vuil". Dit zit goed in `finishMutation({stale: true})` maar wordt los ook aangeroepen. **Refactorvoorstel:** maak `markScheduleStale`/`markDateMutation` private aan `storeRuntime` en ontsluit alleen via `finishMutation({stale})`. Leverage: 9 call sites + 20 import sites.

---

## (c) Magic strings / key-constanten op meerdere plekken

### Grid column IDs (hoogste impact)
**Severity: hoog** [BEVESTIGD]
`src/state/gridTransaction.ts` gebruikt letterlijke column-ID strings die ook in `src/engine/taskGrid/preferences.ts:35-52` (`BUILTIN_TO_COLUMN_ID`) en `src/engine/taskGrid/editors.ts:105-106` staan:

| String | Aantal in gridTransaction.ts | Locaties |
|---|---|---|
| `'task.isMilestone'` | 5 | `gridTransaction.ts:216,293,297,568` + meer |
| `'task.isHammock'` | 5 | `gridTransaction.ts:218,272,292,301,568` |
| `'task.constraint.type'` | 3 | `gridTransaction.ts:220,304,568` |
| `'task.constraint.date'` | 3 | `gridTransaction.ts:241,523,568` |
| `'task.constraint2.type'` | 3 | `gridTransaction.ts:222,307,568` |
| `'task.calendarId'` | 3 | `gridTransaction.ts:501,544,635` |
| `'task.constraint2.date'` | 2 | `gridTransaction.ts:247,523` |
| `'task.constraint.hard'` | 2 | `gridTransaction.ts:241,243` |
| `'task.time.start'` | 2 | `gridTransaction.ts:475,518` |

**Refactorvoorstel (leverage: ~25 string-vergelijkingen in gridTransaction + idem in engine):** Exporteer `GRID_COL` constanten uit `src/types/taskGrid.ts` (naast `TaskGridSurfaceId`) en gebruik die in zowel `state/` als `engine/taskGrid/`. Nu staat `BUILTIN_TO_COLUMN_ID` in engine maar niet eens geëxporteerd, en herhaalt gridTransaction de literals.

### TaskGrid surface IDs
**Severity: medium** [BEVESTIGD]
`'full-task-grid'` staat 5× letterlijk (`taskGridSlice.ts:59-61,192`, `taskGridBootstrap.ts:62`), `'gantt-task-grid'` 4× (`taskGridSlice.ts:55-57,193`). Het type `TaskGridSurfaceId` bestaat in `src/types/taskGrid.ts:9` maar de **waarden** zijn niet als constanten geëxporteerd.

**Refactorvoorstel:** voeg toe aan `src/types/taskGrid.ts`:
```ts
export const GRID_SURFACE_GANTT = 'gantt-task-grid' as const;
export const GRID_SURFACE_FULL = 'full-task-grid' as const;
```
Leverage: 9 letterlijke vermeldingen in state/.

### SaveOutcome codes
**Severity: medium** [BEVESTIGD]
`'save-as-only'` staat 5× letterlijk: `ownFileReplace.ts:40,65,122,145`, `fileSlice.ts:1378`. Het is een `SaveOutcome['code']` maar wordt als string-literal vergeleken in plaats van een gedeelde const.

**Refactorvoorstel:** definieer `export const SAVE_AS_ONLY = 'save-as-only' as const;` in het type-bestand van `SaveOutcome` (`@/services/fileAccess`) en gebruik overal. Leverage: 5 sites.

### File format literals
**Severity: medium** [BEVESTIGD]
`'ifc'` staat **21×** in `fileSlice.ts` (o.a. `:168,323,357,489,588,1007,1261,1869,2169,2175`), `'ifcx'` 8×. `DocumentFileFormat = 'ifc' | 'ifcx'` is gedefinieerd in `documentContract.ts:82` maar zonder waarde-constanten. In `documentActivation.ts:257-262` staan ook `'xer'`, `'p6xml'`, `'mspdi'`, `'mpp'`, `'ifc'` als switch-cases.

**Refactorvoorstel:** voeg `export const FMT_IFC = 'ifc' as const; export const FMT_IFCX = 'ifcx' as const;` toe aan `documentContract.ts` en gebruik in fileSlice + documentActivation. Leverage: ~30 letterlijke format-strings.

### Notification/i18n keys
**Severity: laag** [BEVESTIGD]
`'notifications.actions.undo'` 3× (`foreignLinksNotice.ts:40`, `otherWorkNotice.ts:92`, `types.ts:582`) — maar hier is het type in `types.ts:576-582` (`NotificationActionLabelKey`) wél gedefinieerd als union, dus de literals zijn type-gecheckt. Acceptabel.
`'ifcx.model.unchecked'` 3× (`fileSlice.ts:2010`, `documentSlice.ts:584`, `types.ts:226`), `'ifcx.model.opened'` 3× (`ifcxGuard.ts:86`, `fileSlice.ts:2010`, `types.ts:225`) — idem, type-gecheckt via `NotificationMessageKey` union in `types.ts:200+`. Laag risico.

### Ribbon tab literals
**Severity: laag** [VERMOED]
`uiSlice.ts` gebruikt letterlijke `'start'` (`:91,255,287-288`), `'ai'` (`:255,287`), `'table'` (`:261`), `'file'` (`:361,459-460`) — het type `RibbonTab` is gedefinieerd in `types.ts:148` als union, dus type-gecheckt. Maar geen constanten voor hergebruik.

---

## (d) Grootste bestanden (>800 regels) en deep-module-kandidaten

| Bestand | Regels | Verantwoordelijkheid | Deep-module kandidaat? |
|---|---|---|---|
| `src/state/slices/fileSlice.ts` | **2844** | File I/O: open/save/export (IFC/IFCX/XER/MPP/P6XML), recents, external sources, fingerprints, notices | **Ja — zie onder** |
| `src/state/slices/taskSlice.ts` | 1254 | Task CRUD, hierarchy (move/indent/outdent), WBS, progress, phase-questions, external links | Ja — hierarchy-logica zit nu in losse modules (`taskInsertActions.ts`, `taskTree.ts`), maar de slice zelf is nog een monoliet |
| `src/state/gridTransaction.ts` | 1135 | Grid cell-edit pipeline: validate → order → apply → commit (incl. eigen slice `createGridTransactionSlice`) | Ja — de column-ID logica (zie c) zou een eigen module kunnen zijn |
| `src/state/slices/librarySlice.ts` | 1130 | Company/pool CRUD + project↔library binding + recognition | Ja — de `companyId` sync naar project (11 mutaties) is een eigen concern |
| `src/state/slices/types.ts` | 1129 | Alle slice interfaces + value-constanten + notification types | Nee — dit is een "type-bibliotheek", geen logica. Wel: splits in `types/` per domein (nu één bestand van 1129 regels) |
| `src/state/runtime/createMcpTransactions.ts` | 829 | MCP-transaction bridge: draft → commit/rollback met lease | Redelijk — 1 bestand, 1 verantwoordelijkheid, prima |

### fileSlice.ts (2844 regels) — de duidelijkste deep-module kandidaat
**Severity: hoog** [BEVESTIGD]

Het bestand heeft drie informele secties:
1. **Regels 139-400**: ~22 export-functies voor notices/waarschuwingen (`xerImportNotice`, `exportSplitsLostNotice`, `exportModelReferencesLostNotice`, etc.) — dit is een **notice-factory** die evengoed in `src/state/notices/` zou kunnen.
2. **Regels 502-1133**: save/open flow (openFile, saveFile, saveFileAs, commitSavedDocument, fingerprints).
3. **Regels 1134-2844**: export flow + external sources + recents + document apply.

**Refactorvoorstel (leverage: 69 externe callers van fileSlice-acties):**
- Splits `fileSlice.ts` in drie modules: `fileSlice.ts` (alleen de slice-interface + orchestratie), `fileNotices.ts` (regels 139-400, ~260 regels), `fileSaveFlow.ts` en `fileExportFlow.ts` (de implementaties). De slice roept dan de flow-modules aan.
- De 21 letterlijke `'ifc'` strings (zie c) verdwijnen bij dit voorstel vanzelf als de format-constanten worden geïntroduceerd.

### gridTransaction.ts (1135 regels)
**Severity: medium** [BEVESTIGD]
Bevat zowel de pure pipeline-functies (`normalizeWrites`, `orderWritesForDependentTransitions`, `applyCellEdits`, `prepareGridWrites`) als de store-binding (`bindDefaultGridTransactionStore`, `runGridMutationAgainstStore`, `createGridTransactionSlice`). De column-ID literals (zie c) zitten in `applyCellEdits` (regels 477-692).

**Refactorvoorstel (leverage: 11 externe callers van `runGridMutation`/`prepareGridMutation`):** verplaats de column-ID constanten naar `src/types/taskGrid.ts` en de pure validatie-logica naar `src/state/gridValidation.ts`. Het bestand krimpt dan met ~200 regels.

---

## (e) Gedeelde mutable state buiten de store (module-level `let`)

### Bridge-modules (resolve-callback pattern) — 6 bestanden
**Severity: medium** [BEVESTIGD]
Deze modules slaan een `Promise.resolve` callback op in een module-level `let`, zodat een UI-component de vraag kan afhandelen:

| Bestand | Regel | Variabele | Pattern |
|---|---|---|---|
| `src/state/actualStartQuestion.ts` | 6 | `resolvePending` | `let resolvePending: ((answers) => void) \| null = null` |
| `src/state/ifcSchemaQuestionBridge.ts` | 4 | `resolveQuestion` | idem |
| `src/state/foreignChangesQuestionBridge.ts` | 6 | `resolveQuestion` | idem |
| `src/state/siteDialogBridge.ts` | 6-7 | `resolveOpen`, `resolveSave` | idem, 2 stuks |
| `src/state/dependentAnchorQuestionBridge.ts` | 4 | `resolveQuestion` | idem |
| `src/state/planOnlyQuestionBridge.ts` | 4 | `resolveQuestion` | idem |

**Refactorvoorstel (leverage: 6 identieke patterns):** dit is een "pending question" queue. Verdik tot één generieke module `src/state/pendingQuestion.ts` met `askQuestion<T>(q): Promise<T>` die intern één module-level `Map<string, resolver>` bijhoudt. 6 bestanden → 1. Let op: dit is inherent mutable (een lopende vraag moet ergens wachten), maar het kan gestandaardiseerd.

### Overige module-level mutable state
| Bestand | Regel | Variabele | Opmerking |
|---|---|---|---|
| `src/state/runtime/scratchDocument.ts` | 7 | `contextFactory` | Singleton factory, wordt 1× gezet via `bindScratchDocumentContextFactory`. Laag risico. |
| `src/state/gridTransaction.ts` | 108 | `defaultStore` | Singleton store-binding. **Severity: medium** [BEVESTIGD] — als er ooit twee stores zijn (bijv. tests + main), conflicteert dit. Zie `bindDefaultGridTransactionStore`. |
| `src/state/browserSaveNotice.ts` | 5 | `explainedThisSession` | Session-flag, heeft `resetBrowserSaveNoticeForTests()`. Laag risico maar test-afhankelijk. |
| `src/state/dependentAnchorQuestion.ts` | 7 | `asker` | Configureerbare default (`saveAnyway`), heeft `setDependentAnchorAsker()`. Laag risico. |
| `src/state/editHold.ts` | 1 | `holds` + `listeners` | Counter-based hold voor auto-calc. **Severity: laag** [BEVESTIGD] — correct gebruik, maar module-level. Zou in de store kunnen als `autoCalcHeld: boolean`. |
| `src/state/slices/uiSlice.ts` | 75 | `notificationSeq` | Module-scope teller voor deterministische notification IDs. **BEWUST** (comment: "headless planning-suite moet op volgorde kunnen asserteren"). Acceptabel, maar documenteer in store-architectuur. |
| `src/state/runtime/storeRuntime.ts` | 102-108 | `coalesce`, `batchDepth`, `viewRowsDeferred`, `activeMcpLease`, `activeHistorySession`, `historySessionCounter`, `mutationSeq` | Dit zit in de closure van `createStoreRuntime()` — dus het is **per-runtime** mutable state, niet globaal. Correct voor een singleton, maar als er ooit twee runtimes zijn (tests), is dit prima geïsoleerd. [BEVESTIGD, geen probleem] |

**Refactorvoorstel voor de bridges (leverage: 6 bestanden):** zie boven — één `pendingQuestion.ts` module. Voor `editHold.ts`: overweeg om `holds` in de store te zetten als `ui.autoCalcHoldCount` zodat componenten reactief kunnen abonneren in plaats van via `onAutoCalcReleased` callback.

---

## Samenvatting

1. **Slice-cohesie (a):** Slechts 1 directe cross-slice import (`historySlice→taskGridSlice`), maar **~56 cross-slice veld-mutaties** over 11 slices. Grootste offenders: `librarySlice→project` (11× companyId/companyName), `documentSlice→ui` (12× reset), `taskSlice→project/ui` (6×). FileSlice leest `state.ui.featureFlags` 17×. Refactor: gedeelde acties in de "eigenaar"-slice (`bindCompany`, `resetDocumentScopedUI` in uiSlice, `publishActivationSignals`).
2. **Dubbele patronen (b):** Het `beginUndoable`/`finishMutation`/`markScheduleStale` wrapper-patroon komt **79×** voor in slices. Refactor: één `runtime.mutate(set, fn, opts)` helper — leverage 79 call sites, voorkomt vergeten `finishMutation`.
3. **Magic strings (c):** Grid column IDs (`'task.isMilestone'` 5×, `'task.constraint.type'` 3×, etc. in `gridTransaction.ts`) en surface IDs (`'full-task-grid'` 5×, `'gantt-task-grid'` 4×) zijn de grootste — definieer `GRID_COL.*` en `GRID_SURFACE_*` constanten in `src/types/taskGrid.ts`. Daarnaast `'save-as-only'` (5×), `'ifc'` (21× in fileSlice).
4. **Grote bestanden (d):** `fileSlice.ts` (2844 regels) is de duidelijkste deep-module kandidaat — splits in `fileNotices.ts` (regels 139-400), `fileSaveFlow.ts`, `fileExportFlow.ts`. `gridTransaction.ts` (1135) kan column-logica kwijt in `src/types/taskGrid.ts` + `gridValidation.ts`. `types.ts` (1129) is een type-bibliotheek, geen logica — overweeg split per domein.
5. **Module-level mutable state (e):** 6 "question bridge" bestanden met identiek `let resolveX` patroon → verdicht tot één `pendingQuestion.ts`. `editHold.ts` counter zou in de store kunnen. `storeRuntime.ts` closure-variabelen zijn correct per-runtime.
