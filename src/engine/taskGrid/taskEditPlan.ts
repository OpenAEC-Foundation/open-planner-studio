import { OTHER_CATEGORY } from '@/types/taskType';
import { isSummaryTask } from '@/utils/taskHierarchy';
import { clamp } from '@/utils/collections';
import { WORK_RULES, type WorkRule } from '@/types/workRule';
import {
  durationCompletionDates, effectiveWorkRule, routeFixedWorkDurationToHours, settleEditedDuration, workRuleApplies,
} from '@/engine/work/workRuleApply';
import { isHardPin, validateConstraintPair, withPrimaryConstraint } from '@/engine/scheduler/constraintValidation';
import { milestoneRefusal, taskMilestoneTransition } from '@/engine/taskMilestoneTransition';
import { decodeDynamicTaskColumnId } from '@/engine/taskGrid/fieldIds';
import {
  applyCompletionEdit,
  applyProgressInvariants,
  assignTaskActivityCode,
  assignTaskCustomField,
  datesForProgress,
  fillMissingActualStart,
  isTaskActualPastStatusDate, keepMilestoneOnOneMoment, normalizeActualDate, rememberProgressBeforeRecalculation, type PlannedProgressDates,
} from '@/engine/taskMutationRules';
import type { ActivityCodeType, CustomFieldDef, CustomFieldValue } from '@/types/structure';
import type {
  ConstraintType,
  MilestoneKind,
  Task,
  TaskConstraint,
  TaskDurationUnit,
  TaskStatus,
  TaskTime,
  TaskType,
} from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import type {
  CellEditIntent,
  CellValidationError,
  GridResult,
  TaskColumnId,
} from '@/types/taskGrid';
import {  parseDate, parseInstant , dayOf } from '@/utils/dateUtils';
import {
  conversionNeedsPlacement,
  convertTaskDurationUnit,
  elapsedClockDuration,
  type ParsedTaskDuration,
  type TaskPlacement,
} from '@/utils/taskDurationInput';
import { applyTaskUnitConversion } from '@/utils/durationUnitChange';
import {
  clearTimephasedDurationWalks,
  clearTimephasedWindow,
  applyTimephasedStartEdit,
  clearLevelingGaps,
  invalidateForCalendarChange,
  taskTriggerChanges,
  timephasedDurationWalksHaveFrozenWork,
  type TaskTriggerFields,
  hourInputFinishBasis,
  reconcileHourInputFinish,
} from '@/utils/taskDefaults';
import { sameValue } from '@/utils/sameValue';
import { durationHoursPerDay } from '@/utils/taskDuration';
import { finishIsActual, shownFinish, shownStart, startAnchorAfterEdit, startIsActual } from '@/utils/taskDates';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { isPinnedComplete, isZeroDurationMilestone } from '@/engine/scheduler/duration';
import { taskCountsInWorkdays } from '@/engine/scheduler/conventions/durationMeasure';
import { calendarForEngine } from '@/utils/effectiveWorkTime';
import { isFiniteNumber } from '@/utils/guards';
import { applyManualScheduling, isManuallyScheduled, MANUAL_SCHEDULING_REFUSAL_CODES, manualSchedulingRefusal } from '@/utils/manualScheduling';
import {
  constraintBlockingStart,
  startConstraintAfterEdit,
  type StartConstraintChange,
} from '@/engine/startEditConstraint';

export const WRITABILITY_CONTROLLER_COLUMN_IDS: ReadonlySet<string> = new Set([
  'task.isMilestone', 'task.isHammock', 'task.manuallyScheduled', 'task.constraint.type', 'task.constraint2.type',
]);

const TASK_TYPES: readonly TaskType[] = [
  'CONSTRUCTION', 'INSTALLATION', 'DEMOLITION', 'LOGISTIC', 'ATTENDANCE',
  'MOVE', 'RENOVATION', 'MAINTENANCE', 'USERDEFINED',
];
const TASK_STATUSES: readonly TaskStatus[] = ['NOT_STARTED', 'STARTED', 'COMPLETED'];
const MILESTONE_KINDS: readonly MilestoneKind[] = ['START', 'FINISH'];
const CONSTRAINT_TYPES: readonly ConstraintType[] = [
  'ASAP', 'ALAP', 'SNET', 'SNLT', 'FNET', 'FNLT', 'MSO', 'MFO',
];

export interface TaskEditPlanEnvironment {
  projectId: string;
  wbsAutoNumber: boolean;
  statusDate?: string;
  plannedDates?: (task: Task) => PlannedProgressDates | undefined;
  deferDurationCompletion?: boolean;
  calendarIds: ReadonlySet<string>;
  effectiveHoursPerDay: number;
  hourMode: boolean;
  workdayDurationMeasure: boolean;
  effectiveCalendar?: WorkCalendar;
  calendarFor?: (calendarId: string | undefined) => WorkCalendar;
  customTaskTypeIds?: ReadonlySet<string>;
  activityCodeTypes: readonly ActivityCodeType[];
  customFieldDefs: readonly CustomFieldDef[];
  contourKeepsWork?: boolean;
  defaultWorkRule?: WorkRule;
  startDrivenByPredecessor?: boolean;
  placementOf?: (taskId: string) => TaskPlacement | null | undefined;
  finishAnchor?: string;
  manualRow?: ResolvedManualRow;
  progressFromRow?: boolean;
}

export interface ResolvedManualRow {
  edits: CellEditIntent[];
  measured?: CellEditIntent;
}

export interface PlannedTaskEdit {
  task: Task;
  changed: boolean;
  timephasedGuidanceLost: boolean;
  scheduleStale: boolean;
  startConstraint?: StartConstraintChange;
  startBlocked?: TaskConstraint;
  manualFinish?: string;
}

interface CellEditEffects {
  startConstraint: boolean;
  startBlocked?: TaskConstraint;
  manualFinish?: string;
}

function failure(
  code: string,
  edit: CellEditIntent,
  value: unknown = edit.value,
): GridResult<never, readonly CellValidationError[]> {
  return {
    ok: false,
    errors: [{
      code,
      messageKey: `taskGrid.validation.${code}`,
      taskId: edit.taskId,
      columnId: edit.columnId,
      value,
    }],
  };
}

function cloneTaskForEdit(task: Task): Task {
  return {
    ...task,
    time: { ...task.time },
    ...(task.activityCodes ? { activityCodes: { ...task.activityCodes } } : {}),
    ...(task.customFields ? { customFields: { ...task.customFields } } : {}),
    ...(task.notes ? { notes: task.notes.map(note => ({ ...note })) } : {}),
    ...(task.constraint ? { constraint: { ...task.constraint } } : {}),
    ...(task.constraint2 ? { constraint2: { ...task.constraint2 } } : {}),
  };
}

function optionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string';
}

function optionalBoolean(value: unknown): value is boolean | undefined {
  return value === undefined || typeof value === 'boolean';
}

function expectedRoute(columnId: string): CellEditIntent['route'] | null {
  if (columnId.startsWith('activity-code:')) return 'activity-code';
  if (columnId.startsWith('custom-field:')) return 'custom-field';
  if (columnId === 'task.status' || columnId.startsWith('task.time.actual')
    || columnId === 'task.time.remainingTime' || columnId === 'task.time.completion') {
    return 'task-progress';
  }
  if (columnId === 'task.isMilestone' || columnId === 'task.milestoneKind'
    || columnId === 'task.mandatory') return 'task-milestone';
  if (columnId.startsWith('task.constraint') || columnId === 'task.deadline') return 'task-constraint';
  if (columnId === 'task.isHammock') return 'task-hammock';
  if (columnId === 'task.calendarId' || columnId.startsWith('task.time.schedule')
    || columnId === 'task.manuallyScheduled'
    || columnId === 'task.time.start' || columnId === 'task.time.finish'
    || columnId === 'task.time.durationType' || columnId === 'task.time.durationUnit') return 'task-schedule';
  if (columnId === 'task.name' || columnId === 'task.description' || columnId === 'task.wbsCode'
    || columnId === 'task.taskType' || columnId === 'task.customTaskTypeId'
    || columnId === 'task.priority' || columnId === 'task.color'
    || columnId === 'task.notes' || columnId === 'task.workRule') {
    return 'task-field';
  }
  return null;
}

