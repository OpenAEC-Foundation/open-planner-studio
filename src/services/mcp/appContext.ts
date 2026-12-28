import { appStoreContext, type AppStoreContext } from '@/state/appStore';
import { mcpTransactions } from '@/state/mcpTransaction';
import { createMcpTransactions, type McpTransactions } from '@/state/runtime/createMcpTransactions';
import { isTauri } from '@/utils/platform';
import { createAppBackupService, ensureBackup, ensureLibraryBackup, markDuplicateBorn } from './backup';
import { createMcpContext } from './context';
import type { CommandContext } from '@/commands/command';
import type { McpBackupBinding } from './contracts';

export function buildMcpContext(
  app: AppStoreContext = appStoreContext,
  transactions?: McpTransactions,
  backupOverride?: McpBackupBinding,
): CommandContext {
  const contextBackupService = app === appStoreContext ? null : createAppBackupService(app);
  const backup: McpBackupBinding = backupOverride ?? (
    app === appStoreContext
      ? { ensureBackup, ensureLibraryBackup, markDuplicateBorn }
      : {
          ensureBackup: (docId) => isTauri()
            ? contextBackupService!.ensureBackup(docId)
            : Promise.resolve(null),
          ensureLibraryBackup: () => isTauri() ? contextBackupService!.ensureLibraryBackup() : Promise.resolve(null),
          markDuplicateBorn: contextBackupService!.markDuplicateBorn,
        }
  );
  return createMcpContext(
    app,
    transactions ?? (app === appStoreContext ? mcpTransactions : createMcpTransactions(app)),
    backup,
  );
}
