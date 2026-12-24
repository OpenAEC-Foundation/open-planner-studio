import { buildTaskColumnRegistry, readOnlyValidationCode, taskColumnLabel } from '@/engine/taskGrid/taskColumnRegistry';
import { buildTaskRelationIndex, type TaskRelationIndex } from '@/engine/taskGrid/relationIndex';
import { copyGridEditorValue, parseGridEditorText, type TaskGridBooleanLabels } from '@/engine/taskGrid/editors';
import type { ViewRow } from '@/engine/view/visibleRows';
import type { Baseline } from '@/types/baseline';
import type { Resource, ResourceAssignment } from '@/types/resource';
import { groupBy } from '@/utils/collections';
import { shownFinish, shownStart } from '@/utils/taskDates';
import { taskColumnId } from '@/engine/taskGrid/fieldIds';
import { dateMarkerFor, type DateMarker, type DateMarkerSide } from '@/utils/dateMarkers';
import type { Sequence } from '@/types/sequence';
import type { ActivityCodeType, CustomFieldDef } from '@/types/structure';
import type { Task } from '@/types/task';
import type { CustomTaskType } from '@/types/taskType';
import type { WorkRule } from '@/types/workRule';
import type { DateNotation, DurationDisplay, TimeNotation } from '@/types/view';
import type { CPMResult } from '@/engine/scheduler/CPMSolver';
import { classifyTraceTask, taskGridTraceClass, type TaskTrace } from '@/engine/taskGrid/trace';
import type {
  CellValidationError,
  GridIntent,
  GridResult,
  RecordedTaskAxis,
  RecordedTaskMark,
  TaskCellWarning,
  TaskColumnCategory,
  TaskColumnContext,
  TaskColumnDescriptor,
  TaskColumnId,
  TaskGridSurfaceId,
} from '@/types/taskGrid';

export interface TaskGridAdapterColumn {
  id: TaskColumnId;
  label: string;
  category: TaskColumnCategory;
  defaultWidth: number;
  align?: 'start' | 'center' | 'end';
  headerTooltip?: string;
}

type TaskGridAdapterRow =
  | {
      kind: 'data';
      rowKey: string;
      depth: number;
      dimmed?: boolean;
      selected?: boolean;
      traceClass?: string | null;
    }
  | { kind: 'group'; rowKey: string; label: string; count: number; depth: number; collapsed: boolean };

interface TaskGridTaskRowMeta {
  rowKey: string;
  taskId: string;
  kind: 'task';
  depth: number;
  dimmed: boolean;
  selected: boolean;
  traceClass: string | null;
  tooltipData: { task: Task };
}

interface TaskGridGroupRowMeta {
  rowKey: string;
  kind: 'group';
  depth: number;
  selected: false;
  traceClass: null;
}

interface TaskGridMilestonesRowMeta {
  rowKey: string;
  kind: 'milestones';
  taskIds: string[];
  depth: number;
  selected: boolean;
  traceClass: null;
}

type TaskGridRowMeta = TaskGridTaskRowMeta | TaskGridGroupRowMeta | TaskGridMilestonesRowMeta;

interface TaskGridAdapterCell {
  text: string;
  value: unknown;
  readOnly: boolean;
  readOnlyReason?: string;
  stale?: boolean;
  statusText?: string;
  title?: string;
  tooltip?: string;
  warning?: TaskCellWarning;
  marker?: DateMarker;
}

export interface TaskGridAdapterEventTarget {
  surfaceId: TaskGridSurfaceId;
  rowKey: string;
  taskId?: string;
  columnId?: TaskColumnId;
}

interface TaskGridAdapterCallbacks {
  onSelection?: (target: TaskGridAdapterEventTarget) => void;
  onCollapse?: (rowKey: string, collapsed: boolean) => void;
  onPrepareEdit?: (target: TaskGridAdapterEventTarget) => boolean;
  onCommitEdit?: (
    target: TaskGridAdapterEventTarget,
    intents: readonly GridIntent[],
  ) => GridResult<void, readonly CellValidationError[]>;
  onContextMenu?: (target: TaskGridAdapterEventTarget) => void;
  onHover?: (target: TaskGridAdapterEventTarget | null) => void;
}

