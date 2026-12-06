import { equalByteSpan } from '@/utils/equalByteSpan';

export type SourceTargetContent = 'same' | 'changed' | 'missing' | 'unreadable';

export const TARGET_CHUNK_BYTES = 1 << 20;

export async function compareTargetChunks(
  next: () => Promise<Uint8Array | null>, expected: Uint8Array,
): Promise<'same' | 'changed'> {
  let offset = 0;
  for (let chunk = await next(); chunk !== null; chunk = await next()) {
    if (offset + chunk.length > expected.length) return 'changed';
    if (!equalByteSpan(chunk, 0, expected, offset, chunk.length)) return 'changed';
    offset += chunk.length;
  }
  return offset === expected.length ? 'same' : 'changed';
}

export async function sourceTargetContentOfHandle(
  handle: FileSystemFileHandle, expected: Uint8Array,
): Promise<SourceTargetContent> {
  let file: File;
  try {
    file = await handle.getFile();
  } catch (error) {
    return (error as { name?: unknown } | null)?.name === 'NotFoundError' ? 'missing' : 'unreadable';
  }
  return sourceTargetContentOfFile(file, expected);
}

export async function sourceTargetContentOfFile(file: File, expected: Uint8Array): Promise<SourceTargetContent> {
  if (file.size !== expected.length) return 'changed';
  let offset = 0;
  try {
    return await compareTargetChunks(async () => {
      if (offset >= file.size) return null;
      const end = Math.min(offset + TARGET_CHUNK_BYTES, file.size);
      const chunk = new Uint8Array(await file.slice(offset, end).arrayBuffer());
      if (chunk.length === 0) return null;
      offset += chunk.length;
      return chunk;
    }, expected);
  } catch {
    return 'unreadable';
  }
}

export function readChunks(read: (buffer: Uint8Array) => Promise<number | null>): () => Promise<Uint8Array | null> {
  return async () => {
    const buffer = new Uint8Array(TARGET_CHUNK_BYTES);
    const n = await read(buffer);
    return n === null || n === 0 ? null : buffer.subarray(0, n);
  };
}