function finishDurationEdit(
  task: Task,
  before: TaskTime,
  environment: TaskEditPlanEnvironment,
  edit: CellEditIntent,
): GridResult<boolean, readonly CellValidationError[]> {
  const hoursPerDay = environment.effectiveHoursPerDay;
  const usableHours = Number.isFinite(hoursPerDay) && hoursPerDay > 0;
  routeFixedWorkDurationToHours(task, before, task.time, environment.defaultWorkRule, hoursPerDay);
  const duration = settleEditedDuration(task, before, hoursPerDay, {
    statusDate: environment.statusDate,
    calendar: environment.calendarFor?.(task.calendarId) ?? environment.effectiveCalendar,
    workdayDurationMeasure: environment.workdayDurationMeasure,
    rescaleContours: usableHours,
    keepWork: environment.contourKeepsWork,
    deferCompletion: environment.deferDurationCompletion,
    progressGiven: environment.progressFromRow,
  });
  if (duration.progress?.refused) {
    return failure('durationBelowDoneWork', edit);
  }
  return { ok: true, value: duration.timephasedLost };
}

const LEVELING_GAP_ROUTES: ReadonlySet<CellEditIntent['route']> = new Set([
  'task-schedule', 'task-progress', 'task-milestone', 'task-constraint', 'task-hammock',
]);

function reconcileGridInputFinish(before: Task, next: Task, environment: TaskEditPlanEnvironment): void {
  if (isManuallyScheduled(next)) return;
  const calendar = environment.calendarFor?.(next.calendarId) ?? environment.effectiveCalendar;
  if (calendar) {
    reconcileHourInputFinish(next, hourInputFinishBasis(before), calendar, environment.workdayDurationMeasure === true);
  }
}

function isSchedulingModeEdit(edit: CellEditIntent): boolean {
  return String(edit.columnId) === 'task.manuallyScheduled';
}

function clearScheduleGuidance(task: Task): boolean {
  const clearedWindow = clearTimephasedWindow(task);
  const clearedWalks = timephasedDurationWalksHaveFrozenWork(task) && clearTimephasedDurationWalks(task);
  return clearedWindow || clearedWalks;
}

function applyTaskField(
  task: Task,
  edit: CellEditIntent,
  environment: TaskEditPlanEnvironment,
): GridResult<void, readonly CellValidationError[]> {
  const id = String(edit.columnId);
  if (id === 'task.name') {
    if (typeof edit.value !== 'string' || !edit.value.trim()) return failure('required', edit);
    task.name = edit.value;
  } else if (id === 'task.description') {
    if (typeof edit.value !== 'string') return failure('text', edit);
    task.description = edit.value;
  } else if (id === 'task.wbsCode') {
    if (environment.wbsAutoNumber) return failure('readOnly', edit);
    if (typeof edit.value !== 'string' || !edit.value.trim()) return failure('required', edit);
    task.wbsCode = edit.value;
  } else if (id === 'task.taskType') {
    if (typeof edit.value !== 'string') return failure('enum', edit);
    if (edit.value.startsWith('custom:')) {
      const categoryId = edit.value.slice('custom:'.length);
      if (!environment.customTaskTypeIds?.has(categoryId)) return failure('enum', edit);
      task.taskType = 'USERDEFINED';
      task.customTaskTypeId = categoryId;
    } else if (edit.value === OTHER_CATEGORY) {
      task.taskType = 'USERDEFINED';
      task.customTaskTypeId = undefined;
    } else {
      if (!TASK_TYPES.includes(edit.value as TaskType)) return failure('enum', edit);
      task.taskType = edit.value as TaskType;
      if (task.taskType !== 'USERDEFINED') task.customTaskTypeId = undefined;
    }
  } else if (id === 'task.customTaskTypeId') {
    if (!optionalString(edit.value)) return failure('enum', edit);
    if (edit.value !== undefined && !environment.customTaskTypeIds?.has(edit.value)) {
      return failure('enum', edit);
    }
    task.customTaskTypeId = edit.value;
    if (edit.value !== undefined) task.taskType = 'USERDEFINED';
  } else if (id === 'task.priority') {
    if (!isFiniteNumber(edit.value) || !Number.isInteger(edit.value) || edit.value < 0 || edit.value > 1000) {
      return failure('range', edit);
    }
    task.priority = edit.value;
  } else if (id === 'task.color') {
    if (!optionalString(edit.value)) return failure('color', edit);
    task.color = edit.value;
  } else if (id === 'task.workRule') {
    if (edit.value === undefined || edit.value === '') delete task.workRule;
    else if (typeof edit.value === 'string' && (WORK_RULES as readonly string[]).includes(edit.value)) task.workRule = edit.value as WorkRule;
    else return failure('enum', edit);
  } else if (id === 'task.notes') {
    if (typeof edit.value !== 'string') return failure('text', edit);
    if ((task.notes?.length ?? 0) > 1) return failure('readOnly', edit);
    if (task.notes?.[0]) task.notes[0].text = edit.value;
    else if (edit.value !== '') {
      task.notes = [{ id: `grid-note:${task.id}`, text: edit.value, done: false }];
    }
  } else {
    return failure('plannerNotAvailable', edit);
  }
  return { ok: true, value: undefined };
}

function applyParsedDuration(
  task: Task,
  parsed: ParsedTaskDuration,
  edit: CellEditIntent,
  environment: TaskEditPlanEnvironment,
  timeBefore: TaskTime,
): GridResult<boolean, readonly CellValidationError[]> {
  const before: TaskTriggerFields = { ...task, time: { ...task.time } };
  if (parsed.unit === 'hours') {
    if (!isFiniteNumber(parsed.durationMinutes) || parsed.durationMinutes < 0) return failure('duration', edit);
    if (!Number.isFinite(environment.effectiveHoursPerDay) || environment.effectiveHoursPerDay <= 0) {
      return failure('calendarHours', edit);
    }
    task.time.durationUnit = 'hours';
    task.time.durationMinutes = parsed.durationMinutes;
    task.time.scheduleDuration = parsed.durationMinutes / (environment.effectiveHoursPerDay * 60);
  } else {
    if (!isFiniteNumber(parsed.scheduleDuration) || parsed.scheduleDuration < 0) return failure('duration', edit);
    task.time.durationUnit = 'days';
    task.time.scheduleDuration = parsed.scheduleDuration;
    task.time.durationMinutes = undefined;
  }
  if (!taskTriggerChanges(before, task).timeBase) return { ok: true, value: false };
  return finishDurationEdit(task, timeBefore, environment, edit);
}

function manualDurationForFinish(
  task: Task,
  finish: string,
  calendar: WorkCalendar,
  measure: Pick<TaskEditPlanEnvironment, 'workdayDurationMeasure'>,
): { ok: true; value: ParsedTaskDuration } | { ok: false; code: string } {
  const start = parseInstant(task.time.scheduleStart);
  const end = parseInstant(finish);
  if (!(end.getTime() >= start.getTime())) return { ok: false, code: 'finishBeforeStart' };
  if (task.time.durationType === 'ELAPSEDTIME') {
    const clock = elapsedClockDuration(task, Math.round((end.getTime() - start.getTime()) / 60_000));
    return clock ? { ok: true, value: clock } : { ok: false, code: 'duration' };
  }
  if (end.getTime() > start.getTime()) {
    const measured = durationForFinish(task, task.time.scheduleStart, finish, calendar, measure);
    if (measured.ok || measured.code !== 'finishBeforeStart') return measured;
  }
  return task.time.durationUnit === 'hours'
    ? { ok: true, value: { unit: 'hours', durationMinutes: 0, explicitUnit: true } }
    : { ok: true, value: { unit: 'days', scheduleDuration: 0, explicitUnit: true } };
}

