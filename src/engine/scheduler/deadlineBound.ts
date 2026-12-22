import type { Task } from '@/types/task';
import type { CalendarEngine } from './CalendarEngine';
import { isElapsedTask } from './duration';
import { parseDate, parseInstant, utcDayStart, MS_PER_DAY, MS_PER_MIN } from '@/utils/dateUtils';

export function deadlineBound(task: Task, eng: CalendarEngine, preserveShiftOpening = false): Date | null {
  const { deadline } = task;
  if (!deadline) return null;
  if (!eng.isHourMode || !deadline.includes('T')) return finishLimitOfDate(deadline, eng);
  const at = parseInstant(deadline);
  if (isNaN(at.getTime())) return null;
  return isElapsedTask(task) || (preserveShiftOpening && eng.isWorkInstant(at)) ? at : eng.prevWorkInstant(at);
}

export function finishLimitOfDate(date: string, eng: CalendarEngine): Date | null {
  const day = parseDate(date);
  if (isNaN(day.getTime())) return null;
  if (!eng.isHourMode) return eng.prevWorkDay(day);
  const bands = eng.effectiveBandsOn(day);
  if (bands.length > 0) {
    return new Date(utcDayStart(day).getTime() + bands[bands.length - 1].end * MS_PER_MIN);
  }
  return eng.prevWorkInstant(new Date(day.getTime() + MS_PER_DAY));
}

export function missesDeadline(
  finish: Date, task: Task, eng: CalendarEngine, preserveShiftOpening = false,
): boolean {
  const { deadline } = task;
  const meetsExactDeadline = eng.isHourMode && deadline?.includes('T') && finish.getTime() === parseInstant(deadline).getTime();
  const bound = deadlineBound(task, eng, preserveShiftOpening || Boolean(meetsExactDeadline));
  return bound !== null && finish > bound;
}
