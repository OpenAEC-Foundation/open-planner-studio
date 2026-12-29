import { bindDefaultGridTransactionStore } from './gridTransaction';
import { mountedPendingTextEdits } from './pendingTextEdits';
import { createAppStoreContext } from './appStoreFactory';
import { createBackgroundSchedule } from '@/services/backgroundSchedule';
import { previewProgressDates } from './progressPlannedDates';
import { createIfcSaveWorker } from '@/services/ifc/saveWorker/ifcSaveWorker';
import type { IfcOutputCompute } from './prepareIfcOutput';
import { giveSaveWorkerDocumentBases } from './saveWorkerBase';

export {
  createAppStoreContext, createAppStore,
  type AppState, type AppStore, type AppStoreContext, type ExportFormat,
} from './appStoreFactory';

const ifcSaveWorker = createIfcSaveWorker();
const mergeSaveWorker = createIfcSaveWorker({ reuseMergeSource: true });
const compute: IfcOutputCompute = (job, stop, document) =>
  (job.kind === 'merge' && job.checkRename ? mergeSaveWorker : ifcSaveWorker).compute(job, stop, document);
compute.finishRename = mergeSaveWorker.compute.finishRename;
compute.waitForOpening = mergeSaveWorker.compute.waitForOpening;
compute.stopWaitingForOpening = mergeSaveWorker.compute.stopWaitingForOpening;

function finishMountedTextEdits(): boolean {
  const waitingForStart = () => useAppStore.getState().ui.pendingActualStartQuestion !== null;
  return !waitingForStart() && mountedPendingTextEdits.finish() && !waitingForStart();
}

const scheduleCompute = typeof Worker === 'undefined' ? undefined : createBackgroundSchedule();

export function prepareProgressEdit(taskId: string, delay = 0): (() => void) | undefined {
  if (!scheduleCompute) return;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    void previewProgressDates(useAppStore.getState(), taskId, scheduleCompute.progress, controller.signal)
      .catch(() => undefined);
  }, delay);
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}

export const appStoreContext = createAppStoreContext({
  scheduleCompute,
  pendingTextEdits: { ...mountedPendingTextEdits, finish: finishMountedTextEdits },
  ifcSaveCompute: compute, ifcxClassify: ifcSaveWorker.classifyIfcx,
  scanIfcForSave: mergeSaveWorker.scanIfcForSave,
});
export const useAppStore = appStoreContext.store;
bindDefaultGridTransactionStore(useAppStore.getState, useAppStore.setState);
giveSaveWorkerDocumentBases(useAppStore, {
  get generation() { return ifcSaveWorker.generation; },
  seed: ifcSaveWorker.seed,
  warmIfcx: ifcSaveWorker.warmIfcx,
  forget: document => { ifcSaveWorker.forget(document); mergeSaveWorker.forget(document); },
  forgetRename: mergeSaveWorker.forgetRename,
  bindOpeningSource: mergeSaveWorker.bindOpeningSource,
  onMergeRetired: ifcSaveWorker.onMergeRetired,
});
