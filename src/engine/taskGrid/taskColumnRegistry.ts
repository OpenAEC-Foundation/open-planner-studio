import { actualAfterStatusDate, expectedFinishCounts, expectedFinishOf, expectedFinishPassed } from '@/engine/expectedFinish';
import { WORK_RULES } from '@/types/workRule';
import { remainingMinutesOf, workRuleApplies } from '@/engine/work/workRuleApply';
import { assignmentWorkDeviation, workDeviationEffectKey } from '@/engine/work/assignmentWorkDeviation';
import { matchContoursToAssignments } from '@/engine/contour/contourEngine';
import { varianceSideOf } from '@/engine/variance';
import type { Baseline, BaselineTask } from '@/types/baseline';
import { RESOURCE_CURVES, isCostResource, resourceDrivesDuration, type ResourceAssignment, type ResourceCurve } from '@/types/resource';
import type { ActivityCodeType, CustomFieldDef, CustomFieldValue } from '@/types/structure';
import type { ConstraintType, MilestoneKind, Task, TaskStatus, TaskType } from '@/types/task';
import { OTHER_CATEGORY, customTaskTypeOptions, customTaskTypeValue, type CustomTaskType } from '@/types/taskType';
import type {
  CellValidationError,
  CellEditRoute,
  GridResult,
  GridWriteIntent,
  RecordedTaskAxis,
  TaskCellWarning,
  TaskAssignmentResourceKind,
  TaskAssignmentToken,
  TaskColumnCategory,
  TaskColumnContext,
  TaskColumnDescriptor,
  TaskColumnId,
  TaskColumnLabelSource,
} from '@/types/taskGrid';
import {
  activityCodeColumnId,
  baselineColumnId,
  customFieldColumnId,
  encodeTaskColumnIdSegment,
  taskColumnId,
  type BaselineTaskColumnField,
} from '@/engine/taskGrid/fieldIds';
import { taskRelations, type TaskRelationEntry } from '@/engine/taskGrid/relationIndex';
import {
  buildTaskRelationAnalysisItems,
  buildRelationCellItems,
  parseRelationCellText,
  relationCellClipboardText,
  relationDrivingText,
  relationFreeFloatText,
  relationCellText,
  relationWarningsText,
  type RelationCellItem,
} from '@/engine/taskGrid/relationCell';
import { isParsedRelationTokenArray } from '@/engine/taskGrid/relationPlan';
import { parseDuration as parseDurationMinutes, parseableHourSuffix, type DurationSuffixes } from '@/utils/durationFormat';
import {
  formatTaskDurationInput,
  parseTaskDurationInput,
  taskDurationInputContext,
  type ParsedTaskDuration,
  type DurationInputContext,
} from '@/utils/taskDurationInput';
import { taskCalendarDaySpan } from '@/utils/calendarDaySpan';
import { editableStart, finishIsActual, shownStart, shownFinish, startIsActual } from '@/utils/taskDates';
import {
  durationHoursPerDay, formatRemainingDurationText, formatTaskDurationText, formatWorkDaysText, type DurationTextFormat,
} from '@/utils/taskDuration';
import { isStrictIsoDateTime } from '@/utils/dateUtils';
import { isFiniteNumber } from '@/utils/guards';
import { ownValue } from '@/utils/collections';
import { isManuallyScheduled, MANUAL_SCHEDULING_REFUSAL_CODES, manualSchedulingRefusal } from '@/utils/manualScheduling';
import { formatReportNumber, localizeDecimalPoint } from '@/utils/reportNumber';
import { isSummaryTask } from '@/utils/taskHierarchy';

export const TASK_COLUMN_CATEGORY_ORDER: readonly TaskColumnCategory[] = [
  'task', 'planning', 'constraints', 'relations', 'resources',
  'progress', 'computed', 'baseline', 'custom', 'technical',
];

interface TaskColumnRegistryInput {
  projectId: string;
  activityCodeTypes: readonly ActivityCodeType[];
  customFieldDefs: readonly CustomFieldDef[];
  baselines: readonly Baseline[];
  customTaskTypes?: readonly CustomTaskType[];
}

type ValueKind = TaskColumnDescriptor['valueKind'];
type EditorKind = TaskColumnDescriptor['editorKind'];
type Reader = (task: Task, ctx: TaskColumnContext) => unknown;
type Formatter = (value: unknown, task: Task, ctx: TaskColumnContext) => string;
type Parser = NonNullable<TaskColumnDescriptor['parse']>;
type Validator = NonNullable<TaskColumnDescriptor['validate']>;
type Writer = NonNullable<TaskColumnDescriptor['planWrite']>;

interface ReadonlyColumnFields {
  id: string | TaskColumnId;
  category: TaskColumnCategory;
  valueKind: ValueKind;
  defaultWidth?: number;
  scheduleDerived?: boolean;
  read: Reader;
  format?: Formatter;
  copy?: (task: Task, ctx: TaskColumnContext) => string;
  available?: (ctx: TaskColumnContext) => boolean;
  tooltip?: (value: unknown, task: Task, ctx: TaskColumnContext) => string | null;
  warning?: TaskColumnDescriptor['warning'];
}

type ReadonlyColumnConfig = ReadonlyColumnFields & TaskColumnLabelSource;

interface EditableColumnFields extends Omit<ReadonlyColumnFields, 'copy'> {
  editorKind: Exclude<EditorKind, 'none'>;
  editorOptions?: readonly { value: string; labelKey?: string; label?: string }[];
  readOnly?: (task: Task, ctx: TaskColumnContext) => boolean;
  readOnlyReason?: (task: Task, ctx: TaskColumnContext) => string | undefined;
  route?: CellEditRoute;
  parse: Parser;
  validate: Validator;
  planWrite?: Writer;
  copy?: (task: Task, ctx: TaskColumnContext) => string;
  editText?: (task: Task, ctx: TaskColumnContext) => string;
}

type EditableColumnConfig = EditableColumnFields & TaskColumnLabelSource;

function labelSource(config: TaskColumnLabelSource): TaskColumnLabelSource {
  if (config.labelText === undefined) return { labelKey: config.labelKey };
  return config.labelKey === undefined
    ? { labelText: config.labelText }
    : { labelText: config.labelText, labelKey: config.labelKey };
}

export function taskColumnLabel(source: TaskColumnLabelSource, translate: (key: string) => string): string {
  if (source.labelText === undefined) return translate(source.labelKey);
  return source.labelKey === undefined
    ? source.labelText
    : `${source.labelText} — ${translate(source.labelKey)}`;
}

function success<T>(value: T): GridResult<T, readonly CellValidationError[]> {
  return { ok: true, value };
}

function failure(code: string, value?: unknown): GridResult<never, readonly CellValidationError[]> {
  return { ok: false, errors: [{ code, messageKey: `taskGrid.validation.${code}`, value }] };
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      if (source[key] !== undefined) result[key] = canonicalize(source[key]);
    }
    return result;
  }
  return value;
}

export function canonicalGridJson(value: unknown): string {
  return JSON.stringify(canonicalize(value)) ?? '';
}

function formatScalar(value: unknown): string {
  if (value === undefined || value === null || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'object') return canonicalGridJson(value);
  return String(value);
}

function recordedSourceText(value: unknown, ctx: TaskColumnContext): string {
  if (value === 'partly-unrecorded') return ctx.labelForText?.('recordedDates.markPartlyUnrecorded') ?? 'partly-unrecorded';
  return '—';
}

function copyScalar(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'object') return canonicalGridJson(value);
  return String(value);
}

function recordedAxisFormat(axis: RecordedTaskAxis, inner?: Formatter): Formatter {
  return (value, task, ctx) => ctx.recordedUnrecordedAxes?.(task).includes(axis)
    ? (ctx.labelForText?.('recordedDates.notRecorded') ?? '—')
    : inner ? inner(value, task, ctx) : formatScalar(value);
}

function recordedAxisRead<T>(
  axis: RecordedTaskAxis,
  read: (task: Task) => T,
): (task: Task, ctx: TaskColumnContext) => T | undefined {
  return (task, ctx) => ctx.recordedUnrecordedAxes?.(task).includes(axis) ? undefined : read(task);
}

function recordedAxisCopy<T>(
  axis: RecordedTaskAxis,
  read: (task: Task) => T,
): (task: Task, ctx: TaskColumnContext) => string {
  return (task, ctx) => ctx.recordedUnrecordedAxes?.(task).includes(axis) ? '' : copyScalar(read(task));
}

function readonlyColumn(config: ReadonlyColumnConfig): TaskColumnDescriptor {
  const id = typeof config.id === 'string' ? taskColumnId(config.id) : config.id;
  const format = config.format ?? ((value: unknown) => formatScalar(value));
  const copy = config.copy ?? ((task: Task, ctx: TaskColumnContext) => copyScalar(config.read(task, ctx)));
  return {
    id,
    ...labelSource(config),
    category: config.category,
    valueKind: config.valueKind,
    editorKind: 'none',
    defaultWidth: config.defaultWidth ?? 140,
    scheduleDerived: config.scheduleDerived,
    available: config.available ?? (() => true),
    readOnly: true,
    read: config.read,
    format,
    copy,
    tooltip: config.tooltip,
    ...(config.warning ? { warning: config.warning } : {}),
    autoFitText: (task, ctx) => format(config.read(task, ctx), task, ctx),
  };
}

export function readOnlyValidationCode(
  descriptor: Pick<TaskColumnDescriptor, 'readOnlyReason'>,
  task: Task,
  ctx: TaskColumnContext,
): string {
  return descriptor.readOnlyReason?.(task, ctx) ?? 'readOnly';
}

function editableColumn(config: EditableColumnConfig): TaskColumnDescriptor {
  const id = typeof config.id === 'string' ? taskColumnId(config.id) : config.id;
  const format = config.format ?? ((value: unknown) => formatScalar(value));
  const copy = config.copy ?? ((task: Task, ctx: TaskColumnContext) => copyScalar(config.read(task, ctx)));
  const rawPlanWrite: Writer = config.planWrite ?? ((value, task) => success<readonly GridWriteIntent[]>([{
    kind: 'cell-edit', taskId: task.id, columnId: id, route: config.route ?? 'task-field', value,
  }]));
  const planWrite: Writer = (value, task, ctx) => config.readOnly?.(task, ctx)
    ? failure(readOnlyValidationCode(config, task, ctx), value)
    : rawPlanWrite(value, task, ctx);
  return {
    id,
    ...labelSource(config),
    category: config.category,
    valueKind: config.valueKind,
    editorKind: config.editorKind,
    editorOptions: config.editorOptions,
    defaultWidth: config.defaultWidth ?? 140,
    scheduleDerived: config.scheduleDerived,
    available: config.available ?? (() => true),
    readOnly: config.readOnly ?? false,
    readOnlyReason: config.readOnlyReason,
    read: config.read,
    format,
    copy,
    editText: config.editText,
    tooltip: config.tooltip,
    ...(config.warning ? { warning: config.warning } : {}),
    parse: config.parse,
    validate: config.validate,
    planWrite,
    planWriteUnchecked: rawPlanWrite,
    autoFitText: (task, ctx) => format(config.read(task, ctx), task, ctx),
  };
}

const SUMMARY_PROGRESS_READ_ONLY = {
  readOnly: (task: Task) => task.childIds.length > 0,
  readOnlyReason: (task: Task) => (task.childIds.length > 0 ? 'summaryProgress' : undefined),
} as const;

const parseText: Parser = text => success(text);
const parseOptionalText: Parser = text => success(text.trim() === '' ? undefined : text);
const validateAny: Validator = value => success(value);

