import type { Task } from '@/types/task';
import { computedFinish, computedStart } from '@/utils/taskDates';
import { isManuallyScheduled } from '@/utils/manualScheduling';

export type ManualSchedulingRefusal = 'summary' | 'hammock';

export const MANUAL_SCHEDULING_REFUSAL_CODES: Record<ManualSchedulingRefusal, string> = {
  summary: 'manualSchedulingSummary',
  hammock: 'manualSchedulingHammock',
};

export function manualSchedulingRefusal(
  task: Pick<Task, 'childIds' | 'isHammock' | 'manuallyScheduled'>,
  manual: boolean,
): ManualSchedulingRefusal | null {
  if (!manual || isManuallyScheduled(task)) return null;
  if (task.childIds.length > 0) return 'summary';
  if (task.isHammock === true) return 'hammock';
  return null;
}

export function manualSchedulingPatch(task: Task, manual: boolean): Partial<Task> {
  if (isManuallyScheduled(task) === manual) return {};
  if (!manual) return { manuallyScheduled: undefined };
  return {
    manuallyScheduled: true,
    time: { ...task.time, scheduleStart: computedStart(task), scheduleFinish: computedFinish(task) },
  };
}
