import { readIndexedIfcEntity } from '../ifcReader';
import { relationRoles } from '../ifcSlotTables';
import { ifcGuid128, type WriteIFCInput, type writeIfcProjection } from '../ifcWriter';
import type { Classification } from './classify';
import type { IfcSource } from './ifcSource';
import { refsOutsideText } from './lossCheck';
import type { StepIndex } from './stepScanner';

type Projection = ReturnType<typeof writeIfcProjection>;
export type RetainedAssignmentMembers = ReadonlyMap<number, ReadonlyMap<string, number>>;

const isScheduleRelation = (type: string) => type === 'IFCRELNESTS' || type === 'IFCRELASSIGNSTOCONTROL';
const PROCESS = 'IFCRELASSIGNSTOPROCESS';
const AGGREGATE = 'IFCRELAGGREGATES';
const SCHEDULE_AGGREGATE_ROLE = '_agg_plan_sched';

export interface SplitScheduleAggregates {
  readonly workPlan: number;
  readonly rows: ReadonlyMap<number, readonly number[]>;
}

export function splitScheduleAggregates(index: StepIndex, { selection, classes }: Classification,
  first: number, end: number): SplitScheduleAggregates | undefined {
  const { workPlan, liveSchedules, ownBaselines } = selection;
  if (workPlan < first || workPlan >= end || classes[workPlan] !== 1 || liveSchedules[0] === undefined || !ownBaselines.length) return undefined;
  const parts: number[] = [];
  for (let ref = index.inStart(workPlan); ref < index.inEnd(workPlan); ref++) {
    const part = index.inSource(ref);
    if (index.inArg(ref) === 4 && classes[part] === 1 && index.type(part) === AGGREGATE) parts.push(part);
  }
  if (parts.length < 2) return undefined;
  const rows = new Map<number, readonly number[]>();
  const uncovered = new Set([liveSchedules[0], ...ownBaselines]);
  const workPlanId = Number(index.id(workPlan));
  for (const part of parts.sort((a, b) => a - b)) {
    const args = index.argTokens(part);
    const owner = index.refAt(part, 1);
    const members = index.refsAt(part, 5);
    const ids = members.map(member => Number(index.id(member)));
    if (part <= workPlan || part >= end || index.inStart(part) !== index.inEnd(part) || !index.globalId(part)
      || args?.length !== 6 || (args[1] !== '$' && (index.type(owner) !== 'IFCOWNERHISTORY' || args[1] !== '#' + index.id(owner)))
      || args[2] !== '$' || args[3] !== '$' || args[4] !== '#' + workPlanId || !ids.length
      || args[5] !== '(' + ids.map(id => '#' + id).join(',') + ')'
      || members.some(member => member >= part || classes[member] !== 1 || !uncovered.delete(member))
      || rows.size === 0 && members[0] !== liveSchedules[0]) return undefined;
    for (const member of members) {
      for (let ref = index.inStart(member); ref < index.inEnd(member); ref++) {
        const relation = index.inSource(ref);
        if (relation !== part && index.inArg(ref) === 5 && index.type(relation) === AGGREGATE) return undefined;
      }
    }
    rows.set(Number(index.id(part)), ids);
  }
  return uncovered.size === 0 ? { workPlan: workPlanId, rows } : undefined;
}

export function partitionScheduleAggregate(writer: Projection, proof: SplitScheduleAggregates) {
  const id = writer.emitted.get(SCHEDULE_AGGREGATE_ROLE);
  if (typeof id !== 'number' || writer.idMap.get('_workplan') !== proof.workPlan) return undefined;
  const at = writer.lines.findIndex(line => line.startsWith('#' + id + '='));
  const row = at >= 0 ? readIndexedIfcEntity(writer.lines[at]) : undefined;
  if (row?.type !== AGGREGATE || row.args.length !== 6 || row.args[4] !== '#' + proof.workPlan) return undefined;
  const projected = refsOutsideText(row.args[5]);
  const retained = [...proof.rows.values()].flat();
  if (row.args[5] !== '(' + projected.map(member => '#' + member).join(',') + ')'
    || retained.some((member, i) => projected[i] !== member) || new Set(projected).size !== projected.length) return undefined;
  const added = projected.slice(retained.length);
  const emitted = new Map(writer.emitted);
  emitted.delete(SCHEDULE_AGGREGATE_ROLE);
  const lines = writer.lines.slice();
  if (added.length) {
    row.args[0] = "'" + ifcGuid128('werkschema-aggregaat:' + row.args[0] + ':' + added.join(',')) + "'";
    row.args[5] = '(' + added.map(member => '#' + member).join(',') + ')';
    lines[at] = '#' + id + '=' + row.type + '(' + row.args.join(',') + ');';
  } else lines.splice(at, 1);
  return { writer: { ...writer, lines, emitted }, at, added: added.length > 0 };
}