const parseNumber: Parser = text => {
  if (text.trim() === '') return success(undefined);
  const value = Number(text.trim().replace(',', '.'));
  return Number.isFinite(value) ? success(value) : failure('number', text);
};

function finiteNumber(options: { min?: number; max?: number; integer?: boolean; optional?: boolean } = {}): Validator {
  return value => {
    if (value === undefined && options.optional) return success(undefined);
    if (typeof value !== 'number' || !Number.isFinite(value)) return failure('number', value);
    if (options.integer && !Number.isInteger(value)) return failure('integer', value);
    if (options.min !== undefined && value < options.min) return failure('min', value);
    if (options.max !== undefined && value > options.max) return failure('max', value);
    return success(value);
  };
}

const parseBoolean: Parser = text => {
  const value = text.trim().toLocaleLowerCase();
  if (value === '') return success(undefined);
  if (['true', '1', 'ja', 'yes'].includes(value)) return success(true);
  if (['false', '0', 'nee', 'no'].includes(value)) return success(false);
  return failure('boolean', text);
};
const validateBoolean: Validator = value =>
  value === undefined || typeof value === 'boolean' ? success(value) : failure('boolean', value);

function enumParser(values: readonly string[], optional = false): Parser {
  return text => {
    const value = text.trim();
    if (optional && value === '') return success(undefined);
    const exact = values.find(option => option.toLocaleLowerCase() === value.toLocaleLowerCase());
    return exact ? success(exact) : failure('enum', text);
  };
}

function enumValidator(values: readonly string[], optional = false): Validator {
  return value => {
    if (optional && value === undefined) return success(undefined);
    return typeof value === 'string' && values.includes(value)
      ? success(value)
      : failure('enum', value);
  };
}

function isValidIso(value: string): boolean {
  return isStrictIsoDateTime(value, { maxFractionDigits: 3, offsetColonOptional: true });
}

const parseDate: Parser = text => {
  const value = text.trim();
  if (value === '') return success(undefined);
  return isValidIso(value) ? success(value) : failure('date', text);
};
const validateDate: Validator = value =>
  value === undefined || (typeof value === 'string' && isValidIso(value))
    ? success(value)
    : failure('date', value);

const parsePercentage: Parser = text => {
  const normalized = text.trim().replace(/%$/, '').trim().replace(',', '.');
  if (normalized === '') return failure('percentage', text);
  const value = Number(normalized);
  return Number.isFinite(value) ? success(value / 100) : failure('percentage', text);
};
const validatePercentage: Validator = value =>
  isFiniteNumber(value) && value >= 0 && value <= 1
    ? success(value)
    : failure('percentage', value);

function effectiveHoursPerDay(task: Task, ctx: TaskColumnContext): number {
  const supplied = ctx.effectiveHoursPerDay?.(task);
  if (isFiniteNumber(supplied) && supplied > 0) return supplied;
  const minutes = task.time.durationMinutes;
  if (minutes !== undefined && task.time.scheduleDuration > 0) {
    const derived = minutes / task.time.scheduleDuration / 60;
    if (Number.isFinite(derived) && derived > 0) return derived;
  }
  return 8;
}

const parseTaskDuration: Parser = (text, task, ctx) => {
  if (text.trim() === '') return success(undefined);
  const hoursPerDay = durationHoursPerDay(task, effectiveHoursPerDay(task, ctx));
  const minutes = parseDurationMinutes(text, hoursPerDay);
  return minutes === null ? failure('duration', text) : success(minutes);
};
const validateOptionalDuration = finiteNumber({ min: 0, optional: true });

function isParsedTaskDuration(value: unknown): value is ParsedTaskDuration {
  if (!value || typeof value !== 'object') return false;
  const parsed = value as Partial<ParsedTaskDuration>;
  if (parsed.unit === 'days') {
    return typeof parsed.scheduleDuration === 'number'
      && Number.isFinite(parsed.scheduleDuration)
      && parsed.scheduleDuration >= 0;
  }
  return parsed.unit === 'hours'
    && typeof parsed.durationMinutes === 'number'
    && Number.isSafeInteger(parsed.durationMinutes)
    && parsed.durationMinutes >= 0;
}

function durationInputContext(task: Task, ctx: TaskColumnContext): DurationInputContext {
  return taskDurationInputContext(task, {
    countsWorkdays: ctx.workdayDurationMeasure !== false,
    hoursPerDay: effectiveHoursPerDay(task, ctx),
    display: ctx.durationDisplay ?? 'auto',
  });
}

const parseScheduledTaskDuration: Parser = (text, task, ctx) => {
  const input = durationInputContext(task, ctx);
  const parsed = parseTaskDurationInput(text, task.time.durationUnit, input);
  if (parsed) return success(parsed);
  const legacyMinutes = parseDurationMinutes(text, input.hoursPerDay ?? effectiveHoursPerDay(task, ctx));
  return legacyMinutes === null ? failure('duration', text) : success(legacyMinutes);
};
const validateScheduledTaskDuration: Validator = value =>
  isParsedTaskDuration(value)
    || (isFiniteNumber(value) && value >= 0)
    ? success(value)
    : failure('duration', value);

function scheduledTaskDurationText(task: Task, ctx: TaskColumnContext): string {
  const hourSuffix = parseableHourSuffix(gridDurationFormat(ctx).suffixes.hour, 'h');
  if (task.time.durationUnit === 'hours') return `${formatTaskDurationInput(task)}${hourSuffix}`;
  const input = durationInputContext(task, ctx);
  if (!input.dayMeasure) {
    return `${formatTaskDurationInput(task, { shownUnit: 'hours', hoursPerDay: input.hoursPerDay })}${hourSuffix}`;
  }
  return `${formatTaskDurationInput(task)}d`;
}

export function matchesScheduledDurationDisplay(value: unknown, task: Task, ctx: TaskColumnContext): boolean {
  const parsed = parseScheduledTaskDuration(scheduledTaskDurationText(task, ctx), task, ctx);
  return parsed.ok && canonicalGridJson(parsed.value) === canonicalGridJson(value);
}

function scheduledTaskDurationEditText(task: Task, ctx: TaskColumnContext): string {
  const input = durationInputContext(task, ctx);
  return localizeDecimalPoint(formatTaskDurationInput(task, { shownUnit: input.shownUnit, hoursPerDay: input.hoursPerDay }), ctx.numberLocale);
}

type GridDurationFormat = DurationTextFormat & { suffixes: DurationSuffixes };

const gridDurationFormats = new WeakMap<TaskColumnContext, GridDurationFormat>();

function gridDurationFormat(ctx: TaskColumnContext): GridDurationFormat {
  const shared = gridDurationFormats.get(ctx);
  if (shared) return shared;
  const label = (key: string, fallback: string) => ctx.labelForText?.(key) ?? fallback;
  const format: GridDurationFormat = {
    display: ctx.durationDisplay,
    phaseUnit: ctx.phaseUnit,
    suffixes: {
      day: label('duration.suffixDay', 'd'),
      hour: label('duration.suffixHour', 'h'),
      minute: label('duration.suffixMinute', 'm'),
    },
    locale: ctx.numberLocale,
  };
  gridDurationFormats.set(ctx, format);
  return format;
}

function durationCellText(task: Task, ctx: TaskColumnContext): string {
  return formatTaskDurationText(task, effectiveHoursPerDay(task, ctx), gridDurationFormat(ctx));
}

function workDaysCellText(value: unknown, ctx: TaskColumnContext): string {
  return isFiniteNumber(value) ? formatWorkDaysText(value, gridDurationFormat(ctx)) : '—';
}

const TASK_TYPES: readonly TaskType[] = [
  'CONSTRUCTION', 'INSTALLATION', 'DEMOLITION', 'LOGISTIC', 'ATTENDANCE',
  'MOVE', 'RENOVATION', 'MAINTENANCE', 'USERDEFINED',
];
const TASK_STATUSES: readonly TaskStatus[] = ['NOT_STARTED', 'STARTED', 'COMPLETED'];
const MILESTONE_KINDS: readonly MilestoneKind[] = ['START', 'FINISH'];
const CONSTRAINT_TYPES: readonly ConstraintType[] = ['ASAP', 'ALAP', 'SNET', 'SNLT', 'FNET', 'FNLT', 'MSO', 'MFO'];
const RESOURCE_CURVE_LABEL_KEYS: Readonly<Record<ResourceCurve, string>> = {
  UNIFORM: 'resource.curve.uniform',
  FRONT_LOADED: 'resource.curve.frontLoaded',
  BACK_LOADED: 'resource.curve.backLoaded',
  BELL: 'resource.curve.bell',
  EARLY_PEAK: 'resource.curve.earlyPeak',
  LATE_PEAK: 'resource.curve.latePeak',
  DOUBLE_PEAK: 'resource.curve.doublePeak',
  TURTLE: 'resource.curve.turtle',
};

function enumOptions(prefix: string, values: readonly string[], optional = false) {
  return [
    ...(optional ? [{ value: '', labelKey: `${prefix}.none` }] : []),
    ...values.map(value => ({ value, labelKey: `${prefix}.${value}` })),
  ];
}

function compactArraySummary(value: unknown, labelKey: string, ctx: TaskColumnContext): string {
  const count = Array.isArray(value) ? value.length : 0;
  if (count === 0) return '—';
  const label = ctx.labelForText?.(labelKey) ?? labelKey;
  return `${label}: ${count}`;
}

function assignments(task: Task, ctx: TaskColumnContext): readonly ResourceAssignment[] {
  return ctx.assignmentsByTaskId.get(task.id) ?? [];
}

function assignmentLabel(assignment: ResourceAssignment, ctx: TaskColumnContext): string {
  return ctx.resourcesById.get(assignment.resourceId)?.name ?? assignment.resourceId;
}

function assignmentWindowText(
  task: Task,
  ctx: TaskColumnContext,
  field: 'workWindowStart' | 'workWindowFinish',
): string {
  const values = assignments(task, ctx).flatMap(assignment => assignment[field]
    ? [`${assignmentLabel(assignment, ctx)}: ${assignment[field]}`]
    : []);
  return values.length > 0 ? values.join('; ') : '—';
}

type AssignmentWorkField = 'plannedWorkMinutes' | 'actualWorkMinutes' | 'remainingWorkMinutes';

function assignmentWorkText(task: Task, ctx: TaskColumnContext, field: AssignmentWorkField): string {
  const values = assignments(task, ctx).flatMap(assignment => assignment[field] !== undefined
    ? [`${assignmentLabel(assignment, ctx)}: ${workHoursText(assignment[field], ctx.numberLocale)}`]
    : []);
  return values.length > 0 ? values.join('; ') : '—';
}

function assignmentPlannedUnitsText(task: Task, ctx: TaskColumnContext): string {
  const values = assignments(task, ctx).flatMap(assignment => assignment.plannedUnitsPerDay !== undefined
    ? [`${assignmentLabel(assignment, ctx)}: ${unitsText(assignment.plannedUnitsPerDay, ctx.numberLocale)}`]
    : []);
  return values.length > 0 ? values.join('; ') : '—';
}

function assignmentWorkColumn(id: string, labelKey: string, field: AssignmentWorkField): TaskColumnDescriptor {
  return readonlyColumn({
    id, labelKey, category: 'resources', valueKind: 'technical',
    read: (task, ctx) => assignments(task, ctx).map(item => ({ assignmentId: item.id, value: item[field] })),
    format: (_value, task, ctx) => assignmentWorkText(task, ctx, field),
    copy: (task, ctx) => canonicalGridJson(assignments(task, ctx).map(item => ({ assignmentId: item.id, [field]: item[field] }))),
  });
}

