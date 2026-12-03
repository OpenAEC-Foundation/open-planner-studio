import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkVoltooid } from './checkKit';
import { loadStore } from './ifcAppRoute';
import { installFakeRecoveryIndexedDb } from './fakeRecoveryIndexedDb';
import { createForeignScanHandler, type ForeignScanWorkerRequest, type ForeignScanWorkerResponse } from '@/services/ifc/foreign/foreignScanHandler';
import type { FileRef } from '@/services/fileAccess';
import { createFileAutoSaveController } from '@/services/actualAutosave/fileAutoSave';
import { capturePayload } from '@/state/documentContract';
import { createSnapshot } from '@/state/snapshot';
import { sourceScanPending, untilAllSourcesSettled } from '@/state/documentSource';
import { ifcSaveBlocked } from '@/state/ifcForeignGuard';
import { hasForeignContent } from '@/services/ifc/foreign/ifcSource';
import { registerRecoveryFlush } from '@/services/recovery/recoveryFlush';
import { RecoveryDeltaTracker } from '@/services/recovery/recoveryDelta';
import { runRecoveryTick } from '@/services/recovery/recoverySnapshot';
import { recoverySourceDocument } from '@/state/recoverySourceDocument';
import { bytesReadFrom } from '@/services/fileAccess/fileStamps';
import { knownTargetContentOfHandle } from '@/services/fileAccess/knownTargetContent';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { sha256OffMain } from '@/services/ifc/foreign/sha256OffMain';

const repo = join(dirname(fileURLToPath(import.meta.url)), '../..');
let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) { passed++; console.log(`OK  ${name}`); } else { failed++; console.error(`XX  ${name}${detail ? `: ${detail}` : ''}`); }
}
const watchdog = setTimeout(() => {
  console.error('XX  de check hangt: na 60 s nog niet klaar, een afnemer wacht op een scan die nooit komt');
  process.exit(1);
}, 60_000);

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
const held: { request: ForeignScanWorkerRequest; answer: (response: ForeignScanWorkerResponse) => void; handle: (request: ForeignScanWorkerRequest) => void }[] = [];
const g = globalThis as unknown as { Worker?: unknown };
g.Worker = function GatedScanWorker() {
  const worker = {
    onmessage: null as ((event: MessageEvent<unknown>) => void) | null, onerror: null, onmessageerror: null,
    terminate: () => {},
    postMessage: (request: ForeignScanWorkerRequest) => {
      const answer = (response: ForeignScanWorkerResponse) => {
        if ('started' in response) return;
        worker.onmessage?.({ data: response } as MessageEvent<unknown>);
      };
      queueMicrotask(() => worker.onmessage?.({ data: { id: request.id, started: true } } as MessageEvent<unknown>));
      held.push({ request, answer, handle: createForeignScanHandler(answer) });
    },
  };
  return worker;
};

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

async function releaseScans(answer: Answer = 'scan'): Promise<void> {
  for (let turn = 0; turn < 5 && held.length === 0; turn++) await tick();
  for (const { request, answer: reply, handle } of held.splice(0)) {
    if (answer === 'weigering') reply({ id: request.id, outcome: { ok: false, reason: 'geen-einde', message: 'proef: de scan weigert' } });
    else handle(request);
  }
  await new Promise(resolve => setTimeout(resolve, 0));
}

const { createAppStoreContext } = await loadStore();
installFakeRecoveryIndexedDb();
type Store = ReturnType<typeof createAppStoreContext>['store'];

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
const firstLeaf = (store: Store) => store.getState().tasks.find(task => task.childIds.length === 0)!;
const rename = (store: Store, name: string) => store.getState().updateTask(firstLeaf(store).id, { name });

