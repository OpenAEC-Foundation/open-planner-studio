import type { ResourceAssignment } from '@/types/resource';
import type { Task } from '@/types/task';
import type { Snapshot } from './snapshot';
import { markScheduleStale } from './scheduleStale';

export interface ReadChain {
  readonly raw: Snapshot;
  readonly opened: Snapshot;
}

export type ReadBase = keyof ReadChain;

const CONFLICT = Symbol('conflict');
type Merged = unknown | typeof CONFLICT;

const MERGED_PER_PROPERTY: ReadonlySet<keyof Snapshot> = new Set<keyof Snapshot>(['project', 'calendar']);
const TOUCH_STAMPS: ReadonlySet<string> = new Set(['modifiedAt']);

function sameDeep(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b);
  }
  if (a instanceof Map || b instanceof Map) {
    return a instanceof Map && b instanceof Map && a.size === b.size
      && [...a].every(([key, value]) => b.has(key) && sameDeep(value, b.get(key)));
  }
  if (a instanceof Set || b instanceof Set) {
    return a instanceof Set && b instanceof Set && a.size === b.size && [...a].every(value => b.has(value));
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => sameDeep(item, b[index]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = (record: Record<string, unknown>) => Object.keys(record).filter(key => record[key] !== undefined);
  const leftKeys = keys(left);
  return leftKeys.length === keys(right).length && leftKeys.every(key => sameDeep(left[key], right[key]));
}

export const sortedKeys = (_key: string, value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).sort(([p], [q]) => (p < q ? -1 : p > q ? 1 : 0)))
  : value;

function assignmentContents(assignments: readonly ResourceAssignment[]): string[] {
  return assignments.map(({ id: _generated, ...content }) => JSON.stringify(content, sortedKeys)).sort();
}

const withoutSummaryUnits = (tasks: readonly Task[]): unknown[] => tasks.map(task => {
  if (task.childIds.length === 0) return task;
  const { durationUnit: _rolledUp, durationMinutes: _rolledUpMinutes, ...time } = task.time;
  return { ...task, time };
});

function sameApartFromSummaryUnits(key: string, a: unknown, b: unknown): boolean {
  return key === 'tasks' && Array.isArray(a) && Array.isArray(b)
    && sameDeep(withoutSummaryUnits(a as Task[]), withoutSummaryUnits(b as Task[]));
}

function sameRead(key: string, a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (key === 'tasks') return sameDeep(a, b) || sameApartFromSummaryUnits(key, a, b);
  if (key !== 'assignments' || !Array.isArray(a) || !Array.isArray(b)) return sameDeep(a, b);
  if (a.length !== b.length) return false;
  const left = assignmentContents(a as ResourceAssignment[]);
  const right = assignmentContents(b as ResourceAssignment[]);
  return left.every((content, index) => content === right[index]);
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Map) && !(value instanceof Set);

interface Outcome {
  kept: boolean;
  moved: boolean;
}

function mergeValue(
  user: unknown, bases: readonly { base: ReadBase; was: unknown; is: unknown }[], prefer: ReadBase | null,
  agrees: (base: ReadBase) => boolean, nested: boolean, outcome: Outcome,
): Merged {
  const hits = bases.filter(entry => user === entry.was || sameDeep(user, entry.was));
  const relevant = prefer ? bases.filter(entry => entry.base === prefer) : bases;
  if (relevant.every(entry => agrees(entry.base))) {
    if (hits.length === 0) outcome.kept = true;
    return user;
  }
  if (hits.length > 0) {
    const chosen = hits.find(entry => entry.base === prefer) ?? hits[0];
    if (!hits.every(entry => entry.is === chosen.is || sameDeep(entry.is, chosen.is)) && chosen.base !== prefer) return CONFLICT;
    outcome.moved = true;
    return chosen.is;
  }
  if (!nested || !isPlainObject(user) || !relevant.every(entry => isPlainObject(entry.was) && isPlainObject(entry.is))) return CONFLICT;
  const merged: Record<string, unknown> = {};
  const field = (value: unknown, name: string) => (isPlainObject(value) ? value[name] : undefined);
  const names = new Set([...Object.keys(user), ...bases.flatMap(entry => [entry.was, entry.is].filter(isPlainObject).flatMap(Object.keys))]);
  for (const name of names) {
    const inner = bases.map(entry => ({ base: entry.base, was: field(entry.was, name), is: field(entry.is, name) }));
    if (TOUCH_STAMPS.has(name) && inner.every(entry => !sameDeep(user[name], entry.was))) {
      if (user[name] !== undefined) merged[name] = user[name];
      continue;
    }
    const value = mergeValue(user[name], inner, prefer,
      base => sameRead(name, inner.find(entry => entry.base === base)!.was, inner.find(entry => entry.base === base)!.is),
      false, outcome);
    if (value === CONFLICT) return CONFLICT;
    if (value !== undefined) merged[name] = value;
  }
  return merged;
}

export function rereadRebase(opened: ReadChain, reread: ReadChain): (snapshot: Snapshot, prefer: ReadBase | null) => Snapshot | null {
  const agreement = new Map<string, boolean>();
  const agrees = (key: keyof Snapshot) => (base: ReadBase): boolean => {
    const id = `${base}:${key}`;
    let same = agreement.get(id);
    if (same === undefined) {
      same = sameRead(key, opened[base][key], reread[base][key]);
      agreement.set(id, same);
    }
    return same;
  };
  const summaryUnitsMoved = (['raw', 'opened'] as const).some(base => !sameDeep(opened[base].tasks, reread[base].tasks)
    && sameApartFromSummaryUnits('tasks', opened[base].tasks, reread[base].tasks));
  const memo = new Map<string, Map<Snapshot, Snapshot | null>>();
  return (snapshot, prefer) => {
    const lineage = `${prefer}`;
    let done = memo.get(lineage);
    if (!done) memo.set(lineage, done = new Map());
    if (done.has(snapshot)) return done.get(snapshot)!;
    const outcome: Outcome = { kept: false, moved: false };
    const out = {} as Record<keyof Snapshot, unknown>;
    let result: Snapshot | null = out as unknown as Snapshot;
    for (const key of Object.keys(reread.opened) as (keyof Snapshot)[]) {
      const bases = (['raw', 'opened'] as const).map(base => ({ base, was: opened[base][key], is: reread[base][key] }));
      const value = mergeValue(snapshot[key], bases, prefer, agrees(key), MERGED_PER_PROPERTY.has(key), outcome);
      if (value === CONFLICT) {
        result = null;
        break;
      }
      out[key] = value;
    }
    if (result && ((outcome.kept && outcome.moved) || summaryUnitsMoved)) markScheduleStale(result);
    done.set(snapshot, result);
    return result;
  };
}
