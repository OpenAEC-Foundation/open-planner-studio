import { ifcLagMinutesPerDay, ifcObjectSeed, ifcGuid128, type IfcObjectKind, type WriteIFCInput } from '../ifcWriter';
import { stepAssignmentIds } from '../assignmentKeys';
import { taskStatusArg, type RecordedFieldKey } from '../ifcTaskSlots';
import { recordedFieldsOf, unrecordedOf } from './recordedFields';
import { dayTaskWritesMinutes, exactMinutesRecord, recordDayValue, roundDays, taskMinutesPerDay } from '../dayMeasureIo';
import { normalizeImportedProgress } from '@/services/importNormalize';
import { isBaselineCostCurve, normalizeComparedBaselines, type Baseline } from '@/types/baseline';
import { COST_RESOURCE_CLEARED_FIELDS, type ResourceAssignment, type Resource } from '@/types/resource';
import type { Sequence } from '@/types/sequence';
import type { Task, TaskTime } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { effHoursPerDay, hourTaskScheduleDuration } from '@/utils/taskDuration';
import { hourRemainingDays } from '@/engine/taskMutationRules';
import { isStrictIsoDateTime } from '@/utils/dateUtils';
import { stepReal } from '../ifcPsets';
import { effectiveCalendarByTask } from '@/services/subdayIo';
import { isSummaryTask } from '@/utils/taskHierarchy';
import { storedExternalLinks } from '@/engine/externalLinks';
import { carriesValue } from './fieldTable';
import { WORK_RULES } from '@/types/workRule';
import { intendedGlobalIds } from './identity';
import type { CanonicalPlanning } from './ownFile';
import type { IfcxModelReferences } from './modelReferences';
import { projectForWbsRoundTrip } from '@/utils/wbs';
import { effectiveWorkRule, workRuleApplies } from '@/engine/work/workRuleApply';
import { isValidPersistedIfcId, mappedResourceId } from '../ifcReader';
import { hasOwn } from '@/utils/guards';

type Given = WriteIFCInput & IfcxModelReferences;
export type StepCanonical = (given: Given) => CanonicalPlanning;

const MODEL_KEYS = new Set<string>([
  'project', 'calendar', 'tasks', 'sequences', 'resources', 'assignments', 'resourceCalendars', 'activityCodeTypes', 'customFieldDefs',
  'customTaskTypes', 'baselines', 'activeBaselineId', 'comparedBaselineIds', 'ifcGlobalIds', 'ifcLiteralCalendarIds', 'minuteModelPending',
  'writeMode', 'modelSource', 'elementLinks', 'sourcePaths', 'baselineStarts', 'importPristine', 'timeModel', 'recordedTimesOrigin',
  'recordedFields',
]);


const TASK_KEYS = new Set<string>([
  'id', 'name', 'description', 'wbsCode', 'taskType', 'status', 'isMilestone', 'milestoneKind', 'mandatory', 'priority', 'parentId', 'childIds',
  'time', 'calendarId', 'manuallyScheduled', 'activityCodes', 'customFields', 'constraint', 'constraint2', 'deadline', 'isHammock', 'notes',
  'resourceIds', 'isSummary', 'externalLinks', 'workRule', 'mspTaskType', 'effortDriven', 'p6DurationType', 'p6ActivityType', 'p6ProjectId',
  'p6TaskId', 'p6ExplicitTargetWindow',
]);
const TIME_KEYS = new Set<string>([
  'actualFinish', 'actualStart', 'completion', 'durationType', 'durationUnit', 'earlyFinish', 'earlyStart', 'freeFloat', 'freeFloatMinutes',
  'isCritical', 'lateFinish', 'lateStart', 'remainingTime', 'scheduleDuration', 'scheduleFinish', 'scheduleStart', 'totalFloat',
  'totalFloatMinutes', 'durationMinutes', 'remainingMinutes',
]);
const TIME_KEYS_DROPPED = new Set<string>(['floatPath', 'interferingFloat', 'isNearCritical']);
const REQUIRED_DATES = ['scheduleStart', 'scheduleFinish', 'earlyStart', 'earlyFinish', 'lateStart', 'lateFinish'] as const;
const NOTE_KEYS = new Set<string>(['id', 'text', 'done']);
const CONSTRAINT_KEYS = new Set<string>(['type', 'date', 'hard']);

const SEQUENCE_KEYS = new Set<string>(['id', 'lagDays', 'predecessorId', 'successorId', 'type', 'lagUnit', 'lagPercent', 'lagMinutes']);
const RESOURCE_KEYS = new Set<string>(['availabilitySteps', 'color', 'costPerHour', 'description', 'id', 'maxUnits', 'name', 'parentId', 'type', 'unitOfMeasure']);
const STEP_KEYS = new Set<string>(['from', 'maxUnits']);
const ASSIGNMENT_KEYS = new Set<string>(['curve', 'id', 'resourceId', 'taskId', 'unitsPerDay']);
const BASELINE_KEYS = new Set<string>(['id', 'name', 'createdAt', 'tasks', 'projectEnd', 'projectDuration', 'sourceProjectId']);
const BASELINE_TASK_KEYS = new Set<string>(['taskId', 'start', 'finish', 'duration', 'isMilestone', 'milestoneKind', 'costCurve', 'sourceTaskId', 'sourceTaskCode']);
const CODE_TYPE_KEYS = new Set<string>(['id', 'name', 'values']);
const CODE_VALUE_KEYS = new Set<string>(['id', 'code', 'description', 'color']);
const FIELD_DEF_KEYS = new Set<string>(['id', 'name', 'type']);

