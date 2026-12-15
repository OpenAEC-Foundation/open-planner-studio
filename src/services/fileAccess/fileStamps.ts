import type { TargetFingerprint } from '@/state/documentContractTypes';

export interface FileStamp {
  readonly size: number | null;
  readonly key: string;
  readonly at: number | null;
  readonly settled: boolean;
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
  later?: Promise<FileStamp | null>;
  written?: Uint8Array | string;
  readonly from?: number;
}

export interface WrittenTarget {
  stamp(): Promise<FileStamp | null>;
  holds(expected: Uint8Array): Promise<boolean>;
  readonly writtenBetween?: { readonly from: number; readonly to: number };
}

interface StampedVersion {
  readonly target: StampedTarget | null;
  readonly stamp: FileStamp;
}

interface PendingPathRead {
  readonly path: string;
  readonly fingerprints: TargetFingerprint[];
  plain: boolean;
  confirm?: () => void;
}

const PLAIN_TARGETS = 8;
export const STAMP_TICK_MS = 2000;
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

export const fineStamp = (at: number): boolean => at % 1000 !== 0;
const settledAt = (at: number): boolean => fineStamp(at) || at <= Date.now() - STAMP_TICK_MS;

export const handleStamp = (file: File): FileStamp => ({
  size: file.size, key: `handle:${file.size}:${file.lastModified}`, at: file.lastModified, settled: settledAt(file.lastModified),
});

export function pathStamp(info: PathInfo): FileStamp | null {
  if (!info.mtime) return null;
  const at = info.mtime.getTime();
  return { size: info.size, key: `path:${info.size}:${at}:${info.dev ?? ''}:${info.ino ?? ''}`, at, settled: settledAt(at) };
}

export const siteStamp = (id: string, version: string): FileStamp => ({ size: null, key: `site:${id}:${version}`, at: null, settled: true });

const sameStamp = (a: FileStamp | null | undefined, b: FileStamp | null | undefined): boolean => !!a && !!b && a.key === b.key;

export function stampedRead(bytes: Uint8Array, stamp: FileStamp | null, target: StampedTarget | null = null): Uint8Array {
  if (stamp?.settled && (stamp.size === null || stamp.size === bytes.byteLength)) readStamps.set(bytes, { target, stamp });
  return bytes;
}

export function bytesReadFrom(file: File, bytes: Uint8Array, handle: FileSystemFileHandle | null = null): Uint8Array {
  return stampedRead(bytes, handleStamp(file), handle && { kind: 'handle', handle });
}

export function pathReadStarted(bytes: Uint8Array, path: string): Uint8Array {
  pendingPathReads.set(bytes, { path, fingerprints: [], plain: false });
  return bytes;
}

export interface PathReadCheck {
  stamp(path: string): Promise<FileStamp | null>;
  holds(path: string, expected: Uint8Array): Promise<boolean>;
}

export function stampPathReadLater(bytes: Uint8Array, check: PathReadCheck): void {
  const pending = pendingPathReads.get(bytes);
  if (!pending || pending.confirm) return;
  const opens = opensStarted;
  pending.confirm = () => {
    pending.confirm = () => {};
    void confirmPathRead(bytes, pending, check, opens);
  };
  if (pending.plain || pending.fingerprints.length > 0) pending.confirm();
}

async function confirmPathRead(bytes: Uint8Array, pending: PendingPathRead, check: PathReadCheck, opens: number): Promise<void> {
  const current = () => pendingPathReads.get(bytes) === pending && opens === opensStarted;
  const before = await check.stamp(pending.path).catch(() => null);
  const held = !!before?.settled && before.size === bytes.byteLength && current()
    && await check.holds(pending.path, bytes).catch(() => false);
  const after = held && current() ? await check.stamp(pending.path).catch(() => null) : null;
  if (pendingPathReads.get(bytes) !== pending) return;
  const quiet = current();
  pendingPathReads.delete(bytes);
  if (!quiet || !sameStamp(before, after)) return;
  stampedRead(bytes, before, { kind: 'path', path: pending.path });
  for (const fingerprint of pending.fingerprints) fingerprintOfRead(fingerprint, bytes);
  if (pending.plain) plainTargetRead(bytes);
}

export function fingerprintOfRead(fingerprint: TargetFingerprint | null, bytes: Uint8Array): void {
  const stamp = readStamps.get(bytes)?.stamp;
  if (fingerprint && stamp && stamp.size === fingerprint.byteLength) fingerprintStamps.set(fingerprint, stamp);
  else if (fingerprint && !stamp) {
    const pending = pendingPathReads.get(bytes);
    pending?.fingerprints.push(fingerprint);
    pending?.confirm?.();
  }
}

