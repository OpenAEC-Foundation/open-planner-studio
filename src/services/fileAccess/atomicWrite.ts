import { generateId } from '@/utils/id';
import { dirnameOf } from '@/utils/filePath';
import { appLog } from '@/services/debug/appLog';
import { ByteWriteError } from './byteWrite';
import { compareWithProtectedPaths } from './fileIdentity';
import { placeFileExclusive, type PlaceFileOutcome } from './placeFileExclusive';
import type { FileData, RefuseBeforePlace } from './fileAccessTypes';
import { pathStamp, placedOn, type FileStamp, type PathReadCheck, type StampOut } from './fileStamps';
import { compareTargetChunks, readChunks } from './sourceTargetContent';

export interface AtomicWriteFs {
  writeTextFile(path: string, text: string, options?: TauriWriteOptions): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
}

function failedAfterOpen(error: unknown): boolean {
  return String(error instanceof Error ? error.message : error).startsWith(WRITE_AFTER_CREATE_ERROR);
}

async function replaceFromTemp(
  fs: Pick<AtomicWriteFs, 'rename' | 'remove'>, target: string, tmp: string, write: () => Promise<void>,
): Promise<void> {
  let written = false;
  try {
    await write();
    written = true;
    await fs.rename(tmp, target);
  } catch (error) {
    if (written || failedAfterOpen(error)) await removeQuietly(fs, tmp);
    throw error;
  }
}

export function writeViaTemp(
  fs: AtomicWriteFs, target: string, tmp: string, text: string, options?: TauriWriteOptions,
): Promise<void> {
  return replaceFromTemp(fs, target, tmp, () => fs.writeTextFile(tmp, text, options));
}

export async function writeTextFileAtomic(dir: string, name: string, text: string, tmpSuffix?: string): Promise<void> {
  const { join } = await import('@tauri-apps/api/path');
  const target = await join(dir, name);
  if (tmpSuffix !== undefined) return writeTextFileAtomicAt(target, await join(dir, `${name}${tmpSuffix}`), text);
  const fs = await import('@tauri-apps/plugin-fs');
  await writeViaTemp(fs, target, `${target}.${generateId()}.tmp`, text, { createNew: true });
}

export async function writeTextFileAtomicAt(target: string, tmp: string, text: string): Promise<void> {
  const fs = await import('@tauri-apps/plugin-fs');
  await writeViaTemp(fs, target, tmp, text);
}

export async function writeBytesFileAtomic(dir: string, name: string, bytes: Uint8Array, tmpSuffix = '.tmp'): Promise<void> {
  const fs = await import('@tauri-apps/plugin-fs');
  const { join } = await import('@tauri-apps/api/path');
  const target = await join(dir, name);
  const tmp = await join(dir, `${name}${tmpSuffix}`);
  await replaceFromTemp(fs, target, tmp, () => fs.writeFile(tmp, bytes));
}

export const USER_FILE_TMP_SUFFIX = '.ops-save.tmp';

export function userFileTempPath(path: string, id: string = userFileHelperId()): string {
  return `${userFileDir(path)}save-${id}${USER_FILE_TMP_SUFFIX}`;
}

export function userFileHelperId(): string {
  return generateId();
}

export function userFileDir(path: string): string {
  return dirnameOf(path);
}

export interface UserFileFs<D> {
  lstat(path: string): Promise<{ isSymlink: boolean; nlink: number | null; mode: number | null }>;
  createNew(path: string, data: D, mode?: number): Promise<void>;
  write(path: string, data: D, mode?: number): Promise<void | false>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  stamp?(path: string): Promise<FileStamp | null>;
  holds?(path: string, expected: Uint8Array): Promise<boolean>;
}

export class OwnFileWriteError extends Error {
  constructor(readonly cause: unknown) {
    super(String(cause instanceof Error ? cause.message : cause));
    this.name = 'OwnFileWriteError';
  }
}

export function isForbiddenPathError(err: unknown): boolean {
  return String(err instanceof Error ? err.message : err).includes('forbidden path');
}

