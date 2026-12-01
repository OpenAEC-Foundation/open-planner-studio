import { effectiveCalendarByTask } from '@/services/subdayIo';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import type { Sequence } from '@/types/sequence';
import type { DayMeasureRecord, ExactMinutesRecord } from '../dayMeasureIo';
import { SEQUENCE_SLOT } from '../ifcSequenceSlots';
import { emitIfcSequenceMetadata, ifcGuid128, ifcLagMinutesPerDay, ifcSequenceRow, projectIfcSequenceLag, type WriteIFCInput } from '../ifcWriter';
import type { IfcSource } from './ifcSource';
import { replaceRefsOutsideText } from './lossCheck';
import { applyRelations, type RelationEdit } from './mergeEditIntent';
import { stepSlotRewrite, type StepSlotRewrite } from './mergeTaskNameSlots';
import { clockRewrites, writeCheckedStepRewrites, type RenameIndex } from './mergeTaskNameVerification';
import { placeVerifiedOwnedRows, type OwnedProjection, type OwnedRow } from './mergeTaskStructureVerification';
import { mergeIdPlan } from './mergeWriter';
import { MAX_STEP_ID, StepIndex } from './stepScanner';

const decode = new TextDecoder('utf-8', { fatal: true });
const sequenceMetadata = ['_ps_seq_boundary', '_ps_seq_daymeasure', '_ps_seq_exactminutes', '_pset_sequences', '_rel_sequences'];

function onlyTypeChanged(from: Sequence, to: Sequence): boolean {
  return from.lagDays === to.lagDays && from.lagMinutes === to.lagMinutes && from.lagUnit === to.lagUnit
    && from.lagPercent === to.lagPercent && from.p6StartAtPredecessorFinishBoundary === to.p6StartAtPredecessorFinishBoundary;
}

