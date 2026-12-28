import { isRecord } from '@/utils/guards';
import { castDraft } from 'immer';
import type { CommandContext, CommandEnvelope, CommandErr, CommandErrorCode, CommandOk, CommandResult } from './command';
import type { AppState, AppStoreContext } from '@/state/appStoreFactory';
import { mergeHistoryEvents, recordingAssistant, type SessionHistoryEvent } from '@/state/sessionHistory';
import { execute, refuseBeforeRun } from './execute';
import { getCommand } from './registry';
import { buildEnvelope } from './runtime';
import { markDocumentUnsaved } from '@/state/documentEdited';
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
  created = new Map<string, string>(),
): Promise<CommandsRan> {
  return ctx.transactions.undoGroup(ctx.by, async () => {
    const ran = await runAll(calls, ctx, onRan, created);
    if (ctx.transactions.settleDeferredSchedule()) showSettledSchedule(ran.results, ctx);
    return ran;
  });
}

export type RanAsOne = { ok: true; results: RanCommand[] } | { ok: false; at: number | null; error: string; data?: unknown };

type Step = 'free' | 'taken back' | 'last' | 'alone';

const MOVES_THROUGH_HISTORY = new Set(['edit.undo', 'edit.redo', 'schedule.undoShift']);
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

type Schema = Pick<AppState['project'], 'ifcSchema' | 'ifcSchemaUnconfirmed'>;

interface Before {
  sequence: number;
  history: readonly SessionHistoryEvent[];
  documentId: string;
  saved: readonly unknown[];
  flags: Pick<AppState, 'isDirty' | 'importPristine' | 'autoSaveStart'>;
  looks: Looks;
}

const savedAs = (s: AppState): readonly unknown[] => [s.filePath, s.knownTargetFingerprint, s.siteFileId, s.siteFileVersion];
type Looks = readonly [Pick<AppState, 'selectedTaskIds' | 'activeTaskId'> & Pick<AppState['ui'], 'selectionAnchor'>, AppState['recentTaskColumns']];

const selectionParts = (s: AppState): readonly unknown[] => [s.selectedTaskIds, s.activeTaskId, s.ui.selectionAnchor];
const looksOf = (s: AppState): Looks => [
  { selectedTaskIds: s.selectedTaskIds, activeTaskId: s.activeTaskId, selectionAnchor: s.ui.selectionAnchor }, s.recentTaskColumns,
];
const schemaOf = (s: AppState): Schema => ({ ifcSchema: s.project.ifcSchema, ifcSchemaUnconfirmed: s.project.ifcSchemaUnconfirmed });
const sameSchema = (left: Schema, right: Schema) => left.ifcSchema === right.ifcSchema && left.ifcSchemaUnconfirmed === right.ifcSchemaUnconfirmed;
const same = (left: readonly unknown[], right: readonly unknown[]) => left.every((part, i) => part === right[i]);
const sameLooks = (left: Looks, right: Looks): [boolean, boolean] => [
  same(Object.values(left[0]), Object.values(right[0])), left[1] === right[1],
];

function before(app: AppStoreContext): Before {
  const s = app.store.getState();
  return {
    sequence: s.nextHistorySequence,
    history: s.historyEvents,
    documentId: s.activeDocumentId,
    saved: savedAs(s),
    flags: { isDirty: s.isDirty, importPristine: s.importPristine, autoSaveStart: s.autoSaveStart },
    looks: looksOf(s),
  };
}

interface Watched {
  pruned: Map<string, SessionHistoryEvent>;
  others: boolean;
  left: Looks;
  schema: { from: Schema; left: Schema } | null;
  schemaByOthers: boolean;
  stop: () => void;
}

function watch(app: AppStoreContext, start: Before, byAssistant: boolean): Watched {
  const ours = owned(start, byAssistant);
  const seen: Watched = { pruned: new Map(), others: false, left: start.looks, schema: null, schemaByOthers: false, stop: () => {} };
  seen.stop = app.store.subscribe((now, was) => {
    if (now.historyEvents !== was.historyEvents) {
      if (now.historyEvents.some((event) => event.sequence >= start.sequence && !ours(event))) seen.others = true;
      if (now.nextHistorySequence > was.nextHistorySequence) {
        const kept = new Set(now.historyEvents.map((event) => event.id));
        for (const event of was.historyEvents) if (ours(event) && !kept.has(event.id)) seen.pruned.set(event.id, event);
      }
    }
    const moved = !same(selectionParts(now), selectionParts(was)) || now.recentTaskColumns !== was.recentTaskColumns;
    if (moved && (!byAssistant || recordingAssistant())) seen.left = looksOf(now);
    const sameDocument = now.activeDocumentId === start.documentId && was.activeDocumentId === start.documentId;
    if (sameDocument && !sameSchema(schemaOf(now), schemaOf(was))) {
      const ours = byAssistant === recordingAssistant();
      seen.schema = ours ? { from: seen.schema?.from ?? schemaOf(was), left: schemaOf(now) } : null;
      if (!ours) seen.schemaByOthers = true;
    }
  });
  return seen;
}

function owned(start: Before, byAssistant: boolean) {
  return (event: SessionHistoryEvent) => event.sequence >= start.sequence && (event.by === 'assistant') === byAssistant;
}

function changedMeanwhile(app: AppStoreContext, start: Before, byAssistant: boolean, seen: Watched): boolean {
  if (seen.others) return true;
  const earlier = new Map(start.history.map((event) => [event.id, event]));
  const ours = owned(start, byAssistant);
  return app.store.getState().historyEvents.some((event) =>
    (event.sequence >= start.sequence ? !ours(event) : earlier.get(event.id) !== event));
}

