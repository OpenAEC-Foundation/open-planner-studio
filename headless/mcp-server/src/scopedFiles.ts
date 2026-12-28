import { ScopeEscapeError } from '@/commands/fileScopeError';
import type { FileIdentityInfo } from '@/services/fileAccess/fileIdentity';
import { missingTarget } from '@/services/fileAccess/fileIdentity';
import { scanForeignTargetBytesAsync } from '@/services/ifc/foreign/targetForeignScan';
import { IFC_FOREIGN_SCAN_MAX_BYTES } from '@/services/ifc/foreign/foreignScan';
import { ByteWriteError } from '@/services/fileAccess/byteWrite';
import { UntouchedTargetError, type PathFiles } from '@/services/fileAccess/pathFiles';
import type { RefuseBeforePlace } from '@/services/fileAccess/fileAccessTypes';
import { fingerprintSeenOn, fingerprintStillOn, pathStamp, placedOn, type FileStamp } from '@/services/fileAccess/fileStamps';
import { compareTargetChunks, type SourceTargetContent } from '@/services/fileAccess/sourceTargetContent';
import { compareKnownTarget } from '@/services/fileAccess/knownTargetContent';
import { decodeXmlBytes } from './xmlEncoding';
import type { ScopedFiles } from './platform';

export interface FileInfo { isFile: boolean; size: number; mtime: Date; dev: number | null; ino: number | null }

export interface WriteProgress { placing: boolean }

export interface CheckedFiles {
  home: string;
  confine(path: string): Promise<string | null>;
  info(path: string): Promise<FileInfo | null>;
  read(path: string, maxBytes?: number): Promise<Uint8Array>;
  write(
    path: string, content: string | Uint8Array, exclusive?: boolean, refuseBeforePlace?: RefuseBeforePlace | null, progress?: WriteProgress,
  ): Promise<boolean>;
}

export function errCode(e: unknown): string | undefined {
  return e && typeof e === 'object' && 'code' in e ? String((e as { code: unknown }).code) : undefined;
}

export function noSuchFile(target: string, call = 'open'): Error {
  return Object.assign(new Error(`ENOENT: no such file or directory, ${call} '${target}'`), { code: 'ENOENT' });
}

function oneChunk(bytes: Uint8Array): () => Promise<Uint8Array | null> {
  let given = false;
  return async () => {
    if (given) return null;
    given = true;
    return bytes;
  };
}

const utf8 = (bytes: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);

const extension = (target: string) => {
  const name = target.split(/[\\/]/).pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
};

export function scopedFiles(files: CheckedFiles): ScopedFiles {
  const stampOf = async (p: string): Promise<FileStamp | null> => {
    const info = await files.info(p);
    return info ? pathStamp({ size: info.size, mtime: info.mtime, dev: info.dev, ino: info.ino }) : null;
  };
  const readOrNull = async (p: string, maxBytes?: number): Promise<Uint8Array | null> => {
    try { return await files.read(p, maxBytes); } catch (e) {
      if (errCode(e) === 'ENOENT') return null;
      throw e;
    }
  };
  const holds = async (p: string, expected: Uint8Array): Promise<boolean> => {
    const bytes = await readOrNull(p);
    return bytes !== null && await compareTargetChunks(oneChunk(bytes), expected) === 'same';
  };
  const writePath = async (p: string, data: string | Uint8Array, exclusive: boolean, refuse?: RefuseBeforePlace | null) => {
    const progress = { placing: false };
    try {
      return await files.write(p, data, exclusive, refuse, progress);
    } catch (e) {
      if (e instanceof ByteWriteError) throw e;
      if (!progress.placing) throw new UntouchedTargetError(e instanceof Error ? e : new Error(String(e)));
      if (exclusive) throw new ByteWriteError('write', e);
      throw e;
    }
  };
  const paths: PathFiles = {
    replacesWithRecords: false,
    identity: async () => ({ stat: fileStat }),
    scanTarget: async (p, ownBomVersion = null) => {
      let bytes: Uint8Array;
      try { bytes = await files.read(p, IFC_FOREIGN_SCAN_MAX_BYTES); } catch (e) {
        if (e instanceof ScopeEscapeError) throw e;
        return errCode(e) === 'ENOENT' ? null : 'unreadable';
      }
      return scanForeignTargetBytesAsync(bytes, { ownBomVersion });
    },
    readTarget: p => readOrNull(p, IFC_FOREIGN_SCAN_MAX_BYTES),
    stamp: p => stampOf(p).catch(() => null),
    sourceTargetContent: async (p, expected): Promise<SourceTargetContent> => {
      let bytes: Uint8Array | null;
      try { bytes = await readOrNull(p); } catch { return 'unreadable'; }
      if (bytes === null) return 'missing';
      return compareTargetChunks(oneChunk(bytes), expected);
    },
    knownTargetContent: (p, known) => {
      let before: FileStamp | null = null;
      return compareKnownTarget({
        size: async () => {
          const info = await files.info(p);
          if (!info) throw noSuchFile(p, 'stat');
          before = pathStamp({ size: info.size, mtime: info.mtime, dev: info.dev, ino: info.ino });
          return info.size;
        },
        bytes: () => files.read(p),
        missing: e => errCode(e) === 'ENOENT' || missingTarget(e),
        unchanged: async () => fingerprintStillOn(known, before),
        confirmed: async () => fingerprintSeenOn(known, before),
      }, known);
    },
    observe: async p => {
      let info: FileInfo | null;
      try { info = await files.info(p); } catch (e) {
        if (e instanceof ScopeEscapeError) throw e;
        return null;
      }
      if (!info) return 'missing';
      if (!info.isFile) return null;
      try { return await files.read(p); } catch { return 'unreadable'; }
    },
    write: async (p, data, refuseBeforePlace, stampOut) => {
      const placed = await writePath(p, data, false, refuseBeforePlace);
      if (placed && stampOut) placedOn(stampOut, { stamp: () => stampOf(p), holds: expected => holds(p, expected) }, data);
      return placed;
    },
    writeNew: (p, bytes, refuseBeforePlace) => writePath(p, bytes, true, refuseBeforePlace),
    readText: async p => utf8(await files.read(p)),
    readBytes: p => files.read(p),
  };

  async function fileStat(p: string): Promise<FileIdentityInfo> {
    const info = await files.info(p);
    if (!info) throw new Error(`failed to get metadata of path: ${p} with error: No such file or directory (os error 2)`);
    return { isFile: info.isFile, dev: info.dev, ino: info.ino, mtime: info.mtime, size: info.size };
  }

  return {
    paths,
    homeDir: async () => files.home,
    confine: files.confine,
    exists: async (p) => (await files.info(p)) !== null,
    stat: fileStat,
    readTextFile: async (p) => {
      const bytes = await files.read(p);
      return extension(p) === '.xml' ? decodeXmlBytes(bytes) : utf8(bytes);
    },
    readFile: p => files.read(p),
    scanTarget: p => paths.scanTarget(p),
    writeTextFile: async (p, content, refuseBeforePlace) => { await files.write(p, content, false, refuseBeforePlace); },
    writeNewUserBytes: async (p, bytes, refuseBeforePlace) => { await files.write(p, bytes, true, refuseBeforePlace); },
  };
}
