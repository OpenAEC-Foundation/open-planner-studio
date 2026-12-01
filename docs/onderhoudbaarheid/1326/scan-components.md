# Scan `src/components/` — onderhoudbaarheid & entropie

**Scope:** 254 bestanden, ~46.800 regels in `src/components/` (branch `chore/1326-architectuur-entropy`).
**Methode:** grep/lees-actueele-code; elke bevinding is geverifieerd door de bron te lezen met pad:regel.

---

## Top 15bevindingen

### 1. Vijf "Question"-dialogs met identiek patroon — duplicaat component [BEVESTIGD]
**Ernst:** hoog
**Bestanden:**
- `src/components/dialogs/PlanOnlyQuestionDialog.tsx:33-67`
- `src/components/dialogs/ForeignChangesQuestionDialog.tsx:11-75`
- `src/components/dialogs/IfcSchemaQuestionDialog.tsx:12-102`
- `src/components/dialogs/DependentAnchorWarningDialog.tsx:12-82`
- `src/components/dialogs/PhaseAssignmentDialog.tsx` (160 regels, zelfde skelet)

Alle vijf volgen exact hetzelfde patroon: `useAppStore(s => s.ui.pendingX)` → `if (!pending) return null` → `Dialog` + `DialogHeader` wrapper → `answerXBridge(...)` knoppen. De Escape/focus/Enter-afhandeling zit partly in `Dialog` (`focusedButtonOwnsEnter`), maar de `stopFileShortcuts` keydown handler is gekopieerd in `IfcSchemaQuestionDialog.tsx:27-33` en `DependentAnchorWarningDialog.tsx:23-29`.

**Refactorvoorstel:** één generieke `<PendingQuestionDialog>` component die `pending`-waarde, titel, body, en knoppen als props neemt. De `stopFileShortcuts` handler hoort in een gedeelde `useBlockFileShortcuts()` hook.

---

### 2. 12× `useState(false)` voor popover-open in één bestand — ad-hoc state [BEVESTIGD]
**Ernst:** middel
**Bestand:** `src/components/layout/Ribbon/ribbonWidgets.tsx`
Regels: 63, 251, 315, 500, 559, 609, 692, 779, 879, 922, 1181 (+ `keyboardOpen` op 64). Elke dropdown in de ribbon houdt zijn eigen `open`/`keyboardOpen` bij. In totaal zitten er **102** `useState(false/true)` in `src/components/`.

**Refactorvoorstel:** een gedeelde `usePopoverOpen(id)` hook die open-state keyed by id in een centrale store bijhoudt (zodat slechts één popover tegelijk open is), of op zijn minst een `useDisclosure()` hook met `open`/`onOpen`/`onClose`/`onToggle`.

---

### 3. Gedupliceerde `window.addEventListener('scroll'/'resize')` voor popover-positionering [BEVESTIGD]
**Ernst:** middel
**Bestanden (zelfde patroon: scroll+resize listener + herberekening van positie):**
- `src/components/common/Popover.tsx:79,104`
- `src/components/common/DatePicker.tsx:93-94`
- `src/components/common/Select.tsx:144-145`
- `src/components/common/Tooltip.tsx:158`
- `src/components/task-grid/RelationCellEditor.tsx:330-331`
- `src/components/task-sections/TaskDurationField.tsx:135-136`
- `src/components/panels/reportStudio/studioChrome.tsx:137`
- `src/components/tour/TourOverlay.tsx:150`
- `src/components/guide/GuidePanel.tsx:133`
- `src/components/layout/NotificationHost.tsx:61`

Allemaal: `useEffect` met `window.addEventListener('scroll', fn, true)` + `window.addEventListener('resize', fn)` + cleanup. Dit is een textbook case voor een gedeelde hook.

**Refactorvoorstel:** `useWindowResizeScroll(callback)` hook in `src/hooks/` die beide listeners registreert en cleanup doet.

---

