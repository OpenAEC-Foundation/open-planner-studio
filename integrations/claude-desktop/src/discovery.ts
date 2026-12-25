import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { uptime } from 'node:os';
import { join } from 'node:path';
import {
  mcpDiscoveryDirs, mcpDiscoveryNames, readOpenFilesFile, readRuntimeFile, type DiscoveryLocation, type PidState,
} from '../../../src/services/mcp/discoveryContract';
import type { AppTarget } from './proxy';

export function pidState(pid: number): PidState {
  try {
    process.kill(pid, 0);
    return 'alive';
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error ? (error as { code: unknown }).code : null;
    if (code === 'ESRCH') return 'dead';
    if (code === 'EPERM') return 'alive';
    return 'unknown';
  }
}

const LINUX_TICKS_PER_SECOND = 100;

function linuxProcessStart(pid: number): number | null {
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
  const ticks = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]);
  const bootSeconds = Number(/^btime (\d+)$/m.exec(readFileSync('/proc/stat', 'utf8'))?.[1]);
  return Number.isFinite(ticks) && Number.isFinite(bootSeconds) ? (bootSeconds + ticks / LINUX_TICKS_PER_SECOND) * 1000 : null;
}

function windowsProcessStart(pid: number): number | null {
  const script = `[DateTimeOffset]::new((Get-Process -Id ${pid}).StartTime).ToUnixTimeMilliseconds()`;
  const started = Number(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 5000, windowsHide: true }).trim());
  return Number.isFinite(started) && started > 0 ? started : null;
}

function psProcessStart(pid: number): number | null {
  const started = Date.parse(execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 5000, env: { ...process.env, LC_ALL: 'C' } }).trim());
  return Number.isNaN(started) ? null : started;
}

export function processStart(pid: number): number | null {
  try {
    if (process.platform === 'linux') return linuxProcessStart(pid);
    return process.platform === 'win32' ? windowsProcessStart(pid) : psProcessStart(pid);
  } catch {
    return null;
  }
}

const CLOCK_ROUNDING_MS = 2000;

export interface AppFinderOptions {
  location: DiscoveryLocation;
  devInstance: string | null;
  log: (line: string) => void;
  readText?: (file: string) => string | null;
  pidState?: (pid: number) => PidState;
  processStart?: (pid: number) => number | null;
}

function readOrNull(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error ? (error as { code: unknown }).code : null;
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw error;
  }
}

export function createAppFinder(opts: AppFinderOptions): () => AppTarget | null {
  const dirs = mcpDiscoveryDirs(opts.location);
  const name = mcpDiscoveryNames(opts.devInstance).runtime;
  const readText = opts.readText ?? readOrNull;
  const alive = opts.pidState ?? pidState;
  let lastNote = '';
  const note = (text: string) => {
    if (text !== lastNote) opts.log(text);
    lastNote = text;
  };
  return () => {
    const skipped: string[] = [];
    for (const dir of dirs) {
      const file = join(dir, name);
      let text: string | null;
      try {
        text = readText(file);
      } catch (error) {
        skipped.push(`${file} cannot be read (${error instanceof Error ? error.message : String(error)})`);
        continue;
      }
      const read = readRuntimeFile(text);
      if (read.status === 'missing') continue;
      if (read.status === 'unusable') {
        skipped.push(`${file} is not usable (${read.reason})`);
        continue;
      }
      const { pid, port, token, appVersion } = read.file;
      if (alive(pid) === 'dead') {
        skipped.push(`${file} is left over: process ${pid} is not running`);
        continue;
      }
      note(`found the app: ${file} (Open Planner Studio ${appVersion}, pid ${pid}, port ${port})`);
      return { port, token, appVersion, pid, key: `${pid}|${port}|${token}` };
    }
    note(skipped.length > 0 ? `no running app: ${skipped.join('; ')}` : `no running app: no ${name} in ${dirs.join(' or ')}`);
    return null;
  };
}

export function createAppRunningCheck(opts: Omit<AppFinderOptions, 'log'>): () => boolean {
  const dirs = mcpDiscoveryDirs(opts.location);
  const name = mcpDiscoveryNames(opts.devInstance).openFiles;
  const readText = opts.readText ?? readOrNull;
  const alive = opts.pidState ?? pidState;
  const startOf = opts.processStart ?? processStart;
  const startedBefore = (pid: number, written: number): boolean =>
    (startOf(pid) ?? Date.now() - uptime() * 1000) <= written + CLOCK_ROUNDING_MS;
  return () => dirs.some((dir) => {
    let text: string | null;
    try {
      text = readText(join(dir, name));
    } catch {
      return false;
    }
    const read = readOpenFilesFile(text);
    return read.status === 'valid' && alive(read.file.pid) !== 'dead' && startedBefore(read.file.pid, Date.parse(read.file.updatedAt));
  });
}
