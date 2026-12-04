import { enableMapSet } from 'immer';
import { bindScratchDocumentContextLoader } from '@/state/runtime/scratchDocument';
import {
  handleIfcMirrorRequest, handleIfcSaveRequest, WorkerMirrors, type IfcSaveResponse, type IfcProductionWorkerRequest,
} from './ifcSaveProtocol';

enableMapSet();
bindScratchDocumentContextLoader(() => import('@/state/appStoreFactory'));

const post = (response: IfcSaveResponse, transfer: ArrayBuffer[] = []) => self.postMessage(response, { transfer });
const mirrors = new WorkerMirrors();

async function answer(request: IfcProductionWorkerRequest): Promise<void> {
  if ('seed' in request || 'forget' in request) {
    handleIfcMirrorRequest(request, mirrors);
    return;
  }
  const { response, transfer } = await handleIfcSaveRequest(request, mirrors);
  try {
    post(response, transfer);
  } catch (error) {
    if (!('error' in response)) throw error;
    post({ id: request.id, error: { ...response.error, data: {} } });
  }
}

self.onmessage = ({ data }: MessageEvent<IfcProductionWorkerRequest>) => { void answer(data); };

post({ started: true });
