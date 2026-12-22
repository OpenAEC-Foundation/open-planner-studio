import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { taskCountsInWorkdays } from '@/engine/scheduler/conventions/durationMeasure';
import { durationMinutesOf, elapsedMinutesOf, minutesPerWorkDay } from '@/engine/scheduler/duration';
import { parseInstant } from '@/utils/dateUtils';
import { parseFlexibleDecimal } from '@/utils/decimalInput';
import type { WorkCalendar } from '@/types/calendar';
import type { EffectiveSchedulingOptions } from '@/types/project';
import type { Task, TaskDurationUnit, TaskSplitGap, TaskTime, TaskTimephasedContour, TimephasedContourPeriod } from '@/types/task';
import type { DurationDisplay } from '@/types/view';
import { calendarForEngine } from '@/utils/effectiveWorkTime';
import { shownStart } from '@/utils/taskDates';
import { durationHoursPerDay, hourTaskScheduleDuration } from '@/utils/taskDuration';

export interface ParsedTaskDuration {
  unit: TaskDurationUnit;
  scheduleDuration?: number;
  durationMinutes?: number;
  explicitUnit: boolean;
}

export interface DurationInputContext {
  dayMeasure?: boolean;
  hoursPerDay?: number;
  shownUnit?: TaskDurationUnit;
}

export function taskDurationInputContext(
  task: Pick<Task, 'time'>,
  opts: { countsWorkdays: boolean; hoursPerDay: number; display: DurationDisplay },
): DurationInputContext {
  return {
    dayMeasure: opts.countsWorkdays || task.time.durationType === 'ELAPSEDTIME',
    hoursPerDay: durationHoursPerDay(task, opts.hoursPerDay),
    shownUnit: opts.display === 'auto' ? task.time.durationUnit : opts.display,
  };
}

const MAX_SAFE_MINUTES = Number.MAX_SAFE_INTEGER;

const NUMBER = String.raw`(\d+(?:[.,]\d+)?)`;

function toNumber(text: string): number {
  return parseFlexibleDecimal(text);
}

function dayAmount(value: number): number | null {
  if (!Number.isFinite(value) || value < 0 || !Number.isSafeInteger(Math.round(value * 24 * 60))) return null;
  return Number(value.toFixed(6));
}

function minutesOf(value: number): number | null {
  const minutes = Math.round(value);
  return Number.isSafeInteger(minutes) && minutes >= 0 && minutes <= MAX_SAFE_MINUTES ? minutes : null;
}

function validHoursPerDay(hoursPerDay: number | undefined): hoursPerDay is number {
  return hoursPerDay !== undefined && Number.isFinite(hoursPerDay) && hoursPerDay > 0;
}

function daysAsHours(days: number, hoursPerDay: number, explicitUnit: boolean): ParsedTaskDuration | null {
  const durationMinutes = minutesOf(days * hoursPerDay * 60);
  return durationMinutes === null ? null : { unit: 'hours', durationMinutes, explicitUnit };
}

