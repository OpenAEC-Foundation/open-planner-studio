import { errorText } from '@/utils/errors';
import type { AppState } from '@/state/appStore';
import { isBlockingDialogOpen, saveQuestionOpen } from '@/state/blockingDialogs';
import { recordingForAssistant } from '@/state/sessionHistory';
import { shutdownUnderway } from '@/services/appQuit/shutdownPhase';
import type { DocumentInfo } from '@/state/slices/documentSlice';
import type { NotifyInput, UIState } from '@/state/slices/types';
import { displayDocumentTitle } from '@/utils/documents';
import { ensureFreshScheduleForRead, type ReadFreshResult } from './freshness';
import type {
  CommandContext,
  CommandId,
  CommandPolicy,
  RunningCommand,
  CommandEnvelope,
  CommandErrorCode,
  CommandResult,
  CommandErr,
} from './command';

export interface Refusal {
  refusal: string;
  notices?: NotifyInput[];
  [detail: string]: unknown;
}

export interface ItemRejection {
  id: string;
  reason: string;
  refusal?: Refusal;
}

export interface MutationOutcome {
  data: unknown;
  itemRejections?: ItemRejection[];
}

export const MCP_UNTITLED_TITLE = 'New schedule';

export function mcpDocumentTitle(info: DocumentInfo | undefined): string {
  if (!info) return MCP_UNTITLED_TITLE;
  return displayDocumentTitle(info.title, info.untitledOrdinal, MCP_UNTITLED_TITLE);
}

export const DATES_AS_RECORDED_NOTE =
  'Dates as recorded: the dates are the ones recorded in the imported file, not recalculated by Open Planner ' +
  'Studio. Reading commands do not recalculate in this mode, because recalculating would replace the recorded dates. ' +
  'The user can recalculate in the app (Recalculate, F5), and any change you make with a command that changes ' +
  'the schedule recalculates it and leaves this mode.';

export const EDIT_IN_PROGRESS_NOTE =
  'Not recalculated: the user is in the middle of an edit in the app (dragging or typing), and ' +
  'recalculating now would move bars under their hands. The dates may be out of date (`scheduleStale`); ' +
  'read again in a moment.';

export function buildEnvelope(ctx: CommandContext): CommandEnvelope {
  const s = ctx.app.store.getState();
  const active = s.getOpenDocuments().find((d) => d.isActive);
  const envelope: CommandEnvelope = {
    activeDocumentId: s.activeDocumentId,
    documentTitle: mcpDocumentTitle(active),
    scheduleStale: s.scheduleStale,
    paused: s.ui.aiPaused,
    readOnly: s.ui.aiReadOnly,
  };
  if (s.datesAsRecorded) {
    envelope.datesAsRecorded = true;
    envelope.scheduleNote = DATES_AS_RECORDED_NOTE;
  }
  if (s.cpmResult?.error) envelope.scheduleError = s.cpmResult.error;
  return envelope;
}

const DIALOG_FLAGS = [
  'pendingCloseDocId', 'savingBeforeClose', 'appClosing',
  'showTaskDialog', 'showProjectInfoDialog', 'showSettingsDialog', 'showCalendarDialog', 'showUpdateDialog',
  'showNewProjectDialog', 'showNewOrOpenProjectDialog', 'showFeedbackDialog', 'showStructureDialog',
  'showLevelingDialog', 'showBaselineDialog', 'showColumnsDialog', 'showFilterDialog', 'showLayoutsDialog',
  'showProjectOverview', 'presentationMode', 'showTourOverlay', 'showWelcomeDialog', 'showTutorialOffer',
  'showStatsDialog', 'showWeeklyDialog', 'showProgressImportDialog', 'showSiteRecordsDialog',
  'pendingExtensionConsent', 'pendingActualStartQuestion', 'pendingPhaseAssignmentQuestion', 'pendingCsvColumns',
  'pendingIfcxPlannings', 'pendingSiteOpen', 'pendingSiteSave', 'pendingIfcSchemaQuestion', 'pendingVariantDownload',
  'pendingPlanOnlyQuestion', 'pendingForeignChangesQuestion', 'pendingDependentAnchorWarning',
] as const satisfies readonly (keyof UIState)[];

type DialogFlag = typeof DIALOG_FLAGS[number];

const DIALOG_TARGETS = ['editingTaskId', 'layoutDialogTargetId'] as const satisfies readonly (keyof UIState)[];

