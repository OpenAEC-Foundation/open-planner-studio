import type { ResourceAssignment } from '@/types/resource';
import { recordById } from '@/utils/collections';
import type { ResourceLoadResult } from './ResourceLoad';

export function resourcesForTasks(assignments: readonly ResourceAssignment[], tasks: ReadonlySet<string>): Set<string> {
  const resources = new Set<string>();
  for (const assignment of assignments) {
    if (tasks.has(assignment.taskId)) resources.add(assignment.resourceId);
  }
  return resources;
}

export function assignmentsForResources(assignments: ResourceAssignment[], resources: ReadonlySet<string>): ResourceAssignment[] {
  const tasks = new Set<string>();
  for (const assignment of assignments) {
    if (resources.has(assignment.resourceId)) tasks.add(assignment.taskId);
  }
  return assignments.filter(a => tasks.has(a.taskId));
}

function replaceAffected<T>(current: Record<string, T>, fresh: Record<string, T>, changed: Set<string>): Record<string, T> {
  const updated = Object.assign(recordById<T>(), current);
  for (const id of changed) {
    if (fresh[id] === undefined) delete updated[id];
    else updated[id] = fresh[id];
  }
  return updated;
}

export function mergeResourceLoad(
  previous: ResourceLoadResult, fresh: ResourceLoadResult, changed: Set<string>,
): ResourceLoadResult {
  if (!changed.size) return previous;
  return {
    load: replaceAffected(previous.load, fresh.load, changed),
    capacity: replaceAffected(previous.capacity, fresh.capacity, changed),
    overallocatedDays: replaceAffected(previous.overallocatedDays, fresh.overallocatedDays, changed),
    overallocatedReasons: replaceAffected(previous.overallocatedReasons, fresh.overallocatedReasons, changed),
    hours: replaceAffected(previous.hours, fresh.hours, changed),
  };
}
