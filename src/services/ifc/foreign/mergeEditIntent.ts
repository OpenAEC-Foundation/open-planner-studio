import type { WriteIFCInput } from '../ifcWriter';
import type { RenameIndex } from './mergeTaskNameVerification';
import type { Task } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import type { Project } from '@/types/project';
import { SEQUENCE_TYPES, type Sequence } from '@/types/sequence';
import { isValidUnits, RESOURCE_TYPES, type Resource, type ResourceAssignment } from '@/types/resource';

type PathPart = string | number | { readonly id: string };
type Path = readonly PathPart[];

export type IfcEdit =
  | { readonly path: Path; readonly kind: 'set'; readonly value: unknown }
  | { readonly path: Path; readonly kind: 'remove' }
  | { readonly path: Path; readonly kind: 'order'; readonly keys: readonly string[] };

export interface TaskRename {
  readonly id: string;
  readonly name: string;
}

export function taskRenameIntent(before: WriteIFCInput, after: WriteIFCInput): TaskRename | undefined {
  return renameFromEdits(describeIfcEdits(before, after));
}

function renameFromEdits(edits: readonly IfcEdit[]): TaskRename | undefined {
  const [edit] = edits;
  if (edits.length !== 1 || edit.kind !== 'set' || edit.path.length !== 3 || typeof edit.value !== 'string' || !edit.value.trim()) return undefined;
  const [collection, target, field] = edit.path;
  return collection === 'tasks' && typeof target === 'object' && field === 'name' ? { id: target.id, name: edit.value } : undefined;
}

export interface TaskTimeEdit {
  readonly position: number;
  readonly id: Task['id'];
  readonly time: Task['time'];
  readonly status: Task['status'];
}

type TaskPosition = Pick<Task, 'id' | 'parentId' | 'childIds' | 'wbsCode'>;

export interface TaskStructureEdit {
  readonly order: readonly string[];
  readonly changed: readonly TaskPosition[];
  readonly added: readonly Task[];
  readonly removed: readonly string[];
}

export interface RelationEdit {
  readonly changed: readonly Sequence[];
  readonly added: readonly Sequence[];
  readonly removed: readonly string[];
}

interface CollectionPlacement {
  readonly id: string;
  readonly after: string | null;
}

interface CollectionEdit<T> {
  readonly changed: readonly T[];
  readonly added: readonly T[];
  readonly removed: readonly string[];
  readonly placed: readonly CollectionPlacement[];
}

export interface ResourceEdit {
  readonly resources?: CollectionEdit<Resource>;
  readonly assignments?: CollectionEdit<ResourceAssignment>;
  readonly tasks: readonly Pick<Task, 'id' | 'resourceIds'>[];
}

export interface CalendarEdit {
  readonly calendar?: WorkCalendar;
  readonly library?: CollectionEdit<WorkCalendar>;
  readonly tasks: readonly { readonly position: number; readonly task: Task }[];
  readonly resources: readonly Pick<Resource, 'id' | 'calendarId'>[];
  readonly assignments?: CollectionEdit<ResourceAssignment>;
}

const projectMetadataKeys = ['baselines', 'activeBaselineId', 'comparedBaselineIds', 'activityCodeTypes', 'customFieldDefs', 'customTaskTypes'] as const;
type ProjectMetadata = Pick<WriteIFCInput, (typeof projectMetadataKeys)[number]>;

export interface ProjectSettingsEdit {
  readonly project?: Project;
  readonly metadata: ProjectMetadata;
  readonly tasks: readonly { readonly position: number; readonly task: Task }[];
}

export type TaskSaveIntent = { readonly kind: 'rename'; readonly edit: TaskRename }
  | { readonly kind: 'task-time'; readonly edits: readonly TaskTimeEdit[] }
  | { readonly kind: 'task-structure'; readonly edit: TaskStructureEdit }
  | { readonly kind: 'relations'; readonly edit: RelationEdit }
  | { readonly kind: 'resources'; readonly edit: ResourceEdit }
  | { readonly kind: 'calendars'; readonly edit: CalendarEdit }
  | { readonly kind: 'project-settings'; readonly edit: ProjectSettingsEdit };

