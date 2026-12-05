import { precomputeSha256 } from '@/services/xerSourceArchive';
import { ifcStr } from '../ifcPsets';
import { indexedIfcSlotText, readIndexedIfcEntity } from '../ifcReader';
import { IFC_TASK_SLOTS, TASK_SLOT, TASKTIME_SLOT } from '../ifcTaskSlots';
import { ifcDateTime, ifcObjectSeed, type IfcTaskProperties, type ifcTaskSpan, type WriteIFCInput, type WriterMergeIds } from '../ifcWriter';
import { WORK_CONTROL_ARITY, WORK_CONTROL_SLOT } from '../ifcWorkControlSlots';
import type { StepEntity } from '../stepFileGrammar';
import { hasOwnOrigin, type Classification } from './classify';
import type { IfcSource, PreparedIfcWrite, RecoveryPlanRanges } from './ifcSource';
import { refsOutsideText } from './lossCheck';
import type { TaskRename } from './mergeEditIntent';
import { preservesTaskNameRanges, stepSlotRewrite, writeTaskNameRanges, type StepByteRewrite, type StepSlotRewrite } from './mergeTaskNameSlots';
import { referenceTargetCheck } from './mergeValidation';
import { isKnownRootType, StepIndex, stepIndexData, type StepIndexData } from './stepScanner';
import { restampCopiedPlanning } from './ownedPlanningStamp';
import type { PlanningStampReceipt } from './ownedPlanningStamp';
import type { MixedPlanningProof } from './mixedPlanningProof';
import type { RetainedCalendarMetadata } from './retainedCalendarMetadata';
import type { RetainedAssignmentMembers, SplitScheduleAggregates } from './retainedScheduleMembership';

const decode = new TextDecoder('utf-8', { fatal: true });

interface VerifiedSlot extends StepSlotRewrite {
  readonly value?: string;
}

export interface StepRecordRewrite extends StepByteRewrite {
  readonly chunk: number;
  readonly whole: true;
}

export type VerifiedPiece = VerifiedSlot | StepRecordRewrite;

type RenameSelection = Pick<Classification['selection'], 'inD' | 'workPlan' | 'liveSchedules'>;
type RenameClassification = { readonly classes: Uint8Array; readonly selection: RenameSelection };

export interface RenameIndex {
  readonly stampReceipt?: PlanningStampReceipt;
  readonly sourceVersion?: { readonly sha256: string; readonly schemaName: string; readonly byteLength: number };
  readonly data: StepIndexData;
  readonly selection: RenameSelection;
  readonly literalCalendarIds: readonly string[];
  readonly clockOwner: number;
  readonly clockReferences: ReadonlySet<number>;
  readonly recoveryPlan?: RecoveryPlanRanges;
  readonly requiresWholePlanningProjection?: true;
  readonly mixedPlanning?: MixedPlanningProof;
  readonly storedProjectionInput?: WriteIFCInput;
  readonly retainedCalendarMetadata?: readonly RetainedCalendarMetadata[];
  readonly retainedScheduleMembers?: ReadonlySet<number>;
  readonly retainedAssignmentMembers?: RetainedAssignmentMembers;
  readonly legacySourceForms?: { readonly retainedSchedules?: ReadonlySet<number> };
  readonly taskSpans?: readonly ReturnType<typeof ifcTaskSpan>[];
  readonly taskProperties?: ReadonlyMap<string, IfcTaskProperties>;
  readonly projectedIds?: { readonly stepIds: IfcSource['stepIds']; readonly calendarId: string; readonly plan: WriterMergeIds };
  readonly taskStructure?: {
    readonly first: number;
    readonly foreignAt: number;
    readonly lineOffset?: number;
    readonly independentPrefix?: true;
    readonly interrupted?: true;
    readonly splitAggregates?: SplitScheduleAggregates;
    readonly emitted: ReadonlyMap<string, number | readonly number[]>;
    readonly rootGuids: ReadonlySet<string>;
    readonly retainedRootGuids?: ReadonlySet<string>;
  };
}

export function renameSourceIndex(index: StepIndex, classes: Uint8Array, schedule: number) {
  const clockOwner = schedule >= 0 ? index.refAt(schedule, WORK_CONTROL_SLOT.ownerHistory) : -1;
  const clockReferences = new Set<number>();
  if (clockOwner >= 0) {
    for (const piece of affectedForeignReferences(index, classes, [clockOwner])) clockReferences.add(piece);
  }
  return { get data() { return stepIndexData(index); }, clockOwner, clockReferences };
}