const MANUAL_FINISH_COLUMNS: ReadonlySet<string> = new Set(['task.time.finish', 'task.time.scheduleFinish']);

function isManualFinishEdit(edit: CellEditIntent): boolean {
  return MANUAL_FINISH_COLUMNS.has(String(edit.columnId));
}

function shownFinishOfColumn(task: Task, edit: CellEditIntent): string {
  return String(edit.columnId) === 'task.time.finish' ? shownFinish(task) : task.time.scheduleFinish;
}

const MOVES_MANUAL_FINISH: ReadonlySet<string> = new Set([
  'task.time.start', 'task.time.scheduleStart', 'task.time.scheduleDuration', 'task.time.durationType', 'task.calendarId',
]);

export function movesManualFinish(columnId: string): boolean {
  return MOVES_MANUAL_FINISH.has(columnId);
}

export function manualModeOf(edit: CellEditIntent): boolean | null {
  return optionalBoolean(edit.value) ? edit.value === true : null;
}

function reopensTask(edit: CellEditIntent): boolean {
  const id = String(edit.columnId);
  return edit.route === 'task-progress' && (
    (id === 'task.time.completion' && isFiniteNumber(edit.value) && edit.value < 1)
    || (id === 'task.time.actualFinish' && (edit.value === undefined || edit.value === '')));
}

export function resolveManualRow(before: Task, edits: readonly CellEditIntent[]): ResolvedManualRow {
  const mode = edits.filter(edit => String(edit.columnId) === 'task.manuallyScheduled' && manualModeOf(edit) !== null).pop();
  const manual = mode ? manualModeOf(mode) === true : isManuallyScheduled(before);
  const complete = !!before.time.actualFinish || isPinnedComplete(before.time);
  if (!manual || (complete && !edits.some(reopensTask))) return { edits: [...edits] };
  const finishes = edits.filter(edit => isManualFinishEdit(edit) && typeof edit.value === 'string');
  if (finishes.length === 0) return { edits: [...edits] };
  const changing = finishes.filter(edit => edit.value !== shownFinishOfColumn(before, edit));
  const measured = changing.length > 0 ? changing[changing.length - 1]
    : edits.some(edit => movesManualFinish(String(edit.columnId))) ? finishes[finishes.length - 1] : undefined;
  const rest = edits.filter(edit => !finishes.includes(edit)
    && !(measured && (String(edit.columnId) === 'task.time.scheduleDuration' || edit.route === 'task-progress')));
  return measured
    ? { edits: [...rest, measured, ...edits.filter(edit => edit.route === 'task-progress')], measured }
    : { edits: rest };
}

function applyManualFinish(
  task: Task,
  edit: CellEditIntent,
  environment: TaskEditPlanEnvironment,
  effects: CellEditEffects,
  timeBefore: TaskTime,
): GridResult<boolean, readonly CellValidationError[]> {
  if (!optionalString(edit.value)) return failure('date', edit);
  if (edit.value === undefined) return failure('required', edit);
  const finish = edit.value;
  if (isZeroDurationMilestone(task) || (task.splitGaps?.length ?? 0) > 0) return failure('finishFromDuration', edit);
  if (!environment.effectiveCalendar) return failure('calendarNotFound', edit);
  const duration = manualDurationForFinish(task, finish, environment.effectiveCalendar, environment);
  if (!duration.ok) return failure(duration.code, edit);
  const measured = applyParsedDuration(task, duration.value, edit, environment, timeBefore);
  if (!measured.ok) return measured;
  const lost = task.time.scheduleFinish !== finish && clearScheduleGuidance(task);
  task.time.scheduleFinish = finish;
  effects.manualFinish = finish;
  return { ok: true, value: measured.value || lost };
}

function durationForFinish(
  task: Task,
  startIso: string,
  finish: string,
  calendar: WorkCalendar,
  measure: Pick<TaskEditPlanEnvironment, 'workdayDurationMeasure'>,
): { ok: true; value: ParsedTaskDuration } | { ok: false; code: string } {
  if (task.time.durationUnit === 'hours') {
    const engine = new CalendarEngine(calendarForEngine(calendar));
    if (!engine.isHourMode) return { ok: false, code: 'calendarHours' };
    const start = parseInstant(startIso);
    const end = parseInstant(finish);
    if (!(end.getTime() > start.getTime())) return { ok: false, code: 'finishBeforeStart' };
    return { ok: true, value: { unit: 'hours', durationMinutes: engine.workMinutesBetween(start, end), explicitUnit: true } };
  }
  const engine = new CalendarEngine(calendarForEngine(calendar));
  if (engine.isHourMode && startIso.includes('T') && finish.includes('T')) {
    const start = parseInstant(startIso);
    const end = parseInstant(finish);
    if (!(end.getTime() > start.getTime())) return { ok: false, code: 'finishBeforeStart' };
    const dayMeasure = taskCountsInWorkdays(
      { time: { durationUnit: 'days', durationType: task.time.durationType } }, measure,
    );
    const days = dayMeasure
      ? engine.measuredWorkdaysBetween(start, end)
      : engine.workMinutesBetween(start, end) / (engine.hoursPerDay * 60);
    if (!(days > 0)) return { ok: false, code: 'finishBeforeStart' };
    return { ok: true, value: { unit: 'days', scheduleDuration: Number(days.toFixed(6)), explicitUnit: true } };
  }
  const start = parseDate(dayOf(startIso));
  const end = parseDate(dayOf(finish));
  if (!(end.getTime() >= start.getTime())) return { ok: false, code: 'finishBeforeStart' };
  const days = new CalendarEngine(calendar).workDaysBetween(start, end);
  return { ok: true, value: { unit: 'days', scheduleDuration: Math.max(1, days), explicitUnit: true } };
}

function applyTypedStart(
  task: Task,
  start: string,
  environment: TaskEditPlanEnvironment,
  effects: CellEditEffects,
): boolean {
  const driven = environment.startDrivenByPredecessor === true;
  const blocking = constraintBlockingStart(task, driven);
  if (blocking) {
    effects.startBlocked = blocking;
    return false;
  }
  const snet = startConstraintAfterEdit(task, start, driven);
  task.time.scheduleStart = start;
  const lost = applyTimephasedStartEdit(task);
  if (snet) {
    task.constraint = snet.constraint;
    effects.startConstraint = true;
  }
  return lost;
}

