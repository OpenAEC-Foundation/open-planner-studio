import { isStepDigit, isStepSpaceChar } from '../stepCharClasses';
import { MAX_STEP_ID, skipQuotedOrComment, type StepIndex } from './stepScanner';

type Span = readonly [from: number, to: number];
const QUOTE = 39, HASH = 35, OPEN = 40, CLOSE = 41, COMMA = 44, SLASH = 47, STAR = 42;
const byteText = new TextDecoder('latin1');

export function* commentSpans(bytes: Uint8Array, from: number, to: number, literalQuotes: boolean): Iterable<Span> {
  for (let at = from; at < to;) {
    const next = skipQuotedOrComment(bytes, at, literalQuotes);
    if (next > at && bytes[at] === SLASH && bytes[at + 1] === STAR) yield [at, next];
    at = next > at ? next : at + 1;
  }
}

export function standaloneComments(bytes: Uint8Array, from: number, to: number, literalQuotes: boolean): Uint8Array {
  const parts: Uint8Array[] = [];
  let previous = from;
  for (const [start, end] of commentSpans(bytes, from, to, literalQuotes)) {
    let before = start;
    while (before > previous && isStepSpaceChar(bytes[before - 1])) before--;
    parts.push(bytes.subarray(before, end));
    previous = end;
  }
  const result = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) {
    result.set(part, at);
    at += part.length;
  }
  return result;
}

export function nominalTextSpan(bytes: Uint8Array, index: StepIndex, chunk: number): Span | undefined {
  const end = index.end(chunk);
  const literalQuotes = index.entityLiteralQuotes(chunk);
  let depth = 0, argument = 0;
  for (let at = index.entityStart(chunk); at < end;) {
    const byte = bytes[at];
    const next = skipQuotedOrComment(bytes, at, literalQuotes);
    if (next > at) {
      if (byte === QUOTE && depth === 2 && argument === 2) return [at, next];
      at = next;
      continue;
    }
    if (byte === OPEN) depth++;
    else if (byte === CLOSE) depth--;
    else if (byte === COMMA && depth === 1 && ++argument > 2) return undefined;
    at++;
  }
  return undefined;
}

export function memberListEnd(bytes: Uint8Array, index: StepIndex, chunk: number): number {
  const end = index.end(chunk);
  const literalQuotes = index.entityLiteralQuotes(chunk);
  let depth = 0, argument = 0;
  for (let at = index.entityStart(chunk); at < end;) {
    const byte = bytes[at];
    const next = skipQuotedOrComment(bytes, at, literalQuotes);
    if (next > at) { at = next; continue; }
    if (byte === OPEN) depth++;
    else if (byte === CLOSE) {
      if (depth === 2 && argument === 4) return at;
      depth--;
    } else if (byte === COMMA && depth === 1) argument++;
    at++;
  }
  throw new Error('Basislijnherstel: eigenschapslijst van OPS_Baselines ontbreekt.');
}

export function freeRepairId(bytes: Uint8Array, index: StepIndex, count: number): number {
  const used = new Set<number>();
  let max = 0;
  for (let chunk = 0; chunk < index.count; chunk++) {
    if (!index.isEntity(chunk)) continue;
    const end = index.end(chunk), literalQuotes = index.entityLiteralQuotes(chunk);
    for (let at = index.entityStart(chunk); at < end;) {
      const next = skipQuotedOrComment(bytes, at, literalQuotes);
      if (next > at) { at = next; continue; }
      if (bytes[at++] !== HASH || !isStepDigit(bytes[at])) continue;
      let id = 0;
      while (at < end && isStepDigit(bytes[at])) id = id * 10 + bytes[at++] - 48;
      if (id > MAX_STEP_ID) continue;
      used.add(id);
      if (id > max) max = id;
    }
  }
  if (max + count <= MAX_STEP_ID) return max + 1;
  let first = 1;
  for (const id of [...used].sort((a, b) => a - b)) {
    if (id - first >= count) return first;
    if (id >= first) first = id + 1;
  }
  if (first + count - 1 <= MAX_STEP_ID) return first;
  throw new Error('Geen vrije STEP-nummers voor taakidentiteitsherstel');
}

