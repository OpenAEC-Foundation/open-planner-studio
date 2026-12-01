import { errorText } from '@/utils/errors';
import { createSerialQueue } from '@/services/asyncUtil';
import { computeIfcOutputHere, type IfcOutputCompute, type IfcSaveJob } from '@/state/prepareIfcOutput';
import type { IFCWriteInput } from '@/state/ifcSaveInput';
import type { IfcxClassification } from '@/services/ifc/ifcx';
import {
  classificationFits, errorFromWire, outputFromResult, resultFits, wireErrorFits, type IfcSaveRequestBody,
  type IfcSaveResponse, type IfcSaveResult, type IfcSaveWireJob, type IfcSaveWorkerRequest,
} from './ifcSaveProtocol';
import { IfcSaveWorkerError } from './ifcSaveWorkerError';
import {
  encodeInputDelta, NODE_BYTES, textBytes, ValueCursor, weighValue, type InputDelta, type SliceBudget,
} from './writerInputMirror';

export type IfcSaveWorkerPort = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror' | 'onmessageerror'>;

export const IFC_SAVE_START_TIMEOUT_MS = 10_000;
const IFCX_CLASSIFY_TIMEOUT_MS = 60_000;
const MIRROR_MISSING = Symbol('mirrorMissing');

export function ifcSaveTimeoutMs(job: IfcSaveJob): number {
  const mib = job.kind === 'merge' ? Math.ceil(job.source.bytes.byteLength / 2 ** 20) : 0;
  return 60_000 + mib * 1_000;
}

class IfcSaveWorkerNotStarted extends Error {}

export const IFC_INPUT_SLICE: SliceBudget = { nodes: 20_000, bytes: 1_048_576 };
const MESSAGE_NODES = 64;
const IDLE_TIMEOUT_MS = 1_000;

export type Idle = (run: () => void) => void;

export const whenIdle: Idle = run => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
  else setTimeout(run, 0);
};

export type YieldTurn = () => Promise<void>;