export function proofCanWrite(intent: TaskSaveIntent, proof: RenameIndex): boolean {
  return proofCanWriteKind(intent.kind, proof);
}

export const PROVEN_KINDS = ['rename', 'task-time', 'task-structure', 'relations', 'resources', 'calendars', 'project-settings'] as const;

export function proofCanWriteKind(kind: TaskSaveIntent['kind'], proof: RenameIndex): boolean {
  if (proof.requiresWholePlanningProjection) return false;
  switch (kind) {
    case 'rename': return true;
    case 'task-time': return !!(proof.taskSpans && proof.taskProperties && proof.recoveryPlan);
    case 'task-structure': return !!(proof.taskStructure && proof.taskProperties && proof.recoveryPlan);
    case 'relations': return !!(proof.taskStructure && proof.recoveryPlan);
    case 'resources': return !!(proof.taskStructure && proof.taskProperties && proof.recoveryPlan);
    case 'calendars': return !!(proof.taskStructure && proof.taskProperties && proof.recoveryPlan);
    case 'project-settings': return !!(proof.taskStructure && proof.taskProperties && proof.recoveryPlan);
  }
}

export function proofCanWritePlanning(proof: RenameIndex): boolean {
  return !!(proof.taskStructure && proof.taskStructure.lineOffset === undefined && proof.recoveryPlan
    && (!proof.mixedPlanning || proof.storedProjectionInput));
}

const planEditFields = new Set(['tasks', 'writeMode']);
const taskTimeFields = new Set(['time', 'status']);
const planStructureFields = new Set(['tasks', 'writeMode', 'sequences', 'assignments']);
const taskStructureFields = new Set(['parentId', 'childIds', 'wbsCode']);
const planRelationFields = new Set(['sequences', 'writeMode']);
const planResourceFields = new Set(['resources', 'assignments', 'tasks', 'writeMode']);
const taskResourceFields = new Set(['resourceIds']);
const planCalendarFields = new Set(['project', 'calendar', 'resourceCalendars', 'tasks', 'resources', 'assignments', 'writeMode']);
const projectCalendarField = new Set(['calendarId']);
const resourceCalendarField = new Set(['calendarId']);
const taskCalendarFields = new Set(['calendarId', 'time', 'splitGaps', 'timephasedStartAnchor', 'timephasedFinishFloor', 'timephasedDurationWalks']);
const assignmentCalendarFields = new Set(['unitsPerDay', 'workMinutes', 'timephased', 'curve']);
const planProjectFields = new Set(['project', 'tasks', 'writeMode', ...projectMetadataKeys]);
const taskMetadataFields = new Set([
  'description', 'priority', 'mandatory', 'color', 'notes', 'activityCodes', 'customFields', 'taskType', 'customTaskTypeId',
  'constraint', 'constraint2', 'deadline', 'workRule', 'manuallyScheduled', 'effortDriven',
]);

function retainedProjectIdentity(before: Project, after: Project): boolean {
  return before.id === after.id && before.calendarId === after.calendarId && before.ifcSchema === after.ifcSchema
    && before.ifcSchemaUnconfirmed === after.ifcSchemaUnconfirmed;
}

function projectSettingsIntent(before: WriteIFCInput, after: WriteIFCInput): TaskSaveIntent | undefined {
  if (before.tasks.length !== after.tasks.length || !sameFields(before, after, planProjectFields)
    || !retainedProjectIdentity(before.project, after.project)) return undefined;
  const project = sameWriteValue(before.project, after.project) ? undefined : after.project;
  const metadata: ProjectMetadata = {};
  let changedMetadata = false;
  for (const key of projectMetadataKeys) if (!sameWriteValue(before[key], after[key])) {
    Object.assign(metadata, { [key]: after[key] });
    changedMetadata = true;
  }
  const tasks: ProjectSettingsEdit['tasks'][number][] = [];
  if (before.tasks !== after.tasks) for (let position = 0; position < after.tasks.length; position++) {
    const old = before.tasks[position], task = after.tasks[position];
    if (sameWriteValue(old, task)) continue;
    if (!sameFields(old, task, taskMetadataFields)) return undefined;
    tasks.push({ position, task });
  }
  return project || changedMetadata || tasks.length ? { kind: 'project-settings', edit: { project, metadata, tasks } } : undefined;
}

