import type { TargetFingerprint } from '@/state/documentContract';

interface FileStamp {
  readonly size: number;
  readonly lastModified: number;
}

interface OwnPlanWrite {
  readonly handle: FileSystemFileHandle;
  readonly stamp: FileStamp;
}

const OWN_PLAN_WRITES = 8;
const readStamps = new WeakMap<Uint8Array, FileStamp>();
const fingerprintStamps = new WeakMap<TargetFingerprint, FileStamp>();
const ownPlanWrites: OwnPlanWrite[] = [];

const stampOf = (file: File): FileStamp => ({ size: file.size, lastModified: file.lastModified });
const sameStamp = (stamp: FileStamp, file: File): boolean => stamp.size === file.size && stamp.lastModified === file.lastModified;

export function bytesReadFrom(file: File, bytes: Uint8Array): Uint8Array {
  if (bytes.byteLength === file.size) readStamps.set(bytes, stampOf(file));
  return bytes;
}

export function fingerprintOfRead(fingerprint: TargetFingerprint | null, bytes: Uint8Array): void {
  const stamp = readStamps.get(bytes);
  if (fingerprint && stamp && stamp.size === fingerprint.byteLength) fingerprintStamps.set(fingerprint, stamp);
}

export function fingerprintSeenOn(fingerprint: TargetFingerprint, file: File): void {
  if (file.size === fingerprint.byteLength) fingerprintStamps.set(fingerprint, stampOf(file));
}

export function fingerprintStillOn(fingerprint: TargetFingerprint, file: File): boolean {
  const stamp = fingerprintStamps.get(fingerprint);
  return stamp !== undefined && sameStamp(stamp, file);
}

export async function ownPlanWritten(handle: FileSystemFileHandle): Promise<void> {
  const stamp = stampOf(await handle.getFile());
  ownPlanWrites.unshift({ handle, stamp });
  ownPlanWrites.length = Math.min(ownPlanWrites.length, OWN_PLAN_WRITES);
}

export async function unchangedOwnPlanWrite(handle: FileSystemFileHandle, file: File): Promise<boolean> {
  for (const write of ownPlanWrites) {
    if (sameStamp(write.stamp, file) && await write.handle.isSameEntry(handle)) return true;
  }
  return false;
}
