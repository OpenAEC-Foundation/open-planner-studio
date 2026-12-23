import { appStoreContext, type AppState } from '@/state/appStore';
import { mcpTransactions } from '@/state/mcpTransaction';
import { buildImportLabels } from '@/i18n/importLabels';
import i18n from '@/i18n/config';
import type { CommandContext, CommandResult } from '@/commands/command';
import { execute } from '@/commands/execute';
import { getCommand } from '@/commands/registry';
import { screenDeps } from '@/commands/files';

screenDeps.importLabels = () => buildImportLabels((key) => i18n.t(key, { ns: 'common' }));

function personContext(): CommandContext {
  return {
    by: 'person',
    connectionMode: 'app',
    app: appStoreContext,
    transactions: mcpTransactions,
    expectedDocId: null,
    paused: false,
    readOnly: false,
    ensureBackup: async () => null,
    markDuplicateBorn: () => {},
  };
}

export async function runCommand(id: string, params?: Record<string, unknown>): Promise<CommandResult> {
  const result = await execute(id, params, personContext());
  if (!result.ok && result.code === 'INTERNAL') console.error(`${id}: ${result.error}`);
  return result;
}

export function runner(id: string): () => void {
  return () => { void runCommand(id); };
}

export function isCommandEnabled(id: string, state: AppState): boolean {
  return getCommand(id)?.enabled?.(state) ?? true;
}