const STRUCTURED_CLIPBOARD_SEPARATOR = '\u2063';
const ASSIGNMENT_CLIPBOARD_MARKER = `${STRUCTURED_CLIPBOARD_SEPARATOR}ops-assignment:`;
const ACTIVITY_CODE_CLIPBOARD_MARKER = `${STRUCTURED_CLIPBOARD_SEPARATOR}ops-activity-code:`;

function structuredClipboardText(visible: string, marker: string, payload: unknown): string {
  return `${visible}${marker}${encodeTaskColumnIdSegment(canonicalGridJson(payload))}`;
}

function structuredClipboardPayload(
  text: string,
  marker: string,
): GridResult<unknown | undefined, readonly CellValidationError[]> {
  const markerIndex = text.lastIndexOf(marker);
  if (markerIndex < 0) return success(undefined);
  const encoded = text.slice(markerIndex + marker.length);
  try {
    const decoded = decodeURIComponent(encoded);
    if (encodeTaskColumnIdSegment(decoded) !== encoded) return failure('structuredClipboard', text);
    return success(JSON.parse(decoded));
  } catch {
    return failure('structuredClipboard', text);
  }
}

function assignmentTokens(task: Task, ctx: TaskColumnContext): TaskAssignmentToken[] {
  return assignments(task, ctx).map(assignment => assignmentToken(assignment, ctx));
}

function assignmentToken(assignment: ResourceAssignment, ctx: TaskColumnContext): TaskAssignmentToken {
  return {
    assignmentId: assignment.id,
    resourceId: assignment.resourceId,
    unitsPerDay: assignment.unitsPerDay,
    curve: assignment.curve,
    ...(assignment.costAmount !== undefined ? { costAmount: assignment.costAmount } : {}),
    ...resourceKindOf(assignment, ctx),
  };
}

function resourceKindOf(assignment: Pick<ResourceAssignment, 'resourceId'>, ctx: TaskColumnContext): { resourceKind?: TaskAssignmentResourceKind } {
  const resource = ctx.resourcesById.get(assignment.resourceId);
  return resource ? { resourceKind: isCostResource(resource) ? 'cost' : 'work' } : {};
}

function isCostAssignment(assignment: Pick<ResourceAssignment, 'resourceId'>, ctx: TaskColumnContext): boolean {
  return isCostResource(ctx.resourcesById.get(assignment.resourceId));
}

function workAssignments(task: Task, ctx: TaskColumnContext): ResourceAssignment[] {
  return assignments(task, ctx).filter(item => !isCostAssignment(item, ctx));
}

function resolveResourceId(reference: string, ctx: TaskColumnContext): GridResult<string, readonly CellValidationError[]> {
  if (ctx.resourcesById.has(reference)) return success(reference);
  const matches = [...ctx.resourcesById.values()].filter(resource => resource.name === reference);
  if (matches.length === 1) return success(matches[0].id);
  return matches.length > 1
    ? failure('assignmentAmbiguous', reference)
    : failure('assignmentResource', reference);
}

function resolveAssignment(
  reference: string,
  task: Task,
  ctx: TaskColumnContext,
): GridResult<ResourceAssignment, readonly CellValidationError[]> {
  const current = assignments(task, ctx);
  const byId = current.find(item => item.id === reference);
  if (byId) return success(byId);
  const byResourceId = current.filter(item => item.resourceId === reference);
  if (byResourceId.length === 1) return success(byResourceId[0]);
  const byName = current.filter(item => ctx.resourcesById.get(item.resourceId)?.name === reference);
  if (byName.length === 1) return success(byName[0]);
  return byResourceId.length > 1 || byName.length > 1
    ? failure('assignmentAmbiguous', reference)
    : failure('assignmentResource', reference);
}

function validateAssignmentTokens(
  value: unknown,
  task: Task,
  ctx: TaskColumnContext,
  code: string,
): GridResult<unknown, readonly CellValidationError[]> {
  if (!Array.isArray(value)) return failure(code, value);
  const currentById = new Map(assignments(task, ctx).map(item => [item.id, item] as const));
  const normalized: TaskAssignmentToken[] = [];
  let removedForeignIdentity = false;
  const resourceIds = new Set<string>();
  const assignmentIds = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') return failure(code, raw);
    const token = raw as Partial<TaskAssignmentToken>;
    if (typeof token.resourceId !== 'string' || !ctx.resourcesById.has(token.resourceId)) return failure(code, raw);
    if (typeof token.unitsPerDay !== 'number' || !Number.isFinite(token.unitsPerDay) || token.unitsPerDay <= 0) {
      return failure(code, raw);
    }
    if (token.curve !== undefined && !RESOURCE_CURVES.includes(token.curve)) return failure(code, raw);
    const isCost = isCostResource(ctx.resourcesById.get(token.resourceId));
    if (token.resourceKind !== undefined && token.resourceKind !== 'cost' && token.resourceKind !== 'work') {
      return failure(code, raw);
    }
    if (token.resourceKind !== undefined ? (token.resourceKind === 'cost') !== isCost
      : token.costAmount !== undefined && !isCost) {
      return failure('assignmentKindMismatch', token.resourceId);
    }
    if (isCost && (token.unitsPerDay !== 1 || (token.curve !== undefined && token.curve !== 'UNIFORM')
      || token.remainingWorkMinutes !== undefined)) {
      return failure('assignmentCostResource', raw);
    }
    if (task.isMilestone && !isCost) return failure('assignmentMilestoneWork', token.resourceId);
    if (resourceIds.has(token.resourceId)) return failure('assignmentDuplicateResource', token.resourceId);
    resourceIds.add(token.resourceId);
    let assignmentId = token.assignmentId;
    if (assignmentId !== undefined) {
      if (typeof assignmentId !== 'string' || assignmentIds.has(assignmentId)) {
        return failure('assignmentDuplicateId', assignmentId);
      }
      const current = currentById.get(assignmentId);
      if (current && current.resourceId !== token.resourceId) return failure('assignmentIdentity', raw);
      if (current) assignmentIds.add(assignmentId);
      else {
        assignmentId = undefined;
        removedForeignIdentity = true;
      }
    }
    normalized.push({
      ...(assignmentId ? { assignmentId } : {}),
      resourceId: token.resourceId,
      unitsPerDay: token.unitsPerDay,
      ...(token.curve ? { curve: token.curve } : {}),
      ...(typeof token.costAmount === 'number' ? { costAmount: token.costAmount } : {}),
      ...(token.resourceKind !== undefined ? { resourceKind: token.resourceKind } : {}),
      ...(token.remainingWorkMinutes !== undefined ? { remainingWorkMinutes: token.remainingWorkMinutes } : {}),
    });
  }
  return success(removedForeignIdentity ? normalized : value);
}

const parseAssignmentResources: Parser = (text, task, ctx) => {
  const structured = structuredClipboardPayload(text, ASSIGNMENT_CLIPBOARD_MARKER);
  if (!structured.ok || structured.value !== undefined) return structured;
  const trimmed = text.trim();
  if (trimmed === '') return success([]);
  const exactNameMatches = [...ctx.resourcesById.values()].filter(resource => resource.name === trimmed);
  const references = ctx.resourcesById.has(trimmed) || exactNameMatches.length > 0
    ? [trimmed]
    : parseTokens(text);
  const currentByResourceId = new Map(assignmentTokens(task, ctx).map(token => [token.resourceId, token] as const));
  const result: TaskAssignmentToken[] = [];
  const seen = new Set<string>();
  for (const reference of references) {
    const resolved = resolveResourceId(reference, ctx);
    if (!resolved.ok) return resolved;
    if (seen.has(resolved.value)) return failure('assignmentDuplicateResource', resolved.value);
    seen.add(resolved.value);
    result.push(currentByResourceId.get(resolved.value) ?? { resourceId: resolved.value, unitsPerDay: 1 });
  }
  return success(result);
};

function assignmentPairs(text: string): string[] {
  return text.split(/[;\n]/).map(value => value.trim()).filter(Boolean);
}

const parseAssignmentUnits: Parser = (text, task, ctx) => {
  const structured = structuredClipboardPayload(text, ASSIGNMENT_CLIPBOARD_MARKER);
  if (!structured.ok || structured.value !== undefined) return structured;
  const pairs = assignmentPairs(text);
  if (pairs.length === 0) return failure('assignmentUnits', text);
  const result = assignmentTokens(task, ctx);
  const tokenByAssignmentId = new Map(result.map(token => [token.assignmentId, token] as const));
  const seen = new Set<string>();
  for (const pair of pairs) {
    const separator = pair.lastIndexOf(':');
    if (separator <= 0) return failure('assignmentUnits', pair);
    const resolved = resolveAssignment(pair.slice(0, separator).trim(), task, ctx);
    const typed = pair.slice(separator + 1).trim();
    const unitsPerDay = Number(typed.replace(',', '.'));
    if (!resolved.ok) return resolved;
    if (isCostAssignment(resolved.value, ctx)) {
      if (typed === '—' || typed === '-') continue;
      return failure('assignmentCostResource', pair);
    }
    if (!Number.isFinite(unitsPerDay) || unitsPerDay <= 0) return failure('assignmentUnits', pair);
    if (seen.has(resolved.value.id)) return failure('assignmentDuplicateId', resolved.value.id);
    seen.add(resolved.value.id);
    if (typed === unitsText(resolved.value.unitsPerDay, ctx.numberLocale)) continue;
    tokenByAssignmentId.get(resolved.value.id)!.unitsPerDay = unitsPerDay;
  }
  return success(result);
};

function assignmentWorkTokens(task: Task, ctx: TaskColumnContext): TaskAssignmentToken[] {
  const hoursPerDay = ctx.effectiveHoursPerDay?.(task) ?? 8;
  const remaining = remainingMinutesOf(task, { hoursPerDay });
  return assignments(task, ctx).map(assignment => ({
    ...assignmentToken(assignment, ctx),
    ...(isCostAssignment(assignment, ctx)
      ? {}
      : { remainingWorkMinutes: assignment.remainingWorkMinutes ?? remaining * assignment.unitsPerDay }),
  }));
}

function actualDateWarning(field: 'actualStart' | 'actualFinish') {
  return (_value: unknown, task: Task, ctx: TaskColumnContext): TaskCellWarning | null => (
    actualAfterStatusDate(task, field, ctx.statusDate, ctx.effectiveCalendar?.(task))
      ? { kind: 'actual-after-status-date', text: ctx.labelForText?.('properties.progress.afterStatusDate') ?? '' }
      : null
  );
}

function expectedFinishWarning(_value: unknown, task: Task, ctx: TaskColumnContext): TaskCellWarning | null {
  if (ctx.usesExpectedFinish === false && expectedFinishOf(task)) {
    return { kind: 'expected-finish-passed', text: ctx.labelForText?.('properties.progress.expectedFinishOff') ?? '' };
  }
  return expectedFinishPassed(task, ctx.statusDate, ctx.effectiveCalendar?.(task))
    ? { kind: 'expected-finish-passed', text: ctx.labelForText?.('properties.progress.expectedFinishPassed') ?? '' }
    : null;
}

