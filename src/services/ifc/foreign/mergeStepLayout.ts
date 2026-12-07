import { equalByteSpan } from '@/utils/equalByteSpan';
import { readIndexedIfcEntity } from '../ifcReader';
import { forEachStepReference } from './lossCheck';
import { MAX_STEP_ID, scanStepTail, StepIndex, StepScanError, stepIndexData, type createWrittenStepRows, type StepIndexData } from './stepScanner';
import type { IfcAppendBytes } from './ifcAppendBytes';

export interface StepPlacements {
  readonly original: Int32Array;
  readonly shifts: Int32Array;
  readonly written: ReadonlyMap<number, { readonly id: number; readonly start: number; readonly end: number }>;
  readonly independentPrefix?: number;
  readonly appendedAt?: number;
}

const decode = new TextDecoder('utf-8', { fatal: true });
const encode = new TextEncoder();

const appendedPlacements = new WeakMap<StepIndex, { source: StepIndex; sourceBytes: Uint8Array; bytes: Uint8Array }>();
const appendedSuffixPlacements = new WeakMap<StepIndex, StepIndex>();

export function hasSuffixPlacement(index: StepIndex, source: StepIndex): boolean {
  return appendedSuffixPlacements.get(index) === source;
}

export function hasAppendPlacement(index: StepIndex, source: StepIndex, sourceBytes: Uint8Array, bytes: Uint8Array): boolean {
  const placed = appendedPlacements.get(index);
  if (placed?.source !== source || placed.sourceBytes !== sourceBytes || placed.bytes !== bytes) return false;
  const prefixEnd = source.start(source.count - 1), suffixLength = sourceBytes.length - prefixEnd;
  return equalByteSpan(sourceBytes, 0, bytes, 0, prefixEnd)
    && equalByteSpan(sourceBytes, prefixEnd, bytes, bytes.length - suffixLength, suffixLength);
}

export function packWrittenStepTail(lines: readonly string[], lineEnding: string, length: number, footer: Uint8Array): Uint8Array | undefined {
  const bytes = new Uint8Array(length + footer.length);
  const text = lineEnding + lines.join(lineEnding);
  const { read, written } = encode.encodeInto(text, bytes.subarray(0, length));
  if (read !== text.length || written !== length) return undefined;
  bytes.set(footer, length);
  return bytes;
}

export function checkWrittenStepTail(bytes: Uint8Array, source: StepIndex, sourceBytes: Uint8Array,
  rows: ReturnType<typeof createWrittenStepRows>, opening: NonNullable<IfcAppendBytes['checksum']>['checkpoint']):
  { index: StepIndex; checksum: NonNullable<IfcAppendBytes['checksum']> } | undefined {
  const last = source.count - 1, start = source.start(last), { lineEnding } = source, lines = rows.text;
  if (!rows.accepted || !lines.length || !source.indexesBytes(sourceBytes) || source.literalQuotes
    || source.danglingRefCount || stepIndexData(source).shiftApostrophes || !source.isEntity(last - 1) || source.isEntity(last)
    || bytes.length !== rows.length + sourceBytes.length - start
    || !equalByteSpan(sourceBytes, start, bytes, rows.length, sourceBytes.length - start)) return undefined;
  let at = 0, checkpoint = opening;
  try {
    for (let i = 0; i < lines.length; i += 512) {
      const expected = lineEnding + lines.slice(i, i + 512).join(lineEnding);
      const block = bytes.subarray(at, at + expected.length);
      if (decode.decode(block) !== expected) return undefined;
      checkpoint = checkpoint.extend(block);
      at += block.length;
    }
  } catch (error) {
    if (error instanceof TypeError) return undefined;
    throw error;
  }
  if (at !== rows.length) return undefined;
  const index = rows.finish(bytes);
  if (!index) return undefined;
  appendedSuffixPlacements.set(index, source);
  return { index, checksum: { at, checkpoint } };
}

export function appendedStepIndex(bytes: Uint8Array, source: StepIndex, sourceBytes: Uint8Array,
  rows: readonly { readonly id: number }[]): StepIndex | undefined {
  const placed = placeAppendedRows(bytes, source, sourceBytes, rows);
  if (placed) appendedPlacements.set(placed, { source, sourceBytes, bytes });
  return placed;
}

function validEmittedUtf8(bytes: Uint8Array, length: number): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, length);
  const words = length - length % 4;
  let at = 0;
  while (at < words && (view.getUint32(at) & 0x80808080) === 0) at += 4;
  while (at < length && bytes[at] < 128) at++;
  if (at === length) return true;
  try { decode.decode(bytes.subarray(0, length)); return true; }
  catch { return false; }
}

