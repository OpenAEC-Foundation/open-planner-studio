import { ifcObjectSeed, ifcGuid128, type IfcObjectKind, type WriteIFCInput } from '../ifcWriter';
import { stepAssignmentIds } from '../assignmentKeys';
import type { RecordedFieldKey } from '../ifcTaskSlots';
import { recordedFieldsOf, unrecordedOf } from './recordedFields';
import { normalizeComparedBaselines, type Baseline } from '@/types/baseline';
import type { ResourceAssignment, Resource } from '@/types/resource';
import type { Sequence } from '@/types/sequence';
import type { Task, TaskTime } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { resolveAcyclicParents } from '../acyclicParents';
import { hourTaskScheduleDuration } from '@/utils/taskDuration';
import { hourRemainingDays } from '@/engine/taskMutationRules';
import { derivedTaskStatus, remainingIsDerived } from './fields/taskFields';
import { withCarriedLag } from './fields/sequenceFields';
import { hourDurationIsDerived } from './projection';
import { intendedGlobalIds } from './identity';
import { IfcxWriteRefusedError } from './ifcxErrors';
import type { CanonicalPlanning } from './ownFile';
import type { IfcxModelReferences } from './modelReferences';
import { projectForWbsRoundTrip } from '@/utils/wbs';
import { MINUTE_MODEL_TIME_MODEL } from '../ifcConstants';
import { hasOwn, isFiniteNumber } from '@/utils/guards';

type Given = WriteIFCInput & IfcxModelReferences;

const RECALCULATION_CACHE_KEYS = ['calculatedFromStart', 'floatPath', 'interferingFloat', 'isNearCritical', 'progressBeforeRecalculation'] as const;
const UNNAMED_KINDS: ReadonlySet<IfcObjectKind> = new Set(['asgn', 'bl']);
const FILE_KINDS: ReadonlySet<string> = new Set<IfcObjectKind>(['proj', 'wp', 'ws', 'cal', 'task', 'seq', 'res']);

function inconsistent(detail: string, field: string): IfcxWriteRefusedError {
  return new IfcxWriteRefusedError('inconsistent', detail, [field]);
}

function renamed(kind: IfcObjectKind, prefix: string, ids: readonly string[], intended: ReadonlyMap<string, string>, globalIds: Record<string, string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const id of ids) {
    const guid = intended.get(ifcObjectSeed(kind, id))!;
    const next = `${prefix}-ifc-${guid}`;
    const seed = ifcObjectSeed(kind, next);
    if (globalIds[seed] !== undefined) throw inconsistent(`${id} krijgt het id ${next}, dat al bij een ander object hoort`, `${kind}.id`);
    globalIds[seed] = guid;
    out.set(id, next);
  }
  return out;
}

function settledTime(task: Task, calendar: WorkCalendar): TaskTime {
  const time = { ...task.time };
  for (const key of RECALCULATION_CACHE_KEYS) delete (time as unknown as Record<string, unknown>)[key];
  if (time.scheduleDuration === undefined && hourDurationIsDerived(task, calendar) && isFiniteNumber(time.durationMinutes)) {
    time.scheduleDuration = hourTaskScheduleDuration(time.durationMinutes, calendar);
  }
  if (time.remainingTime === undefined && remainingIsDerived(time) && isFiniteNumber(time.remainingMinutes)) {
    time.remainingTime = hourRemainingDays(time, time.remainingMinutes);
  }
  if (time.scheduleDuration === undefined) {
    throw new IfcxWriteRefusedError('invalid', `Taak ${task.id} heeft geen duur`, ['openaec::ops::task.time.scheduleDuration']);
  }
  return time;
}

function settledTree(tasks: readonly Task[], calendarIds: ReadonlySet<string>): Task[] {
  const ids = new Set(tasks.map(task => task.id));
  const parentOf = new Map<string, string>();
  const childLists = new Map<string, string[]>();
  for (const task of tasks) {
    const children = [...new Set(task.childIds)].filter(child => ids.has(child));
    for (const child of children) parentOf.set(child, task.id);
    childLists.set(task.id, children);
  }
  return tasks.map(task => {
    const { calendarId, ...rest } = task;
    return {
      ...rest, parentId: parentOf.get(task.id) ?? null, childIds: childLists.get(task.id)!,
      ...(calendarId && calendarIds.has(calendarId) ? { calendarId } : {}),
    };
  });
}

