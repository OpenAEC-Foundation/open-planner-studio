import { freeze } from 'immer';

type Fields = Readonly<Record<string, unknown>>;

export interface MirroredInput {
  readonly version: number;
  readonly fields: Fields;
}

export interface ListChange {
  readonly from: Int32Array;
  readonly added: readonly unknown[];
}

export interface EntriesChange {
  readonly changed: Fields;
  readonly removed: readonly string[];
  readonly order?: readonly string[];
}

export type FieldChange =
  | { readonly whole: unknown }
  | { readonly list: ListChange }
  | { readonly entries: EntriesChange };

export interface InputDelta {
  readonly base: number | null;
  readonly version: number;
  readonly keys: readonly string[];
  readonly changes: Readonly<Record<string, FieldChange>>;
}

export interface EncodedDelta {
  readonly delta: InputDelta;
  readonly mirrored: MirroredInput;
  readonly unchanged: boolean;
  readonly complete: boolean;
  readonly sentElements: number;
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

type Step<T, C> = { readonly value: T; readonly change: C; readonly spent: number };

function listStep(old: readonly unknown[], next: readonly unknown[], budget: number): Step<readonly unknown[], ListChange> {
  const index = new Map<object, number>();
  old.forEach((item, at) => { if (isObject(item)) index.set(item, at); });
  const from: number[] = [];
  const added: unknown[] = [];
  const value: unknown[] = [];
  let spent = 0;
  for (const item of next) {
    const at = isObject(item) ? index.get(item) : undefined;
    if (at !== undefined) {
      from.push(at);
      value.push(item);
    } else if (!isObject(item) || spent < budget) {
      from.push(-1);
      added.push(item);
      value.push(item);
      if (isObject(item)) spent++;
    }
  }
  return { value: value.length === next.length ? next : value, change: { from: Int32Array.from(from), added }, spent };
}

function expectedOrder(old: Fields, removed: ReadonlySet<string>, changed: Fields): string[] {
  return [...Object.keys(old).filter(key => !removed.has(key)), ...Object.keys(changed).filter(key => !own(old, key))];
}

function entriesFrom(old: Fields, changed: Fields, order: readonly string[]): Record<string, unknown> {
  const value: Record<string, unknown> = {};
  for (const key of order) value[key] = own(changed, key) ? changed[key] : old[key];
  return value;
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, at) => key === b[at]);
}

function entriesStep(old: Fields, next: Fields, budget: number): Step<Fields, EntriesChange> {
  const removed = Object.keys(old).filter(key => !own(next, key));
  const changed: Record<string, unknown> = {};
  const kept: string[] = [];
  let spent = 0;
  let partial = false;
  for (const key of Object.keys(next)) {
    const item = next[key];
    if (own(old, key) && old[key] === item) {
      kept.push(key);
    } else if (spent < budget) {
      changed[key] = item;
      kept.push(key);
      spent++;
    } else {
      partial = true;
      if (own(old, key)) kept.push(key);
    }
  }
  const removedSet = new Set(removed);
  const order = sameOrder(expectedOrder(old, removedSet, changed), kept) ? undefined : kept;
  const change: EntriesChange = { changed, removed, ...(order ? { order } : {}) };
  return { value: partial ? entriesFrom(old, changed, kept) : next, change, spent };
}

export function encodeInputDelta(mirror: MirroredInput | null, target: object, version: number, budget = Infinity): EncodedDelta {
  const next = target as Fields;
  const prev: Fields = mirror?.fields ?? {};
  const keys = Object.keys(next);
  const fields: Record<string, unknown> = {};
  const changes: Record<string, FieldChange> = {};
  let left = budget;
  let complete = true;
  let sentElements = 0;
  for (const key of keys) {
    const value = next[key];
    const had = mirror !== null && own(prev, key);
    const old = had ? prev[key] : undefined;
    if (had && old === value) {
      fields[key] = value;
      continue;
    }
    let step: Step<unknown, FieldChange>;
    if (Array.isArray(value)) {
      const list = listStep(Array.isArray(old) ? old : [], value, Math.max(left, 0));
      step = { value: list.value, change: { list: list.change }, spent: list.spent };
    } else if (isPlainRecord(value)) {
      const entries = entriesStep(isPlainRecord(old) ? old : {}, value, Math.max(left, 0));
      step = { value: entries.value, change: { entries: entries.change }, spent: entries.spent };
    } else {
      step = { value, change: { whole: value }, spent: 1 };
    }
    if (step.value !== value) complete = false;
    left -= step.spent;
    sentElements += step.spent;
    fields[key] = step.value;
    changes[key] = step.change;
  }
  const unchanged = mirror !== null && Object.keys(changes).length === 0 && sameOrder(Object.keys(prev), keys);
  return {
    delta: { base: mirror?.version ?? null, version, keys, changes },
    mirrored: { version, fields },
    unchanged,
    complete,
    sentElements,
  };
}

function rebuildList(old: unknown, change: ListChange): readonly unknown[] {
  const prev: readonly unknown[] = Array.isArray(old) ? old : [];
  let next = 0;
  return freeze(Array.from(change.from, at => {
    if (at >= 0) {
      if (at >= prev.length) throw new MirrorMismatchError(`element ${at} bestaat niet`);
      return prev[at];
    }
    if (next >= change.added.length) throw new MirrorMismatchError('te weinig nieuwe elementen');
    return freeze(change.added[next++], true);
  }));
}

function rebuildEntries(old: unknown, change: EntriesChange): Fields {
  const prev: Fields = isPlainRecord(old) ? old : {};
  const order = change.order ?? expectedOrder(prev, new Set(change.removed), change.changed);
  const value = entriesFrom(prev, change.changed, order);
  for (const key of Object.keys(change.changed)) freeze(value[key], true);
  return freeze(value);
}

export function applyInputDelta(mirror: MirroredInput | null, delta: InputDelta): MirroredInput {
  if (delta.base !== null && delta.base !== mirror?.version) {
    throw new MirrorMismatchError(`basis ${delta.base}, de worker heeft ${mirror?.version ?? 'niets'}`);
  }
  const prev: Fields = delta.base === null ? {} : mirror!.fields;
  const fields: Record<string, unknown> = {};
  for (const key of delta.keys) {
    const change = own(delta.changes, key) ? delta.changes[key] : undefined;
    if (!change) {
      if (!own(prev, key)) throw new MirrorMismatchError(`veld ${key} ontbreekt`);
      fields[key] = prev[key];
    } else if ('whole' in change) {
      fields[key] = freeze(change.whole, true);
    } else if ('list' in change) {
      fields[key] = rebuildList(prev[key], change.list);
    } else {
      fields[key] = rebuildEntries(prev[key], change.entries);
    }
  }
  return { version: delta.version, fields };
}