type CommentCounts = ReadonlyMap<string, number>;

export interface RepairComments {
  preservedIn(bytes: Uint8Array, index: StepIndex): boolean;
  acceptsPrefix(bytes: Uint8Array, from: number, to: number): boolean;
  outsidePrefix(bytes: Uint8Array, from: number, to: number): Iterable<Span>;
  uncarried(original: Uint8Array, from: number, to: number, literalQuotes: boolean, carried?: Uint8Array): Uint8Array[];
}

function* outsideRepairComments(bytes: Uint8Array, from: number, to: number, wanted: CommentCounts): Iterable<Span> {
  let start = from;
  for (const [open, close] of commentSpans(bytes, from, to, false)) {
    if (!wanted.has(byteText.decode(bytes.subarray(open, close)))) continue;
    yield [start, open];
    start = close;
  }
  yield [start, to];
}

function isCarriedRepairPrefix(bytes: Uint8Array, from: number, to: number, wanted: CommentCounts): boolean {
  let at = from;
  let found = false;
  while (at < to) {
    if (isStepSpaceChar(bytes[at])) { at++; continue; }
    if (bytes[at] !== SLASH || bytes[at + 1] !== STAR) return false;
    const end = skipQuotedOrComment(bytes, at);
    if (end > to || !wanted.has(byteText.decode(bytes.subarray(at, end)))) return false;
    found = true;
    at = end;
  }
  return found;
}

function countStepComments(bytes: Uint8Array, index: StepIndex, wanted: ReadonlySet<string> | CommentCounts): CommentCounts {
  const counts = new Map<string, number>();
  for (let chunk = 0; chunk < index.count; chunk++) {
    if (index.kind(chunk) === 'kop') continue;
    for (const [from, to] of commentSpans(bytes, index.start(chunk), index.end(chunk), index.entityLiteralQuotes(chunk))) {
      const key = byteText.decode(bytes.subarray(from, to));
      if (wanted.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

export function originalRepairComments(bytes: Uint8Array, index: StepIndex, touchedChunks: ReadonlySet<number>): RepairComments | undefined {
  const wanted = new Set<string>();
  for (const chunk of touchedChunks) {
    for (const [from, to] of commentSpans(bytes, index.start(chunk), index.end(chunk), index.entityLiteralQuotes(chunk))) {
      wanted.add(byteText.decode(bytes.subarray(from, to)));
    }
  }
  if (!wanted.size) return undefined;
  const original = countStepComments(bytes, index, wanted);
  return {
    preservedIn(output, outputIndex) {
      const actual = countStepComments(output, outputIndex, original);
      for (const [key, count] of original) if ((actual.get(key) ?? 0) < count) return false;
      return true;
    },
    acceptsPrefix: (output, from, to) => isCarriedRepairPrefix(output, from, to, original),
    outsidePrefix: (output, from, to) => outsideRepairComments(output, from, to, original),
    uncarried: (source, from, to, literalQuotes, carried) => uncarriedRepairComments(source, from, to, literalQuotes, carried, original),
  };
}

function uncarriedRepairComments(
  original: Uint8Array, from: number, to: number, literalQuotes: boolean, carried: Uint8Array | undefined, wanted: CommentCounts,
): Uint8Array[] {
  const present = new Map<string, number>();
  if (carried) for (const [start, end] of commentSpans(carried, 0, carried.length, literalQuotes)) {
    const key = byteText.decode(carried.subarray(start, end));
    present.set(key, (present.get(key) ?? 0) + 1);
  }
  const missing: Uint8Array[] = [];
  let previous = from;
  for (const [start, end] of commentSpans(original, from, to, literalQuotes)) {
    const comment = original.subarray(start, end);
    const key = byteText.decode(comment);
    if (wanted.has(key)) {
      const count = present.get(key) ?? 0;
      if (count) present.set(key, count - 1);
      else {
        let before = start;
        while (before > previous && isStepSpaceChar(original[before - 1])) before--;
        missing.push(original.subarray(before, end));
      }
    }
    previous = end;
  }
  return missing;
}