export function placeAssignmentRows<Row>(input: WriteIFCInput, index: StepIndex, classes: Uint8Array,
  sourceObject: (stepId: number) => { kind: string; id: string } | undefined, rows: readonly Row[],
  rowTask: (row: Row) => string | undefined, removed: (part: number) => boolean = () => false):
  { block: readonly Row[]; after: Map<number, Row[]> } {
  const after = new Map<number, Row[]>();
  const first = classes.indexOf(1);
  if (first < 0 || !input.assignments?.length) return { block: rows, after };
  const rank = new Map<string, number>();
  for (const assignment of input.assignments) if (!rank.has(assignment.taskId)) rank.set(assignment.taskId, rank.size);
  const predecessors = new Int32Array(rank.size).fill(-1);
  const roles = relationRoles(PROCESS)!;
  for (let part = 0; part < index.count; part++) {
    if (classes[part] === 1 || index.type(part) !== PROCESS || removed(part)) continue;
    const task = sourceObject(Number(index.id(index.refAt(part, roles.relating))));
    const position = task?.kind === 'task' ? rank.get(task.id) : undefined;
    if (position === undefined) continue;
    if (index.refsAt(part, roles.related).some(member => member >= 0 && sourceObject(Number(index.id(member)))?.kind === 'res')) {
      predecessors[position] = part;
    }
  }
  let latest = -1;
  for (let position = 0; position < predecessors.length; position++) {
    const current = predecessors[position];
    predecessors[position] = latest;
    latest = Math.max(latest, current);
  }
  if (latest <= first) return { block: rows, after };
  const block: Row[] = [];
  for (const row of rows) {
    const task = rowTask(row);
    const position = task === undefined ? undefined : rank.get(task);
    const target = position === undefined ? -1 : predecessors[position];
    if (target <= first) { block.push(row); continue; }
    const list = after.get(target);
    if (list) list.push(row);
    else after.set(target, [row]);
  }
  return { block, after };
}

export function assignmentPlacementIds(stepIds: IfcSource['stepIds']) {
  const roles = new Map<number, { kind: string; id: string }>();
  for (const [seed, stepId] of Object.entries(stepIds)) {
    const split = seed.indexOf(':');
    const kind = seed.slice(0, split);
    if (kind === 'task' || kind === 'res') roles.set(stepId, { kind, id: seed.slice(split + 1) });
  }
  return roles;
}

export function projectedAssignmentTask(line: string, ids: ReturnType<typeof assignmentPlacementIds>): string | undefined {
  if (line.slice(line.indexOf('=') + 1, line.indexOf('(')) !== PROCESS) return undefined;
  const row = readIndexedIfcEntity(line);
  const relating = row?.args[relationRoles(PROCESS)!.relating];
  return relating?.startsWith('#') ? ids.get(Number(relating.slice(1)))?.id : undefined;
}

export function retainedScheduleMembers(index: StepIndex, { selection, classes }: Classification): ReadonlySet<number> {
  const members = new Set<number>();
  for (const schedule of selection.liveSchedules.slice(1)) {
    if (classes[schedule] === 1) continue;
    for (let ref = index.inStart(schedule); ref < index.inEnd(schedule); ref++) {
      const relation = index.inSource(ref);
      const type = index.type(relation);
      if (classes[relation] === 1 || !isScheduleRelation(type)) continue;
      const roles = relationRoles(type)!;
      if (index.inArg(ref) !== roles.relating || index.refAt(relation, roles.relating) !== schedule) continue;
      for (const member of index.refsAt(relation, roles.related)) {
        if (selection.inD[member] && index.type(member) === 'IFCTASK') members.add(Number(index.id(member)));
      }
    }
  }
  return members;
}

