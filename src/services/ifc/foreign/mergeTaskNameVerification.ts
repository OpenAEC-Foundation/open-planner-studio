import { precomputeSha256 } from '@/services/xerSourceArchive';
import { ifcStr } from '../ifcPsets';
import { indexedIfcSlotText, readIndexedIfcEntity } from '../ifcReader';
import { IFC_TASK_SLOTS, TASK_SLOT, TASKTIME_SLOT } from '../ifcTaskSlots';
import { ifcDateTime, ifcObjectSeed, type WriteIFCInput } from '../ifcWriter';
import { WORK_CONTROL_ARITY, WORK_CONTROL_SLOT } from '../ifcWorkControlSlots';
import type { StepEntity } from '../stepFileGrammar';
import { hasOwnOrigin, type Classification } from './classify';
import type { IfcSource, PreparedIfcWrite, RecoveryPlanRanges } from './ifcSource';
import type { TaskRename } from './mergeEditIntent';
import { preservesTaskNameRanges, stepSlotRewrite, writeTaskNameRanges, type StepSlotRewrite } from './mergeTaskNameSlots';
import { referenceTargetCheck } from './mergeValidation';
import { isKnownRootType, StepIndex, stepIndexData, type StepIndexData } from './stepScanner';

const decode = new TextDecoder('utf-8', { fatal: true });

interface RenamedPiece extends StepSlotRewrite {
  readonly value?: string;
}

type RenameSelection = Pick<Classification['selection'], 'inD' | 'workPlan' | 'liveSchedules'>;
type RenameClassification = { readonly classes: Uint8Array; readonly selection: RenameSelection };

export interface RenameIndex {
  readonly data: StepIndexData;
  readonly selection: RenameSelection;
  readonly literalCalendarIds: readonly string[];
  readonly clockOwner: number;
  readonly clockReferences: ReadonlySet<number>;
  readonly recoveryPlan?: RecoveryPlanRanges;
}

export function renameSourceIndex(index: StepIndex, classes: Uint8Array, schedule: number) {
  const clockOwner = schedule >= 0 ? index.refAt(schedule, WORK_CONTROL_SLOT.ownerHistory) : -1;
  const clockReferences = new Set<number>();
  if (clockOwner >= 0) {
    for (const piece of affectedForeignReferences(index, classes, [clockOwner])) clockReferences.add(piece);
  }
  return { data: stepIndexData(index), clockOwner, clockReferences };
}

export function renameIndex(index: StepIndex, { classes, selection }: RenameClassification, literalCalendarIds: readonly string[]): RenameIndex {
  const { inD, workPlan, liveSchedules } = selection;
  return { ...renameSourceIndex(index, classes, liveSchedules.length === 1 ? liveSchedules[0] : -1),
    selection: { inD, workPlan, liveSchedules }, literalCalendarIds };
}

export function renamePieces(source: IfcSource, index: StepIndex, classification: RenameClassification, rename: TaskRename,
  writtenAt: Date): RenamedPiece[] | undefined {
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
  const name = (piece: number, position: number, before: string, value: string): RenamedPiece | undefined => {
    const rewrite = stepSlotRewrite(source.bytes, index, piece, position, ifcStr(before), ifcStr(value));
    return rewrite && { ...rewrite, value };
  };
  const taskName = name(chunk, TASK_SLOT.name, task.name, rename.name);
  const timeName = name(time, TASKTIME_SLOT.name, task.name + ' Time', rename.name + ' Time');
  if (!taskName || !timeName) return undefined;
  const pieces: RenamedPiece[] = [taskName, timeName];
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
  if (!own(owner, 'IFCOWNERHISTORY')) return undefined;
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
  return pieces.sort((a, b) => a.start - b.start);
}

