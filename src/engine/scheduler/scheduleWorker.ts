import { calculateSchedule, type ScheduleCalculation, type ScheduleRequest } from './scheduleCalculation';
import type { CPMResult, CPMTaskResult } from './cpmResultTypes';
import type { ResourceLoadResult } from './ResourceLoad';
import type { ShiftBasis } from './shiftExplanation';

type Rows = Pick<ShiftBasis, 'tasks' | 'assignments' | 'resources'>;

export type ScheduleInput =
  | { kind: 'start'; request: ScheduleRequest }
  | { kind: 'append'; current: Rows; sequences: ScheduleRequest['input']['sequences']; previous?: Rows }
  | { kind: 'solve' };

export type ScheduleOutput =
  | 'ready'
  | { kind: 'tasks'; entries: [string, CPMTaskResult][] }
  | { kind: 'changes'; rows: ScheduleCalculation['changes'] }
  | { kind: 'load'; field: keyof ResourceLoadResult; rows: object }
  | { kind: 'complete'; result: Omit<CPMResult, 'tasks'>; report: ScheduleCalculation['report'] };

interface ScheduleWorker {
  onmessage: (event: MessageEvent<ScheduleInput>) => void;
  postMessage(message: ScheduleOutput): void;
}

const worker = self as unknown as ScheduleWorker;
let request: ScheduleRequest | undefined;

function sendLoad(load: ResourceLoadResult) {
  for (const field of Object.keys(load) as (keyof ResourceLoadResult)[]) {
    let rows: Record<string, unknown> = Object.create(null);
    let size = 0;
    for (const [id, value] of Object.entries(load[field])) {
      rows[id] = value;
      size += typeof value === 'number' ? 1 : Object.keys(value).length + 1;
      if (size >= 8192) {
        worker.postMessage({ kind: 'load', field, rows });
        rows = Object.create(null);
        size = 0;
      }
    }
    if (size) worker.postMessage({ kind: 'load', field, rows });
  }
}

function reply(calculation: ScheduleCalculation) {
  const { changes, report, resourceLoad } = calculation;
  const { tasks, ...result } = calculation.result;
  const entries = Array.from(tasks);
  for (let i = 0; i < entries.length; i += 1024) {
    worker.postMessage({ kind: 'tasks', entries: entries.slice(i, i + 1024) });
  }
  for (let i = 0; i < changes.length; i += 1024) {
    worker.postMessage({ kind: 'changes', rows: changes.slice(i, i + 1024) });
  }
  if (resourceLoad) sendLoad(resourceLoad);
  worker.postMessage({ kind: 'complete', result, report });
}

worker.onmessage = ({ data }) => {
  if (data.kind === 'start') {
    request = data.request;
    return;
  }
  if (!request) throw new Error('Missing schedule request');
  if (data.kind === 'append') {
    request.input.tasks.push(...data.current.tasks);
    request.input.sequences.push(...data.sequences);
    request.assignments.push(...data.current.assignments);
    request.resources.push(...data.current.resources);
    if (data.previous && request.shift?.basis) {
      request.shift.basis.tasks.push(...data.previous.tasks);
      request.shift.basis.assignments.push(...data.previous.assignments);
      request.shift.basis.resources.push(...data.previous.resources);
    }
    return;
  }
  const input = request;
  request = undefined;
  reply(calculateSchedule(input));
};
worker.postMessage('ready');
