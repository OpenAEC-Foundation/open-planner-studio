import type { Task } from '@/types/task';
import { sameValue } from '@/utils/sameValue';
import { planningInputOf } from './failedSolveGate';
const DATE_NEUTRAL_TASK_FIELDS: ReadonlySet<string> = new Set([
  'name', 'description', 'wbsCode', 'color', 'notes', 'activityCodes', 'customFields',
  'taskType', 'customTaskTypeId', 'workRule',
]);

export function changesOnlyDateNeutralFields(before: Task, after: Task): boolean {
  if (before === after) return true;
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof Task>;
  for (const key of keys) {
    if (sameValue(before[key], after[key])) continue;
    if (!DATE_NEUTRAL_TASK_FIELDS.has(key)) return false;
  }
  return true;
}

type PlanningState = Parameters<typeof planningInputOf>[0];

export function changesPlanningDates(before: PlanningState, after: PlanningState, settledByAssignments: ReadonlySet<string>): boolean {
  if (before.tasks.length !== after.tasks.length) return true;
  const sameDates = after.tasks.every((task, i) => before.tasks[i].id === task.id
    && (settledByAssignments.has(task.id) || changesOnlyDateNeutralFields(before.tasks[i], task)));
  if (!sameDates) return true;
  const { tasks: _beforeTasks, ...beforeInput } = planningInputOf(before);
  const { tasks: _afterTasks, ...afterInput } = planningInputOf(after);
  return !sameValue(beforeInput, afterInput);
}
