import { errorText } from '@/utils/errors';
import { computeIfcOutputHere, type IfcOutputCompute, type IfcSaveJob } from '@/state/prepareIfcOutput';
import type { IFCWriteInput } from '@/state/ifcSaveInput';
import type { IfcxClassification } from '@/services/ifc/ifcx';
import {
  classificationFits, errorFromWire, outputFromResult, resultFits, wireErrorFits, type IfcSaveRequestBody,
  type IfcSaveResponse, type IfcSaveResult, type IfcSaveWireJob, type IfcSaveWorkerRequest,
} from './ifcSaveProtocol';
import { IfcSaveWorkerError } from './ifcSaveWorkerError';
import { encodeInputDelta, growInput, type InputDelta } from './writerInputMirror';

export type IfcSaveWorkerPort = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror' | 'onmessageerror'>;

export const IFC_SAVE_START_TIMEOUT_MS = 10_000;
const IFCX_CLASSIFY_TIMEOUT_MS = 60_000;
const MIRROR_MISSING = Symbol('mirrorMissing');

export function ifcSaveTimeoutMs(job: IfcSaveJob): number {
  const mib = job.kind === 'merge' ? Math.ceil(job.source.bytes.byteLength / 2 ** 20) : 0;
  return 60_000 + mib * 1_000;
}

class IfcSaveWorkerNotStarted extends Error {}

export const IFC_SEED_SLICE_NODES = 20_000;
const IDLE_TIMEOUT_MS = 1_000;

export type Idle = (run: () => void) => void;

export const whenIdle: Idle = run => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
  else setTimeout(run, 0);
};

export interface IfcSaveWorkerOptions {
  createWorker?: () => IfcSaveWorkerPort | null;
  startTimeoutMs?: number;
  timeoutMs?: (job: IfcSaveJob) => number;
  idle?: Idle;
  seedSliceNodes?: number;
}

export interface IfcSaveWorker {
  readonly compute: IfcOutputCompute;
  readonly classifyIfcx: (bytes: Uint8Array) => Promise<IfcxClassification>;
  seed(document: string, input: IFCWriteInput): void;
  forget(document: string): void;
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

export function createIfcSaveWorker(opts: IfcSaveWorkerOptions = {}): IfcSaveWorker {
  const createWorker = opts.createWorker ?? defaultCreateIfcSaveWorker;
  const startTimeoutMs = opts.startTimeoutMs ?? IFC_SAVE_START_TIMEOUT_MS;
  const timeoutMs = opts.timeoutMs ?? ifcSaveTimeoutMs;
  const idle = opts.idle ?? whenIdle;
  const seedSliceNodes = opts.seedSliceNodes ?? IFC_SEED_SLICE_NODES;
  let worker: IfcSaveWorkerPort | null = null;
  let started = false;
  let startedOnce = false;
  let unavailable = false;
  let disposed = false;
  let nextId = 0;
  let mirrorVersion = 0;
  const sent = new Map<string, SentInput>();
  let pending: PendingRequest | null = null;
  let tail: Promise<unknown> = Promise.resolve();
  let abortActive: ((error: Error) => void) | null = null;

  const stopWorker = () => {
    worker?.terminate();
    worker = null;
    started = false;
    sent.clear();
  };
  const attach = (port: IfcSaveWorkerPort) => {
    port.onmessage = ({ data }: MessageEvent<IfcSaveResponse>) => {
      if (worker !== port) return;
      if ('started' in data) {
        if (started) return;
        started = true;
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
    sent.clear();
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
    const run = tail.then(async () => {
      if (disposed) throw disposedError();
      if (stop?.aborted) throw stop.reason;
      const workerOnly = (job.kind === 'merge' && startedOnce) || (job.kind === 'writer' && job.format === 'ifcx');
      const port = ensureWorker(workerOnly);
      if (!port) {
        if (workerOnly) throw notStartedError('De opslagworker kon niet worden aangemaakt.');
        return computeIfcOutputHere(job);
      }
      try {
        const fits = (data: IfcSaveResponse): IfcSaveResult | typeof MIRROR_MISSING | undefined =>
          'mirrorMissing' in data && job.kind === 'writer' ? MIRROR_MISSING
            : 'result' in data && resultFits(job, data.result) ? data.result : undefined;
        const writerInput = job.kind === 'writer' ? job.input : null;
        const scope = job.kind === 'writer' ? document : undefined;
        const base = scope === undefined ? null : sent.get(scope) ?? null;
        const send = (from: SentInput | null) => {
          const version = ++mirrorVersion;
          if (scope !== undefined && writerInput) sent.set(scope, { version, input: writerInput });
          return ask(port, {
            job: wireJob(job, writerInput ? encodeInputDelta(from, writerInput, version) : null, scope),
          }, fits, timeoutMs(job), stop);
        };
        let answer = await send(base);
        if (answer === MIRROR_MISSING && base) answer = await send(null);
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
      }
    });
    tail = run.catch(() => undefined);
    return run;
  };

  const classifyIfcx = (bytes: Uint8Array): Promise<IfcxClassification> => {
    const run = tail.then(async () => {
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
    tail = run.catch(() => undefined);
    return run;
  };

  const seed = (document: string, input: IFCWriteInput) => {
    if (disposed || sent.has(document)) return;
    const port = ensureWorker(false);
    if (!port) return;
    let shown: SentInput | null = null;
    const step = () => {
      if (disposed || worker !== port || sent.get(document) !== (shown ?? undefined)) return;
      const { value } = growInput(shown?.input, input, seedSliceNodes);
      const next: SentInput = { version: ++mirrorVersion, input: value as object };
      try {
        port.postMessage({ seed: document, delta: encodeInputDelta(shown, value as object, next.version) } satisfies IfcSaveWorkerRequest);
      } catch {
        sent.delete(document);
        return;
      }
      sent.set(document, next);
      shown = next;
      if (value !== input) idle(step);
    };
    step();
  };

  const forget = (document: string) => {
    sent.delete(document);
    try { worker?.postMessage({ forget: document } satisfies IfcSaveWorkerRequest); } catch { stopWorker(); }
  };

  return {
    compute,
    classifyIfcx,
    seed,
    forget,
    dispose: () => {
      disposed = true;
      const abort = abortActive;
      stopWorker();
      abort?.(disposedError());
    },
  };
}