export function applyProjectSettings(before: WriteIFCInput, edit: ProjectSettingsEdit): WriteIFCInput | undefined {
  const project = edit.project ?? before.project;
  if (!retainedProjectIdentity(before.project, project)) return undefined;
  const metadata: ProjectMetadata = {};
  for (const key of projectMetadataKeys) if (Object.prototype.hasOwnProperty.call(edit.metadata, key)) {
    Object.assign(metadata, { [key]: edit.metadata[key] });
  }
  const tasks = edit.tasks.length ? before.tasks.slice() : before.tasks;
  const edited = new Set<number>();
  for (const { position, task } of edit.tasks) {
    if (!Number.isInteger(position) || !before.tasks[position] || edited.has(position)
      || !sameFields(before.tasks[position], task, taskMetadataFields)) return undefined;
    edited.add(position);
    tasks[position] = task;
  }
  return { ...before, ...metadata, project, tasks };
}

function keptInPlace(order: readonly number[]): Set<number> {
  const tails: number[] = [], links = new Int32Array(order.length).fill(-1);
  for (let i = 0; i < order.length; i++) {
    let low = 0, high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (order[tails[middle]] < order[i]) low = middle + 1; else high = middle;
    }
    if (low > 0) links[i] = tails[low - 1];
    tails[low] = i;
  }
  const kept = new Set<number>();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = links[i]) kept.add(i);
  return kept;
}

function collectionEdit<T extends { id: string }>(before: readonly T[], after: readonly T[]): CollectionEdit<T> | null | undefined {
  if (before === after) return;
  const previous = new Map(before.map((value, i) => [value.id, i])), next = new Set(after.map(value => value.id));
  if (previous.size !== before.length || next.size !== after.length) return null;
  const order: number[] = [], positions: number[] = [];
  for (let i = 0; i < after.length; i++) {
    const was = previous.get(after[i].id);
    if (was === undefined) continue;
    order.push(was);
    positions.push(i);
  }
  let sorted = true;
  for (let i = 1; i < order.length && sorted; i++) sorted = order[i - 1] < order[i];
  const moved = new Set<number>();
  if (!sorted) {
    const kept = keptInPlace(order);
    for (let i = 0; i < order.length; i++) if (!kept.has(i)) moved.add(positions[i]);
  }
  const changed: T[] = [], added: T[] = [], placed: CollectionPlacement[] = [];
  for (let i = 0; i < after.length; i++) {
    const value = after[i], was = previous.get(value.id);
    if (was === undefined) added.push(value);
    else if (moved.has(i) || !sameWriteValue(before[was], value)) changed.push(value);
    if (was === undefined || moved.has(i)) placed.push({ id: value.id, after: i ? after[i - 1].id : null });
  }
  const removed = before.filter(value => !next.has(value.id)).map(value => value.id);
  return changed.length || added.length || removed.length ? { changed, added, removed, placed } : undefined;
}

function resourceIntent(before: WriteIFCInput, after: WriteIFCInput): TaskSaveIntent | undefined {
  if (before.tasks.length !== after.tasks.length || !sameFields(before, after, planResourceFields)) return undefined;
  const resources = collectionEdit(before.resources, after.resources), assignments = collectionEdit(before.assignments, after.assignments);
  if (resources === null || assignments === null || !resources && !assignments) return undefined;
  const tasks: ResourceEdit['tasks'][number][] = [];
  for (let i = 0; i < before.tasks.length; i++) {
    const old = before.tasks[i], task = after.tasks[i];
    if (old === task) continue;
    if (!sameFields(old, task, taskResourceFields)) return undefined;
    if (!sameWriteValue(old.resourceIds, task.resourceIds)) tasks.push({ id: task.id, resourceIds: task.resourceIds });
  }
  return { kind: 'resources', edit: { resources, assignments, tasks } };
}

