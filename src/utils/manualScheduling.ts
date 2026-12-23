import type { Task } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import { computedFinish, computedStart, startAwaitsCalculation } from '@/utils/taskDates';
import { hourInputFinishBasis, manualInputFinish } from '@/utils/taskDefaults';
import { isSummaryTask } from '@/utils/taskHierarchy';

export function isManuallyScheduled(task: Pick<Task, 'manuallyScheduled'>): boolean {
  return task.manuallyScheduled === true;
}

export type ManualSchedulingRefusal = 'summary' | 'hammock';

export const MANUAL_SCHEDULING_REFUSAL_CODES: Record<ManualSchedulingRefusal, string> = {
  summary: 'manualSchedulingSummary',
  hammock: 'manualSchedulingHammock',
};

export function manualSchedulingRefusal(
  task: Pick<Task, 'childIds' | 'isSummary' | 'isHammock' | 'manuallyScheduled'>,
  manual: boolean,
): ManualSchedulingRefusal | null {
  if (!manual || isManuallyScheduled(task)) return null;
  if (isSummaryTask(task)) return 'summary';
  if (task.isHammock === true) return 'hammock';
  return null;
}

export interface DurationClock {
  calendar: WorkCalendar;
  workdayDurationMeasure: boolean;
}

export function fixesEnteredStart(task: Task, manual: boolean): boolean {
  return manual && !isManuallyScheduled(task) && startAwaitsCalculation(task);
}

export function withManualScheduling(task: Task, manual: boolean, clock?: DurationClock): Task {
  const next: Task = { ...task, time: { ...task.time } };
  applyManualScheduling(next, manual, clock);
  return next;
}

function finishFromEnteredStart(
  task: Task, calculated: Pick<Task['time'], 'scheduleStart' | 'scheduleFinish'>, clock: DurationClock,
): string | undefined {
  return manualInputFinish(task, { ...hourInputFinishBasis(task), ...calculated }, clock.calendar, clock.workdayDurationMeasure);
}

export function applyManualScheduling(task: Task, manual: boolean, clock?: DurationClock): boolean {
  if (isManuallyScheduled(task) === manual) return false;
  if (!manual) {
    delete task.manuallyScheduled;
    return true;
  }
  const calculated = { scheduleStart: computedStart(task), scheduleFinish: computedFinish(task) };
  const enteredFinish = clock && fixesEnteredStart(task, manual) ? finishFromEnteredStart(task, calculated, clock) : undefined;
  task.manuallyScheduled = true;
  task.time = { ...task.time, ...(enteredFinish ? { scheduleFinish: enteredFinish } : calculated) };
  return true;
}
