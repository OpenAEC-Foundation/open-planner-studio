import '@/state/appStoreFactory';
import { handleIfcSaveRequest, type IfcSaveResponse, type IfcSaveWorkerRequest, type WorkerMirror } from './ifcSaveProtocol';

const post = (response: IfcSaveResponse, transfer: ArrayBuffer[] = []) => self.postMessage(response, { transfer });
const mirror: WorkerMirror = { current: null };

async function answer(request: IfcSaveWorkerRequest): Promise<void> {
  const { response, transfer } = await handleIfcSaveRequest(request, mirror);
  try {
    post(response, transfer);
  } catch (error) {
    if (!('error' in response)) throw error;
    post({ id: request.id, error: { ...response.error, data: {} } });
  }
}

self.onmessage = ({ data }: MessageEvent<IfcSaveWorkerRequest>) => { void answer(data); };

post({ started: true });
