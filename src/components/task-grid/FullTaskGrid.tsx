import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { TaskGrid } from './TaskGrid';
import type { TaskGridLabels } from './TaskGrid';
import { TaskCellEditor } from './TaskCellEditor';
import { RelationCellContent } from './RelationCellEditor';
import { ExternalLinkDialog } from '@/components/dialogs/ExternalLinkDialog';
import { ContextMenu } from '@/components/canvas/ContextMenu';
import { contextMenuBulk, contextMenuOutlineScope, contextMenuRemovalScope } from '@/components/canvas/contextMenuScope';
import { buildTrace } from '@/engine/taskGrid/trace';
import { useTableRowDrag } from '@/components/panels/hooks/useTableRowDrag';
import { useGanttRowDragBridge } from '@/components/canvas/ganttRowDragBridge';
import { createTaskGridAdapter, createTaskGridAdapterDomain } from '@/engine/taskGrid/taskGridAdapter';
import { humanizeTaskGridKey, resolveColumnLabel } from '@/engine/taskGrid/columnLabel';
import { createTaskGridRowIndex, type TaskGridRowIndex } from '@/engine/taskGrid/rowIndex';
import type { SelectionAnchor } from '@/state/slices/types';
import { taskNameFixedWidth, taskNameIndent } from '@/engine/taskGrid/nameIndent';
import { GRID_CLIP_ATTRIBUTE } from '@/engine/taskGrid/cellTitle';
import { shouldCancelTaskGridEdit } from '@/engine/taskGrid/editLifecycle';
import { opensListEditor } from '@/engine/taskGrid/editors';
import {
  computeTaskGridAutoFitWidth,
  defaultTaskGridSurfaceColumns,
  taskGridAutoFitRows,
  taskGridAutoFitValueVersion,
} from '@/engine/taskGrid/preferences';
import { nextTaskGridMenuIndex } from '@/engine/taskGrid/menuNavigation';
import { buildRelationCellItems } from '@/engine/taskGrid/relationCell';
import { taskRelations } from '@/engine/taskGrid/relationIndex';
import {
  createEmptyGridSelection,
  reconcileGridSelection,
  sameCellAddress,
  syncActiveCellToPublishedTask, withSelectionAnchor,
  updateGridSelection,
  type GridCellAddress,
  type GridSelectionState,
} from '@/engine/taskGrid/selection';
import {
  copyTaskGridSelectionWithExactLags,
  planTaskGridClear,
  planTaskGridPaste,
  type TaskGridClipboardEnvironment,
} from '@/engine/taskGrid/clipboard';
import { EXACT_LAG_CLIPBOARD_TYPE, readTaskGridExactLags } from '@/engine/taskGrid/exactLagClipboard';
import type { TaskGridCommand } from '@/engine/taskGrid/navigation';
import { isTreeMode } from '@/engine/view/visibleRows';
import { applyColumnSort, columnSortState, sortFieldsByColumn, type ColumnSortAction } from '@/engine/view/columnSort';
import { sortFieldList } from '@/components/viewControls/fieldCatalog';
import type { DataGridColumnSort } from './taskGridContext';
import { effectiveCalendarOf, effHoursPerDay } from '@/utils/taskDuration';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { signedWorkDaysBetween } from '@/engine/variance';
import { createBaselineOldDayCheck } from '@/engine/baselineOldDay';
import { endOfListPosition, insertTaskRelativeToScope } from '@/state/taskInsertActions';
import { COLUMNS_RIBBON_TOGGLE_SELECTOR } from './ColumnChooser';
import { withTransaction } from '@/state/batchTransaction';
import { requestRelationAssign } from '@/state/relationActions';
import {
  appendGhostRow,
  GHOST_ROW_KEY,
  GHOST_TASK_ID,
  hasGhostRow,
  intentsTouchGhost,
  isGhostTaskId,
  lastTaskRow,
  retargetGhostIntents,
} from '@/engine/taskGrid/ghostRow';
import { buildNewTask, createDefaultTaskTime, deriveScheduleDurationFromMinutes, seedNewHourTaskFinish } from '@/utils/taskDefaults';
import { newTaskTimeUnit, settleNewTaskMeasure } from '@/state/newTaskMeasure';
import { recordedGridBinding } from '@/state/recordedDatesSelectors';
import { useEffectiveDurationDisplay, useLagHoursPerDay, useProfileCountsWorkdays } from '@/hooks/useDurationMeasure';
import { useAppStore } from '@/state/appStore';
import { useDateMarkerLabel, useDateMarkerLegend, useDateMarkersShown } from '@/hooks/useDateMarkers';
import { DateMarkerTag } from '@/components/common/DateMarkerTag';
import { DATE_MARKER_GLYPHS } from '@/utils/dateMarkers';
import { liveSelectionAnchor, pastesGridTaskCopy, shiftAnchor } from '@/state/slices/selectionSlice';
import { isGanttWorkspaceVisible } from '@/state/ganttVisibility';
import { saveBranchAsWbsTemplate } from '@/utils/wbsTemplates';
import { buildImportLabels } from '@/i18n/importLabels';
import { externalSourceLocatorOf } from '@/engine/externalLinks';
import { siteStorageAvailable } from '@/services/fileAccess/siteHost';
import { isTauri } from '@/utils/platform';
import type { DataGridCellModel, DataGridDataRowModel } from './taskGridContext';
import type { GridEditorCommitResult } from './GridEditorHost';
import type { Task } from '@/types/task';
import type { GridMutationOptions } from '@/state/gridTransaction';
import { localTodayIso } from '@/utils/dateUtils';
import type {
  CellEditIntent, CellValidationError, GridIntent, GridResult, TaskColumnCategory, TaskColumnId,
  TaskGridColumnPreference, TaskGridSurfaceId,
} from '@/types/taskGrid';
import { askActualStart } from '@/state/pendingQuestion';
import { TASK_ROW_HEIGHT } from '@/engine/taskGrid/rowHeight';
import { Icon } from '@/components/icons';

interface EditingCell {
  documentId: string;
  cell: GridCellAddress;
  replacement?: string;
}

interface GridContextMenuState {
  documentId: string;
  x: number;
  y: number;
  task: Task | null;
  group: { key: string; collapsed: boolean } | null;
}

interface ExternalRelationMenuState {
  documentId: string;
  x: number;
  y: number;
  taskId: string;
  relationId: string;
  filePath?: string;
  browserSource?: boolean;
  trigger: HTMLElement;
}

interface ExternalRelationDialogState {
  documentId: string;
  taskId: string;
  relationId?: string;
}

const DATE_MARKER_GAP = 2;

function useElementSize() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const update = () => {
      const rect = node.getBoundingClientRect();
      setSize(current => current.width === rect.width && current.height === rect.height
        ? current
        : { width: rect.width, height: rect.height });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { ref, size };
}

/** Het taakraster is een UI-route voor voortgang: de invoerregels van `engine/progressEntry.ts`
 *  gelden (statusdatum op vandaag zonder statusdatum; zo nodig eerst de startvraag). Per
 *  handeling vers, zodat een sessie die over middernacht heen openstaat de juiste dag gebruikt. */
function progressEntryOptions(): GridMutationOptions {
  return { progressEntry: { today: localTodayIso() } };
}

/**
 * De startvraag in het taakraster: weigerde de transactie alleen omdat er eerst een werkelijke start nodig is
 * (`actualStartRequired`, één fout per taak), dan stelt dit de vraag en herhaalt het DEZELFDE
 * handeling mét een `task.time.actualStart`-write per taak — samen één undo-stap. Annuleren verandert
 * niets. `true` = de vraag is gesteld; de aanroeper behandelt de handeling dan als afgehandeld.
 */
function askActualStartAndRetry(
  intents: readonly GridIntent[],
  errors: readonly CellValidationError[],
  run: (intents: readonly GridIntent[]) => GridResult<void, readonly CellValidationError[]>,
  onRetryError: (error: CellValidationError) => void,
): boolean {
  if (errors.length === 0 || errors.some(error => error.code !== 'actualStartRequired')) return false;
  const tasks = useAppStore.getState().tasks;
  const items = errors.flatMap((error) => {
    const task = tasks.find(candidate => candidate.id === error.taskId);
    const value = error.value as { statusDate: string; latest: string };
    return task ? [{ taskId: task.id, taskName: task.name, statusDate: value.statusDate, latest: value.latest }] : [];
  });
  void askActualStart(items).then((answers) => {
    if (!answers) return;
    const withStarts: GridIntent[] = [...intents, ...items.map((item): CellEditIntent => ({
      kind: 'cell-edit',
      taskId: item.taskId,
      columnId: 'task.time.actualStart' as TaskColumnId,
      route: 'task-progress',
      value: answers[item.taskId],
    }))];
    const retry = run(withStarts);
    if (!retry.ok && retry.errors[0]) onRetryError(retry.errors[0]);
  });
  return true;
}

function categoryFallback(category: TaskColumnCategory): string {
  return ({
    task: 'Taak', planning: 'Planning', constraints: 'Beperkingen', relations: 'Relaties',
    resources: 'Resources', progress: 'Voortgang', computed: 'Berekend', baseline: 'Baseline',
    custom: 'Aangepast', technical: 'Technisch',
  } satisfies Record<TaskColumnCategory, string>)[category];
}


function resolveGridStatusLabel(
  statusKey: string | undefined,
  translate: (key: string) => string,
): string | undefined {
  if (!statusKey) return undefined;
  const direct = translate(statusKey);
  if (direct !== statusKey) return direct;
  if (statusKey === 'taskGrid.status.stale') {
    const existing = translate('externalLinks.stale');
    if (existing !== 'externalLinks.stale') return existing;
  }
  return humanizeTaskGridKey(statusKey);
}

function editorNeighbour(
  cell: GridCellAddress,
  taskRows: readonly { rowKey: string }[],
  delta: -1 | 1,
): GridCellAddress | undefined {
  const index = taskRows.findIndex(row => row.rowKey === cell.rowKey);
  const row = taskRows[index + delta];
  return row ? { rowKey: row.rowKey, columnId: cell.columnId } : undefined;
}

