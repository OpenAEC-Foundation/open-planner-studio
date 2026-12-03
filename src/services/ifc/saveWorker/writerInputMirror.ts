import { freeze } from 'immer';
import type { MergeBaseline, RetainedRawAppend } from '@/services/ifc/foreign/mergeWriter';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import type { RenameIndex } from '@/services/ifc/foreign/mergeTaskNameVerification';
import type { NativeRenameScope } from '@/services/ifc/foreign/mergeNativeRename';
import type { StepIndex } from '@/services/ifc/foreign/stepScanner';
import type { Classification } from '@/services/ifc/foreign/classify';

type Fields = Readonly<Record<string, unknown>>;

interface MergeSourceScan {
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly index: StepIndex;
  readonly classification: Classification;
  readonly retainedAppend?: Promise<RetainedRawAppend | undefined>;
  readonly authenticatedSource?: IfcSource;
}

export interface MirroredInput {
  readonly version: number;
  readonly input: unknown;
  readonly mergeSource?: { readonly key: string; readonly proof?: MergeBaseline };
  readonly mergeSourceScan?: MergeSourceScan;
  readonly rename?: {
    readonly sha256: string;
    readonly schemaName: string;
    readonly index: RenameIndex;
    readonly source: IfcSource;
    readonly fromOpen: boolean;
  };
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

export function encodeInputDelta(mirror: Pick<MirroredInput, 'version' | 'input'> | null, input: object, version: number): InputDelta {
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

export interface SliceBudget {
  readonly nodes: number;
  readonly bytes: number;
}

export interface SliceWeight {
  nodes: number;
  bytes: number;
}

const VALUE = 0;
const RECORD = 1;
const LIST = 2;
const MAP = 3;
const SET = 4;
const TEXT = 5;
const BYTES = 6;
const END = 7;
const KEY = 8;
const KEY_TEXT = 9;

export type SliceOps = readonly unknown[];

const TEXT_HEADER_BYTES = 7;
const PLAIN_BYTES = 9;
const RECORD_BYTES = 7;
const LIST_BYTES = 17;
const COLLECTION_BYTES = 7;
const BUFFER_BYTES = 6;
const VIEW_BYTES = 17 + BUFFER_BYTES;
const SLOT_BYTES = 6;
const TAG_BYTES = SLOT_BYTES + 2;
const OP_BYTES = TAG_BYTES + SLOT_BYTES + 1;
const OPS_HEADER_BYTES = LIST_BYTES + 3;
export const MIN_SLICE_BYTES = 1_024;

export const textBytes = (text: string): number => TEXT_HEADER_BYTES + 2 * text.length;
const bigintBytes = (value: bigint): number => BUFFER_BYTES + 8 * Math.ceil((value < 0n ? -value : value).toString(16).length / 16);

const BYTE_TYPES = {
  ArrayBuffer, DataView, Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array,
  Float32Array, Float64Array, BigInt64Array, BigUint64Array,
} as const;
type ByteType = keyof typeof BYTE_TYPES;

const byteTypeOf = (value: ArrayBuffer | ArrayBufferView): ByteType | null => {
  const name = value.constructor?.name;
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(BYTE_TYPES, name)
    && value.constructor === BYTE_TYPES[name as ByteType] ? name as ByteType : null;
};

const bytesOf = (value: ArrayBuffer | ArrayBufferView): Uint8Array => value instanceof ArrayBuffer
  ? new Uint8Array(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);

const clonedBytes = (value: ArrayBuffer | ArrayBufferView) => value instanceof ArrayBuffer ? value.byteLength : value.buffer.byteLength;

const isBytes = (value: object): value is ArrayBuffer | ArrayBufferView => value instanceof ArrayBuffer || ArrayBuffer.isView(value);

const valueBytes = (value: unknown): number => {
  if (typeof value === 'string') return textBytes(value);
  if (typeof value === 'bigint') return bigintBytes(value);
  if (!isObject(value)) return PLAIN_BYTES;
  if (Array.isArray(value)) return LIST_BYTES + SLOT_BYTES * value.length;
  if (isBytes(value)) return (value instanceof ArrayBuffer ? BUFFER_BYTES : VIEW_BYTES) + clonedBytes(value);
  if (value instanceof Map || value instanceof Set) return COLLECTION_BYTES;
  return isPlainRecord(value) ? RECORD_BYTES : PLAIN_BYTES;
};

const openable = (value: unknown): boolean => typeof value === 'string'
  || (isObject(value) && (Array.isArray(value) || value instanceof Map || value instanceof Set || isBytes(value) || isPlainRecord(value)));

export function weighValue(value: unknown, limit: SliceBudget, visited?: { nodes: number }): SliceWeight | null {
  const stack: unknown[] = [value];
  let nodes = 0;
  let bytes = 0;
  const over = (pending: number) => nodes + pending > limit.nodes || bytes > limit.bytes;
  while (stack.length > 0) {
    const next = stack.pop();
    nodes++;
    bytes += valueBytes(next);
    if (visited) visited.nodes++;
    if (isObject(next)) {
      if (Array.isArray(next)) {
        if (over(stack.length + next.length)) return null;
        for (let at = 0; at < next.length; at++) stack.push(next[at]);
      } else if (next instanceof Map) {
        if (over(stack.length + 2 * next.size)) return null;
        for (const [key, item] of next) stack.push(key, item);
      } else if (next instanceof Set) {
        if (over(stack.length + next.size)) return null;
        for (const item of next) stack.push(item);
      } else if (isPlainRecord(next)) {
        for (const key in next) {
          if (!own(next, key)) continue;
          bytes += textBytes(key);
          stack.push(next[key]);
          if (over(stack.length)) return null;
        }
      }
    }
    if (over(stack.length)) return null;
  }
  return { nodes, bytes };
}

type Frame =
  | { readonly kind: 'list'; readonly items: readonly unknown[]; at: number; readonly root: boolean }
  | { readonly kind: 'record'; readonly record: Fields; readonly keys: readonly string[]; at: number; phase: 'entry' | 'key' | 'value' }
  | { readonly kind: 'text'; readonly text: string; at: number }
  | { readonly kind: 'bytes'; readonly bytes: Uint8Array; at: number };

type Room = (nodes: number, bytes: number) => boolean;
type Take = (nodes: number, bytes: number, ...parts: unknown[]) => void;

export class ValueCursor {
  private readonly stack: Frame[];
  weighed = 0;
  sentNodes = 0;

  constructor(value: unknown) {
    this.stack = [{ kind: 'list', items: [value], at: 0, root: true }];
  }

  get done(): boolean {
    return this.stack.length === 0;
  }

  next(budget: SliceBudget): SliceOps {
    if (budget.nodes < 8 || budget.bytes < MIN_SLICE_BYTES) {
      throw new RangeError(`Een brok heeft minstens 8 knopen en ${MIN_SLICE_BYTES} bytes nodig.`);
    }
    const ops: unknown[] = [];
    const used: SliceWeight = { nodes: 0, bytes: OPS_HEADER_BYTES };
    const room: Room = (nodes, bytes) => used.nodes + nodes <= budget.nodes && used.bytes + bytes <= budget.bytes;
    const take: Take = (nodes, bytes, ...parts) => {
      used.nodes += nodes;
      used.bytes += bytes;
      ops.push(...parts);
    };
    const sendWhole = (value: unknown, weight: SliceWeight) => {
      take(1 + weight.nodes, TAG_BYTES + SLOT_BYTES + weight.bytes, VALUE, value);
      this.sentNodes += weight.nodes;
    };
    while (this.stack.length > 0) {
      const frame = this.stack[this.stack.length - 1]!;
      if (frame.kind === 'text' || frame.kind === 'bytes') {
        const length = frame.kind === 'text' ? frame.text.length : frame.bytes.byteLength;
        if (frame.at < length) {
          const unit = frame.kind === 'text' ? 2 : 1;
          const fixed = TAG_BYTES + SLOT_BYTES + (frame.kind === 'text' ? TEXT_HEADER_BYTES : VIEW_BYTES);
          if (!room(3, fixed + OP_BYTES + unit)) break;
          const space = Math.floor((budget.bytes - used.bytes - fixed - OP_BYTES) / unit);
          if (ops.length > 0 && space < LONG_STRING_CHARS && length - frame.at > space) break;
          const end = Math.min(length, frame.at + space);
          const piece = frame.kind === 'text' ? frame.text.slice(frame.at, end) : frame.bytes.slice(frame.at, end);
          take(2, fixed + unit * (end - frame.at), VALUE, piece);
          frame.at = end;
          continue;
        }
      } else if (frame.kind === 'record') {
        if (frame.at < frame.keys.length) {
          const key = frame.keys[frame.at]!;
          const value = frame.record[key];
          const keyBytes = TAG_BYTES + SLOT_BYTES + textBytes(key);
          if (frame.phase === 'entry') {
            const weight = this.weigh(value, budget, 2, keyBytes + TAG_BYTES + SLOT_BYTES);
            if (weight) {
              if (!room(2 + weight.nodes, keyBytes + TAG_BYTES + SLOT_BYTES + weight.bytes)) break;
              take(1, keyBytes, KEY, key);
              sendWhole(value, weight);
              frame.at++;
              continue;
            }
            frame.phase = 'key';
          }
          if (frame.phase === 'key') {
            if (room(1, keyBytes)) take(1, keyBytes, KEY, key);
            else if (OPS_HEADER_BYTES + keyBytes <= budget.bytes || !room(4, 4 * OP_BYTES)) break;
            else {
              take(1, OP_BYTES, KEY_TEXT, undefined);
              this.stack.push({ kind: 'text', text: key, at: 0 });
            }
            frame.phase = 'value';
            continue;
          }
          if (!openable(value)) {
            const weight = this.weigh(value, budget, 1, TAG_BYTES + SLOT_BYTES);
            if (!weight) throw new TypeError('Een waarde past niet in een brok en is niet te splitsen.');
            if (!room(1 + weight.nodes, TAG_BYTES + SLOT_BYTES + weight.bytes)) break;
            sendWhole(value, weight);
          } else if (!this.open(value, room, take)) break;
          frame.at++;
          frame.phase = 'entry';
          continue;
        }
      } else if (frame.at < frame.items.length) {
        const value = frame.items[frame.at];
        const weight = this.weigh(value, budget, 1, TAG_BYTES + SLOT_BYTES);
        if (weight) {
          if (!room(1 + weight.nodes, TAG_BYTES + SLOT_BYTES + weight.bytes)) break;
          sendWhole(value, weight);
          frame.at++;
          continue;
        }
        if (!this.open(value, room, take)) break;
        frame.at++;
        continue;
      }
      if (frame.kind === 'list' && frame.root) {
        this.stack.pop();
        continue;
      }
      if (!room(1, OP_BYTES)) break;
      take(1, OP_BYTES, END, undefined);
      this.stack.pop();
    }
    if (ops.length === 0 && this.stack.length > 0) throw new RangeError('Een brok bleef leeg.');
    return ops;
  }

  private weigh(value: unknown, budget: SliceBudget, overheadNodes: number, overheadBytes: number): SliceWeight | null {
    const visited = { nodes: 0 };
    const weight = weighValue(value, { nodes: budget.nodes - overheadNodes, bytes: budget.bytes - OPS_HEADER_BYTES - overheadBytes }, visited);
    this.weighed += visited.nodes;
    return weight;
  }

  private open(value: unknown, room: Room, take: Take): boolean {
    const opened = (tag: number, payload: unknown, payloadNodes: number, payloadBytes: number, frame: () => Frame) => {
      if (!room(2 + payloadNodes, 2 * OP_BYTES + payloadBytes)) return false;
      take(1 + payloadNodes, OP_BYTES + payloadBytes, tag, payload);
      this.stack.push(frame());
      return true;
    };
    if (typeof value === 'string') return opened(TEXT, undefined, 0, 0, () => ({ kind: 'text', text: value, at: 0 }));
    if (Array.isArray(value)) return opened(LIST, undefined, 0, 0, () => ({ kind: 'list', items: value, at: 0, root: false }));
    if (value instanceof Map) return opened(MAP, undefined, 0, 0, () => ({ kind: 'list', items: [...value].flat(), at: 0, root: false }));
    if (value instanceof Set) return opened(SET, undefined, 0, 0, () => ({ kind: 'list', items: [...value], at: 0, root: false }));
    if (isObject(value) && isBytes(value)) {
      const type = byteTypeOf(value);
      if (type === null) throw new TypeError('Een onbekende bytereeks past niet in een brok.');
      const bytes = bytesOf(value);
      return opened(BYTES, [type, bytes.byteLength], 3, LIST_BYTES + 2 * SLOT_BYTES + textBytes(type) + PLAIN_BYTES,
        () => ({ kind: 'bytes', bytes, at: 0 }));
    }
    if (isPlainRecord(value)) {
      return opened(RECORD, undefined, 0, 0, () => ({ kind: 'record', record: value, keys: Object.keys(value), at: 0, phase: 'entry' }));
    }
    throw new TypeError('Een waarde past niet in een brok en is niet te splitsen.');
  }
}

type Assembly =
  | { readonly tag: typeof LIST | typeof MAP | typeof SET | typeof TEXT | typeof KEY_TEXT; readonly items: unknown[] }
  | { readonly tag: typeof RECORD; readonly entries: [string, unknown][]; key: string | null }
  | { readonly tag: typeof BYTES; readonly type: ByteType; readonly bytes: Uint8Array<ArrayBuffer>; at: number };

export class ValueBuilder {
  private readonly stack: Assembly[] = [{ tag: LIST, items: [] }];

  add(ops: SliceOps): void {
    if (!Array.isArray(ops) || ops.length % 2 !== 0) throw new MirrorMismatchError('een brok heeft geen paren');
    for (let at = 0; at < ops.length; at += 2) {
      const tag = ops[at];
      const payload = ops[at + 1];
      switch (tag) {
        case VALUE: this.child(payload); break;
        case KEY: {
          const top = this.top();
          if (top.tag !== RECORD || top.key !== null || typeof payload !== 'string') throw new MirrorMismatchError('sleutel zonder record');
          top.key = payload;
          break;
        }
        case KEY_TEXT: {
          const top = this.top();
          if (top.tag !== RECORD || top.key !== null) throw new MirrorMismatchError('sleutel zonder record');
          this.stack.push({ tag: KEY_TEXT, items: [] });
          break;
        }
        case RECORD: this.stack.push({ tag: RECORD, entries: [], key: null }); break;
        case LIST: case MAP: case SET: case TEXT: this.stack.push({ tag: tag as typeof LIST, items: [] }); break;
        case BYTES: {
          const [type, length] = Array.isArray(payload) ? payload : [];
          if (typeof type !== 'string' || !Object.prototype.hasOwnProperty.call(BYTE_TYPES, type)
            || !Number.isSafeInteger(length) || length < 0) throw new MirrorMismatchError('onbekende bytereeks');
          this.stack.push({ tag: BYTES, type: type as ByteType, bytes: new Uint8Array(length as number), at: 0 });
          break;
        }
        case END: {
          if (this.stack.length < 2) throw new MirrorMismatchError('einde zonder begin');
          const done = this.stack.pop()!;
          const value = this.finish(done);
          if (done.tag !== KEY_TEXT) {
            this.child(value);
            break;
          }
          const record = this.top();
          if (record.tag !== RECORD || record.key !== null) throw new MirrorMismatchError('sleutel zonder record');
          record.key = value as string;
          break;
        }
        default: throw new MirrorMismatchError('onbekende stap in een brok');
      }
    }
  }

  result(): unknown {
    const root = this.stack[0]!;
    if (this.stack.length !== 1 || root.tag !== LIST || root.items.length !== 1) throw new MirrorMismatchError('onvolledige overdracht');
    return root.items[0];
  }

  private top(): Assembly {
    return this.stack[this.stack.length - 1]!;
  }

  private child(value: unknown): void {
    const top = this.top();
    if (top.tag === RECORD) {
      if (top.key === null) throw new MirrorMismatchError('waarde zonder sleutel');
      top.entries.push([top.key, value]);
      top.key = null;
    } else if (top.tag === BYTES) {
      if (!(value instanceof Uint8Array) || top.at + value.byteLength > top.bytes.byteLength) throw new MirrorMismatchError('bytes passen niet');
      top.bytes.set(value, top.at);
      top.at += value.byteLength;
    } else if (top.tag === TEXT || top.tag === KEY_TEXT) {
      if (typeof value !== 'string') throw new MirrorMismatchError('geen tekst');
      top.items.push(value);
    } else if (top.tag === LIST && this.stack.length === 1 && top.items.length > 0) {
      throw new MirrorMismatchError('meer dan één waarde');
    } else top.items.push(value);
  }

  private finish(done: Assembly): unknown {
    switch (done.tag) {
      case RECORD:
        if (done.key !== null) throw new MirrorMismatchError('sleutel zonder waarde');
        return Object.fromEntries(done.entries);
      case LIST: return done.items;
      case TEXT: case KEY_TEXT: return done.items.join('');
      case SET: return new Set(done.items);
      case MAP: {
        if (done.items.length % 2 !== 0) throw new MirrorMismatchError('sleutel zonder waarde in een kaart');
        const map = new Map<unknown, unknown>();
        for (let at = 0; at < done.items.length; at += 2) map.set(done.items[at], done.items[at + 1]);
        return map;
      }
      case BYTES: {
        if (done.at !== done.bytes.byteLength) throw new MirrorMismatchError('bytes onvolledig');
        if (done.type === 'ArrayBuffer') return done.bytes.buffer;
        const View = BYTE_TYPES[done.type] as unknown as new (buffer: ArrayBuffer) => ArrayBufferView;
        return new View(done.bytes.buffer);
      }
    }
  }
}

export interface PartialInput {
  readonly base: number | null;
  readonly version: number;
  readonly builder: ValueBuilder;
  next: number;
}

export class WorkerMirrors extends Map<string, MirroredInput> {
  readonly partial = new Map<string, PartialInput>();
  readonly pendingAppends = new Map<string, { readonly sha256: string;
    readonly finish: () => Promise<Omit<IfcSource, 'bytes' | 'opened'>> }>();
  opened?: MergeSourceScan & { readonly id: number; native?: NativeRenameScope | null };
  override delete(document: string): boolean {
    this.partial.delete(document);
    this.pendingAppends.delete(document);
    return super.delete(document);
  }
  override clear(): void {
    this.partial.clear();
    this.pendingAppends.clear();
    this.opened = undefined;
    super.clear();
  }
}
