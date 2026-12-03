import { errorText } from '@/utils/errors';
export interface FileIdentityInfo {
  isFile: boolean;
  dev: number | null;
  ino: number | null;
  mtime?: Date | null;
}

export interface FileIdentityFs {
  stat(path: string): Promise<FileIdentityInfo>;
}

export type FileIdentityComparison = 'same' | 'different' | 'unknown';

export interface FileIdentity {
  readonly dev: number;
  readonly ino: number;
}

export function identifiedFile(info: FileIdentityInfo): FileIdentity | null {
  const { isFile, dev, ino } = info;
  return isFile && dev !== null && ino !== null
    && Number.isSafeInteger(dev) && dev >= 0
    && Number.isSafeInteger(ino) && ino > 0 ? { dev, ino } : null;
}

export function sameFileIdentity(left: FileIdentity, right: FileIdentity): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

export function missingTarget(error: unknown): boolean {
  const message = errorText(error);
  return message.startsWith('failed to get metadata of path: ')
    && message.includes(' with error: ') && message.endsWith(' (os error 2)');
}

export async function compareFilePaths(
  fs: FileIdentityFs, target: string, source: string,
  options?: {
    treatMissingTargetAsUnknown?: boolean;
    compareUnidentified?: () => Promise<FileIdentityComparison>;
    onDistinctSourceIdentity?: (identity: FileIdentity) => void;
  },
): Promise<FileIdentityComparison> {
  if (target === source) return 'same';
  let targetInfo: FileIdentityInfo;
  try {
    targetInfo = await fs.stat(target);
  } catch (error) {
    return !options?.treatMissingTargetAsUnknown && missingTarget(error) ? 'different' : 'unknown';
  }
  try {
    const sourceInfo = await fs.stat(source);
    const targetIdentity = identifiedFile(targetInfo);
    const sourceIdentity = identifiedFile(sourceInfo);
    if (!targetIdentity || !sourceIdentity) {
      return targetInfo.isFile && sourceInfo.isFile && options?.compareUnidentified
        ? await options.compareUnidentified() : 'unknown';
    }
    if (sameFileIdentity(targetIdentity, sourceIdentity)) return 'same';
    options?.onDistinctSourceIdentity?.(sourceIdentity);
    return 'different';
  } catch {
    return 'unknown';
  }
}