function applyCollectionEdit<T extends { id: string }>(before: T[], edit: CollectionEdit<T> | undefined): T[] | undefined {
  if (!edit) return before;
  const previous = new Set(before.map(value => value.id));
  const changed = new Map(edit.changed.map(value => [value.id, value]));
  const added = new Map(edit.added.map(value => [value.id, value])), removed = new Set(edit.removed);
  const placed = new Set(edit.placed.map(place => place.id));
  if (previous.size !== before.length || changed.size !== edit.changed.length || added.size !== edit.added.length
    || removed.size !== edit.removed.length || placed.size !== edit.placed.length || edit.removed.some(id => !previous.has(id) || changed.has(id))
    || edit.changed.some(value => !previous.has(value.id)) || edit.added.some(value => !value.id || previous.has(value.id) || !placed.has(value.id))
    || edit.placed.some(place => !added.has(place.id) && !changed.has(place.id))) return undefined;
  const following = new Map<string | null, T>();
  const known = new Set(before.filter(value => !removed.has(value.id) && !placed.has(value.id)).map(value => value.id));
  for (const place of edit.placed) {
    if (following.has(place.after) || (place.after !== null && !known.has(place.after))) return undefined;
    following.set(place.after, added.get(place.id) ?? changed.get(place.id)!);
    known.add(place.id);
  }
  const result: T[] = [];
  const chain = (id: string | null) => {
    for (let value = following.get(id); value; value = following.get(value.id)) result.push(value);
  };
  chain(null);
  for (const value of before) {
    if (removed.has(value.id) || placed.has(value.id)) continue;
    result.push(changed.get(value.id) ?? value);
    chain(value.id);
  }
  return result.length === before.length - removed.size + added.size ? result : undefined;
}

export function applyResources(before: WriteIFCInput, edit: ResourceEdit): WriteIFCInput | undefined {
  const resources = applyCollectionEdit(before.resources, edit.resources), assignments = applyCollectionEdit(before.assignments, edit.assignments);
  if (!resources || !assignments || !edit.resources && !edit.assignments) return undefined;
  const byId = new Map(resources.map(resource => [resource.id, resource]));
  const taskIds = new Set(before.tasks.map(task => task.id)), updates = new Map(edit.tasks.map(task => [task.id, task.resourceIds]));
  if (updates.size !== edit.tasks.length || edit.tasks.some(task => !taskIds.has(task.id) || task.resourceIds.some(id => !byId.has(id)))
    || resources.some(resource => !RESOURCE_TYPES.includes(resource.type) || !isValidUnits(resource.maxUnits)
      || (resource.parentId && !byId.has(resource.parentId)))
    || assignments.some(assignment => !byId.has(assignment.resourceId) || !taskIds.has(assignment.taskId) || !isValidUnits(assignment.unitsPerDay))) return undefined;
  const tasks = updates.size ? before.tasks.map(task => updates.has(task.id) ? { ...task, resourceIds: updates.get(task.id)! } : task) : before.tasks;
  return { ...before, resources, assignments, tasks };
}

