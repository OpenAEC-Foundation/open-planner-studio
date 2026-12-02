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
  later?: Promise<FileStamp | null>;
}

interface StampedVersion {
  readonly target: StampedTarget | null;
  readonly stamp: FileStamp;
}

interface PendingPathRead {
  readonly path: string;
  readonly startedAt: number;
  readonly fingerprints: TargetFingerprint[];
  plain: boolean;
}

const PLAIN_TARGETS = 8;
export const PATH_STAMP_TICK_MS = 2000;
const readStamps = new WeakMap<Uint8Array, StampedVersion>();
const pendingPathReads = new WeakMap<Uint8Array, PendingPathRead>();
let opensStarted = 0;

export function openStarted(): void {
  opensStarted++;
}

export function unlessOpenedSince(run: () => void): () => void {
  const at = opensStarted;
  return () => { if (opensStarted === at) run(); };
}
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

export function pathReadStarted(bytes: Uint8Array, path: string, startedAt: number): Uint8Array {
  pendingPathReads.set(bytes, { path, startedAt, fingerprints: [], plain: false });
  return bytes;
}

export async function stampPathReadLater(bytes: Uint8Array, stat: (path: string) => Promise<PathInfo>): Promise<void> {
  const pending = pendingPathReads.get(bytes);
  if (!pending) return;
  const info = await stat(pending.path).catch(() => null);
  if (pendingPathReads.get(bytes) !== pending) return;
  pendingPathReads.delete(bytes);
  if (!info?.mtime || info.mtime.getTime() >= pending.startedAt - PATH_STAMP_TICK_MS) return;
  stampedRead(bytes, pathStamp(info), { kind: 'path', path: pending.path });
  for (const fingerprint of pending.fingerprints) fingerprintOfRead(fingerprint, bytes);
  if (pending.plain) plainTargetRead(bytes);
}

export function fingerprintOfRead(fingerprint: TargetFingerprint | null, bytes: Uint8Array): void {
  const stamp = readStamps.get(bytes)?.stamp;
  if (fingerprint && stamp && stamp.size === fingerprint.byteLength) fingerprintStamps.set(fingerprint, stamp);
  else if (fingerprint && !stamp) pendingPathReads.get(bytes)?.fingerprints.push(fingerprint);
}

export function fingerprintSeenOn(fingerprint: TargetFingerprint, stamp: FileStamp | null): void {
  if (stamp && stamp.size === fingerprint.byteLength) fingerprintStamps.set(fingerprint, stamp);
}

export function fingerprintPlaced(fingerprint: TargetFingerprint | null, out: StampOut | null): void {
  if (!fingerprint || !out) return;
  if (out.placed) fingerprintSeenOn(fingerprint, out.placed);
  else void out.later?.then(stamp => fingerprintSeenOn(fingerprint, stamp));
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
  else if (!read) {
    const pending = pendingPathReads.get(bytes);
    if (pending) pending.plain = true;
  }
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
