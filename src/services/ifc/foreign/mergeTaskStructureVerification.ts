import { precomputeSha256 } from '@/services/xerSourceArchive';
import { writeIfcProjection, type IfcTaskProperties, type WriteIFCInput } from '../ifcWriter';
import type { IfcSource, PreparedIfcWrite } from './ifcSource';
import { replaceRefsOutsideText } from './lossCheck';
import { applyTaskStructure, type TaskStructureEdit } from './mergeEditIntent';
import { sameNativeLine } from './mergeNativeRename';
import { reorderNativeTaskRows } from './mergeTaskReorder';
import { renameSourceIndex, type RenameIndex } from './mergeTaskNameVerification';
import { matchesPlacedPlanning, mergeIdPlan, writerStepIds } from './mergeWriter';
import { stepIndexForPlacement, type StepPlacement } from './mergeStepLayout';
import { referenceTargetCheck } from './mergeValidation';
import { isKnownRootType, MAX_STEP_ID, StepIndex, stepIndexData } from './stepScanner';

const decode = new TextDecoder('utf-8', { fatal: true });
const encode = new TextEncoder();
const lineId = (line: string) => line.slice(1, line.indexOf('='));

type Piece = Uint8Array | { start: number; end: number };

function pack(source: Uint8Array, pieces: readonly Piece[], length: number): Uint8Array | undefined {
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const piece of pieces) {
    const part = piece instanceof Uint8Array ? piece : source.subarray(piece.start, piece.end);
    bytes.set(part, at);
    at += part.length;
  }
  const saved = new DataView(bytes.buffer);
  const original = new DataView(source.buffer, source.byteOffset, source.byteLength);
  at = 0;
  for (const piece of pieces) {
    if (piece instanceof Uint8Array) {
      at += piece.length;
      continue;
    }
    let i = piece.start;
    for (; i + 4 <= piece.end; i += 4, at += 4) {
      if (saved.getUint32(at) !== original.getUint32(i)) return undefined;
    }
    for (; i < piece.end; i++, at++) if (bytes[at] !== source[i]) return undefined;
  }
  return at === length ? bytes : undefined;
}

type OwnedRow = number | { readonly line: string; readonly id: number };