interface TaskGridSurfaceProps {
  surfaceId: TaskGridSurfaceId;
  baseHeaderHeight?: number;
  onPlainTaskClick?: (task: Task) => void;
}

/** Het Shift-anker van de lijst voor de store: de ankerrij en haar taken (een reeksrij: alle; de
 *  spookregel: geen, maar wel het beginpunt van een bereik in de lijst). */
function gridAnchor(selection: GridSelectionState, rowIndex: TaskGridRowIndex): SelectionAnchor | undefined {
  const rowKey = selection.anchor?.rowKey;
  if (!rowKey) return undefined;
  const taskRow = rowIndex.taskByRowKey.get(rowKey);
  const taskIds = taskRow
    ? (isGhostTaskId(taskRow.task.id) ? [] : [taskRow.task.id])
    : rowIndex.runByRowKey.get(rowKey)?.tasks.map(task => task.id);
  return taskIds ? { rowKey, taskIds } : undefined;
}

/**
 * Shift in de lijst begint bij het anker van de store, hetzelfde als in de tijdlijn (review #1004,
 * ronde 8): de lijst houdt geen eigen beginpunt bij dat kan afwijken. Van de ankerrij tellen alleen
 * de taken van dat anker, ook als de cursor op die rij eindigt: één ruitje uit een ingeklapte reeks
 * blijft één ruitje. Geeft het anker terug om te publiceren.
 */
function extendFromSharedAnchor(
  selection: GridSelectionState,
  cell: GridCellAddress,
  rowIndex: TaskGridRowIndex,
  columns: readonly TaskColumnId[],
): { next: GridSelectionState; anchor?: SelectionAnchor } {
  // Hetzelfde beginpunt als de tijdlijn (`shiftAnchor`), met één uitzondering: de spookregel, die de
  // tijdlijn niet heeft, zolang die in de lijst staat (een filter verbergt haar, ronde 18). Geen eigen
  // toets op de ankerrij: een rij die er nog staat maar de taak van het anker niet meer draagt (een
  // omgezette mijlpaal), is geen beginpunt meer (review #1004, ronde 17). Is er geen beginpunt (bv. de
  // ankerrij en de actieve taak zijn weggefilterd), dan ook hier niet het eigen rasteranker: Shift kiest
  // dan alleen de aangeklikte regel, net als in de tijdlijn (ronde 15).
  const state = useAppStore.getState();
  const live = liveSelectionAnchor(state);
  const anchor = live?.rowKey === GHOST_ROW_KEY && rowIndex.absoluteIndexByRowKey.has(GHOST_ROW_KEY)
    ? live
    : shiftAnchor(state);
  const from = anchor && rowIndex.absoluteIndexByRowKey.has(anchor.rowKey)
    ? withSelectionAnchor(selection, anchor.rowKey)
    : { ...selection, anchor: null };
  const next = updateGridSelection(from, cell, rowIndex, columns, 'extend');
  if (!anchor || next.anchor?.rowKey !== anchor.rowKey) return { next };
  const rowTaskIds = gridAnchor(next, rowIndex)?.taskIds ?? [];
  const selectedTaskIds = next.selectedTaskIds.filter(id => !rowTaskIds.includes(id) || anchor.taskIds.includes(id));
  // Eindigt de cursor op de ankerrij (een reeksregel), dan is de actieve taak een gekozen lid, niet
  // het eerste lid van de reeks (ronde 9).
  const activeTaskId = next.activeTaskId !== null && !selectedTaskIds.includes(next.activeTaskId)
    ? anchor.taskIds.find(id => selectedTaskIds.includes(id)) ?? next.activeTaskId
    : next.activeTaskId;
  return { next: { ...next, selectedTaskIds, activeTaskId }, anchor };
}