const TASK_TYPES = new Set<string>([
  'CONSTRUCTION', 'DEMOLITION', 'DISMANTLE', 'DISPOSAL', 'INSTALLATION', 'LOGISTIC', 'MAINTENANCE', 'MOVE', 'OPERATION', 'REMOVAL',
  'RENOVATION', 'ATTENDANCE', 'NOTDEFINED',
]);
const STATUSES = new Set<string>(['NOT_STARTED', 'STARTED', 'COMPLETED']);
const WORK_RULE_NAMES = new Set<string>(WORK_RULES);
const MSP_TASK_TYPES = new Set<string>(['FIXED_UNITS', 'FIXED_DURATION', 'FIXED_WORK']);
const P6_DURATION_TYPES = new Set<string>(['DT_FixedDrtn', 'DT_FixedDUR2', 'DT_FixedRate', 'DT_FixedQty']);
const P6_ACTIVITY_TYPES = new Set<string>(['TT_Task', 'TT_Rsrc', 'TT_LOE', 'TT_Mile', 'TT_FinMile', 'TT_WBS']);
const inSet = (set: ReadonlySet<string>, value: unknown) => value === undefined || (typeof value === 'string' && set.has(value));
const RESOURCE_TYPES = new Set<string>(['LABOR', 'EQUIPMENT', 'MATERIAL', 'SUBCONTRACTOR', 'CREW', 'COST']);
const SEQUENCE_TYPES = new Set<string>(['FINISH_START', 'START_START', 'FINISH_FINISH', 'START_FINISH']);
const CONSTRAINT_TYPES = new Set<string>(['SNET', 'SNLT', 'FNET', 'FNLT', 'MSO', 'MFO', 'ASAP', 'ALAP']);

const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function extraKeys(object: object, keys: ReadonlySet<string>, dropped?: ReadonlySet<string>): string {
  return Object.keys(object).filter(key => !keys.has(key) && !dropped?.has(key) && carriesValue((object as Record<string, unknown>)[key])).join(',');
}

function onlyKeys(object: object, keys: ReadonlySet<string>, dropped?: ReadonlySet<string>): boolean {
  for (const key in object) {
    if (keys.has(key) || dropped?.has(key)) continue;
    if (carriesValue((object as Record<string, unknown>)[key])) return false;
  }
  return true;
}

const MOMENT_VERDICT_LIMIT = 4096;
const momentVerdicts = new Map<string, boolean>();
const isMoment = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  let verdict = momentVerdicts.get(value);
  if (verdict === undefined) {
    verdict = MOMENT.test(value) && isStrictIsoDateTime(value, { maxFractionDigits: 0 });
    if (momentVerdicts.size >= MOMENT_VERDICT_LIMIT) momentVerdicts.clear();
    momentVerdicts.set(value, verdict);
  }
  return verdict;
};
const isDay = (value: unknown): value is string =>
  typeof value === 'string' && DAY.test(value) && isStrictIsoDateTime(value, { maxFractionDigits: 0 });
const isStepDateText = (value: unknown) => value === undefined || (typeof value === 'string' && /^[0-9TZ:.+-]*$/.test(value));
const isText = (value: unknown): value is string => typeof value === 'string';
const isFinite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isOptionalBoolean = (value: unknown) => value === undefined || value === true;
const isOptionalText = (value: unknown) => value === undefined || (typeof value === 'string' && value !== '');

function dayValue(value: number, minutesPerDay: number): boolean {
  return Number.isInteger(value) || value === recordDayValue(value, minutesPerDay);
}

function floatValue(days: unknown, minutes: unknown): boolean {
  if (!isFinite(days)) return false;
  if (minutes !== undefined && !Number.isInteger(minutes)) return false;
  return days === roundDays(days) || Number.isInteger(days);
}

function progressSettled(task: Task, statusDate: string | undefined): boolean {
  const t = task.time;
  if (!t.actualStart && !t.actualFinish && t.completion === 0) return task.status === 'NOT_STARTED';
  const copy: Task = { ...task, time: { ...t } };
  const running = new Set(taskStatusArg(task) === '$' ? [] : [task.id]);
  normalizeImportedProgress([copy], statusDate, running);
  if (copy.status !== task.status) return false;
  for (const key in copy.time) {
    if (!Object.is((copy.time as unknown as Record<string, unknown>)[key], (t as unknown as Record<string, unknown>)[key])) return false;
  }
  return Object.keys(copy.time).length === Object.keys(t).length;
}

const exactMinutes = (minutes: unknown): minutes is number => isFinite(minutes) && minutes >= 0
  && (Number.isInteger(minutes) || exactMinutesRecord(minutes)?.[0] === minutes);

