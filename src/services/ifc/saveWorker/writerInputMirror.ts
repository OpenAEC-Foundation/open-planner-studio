import { freeze } from 'immer';

type Fields = Readonly<Record<string, unknown>>;

export interface MirroredInput {
  readonly version: number;
  readonly input: unknown;
}

export interface ElementChange {
  readonly base: number;
  readonly change: ValueChange;
}

export interface ListChange {
  readonly runs: Int32Array;
  readonly changed: readonly ElementChange[];
}

export interface EntriesChange {
  readonly set: readonly (readonly [string, ValueChange])[];
  readonly removed: readonly string[];
  readonly order?: readonly string[];
}

export type ValueChange =
  | { readonly whole: unknown }
  | { readonly append: string }
  | { readonly list: ListChange }
  | { readonly entries: EntriesChange };

export interface InputDelta {
  readonly base: number | null;
  readonly version: number;
  readonly change: ValueChange | null;
}

export class MirrorMismatchError extends Error {
  constructor(message: string) {
    super(`Spiegel van de writerinvoer past niet: ${message}`);
    this.name = 'MirrorMismatchError';
  }
}

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null;

function isPlainRecord(value: unknown): value is Fields {
  if (!isObject(value) || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

const own = (record: Fields, key: string) => Object.prototype.hasOwnProperty.call(record, key);
const ownValue = (record: Fields, key: string) => own(record, key) ? record[key] : undefined;

const LONG_STRING_CHARS = 4_096;

const appended = (old: string, next: unknown): next is string => typeof next === 'string'
  && old.length >= LONG_STRING_CHARS && next.length > old.length && next.startsWith(old);

function diff(old: unknown, next: unknown): ValueChange {
  if (typeof old === 'string' && appended(old, next)) return { append: next.slice(old.length) };
  if (Array.isArray(old) && Array.isArray(next)) return listChange(old, next);
  if (isPlainRecord(old) && isPlainRecord(next)) return entriesChange(old, next);
  return { whole: next };
}

function indexOf(list: readonly unknown[]): Map<object, number> {
  const index = new Map<object, number>();
  list.forEach((item, at) => { if (isObject(item) && !index.has(item)) index.set(item, at); });
  return index;
}

function sameAt(old: readonly unknown[], pointer: number, item: unknown, index: Map<object, number>): number | undefined {
  if (isObject(item)) return index.get(item);
  if (pointer < old.length && Object.is(old[pointer], item)) return pointer;
  return pointer + 1 < old.length && Object.is(old[pointer + 1], item) ? pointer + 1 : undefined;
}

function pairs(old: readonly unknown[], pointer: number, following: unknown, kept: Set<object>): boolean {
  if (pointer >= old.length) return false;
  const candidate = old[pointer];
  return isObject(candidate) ? !kept.has(candidate) : !Object.is(candidate, following);
}

function objectsIn(list: readonly unknown[]): Set<object> {
  const objects = new Set<object>();
  for (const item of list) if (isObject(item)) objects.add(item);
  return objects;
}

function listChange(old: readonly unknown[], next: readonly unknown[]): { readonly list: ListChange } {
  const index = indexOf(old);
  const kept = objectsIn(next);
  const runs: number[] = [];
  const changed: ElementChange[] = [];
  const extend = (from: number) => {
    const last = runs.length - 2;
    const continues = last >= 0 && (from < 0 ? runs[last]! < 0 : runs[last]! >= 0 && runs[last]! + runs[last + 1]! === from);
    if (continues) runs[last + 1]!++;
    else runs.push(from < 0 ? -1 : from, 1);
  };
  let pointer = 0;
  for (const [at, item] of next.entries()) {
    const same = sameAt(old, pointer, item, index);
    if (same !== undefined) {
      extend(same);
      pointer = same + 1;
      continue;
    }
    extend(-1);
    const base = pairs(old, pointer, next[at + 1], kept) ? pointer++ : -1;
    changed.push({ base, change: base < 0 ? { whole: item } : diff(old[base], item) });
  }
  return { list: { runs: Int32Array.from(runs), changed } };
}

function expectedOrder(old: Fields, removed: readonly string[], set: readonly (readonly [string, unknown])[]): string[] {
  const gone = new Set(removed);
  return [...Object.keys(old).filter(key => !gone.has(key)), ...set.map(([key]) => key).filter(key => !own(old, key))];
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, at) => key === b[at]);
}

