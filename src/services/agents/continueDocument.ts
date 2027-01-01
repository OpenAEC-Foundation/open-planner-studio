import type { AppStoreContext } from '@/state/appStoreFactory';
import type { DocumentPayload, RecoveryDocInput, TargetFingerprint } from '@/state/documentContract';
import { recoveryDocumentWithSource, readRecoveryDocument } from '@/state/readRecoveryDocument';
import type { RecoveryDocContent } from '@/services/recovery/recoveryStore';
import { fitsRecord, fitsSaved, readHistory, UnfitHistory, type HistoryRecord } from '@/state/historyRecord';
import { touchesDocument, type AdoptedHistoryEvent } from '@/state/sessionHistory';
import type { CommandCall, RanCommand } from '@/commands/runCommands';
import { mcpDocumentTitle } from '@/commands/runtime';
import { workplanOf } from '@/state/otherPlannings';
import { openHere } from '@/state/slices/documentSlice';
import { isActivePristine } from '@/state/activePlaceholder';
import { samePath } from '@/services/fileAccess/foreignSourceTarget';

export interface KeptDocument {
  path: string | null;
  title: string;
  unsaved: boolean;
  chosen?: boolean;
  part?: string;
  recovery?: RecoveryDocContent;
  knownTargetFingerprint?: TargetFingerprint;
  xerArchive?: string;
  ifcSourceCopy?: string;
  ifcSourceAttachment?: string;
  attachments?: string[];
  callers?: string[];
  behind?: true;
  undo?: HistoryRecord;
}

type Opened = { ok: true; documentId: string; title: string } | { ok: false; error: string };

export type Continued = Opened | { ok: true; documentId: null };

export interface ContinueDeps {
  app: AppStoreContext;
  run: (call: CommandCall) => Promise<RanCommand>;
  choose: (path: string) => void;
  attachment: (name: string) => Promise<Uint8Array>;
  refuse?: () => string | null;
}

export const CONTINUE_TAKES = 'document.continue takes a kept document or a path.';

export const INLINE_SOURCE_LIMIT = 64 << 20;

