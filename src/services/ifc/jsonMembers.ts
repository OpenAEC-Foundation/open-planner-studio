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

export function jsonValueEnd(text: string, i: number): number {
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