function entriesChange(old: Fields, next: Fields): { readonly entries: EntriesChange } {
  const keys = Object.keys(next);
  const differs = keys.filter(key => !own(old, key) || !Object.is(old[key], next[key]));
  const set = differs.map((key): readonly [string, ValueChange] => [key, own(old, key) ? diff(old[key], next[key]) : { whole: next[key] }]);
  const removed = Object.keys(old).filter(key => !own(next, key));
  return { entries: sameOrder(expectedOrder(old, removed, set), keys) ? { set, removed } : { set, removed, order: keys } };
}

export function encodeInputDelta(mirror: MirroredInput | null, input: object, version: number): InputDelta {
  if (mirror === null) return { base: null, version, change: { whole: input } };
  return { base: mirror.version, version, change: mirror.input === input ? null : diff(mirror.input, input) };
}

function rebuildList(old: unknown, change: ListChange): readonly unknown[] {
  if (!Array.isArray(old)) throw new MirrorMismatchError('geen lijst');
  if (change.runs.length % 2 !== 0) throw new MirrorMismatchError('oneven reeksen');
  const value: unknown[] = [];
  let next = 0;
  for (let run = 0; run < change.runs.length; run += 2) {
    const from = change.runs[run]!;
    const length = change.runs[run + 1]!;
    if (length < 1) throw new MirrorMismatchError('lege reeks');
    if (from >= 0) {
      if (from + length > old.length) throw new MirrorMismatchError(`elementen ${from}+${length} bestaan niet`);
      for (let at = from; at < from + length; at++) value.push(old[at]);
      continue;
    }
    for (let left = length; left > 0; left--) {
      const element = change.changed[next++];
      if (!element || element.base >= old.length) throw new MirrorMismatchError('gewijzigd element past niet');
      value.push(rebuild(element.base < 0 ? undefined : old[element.base], element.change));
    }
  }
  if (next !== change.changed.length) throw new MirrorMismatchError('te veel gewijzigde elementen');
  return freeze(value);
}

function rebuildEntries(old: unknown, change: EntriesChange): Fields {
  if (!isPlainRecord(old)) throw new MirrorMismatchError('geen record');
  const set = new Map(change.set);
  const order = change.order ?? expectedOrder(old, change.removed, change.set);
  return freeze(Object.fromEntries(order.map(key => {
    const keyChange = set.get(key);
    if (keyChange) return [key, rebuild(ownValue(old, key), keyChange)];
    if (!own(old, key)) throw new MirrorMismatchError(`sleutel ${key} ontbreekt`);
    return [key, old[key]];
  })));
}

function rebuild(old: unknown, change: ValueChange): unknown {
  if ('whole' in change) return freeze(change.whole, true);
  if ('append' in change) {
    if (typeof old !== 'string') throw new MirrorMismatchError('geen tekst om aan te vullen');
    return old + change.append;
  }
  if ('list' in change) return rebuildList(old, change.list);
  return rebuildEntries(old, change.entries);
}

export function applyInputDelta(mirror: MirroredInput | null, delta: InputDelta): MirroredInput {
  if (delta.base !== null && delta.base !== mirror?.version) {
    throw new MirrorMismatchError(`basis ${delta.base}, de worker heeft ${mirror?.version ?? 'niets'}`);
  }
  const old = delta.base === null ? undefined : mirror!.input;
  if (delta.change === null && delta.base === null) throw new MirrorMismatchError('een volledige invoer zonder inhoud');
  return { version: delta.version, input: delta.change === null ? old : rebuild(old, delta.change) };
}

const isContainer = (value: unknown): value is readonly unknown[] | Fields => Array.isArray(value) || isPlainRecord(value);

export interface SliceBudget {
  readonly nodes: number;
  readonly chars: number;
}

interface Room {
  nodes: number;
  chars: number;
  taken: boolean;
}

const charsOf = (value: unknown) => typeof value === 'string' ? value.length
  : ArrayBuffer.isView(value) || value instanceof ArrayBuffer ? value.byteLength : 0;

