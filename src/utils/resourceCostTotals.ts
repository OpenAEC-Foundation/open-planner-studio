import { isCostResource, type Resource, type ResourceAssignment } from '@/types/resource';
import type { Task } from '@/types/task';
import { isLeafTask } from '@/utils/taskHierarchy';
import { recordById } from '@/utils/collections';

export function workCost(resource: Resource | undefined, hours: number | undefined): number | undefined {
  if (!resource || isCostResource(resource) || hours === undefined || resource.costPerHour == null) return undefined;
  return hours * resource.costPerHour;
}

export function fixedCost(
  resource: Resource | undefined, assignment: ResourceAssignment, task: Task | undefined,
): number | undefined {
  return isCostResource(resource) && isLeafTask(task) ? assignment.costAmount : undefined;
}

export function resourceCostTotals(
  resources: readonly Resource[],
  assignments: readonly ResourceAssignment[],
  hours: Readonly<Record<string, number>> | undefined,
  tasks: readonly Task[],
): Record<string, number | undefined> {
  const resourceById = new Map(resources.map(r => [r.id, r]));
  const taskById = new Map(tasks.map(t => [t.id, t]));
  const fixedSums = new Map<string, number>();
  for (const a of assignments) {
    const amount = fixedCost(resourceById.get(a.resourceId), a, taskById.get(a.taskId));
    if (amount !== undefined) fixedSums.set(a.resourceId, (fixedSums.get(a.resourceId) ?? 0) + amount);
  }
  const map: Record<string, number | undefined> = recordById();
  for (const r of resources) map[r.id] = isCostResource(r) ? fixedSums.get(r.id) : workCost(r, hours?.[r.id]);
  return map;
}
