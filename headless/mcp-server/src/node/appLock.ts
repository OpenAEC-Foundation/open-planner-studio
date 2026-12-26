import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mcpDiscoveryDirs, type PidState } from '@/services/mcp/discoveryContract';
import { appLockOver, type AppLock, type Ident } from '../appLock';

export { noAppLock, type AppLock } from '../appLock';

export function platformDiscoveryDirs(env: Record<string, string | undefined> = process.env): string[] {
  return mcpDiscoveryDirs({ platform: process.platform, home: os.homedir(), env });
}

function errCode(e: unknown): string {
  return e && typeof e === 'object' && 'code' in e ? String((e as { code: unknown }).code) : 'unknown error';
}

function nodePidState(pid: number): PidState {
  try {
    process.kill(pid, 0);
    return 'alive';
  } catch (e) {
    const code = errCode(e);
    if (code === 'ESRCH') return 'dead';
    if (code === 'EPERM') return 'alive';
    return 'unknown';
  }
}

const notThere = (code: string) => code === 'ENOENT' || code === 'ENOTDIR';

async function identify(p: string): Promise<Ident> {
  if (!path.isAbsolute(p)) return { kind: 'uncertain', code: 'not an absolute path' };
  try {
    await fsp.lstat(p);
  } catch (e) {
    const code = errCode(e);
    if (!notThere(code)) return { kind: 'uncertain', code };
    return missingKey(p);
  }
  try {
    await fsp.stat(await fsp.realpath(p));
    return { kind: 'file' };
  } catch (e) {
    return { kind: 'uncertain', code: errCode(e) };
  }
}

async function missingKey(p: string): Promise<Ident> {
  const tail: string[] = [];
  let cur = p;
  for (;;) {
    const parent = path.dirname(cur);
    if (parent === cur) return { kind: 'uncertain', code: 'no existing parent folder' };
    tail.unshift(path.basename(cur));
    cur = parent;
    try {
      await fsp.lstat(cur);
      break;
    } catch (e) {
      const code = errCode(e);
      if (!notThere(code)) return { kind: 'uncertain', code };
    }
  }
  let realParent: string;
  try {
    realParent = await fsp.realpath(cur);
  } catch (e) {
    return { kind: 'uncertain', code: errCode(e) };
  }
  const key = `${realParent.endsWith(path.sep) ? realParent : realParent + path.sep}${tail.join(path.sep)}`;
  return { kind: 'missing', key: process.platform === 'darwin' || process.platform === 'win32' ? key.toLowerCase() : key };
}

export interface AppLockDeps {
  pidState?: (pid: number) => PidState;
}

export function createAppLock(dirs: readonly string[], deps: AppLockDeps = {}): AppLock {
  return appLockOver(dirs, {
    list: async (dir) => {
      try {
        return { names: await fsp.readdir(dir) };
      } catch (e) {
        return { code: errCode(e) };
      }
    },
    read: async (file) => {
      try {
        return { text: await fsp.readFile(file, 'utf8') };
      } catch (e) {
        return { code: errCode(e) };
      }
    },
    identify,
    pidState: deps.pidState ?? nodePidState,
    join: (dir, name) => path.join(dir, name),
  });
}
