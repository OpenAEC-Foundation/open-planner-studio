import { describeIfcEdits, type IfcEdit } from '@/services/ifc/foreign/mergeEditIntent';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import type { IfcSaveWorker } from '@/services/ifc/saveWorker/ifcSaveWorker';
import type { VerifiedOpenMergeIndex } from '@/services/ifc/foreign/ifcBytesRoute';
import { MERGE_PREPARATION_VERSION, type MergeIntentResult } from '@/services/ifc/saveWorker/ifcSaveProtocol';
import { ifcForeignContentEnabled } from '@/utils/featureFlags';
import { sameValue } from '@/utils/sameValue';
import type { AppState, AppStore } from './appStoreFactory';
import { documentContentOf } from './documentSaveState';
import type { IFCWriteInput } from './ifcSaveInput';

type Source = IfcSource & { readonly opened: NonNullable<IfcSource['opened']> };
interface SourceVersion {
  readonly source: Source;
  readonly content: number;
}

function sourceVersion(state: AppState, id: string): SourceVersion | undefined {
  if (!ifcForeignContentEnabled(state.ui.featureFlags)) return undefined;
  const document = documentContentOf(state, id);
  if (!document) return undefined;
  const payload = state.activeDocumentId === id ? state : state.documents.find(entry => entry.id === id)?.payload;
  const source = payload?.ifcSource;
  if (payload?.fileFormat !== 'ifc' || !source?.foreign || !source.opened || payload.foreignSourceMark?.sourceMissing) return undefined;
  if (payload.project.ifcSchema !== source.opened.project.ifcSchema
    || !sameValue(payload.project.schedulingProfile, source.opened.project.schedulingProfile)) return undefined;
  return { source: source as Source, content: document.content };
}

const sameSource = (a: SourceVersion, b: SourceVersion | undefined) => a.source === b?.source && a.content === b.content;
let nextContext = 0;

export function observeMergeIntent(
  store: Pick<AppStore, 'getState' | 'subscribe'>, worker: Pick<IfcSaveWorker, 'compareMergeIntent' | 'forget'>,
  indexFor?: (source: IfcSource) => VerifiedOpenMergeIndex | undefined,
) {
  const context = ++nextContext;
  const captured = new Map<string, SourceVersion & { readonly key: string }>();
  let generation = 0;
  let disposed = false;
  const unsubscribe = store.subscribe((state, previous) => {
    if (state.documents === previous.documents && state.activeDocumentId === previous.activeDocumentId
      && state.ifcSource === previous.ifcSource && state.foreignSourceMark === previous.foreignSourceMark
      && state.fileFormat === previous.fileFormat && state.ui.featureFlags === previous.ui.featureFlags
      && state.project.ifcSchema === previous.project.ifcSchema
      && state.project.schedulingProfile === previous.project.schedulingProfile) return;
    for (const [id, source] of captured) {
      if (sameSource(source, sourceVersion(state, id))) continue;
      captured.delete(id);
      worker.forget(id);
    }
  });
  return {
    async compare(snapshot: AppState, input: IFCWriteInput): Promise<{
      readonly source: string;
      readonly expected: readonly IfcEdit[];
      readonly mirrored: readonly IfcEdit[];
      readonly proof?: MergeIntentResult['proof'];
    } | null> {
      if (disposed || input.writeMode !== 'merge') return null;
      const id = snapshot.activeDocumentId;
      const version = sourceVersion(snapshot, id);
      if (!version || !sameSource(version, sourceVersion(store.getState(), id))) return null;
      const { source } = version;
      if (input.project.ifcSchema !== source.opened.project.ifcSchema
        || !sameValue(input.project.schedulingProfile, source.opened.project.schedulingProfile)) return null;
      let entry = captured.get(id);
      if (!entry || !sameSource(entry, version)) {
        entry = { ...version, key: JSON.stringify([MERGE_PREPARATION_VERSION, context, id, version.content, ++generation, source.sha256, source.schemaName,
          source.opened.project.ifcSchema, source.opened.project.schedulingProfile]) };
        captured.set(id, entry);
      }
      const expected = describeIfcEdits(source.opened, input);
      const result = await worker.compareMergeIntent?.(id, entry.key, source.opened, input, indexFor && (() => {
        const verified = indexFor(source);
        return verified ? { source, verified } : undefined;
      }));
      return result && captured.get(id) === entry
        ? { source: entry.key, expected, mirrored: result.edits, ...(result.proof ? { proof: result.proof } : {}) } : null;
    },
    dispose() {
      disposed = true;
      unsubscribe();
      for (const id of captured.keys()) worker.forget(id);
      captured.clear();
    },
  };
}
