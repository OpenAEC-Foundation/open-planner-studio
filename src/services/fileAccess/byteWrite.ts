export class ByteWriteError extends Error {
  readonly code = 'BYTE_WRITE_FAILED';
  constructor(
    readonly reason: 'create-new' | 'direct-write' | 'write' | 'close' | 'handle-not-exclusive' | 'base-version' | 'download' | 'source-changed',
    readonly cause?: unknown,
  ) {
    super(`Bytes konden niet worden opgeslagen (${reason}).`);
    this.name = 'ByteWriteError';
  }
}

export function bytesBlob(bytes: Uint8Array, mime: string): Blob {
  return new Blob([bytes as BlobPart], { type: mime });
}
