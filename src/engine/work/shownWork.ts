import type { ResourceAssignment } from '@/types/resource';
import type { Task, TaskTimephasedContour } from '@/types/task';
import { contourWorkAtProgress } from '@/engine/contour/contourEngine';
import { remainingMinutesOf, totalMinutesOf } from './workRuleApply';

export function shownRemainingWorkMinutes(
  task: Task,
  assignment: Pick<ResourceAssignment, 'unitsPerDay' | 'actualWorkMinutes' | 'remainingWorkMinutes'>,
  contour: TaskTimephasedContour | undefined,
  hoursPerDay: number,
): number {
  if (assignment.remainingWorkMinutes !== undefined) return assignment.remainingWorkMinutes;
  const remaining = remainingMinutesOf(task, { hoursPerDay });
  return contour
    ? contourWorkAtProgress(contour.periods, remaining, totalMinutesOf(task, { hoursPerDay }), assignment.actualWorkMinutes).remainingWorkMinutes
    : remaining * assignment.unitsPerDay;
}

export function shownWorkHours(minutes: number): number {
  return Math.round((minutes / 60) * 100) / 100;
}
