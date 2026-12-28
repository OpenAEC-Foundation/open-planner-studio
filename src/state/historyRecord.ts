import { base64ToBytes, bytesToBase64 } from '@/utils/houseStyle';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import type { AdoptedHistoryEvent, DocumentHistoryDelta, SessionHistoryEvent } from './sessionHistory';
import type { DocumentPayload } from './documentContract';

export const HISTORY_RECORD_VERSION = 1;

const INLINE_TEXT = 80;

const MOST_REFERENCES = 1 << 24;

export interface HistoryRecord {
  version: typeof HISTORY_RECORD_VERSION;
  fits: string | null;
  pool: unknown[];
  events: RecordedEvent[];
}

interface RecordedEvent {
  label: string;
  undone?: true;
  byAssistant?: true;
  deltas: unknown;
}

export class UnfitHistory extends Error {}

const isContainer = (value: unknown): value is object => typeof value === 'object' && value !== null;

function runs(refs: readonly number[]): number[] {
  const out: number[] = [];
  for (let at = 0; at < refs.length;) {
    let length = 1;
    while (at + length < refs.length && refs[at + length] === refs[at] + length) length++;
    out.push(refs[at]);
    if (length > 1) out.push(-(length - 1));
    at += length;
  }
  return out;
}

class Writer {
  readonly pool: unknown[] = [];
  private readonly byText = new Map<string, number>();
  private readonly byObject = new WeakMap<object, number>();
  private readonly inline = new WeakMap<object, unknown>();

  pooled(value: object): number {
    const known = this.byObject.get(value);
    if (known !== undefined) return known;
    const encoded = this.node(value);
    const text = JSON.stringify(encoded);
    let ref = this.byText.get(text);
    if (ref === undefined) {
      ref = this.pool.push(encoded) - 1;
      this.byText.set(text, ref);
    }
    this.byObject.set(value, ref);
    return ref;
  }

  child(value: unknown): unknown {
    if (!isContainer(value)) return this.primitive(value);
    if (this.byObject.has(value)) return { $r: this.byObject.get(value) };
    if (this.inline.has(value)) return this.inline.get(value);
    const encoded = this.node(value);
    if (JSON.stringify(encoded).length < INLINE_TEXT) {
      this.inline.set(value, encoded);
      return encoded;
    }
    return { $r: this.pooled(value) };
  }

  private primitive(value: unknown): unknown {
    if (value === undefined) return { $u: 0 };
    if (typeof value === 'number' && !Number.isFinite(value)) return { $n: String(value) };
    if (typeof value === 'bigint' || typeof value === 'function' || typeof value === 'symbol') {
      throw new UnfitHistory(`A ${typeof value} cannot be written down.`);
    }
    return value;
  }

  private node(value: object): unknown {
    if (Array.isArray(value)) {
      return value.length > 0 && value.every(isContainer)
        ? { $a: runs(value.map((item) => this.pooled(item))) }
        : value.map((item) => this.child(item));
    }
    if (value instanceof Map) return { $m: runs([...value].map((entry) => this.pooled(entry))) };
    if (value instanceof Set) return { $s: [...value].map((item) => this.child(item)) };
    if (value instanceof Date) return { $d: value.toISOString() };
    if (value instanceof Uint8Array) return { $b: bytesToBase64(value) };
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new UnfitHistory('Only plain data can be written down.');
    const fields = Object.fromEntries(Object.entries(value).map(([key, field]) => [key, this.child(field)]));
    return Object.keys(fields).some((key) => key.startsWith('$')) ? { $o: fields } : fields;
  }
}

class Reader {
  private readonly made = new Map<number, unknown>();
  private references = 0;

  constructor(private readonly pool: readonly unknown[]) {}

  private unrun(encoded: unknown, below: number): number[] {
    if (!Array.isArray(encoded)) throw new UnfitHistory('A list of references is not a list.');
    const refs: number[] = [];
    for (const step of encoded) {
      if (!Number.isSafeInteger(step)) throw new UnfitHistory('A reference is not a whole number.');
      if (step < 0 && refs.length === 0) throw new UnfitHistory('A run of references has no start.');
      const first = step >= 0 ? step : refs[refs.length - 1] + 1;
      const count = step >= 0 ? 1 : -step;
      if (count > below - first) throw new UnfitHistory('A reference points outside what was written down.');
      this.references += count;
      if (this.references > MOST_REFERENCES) throw new UnfitHistory('The undo history holds more than this app reads.');
      for (let next = first; next < first + count; next++) refs.push(next);
    }
    return refs;
  }

  pooled(ref: unknown, below: number): unknown {
    if (!Number.isSafeInteger(ref) || (ref as number) < 0 || (ref as number) >= below) {
      throw new UnfitHistory('A reference points outside what was written down.');
    }
    const at = ref as number;
    if (!this.made.has(at)) this.made.set(at, this.value(this.pool[at], at));
    return this.made.get(at);
  }

