import type { Task, TaskTimeComputed, TaskTimeInput } from '@/types/task';
import { rollupSummaryTasks } from './applyCpmResult';
import { isLeafTask, isSummaryTask } from '@/utils/taskHierarchy';
import type { WorkCalendar } from '@/types/calendar';
import { engineForTaskCalendar, type CPMResult, type CPMTaskResult } from './CPMSolver';
import { missesDeadline } from './deadlineBound';
import { resolveCalendar } from './resolveCalendar';
import { writeSummaryProgress, type SummaryProgress } from './summaryProgress';
import { CalendarEngine } from './CalendarEngine';
import { parseInstant } from '@/utils/dateUtils';
import { latestFinish, shownFinish, shownStart } from '@/utils/taskDates';
import { projectDurationOf } from './projectDuration';
import { recordById } from '@/utils/collections';

export interface RecordedTime {
  start: string;
  finish: string;
  startFromPlan?: true;
  finishFromPlan?: true;
  lateStart?: string;
  lateFinish?: string;
  totalFloat?: number;
  freeFloat?: number;
  totalFloatMinutes?: number;
  freeFloatMinutes?: number;
  isCritical?: boolean;
  summaryProgress?: SummaryProgress;
  spanDuration?: Pick<TaskTimeInput, 'scheduleDuration' | 'durationUnit' | 'durationMinutes'>;
}

export function hasSpanDuration(task: Task): boolean {
  return task.isHammock === true || isSummaryTask(task);
}

export function captureSpanDuration(task: Task): RecordedTime['spanDuration'] {
  if (!hasSpanDuration(task)) return undefined;
  return { scheduleDuration: task.time.scheduleDuration, durationUnit: task.time.durationUnit,
    durationMinutes: task.time.durationMinutes };
}

export function recordedModeBase(tasks: readonly Task[], solved: readonly Task[], times: Record<string, RecordedTime>): Task[] {
  const byId = new Map(solved.map(t => [t.id, t]));
  return tasks.map((task) => {
    const calculated = byId.get(task.id);
    const rec = times[task.id];
    if (calculated && !rec) return { ...task, time: { ...calculated.time }, status: calculated.status };
    if (calculated && rec && !rec.spanDuration && hasSpanDuration(task)) {
      return { ...task, time: { ...task.time, ...captureSpanDuration(calculated) } };
    }
    return { ...task, time: { ...task.time } };
  });
}

type _Expect<T extends true> = T;
type _IsNever<T> = [T] extends [never] ? true : false;
type _RecordedTimeOngedekt = Exclude<keyof TaskTimeComputed, keyof RecordedTime | 'earlyStart' | 'earlyFinish'>;
const _assertRecordedTimeCompleet: _Expect<_IsNever<_RecordedTimeOngedekt>> = true;
void _assertRecordedTimeCompleet;

export function buildRecordedTime(input: {
  start: string | undefined;
  finish: string | undefined;
  lateStart?: string;
  lateFinish?: string;
  totalFloat?: number;
  freeFloat?: number;
  isCritical?: boolean;
}): RecordedTime | undefined {
  if (!input.start || !input.finish) return undefined;
  return {
    start: input.start,
    finish: input.finish,
    ...(input.lateStart ? { lateStart: input.lateStart } : {}),
    ...(input.lateFinish ? { lateFinish: input.lateFinish } : {}),
    ...(input.totalFloat !== undefined ? { totalFloat: input.totalFloat } : {}),
    ...(input.freeFloat !== undefined ? { freeFloat: input.freeFloat } : {}),
    ...(input.isCritical !== undefined ? { isCritical: input.isCritical } : {}),
  };
}

export function leafRecordedTimes(
  tasks: readonly Pick<Task, 'id' | 'childIds'>[],
  times: Record<string, RecordedTime>,
): Record<string, RecordedTime> {
  const summaries = new Set(tasks.filter((t) => t.childIds.length > 0).map((t) => t.id));
  const out: Record<string, RecordedTime> = recordById();
  for (const [id, rec] of Object.entries(times)) if (!summaries.has(id)) out[id] = rec;
  return out;
}