export function retainedAssignmentMembers(index: StepIndex, { selection, classes }: Classification, stepIds: IfcSource['stepIds'],
  opened: Pick<WriteIFCInput, 'assignments'>): RetainedAssignmentMembers | undefined {
  const found = new Map<number, Map<string, number>>();
  const roles = relationRoles(PROCESS)!;
  let objects: ReturnType<typeof assignmentPlacementIds> | undefined;
  let rows: Map<string, string[]> | undefined;
  for (const task of selection.tasks) {
    const relations: number[] = [];
    let held = false;
    for (let ref = index.inStart(task); ref < index.inEnd(task); ref++) {
      const link = index.inSource(ref);
      if (index.type(link) !== PROCESS || index.inArg(ref) !== roles.relating || index.refAt(link, roles.relating) !== task) continue;
      relations.push(link);
      if (classes[link] !== 1 && index.refsAt(link, roles.related).some(part => classes[part] !== 1)) held = true;
    }
    if (!held) continue;
    objects ??= assignmentPlacementIds(stepIds);
    rows ??= assignmentIdsByPair(opened);
    const taskObject = objects.get(Number(index.id(task)));
    if (taskObject?.kind !== 'task') return undefined;
    const seen = new Map<string, number>();
    const members = new Map<string, number>();
    for (const link of relations.sort((a, b) => a - b)) {
      const related = index.refsAt(link, roles.related);
      const retained = classes[link] !== 1 && related.some(part => classes[part] !== 1);
      for (const part of related) {
        const resource = part >= 0 ? objects.get(Number(index.id(part))) : undefined;
        if (resource?.kind !== 'res') continue;
        const rank = seen.get(resource.id) ?? 0;
        seen.set(resource.id, rank + 1);
        if (!retained) continue;
        const assignment = rows.get(assignmentPair(taskObject.id, resource.id))?.[rank];
        if (assignment === undefined || members.has(assignment)) return undefined;
        members.set(assignment, Number(index.id(part)));
      }
    }
    if (members.size) found.set(Number(index.id(task)), members);
  }
  return found;
}

const assignmentPair = (task: string, resource: string) => task + '\u0000' + resource;

function assignmentIdsByPair({ assignments }: Pick<WriteIFCInput, 'assignments'>) {
  const rows = new Map<string, string[]>();
  for (const assignment of assignments) {
    const key = assignmentPair(assignment.taskId, assignment.resourceId);
    const list = rows.get(key);
    if (list) list.push(assignment.id);
    else rows.set(key, [assignment.id]);
  }
  return rows;
}

interface HeldAssignments {
  readonly held: ReadonlyMap<string, number>;
  readonly written: readonly { readonly id: string; readonly resource: number }[];
}

function heldAssignmentRows(writer: Projection, assignments: RetainedAssignmentMembers, input: WriteIFCInput): Map<number, HeldAssignments> | undefined {
  const tasks = new Map<string, number>();
  const byId = new Map<string, WriteIFCInput['assignments'][number]>();
  const wanted = new Set<string>();
  for (const held of assignments.values()) for (const id of held.keys()) wanted.add(id);
  for (const assignment of input.assignments) {
    if (!wanted.has(assignment.id)) continue;
    if (byId.has(assignment.id)) return undefined;
    byId.set(assignment.id, assignment);
  }
  for (const [task, held] of assignments) {
    for (const [id, resource] of held) {
      const assignment = byId.get(id);
      if (!assignment || writer.idMap.get(`task_${assignment.taskId}`) !== task || writer.idMap.get(`res_${assignment.resourceId}`) !== resource
        || (tasks.has(assignment.taskId) && tasks.get(assignment.taskId) !== task)) return undefined;
      tasks.set(assignment.taskId, task);
    }
  }
  const written = new Map<number, { id: string; resource: number }[]>();
  for (const assignment of input.assignments) {
    const task = tasks.get(assignment.taskId);
    const resource = writer.idMap.get(`res_${assignment.resourceId}`);
    if (task === undefined || !resource) continue;
    const list = written.get(task);
    if (list) list.push({ id: assignment.id, resource });
    else written.set(task, [{ id: assignment.id, resource }]);
  }
  const rows = new Map<number, HeldAssignments>();
  for (const [task, held] of assignments) rows.set(task, { held, written: written.get(task) ?? [] });
  return rows;
}

