import { calculateSchedule, type ScheduleCalculation, type ScheduleRequest } from './scheduleCalculation';
import type { CPMResult, CPMTaskResult } from './cpmResultTypes';
import type { ResourceLoadResult } from './ResourceLoad';
import type { ShiftBasis } from './shiftExplanation';
import type { PlannedProgressDates } from '../taskMutationRules';
import { lookupProgressDates } from './solveProject';

type ResultIndex = 'dateDriverByTaskId' | 'remainingStartByTaskId' | 'sequenceFreeFloat' | 'floatPathByTask';

type Rows = Pick<ShiftBasis, 'tasks' | 'assignments' | 'resources'>;

export type ScheduleInput =
  | { kind: 'start'; request: ScheduleRequest; changesOnly: boolean }
  | { kind: 'append'; current: Rows; sequences: ScheduleRequest['input']['sequences']; previous?: Rows }
  | { kind: 'solve' }
  | { kind: 'progress'; taskId: string };

export type ScheduleOutput =
  | 'ready'
  | { kind: 'progress'; dates: PlannedProgressDates | undefined }
  | { kind: 'tasks'; entries: [string, CPMTaskResult][] }
  | { kind: 'changes'; rows: ScheduleCalculation['changes'] }
  | { kind: 'index'; field: ResultIndex; entries: [string, unknown][] }
  | { kind: 'shifts'; rows: NonNullable<ScheduleCalculation['report']>['tasks'] }
  | { kind: 'load'; field: keyof ResourceLoadResult; rows: object }
  | { kind: 'complete'; result: Omit<CPMResult, 'tasks'>; report: ScheduleCalculation['report']; changedResources?: Set<string> };

interface ScheduleWorker {
  onmessage: (event: MessageEvent<ScheduleInput>) => void;
  postMessage(message: ScheduleOutput): void;
}

const worker = self as unknown as ScheduleWorker;
let request: ScheduleRequest | undefined;
let changesOnly = false;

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

function reply(calculation: ReturnType<typeof calculateSchedule>) {
  const { changes, report, resourceLoad } = calculation;
  const { tasks, ...result } = calculation.result;
  const entries = Array.from(tasks);
  for (let i = 0; i < entries.length; i += 1024) {
    worker.postMessage({ kind: 'tasks', entries: entries.slice(i, i + 1024) });
  }
  for (let i = 0; i < changes.length; i += 1024) {
    worker.postMessage({ kind: 'changes', rows: changes.slice(i, i + 1024) });
  }
  for (const field of ['dateDriverByTaskId', 'remainingStartByTaskId', 'sequenceFreeFloat', 'floatPathByTask'] as const) {
    const values = result[field];
    if (!values) continue;
    const entries = Object.entries(values);
    if (entries.length < 1024) continue;
    for (let i = 0; i < entries.length; i += 1024) {
      worker.postMessage({ kind: 'index', field, entries: entries.slice(i, i + 1024) });
    }
    result[field] = {};
  }
  if (report && report.tasks.length >= 1024) {
    for (let i = 0; i < report.tasks.length; i += 1024) {
      worker.postMessage({ kind: 'shifts', rows: report.tasks.slice(i, i + 1024) });
    }
    report.tasks = [];
  }
  if (resourceLoad) sendLoad(resourceLoad);
  worker.postMessage({ kind: 'complete', result, report, changedResources: calculation.changedResources });
}

worker.onmessage = ({ data }) => {
  if (data.kind === 'start') {
    request = data.request;
    changesOnly = data.changesOnly;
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
  if (data.kind === 'progress') {
    const dates = lookupProgressDates(input.input)(data.taskId);
    worker.postMessage({ kind: 'progress', dates: dates && {
      earlyStart: dates.earlyStart, earlyFinish: dates.earlyFinish,
    } });
  } else reply(calculateSchedule(input, changesOnly));
};
worker.postMessage('ready');