const CLOSING_FLAGS: readonly DialogFlag[] = ['pendingCloseDocId', 'savingBeforeClose', 'appClosing'];
const SAVE_QUESTION_FLAGS: readonly DialogFlag[] = [
  'pendingSiteSave', 'pendingCsvColumns', 'pendingIfcxPlannings', 'pendingSiteOpen', 'pendingIfcSchemaQuestion',
  'pendingDependentAnchorWarning', 'pendingPlanOnlyQuestion', 'pendingVariantDownload', 'pendingForeignChangesQuestion',
];
const TASK_QUESTION_FLAGS: readonly DialogFlag[] = ['pendingPhaseAssignmentQuestion', 'pendingActualStartQuestion'];
const ASKS_TASK_QUESTION: ReadonlySet<CommandId> = new Set<CommandId>(['task.insert', 'template.insert', 'task.setProgress']);
const SHARES_UNDO_WITH_DIALOG: ReadonlySet<CommandId> = new Set<CommandId>(['edit.undo', 'edit.redo', 'schedule.undoShift']);
const ONLY_LOOKS: ReadonlySet<CommandPolicy> = new Set<CommandPolicy>(['none', 'read', 'look']);

function openFlag(ui: UIState, flags: readonly DialogFlag[]): DialogFlag | null {
  return flags.find((flag) => ui[flag] !== null && ui[flag] !== undefined && ui[flag] !== false) ?? null;
}

function shutdownName(): string | null {
  const owner = shutdownUnderway();
  return owner === null ? null : `${owner} in progress`;
}

function openDialogName(ui: UIState): string {
  return openFlag(ui, DIALOG_FLAGS) ?? 'a dialog';
}

export function dialogGuard(ctx: CommandContext, command: RunningCommand | undefined = ctx.command): CommandErr | null {
  if (ctx.by === 'person') return null;
  const ui = ctx.app.store.getState().ui;
  const id = command?.id;
  const policy = command?.policy ?? 'edit';
  const refuse = (flag: string, why: string) => commandError(ctx, 'DIALOG_OPEN', `${why} Open in the app: ${flag}.`);

  const closing = ONLY_LOOKS.has(policy) ? null : openFlag(ui, CLOSING_FLAGS) ?? shutdownName();
  if (closing) return refuse(closing, 'The app is closing a document, quitting or installing an update; a change now would be lost. Try again when that is done.');
  if (policy === 'tab' && isBlockingDialogOpen(ui)) {
    return refuse(openDialogName(ui), 'The user has a dialog open that belongs to this document; the AI cannot open, switch or close a document until the user closes it.');
  }
  if (id !== undefined && SHARES_UNDO_WITH_DIALOG.has(id) && isBlockingDialogOpen(ui)) {
    return refuse(openDialogName(ui), 'The user has a dialog open and shares the undo history with the AI; undo and redo wait until the user closes it.');
  }
  if (policy === 'write' && saveQuestionOpen(ui)) return refuse(openFlag(ui, SAVE_QUESTION_FLAGS) ?? 'a save question', 'The app is saving and waits for the user to answer a question; writing a file now would wait for that answer.');
  const taskQuestion = id !== undefined && ASKS_TASK_QUESTION.has(id) ? openFlag(ui, TASK_QUESTION_FLAGS) : null;
  if (taskQuestion) return refuse(taskQuestion, 'The app asks the user a question about a task; this command could ask another one, so it waits until the user answers.');
  return null;
}

function changesDialogs(ui: UIState, patch: Partial<UIState>): boolean {
  return [...DIALOG_FLAGS, ...DIALOG_TARGETS].some((key) => key in patch && patch[key] !== ui[key]);
}

export function dialogPatchGuard(ctx: CommandContext, patch: Partial<UIState>): CommandErr | null {
  if (ctx.by === 'person') return null;
  const ui = ctx.app.store.getState().ui;
  if (!changesDialogs(ui, patch) || !isBlockingDialogOpen({ ...ui, presentationMode: false })) return null;
  return commandError(ctx, 'DIALOG_OPEN', `The user has a dialog open; the AI cannot open or close a dialog over it, that would lose what the user is filling in. Open in the app: ${openDialogName(ui)}.`);
}

export class CommandError extends Error {
  readonly code: CommandErrorCode;
  readonly data?: { refusals: (Refusal & { id?: string })[] };
  constructor(code: CommandErrorCode, message: string, refusals?: (Refusal & { id?: string })[]) {
    super(message);
    this.name = 'CommandError';
    this.code = code;
    if (refusals && refusals.length > 0) this.data = { refusals };
  }
}

export function contextEnvelope(ctx: CommandContext): CommandEnvelope {
  const envelope = buildEnvelope(ctx);
  envelope.paused = ctx.paused;
  envelope.readOnly = ctx.readOnly;
  return envelope;
}

export function commandError(ctx: CommandContext, code: CommandErrorCode, message: string): CommandErr {
  return { ok: false, code, error: message, envelope: contextEnvelope(ctx) };
}

export function mapTransactionError(message: string): CommandErrorCode {
  return /circular dependency|kringverwijzing|\bkring\b|cyclus|\bcycle\b/i.test(message) ? 'CYCLE' : 'VALIDATION';
}