export function parseTaskDurationInput(
  input: string,
  selectedUnit: TaskDurationUnit,
  context: DurationInputContext = {},
): ParsedTaskDuration | null {
  const value = input.trim().toLowerCase();
  const dayMeasure = context.dayMeasure !== false;
  const days = value.match(new RegExp(String.raw`^${NUMBER}\s*(?:d|day|days)$`));
  if (days) {
    const amount = dayAmount(toNumber(days[1]));
    if (amount === null) return null;
    if (!dayMeasure && validHoursPerDay(context.hoursPerDay)) return daysAsHours(amount, context.hoursPerDay, true);
    return { unit: 'days', scheduleDuration: amount, explicitUnit: true };
  }
  const hours = value.match(new RegExp(String.raw`^${NUMBER}\s*(?:h|u|hour|hours)(?:\s*(\d+)\s*m)?$`));
  if (hours) {
    const hourAmount = toNumber(hours[1]);
    const minuteAmount = Number(hours[2] ?? '0');
    if (!Number.isFinite(hourAmount) || !Number.isSafeInteger(minuteAmount)) return null;
    const durationMinutes = minutesOf(Math.round(hourAmount * 60) + minuteAmount);
    return durationMinutes === null ? null : { unit: 'hours', durationMinutes, explicitUnit: true };
  }
  const numeric = value.match(new RegExp(String.raw`^${NUMBER}$`));
  if (!numeric) return null;
  const amount = toNumber(numeric[1]);
  if (!Number.isFinite(amount)) return null;
  const shown = context.shownUnit ?? selectedUnit;
  if (shown === selectedUnit || !validHoursPerDay(context.hoursPerDay)) {
    if (shown === 'hours') {
      const durationMinutes = minutesOf(amount * 60);
      return durationMinutes === null ? null : { unit: 'hours', durationMinutes, explicitUnit: false };
    }
    const scheduleDuration = dayAmount(amount);
    return scheduleDuration === null ? null : { unit: 'days', scheduleDuration, explicitUnit: false };
  }
  if (shown === 'days') {
    const shownDays = dayAmount(amount);
    return shownDays === null ? null : daysAsHours(shownDays, context.hoursPerDay, false);
  }
  const scheduleDuration = dayAmount(amount / context.hoursPerDay);
  return scheduleDuration === null ? null : { unit: 'days', scheduleDuration, explicitUnit: false };
}

export function formatTaskDurationInput(
  task: Task,
  opts: { shownUnit?: TaskDurationUnit; hoursPerDay?: number } = {},
): string {
  const own = task.time.durationUnit === 'hours' ? 'hours' : 'days';
  const shown = validHoursPerDay(opts.hoursPerDay) ? opts.shownUnit ?? own : own;
  const days = own === 'days' ? task.time.scheduleDuration : (task.time.durationMinutes ?? 0) / (60 * (opts.hoursPerDay ?? 1));
  const hours = own === 'hours' ? (task.time.durationMinutes ?? 0) / 60 : task.time.scheduleDuration * (opts.hoursPerDay ?? 0);
  return trimDecimals(shown === 'days' ? days : hours);
}

function trimDecimals(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return n.toFixed(6).replace(/(?:\.0+|(\.\d*?)0+)$/, '$1');
}

type DurationMeasure = Pick<EffectiveSchedulingOptions, 'workdayDurationMeasure'>;

export function proposeTaskDurationConversion(
  task: Task,
  target: TaskDurationUnit,
  calendar: WorkCalendar,
  measure: DurationMeasure,
): ParsedTaskDuration | null {
  if (target === task.time.durationUnit) return null;
  const engine = new CalendarEngine(calendarForEngine(calendar));
  if (!engine.isHourMode) return null;
  const dayMeasure = taskCountsInWorkdays(
    { time: { durationUnit: 'days', durationType: task.time.durationType } }, measure,
  );
  if (!dayMeasure) return proposeFixedDayConversion(task, target, engine);
  const start = engine.nextWorkInstant(parseInstant(shownStart(task)));
  if (Number.isNaN(start.getTime())) return null;

  if (target === 'hours') {
    const days = task.time.scheduleDuration;
    if (!Number.isFinite(days) || days < 0) return null;
    if (days === 0) return { unit: 'hours', durationMinutes: 0, explicitUnit: true };
    const end = engine.addMeasuredWorkdaysChecked(start, days);
    if (end.capped) return null;
    return { unit: 'hours', durationMinutes: Math.round(engine.workMinutesBetween(start, end.date)), explicitUnit: true };
  }

  const wanted = task.time.durationMinutes ?? 0;
  if (!Number.isFinite(wanted) || wanted < 0) return null;
  if (wanted === 0) return { unit: 'days', scheduleDuration: 0, explicitUnit: true };
  const end = engine.addWorkMinutes(start, wanted);
  const days = engine.measuredWorkdaysBetween(start, end);
  if (!Number.isFinite(days) || days <= 0) return null;
  return { unit: 'days', scheduleDuration: Number(days.toFixed(6)), explicitUnit: true };
}

function fixedDayMinutes(task: Task, engine: CalendarEngine): number {
  return task.time.durationType === 'ELAPSEDTIME'
    ? elapsedMinutesOf(task, engine)
    : Math.round(durationMinutesOf(task, engine));
}

