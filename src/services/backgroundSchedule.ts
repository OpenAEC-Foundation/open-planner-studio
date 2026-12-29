import { freeze } from 'immer';
import type { ScheduleCalculation, ScheduleRequest } from '@/engine/scheduler/scheduleCalculation';
import type { ScheduleInput, ScheduleOutput } from '@/engine/scheduler/scheduleWorker';
import type { ResourceLoadResult } from '@/engine/scheduler/ResourceLoad';
import { mergeResourceLoad } from '@/engine/scheduler/resourceLoadChanges';
import { recordById } from '@/utils/collections';
import { yieldTurn } from './asyncUtil';

type ProgressResult = Extract<ScheduleOutput, { kind: 'progress' }>;
type Result = ScheduleCalculation | ProgressResult;

const BATCH_SIZE = 768;

async function sendSchedule(request: ScheduleRequest, send: (message: ScheduleInput) => void): Promise<void> {
  const { input, resources, assignments, shift } = request;
  const basis = shift?.basis;
  const length = Math.max(input.tasks.length, input.sequences.length, assignments.length, resources.length,
    basis?.tasks.length ?? 0, basis?.assignments.length ?? 0, basis?.resources.length ?? 0);
  const rows = <T>(list: T[], from: number) => list.slice(from, from + BATCH_SIZE);
  send({ kind: 'start', changesOnly: !!request.currentLoad, request: {
    input: { ...input, tasks: rows(input.tasks, 0), sequences: rows(input.sequences, 0) },
    resources: rows(resources, 0), assignments: rows(assignments, 0),
    shift: basis && shift ? { ...shift, basis: {
      ...basis, tasks: rows(basis.tasks, 0), resources: rows(basis.resources, 0), assignments: rows(basis.assignments, 0),
    } } : shift,
  } });
  for (let i = BATCH_SIZE; i < length; i += BATCH_SIZE) {
    await yieldTurn();
    send({
      kind: 'append', sequences: rows(input.sequences, i),
      current: { tasks: rows(input.tasks, i), assignments: rows(assignments, i), resources: rows(resources, i) },
      previous: basis ? { tasks: rows(basis.tasks, i), assignments: rows(basis.assignments, i), resources: rows(basis.resources, i) } : undefined,
    });
  }
  send({ kind: 'solve' });
}

async function run(
  worker: Worker, request: ScheduleRequest, signal: AbortSignal, started: boolean, progressTaskId?: string,
): Promise<Result> {
  const tasks: ScheduleCalculation['result']['tasks'] = new Map();
  const changes: ScheduleCalculation['changes'] = [];
  const indexes: Record<string, Record<string, unknown>> = recordById();
  const shifts: NonNullable<ScheduleCalculation['report']>['tasks'] = [];
  const load: ResourceLoadResult = {
    load: recordById(), capacity: recordById(), hours: recordById(),
    overallocatedDays: recordById(), overallocatedReasons: recordById(),
  };
  let abort: () => void;
  let startup: ReturnType<typeof setTimeout> | undefined;
  let response: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const computation = new Promise<Result>((resolve, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (!started) startup = setTimeout(() => reject(new Error('Schedule worker failed to start')), 15_000);
    const expectResponse = (ms: number) => {
      clearTimeout(response);
      response = setTimeout(() => reject(new DOMException('The schedule worker stopped responding.', 'TimeoutError')), ms);
    };
    worker.onerror = event => {
      event.preventDefault();
      reject(new Error(event.message));
    };
    worker.onmessageerror = () => reject(new Error('Cannot read the schedule result'));
    worker.onmessage = (event: MessageEvent<ScheduleOutput>) => {
      if (signal.aborted || closed) return;
      try {
        const data = event.data;
        if (data === 'ready') {
          clearTimeout(startup);
          return;
        }
        if (data.kind === 'progress') {
          resolve(data);
          return;
        }
        if (data.kind !== 'complete') expectResponse(30_000);
        if (data.kind === 'tasks') {
          for (const [id, dates] of data.entries) tasks.set(id, freeze(dates));
        } else if (data.kind === 'changes') {
          for (const row of data.rows) changes.push(freeze(row, true));
        } else if (data.kind === 'index') {
          const index = indexes[data.field] ??= recordById();
          for (const [id, value] of data.entries) index[id] = freeze(value, true);
        } else if (data.kind === 'shifts') {
          for (const row of data.rows) shifts.push(freeze(row, true));
        } else if (data.kind === 'load') {
          Object.assign(load[data.field], freeze(data.rows, true));
        } else {
          const { result, report, changedResources } = data;
          for (const record of [result.sequenceFreeFloat, result.floatPathByTask, result.dateDriverByTaskId,
            result.remainingStartByTaskId]) {
            if (record) Object.setPrototypeOf(record, null);
          }
          for (const index of Object.values(indexes)) freeze(index);
          if (report && shifts.length) report.tasks = freeze(shifts);
          const resourceLoad = result.error ? null : changedResources && request.currentLoad
            ? mergeResourceLoad(request.currentLoad, load, changedResources) : load;
          resolve({ result: { ...result, ...indexes, tasks: freeze(tasks) }, resourceLoad, changes, report });
        }
      } catch (error) {
        reject(error);
      }
    };
    void sendSchedule(request, message => {
      signal.throwIfAborted();
      if (closed) throw new Error('Schedule request is closed');
      worker.postMessage(message.kind === 'solve' && progressTaskId !== undefined
        ? { kind: 'progress', taskId: progressTaskId } satisfies ScheduleInput : message);
      if (message.kind === 'solve') {
        const { tasks, sequences } = request.input;
        expectResponse(60_000 + tasks.length + sequences.length + request.assignments.length);
      }
    }).catch(reject);
  });
  try {
    const calculation = await computation;
    await yieldTurn();
    signal.throwIfAborted();
    return calculation;
  } finally {
    closed = true;
    clearTimeout(startup);
    clearTimeout(response);
    signal.removeEventListener('abort', abort!);
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
  }
}

export function createBackgroundSchedule() {
  let idle: Worker | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  async function compute(request: ScheduleRequest, signal: AbortSignal, taskId?: string): Promise<Result> {
    signal.throwIfAborted();
    const started = !!idle;
    const worker = idle ?? new Worker(new URL('../engine/scheduler/scheduleWorker.ts', import.meta.url), { type: 'module' });
    idle = undefined;
    clearTimeout(expiry);
    try {
      const result = await run(worker, request, signal, started, taskId);
      if (idle) worker.terminate();
      else {
        idle = worker;
        expiry = setTimeout(() => {
          worker.terminate();
          idle = undefined;
        }, 30_000);
      }
      return result;
    } catch (error) {
      worker.terminate();
      throw error;
    }
  }

  return Object.assign(async (request: ScheduleRequest, signal: AbortSignal): Promise<ScheduleCalculation> => {
    const response = await compute(request, signal);
    if (!('result' in response)) throw new Error('Missing schedule');
    return response;
  }, {
    async progress(input: ScheduleRequest['input'], taskId: string, signal: AbortSignal) {
      const response = await compute({ input, resources: [], assignments: [] }, signal, taskId);
      if (!('dates' in response)) throw new Error('Missing progress preview');
      return response.dates;
    },
  });
}