export function refusedItems(refused: readonly ItemRejection[]): CommandError {
  const code = refused.every((item) => mapTransactionError(item.reason) === 'CYCLE') ? 'CYCLE' : 'VALIDATION';
  const count = refused.length === 1 ? 'an item was' : `${refused.length} items were`;
  return new CommandError(code, `Nothing was changed: ${count} refused. ${refused.map((item) => `${item.id}: ${item.reason}`).join('; ')}`,
    refused.flatMap((item) => (item.refusal ? [{ id: item.id, ...item.refusal }] : [])));
}

export function changeGuards(ctx: CommandContext): CommandErr | null {
  if (ctx.by === 'person') return null;
  if (ctx.paused) {
    return commandError(ctx, 'PAUSED', 'The person has paused the AI in the app; commands that change something are refused for now.');
  }
  if (ctx.readOnly) {
    return commandError(ctx, 'READ_ONLY', 'The person has set the AI to read-only in the app; commands that change something are refused while it is on.');
  }
  return dialogGuard(ctx);
}

export function recordingFor<T>(ctx: CommandContext, fn: () => T): T {
  return ctx.by === 'assistant' ? recordingForAssistant(fn) : fn();
}

export function postAwaitGuards(ctx: CommandContext): CommandErr | null {
  const ui = ctx.app.store.getState().ui;
  ctx.paused = ui.aiPaused;
  ctx.readOnly = ui.aiReadOnly;
  return changeGuards(ctx);
}

export function driftGuard(ctx: CommandContext): CommandErr | null {
  if (ctx.by === 'person') return null;
  const activeId = ctx.app.store.getState().activeDocumentId;
  if (ctx.expectedDocId !== null && ctx.expectedDocId !== activeId) {
    return commandError(
      ctx,
      'DOC_DRIFT',
      `The active document has changed: was ${ctx.expectedDocId}, now ${activeId} — confirm with document.switch`,
    );
  }
  if (ctx.expectedDocId === null) {
    ctx.expectedDocId = activeId;
  }
  return null;
}

export function runRead(
  ctx: CommandContext,
  fn: (s: AppState, freshen: () => ReadFreshResult) => unknown,
  opts?: { freshSchedule?: boolean },
): CommandResult {
  const freshness: { result?: ReadFreshResult } = {};
  const freshen = (): ReadFreshResult => (freshness.result ??= freshenScheduleForRead(ctx));
  try {
    if (opts?.freshSchedule) freshen();
    const data = fn(ctx.app.store.getState(), freshen);
    const envelope = buildEnvelope(ctx);
    if (freshness.result?.recomputed) envelope.scheduleRecalculated = true;
    if (freshness.result?.heldByEdit) envelope.scheduleNote = EDIT_IN_PROGRESS_NOTE;
    return { ok: true, envelope, data };
  } catch (e) {
    if (e instanceof CommandError) return commandError(ctx, e.code, e.message);
    return commandError(ctx, 'INTERNAL', errorText(e));
  }
}

export function freshenScheduleForRead(ctx: CommandContext): ReadFreshResult {
  if (ctx.transactions.isActive()) return { recomputed: false };
  return ensureFreshScheduleForRead(ctx.app);
}

export function runEdit(
  ctx: CommandContext,
  fn: () => MutationOutcome,
  opts?: {
    beforeTransaction?: () => void;
    afterTransaction?: () => void;
    calculate?: boolean;
  },
): CommandResult {
  const late = postAwaitGuards(ctx) ?? driftGuard(ctx);
  if (late) return late;
  opts?.beforeTransaction?.();

  let stepError: CommandError | undefined;
  const res = ctx.transactions.run(() => {
    try {
      const outcome = fn();
      if (outcome.itemRejections && outcome.itemRejections.length > 0) throw refusedItems(outcome.itemRejections);
      return outcome;
    } catch (e) {
      if (e instanceof CommandError) stepError = e;
      throw e;
    }
  }, { by: ctx.by, calculate: opts?.calculate, coalesceKey: ctx.coalesceKey });
  if (!res.ok) {
    if (stepError) return { ...commandError(ctx, stepError.code, stepError.message), ...(stepError.data ? { data: stepError.data } : {}) };
    return commandError(ctx, mapTransactionError(res.error), res.error);
  }

  opts?.afterTransaction?.();
  const envelope = buildEnvelope(ctx);
  if (res.timephasedGuidanceLost > 0) envelope.timephasedGuidanceLost = res.timephasedGuidanceLost;
  if (res.remainingWorkRecomputed.length > 0) {
    const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;
    envelope.remainingWorkRecomputed = res.remainingWorkRecomputed.map((item) => ({
      taskId: item.taskId, taskName: item.taskName, assignmentId: item.assignmentId, resourceId: item.resourceId,
      beforeHours: hours(item.beforeMinutes), afterHours: hours(item.afterMinutes),
    }));
  }
  return { ok: true, envelope, data: res.value.data };
}

export function bindExpectedDoc(ctx: CommandContext): void {
  ctx.expectedDocId = ctx.app.store.getState().activeDocumentId;
}
