// Proefentry voor tests/browser/save-worker-production.spec.ts (#804 stap 4, fixronde 1 van #1016). De spec bouwt deze
// entry met de echte vite.config.ts in productiemodus; zo bouwt Vite de opslagworker zoals in de app (de URL in
// `defaultCreateIfcSaveWorker`, de workerplugins). Hier: een bestand met een gebouwmodel openen, de planning bewerken,
// en dezelfde merge laten rekenen door de uitgegeven worker en door de hoofdthread.
import { createIfcSaveWorker, defaultCreateIfcSaveWorker } from '@/services/ifc/saveWorker/ifcSaveWorker';
import { handleIfcSaveRequest, WorkerMirrors, type IfcSaveResponse, type IfcSaveWorkerRequest } from '@/services/ifc/saveWorker/ifcSaveProtocol';
import { runCheckedMerge } from '@/services/ifc/saveWorker/mergeRenameWorker';
import { readIfcBytes } from '@/services/ifc/foreign/ifcBytesRoute';
import { RecoveryDeltaTracker } from '@/services/recovery/recoveryDelta';
import { registerRecoveryFlush } from '@/services/recovery/recoveryFlush';
import { runRecoveryTick, serializeRecoverySnapshot } from '@/services/recovery/recoverySnapshot';
import { computeIfcOutputHere, type IfcOutput, type IfcSaveJob } from '@/state/prepareIfcOutput';
import { createAppStoreContext } from '@/state/appStoreFactory';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { giveSaveWorkerDocumentBases } from '@/state/saveWorkerBase';
import { recoverySourceDocument } from '@/state/recoverySourceDocument';
import { FEATURE_FLAGS } from '@/utils/featureFlags';
import { scanForeignStep } from '@/services/ifc/foreign/oldOwnHeader';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import { TASK_SLOT, TASKTIME_SLOT } from '@/services/ifc/ifcTaskSlots';
import { nativeRenameFixture } from '../../planning/ifcNativeRenameFixture';

/** Eén vaste schrijfklok voor beide kanten, zodat dezelfde bytes ook dezelfde seconde hebben. */
const FIXED_NOW = Date.UTC(2026, 10, 18, 12, 0, 0);
const FIXED_CLOCK = `const R=Date;class D extends R{constructor(...a){if(a.length)super(...a);else super(${FIXED_NOW});}`
  + `static now(){return ${FIXED_NOW};}}globalThis.Date=D;`;

/** De URL die Vite voor de opslagworker uitgaf, zonder hem te starten. */
function emittedWorkerUrl(): string {
  const RealWorker = globalThis.Worker;
  let url = '';
  globalThis.Worker = class { constructor(scriptUrl: string | URL) { url = String(scriptUrl); } } as unknown as typeof Worker;
  try { defaultCreateIfcSaveWorker(); } finally { globalThis.Worker = RealWorker; }
  return new URL(url, location.href).href;
}

async function hex(bytes: Uint8Array): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource)),
    b => b.toString(16).padStart(2, '0')).join('');
}

async function onMainThreadWithFixedClock<T>(run: () => Promise<T>): Promise<T> {
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length) super(...(args as [number])); else super(FIXED_NOW);
    }
    static now(): number { return FIXED_NOW; }
  }
  globalThis.Date = FixedDate as DateConstructor;
  try { return await run(); } finally { globalThis.Date = RealDate; }
}

function startEmittedWorker(workerUrl: string): Worker {
  // Twee statische imports: eerst de klok, dan de worker, en zijn `onmessage` staat er vóór het eerste bericht.
  const clock = URL.createObjectURL(new Blob([FIXED_CLOCK], { type: 'text/javascript' }));
  const boot = new Blob([`import ${JSON.stringify(clock)};\nimport ${JSON.stringify(workerUrl)};\n`], { type: 'text/javascript' });
  return new Worker(URL.createObjectURL(boot), { type: 'module' });
}

function sameBytes(worker: Uint8Array, main: Uint8Array): boolean {
  return worker.length === main.length && worker.every((byte, position) => byte === main[position]);
}

function observeWorker(workerUrl: string) {
  const requests: IfcSaveWorkerRequest[] = [];
  const replies: IfcSaveResponse[] = [];
  const saveWorker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => {
    const port = startEmittedWorker(workerUrl);
    const post = port.postMessage.bind(port);
    port.postMessage = (message: IfcSaveWorkerRequest, options?: Transferable[] | StructuredSerializeOptions) => {
      requests.push(message);
      if (Array.isArray(options)) post(message, options); else post(message, options);
    };
    port.addEventListener('message', (event: MessageEvent<IfcSaveResponse>) => replies.push(event.data));
    return port;
  } });
  return { saveWorker, requests, replies };
}

