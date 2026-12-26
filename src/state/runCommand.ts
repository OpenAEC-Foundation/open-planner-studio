import { appStoreContext, type AppState } from '@/state/appStore';
import { mcpTransactions } from '@/state/mcpTransaction';
import { createMcpTransactions } from '@/state/runtime/createMcpTransactions';
import type { AppStoreContext } from '@/state/appStoreFactory';
import { buildImportLabels } from '@/i18n/importLabels';
import i18n from '@/i18n/config';
import { isTauri } from '@/utils/platform';
import type { CommandCall, CommandContext, CommandId, CommandParams, CommandResult } from '@/commands/command';
import { execute } from '@/commands/execute';
import { runCommands, type CommandsRan } from '@/commands/runCommands';
import { isRecord } from '@/utils/guards';
import type { NotifyInput } from '@/state/slices/types';
import { getCommand } from '@/commands/registry';
import { installScreen, type WindowAction } from '@/commands/screen';
import { askActualStart } from '@/state/pendingQuestion';
import { searchDependentProjectsManually } from '@/state/dependentProjectsSearch';
import { saveAiAutoBackup, saveMcpPort } from '@/utils/settingsStore';
import { makeManualBackup, openBackupFolder } from '@/services/mcp/backup';
import { record as recordActivity } from '@/services/mcp/activityLog';
import { basename } from '@/utils/filePath';
import { errorText } from '@/utils/errors';

async function windowAction(action: WindowAction): Promise<void> {
  if (!isTauri()) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const appWindow = getCurrentWindow();
  if (action === 'minimize') await appWindow.minimize();
  else if (action === 'close') await appWindow.close();
  else if (await appWindow.isMaximized()) await appWindow.unmaximize();
  else await appWindow.maximize();
}

async function backupNow(): Promise<string> {
  const started = Date.now();
  try {
    const path = await makeManualBackup();
    recordActivity({
      ts: started, tool: 'manual_backup', summary: basename(path), durationMs: Date.now() - started, ok: true,
      argsJson: '{}', resultJson: JSON.stringify({ path }),
    });
    return path;
  } catch (err) {
    const error = errorText(err);
    recordActivity({
      ts: started, tool: 'manual_backup', summary: i18n.t('aiSafety.backupNow', { ns: 'common' }), durationMs: Date.now() - started,
      ok: false, error, argsJson: '{}', resultJson: JSON.stringify({ error }),
    });
    throw err;
  }
}

const aiServerLive = () => appStoreContext.store.getState().ui.aiServerStatus.state === 'live';

installScreen({
  importLabels: () => buildImportLabels((key) => i18n.t(key, { ns: 'common' })),
  text: (key, ns, options) => (i18n.t as (key: string, options: object) => string)(key, { ...options, ns }),
  window: windowAction,
  askActualStart,
  ai: {
    setServer: async (on) => {
      if (!isTauri()) return;
      const server = await import('@/services/mcp/server');
      if (on) await server.startMcpServer();
      else await server.stopMcpServer();
    },
    backupNow,
    openBackupFolder,
    regenerateToken: async () => (await import('@/services/mcp/server')).regenerateAndApplyMcpToken(aiServerLive),
    savePort: saveMcpPort,
    setAutoBackup: saveAiAutoBackup,
  },
  searchDependents: () => searchDependentProjectsManually(buildImportLabels((key) => i18n.t(key, { ns: 'common' }))),
});

export function personContext(app: AppStoreContext = appStoreContext): CommandContext {
  return {
    by: 'person',
    connectionMode: 'app',
    app,
    transactions: app === appStoreContext ? mcpTransactions : createMcpTransactions(app),
    expectedDocId: null,
    paused: false,
    readOnly: false,
    ensureBackup: async () => null,
    markDuplicateBorn: () => {},
  };
}

export async function runCommand(id: CommandId, params?: CommandParams): Promise<CommandResult> {
  const result = await execute(id, params, personContext());
  if (!result.ok) console.warn(`${id}: ${result.error}`);
  return result;
}

export function refusalsOf(data: unknown): Record<string, unknown>[] {
  return isRecord(data) && Array.isArray(data.refusals) ? data.refusals.filter(isRecord) : [];
}

function refusalNotices(data: unknown): NotifyInput[] {
  return refusalsOf(data).flatMap((refusal) => (Array.isArray(refusal.notices) ? refusal.notices as NotifyInput[] : []));
}

export function showRefusal(error: string, data: unknown, app: AppStoreContext = appStoreContext): void {
  const s = app.store.getState();
  const notices = refusalNotices(data);
  if (notices.length === 0) s.notify({ severity: 'error', messageKey: 'notifications.editRefused', detail: error });
  for (const notice of notices) s.notify(notice);
}

export async function runShowingRefusal(id: CommandId, params?: CommandParams): Promise<CommandResult> {
  const result = await execute(id, params, personContext());
  if (!result.ok) showRefusal(result.error, result.data);
  return result;
}

export function run(call: CommandCall): void {
  void runCommand(call.id, call.params);
}

export async function runAll(calls: readonly CommandCall[], app: AppStoreContext = appStoreContext): Promise<CommandsRan> {
  return runCommands(calls.map(call => ({ command: call.id, params: call.params })), personContext(app));
}

export function failedData(ran: CommandsRan): unknown {
  return ran.ok ? undefined : ran.results[ran.results.length - 1]?.data;
}

export async function runTogether(calls: readonly CommandCall[]): Promise<boolean> {
  const ran = await runAll(calls);
  if (!ran.ok) showRefusal(ran.error ?? '', failedData(ran));
  return ran.ok;
}

export async function runInOrder(calls: readonly CommandCall[]): Promise<void> {
  for (const call of calls) {
    if (!(await runCommand(call.id, call.params)).ok) return;
  }
}

export function runner(id: CommandId, params?: CommandParams): () => void {
  return () => { void runCommand(id, params); };
}

export function isCommandEnabled(id: CommandId, state: AppState, params: CommandParams = {}): boolean {
  return getCommand(id)?.enabled?.(state, params) ?? true;
}

export function isCommandActive(id: CommandId, state: AppState, params: CommandParams = {}): boolean {
  return getCommand(id)?.active?.(state, params) ?? false;
}
