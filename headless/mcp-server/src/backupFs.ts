import { constants, promises as fsp } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { writeViaTemp } from '@/services/fileAccess/atomicWrite';
import os from 'node:os';
import type { BackupFs } from '@/services/mcp/backupService';

export function defaultDataDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = os.homedir(),
): string {
  const name = 'open-planner-studio-mcp';
  if (platform === 'win32') {
    const base = env.LOCALAPPDATA || env.APPDATA || path.join(home, 'AppData', 'Local');
    return path.join(base, name);
  }
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', name);
  const xdg = env.XDG_DATA_HOME && path.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : path.join(home, '.local', 'share');
  return path.join(xdg, name);
}

export function createNodeBackupFs(dataDir: string): BackupFs {
  return {
    appDataDir: async () => dataDir,
    join: async (...parts) => path.join(...parts),
    mkdir: async (dir) => { await fsp.mkdir(dir, { recursive: true }); },
    writeTextFile: (p, content) => writeViaTemp(
      {
        writeTextFile: (file, text) => fsp.writeFile(file, text, { encoding: 'utf8', flag: 'wx' }),
        rename: async (from, to) => {
          try {
            await fsp.link(from, to);
          } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (code !== 'EOPNOTSUPP' && code !== 'ENOTSUP' && code !== 'EPERM' && code !== 'ENOSYS' && code !== 'EXDEV') throw error;
            await fsp.copyFile(from, to, constants.COPYFILE_EXCL);
          }
          await fsp.unlink(from);
        },
        remove: (file) => fsp.unlink(file),
      },
      p,
      path.join(path.dirname(p), `.ops-${randomUUID()}.tmp`),
      content,
    ),
    readFile: p => fsp.readFile(p),
    readDir: async (dir) => (await fsp.readdir(dir, { withFileTypes: true }))
      .map((entry) => ({ name: entry.name, isDirectory: entry.isDirectory() })),
    remove: async (p) => {
      const info = await fsp.lstat(p);
      if (info.isDirectory()) await fsp.rmdir(p);
      else await fsp.unlink(p);
    },
  };
}