function applyScheduleEdit(
  task: Task,
  edit: CellEditIntent,
  environment: TaskEditPlanEnvironment,
  effects: CellEditEffects,
): GridResult<boolean, readonly CellValidationError[]> {
  const id = String(edit.columnId);
  let lost = false;
  const timeBefore: TaskTime = { ...task.time };
  if (id === 'task.time.durationType') {
    if (edit.value !== 'WORKTIME' && edit.value !== 'ELAPSEDTIME') return failure('enum', edit);
    if (task.time.durationType !== edit.value) {
      task.time.durationType = edit.value;
      lost = clearScheduleGuidance(task);
    }
  } else if (id === 'task.time.durationUnit') {
    if (edit.value !== 'days' && edit.value !== 'hours') return failure('enum', edit);
    const target = edit.value as TaskDurationUnit;
    if (target === task.time.durationUnit) return { ok: true, value: false };
    if (target === 'days' && workRuleApplies(task)
      && effectiveWorkRule(task, environment.defaultWorkRule) === 'FIXED_WORK') return failure('fixedWorkIsHours', edit);
    if (!environment.effectiveCalendar) return failure('calendarNotFound', edit);
    if (target === 'hours' && !(Number.isFinite(environment.effectiveHoursPerDay) && environment.effectiveHoursPerDay > 0)) {
      return failure('calendarHours', edit);
    }
    const placement = environment.placementOf?.(task.id);
    if (placement === null && conversionNeedsPlacement(task, environment.effectiveCalendar, environment)) {
      return failure('durationConversionNeedsCalculation', edit);
    }
    const conversion = convertTaskDurationUnit(task, target, environment.effectiveCalendar, environment, placement ?? undefined);
    if (!conversion) return failure('durationConversionNotExact', edit);
    lost = applyTaskUnitConversion(task, conversion, environment.calendarFor?.(task.calendarId) ?? environment.effectiveCalendar);
  } else if (id === 'task.time.scheduleDuration') {
    if (edit.value && typeof edit.value === 'object' && 'unit' in edit.value) {
      return applyParsedDuration(task, edit.value as ParsedTaskDuration, edit, environment, timeBefore);
    }
    if (!isFiniteNumber(edit.value) || edit.value < 0) return failure('duration', edit);
    if (task.isHammock) return failure('readOnly', edit);
    if (task.time.durationType === 'ELAPSEDTIME') {
      const clock = elapsedClockDuration(task, edit.value);
      if (!clock) return failure('duration', edit);
      return applyParsedDuration(task, clock, edit, environment, timeBefore);
    }
    const hoursPerDay = environment.effectiveHoursPerDay;
    if (!Number.isFinite(hoursPerDay) || hoursPerDay <= 0) return failure('calendarHours', edit);
    const days = edit.value / (hoursPerDay * 60);
    const writeMinutes = minuteAxis(task, environment);
    if (task.time.scheduleDuration !== days
      || (writeMinutes ? task.time.durationMinutes !== edit.value : task.time.durationMinutes !== undefined)) {
      task.time.scheduleDuration = days;
      if (writeMinutes) task.time.durationMinutes = edit.value;
      else delete task.time.durationMinutes;
      const finished = finishDurationEdit(task, timeBefore, environment, edit);
      if (!finished.ok) return finished;
      lost = finished.value;
    }
  } else if (id === 'task.time.start') {
    if (!optionalString(edit.value)) return failure('date', edit);
    if (edit.value === undefined) return failure('required', edit);
    if (edit.value === shownStart(task)) return { ok: true, value: false };
    if (startIsActual(task)) return failure('startIsActual', edit);
    const anchor = startAnchorAfterEdit(task, edit.value);
    if (anchor !== undefined) lost = applyTypedStart(task, anchor, environment, effects);
  } else if (edit === environment.manualRow?.measured) {
    return applyManualFinish(task, edit, environment, effects, timeBefore);
  } else if (id === 'task.time.finish' && !isManuallyScheduled(task)) {
    if (!optionalString(edit.value)) return failure('date', edit);
    if (edit.value === undefined) return failure('required', edit);
    const typedStart = environment.finishAnchor;
    if (typedStart === undefined && edit.value === shownFinish(task)) return { ok: true, value: false };
    if (finishIsActual(task)) return failure('finishIsActual', edit);
    const start = typedStart ?? shownStart(task);
    if (dayOf(edit.value) < dayOf(start)) return failure('finishBeforeStart', edit);
    if (isPinnedComplete(task.time)) return failure('finishIsActual', edit);
    if (isZeroDurationMilestone(task) || task.time.durationType === 'ELAPSEDTIME'
      || (task.splitGaps?.length ?? 0) > 0) return failure('finishFromDuration', edit);
    if (!environment.effectiveCalendar) return failure('calendarNotFound', edit);
    const duration = durationForFinish(task, start, edit.value, environment.effectiveCalendar, environment);
    if (!duration.ok) return failure(duration.code, edit);
    return applyParsedDuration(task, duration.value, edit, environment, timeBefore);
  } else if (id === 'task.time.finish') {
    if (!optionalString(edit.value)) return failure('date', edit);
    if (edit.value === undefined) return failure('required', edit);
    if (finishIsActual(task)) return failure('finishIsActual', edit);
    if (task.time.scheduleFinish !== edit.value) {
      task.time.scheduleFinish = edit.value;
      lost = clearScheduleGuidance(task);
    }
  } else if (id === 'task.time.scheduleStart' || id === 'task.time.scheduleFinish') {
    if (!optionalString(edit.value)) return failure('date', edit);
    const key = id === 'task.time.scheduleStart' ? 'scheduleStart' : 'scheduleFinish';
    if (edit.value === undefined) return failure('required', edit);
    if (task.time[key] !== edit.value) {
      if (key === 'scheduleStart') lost = applyTypedStart(task, edit.value, environment, effects);
      else {
        task.time[key] = edit.value;
        lost = clearScheduleGuidance(task);
      }
    }
  } else if (id === 'task.manuallyScheduled') {
    const manual = manualModeOf(edit);
    if (manual === null) return failure('boolean', edit);
    const refusal = manualSchedulingRefusal(task, manual);
    if (refusal) return failure(MANUAL_SCHEDULING_REFUSAL_CODES[refusal], edit);
    applyManualScheduling(task, manual);
    return { ok: true, value: false };
  } else if (id === 'task.calendarId') {
    if (!optionalString(edit.value)) return failure('calendar', edit);
    if (edit.value !== undefined && !environment.calendarIds.has(edit.value)) {
      return failure('calendarNotFound', edit);
    }
    if (task.calendarId !== edit.value) {
      task.calendarId = edit.value;
      lost = invalidateForCalendarChange(task);
    }
  } else {
    return failure('plannerNotAvailable', edit);
  }
  return { ok: true, value: lost };
}

function applyMilestoneEdit(
  task: Task,
  edit: CellEditIntent,
  environment: TaskEditPlanEnvironment,
): GridResult<boolean, readonly CellValidationError[]> {
  const id = String(edit.columnId);
  let scheduleChanged = false;
  const timeBefore: TaskTime = { ...task.time };
  if (id === 'task.isMilestone') {
    if (typeof edit.value !== 'boolean') return failure('boolean', edit);
    if (task.isMilestone !== edit.value) {
      if (edit.value && milestoneRefusal({ hasChildren: isSummaryTask(task), hasAssignments: false })) {
        return failure('milestoneUnavailable', edit);
      }
      const transition = taskMilestoneTransition(task, edit.value);
      scheduleChanged = transition.time !== undefined
        && (task.time.scheduleDuration !== transition.time.scheduleDuration
          || task.time.durationMinutes !== transition.time.durationMinutes);
      const { time, ...fields } = transition;
      Object.assign(task, fields);
      if (time) task.time = time;
    }
  } else if (id === 'task.milestoneKind') {
    if (!task.isMilestone) return failure('milestoneRequired', edit);
    if (edit.value !== undefined
      && (typeof edit.value !== 'string' || !MILESTONE_KINDS.includes(edit.value as MilestoneKind))) {
      return failure('enum', edit);
    }
    task.milestoneKind = edit.value as MilestoneKind | undefined;
  } else if (id === 'task.mandatory') {
    if (!task.isMilestone) return failure('milestoneRequired', edit);
    if (!optionalBoolean(edit.value)) return failure('boolean', edit);
    task.mandatory = edit.value || undefined;
  } else {
    return failure('plannerNotAvailable', edit);
  }
  return scheduleChanged ? finishDurationEdit(task, timeBefore, environment, edit) : { ok: true, value: false };
}

