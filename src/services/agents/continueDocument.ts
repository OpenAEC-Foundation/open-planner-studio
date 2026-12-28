import type { AppStoreContext } from '@/state/appStoreFactory';
import type { RecoveryDocInput, TargetFingerprint } from '@/state/documentContract';
import { recoveryDocumentWithSource, readRecoveryDocument } from '@/state/readRecoveryDocument';
import type { RecoveryDocContent } from '@/services/recovery/recoveryStore';
import { readHistory, UnfitHistory, type HistoryRecord } from '@/state/historyRecord';
import type { AdoptedHistoryEvent } from '@/state/sessionHistory';
import type { CommandCall, RanCommand } from '@/commands/runCommands';
import { mcpDocumentTitle } from '@/commands/runtime';
import { workplanOf } from '@/state/otherPlannings';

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
  behind?: true;
  undo?: HistoryRecord;
}

export type Continued = { ok: true; documentId: string; title: string } | { ok: false; error: string };

export interface ContinueDeps {
  app: AppStoreContext;
  open: (path: string, part: string | undefined) => Promise<Continued>;
  choose: (path: string) => void;
}

export const CONTINUE_TAKES = 'document.continue takes a kept document or a path.';

export const HAND_OVER_TEXT_LIMIT = 128 << 20;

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

async function withSource(doc: KeptDocument & { recovery: RecoveryDocContent }, input: RecoveryDocInput): Promise<RecoveryDocInput> {
  const reference = doc.recovery.ifcSource;
  if (!reference || input.ifcSource || !doc.ifcSourceCopy) return input;
  return recoveryDocumentWithSource(unbase64(doc.ifcSourceCopy), input, reference).catch(() => input);
}

function withTarget(doc: KeptDocument & { recovery: RecoveryDocContent }, input: RecoveryDocInput): RecoveryDocInput {
  if (!ownIfc(doc.recovery)) return input;
  return doc.knownTargetFingerprint ? { ...input, knownTargetFingerprint: doc.knownTargetFingerprint } : { ...input, filePath: null };
}

function historyFits(history: readonly AdoptedHistoryEvent[], input: RecoveryDocInput): boolean {
  const latest = history.filter((event) => event.state === 'applied').flatMap((event) => event.deltas)
    .filter((delta) => delta.kind === 'document-data').pop();
  if (!latest) return true;
  const ids = (tasks: readonly { id: string }[]) => tasks.map((task) => task.id).sort().join('\n');
  return latest.after.project.id === input.project.id && ids(latest.after.tasks ?? []) === ids(input.tasks);
}

export async function openForContinue(
  app: AppStoreContext, path: string, part: string | undefined, run: (call: CommandCall) => Promise<RanCommand>,
): Promise<Continued> {
  const state = () => app.store.getState();
  const tabs = () => state().getOpenDocumentPayloads().filter(({ payload }) => payload.filePath === path);
  const wanted = () => tabs().find(({ payload }) => part === undefined || workplanOf(payload) === part);
  const before = new Set(tabs().map(({ id }) => id));
  let there = wanted();
  if (!there) {
    const opened = await run({ command: 'file.open', params: { path } });
    if (!opened.ok) return { ok: false, error: opened.error };
    there = wanted();
  }
  const keep = there?.id;
  if (part !== undefined) for (const { id } of tabs()) if (!before.has(id) && id !== keep) state().closeDocument(id);
  if (!there) return { ok: false, error: `${path}: the planning is no longer in this file.` };
  if (state().activeDocumentId !== there.id) {
    const switched = await run({ command: 'document.switch', params: { documentId: there.id } });
    if (!switched.ok) return { ok: false, error: switched.error };
  }
  const front = state().getOpenDocuments().find((info) => info.isActive);
  return { ok: true, documentId: state().activeDocumentId, title: mcpDocumentTitle(front) };
}

export async function continueDocument(doc: unknown, { app, open, choose }: ContinueDeps): Promise<Continued> {
  const chosen = (doc as KeptDocument | null)?.chosen === true;
  const path = (doc as KeptDocument | null)?.path;
  const part = (doc as KeptDocument | null)?.part;
  if (chosen && typeof path === 'string') choose(path);
  if (!isKept(doc)) {
    return typeof path === 'string' ? open(path, typeof part === 'string' ? part : undefined) : { ok: false, error: CONTINUE_TAKES };
  }
  const { recovery, xerArchive, undo, title } = doc;
  if (app.store.getState().documents.some((open) => open.id === recovery.id)) {
    return { ok: false, error: `${title} is open here already.` };
  }
  let history: AdoptedHistoryEvent[] = [];
  try {
    if (undo !== undefined) history = readHistory(undo, recovery.id);
  } catch (error) {
    if (!(error instanceof UnfitHistory)) throw error;
    return { ok: false, error: `${title} stays where it is: its undo history does not fit here. ${error.message}` };
  }
  const archives = new Map(recovery.xerArchive && xerArchive ? [[recovery.xerArchive, unbase64(xerArchive)]] : []);
  const input = withTarget(doc, await withSource(doc, await readRecoveryDocument({ ...recovery, mtime: null }, archives)));
  if (!historyFits(history, input)) {
    return { ok: false, error: `${title} stays where it is: its undo history belongs to another version of the plan.` };
  }
  if (!app.store.getState().adoptDocument(input, history)) {
    return { ok: false, error: `${title} could not be calculated again, so it does not come here.` };
  }
  return { ok: true, documentId: input.id, title };
}