{
  const { store } = await opened(FOREIGN);
  const s = store.getState();
  check('openen toont de planning voordat de scan klaar is', s.tasks.length > 0 && sourceScanPending(s) && s.ifcSource === null,
    `${s.tasks.length} taken, wachtend ${sourceScanPending(s)}`);
  check('de vingerafdruk van het geopende bestand staat er al tijdens de scan',
    s.knownTargetFingerprint?.byteLength === FOREIGN.byteLength && s.knownTargetFingerprint.origin === 'opened');
  check('het wachten zit niet in de undo-snapshot en niet in het document', !('sourceScan' in createSnapshot(s)) && !('sourceScan' in capturePayload(s)));
  const postedAtOpen = held.length;
  await tick();
  await tick();
  check('openen stuurt de bytes pas na de eerste paint naar de scan', postedAtOpen === 0 && held.length === 1, `${postedAtOpen} → ${held.length}`);
  await releaseScans();
  const source = await store.getState().ifcSourceOf(store.getState().activeDocumentId);
  const after = store.getState();
  check('na de scan heeft het document zijn bron met vreemd deel, merkteken en openingsbasis',
    hasForeignContent(source) && after.ifcSource === source && !!after.ifcSource?.opened && after.foreignSourceMark?.sha256 === source!.sha256
      && !sourceScanPending(after) && !after.isDirty);
}

{
  const g2 = globalThis as { requestIdleCallback?: unknown };
  const idle = g2.requestIdleCallback;
  g2.requestIdleCallback = () => 0;
  try {
    const { store } = await opened(FOREIGN);
    await tick();
    await tick();
    await releaseScans();
    for (let turn = 0; turn < 20 && sourceScanPending(store.getState()); turn++) await tick();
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
    const { state, docs } = await store.getState().settledOpenDocuments();
    await runRecoveryTick(tracker, state.activeDocumentId, docs.map(({ id, payload }) => recoverySourceDocument(id, payload, true)));
  });
  rename(store, 'Bewerkt tijdens de scan');
  const saving = store.getState().saveFile();
  await new Promise(resolve => setTimeout(resolve, 20));
  check('Opslaan tijdens de scan schrijft nog niets', handle.writes === 0, `${handle.writes} keer geschreven`);
  await releaseScans();
  await saving;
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
  check('Automatisch opslaan wacht op de scan en schrijft tijdens de scan niets', rounds === 0 && handle.writes === 0
    && text(handle.box.bytes) === text(FOREIGN), `${rounds} rondes, ${handle.writes} keer geschreven`);
  await releaseScans();
  await flushing;
  check('na de scan is het een document met vreemd deel voor Automatisch opslaan', hasForeignContent(store.getState().ifcSource));
  check('wat Automatisch opslaan na de scan schrijft, houdt het vreemde deel', handle.writes === 0 || text(handle.box.bytes).includes(FOREIGN_MARK),
    `${handle.writes} keer geschreven`);
}

{
  const { store } = await opened(FOREIGN);
  let settled = false;
  const recovery = store.getState().settledOpenDocuments().then(result => { settled = true; return result; });
  await new Promise(resolve => setTimeout(resolve, 20));
  check('de herstelronde wacht op de scan', !settled);
  await releaseScans();
  const { docs } = await recovery;
  check('de herstelronde krijgt het document met zijn bron, nooit zonder', docs.length === 1 && hasForeignContent(docs[0].payload.ifcSource));
}

{
  const { store } = await opened(FOREIGN);
  const foreignId = store.getState().activeDocumentId;
  store.getState().newDocument();
  const other = store.getState().activeDocumentId;
  await releaseScans();
  await untilAllSourcesSettled(store.getState);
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
  await releaseScans();
  await untilAllSourcesSettled(store.getState);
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
  await releaseScans();
  await new Promise(resolve => setTimeout(resolve, 10));
  check('sluiten tijdens de scan: geen bron in een ander document en geen melding',
    store.getState().documents.length === 1 && store.getState().ifcSource === null && notices(store).length === before
      && !store.getState().documents.some(d => d.sourceScan));
}

{
  const { store } = await opened(FOREIGN);
  const original = firstLeaf(store).name;
  rename(store, 'Vóór de scan bewerkt');
  await releaseScans();
  await untilAllSourcesSettled(store.getState);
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
  await releaseScans();
  await untilAllSourcesSettled(store.getState);
  check('ongedaan maken tijdens de scan: daarna komt de bron toch', firstLeaf(store).name === original && hasForeignContent(store.getState().ifcSource));
}

