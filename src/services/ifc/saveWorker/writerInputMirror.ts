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

const REPLACED_MINIMUM = 16;
const mostlyReplaced = (replaced: number, total: number) => replaced > REPLACED_MINIMUM && replaced * 2 > total;

function diff(old: unknown, next: unknown): ValueChange {
  const change = Array.isArray(old) && Array.isArray(next) ? listChange(old, next)
    : isPlainRecord(old) && isPlainRecord(next) ? entriesChange(old, next) : null;
  return change ?? { whole: next };
}

function listChange(old: readonly unknown[], next: readonly unknown[]): { readonly list: ListChange } | null {
  const index = new Map<object, number>();
  old.forEach((item, at) => { if (isObject(item)) index.set(item, at); });
  const found = next.map((item, at) => isObject(item) ? index.get(item) : at < old.length && Object.is(old[at], item) ? at : undefined);
  if (mostlyReplaced(found.reduce<number>((count, same, at) => same === undefined && at < old.length ? count + 1 : count, 0), next.length)) return null;
  const runs: number[] = [];
  const changed: ElementChange[] = [];
  const extend = (from: number) => {
    const last = runs.length - 2;
    const continues = last >= 0 && (from < 0 ? runs[last]! < 0 : runs[last]! >= 0 && runs[last]! + runs[last + 1]! === from);
    if (continues) runs[last + 1]!++;
    else runs.push(from < 0 ? -1 : from, 1);
  };
  next.forEach((item, at) => {
    const same = found[at];
    if (same !== undefined) {
      extend(same);
      return;
    }
    extend(-1);
    const base = at < old.length ? at : -1;
    changed.push({ base, change: base < 0 ? { whole: item } : diff(old[base], item) });
  });
  return { list: { runs: Int32Array.from(runs), changed } };
}

function expectedOrder(old: Fields, removed: readonly string[], set: readonly (readonly [string, unknown])[]): string[] {
  const gone = new Set(removed);
  return [...Object.keys(old).filter(key => !gone.has(key)), ...set.map(([key]) => key).filter(key => !own(old, key))];
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, at) => key === b[at]);
}

function entriesChange(old: Fields, next: Fields): { readonly entries: EntriesChange } | null {
  const keys = Object.keys(next);
  const differs = keys.filter(key => !own(old, key) || !Object.is(old[key], next[key]));
  if (mostlyReplaced(differs.filter(key => own(old, key)).length, keys.length)) return null;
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

function nodesUpTo(value: unknown, limit: number): number {
  const stack = [value];
  let count = 0;
  while (stack.length > 0) {
    const next = stack.pop();
    count++;
    if (count + stack.length > limit) return limit + 1;
    if (Array.isArray(next)) stack.push(...next.slice(0, limit - count - stack.length + 1));
    else if (isPlainRecord(next)) for (const key of Object.keys(next)) stack.push(next[key]);
  }
  return count;
}

export interface GrownInput {
  readonly value: unknown;
  readonly spent: number;
}

export function growInput(shown: unknown, full: unknown, budget: number): GrownInput {
  if (shown === full) return { value: full, spent: 0 };
  if (!isContainer(full)) return { value: full, spent: 1 };
  if (shown === undefined) {
    const size = nodesUpTo(full, budget);
    if (size <= budget) return { value: full, spent: size };
  }
  const keys = Array.isArray(full) ? null : Object.keys(full);
  const length = keys ? keys.length : (full as readonly unknown[]).length;
  const at = (container: unknown, index: number) => keys ? ownValue(container as Fields, keys[index]!) : (container as readonly unknown[])[index];
  const shownLength = !isContainer(shown) ? 0 : Array.isArray(shown) ? shown.length : Object.keys(shown).length;
  const values: unknown[] = [];
  let spent = shown === undefined ? 1 : 0;
  let complete = true;
  for (let index = 0; index < length; index++) {
    const target = at(full, index);
    const before = index < shownLength ? at(shown, index) : undefined;
    if (before === target) {
      values.push(target);
      continue;
    }
    if (spent >= budget) {
      complete = false;
      break;
    }
    const grown = growInput(before, target, budget - spent);
    values.push(grown.value);
    spent += grown.spent;
    if (grown.value !== target) {
      complete = false;
      break;
    }
  }
  if (complete) return { value: full, spent };
  return { value: keys ? Object.fromEntries(values.map((value, index) => [keys[index]!, value])) : values, spent };
}