### 4. Gedupliceerde `document.addEventListener('keydown', ...)` Escape-afhandeling [BEVESTIGD]
**Ernst:** middel
**Bestanden (11 keer in 8 bestanden):**
- `src/components/common/Popover.tsx:78`
- `src/components/common/Tooltip.tsx:157`
- `src/components/dialogs/ConfirmDialog.tsx:31`
- `src/components/dialogs/ScreenshotAnnotator.tsx:147,264` (2× in zelfde bestand)
- `src/components/settings/NewProfileDialog.tsx:32`
- `src/components/settings/SettingsPanelContent.tsx:92`
- `src/components/canvas/RelationTypePopover.tsx:63`
- `src/components/backstage/Backstage.tsx:104`

**Refactorvoorstel:** een `useEscapeKey(handler, deps)` hook die `document.addEventListener('keydown', ..., true)` registreert met Escape-detectie en cleanup.

---

### 5. Inline datumconversies in `.tsx` — hoort in `utils/dateUtils` [BEVESTIGD]
**Ernst:** middel
**Bestanden:**
- `src/components/dialogs/CalendarForm.tsx:208`: `computeGenerateSpan(new Date().toISOString().slice(0, 10), undefined)`
- `src/components/dialogs/CalendarForm.tsx:411`: `const today = new Date().toISOString().slice(0, 10)`
- `src/components/dialogs/ProgressImportDialog.tsx:46`: `const datePart = iso.slice(0, 10)`
- `src/components/dialogs/ProgressImportDialog.tsx:53-57`: `localMinuteIso()` — eigen `new Date(iso)` + `padStart` logica
- `src/components/dialogs/ExternalLinkDialog.tsx:25`: `value.slice(0, 10)` in `externalAnchorInputValue`
- `src/components/dialogs/MoveProjectDialog.tsx:23,31,33,35`: `project.startDate?.slice(0, 10)`, `new Date(newStart).getTime()` validatie
- `src/components/dialogs/ActualStartDialog.tsx:41`: `item.latest.slice(0, 10)`
- `src/components/task-grid/TaskCellEditor.tsx:535`: `parsedDateText?.slice(0, 10)`
- `src/components/dialogs/SiteOpenDialog.tsx:85-86`: `new Date(value)` + `Number.isNaN(date.getTime())` + `formatLocalDateTime`
- `src/components/dialogs/BaselineDialog.tsx:26`: `new Date().toISOString()` als default naam

Minstens 10 plaatsen waar `slice(0, 10)` of `new Date().toISOString()` rechstreeks in een component staat in plaats van via `localTodayIso()` of `datePartOf()` uit `utils/dateUtils`.

**Refactorvoorstel:** centrale helpers `todayIso()`, `datePartOf(iso)`, `isValidIsoDate(s)` in `src/utils/dateUtils.ts`; componenten больше geen string-slicing op ISO-dates.

---

### 6. Inline `Intl.NumberFormat` / `Intl.DateTimeFormat` / `Intl.ListFormat` in 10+ componenten [BEVESTIGD]
**Ernst:** laag-middel
**Bestanden:**
- `src/components/panels/ResourcePanel.tsx:267` en `:552` — **twee keer exact dezelfde** `new Intl.NumberFormat(i18n.language, { minimumFractionDigits: 2, maximumFractionDigits: 2 })`
- `src/components/dialogs/ProgressImportDialog.tsx:59`: `new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })` voor percentage
- `src/components/dialogs/LevelingDialog.tsx:117`: `new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 })`
- `src/components/panels/ResourceOccupancyView.tsx:216`: `new Intl.NumberFormat(..., { minimumFractionDigits: 1, maximumFractionDigits: 1 })`
- `src/components/layout/NotificationHost.tsx:110`: `new Intl.NumberFormat(locale, { minimumFractionDigits: 1, ... })`
- `src/components/settings/DownloadStatsSection.tsx:45`: `new Intl.NumberFormat(i18n.language)`
- `src/components/settings/settingVisuals.tsx:96`: `new Intl.DateTimeFormat(i18n.language, { weekday: 'narrow', timeZone: 'UTC' })`
- `src/components/dialogs/ContourDialog.tsx:116`: `new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'short', timeZone: 'UTC' })`
- `src/components/dialogs/PhaseAssignmentDialog.tsx:10`: `new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' })`