function applyStatus(
  task: Task, status: TaskStatus, statusDate: string | undefined, calendar?: WorkCalendar, planned?: PlannedProgressDates,
): void {
  if (status === 'NOT_STARTED') {
    task.time.completion = 0;
    task.time.actualStart = undefined;
    task.time.actualFinish = undefined;
  } else if (status === 'STARTED') {
    if (task.time.completion >= 1) task.time.completion = 0;
    task.time.actualFinish = undefined;
    fillMissingActualStart(task, statusDate, calendar);
  } else {
    task.time.completion = 1;
    fillMissingActualStart(task, statusDate, calendar, planned);
  }
}

function minuteAxis(task: Task, environment: TaskEditPlanEnvironment): boolean {
  return environment.hourMode || task.time.durationUnit === 'hours';
}

function completionFromDuration(
  task: Task,
  minutes: number,
  remaining: boolean,
  environment: TaskEditPlanEnvironment,
): number {
  const hoursPerDay = durationHoursPerDay(task, environment.effectiveHoursPerDay);
  const inMinutes = minuteAxis(task, environment);
  const total = inMinutes
    ? task.time.durationMinutes ?? task.time.scheduleDuration * hoursPerDay * 60
    : task.time.scheduleDuration;
  if (!(total > 0)) return 1;
  const own = (inMinutes ? minutes : minutes / (hoursPerDay * 60)) / total;
  return clamp(remaining ? 1 - own : own, 0, 1);
}

function writeRemaining(task: Task, minutes: number | undefined, environment: TaskEditPlanEnvironment): void {
  task.time.remainingTime = minutes === undefined ? undefined : minutes / (durationHoursPerDay(task, environment.effectiveHoursPerDay) * 60);
  task.time.remainingMinutes = minuteAxis(task, environment) && minutes !== undefined ? minutes : undefined;
}

function applyProgressEdit(
  task: Task,
  edit: CellEditIntent,
  environment: TaskEditPlanEnvironment,
): GridResult<void, readonly CellValidationError[]> {
  const calendar = environment.calendarFor?.(task.calendarId) ?? environment.effectiveCalendar;
  if (edit.columnId === 'task.time.actualStart' || edit.columnId === 'task.time.actualFinish') {
    const field = edit.columnId === 'task.time.actualFinish' ? 'actualFinish' : 'actualStart';
    if (optionalString(edit.value)) edit = {
      ...edit, value: normalizeActualDate(task, field, edit.value, environment.statusDate, calendar),
    };
  }
  const id = String(edit.columnId);
  let planned: PlannedProgressDates | undefined;
  if (id === 'task.status') {
    if (typeof edit.value !== 'string' || !TASK_STATUSES.includes(edit.value as TaskStatus)) {
      return failure('enum', edit);
    }
    if (edit.value === 'COMPLETED') planned = datesForProgress(task, 1, environment.plannedDates);
    applyStatus(task, edit.value as TaskStatus, environment.statusDate, calendar, planned);
  } else if (id === 'task.time.completion') {
    if (!isFiniteNumber(edit.value) || edit.value < 0 || edit.value > 1) return failure('percentage', edit);
    planned = datesForProgress(task, edit.value, environment.plannedDates);
    applyCompletionEdit(task, edit.value, environment.statusDate, calendar, planned);
  } else if (id === 'task.time.actualStart' || id === 'task.time.actualFinish') {
    if (!optionalString(edit.value)) return failure('date', edit);
    if (edit.value && environment.statusDate
      && isTaskActualPastStatusDate(task, edit.columnId === 'task.time.actualFinish' ? 'actualFinish' : 'actualStart',
        edit.value, environment.statusDate, calendar)) {
      return failure('actualAfterStatusDate', edit);
    }
    const field = id === 'task.time.actualFinish' ? 'actualFinish' : 'actualStart';
    const actuals = { actualStart: task.time.actualStart, actualFinish: task.time.actualFinish, [field]: edit.value || undefined };
    keepMilestoneOnOneMoment(task, actuals, { actualStart: field === 'actualStart', actualFinish: field === 'actualFinish' });
    Object.assign(task.time, actuals);
    if (field === 'actualFinish' && !edit.value && task.time.completion >= 1) task.time.completion = 0;
    if (task.time.actualStart && task.time.actualFinish
      && parseInstant(task.time.actualFinish).getTime() < parseInstant(task.time.actualStart).getTime()) {
      return failure('actualFinishBeforeStart', edit);
    }
  } else if (id === 'task.time.actualDuration' || id === 'task.time.remainingTime') {
    if (edit.value !== undefined && (!isFiniteNumber(edit.value) || edit.value < 0)) {
      return failure('duration', edit);
    }
    if (!Number.isFinite(environment.effectiveHoursPerDay) || environment.effectiveHoursPerDay <= 0) {
      return failure('calendarHours', edit);
    }
    const hoursPerDay = durationHoursPerDay(task, environment.effectiveHoursPerDay);
    const remaining = id === 'task.time.remainingTime';
    if (edit.value === undefined) {
      if (remaining) writeRemaining(task, undefined, environment);
      else task.time.actualDuration = undefined;
    } else {
      if (remaining) writeRemaining(task, edit.value, environment);
      else task.time.actualDuration = edit.value / (hoursPerDay * 60);
      const completion = completionFromDuration(task, edit.value, remaining, environment);
      if (completion >= 1) planned = datesForProgress(task, completion, environment.plannedDates);
      applyCompletionEdit(task, completion, environment.statusDate, calendar, planned);
    }
  } else {
    return failure('plannerNotAvailable', edit);
  }
  applyProgressInvariants(task, environment.statusDate, calendar, planned);
  if (id === 'task.time.remainingTime' && edit.value !== undefined) writeRemaining(task, edit.value as number, environment);
  return { ok: true, value: undefined };
}

function applyHammockChoice(task: Task, hammock: boolean): boolean {
  if (hammock && (task.isMilestone || task.childIds.length > 0)) return false;
  task.isHammock = hammock || undefined;
  if (hammock) applyManualScheduling(task, false);
  return true;
}

export interface WritabilityControllerEdit {
  columnId: TaskColumnId;
  value: unknown;
}

function withWritabilityControllerEdit(task: Task, edit: WritabilityControllerEdit): Task | null {
  const next = cloneTaskForEdit(task);
  const id = String(edit.columnId);
  if (id === 'task.isMilestone') {
    if (typeof edit.value !== 'boolean' || task.isMilestone === edit.value) return null;
    if (edit.value && milestoneRefusal({ hasChildren: isSummaryTask(task), hasAssignments: false })) return null;
    const { time, ...fields } = taskMilestoneTransition(task, edit.value);
    Object.assign(next, fields);
    if (time) next.time = time;
    return next;
  }
  if (id === 'task.isHammock') return typeof edit.value === 'boolean' && applyHammockChoice(next, edit.value) ? next : null;
  if (id === 'task.manuallyScheduled') {
    if (!optionalBoolean(edit.value) || manualSchedulingRefusal(task, edit.value === true)) return null;
    applyManualScheduling(next, edit.value === true);
    return next;
  }
  if (id === 'task.constraint.type' || id === 'task.constraint2.type') {
    const intent: CellEditIntent = {
      kind: 'cell-edit', taskId: task.id, columnId: edit.columnId, route: 'task-constraint', value: edit.value,
    };
    return nextConstraintType(next, intent, id === 'task.constraint2.type').ok ? next : null;
  }
  return null;
}

export function writabilityControllerStates(task: Task, edits: readonly WritabilityControllerEdit[]): Task[] {
  const isConstraint = (edit: WritabilityControllerEdit) => String(edit.columnId).startsWith('task.constraint');
  const states = [task];
  for (const edit of [...edits.filter(edit => !isConstraint(edit)), ...edits.filter(isConstraint)]) {
    const next = withWritabilityControllerEdit(states[states.length - 1], edit);
    if (next) states.push(next);
  }
  return states;
}