export function renameIndex(index: StepIndex, { classes, selection }: RenameClassification, literalCalendarIds: readonly string[]): RenameIndex {
  const { inD, workPlan, liveSchedules } = selection;
  const source = renameSourceIndex(index, classes, liveSchedules.length === 1 ? liveSchedules[0] : -1);
  return { get data() { return source.data; }, clockOwner: source.clockOwner, clockReferences: source.clockReferences,
    selection: { inD, workPlan, liveSchedules }, literalCalendarIds };
}

export function renamePieces(source: IfcSource, index: StepIndex, classification: RenameClassification, rename: TaskRename,
  writtenAt: Date): VerifiedSlot[] | undefined {
  if (!source.opened?.project.startDate || source.opened.baselines?.some(baseline => !baseline.createdAt)) return undefined;
  const task = source.opened.tasks.find(t => t.id === rename.id);
  if (!task?.name) return undefined;
  const numberOfTask = (id: string) => source.stepIds[ifcObjectSeed('task', id)];
  const number = numberOfTask(task.id);
  const chunk = index.chunkOf(String(number));
  const own = (piece: number, type: string) => piece >= 0 && classification.classes[piece] === 1
    && index.type(piece) === type && !index.literalText(piece);
  if (!own(chunk, 'IFCTASK') || classification.selection.inD[chunk] !== 1 || !hasOwnOrigin(index, chunk)
    || index.argCount(chunk) !== IFC_TASK_SLOTS.length || source.sourceSlots?.has(number) || !index.globalId(chunk)) return undefined;
  const time = index.refAt(chunk, TASK_SLOT.taskTime);
  if (!own(time, 'IFCTASKTIME') || index.inEnd(time) - index.inStart(time) !== 1
    || index.inSource(index.inStart(time)) !== chunk || index.inArg(index.inStart(time)) !== TASK_SLOT.taskTime) return undefined;
  const name = (piece: number, position: number, before: string, value: string): VerifiedSlot | undefined => {
    const rewrite = stepSlotRewrite(source.bytes, index, piece, position, ifcStr(before), ifcStr(value));
    return rewrite && { ...rewrite, value };
  };
  const taskName = name(chunk, TASK_SLOT.name, task.name, rename.name);
  const timeName = name(time, TASKTIME_SLOT.name, task.name + ' Time', rename.name + ' Time');
  if (!taskName || !timeName) return undefined;
  const pieces: VerifiedSlot[] = [taskName, timeName];
  if (task.childIds.length > 0) {
    const nests: number[] = [];
    for (let k = index.inStart(chunk); k < index.inEnd(chunk); k++) {
      const parent = index.inSource(k);
      if (index.inArg(k) === 4 && own(parent, 'IFCRELNESTS')) nests.push(parent);
    }
    if (nests.length !== 1 || !hasOwnOrigin(index, nests[0])) return undefined;
    const members = index.refsAt(nests[0], 5);
    if (members.length !== task.childIds.length
      || members.some((member, k) => Number(index.id(member)) !== numberOfTask(task.childIds[k]))) return undefined;
    const nestName = name(nests[0], 2, 'WBS ' + task.name, 'WBS ' + rename.name);
    if (!nestName) return undefined;
    pieces.push(nestName);
  }
  const owner = index.refAt(chunk, TASK_SLOT.ownerHistory);
  const clock = clockRewrites(source, index, classification, owner, writtenAt);
  return clock && [...pieces, ...clock].sort((a, b) => a.start - b.start);
}

