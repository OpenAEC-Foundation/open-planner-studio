import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkVoltooid } from './checkKit';
import { retainedPerItem } from './heapVasthouden';
import { loadStore } from './ifcAppRoute';
import { installFakeRecoveryIndexedDb } from './fakeRecoveryIndexedDb';
import { createForeignScanHandler, type ForeignScanWorkerRequest, type ForeignScanWorkerResponse } from '@/services/ifc/foreign/foreignScanHandler';
import type { FileRef } from '@/services/fileAccess';
import { createFileAutoSaveController } from '@/services/actualAutosave/fileAutoSave';
import { capturePayload } from '@/state/documentContract';
import type { AppState } from '@/state/appStore';
import { createSnapshot } from '@/state/snapshot';
import { canUndoScheduleShift } from '@/state/scheduleShift';
import type { SchedulingProfile } from '@/types/project';
import type { ImportResult } from '@/services/importTypes';
import { scheduleErrorMessage } from '@/i18n/scheduleErrors';
import { sourceScanPending, untilAllSourcesSettled } from '@/state/documentSource';
import { ifcSaveBlocked } from '@/state/ifcForeignGuard';
import { hasForeignContent } from '@/services/ifc/foreign/ifcSource';
import { registerRecoveryFlush } from '@/services/recovery/recoveryFlush';
import { RecoveryDeltaTracker } from '@/services/recovery/recoveryDelta';
import { runRecoveryTick } from '@/services/recovery/recoverySnapshot';
import { loadRecovery } from '@/services/recovery/recoveryStore';
import { createPendingTextEdits } from '@/state/pendingTextEdits';
import { recoverySourceDocument } from '@/state/recoverySourceDocument';
import { bytesReadFrom } from '@/services/fileAccess/fileStamps';
import { knownTargetContentOfHandle } from '@/services/fileAccess/knownTargetContent';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { installDeterminism } from './ifcPariteitKern';
import { createCloseDocumentDialogActions } from '@/components/layout/DocumentChrome/closeDocumentActions';
import { giveSaveWorkerDocumentBases } from '@/state/saveWorkerBase';
import { readIfcBytesDetailed } from '@/services/ifc/foreign/ifcBytesRoute';
import { builtinLayouts } from '@/components/viewControls/builtinLayouts';
import { HOST_EVENTS, subscribeExtensionEvent } from '@/services/extensionEvents';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { computeReliableResourceLoad } from '@/engine/scheduler/ResourceLoad';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';

const repo = join(dirname(fileURLToPath(import.meta.url)), '../..');
let passed = 0, failed = 0;
const hangs = () => setTimeout(() => {
  console.error('XX  de check hangt: 60 s geen voortgang, een afnemer wacht op een scan die nooit komt');
  process.exit(1);
}, 60_000);
let watchdog = hangs();
function check(name: string, ok: boolean, detail = '') {
  clearTimeout(watchdog);
  watchdog = hangs();
  if (ok) { passed++; console.log(`OK  ${name}`); } else { failed++; console.error(`XX  ${name}${detail ? `: ${detail}` : ''}`); }
}

const FOREIGN = new Uint8Array(readFileSync(join(repo, 'tests/fixtures/ifc-project-owner/vreemde-eerste-eigenaar.ifc')));
const FOREIGN_MARK = 'Auteur van ander programma';
const PLAIN = new Uint8Array(readFileSync(join(repo, 'public/examples/03-kantoorgebouw-zuidas.ifc')));
const text = (bytes: Uint8Array | null) => (bytes ? new TextDecoder().decode(bytes) : '');

interface Box { bytes: Uint8Array | null }
class Handle {
  readonly kind = 'file';
  writes = 0;
  reads = 0;
  lastModified = 1;
  writeGate: Promise<void> | null = null;
  constructor(readonly name: string, readonly box: Box) {}
  async isSameEntry(other: unknown) { return other instanceof Handle && other.box === this.box; }
  async queryPermission() { return 'granted' as PermissionState; }
  async requestPermission() { return 'granted' as PermissionState; }
  async getFile() {
    if (!this.box.bytes) throw new DOMException('weg', 'NotFoundError');
    const file = new File([new Uint8Array(this.box.bytes).buffer], this.name, { lastModified: this.lastModified });
    const read = file.arrayBuffer.bind(file);
    Object.defineProperty(file, 'arrayBuffer', { value: () => { this.reads++; return read(); } });
    return file;
  }
  async createWritable() {
    await this.writeGate;
    const parts: Uint8Array[] = [];
    return {
      write: async (part: Uint8Array | string | Blob) => {
        parts.push(part instanceof Blob ? new Uint8Array(await part.arrayBuffer())
          : typeof part === 'string' ? new TextEncoder().encode(part) : new Uint8Array(part));
      },
      abort: async () => {},
      close: async () => { this.writes++; this.lastModified++; this.box.bytes = new Uint8Array(Buffer.concat(parts)); },
    };
  }
}

type Answer = 'scan' | 'weigering';
interface HeldScan {
  request: ForeignScanWorkerRequest;
  answer: (response: ForeignScanWorkerResponse) => void;
  handle: (request: ForeignScanWorkerRequest) => void;
}
const held: HeldScan[] = [];
let releasing: { answer: Answer; of: (scan: HeldScan) => boolean } | null = null;
let lateArrivalMs: (request: ForeignScanWorkerRequest) => number = () => 0;

function settleScan(scan: HeldScan, answer: Answer): void {
  if (answer === 'weigering') scan.answer({ id: scan.request.id, outcome: { ok: false, reason: 'geen-einde', message: 'proef: de scan weigert' } });
  else scan.handle(scan.request);
}

function arrive(scan: HeldScan): void {
  const release = releasing;
  if (release?.of(scan)) queueMicrotask(() => settleScan(scan, release.answer));
  else held.push(scan);
}

const g = globalThis as unknown as { Worker?: unknown };
g.Worker = function GatedScanWorker() {
  const answer = (response: ForeignScanWorkerResponse) => worker.onmessage?.({ data: response } as MessageEvent<unknown>);
  const handle = createForeignScanHandler(answer);
  const worker = {
    onmessage: null as ((event: MessageEvent<unknown>) => void) | null, onerror: null, onmessageerror: null,
    terminate: () => {},
    postMessage: (request: ForeignScanWorkerRequest) => {
      if (!('open' in request)) {
        queueMicrotask(() => handle(request));
        return;
      }
      queueMicrotask(() => answer({ id: request.id, started: true }));
      const late = lateArrivalMs(request);
      if (late > 0) setTimeout(() => arrive({ request, answer, handle }), late);
      else arrive({ request, answer, handle });
    },
  };
  return worker;
};

const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const within = <T>(work: T | Promise<T>) => Promise.race([work, new Promise<'hangt'>(resolve => setTimeout(() => resolve('hangt'), 1000))]);

async function releaseScans<T>(until: () => Promise<T>, answer: Answer = 'scan', of: (scan: HeldScan) => boolean = () => true): Promise<T> {
  releasing = { answer, of };
  try {
    for (const scan of held.filter(of)) {
      held.splice(held.indexOf(scan), 1);
      settleScan(scan, answer);
    }
    await tick();
    return await until();
  } finally {
    releasing = null;
  }
}

const releaseScansOf = <T>(bytes: Uint8Array, until: () => Promise<T>): Promise<T> =>
  releaseScans(until, 'scan', scan => 'bytes' in scan.request && scan.request.bytes.byteLength === bytes.byteLength);

const { createAppStoreContext } = await loadStore();
installFakeRecoveryIndexedDb();
type Store = ReturnType<typeof createAppStoreContext>['store'];

const landed = (store: Store): Promise<void> => new Promise(resolve => {
  if (!sourceScanPending(store.getState())) { resolve(); return; }
  const stop = store.subscribe(state => {
    if (sourceScanPending(state)) return;
    stop();
    resolve();
  });
});

async function opened(bytes: Uint8Array, name = 'planning.ifc'): Promise<{ store: Store; handle: Handle; ref: FileRef }> {
  const { store } = createAppStoreContext();
  store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  const handle = new Handle(name, { bytes });
  const ref: FileRef = { kind: 'handle', handle: handle as unknown as FileSystemFileHandle };
  await openIn(store, handle, ref);
  return { store, handle, ref };
}

async function openIn(store: Store, handle: Handle, ref: FileRef): Promise<void> {
  await store.getState().openOpenedFile({ name: handle.name, content: '', bytes: handle.box.bytes!, ref });
}

const notices = (store: Store) => store.getState().ui.notifications.map(n => n.messageKey);
const lineDifferences = (a: string, b: string) => {
  const x = a.split('\n'), y = b.split('\n'), out: string[] = [];
  for (let k = 0; k < Math.max(x.length, y.length); k++) if (x[k] !== y[k]) out.push(`regel ${k + 1}: ${x[k] ?? '(geen)'} tegen ${y[k] ?? '(geen)'}`);
  return out.length === 0 ? 'bytes gelijk' : `${out.length} regels verschillen: ${out.slice(0, 5).join(' | ')}`;
};

function filteredReadOf(store: Store, change: (result: ImportResult) => ImportResult): void {
  for (const document of store.getState().documents) {
    const scan = document.sourceScan;
    if (!scan) continue;
    const reopen = scan.reopen;
    Object.defineProperty(scan, 'reopen', { value: (into: AppState, result: ImportResult) => reopen(into, change(result)) });
  }
}

const withTimeModel = (timeModel: string) => (result: ImportResult): ImportResult => ({ ...result, timeModel });

const RealDate = Date;
async function atFixedNow<T>(iso: string, work: () => Promise<T>): Promise<T> {
  const fixed = RealDate.parse(iso);
  class FixedDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(fixed); else super(...(a as [number]));
    }
    static now(): number { return fixed; }
  }
  globalThis.Date = FixedDate as unknown as DateConstructor;
  try {
    return await work();
  } finally {
    globalThis.Date = RealDate;
  }
}

async function atFixedClock<T>(run: () => Promise<T>): Promise<T> {
  const RealDate = Date, fixed = RealDate.UTC(2026, 11, 1, 12);
  globalThis.Date = class extends RealDate {
    constructor(...args: unknown[]) { if (args.length === 0) super(fixed); else super(...(args as [number])); }
    static now(): number { return fixed; }
  } as DateConstructor;
  try { return await run(); } finally { globalThis.Date = RealDate; }
}
async function savedWithRecovery(store: Store): Promise<string[]> {
  const tracker = new RecoveryDeltaTracker();
  const unregister = registerRecoveryFlush(async () => {
    await untilAllSourcesSettled(store.getState);
    const { state, docs } = await store.getState().settledOpenDocuments();
    await runRecoveryTick(tracker, state.activeDocumentId, docs.map(({ id, payload }) => recoverySourceDocument(id, payload, true)));
  });
  const from = store.getState().ui.notifications.map(n => n.id);
  try {
    await store.getState().saveFile();
  } finally {
    unregister();
  }
  return store.getState().ui.notifications.filter(n => !from.includes(n.id)).map(n => n.messageKey);
}
const firstLeaf = (store: Store) => store.getState().tasks.find(task => task.childIds.length === 0)!;
const rename = (store: Store, name: string) => store.getState().updateTask(firstLeaf(store).id, { name });

{
  const { store } = await opened(FOREIGN);
  const s = store.getState();
  check('openen toont de planning voordat de scan klaar is', s.tasks.length > 0 && sourceScanPending(s) && s.ifcSource === null,
    `${s.tasks.length} taken, wachtend ${sourceScanPending(s)}`);
  check('openen hasht het bestand niet vóór de eerste paint: nog geen vingerafdruk', s.knownTargetFingerprint === null);
  check('het wachten zit niet in de undo-snapshot en niet in het document', !('sourceScan' in createSnapshot(s)) && !('sourceScan' in capturePayload(s)));
  const postedAtOpen = held.length;
  await tick();
  await tick();
  check('openen stuurt de bytes pas na de eerste paint naar de scan', postedAtOpen === 0 && held.length === 1, `${postedAtOpen} → ${held.length}`);
  const source = await releaseScans(() => store.getState().ifcSourceOf(store.getState().activeDocumentId));
  const after = store.getState();
  check('na de scan heeft het document zijn bron met vreemd deel, merkteken en openingsbasis',
    hasForeignContent(source) && after.ifcSource === source && !!after.ifcSource?.opened && after.foreignSourceMark?.sha256 === source!.sha256
      && !sourceScanPending(after) && !after.isDirty);
  check('na de scan staat de vingerafdruk van het geopende bestand er', after.knownTargetFingerprint?.sha256 === source!.sha256
    && after.knownTargetFingerprint.byteLength === FOREIGN.byteLength && after.knownTargetFingerprint.origin === 'opened');
}

