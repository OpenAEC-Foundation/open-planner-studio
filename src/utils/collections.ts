import { hasOwn } from '@/utils/guards';

const frozenArrays = new WeakSet<readonly unknown[]>();

export function isFrozenArray(items: readonly unknown[]): boolean {
  if (frozenArrays.has(items)) return true;
  if (!Object.isFrozen(items)) return false;
  frozenArrays.add(items);
  return true;
}

export function freezeArray<T>(items: T[]): readonly T[] {
  if (frozenArrays.has(items)) return items;
  Object.freeze(items);
  frozenArrays.add(items);
  return items;
}

export function groupBy<T, K>(items: Iterable<T>, keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

export function invertRecord<K extends PropertyKey, V extends PropertyKey>(record: Readonly<Record<K, V>>): Record<V, K> {
  const inverse = Object.create(null) as Record<V, K>;
  for (const key of Object.keys(record) as K[]) inverse[record[key]] = key;
  return inverse;
}

export function ownValue<V>(record: Readonly<Record<string, V>> | undefined, key: string): V | undefined {
  return record && hasOwn(record, key) ? record[key] : undefined;
}

export function recordById<T>(entries: Iterable<readonly [string, T]> = []): Record<string, T> {
  const record: Record<string, T> = Object.create(null);
  for (const [id, value] of entries) record[id] = value;
  return record;
}

export function completeSteps<T>(steps: Generator<void, T>): T {
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

export function minOf(values: Iterable<number>): number {
  let min = Infinity;
  for (const value of values) {
    if (Number.isNaN(value)) return NaN;
    if (value < min || (value === 0 && min === 0 && Object.is(value, -0))) min = value;
  }
  return min;
}

export function maxOf(values: Iterable<number>): number {
  let max = -Infinity;
  for (const value of values) {
    if (Number.isNaN(value)) return NaN;
    if (value > max || (value === 0 && max === 0 && Object.is(max, -0))) max = value;
  }
  return max;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