async function openingWorkerProof(workerUrl: string) {
  const { saveWorker, requests, replies } = observeWorker(workerUrl);
  const { store } = createAppStoreContext({ ifcSaveCompute: saveWorker.compute, scanIfcForSave: saveWorker.scanIfcForSave });
  const unsubscribe = giveSaveWorkerDocumentBases(store, saveWorker, () => {});
  const tracker = new RecoveryDeltaTracker();
  const unregisterRecovery = registerRecoveryFlush(async () => {
    const state = store.getState();
    await runRecoveryTick(tracker, state.activeDocumentId, state.getOpenDocumentPayloads()
      .map(({ id, payload }) => recoverySourceDocument(id, payload, true)), async source => serializeRecoverySnapshot(source));
  });
  try {
    const { data, bytes } = nativeRenameFixture();
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle('openingsbewijs.ifc', { create: true });
    const writable = await handle.createWritable();
    await writable.write(new Blob([bytes]));
    await writable.close();
    store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
    await store.getState().openOpenedFile({ name: handle.name, content: '', bytes, ref: { kind: 'handle', handle } });
    const { activeDocumentId, ifcSource } = store.getState();
    if (!ifcSource?.foreign || ifcSource.renameProof) throw new Error('Een geopende bron zonder eerder opslagbewijs is nodig.');
    const task = data.tasks[0];
    store.getState().updateTask(task.id, { name: 'Eerste hernoeming via het openingsbewijs' });
    await store.getState().saveFile();
    const scan = requests.find(message => 'scanOpen' in message);
    const binding = requests.find(message => 'bindOpening' in message);
    const rename = requests.find(message => 'rename' in message);
    const firstSave = requests.find(message => 'rename' in message || 'job' in message);
    const placed = new Uint8Array(await (await handle.getFile()).arrayBuffer());
    return {
      activationClaimsScan: Boolean(scan && binding && binding.bindOpening.opening === scan.id
        && binding.bindOpening.document === activeDocumentId && !('bytes' in binding.bindOpening.source)),
      firstSave: firstSave && ('rename' in firstSave ? 'rename' : firstSave.job.kind),
      provenReply: replies.some(message => 'result' in message && message.result.kind === 'merge-rename'),
      documentScoped: Boolean(rename && rename.rename.document === activeDocumentId),
      clean: !store.getState().isDirty,
      savedName: (await readIfcBytes(placed)).tasks.find(value => value.id === task.id)?.name,
    };
  } finally {
    unregisterRecovery();
    unsubscribe();
    saveWorker.dispose();
  }
}

async function checkedWorkerProof(workerUrl: string, document: string, job: Extract<IfcSaveJob, { kind: 'merge' }>, taskId: string) {
  const { saveWorker, requests, replies } = observeWorker(workerUrl);
  const checkedJob = { ...job, checkRename: true, keepRenameCandidate: true } as const;
  try {
    const checked = (await saveWorker.compute(checkedJob, undefined, document)).prepared;
    const main = await onMainThreadWithFixedClock(() => runCheckedMerge(checkedJob, document, new WorkerMirrors()));
    if (!checked || main.kind !== 'merge') throw new Error('Geen uitvoer van de bewaakte IFC-merge.');
    const request = requests[0];
    const reply = replies.find(message => 'result' in message)?.result;
    const candidate = reply?.kind === 'merge' && Boolean(reply.candidate);
    const scoped = {
      document: request && 'job' in request ? request.job.document : undefined,
      checkedRequest: request && 'job' in request && request.job.kind === 'merge' && request.job.checkRename === true,
      candidate,
      bytesEqual: sameBytes(checked.bytes, main.prepared.bytes),
      changed: checked.sha256 !== job.source.sha256,
    };

    const input = checked.source.opened, mainCandidate = main.candidate;
    if (!candidate || !input || !mainCandidate) return { scoped, renamed: null };
    saveWorker.compute.finishRename!(document, checked.source);
    const edit = { id: taskId, name: 'Bewezen hernoeming via de productieworker' };
    const renameInput = { ...input, writeMode: job.input.writeMode,
      tasks: input.tasks.map(task => task.id === taskId ? { ...task, name: edit.name } : task) };
    const renamed = (await saveWorker.compute({ ...checkedJob, source: checked.source, input: renameInput }, undefined, document)).prepared;
    const sentRename = requests.find(message => 'rename' in message);
    const proven = replies.find(message => 'result' in message && message.result.kind === 'merge-rename');
    const mainRename = await onMainThreadWithFixedClock(() => handleIfcSaveRequest({ id: 1,
      rename: { document, source: checked.source, edit, index: mainCandidate },
    }));
    const expected = 'result' in mainRename.response && mainRename.response.result.kind === 'merge-rename' ? mainRename.response.result : undefined;
    return {
      scoped,
      renamed: {
        document: sentRename?.rename.document,
        provenReply: Boolean(proven),
        bytesEqual: Boolean(renamed && expected && sameBytes(renamed.bytes, expected.bytes)),
        name: renamed && (await readIfcBytes(renamed.bytes)).tasks.find(task => task.id === taskId)?.name,
      },
    };
  } finally {
    saveWorker.dispose();
  }
}

