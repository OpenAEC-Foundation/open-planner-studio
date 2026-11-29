import { bindDefaultGridTransactionStore } from './gridTransaction';
import { mountedPendingTextEdits } from './pendingTextEdits';
import { createAppStoreContext } from './appStoreFactory';
import { createIfcSaveWorker } from '@/services/ifc/saveWorker/ifcSaveWorker';
import { cachedIfcSaveCompute, installSaveOutputPrecompute } from './saveOutputCache';

export {
  createAppStoreContext, createAppStore,
  type AppState, type AppStore, type AppStoreContext, type ExportFormat,
} from './appStoreFactory';

const ifcSaveWorker = createIfcSaveWorker();
const ifcSaveCompute = typeof Worker === 'undefined' ? ifcSaveWorker.compute : cachedIfcSaveCompute(ifcSaveWorker.compute);

export const appStoreContext = createAppStoreContext({
  pendingTextEdits: mountedPendingTextEdits, ifcSaveCompute, ifcxClassify: ifcSaveWorker.classifyIfcx,
});
export const useAppStore = appStoreContext.store;
bindDefaultGridTransactionStore(useAppStore.getState, useAppStore.setState);
installSaveOutputPrecompute(useAppStore, ifcSaveCompute, () => ifcSaveWorker.usesWorker());
