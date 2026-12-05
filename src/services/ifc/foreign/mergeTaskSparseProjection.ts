import type { Task } from '@/types/task';
import { isSummaryTask } from '@/utils/taskHierarchy';
import { PER_TASK_PSETS, ifcStr } from '../ifcPsets';
import { TASK_SLOT, taskStatusArg } from '../ifcTaskSlots';
import { WORK_CONTROL_SLOT } from '../ifcWorkControlSlots';
import { ifcDateTime, ifcGuid128, ifcTaskNestRow, writeNewIfcTaskRows, type WriteIFCInput } from '../ifcWriter';
import type { IfcSource } from './ifcSource';
import { replaceRefsOutsideText } from './lossCheck';
import type { TaskStructureEdit } from './mergeEditIntent';
import { projectRelationRange } from './mergeRelationProjection';
import { clockRewrites, type RenameIndex } from './mergeTaskNameVerification';
import type { OwnedProjection, OwnedRow } from './mergeTaskStructureVerification';
import { mergeProjectedIdPlan } from './mergeWriter';
import { MAX_STEP_ID, type StepIndex } from './stepScanner';

type EmittedRow = Exclude<OwnedRow, number>;
type ReplacedRange = { start: number; end: number; rows: OwnedRow[] };

export function projectSparseTaskStructure(source: IfcSource, cached: RenameIndex, index: StepIndex, before: WriteIFCInput,
  after: WriteIFCInput, edit: TaskStructureEdit, writtenAt: Date): OwnedProjection | undefined {
  const layout = cached.taskStructure, recovery = cached.recoveryPlan;
  const previousProperties = cached.taskProperties, previousSpans = cached.taskSpans;
  if (!layout || !recovery || !previousProperties || !previousSpans || before.customFieldDefs?.length || before.activityCodeTypes?.length
    || before.customTaskTypes?.length || before.tasks.some(task => task.customTaskTypeId)
    || edit.added.some(task => task.customTaskTypeId || task.timephasedDurationWalks?.length)
    || edit.added.length && before.sequences.length !== after.sequences.length) return undefined;
  const fixedCalendars = new Set(after.ifcLiteralCalendarIds ?? []);
  if (after.calendar.workTime) fixedCalendars.add(after.calendar.id);
  if (edit.removed.length && cached.literalCalendarIds.some(id => !fixedCalendars.has(id))) return undefined;
  if (edit.added.some(task => after.ifcGlobalIds?.[`task:${task.id}`])) return undefined;
  (globalThis as any).__OPS_STAGE__?.('sp:gate');
  const clock = clockRewrites(source, index, { classes: source.classes, selection: cached.selection }, cached.clockOwner, writtenAt);
  if (!clock) return undefined;
  let high = recovery.nextId - 1;
  for (const id of source.chunkIds) if (id > high) high = id;
  const fresh = edit.added.length ? writeNewIfcTaskRows(after, [...edit.added], cached.literalCalendarIds, recovery.owner, high + 1) : undefined;
  if (edit.added.length && !fresh) return undefined;
  let nextId = (fresh?.high ?? high) + 1;
  const newRoles = new Map<string, number>();
  const newRows = new Map<number, EmittedRow>();
  if (fresh) {
    for (const [role, id] of fresh.emitted) {
      if (typeof id !== 'number' || newRoles.has(role) || layout.emitted.has(role)) return undefined;
      newRoles.set(role, id);
    }
    for (const line of fresh.lines) {
      const id = Number(line.slice(1, line.indexOf('=')));
      newRows.set(id, { id, line });
    }
  }
  const invalid = -2;
  const oldPart = (role: string) => {
    const id = layout.emitted.get(role);
    return id === undefined ? -1 : typeof id === 'number' ? index.chunkOf(id) : invalid;
  };
  const step = (id: string) => source.stepIds[`task:${id}`] ?? newRoles.get(`task_${id}`);
  const refs = (ids: readonly string[]) => ids.map(id => `#${step(id)}`).join(',');
  const prior = new Map(before.tasks.map((task, position) => [task.id, { task, span: previousSpans[position] }]));
  const candidateSpans = new Map(edit.added.map((task, position) => [task.id, fresh!.spans[position]]));
  const edits = new Map<number, string[]>();
  const setSlot = (part: number, position: number, token: string): boolean => {
    const prior = edits.get(part) ?? index.argTokens(part)?.slice();
    if (part < layout.first || part >= layout.foreignAt || !prior || position >= prior.length) return false;
    if (prior[position] !== token) {
      prior[position] = token;
      edits.set(part, prior);
    }
    return true;
  };
  if (clock.some(slot => !setSlot(slot.chunk, slot.position, slot.token))) return undefined;
  for (const change of edit.changed) {
    const { id, wbsCode } = change;
    const old = prior.get(id)?.task;
    if (!old) return undefined;
    const next = { ...old, ...change };
    if ((old.childIds.length === 0) !== (next.childIds.length === 0) && (old.time.actualStart || old.time.actualFinish)) return undefined;
    const part = oldPart(`task_${id}`);
    if (old.wbsCode !== wbsCode && !setSlot(part, TASK_SLOT.identification, ifcStr(wbsCode))) return undefined;
    if (taskStatusArg(old) !== taskStatusArg(next) && !setSlot(part, TASK_SLOT.status, taskStatusArg(next))) return undefined;
  }
  (globalThis as any).__OPS_STAGE__?.('sp:fresh');
  const removedRoles = new Set<string>();
  const groups: ReplacedRange[] = [];
  function reorder(beforeRoles: readonly string[], afterRoles: readonly string[], emptyAt?: () => number): boolean {
    const old: number[] = [];
    for (const role of beforeRoles) {
      const chunk = oldPart(role);
      if (chunk === invalid) return false;
      if (chunk === -1) continue;
      if (!old.length || chunk === old[0] + old.length) old.push(chunk);
      else return false;
    }
    const candidate: OwnedRow[] = [];
    const retained = new Set<string>();
    for (const role of afterRoles) {
      const chunk = oldPart(role);
      if (chunk === invalid) return false;
      if (chunk >= 0) {
        candidate.push(chunk);
        retained.add(role);
      } else {
        const id = newRoles.get(role);
        if (id !== undefined) candidate.push(newRows.get(id)!);
      }
    }
    if (!old.length) {
      if (!candidate.length) return true;
      const start = emptyAt?.() ?? -1;
      if (start < layout!.first || start >= layout!.foreignAt || candidate.some(row => typeof row === 'number')) return false;
      groups.push({ start, end: start, rows: candidate });
      return true;
    }
    if (old[0] < layout!.first || old[old.length - 1] >= layout!.foreignAt) return false;
    if (old.length === candidate.length && old.every((part, i) => part === candidate[i])) return true;
    for (const role of beforeRoles) if (!retained.has(role) && oldPart(role) >= 0) removedRoles.add(role);
    groups.push({ start: old[0], end: old[old.length - 1] + 1, rows: candidate });
    return true;
  }
  let first = 0, priorEnd = before.tasks.length, nextEnd = after.tasks.length;
  while (first < priorEnd && first < nextEnd && before.tasks[first].id === after.tasks[first].id) first++;
  while (priorEnd > first && nextEnd > first && before.tasks[priorEnd - 1].id === after.tasks[nextEnd - 1].id) {
    priorEnd--;
    nextEnd--;
  }
  const priorRange = before.tasks.slice(first, priorEnd), nextRange = after.tasks.slice(first, nextEnd);
  const taskGroup = (roles: (task: Task, next: boolean) => string[]) => {
    const emptyAt = () => {
      for (let i = priorEnd; i < before.tasks.length; i++) {
        for (const role of roles(before.tasks[i], false)) {
          const part = oldPart(role);
          if (part !== -1) return part;
        }
      }
      for (let i = first - 1; i >= 0; i--) {
        const keys = roles(before.tasks[i], false);
        for (let k = keys.length - 1; k >= 0; k--) {
          const part = oldPart(keys[k]);
          if (part !== -1) return part + 1;
        }
      }
      return -1;
    };
    return reorder(priorRange.flatMap(task => roles(task, false)), nextRange.flatMap(task => roles(task, true)), emptyAt)
      || reorder(before.tasks.flatMap(task => roles(task, false)), after.tasks.flatMap(task => roles(task, true)));
  };
  if (!taskGroup(({ id }) => [`tasktime_${id}`, `task_${id}`])) return undefined;
  const newNests = after.tasks.filter(task => isSummaryTask(task) && task.childIds.length);
  for (const task of newNests) {
    const role = `nest_${task.id}`, part = oldPart(role);
    const old = prior.get(task.id)?.task;
    if (part >= 0) {
      if (old?.childIds !== task.childIds && !setSlot(part, 5, `( ${refs(task.childIds)})`)) return undefined;
    } else {
      const id = nextId++;
      const body = ifcTaskNestRow(ifcGuid128(`${after.project.id}/${role}`), recovery.owner, task.name, `#${step(task.id)}`, refs(task.childIds));
      newRoles.set(role, id);
      newRows.set(id, { id, line: `#${id}=${body};` });
    }
  }
  if (!reorder(before.tasks.filter(task => isSummaryTask(task) && task.childIds.length).map(task => `nest_${task.id}`),
    newNests.map(task => `nest_${task.id}`))) return undefined;

  (globalThis as any).__OPS_STAGE__?.('sp:tasks');
  const assigned = new Map<string, string[]>();
  for (const assignment of before.assignments) {
    if (!source.stepIds[`res:${assignment.resourceId}`]) continue;
    const { taskId, id } = assignment;
    const key = `_asgn_${taskId}_${id}`;
    const group = assigned.get(taskId);
    if (group) group.push(key);
    else assigned.set(taskId, [key]);
  }
  const removed = new Set(edit.removed);
  const relations = before.sequences.length === after.sequences.length ? undefined
    : projectRelationRange(source, cached, index, before, after, { added: [], changed: [],
      removed: before.sequences.filter(sequence => removed.has(sequence.predecessorId) || removed.has(sequence.successorId)).map(sequence => sequence.id) });
  if (before.sequences.length !== after.sequences.length && !relations) return undefined;
  if (relations) groups.push(relations);
  if (removed.size) {
    const assignmentRoles = [...assigned.keys()].map(id => `assign_${id}`);
    if (!reorder(assignmentRoles, [...assigned.keys()].filter(id => !removed.has(id)).map(id => `assign_${id}`))) return undefined;
  }
  if (!taskGroup(({ id }) => assigned.has(id) ? [...assigned.get(id)!, `_pset_asgn_${id}`, `_rel_asgn_${id}`] : [])
    || !taskGroup(({ id }) => [`_ps_tp_${id}`, `_pset_tp_${id}`, `_rel_tp_${id}`])
    || !taskGroup(({ id }) => [`_ps_tpdw_${id}`, `_pset_tpdw_${id}`, `_rel_tpdw_${id}`])) return undefined;
  for (const { name } of PER_TASK_PSETS) {
    if (!taskGroup(({ id }, next) => {
      const props = (next && fresh?.properties.get(id) || previousProperties.get(id))?.get(name);
      return props ? [...props.map((_, i) => `_prop_${name}_${id}_${i}`), `_pset_${name}_${id}`, `_rel_${name}_${id}`] : [];
    })) return undefined;
  }
  for (const calendar of after.resourceCalendars ?? []) {
    if (calendar.id === after.project.calendarId) continue;
    const ids = after.tasks.filter(task => task.calendarId === calendar.id).map(task => task.id);
    const priorIds = before.tasks.filter(task => task.calendarId === calendar.id).map(task => task.id);
    if (ids.length === priorIds.length && ids.every((id, i) => id === priorIds[i])) continue;
    if (!ids.length || !setSlot(oldPart(`taskctrl_${calendar.id}`), 4, `(${refs(ids)})`)) return undefined;
  }
  (globalThis as any).__OPS_STAGE__?.('sp:psets');
  const roots = after.tasks.filter(task => !task.parentId).map(task => task.id);
  const priorRoots = before.tasks.filter(task => !task.parentId);
  if (!roots.length || (roots.length !== priorRoots.length || roots.some((id, i) => id !== priorRoots[i].id))
    && !setSlot(oldPart('_nest_sched'), 5, `(${refs(roots)})`)) return undefined;
  if ((priorRange.length || nextRange.length) && !setSlot(oldPart('_ctrl'), 4, `(${refs(edit.order)})`)) return undefined;
  const spans = after.tasks.map(task => prior.get(task.id)?.span ?? candidateSpans.get(task.id)!);
  let start: string | undefined, finish: string | undefined;
  for (const span of spans) {
    if (!span) return undefined;
    if (span.start !== '$' && (start === undefined || span.start < start)) start = span.start;
    if (span.finish !== '$' && (finish === undefined || span.finish > finish)) finish = span.finish;
  }
  for (const control of [cached.selection.workPlan, ...cached.selection.liveSchedules]) {
    if (!setSlot(control, WORK_CONTROL_SLOT.startTime, start ?? ifcDateTime(after.project.startDate || writtenAt.toISOString()))
      || !setSlot(control, WORK_CONTROL_SLOT.finishTime, finish ?? ifcDateTime(after.project.endDate))) return undefined;
  }
  groups.sort((a, b) => a.start - b.start);
  const rows: OwnedRow[] = [];
  function push(row: OwnedRow) {
    const args = typeof row === 'number' ? edits.get(row) : undefined;
    if (!args || typeof row !== 'number') rows.push(row);
    else rows.push({ id: cached.data.idNum[row], line: `#${index.id(row)}=${index.type(row)}(${args.join(',')});` });
  }
  let cursor = layout.first;
  for (const group of groups) {
    if (cursor > group.start) return undefined;
    while (cursor < group.start) push(cursor++);
    for (const row of group.rows) push(row);
    cursor = group.end;
  }
  while (cursor < layout.foreignAt) push(cursor++);
  const reassigned = new Map<number, number>();
  if (newRows.size) {
    const plan = mergeProjectedIdPlan(source, index, cached, after.project.calendarId);
    if (layout.lineOffset !== undefined && (plan.projectSourceId !== undefined || plan.appSourceId !== undefined)) return undefined;
    let kept = 0;
    for (const role of plan.keep.keys()) if (layout.emitted.has(role) && !removedRoles.has(role)) kept++;
    let allocation = plan.firstId - 1 + rows.length - kept;
    for (const id of [...plan.reserved].sort((a, b) => a - b)) if (id >= plan.firstId && id <= allocation) allocation++;
    high = Math.max(high, allocation);
    for (const row of rows) if (typeof row !== 'number' && newRows.has(row.id)) reassigned.set(row.id, ++high);
    if (reassigned.size !== newRows.size || high >= MAX_STEP_ID) return undefined;
  }
  (globalThis as any).__OPS_STAGE__?.('sp:plan');
  const remap = (id: number) => reassigned.get(id) ?? id;
  const emitted = newRoles.size || removedRoles.size ? new Map(relations?.emitted ?? layout.emitted) : relations?.emitted;
  for (const role of removedRoles) emitted?.delete(role);
  for (const [role, id] of newRoles) emitted?.set(role, remap(id));
  const stepIds = edit.removed.length || edit.added.length ? { ...(relations?.stepIds ?? source.stepIds) } : undefined;
  const taskProperties = stepIds ? new Map(previousProperties) : undefined;
  for (const id of edit.removed) {
    delete stepIds![`task:${id}`];
    taskProperties!.delete(id);
  }
  for (const { id } of edit.added) {
    stepIds![`task:${id}`] = remap(step(id)!);
    const props = fresh!.properties.get(id);
    if (props) taskProperties!.set(id, new Map(Array.from(props, ([name, group]) =>
      [name, group.map(prop => ({ ...prop, id: remap(prop.id) }))] as const)));
  }
  return { rows: reassigned.size ? rows.map(row => typeof row === 'number' ? row : { id: remap(row.id),
    line: replaceRefsOutsideText(row.line, id => reassigned.has(id) ? `#${remap(id)}` : undefined) }) : rows,
  high, stepIds: stepIds ?? source.stepIds, emitted: emitted ?? layout.emitted, taskProperties: taskProperties ?? previousProperties, taskSpans: spans };
}
