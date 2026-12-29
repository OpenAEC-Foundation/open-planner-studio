import { freeze } from 'immer';
import type { CPMResult } from '@/engine/scheduler/CPMSolver';
import type { WorkCalendar } from '@/types/calendar';
import type { Resource, ResourceAssignment } from '@/types/resource';
import type { Task } from '@/types/task';
import type { Project } from '@/types/project';
import { sameValue } from '@/utils/sameValue';
import { recordById } from '@/utils/collections';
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

type LoadSnapshot = Pick<Snapshot, 'tasks' | 'assignments' | 'resources' | 'calendar' | 'calendars' | 'cpmResult' | 'project'>;
const loadSources = new WeakMap<ResourceLoadResult, ResourceLoadInputs>();

export function rememberResourceLoad(result: ResourceLoadResult | null, input: LoadSnapshot): void {
  if (!result) return;
  const { tasks, assignments, resources, calendar, calendars, cpmResult, project } = input;
  const { schedulingProfile, schedulingOptions, statusDate } = project;
  if (![tasks, assignments, resources, calendar, calendars, cpmResult, schedulingProfile, schedulingOptions].every(Object.isFrozen)) return;
  loadSources.set(result, { tasks, assignments, resources, calendar, calendars, cpmResult,
    project: { schedulingProfile, schedulingOptions, statusDate } });
}

function affectedResources(before: ResourceLoadInputs, next: ResourceLoadInputs): Set<string> | undefined {
  if (next.cpmResult?.error || before.resources !== next.resources
    || before.calendar !== next.calendar || before.calendars !== next.calendars
    || before.project.schedulingProfile !== next.project.schedulingProfile
    || before.project.schedulingOptions !== next.project.schedulingOptions
    || before.project.statusDate !== next.project.statusDate
    || before.tasks.length !== next.tasks.length || before.assignments.length !== next.assignments.length
    || !sameValue(before.cpmResult?.remainingStartByTaskId, next.cpmResult?.remainingStartByTaskId)) return;
  const tasks = new Set<string>();
  for (let i = 0; i < next.tasks.length; i++) {
    if (before.tasks[i] === next.tasks[i]) continue;
    if (before.tasks[i].id !== next.tasks[i].id) return;
    tasks.add(next.tasks[i].id);
  }
  for (let i = 0; i < next.assignments.length; i++) {
    if (before.assignments[i] === next.assignments[i]) continue;
    if (before.assignments[i].taskId !== next.assignments[i].taskId
      || before.assignments[i].resourceId !== next.assignments[i].resourceId) return;
    tasks.add(next.assignments[i].taskId);
  }
  const resources = new Set<string>();
  for (const assignment of next.assignments) {
    if (tasks.has(assignment.taskId)) resources.add(assignment.resourceId);
  }
  return resources;
}

function replaceAffected<T>(current: Record<string, T>, fresh: Record<string, T>, changed: Set<string>): Record<string, T> {
  const updated = Object.assign(recordById<T>(), current);
  for (const id of changed) {
    if (fresh[id] === undefined) delete updated[id];
    else updated[id] = fresh[id];
  }
  return updated;
}

export function resourceLoadOf(next: LoadSnapshot, previous?: ResourceLoadResult | null): ResourceLoadResult | null {
  const source = previous && Object.isFrozen(previous) && loadSources.get(previous);
  const changed = source ? affectedResources(source, next) : undefined;
  if (previous && changed?.size === 0) return previous;
  let assignments = next.assignments;
  if (changed) {
    const tasks = new Set<string>();
    for (const assignment of assignments) {
      if (changed.has(assignment.resourceId)) tasks.add(assignment.taskId);
    }
    assignments = assignments.filter(a => tasks.has(a.taskId));
  }
  const fresh = computeReliableResourceLoad(next.cpmResult, next.resources, assignments, next.tasks, next.calendar, next.calendars,
    effectiveSchedulingOptions(next.project), next.project.statusDate);
  const result = previous && changed && fresh ? {
    load: replaceAffected(previous.load, fresh.load, changed),
    capacity: replaceAffected(previous.capacity, fresh.capacity, changed),
    overallocatedDays: replaceAffected(previous.overallocatedDays, fresh.overallocatedDays, changed),
    overallocatedReasons: replaceAffected(previous.overallocatedReasons, fresh.overallocatedReasons, changed),
    hours: replaceAffected(previous.hours, fresh.hours, changed),
  } : fresh;
  rememberResourceLoad(result, next);
  return freeze(result, true);
}