export async function replaceUserFile<D extends FileData>(
  fs: UserFileFs<D>, path: string, data: D, refuseBeforePlace?: RefuseBeforePlace | null, stampOut?: StampOut | null,
): Promise<boolean> {
  const refused = () => refuseBeforePlace?.() === true;
  const refusedWhenReady = async () => {
    if (refuseBeforePlace?.ready) await refuseBeforePlace.ready;
    return refused();
  };
  let info: Awaited<ReturnType<UserFileFs<D>['lstat']>> | null = null;
  try {
    info = await fs.lstat(path);
  } catch {
  }
  if (info && (info.isSymlink || (info.nlink ?? 1) > 1)) {
    if (await refusedWhenReady()) return false;
    return await fs.write(path, data) !== false;
  }
  const tmp = userFileTempPath(path);
  const mode = info?.mode != null ? info.mode & 0o777 : undefined;
  const removeOwnTemp = async () => {
    try { await fs.remove(tmp); } catch { }
  };
  try {
    await fs.createNew(tmp, data, mode);
  } catch (err) {
    if (err instanceof OwnFileWriteError) {
      await removeOwnTemp();
      throw err.cause;
    }
    if (isForbiddenPathError(err)) {
      if (await refusedWhenReady()) return false;
      return await fs.write(path, data) !== false;
    }
    throw err;
  }
  if (await refusedWhenReady()) {
    await removeOwnTemp();
    return false;
  }
  try {
    await fs.rename(tmp, path);
  } catch {
    await removeOwnTemp();
    if (refused()) return false;
    return await fs.write(path, data) !== false;
  }
  const { stamp, holds } = fs;
  if (stampOut && stamp && holds) placedOn(stampOut, { stamp: () => stamp(path), holds: expected => holds(path, expected) }, data);
  return true;
}

type TauriFs = typeof import('@tauri-apps/plugin-fs');
export const WRITE_AFTER_CREATE_ERROR = 'failed to write bytes to file at path:';
type TauriWriteOptions = import('@tauri-apps/plugin-fs').WriteFileOptions;

export function tauriUserFileFs<D>(
  fs: TauriFs, write: (path: string, data: D, options?: TauriWriteOptions) => Promise<void>,
): UserFileFs<D> & { overwrite(path: string, data: D): Promise<void> } {
  const writeOnceOpened = async (path: string, data: D, options: TauriWriteOptions) => {
    try {
      await write(path, data, options);
    } catch (err) {
      if (failedAfterOpen(err)) throw new OwnFileWriteError(err);
      throw err;
    }
  };
  return {
    lstat: p => fs.lstat(p),
    createNew: (p, data, mode) => writeOnceOpened(p, data, { createNew: true, ...(mode === undefined ? {} : { mode }) }),
    overwrite: (p, data) => writeOnceOpened(p, data, { create: false }),
    write: (p, data, mode) => write(p, data, mode === undefined ? undefined : { mode }),
    rename: (a, b) => fs.rename(a, b),
    remove: p => fs.remove(p),
    ...tauriPathReadCheck(fs),
  };
}

export function tauriPathReadCheck(fs: TauriFs): PathReadCheck {
  return {
    stamp: async p => pathStamp(await fs.stat(p)),
    holds: async (p, expected) => {
      const file = await fs.open(p, { read: true });
      try {
        return await compareTargetChunks(readChunks(buffer => file.read(buffer)), expected) === 'same';
      } finally {
        await file.close().catch(() => { });
      }
    },
  };
}

export async function writeUserTextFileTauri(path: string, text: string, refuseBeforePlace?: RefuseBeforePlace): Promise<void> {
  await writeUserFileTauri(path, text, refuseBeforePlace);
}

export async function writeUserFileTauri(
  path: string, data: FileData, refuseBeforePlace?: RefuseBeforePlace | null, stampOut?: StampOut | null,
): Promise<boolean> {
  const fs = await import('@tauri-apps/plugin-fs');
  const files = tauriUserFileFs<FileData>(fs, (p, content, options) =>
    typeof content === 'string' ? fs.writeTextFile(p, content, options) : fs.writeFile(p, content, options));
  const write: UserFileFs<FileData>['write'] = async (p, content) => {
    const sources = refuseBeforePlace?.protectedPaths?.();
    if (!sources?.length) return files.write(p, content);
    const file = await fs.open(p, { write: true, create: true, truncate: false });
    try {
      if (await compareWithProtectedPaths(fs, await file.stat(), sources) !== 'different') {
        if (!refuseBeforePlace?.onProtectedTarget) throw new ByteWriteError('source-changed');
        refuseBeforePlace.onProtectedTarget();
        return false;
      }
      if (refuseBeforePlace?.()) return false;
      const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
      await file.truncate(0);
      for (let at = 0; at < bytes.length;) {
        const n = await file.write(bytes.subarray(at));
        if (!n) throw new ByteWriteError('write');
        at += n;
      }
    } finally {
      await file.close();
    }
  };
  return replaceUserFile({ ...files, write }, path, data, refuseBeforePlace, stampOut);
}

