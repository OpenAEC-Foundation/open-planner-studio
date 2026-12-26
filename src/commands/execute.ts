import { errorText } from '@/utils/errors';
import type { Command, CommandContext, CommandErr, CommandResult, LibraryBackup } from './command';
import { checkParams } from './check';
import { getCommand, unknownCommandMessage } from './registry';
import { buildEnvelope, changeGuards, CommandError, commandError, dialogGuard, driftGuard, postAwaitGuards } from './runtime';

export function refuseBeforeRun(id: string, params: unknown, ctx: CommandContext): CommandErr | Command {
  const command = getCommand(id);
  if (!command || (command.onlyPerson && ctx.by === 'assistant')) return commandError(ctx, 'VALIDATION', unknownCommandMessage(id));
  const invalid = checkParams(command.id, command.params, params, command.hints);
  if (invalid) return commandError(ctx, 'VALIDATION', invalid);
  if (command.needsApp && ctx.connectionMode === 'headless') {
    return commandError(ctx, 'NEEDS_APP', `${command.id} works in the open app; Open Planner Studio runs without a window here.`);
  }
  return command;
}

function guard(policy: Command['policy'], ctx: CommandContext): CommandErr | null {
  switch (policy) {
    case 'none': return null;
    case 'look': return dialogGuard(ctx, 'changes the view', { ...ctx.app.store.getState().ui, presentationMode: false });
    case 'read': return dialogGuard(ctx, 'reads the schedule');
    default: return changeGuards(ctx);
  }
}

interface Backups { created: string | null; library: LibraryBackup | null; withheld: string | null }

async function backUp(ctx: CommandContext, policy: Command['policy']): Promise<Backups | CommandErr> {
  const withheld = ctx.backupWithheld?.() ?? null;
  if (withheld) return { created: null, library: null, withheld };
  try {
    const created = await ctx.ensureBackup(ctx.app.store.getState().activeDocumentId);
    const library = policy === 'library' ? await (ctx.ensureLibraryBackup?.() ?? null) : null;
    return { created, library, withheld: null };
  } catch (e) {
    return commandError(ctx, 'BACKUP_FAILED', `AI backup before the change failed: ${errorText(e)}`);
  }
}

function librarySnapshot(ctx: CommandContext): readonly unknown[] {
  const { companies, pools, defaultCompanyId } = ctx.app.store.getState();
  return [companies, pools, defaultCompanyId];
}

export async function execute(id: string, params: unknown, ctx: CommandContext): Promise<CommandResult> {
  const command = refuseBeforeRun(id, params, ctx);
  if ('ok' in command) return command;
  const policy = command.readsWhen?.(params ?? {}) ? 'read' : command.policy;
  const refused = guard(policy, ctx);
  if (refused) return refused;

  const edits = policy === 'edit' || policy === 'library';
  let backup: Backups = { created: null, library: null, withheld: null };
  const backsUp = edits && ctx.by === 'assistant';
  if (backsUp) {
    const made = await backUp(ctx, policy);
    if ('ok' in made) return made;
    backup = made;
  }
  const late = (backsUp ? postAwaitGuards(ctx) : null) ?? (edits || policy === 'write' ? driftGuard(ctx) : null);
  if (late) {
    backup.library?.unused();
    return late;
  }

  const historyFrom = ctx.app.store.getState().nextHistorySequence;
  const libraryBefore = librarySnapshot(ctx);
  let result: CommandResult;
  try {
    result = await command.run(params ?? {}, ctx);
  } catch (e) {
    result = e instanceof CommandError && e.data
      ? { ...commandError(ctx, e.code, errorText(e)), data: e.data }
      : commandError(ctx, e instanceof CommandError ? e.code : 'INTERNAL', errorText(e));
  }
  if (edits && ctx.by === 'assistant' && ctx.transactions.settleStoreEdits(historyFrom) && result.envelope) {
    const { scheduleStale, scheduleError } = buildEnvelope(ctx);
    result.envelope.scheduleStale = scheduleStale;
    if (scheduleError) result.envelope.scheduleError = scheduleError;
    else delete result.envelope.scheduleError;
  }
  if (backup.library && librarySnapshot(ctx).every((part, i) => part === libraryBefore[i])) {
    backup.library.unused();
    backup.library = null;
  }
  if (result.ok) {
    if (backup.created) result.envelope.backupCreated = backup.created;
    if (backup.library) result.envelope.libraryBackupCreated = backup.library.path;
    if (backup.withheld) result.envelope.backupWithheld = backup.withheld;
  }
  return result;
}
