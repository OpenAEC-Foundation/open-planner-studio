import type { WorkCalendar } from '@/types/calendar';
import type { Project } from '@/types/project';
import type { Task } from '@/types/task';
import { isTaskActualPastStatusDate } from '@/engine/taskMutationRules';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import { isPinnedInProgress } from '@/engine/scheduler/duration';
import { isManuallyScheduled } from '@/utils/manualScheduling';
import { isSummaryTask } from '@/utils/taskHierarchy';

export function usesExpectedFinish(project: Pick<Project, 'schedulingOptions' | 'schedulingProfile'>): boolean {
  return effectiveSchedulingOptions(project).useExpectedFinishDates !== false;
}

export function expectedFinishOf(task: Task): string | undefined {
  return task.p6ExpectedFinish;
}

export function allowsExpectedFinish(task: Task): boolean {
  return !task.isMilestone && !task.isHammock && !isSummaryTask(task) && !isManuallyScheduled(task);
}

export function expectedFinishCounts(task: Task): boolean {
  return isPinnedInProgress(task.time) && allowsExpectedFinish(task);
}

export function expectedFinishNotPossible(task: Task, refusedDates: Readonly<Record<string, string>> | undefined): boolean {
  const expected = expectedFinishOf(task);
  return !!expected && expectedFinishCounts(task) && refusedDates?.[task.id] === expected;
}

export function actualAfterStatusDate(
  task: Task, field: 'actualStart' | 'actualFinish', statusDate: string | undefined, calendar?: WorkCalendar,
): string | undefined {
  const date = task.time[field];
  return statusDate && date && !isSummaryTask(task) && isTaskActualPastStatusDate(task, field, date, statusDate, calendar)
    ? date : undefined;
}