export function recordedFloatDays(minutes: number | null | undefined, minutesPerDay: number): number | undefined {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes) || !(minutesPerDay > 0)) return undefined;
  return Math.round(minutes) / minutesPerDay;
}

export interface RecordedDates {
  times: Record<string, RecordedTime>;
  total: number;
}

export interface RecordedDatesState extends RecordedDates {
  shifted?: number;
  shiftedTaskIds?: string[];
  origin?: 'xer' | 'xer-archive' | 'p6xml' | 'mspdi' | 'mpp' | 'csv' | 'ifc' | 'ifc-own';
  sourceFormat?: 'xer' | 'p6xml' | 'mspdi' | 'mpp' | 'ifc';
}

export type RecordedSourceFormat = NonNullable<RecordedDatesState['sourceFormat']>;

const COMPUTED_KEYS = [
  'earlyStart', 'earlyFinish', 'lateStart', 'lateFinish', 'totalFloat', 'freeFloat', 'isCritical',
] as const satisfies readonly (keyof TaskTimeComputed)[];

export function isPartlyFromPlan(rec: RecordedTime): boolean {
  return rec.startFromPlan === true || rec.finishFromPlan === true;
}

export function captureRecordedDates(
  tasks: Task[],
  recordedFields: Record<string, readonly (keyof TaskTimeComputed | keyof TaskTimeInput)[]> | undefined,
  recordedTimes?: Record<string, RecordedTime>,
  opts: { scheduleLayer?: boolean } = {},
): RecordedDates {
  if (recordedTimes) {
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const times: Record<string, RecordedTime> = recordById();
    for (const [id, rec] of Object.entries(recordedTimes)) {
      const task = byId.get(id);
      if (!task) continue;
      times[id] = hasSpanDuration(task) ? { ...rec, spanDuration: captureSpanDuration(task) } : rec;
    }
    return { times, total: Object.keys(times).length };
  }

  const times: Record<string, RecordedTime> = recordById();
  if (!recordedFields) return { times, total: 0 };

  for (const task of tasks) {
    const present = recordedFields[task.id];
    if (!present) continue;
    const has = new Set(present);
    const t = task.time;

    let start: string;
    let finish: string;
    let startFromPlan = false;
    let finishFromPlan = false;
    if (has.has('earlyStart') && has.has('earlyFinish')) {
      start = t.earlyStart;
      finish = t.earlyFinish;
    } else if (opts.scheduleLayer !== false && has.has('scheduleStart') && has.has('scheduleFinish')) {
      start = t.scheduleStart;
      finish = t.scheduleFinish;
    } else if (opts.scheduleLayer === false && isLeafTask(task) && COMPUTED_KEYS.some(key => has.has(key))
      && (has.has('earlyStart') || has.has('scheduleStart')) && (has.has('earlyFinish') || has.has('scheduleFinish'))) {
      startFromPlan = !has.has('earlyStart');
      finishFromPlan = !has.has('earlyFinish');
      start = startFromPlan ? t.scheduleStart : t.earlyStart;
      finish = finishFromPlan ? t.scheduleFinish : t.earlyFinish;
      const reversed = finish.slice(0, start.length) < start.slice(0, finish.length);
      if (reversed && startFromPlan) start = finish;
      else if (reversed && finishFromPlan) finish = start;
    } else {
      continue;
    }

    times[task.id] = {
      start,
      finish,
      ...(startFromPlan ? { startFromPlan: true as const } : {}),
      ...(finishFromPlan ? { finishFromPlan: true as const } : {}),
      lateStart: has.has('lateStart') ? t.lateStart : undefined,
      lateFinish: has.has('lateFinish') ? t.lateFinish : undefined,
      totalFloat: has.has('totalFloat') ? t.totalFloat : undefined,
      freeFloat: has.has('freeFloat') ? t.freeFloat : undefined,
      ...(has.has('totalFloat') && t.totalFloatMinutes !== undefined ? { totalFloatMinutes: t.totalFloatMinutes } : {}),
      ...(has.has('freeFloat') && t.freeFloatMinutes !== undefined ? { freeFloatMinutes: t.freeFloatMinutes } : {}),
      isCritical: has.has('isCritical') ? t.isCritical : undefined,
      ...(has.has('scheduleDuration') && hasSpanDuration(task) ? { spanDuration: captureSpanDuration(task) } : {}),
      ...(isSummaryTask(task)
        ? {
            summaryProgress: {
              completion: t.completion,
              status: task.status,
              ...(t.actualStart ? { actualStart: t.actualStart } : {}),
              ...(t.actualFinish ? { actualFinish: t.actualFinish } : {}),
            },
          }
        : {}),
    };
  }
  return { times, total: Object.keys(times).length };
}