function nextConstraintType(
  task: Task,
  edit: CellEditIntent,
  secondary: boolean,
): GridResult<void, readonly CellValidationError[]> {
  if (edit.value !== undefined
    && (typeof edit.value !== 'string' || !CONSTRAINT_TYPES.includes(edit.value as ConstraintType))) {
    return failure('enum', edit);
  }
  const value = edit.value as ConstraintType | undefined;
  if (secondary) {
    task.constraint2 = value === undefined
      ? undefined
      : { type: value, date: task.constraint2?.date ?? task.time.scheduleStart };
  } else {
    const hard = value === 'MSO' || value === 'MFO' ? task.constraint?.hard : undefined;
    const next = value === undefined
      ? undefined
      : { type: value, date: task.constraint?.date ?? task.time.scheduleStart, hard };
    Object.assign(task, withPrimaryConstraint(next, task.constraint2));
  }
  return { ok: true, value: undefined };
}

function applyConstraintEdit(
  task: Task,
  edit: CellEditIntent,
  validatePair = true,
): GridResult<void, readonly CellValidationError[]> {
  const id = String(edit.columnId);
  let result: GridResult<void, readonly CellValidationError[]> = { ok: true, value: undefined };
  if (id === 'task.constraint.type') result = nextConstraintType(task, edit, false);
  else if (id === 'task.constraint2.type') result = nextConstraintType(task, edit, true);
  else if (id === 'task.constraint.date') {
    if (!task.constraint || task.constraint.type === 'ASAP' || task.constraint.type === 'ALAP') {
      return failure('constraintDateUnavailable', edit);
    }
    if (!optionalString(edit.value) || edit.value === undefined) return failure('required', edit);
    task.constraint.date = edit.value;
  } else if (id === 'task.constraint2.date') {
    if (!task.constraint2) return failure('constraintDateUnavailable', edit);
    if (!optionalString(edit.value) || edit.value === undefined) return failure('required', edit);
    task.constraint2.date = edit.value;
  } else if (id === 'task.constraint.hard') {
    if (typeof edit.value !== 'boolean') return failure('boolean', edit);
    if (!task.constraint || (task.constraint.type !== 'MSO' && task.constraint.type !== 'MFO')) {
      return failure('constraintHardUnavailable', edit);
    }
    task.constraint.hard = edit.value || undefined;
  } else if (id === 'task.deadline') {
    if (!optionalString(edit.value)) return failure('date', edit);
    task.deadline = edit.value;
  } else return failure('plannerNotAvailable', edit);
  if (!result.ok) return result;
  if (validatePair) {
    const pair = validateConstraintPair(task.constraint, task.constraint2);
    if (!pair.ok) return failure(`constraintPair.${pair.issues[0]}`, edit, pair.issues);
  }
  return { ok: true, value: undefined };
}

function applyProgressEdits(
  task: Task,
  edits: readonly CellEditIntent[],
  environment: TaskEditPlanEnvironment,
  beforeDuration: TaskTime,
): GridResult<void, readonly CellValidationError[]> {
  const calendar = environment.calendarFor?.(task.calendarId) ?? environment.effectiveCalendar;
  edits = edits.map(edit => {
    if ((edit.columnId === 'task.time.actualStart' || edit.columnId === 'task.time.actualFinish')
      && optionalString(edit.value)) return {
      ...edit, value: normalizeActualDate(task,
        edit.columnId === 'task.time.actualFinish' ? 'actualFinish' : 'actualStart',
        edit.value, environment.statusDate, calendar),
    };
    return edit;
  });
  const byId = new Map(edits.map(edit => [String(edit.columnId), edit] as const));
  const first = edits[0]!;
  const statusEdit = byId.get('task.status');
  const completionEdit = byId.get('task.time.completion');
  const actualStartEdit = byId.get('task.time.actualStart');
  const actualFinishEdit = byId.get('task.time.actualFinish');
  const actualDurationEdit = byId.get('task.time.actualDuration');
  const remainingEdit = byId.get('task.time.remainingTime');

  if (statusEdit && (typeof statusEdit.value !== 'string'
    || !TASK_STATUSES.includes(statusEdit.value as TaskStatus))) return failure('enum', statusEdit);
  if (completionEdit && (!isFiniteNumber(completionEdit.value)
    || completionEdit.value < 0 || completionEdit.value > 1)) return failure('percentage', completionEdit);
  for (const edit of [actualStartEdit, actualFinishEdit]) {
    if (!edit) continue;
    if (!optionalString(edit.value)) return failure('date', edit);
    if (edit.value && environment.statusDate && isTaskActualPastStatusDate(task,
        edit.columnId === 'task.time.actualFinish' ? 'actualFinish' : 'actualStart', edit.value, environment.statusDate, calendar)) {
      return failure('actualAfterStatusDate', edit);
    }
  }
  for (const edit of [actualDurationEdit, remainingEdit]) {
    if (edit && edit.value !== undefined && (!isFiniteNumber(edit.value) || edit.value < 0)) {
      return failure('duration', edit);
    }
  }
  if ((actualDurationEdit || remainingEdit)
    && (!Number.isFinite(environment.effectiveHoursPerDay) || environment.effectiveHoursPerDay <= 0)) {
    return failure('calendarHours', actualDurationEdit ?? remainingEdit ?? first);
  }

  let desiredCompletion = completionEdit ? completionEdit.value as number : undefined;
  const derivedCompletions: number[] = [];
  if (actualDurationEdit?.value !== undefined) {
    derivedCompletions.push(completionFromDuration(task, actualDurationEdit.value as number, false, environment));
  }
  if (remainingEdit?.value !== undefined) {
    derivedCompletions.push(completionFromDuration(task, remainingEdit.value as number, true, environment));
  }
  if (derivedCompletions.some(value => Math.abs(value - derivedCompletions[0]!) > 1e-9)
    || (desiredCompletion !== undefined
      && derivedCompletions.some(value => Math.abs(value - desiredCompletion!) > 1e-9))) {
    return failure('conflictingProgressInputs', completionEdit ?? actualDurationEdit ?? remainingEdit ?? first);
  }
  desiredCompletion ??= derivedCompletions[0];

  const desiredStatus = statusEdit?.value as TaskStatus | undefined;
  let desiredActualStart = actualStartEdit ? (actualStartEdit.value as string | undefined) || undefined : task.time.actualStart;
  let desiredActualFinish = actualFinishEdit ? (actualFinishEdit.value as string | undefined) || undefined : task.time.actualFinish;
  if (actualFinishEdit && !desiredActualFinish && desiredCompletion === undefined
    && desiredStatus === undefined && task.time.completion >= 1) {
    desiredCompletion = 0;
  }
  if (!actualFinishEdit && ((desiredCompletion !== undefined && desiredCompletion < 1)
    || desiredStatus === 'STARTED' || desiredStatus === 'NOT_STARTED')) {
    desiredActualFinish = undefined;
  }
  if (!actualStartEdit && desiredStatus === 'NOT_STARTED') desiredActualStart = undefined;
  if (desiredActualFinish) {
    if ((desiredCompletion !== undefined && desiredCompletion !== 1)
      || (desiredStatus !== undefined && desiredStatus !== 'COMPLETED')) {
      return failure('conflictingProgressInputs', actualFinishEdit ?? completionEdit ?? statusEdit ?? first);
    }
    desiredCompletion = 1;
  }
  if (desiredStatus === 'COMPLETED') {
    if ((desiredCompletion !== undefined && desiredCompletion !== 1)
      || (actualFinishEdit && !desiredActualFinish)) {
      return failure('conflictingProgressInputs', statusEdit!);
    }
    desiredCompletion = 1;
  } else if (desiredStatus === 'NOT_STARTED') {
    if ((desiredCompletion !== undefined && desiredCompletion !== 0)
      || (actualStartEdit && !!desiredActualStart) || (actualFinishEdit && !!desiredActualFinish)) {
      return failure('conflictingProgressInputs', statusEdit!);
    }
    desiredCompletion = 0;
  } else if (desiredStatus === 'STARTED') {
    if ((desiredCompletion !== undefined && desiredCompletion >= 1) || desiredActualFinish) {
      return failure('conflictingProgressInputs', statusEdit!);
    }
    desiredCompletion ??= task.time.completion >= 1 ? 0 : task.time.completion;
  }
  const desiredActuals = { actualStart: desiredActualStart, actualFinish: desiredActualFinish };
  keepMilestoneOnOneMoment(task, desiredActuals, { actualStart: !!actualStartEdit, actualFinish: !!actualFinishEdit });
  ({ actualStart: desiredActualStart, actualFinish: desiredActualFinish } = desiredActuals);
  if (desiredActualStart && desiredActualFinish
    && parseInstant(desiredActualFinish).getTime() < parseInstant(desiredActualStart).getTime()) {
    return failure('actualFinishBeforeStart', actualFinishEdit ?? actualStartEdit ?? first);
  }

  if (actualDurationEdit) {
    task.time.actualDuration = actualDurationEdit.value === undefined
      ? undefined
      : (actualDurationEdit.value as number) / (durationHoursPerDay(task, environment.effectiveHoursPerDay) * 60);
  }
  if (remainingEdit) writeRemaining(task, remainingEdit.value as number | undefined, environment);
  task.time.actualStart = desiredActualStart;
  task.time.actualFinish = desiredActualFinish;
  if (desiredCompletion !== undefined) {
    task.time.completion = desiredCompletion;
    if (desiredCompletion < 1 && !actualFinishEdit) task.time.actualFinish = undefined;
  }
  if (desiredStatus === 'NOT_STARTED') {
    task.time.actualStart = undefined;
    task.time.actualFinish = undefined;
  } else if (desiredStatus === 'STARTED') {
    task.time.actualFinish = undefined;
  }
  const afterDuration = task.time.completion >= 1 && !task.time.actualFinish
    ? durationCompletionDates(task, beforeDuration, calendar, environment.workdayDurationMeasure) : undefined;
  const planned = afterDuration ?? (completionEdit || desiredCompletion === 1
    ? datesForProgress(task, task.time.completion, environment.plannedDates)
    : undefined);
  if ((desiredCompletion ?? 0) > 0 || desiredStatus === 'STARTED') {
    fillMissingActualStart(task, environment.statusDate, calendar, planned);
  }
  applyProgressInvariants(task, environment.statusDate, calendar, planned);
  if (remainingEdit) writeRemaining(task, remainingEdit.value as number | undefined, environment);
  if (desiredStatus !== undefined && task.status !== desiredStatus) {
    return failure('conflictingProgressInputs', statusEdit!);
  }
  return { ok: true, value: undefined };
}

