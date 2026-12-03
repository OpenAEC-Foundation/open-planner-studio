import { bindDefaultGridTransactionStore } from './gridTransaction';
import { mountedPendingTextEdits } from './pendingTextEdits';
import { createAppStoreContext } from './appStoreFactory';
import { createIfcSaveWorker } from '@/services/ifc/saveWorker/ifcSaveWorker';
import { sha256OffMain } from '@/services/ifc/foreign/sha256OffMain';
import { giveSaveWorkerDocumentBases } from './saveWorkerBase';

export {
  createAppStoreContext, createAppStore,
  type AppState, type AppStore, type AppStoreContext, type ExportFormat,
} from './appStoreFactory';

const ifcSaveWorker = createIfcSaveWorker();

export const appStoreContext = createAppStoreContext({
  pendingTextEdits: mountedPendingTextEdits, ifcSaveCompute: ifcSaveWorker.compute, ifcxClassify: ifcSaveWorker.classifyIfcx,
  ifcSha256: sha256OffMain,
});
export const useAppStore = appStoreContext.store;
bindDefaultGridTransactionStore(useAppStore.getState, useAppStore.setState);
giveSaveWorkerDocumentBases(useAppStore, ifcSaveWorker);
