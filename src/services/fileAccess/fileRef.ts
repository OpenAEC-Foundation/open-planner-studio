export type FileRef =
  | { kind: 'path'; path: string }
  | { kind: 'handle'; handle: FileSystemFileHandle }
  | { kind: 'site'; id: string };

export function sameFileRefSync(a: FileRef, b: FileRef): boolean {
  if (a.kind === 'path' && b.kind === 'path') return a.path === b.path;
  if (a.kind === 'site' && b.kind === 'site') return a.id === b.id;
  return a.kind === 'handle' && b.kind === 'handle' && a.handle === b.handle;
}

export async function sameFileRef(a: FileRef, b: FileRef): Promise<boolean> {
  if (a.kind === 'handle' && b.kind === 'handle') {
    try { return await a.handle.isSameEntry(b.handle); } catch { return sameFileRefSync(a, b); }
  }
  return sameFileRefSync(a, b);
}
