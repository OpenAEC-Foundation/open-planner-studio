import { ScopeEscapeError } from '@/commands/fileScopeError';
export { ScopeEscapeError } from '@/commands/fileScopeError';
import {
  closeSync, constants as fsConstants, fchmodSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync,
  promises as fsp, readFileSync, readlinkSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync,
  type BigIntStats, type Stats,
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { decodeXmlBytes } from '../xmlEncoding';
import type { McpFileFs } from '@/commands/files';
import type { FileIdentityInfo } from '@/services/fileAccess/fileIdentity';
import { noAppLock, type AppLock } from './appLock';
import { scanForeignTargetBytesAsync } from '@/services/ifc/foreign/targetForeignScan';
import { IFC_FOREIGN_SCAN_MAX_BYTES } from '@/services/ifc/foreign/foreignScan';
import { ByteWriteError } from '@/services/fileAccess/byteWrite';
import { UntouchedTargetError, type PathFiles } from '@/services/fileAccess/pathFiles';
import type { RefuseBeforePlace } from '@/services/fileAccess/fileAccessTypes';
import { fingerprintSeenOn, fingerprintStillOn, pathStamp, placedOn, type FileStamp } from '@/services/fileAccess/fileStamps';
import { compareTargetChunks, type SourceTargetContent } from '@/services/fileAccess/sourceTargetContent';
import { compareKnownTarget } from '@/services/fileAccess/knownTargetContent';
import { missingTarget } from '@/services/fileAccess/fileIdentity';

export function isInside(parent: string, child: string, sep: string = path.sep): boolean {
  if (child === parent) return true;
  const prefix = parent.endsWith(sep) ? parent : `${parent}${sep}`;
  return child.startsWith(prefix);
}

function oneChunk(bytes: Uint8Array): () => Promise<Uint8Array | null> {
  let given = false;
  return async () => {
    if (given) return null;
    given = true;
    return bytes;
  };
}

function errCode(e: unknown): string | undefined {
  return e && typeof e === 'object' && 'code' in e ? String((e as { code: unknown }).code) : undefined;
}

export class WorkingDirectoryRestoreError extends Error {
  constructor(readonly errors: readonly unknown[]) {
    super('Could not restore the process working directory or its fallback; '
      + 'the process directory remains unrestored. ' + errors.map(String).join(' | '));
    this.name = 'WorkingDirectoryRestoreError';
  }
}
interface Identity { dev: bigint; ino: bigint }
const idOf = (s: BigIntStats): Identity => ({ dev: s.dev, ino: s.ino });
const sameId = (a: Identity, b: Identity) => a.dev === b.dev && a.ino === b.ino;

interface Root { path: string; id: Identity; write: boolean }

export interface NodeFolders { read: readonly string[]; write: readonly string[]; home: string }

interface Checked {
  root: Root;
  real: string;
  dir: string;
  base: string;
  anchor: string;
  subdirs: string[];
  file: { id: Identity; mode: number; isFile: boolean } | null;
}

export type NodeFsPhase =
  | 'realpath'
  | 'open' | 'create'
  | 'rename'
  | 'commit';

export interface NodeFsHooks {
  afterCheck?: (phase: NodeFsPhase, target: string) => void;
  fault?: (phase: 'write' | 'rename') => void;
  syncDirectory?: (fd: number) => void;
}

const O_NOFOLLOW = fsConstants.O_NOFOLLOW ?? 0;

export async function createNodeFileFs(
  scope: string | NodeFolders,
  appLock: AppLock = noAppLock,
  hooks: NodeFsHooks = {},
): Promise<McpFileFs & { root: string; paths: PathFiles }> {
  const folders: NodeFolders = typeof scope === 'string' ? { read: [scope], write: [scope], home: scope } : scope;
  const roots: Root[] = [];
  for (const folder of [...folders.write, ...folders.read]) {
    if (roots.some((r) => r.path === folder)) continue;
    roots.push({ path: folder, id: idOf(await fsp.stat(folder, { bigint: true })), write: folders.write.includes(folder) });
  }
  const realRoot = roots[0]?.path ?? folders.home;
  let active: Root = roots[0];
  const where = roots.length === 0 ? 'the chosen folders, none of which exists'
    : roots.length === 1 ? `the working folder '${realRoot}'` : `the folders ${roots.map((r) => `'${r.path}'`).join(', ')}`;

  const outside = (target: string) => new ScopeEscapeError(
    `Path '${target}' leads outside ${where} (through a symbolic link, junction, ` +
    `other alias or a different spelling). The headless server may only read and write inside ${roots.length === 1 ? 'its working folder' : 'these folders'}.`);
  const notWritable = (target: string) => new ScopeEscapeError(
    `Path '${target}' is in a folder an assistant may only open files from. Save it in ${folders.write.map((f) => `'${f}'`).join(', ')}.`);
  const rootReplaced = (root: Root) => new ScopeEscapeError(
    `The working folder '${root.path}' was replaced while the server runs; refusing file access.`);
  const changed = (target: string) => new ScopeEscapeError(
    `Path '${target}' changed while the server was checking it (a folder or file was replaced or moved). ` +
    'Nothing was read or written; try again.');
  const movedDuringSave = (target: string) => new ScopeEscapeError(
    `The folder of '${target}' was moved out of the working folder while the server saved. The file was saved ` +
    'in that moved folder, not in the working folder. Check where the folder went.');

  async function check(target: string, purpose: 'read' | 'write' = 'read'): Promise<Checked> {
    for (const root of roots) {
      if (!sameId(idOf(await fsp.stat(root.path, { bigint: true })), root.id)) throw rootReplaced(root);
    }
    const native = path.resolve(target);
    let existing = native;
    const missing: string[] = [];
    for (;;) {
      try {
        await fsp.lstat(existing);
        break;
      } catch (e) {
        if (errCode(e) !== 'ENOENT' && errCode(e) !== 'ENOTDIR') throw e;
        const parent = path.dirname(existing);
        if (parent === existing) break;
        missing.unshift(path.basename(existing));
        existing = parent;
      }
    }
    let realExisting: string;
    try {
      realExisting = await fsp.realpath(existing);
    } catch (e) {
      if (errCode(e) === 'ENOENT') {
        throw new ScopeEscapeError(`Path '${target}' contains a link that points to nothing (a dangling symbolic ` +
          'link). The server refuses it, because writing there would create a file wherever the link points.');
      }
      throw e;
    }
    const real = missing.length > 0 ? path.join(realExisting, ...missing) : realExisting;
    hooks.afterCheck?.('realpath', real);
    if (roots.some((r) => r.path === real)) throw new ScopeEscapeError(`Path '${target}' is the working folder itself, not a file in it.`);
    const holding = roots.filter((r) => isInside(r.path, real)).sort((a, b) => Number(b.write) - Number(a.write));
    const root = holding[0];
    if (!root) throw outside(target);
    if (purpose === 'write' && !root.write) throw notWritable(target);
    let file: Checked['file'] = null;
    if (missing.length === 0) {
      const info = await fsp.stat(real, { bigint: true });
      if (info.isFile() && info.nlink > 1n) {
        throw new ScopeEscapeError(`Path '${target}' is a file with ${info.nlink} hard links. The server cannot prove ` +
          'that every name of that file is inside its working folder, so it does not read or write it. Copy the file first.');
      }
      file = { id: idOf(info), mode: Number(info.mode & 0o777n), isFile: info.isFile() };
    }
    const dir = path.dirname(real);
    return {
      root,
      real,
      dir,
      base: path.basename(real),
      anchor: missing.length > 0 ? realExisting : dir,
      subdirs: missing.slice(0, -1),
      file,
    };
  }

  async function confine(target: string): Promise<string | null> {
    try {
      await check(target);
      return null;
    } catch (e) {
      if (e instanceof ScopeEscapeError) return e.message;
      throw e;
    }
  }

  function assertHere(target: string): void {
    let here: string;
    try {
      here = realpathSync.native('.');
    } catch {
      throw changed(target);
    }
    let rootNow: Identity;
    try {
      rootNow = idOf(statSync(active.path, { bigint: true }));
    } catch {
      throw rootReplaced(active);
    }
    if (!sameId(rootNow, active.id)) throw rootReplaced(active);
    if (!isInside(active.path, here)) throw outside(target);
  }

  function assertFdInside(fd: number, target: string): void {
    if (process.platform !== 'linux') return;
    let where: string;
    try {
      where = readlinkSync(`/proc/self/fd/${fd}`);
    } catch {
      return;
    }
    if (!isInside(active.path, where)) throw outside(target);
  }

  function inDir<T>(root: Root, dir: string, target: string, fn: () => T): T {
    const before = active;
    active = root;
    try {
      return inDirOf(dir, target, fn);
    } finally {
      active = before;
    }
  }

  function inDirOf<T>(dir: string, target: string, fn: () => T): T {
    let previous: string;
    try {
      previous = process.cwd();
    } catch {
      previous = active.path;
    }
    try {
      process.chdir(dir);
    } catch (e) {
      const code = errCode(e);
      if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP') throw changed(target);
      throw e;
    }
    let operationFailed = false;
    let operationError: unknown;
    try {
      assertHere(target);
      return fn();
    } catch (error) {
      operationFailed = true;
      operationError = error;
      throw error;
    } finally {
      try {
        process.chdir(previous);
      } catch (restoreError) {
        try {
          process.chdir(active.path);
        } catch (fallbackError) {
          throw new WorkingDirectoryRestoreError([
            ...(operationFailed ? [operationError] : []), restoreError, fallbackError,
          ]);
        }
      }
    }
  }

  function openHere(name: string, flags: number, target: string, mode?: number): number {
    try {
      return openSync(name, flags | O_NOFOLLOW, mode);
    } catch (e) {
      const code = errCode(e);
      if (code === 'ELOOP' || code === 'EMLINK' || code === 'ENOENT') throw changed(target);
      throw e;
    }
  }

  async function readChecked(target: string, maxBytes = Infinity): Promise<Buffer> {
    const c = await check(target);
    if (!c.file) {
      const err = new Error(`ENOENT: no such file or directory, open '${target}'`) as Error & { code: string };
      err.code = 'ENOENT';
      throw err;
    }
    if (!c.file.isFile) throw new Error(`'${target}' is not a file`);
    const expected = c.file.id;
    hooks.afterCheck?.('open', c.real);
    return inDir(c.root, c.dir, target, () => {
      const fd = openHere(c.base, fsConstants.O_RDONLY, target);
      try {
        const opened = fstatSync(fd, { bigint: true });
        if (!opened.isFile() || opened.nlink > 1n || !sameId(idOf(opened), expected)) throw changed(target);
        assertFdInside(fd, target);
        if (opened.size > BigInt(Number.isFinite(maxBytes) ? maxBytes : Number.MAX_SAFE_INTEGER)) {
          throw new Error('The existing target is too large to scan safely');
        }
        const data = readFileSync(fd);
        assertHere(target);
        assertFdInside(fd, target);
        return data;
      } finally {
        closeSync(fd);
      }
    });
  }

  async function writeChecked(
    target: string, content: string | Uint8Array, exclusive = false, refuseBeforePlace?: RefuseBeforePlace | null,
    progress: { placing: boolean } = { placing: false },
  ): Promise<boolean> {
    if (refuseBeforePlace?.ready) await refuseBeforePlace.ready;
    const c = await check(target, 'write');
    if (exclusive && c.file) throw new ByteWriteError('create-new');
    if (c.file && !c.file.isFile) throw new Error(`'${target}' is a folder, not a file`);
    const locked = await appLock(c.real);
    if (locked !== null) throw new ScopeEscapeError(locked);
    hooks.afterCheck?.('create', c.real);
    return inDir(c.root, c.anchor, target, () => {
      for (const name of c.subdirs) {
        try {
          mkdirSync(name);
        } catch (e) {
          if (errCode(e) !== 'EEXIST') throw e;
        }
        let info: Stats;
        try {
          info = lstatSync(name);
        } catch {
          throw changed(target);
        }
        if (!info.isDirectory()) throw changed(target);
        process.chdir(name);
        assertHere(target);
      }
      return writeHere(c, target, content, exclusive, progress, refuseBeforePlace);
    });
  }

  function placeExclusive(tmpName: string, base: string, tmpId: Identity, target: string): void {
    try {
      linkSync(tmpName, base);
    } catch (e) {
      if (errCode(e) === 'EEXIST') throw new ByteWriteError('create-new', e);
      throw e;
    }
    let placed: Identity;
    try {
      placed = idOf(lstatSync(base, { bigint: true }));
    } catch {
      throw changed(target);
    }
    if (!sameId(placed, tmpId)) throw changed(target);
  }

  function writeHere(
    c: Checked, target: string, content: string | Uint8Array, exclusive: boolean, progress: { placing: boolean },
    refuseBeforePlace?: RefuseBeforePlace | null,
  ): boolean {
    const tmpName = `.${randomBytes(6).toString('hex')}.ops-save.tmp`;
    const fd = openHere(tmpName, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, target, c.file?.mode ?? 0o666);
    let tmpId: Identity | null = null;
    let open = true;
    let renamed = false;
    try {
      tmpId = idOf(fstatSync(fd, { bigint: true }));
      assertFdInside(fd, target);
      hooks.fault?.('write');
      writeFileSync(fd, content, 'utf8');
      if (c.file) fchmodSync(fd, c.file.mode);
      fsyncSync(fd);
      closeSync(fd);
      open = false;
      hooks.afterCheck?.('rename', c.real);
      assertHere(target);
      let here: Identity;
      let asked: Identity;
      let tmpNow: Identity;
      try {
        here = idOf(statSync('.', { bigint: true }));
        asked = idOf(statSync(c.dir, { bigint: true }));
        tmpNow = idOf(lstatSync(tmpName, { bigint: true }));
      } catch {
        throw changed(target);
      }
      if (!sameId(here, asked) || !sameId(tmpNow, tmpId)) throw changed(target);
      if (refuseBeforePlace?.() === true) {
        unlinkSync(tmpName);
        return false;
      }
      hooks.afterCheck?.('commit', c.real);
      hooks.fault?.('rename');
      progress.placing = true;
      if (exclusive) {
        placeExclusive(tmpName, c.base, tmpId, target);
        renamed = true;
        try {
          unlinkSync(tmpName);
        } catch (error) {
          throw new Error(`'${target}' was placed, but removing its temporary name '${tmpName}' next to it failed `
            + `(${String(error)}). The final folder check and the folder sync did not run, so crash durability is unconfirmed. `
            + `If '${tmpName}' still exists, the file has two names and the server refuses to read it until that name is deleted.`);
        }
      } else {
        renameSync(tmpName, c.base);
        renamed = true;
      }
      try {
        assertHere(target);
      } catch {
        throw movedDuringSave(target);
      }
      if (process.platform !== 'win32') {
        try {
          const directoryFd = openSync('.', fsConstants.O_RDONLY | (fsConstants.O_DIRECTORY ?? 0));
          try {
            (hooks.syncDirectory ?? fsyncSync)(directoryFd);
          } finally {
            closeSync(directoryFd);
          }
        } catch (error) {
          throw new Error(`File '${target}' was replaced, but synchronizing its directory failed; `
            + `crash durability is unconfirmed. Inspect the saved file before retrying. ${String(error)}`);
        }
      }
      try {
        assertHere(target);
      } catch {
        throw movedDuringSave(target);
      }
      return true;
    } catch (error) {
      if (open) {
        try { closeSync(fd); } catch { }
      }
      if (tmpId && !renamed) {
        try {
          if (sameId(idOf(lstatSync(tmpName, { bigint: true })), tmpId)) unlinkSync(tmpName);
        } catch { }
      }
      throw error;
    }
  }

  async function statChecked(target: string): Promise<{ id: Identity; isFile: boolean; mtime: Date; size: number } | null> {
    const c = await check(target);
    if (!c.file) return null;
    return inDir(c.root, c.dir, target, () => {
      let info: BigIntStats;
      try {
        info = lstatSync(c.base, { bigint: true });
      } catch {
        throw changed(target);
      }
      if (info.isSymbolicLink()) throw changed(target);
      return { id: idOf(info), isFile: info.isFile(), mtime: info.mtime, size: Number(info.size) };
    });
  }

  const safeNumber = (n: bigint): number | null => (n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : null);
  const stampOf = async (p: string): Promise<FileStamp | null> => {
    const info = await statChecked(p);
    return info ? pathStamp({ size: info.size, mtime: info.mtime, dev: safeNumber(info.id.dev), ino: safeNumber(info.id.ino) }) : null;
  };
  const readOrNull = async (p: string, maxBytes?: number): Promise<Uint8Array | null> => {
    try { return new Uint8Array(await readChecked(p, maxBytes)); } catch (e) {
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
      return await writeChecked(p, data, exclusive, refuse, progress);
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
      let bytes: Buffer;
      try { bytes = await readChecked(p, IFC_FOREIGN_SCAN_MAX_BYTES); } catch (e) {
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
          const info = await statChecked(p);
          if (!info) throw Object.assign(new Error(`ENOENT: no such file or directory, stat '${p}'`), { code: 'ENOENT' });
          before = pathStamp({ size: info.size, mtime: info.mtime, dev: safeNumber(info.id.dev), ino: safeNumber(info.id.ino) });
          return info.size;
        },
        bytes: async () => new Uint8Array(await readChecked(p)),
        missing: e => errCode(e) === 'ENOENT' || missingTarget(e),
        unchanged: async () => fingerprintStillOn(known, before),
        confirmed: async () => fingerprintSeenOn(known, before),
      }, known);
    },
    observe: async p => {
      let info: Awaited<ReturnType<typeof statChecked>>;
      try { info = await statChecked(p); } catch (e) {
        if (e instanceof ScopeEscapeError) throw e;
        return null;
      }
      if (!info) return 'missing';
      if (!info.isFile) return null;
      try { return new Uint8Array(await readChecked(p)); } catch { return 'unreadable'; }
    },
    write: async (p, data, refuseBeforePlace, stampOut) => {
      const placed = await writePath(p, data, false, refuseBeforePlace);
      if (placed && stampOut) placedOn(stampOut, { stamp: () => stampOf(p), holds: expected => holds(p, expected) }, data);
      return placed;
    },
    writeNew: (p, bytes, refuseBeforePlace) => writePath(p, bytes, true, refuseBeforePlace),
    readText: async p => (await readChecked(p)).toString('utf8'),
    readBytes: async p => new Uint8Array(await readChecked(p)),
  };

  async function fileStat(p: string): Promise<FileIdentityInfo> {
    const info = await statChecked(p);
    if (!info) throw new Error(`failed to get metadata of path: ${p} with error: No such file or directory (os error 2)`);
    return { isFile: info.isFile, dev: safeNumber(info.id.dev), ino: safeNumber(info.id.ino), mtime: info.mtime, size: info.size };
  }

  return {
    root: realRoot,
    paths,
    homeDir: async () => folders.home,
    confine,
    exists: async (p) => (await statChecked(p)) !== null,
    stat: fileStat,
    readTextFile: async (p) => {
      const bytes = await readChecked(p);
      return path.extname(p).toLowerCase() === '.xml' ? decodeXmlBytes(bytes) : bytes.toString('utf8');
    },
    readFile: async (p) => new Uint8Array(await readChecked(p)),
    scanTarget: p => paths.scanTarget(p),
    writeTextFile: async (p, content, refuseBeforePlace) => { await writeChecked(p, content, false, refuseBeforePlace); },
    writeNewUserBytes: async (p, bytes) => { await writeChecked(p, bytes, true); },
  };
}
