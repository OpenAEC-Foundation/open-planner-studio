import { precomputeSha256 } from '@/services/xerSourceArchive';
import type { TargetFingerprint } from '@/state/documentContractTypes';
import { TARGET_CHUNK_BYTES, type SourceTargetContent } from './sourceTargetContent';
import type { TargetReaders } from './foreignSourceTarget';
import { fingerprintSeenOn, fingerprintStillOn, handleStamp, sameBytes, writtenBytesOf } from './fileStamps';

interface KnownTargetReader {
  size(): Promise<number>;
  bytes(): Promise<Uint8Array>;
  missing(error: unknown): boolean;
  unchanged?(): Promise<boolean>;
  confirmed?(): Promise<void>;
}

export async function compareKnownTarget(reader: KnownTargetReader, known: TargetFingerprint): Promise<SourceTargetContent> {
  const failed = (error: unknown): SourceTargetContent => (reader.missing(error) ? 'missing' : 'unreadable');
  let size: number;
  try { size = await reader.size(); } catch (error) { return failed(error); }
  if (size !== known.byteLength) return 'changed';
  if (reader.unchanged && await reader.unchanged()) return 'same';
  let bytes: Uint8Array;
  try { bytes = await reader.bytes(); } catch (error) { return failed(error); }
  if (bytes.byteLength !== known.byteLength) return 'changed';
  const ours = writtenBytesOf(known);
  if (ours ? !sameBytes(bytes, ours) : (await precomputeSha256(bytes)) !== known.sha256) return 'changed';
  await reader.confirmed?.();
  return 'same';
}

async function compareFiles(before: File, current: File): Promise<SourceTargetContent> {
  if (current.size !== before.size) return 'changed';
  for (let from = 0; from < before.size; from += TARGET_CHUNK_BYTES) {
    const end = Math.min(before.size, from + TARGET_CHUNK_BYTES);
    const [old, latest] = await Promise.all([before.slice(from, end).arrayBuffer(), current.slice(from, end).arrayBuffer()]);
    if (old.byteLength !== end - from || latest.byteLength !== end - from) return 'unreadable';
    if (!sameBytes(new Uint8Array(old), new Uint8Array(latest))) return 'changed';
  }
  return 'same';
}

async function stillCurrent(handle: FileSystemFileHandle, read: File): Promise<SourceTargetContent> {
  let previous = read;
  for (let pass = 0; pass < 2; pass++) {
    const current = await handle.getFile();
    const result = await compareFiles(previous, current);
    if (result !== 'same' || !current.size) return result;
    previous = current;
  }
  const after = await handle.getFile();
  if (after.size !== previous.size) return 'changed';
  return after.lastModified === previous.lastModified ? 'same' : compareFiles(previous, after);
}

export async function knownTargetContentOfHandle(
  handle: FileSystemFileHandle, known: TargetFingerprint, startedAt?: number,
): Promise<SourceTargetContent> {
  let file: Promise<File> | undefined;
  const opened = () => (file ??= handle.getFile());
  let compared: File | undefined;
  const result = await compareKnownTarget({
    size: async () => (await opened()).size,
    bytes: async () => new Uint8Array(await (await opened()).arrayBuffer()),
    missing: error => (error as { name?: unknown } | null)?.name === 'NotFoundError',
    unchanged: async () => fingerprintStillOn(known, handleStamp(await opened(), handle), startedAt),
    confirmed: async () => { compared = await opened(); },
  }, known);
  if (!compared) return result;
  if (startedAt !== undefined) {
    const current = await stillCurrent(handle, compared);
    if (current !== 'same') return current;
  }
  fingerprintSeenOn(known, handleStamp(compared, handle));
  return 'same';
}

export function browserWriteGuard(known: TargetFingerprint | null, startedAt: number, readers: () => TargetReaders) {
  let captured: { handle: FileSystemFileHandle; file: Promise<File | null> } | undefined;
  let refusal: Exclude<SourceTargetContent, 'same'> | null = null;

  const readHandle = (handle: FileSystemFileHandle) => {
    captured ??= { handle, file: handle.getFile().catch(() => null) };
    return captured.handle === handle ? captured.file : Promise.resolve(null);
  };

  const compare = async (handle: FileSystemFileHandle): Promise<SourceTargetContent> => {
    if (known) return knownTargetContentOfHandle(handle, known, startedAt);
    if (!captured || captured.handle !== handle) return 'unreadable';
    const before = await captured.file;
    if (!before) return 'unreadable';
    const current = await handle.getFile();
    const result = await compareFiles(before, current);
    return result === 'same' && before.size ? stillCurrent(handle, current) : result;
  };

  return {
    readHandle,
    readers: () => ({ ...readers(), readHandle }),
    get refusal() { return refusal; },
    refuseStagedHandle: async (handle: FileSystemFileHandle) => {
      const result = await compare(handle).catch(() => 'unreadable' as const);
      if (result === 'same') return false;
      refusal = result;
      return true;
    },
  };
}
