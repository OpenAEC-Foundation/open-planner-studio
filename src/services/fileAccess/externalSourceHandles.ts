import { idbGetAll, idbGetOrThrow, idbPut } from '@/utils/idb';

const DB = 'ops-external-sources';
const STORE = 'handles';
const pendingWrites = new Map<string, Promise<void>>();
const latestChoice = new Map<string, number>();
let nextChoice = 0;

interface StoredSourceHandle {
  id: string;
  handle: FileSystemFileHandle;
}

export function beginExternalSourceHandleChoice(): number {
  return ++nextChoice;
}

export async function rememberExternalSourceHandle(projectId: string, handle: FileSystemFileHandle, choice: number): Promise<void> {
  const id = projectId.trim();
  if (!id || choice < (latestChoice.get(id) ?? 0)) return;
  latestChoice.set(id, choice);
  const entry: StoredSourceHandle = { id, handle };
  const previous = pendingWrites.get(id) ?? Promise.resolve();
  const write = previous.then(() => idbPut(DB, STORE, entry));
  pendingWrites.set(id, write);
  await write;
  if (pendingWrites.get(id) === write) pendingWrites.delete(id);
}

export async function loadExternalSourceHandle(projectId: string): Promise<FileSystemFileHandle | null> {
  const write = pendingWrites.get(projectId);
  if (write) await write;
  const entry = await idbGetOrThrow<StoredSourceHandle>(DB, STORE, projectId).catch(() => null);
  return entry?.id === projectId && entry.handle ? entry.handle : null;
}

export async function loadExternalSourceHandles(): Promise<Map<string, FileSystemFileHandle>> {
  if (pendingWrites.size > 0) await Promise.all(pendingWrites.values());
  const all = await idbGetAll<StoredSourceHandle>(DB, STORE);
  return new Map(all.filter(entry => entry && typeof entry.id === 'string' && entry.handle).map(entry => [entry.id, entry.handle]));
}
