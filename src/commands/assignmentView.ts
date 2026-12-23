import type { Resource, ResourceAssignment } from '@/types/resource';

export function assignmentView(a: ResourceAssignment, resource: Pick<Resource, 'name'> | undefined) {
  return {
    assignmentId: a.id,
    resourceId: a.resourceId,
    resourceName: resource?.name ?? null,
    unitsPerDay: a.unitsPerDay,
    ...(a.plannedUnitsPerDay !== undefined ? { plannedUnitsPerDay: a.plannedUnitsPerDay } : {}),
    curve: a.curve ?? 'UNIFORM',
    ...(a.plannedWorkMinutes !== undefined ? { plannedWorkMinutes: a.plannedWorkMinutes } : {}),
    ...(a.actualWorkMinutes !== undefined ? { actualWorkMinutes: a.actualWorkMinutes } : {}),
    ...(a.remainingWorkMinutes !== undefined ? { remainingWorkMinutes: a.remainingWorkMinutes } : {}),
    ...(a.costAmount !== undefined ? { costAmount: a.costAmount } : {}),
  };
}
