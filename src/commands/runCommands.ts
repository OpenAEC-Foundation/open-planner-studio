import { isRecord } from '@/utils/guards';
import type { CommandContext, CommandEnvelope, CommandErr, CommandErrorCode, CommandOk, CommandResult } from './command';
import { execute, refuseBeforeRun } from './execute';
import { getCommand } from './registry';
import { buildEnvelope } from './runtime';
import { TEMP_ID_PATTERN } from './helpers';

export const MAX_COMMANDS_PER_RUN = 500;

export interface CommandCall {
  command: string;
  params?: unknown;
}

export type RanCommand = (Omit<CommandOk, 'envelope'> | Omit<CommandErr, 'envelope'>) & { command: string; envelope?: CommandEnvelope };

export interface CommandsRan {
  ok: boolean;
  results: RanCommand[];
  code?: CommandErrorCode;
  error?: string;
}

const FREE_TEXT_KEYS = new Set<string>([
  'name', 'names', 'description', 'descriptions', 'notes', 'note', 'title', 'label',
  'code', 'wbsCode', 'summary', 'text', 'author', 'company', 'reason', 'comment', 'headers', 'cells', 'key', 'take', 'target', 'columns',
]);

function withCreatedIds(value: unknown, created: ReadonlyMap<string, string>, freeText = false): unknown {
  if (created.size === 0) return value;
  if (typeof value === 'string') return freeText || !TEMP_ID_PATTERN.test(value) ? value : created.get(value) ?? value;
  if (Array.isArray(value)) return value.map((v) => withCreatedIds(v, created, freeText));
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withCreatedIds(v, created, freeText || FREE_TEXT_KEYS.has(k))]));
  }
  return value;
}

function rememberCreated(result: CommandResult, created: Map<string, string>): void {
  const made = result.ok && isRecord(result.data) ? result.data.created : undefined;
  if (!isRecord(made)) return;
  for (const [tempId, id] of Object.entries(made)) {
    if (typeof id === 'string' && TEMP_ID_PATTERN.test(tempId)) created.set(tempId, id);
  }
}

export function refuseCalls(calls: readonly CommandCall[], ctx: CommandContext): CommandErr | null {
  if (calls.length === 0) return { ok: false, code: 'VALIDATION', error: 'commands is required: a list of {command, params}.' };
  if (calls.length > MAX_COMMANDS_PER_RUN) {
    return { ok: false, code: 'VALIDATION', error: `At most ${MAX_COMMANDS_PER_RUN} commands in one call.` };
  }
  for (const [i, call] of calls.entries()) {
    const refused = refuseBeforeRun(call.command, call.params, ctx);
    if ('ok' in refused) return { ...refused, error: `Nothing was run. Command ${i + 1}: ${refused.error}` };
  }
  return null;
}

export async function runCommands(
  calls: readonly CommandCall[],
  ctx: CommandContext,
  onRan?: (call: CommandCall, result: CommandResult, ms: number) => void,
): Promise<CommandsRan> {
  const refused = refuseCalls(calls, ctx);
  if (refused) return { ok: false, results: [], code: refused.code, error: refused.error };
  return ctx.transactions.undoGroup(async () => {
    const ran = await runAll(calls, ctx, onRan);
    if (ctx.transactions.settleDeferredSchedule()) showSettledSchedule(ran.results, ctx);
    return ran;
  });
}

function showSettledSchedule(results: RanCommand[], ctx: CommandContext): void {
  const shown = [...results].reverse().find((result) => result.envelope)?.envelope;
  if (!shown) return;
  const { scheduleStale, scheduleError } = buildEnvelope(ctx);
  const settled = { ...shown, scheduleStale };
  delete settled.scheduleError;
  if (scheduleError) settled.scheduleError = scheduleError;
  results[results.length - 1].envelope = settled;
}

async function runAll(
  calls: readonly CommandCall[],
  ctx: CommandContext,
  onRan?: (call: CommandCall, result: CommandResult, ms: number) => void,
): Promise<CommandsRan> {
  const created = new Map<string, string>();
  const results: RanCommand[] = [];
  let lastEnvelope = '';
  for (const [i, call] of calls.entries()) {
    const params = withCreatedIds(call.params, created);
    const started = Date.now();
    const command = getCommand(call.command);
    const edits = command?.policy === 'edit';
    if (!edits || command?.readsSchedule?.(params)) ctx.transactions.settleDeferredSchedule();
    const result = await (edits && i < calls.length - 1
      ? ctx.transactions.deferSchedule(() => execute(call.command, params, ctx))
      : execute(call.command, params, ctx));
    onRan?.({ command: call.command, params }, result, Date.now() - started);
    const { envelope, ...rest } = result;
    const shown = JSON.stringify(envelope ?? null);
    results.push({ command: call.command, ...rest, ...(envelope && shown !== lastEnvelope ? { envelope } : {}) });
    lastEnvelope = shown;
    if (!result.ok) {
      const before = i === 0 ? 'Nothing before it was run.' : `The ${i === 1 ? 'one' : `${i} commands`} before it ${i === 1 ? 'was' : 'were'} carried out.`;
      return { ok: false, results, code: result.code, error: `Command ${i + 1} of ${calls.length} (${call.command}) failed: ${result.error}\n${before}` };
    }
    rememberCreated(result, created);
  }
  return { ok: true, results };
}
