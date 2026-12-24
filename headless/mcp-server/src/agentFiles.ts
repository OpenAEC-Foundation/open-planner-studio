import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  agentChoiceOf, agentSettingsPaths, LAUNCHER_GONE_AFTER_MS, type AgentChoice, type ReadText, type SettingsLocation,
} from '../../../src/services/agents/agentChoice';

export function nodeSettingsLocation(env: Record<string, string | undefined> = process.env): SettingsLocation {
  return { platform: process.platform, home: homedir(), env };
}

function readText(path: string): ReadText {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable';
  }
}

function writtenLately(path: string): boolean {
  try {
    return Date.now() - statSync(path).mtimeMs < LAUNCHER_GONE_AFTER_MS;
  } catch {
    return false;
  }
}

export function readAgentChoice(loc: SettingsLocation = nodeSettingsLocation()): AgentChoice {
  const paths = agentSettingsPaths(loc);
  return agentChoiceOf({
    own: readText(paths.own),
    launcher: readText(paths.launcher),
    launcherProgramExists: (program) => existsSync(program),
    launcherWrittenLately: writtenLately(paths.launcher),
  });
}

function linuxDocuments(home: string, env: Record<string, string | undefined>): string | null {
  const config = (env.XDG_CONFIG_HOME ?? '').startsWith('/') ? env.XDG_CONFIG_HOME as string : join(home, '.config');
  const text = readText(join(config, 'user-dirs.dirs'));
  if (text === 'missing' || text === 'unreadable') return null;
  const line = /^XDG_DOCUMENTS_DIR="([^"]*)"/m.exec(text);
  if (!line) return null;
  const folder = line[1].replace(/^\$HOME/, home);
  return folder.startsWith('/') ? folder : null;
}

function windowsDocuments(env: Record<string, string | undefined>): string | null {
  const shellFolders = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders';
  const answer = spawnSync('reg', ['query', shellFolders, '/v', 'Personal'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
  const line = /Personal\s+REG_(?:EXPAND_)?SZ\s+(.+)/.exec(answer.stdout ?? '');
  if (!line) return null;
  return line[1].trim().replace(/%([^%]+)%/g, (whole, name: string) => env[name] ?? whole);
}

export function documentsFolder(loc: SettingsLocation = nodeSettingsLocation()): string {
  const found = loc.platform === 'win32' ? windowsDocuments(loc.env) : loc.platform === 'linux' ? linuxDocuments(loc.home, loc.env) : null;
  return found ?? join(loc.home, 'Documents');
}
