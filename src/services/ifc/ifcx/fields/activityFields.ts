import type { TaskSplitGap, TaskTime } from '@/types/task';
import {
  arrayOf, BOOLEAN, enumOf, LOCAL_MOMENT, objectOf, REFERENCE, type IfcxField, type IfcxMember, type IfcxValue,
} from '../fieldTable';
import { DAYS_FORM, daysDuration, ISO_DURATION, ISO_MINUTES, minutesDuration, parsedDuration } from '../isoValues';
import { derivedTaskStatus, remainingIsDerived, TASK_FIELDS, TASK_SHARED_FIELDS, TASK_TIME_FIELDS } from './taskFields';
import { encoded, fieldOf, placed, renamed, type NodeLayout, type SharedForm } from './placement';
import type { TaskReadTarget, TaskWriteSource } from './taskTargets';

type TaskField = IfcxField<TaskWriteSource, TaskReadTarget>;

function noteTime(target: TaskReadTarget, key: keyof TaskTime): void {
  target.timeInFile = new Set([...target.timeInFile ?? [], key]);
}

function timeField(key: keyof TaskTime): TaskField {
  const field = TASK_TIME_FIELDS.find(candidate => candidate.key === key)!;
  return {
    key, value: field.value, optional: field.optional,
    write: s => field.write({ time: s.task.time, derivesDays: s.derivesDays, derivesRemaining: s.derivesRemaining }),
    read: (v, t) => {
      field.read(v, t.task.time);
      if (v !== undefined) noteTime(t, key);
    },
  };
}

function withMember(value: IfcxValue, key: string, member: IfcxMember): IfcxValue {
  if (value.dataType !== 'Object') throw new Error(`Geen object: ${key}`);
  return objectOf({ ...value.members, [key]: member }, value.whole);
}

const own = (key: string) => fieldOf(TASK_FIELDS, key);
const shared = (key: string) => fieldOf(TASK_SHARED_FIELDS.map(field => ({ ...field, read: () => {} })), key);

const MOMENT: Omit<SharedForm, 'key'> = { value: LOCAL_MOMENT, absent: '' };

const UNITS = new Set<unknown>(['days', 'hours']);
const hourMinutes = (time: TaskTime) => (time.durationUnit === 'hours' ? time.durationMinutes : undefined);

function sharedDuration(time: TaskTime): string | undefined {
  if (!UNITS.has(time.durationUnit)) return undefined;
  const minutes = hourMinutes(time);
  return minutes !== undefined ? minutesDuration(minutes) : daysDuration(time.scheduleDuration);
}

function sharedRemaining(time: TaskTime): string | undefined {
  if (remainingIsDerived(time)) return minutesDuration(time.remainingMinutes!);
  return time.remainingTime === undefined ? undefined : daysDuration(time.remainingTime);
}

const DURATION: TaskField = {
  key: 'duration', value: ISO_DURATION, optionalForOthers: true,
  write: s => sharedDuration(s.task.time),
  read: (v, t) => {
    const { amount, unit } = parsedDuration(v as string);
    if (unit === 'minutes') {
      t.task.time.durationUnit = 'hours';
      t.task.time.durationMinutes = amount;
      return;
    }
    t.task.time.durationUnit = 'days';
    t.task.time.scheduleDuration = amount;
    noteTime(t, 'scheduleDuration');
  },
};

const REMAINING_DURATION: TaskField = {
  key: 'remainingDuration', value: ISO_DURATION, optional: true,
  write: s => sharedRemaining(s.task.time),
  read: (v, t) => {
    if (v === undefined) return;
    const { amount, unit } = parsedDuration(v as string);
    if (unit === 'minutes') {
      t.task.time.remainingMinutes = amount;
      return;
    }
    t.task.time.remainingTime = amount;
    noteTime(t, 'remainingTime');
  },
};

function preciseTimeField(key: keyof TaskTime, write: (source: TaskWriteSource) => unknown): TaskField {
  return { ...timeField(key), optional: true, write };
}

function preciseRemainingTime(s: TaskWriteSource): number | undefined {
  const time = s.task.time;
  if (remainingIsDerived(time)) return s.derivesRemaining ? undefined : time.remainingTime;
  return sharedRemaining(time) === undefined ? time.remainingTime : undefined;
}

function preciseRemainingMinutes(s: TaskWriteSource): number | undefined {
  const time = s.task.time;
  return !remainingIsDerived(time) || sharedRemaining(time) === undefined ? time.remainingMinutes : undefined;
}

const PRECISE_DURATION_FIELDS: readonly TaskField[] = [
  preciseTimeField('durationUnit', s => (s.task.time.durationUnit === 'hours' && hourMinutes(s.task.time) === undefined ? 'hours' : undefined)),
  preciseTimeField('scheduleDuration', s => (hourMinutes(s.task.time) !== undefined && !s.derivesDays ? s.task.time.scheduleDuration : undefined)),
  preciseTimeField('durationMinutes', s => (hourMinutes(s.task.time) === undefined ? s.task.time.durationMinutes : undefined)),
  preciseTimeField('remainingTime', preciseRemainingTime),
  preciseTimeField('remainingMinutes', preciseRemainingMinutes),
];

