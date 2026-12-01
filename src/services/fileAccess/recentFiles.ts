import type { FileRef } from './index';
import { idbGetAll, openDb } from '@/utils/idb';
import { generateId } from '@/utils/id';
import { basename } from '@/utils/filePath';

/** Recent-bestand-entry. `ref` is herbruikbaar (Tauri-pad, Chromium-handle of site-bestand). */
export interface RecentEntry {
  id: string;
  name: string;
  ref: FileRef;
  addedAt: number;
}

const DB = 'ops-recent-files';
const STORE = 'recents';
const MAX = 10;
const LEGACY_KEY = 'open-planner-studio-recent-files';
const handleIds = new WeakMap<FileSystemFileHandle, string>();

export function recentIdForHandle(handle: FileSystemFileHandle): string | undefined {
  return handleIds.get(handle);
}

/** Ref-identiteit voor dedupe: paden op string, handles op isSameEntry, site-bestanden op id. */
export async function sameRef(a: FileRef, b: FileRef): Promise<boolean> {
  if (a.kind === 'path' && b.kind === 'path') return a.path === b.path;
  // Een site-bestand houdt zijn id over alle versies heen: één entry per bestand, niet per versie.
  if (a.kind === 'site' && b.kind === 'site') return a.id === b.id;
  if (a.kind === 'handle' && b.kind === 'handle') {
    try { return await a.handle.isSameEntry(b.handle); } catch { return false; }
  }
  return false;
}

let recentTail: Promise<unknown> = Promise.resolve();

function inRecentOrder<T>(action: () => Promise<T>): Promise<T> {
  const run = recentTail.then(action, action);
  recentTail = run;
  return run;
}

async function writeRecents(entries: readonly RecentEntry[], removedIds: readonly string[] = []): Promise<boolean> {
  if (!entries.length && !removedIds.length) return true;
  try {
    const db = await openDb(DB, STORE);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
      try {
        const store = tx.objectStore(STORE);
        for (const entry of entries) store.put(entry);
        for (const id of removedIds) store.delete(id);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
    return true;
  } catch {
    return false;
  }
}

async function migrateLegacy(existing: RecentEntry[]): Promise<RecentEntry[]> {
  let paths: unknown;
  try {
    const raw = localStorage.getItem(LEGACY_KEY);
    paths = raw ? JSON.parse(raw) : [];
  } catch {
    return existing;
  }
  if (!Array.isArray(paths) || paths.length === 0) return existing;
  const knownPaths = new Set(existing.flatMap(entry => entry.ref.kind === 'path' ? [entry.ref.path] : []));
  const distinct = new Set(paths.filter((path): path is string => typeof path === 'string' && !knownPaths.has(path)));
  const start = existing.length ? Math.min(...existing.map(entry => entry.addedAt)) - 1 : Date.now();
  const migrated: RecentEntry[] = [...distinct].slice(0, Math.max(0, MAX - existing.length)).map((path, i) => ({
    id: generateId('recent'), name: basename(path), ref: { kind: 'path', path }, addedAt: start - i,
  }));
  if (!await writeRecents(migrated)) return existing;
  try { localStorage.removeItem(LEGACY_KEY); } catch { /* geen localStorage — negeren */ }
  return [...existing, ...migrated];
}

/** Lees de recents (MRU-gesorteerd), migreert eenmalig de oude localStorage-lijst. */
export function loadRecents(): Promise<RecentEntry[]> {
  return inRecentOrder(readRecents);
}

async function readRecents(): Promise<RecentEntry[]> {
  const all = await idbGetAll<RecentEntry>(DB, STORE);
  const migrated = await migrateLegacy(all);
  const entries = [...migrated].sort((a, b) => b.addedAt - a.addedAt).slice(0, MAX);
  for (const entry of entries) if (entry.ref.kind === 'handle') handleIds.set(entry.ref.handle, entry.id);
  return entries;
}

/** Voeg een bestand toe (MRU, dedupe op ref-identiteit, cap op MAX). Geeft de nieuwe lijst terug. */
export function addRecent(ref: FileRef, name: string, preserveHandleId = false): Promise<RecentEntry[]> {
  return inRecentOrder(() => prependRecent(ref, name, preserveHandleId));
}

async function prependRecent(ref: FileRef, name: string, preserveHandleId: boolean): Promise<RecentEntry[]> {
  const existing = await readRecents();
  const kept: RecentEntry[] = [];
  let existingId: string | undefined;
  for (const e of existing) {
    if (!(await sameRef(e.ref, ref))) kept.push(e);
    else if (preserveHandleId && ref.kind === 'handle') existingId = e.id;
  }
  const addedAt = Math.max(Date.now(), (existing[0]?.addedAt ?? 0) + 1);
  const entry: RecentEntry = { id: existingId ?? generateId('recent'), name, ref, addedAt };
  if (ref.kind === 'handle') handleIds.set(ref.handle, entry.id);
  const next = [entry, ...kept].slice(0, MAX);

  // Persisteer: nieuwe entry erin, verdrongen/gededupte entries eruit.
  const nextIds = new Set(next.map((e) => e.id));
  await writeRecents([entry], existing.filter(e => !nextIds.has(e.id)).map(e => e.id));
  return next;
}

/** Verwijder één entry (verdwenen/geweigerd bestand). Geeft de nieuwe lijst terug. */
export function removeRecent(id: string): Promise<RecentEntry[]> {
  return inRecentOrder(async () => {
    await writeRecents([], [id]);
    return readRecents();
  });
}
