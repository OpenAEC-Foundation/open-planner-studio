import { precomputeSha256 } from '@/services/xerSourceArchive';
import type { ResourceAssignment } from '@/types/resource';
import { ifcObjectSeed, writeIfcResourceRows } from '../ifcWriter';
import type { IfcSource } from './ifcSource';
import { replaceRefsOutsideText } from './lossCheck';
import { applyResources, type ResourceEdit } from './mergeEditIntent';
import { sameNativeLine } from './mergeNativeRename';
import { clockRewrites, type RenameIndex } from './mergeTaskNameVerification';
import { placeVerifiedOwnedRows, type OwnedRow } from './mergeTaskStructureVerification';
import { mergeProjectedIdPlan } from './mergeWriter';
import { isKnownRootType, MAX_STEP_ID, StepIndex } from './stepScanner';

const decode = new TextDecoder('utf-8', { fatal: true });
const resourceRole = /^(?:res_|nest_res_|_res(?:mu|ch|uom|col|as|pg|lo)_|_pset_res_|_rel_res_)/;
const assignmentRole = /^(?:assign_|_asgn_|_pset_asgn_|_rel_asgn_|_ps_tp_|_pset_tp_|_rel_tp_)/;

interface SourceRange {
  start: number;
  end: number;
  ids: ReadonlyMap<string, number>;
}

function sourceRange(ids: ReadonlyMap<string, number>, index: StepIndex, first: number, foreignAt: number, emptyAt: number): SourceRange | undefined {
  if (!ids.size) return emptyAt >= first && emptyAt <= foreignAt ? { start: emptyAt, end: emptyAt, ids } : undefined;
  let start = foreignAt, end = first;
  const parts = new Set<number>();
  for (const id of ids.values()) {
    const part = index.chunkOf(id);
    if (part < first || part >= foreignAt || parts.has(part)) return undefined;
    parts.add(part);
    start = Math.min(start, part);
    end = Math.max(end, part + 1);
  }
  return end - start === ids.size ? { start, end, ids } : undefined;
}

