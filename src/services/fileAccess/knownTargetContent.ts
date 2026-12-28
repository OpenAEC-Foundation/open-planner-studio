import { precomputeSha256 } from '@/services/xerSourceArchive';
import type { TargetFingerprint } from '@/state/documentContractTypes';
import { sourceTargetContentOfFile, TARGET_CHUNK_BYTES, type SourceTargetContent } from './sourceTargetContent';
import type { TargetReaders } from './foreignSourceTarget';
import { fingerprintSeenOn, fingerprintStillOn, handleStamp, sameBytes, stableHandleTime, writtenBytesOf } from './fileStamps';

interface KnownTargetReader {
  size(): Promise<number>;
  bytes(): Promise<Uint8Array>;
  missing(error: unknown): boolean;
  unchanged?(): Promise<boolean>;
  confirmed?(bytes: Uint8Array): Promise<void>;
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
  await reader.confirmed?.(bytes);
  return 'same';
}

interface VerifiedContent {
  lastByte: number;
  compare(file: File): Promise<SourceTargetContent>;
}

function verifiedBytes(bytes: Uint8Array): VerifiedContent {
  return { lastByte: bytes[bytes.length - 1], compare: file => sourceTargetContentOfFile(file, bytes) };
}

async function matchPickerFile(before: File, current: File): Promise<VerifiedContent | 'changed' | 'unreadable'> {
  if (current.size !== before.size) return 'changed';
  const digests: string[] = [];
  let lastByte = 0;
  for (let from = 0; from < before.size; from += TARGET_CHUNK_BYTES) {
    const end = Math.min(before.size, from + TARGET_CHUNK_BYTES);
    const [old, latest] = await Promise.all([before.slice(from, end).arrayBuffer(), current.slice(from, end).arrayBuffer()]);
    if (old.byteLength !== end - from || latest.byteLength !== end - from) return 'unreadable';
    const bytes = new Uint8Array(latest);
    if (!sameBytes(new Uint8Array(old), bytes)) return 'changed';
    if (before.size <= TARGET_CHUNK_BYTES) return verifiedBytes(bytes);
    lastByte = bytes[bytes.length - 1];
    digests.push(await precomputeSha256(bytes));
  }
  return {
    lastByte,
    async compare(file) {
      if (file.size !== current.size) return 'changed';
      for (let i = 0; i < digests.length; i++) {
        const from = i * TARGET_CHUNK_BYTES;
        const end = Math.min(file.size, from + TARGET_CHUNK_BYTES);
        const chunk = await file.slice(from, end).arrayBuffer();
        if (chunk.byteLength !== end - from) return 'unreadable';
        if (await precomputeSha256(new Uint8Array(chunk)) !== digests[i]) return 'changed';
      }
      return 'same';
    },
  };
}

async function stillCurrent(
  handle: FileSystemFileHandle, read: File, verified: VerifiedContent, startedAt?: number,
): Promise<SourceTargetContent> {
  let previous = read;
  for (let pass = 0; pass < 3; pass++) {
    const current = await handle.getFile();
    if (pass === 0 && startedAt !== undefined && current.size === read.size && current.lastModified === read.lastModified
        && stableHandleTime(read.lastModified, startedAt)) return 'same';
    const result = await verified.compare(current);
    if (result !== 'same' || !current.size) return result;
    const stable = current.lastModified === previous.lastModified;
    previous = current;
    if (pass > 0 && stable) break;
  }
  const tail = new Uint8Array(await previous.slice(-1).arrayBuffer());
  if (tail.length !== 1) return 'unreadable';
  return tail[0] === verified.lastByte ? 'same' : 'changed';
}

export async function knownTargetContentOfHandle(
  handle: FileSystemFileHandle, known: TargetFingerprint, startedAt?: number,
): Promise<SourceTargetContent> {
  let file: Promise<File> | undefined;
  const opened = () => (file ??= handle.getFile());
  let compared: Uint8Array | undefined;
  const result = await compareKnownTarget({
    size: async () => (await opened()).size,
    bytes: async () => new Uint8Array(await (await opened()).arrayBuffer()),
    missing: error => (error as { name?: unknown } | null)?.name === 'NotFoundError',
    unchanged: async () => fingerprintStillOn(known, handleStamp(await opened(), handle), startedAt),
    confirmed: async bytes => { compared = bytes; },
  }, known);
  if (!compared) return result;
  const read = await opened();
  if (startedAt !== undefined) {
    const current = await stillCurrent(handle, read, verifiedBytes(compared), startedAt);
    if (current !== 'same') return current;
  }
  fingerprintSeenOn(known, handleStamp(read, handle));
  return 'same';
}

export function browserWriteGuard(known: TargetFingerprint | null, startedAt: number, readers: () => TargetReaders) {
  let captured: { handle: FileSystemFileHandle; file: Promise<File | null> } | undefined;
  let refusal: Exclude<SourceTargetContent, 'same'> | null = null;
  let pickerTargetStillEmpty = false;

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
    if (!before.size) {
      pickerTargetStillEmpty = !current.size;
      return pickerTargetStillEmpty ? 'same' : 'changed';
    }
    const match = await matchPickerFile(before, current);
    return typeof match === 'string' ? match : stillCurrent(handle, current, match);
  };

  return {
    readHandle,
    readers: () => ({ ...readers(), readHandle }),
    get refusal() { return refusal; },
    get pickerTargetStillEmpty() { return pickerTargetStillEmpty; },
    refuseStagedHandle: async (handle: FileSystemFileHandle) => {
      const result = await compare(handle).catch(() => 'unreadable' as const);
      if (result === 'same') return false;
      refusal = result;
      return true;
    },
  };
}