function remainingWorkWarning(task: Task, ctx: TaskColumnContext): TaskCellWarning | null {
  if (!workRuleApplies(task)) return null;
  const own = assignments(task, ctx);
  if (own.length === 0) return null;
  const hoursPerDay = effectiveHoursPerDay(task, ctx);
  const contourOf = matchContoursToAssignments(
    task.timephasedContours,
    own.filter(a => !isCostResource(ctx.resourcesById.get(a.resourceId))),
  );
  const hits: { name: string; stored: number; derived: number }[] = [];
  for (const assignment of own) {
    const resource = ctx.resourcesById.get(assignment.resourceId);
    if (!resourceDrivesDuration(resource) && resource !== undefined) continue;
    const deviation = assignmentWorkDeviation(
      task, assignment.unitsPerDay, assignment.remainingWorkMinutes, hoursPerDay, contourOf.has(assignment.id),
    );
    if (deviation) hits.push({ name: resource?.name ?? assignment.resourceId, ...deviation });
  }
  if (hits.length === 0) return null;
  const label = (key: string, values?: Readonly<Record<string, string | number>>) => ctx.labelForText?.(key, values) ?? '';
  const durationEffect = label(workDeviationEffectKey(task, ctx.defaultWorkRule));
  const text = own.length === 1
    ? label('properties.assignments.workDeviatesHint', { stored: hits[0].stored, derived: hits[0].derived, durationEffect })
    : label('properties.assignments.workDeviatesMany', {
      lines: hits.map(hit => label('properties.assignments.workDeviatesLine', hit)).join('\n'),
      durationEffect,
    });
  return { kind: 'remaining-work-deviates', text };
}

function assignmentById(task: Task, ctx: TaskColumnContext, token: TaskAssignmentToken): ResourceAssignment {
  return assignments(task, ctx).find(item => item.id === token.assignmentId)
    ?? { id: token.assignmentId ?? '', taskId: task.id, resourceId: token.resourceId, unitsPerDay: token.unitsPerDay };
}

function workHoursText(minutes: number | undefined, locale: string | undefined): string {
  if (minutes === undefined || !Number.isFinite(minutes)) return '—';
  return formatReportNumber(minutes / 60, locale);
}

function completionText(completion: number, locale: string | undefined): string {
  return `${formatReportNumber(Math.round(completion * 10000) / 100, locale)}%`;
}

function unitsText(unitsPerDay: number, locale: string | undefined): string {
  return formatReportNumber(unitsPerDay, locale);
}

type AssignmentWorkBeforePaste = {
  task: Task;
  context: TaskColumnContext;
  workByResource: ReadonlyMap<string, number | undefined>;
};

export function parseAssignmentWork(
  text: string, task: Task, ctx: TaskColumnContext, beforePaste?: AssignmentWorkBeforePaste,
): ReturnType<Parser> {
  const structured = structuredClipboardPayload(text, ASSIGNMENT_CLIPBOARD_MARKER);
  if (!structured.ok) return structured;
  if (structured.value !== undefined) return success(withoutUnchangedWork(structured.value, beforePaste));
  const pairs = assignmentPairs(text);
  if (pairs.length === 0) return failure('assignmentWork', text);
  const result = assignmentWorkTokens(task, ctx);
  const pasted: TaskAssignmentToken[] = [];
  const tokenByAssignmentId = new Map(result.map(token => [token.assignmentId, token] as const));
  const seen = new Set<string>();
  for (const pair of pairs) {
    const separator = pair.lastIndexOf(':');
    if (separator <= 0) return failure('assignmentWork', pair);
    const reference = pair.slice(0, separator).trim();
    const typed = pair.slice(separator + 1).trim();
    const hours = Number(typed.replace(',', '.'));
    const validHours = Number.isFinite(hours) && hours > 0;
    const priorResolution = beforePaste && resolveAssignment(reference, beforePaste.task, beforePaste.context);
    const prior = priorResolution?.ok ? priorResolution.value : undefined;
    if (prior) {
      const shown = beforePaste?.workByResource.get(prior.resourceId);
      if (shown !== undefined && Number.isFinite(hours) && hours >= 0
        && (typed === workHoursText(shown, ctx.numberLocale) || Math.round(hours * 60) === shown)) {
        if (seen.has(prior.id)) return failure('assignmentDuplicateId', prior.id);
        seen.add(prior.id);
        continue;
      }
      if (isCostAssignment(prior, ctx) && (typed === '—' || typed === '-')) continue;
    }
    const resolved = resolveAssignment(prior?.id ?? reference, task, ctx);
    if (!resolved.ok) return resolved;
    if (isCostAssignment(resolved.value, ctx)) {
      if (typed === '—' || typed === '-') continue;
      return failure('assignmentCostResource', pair);
    }
    if (!validHours) return failure('assignmentWork', pair);
    if (seen.has(resolved.value.id)) return failure('assignmentDuplicateId', resolved.value.id);
    seen.add(resolved.value.id);
    const token = tokenByAssignmentId.get(resolved.value.id)!;
    if (typed !== workHoursText(token.remainingWorkMinutes, ctx.numberLocale)) {
      token.remainingWorkMinutes = Math.round(hours * 60);
    }
    if (beforePaste) pasted.push(token);
  }
  return success(beforePaste ? pasted : result);
}

function withoutUnchangedWork(value: unknown, beforePaste: AssignmentWorkBeforePaste | undefined): unknown {
  if (!beforePaste || !Array.isArray(value)) return value;
  return value.map(raw => {
    if (!raw || typeof raw !== 'object') return raw;
    const token = raw as Partial<TaskAssignmentToken>;
    if (typeof token.resourceId !== 'string' || token.remainingWorkMinutes === undefined
      || token.remainingWorkMinutes !== beforePaste.workByResource.get(token.resourceId)) return raw;
    const { remainingWorkMinutes: _unchanged, ...rest } = token;
    return rest;
  });
}

function validateAssignmentWorkTokens(value: unknown, task: Task, ctx: TaskColumnContext): GridResult<unknown, readonly CellValidationError[]> {
  const base = validateAssignmentTokens(value, task, ctx, 'assignmentWork');
  if (!base.ok) return base;
  for (const raw of value as readonly Partial<TaskAssignmentToken>[]) {
    const w = raw.remainingWorkMinutes;
    if (w !== undefined && (typeof w !== 'number' || !Number.isFinite(w) || w <= 0)) return failure('assignmentWork', raw);
  }
  return base;
}

const parseAssignmentCurves: Parser = (text, task, ctx) => {
  const structured = structuredClipboardPayload(text, ASSIGNMENT_CLIPBOARD_MARKER);
  if (!structured.ok || structured.value !== undefined) return structured;
  const pairs = assignmentPairs(text);
  if (pairs.length === 0) return failure('assignmentCurve', text);
  const result = assignmentTokens(task, ctx);
  const tokenByAssignmentId = new Map(result.map(token => [token.assignmentId, token] as const));
  const seen = new Set<string>();
  for (const pair of pairs) {
    const separator = pair.lastIndexOf(':');
    if (separator <= 0) return failure('assignmentCurve', pair);
    const resolved = resolveAssignment(pair.slice(0, separator).trim(), task, ctx);
    const curve = pair.slice(separator + 1).trim().toUpperCase() as ResourceCurve;
    if (!resolved.ok) return resolved;
    if (isCostAssignment(resolved.value, ctx)) {
      if ((curve as string) === '—' || (curve as string) === '-') continue;
      return failure('assignmentCostResource', pair);
    }
    if (!RESOURCE_CURVES.includes(curve)) return failure('assignmentCurve', pair);
    if (seen.has(resolved.value.id)) return failure('assignmentDuplicateId', resolved.value.id);
    seen.add(resolved.value.id);
    tokenByAssignmentId.get(resolved.value.id)!.curve = curve === 'UNIFORM' ? undefined : curve;
  }
  return success(result);
};

function parseTokens(text: string): string[] {
  return text.split(/[,;\n]/).map(value => value.trim()).filter(Boolean);
}