export function appendedSuffixIndex(suffix: Uint8Array, source: StepIndex, sourceBytes: Uint8Array,
  rows: readonly { readonly id: number }[]): StepIndex | undefined {
  const prefixParts = source.count - 1;
  if (!source.indexesBytes(sourceBytes) || source.literalQuotes || source.danglingRefCount || stepIndexData(source).shiftApostrophes
    || !rows.length || !source.isEntity(prefixParts - 1) || source.isEntity(prefixParts)) return undefined;
  const first = source.start(prefixParts);
  const footerLength = sourceBytes.length - first;
  const emittedLength = suffix.length - footerLength;
  if (emittedLength < 0 || !equalByteSpan(sourceBytes, first, suffix, emittedLength, footerLength)
    || !validEmittedUtf8(suffix, emittedLength)) return undefined;
  let placed: StepIndex;
  try { placed = scanStepTail(suffix, source, first); }
  catch (error) {
    if (error instanceof StepScanError) return undefined;
    throw error;
  }
  const tail = placed.count - 1;
  if (placed.danglingRefCount || tail !== prefixParts + rows.length || placed.start(tail) !== first + emittedLength) return undefined;
  const separator = new TextEncoder().encode(source.lineEnding);
  for (let i = 0; i < rows.length; i++) {
    const part = prefixParts + i, at = placed.start(part);
    if (!placed.isEntity(part) || placed.chunkOf(rows[i].id) !== part || placed.entityStart(part) !== at + separator.length
      || !equalByteSpan(suffix, at - first, separator, 0, separator.length)) return undefined;
  }
  appendedSuffixPlacements.set(placed, source);
  return placed;
}

function placeAppendedRows(bytes: Uint8Array, source: StepIndex, sourceBytes: Uint8Array,
  rows: readonly { readonly id: number }[]): StepIndex | undefined {
  const tail = source.count - 1;
  const growth = bytes.length - sourceBytes.length;
  if (!rows.length || growth <= 0 || !source.isEntity(tail - 1) || source.isEntity(tail) || source.danglingRefCount) return undefined;
  if (source.end(tail) !== sourceBytes.length) return undefined;
  const prefixEnd = source.start(tail), startOfTail = prefixEnd + growth;
  const data = stepIndexData(source);
  const last = tail + rows.length;
  const original = new Int32Array(last + 1).fill(-1), shifts = new Int32Array(last + 1);
  const written = new Map<number, { id: number; start: number; end: number }>();
  const separator = new TextEncoder().encode(source.lineEnding);
  let start = prefixEnd, high = 0;
  for (let part = 0; part < tail; part++) {
    original[part] = part;
    high = Math.max(high, data.idNum[part]);
  }
  for (let i = 0; i < rows.length; i++) {
    if (separator.some((byte, position) => bytes[start + position] !== byte)) return undefined;
    const lineFeed = i === rows.length - 1 ? -1 : bytes.indexOf(10, start + separator.length);
    const end = i === rows.length - 1 ? startOfTail : lineFeed + 1 - separator.length;
    if (end <= start + separator.length || end > startOfTail) return undefined;
    const { id } = rows[i];
    written.set(tail + i, { id, start, end });
    high = Math.max(high, id);
    start = end;
  }
  original[last] = tail;
  shifts[last] = growth;
  return stepIndexForPlacement(bytes, data, { original, shifts, written, independentPrefix: tail, appendedAt: tail },
    data.kind[tail - 1], false, high)?.index;
}

function sameReferenceTargets(source: StepIndexData, previous: number, targets: readonly number[], args: readonly number[], from: number): boolean {
  const start = source.outOff[previous];
  if (source.outOff[previous + 1] - start !== targets.length - from) return false;
  const changed = new Map<number, Map<number, number>>();
  for (let k = from; k < targets.length; k++) {
    const original = start + k - from;
    const argument = args[k], previousId = source.idNum[source.outTarget[original]], id = targets[k];
    if (source.outArg[original] !== argument) return false;
    if (previousId === id) continue;
    const counts = changed.get(argument) ?? new Map<number, number>();
    counts.set(previousId, (counts.get(previousId) ?? 0) - 1);
    counts.set(id, (counts.get(id) ?? 0) + 1);
    changed.set(argument, counts);
  }
  for (const counts of changed.values()) for (const delta of counts.values()) if (delta !== 0) return false;
  return true;
}

