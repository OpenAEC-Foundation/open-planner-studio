import { IFC_FOREIGN_SCAN_MAX_BYTES } from './stepScanner';
import {
  driveTargetScan, streamScanBytes, targetScanPush, type TargetModelScan, type TargetSource, type TargetStreamScan,
} from './targetModelScan';

export async function readerModelVerdict(bytes: Uint8Array | null): Promise<TargetModelScan> {
  if (!bytes || bytes.length > IFC_FOREIGN_SCAN_MAX_BYTES) return 'unreadable';
  const { ifcBuildingModelVerdict } = await import('../ifcReader');
  return ifcBuildingModelVerdict(new TextDecoder().decode(bytes));
}

export async function settleTargetScan(scan: TargetStreamScan, whole: () => Promise<Uint8Array | null>): Promise<TargetModelScan> {
  return scan === 'irregular' ? readerModelVerdict(await whole()) : scan;
}

export interface TrackedTargetSource extends Pick<TargetSource, 'next' | 'seek'> {
  readonly seen: number;
}

export function trackTargetSource(source: Pick<TargetSource, 'next' | 'seek'>): TrackedTargetSource {
  let at = 0;
  let seen = 0;
  return {
    get seen() { return seen; },
    next: async () => {
      const chunk = await source.next();
      if (chunk) { at += chunk.length; if (at > seen) seen = at; }
      return chunk;
    },
    seek: async (offset) => { at = offset; await source.seek(offset); },
  };
}

export async function readWholeTarget(source: TrackedTargetSource): Promise<Uint8Array | null> {
  const seen = source.seen;
  await source.seek(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const chunk = await source.next();
    if (chunk === null) break;
    size += chunk.length;
    if (size > IFC_FOREIGN_SCAN_MAX_BYTES) return null;
    chunks.push(chunk);
  }
  if (size < seen) throw new Error(`De bron eindigt na terugspoelen op ${size}, maar was al tot ${seen} gelezen.`);
  if (chunks.length === 1) return chunks[0];
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
  return bytes;
}

export async function scanTargetBytes(bytes: Uint8Array): Promise<TargetModelScan> {
  return settleTargetScan(streamScanBytes(bytes), async () => bytes);
}

export async function scanTargetSource(source: TargetSource): Promise<TargetModelScan> {
  try {
    const tracked = trackTargetSource(source);
    return await settleTargetScan(await driveTargetScan(tracked, targetScanPush()), () => readWholeTarget(tracked));
  } finally {
    await source.close?.();
  }
}

export function scanTargetBlob(blob: Blob): Promise<TargetModelScan> {
  let reader = blob.stream().getReader();
  const cancel = async () => { try { await reader.cancel(); } catch { } };
  return scanTargetSource({
    next: async () => { const r = await reader.read(); return r.done ? null : r.value; },
    seek: async (offset) => { await cancel(); reader = blob.slice(offset).stream().getReader(); },
    close: cancel,
  });
}
