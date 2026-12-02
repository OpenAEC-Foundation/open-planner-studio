import { errorText } from '@/utils/errors';
import { createSerialQueue } from '@/services/asyncUtil';
import { computeIfcOutputHere, type IfcOutputCompute, type IfcSaveJob } from '@/state/prepareIfcOutput';
import type { IFCWriteInput } from '@/state/ifcSaveInput';
import type { IfcxClassification } from '@/services/ifc/ifcx';
import { createWorkerTransport, type WorkerPort, type WorkerTransport } from '@/services/workerTransport';
import { adoptSha256 } from '@/services/xerSourceArchive';
import {
  classificationFits, digestFits, errorFromWire, outputFromResult, resultFits, wireErrorFits,
  type IfcSaveResponse, type IfcSaveResult, type IfcSaveWireJob, type IfcSaveWorkerRequest,
} from './ifcSaveProtocol';
import { IfcSaveWorkerError } from './ifcSaveWorkerError';
import {
  encodeInputDelta, textBytes, ValueCursor, weighValue, type InputDelta, type SliceBudget,
} from './writerInputMirror';

export type IfcSaveWorkerPort = WorkerPort;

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
const MESSAGE_BYTES = 1_024;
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

type AskedRequest = Extract<IfcSaveWorkerRequest, { readonly id: number }>;
type SaveTransport = WorkerTransport<AskedRequest, IfcSaveResponse>;

