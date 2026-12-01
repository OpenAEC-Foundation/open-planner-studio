import { errorText } from '@/utils/errors';
import { computeIfcOutputHere, type IfcOutputCompute, type IfcSaveJob } from '@/state/prepareIfcOutput';
import type { IfcxClassification } from '@/services/ifc/ifcx';
import { createWorkerTransport, type WorkerPort, type WorkerTransport } from '@/services/workerTransport';
import {
  classificationFits, errorFromWire, outputFromResult, resultFits, wireErrorFits,
  type IfcSaveResponse, type IfcSaveWorkerRequest,
} from './ifcSaveProtocol';
import { IfcSaveWorkerError } from './ifcSaveWorkerError';

export type IfcSaveWorkerPort = WorkerPort;

export const IFC_SAVE_START_TIMEOUT_MS = 10_000;
const IFCX_CLASSIFY_TIMEOUT_MS = 60_000;

export function ifcSaveTimeoutMs(job: IfcSaveJob): number {
  const mib = job.kind === 'merge' ? Math.ceil(job.source.bytes.byteLength / 2 ** 20) : 0;
  return 60_000 + mib * 1_000;
}

class IfcSaveWorkerNotStarted extends Error {}

export interface IfcSaveWorkerOptions {
  createWorker?: () => IfcSaveWorkerPort | null;
  startTimeoutMs?: number;
  timeoutMs?: (job: IfcSaveJob) => number;
}

export interface IfcSaveWorker {
  readonly compute: IfcOutputCompute;
  readonly classifyIfcx: (bytes: Uint8Array) => Promise<IfcxClassification>;
  dispose(): void;
}

export function defaultCreateIfcSaveWorker(): IfcSaveWorkerPort | null {
  if (typeof Worker === 'undefined') return null;
  return new Worker(new URL('./ifcSave.worker.ts', import.meta.url), { type: 'module' });
}

type SaveTransport = WorkerTransport<IfcSaveWorkerRequest, IfcSaveResponse>;

export function createIfcSaveWorker(opts: IfcSaveWorkerOptions = {}): IfcSaveWorker {
  const createWorker = opts.createWorker ?? defaultCreateIfcSaveWorker;
  const startTimeoutMs = opts.startTimeoutMs ?? IFC_SAVE_START_TIMEOUT_MS;
  const timeoutMs = opts.timeoutMs ?? ifcSaveTimeoutMs;
  let transport: SaveTransport | null = null;
  let nextId = 0;
  let startedOnce = false;
  let unavailable = false;
  let disposed = false;
  let tail: Promise<unknown> = Promise.resolve();

  const stopTransport = (reason: Error) => {
    transport?.close(reason);
    transport = null;
  };
  const disposedError = () => new IfcSaveWorkerError('disposed', 'De opslagworker is gestopt.');
  const stoppedError = () => new IfcSaveWorkerError('transport', 'De opslagworker is gestopt.');
  const notStartedError = (message: string) => new IfcSaveWorkerError('not-started', message);

  const openTransport = (): SaveTransport | null => {
    let port: IfcSaveWorkerPort | null = null;
    try { port = createWorker(); } catch { port = null; }
    if (!port) return null;
    const t = createWorkerTransport<IfcSaveWorkerRequest, IfcSaveResponse>({
      port,
      startTimeoutMs,
      nextId: () => ++nextId,
      hooks: {
        startTimeout: () => new IfcSaveWorkerNotStarted('De opslagworker startte niet op tijd.'),
        requestTimeout: (limitMs) => new IfcSaveWorkerError('timeout', `De opslagworker antwoordde niet binnen ${limitMs} ms.`),
        load: (message, started) => started
          ? new IfcSaveWorkerError('crashed', message || 'De opslagworker stierf tijdens het rekenen.')
          : new IfcSaveWorkerNotStarted(message || 'De opslagworker startte niet.'),
        messageError: () => new IfcSaveWorkerError('transport', 'De opslagworker gaf een onleesbaar antwoord.'),
        postError: (error) => new IfcSaveWorkerError('transport', `Het opslagverzoek kon niet naar de worker: ${errorText(error)}`),
        mismatch: () => new IfcSaveWorkerError('transport', 'De opslagworker gaf een antwoord dat niet bij het verzoek past.'),
        contentError: (data) => 'error' in data && wireErrorFits(data.error) ? errorFromWire(data.error) : null,
      },
      onStarted: () => { startedOnce = true; },
      onAbort: (stop) => { if (transport === t) stopTransport(stop.reason); },
    });
    return t;
  };

  const compute: IfcOutputCompute = (job, stop) => {
    const run = tail.then(async () => {
      if (disposed) throw disposedError();
      if (stop?.aborted) throw stop.reason;
      const workerOnly = (job.kind === 'merge' && startedOnce) || (job.kind === 'writer' && job.format === 'ifcx');
      if (!transport && (!unavailable || workerOnly)) {
        transport = openTransport();
        if (!transport) {
          if (workerOnly) throw notStartedError('De opslagworker kon niet worden aangemaakt.');
          unavailable = true;
        }
      }
      if (!transport) return computeIfcOutputHere(job);
      const t = transport;
      try {
        const fits = (data: IfcSaveResponse) => 'result' in data && resultFits(job, data.result) ? data.result : undefined;
        return outputFromResult(job, await t.ask({ job }, fits, { limitMs: timeoutMs(job), stop }));
      } catch (error) {
        if (stop?.aborted) throw error;
        if (error instanceof IfcSaveWorkerNotStarted) {
          if (transport === t) stopTransport(error);
          if (disposed) throw disposedError();
          if (workerOnly) throw notStartedError(error.message);
          unavailable = true;
          return computeIfcOutputHere(job);
        }
        if (error instanceof IfcSaveWorkerError && transport === t) stopTransport(error);
        throw error;
      } finally {
        if (job.kind === 'merge' && transport === t) stopTransport(stoppedError());
      }
    });
    tail = run.catch(() => undefined);
    return run;
  };

  const classifyIfcx = (bytes: Uint8Array): Promise<IfcxClassification> => {
    const run = tail.then(async () => {
      if (disposed) throw disposedError();
      if (!transport) {
        transport = openTransport();
        if (!transport) throw notStartedError('De opslagworker kon niet worden aangemaakt.');
      }
      const t = transport;
      const fits = (data: IfcSaveResponse) => 'classification' in data && classificationFits(data.classification) ? data.classification : undefined;
      try {
        return await t.ask({ classify: bytes }, fits, { limitMs: IFCX_CLASSIFY_TIMEOUT_MS });
      } catch (error) {
        if (transport === t && (error instanceof IfcSaveWorkerNotStarted || error instanceof IfcSaveWorkerError)) stopTransport(error);
        if (disposed) throw disposedError();
        throw error instanceof IfcSaveWorkerNotStarted ? notStartedError(error.message) : error;
      }
    });
    tail = run.catch(() => undefined);
    return run;
  };

  return {
    compute,
    classifyIfcx,
    dispose: () => {
      disposed = true;
      stopTransport(disposedError());
    },
  };
}