export function clockRewrites(source: IfcSource, index: StepIndex, classification: RenameClassification, owner: number,
  writtenAt: Date): VerifiedSlot[] | undefined {
  const own = (piece: number, type: string) => piece >= 0 && classification.classes[piece] === 1
    && index.type(piece) === type && !index.literalText(piece);
  if (!own(owner, 'IFCOWNERHISTORY')) return undefined;
  const pieces: VerifiedSlot[] = [];
  const ownerArgs = index.argTokens(owner);
  if (ownerArgs?.length !== 8 || ownerArgs[3] !== '.NOCHANGE.' || !/^\d+$/.test(ownerArgs[7])) return undefined;
  const clock = String(Math.floor(writtenAt.getTime() / 1000));
  if (ownerArgs[7] !== clock) {
    const rewrite = stepSlotRewrite(source.bytes, index, owner, 7, ownerArgs[7], clock);
    if (!rewrite) return undefined;
    pieces.push(rewrite);
    const { workPlan, liveSchedules } = classification.selection;
    if (liveSchedules.length !== 1 || !own(workPlan, 'IFCWORKPLAN') || !own(liveSchedules[0], 'IFCWORKSCHEDULE')) return undefined;
    const previousDate = new Date(Number(ownerArgs[7]) * 1000).toISOString().split('.')[0];
    const writeDate = writtenAt.toISOString().split('.')[0];
    for (const control of [workPlan, liveSchedules[0]]) {
      if (index.argCount(control) !== WORK_CONTROL_ARITY || index.refAt(control, WORK_CONTROL_SLOT.ownerHistory) !== owner) return undefined;
      const rewrite = stepSlotRewrite(source.bytes, index, control, WORK_CONTROL_SLOT.creationDate, ifcDateTime(previousDate), ifcDateTime(writeDate));
      if (!rewrite) return undefined;
      pieces.push({ ...rewrite, value: writeDate });
    }
  }
  return pieces;
}

function readWrittenPieces(index: StepIndex, bytes: Uint8Array, pieces: readonly VerifiedPiece[],
  offset: (at: number) => number): Map<number, StepEntity> | undefined {
  const checked = new Map<number, StepEntity>();
  for (let i = 0; i < pieces.length;) {
    const piece = pieces[i++];
    const { chunk } = piece;
    if ('whole' in piece) return undefined;
    const literalQuotes = index.entityLiteralQuotes(chunk);
    const span = bytes.subarray(offset(index.entityStart(chunk)), offset(index.end(chunk)));
    const shown = readIndexedIfcEntity(decode.decode(span), literalQuotes);
    if (!shown || shown.id !== index.id(chunk) || shown.type !== index.type(chunk)) return undefined;
    const original = index.argTokens(chunk);
    if (!original) return undefined;
    const expected = [...original];
    let slot = piece;
    for (;;) {
      expected[slot.position] = slot.token;
      if (slot.value !== undefined && indexedIfcSlotText(shown.args[slot.position], literalQuotes) !== slot.value) return undefined;
      const next = pieces[i];
      if (!next || next.chunk !== chunk) break;
      if ('whole' in next) return undefined;
      slot = next;
      i++;
    }
    if (shown.args.length !== expected.length || shown.args.some((arg, k) => arg !== expected[k])) return undefined;
    checked.set(chunk, shown);
  }
  return checked;
}

function taskTimeClosure(index: StepIndex, source: Uint8Array, candidate: Uint8Array, pieces: readonly VerifiedPiece[],
  offset: (at: number) => number): Set<number> | undefined {
  const changed = new Set<number>();
  for (const piece of pieces) {
    const { chunk } = piece;
    let from = offset(piece.start);
    const end = from + piece.bytes.length;
    if ('whole' in piece) {
      if (piece.start !== index.entityStart(chunk) || piece.end !== index.end(chunk)
        || index.outStart(chunk) !== index.outEnd(chunk) || candidate[end - 2] !== 41 || candidate[end - 1] !== 59) return undefined;
      let original = piece.start;
      while (from < end && candidate[from] === source[original] && source[original] !== 40) {
        from++;
        original++;
      }
      if (from >= end || candidate[from++] !== 40 || source[original] !== 40) return undefined;
    }
    const written = candidate.subarray(from, end);
    if (written.includes(35) && refsOutsideText(decode.decode(written), index.entityLiteralQuotes(chunk)).length) return undefined;
    changed.add(chunk);
  }
  return changed;
}

function affectedForeignReferences(index: StepIndex, classes: Uint8Array, edits: Iterable<number>): Set<number> {
  const checked = new Set<number>(), retained = new Set<number>(), pending = [...edits];
  while (pending.length > 0) {
    const piece = pending.pop()!;
    if (checked.has(piece)) continue;
    checked.add(piece);
    for (let k = index.inStart(piece); k < index.inEnd(piece); k++) {
      const parent = index.inSource(k);
      if (classes[parent] === 2 || classes[parent] === 3) retained.add(parent);
      else if (classes[parent] === 1 && (!isKnownRootType(index.type(parent)) || !index.globalId(parent))) pending.push(parent);
    }
  }
  return retained;
}

