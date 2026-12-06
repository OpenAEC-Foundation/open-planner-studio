import { precomputeSha256 } from '@/services/xerSourceArchive';
import type { TargetFingerprint } from '@/state/documentContractTypes';
import type { SourceTargetContent } from './sourceTargetContent';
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

export function knownTargetContentOfHandle(handle: FileSystemFileHandle, known: TargetFingerprint): Promise<SourceTargetContent> {
  let file: Promise<File> | undefined;
  const opened = () => (file ??= handle.getFile());
  return compareKnownTarget({
    size: async () => (await opened()).size,
    bytes: async () => new Uint8Array(await (await opened()).arrayBuffer()),
    missing: error => (error as { name?: unknown } | null)?.name === 'NotFoundError',
    unchanged: async () => fingerprintStillOn(known, handleStamp(await opened())),
    confirmed: async () => fingerprintSeenOn(known, handleStamp(await opened())),
  }, known);
}