type NewUserBytesFs = Pick<UserFileFs<Uint8Array>, 'createNew' | 'remove'> & {
  place(from: string, to: string): Promise<PlaceFileOutcome>;
};

export const NEW_NAME_LOG_CHANNEL = 'nieuweNaam';
const logWay = (path: string, way: string) => appLog.emit('event', NEW_NAME_LOG_CHANNEL, `${path}: ${way}`);

async function removeQuietly(fs: Pick<UserFileFs<Uint8Array>, 'remove'>, path: string): Promise<void> {
  try { await fs.remove(path); } catch { }
}

export async function createOwnTemp(
  fs: Pick<UserFileFs<Uint8Array>, 'createNew' | 'remove'>, tmp: string, bytes: Uint8Array, mode?: number,
): Promise<{ failed: null } | { failed: 'forbidden' | 'write'; cause: unknown }> {
  try {
    await fs.createNew(tmp, bytes, mode);
    return { failed: null };
  } catch (error) {
    if (error instanceof OwnFileWriteError) {
      await removeQuietly(fs, tmp);
      return { failed: 'write', cause: error.cause };
    }
    return { failed: isForbiddenPathError(error) ? 'forbidden' : 'write', cause: error };
  }
}

export async function writeNewUserBytes(
  fs: NewUserBytesFs, path: string, bytes: Uint8Array, refuseBeforePlace?: RefuseBeforePlace | null,
): Promise<boolean> {
  const tmp = userFileTempPath(path);
  const removeOwnTemp = () => removeQuietly(fs, tmp);
  const stopped = () => {
    if (refuseBeforePlace?.() !== true) return false;
    logWay(path, 'niet geplaatst (gestopt vóór de plaatsing)');
    return true;
  };
  const directly = async (why: string) => {
    if (stopped()) return false;
    await createNewDirectly(fs, path, bytes, why);
    return true;
  };
  const created = await createOwnTemp(fs, tmp, bytes);
  if (created.failed === 'forbidden') return directly('forbidden path');
  if (created.failed) throw new ByteWriteError('write', created.cause);
  if (stopped()) {
    await removeOwnTemp();
    return false;
  }
  const outcome = await fs.place(tmp, path);
  switch (outcome.code) {
    case 'placed':
      logWay(path, 'geplaatst (placed)');
      return true;
    case 'dir-not-synced':
      logWay(path, 'geplaatst (dir-not-synced)');
      console.warn(`Opgeslagen, maar de map is niet vastgelegd: ${outcome.message}`);
      return true;
    case 'target-exists':
      logWay(path, 'niet geplaatst (target-exists)');
      await removeOwnTemp();
      throw new ByteWriteError('create-new');
    case 'unsupported':
      await removeOwnTemp();
      return directly('unsupported');
    case 'refused':
      if (outcome.reason === 'scope') {
        await removeOwnTemp();
        return directly('refused/scope');
      }
      logWay(path, `niet geplaatst (refused/${outcome.reason})`);
      if (outcome.reason !== 'not-regular-file') await removeOwnTemp();
      throw new ByteWriteError('write', new Error(`place_file_exclusive: refused (${outcome.reason})`));
    case 'source-changed':
      logWay(path, 'niet geplaatst (source-changed)');
      throw new ByteWriteError('source-changed');
    case 'io':
      logWay(path, 'niet geplaatst (io)');
      await removeOwnTemp();
      throw new ByteWriteError('write', new Error(outcome.message));
  }
}

async function createNewDirectly(fs: Pick<NewUserBytesFs, 'createNew' | 'remove'>, path: string, bytes: Uint8Array, why: string): Promise<void> {
  logWay(path, `directe aanmaak (${why})`);
  try {
    await fs.createNew(path, bytes);
  } catch (error) {
    if (!(error instanceof OwnFileWriteError)) throw new ByteWriteError('create-new', error);
    try { await fs.remove(path); } catch { }
    throw new ByteWriteError('write', error.cause);
  }
}

export async function writeNewUserBytesTauri(path: string, bytes: Uint8Array, refuseBeforePlace?: RefuseBeforePlace | null): Promise<boolean> {
  const fs = await import('@tauri-apps/plugin-fs');
  return writeNewUserBytes({
    ...tauriUserFileFs<Uint8Array>(fs, (p, b, o) => fs.writeFile(p, b, o)),
    place: placeFileExclusive,
  }, path, bytes, refuseBeforePlace);
}