function hourTimeProblem(task: Task, calendar: WorkCalendar): string | undefined {
  const t = task.time;
  if (effHoursPerDay(calendar) <= 0 || !exactMinutes(t.durationMinutes)) return 'task.durationMinutes';
  if (t.scheduleDuration !== hourTaskScheduleDuration(t.durationMinutes, calendar)) return 'task.hourDuration';
  if (task.isMilestone && (t.durationMinutes !== 0 || t.scheduleDuration !== 0)) return 'task.milestone';
  if (t.remainingMinutes === undefined) return t.remainingTime === undefined ? undefined : 'task.hourRemaining';
  if (!exactMinutes(t.remainingMinutes)) return 'task.hourRemaining';
  if (t.remainingTime !== undefined && t.remainingTime !== hourRemainingDays(t, t.remainingMinutes)) return 'task.hourRemaining';
  return undefined;
}

function taskProblem(task: Task, given: Given, byId: ReadonlyMap<string, Task>, calendars: ReadonlyMap<string, WorkCalendar>,
  listedUnder: ReadonlyMap<string, readonly string[]>): string | undefined {
  if (!onlyKeys(task, TASK_KEYS)) return `task:${extraKeys(task, TASK_KEYS)}`;
  if (!isValidPersistedIfcId(task.id)) return 'task.id';
  const t = task.time as TaskTime & Record<string, unknown>;
  if (!t || !onlyKeys(t, TIME_KEYS, TIME_KEYS_DROPPED)) return `task.time:${extraKeys(t, TIME_KEYS, TIME_KEYS_DROPPED)}`;
  if (typeof task.id !== 'string' || !task.id || !isText(task.name) || task.name === '' || !isText(task.description) || !isText(task.wbsCode)) return 'task.text';
  if (!TASK_TYPES.has(task.taskType) || !STATUSES.has(task.status)) return 'task.enum';
  if (typeof task.isMilestone !== 'boolean' || !Number.isInteger(task.priority)) return 'task.basic';
  if (task.milestoneKind !== undefined && (task.milestoneKind !== 'START' && task.milestoneKind !== 'FINISH')) return 'task.milestoneKind';
  if (!isOptionalBoolean(task.mandatory) || !isOptionalBoolean(task.manuallyScheduled) || !isOptionalBoolean(task.isHammock)) return 'task.flags';
  if (task.isSummary !== undefined && task.isSummary !== true) return 'task.isSummary';
  if (!inSet(WORK_RULE_NAMES, task.workRule) || !inSet(MSP_TASK_TYPES, task.mspTaskType) || !isOptionalBoolean(task.effortDriven)) return 'task.workRule';
  if (t.durationUnit !== 'hours' && effectiveWorkRule(task, given.project.defaultWorkRule) === 'FIXED_WORK' && workRuleApplies(task)) return 'task.fixedWorkDays';
  if (!inSet(P6_DURATION_TYPES, task.p6DurationType) || !inSet(P6_ACTIVITY_TYPES, task.p6ActivityType)) return 'task.p6Types';
  if (!isOptionalText(task.p6ProjectId) || !isOptionalText(task.p6TaskId) || !isOptionalBoolean(task.p6ExplicitTargetWindow)) return 'task.p6Ids';
  if (task.calendarId !== undefined && !calendars.has(task.calendarId)) return 'task.calendarId';
  if (!task.isMilestone && (task.milestoneKind !== undefined || task.mandatory !== undefined)) return 'task.milestoneOnly';
  if (task.notes !== undefined && task.notes.length === 0) return 'task.notes';
  if (task.externalLinks !== undefined && (task.externalLinks.length === 0
    || !sameValue(storedExternalLinks(JSON.parse(JSON.stringify(task.externalLinks))), task.externalLinks))) return 'task.externalLinks';
  if (task.activityCodes !== undefined && Object.keys(task.activityCodes).length === 0) return 'task.activityCodes';
  if (task.customFields !== undefined && Object.keys(task.customFields).length === 0) return 'task.customFields';
  if (task.deadline !== undefined && !isMoment(task.deadline)) return 'task.deadline';
  for (const constraint of [task.constraint, task.constraint2]) {
    if (constraint === undefined) continue;
    if (!onlyKeys(constraint, CONSTRAINT_KEYS) || !CONSTRAINT_TYPES.has(constraint.type) || !isMoment(constraint.date)) return 'task.constraint';
    if (!isOptionalBoolean((constraint as { hard?: unknown }).hard)) return 'task.constraint';
  }
  if (task.constraint2 !== undefined && (task.constraint2 as { hard?: unknown }).hard !== undefined) return 'task.constraint2';
  for (const note of task.notes ?? []) {
    if (!onlyKeys(note, NOTE_KEYS) || !isText(note.id) || !isText(note.text) || typeof note.done !== 'boolean') return 'task.notes';
  }
  if (!Array.isArray(task.childIds) || !Array.isArray(task.resourceIds)) return 'task.lists';
  if (task.parentId != null) {
    const parent = byId.get(task.parentId);
    if (!parent || parent === task || !listedUnder.get(task.id)?.includes(task.parentId)) return 'task.parent';
  }
  for (const childId of task.childIds) if (byId.get(childId)?.parentId !== task.id) return 'task.children';
  if (new Set(task.childIds).size !== task.childIds.length) return 'task.children';
  if ((t.durationUnit !== 'days' && t.durationUnit !== 'hours') || (t.durationType !== 'WORKTIME' && t.durationType !== 'ELAPSEDTIME')) return 'task.unit';
  for (const key of REQUIRED_DATES) if (!isMoment(t[key])) return `task.${key}:${String(t[key])}`;
  if (t.actualStart !== undefined && !isMoment(t.actualStart)) return 'task.actualStart';
  if (t.actualFinish !== undefined && !isMoment(t.actualFinish)) return 'task.actualFinish';
  if (typeof t.isCritical !== 'boolean') return 'task.isCritical';
  if (!isFinite(t.completion) || t.completion < 0 || t.completion > 1) return 'task.completion';
  const calendar = resolveCalendar(task.calendarId, given.resourceCalendars ?? [], given.calendar);
  const minutesPerDay = taskMinutesPerDay(task, effHoursPerDay(calendar));
  if (t.durationUnit === 'hours') {
    const problem = hourTimeProblem(task, calendar);
    if (problem) return problem;
  } else {
    if (t.durationMinutes !== undefined || t.remainingMinutes !== undefined) return 'task.dayMinutes';
    if (!isFinite(t.scheduleDuration) || t.scheduleDuration < 0 || !dayValue(t.scheduleDuration, minutesPerDay)) return 'task.scheduleDuration';
    if (task.isMilestone && (t.scheduleDuration !== 0 || dayTaskWritesMinutes(task))) return 'task.milestone';
    if (t.remainingTime !== undefined && (!isFinite(t.remainingTime) || t.remainingTime < 0 || !dayValue(t.remainingTime, minutesPerDay))) return 'task.remainingTime';
  }
  if (!floatValue(t.totalFloat, t.totalFloatMinutes) || !floatValue(t.freeFloat, t.freeFloatMinutes)) return 'task.float';
  if (isSummaryTask(task)) {
    const status = t.actualFinish ? 'COMPLETED' : t.actualStart || t.completion > 0 ? 'STARTED' : 'NOT_STARTED';
    if (task.status !== status) return 'task.summaryStatus';
  } else if (!progressSettled(task, given.project.statusDate)) return 'task.progress';
  return undefined;
}

