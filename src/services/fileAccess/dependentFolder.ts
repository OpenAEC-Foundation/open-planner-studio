import { idbGetOrThrow, openDb } from '@/utils/idb';

const isTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export type DependentFolderRef =
  | { kind: 'path'; path: string }
  | { kind: 'handle'; handle: FileSystemDirectoryHandle; remember?: () => Promise<void> }
  | { kind: 'files'; files: File[] };

export interface DependentFolderFile {
  name: string;
  text: string;
}

function canPickDirectoryInBrowser(): boolean {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

function isIfcName(name: string): boolean {
  return name.toLowerCase().endsWith('.ifc');
}

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

function pickFilesViaInput(): Promise<File[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = '.ifc';
    input.addEventListener('cancel', () => resolve(null));
    input.onchange = () => {
      const files = [...(input.files ?? [])];
      resolve(files.length > 0 ? files : null);
    };
    input.click();
  });
}

export async function pickDependentFolder(
  project: { id: string; dependentProjectsFolder?: string }, current: () => boolean,
): Promise<DependentFolderRef | null> {
  if (isTauri()) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    if (!current()) return null;
    const path = project.dependentProjectsFolder;
    const selected = await open({ directory: true, multiple: false, ...(path ? { defaultPath: path } : {}) });
    return typeof selected === 'string' && selected ? { kind: 'path', path: selected } : null;
  }
  if (canPickDirectoryInBrowser()) {
    const start = await updateFolder(project.id, previous => ({ ...previous, issued: (previous.issued ?? 0) + 1 }));
    if (!current()) return null;
    try {
      const handle = await window.showDirectoryPicker!({
        mode: 'read', ...(start?.handle ? { startIn: start.handle } : { id: 'ops-dependent-projects' }),
      });
      const order = start?.issued;
      return {
        kind: 'handle', handle,
        async remember() {
          if (!order) return;
          await updateFolder(project.id, previous => (previous.applied ?? 0) < order
            ? { ...previous, handle, applied: order } : null);
        },
      };
    } catch (err) {
      if (isAbort(err)) return null;
      throw err;
    }
  }
  const files = await pickFilesViaInput();
  return files ? { kind: 'files', files } : null;
}

function joinPath(dir: string, name: string): string {
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
  return dir.endsWith(sep) ? `${dir}${name}` : `${dir}${sep}${name}`;
}

export async function* readDependentFolder(
  ref: DependentFolderRef, current: () => boolean,
): AsyncGenerator<DependentFolderFile> {
  let read = false;
  let failure: { error: unknown } | undefined;
  const loaded = (name: string, text: string) => {
    read = true;
    return { name, text };
  };
  if (ref.kind === 'path') {
    const { readDir, readTextFile } = await import('@tauri-apps/plugin-fs');
    if (!current()) return;
    const entries = await readDir(ref.path);
    for (const entry of entries) {
      if (!current()) return;
      if (!entry.isFile || !isIfcName(entry.name)) continue;
      const name = joinPath(ref.path, entry.name);
      try { yield loaded(name, await readTextFile(name)); } catch (error) { failure = { error }; }
    }
  } else if (ref.kind === 'handle') {
    for await (const entry of ref.handle.values()) {
      if (!current()) return;
      if (entry.kind !== 'file' || !isIfcName(entry.name)) continue;
      try {
        const file = await (entry as FileSystemFileHandle).getFile();
        if (!current()) return;
        yield loaded(entry.name, await file.text());
      } catch (error) { failure = { error }; }
    }
  } else {
    for (const file of ref.files) {
      if (!current()) return;
      if (!isIfcName(file.name)) continue;
      try { yield loaded(file.name, await file.text()); } catch (error) { failure = { error }; }
    }
  }
  if (!read && failure) throw failure.error;
}

const DB = 'ops-dependent-folders';
const STORE = 'folders';

interface StoredFolder {
  id: string;
  handle?: FileSystemDirectoryHandle;
  issued?: number;
  applied?: number;
}

async function updateFolder(
  id: string, change: (previous: StoredFolder) => StoredFolder | null,
): Promise<StoredFolder | null> {
  try {
    const db = await openDb(DB, STORE);
    return await new Promise<StoredFolder | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const request = store.get(id);
      let next: StoredFolder | null = null;
      request.onsuccess = () => {
        next = change(request.result ?? { id });
        if (next) {
          try { store.put(next); } catch { tx.abort(); }
        }
      };
      tx.oncomplete = () => resolve(next);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    return null;
  }
}

export async function rememberedDependentFolderHandle(projectId: string): Promise<FileSystemDirectoryHandle | null> {
  if (!projectId || typeof indexedDB === 'undefined') return null;
  const entry = await idbGetOrThrow<StoredFolder>(DB, STORE, projectId).catch(() => null);
  return entry?.handle ?? null;
}

export async function dependentFolderPermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
  try {
    return (await handle.queryPermission?.({ mode: 'read' })) === 'granted';
  } catch {
    return false;
  }
}