function fixedTaskColumns(input: TaskColumnRegistryInput): TaskColumnDescriptor[] {
  const customTaskTypes = input.customTaskTypes ?? [];
  const categoryOptions = [...enumOptions('taskType', TASK_TYPES), ...customTaskTypeOptions(customTaskTypes)];
  const categoryValues = [...categoryOptions.map(option => option.value), OTHER_CATEGORY];
  const parseBuiltin = enumParser(TASK_TYPES);
  const customTaskTypeIds = customTaskTypes.map(type => type.id);
  const categoryValue = (task: Task) => task.taskType === 'USERDEFINED' && task.customTaskTypeId && customTaskTypeIds.includes(task.customTaskTypeId)
    ? customTaskTypeValue(task.customTaskTypeId) : task.taskType;
  const validateCustomId = enumValidator(customTaskTypeIds, true);
  const columns: TaskColumnDescriptor[] = [
    readonlyColumn({ id: 'task.id', labelKey: 'taskGrid.columns.taskId', category: 'technical', valueKind: 'text', read: task => task.id }),
    editableColumn({ id: 'task.name', labelKey: 'taskGrid.columns.name', category: 'task', valueKind: 'text', editorKind: 'text', defaultWidth: 220, read: task => task.name, parse: parseText, validate: value => typeof value === 'string' && value.trim() ? success(value) : failure('required', value) }),
    editableColumn({ id: 'task.description', labelKey: 'taskGrid.columns.description', category: 'task', valueKind: 'text', editorKind: 'text', defaultWidth: 280, read: task => task.description, parse: parseText, validate: value => typeof value === 'string' ? success(value) : failure('text', value) }),
    editableColumn({ id: 'task.wbsCode', labelKey: 'taskGrid.columns.wbs', category: 'task', valueKind: 'text', editorKind: 'text', read: task => task.wbsCode, readOnly: (_task, ctx) => ctx.wbsAutoNumber === true, parse: parseText, validate: value => typeof value === 'string' && value.trim() ? success(value) : failure('required', value) }),
    editableColumn({
      id: 'task.taskType', labelKey: 'taskGrid.columns.taskType', category: 'task',
      valueKind: 'enum', editorKind: 'enum', editorOptions: categoryOptions,
      read: categoryValue, editText: categoryValue,
      copy: task => {
        const value = categoryValue(task);
        return value === 'USERDEFINED' ? OTHER_CATEGORY : value;
      },
      parse: (text, task, ctx) => categoryValues.includes(text.trim())
        ? success(text.trim()) : parseBuiltin(text, task, ctx),
      validate: enumValidator(categoryValues),
    }),
    editableColumn({
      id: 'task.customTaskTypeId', labelKey: 'taskGrid.columns.customTaskType', category: 'task',
      valueKind: 'enum', editorKind: 'enum',
      editorOptions: [
        { value: '', label: '—' },
        ...customTaskTypes.map(type => ({ value: type.id, label: type.name })),
      ],
      read: task => task.customTaskTypeId,
      parse: (text, task, ctx) => validateCustomId(text.trim() || undefined, task, ctx),
      validate: validateCustomId,
    }),
    editableColumn({ id: 'task.status', labelKey: 'taskGrid.columns.status', category: 'progress', valueKind: 'enum', editorKind: 'enum', editorOptions: enumOptions('taskStatus', TASK_STATUSES), route: 'task-progress', ...SUMMARY_PROGRESS_READ_ONLY, read: task => task.status, parse: enumParser(TASK_STATUSES), validate: enumValidator(TASK_STATUSES) }),
    editableColumn({ id: 'task.isMilestone', labelKey: 'taskGrid.columns.milestone', category: 'planning', valueKind: 'boolean', editorKind: 'boolean', route: 'task-milestone', read: task => task.isMilestone, parse: parseBoolean, validate: validateBoolean }),
    editableColumn({ id: 'task.milestoneKind', labelKey: 'taskGrid.columns.milestoneKind', category: 'planning', valueKind: 'enum', editorKind: 'enum', editorOptions: enumOptions('milestoneKind', MILESTONE_KINDS, true), route: 'task-milestone', read: task => task.milestoneKind, readOnly: task => !task.isMilestone, parse: enumParser(MILESTONE_KINDS, true), validate: enumValidator(MILESTONE_KINDS, true) }),
    editableColumn({ id: 'task.mandatory', labelKey: 'taskGrid.columns.mandatoryMilestone', category: 'planning', valueKind: 'boolean', editorKind: 'boolean', route: 'task-milestone', read: task => task.mandatory, readOnly: task => !task.isMilestone, parse: parseBoolean, validate: validateBoolean }),
    editableColumn({ id: 'task.priority', labelKey: 'taskGrid.columns.priority', category: 'planning', valueKind: 'number', editorKind: 'number', read: task => task.priority, parse: parseNumber, validate: finiteNumber({ min: 0, max: 1000, integer: true }) }),
    readonlyColumn({ id: 'task.levelingDelay', labelKey: 'taskGrid.columns.levelingDelay', category: 'computed', valueKind: 'duration', read: task => task.levelingDelay }),
    readonlyColumn({ id: 'task.levelingDelayMinutes', labelKey: 'taskGrid.columns.levelingDelayMinutes', category: 'technical', valueKind: 'number', read: task => task.levelingDelayMinutes }),
    readonlyColumn({ id: 'task.levelingDelayElapsed', labelKey: 'taskGrid.columns.levelingDelayElapsed', category: 'technical', valueKind: 'boolean', read: task => task.levelingDelayElapsed }),
    readonlyColumn({
      id: 'task.splitGaps', labelKey: 'taskGrid.columns.splitGaps', category: 'planning', valueKind: 'technical',
      read: task => task.splitGaps,
      format: (value, _task, ctx) => compactArraySummary(value, 'taskGrid.columns.splitGaps', ctx),
      copy: task => canonicalGridJson(task.splitGaps ?? []),
    }),
    readonlyColumn({ id: 'task.timephasedFinishFloor', labelKey: 'taskGrid.columns.timephasedFinishFloor', category: 'technical', valueKind: 'datetime', read: task => task.timephasedFinishFloor }),
    readonlyColumn({ id: 'task.timephasedStartAnchor', labelKey: 'taskGrid.columns.timephasedStartAnchor', category: 'technical', valueKind: 'datetime', read: task => task.timephasedStartAnchor }),
    readonlyColumn({
      id: 'task.timephasedDurationWalks', labelKey: 'taskGrid.columns.timephasedDurationWalks', category: 'technical', valueKind: 'technical',
      read: task => task.timephasedDurationWalks,
      format: (value, _task, ctx) => compactArraySummary(value, 'taskGrid.columns.timephasedDurationWalks', ctx),
      copy: task => canonicalGridJson(task.timephasedDurationWalks ?? []),
    }),
    readonlyColumn({
      id: 'task.timephasedContours', labelKey: 'taskGrid.columns.timephasedContours', category: 'technical', valueKind: 'technical',
      read: task => task.timephasedContours,
      format: (value, _task, ctx) => compactArraySummary(value, 'taskGrid.columns.timephasedContours', ctx),
      copy: task => canonicalGridJson(task.timephasedContours ?? []),
    }),
    editableColumn({ id: 'task.manuallyScheduled', labelKey: 'taskGrid.columns.manuallyScheduled', category: 'planning', valueKind: 'boolean', editorKind: 'boolean', route: 'task-schedule', read: task => isManuallyScheduled(task), readOnly: task => manualSchedulingRefusal(task, true) !== null, readOnlyReason: task => manualSchedulingRefusalCode(task), parse: parseBoolean, validate: validateBoolean }),
    readonlyColumn({ id: 'task.mspTaskType', labelKey: 'taskGrid.columns.mspTaskType', category: 'technical', valueKind: 'enum', read: task => task.mspTaskType }),
    readonlyColumn({ id: 'task.effortDriven', labelKey: 'taskGrid.columns.effortDriven', category: 'technical', valueKind: 'boolean', read: task => task.effortDriven }),
    editableColumn({ id: 'task.workRule', labelKey: 'taskGrid.columns.workRule', category: 'planning', valueKind: 'enum', editorKind: 'enum', editorOptions: enumOptions('workRule', WORK_RULES, true), route: 'task-field', available: ctx => ctx.taskTypesUnlocked === true, read: task => (task.isMilestone || isSummaryTask(task) || task.isHammock === true ? undefined : task.workRule), readOnly: task => task.isMilestone || isSummaryTask(task) || task.isHammock === true, parse: enumParser(WORK_RULES, true), validate: enumValidator(WORK_RULES, true) }),
    readonlyColumn({
      id: 'task.p6Provenance', labelKey: 'taskGrid.columns.p6Provenance', category: 'technical', valueKind: 'technical',
      read: task => p6ProvenanceOf(task),
      format: value => {
        const entries = value && typeof value === 'object' ? Object.entries(value as Record<string, unknown>) : [];
        return entries.length ? entries.map(([key, item]) => `${key}: ${String(item)}`).join(', ') : '—';
      },
      copy: task => canonicalGridJson(p6ProvenanceOf(task)),
    }),
    readonlyColumn({ id: 'task.isSummary', labelKey: 'taskGrid.columns.explicitSummary', category: 'technical', valueKind: 'boolean', read: task => task.isSummary }),
    readonlyColumn({ id: 'task.parentId', labelKey: 'taskGrid.columns.parentId', category: 'technical', valueKind: 'text', read: task => task.parentId }),
    readonlyColumn({ id: 'task.childIds', labelKey: 'taskGrid.columns.childIds', category: 'technical', valueKind: 'technical', read: task => task.childIds, format: value => Array.isArray(value) && value.length ? value.join(', ') : '—', copy: task => canonicalGridJson(task.childIds) }),
    readonlyColumn({ id: 'task.resourceIds', labelKey: 'taskGrid.columns.resourceIds', category: 'technical', valueKind: 'technical', read: task => task.resourceIds, format: value => Array.isArray(value) && value.length ? value.join(', ') : '—', copy: task => canonicalGridJson(task.resourceIds) }),
    readonlyColumn({ id: 'task.activityCodes.technical', labelKey: 'taskGrid.columns.activityCodeData', category: 'technical', valueKind: 'technical', read: task => task.activityCodes, format: (value, _task, ctx) => value && typeof value === 'object' && Object.keys(value).length ? ctx.labelForText?.('taskGrid.summary.activityCodeAssignments', { count: Object.keys(value).length }) ?? String(Object.keys(value).length) : '—', copy: task => canonicalGridJson(task.activityCodes ?? {}) }),
    readonlyColumn({ id: 'task.customFields.technical', labelKey: 'taskGrid.columns.customFieldData', category: 'technical', valueKind: 'technical', read: task => task.customFields, format: (value, _task, ctx) => value && typeof value === 'object' && Object.keys(value).length ? ctx.labelForText?.('taskGrid.summary.customFields', { count: Object.keys(value).length }) ?? String(Object.keys(value).length) : '—', copy: task => canonicalGridJson(task.customFields ?? {}) }),
    editableColumn({ id: 'task.color', labelKey: 'taskGrid.columns.color', category: 'task', valueKind: 'text', editorKind: 'color', read: task => task.color, parse: parseOptionalText, validate: value => value === undefined || typeof value === 'string' ? success(value) : failure('color', value) }),
    editableColumn({ id: 'task.constraint.type', labelKey: 'taskGrid.columns.constraintType', category: 'constraints', valueKind: 'enum', editorKind: 'enum', editorOptions: enumOptions('constraintType', CONSTRAINT_TYPES), route: 'task-constraint', read: task => task.constraint?.type ?? 'ASAP', parse: enumParser(CONSTRAINT_TYPES), validate: enumValidator(CONSTRAINT_TYPES) }),
    editableColumn({ id: 'task.constraint.date', labelKey: 'taskGrid.columns.constraintDate', category: 'constraints', valueKind: 'datetime', editorKind: 'datetime', route: 'task-constraint', read: task => task.constraint?.date, parse: parseDate, validate: validateDate }),
    editableColumn({ id: 'task.constraint.hard', labelKey: 'taskGrid.columns.constraintHard', category: 'constraints', valueKind: 'boolean', editorKind: 'boolean', route: 'task-constraint', read: task => task.constraint?.hard, readOnly: task => task.constraint?.type !== 'MSO' && task.constraint?.type !== 'MFO', parse: parseBoolean, validate: validateBoolean }),
    editableColumn({ id: 'task.constraint2.type', labelKey: 'taskGrid.columns.constraint2Type', category: 'constraints', valueKind: 'enum', editorKind: 'enum', editorOptions: enumOptions('constraintType', CONSTRAINT_TYPES, true), route: 'task-constraint', read: task => task.constraint2?.type, parse: enumParser(CONSTRAINT_TYPES, true), validate: enumValidator(CONSTRAINT_TYPES, true) }),
    editableColumn({ id: 'task.constraint2.date', labelKey: 'taskGrid.columns.constraint2Date', category: 'constraints', valueKind: 'datetime', editorKind: 'datetime', route: 'task-constraint', read: task => task.constraint2?.date, parse: parseDate, validate: validateDate }),
    editableColumn({ id: 'task.isHammock', labelKey: 'taskGrid.columns.hammock', category: 'planning', valueKind: 'boolean', editorKind: 'boolean', route: 'task-hammock', read: task => task.isHammock, readOnly: task => task.isMilestone || task.childIds.length > 0, parse: parseBoolean, validate: validateBoolean }),
    editableColumn({ id: 'task.deadline', labelKey: 'taskGrid.columns.deadline', category: 'constraints', valueKind: 'datetime', editorKind: 'datetime', route: 'task-constraint', read: task => task.deadline, parse: parseDate, validate: validateDate }),
    editableColumn({ id: 'task.calendarId', labelKey: 'taskGrid.columns.calendar', category: 'planning', valueKind: 'enum', editorKind: 'enum', route: 'task-schedule', read: task => task.calendarId ?? '', parse: parseOptionalText, validate: validateAny }),
    editableColumn({
      id: 'task.notes', labelKey: 'taskGrid.columns.notes', category: 'task', valueKind: 'text', defaultWidth: 240,
      editorKind: 'text',
      read: task => task.notes,
      readOnly: task => (task.notes?.length ?? 0) > 1,
      format: value => Array.isArray(value) && value.length
        ? value.map(note => `${(note as { done: boolean }).done ? '✓' : '○'} ${(note as { text: string }).text}`).join('; ')
        : '—',
      copy: task => (task.notes ?? []).map(note => `${note.done ? '✓' : '○'} ${note.text}`).join('; '),
      editText: task => task.notes?.[0]?.text ?? '',
      parse: text => success(text.replace(/^[✓○]\s*/, '')),
      validate: value => typeof value === 'string' ? success(value) : failure('text', value),
    }),
    readonlyColumn({
      id: 'task.notes.technical', labelKey: 'taskGrid.columns.noteData', category: 'technical', valueKind: 'technical',
      read: task => task.notes,
      format: (value, _task, ctx) => compactArraySummary(value, 'taskGrid.columns.notes', ctx),
      copy: task => canonicalGridJson(task.notes ?? []),
    }),
  ];

  columns.push(...fixedTimeColumns(), ...fixedRelationColumns(), ...fixedAssignmentColumns());
  return columns;
}

function manualSchedulingRefusalCode(task: Task): string | undefined {
  const refusal = manualSchedulingRefusal(task, true);
  return refusal ? MANUAL_SCHEDULING_REFUSAL_CODES[refusal] : undefined;
}