function projectTaskStructure(source: IfcSource, cached: RenameIndex, layout: NonNullable<RenameIndex['taskStructure']>,
  original: StepIndex, input: WriteIFCInput, properties: ReadonlyMap<string, IfcTaskProperties>, writtenAt: Date) {
  const idPlan = mergeIdPlan(original, { classes: source.classes, selection: cached.selection }, source.stepIds, input.project.calendarId, source.bytes).plan;
  if (idPlan.projectSourceId !== undefined || idPlan.appSourceId !== undefined) return undefined;
  const originalLines = decode.decode(source.bytes).split('\n');
  const writer = writeIfcProjection(input, writtenAt, { ...idPlan, reuseAuxiliary: layout.emitted,
    reuseTaskRows: { properties, body: key => {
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
  const rows: OwnedRow[] = writer.lines.map(line => {
    const key = lineId(line), part = original.chunkOf(key);
    if (part >= layout.first && sameNativeLine(original, part, layout.foreignAt, originalLines[part + layout.lineOffset], line)) return part;
    const rewrite = newIds.size ? replaceRefsOutsideText(line, id => newIds.has(id) ? `#${newIds.get(id)}` : undefined) : line;
    return { line: rewrite, id: remap(Number(key)) };
  });
  const stepIds = writerStepIds(input, writer.idMap, remap);
  const emitted = newIds.size ? new Map(Array.from(writer.emitted, ([key, id]) =>
    [key, typeof id === 'number' ? remap(id) : id.map(remap)] as const)) : writer.emitted;
  const taskProperties = newIds.size ? new Map(Array.from(writer.taskProperties, ([key, properties]) => [key,
    new Map(Array.from(properties, ([group, records]) => [group, records.map(record => ({ ...record, id: remap(record.id) }))] as const))] as const))
    : writer.taskProperties;
  return { rows, high, stepIds, emitted, taskProperties, taskSpans: writer.taskSpans };
}

export async function writeVerifiedTaskStructure(source: IfcSource, cached: RenameIndex, edit: TaskStructureEdit,
  writtenAt = new Date()): Promise<{ prepared: PreparedIfcWrite; index: RenameIndex } | undefined> {
  const layout = cached.taskStructure, recovery = cached.recoveryPlan;
  if (!layout || !recovery || !cached.taskProperties || !source.opened || source.detached || source.sourceSlots?.size || source.unusedKeys?.length
    || source.renameProof?.version !== 1 || source.renameProof.sha256 !== source.sha256 || await precomputeSha256(source.bytes) !== source.sha256) return undefined;
  const before = source.opened;
  const input = applyTaskStructure(before, edit);
  if (!input) return undefined;
  const original = new StepIndex({ ...cached.data, bytes: source.bytes });
  const reorder = reorderNativeTaskRows(source, original, cached, layout, before, input, edit, writtenAt);
  const projection = reorder
    ? {
      rows: Array.from({ length: layout.foreignAt - layout.first }, (_, i): OwnedRow => {
        const part = layout.first + i;
        const old = reorder.moved.get(part) ?? part;
        const line = reorder.rewritten.get(old);
        return line === undefined ? old : { line, id: cached.data.idNum[old] };
      }),
      high: recovery.nextId - 1, stepIds: source.stepIds, emitted: layout.emitted,
      taskProperties: cached.taskProperties, taskSpans: reorder.taskSpans,
    }
    : projectTaskStructure(source, cached, layout, original, input, cached.taskProperties, writtenAt);
  if (!projection) return undefined;
  const { rows, high, stepIds, emitted, taskProperties, taskSpans } = projection;

  const pieces: Piece[] = [];
  const placements: StepPlacement[] = [];
  let lastCopy: { start: number; end: number } | undefined;
  let length = 0;
  const copy = (start: number, end: number) => {
    if (lastCopy?.end === start) lastCopy.end = end;
    else {
      lastCopy = { start, end };
      pieces.push(lastCopy);
    }
    length += end - start;
  };
  for (let i = 0; i < layout.first; i++) placements.push({ original: i, shift: 0 });
  copy(0, original.entityStart(layout.first));
  const changed: number[] = [];
  for (const row of rows) {
    if (typeof row === 'number') {
      const end = original.end(row);
      if (source.bytes[end] !== 10) return undefined;
      const start = original.entityStart(row);
      placements.push({ original: row, shift: length - start });
      copy(start, end + 1);
    } else {
      const { id, line } = row;
      const bytes = encode.encode(line + '\n');
      placements.push({ id, start: length - 1, entityStart: length, end: length + bytes.length - 1 });
      changed.push(id);
      pieces.push(bytes);
      length += bytes.length;
      lastCopy = undefined;
    }
  }
  const tailShift = length - recovery.ownedEnd;
  for (let i = layout.foreignAt; i < original.count; i++) placements.push({ original: i, shift: tailShift });
  copy(recovery.ownedEnd, source.bytes.length);
  const bytes = pack(source.bytes, pieces, length);
  if (!bytes) return undefined;
  const placed = stepIndexForPlacement(bytes, cached.data, placements, cached.data.kind[layout.first], !!reorder);
  if (!placed) return undefined;
  const { index, oldToNew } = placed;
  const foreignAt = layout.first + rows.length;
  if (index.count - foreignAt !== original.count - layout.foreignAt) return undefined;
  const classes = new Uint8Array(index.count);
  classes.fill(1, layout.first, foreignAt);
  classes.set(source.classes.subarray(layout.foreignAt), foreignAt);
  if (!reorder) {
    const roots = new Set<string>();
    for (let i = layout.first; i < index.count; i++) {
      if (!isKnownRootType(index.type(i))) continue;
      const global = index.globalId(i);
      if (!global || roots.has(global)) return undefined;
      roots.add(global);
    }
    if (roots.has(recovery.markerGuid) || roots.has(recovery.relationGuid)) return undefined;
  }
  for (const id of changed) {
    const part = index.chunkOf(String(id));
    if (classes[part] !== 1) return undefined;
    if (reorder) {
      const old = original.chunkOf(String(id));
      if (index.type(part) !== original.type(old)
        || isKnownRootType(index.type(part)) && index.globalId(part) !== original.globalId(old)) return undefined;
    }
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
  const inD = new Uint8Array(index.count);
  if (reorder) {
    for (let i = 0; i < oldToNew.length; i++) if (cached.selection.inD[i]) inD[oldToNew[i]] = 1;
  } else {
    for (const { id } of input.tasks) {
      const part = index.chunkOf(String(stepIds[`task:${id}`]));
      if (part < 0 || classes[part] !== 1 || index.type(part) !== 'IFCTASK') return undefined;
      inD[part] = 1;
    }
  }
  const workPlan = index.chunkOf(String(stepIds[`wp:${input.project.id}`]));
  const schedule = index.chunkOf(String(stepIds[`ws:${input.project.id}`]));
  if (workPlan < 0 || schedule < 0) return undefined;
  if (!await matchesPlacedPlanning(index, bytes, before, input, cached.literalCalendarIds, stepIds)) return undefined;
  const preparedIndex = reorder
    ? { data: stepIndexData(index), clockOwner: oldToNew[cached.clockOwner],
      clockReferences: new Set(Array.from(cached.clockReferences, original => oldToNew[original])) }
    : renameSourceIndex(index, classes, schedule);
  const recoveryPlan = { ...recovery, ownedEnd: index.entityStart(foreignAt), nextId: high + 1 };
  const chunkStarts = new Uint32Array(index.count + 1);
  chunkStarts.set(preparedIndex.data.start);
  chunkStarts[index.count] = bytes.length;
  const sha256 = await precomputeSha256(bytes);
  const next: IfcSource = {
    ...source, bytes, sha256, classes, stepIds, opened: input, chunkIds: preparedIndex.data.idNum,
    chunkStarts,
    renameProof: { version: 1, sha256, checked: 'task-structure' },
  };
  return {
    prepared: { bytes, sha256, source: next, literalCalendarIds: cached.literalCalendarIds, recoveryPlan },
    index: { ...preparedIndex, selection: { inD, workPlan, liveSchedules: [schedule] }, recoveryPlan, literalCalendarIds: cached.literalCalendarIds,
      taskSpans, taskProperties, taskStructure: { ...layout, foreignAt, emitted } },
  };
}
