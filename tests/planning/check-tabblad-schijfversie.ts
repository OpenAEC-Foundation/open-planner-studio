import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { resetDependentAnchorAsker, setDependentAnchorAsker } from '@/state/dependentAnchorQuestion';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { changedOnDiskShown, documentReadOptions } from '@/state/openDocumentFor';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { resetIfcSchemaAsker, setIfcSchemaAsker } from '@/services/ifc/ifcSchemaQuestion';
import { readIfcFromText } from '@/services/formatRegistry';
import { createIfcSaveWorker } from '@/services/ifc/saveWorker/ifcSaveWorker';
import type { IfcSaveResponse, IfcSaveResult } from '@/services/ifc/saveWorker/ifcSaveProtocol';
import { computeIfcOutputHere, type IfcOutputCompute, type IfcSaveJob } from '@/state/prepareIfcOutput';
import { IfcSaveWorkerError } from '@/services/ifc/saveWorker/ifcSaveWorkerError';
import { isProjectFileWriteBusy, runProjectFileWrite } from '@/services/fileAccess/writeCoordinator';
import type { FileRef } from '@/services/fileAccess';
import { createFileAutoSaveController } from '@/services/actualAutosave/fileAutoSave';
import { resetSiteAskers, setSiteSaveAsker } from '@/services/fileAccess/siteDialogs';
import { RecoveryDeltaTracker } from '@/services/recovery/recoveryDelta';
import { runRecoveryTick } from '@/services/recovery/recoverySnapshot';
import { clearRecovery } from '@/services/recovery/recoveryStore';
import { registerRecoveryFlush } from '@/services/recovery/recoveryFlush';
import { recoverySourceDocument } from '@/state/recoverySourceDocument';
import { payloadFromInput, recoveryInputFromParsed } from '@/state/documentContract';
import { openInStore, loadStore } from './ifcAppRoute';
import { installFakeRecoveryIndexedDb } from './fakeRecoveryIndexedDb';
import { installNodeFileIpc } from './nodeFileIpc';
import { installDeterminism } from './ifcPariteitKern';
import { InProcessWorker } from './inProcessSaveWorker';
import { checkVoltooid } from './checkKit';
import { settledAfterOpen, until } from './scanNaOpenen';
import { STAMP_TICK_MS, writtenBytesOf } from '@/services/fileAccess/fileStamps';

installDeterminism();
await loadStore();
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const modelBytes = new Uint8Array(readFileSync(join(root, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc')));
const plainBytes = () => new Uint8Array(readFileSync(join(root, 'public/examples/03-kantoorgebouw-zuidas.ifc')));
const otherPlainBytes = () => new Uint8Array(readFileSync(join(root, 'public/examples/10-villa-wassenaar.ifc')));
const withoutLiteralBytes = () => new Uint8Array(readFileSync(join(root, 'public/examples/showcase-verbouwing-eengezinswoning.ifc')));
const dir = mkdtempSync(join(tmpdir(), 'ops-schijfversie-'));
const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const print = (data: Uint8Array) => ({ sha256: sha(data), byteLength: data.byteLength });
const onDisk = (path: string) => print(new Uint8Array(readFileSync(path)));
type Store = Awaited<ReturnType<typeof openInStore>>['store'];

let passed = 0, failed = 0;
async function check(name: string, action: () => Promise<void>) {
  console.log(`START ${name}`);
  try { await action(); passed++; console.log(`OK ${name}`); }
  catch (error) {
    failed++;
    const text = error instanceof Error ? error.message : typeof error === 'object' ? JSON.stringify(error) : String(error);
    console.error(`XX ${name}: ${text.slice(0, 1600)}`);
  }
}

const fingerprintOf = (store: Store, id = store.getState().activeDocumentId) => {
  const s = store.getState();
  return id === s.activeDocumentId ? s.knownTargetFingerprint : s.documents.find(d => d.id === id)!.payload!.knownTargetFingerprint;
};
const known = (store: Store, id?: string) => {
  const fingerprint = fingerprintOf(store, id);
  return fingerprint && { sha256: fingerprint.sha256, byteLength: fingerprint.byteLength };
};
const origin = (store: Store, id?: string) => fingerprintOf(store, id)?.origin ?? null;
const writtenStampConfirmed = (store: Store) => until(() => {
  const fingerprint = fingerprintOf(store);
  return !!fingerprint && writtenBytesOf(fingerprint) === undefined;
}, 'de stempel van het geschreven bestand is bevestigd');
async function digestsOf<T>(path: string, run: () => Promise<T>): Promise<{ result: T; digests: { sha256: string; onDisk: boolean }[] }> {
  const subtle = globalThis.crypto.subtle, digest = subtle.digest;
  const digests: { sha256: string; onDisk: boolean }[] = [];
  subtle.digest = ((algorithm: AlgorithmIdentifier, data: BufferSource) => {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data as ArrayBuffer);
    const hashed = sha(bytes);
    digests.push({ sha256: hashed, onDisk: onDisk(path).sha256 === hashed });
    return digest.call(subtle, algorithm, data);
  }) as SubtleCrypto['digest'];
  try { return { result: await run(), digests }; } finally { subtle.digest = digest; }
}
let added = 0;
const edit = (store: Store) => {
  store.getState().addTask({ name: `Toegevoegd voor de schijfversie ${++added}` });
  store.getState().runCPM();
};
const ctrlS = (store: Store) => store.getState().saveFileForDocument(store.getState().activeDocumentId);
const errors = (store: Store) => store.getState().ui.notifications.filter(n => n.severity === 'error').map(n => n.messageKey);
const quietly = async <T,>(run: () => Promise<T>): Promise<T> => {
  const realError = console.error;
  console.error = () => {};
  try { return await run(); } finally { console.error = realError; }
};

const settled = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 5)); };
const handleFiles = new Map<string, Uint8Array>();
const writtenAt = new WeakMap<Uint8Array, number>();
let handleClock = 0;
const lastModifiedOf = (data: Uint8Array): number => {
  let at = writtenAt.get(data);
  if (at === undefined) writtenAt.set(data, at = ++handleClock);
  return at;
};
let onHandleWrite: ((name: string) => void) | null = null;
let onGetFile: ((name: string) => void) | null = null;
class FakeHandle {
  readonly kind = 'file';
  constructor(readonly name: string) {}
  async isSameEntry(other: unknown) { return other instanceof FakeHandle && other.name === this.name; }
  async queryPermission() { return 'granted'; }
  async requestPermission() { return 'granted'; }
  async getFile() {
    const during = onGetFile;
    onGetFile = null;
    during?.(this.name);
    const data = handleFiles.get(this.name);
    if (!data) throw new DOMException('weg', 'NotFoundError');
    return new File([new Uint8Array(data).buffer], this.name, { lastModified: lastModifiedOf(data) });
  }
  async createWritable() {
    const name = this.name, parts: Uint8Array[] = [];
    return {
      write: async (part: Uint8Array | string) => { parts.push(typeof part === 'string' ? new TextEncoder().encode(part) : new Uint8Array(part)); },
      abort: async () => {},
      close: async () => { onHandleWrite?.(name); handleFiles.set(name, new Uint8Array(Buffer.concat(parts))); },
    };
  }
}
let handleCount = 0;
const newHandle = (data?: Uint8Array) => {
  const handle = new FakeHandle(`bestand-${++handleCount}.ifc`);
  if (data) handleFiles.set(handle.name, data);
  return handle;
};
const handleRef = (handle: FakeHandle): FileRef => ({ kind: 'handle', handle: handle as unknown as FileSystemFileHandle });
const onHandle = (handle: FakeHandle) => print(handleFiles.get(handle.name)!);
const hydrateHandles = (value: unknown): void => {
  if (!value || typeof value !== 'object') return;
  if (Reflect.get(value, 'kind') === 'file' && handleFiles.has(Reflect.get(value, 'name'))) Object.setPrototypeOf(value, FakeHandle.prototype);
  else for (const child of Object.values(value)) hydrateHandles(child);
};
installFakeRecoveryIndexedDb({ onRead: (_store, _method, value) => hydrateHandles(value) });
const sessionValues = new Map<string, string>();
Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
  getItem: (k: string) => sessionValues.get(k) ?? null, setItem: (k: string, v: string) => sessionValues.set(k, v),
  removeItem: (k: string) => sessionValues.delete(k),
} });

function recoveryRounds(store: Store) {
  const tracker = new RecoveryDeltaTracker();
  return registerRecoveryFlush(async () => {
    const s = store.getState();
    await runRecoveryTick(tracker, s.activeDocumentId,
      s.getOpenDocumentPayloads().map(({ id, payload }) => recoverySourceDocument(id, payload, true)));
  });
}

function desktop() {
  const ipc = installNodeFileIpc({ appDataDir: mkdtempSync(join(dir, 'appdata-')) });
  const win = window as unknown as { __TAURI_INTERNALS__: { invoke: (...args: unknown[]) => Promise<unknown> } };
  const invoke = win.__TAURI_INTERNALS__.invoke;
  let answer: string | null = null, picks = 0;
  let onPick: (() => void) | undefined;
  win.__TAURI_INTERNALS__.invoke = async (...args) => {
    if (args[0] === 'plugin:dialog|save') { picks++; onPick?.(); return answer; }
    return invoke(...args);
  };
  return { ...ipc, choose: (path: string | null) => { answer = path; }, picks: () => picks, onPick: (action: () => void) => { onPick = action; } };
}

function browserDownload() {
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const create = URL.createObjectURL, revoke = URL.revokeObjectURL, downloads: Blob[] = [];
  URL.createObjectURL = blob => { assert(blob instanceof Blob); downloads.push(blob); return 'blob:schijfversie'; };
  URL.revokeObjectURL = () => {};
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement: () => ({ href: '', download: '', click: () => {} }), documentElement: {},
  } });
  return { downloads, dispose: () => {
    URL.createObjectURL = create; URL.revokeObjectURL = revoke;
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else Reflect.deleteProperty(globalThis, 'document');
  } };
}

function browserPicker() {
  const win = window as unknown as Record<string, unknown>, picked: FakeHandle[] = [];
  win.showOpenFilePicker = () => { throw new Error('niet gebruikt'); };
  win.showSaveFilePicker = async () => { const handle = newHandle(new Uint8Array()); picked.push(handle); return handle; };
  return { picked, dispose: () => { delete win.showOpenFilePicker; delete win.showSaveFilePicker; } };
}

class RecordingWorker extends InProcessWorker {
  readonly answers: IfcSaveResponse[] = [];
  override emit(data: IfcSaveResponse) { this.answers.push(data); super.emit(data); }
}
function saveWorker() {
  const workers: RecordingWorker[] = [];
  const client = createIfcSaveWorker({ createWorker: () => { const worker = new RecordingWorker(); workers.push(worker); return worker; } });
  return {
    compute: client.compute, dispose: () => client.dispose(),
    jobs: (): IfcSaveJob[] => workers.flatMap(worker => worker.jobs),
    results: (): IfcSaveResult[] => workers.flatMap(worker => worker.answers.flatMap(answer => 'result' in answer ? [answer.result] : [])),
  };
}

async function openAt(ref: FileRef | null, data: Uint8Array, compute?: IfcOutputCompute, flag = true) {
  const { createAppStoreContext } = await loadStore(), context = createAppStoreContext({ ifcSaveCompute: compute });
  context.store.setState(s => { s.ui.featureFlags = flag ? { ifcForeignContent: true } : {}; });
  const name = ref?.kind === 'path' ? basename(ref.path) : 'bron.ifc';
  await context.store.getState().openOpenedFile(flag
    ? { name, content: '', bytes: data, ref } : { name, content: new TextDecoder().decode(data), ref });
  await settledAfterOpen(context.store);
  return context;
}
const fileAt = (name: string, data: Uint8Array) => {
  const path = join(dir, name);
  writeFileSync(path, data);
  return path;
};

await check('Standaard AutoSave schrijft een openingsreparatie pas na een bewerking', async () => {
  const { createAppStoreContext } = await loadStore(), { store } = createAppStoreContext();
  store.getState().setUI({ featureFlags: {}, autoSaveByDefault: true });
  const content = new TextDecoder().decode(otherPlainBytes()).replace('1tOTGtWTg8bYqp7BjjuF0J', '3tnheN$v5p_jlZahOp7ksg');
  const bytes = new TextEncoder().encode(content);
  const handle = newHandle(bytes);
  await store.getState().openOpenedFile({ name: handle.name, content, ref: handleRef(handle) });
  assert.equal(store.getState().isDirty, true);
  assert.equal(store.getState().autoSaveToFile, true);
  const controller = createFileAutoSaveController({ getState: store.getState, enabled: () => true });
  await controller.flush();
  assert.deepEqual(onHandle(handle), print(bytes));
  assert.equal(store.getState().isDirty, true);
  edit(store);
  await controller.flush();
  assert.equal(store.getState().isDirty, false);
  assert.notDeepEqual(onHandle(handle), print(bytes));
});

await check('Standaard AutoSave houdt twee keer hetzelfde IFC in één tabblad', async () => {
  const { createAppStoreContext } = await loadStore(), { store } = createAppStoreContext();
  store.getState().setUI({ featureFlags: {}, autoSaveByDefault: true });
  const handle = newHandle(otherPlainBytes());
  const open = (file: FakeHandle) => store.getState().openOpenedFile({
    name: file.name, ref: handleRef(file), content: new TextDecoder().decode(handleFiles.get(file.name)!),
  });
  await open(handle);
  const first = store.getState().activeDocumentId;
  edit(store);
  const task = store.getState().tasks.at(-1)!.name;
  await open(new FakeHandle(handle.name));
  assert.equal(store.getState().activeDocumentId, first);
  assert.equal(store.getState().tasks.at(-1)!.name, task);
  edit(store);
  const auto = createFileAutoSaveController({ getState: store.getState, enabled: () => true });
  await auto.flush();
  assert.ok(new TextDecoder().decode(handleFiles.get(handle.name)).includes(task));
  await open(new FakeHandle(handle.name));
  assert.equal(store.getState().activeDocumentId, first);
  assert.equal(changedOnDiskShown(store.getState()), false);
  handleFiles.set(handle.name, withoutLiteralBytes());
  const changed = onHandle(handle);
  edit(store);
  await auto.flush();
  assert.deepEqual(onHandle(handle), changed, 'ook na de eerste AutoSave blijft andermans werk beschermd');
  assert.equal(store.getState().isDirty, true);
});