export function fingerprintSeenOn(fingerprint: TargetFingerprint, stamp: FileStamp | null): void {
  if (stamp?.settled && stamp.size === fingerprint.byteLength) fingerprintStamps.set(fingerprint, stamp);
}

const writtenBytes = new WeakMap<TargetFingerprint, Uint8Array | string>();

export function fingerprintPlaced(fingerprint: TargetFingerprint | null, out: StampOut | null): void {
  if (!fingerprint || !out?.later) return;
  if (out.written !== undefined) writtenBytes.set(fingerprint, out.written);
  void out.later.then(stamp => {
    writtenBytes.delete(fingerprint);
    fingerprintSeenOn(fingerprint, stamp);
  });
}

export function writtenBytesOf(fingerprint: TargetFingerprint): Uint8Array | undefined {
  const written = writtenBytes.get(fingerprint);
  if (written === undefined) return undefined;
  const bytes = typeof written === 'string' ? new TextEncoder().encode(written) : written;
  if (bytes.byteLength !== fingerprint.byteLength) {
    writtenBytes.delete(fingerprint);
    return undefined;
  }
  if (bytes !== written) writtenBytes.set(fingerprint, bytes);
  return bytes;
}

const idle = () => new Promise<void>(resolve => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: STAMP_TICK_MS });
  else resolve();
});

export const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.byteLength !== b.byteLength) return false;
  const words = a.byteOffset % 4 === 0 && b.byteOffset % 4 === 0 ? a.byteLength >>> 2 : 0;
  const x = new Uint32Array(a.buffer, a.byteOffset, words), y = new Uint32Array(b.buffer, b.byteOffset, words);
  for (let i = 0; i < words; i++) if (x[i] !== y[i]) return false;
  for (let i = words * 4; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
};

async function confirmWritten(target: WrittenTarget, written: Uint8Array | string): Promise<FileStamp | null> {
  const opens = opensStarted;
  const quiet = () => opens === opensStarted;
  let stamp = await target.stamp();
  if (stamp?.at == null) return null;
  const ownWrite = target.writtenBetween;
  if (ownWrite && fineStamp(stamp.at) && stamp.at >= ownWrite.from && stamp.at <= ownWrite.to) {
    return stamp.settled && stamp.size === writtenLength(written) && quiet() ? stamp : null;
  }
  if (!fineStamp(stamp.at)) {
    const wait = Math.min(stamp.at + STAMP_TICK_MS + 1 - Date.now(), STAMP_TICK_MS + 1);
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    await idle();
    if (!quiet()) return null;
    stamp = await target.stamp();
  }
  const ours = typeof written === 'string' ? new TextEncoder().encode(written) : written;
  if (!stamp?.settled || stamp.size !== ours.byteLength || !quiet()) return null;
  return await target.holds(ours) && quiet() ? stamp : null;
}

const writtenLength = (written: Uint8Array | string): number =>
  typeof written === 'string' ? new TextEncoder().encode(written).byteLength : written.byteLength;

export function placedOn(out: StampOut, target: WrittenTarget, written: Uint8Array | string): void {
  out.later = stampOfWritten(target, written);
  out.written = written;
}

function stampOfWritten(target: WrittenTarget, written: Uint8Array | string): Promise<FileStamp | null> {
  return confirmWritten(target, written).catch(() => null);
}

export function fingerprintStillOn(fingerprint: TargetFingerprint, stamp: FileStamp | null): boolean {
  return sameStamp(fingerprintStamps.get(fingerprint), stamp);
}

export function plainTargetAt(target: StampedTarget, stamp: FileStamp | null): void {
  if (!stamp?.settled) return;
  plainTargets.unshift({ target, stamp });
  plainTargets.length = Math.min(plainTargets.length, PLAIN_TARGETS);
}

const startsWithUtf8Bom = (bytes: Uint8Array): boolean => bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;

export function plainTargetRead(bytes: Uint8Array): void {
  if (startsWithUtf8Bom(bytes)) return;
  const read = readStamps.get(bytes);
  if (read?.target) plainTargetAt(read.target, read.stamp);
  else if (!read) {
    const pending = pendingPathReads.get(bytes);
    if (!pending) return;
    pending.plain = true;
    pending.confirm?.();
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