function lagSettled(sequence: Sequence, minutesPerDay: () => number): boolean {
  const { lagDays, lagPercent, lagMinutes, lagUnit } = sequence;
  if (!isFinite(lagDays)) return false;
  if (!Number.isInteger(lagDays)) {
    const perDay = minutesPerDay();
    return perDay > 0 && lagPercent === undefined && lagMinutes === undefined && (lagUnit === undefined || lagUnit === 'ELAPSEDTIME')
      && lagDays === recordDayValue(lagDays, perDay);
  }
  if (lagUnit !== undefined && lagUnit !== 'ELAPSEDTIME') return false;
  if (lagPercent !== undefined) {
    if (!isFinite(lagPercent) || lagDays !== 0 || lagMinutes !== undefined) return false;
    return Math.round(parseFloat(stepReal(lagPercent / 100)!) * 100 * 1e6) / 1e6 === lagPercent;
  }
  if (lagMinutes === 0) return lagDays === 0 && lagUnit === undefined;
  if (lagMinutes !== undefined) return Number.isInteger(lagMinutes) && lagDays === 0;
  return lagUnit === undefined || lagDays !== 0;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => sameValue(item, b[index]));
  }
  if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false;
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  const keysOf = (object: Record<string, unknown>) => Object.keys(object).filter(key => object[key] !== undefined);
  const leftKeys = keysOf(left), rightKeys = keysOf(right);
  return leftKeys.length === rightKeys.length && leftKeys.every(key => right[key] !== undefined && sameValue(left[key], right[key]));
}

