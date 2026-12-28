import type { AppStoreContext } from '@/state/appStoreFactory';
import type { DocumentPayload } from '@/state/documentContract';
import { untilAllSourcesSettled } from '@/state/documentSource';
import { recoverySourceDocument } from '@/state/recoverySourceDocument';
import { RecoveryDeltaTracker } from '@/services/recovery/recoveryDelta';
import { recoverySnapshotInput, writeRecoverySnapshot } from '@/services/recovery/recoverySnapshotInput';
import type { RecoverySaveInput } from '@/services/recovery/recoveryStore';
import { fitsRecord, writeHistory } from '@/state/historyRecord';
import type { SessionHistoryEvent } from '@/state/sessionHistory';
import { mcpDocumentTitle } from '@/commands/runtime';
import { isActivePristine } from '@/state/activePlaceholder';
import { base64, continueDocument, HAND_OVER_TEXT_LIMIT, ownIfc, type ContinueDeps, type Continued, type KeptDocument } from '@/services/agents/continueDocument';

export type { Continued, KeptDocument };

export interface Gave { ok: true; closed: number }

function withSourceCopy(doc: KeptDocument, save: RecoverySaveInput, id: string): KeptDocument {
  const copy = save.ifcSourceCopies?.get(id);
  if (!copy || Math.ceil(copy.bytes.length / 3) * 4 + JSON.stringify(doc).length > HAND_OVER_TEXT_LIMIT) return doc;
  return { ...doc, ifcSourceCopy: base64(copy.bytes) };
}

export function createKeeper(app: AppStoreContext, deps: Omit<ContinueDeps, 'app'>) {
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
      const undo = writeHistory(history, id, payload.knownTargetFingerprint?.sha256 ?? null);
      return { ...where, unsaved: false, ...(undo ? { undo } : {}) };
    }
    const recovery = save?.upserts.find((record) => record.id === id);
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
      ...withSourceCopy({
        ...where, unsaved: true, recovery,
        ...(known ? { knownTargetFingerprint: known } : {}),
        ...(archive ? { xerArchive: base64(archive()) } : {}),
      }, save, id),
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
      if (empty && !info.isActive) continue;
      const title = mcpDocumentTitle(info);
      all.push(empty ? { path: null, title, unsaved: false } : await entry(info.id, payload, title, save, now.historyEvents));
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
      if (state().closeDocument(id)) closed++;
    }
    return { ok: true, closed };
  }

  async function resume(doc: unknown): Promise<Continued> {
    const continued = await continueDocument(doc, { app, ...deps });
    if (continued.ok && typeof doc === 'object' && doc !== null && 'recovery' in doc) {
      const { behind: _behind, ...usable } = doc as KeptDocument;
      const now = state().getOpenDocumentPayloads().find(({ id }) => id === continued.documentId)?.payload;
      if (now) lastKept.set(continued.documentId, { kept: usable, savedAs: savedAs(now) });
    }
    return continued;
  }

  return { kept, gave, continue: resume };
}
