import type { Task, TaskTime } from '@/types/task';
import { isPinnedComplete, isZeroDurationMilestone } from '@/engine/scheduler/duration';
import { MS_PER_DAY, dayOf, parseDate, parseInstant } from '@/utils/dateUtils';

export function computedStart(task: Task): string {
  return task.time.earlyStart || task.time.scheduleStart;
}

export function computedFinish(task: Task): string {
  return task.time.earlyFinish || task.time.scheduleFinish;
}

export function effectiveActualStart(task: Task): string {
  const { time } = task;
  return isPinnedComplete(time) && (isZeroDurationMilestone(task) || !time.actualStart) ? time.actualFinish : time.actualStart || '';
}

export function shownStart(task: Task): string {
  const actual = effectiveActualStart(task);
  const computed = computedStart(task);
  if (!actual) return computed;
  if (task.childIds.length > 0 && computed && computed < actual) return computed;
  return actual;
}

export function shownFinish(task: Task): string {
  return isPinnedComplete(task.time) ? task.time.actualFinish : computedFinish(task);
}

export function startIsActual(task: Task): boolean {
  return task.childIds.length === 0 && effectiveActualStart(task) !== '';
}

export function finishIsActual(task: Task): boolean {
  return task.childIds.length === 0 && isPinnedComplete(task.time);
}

export function startAwaitsCalculation(task: Task): boolean {
  return !startIsActual(task) && task.childIds.length === 0
    && task.time.calculatedFromStart !== task.time.scheduleStart;
}

export function editableStart(task: Task): string {
  return startAwaitsCalculation(task) ? task.time.scheduleStart : shownStart(task);
}

export function startAnchorAfterEdit(task: Task, value: string): string | undefined {
  return value !== editableStart(task) ? value : undefined;
}

export function timeWithEnteredStart(time: TaskTime, start: string): TaskTime {
  return { ...time, scheduleStart: start, calculatedFromStart: undefined };
}

export function rememberCalculatedStarts(tasks: readonly Task[]): void {
  for (const { time } of tasks) time.calculatedFromStart = time.scheduleStart;
}

export function shownSpanOverlapsDays(task: Task, fromDay: string, toDay: string): boolean {
  return dayOf(shownStart(task)) <= dayOf(toDay)
    && dayOf(shownFinish(task)) >= dayOf(fromDay);
}

export function finishInstant(iso: string): Date {
  return iso.includes('T') ? parseInstant(iso) : new Date(parseDate(iso).getTime() + MS_PER_DAY);
}

export function latestFinish(values: readonly string[]): string {
  let best = '';
  let bestMs = -Infinity;
  for (const value of values) {
    if (!value) continue;
    const ms = finishInstant(value).getTime();
    if (Number.isNaN(ms)) continue;
    if (ms > bestMs || (ms === bestMs && value > best)) {
      best = value;
      bestMs = ms;
    }
  }
  return best || [...values].sort().pop() || '';
}

export function floatBandEnd(task: Task, dayGranular = false): Date | null {
  const { totalFloat, isCritical, lateFinish } = task.time;
  if (!(totalFloat > 0) || isCritical || !lateFinish) return null;
  const end = finishInstant(dayGranular ? dayOf(lateFinish) : lateFinish);
  return Number.isNaN(end.getTime()) ? null : end;
}
