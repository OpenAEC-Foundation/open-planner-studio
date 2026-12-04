import { ifcStr } from '@/services/ifc/ifcPsets';
import { IFC_TASK_SLOTS, TASK_SLOT, TASKTIME_SLOT } from '@/services/ifc/ifcTaskSlots';
import { ifcObjectSeed, type WriteIFCInput } from '@/services/ifc/ifcWriter';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { hasOwnOrigin } from '@/services/ifc/foreign/classify';
import type { VerifiedOpenMergeIndex } from '@/services/ifc/foreign/ifcBytesRoute';
import type { IfcSource, PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import type { IfcEdit } from '@/services/ifc/foreign/mergeEditIntent';
import { StepIndex } from '@/services/ifc/foreign/stepScanner';
import { stepSlotRewrite, type StepSlotRewrite } from '@/services/ifc/foreign/mergeTaskNameSlots';
export { preservesTaskNameRanges } from '@/services/ifc/foreign/mergeTaskNameSlots';

type Refusal = { readonly kind: 'existing-writer'; readonly reason: 'edit' | 'source' | 'projection' | 'clock' };

export interface TaskNameComparisonSource {
  readonly source: IfcSource & { readonly opened: WriteIFCInput };
  readonly index: StepIndex;
  readonly verified: VerifiedOpenMergeIndex;
}

export interface TaskNameCandidate {
  readonly kind: 'candidate';
  readonly bytes: Uint8Array;
  readonly rewrites: readonly StepSlotRewrite[];
}

export async function taskNameComparisonSource(
  prior: PreparedIfcWrite, verified: VerifiedOpenMergeIndex,
): Promise<TaskNameComparisonSource | undefined> {
  const { source } = prior;
  if (!source.opened || !source.buildingModel || !source.foreign || source.detached
    || prior.bytes !== source.bytes || prior.sha256 !== source.sha256
    || source.sha256 !== verified.sha256 || source.schemaName !== verified.schemaName
    || await precomputeSha256(prior.bytes) !== verified.sha256) return undefined;
  const index = new StepIndex({ ...verified.data, bytes: source.bytes });
  return { source: { ...source, opened: source.opened }, index, verified };
}

export function writeTaskNameCandidate(
  base: TaskNameComparisonSource, edits: readonly IfcEdit[], writtenAt: number,
): TaskNameCandidate | Refusal {
  if (writtenAt !== Date.now()) return { kind: 'existing-writer', reason: 'clock' };
  const [edit] = edits;
  const [collection, target, field] = edit?.path ?? [];
  if (edits.length !== 1 || edit?.kind !== 'set' || edit.path.length !== 3 || collection !== 'tasks'
    || typeof target !== 'object' || field !== 'name' || typeof edit.value !== 'string' || !edit.value.trim()) {
    return { kind: 'existing-writer', reason: 'edit' };
  }
  const { source, index, verified } = base;
  const task = source.opened.tasks.find(t => t.id === target.id);
  if (!task || !task.name || task.name === edit.value || task.childIds.length > 0) {
    return { kind: 'existing-writer', reason: 'projection' };
  }
  const step = source.stepIds[ifcObjectSeed('task', task.id)];
  const chunk = index.chunkOf(String(step));
  const own = (piece: number, type: string) => piece >= 0 && verified.classification.classes[piece] === 1
    && source.classes[piece] === 1 && index.type(piece) === type && !index.literalText(piece);
  if (!own(chunk, 'IFCTASK') || verified.classification.selection.inD[chunk] !== 1
    || index.argCount(chunk) !== IFC_TASK_SLOTS.length || !hasOwnOrigin(index, chunk) || source.sourceSlots?.has(step)) {
    return { kind: 'existing-writer', reason: 'source' };
  }
  const time = index.refAt(chunk, TASK_SLOT.taskTime);
  if (!own(time, 'IFCTASKTIME') || index.inEnd(time) - index.inStart(time) !== 1
    || index.inSource(index.inStart(time)) !== chunk || index.inArg(index.inStart(time)) !== TASK_SLOT.taskTime) {
    return { kind: 'existing-writer', reason: 'projection' };
  }
  const taskName = stepSlotRewrite(source.bytes, index, chunk, TASK_SLOT.name, ifcStr(task.name), ifcStr(edit.value));
  const timeName = stepSlotRewrite(source.bytes, index, time, TASKTIME_SLOT.name, ifcStr(task.name + ' Time'), ifcStr(edit.value + ' Time'));
  if (!taskName || !timeName) return { kind: 'existing-writer', reason: 'projection' };
  const rewrites = [taskName, timeName].sort((a, b) => a.start - b.start);
  const bytes = new Uint8Array(source.bytes.length
    + rewrites.reduce((length, part) => length + part.bytes.length - (part.end - part.start), 0));
  let from = 0, to = 0;
  for (const part of rewrites) {
    bytes.set(source.bytes.subarray(from, part.start), to);
    to += part.start - from;
    bytes.set(part.bytes, to);
    from = part.end;
    to += part.bytes.length;
  }
  bytes.set(source.bytes.subarray(from), to);
  return { kind: 'candidate', bytes, rewrites };
}
