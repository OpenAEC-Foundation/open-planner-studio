import { promises as fsp } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { DEFAULT_AGENT_SETTINGS, type AgentChoice } from '@/services/agents/agentChoice';
import type { FolderLookup, HeadlessPlatform } from '../platform';
import { createNodeFileFs } from './nodeFs';
import { createNodeBackupFs } from './backupFs';
import { createAppLock, platformDiscoveryDirs, type AppLock } from './appLock';

export interface NodePlatformOptions {
  asset: HeadlessPlatform['asset'];
  dataDir: string;
  agent?: () => AgentChoice;
  home?: string;
  documents?: string;
  discoveryDirs?: readonly string[];
  isPathOpenInApp?: AppLock;
}

async function nodeFolder(folder: string): Promise<FolderLookup> {
  let real: string;
  try {
    real = await fsp.realpath(folder);
  } catch {
    return 'missing';
  }
  const info = await fsp.stat(real, { bigint: true });
  return info.isDirectory() ? { real, key: `${real}|${info.dev}|${info.ino}` } : 'not-a-folder';
}

export function nodePlatform(opts: NodePlatformOptions): HeadlessPlatform {
  const home = opts.home ?? homedir();
  const appLock = opts.isPathOpenInApp ?? createAppLock(opts.discoveryDirs ?? platformDiscoveryDirs());
  return {
    home,
    documents: opts.documents ?? path.join(home, 'Documents'),
    resolve: (...parts) => path.resolve(...parts),
    folder: nodeFolder,
    files: (folders) => createNodeFileFs(folders, appLock),
    backup: createNodeBackupFs(opts.dataDir),
    agentChoice: opts.agent ?? (() => ({ settings: { ...DEFAULT_AGENT_SETTINGS }, launcher: false })),
    asset: opts.asset,
  };
}

export function embeddedAssets(text: Readonly<Record<string, string>>, binary: Readonly<Record<string, string>>): HeadlessPlatform['asset'] {
  const own = (map: Readonly<Record<string, string>>, name: string) => (Object.prototype.hasOwnProperty.call(map, name) ? map[name] : undefined);
  return async (name) => {
    const utf8 = own(text, name);
    if (utf8 !== undefined) return new TextEncoder().encode(utf8);
    const base64 = own(binary, name);
    return base64 === undefined ? null : new Uint8Array(Buffer.from(base64, 'base64'));
  };
}
