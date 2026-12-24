import type { Resource } from '@/types/resource';

export function resourceView(r: Resource) {
  return {
    name: r.name,
    type: r.type,
    maxUnits: r.maxUnits,
    ...(typeof r.costPerHour === 'number' ? { costPerHour: r.costPerHour } : {}),
    ...(r.unitOfMeasure ? { unitOfMeasure: r.unitOfMeasure } : {}),
    ...(r.calendarId ? { calendarId: r.calendarId } : {}),
    ...(r.description ? { description: r.description } : {}),
    ...(r.parentId ? { parentId: r.parentId } : {}),
    ...(r.availabilitySteps && r.availabilitySteps.length > 0 ? { availabilitySteps: r.availabilitySteps } : {}),
    ...(r.color ? { color: r.color } : {}),
  };
}