function weigh(value: unknown, room: Room): SliceBudget | null {
  const stack = [value];
  let nodes = 0;
  let chars = 0;
  while (stack.length > 0) {
    const next = stack.pop();
    nodes++;
    chars += charsOf(next);
    if (nodes > room.nodes || chars > room.chars) return null;
    const children = Array.isArray(next) ? next
      : isPlainRecord(next) ? Object.keys(next).map(key => next[key])
      : next instanceof Map ? [...next].flat()
      : next instanceof Set ? [...next] : [];
    if (nodes + stack.length + children.length > room.nodes) return null;
    stack.push(...children);
  }
  return { nodes, chars };
}

function fullWeight(value: unknown): SliceBudget {
  return weigh(value, { nodes: Number.POSITIVE_INFINITY, chars: Number.POSITIVE_INFINITY, taken: false })!;
}

function spend(room: Room, used: SliceBudget) {
  room.nodes -= used.nodes;
  room.chars -= used.chars;
  room.taken = true;
}

const CHANGED_ENTRY: SliceBudget = { nodes: 1, chars: 0 };

const exhausted = (room: Room) => room.nodes <= 0 || room.chars <= 0;

function growLeaf(shown: unknown, full: unknown, room: Room): unknown {
  const whole = weigh(full, room);
  if (whole) {
    spend(room, whole);
    return full;
  }
  if (typeof full === 'string') {
    if (exhausted(room) || (room.taken && room.chars < LONG_STRING_CHARS)) return shown;
    const from = typeof shown === 'string' && shown.length < full.length && full.startsWith(shown) ? shown.length : 0;
    const end = Math.min(full.length, from + room.chars);
    spend(room, { nodes: 1, chars: end - from });
    return end === full.length ? full : full.slice(0, end);
  }
  if (room.taken) return shown;
  spend(room, fullWeight(full));
  return full;
}

function growRecord(shown: Fields, full: Fields, room: Room): Fields {
  const entries: [string, unknown][] = [];
  let complete = true;
  for (const key of Object.keys(full)) {
    const target = full[key];
    const known = own(shown, key);
    const before = known ? shown[key] : undefined;
    if (known && Object.is(before, target)) {
      entries.push([key, target]);
      continue;
    }
    if (!complete || exhausted(room)) {
      complete = false;
      if (known) entries.push([key, before]);
      continue;
    }
    const grown = grow(before, target, room);
    if (grown !== before) spend(room, CHANGED_ENTRY);
    if (grown !== target) complete = false;
    if (known || grown !== undefined || grown === target) entries.push([key, grown]);
  }
  return complete ? full : Object.fromEntries(entries);
}

function growList(shown: readonly unknown[], full: readonly unknown[], room: Room): readonly unknown[] {
  const index = indexOf(shown);
  const targets = objectsIn(full);
  const values: unknown[] = [];
  let pointer = 0;
  for (const [at, target] of full.entries()) {
    const same = sameAt(shown, pointer, target, index);
    if (same !== undefined) {
      values.push(target);
      pointer = same + 1;
      continue;
    }
    if (exhausted(room)) {
      values.push(...shown.slice(pointer));
      return values;
    }
    const candidate = shown[pointer];
    const paired = pairs(shown, pointer, full[at + 1], targets);
    const grown = grow(paired ? candidate : undefined, target, room);
    if (grown !== (paired ? candidate : undefined)) spend(room, CHANGED_ENTRY);
    if (paired) pointer++;
    if (grown === target) {
      values.push(target);
      continue;
    }
    if (grown !== undefined) values.push(grown);
    values.push(...shown.slice(pointer));
    return values;
  }
  return full;
}

function grow(shown: unknown, full: unknown, room: Room): unknown {
  if (Object.is(shown, full)) return full;
  if (!isContainer(full)) return growLeaf(shown, full, room);
  const fresh = !isContainer(shown) || Array.isArray(shown) !== Array.isArray(full);
  if (fresh) {
    const whole = weigh(full, room);
    if (whole) {
      spend(room, whole);
      return full;
    }
    if (exhausted(room)) return shown;
    spend(room, { nodes: 1, chars: 0 });
  }
  return Array.isArray(full)
    ? growList(fresh ? [] : shown as readonly unknown[], full, room)
    : growRecord(fresh ? {} : shown as Fields, full as Fields, room);
}

export function growInput(shown: unknown, full: unknown, budget: SliceBudget): unknown {
  return grow(shown, full, { nodes: budget.nodes, chars: budget.chars, taken: false });
}
