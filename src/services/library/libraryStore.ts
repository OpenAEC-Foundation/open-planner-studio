import { isTauri } from '@/utils/platform';
import type { CompanyLibrary } from '@/types/library';
import { createDefaultLibrary } from '@/types/library';
import { writeTextFileAtomic } from '@/services/fileAccess/atomicWrite';
import { createSerialQueue } from '@/services/asyncUtil';
import { idbGet, idbPutOrThrow } from '@/utils/idb';

const LIBRARY_FILE = 'ops-library.json';

const DB = 'ops-library';
const STORE = 'library';
const KEY_PATH = 'key';
const RECORD_KEY = 'library';

interface LibraryRecord {
  key: string;
  value: CompanyLibrary;
}

async function loadWeb(): Promise<CompanyLibrary | null> {
  const record = await idbGet<LibraryRecord>(DB, STORE, RECORD_KEY, KEY_PATH);
  return record?.value ?? null;
}

async function saveWeb(lib: CompanyLibrary): Promise<void> {
  await idbPutOrThrow(DB, STORE, { key: RECORD_KEY, value: lib }, KEY_PATH);
}

async function loadTauri(): Promise<CompanyLibrary | null> {
  const { readTextFile, exists } = await import('@tauri-apps/plugin-fs');
  const { appDataDir, join } = await import('@tauri-apps/api/path');
  const path = await join(await appDataDir(), LIBRARY_FILE);
  if (!(await exists(path))) return null;
  try {
    return JSON.parse(await readTextFile(path)) as CompanyLibrary;
  } catch {
    return null;
  }
}

async function saveTauri(lib: CompanyLibrary): Promise<void> {
  const { mkdir } = await import('@tauri-apps/plugin-fs');
  const { appDataDir } = await import('@tauri-apps/api/path');
  const dir = await appDataDir();
  await mkdir(dir, { recursive: true });
  await writeTextFileAtomic(dir, LIBRARY_FILE, JSON.stringify(lib));
}

export async function loadLibrary(): Promise<CompanyLibrary> {
  const loaded = isTauri() ? await loadTauri() : await loadWeb();
  return loaded ?? createDefaultLibrary();
}

const saveQueue = createSerialQueue();

export function saveLibrary(lib: CompanyLibrary): Promise<void> {
  return saveQueue.run(() => (isTauri() ? saveTauri(lib) : saveWeb(lib)));
}