function calendarIntent(before: WriteIFCInput, after: WriteIFCInput): TaskSaveIntent | undefined {
  if (before.tasks.length !== after.tasks.length || before.resources.length !== after.resources.length
    || !sameFields(before, after, planCalendarFields) || !sameFields(before.project, after.project, projectCalendarField)) return undefined;
  const calendar = sameWriteValue(before.calendar, after.calendar) ? undefined : after.calendar;
  if (after.calendar.id !== after.project.calendarId) return undefined;
  const library = collectionEdit(before.resourceCalendars ?? [], after.resourceCalendars ?? []);
  const assignments = collectionEdit(before.assignments, after.assignments);
  const libraryAfter = after.resourceCalendars ?? [];
  const appended = !library || library.placed.length === library.added.length && library.placed.every((place, i) =>
    place.id === library.added[i].id && place.id === libraryAfter[libraryAfter.length - library.placed.length + i].id);
  if (library === null || assignments === null || !appended || assignments?.placed.length || assignments?.removed.length) return undefined;
  const tasks: CalendarEdit['tasks'][number][] = [], resources: CalendarEdit['resources'][number][] = [];
  for (let position = 0; position < after.tasks.length; position++) {
    const old = before.tasks[position], task = after.tasks[position];
    if (sameWriteValue(old, task)) continue;
    if (!sameFields(old, task, taskCalendarFields)) return undefined;
    tasks.push({ position, task });
  }
  for (let position = 0; position < after.resources.length; position++) {
    const old = before.resources[position], resource = after.resources[position];
    if (sameWriteValue(old, resource)) continue;
    if (!sameFields(old, resource, resourceCalendarField)) return undefined;
    resources.push({ id: resource.id, calendarId: resource.calendarId });
  }
  if (!calendar && !library && !resources.length && !tasks.some(({ position, task }) => before.tasks[position].calendarId !== task.calendarId)) return undefined;
  return { kind: 'calendars', edit: { calendar, library, tasks, resources, assignments } };
}

export function applyCalendars(before: WriteIFCInput, edit: CalendarEdit): WriteIFCInput | undefined {
  const calendar = edit.calendar ?? before.calendar;
  const resourceCalendars = applyCollectionEdit(before.resourceCalendars ?? [], edit.library);
  const assignments = applyCollectionEdit(before.assignments, edit.assignments);
  if (!resourceCalendars || !assignments) return undefined;
  const oldCalendars = new Map((before.resourceCalendars ?? []).map(cal => [cal.id, cal]));
  oldCalendars.set(before.calendar.id, before.calendar);
  const calendars = new Map(resourceCalendars.map(cal => [cal.id, cal]));
  if (calendars.size !== resourceCalendars.length) return undefined;
  calendars.set(calendar.id, calendar);
  const taskEdits = new Map(edit.tasks.map(({ position, task }) => [position, task]));
  const resourceEdits = new Map(edit.resources.map(resource => [resource.id, resource]));
  if (taskEdits.size !== edit.tasks.length || resourceEdits.size !== edit.resources.length) return undefined;
  const affected = new Set<string>();
  const affectedCalendar = (oldId: string | undefined, id: string | undefined) => oldId !== id
    || !sameWriteValue(oldCalendars.get(oldId ?? before.calendar.id), calendars.get(id ?? calendar.id));
  const tasks = taskEdits.size || edit.assignments ? before.tasks.map((old, i) => {
    const task = taskEdits.get(i) ?? old;
    if (affectedCalendar(old.calendarId, task.calendarId)) affected.add(old.id);
    return task;
  }) : before.tasks;
  if (edit.tasks.some(({ position, task }) => !before.tasks[position] || !affected.has(task.id)
    || !sameFields(before.tasks[position], task, taskCalendarFields)
    || task.calendarId !== undefined && !calendars.has(task.calendarId))) return undefined;
  const resources = resourceEdits.size ? before.resources.map(resource => {
    const update = resourceEdits.get(resource.id);
    if (!update) return resource;
    resourceEdits.delete(resource.id);
    return { ...resource, calendarId: update.calendarId };
  }) : before.resources;
  if (resourceEdits.size || edit.resources.some(resource => resource.calendarId !== undefined && !calendars.has(resource.calendarId))) return undefined;
  if (edit.assignments) {
    const oldAssignments = new Map(before.assignments.map(value => [value.id, value]));
    if (edit.assignments.added.length || edit.assignments.removed.length || edit.assignments.changed.some(value => {
      const old = oldAssignments.get(value.id);
      return !old || !affected.has(old.taskId) || !sameFields(old, value, assignmentCalendarFields);
    })) return undefined;
  }
  if (!edit.calendar && !edit.library && !edit.resources.length && !affected.size) return undefined;
  return { ...before, calendar, resourceCalendars, tasks, resources, assignments,
    project: calendar.id === before.project.calendarId ? before.project : { ...before.project, calendarId: calendar.id } };
}