await check('Standaard AutoSave keert op de desktop terug naar het geopende bestand', async () => {
  const ipc = desktop(), path = fileAt('opnieuw.ifc', otherPlainBytes());
  try {
    const { createAppStoreContext } = await loadStore(), { store } = createAppStoreContext();
    store.getState().setUI({ featureFlags: {}, autoSaveByDefault: true });
    const open = () => store.getState().openOpenedFile({
      name: basename(path), ref: { kind: 'path', path }, content: readFileSync(path, 'utf8'),
    });
    await open();
    const first = store.getState().activeDocumentId;
    edit(store);
    await open();
    assert.equal(store.getState().activeDocumentId, first);
    assert.equal(store.getState().isDirty, true);
  } finally { ipc.dispose(); }
});

await check('Standaard AutoSave beschermt het werk van een andere sessie bij opnieuw openen', async () => {
  const { createAppStoreContext } = await loadStore();
  const first = createAppStoreContext().store, second = createAppStoreContext().store;
  const handle = newHandle(new Uint8Array(readFileSync(join(root, 'tests/planning/fixtures/oude-tags/v2026.7.12-ohara-showcase-verbouwing-eengezinswoning.ifc'))));
  const open = async (store: Store) => {
    store.getState().setUI({ featureFlags: {}, autoSaveByDefault: true });
    await store.getState().openOpenedFile({
      name: handle.name, ref: handleRef(new FakeHandle(handle.name)), content: new TextDecoder().decode(handleFiles.get(handle.name)!),
    });
  };
  await open(first);
  await open(second);
  edit(second);
  const extra = second.getState().tasks.at(-1)!.name;
  assert.equal(await ctrlS(second), true);
  const fromSecond = onHandle(handle);
  edit(first);
  const own = first.getState().tasks.at(-1)!.name;
  await open(first);
  await createFileAutoSaveController({ getState: first.getState, enabled: () => true }).flush();
  assert.deepEqual(onHandle(handle), fromSecond, 'de andere sessie wordt niet overschreven');
  assert.ok(first.getState().tasks.some(t => t.name === own) && first.getState().isDirty, 'lokaal werk staat er nog');
  assert.ok(changedOnDiskShown(first.getState()), 'de planner ziet het verschil met de schijf');
  const fresh = createAppStoreContext().store;
  await open(fresh);
  assert.ok(fresh.getState().tasks.some(t => t.name === extra));
});

async function withOpenPicker(handle: FakeHandle, run: (store: Store) => Promise<void>) {
  const { createAppStoreContext } = await loadStore(), { store } = createAppStoreContext();
  store.getState().setUI({ featureFlags: {}, autoSaveByDefault: true });
  const win = window as unknown as Record<string, unknown>;
  win.showOpenFilePicker = async () => [new FakeHandle(handle.name)];
  win.showSaveFilePicker = () => { throw new Error('niet gebruikt'); };
  try { await run(store); }
  finally {
    onGetFile = null;
    delete win.showOpenFilePicker;
    delete win.showSaveFilePicker;
  }
}

await check('Een handmatig aangezette AutoSave blijft de enige schrijver na wijzigen van de standaard', async () => {
  const file = newHandle(otherPlainBytes());
  await withOpenPicker(file, async store => {
    store.getState().setUI({ autoSaveByDefault: false });
    await store.getState().openFile();
    store.getState().setAutoSaveToFile(true);
    const original = store.getState().activeDocumentId;
    edit(store);
    const first = store.getState().tasks.at(-1)!.name;
    store.getState().setUI({ autoSaveByDefault: true });
    await store.getState().openFile();
    assert.equal(store.getState().activeDocumentId, original);
    assert.equal(store.getState().getOpenDocumentPayloads().filter(t => t.payload.fileHandle?.name === file.name).length, 1);
    edit(store);
    const second = store.getState().tasks.at(-1)!.name;
    await createFileAutoSaveController({ getState: store.getState, enabled: () => true }).flush();
    const saved = await readIfcFromText(new TextDecoder().decode(handleFiles.get(file.name)!));
    for (const name of [first, second]) assert(saved.tasks.some(t => t.name === name), name);
  });
});

await check('Een ongewijzigd bestand met BOM heropent ook na uitzetten van de standaard zonder waarschuwing', async () => {
  const file = newHandle(new Uint8Array([0xef, 0xbb, 0xbf, ...withoutLiteralBytes()]));
  await withOpenPicker(file, async store => {
    await store.getState().openFile();
    const id = store.getState().activeDocumentId;
    store.getState().setUI({ autoSaveByDefault: false });
    await store.getState().openFile();
    assert.equal(store.getState().activeDocumentId, id);
    assert.equal(changedOnDiskShown(store.getState()), false);
    handleFiles.set(file.name, otherPlainBytes());
    await store.getState().openFile();
    assert.equal(changedOnDiskShown(store.getState()), true);
  });
});

await check('Uitzetten van de standaard tijdens het lezen opent een geldig IFC zonder AutoSave', async () => {
  const file = newHandle(withoutLiteralBytes());
  await withOpenPicker(file, async store => {
    onGetFile = () => store.getState().setUI({ autoSaveByDefault: false });
    await store.getState().openFile();
    assert.equal(store.getState().fileHandle?.name, file.name);
    assert.equal(store.getState().autoSaveToFile, false);
    assert(store.getState().tasks.length > 0);
  });
});

await check('Slepen en kiezen van hetzelfde bestand tijdens het lezen geven maar één schrijvend tabblad', async () => {
  const { openDroppedFiles } = await import('@/state/fileDrop');
  const { droppedFilesFromDataTransfer } = await import('@/services/fileAccess/fileDrop');
  const file = newHandle(withoutLiteralBytes());
  await withOpenPicker(file, async store => {
    const win = window as unknown as Record<string, unknown>;
    let release!: () => void, started!: () => void;
    const holding = new Promise<void>(resolve => { release = resolve; });
    const waiting = new Promise<void>(resolve => { started = resolve; });
    class SlowHandle extends FakeHandle {
      override async getFile() { started(); await holding; return super.getFile(); }
    }
    win.showOpenFilePicker = async () => [new SlowHandle(file.name)];
    const picking = store.getState().openFile();
    await waiting;
    const source = await file.getFile();
    const readOptions = { fingerprintIfc: true };
    const drops = droppedFilesFromDataTransfer({ types: ['Files'], items: [{
      kind: 'file', getAsFile: () => source, getAsFileSystemHandle: async () => file as unknown as FileSystemFileHandle,
    }] }, readOptions);
    try { await openDroppedFiles(store, drops, {} as Parameters<typeof openDroppedFiles>[2], () => false, { readOptions }); }
    finally { release(); await picking; }
    const tabs = store.getState().getOpenDocumentPayloads().filter(t => t.payload.fileHandle?.name === file.name);
    assert.equal(tabs.length, 1);
    assert.equal(tabs[0].payload.autoSaveToFile, true);
  });
});

for (const timing of ['zonder kiezer', 'vóór het lezen met kiezer', 'tijdens het lezen met kiezer']) {
  await check(`AutoSave aanzetten tijdens het slepen, ${timing}: één schrijfbaar tabblad voor de versie met BOM`, async () => {
    const { openDroppedFiles } = await import('@/state/fileDrop');
    const { droppedFilesFromDataTransfer } = await import('@/services/fileAccess/fileDrop');
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...withoutLiteralBytes()]);
    const file = newHandle(bytes);
    await withOpenPicker(file, async store => {
      store.getState().setUI({ autoSaveByDefault: false });
      const readOptions = documentReadOptions(store.getState());
      let reading!: () => void, resume!: () => void, finish!: () => void;
      const started = new Promise<void>(resolve => { reading = resolve; });
      const wait = new Promise<void>(resolve => { resume = resolve; });
      const late = new Promise<void>(resolve => { finish = resolve; });
      class DraggedFile extends File {
        override async text() { reading(); await wait; return super.text(); }
        override async arrayBuffer() { reading(); await wait; return super.arrayBuffer(); }
      }
      class DropHandle extends FakeHandle {
        override async isSameEntry(other: unknown) { await late; return super.isSameEntry(other); }
      }
      const drops = droppedFilesFromDataTransfer({ types: ['Files'], items: [{
        kind: 'file', getAsFile: () => new DraggedFile([bytes], file.name),
        getAsFileSystemHandle: async () => new DropHandle(file.name) as unknown as FileSystemFileHandle,
      }] }, readOptions);
      const dropping = openDroppedFiles(store, drops, {} as Parameters<typeof openDroppedFiles>[2], () => false, { readOptions });
      const names: string[] = [];
      const add = () => { edit(store); names.push(store.getState().tasks.at(-1)!.name); };
      try {
        if (timing !== 'vóór het lezen met kiezer') await started;
        store.getState().setUI({ autoSaveByDefault: true });
        if (timing !== 'zonder kiezer') {
          await started;
          await store.getState().openFile();
          add();
        }
        resume();
        await dropping;
      } finally { resume(); finish(); }
      const tabs = store.getState().getOpenDocumentPayloads().filter(t => t.payload.fileHandle?.name === file.name);
      assert.equal(tabs.length, 1, 'één schrijvend tabblad');
      assert(store.getState().autoSaveToFile);
      add();
      await createFileAutoSaveController({ getState: store.getState, enabled: () => true }).flush();
      assert.equal(store.getState().isDirty, false, 'de ongewijzigde schijfversie laat de bewerking door');
      const saved = await readIfcFromText(new TextDecoder().decode(handleFiles.get(file.name)!));
      for (const name of names) assert(saved.tasks.some(t => t.name === name), name);
    });
  });
}

