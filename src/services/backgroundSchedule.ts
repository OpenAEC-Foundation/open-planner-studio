import type { ScheduleCalculation, ScheduleRequest } from '@/engine/scheduler/scheduleCalculation';

function restoreDictionaries({ result, resourceLoad }: ScheduleCalculation): void {
  for (const record of [result.sequenceFreeFloat, result.floatPathByTask, result.dateDriverByTaskId,
    result.remainingStartByTaskId, ...Object.values(resourceLoad ?? {})]) {
    if (record) Object.setPrototypeOf(record, null);
  }
}

export async function calculateInBackground(request: ScheduleRequest, signal: AbortSignal): Promise<ScheduleCalculation> {
  signal.throwIfAborted();
  const worker = new Worker(new URL('../engine/scheduler/scheduleWorker.ts', import.meta.url), { type: 'module' });
  let abort: () => void;
  let startup: ReturnType<typeof setTimeout>;
  const computation = new Promise<ScheduleCalculation>((resolve, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    startup = setTimeout(() => reject(new Error('Schedule worker failed to start')), 15_000);
    worker.onerror = event => {
      event.preventDefault();
      reject(new Error(event.message));
    };
    worker.onmessageerror = () => reject(new Error('Cannot read the schedule result'));
    worker.onmessage = ({ data }: MessageEvent<ScheduleCalculation | 'ready'>) => {
      if (data === 'ready') clearTimeout(startup);
      else resolve(data);
    };
    worker.postMessage(request);
  });
  try {
    const calculation = await computation;
    restoreDictionaries(calculation);
    return calculation;
  } finally {
    clearTimeout(startup!);
    signal.removeEventListener('abort', abort!);
    worker.terminate();
  }
}
