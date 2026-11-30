import type { IfcSaveWorker } from '@/services/ifc/saveWorker/ifcSaveWorker';
import { hasForeignContent } from '@/services/ifc/foreign/ifcSource';
import type { AppState, AppStore } from './appStoreFactory';
import { documentContentOf } from './documentSaveState';
import { buildWriteIFCInput } from './ifcSaveInput';

const SAVE_WORKER_BASE_IDLE_TIMEOUT_MS = 1_000;

type Idle = (run: () => void) => void;

const whenIdle: Idle = run => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: SAVE_WORKER_BASE_IDLE_TIMEOUT_MS });
  else setTimeout(run, 0);
};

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
    if (!unbased(state)) return;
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
    for (const id of based.keys()) {
      if (state.documents.some(entry => entry.id === id)) continue;
      based.delete(id);
      worker.forget(id);
    }
    if (unbased(state)) schedule();
  });
  schedule();
  return unsubscribe;
}
