import { ScopeEscapeError } from '@/commands/fileScopeError';
import { ByteWriteError } from '@/services/fileAccess/byteWrite';
import { DEFAULT_AGENT_SETTINGS } from '@/services/agents/agentChoice';
import type { BackupFs } from '@/services/mcp/backupService';
import { mcpDiscoveryDirs, type DiscoveryLocation, type PidState } from '@/services/mcp/discoveryContract';
import type { FolderLookup, HeadlessPlatform, ScopedFolders } from '../mcp-server/src/platform';
import { noSuchFile, scopedFiles, type CheckedFiles } from '../mcp-server/src/scopedFiles';
import { appLockOver, type AppLock, type Ident, type Listed, type Read } from '../mcp-server/src/appLock';

interface HostStat { isFile: boolean; size: number; mtimeMs: number; dev: number | null; ino: number | null }

type Scoped = { real: string } | { refusal: string };

export interface HostOps {
  op_home(): string;
  op_path_resolve(parts: string[]): string;
  op_folder(path: string): FolderLookup;
  op_file_scope(path: string, write: boolean): Scoped;
  op_file_stat(path: string): HostStat | null;
  op_file_read(path: string): Uint8Array<ArrayBuffer>;
  op_file_stage(path: string, bytes: Uint8Array): string;
  op_file_place(staged: string, path: string, exclusive: boolean): boolean;
  op_file_discard(staged: string): void;
  op_asset(name: string): Uint8Array<ArrayBuffer> | null;
  op_backup_folder(): string;
  op_backup_mkdir(path: string): void;
  op_backup_write(path: string, text: string): void;
  op_backup_read(path: string): Uint8Array<ArrayBuffer>;
  op_backup_list(path: string): { name: string; isDirectory: boolean }[];
  op_backup_remove(path: string): void;
  op_attachment_has(name: string): boolean;
  op_attachment_write(name: string, bytes: Uint8Array): void;
  op_attachment_read(name: string): Uint8Array<ArrayBuffer>;
  op_app_place(): DiscoveryLocation;
  op_app_names(dir: string): Listed;
  op_app_text(file: string): Read;
  op_app_identity(path: string): Ident;
  op_app_pid(pid: number): PidState;
}

declare const Deno: { core: { ops: HostOps } };

function hostBackups(host: HostOps): BackupFs {
  return {
    appDataDir: async () => host.op_backup_folder(),
    join: async (...parts) => host.op_path_resolve(parts),
    mkdir: async (dir) => host.op_backup_mkdir(dir),
    writeTextFile: async (path, text) => host.op_backup_write(path, text),
    readFile: async (path) => host.op_backup_read(path),
    readDir: async (dir) => host.op_backup_list(dir),
    remove: async (path) => host.op_backup_remove(path),
  };
}

function hostAppLock(host: HostOps): AppLock {
  return appLockOver(mcpDiscoveryDirs(host.op_app_place()), {
    list: async (dir) => host.op_app_names(dir),
    read: async (file) => host.op_app_text(file),
    identify: async (path) => host.op_app_identity(path),
    pidState: (pid) => host.op_app_pid(pid),
    join: (dir, name) => host.op_path_resolve([dir, name]),
  });
}

function hostFiles(host: HostOps, folders: ScopedFolders, appLock: AppLock | null): CheckedFiles {
  const inScope = (target: string, purpose: 'read' | 'write'): string => {
    const scoped = host.op_file_scope(target, purpose === 'write');
    if ('refusal' in scoped) throw new ScopeEscapeError(scoped.refusal);
    return scoped.real;
  };
  const info = async (target: string) => {
    inScope(target, 'read');
    const stat = host.op_file_stat(target);
    return stat && { isFile: stat.isFile, size: stat.size, mtime: new Date(stat.mtimeMs), dev: stat.dev, ino: stat.ino };
  };
  return {
    home: folders.home,
    confine: async (target) => {
      const scoped = host.op_file_scope(target, false);
      return 'refusal' in scoped ? scoped.refusal : null;
    },
    info,
    read: async (target, maxBytes = Infinity) => {
      const stat = await info(target);
      if (stat === null) throw noSuchFile(target);
      if (!stat.isFile) throw new Error(`'${target}' is not a file`);
      if (stat.size > maxBytes) throw new Error('The existing target is too large to scan safely');
      return host.op_file_read(target);
    },
    write: async (target, content, exclusive = false, refuseBeforePlace = null, progress = { placing: false }) => {
      if (refuseBeforePlace?.ready) await refuseBeforePlace.ready;
      const real = inScope(target, 'write');
      const there = host.op_file_stat(target);
      if (exclusive && there) throw new ByteWriteError('create-new');
      if (there && !there.isFile) throw new Error(`'${target}' is a folder, not a file`);
      const locked = appLock && await appLock(real);
      if (locked !== null) throw new ScopeEscapeError(locked);
      const staged = host.op_file_stage(target, typeof content === 'string' ? new TextEncoder().encode(content) : content);
      if (refuseBeforePlace?.() === true) {
        host.op_file_discard(staged);
        return false;
      }
      progress.placing = true;
      if (!host.op_file_place(staged, target, exclusive)) throw new ByteWriteError('create-new');
      return true;
    },
  };
}

export interface OpsPlatformOptions { appLock: boolean }

export function opsPlatform({ appLock: guarded }: OpsPlatformOptions, host: HostOps = Deno.core.ops): HeadlessPlatform {
  const home = host.op_home();
  const appLock = guarded ? hostAppLock(host) : null;
  return {
    home,
    documents: host.op_path_resolve([home, 'Documents']),
    resolve: (...parts) => host.op_path_resolve(parts),
    folder: async (path) => host.op_folder(path),
    files: async (folders) => scopedFiles(hostFiles(host, folders, appLock)),
    backup: hostBackups(host),
    attachments: {
      has: async (name) => host.op_attachment_has(name),
      write: async (name, bytes) => host.op_attachment_write(name, bytes),
      read: async (name) => host.op_attachment_read(name),
    },
    agentChoice: () => ({ settings: { ...DEFAULT_AGENT_SETTINGS }, launcher: false }),
    asset: async (name) => host.op_asset(name),
  };
}
