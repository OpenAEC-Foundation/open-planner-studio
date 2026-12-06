import { stepStringEnd } from '../stepLexical';

export type StepValue =
  | { readonly kind: 'atom'; readonly text: string }
  | { readonly kind: 'list'; readonly items: readonly StepValue[] }
  | { readonly kind: 'typed'; readonly name: string; readonly items: readonly StepValue[] }
  | { readonly kind: 'complex'; readonly items: readonly StepValue[] };

const QUOTE = "'";

function compact(text: string, literalQuotes: boolean): string | undefined {
  let out = '';
  for (let i = 0; i < text.length;) {
    const c = text[i];
    if (c === QUOTE) {
      const close = stepStringEnd(text, i, literalQuotes);
      if (close < 0) return undefined;
      out += text.slice(i, close + 1);
      i = close + 1;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else {
      if (!/\s/.test(c)) out += c;
      i++;
    }
  }
  return out;
}

type Parsed = readonly [StepValue, number] | undefined;

function parseItems(text: string, at: number, separated: boolean, literalQuotes: boolean): readonly [StepValue[], number] | undefined {
  const items: StepValue[] = [];
  let i = at + 1;
  if (text[i] === ')') return [items, i + 1];
  for (;;) {
    const item = parseItem(text, i, literalQuotes);
    if (!item || item[1] <= i) return undefined;
    items.push(item[0]);
    i = item[1];
    if (text[i] === ')') return [items, i + 1];
    if (separated && text[i] !== ',') return undefined;
    if (separated) i++;
    if (i >= text.length) return undefined;
  }
}

function parseItem(text: string, at: number, literalQuotes: boolean): Parsed {
  if (text[at] === '(') {
    const list = parseItems(text, at, true, literalQuotes);
    return list && [{ kind: 'list', items: list[0] }, list[1]];
  }
  const keyword = /^[A-Z_][A-Z0-9_]*/.exec(text.slice(at, at + 200))?.[0];
  if (keyword && text[at + keyword.length] === '(') {
    const items = parseItems(text, at + keyword.length, true, literalQuotes);
    return items && [{ kind: 'typed', name: keyword, items: items[0] }, items[1]];
  }
  let i = at;
  while (i < text.length && text[i] !== ',' && text[i] !== ')') {
    if (text[i] === QUOTE) {
      const close = stepStringEnd(text, i, literalQuotes);
      if (close < 0) return undefined;
      i = close;
    }
    i++;
  }
  return i > at ? [{ kind: 'atom', text: text.slice(at, i) }, i] : undefined;
}

export function entityValue(bytes: Uint8Array, entityStart: number, end: number, literalQuotes: boolean): StepValue | undefined {
  const text = compact(new TextDecoder('utf-8').decode(bytes.subarray(entityStart, end)), literalQuotes);
  if (text === undefined) return undefined;
  const body = text.slice(text.indexOf('=') + 1, text.lastIndexOf(';'));
  if (body.startsWith('(')) {
    const items = parseItems(body, 0, false, literalQuotes);
    return items && items[1] === body.length ? { kind: 'complex', items: items[0] } : undefined;
  }
  const value = parseItem(body, 0, literalQuotes);
  return value && value[1] === body.length ? value[0] : undefined;
}

export function serializeStepValue(value: StepValue): string {
  switch (value.kind) {
    case 'atom': return value.text;
    case 'list': return `(${value.items.map(serializeStepValue).join(',')})`;
    case 'typed': return `${value.name}(${value.items.map(serializeStepValue).join(',')})`;
    case 'complex': return `(${value.items.map(serializeStepValue).join('')})`;
  }
}

const memberRef = (value: StepValue) => value.kind === 'atom' && /^#\d+$/.test(value.text) ? Number(value.text.slice(1)) : undefined;
const looseRefs = (text: string) => text.startsWith(QUOTE) ? [] : [...text.matchAll(/#(\d+)/g)].map(m => Number(m[1]));

interface PlaceTriggers {
  readonly direct: number[];
  readonly lists: number[][];
}

export function placeTriggers(value: StepValue, into: PlaceTriggers = { direct: [], lists: [] }): PlaceTriggers {
  if (value.kind === 'atom') {
    for (const id of looseRefs(value.text)) into.direct.push(id);
    return into;
  }
  if (value.kind === 'list') {
    const refs = value.items.map(memberRef);
    if (refs.length > 0 && refs.every(id => id !== undefined)) into.lists.push(refs as number[]);
    else value.items.forEach((item, k) => { if (refs[k] === undefined) placeTriggers(item, into); });
    return into;
  }
  for (const item of value.items) placeTriggers(item, into);
  return into;
}

export function losesItsPlace(value: StepValue, removed: ReadonlySet<number>): boolean {
  if (value.kind === 'atom') return looseRefs(value.text).some(id => removed.has(id));
  if (value.kind === 'list') {
    const refs = value.items.map(memberRef);
    if (refs.length > 0 && refs.every(id => id !== undefined && removed.has(id))) return true;
    return value.items.some((item, k) => refs[k] === undefined && losesItsPlace(item, removed));
  }
  return value.items.some(item => losesItsPlace(item, removed));
}

export function withoutRemovedMembers(value: StepValue, removed: ReadonlySet<number>, removedAt?: ReadonlyMap<number, ReadonlySet<number>>): StepValue {
  if (value.kind === 'atom') return value;
  const seen = new Map<number, number>();
  const kept = value.kind === 'list' ? value.items.filter((item) => {
    const id = memberRef(item);
    if (id === undefined) return true;
    const rank = seen.get(id) ?? 0;
    seen.set(id, rank + 1);
    return !removed.has(id) && !(removedAt?.get(id)?.has(rank) ?? false);
  }) : value.items;
  return { ...value, items: kept.map(item => withoutRemovedMembers(item, removed, removedAt)) };
}