function groupSince(app: AppStoreContext, start: Before, byAssistant: boolean, seen: Watched): void {
  if (changedMeanwhile(app, start, byAssistant, seen) || seen.pruned.size > 0) return;
  const ours = owned(start, byAssistant);
  const ids = new Set(app.store.getState().historyEvents.filter(ours).map((event) => event.id));
  if (ids.size < 2) return;
  app.store.setState((s) => { s.historyEvents = castDraft(mergeHistoryEvents(s.historyEvents, ids)); });
}

type TakenBack = 'taken back' | 'changed meanwhile' | 'stuck';

function takeBackSince(app: AppStoreContext, start: Before, byAssistant: boolean, seen: Watched): TakenBack {
  const state = () => app.store.getState();
  if (changedMeanwhile(app, start, byAssistant, seen)) return 'changed meanwhile';
  if (state().activeDocumentId !== start.documentId) return 'stuck';
  const ours = owned(start, byAssistant);
  const [selectionLeft, columnsLeft] = sameLooks(looksOf(state()), seen.left);
  const [{ selectedTaskIds, activeTaskId, selectionAnchor }, recentTaskColumns] = start.looks;
  app.store.setState((s) => {
    if (seen.pruned.size > 0) s.historyEvents = castDraft([...s.historyEvents, ...seen.pruned.values()].sort((a, b) => a.sequence - b.sequence));
    if (columnsLeft) s.recentTaskColumns = castDraft(recentTaskColumns);
    if (!selectionLeft) return;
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
  const now = schemaOf(state());
  const schemaBack = seen.schema && sameSchema(now, seen.schema.left) && !sameSchema(now, seen.schema.from) ? seen.schema.from : null;
  app.store.setState((s) => {
    s.historyEvents = castDraft([...start.history]);
    if (schemaBack) Object.assign(s.project, schemaBack);
    if (saved && !seen.schemaByOthers) Object.assign(s, start.flags);
    else if (schemaBack) markDocumentUnsaved(s);
  });
  return 'taken back';
}

async function runTakenBack(
  calls: readonly CommandCall[], total: number, ctx: CommandContext, created: Map<string, string>,
): Promise<RanAsOne> {
  const byAssistant = ctx.by === 'assistant';
  const start = before(ctx.app);
  const seen = watch(ctx.app, start, byAssistant);
  let ran: CommandsRan;
  try {
    ran = await runChecked(calls, ctx, undefined, created);
  } finally {
    seen.stop();
  }
  if (ran.ok) {
    groupSince(ctx.app, start, byAssistant, seen);
    return { ok: true, results: ran.results };
  }
  const at = ran.results.length - 1;
  const failed = ran.results[at];
  if (!failed || failed.ok) return { ok: false, at: null, error: ran.error ?? 'Nothing was run.' };
  const outcome = takeBackSince(ctx.app, start, byAssistant, seen);
  if (outcome === 'taken back') return { ok: false, at, error: errorOf(failed), data: failed.data };
  const why = outcome === 'changed meanwhile'
    ? 'the document was changed by someone else while they ran, and taking them back would take that change back too'
    : 'they could not be taken back';
  return { ok: false, at: null, error: `Command ${at + 1} of ${total} failed: ${errorOf(failed)}\nThe commands before it stay done: ${why}.`, data: failed.data };
}

export async function runAsOne(calls: readonly CommandCall[], ctx: CommandContext): Promise<RanAsOne> {
  const refused = refuseAny(calls, ctx);
  if (refused) return { ok: false, at: null, error: refused.error };
  const created = new Map<string, string>();
  if (calls.length === 1) return runTakenBack(calls, 1, ctx, created);
  const steps = calls.map(stepOf);
  const wrongOrder = refuseOrder(steps, calls);
  if (wrongOrder) return { ok: false, at: null, error: wrongOrder };
  const tailFrom = steps.includes('last') ? steps.indexOf('last') : calls.length;
  const first = tailFrom > 0 ? await runTakenBack(calls.slice(0, tailFrom), calls.length, ctx, created) : { ok: true as const, results: [] };
  if (!first.ok) return first;
  const results = [...first.results];
  for (const [i, call] of calls.slice(tailFrom).entries()) {
    const ran = firstOf(call, await runChecked([call], ctx, undefined, created));
    if (!ran.ok) {
      const at = tailFrom + i;
      const stays = at === 0 ? 'Nothing before it was run.' : `Command${at === 1 ? ' 1 was' : `s 1 to ${at} were`} carried out and stay${at === 1 ? 's' : ''} done.`;
      return { ok: false, at: null, error: `Command ${at + 1} of ${calls.length} (${call.command}) failed: ${errorOf(ran)}\n${stays}`, data: ran.data };
    }
    results.push(ran);
  }
  return { ok: true, results };
}

function firstOf(call: CommandCall, ran: CommandsRan): RanCommand {
  return ran.results[0] ?? { ok: false, command: call.command, code: ran.code ?? 'VALIDATION', error: ran.error ?? `${call.command} did not run.` };
}

export async function runOne(call: CommandCall, ctx: CommandContext): Promise<RanCommand> {
  return firstOf(call, await runCommands([call], ctx));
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
  onRan: ((call: CommandCall, result: CommandResult, ms: number) => void) | undefined,
  created: Map<string, string>,
): Promise<CommandsRan> {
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