function projectRelations(source: IfcSource, cached: RenameIndex, index: StepIndex, before: WriteIFCInput, after: WriteIFCInput,
  edit: RelationEdit, clock: readonly StepSlotRewrite[]): OwnedProjection | undefined {
  const layout = cached.taskStructure, recovery = cached.recoveryPlan;
  if (!layout || !recovery || !cached.taskProperties) return undefined;
  const oldId = (role: string) => {
    const id = layout.emitted.get(role);
    return typeof id === 'number' ? id : undefined;
  };
  const oldPart = (role: string) => index.chunkOf(String(oldId(role)));
  const start = oldPart('_nest_sched') + 1;
  if (start <= layout.first) return undefined;
  let end = start;
  const removedRoles: string[] = [];
  for (const sequence of before.sequences) {
    const lag = `lag_${sequence.id}`, role = `seq_${sequence.id}`;
    const lagPart = oldPart(lag);
    if (lagPart >= 0) {
      if (lagPart !== end++ || index.type(lagPart) !== 'IFCLAGTIME') return undefined;
      removedRoles.push(lag);
    }
    const part = oldPart(role);
    if (part !== end++ || index.type(part) !== 'IFCRELSEQUENCE' || oldId(role) !== source.stepIds[`seq:${sequence.id}`]) return undefined;
    removedRoles.push(role);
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
  const append = (role: string, body?: string): number => {
    const old = oldPart(role), id = oldId(role) ?? ++placeholder;
    changedRoles.set(role, id);
    if (body === undefined) {
      if (old < start || old >= end) throw new Error('Bewezen relatierecord ontbreekt.');
      group.push(old);
    } else {
      const line = `#${id}=${body};`;
      const same = old >= start && old < end && decode.decode(source.bytes.subarray(index.entityStart(old), index.end(old))) === line;
      group.push(same ? old : { id, line });
    }
    return id;
  };
  const baseStepIds = source.stepIds;
  const ref = (id: string) => baseStepIds[`task:${id}`];
  const calendar = after.calendar;
  const calendars = effectiveCalendarByTask(after.tasks, calendar, after.resourceCalendars ?? []);
  const boundary: string[] = [];
  const dayMeasure: [string, DayMeasureRecord][] = [];
  const exact: [string, ExactMinutesRecord][] = [];
  const updated = new Set([...edit.changed, ...edit.added].map(sequence => sequence.id));
  const owner = recovery.owner, workSchedule = Number(index.id(cached.selection.liveSchedules[0]));
  if (!owner || !workSchedule) return undefined;
  for (const seq of after.sequences) {
    const role = `seq_${seq.id}`;
    const part = oldPart(role);
    const guid = part >= 0 ? index.globalId(part) : after.ifcGlobalIds?.[`seq:${seq.id}`] ?? ifcGuid128(`seq:${seq.id}`);
    if (!guid) return undefined;
    const lag = projectIfcSequenceLag(seq, ifcLagMinutesPerDay(seq, after.project.schedulingOptions?.lagCalendar, calendar, calendars), false);
    if (seq.p6StartAtPredecessorFinishBoundary) boundary.push(guid);
    if (lag?.record) dayMeasure.push([guid, lag.record]);
    if (lag?.exactMinutes) exact.push([guid, lag.exactMinutes]);
    const lagRole = `lag_${seq.id}`;
    if (!updated.has(seq.id)) {
      if (oldId(lagRole) !== undefined) append(lagRole);
      append(role);
      continue;
    }
    const a = ref(seq.predecessorId), b = ref(seq.successorId);
    if (!a || !b) return undefined;
    const lagId = lag ? append(lagRole, lag.body) : undefined;
    append(role, ifcSequenceRow(seq, guid, owner, `#${a}`, `#${b}`, lagId === undefined ? '$' : `#${lagId}`));
  }
  emitIfcSequenceMetadata(boundary, dayMeasure, exact, owner, workSchedule, append, role => ifcGuid128(`${after.project.id}/${role}`));
  const stepIds = { ...baseStepIds };
  const emitted = new Map(layout.emitted);
  for (const role of removedRoles) emitted.delete(role);
  for (const id of edit.removed) delete stepIds[`seq:${id}`];
  if (placeholder > MAX_STEP_ID) return undefined;
  let high = highest;
  const reassign = new Map<number, number>();
  if (placeholder > highest) {
    const { plan } = mergeIdPlan(index, { classes: source.classes, selection: cached.selection }, source.stepIds, after.project.calendarId, source.bytes);
    if (plan.projectSourceId !== undefined || plan.appSourceId !== undefined) return undefined;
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
  for (const { id } of edit.added) {
    const step = emitted.get(`seq_${id}`);
    if (typeof step !== 'number') return undefined;
    stepIds[`seq:${id}`] = step;
  }
  const clockRows = new Map<number, OwnedRow>();
  for (const piece of clock) {
    const args = index.argTokens(piece.chunk)?.slice();
    if (!args || clockRows.has(piece.chunk)) return undefined;
    args[piece.position] = piece.token;
    clockRows.set(piece.chunk, { id: Number(index.id(piece.chunk)),
      line: `#${index.id(piece.chunk)}=${index.type(piece.chunk)}(${args.join(',')});` });
  }
  const rows: OwnedRow[] = [];
  for (let part = layout.first; part < start; part++) rows.push(clockRows.get(part) ?? part);
  for (const row of group) {
    if (typeof row === 'number' || reassign.size === 0) rows.push(row);
    else rows.push({ id: reassign.get(row.id) ?? row.id,
      line: replaceRefsOutsideText(row.line, id => reassign.has(id) ? `#${reassign.get(id)}` : undefined) });
  }
  for (let part = end; part < layout.foreignAt; part++) rows.push(part);
  return { rows, high, stepIds, emitted, taskProperties: cached.taskProperties, taskSpans: cached.taskSpans };
}

export async function writeVerifiedRelations(source: IfcSource, cached: RenameIndex, edit: RelationEdit, writtenAt = new Date()):
  Promise<{ prepared: import('./ifcSource').PreparedIfcWrite; index: RenameIndex } | undefined> {
  const before = source.opened;
  if (!before || !cached.taskStructure || !cached.recoveryPlan || source.detached || source.sourceSlots?.size || source.unusedKeys?.length
    || source.renameProof?.version !== 1 || source.renameProof.sha256 !== source.sha256) return undefined;
  const after = applyRelations(before, edit);
  if (!after) return undefined;
  const index = new StepIndex({ ...cached.data, bytes: source.bytes });
  const clock = clockRewrites(source, index, { classes: source.classes, selection: cached.selection }, cached.clockOwner, writtenAt);
  if (!clock) return undefined;
  if (!edit.added.length && !edit.removed.length) {
    const prior = new Map(before.sequences.map(sequence => [sequence.id, sequence]));
    if (edit.changed.every(sequence => onlyTypeChanged(prior.get(sequence.id)!, sequence))) {
      const pieces = [...clock];
      for (const sequence of edit.changed) {
        const part = index.chunkOf(String(source.stepIds[`seq:${sequence.id}`]));
        if (part < 0 || source.classes[part] !== 1 || index.type(part) !== 'IFCRELSEQUENCE') return undefined;
        const old = prior.get(sequence.id)!;
        const piece = stepSlotRewrite(source.bytes, index, part, SEQUENCE_SLOT.sequenceType, `.${old.type}.`, `.${sequence.type}.`);
        if (!piece) return undefined;
        pieces.push(piece);
      }
      return writeCheckedStepRewrites(source, index, cached, after, pieces.sort((a, b) => a.start - b.start), 'relations');
    }
  }
  if (await precomputeSha256(source.bytes) !== source.sha256) return undefined;
  const projection = projectRelations(source, cached, index, before, after, edit, clock);
  return projection && placeVerifiedOwnedRows(source, cached, index, after, projection, 'relations', false);
}
