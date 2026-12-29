import type { Resource, ResourceAssignment } from '@/types/resource';
import type { Task, TaskTime } from '@/types/task';
import type { CPMResult } from './CPMSolver';
import { cloneTasksForSolve, solveProject, type SolveProjectInput } from './solveProject';
import { computeReliableResourceLoad, type ResourceLoadResult } from './ResourceLoad';
import { assignmentsForResources, resourcesForTasks } from './resourceLoadChanges';
import { isPinnedInProgress } from './duration';
import { buildShiftReport, type ShiftBasis, type ShiftReport } from './shiftExplanation';

export interface ScheduleRequest {
  input: SolveProjectInput;
  resources: Resource[];
  assignments: ResourceAssignment[];
  currentLoad?: ResourceLoadResult;
  shift?: { basis: ShiftBasis | null; previousProjectEnd?: string };
}

export interface ScheduleCalculation {
  result: CPMResult;
  changes: { index: number; time: TaskTime; status: Task['status'] }[];
  resourceLoad: ResourceLoadResult | null;
  report?: ShiftReport;
}

function sameTaskTime(a: TaskTime, b: TaskTime): boolean {
  const keys = Object.keys(a) as (keyof TaskTime)[];
  return keys.length === Object.keys(b).length && keys.every(key =>
    Object.prototype.hasOwnProperty.call(b, key) && (a[key] === b[key] || Object.is(a[key], b[key])));
}

export function calculateSchedule(
  { input, resources, assignments, shift }: ScheduleRequest, changesOnly = false,
): ScheduleCalculation & { changedResources?: Set<string> } {
  const tasks = cloneTasksForSolve(input.tasks);
  const result = solveProject({ ...input, tasks });
  if (result.error) return { result, changes: [], resourceLoad: null };
  const { calendar, calendars, schedulingOptions, dataDate } = input;
  const report = shift && buildShiftReport({
    ...shift, tasksBefore: input.tasks, tasksAfter: tasks, result, calendar, calendars, assignments, statusDate: dataDate,
  });
  const changes: ScheduleCalculation['changes'] = [];
  for (let index = 0; index < tasks.length; index++) {
    const { time, status } = tasks[index];
    const before = input.tasks[index];
    if (status !== before.status || !sameTaskTime(time, before.time)) changes.push({ index, time, status });
  }
  let changedResources: Set<string> | undefined;
  if (changesOnly) {
    const dirty = new Set(changes.map(({ index }) => tasks[index].id));
    if (dataDate) {
      for (const task of tasks) if (isPinnedInProgress(task.time)) dirty.add(task.id);
    }
    changedResources = resourcesForTasks(assignments, dirty);
  }
  const resourceLoad = changedResources?.size === 0 ? null : computeReliableResourceLoad(
    result, resources, changedResources ? assignmentsForResources(assignments, changedResources) : assignments,
    tasks, calendar, calendars, schedulingOptions, dataDate,
  );
  return { result, changes, resourceLoad, report, changedResources };
}
