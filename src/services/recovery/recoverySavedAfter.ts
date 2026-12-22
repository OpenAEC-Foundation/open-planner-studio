export interface RecoverySavedAfter {
  readonly path: string;
  readonly handle?: FileSystemFileHandle;
  readonly sha256: string;
  readonly byteLength: number;
}

const SHA256_HEX = /^[0-9a-f]{64}$/;

function savedAfterOf(value: unknown): RecoverySavedAfter | null {
  if (typeof value !== 'object' || value === null) return null;
  const { path, sha256, byteLength } = value as Record<string, unknown>;
  const { handle } = value as RecoverySavedAfter;
  return typeof path === 'string' && path.length > 0 && typeof sha256 === 'string' && SHA256_HEX.test(sha256)
    && typeof byteLength === 'number' && Number.isSafeInteger(byteLength) && byteLength >= 0
    ? { path, sha256, byteLength, ...(handle?.kind === 'file' ? { handle } : {}) } : null;
}

export function savedAfterFields(record: object | null | undefined): { savedAfter?: readonly RecoverySavedAfter[] } {
  const raw = (record as { savedAfter?: unknown } | null | undefined)?.savedAfter;
  if (!Array.isArray(raw)) return {};
  const saved = raw.flatMap(value => {
    const entry = savedAfterOf(value);
    return entry ? [entry] : [];
  });
  return saved.length > 0 ? { savedAfter: saved } : {};
}

export function withSavedAfter<T extends object>(entry: T, saved: readonly RecoverySavedAfter[]): T {
  const { savedAfter: _previous, ...rest } = entry as T & { savedAfter?: unknown };
  const distinct = saved.filter((mark, index) => saved.findIndex(other =>
    other.path === mark.path && other.handle === mark.handle && other.sha256 === mark.sha256 && other.byteLength === mark.byteLength) === index);
  return (distinct.length > 0 ? { ...rest, savedAfter: distinct } : rest) as T;
}