function relationIntent(before: WriteIFCInput, after: WriteIFCInput): TaskSaveIntent | undefined {
  if (!sameFields(before, after, planRelationFields)) return undefined;
  const previous = new Map(before.sequences.map(sequence => [sequence.id, sequence]));
  const ids = new Set(after.sequences.map(sequence => sequence.id));
  if (previous.size !== before.sequences.length || ids.size !== after.sequences.length) return undefined;
  const next = before.sequences.filter(sequence => ids.has(sequence.id));
  const changed: Sequence[] = [], added: Sequence[] = [];
  for (let i = 0; i < after.sequences.length; i++) {
    const sequence = after.sequences[i];
    if (i >= next.length) {
      if (previous.has(sequence.id)) return undefined;
      added.push(sequence);
      continue;
    }
    const old = next[i];
    if (sequence.id !== old.id || sequence.predecessorId !== old.predecessorId || sequence.successorId !== old.successorId) return undefined;
    if (!sameWriteValue(old, sequence)) changed.push(sequence);
  }
  const removed = before.sequences.filter(sequence => !ids.has(sequence.id)).map(sequence => sequence.id);
  return changed.length || added.length || removed.length ? { kind: 'relations', edit: { changed, added, removed } } : undefined;
}

export function applyRelations(before: WriteIFCInput, edit: RelationEdit): WriteIFCInput | undefined {
  const previous = new Map(before.sequences.map(sequence => [sequence.id, sequence]));
  const changed = new Map(edit.changed.map(sequence => [sequence.id, sequence]));
  const added = new Set(edit.added.map(sequence => sequence.id)), removed = new Set(edit.removed);
  if (changed.size !== edit.changed.length || added.size !== edit.added.length || removed.size !== edit.removed.length
    || previous.size !== before.sequences.length || !changed.size && !added.size && !removed.size
    || edit.removed.some(id => !previous.has(id) || changed.has(id))
    || edit.added.some(sequence => previous.has(sequence.id))) return undefined;
  const tasks = new Set(before.tasks.map(task => task.id));
  for (const sequence of [...edit.changed, ...edit.added]) {
    if (!sequence.id || sequence.predecessorId === sequence.successorId || !tasks.has(sequence.predecessorId)
      || !tasks.has(sequence.successorId) || !SEQUENCE_TYPES.includes(sequence.type) || !Number.isFinite(sequence.lagDays)
      || (sequence.lagMinutes !== undefined && !Number.isFinite(sequence.lagMinutes))
      || (sequence.lagPercent !== undefined && !Number.isFinite(sequence.lagPercent))) return undefined;
    if (!changed.has(sequence.id)) continue;
    const old = previous.get(sequence.id);
    if (!old || old.predecessorId !== sequence.predecessorId || old.successorId !== sequence.successorId) return undefined;
  }
  const sequences = before.sequences.filter(sequence => !removed.has(sequence.id)).map(sequence => changed.get(sequence.id) ?? sequence);
  return { ...before, sequences: sequences.concat(edit.added) };
}

function withoutRemovedTasks(input: WriteIFCInput, removed: ReadonlySet<string>) {
  return {
    sequences: input.sequences.filter(relation => !removed.has(relation.predecessorId) && !removed.has(relation.successorId)),
    assignments: input.assignments.filter(assignment => !removed.has(assignment.taskId)),
  };
}

