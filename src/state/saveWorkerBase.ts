import { whenIdle, type Idle, type IfcSaveWorker } from '@/services/ifc/saveWorker/ifcSaveWorker';
import { hasForeignContent, type IfcSource } from '@/services/ifc/foreign/ifcSource';
import { cacheIfcModelBlob } from '@/services/ifc/foreign/ifcAppendBytes';
import { ifcForeignContentEnabled } from '@/utils/featureFlags';
import type { AppState, AppStore } from './appStoreFactory';
import { documentContentOf } from './documentSaveState';
import { buildWriteIFCInput } from './ifcSaveInput';

const activeContent = (state: AppState) => documentContentOf(state, state.activeDocumentId)?.content;

export function giveSaveWorkerDocumentBases(
  store: Pick<AppStore, 'getState' | 'subscribe'>,
  worker: Pick<IfcSaveWorker, 'seed' | 'forget' | 'generation' | 'prepareRename' | 'hasRenameSource' | 'mergeQueueIdle' | 'hasOpeningScan' | 'onMergeRetired'>,
  idle: Idle = whenIdle,
): () => void {
  const based = new Map<string, { readonly content: number; readonly generation: number; readonly source?: IfcSource }>();
  let scheduled = false;
  let disposed = false;
  const mergeSource = (state: AppState): IfcSource | undefined => {
    const source = state.ifcSource;
    if (!source?.foreign || !source.opened || !worker.prepareRename || state.fileFormat !== 'ifc'
      || state.foreignSourceMark?.sourceMissing || !ifcForeignContentEnabled(state.ui.featureFlags)) return undefined;
    return source;
  };
  const unbased = (state: AppState) => {
    const content = activeContent(state);
    const base = based.get(state.activeDocumentId);
    return content !== undefined && (base?.content !== content || base.generation !== worker.generation || base.source !== mergeSource(state));
  };
  const giveBase = () => {
    scheduled = false;
    const state = store.getState();
    if (disposed || !unbased(state)) return;
    const document = state.activeDocumentId;
    const source = mergeSource(state);
    if (!hasForeignContent(state.ifcSource)) worker.seed(document, buildWriteIFCInput(state, 'merge'));
    const entry = { content: activeContent(state)!, generation: worker.generation, source };
    based.set(document, entry);
    if (!source || source.detached || !worker.prepareRename || worker.hasRenameSource?.(document, source)) return;
    const prepare = () => {
      if (disposed || based.get(document) !== entry) return;
      const current = store.getState();
      if (current.activeDocumentId !== document || activeContent(current) !== entry.content || mergeSource(current) !== source) {
        based.delete(document);
        return;
      }
      const busy = worker.mergeQueueIdle?.();
      if (busy) {
        void busy.then(() => {
          if (disposed || based.get(document) !== entry) return;
          based.delete(document);
          if (unbased(store.getState())) schedule();
        });
        return;
      }
      void worker.prepareRename?.(document, source).then(() => {
        if (based.get(document) === entry) based.set(document, { ...entry, generation: worker.generation });
      });
      if (current.fileHandle && source.buildingModel && source.opened?.tasks.length === 0 && !source.classes.includes(1)) {
        cacheIfcModelBlob(source.bytes);
      }
    };
    if (worker.hasOpeningScan?.(source.bytes)) prepare();
    else if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => idle(prepare));
    else idle(prepare);
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    idle(giveBase);
  };
  const unsubscribe = store.subscribe((state, previous) => {
    const documentsChanged = state.documents !== previous.documents;
    const activeChanged = state.activeDocumentId !== previous.activeDocumentId;
    if (!documentsChanged && !activeChanged && state.ui.featureFlags === previous.ui.featureFlags) {
      if (!state.ifcSource?.foreign && !previous.ifcSource?.foreign) return;
      if (state.ifcSource === previous.ifcSource && state.fileFormat === previous.fileFormat
        && state.foreignSourceMark === previous.foreignSourceMark && state.ui.featureFlags === previous.ui.featureFlags) return;
    }
    if (worker.prepareRename && ifcForeignContentEnabled(previous.ui.featureFlags) && !ifcForeignContentEnabled(state.ui.featureFlags)) {
      for (const { id, payload } of state.getOpenDocumentPayloads()) {
        if (!payload.ifcSource?.foreign && !based.get(id)?.source) continue;
        based.delete(id);
        worker.forget(id);
      }
    }
    const oldMerge = mergeSource(previous);
    const newMerge = mergeSource(state);
    if (!documentsChanged && !activeChanged && oldMerge === newMerge) return;
    if (oldMerge && oldMerge !== newMerge && !activeChanged && based.has(state.activeDocumentId)
      && !(newMerge && worker.hasRenameSource?.(state.activeDocumentId, newMerge))) {
      based.delete(state.activeDocumentId);
      worker.forget(state.activeDocumentId);
    }
    if (documentsChanged) {
      const contents = new Map(state.documents.map(entry => [entry.id, entry.content ?? 0]));
      for (const entry of previous.documents) {
        if (contents.get(entry.id) === (entry.content ?? 0)) continue;
        based.delete(entry.id);
        worker.forget(entry.id);
      }
    }
    if (unbased(state)) schedule();
  });
  const unlisten = worker.onMergeRetired(retryPreparation => {
    const state = store.getState();
    if (retryPreparation) {
      for (const [id, entry] of based) if (entry.source) based.delete(id);
    }
    if (!unbased(state)) return;
    if (!mergeSource(state)) giveBase();
    else if (retryPreparation) schedule();
  });
  schedule();
  return () => {
    disposed = true;
    unsubscribe();
    unlisten();
    for (const [id, entry] of based) if (entry.source) worker.forget(id);
  };
}
