
import { isTauri } from '@/utils/platform';
import { generateId } from '@/utils/id';
import type { invoke as TauriInvoke } from '@tauri-apps/api/core';

/** Welke controle van het commando weigerde. Gelijk aan `RefusalReason` in `place_file.rs`. */
type PlaceFileRefusal = 'path-shape' | 'helper-name' | 'scope' | 'not-regular-file' | 'hard-linked';

export type PlaceFileOutcome =
  | { code: 'placed' }
  | { code: 'dir-not-synced'; message: string }
  | { code: 'target-exists' }
  | { code: 'unsupported'; message: string }
  | { code: 'refused'; reason: PlaceFileRefusal }
  | { code: 'source-changed' }
  | { code: 'io'; message: string };

const REFUSALS: readonly string[] = ['path-shape', 'helper-name', 'scope', 'not-regular-file', 'hard-linked'] satisfies PlaceFileRefusal[];

function describe(value: unknown): string {
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
}

/** Lees de waarde die het commando teruggaf (of waarmee het weigerde); al het andere is `io`. */
function toPlaceFileOutcome(value: unknown): PlaceFileOutcome {
  const record = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
  const message = typeof record.message === 'string' ? record.message : describe(value);
  switch (record.code) {
    case 'placed':
    case 'target-exists':
    case 'source-changed':
      return { code: record.code };
    case 'dir-not-synced':
    case 'unsupported':
    case 'io':
      return { code: record.code, message };
    case 'refused':
      if (typeof record.reason === 'string' && REFUSALS.includes(record.reason)) {
        return { code: 'refused', reason: record.reason as PlaceFileRefusal };
      }
      break;
  }
  return { code: 'io', message };
}

/** Verplaats `from` exclusief naar `to` (beide absolute paden in dezelfde map). */
export async function placeFileExclusive(from: string, to: string): Promise<PlaceFileOutcome> {
  if (!isTauri()) return { code: 'unsupported', message: 'not-tauri' };
  const { invoke } = await import('@tauri-apps/api/core');
  return placeFileExclusiveWith(invoke, from, to);
}

export async function placeFileExclusiveWith(invoke: typeof TauriInvoke, from: string, to: string): Promise<PlaceFileOutcome> {
  try {
    return toPlaceFileOutcome(await invoke('place_file_exclusive', { from, to }));
  } catch (error) {
    return toPlaceFileOutcome(error);
  }
}

export async function writeBackupExclusive(path: string, bytes: Uint8Array): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  const result = await invoke('write_backup_exclusive', bytes, {
    headers: { path: encodeURIComponent(path), id: generateId() },
  }).then(toPlaceFileOutcome, toPlaceFileOutcome);
  if (result.code === 'placed') return;
  if (result.code === 'dir-not-synced') {
    console.warn('MCP-backup: map niet gesynchroniseerd', result.message);
    return;
  }
  throw new Error('message' in result ? result.message : result.code === 'refused' ? result.reason : result.code);
}