interface CreateTaskGridAdapterDomainInput {
  projectId: string;
  tasks: readonly Task[];
  sequences: readonly Sequence[];
  cpmResult?: CPMResult | null;
  assignments: readonly ResourceAssignment[];
  resources: readonly Resource[];
  baselines: readonly Baseline[];
  activityCodeTypes: readonly ActivityCodeType[];
  customFieldDefs: readonly CustomFieldDef[];
  customTaskTypes?: readonly CustomTaskType[];
  scheduleStale: boolean;
  statusDate?: string;
  usesExpectedFinish?: boolean;
  wbsAutoNumber: boolean;
  labelForColumn: (labelKey: string) => string;
  labelForBoolean?: (value: boolean) => string;
  labelForText?: (key: string, values?: Readonly<Record<string, string | number>>) => string;
  textDirection?: 'ltr' | 'rtl';
  effectiveHoursPerDay?: (task: Task) => number;
  effectiveCalendar?: TaskColumnContext['effectiveCalendar'];
  baselineVarianceDays?: TaskColumnContext['baselineVarianceDays'];
  baselineOldDay?: TaskColumnContext['baselineOldDay'];
  recordedMark?: (task: Task) => RecordedTaskMark;
  recordedUnrecordedAxes?: (task: Task) => readonly RecordedTaskAxis[];
  dateNotation?: DateNotation;
  timeNotation?: TimeNotation;
  calendarOptions?: readonly { value: string; label: string }[];
  durationDisplay?: DurationDisplay;
  phaseUnit?: TaskColumnContext['phaseUnit'];
  lagHoursPerDay?: TaskColumnContext['lagHoursPerDay'];
  externalLagHoursPerDay?: TaskColumnContext['externalLagHoursPerDay'];
  workdayDurationMeasure?: boolean;
  numberLocale?: string;
  taskTypesUnlocked?: boolean;
  defaultWorkRule?: WorkRule;
  dateMarkers?: { legend: string };
}

const DATE_MARKER_COLUMNS: ReadonlyMap<TaskColumnId, DateMarkerSide> = new Map<TaskColumnId, DateMarkerSide>([
  [taskColumnId('task.time.start'), 'start'],
  [taskColumnId('task.time.finish'), 'finish'],
]);

export function dateMarkerColumnSide(columnId: TaskColumnId): DateMarkerSide | undefined {
  return DATE_MARKER_COLUMNS.get(columnId);
}

interface CreateTaskGridAdapterProjectionInput {
  surfaceId: TaskGridSurfaceId;
  rows: readonly ViewRow[];
  selectedTaskIds: readonly string[] | ReadonlySet<string>;
  trace?: TaskTrace;
  callbacks?: TaskGridAdapterCallbacks;
}

type CreateTaskGridAdapterInput = CreateTaskGridAdapterDomainInput
  & CreateTaskGridAdapterProjectionInput;

export interface TaskGridAdapterDomain {
  context: TaskColumnContext;
  descriptors: readonly TaskColumnDescriptor[];
  descriptorsById: ReadonlyMap<TaskColumnId, TaskColumnDescriptor>;
  availableColumns: readonly TaskGridAdapterColumn[];
  dateNotation?: DateNotation;
  booleanLabels?: TaskGridBooleanLabels;
  labelForBoolean?: (value: boolean) => string;
  labelForText?: (key: string, values?: Readonly<Record<string, string | number>>) => string;
  dateMarkers: boolean;
}

export interface TaskGridAdapter {
  surfaceId: TaskGridSurfaceId;
  rows: readonly TaskGridAdapterRow[];
  availableColumns: readonly TaskGridAdapterColumn[];
  rowMetaByKey: ReadonlyMap<string, TaskGridRowMeta>;
  descriptorsById: ReadonlyMap<TaskColumnId, TaskColumnDescriptor>;
  context: TaskColumnContext;
  dateNotation?: DateNotation;
  booleanLabels?: TaskGridBooleanLabels;
  callbacks: TaskGridAdapterCallbacks;
  getCell: (rowKey: string, columnId: TaskColumnId) => TaskGridAdapterCell | null;
  copyCell: (rowKey: string, columnId: TaskColumnId) => string | null;
  editCellText: (rowKey: string, columnId: TaskColumnId) => string | null;
  planEdit: (
    rowKey: string,
    columnId: TaskColumnId,
    text: string,
  ) => GridResult<readonly GridIntent[], readonly CellValidationError[]>;
  planValue: (
    rowKey: string,
    columnId: TaskColumnId,
    value: unknown,
  ) => GridResult<readonly GridIntent[], readonly CellValidationError[]>;
}