export function elapsedClockDuration(task: Task, minutes: number): ParsedTaskDuration | null {
  const clockMinutes = minutesOf(minutes);
  if (clockMinutes === null) return null;
  if (task.time.durationUnit === 'days') {
    const scheduleDuration = Number((clockMinutes / (24 * 60)).toFixed(6));
    const candidate: Task = { ...task, time: { ...task.time, scheduleDuration } };
    if (elapsedMinutesOf(candidate, { isHourMode: true, hoursPerDay: 24 }) === clockMinutes) {
      return { unit: 'days', scheduleDuration, explicitUnit: false };
    }
  }
  return { unit: 'hours', durationMinutes: clockMinutes, explicitUnit: true };
}

function proposeFixedDayConversion(task: Task, target: TaskDurationUnit, engine: CalendarEngine): ParsedTaskDuration | null {
  const minutesPerDay = task.time.durationType === 'ELAPSEDTIME' ? 24 * 60 : engine.hoursPerDay * 60;
  if (!Number.isFinite(minutesPerDay) || minutesPerDay <= 0) return null;
  if (target === 'hours') {
    const days = task.time.scheduleDuration;
    if (!Number.isFinite(days) || days < 0) return null;
    const minutes = fixedDayMinutes(task, engine);
    if (!Number.isSafeInteger(minutes)) return null;
    return { unit: 'hours', durationMinutes: minutes, explicitUnit: true };
  }
  const wanted = task.time.durationMinutes ?? 0;
  if (!Number.isSafeInteger(wanted) || wanted < 0) return null;
  const scheduleDuration = Number((wanted / minutesPerDay).toFixed(6));
  const candidate: Task = { ...task, time: { ...task.time, durationUnit: 'days', scheduleDuration, durationMinutes: undefined } };
  if (fixedDayMinutes(candidate, engine) !== wanted) return null;
  return { unit: 'days', scheduleDuration, explicitUnit: true };
}

export interface TaskUnitConversion {
  time: TaskTime;
  splitGaps?: TaskSplitGap[];
  timephasedContours?: TaskTimephasedContour[];
}

export interface TaskPlacement {
  start: string;
  finish: string;
  resume?: string;
}

export function timeWithParsedDuration(time: TaskTime, parsed: ParsedTaskDuration, calendar: WorkCalendar): TaskTime {
  const next: TaskTime = { ...time, durationUnit: parsed.unit };
  if (parsed.unit === 'days') {
    next.scheduleDuration = parsed.scheduleDuration ?? 0;
    next.durationMinutes = undefined;
  } else {
    const minutes = parsed.durationMinutes ?? 0;
    next.durationMinutes = minutes;
    next.scheduleDuration = hourTaskScheduleDuration(minutes, calendar);
  }
  return next;
}

function countsWorkdaysOn(task: Task, engine: CalendarEngine, measure: DurationMeasure): boolean {
  return engine.isHourMode
    && taskCountsInWorkdays({ time: { durationUnit: 'days', durationType: task.time.durationType } }, measure);
}

export function conversionNeedsPlacement(task: Task, calendar: WorkCalendar, measure: DurationMeasure): boolean {
  return countsWorkdaysOn(task, new CalendarEngine(calendarForEngine(calendar)), measure);
}

export function convertTaskDurationUnit(
  task: Task,
  target: TaskDurationUnit,
  calendar: WorkCalendar,
  measure: DurationMeasure,
  placement?: TaskPlacement,
): TaskUnitConversion | null {
  if (target === task.time.durationUnit) return null;
  const engine = new CalendarEngine(calendarForEngine(calendar));
  if (!engine.isHourMode) return null;
  if (countsWorkdaysOn(task, engine, measure)) return convertOnWorkdayAxis(task, target, calendar, engine, placement);
  const parsed = proposeTaskDurationConversion(task, target, calendar, measure);
  if (!parsed) return null;
  const minutesPerDay = task.time.durationType === 'ELAPSEDTIME' ? 24 * 60 : engine.hoursPerDay * 60;
  return { time: withFixedDayRemaining(task.time, timeWithParsedDuration(task.time, parsed, calendar), minutesPerDay) };
}