function otherScheduleTaskIds(writer: Projection, members: ReadonlySet<number>, source: IfcSource, input: WriteIFCInput) {
  if (!members.size) return new Set<number>();
  if (!source.opened) return undefined;
  const before = new Map(source.opened.tasks.map(task => [task.id, task.parentId]));
  const tasks = new Map(input.tasks.map(task => [task.id, task]));
  const excluded = new Set<number>(), roots = new Set<string>();
  for (const task of input.tasks) {
    if (!members.has(source.stepIds[`task:${task.id}`])) continue;
    if (!before.has(task.id) || before.get(task.id) !== task.parentId) return undefined;
    roots.add(task.id);
  }
  if (roots.size !== members.size) return undefined;
  const otherSchedule = new Map<string, boolean>();
  for (const task of input.tasks) {
    const path = new Set<string>();
    let active: string | null = task.id;
    while (active !== null && !roots.has(active) && !otherSchedule.has(active)) {
      if (path.has(active) || !tasks.has(active)) return undefined;
      path.add(active);
      active = tasks.get(active)!.parentId;
    }
    const kept = active !== null && (roots.has(active) || otherSchedule.get(active) === true);
    for (const id of path) otherSchedule.set(id, kept);
    if (kept) {
      const id = writer.idMap.get(`task_${task.id}`);
      if (id === undefined) return undefined;
      excluded.add(id);
    }
  }
  return excluded;
}

export function withRetainedPlanningMembership(writer: Projection, members: ReadonlySet<number>,
  assignments: RetainedAssignmentMembers, controls: ReadonlyMap<number, readonly number[]> | undefined,
  source: IfcSource, input: WriteIFCInput): Projection | undefined {
  if (!members.size && !assignments.size && !controls?.size) return writer;
  const activeSchedule = writer.idMap.get('_worksched');
  const excluded = otherScheduleTaskIds(writer, members, source, input);
  if (activeSchedule === undefined || !excluded) return undefined;
  const held = assignments.size ? heldAssignmentRows(writer, assignments, input) : new Map<number, HeldAssignments>();
  if (!held) return undefined;
  const trimmed = new Set<number>();
  const controlled = new Set([...controls?.values() ?? []].flat());
  const pendingControls = new Set(controlled);
  const omitted = new Set<number>();
  const lines: string[] = [];
  for (const line of writer.lines) {
    const type = line.slice(line.indexOf('=') + 1, line.indexOf('('));
    if (!isScheduleRelation(type) && type !== PROCESS) { lines.push(line); continue; }
    const row = readIndexedIfcEntity(line);
    if (!row) return undefined;
    const roles = relationRoles(type)!;
    const relating = row.args[roles.relating];
    const task = Number(relating.slice(1));
    const keepByTask = type === PROCESS ? held.get(task) : undefined;
    if (type === PROCESS ? !keepByTask : relating !== `#${activeSchedule}`) {
      lines.push(line);
      continue;
    }
    const before = refsOutsideText(row.args[roles.related]);
    if (keepByTask) {
      if (trimmed.has(task) || before.length !== keepByTask.written.length
        || keepByTask.written.some(({ resource }, position) => before[position] !== resource)) return undefined;
      trimmed.add(task);
    }
    if (type === 'IFCRELASSIGNSTOCONTROL') {
      const overlap = before.filter(id => controlled.has(id));
      if (new Set(overlap).size !== overlap.length || overlap.some(id => !pendingControls.has(id))) return undefined;
    }
    const after = keepByTask ? before.filter((_, position) => !keepByTask.held.has(keepByTask.written[position].id))
      : before.filter(id => !excluded.has(id) && (type !== 'IFCRELASSIGNSTOCONTROL' || !pendingControls.delete(id)));
    if (after.length === before.length) { lines.push(line); continue; }
    if (!after.length) { omitted.add(Number(row.id)); continue; }
    row.args[roles.related] = '(' + after.map(id => '#' + id).join(',') + ')';
    lines.push('#' + row.id + '=' + row.type + '(' + row.args.join(',') + ');');
  }
  if (pendingControls.size || trimmed.size !== held.size) return undefined;
  if (omitted.size && lines.some(line => refsOutsideText(line.slice(line.indexOf('=') + 1)).some(ref => omitted.has(ref)))) return undefined;
  const emitted = new Map(writer.emitted);
  for (const [key, id] of emitted) {
    if (typeof id === 'number' && omitted.has(id)) emitted.delete(key);
    else if (typeof id !== 'number' && id.some(value => omitted.has(value))) return undefined;
  }
  return { ...writer, lines, emitted };
}