**Refactorvoorstel:** gedeelde hooks `useNumberFormat(options)`, `useDateFormat(options)`, `useListFormat(options)` in `src/hooks/` die memoizen op `i18n.language`.

---

### 7. Prop drilling `task` + `onChange` door 15+ task-sections [BEVESTIGD]
**Ernst:** middel
**Bestand:** `src/components/panels/TaskPropertiesPanel.tsx:79-129`
`TaskPropertiesPanel` geeft `task={task}` en `onChange={update}` door aan: `TaskBasicFields`, `TaskNotesFields`, `TaskMilestoneFields`, `TaskTimeFields`, `TaskWorkRuleField`, `TaskHammockFields`, `TaskConstraintFields`, `TaskDeadlineField`, `TaskProgressFields` (met 3 extra callbacks), plus `taskId={task.id}` aan 6 andere secties. Dat is 15+ children met dezelfde twee props.

**Refactorvoorstel:** een `TaskFormContext` (React context) die `task` en `update` beschikbaar maakt via `useTaskForm()`. Componenten halen zelf hun data op instead of receiving het via props.

---

### 8. Inline `coalesceKey` businesslogica in `TaskPropertiesPanel.update()` [BEVESTIGD]
**Ernst:** middel
**Bestand:** `src/components/panels/TaskPropertiesPanel.tsx:50-64`

```ts
const update = (updates: Partial<Task>) => {
  const parts: string[] = [];
  for (const k of Object.keys(updates) as (keyof Task)[]) {
    if (k === 'time' && updates.time) {
      const nt = updates.time as ...;
      const ct = task.time as ...;
      for (const tk of Object.keys(nt)) if (nt[tk] !== ct[tk]) parts.push(`time.${tk}`);
    } else { parts.push(k); }
  }
  const coalesceKey = parts.length ? `taskfield:${task.id}:${parts.sort().join(',')}` : undefined;
  updateTask(task.id, updates, coalesceKey ? { coalesceKey } : undefined);
};
```

Dit is change-tracking / undo-coalescing logica die in de store (`taskSlice` of een `updateTaskWithCoalesce` helper) hoort, niet in een presentatiefunctie.

**Refactorvoorstel:** verplaats naar `src/state/taskSlice.ts` als `updateTaskCoalesced(taskId, updates)` — de store weet welke velden tatsächlich zijn gewijzigd.

---

### 9. `ExternalLinkDialog` — monolithisch component met 24 `useState` [BEVESTIGD]
**Ernst:** hoog
**Bestand:** `src/components/dialogs/ExternalLinkDialog.tsx` (519 regels, 24 `useState` calls op regels 125-215)

Het bestand bevat in één component: bestandskeuze (Tauri), site-modus (web), handmatige invoer, externe bron laden, Tauri+site paden, anchor parsing, lag invoer, en submit logica. De `buildManualExternalLinkSubmission` functie (regels 44-78) is pure businesslogica die in `src/engine/` of `src/state/` hoort.

**Refactorvoorstel:** splits in `ExternalLinkDialog` (UI-shell), `useExternalLinkForm(existing)` (state hook), `ExternalSourcePicker` (bestandskeuze), `ManualLinkForm` (handmatige invoer), en verplaats `buildManualExternalLinkSubmission` naar `src/engine/externalLinks/`.

---

### 10. Filter/sorteer logica inline in `StatusBar` — hoort in selectors [BEVESTIGD]
**Ernst:** laag-middel
**Bestand:** `src/components/layout/StatusBar/StatusBar.tsx:53-72`