function withFixedDayRemaining(before: TaskTime, time: TaskTime, minutesPerDay: number): TaskTime {
  const c = before.completion;
  const running = (c > 0 || !!before.actualStart) && c < 1 && !before.actualFinish;
  const fromDays = before.durationUnit !== 'hours';
  const remaining = fromDays
    ? before.remainingTime !== undefined ? before.remainingTime * minutesPerDay
      : running ? before.scheduleDuration * (1 - c) * minutesPerDay : undefined
    : before.remainingMinutes ?? (running ? (before.durationMinutes ?? 0) * (1 - c) : undefined);
  if (time.durationUnit === 'hours') {
    if (remaining === undefined) return { ...time, remainingMinutes: undefined };
    const remainingMinutes = Math.round(remaining);
    const total = time.durationMinutes ?? 0;
    return { ...time, remainingMinutes, remainingTime: total > 0 ? time.scheduleDuration * remainingMinutes / total : 0 };
  }
  return {
    ...time,
    remainingMinutes: undefined,
    remainingTime: remaining === undefined ? undefined : Number((remaining / minutesPerDay).toFixed(6)),
  };
}

interface WalkAxis {
  at: (position: number) => Date | null;
  positionOf: (instant: Date) => number;
}

const AXIS_EPS = 1e-6;

function axisOfWork(work: number, gaps: readonly TaskSplitGap[]): number {
  let axis = work;
  for (const gap of gaps) if (gap.afterMinutes < axis - AXIS_EPS) axis += gap.gapMinutes;
  return axis;
}

function workOfAxis(axis: number, gaps: readonly TaskSplitGap[]): number {
  let work = axis;
  for (const gap of gaps) {
    if (gap.afterMinutes + gap.gapMinutes <= axis + AXIS_EPS) work -= gap.gapMinutes;
    else if (gap.afterMinutes < axis) work -= axis - gap.afterMinutes;
  }
  return work;
}

function instantOf(text: string | undefined, engine: CalendarEngine): Date | null {
  if (!text) return null;
  const instant = parseInstant(text);
  return Number.isNaN(instant.getTime()) ? null : engine.nextWorkInstant(instant);
}

