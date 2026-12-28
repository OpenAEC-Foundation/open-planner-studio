import { isRecord } from '@/utils/guards';
import type { CommandContext, CommandEnvelope, CommandErr, CommandErrorCode, CommandOk, CommandPolicy, CommandResult } from './command';
import type { AppStoreContext } from '@/state/appStoreFactory';
import type { SessionHistoryEvent } from '@/state/sessionHistory';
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

export type RanAsOne = { ok: true; results: RanCommand[] } | { ok: false; at: number | null; error: string };

type Step = 'taken back' | 'last' | 'alone';

const TAKEN_BACK = new Set<CommandPolicy>(['none', 'look', 'read', 'edit']);
const MOVES_THROUGH_HISTORY = new Set(['edit.undo', 'edit.redo']);

function stepOf(call: CommandCall): Step {
  const command = getCommand(call.command);
  if (!command) return 'taken back';
  if (command.policy === 'tab' || MOVES_THROUGH_HISTORY.has(call.command)) return 'alone';
  return TAKEN_BACK.has(command.policy) ? 'taken back' : 'last';
}

function refuseOrder(steps: readonly Step[], calls: readonly CommandCall[]): string | null {
  const alone = steps.indexOf('alone');
  if (alone >= 0) {
    return `Nothing was run. Command ${alone + 1} (${calls[alone].command}) changes which document or which step of the history is current, so it cannot be part of a list: send it separately.`;
  }
  const last = steps.indexOf('last');
  if (last >= 0 && steps.slice(last).includes('taken back')) {
    return `Nothing was run. Command ${last + 1} (${calls[last].command}) cannot be taken back, so it comes after every command that can: put it last or send it separately.`;
  }
  return null;
}

function errorOf(failed: RanCommand & { ok: false }): string {
  return failed.data === undefined ? failed.error : `${failed.error}\n${JSON.stringify(failed.data)}`;
}

type TakenBack = 'taken back' | 'changed meanwhile' | 'stuck';

function takeBackSince(app: AppStoreContext, sequence: number, byAssistant: boolean): TakenBack {
  const ours = (event: SessionHistoryEvent) => event.sequence >= sequence && (event.by === 'assistant') === byAssistant;
  const since = () => app.store.getState().historyEvents.filter((event) => event.sequence >= sequence);
  const lowest = Math.min(...since().filter(ours).map((event) => event.sequence));
  if (since().some((event) => !ours(event) && event.sequence > lowest)) return 'changed meanwhile';
  for (;;) {
    const latest = since().filter((event) => ours(event) && event.state === 'applied').sort((a, b) => b.sequence - a.sequence)[0];
    if (!latest) break;
    app.store.getState().undoHistoryEvent(latest.id);
    if (since().some((event) => event.id === latest.id && event.state === 'applied')) return 'stuck';
  }
  app.store.setState((state) => { state.historyEvents = state.historyEvents.filter((event) => !ours(event)); });
  return 'taken back';
}

async function runTakenBack(calls: readonly CommandCall[], total: number, ctx: CommandContext): Promise<RanAsOne> {
  const sequence = ctx.app.store.getState().nextHistorySequence;
  const ran = await runCommands(calls, ctx);
  if (ran.ok) return { ok: true, results: ran.results };
  const at = ran.results.length - 1;
  const failed = ran.results[at];
  if (!failed || failed.ok) return { ok: false, at: null, error: ran.error ?? 'Nothing was run.' };
  const outcome = takeBackSince(ctx.app, sequence, ctx.by === 'assistant');
  if (outcome === 'taken back') return { ok: false, at, error: errorOf(failed) };
  const why = outcome === 'changed meanwhile'
    ? 'the document was changed by someone else while they ran, and taking them back would take that change back too'
    : 'they could not be taken back';
  return { ok: false, at: null, error: `Command ${at + 1} of ${total} failed: ${errorOf(failed)}\nThe commands before it stay done: ${why}.` };
}

export async function runAsOne(calls: readonly CommandCall[], ctx: CommandContext): Promise<RanAsOne> {
  const refused = refuseCalls(calls, ctx);
  if (refused) return { ok: false, at: null, error: refused.error };
  const steps = calls.map(stepOf);
  if (calls.length === 1) return runTakenBack(calls, 1, ctx);
  const wrongOrder = refuseOrder(steps, calls);
  if (wrongOrder) return { ok: false, at: null, error: wrongOrder };
  const tailFrom = steps.includes('last') ? steps.indexOf('last') : calls.length;
  const first = tailFrom > 0 ? await runTakenBack(calls.slice(0, tailFrom), calls.length, ctx) : { ok: true as const, results: [] };
  if (!first.ok) return first;
  const results = [...first.results];
  for (const [i, call] of calls.slice(tailFrom).entries()) {
    const ran = await runOne(call, ctx);
    if (!ran.ok) {
      const at = tailFrom + i;
      const stays = at === 0 ? 'Nothing before it was run.' : `Command${at === 1 ? ' 1 was' : `s 1 to ${at} were`} carried out and stay${at === 1 ? 's' : ''} done.`;
      return { ok: false, at: null, error: `Command ${at + 1} of ${calls.length} (${call.command}) failed: ${errorOf(ran)}\n${stays}` };
    }
    results.push(ran);
  }
  return { ok: true, results };
}

export async function runOne(call: CommandCall, ctx: CommandContext): Promise<RanCommand> {
  const ran = await runCommands([call], ctx);
  return ran.results[0] ?? { ok: false, command: call.command, code: ran.code ?? 'VALIDATION', error: ran.error ?? `${call.command} did not run.` };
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
