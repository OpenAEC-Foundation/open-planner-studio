import type { AppStoreContext } from '@/state/appStoreFactory';
import type { DocumentPayload } from '@/state/documentContract';
import { untilAllSourcesSettled } from '@/state/documentSource';
import { recoverySourceDocument } from '@/state/recoverySourceDocument';
import { RecoveryDeltaTracker } from '@/services/recovery/recoveryDelta';
import { recoverySnapshotInput, writeRecoverySnapshot } from '@/services/recovery/recoverySnapshotInput';
import type { RecoveryDocContent, RecoverySaveInput } from '@/services/recovery/recoveryStore';
import { fitsRecord, fitsSaved, writeHistory } from '@/state/historyRecord';
import type { SessionHistoryEvent } from '@/state/sessionHistory';
import { mcpDocumentTitle } from '@/commands/runtime';
import { isActivePristine } from '@/state/activePlaceholder';
import type { CallerTargets } from '@/services/agents/callerTargets';
import type { Attachments } from '../mcp-server/src/platform';
import { base64, continueDocument, INLINE_SOURCE_LIMIT, ownIfc, type ContinueDeps, type Continued, type KeptDocument } from '@/services/agents/continueDocument';

export type { Continued, KeptDocument };

export interface Gave { ok: true; closed: number }

export interface KeeperDeps extends Omit<ContinueDeps, 'app' | 'attachment'> {
  attachments: Attachments;
  targets: CallerTargets;
}

async function withSourceCopy(doc: KeptDocument, save: RecoverySaveInput, id: string, attachments: Attachments): Promise<KeptDocument> {
  const bytes = save.ifcSourceCopies?.get(id)?.bytes;
  const sha256 = doc.recovery?.ifcSource?.sha256;
  if (!bytes || !sha256) return doc;
  if (Math.ceil(bytes.length / 3) * 4 + JSON.stringify(doc).length <= INLINE_SOURCE_LIMIT) return { ...doc, ifcSourceCopy: base64(bytes) };
  const name = `${sha256}.ifc`;
  try {
    if (!await attachments.has(name)) await attachments.write(name, bytes);
  } catch (error) {
    console.error(`planner-cli: the file that ${doc.title} was read from could not be kept: ${error instanceof Error ? error.message : String(error)}`);
    return { ...doc, behind: true };
  }
  return { ...doc, ifcSourceAttachment: name, attachments: [name] };
}

export function createKeeper(app: AppStoreContext, { attachments, targets, ...deps }: KeeperDeps) {
  const state = () => app.store.getState();
  const tracker = new RecoveryDeltaTracker();
  const lastKept = new Map<string, { kept: KeptDocument; savedAs: string }>();
  const savedAs = (payload: DocumentPayload) => JSON.stringify([payload.filePath, payload.knownTargetFingerprint]);
  let listed: string[] = [];

  async function entry(
    id: string, payload: DocumentPayload, title: string, save: RecoverySaveInput | null, history: readonly SessionHistoryEvent[],
  ): Promise<KeptDocument | null> {
    const path = payload.filePath;
    const part = payload.ifcxReferences?.planning;
    const where = { path, title, ...(part === undefined ? {} : { part }) };
    if (!payload.isDirty && path !== null) {
      lastKept.delete(id);
      const undo = writeHistory(history, id, fitsSaved(payload));
      return { ...where, unsaved: false, ...(undo ? { undo } : {}) };
    }
    const recovery = save?.upserts.find((record): record is RecoveryDocContent => record.id === id && typeof record.ifc === 'string');
    if (!save || !recovery) {
      const last = lastKept.get(id);
      const before = last?.savedAs === savedAs(payload) ? last.kept : undefined;
      console.error(`planner-cli: ${title} could not be written down${before ? '; its last kept version stays' : ''}.`);
      return before ? { ...before, title, behind: true } : null;
    }
    const archive = recovery.xerArchive ? save.archives?.get(recovery.xerArchive) : undefined;
    const known = ownIfc(recovery) ? payload.knownTargetFingerprint : null;
    const undo = writeHistory(history, id, await fitsRecord(recovery));
    const kept: KeptDocument = {
      ...await withSourceCopy({
        ...where, unsaved: true, recovery,
        ...(known ? { knownTargetFingerprint: known } : {}),
        ...(archive ? { xerArchive: base64(archive()) } : {}),
      }, save, id, attachments),
      ...(undo ? { undo } : {}),
    };
    lastKept.set(id, { kept, savedAs: savedAs(payload) });
    return kept;
  }

  async function kept(): Promise<(KeptDocument | null)[]> {
    await untilAllSourcesSettled(state);
    const { state: now, docs } = state().settledOpenDocuments();
    const written = docs.map(({ id, payload }) => recoverySourceDocument(id, payload))
      .filter((document) => !document.source.ifcxReferences || document.ifcx?.references);
    const save = await tracker.prepareAsync(now.activeDocumentId, written,
      async (source, identities) => writeRecoverySnapshot(recoverySnapshotInput(source, identities)), () => true);
    const payloads = new Map(now.getOpenDocumentPayloads().map(({ id, payload }) => [id, payload]));
    const infos = now.getOpenDocuments();
    const all: (KeptDocument | null)[] = [];
    listed = [];
    for (const info of [...infos.filter((doc) => !doc.isActive), ...infos.filter((doc) => doc.isActive)]) {
      const payload = payloads.get(info.id);
      if (!payload) continue;
      const empty = isActivePristine(payload);
      const callers = targets.callersIn(info.id, payload.project.id);
      if (empty && !info.isActive && callers.length === 0) continue;
      const title = mcpDocumentTitle(info);
      const document = empty ? { path: null, title, unsaved: false } : await entry(info.id, payload, title, save, now.historyEvents);
      all.push(document && callers.length > 0 ? { ...document, callers } : document);
      listed.push(info.id);
    }
    return all;
  }

  function gave(taken: unknown): Gave {
    const ids = Array.isArray(taken) ? listed.filter((_, at) => taken[at] === true) : [];
    listed = [];
    let closed = 0;
    for (const id of ids) {
      lastKept.delete(id);
      targets.leave(id);
      if (state().closeDocument(id)) closed++;
    }
    return { ok: true, closed };
  }

  async function resume(doc: unknown, caller: string | null): Promise<Continued> {
    const continued = await continueDocument(doc, { app, ...deps, attachment: (name) => attachments.read(name) });
    if (continued.ok) targets.resume(caller, (doc as KeptDocument).callers, continued.documentId);
    if (continued.ok && continued.documentId !== null && typeof doc === 'object' && doc !== null && 'recovery' in doc) {
      const { behind: _behind, callers: _callers, ...usable } = doc as KeptDocument;
      const now = state().getOpenDocumentPayloads().find(({ id }) => id === continued.documentId)?.payload;
      if (now) lastKept.set(continued.documentId, { kept: usable, savedAs: savedAs(now) });
    }
    return continued;
  }

  return { kept, gave, continue: resume };
}
