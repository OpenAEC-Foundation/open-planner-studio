import { whenIdle, type Idle, type IfcSaveWorker } from '@/services/ifc/saveWorker/ifcSaveWorker';
import { hasForeignContent } from '@/services/ifc/foreign/ifcSource';
import type { AppState, AppStore } from './appStoreFactory';
import { documentContentOf } from './documentSaveState';
import { buildWriteIFCInput } from './ifcSaveInput';
import { sourceScanPending } from './documentSource';

const activeContent = (state: AppState) => documentContentOf(state, state.activeDocumentId)?.content;

export function giveSaveWorkerDocumentBases(
  store: Pick<AppStore, 'getState' | 'subscribe'>, worker: Pick<IfcSaveWorker, 'seed' | 'forget'>, idle: Idle = whenIdle,
): () => void {
  const based = new Map<string, number>();
  let scheduled = false;
  const unbased = (state: AppState) => {
    const content = activeContent(state);
    return content !== undefined && based.get(state.activeDocumentId) !== content;
  };
  const giveBase = () => {
    scheduled = false;
    const state = store.getState();
    if (!unbased(state) || sourceScanPending(state)) return;
    based.set(state.activeDocumentId, activeContent(state)!);
    if (!hasForeignContent(state.ifcSource)) worker.seed(state.activeDocumentId, buildWriteIFCInput(state, 'merge'));
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    idle(giveBase);
  };
  const unsubscribe = store.subscribe((state, previous) => {
    if (state.documents === previous.documents && state.activeDocumentId === previous.activeDocumentId) return;
    if (state.documents !== previous.documents) {
      const contents = new Map(state.documents.map(entry => [entry.id, entry.content ?? 0]));
      for (const entry of previous.documents) {
        if (contents.get(entry.id) === (entry.content ?? 0)) continue;
        based.delete(entry.id);
        worker.forget(entry.id);
      }
    }
    if (unbased(state)) schedule();
  });
  schedule();
  return unsubscribe;
}