function derivedDatesTask(task: Task): boolean {
  return !isManuallyScheduled(task) && (task.childIds.length > 0 || task.isHammock === true);
}

function fixedTimeColumns(): TaskColumnDescriptor[] {
  return [
    editableColumn({ id: 'task.time.durationType', labelKey: 'taskGrid.columns.durationType', category: 'planning', valueKind: 'enum', editorKind: 'enum', editorOptions: enumOptions('durationType', ['WORKTIME', 'ELAPSEDTIME']), route: 'task-schedule', read: task => task.time.durationType, parse: enumParser(['WORKTIME', 'ELAPSEDTIME']), validate: enumValidator(['WORKTIME', 'ELAPSEDTIME']) }),
    editableColumn({ id: 'task.time.durationUnit', labelKey: 'duration.unit', category: 'planning', valueKind: 'enum', editorKind: 'enum', editorOptions: [{ value: 'days', labelKey: 'duration.days' }, { value: 'hours', labelKey: 'duration.hours' }], route: 'task-schedule', read: task => task.time.durationUnit, readOnly: task => task.isHammock === true || task.childIds.length > 0 || task.isMilestone, parse: enumParser(['days', 'hours']), validate: enumValidator(['days', 'hours']) }),
    editableColumn({ id: 'task.time.scheduleDuration', labelKey: 'taskGrid.columns.duration', category: 'planning', valueKind: 'duration', editorKind: 'duration', route: 'task-schedule', read: task => task.time.durationUnit === 'hours' ? task.time.durationMinutes : task.time.scheduleDuration, readOnly: task => task.isHammock === true || task.childIds.length > 0 || (task.isMilestone && task.time.scheduleDuration === 0), format: (_value, task, ctx) => durationCellText(task, ctx), copy: (task, ctx) => scheduledTaskDurationText(task, ctx), editText: scheduledTaskDurationEditText, parse: parseScheduledTaskDuration, validate: validateScheduledTaskDuration }),
    readonlyColumn({ id: 'task.time.durationMinutes', labelKey: 'taskGrid.columns.durationMinutes', category: 'technical', valueKind: 'number', read: task => task.time.durationMinutes }),
    editableColumn({ id: 'task.time.start', labelKey: 'taskGrid.columns.start', category: 'planning', valueKind: 'datetime', editorKind: 'datetime', route: 'task-schedule', scheduleDerived: true, read: task => editableStart(task), readOnly: task => derivedDatesTask(task) || startIsActual(task), readOnlyReason: task => !derivedDatesTask(task) && startIsActual(task) ? 'startIsActual' : undefined, parse: parseDate, validate: validateDate }),
    editableColumn({ id: 'task.time.finish', labelKey: 'taskGrid.columns.finish', category: 'planning', valueKind: 'datetime', editorKind: 'datetime', route: 'task-schedule', scheduleDerived: true, read: task => shownFinish(task), readOnly: task => derivedDatesTask(task) || finishIsActual(task), readOnlyReason: task => !derivedDatesTask(task) && finishIsActual(task) ? 'finishIsActual' : undefined, parse: parseDate, validate: validateDate }),
    editableColumn({ id: 'task.time.scheduleStart', labelKey: 'taskGrid.columns.scheduleStart', category: 'planning', valueKind: 'datetime', editorKind: 'datetime', route: 'task-schedule', read: task => task.time.scheduleStart, parse: parseDate, validate: validateDate }),
    editableColumn({ id: 'task.time.scheduleFinish', labelKey: 'taskGrid.columns.scheduleFinish', category: 'planning', valueKind: 'datetime', editorKind: 'datetime', route: 'task-schedule', read: task => task.time.scheduleFinish, readOnly: task => !isManuallyScheduled(task), readOnlyReason: task => !isManuallyScheduled(task) ? 'scheduleFinishNotManual' : undefined, parse: parseDate, validate: validateDate }),
    readonlyColumn({ id: 'task.time.resume', labelKey: 'taskGrid.columns.resume', category: 'progress', valueKind: 'datetime', read: task => task.time.resume }),
    readonlyColumn({ id: 'task.time.stop', labelKey: 'taskGrid.columns.stop', category: 'progress', valueKind: 'datetime', read: task => task.time.stop }),
    readonlyColumn({ id: 'task.time.earlyStart', labelKey: 'taskGrid.columns.earlyStart', category: 'computed', valueKind: 'datetime', read: task => task.time.earlyStart }),
    readonlyColumn({ id: 'task.time.earlyFinish', labelKey: 'taskGrid.columns.earlyFinish', category: 'computed', valueKind: 'datetime', read: task => task.time.earlyFinish }),
    readonlyColumn({ id: 'task.time.lateStart', labelKey: 'taskGrid.columns.lateStart', category: 'computed', valueKind: 'datetime', read: recordedAxisRead('ls', task => task.time.lateStart), format: recordedAxisFormat('ls'), copy: recordedAxisCopy('ls', task => task.time.lateStart) }),
    readonlyColumn({ id: 'task.time.lateFinish', labelKey: 'taskGrid.columns.lateFinish', category: 'computed', valueKind: 'datetime', read: recordedAxisRead('lf', task => task.time.lateFinish), format: recordedAxisFormat('lf'), copy: recordedAxisCopy('lf', task => task.time.lateFinish) }),
    readonlyColumn({ id: 'task.time.freeFloat', labelKey: 'taskGrid.columns.freeFloat', category: 'computed', valueKind: 'duration', read: recordedAxisRead('ff', task => task.time.freeFloat), format: recordedAxisFormat('ff', (value, _task, ctx) => workDaysCellText(value, ctx)), copy: recordedAxisCopy('ff', task => task.time.freeFloat) }),
    readonlyColumn({ id: 'task.time.totalFloat', labelKey: 'taskGrid.columns.totalFloat', category: 'computed', valueKind: 'duration', read: recordedAxisRead('tf', task => task.time.totalFloat), format: recordedAxisFormat('tf', (value, _task, ctx) => workDaysCellText(value, ctx)), copy: recordedAxisCopy('tf', task => task.time.totalFloat) }),
    readonlyColumn({ id: 'task.time.isCritical', labelKey: 'taskGrid.columns.critical', category: 'computed', valueKind: 'boolean', read: task => task.time.isCritical }),
    readonlyColumn({ id: 'task.time.interferingFloat', labelKey: 'taskGrid.columns.interferingFloat', category: 'computed', valueKind: 'duration', read: task => task.time.interferingFloat, format: (value, _task, ctx) => workDaysCellText(value, ctx) }),
    readonlyColumn({ id: 'task.time.isNearCritical', labelKey: 'taskGrid.columns.nearCritical', category: 'computed', valueKind: 'boolean', read: task => task.time.isNearCritical }),
    readonlyColumn({ id: 'task.time.floatPath', labelKey: 'taskGrid.columns.floatPath', category: 'computed', valueKind: 'number', read: task => task.time.floatPath }),
    readonlyColumn({ id: 'task.time.calendarDays', labelKey: 'taskGrid.columns.calendarDays', category: 'computed', valueKind: 'number', defaultWidth: 90, read: (task, ctx) => taskCalendarDaySpan(task, ctx.effectiveCalendar?.(task)) }),
    readonlyColumn({
      id: 'recorded.source', labelKey: 'taskGrid.columns.recordedSource', category: 'computed', valueKind: 'text',
      available: ctx => ctx.recordedMark !== undefined,
      read: (task, ctx) => ctx.recordedMark?.(task),
      format: (value, _task, ctx) => recordedSourceText(value, ctx),
      copy: (task, ctx) => {
        const value = ctx.recordedMark?.(task);
        return value === undefined ? '' : recordedSourceText(value, ctx);
      },
    }),
    editableColumn({ id: 'task.time.actualStart', labelKey: 'taskGrid.columns.actualStart', category: 'progress', valueKind: 'datetime', editorKind: 'datetime', route: 'task-progress', ...SUMMARY_PROGRESS_READ_ONLY, read: task => task.time.actualStart, warning: actualDateWarning('actualStart'), parse: parseDate, validate: validateDate }),
    editableColumn({ id: 'task.time.actualFinish', labelKey: 'taskGrid.columns.actualFinish', category: 'progress', valueKind: 'datetime', editorKind: 'datetime', route: 'task-progress', ...SUMMARY_PROGRESS_READ_ONLY, read: task => task.time.actualFinish, warning: actualDateWarning('actualFinish'), parse: parseDate, validate: validateDate }),
    editableColumn({ id: 'task.expectedFinish', labelKey: 'taskGrid.columns.expectedFinish', category: 'progress', valueKind: 'datetime', editorKind: 'datetime', route: 'task-constraint', readOnly: task => !expectedFinishOf(task) && !expectedFinishCounts(task), read: expectedFinishOf, warning: expectedFinishWarning, parse: parseDate, validate: validateDate }),
    editableColumn({ id: 'task.time.actualDuration', labelKey: 'taskGrid.columns.actualDuration', category: 'progress', valueKind: 'duration', editorKind: 'duration', route: 'task-progress', ...SUMMARY_PROGRESS_READ_ONLY, read: task => task.time.actualDuration, parse: parseTaskDuration, validate: validateOptionalDuration }),
    editableColumn({ id: 'task.time.remainingTime', labelKey: 'taskGrid.columns.remainingTime', category: 'progress', valueKind: 'duration', editorKind: 'duration', route: 'task-progress', ...SUMMARY_PROGRESS_READ_ONLY, read: task => task.time.remainingTime, format: (_value, task, ctx) => formatRemainingDurationText(task, effectiveHoursPerDay(task, ctx), gridDurationFormat(ctx)), parse: parseTaskDuration, validate: validateOptionalDuration }),
    readonlyColumn({ id: 'task.time.remainingMinutes', labelKey: 'taskGrid.columns.remainingMinutes', category: 'technical', valueKind: 'number', read: task => task.time.remainingMinutes }),
    editableColumn({ id: 'task.time.completion', labelKey: 'taskGrid.columns.completion', category: 'progress', valueKind: 'number', editorKind: 'percentage', route: 'task-progress', ...SUMMARY_PROGRESS_READ_ONLY, read: task => task.time.completion, format: (value, _task, ctx) => typeof value === 'number' ? completionText(value, ctx.numberLocale) : '—', copy: (task, ctx) => completionText(task.time.completion, ctx.numberLocale), parse: parsePercentage, validate: validatePercentage }),
  ];
}