{
  const { store, handle, ref } = await opened(FOREIGN);
  await openIn(store, handle, ref);
  check('hetzelfde bestand opnieuw openen tijdens de scan opent geen tweede tabblad',
    store.getState().documents.length === 1 && store.getState().documents.filter(d => d.sourceScan).length === 1);
  await releaseScans();
  await untilAllSourcesSettled(store.getState);
  check('daarna heeft het ene tabblad zijn bron', hasForeignContent(store.getState().ifcSource));
}

{
  const { store, handle } = await opened(FOREIGN);
  rename(store, 'Bewerkt vóór de mislukte scan');
  await releaseScans('weigering');
  await untilAllSourcesSettled(store.getState);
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
  await releaseScans();
  await saving;
  const s = store.getState();
  check('een eigen bestand krijgt na de scan zijn bron zonder vreemd deel en slaat op',
    !!s.ifcSource && !hasForeignContent(s.ifcSource) && s.foreignSourceMark === null && handle.writes === 1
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
    await releaseScans();
    await running;
    const written = downloads.length === 1 ? text(new Uint8Array(await downloads[0].arrayBuffer())) : '';
    check(`${action} na de scan schrijft de planning met het vreemde deel`,
      written.includes(FOREIGN_MARK) && written.includes(`${action} tijdens de scan`), `${downloads.length} downloads, ${notices(store).join(', ')}`);
  } finally {
    URL.createObjectURL = create; URL.revokeObjectURL = revoke;
    Reflect.deleteProperty(globalThis, 'document');
  }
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
    await releaseScans();
    const result = await exporting;
    check('MCP-export na de scan schrijft de planning met het vreemde deel', result.ok && written.includes(FOREIGN_MARK)
      && written.includes('Via MCP tijdens de scan'), JSON.stringify(result).slice(0, 300));
  } finally { fileToolDeps.getFs = oldFs; }
}

{
  const { store, handle: plain } = await opened(PLAIN, 'eigen-tijdens-ronde.ifc');
  await releaseScans();
  await untilAllSourcesSettled(store.getState);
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
  await releaseScans();
  await autoSave.flush();
  check('na de scan houdt wat Automatisch opslaan schrijft het vreemde deel',
    foreign.writes === 0 || text(foreign.box.bytes).includes(FOREIGN_MARK), `${foreign.writes} keer geschreven`);
}

{
  const { store } = createAppStoreContext();
  store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  const handle = new Handle('gestempeld.ifc', { bytes: PLAIN });
  const ref: FileRef = { kind: 'handle', handle: handle as unknown as FileSystemFileHandle };
  const file = await handle.getFile();
  const bytes = bytesReadFrom(file, new Uint8Array(await file.arrayBuffer()));
  await store.getState().openOpenedFile({ name: handle.name, content: '', bytes, ref });
  await releaseScans();
  await store.getState().ifcSourceOf(store.getState().activeDocumentId);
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
  const hex = async (bytes: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice())), b => b.toString(16).padStart(2, '0')).join('');
  const expected = await hex(PLAIN);
  const subtle = globalThis.crypto.subtle, digest = subtle.digest;
  let hereDigests = 0;
  subtle.digest = ((algorithm: AlgorithmIdentifier, data: BufferSource) => {
    if (data.byteLength === PLAIN.byteLength) hereDigests++;
    return digest.call(subtle, algorithm, data);
  }) as SubtleCrypto['digest'];
  try {
    const cases: [string, (bytes: Uint8Array) => Promise<string>, number][] = [
      ['de hashworker antwoordt', () => Promise.resolve(expected), 0],
      ['het antwoord van de hashworker wacht als taak tot de hoofdthread vrij is', () => new Promise<string>(resolve => { setTimeout(() => resolve(expected), 0); }), 0],
      ['de hashworker antwoordt niet', () => new Promise<string>(() => {}), 1],
      ['de hashworker faalt', () => Promise.reject(new Error('proef')), 1],
    ];
    for (const [label, answer, digests] of cases) {
      const asked: Uint8Array[] = [];
      const { store } = createAppStoreContext({ ifcSha256: bytes => { asked.push(bytes); return answer(bytes); } });
      store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
      const handle = new Handle('hash.ifc', { bytes: PLAIN.slice() });
      hereDigests = 0;
      await openIn(store, handle, { kind: 'handle', handle: handle as unknown as FileSystemFileHandle });
      const known = store.getState().knownTargetFingerprint;
      const atOpen = hereDigests;
      await precomputeSha256(handle.box.bytes!);
      check(`openen, ${label}: de vingerafdruk is de SHA-256 van het bestand, ${digests === 0 ? 'zonder hash op de hoofdthread, ook niet daarna' : 'gehasht op de hoofdthread'}`,
        known?.sha256 === expected && asked.length === 1 && asked[0] === handle.box.bytes && atOpen === digests && hereDigests === digests,
        `${known?.sha256 === expected} ${asked.length} ${atOpen} ${hereDigests}`);
      await releaseScans();
      await store.getState().ifcSourceOf(store.getState().activeDocumentId);
    }
  } finally { subtle.digest = digest; }
}