export function base64(bytes: Uint8Array): string {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

function unbase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

function isKept(doc: unknown): doc is KeptDocument & { recovery: RecoveryDocContent } {
  return typeof doc === 'object' && doc !== null && typeof (doc as KeptDocument).recovery?.ifc === 'string';
}

export function ownIfc(recovery: RecoveryDocContent): boolean {
  return !recovery.ifcSource && !recovery.ifcx;
}

async function sourceCopyOf(doc: KeptDocument, attachment: ContinueDeps['attachment']): Promise<Uint8Array | null> {
  if (doc.ifcSourceCopy) return unbase64(doc.ifcSourceCopy);
  return doc.ifcSourceAttachment ? attachment(doc.ifcSourceAttachment) : null;
}

async function withSource(
  doc: KeptDocument & { recovery: RecoveryDocContent }, input: RecoveryDocInput, attachment: ContinueDeps['attachment'],
): Promise<RecoveryDocInput> {
  const reference = doc.recovery.ifcSource;
  if (!reference || input.ifcSource) return input;
  const copy = await sourceCopyOf(doc, attachment);
  return copy ? recoveryDocumentWithSource(copy, input, reference).catch(() => input) : input;
}

function withTarget(doc: KeptDocument & { recovery: RecoveryDocContent }, input: RecoveryDocInput): RecoveryDocInput {
  if (!ownIfc(doc.recovery)) return input;
  return doc.knownTargetFingerprint ? { ...input, knownTargetFingerprint: doc.knownTargetFingerprint } : { ...input, filePath: null };
}

function tabsWith(app: AppStoreContext, path: string): { id: string; payload: DocumentPayload }[] {
  return app.store.getState().getOpenDocumentPayloads().filter(({ payload }) => payload.filePath !== null && samePath(payload.filePath, path));
}

export async function openForContinue(
  app: AppStoreContext, path: string, part: string | undefined, run: (call: CommandCall) => Promise<RanCommand>,
): Promise<Opened> {
  const state = () => app.store.getState();
  const wanted = () => tabsWith(app, path).find(({ payload }) => part === undefined || workplanOf(payload) === part);
  const before = new Set(tabsWith(app, path).map(({ id }) => id));
  let there = wanted();
  if (!there) {
    const opened = await run({ command: 'file.open', params: { path } });
    if (!opened.ok) return { ok: false, error: opened.error };
    there = wanted();
  }
  const keep = there?.id;
  if (part !== undefined) for (const { id } of tabsWith(app, path)) if (!before.has(id) && id !== keep) state().closeDocument(id);
  if (!there) return { ok: false, error: `${path}: the planning is no longer in this file.` };
  if (state().activeDocumentId !== there.id) {
    const switched = await run({ command: 'document.switch', params: { documentId: there.id } });
    if (!switched.ok) return { ok: false, error: switched.error };
  }
  return inFront(app);
}

function inFront(app: AppStoreContext): Opened {
  const state = app.store.getState();
  return { ok: true, documentId: state.activeDocumentId, title: mcpDocumentTitle(state.getOpenDocuments().find((info) => info.isActive)) };
}

async function freshForContinue(app: AppStoreContext, run: (call: CommandCall) => Promise<RanCommand>): Promise<Opened> {
  if (!isActivePristine(app.store.getState())) {
    const made = await run({ command: 'file.new', params: {} });
    if (!made.ok) return { ok: false, error: made.error };
  }
  return inFront(app);
}

function historyOf(undo: unknown, documentId: string, title: string, fits: string | null): AdoptedHistoryEvent[] | Extract<Opened, { ok: false }> {
  try {
    return undo === undefined ? [] : readHistory(undo, documentId, fits);
  } catch (error) {
    if (!(error instanceof UnfitHistory)) throw error;
    return { ok: false, error: `${title} stays where it is: its undo history does not fit here. ${error.message}` };
  }
}

async function reopen(path: string, part: string | undefined, given: Partial<KeptDocument>, { app, run }: ContinueDeps): Promise<Opened> {
  const already = new Set(tabsWith(app, path).map(({ id }) => id));
  const continued = await openForContinue(app, path, part, run);
  if (!continued.ok || given.undo === undefined) return continued;
  const { documentId, title } = continued;
  const state = app.store.getState();
  const opened = state.getOpenDocumentPayloads().find(({ id }) => id === documentId)?.payload;
  const wasOpen = already.has(documentId);
  const ownHistory = wasOpen && (opened?.isDirty !== false || state.historyEvents.some((event) => touchesDocument(event, documentId)));
  const history = ownHistory
    ? { ok: false as const, error: `${title} stays where it is: it is open here already, with changes of its own.` }
    : historyOf(given.undo, documentId, title, opened ? fitsSaved(opened) : null);
  if (!Array.isArray(history)) {
    if (!wasOpen) state.closeDocument(documentId);
    return history;
  }
  state.adoptHistory(history);
  return continued;
}

async function adopt(doc: KeptDocument & { recovery: RecoveryDocContent }, { app, refuse, attachment }: ContinueDeps): Promise<Opened> {
  const { recovery, xerArchive, undo, title, path, part } = doc;
  const from = { path, ...(part === undefined ? {} : { part }) };
  const here = `${title} is open here already.`;
  if (openHere(app.store.getState(), recovery.id, from)) return { ok: false, error: here };
  const history = historyOf(undo, recovery.id, title, await fitsRecord(recovery));
  if (!Array.isArray(history)) return history;
  const archives = new Map(recovery.xerArchive && xerArchive ? [[recovery.xerArchive, unbase64(xerArchive)]] : []);
  const input = withTarget(doc, await withSource(doc, await readRecoveryDocument({ ...recovery, mtime: null }, archives), attachment));
  const refused = refuse?.();
  if (refused) return { ok: false, error: `${title} stays where it is: ${refused}` };
  switch (app.store.getState().adoptDocument(input, history, from)) {
    case 'adopted': return { ok: true, documentId: input.id, title };
    case 'open here': return { ok: false, error: here };
    case 'not calculable': return { ok: false, error: `${title} could not be calculated again, so it does not come here.` };
  }
}

export async function continueDocument(doc: unknown, deps: ContinueDeps): Promise<Continued> {
  const given = (typeof doc === 'object' && doc !== null ? doc : {}) as Partial<KeptDocument>;
  const part = typeof given.part === 'string' ? given.part : undefined;
  if (given.chosen === true && typeof given.path === 'string') deps.choose(given.path);
  if (isKept(doc)) return adopt(doc, deps);
  if (typeof given.path === 'string') return reopen(given.path, part, given, deps);
  if (given.path === null && given.unsaved === false) return freshForContinue(deps.app, deps.run);
  if (given.path === null && given.unsaved === undefined) return { ok: true, documentId: null };
  return { ok: false, error: CONTINUE_TAKES };
}
