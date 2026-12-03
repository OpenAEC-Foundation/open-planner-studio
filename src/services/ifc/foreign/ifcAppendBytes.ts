import type { IfcSource, PreparedIfcWrite } from './ifcSource';
import type { sha256Prefix } from '@/services/xerSourceArchive';

export interface IfcAppendBytes {
  readonly model: Uint8Array;
  readonly prefixLength: number;
  readonly suffix: Uint8Array;
  readonly tailWrite?: PreparedIfcWrite;
  readonly checksum?: { readonly at: number; readonly checkpoint: ReturnType<typeof sha256Prefix> };
}

const modelBlobs = new WeakMap<Uint8Array, Blob>();

export function cacheIfcModelBlob(bytes: Uint8Array): void {
  if (!modelBlobs.has(bytes)) modelBlobs.set(bytes, new Blob([bytes as BlobPart]));
}

export function ifcAppendBlob(append: IfcAppendBytes): Blob {
  const model = modelBlobs.get(append.model);
  const prefix = model?.slice(0, append.prefixLength) ?? append.model.subarray(0, append.prefixLength) as BlobPart;
  return new Blob([prefix, append.suffix as BlobPart]);
}

export function appendIfcBytes(prepared: PreparedIfcWrite, prefixLength: number, model: Uint8Array,
  opened: NonNullable<IfcSource['opened']>, onJoin?: (bytes: Uint8Array) => void,
  checksum?: IfcAppendBytes['checksum']): PreparedIfcWrite {
  const suffix = prepared.bytes;
  const appended = { model, prefixLength, suffix, tailWrite: prepared, checksum };
  let retained: Uint8Array | undefined = model;
  let joined: Uint8Array | undefined;
  const source: IfcSource = Object.freeze({ ...prepared.source, opened, get bytes() {
    if (!joined) {
      joined = new Uint8Array(prefixLength + suffix.length);
      joined.set(retained!.subarray(0, prefixLength));
      joined.set(suffix, prefixLength);
      retained = undefined;
      onJoin?.(joined);
    }
    return joined;
  } });
  return { ...prepared, appended, source, get bytes() { return source.bytes; } };
}

export function ifcWriteRange(prepared: PreparedIfcWrite, start: number, end: number): Uint8Array {
  const append = prepared.appended;
  if (!append) return prepared.bytes.subarray(start, end);
  if (end <= append.prefixLength) return append.model.subarray(start, end);
  if (start >= append.prefixLength) return append.suffix.subarray(start - append.prefixLength, end - append.prefixLength);
  return prepared.bytes.subarray(start, end);
}
