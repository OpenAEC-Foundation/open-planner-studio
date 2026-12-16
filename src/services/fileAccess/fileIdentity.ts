import { errorText } from '@/utils/errors';
export interface FileIdentityInfo {
  isFile: boolean;
  dev: number | null;
  ino: number | null;
  size?: number;
  mtime?: Date | null;
}

export interface FileIdentityFs {
  stat(path: string): Promise<FileIdentityInfo>;
}

export interface ProtectedPath {
  readonly path: string;
  readonly opened?: Promise<FileIdentityInfo | undefined>;
}

type FileIdentityComparison = 'same' | 'different' | 'unknown';

function usableIdentity(info: FileIdentityInfo): boolean {
  return info.isFile && info.dev !== null && info.ino !== null
    && Number.isSafeInteger(info.dev) && info.dev >= 0
    && Number.isSafeInteger(info.ino) && info.ino > 0;
}

export async function compareWithProtectedPaths(
  fs: FileIdentityFs, target: FileIdentityInfo, protectedPaths: readonly ProtectedPath[],
): Promise<FileIdentityComparison> {
  let result: FileIdentityComparison = 'different';
  for (const { path, opened } of protectedPaths) {
    let source: FileIdentityInfo;
    try { source = await fs.stat(path); } catch (error) {
      const previous = await opened;
      if (!previous || !usableIdentity(previous) || !usableIdentity(target)) {
        if (!missingTarget(error)) result = 'unknown';
        continue;
      }
      source = previous;
    }
    if (!source.isFile) continue;
    if (usableIdentity(target) && usableIdentity(source)) {
      if (target.dev === source.dev && target.ino === source.ino) return 'same';
      continue;
    }
    if (source.size !== undefined && target.size !== undefined && target.size !== source.size) continue;
    if (source.mtime && target.mtime && target.mtime.getTime() !== source.mtime.getTime()) continue;
    result = 'unknown';
  }
  return result;
}

export function missingTarget(error: unknown): boolean {
  const message = errorText(error);
  return message.startsWith('failed to get metadata of path: ')
    && message.includes(' with error: ') && message.endsWith(' (os error 2)');
}

export async function compareFilePaths(
  fs: FileIdentityFs, target: string, source: string,
): Promise<FileIdentityComparison> {
  if (target === source) return 'same';
  let targetInfo: FileIdentityInfo;
  try {
    targetInfo = await fs.stat(target);
  } catch (error) {
    return missingTarget(error) ? 'different' : 'unknown';
  }
  try {
    const sourceInfo = await fs.stat(source);
    if (!usableIdentity(targetInfo) || !usableIdentity(sourceInfo)) return 'unknown';
    return targetInfo.dev === sourceInfo.dev && targetInfo.ino === sourceInfo.ino ? 'same' : 'different';
  } catch {
    return 'unknown';
  }
}
