import { readIndexedIfcEntity } from '../ifcReader';
import { relationRoles } from '../ifcSlotTables';
import type { WriteIFCInput, writeIfcProjection } from '../ifcWriter';
import type { Classification } from './classify';
import type { IfcSource } from './ifcSource';
import { refsOutsideText } from './lossCheck';
import type { StepIndex } from './stepScanner';

type Projection = ReturnType<typeof writeIfcProjection>;
export type RetainedAssignmentMembers = ReadonlyMap<number, ReadonlySet<number>>;

const isScheduleRelation = (type: string) => type === 'IFCRELNESTS' || type === 'IFCRELASSIGNSTOCONTROL';
const PROCESS = 'IFCRELASSIGNSTOPROCESS';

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

export function retainedAssignmentMembers(index: StepIndex, { selection, classes }: Classification): RetainedAssignmentMembers | undefined {
  const found = new Map<number, Set<number>>();
  const resources = new Set(selection.resources);
  const roles = relationRoles(PROCESS)!;
  for (const task of selection.tasks) {
    let members: Set<number> | undefined;
    for (let ref = index.inStart(task); ref < index.inEnd(task); ref++) {
      const link = index.inSource(ref);
      if (classes[link] === 1 || index.type(link) !== PROCESS || index.inArg(ref) !== roles.relating
        || index.refAt(link, roles.relating) !== task) continue;
      const related = index.refsAt(link, roles.related);
      if (related.every(part => classes[part] === 1)) continue;
      for (const part of related) {
        if (!resources.has(part)) continue;
        const id = Number(index.id(part));
        members ??= new Set();
        if (members.has(id)) return undefined;
        members.add(id);
      }
    }
    if (members) found.set(Number(index.id(task)), members);
  }
  return found;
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
  const pending = new Map([...assignments].map(([task, resources]) => [task, new Set(resources)]));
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
    const keepByTask = type === PROCESS ? pending.get(task) : undefined;
    if (type === PROCESS ? !keepByTask : relating !== `#${activeSchedule}`) {
      lines.push(line);
      continue;
    }
    const before = refsOutsideText(row.args[roles.related]);
    if (keepByTask) {
      const overlap = before.filter(id => assignments.get(task)?.has(id));
      if (new Set(overlap).size !== overlap.length || overlap.some(id => !keepByTask.has(id))) return undefined;
    }
    if (type === 'IFCRELASSIGNSTOCONTROL') {
      const overlap = before.filter(id => controlled.has(id));
      if (new Set(overlap).size !== overlap.length || overlap.some(id => !pendingControls.has(id))) return undefined;
    }
    const after = before.filter(id => keepByTask ? !keepByTask.delete(id) : !excluded.has(id)
      && (type !== 'IFCRELASSIGNSTOCONTROL' || !pendingControls.delete(id)));
    if (after.length === before.length) { lines.push(line); continue; }
    if (!after.length) { omitted.add(Number(row.id)); continue; }
    row.args[roles.related] = '(' + after.map(id => '#' + id).join(',') + ')';
    lines.push('#' + row.id + '=' + row.type + '(' + row.args.join(',') + ');');
  }
  if (pendingControls.size || [...pending.values()].some(resources => resources.size > 0)) return undefined;
  if (omitted.size && lines.some(line => refsOutsideText(line.slice(line.indexOf('=') + 1)).some(ref => omitted.has(ref)))) return undefined;
  const emitted = new Map(writer.emitted);
  for (const [key, id] of emitted) {
    if (typeof id === 'number' && omitted.has(id)) emitted.delete(key);
    else if (typeof id !== 'number' && id.some(value => omitted.has(value))) return undefined;
  }
  return { ...writer, lines, emitted };
}
