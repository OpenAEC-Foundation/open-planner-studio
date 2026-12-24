import type { WorkCalendar } from '@/types/calendar';
import type { Project } from '@/types/project';
import type { Task } from '@/types/task';
import { isActualPastStatusDate, isTaskActualPastStatusDate } from '@/engine/taskMutationRules';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import { isElapsedTask, isPinnedInProgress } from '@/engine/scheduler/duration';
import { isManuallyScheduled } from '@/utils/manualScheduling';
import { isSummaryTask } from '@/utils/taskHierarchy';

export function usesExpectedFinish(project: Pick<Project, 'schedulingOptions' | 'schedulingProfile'>): boolean {
  return effectiveSchedulingOptions(project).useExpectedFinishDates !== false;
}

export function expectedFinishOf(task: Task): string | undefined {
  return task.p6ExpectedFinish;
}

export function expectedFinishCounts(task: Task): boolean {
  return isPinnedInProgress(task.time) && !task.isMilestone && !task.isHammock
    && !isSummaryTask(task) && !isManuallyScheduled(task);
}

export function expectedFinishPassed(task: Task, statusDate: string | undefined, calendar?: WorkCalendar): boolean {
  const expected = expectedFinishOf(task);
  return !!statusDate && !!expected && expectedFinishCounts(task)
    && !isActualPastStatusDate(expected, statusDate, isElapsedTask(task) ? undefined : calendar, 'end');
}

export function actualAfterStatusDate(
  task: Task, field: 'actualStart' | 'actualFinish', statusDate: string | undefined, calendar?: WorkCalendar,
): string | undefined {
  const date = task.time[field];
  return statusDate && date && !isSummaryTask(task) && isTaskActualPastStatusDate(task, field, date, statusDate, calendar)
    ? date : undefined;
}
