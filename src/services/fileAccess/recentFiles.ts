import { sameFileRef, type FileRef } from './fileRef';
import { idbDelete, idbGetAll, openDb } from '@/utils/idb';
import { generateId } from '@/utils/id';
import { basename } from '@/utils/filePath';

/** Recent-bestand-entry. `ref` is herbruikbaar (Tauri-pad, Chromium-handle of site-bestand). */
export interface RecentEntry {
  id: string;
  name: string;
  ref: FileRef;
  addedAt: number;
  ifcxSchema?: string;
  ifcxPlannings?: string[];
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
  return sameFileRef(a, b);
}

let recentTail: Promise<unknown> = Promise.resolve();

function inRecentOrder<T>(action: () => Promise<T>): Promise<T> {
  const run = recentTail.then(action, action);
  recentTail = run;
  return run;
}

async function updateStoredRecents<T>(update: (rows: RecentEntry[], store: IDBObjectStore) => T): Promise<T> {
  const db = await openDb(DB, STORE);
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    let result: T;
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
    const store = tx.objectStore(STORE);
    const read = store.getAll();
    read.onerror = () => reject(read.error);
    read.onsuccess = () => {
      try {
        result = update(read.result as RecentEntry[], store);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    };
  });
}

async function migrateLegacy(): Promise<RecentEntry[] | null> {
  try {
    const raw = localStorage.getItem(LEGACY_KEY);
    if (!raw) return null;
    const paths: unknown = JSON.parse(raw);
    if (!Array.isArray(paths) || paths.length === 0) return null;
    const entries = await updateStoredRecents((existing, store) => {
      const knownPaths = new Set(existing.flatMap(entry => entry.ref.kind === 'path' ? [entry.ref.path] : []));
      const distinct = new Set(paths.filter((path): path is string => typeof path === 'string' && !knownPaths.has(path)));
      const start = existing.length
        ? existing.reduce((oldest, entry) => Math.min(oldest, entry.addedAt), Infinity) - 1
        : Date.now();
      const migrated: RecentEntry[] = [...distinct].slice(0, Math.max(0, MAX - existing.length)).map((path, i) => ({
        id: generateId('recent'), name: basename(path), ref: { kind: 'path', path },
        addedAt: start - i,
      }));
      for (const entry of migrated) store.put(entry);
      return [...existing, ...migrated];
    });
    try { if (localStorage.getItem(LEGACY_KEY) === raw) localStorage.removeItem(LEGACY_KEY); } catch {}
    return entries;
  } catch {
    return null;
  }
}

/** Lees de recents (MRU-gesorteerd), migreert eenmalig de oude localStorage-lijst. */
export function loadRecents(): Promise<RecentEntry[]> {
  return inRecentOrder(async () => visibleRecents(await readRecents()));
}

async function readRecents(): Promise<RecentEntry[]> {
  return (await migrateLegacy()) ?? idbGetAll<RecentEntry>(DB, STORE);
}

function recentFirst(a: RecentEntry, b: RecentEntry): number {
  return b.addedAt - a.addedAt;
}

function visibleRecents(rows: RecentEntry[]): RecentEntry[] {
  const entries = [...rows].sort(recentFirst).slice(0, MAX);
  for (const entry of entries) if (entry.ref.kind === 'handle') handleIds.set(entry.ref.handle, entry.id);
  return entries;
}

/** Voeg een bestand toe (MRU, dedupe op ref-identiteit, cap op MAX). Geeft de nieuwe lijst terug. */
export function addRecent(ref: FileRef, name: string, preserveHandleId = false, ifcxSchema?: string, ifcxPlannings?: string[]): Promise<RecentEntry[]> {
  return inRecentOrder(() => changeRecent(ref, name, preserveHandleId, undefined, ifcxSchema, ifcxPlannings));
}

export function removeRecentRef(ref: FileRef, fallback: RecentEntry[]): Promise<RecentEntry[]> {
  return inRecentOrder(() => changeRecent(ref, null, false, fallback));
}

async function changeRecent(ref: FileRef, name: string | null, preserveHandleId: boolean, fallback?: RecentEntry[], ifcxSchema?: string,
  ifcxPlannings?: string[]): Promise<RecentEntry[]> {
  let existing = await readRecents();
  for (;;) {
    const next = await withRecent(existing, ref, name, preserveHandleId, ifcxSchema, ifcxPlannings);
    const [entry] = next;
    const priorStamps = new Map(existing.map(row => [row.id, row.addedAt]));
    let conflict: RecentEntry[] | null;
    try {
      conflict = await updateStoredRecents((current, store) => {
        if (current.length !== priorStamps.size || current.some(row => !Object.is(priorStamps.get(row.id), row.addedAt))) {
          return current;
        }
        const keptIds = new Set(next.map(row => row.id));
        if (name !== null) store.put(entry);
        for (const row of current) if (!keptIds.has(row.id)) store.delete(row.id);
        return null;
      });
    } catch {
      return visibleRecents(fallback ? await withRecent(fallback, ref, null, false) : next);
    }
    if (conflict === null) return visibleRecents(next);
    existing = conflict;
  }
}

async function withRecent(rows: RecentEntry[], ref: FileRef, name: string | null, preserveHandleId: boolean, ifcxSchema?: string,
  ifcxPlannings?: string[]): Promise<RecentEntry[]> {
  const existing = [...rows].sort(recentFirst);
  const kept: RecentEntry[] = [];
  let existingId: string | undefined;
  let plannings = ifcxPlannings;
  for (const e of existing) {
    if (!(await sameRef(e.ref, ref))) { kept.push(e); continue; }
    if (preserveHandleId && ref.kind === 'handle') existingId ??= e.id;
    plannings ??= e.ifcxPlannings;
  }
  if (name === null) return kept;
  const addedAt = Math.max(Date.now(), (existing[0]?.addedAt ?? 0) + 1);
  const entry: RecentEntry = { id: existingId ?? generateId('recent'), name, ref, addedAt, ...(ifcxSchema !== undefined && { ifcxSchema }),
    ...(plannings?.length ? { ifcxPlannings: plannings } : {}) };
  return [entry, ...kept].slice(0, MAX);
}

const samePlannings = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every(planning => b.includes(planning));

export function noteRecentIfcx(ref: FileRef, ifcxSchema: string, ifcxPlannings?: readonly string[]): Promise<RecentEntry[] | null> {
  return inRecentOrder(async () => {
    let entry: RecentEntry | undefined;
    for (const row of await readRecents()) {
      if (await sameRef(row.ref, ref)) { entry = row; break; }
    }
    if (!entry) return null;
    const plannings = ifcxPlannings && !samePlannings(ifcxPlannings, entry.ifcxPlannings ?? []) ? [...ifcxPlannings] : undefined;
    if (entry.ifcxSchema === ifcxSchema && !plannings) return null;
    const { id, addedAt } = entry;
    await updateStoredRecents((current, store) => {
      const now = current.find(row => row.id === id && row.addedAt === addedAt);
      if (now) store.put({ ...now, ifcxSchema, ...(plannings ? { ifcxPlannings: plannings } : {}) });
    });
    return visibleRecents(await readRecents());
  });
}

/** Verwijder één entry (verdwenen/geweigerd bestand). Geeft de nieuwe lijst terug. */
export function removeRecent(id: string): Promise<RecentEntry[]> {
  return inRecentOrder(async () => {
    await idbDelete(DB, STORE, id);
    return visibleRecents(await readRecents());
  });
}
