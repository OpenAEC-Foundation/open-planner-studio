import type { CPMResult } from '@/engine/scheduler/CPMSolver';
import type { WorkCalendar } from '@/types/calendar';
import type { Resource, ResourceAssignment } from '@/types/resource';
import type { Task } from '@/types/task';
import type { Project } from '@/types/project';
import { sameValue } from '@/utils/sameValue';
import { computeReliableResourceLoad, type ResourceLoadResult } from '@/engine/scheduler/ResourceLoad';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import type { Snapshot } from './snapshot';

export const RESOURCE_LOAD_NEUTRAL_TASK_KEYS: ReadonlySet<keyof Task> = new Set<keyof Task>([
  'name', 'description', 'wbsCode', 'color', 'activityCodes', 'customFields', 'notes', 'externalLinks', 'deadline', 'priority',
]);

interface ResourceLoadInputs {
  tasks: readonly Task[];
  assignments: readonly ResourceAssignment[];
  resources: readonly Resource[];
  calendar: WorkCalendar;
  calendars: readonly WorkCalendar[];
  cpmResult: CPMResult | null;
  project: Pick<Project, 'schedulingProfile' | 'schedulingOptions' | 'statusDate'>;
}

function sameTaskLoad(before: readonly Task[], after: readonly Task[]): boolean {
  if (before === after) return true;
  if (before.length !== after.length) return false;
  for (let i = 0; i < after.length; i++) {
    const a = before[i];
    const b = after[i];
    if (a === b) continue;
    if (a.id !== b.id) return false;
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Task>;
    for (const key of keys) {
      if (a[key] === b[key] || RESOURCE_LOAD_NEUTRAL_TASK_KEYS.has(key)) continue;
      if (!sameValue(a[key], b[key])) return false;
    }
  }
  return true;
}

export function resourceLoadInputsUnchanged(before: ResourceLoadInputs, after: ResourceLoadInputs): boolean {
  if (before.assignments !== after.assignments || before.resources !== after.resources
    || before.calendar !== after.calendar || before.calendars !== after.calendars
    || before.cpmResult !== after.cpmResult
    || before.project.schedulingProfile !== after.project.schedulingProfile
    || before.project.schedulingOptions !== after.project.schedulingOptions
    || before.project.statusDate !== after.project.statusDate) return false;
  return sameTaskLoad(before.tasks, after.tasks);
}

function sameAssignmentLoad(before: readonly ResourceAssignment[], after: readonly ResourceAssignment[]): boolean {
  if (before === after) return true;
  if (before.length !== after.length) return false;
  for (let i = 0; i < after.length; i++) {
    if (before[i] === after[i]) continue;
    const { id: _before, ...left } = before[i];
    const { id: _after, ...right } = after[i];
    if (!sameValue(left, right)) return false;
  }
  return true;
}

export function resourceLoadInputsEqual(before: ResourceLoadInputs, after: ResourceLoadInputs): boolean {
  return sameValue(before.resources, after.resources) && sameValue(before.calendar, after.calendar)
    && sameValue(before.calendars, after.calendars)
    && !before.cpmResult?.error === !after.cpmResult?.error
    && sameValue(before.cpmResult?.remainingStartByTaskId, after.cpmResult?.remainingStartByTaskId)
    && sameValue(before.project.schedulingProfile, after.project.schedulingProfile)
    && sameValue(before.project.schedulingOptions, after.project.schedulingOptions)
    && before.project.statusDate === after.project.statusDate
    && sameAssignmentLoad(before.assignments, after.assignments) && sameTaskLoad(before.tasks, after.tasks);
}

export function resourceLoadOf(
  next: Pick<Snapshot, 'tasks' | 'assignments' | 'resources' | 'calendar' | 'calendars' | 'cpmResult' | 'project'>,
): ResourceLoadResult | null {
  return computeReliableResourceLoad(next.cpmResult, next.resources, next.assignments, next.tasks, next.calendar, next.calendars,
    effectiveSchedulingOptions(next.project), next.project.statusDate);
}