function settledResources(resources: readonly Resource[], calendarIds: ReadonlySet<string>): Resource[] {
  const ids = new Set(resources.map(resource => resource.id));
  return resources.map(({ calendarId, parentId, availability: _deprecated, ...resource }) => ({
    ...resource,
    ...(calendarId && calendarIds.has(calendarId) ? { calendarId } : {}),
    ...(parentId != null && ids.has(parentId) ? { parentId } : {}),
  }));
}

function libraryItemIdsOf(given: Given, calendarIds: ReadonlyMap<string, string>, resourceIds: ReadonlyMap<string, string>): Record<string, string> {
  const pool = given.libraryPool!;
  const item = (id: string) => given.libraryItemIds?.[id] ?? id;
  return Object.fromEntries([
    ...pool.calendars.flatMap(calendar => (calendarIds.has(calendar.id) ? [[calendarIds.get(calendar.id)!, item(calendar.id)]] : [])),
    ...pool.resources.flatMap(resource => (resourceIds.has(resource.id) ? [[resourceIds.get(resource.id)!, item(resource.id)]] : [])),
  ]);
}

export function filePlanning(given: Given, intended: ReadonlyMap<string, string>, literalGiven: readonly string[]): CanonicalPlanning {
  const reserved = new Set(Object.values(given.ifcGlobalIds ?? {}));
  for (const [seed, guid] of intended) {
    if (reserved.has(guid) && !given.ifcGlobalIds?.[seed] && FILE_KINDS.has(seed.slice(0, seed.indexOf(':')))) {
      throw inconsistent(`${seed} krijgt de GlobalId ${guid}, die de planning al aan een ander object gaf`, 'globalId');
    }
  }
  const projectCalendarId = given.calendar.id;
  if (given.project.calendarId !== projectCalendarId) {
    throw inconsistent(`Het project wijst kalender ${given.project.calendarId} aan, de planning geeft kalender ${projectCalendarId}`, 'project.calendarId');
  }
  const knownCalendars = new Set([projectCalendarId, ...(given.resourceCalendars ?? []).map(calendar => calendar.id)]);
  const tasksGiven = settledTree(given.tasks, knownCalendars);
  if (!resolveAcyclicParents(new Map(tasksGiven.map(task => [task.id, task])))) throw inconsistent('De IFCX-taakboom bevat een cyclus', 'parent');
  const resourcesGiven = settledResources(given.resources ?? [], knownCalendars);
  const referenced = new Set<string>();
  for (const resource of resourcesGiven) if (resource.calendarId !== undefined) referenced.add(resource.calendarId);
  for (const task of tasksGiven) if (task.calendarId !== undefined) referenced.add(task.calendarId);
  const library = (given.resourceCalendars ?? []).filter(calendar => calendar.id !== projectCalendarId);
  const libraryCalendars = [...library.filter(calendar => referenced.has(calendar.id)), ...library.filter(calendar => !referenced.has(calendar.id))];
  const globalIds: Record<string, string> = {};
  const calendarIds = renamed('cal', 'rescal', libraryCalendars.map(calendar => calendar.id), intended, globalIds);
  const sequenceIds = renamed('seq', 'seq', given.sequences.map(sequence => sequence.id), intended, globalIds);
  const resourceIds = renamed('res', 'res', resourcesGiven.map(resource => resource.id), intended, globalIds);
  const calendarOf = (id: string | undefined) => (id === undefined ? id : calendarIds.get(id) ?? id);
  const resourceOf = (id: string) => resourceIds.get(id) ?? id;

  const resourceCalendars: WorkCalendar[] = libraryCalendars.map(calendar => ({ ...calendar, id: calendarIds.get(calendar.id)! }));
  const resources: Resource[] = resourcesGiven.map(resource => ({
    ...resource, id: resourceIds.get(resource.id)!,
    ...(resource.parentId !== undefined ? { parentId: resourceOf(resource.parentId) } : {}),
    ...(resource.calendarId !== undefined ? { calendarId: calendarOf(resource.calendarId) } : {}),
  }));
  const byTask = new Map<string, ResourceAssignment[]>();
  for (const assignment of given.assignments ?? []) {
    let list = byTask.get(assignment.taskId);
    if (!list) byTask.set(assignment.taskId, list = []);
    const { curve, ...rest } = assignment;
    list.push({ ...rest, ...(curve === undefined || curve === 'UNIFORM' ? {} : { curve }), resourceId: resourceOf(assignment.resourceId) });
  }
  const grouped = [...byTask.values()].flat();
  const reverseResource = new Map([...resourceIds].map(([from, to]) => [to, from]));
  const resourceGuid = (id: string) => globalIds[ifcObjectSeed('res', id)] ?? reverseResource.get(id) ?? id;
  const assignmentIds = stepAssignmentIds(grouped, resourceGuid);
  const assignments = grouped.map((assignment, index) => ({ ...assignment, id: assignmentIds[index] }));
  const resourceIdsByTask = new Map<string, string[]>();
  for (const assignment of assignments) {
    let list = resourceIdsByTask.get(assignment.taskId);
    if (!list) resourceIdsByTask.set(assignment.taskId, list = []);
    if (!list.includes(assignment.resourceId)) list.push(assignment.resourceId);
  }
  const recordedFields: Record<string, RecordedFieldKey[]> = Object.create(null);
  const givenFields = given.recordedFields;
  const withheld = given.withheldTaskTimeFields;
  const calendarsGiven = given.resourceCalendars ?? [];
  const tasks: Task[] = tasksGiven.map(task => {
    const time = settledTime(task, resolveCalendar(task.calendarId, calendarsGiven, given.calendar));
    const next: Task = { ...task, time, status: derivedTaskStatus(time), resourceIds: resourceIdsByTask.get(task.id) ?? [] };
    const named = givenFields && hasOwn(givenFields, task.id) ? givenFields[task.id] : undefined;
    const held = withheld && hasOwn(withheld, task.id) ? withheld[task.id] : [];
    recordedFields[task.id] = recordedFieldsOf(next, [...unrecordedOf(next, named), ...held]);
    if (task.calendarId !== undefined) next.calendarId = calendarOf(task.calendarId);
    if (task.timephasedContours) {
      next.timephasedContours = task.timephasedContours.map(contour =>
        (contour.resourceId === undefined ? contour : { ...contour, resourceId: resourceOf(contour.resourceId) }));
    }
    if (task.timephasedDurationWalks) {
      next.timephasedDurationWalks = task.timephasedDurationWalks.map(walk => ({ ...walk, resourceCalendarId: calendarOf(walk.resourceCalendarId)! }));
    }
    return next;
  });
  const sequences = given.sequences.map(sequence => ({ ...withCarriedLag(sequence), id: sequenceIds.get(sequence.id)! }) as Sequence);

  const liveTasks = new Set(given.tasks.map(task => task.id));
  const taskGuid = (id: string) => given.ifcGlobalIds?.[ifcObjectSeed('task', id)] || ifcGuid128(ifcObjectSeed('task', id));
  const removedGuid = (id: string) => (given.baselineOrphanGuids && hasOwn(given.baselineOrphanGuids, id) ? given.baselineOrphanGuids[id] : taskGuid(id));
  const liveGuids = new Set(given.tasks.map(task => taskGuid(task.id)));
  const orphans: Record<string, string> = {};
  const baselines: Baseline[] = given.baselines ?? [];
  for (const baseline of baselines) {
    for (const row of baseline.tasks) {
      if (liveTasks.has(row.taskId)) continue;
      const guid = removedGuid(row.taskId);
      if (liveGuids.has(guid)) throw inconsistent(`Baseline ${baseline.id} noemt taak ${row.taskId} met de GlobalId van een bestaande taak`, 'baseline.tasks');
      Object.defineProperty(orphans, row.taskId, { value: guid, enumerable: true, writable: true, configurable: true });
    }
  }
  const { ifcSchemaUnconfirmed: _question, ...ownProject } = given.project;
  const leveling = ownProject.schedulingOptions?.leveling;
  if (leveling?.resources) {
    ownProject.schedulingOptions = { ...ownProject.schedulingOptions, leveling: { ...leveling, resources: leveling.resources.map(entry =>
      (resourceIds.has(entry.resourceId) ? { ...entry, resourceId: resourceIds.get(entry.resourceId)! } : entry)) } };
  }
  const activeBaselineId = baselines.some(baseline => baseline.id === given.activeBaselineId) ? given.activeBaselineId! : null;
  const planning = {
    project: projectForWbsRoundTrip(ownProject, tasks),
    calendar: given.calendar,
    tasks,
    sequences,
    resources,
    assignments,
    resourceCalendars,
    activityCodeTypes: given.activityCodeTypes ?? [],
    customFieldDefs: given.customFieldDefs ?? [],
    customTaskTypes: given.customTaskTypes ?? [],
    baselines,
    activeBaselineId,
    comparedBaselineIds: normalizeComparedBaselines(given.comparedBaselineIds, baselines, activeBaselineId),
    recordedFields,
    recordedTimesOrigin: 'ifc-own',
    importPristine: given.importPristine === true,
    ...(given.minuteModelPending ? { minuteModelPending: true } : { timeModel: MINUTE_MODEL_TIME_MODEL }),
    ...(given.recordedSourceFormat !== undefined ? { recordedSourceFormat: given.recordedSourceFormat } : {}),
    ...(Object.keys(orphans).length > 0 ? { baselineOrphanGuids: orphans } : {}),
    ...(given.libraryPool ? { libraryPool: given.libraryPool, libraryItemIds: libraryItemIdsOf(given, calendarIds, resourceIds) } : {}),
  } as CanonicalPlanning;
  const seeds = given.ifcGlobalIds ?? {};
  const keep = (kind: IfcObjectKind, id: string) => {
    const guid = seeds[ifcObjectSeed(kind, id)];
    if (guid) globalIds[ifcObjectSeed(kind, id)] = guid;
  };
  for (const kind of ['proj', 'wp', 'ws'] as const) keep(kind, given.project.id);
  keep('cal', projectCalendarId);
  for (const task of given.tasks) keep('task', task.id);
  if (given.modelSource || given.sourcePaths) {
    stepAssignmentIds(given.assignments ?? [], id => intended.get(ifcObjectSeed('res', id))!).forEach((canonical, index) => {
      const guid = seeds[ifcObjectSeed('asgn', given.assignments![index].id)];
      if (guid) globalIds[ifcObjectSeed('asgn', canonical)] = guid;
    });
    for (const baseline of baselines) keep('bl', baseline.id);
  }
  const literalSet = new Set(literalGiven);
  const literal = [projectCalendarId, ...libraryCalendars.map(calendar => calendar.id)].filter(id => literalSet.has(id)).map(id => calendarIds.get(id) ?? id);
  if (literal.length > 0) planning.ifcLiteralCalendarIds = literal;
  const unchanged = (kind: IfcObjectKind, id: string) => {
    const seed = ifcObjectSeed(kind, id);
    const guid = intended.get(seed);
    if (guid && !globalIds[seed]) globalIds[seed] = guid;
  };
  for (const kind of ['proj', 'wp', 'ws'] as const) unchanged(kind, given.project.id);
  unchanged('cal', projectCalendarId);
  for (const task of given.tasks) unchanged('task', task.id);
  planning.ifcGlobalIds = globalIds;
  for (const [seed, globalId] of intendedGlobalIds(planning, UNNAMED_KINDS)) if (!globalIds[seed]) globalIds[seed] = globalId;
  const issued = new Map<string, string>();
  for (const seed in globalIds) {
    const owner = issued.get(globalIds[seed]);
    if (owner !== undefined) throw inconsistent(`${seed} en ${owner} krijgen dezelfde GlobalId ${globalIds[seed]}`, 'globalId');
    issued.set(globalIds[seed], seed);
  }
  return planning;
}
