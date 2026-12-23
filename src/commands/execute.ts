import { errorText } from '@/utils/errors';
import type { Command, CommandContext, CommandErr, CommandResult } from './command';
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

function guard(command: Command, ctx: CommandContext): CommandErr | null {
  switch (command.policy) {
    case 'none': return null;
    case 'look': return dialogGuard(ctx, 'changes the view', { ...ctx.app.store.getState().ui, presentationMode: false });
    case 'read': return dialogGuard(ctx, 'reads the schedule');
    default: return changeGuards(ctx);
  }
}

async function backUp(ctx: CommandContext): Promise<{ created: string | null; withheld: string | null } | CommandErr> {
  const withheld = ctx.backupWithheld?.() ?? null;
  if (withheld) return { created: null, withheld };
  try {
    return { created: await ctx.ensureBackup(ctx.app.store.getState().activeDocumentId), withheld: null };
  } catch (e) {
    return commandError(ctx, 'BACKUP_FAILED', `AI backup before the change failed: ${errorText(e)}`);
  }
}

export async function execute(id: string, params: unknown, ctx: CommandContext): Promise<CommandResult> {
  const command = refuseBeforeRun(id, params, ctx);
  if ('ok' in command) return command;
  const refused = guard(command, ctx);
  if (refused) return refused;

  let backup: { created: string | null; withheld: string | null } = { created: null, withheld: null };
  if (command.policy === 'edit' && ctx.by === 'assistant') {
    const made = await backUp(ctx);
    if ('ok' in made) return made;
    backup = made;
    const late = postAwaitGuards(ctx);
    if (late) return late;
  }
  if (command.policy === 'edit' || command.policy === 'write') {
    const drift = driftGuard(ctx);
    if (drift) return drift;
  }

  const historyFrom = ctx.app.store.getState().nextHistorySequence;
  let result: CommandResult;
  try {
    result = await command.run(params ?? {}, ctx);
  } catch (e) {
    result = commandError(ctx, e instanceof CommandError ? e.code : 'INTERNAL', errorText(e));
  }
  if (command.policy === 'edit' && ctx.by === 'assistant' && ctx.transactions.settleStoreEdits(historyFrom) && result.envelope) {
    const { scheduleStale, scheduleError } = buildEnvelope(ctx);
    result.envelope.scheduleStale = scheduleStale;
    if (scheduleError) result.envelope.scheduleError = scheduleError;
    else delete result.envelope.scheduleError;
  }
  if (result.ok) {
    if (backup.created) result.envelope.backupCreated = backup.created;
    if (backup.withheld) result.envelope.backupWithheld = backup.withheld;
  }
  return result;
}
