import { errorText } from '@/utils/errors';
import { createSerialQueue } from '@/services/asyncUtil';
import { computeIfcOutputHere, type IfcOutputCompute, type IfcSaveJob } from '@/state/prepareIfcOutput';
import type { IFCWriteInput } from '@/state/ifcSaveInput';
import type { IfcxClassification } from '@/services/ifc/ifcx';
import type { IfcSource, PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import type { RenameIndex } from '@/services/ifc/foreign/mergeTaskNameVerification';
import type { ScanIfcForSave } from '@/services/ifc/foreign/foreignScan';
import { isOpenedScan } from '@/services/ifc/foreign/foreignScanRunner';
import { carriesPlanningStamp } from '@/services/ifc/foreign/ownedPlanningStamp';
import { proofCanWriteKind, proofCanWritePlanning, taskSaveIntent, type TaskSaveIntent } from '@/services/ifc/foreign/mergeEditIntent';
import { createWorkerTransport, type WorkerPort, type WorkerRequestBody, type WorkerTransport } from '@/services/workerTransport';
import {
  classificationFits, errorFromWire, outputFromResult, recoverPlacedAppend, resultFits, wireErrorFits,
  type IfcSaveResponse, type IfcSaveResult, type HeldProof, type IfcSaveWireJob, type IfcSaveWorkerRequest, type ProvenIdentity,
} from './ifcSaveProtocol';
import { IfcSaveWorkerError } from './ifcSaveWorkerError';
import { unpackOpeningProof } from './openingProofWire';
import {
  encodeInputDelta, textBytes, ValueCursor, weighValue, type InputDelta, type SliceBudget,
} from './writerInputMirror';

export type IfcSaveWorkerPort = WorkerPort;

export const IFC_SAVE_START_TIMEOUT_MS = 10_000;
const IFC_SAVE_TIMEOUT_MS = 60_000;
const IFCX_CLASSIFY_TIMEOUT_MS = 60_000;
const MIRROR_MISSING = Symbol('mirrorMissing');
const IDENTITY_MISSING = Symbol('identityMissing');

export function ifcSaveTimeoutMs(job: IfcSaveJob): number {
  return job.kind === 'merge' ? saveTimeoutForBytes(job.source.bytes.byteLength) : IFC_SAVE_TIMEOUT_MS;
}

const saveTimeoutForBytes = (bytes: number) => IFC_SAVE_TIMEOUT_MS + Math.ceil(bytes / 2 ** 20) * 1_000;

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
  reuseMergeSource?: true;
  startTimeoutMs?: number;
  timeoutMs?: (job: IfcSaveJob) => number;
  idle?: Idle;
  yieldTurn?: YieldTurn;
  slice?: SliceBudget;
}

export interface IfcSaveWorker {
  readonly compute: IfcOutputCompute;
  readonly classifyIfcx: (bytes: Uint8Array) => Promise<IfcxClassification>;
  scanIfcForSave?: ScanIfcForSave;
  bindOpeningSource?(document: string, source: IfcSource): Promise<boolean>;
  forgetRename?(document: string, keep?: IfcSource): void;
  activate?(document: string): void;
  seed(document: string, input: IFCWriteInput): void;
  forget(document: string): void;
  readonly generation: number;
  onMergeRetired(listener: () => void): () => void;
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

interface RenameProof {
  readonly source: IfcSource;
  readonly index?: RenameIndex;
  readonly held?: HeldProof;
  readonly fromOpen?: true;
  readonly opening?: { readonly id: number; readonly generation: number };
}

interface OpeningBinding {
  readonly connection: Connection;
  readonly document: string;
  readonly source: IfcSource;
  readonly ready: Promise<boolean>;
  waiting: boolean;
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
  const mergeRetired = new Set<() => void>();
  const startedTransports = new WeakSet<SaveTransport>();
  const queue = createSerialQueue();
  let queuedTurns = 0;
  let queuedCopies = 0;
  const inTurn = <T>(task: () => Promise<T> | T, copy = false): Promise<T> => {
    queuedTurns++;
    if (copy) queuedCopies++;
    return queue.run(task).finally(() => {
      queuedTurns--;
      if (copy) queuedCopies--;
    });
  };
  const busyWithWork = () => queuedTurns > queuedCopies;
  const retainedSourceScans = new Map<string, IfcSource>();
  const pendingRenameAppends = new Map<string, string>();
  const readyRenames = new Map<string, RenameProof>();
  const renameCandidates = new Map<string, RenameProof>();
  const boundScans = new Map<string, { readonly source: IfcSource; readonly opening: number }>();
  const heldCandidates = new Map<string, { readonly source: IfcSource; readonly token: number }>();
  let activeDocument: string | undefined;
  let copyAsking: Promise<void> | undefined;
  let retainedOpening: { readonly bytes: Uint8Array; readonly id: number } | undefined;
  let openingBinding: OpeningBinding | undefined;

