import { bindDefaultGridTransactionStore } from './gridTransaction';
import { mountedPendingTextEdits } from './pendingTextEdits';
import { createAppStoreContext } from './appStoreFactory';
import { createIfcSaveWorker } from '@/services/ifc/saveWorker/ifcSaveWorker';
import { createSaveOutputCache, installSaveOutputPrecompute } from './saveOutputCache';

export {
  createAppStoreContext, createAppStore,
  type AppState, type AppStore, type AppStoreContext, type ExportFormat,
} from './appStoreFactory';

const ifcSaveWorker = createIfcSaveWorker();
const inBrowser = typeof Worker !== 'undefined' && typeof requestIdleCallback === 'function';
const saveOutputCache = inBrowser ? createSaveOutputCache(ifcSaveWorker.compute) : null;
const ifcSaveCompute = saveOutputCache ? saveOutputCache.compute : ifcSaveWorker.compute;

export const appStoreContext = createAppStoreContext({
  pendingTextEdits: mountedPendingTextEdits, ifcSaveCompute, ifcxClassify: ifcSaveWorker.classifyIfcx,
});
export const useAppStore = appStoreContext.store;
bindDefaultGridTransactionStore(useAppStore.getState, useAppStore.setState);
if (saveOutputCache) installSaveOutputPrecompute(useAppStore, saveOutputCache.backgroundCompute, () => ifcSaveWorker.usesWorker());
