import { createRingLog } from '@/services/debug/ringLog';
import type { ActivityEntry } from './contracts';

export const MAX_ENTRIES = 500;

export const FIELD_CAP = 20 * 1024;

export const TRUNCATE_MARKER = '… truncated';

const ring = createRingLog<ActivityEntry>(MAX_ENTRIES);

export function capField(s: string): string {
  if (s.length <= FIELD_CAP) return s;
  return s.slice(0, FIELD_CAP) + TRUNCATE_MARKER;
}

export function record(entry: ActivityEntry): void {
  ring.push({
    ...entry,
    argsJson: capField(entry.argsJson),
    resultJson: capField(entry.resultJson),
  });
}

export function getEntries(): ActivityEntry[] {
  return ring.snapshot();
}

export function clear(): void {
  ring.clear();
}

export function subscribe(fn: (entries: ActivityEntry[]) => void): () => void {
  return ring.subscribe(fn);
}
