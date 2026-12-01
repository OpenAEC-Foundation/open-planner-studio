import { bindDefaultGridTransactionStore } from './gridTransaction';
import { mountedPendingTextEdits } from './pendingTextEdits';
import { createAppStoreContext } from './appStoreFactory';
import { createIfcSaveWorker } from '@/services/ifc/saveWorker/ifcSaveWorker';
import { giveSaveWorkerDocumentBases } from './saveWorkerBase';

export {
  createAppStoreContext, createAppStore,
  type AppState, type AppStore, type AppStoreContext, type ExportFormat,
} from './appStoreFactory';

const ifcSaveWorker = createIfcSaveWorker({ reuseMergeSource: true });

export const appStoreContext = createAppStoreContext({
  pendingTextEdits: mountedPendingTextEdits, ifcSaveCompute: ifcSaveWorker.compute, ifcxClassify: ifcSaveWorker.classifyIfcx,
  scanIfcForSave: ifcSaveWorker.scanIfcForSave,
});
export const useAppStore = appStoreContext.store;
bindDefaultGridTransactionStore(useAppStore.getState, useAppStore.setState);
giveSaveWorkerDocumentBases(useAppStore, ifcSaveWorker);
