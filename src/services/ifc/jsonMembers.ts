export interface JsonMember {
  readonly key: string;
  readonly text: string;
  readonly value: string;
}

const isSpace = (c: string): boolean => c === ' ' || c === '\t' || c === '\n' || c === '\r';

function skipSpace(text: string, i: number): number {
  while (i < text.length && isSpace(text[i])) i++;
  return i;
}

function stringEnd(text: string, i: number): number {
  for (let k = i + 1; k < text.length; k++) {
    if (text[k] === '\\') k++;
    else if (text[k] === '"') return k + 1;
  }
  return -1;
}

export const jsonValueScan = { chars: 0 };

export function jsonValueEnd(text: string, i: number): number {
  const end = valueEnd(text, i);
  jsonValueScan.chars += (end < 0 ? text.length : end + 1) - i;
  return end;
}

function valueEnd(text: string, i: number): number {
  let depth = 0;
  for (let k = i; k < text.length; k++) {
    const c = text[k];
    if (c === '"') {
      const end = stringEnd(text, k);
      if (end < 0) return -1;
      k = end - 1;
    } else if (c === '{' || c === '[') {
      depth++;
    } else if (c === '}' || c === ']') {
      if (depth === 0) return k;
      depth--;
    } else if (c === ',' && depth === 0) {
      return k;
    }
  }
  return -1;
}

const QUOTE = 0x22, BACKSLASH = 0x5c, COMMA = 0x2c, OPEN_BRACE = 0x7b, OPEN_BRACKET = 0x5b, CLOSE_BRACE = 0x7d, CLOSE_BRACKET = 0x5d;

export function jsonValueEnds(text: string): Int32Array {
  const n = text.length;
  jsonValueScan.chars += n;
  const close = new Int32Array(n + 2).fill(-1);
  const nested = new Int32Array(n + 2).fill(-1);
  const end = new Int32Array(n + 2).fill(-1);
  for (let p = n - 1; p >= 0; p--) {
    const c = text.charCodeAt(p);
    close[p] = c === BACKSLASH ? close[p + 2] : c === QUOTE ? p : close[p + 1];
    if (c === QUOTE) {
      const quoted = close[p + 1];
      nested[p] = quoted < 0 ? -1 : nested[quoted + 1];
      end[p] = quoted < 0 ? -1 : end[quoted + 1];
    } else if (c === OPEN_BRACE || c === OPEN_BRACKET) {
      const inner = nested[p + 1];
      nested[p] = inner < 0 ? -1 : nested[inner + 1];
      end[p] = inner < 0 ? -1 : end[inner + 1];
    } else if (c === CLOSE_BRACE || c === CLOSE_BRACKET) {
      nested[p] = p;
      end[p] = p;
    } else {
      nested[p] = nested[p + 1];
      end[p] = c === COMMA ? p : end[p + 1];
    }
  }
  return end;
}

export function jsonMembers(text: string): JsonMember[] | undefined {
  let i = skipSpace(text, 0);
  if (text[i] !== '{') return undefined;
  const members: JsonMember[] = [];
  i = skipSpace(text, i + 1);
  if (text[i] === '}') return skipSpace(text, i + 1) === text.length ? members : undefined;
  for (;;) {
    const start = i;
    if (text[i] !== '"') return undefined;
    const keyEnd = stringEnd(text, i);
    if (keyEnd < 0) return undefined;
    let key: unknown;
    try { key = JSON.parse(text.slice(i, keyEnd)); } catch { return undefined; }
    i = skipSpace(text, keyEnd);
    if (text[i] !== ':') return undefined;
    const valueStart = skipSpace(text, i + 1);
    const end = jsonValueEnd(text, valueStart);
    if (end < 0 || end === valueStart) return undefined;
    let valueStop = end;
    while (valueStop > valueStart && isSpace(text[valueStop - 1])) valueStop--;
    members.push({ key: key as string, text: text.slice(start, valueStop), value: text.slice(valueStart, valueStop) });
    i = skipSpace(text, end);
    if (text[i] === ',') { i = skipSpace(text, i + 1); continue; }
    if (text[i] === '}' && skipSpace(text, i + 1) === text.length) return members;
    return undefined;
  }
}

export function parsedJson(text: string): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  try { return { ok: true, value: JSON.parse(text) }; } catch { return { ok: false }; }
}