  value(encoded: unknown, below: number): unknown {
    if (Array.isArray(encoded)) return encoded.map((item) => this.value(item, below));
    if (!isContainer(encoded)) return encoded;
    const tagged = encoded as Record<string, unknown>;
    const [tag] = Object.keys(tagged);
    const single = Object.keys(tagged).length === 1;
    if (single && tag === '$r') return this.pooled(tagged.$r, below);
    if (single && tag === '$a') return this.unrun(tagged.$a, below).map((ref) => this.pooled(ref, below));
    if (single && tag === '$m') return new Map(this.unrun(tagged.$m, below).map((ref) => this.entry(this.pooled(ref, below))));
    if (single && tag === '$s') return new Set(this.list(tagged.$s, below));
    if (single && tag === '$d') return new Date(String(tagged.$d));
    if (single && tag === '$u') return undefined;
    if (single && tag === '$n') return Number(tagged.$n);
    if (single && tag === '$b') return base64ToBytes(String(tagged.$b)) ?? new Uint8Array();
    const fields = single && tag === '$o' && isContainer(tagged.$o) ? tagged.$o as Record<string, unknown> : tagged;
    if (Object.keys(fields).some((key) => key.startsWith('$')) && fields === tagged) throw new UnfitHistory(`Unknown mark ${tag}.`);
    return Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, this.value(field, below)]));
  }

  private list(encoded: unknown, below: number): unknown[] {
    if (!Array.isArray(encoded)) throw new UnfitHistory('A set is not a list.');
    return encoded.map((item) => this.value(item, below));
  }

  private entry(pair: unknown): [unknown, unknown] {
    if (!Array.isArray(pair) || pair.length !== 2) throw new UnfitHistory('A map entry is not a pair.');
    return pair as [unknown, unknown];
  }
}

function ownDeltas(event: SessionHistoryEvent, documentId: string): DocumentHistoryDelta[] | null {
  const own = event.deltas.filter((delta): delta is DocumentHistoryDelta => delta.kind !== 'grid-preference');
  if (own.length === 0 || own.some((delta) => delta.documentId !== documentId)) return null;
  return own;
}

function stableText(value: unknown): string {
  return JSON.stringify(value, (_key, field: unknown) => (isContainer(field) && !Array.isArray(field)
    ? Object.fromEntries(Object.entries(field).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)))
    : field));
}

export function fitsRecord(record: unknown): Promise<string> {
  return precomputeSha256(new TextEncoder().encode(stableText(record)));
}

export function fitsSaved({ knownTargetFingerprint, ifcxReferences }: Pick<DocumentPayload, 'knownTargetFingerprint' | 'ifcxReferences'>): string | null {
  return knownTargetFingerprint ? JSON.stringify([knownTargetFingerprint.sha256, ifcxReferences?.planning ?? null]) : null;
}

export function writeHistory(events: readonly SessionHistoryEvent[], documentId: string, fits: string | null): HistoryRecord | null {
  const own = [...events].sort((left, right) => left.sequence - right.sequence)
    .map((event) => ({ event, deltas: ownDeltas(event, documentId) }))
    .filter((found): found is { event: SessionHistoryEvent; deltas: DocumentHistoryDelta[] } => found.deltas !== null);
  if (own.length === 0) return null;
  const writer = new Writer();
  const recorded = own.map(({ event, deltas }): RecordedEvent => ({
    label: event.label,
    ...(event.state === 'undone' ? { undone: true as const } : {}),
    ...(event.by === 'assistant' ? { byAssistant: true as const } : {}),
    deltas: writer.child(deltas.map(({ documentId: _documentId, ...delta }) => delta)),
  }));
  return { version: HISTORY_RECORD_VERSION, fits, pool: writer.pool, events: recorded };
}

const SNAPSHOT_LISTS = ['tasks', 'sequences', 'resources', 'assignments', 'calendars', 'baselines'] as const;

function documentDelta(raw: unknown, documentId: string): DocumentHistoryDelta {
  if (!isContainer(raw)) throw new UnfitHistory('A change is not an object.');
  const delta = raw as Record<string, unknown>;
  const sides = [delta.before, delta.after];
  if (!sides.every(isContainer)) throw new UnfitHistory('A change has no before and after.');
  if (delta.kind === 'document-data') {
    const fits = (side: Record<string, unknown>) => isContainer(side.project) && SNAPSHOT_LISTS.every((list) => side[list] === undefined || Array.isArray(side[list]));
    if (!sides.every((side) => fits(side as Record<string, unknown>))) throw new UnfitHistory('A change of the plan does not hold a plan.');
  } else if (delta.kind !== 'document-view') {
    throw new UnfitHistory(`Unknown kind of change ${String(delta.kind)}.`);
  }
  return { ...delta, documentId } as unknown as DocumentHistoryDelta;
}

export function readHistory(record: unknown, documentId: string, fits: string | null): AdoptedHistoryEvent[] {
  if (!isContainer(record)) throw new UnfitHistory('The undo history is not an object.');
  const { version, pool, events } = record as Partial<HistoryRecord>;
  if (version !== HISTORY_RECORD_VERSION) throw new UnfitHistory(`The undo history has version ${String(version)}; this app reads version ${HISTORY_RECORD_VERSION}.`);
  if (fits === null || (record as Partial<HistoryRecord>).fits !== fits) throw new UnfitHistory('It belongs to another version of the plan.');
  if (!Array.isArray(pool) || !Array.isArray(events)) throw new UnfitHistory('The undo history is incomplete.');
  const reader = new Reader(pool);
  for (let at = 0; at < pool.length; at++) reader.pooled(at, at + 1);
  return events.map((event): AdoptedHistoryEvent => {
    if (!isContainer(event) || typeof (event as RecordedEvent).label !== 'string') throw new UnfitHistory('A step has no name.');
    const { label, undone, byAssistant, deltas } = event as RecordedEvent;
    const read = reader.value(deltas, pool.length);
    if (!Array.isArray(read) || read.length === 0) throw new UnfitHistory(`Step ${label} changes nothing.`);
    const [first, ...rest] = read.map((delta) => documentDelta(delta, documentId));
    return {
      label,
      state: undone === true ? 'undone' : 'applied',
      ...(byAssistant === true ? { by: 'assistant' as const } : {}),
      deltas: [first, ...rest],
    };
  });
}

