import { ValueBuilder, type SliceOps } from '@/services/ifc/saveWorker/writerInputMirror';
import { errorText } from '@/utils/errors';
import { IfcCalendarTimePrecisionError, IfcMissingReferenceError } from '@/services/ifc/ifcErrors';
import { writeRecoverySnapshot, type RecoverySnapshot, type RecoverySnapshotInput } from './recoverySnapshotInput';

export type RecoveryWorkerRequest = { id: number; snapshot: RecoverySnapshotInput; web?: boolean };
export type RecoveryWorkerMessage = RecoveryWorkerRequest
  | { id: number; index: number; part: SliceOps; done: boolean; web?: boolean };
export type RecoveryWorkerResponse =
  | { unreadable: true }
  | ({ id: number } & (RecoverySnapshot | { error: string; calendarTimeMinutes?: number; missingReferenceKey?: string }));

let incoming: { id: number; index: number; builder: ValueBuilder } | undefined;

function inputOf(data: RecoveryWorkerMessage): RecoverySnapshotInput | undefined {
  if ('snapshot' in data) return data.snapshot;
  if (data.index === 0) incoming = { id: data.id, index: 0, builder: new ValueBuilder() };
  if (!incoming || incoming.id !== data.id || incoming.index !== data.index) {
    throw new Error('De invoer voor crashherstel is onvolledig.');
  }
  incoming.builder.add(data.part);
  incoming.index++;
  if (data.done) return incoming.builder.result() as RecoverySnapshotInput;
}

function unreadable() {
  incoming = undefined;
  self.postMessage({ unreadable: true } satisfies RecoveryWorkerResponse);
}

self.addEventListener('messageerror', unreadable);
self.onmessage = ({ data }: MessageEvent<RecoveryWorkerMessage>) => {
  let snapshot: RecoverySnapshotInput | undefined;
  try { snapshot = inputOf(data); }
  catch { return unreadable(); }
  if (!snapshot) return;
  incoming = undefined;
  let response: RecoveryWorkerResponse;
  try {
    const result = writeRecoverySnapshot(snapshot);
    const ifc = data.web && !snapshot.identities && !snapshot.archive && result.ifc.length >= 4 * 1024 * 1024
      && !/[\uD800-\uDFFF]/u.test(result.ifc)
      ? { utf8: new TextEncoder().encode(result.ifc).buffer } : result.ifc;
    response = { id: data.id, ...result, ifc };
  } catch (error) {
    response = { id: data.id, error: errorText(error),
      ...(error instanceof IfcCalendarTimePrecisionError ? { calendarTimeMinutes: error.minutes } : {}),
      ...(error instanceof IfcMissingReferenceError ? { missingReferenceKey: error.referenceKey } : {}),
    };
  }
  const transfer = 'ifc' in response && typeof response.ifc !== 'string' ? [response.ifc.utf8] : [];
  self.postMessage(response, { transfer });
};