const constraintValue = (key: string) => withMember(own(key).value, 'date', { value: LOCAL_MOMENT, optional: true });

const SPLITS: IfcxValue = arrayOf(objectOf({
  after: { value: ISO_MINUTES }, gap: { value: ISO_MINUTES }, source: { value: enumOf(['leveling', 'user']), optional: true },
}));

interface SharedSplit { readonly after: string; readonly gap: string; readonly source?: TaskSplitGap['source'] }

const SCHEDULE_TIMES: readonly (readonly [TaskField, TaskField?])[] = [
  ...(['scheduleStart', 'scheduleFinish', 'earlyStart', 'earlyFinish', 'lateStart', 'lateFinish'] as const)
    .map(key => [encoded(timeField(key), { key, ...MOMENT })] as const),
  [encoded(timeField('totalFloat'), { key: 'totalFloat', ...DAYS_FORM, absent: 0 })],
  [encoded(timeField('freeFloat'), { key: 'freeFloat', ...DAYS_FORM, absent: 0 })],
  [encoded(timeField('isCritical'), { key: 'isCritical', value: BOOLEAN, absent: false })],
  ...(['actualStart', 'actualFinish', 'resume', 'stop'] as const).map(key => [encoded(timeField(key), { key, ...MOMENT })] as const),
  [encoded(timeField('actualDuration'), { key: 'actualDuration', ...DAYS_FORM })],
  placed(own('constraint'), { key: 'constraint', value: constraintValue('constraint') }),
  placed(own('constraint2'), { key: 'secondaryConstraint', value: constraintValue('constraint2') }),
  [encoded(own('deadline'), { key: 'deadline', ...MOMENT })],
  [encoded(own('levelingDelay'), { key: 'levelingDelay', ...DAYS_FORM })],
  [encoded(own('levelingDelayElapsed'), {
    key: 'levelingDelayType', value: enumOf(['WORKTIME', 'ELAPSEDTIME']),
    encode: value => (value ? 'ELAPSEDTIME' : 'WORKTIME'), decode: value => value === 'ELAPSEDTIME',
  })],
  [encoded(own('splitGaps'), {
    key: 'splits', value: SPLITS,
    encode: value => (value as TaskSplitGap[]).map(gap => ({
      after: minutesDuration(gap.afterMinutes), gap: minutesDuration(gap.gapMinutes), ...(gap.source !== undefined ? { source: gap.source } : {}),
    })),
    decode: value => (value as SharedSplit[]).map(split => ({
      afterMinutes: parsedDuration(split.after).amount, gapMinutes: parsedDuration(split.gap).amount,
      ...(split.source !== undefined ? { source: split.source } : {}),
    })),
  })],
];

export const TASK_LAYOUT: NodeLayout<TaskWriteSource, TaskReadTarget> & { readonly complete: (target: TaskReadTarget) => void } = {
  shared: [
    renamed(own('name'), 'name'),
    renamed(own('description'), 'description'),
    renamed(own('wbsCode'), 'identification'),
    renamed(own('parent'), 'parent'),
    { key: 'schedule', value: REFERENCE, optional: true, write: s => s.schedulePath, read: () => {} },
    renamed(own('place'), 'place'),
    renamed(own('taskType'), 'predefinedType'),
    renamed(own('isMilestone'), 'isMilestone'),
    renamed(own('milestoneKind'), 'milestoneKind'),
    renamed(own('mandatory'), 'milestoneMandatory'),
    renamed(own('isSummary'), 'isSummary'),
    renamed(own('manuallyScheduled'), 'manuallyScheduled'),
    renamed(own('isHammock'), 'isHammock'),
    renamed(own('priority'), 'priority'),
    renamed(own('calendar'), 'calendar'),
    renamed(own('durationType'), 'durationType'),
    renamed(own('completion'), 'completion'),
    shared('start'),
    shared('endExclusive'),
    DURATION,
    REMAINING_DURATION,
    ...SCHEDULE_TIMES.map(([shared]) => shared),
    renamed(own('workRule'), 'workRule'),
    renamed(own('notes'), 'notes'),
    renamed(own('activityCodes'), 'activityCodes'),
    renamed(own('customFields'), 'customFields'),
    renamed(own('customTaskTypeId'), 'customTaskType'),
  ],
  own: [
    own('id'),
    ...PRECISE_DURATION_FIELDS,
    timeField('totalFloatMinutes'),
    timeField('freeFloatMinutes'),
    ...SCHEDULE_TIMES.flatMap(([, precise]) => (precise ? [precise] : [])),
    own('levelingDelayMinutes'),
    own('timephasedContours'),
    own('timephasedFinishFloor'),
    own('timephasedStartAnchor'),
    own('timephasedDurationWalks'),
    own('unrecorded'),
    own('color'),
    own('externalLinks'),
    own('mspTaskType'),
    own('effortDriven'),
    own('p6DurationType'),
    own('p6ActivityType'),
    own('p6ProjectId'),
    own('p6TaskId'),
    own('p6ExplicitTargetWindow'),
    own('p6CompletePctType'),
    own('p6ExpectedFinish'),
    own('p6SuspendResume'),
  ],
  complete: target => { target.task.status = derivedTaskStatus(target.task.time); },
};
