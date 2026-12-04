import { errorText } from '@/utils/errors';
import { createSerialQueue, nextMessageTurn } from '@/services/asyncUtil';
import { computeIfcOutputHere, type IfcOutputCompute, type IfcSaveJob } from '@/state/prepareIfcOutput';
import type { IFCWriteInput } from '@/state/ifcSaveInput';
import type { IfcxClassification } from '@/services/ifc/ifcx';
import type { IfcSource, PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import type { ScanIfcForSave } from '@/services/ifc/foreign/foreignScan';
import { isOpenedScan } from '@/services/ifc/foreign/foreignScanRunner';
import { taskSaveIntent } from '@/services/ifc/foreign/mergeEditIntent';
import { carriesPlanningStamp } from '@/services/ifc/foreign/ownedPlanningStamp';
import { createWorkerTransport, type WorkerPort, type WorkerTransport } from '@/services/workerTransport';
import {
  classificationFits, errorFromWire, outputFromResult, recoverPlacedAppend, resultFits, wireErrorFits,
  type IfcSaveResponse, type IfcSaveResult, type IfcSaveWireJob, type IfcSaveWorkerRequest,
} from './ifcSaveProtocol';
import { IfcSaveWorkerError } from './ifcSaveWorkerError';
import {
  encodeInputDelta, textBytes, ValueCursor, weighValue, type InputDelta, type SliceBudget,
} from './writerInputMirror';

export type IfcSaveWorkerPort = WorkerPort;

export const IFC_SAVE_START_TIMEOUT_MS = 10_000;
const IFC_SAVE_TIMEOUT_MS = 60_000;
const IFCX_CLASSIFY_TIMEOUT_MS = 60_000;
const MIRROR_MISSING = Symbol('mirrorMissing');

export function ifcSaveTimeoutMs(job: IfcSaveJob): number {
  return job.kind === 'merge' ? saveTimeoutForBytes(job.source.bytes.byteLength) : IFC_SAVE_TIMEOUT_MS;
}

const saveTimeoutForBytes = (bytes: number) => IFC_SAVE_TIMEOUT_MS + Math.ceil(bytes / 2 ** 20) * 1_000;

class IfcSaveWorkerNotStarted extends Error {}

export const IFC_INPUT_SLICE: SliceBudget = { nodes: 20_000, bytes: 1_048_576 };
const MESSAGE_NODES = 64;
const MESSAGE_BYTES = 1_024;
const IDLE_TIMEOUT_MS = 1_000;
const MERGE_INDEX_LIFETIME_MS = 15_000;

export type Idle = (run: () => void) => void;

export const whenIdle: Idle = run => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
  else setTimeout(run, 0);
};

export type YieldTurn = () => Promise<void>;

export const yieldTurn: YieldTurn = () => {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (scheduler && typeof scheduler.yield === 'function') return scheduler.yield();
  return nextMessageTurn();
};

export interface IfcSaveWorkerOptions {
  createWorker?: () => IfcSaveWorkerPort | null;
  reuseMergeSource?: true;
  mergeIndexLifetimeMs?: number;
  startTimeoutMs?: number;
  timeoutMs?: (job: IfcSaveJob) => number;
  idle?: Idle;
  yieldTurn?: YieldTurn;
  slice?: SliceBudget;
}

export interface IfcSaveWorker {
  readonly compute: IfcOutputCompute;
  readonly classifyIfcx: (bytes: Uint8Array) => Promise<IfcxClassification>;
  prepareRename?(document: string, source: IfcSource): Promise<boolean>;
  scanIfcForSave?: ScanIfcForSave;
  hasOpeningScan?(bytes: Uint8Array): boolean;
  hasRenameSource?(document: string, source: IfcSource): boolean;
  mergeQueueIdle?(): Promise<unknown> | null;
  seed(document: string, input: IFCWriteInput): void;
  forget(document: string): void;
  readonly generation: number;
  onMergeRetired(listener: (retryPreparation: boolean) => void): () => void;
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
  const reuseMergeSource = opts.reuseMergeSource === true;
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
  const mergeRetired = new Set<(retryPreparation: boolean) => void>();
  const startedTransports = new WeakSet<SaveTransport>();
  const queue = createSerialQueue();
  const readyRenames = new Map<string, IfcSource>();
  const retainedSourceScans = new Map<string, IfcSource>();
  const renameCandidates = new Map<string, IfcSource>();
  const pendingRenameAppends = new Map<string, string>();
  let renameTimer: ReturnType<typeof setTimeout> | undefined;
  let mergeIndexExpired = false;
  let openedScans = new WeakMap<Uint8Array, { readonly id: number; readonly generation: number }>();
  let preparingRename: { document: string; source: IfcSource; transport?: SaveTransport; full?: true; saveWaiting?: true } | undefined;