  const stopTransport = (reason: Error) => {
    const current = connection;
    connection = null;
    if (openingBinding?.connection === current) openingBinding = undefined;
    generation++;
    sent.clear();
    streams.clear();
    retainedSourceScans.clear();
    pendingRenameAppends.clear();
    boundScans.clear();
    heldCandidates.clear();
    retainedOpening = undefined;
    current?.transport.close(reason);
  };
  const stopIfCurrent = (t: SaveTransport, reason: Error) => {
    if (connection?.transport !== t) return;
    stopTransport(reason);
  };
  const releaseSourceScan = (current: Connection, document: string, opening: number) => {
    try { current.port.postMessage({ forgetSourceScan: { document, opening } } satisfies IfcSaveWorkerRequest); }
    catch (error) { stopIfCurrent(current.transport, error as Error); }
  };
  const disposedError = () => new IfcSaveWorkerError('disposed', 'De opslagworker is gestopt.');
  const stoppedError = () => new IfcSaveWorkerError('transport', 'De opslagworker is gestopt.');
  const notStartedError = (message: string) => new IfcSaveWorkerError('not-started', message);
  const retireMerge = () => {
    stopTransport(stoppedError());
    for (const listener of [...mergeRetired]) listener();
  };
  const idleMerge = () => !heldCandidates.size && !pendingRenameAppends.size && !retainedSourceScans.size && !boundScans.size
    && !openingBinding && !retainedOpening;
  const copyHeld = async (current: Connection, document: string) => {
    while (openingBinding) await openingBinding.ready;
    const held = heldCandidates.get(document);
    if (!held || connection !== current || [renameCandidates, readyRenames].every(proofs => proofs.get(document)?.source !== held.source
      || proofs.get(document)?.index)) return;
    let index: RenameIndex | null;
    const asked = current.transport.ask({ copyCandidate: { document, opening: held.token } },
      data => 'heldCandidate' in data ? data.heldCandidate : 'renameMissing' in data ? null : undefined,
      { limitMs: saveTimeoutForBytes(held.source.bytes.byteLength) });
    const settled = asked.then(() => undefined, () => undefined);
    copyAsking = settled;
    try {
      index = await asked;
    } catch (error) {
      stopIfCurrent(current.transport, error as Error);
      return;
    } finally {
      if (copyAsking === settled) copyAsking = undefined;
    }
    if (!index) return;
    for (const proofs of [renameCandidates, readyRenames]) {
      const proof = proofs.get(document);
      if (proof?.source === held.source && !proof.index) proofs.set(document, { ...proof, index });
    }
  };
  const copyHeldInTurn = (current: Connection, document: string) => inTurn(() => copyHeld(current, document), true);
  const releaseHeld = (document: string, keep?: IfcSource, copy?: true) => {
    const held = heldCandidates.get(document);
    const current = connection;
    if (!held || held.source === keep) return;
    const forgetHeld = (inTurn: boolean) => {
      if (heldCandidates.get(document) !== held) return;
      heldCandidates.delete(document);
      for (const proofs of [readyRenames, renameCandidates]) {
        const proof = proofs.get(document);
        if (proof?.opening?.id === held.token) proofs.set(document, { ...proof, opening: undefined });
      }
      if (!current || connection !== current) return;
      releaseSourceScan(current, document, held.token);
      if (connection === current && (inTurn || !queue.isBusy()) && idleMerge()) retireMerge();
    };
    if (copy && current) void inTurn(async () => { await copyHeld(current, document); forgetHeld(true); }, true);
    else forgetHeld(false);
  };
  const finishRename = (document: string, source?: IfcSource, discardOnly?: IfcSource) => {
    const candidate = renameCandidates.get(document);
    const expected = source ?? discardOnly;
    const pending = pendingRenameAppends.get(document);
    if (!expected && pending) {
      pendingRenameAppends.delete(document);
      const current = connection;
      if (current) {
        try {
          current.port.postMessage({ discardAppend: { document, sha256: pending } } satisfies IfcSaveWorkerRequest);
        } catch (error) { stopIfCurrent(current.transport, error as Error); }
        if (connection === current && pendingRenameAppends.size === 0 && retainedSourceScans.size === 0 && heldCandidates.size === 0) retireMerge();
      }
    }
    if (!candidate || (expected && expected !== candidate.source)) return;
    renameCandidates.delete(document);
    if (!source) releaseHeld(document);
    else {
      readyRenames.set(document, candidate);
      const current = connection;
      if (current && !candidate.index) idle(() => { void copyHeldInTurn(current, document); });
    }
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
    if (openingBinding && openingBinding.connection === connection && !stop?.aborted) stopTransport(stoppedError());
    const queuedForgets = document === undefined ? undefined : forgets.get(document);
    const proof = reuseMergeSource && job.kind === 'merge' && job.checkRename && document !== undefined && job.source.opened
      ? readyRenames.get(document) : undefined;
    return inTurn(async () => {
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
      let retained: number | undefined;
      let guarded = false;
      try {
        const fits = (data: IfcSaveResponse): IfcSaveResult | typeof MIRROR_MISSING | undefined =>
          'mirrorMissing' in data && job.kind === 'writer' ? MIRROR_MISSING
            : 'result' in data && resultFits(job, data.result) ? data.result : undefined;
        const ask = (delta: InputDelta | null, wireScope: string | undefined) =>
          t.ask({ job: wireJob(job, delta, wireScope) }, fits, { limitMs: timeoutMs(job), stop });
        const send = async () => {
          if (job.kind === 'merge') {
            guarded = true;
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
        if (proof && job.kind === 'merge' && document !== undefined && job.source.opened
          && proof.source === job.source && forgets.get(document) === queuedForgets) {
          const intent = taskSaveIntent(job.source.opened, job.input);
          const retain = job.keepRenameCandidate && (activeDocument === undefined || activeDocument === document) ? ++nextId : undefined;
          const keepRenameCandidate = !job.keepRenameCandidate ? {} : retain === undefined ? { keepRenameCandidate: true as const }
            : { keepRenameCandidate: true as const, retain };
          const index = proof.index;
          const identity = index && { document, source: proof.source, index, fromOpen: proof.fromOpen, ...keepRenameCandidate };
          let opening: ProvenIdentity | undefined = proof.opening?.generation === generation ? { document, opening: proof.opening.id,
            openingSha256: proof.source.sha256, openingSchemaName: proof.source.schemaName, ...keepRenameCandidate } : undefined;
          const provenResult = (data: IfcSaveResponse) => !('renameMissing' in data) ? fits(data)
            : 'identityMissing' in data ? IDENTITY_MISSING : MIRROR_MISSING;
          const askProven = async (request: (known: ProvenIdentity) => WorkerRequestBody<AskedRequest>) => {
            const options = { limitMs: timeoutMs(job), stop };
            const held = opening && await t.ask(request(opening), provenResult, options);
            if (held !== undefined && held !== IDENTITY_MISSING) return held;
            if (held === IDENTITY_MISSING) opening = undefined;
            if (!identity) return MIRROR_MISSING;
            const full = await t.ask(request(identity), provenResult, options);
            return full === IDENTITY_MISSING ? MIRROR_MISSING : full;
          };
          const canWrite = (kind: TaskSaveIntent['kind']) => index ? proofCanWriteKind(kind, index) : !!proof.held?.writes.includes(kind);
          const canWritePlanning = () => index ? proofCanWritePlanning(index) : !!proof.held?.planning;
          if (intent && (opening || identity) && (canWrite(intent.kind) || (intent.kind === 'rename' && opening))) {
            answer = await askProven(known => intent.kind === 'rename' ? { rename: { ...known, edit: intent.edit } }
              : intent.kind === 'task-time' ? { taskTimes: { ...known, edits: intent.edits } }
              : intent.kind === 'task-structure' ? { taskStructure: { ...known, edit: intent.edit } }
              : intent.kind === 'relations' ? { relations: { ...known, edit: intent.edit } }
              : intent.kind === 'resources' ? { resources: { ...known, edit: intent.edit } }
              : intent.kind === 'calendars' ? { calendars: { ...known, edit: intent.edit } }
              : { projectSettings: { ...known, edit: intent.edit } });
          }
          if ((answer === undefined || answer === MIRROR_MISSING) && (opening || identity) && carriesPlanningStamp(job.source.bytes)
            && canWritePlanning()) {
            answer = await askProven(known => ({ planning: { ...known, input: job.input } }));
          }
          if (answer !== undefined && answer !== MIRROR_MISSING) retained = retain;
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
              const metadata = await inTurn(async () => {
                if (connection !== current || pendingRenameAppends.get(document) !== sha256) return undefined;
                try {
                  return await t.ask({ completeAppend: { document, sha256 } }, data => {
                    if (!('appendSource' in data)) return undefined;
                    const candidate = { kind: 'merge', appendPrefix, candidate: data.candidate, prepared: { bytes: suffix, sha256, recoveryPlan,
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
                renameCandidates.set(document, { source: complete.source, index: metadata.candidate });
                if (pendingRenameAppends.size === 0) retireMerge();
              }
              return result = complete;
            })(),
          };
          return { prepared, literalCalendarIds };
        }
        const output = outputFromResult(job, answer);
        if (reuseMergeSource && job.kind === 'merge' && job.keepRenameCandidate && document !== undefined
          && forgets.get(document) === queuedForgets && output.prepared) {
          const candidate = answer.kind === 'merge-rename' && answer.openingCandidate && proof?.index
            ? Object.assign(Object.defineProperties({} as RenameIndex, Object.getOwnPropertyDescriptors(proof.index)), answer.openingCandidate)
            : 'candidate' in answer ? answer.candidate : undefined;
          const held = 'held' in answer && retained !== undefined ? answer.held : undefined;
          if (held) {
            renameCandidates.set(document, { source: output.prepared.source, held, opening: { id: retained!, generation } });
            heldCandidates.set(document, { source: output.prepared.source, token: retained! });
            retainedSourceScans.delete(document);
            boundScans.delete(document);
          } else if (candidate) renameCandidates.set(document, { source: output.prepared.source, index: candidate });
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
        if (job.kind === 'merge' && !pendingRenameAppends.size && connection?.transport === t && (guarded || !heldCandidates.size)) {
          for (const held of [...heldCandidates.keys()]) await copyHeld(current, held);
          if (connection?.transport === t) retireMerge();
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
    return inTurn(async () => {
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

  const scanIfcForSave: ScanIfcForSave = bytes => {
    if (disposed || retainedOpening || openingBinding || busyWithWork()) return Promise.resolve(undefined);
    return inTurn(async () => {
      const current = ensureConnection(false);
      if (!current) return undefined;
      try {
        const result = await current.transport.ask({ scanOpen: bytes },
          data => 'openScan' in data && /^[a-f0-9]{64}$/.test(data.sha256) && isOpenedScan(data.openScan) ? data : undefined,
          { limitMs: saveTimeoutForBytes(bytes.byteLength) });
        if (connection !== current) return undefined;
        const entry = { bytes, id: result.id };
        retainedOpening = entry;
        return { outcome: result.openScan, sha256: result.sha256, release: () => {
          if (retainedOpening !== entry) return;
          retainedOpening = undefined;
          try { current.port.postMessage({ forgetOpening: entry.id } satisfies IfcSaveWorkerRequest); }
          catch (error) { stopIfCurrent(current.transport, error as Error); }
        } };
      } catch (error) {
        stopIfCurrent(current.transport, error as Error);
        return undefined;
      }
    });
  };


  const bindOpeningSource: NonNullable<IfcSaveWorker['bindOpeningSource']> = async (document, source) => {
    const opening = retainedOpening;
    const current = connection;
    if (!current || openingBinding || busyWithWork() || opening?.bytes !== source.bytes) return false;
    retainedOpening = undefined;
    const openingGeneration = generation;
    const version = forgets.get(document);
    const { bytes, ...metadata } = source;
    const bind = () => current.transport.ask({ bindOpening: { document, source: metadata, opening: opening.id } },
      data => 'openingProof' in data ? data : undefined, { limitMs: saveTimeoutForBytes(bytes.byteLength) });
    const ready: Promise<boolean> = (copyAsking ? copyAsking.then(bind) : bind()).then(result => {
      if (connection !== current) return false;
      if (forgets.get(document) !== version) {
        if (result.retainedSourceScan) releaseSourceScan(current, document, opening.id);
        return false;
      }
      if (result.retainedSourceScan) boundScans.set(document, { source, opening: opening.id });
      if (result.retainedSourceScan && source.buildingModel && source.opened?.tasks.length === 0 && !source.classes.includes(1)) {
        retainedSourceScans.set(document, source);
      }
      if (!result.openingProof || readyRenames.has(document)) return false;
      readyRenames.set(document, { source, index: unpackOpeningProof(result.openingProof, result.openingProjection), fromOpen: true,
        opening: { id: opening.id, generation: openingGeneration } });
      return true;
    }).catch(error => {
      stopIfCurrent(current.transport, error as Error);
      return false;
    }).finally(() => { if (openingBinding?.ready === ready) openingBinding = undefined; });
    openingBinding = { connection: current, document, source, ready, waiting: false };
    return ready;
  };

  const waitForOpening: NonNullable<IfcOutputCompute['waitForOpening']> = (document, job) => {
    const binding = openingBinding;
    if (!binding || binding.document !== document || job.kind !== 'merge' || !job.checkRename || binding.source !== job.source
      || !job.source.opened || taskSaveIntent(job.source.opened, job.input)?.kind !== 'rename') return undefined;
    binding.waiting = true;
    return binding.ready;
  };

  const stopWaitingForOpening: NonNullable<IfcOutputCompute['stopWaitingForOpening']> = document => {
    const binding = openingBinding;
    if (binding?.waiting && (document === undefined || document === binding.document)) stopTransport(stoppedError());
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

  const forgetRename = (document: string, keep?: IfcSource) => {
    if (retainedSourceScans.get(document) !== keep) retainedSourceScans.delete(document);
    if (openingBinding?.document === document && openingBinding.source !== keep) stopTransport(stoppedError());
    const scan = boundScans.get(document);
    if (scan && scan.source !== keep) {
      boundScans.delete(document);
      if (connection) releaseSourceScan(connection, document, scan.opening);
    }
    if (readyRenames.get(document)?.source !== keep) readyRenames.delete(document);
    if (renameCandidates.get(document)?.source !== keep) renameCandidates.delete(document);
    releaseHeld(document, keep);
    forgets.set(document, (forgets.get(document) ?? 0) + 1);
  };

  const forget = (document: string) => {
    sent.delete(document);
    streams.delete(document);
    forgetRename(document);
    const current = connection;
    if (!current) return;
    try { current.port.postMessage({ forget: document } satisfies IfcSaveWorkerRequest); } catch (error) { stopIfCurrent(current.transport, error as Error); }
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
      readyRenames.clear();
      renameCandidates.clear();
      stopTransport(disposedError());
    },
  };
  if (reuseMergeSource) {
    Object.assign(worker, { scanIfcForSave, bindOpeningSource, forgetRename, activate: (document: string) => {
      activeDocument = document;
      for (const held of [...heldCandidates.keys()]) if (held !== document) releaseHeld(held, undefined, true);
    } });
    compute.finishRename = finishRename;
    compute.waitForOpening = waitForOpening;
    compute.stopWaitingForOpening = stopWaitingForOpening;
  }
  return worker;
}
