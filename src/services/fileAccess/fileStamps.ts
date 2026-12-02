import type { TargetFingerprint } from '@/state/documentContract';

export interface FileStamp {
  readonly size: number | null;
  readonly key: string;
}

export interface PathInfo {
  readonly size: number;
  readonly mtime: Date | null;
  readonly dev?: number | null;
  readonly ino?: number | null;
}

export type StampedTarget =
  | { readonly kind: 'handle'; readonly handle: FileSystemFileHandle }
  | { readonly kind: 'path'; readonly path: string }
  | { readonly kind: 'site'; readonly id: string };

export interface StampOut {
  placed: FileStamp | null;
}

interface StampedVersion {
  readonly target: StampedTarget | null;
  readonly stamp: FileStamp;
}

const PLAIN_TARGETS = 8;
const readStamps = new WeakMap<Uint8Array, StampedVersion>();
const fingerprintStamps = new WeakMap<TargetFingerprint, FileStamp>();
const plainTargets: { readonly target: StampedTarget; readonly stamp: FileStamp }[] = [];

export const handleStamp = (file: File): FileStamp => ({ size: file.size, key: `handle:${file.size}:${file.lastModified}` });

export function pathStamp(info: PathInfo): FileStamp | null {
  if (!info.mtime) return null;
  return { size: info.size, key: `path:${info.size}:${info.mtime.getTime()}:${info.dev ?? ''}:${info.ino ?? ''}` };
}

export const siteStamp = (id: string, version: string): FileStamp => ({ size: null, key: `site:${id}:${version}` });

const sameStamp = (a: FileStamp | null | undefined, b: FileStamp | null | undefined): boolean => !!a && !!b && a.key === b.key;

export function stampedRead(bytes: Uint8Array, stamp: FileStamp | null, target: StampedTarget | null = null): Uint8Array {
  if (stamp && (stamp.size === null || stamp.size === bytes.byteLength)) readStamps.set(bytes, { target, stamp });
  return bytes;
}

export function bytesReadFrom(file: File, bytes: Uint8Array, handle: FileSystemFileHandle | null = null): Uint8Array {
  return stampedRead(bytes, handleStamp(file), handle && { kind: 'handle', handle });
}

export function fingerprintOfRead(fingerprint: TargetFingerprint | null, bytes: Uint8Array): void {
  const stamp = readStamps.get(bytes)?.stamp;
  if (fingerprint && stamp && stamp.size === fingerprint.byteLength) fingerprintStamps.set(fingerprint, stamp);
}

export function fingerprintSeenOn(fingerprint: TargetFingerprint, stamp: FileStamp | null): void {
  if (stamp && stamp.size === fingerprint.byteLength) fingerprintStamps.set(fingerprint, stamp);
}

export function fingerprintStillOn(fingerprint: TargetFingerprint, stamp: FileStamp | null): boolean {
  return sameStamp(fingerprintStamps.get(fingerprint), stamp);
}

export function plainTargetAt(target: StampedTarget, stamp: FileStamp | null): void {
  if (!stamp) return;
  plainTargets.unshift({ target, stamp });
  plainTargets.length = Math.min(plainTargets.length, PLAIN_TARGETS);
}

export function plainTargetRead(bytes: Uint8Array): void {
  const read = readStamps.get(bytes);
  if (read?.target) plainTargetAt(read.target, read.stamp);
}

const sameTarget = async (a: StampedTarget, b: StampedTarget): Promise<boolean> => {
  if (a.kind === 'handle' && b.kind === 'handle') {
    try { return a.handle === b.handle || await a.handle.isSameEntry(b.handle); } catch { return false; }
  }
  if (a.kind === 'path' && b.kind === 'path') return a.path === b.path;
  return a.kind === 'site' && b.kind === 'site' && a.id === b.id;
};

export function mayBePlainTarget(target: StampedTarget): boolean {
  return plainTargets.some(plain => plain.target.kind === target.kind
    && (target.kind === 'handle' || (plain.target.kind === 'path' && target.kind === 'path' && plain.target.path === target.path)
      || (plain.target.kind === 'site' && target.kind === 'site' && plain.target.id === target.id)));
}

export async function stillPlainTarget(target: StampedTarget, stamp: FileStamp | null): Promise<boolean> {
  for (const plain of plainTargets) {
    if (sameStamp(plain.stamp, stamp) && await sameTarget(plain.target, target)) return true;
  }
  return false;
}