export function requiredRenameSlots(source: IfcSource, index: StepIndex, classification: RenameClassification, rename: TaskRename,
  writtenAt: Date): readonly VerifiedSlot[] | undefined {
  const task = source.opened?.tasks.find(candidate => candidate.id === rename.id);
  if (!task || !rename.name.trim()) return undefined;
  const row = index.chunkOf(String(source.stepIds[ifcObjectSeed('task', rename.id)]));
  if (row < 0 || index.type(row) !== 'IFCTASK' || classification.selection.inD[row] !== 1) return undefined;
  const time = index.refAt(row, TASK_SLOT.taskTime);
  const owner = index.refAt(row, TASK_SLOT.ownerHistory);
  if (index.type(time) !== 'IFCTASKTIME' || index.type(owner) !== 'IFCOWNERHISTORY') return undefined;
  const slots: { row: number; position: number; token: string; value?: string }[] = [
    { row, position: TASK_SLOT.name, token: ifcStr(rename.name), value: rename.name },
    { row: time, position: TASKTIME_SLOT.name, token: ifcStr(`${rename.name} Time`), value: `${rename.name} Time` },
  ];
  if (task.childIds.length) {
    const nests: number[] = [];
    for (let ref = index.inStart(row); ref < index.inEnd(row); ref++) {
      const nest = index.inSource(ref);
      if (index.inArg(ref) === 4 && index.type(nest) === 'IFCRELNESTS' && classification.classes[nest] === 1) nests.push(nest);
    }
    if (nests.length !== 1) return undefined;
    const value = `WBS ${rename.name}`;
    slots.push({ row: nests[0], position: 2, token: ifcStr(value), value });
  }
  const clock = String(Math.floor(writtenAt.getTime() / 1000));
  if (index.argTokens(owner)?.[7] !== clock) {
    const { workPlan, liveSchedules } = classification.selection;
    if (workPlan < 0 || liveSchedules.length !== 1) return undefined;
    slots.push({ row: owner, position: 7, token: clock });
    const value = writtenAt.toISOString().split('.')[0];
    for (const control of [workPlan, liveSchedules[0]]) {
      slots.push({ row: control, position: WORK_CONTROL_SLOT.creationDate, token: ifcDateTime(value), value });
    }
  }
  const required: VerifiedSlot[] = [];
  for (const { row: chunk, position, token, value } of slots) {
    const before = index.argTokens(chunk)?.[position];
    if (before === undefined || classification.classes[chunk] !== 1) return undefined;
    const span = stepSlotRewrite(source.bytes, index, chunk, position, before, token);
    if (!span) return undefined;
    required.push({ ...span, value });
  }
  return required.sort((a, b) => a.start - b.start);
}

export async function writeVerifiedTaskRename(source: IfcSource, cached: RenameIndex, rename: TaskRename):
  Promise<{ prepared: PreparedIfcWrite; index: RenameIndex } | undefined> {
  if (!source.opened || !rename.name.trim()) return undefined;
  const index = new StepIndex({ ...cached.data, bytes: source.bytes });
  const classification = { classes: source.classes, selection: cached.selection };
  const writtenAt = new Date();
  const pieces = renamePieces(source, index, classification, rename, writtenAt);
  const required = requiredRenameSlots(source, index, classification, rename, writtenAt);
  if (!pieces || !required) return undefined;
  const tasks = source.opened.tasks.map(task => task.id === rename.id ? { ...task, name: rename.name } : task);
  const input = { ...source.opened, tasks };
  return completeStepWrite(source, index, cached, input, writeTaskNameRanges(source.bytes, pieces), required, 'rename', () => true);
}

export type WrittenStepArgs = (part: number) => readonly string[] | undefined;

export type WrittenSlots = Map<number, Map<number, string>>;

export function addWrittenSlot(slots: WrittenSlots, part: number, position: number, token: string): void {
  const row = slots.get(part);
  if (row) row.set(position, token);
  else slots.set(part, new Map([[position, token]]));
}

