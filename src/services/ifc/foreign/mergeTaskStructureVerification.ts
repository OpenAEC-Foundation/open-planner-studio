import { precomputeSha256 } from '@/services/xerSourceArchive';
import { writeIfcProjection } from '../ifcWriter';
import type { IfcSource, PreparedIfcWrite } from './ifcSource';
import { replaceRefsOutsideText } from './lossCheck';
import { applyTaskStructure, type TaskStructureEdit } from './mergeEditIntent';
import { sameNativeLine } from './mergeNativeRename';
import { renameSourceIndex, type RenameIndex } from './mergeTaskNameVerification';
import { mergeIdPlan, writerStepIds } from './mergeWriter';
import { stepIndexForPlacement, type StepPlacement } from './mergeStepLayout';
import { referenceTargetCheck } from './mergeValidation';
import { isKnownRootType, MAX_STEP_ID, StepIndex } from './stepScanner';

const decode = new TextDecoder('utf-8', { fatal: true });
const encode = new TextEncoder();
const lineId = (line: string) => line.slice(1, line.indexOf('='));

interface Piece {
  bytes: Uint8Array;
  copiedFrom?: number;
}

function pack(source: Uint8Array, pieces: readonly Piece[]): Uint8Array | undefined {
  const length = pieces.reduce((sum, piece) => sum + piece.bytes.length, 0);
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const piece of pieces) {
    bytes.set(piece.bytes, at);
    at += piece.bytes.length;
  }
  at = 0;
  for (const { bytes: piece, copiedFrom } of pieces) {
    if (copiedFrom !== undefined) {
      for (let i = 0; i < piece.length; i++) if (bytes[at + i] !== source[copiedFrom + i]) return undefined;
    }
    at += piece.length;
  }
  return bytes;
}