function failure(
  code: string,
  rowKey: string,
  columnId: TaskColumnId,
  taskId?: string,
  value?: unknown,
): GridResult<never, readonly CellValidationError[]> {
  return {
    ok: false,
    errors: [{
      code,
      messageKey: `taskGrid.validation.${code}`,
      rowKey,
      columnId,
      taskId,
      value,
    }],
  };
}

function withLocation(
  errors: readonly CellValidationError[],
  rowKey: string,
  columnId: TaskColumnId,
  taskId: string,
  value: unknown,
): readonly CellValidationError[] {
  return errors.map(error => ({
    ...error,
    rowKey,
    columnId,
    taskId,
    value: error.value ?? value,
  }));
}

function booleanEditText(value: unknown): string {
  return value === true ? 'true' : value === false ? 'false' : '';
}

function alignForDescriptor(descriptor: TaskColumnDescriptor): TaskGridAdapterColumn['align'] {
  if (descriptor.valueKind === 'number' || descriptor.valueKind === 'duration') return 'end';
  if (descriptor.valueKind === 'boolean') return 'center';
  return undefined;
}

function cellTextForValue(
  domain: TaskGridAdapterDomain,
  descriptor: TaskColumnDescriptor,
  task: Task,
  value: unknown,
): string {
  const { context } = domain;
  const enumOption = descriptor.valueKind === 'enum'
    ? descriptor.editorOptions?.find(option => option.value === value)
    : undefined;
  const enumLabelKey = enumOption && 'labelKey' in enumOption ? enumOption.labelKey : undefined;
  const translatedEnum = enumOption?.label
    ?? (enumLabelKey && domain.labelForText ? domain.labelForText(enumLabelKey) : undefined);
  return typeof value === 'boolean' && domain.labelForBoolean
    ? domain.labelForBoolean(value)
    : translatedEnum ?? (domain.dateNotation
      && (descriptor.valueKind === 'date' || descriptor.valueKind === 'datetime')
      && typeof value === 'string'
      ? copyGridEditorValue(descriptor, task, context, domain.dateNotation)
      : descriptor.format(value, task, context));
}

export function taskGridCellText(domain: TaskGridAdapterDomain, descriptor: TaskColumnDescriptor, task: Task): string {
  return cellTextForValue(domain, descriptor, task, descriptor.read(task, domain.context));
}

