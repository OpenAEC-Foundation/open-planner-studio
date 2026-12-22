import { sha256Hex } from '@/services/xerSourceArchive';
import { recoveryBase } from '@/services/recovery/recoveryPaths';
import { openDbStores } from '@/utils/idb';

export const SOURCE_COPY_DB = `ops-ifc-sources.${recoveryBase}`;
const BYTES = 'sources';
const REFERENCES = 'references';

export interface RecoverySourceCopy {
  readonly bytes: Uint8Array;
  readonly siteFileId: string | null;
  readonly siteFileVersion: string | null;
  readonly optional?: true;
}
interface CopyReference {
  id: string;
  documentKey: string;
  binding?: string;
  sha256: string;
  siteFileId: string | null;
  siteFileVersion: string | null;
}
export function sourceCopyReferenceKey(documentKey: string, sha256: string, binding?: string): string {
  return `${documentKey}::${sha256}${binding === undefined ? '' : `::${binding}`}`;
}

function sourceCopyBinding(siteFileId: string | null, siteFileVersion: string | null): string | undefined {
  return siteFileId === null ? undefined : sha256Hex(new TextEncoder().encode(JSON.stringify([siteFileId, siteFileVersion])));
}

async function existingDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(SOURCE_COPY_DB);
    let absent = false;
    let settled = false;
    request.onupgradeneeded = () => { absent = true; request.transaction!.abort(); };
    request.onblocked = () => { settled = true; reject(new Error('De opslag van IFC-bronkopieën is geblokkeerd.')); };
    request.onerror = () => { if (!settled) { settled = true; if (absent) resolve(null); else reject(request.error); } };
    request.onsuccess = () => {
      if (settled || absent) { request.result.close(); if (!settled) resolve(null); return; }
      settled = true;
      if (request.result.version !== 1) { request.result.close(); reject(new Error('Onbekende versie van de IFC-bronkopieën.')); return; }
      resolve(request.result);
    };
  });
}

export async function writeRecoverySourceCopy(
  documentKey: string, sha256: string, copy: RecoverySourceCopy,
): Promise<string | undefined> {
  const binding = sourceCopyBinding(copy.siteFileId, copy.siteFileVersion);
  const db = await openDbStores(SOURCE_COPY_DB, 1, [BYTES, REFERENCES]);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([BYTES, REFERENCES], 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('De IFC-bronkopie is niet bewaard.'));
    const sourceStore = tx.objectStore(BYTES);
    const request = sourceStore.getAllKeys();
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      try {
        if (!request.result.includes(sha256)) sourceStore.put({ id: sha256, bytes: copy.bytes });
        const reference: CopyReference = { id: sourceCopyReferenceKey(documentKey, sha256, binding), documentKey, sha256,
          ...(binding ? { binding } : {}), siteFileId: copy.siteFileId, siteFileVersion: copy.siteFileVersion };
        tx.objectStore(REFERENCES).put(reference);
      } catch (error) { reject(error); tx.abort(); }
    };
  });
  return binding;
}

export async function readRecoverySourceCopy(
  documentKey: string, sha256: string, binding?: string, requireReference = false,
): Promise<RecoverySourceCopy | null> {
  const db = await existingDatabase();
  if (!db) return null;
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction([BYTES, REFERENCES], 'readonly');
      const bytes = tx.objectStore(BYTES).get(sha256);
      const key = sourceCopyReferenceKey(documentKey, sha256, binding);
      const reference = tx.objectStore(REFERENCES).get(key);
      tx.onabort = tx.onerror = () => reject(tx.error);
      bytes.onerror = reference.onerror = () => reject(bytes.error ?? reference.error);
      let pending = 2;
      const done = () => {
        if (--pending) return;
        const value = bytes.result as { bytes?: unknown } | undefined;
        const target = reference.result as CopyReference | undefined;
        if (!(value?.bytes instanceof Uint8Array)) { resolve(null); return; }
        const siteFileId = typeof target?.siteFileId === 'string' ? target.siteFileId : null;
        const siteFileVersion = typeof target?.siteFileVersion === 'string' ? target.siteFileVersion : null;
        const matches = target?.id === key && target.documentKey === documentKey && target.sha256 === sha256
          && target.binding === binding && (!binding || sourceCopyBinding(siteFileId, siteFileVersion) === binding);
        if ((requireReference || binding) && !matches) {
          resolve(requireReference ? null : { bytes: value.bytes, siteFileId: null, siteFileVersion: null });
          return;
        }
        resolve({ bytes: value.bytes, siteFileId, siteFileVersion });
      };
      bytes.onsuccess = reference.onsuccess = done;
    });
  } finally { db.close(); }
}

export async function cleanupRecoverySourceCopies(
  generations: ReadonlySet<string>, references: ReadonlySet<string>, hashes: ReadonlySet<string>,
  transferredReferences: ReadonlySet<string>,
): Promise<void> {
  const db = await existingDatabase();
  if (!db) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([BYTES, REFERENCES], 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error);
      const refs = tx.objectStore(REFERENCES).getAll();
      const keys = tx.objectStore(BYTES).getAllKeys();
      refs.onerror = keys.onerror = () => reject(refs.error ?? keys.error);
      let pending = 2;
      const done = () => {
        if (--pending) return;
        const keptHashes = new Set(hashes);
        let changed = false;
        const all = refs.result as CopyReference[];
        if (all.some(r => !r || typeof r.documentKey !== 'string' || !/^[0-9a-f]{64}$/.test(r.sha256)
          || (r.binding !== undefined && (typeof r.binding !== 'string' || !/^[0-9a-f]{64}$/.test(r.binding)))
          || r.id !== sourceCopyReferenceKey(r.documentKey, r.sha256, r.binding))) { queueMicrotask(resolve); return; }
        for (const reference of all) {
          const generation = reference.documentKey.split('::')[0];
          if ((generations.has(generation) || transferredReferences.has(reference.id)) && !references.has(reference.id)) {
            tx.objectStore(REFERENCES).delete(reference.id); changed = true;
          } else keptHashes.add(reference.sha256);
        }
        for (const key of keys.result) {
          if (typeof key === 'string' && /^[0-9a-f]{64}$/.test(key) && !keptHashes.has(key)) { tx.objectStore(BYTES).delete(key); changed = true; }
        }
        if (!changed) queueMicrotask(resolve);
      };
      refs.onsuccess = keys.onsuccess = done;
    });
  } finally { db.close(); }
}
