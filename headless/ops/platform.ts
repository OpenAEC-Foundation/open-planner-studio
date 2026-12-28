import { ScopeEscapeError } from '@/commands/fileScopeError';
import { ByteWriteError } from '@/services/fileAccess/byteWrite';
import { DEFAULT_AGENT_SETTINGS } from '@/services/agents/agentChoice';
import type { BackupFs } from '@/services/mcp/backupService';
import type { FolderLookup, HeadlessPlatform, ScopedFolders } from '../mcp-server/src/platform';
import { noSuchFile, scopedFiles, type CheckedFiles } from '../mcp-server/src/scopedFiles';

interface HostStat { isFile: boolean; size: number; mtimeMs: number; dev: number | null; ino: number | null }

interface HostOps {
  op_home(): string;
  op_path_resolve(parts: string[]): string;
  op_folder(path: string): FolderLookup;
  op_file_refusal(path: string, folders: readonly string[]): string | null;
  op_file_stat(path: string): HostStat | null;
  op_file_read(path: string): Uint8Array<ArrayBuffer>;
  op_file_stage(path: string, bytes: Uint8Array): string;
  op_file_place(staged: string, path: string, exclusive: boolean): boolean;
  op_file_discard(staged: string): void;
  op_asset(name: string): Uint8Array<ArrayBuffer> | null;
}

declare const Deno: { core: { ops: HostOps } };

const NO_BACKUPS = 'planner-cli keeps no backups: save the document with file.save or --out.';

const noBackups = async (): Promise<never> => {
  throw new Error(NO_BACKUPS);
};

const backup: BackupFs = {
  appDataDir: noBackups, join: noBackups, mkdir: noBackups, writeTextFile: noBackups, readDir: noBackups, remove: noBackups,
};

function hostFiles(host: HostOps, folders: ScopedFolders): CheckedFiles {
  const inScope = (target: string, purpose: 'read' | 'write') => {
    const refusal = host.op_file_refusal(target, purpose === 'write' ? folders.write : folders.read);
    if (refusal !== null) throw new ScopeEscapeError(refusal);
  };
  const info = async (target: string) => {
    inScope(target, 'read');
    const stat = host.op_file_stat(target);
    return stat && { isFile: stat.isFile, size: stat.size, mtime: new Date(stat.mtimeMs), dev: stat.dev, ino: stat.ino };
  };
  return {
    home: folders.home,
    confine: async (target) => {
      try {
        inScope(target, 'read');
        return null;
      } catch (e) {
        if (e instanceof ScopeEscapeError) return e.message;
        throw e;
      }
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
      inScope(target, 'write');
      const there = host.op_file_stat(target);
      if (exclusive && there) throw new ByteWriteError('create-new');
      if (there && !there.isFile) throw new Error(`'${target}' is a folder, not a file`);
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

export function opsPlatform(host: HostOps = Deno.core.ops): HeadlessPlatform {
  const home = host.op_home();
  return {
    home,
    documents: host.op_path_resolve([home, 'Documents']),
    resolve: (...parts) => host.op_path_resolve(parts),
    folder: async (path) => host.op_folder(path),
    files: async (folders) => scopedFiles(hostFiles(host, folders)),
    backup,
    agentChoice: () => ({ settings: { ...DEFAULT_AGENT_SETTINGS }, launcher: false }),
    asset: async (name) => host.op_asset(name),
  };
}
