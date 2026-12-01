import { ifcStr } from '../ifcPsets';
import { IFC_TASK_SLOTS, TASK_SLOT, TASKTIME_SLOT } from '../ifcTaskSlots';
import { ifcObjectSeed, type WriteIFCInput } from '../ifcWriter';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { hasOwnOrigin } from './classify';
import type { VerifiedOpenMergeIndex } from './ifcBytesRoute';
import type { IfcSource, PreparedIfcWrite } from './ifcSource';
import type { IfcEdit } from './mergeEditIntent';
import { MERGE_BASELINE_CLOCK } from './mergeWriter';
import { skipBlank, skipQuotedOrComment, StepIndex } from './stepScanner';

type Refusal = { readonly kind: 'existing-writer'; readonly reason: 'edit' | 'source' | 'projection' | 'clock' };
type Rewrite = { readonly start: number; readonly end: number; readonly bytes: Uint8Array };

export interface TaskNameComparisonSource {
  readonly source: IfcSource & { readonly opened: WriteIFCInput };
  readonly index: StepIndex;
  readonly verified: VerifiedOpenMergeIndex;
}

export interface TaskNameCandidate {
  readonly kind: 'candidate';
  readonly bytes: Uint8Array;
  readonly rewrites: readonly Rewrite[];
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

const encode = new TextEncoder();

function nameSlot(source: Uint8Array, index: StepIndex, chunk: number, position: number,
  before: string, after: string): Rewrite | undefined {
  const prefix = encode.encode(`#${index.id(chunk)}=${index.type(chunk)}(`);
  const entity = index.entityStart(chunk);
  if (!prefix.every((byte, i) => byte === source[entity + i])) return undefined;
  const limit = index.end(chunk);
  const args = index.argTokens(chunk);
  if (!args || args.length <= position || args[position] !== ifcStr(before)) return undefined;
  let start = skipBlank(source, entity + prefix.length);
  for (const arg of args.slice(0, position)) {
    const token = encode.encode(arg);
    if (!token.every((byte, i) => byte === source[start + i])) return undefined;
    const comma = skipBlank(source, start + token.length);
    if (source[comma] !== 44 || comma >= limit) return undefined;
    start = skipBlank(source, comma + 1);
  }
  if (source[start] !== 39) return undefined;
  const end = skipQuotedOrComment(source, start);
  const token = encode.encode(args[position]);
  if (end - start !== token.length || end >= limit || !token.every((byte, i) => byte === source[start + i])) return undefined;
  const delimiter = source[skipBlank(source, end)];
  if (delimiter !== 44 && delimiter !== 41) return undefined;
  return { start, end, bytes: encode.encode(ifcStr(after)) };
}

export function writeTaskNameCandidate(
  base: TaskNameComparisonSource, edits: readonly IfcEdit[], writtenAt: number,
): TaskNameCandidate | Refusal {
  if (writtenAt !== MERGE_BASELINE_CLOCK) return { kind: 'existing-writer', reason: 'clock' };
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
  const taskName = nameSlot(source.bytes, index, chunk, TASK_SLOT.name, task.name, edit.value);
  const timeName = nameSlot(source.bytes, index, time, TASKTIME_SLOT.name, task.name + ' Time', edit.value + ' Time');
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

export function preservesTaskNameRanges(source: Uint8Array, candidate: Uint8Array, rewrites: readonly Rewrite[]): boolean {
  let from = 0, to = 0;
  for (const { start, end, bytes } of rewrites) {
    if (start < from || end <= start || end > source.length
      || !source.subarray(from, start).every((byte, i) => byte === candidate[to + i])) return false;
    to += start - from;
    if (!bytes.every((byte, i) => byte === candidate[to + i])) return false;
    from = end;
    to += bytes.length;
  }
  return candidate.length - to === source.length - from
    && source.subarray(from).every((byte, i) => byte === candidate[to + i]);
}