function taskStructureIntent(before: WriteIFCInput, after: WriteIFCInput): TaskSaveIntent | undefined {
  if (!sameFields(before, after, planStructureFields) || !after.tasks.length) return undefined;
  const previous = new Map(before.tasks.map(task => [task.id, task]));
  const order = after.tasks.map(task => task.id);
  const remaining = new Set(order), removed = before.tasks.filter(task => !remaining.has(task.id)).map(task => task.id);
  if (remaining.size !== order.length || previous.size !== before.tasks.length) return undefined;
  const { sequences, assignments } = removed.length ? withoutRemovedTasks(before, new Set(removed)) : before;
  if (!sameWriteValue(sequences, after.sequences) || !sameWriteValue(assignments, after.assignments)) return undefined;
  const added: Task[] = [];
  const changed: TaskPosition[] = [];
  for (const task of after.tasks) {
    const old = previous.get(task.id);
    if (!old) added.push(task);
    else if (old !== task) {
      if (!sameFields(old, task, taskStructureFields)) return undefined;
      const { id, parentId, childIds, wbsCode } = task;
      if (parentId !== old.parentId || wbsCode !== old.wbsCode || !sameWriteValue(childIds, old.childIds)) {
        changed.push({ id, parentId, childIds, wbsCode });
      }
    }
  }
  if (changed.length || added.length || removed.length || order.some((id, i) => before.tasks[i]?.id !== id)) {
    return { kind: 'task-structure', edit: { order, changed, added, removed } };
  }
}

export function applyTaskStructure(before: WriteIFCInput, edit: TaskStructureEdit): WriteIFCInput | undefined {
  const byId = new Map(before.tasks.map(task => [task.id, task]));
  const removed = new Set(edit.removed);
  for (const id of removed) if (!byId.delete(id)) return undefined;
  for (const task of edit.added) {
    if (removed.has(task.id) || byId.has(task.id)) return undefined;
    byId.set(task.id, task);
  }
  for (const task of edit.changed) {
    const old = byId.get(task.id);
    if (!old) return undefined;
    byId.set(task.id, { ...old, ...task });
  }
  const tasks: Task[] = [], descendants = new Set<string>(), pending: Task[] = [];
  for (const id of edit.order) {
    const task = byId.get(id);
    if (!task) return undefined;
    byId.delete(id);
    tasks.push(task);
    if (!task.parentId) pending.push(task);
  }
  if (byId.size || !tasks.length) return undefined;
  for (const task of tasks) byId.set(task.id, task);
  for (let i = 0; i < pending.length; i++) {
    const task = pending[i];
    for (const id of task.childIds) {
      const child = byId.get(id);
      if (!child || child.parentId !== task.id || descendants.has(id)) return undefined;
      descendants.add(id);
      pending.push(child);
    }
  }
  return pending.length === tasks.length
    ? { ...before, tasks, ...(removed.size ? withoutRemovedTasks(before, removed) : {}) } : undefined;
}

export function taskSaveIntent(before: WriteIFCInput, after: WriteIFCInput): TaskSaveIntent | undefined {
  if (!sameFields(before, after, planEditFields) || before.tasks.length !== after.tasks.length) {
    return (before.sequences !== after.sequences ? relationIntent(before, after) : undefined)
      ?? (before.calendar !== after.calendar || before.resourceCalendars !== after.resourceCalendars
        || before.resources !== after.resources ? calendarIntent(before, after) : undefined)
      ?? (before.resources !== after.resources || before.assignments !== after.assignments ? resourceIntent(before, after) : undefined)
      ?? taskStructureIntent(before, after)
      ?? projectSettingsIntent(before, after);
  }
  const touched: TaskTimeEdit[] = [];
  for (let position = 0; position < after.tasks.length; position++) {
    const old = before.tasks[position], next = after.tasks[position];
    if (old === next) continue;
    if (!sameFields(old, next, taskTimeFields)) {
      const rename = touched.length === 0 ? taskRenameIntent(before, after) : undefined;
      return rename ? { kind: 'rename', edit: rename }
        : (old.calendarId !== next.calendarId ? calendarIntent(before, after) : undefined)
          ?? taskStructureIntent(before, after) ?? projectSettingsIntent(before, after);
    }
    if (!sameWriteValue(old.time, next.time) || old.status !== next.status) {
      touched.push({ position, id: next.id, time: next.time, status: next.status });
    }
  }
  return touched.length > 0 ? { kind: 'task-time', edits: touched } : undefined;
}

