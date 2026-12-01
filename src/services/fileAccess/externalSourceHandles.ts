import { idbGetAll, idbPut } from '@/utils/idb';

const DB = 'ops-external-sources';
const STORE = 'handles';
const pendingWrites = new Map<string, Promise<void>>();

interface StoredSourceHandle {
  id: string;
  handle: FileSystemFileHandle;
}

export async function rememberExternalSourceHandle(projectId: string, handle: FileSystemFileHandle): Promise<void> {
  const id = projectId.trim();
  if (!id) return;
  const entry: StoredSourceHandle = { id, handle };
  const previous = pendingWrites.get(id) ?? Promise.resolve();
  const write = previous.then(() => idbPut(DB, STORE, entry));
  pendingWrites.set(id, write);
  await write;
  if (pendingWrites.get(id) === write) pendingWrites.delete(id);
}

export async function loadExternalSourceHandles(): Promise<Map<string, FileSystemFileHandle>> {
  if (pendingWrites.size > 0) await Promise.all(pendingWrites.values());
  const all = await idbGetAll<StoredSourceHandle>(DB, STORE);
  return new Map(all.filter(entry => entry && typeof entry.id === 'string' && entry.handle).map(entry => [entry.id, entry.handle]));
}