export function outsideDirectClass(given: Given): string | undefined {
  if (given.minuteModelPending) return 'minuteModelPending';
  const seeds = Object.values(given.ifcGlobalIds ?? {});
  if (new Set(seeds).size !== seeds.length) return 'ifcGlobalIds';
  for (const key in given) if (!MODEL_KEYS.has(key) && carriesValue((given as unknown as Record<string, unknown>)[key])) return key;
  const project = given.project;
  if (!isDay(project.startDate) && !isMoment(project.startDate)) return 'project.startDate';
  if (project.calendarId !== given.calendar.id) return 'project.calendarId';
  if (project.statusDate !== undefined && !isMoment(project.statusDate) && !isDay(project.statusDate)) return 'project.statusDate';
  const library = (given.resourceCalendars ?? []).filter(calendar => calendar.id !== given.calendar.id);
  const calendars = new Map(library.map(calendar => [calendar.id, calendar]));
  if (calendars.size !== library.length) return 'calendar.id';
  const byId = new Map<string, Task>();
  for (const task of given.tasks) {
    if (byId.has(task.id)) return 'task.id';
    byId.set(task.id, task);
  }
  const listedUnder = new Map<string, string[]>();
  for (const task of given.tasks) {
    if (!Array.isArray(task.childIds)) continue;
    for (const childId of task.childIds) {
      const parents = listedUnder.get(childId);
      if (parents === undefined) listedUnder.set(childId, [task.id]);
      else if (!parents.includes(task.id)) parents.push(task.id);
    }
  }
  for (const task of given.tasks) {
    const problem = taskProblem(task, given, byId, calendars, listedUnder);
    if (problem) return problem;
  }
  let effCalByTask: Map<string, WorkCalendar> | undefined;
  for (const sequence of given.sequences) {
    const perDay = () => ifcLagMinutesPerDay(sequence, project.schedulingOptions?.lagCalendar, given.calendar,
      effCalByTask ??= effectiveCalendarByTask(given.tasks, given.calendar, given.resourceCalendars ?? []));
    if (!onlyKeys(sequence, SEQUENCE_KEYS) || !SEQUENCE_TYPES.has(sequence.type) || !lagSettled(sequence, perDay)) return `sequence:${extraKeys(sequence, SEQUENCE_KEYS)}:${sequence.type}:${sequence.lagDays}`;
    if (!byId.has(sequence.predecessorId) || !byId.has(sequence.successorId) || sequence.predecessorId === sequence.successorId) return 'sequence.tasks';
  }
  const resourceById = new Map<string, Resource>();
  for (const resource of given.resources ?? []) {
    if (!onlyKeys(resource, RESOURCE_KEYS) || !isText(resource.id) || resourceById.has(resource.id)) return 'resource';
    resourceById.set(resource.id, resource);
  }
  for (const resource of given.resources ?? []) {
    if (!isText(resource.name) || resource.name === '' || !isFinite(resource.maxUnits) || (resource.costPerHour !== undefined && !isFinite(resource.costPerHour))) return 'resource.values';
    if (!RESOURCE_TYPES.has(resource.type) || !isText(resource.description) || !isOptionalText(resource.unitOfMeasure)) return 'resource.text';
    if (resource.color !== undefined && !(isText(resource.color) && /^#[0-9A-Fa-f]{6}$/.test(resource.color))) return 'resource.color';
    if (!stepsSettled(resource.availabilitySteps)) return 'resource.availabilitySteps';
    if (resource.parentId !== undefined && !(isText(resource.parentId) && resourceById.has(resource.parentId))) return 'resource.parentId';
    if (resource.calendarId !== undefined && !calendars.has(resource.calendarId)) return 'resource.calendarId';
    if (resource.type === 'COST' && (resource.maxUnits !== 1 || COST_RESOURCE_CLEARED_FIELDS.some(key => resource[key] !== undefined))) return 'resource.cost';
  }
  for (const assignment of given.assignments ?? []) {
    if (!onlyKeys(assignment, ASSIGNMENT_KEYS) || !byId.has(assignment.taskId) || !resourceById.has(assignment.resourceId)) return 'assignment';
    if (!isFinite(assignment.unitsPerDay)) return 'assignment.unitsPerDay';
    if (resourceById.get(assignment.resourceId)!.type === 'COST' && (assignment.unitsPerDay !== 1 || assignment.curve !== undefined)) return 'assignment.cost';
  }
  const codeTypeNames = new Set<string>();
  for (const type of given.activityCodeTypes ?? []) {
    if (!onlyKeys(type, CODE_TYPE_KEYS) || !Array.isArray(type.values) || !type.values.every(value => onlyKeys(value, CODE_VALUE_KEYS))) return 'activityCodeTypes';
    if (!isText(type.name) || type.name === '' || codeTypeNames.has(type.name)) return 'activityCodeTypes.name';
    codeTypeNames.add(type.name);
    if (!type.values.every(value => isText(value.code) && value.code !== '' && isText(value.id) && value.id !== '')) return 'activityCodeTypes.values';
    if (new Set(type.values.map(value => value.id)).size !== type.values.length) return 'activityCodeTypes.values';
  }
  const fieldNames = new Set<string>();
  for (const def of given.customFieldDefs ?? []) {
    if (!onlyKeys(def, FIELD_DEF_KEYS) || !isText(def.name) || def.name === '' || fieldNames.has(def.name)) return 'customFieldDefs';
    fieldNames.add(def.name);
  }
  if ((given.customTaskTypes ?? []).length > 0) return 'customTaskTypes';
  const codeTypes = new Map((given.activityCodeTypes ?? []).map(type => [type.id, new Set(type.values.map(value => value.id))]));
  const fieldDefs = new Map((given.customFieldDefs ?? []).map(def => [def.id, def.type]));
  for (const task of given.tasks) {
    for (const [typeId, valueId] of Object.entries(task.activityCodes ?? {})) if (!codeTypes.get(typeId)?.has(valueId)) return 'task.activityCodes';
    for (const [defId, value] of Object.entries(task.customFields ?? {})) {
      const type = fieldDefs.get(defId);
      const fits = type === 'boolean' ? typeof value === 'boolean' : type === 'integer' ? Number.isInteger(value)
        : type === 'number' || type === 'cost' ? isFinite(value) : type === 'text' ? isText(value) && value !== '' : false;
      if (!fits) return 'task.customFields';
    }
  }
  const baselines = given.baselines ?? [];
  for (const baseline of baselines) {
    if (!onlyKeys(baseline, BASELINE_KEYS) || !Array.isArray(baseline.tasks)) return 'baseline';
    if (!isStepDateText(baseline.createdAt) || !isStepDateText(baseline.projectEnd)) return 'baseline.dates';
    for (const row of baseline.tasks) {
      if (!onlyKeys(row, BASELINE_TASK_KEYS) || !isText(row.taskId) || row.taskId === '') return `baseline.tasks:${extraKeys(row, BASELINE_TASK_KEYS)}`;
      if (!isMoment(row.start) || !isMoment(row.finish) || !isFinite(row.duration)) return 'baseline.row';
      if (typeof row.isMilestone !== 'boolean') return 'baseline.row';
      if (row.milestoneKind !== undefined && row.milestoneKind !== 'START' && row.milestoneKind !== 'FINISH') return 'baseline.row';
      if (row.costCurve !== undefined && !isBaselineCostCurve(row.costCurve)) return 'baseline.costCurve';
    }
  }
  const active = given.activeBaselineId ?? null;
  if (active !== null && !baselines.some(baseline => baseline.id === active)) return 'activeBaselineId';
  if (given.comparedBaselineIds !== undefined && !sameValue(normalizeComparedBaselines(given.comparedBaselineIds, baselines, active), given.comparedBaselineIds)) {
    return 'comparedBaselineIds';
  }
  return undefined;
}

function stepsSettled(steps: unknown): boolean {
  if (steps === undefined) return true;
  if (!Array.isArray(steps) || steps.length === 0) return false;
  return steps.every((step, index) => typeof step === 'object' && step !== null && onlyKeys(step, STEP_KEYS) && isDay(step.from) && isFinite(step.maxUnits)
    && (index === 0 || (steps[index - 1] as { from: string }).from.localeCompare(step.from) < 0));
}

function renamed(kind: IfcObjectKind, prefix: string, ids: readonly string[], intended: ReadonlyMap<string, string>, globalIds: Record<string, string>): Map<string, string> | undefined {
  const out = new Map<string, string>();
  for (const id of ids) {
    const guid = intended.get(ifcObjectSeed(kind, id))!;
    const next = `${prefix}-ifc-${guid}`;
    const seed = ifcObjectSeed(kind, next);
    if (globalIds[seed] !== undefined || out.has(id)) return undefined;
    globalIds[seed] = guid;
    out.set(id, next);
  }
  return out;
}

const UNNAMED_KINDS: ReadonlySet<IfcObjectKind> = new Set(['asgn', 'bl']);
const FILE_KINDS: ReadonlySet<string> = new Set<IfcObjectKind>(['proj', 'wp', 'ws', 'cal', 'task', 'seq', 'res']);

type Context = { readonly project: CanonicalPlanning['project'] } | undefined;
let lastContext: { readonly inputs: unknown; readonly context: Context } | undefined;

function probeTasks(given: Given): Task[] {
  const template = given.tasks[0];
  if (!template) return [];
  const at = (time: string) => `2026-01-05T${time}`;
  return [given.calendar, ...(given.resourceCalendars ?? [])].map((calendar, index) => ({
    id: `probe-${index}`, name: 'probe', description: '', wbsCode: '', taskType: template.taskType, status: 'NOT_STARTED',
    isMilestone: false, priority: 0, parentId: null, childIds: [], resourceIds: [],
    ...(index === 0 ? {} : { calendarId: calendar.id }),
    time: {
      scheduleStart: at('07:30'), scheduleFinish: at('08:30'), earlyStart: at('07:30'), earlyFinish: at('08:30'),
      lateStart: at('07:30'), lateFinish: at('08:30'), scheduleDuration: 0.1, durationUnit: 'days', durationType: 'WORKTIME',
      completion: 0, isCritical: false, totalFloat: 0, freeFloat: 0,
    },
  }) as unknown as Task);
}

export function canonicalContext(given: Given, step: StepCanonical, literal: readonly string[]): Context {
  const calendars = [given.calendar, ...(given.resourceCalendars ?? [])];
  const seeds = [...(['proj', 'wp', 'ws'] as const).map(kind => ifcObjectSeed(kind, given.project.id)), ...calendars.map(calendar => ifcObjectSeed('cal', calendar.id))];
  const globalIds = Object.fromEntries(seeds.flatMap(seed => (given.ifcGlobalIds?.[seed] ? [[seed, given.ifcGlobalIds[seed]]] : [])));
  const inputs = [given.project, calendars, globalIds, literal, given.tasks[0]?.taskType ?? null, given.activityCodeTypes ?? [], given.customFieldDefs ?? []];
  if (lastContext && sameValue(lastContext.inputs, inputs)) return lastContext.context;
  const library = (given.resourceCalendars ?? []).filter(calendar => calendar.id !== given.calendar.id);
  const readsBack = (tasks: Task[]) => {
    const mini = step({
      project: given.project, calendar: given.calendar, resourceCalendars: given.resourceCalendars ?? [], ifcGlobalIds: globalIds,
      ...(literal.length > 0 ? { ifcLiteralCalendarIds: literal } : {}),
      tasks, sequences: [], resources: [], assignments: [], baselines: [], customTaskTypes: [],
      activityCodeTypes: given.activityCodeTypes ?? [], customFieldDefs: given.customFieldDefs ?? [],
    } as unknown as Given);
    return sameValue(mini.calendar, given.calendar)
      && sameValue(mini.activityCodeTypes ?? [], given.activityCodeTypes ?? []) && sameValue(mini.customFieldDefs ?? [], given.customFieldDefs ?? [])
      && (mini.resourceCalendars ?? []).length === library.length
      && library.every((calendar, i) => sameValue({ ...mini.resourceCalendars![i], id: calendar.id }, calendar)) ? mini : undefined;
  };
  let context: Context;
  try {
    const empty = readsBack([]);
    context = empty && (given.tasks.length === 0 || readsBack(probeTasks(given))) ? { project: empty.project } : undefined;
  } catch {
    context = undefined;
  }
  lastContext = { inputs: structuredClone(inputs), context };
  return context;
}

export function directPlanning(given: Given, step: StepCanonical, intended: ReadonlyMap<string, string>,
  literalGiven: readonly string[]): CanonicalPlanning | undefined {
  const reserved = new Set(Object.values(given.ifcGlobalIds ?? {}));
  for (const [seed, guid] of intended) {
    if (reserved.has(guid) && !given.ifcGlobalIds?.[seed] && FILE_KINDS.has(seed.slice(0, seed.indexOf(':')))) return undefined;
  }
  const context = canonicalContext(given, step, literalGiven);
  if (!context) return undefined;
  const projectCalendarId = given.calendar.id;
  const resourcesGiven = given.resources ?? [];
  const referenced = new Set<string>();
  for (const resource of resourcesGiven) if (resource.calendarId !== undefined) referenced.add(resource.calendarId);
  for (const task of given.tasks) if (task.calendarId !== undefined) referenced.add(task.calendarId);
  const library = (given.resourceCalendars ?? []).filter(calendar => calendar.id !== projectCalendarId);
  const libraryCalendars = [...library.filter(calendar => referenced.has(calendar.id)), ...library.filter(calendar => !referenced.has(calendar.id))];
  const globalIds: Record<string, string> = {};
  const calendarIds = renamed('cal', 'rescal', libraryCalendars.map(calendar => calendar.id), intended, globalIds);
  const sequenceIds = renamed('seq', 'seq', given.sequences.map(sequence => sequence.id), intended, globalIds);
  const resourceIds = renamed('res', 'res', resourcesGiven.map(resource => resource.id), intended, globalIds);
  if (!calendarIds || !sequenceIds || !resourceIds) return undefined;
  const calendarOf = (id: string | undefined) => (id === undefined ? id : calendarIds.get(id) ?? id);
  const resourceOf = (id: string) => resourceIds.get(id) ?? id;

  const resourceCalendars: WorkCalendar[] = libraryCalendars.map(calendar => ({ ...calendar, id: calendarIds.get(calendar.id)! }));
  const resources: Resource[] = resourcesGiven.map(resource => ({
    ...resource, id: resourceIds.get(resource.id)!,
    ...(resource.parentId !== undefined ? { parentId: resourceOf(resource.parentId) } : {}),
  }));
  const byTask = new Map<string, ResourceAssignment[]>();
  for (const assignment of given.assignments ?? []) {
    let list = byTask.get(assignment.taskId);
    if (!list) byTask.set(assignment.taskId, list = []);
    const { curve, ...rest } = assignment;
    list.push({ ...rest, ...(curve === undefined || curve === 'UNIFORM' ? {} : { curve }), resourceId: resourceOf(assignment.resourceId) });
  }
  const grouped = [...byTask.values()].flat();
  const reverseResource = new Map([...resourceIds].map(([from, to]) => [to, from]));
  const resourceGuid = (id: string) => globalIds[ifcObjectSeed('res', id)] ?? reverseResource.get(id) ?? id;
  const assignmentIds = stepAssignmentIds(grouped, resourceGuid);
  const assignments = grouped.map((assignment, index) => ({ ...assignment, id: assignmentIds[index] }));
  const resourceIdsByTask = new Map<string, string[]>();
  for (const assignment of assignments) {
    let list = resourceIdsByTask.get(assignment.taskId);
    if (!list) resourceIdsByTask.set(assignment.taskId, list = []);
    if (!list.includes(assignment.resourceId)) list.push(assignment.resourceId);
  }
  const recordedFields = new Map<string, RecordedFieldKey[]>();
  const givenFields = given.recordedFields;
  const tasks: Task[] = given.tasks.map(task => {
    const time = { ...task.time };
    for (const key of TIME_KEYS_DROPPED) delete (time as unknown as Record<string, unknown>)[key];
    if (time.durationUnit === 'hours' && time.remainingMinutes !== undefined && time.remainingTime === undefined) time.remainingTime = hourRemainingDays(time, time.remainingMinutes);
    const named = givenFields && hasOwn(givenFields, task.id) ? givenFields[task.id] : undefined;
    const next: Task = { ...task, time, resourceIds: resourceIdsByTask.get(task.id) ?? [] };
    recordedFields.set(task.id, recordedFieldsOf(next, unrecordedOf(next, named)));
    if (task.calendarId !== undefined) next.calendarId = calendarOf(task.calendarId);
    return next;
  });
  const sequences: Sequence[] = given.sequences.map(({ lagMinutes, ...sequence }) => ({
    ...sequence, id: sequenceIds.get(sequence.id)!, ...(lagMinutes === undefined || lagMinutes === 0 ? {} : { lagMinutes }),
  }));

  const liveTasks = new Set(given.tasks.map(task => task.id));
  const taskGuid = (id: string) => given.ifcGlobalIds?.[ifcObjectSeed('task', id)] || ifcGuid128(ifcObjectSeed('task', id));
  const liveGuids = new Set(given.tasks.map(task => taskGuid(task.id)));
  const orphans = new Map<string, string>();
  const baselines: Baseline[] = given.baselines ?? [];
  for (const baseline of baselines) {
    for (const row of baseline.tasks) {
      if (liveTasks.has(row.taskId)) continue;
      const guid = taskGuid(row.taskId);
      if (liveGuids.has(guid)) return undefined;
      orphans.set(row.taskId, guid);
    }
  }
  const { wbsAutoNumber: _contextWbs, ...contextProject } = context.project;
  const givenWbs = given.project.wbsAutoNumber;
  const leveling = contextProject.schedulingOptions?.leveling;
  if (leveling?.resources) {
    const guidMap = new Map([...resourceIds.values()].map(id => [globalIds[ifcObjectSeed('res', id)], id]));
    const canonicalIds = new Set(resourceIds.values());
    contextProject.schedulingOptions = { ...contextProject.schedulingOptions, leveling: { ...leveling, resources: leveling.resources.map(entry => {
      const mapped = mappedResourceId(guidMap, canonicalIds, entry.resourceId);
      return mapped === undefined ? entry : { ...entry, resourceId: mapped };
    }) } };
  }
  const project = projectForWbsRoundTrip(givenWbs === undefined ? contextProject : { ...contextProject, wbsAutoNumber: givenWbs }, tasks);
  const activeBaselineId = given.activeBaselineId ?? null;
  const planning = {
    project,
    calendar: given.calendar,
    tasks,
    sequences,
    resources,
    assignments,
    resourceCalendars,
    activityCodeTypes: given.activityCodeTypes ?? [],
    customFieldDefs: given.customFieldDefs ?? [],
    customTaskTypes: given.customTaskTypes ?? [],
    baselines,
    activeBaselineId,
    comparedBaselineIds: normalizeComparedBaselines(given.comparedBaselineIds, baselines, activeBaselineId),
    recordedFields: Object.fromEntries(recordedFields),
    recordedTimesOrigin: 'ifc-own',
    importPristine: given.importPristine === true,
    timeModel: 'MINUTES-1',
    ...(orphans.size > 0 ? { baselineOrphanGuids: Object.fromEntries(orphans) } : {}),
  } as CanonicalPlanning;
  const seeds = given.ifcGlobalIds ?? {};
  const keep = (kind: IfcObjectKind, id: string) => {
    const guid = seeds[ifcObjectSeed(kind, id)];
    if (guid) globalIds[ifcObjectSeed(kind, id)] = guid;
  };
  for (const kind of ['proj', 'wp', 'ws'] as const) keep(kind, given.project.id);
  keep('cal', projectCalendarId);
  for (const task of given.tasks) keep('task', task.id);
  if (given.modelSource) {
    stepAssignmentIds(given.assignments ?? [], id => intended.get(ifcObjectSeed('res', id))!).forEach((canonical, index) => {
      const guid = seeds[ifcObjectSeed('asgn', given.assignments![index].id)];
      if (guid) globalIds[ifcObjectSeed('asgn', canonical)] = guid;
    });
    for (const baseline of baselines) keep('bl', baseline.id);
  }
  const literalSet = new Set(literalGiven);
  const literal = [projectCalendarId, ...libraryCalendars.map(calendar => calendar.id)].filter(id => literalSet.has(id)).map(id => calendarIds.get(id) ?? id);
  if (literal.length !== literalSet.size) return undefined;
  if (literal.length > 0) planning.ifcLiteralCalendarIds = literal;
  const unchanged = (kind: IfcObjectKind, id: string) => {
    const seed = ifcObjectSeed(kind, id);
    const guid = intended.get(seed);
    if (guid && !globalIds[seed]) globalIds[seed] = guid;
  };
  for (const kind of ['proj', 'wp', 'ws'] as const) unchanged(kind, given.project.id);
  unchanged('cal', projectCalendarId);
  for (const task of given.tasks) unchanged('task', task.id);
  planning.ifcGlobalIds = globalIds;
  for (const [seed, globalId] of intendedGlobalIds(planning, UNNAMED_KINDS)) if (!globalIds[seed]) globalIds[seed] = globalId;
  const issued = new Set<string>();
  for (const seed in globalIds) {
    if (issued.has(globalIds[seed])) return undefined;
    issued.add(globalIds[seed]);
  }
  return planning;
}