function fixedRelationColumns(): TaskColumnDescriptor[] {
  const cellItems = (
    task: Task,
    direction: 'predecessor' | 'successor',
    entries: readonly TaskRelationEntry[],
    ctx: TaskColumnContext,
  ) => buildRelationCellItems({ ownerTaskId: task.id, direction, entries, context: ctx });
  const relationColumn = (direction: 'predecessor' | 'successor'): TaskColumnDescriptor => editableColumn({
    id: `relation.${direction}s`,
    labelKey: `taskGrid.columns.${direction}s`,
    category: 'relations',
    valueKind: 'tokens',
    editorKind: 'relations',
    defaultWidth: 240,
    read: (task, ctx) => taskRelations(ctx.relationIndex, task.id, direction),
    format: (value, task, ctx) => Array.isArray(value) && value.length
      ? relationCellText(cellItems(task, direction, value as TaskRelationEntry[], ctx))
      : '—',
    copy: (task, ctx) => relationCellClipboardText(cellItems(
      task, direction, taskRelations(ctx.relationIndex, task.id, direction), ctx,
    )),
    editText: (task, ctx) => relationCellText(cellItems(
      task, direction, taskRelations(ctx.relationIndex, task.id, direction), ctx,
    )),
    parse: (text, task) => parseRelationCellText({ text, ownerTaskId: task.id, direction }),
    validate: value => isParsedRelationTokenArray(value) ? success(value) : failure('relations', value),
    planWrite: (value, task) => success([{ kind: 'relation-set', taskId: task.id, direction, value }]),
  });
  const analysisItems = (task: Task, ctx: TaskColumnContext) => buildTaskRelationAnalysisItems(task, ctx);
  return [
    relationColumn('predecessor'),
    relationColumn('successor'),
    readonlyColumn({
      id: 'relation.driving', labelKey: 'relations.driving', category: 'relations', valueKind: 'text',
      defaultWidth: 180, scheduleDerived: true,
      read: analysisItems,
      format: (value, _task, ctx) => relationDrivingText(value as readonly RelationCellItem[], ctx),
      copy: (task, ctx) => relationDrivingText(analysisItems(task, ctx), ctx),
      tooltip: (_value, _task, ctx) => ctx.relationIndex.drivingKnown
        ? null : ctx.labelForText?.('properties.drivingUnknown') ?? null,
    }),
    readonlyColumn({
      id: 'relation.freeFloat', labelKey: 'relations.freeFloat', category: 'relations', valueKind: 'text',
      defaultWidth: 220, scheduleDerived: true,
      read: analysisItems,
      format: (value, _task, ctx) => relationFreeFloatText(value as readonly RelationCellItem[], ctx.textDirection),
    }),
    readonlyColumn({
      id: 'relation.warnings', labelKey: 'relations.warnings', category: 'relations', valueKind: 'text',
      defaultWidth: 280, scheduleDerived: true,
      read: analysisItems,
      format: (value, _task, ctx) => relationWarningsText(
        value as readonly RelationCellItem[],
        key => ctx.labelForText?.(key) ?? key,
        ctx.textDirection,
      ),
    }),
    readonlyColumn({
      id: 'relation.internalTechnical', labelKey: 'taskGrid.columns.internalRelationData', category: 'technical', valueKind: 'technical',
      read: (task, ctx) => ctx.relationIndex.internalByTaskId.get(task.id) ?? [],
      format: (value, _task, ctx) => Array.isArray(value) && value.length
        ? ctx.labelForText?.('taskGrid.summary.internalRelations', { count: value.length }) ?? String(value.length)
        : '—',
      copy: (task, ctx) => canonicalGridJson(ctx.relationIndex.internalByTaskId.get(task.id) ?? []),
    }),
    readonlyColumn({
      id: 'relation.externalTechnical', labelKey: 'taskGrid.columns.externalRelationData', category: 'technical', valueKind: 'technical',
      read: (task, ctx) => ctx.relationIndex.externalByTaskId.get(task.id) ?? [],
      format: (value, _task, ctx) => Array.isArray(value) && value.length
        ? ctx.labelForText?.('taskGrid.summary.externalRelations', { count: value.length }) ?? String(value.length)
        : '—',
      copy: (task, ctx) => canonicalGridJson(ctx.relationIndex.externalByTaskId.get(task.id) ?? []),
    }),
  ];
}

function fixedAssignmentColumns(): TaskColumnDescriptor[] {
  return [
    editableColumn({
      id: 'assignment.resources', labelKey: 'taskGrid.columns.assignedResources', category: 'resources', valueKind: 'tokens', editorKind: 'autocomplete', defaultWidth: 220,
      read: assignmentTokens,
      readOnly: (task, ctx) => isSummaryTask(task) && assignments(task, ctx).length === 0,
      format: (value, _task, ctx) => Array.isArray(value) && value.length
        ? value.map(raw => {
          const token = raw as TaskAssignmentToken;
          return ctx.resourcesById.get(token.resourceId)?.name ?? token.resourceId;
        }).join(', ') : '—',
      copy: (task, ctx) => {
        const tokens = assignmentTokens(task, ctx);
        return tokens.length === 0 ? '' : structuredClipboardText(
          assignments(task, ctx).map(item => assignmentLabel(item, ctx)).join(', '),
          ASSIGNMENT_CLIPBOARD_MARKER,
          tokens,
        );
      },
      editText: (task, ctx) => assignments(task, ctx).map(item => assignmentLabel(item, ctx)).join(', '),
      parse: parseAssignmentResources,
      validate: (value, task, ctx) => validateAssignmentTokens(value, task, ctx, 'assignments'),
      planWrite: (value, task) => success([{
        kind: 'assignment-set', taskId: task.id, columnId: taskColumnId('assignment.resources'),
        tokens: value as readonly TaskAssignmentToken[],
      }]),
    }),
    editableColumn({
      id: 'assignment.unitsPerDay', labelKey: 'properties.assignments.units', category: 'resources', valueKind: 'tokens', editorKind: 'custom', defaultWidth: 200,
      read: assignmentTokens,
      readOnly: (task, ctx) => task.isMilestone || isSummaryTask(task) || workAssignments(task, ctx).length === 0,
      format: (value, _task, ctx) => Array.isArray(value) && value.length ? value.map(raw => {
        const item = raw as { resourceId: string; unitsPerDay: number };
        const units = isCostAssignment(item, ctx) ? '—' : unitsText(item.unitsPerDay, ctx.numberLocale);
        return `${ctx.resourcesById.get(item.resourceId)?.name ?? item.resourceId}: ${units}`;
      }).join('; ') : '—',
      copy: (task, ctx) => structuredClipboardText(
        assignments(task, ctx).map(item => `${assignmentLabel(item, ctx)}: ${isCostAssignment(item, ctx) ? '—' : unitsText(item.unitsPerDay, ctx.numberLocale)}`).join('; '),
        ASSIGNMENT_CLIPBOARD_MARKER,
        assignmentTokens(task, ctx),
      ),
      editText: (task, ctx) => assignments(task, ctx)
        .map(item => `${assignmentLabel(item, ctx)}: ${isCostAssignment(item, ctx) ? '—' : item.unitsPerDay}`).join('; '),
      parse: parseAssignmentUnits,
      validate: (value, task, ctx) => validateAssignmentTokens(value, task, ctx, 'assignmentUnits'),
      planWrite: (value, task) => success([{
        kind: 'assignment-set', taskId: task.id, columnId: taskColumnId('assignment.unitsPerDay'),
        tokens: value as readonly TaskAssignmentToken[],
      }]),
    }),
    editableColumn({
      id: 'assignment.curve', labelKey: 'taskGrid.columns.assignmentCurve', category: 'resources', valueKind: 'tokens', editorKind: 'custom', defaultWidth: 200,
      read: assignmentTokens,
      readOnly: (task, ctx) => task.isMilestone || isSummaryTask(task) || workAssignments(task, ctx).length === 0,
      format: (value, _task, ctx) => Array.isArray(value) && value.length ? value.map(raw => {
        const item = raw as { resourceId: string; curve: ResourceCurve };
        const curve = item.curve ?? 'UNIFORM';
        const curveLabel = isCostAssignment(item, ctx) ? '—' : ctx.labelForText?.(RESOURCE_CURVE_LABEL_KEYS[curve]) ?? curve;
        return `${ctx.resourcesById.get(item.resourceId)?.name ?? item.resourceId}: ${curveLabel}`;
      }).join('; ') : '—',
      copy: (task, ctx) => structuredClipboardText(
        assignments(task, ctx).map(item => `${assignmentLabel(item, ctx)}: ${isCostAssignment(item, ctx) ? '—' : item.curve ?? 'UNIFORM'}`).join('; '),
        ASSIGNMENT_CLIPBOARD_MARKER,
        assignmentTokens(task, ctx),
      ),
      editText: (task, ctx) => assignments(task, ctx)
        .map(item => `${assignmentLabel(item, ctx)}: ${isCostAssignment(item, ctx) ? '—' : item.curve ?? 'UNIFORM'}`).join('; '),
      parse: parseAssignmentCurves,
      validate: (value, task, ctx) => validateAssignmentTokens(value, task, ctx, 'assignmentCurve'),
      planWrite: (value, task) => success([{
        kind: 'assignment-set', taskId: task.id, columnId: taskColumnId('assignment.curve'),
        tokens: value as readonly TaskAssignmentToken[],
      }]),
    }),
    readonlyColumn({ id: 'assignment.workWindowStart', labelKey: 'taskGrid.columns.workWindowStart', category: 'resources', valueKind: 'technical', read: (task, ctx) => assignments(task, ctx).map(item => ({ assignmentId: item.id, value: item.workWindowStart })), format: (_value, task, ctx) => assignmentWindowText(task, ctx, 'workWindowStart'), copy: (task, ctx) => canonicalGridJson(assignments(task, ctx).map(item => ({ assignmentId: item.id, workWindowStart: item.workWindowStart }))) }),
    readonlyColumn({ id: 'assignment.plannedUnits', labelKey: 'taskGrid.columns.assignmentPlannedUnits', category: 'resources', valueKind: 'technical', read: (task, ctx) => assignments(task, ctx).map(item => ({ assignmentId: item.id, value: item.plannedUnitsPerDay })), format: (_value, task, ctx) => assignmentPlannedUnitsText(task, ctx), copy: (task, ctx) => canonicalGridJson(assignments(task, ctx).map(item => ({ assignmentId: item.id, plannedUnitsPerDay: item.plannedUnitsPerDay }))) }),
    assignmentWorkColumn('assignment.plannedWork', 'taskGrid.columns.assignmentPlannedWork', 'plannedWorkMinutes'),
    assignmentWorkColumn('assignment.actualWork', 'taskGrid.columns.assignmentActualWork', 'actualWorkMinutes'),
    editableColumn({
      id: 'assignment.remainingWork', labelKey: 'taskGrid.columns.assignmentRemainingWork', category: 'resources', valueKind: 'tokens', editorKind: 'custom', defaultWidth: 200,
      available: ctx => ctx.taskTypesUnlocked === true,
      read: assignmentWorkTokens,
      readOnly: (task, ctx) => !workRuleApplies(task) || workAssignments(task, ctx).length === 0,
      format: (value, _task, ctx) => Array.isArray(value) && value.length ? value.map(raw => {
        const item = raw as { resourceId: string; remainingWorkMinutes?: number };
        return `${ctx.resourcesById.get(item.resourceId)?.name ?? item.resourceId}: ${workHoursText(item.remainingWorkMinutes, ctx.numberLocale)}`;
      }).join('; ') : '—',
      copy: (task, ctx) => structuredClipboardText(
        assignmentWorkTokens(task, ctx).map(item => `${assignmentLabel(assignmentById(task, ctx, item), ctx)}: ${workHoursText(item.remainingWorkMinutes, ctx.numberLocale)}`).join('; '),
        ASSIGNMENT_CLIPBOARD_MARKER,
        assignmentWorkTokens(task, ctx),
      ),
      editText: (task, ctx) => assignmentWorkTokens(task, ctx)
        .map(item => `${assignmentLabel(assignmentById(task, ctx, item), ctx)}: ${workHoursText(item.remainingWorkMinutes, ctx.numberLocale)}`).join('; '),
      warning: (_value, task, ctx) => remainingWorkWarning(task, ctx),
      parse: parseAssignmentWork,
      validate: (value, task, ctx) => validateAssignmentWorkTokens(value, task, ctx),
      planWrite: (value, task) => success([{
        kind: 'assignment-set', taskId: task.id, columnId: taskColumnId('assignment.remainingWork'),
        tokens: value as readonly TaskAssignmentToken[],
      }]),
    }),
    readonlyColumn({ id: 'assignment.workWindowFinish', labelKey: 'taskGrid.columns.workWindowFinish', category: 'resources', valueKind: 'technical', read: (task, ctx) => assignments(task, ctx).map(item => ({ assignmentId: item.id, value: item.workWindowFinish })), format: (_value, task, ctx) => assignmentWindowText(task, ctx, 'workWindowFinish'), copy: (task, ctx) => canonicalGridJson(assignments(task, ctx).map(item => ({ assignmentId: item.id, workWindowFinish: item.workWindowFinish }))) }),
    readonlyColumn({ id: 'assignment.id', labelKey: 'taskGrid.columns.assignmentId', category: 'technical', valueKind: 'technical', read: (task, ctx) => assignments(task, ctx).map(item => item.id), format: value => Array.isArray(value) && value.length ? value.join(', ') : '—', copy: (task, ctx) => canonicalGridJson(assignments(task, ctx).map(item => item.id)) }),
    readonlyColumn({ id: 'assignment.taskId', labelKey: 'taskGrid.columns.assignmentTaskId', category: 'technical', valueKind: 'technical', read: (task, ctx) => assignments(task, ctx).map(item => item.taskId), format: value => Array.isArray(value) && value.length ? value.join(', ') : '—', copy: (task, ctx) => canonicalGridJson(assignments(task, ctx).map(item => item.taskId)) }),
    readonlyColumn({ id: 'assignment.resourceId', labelKey: 'taskGrid.columns.assignmentResourceId', category: 'technical', valueKind: 'technical', read: (task, ctx) => assignments(task, ctx).map(item => item.resourceId), format: value => Array.isArray(value) && value.length ? value.join(', ') : '—', copy: (task, ctx) => canonicalGridJson(assignments(task, ctx).map(item => item.resourceId)) }),
  ];
}

