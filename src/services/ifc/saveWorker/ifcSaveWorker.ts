import { errorText } from '@/utils/errors';
import { createSerialQueue } from '@/services/asyncUtil';
import { computeIfcOutputHere, type IfcOutputCompute, type IfcSaveJob } from '@/state/prepareIfcOutput';
import type { IfcxClassification } from '@/services/ifc/ifcx';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import { IFC_MERGE_COMPARISON } from '@/services/ifc/foreign/mergeComparison';
import { createWorkerTransport, type WorkerPort, type WorkerTransport } from '@/services/workerTransport';
import {
  classificationFits, errorFromWire, outputFromResult, resultFits, wireErrorFits,
  MERGE_PREPARATION_VERSION, type IfcSaveResponse, type IfcSaveWorkerRequest, type MergePreparationRequest, type MergePreparationResult,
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
  prepareMerge?(request: Omit<MergePreparationRequest, 'version'>): Promise<MergePreparationResult>;
  dispose(): void;
}

export function defaultCreateIfcSaveWorker(): IfcSaveWorkerPort | null {
  if (typeof Worker === 'undefined') return null;
  return new Worker(new URL('./ifcSave.worker.ts', import.meta.url), { type: 'module' });
}

type SaveTransport = WorkerTransport<IfcSaveWorkerRequest, IfcSaveResponse>;
interface CachedPreparation {
  readonly generation: string;
  readonly verified: MergePreparationRequest['verified'];
  readonly result: Promise<MergePreparationResult>;
}

export function createIfcSaveWorker(opts: IfcSaveWorkerOptions = {}): IfcSaveWorker {
  const createWorker = opts.createWorker ?? defaultCreateIfcSaveWorker;
  const startTimeoutMs = opts.startTimeoutMs ?? IFC_SAVE_START_TIMEOUT_MS;
  const timeoutMs = opts.timeoutMs ?? ifcSaveTimeoutMs;
  let transport: SaveTransport | null = null;
  let nextId = 0;
  let startedOnce = false;
  let unavailable = false;
  let disposed = false;
  const queue = createSerialQueue();
  let preparations: WeakMap<IfcSource, CachedPreparation> | undefined;
  let preparationTransports: Set<SaveTransport> | undefined;

  const stopTransport = (reason: Error) => {
    transport?.close(reason);
    transport = null;
  };
  const disposedError = () => new IfcSaveWorkerError('disposed', 'De opslagworker is gestopt.');
  const stoppedError = () => new IfcSaveWorkerError('transport', 'De opslagworker is gestopt.');
  const notStartedError = (message: string) => new IfcSaveWorkerError('not-started', message);

  const openTransport = (saving?: false): SaveTransport | null => {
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
      onStarted: () => { if (!IFC_MERGE_COMPARISON || saving !== false) startedOnce = true; },
      onAbort: (stop) => { if (transport === t) stopTransport(stop.reason); },
    });
    return t;
  };

  const compute: IfcOutputCompute = (job, stop) => {
    return queue.run(async () => {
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
  };

  const classifyIfcx = (bytes: Uint8Array): Promise<IfcxClassification> => {
    return queue.run(async () => {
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
  };

  const prepareMerge: NonNullable<IfcSaveWorker['prepareMerge']> = (request) => {
    if (disposed) return Promise.reject(disposedError());
    const { source, generation, verified } = request;
    const cache = preparations ??= new WeakMap();
    const cached = cache.get(source);
    if (cached?.generation === generation && cached.verified === verified) return cached.result;
    const result = runPreparation({ ...request, version: MERGE_PREPARATION_VERSION }).catch((error: unknown) => {
      if (cache.get(source)?.result === result) cache.delete(source);
      throw error;
    });
    cache.set(source, { generation, verified, result });
    return result;
  };

  async function runPreparation(prepare: MergePreparationRequest): Promise<MergePreparationResult> {
    const t = openTransport(false);
    if (!t) throw notStartedError('De mergevoorbereidingsworker kon niet worden aangemaakt.');
    const active = preparationTransports ??= new Set();
    active.add(t);
    try {
      return await t.ask({ prepare }, data => {
        if (!('preparation' in data)) return undefined;
        const answer = data.preparation;
        return answer.version === prepare.version && answer.generation === prepare.generation
          && answer.sourceSha256 === prepare.source.sha256 && answer.schemaName === prepare.source.schemaName
          && /^[a-f0-9]{64}$/.test(answer.sha256) && Number.isSafeInteger(answer.lines) && answer.lines > 0 ? answer : undefined;
      }, { limitMs: 60_000 + Math.ceil(prepare.source.bytes.byteLength / 2 ** 20) * 1_000 });
    } finally {
      active.delete(t);
      t.close(stoppedError());
    }
  }

  const worker: IfcSaveWorker = {
    compute,
    classifyIfcx,
    dispose: () => {
      disposed = true;
      stopTransport(disposedError());
      if (IFC_MERGE_COMPARISON) {
        for (const t of preparationTransports ?? []) t.close(disposedError());
      }
    },
  };
  if (IFC_MERGE_COMPARISON) Object.assign(worker, { prepareMerge });
  return worker;
}