function taskAsRecorded(task: Task, rec: RecordedTime): Task {
  const progress = rec.summaryProgress;
  return {
    ...task,
    time: {
      ...task.time,
      earlyStart: rec.start,
      earlyFinish: rec.finish,
      ...(progress
        ? { completion: progress.completion, actualStart: progress.actualStart, actualFinish: progress.actualFinish }
        : {}),
    },
  };
}

export function recordedDatesDeviate(task: Task, rec: RecordedTime): boolean {
  const asRecorded = taskAsRecorded(task, rec);
  return shownStart(task) !== shownStart(asRecorded) || shownFinish(task) !== shownFinish(asRecorded);
}

export function countShiftedTasks(tasks: Task[], times: Record<string, RecordedTime>): number {
  return shiftedTaskIds(tasks, times).length;
}

export function shiftedTaskIds(tasks: Task[], times: Record<string, RecordedTime>): string[] {
  const ids: string[] = [];
  for (const task of tasks) {
    const rec = times[task.id];
    if (rec && !isPartlyFromPlan(rec) && recordedDatesDeviate(task, rec)) ids.push(task.id);
  }
  return ids;
}

export function cpmResultFromRecorded(
  times: Record<string, RecordedTime>,
  tasks: Task[],
  calendar: WorkCalendar,
  calendars: WorkCalendar[],
): CPMResult {
  const out = new Map<string, CPMTaskResult>();
  const criticalPath: string[] = [];
  const missedDeadlineTaskIds: string[] = [];
  const engines = new Map<string, CalendarEngine>();

  const recorded = tasks.filter((t) => times[t.id]);

  for (const task of recorded) {
    const rec = times[task.id];
    out.set(task.id, {
      earlyStart: rec.start,
      earlyFinish: rec.finish,
      lateStart: rec.lateStart ?? rec.start,
      lateFinish: rec.lateFinish ?? rec.finish,
      totalFloat: rec.totalFloat ?? 0,
      freeFloat: rec.freeFloat ?? 0,
      ...(rec.totalFloatMinutes !== undefined ? { totalFloatMinutes: rec.totalFloatMinutes } : {}),
      ...(rec.freeFloatMinutes !== undefined ? { freeFloatMinutes: rec.freeFloatMinutes } : {}),
      isCritical: rec.isCritical ?? false,
    });
    if (rec.isCritical) criticalPath.push(task.id);
    if (task.deadline) {
      const eng = engineForTaskCalendar(engines, resolveCalendar(task.calendarId, calendars, calendar));
      if (missesDeadline(parseInstant(rec.finish), task, eng)) missedDeadlineTaskIds.push(task.id);
    }
  }

  const byId = new Map(tasks.map((t) => [t.id, t]));
  const ancestorsOfRecorded = new Set<string>();
  for (const task of recorded) {
    let parentId = task.parentId;
    while (parentId && !ancestorsOfRecorded.has(parentId)) {
      ancestorsOfRecorded.add(parentId);
      parentId = byId.get(parentId)?.parentId ?? null;
    }
  }
  for (const id of ancestorsOfRecorded) {
    const summary = byId.get(id);
    if (!summary || times[id] || out.has(id)) continue;
    out.set(id, {
      earlyStart: summary.time.earlyStart,
      earlyFinish: summary.time.earlyFinish,
      lateStart: summary.time.lateStart,
      lateFinish: summary.time.lateFinish,
      totalFloat: summary.time.totalFloat,
      freeFloat: summary.time.freeFloat,
      ...(summary.time.totalFloatMinutes !== undefined ? { totalFloatMinutes: summary.time.totalFloatMinutes } : {}),
      ...(summary.time.freeFloatMinutes !== undefined ? { freeFloatMinutes: summary.time.freeFloatMinutes } : {}),
      isCritical: summary.time.isCritical,
    });
  }

  const bars = tasks.map((task) => {
    const shown = times[task.id] ? taskAsRecorded(task, times[task.id]) : task;
    return { task, start: shownStart(shown), finish: shownFinish(shown) };
  }).filter(bar => bar.start && bar.finish);
  const [projectStart] = bars.map(bar => bar.start).sort();
  const projectEnd = latestFinish(bars.map(bar => bar.finish));
  const containsWork = bars.some(({ task, start, finish }) =>
    isLeafTask(task) && !task.isMilestone && (task.time.scheduleDuration > 0 || start !== finish));
  const projectDuration = projectStart
    ? projectDurationOf(new CalendarEngine(calendar), projectStart, projectEnd, containsWork) : 0;

  return {
    tasks: out,
    criticalPath,
    criticalPaths: [criticalPath],
    drivingSequenceIds: [],
    drivingUnknown: true,
    sequenceFreeFloat: recordById(),
    truncatedLeadSequenceIds: [],
    violatedConstraintTaskIds: [],
    missedDeadlineTaskIds,
    outOfSequenceSequenceIds: [],
    nearCriticalTaskIds: [],
    floatPathByTask: recordById(),
    hammockNoFinishDriverTaskIds: [],
    projectEnd,
    projectDuration,
  };
}

