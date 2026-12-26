import type { ImportLabels } from '@/services/importTypes';
import type { ActualStartQuestionItem } from '@/state/slices/types';
import { CommandError } from './runtime';

export type TextNamespace = 'common' | 'task' | 'menu';

export type WindowAction = 'minimize' | 'maximize' | 'close';

export interface AiBridge {
  setServer: (on: boolean) => Promise<void>;
  backupNow: () => Promise<string>;
  openBackupFolder: () => Promise<void>;
  regenerateToken: () => Promise<string>;
  savePort: (port: number) => void;
  setAutoBackup: (on: boolean) => Promise<void>;
}

export interface Screen {
  importLabels: () => ImportLabels;
  text: (key: string, ns: TextNamespace, options?: Record<string, unknown>) => string;
  window: (action: WindowAction) => Promise<void>;
  askActualStart: (items: readonly ActualStartQuestionItem[]) => Promise<Record<string, string> | null>;
  ai: AiBridge;
  searchDependents: () => Promise<void>;
}

let installed: Screen | null = null;

export function installScreen(deps: Screen): void {
  installed = deps;
}

export function screen(): Screen {
  if (!installed) throw new CommandError('NEEDS_APP', 'This command works in the open app window.');
  return installed;
}

export function screenText(key: string, ns: TextNamespace): string | undefined {
  return installed?.text(key, ns);
}