function storedEarlyStart(source: IfcSource, taskId: string): string | undefined {
  const index = scanForeignStep(source.bytes);
  const task = index.chunkOf(String(source.stepIds[`task:${taskId}`]));
  return index.argTokens(index.refAt(task, TASK_SLOT.taskTime))?.[TASKTIME_SLOT.earlyStart];
}

async function saveWorkerProof(text: string, coldPlanned = false) {
  // Zoals tests/planning/ifcAppRoute.ts: de flag bruikbaar maken en aanzetten.
  FEATURE_FLAGS.find(f => f.id === 'ifcForeignContent')!.writesNewIfcData = false;
  const { store } = createAppStoreContext();
  store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  await store.getState().openOpenedFile({ name: 'eigen-plus-model.ifc', content: '', bytes: new TextEncoder().encode(text), ref: null });
  const opened = store.getState();
  if (!opened.ifcSource?.foreign) throw new Error('Het bestand opende zonder vreemd deel.');
  // Een echte wijziging in de planning: de eerste gewone taak een dag langer, zodat de merge echt rekent.
  const task = coldPlanned ? opened.tasks.find(t => t.name === 'Taak Halfuur netto')!
    : opened.tasks.find(t => t.childIds.length === 0 && !t.isMilestone)!;
  const derivedStart = coldPlanned ? `'${task.time.earlyStart}:00'` : undefined;
  if (coldPlanned) {
    const stored = storedEarlyStart(opened.ifcSource, task.id);
    if (!opened.ifcSource.buildingModel || opened.ifcSource.sourceSlots?.size || !task.time.earlyStart
      || stored === undefined || stored === derivedStart) {
      throw new Error('De proefbron moet een verouderde afgeleide start zonder bronplaatsingen hebben.');
    }
    opened.updateTask(task.id, { name: 'Hernoemd door de koude opslagworker' });
  } else {
    opened.updateTask(task.id, { time: { ...task.time, durationUnit: 'days', scheduleDuration: task.time.scheduleDuration + 1,
      durationMinutes: undefined } });
  }
  const state = store.getState();
  const job: IfcSaveJob = { kind: 'merge', input: buildWriteIFCInput(state, 'merge'), source: state.ifcSource!,
    ...(coldPlanned ? { checkRename: true } : {}) };

  // De uitgegeven worker zelf, met de vaste klok vóór zijn eigen code: een kleine module die de klok zet en de worker
  // van Vite laadt. Het luisteren telt `started` en de antwoorden, zodat te zien is dat hij zelf rekende.
  const workerUrl = emittedWorkerUrl();
  let started = false, answers = 0;
  const saveWorker = createIfcSaveWorker({ ...(coldPlanned ? { reuseMergeSource: true } : {}), createWorker: () => {
    const port = startEmittedWorker(workerUrl);
    port.addEventListener('message', (event: MessageEvent) => {
      if (typeof event.data === 'object' && event.data && 'started' in event.data) started = true; else answers++;
    });
    return port;
  } });
  let viaWorker: IfcOutput;
  try {
    viaWorker = await saveWorker.compute(job, undefined, state.activeDocumentId);
  } catch (error) {
    throw new Error(String(error));
  } finally { saveWorker.dispose(); }
  const main = await onMainThreadWithFixedClock(() => computeIfcOutputHere(job));
  if (!viaWorker.prepared || !main.prepared) throw new Error('Geen voorbereide merge.');
  return {
    workerUrl, started, answers,
    changed: viaWorker.prepared.sha256 !== state.ifcSource!.sha256,
    worker: { sha256: viaWorker.prepared.sha256, bytes: await hex(viaWorker.prepared.bytes), length: viaWorker.prepared.bytes.length },
    main: { sha256: main.prepared.sha256, bytes: await hex(main.prepared.bytes), length: main.prepared.bytes.length },
    document: state.activeDocumentId,
    checked: coldPlanned ? undefined : await checkedWorkerProof(workerUrl, state.activeDocumentId, job, task.id),
    opening: coldPlanned ? undefined : await onMainThreadWithFixedClock(() => openingWorkerProof(workerUrl)),
    sourceIntact: await hex(state.ifcSource!.bytes) === state.ifcSource!.sha256,
    derivedStart: coldPlanned ? storedEarlyStart(viaWorker.prepared.source, task.id) : undefined,
    expectedDerivedStart: derivedStart,
  };
}

export type SaveWorkerProof = Awaited<ReturnType<typeof saveWorkerProof>>;

Object.assign(window, { saveWorkerProof });