export function stepIndexForPlacement(bytes: Uint8Array, source: StepIndexData, placements: StepPlacements,
  entityKind: number, sameIds: boolean, maxId?: number): { index: StepIndex; oldToNew: Int32Array } | undefined {
  if (source.shiftApostrophes) return undefined;
  const length = bytes.length;
  const { original, shifts, written } = placements;
  const count = original.length;
  const kind = new Uint8Array(count);
  const start = new Int32Array(count), end = new Int32Array(count), entStart = new Int32Array(count);
  const typeCode = new Int32Array(count), idNum = new Int32Array(count);
  const names = [...source.typeNames], typeIds = new Map(names.map((name, i) => [name, i]));
  const capacity = maxId === undefined ? 0 : maxId + 1;
  const denseLength = sameIds ? source.byNum instanceof Int32Array ? source.byNum.length : 0 : capacity;
  const dense = denseLength > 0 && denseLength <= count * 8 + 1024 ? new Int32Array(denseLength).fill(-1) : undefined;
  const sparse = dense ? undefined : new Map<number, number>();
  const oldToNew = new Int32Array(source.kind.length).fill(-1);
  const oldByNum = source.byNum;
  const originalForId = (id: number) => oldByNum instanceof Int32Array ? (oldByNum[id] ?? -1) : (oldByNum.get(id) ?? -1);
  const outOff = new Int32Array(count + 1);
  const emittedTargets: number[] = [], emittedArgs: number[] = [];
  const appended = placements.appendedAt === undefined ? undefined : { from: placements.appendedAt, tokens: [] as string[][] };
  const prefix = dense && oldByNum instanceof Int32Array && dense.length >= oldByNum.length ? placements.independentPrefix ?? 0 : 0;
  const prefixReferences = source.outOff[prefix];
  if (prefix && dense && oldByNum instanceof Int32Array) {
    if (prefix >= count || prefix >= source.kind.length || source.end[prefix - 1] > bytes.length) return undefined;
    for (let i = 0; i < prefix; i++) {
      if (original[i] !== i || shifts[i] !== 0) return undefined;
      oldToNew[i] = i;
    }
    kind.set(source.kind.subarray(0, prefix));
    start.set(source.start.subarray(0, prefix));
    end.set(source.end.subarray(0, prefix));
    entStart.set(source.entStart.subarray(0, prefix));
    typeCode.set(source.typeCode.subarray(0, prefix));
    idNum.set(source.idNum.subarray(0, prefix));
    outOff.set(source.outOff.subarray(0, prefix));
    dense.set(oldByNum);
    for (let i = prefix; i < source.idNum.length; i++) if (source.idNum[i] >= 0) dense[source.idNum[i]] = -1;
  }
  let total = prefixReferences;
  for (let i = prefix; i < count; i++) {
    const sourceChunk = original[i];
    outOff[i] = total;
    if (sourceChunk >= 0) {
      const shift = shifts[i];
      if (oldToNew[sourceChunk] !== -1) return undefined;
      oldToNew[sourceChunk] = i;
      kind[i] = source.kind[sourceChunk];
      start[i] = source.start[sourceChunk] + shift;
      end[i] = source.end[sourceChunk] + shift;
      entStart[i] = source.entStart[sourceChunk] < 0 ? -1 : source.entStart[sourceChunk] + shift;
      typeCode[i] = source.typeCode[sourceChunk];
      idNum[i] = source.idNum[sourceChunk];
      total += source.outOff[sourceChunk + 1] - source.outOff[sourceChunk];
    } else {
      const piece = written.get(i);
      if (!piece) return undefined;
      const entityStart = piece.start + source.lineEnding.length;
      const entity = readIndexedIfcEntity(decode.decode(bytes.subarray(entityStart, piece.end)));
      if (!entity || entity.id !== String(piece.id)) return undefined;
      const previous = originalForId(piece.id);
      if (sameIds && previous < 0 || previous >= 0 && oldToNew[previous] !== -1) return undefined;
      if (previous >= 0) oldToNew[previous] = i;
      let code = typeIds.get(entity.type);
      if (code === undefined) {
        code = names.length;
        names.push(entity.type);
        typeIds.set(entity.type, code);
      }
      kind[i] = entityKind;
      start[i] = piece.start;
      entStart[i] = entityStart;
      end[i] = piece.end;
      typeCode[i] = code;
      idNum[i] = piece.id;
      const emittedFrom = emittedTargets.length;
      entity.args.forEach((value, argument) => {
        if (!value.includes('#')) return;
        forEachStepReference(value, id => {
          emittedTargets.push(id);
          emittedArgs.push(argument);
        });
      });
      if (appended && i >= appended.from) appended.tokens[i - appended.from] = entity.args;
      if (sameIds && (code !== source.typeCode[previous] || !sameReferenceTargets(source, previous, emittedTargets, emittedArgs, emittedFrom))) return undefined;
      total += emittedTargets.length - emittedFrom;
    }
    const id = idNum[i];
    if (id >= 0) {
      if (id > MAX_STEP_ID) return undefined;
      if (dense) {
        if (id >= dense.length || dense[id] !== -1) return undefined;
        dense[id] = i;
      } else {
        if (sparse!.has(id)) return undefined;
        sparse!.set(id, i);
      }
    }
    if (i > 0 && start[i] !== end[i - 1] || end[i] <= start[i] || end[i] > length) return undefined;
  }
  if (start[0] !== 0 || end[count - 1] !== length || sameIds && count !== source.kind.length) return undefined;
  outOff[count] = total;
  const outTarget = new Int32Array(total), outArg = new Int32Array(total);
  const inOff = new Int32Array(count + 1);
  const inheritedInEnd = new Int32Array(prefixReferences ? prefix : 0);
  if (prefixReferences) {
    outTarget.set(source.outTarget.subarray(0, prefixReferences));
    outArg.set(source.outArg.subarray(0, prefixReferences));
    let inheritedCount = 0;
    for (let target = 0; target < prefix; target++) {
      const start = source.inOff[target];
      let end = source.inOff[target + 1];
      while (end > start && source.inSource[end - 1] >= prefix) end--;
      inheritedInEnd[target] = end;
      inOff[target + 1] = end - start;
      inheritedCount += end - start;
    }
    if (inheritedCount !== prefixReferences) return undefined;
  }
  let emittedAt = 0;
  for (let i = prefix; i < count; i++) {
    const sourceChunk = original[i];
    let at = outOff[i];
    if (sourceChunk >= 0) {
      for (let k = source.outOff[sourceChunk]; k < source.outOff[sourceChunk + 1]; k++) {
        const target = oldToNew[source.outTarget[k]];
        if (target === undefined || target < 0) return undefined;
        outTarget[at] = target;
        outArg[at++] = source.outArg[k];
        inOff[target + 1]++;
      }
    } else {
      while (at < outOff[i + 1]) {
        const id = emittedTargets[emittedAt];
        const target = dense ? dense[id] : sparse!.get(id);
        if (target === undefined || target < 0) return undefined;
        outTarget[at] = target;
        outArg[at++] = emittedArgs[emittedAt++];
        inOff[target + 1]++;
      }
    }
  }
  for (let k = 0; k < count; k++) inOff[k + 1] += inOff[k];
  const fill = inOff.slice(0, count);
  const inSource = new Int32Array(inOff[count]), inArg = new Int32Array(inOff[count]);
  let inheritedStart = 0, inheritedAt = 0, inheritedLength = 0;
  const copyInherited = () => {
    if (!inheritedLength) return;
    const end = inheritedStart + inheritedLength;
    inSource.set(source.inSource.subarray(inheritedStart, end), inheritedAt);
    inArg.set(source.inArg.subarray(inheritedStart, end), inheritedAt);
  };
  for (let target = 0; target < inheritedInEnd.length; target++) {
    const start = source.inOff[target], length = inheritedInEnd[target] - start;
    if (!length) continue;
    const at = inOff[target];
    if (start !== inheritedStart + inheritedLength || at !== inheritedAt + inheritedLength) {
      copyInherited();
      inheritedStart = start;
      inheritedAt = at;
      inheritedLength = 0;
    }
    inheritedLength += length;
    fill[target] += length;
  }
  copyInherited();
  for (let k = prefix; k < count; k++) {
    for (let r = outOff[k]; r < outOff[k + 1]; r++) {
      const at = fill[outTarget[r]]++;
      inSource[at] = k;
      inArg[at] = outArg[r];
    }
  }
  return { index: new StepIndex({ bytes, kind, start, end, entStart, typeCode, typeNames: names, idNum, byNum: dense ?? sparse!,
    outOff, outTarget, outArg, inOff, inSource, inArg, lineEnding: source.lineEnding, danglingRefCount: 0,
    literalQuotes: source.literalQuotes }, appended), oldToNew };
}
