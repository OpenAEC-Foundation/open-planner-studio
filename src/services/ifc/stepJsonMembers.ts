import { jsonMembers, jsonValueEnd, parsedJson } from './jsonMembers';
import { StepStringState, stepString, unescapeStepQuotes } from './stepLexical';
import { decodeStepText } from './stepText';

export interface StepJsonMember {
  readonly key: string;
  readonly raw: string;
  readonly readable: boolean;
  readonly value?: unknown;
}

export const STRUCTURE_KEYS: ReadonlySet<string> = new Set(['activityCodeTypes', 'customFieldDefs']);

const ESCAPE = /\\(?:\\|X2\\(?:[0-9A-Fa-f]{4})*\\X0\\|X4\\(?:[0-9A-Fa-f]{8})*\\X0\\|X\\[0-9A-Fa-f]{2}|S\\[\s\S]|P[A-I]\\)/y;
const KEY = /[ \t\r\n]*"([A-Za-z][A-Za-z0-9]*)"[ \t\r\n]*:[ \t\r\n]*/y;
const isSpace = (c: string | undefined): boolean => c === ' ' || c === '\t' || c === '\n' || c === '\r';

function unquoted(body: string): { text: string; bodyAt: number[] } | undefined {
  let text = '';
  const bodyAt: number[] = [];
  let state = StepStringState.Text;
  for (let i = 0; i < body.length; i++) {
    const c = body.charCodeAt(i);
    if (!(state === StepStringState.Quote && c === 0x27)) {
      bodyAt.push(i);
      text += body[i];
    }
    state = stepString(state, c);
  }
  bodyAt.push(body.length);
  return text === unescapeStepQuotes(body) ? { text, bodyAt } : undefined;
}

interface StandardText {
  readonly text: string;
  readonly unitOf: ReadonlyMap<number, number>;
  readonly textOf: ReadonlyMap<number, number>;
}

function standardText(u: string): StandardText | undefined {
  let text = '';
  const unitOf = new Map<number, number>();
  const textOf = new Map<number, number>();
  for (let i = 0; i < u.length;) {
    unitOf.set(text.length, i);
    textOf.set(i, text.length);
    let end = i + 1;
    if (u.charCodeAt(i) === 0x5c) {
      ESCAPE.lastIndex = i;
      if (ESCAPE.test(u)) end = ESCAPE.lastIndex;
    }
    text += decodeStepText(u.slice(i, end));
    i = end;
  }
  unitOf.set(text.length, u.length);
  textOf.set(u.length, text.length);
  return text === decodeStepText(u) ? { text, unitOf, textOf } : undefined;
}

interface Bound {
  readonly end: number;
  readonly stop: number;
  readonly readable: boolean;
  readonly value?: unknown;
}

function trimmed(text: string, from: number, to: number): number {
  while (to > from && isSpace(text[to - 1])) to--;
  return to;
}

function bounds(u: string, standard: StandardText | undefined, at: number): Bound[] {
  const out: Bound[] = [];
  const literalEnd = jsonValueEnd(u, at);
  if (literalEnd > at) {
    const stop = trimmed(u, at, literalEnd);
    if (parsedJson(u.slice(at, stop)).ok) out.push({ end: literalEnd, stop, readable: false });
  }
  const from = standard?.textOf.get(at);
  if (standard && from !== undefined) {
    const textEnd = jsonValueEnd(standard.text, from);
    const end = textEnd > from ? standard.unitOf.get(textEnd) : undefined;
    const parsed = end === undefined ? undefined : parsedJson(standard.text.slice(from, trimmed(standard.text, from, textEnd)));
    if (end !== undefined && parsed?.ok) {
      const bound = { end, stop: trimmed(u, at, end), readable: true, value: parsed.value };
      const same = out.findIndex(other => other.end === end);
      if (same >= 0) out[same] = bound;
      else out.push(bound);
    }
  }
  return out;
}

interface Span {
  readonly key: string;
  readonly start: number;
  readonly bound: Bound;
}

function spans(u: string, standard: StandardText | undefined, keys: ReadonlySet<string> | undefined, at: number, seen: ReadonlySet<string>): Span[][] {
  KEY.lastIndex = at;
  const match = KEY.exec(u);
  if (!match || (keys && (!keys.has(match[1]) || seen.has(match[1])))) return [];
  const key = match[1];
  const start = at + match[0].indexOf('"');
  const next = new Set([...seen, key]);
  const out: Span[][] = [];
  for (const bound of bounds(u, standard, KEY.lastIndex)) {
    const span = { key, start, bound };
    if (u[bound.end] === '}') {
      let rest = bound.end + 1;
      while (isSpace(u[rest])) rest++;
      if (rest === u.length) out.push([span]);
    } else if (u[bound.end] === ',') {
      for (const tail of spans(u, standard, keys, bound.end + 1, next)) out.push([span, ...tail]);
    }
    if (out.length > 1) break;
  }
  return out;
}

export function stepJsonMembers(body: string, keys?: ReadonlySet<string>): StepJsonMember[] | undefined {
  const quotes = unquoted(body);
  if (!quotes) return undefined;
  const u = quotes.text;
  let open = 0;
  while (isSpace(u[open])) open++;
  if (u[open] !== '{') return undefined;
  const found = spans(u, standardText(u), keys, open + 1, new Set());
  if (found.length !== 1) return undefined;
  return found[0].map(({ key, start, bound }) => ({
    key,
    raw: body.slice(quotes.bodyAt[start], quotes.bodyAt[bound.stop]),
    readable: bound.readable,
    ...(bound.readable ? { value: bound.value } : {}),
  }));
}

export function unreadableStepJsonKeys(body: string, keys: ReadonlySet<string>): ReadonlySet<string> {
  const split = stepJsonMembers(body, keys) ?? stepJsonMembers(body);
  if (split) return new Set(split.filter(member => keys.has(member.key) && !member.readable).map(member => member.key));
  const members = jsonMembers(decodeStepText(body.replace(/''/g, "'")));
  return members ? new Set(members.filter(member => keys.has(member.key) && !parsedJson(member.value).ok).map(member => member.key)) : keys;
}