{
  const g2 = globalThis as { requestIdleCallback?: unknown };
  const idle = g2.requestIdleCallback;
  g2.requestIdleCallback = () => 0;
  try {
    const { store } = await opened(FOREIGN);
    await tick();
    await tick();
    await releaseScans(() => landed(store));
    const s = store.getState();
    check('de bron landt zodra de scan klaar is, ook als de browser geen rustmoment krijgt',
      !sourceScanPending(s) && hasForeignContent(s.ifcSource), `wachtend ${sourceScanPending(s)}`);
  } finally {
    g2.requestIdleCallback = idle;
  }
}

{
  const { store, handle } = await opened(FOREIGN);
  const tracker = new RecoveryDeltaTracker();
  const unregister = registerRecoveryFlush(async () => {
    await untilAllSourcesSettled(store.getState);
    const { state, docs } = await store.getState().settledOpenDocuments();
    await runRecoveryTick(tracker, state.activeDocumentId, docs.map(({ id, payload }) => recoverySourceDocument(id, payload, true)));
  });
  rename(store, 'Bewerkt tijdens de scan');
  const saving = store.getState().saveFile();
  await new Promise(resolve => setTimeout(resolve, 20));
  check('Opslaan tijdens de scan schrijft nog niets', handle.writes === 0, `${handle.writes} keer geschreven`);
  await releaseScans(() => saving);
  check('Opslaan wacht op de scan en houdt het vreemde deel', handle.writes === 1 && text(handle.box.bytes).includes(FOREIGN_MARK)
    && text(handle.box.bytes).includes('Bewerkt tijdens de scan'), `${handle.writes} keer, ${notices(store).join(', ')}`);
  unregister();
}

{
  const { store, handle } = await opened(FOREIGN);
  rename(store, 'Automatisch tijdens de scan');
  store.getState().setAutoSaveToFile(true);
  const autoSave = createFileAutoSaveController({ getState: store.getState, enabled: () => true });
  let rounds = 0;
  const flushing = autoSave.flush().then(() => autoSave.flushModels()).then(() => { rounds++; });
  await new Promise(resolve => setTimeout(resolve, 20));
  check('Automatisch opslaan wacht niet op de scan en schrijft tijdens de scan niets', rounds === 1 && handle.writes === 0
    && text(handle.box.bytes) === text(FOREIGN), `${rounds} rondes, ${handle.writes} keer geschreven`);
  await flushing;
  await releaseScans(() => untilAllSourcesSettled(store.getState));
  await autoSave.flush();
  await autoSave.flushModels();
  check('na de scan is het een document met vreemd deel voor Automatisch opslaan', hasForeignContent(store.getState().ifcSource));
  check('wat Automatisch opslaan na de scan schrijft, houdt het vreemde deel', handle.writes === 0 || text(handle.box.bytes).includes(FOREIGN_MARK),
    `${handle.writes} keer geschreven`);
}

{
  const { store } = await opened(FOREIGN);
  const during = await within(store.getState().settledOpenDocuments());
  check('de herstelronde wacht niet op de scan en neemt het document tijdens de scan niet mee', during !== 'hangt' && during.docs.length === 0,
    during === 'hangt' ? 'de herstelronde wacht' : `${during.docs.length} documenten`);
  await releaseScans(() => untilAllSourcesSettled(store.getState));
  const { docs } = await store.getState().settledOpenDocuments();
  check('de herstelronde krijgt het document na de scan met zijn bron, nooit zonder', docs.length === 1 && hasForeignContent(docs[0].payload.ifcSource));
}

{
  const { store } = await opened(FOREIGN);
  const foreignId = store.getState().activeDocumentId;
  store.getState().newDocument();
  const other = store.getState().activeDocumentId;
  await releaseScans(() => untilAllSourcesSettled(store.getState));
  const sleeping = store.getState().documents.find(d => d.id === foreignId)?.payload;
  check('wisselen tijdens de scan: de bron landt in het slapende document, niet in het actieve',
    hasForeignContent(sleeping?.ifcSource) && store.getState().activeDocumentId === other && store.getState().ifcSource === null
      && !!sleeping?.foreignSourceMark);
  store.getState().switchDocument(foreignId);
  check('terug naar het document: de bron is er', hasForeignContent(store.getState().ifcSource));
}

{
  const { store } = await opened(FOREIGN);
  const foreignId = store.getState().activeDocumentId;
  const copyId = store.getState().duplicateDocument();
  await releaseScans(() => untilAllSourcesSettled(store.getState));
  const original = store.getState().documents.find(d => d.id === foreignId)?.payload;
  check('een kopie tijdens de scan krijgt dezelfde bron als het origineel',
    store.getState().activeDocumentId === copyId && hasForeignContent(store.getState().ifcSource) && hasForeignContent(original?.ifcSource)
      && store.getState().ifcSource === original?.ifcSource);
}

{
  const { store } = await opened(FOREIGN);
  const closing = store.getState().activeDocumentId;
  store.getState().newDocument();
  store.getState().closeDocument(closing);
  const before = notices(store).length;
  await releaseScans(() => new Promise(resolve => setTimeout(resolve, 10)));
  check('sluiten tijdens de scan: geen bron in een ander document en geen melding',
    store.getState().documents.length === 1 && store.getState().ifcSource === null && notices(store).length === before
      && !store.getState().documents.some(d => d.sourceScan));
}

async function downloadsOf(run: () => Promise<unknown>): Promise<string[]> {
  const create = URL.createObjectURL, revoke = URL.revokeObjectURL, downloads: Blob[] = [];
  URL.createObjectURL = blob => { downloads.push(blob as Blob); return 'blob:scan-na-openen'; };
  URL.revokeObjectURL = () => {};
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement: () => ({ href: '', download: '', click: () => {} }), documentElement: {},
  } });
  try {
    await run();
    return await Promise.all(downloads.map(async blob => text(new Uint8Array(await blob.arrayBuffer()))));
  } finally {
    URL.createObjectURL = create; URL.revokeObjectURL = revoke;
    Reflect.deleteProperty(globalThis, 'document');
  }
}

for (const route of ['Nieuw project', 'Het laatste tabblad sluiten'] as const) {
  const { store } = await opened(FOREIGN, 'oud.ifc');
  const waited = sourceScanPending(store.getState());
  if (route === 'Nieuw project') store.getState().newProject();
  else store.getState().closeDocument(store.getState().activeDocumentId);
  const id = store.getState().activeDocumentId;
  const before = notices(store).length;
  await releaseScans(() => untilAllSourcesSettled(store.getState));
  const s = store.getState();
  check(`${route} in hetzelfde tabblad tijdens de scan: het nieuwe project krijgt niets van het oude bestand`,
    waited && s.activeDocumentId === id && s.documents.length === 1 && s.ifcSource === null && s.foreignSourceMark === null
      && s.knownTargetFingerprint === null && !sourceScanPending(s) && notices(store).length === before,
    `wachtend ${waited}, bron ${s.ifcSource?.foreign}, merkteken ${!!s.foreignSourceMark}, vingerafdruk ${!!s.knownTargetFingerprint}, ${notices(store).slice(before).join(', ')}`);
  const written = await downloadsOf(() => store.getState().saveFile());
  check(`${route} tijdens de scan, daarna Opslaan: een schoon eigen bestand zonder het vreemde deel`,
    written.length === 1 && written[0].includes('IFCPROJECT') && !written[0].includes(FOREIGN_MARK),
    `${written.length} downloads, ${notices(store).slice(before).join(', ')}`);
}

{
  const { store } = await opened(FOREIGN);
  const original = firstLeaf(store).name;
  rename(store, 'Vóór de scan bewerkt');
  await releaseScans(() => untilAllSourcesSettled(store.getState));
  const source = store.getState().ifcSource;
  store.getState().undo();
  check('ongedaan maken na de scan houdt de bron en zet de bewerking terug',
    firstLeaf(store).name === original && store.getState().ifcSource === source && hasForeignContent(source));
  store.getState().redo();
  check('opnieuw doen houdt de bron', firstLeaf(store).name === 'Vóór de scan bewerkt' && store.getState().ifcSource === source);
}

{
  const { store } = await opened(FOREIGN);
  const original = firstLeaf(store).name;
  rename(store, 'Teruggezet tijdens de scan');
  store.getState().undo();
  await releaseScans(() => untilAllSourcesSettled(store.getState));
  check('ongedaan maken tijdens de scan: daarna komt de bron toch', firstLeaf(store).name === original && hasForeignContent(store.getState().ifcSource));
}

{
  const { store, handle, ref } = await opened(FOREIGN);
  await openIn(store, handle, ref);
  check('hetzelfde bestand opnieuw openen tijdens de scan opent geen tweede tabblad',
    store.getState().documents.length === 1 && store.getState().documents.filter(d => d.sourceScan).length === 1);
  await releaseScans(() => untilAllSourcesSettled(store.getState));
  check('daarna heeft het ene tabblad zijn bron', hasForeignContent(store.getState().ifcSource));
}

{
  const { store, handle } = await opened(FOREIGN);
  rename(store, 'Bewerkt vóór de mislukte scan');
  await releaseScans(() => untilAllSourcesSettled(store.getState), 'weigering');
  const s = store.getState();
  const refusal = store.getState().ui.notifications.find(n => n.messageKey === 'notifications.ifcForeignOpenUnsafe');
  check('een mislukte scan na openen geeft de melding van een geweigerd openen, met de regel dat de planning open blijft',
    refusal?.detailLines?.some(line => line.messageKey === 'notifications.ifcForeignScanAfterOpen') === true, notices(store).join(', '));
  check('het document blijft open met de bewerking, zonder bron, en Opslaan naar de bron is geblokkeerd',
    firstLeaf(store).name === 'Bewerkt vóór de mislukte scan' && s.ifcSource === null && s.foreignSourceMark?.sourceMissing === true
      && ifcSaveBlocked(s) && s.isDirty);
  await store.getState().saveFile();
  check('Ctrl+S na de mislukte scan schrijft niet over de bron en meldt de ontbrekende bron',
    handle.writes === 0 && notices(store).includes('notifications.ifcForeignSourceMissing'), notices(store).join(', '));
}

{
  const { store, handle } = await opened(PLAIN, 'eigen.ifc');
  check('ook een eigen bestand opent voordat de scan klaar is', sourceScanPending(store.getState()));
  rename(store, 'Eigen bestand bewerkt');
  const saving = store.getState().saveFile();
  await releaseScans(() => saving);
  const s = store.getState();
  check('een eigen bestand zonder vreemd deel houdt na de scan geen bron vast en slaat op',
    s.ifcSource === null && s.foreignSourceMark === null && handle.writes === 1
      && text(handle.box.bytes).includes('Eigen bestand bewerkt'));
}

const pause = () => new Promise(resolve => setTimeout(resolve, 20));

for (const action of ['Opslaan als', 'Exporteren'] as const) {
  const { store } = await opened(FOREIGN);
  rename(store, `${action} tijdens de scan`);
  const create = URL.createObjectURL, revoke = URL.revokeObjectURL, downloads: Blob[] = [];
  URL.createObjectURL = blob => { downloads.push(blob as Blob); return 'blob:scan-na-openen'; };
  URL.revokeObjectURL = () => {};
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement: () => ({ href: '', download: '', click: () => {} }), documentElement: {},
  } });
  try {
    let done = false;
    const running = (action === 'Opslaan als' ? store.getState().saveFileAs() : store.getState().exportAs('ifc')).then(() => { done = true; });
    await pause();
    check(`${action} wacht op de scan`, !done && downloads.length === 0, `${downloads.length} keer geschreven`);
    await releaseScans(() => running);
    const written = downloads.length === 1 ? text(new Uint8Array(await downloads[0].arrayBuffer())) : '';
    check(`${action} na de scan schrijft de planning met het vreemde deel`,
      written.includes(FOREIGN_MARK) && written.includes(`${action} tijdens de scan`), `${downloads.length} downloads, ${notices(store).join(', ')}`);
  } finally {
    URL.createObjectURL = create; URL.revokeObjectURL = revoke;
    Reflect.deleteProperty(globalThis, 'document');
  }
}