export const yieldTurn: YieldTurn = () => {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (scheduler && typeof scheduler.yield === 'function') return scheduler.yield();
  return new Promise(resolve => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
};

export interface IfcSaveWorkerOptions {
  createWorker?: () => IfcSaveWorkerPort | null;
  startTimeoutMs?: number;
  timeoutMs?: (job: IfcSaveJob) => number;
  idle?: Idle;
  yieldTurn?: YieldTurn;
  slice?: SliceBudget;
}

export interface IfcSaveWorker {
  readonly compute: IfcOutputCompute;
  readonly classifyIfcx: (bytes: Uint8Array) => Promise<IfcxClassification>;
  seed(document: string, input: IFCWriteInput): void;
  forget(document: string): void;
  readonly generation: number;
  dispose(): void;
}

export function defaultCreateIfcSaveWorker(): IfcSaveWorkerPort | null {
  if (typeof Worker === 'undefined') return null;
  return new Worker(new URL('./ifcSave.worker.ts', import.meta.url), { type: 'module' });
}

interface PendingRequest {
  readonly started: () => void;
  readonly reply: (data: IfcSaveResponse) => void;
  readonly failed: (event: ErrorEvent) => void;
  readonly unreadable: () => void;
}

interface SentInput {
  readonly version: number;
  readonly input: object;
}

interface Stream {
  readonly cursor: ValueCursor;
  readonly base: number | null;
  readonly version: number;
  readonly input: object;
  index: number;
}

export function createIfcSaveWorker(opts: IfcSaveWorkerOptions = {}): IfcSaveWorker {
  const createWorker = opts.createWorker ?? defaultCreateIfcSaveWorker;
  const startTimeoutMs = opts.startTimeoutMs ?? IFC_SAVE_START_TIMEOUT_MS;
  const timeoutMs = opts.timeoutMs ?? ifcSaveTimeoutMs;
  const idle = opts.idle ?? whenIdle;
  const nextTurn = opts.yieldTurn ?? yieldTurn;
  const slice = opts.slice ?? IFC_INPUT_SLICE;
  const messageBudget = (document: string): SliceBudget => ({
    nodes: slice.nodes - MESSAGE_NODES, bytes: slice.bytes - MESSAGE_NODES * NODE_BYTES - textBytes(document),
  });
  let worker: IfcSaveWorkerPort | null = null;
  let started = false;
  let startedOnce = false;
  let unavailable = false;
  let disposed = false;
  let nextId = 0;
  let mirrorVersion = 0;
  let onceId = 0;
  let generation = 0;
  const sent = new Map<string, SentInput>();
  const streams = new Map<string, Stream>();
  const forgets = new Map<string, number>();
  const startedPorts = new WeakSet<IfcSaveWorkerPort>();
  let pending: PendingRequest | null = null;
  const queue = createSerialQueue();
  let abortActive: ((error: Error) => void) | null = null;

  const stopWorker = () => {
    worker?.terminate();
    worker = null;
    started = false;
    generation++;
    sent.clear();
    streams.clear();
  };
  const attach = (port: IfcSaveWorkerPort) => {
    port.onmessage = ({ data }: MessageEvent<IfcSaveResponse>) => {
      if (worker !== port) return;
      if ('started' in data) {
        if (started) return;
        started = true;
        startedPorts.add(port);
        startedOnce = true;
        pending?.started();
      } else pending?.reply(data);
    };
    port.onerror = (event) => {
      event.preventDefault();
      if (worker !== port) return;
      if (pending) pending.failed(event);
      else stopWorker();
    };
    port.onmessageerror = () => { if (worker === port) pending?.unreadable(); };
  };
  const create = (): IfcSaveWorkerPort | null => {
    try { worker = createWorker(); } catch { worker = null; }
    started = false;
    generation++;
    sent.clear();
    streams.clear();
    if (worker) attach(worker);
    return worker;
  };
  const wireJob = (job: IfcSaveJob, delta: InputDelta | null, document: string | undefined): IfcSaveWireJob => {
    if (job.kind === 'merge') return job;
    const { input: _input, ...rest } = job;
    return { ...rest, delta: delta!, ...(document === undefined ? {} : { document }) };
  };
  const ensureWorker = (workerOnly: boolean): IfcSaveWorkerPort | null => {
    if (!worker && (!unavailable || workerOnly) && !create() && !workerOnly) unavailable = true;
    return worker;
  };
  const disposedError = () => new IfcSaveWorkerError('disposed', 'De opslagworker is gestopt.');
  const notStartedError = (message: string) => new IfcSaveWorkerError('not-started', message);

  const startStream = (document: string, delta: InputDelta, input: object): Stream => {
    const stream: Stream = { cursor: new ValueCursor(delta.change), base: delta.base, version: delta.version, input, index: 0 };
    streams.set(document, stream);
    return stream;
  };

  const postPart = (port: IfcSaveWorkerPort, document: string, stream: Stream) => {
    const ops = stream.cursor.next(messageBudget(document));
    const done = stream.cursor.done;
    port.postMessage({
      seed: document, part: { base: stream.base, version: stream.version, index: stream.index++, ops, done },
    } satisfies IfcSaveWorkerRequest);
    if (!done) return;
    streams.delete(document);
    sent.set(document, { version: stream.version, input: stream.input });
  };

  const transfer = async (port: IfcSaveWorkerPort, document: string, input: object, stop?: AbortSignal): Promise<InputDelta> => {
    for (;;) {
      let stream = streams.get(document);
      if (!stream) {
        const from = sent.get(document) ?? null;
        const delta = encodeInputDelta(from, input, ++mirrorVersion);
        if (delta.change === null || weighValue(delta.change, messageBudget(document))) {
          sent.set(document, { version: delta.version, input });
          return delta;
        }
        stream = startStream(document, delta, input);
      }
      try {
        postPart(port, document, stream);
      } catch (error) {
        streams.delete(document);
        throw new IfcSaveWorkerError('transport', `De invoer kon niet naar de worker: ${errorText(error)}`);
      }
      await nextTurn();
      if (disposed) throw disposedError();
      if (stop?.aborted) throw stop.reason;
      if (worker !== port) {
        throw startedPorts.has(port) ? new IfcSaveWorkerError('crashed', 'De opslagworker stopte tijdens het doorgeven van de invoer.')
          : new IfcSaveWorkerNotStarted('De opslagworker startte niet.');
      }
    }
  };

  const ask = <T,>(
    port: IfcSaveWorkerPort, body: IfcSaveRequestBody, fits: (data: IfcSaveResponse) => T | undefined, limitMs: number, stop?: AbortSignal,
  ): Promise<T> => {
    const id = ++nextId;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onStop: (() => void) | undefined;
    return new Promise<T>((resolve, reject) => {
      onStop = () => {
        if (worker === port) stopWorker();
        reject(stop!.reason);
      };
      stop?.addEventListener('abort', onStop, { once: true });
      const arm = () => {
        clearTimeout(timer);
        timer = started
          ? setTimeout(() => reject(new IfcSaveWorkerError('timeout', `De opslagworker antwoordde niet binnen ${limitMs} ms.`)), limitMs)
          : setTimeout(() => reject(new IfcSaveWorkerNotStarted('De opslagworker startte niet op tijd.')), startTimeoutMs);
      };
      abortActive = reject;
      pending = {
        started: arm,
        reply: (data) => {
          if (!('id' in data) || data.id !== id) return;
          const value = 'error' in data ? undefined : fits(data);
          if ('error' in data && wireErrorFits(data.error)) reject(errorFromWire(data.error));
          else if (value !== undefined) resolve(value);
          else reject(new IfcSaveWorkerError('transport', 'De opslagworker gaf een antwoord dat niet bij het verzoek past.'));
        },
        failed: (event) => reject(started ? new IfcSaveWorkerError('crashed', event.message || 'De opslagworker stierf tijdens het rekenen.')
          : new IfcSaveWorkerNotStarted(event.message || 'De opslagworker startte niet.')),
        unreadable: () => reject(new IfcSaveWorkerError('transport', 'De opslagworker gaf een onleesbaar antwoord.')),
      };
      arm();
      try {
        port.postMessage({ id, ...body } satisfies IfcSaveWorkerRequest);
      } catch (error) {
        reject(new IfcSaveWorkerError('transport', `Het opslagverzoek kon niet naar de worker: ${errorText(error)}`));
      }
    }).finally(() => {
      clearTimeout(timer);
      if (onStop) stop?.removeEventListener('abort', onStop);
      abortActive = null;
      pending = null;
    });
  };

  const compute: IfcOutputCompute = (job, stop, document) => {
    return queue.run(async () => {
      if (disposed) throw disposedError();
      if (stop?.aborted) throw stop.reason;
      const workerOnly = (job.kind === 'merge' && startedOnce) || (job.kind === 'writer' && job.format === 'ifcx');
      const port = ensureWorker(workerOnly);
      if (!port) {
        if (workerOnly) throw notStartedError('De opslagworker kon niet worden aangemaakt.');
        return computeIfcOutputHere(job);
      }
      const once = job.kind === 'writer' && document === undefined;
      const scope = job.kind !== 'writer' ? undefined : once ? `\u0000eenmalig-${++onceId}` : document;
      const forgetsAtStart = scope === undefined ? undefined : forgets.get(scope);
      try {
        const fits = (data: IfcSaveResponse): IfcSaveResult | typeof MIRROR_MISSING | undefined =>
          'mirrorMissing' in data && job.kind === 'writer' ? MIRROR_MISSING
            : 'result' in data && resultFits(job, data.result) ? data.result : undefined;
        const send = async () => {
          if (job.kind !== 'writer' || scope === undefined) return ask(port, { job: wireJob(job, null, undefined) }, fits, timeoutMs(job), stop);
          const delta = await transfer(port, scope, job.input, stop);
          return ask(port, { job: wireJob(job, delta, scope) }, fits, timeoutMs(job), stop);
        };
        let answer = await send();
        if (answer === MIRROR_MISSING && scope !== undefined) {
          sent.delete(scope);
          streams.delete(scope);
          answer = await send();
        }
        if (answer === MIRROR_MISSING) throw new IfcSaveWorkerError('transport', 'De opslagworker kende de volledige invoer niet.');
        return outputFromResult(job, answer);
      } catch (error) {
        if (stop?.aborted) throw error;
        if (error instanceof IfcSaveWorkerNotStarted) {
          if (worker === port) stopWorker();
          if (disposed) throw disposedError();
          if (workerOnly) throw notStartedError(error.message);
          unavailable = true;
          return computeIfcOutputHere(job);
        }
        if (error instanceof IfcSaveWorkerError && worker === port) stopWorker();
        throw error;
      } finally {
        if (job.kind === 'merge' && worker === port) stopWorker();
        if (scope !== undefined && (once || forgets.get(scope) !== forgetsAtStart)) {
          sent.delete(scope);
          streams.delete(scope);
          try { if (worker === port) port.postMessage({ forget: scope } satisfies IfcSaveWorkerRequest); } catch { stopWorker(); }
        }
      }
    });
  };

  const classifyIfcx = (bytes: Uint8Array): Promise<IfcxClassification> => {
    return queue.run(async () => {
      if (disposed) throw disposedError();
      const port = worker ?? create();
      if (!port) throw notStartedError('De opslagworker kon niet worden aangemaakt.');
      const fits = (data: IfcSaveResponse) => 'classification' in data && classificationFits(data.classification) ? data.classification : undefined;
      try {
        return await ask(port, { classify: bytes }, fits, IFCX_CLASSIFY_TIMEOUT_MS);
      } catch (error) {
        if (worker === port && (error instanceof IfcSaveWorkerNotStarted || error instanceof IfcSaveWorkerError)) stopWorker();
        if (disposed) throw disposedError();
        throw error instanceof IfcSaveWorkerNotStarted ? notStartedError(error.message) : error;
      }
    });
  };

  const seed = (document: string, input: IFCWriteInput) => {
    if (disposed || sent.has(document) || streams.has(document)) return;
    const port = ensureWorker(false);
    if (!port) return;
    const stream = startStream(document, encodeInputDelta(null, input, ++mirrorVersion), input);
    const step = () => {
      if (disposed || worker !== port || streams.get(document) !== stream) return;
      try {
        postPart(port, document, stream);
      } catch {
        streams.delete(document);
        return;
      }
      if (streams.get(document) === stream) idle(step);
    };
    step();
  };

  const forget = (document: string) => {
    sent.delete(document);
    streams.delete(document);
    forgets.set(document, (forgets.get(document) ?? 0) + 1);
    try { worker?.postMessage({ forget: document } satisfies IfcSaveWorkerRequest); } catch { stopWorker(); }
  };

  return {
    compute,
    classifyIfcx,
    seed,
    forget,
    get generation() { return generation; },
    dispose: () => {
      disposed = true;
      const abort = abortActive;
      stopWorker();
      abort?.(disposedError());
    },
  };
}