  const stopTransport = (reason: Error) => {
    const current = connection;
    connection = null;
    generation++;
    sent.clear();
    streams.clear();
    readyRenames.clear();
    retainedSourceScans.clear();
    renameCandidates.clear();
    pendingRenameAppends.clear();
    if (renameTimer !== undefined) clearTimeout(renameTimer);
    renameTimer = undefined;
    mergeIndexExpired = false;
    current?.transport.close(reason);
  };
  const stopIfCurrent = (t: SaveTransport, reason: Error) => {
    if (connection?.transport !== t) return;
    const lostModel = hasRenameIndex();
    stopTransport(reason);
    if (lostModel) notifyMergeRetired(true);
  };
  const disposedError = () => new IfcSaveWorkerError('disposed', 'De opslagworker is gestopt.');
  const stoppedError = () => new IfcSaveWorkerError('transport', 'De opslagworker is gestopt.');
  const notStartedError = (message: string) => new IfcSaveWorkerError('not-started', message);
  const notifyMergeRetired = (retryPreparation: boolean) => {
    for (const listener of [...mergeRetired]) listener(retryPreparation);
  };
  const retireMerge = (retryPreparation = false) => {
    stopTransport(stoppedError());
    notifyMergeRetired(retryPreparation);
  };
  const hasRenameIndex = () => readyRenames.size > 0 || renameCandidates.size > 0 || retainedSourceScans.size > 0;
  const canRetireMerge = () => pendingRenameAppends.size === 0 && (mergeIndexExpired || !hasRenameIndex());
  const retireWhenIdle = () => {
    const retained = connection;
    const retire = () => {
      if (retained && connection === retained && !queue.isBusy() && canRetireMerge()) retireMerge();
    };
    const busy = queue.idle();
    if (busy) void busy.then(retire);
    else retire();
  };
  const limitMergeIndexLifetime = () => {
    if (renameTimer !== undefined) return;
    renameTimer = setTimeout(() => {
      mergeIndexExpired = true;
      retireWhenIdle();
    }, opts.mergeIndexLifetimeMs ?? MERGE_INDEX_LIFETIME_MS);
  };
  const finishRename: NonNullable<IfcOutputCompute['finishRename']> = (document, source, discardOnly) => {
    const candidate = renameCandidates.get(document);
    const expected = source ?? discardOnly;
    if (expected ? expected !== candidate : !candidate && !pendingRenameAppends.has(document)) return;
    pendingRenameAppends.delete(document);
    renameCandidates.delete(document);
    const current = connection;
    if (current) {
      try {
        current.port.postMessage({ finishRename: { document, sha256: source?.sha256 } } satisfies IfcSaveWorkerRequest);
        if (source) {
          readyRenames.set(document, source);
          retainedSourceScans.delete(document);
        }
      } catch (error) { stopIfCurrent(current.transport, error as Error); }
    }
    if (canRetireMerge()) retireWhenIdle();
  };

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
    });
    connection = { port, transport: t };
    return connection;
  };
  const ensureConnection = (workerOnly: boolean): Connection | null => {
    if (!connection && (!unavailable || workerOnly) && !connect() && !workerOnly) unavailable = true;
    return connection;
  };
  const stopRenamePreparation = () => {
    const transport = preparingRename?.transport;
    preparingRename = undefined;
    if (transport && connection?.transport === transport) retireMerge();
  };
  const wireJob = (job: IfcSaveJob, delta: InputDelta | null, document: string | undefined): IfcSaveWireJob => {
    if (job.kind === 'merge') return !reuseMergeSource || document === undefined || !job.checkRename ? job : { ...job, document };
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
    const queuedForgets = document === undefined ? undefined : forgets.get(document);
    let earlyEdit: ReturnType<typeof taskSaveIntent>;
    if (preparingRename && !stop?.aborted) {
      const waitingMerge = job.kind === 'merge' && job.checkRename
        && preparingRename.document === document && preparingRename.source === job.source ? job : undefined;
      if (waitingMerge?.source.opened) earlyEdit = taskSaveIntent(waitingMerge.source.opened, waitingMerge.input);
      if (preparingRename.full || !earlyEdit && !(waitingMerge && carriesPlanningStamp(waitingMerge.source.bytes))) stopRenamePreparation();
      else preparingRename.saveWaiting = true;
    }
    return queue.run(async () => {
      if (disposed) throw disposedError();
      if (stop?.aborted) throw stop.reason;
      if (mergeIndexExpired && canRetireMerge()) retireMerge();
      const workerOnly = (job.kind === 'merge' && startedOnce) || (job.kind === 'writer' && job.format === 'ifcx');
      const current = ensureConnection(workerOnly);
      if (!current) {
        if (workerOnly) throw notStartedError('De opslagworker kon niet worden aangemaakt.');
        return computeIfcOutputHere(job);
      }
      const t = current.transport;
      const once = job.kind === 'writer' && document === undefined;
      const scope = job.kind !== 'writer' ? undefined : once ? `\u0000eenmalig-${++onceId}` : document;
      try {
        const fits = (data: IfcSaveResponse): IfcSaveResult | typeof MIRROR_MISSING | undefined =>
          'mirrorMissing' in data ? MIRROR_MISSING
            : 'result' in data && resultFits(job, data.result) ? data.result : undefined;
        const ask = (delta: InputDelta | null, wireScope: string | undefined) =>
          t.ask({ job: wireJob(job, delta, wireScope) }, fits, { limitMs: timeoutMs(job), stop });
        const send = async () => {
          if (job.kind === 'merge') {
            if (document === undefined || forgets.get(document) !== queuedForgets) return ask(null, undefined);
            if (job.checkRename && retainedSourceScans.get(document) === job.source) {
              const answer = await t.ask({ job: { kind: 'merge', document, checkRename: true, input: job.input,
                openingSha256: job.source.sha256, placeThenPrepare: job.placeThenPrepare, keepRenameCandidate: job.keepRenameCandidate,
                exportCopy: job.exportCopy } },
              fits, { limitMs: timeoutMs(job), stop });
              if (answer !== MIRROR_MISSING) return answer;
              retainedSourceScans.delete(document);
            }
            return ask(null, document);
          }
          if (scope === undefined) return ask(null, undefined);
          return ask(await transfer(current, scope, job.input, stop), scope);
        };
        let answer: IfcSaveResult | typeof MIRROR_MISSING | undefined;
        if (reuseMergeSource && job.kind === 'merge' && job.checkRename && document !== undefined && job.source.opened) {
          if (readyRenames.get(document) === job.source) {
            const intent = earlyEdit ?? taskSaveIntent(job.source.opened, job.input);
            const { sha256, schemaName } = job.source;
            const identity = { document, sha256, schemaName, ...(job.keepRenameCandidate ? { keepRenameCandidate: true as const } : {}) };
            const provenResult = (data: IfcSaveResponse) => 'renameMissing' in data ? MIRROR_MISSING : fits(data);
            if (intent) {
              answer = await t.ask(intent.kind === 'rename'
                ? { rename: { ...identity, edit: intent.edit } }
                : intent.kind === 'task-time' ? { taskTimes: { ...identity, edits: intent.edits } }
                : intent.kind === 'task-structure' ? { taskStructure: { ...identity, edit: intent.edit } }
                : intent.kind === 'relations' ? { relations: { ...identity, edit: intent.edit } }
                : intent.kind === 'resources' ? { resources: { ...identity, edit: intent.edit } }
                : intent.kind === 'calendars' ? { calendars: { ...identity, edit: intent.edit } }
                : { projectSettings: { ...identity, edit: intent.edit } },
                provenResult, { limitMs: timeoutMs(job), stop });
            }
            if ((answer === undefined || answer === MIRROR_MISSING) && carriesPlanningStamp(job.source.bytes)) {
              answer = await t.ask({ planning: { ...identity, input: job.input } }, provenResult, { limitMs: timeoutMs(job), stop });
            }
          }
        }
        if (answer === undefined || answer === MIRROR_MISSING) answer = await send();
        if (answer === MIRROR_MISSING && scope !== undefined) {
          sent.delete(scope);
          streams.delete(scope);
          answer = await send();
        }
        if (answer === MIRROR_MISSING) throw new IfcSaveWorkerError('transport', 'De opslagworker kende de volledige invoer niet.');
        if (answer.kind === 'merge-append' && job.kind === 'merge' && document !== undefined) {
          const preview = answer;
          const { bytes: suffix, appendPrefix, sha256, literalCalendarIds, recoveryPlan } = answer;
          if (job.keepRenameCandidate && forgets.get(document) === queuedForgets) {
            pendingRenameAppends.set(document, sha256);
            limitMergeIndexLifetime();
          }
          const appended = { model: job.source.bytes, prefixLength: appendPrefix, suffix };
          let joined: Uint8Array | undefined;
          let result: PreparedIfcWrite | undefined;
          let completion: Promise<PreparedIfcWrite> | undefined;
          const prepared: PreparedIfcWrite = {
            sha256, literalCalendarIds, recoveryPlan, appended,
            get bytes() {
              if (!joined) {
                joined = new Uint8Array(appendPrefix + suffix.length);
                joined.set(appended.model.subarray(0, appendPrefix));
                joined.set(suffix, appendPrefix);
              }
              return joined;
            },
            get source() {
              if (!result) throw new Error('De metadata van de opgeslagen planning zijn nog niet beschikbaar.');
              return result.source;
            },
            finishAfterPlacement: () => completion ??= (async () => {
              const metadata = await queue.run(async () => {
                if (connection !== current || pendingRenameAppends.get(document) !== sha256) return undefined;
                try {
                  return await t.ask({ completeAppend: { document, sha256 } }, data => {
                    if (!('appendSource' in data)) return undefined;
                    const candidate = { kind: 'merge', appendPrefix, prepared: { bytes: suffix, sha256, recoveryPlan,
                      literalCalendarIds, source: { ...data.appendSource, bytes: suffix } } } as const;
                    return resultFits(job, candidate) ? candidate : undefined;
                  }, { limitMs: timeoutMs(job) });
                } catch (error) {
                  stopIfCurrent(t, error instanceof Error ? error : stoppedError());
                  return undefined;
                }
              });
              if (!metadata) return result = await recoverPlacedAppend(job, preview);
              const complete = outputFromResult(job, metadata).prepared!;
              if (connection === current && pendingRenameAppends.get(document) === sha256) {
                pendingRenameAppends.delete(document);
                renameCandidates.set(document, complete.source);
              }
              return result = complete;
            })(),
          };
          return { prepared, literalCalendarIds };
        }
        const output = outputFromResult(job, answer);
        if (reuseMergeSource && job.kind === 'merge' && job.keepRenameCandidate && document !== undefined
          && forgets.get(document) === queuedForgets && output.prepared?.source.renameProof && output.prepared.source !== job.source) {
          renameCandidates.set(document, output.prepared.source);
          limitMergeIndexLifetime();
        }
        return output;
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
        if (job.kind === 'merge' && canRetireMerge() && connection?.transport === t) {
          retireMerge();
        }
        if (scope !== undefined && (once || forgets.get(scope) !== queuedForgets)) {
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
    stopRenamePreparation();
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

  const releaseOpening = (bytes: Uint8Array, expected?: number) => {
    const entry = openedScans.get(bytes);
    if (!entry || (expected !== undefined && entry.id !== expected)) return;
    openedScans.delete(bytes);
    const current = connection;
    if (!current || generation !== entry.generation) return;
    try { current.port.postMessage({ forgetOpening: entry.id } satisfies IfcSaveWorkerRequest); }
    catch (error) { stopIfCurrent(current.transport, error as Error); }
  };
  const scanOpening = (bytes: Uint8Array) => {
    if (disposed || queue.isBusy()) return Promise.resolve(undefined);
    return queue.run(async () => {
      try {
        const current = ensureConnection(false);
        if (!current) return undefined;
        openedScans = new WeakMap();
        const result = await current.transport.ask({ scanOpen: bytes },
          data => 'openScan' in data && /^[a-f0-9]{64}$/.test(data.sha256) && isOpenedScan(data.openScan) ? data : undefined,
          { limitMs: saveTimeoutForBytes(bytes.byteLength) });
        const entry = { id: result.id, generation };
        openedScans.set(bytes, entry);
        return { outcome: result.openScan, sha256: result.sha256, release: () => releaseOpening(bytes, entry.id) };
      } catch {
        return undefined;
      }
    });
  };
  const scanIfcForSave: ScanIfcForSave = Object.assign(scanOpening, { release: releaseOpening });
  const hasOpeningScan = (bytes: Uint8Array) => openedScans.get(bytes)?.generation === generation;

  const prepareRename: NonNullable<IfcSaveWorker['prepareRename']> = (document, source) => {
    if (disposed || queue.isBusy()) return Promise.resolve(false);
    const modelWithoutPlanning = source.buildingModel && source.opened?.tasks.length === 0 && !source.classes.includes(1);
    if (modelWithoutPlanning && !hasOpeningScan(source.bytes)) return Promise.resolve(false);
    const pending: NonNullable<typeof preparingRename> = { document, source };
    const forgottenAt = forgets.get(document);
    preparingRename = pending;
    return queue.run(async () => {
      try {
        if (preparingRename !== pending) return false;
        if (mergeIndexExpired && canRetireMerge()) retireMerge();
        const current = ensureConnection(false);
        if (!current) return false;
        const t = pending.transport = current.transport;
        const opening = openedScans.get(source.bytes);
        openedScans.delete(source.bytes);
        const sizes = { limitMs: saveTimeoutForBytes(source.bytes.byteLength) };
        const answer = (data: IfcSaveResponse) => 'openingMissing' in data ? MIRROR_MISSING
          : 'renameReady' in data && typeof data.renameReady === 'boolean' ? data : undefined;
        const canContinue = () => !pending.saveWaiting && !mergeIndexExpired && forgets.get(document) === forgottenAt;
        let ready: Exclude<ReturnType<typeof answer>, undefined> = MIRROR_MISSING;
        if (opening?.generation === generation) {
          const { bytes: _bytes, ...metadata } = source;
          const prepare = { document, source: metadata, opening: opening.id };
          if (source.buildingModel) {
            ready = await t.ask({ prepareRename: { ...prepare, onlyWritten: true } }, answer, sizes);
            if (ready !== MIRROR_MISSING && !ready.renameReady && !modelWithoutPlanning && canContinue()) {
              pending.full = true;
              ready = await t.ask({ prepareRename: { ...prepare, onlyGuarded: true } }, answer, sizes);
            }
          } else ready = await t.ask({ prepareRename: prepare }, answer, sizes);
        }
        if (ready === MIRROR_MISSING && !modelWithoutPlanning && canContinue()) {
          if (source.buildingModel) pending.full = true;
          ready = await t.ask({ prepareRename: { document, source } }, answer, sizes);
        }
        if (connection !== current) return false;
        if (mergeIndexExpired && canRetireMerge()) {
          retireMerge(forgets.get(document) === forgottenAt);
          return false;
        }
        if (forgets.get(document) !== forgottenAt) {
          if (canRetireMerge()) retireMerge();
          return false;
        }
        if (ready === MIRROR_MISSING) return false;
        if (ready.renameReady || ready.retainedSourceScan) {
          if (ready.renameReady) readyRenames.set(document, source);
          if (ready.retainedSourceScan) retainedSourceScans.set(document, source);
          limitMergeIndexLifetime();
        } else if (canRetireMerge() && connection === current) retireMerge();
        return ready.renameReady;
      } catch {
        return false;
      } finally {
        if (preparingRename === pending) preparingRename = undefined;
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
    const heldScan = retainedSourceScans.delete(document);
    const heldAppend = pendingRenameAppends.delete(document);
    const heldMerge = readyRenames.delete(document) || renameCandidates.has(document) || heldScan || heldAppend;
    renameCandidates.delete(document);
    forgets.set(document, (forgets.get(document) ?? 0) + 1);
    const current = connection;
    if (!current) return;
    if (preparingRename?.document === document && !hasRenameIndex() && !startedTransports.has(current.transport)) {
      stopRenamePreparation();
      return;
    }
    try { current.port.postMessage({ forget: document } satisfies IfcSaveWorkerRequest); } catch (error) { stopIfCurrent(current.transport, error as Error); }
    if (heldMerge && canRetireMerge()) retireWhenIdle();
  };

  const worker: IfcSaveWorker = {
    compute,
    classifyIfcx,
    seed,
    forget,
    get generation() { return generation; },
    onMergeRetired: (listener) => {
      mergeRetired.add(listener);
      return () => { mergeRetired.delete(listener); };
    },
    dispose: () => {
      disposed = true;
      stopTransport(disposedError());
    },
  };
  if (reuseMergeSource) {
    Object.assign(worker, { prepareRename, scanIfcForSave, hasOpeningScan });
    worker.hasRenameSource = (document, source) =>
      readyRenames.get(document) === source || renameCandidates.get(document) === source || retainedSourceScans.get(document) === source;
    worker.mergeQueueIdle = queue.idle;
    compute.finishRename = finishRename;
  }
  return worker;
}
