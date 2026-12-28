import type { AppStoreContext } from '@/state/appStoreFactory';
import type { McpTransactions } from '@/state/runtime/createMcpTransactions';
import type { CommandContext } from '@/commands/command';
import type { McpBackupBinding } from './contracts';

export function createMcpContext(
  app: AppStoreContext,
  transactions: McpTransactions,
  backup: McpBackupBinding,
  connectionMode: CommandContext['connectionMode'] = 'app',
): CommandContext {
  const ui = app.store.getState().ui;
  return {
    by: 'assistant',
    app,
    connectionMode,
    transactions,
    expectedDocId: null,
    paused: ui.aiPaused,
    readOnly: ui.aiReadOnly,
    ensureBackup: backup.ensureBackup,
    ...(backup.ensureLibraryBackup ? { ensureLibraryBackup: backup.ensureLibraryBackup } : {}),
    markDuplicateBorn: backup.markDuplicateBorn,
    ...(backup.withheld ? { backupWithheld: backup.withheld } : {}),
  };
}