export async function writeVerifiedResources(source: IfcSource, cached: RenameIndex, edit: ResourceEdit, writtenAt = new Date()):
  Promise<Awaited<ReturnType<typeof placeVerifiedOwnedRows>>> {
  const layout = cached.taskStructure, recovery = cached.recoveryPlan, before = source.opened;
  if (!layout || !recovery || !before || !cached.taskProperties || source.detached || source.sourceSlots?.size || source.unusedKeys?.length
    || source.renameProof?.version !== 1 || source.renameProof.sha256 !== source.sha256
    || await precomputeSha256(source.bytes) !== source.sha256) return undefined;
  const after = applyResources(before, edit);
  if (!after) return undefined;
  const index = new StepIndex({ ...cached.data, bytes: source.bytes });
  const clock = clockRewrites(source, index, { classes: source.classes, selection: cached.selection }, cached.clockOwner, writtenAt);
  if (!clock) return undefined;

  const resourceRows = new Map<string, number>(), assignmentRows = new Map<string, number>();
  const control = layout.emitted.get('_ctrl');
  let afterAssignments = typeof control === 'number' ? index.chunkOf(control) : -1;
  for (const [role, id] of layout.emitted) {
    const group = edit.resources && resourceRole.test(role) ? resourceRows
      : edit.assignments && assignmentRole.test(role) ? assignmentRows : undefined;
    if (group) {
      if (typeof id !== 'number') return undefined;
      group.set(role, id);
    }
    if (edit.assignments && role.startsWith('_ps_tpdw_') && typeof id === 'number') {
      const part = index.chunkOf(id);
      if (part >= 0 && part < afterAssignments) afterAssignments = part;
    }
  }
  const resourceRange = edit.resources && sourceRange(resourceRows, index, layout.first, layout.foreignAt, -1);
  const assignmentRange = edit.assignments && sourceRange(assignmentRows, index, layout.first, layout.foreignAt, afterAssignments);
  if ((edit.resources && !resourceRange) || (edit.assignments && !assignmentRange)) return undefined;
  if (edit.resources) {
    const calendars = new Set((after.resourceCalendars ?? []).filter(calendar => calendar.id !== after.project.calendarId).map(calendar => calendar.id));
    const linked = (value: typeof before.resources) => value.filter(resource => resource.calendarId && calendars.has(resource.calendarId));
    const old = linked(before.resources), next = linked(after.resources);
    if (old.length !== next.length || old.some((resource, i) => resource.id !== next[i].id || resource.calendarId !== next[i].calendarId)) return undefined;
  }

  const references = new Map<string, number>();
  for (const resource of after.resources) {
    const old = source.stepIds[ifcObjectSeed('res', resource.id)];
    if (old !== undefined) references.set('res_' + resource.id, old);
    else if (!edit.resources?.added.some(value => value.id === resource.id)) return undefined;
  }
  const nextByTask = new Map<string, ResourceAssignment[]>();
  const touched = new Set<string>(), changedAssignments = new Set<string>();
  if (edit.assignments) {
    for (const id of edit.assignments.removed) changedAssignments.add(id);
    for (const item of edit.assignments.changed) changedAssignments.add(item.id);
    for (const item of before.assignments) if (changedAssignments.has(item.id)) touched.add(item.taskId);
    for (const item of [...edit.assignments.added, ...edit.assignments.changed]) touched.add(item.taskId);
    for (const item of after.assignments) {
      const group = nextByTask.get(item.taskId);
      if (group) group.push(item);
      else nextByTask.set(item.taskId, [item]);
    }
  }
  const projectedAssignments = new Map<string, ResourceAssignment[]>();
  for (const task of touched) {
    const id = source.stepIds[ifcObjectSeed('task', task)];
    if (id === undefined) return undefined;
    references.set('task_' + task, id);
    projectedAssignments.set(task, nextByTask.get(task) ?? []);
  }
  let highest = recovery.nextId - 1;
  for (const id of source.chunkIds) if (id > highest) highest = id;
  const keep = new Map([...resourceRows, ...assignmentRows]);
  const auxiliaryGuids = new Map<string, string>();
  for (const [role, id] of keep) {
    const part = index.chunkOf(id);
    if (part >= 0 && !role.startsWith('res_') && isKnownRootType(index.type(part))) auxiliaryGuids.set(role.replace(/^_/, ''), index.globalId(part));
  }
  const projected = writeIfcResourceRows(after, !!resourceRange, projectedAssignments, recovery.owner, highest + 1, keep, references, auxiliaryGuids);
  if (!projected) return undefined;
  const copied = new Set<number>();
  const newById = new Map<number, string>();
  for (const [role, id] of projected.emitted) {
    if (typeof id !== 'number' || newById.has(id)) return undefined;
    newById.set(id, role);
  }
  const projectedRow = (line: string, range: SourceRange): OwnedRow => {
    const id = Number(line.slice(1, line.indexOf('='))), old = index.chunkOf(id);
    if (old >= range.start && old < range.end && sameNativeLine(index, old, layout.foreignAt,
      decode.decode(source.bytes.subarray(index.entityStart(old), index.end(old))), line)) {
      copied.add(old);
      return old;
    }
    return { id, line };
  };
  const groups: { range: SourceRange; rows: OwnedRow[] }[] = [];
  if (resourceRange) groups.push({ range: resourceRange, rows: projected.resourceRows.map(line => projectedRow(line, resourceRange)) });
  if (assignmentRange) {
    const links: OwnedRow[] = [], metadata: OwnedRow[] = [], timephased: OwnedRow[] = [];
    const read = (role: string, into: OwnedRow[], required: boolean) => {
      const part = index.chunkOf(assignmentRows.get(role));
      if (part < 0) return !required;
      if (copied.has(part)) return false;
      copied.add(part);
      into.push(part);
      return true;
    };
    for (const task of nextByTask.keys()) {
      const group = projected.assignmentRows.get(task);
      if (group) links.push(...group.links.map(line => projectedRow(line, assignmentRange)));
      else if (!read('assign_' + task, links, true)) return undefined;
    }
    for (const { id } of after.tasks) {
      const group = projected.assignmentRows.get(id);
      if (group) {
        metadata.push(...group.metadata.map(line => projectedRow(line, assignmentRange)));
        timephased.push(...group.timephased.map(line => projectedRow(line, assignmentRange)));
      } else {
        const assignments = nextByTask.get(id);
        if (!assignments) continue;
        if (assignments.some(item => !read(`_asgn_${id}_${item.id}`, metadata, true))
          || !read('_pset_asgn_' + id, metadata, true) || !read('_rel_asgn_' + id, metadata, true)) return undefined;
        if (!read('_ps_tp_' + id, timephased, false) || !read('_pset_tp_' + id, timephased, false) || !read('_rel_tp_' + id, timephased, false)) return undefined;
      }
    }
    groups.push({ range: assignmentRange, rows: links.concat(metadata, timephased) });
  }
  const rewritten = new Set<number>(), departed = new Set<string>();
  for (const { rows: included } of groups) for (const row of included) if (typeof row !== 'number' && row.id <= highest) rewritten.add(row.id);
  for (const { range } of groups) for (let part = range.start; part < range.end; part++) {
    if (!copied.has(part) && !rewritten.has(cached.data.idNum[part]) && isKnownRootType(index.type(part))) departed.add(index.globalId(part));
  }
  const live = departed.size ? { ...cached, taskStructure: { ...layout, rootGuids: new Set([...layout.rootGuids].filter(guid => !departed.has(guid))) } } : cached;
  const clockRows = new Map<number, OwnedRow>();
  for (const piece of clock) {
    const args = index.argTokens(piece.chunk)?.slice();
    if (!args || clockRows.has(piece.chunk)) return undefined;
    args[piece.position] = piece.token;
    clockRows.set(piece.chunk, { id: cached.data.idNum[piece.chunk], line: `#${index.id(piece.chunk)}=${index.type(piece.chunk)}(${args.join(',')});` });
  }
  let cursor = layout.first;
  const rows: OwnedRow[] = [];
  for (const { range, rows: included } of groups) {
    if (cursor > range.start) return undefined;
    while (cursor < range.start) {
      rows.push(clockRows.get(cursor) ?? cursor);
      cursor++;
    }
    for (const row of included) rows.push(row);
    cursor = range.end;
  }
  while (cursor < layout.foreignAt) {
    rows.push(clockRows.get(cursor) ?? cursor);
    cursor++;
  }

  const emitted = new Map(layout.emitted);
  for (const { range } of groups) for (const [role, id] of range.ids) {
    if (!copied.has(index.chunkOf(id)) && !projected.emitted.has(role)) emitted.delete(role);
  }
  let high = highest;
  const remapped = new Map<number, number>();
  if (projected.high > highest) {
    const plan = mergeProjectedIdPlan(source, index, cached, after.project.calendarId);
    if (plan.projectSourceId !== undefined || plan.appSourceId !== undefined) return undefined;
    let kept = 0;
    for (const role of plan.keep.keys()) if (emitted.has(role) || projected.emitted.has(role)) kept++;
    let allocation = plan.firstId - 1 + rows.length - kept;
    for (const id of [...plan.reserved].sort((a, b) => a - b)) if (id >= plan.firstId && id <= allocation) allocation++;
    high = Math.max(highest, allocation);
    for (const row of rows) if (typeof row !== 'number' && row.id > highest) remapped.set(row.id, ++high);
    if (high >= MAX_STEP_ID || remapped.size !== projected.high - highest) return undefined;
  }
  for (const [id, role] of newById) emitted.set(role, remapped.get(id) ?? id);
  let stepIds = source.stepIds;
  if (edit.resources?.added.length || edit.resources?.removed.length) {
    const next = { ...stepIds };
    for (const id of edit.resources.removed) delete next[ifcObjectSeed('res', id)];
    for (const { id } of edit.resources.added) {
      const step = emitted.get('res_' + id);
      if (typeof step !== 'number') return undefined;
      next[ifcObjectSeed('res', id)] = step;
    }
    stepIds = next;
  }
  return placeVerifiedOwnedRows(source, live, index, after, {
    rows: remapped.size ? rows.map(row => typeof row === 'number' ? row : { id: remapped.get(row.id) ?? row.id,
      line: replaceRefsOutsideText(row.line, id => remapped.has(id) ? `#${remapped.get(id)}` : undefined) }) : rows,
    high, stepIds, emitted, taskProperties: cached.taskProperties, taskSpans: cached.taskSpans,
  }, 'resources', false);
}