```ts
const leafCount = useMemo(() => tasks.filter(isLeafTask).length, [tasks]);
const milestoneCount = useMemo(() => tasks.filter(t => t.isMilestone).length, [tasks]);
const overallocatedCount = ... Object.values(...).filter(days => days.length > 0).length;
const activeWarnings = warnings.filter(w => w.count > 0).map(...);
const warningTotal = activeWarnings.reduce((sum, w) => sum + w.count, 0);
```

Dit zijn afgeleide data (derived state) die in `src/state/` selectors horen (bv. `selectStatusBarStats(state)`).

**Refactorvoorstel:** verplaats naar `src/state/selectors/statusBarSelectors.ts`.

---

### 11. GanttCanvas (21 useMemo) en GanttReportStudio (20 useMemo) — duplicaat render-input patronen [BEVESTIGD]
**Ernst:** middel
**Bestanden:**
- `src/components/canvas/GanttCanvas.tsx:109-570` (21 `useMemo`)
- `src/components/panels/reportStudio/GanttReportStudio.tsx:164-1067` (20 `useMemo`)

Beide bouwen een `GanttRenderOptionsSourceInput` / `paperInput` via een reeks `useMemo` die store-velden aggregeren tot een render-input object. De patronen (`effectiveCalById`, `localizedMonths`, `durationSuffixes`, etc.) overlappen qua vorm.

**Refactorvoorstel:** een gedeelde hook `useGanttRenderInput(extraSources?)` die de common render-input velden bundelt; GanttCanvas en GanttReportStudioCalling hem met hun specifieke extra velden.

---

### 12. Ad-hoc `useState` voor `visible` die store-velden dupliceren [VERMOED]
**Ernst:** laag
**Bestanden:**
- `src/components/layout/PresentationHint.tsx:6`: `const [visible, setVisible] = useState(true)` — lokale zichtbaarheid, terwijl `UIState` in `src/state/slices/types.ts:777+` tientallen `show*` velden heeft
- `src/components/layout/StructureLockedNotice.tsx:14`: `const [visible, setVisible] = useState(false)` — dit is een notice die reageert op `s.ui.structureLockedNotice` en `s.ui.structureLockedClearedAt` (uit de store!), maar houdt zelf een lokale `visible` bij. Dat is dubbelop.

**Refactorvoorstel:** voor `StructureLockedNotice` zou `visible` afgeleid moeten zijn van de store-velden (`structureLockedNotice` + `clearedAt`), niet een eigen `useState`. Maak een selector `selectStructureLockedVisible(state)`.

---

### 13. Prop drilling in task-grid: 4 lagen, 15+ callback props [BEVESTIGD]
**Ernst:** middel
**Keten:** `FullTaskGrid` → `DataGridCore` (`DataGridCoreProps`, 30+ props op regels 34-77) → `GridCell` (12 props) → `GridEditorHost` → `TaskCellEditor` / `RelationCellEditor`

`DataGridCoreProps` (regels 34-77) bevat 8 `onResize*`/`onRemoveColumn`/`onTogglePinned`/etc. callbacks die 1:1 worden doorgegeven aan `DataGridHeader`. En `onCellPointerDown`, `onCellDoubleClick`, `onCellContextMenu`, `onEmptyContextMenu`, `onGroupContextMenu`, `onDataRowMouseDown`, `onCopy`, `onPaste` — allemaal pass-through naar diepere lagen.

**Refactorvoorstel:** groepeer gerelateerde callbacks in sub-objects (`headerActions`, `cellActions`, `dndActions`) of gebruik een `TaskGridContext` zoals `GridCell` al doet met `useTaskGridContext()`.

---

### 14. Duplicaat formatting functies in `ProgressImportDialog` [BEVESTIGD]
**Ernst:** laag
**Bestand:** `src/components/dialogs/ProgressImportDialog.tsx:46-70`

