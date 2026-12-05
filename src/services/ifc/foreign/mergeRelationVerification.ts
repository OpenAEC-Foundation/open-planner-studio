import { precomputeSha256 } from '@/services/xerSourceArchive';
import type { Sequence } from '@/types/sequence';
import { SEQUENCE_SLOT } from '../ifcSequenceSlots';
import type { IfcSource, PreparedIfcWrite } from './ifcSource';
import { applyRelations, type RelationEdit } from './mergeEditIntent';
import { projectRelationRange } from './mergeRelationProjection';
import { stepSlotRewrite } from './mergeTaskNameSlots';
import { addWrittenSlot, clockRewrites, matchesWrittenSlots, writeCheckedStepRewrites, writtenClockSlots, type RenameIndex,
  type WrittenStepArgs } from './mergeTaskNameVerification';
import { placeVerifiedOwnedRows, type OwnedRow } from './mergeTaskStructureVerification';
import { StepIndex } from './stepScanner';

function onlyTypeChanged(from: Sequence, to: Sequence): boolean {
  return from.lagDays === to.lagDays && from.lagMinutes === to.lagMinutes && from.lagUnit === to.lagUnit
    && from.lagPercent === to.lagPercent && from.p6StartAtPredecessorFinishBoundary === to.p6StartAtPredecessorFinishBoundary;
}

export function matchesWrittenRelationKinds(source: IfcSource, index: StepIndex, cached: RenameIndex, edit: RelationEdit,
  read: WrittenStepArgs, writtenAt: Date): boolean {
  const slots = writtenClockSlots(index, cached, writtenAt);
  if (!slots) return false;
  for (const sequence of edit.changed) {
    const part = index.chunkOf(source.stepIds[`seq:${sequence.id}`]);
    if (index.type(part) !== 'IFCRELSEQUENCE') return false;
    addWrittenSlot(slots, part, SEQUENCE_SLOT.sequenceType, `.${sequence.type}.`);
  }
  return matchesWrittenSlots(index, read, slots);
}

export async function writeVerifiedRelations(source: IfcSource, cached: RenameIndex, edit: RelationEdit, writtenAt = new Date()):
  Promise<{ prepared: PreparedIfcWrite; index: RenameIndex } | undefined> {
  const before = source.opened;
  if (!before || source.detached || source.sourceSlots?.size || source.unusedKeys?.length
    || source.renameProof?.version !== 1 || source.renameProof.sha256 !== source.sha256) return undefined;
  (globalThis as any).__OPS_STAGE__?.('rel:start');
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
        const part = index.chunkOf(source.stepIds[`seq:${sequence.id}`]);
        if (part < 0 || source.classes[part] !== 1 || index.type(part) !== 'IFCRELSEQUENCE') return undefined;
        const old = prior.get(sequence.id)!;
        const piece = stepSlotRewrite(source.bytes, index, part, SEQUENCE_SLOT.sequenceType, `.${old.type}.`, `.${sequence.type}.`);
        if (!piece) return undefined;
        pieces.push(piece);
      }
      return writeCheckedStepRewrites(source, index, cached, after, pieces.sort((a, b) => a.start - b.start), 'relations',
        read => matchesWrittenRelationKinds(source, index, cached, edit, read, writtenAt));
    }
  }
  (globalThis as any).__OPS_STAGE__?.('rel:clock');
  const layout = cached.taskStructure;
  if (!layout || !cached.recoveryPlan || await precomputeSha256(source.bytes) !== source.sha256) return undefined;
  (globalThis as any).__OPS_STAGE__?.('rel:sourceSha');
  const projection = projectRelationRange(source, cached, index, before, after, edit);
  if (!projection || !cached.taskProperties) return undefined;
  (globalThis as any).__OPS_STAGE__?.('rel:projection');
  const clockRows = new Map<number, OwnedRow>();
  for (const piece of clock) {
    const args = index.argTokens(piece.chunk)?.slice();
    if (!args || clockRows.has(piece.chunk)) return undefined;
    args[piece.position] = piece.token;
    clockRows.set(piece.chunk, { id: Number(index.id(piece.chunk)),
      line: `#${index.id(piece.chunk)}=${index.type(piece.chunk)}(${args.join(',')});` });
  }
  const rows: OwnedRow[] = [];
  for (let part = layout.first; part < projection.start; part++) rows.push(clockRows.get(part) ?? part);
  for (const row of projection.rows) rows.push(row);
  for (let part = projection.end; part < layout.foreignAt; part++) rows.push(part);
  return placeVerifiedOwnedRows(source, cached, index, after, { ...projection, rows,
    taskProperties: cached.taskProperties, taskSpans: cached.taskSpans }, 'relations', false);
}
