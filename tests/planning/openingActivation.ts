import type { IfcSaveWorker } from '@/services/ifc/saveWorker/ifcSaveWorker';
import type { AppStore } from '@/state/appStoreFactory';

export async function followActivation(store: AppStore, worker: IfcSaveWorker) {
  const { giveSaveWorkerDocumentBases } = await import('@/state/saveWorkerBase');
  const bind = worker.bindOpeningSource!;
  let latest: Promise<boolean> = Promise.resolve(false);
  worker.bindOpeningSource = (document, source) => (latest = bind(document, source));
  const stop = giveSaveWorkerDocumentBases(store, worker, () => {});
  return { proof: () => latest, stop };
}