export async function writeVerifiedTaskStructure(source: IfcSource, cached: RenameIndex, edit: TaskStructureEdit,
  writtenAt = new Date()): Promise<{ prepared: PreparedIfcWrite; index: RenameIndex } | undefined> {
  const layout = cached.taskStructure, recovery = cached.recoveryPlan;
  if (!layout || !recovery || !cached.taskProperties || !source.opened || source.detached || source.sourceSlots?.size || source.unusedKeys?.length
    || source.renameProof?.sha256 !== source.sha256 || await precomputeSha256(source.bytes) !== source.sha256) return undefined;
  const input = applyTaskStructure(source.opened, edit);
  if (!input) return undefined;
  const original = new StepIndex({ ...cached.data, bytes: source.bytes });
  const idPlan = mergeIdPlan(original, { classes: source.classes, selection: cached.selection }, source.stepIds, input.project.calendarId, source.bytes).plan;
  if (idPlan.projectSourceId !== undefined || idPlan.appSourceId !== undefined) return undefined;
  const originalLines = decode.decode(source.bytes).split('\n');
  const writer = writeIfcProjection(input, writtenAt, { ...idPlan, reuseAuxiliary: layout.emitted,
    reuseTaskRows: { properties: cached.taskProperties, body: key => {
      const id = layout.emitted.get(key);
      if (typeof id !== 'number') return undefined;
      const part = original.chunkOf(String(id));
      const line = originalLines[part + layout.lineOffset];
      return part < layout.first || part >= layout.foreignAt || !line?.endsWith(';') ? undefined : line.slice(line.indexOf('=') + 1, -1);
    } },
  });
  if (writer.literalCalendarIds.length !== cached.literalCalendarIds.length
    || writer.literalCalendarIds.some((id, i) => id !== cached.literalCalendarIds[i])) return undefined;

  let high = writer.allocationHigh;
  for (const id of source.chunkIds) if (id > high) high = id;
  const newIds = new Map<number, number>();
  const ids = new Set<number>();
  for (const line of writer.lines) {
    const key = lineId(line), id = Number(key);
    const old = original.chunkOf(key);
    if (ids.has(id) || old >= layout.foreignAt) return undefined;
    ids.add(id);
    if (old < 0) newIds.set(id, ++high);
  }
  if (high >= MAX_STEP_ID) return undefined;
  const remap = (id: number) => newIds.get(id) ?? id;
  const pieces: Piece[] = [];
  const placements: StepPlacement[] = [];
  let copiedEnd = -1;
  let length = 0;
  const copy = (start: number, end: number) => {
    if (start === copiedEnd) {
      const piece = pieces[pieces.length - 1];
      piece.bytes = source.bytes.subarray(piece.copiedFrom, end);
    } else pieces.push({ bytes: source.bytes.subarray(start, end), copiedFrom: start });
    copiedEnd = end;
    length += end - start;
  };
  for (let i = 0; i < layout.first; i++) placements.push({ original: i, shift: 0 });
  copy(0, original.entityStart(layout.first));
  const changed: number[] = [];
  for (const line of writer.lines) {
    const key = lineId(line), part = original.chunkOf(key);
    if (part >= layout.first && sameNativeLine(original, part, layout.foreignAt, originalLines[part + layout.lineOffset], line)) {
      const end = original.end(part);
      if (source.bytes[end] !== 10) return undefined;
      const start = original.entityStart(part);
      placements.push({ original: part, shift: length - start });
      copy(start, end + 1);
    } else {
      const rewrite = newIds.size ? replaceRefsOutsideText(line, id => newIds.has(id) ? `#${newIds.get(id)}` : undefined) : line;
      const id = remap(Number(key));
      const bytes = encode.encode(rewrite + '\n');
      placements.push({ id, start: length - 1, entityStart: length, end: length + bytes.length - 1 });
      changed.push(id);
      pieces.push({ bytes });
      length += bytes.length;
      copiedEnd = -1;
    }
  }
  const tailShift = length - recovery.ownedEnd;
  for (let i = layout.foreignAt; i < original.count; i++) placements.push({ original: i, shift: tailShift });
  copy(recovery.ownedEnd, source.bytes.length);
  const bytes = pack(source.bytes, pieces);
  if (!bytes) return undefined;
  const index = stepIndexForPlacement(bytes, cached.data, placements, cached.data.kind[layout.first]);
  if (!index) return undefined;
  const foreignAt = layout.first + writer.lines.length;
  if (index.danglingRefCount || index.count - foreignAt !== original.count - layout.foreignAt) return undefined;
  const classes = new Uint8Array(index.count);
  const roots = new Set<string>();
  for (let i = layout.first; i < index.count; i++) {
    if (i < foreignAt) {
      if (Number(index.id(i)) !== remap(Number(lineId(writer.lines[i - layout.first])))) return undefined;
      classes[i] = 1;
    } else classes[i] = source.classes[layout.foreignAt + i - foreignAt];
    if (!isKnownRootType(index.type(i))) continue;
    const global = index.globalId(i);
    if (!global || roots.has(global)) return undefined;
    roots.add(global);
  }
  if (roots.has(recovery.markerGuid) || roots.has(recovery.relationGuid)) return undefined;
  for (const id of changed) {
    const part = index.chunkOf(String(id));
    if (classes[part] !== 1) return undefined;
    for (let r = index.outStart(part); r < index.outEnd(part); r++) {
      if (classes[index.outTarget(r)] !== 1) return undefined;
    }
  }
  const preservedForeign = referenceTargetCheck(original, source.bytes, index, bytes, source.classes);
  for (let i = layout.foreignAt; i < original.count; i++) {
    if (original.isEntity(i)) {
      const after = foreignAt + i - layout.foreignAt;
      if (original.id(i) !== index.id(after) || preservedForeign(i, after)) return undefined;
    }
  }
  const stepIds = writerStepIds(input, writer.idMap, remap);
  const inD = new Uint8Array(index.count);
  for (const { id } of input.tasks) {
    const part = index.chunkOf(String(stepIds[`task:${id}`]));
    if (part < 0 || classes[part] !== 1 || index.type(part) !== 'IFCTASK') return undefined;
    inD[part] = 1;
  }
  const workPlan = index.chunkOf(String(stepIds[`wp:${input.project.id}`]));
  const schedule = index.chunkOf(String(stepIds[`ws:${input.project.id}`]));
  if (workPlan < 0 || schedule < 0) return undefined;
  const preparedIndex = renameSourceIndex(index, classes, schedule);
  const recoveryPlan = { ...recovery, ownedEnd: index.entityStart(foreignAt), nextId: high + 1 };
  const sha256 = await precomputeSha256(bytes);
  const next: IfcSource = {
    ...source, bytes, sha256, classes, stepIds, opened: input, chunkIds: preparedIndex.data.idNum,
    chunkStarts: Uint32Array.from({ length: index.count + 1 }, (_, i) => i === index.count ? bytes.length : index.start(i)),
    renameProof: { version: 1, sha256, checked: 'task-structure' },
  };
  const emitted = newIds.size ? new Map(Array.from(writer.emitted, ([key, id]) =>
    [key, typeof id === 'number' ? remap(id) : id.map(remap)] as const)) : writer.emitted;
  const taskProperties = newIds.size ? new Map(Array.from(writer.taskProperties, ([key, properties]) => [key,
    new Map(Array.from(properties, ([group, records]) => [group, records.map(record => ({ ...record, id: remap(record.id) }))] as const))] as const))
    : writer.taskProperties;
  return {
    prepared: { bytes, sha256, source: next, literalCalendarIds: cached.literalCalendarIds, recoveryPlan },
    index: { ...preparedIndex, selection: { inD, workPlan, liveSchedules: [schedule] }, recoveryPlan, literalCalendarIds: cached.literalCalendarIds,
      taskSpans: writer.taskSpans, taskProperties, taskStructure: { ...layout, foreignAt, emitted } },
  };
}