function readRenamedPieces(index: StepIndex, bytes: Uint8Array, pieces: readonly RenamedPiece[],
  offset: (at: number) => number): Map<number, StepEntity> | undefined {
  const checked = new Map<number, StepEntity>();
  for (const { chunk, position, token, value } of pieces) {
    const literalQuotes = index.entityLiteralQuotes(chunk);
    const span = bytes.subarray(offset(index.entityStart(chunk)), offset(index.end(chunk)));
    const shown = readIndexedIfcEntity(decode.decode(span), literalQuotes);
    const original = index.argTokens(chunk);
    if (!shown || shown.id !== index.id(chunk) || shown.type !== index.type(chunk) || !original
      || shown.args.length !== original.length || shown.args.some((arg, k) => arg !== (k === position ? token : original[k]))
      || (value !== undefined && indexedIfcSlotText(shown.args[position], literalQuotes) !== value)) return undefined;
    checked.set(chunk, shown);
  }
  return checked;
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
  writtenAt: Date): readonly RenamedPiece[] | undefined {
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
  const required: RenamedPiece[] = [];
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
  if (!pieces) return undefined;
  const tasks = source.opened.tasks.map(task => task.id === rename.id ? { ...task, name: rename.name } : task);
  const input = { ...source.opened, tasks };
  const bytes = writeTaskNameRanges(source.bytes, pieces);
  const checked = await checkedRename(source, index, classification, bytes, input, cached.literalCalendarIds, rename, writtenAt, cached);
  if (!checked) return undefined;
  const recoveryPlan = cached.recoveryPlan && { ...cached.recoveryPlan, ownedEnd: checked.offset(cached.recoveryPlan.ownedEnd) };
  return {
    prepared: recoveryPlan ? { ...checked.prepared, recoveryPlan } : checked.prepared,
    index: { ...cached, data: stepIndexData(index, checked.offset), recoveryPlan },
  };
}

export async function checkedRename(source: IfcSource, index: StepIndex, classification: RenameClassification, bytes: Uint8Array,
  input: WriteIFCInput, literalCalendarIds: readonly string[], rename: TaskRename, writtenAt: Date, cached?: RenameIndex):
  Promise<{ prepared: PreparedIfcWrite; offset: (position: number) => number } | undefined> {
  const pieces = requiredRenameSlots(source, index, classification, rename, writtenAt);
  if (source.renameProof?.version !== 1 || source.renameProof.sha256 !== source.sha256 || source.detached
    || !pieces || !preservesTaskNameRanges(source.bytes, bytes, pieces) || await precomputeSha256(source.bytes) !== source.sha256) return undefined;
  const offset = (at: number): number => {
    let translated = at;
    for (const piece of pieces) {
      if (piece.end > at) break;
      translated += piece.bytes.length - (piece.end - piece.start);
    }
    return translated;
  };
  const checked = readRenamedPieces(index, bytes, pieces, offset);
  if (!checked) return undefined;
  const checkTarget = referenceTargetCheck(index, source.bytes, {
    id: i => checked.get(i)?.id ?? index.id(i),
    type: i => checked.get(i)?.type ?? index.type(i),
    globalId: i => checked.has(i) ? indexedIfcSlotText(checked.get(i)?.args[0], index.entityLiteralQuotes(i)) : index.globalId(i),
    chunkOf: id => index.chunkOf(id),
    entityStart: i => offset(index.entityStart(i)),
    end: i => offset(index.end(i)),
    outStart: i => index.outStart(i),
    outEnd: i => index.outEnd(i),
    outTarget: k => index.outTarget(k),
    entityLiteralQuotes: i => index.entityLiteralQuotes(i),
  }, bytes, classification.classes);
  const changedRoots = [...checked.keys()].filter(part => part !== cached?.clockOwner);
  const retained = affectedForeignReferences(index, classification.classes, changedRoots);
  if (cached && checked.has(cached.clockOwner)) for (const piece of cached.clockReferences) retained.add(piece);
  for (const piece of retained) {
    if (checkTarget(piece, piece)) return undefined;
  }
  const chunkStarts = Uint32Array.from({ length: index.count + 1 }, (_, i) =>
    i === index.count ? bytes.length : offset(index.start(i)));
  const sha256 = await precomputeSha256(bytes);
  const prepared: PreparedIfcWrite = {
    bytes, sha256, literalCalendarIds,
    source: { ...source, bytes, sha256, chunkStarts, opened: input, renameProof: { version: 1, sha256, checked: 'rename' } },
  };
  return { prepared, offset };
}
