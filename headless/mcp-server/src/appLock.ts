import {
  MCP_DISCOVERY_TMP_SUFFIX, openFilesWritePolicy, readOpenFilesFile, type PidState,
} from '@/services/mcp/discoveryContract';

export type AppLock = (realPath: string) => Promise<string | null>;

export const noAppLock: AppLock = async () => null;

export type Ident =
  | { kind: 'file' }
  | { kind: 'missing'; key: string }
  | { kind: 'uncertain'; code: string };

export type Listed = { names: string[] } | { code: string };

export type Read = { text: string } | { code: string };

export interface AppLockFs {
  list(dir: string): Promise<Listed>;
  read(file: string): Promise<Read>;
  identify(path: string): Promise<Ident>;
  pidState(pid: number): PidState;
  join(dir: string, name: string): string;
}

const notThere = (code: string) => code === 'ENOENT' || code === 'ENOTDIR';

export function isOpenFilesName(name: string): boolean {
  return name.startsWith('open-files') && name.endsWith('.json') && !name.endsWith(MCP_DISCOVERY_TMP_SUFFIX);
}

export function openInAppText(realPath: string): string {
  return `'${realPath}' is open in the Open Planner Studio desktop app. The server does not write a file that is ` +
    'open in the app: two programs writing one file lose each other\'s changes. Reading it still works. Save under ' +
    'a different name, or ask the user to close the file in the app or to start the MCP bridge there.';
}

export function appRunningText(realPath: string): string {
  return `Open Planner Studio is running, so the server does not replace the existing file '${realPath}': the app may ` +
    'have it open, also when it opened it just now. Two programs writing one file lose each other\'s changes. Reading ' +
    'it still works. Save under a new file name, or ask the user to start the MCP bridge in the app or to close the app.';
}

export function registerUnusableText(where: string, detail: string): string {
  return `Open Planner Studio may be running, but its list of open files '${where}' cannot be used (${detail}). ` +
    'Until that is solved, the server writes no file at all; reading still works. ' +
    'Ask the user to close Open Planner Studio or to start the MCP bridge there. If the app is newer than this ' +
    'server, update the server.';
}

export function identityUncertainText(realPath: string, side: 'target' | 'open-file', code: string): string {
  return side === 'target'
    ? `The server cannot establish the identity of '${realPath}' (${code}), so it cannot rule out that this file ` +
      'is open in the Open Planner Studio desktop app. It does not write there. Save under a different name, or ' +
      'ask the user to close the file in the app or to start the MCP bridge there.'
    : `The server cannot establish the identity of a file that is open in the Open Planner Studio desktop app ` +
      `(${code}), so it cannot rule out that '${realPath}' is that file. It does not write while that is uncertain. ` +
      'Ask the user to close that file in the app or to start the MCP bridge there.';
}

export function appLockOver(dirs: readonly string[], fs: AppLockFs): AppLock {
  return async (realPath) => {
    const listed: string[] = [];
    let appRunning = false;
    for (const dir of dirs) {
      const found = await fs.list(dir);
      if ('code' in found) {
        if (notThere(found.code)) continue;
        return registerUnusableText(dir, found.code);
      }
      for (const name of found.names.filter(isOpenFilesName).sort()) {
        const file = fs.join(dir, name);
        const read = await fs.read(file);
        if ('code' in read && read.code !== 'ENOENT') return registerUnusableText(file, read.code);
        const open = readOpenFilesFile('text' in read ? read.text : null);
        const policy = openFilesWritePolicy(open, fs.pidState);
        if (policy === 'refuse-all') return registerUnusableText(file, 'it is damaged or in a format this server does not know');
        if (policy === 'check-files' && open.status === 'valid') {
          appRunning = true;
          listed.push(...open.file.files);
        }
      }
    }
    if (!appRunning) return null;
    const target = await fs.identify(realPath);
    if (target.kind === 'uncertain') return identityUncertainText(realPath, 'target', target.code);
    if (target.kind === 'file') return appRunningText(realPath);
    for (const p of listed) {
      const id = await fs.identify(p);
      if (id.kind === 'uncertain') return identityUncertainText(realPath, 'open-file', id.code);
      if (id.kind === 'missing' && id.key === target.key) return openInAppText(realPath);
    }
    return null;
  };
}
