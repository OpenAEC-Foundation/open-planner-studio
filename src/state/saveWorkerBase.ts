import { whenIdle, type Idle, type IfcSaveWorker } from '@/services/ifc/saveWorker/ifcSaveWorker';
import { ifcForeignContentEnabled } from '@/utils/featureFlags';
import { hasForeignContent } from '@/services/ifc/foreign/ifcSource';
import type { AppState, AppStore } from './appStoreFactory';
import { documentContentOf } from './documentSaveState';
import { buildWriteIFCInput } from './ifcSaveInput';
import { sourceScanPending } from './documentSource';
import { isActivePristine } from './activePlaceholder';

const activeContent = (state: AppState) => documentContentOf(state, state.activeDocumentId)?.content;

export function giveSaveWorkerDocumentBases(
  store: Pick<AppStore, 'getState' | 'subscribe'>, worker: Pick<IfcSaveWorker, 'seed' | 'warmIfcx' | 'forget' | 'generation' | 'onMergeRetired' | 'forgetRename' | 'bindOpeningSource'>, idle: Idle = whenIdle,
): () => void {
  const based = new Map<string, { readonly content: number; readonly generation: number }>();
  let scheduled = false;
  let scanned: string | null = null;
  let pristine: string | null = null;
  const unbased = (state: AppState) => {
    const content = activeContent(state);
    const base = based.get(state.activeDocumentId);
    return content !== undefined && (base?.content !== content || base.generation !== worker.generation);
  };
  const seedActive = () => {
    const state = store.getState();
    if (!unbased(state)) return;
    if (isActivePristine(state)) {
      pristine = state.activeDocumentId;
      return;
    }
    if (sourceScanPending(state)) {
      scanned = state.activeDocumentId;
      return;
    }
    if (!hasForeignContent(state.ifcSource)) worker.seed(state.activeDocumentId, buildWriteIFCInput(state, 'merge'));
    if (state.fileFormat === 'ifcx') worker.warmIfcx(state.activeDocumentId);
    based.set(state.activeDocumentId, { content: activeContent(state)!, generation: worker.generation });
  };
  const giveBase = () => {
    scheduled = false;
    seedActive();
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    idle(giveBase);
  };
  const unsubscribe = store.subscribe((state, previous) => {
    if (worker.forgetRename) {
      const { featureFlags } = state.ui;
      const oldFlags = previous.ui.featureFlags;
      if (featureFlags !== oldFlags && ifcForeignContentEnabled(oldFlags) && !ifcForeignContentEnabled(featureFlags)) {
        for (const { id, payload } of state.getOpenDocumentPayloads()) {
          if (payload.ifcSource?.foreign) worker.forgetRename(id);
        }
      } else if (previous.ifcSource?.foreign && state.ifcSource !== previous.ifcSource
        && state.activeDocumentId === previous.activeDocumentId && ifcForeignContentEnabled(featureFlags)) {
        worker.forgetRename(state.activeDocumentId, state.ifcSource ?? undefined);
      }
    }
    if (scanned !== null && !sourceScanPending(state, scanned)) {
      scanned = null;
      queueMicrotask(seedActive);
    }
    if (state.documents !== previous.documents) {
      const contents = new Map(state.documents.map(entry => [entry.id, entry.content ?? 0]));
      for (const entry of previous.documents) {
        if (contents.get(entry.id) === (entry.content ?? 0)) continue;
        based.delete(entry.id);
        worker.forget(entry.id);
      }
    }
    if (worker.bindOpeningSource && state.ifcSource?.foreign && state.ifcSource.opened && state.ifcSource !== previous.ifcSource
      && ifcForeignContentEnabled(state.ui.featureFlags)) {
      void worker.bindOpeningSource(state.activeDocumentId, state.ifcSource);
    }
    if (pristine !== null && (pristine !== state.activeDocumentId || !isActivePristine(state))) {
      pristine = null;
      if (unbased(state)) schedule();
    }
    if (state.documents === previous.documents && state.activeDocumentId === previous.activeDocumentId) return;
    if (unbased(state)) schedule();
  });
  const unlisten = worker.onMergeRetired(() => { if (unbased(store.getState())) schedule(); });
  schedule();
  return () => {
    unsubscribe();
    unlisten();
  };
}
