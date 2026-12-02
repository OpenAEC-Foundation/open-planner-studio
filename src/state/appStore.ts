import { bindDefaultGridTransactionStore } from './gridTransaction';
import { mountedPendingTextEdits } from './pendingTextEdits';
import { createAppStoreContext } from './appStoreFactory';
import { createIfcSaveWorker, whenIdle } from '@/services/ifc/saveWorker/ifcSaveWorker';
import { prepareFileDigest } from '@/services/fileDigest/fileDigest';
import { ifcForeignContentEnabled } from '@/utils/featureFlags';
import { isTauri } from '@/utils/platform';
import { giveSaveWorkerDocumentBases } from './saveWorkerBase';

export {
  createAppStoreContext, createAppStore,
  type AppState, type AppStore, type AppStoreContext, type ExportFormat,
} from './appStoreFactory';

const ifcSaveWorker = createIfcSaveWorker();

export const appStoreContext = createAppStoreContext({
  pendingTextEdits: mountedPendingTextEdits, ifcSaveCompute: ifcSaveWorker.compute, ifcxClassify: ifcSaveWorker.classifyIfcx,
});
export const useAppStore = appStoreContext.store;
bindDefaultGridTransactionStore(useAppStore.getState, useAppStore.setState);
giveSaveWorkerDocumentBases(useAppStore, ifcSaveWorker);
whenIdle(() => {
  if (!isTauri() && ifcForeignContentEnabled(useAppStore.getState().ui.featureFlags)) prepareFileDigest();
});
