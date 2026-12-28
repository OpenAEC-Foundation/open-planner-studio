import type { AppStoreContext } from '@/state/appStoreFactory';
import type { RecoveryDocInput } from '@/state/documentContract';
import { untilAllSourcesSettled } from '@/state/documentSource';
import { recoverySourceDocument } from '@/state/recoverySourceDocument';
import { readRecoveryDocument, recoveryDocumentWithSource } from '@/state/readRecoveryDocument';
import { RecoveryDeltaTracker } from '@/services/recovery/recoveryDelta';
import { recoverySnapshotInput, writeRecoverySnapshot } from '@/services/recovery/recoverySnapshotInput';
import type { RecoveryDocContent } from '@/services/recovery/recoveryStore';
import { readBytesFromRef } from '@/services/fileAccess';
import { mcpDocumentTitle } from '@/commands/runtime';

export interface KeptDocument {
  path: string | null;
  title: string;
  unsaved: boolean;
  recovery?: RecoveryDocContent;
  xerArchive?: string;
}

export type Continued = { ok: true; documentId: string; title: string } | { ok: false; error: string };

const SOMETHING_ELSE_OPEN = 'Another document with work in it is open here, so a kept document does not come back in this session.';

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

export function createKeeper(app: AppStoreContext, open: (path: string) => Promise<Continued>) {
  const state = () => app.store.getState();
  const tracker = new RecoveryDeltaTracker();
  const restored: RecoveryDocInput[] = [];

  async function kept(): Promise<KeptDocument[]> {
    await untilAllSourcesSettled(state);
    const { state: now, docs } = state().settledOpenDocuments();
    const written = docs.map(({ id, payload }) => recoverySourceDocument(id, payload))
      .filter((document) => !document.source.ifcxReferences || document.ifcx?.references);
    const save = await tracker.prepareAsync(now.activeDocumentId, written,
      async (source, identities) => writeRecoverySnapshot(recoverySnapshotInput(source, identities)), () => true);
    const payloads = new Map(docs.map(({ id, payload }) => [id, payload]));
    const infos = now.getOpenDocuments();
    const front = infos.filter((info) => info.isActive);
    const all: KeptDocument[] = [];
    for (const info of [...infos.filter((doc) => !doc.isActive), ...front]) {
      const path = payloads.get(info.id)?.filePath ?? null;
      if (path === null && !info.isDirty) continue;
      const recovery = info.isDirty ? save?.upserts.find((record) => record.id === info.id) : undefined;
      if (info.isDirty && !recovery) continue;
      const archive = recovery?.xerArchive ? save?.archives?.get(recovery.xerArchive) : undefined;
      all.push({
        path, title: mcpDocumentTitle(info), unsaved: info.isDirty,
        ...(recovery ? { recovery } : {}), ...(archive ? { xerArchive: base64(archive()) } : {}),
      });
    }
    return all;
  }

  async function sourceOf(record: RecoveryDocContent, input: RecoveryDocInput): Promise<RecoveryDocInput> {
    const path = record.foreignSource?.filePath;
    if (!record.ifcSource || input.ifcSource || !path) return input;
    const bytes = await readBytesFromRef({ kind: 'path', path }).catch(() => null);
    return bytes ? recoveryDocumentWithSource(bytes, input, record.ifcSource).catch(() => input) : input;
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
    const input = await sourceOf(recovery, await readRecoveryDocument({ ...recovery, mtime: null }, archives));
    const { skippedIds } = state().restoreDocuments([...restored, input], input.id);
    if (skippedIds.includes(input.id)) return { ok: false, error: `${doc.title} could not be calculated again, so it does not come back here.` };
    restored.push(input);
    return { ok: true, documentId: input.id, title: doc.title };
  }

  return { kept, continue: resume };
}