export function writtenClockSlots(index: StepIndex, cached: RenameIndex, writtenAt: Date): WrittenSlots | undefined {
  const clock = String(Math.floor(writtenAt.getTime() / 1000));
  const slots: WrittenSlots = new Map([[cached.clockOwner, new Map([[7, clock]])]]);
  if (index.argTokens(cached.clockOwner)?.[7] === clock) return slots;
  const { workPlan, liveSchedules } = cached.selection;
  if (liveSchedules.length !== 1) return undefined;
  const date = ifcDateTime(writtenAt.toISOString().split('.')[0]);
  for (const control of [workPlan, liveSchedules[0]]) addWrittenSlot(slots, control, WORK_CONTROL_SLOT.creationDate, date);
  return slots;
}

export function matchesWrittenSlots(index: StepIndex, read: WrittenStepArgs, slots: WrittenSlots): boolean {
  for (const [part, row] of slots) {
    const written = read(part), original = index.argTokens(part);
    if (!written || !original || written.length !== original.length
      || written.some((token, position) => token !== (row.get(position) ?? original[position]))) return false;
  }
  return true;
}

export function matchesWrittenClock(index: StepIndex, cached: RenameIndex, read: WrittenStepArgs, writtenAt: Date): boolean {
  const slots = writtenClockSlots(index, cached, writtenAt);
  return !!slots && matchesWrittenSlots(index, read, slots);
}

export async function writeCheckedStepRewrites(source: IfcSource, index: StepIndex, cached: RenameIndex,
  input: WriteIFCInput, pieces: readonly VerifiedPiece[], checkedAs: 'task-time' | 'relations' | 'calendars' | 'project-settings', verifyIntent: (read: WrittenStepArgs) => boolean):
  Promise<{ prepared: PreparedIfcWrite; index: RenameIndex } | undefined> {
  return completeStepWrite(source, index, cached, input, writeTaskNameRanges(source.bytes, pieces), pieces, checkedAs, verifyIntent);
}

type StepRewriteKind = 'rename' | 'task-time' | 'relations' | 'calendars' | 'project-settings';

async function completeStepWrite(source: IfcSource, index: StepIndex, cached: RenameIndex, input: WriteIFCInput,
  bytes: Uint8Array, pieces: readonly VerifiedPiece[], checkedAs: StepRewriteKind, verifyIntent: (read: WrittenStepArgs) => boolean):
  Promise<{ prepared: PreparedIfcWrite; index: RenameIndex } | undefined> {
  const classification = { classes: source.classes, selection: cached.selection };
  const checked = await checkedStepRewrites(source, index, classification, bytes, input, cached.literalCalendarIds, pieces, checkedAs, verifyIntent, cached);
  if (!checked) return undefined;
  const oldRecovery = cached.recoveryPlan;
  const snapshot = oldRecovery?.snapshot;
  const recoveryPlan = oldRecovery && { ...oldRecovery, ownedEnd: checked.offset(oldRecovery.ownedEnd), ...(snapshot ? {
    snapshot: { headerEnd: checked.offset(snapshot.headerEnd), ownedStart: checked.offset(snapshot.ownedStart),
      retained: snapshot.retained.map(([start, end]) => [checked.offset(start), checked.offset(end)] as const) },
  } : {}) };
  return {
    prepared: recoveryPlan && (snapshot || cached.taskStructure?.lineOffset !== undefined) ? { ...checked.prepared, recoveryPlan } : checked.prepared,
    index: { ...cached, data: stepIndexData(index, checked.offset, Math.min(cached.taskStructure?.first ?? 0, pieces[0]?.chunk ?? index.count)), recoveryPlan },
  };
}

export function checkedRename(source: IfcSource, index: StepIndex, classification: RenameClassification, bytes: Uint8Array,
  input: WriteIFCInput, literalCalendarIds: readonly string[], rename: TaskRename, writtenAt: Date) {
  const required = requiredRenameSlots(source, index, classification, rename, writtenAt);
  return required && checkedStepRewrites(source, index, classification, bytes, input, literalCalendarIds, required, 'rename', () => true);
}