interface Connection {
  readonly port: IfcSaveWorkerPort;
  readonly transport: SaveTransport;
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
    nodes: slice.nodes - MESSAGE_NODES, bytes: slice.bytes - MESSAGE_BYTES - textBytes(document),
  });
  let connection: Connection | null = null;
  let nextId = 0;
  let startedOnce = false;
  let unavailable = false;
  let disposed = false;
  let mirrorVersion = 0;
  let onceId = 0;
  let generation = 0;
  const sent = new Map<string, SentInput>();
  const streams = new Map<string, Stream>();
  const forgets = new Map<string, number>();
  const startedTransports = new WeakSet<SaveTransport>();
  const queue = createSerialQueue();
  const digests = new Map<number, (sha256: string | null) => void>();
  const dropDigests = () => {
    for (const settle of digests.values()) settle(null);
    digests.clear();
  };

  const stopTransport = (reason: Error) => {
    const current = connection;
    connection = null;
    generation++;
    sent.clear();
    streams.clear();
    dropDigests();
    current?.transport.close(reason);
  };
  const stopIfCurrent = (t: SaveTransport, reason: Error) => {
    if (connection?.transport === t) stopTransport(reason);
  };
  const disposedError = () => new IfcSaveWorkerError('disposed', 'De opslagworker is gestopt.');
  const stoppedError = () => new IfcSaveWorkerError('transport', 'De opslagworker is gestopt.');
  const notStartedError = (message: string) => new IfcSaveWorkerError('not-started', message);

  const connect = (): Connection | null => {
    let port: IfcSaveWorkerPort | null = null;
    try { port = createWorker(); } catch { port = null; }
    generation++;
    sent.clear();
    streams.clear();
    if (!port) return null;
    const t: SaveTransport = createWorkerTransport<AskedRequest, IfcSaveResponse>({
      port,
      startTimeoutMs,
      listenWhileIdle: true,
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
      onStarted: () => {
        startedOnce = true;
        startedTransports.add(t);
      },
      onAbort: (stop) => stopIfCurrent(t, stop.reason),
      onFail: (error) => stopIfCurrent(t, error),
      onOther: (data) => {
        if (!digestFits(data)) return;
        const settle = digests.get(data.id);
        digests.delete(data.id);
        settle?.(data.sha256);
      },
    });
    connection = { port, transport: t };
    return connection;
  };
  const ensureConnection = (workerOnly: boolean): Connection | null => {
    if (!connection && (!unavailable || workerOnly) && !connect() && !workerOnly) unavailable = true;
    return connection;
  };
  const wireJob = (job: IfcSaveJob, delta: InputDelta | null, document: string | undefined): IfcSaveWireJob => {
    if (job.kind === 'merge') return job;
    const { input: _input, ...rest } = job;
    return { ...rest, delta: delta!, ...(document === undefined ? {} : { document }) };
  };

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

  const transfer = async (current: Connection, document: string, input: object, stop?: AbortSignal): Promise<InputDelta> => {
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
        postPart(current.port, document, stream);
      } catch (error) {
        streams.delete(document);
        throw new IfcSaveWorkerError('transport', `De invoer kon niet naar de worker: ${errorText(error)}`);
      }
      await nextTurn();
      if (disposed) throw disposedError();
      if (stop?.aborted) throw stop.reason;
      if (connection !== current) {
        throw startedTransports.has(current.transport)
          ? new IfcSaveWorkerError('crashed', 'De opslagworker stopte tijdens het doorgeven van de invoer.')
          : new IfcSaveWorkerNotStarted('De opslagworker startte niet.');
      }
    }
  };

  const compute: IfcOutputCompute = (job, stop, document) => {
    return queue.run(async () => {
      if (disposed) throw disposedError();
      if (stop?.aborted) throw stop.reason;
      const workerOnly = (job.kind === 'merge' && startedOnce) || (job.kind === 'writer' && job.format === 'ifcx');
      const current = ensureConnection(workerOnly);
      if (!current) {
        if (workerOnly) throw notStartedError('De opslagworker kon niet worden aangemaakt.');
        return computeIfcOutputHere(job);
      }
      const t = current.transport;
      const once = job.kind === 'writer' && document === undefined;
      const scope = job.kind !== 'writer' ? undefined : once ? `\u0000eenmalig-${++onceId}` : document;
      const forgetsAtStart = scope === undefined ? undefined : forgets.get(scope);
      try {
        let answeredId = 0;
        const fits = (data: IfcSaveResponse): IfcSaveResult | typeof MIRROR_MISSING | undefined => {
          if ('mirrorMissing' in data && job.kind === 'writer') return MIRROR_MISSING;
          if (!('result' in data) || !resultFits(job, data.result)) return undefined;
          answeredId = data.id;
          return data.result;
        };
        const ask = (delta: InputDelta | null, wireScope: string | undefined) =>
          t.ask({ job: wireJob(job, delta, wireScope) }, fits, { limitMs: timeoutMs(job), stop });
        const send = async () => {
          if (job.kind !== 'writer' || scope === undefined) return ask(null, undefined);
          return ask(await transfer(current, scope, job.input, stop), scope);
        };
        let answer = await send();
        if (answer === MIRROR_MISSING && scope !== undefined) {
          sent.delete(scope);
          streams.delete(scope);
          answer = await send();
        }
        if (answer === MIRROR_MISSING) throw new IfcSaveWorkerError('transport', 'De opslagworker kende de volledige invoer niet.');
        if (answer.kind === 'writer' && answer.digest) {
          const id = answeredId;
          adoptSha256(answer.bytes, new Promise(settle => digests.set(id, settle)));
        }
        return outputFromResult(job, answer);
      } catch (error) {
        if (stop?.aborted) throw error;
        if (error instanceof IfcSaveWorkerNotStarted) {
          stopIfCurrent(t, error);
          if (disposed) throw disposedError();
          if (workerOnly) throw notStartedError(error.message);
          unavailable = true;
          return computeIfcOutputHere(job);
        }
        if (error instanceof IfcSaveWorkerError) stopIfCurrent(t, error);
        throw error;
      } finally {
        if (job.kind === 'merge') stopIfCurrent(t, stoppedError());
        if (scope !== undefined && (once || forgets.get(scope) !== forgetsAtStart)) {
          sent.delete(scope);
          streams.delete(scope);
          if (connection === current) {
            try { current.port.postMessage({ forget: scope } satisfies IfcSaveWorkerRequest); } catch (error) { stopIfCurrent(t, error as Error); }
          }
        }
      }
    });
  };

  const classifyIfcx = (bytes: Uint8Array): Promise<IfcxClassification> => {
    return queue.run(async () => {
      if (disposed) throw disposedError();
      const current = connection ?? connect();
      if (!current) throw notStartedError('De opslagworker kon niet worden aangemaakt.');
      const t = current.transport;
      const fits = (data: IfcSaveResponse) => 'classification' in data && classificationFits(data.classification) ? data.classification : undefined;
      try {
        return await t.ask({ classify: bytes }, fits, { limitMs: IFCX_CLASSIFY_TIMEOUT_MS });
      } catch (error) {
        if (error instanceof IfcSaveWorkerNotStarted || error instanceof IfcSaveWorkerError) stopIfCurrent(t, error);
        if (disposed) throw disposedError();
        throw error instanceof IfcSaveWorkerNotStarted ? notStartedError(error.message) : error;
      }
    });
  };

  const seed = (document: string, input: IFCWriteInput) => {
    if (disposed || sent.has(document) || streams.has(document)) return;
    const current = ensureConnection(false);
    if (!current) return;
    const stream = startStream(document, encodeInputDelta(null, input, ++mirrorVersion), input);
    const step = () => {
      if (disposed || connection !== current || streams.get(document) !== stream) return;
      try {
        postPart(current.port, document, stream);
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
    const current = connection;
    if (!current) return;
    try { current.port.postMessage({ forget: document } satisfies IfcSaveWorkerRequest); } catch (error) { stopIfCurrent(current.transport, error as Error); }
  };

  return {
    compute,
    classifyIfcx,
    seed,
    forget,
    get generation() { return generation; },
    dispose: () => {
      disposed = true;
      stopTransport(disposedError());
    },
  };
}
