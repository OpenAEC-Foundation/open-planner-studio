export type SourceTargetContent = 'same' | 'changed' | 'missing' | 'unreadable';

export const TARGET_CHUNK_BYTES = 1 << 20;

function sameTargetBytes(actual: Uint8Array, expected: Uint8Array, offset: number): boolean {
  const left = new DataView(actual.buffer, actual.byteOffset, actual.byteLength);
  const right = new DataView(expected.buffer, expected.byteOffset + offset, actual.byteLength);
  const wholeWords = actual.length - actual.length % 4;
  for (let at = 0; at < wholeWords; at += 4) {
    if (left.getUint32(at) !== right.getUint32(at)) return false;
  }
  for (let at = wholeWords; at < actual.length; at++) {
    if (actual[at] !== expected[offset + at]) return false;
  }
  return true;
}

export async function compareTargetChunks(
  next: () => Promise<Uint8Array | null>, expected: Uint8Array,
): Promise<'same' | 'changed'> {
  let offset = 0;
  for (let chunk = await next(); chunk !== null; chunk = await next()) {
    if (offset + chunk.length > expected.length) return 'changed';
    if (!sameTargetBytes(chunk, expected, offset)) return 'changed';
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
  if (file.size !== expected.length) return 'changed';
  let offset = 0;
  try {
    if (file.size <= 2 * TARGET_CHUNK_BYTES) {
      const actual = new Uint8Array(await file.arrayBuffer());
      if (actual.length !== expected.length) return 'changed';
      return sameTargetBytes(actual, expected, 0) ? 'same' : 'changed';
    }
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
