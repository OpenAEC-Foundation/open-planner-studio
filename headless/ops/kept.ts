import type { AppStoreContext } from '@/state/appStoreFactory';
import type { DocumentPayload, RecoveryDocInput, TargetFingerprint } from '@/state/documentContract';
import { untilAllSourcesSettled } from '@/state/documentSource';
import { recoverySourceDocument } from '@/state/recoverySourceDocument';
import { readRecoveryDocument, recoveryDocumentWithSource } from '@/state/readRecoveryDocument';
import { RecoveryDeltaTracker } from '@/services/recovery/recoveryDelta';
import { recoverySnapshotInput, writeRecoverySnapshot } from '@/services/recovery/recoverySnapshotInput';
import type { RecoveryDocContent, RecoverySaveInput } from '@/services/recovery/recoveryStore';
import { mcpDocumentTitle } from '@/commands/runtime';

export interface KeptDocument {
  path: string | null;
  title: string;
  unsaved: boolean;
  recovery?: RecoveryDocContent;
  knownTargetFingerprint?: TargetFingerprint;
  xerArchive?: string;
  ifcSourceCopy?: string;
  behind?: true;
}

export type Continued = { ok: true; documentId: string; title: string } | { ok: false; error: string };

export type OpenPath = (path: string) => Promise<Continued>;

const SOMETHING_ELSE_OPEN = 'Another document with work in it is open here, so a kept document does not come back in this session.';

const HAND_OVER_TEXT_LIMIT = 128 << 20;

function base64(bytes: Uint8Array): string {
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

function ownIfc(recovery: RecoveryDocContent): boolean {
  return !recovery.ifcSource && !recovery.ifcx;
}

function withSourceCopy(doc: KeptDocument, save: RecoverySaveInput, id: string): KeptDocument {
  const copy = save.ifcSourceCopies?.get(id);
  if (!copy || Math.ceil(copy.bytes.length / 3) * 4 + JSON.stringify(doc).length > HAND_OVER_TEXT_LIMIT) return doc;
  return { ...doc, ifcSourceCopy: base64(copy.bytes) };
}

export function createKeeper(app: AppStoreContext, open: OpenPath) {
  const state = () => app.store.getState();
  const tracker = new RecoveryDeltaTracker();
  const restored: RecoveryDocInput[] = [];
  const lastKept = new Map<string, { kept: KeptDocument; savedAs: string }>();
  const savedAs = (payload: DocumentPayload) => JSON.stringify([payload.filePath, payload.knownTargetFingerprint]);

  function entry(id: string, payload: DocumentPayload, title: string, save: RecoverySaveInput | null): KeptDocument | null {
    const path = payload.filePath;
    if (!payload.isDirty) {
      lastKept.delete(id);
      return { path, title, unsaved: false };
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
    const kept = withSourceCopy({
      path, title, unsaved: true, recovery,
      ...(known ? { knownTargetFingerprint: known } : {}),
      ...(archive ? { xerArchive: base64(archive()) } : {}),
    }, save, id);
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
    for (const info of [...infos.filter((doc) => !doc.isActive), ...infos.filter((doc) => doc.isActive)]) {
      const payload = payloads.get(info.id);
      if (!payload || (payload.filePath === null && !payload.isDirty)) continue;
      all.push(entry(info.id, payload, mcpDocumentTitle(info), save));
    }
    return all;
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

  async function resume(doc: unknown): Promise<Continued> {
    if (!isKept(doc)) {
      const path = (doc as { path?: unknown } | null)?.path;
      return typeof path === 'string' ? open(path) : { ok: false, error: 'document.continue takes a kept document or a path.' };
    }
    const ours = new Set(restored.map((input) => input.id));
    const payloads = new Map(state().getOpenDocumentPayloads().map(({ id, payload }) => [id, payload]));
    if (state().getOpenDocuments().some((info) => !ours.has(info.id) && (info.isDirty || payloads.get(info.id)?.filePath))) {
      return { ok: false, error: SOMETHING_ELSE_OPEN };
    }
    const { recovery, xerArchive } = doc;
    const archives = new Map(recovery.xerArchive && xerArchive ? [[recovery.xerArchive, unbase64(xerArchive)]] : []);
    const read = await readRecoveryDocument({ ...recovery, mtime: null }, archives);
    const input = withTarget(doc, await withSource(doc, read));
    const { skippedIds } = state().restoreDocuments([...restored, input], input.id);
    if (skippedIds.includes(input.id)) return { ok: false, error: `${doc.title} could not be calculated again, so it does not come back here.` };
    restored.push(input);
    const { behind: _behind, ...usable } = doc;
    const now = state().getOpenDocumentPayloads().find(({ id }) => id === input.id)?.payload;
    if (now) lastKept.set(input.id, { kept: usable, savedAs: savedAs(now) });
    return { ok: true, documentId: input.id, title: doc.title };
  }

  return { kept, continue: resume };
}
