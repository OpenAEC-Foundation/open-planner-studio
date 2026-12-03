import { isStepDigit, isStepSpaceChar } from '../stepCharClasses';
import { isStepControl, stepStringEnd } from '../stepLexical';
import { MAX_STEP_ID, skipQuotedOrComment, type StepIndex } from './stepScanner';

type Span = readonly [from: number, to: number];
const QUOTE = 39, HASH = 35, OPEN = 40, CLOSE = 41, COMMA = 44, SLASH = 47, STAR = 42;
const byteText = new TextDecoder('latin1');

function nonControl(bytes: Uint8Array, from: number): number {
  while (isStepControl(bytes[from])) from++;
  return from;
}

function stepCommentEnd(bytes: Uint8Array, from: number, to: number): number {
  if (bytes[from] !== SLASH) return -1;
  const star = nonControl(bytes, from + 1);
  if (bytes[star] !== STAR) return -1;
  for (let at = bytes.indexOf(STAR, star + 1); at >= 0 && at < to; at = bytes.indexOf(STAR, at + 1)) {
    const slash = nonControl(bytes, at + 1);
    if (slash < to && bytes[slash] === SLASH) return slash + 1;
  }
  return to;
}

export function* commentSpans(bytes: Uint8Array, from: number, to: number, literalQuotes: boolean): Iterable<Span> {
  for (let at = from; at < to;) {
    if (bytes[at] === QUOTE) {
      const end = stepStringEnd(bytes, at, literalQuotes);
      at = end < 0 ? to : end + 1;
      continue;
    }
    const next = stepCommentEnd(bytes, at, to);
    if (next >= 0) {
      let star = next - 2;
      while (star > at && isStepControl(bytes[star])) star--;
      if (bytes[star] === STAR && bytes[next - 1] === SLASH) yield [at, next];
      at = next;
    } else at++;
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

function* stepIdsIn(bytes: Uint8Array, from: number, to: number, literalQuotes: boolean): Iterable<number> {
  for (let at = from; at < to;) {
    if (bytes[at] === QUOTE) {
      const end = stepStringEnd(bytes, at, literalQuotes);
      at = end < 0 ? to : end + 1;
      continue;
    }
    const next = stepCommentEnd(bytes, at, to);
    if (next >= 0) { at = next; continue; }
    if (bytes[at++] !== HASH) continue;
    at = nonControl(bytes, at);
    let id = 0;
    while (at < to && isStepDigit(bytes[at])) {
      if (id <= MAX_STEP_ID) id = id * 10 + bytes[at] - 48;
      at = nonControl(bytes, at + 1);
    }
    if (id > 0 && id <= MAX_STEP_ID) yield id;
  }
}

export function highestStepId(bytes: Uint8Array, from: number, to: number, literalQuotes = false): number {
  let max = 0;
  for (const id of stepIdsIn(bytes, from, to, literalQuotes)) max = Math.max(max, id);
  return max;
}

export function sourceStepIds(bytes: Uint8Array, index: StepIndex, wanted: ReadonlySet<number>): {
  max: number; occurrences: ReadonlyMap<number, number>;
} {
  let max = 0;
  const occurrences = new Map<number, number>();
  for (let chunk = 0; chunk < index.count; chunk++) {
    max = Math.max(max, Number(index.id(chunk)) || 0);
    for (const id of stepIdsIn(bytes, index.start(chunk), index.end(chunk), index.entityLiteralQuotes(chunk))) {
      max = Math.max(max, id);
      if (wanted.has(id)) occurrences.set(id, (occurrences.get(id) ?? 0) + 1);
    }
  }
  return { max, occurrences };
}

export function hiddenStepId(bytes: Uint8Array, from: number, to: number, literalQuotes: boolean): number {
  let max = 0;
  for (let at = from; at < to;) {
    const next = skipQuotedOrComment(bytes, at, literalQuotes);
    if (next <= at) { at++; continue; }
    if (bytes[at] === SLASH) max = Math.max(max, highestStepId(bytes, at, next, literalQuotes));
    at = next;
  }
  return max;
}

type CommentCounts = ReadonlyMap<string, number>;

export interface RepairComments {
  preservedIn(bytes: Uint8Array, index: StepIndex): boolean;
  acceptsPrefix(bytes: Uint8Array, from: number, to: number): boolean;
  uncarried(original: Uint8Array, from: number, to: number, literalQuotes: boolean, carried?: Uint8Array): Uint8Array[];
}

function isCarriedRepairPrefix(bytes: Uint8Array, from: number, to: number, wanted: CommentCounts): boolean {
  let at = from;
  let found = false;
  while (at < to) {
    if (isStepSpaceChar(bytes[at])) { at++; continue; }
    const end = stepCommentEnd(bytes, at, to);
    if (end < 0 || !wanted.has(byteText.decode(bytes.subarray(at, end)))) return false;
    found = true;
    at = end;
  }
  return found;
}

function countStepComments(bytes: Uint8Array, index: StepIndex, wanted?: CommentCounts): CommentCounts {
  const counts = new Map<string, number>();
  for (let chunk = 0; chunk < index.count; chunk++) {
    if (index.kind(chunk) === 'kop') continue;
    for (const [from, to] of commentSpans(bytes, index.start(chunk), index.end(chunk), index.entityLiteralQuotes(chunk))) {
      const key = byteText.decode(bytes.subarray(from, to));
      if (!wanted || wanted.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

export function sourceComments(bytes: Uint8Array, index: StepIndex): RepairComments | undefined {
  let slash = bytes.indexOf(SLASH);
  while (slash >= 0 && bytes[nonControl(bytes, slash + 1)] !== STAR) slash = bytes.indexOf(SLASH, slash + 1);
  if (slash < 0) return undefined;
  const original = countStepComments(bytes, index);
  if (!original.size) return undefined;
  return {
    preservedIn(output, outputIndex) {
      const actual = countStepComments(output, outputIndex, original);
      for (const [key, count] of original) if ((actual.get(key) ?? 0) < count) return false;
      return true;
    },
    acceptsPrefix: (output, from, to) => isCarriedRepairPrefix(output, from, to, original),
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