function convertOnWorkdayAxis(
  task: Task, target: TaskDurationUnit, calendar: WorkCalendar, engine: CalendarEngine, placement?: TaskPlacement,
): TaskUnitConversion | null {
  const slot = minutesPerWorkDay(engine.hoursPerDay);
  if (!(slot > 0)) return null;
  const toHours = target === 'hours';
  const dayAxis = (origin: Date): WalkAxis => ({
    at: (position) => {
      const end = engine.addMeasuredWorkdaysChecked(origin, position / slot);
      return end.capped ? null : end.date;
    },
    positionOf: (instant) => engine.measuredWorkdaysBetween(origin, instant) * slot,
  });
  const minuteAxis = (origin: Date): WalkAxis => ({
    at: (position) => engine.addWorkMinutes(origin, position),
    positionOf: (instant) => engine.workMinutesBetween(origin, instant),
  });
  const walkBack = (end: Date, length: number): Date | null => {
    if (toHours) {
      const back = engine.subtractMeasuredWorkdaysChecked(end, length / slot);
      return back.capped ? null : back.date;
    }
    return engine.subtractWorkMinutes(end, length);
  };
  const round = toHours
    ? (position: number) => Math.round(position)
    : (position: number) => Number((position / slot).toFixed(6)) * slot;
  const measureFrom = (origin: Date) => {
    const [from, to] = toHours ? [dayAxis(origin), minuteAxis(origin)] : [minuteAxis(origin), dayAxis(origin)];
    return (position: number): number | null => {
      if (position <= 0) return 0;
      const instant = from.at(position);
      if (!instant || Number.isNaN(instant.getTime())) return null;
      const mapped = round(to.positionOf(instant));
      return Number.isFinite(mapped) ? mapped : null;
    };
  };

  const size = toHours ? task.time.scheduleDuration * slot : task.time.durationMinutes ?? 0;
  if (!Number.isFinite(size) || size < 0) return null;
  const gaps = [...(task.splitGaps ?? [])]
    .filter(gap => gap.source !== 'leveling')
    .sort((a, b) => a.afterMinutes - b.afterMinutes);
  const totalAxis = axisOfWork(size, gaps);

  const c = task.time.completion;
  const running = (c > 0 || !!task.time.actualStart) && c < 1 && !task.time.actualFinish && size > 0;
  const remaining = running
    ? Math.min(size, Math.max(0, toHours
      ? (task.time.remainingTime ?? task.time.scheduleDuration * (1 - c)) * slot
      : task.time.remainingMinutes ?? size * (1 - c)))
    : size;
  const doneAxis = running ? axisOfWork(size - remaining, gaps) : 0;

  const origin = instantOf(running && task.time.actualStart ? task.time.actualStart : placement?.start ?? shownStart(task), engine);
  if (!origin) return null;
  const finish = instantOf(placement?.finish, engine);
  const resume = !running ? origin
    : instantOf(placement?.resume, engine)
      ?? (finish ? walkBack(finish, totalAxis - doneAxis) : null)
      ?? dayOrMinuteAt(origin, doneAxis);
  if (!resume) return null;
  function dayOrMinuteAt(from: Date, position: number): Date | null {
    return (toHours ? dayAxis(from) : minuteAxis(from)).at(position);
  }

  const done = measureFrom(origin);
  const rest = measureFrom(resume);
  const newDoneAxis = done(doneAxis);
  if (newDoneAxis === null) return null;
  const map = (position: number): number | null => {
    if (position <= doneAxis + AXIS_EPS) return position >= doneAxis - AXIS_EPS ? newDoneAxis : done(position);
    const offset = rest(position - doneAxis);
    return offset === null ? null : newDoneAxis + offset;
  };

  const newGaps: TaskSplitGap[] = [];
  for (const gap of gaps) {
    const after = map(gap.afterMinutes);
    const end = map(gap.afterMinutes + gap.gapMinutes);
    if (after === null || end === null || !(end > after)) return null;
    newGaps.push({ ...gap, afterMinutes: after, gapMinutes: end - after });
  }
  const span = map(totalAxis);
  if (span === null) return null;
  const newSize = workOfAxis(span, newGaps);
  if (size > 0 && !(newSize > 0)) return null;

  let contours: TaskTimephasedContour[] | undefined;
  if (task.timephasedContours?.length) {
    contours = [];
    for (const contour of task.timephasedContours) {
      const periods: TimephasedContourPeriod[] = [];
      for (const period of contour.periods) {
        const after = map(period.afterMinutes);
        const end = map(period.afterMinutes + period.minutes);
        if (after === null || end === null || end < after) return null;
        if (period.minutes > 0 && !(end > after) && period.workMinutes > 0) return null;
        periods.push({ ...period, afterMinutes: after, minutes: end - after });
      }
      contours.push({ ...contour, periods });
    }
  }

  const time: TaskTime = { ...task.time, durationUnit: target };
  if (toHours) {
    time.durationMinutes = newSize;
    time.scheduleDuration = hourTaskScheduleDuration(newSize, calendar);
  } else {
    time.scheduleDuration = Number((newSize / slot).toFixed(6));
    time.durationMinutes = undefined;
  }

  if (running) {
    const shown = map(axisOfWork(c * size, gaps));
    if (shown === null) return null;
    const completion = workOfAxis(shown, newGaps) / newSize;
    if (!(completion >= 0 && completion < 1)) return null;
    const newRemaining = Math.max(0, newSize - workOfAxis(newDoneAxis, newGaps));
    time.completion = completion;
    if (toHours) {
      time.remainingMinutes = newRemaining;
      time.remainingTime = time.scheduleDuration * newRemaining / newSize;
    } else {
      time.remainingTime = Number((newRemaining / slot).toFixed(6));
      time.remainingMinutes = undefined;
    }
  }
  return {
    time,
    ...(gaps.length > 0 ? { splitGaps: newGaps } : {}),
    ...(contours ? { timephasedContours: contours } : {}),
  };
}