type Fields = Readonly<Record<string, unknown>>;
const has = (value: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(value, key);

function isRecord(value: unknown): value is Fields {
  if (value === null || typeof value !== 'object') return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function byId(values: readonly unknown[]): Map<string, Fields> | undefined {
  const indexed = new Map<string, Fields>();
  for (const value of values) {
    if (!isRecord(value) || typeof value.id !== 'string' || indexed.has(value.id)) return undefined;
    indexed.set(value.id, value);
  }
  return indexed;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.byteLength === b.byteLength && a.every((byte, index) => byte === b[index]);
}

function sameFields(before: object, after: object, omit?: ReadonlySet<string>): boolean {
  const keys = (value: object) => omit ? Object.keys(value).filter(key => !omit.has(key)) : Object.keys(value);
  const left = keys(before), right = keys(after);
  const a = before as Fields, b = after as Fields;
  return left.length === right.length && left.every((key, index) => key === right[index] && sameWriteValue(a[key], b[key]));
}

export function sameWriteValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((value, i) => has(b, i) && sameWriteValue(value, b[i]))
      && b.every((_, i) => has(a, i));
  }
  if (a instanceof Uint8Array && b instanceof Uint8Array) return sameBytes(a, b);
  return isRecord(a) && isRecord(b) && sameFields(a, b);
}

export function describeIfcEdits(before: WriteIFCInput, after: WriteIFCInput): readonly IfcEdit[] {
  const edits: IfcEdit[] = [];
  function compare(a: unknown, b: unknown, path: Path): void {
    if (Object.is(a, b)) return;
    if (Array.isArray(a) && Array.isArray(b)) {
      const old = byId(a), next = byId(b);
      if (old && next) {
        const keys = [...next.keys()];
        if (a.length !== b.length || [...old.keys()].some((id, index) => id !== keys[index])) {
          edits.push({ path, kind: 'order', keys });
        }
        for (const id of old.keys()) if (!next.has(id)) edits.push({ path: [...path, { id }], kind: 'remove' });
        for (const [id, value] of next) compare(old.get(id), value, [...path, { id }]);
      } else {
        for (let index = 0; index < Math.max(a.length, b.length); index++) {
          if (!has(b, index)) {
            if (has(a, index)) edits.push({ path: [...path, index], kind: 'remove' });
          } else if (!has(a, index)) edits.push({ path: [...path, index], kind: 'set', value: b[index] });
          else compare(a[index], b[index], [...path, index]);
        }
        if (a.length !== b.length) edits.push({ path: [...path, 'length'], kind: 'set', value: b.length });
      }
      return;
    }
    if (isRecord(a) && isRecord(b)) {
      const saved = (key: string) => path.length > 0 || key !== 'writeMode';
      const beforeKeys = Object.keys(a).filter(saved), afterKeys = Object.keys(b).filter(saved);
      const defaultOrder = [...beforeKeys.filter(key => has(b, key)), ...afterKeys.filter(key => !has(a, key))];
      if (afterKeys.some((key, index) => key !== defaultOrder[index])) edits.push({ path, kind: 'order', keys: afterKeys });
      for (const key of beforeKeys) {
        if (!has(b, key)) edits.push({ path: [...path, key], kind: 'remove' });
      }
      for (const key of afterKeys) {
        if (has(a, key)) compare(a[key], b[key], [...path, key]);
        else edits.push({ path: [...path, key], kind: 'set', value: b[key] });
      }
      return;
    }
    if (a instanceof Uint8Array && b instanceof Uint8Array && sameBytes(a, b)) return;
    edits.push({ path, kind: 'set', value: b });
  }
  compare(before, after, []);
  return edits;
}