for (const action of ['Opslaan', 'Opslaan als', 'Exporteren'] as const) {
  const { store, handle: a } = await opened(FOREIGN, 'a.ifc');
  const aId = store.getState().activeDocumentId;
  rename(store, `${action}: bewerking in A`);
  const b = new Handle('b.ifc', { bytes: PLAIN });
  await openIn(store, b, { kind: 'handle', handle: b as unknown as FileSystemFileHandle });
  const bId = store.getState().activeDocumentId;
  rename(store, `${action}: bewerking in B`);
  lateArrivalMs = request => 'bytes' in request && request.bytes.byteLength === PLAIN.byteLength ? 50 : 0;
  store.getState().switchDocument(aId);
  const create = URL.createObjectURL, revoke = URL.revokeObjectURL, downloads: Blob[] = [];
  URL.createObjectURL = blob => { downloads.push(blob as Blob); return 'blob:scan-na-openen'; };
  URL.revokeObjectURL = () => {};
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement: () => ({ href: '', download: '', click: () => {} }), documentElement: {},
  } });
  try {
    const before = notices(store).length;
    const running = action === 'Opslaan' ? store.getState().saveFile()
      : action === 'Opslaan als' ? store.getState().saveFileAs() : store.getState().exportAs('ifc');
    await pause();
    store.getState().switchDocument(bId);
    await releaseScans(async () => {
      await running;
      await untilAllSourcesSettled(store.getState);
    });
    const downloaded = await Promise.all(downloads.map(async blob => text(new Uint8Array(await blob.arrayBuffer()))));
    check(`${action} op A, tijdens de scan naar B gewisseld: B wordt niet geschreven, A niet stil, met een melding`,
      b.writes === 0 && a.writes === 0 && !downloaded.some(written => written.includes(`${action}: bewerking in B`))
        && store.getState().activeDocumentId === bId && notices(store).length > before,
      `A ${a.writes}, B ${b.writes} keer, ${downloads.length} downloads, ${notices(store).slice(before).join(', ')}`);
  } finally {
    lateArrivalMs = () => 0;
    URL.createObjectURL = create; URL.revokeObjectURL = revoke;
    Reflect.deleteProperty(globalThis, 'document');
  }
}

{
  const frames: FrameRequestCallback[] = [];
  const g3 = globalThis as { requestAnimationFrame?: unknown };
  g3.requestAnimationFrame = (callback: FrameRequestCallback) => frames.push(callback);
  try {
    const { store } = createAppStoreContext();
    store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
    const seeded: string[] = [];
    const stop = giveSaveWorkerDocumentBases(store, {
      seed: id => { seeded.push(id); }, warmIfcx: () => {}, forget: () => {}, generation: 0, onMergeRetired: () => () => {},
    }, run => { setTimeout(run, 0); });
    const handle = new Handle('volgorde.ifc', { bytes: PLAIN });
    await openIn(store, handle, { kind: 'handle', handle: handle as unknown as FileSystemFileHandle });
    const early = await within(store.getState().settledOpenDocuments());
    for (let turn = 0; turn < 10; turn++) await tick();
    const beforeFrame = held.length;
    const seededBeforeFrame = seeded.length;
    for (const frame of frames.splice(0)) frame(0);
    await releaseScans(() => landed(store));
    const { docs } = await store.getState().settledOpenDocuments();
    for (let turn = 0; turn < 10 && seeded.length === 0; turn++) await tick();
    stop();
    check('achtergrondwerk (basis van de opslagworker, herstelronde) start de scan niet vóór de eerste paint; daarna volgen ze de scan',
      beforeFrame === 0 && seededBeforeFrame === 0 && early !== 'hangt' && early.docs.length === 0 && docs.length === 1 && seeded.includes(store.getState().activeDocumentId)
        && !sourceScanPending(store.getState()),
      `vóór de paint ${beforeFrame} scans, ${seededBeforeFrame} basissen; daarna ${seeded.length} basissen`);
  } finally {
    delete g3.requestAnimationFrame;
  }
}

{
  const frames: FrameRequestCallback[] = [];
  const g5 = globalThis as { requestAnimationFrame?: unknown };
  g5.requestAnimationFrame = (callback: FrameRequestCallback) => frames.push(callback);
  try {
    const heldBefore = held.length;
    const { store } = await opened(PLAIN, 'origineel.ifc');
    const original = store.getState().activeDocumentId;
    const copyId = store.getState().duplicateDocument();
    store.getState().addTask({ name: 'Bewerking in de kopie' });
    const closed = store.getState().closeDocument(original);
    for (const frame of frames.splice(0)) frame(0);
    for (let turn = 0; turn < 10 && held.length === heldBefore; turn++) await tick();
    const posted = held.length - heldBefore;
    await releaseScans(() => within(landed(store)));
    const { docs } = store.getState().settledOpenDocuments();
    const copy = docs.find(doc => doc.id === copyId);
    check('sluit het origineel vóór de eerste paint, dan start de scan toch voor de kopie die hem draagt, en gaat de gewijzigde kopie mee in het herstel',
      closed && posted === 1 && !sourceScanPending(store.getState(), copyId) && copy?.payload.isDirty === true,
      `gesloten ${closed}, ${posted} scans gestart, kopie wacht ${sourceScanPending(store.getState(), copyId)}, in herstel ${!!copy}`);
  } finally {
    delete g5.requestAnimationFrame;
  }
}

