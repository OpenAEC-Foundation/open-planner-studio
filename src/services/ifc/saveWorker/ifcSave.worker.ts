import '@/state/appStoreFactory';
import {
  handleIfcMirrorRequest, handleIfcSaveRequest, type IfcSaveResponse, type IfcSaveWorkerRequest, type WorkerMirrors,
} from './ifcSaveProtocol';

const post = (response: IfcSaveResponse, transfer: ArrayBuffer[] = []) => self.postMessage(response, { transfer });
const mirrors: WorkerMirrors = new Map();

async function answer(request: IfcSaveWorkerRequest): Promise<void> {
  if ('seed' in request || 'forget' in request) {
    const response = handleIfcMirrorRequest(request, mirrors);
    if (response) post(response);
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
