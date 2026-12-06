import { jsonMembers, jsonValueEnd, parsedJson } from './jsonMembers';
import { StepStringState, stepString, unescapeStepQuotes } from './stepLexical';
import { decodeStepText } from './stepText';

export interface StepJsonMember {
  readonly key: string;
  readonly raw: string;
  readonly readable: boolean;
  readonly value?: unknown;
  readonly literal?: unknown;
}

export const STRUCTURE_KEYS: ReadonlySet<string> = new Set(['activityCodeTypes', 'customFieldDefs']);

const ESCAPE = /\\(?:\\|X2\\(?:[0-9A-Fa-f]{4})*\\X0\\|X4\\(?:[0-9A-Fa-f]{8})*\\X0\\|X\\[0-9A-Fa-f]{2}|S\\[\s\S]|P[A-I]\\)/y;
const KEY = /[ \t\r\n]*"([^"\\]*)"[ \t\r\n]*:[ \t\r\n]*/y;
const jsonKey = (key: string): boolean => [...key].every(c => c >= ' ');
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
    const parsed = parsedJson(u.slice(at, stop));
    if (parsed.ok) out.push({ end: literalEnd, stop, readable: false, value: parsed.value });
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

interface Step {
  readonly span: Span;
  readonly next: string | undefined;
}

interface State {
  readonly at: number;
  readonly seen: readonly string[];
  steps: Step[];
}

const stateKey = (at: number, seen: readonly string[]): string => `${at}\u0000${seen.join('\u0000')}`;

function spans(u: string, standard: StandardText | undefined, keys: ReadonlySet<string> | undefined, open: number): Span[] | undefined {
  const states = new Map<string, State>();
  const first = stateKey(open, []);
  states.set(first, { at: open, seen: [], steps: [] });
  const pending = [first];
  while (pending.length > 0) {
    const state = states.get(pending.pop()!)!;
    KEY.lastIndex = state.at;
    const match = KEY.exec(u);
    if (!match || !jsonKey(match[1]) || (keys && (!keys.has(match[1]) || state.seen.includes(match[1])))) continue;
    const key = match[1];
    const start = state.at + match[0].indexOf('"');
    const seen = keys ? [...state.seen, key] : state.seen;
    for (const bound of bounds(u, standard, KEY.lastIndex)) {
      const span = { key, start, bound };
      if (u[bound.end] === '}') {
        let rest = bound.end + 1;
        while (isSpace(u[rest])) rest++;
        if (rest === u.length) state.steps.push({ span, next: undefined });
      } else if (u[bound.end] === ',') {
        const next = stateKey(bound.end + 1, seen);
        if (!states.has(next)) {
          states.set(next, { at: bound.end + 1, seen, steps: [] });
          pending.push(next);
        }
        state.steps.push({ span, next });
      }
    }
  }
  const ways = new Map<string, number>();
  const order = [...states].sort(([, a], [, b]) => b.at - a.at);
  for (const [id, state] of order) {
    let count = 0;
    for (const step of state.steps) count += step.next === undefined ? 1 : ways.get(step.next) ?? 0;
    ways.set(id, Math.min(count, 2));
  }
  if (ways.get(first) !== 1) return undefined;
  const out: Span[] = [];
  for (let id: string | undefined = first; id !== undefined;) {
    const step: Step = states.get(id)!.steps.find(candidate => (candidate.next === undefined ? 1 : ways.get(candidate.next) ?? 0) > 0)!;
    out.push(step.span);
    id = step.next;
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
  const found = spans(u, standardText(u), keys, open + 1);
  if (!found) return undefined;
  return found.map(({ key, start, bound }) => ({
    key,
    raw: body.slice(quotes.bodyAt[start], quotes.bodyAt[bound.stop]),
    readable: bound.readable,
    ...(bound.readable ? { value: bound.value } : { literal: bound.value }),
  }));
}

export interface StepJsonReading {
  readonly members: readonly StepJsonMember[] | undefined;
  readonly values: Readonly<Record<string, unknown>>;
  readonly unreadable: ReadonlySet<string>;
  readonly unseen: ReadonlySet<string>;
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

export function stepJsonReading(body: string, keys: ReadonlySet<string> = STRUCTURE_KEYS): StepJsonReading {
  const values: Record<string, unknown> = {};
  const unreadable = new Set<string>();
  const members = stepJsonMembers(body, keys) ?? stepJsonMembers(body);
  if (members) {
    for (const member of members) {
      if (!keys.has(member.key)) continue;
      values[member.key] = member.readable ? member.value : member.literal;
      if (!member.readable) unreadable.add(member.key);
    }
    return { members, values, unreadable, unseen: new Set() };
  }
  const standard = jsonMembers(decodeStepText(unescapeStepQuotes(body)));
  for (const member of standard ?? []) {
    if (!keys.has(member.key)) continue;
    const parsed = parsedJson(member.value);
    if (parsed.ok) values[member.key] = parsed.value;
    else unreadable.add(member.key);
  }
  const literal = parsedJson(unescapeStepQuotes(body));
  const whole = literal.ok && isObject(literal.value) ? literal.value : undefined;
  const unseen = new Set<string>();
  for (const key of standard ? [...unreadable] : keys) {
    if (key in values) continue;
    if (whole && !(key in whole)) continue;
    unreadable.add(key);
    if (whole) values[key] = whole[key];
    else unseen.add(key);
  }
  return { members: undefined, values, unreadable, unseen };
}
