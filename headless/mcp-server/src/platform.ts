import type { McpFileFs } from '@/commands/files';
import type { PathFiles } from '@/services/fileAccess/pathFiles';
import type { BackupFs } from '@/services/mcp/backupService';
import type { AgentChoice } from '@/services/agents/agentChoice';

export interface ScopedFolders { read: readonly string[]; write: readonly string[]; home: string }

export type ScopedFiles = McpFileFs & { paths: PathFiles };

export type FolderLookup = { real: string; key: string } | 'missing' | 'not-a-folder';

export interface Attachments {
  has(name: string): Promise<boolean>;
  write(name: string, bytes: Uint8Array): Promise<void>;
  read(name: string): Promise<Uint8Array>;
}

export interface HeadlessPlatform {
  home: string;
  documents: string;
  resolve(...parts: string[]): string;
  folder(path: string): Promise<FolderLookup>;
  files(folders: ScopedFolders): Promise<ScopedFiles>;
  backup: BackupFs;
  attachments: Attachments;
  agentChoice(): AgentChoice;
  asset(name: string): Promise<Uint8Array<ArrayBuffer> | null>;
}

export const ASSET = {
  guide: (url: string) => url.replace(/^\/+/, ''),
  report: (file: string) => `report/${file}`,
  locale: (language: string, namespace: string) => `locales/${language}/${namespace}.json`,
  ifcxSave: 'ifcx/ifcx-save.wasm',
} as const;
