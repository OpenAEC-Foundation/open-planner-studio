import { skipBlank, type StepIndex } from './stepScanner';

export interface StepByteRewrite {
  readonly start: number;
  readonly end: number;
  readonly bytes: Uint8Array;
}

export interface StepSlotRewrite extends StepByteRewrite {
  readonly chunk: number;
  readonly position: number;
  readonly token: string;
}

const encode = new TextEncoder();

export function writeTaskNameRanges(source: Uint8Array, rewrites: readonly StepByteRewrite[]): Uint8Array {
  const bytes = new Uint8Array(source.length + rewrites.reduce((length, part) => length + part.bytes.length - (part.end - part.start), 0));
  let from = 0, to = 0;
  for (const part of rewrites) {
    bytes.set(source.subarray(from, part.start), to);
    to += part.start - from;
    bytes.set(part.bytes, to);
    from = part.end;
    to += part.bytes.length;
  }
  bytes.set(source.subarray(from), to);
  return bytes;
}

export function stepSlotRewrite(source: Uint8Array, index: StepIndex, chunk: number, position: number,
  before: string, token: string): StepSlotRewrite | undefined {
  const prefix = encode.encode(`#${index.id(chunk)}=${index.type(chunk)}(`);
  const entity = index.entityStart(chunk);
  if (!prefix.every((byte, i) => byte === source[entity + i])) return undefined;
  const limit = index.end(chunk);
  const args = index.argTokens(chunk);
  if (!args || args[position] !== before) return undefined;
  let start = skipBlank(source, entity + prefix.length);
  for (const arg of args.slice(0, position)) {
    const raw = encode.encode(arg);
    if (!raw.every((byte, i) => byte === source[start + i])) return undefined;
    const comma = skipBlank(source, start + raw.length);
    if (source[comma] !== 44 || comma >= limit) return undefined;
    start = skipBlank(source, comma + 1);
  }
  const raw = encode.encode(before);
  const end = start + raw.length;
  if (end >= limit || !raw.every((byte, i) => byte === source[start + i])) return undefined;
  const delimiter = source[skipBlank(source, end)];
  if (delimiter !== 44 && delimiter !== 41) return undefined;
  return { start, end, bytes: encode.encode(token), chunk, position, token };
}

function equalRange(source: Uint8Array, start: number, end: number, candidate: Uint8Array, offset: number): boolean {
  for (let from = start, to = offset; from < end; from++, to++) if (source[from] !== candidate[to]) return false;
  return true;
}

export function orderedRewrites(length: number, rewrites: readonly StepByteRewrite[]): boolean {
  let from = 0;
  for (const { start, end } of rewrites) {
    if (start < from || end <= start || end > length) return false;
    from = end;
  }
  return true;
}

export function preservesTaskNameRanges(source: Uint8Array, candidate: Uint8Array, rewrites: readonly StepByteRewrite[]): boolean {
  let from = 0, to = 0;
  for (const { start, end, bytes } of rewrites) {
    if (start < from || end <= start || end > source.length || !equalRange(source, from, start, candidate, to)) return false;
    to += start - from;
    if (!equalRange(bytes, 0, bytes.length, candidate, to)) return false;
    from = end;
    to += bytes.length;
  }
  return candidate.length - to === source.length - from && equalRange(source, from, source.length, candidate, to);
}