export function createTaskGridAdapterDomain(
  input: CreateTaskGridAdapterDomainInput,
): TaskGridAdapterDomain {
  let relationIndex: TaskRelationIndex | undefined;
  let assignmentsByTaskId: ReadonlyMap<string, readonly ResourceAssignment[]> | undefined;
  const context: TaskColumnContext = {
    projectId: input.projectId,
    tasksById: new Map(input.tasks.map(task => [task.id, task] as const)),
    get relationIndex() {
      return relationIndex ??= buildTaskRelationIndex(input.tasks, input.sequences, input.cpmResult);
    },
    get assignmentsByTaskId() {
      return assignmentsByTaskId ??= groupBy(input.assignments, assignment => assignment.taskId);
    },
    resourcesById: new Map(input.resources.map(resource => [resource.id, resource] as const)),
    baselinesById: new Map(input.baselines.map(baseline => [baseline.id, baseline] as const)),
    scheduleStale: input.scheduleStale,
    statusDate: input.statusDate,
    usesExpectedFinish: input.usesExpectedFinish,
    expectedFinishNotPossible: new Set(input.cpmResult?.expectedFinishNotPossibleTaskIds),
    labelForText: input.labelForText,
    textDirection: input.textDirection,
    wbsAutoNumber: input.wbsAutoNumber,
    effectiveHoursPerDay: input.effectiveHoursPerDay,
    effectiveCalendar: input.effectiveCalendar,
    baselineVarianceDays: input.baselineVarianceDays,
    baselineOldDay: input.baselineOldDay,
    durationDisplay: input.durationDisplay,
    phaseUnit: input.phaseUnit,
    lagHoursPerDay: input.lagHoursPerDay,
    externalLagHoursPerDay: input.externalLagHoursPerDay,
    workdayDurationMeasure: input.workdayDurationMeasure,
    numberLocale: input.numberLocale,
    recordedMark: input.recordedMark,
    recordedUnrecordedAxes: input.recordedUnrecordedAxes,
    taskTypesUnlocked: input.taskTypesUnlocked,
    defaultWorkRule: input.defaultWorkRule,
    timeNotation: input.timeNotation,
  };
  const descriptors = buildTaskColumnRegistry({
    projectId: input.projectId,
    activityCodeTypes: input.activityCodeTypes,
    customFieldDefs: input.customFieldDefs,
    baselines: input.baselines,
    customTaskTypes: input.customTaskTypes,
  }).filter(descriptor => descriptor.available(context)).map(descriptor => (
    descriptor.valueKind === 'tokens' && String(descriptor.id).startsWith('assignment.')
      ? {
          ...descriptor,
          editorOptions: input.resources.map(resource => ({ value: resource.id, label: resource.name })),
        }
      : descriptor.id === 'task.calendarId' && input.calendarOptions
      ? {
          ...descriptor,
          editorOptions: input.calendarOptions.map(option => ({ ...option })),
        }
      : descriptor
  ));
  const descriptorsById = new Map(descriptors.map(descriptor => [descriptor.id, descriptor] as const));
  const availableColumns = descriptors.map<TaskGridAdapterColumn>(descriptor => {
    let label: string | undefined;
    return {
      id: descriptor.id,
      get label() {
        return label ??= taskColumnLabel(descriptor, input.labelForColumn);
      },
      category: descriptor.category,
      defaultWidth: descriptor.defaultWidth,
      align: alignForDescriptor(descriptor),
      ...(input.dateMarkers && dateMarkerColumnSide(descriptor.id) ? { headerTooltip: input.dateMarkers.legend } : {}),
    };
  });
  return {
    context,
    descriptors,
    descriptorsById,
    availableColumns,
    dateNotation: input.dateNotation,
    booleanLabels: input.labelForBoolean
      ? { true: input.labelForBoolean(true), false: input.labelForBoolean(false) }
      : undefined,
    labelForBoolean: input.labelForBoolean,
    labelForText: input.labelForText,
    dateMarkers: input.dateMarkers !== undefined,
  };
}