{
  const bytes = PLAIN.slice(0, 4096);
  const expected = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice())), b => b.toString(16).padStart(2, '0')).join('');
  const scope = globalThis as unknown as { self?: unknown };
  const hadSelf = 'self' in scope, previous = scope.self;
  const posted: unknown[] = [];
  const workerScope: { onmessage: ((event: { data: Uint8Array }) => Promise<void>) | null; postMessage: (value: unknown) => void } = { onmessage: null, postMessage: value => { posted.push(value); } };
  scope.self = workerScope;
  try {
    await import('@/services/ifc/foreign/sha256.worker');
    await workerScope.onmessage!({ data: bytes });
  } finally {
    if (hadSelf) scope.self = previous; else delete scope.self;
  }
  check('de hashworker antwoordt met de SHA-256 van de bytes', posted.length === 1 && posted[0] === expected, JSON.stringify(posted));
  const fake = (answer: (worker: { onmessage: ((event: MessageEvent<unknown>) => void) | null; onerror: (() => void) | null }) => void) => {
    const state = { terminated: 0, posted: 0 };
    const worker = {
      onmessage: null as ((event: MessageEvent<unknown>) => void) | null, onerror: null as (() => void) | null, onmessageerror: null,
      terminate: () => { state.terminated++; },
      postMessage: () => { state.posted++; queueMicrotask(() => answer(worker)); },
    };
    return { state, create: () => worker as unknown as Worker };
  };
  const outcome = (p: Promise<string>) => p.then(value => value, (error: unknown) => `fout: ${error instanceof Error ? error.message : String(error)}`);
  const good = fake(worker => worker.onmessage?.({ data: expected } as MessageEvent<unknown>));
  const wrong = fake(worker => worker.onmessage?.({ data: 'geen hash' } as MessageEvent<unknown>));
  const broken = fake(worker => worker.onerror?.());
  const results = [
    await outcome(sha256OffMain(bytes, good.create)), await outcome(sha256OffMain(bytes, wrong.create)), await outcome(sha256OffMain(bytes, broken.create)),
    await outcome(sha256OffMain(bytes, () => { throw new Error('geen worker'); })),
  ];
  check('sha256OffMain: een geldige hash komt terug, een ongeldig antwoord, een fout of geen worker weigert; de worker stopt na één antwoord',
    results[0] === expected && results.slice(1).every(r => r.startsWith('fout: '))
      && [good, wrong, broken].every(f => f.state.posted === 1 && f.state.terminated === 1), JSON.stringify(results));
}

clearTimeout(watchdog);
delete g.Worker;
console.log(`Scan na openen: ${passed} geslaagd, ${failed} mislukt.`);
if (failed) process.exitCode = 1;
checkVoltooid();
