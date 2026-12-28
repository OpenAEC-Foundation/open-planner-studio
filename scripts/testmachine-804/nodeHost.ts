import { linkSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import { headlessAssetFiles } from '../lib/headless-assets.mjs';
import type { HostOps } from '../../headless/ops/platform';

function realTarget(target: string): string {
  try {
    return realpathSync(target);
  } catch {
    return join(realpathSync(dirname(target)), basename(target));
  }
}

const absent = (op: string) => (): never => {
  throw new Error(`the testmachine runs without ${op}`);
};

export function nodeHostOps(root: string, repo: string): HostOps {
  const rootReal = realpathSync(root);
  const assets = headlessAssetFiles(repo);
  const inside = (real: string) => real === rootReal || real.startsWith(rootReal + sep);
  return {
    op_home: () => homedir(),
    op_path_resolve: (parts) => resolve(...parts),
    op_folder: (path) => {
      let real: string;
      try {
        real = realpathSync(path);
      } catch {
        return 'missing';
      }
      const info = statSync(real, { bigint: true });
      return info.isDirectory() ? { real, key: `${real}|${info.dev}|${info.ino}` } : 'not-a-folder';
    },
    op_file_scope: (path) => {
      const real = realTarget(path);
      return inside(real) ? { real } : { refusal: `'${path}' is outside ${root}` };
    },
    op_file_stat: (path) => {
      try {
        const info = statSync(path);
        return { isFile: info.isFile(), size: info.size, mtimeMs: info.mtimeMs, dev: info.dev, ino: info.ino };
      } catch {
        return null;
      }
    },
    op_file_read: (path) => new Uint8Array(readFileSync(path)),
    op_file_stage: (path, bytes) => {
      const staged = `${path}.${randomBytes(6).toString('hex')}.tmp`;
      writeFileSync(staged, bytes, { flag: 'wx' });
      return staged;
    },
    op_file_place: (staged, path, exclusive) => {
      if (!exclusive) {
        renameSync(staged, path);
        return true;
      }
      try {
        linkSync(staged, path);
        return true;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
        throw e;
      } finally {
        rmSync(staged, { force: true });
      }
    },
    op_file_discard: (staged) => rmSync(staged, { force: true }),
    op_asset: (name) => {
      const file = assets.get(name);
      return file === undefined ? null : new Uint8Array(readFileSync(file));
    },
    op_backup_folder: absent('backups'),
    op_backup_mkdir: absent('backups'),
    op_backup_write: absent('backups'),
    op_backup_read: absent('backups'),
    op_backup_list: absent('backups'),
    op_attachment_has: absent('attachments'),
    op_attachment_write: absent('attachments'),
    op_attachment_read: absent('attachments'),
    op_backup_remove: absent('backups'),
    op_app_place: absent('the app lock'),
    op_app_names: absent('the app lock'),
    op_app_text: absent('the app lock'),
    op_app_identity: absent('the app lock'),
    op_app_pid: absent('the app lock'),
  };
}