export function applyRecordedTimesToTasks(
  tasks: Task[],
  times: Record<string, RecordedTime>,
  calendar: WorkCalendar,
  calendars: WorkCalendar[],
): CPMResult {
  for (const task of tasks) {
    const rec = times[task.id];
    if (!rec) continue;
    task.time.calculatedFromStart = task.time.scheduleStart;
    task.time.earlyStart = rec.start;
    task.time.earlyFinish = rec.finish;
    task.time.lateStart = rec.lateStart ?? rec.start;
    task.time.lateFinish = rec.lateFinish ?? rec.finish;
    task.time.totalFloat = rec.totalFloat ?? 0;
    task.time.freeFloat = rec.freeFloat ?? 0;
    task.time.totalFloatMinutes = rec.totalFloatMinutes;
    task.time.freeFloatMinutes = rec.freeFloatMinutes;
    task.time.isCritical = rec.isCritical ?? false;
    if (rec.summaryProgress) writeSummaryProgress(task, rec.summaryProgress);
    if (rec.spanDuration && hasSpanDuration(task)) {
      task.time.scheduleDuration = rec.spanDuration.scheduleDuration;
      task.time.durationUnit = rec.spanDuration.durationUnit;
      task.time.durationMinutes = rec.spanDuration.durationMinutes;
    }
    task.time.interferingFloat = undefined;
    task.time.isNearCritical = undefined;
    task.time.floatPath = undefined;
  }
  rollupSummaryTasks(tasks, { skip: task => times[task.id] !== undefined, projectCalendar: calendar, calendars });
  for (const task of tasks) {
    if (isLeafTask(task) || times[task.id]) continue;
    task.time.interferingFloat = undefined;
    task.time.isNearCritical = undefined;
    task.time.floatPath = undefined;
  }
  return cpmResultFromRecorded(times, tasks, calendar, calendars);
}