export function createTaskGridAdapter(input: CreateTaskGridAdapterInput): TaskGridAdapter;
export function createTaskGridAdapter(
  input: CreateTaskGridAdapterProjectionInput,
  domain: TaskGridAdapterDomain,
): TaskGridAdapter;
export function createTaskGridAdapter(
  input: CreateTaskGridAdapterInput | CreateTaskGridAdapterProjectionInput,
  providedDomain?: TaskGridAdapterDomain,
): TaskGridAdapter {
  const projection = input as CreateTaskGridAdapterProjectionInput;
  const domain = providedDomain ?? createTaskGridAdapterDomain(input as CreateTaskGridAdapterInput);
  const { context, descriptorsById, availableColumns } = domain;
  const selectedTaskIds = projection.selectedTaskIds instanceof Set
    ? projection.selectedTaskIds
    : new Set(projection.selectedTaskIds);
  const rowMetaByKey = new Map<string, TaskGridRowMeta>();
  const rows = projection.rows.map<TaskGridAdapterRow>(row => {
    if (row.kind === 'group') {
      rowMetaByKey.set(row.rowKey, {
        rowKey: row.rowKey,
        kind: 'group',
        depth: row.depth,
        selected: false,
        traceClass: null,
      });
      return {
        kind: 'group',
        rowKey: row.rowKey,
        label: row.label,
        count: row.count,
        depth: row.depth,
        collapsed: row.collapsed,
      };
    }
    if (row.kind === 'milestones') {
      const selected = row.tasks.every(t => selectedTaskIds.has(t.id));
      rowMetaByKey.set(row.rowKey, {
        rowKey: row.rowKey, kind: 'milestones', taskIds: row.tasks.map(t => t.id), depth: row.depth, selected, traceClass: null,
      });
      return { kind: 'data', rowKey: row.rowKey, depth: row.depth, dimmed: row.dimmed, selected, traceClass: null };
    }
    rowMetaByKey.set(row.rowKey, {
      rowKey: row.rowKey,
      taskId: row.task.id,
      kind: 'task',
      depth: row.depth,
      dimmed: row.dimmed,
      selected: selectedTaskIds.has(row.task.id),
      traceClass: taskGridTraceClass(classifyTraceTask(projection.trace, row.task.id)),
      tooltipData: { task: row.task },
    });
    return {
      kind: 'data',
      rowKey: row.rowKey,
      depth: row.depth,
      dimmed: row.dimmed,
      selected: selectedTaskIds.has(row.task.id),
      traceClass: taskGridTraceClass(classifyTraceTask(projection.trace, row.task.id)),
    };
  });

  function resolveTask(
    rowKey: string,
    columnId: TaskColumnId,
    value?: unknown,
  ): GridResult<Task, readonly CellValidationError[]> {
    const meta = rowMetaByKey.get(rowKey);
    if (!meta || meta.kind !== 'task') return failure('rowNotFound', rowKey, columnId, undefined, value);
    const task = context.tasksById.get(meta.taskId);
    return task
      ? { ok: true, value: task }
      : failure('taskNotFound', rowKey, columnId, meta.taskId, value);
  }

  function getCell(rowKey: string, columnId: TaskColumnId): TaskGridAdapterCell | null {
    const meta = rowMetaByKey.get(rowKey);
    if (meta?.kind === 'milestones') return milestonesCell(meta, columnId);
    const taskResult = resolveTask(rowKey, columnId);
    if (!taskResult.ok) return null;
    return taskCell(taskResult.value, rowKey, columnId);
  }

  function milestonesTask(meta: TaskGridMilestonesRowMeta, columnId: TaskColumnId): Task | null {
    const tasks = meta.taskIds.map(id => context.tasksById.get(id)).filter((t): t is Task => !!t);
    if (tasks.length === 0) return null;
    return columnId === 'task.time.start'
      ? tasks.reduce((a, b) => (shownStart(b) < shownStart(a) ? b : a))
      : columnId === 'task.time.finish'
        ? tasks.reduce((a, b) => (shownFinish(b) > shownFinish(a) ? b : a))
        : null;
  }

  function milestonesCell(meta: TaskGridMilestonesRowMeta, columnId: TaskColumnId): TaskGridAdapterCell {
    const empty: TaskGridAdapterCell = { text: '', value: undefined, readOnly: true };
    const pick = milestonesTask(meta, columnId);
    if (!pick) return empty;
    const cell = taskCell(pick, meta.rowKey, columnId);
    return cell ? { ...cell, readOnly: true, readOnlyReason: undefined } : empty;
  }

  function taskCell(task: Task, rowKey: string, columnId: TaskColumnId): TaskGridAdapterCell | null {
    const descriptor = descriptorsById.get(columnId);
    if (!descriptor) return null;
    const value = descriptor.read(task, context);
    const readOnly = typeof descriptor.readOnly === 'function'
      ? descriptor.readOnly(task, context)
      : descriptor.readOnly;
    const readOnlyRefusal = readOnly && descriptor.readOnlyReason
      ? failure(readOnlyValidationCode(descriptor, task, context), rowKey, columnId, task.id)
      : undefined;
    const stale = context.scheduleStale
      && (descriptor.category === 'computed' || descriptor.scheduleDerived === true);
    const text = cellTextForValue(domain, descriptor, task, value);
    const tooltip = descriptor.tooltip?.(value, task, context) ?? undefined;
    const warning = descriptor.warning?.(value, task, context) ?? undefined;
    const title = tooltip
      ?? ((descriptor.valueKind === 'date' || descriptor.valueKind === 'datetime') && typeof value === 'string'
        ? value
        : descriptor.valueKind === 'technical' ? descriptor.copy(task, context) : text);
    const markerSide = domain.dateMarkers ? dateMarkerColumnSide(columnId) : undefined;
    const marker = markerSide ? dateMarkerFor(task, markerSide) : null;
    return {
      text,
      value,
      readOnly,
      readOnlyReason: readOnlyRefusal && !readOnlyRefusal.ok ? readOnlyRefusal.errors[0]?.messageKey : undefined,
      stale: stale || undefined,
      statusText: stale ? 'taskGrid.status.stale' : undefined,
      title: title && title !== '—' ? title : undefined,
      tooltip: tooltip || undefined,
      ...(warning ? { warning } : {}),
      ...(marker ? { marker } : {}),
    };
  }

  function cellString(
    rowKey: string,
    columnId: TaskColumnId,
    format: (descriptor: TaskColumnDescriptor, task: Task) => string,
  ): string | null {
    const meta = rowMetaByKey.get(rowKey);
    if (meta?.kind === 'milestones') {
      const pick = milestonesTask(meta, columnId);
      const descriptor = descriptorsById.get(columnId);
      return pick && descriptor ? format(descriptor, pick) : '';
    }
    const taskResult = resolveTask(rowKey, columnId);
    if (!taskResult.ok) return null;
    const descriptor = descriptorsById.get(columnId);
    return descriptor ? format(descriptor, taskResult.value) : null;
  }

  function copyText(descriptor: TaskColumnDescriptor, task: Task): string {
    const booleanLabels = domain.booleanLabels;
    if (domain.dateNotation) return copyGridEditorValue(descriptor, task, context, domain.dateNotation, booleanLabels);
    const value = descriptor.read(task, context);
    return typeof value === 'boolean' && booleanLabels
      ? booleanLabels[value ? 'true' : 'false']
      : descriptor.copy(task, context);
  }

  function editText(descriptor: TaskColumnDescriptor, task: Task): string {
    return descriptor.editText?.(task, context)
      ?? (descriptor.editorKind === 'boolean'
        ? booleanEditText(descriptor.read(task, context))
        : domain.dateNotation
          ? copyGridEditorValue(descriptor, task, context, domain.dateNotation, domain.booleanLabels)
          : descriptor.copy(task, context));
  }

  function copyCell(rowKey: string, columnId: TaskColumnId): string | null {
    return cellString(rowKey, columnId, copyText);
  }

  function editCellText(rowKey: string, columnId: TaskColumnId): string | null {
    return cellString(rowKey, columnId, editText);
  }

  function planEdit(
    rowKey: string,
    columnId: TaskColumnId,
    text: string,
  ): GridResult<readonly GridIntent[], readonly CellValidationError[]> {
    const taskResult = resolveTask(rowKey, columnId, text);
    if (!taskResult.ok) return taskResult;
    const task = taskResult.value;
    const descriptor = descriptorsById.get(columnId);
    if (!descriptor) return failure('plannerNotAvailable', rowKey, columnId, task.id, text);
    const readOnly = typeof descriptor.readOnly === 'function'
      ? descriptor.readOnly(task, context)
      : descriptor.readOnly;
    if (readOnly || !descriptor.parse || !descriptor.planWrite) {
      return failure(readOnlyValidationCode(descriptor, task, context), rowKey, columnId, task.id, text);
    }
    const booleanLabels = domain.booleanLabels;
    const parsed = domain.dateNotation || booleanLabels
      ? parseGridEditorText(descriptor, text, task, context, domain.dateNotation ?? 'dmy', booleanLabels)
      : descriptor.parse(text, task, context);
    if (!parsed.ok) {
      return { ok: false, errors: withLocation(parsed.errors, rowKey, columnId, task.id, text) };
    }
    return planValue(rowKey, columnId, parsed.value);
  }

  function planValue(
    rowKey: string,
    columnId: TaskColumnId,
    inputValue: unknown,
  ): GridResult<readonly GridIntent[], readonly CellValidationError[]> {
    const taskResult = resolveTask(rowKey, columnId, inputValue);
    if (!taskResult.ok) return taskResult;
    const task = taskResult.value;
    const descriptor = descriptorsById.get(columnId);
    if (!descriptor) return failure('plannerNotAvailable', rowKey, columnId, task.id, inputValue);
    const readOnly = typeof descriptor.readOnly === 'function'
      ? descriptor.readOnly(task, context)
      : descriptor.readOnly;
    if (readOnly || !descriptor.planWrite) {
      return failure(readOnlyValidationCode(descriptor, task, context), rowKey, columnId, task.id, inputValue);
    }
    let value = inputValue;
    if (descriptor.validate) {
      const validated = descriptor.validate(value, task, context);
      if (!validated.ok) {
        return { ok: false, errors: withLocation(validated.errors, rowKey, columnId, task.id, value) };
      }
      value = validated.value;
    }
    const planned = descriptor.planWrite(value, task, context);
    return planned.ok
      ? { ok: true, value: planned.value }
      : { ok: false, errors: withLocation(planned.errors, rowKey, columnId, task.id, value) };
  }

  return {
    surfaceId: projection.surfaceId,
    rows,
    availableColumns,
    rowMetaByKey,
    descriptorsById,
    context,
    dateNotation: domain.dateNotation,
    booleanLabels: domain.booleanLabels,
    callbacks: projection.callbacks ?? {},
    getCell,
    copyCell,
    editCellText,
    planEdit,
    planValue,
  };
}
