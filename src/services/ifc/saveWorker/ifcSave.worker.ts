import '@/state/appStoreFactory';
import {
  handleIfcMirrorRequest, handleIfcSaveRequest, WorkerMirrors, type IfcSaveResponse, type IfcSaveWorkerRequest,
} from './ifcSaveProtocol';

const post = (response: IfcSaveResponse, transfer: ArrayBuffer[] = []) => self.postMessage(response, { transfer });
const mirrors = new WorkerMirrors();

async function answer(request: IfcSaveWorkerRequest): Promise<void> {
  if ('seed' in request || 'forget' in request) {
    handleIfcMirrorRequest(request, mirrors);
    return;
  }
  const { response, transfer, digest } = await handleIfcSaveRequest(request, mirrors);
  try {
    post(response, transfer);
  } catch (error) {
    if (!('error' in response)) throw error;
    post({ id: request.id, error: { ...response.error, data: {} } });
  }
  if (digest) post(await digest());
}

self.onmessage = ({ data }: MessageEvent<IfcSaveWorkerRequest>) => { void answer(data); };

post({ started: true });
