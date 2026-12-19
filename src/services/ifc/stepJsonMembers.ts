import { jsonMembers, jsonValueEnds, parsedJson } from './jsonMembers';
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
const COLON = /[ \t\r\n]*:[ \t\r\n]*/y;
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
  readonly unitOf: Int32Array;
  readonly textOf: Int32Array;
  readonly ends: Int32Array;
}

function standardText(u: string): StandardText | undefined {
  const parts: string[] = [];
  let length = 0;
  const unitOf = new Int32Array(u.length + 1).fill(-1);
  const textOf = new Int32Array(u.length + 1).fill(-1);
  for (let i = 0; i < u.length;) {
    unitOf[length] = i;
    textOf[i] = length;
    let end = i + 1;
    let part = u[i];
    if (u.charCodeAt(i) === 0x5c) {
      ESCAPE.lastIndex = i;
      if (ESCAPE.test(u)) end = ESCAPE.lastIndex;
      part = decodeStepText(u.slice(i, end));
    }
    parts.push(part);
    length += part.length;
    i = end;
  }
  unitOf[length] = u.length;
  textOf[u.length] = length;
  const text = parts.join('');
  return text === decodeStepText(u) ? { text, unitOf, textOf, ends: jsonValueEnds(text) } : undefined;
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

function bounds(u: string, literalEnds: Int32Array, standard: StandardText | undefined, at: number): Bound[] {
  const out: Bound[] = [];
  const literalEnd = literalEnds[at];
  if (literalEnd > at) {
    const stop = trimmed(u, at, literalEnd);
    const parsed = parsedJson(u.slice(at, stop));
    if (parsed.ok) out.push({ end: literalEnd, stop, readable: false, value: parsed.value });
  }
  const from = standard ? standard.textOf[at] : -1;
  if (standard && from >= 0) {
    const textEnd = standard.ends[from];
    const end = textEnd > from ? standard.unitOf[textEnd] : -1;
    const parsed = end < 0 ? undefined : parsedJson(standard.text.slice(from, trimmed(standard.text, from, textEnd)));
    if (end >= 0 && parsed?.ok) {
      const bound = { end, stop: trimmed(u, at, end), readable: true, value: parsed.value };
      const same = out.findIndex(other => other.end === end);
      if (same >= 0) out[same] = bound;
      else out.push(bound);
    }
  }
  return out;
}

function stringClose(text: string, open: number): number {
  for (let k = open + 1; k < text.length; k++) {
    if (text[k] === '\\') k++;
    else if (text[k] === '"') return k + 1;
  }
  return -1;
}

function colonEnd(u: string, close: number): number {
  COLON.lastIndex = close;
  return close >= 0 && COLON.test(u) ? COLON.lastIndex : -1;
}

const hasControl = (text: string): boolean => {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) < 0x20) return true;
  return false;
};

function stringAt(text: string, open: number): { close: number; value: string; plain: boolean } | undefined {
  const close = stringClose(text, open);
  if (close < 0) return undefined;
  const inner = text.slice(open + 1, close - 1);
  if (!inner.includes('\\')) return hasControl(inner) ? undefined : { close, value: inner, plain: true };
  const parsed = parsedJson(text.slice(open, close));
  return parsed.ok && typeof parsed.value === 'string' ? { close, value: parsed.value, plain: false } : undefined;
}

interface KeyReading {
  readonly key: string;
  readonly start: number;
  readonly after: number;
}

