import { isRecord } from '@/utils/guards';
import { castDraft } from 'immer';
import type { CommandContext, CommandEnvelope, CommandErr, CommandErrorCode, CommandOk, CommandResult } from './command';
import type { AppState, AppStoreContext } from '@/state/appStoreFactory';
import { mergeHistoryEvents, type SessionHistoryEvent } from '@/state/sessionHistory';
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
  if (calls.length > MAX_COMMANDS_PER_RUN) {
    return { ok: false, code: 'VALIDATION', error: `At most ${MAX_COMMANDS_PER_RUN} commands in one call.` };
  }
  return refuseAny(calls, ctx);
}

function refuseAny(calls: readonly CommandCall[], ctx: CommandContext): CommandErr | null {
  if (calls.length === 0) return { ok: false, code: 'VALIDATION', error: 'commands is required: a list of {command, params}.' };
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
  return runChecked(calls, ctx, onRan);
}

function runChecked(
  calls: readonly CommandCall[],
  ctx: CommandContext,
  onRan?: (call: CommandCall, result: CommandResult, ms: number) => void,
): Promise<CommandsRan> {
  return ctx.transactions.undoGroup(async () => {
    const ran = await runAll(calls, ctx, onRan);
    if (ctx.transactions.settleDeferredSchedule()) showSettledSchedule(ran.results, ctx);
    return ran;
  });
}

export type RanAsOne = { ok: true; results: RanCommand[] } | { ok: false; at: number | null; error: string };

type Step = 'free' | 'taken back' | 'last' | 'alone';

const MOVES_THROUGH_HISTORY = new Set(['edit.undo', 'edit.redo']);
const LOOKS_TAKEN_BACK = new Set([
  'edit.select', 'edit.selectAll', 'column.list', 'column.add', 'column.remove', 'column.pin', 'column.move', 'column.width', 'column.reset',
]);

function stepOf(call: CommandCall): Step {
  const command = getCommand(call.command);
  if (!command) return 'free';
  if (command.policy === 'tab' || MOVES_THROUGH_HISTORY.has(command.id)) return 'alone';
  if (command.policy === 'none' || command.policy === 'read') return 'free';
  return command.policy === 'edit' || LOOKS_TAKEN_BACK.has(command.id) ? 'taken back' : 'last';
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

interface Before {
  sequence: number;
  history: readonly SessionHistoryEvent[];
  documentId: string;
  saved: readonly unknown[];
  flags: Pick<AppState, 'isDirty' | 'importPristine' | 'autoSaveStart'>;
  selection: Selection;
  recentTaskColumns: AppState['recentTaskColumns'];
}

const savedAs = (s: AppState): readonly unknown[] => [s.filePath, s.knownTargetFingerprint, s.siteFileId, s.siteFileVersion];
type Selection = Pick<AppState, 'selectedTaskIds' | 'activeTaskId'> & Pick<AppState['ui'], 'selectionAnchor'>;

const selectionOf = (s: AppState): Selection => ({ selectedTaskIds: s.selectedTaskIds, activeTaskId: s.activeTaskId, selectionAnchor: s.ui.selectionAnchor });
const same = (left: readonly unknown[], right: readonly unknown[]) => left.every((part, i) => part === right[i]);

function before(app: AppStoreContext): Before {
  const s = app.store.getState();
  return {
    sequence: s.nextHistorySequence,
    history: s.historyEvents,
    documentId: s.activeDocumentId,
    saved: savedAs(s),
    flags: { isDirty: s.isDirty, importPristine: s.importPristine, autoSaveStart: s.autoSaveStart },
    selection: selectionOf(s),
    recentTaskColumns: s.recentTaskColumns,
  };
}

function owned(start: Before, byAssistant: boolean) {
  return (event: SessionHistoryEvent) => event.sequence >= start.sequence && (event.by === 'assistant') === byAssistant;
}

function changedMeanwhile(app: AppStoreContext, start: Before, byAssistant: boolean): boolean {
  const earlier = new Map(start.history.map((event) => [event.id, event]));
  const ours = owned(start, byAssistant);
  return app.store.getState().historyEvents.some((event) =>
    (event.sequence >= start.sequence ? !ours(event) : earlier.get(event.id) !== event));
}

function groupSince(app: AppStoreContext, start: Before, byAssistant: boolean): void {
  if (changedMeanwhile(app, start, byAssistant)) return;
  const ours = owned(start, byAssistant);
  const ids = new Set(app.store.getState().historyEvents.filter(ours).map((event) => event.id));
  if (ids.size < 2) return;
  app.store.setState((s) => { s.historyEvents = castDraft(mergeHistoryEvents(s.historyEvents, ids)); });
}

type TakenBack = 'taken back' | 'changed meanwhile' | 'stuck';

function takeBackSince(app: AppStoreContext, start: Before, byAssistant: boolean): TakenBack {
  const state = () => app.store.getState();
  if (changedMeanwhile(app, start, byAssistant)) return 'changed meanwhile';
  if (state().activeDocumentId !== start.documentId) return 'stuck';
  const ours = owned(start, byAssistant);
  app.store.setState((s) => {
    s.recentTaskColumns = castDraft(start.recentTaskColumns);
    const { selectedTaskIds, activeTaskId, selectionAnchor } = start.selection;
    s.selectedTaskIds = castDraft(selectedTaskIds);
    s.activeTaskId = activeTaskId;
    s.ui.selectionAnchor = castDraft(selectionAnchor);
  });
  for (;;) {
    const latest = state().historyEvents.filter((event) => ours(event) && event.state === 'applied').sort((a, b) => b.sequence - a.sequence)[0];
    if (!latest) break;
    state().undoHistoryEvent(latest.id);
    if (state().historyEvents.some((event) => event.id === latest.id && event.state === 'applied')) return 'stuck';
  }
  const saved = same(savedAs(state()), start.saved);
  app.store.setState((s) => {
    s.historyEvents = castDraft([...start.history]);
    if (saved) Object.assign(s, start.flags);
  });
  return 'taken back';
}

async function runTakenBack(calls: readonly CommandCall[], total: number, ctx: CommandContext): Promise<RanAsOne> {
  const byAssistant = ctx.by === 'assistant';
  const start = before(ctx.app);
  const ran = await runChecked(calls, ctx);
  if (ran.ok) {
    groupSince(ctx.app, start, byAssistant);
    return { ok: true, results: ran.results };
  }
  const at = ran.results.length - 1;
  const failed = ran.results[at];
  if (!failed || failed.ok) return { ok: false, at: null, error: ran.error ?? 'Nothing was run.' };
  const outcome = takeBackSince(ctx.app, start, byAssistant);
  if (outcome === 'taken back') return { ok: false, at, error: errorOf(failed) };
  const why = outcome === 'changed meanwhile'
    ? 'the document was changed by someone else while they ran, and taking them back would take that change back too'
    : 'they could not be taken back';
  return { ok: false, at: null, error: `Command ${at + 1} of ${total} failed: ${errorOf(failed)}\nThe commands before it stay done: ${why}.` };
}

export async function runAsOne(calls: readonly CommandCall[], ctx: CommandContext): Promise<RanAsOne> {
  const refused = refuseAny(calls, ctx);
  if (refused) return { ok: false, at: null, error: refused.error };
  if (calls.length === 1) return runTakenBack(calls, 1, ctx);
  const steps = calls.map(stepOf);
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