await check('Bij gelijktijdig openen van hetzelfde IFC maakt AutoSave één tabblad', async () => {
  const { createAppStoreContext } = await loadStore(), { store } = createAppStoreContext();
  store.getState().setUI({ featureFlags: {}, autoSaveByDefault: true });
  const first = newHandle(otherPlainBytes()), other = newHandle(new Uint8Array([0xef, 0xbb, 0xbf, ...withoutLiteralBytes()]));
  const win = window as unknown as Record<string, unknown>;
  const releases: (() => void)[] = [];
  class OtherHandle extends FakeHandle {
    override async isSameEntry(entry: unknown) {
      if (entry === first) await new Promise<void>(resolve => releases.push(resolve));
      return super.isSameEntry(entry);
    }
  }
  const files = [first, new OtherHandle(other.name), new OtherHandle(other.name)];
  win.showOpenFilePicker = async () => [files.shift()];
  win.showSaveFilePicker = () => { throw new Error('niet gebruikt'); };
  try {
    await store.getState().openFile();
    const a = store.getState().openFile(), b = store.getState().openFile();
    await settled();
    releases[0]?.();
    await a;
    releases[1]?.();
    await b;
    assert.equal(store.getState().fileHandle?.name, other.name);
    const tabs = store.getState().getOpenDocumentPayloads().filter(t => t.payload.fileHandle?.name === other.name);
    assert.equal(tabs.length, 1, 'één tabblad voor het tweede bestand');
    assert.ok(tabs[0].payload.autoSaveToFile);
    edit(store);
    await createFileAutoSaveController({ getState: store.getState, enabled: () => true }).flush();
    assert.equal(store.getState().isDirty, false, 'een oorspronkelijk bestand met UTF-8-BOM kan ook worden opgeslagen');
    assert.deepEqual([...handleFiles.get(other.name)!.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  } finally {
    for (const release of releases) release();
    delete win.showOpenFilePicker;
    delete win.showSaveFilePicker;
  }
});

await check('Standaard AutoSave houdt twee Windows-bestanden met alleen een andere hoofdletter uit elkaar', async () => {
  const ipc = desktop();
  try {
    const { createAppStoreContext } = await loadStore(), { store } = createAppStoreContext();
    store.getState().setUI({ featureFlags: {}, autoSaveByDefault: true });
    for (const [name, data] of [['Plan.ifc', otherPlainBytes()], ['plan.ifc', withoutLiteralBytes()]] as const) {
      const path = 'C:\\Werk\\' + name;
      await store.getState().openOpenedFile({ name, content: new TextDecoder().decode(data), ref: { kind: 'path', path } });
      assert.equal(store.getState().filePath, path);
    }
    assert.equal(store.getState().documents.length, 2);
  } finally { ipc.dispose(); }
});

await check('openen van een eigen pad of handle: het veld is de SHA-256 van de gelezen bytes', async () => {
  const ipc = desktop();
  try {
    const path = fileAt('open-pad.ifc', plainBytes());
    const { store } = await openAt({ kind: 'path', path }, plainBytes());
    assert.deepEqual(known(store), onDisk(path));
    assert.equal(origin(store), 'opened', 'openen: de bytes kwamen van het doel');
    assert.equal(store.getState().ifcSource, null, 'een gewone planning houdt geen bronbytes vast');
    assert.equal(fingerprintOf(store)?.plainStep, true, 'de lezing bewees één geldige STEP-planning');
  } finally { ipc.dispose(); }
  const handle = newHandle(modelBytes);
  const { store } = await openAt(handleRef(handle), modelBytes);
  assert.deepEqual(known(store), onHandle(handle));
  assert.equal(origin(store), 'opened');
});

await check('onbekend bij openen zonder eigen bestand, van de site, met de flag uit, in een kopie, na laden in hetzelfde tabblad en na herstel', async () => {
  const { store: withoutTarget } = await openInStore(plainBytes());
  const { readOptionsFor, readsAsBytes } = await import('@/services/formatRegistry');
  assert(readsAsBytes('bron.ifc', readOptionsFor({ ifcForeignContent: true })), 'de bytes-route liep');
  assert.deepEqual(known(withoutTarget), null, 'de browser zonder handle heeft geen eigen bestand');
  const { store: site } = await openAt({ kind: 'site', id: 'bron' }, plainBytes());
  assert.equal(site.getState().siteFileId, 'bron');
  assert.deepEqual(known(site), null, 'op de site is siteFileVersion de versie');
  const ipc = desktop();
  try {
    const offPath = fileAt('open-flag-uit.ifc', plainBytes());
    const { store: off } = await openAt({ kind: 'path', path: offPath }, plainBytes(), undefined, false);
    assert.equal(off.getState().filePath, offPath);
    assert.deepEqual(known(off), null, 'met de flag uit blijft het veld leeg');
    const own = fileAt('kopie-bron.ifc', plainBytes());
    const { store } = await openAt({ kind: 'path', path: own }, plainBytes());
    const original = store.getState().activeDocumentId;
    const copy = store.getState().duplicateDocument();
    assert.deepEqual(known(store, copy), null, 'een kopie heeft geen eigen bestand');
    assert.deepEqual(known(store, original), onDisk(own), 'het origineel houdt zijn hash');
    store.getState().switchDocument(original);
    assert.equal(origin(store), 'opened', 'een tabbladwissel houdt de herkomst');
    const changedText = new TextDecoder().decode(plainBytes()).replace("'Zuidas Office Building'", "'Zuidas, gewijzigd'");
    const changed = await readIfcFromText(changedText, undefined, { ifcBytes: true });
    assert(changed.ifcSource && changed.ifcSource.sha256 !== onDisk(own).sha256, 'een bron met andere bytes dan het eigen bestand');
    store.getState().applyProjectEdit(changed);
    assert.deepEqual(known(store), onDisk(own), 'IFC toepassen schrijft het eigen bestand niet: de hash blijft');
    assert.equal(origin(store), 'opened', 'IFC toepassen: de herkomst blijft');
    store.getState().loadState(changed);
    assert.equal(store.getState().filePath, own);
    assert.deepEqual(known(store), null, 'laden in hetzelfde tabblad: wat geladen is, kwam niet van het eigen bestand');
    const restored = payloadFromInput({
      ...recoveryInputFromParsed(changed, { id: 'hersteld', filePath: own, isDirty: true, datesAsRecorded: false }), sourceRestored: true,
    });
    assert.equal(restored.knownTargetFingerprint, null, 'een hersteld tabblad weet niet wat er intussen op schijf gebeurde');
  } finally { ipc.dispose(); }
});

for (const route of ['opslagworker', 'hoofdthread', 'worker start niet'] as const) {
  await check(`rij 8, Ctrl+S van een gewone planning op het eigen pad (${route}): de hash van wat er nu op schijf staat`, async () => {
    const sw = route === 'opslagworker' ? saveWorker() : null;
    const fallback = route === 'worker start niet' ? createIfcSaveWorker({ createWorker: () => null }) : null;
    const ipc = desktop(), path = fileAt(`ctrl-s-${route.replace(/ /g, '-')}.ifc`, plainBytes());
    try {
      const { store } = await openAt({ kind: 'path', path }, plainBytes(), sw?.compute ?? fallback?.compute);
      const opened = known(store);
      for (const round of [1, 2]) {
        const before = onDisk(path).byteLength;
        edit(store);
        const { result, digests } = await digestsOf(path, () => ctrlS(store));
        assert.equal(result, true, `ronde ${round}`);
        assert.notEqual(onDisk(path).byteLength, before, `ronde ${round}: de grootte veranderde`);
        assert.deepEqual(known(store), onDisk(path), `ronde ${round}`);
        assert.equal(origin(store), 'written', `ronde ${round}: zelf geschreven`);
        const ours = digests.filter(entry => entry.sha256 === known(store)!.sha256);
        assert.deepEqual(ours.map(entry => entry.onDisk), [true], `ronde ${round}: één hash van de geschreven bytes, pas als ze op schijf staan`);
      }
      assert.notDeepEqual(known(store), opened);
      if (sw) assert.deepEqual(sw.results().map(result => result.kind === 'writer' && !('sha256' in result)), [true, true], 'de worker antwoordt zonder hash');
      assert.deepEqual(errors(store), []);
    } finally { ipc.dispose(); sw?.dispose(); fallback?.dispose(); }
  });
}

await check('rij 8, Ctrl+S die eindigt terwijl het tabblad slaapt: de hash komt in het slapende tabblad', async () => {
  const ipc = desktop(), path = fileAt('ctrl-s-slapend.ifc', plainBytes());
  let armed = false, reached!: () => void, release!: () => void;
  const atGate = new Promise<void>(resolve => { reached = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const held: IfcOutputCompute = async job => {
    if (armed) { reached(); await gate; }
    return computeIfcOutputHere(job);
  };
  try {
    const { store } = await openAt({ kind: 'path', path }, plainBytes(), held);
    const sleeping = store.getState().activeDocumentId, before = onDisk(path).byteLength;
    edit(store);
    armed = true;
    const saved = ctrlS(store);
    await atGate;
    const other = store.getState().duplicateDocument();
    assert.equal(store.getState().activeDocumentId, other, 'het tabblad slaapt tijdens het rekenen');
    release();
    assert.equal(await saved, true);
    assert.notEqual(onDisk(path).byteLength, before, 'de grootte veranderde');
    assert.deepEqual(known(store, sleeping), onDisk(path), 'het slapende tabblad kent de nieuwe versie');
    assert.equal(origin(store, sleeping), 'written');
    assert.deepEqual(known(store, other), null, 'de kopie heeft geen eigen bestand');
    assert.deepEqual(errors(store), []);
  } finally { ipc.dispose(); }
});

function holdWriteQueue() {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const preceding = runProjectFileWrite(() => gate, () => undefined);
  return { release, preceding };
}

for (const [label, flag, hasModel, saveAs] of [
  ['standaard IFC', false, false, false],
  ['gecontroleerde IFC', true, false, false],
  ['IFC met gebouwmodel', true, true, false],
  ['Opslaan als', true, false, true],
] as const) {
  await check(`1814, wachtende desktopopslag na tabbladwissel: ${label}`, async () => {
    const ipc = desktop();
    const data = hasModel ? modelBytes : plainBytes();
    const path = fileAt('wachtende-opslag.ifc', data), otherPath = fileAt('ander-tabblad.ifc', otherPlainBytes());
    const chosen = join(dir, 'wachtende-opslag-als.ifc');
    ipc.choose(chosen);
    const queue = holdWriteQueue();
    try {
      const { store } = await openAt({ kind: 'path', path }, data, undefined, flag);
      const original = store.getState().activeDocumentId;
      const taskIds = new Set(store.getState().tasks.map(task => task.id));
      edit(store);
      const task = store.getState().tasks.find(candidate => !taskIds.has(candidate.id));
      assert(task);
      const waiting = saveAs ? store.getState().saveFileAs() : ctrlS(store);
      assert.equal(store.getState().documents.find(doc => doc.id === original)?.saveState?.saving, 1);
      const other = store.getState().duplicateDocument();
      store.getState().setFilePath(otherPath);
      edit(store);
      const before = onDisk(path), otherBefore = onDisk(otherPath);
      const callStart = ipc.calls.length;
      queue.release();
      assert.equal(await waiting, saveAs ? undefined : false);
      const state = store.getState();
      const inactive = state.documents.find(doc => doc.id === original)!;
      assert.equal(state.activeDocumentId, other);
      assert.equal(state.isDirty, true);
      assert.equal(inactive.payload!.isDirty, true);
      assert.equal(inactive.saveState?.saving ?? 0, 0);
      assert.deepEqual(onDisk(path), before);
      assert.deepEqual(onDisk(otherPath), otherBefore);
      assert.equal(existsSync(chosen), false);
      assert.equal(ipc.picks(), 0);
      assert.deepEqual(ipc.calls.slice(callStart).filter(call => call.wrote || /rename|remove|place_file_exclusive/.test(call.command)), []);
      assert.deepEqual(state.ui.notifications.filter(n => n.severity === 'error').map(n => [n.messageKey, n.detail]),
        [['notifications.saveFailed', basename(path)]]);
      if (!hasModel && !saveAs) {
        store.getState().switchDocument(original);
        assert.equal(await ctrlS(store), true);
        assert.equal(store.getState().isDirty, false);
        const reopened = await readIfcFromText(readFileSync(path, 'utf8'));
        assert(reopened.tasks.some(candidate => candidate.id === task.id && candidate.name === task.name));
        assert.deepEqual(onDisk(otherPath), otherBefore);
      }
    } finally {
      queue.release();
      await queue.preceding;
      ipc.dispose();
    }
  });
}

await check('1814, een wachtende Ctrl+S voor een browserhandle meldt de bestandsnaam en schrijft niets', async () => {
  const handle = newHandle(plainBytes());
  const { store } = await openAt(handleRef(handle), plainBytes());
  const original = store.getState().activeDocumentId, before = onHandle(handle);
  edit(store);
  const queue = holdWriteQueue();
  try {
    const waiting = ctrlS(store);
    const other = store.getState().duplicateDocument();
    queue.release();
    assert.equal(await waiting, false);
    const state = store.getState();
    assert.equal(state.activeDocumentId, other);
    assert.equal(state.documents.find(doc => doc.id === original)?.payload?.isDirty, true);
    assert.deepEqual(onHandle(handle), before);
    assert.deepEqual(state.ui.notifications.filter(n => n.severity === 'error').map(n => [n.messageKey, n.detail]),
      [['notifications.saveFailed', 'bron.ifc']]);
  } finally { queue.release(); await queue.preceding; }
});

for (const route of ['versie', 'conflictkopie', 'schemavraag', 'ankervraag', 'geen basisversie'] as const) {
  await check(`1814, wachtende Ctrl+S op de site: ${route}`, async () => {
    const win = window as unknown as Record<string, unknown>;
    const requests: { id?: string; baseVersion?: string; text: string }[] = [];
    let questions = 0;
    setIfcSchemaAsker(async () => { questions++; return 'IFC4'; });
    setDependentAnchorAsker(async () => { questions++; return true; });
    const readMethods = { list: async () => [], versions: async () => [], open: async () => null };
    win.openaecHost = route === 'conflictkopie' ? {
      ...readMethods,
      save: async (data: Uint8Array, { id, expectedVersion }: { id?: string; expectedVersion?: string }) => {
        requests.push({ id, baseVersion: expectedVersion, text: new TextDecoder().decode(data) });
        return { id: 'kopie', name: 'conflict.ifc', version: 'v2' };
      },
    } : { storage: {
      ...readMethods,
      save: async ({ id, baseVersion, data }: { id?: string; baseVersion?: string; data: Blob }) => {
        requests.push({ id, baseVersion, text: await data.text() });
        return { id: 'bron', name: 'bron.ifc', version: 'v2' };
      },
    } };
    const queue = holdWriteQueue();
    try {
      const data = plainBytes();
      const { store } = await openAt({ kind: 'site', id: 'bron' }, data, undefined, false);
      store.setState(s => {
        s.siteFileVersion = route === 'geen basisversie' ? null : 'v1';
        if (route === 'schemavraag') s.project.ifcSchemaUnconfirmed = 'IFC4';
      });
      const original = store.getState().activeDocumentId;
      const taskName = 'Gewijzigde taak in de wachtende siteversie';
      store.getState().addTask({ name: taskName });
      if (route === 'ankervraag') {
        store.getState().runCPM();
        const task = store.getState().tasks.find(candidate => candidate.name === taskName);
        assert(task);
        store.getState().setUI({ dependentProjects: [{
          documentId: original, projectId: store.getState().project.id,
          links: [{ projectId: 'afnemer', projectName: 'Afnemer', taskId: 'a1', taskName: 'Aansluiting',
            ownTaskId: task.id, linkId: 'x', direction: 'predecessor', relType: 'FS', anchorDate: '2000-01-01T00:00' }],
        }] });
      }
      const waiting = ctrlS(store);
      const other = store.getState().duplicateDocument();
      queue.release();
      const maySave = route === 'versie' || route === 'conflictkopie';
      assert.equal(await waiting, maySave);
      const state = store.getState();
      assert.equal(state.activeDocumentId, other);
      const saved = state.documents.find(doc => doc.id === original)?.payload;
      assert.equal(saved?.isDirty, !maySave);
      assert.equal(questions, 0);
      if (maySave) {
        assert.equal(requests.length, 1);
        assert.equal(requests[0].id, 'bron');
        assert.equal(requests[0].baseVersion, 'v1');
        const reopened = await readIfcFromText(requests[0].text);
        assert(reopened.tasks.some(task => task.name === taskName));
        assert.equal(saved?.siteFileVersion, 'v2');
        assert.equal(saved?.siteFileId, route === 'conflictkopie' ? 'kopie' : 'bron');
        assert.deepEqual(errors(store), []);
      } else {
        assert.deepEqual(requests, []);
        assert.deepEqual(errors(store), ['notifications.saveFailed']);
      }
    } finally {
      queue.release();
      await queue.preceding;
      delete win.openaecHost;
      resetIfcSchemaAsker();
      resetDependentAnchorAsker();
    }
  });
}

await check('rij 8, Ctrl+S van een gewone planning via de eigen handle, met en zonder opslagworker', async () => {
  for (const sw of [saveWorker(), null]) {
    const handle = newHandle(plainBytes());
    try {
      const { store } = await openAt(handleRef(handle), plainBytes(), sw?.compute);
      const opened = known(store);
      edit(store);
      assert.equal(await ctrlS(store), true);
      assert.notDeepEqual(onHandle(handle), opened);
      assert.deepEqual(known(store), onHandle(handle));
      assert.equal(origin(store), 'written');
    } finally { sw?.dispose(); }
  }
});

await check('rij 3, Ctrl+S met een gebouwmodel op het eigen pad: de hash van de vervanging', async () => {
  const ipc = desktop(), path = fileAt('model-pad.ifc', modelBytes);
  try {
    const { store } = await openAt({ kind: 'path', path }, modelBytes);
    const unregister = recoveryRounds(store);
    try {
      edit(store);
      assert.equal(await ctrlS(store), true);
      assert.notDeepEqual(onDisk(path), print(modelBytes));
      assert.deepEqual(known(store), onDisk(path));
      assert.equal(known(store)!.sha256, store.getState().ifcSource!.sha256);
      assert.equal(origin(store), 'written', 'de merge is zelf geschreven');
    } finally { unregister(); await clearRecovery(); }
  } finally { ipc.dispose(); }
});

await check('rij 2, Ctrl+S met een gebouwmodel via de eigen handle: de hash van de vervanging', async () => {
  const handle = newHandle(modelBytes);
  const { store } = await openAt(handleRef(handle), modelBytes);
  const unregister = recoveryRounds(store);
  try {
    edit(store);
    assert.equal(await ctrlS(store), true);
    assert.notDeepEqual(onHandle(handle), print(modelBytes));
    assert.deepEqual(known(store), onHandle(handle));
    assert.equal(origin(store), 'written');
  } finally { unregister(); await clearRecovery(); }
});

await check('rij 4 en 5, Opslaan als op de desktop (nieuwe naam, bestaand bestand, Ctrl+S zonder doel): de hash van het nieuwe doel', async () => {
  const sw = saveWorker(), ipc = desktop(), own = fileAt('als-eigen.ifc', plainBytes());
  try {
    const { store } = await openAt({ kind: 'path', path: own }, plainBytes(), sw.compute);
    const opened = known(store);
    edit(store);
    const fresh = join(dir, 'als-nieuw.ifc'); ipc.choose(fresh);
    await store.getState().saveFileAs();
    assert.equal(store.getState().filePath, fresh);
    assert.deepEqual(known(store), onDisk(fresh), 'rij 4: de nieuwe naam');
    assert.equal(origin(store), 'written', 'rij 4');
    assert.notDeepEqual(known(store), opened);
    edit(store);
    const existing = fileAt('als-bestaand.ifc', otherPlainBytes()); ipc.choose(existing);
    await store.getState().saveFileAs();
    assert.equal(store.getState().filePath, existing);
    assert.deepEqual(known(store), onDisk(existing), 'rij 5: over een bestaand bestand');
    assert.equal(origin(store), 'written', 'rij 5');
    edit(store);
    store.setState(s => { s.filePath = null; });
    const viaCtrlS = join(dir, 'als-ctrl-s.ifc'); ipc.choose(viaCtrlS);
    assert.equal(await ctrlS(store), true);
    assert.equal(store.getState().filePath, viaCtrlS);
    assert.deepEqual(known(store), onDisk(viaCtrlS), 'rij 4: de bestandskiezer van Ctrl+S');
    assert.equal(origin(store), 'written', 'rij 4, Ctrl+S');
    assert.deepEqual(errors(store), []);
  } finally { ipc.dispose(); sw.dispose(); }
});

await check('rij 4, Opslaan als met een gebouwmodel naar een nieuwe naam: de hash van de geschreven merge', async () => {
  const ipc = desktop(), own = fileAt('als-model.ifc', modelBytes);
  try {
    const { store } = await openAt({ kind: 'path', path: own }, modelBytes);
    edit(store);
    const fresh = join(dir, 'als-model-nieuw.ifc'); ipc.choose(fresh);
    await store.getState().saveFileAs();
    assert.equal(store.getState().filePath, fresh);
    assert.deepEqual(known(store), onDisk(fresh));
    assert.equal(origin(store), 'written');
    assert.deepEqual(onDisk(own), print(modelBytes), 'het origineel bleef staan');
  } finally { ipc.dispose(); }
});

for (const kind of ['nieuw', 'versie', 'conflictkopie'] as const) {
  const row = kind === 'nieuw' ? 1 : kind === 'versie' ? 7 : 6;
  await check(`rij ${row}, de site (${kind}): onbekend, ook als het tabblad eerst een hash had`, async () => {
    const win = window as unknown as Record<string, unknown>;
    win.openaecHost = kind === 'conflictkopie' ? {
      list: async () => [], versions: async () => [], open: async () => null,
      save: async () => ({ id: 'kopie', name: 'conflict.ifc', version: 'v9', conflictCopy: true }),
    } : { storage: {
      list: async () => [], versions: async () => [], open: async () => null,
      save: async (request: { id?: string }) => ({ id: request.id ?? 'nieuw', name: 'hostnaam.ifc', version: 'v2' }),
    } };
    setSiteSaveAsker(async () => ({ kind: 'site', name: 'nieuw.ifc' }));
    try {
      const handle = newHandle(modelBytes);
      const { store } = kind === 'nieuw' ? await openAt(handleRef(handle), modelBytes) : await openAt({ kind: 'site', id: 'bron' }, modelBytes);
      if (kind === 'nieuw') assert.deepEqual(known(store), onHandle(handle));
      else store.setState(s => { s.siteFileVersion = 'v1'; s.knownTargetFingerprint = { ...print(modelBytes), origin: 'opened' }; });
      edit(store);
      if (kind === 'nieuw') await store.getState().saveFileAs();
      else assert.equal(await ctrlS(store), true);
      assert.equal(store.getState().siteFileId, kind === 'nieuw' ? 'nieuw' : kind === 'versie' ? 'bron' : 'kopie');
      assert.equal(store.getState().isDirty, false, 'de opslag lukte');
      assert.deepEqual(known(store), null);
    } finally { delete win.openaecHost; resetSiteAskers(); }
  });
}

await check('rij 9 en 11, een gebouwmodel dat als download eindigt (Ctrl+S zonder doel, Opslaan als): onbekend', async () => {
  const browser = browserDownload();
  try {
    const { store } = await openInStore(modelBytes);
    store.setState(s => { s.knownTargetFingerprint = { ...print(modelBytes), origin: 'opened' }; });
    edit(store);
    await ctrlS(store);
    assert.equal(browser.downloads.length, 1, 'rij 9: een download');
    assert.deepEqual(known(store), null, 'rij 9');
    const handle = newHandle(modelBytes);
    const { store: viaHandle } = await openAt(handleRef(handle), modelBytes);
    assert.deepEqual(known(viaHandle), onHandle(handle));
    edit(viaHandle);
    await viaHandle.getState().saveFileAs();
    assert.equal(browser.downloads.length, 2, 'rij 11: een download');
    assert.deepEqual(onHandle(handle), print(modelBytes), 'het eigen bestand bleef staan');
    assert.deepEqual(known(viaHandle), null, 'rij 11');
  } finally { browser.dispose(); }
});

await check('rij 10 en 12, de bestandskiezer van de browser: de hash van de gekozen handle, met en zonder opslagworker', async () => {
  for (const sw of [saveWorker(), null]) {
    const picker = browserPicker();
    try {
      const { store } = await openAt(null, plainBytes(), sw?.compute);
      assert.deepEqual(known(store), null);
      edit(store);
      assert.equal(await ctrlS(store), true);
      assert.equal(picker.picked.length, 1);
      assert.deepEqual(known(store), onHandle(picker.picked[0]!), 'rij 10');
      assert.equal(origin(store), 'written', 'rij 10');
      edit(store);
      await store.getState().saveFileAs();
      assert.equal(picker.picked.length, 2);
      assert.deepEqual(known(store), onHandle(picker.picked[1]!), 'rij 12');
      assert.equal(origin(store), 'written', 'rij 12');
      assert.deepEqual(errors(store), []);
    } finally { picker.dispose(); sw?.dispose(); }
  }
});

await check('rij 10 en 12, een gewone planning die als download eindigt: onbekend, ook na een eigen handle', async () => {
  const browser = browserDownload(), handle = newHandle(plainBytes());
  try {
    const { store } = await openAt(handleRef(handle), plainBytes());
    assert.deepEqual(known(store), onHandle(handle));
    edit(store);
    await store.getState().saveFileAs();
    assert.equal(browser.downloads.length, 1, 'rij 12: een download');
    assert.equal(store.getState().fileHandle, null);
    assert.deepEqual(known(store), null, 'rij 12');
    edit(store);
    store.setState(s => { s.knownTargetFingerprint = { ...onHandle(handle), origin: 'written' }; });
    await ctrlS(store);
    assert.equal(browser.downloads.length, 2, 'rij 10: een download');
    assert.deepEqual(known(store), null, 'rij 10');
  } finally { browser.dispose(); }
});

for (const route of ['opslagworker', 'hoofdthread'] as const) {
  await check(`rij 13, Automatisch opslaan van een gewone planning naar het eigen pad (${route}): de hash van de ronde`, async () => {
    const sw = route === 'opslagworker' ? saveWorker() : null, ipc = desktop(), path = fileAt(`auto-${route}.ifc`, plainBytes());
    try {
      const { store } = await openAt({ kind: 'path', path }, plainBytes(), sw?.compute);
      const opened = known(store);
      store.getState().setAutoSaveToFile(true);
      const controller = createFileAutoSaveController({ getState: store.getState, enabled: () => true, compute: sw?.compute });
      for (const round of [1, 2]) {
        const before = onDisk(path).byteLength;
        edit(store);
        const { digests } = await digestsOf(path, () => controller.flush());
        assert.equal(store.getState().isDirty, false, `ronde ${round} schreef`);
        assert.notEqual(onDisk(path).byteLength, before, `ronde ${round}: de grootte veranderde`);
        assert.deepEqual(known(store), onDisk(path), `ronde ${round}`);
        assert.equal(origin(store), 'written', `ronde ${round}: zelf geschreven`);
        const ours = digests.filter(entry => entry.sha256 === known(store)!.sha256);
        assert.deepEqual(ours.map(entry => entry.onDisk), [true], `ronde ${round}: één hash van de geschreven bytes, pas als ze op schijf staan`);
      }
      assert.notDeepEqual(known(store), opened);
      if (sw) assert.deepEqual(sw.results().map(result => result.kind === 'writer' && !('sha256' in result)), [true, true], 'de worker antwoordt zonder hash');
    } finally { ipc.dispose(); sw?.dispose(); }
  });
}

await check('rij 13, Automatisch opslaan met een gebouwmodel naar het eigen pad: de hash van de vervanging', async () => {
  const ipc = desktop(), path = fileAt('auto-model.ifc', modelBytes);
  try {
    const { store } = await openAt({ kind: 'path', path }, modelBytes);
    const unregister = recoveryRounds(store);
    try {
      edit(store);
      let now = 5_000_000;
      store.getState().setAutoSaveToFile(true);
      const controller = createFileAutoSaveController({ getState: store.getState, enabled: () => true, now: () => now });
      controller.observe();
      now += 31_000;
      await controller.flushModels();
      assert.equal(store.getState().isDirty, false, 'de ronde schreef');
      assert.notDeepEqual(onDisk(path), print(modelBytes));
      assert.deepEqual(known(store), onDisk(path));
      assert.equal(origin(store), 'written');
    } finally { unregister(); await clearRecovery(); }
  } finally { ipc.dispose(); }
});

await check('A2, Exporteren → IFC en de export met de resourcebibliotheek over het eigen bestand: de vingerafdruk van de geschreven bytes; elders blijft de hash', async () => {
  const ipc = desktop(), own = fileAt('export-eigen.ifc', plainBytes());
  try {
    const { store } = await openAt({ kind: 'path', path: own }, plainBytes());
    const opened = known(store);
    edit(store);
    ipc.choose(join(dir, 'export-ander.ifc'));
    assert((await store.getState().exportAs('ifc')).ok);
    assert.deepEqual(known(store), opened, 'een ander bestand: het eigen bestand is niet veranderd');
    assert.equal(origin(store), 'opened', 'een ander bestand: de herkomst blijft');
    assert.deepEqual(onDisk(own), opened);
    ipc.choose(own);
    assert((await store.getState().exportAs('ifc')).ok);
    assert.notDeepEqual(onDisk(own), opened, 'de export schreef het eigen bestand');
    assert.deepEqual(known(store), onDisk(own), 'Exporteren → IFC');
    assert.equal(origin(store), 'written', 'Exporteren → IFC over het eigen bestand is een eigen schrijfactie');
    assert.equal(await ctrlS(store), true);
    assert.deepEqual(known(store), onDisk(own));
    const companyId = store.getState().seedDemoLibrary();
    store.getState().setProject({ companyId, companyName: 'Proefbedrijf' });
    edit(store);
    const library = join(dir, 'export-bibliotheek.ifc'), picks = ipc.picks();
    ipc.choose(own); ipc.onPick(() => { if (ipc.picks() === picks + 2) ipc.choose(library); });
    const beforePool = onDisk(own);
    const pooled = await store.getState().exportProjectWithPool();
    assert(pooled.ok && !pooled.cancelled);
    assert(existsSync(library));
    assert.notDeepEqual(onDisk(own), beforePool, 'de export schreef het eigen bestand');
    assert.deepEqual(known(store), onDisk(own), 'export met de resourcebibliotheek');
    assert.equal(origin(store), 'written', 'export met de resourcebibliotheek');
    assert.equal(await ctrlS(store), true);
    const saved = known(store);
    const loose = join(dir, 'bibliotheek-los.ifc');
    ipc.onPick(() => {}); ipc.choose(loose);
    await store.getState().exportLibrary(companyId);
    assert(existsSync(loose), 'het bibliotheekbestand is geschreven');
    assert.deepEqual(known(store), saved, 'het bibliotheekbestand is niet het eigen bestand');
    assert.deepEqual(onDisk(own), saved);
  } finally { ipc.dispose(); }
});

await check('A2, planner_export_ifc met overwrite over het eigen bestand: de vingerafdruk van de geschreven bytes; elders blijft de hash', async () => {
  const { fileTools, fileToolDeps } = await import('@/services/mcp/tools/fileTools');
  const { createMcpContext } = await import('@/services/mcp/context');
  const { createMcpTransactions } = await import('@/state/runtime/createMcpTransactions');
  const ipc = desktop(), own = fileAt('mcp-eigen.ifc', plainBytes()), previous = fileToolDeps.getFs;
  fileToolDeps.getFs = async () => ({
    homeDir: async () => dir, exists: async (path: string) => existsSync(path),
    stat: async (path: string) => { const info = statSync(path); return { isFile: info.isFile(), dev: info.dev, ino: info.ino }; },
    scanTarget: async () => null,
    writeTextFile: async (path: string, content: string) => { writeFileSync(path, content); },
    readTextFile: async (path: string) => readFileSync(path, 'utf8'), readFile: async (path: string) => new Uint8Array(readFileSync(path)),
  });
  try {
    const context = await openAt({ kind: 'path', path: own }, plainBytes());
    const opened = known(context.store);
    edit(context.store);
    const tool = fileTools.find(t => t.name === 'planner_export_ifc')!;
    const run = (path: string) => tool.handler({ path, overwrite: true },
      createMcpContext(context, createMcpTransactions(context), { ensureBackup: async () => null, markDuplicateBorn: () => {} }));
    assert.equal((await run(join(dir, 'mcp-ander.ifc'))).ok, true);
    assert.deepEqual(known(context.store), opened);
    assert.equal((await run(own)).ok, true);
    assert.notDeepEqual(onDisk(own), opened, 'de export schreef het eigen bestand');
    assert.deepEqual(known(context.store), onDisk(own));
    assert.equal(origin(context.store), 'written', 'planner_export_ifc');
  } finally { fileToolDeps.getFs = previous; ipc.dispose(); }
});

await check('ronde 1: de resourcebibliotheek over de eigen handle in de browser (Bestand → Bibliotheek en de export met de resourcebibliotheek): de vingerafdruk van de bibliotheekbytes op die handle', async () => {
  const win = window as unknown as Record<string, unknown>, answers: FakeHandle[] = [];
  win.showOpenFilePicker = () => { throw new Error('niet gebruikt'); };
  win.showSaveFilePicker = async () => answers.shift()!;
  const own = newHandle(plainBytes()), other = newHandle(new Uint8Array());
  const text = (handle: FakeHandle) => new TextDecoder().decode(handleFiles.get(handle.name)!);
  try {
    const { store } = await openAt(handleRef(own), plainBytes());
    const companyId = store.getState().seedDemoLibrary();
    store.getState().setProject({ companyId, companyName: 'Proefbedrijf' });
    edit(store);
    assert.equal(await ctrlS(store), true);
    assert.deepEqual(known(store), onHandle(own));
    assert.equal(text(own).includes('IFCTASK('), true, 'eerst staat de planning op de eigen handle');
    answers.push(own);
    await store.getState().exportLibrary(companyId);
    assert.equal(answers.length, 0, 'de kiezer gaf de eigen handle');
    assert.equal(text(own).includes('IFCTASK('), false, 'nu staat de bibliotheek, zonder taken, op de eigen handle');
    assert.deepEqual(known(store), onHandle(own), 'Bestand → Bibliotheek');
    assert.equal(origin(store), 'written', 'Bestand → Bibliotheek');
    edit(store);
    assert.equal(await ctrlS(store), true);
    assert.deepEqual(known(store), onHandle(own));
    answers.push(other, own);
    const pooled = await store.getState().exportProjectWithPool();
    assert(pooled.ok && !pooled.cancelled);
    assert.equal(answers.length, 0, 'twee kiezers: het projectbestand en de bibliotheek');
    assert.equal(text(other).includes('IFCTASK('), true, 'het projectbestand staat op de andere handle');
    assert.equal(text(own).includes('IFCTASK('), false, 'de bibliotheek staat op de eigen handle');
    assert.deepEqual(known(store), onHandle(own), 'export met de resourcebibliotheek');
    assert.deepEqual(errors(store), []);
  } finally { delete win.showOpenFilePicker; delete win.showSaveFilePicker; }
});

await check('openen: gaat de flag uit tussen het lezen van de bytes en het activeren, dan onbekend', async () => {
  const ipc = desktop(), path = fileAt('open-flag-wissel.ifc', plainBytes());
  try {
    const { createAppStoreContext } = await loadStore(), { store } = createAppStoreContext();
    store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
    let waited = false;
    await store.getState().openOpenedFile({ name: basename(path), content: '', bytes: plainBytes(), ref: { kind: 'path', path } }, undefined, {
      waitWhile: () => {
        if (waited) return false;
        waited = true;
        store.setState(s => { s.ui.featureFlags = {}; });
        return true;
      },
    });
    await settledAfterOpen(store);
    assert.equal(waited, true);
    assert.equal(store.getState().filePath, path);
    assert.deepEqual(known(store), null);
  } finally { ipc.dispose(); }
});

await check('met de flag uit: geen hash in verzoek of antwoord van de worker, het veld blijft onbekend, de bytes zoals main ze schrijft', async () => {
  const sw = saveWorker(), ipc = desktop(), own = fileAt('flag-uit.ifc', plainBytes());
  try {
    const { store } = await openAt({ kind: 'path', path: own }, plainBytes(), sw.compute, false);
    assert.deepEqual(known(store), null, 'openen');
    edit(store);
    const viaCtrlS = writeIFC(buildWriteIFCInput(store.getState(), 'merge'));
    assert.equal(await ctrlS(store), true);
    assert.equal(readFileSync(own, 'utf8'), viaCtrlS, 'Ctrl+S');
    assert.deepEqual(known(store), null, 'Ctrl+S');
    edit(store);
    const viaSaveAs = writeIFC(buildWriteIFCInput(store.getState(), 'merge')), target = join(dir, 'flag-uit-als.ifc');
    ipc.choose(target);
    await store.getState().saveFileAs();
    assert.equal(store.getState().filePath, target);
    assert.equal(readFileSync(target, 'utf8'), viaSaveAs, 'Opslaan als');
    assert.deepEqual(known(store), null, 'Opslaan als');
    store.getState().setAutoSaveToFile(true);
    edit(store);
    const viaAutoSave = writeIFC(buildWriteIFCInput(store.getState(), 'merge'));
    await createFileAutoSaveController({ getState: store.getState, enabled: () => true, compute: sw.compute }).flush();
    assert.equal(readFileSync(target, 'utf8'), viaAutoSave, 'Automatisch opslaan');
    assert.deepEqual(known(store), null, 'Automatisch opslaan');
    assert.deepEqual(sw.jobs().map(job => Object.keys(job)), [['kind', 'input'], ['kind', 'input'], ['kind', 'input']]);
    assert.deepEqual(sw.results().map(result => Object.keys(result)),
      [['kind', 'bytes', 'literalCalendarIds'], ['kind', 'bytes', 'literalCalendarIds'], ['kind', 'bytes', 'literalCalendarIds']]);
  } finally { ipc.dispose(); sw.dispose(); }
});

await check('de flag gaat midden in de sessie aan: onbekend tot de eerste opslag met de flag aan; weer uit: onbekend na de volgende opslag', async () => {
  const ipc = desktop(), own = fileAt('flag-later.ifc', plainBytes());
  try {
    const { store } = await openAt({ kind: 'path', path: own }, plainBytes(), undefined, false);
    store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
    assert.deepEqual(known(store), null);
    edit(store);
    assert.equal(await ctrlS(store), true);
    assert.deepEqual(known(store), onDisk(own));
    store.setState(s => { s.ui.featureFlags = {}; });
    edit(store);
    assert.equal(await ctrlS(store), true);
    assert.deepEqual(known(store), null);
  } finally { ipc.dispose(); }
});

await check('een mislukte schrijfactie naar het eigen pad maakt het veld onbekend; een geweigerde opslag laat het staan', async () => {
  const ipc = desktop(), own = fileAt('mislukt.ifc', plainBytes());
  try {
    const { store } = await openAt({ kind: 'path', path: own }, plainBytes());
    assert.deepEqual(known(store), onDisk(own));
    edit(store);
    ipc.faults.writeErrorAfter = 0;
    try { assert.equal(await quietly(() => ctrlS(store)), false); } finally { ipc.faults.writeErrorAfter = null; }
    assert.deepEqual(errors(store), ['notifications.saveFailed']);
    assert.deepEqual(onDisk(own), print(plainBytes()), 'via het halffabricaat bleef het bestand heel');
    assert.deepEqual(known(store), null, 'Ctrl+S: na een mislukte schrijfactie weet de app niet wat er staat');
    assert.equal(await ctrlS(store), true);
    assert.deepEqual(known(store), onDisk(own));
    store.getState().setAutoSaveToFile(true);
    edit(store);
    ipc.faults.writeErrorAfter = 0;
    try { await quietly(() => createFileAutoSaveController({ getState: store.getState, enabled: () => true }).flush()); }
    finally { ipc.faults.writeErrorAfter = null; }
    assert.equal(store.getState().isDirty, true, 'de ronde schreef niet');
    assert.deepEqual(known(store), null, 'Automatisch opslaan');
    const real = fileAt('mislukt-echt.ifc', plainBytes()), link = join(dir, 'mislukt-link.ifc');
    symlinkSync(real, link);
    const { store: linked } = await openAt({ kind: 'path', path: link }, plainBytes());
    assert.deepEqual(known(linked), onDisk(link));
    edit(linked);
    ipc.faults.directWriteError = 'proef: de directe schrijfactie op het gelinkte doel mislukt';
    try { assert.equal(await quietly(() => ctrlS(linked)), false); } finally { ipc.faults.directWriteError = null; }
    assert.deepEqual(known(linked), null, 'een gelinkt doel wordt direct geschreven');
  } finally { ipc.dispose(); }
  const handle = newHandle(modelBytes);
  const { store } = await openAt(handleRef(handle), modelBytes);
  const opened = known(store);
  handleFiles.set(handle.name, plainBytes());
  edit(store);
  assert.equal(await ctrlS(store), false, 'de doelbewaking weigert');
  assert.deepEqual(known(store), opened);
  assert.notDeepEqual(onHandle(handle), opened, 'een ander programma schreef het bestand; de app niet');
});

type ExportRoute = 'exportAs' | 'pool-project' | 'pool-library' | 'library' | 'mcp';
type ExportTarget = 'eigen' | 'alias' | 'ander' | 'annuleren';
const exportRoutes: ExportRoute[] = ['exportAs', 'pool-project', 'pool-library', 'library', 'mcp'];
const exportCells: Record<'linux' | 'windows', Record<ExportTarget, Record<ExportRoute, 'bijgewerkt' | 'behouden' | 'geweigerd' | 'n.v.t.'>>> = {
  linux: {
    eigen: { exportAs: 'bijgewerkt', 'pool-project': 'bijgewerkt', 'pool-library': 'geweigerd', library: 'geweigerd', mcp: 'bijgewerkt' },
    alias: { exportAs: 'bijgewerkt', 'pool-project': 'bijgewerkt', 'pool-library': 'geweigerd', library: 'geweigerd', mcp: 'bijgewerkt' },
    ander: { exportAs: 'behouden', 'pool-project': 'behouden', 'pool-library': 'behouden', library: 'behouden', mcp: 'behouden' },
    annuleren: { exportAs: 'behouden', 'pool-project': 'behouden', 'pool-library': 'behouden', library: 'behouden', mcp: 'n.v.t.' },
  },
  windows: {
    eigen: { exportAs: 'bijgewerkt', 'pool-project': 'bijgewerkt', 'pool-library': 'geweigerd', library: 'geweigerd', mcp: 'bijgewerkt' },
    alias: { exportAs: 'bijgewerkt', 'pool-project': 'bijgewerkt', 'pool-library': 'bijgewerkt', library: 'bijgewerkt', mcp: 'bijgewerkt' },
    ander: { exportAs: 'behouden', 'pool-project': 'behouden', 'pool-library': 'behouden', library: 'behouden', mcp: 'behouden' },
    annuleren: { exportAs: 'behouden', 'pool-project': 'behouden', 'pool-library': 'behouden', library: 'behouden', mcp: 'n.v.t.' },
  },
};

for (const platform of ['linux', 'windows'] as const) {
  for (const flag of [true, false] as const) {
    await check(`A2-tabel, desktop ${platform}${flag ? '' : ', flag uit'}: elke exportroute naar het eigen bestand, een alias, een ander bestand en annuleren`, async () => {
      const { fileTools, fileToolDeps } = await import('@/services/mcp/tools/fileTools');
      const { createMcpContext } = await import('@/services/mcp/context');
      const { createMcpTransactions } = await import('@/state/runtime/createMcpTransactions');
      const previousFs = fileToolDeps.getFs;
      fileToolDeps.getFs = async () => ({
        homeDir: async () => dir, exists: async (p: string) => existsSync(p),
        stat: async (p: string) => {
          const info = statSync(p);
          return { isFile: info.isFile(), dev: platform === 'windows' ? null : info.dev, ino: platform === 'windows' ? null : info.ino };
        },
        scanTarget: async () => null,
        writeTextFile: async (p: string, content: string) => { writeFileSync(p, content); },
        readTextFile: async (p: string) => readFileSync(p, 'utf8'), readFile: async (p: string) => new Uint8Array(readFileSync(p)),
      });
      const ipc = desktop();
      const seen: string[] = [];
      try {
        for (const target of ['eigen', 'alias', 'ander', 'annuleren'] as const) {
          for (const route of exportRoutes) {
            const expected = exportCells[platform][target][route];
            if (expected === 'n.v.t.') continue;
            const label = `${platform}, ${route}, ${target}${flag ? '' : ', flag uit'}`;
            const own = fileAt(`tabel-${platform}-${flag}-${route}-${target}.ifc`, plainBytes());
            const alias = join(dir, `tabel-${platform}-${flag}-${route}-${target}-alias.ifc`);
            symlinkSync(own, alias);
            const other = join(dir, `tabel-${platform}-${flag}-${route}-${target}-ander.ifc`);
            const elsewhere = join(dir, `tabel-${platform}-${flag}-${route}-${target}-elders.ifc`);
            const context = await openAt({ kind: 'path', path: own }, plainBytes(), undefined, flag);
            const store = context.store;
            const companyId = store.getState().seedDemoLibrary();
            store.getState().setProject({ companyId, companyName: 'Proefbedrijf' });
            edit(store);
            assert.equal(await ctrlS(store), true, `${label}: opslaan vooraf`);
            if (!flag) store.setState(s => { s.knownTargetFingerprint = { ...onDisk(own), origin: 'written' }; });
            const before = known(store), onDiskBefore = onDisk(own);
            assert.deepEqual(before, onDiskBefore, `${label}: vooraf kent het tabblad zijn bestand`);
            edit(store);
            ipc.faults.noIdentity = platform === 'windows';
            const chosen = target === 'eigen' ? own : target === 'alias' ? alias : target === 'ander' ? other : null;
            const start = ipc.picks();
            ipc.onPick(() => {});
            try {
              if (route === 'exportAs') { ipc.choose(chosen); await store.getState().exportAs('ifc'); }
              if (route === 'pool-project') {
                ipc.choose(chosen);
                ipc.onPick(() => { if (ipc.picks() === start + 2) ipc.choose(null); });
                await store.getState().exportProjectWithPool();
              }
              if (route === 'pool-library') {
                ipc.choose(elsewhere);
                ipc.onPick(() => { if (ipc.picks() === start + 2) ipc.choose(chosen); });
                await store.getState().exportProjectWithPool();
              }
              if (route === 'library') { ipc.choose(chosen); await store.getState().exportLibrary(companyId); }
              if (route === 'mcp') {
                const tool = fileTools.find(t => t.name === 'planner_export_ifc')!;
                await tool.handler({ path: chosen!, overwrite: true },
                  createMcpContext(context, createMcpTransactions(context), { ensureBackup: async () => null, markDuplicateBorn: () => {} }));
              }
            } finally { ipc.faults.noIdentity = false; }
            const ownChanged = !isDeepStrictEqual(onDisk(own), onDiskBefore);
            if (target === 'ander') assert.equal(existsSync(other), true, `${label}: de export schreef het andere bestand`);
            if (target === 'ander' || target === 'annuleren') assert.equal(ownChanged, false, `${label}: het eigen bestand is niet geschreven`);
            if (target === 'eigen' || target === 'alias') assert.equal(ownChanged, expected !== 'geweigerd', `${label}: ${expected === 'geweigerd' ? 'geweigerd vóór het schrijven' : 'het eigen bestand is geschreven'}`);
            const updated = flag && expected === 'bijgewerkt';
            assert.deepEqual(known(store), updated ? onDisk(own) : before, `${label}: ${updated ? 'bijgewerkt' : 'behouden'}`);
            if (updated) assert.notDeepEqual(known(store), before, `${label}: een nieuwe vingerafdruk`);
            seen.push(`${label}: ${updated ? 'bijgewerkt' : 'behouden'}`);
          }
        }
      } finally { fileToolDeps.getFs = previousFs; ipc.dispose(); }
      console.log(`TABEL ${seen.join(' | ')}`);
    });
  }
}

await check('A2-tabel, browser: de eigen handle krijgt de vingerafdruk van de geschreven bytes; een andere handle, een falende isSameEntry, een download en annuleren behouden', async () => {
  const win = window as unknown as Record<string, unknown>;
  class BrokenHandle extends FakeHandle { override async isSameEntry(): Promise<boolean> { throw new Error('proef: isSameEntry faalt'); } }
  const routes = ['exportAs', 'pool-project', 'pool-library', 'library'] as const;
  for (const target of ['eigen', 'ander', 'werpt', 'download', 'annuleren'] as const) {
    for (const route of routes) {
      const label = `browser, ${route}, ${target}`;
      const own = newHandle(plainBytes()), elsewhere = newHandle(new Uint8Array());
      const chosen = target === 'eigen' ? own : target === 'ander' ? newHandle(new Uint8Array())
        : target === 'werpt' ? new BrokenHandle(`kapot-${++handleCount}.ifc`) : null;
      if (chosen && target === 'werpt') handleFiles.set(chosen.name, new Uint8Array());
      const browser = target === 'download' ? browserDownload() : null;
      const answers = route === 'pool-library' ? [elsewhere, chosen] : route === 'pool-project' ? [chosen, null] : [chosen];
      if (target !== 'download') {
        win.showOpenFilePicker = () => { throw new Error('niet gebruikt'); };
        win.showSaveFilePicker = async () => {
          const next = answers.shift();
          if (!next) throw new DOMException('geannuleerd', 'AbortError');
          return next;
        };
      }
      try {
        const { store } = await openAt(handleRef(own), plainBytes());
        const companyId = store.getState().seedDemoLibrary();
        store.getState().setProject({ companyId, companyName: 'Proefbedrijf' });
        edit(store);
        assert.equal(await ctrlS(store), true, `${label}: opslaan vooraf`);
        const before = known(store);
        assert.deepEqual(before, onHandle(own));
        edit(store);
        if (route === 'exportAs') await store.getState().exportAs('ifc');
        if (route === 'pool-project' || route === 'pool-library') await store.getState().exportProjectWithPool();
        if (route === 'library') await store.getState().exportLibrary(companyId);
        if (target === 'eigen') assert.notDeepEqual(onHandle(own), before, `${label}: de export schreef de eigen handle`);
        else assert.deepEqual(onHandle(own), before, `${label}: de eigen handle is niet geschreven`);
        if (chosen && target !== 'eigen') assert.notEqual(handleFiles.get(chosen.name)!.byteLength, 0, `${label}: de export schreef het gekozen doel`);
        if (browser && route !== 'pool-library') assert.notEqual(browser.downloads.length, 0, `${label}: een download`);
        assert.deepEqual(known(store), target === 'eigen' ? onHandle(own) : before, label);
      } finally { browser?.dispose(); delete win.showOpenFilePicker; delete win.showSaveFilePicker; }
    }
  }
});

await check('de kalenders blijven unknown als treffer tellen: op Windows legt een export naar een ander bestand ze vast, de vingerafdruk blijft', async () => {
  for (const platform of ['linux', 'windows'] as const) {
    const ipc = desktop(), own = fileAt(`kalender-${platform}.ifc`, withoutLiteralBytes()), other = join(dir, `kalender-${platform}-ander.ifc`);
    try {
      const { store } = await openAt({ kind: 'path', path: own }, withoutLiteralBytes());
      edit(store);
      assert.equal(await ctrlS(store), true);
      assert.equal(store.getState().ifcLiteralCalendarIds, null, `${platform}: vooraf geen letterlijke kalender`);
      const before = known(store);
      store.getState().addTask({ name: 'Uurtaak', time: { ...store.getState().tasks[0]!.time, durationUnit: 'hours', durationMinutes: 240 } });
      store.getState().runCPM();
      ipc.faults.noIdentity = platform === 'windows';
      ipc.choose(other);
      try { assert((await store.getState().exportAs('ifc')).ok); } finally { ipc.faults.noIdentity = false; }
      assert(readFileSync(other, 'utf8').includes("'LiteralTimes'"), `${platform}: de export schreef een letterlijke kalender`);
      assert.deepEqual(store.getState().ifcLiteralCalendarIds, platform === 'windows' ? [store.getState().calendar.id] : null,
        `${platform}: de kalenders tellen ${platform === 'windows' ? 'unknown als treffer' : 'een aantoonbaar ander bestand niet'}`);
      assert.deepEqual(known(store), before, `${platform}: de vingerafdruk blijft`);
    } finally { ipc.dispose(); }
  }
});

await check('Automatisch opslaan: een rekenfout vóór het schrijven laat het veld staan', async () => {
  const ipc = desktop(), own = fileAt('auto-rekenfout.ifc', plainBytes());
  try {
    const { store } = await openAt({ kind: 'path', path: own }, plainBytes());
    const before = known(store);
    store.getState().setAutoSaveToFile(true);
    edit(store);
    const failing: IfcOutputCompute = async () => { throw new IfcSaveWorkerError('crashed', 'proef: de opslagworker viel uit'); };
    await quietly(() => createFileAutoSaveController({ getState: store.getState, enabled: () => true, compute: failing }).flush());
    assert.equal(store.getState().isDirty, true, 'niets geschreven');
    assert.deepEqual(onDisk(own), print(plainBytes()));
    assert.deepEqual(known(store), before);
  } finally { ipc.dispose(); }
});

await check('een onzekere plaatsing op het eigen pad (unknown, previous-stranded, target-taken) maakt het veld onbekend', async () => {
  const outcomes: [string, (n: number, to: string) => { reject: Record<string, string> } | undefined][] = [
    ['unknown', n => n === 1 ? { reject: { code: 'source-changed' } } : undefined],
    ['previous-stranded', n => n >= 2 ? { reject: { code: 'io', message: 'EIO' } } : undefined],
    ['target-taken', (n, to) => { if (n === 2) writeFileSync(to, plainBytes()); return undefined; }],
  ];
  for (const [label, answer] of outcomes) {
    for (const route of ['Ctrl+S', 'Automatisch opslaan'] as const) {
      const ipc = desktop(), path = fileAt(`onzeker-${label}-${route.replace(/[ +]/g, '-')}.ifc`, modelBytes);
      try {
        const { store } = await openAt({ kind: 'path', path }, modelBytes);
        const unregister = recoveryRounds(store);
        try {
          assert.deepEqual(known(store), onDisk(path));
          edit(store);
          let n = 0;
          ipc.faults.place = (_from, to) => answer(++n, to);
          try {
            if (route === 'Ctrl+S') assert.equal(await quietly(() => ctrlS(store)), false, `${label}, ${route}: niet vastgelegd`);
            else {
              let now = 5_000_000;
              store.getState().setAutoSaveToFile(true);
              const controller = createFileAutoSaveController({ getState: store.getState, enabled: () => true, now: () => now });
              controller.observe();
              now += 31_000;
              await quietly(() => controller.flushModels());
            }
          } finally { ipc.faults.place = null; }
          assert.equal(store.getState().isDirty, true, `${label}, ${route}: niet opgeslagen`);
          assert.deepEqual(known(store), null, `${label}, ${route}`);
        } finally { unregister(); await clearRecovery(); }
      } finally { ipc.dispose(); }
    }
  }
});

const mcpTool = async () => {
  const { fileTools, fileToolDeps } = await import('@/services/mcp/tools/fileTools');
  const { createMcpContext } = await import('@/services/mcp/context');
  const { createMcpTransactions } = await import('@/state/runtime/createMcpTransactions');
  const tool = fileTools.find(t => t.name === 'planner_export_ifc')!;
  return {
    fileToolDeps,
    run: (context: Awaited<ReturnType<typeof openAt>>, path: string) => tool.handler({ path, overwrite: true },
      createMcpContext(context, createMcpTransactions(context), { ensureBackup: async () => null, markDuplicateBorn: () => {} })),
  };
};
const mcpFs = (real: (path: string) => string, home: string, identity: boolean, afterWrite: (path: string) => void = () => {}) => async () => ({
  homeDir: async () => home, exists: async (p: string) => existsSync(real(p)),
  stat: async (p: string) => {
    const info = statSync(real(p));
    return { isFile: info.isFile(), dev: identity ? info.dev : null, ino: identity ? info.ino : null };
  },
  scanTarget: async () => null,
  writeTextFile: async (p: string, content: string) => { writeFileSync(real(p), content); afterWrite(p); },
  readTextFile: async (p: string) => readFileSync(real(p), 'utf8'), readFile: async (p: string) => new Uint8Array(readFileSync(real(p))),
});

await check('ronde 3: Windows, het tabblad op C:\\Users\\planner\\planning.ifc en planner_export_ifc met die padtekst (MCP maakt er C:/… van): de vingerafdruk van de geschreven bytes; een ander bestand met een gelijkende naam: blijft', async () => {
  const { fileToolDeps, run } = await mcpTool();
  const home = join(dir, 'windows-home');
  mkdirSync(home);
  const real = (p: string) => p.replace(/^C:[\\/]Users[\\/]planner/, home).replace(/\\/g, '/');
  const own = 'C:\\Users\\planner\\planning.ifc', lookalike = 'C:\\Users\\planner\\Planning.ifc';
  writeFileSync(real(own), plainBytes());
  const previousFs = fileToolDeps.getFs;
  fileToolDeps.getFs = mcpFs(real, 'C:\\Users\\planner', false);
  const ipc = desktop();
  ipc.faults.noIdentity = true;
  ipc.faults.mapPath = real;
  try {
    const context = await openAt({ kind: 'path', path: own }, plainBytes());
    assert.equal(context.store.getState().filePath, own);
    const opened = known(context.store);
    assert.deepEqual(opened, onDisk(real(own)));
    edit(context.store);
    const other = await run(context, lookalike);
    assert.equal(other.ok, true, JSON.stringify(other));
    assert.equal(existsSync(real(lookalike)), true, 'het andere bestand is geschreven');
    assert.deepEqual(onDisk(real(own)), opened, 'het eigen bestand is niet geschreven');
    assert.deepEqual(known(context.store), opened, 'een ander bestand met een gelijkende naam: blijft');
    const mine = await run(context, own);
    assert.equal(mine.ok, true, JSON.stringify(mine));
    assert.notDeepEqual(onDisk(real(own)), opened, 'de export schreef het eigen bestand, via C:/Users/planner/planning.ifc');
    assert.deepEqual(known(context.store), onDisk(real(own)), 'de vingerafdruk van de geschreven bytes');
  } finally { fileToolDeps.getFs = previousFs; ipc.dispose(); }
});

for (const [label, moment, change] of [
  ['een ander programma schrijft het eigen bestand tussen de export en de stat (andere grootte)', 'plugin:fs|stat', 'kleiner'],
  ['een ander programma schrijft het eigen bestand tussen de export en de stat (gelijke grootte, andere inhoud)', 'plugin:fs|stat', 'gelijk-groot'],
  ['een ander programma schrijft het eigen bestand tussen de stat en het lezen', 'plugin:fs|open', 'gelijk-groot'],
  ['de inhoud van het tabblad wordt tijdens de nacontrole vervangen', 'plugin:fs|stat', 'inhoud'],
  ['het eigen doel van het tabblad verandert tijdens de nacontrole', 'plugin:fs|stat', 'doel'],
] as const) {
  await check(`na een export over het eigen bestand: ${label}`, async () => {
    const { fileToolDeps, run } = await mcpTool();
    const own = fileAt(`extern-${change}-${moment.slice(-4)}.ifc`, plainBytes());
    let armed = false;
    const previousFs = fileToolDeps.getFs;
    fileToolDeps.getFs = mcpFs(p => p, dir, true, p => { if (p === own) armed = true; });
    const ipc = desktop();
    try {
      const context = await openAt({ kind: 'path', path: own }, plainBytes());
      const before = known(context.store);
      const replacement = await readIfcFromText(new TextDecoder().decode(otherPlainBytes()), undefined, { ifcBytes: true });
      edit(context.store);
      let changed = false;
      ipc.faults.onCall = (command, path) => {
        if (!armed || path !== own || command !== moment) return;
        armed = false;
        changed = true;
        if (change === 'kleiner') writeFileSync(own, plainBytes().subarray(0, 1000));
        if (change === 'gelijk-groot') {
          const now = new Uint8Array(readFileSync(own));
          now[now.length - 3] = now[now.length - 3] === 0x41 ? 0x42 : 0x41;
          writeFileSync(own, now);
        }
        if (change === 'inhoud') context.store.getState().loadState(replacement);
        if (change === 'doel') context.store.getState().setFilePath(join(dir, `ander-doel-${moment.slice(-4)}.ifc`));
      };
      const result = await run(context, own);
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(changed, true, 'het moment kwam');
      if (change === 'inhoud' || change === 'doel') {
        assert.notDeepEqual(onDisk(own), before, 'de export schreef het eigen bestand');
        assert.deepEqual(known(context.store), null, change === 'inhoud' ? 'de nieuwe inhoud kreeg geen vingerafdruk van de export' : 'het nieuwe doel kreeg geen vingerafdruk van het oude');
      } else {
        assert.deepEqual(known(context.store), before, 'de oude vingerafdruk blijft');
        assert.notDeepEqual(known(context.store), onDisk(own), 'en die klopt niet met de schijf');
      }
    } finally { fileToolDeps.getFs = previousFs; ipc.dispose(); }
  });
}

await check('een ongewijzigd document naar een andere naam: de geschreven bytes zijn gelijk aan het eigen bestand, en de vingerafdruk wordt opnieuw dezelfde, nog steeds ware waarde', async () => {
  const ipc = desktop(), own = fileAt('ongewijzigd.ifc', plainBytes()), other = join(dir, 'ongewijzigd-ander.ifc');
  try {
    const { store } = await openAt({ kind: 'path', path: own }, plainBytes());
    edit(store);
    assert.equal(await ctrlS(store), true);
    const before = known(store);
    let pickedAt = 0;
    ipc.onPick(() => { pickedAt = ipc.calls.length; });
    ipc.choose(other);
    assert((await store.getState().exportAs('ifc')).ok);
    assert.equal(isDeepStrictEqual(readFileSync(other), readFileSync(own)), true, 'de export schrijft dezelfde bytes als de opslag');
    const ownCalls = ipc.calls.slice(pickedAt).filter(c => c.path === own).map(c => c.command);
    assert(ownCalls.includes('plugin:fs|open'), `bij gelijke grootte leest de controle het eigen bestand: ${ownCalls.join(', ')}`);
    assert.deepEqual(known(store), before);
    assert.deepEqual(known(store), onDisk(own));
  } finally { ipc.dispose(); }
});

for (const flag of [false, true] as const) {
  await check(`de bestandsaanroepen op het eigen bestand na een export naar een ander bestand of annuleren, flag ${flag ? 'aan: alleen één stat per geschreven deel' : 'uit: geen enkele'}`, async () => {
    const { fileToolDeps, run } = await mcpTool();
    const previousFs = fileToolDeps.getFs;
    fileToolDeps.getFs = mcpFs(p => p, dir, true);
    const ipc = desktop();
    try {
      for (const target of ['ander', 'annuleren'] as const) {
        for (const route of exportRoutes) {
          if (route === 'mcp' && target === 'annuleren') continue;
          const label = `${route}, ${target}`;
          const own = fileAt(`aanroepen-${flag}-${route}-${target}.ifc`, withoutLiteralBytes());
          const other = join(dir, `aanroepen-${flag}-${route}-${target}-ander.ifc`);
          const elsewhere = join(dir, `aanroepen-${flag}-${route}-${target}-elders.ifc`);
          const context = await openAt({ kind: 'path', path: own }, withoutLiteralBytes(), undefined, flag);
          const store = context.store;
          const companyId = store.getState().seedDemoLibrary();
          store.getState().setProject({ companyId, companyName: 'Proefbedrijf' });
          edit(store);
          assert.equal(await ctrlS(store), true);
          if (!flag) store.setState(s => { s.knownTargetFingerprint = { ...onDisk(own), origin: 'written' }; });
          const before = known(store);
          edit(store);
          const chosen = target === 'ander' ? other : null;
          const start = ipc.picks(), from = ipc.calls.length;
          ipc.onPick(() => {});
          if (route === 'exportAs') { ipc.choose(chosen); await store.getState().exportAs('ifc'); }
          if (route === 'pool-project') {
            ipc.choose(chosen);
            ipc.onPick(() => { if (ipc.picks() === start + 2) ipc.choose(null); });
            await store.getState().exportProjectWithPool();
          }
          if (route === 'pool-library') {
            ipc.choose(elsewhere);
            ipc.onPick(() => { if (ipc.picks() === start + 2) ipc.choose(chosen); });
            await store.getState().exportProjectWithPool();
          }
          if (route === 'library') { ipc.choose(chosen); await store.getState().exportLibrary(companyId); }
          if (route === 'mcp') assert.equal((await run(context, other)).ok, true);
          const ownCalls = ipc.calls.slice(from).filter(c => c.path === own).map(c => c.command);
          const parts = route === 'pool-library' ? (target === 'ander' ? 2 : 1) : target === 'ander' ? 1 : 0;
          assert.deepEqual(ownCalls, flag ? Array(parts).fill('plugin:fs|stat') : [], `${label}: de aanroepen op het eigen bestand`);
          assert.deepEqual(known(store), before, `${label}: het veld blijft`);
        }
      }
    } finally { fileToolDeps.getFs = previousFs; ipc.dispose(); }
  });
}

await check('volgorde 1: de export met de resourcebibliotheek schrijft beide delen over de eigen handle; daarna volgt de vingerafdruk de bytes op die handle', async () => {
  const win = window as unknown as Record<string, unknown>;
  const own = newHandle(plainBytes()), answers: FakeHandle[] = [own, own];
  win.showOpenFilePicker = () => { throw new Error('niet gebruikt'); };
  win.showSaveFilePicker = async () => answers.shift()!;
  const written: string[] = [];
  onHandleWrite = name => { if (name === own.name) written.push(name); };
  try {
    const { store } = await openAt(handleRef(own), plainBytes());
    const companyId = store.getState().seedDemoLibrary();
    store.getState().setProject({ companyId, companyName: 'Proefbedrijf' });
    edit(store);
    assert.equal(await ctrlS(store), true);
    written.length = 0;
    const before = known(store);
    edit(store);
    const pooled = await store.getState().exportProjectWithPool();
    assert(pooled.ok && !pooled.cancelled);
    assert.equal(answers.length, 0);
    assert.equal(written.length, 2, 'beide delen schreven de eigen handle');
    assert.equal(new TextDecoder().decode(handleFiles.get(own.name)!).includes('IFCTASK('), false, 'de bibliotheek staat als laatste op de eigen handle');
    assert.notDeepEqual(known(store), before);
    assert.deepEqual(known(store), onHandle(own), 'hash én grootte zijn die van de bytes op de eigen handle');
  } finally { onHandleWrite = null; delete win.showOpenFilePicker; delete win.showSaveFilePicker; }
});

await check('volgorde 2: Automatisch opslaan schrijft, de export wacht in de schrijfrij en schrijft daarna andere bytes over het eigen pad; daarna volgt de vingerafdruk de bytes op schijf', async () => {
  const ipc = desktop(), own = fileAt('volgorde-2.ifc', plainBytes());
  let armed = false, reached!: () => void, release!: () => void;
  const atGate = new Promise<void>(resolve => { reached = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const held: IfcOutputCompute = async job => {
    if (armed) { armed = false; reached(); await gate; }
    return computeIfcOutputHere(job);
  };
  try {
    const { store } = await openAt({ kind: 'path', path: own }, plainBytes());
    store.getState().setAutoSaveToFile(true);
    edit(store);
    armed = true;
    const autoSave = createFileAutoSaveController({ getState: store.getState, enabled: () => true, compute: held }).flush();
    await atGate;
    edit(store);
    ipc.choose(own);
    const exported = store.getState().exportAs('ifc');
    for (let i = 0; i < 50 && ipc.picks() === 0; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(ipc.picks(), 0, 'de export wacht in de rij achter Automatisch opslaan');
    release();
    await autoSave;
    const afterAutoSave = known(store);
    assert.deepEqual(afterAutoSave, onDisk(own), 'Automatisch opslaan legde zijn eigen vingerafdruk vast');
    assert((await exported).ok);
    assert.notDeepEqual(onDisk(own), afterAutoSave, 'de export schreef andere bytes over het eigen pad');
    assert.deepEqual(known(store), onDisk(own), 'hash én grootte zijn die van de bytes die de export schreef');
  } finally { release(); ipc.dispose(); }
});

await check('de schrijfrij: elke exportroute schrijft het eigen doel en legt de vingerafdruk vast binnen de beurt van de rij', async () => {
  const win = window as unknown as Record<string, unknown>;
  for (const route of ['exportAs', 'pool-project', 'pool-library', 'library'] as const) {
    const own = newHandle(plainBytes()), elsewhere = newHandle(new Uint8Array());
    const answers = route === 'pool-library' ? [elsewhere, own] : route === 'pool-project' ? [own, null] : [own];
    win.showOpenFilePicker = () => { throw new Error('niet gebruikt'); };
    win.showSaveFilePicker = async () => {
      const next = answers.shift();
      if (!next) throw new DOMException('geannuleerd', 'AbortError');
      return next;
    };
    const writes: boolean[] = [], commits: boolean[] = [];
    onHandleWrite = name => { if (name === own.name) writes.push(isProjectFileWriteBusy()); };
    try {
      const { store } = await openAt(handleRef(own), plainBytes());
      const companyId = store.getState().seedDemoLibrary();
      store.getState().setProject({ companyId, companyName: 'Proefbedrijf' });
      edit(store);
      assert.equal(await ctrlS(store), true);
      writes.length = 0;
      edit(store);
      const unsubscribe = store.subscribe((now, prev) => {
        if (now.knownTargetFingerprint !== prev.knownTargetFingerprint) commits.push(isProjectFileWriteBusy());
      });
      try {
        if (route === 'exportAs') await store.getState().exportAs('ifc');
        if (route === 'pool-project' || route === 'pool-library') await store.getState().exportProjectWithPool();
        if (route === 'library') await store.getState().exportLibrary(companyId);
      } finally { unsubscribe(); }
      assert.equal(isProjectFileWriteBusy(), false, `${route}: de rij is daarna leeg`);
      assert.deepEqual(writes, [true], `${route}: het schrijven van de eigen handle valt binnen de beurt`);
      assert.deepEqual(commits, [true], `${route}: de nacontrole legt vast binnen de beurt`);
      assert.deepEqual(known(store), onHandle(own), route);
    } finally { onHandleWrite = null; delete win.showOpenFilePicker; delete win.showSaveFilePicker; }
  }
  const { fileToolDeps, run } = await mcpTool();
  const own = fileAt('rij-mcp.ifc', plainBytes());
  const writes: boolean[] = [], commits: boolean[] = [];
  const previousFs = fileToolDeps.getFs;
  fileToolDeps.getFs = mcpFs(p => p, dir, true, p => { if (p === own) writes.push(isProjectFileWriteBusy()); });
  const ipc = desktop();
  try {
    const context = await openAt({ kind: 'path', path: own }, plainBytes());
    edit(context.store);
    const unsubscribe = context.store.subscribe((now, prev) => {
      if (now.knownTargetFingerprint !== prev.knownTargetFingerprint) commits.push(isProjectFileWriteBusy());
    });
    try { assert.equal((await run(context, own)).ok, true); } finally { unsubscribe(); }
    assert.equal(isProjectFileWriteBusy(), false, 'mcp: de rij is daarna leeg');
    assert.deepEqual(writes, [true], 'mcp: het schrijven valt binnen de beurt');
    assert.deepEqual(commits, [true], 'mcp: de nacontrole legt vast binnen de beurt');
    assert.deepEqual(known(context.store), onDisk(own));
  } finally { fileToolDeps.getFs = previousFs; ipc.dispose(); }
});

await check('de flag uitzetten via de instelling wist de vingerafdruk van elk tabblad; weer aanzetten brengt geen oude waarde terug', async () => {
  const ipc = desktop(), first = fileAt('flag-uit-eerste.ifc', plainBytes()), second = fileAt('flag-uit-tweede.ifc', otherPlainBytes());
  try {
    const { store } = await openAt({ kind: 'path', path: first }, plainBytes());
    const firstId = store.getState().activeDocumentId;
    await store.getState().openOpenedFile({ name: basename(second), content: '', bytes: otherPlainBytes(), ref: { kind: 'path', path: second } });
    await settledAfterOpen(store);
    assert.notEqual(store.getState().activeDocumentId, firstId);
    assert.deepEqual(known(store, firstId), onDisk(first), 'het slapende tabblad');
    assert.deepEqual(known(store), onDisk(second), 'het actieve tabblad');
    store.getState().setUI({ featureFlags: { ...store.getState().ui.featureFlags, ifcForeignContent: false } });
    assert.deepEqual([known(store, firstId), known(store)], [null, null]);
    store.getState().setUI({ featureFlags: { ...store.getState().ui.featureFlags, ifcForeignContent: true } });
    assert.deepEqual([known(store, firstId), known(store)], [null, null], 'weer aan: onbekend tot de volgende opslag');
    edit(store);
    assert.equal(await ctrlS(store), true);
    assert.deepEqual(known(store), onDisk(second));
  } finally { ipc.dispose(); }
});

await check('2203 na #1179: Opslaan als over een bestaand bestand en Exporteren → IFC over een bestaand bestand leggen de herkomst juist vast; een gebouwmodel dat daarna op het eigen doel verschijnt, blijft staan', async () => {
  const ipc = desktop();
  try {
    const own = fileAt('na-1179-eigen.ifc', plainBytes()), existing = fileAt('na-1179-bestaand.ifc', otherPlainBytes());
    const { store } = await openAt({ kind: 'path', path: own }, plainBytes());
    edit(store);
    ipc.choose(existing);
    await store.getState().saveFileAs();
    assert.equal(store.getState().filePath, existing);
    assert.equal(origin(store), 'written', 'de gedeelde desktopvervanging legt een eigen schrijfactie vast');
    assert.deepEqual(known(store), onDisk(existing));
    const size = readFileSync(existing).byteLength, read = ipc.bytesRead();
    edit(store);
    assert.equal(await ctrlS(store), true);
    assert.equal(ipc.bytesRead() - read, size, 'de volgende Ctrl+S leest het doel alleen voor de toets');
    writeFileSync(existing, modelBytes);
    const before = errors(store).length;
    edit(store);
    assert.equal(await ctrlS(store), false, 'een gebouwmodel op het eigen doel wordt niet overschreven');
    assert.deepEqual(onDisk(existing), print(modelBytes));
    assert.deepEqual(errors(store).slice(before), ['notifications.ifcForeignTargetSave']);
  } finally { ipc.dispose(); }
  const modelIpc = desktop();
  try {
    const modelPath = fileAt('na-1179-model.ifc', modelBytes), exportTarget = fileAt('na-1179-exportdoel.ifc', plainBytes());
    const { store } = await openAt({ kind: 'path', path: modelPath }, modelBytes);
    const unregister = recoveryRounds(store);
    try {
      const opened = known(store);
      edit(store);
      modelIpc.choose(exportTarget);
      assert((await store.getState().exportAs('ifc')).ok);
      assert(readFileSync(exportTarget, 'latin1').includes('IFCWALL'), 'Exporteren → IFC verving het bestaande bestand (#1179)');
      assert.deepEqual(known(store), opened, 'een export naar een ander bestand laat de versie van het eigen doel staan');
      assert.equal(origin(store), 'opened');
      assert.equal(await ctrlS(store), true);
      assert.equal(origin(store), 'written');
      assert.deepEqual(known(store), onDisk(modelPath));
      writeFileSync(modelPath, modelBytes);
      edit(store);
      assert.equal(await ctrlS(store), false, 'een andere modelversie op het eigen doel wordt niet overschreven');
      assert.deepEqual(onDisk(modelPath), print(modelBytes));
      assert.equal(store.getState().isDirty, true);
    } finally { unregister(); await clearRecovery(); }
  } finally { modelIpc.dispose(); }
});

const unreadableTarget = () => new TextEncoder().encode('ISO-10303-21;\nHEADER;\nENDSEC;\nEND-ISO-10303-21;\n');
type TargetRoute = 'pad' | 'handle';
async function plainOwnTarget(route: TargetRoute, name: string) {
  if (route === 'pad') {
    const ipc = desktop(), path = fileAt(`${name}.ifc`, plainBytes());
    const { store } = await openAt({ kind: 'path', path }, plainBytes());
    const scansBefore = ipc.calls.length;
    const opensIn = (calls: typeof ipc.calls) => calls
      .filter(call => call.command === 'plugin:fs|open' && call.path === path && call.options?.read && !call.options.write).length;
    const opens = () => opensIn(ipc.calls.slice(scansBefore));
    const contentReadsIn = (calls: typeof ipc.calls) => opensIn(calls) + calls.filter(call => call.command === 'plugin:fs|read_file' && call.path === path).length;
    return {
      store, dispose: () => ipc.dispose(),
      granule: (ms: number | null) => { ipc.faults.mtimeGranuleMs = ms; },
      put: (data: Uint8Array) => {
        const before = statSync(path).mtimeMs;
        writeFileSync(path, data);
        utimesSync(path, new Date(), new Date(before + 1000));
      },
      sameStamp: (data: Uint8Array) => {
        const { mtime } = statSync(path);
        writeFileSync(path, data);
        utimesSync(path, new Date(), mtime);
      },
      raw: () => new Uint8Array(readFileSync(path)),
      remove: () => rmSync(path),
      aged: () => utimesSync(path, new Date(), new Date(Date.now() - 10 * STAMP_TICK_MS)),
      now: () => onDisk(path),
      fullScans: opens,
      contentReads: () => contentReadsIn(ipc.calls.slice(scansBefore)),
      readsUpToWrite: () => {
        const calls = ipc.calls.slice(scansBefore);
        let placed = calls.length;
        while (placed > 0 && calls[placed - 1].command !== 'plugin:fs|rename') placed--;
        return contentReadsIn(calls.slice(0, placed));
      },
      beforeNextWrite: () => {},
    };
  }
  const handle = newHandle(plainBytes());
  const { store } = await openAt(handleRef(handle), plainBytes());
  const stream = File.prototype.stream, arrayBuffer = File.prototype.arrayBuffer;
  let streams = 0, buffers = 0;
  File.prototype.stream = function (this: File) { if (this.name === handle.name) streams++; return stream.call(this); };
  File.prototype.arrayBuffer = function (this: File) { if (this.name === handle.name) buffers++; return arrayBuffer.call(this); };
  let atWrite: number | null = null;
  onHandleWrite = name => { if (name === handle.name) atWrite = streams + buffers; };
  return {
    store, dispose: () => { File.prototype.stream = stream; File.prototype.arrayBuffer = arrayBuffer; onHandleWrite = null; },
    put: (data: Uint8Array) => { handleFiles.set(handle.name, data); },
    sameStamp: (data: Uint8Array) => {
      writtenAt.set(data, lastModifiedOf(handleFiles.get(handle.name)!));
      handleFiles.set(handle.name, data);
    },
    raw: () => handleFiles.get(handle.name)!,
    remove: () => { handleFiles.delete(handle.name); },
    aged: () => {},
    granule: (_ms: number | null) => {},
    now: () => onHandle(handle),
    fullScans: () => streams,
    contentReads: () => streams + buffers,
    readsUpToWrite: () => atWrite ?? streams + buffers,
    beforeNextWrite: () => { atWrite = null; },
  };
}

for (const route of ['pad', 'handle'] as const) {
  await check(`vlaggen aan, gewone planning via het eigen ${route}: de eerste Ctrl+S vergelijkt het doel met de geverifieerde bron en scant het niet opnieuw`, async () => {
    const own = await plainOwnTarget(route, 'eerste-opslag-zonder-scan');
    try {
      assert.equal(origin(own.store), 'opened');
      assert.equal(own.store.getState().ifcSource, null, 'een gewone planning houdt geen bronbytes vast');
      assert.equal(fingerprintOf(own.store)?.plainStep, true, 'de vingerafdruk is die van de geverifieerde lezing');
      edit(own.store);
      assert.equal(await ctrlS(own.store), true);
      assert.equal(own.fullScans(), 0, 'geen enkele herbouw van de vreemde-inhoudsindex op een ongewijzigd doel');
      assert.equal(origin(own.store), 'written');
      assert.deepEqual(known(own.store), own.now());
      assert.deepEqual(errors(own.store), []);
    } finally { own.dispose(); }
  });

  const refusals: { readonly name: string; readonly target: () => Uint8Array | null; readonly notice: string | null }[] = [
    { name: 'een andere gewone planning op het doel', target: otherPlainBytes, notice: 'notifications.ifcForeignTargetChanged' },
    { name: 'een gebouwmodel op het doel', target: () => modelBytes, notice: 'notifications.ifcForeignTargetSave' },
    { name: 'een onleesbaar STEP-doel', target: unreadableTarget, notice: 'notifications.ifcUnreadableTargetSave' },
  ];
  for (const refusal of refusals) {
    await check(`vlaggen aan, gewone planning via het eigen ${route}, ${refusal.name}: de eerste Ctrl+S weigert zoals de volledige doelscan`, async () => {
      const own = await plainOwnTarget(route, `eerste-opslag-${refusal.notice!.split('.')[1]}`);
      try {
        const other = refusal.target()!;
        own.put(other);
        edit(own.store);
        assert.equal(await quietly(() => ctrlS(own.store)), false);
        assert.deepEqual(errors(own.store), [refusal.notice]);
        assert.deepEqual(own.now(), print(other), 'het doel bleef zoals het was');
        assert(own.fullScans() >= 1, 'een afwijkend doel krijgt de volledige doelscan');
        assert.equal(origin(own.store), 'opened', 'de vingerafdruk blijft die van het openen');
        assert.equal(own.store.getState().isDirty, true);
      } finally { own.dispose(); }
    });
  }

  await check(`vlaggen aan, gewone planning via het eigen ${route}: na Ctrl+S kent de vingerafdruk een tik later de stempel van het geschreven bestand; de volgende Ctrl+S leest het doel dan niet, een wijziging van buitenaf weigert nog steeds`, async () => {
    const own = await plainOwnTarget(route, 'tweede-opslag-zonder-lezen');
    try {
      edit(own.store);
      assert.equal(await ctrlS(own.store), true);
      own.aged();
      await writtenStampConfirmed(own.store);
      const before = own.contentReads();
      own.beforeNextWrite();
      edit(own.store);
      assert.equal(await ctrlS(own.store), true);
      assert.equal(own.readsUpToWrite() - before, 0, 'de tweede Ctrl+S leest het eigen doel niet vóór het schrijven');
      assert.deepEqual(known(own.store), own.now());
      await settled();
      const other = otherPlainBytes();
      own.put(other);
      edit(own.store);
      assert.equal(await quietly(() => ctrlS(own.store)), false);
      assert.deepEqual(errors(own.store), ['notifications.ifcForeignTargetChanged']);
      assert.deepEqual(own.now(), print(other), 'het doel bleef zoals het was');
    } finally { own.dispose(); }
  });

  if (route === 'pad') {
    for (const granule of [1000, 2000]) {
      await check(`vlaggen aan, gewone planning via het eigen pad, stempels in hele ${granule / 1000} s: binnen één tik na Ctrl+S leest de volgende Ctrl+S het doel en vergelijkt het met de zojuist geschreven bytes, zonder hash; een even grote vreemde versie met dezelfde stempel weigert`, async () => {
        const own = await plainOwnTarget(route, `binnen-een-tik-${granule}`);
        const subtle = globalThis.crypto.subtle, digest = subtle.digest;
        try {
          own.granule(granule);
          edit(own.store);
          assert.equal(await ctrlS(own.store), true);
          const first = known(own.store)!;
          let targetDigests = 0;
          subtle.digest = ((algorithm: AlgorithmIdentifier, data: BufferSource) => {
            if (data.byteLength === first.byteLength) targetDigests++;
            return digest.call(subtle, algorithm, data);
          }) as SubtleCrypto['digest'];
          const before = own.contentReads();
          edit(own.store);
          assert.equal(await ctrlS(own.store), true);
          assert(own.contentReads() > before, 'binnen de tik leest de toets het doel');
          assert.equal(targetDigests, 0, 'en hasht het niet');
          assert.deepEqual(known(own.store), own.now());
          const raw = own.raw();
          const foreign = new TextEncoder().encode(new TextDecoder().decode(raw).replace('Toegevoegd voor de schijfversie', 'Toegevoegt voor de schijfversie'));
          assert.equal(foreign.byteLength, raw.byteLength, 'even groot');
          own.sameStamp(foreign);
          edit(own.store);
          assert.equal(await quietly(() => ctrlS(own.store)), false);
          assert.deepEqual(errors(own.store), ['notifications.ifcForeignTargetChanged']);
          assert.deepEqual(own.now(), print(foreign), 'het doel bleef zoals het was');
        } finally { subtle.digest = digest; own.dispose(); }
      });
    }

    await check('vlaggen aan, gewone planning via het eigen pad, stempels met milliseconden: binnen één tik na Ctrl+S leest de volgende Ctrl+S het doel niet; een vreemde versie met een andere stempel weigert', async () => {
      const own = await plainOwnTarget(route, 'binnen-een-tik-fijn');
      try {
        own.granule(null);
        edit(own.store);
        assert.equal(await ctrlS(own.store), true);
        await writtenStampConfirmed(own.store);
        const before = own.contentReads();
        own.beforeNextWrite();
        edit(own.store);
        assert.equal(await ctrlS(own.store), true);
        assert.equal(own.readsUpToWrite() - before, 0, 'binnen de tik leest de toets het doel niet');
        assert.deepEqual(known(own.store), own.now());
        await writtenStampConfirmed(own.store);
        const other = otherPlainBytes();
        own.put(other);
        edit(own.store);
        assert.equal(await quietly(() => ctrlS(own.store)), false);
        assert.deepEqual(errors(own.store), ['notifications.ifcForeignTargetChanged']);
        assert.deepEqual(own.now(), print(other), 'het doel bleef zoals het was');
      } finally { own.dispose(); }
    });
  }

  if (route === 'handle') {
    await check('vlaggen aan, gewone planning via de eigen handle: verandert het bestand tussen het schrijven en de stempel, dan krijgt de vingerafdruk geen stempel en weigert de volgende Ctrl+S', async () => {
      const own = await plainOwnTarget(route, 'stempel-na-wijziging');
      try {
        edit(own.store);
        const written = onHandleWrite;
        onHandleWrite = name => {
          written?.(name);
          onGetFile = () => {
            const now = new TextDecoder().decode(handleFiles.get(name)!);
            const foreign = new TextEncoder().encode(now.replace('Toegevoegd voor de schijfversie', 'Toegevoegt voor de schijfversie'));
            assert.equal(foreign.byteLength, handleFiles.get(name)!.byteLength, 'even groot');
            handleFiles.set(name, foreign);
          };
        };
        assert.equal(await ctrlS(own.store), true);
        onHandleWrite = written;
        await settled();
        const foreign = own.now();
        edit(own.store);
        assert.equal(await quietly(() => ctrlS(own.store)), false);
        assert.deepEqual(errors(own.store), ['notifications.ifcForeignTargetChanged']);
        assert.deepEqual(own.now(), foreign, 'het doel bleef zoals het was');
      } finally { onGetFile = null; own.dispose(); }
    });
  }

  await check(`vlaggen aan, gewone planning via het eigen ${route}: na Automatisch opslaan leest de volgende ronde een tik later het doel niet`, async () => {
    const own = await plainOwnTarget(route, 'auto-tweede-ronde');
    try {
      own.store.getState().setAutoSaveToFile(true);
      const controller = createFileAutoSaveController({ getState: own.store.getState, enabled: () => true });
      edit(own.store);
      await controller.flush();
      own.aged();
      await writtenStampConfirmed(own.store);
      const before = own.contentReads();
      own.beforeNextWrite();
      edit(own.store);
      await controller.flush();
      assert.equal(own.store.getState().isDirty, false, 'de tweede ronde schreef');
      assert.equal(own.readsUpToWrite() - before, 0, 'de tweede ronde leest het eigen doel niet vóór het schrijven');
      assert.deepEqual(known(own.store), own.now());
    } finally { own.dispose(); }
  });

  await check(`vlaggen aan, gewone planning via het eigen ${route}: Automatisch opslaan scant een ongewijzigd doel niet en weigert een gebouwmodel`, async () => {
    const own = await plainOwnTarget(route, 'auto-zonder-scan');
    try {
      own.store.getState().setAutoSaveToFile(true);
      const controller = createFileAutoSaveController({ getState: own.store.getState, enabled: () => true });
      edit(own.store);
      await controller.flush();
      assert.equal(own.store.getState().isDirty, false, 'de ronde schreef');
      assert.equal(own.fullScans(), 0, 'geen herbouw op een ongewijzigd doel');
      assert.equal(origin(own.store), 'written');
      own.put(modelBytes);
      edit(own.store);
      await quietly(() => controller.flush());
      assert.equal(own.store.getState().isDirty, true, 'een gebouwmodel op het doel wordt niet overschreven');
      assert.deepEqual(own.now(), print(modelBytes));
      assert(own.fullScans() >= 1);
    } finally { own.dispose(); }
  });
}

rmSync(dir, { recursive: true, force: true });
console.log(`Tabblad kent de schijfversie: ${passed} geslaagd, ${failed} mislukt.`);
if (failed) process.exitCode = 1;
checkVoltooid();