`formatIsoForDisplay`, `localMinuteIso`, `formatPercent`, `formatChangeValue` zijn pure formatting-functies die in het component defined zijn. `formatIsoForDisplay` doet `iso.slice(0, 10)` + `displayIsoTime` + `formatDisplayDate` — combinatie van bestaande utils. `formatPercent` is `Intl.NumberFormat` + `%`.

**Refactorvoorstel:** verplaats naar `src/utils/progressImportFormat.ts` (of `src/utils/displayTime.ts` voor de datumdelen).

---

### 15. `TaskDurationField` — duplicaat `window.addEventListener('resize'/'scroll')` + inline info-anchor logica [BEVESTIGD]
**Ernst:** laag
**Bestand:** `src/components/task-sections/TaskDurationField.tsx:135-136`

```ts
window.addEventListener('resize', syncInfoAnchor);
window.addEventListener('scroll', syncInfoAnchor, true);
```

Zelfde patroon als bevinding #3, maar hier met een `syncInfoAnchor` die een popover-positie herberekent — identiek aan wat `Popover.tsx`, `DatePicker.tsx`, `Select.tsx` doen. Daarnaast bevat dit bestand 6 `useEffect` en 7 `useState` — een van dezwaarste task-sections.

**Refactorvoorstel:** extracting naar `useAnchoredPopover()` hook die positie + scroll/resize sync bundelt.

---

## Samenvatting (max 15 regels)

1. **Vijf "Question"-dialogs** (`PlanOnlyQuestionDialog`, `ForeignChangesQuestionDialog`, `IfcSchemaQuestionDialog`, `DependentAnchorWarningDialog`, `PhaseAssignmentDialog`) delen een identiek `pending → Dialog → answerBridge` skelet — extraheer naar één generieke `<PendingQuestionDialog>`.
2. **`ribbonWidgets.tsx` heeft 12× `useState(false)`** voor popovers; in heel `src/components/` zitten 102 boolean `useState`s — maak een `useDisclosure()` hook.
3. **9 bestanden** met identiek `window scroll+resize listener`-patroon voor popover-positionering — één `useWindowResizeScroll()` hook.
4. **8 bestanden** met `document.addEventListener('keydown')` Escape-handler — één `useEscapeKey()` hook.
5. **10+ plaatsen** met inline `slice(0, 10)` / `new Date().toISOString()` in `.tsx` — verplaats naar `utils/dateUtils`.
6. **10+ Intl.* formatters** inline in componenten, o.a. dubbel in `ResourcePanel.tsx:267,552` — gedeelde `useNumberFormat`/`useDateFormat` hooks.
7. **`TaskPropertiesPanel` drillt `task`+`onChange` door 15+ secties** — gebruik een `TaskFormContext`.
8. **`coalesceKey`-berekening in `TaskPropertiesPanel.update()`** is undo-logica in een component — verplaats naar `taskSlice`.
9. **`ExternalLinkDialog` (519 regels, 24 useState)** is een monolith — splits in form-hook + sub-componenten + engine-functie.
10. **`StatusBar` berekent derived stats inline** — verplaats naar selectors.
11. **`GanttCanvas` (21 useMemo) en `GanttReportStudio` (20 useMemo)** bouwen allebei render-inputs — gedeelde `useGanttRenderInput()` hook.
12. **`StructureLockedNotice` heeft lokale `visible` state** die store-velden (`structureLockedNotice`/`clearedAt`) dupliceert — maak een selector.
13. **`DataGridCoreProps` heeft 30+ props** waarvan 8 pass-through naar `DataGridHeader` — groepeer in sub-objects of context.
14. **`ProgressImportDialog` definieert 4 formatting-functies inline** — verplaats naar `utils/`.
15. **`TaskDurationField` heeft nogmaals het scroll/resize-popover-patroon** — `useAnchoredPopover()` hook dekt #3, #14 en #15 tegelijk af.
