import { enableMapSet } from 'immer';
import { bindScratchDocumentContextLoader } from '@/state/runtime/scratchDocument';
import {
  handleIfcMirrorRequest, handleIfcSaveRequest, WorkerMirrors, type IfcSaveResponse, type IfcSaveWorkerRequest,
} from './ifcSaveProtocol';

enableMapSet();
bindScratchDocumentContextLoader(() => import('@/state/appStoreFactory'));

const post = (response: IfcSaveResponse, transfer: ArrayBuffer[] = []) => self.postMessage(response, { transfer });
const mirrors = new WorkerMirrors();

async function answer(request: IfcSaveWorkerRequest): Promise<void> {
  if (!('id' in request)) {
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

self.onmessage = ({ data }: MessageEvent<IfcSaveWorkerRequest>) => { void answer(data); };

post({ started: true });

void import('@/services/ifc/ifcx');