function applyDynamicEdit(
  task: Task,
  edit: CellEditIntent,
  environment: TaskEditPlanEnvironment,
): GridResult<void, readonly CellValidationError[]> {
  const decoded = decodeDynamicTaskColumnId(String(edit.columnId));
  if (!decoded || decoded.projectId !== environment.projectId) return failure('projectMismatch', edit);
  if (decoded.kind === 'activity-code') {
    if (edit.route !== 'activity-code') return failure('routeMismatch', edit);
    const type = environment.activityCodeTypes.find(candidate => candidate.id === decoded.typeId);
    if (!type) return failure('activityCodeTypeNotFound', edit);
    if (edit.value !== undefined
      && (typeof edit.value !== 'string' || !type.values.some(value => value.id === edit.value))) {
      return failure('activityCode', edit);
    }
    assignTaskActivityCode(task, decoded.typeId, edit.value);
    return { ok: true, value: undefined };
  }
  if (decoded.kind === 'custom-field') {
    if (edit.route !== 'custom-field') return failure('routeMismatch', edit);
    const def = environment.customFieldDefs.find(candidate => candidate.id === decoded.defId);
    if (!def) return failure('customFieldNotFound', edit);
    if (!validCustomFieldValue(def, edit.value)) return failure('customFieldType', edit);
    assignTaskCustomField(task, decoded.defId, edit.value as CustomFieldValue | undefined);
    return { ok: true, value: undefined };
  }
  return failure('readOnly', edit);
}

function validCustomFieldValue(def: CustomFieldDef, value: unknown): boolean {
  if (value === undefined) return true;
  if (def.type === 'text' || def.type === 'date') return typeof value === 'string';
  if (def.type === 'boolean') return typeof value === 'boolean';
  if (def.type === 'integer') return isFiniteNumber(value) && Number.isInteger(value);
  return isFiniteNumber(value);
}

function applyOneCellEdit(
  task: Task,
  edit: CellEditIntent,
  environment: TaskEditPlanEnvironment,
  reconcileFinish = true,
): GridResult<
  Omit<PlannedTaskEdit, 'changed' | 'startConstraint'> & { startConstraintTouched: boolean },
  readonly CellValidationError[]
> {
  if (task.id !== edit.taskId) return failure('taskMismatch', edit);
  const id = String(edit.columnId);
  const expected = expectedRoute(id);
  if (!expected) return failure('plannerNotAvailable', edit);
  if (expected !== edit.route) return failure('routeMismatch', edit);
  if (edit.route === 'task-progress' && task.childIds.length > 0) return failure('summaryProgress', edit);
  const next = cloneTaskForEdit(task);
  let result: GridResult<unknown, readonly CellValidationError[]>;
  let timephasedGuidanceLost = false;
  const effects: CellEditEffects = { startConstraint: false };
  if (edit.route === 'task-field') result = applyTaskField(next, edit, environment);
  else if (edit.route === 'task-schedule') {
    const scheduleResult = applyScheduleEdit(next, edit, environment, effects);
    result = scheduleResult;
    if (scheduleResult.ok) timephasedGuidanceLost = scheduleResult.value;
  } else if (edit.route === 'task-milestone') {
    const milestoneResult = applyMilestoneEdit(next, edit, environment);
    result = milestoneResult;
    if (milestoneResult.ok) timephasedGuidanceLost = milestoneResult.value;
  } else if (edit.route === 'task-progress') result = applyProgressEdit(next, edit, environment);
  else if (edit.route === 'task-constraint') result = applyConstraintEdit(next, edit);
  else if (edit.route === 'task-hammock') {
    if (typeof edit.value !== 'boolean') result = failure('boolean', edit);
    else if (!applyHammockChoice(next, edit.value)) result = failure('hammockUnavailable', edit);
    else result = { ok: true, value: undefined };
  } else result = applyDynamicEdit(next, edit, environment);
  if (!result.ok) return result;
  if (edit.route === 'task-progress') rememberProgressBeforeRecalculation(task, next);
  if (LEVELING_GAP_ROUTES.has(edit.route) && !isSchedulingModeEdit(edit) && !sameValue(task, next)) clearLevelingGaps(next);
  if (reconcileFinish) reconcileGridInputFinish(task, next, environment);
  const scheduleStale = edit.route === 'task-schedule'
    || edit.route === 'task-progress'
    || edit.route === 'task-milestone'
    || edit.route === 'task-constraint'
    || edit.route === 'task-hammock'
    || String(edit.columnId) === 'task.priority';
  return {
    ok: true,
    value: {
      task: next, timephasedGuidanceLost, scheduleStale,
      startConstraintTouched: effects.startConstraint, startBlocked: effects.startBlocked,
      ...(effects.manualFinish !== undefined ? { manualFinish: effects.manualFinish } : {}),
    },
  };
}

function startConstraintChangeOf(before: Task, touched: boolean): StartConstraintChange | undefined {
  if (!touched) return undefined;
  return before.constraint?.type === 'SNET' ? 'updated' : 'created';
}