{
  const loose = new TextEncoder().encode(text(PLAIN).replace(/ENDSEC;\s*END-ISO-10303-21;\s*$/, `#90001=IFCPROPERTYSINGLEVALUE('Author',$,IFCLABEL('Alternate author'),$);
#90002=IFCPROPERTYSET('0Losse0instellingen0000',$,'OPS_ProjectSettings',$,(#90001));
ENDSEC;
END-ISO-10303-21;
`));
  const waiting = await readIfcBytesDetailed(loose, {}, { createWorker: () => null });
  const { store } = await opened(loose, 'losse-instellingen.ifc');
  await releaseScans(() => untilAllSourcesSettled(store.getState));
  const after = store.getState();
  check('een losse OPS_ProjectSettings die de scan weglaat: na de scan toont het document wat de wachtende route toont',
    after.project.author === waiting.result.project.author && after.project.author !== 'Alternate author' && hasForeignContent(after.ifcSource)
      && !after.isDirty && !notices(store).includes('notifications.ifcForeignOpenUnsafe'),
    `${after.project.author} tegen ${waiting.result.project.author}`);
  const { store: edited, handle: editedHandle } = await opened(loose, 'losse-instellingen-bewerkt.ifc');
  rename(edited, 'Bewerkt vóór de herlezing');
  edited.getState().setProject({ name: 'Eigen projectnaam' });
  await releaseScans(() => untilAllSourcesSettled(edited.getState));
  const kept = edited.getState();
  check('dezelfde file, bewerkt vóór de scan klaar is: de bewerkingen blijven, de rest komt uit de gefilterde lezing, met bron en zonder melding',
    firstLeaf(edited).name === 'Bewerkt vóór de herlezing' && kept.project.name === 'Eigen projectnaam'
      && kept.project.author === waiting.result.project.author && hasForeignContent(kept.ifcSource) && kept.foreignSourceMark?.sourceMissing !== true && kept.isDirty
      && !notices(edited).some(key => key === 'notifications.ifcForeignOpenUnsafe' || key === 'notifications.ifcForeignRereadConflict'),
    `${kept.project.name}, ${kept.project.author}, bron ${!!kept.ifcSource}, ${notices(edited).join(', ')}`);
  edited.getState().undo();
  const undoneName = edited.getState().project.name;
  edited.getState().undo();
  check('die bewerkingen zijn daarna gewone stappen in ongedaan maken, op de gefilterde lezing',
    undoneName !== 'Eigen projectnaam' && firstLeaf(edited).name !== 'Bewerkt vóór de herlezing'
      && edited.getState().project.author === waiting.result.project.author, `${undoneName}, ${firstLeaf(edited).name}`);
  edited.getState().redo();
  edited.getState().redo();
  const editedSaved = await savedWithRecovery(edited);
  check('en Opslaan schrijft naar het eigen bestand, zonder weigering',
    editedHandle.writes === 1 && text(editedHandle.box.bytes).includes('Eigen projectnaam')
      && text(editedHandle.box.bytes).includes('0Losse0instellingen0000'),
    `${editedHandle.writes} keer, ${editedSaved.join(', ')}`);

  const LOOSE_PROFILE = `#90003=IFCPROPERTYSINGLEVALUE('SchedulingProfile',$,IFCTEXT('{"baseId":"p6","id":"p6"}'),$);
#90004=IFCPROPERTYSET('0Losse0rekenprofiel00000',$,'OPS_SchedulingProfile',$,(#90003));
`;
  const looseProfiled = new TextEncoder().encode(text(loose).replace(/ENDSEC;\s*END-ISO-10303-21;\s*$/, `${LOOSE_PROFILE}ENDSEC;
END-ISO-10303-21;
`));
  const profileOf = (store: Store) => JSON.stringify(store.getState().project.schedulingProfile ?? null);
  const looseWaiting = JSON.stringify((await readIfcBytesDetailed(looseProfiled, {}, { createWorker: () => null })).result.project.schedulingProfile ?? null);
  const { store: looseOpened, handle: looseHandle } = await opened(looseProfiled, 'los-rekenprofiel-genegeerd.ifc');
  const looseAtOpen = profileOf(looseOpened);
  looseOpened.getState().setProject({ name: 'Naast een los profiel' });
  await releaseScans(() => untilAllSourcesSettled(looseOpened.getState));
  const looseSaved = await savedWithRecovery(looseOpened);
  const looseOut = text(looseHandle.box.bytes).split('\n');
  check('een losse OPS_SchedulingProfile aan geen enkel object: de eerste lezing leest haar niet, net als de gefilterde lezing, en Opslaan neemt haar ongewijzigd mee',
    looseAtOpen === 'null' && looseWaiting === 'null' && profileOf(looseOpened) === 'null' && !looseOpened.getState().scheduleStale
      && hasForeignContent(looseOpened.getState().ifcSource) && !notices(looseOpened).includes('notifications.ifcForeignRereadConflict')
      && looseHandle.writes === 1 && LOOSE_PROFILE.trim().split('\n').every(line => looseOut.filter(out => out === line).length === 1),
    `${looseAtOpen} → ${profileOf(looseOpened)}, wachtend ${looseWaiting}, ${looseHandle.writes} keer, ${looseSaved.join(', ')}`);

  const P6: SchedulingProfile = { baseId: 'p6', id: 'p6', name: '', overrides: {} };
  const withProfile = (result: ImportResult): ImportResult => ({ ...result, project: { ...result.project, schedulingProfile: P6 } });
  const filteredProfile = JSON.stringify(P6);
  const { store: profileOpened } = await opened(looseProfiled, 'los-rekenprofiel.ifc');
  filteredReadOf(profileOpened, withProfile);
  const openedProfile = profileOf(profileOpened);
  await releaseScans(() => untilAllSourcesSettled(profileOpened.getState));
  check('een OPS_SchedulingProfile die de gefilterde lezing anders leest: de eerste lezing leest haar, na de scan staat het rekenprofiel van de gefilterde lezing',
    openedProfile !== filteredProfile && profileOf(profileOpened) === filteredProfile && hasForeignContent(profileOpened.getState().ifcSource),
    `${openedProfile} → ${profileOf(profileOpened)}, gefilterd ${filteredProfile}`);

  const { store: renamedProject, handle: renamedHandle } = await opened(looseProfiled, 'los-rekenprofiel-naam.ifc');
  filteredReadOf(renamedProject, withProfile);
  renamedProject.getState().setProject({ name: 'Eigen naam naast het profiel' });
  await releaseScans(() => untilAllSourcesSettled(renamedProject.getState));
  const renamedAfter = renamedProject.getState();
  const renamedSaved = await savedWithRecovery(renamedProject);
  const { store: renamedReopened } = await opened(renamedHandle.box.bytes!, 'los-rekenprofiel-naam-terug.ifc');
  await releaseScans(() => untilAllSourcesSettled(renamedReopened.getState));
  check('dezelfde file, vóór de scan de projectnaam bewerkt: de naam blijft, het rekenprofiel komt uit de gefilterde lezing, de berekening is verouderd, en Opslaan en heropenen houden beide',
    renamedAfter.project.name === 'Eigen naam naast het profiel' && profileOf(renamedProject) === filteredProfile && renamedAfter.scheduleStale
      && hasForeignContent(renamedAfter.ifcSource) && !notices(renamedProject).includes('notifications.ifcForeignRereadConflict')
      && renamedHandle.writes === 1 && renamedReopened.getState().project.name === 'Eigen naam naast het profiel' && renamedReopened.getState().project.schedulingProfile?.id === P6.id,
    `${renamedAfter.project.name}, ${profileOf(renamedProject)}, verouderd ${renamedAfter.scheduleStale}, ${renamedHandle.writes} keer, ${renamedSaved.join(', ')}`);

  const { store: clashing } = await opened(looseProfiled, 'los-rekenprofiel-botsing.ifc');
  filteredReadOf(clashing, withProfile);
  const ownProfile: SchedulingProfile = { baseId: 'msproject', id: 'msproject', name: '', overrides: {} };
  clashing.getState().setProject({ schedulingProfile: ownProfile });
  await releaseScans(() => untilAllSourcesSettled(clashing.getState));
  const clash = clashing.getState();
  check('dezelfde file, vóór de scan precies het veld bewerkt dat de gefilterde lezing anders leest: de bewerking blijft, geen bron, en de melding zegt waarom',
    profileOf(clashing) === JSON.stringify(ownProfile) && clash.ifcSource === null && ifcSaveBlocked(clash)
      && notices(clashing).includes('notifications.ifcForeignRereadConflict') && !notices(clashing).includes('notifications.ifcForeignOpenUnsafe'),
    `${profileOf(clashing)}, bron ${!!clash.ifcSource}, ${notices(clashing).join(', ')}`);

  const typing = createPendingTextEdits();
  const { store: focused } = createAppStoreContext({ pendingTextEdits: typing });
  focused.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  const focusedHandle = new Handle('losse-instellingen-invoer.ifc', { bytes: loose });
  await openIn(focused, focusedHandle, { kind: 'handle', handle: focusedHandle as unknown as FileSystemFileHandle });
  const assignment = focused.getState().assignments[0];
  const initial = assignment.unitsPerDay;
  const typed = initial + 4;
  const release = typing.register({
    commit: () => focused.getState().updateAssignment(assignment.id, { unitsPerDay: typed }),
    release: () => release(),
  });
  const cleanBefore = !focused.getState().isDirty;
  await releaseScans(() => untilAllSourcesSettled(focused.getState));
  const typedAfter = focused.getState();
  const kept1 = typedAfter.assignments.find(a => a.id === assignment.id)?.unitsPerDay;
  check('een toewijzing die nog in het invoerveld staat als de scan herleest: de invoer blijft, het document is gewijzigd, met bron en zonder melding',
    cleanBefore && kept1 === typed && typedAfter.isDirty && hasForeignContent(typedAfter.ifcSource) && typedAfter.foreignSourceMark?.sourceMissing !== true
      && !notices(focused).some(key => key === 'notifications.ifcForeignOpenUnsafe' || key === 'notifications.ifcForeignRereadConflict'),
    `${initial} → ${kept1}, gewijzigd ${typedAfter.isDirty}, bron ${!!typedAfter.ifcSource}, ${notices(focused).join(', ')}`);
  focused.getState().undo();
  check('die invoer is één stap in ongedaan maken', focused.getState().assignments.find(a => a.id === assignment.id)?.unitsPerDay === initial);

  const untimed = new TextEncoder().encode(text(loose).replace(/#557=IFCPROPERTYSINGLEVALUE\('ModifiedAt'[^\n]*\n/, '').replace('#556,#557,#558', '#556,#558'));
  const { store: untimedStore, handle: untimedHandle } = await opened(untimed, 'zonder-wijzigdatum.ifc');
  untimedStore.getState().setProject({ name: 'Hernoemd zonder wijzigdatum' });
  await releaseScans(() => untilAllSourcesSettled(untimedStore.getState));
  const untimedSaved = await savedWithRecovery(untimedStore);
  check('een bestand zonder ModifiedAt, de projectnaam bewerkt vóór de scan: geen botsing op de gegenereerde wijzigdatum, met bron, en Opslaan schrijft de naam',
    untimedStore.getState().project.name === 'Hernoemd zonder wijzigdatum' && hasForeignContent(untimedStore.getState().ifcSource)
      && !notices(untimedStore).includes('notifications.ifcForeignRereadConflict') && untimedHandle.writes === 1
      && text(untimedHandle.box.bytes).includes('Hernoemd zonder wijzigdatum'),
    `${untimedHandle.writes} keer, ${untimedSaved.join(', ')}; ${notices(untimedStore).join(', ')}`);

  const lengthen = (store: Store) => {
    const task = store.getState().tasks.find(item => item.name === 'Set up site')!;
    store.getState().updateTask(task.id, { time: { ...task.time, durationUnit: 'days', scheduleDuration: task.time.scheduleDuration + 5 } });
  };
  const finishes = (store: Store) => JSON.stringify(store.getState().tasks.map(task => [task.time.scheduleStart, task.time.scheduleFinish]));
  const moreCapacity = (result: ImportResult): ImportResult => ({
    ...result, resources: result.resources.map(resource => ({ ...resource, maxUnits: resource.maxUnits + 11 })),
  });
  const capacities = (store: Store) => JSON.stringify(store.getState().resources.map(resource => resource.maxUnits));
  const { store: shifted } = await opened(looseProfiled, 'f5-rapport-voor-de-scan.ifc');
  filteredReadOf(shifted, result => withProfile(moreCapacity(result)));
  const openedCapacities = capacities(shifted);
  lengthen(shifted);
  const beforeF5 = finishes(shifted);
  shifted.getState().recalculate();
  const reported = shifted.getState().scheduleShift?.report.tasks.length ?? 0;
  await releaseScans(() => untilAllSourcesSettled(shifted.getState));
  const offered = canUndoScheduleShift(shifted.getState());
  shifted.getState().undoScheduleShift();
  const { store: shiftedControl } = await opened(looseProfiled, 'f5-rapport-na-de-scan.ifc');
  filteredReadOf(shiftedControl, result => withProfile(moreCapacity(result)));
  await releaseScans(() => untilAllSourcesSettled(shiftedControl.getState));
  lengthen(shiftedControl);
  shiftedControl.getState().recalculate();
  const controlOffered = canUndoScheduleShift(shiftedControl.getState());
  shiftedControl.getState().undoScheduleShift();
  check('F5 met een verschuivingsrapport vóór de scan, de gefilterde lezing met een ander rekenprofiel: na de scan biedt het rapport nog Ongedaan maken aan, en dat zet de datums terug zoals na dezelfde stappen na de scan',
    reported > 0 && offered && controlOffered && finishes(shifted) === beforeF5 && finishes(shifted) === finishes(shiftedControl)
      && hasForeignContent(shifted.getState().ifcSource),
    `${reported} verschoven, aangeboden ${offered}/${controlOffered}, terug ${finishes(shifted) === beforeF5}, gelijk ${finishes(shifted) === finishes(shiftedControl)}`);
  const restoredLoad = (store: Store) => JSON.stringify(store.getState().resourceLoadResult);
  const directLoad = (store: Store) => {
    const s = store.getState();
    return JSON.stringify(computeReliableResourceLoad(s.cpmResult, s.resources, s.assignments, s.tasks, s.calendar, s.calendars,
      effectiveSchedulingOptions(s.project), s.project.statusDate));
  };
  check('en de gefilterde lezing met een andere resourcecapaciteit: dat Ongedaan maken zet de capaciteit terug zoals na dezelfde stappen na de scan, met de resourcebelasting van een directe berekening op de teruggezette stand',
    capacities(shifted) !== openedCapacities && capacities(shifted) === capacities(shiftedControl)
      && !!shifted.getState().resourceLoadResult && restoredLoad(shifted) === directLoad(shifted),
    `capaciteit ${openedCapacities} → ${capacities(shifted)}, na de scan ${capacities(shiftedControl)}; belasting gelijk aan directe berekening ${restoredLoad(shifted) === directLoad(shifted)}, controle ${restoredLoad(shiftedControl) === directLoad(shiftedControl)}`);

  const directHours = (store: Store) => JSON.stringify((JSON.parse(directLoad(store)) as { hours?: unknown } | null)?.hours ?? null);
  const settledCounting = async (label: string, edit: (store: Store) => void) => {
    const { store } = await opened(loose, `belasting-${label}.ifc`);
    edit(store);
    const original = CalendarEngine.prototype.effectiveBandsOn;
    let calls = 0;
    CalendarEngine.prototype.effectiveBandsOn = function (date) { calls++; return original.call(this, date); };
    try {
      await releaseScans(() => untilAllSourcesSettled(store.getState));
    } finally {
      CalendarEngine.prototype.effectiveBandsOn = original;
    }
    const s = store.getState();
    return {
      calls, published: JSON.stringify(s.resourceLoadResult?.hours ?? null), direct: directHours(store),
      source: hasForeignContent(s.ifcSource), conflict: notices(store).includes('notifications.ifcForeignRereadConflict'),
      duration: s.tasks.find(task => task.name === 'Set up site')?.time.scheduleDuration,
    };
  };
  const untouchedLoad = await settledCounting('onaangeroerd', () => {});
  const renamedLoad = await settledCounting('hernoemd', store => rename(store, 'Hernoemd vóór de scan'));
  const lengthenedLoad = await settledCounting('verlengd', (store) => {
    const task = store.getState().tasks.find(item => item.name === 'Set up site')!;
    store.getState().updateTask(task.id, { time: { ...task.time, durationUnit: 'days', scheduleDuration: 33 } });
  });
  check('Set up site vóór de scan van 8 naar 33 dagen: na de scan staan de resource-uren van een directe berekening op het document zoals het dan is',
    lengthenedLoad.duration === 33 && lengthenedLoad.published === lengthenedLoad.direct && lengthenedLoad.published.includes(':2160')
      && lengthenedLoad.source && !lengthenedLoad.conflict,
    JSON.stringify(lengthenedLoad));
  check('een taaknaam vóór de scan bewerkt: de belasting van de gefilterde lezing blijft, zonder extra berekening',
    renamedLoad.calls === untouchedLoad.calls && lengthenedLoad.calls > untouchedLoad.calls && renamedLoad.published === renamedLoad.direct
      && renamedLoad.published === untouchedLoad.published && renamedLoad.source && !renamedLoad.conflict,
    `kalenderaanroepen ${untouchedLoad.calls} onaangeroerd, ${renamedLoad.calls} hernoemd, ${lengthenedLoad.calls} verlengd`);

  const cyclic = new TextEncoder().encode(text(loose).replace(/ENDSEC;\s*END-ISO-10303-21;\s*$/, `#90005=IFCRELSEQUENCE('0Lus0terug0000000000000',#6,$,$,#54,#52,$,.FINISH_START.,$);
ENDSEC;
END-ISO-10303-21;
`));
  const { store: twice } = createAppStoreContext();
  twice.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  for (const name of ['kring-een.ifc', 'kring-twee.ifc']) {
    const handle = new Handle(name, { bytes: cyclic });
    await openIn(twice, handle, { kind: 'handle', handle: handle as unknown as FileSystemFileHandle });
  }
  const failures = () => twice.getState().ui.notifications.filter(n => n.messageKey === 'notifications.scheduleFailed').map(n => n.count);
  const failedAtOpen = JSON.stringify(failures());
  await releaseScans(() => untilAllSourcesSettled(twice.getState));
  check('hetzelfde kringbestand twee keer geopend: de rekenfout die het openen al telde, telt het herlezen niet nog eens',
    failedAtOpen === JSON.stringify([2]) && JSON.stringify(failures()) === failedAtOpen
      && twice.getState().documents.every(document => !document.sourceScan),
    `bij openen ${failedAtOpen}, na de scan ${JSON.stringify(failures())}`);

  const { store: renamedCycle } = await opened(cyclic, 'kring-andere-naam.ifc');
  const cycleOf = (store: Store) => store.getState().cpmResult?.errorInfo?.cycleNames ?? [];
  const [inCycle] = cycleOf(renamedCycle);
  filteredReadOf(renamedCycle, result => ({
    ...result, tasks: result.tasks.map(task => (task.name === inCycle ? { ...task, name: `${inCycle} (gefilterd)` } : task)),
  }));
  await releaseScans(() => untilAllSourcesSettled(renamedCycle.getState));
  const shownPath = renamedCycle.getState().ui.notifications.find(n => n.messageKey === 'notifications.scheduleFailed')?.detailParams?.path;
  const solvedPath = renamedCycle.getState().cpmResult?.errorInfo ? scheduleErrorMessage(renamedCycle.getState().cpmResult!.errorInfo!).params.path : '';
  check('een kringbestand waarvan de gefilterde lezing een taak in de kring anders noemt: na de scan noemt de rekenfout de kring zoals de berekening hem nu ziet',
    !!inCycle && cycleOf(renamedCycle).includes(`${inCycle} (gefilterd)`) && shownPath === solvedPath,
    `melding ${shownPath}; berekening ${solvedPath}`);

  const GROUP_SETTINGS = `#90010=IFCGROUP('0Losse0groep0000000000',#6,'Groep',$,$);
#90011=IFCPROPERTYSINGLEVALUE('CreatedAt',$,IFCTEXT('2001-01-01T00:00:00.000Z'),$);
#90012=IFCPROPERTYSINGLEVALUE('ModifiedAt',$,IFCTEXT('2001-01-02T00:00:00.000Z'),$);
#90013=IFCPROPERTYSET('0Losse0groepinstelling',#6,'OPS_ProjectSettings',$,(#90011,#90012));
#90014=IFCRELDEFINESBYPROPERTIES('0Losse0groeprelatie000',#6,$,$,(#90010),#90013);
`;
  const stamped = new TextEncoder().encode(text(PLAIN).replace('#556,#557,#558', '#558')
    .replace(/ENDSEC;\s*END-ISO-10303-21;\s*$/, `${GROUP_SETTINGS}ENDSEC;
END-ISO-10303-21;
`));
  const stampsAfterSave = (settledFirst: boolean) => atFixedNow('2026-12-07T08:00:00.000Z', async () => {
    const { store, handle } = await opened(stamped, `tijdstempel-uit-groep${settledFirst ? '-na-de-scan' : ''}.ifc`);
    const openedStamps = `${store.getState().project.createdAt} ${store.getState().project.modifiedAt}`;
    if (settledFirst) {
      await releaseScans(() => untilAllSourcesSettled(store.getState));
    }
    store.getState().setProject({ name: 'Hernoemd naast de groep' });
    if (!settledFirst) {
      await releaseScans(() => untilAllSourcesSettled(store.getState));
    }
    const saved = await savedWithRecovery(store);
    const { store: reopened } = await opened(handle.box.bytes!, `tijdstempel-uit-groep-terug${settledFirst ? '-na-de-scan' : ''}.ifc`);
    await releaseScans(() => untilAllSourcesSettled(reopened.getState));
    const out = text(handle.box.bytes).split('\n');
    return {
      openedStamps, writes: handle.writes, saved: saved.join(', '), conflict: notices(store).includes('notifications.ifcForeignRereadConflict'),
      source: hasForeignContent(store.getState().ifcSource),
      group: GROUP_SETTINGS.trim().split('\n').every(line => out.filter(written => written === line).length === 1),
      written: [['CreatedAt', store.getState().project.createdAt], ['ModifiedAt', store.getState().project.modifiedAt]]
        .map(([name, value]) => out.filter(line => line.includes(`IFCPROPERTYSINGLEVALUE('${name}',$,IFCTEXT('${value}')`)).length).join(' '),
      stamps: `${reopened.getState().project.createdAt} ${reopened.getState().project.modifiedAt}`, name: reopened.getState().project.name,
    };
  });
  const stampDuring = await stampsAfterSave(false);
  const stampAfter = await stampsAfterSave(true);
  const stampWaiting = await atFixedNow('2026-12-07T08:00:00.000Z', async () => (await readIfcBytesDetailed(stamped, {}, { createWorker: () => null })).result.project.createdAt);
  check('CreatedAt en ModifiedAt alleen in een OPS_ProjectSettings aan een losse groep, de projectnaam bewerkt vóór de scan: de eerste lezing leest de groep niet, geen botsing, met bron, Opslaan schrijft de tijden van de planner bij het project en de groep ongewijzigd, en heropenen geeft dezelfde tijden als na de scan',
    stampDuring.openedStamps === `${stampWaiting} ${stampWaiting}` && stampAfter.openedStamps === stampDuring.openedStamps
      && stampDuring.group && stampAfter.group && stampDuring.written === '1 1' && stampAfter.written === '1 1'
      && !stampDuring.conflict && stampDuring.source && stampDuring.writes === 1
      && stampDuring.stamps === stampAfter.stamps && stampDuring.stamps.startsWith(`${stampWaiting} `) && stampDuring.name === 'Hernoemd naast de groep'
      && stampAfter.writes === 1,
    `vóór de scan ${JSON.stringify(stampDuring)}; na de scan ${JSON.stringify(stampAfter)}; wachtende lezing ${stampWaiting}`);
}

{
  const COUNCIL = new Uint8Array(readFileSync(join(repo, 'tests/fixtures/ifc-foreign/council/r7sol-vreemd-lid-bij-notitie.ifc')));
  const waiting = await readIfcBytesDetailed(COUNCIL, {}, { createWorker: () => null });
  const { store, handle } = await opened(COUNCIL, 'r7sol.ifc');
  const asleepId = store.getState().activeDocumentId;
  store.getState().newDocument();
  const otherId = store.getState().activeDocumentId;
  await releaseScans(() => untilAllSourcesSettled(store.getState));
  const asleep = store.getState().documents.find(d => d.id === asleepId)?.payload;
  check('herlezen terwijl het document in een ander tabblad slaapt: de gefilterde lezing landt in dat document, met bron en zonder melding',
    hasForeignContent(waiting.result.ifcSource) && hasForeignContent(asleep?.ifcSource) && asleep?.foreignSourceMark?.sourceMissing !== true
      && asleep?.isDirty === false && store.getState().activeDocumentId === otherId && store.getState().ifcSource === null
      && JSON.stringify(asleep?.project) === JSON.stringify({ ...waiting.result.project, companyId: undefined, companyName: undefined })
      && !notices(store).includes('notifications.ifcForeignOpenUnsafe'),
    `bron ${asleep?.ifcSource?.foreign}, ontbreekt ${asleep?.foreignSourceMark?.sourceMissing}, ${notices(store).join(', ')}`);
  store.getState().switchDocument(asleepId);
  rename(store, 'Na het herlezen in de slaap');
  const before = notices(store).length;
  await store.getState().saveFile();
  const { store: awake, handle: awakeHandle } = await opened(COUNCIL, 'r7sol-wakker.ifc');
  await releaseScans(() => untilAllSourcesSettled(awake.getState));
  rename(awake, 'Na het herlezen in de slaap');
  const awakeBefore = notices(awake).length;
  await awake.getState().saveFile();
  const outcome = (written: number, after: string[]) => `${written} keer: ${after.join(', ')}`;
  const slept = outcome(handle.writes, notices(store).slice(before));
  const stayed = outcome(awakeHandle.writes, notices(awake).slice(awakeBefore));
  check('terug naar dat document en Opslaan: geen weigering om een ontbrekende bron, hetzelfde als zonder tabwissel',
    !slept.includes('notifications.ifcForeignSourceMissing') && slept === stayed && text(handle.box.bytes) === text(awakeHandle.box.bytes),
    `na de tabwissel ${slept}; zonder tabwissel ${stayed}`);
  const legacy = new TextEncoder().encode(text(COUNCIL).replace("IFCLABEL('MINUTES-1')", "IFCLABEL('MINUTES-0')")
    .replace("'2027-03-11T07:00:00','2027-03-17T16:00:00'", "'2027-03-12T07:00:00','2027-03-18T16:00:00'"));
  const historyOf = (state: AppState, id: string) => state.historyEvents
    .filter(event => event.deltas.some(delta => delta.kind === 'document-data' && delta.documentId === id)).map(event => `${event.state}:${event.label}`);
  const { store: sleeper } = await opened(legacy, 'r7sol-oud.ifc');
  const sleeperId = sleeper.getState().activeDocumentId;
  sleeper.getState().newDocument();
  await releaseScans(() => untilAllSourcesSettled(sleeper.getState));
  const { store: waker } = await opened(legacy, 'r7sol-oud-wakker.ifc');
  await releaseScans(() => untilAllSourcesSettled(waker.getState));
  const sleptHistory = historyOf(sleeper.getState(), sleeperId);
  const awakeHistory = historyOf(waker.getState(), waker.getState().activeDocumentId);
  check('een oud bestand herlezen in de slaap houdt de omzetting naar minuten in de geschiedenis, net als in het actieve tabblad',
    sleptHistory.length > 0 && JSON.stringify(sleptHistory) === JSON.stringify(awakeHistory),
    `in de slaap ${sleptHistory.join(', ')}; actief ${awakeHistory.join(', ')}`);
  const { store: moved } = await opened(COUNCIL, 'r7sol-verplaatst.ifc');
  moved.getState().setFilePath('elders.ifc');
  await releaseScans(() => untilAllSourcesSettled(moved.getState));
  check('een ander doel vóór de scan klaar is: de gefilterde lezing en haar bron gaan niet mee naar dat andere doel',
    moved.getState().filePath === 'elders.ifc' && !hasForeignContent(moved.getState().ifcSource), `bron ${!!moved.getState().ifcSource}`);
  const conversionNotices = notices(waker).filter(key => key === 'notifications.minuteModelConverted').length;
  check('dezelfde omzetting die het openen al meldde, meldt het herlezen niet nog eens', conversionNotices === 1, `${conversionNotices} meldingen`);

  const { store: grown } = await opened(COUNCIL, 'r7sol-taak-erbij.ifc');
  grown.getState().addTask({ name: 'Taak vóór de scan' });
  const toldData = new Map<string, unknown>();
  const hostListeners = [HOST_EVENTS.projectLoaded, HOST_EVENTS.scheduleCalculated]
    .map(event => subscribeExtensionEvent(event, (data: unknown) => { toldData.set(event, data); }));
  await releaseScans(() => untilAllSourcesSettled(grown.getState));
  for (const stop of hostListeners) stop();
  const grownState = grown.getState();
  const loaded = toldData.get(HOST_EVENTS.projectLoaded) as { tasks: number; sequences: number; resources: number } | undefined;
  const calculated = toldData.get(HOST_EVENTS.scheduleCalculated) as { criticalTasks: number; hasError: boolean } | undefined;
  check('een taak toegevoegd vóór de scan: hosts horen de taken, relaties, resources en kritieke taken van het document zoals het na de scan is',
    grownState.tasks.some(task => task.name === 'Taak vóór de scan') && loaded?.tasks === grownState.tasks.length
      && loaded.sequences === grownState.sequences.length && loaded.resources === grownState.resources.length
      && calculated?.criticalTasks === grownState.tasks.filter(task => task.time.isCritical).length && calculated.hasError === !!grownState.cpmResult?.error,
    `${JSON.stringify(loaded)}, ${JSON.stringify(calculated)}; document ${grownState.tasks.length} taken`);

  const duplicated = async (settledFirst: boolean, bytes = COUNCIL, label = 'r7sol-kopie', edit = (store: Store) => store.getState().setProject({ name: 'Bewerkt in de kopie' })) => {
    const { store, handle } = await opened(bytes, `${label}${settledFirst ? '-na-de-scan' : ''}.ifc`);
    const originalId = store.getState().activeDocumentId;
    if (settledFirst) {
      await releaseScans(() => untilAllSourcesSettled(store.getState));
    }
    const copyId = store.getState().duplicateDocument();
    const copyOfCopyId = store.getState().duplicateDocument();
    store.getState().switchDocument(copyId);
    await atFixedClock(async () => edit(store));
    if (!settledFirst) {
      await releaseScans(() => untilAllSourcesSettled(store.getState));
    }
    const state = store.getState();
    const original = state.documents.find(d => d.id === originalId)?.payload;
    const copyOfCopy = state.documents.find(d => d.id === copyOfCopyId)?.payload;
    const sources = [state.ifcSource, original?.ifcSource, copyOfCopy?.ifcSource].map(source => hasForeignContent(source)).join(' ');
    const missing = [state.foreignSourceMark, original?.foreignSourceMark, copyOfCopy?.foreignSourceMark].map(mark => mark?.sourceMissing === true).join(' ');
    const names = [state.project.name, original?.project.name, copyOfCopy?.project.name].join(' | ');
    const shown = notices(store).length;
    const copyWritten = await atFixedClock(() => downloadsOf(() => store.getState().saveFileAs()));
    const copySaved = notices(store).slice(shown);
    store.getState().switchDocument(originalId);
    await atFixedClock(async () => store.getState().setProject({ name: 'Bewerkt in het origineel' }));
    const originalSaved = await atFixedClock(() => savedWithRecovery(store));
    return {
      onCopy: state.activeDocumentId === copyId, sources, missing, names, all: notices(store),
      copy: `${copyWritten.length} downloads: ${copySaved.join(', ')}`, original: `${handle.writes} keer: ${originalSaved.join(', ')}`,
      written: `${copyWritten.join('')}|${text(handle.box.bytes)}`,
    };
  };
  const sameAsAfterScan = (duringScan: Awaited<ReturnType<typeof duplicated>>, afterScan: Awaited<ReturnType<typeof duplicated>>, copy: string) =>
    duringScan.copy === copy && duringScan.onCopy && duringScan.sources === 'true true true' && duringScan.missing === 'false false false' && duringScan.names === afterScan.names
      && !duringScan.all.some(key => key === 'notifications.ifcForeignOpenUnsafe' || key === 'notifications.ifcForeignRereadConflict')
      && duringScan.copy === afterScan.copy && duringScan.original === afterScan.original && duringScan.written === afterScan.written;
  const differences = (duringScan: Awaited<ReturnType<typeof duplicated>>, afterScan: Awaited<ReturnType<typeof duplicated>>) =>
    `bron ${duringScan.sources}, ontbreekt ${duringScan.missing}; namen ${duringScan.names} tegen ${afterScan.names}; kopie ${duringScan.copy} tegen ${afterScan.copy}; origineel ${duringScan.original} tegen ${afterScan.original}; ${duringScan.all.join(', ')}`;
  const duringScan = await duplicated(false);
  const afterScan = await duplicated(true);
  check('een kopie en een kopie daarvan tijdens een scan die herleest: alle tabbladen houden hun bron, en Opslaan als in de kopie en Opslaan in het origineel doen hetzelfde als bij een kopie na de scan',
    sameAsAfterScan(duringScan, afterScan, '1 downloads: notifications.savedViaDownload'), differences(duringScan, afterScan));

  const twoProjects = new TextEncoder().encode(text(PLAIN).replace('DATA;\n', `DATA;
#90030=IFCPROJECT('0Ander0project00000000',$,'Unrelated title',$,$,$,$,$,$);
`));
  const taskInCopy = (store: Store) => rename(store, 'Bewerkt in de kopie');
  const titledDuring = await duplicated(false, twoProjects, 'ander-project-kopie', taskInCopy);
  const titledAfter = await duplicated(true, twoProjects, 'ander-project-kopie', taskInCopy);
  check('een los IfcProject vóór het eigen project, een kopie en een kopie daarvan zonder eigen naam tijdens de scan: de kopieën heten zoals bij een kopie na de scan, en alle tabbladen houden hun bron',
    titledDuring.names.includes('(variant 2)') && !titledDuring.names.includes('Unrelated title') && sameAsAfterScan(titledDuring, titledAfter, '0 downloads: notifications.ifcForeignMergeRefused'),
    differences(titledDuring, titledAfter));

  const twoCopies = async (settledFirst: boolean) => {
    const { store } = await opened(twoProjects, `ander-project-twee-kopieen${settledFirst ? '-na-de-scan' : ''}.ifc`);
    if (settledFirst) {
      await releaseScans(() => untilAllSourcesSettled(store.getState));
    }
    const first = store.getState().duplicateDocument();
    const second = store.getState().duplicateDocument();
    if (!settledFirst) {
      await releaseScans(() => untilAllSourcesSettled(store.getState));
    }
    const state = store.getState();
    const nameOf = (id: string) => (id === state.activeDocumentId ? state.project.name : state.documents.find(d => d.id === id)?.payload?.project.name);
    const sources = state.documents.map(d => hasForeignContent(d.id === state.activeDocumentId ? state.ifcSource : d.payload?.ifcSource)).join(' ');
    return { onSecond: state.activeDocumentId === second, names: `${nameOf(first)} | ${nameOf(second)}`, sources };
  };
  const copiesDuring = await twoCopies(false);
  const copiesAfter = await twoCopies(true);
  check('twee kopieën achter elkaar tijdens de scan, zonder van tabblad te wisselen: de variantnummers volgen de volgorde waarin de kopieën ontstonden, zoals na de scan',
    copiesDuring.onSecond && copiesDuring.names === copiesAfter.names && /\(variant 2\) \| .*\(variant 3\)$/.test(copiesDuring.names)
      && !copiesDuring.names.includes('Unrelated title') && copiesDuring.sources === 'true true true',
    `tijdens ${JSON.stringify(copiesDuring)}; na ${JSON.stringify(copiesAfter)}`);
}

{
  const COUNCIL = new Uint8Array(readFileSync(join(repo, 'tests/fixtures/ifc-foreign/council/r7sol-vreemd-lid-bij-notitie.ifc')));
  const legacy = new TextEncoder().encode(text(COUNCIL).replace("IFCLABEL('MINUTES-1')", "IFCLABEL('MINUTES-0')")
    .replace("'2027-03-11T07:00:00','2027-03-17T16:00:00'", "'2027-03-12T07:00:00','2027-03-18T16:00:00'"));
  const stakeholder = (store: Store) => JSON.stringify(store.getState().tasks.find(task => task.name === 'Stakeholder management')?.time ?? null);
  for (const steps of [['undo'], ['undo', 'redo']] as const) {
    const { store, handle } = await opened(legacy, `oud-${steps.join('-')}.ifc`);
    const converted = stakeholder(store);
    for (const step of steps) store.getState()[step]();
    const before = stakeholder(store);
    await releaseScans(() => untilAllSourcesSettled(store.getState));
    const after = stakeholder(store);
    const undone = steps.length === 1;
    check(`oud bestand, ${steps.join(' en ')} van de omzetting naar minuten vóór de scan klaar is: na de scan staan de datums zoals de gebruiker ze zag, met bron en zonder melding`,
      after === before && (undone ? before !== converted && before.includes('2027-03-12') : before === converted)
        && hasForeignContent(store.getState().ifcSource) && store.getState().foreignSourceMark?.sourceMissing !== true
        && !notices(store).some(key => key === 'notifications.ifcForeignOpenUnsafe' || key === 'notifications.ifcForeignRereadConflict'),
      `vóór ${before}; na ${after}; omgezet ${converted}; bron ${!!store.getState().ifcSource}, ${notices(store).join(', ')}`);
    store.getState()[undone ? 'redo' : 'undo']();
    const stepped = stakeholder(store);
    store.getState()[undone ? 'undo' : 'redo']();
    check(`oud bestand, ${steps.join(' en ')} vóór de scan: daarna werken ongedaan maken en opnieuw nog op dezelfde datums`,
      (undone ? stepped === converted : stepped !== converted && stepped.includes('2027-03-12')) && stakeholder(store) === before,
      `stap ${stepped}; terug ${stakeholder(store)}`);
    const saved = await atFixedClock(() => savedWithRecovery(store));
    const { store: control, handle: controlHandle } = await opened(legacy, `oud-${steps.join('-')}-na-de-scan.ifc`);
    await releaseScans(() => untilAllSourcesSettled(control.getState));
    for (const step of steps) control.getState()[step]();
    const controlSaved = await atFixedClock(() => savedWithRecovery(control));
    check(`oud bestand, ${steps.join(' en ')} vóór de scan: Opslaan doet daarna hetzelfde als na dezelfde stappen na de scan, zonder ontbrekende bron`,
      handle.writes === controlHandle.writes && JSON.stringify(saved) === JSON.stringify(controlSaved) && (undone || handle.writes === 1)
        && !saved.includes('notifications.ifcForeignSourceMissing') && text(handle.box.bytes) === text(controlHandle.box.bytes),
      `${handle.writes} keer, ${saved.join(', ')}; na de scan ${controlHandle.writes} keer, ${controlSaved.join(', ')}; ${lineDifferences(text(handle.box.bytes), text(controlHandle.box.bytes))}`);
  }

  {
    const { store, handle } = await opened(legacy, 'oud-f5-zoals-opgeslagen.ifc');
    store.getState().undo();
    const recorded = stakeholder(store);
    const asRecorded = store.getState().datesAsRecorded;
    store.getState().recalculate();
    const calculated = stakeholder(store);
    await releaseScans(() => untilAllSourcesSettled(store.getState));
    const after = stakeholder(store);
    check('oud bestand, F5 op de datums zoals opgeslagen vóór de scan: na de scan staat de berekening, met bron en zonder melding',
      asRecorded && recorded.includes('2027-03-12') && calculated !== recorded && after === calculated
        && hasForeignContent(store.getState().ifcSource) && store.getState().foreignSourceMark?.sourceMissing !== true
        && !notices(store).some(key => key === 'notifications.ifcForeignOpenUnsafe' || key === 'notifications.ifcForeignRereadConflict'),
      `zoals opgeslagen ${asRecorded} ${recorded}; berekend ${calculated}; na ${after}; bron ${!!store.getState().ifcSource}, ${notices(store).join(', ')}`);
    const saved = await savedWithRecovery(store);
    store.getState().undo();
    const back = stakeholder(store);
    const { store: control, handle: controlHandle } = await opened(legacy, 'oud-f5-na-de-scan.ifc');
    await releaseScans(() => untilAllSourcesSettled(control.getState));
    control.getState().undo();
    control.getState().recalculate();
    const controlSaved = await savedWithRecovery(control);
    check('Opslaan schrijft daarna hetzelfde als na dezelfde stappen na de scan, en ongedaan maken zet de datums zoals opgeslagen terug',
      back === recorded && handle.writes === 1 && controlHandle.writes === 1 && JSON.stringify(saved) === JSON.stringify(controlSaved)
        && text(handle.box.bytes) === text(controlHandle.box.bytes),
      `terug ${back}; ${handle.writes} keer, ${saved.join(', ')}; na de scan ${controlHandle.writes} keer, ${controlSaved.join(', ')}`);
  }

  {
    const shadowed = new TextEncoder().encode(text(legacy).replace('DATA;\n', `DATA;
#90001=IFCPROPERTYSINGLEVALUE('TimeModel',$,IFCLABEL('MINUTES-1'),$);
#90002=IFCPROPERTYSET('0Losse0tijdmodel00000000',#6,'OPS_Project',$,(#90001));
`));
    const [layout] = builtinLayouts(key => key);
    const looseIgnored = await opened(shadowed, 'schaduw-los-genegeerd.ifc');
    const ignoredAtOpen = notices(looseIgnored.store).includes('notifications.minuteModelConverted');
    await releaseScans(() => untilAllSourcesSettled(looseIgnored.store.getState));
    check('een losse OPS_Project-pset met MINUTES-1 naast de eigen MINUTES-0: beide lezingen lezen het eigen tijdmodel, de omzetting komt bij openen en het herlezen meldt haar niet nog eens',
      ignoredAtOpen && notices(looseIgnored.store).filter(key => key === 'notifications.minuteModelConverted').length === 1
        && hasForeignContent(looseIgnored.store.getState().ifcSource) && !notices(looseIgnored.store).includes('notifications.ifcForeignRereadConflict'),
      notices(looseIgnored.store).join(', '));
    for (const edited of [false, true]) {
      const { store, handle } = await opened(shadowed, `schaduw-ongedaan${edited ? '-bewerkt' : ''}.ifc`);
      filteredReadOf(store, withTimeModel('MINUTES-1'));
      const offered = notices(store).includes('notifications.minuteModelConverted') && store.getState().historyEvents.length > 0;
      if (edited) {
        store.getState().applyLayout(layout);
        store.getState().undo();
      }
      store.getState().undo();
      await releaseScans(() => untilAllSourcesSettled(store.getState));
      const settledDates = stakeholder(store);
      if (edited) store.getState().redo();
      const redone = store.getState().view.group.length > 0;
      const saved = await savedWithRecovery(store);
      const { store: control, handle: controlHandle } = await opened(shadowed, `schaduw-ongedaan${edited ? '-bewerkt' : ''}-na-de-scan.ifc`);
      filteredReadOf(control, withTimeModel('MINUTES-1'));
      await releaseScans(() => untilAllSourcesSettled(control.getState));
      const controlDates = stakeholder(control);
      if (edited) {
        control.getState().applyLayout(layout);
        control.getState().undo();
        control.getState().redo();
      }
      const controlSaved = await savedWithRecovery(control);
      check(`eigen MINUTES-0 die de gefilterde lezing als MINUTES-1 leest, de omzetting van het openen ongedaan vóór de scan${edited ? ' na een ongedane layout' : ''}: na de scan staat het document zoals de gefilterde lezing het leest${edited ? ', Opnieuw zet de layout terug' : ''} en Opslaan schrijft hetzelfde als na de scan`,
        offered && settledDates === controlDates && redone === edited && (control.getState().view.group.length > 0) === edited
          && hasForeignContent(store.getState().ifcSource) && store.getState().foreignSourceMark?.sourceMissing !== true
          && !notices(store).includes('notifications.ifcForeignRereadConflict')
          && handle.writes === 1 && controlHandle.writes === 1 && JSON.stringify(saved) === JSON.stringify(controlSaved)
          && text(handle.box.bytes) === text(controlHandle.box.bytes),
        `omzetting aangeboden ${offered}; datums ${settledDates} tegen ${controlDates}; ${redone}; ${handle.writes} keer, ${saved.join(', ')}; na de scan ${controlHandle.writes} keer, ${controlSaved.join(', ')}`);
    }
  }

  {
    const { store } = await opened(legacy, 'bewerkt-en-terug.ifc');
    const dirtyAtOpen = store.getState().isDirty;
    const original = firstLeaf(store).name;
    rename(store, 'Bewerkt en ongedaan vóór de scan');
    store.getState().undo();
    await releaseScans(() => untilAllSourcesSettled(store.getState));
    const back = firstLeaf(store).name;
    store.getState().redo();
    check('een bewerking die vóór de scan ongedaan werd: na de scan zet Opnieuw haar terug, en het document heeft zijn bron',
      dirtyAtOpen && back === original && firstLeaf(store).name === 'Bewerkt en ongedaan vóór de scan'
        && hasForeignContent(store.getState().ifcSource) && store.getState().foreignSourceMark?.sourceMissing !== true,
      `${back} → ${firstLeaf(store).name}, bron ${!!store.getState().ifcSource}`);
  }

  {
    const { store } = await opened(legacy, 'oud-f5-na-openen.ifc');
    const historyAtOpen = store.getState().historyEvents.map(event => `${event.id}:${event.state}`).join(' ');
    store.getState().recalculate();
    const traced = store.getState().cpmResult;
    await releaseScans(() => untilAllSourcesSettled(store.getState));
    const after = store.getState();
    check('oud bestand, F5 na openen vóór de scan (geen stap in de geschiedenis): na de scan staat het resultaat van die F5 er nog, met bron',
      historyAtOpen === after.historyEvents.map(event => `${event.id}:${event.state}`).join(' ') && !!traced?.dateDriverByTaskId
        && !!after.cpmResult?.dateDriverByTaskId && hasForeignContent(after.ifcSource),
      `spoor vóór ${!!traced?.dateDriverByTaskId}, na ${!!after.cpmResult?.dateDriverByTaskId}, bron ${!!after.ifcSource}`);
  }

  {
    const layered = new TextEncoder().encode(text(COUNCIL).replace("'2027-03-11T07:00:00','2027-03-17T16:00:00'", "'2027-03-12T07:00:00','2027-03-18T16:00:00'")
      .replace('DATA;\n', `DATA;
#90001=IFCPROPERTYSINGLEVALUE('TimeModel',$,IFCLABEL('MINUTES-0'),$);
#90002=IFCPROPERTYSET('0Losse0tijdmodel00000000',#6,'OPS_Project',$,(#90001));
`));
    const openedLayered = async (name: string) => {
      const route = await opened(layered, name);
      filteredReadOf(route.store, withTimeModel('MINUTES-0'));
      return route;
    };
    const [resourceDiagram] = builtinLayouts(key => key);
    const grouped = (store: Store) => store.getState().view.group.length > 0;
    for (const asleep of [false, true]) {
      const { store } = await openedLayered(`tijdmodel-los-${asleep ? 'slaap' : 'actief'}.ifc`);
      const id = store.getState().activeDocumentId;
      const openedDates = stakeholder(store);
      const atOpen = store.getState().historyEvents.filter(event => event.deltas.some(delta => delta.kind === 'document-data')).length;
      store.getState().applyLayout(resourceDiagram);
      if (asleep) store.getState().newDocument();
      const converted = () => notices(store).filter(key => key === 'notifications.minuteModelConverted').length;
      const convertedAtOpen = converted();
      const told: string[] = [];
      const listeners = [HOST_EVENTS.projectLoaded, HOST_EVENTS.scheduleCalculated].map(event => {
        const listener = () => { told.push(event); };
        return subscribeExtensionEvent(event, listener);
      });
      await releaseScans(() => untilAllSourcesSettled(store.getState));
      for (const stop of listeners) stop();
      check(`dezelfde file (${asleep ? 'slapend' : 'actief'}): het herlezen meldt de nieuwe omzetting één keer${asleep ? '' : ' en vertelt hosts en extensies één keer dat het document geladen en berekend is'}`,
        convertedAtOpen === 0 && converted() === 1
          && JSON.stringify(told.sort()) === JSON.stringify(asleep ? [] : [HOST_EVENTS.projectLoaded, HOST_EVENTS.scheduleCalculated].sort()),
        `omzetting bij openen ${convertedAtOpen}, na de scan ${converted()}; ${told.join(', ')}`);
      if (asleep) store.getState().switchDocument(id);
      const settled = stakeholder(store);
      store.getState().undo();
      const firstUndo = { grouped: grouped(store), dates: stakeholder(store) };
      store.getState().undo();
      const secondUndo = stakeholder(store);
      store.getState().redo();
      store.getState().redo();
      check(`eigen MINUTES-1 die de gefilterde lezing als MINUTES-0 leest (${asleep ? 'slapend' : 'actief'}): de omzetting van de gefilterde lezing staat op de plek van het openen, de eerste Ctrl+Z neemt de layout terug, de tweede de omzetting`,
        atOpen === 0 && openedDates === settled && settled.includes('2027-03-11') && !firstUndo.grouped && firstUndo.dates === settled
          && secondUndo.includes('2027-03-12') && grouped(store) && stakeholder(store) === settled && hasForeignContent(store.getState().ifcSource),
        `open ${openedDates}; na de scan ${settled}; eerste undo ${JSON.stringify(firstUndo)}; tweede ${secondUndo}; ${store.getState().historyEvents.map(event => `${event.sequence}:${event.state}:${event.label}`).join(' ')}`);
    }
    const [first, second] = builtinLayouts(key => key);
    const documentEvents = (store: Store) => {
      const id = store.getState().activeDocumentId;
      return store.getState().historyEvents
        .filter(event => event.deltas.some(delta => delta.kind !== 'grid-preference' && delta.documentId === id))
        .map(event => `${event.state}:${event.label}`);
    };
    const alternate = (store: Store) => {
      for (let turn = 0; turn < 100; turn++) store.getState().applyLayout(turn % 2 === 0 ? first : second);
    };
    const { store: busy } = await openedLayered('tijdmodel-los-honderd-layouts.ifc');
    alternate(busy);
    await releaseScans(() => untilAllSourcesSettled(busy.getState));
    const { store: busyControl } = await openedLayered('tijdmodel-los-honderd-layouts-na-de-scan.ifc');
    await releaseScans(() => untilAllSourcesSettled(busyControl.getState));
    alternate(busyControl);
    check('honderd layoutwissels vóór de scan: na de scan houdt de geschiedenis zich aan dezelfde grens als na dezelfde wissels na de scan',
      documentEvents(busy).length <= 100 && JSON.stringify(documentEvents(busy)) === JSON.stringify(documentEvents(busyControl)),
      `${documentEvents(busy).length} stappen tegen ${documentEvents(busyControl).length}`);
    const { store } = await openedLayered('tijdmodel-los-layout-terug.ifc');
    store.getState().applyLayout(resourceDiagram);
    store.getState().undo();
    await releaseScans(() => untilAllSourcesSettled(store.getState));
    const before = grouped(store);
    store.getState().redo();
    check('dezelfde file, de layout vóór de scan ongedaan gemaakt: na de scan zet Opnieuw de layout terug',
      !before && grouped(store) && stakeholder(store).includes('2027-03-11'),
      `vóór ${before}, na ${grouped(store)}; ${store.getState().historyEvents.map(event => `${event.sequence}:${event.state}:${event.label}`).join(' ')}`);
  }

  for (const asleep of [false, true]) {
    const { store } = await opened(COUNCIL, `autosave-${asleep ? 'slaap' : 'actief'}.ifc`);
    const id = store.getState().activeDocumentId;
    store.getState().setAutoSaveToFile(true);
    const chosen = store.getState().tasks.find(task => task.name === 'Stakeholder management')!.id;
    store.getState().selectTask(chosen);
    if (asleep) store.getState().newDocument();
    await releaseScans(() => untilAllSourcesSettled(store.getState));
    if (asleep) store.getState().switchDocument(id);
    const s = store.getState();
    check(`herlezen na de scan in het ${asleep ? 'slapende' : 'actieve'} tabblad: Automatisch opslaan naar bestand en de selectie blijven aan, de bron is er`,
      s.activeDocumentId === id && s.autoSaveToFile && s.selectedTaskIds.includes(chosen) && hasForeignContent(s.ifcSource)
        && s.foreignSourceMark?.sourceMissing !== true && !notices(store).includes('notifications.ifcForeignOpenUnsafe'),
      `automatisch ${s.autoSaveToFile}, selectie ${s.selectedTaskIds.join(',')}, bron ${!!s.ifcSource}, ${notices(store).join(', ')}`);
  }

  {
    const { store } = await opened(FOREIGN, 'wacht-voor-nieuw.ifc');
    let done = false;
    const waiting = untilAllSourcesSettled(store.getState).then(() => { done = true; });
    for (let turn = 0; turn < 5 && held.length === 0; turn++) await tick();
    const posted = held.length;
    store.getState().newProject();
    for (let turn = 0; turn < 5 && !done; turn++) await tick();
    check('een herstelwacht die vóór Nieuw project begon, stopt zodra het tabblad zijn scan laat vallen, ook als de worker nog niet antwoordde',
      posted === 1 && done && held.length === 1 && !sourceScanPending(store.getState()), `gepost ${posted}, klaar ${done}, wachtend ${held.length}`);
    await releaseScans(() => waiting);
    const s = store.getState();
    check('het late antwoord van die scan landt niet in het nieuwe project', s.ifcSource === null && s.tasks.length === 0 && s.foreignSourceMark === null,
      `${s.tasks.length} taken, bron ${!!s.ifcSource}`);
  }
}

{
  const { store } = await opened(FOREIGN, 'herstel-a.ifc');
  await releaseScans(() => untilAllSourcesSettled(store.getState));
  rename(store, 'Herstel: bewerking in A');
  const aId = store.getState().activeDocumentId;
  const tracker = new RecoveryDeltaTracker();
  const round = async () => {
    const { state, docs } = await store.getState().settledOpenDocuments();
    const saved = await runRecoveryTick(tracker, state.activeDocumentId, docs.map(({ id, payload }) => recoverySourceDocument(id, payload, true)));
    return { saved, ids: docs.map(doc => doc.id) };
  };
  const frames: FrameRequestCallback[] = [];
  const g4 = globalThis as { requestAnimationFrame?: unknown };
  g4.requestAnimationFrame = (callback: FrameRequestCallback) => frames.push(callback);
  try {
    const b = new Handle('herstel-b.ifc', { bytes: PLAIN });
    await openIn(store, b, { kind: 'handle', handle: b as unknown as FileSystemFileHandle });
    const bId = store.getState().activeDocumentId;
    for (let turn = 0; turn < 5; turn++) await tick();
    const first = await within(round());
    const stored = first === 'hangt' ? null : (await loadRecovery()).docs.find(doc => doc.id === aId);
    check('een scan die op zijn eerste frame wacht (verborgen tabblad), houdt het herstel van een ander gewijzigd document niet op',
      first !== 'hangt' && first.saved && first.ids.includes(aId) && !first.ids.includes(bId) && sourceScanPending(store.getState(), bId)
        && frames.length > 0 && held.length === 0 && JSON.stringify(stored ?? null).includes('Herstel: bewerking in A'),
      first === 'hangt' ? 'de herstelronde hangt' : `opgeslagen ${first.saved}, documenten ${first.ids.length}, frames ${frames.length}, scans ${held.length}`);
    store.getState().newProject();
    const dropped = await within(untilAllSourcesSettled(store.getState).then(round));
    check('Nieuw project laat de wachtende scan vallen: geen wachten blijft hangen, de volgende herstelronde neemt het nieuwe project mee',
      dropped !== 'hangt' && dropped.ids.includes(bId) && dropped.ids.includes(aId) && !store.getState().documents.some(d => d.sourceScan),
      dropped === 'hangt' ? 'het wachten hangt' : `documenten ${dropped.ids.length}`);
    const c = new Handle('herstel-c.ifc', { bytes: FOREIGN });
    await openIn(store, c, { kind: 'handle', handle: c as unknown as FileSystemFileHandle });
    const cId = store.getState().activeDocumentId;
    const flushing = untilAllSourcesSettled(store.getState).then(round);
    const flushed = await releaseScans(() => within(flushing));
    check('een expliciete herstelronde (updater, opslaan) start de scan zelf en wacht niet op een frame',
      flushed !== 'hangt' && flushed.ids.includes(cId) && hasForeignContent(store.getState().ifcSource),
      flushed === 'hangt' ? 'de expliciete ronde hangt' : `documenten ${flushed.ids.length}`);
  } finally {
    delete g4.requestAnimationFrame;
    frames.splice(0);
  }
}

{
  const waiting = await readIfcBytesDetailed(PLAIN, {}, { createWorker: () => null });
  const { store } = createAppStoreContext();
  store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  const handle = new Handle('mcp-gewoon.ifc', { bytes: PLAIN });
  store.getState().openAsDocument(waiting.result, { name: handle.name, ref: { kind: 'handle', handle: handle as unknown as FileSystemFileHandle } });
  const known = store.getState().knownTargetFingerprint;
  check('een volledige lezing (MCP-import) geeft de vingerafdruk ook het bewijs van één geldige STEP, zoals de uitgestelde scan',
    waiting.result.ifcSource?.singleValidStep === true && known?.origin === 'opened' && known.plainStep === true, JSON.stringify(known));
}

{
  const { createMcpContext } = await import('@/services/mcp/context');
  const { createMcpTransactions } = await import('@/state/runtime/createMcpTransactions');
  const { fileTools, fileToolDeps } = await import('@/services/mcp/tools/fileTools');
  const context = createAppStoreContext();
  const store = context.store;
  store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  const handle = new Handle('mcp.ifc', { bytes: FOREIGN });
  await openIn(store, handle, { kind: 'handle', handle: handle as unknown as FileSystemFileHandle });
  rename(store, 'Via MCP tijdens de scan');
  let written = '';
  const oldFs = fileToolDeps.getFs;
  fileToolDeps.getFs = async () => ({
    homeDir: async () => '/home/proef', exists: async () => false,
    stat: async () => { throw new Error('bestaat niet'); },
    scanTarget: async () => null,
    writeTextFile: async (_path: string, content: string) => { written = content; },
    writeNewUserBytes: async (_path: string, bytes: Uint8Array) => { written = text(bytes); },
    readTextFile: async () => '', readFile: async () => new Uint8Array(),
  });
  try {
    let done = false;
    const exporting = Promise.resolve(fileTools.find(t => t.name === 'planner_export_ifc')!.handler({ path: '/home/proef/mcp.ifc' },
      createMcpContext(context, createMcpTransactions(context), { ensureBackup: async () => null, markDuplicateBorn: () => {} })))
      .then(result => { done = true; return result; });
    await pause();
    check('MCP-export wacht op de scan', !done && written === '');
    const result = await releaseScans(() => exporting);
    check('MCP-export na de scan schrijft de planning met het vreemde deel', result.ok && written.includes(FOREIGN_MARK)
      && written.includes('Via MCP tijdens de scan'), JSON.stringify(result).slice(0, 300));

    const exportIn = (path: string) => Promise.resolve(fileTools.find(t => t.name === 'planner_export_ifc')!.handler({ path },
      createMcpContext(context, createMcpTransactions(context), { ensureBackup: async () => null, markDuplicateBorn: () => {} })));
    const a = new Handle('mcp-a.ifc', { bytes: FOREIGN });
    await openIn(store, a, { kind: 'handle', handle: a as unknown as FileSystemFileHandle });
    const aId = store.getState().activeDocumentId;
    rename(store, 'MCP: bewerking in A');
    const b = new Handle('mcp-b.ifc', { bytes: PLAIN });
    await openIn(store, b, { kind: 'handle', handle: b as unknown as FileSystemFileHandle });
    const bId = store.getState().activeDocumentId;
    rename(store, 'MCP: bewerking in B');
    store.getState().switchDocument(aId);
    written = '';
    const switched = exportIn('/home/proef/mcp-a.ifc');
    await pause();
    store.getState().switchDocument(bId);
    const settledOnA = await releaseScansOf(FOREIGN, () => within(switched)) !== 'hangt' && sourceScanPending(store.getState(), bId);
    const switchedResult = await releaseScans(() => switched);
    check('MCP-export op A, tijdens de scan van A naar B gewisseld: klaar na de scan van A, B wordt niet geëxporteerd, met DOC_DRIFT',
      settledOnA && !switchedResult.ok && switchedResult.code === 'DOC_DRIFT' && written === '' && store.getState().activeDocumentId === bId,
      `klaar na A ${settledOnA}, ${JSON.stringify(switchedResult).slice(0, 200)}, ${written.length} tekens geschreven`);

    const c = new Handle('mcp-c.ifc', { bytes: FOREIGN });
    await openIn(store, c, { kind: 'handle', handle: c as unknown as FileSystemFileHandle });
    rename(store, 'MCP: vóór de export');
    written = '';
    const edited = exportIn('/home/proef/mcp-c.ifc');
    await pause();
    store.getState().newProject();
    const editedResult = await releaseScans(() => edited);
    check('MCP-export, inhoud van het tabblad vervangen tijdens zijn scan: niets geschreven, de export meldt dat het document veranderde',
      !editedResult.ok && editedResult.code === 'VALIDATION' && /changed during the export/.test(editedResult.error) && written === '',
      `${JSON.stringify(editedResult).slice(0, 200)}, ${written.length} tekens geschreven`);
  } finally { fileToolDeps.getFs = oldFs; }
}

{
  const { store, handle: plain } = await opened(PLAIN, 'eigen-tijdens-ronde.ifc');
  await releaseScans(() => untilAllSourcesSettled(store.getState));
  rename(store, 'Eigen bestand in de ronde');
  store.getState().setAutoSaveToFile(true);
  let openWrite: () => void = () => {};
  plain.writeGate = new Promise(resolve => { openWrite = resolve; });
  const autoSave = createFileAutoSaveController({ getState: store.getState, enabled: () => true });
  const firstRound = autoSave.flush();
  await pause();
  const secondRound = autoSave.flush();
  const foreign = new Handle('vreemd-tijdens-ronde.ifc', { bytes: FOREIGN });
  await openIn(store, foreign, { kind: 'handle', handle: foreign as unknown as FileSystemFileHandle });
  rename(store, 'Vreemd bestand in de ronde');
  store.getState().setAutoSaveToFile(true);
  openWrite();
  await firstRound;
  await secondRound;
  check('een document dat tijdens een lopende ronde opent, schrijft die ronde niet zolang de scan loopt',
    sourceScanPending(store.getState()) && foreign.writes === 0 && text(foreign.box.bytes) === text(FOREIGN) && plain.writes === 1,
    `vreemd ${foreign.writes} keer, eigen ${plain.writes} keer geschreven`);
  await releaseScans(() => untilAllSourcesSettled(store.getState));
  const pendingAfter = sourceScanPending(store.getState());
  await autoSave.flush();
  check('na de scan houdt wat Automatisch opslaan schrijft het vreemde deel',
    !pendingAfter && (foreign.writes === 0 || text(foreign.box.bytes).includes(FOREIGN_MARK)),
    `scan nog bezig ${pendingAfter}, ${foreign.writes} keer geschreven`);
}

{
  const { store } = createAppStoreContext();
  store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  const handle = new Handle('gestempeld.ifc', { bytes: PLAIN });
  const ref: FileRef = { kind: 'handle', handle: handle as unknown as FileSystemFileHandle };
  const file = await handle.getFile();
  const bytes = bytesReadFrom(file, new Uint8Array(await file.arrayBuffer()));
  await store.getState().openOpenedFile({ name: handle.name, content: '', bytes, ref });
  await releaseScans(() => store.getState().ifcSourceOf(store.getState().activeDocumentId));
  const known = store.getState().knownTargetFingerprint!;
  handle.reads = 0;
  const unchanged = await knownTargetContentOfHandle(handle as unknown as FileSystemFileHandle, known);
  const unchangedReads = handle.reads;
  handle.lastModified++;
  const touched = await knownTargetContentOfHandle(handle as unknown as FileSystemFileHandle, known);
  check('een geopend doel dat sindsdien niet veranderde, is zonder teruglezen gelijk; na een wijziging wordt het weer gelezen',
    unchanged === 'same' && unchangedReads === 0 && touched === 'same' && handle.reads > 0, `${unchanged} ${unchangedReads}, ${touched} ${handle.reads}`);
}

{
  const { store, handle } = await opened(PLAIN, 'doel-vervangen.ifc');
  await releaseScans(() => untilAllSourcesSettled(store.getState));
  rename(store, 'Bewerkt vóór de vervanging');
  handle.box.bytes = FOREIGN.slice();
  handle.lastModified++;
  const before = notices(store).length;
  await store.getState().saveFile();
  check('Opslaan over het eigen bestand dat een ander programma verving door een bestand met een vreemd deel: de doelscan weigert',
    handle.writes === 0 && text(handle.box.bytes) === text(FOREIGN) && notices(store).slice(before).join() === 'notifications.ifcForeignTargetSave',
    `${handle.writes} keer geschreven, ${notices(store).slice(before).join(', ')}`);
}

{
  const expected = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', PLAIN.slice())), b => b.toString(16).padStart(2, '0')).join('');
  const subtle = globalThis.crypto.subtle, digest = subtle.digest;
  let hereDigests = 0;
  subtle.digest = ((algorithm: AlgorithmIdentifier, data: BufferSource) => {
    if (data.byteLength === PLAIN.byteLength) hereDigests++;
    return digest.call(subtle, algorithm, data);
  }) as SubtleCrypto['digest'];
  try {
    const { store } = createAppStoreContext();
    store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
    const handle = new Handle('hash.ifc', { bytes: PLAIN.slice() });
    await openIn(store, handle, { kind: 'handle', handle: handle as unknown as FileSystemFileHandle });
    const atOpen = hereDigests;
    await releaseScans(() => store.getState().ifcSourceOf(store.getState().activeDocumentId));
    await precomputeSha256(handle.box.bytes!);
    const known = store.getState().knownTargetFingerprint;
    check('openen hasht niet; na de scan is de vingerafdruk de SHA-256 van het bestand, één keer gehasht, ook niet opnieuw daarna',
      known?.sha256 === expected && atOpen === 0 && hereDigests === 1, `${known?.sha256 === expected} ${atOpen} ${hereDigests}`);
  } finally { subtle.digest = digest; }
}

{
  const reseed = installDeterminism();
  type Moment = 'na de belofte' | 'in het venster';
  type Action = 'Opslaan' | 'tabwissel en Opslaan' | 'sluiten met Opslaan';
  const settle = (store: Store) => releaseScans(() => untilAllSourcesSettled(store.getState));
  async function written(bytes: Uint8Array, action: Action, moment: Moment): Promise<{ bytes: string; during: number; closed: boolean }> {
    reseed(0x1540);
    const { store, handle } = await opened(bytes, 'venster.ifc');
    const id = store.getState().activeDocumentId;
    const tracker = new RecoveryDeltaTracker();
    const unregister = registerRecoveryFlush(async () => {
      await untilAllSourcesSettled(store.getState);
      const { state, docs } = await store.getState().settledOpenDocuments();
      await runRecoveryTick(tracker, state.activeDocumentId, docs.map(({ id: doc, payload }) => recoverySourceDocument(doc, payload, true)));
    });
    rename(store, 'Bewerkt in het venster');
    if (action === 'tabwissel en Opslaan') {
      store.getState().newDocument();
      store.getState().switchDocument(id);
    }
    if (moment === 'na de belofte') await settle(store);
    let saving: Promise<unknown>;
    if (action === 'sluiten met Opslaan') {
      store.getState().requestCloseDocument(id);
      saving = createCloseDocumentDialogActions({
        pendingId: id, getActiveDocumentId: () => store.getState().activeDocumentId,
        switchDocument: next => store.getState().switchDocument(next),
        closeDocument: (doc, options) => store.getState().closeDocumentAfterSaves(doc, options),
        saveFile: () => store.getState().saveFileForDocument(id),
        clearPending: () => store.getState().setUI({ pendingCloseDocId: null }),
        restoreOpenerFocus: () => {}, onSavePendingChange: () => {},
      }).save();
    } else saving = store.getState().saveFile();
    await new Promise(resolve => setTimeout(resolve, 20));
    const during = moment === 'in het venster' ? handle.writes : 0;
    if (moment === 'in het venster') await settle(store);
    await saving;
    unregister();
    return { bytes: text(handle.box.bytes), during, closed: !store.getState().documents.some(document => document.id === id) };
  }
  for (const [label, bytes] of [['met vreemd deel', FOREIGN], ['gewoon', PLAIN]] as const) {
    for (const action of ['Opslaan', 'tabwissel en Opslaan', 'sluiten met Opslaan'] as const) {
      const after = await written(bytes, action, 'na de belofte');
      const inWindow = await written(bytes, action, 'in het venster');
      check(`${label}: ${action} direct na openen schrijft niets zolang de uitgestelde lezing loopt`, inWindow.during === 0, `${inWindow.during} keer`);
      check(`${label}: ${action} direct na openen schrijft dezelfde bytes als na de uitgestelde lezing`,
        inWindow.bytes === after.bytes && after.bytes.includes('Bewerkt in het venster') && (bytes !== FOREIGN || after.bytes.includes(FOREIGN_MARK))
          && inWindow.closed === (action === 'sluiten met Opslaan') && after.closed === inWindow.closed,
        `${inWindow.bytes.length} tegen ${after.bytes.length} tekens, gesloten ${inWindow.closed}/${after.closed}`);
    }
  }
}

{
  const showcase = new Uint8Array(readFileSync(join(repo, 'public/examples/showcase-appartementencomplex.ifc')));
  const scans = await retainedPerItem(async () => {
    const { store } = createAppStoreContext();
    store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
    await store.getState().openOpenedFile({ name: 'oud.ifc', content: '', bytes: showcase.slice(), ref: null });
    const scan = store.getState().documents.find(document => document.sourceScan)?.sourceScan;
    await releaseScans(() => store.getState().ifcSourceOf(store.getState().activeDocumentId));
    return { scan, settled: !sourceScanPending(store.getState()) };
  }, ({ scan, settled }) => scan !== undefined && settled, { buffers: true });
  check('een oude staat die de afgeronde scan nog draagt, houdt de bytes en de vroege lezing van het bestand niet vast',
    scans.ready && scans.retained < showcase.byteLength / 4,
    `${Math.round(scans.retained)} bytes per scan vastgehouden bij een bestand van ${showcase.byteLength} bytes`);
}

clearTimeout(watchdog);
delete g.Worker;
console.log(`Scan na openen: ${passed} geslaagd, ${failed} mislukt.`);
if (failed) process.exitCode = 1;
checkVoltooid();
