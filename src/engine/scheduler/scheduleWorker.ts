import { calculateSchedule, type ScheduleCalculation, type ScheduleRequest } from './scheduleCalculation';

interface ScheduleWorker {
  onmessage: (event: MessageEvent<ScheduleRequest>) => void;
  postMessage(message: ScheduleCalculation | 'ready'): void;
}

const worker = self as unknown as ScheduleWorker;
worker.onmessage = event => worker.postMessage(calculateSchedule(event.data));
worker.postMessage('ready');
