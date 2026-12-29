import { IfcCalendarTimePrecisionError, IfcMissingReferenceError } from '@/services/ifc/ifcErrors';
import { isTauri } from '@/utils/platform';
import { createSerialQueue, yieldTurn } from '@/services/asyncUtil';
import { ValueCursor, weighValue } from '@/services/ifc/saveWorker/writerInputMirror';
import type { IFCSaveSource } from '@/state/ifcSaveInput';
import { recoverySnapshotInput, writeRecoverySnapshot, type RecoverySnapshot } from './recoverySnapshotInput';
import type { RecoveryWorkerMessage, RecoveryWorkerRequest, RecoveryWorkerResponse } from './recoverySnapshot.worker';

export type RecoveryWorker = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror' | 'addEventListener' | 'removeEventListener'>;

class RecoverySerializationError extends Error {}

const sliceBudget = { nodes: 16_000, bytes: 524_288 };

async function sendSnapshot(worker: RecoveryWorker, request: RecoveryWorkerRequest, active: () => boolean) {
  const { id, snapshot, web } = request;
  if (weighValue(snapshot, sliceBudget)) {
    worker.postMessage(request);
    return;
  }
  const cursor = new ValueCursor(snapshot);
  for (let index = 0; active(); index++) {
    const part = cursor.next(sliceBudget);
    worker.postMessage({ id, index, part, done: cursor.done, web } satisfies RecoveryWorkerMessage);
    if (cursor.done) return;
    await yieldTurn();
  }
}

export function createRecoverySnapshotSerializer(
  createWorker: () => RecoveryWorker | null = () => typeof Worker === 'undefined' ? null
    : new Worker(new URL('./recoverySnapshot.worker.ts', import.meta.url), { type: 'module' }),
) {
  let worker: RecoveryWorker | null = null;
  let unavailable = false;
  let disposed = false;
  let nextId = 0;
  const queue = createSerialQueue();
  let rejectActive: ((error: Error) => void) | null = null;

  const serialize = (source: IFCSaveSource, identities = false, stop?: AbortSignal): Promise<RecoverySnapshot> => {
    const snapshot = recoverySnapshotInput(source, identities);
    return queue.run(async () => {
      if (disposed) throw new Error('Crashherstel-serialisatie is gestopt.');
      stop?.throwIfAborted();
      if (!worker && !unavailable) {
        try { worker = createWorker(); } catch { unavailable = true; }
        if (!worker) unavailable = true;
      }
      if (!worker) return writeRecoverySnapshot(snapshot);
      const activeWorker = worker;
      const id = ++nextId;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const unreadable = () => rejectActive?.(new Error('Crashherstel-worker kon het antwoord niet lezen.'));
      const abort = stop && (() => rejectActive?.(stop.reason));
      try {
        return await new Promise<RecoverySnapshot>((resolve, reject) => {
          rejectActive = reject;
          if (abort) stop.addEventListener('abort', abort, { once: true });
          timeout = setTimeout(() => reject(new Error('Crashherstel-worker antwoordde niet binnen 60 seconden.')), 60_000);
          activeWorker.onmessage = ({ data }: MessageEvent<RecoveryWorkerResponse>) => {
            if ('unreadable' in data) return unreadable();
            if (data.id !== id) return;
            if ('error' in data) {
              if (data.missingReferenceKey !== undefined) reject(new IfcMissingReferenceError(data.missingReferenceKey));
              else if (data.calendarTimeMinutes !== undefined) reject(new IfcCalendarTimePrecisionError(data.calendarTimeMinutes));
              else reject(new RecoverySerializationError(data.error));
            } else resolve(data.identities ? { ifc: data.ifc, identities: data.identities } : { ifc: data.ifc });
          };
          activeWorker.onerror = (event) => { event.preventDefault(); reject(new Error(event.message)); };
          activeWorker.addEventListener('messageerror', unreadable);
          void sendSnapshot(activeWorker, { id, snapshot, web: !isTauri() }, () => rejectActive === reject).catch(reject);
        });
      } catch (error) {
        if (stop?.aborted) {
          activeWorker.terminate();
          worker = null;
          throw stop.reason;
        }
        if (error instanceof RecoverySerializationError || error instanceof IfcCalendarTimePrecisionError || error instanceof IfcMissingReferenceError) throw error;
        activeWorker.terminate();
        worker = null;
        unavailable = true;
        if (disposed) throw error;
        return writeRecoverySnapshot(snapshot);
      } finally {
        if (abort) stop.removeEventListener('abort', abort);
        clearTimeout(timeout);
        rejectActive = null;
        activeWorker.onmessage = null;
        activeWorker.onerror = null;
        activeWorker.removeEventListener('messageerror', unreadable);
      }
    });
  };

  return {
    serialize,
    dispose: () => {
      disposed = true;
      worker?.terminate();
      worker = null;
      rejectActive?.(new Error('Crashherstel-serialisatie is gestopt.'));
    },
  };
}
