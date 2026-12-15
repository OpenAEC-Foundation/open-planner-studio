import { enableMapSet } from 'immer';
import { bindScratchDocumentContextLoader } from '@/state/runtime/scratchDocument';
import {
  handleIfcMirrorRequest, handleIfcSaveRequest, WorkerMirrors, type IfcSaveResponse, type IfcSaveWorkerRequest,
} from './ifcSaveProtocol';

enableMapSet();
bindScratchDocumentContextLoader(() => import('@/state/appStoreFactory'));

const post = (response: IfcSaveResponse, transfer: ArrayBuffer[] = []) => self.postMessage(response, { transfer });
const mirrors = new WorkerMirrors();
let marks: [string, number][] = [];
(globalThis as { __opsMark?: (label: string) => void }).__opsMark = label => { marks.push([label, performance.timeOrigin + performance.now()]); };

async function answer(request: IfcSaveWorkerRequest): Promise<void> {
  if (!('id' in request)) {
    handleIfcMirrorRequest(request, mirrors);
    return;
  }
  const recv = performance.timeOrigin + performance.now();
  marks = [...marks.map(([label, at]): [string, number] => [`early:${label}:${Math.round(recv - at)}`, recv]), ['recv', recv]];
  const { response, transfer } = await handleIfcSaveRequest(request, mirrors);
  marks.push(['post', performance.timeOrigin + performance.now()]);
  try {
    post({ ...response, marks } as IfcSaveResponse, transfer);
    marks = [];
  } catch (error) {
    if (!('error' in response)) throw error;
    post({ id: request.id, error: { ...response.error, data: {} } });
  }
}

self.onmessage = ({ data }: MessageEvent<IfcSaveWorkerRequest>) => { void answer(data); };

post({ started: true });
