import { isTauri } from '@/utils/platform';
import type { CompanyLibrary } from '@/types/library';
import { writeTextFileAtomic } from '@/services/fileAccess/atomicWrite';
import { createSerialQueue } from '@/services/asyncUtil';
import { idbGetOrThrow, idbPutOrThrow } from '@/utils/idb';

const LIBRARY_FILE = 'ops-library.json';

const DB = 'ops-library';
const STORE = 'library';
const KEY_PATH = 'key';
const RECORD_KEY = 'library';

interface LibraryRecord {
  key: string;
  value: unknown;
}

async function loadWeb(): Promise<unknown> {
  if (typeof indexedDB === 'undefined') return null;
  const record = await idbGetOrThrow<LibraryRecord>(DB, STORE, RECORD_KEY, KEY_PATH);
  return record?.value ?? null;
}

async function keepCopyWeb(stamp: string): Promise<null> {
  await idbPutOrThrow(DB, STORE, { key: `${RECORD_KEY}-unreadable-${stamp}`, value: await loadWeb() }, KEY_PATH);
  return null;
}

async function saveWeb(lib: CompanyLibrary): Promise<void> {
  await idbPutOrThrow(DB, STORE, { key: RECORD_KEY, value: lib }, KEY_PATH);
}

async function loadTauri(): Promise<unknown> {
  const { readTextFile, exists } = await import('@tauri-apps/plugin-fs');
  const { appDataDir, join } = await import('@tauri-apps/api/path');
  const path = await join(await appDataDir(), LIBRARY_FILE);
  if (!(await exists(path))) return null;
  const text = await readTextFile(path);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

async function keepCopyTauri(stamp: string): Promise<string> {
  const { copyFile } = await import('@tauri-apps/plugin-fs');
  const { appDataDir, join } = await import('@tauri-apps/api/path');
  const dir = await appDataDir();
  const copy = await join(dir, `ops-library-unreadable-${stamp}.json`);
  await copyFile(await join(dir, LIBRARY_FILE), copy);
  return copy;
}

async function saveTauri(lib: CompanyLibrary): Promise<void> {
  const { mkdir } = await import('@tauri-apps/plugin-fs');
  const { appDataDir } = await import('@tauri-apps/api/path');
  const dir = await appDataDir();
  await mkdir(dir, { recursive: true });
  await writeTextFileAtomic(dir, LIBRARY_FILE, JSON.stringify(lib));
}

export function loadLibrary(): Promise<unknown> {
  return isTauri() ? loadTauri() : loadWeb();
}

export function keepUnreadableLibraryCopy(): Promise<string | null> {
  const stamp = new Date().toISOString().replace(/\D/g, '');
  return isTauri() ? keepCopyTauri(stamp) : keepCopyWeb(stamp);
}

const saveQueue = createSerialQueue();
let pending: { source?: object; latest: CompanyLibrary; saved: boolean } | undefined;
let unsaved: CompanyLibrary | undefined;

export function whenLibraryWritesIdle(): Promise<void> | null {
  const last = saveQueue.idle();
  return last && last.then(() => whenLibraryWritesIdle() ?? undefined);
}

export async function flushLibraryWrites(): Promise<void> {
  for (;;) {
    const writing = saveQueue.idle();
    if (writing) await writing;
    else if (unsaved) await saveLibrary(unsaved);
    else return;
  }
}

export function saveLibrary(lib: CompanyLibrary, source?: object): Promise<void> {
  const batch = source && pending?.source === source ? pending : { source, latest: lib, saved: false };
  const first = pending !== batch;
  pending = batch;
  batch.latest = lib;
  const result = saveQueue.run(async () => {
    if (pending === batch) pending = undefined;
    if (batch.saved) return;
    const save = isTauri() ? saveTauri : saveWeb;
    if (!first || !source) return save(lib);
    const saveLatest = () => save(batch.latest);
    try {
      await saveLatest().catch(saveLatest);
      batch.saved = true;
    } catch (error) {
      if (batch.latest === lib) throw error;
      await save(lib);
    }
  });
  void result.then(() => { unsaved = undefined; }, () => { unsaved = lib; });
  return result;
}