async function checkedStepRewrites(source: IfcSource, index: StepIndex, classification: RenameClassification, bytes: Uint8Array,
  input: WriteIFCInput, literalCalendarIds: readonly string[], pieces: readonly VerifiedPiece[], checkedAs: StepRewriteKind,
  verifyIntent: (read: WrittenStepArgs) => boolean, cached?: RenameIndex):
  Promise<{ prepared: PreparedIfcWrite; offset: (position: number) => number } | undefined> {
  if (source.renameProof?.version !== 1 || source.renameProof.sha256 !== source.sha256 || source.detached
    || !preservesTaskNameRanges(source.bytes, bytes, pieces) || await precomputeSha256(source.bytes) !== source.sha256) return undefined;
  const shifts = new Int32Array(pieces.length + 1);
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    shifts[i + 1] = shifts[i] + piece.bytes.length - (piece.end - piece.start);
  }
  let cursor = 0, last = 0;
  const offset = (at: number): number => {
    if (at < last) {
      let left = 0, right = cursor;
      while (left < right) {
        const middle = (left + right) >>> 1;
        if (pieces[middle].end <= at) left = middle + 1;
        else right = middle;
      }
      cursor = left;
    }
    else while (cursor < pieces.length && pieces[cursor].end <= at) cursor++;
    last = at;
    return at + shifts[cursor];
  };
  const checked = checkedAs === 'task-time' ? undefined : readWrittenPieces(index, bytes, pieces, offset);
  const changed = checkedAs === 'task-time' ? taskTimeClosure(index, source.bytes, bytes, pieces, offset) : checked;
  if (!changed) return undefined;
  const verified = new Set<number>();
  if (!verifyIntent(part => {
    if (part < 0 || !index.isEntity(part)) return undefined;
    verified.add(part);
    if (!changed.has(part)) return index.argTokens(part);
    const current = checked?.get(part) ?? readIndexedIfcEntity(
      decode.decode(bytes.subarray(offset(index.entityStart(part)), offset(index.end(part)))), index.entityLiteralQuotes(part));
    return current?.id === index.id(part) && current?.type === index.type(part) ? current.args : undefined;
  }) || checkedAs === 'task-time' && [...changed.keys()].some(part => !verified.has(part))) return undefined;
  const checkTarget = referenceTargetCheck(index, source.bytes, {
    id: i => checked?.get(i)?.id ?? index.id(i),
    type: i => checked?.get(i)?.type ?? index.type(i),
    globalId: i => checked?.has(i) ? indexedIfcSlotText(checked.get(i)?.args[0], index.entityLiteralQuotes(i)) : index.globalId(i),
    chunkOf: id => index.chunkOf(id),
    entityStart: i => offset(index.entityStart(i)),
    end: i => offset(index.end(i)),
    outStart: i => index.outStart(i),
    outEnd: i => index.outEnd(i),
    outTarget: k => index.outTarget(k),
    entityLiteralQuotes: i => index.entityLiteralQuotes(i),
  }, bytes, classification.classes);
  const changedRoots = [...changed.keys()].filter(part => part !== cached?.clockOwner);
  const retained = affectedForeignReferences(index, classification.classes, changedRoots);
  if (cached && changed.has(cached.clockOwner)) for (const piece of cached.clockReferences) retained.add(piece);
  for (const piece of retained) {
    if (checkTarget(piece, piece)) return undefined;
  }
  const chunkStarts = source.chunkStarts.slice();
  const unchangedBefore = Math.min(cached?.taskStructure?.first ?? 0, pieces[0]?.chunk ?? index.count);
  for (let i = unchangedBefore; i < index.count; i++) chunkStarts[i] = offset(index.start(i));
  chunkStarts[index.count] = bytes.length;
  const layout = cached?.taskStructure;
  if (layout?.independentPrefix && layout.lineOffset === undefined) {
    const start = index.entityStart(layout.first), end = index.end(layout.foreignAt - 1);
    if (pieces.every(piece => piece.start >= start && piece.end <= end)) {
      await restampCopiedPlanning(source.bytes, bytes, { start, end: offset(end), tail: chunkStarts[index.count - 1] });
    }
  }
  const sha256 = await precomputeSha256(bytes);
  const prepared: PreparedIfcWrite = {
    bytes, sha256, literalCalendarIds,
    source: { ...source, bytes, sha256, chunkStarts, opened: input, renameProof: { version: 1, sha256, checked: checkedAs } },
  };
  return { prepared, offset };
}
