import type { ImportResult } from '@/services/importTypes';
import type { NotifyInput } from '@/state/slices/types';
import { isSummaryTask } from '@/utils/taskHierarchy';

export function summaryAssignmentsNotice(
  results: readonly Pick<ImportResult, 'tasks' | 'assignments'>[],
): NotifyInput | undefined {
  const count = results.reduce((total, { tasks, assignments }) => {
    const summaryIds = new Set(tasks.filter(isSummaryTask).map(task => task.id));
    return total + assignments.filter(assignment => summaryIds.has(assignment.taskId)).length;
  }, 0);
  if (count === 0) return undefined;
  return { severity: 'info', messageKey: 'notifications.uncountedSummaryAssignments', params: { count } };
}