export function planTaskCellEdit(
  task: Task,
  edit: CellEditIntent,
  environment: TaskEditPlanEnvironment,
): GridResult<PlannedTaskEdit, readonly CellValidationError[]> {
  const manualRow = environment.manualRow ?? resolveManualRow(task, [edit]);
  if (manualRow.edits.length === 0) {
    return { ok: true, value: { task, changed: false, timephasedGuidanceLost: false, scheduleStale: false } };
  }
  const applied = applyOneCellEdit(task, edit, { ...environment, manualRow });
  if (!applied.ok) return applied;
  const { startConstraintTouched, ...planned } = applied.value;
  return {
    ok: true,
    value: {
      ...planned,
      changed: JSON.stringify(task) !== JSON.stringify(planned.task),
      startConstraint: startConstraintChangeOf(task, startConstraintTouched),
    },
  };
}

function constraintEditsInOrder(edits: readonly CellEditIntent[]): CellEditIntent[] {
  const constraintRank = (edit: CellEditIntent): number => {
    const id = String(edit.columnId);
    if (id === 'task.constraint.type') return 0;
    if (id === 'task.constraint2.type') return 1;
    if (id === 'task.constraint.date') return 2;
    if (id === 'task.constraint2.date') return 3;
    if (id === 'task.constraint.hard') return 4;
    return 5;
  };
  return edits
    .filter(edit => edit.route === 'task-constraint')
    .map((edit, index) => ({ edit, index, rank: constraintRank(edit) }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map(item => item.edit);
}

function startsTyped(task: Task, edits: readonly CellEditIntent[]): boolean {
  return edits.some(edit => {
    const id = String(edit.columnId);
    if (typeof edit.value !== 'string') return false;
    if (id === 'task.time.start') return startAnchorAfterEdit(task, edit.value) !== undefined;
    return id === 'task.time.scheduleStart' && edit.value !== task.time.scheduleStart;
  });
}

function softStartFloor(task: Task, start: string): string {
  return [task.constraint, task.constraint2].reduce((floor, constraint) =>
    constraint?.date && !constraint.hard && (constraint.type === 'SNET' || constraint.type === 'MSO')
      && dayOf(constraint.date) > dayOf(floor) ? constraint.date : floor, start);
}

function startTheSchedulerUses(draft: Task, startTyped: boolean): string | undefined {
  if (isManuallyScheduled(draft)) return draft.time.scheduleStart;
  if (startIsActual(draft)) return shownStart(draft);
  if (isHardPin(draft.constraint)) return draft.constraint.type === 'MSO' ? draft.constraint.date : undefined;
  return startTyped ? softStartFloor(draft, draft.time.scheduleStart) : undefined;
}

function finishAnchorOfRow(
  task: Task,
  edits: readonly CellEditIntent[],
  environment: TaskEditPlanEnvironment,
  beforeDuration: TaskTime | undefined,
): string | undefined {
  const others = edits.filter(edit => String(edit.columnId) !== 'task.time.finish');
  if (others.length === edits.length || others.length === 0) return undefined;
  const draft = planTaskCellEdits(task, others, environment, beforeDuration);
  if (!draft.ok) return undefined;
  const startMoved = startsTyped(task, others) && draft.value.task.time.scheduleStart !== task.time.scheduleStart;
  const start = startTheSchedulerUses(draft.value.task, startMoved);
  return start === undefined || start === shownStart(task) ? undefined : start;
}

export function rowFinishAnchor(
  task: Task,
  edits: readonly CellEditIntent[],
  environment: TaskEditPlanEnvironment,
): string | undefined {
  return finishAnchorOfRow(task, edits, environment, undefined);
}

export function planTaskCellEdits(
  task: Task,
  rowEdits: readonly CellEditIntent[],
  environment: TaskEditPlanEnvironment,
  beforeDuration?: TaskTime,
): GridResult<PlannedTaskEdit, readonly CellValidationError[]> {
  const manualRow = environment.manualRow ?? resolveManualRow(task, rowEdits);
  const edits = environment.manualRow ? rowEdits : manualRow.edits;
  if (edits.length === 0) {
    return {
      ok: true,
      value: { task, changed: false, timephasedGuidanceLost: false, scheduleStale: false },
    };
  }
  if (edits.length === 1 && !beforeDuration) return planTaskCellEdit(task, edits[0], { ...environment, manualRow });
  for (const edit of edits) {
    if (task.id !== edit.taskId) return failure('taskMismatch', edit);
    const expected = expectedRoute(String(edit.columnId));
    if (!expected) return failure('plannerNotAvailable', edit);
    if (expected !== edit.route) return failure('routeMismatch', edit);
  }

  let next = cloneTaskForEdit(task);
  let timephasedGuidanceLost = false;
  let scheduleStale = false;
  let startConstraintTouched = false;
  let startBlocked: TaskConstraint | undefined;
  const constraintEdits = edits.filter(edit => edit.route === 'task-constraint');
  const progressEdits = edits.filter(edit => edit.route === 'task-progress');
  const editEnvironment: TaskEditPlanEnvironment = {
    ...environment,
    deferDurationCompletion: environment.deferDurationCompletion || progressEdits.length > 0,
    progressFromRow: environment.progressFromRow || progressEdits.some(edit =>
      String(edit.columnId) === 'task.time.completion' || String(edit.columnId) === 'task.time.remainingTime'),
    startDrivenByPredecessor: environment.startDrivenByPredecessor
      && !constraintEdits.some(edit => String(edit.columnId).startsWith('task.constraint')),
  };
  const finishAnchor = environment.finishAnchor ?? finishAnchorOfRow(task, edits, environment, beforeDuration);
  const loopEnvironment = { ...editEnvironment, manualRow, ...(finishAnchor === undefined ? {} : { finishAnchor }) };
  let manualFinish: string | undefined;
  for (const edit of edits) {
    if (edit.route === 'task-constraint' || edit.route === 'task-progress') continue;
    const planned = applyOneCellEdit(next, edit, loopEnvironment, false);
    if (!planned.ok) return planned;
    next = planned.value.task;
    timephasedGuidanceLost ||= planned.value.timephasedGuidanceLost;
    scheduleStale ||= planned.value.scheduleStale;
    startConstraintTouched ||= planned.value.startConstraintTouched;
    startBlocked ??= planned.value.startBlocked;
    manualFinish = planned.value.manualFinish ?? manualFinish;
  }
  if (constraintEdits.length > 0) {
    const beforeGroup = cloneTaskForEdit(next);
    const ordered = constraintEditsInOrder(constraintEdits);
    for (const edit of ordered) {
      const applied = applyConstraintEdit(next, edit, false);
      if (!applied.ok) return applied;
    }
    const pair = validateConstraintPair(next.constraint, next.constraint2);
    if (!pair.ok) {
      return failure(`constraintPair.${pair.issues[0]}`, ordered[ordered.length - 1], pair.issues);
    }
    if (!sameValue(beforeGroup, next)) clearLevelingGaps(next);
    scheduleStale = true;
  }
  if (progressEdits.length > 0) {
    if (task.childIds.length > 0) return failure('summaryProgress', progressEdits[0]);
    const beforeGroup = cloneTaskForEdit(next);
    const applied = applyProgressEdits(next, progressEdits, environment, beforeDuration ?? task.time);
    if (!applied.ok) return applied;
    rememberProgressBeforeRecalculation(beforeGroup, next);
    if (!sameValue(beforeGroup, next)) clearLevelingGaps(next);
    scheduleStale = true;
  }
  reconcileGridInputFinish(task, next, environment);
  return {
    ok: true,
    value: {
      task: next,
      changed: JSON.stringify(task) !== JSON.stringify(next),
      timephasedGuidanceLost,
      scheduleStale,
      startConstraint: startConstraintChangeOf(task, startConstraintTouched),
      startBlocked,
      ...(manualFinish !== undefined ? { manualFinish } : {}),
    },
  };
}