function keyReadings(u: string, standard: StandardText | undefined, at: number): KeyReading[] {
  let start = at;
  while (isSpace(u[start])) start++;
  if (u[start] !== '"') return [];
  const literal = stringAt(u, start);
  const out: KeyReading[] = [];
  const literalAfter = literal ? colonEnd(u, literal.close) : -1;
  if (literal && literalAfter >= 0) out.push({ key: literal.value, start, after: literalAfter });
  if (literal?.plain) return out;
  const from = standard ? standard.textOf[start] : -1;
  const read = standard && from >= 0 ? stringAt(standard.text, from) : undefined;
  const standardAfter = read ? colonEnd(u, standard!.unitOf[read.close]) : -1;
  if (!read || standardAfter < 0) return out;
  const same = out.findIndex(other => other.after === standardAfter);
  if (same < 0) out.push({ key: read.value, start, after: standardAfter });
  else if (out[same].key !== read.value) {
    if (STRUCTURE_KEYS.has(out[same].key) || STRUCTURE_KEYS.has(read.value)) out.splice(same, 1);
    else out[same] = { key: read.value, start, after: standardAfter };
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

function spans(u: string, literalEnds: Int32Array, standard: StandardText | undefined, keys: ReadonlySet<string> | undefined, open: number): Span[] | undefined {
  const states = new Map<string, State>();
  const first = stateKey(open, []);
  states.set(first, { at: open, seen: [], steps: [] });
  const pending = [first];
  while (pending.length > 0) {
    const state = states.get(pending.pop()!)!;
    for (const { key, start, after } of keyReadings(u, standard, state.at)) {
      if (keys && (!keys.has(key) || state.seen.includes(key))) continue;
      const seen = keys ? [...state.seen, key] : state.seen;
      for (const bound of bounds(u, literalEnds, standard, after)) {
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
  const found = spans(u, jsonValueEnds(u), standardText(u), keys, open + 1);
  if (!found) return undefined;
  return found.map(({ key, start, bound }) => ({
    key,
    raw: body.slice(quotes.bodyAt[start], quotes.bodyAt[bound.stop]),
    readable: bound.readable,
    ...(bound.readable ? { value: bound.value } : { literal: bound.value }),
  }));
}

export interface StructureEvidence {
  readonly activityCodeTypes: readonly { readonly name: string; readonly codes: readonly string[] }[];
  readonly customFieldDefs: readonly string[];
  readonly writtenFieldNames?: Readonly<Record<string, string>>;
  readonly writtenCodeNames?: Readonly<Record<string, string>>;
}

export interface StepJsonReading {
  readonly members: readonly StepJsonMember[] | undefined;
  readonly values: Readonly<Record<string, unknown>>;
  readonly unreadable: ReadonlySet<string>;
  readonly unseen: ReadonlySet<string>;
  readonly unknownMembers: boolean;
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

function standardStrings(value: unknown): unknown {
  if (typeof value === 'string') return decodeStepText(value);
  if (Array.isArray(value)) return value.map(standardStrings);
  if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([key, inner]) => [decodeStepText(key), standardStrings(inner)]));
  return value;
}

const textOf = (value: unknown, key: string): unknown => isObject(value) ? value[key] : undefined;

const unordered = (items: readonly unknown[]): string => JSON.stringify(items.map(item => JSON.stringify(item)).sort());

function writtenName(def: unknown, written: Readonly<Record<string, string>> | undefined): unknown {
  const id = textOf(def, 'id');
  return written && typeof id === 'string' && Object.prototype.hasOwnProperty.call(written, id) ? written[id] : textOf(def, 'name');
}

function structureShape(key: string, value: unknown, written?: Readonly<Record<string, string>>): string | undefined {
  if (!Array.isArray(value)) return undefined;
  if (key === 'customFieldDefs') return unordered(value.map(def => writtenName(def, written)));
  if (key !== 'activityCodeTypes') return undefined;
  return unordered(value.map(type => {
    const values = textOf(type, 'values');
    return { name: writtenName(type, written), codes: Array.isArray(values) ? values.map(v => textOf(v, 'code')) : [] };
  }));
}

function evidenceShape(key: string, evidence: StructureEvidence): string | undefined {
  if (key === 'customFieldDefs') return unordered(evidence.customFieldDefs);
  if (key === 'activityCodeTypes') return unordered(evidence.activityCodeTypes.map(t => ({ name: t.name, codes: t.codes })));
  return undefined;
}

function fitted(key: string, primary: unknown, alternative: unknown, evidence: () => StructureEvidence): unknown {
  const shape = structureShape(key, alternative);
  if (shape === undefined || shape === structureShape(key, primary)) return primary;
  const known = evidence();
  const names = key === 'customFieldDefs' ? known.writtenFieldNames : known.writtenCodeNames;
  return structureShape(key, alternative, names) === evidenceShape(key, known) ? alternative : primary;
}

function literalMember(raw: string): unknown {
  if (!raw.includes('\\')) return undefined;
  const parsed = parsedJson(`{${unescapeStepQuotes(raw)}}`);
  return parsed.ok && isObject(parsed.value) ? Object.values(parsed.value)[0] : undefined;
}

export function needsOriginalStructureValue(member: StepJsonMember, planning: unknown): boolean {
  if (!member.readable || !Array.isArray(member.value)) return true;
  const literal = literalMember(member.raw);
  const shape = literal === undefined ? undefined : structureShape(member.key, literal);
  return shape !== undefined && shape !== structureShape(member.key, member.value) && shape === structureShape(member.key, planning);
}

export function memberReadings(member: StepJsonMember): string[] {
  const readings = member.readable ? [member.value, literalMember(member.raw)] : [standardStrings(member.literal), member.literal];
  return readings.filter(value => value !== undefined).map(value => JSON.stringify(value));
}

export function fittedStructure(values: Record<string, unknown>, body: string, evidence: () => StructureEvidence,
  keys: ReadonlySet<string> = STRUCTURE_KEYS): Record<string, unknown> {
  if (!body.includes('\\')) return values;
  const literal = parsedJson(unescapeStepQuotes(body));
  if (!literal.ok || !isObject(literal.value)) return values;
  let out = values;
  for (const key of keys) {
    if (!(key in values) || !(key in literal.value)) continue;
    const value = fitted(key, values[key], literal.value[key], evidence);
    if (value !== values[key]) out = { ...out, [key]: value };
  }
  return out;
}

export function stepJsonReading(body: string, keys: ReadonlySet<string> = STRUCTURE_KEYS, evidence?: () => StructureEvidence): StepJsonReading {
  const values: Record<string, unknown> = {};
  const unreadable = new Set<string>();
  const members = stepJsonMembers(body, keys) ?? stepJsonMembers(body);
  if (members) {
    for (const member of members) {
      if (!keys.has(member.key)) continue;
      const primary = member.readable ? member.value : standardStrings(member.literal);
      values[member.key] = evidence ? fitted(member.key, primary, member.readable ? literalMember(member.raw) : member.literal, evidence) : primary;
      if (!member.readable) unreadable.add(member.key);
    }
    return { members, values, unreadable, unseen: new Set(), unknownMembers: members.some(member => !keys.has(member.key)) };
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
  if (evidence && whole) for (const key of Object.keys(values)) if (key in whole) values[key] = fitted(key, values[key], whole[key], evidence);
  const unseen = new Set<string>();
  for (const key of standard ? [...unreadable] : keys) {
    if (key in values) continue;
    if (whole && !(key in whole)) continue;
    unreadable.add(key);
    if (whole) values[key] = evidence ? fitted(key, standardStrings(whole[key]), whole[key], evidence) : standardStrings(whole[key]);
    else unseen.add(key);
  }
  const lists = [standard?.map(member => member.key), whole && Object.keys(whole)].filter(list => list !== undefined);
  const unknownMembers = lists.length === 0 || lists.some(list => list.some(key => !keys.has(key)));
  return { members: undefined, values, unreadable, unseen, unknownMembers };
}