function activityCodeColumns(input: TaskColumnRegistryInput): TaskColumnDescriptor[] {
  return input.activityCodeTypes.map(type => {
    const id = activityCodeColumnId(input.projectId, type.id);
    return editableColumn({
      id,
      labelText: type.name,
      category: 'custom',
      valueKind: 'enum',
      editorKind: 'enum',
      editorOptions: [
        { value: '', label: '—' },
        ...type.values.map(value => ({
          value: value.id,
          label: value.description ? `${value.code} — ${value.description}` : value.code,
        })),
      ],
      route: 'activity-code',
      available: ctx => ctx.projectId === input.projectId,
      read: task => ownValue(task.activityCodes, type.id),
      editText: task => ownValue(task.activityCodes, type.id) ?? '',
      format: value => {
        if (value === undefined) return '—';
        const item = type.values.find(candidate => candidate.id === value);
        return item ? item.code : String(value);
      },
      copy: task => {
        const valueId = ownValue(task.activityCodes, type.id);
        if (valueId === undefined) return '';
        const visible = type.values.find(value => value.id === valueId)?.code ?? valueId;
        return structuredClipboardText(visible, ACTIVITY_CODE_CLIPBOARD_MARKER, valueId);
      },
      parse: text => {
        const structured = structuredClipboardPayload(text, ACTIVITY_CODE_CLIPBOARD_MARKER);
        if (!structured.ok) return structured;
        if (structured.value !== undefined) {
          return typeof structured.value === 'string'
            ? success(structured.value)
            : failure('activityCode', structured.value);
        }
        return success(text.trim() === '' ? undefined : text);
      },
      validate: value => {
        if (value === undefined) return success(undefined);
        if (typeof value !== 'string') return failure('activityCode', value);
        const exactId = type.values.find(candidate => candidate.id === value);
        if (exactId) return success(exactId.id);
        const matches = type.values.filter(candidate => candidate.code === value);
        if (matches.length === 1) return success(matches[0].id);
        return matches.length > 1
          ? failure('activityCodeAmbiguous', value)
          : failure('activityCode', value);
      },
    });
  });
}

function customFieldParser(def: CustomFieldDef): Parser {
  if (def.type === 'number' || def.type === 'integer' || def.type === 'cost') return parseNumber;
  if (def.type === 'date') return parseDate;
  if (def.type === 'boolean') return parseBoolean;
  return parseOptionalText;
}

function customFieldValidator(def: CustomFieldDef): Validator {
  if (def.type === 'number' || def.type === 'cost') return finiteNumber({ optional: true });
  if (def.type === 'integer') return finiteNumber({ integer: true, optional: true });
  if (def.type === 'date') return validateDate;
  if (def.type === 'boolean') return validateBoolean;
  return value => value === undefined || typeof value === 'string' ? success(value) : failure('text', value);
}

function customEditorKind(def: CustomFieldDef): Exclude<EditorKind, 'none'> {
  if (def.type === 'number' || def.type === 'integer' || def.type === 'cost') return 'number';
  if (def.type === 'date') return 'date';
  if (def.type === 'boolean') return 'boolean';
  return 'text';
}

function customValueKind(def: CustomFieldDef): ValueKind {
  if (def.type === 'number' || def.type === 'integer' || def.type === 'cost') return 'number';
  if (def.type === 'date') return 'date';
  if (def.type === 'boolean') return 'boolean';
  return 'text';
}

function customFieldColumns(input: TaskColumnRegistryInput): TaskColumnDescriptor[] {
  return input.customFieldDefs.map(def => editableColumn({
    id: customFieldColumnId(input.projectId, def.id),
    labelText: def.name,
    category: 'custom',
    valueKind: customValueKind(def),
    editorKind: customEditorKind(def),
    route: 'custom-field',
    available: ctx => ctx.projectId === input.projectId,
    read: task => ownValue(task.customFields, def.id),
    parse: customFieldParser(def),
    validate: customFieldValidator(def),
  }));
}

const BASELINE_MISSING = Symbol('baseline-missing');

function baselineValue(
  field: BaselineTaskColumnField,
  baselineTask: BaselineTask,
  task: Task,
  ctx: TaskColumnContext,
): unknown {
  if (field === 'start') return baselineTask.start;
  if (field === 'finish') return baselineTask.finish;
  if (field === 'duration') return baselineTask.duration;
  if (field === 'isMilestone') return baselineTask.isMilestone;
  if (field === 'milestoneKind') return baselineTask.milestoneKind;
  if (field === 'varianceDuration') return task.time.scheduleDuration - baselineTask.duration;
  const side = field === 'varianceStart' ? 'start' : 'finish';
  const from = side === 'start' ? baselineTask.start : baselineTask.finish;
  const to = side === 'start' ? shownStart(task) : shownFinish(task);
  return ctx.baselineVarianceDays?.(from, to, varianceSideOf(baselineTask, side));
}

function baselineColumns(input: TaskColumnRegistryInput): TaskColumnDescriptor[] {
  const result: TaskColumnDescriptor[] = [];
  const fields: readonly BaselineTaskColumnField[] = [
    'start', 'finish', 'duration', 'varianceStart', 'varianceFinish', 'varianceDuration',
    'isMilestone', 'milestoneKind',
  ];
  const fieldLabelKeys: Readonly<Record<BaselineTaskColumnField, string>> = {
    start: 'taskGrid.columns.scheduleStart',
    finish: 'taskGrid.columns.scheduleFinish',
    duration: 'taskGrid.columns.duration',
    varianceStart: 'taskGrid.summary.baselineVarianceStart',
    varianceFinish: 'taskGrid.summary.baselineVarianceFinish',
    varianceDuration: 'taskGrid.summary.baselineVarianceDuration',
    isMilestone: 'taskGrid.columns.milestone',
    milestoneKind: 'taskGrid.columns.milestoneKind',
  };
  for (const baseline of input.baselines) {
    const taskIndex = new Map(baseline.tasks.map(task => [task.taskId, task] as const));
    for (const fieldName of fields) {
      const technical = fieldName === 'isMilestone' || fieldName === 'milestoneKind';
      const valueKind: ValueKind = fieldName === 'start' || fieldName === 'finish' ? 'datetime'
        : fieldName === 'isMilestone' ? 'boolean'
          : fieldName === 'milestoneKind' ? 'enum'
            : fieldName === 'duration' ? 'duration' : 'number';
      result.push(readonlyColumn({
        id: baselineColumnId(input.projectId, baseline.id, fieldName),
        labelText: baseline.name,
        labelKey: fieldLabelKeys[fieldName],
        category: technical ? 'technical' : 'baseline',
        valueKind,
        available: ctx => ctx.projectId === input.projectId && ctx.baselinesById.has(baseline.id),
        read: (task, ctx) => {
          const snapshot = taskIndex.get(task.id);
          return snapshot ? baselineValue(fieldName, snapshot, task, ctx) : BASELINE_MISSING;
        },
        format: (value, _task, ctx) => value === BASELINE_MISSING ? '—'
          : fieldName === 'start' || fieldName === 'finish' || fieldName === 'isMilestone' || fieldName === 'milestoneKind'
            ? formatScalar(value)
            : workDaysCellText(value, ctx),
        tooltip: (value, _task, ctx) => value === BASELINE_MISSING
          ? ctx.labelForText?.('taskGrid.summary.baselineMissing') ?? null
          : null,
        ...(fieldName === 'duration' || fieldName === 'varianceDuration' ? {
          warning: (value: unknown, task: Task, ctx: TaskColumnContext) => {
            const snapshot = taskIndex.get(task.id);
            if (!snapshot || value === BASELINE_MISSING || !ctx.baselineOldDay?.(task, snapshot)) return null;
            return { kind: 'baseline-old-day' as const, text: ctx.labelForText?.('taskGrid.summary.baselineOldDay') ?? '' };
          },
        } : {}),
        copy: (task, ctx) => {
          const snapshot = taskIndex.get(task.id);
          return snapshot ? copyScalar(baselineValue(fieldName, snapshot, task, ctx)) : '';
        },
      }));
    }
  }
  return result;
}

function p6ProvenanceOf(task: Task): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  if (task.p6ProjectId !== undefined) out.p6ProjectId = task.p6ProjectId;
  if (task.p6TaskId !== undefined) out.p6TaskId = task.p6TaskId;
  if (task.p6ActivityType !== undefined) out.p6ActivityType = task.p6ActivityType;
  if (task.p6DurationType !== undefined) out.p6DurationType = task.p6DurationType;
  if (task.p6CompletePctType !== undefined) out.p6CompletePctType = task.p6CompletePctType;
  if (task.p6ExplicitTargetWindow !== undefined) out.p6ExplicitTargetWindow = task.p6ExplicitTargetWindow;
  if (task.p6SuspendResume !== undefined) out.p6SuspendResume = task.p6SuspendResume;
  return out;
}

export function buildTaskColumnRegistry(input: TaskColumnRegistryInput): TaskColumnDescriptor[] {
  const columns = [
    ...fixedTaskColumns(input),
    ...activityCodeColumns(input),
    ...customFieldColumns(input),
    ...baselineColumns(input),
  ];
  const seen = new Set<TaskColumnId>();
  for (const column of columns) {
    if (seen.has(column.id)) throw new Error(`Dubbele TaskColumnId: ${column.id}`);
    seen.add(column.id);
  }
  return columns
    .map((column, declarationIndex) => ({ column, declarationIndex }))
    .sort((a, b) => TASK_COLUMN_CATEGORY_ORDER.indexOf(a.column.category)
      - TASK_COLUMN_CATEGORY_ORDER.indexOf(b.column.category)
      || a.declarationIndex - b.declarationIndex)
    .map(item => item.column);
}

const _customFieldValueContract: CustomFieldValue | undefined = undefined;
void _customFieldValueContract;