export function TaskGridSurface({
  surfaceId,
  baseHeaderHeight = 32,
  onPlainTaskClick,
}: TaskGridSurfaceProps) {
  const { t: tTask, i18n: taskI18n } = useTranslation('task');
  const { t: tCommon } = useTranslation('common');
  const { t: tMenu } = useTranslation('menu');
  const calculatedReadOnlyFallback = tTask('table.calculatedReadOnly');
  const textDirection = taskI18n.dir() === 'rtl' ? 'rtl' : 'ltr';
  const activeDocumentId = useAppStore(state => state.activeDocumentId);
  const tasks = useAppStore(state => state.tasks);
  const sequences = useAppStore(state => state.sequences);
  const assignments = useAppStore(state => state.assignments);
  const resources = useAppStore(state => state.resources);
  const baselines = useAppStore(state => state.baselines);
  const activityCodeTypes = useAppStore(state => state.activityCodeTypes);
  const customFieldDefs = useAppStore(state => state.customFieldDefs);
  const customTaskTypes = useAppStore(state => state.customTaskTypes);
  const project = useAppStore(state => state.project);
  const calendar = useAppStore(state => state.calendar);
  const calendars = useAppStore(state => state.calendars);
  const scheduleStale = useAppStore(state => state.scheduleStale);
  // Werkregel-kolommen alleen wanneer ontsloten.
  const showTaskTypes = useAppStore(state => state.ui.showTaskTypes);
  const taskTypesVisible = useAppStore(state => state.taskTypesVisible);
  const cpmResult = useAppStore(state => state.cpmResult);
  const recordedDates = useAppStore(state => state.recordedDates);
  const datesAsRecorded = useAppStore(state => state.datesAsRecorded);
  const viewRows = useAppStore(state => state.viewRows);
  // Eerste mijlpalen van uitgeklapte reeksen (#868): die krijgen het pijltje om in te klappen.
  const runHeadIds = useMemo(
    () => new Set(viewRows.flatMap(row => (row.kind === 'task' && row.runSize ? [row.task.id] : []))),
    [viewRows],
  );
  const view = useAppStore(state => state.view);
  const dateNotation = useAppStore(state => state.ui.dateNotation);
  const timeNotation = useAppStore(state => state.ui.timeNotation);
  const dateMarkersShown = useDateMarkersShown();
  const dateMarkerLegend = useDateMarkerLegend();
  const dateMarkerLabel = useDateMarkerLabel();
  // B9: in een profiel met de dagenmaat telt Duurweergave niet; B8: daar is "d" de dagenmaat.
  const durationDisplay = useEffectiveDurationDisplay();
  const lagHoursPerDay = useLagHoursPerDay();
  const countsWorkdays = useProfileCountsWorkdays();
  const uiFontScale = useAppStore(state => state.ui.uiFontScale);
  const traceMode = useAppStore(state => state.ui.traceMode);
  const showColumnsDialog = useAppStore(state => state.ui.showColumnsDialog);
  const collapsedTaskIds = useAppStore(state => state.ui.collapsedTaskIds);
  const selectedTaskIds = useAppStore(state => state.selectedTaskIds);
  const publishedActiveTaskId = useAppStore(state => state.activeTaskId);
  const surfacePreferences = useAppStore(state => state.taskGridSurfaces[surfaceId]);
  const recentColumnIds = useAppStore(state => state.recentTaskColumns);
  const selectTask = useAppStore(state => state.selectTask);
  const selectTasks = useAppStore(state => state.selectTasks);
  const focusOnTask = useAppStore(state => state.focusOnTask);
  const removeExternalLink = useAppStore(state => state.removeExternalLink);
  const refreshExternalAnchorsFrom = useAppStore(state => state.refreshExternalAnchorsFrom);
  const refreshExternalProjectAnchors = useAppStore(state => state.refreshExternalProjectAnchors);
  const addTask = useAppStore(state => state.addTask);
  const pasteTasks = useAppStore(state => state.pasteTasks);
  const copyTasks = useAppStore(state => state.copyTasks);
  const taskClipboard = useAppStore(state => state.taskClipboard);
  const setUI = useAppStore(state => state.setUI);
  const ganttVisible = useAppStore(state => isGanttWorkspaceVisible(state.ui));
  const setScroll = useAppStore(state => state.setScroll);
  const setCollapsedGroupKey = useAppStore(state => state.setCollapsedGroupKey);
  const toggleCollapse = useAppStore(state => state.toggleCollapse);
  const collapseTasks = useAppStore(state => state.collapseTasks);
  const expandTasks = useAppStore(state => state.expandTasks);
  const collapseAllGroups = useAppStore(state => state.collapseAllGroups);
  const expandAllGroups = useAppStore(state => state.expandAllGroups);
  const moveTaskTo = useAppStore(state => state.moveTaskTo);
  const moveTasksTo = useAppStore(state => state.moveTasksTo);
  const notifyStructureLocked = useAppStore(state => state.notifyStructureLocked);
  const runGridMutation = useAppStore(state => state.runGridMutation);
  const commitTaskGridColumns = useAppStore(state => state.commitTaskGridColumns);
  const applyAutoFitTaskGridColumns = useAppStore(state => state.applyAutoFitTaskGridColumns);
  // Pas aanpassen als de opgeslagen kolomvoorkeuren geladen zijn; eerder staan er standaardkolommen.
  const autoFitColumns = useAppStore(state => state.ui.autoFitColumns && state.taskGridAutoWriteAllowed);
  const setTaskGridScrollX = useAppStore(state => state.setTaskGridScrollX);
  const recordRecentTaskColumn = useAppStore(state => state.recordRecentTaskColumn);
  const constructionMode = useAppStore(state => state.ui.constructionMode);
  // De spookregel onderaan (review 2026-10-06, punt 1; zie `engine/taskGrid/ghostRow.ts`). Alleen
  // in de boomweergave: daar is "onderaan" ook de plek waar de nieuwe taak landt.
  const showGhostRow = hasGhostRow(view);
  const ghostTask = useMemo<Task>(() => {
    const last = lastTaskRow(viewRows);
    const parentId = last?.task.parentId ?? null;
    const task = buildNewTask({ name: '' }, {
      id: GHOST_TASK_ID,
      parentId,
      parentTask: parentId ? tasks.find(task => task.id === parentId) : undefined,
      constructionMode,
      time: createDefaultTaskTime(project.startDate || localTodayIso(), 5, newTaskTimeUnit(project), calendar),
    });
    // Ook het editorsjabloon volgt profiel, eigen maatkeuze en vast werk, zoals de echte aanmaak.
    const hoursPerDay = effHoursPerDay(calendar);
    deriveScheduleDurationFromMinutes(task.time, hoursPerDay);
    settleNewTaskMeasure(task, project, false, hoursPerDay);
    seedNewHourTaskFinish(task, undefined, calendar);
    return task;
  }, [calendar, constructionMode, project, tasks, viewRows]);
  const gridRows = useMemo(
    () => (showGhostRow ? appendGhostRow(viewRows, ghostTask) : viewRows),
    [ghostTask, showGhostRow, viewRows],
  );
  // Na het vastleggen op de spookregel: zet de celcursor op dezelfde kolom van de nieuwe taak, zodra
  // die rij er is (de rijen komen pas bij de volgende render uit de store).
  const pendingGhostSelectRef = useRef<{ taskId: string; columnId: TaskColumnId } | null>(null);
  const [selection, setSelection] = useState<GridSelectionState>(createEmptyGridSelection);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const [editing, setEditing] = useState<EditingCell | null>(null);
  const [surfaceError, setSurfaceError] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<GridContextMenuState | null>(null);
  const [externalRelationMenu, setExternalRelationMenu] = useState<ExternalRelationMenuState | null>(null);
  const [externalRelationDialog, setExternalRelationDialog] = useState<ExternalRelationDialogState | null>(null);
  const commitEditorRef = useRef<(() => GridEditorCommitResult) | null>(null);
  const autoFitCacheRef = useRef(new Map<string, number>());
  const externalRelationMenuRef = useRef<HTMLDivElement | null>(null);
  const previousDocumentIdRef = useRef(activeDocumentId);
  const justDraggedRef = useRef(false);
  const { ref: containerRef, size } = useElementSize();

  const closeExternalRelationMenu = useCallback((restoreFocus: boolean) => {
    const trigger = externalRelationMenu?.trigger;
    const canRestore = restoreFocus
      && externalRelationMenu?.documentId === activeDocumentId
      && trigger?.isConnected;
    setExternalRelationMenu(null);
    if (canRestore) requestAnimationFrame(() => trigger.focus());
  }, [activeDocumentId, externalRelationMenu]);

  useLayoutEffect(() => {
    const menu = externalRelationMenuRef.current;
    if (!menu || !externalRelationMenu || externalRelationMenu.documentId !== activeDocumentId) return;
    const place = () => {
      const { width, height } = menu.getBoundingClientRect();
      menu.style.left = `${Math.max(0, Math.min(externalRelationMenu.x, document.documentElement.clientWidth - width))}px`;
      menu.style.top = `${Math.max(0, Math.min(externalRelationMenu.y, document.documentElement.clientHeight - height))}px`;
    };
    place();
    menu.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [activeDocumentId, externalRelationMenu]);

  useEffect(() => {
    if (!externalRelationMenu || externalRelationMenu.documentId !== activeDocumentId) return;
    const close = () => closeExternalRelationMenu(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [activeDocumentId, closeExternalRelationMenu, externalRelationMenu]);

  useEffect(() => {
    if (previousDocumentIdRef.current === activeDocumentId) return;
    previousDocumentIdRef.current = activeDocumentId;
    commitEditorRef.current = null;
    autoFitCacheRef.current.clear();
    setSelection(createEmptyGridSelection());
    setEditing(null);
    setSurfaceError(null);
    setContextMenu(null);
    setExternalRelationMenu(null);
    setExternalRelationDialog(null);
  }, [activeDocumentId]);

  const calendarEngine = useMemo(() => new CalendarEngine(calendar), [calendar]);
  const calendarOptions = useMemo(() => [
    { value: '', label: tTask('properties.calendarProject') + ': ' + calendar.name },
    ...[calendar, ...calendars]
      .filter((item, index, all) => all.findIndex(candidate => candidate.id === item.id) === index)
      .map(item => ({ value: item.id, label: item.name })),
  ], [calendar, calendars, tTask]);
  const trace = useMemo(
    () => buildTrace(traceMode, selectedTaskIds, sequences, cpmResult),
    [cpmResult, selectedTaskIds, sequences, traceMode],
  );
  const adapterDomain = useMemo(() => createTaskGridAdapterDomain({
    projectId: project.id,
    // De sjabloontaak van de spookregel hoort erbij, anders kent de adapter zijn cellen niet (en
    // zijn ze alleen-lezen). Hij heeft geen relaties of toewijzingen, dus verder telt hij nergens mee.
    tasks: showGhostRow ? [...tasks, ghostTask] : tasks,
    sequences,
    cpmResult,
    assignments,
    resources,
    baselines,
    activityCodeTypes,
    customFieldDefs,
    customTaskTypes,
    scheduleStale,
    wbsAutoNumber: project.wbsAutoNumber === true,
    dateNotation,
    timeNotation,
    calendarOptions,
    // Duur-kolom en speling: dezelfde Duurweergave en hetzelfde decimaalteken als tooltip en afdruk.
    durationDisplay,
    lagHoursPerDay: lagHoursPerDay.internal,
    externalLagHoursPerDay: lagHoursPerDay.external,
    workdayDurationMeasure: countsWorkdays,
    numberLocale: taskI18n.language,
    effectiveHoursPerDay: task => effHoursPerDay(effectiveCalendarOf(task, calendar, calendars)),
    effectiveCalendar: task => effectiveCalendarOf(task, calendar, calendars),
    signedWorkDaysBetween: (fromIso, toIso) => signedWorkDaysBetween(calendarEngine, fromIso, toIso),
    // ⚠ bij een baseline van een urentaak met de oude dagtelling (alleen weergave).
    baselineOldDay: createBaselineOldDayCheck(calendar, calendars),
    // "Datums zoals opgeslagen" — `undefined` buiten de modus, dus de kolom `recorded.source` en de "niet vastgelegd"-tak op late/float
    // bestaan dan niet (`available`-gates in taskColumnRegistry.ts). De poort per naad staat in
    // `recordedGridBinding` (gedeeld met `gridTransaction.ts`, headless getest): de "niet
    // vastgelegd"-tak hangt aan `datesAsRecorded`.
    ...recordedGridBinding(recordedDates, datesAsRecorded),
    taskTypesUnlocked: showTaskTypes || taskTypesVisible,
    // Zelfde effectieve regel als het paneel en de duurbewerking (uitleg bij het ⚠, besluit V10).
    defaultWorkRule: project.defaultWorkRule,
    labelForColumn: labelKey => resolveColumnLabel(
      labelKey,
      key => tTask(key, { defaultValue: key }),
    ),
    labelForBoolean: value => tCommon(value ? 'yes' : 'no'),
    // `recordedDates.`-sleutels leven in het `common`-namespace (dezelfde vocabulaire als
    // `RecordedDatesNotice.tsx`) — de badge-/celtekst van de nieuwe kolom hergebruikt ze in plaats
    // van "afwijkt"/"niet vastgelegd" een tweede keer in `task.json` te vertalen.
    labelForText: (key, values) => key.startsWith('resource.curve.') || key.startsWith('duration.')
      || key.startsWith('recordedDates.')
      ? tCommon(key, { ...values, defaultValue: key })
      : tTask(key, { ...values, defaultValue: key }),
    textDirection,
    ...(dateMarkersShown ? { dateMarkers: { legend: dateMarkerLegend } } : {}),
  }), [
    activityCodeTypes, assignments, baselines, calendar, calendarEngine, calendarOptions, calendars,
    cpmResult, customFieldDefs, customTaskTypes, dateMarkerLegend, dateMarkersShown, datesAsRecorded, dateNotation, timeNotation, durationDisplay, lagHoursPerDay, countsWorkdays, project.id,
    project.defaultWorkRule, project.wbsAutoNumber, recordedDates, resources, scheduleStale, sequences, showTaskTypes,
    taskTypesVisible, tCommon, tTask, taskI18n.language, tasks, textDirection, showGhostRow, ghostTask,
  ]);
  // Vastleggen op de spookregel: maak de taak (onderaan, op het niveau van de laatste taak) en schrijf
  // de waarde er in ÉÉN undo-stap op. Weigert de transactie, dan verdwijnt de taak weer binnen
  // dezelfde stap en is er per saldo niets gebeurd.
  const commitOnGhost = useCallback((
    intents: readonly GridIntent[],
    columnId: TaskColumnId | undefined,
  ): GridResult<void, readonly CellValidationError[]> => {
    const wasDirty = useAppStore.getState().isDirty;
    const box: { taskId: string; result: GridResult<void, readonly CellValidationError[]> | null } = {
      taskId: '',
      result: null,
    };
    withTransaction(() => {
      const store = useAppStore.getState();
      box.taskId = store.addTask({
        name: tTask('defaultTask', { defaultValue: 'Nieuwe taak' }),
        ...endOfListPosition(),
      });
      if (!box.taskId) return;
      box.result = runGridMutation(
        retargetGhostIntents(intents, box.taskId),
        { ...progressEntryOptions(), recordHistory: false },
      );
      if (!box.result.ok) useAppStore.getState().deleteTask(box.taskId);
    }, 'Taak toevoegen');
    if (!box.taskId || !box.result?.ok) {
      if (!wasDirty) useAppStore.setState({ isDirty: false });
      return box.result && !box.result.ok
        ? box.result
        : { ok: false, errors: [{ code: 'invalid', messageKey: 'taskGrid.validation.invalid' }] };
    }
    selectTask(box.taskId, false);
    if (columnId) pendingGhostSelectRef.current = { taskId: box.taskId, columnId };
    setEditing(null);
    setSurfaceError(null);
    return { ok: true, value: undefined };
  }, [runGridMutation, selectTask, tTask]);

  const adapter = useMemo(() => createTaskGridAdapter({
    surfaceId,
    rows: gridRows,
    selectedTaskIds,
    trace,
    callbacks: {
      onPrepareEdit: () => true,
      onCommitEdit: (target, intents) => {
        if (useAppStore.getState().activeDocumentId !== activeDocumentId) {
          return {
            ok: false,
            errors: [{ code: 'documentChanged', messageKey: 'taskGrid.validation.invalid' }],
          };
        }
        if (intentsTouchGhost(intents)) return commitOnGhost(intents, target.columnId);
        const result = runGridMutation(intents, progressEntryOptions());
        const asked = !result.ok && askActualStartAndRetry(
          intents, result.errors,
          retryIntents => runGridMutation(retryIntents, progressEntryOptions()),
          error => setSurfaceError(tTask(error.messageKey, { defaultValue: tTask('taskGrid.validation.invalid') })),
        );
        if (result.ok || asked) {
          setEditing(null);
          setSurfaceError(null);
          return { ok: true, value: undefined };
        }
        return result;
      },
    },
  }, adapterDomain), [
    activeDocumentId, adapterDomain, commitOnGhost, gridRows, runGridMutation, selectedTaskIds, surfaceId, tTask, trace,
  ]);
  const rowIndex = useMemo(() => createTaskGridRowIndex(gridRows), [gridRows]);
  const tasksById = useMemo(() => new Map(tasks.map(task => [task.id, task] as const)), [tasks]);
  const availableIds = useMemo(
    () => new Set(adapter.availableColumns.map(column => column.id)),
    [adapter.availableColumns],
  );
  const visibleColumnIds = useMemo(
    () => surfacePreferences.columns.filter(column => availableIds.has(column.id)).map(column => column.id),
    [availableIds, surfacePreferences.columns],
  );
  // "Herstel standaard": dezelfde standaard als bij de eerste start, voor het actieve project.
  const defaultColumns = useMemo(() => defaultTaskGridSurfaceColumns(surfaceId, {
    projectId: project.id,
    activityCodeTypeIds: activityCodeTypes.map(type => type.id),
    customFieldDefIds: customFieldDefs.map(def => def.id),
  }), [activityCodeTypes, customFieldDefs, project.id, surfaceId]);

  const previousRowsRef = useRef(rowIndex);
  // De cursorrij die deze lijst zelf in de store zette. Alleen een andere rij is een verzoek van
  // buiten (de tijdlijn of verwijderen); anders trok een oude waarde de cursor terug na een klik.
  const ownRowKeyRef = useRef<string | null>(null);
  const requestedRowKey = useAppStore(state => (
    state.ui.gridActiveRowKey === ownRowKeyRef.current ? null : state.ui.gridActiveRowKey
  ));
  const previousColumnsRef = useRef<readonly TaskColumnId[]>(visibleColumnIds);
  useEffect(() => {
    // Net vastgelegd op de spookregel. Bleef de cursor in dezelfde kolom (Enter), dan staat hij nu
    // op de NIEUWE spookregel eronder: door naar de volgende taak, zoals afgesproken. Ging hij naar
    // een andere kolom (Tab), dan hoort die bij de taak die net gemaakt is, niet bij een nieuwe.
    const pendingGhost = pendingGhostSelectRef.current;
    const createdRow = pendingGhost
      ? rowIndex.taskRows.find(row => row.task.id === pendingGhost.taskId)
      : undefined;
    if (pendingGhost && createdRow) {
      pendingGhostSelectRef.current = null;
      const active = selectionRef.current.active;
      if (active?.rowKey === GHOST_ROW_KEY && active.columnId !== pendingGhost.columnId) {
        setSelection(updateGridSelection(
          createEmptyGridSelection(),
          { rowKey: createdRow.rowKey, columnId: active.columnId },
          rowIndex,
          visibleColumnIds,
          'replace',
        ));
        selectTasks([pendingGhost.taskId], false, pendingGhost.taskId);
        previousRowsRef.current = rowIndex;
        previousColumnsRef.current = visibleColumnIds;
        return;
      }
    }
    // De vorige rijen/kolommen NU vastleggen: React voert de updater pas bij de volgende render uit,
    // en dan staan de refs hieronder al op de nieuwe waarde. Dan kende de herstelregel de oude plek
    // van een verborgen of verwijderde rij niet en viel hij terug op de bovenste rij (issue #899).
    const previousRows = previousRowsRef.current;
    const previousColumns = previousColumnsRef.current;
    // Na verwijderen in een groepering zet de store de gekozen buurrij hier neer (issue #899), en een
    // klik in de tijdlijn de aangeklikte rij (review #1004).
    const preferredRowKey = requestedRowKey;
    setSelection(current => {
      if (!current.active) {
        const preferredTaskIds = publishedActiveTaskId
          ? [publishedActiveTaskId, ...selectedTaskIds.filter(id => id !== publishedActiveTaskId)]
          : selectedTaskIds;
        const runRows = [...rowIndex.runByRowKey.values()];
        const selectedRows = preferredTaskIds
          .flatMap(id => [
            ...rowIndex.taskRows.filter(row => row.task.id === id),
            ...runRows.filter(run => run.tasks.some(task => task.id === id)),
          ]);
        // Nooit vanzelf op de spookregel beginnen: dan zie je zijn grijze label "Nieuwe taak" niet.
        const selected = selectedRows[0] ?? rowIndex.taskRows.find(row => row.rowKey !== GHOST_ROW_KEY);
        const columnId = visibleColumnIds[0];
        if (!selected || !columnId) return createEmptyGridSelection();
        return updateGridSelection(
          createEmptyGridSelection(),
          { rowKey: selected.rowKey, columnId },
          rowIndex,
          visibleColumnIds,
          'replace',
        );
      }
      const reconciled = reconcileGridSelection(
        current,
        previousRows,
        rowIndex,
        previousColumns,
        visibleColumnIds,
      );
      let samePublishedSelection = current.selectedTaskIds.length === selectedTaskIds.length;
      if (samePublishedSelection) {
        // Alleen de opzoeking verandert: every behoudt ook bij dubbele ids zijn betekenis.
        const publishedSelectionIds = new Set(selectedTaskIds);
        samePublishedSelection = current.selectedTaskIds.every(id => publishedSelectionIds.has(id));
      }
      const samePublishedActiveTask = current.activeTaskId === publishedActiveTaskId;
      const samePublishedRow = preferredRowKey === null || preferredRowKey === reconciled.active?.rowKey;
      if (samePublishedSelection && samePublishedActiveTask && samePublishedRow) return reconciled;

      // syncActiveCellToPublishedTask trekt de celcursor
      // (data-grid-active) gelijk met de gepubliceerde actieve taak (data-grid-row-selected) — zie
      // die functie voor waarom dat zonder deze aanroep uit elkaar loopt tussen een gantt-klik en
      // pijltjesnavigatie.
      return syncActiveCellToPublishedTask(
        reconciled, publishedActiveTaskId, selectedTaskIds, rowIndex, visibleColumnIds, preferredRowKey,
      );
    });
    previousRowsRef.current = rowIndex;
    previousColumnsRef.current = visibleColumnIds;
  }, [publishedActiveTaskId, requestedRowKey, rowIndex, selectTasks, selectedTaskIds, visibleColumnIds]);

  // De store kent alleen taak-ids; in een groepering staat een taak meer dan eens. Verwijderen kiest
  // de buur vanaf de rij van de celcursor (issue #899). De spookregel is geen taakrij.
  const activeRowKey = selection.active?.rowKey ?? null;
  useEffect(() => {
    const rowKey = activeRowKey === GHOST_ROW_KEY ? null : activeRowKey;
    ownRowKeyRef.current = rowKey;
    if (useAppStore.getState().ui.gridActiveRowKey !== rowKey) setUI({ gridActiveRowKey: rowKey });
  }, [activeRowKey, setUI]);
  useEffect(() => () => setUI({ gridActiveRowKey: null }), [setUI]);

  useEffect(() => {
    if (!editing || editing.documentId !== activeDocumentId) return;
    const liveRowExists = editing.cell.rowKey === GHOST_ROW_KEY
      || useAppStore.getState().viewRows.some(candidate => (
        candidate.kind === 'task' && candidate.rowKey === editing.cell.rowKey
      ));
    if (shouldCancelTaskGridEdit({
      indexedRowExists: rowIndex.taskByRowKey.has(editing.cell.rowKey),
      liveRowExists,
      columnVisible: visibleColumnIds.includes(editing.cell.columnId),
    })) {
      commitEditorRef.current = null;
      setEditing(null);
    }
  }, [activeDocumentId, editing, rowIndex, visibleColumnIds]);

  const finishEditing = useCallback((): boolean => {
    if (!editing) return true;
    if (editing.documentId !== useAppStore.getState().activeDocumentId) {
      commitEditorRef.current = null;
      setEditing(null);
      setSurfaceError(null);
      return true;
    }
    const result = commitEditorRef.current?.();
    if (!result) return false;
    if (!result.ok) {
      setSurfaceError(result.error.message);
      return false;
    }
    commitEditorRef.current = null;
    setEditing(null);
    setSurfaceError(null);
    return true;
  }, [editing]);

  const setSort = useAppStore(state => state.setSort);
  const sortFieldByColumn = useMemo(
    () => sortFieldsByColumn(sortFieldList({ activityCodeTypes, customFieldDefs }), project.id),
    [activityCodeTypes, customFieldDefs, project.id],
  );
  const columnSort = useCallback((columnId: TaskColumnId): DataGridColumnSort | null | undefined => {
    const field = sortFieldByColumn.get(columnId);
    if (!field) return undefined;
    const state = columnSortState(view.sort, field);
    return state ? { ...state, levels: view.sort.length } : null;
  }, [sortFieldByColumn, view.sort]);
  const sortColumn = useCallback((columnId: TaskColumnId, action: ColumnSortAction) => {
    const field = sortFieldByColumn.get(columnId);
    if (!field || !finishEditing()) return;
    setSort(applyColumnSort(useAppStore.getState().view.sort, field, action));
  }, [finishEditing, setSort, sortFieldByColumn]);

  const applySelection = useCallback((next: GridSelectionState, anchor?: SelectionAnchor) => {
    setSelection(next);
    // De spookregel is geen taak: die id gaat nooit naar de store-selectie. Het anker van de lijst is
    // ook het beginpunt van Shift in de tijdlijn (review #1004).
    selectTasks(
      next.selectedTaskIds.filter(id => !isGhostTaskId(id)),
      false,
      isGhostTaskId(next.activeTaskId) ? null : next.activeTaskId,
      anchor ?? gridAnchor(next, rowIndex),
    );
    setSurfaceError(null);
  }, [rowIndex, selectTasks]);

  const selectCell = useCallback((
    cell: GridCellAddress,
    event: Pick<ReactPointerEvent<HTMLDivElement>, 'button' | 'shiftKey' | 'ctrlKey' | 'metaKey'>,
  ) => {
    if (event.button !== 0) return;
    if (!sameCellAddress(editing?.cell ?? null, cell) && !finishEditing()) return;
    const gesture = event.shiftKey ? 'extend' : event.ctrlKey || event.metaKey ? 'toggle-task' : 'replace';
    const extended = gesture === 'extend' ? extendFromSharedAnchor(selection, cell, rowIndex, visibleColumnIds) : null;
    const next = extended?.next ?? updateGridSelection(selection, cell, rowIndex, visibleColumnIds, gesture);
    // Een gewone klik is altijd het nieuwe beginpunt van Shift, ook op de al actieve cel waar de
    // rasterselectie gelijk blijft (review #1004, ronde 16).
    if (next !== selection || gesture === 'replace') applySelection(next, extended?.anchor);
    if (gesture === 'replace' && onPlainTaskClick) {
      const meta = adapter.rowMetaByKey.get(cell.rowKey);
      const task = meta?.kind === 'task' ? tasksById.get(meta.taskId) : undefined;
      if (task) onPlainTaskClick(task);
    }
  }, [adapter.rowMetaByKey, applySelection, editing?.cell, finishEditing, onPlainTaskClick, rowIndex, selection, tasksById, visibleColumnIds]);

  // Een kolom met een eigen reden (bv. "Gepland einde" van een automatisch geplande taak) legt uit
  // waarom; anders de algemene "berekende kolom"-tekst.
  const readOnlyMessage = useCallback((cell: GridCellAddress): string => {
    const reason = adapter.getCell(cell.rowKey, cell.columnId)?.readOnlyReason;
    return reason ? tTask(reason, { defaultValue: calculatedReadOnlyFallback }) : calculatedReadOnlyFallback;
  }, [adapter, calculatedReadOnlyFallback, tTask]);

  const startEdit = useCallback((cell: GridCellAddress, replacement?: string) => {
    const model = adapter.getCell(cell.rowKey, cell.columnId);
    if (!model || model.readOnly) {
      setSurfaceError(readOnlyMessage(cell));
      return;
    }
    setEditing(replacement === undefined
      ? { documentId: activeDocumentId, cell }
      : { documentId: activeDocumentId, cell, replacement });
    setSurfaceError(null);
  }, [activeDocumentId, adapter, readOnlyMessage]);

  // Elke validatiecode heeft een vertaling in `taskGrid.validation.*`; ontbreekt hij
  // toch (nieuwe code zonder tekst), dan valt de melding terug op een VERTAALDE algemene tekst in
  // plaats van op een Nederlandse `defaultValue`.
  // `check-task-grid-i18n.ts` bewaakt dat elke code in de bron een tekst heeft.
  const validationMessage = useCallback((
    error: { messageKey: string } | undefined,
    fallbackKey: 'taskGrid.validation.clearNotPossible' | 'taskGrid.validation.clearFailed'
      | 'taskGrid.validation.pasteNotPossible' | 'taskGrid.validation.pasteFailed'
      | 'taskGrid.validation.invalid',
  ): string => {
    const fallback = tTask(fallbackKey);
    return error ? tTask(error.messageKey, { defaultValue: fallback }) : fallback;
  }, [tTask]);

  const clipboardEnvironment = useCallback((): TaskGridClipboardEnvironment => ({
    selection,
    rowIndex,
    columns: visibleColumnIds,
    descriptors: adapter.descriptorsById,
    context: adapter.context,
    dateNotation,
    booleanLabels: { true: tCommon('yes'), false: tCommon('no') },
  }), [adapter.context, adapter.descriptorsById, dateNotation, rowIndex, selection, tCommon, visibleColumnIds]);

  const handleCommand = useCallback((command: TaskGridCommand) => {
    if (command.kind === 'move') {
      if (!finishEditing()) return;
      const extended = command.extend
        ? extendFromSharedAnchor(selection, command.cell, rowIndex, visibleColumnIds)
        : { next: updateGridSelection(selection, command.cell, rowIndex, visibleColumnIds, 'replace') };
      applySelection(extended.next, extended.anchor);
      if (!command.extend && onPlainTaskClick) {
        const meta = adapter.rowMetaByKey.get(command.cell.rowKey);
        const task = meta?.kind === 'task' ? tasksById.get(meta.taskId) : undefined;
        if (task) onPlainTaskClick(task);
      }
      return;
    }
    if (command.kind === 'start-edit') {
      startEdit(command.cell, command.replacement);
      return;
    }
    if (command.kind === 'readonly') {
      setSurfaceError(readOnlyMessage(command.cell));
      return;
    }
    if (command.kind === 'clear-cells') {
      if (!finishEditing()) return;
      const planned = planTaskGridClear(clipboardEnvironment());
      // Wissen op de spookregel: daar staat nog niets, dus er valt ook niets te wissen.
      if (planned.ok && intentsTouchGhost([planned.value])) return;
      if (!planned.ok) {
        setSurfaceError(validationMessage(planned.errors[0], 'taskGrid.validation.clearNotPossible'));
        return;
      }
      const result = runGridMutation([planned.value], progressEntryOptions());
      if (!result.ok && !askActualStartAndRetry(
        [planned.value], result.errors,
        retryIntents => runGridMutation(retryIntents, progressEntryOptions()),
        error => setSurfaceError(validationMessage(error, 'taskGrid.validation.clearFailed')),
      )) {
        setSurfaceError(validationMessage(result.errors[0], 'taskGrid.validation.clearFailed'));
      }
      return;
    }
    if (command.kind === 'insert-task') {
      if (!finishEditing()) return;
      const row = rowIndex.taskByRowKey.get(command.anchorRowKey);
      if (!row) return;
      // De grid volgt hier de globale betekenis van de Insert-toets (`structure.insertAbove` in
      // shortcutRegistry.ts): boven de actieve taak invoegen. "Onder" blijft bereikbaar via
      // Ctrl+I (`structure.insertBelow`), ook binnen de tabel.
      const id = insertTaskRelativeToScope([row.task.id], 'above', {
        name: tTask('defaultTask', { defaultValue: 'Nieuwe taak' }),
      });
      if (!id) return;
      // Hier typt de gebruiker de naam in de cel (de editor hieronder). `insertTaskRelativeToScope` zet ook de
      // naamfocus van het eigenschappenpaneel klaar; die zou de focus uit deze editor halen, afhankelijk van welk
      // effect het laatst draait. Dan landt het typen in het paneel en blijft de cel leeg open (#818, gezien in
      // de productiebundel). Eén eigenaar van de focus: de cel.
      useAppStore.getState().setUI({ pendingTaskNameFocusId: null });
      const live = useAppStore.getState().viewRows.find(candidate => candidate.kind === 'task' && candidate.task.id === id);
      if (!live) return;
      selectTask(id, false);
      const cell = { rowKey: live.rowKey, columnId: command.targetColumnId };
      setSelection(updateGridSelection(createEmptyGridSelection(), cell, createTaskGridRowIndex(useAppStore.getState().viewRows), visibleColumnIds, 'replace'));
      setEditing({ documentId: activeDocumentId, cell, replacement: '' });
    }
  }, [activeDocumentId, adapter.rowMetaByKey, applySelection, clipboardEnvironment, finishEditing, onPlainTaskClick, readOnlyMessage, rowIndex, runGridMutation, selectTask, selection, startEdit, tTask, tasksById, validationMessage, visibleColumnIds]);

  // "Nieuwe taak"/"Nieuwe mijlpaal" uit het menu op lege ruimte: onderaan, en de naamcel staat
  // meteen open om te typen — hetzelfde ritueel als de Insert-toets hierboven.
  const addAtEndAndEditName = useCallback((milestone: boolean) => {
    const id = addTask({
      name: milestone
        ? tTask('defaultMilestone', { defaultValue: 'Nieuwe mijlpaal' })
        : tTask('defaultTask', { defaultValue: 'Nieuwe taak' }),
      ...(milestone ? { isMilestone: true, milestoneKind: 'FINISH' as const, taskType: 'USERDEFINED' as const } : {}),
      ...endOfListPosition(),
    });
    if (!id) return;
    const live = useAppStore.getState().viewRows.find(candidate => candidate.kind === 'task' && candidate.task.id === id);
    if (!live) return;
    selectTask(id, false);
    const cell = { rowKey: live.rowKey, columnId: 'task.name' as TaskColumnId };
    if (!visibleColumnIds.includes(cell.columnId)) return;
    setSelection(updateGridSelection(createEmptyGridSelection(), cell, createTaskGridRowIndex(useAppStore.getState().viewRows), visibleColumnIds, 'replace'));
    setEditing({ documentId: activeDocumentId, cell, replacement: '' });
  }, [activeDocumentId, addTask, selectTask, tTask, visibleColumnIds]);

  const openEmptyContextMenu = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!finishEditing()) return;
    setContextMenu({ documentId: activeDocumentId, x: event.clientX, y: event.clientY, task: null, group: null });
  }, [activeDocumentId, finishEditing]);

  const { startRowDrag, dragState } = useTableRowDrag({
    rows: viewRows,
    tasksById,
    moveTaskTo,
    selectedTaskIds,
    moveTasksTo,
    enabled: isTreeMode(view),
    onBlocked: notifyStructureLocked,
    justDraggedRef,
    probeRootRef: containerRef,
  });
  // Ingebed in de Gantt-werkruimte: het canvas rechts draagt een verticale balkbody-sleep aan
  // déze rijsleep over (zie `ganttRowDragBridge`). Op de volledige Tabel-tab is er geen brug.
  const rowDragBridge = useGanttRowDragBridge();
  useEffect(() => {
    if (!rowDragBridge) return;
    rowDragBridge.startRef.current = startRowDrag;
    return () => { rowDragBridge.startRef.current = null; };
  }, [rowDragBridge, startRowDrag]);

  const renderedRows = useMemo(() => adapter.rows.map((row, absoluteIndex) => {
    if (row.kind !== 'data') return row;
    const meta = adapter.rowMetaByKey.get(row.rowKey);
    return {
      ...row,
      ghost: row.rowKey === GHOST_ROW_KEY,
      dragging: (meta?.kind === 'task' && dragState?.taskId === meta.taskId)
        || (meta?.kind === 'milestones' && dragState?.taskId === meta.taskIds[0]),
      dropZone: dragState?.hoverRowIndex === absoluteIndex ? dragState.hoverZone : null,
    };
  }), [adapter.rowMetaByKey, adapter.rows, dragState]);

  const labels = useMemo<TaskGridLabels>(() => ({
    grid: tTask('table.title', { defaultValue: 'Takentabel' }),
    collapseGroup: label => `${tTask('taskGrid.controls.collapse')}: ${label}`,
    expandGroup: label => `${tTask('taskGrid.controls.expand')}: ${label}`,
    resizeColumn: label => `${tTask('taskGrid.controls.resize')}: ${label}`,
    removeColumn: label => `${tTask('taskGrid.controls.remove')}: ${label}`,
    pinColumn: tTask('taskGrid.controls.pin'),
    unpinColumn: tTask('taskGrid.controls.unpin'),
    autoFitColumn: tTask('taskGrid.controls.autoFit'),
    sortColumn: column => tTask('taskGrid.controls.sortColumn', { column }),
    sortAscending: tTask('taskGrid.controls.sortAscending'),
    sortDescending: tTask('taskGrid.controls.sortDescending'),
    clearSort: tTask('taskGrid.controls.clearSort'),
    sortRank: (level, dir) => tTask(dir === 'asc' ? 'taskGrid.controls.sortRankAscending' : 'taskGrid.controls.sortRankDescending', { level }),
    chooser: {
      addColumn: tTask('table.addColumn', { defaultValue: 'Kolom toevoegen' }),
      title: tTask('table.chooseColumn', { defaultValue: 'Kolom kiezen' }),
      recent: tTask('table.recentColumns', { defaultValue: 'Laatst gebruikt' }),
      search: tTask('taskGrid.controls.search'),
      searchResults: tTask('taskGrid.controls.searchResults'),
      noSearchResults: tTask('taskGrid.controls.noResults'),
      category: category => tTask(`taskGrid.category.${category}`, { defaultValue: categoryFallback(category) }),
      resetDefault: tCommon('view.columns.resetDefault'),
    },
    noColumns: tTask('table.noColumns', { defaultValue: 'Voeg met + een kolom toe.' }),
    history: {
      addColumn: column => tTask('taskGrid.history.addColumn', { column }),
      removeColumn: column => tTask('taskGrid.history.removeColumn', { column }),
      pinColumn: column => tTask('taskGrid.history.pinColumn', { column }),
      unpinColumn: column => tTask('taskGrid.history.unpinColumn', { column }),
      moveColumn: column => tTask('taskGrid.history.moveColumn', { column }),
      resizeColumn: column => tTask('taskGrid.history.resizeColumn', { column }),
      autoFitColumn: column => tTask('taskGrid.history.autoFitColumn', { column }),
      resetColumns: tTask('taskGrid.history.resetColumns'),
    },
  }), [tCommon, tTask]);

  // Boom of gegroepeerd bepaalt hoe de naamkolom inspringt (zie nameIndent.ts) — voor de cel én
  // voor de auto-fit-meting, die anders de inspringing en de subtaak-plus niet meetelt.
  const nameIndentMode = isTreeMode(view) ? 'tree' : 'grouped';
  const nameLeadingWidth = useCallback((depth: number, task: Task): number => (
    taskNameFixedWidth(depth, task.childIds.length > 0, nameIndentMode)
  ), [nameIndentMode]);

  const computeAutoFitWidth = useCallback(async (columnId: TaskColumnId): Promise<number | null> => {
    const descriptor = adapter.descriptorsById.get(columnId);
    const option = adapter.availableColumns.find(column => column.id === columnId);
    if (!descriptor || !option) return null;
    const canvasNode = document.createElement('canvas');
    const context2d = canvasNode.getContext('2d');
    if (!context2d) return null;
    const gridNode = containerRef.current;
    const style = gridNode ? getComputedStyle(gridNode) : null;
    context2d.font = style?.font || `${Math.max(10, Math.round(12 * uiFontScale / 100))}px sans-serif`;
    return computeTaskGridAutoFitWidth({
      columnId,
      headerText: option.label,
      // Met de instelling "Kolommen automatisch aanpassen" aan telt de kop niet mee: de kop kapt
      // af met een ellips (zoals bij de standaardbreedtes), de waarden bepalen de breedte. Ook de
      // dubbelklik volgt dan deze regel, anders sprong de kolom na het loslaten weer terug.
      includeHeader: !autoFitColumns,
      rows: taskGridAutoFitRows({
        rows: rowIndex.rows,
        cell: rowKey => adapter.getCell(rowKey, columnId),
        leadingWidth: row => (columnId === 'task.name' ? nameLeadingWidth(row.depth, row.task) : 0),
        markerWidth: marker => Math.ceil(context2d.measureText(DATE_MARKER_GLYPHS[marker.kind]).width) + DATE_MARKER_GAP,
        valueVersion: (value, text) => taskGridAutoFitValueVersion(value, text, context2d.font, activeDocumentId),
      }),
      cache: autoFitCacheRef.current,
      measureText: text => context2d.measureText(text).width,
    });
  }, [activeDocumentId, adapter, autoFitColumns, containerRef, nameLeadingWidth, rowIndex.rows, uiFontScale]);

  // Automatisch gemeten breedtes: wel bewaard, geen eigen undo-stap (de gebruiker koos ze niet).
  const applyAutoFit = useCallback(
    (columns: readonly TaskGridColumnPreference[]) => applyAutoFitTaskGridColumns(surfaceId, columns),
    [applyAutoFitTaskGridColumns, surfaceId],
  );

  const getCell = useCallback((row: DataGridDataRowModel, column: { id: TaskColumnId; label: string }): DataGridCellModel => {
    const base = adapter.getCell(row.rowKey, column.id);
    if (!base) return { text: '', readOnly: true };
    const cell = { rowKey: row.rowKey, columnId: column.id };
    const meta = adapter.rowMetaByKey.get(row.rowKey);
    const isGhost = row.rowKey === GHOST_ROW_KEY;
    const task = meta?.kind === 'task' ? (isGhost ? ghostTask : tasksById.get(meta.taskId)) : undefined;
    const isName = column.id === 'task.name';
    // De naamrij draagt de hiërarchie. Elke rij reserveert één inspringeenheid voor het
    // triehoekje (`taskNameIndent`), zodat een blad zijn naam op dezelfde kolom begint als een
    // samenvattende taak op hetzelfde niveau; de subtaak-plus staat rechts uitgelijnd, achter de
    // tekst. Dezelfde rij omhult ook de naameditor, zodat die de inspringing respecteert en de
    // resterende kolombreedte volledig benut.
    const renderNameRow = (summary: Task, body: ReactNode, editingName: boolean): ReactNode => {
      const hasChildren = summary.childIds.length > 0;
      // Een fase, of de eerste mijlpaal van een uitgeklapte reeks (#868): allebei een pijltje.
      const hasDisclosure = hasChildren || runHeadIds.has(summary.id);
      // Samenvattingen en mijlpalen krijgen een licht typografisch accent in de
      // naamkolom, gestuurd via dit attribuut — CSS doet de rest (vet, tint, mijlpaalkleur).
      // Tijdens het bewerken van de naam blijft het editorveld ongemoeid (geen attribuut daarop).
      const taskKind = summary.isMilestone ? 'milestone' : hasChildren ? 'summary' : undefined;
      return (
        <span
          className="full-task-grid-name"
          data-grid-name-depth={row.depth}
          {...(taskKind && !editingName ? { 'data-grid-task-kind': taskKind } : {})}
          style={{ paddingInlineStart: taskNameIndent(row.depth, hasDisclosure, nameIndentMode) }}
        >
          {hasDisclosure && (
            <button
              type="button"
              className="full-task-grid-disclosure"
              aria-label={hasChildren
                ? tTask('table.toggleSummary', { defaultValue: 'Samenvatting in- of uitklappen' })
                : tTask('table.toggleMilestones', { defaultValue: 'Mijlpalen in- of uitklappen' })}
              aria-expanded={!collapsedTaskIds.includes(summary.id)}
              onPointerDown={event => event.stopPropagation()}
              onClick={event => { event.stopPropagation(); toggleCollapse(summary.id); }}
            >
              {(collapsedTaskIds.includes(summary.id)
                  ? <Icon id="tree.expand" size={16} className="ops-icon-inline-flip" />
                  : <Icon id="tree.collapse" size={16} />)}
            </button>
          )}
          {body}
          {hasChildren && !editingName && (
            <button
              type="button"
              className="task-grid-add-child"
              aria-label={`${tTask('defaultTask', { defaultValue: 'Nieuwe taak' })}: ${summary.name}`}
              onPointerDown={event => event.stopPropagation()}
              onClick={event => {
                event.stopPropagation();
                addTask({
                  name: tTask('defaultTask', { defaultValue: 'Nieuwe taak' }),
                  parentId: summary.id,
                });
              }}
            >
              +
            </button>
          )}
        </span>
      );
    };
    // Ingeklapte mijlpalenreeks (#868): "Mijlpalen (3)" met het pijltje om uit te klappen; de andere
    // cellen komen alleen-lezen uit de adapter (Start = vroegste, Einde = laatste).
    if (meta?.kind === 'milestones') {
      const headId = meta.taskIds[0];
      return {
        text: base.text,
        readOnly: true,
        title: base.title,
        adornment: base.marker ? <DateMarkerTag label={dateMarkerLabel(base.marker)} /> : undefined,
        content: isName ? (
          <span
            className="full-task-grid-name"
            data-grid-name-depth={row.depth}
            data-grid-task-kind="milestone"
            style={{ paddingInlineStart: taskNameIndent(row.depth, true, nameIndentMode) }}
          >
            <button
              type="button"
              className="full-task-grid-disclosure"
              aria-label={tTask('table.toggleMilestones', { defaultValue: 'Mijlpalen in- of uitklappen' })}
              aria-expanded={false}
              onPointerDown={event => event.stopPropagation()}
              onClick={event => { event.stopPropagation(); toggleCollapse(headId); }}
            >
              <Icon id="tree.expand" size={16} className="ops-icon-inline-flip" />
            </button>
            <span className="full-task-grid-name-label" {...{ [GRID_CLIP_ATTRIBUTE]: 'true' }}>
              {tTask('table.milestonesRun', { n: meta.taskIds.length, defaultValue: `Mijlpalen (${meta.taskIds.length})` })}
            </span>
          </span>
        ) : undefined,
      };
    }
    if (editing?.documentId === activeDocumentId && sameCellAddress(editing.cell, cell)) {
      const editor = (
          <TaskCellEditor
            key={`${cell.rowKey}\u0000${cell.columnId}`}
            adapter={adapter}
            cell={cell}
            label={column.label}
            calendarPickerLabel={`${tCommon('dateInput.openCalendar')} — ${column.label}`}
            initialText={editing.replacement}
            previousCell={editorNeighbour(cell, rowIndex.taskRows, -1)}
            nextCell={editorNeighbour(cell, rowIndex.taskRows, 1)}
            messageForError={messageKey => validationMessage({ messageKey }, 'taskGrid.validation.invalid')}
            labelForOption={(labelKey, value) => labelKey.startsWith('resource.curve.')
              ? tCommon(labelKey, { defaultValue: value })
              : tTask(labelKey, { defaultValue: value })}
            onCancel={() => { commitEditorRef.current = null; setEditing(null); setSurfaceError(null); }}
            onFocusCell={next => {
              applySelection(updateGridSelection(selection, next, rowIndex, visibleColumnIds, 'replace'));
              setEditing(null);
            }}
            onCommitReady={commit => { commitEditorRef.current = commit; }}
            onOpenExternal={(taskId, relationId) => {
              commitEditorRef.current = null;
              setEditing(null);
              setExternalRelationDialog({
                documentId: activeDocumentId,
                taskId,
                ...(relationId ? { relationId } : {}),
              });
            }}
          />
      );
      return {
        text: base.text,
        readOnly: false,
        content: isName && task ? renderNameRow(task, editor, true) : editor,
      };
    }
    // De spookregel toont geen waarden van zijn sjabloontaak: alleen een grijze "Nieuwe taak" in de
    // naamkolom. Wat leesbaar of bewerkbaar is, volgt wel de kolom (berekende kolommen blijven dicht).
    if (isGhost) {
      return {
        text: '',
        readOnly: base.readOnly,
        content: isName && task
          ? renderNameRow(task, <span className="task-grid-ghost-placeholder">{tTask('taskGrid.ghostRow')}</span>, false)
          : undefined,
      };
    }
    const relationDirection = column.id === 'relation.predecessors'
      ? 'predecessor'
      : column.id === 'relation.successors' ? 'successor' : null;
    const relationItems = task && relationDirection
      ? buildRelationCellItems({
          ownerTaskId: task.id,
          direction: relationDirection,
          entries: taskRelations(adapter.context.relationIndex, task.id, relationDirection),
          context: adapter.context,
        })
      : [];
    return {
      text: base.text,
      readOnly: base.readOnly,
      stale: base.stale,
      statusText: resolveGridStatusLabel(
        base.statusText,
        key => tTask(key, { defaultValue: key }),
      ),
      title: base.title,
      tooltip: base.tooltip,
      warning: base.warning,
      adornment: base.marker ? <DateMarkerTag label={dateMarkerLabel(base.marker)} /> : undefined,
      content: relationDirection && task && relationItems.length > 0 ? (
        <RelationCellContent
          items={relationItems}
          onFocusTask={focusOnTask}
          onExternalContextMenu={(item, event) => {
            const sourceRef = item.provenance?.sourceRef;
            if (!sourceRef) return;
            const locator = externalSourceLocatorOf(sourceRef);
            setExternalRelationMenu({
              documentId: activeDocumentId,
              x: event.clientX,
              y: event.clientY,
              taskId: task.id,
              relationId: item.relationId,
              trigger: event.currentTarget.closest<HTMLElement>('[role="gridcell"]')
                ?? event.currentTarget,
              ...(locator?.kind === 'path' ? { filePath: locator.filePath } : {}),
              browserSource: !isTauri() && !siteStorageAvailable() && locator?.kind === 'project',
            });
          }}
        />
      ) : isName && task ? renderNameRow(
        task,
        <span className="full-task-grid-name-label" {...{ [GRID_CLIP_ATTRIBUTE]: 'true' }}>{base.text}</span>,
        false,
      ) : undefined,
    };
  }, [activeDocumentId, adapter, addTask, applySelection, collapsedTaskIds, dateMarkerLabel, editing, focusOnTask, ghostTask, nameIndentMode, rowIndex, runHeadIds, selection, tCommon, tTask, tasksById, toggleCollapse, validationMessage, visibleColumnIds]);

  // Zelfde basis als de Gantt-tijdlijn (`taskGrid/rowHeight.ts`), zodat raster en balken rij-op-rij lopen.
  const rowHeight = Math.max(25, Math.round(TASK_ROW_HEIGHT * uiFontScale / 100));
  const headerHeight = Math.max(24, Math.round(baseHeaderHeight * uiFontScale / 100));
  const viewportHeight = Math.max(0, size.height - headerHeight);
  const handleExternalRelationMenuKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeExternalRelationMenu(true);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      .filter(item => !item.hasAttribute('disabled'));
    const currentIndex = items.indexOf(document.activeElement as HTMLElement);
    const nextIndex = nextTaskGridMenuIndex(
      event.key as 'ArrowDown' | 'ArrowUp' | 'Home' | 'End',
      currentIndex,
      items.length,
    );
    if (nextIndex === null) return;
    event.preventDefault();
    items[nextIndex]?.focus();
  }, [closeExternalRelationMenu]);

  return (
    <div
      ref={containerRef}
      className={surfaceId === 'full-task-grid' ? 'full-task-grid' : 'gantt-task-grid'}
      data-task-grid-surface-id={surfaceId}
    >
      <TaskGrid
        surfaceId={surfaceId}
        surfacePreferences={surfacePreferences}
        recentColumnIds={recentColumnIds}
        availableColumns={adapter.availableColumns}
        defaultColumns={defaultColumns}
        labels={labels}
        rows={renderedRows}
        selection={selection}
        rowHeight={rowHeight}
        headerHeight={headerHeight}
        viewportHeight={viewportHeight}
        viewportWidth={size.width}
        scrollTop={view.scrollY}
        scrollLeft={surfacePreferences.scrollX}
        mode={editing?.documentId === activeDocumentId ? 'edit' : 'select'}
        textDirection={textDirection}
        getCell={getCell}
        onScrollTopChange={top => setScroll(view.scrollX, top)}
        onScrollLeftChange={left => setTaskGridScrollX(surfaceId, left)}
        onToggleGroup={rowKey => {
          const row = viewRows.find(candidate => candidate.rowKey === rowKey);
          if (row?.kind === 'group') setCollapsedGroupKey(row.key, !row.collapsed);
        }}
        onCommand={handleCommand}
        onCellPointerDown={selectCell}
        onCellDoubleClick={cell => {
          if (!finishEditing()) return;
          const meta = adapter.rowMetaByKey.get(cell.rowKey);
          if (meta?.kind !== 'task') return;
          const next = updateGridSelection(createEmptyGridSelection(), cell, rowIndex, visibleColumnIds, 'replace');
          applySelection(next);
          // Besluit 21 nov (#970): een bewerkbare keuzelijstcel opent meteen de lijst in de cel.
          const model = adapter.getCell(cell.rowKey, cell.columnId);
          if (model && !model.readOnly && opensListEditor(adapter.descriptorsById.get(cell.columnId))) {
            startEdit(cell);
            return;
          }
          setUI({ showPropertiesPanel: true, rightPanelCollapsed: false });
        }}
        onEmptyContextMenu={openEmptyContextMenu}
        onCellContextMenu={(cell, event) => {
          if (cell.rowKey === GHOST_ROW_KEY) { openEmptyContextMenu(event); return; }
          event.preventDefault();
          if (!finishEditing()) return;
          const meta = adapter.rowMetaByKey.get(cell.rowKey);
          if (meta?.kind !== 'task') return;
          const task = tasksById.get(meta.taskId);
          if (!task) return;
          const taskScope = selectedTaskIds.includes(task.id) ? selectedTaskIds : [task.id];
          const next = updateGridSelection(createEmptyGridSelection(), cell, rowIndex, visibleColumnIds, 'replace');
          const scopedSelection = {
            ...next,
            selectedTaskIds: [...taskScope],
            activeTaskId: task.id,
          };
          applySelection(scopedSelection);
          setContextMenu({
            documentId: activeDocumentId,
            x: event.clientX,
            y: event.clientY,
            task,
            group: null,
          });
        }}
        onGroupContextMenu={(row, event) => {
          event.preventDefault();
          if (!finishEditing()) return;
          const source = viewRows.find(candidate => candidate.rowKey === row.rowKey);
          if (source?.kind !== 'group') return;
          setContextMenu({
            documentId: activeDocumentId,
            x: event.clientX,
            y: event.clientY,
            task: null,
            group: { key: source.key, collapsed: source.collapsed },
          });
        }}
        onCopy={event => {
          const copied = copyTaskGridSelectionWithExactLags(clipboardEnvironment());
          if (!copied.ok) return;
          event.preventDefault();
          event.clipboardData.setData('text/plain', copied.value.text);
          if (copied.value.exactLags) {
            event.clipboardData.setData(EXACT_LAG_CLIPBOARD_TYPE, JSON.stringify(copied.value.exactLags));
          }
          // Ook naar het app-brede takenklembord, voor plakken in een andere planning (issue #900).
          copyTasks(undefined, copied.value.text);
        }}
        onPaste={event => {
          if (!finishEditing()) return;
          const text = event.clipboardData.getData('text/plain');
          if (pastesGridTaskCopy(useAppStore.getState().taskClipboard, text, activeDocumentId)) {
            event.preventDefault();
            pasteTasks();
            return;
          }
          const exactLags = readTaskGridExactLags(event.clipboardData.getData(EXACT_LAG_CLIPBOARD_TYPE), text);
          const planned = planTaskGridPaste(text, clipboardEnvironment(), { skipReadOnlyCells: true, exactLags });
          if (!planned.ok) {
            setSurfaceError(validationMessage(planned.errors[0], 'taskGrid.validation.pasteNotPossible'));
            return;
          }
          event.preventDefault();
          const result = runGridMutation([planned.value], progressEntryOptions());
          if (!result.ok && !askActualStartAndRetry(
            [planned.value], result.errors,
            retryIntents => runGridMutation(retryIntents, progressEntryOptions()),
            error => setSurfaceError(validationMessage(error, 'taskGrid.validation.pasteFailed')),
          )) {
            setSurfaceError(validationMessage(result.errors[0], 'taskGrid.validation.pasteFailed'));
          }
        }}
        onDataRowMouseDown={(row, _absoluteIndex, event) => {
          if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey
            || (event.target as HTMLElement).closest('button,input,select,textarea')) return;
          const meta = adapter.rowMetaByKey.get(row.rowKey);
          // Een ingeklapte mijlpalenreeks verhuist als geheel (#868, punt 8).
          if (meta?.kind === 'milestones') {
            startRowDrag({ taskId: meta.taskIds[0], taskIds: meta.taskIds, startClientX: event.clientX, startClientY: event.clientY });
            return;
          }
          if (meta?.kind !== 'task') return;
          startRowDrag({ taskId: meta.taskId, startClientX: event.clientX, startClientY: event.clientY });
        }}
        onCommitColumns={(label, columns) => commitTaskGridColumns(surfaceId, label, columns)}
        onRecordRecentColumn={recordRecentTaskColumn}
        beforeColumnAction={finishEditing}
        columnSort={columnSort}
        onSortColumn={sortColumn}
        onComputeAutoFitWidth={computeAutoFitWidth}
        autoFitColumns={autoFitColumns}
        autoFitPaused={editing !== null}
        onApplyAutoFit={applyAutoFit}
        chooserOpen={surfaceId === 'full-task-grid' ? showColumnsDialog : undefined}
        onChooserOpenChange={surfaceId === 'full-task-grid'
          ? open => setUI({ showColumnsDialog: open })
          : undefined}
        chooserExternalToggleSelector={surfaceId === 'full-task-grid' ? COLUMNS_RIBBON_TOGGLE_SELECTOR : undefined}
      />
      {surfaceError && <div className="full-task-grid-error" role="alert">{surfaceError}</div>}
      {externalRelationMenu?.documentId === activeDocumentId && (
        <div
          ref={externalRelationMenuRef}
          className="task-grid-relation-context"
          role="menu"
          style={{ left: externalRelationMenu.x, top: externalRelationMenu.y }}
          onPointerDown={event => event.stopPropagation()}
          onKeyDown={handleExternalRelationMenuKeyDown}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setExternalRelationDialog({
                documentId: activeDocumentId,
                taskId: externalRelationMenu.taskId,
                relationId: externalRelationMenu.relationId,
              });
              closeExternalRelationMenu(false);
            }}
          >
            {tTask('externalLinks.edit')}
          </button>
          {(externalRelationMenu.filePath || externalRelationMenu.browserSource) && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const { taskId, relationId, filePath } = externalRelationMenu;
                setSurfaceError(null);
                closeExternalRelationMenu(false);
                void (async () => {
                  const labels = buildImportLabels(tCommon);
                  const result = filePath
                    ? await refreshExternalAnchorsFrom(filePath, labels)
                    : await refreshExternalProjectAnchors(taskId, relationId, labels);
                  if (!result && useAppStore.getState().activeDocumentId === activeDocumentId) {
                    setSurfaceError(filePath
                      ? tTask('externalLinks.notAvailableWeb')
                      : tTask('externalLinks.reviewReadFailed'));
                  }
                })();
              }}
            >
              {tTask('externalLinks.refreshSource')}
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="task-grid-relation-context-danger"
            onClick={() => {
              if (useAppStore.getState().activeDocumentId === activeDocumentId) {
                removeExternalLink(externalRelationMenu.taskId, externalRelationMenu.relationId);
              }
              closeExternalRelationMenu(false);
            }}
          >
            {tTask('externalLinks.deleteRelation')}
          </button>
        </div>
      )}
      {externalRelationDialog?.documentId === activeDocumentId && (
        <ExternalLinkDialog
          taskId={externalRelationDialog.taskId}
          {...(externalRelationDialog.relationId ? { linkId: externalRelationDialog.relationId } : {})}
          onClose={() => setExternalRelationDialog(null)}
        />
      )}
      {contextMenu?.documentId === activeDocumentId && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          task={contextMenu.task}
          barHit={false}
          group={contextMenu.group}
          traceActive={traceMode !== 'off'}
          isTreeMode={isTreeMode(view)}
          calendars={calendars}
          canPaste={!!taskClipboard}
          onClose={() => setContextMenu(null)}
          onEdit={() => {
            if (contextMenu.task) setUI({ showTaskDialog: true, editingTaskId: contextMenu.task.id });
          }}
          onAddSubtask={() => addTask({
            name: tTask('defaultTask', { defaultValue: 'Nieuwe taak' }),
            parentId: contextMenu.task?.id ?? null,
          })}
          onAddMilestone={() => {
            if (!contextMenu.task) { addAtEndAndEditName(true); return; }
            addTask({
              name: tTask('defaultMilestone', { defaultValue: 'Nieuwe mijlpaal' }),
              isMilestone: true,
              milestoneKind: 'FINISH',
              taskType: 'USERDEFINED',
              parentId: contextMenu.task.id,
            });
          }}
          addRelationDisabledReason={ganttVisible ? undefined : tMenu('ribbon.ganttOnlyHint')}
          onAddRelation={() => {
            if (!contextMenu.task) return;
            selectTask(contextMenu.task.id, false);
            setUI({ showDependencyMode: true });
          }}
          onAssignRelation={direction => {
            if (contextMenu.task) requestRelationAssign(contextMenu.task.id, direction);
          }}
          onSaveTemplate={() => {
            if (!contextMenu.task) return;
            const state = useAppStore.getState();
            const template = saveBranchAsWbsTemplate(
              contextMenu.task.name,
              contextMenu.task.id,
              state.tasks,
              state.sequences,
            );
            state.notify({
              severity: 'info',
              messageKey: 'notifications.templateSaved',
              params: { name: template.name },
            });
          }}
          onTracePath={() => {
            if (traceMode !== 'off') setUI({ traceMode: 'off' });
            else if (contextMenu.task) {
              selectTask(contextMenu.task.id, false);
              setUI({ traceMode: 'both' });
            }
          }}
          onCollapse={() => {
            if (contextMenu.task) collapseTasks(contextMenuOutlineScope(contextMenu.task.id));
          }}
          onExpand={() => {
            if (contextMenu.task) expandTasks(contextMenuOutlineScope(contextMenu.task.id));
          }}
          onDelete={() => {
            if (contextMenu.task) contextMenuBulk.remove(contextMenu.task.id);
          }}
          onDissolve={() => {
            if (contextMenu.task) contextMenuBulk.dissolve(contextMenu.task.id);
          }}
          removalBlocked={!!contextMenu.task && contextMenuRemovalScope(contextMenu.task.id) === null}
          onAddTask={() => addAtEndAndEditName(false)}
          showViewItems={false}
          onInsertAbove={() => {
            if (contextMenu.task) contextMenuBulk.insert(
              contextMenu.task.id,
              'above',
              tTask('defaultTask', { defaultValue: 'Nieuwe taak' }),
            );
          }}
          onInsertBelow={() => {
            if (contextMenu.task) contextMenuBulk.insert(
              contextMenu.task.id,
              'below',
              tTask('defaultTask', { defaultValue: 'Nieuwe taak' }),
            );
          }}
          onIndent={() => { if (contextMenu.task) contextMenuBulk.indent(contextMenu.task.id); }}
          onOutdent={() => { if (contextMenu.task) contextMenuBulk.outdent(contextMenu.task.id); }}
          onToggleMilestone={() => {
            if (contextMenu.task) contextMenuBulk.toggleMilestone(contextMenu.task);
          }}
          onSetManualScheduling={(manual) => {
            if (contextMenu.task) contextMenuBulk.setManualScheduling(contextMenu.task.id, manual);
          }}
          onSetCalendar={calendarId => {
            if (contextMenu.task) contextMenuBulk.setCalendar(contextMenu.task.id, calendarId);
          }}
          onSetProgress={completion => {
            if (contextMenu.task) void contextMenuBulk.setProgress(contextMenu.task.id, completion);
          }}
          onSetPriority={priority => {
            if (contextMenu.task) contextMenuBulk.setPriority(contextMenu.task.id, priority);
          }}
          onStartRelationFromBar={() => undefined}
          onPaste={() => { pasteTasks(); }}
          onZoomReset={() => undefined}
          onFitToProject={() => undefined}
          onToggleGroupCollapse={() => {
            if (contextMenu.group) setCollapsedGroupKey(contextMenu.group.key, !contextMenu.group.collapsed);
          }}
          onExpandAll={expandAllGroups}
          onCollapseAll={collapseAllGroups}
        />
      )}
    </div>
  );
}

export function FullTaskGrid() {
  return <TaskGridSurface surfaceId="full-task-grid" />;
}
