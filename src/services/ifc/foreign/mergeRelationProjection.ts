import { effectiveCalendarByTask } from '@/services/subdayIo';
import { isWholeDays, type DayMeasureRecord, type ExactMinutesRecord } from '../dayMeasureIo';
import { emitIfcSequenceMetadata, ifcGuid128, ifcLagMinutesPerDay, ifcSequenceRow, projectIfcSequenceLag, type WriteIFCInput } from '../ifcWriter';
import type { IfcSource } from './ifcSource';
import { replaceRefsOutsideText } from './lossCheck';
import type { RelationEdit } from './mergeEditIntent';
import type { RenameIndex } from './mergeTaskNameVerification';
import type { OwnedRow } from './mergeTaskStructureVerification';
import { mergeProjectedIdPlan } from './mergeWriter';
import { MAX_STEP_ID, type StepIndex } from './stepScanner';

const decode = new TextDecoder('utf-8', { fatal: true });
const sequenceMetadata = ['_ps_seq_boundary', '_ps_seq_daymeasure', '_ps_seq_exactminutes', '_pset_sequences', '_rel_sequences'];

export function projectRelationRange(source: IfcSource, cached: RenameIndex, index: StepIndex, before: WriteIFCInput, after: WriteIFCInput,
  edit: RelationEdit) {
  const layout = cached.taskStructure, recovery = cached.recoveryPlan;
  if (!layout || !recovery || !cached.taskProperties) return undefined;
  const oldId = (role: string) => {
    const id = layout.emitted.get(role);
    return typeof id === 'number' ? id : undefined;
  };
  const oldPart = (role: string) => index.chunkOf(oldId(role));
  const start = oldPart('_nest_sched') + 1;
  if (start <= layout.first) return undefined;
  let end = start;
  const removedRoles: string[] = [];
  const removed = new Set(edit.removed);
  for (const sequence of before.sequences) {
    const lag = `lag_${sequence.id}`, role = `seq_${sequence.id}`;
    const lagPart = oldPart(lag);
    if (lagPart >= 0) {
      if (lagPart !== end++ || index.type(lagPart) !== 'IFCLAGTIME') return undefined;
      if (removed.has(sequence.id)) removedRoles.push(lag);
    }
    const part = oldPart(role);
    if (part !== end++ || index.type(part) !== 'IFCRELSEQUENCE' || oldId(role) !== source.stepIds[`seq:${sequence.id}`]) return undefined;
    if (removed.has(sequence.id)) removedRoles.push(role);
  }
  for (const role of sequenceMetadata) {
    const part = oldPart(role);
    if (part < 0) continue;
    if (part !== end++) return undefined;
    removedRoles.push(role);
  }
  if (end > layout.foreignAt) return undefined;

  let highest = recovery.nextId - 1;
  for (const id of source.chunkIds) if (id > highest) highest = id;
  let placeholder = highest;
  const group: OwnedRow[] = [], changedRoles = new Map<string, number>();
  const append = (role: string, body: string): number => {
    const old = oldPart(role), id = oldId(role) ?? ++placeholder;
    changedRoles.set(role, id);
    const line = `#${id}=${body};`;
    const same = old >= start && old < end && decode.decode(source.bytes.subarray(index.entityStart(old), index.end(old))) === line;
    group.push(same ? old : { id, line });
    return id;
  };
  const baseStepIds = source.stepIds;
  const ref = (id: string) => baseStepIds[`task:${id}`];
  const calendar = after.calendar;
  let calendars: ReturnType<typeof effectiveCalendarByTask> | undefined;
  const boundary: string[] = [];
  const dayMeasure: [string, DayMeasureRecord][] = [];
  const exact: [string, ExactMinutesRecord][] = [];
  const updated = new Set([...edit.changed, ...edit.added].map(sequence => sequence.id));
  const owner = recovery.owner, workSchedule = Number(index.id(cached.selection.liveSchedules[0]));
  if (!owner || !workSchedule) return undefined;
  for (const seq of after.sequences) {
    const role = `seq_${seq.id}`;
    const part = oldPart(role);
    const change = updated.has(seq.id);
    const hasMetadata = seq.p6StartAtPredecessorFinishBoundary || (seq.lagPercent === undefined
      && (seq.lagMinutes !== undefined ? !Number.isInteger(seq.lagMinutes) : !isWholeDays(seq.lagDays)));
    const guid = change || hasMetadata ? part >= 0 ? index.globalId(part)
      : after.ifcGlobalIds?.[`seq:${seq.id}`] ?? ifcGuid128(`seq:${seq.id}`) : '';
    if ((change || hasMetadata) && !guid) return undefined;
    const lag = change || hasMetadata ? projectIfcSequenceLag(seq, ifcLagMinutesPerDay(seq, after.project.schedulingOptions?.lagCalendar, calendar,
      calendars ??= effectiveCalendarByTask(after.tasks, calendar, after.resourceCalendars ?? [])), false) : undefined;
    if (seq.p6StartAtPredecessorFinishBoundary) boundary.push(guid);
    if (lag?.record) dayMeasure.push([guid, lag.record]);
    if (lag?.exactMinutes) exact.push([guid, lag.exactMinutes]);
    const lagRole = `lag_${seq.id}`;
    if (!change) {
      if (part < start || part >= end) return undefined;
      const lagPart = oldPart(lagRole);
      if (lagPart >= 0) group.push(lagPart);
      group.push(part);
      continue;
    }
    const a = ref(seq.predecessorId), b = ref(seq.successorId);
    if (!a || !b) return undefined;
    const lagId = lag ? append(lagRole, lag.body) : undefined;
    if (!lag && oldId(lagRole) !== undefined) removedRoles.push(lagRole);
    append(role, ifcSequenceRow(seq, guid, owner, `#${a}`, `#${b}`, lagId === undefined ? '$' : `#${lagId}`));
  }
  emitIfcSequenceMetadata(boundary, dayMeasure, exact, owner, workSchedule, append, role => ifcGuid128(`${after.project.id}/${role}`));
  const emitted = new Map(layout.emitted);
  for (const role of removedRoles) emitted.delete(role);
  if (placeholder > MAX_STEP_ID) return undefined;
  let high = highest;
  const reassign = new Map<number, number>();
  if (placeholder > highest) {
    const plan = mergeProjectedIdPlan(source, index, cached, after.project.calendarId);
    if (layout.lineOffset !== undefined && (plan.projectSourceId !== undefined || plan.appSourceId !== undefined)) return undefined;
    let kept = 0;
    for (const role of plan.keep.keys()) if (emitted.has(role) || changedRoles.has(role)) kept++;
    const count = layout.foreignAt - layout.first - (end - start) + group.length;
    let allocation = plan.firstId - 1 + count - kept;
    for (const id of [...plan.reserved].sort((a, b) => a - b)) if (id >= plan.firstId && id <= allocation) allocation++;
    high = Math.max(highest, allocation);
    for (let id = highest + 1; id <= placeholder; id++) reassign.set(id, ++high);
    if (high >= MAX_STEP_ID) return undefined;
  }
  for (const [role, id] of changedRoles) emitted.set(role, reassign.get(id) ?? id);
  let stepIds = baseStepIds;
  if (edit.removed.length || edit.added.length) {
    const updatedStepIds = { ...baseStepIds };
    for (const id of edit.removed) delete updatedStepIds[`seq:${id}`];
    for (const { id } of edit.added) {
      const step = emitted.get(`seq_${id}`);
      if (typeof step !== 'number') return undefined;
      updatedStepIds[`seq:${id}`] = step;
    }
    stepIds = updatedStepIds;
  }
  const rows: OwnedRow[] = [];
  for (const row of group) {
    if (typeof row === 'number' || reassign.size === 0) rows.push(row);
    else rows.push({ id: reassign.get(row.id) ?? row.id,
      line: replaceRefsOutsideText(row.line, id => reassign.has(id) ? `#${reassign.get(id)}` : undefined) });
  }
  return { start, end, rows, high, stepIds, emitted };
}
