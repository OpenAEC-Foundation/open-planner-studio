// #804 PR 9a: de echte herstelopslag en documentacties; bronobjecten alleen op identiteit/hash.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { loadStore, openInStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { installNodeFileIpc } from './nodeFileIpc';
import { installFakeRecoveryIndexedDb } from './fakeRecoveryIndexedDb';
import { mergeProblems, openForeign } from './ifcMergeKern';
import { SOURCE_COPY_DB, sourceCopyReferenceKey } from '@/services/recovery/recoverySourceCopies';
import { classify } from '@/services/ifc/foreign/classify';
import { scanForeignStep } from '@/services/ifc/foreign/oldOwnHeader';
import { RecoveryDeltaTracker } from '@/services/recovery/recoveryDelta';
import { runRecoveryTick } from '@/services/recovery/recoverySnapshot';
import { clearRecovery, holdRecoveryForLater, loadRecovery, retainRestoredRecovery, saveRecovery } from '@/services/recovery/recoveryStore';
import { recoverySourceDocument } from '@/state/recoverySourceDocument';
import { sourceScanPending } from '@/state/documentSource';
import { recoverySnapshotInput, writeRecoverySnapshot } from '@/services/recovery/recoverySnapshotInput';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { IfcCalendarTimePrecisionError } from '@/services/ifc/ifcErrors';
import { createFileAutoSaveController } from '@/services/actualAutosave/fileAutoSave';
import { createCloseDocumentDialogActions } from '@/components/layout/DocumentChrome/closeDocumentActions';
import { ownRecoveryNames } from '@/services/recovery/recoveryPaths';
import { planTauriV3RecoverySave, parseRecoveryManifest } from '@/services/recovery/recoveryStore';
import { checkRecoveryDocuments, checkRecoveryManifestVersion } from '@/services/recovery/recoveryManifest';
import { readRecoveryDocument } from '@/state/readRecoveryDocument';
import { registerRecoveryFlush } from '@/services/recovery/recoveryFlush';
import { pendingIfcSourceSha256, replaceWithRecoveryPending } from '@/services/recovery/recoveryPendingSource';
import { runProjectFileWrite } from '@/services/fileAccess/writeCoordinator';
import { resetSiteAskers, setSiteSaveAsker } from '@/services/fileAccess/siteDialogs';
import { castDraft } from 'immer';
import { checkVoltooid } from './checkKit';
import { settledAfterOpen } from './scanNaOpenen';

async function main(): Promise<void> {
  /** Deze proeven kennen geen afsluiten of update: de poort van de schrijfrij staat altijd open. */
  const noFinalPhase = (): never => { throw new Error('de laatste fase van afsluiten of de updater is hier niet begonnen'); };

  installDeterminism();
  await loadStore();
  // De dubbel herstelt de prototypefuncties van een hosthandle na structuredClone. In Chromium
  // doet IndexedDB dit native; dit is geen bewijs van browserrechten na een echte procescrash.
  const handleData = new Map<string, Uint8Array>();
  class Handle {
    readonly kind = 'file';
    constructor(readonly name: string) {}
    async queryPermission() { return 'granted'; }
    async getFile() {
      const bytes = handleData.get(this.name);
      if (!bytes) throw new DOMException('Geen leestoestemming', 'NotAllowedError');
      return new File([new Uint8Array(bytes).buffer], this.name);
    }
  }
  function hydrateHandles(value: unknown): void {
    if (!value || typeof value !== 'object') return;
    if (Reflect.get(value, 'kind') === 'file' && handleData.has(Reflect.get(value, 'name'))) Object.setPrototypeOf(value, Handle.prototype);
    else for (const child of Object.values(value)) hydrateHandles(child);
  }
  let failCopy = false, failManifest = false, interruptCleanup = false, failSourceReference = false;
  let failSourceRead = false;
  let copyWrites = 0, enforceCopyOrder = false;
  const copyNotices: string[] = [];
  const idb = installFakeRecoveryIndexedDb({
    onRead: (store, method, value) => {
      hydrateHandles(value);
      if (failSourceRead && store === 'sources' && method === 'get') throw new Error('IFC-bronopslag tijdelijk niet leesbaar');
      if (interruptCleanup && store === 'references' && method === 'getAll') throw new Error('crash vóór opruimen');
    },
    onPut: (store, value) => {
      if (store === 'xer-archives') {
        const written = Reflect.get(value, 'bytes');
        if (written instanceof Uint8Array) assert(hash(written) !== hash(bytes), 'geen IFC-bronbytes in de bestaande herstel-database');
      }
      if (store === 'sources') { copyWrites++; if (failCopy) throw new DOMException('quotum', 'QuotaExceededError'); }
      if (store === 'references' && failSourceReference) throw new DOMException('quotum', 'QuotaExceededError');
      if (store === 'records' && Reflect.get(value, 'kind') === 'manifest') {
        if (failManifest) throw new Error('crash vóór manifest');
        for (const doc of Reflect.get(value, 'documents') as { ifcSource?: { sha256: string; handle?: unknown }; foreignSource?: { filePath?: string } }[]) {
          if (enforceCopyOrder && doc.ifcSource && !doc.ifcSource.handle && !doc.foreignSource?.filePath?.startsWith('/')) {
            assert(idb.store('sources', SOURCE_COPY_DB).has(doc.ifcSource.sha256), 'de kopie staat vóór het manifest');
          }
        }
      }
    },
  });
  const session = new Map<string, string>();
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => session.set(k, v),
    removeItem: (k: string) => session.delete(k),
  } });
  const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
  const bytes = new Uint8Array(readFileSync(join(root, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc')));
  const dir = mkdtempSync(join(tmpdir(), 'ops-recovery-source-'));
  const evidenceDir = process.env.OPS_RECOVERY_IFC_EVIDENCE ?? dir;
  const hash = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');
  type Store = Awaited<ReturnType<typeof openInStore>>['store'];
  function desktop() {
    const ipc = installNodeFileIpc(), internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const invoke = internals.invoke;
    let target: string | null = null;
    // De koppen (derde argument) gaan mee: `writeFile` geeft pad en opties daarin door.
    internals.invoke = async (c, a, o) => c === 'plugin:dialog|save' ? target
      : c === 'plugin:fs|read_file' ? new Uint8Array(readFileSync((a as { path: string }).path)) : invoke(c, a, o);
    return { ...ipc, choose: (p: string) => { target = p; } };
  }
  async function saveAs(store: Store, name: string) {
    const ipc = desktop(), target = join(dir, name); ipc.choose(target);
    try { await store.getState().saveFileAs(); assert(existsSync(target), `bestand geschreven: ${name}`); }
    finally { ipc.dispose(); }
    return new Uint8Array(readFileSync(target));
  }
  async function tick(store: Store, enabled = true, tracker = new RecoveryDeltaTracker()) {
    // De desktopproeven gebruiken de webopslagnaad voor het manifest, maar vangen de
    // documentmomentopname op het juiste platform (op desktop is geen bronkopie nodig).
    const desktopCapture = store.getState().filePath?.startsWith(dir) && !store.getState().siteFileId ? desktop() : null;
    let docs;
    try { docs = store.getState().getOpenDocumentPayloads().map(({ id, payload }) => recoverySourceDocument(id, payload, enabled)); }
    finally { desktopCapture?.dispose(); }
    await runRecoveryTick(tracker, store.getState().activeDocumentId, docs, undefined, undefined, id => copyNotices.push(id));
    return loadRecovery();
  }
  async function restore(loaded: Awaited<ReturnType<typeof loadRecovery>>, enabled = true) {
    const { createAppStoreContext } = await loadStore(), { store } = createAppStoreContext();
    store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
    const inputs = [];
    for (const doc of loaded.docs) inputs.push(await readRecoveryDocument(doc, loaded.archives, enabled));
    assert.equal(store.getState().restoreDocuments(inputs, loaded.activeDocumentId).skippedIds.length, 0);
    return store;
  }

  // Eerst proef 2: zonder uitzonderingenlijst, na een opslag met een nieuw object.
  const original = (await openInStore(bytes)).store;
  original.getState().addResource({ name: 'Resource vóór crash', type: 'EQUIPMENT', description: '', maxUnits: 2, costPerHour: 37.5 });
  const first = await saveAs(original, 'voor-crash.ifc');
  const task = original.getState().tasks.find(t => !t.isMilestone && t.childIds.length === 0)!;
  original.getState().updateTask(task.id, { name: 'Bewerking na opslag' });
  const loaded = await tick(original);
  const ipc = desktop();
  let recovered: Store;
  try { recovered = await restore(loaded); } finally { ipc.dispose(); }
  assert(recovered!.getState().ifcSource?.foreign, 'herstel heeft het vreemde deel');
  assert.equal(recovered!.getState().foreignSourceMark?.sourceMissing, undefined);
  assert.equal(recovered!.getState().ifcSource!.sha256, hash(first));
  const second = await saveAs(recovered!, 'na-crash.ifc');
  const reopenedFirst = await openForeign(first), reopenedSecond = await openForeign(second);
  assert(reopenedSecond.resources.some(r => r.name === 'Resource vóór crash'));
  assert.equal(reopenedSecond.tasks.find(t => t.id === task.id)?.name, 'Bewerking na opslag');
  const resourceGuid = (d: typeof reopenedFirst) => {
    const r = d.resources.find(r => r.name === 'Resource vóór crash')!;
    return d.ifcGlobalIds?.[`res:${r.id}`];
  };
  assert(resourceGuid(reopenedFirst));
  assert.equal(resourceGuid(reopenedSecond), resourceGuid(reopenedFirst), 'geen nieuwe GlobalId voor de opgeslagen resource');
  const rootGuids = (data: Uint8Array) => {
    const index = scanForeignStep(data), guids: string[] = [];
    for (let c = 0; c < index.count; c++) {
      const args = index.argTokens(c);
      if (args && args.length >= 5 && /^'[0-9A-Za-z_$]{22}'$/.test(args[0]) && /^#\d+$/.test(args[1])) guids.push(index.globalId(c));
    }
    return guids.sort();
  };
  assert.deepEqual(rootGuids(second), rootGuids(first), 'alle bestaande objecten, ook hulpobjecten, behouden hun GlobalId');
  assert.deepEqual(mergeProblems(first, second), [], 'vreemde verwijzingen en bytes intact');
  function sameForeignTargets(before: Uint8Array, after: Uint8Array): void {
    const old = scanForeignStep(before), next = scanForeignStep(after), classes = classify(old).classes;
    let checked = 0;
    for (let i = 0; i < old.count; i++) {
      if (!old.isEntity(i) || classes[i] === 1) continue;
      for (let k = old.outStart(i); k < old.outEnd(i); k++) {
        const target = old.outTarget(k);
        if (target < 0) continue;
        const id = old.id(target), actual = next.chunkOf(id);
        assert(actual >= 0, `vreemd doel #${id} bestaat`);
        assert.equal(next.type(actual), old.type(target), `type op vreemd doel #${id}`);
        assert.equal(next.globalId(actual), old.globalId(target), `GlobalId op vreemd doel #${id}`);
        checked++;
      }
    }
    assert(checked > 0, 'de fixture bevat vreemde verwijzingen');
    console.log(`DIRECTE DOELCONTROLE: ${checked} vreemde verwijzingen behouden type en GlobalId op hetzelfde #id.`);
  }
  sameForeignTargets(first, second);
  console.log('PROEF 2 GROEN: twee bewerkingen, volledig heropenen, dezelfde GlobalId; geen idExceptions.');
  assert(idb.store('records').size > 0);
  await clearRecovery();
  writeFileSync(join(dir, 'proef2-groen.txt'), 'Geen idExceptions nodig.\n');

  async function openAt(data: Uint8Array, ref: import('@/services/fileAccess/fileAccessTypes').FileRef | null) {
    const { createAppStoreContext } = await loadStore(), { store } = createAppStoreContext();
    store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
    await store.getState().openOpenedFile({ name: 'bron.ifc', content: '', bytes: data, ref });
    await settledAfterOpen(store);
    assert(!sourceScanPending(store.getState()), 'de scan van openen is afgerond'); return store;
  }
  const durationEdit = (store: Store) => {
    const t = store.getState().tasks.find(t => !t.isMilestone && t.childIds.length === 0)!;
    store.getState().updateTask(t.id, { time: { ...t.time, durationUnit: 'days', durationMinutes: undefined, scheduleDuration: t.time.scheduleDuration + 1 } });
    return { id: t.id, duration: store.getState().tasks.find(task => task.id === t.id)!.time.scheduleDuration };
  };
  async function noWrites(store: Store) {
    const ipc = desktop(); ipc.choose(join(dir, 'mag-nooit-bestaan.ifc'));
    try {
      const id = store.getState().activeDocumentId;
      await store.getState().saveFile(); await store.getState().saveFileAs();
      assert.equal(await store.getState().saveFileForDocument(id), false);
      const exported = await store.getState().exportAs('ifc');
      assert(exported.ok && exported.cancelled === true);
      await store.getState().exportProjectWithPool();
      store.setState(s => { s.autoSaveToFile = true; });
      await createFileAutoSaveController({ getState: store.getState, enabled: () => true }).flush();
      let closed = false;
      await createCloseDocumentDialogActions({
        pendingId: id, getActiveDocumentId: () => store.getState().activeDocumentId,
        switchDocument: store.getState().switchDocument, closeDocument: () => { closed = true; },
        saveFile: () => store.getState().saveFileForDocument(id), clearPending: () => {},
        restoreOpenerFocus: () => {}, onSavePendingChange: () => {},
      }).save();
      assert.equal(closed, false);
      assert(store.getState().ui.notifications.some(n => n.messageKey === 'notifications.ifcForeignSourceMissing'));
      assert.equal(ipc.calls.some(c => c.options?.write || c.command.includes('write_file') || c.command.includes('write_text_file')), false);
      assert.equal(existsSync(join(dir, 'mag-nooit-bestaan.ifc')), false);
    } finally { ipc.dispose(); }
  }

  // Proef 1: bron op desktop, snapshotbewerking en daarna de bestaande Opslaan als-route.
  const path = join(dir, 'desktop-bron.ifc'); writeFileSync(path, bytes);
  const beforeCrash = await openAt(bytes, { kind: 'path', path });
  const edit = durationEdit(beforeCrash), crash = await tick(beforeCrash);
  const readIpc = desktop(); let afterCrash: Store;
  try { afterCrash = await restore(crash); } finally { readIpc.dispose(); }
  assert.equal(afterCrash!.getState().filePath, path);
  assert.equal(afterCrash!.getState().foreignSourceMark!.byteLength, bytes.length);
  assert.equal(afterCrash!.getState().foreignSourceMark!.sourceMissing, undefined);
  assert.equal(afterCrash!.getState().tasks.find(t => t.id === edit.id)!.time.scheduleDuration, edit.duration);
  const savedCrash = await saveAs(afterCrash!, 'duur-na-crash.ifc');
  assert.equal((await openForeign(savedCrash)).tasks.find(t => t.id === edit.id)!.time.scheduleDuration, edit.duration);
  assert.deepEqual(mergeProblems(bytes, savedCrash), []);
  console.log('PROEF 1 GROEN: snapshotduur behouden, bron/doel terug, volledig heropenen.');

  // Hetzelfde aantal bytes, maar één andere byte, moet op de hash stranden.
  for (const kind of ['gewijzigd', 'weg', 'verkeerde-grootte'] as const) {
    const candidate = { ...crash.docs[0], foreignSource: { filePath: kind === 'weg' ? join(dir, 'weg.ifc') : path, siteFileId: null } };
    const changed = new Uint8Array(bytes); changed[Buffer.from(changed).indexOf("FILE_NAME('") + 11] ^= 1;
    writeFileSync(path, kind === 'verkeerde-grootte' ? changed.subarray(0, changed.length - 1) : changed);
    const ipc = desktop(); let missing: Store;
    try { missing = await restore({ ...crash, docs: [candidate] }); } finally { ipc.dispose(); }
    assert.equal(missing!.getState().foreignSourceMark?.sourceMissing, true, kind);
    assert.equal(missing!.getState().filePath, null, kind);
    assert.equal(missing!.getState().fileHandle, null);
    await noWrites(missing!);
    const repeat = await restore(await tick(missing!));
    assert.equal(repeat.getState().foreignSourceMark?.sourceMissing, true, 'ook na een tweede crash blijft de ontbrekende bron geblokkeerd');
    assert.equal(repeat.getState().filePath, null);
    await noWrites(repeat);
  }
  writeFileSync(path, bytes);
  console.log('PROEF 3 GROEN: gewist, één byte anders en andere grootte: bron ontbreekt, doel weg, nul writes.');
  await clearRecovery();

  // Proef 4: ook een oud kenmerk op een inmiddels gewone planning blokkeert nieuw herstel niet.
  const plain = new Uint8Array(readFileSync(join(root, 'public/examples/03-kantoorgebouw-zuidas.ifc')));
  const plainIpc = desktop(); let normal: Store;
  try { normal = await openAt(plain, { kind: 'path', path: join(dir, 'verplaatst.ifc') }); } finally { plainIpc.dispose(); }
  assert.equal(normal.getState().knownTargetFingerprint?.plainStep, true, 'openen bewees een gewone planning');
  normal.setState(s => { s.foreignSourceMark = beforeCrash.getState().foreignSourceMark; });
  durationEdit(normal);
  const plainRecovery = await tick(normal);
  assert.equal(plainRecovery.docs[0].ifcSource, undefined);
  const plainRestored = await restore(plainRecovery);
  assert.equal(plainRestored.getState().foreignSourceMark, null);
  assert.equal(plainRestored.getState().ifcSource, null, 'geen bewezen actuele schijfbron zonder vreemd deel');
  const expected = writeIFC(buildWriteIFCInput(plainRestored.getState(), 'merge'));
  const output = await saveAs(plainRestored, 'gewone-planning.ifc');
  assert.equal(hash(output), hash(expected));
  console.log('PROEF 4 GROEN: verplaatste gewone bron niet nodig; geen blokkade, bytes van gewone writer.');
  await clearRecovery();

  // Proef 5: hosthandle door de opslagnaad, vervolgens echt getFile + bytes-route + hash.
  handleData.set('handle-model.ifc', bytes);
  const handle = new Handle('handle-model.ifc') as unknown as FileSystemFileHandle;
  const browser = await openAt(bytes, { kind: 'handle', handle }); durationEdit(browser);
  const handleRecovery = await tick(browser);
  assert.equal(handleRecovery.docs[0].ifcSource?.handle?.name, handle.name);
  assert.equal(handleRecovery.docs[0].ifcSource?.handleIsSaveTarget, true);
  const browserRestored = await restore(handleRecovery);
  assert(browserRestored.getState().ifcSource?.foreign);
  assert.equal(browserRestored.getState().foreignSourceMark?.sourceMissing, undefined);
  assert.equal(browserRestored.getState().fileHandle?.name, handle.name);
  assert.equal(browserRestored.getState().foreignSourceMark?.handle?.name, handle.name);
  await openForeign(await saveAs(browserRestored, 'handle-na-herstel.ifc'));
  const wrongHandle = new Uint8Array(bytes); wrongHandle[Buffer.from(wrongHandle).indexOf("FILE_NAME('") + 11] ^= 1;
  handleData.set(handle.name, wrongHandle);
  const changedHandle = await restore(handleRecovery);
  assert.equal(changedHandle.getState().foreignSourceMark?.sourceMissing, true);
  assert.equal(changedHandle.getState().fileHandle, null);
  console.log('PROEF 5 GROEN: handle teruggelezen; gewijzigde inhoud geweigerd.');
  await clearRecovery();
  // PR 9b: de echte browser-/siteketen met een eigen database naast ops-recovery v3.
  enforceCopyOrder = true;
  const sourceStore = () => idb.store('sources', SOURCE_COPY_DB);
  const copyRefs = () => idb.store('references', SOURCE_COPY_DB);
  assert.equal(idb.databases.has(SOURCE_COPY_DB), false, 'desktop en handle maakten geen kopiedatabase');
  const offCopy = await openAt(bytes, null); durationEdit(offCopy);
  const offPayload = offCopy.getState().getOpenDocumentPayloads()[0];
  assert(recoverySourceDocument(offPayload.id, offPayload.payload, false).sourceCopy === undefined, 'flag uit draagt geen kopie');
  await tick(offCopy, false);
  assert.equal(idb.databases.has(SOURCE_COPY_DB), false, 'flag uit maakt geen extra database');
  await clearRecovery();
  const withoutHandle = await openAt(bytes, null), browserEdit = durationEdit(withoutHandle);
  const browserTracker = new RecoveryDeltaTracker();
  const browserCrash = await tick(withoutHandle, true, browserTracker);
  assert.equal(sourceStore().size, 1);
  assert.equal(copyWrites, 1);
  assert.equal(idb.databases.get('ops-recovery')?.version, 3);
  assert.equal(idb.store('xer-archives').size, 0, 'bronkopieën gebruiken de XER-store niet');
  assert.deepEqual([...idb.databases.get('ops-recovery')!.stores].sort(), ['records', 'xer-archives']);
  assert.deepEqual([...idb.databases.get(SOURCE_COPY_DB)!.stores].sort(), ['references', 'sources']);
  const browserRecovered = await restore(browserCrash);
  assert.equal(browserRecovered.getState().ifcSource!.sha256, hash(bytes));
  assert.equal(browserRecovered.getState().foreignSourceMark?.sourceMissing, undefined);
  assert.equal(browserRecovered.getState().tasks.find(t => t.id === browserEdit.id)!.time.scheduleDuration, browserEdit.duration);
  // Opslaan als in de browser levert werkelijk een Blob-download; de openingsbron blijft gelijk.
  const win = window as unknown as Record<string, unknown>, previousDocument = globalThis.document;
  const previousCreate = URL.createObjectURL, previousRevoke = URL.revokeObjectURL;
  let downloaded: Blob | undefined;
  URL.createObjectURL = blob => { downloaded = blob as Blob; return 'blob:test'; };
  URL.revokeObjectURL = () => {};
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement: () => ({ href: '', download: '', click: () => {}, remove: () => {}, style: {} }),
    body: { appendChild: () => {} },
  } });
  try { await browserRecovered.getState().saveFileAs(); }
  finally {
    Object.defineProperty(globalThis, 'document', { configurable: true, value: previousDocument });
    URL.createObjectURL = previousCreate; URL.revokeObjectURL = previousRevoke;
  }
  assert(downloaded, 'Opslaan als leverde een download');
  const downloadBytes = new Uint8Array(await downloaded.arrayBuffer());
  assert.equal((await openForeign(downloadBytes)).tasks.find(t => t.id === browserEdit.id)!.time.scheduleDuration, browserEdit.duration);
  assert.deepEqual(mergeProblems(bytes, downloadBytes), []); sameForeignTargets(bytes, downloadBytes);
  assert.equal(browserRecovered.getState().ifcSource!.sha256, hash(bytes), 'download vervangt de bron niet');
  await tick(withoutHandle, true, browserTracker);
  assert.equal(copyWrites, 1, 'ongewijzigde tick kopieert niet opnieuw');

  // Gewist en beschadigd: de centrale hashcontrole blijft verplicht; elke bestaande documentroute nul bytes.
  const stored = sourceStore().get(hash(bytes))!;
  for (const broken of ['weg', 'hash'] as const) {
    if (broken === 'weg') sourceStore().delete(hash(bytes));
    else {
      const changed = new Uint8Array(bytes); changed[Buffer.from(changed).indexOf("FILE_NAME('") + 11] ^= 1;
      sourceStore().set(hash(bytes), { id: hash(bytes), bytes: changed });
    }
    const missing = await restore(browserCrash);
    assert.equal(missing.getState().foreignSourceMark?.sourceMissing, true, broken);
    assert.equal(missing.getState().filePath, null); assert.equal(missing.getState().siteFileId, null);
    await noWrites(missing);
    sourceStore().set(hash(bytes), stored);
  }
  // Een oude kopie kan wél als terugval dienen bij geweigerde handletoegang; geen kopie voor handles bijbouwen.
  const denied = new Handle('geen-toestemming') as unknown as FileSystemFileHandle;
  const withDeniedHandle = { ...browserCrash, docs: browserCrash.docs.map(d => ({
    ...d, ifcSource: { ...d.ifcSource!, handle: denied, handleIsSaveTarget: true as const },
  })) };
  const fallback = (await restore(withDeniedHandle)).getState();
  assert.equal(fallback.ifcSource?.sha256, hash(bytes));
  assert.equal(fallback.foreignSourceMark?.sourceMissing, undefined);
  assert.equal(fallback.foreignSourceMark?.handle, null);
  assert.equal(fallback.fileHandle, null);
  await clearRecovery(); assert.equal(sourceStore().size, 0); assert.equal(copyRefs().size, 0);
  console.log('PROEF 9b browser: download en heropenen volledig; gewiste/beschadigde kopie geweigerd; handle-terugval.');

  for (const sharedWithOtherTab of [false, true]) {
    const deferred = await openAt(bytes, null);
    durationEdit(deferred);
    const [{ id, ifc, ifcSource, sourceCopyDocumentKey }] = (await tick(deferred)).docs;
    assert(ifcSource && sourceCopyDocumentKey, 'de uit te stellen planning heeft een bronkopie');
    const sha = ifcSource.sha256;
    const heldReference = sourceCopyReferenceKey(sourceCopyDocumentKey, sha);
    assert(copyRefs().has(heldReference));
    const otherSession = 'ander-tabblad-1575';
    const otherManifest = otherSession + '::manifest';
    const otherDocKey = otherSession + '::doc::' + id;
    const otherReference = sourceCopyReferenceKey(otherDocKey, sha);
    if (sharedWithOtherTab) {
      const records = idb.store('records');
      const ownManifest = records.get(sourceCopyDocumentKey.split('::')[0] + '::manifest');
      const version = Reflect.get(ownManifest as object, 'version');
      const addedAt = Date.now();
      records.set(otherManifest, { id: otherManifest, kind: 'manifest', sessionId: otherSession, version,
        activeDocumentId: id, documents: [{ id, ifc: otherDocKey, filePath: null, isDirty: true, datesAsRecorded: false, ifcSource }], addedAt });
      records.set(otherDocKey, { id: otherDocKey, kind: 'doc', sessionId: otherSession, docId: id, ifc, addedAt });
      copyRefs().set(otherReference, { id: otherReference, documentKey: otherDocKey, sha256: sha });
    }
    try {
      await holdRecoveryForLater();
      const held = await loadRecovery();
      assert.equal(held.docs[0]?.sourceCopyDocumentKey, sourceCopyDocumentKey);
      const recovered = await restore(held);
      assert.equal(recovered.getState().ifcSource?.sha256, sha, 'de uitgestelde bronkopie is werkelijk gebruikt');
      await retainRestoredRecovery(held.docs, 'complete', new Set([id]));
      durationEdit(recovered);
      const writesBeforeReplacement: number = copyWrites;
      const replacement = await tick(recovered, false);
      assert.deepEqual(replacement.docs.map(doc => [doc.id, doc.ifcSource]), [[id, undefined]]);
      assert.equal(copyWrites - writesBeforeReplacement, 0, 'de vervangende herstelronde schrijft geen nieuwe bronkopie');
      assert.equal(idb.store('records').has(sourceCopyDocumentKey), false, 'de uitgestelde generatie is vervangen');
      assert.equal(copyRefs().has(heldReference), false, 'de verwijzing van de vervangen generatie is opgeruimd');
      assert.equal(copyRefs().has(otherReference), sharedWithOtherTab, 'alleen de verwijzing van het andere tabblad blijft staan');
      assert.equal(sourceStore().has(sha), sharedWithOtherTab, 'het blob blijft bewaard zolang het andere tabblad ernaar verwijst');
      await clearRecovery();
      assert.equal(sourceStore().has(sha), sharedWithOtherTab, 'ook wissen laat de bron van het andere tabblad intact');
    } finally {
      await clearRecovery();
      idb.store('records').delete(otherManifest);
      idb.store('records').delete(otherDocKey);
      copyRefs().delete(otherReference);
      copyRefs().delete(heldReference);
      sourceStore().delete(sha);
    }
  }
  console.log('PROEF 1575 web: een vervangen herstelgeneratie laat haar bronkopie alleen achter bij een andere verwijzing.');

  for (const [disposition, matchingSiteVersion] of [
    ['huidig', true], ['uitgesteld', true], ['huidig', false], ['uitgesteld', false],
  ] as const) {
    const scenario = disposition + (matchingSiteVersion ? ', dezelfde sitebasis' : ', gewijzigde sitebasis');
    const siteId = 'site-herstel-bij-schrijfweigering', siteVersion = 'basisversie-voor-herstel';
    const changedSiteVersion = 'nieuwe-basisversie-na-herstel';
    const model = await openAt(bytes, { kind: 'site', id: siteId });
    model.setState(s => { s.siteFileVersion = siteVersion; });
    durationEdit(model);
    const [original] = (await tick(model)).docs;
    assert(original.ifcSource && original.sourceCopyDocumentKey && original.ifcSource.copyBinding);
    const sha = original.ifcSource.sha256;
    const oldReference = sourceCopyReferenceKey(original.sourceCopyDocumentKey, sha, original.ifcSource.copyBinding);
    if (disposition === 'uitgesteld') await holdRecoveryForLater();
    const offered = await loadRecovery();
    const recovered = await restore(offered);
    assert.deepEqual(recovered.getState().ifcSource?.bytes, bytes, scenario + ': de modelbron is met succes gelezen');
    assert.equal(recovered.getState().siteFileId, siteId);
    assert.equal(recovered.getState().siteFileVersion, siteVersion);
    await retainRestoredRecovery(offered.docs, 'complete', new Set([original.id]));
    const marker = 'Projectbewerking na weigering van de bronverwijzing';
    if (!matchingSiteVersion) recovered.setState(s => { s.siteFileVersion = changedSiteVersion; });
    recovered.getState().setProject({ description: marker });
    assert.equal(recovered.getState().ifcSource?.sha256, sha, scenario + ': dezelfde bronbytes');
    recovered.getState().newDocument();
    const healthy = recovered.getState().activeDocumentId;
    const healthyTask = 'Gezond tabblad schrijft door';
    recovered.getState().addTask({ name: healthyTask });
    const tracker = new RecoveryDeltaTracker();
    failSourceReference = true;
    try {
      const saved = await tick(recovered, true, tracker);
      const current = saved.docs.find(doc => doc.id === original.id);
      assert(current, scenario + ': de modelplanning blijft beschikbaar');
      assert(copyRefs().has(oldReference) && sourceStore().has(sha), scenario + ': bron en verwijzing blijven beschikbaar');
      const reopened = await restore(saved);
      const documents = new Map(reopened.getState().getOpenDocumentPayloads().map(doc => [doc.id, doc.payload]));
      const restoredModel = documents.get(original.id);
      assert(restoredModel, scenario + ': de modelplanning heropent');
      assert.equal(documents.get(healthy)?.tasks.some(task => task.name === healthyTask), true,
        scenario + ': de tweede planning wordt ook vastgelegd');
      assert.deepEqual(restoredModel.ifcSource?.bytes, bytes, scenario + ': heropening leest het oorspronkelijke model');
      assert.equal(restoredModel.ifcSource?.sha256, sha, scenario);
      assert.equal(restoredModel.project.description, marker, scenario + ': de nieuwste planning komt terug');
      assert.equal(restoredModel.siteFileId, matchingSiteVersion ? siteId : null, scenario + ': alleen een bewezen sitedoel blijft gebonden');
      assert.equal(restoredModel.siteFileVersion, matchingSiteVersion ? siteVersion : null, scenario);
      if (matchingSiteVersion) {
        recovered.getState().switchDocument(original.id);
        const secondEdit = 'Nog een bewerking na de overname van de bronverwijzing';
        recovered.getState().setProject({ description: secondEdit });
        const secondSave = await tick(recovered, true, tracker);
        const secondRestore = await restore(secondSave);
        const secondModel = secondRestore.getState().getOpenDocumentPayloads().find(doc => doc.id === original.id)?.payload;
        assert.equal(secondModel?.project.description, secondEdit, scenario + ': opnieuw bewaren tijdens dezelfde weigering');
        assert.deepEqual(secondModel?.ifcSource?.bytes, bytes, scenario);
        assert.equal(secondModel?.siteFileVersion, siteVersion, scenario);
      } else {
        assert.equal(current.sourceCopyDocumentKey, original.sourceCopyDocumentKey, scenario);
        assert.equal(current.siteFileId ?? null, null, scenario + ': het manifest bevat geen onbewezen sitedoel');
        assert.equal(current.siteFileVersion ?? null, null, scenario + ': het manifest bevat geen onbewezen sitebasis');
        assert.equal(current.foreignSource?.siteFileId ?? null, null, scenario + ': de bronmarkering bindt geen onbewezen sitedoel');
      }
    } finally { failSourceReference = false; }
    if (!matchingSiteVersion) {
      const complete = await tick(recovered, true, tracker);
      const replacement = complete.docs.find(doc => doc.id === original.id);
      assert(replacement?.ifcSource?.copyBinding && replacement.sourceCopyDocumentKey,
        scenario + ': de modelplanning krijgt bij de volgende ronde een bewezen nieuwe sitebasis');
      const newReference = sourceCopyReferenceKey(replacement.sourceCopyDocumentKey, sha, replacement.ifcSource.copyBinding);
      assert.notEqual(newReference, oldReference, scenario);
      assert(copyRefs().has(newReference) && !copyRefs().has(oldReference), scenario);
      const restored = await restore(complete);
      const restoredModel = restored.getState().getOpenDocumentPayloads().find(doc => doc.id === original.id)?.payload;
      assert(restoredModel, 'de modelplanning heropent na de volgende ronde');
      assert.equal(restoredModel.project.description, marker, scenario + ': dezelfde tracker bevestigt de nieuwe sitebasis zonder een extra bewerking');
      assert.equal(restoredModel.ifcSource?.sha256, sha);
      assert.equal(restoredModel.siteFileId, siteId);
      assert.equal(restoredModel.siteFileVersion, changedSiteVersion, 'na een geslaagde schrijfronde komt de nieuwe sitebasis terug');
    }
    await clearRecovery();
  }
  console.log('PROEF 1575 web: nieuwe bewerkingen en het bewezen model heropenen ook bij schrijfweigering na een wijziging van de sitebasis.');

  {
    const siteId = 'site-herstel-bij-overgeslagen-kalender';
    const model = await openAt(bytes, { kind: 'site', id: siteId });
    model.setState(s => { s.siteFileVersion = 'basisversie-model'; });
    durationEdit(model);
    const offered = await tick(model);
    const [original] = offered.docs;
    assert(original.ifcSource?.copyBinding && original.sourceCopyDocumentKey);
    const oldRef = sourceCopyReferenceKey(original.sourceCopyDocumentKey, original.ifcSource.sha256, original.ifcSource.copyBinding);
    const restored = await restore(offered);
    await retainRestoredRecovery(offered.docs, 'complete', new Set([original.id]));
    const changedSource = new Uint8Array(bytes.byteLength + 1);
    changedSource.set(bytes);
    changedSource[bytes.byteLength] = 10;
    restored.setState(s => {
      assert(s.ifcSource?.foreign);
      s.ifcSource = castDraft({ ...s.ifcSource, bytes: changedSource, sha256: hash(changedSource) });
      s.siteFileVersion = 'basisversie-na-vervanging';
    });
    const lastSaved = 'Laatste planning vóór de onschrijfbare kalender';
    restored.getState().setProject({ description: lastSaved });
    restored.getState().newDocument();
    const healthy = restored.getState().activeDocumentId;
    const tracker = new RecoveryDeltaTracker();
    failSourceReference = true;
    let first;
    try { first = await tick(restored, true, tracker); }
    finally { failSourceReference = false; }
    const backup = first.docs.find(doc => doc.id !== original.id && doc.ifcSource?.sha256 === original.ifcSource?.sha256);
    assert(backup && copyRefs().has(oldRef), 'de vorige planning met model is vóór de overgeslagen ronde aanwezig');

    restored.getState().switchDocument(original.id);
    const rejectedDescription = 'Planning met een onschrijfbare kalender';
    restored.getState().setProject({ description: rejectedDescription });
    restored.getState().switchDocument(healthy);
    restored.getState().addTask({ name: 'Het andere tabblad schrijft door' });
    const docs = restored.getState().getOpenDocumentPayloads().map(({ id, payload }) => recoverySourceDocument(id, payload, true));
    let refused = 0;
    assert.equal(await runRecoveryTick(tracker, healthy, docs, async (source, identities) => {
      if (source.project.description === rejectedDescription) { refused++; throw new IfcCalendarTimePrecisionError(450.01); }
      return writeRecoverySnapshot(recoverySnapshotInput(source, identities));
    }), true);
    assert.equal(refused, 1, 'alleen de gewijzigde modelplanning wordt overgeslagen');
    const afterSkip = await loadRecovery();
    assert(copyRefs().has(oldRef) && sourceStore().has(original.ifcSource.sha256), 'de overgeslagen ronde bewaart de oude modelverwijzing en bron');
    const reopened = await restore(afterSkip);
    const restoredDocs = new Map(reopened.getState().getOpenDocumentPayloads().map(doc => [doc.id, doc.payload]));
    assert.deepEqual(restoredDocs.get(backup.id)?.ifcSource?.bytes, bytes, 'de aparte kopie opent nog met het volledige model');
    assert.equal(restoredDocs.get(original.id)?.project.description, lastSaved, 'de laatste opgeslagen planning komt terug');
    assert.equal(restoredDocs.get(original.id)?.siteFileId, null, 'de overgeslagen opslag bindt geen onbewezen site');
    assert(restoredDocs.get(healthy)?.tasks.some(task => task.name === 'Het andere tabblad schrijft door'));

    const replacement = await tick(restored, true, tracker);
    assert(!replacement.docs.some(doc => doc.id === backup.id), 'pas de vastgelegde bronvervanging ruimt de aparte kopie op');
    assert(!copyRefs().has(oldRef), 'de oude modelverwijzing komt pas na de vervanging vrij');
    await clearRecovery();
  }

  for (const disposition of ['huidig', 'uitgesteld'] as const) {
    const siteId = 'site-herstel-' + disposition, siteVersion = 'basisversie-voor-herstel';
    const model = await openAt(bytes, { kind: 'site', id: siteId });
    model.setState(s => { s.siteFileVersion = siteVersion; });
    durationEdit(model);
    const [original] = (await tick(model)).docs;
    assert(original.ifcSource && original.sourceCopyDocumentKey);
    const sha = original.ifcSource.sha256;
    assert(copyRefs().has(sourceCopyReferenceKey(original.sourceCopyDocumentKey, sha, original.ifcSource.copyBinding)));
    if (disposition === 'uitgesteld') await holdRecoveryForLater();
    const held = await loadRecovery();
    failSourceRead = true;
    try {
      const recovered = await restore(held);
      assert.equal(recovered.getState().foreignSourceMark?.sourceMissing, true, disposition);
      await retainRestoredRecovery(held.docs, 'complete', new Set());
      recovered.getState().newDocument();
      const healthyId = recovered.getState().activeDocumentId;
      const taskId = recovered.getState().addTask({ name: 'Begintaak in de tweede planning' });
      const tracker = new RecoveryDeltaTracker();
      for (const round of [1, 2]) {
        failSourceRead = round === 1;
        const label = disposition + ', ronde ' + round;
        const editedDescription = 'Modelplanning na bronweigering, ronde ' + round;
        const editedTask = 'Tweede planning na bronweigering, ronde ' + round;
        recovered.getState().switchDocument(original.id);
        assert.equal(recovered.getState().foreignSourceMark?.sourceMissing, true, label);
        recovered.getState().setProject({ description: editedDescription });
        recovered.getState().switchDocument(healthyId);
        recovered.getState().updateTask(taskId, { name: editedTask });
        const saved = await tick(recovered, true, tracker);
        const reopened = await restore(saved);
        const documents = new Map(reopened.getState().getOpenDocumentPayloads().map(doc => [doc.id, doc.payload]));
        const restoredModel = documents.get(original.id);
        assert(restoredModel, label + ': de modelplanning blijft beschikbaar');
        assert.equal(restoredModel.project.description, editedDescription, label + ': de herstelkopie bevat de laatste modelplanning');
        assert.equal(documents.get(healthyId)?.tasks.some(task => task.name === editedTask), true,
          label + ': de tweede planning bevat de laatste taakbewerking');
        assert(sourceStore().has(sha), label + ': de opgeslagen modelbytes blijven bereikbaar');
        if (failSourceRead) {
          assert.equal(restoredModel.foreignSourceMark?.sourceMissing, true, label);
          assert.equal(restoredModel.siteFileId, null, label + ': zonder model is er geen site-opslagdoel');
        } else {
          assert.deepEqual(restoredModel.ifcSource?.bytes, bytes, label + ': het oorspronkelijke model komt bytegelijk terug');
          assert.equal(restoredModel.ifcSource?.sha256, sha, label);
          assert.equal(restoredModel.siteFileId, siteId, label);
          assert.equal(restoredModel.siteFileVersion, siteVersion, label + ': de oorspronkelijke sitebasis komt terug');
        }
      }
      interruptCleanup = true;
      try {
        await clearRecovery();
        assert.equal((await loadRecovery()).docs.length, 0, disposition + ': de planning is verworpen');
        assert.equal(sourceStore().has(sha), true, disposition + ': opruimen van de bron is tijdelijk geweigerd');
      } finally { interruptCleanup = false; }
    } finally {
      failSourceRead = false;
      await clearRecovery();
    }
    assert.equal(sourceStore().has(sha), false, disposition + ': opnieuw wissen ruimt ook de overgedragen bron op');
  }
  console.log('PROEF 1575 web: nieuwe bewerkingen heropenen tijdens en na leesweigering, met behoud van model en sitebasis.');

  // Sitebasis alleen naast de kopie: geen nieuwe doelvelden in het manifest.
  const site = await openAt(bytes, { kind: 'site', id: 'site-model' });
  site.setState(s => { s.siteFileVersion = 'v1'; });
  const siteTracker = new RecoveryDeltaTracker(); durationEdit(site);
  const siteCrash = await tick(site, true, siteTracker);
  const recoveredSite = await restore(siteCrash);
  assert.equal(recoveredSite.getState().siteFileId, 'site-model');
  assert.equal(recoveredSite.getState().siteFileVersion, 'v1');
  assert.equal(siteCrash.docs[0].siteFileId ?? null, null); assert.equal(siteCrash.docs[0].siteFileVersion ?? null, null);
  const requests: { id?: string; data: Blob; baseVersion?: string }[] = [];
  win.openaecHost = { storage: { list: async () => [], versions: async () => [], open: async () => null,
    save: async (request: { id?: string; data: Blob; baseVersion?: string }) => {
      requests.push(request); return { id: request.id, name: 'site.ifc', version: `v${requests.length + 1}` };
    },
  } };
  try {
    await recoveredSite.getState().saveFile();
    assert.equal(requests.length, 1); assert.equal(requests[0].baseVersion, 'v1');
    const hostBytes = new Uint8Array(await requests[0].data.arrayBuffer());
    assert.deepEqual(mergeProblems(bytes, hostBytes), []); sameForeignTargets(bytes, hostBytes);
    // Eerst de gewijzigde planning snapshotten, dan site-opslag: bronupdate is metadata-only.
    durationEdit(site); await tick(site, true, siteTracker);
    const oldCrash = await loadRecovery(), oldSha = site.getState().ifcSource!.sha256;
    await site.getState().saveFile();
    const newSha = site.getState().ifcSource!.sha256;
    assert.notEqual(newSha, oldSha);
    failManifest = true;
    await assert.rejects(() => tick(site, true, siteTracker), /crash vóór manifest/);
    failManifest = false;
    assert(sourceStore().has(newSha), 'crashvenster 1: nieuwe kopie staat er');
    const oldWindow = await restore(await loadRecovery());
    assert.equal(oldWindow.getState().ifcSource!.sha256, oldSha, 'crashvenster 1: oud manifest herstelt oude kopie');
    assert.equal(oldWindow.getState().siteFileVersion, 'v1');
    interruptCleanup = true;
    const newCrash = await tick(site, true, siteTracker);
    interruptCleanup = false;
    assert(sourceStore().has(oldSha), 'crashvenster 2: oude kopie nog niet opgeruimd');
    assert.equal((await restore(newCrash)).getState().ifcSource!.sha256, newSha, 'crashvenster 2: nieuw manifest herstelt nieuwe kopie');
    assert.equal((await restore(newCrash)).getState().siteFileVersion, 'v3');
    durationEdit(site); const latest = await tick(site, true, siteTracker);
    assert.equal(sourceStore().has(oldSha), false, 'oude kopie weg na nieuwe manifestcommit');
    assert.equal((await restore(latest)).getState().ifcSource!.sha256, newSha);
    assert.equal(oldCrash.docs[0].ifcSource!.sha256, oldSha);
  } finally { delete win.openaecHost; }
  await clearRecovery(); assert.equal(sourceStore().size, 0);
  console.log('PROEF 9b site: basisversie, volledige hostbytes, nieuwe bronkopie; beide crashvensters en opruimen.');

  for (const legacy of [false, true]) {
    const originalId = 'identieke-bron-oud', originalVersion = 'oud-v1';
    const newId = 'identieke-bron-nieuw', newVersion = 'nieuw-v1';
    const originalSite = await openAt(bytes, { kind: 'site', id: originalId });
    originalSite.setState(s => { s.siteFileVersion = originalVersion; });
    const recoveryTracker = new RecoveryDeltaTracker();
    const [before] = (await tick(originalSite, true, recoveryTracker)).docs;
    assert(before.ifcSource && before.sourceCopyDocumentKey);
    const originalHash = before.ifcSource.sha256;
    const originalBinding = before.ifcSource.copyBinding;
    const originalKey = sourceCopyReferenceKey(before.sourceCopyDocumentKey, originalHash, originalBinding);
    if (originalBinding) {
      const originalReference = copyRefs().get(originalKey) as Record<string, unknown> | undefined;
      assert(originalReference);
      copyRefs().set(originalKey, { ...originalReference, siteFileVersion: 'afwijkend' });
      try {
        const corrupt = await restore(await loadRecovery());
        assert.equal(corrupt.getState().siteFileVersion, null, 'een afwijkende binding krijgt geen schrijfbasis');
        assert.equal(corrupt.getState().ifcSource?.sha256, originalHash, 'de bronbytes blijven beschikbaar');
      } finally { copyRefs().set(originalKey, originalReference); }
      if (legacy) {
        const records = idb.store('records');
        const manifestKey = before.sourceCopyDocumentKey.split('::')[0] + '::manifest';
        const manifest = records.get(manifestKey) as { documents: { id: string; ifcSource: typeof before.ifcSource }[] };
        const legacyKey = sourceCopyReferenceKey(before.sourceCopyDocumentKey, originalHash);
        const { binding: _binding, ...legacyReference } = originalReference;
        copyRefs().set(legacyKey, { ...legacyReference, id: legacyKey });
        copyRefs().delete(originalKey);
        const { copyBinding: _copyBinding, ...legacySource } = before.ifcSource;
        records.set(manifestKey, { ...manifest, documents: manifest.documents.map(doc => doc.id === before.id
          ? { ...doc, ifcSource: legacySource } : doc) });
      }
    }
    await retainRestoredRecovery((await loadRecovery()).docs);
    const siteWrites: { id?: string; baseVersion?: string; data: Blob }[] = [];
    setSiteSaveAsker(async () => ({ kind: 'site', name: 'dezelfde-bytes.ifc' }));
    win.openaecHost = { storage: { list: async () => [], versions: async () => [], open: async () => null,
      save: async (request: typeof siteWrites[number]) => {
        siteWrites.push(request);
        return { id: request.id ?? newId, name: 'dezelfde-bytes.ifc', version: request.id ? 'na-ctrl-s' : newVersion };
      },
    } };
    try {
      const current = await restore(await loadRecovery());
      await current.getState().saveFileAs();
      assert.equal(current.getState().siteFileId, newId);
      assert.equal(current.getState().siteFileVersion, newVersion);
      assert.equal(siteWrites.length, 1);
      assert.equal(hash(new Uint8Array(await siteWrites[0].data.arrayBuffer())), originalHash,
        'Opslaan als maakt een ander sitebestand met dezelfde IFC-bytes');
      assert.equal(current.getState().ifcSource?.sha256, originalHash);
      failManifest = true;
      try { await assert.rejects(() => tick(current, true, recoveryTracker), /crash vóór manifest/); }
      finally { failManifest = false; }

      const afterFailure = await restore(await loadRecovery());
      assert.equal(afterFailure.getState().siteFileId, originalId);
      assert.equal(afterFailure.getState().siteFileVersion, originalVersion,
        'een mislukte herstelcommit laat de basisversie van het oude sitebestand intact');
      assert.equal(afterFailure.getState().ifcSource?.sha256, originalHash);
      afterFailure.getState().setProject({ description: 'Toets het originele site-opslagdoel na herstel' });
      await afterFailure.getState().saveFile();
      assert.deepEqual(siteWrites.map(({ id, baseVersion }) => [id, baseVersion]),
        [[undefined, undefined], [originalId, originalVersion]]);

      const replacement = await tick(current, true, recoveryTracker);
      const afterCommit = await restore(replacement);
      assert.equal(afterCommit.getState().siteFileId, newId);
      assert.equal(afterCommit.getState().siteFileVersion, newVersion);
      assert.equal(afterCommit.getState().ifcSource?.sha256, originalHash);
      assert.equal(sourceStore().size, 1, 'beide siteverwijzingen gebruiken dezelfde blob');
      assert.equal(copyRefs().size, 1, 'alleen de gecommitteerde siteverwijzing blijft staan');
      current.setState(s => { s.siteFileVersion = 'nieuw-v2'; });
      failManifest = true;
      try { await assert.rejects(() => tick(current, true, recoveryTracker), /crash vóór manifest/); }
      finally { failManifest = false; }
      assert.equal((await restore(await loadRecovery())).getState().siteFileVersion, newVersion,
        'de afgewezen wijziging van alleen de basisversie laat de gecommitteerde basisversie staan');
      const metadataOnly = await tick(current, true, recoveryTracker);
      assert.equal(metadataOnly.docs[0].ifc, replacement.docs[0].ifc, 'de versie wijzigt zonder een andere planningssnapshot');
      assert.equal((await restore(metadataOnly)).getState().siteFileVersion, 'nieuw-v2');
      assert.equal(copyRefs().size, 1);
    } finally { delete win.openaecHost; resetSiteAskers(); }
    await clearRecovery();
    assert.equal(copyRefs().size, 0);
    assert.equal(sourceStore().size, 0);
  }

  // Best effort: schrijfnaad weigert één keer; snapshotten en bewerken blijven doorgaan.
  const quota = await openAt(bytes, null), quotaTracker = new RecoveryDeltaTracker(); durationEdit(quota);
  const attemptsBefore = copyWrites; failCopy = true;
  for (let i = 0; i < 3; i++) {
    durationEdit(quota); const failed = await tick(quota, true, quotaTracker);
    assert.equal(failed.docs[0].ifcSource, undefined, 'geen verwijzing naar een mislukte kopie');
    const recovered = await restore(failed);
    assert.equal(recovered.getState().foreignSourceMark?.sourceMissing, true);
    assert(recovered.getState().tasks.length > 0, 'planning blijft herstelbaar');
  }
  failCopy = false;
  assert.equal(copyWrites - attemptsBefore, 1, 'geen lus van kopieerpogingen');
  assert.equal(copyNotices.filter(id => id === quota.getState().activeDocumentId).length, 1);
  await clearRecovery();

  // Gedeelde kopie, document sluiten, onbekende generatie en andere instantie.
  const shared = await openAt(bytes, null), sharedTracker = new RecoveryDeltaTracker(); durationEdit(shared);
  const firstId = shared.getState().activeDocumentId;
  shared.getState().newDocument();
  await shared.getState().openOpenedFile({ name: 'zelfde.ifc', content: '', bytes, ref: null }); durationEdit(shared);
  await settledAfterOpen(shared);
  const lastId = shared.getState().activeDocumentId;
  await tick(shared, true, sharedTracker); assert.equal(sourceStore().size, 1); assert.equal(copyRefs().size, 2);
  shared.getState().closeDocument(firstId); await tick(shared, true, sharedTracker);
  assert.equal(sourceStore().size, 1); assert.equal(copyRefs().size, 1);
  const otherSha = 'b'.repeat(64), otherKey = 'andere-instantie::doc::extern';
  sourceStore().set(otherSha, { id: otherSha, bytes: new Uint8Array([1]) });
  copyRefs().set(sourceCopyReferenceKey(otherKey, otherSha), { id: sourceCopyReferenceKey(otherKey, otherSha), documentKey: otherKey, sha256: otherSha });
  const unknownKey = 'vreemd::manifest';
  idb.store('records').set(unknownKey, { id: unknownKey, kind: 'manifest', sessionId: 'vreemd', version: 999, addedAt: 0 });
  shared.getState().closeDocument(lastId); await tick(shared, true, sharedTracker);
  assert(sourceStore().has(hash(bytes)), 'onbekende herstelset blokkeert opruimen');
  idb.store('records').delete(unknownKey);
  shared.getState().addTask({ name: 'Nieuw werk na sluiten' }); await tick(shared, true, sharedTracker);
  assert.equal(sourceStore().has(hash(bytes)), false, 'laatste document gesloten: eigen kopie opgeruimd');
  assert(sourceStore().has(otherSha), 'andere instantie blijft staan');
  await clearRecovery(); assert(sourceStore().has(otherSha));
  sourceStore().delete(otherSha); copyRefs().clear();
  enforceCopyOrder = false;
  console.log('PROEF 9b best effort/opruimen: één poging/melding, gedeelde bron, sluiten/wissen, onbekende en vreemde generaties.');

  // Proef 6: echte gemengde herstelset; de basislezer krijgt deze ongewijzigde records in /tmp.
  const mixed = await openAt(bytes, { kind: 'path', path }); durationEdit(mixed);
  const foreignId = mixed.getState().activeDocumentId;
  mixed.getState().newDocument();
  await mixed.getState().openOpenedFile({ name: 'gewoon.ifc', content: '', bytes: plain,
    ref: { kind: 'path', path: join(dir, 'gewoon.ifc') } });
  await settledAfterOpen(mixed);
  const ordinaryId = mixed.getState().activeDocumentId; durationEdit(mixed);
  await tick(mixed);
  const records = [...idb.store('records')];
  const sources = mixed.getState().getOpenDocumentPayloads().map(({ id, payload }) => recoverySourceDocument(id, payload, true));
  const tracker = new RecoveryDeltaTracker();
  const input = tracker.prepare(mixed.getState().activeDocumentId, sources, source => {
    return writeIFC(recoverySnapshotInput(source).input);
  })!;
  const plan = planTauriV3RecoverySave(null, input, 'bewijs', ownRecoveryNames);
  const manifest = { version: 5, documents: plan.documents, activeDocumentId: ordinaryId };
  checkRecoveryManifestVersion(manifest.version); checkRecoveryDocuments(manifest.documents);
  assert(parseRecoveryManifest(JSON.stringify(manifest)));
  const foreign = plan.documents.find(d => d.id === foreignId)!;
  assert.equal(foreign.filePath, null); assert.equal(foreign.siteFileId ?? null, null); assert.equal(foreign.siteFileVersion ?? null, null);
  assert.equal(foreign.ifcSource?.sha256, hash(bytes));
  assert(!('ifcSource' in plan.documents.find(d => d.id === ordinaryId)!));

  // Ook werkelijk gepubliceerde Tauri-manifesten en snapshots uit dezelfde runRecoveryTick.
  const tauriDisk = new Map<string, Uint8Array>();
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'window')!;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { __TAURI_INTERNALS__: {
    invoke: async (cmd: string, args: { path: string; paths: string[]; oldPath: string; newPath: string } & Uint8Array,
      options?: { headers?: { path?: string } }) => {
      switch (cmd) {
        case 'plugin:path|resolve_directory': return '/recovery';
        case 'plugin:path|join': return args.paths.join('/');
        case 'plugin:fs|mkdir': return null;
        case 'plugin:fs|exists': return tauriDisk.has(args.path);
        case 'plugin:fs|read_dir': return [...tauriDisk.keys()].map(p => ({ name: p.slice('/recovery/'.length) }));
        case 'plugin:fs|read_text_file': case 'plugin:fs|read_file': return tauriDisk.get(args.path);
        case 'plugin:fs|stat': return { mtime: 0, atime: null, birthtime: null };
        case 'plugin:fs|write_text_file': case 'plugin:fs|write_file': tauriDisk.set(decodeURIComponent(options!.headers!.path!), new Uint8Array(args)); return null;
        case 'plugin:fs|rename': tauriDisk.set(args.newPath, tauriDisk.get(args.oldPath)!); tauriDisk.delete(args.oldPath); return null;
        case 'plugin:fs|remove': tauriDisk.delete(args.path); return null;
        default: throw new Error(cmd);
      }
    },
  } } });
  try {
    const tauriLoaded = await tick(mixed);
    assert.equal(tauriLoaded.docs.find(d => d.id === foreignId)!.ifcSource!.sha256, hash(bytes));
    assert.equal(tauriLoaded.docs.find(d => d.id === foreignId)!.filePath, null);
  } finally { Object.defineProperty(globalThis, 'window', prior); }

  // Manifestpariteit bij flag uit en flag aan zonder vreemd deel, op dezelfde invoer/generatie.
  const mixedSnapshot = (await loadRecovery()).docs.find(d => d.id === foreignId)!.ifc;
  const parity = [];
  for (const enabled of [false, true]) {
    const docs = (enabled ? normal : mixed).getState().getOpenDocumentPayloads()
      .map(({ id, payload }) => recoverySourceDocument(id, payload, enabled));
    const save = new RecoveryDeltaTracker().prepare(docs[0].id, docs, source => writeIFC(recoverySnapshotInput(source).input))!;
    assert(save.documents.every(d => !('ifcSource' in d)));
    await clearRecovery(); await saveRecovery(save);
    const webManifest = [...idb.store('records').values()].find(r => r && typeof r === 'object' && Reflect.get(r, 'kind') === 'manifest');
    assert(webManifest);
    parity.push({ input: save, plan: planTauriV3RecoverySave(null, save, 'pariteit', ownRecoveryNames), webManifest });
  }
  writeFileSync(join(evidenceDir, 'main-input.json'), JSON.stringify({ records, foreignId, ordinaryId, path,
    disk: [...tauriDisk].map(([path, bytes]) => [path, Buffer.from(bytes).toString('base64')]), parity,
  }));
  console.log('PROEF 6c GROEN: v5 + documentcontrole, vreemde documentdoelen leeg; basisinput geschreven.');

  // Geen bytes van het model in snapshot, Worker-invoer, manifest of herstelrecords.
  const snapshot = mixedSnapshot;
  assert(!snapshot.includes('IFCWALL('));
  assert(!JSON.stringify(recoverySnapshotInput(mixed.getState().getOpenDocumentPayloads().find(d => d.id === foreignId)!.payload)).includes('IFCWALL('));
  assert(!JSON.stringify(manifest).includes('IFCWALL('));
  assert(!JSON.stringify(records).includes('IFCWALL('));
  const containsBytes = (value: unknown): boolean => value instanceof Uint8Array || value instanceof ArrayBuffer
    || (value !== null && typeof value === 'object' && Object.values(value).some(containsBytes));
  assert.equal(containsBytes(records), false, 'geen buffers in bestaande herstelrecords');
  assert.equal(containsBytes(recoverySnapshotInput(mixed.getState().getOpenDocumentPayloads().find(d => d.id === foreignId)!.payload)), false, 'geen buffers in Worker-invoer');
  console.log(`PROEF 7 GROEN: bron ${bytes.length} bytes, snapshot ${Buffer.byteLength(snapshot)} bytes, bronverwijzing ${JSON.stringify(foreign.ifcSource).length} tekens; geen modelinhoud in snapshot/Worker/opslag.`);

  // Metadata-only bronupdate gebruikt de nieuwe hash, zonder de oude bytebuffer in de caches.
  const cachedTracker = new RecoveryDeltaTracker();
  const current = mixed.getState().getOpenDocumentPayloads().find(d => d.id === foreignId)!;
  const doc = recoverySourceDocument(current.id, current.payload, true);
  cachedTracker.prepare(foreignId, [doc], () => 'planning'); cachedTracker.commit(foreignId, [doc]);
  const replacement = { ...doc, source: { ...doc.source, ifcSource: { ...doc.source.ifcSource!, sha256: 'a'.repeat(64) } },
    ifcSource: { ...doc.ifcSource!, sha256: 'a'.repeat(64) } };
  const metadataOnly = cachedTracker.prepare(foreignId, [replacement], () => { throw new Error('geen nieuwe serialisatie'); })!;
  assert.equal(metadataOnly.upserts.length, 0);
  assert.equal(metadataOnly.documents[0].ifcSource!.sha256, 'a'.repeat(64));
  const privateCache = cachedTracker as unknown as { serialized: Map<string, { source: { ifcSource: unknown } }> };
  assert.equal(privateCache.serialized.get(foreignId)!.source.ifcSource, null);

  const flagOff = await restore(crash, false);
  assert.equal(flagOff.getState().foreignSourceMark?.sourceMissing, true);
  assert.equal(flagOff.getState().filePath, null);
  console.log('Alle bronherstelproeven GROEN.');

  // Compatibiliteitsinvoer voor de echte lezer/terugzetcode van de basiscommit.
  await clearRecovery();
  const compatibility = await openAt(bytes, { kind: 'site', id: 'compat-site' });
  compatibility.setState(s => { s.siteFileVersion = 'v7'; }); durationEdit(compatibility);
  const compatForeignId = compatibility.getState().activeDocumentId;
  compatibility.getState().newDocument();
  await compatibility.getState().openOpenedFile({ name: 'gewoon.ifc', content: '', bytes: plain, ref: null });
  await settledAfterOpen(compatibility);
  durationEdit(compatibility);
  const compatPlainId = compatibility.getState().activeDocumentId;
  await tick(compatibility);
  const compatInput = new RecoveryDeltaTracker().prepare(compatPlainId,
    compatibility.getState().getOpenDocumentPayloads().map(({ id, payload }) => recoverySourceDocument(id, payload, true)),
    source => writeIFC(recoverySnapshotInput(source).input))!;
  writeFileSync(join(evidenceDir, 'compat-input.json'), JSON.stringify({
    records: [...idb.store('records')], copies: [...sourceStore()].map(([key, value]) => [key,
      { ...(value as object), bytes: [...(value as { bytes: Uint8Array }).bytes] }]),
    references: [...copyRefs()], database: SOURCE_COPY_DB, input: compatInput,
    foreignId: compatForeignId, ordinaryId: compatPlainId,
  }));
  console.log(`COMPAT-INVOER: ${evidenceDir}/compat-input.json; bestaande database v3 met uitsluitend records/xer-archives; bronkopie apart.`);

  // ── #804, knownbug 1131 stap 1: herstel in twee stappen (`pendingSha256`) en de helper om een vervanging heen. ──
  // Geen route roept de helper nog aan; deze proeven spelen de vervanging na met een echte schrijfactie op het doel.
  await clearRecovery();
  const producer = await openAt(bytes, null); durationEdit(producer);
  const nextVersion = await saveAs(producer, 'volgende-versie.ifc');
  const nextSource = (await openAt(nextVersion, null)).getState().ifcSource!;
  const thirdVersion = new Uint8Array(bytes); thirdVersion[Buffer.from(thirdVersion).indexOf("FILE_NAME('") + 11] ^= 1;
  assert.notEqual(hash(nextVersion), hash(bytes));
  const manifestDoc = (loaded: Awaited<ReturnType<typeof loadRecovery>>, id: string | null) => loaded.docs.find(d => d.id === id)!;
  const withFlush = async <T>(store: Store, run: () => Promise<T>): Promise<T> => {
    const tracker = new RecoveryDeltaTracker();
    const unregister = registerRecoveryFlush(async () => { await tick(store, true, tracker); });
    try { return await run(); } finally { unregister(); }
  };
  async function restoreFrom(loaded: Awaited<ReturnType<typeof loadRecovery>>, onDesktop: boolean) {
    const ipc = onDesktop ? desktop() : null;
    try { return await restore(loaded); } finally { ipc?.dispose(); }
  }

  for (const route of ['desktop', 'handle'] as const) {
    const onDesktop = route === 'desktop';
    const target = join(dir, `vervang-${route}.ifc`), handleName = `vervang-${route}.ifc`;
    const put = (data: Uint8Array) => { if (onDesktop) writeFileSync(target, data); else handleData.set(handleName, data); };
    put(bytes);
    const replacing = await openAt(bytes, onDesktop ? { kind: 'path', path: target } : { kind: 'handle', handle: new Handle(handleName) as unknown as FileSystemFileHandle });
    const edit = durationEdit(replacing);
    const id = replacing.getState().activeDocumentId!;
    let duringReplace!: Awaited<ReturnType<typeof loadRecovery>>, crashAfterWrite!: Awaited<ReturnType<typeof loadRecovery>>;
    const outcome = await withFlush(replacing, () => runProjectFileWrite(() => replaceWithRecoveryPending(id, hash(nextVersion), {
      replace: async () => {
        duringReplace = await loadRecovery();
        put(nextVersion);
        crashAfterWrite = await loadRecovery();
        return true;
      },
      commit: () => { replacing.setState(s => { s.ifcSource = castDraft(nextSource); }); },
    }), noFinalPhase));
    assert.equal(outcome, 'replaced', route);
    // Vastleggen vóór de vervanging: de oude bron plus de komende versie.
    assert.equal(manifestDoc(duringReplace, id).ifcSource?.sha256, hash(bytes), route);
    assert.equal(manifestDoc(duringReplace, id).ifcSource?.pendingSha256, hash(nextVersion), route);
    // Crash ná het schrijven en vóór het bijwerken van het manifest: de nieuwe versie is de bron, het doel komt terug.
    const afterWrite = await restoreFrom(crashAfterWrite, onDesktop);
    assert.equal(afterWrite.getState().ifcSource?.sha256, hash(nextVersion), `${route}: nieuwe versie via pendingSha256`);
    assert.equal(afterWrite.getState().foreignSourceMark?.sourceMissing, undefined, route);
    assert.equal(afterWrite.getState().foreignSourceMark?.sha256, hash(nextVersion), route);
    if (onDesktop) assert.equal(afterWrite.getState().filePath, target);
    else assert.equal(afterWrite.getState().fileHandle?.name, handleName);
    assert.equal(afterWrite.getState().tasks.find(t => t.id === edit.id)!.time.scheduleDuration, edit.duration, `${route}: planning uit de snapshot`);
    // Hetzelfde manifest zonder het veld: precies het gedrag van nu, dus bron ontbreekt.
    const withoutField = { ...crashAfterWrite, docs: crashAfterWrite.docs.map(d => {
      if (!d.ifcSource) return d;
      const { pendingSha256: _dropped, ...rest } = d.ifcSource; void _dropped;
      return { ...d, ifcSource: rest };
    }) };
    const oldBehaviour = await restoreFrom(withoutField, onDesktop);
    assert.equal(oldBehaviour.getState().foreignSourceMark?.sourceMissing, true, `${route}: zonder veld bron ontbreekt`);
    // Crash vóór het schrijven: het doel heeft nog de oude versie, die het herstel via sha256 vindt.
    put(bytes);
    const beforeWrite = await restoreFrom(duringReplace, onDesktop);
    assert.equal(beforeWrite.getState().ifcSource?.sha256, hash(bytes), `${route}: oude versie via sha256`);
    assert.equal(beforeWrite.getState().foreignSourceMark?.sourceMissing, undefined, route);
    // Een derde inhoud blijft bron ontbreekt, zonder doel.
    put(thirdVersion);
    const third = await restoreFrom(crashAfterWrite, onDesktop);
    assert.equal(third.getState().foreignSourceMark?.sourceMissing, true, `${route}: derde inhoud`);
    assert.equal(third.getState().filePath, null); assert.equal(third.getState().fileHandle, null);
    // Na de geslaagde vervanging: de bronverwijzing op de nieuwe versie, het veld gewist.
    const settled = manifestDoc(await loadRecovery(), id).ifcSource;
    assert.equal(settled?.sha256, hash(nextVersion), route);
    assert.equal(settled?.pendingSha256, undefined, `${route}: veld gewist na slagen`);
    assert.equal(pendingIfcSourceSha256(id), undefined);
    await clearRecovery();
  }
  console.log('PROEF 1131-2 GROEN: crash na schrijven herstelt de nieuwe versie (pad en handle), crash ervoor de oude, een derde inhoud bron ontbreekt, zonder veld gedrag van nu.');

  // De helper: mislukken wist het veld; een manifest dat niet te schrijven is, laat niets vervangen.
  const helperPath = join(dir, 'helper-a.ifc'), otherPath = join(dir, 'helper-b.ifc');
  writeFileSync(helperPath, bytes); writeFileSync(otherPath, bytes);
  const two = await openAt(bytes, { kind: 'path', path: otherPath }); durationEdit(two);
  const otherId = two.getState().activeDocumentId!;
  two.getState().newDocument();
  await two.getState().openOpenedFile({ name: 'gewoon.ifc', content: '', bytes: plain, ref: { kind: 'path', path: join(dir, 'helper-gewoon.ifc') } });
  await settledAfterOpen(two);
  durationEdit(two);
  const plainHelperId = two.getState().activeDocumentId!;
  two.getState().newDocument();
  await two.getState().openOpenedFile({ name: 'helper-a.ifc', content: '', bytes, ref: { kind: 'path', path: helperPath } });
  await settledAfterOpen(two);
  durationEdit(two);
  const helperId = two.getState().activeDocumentId!;
  const helper = (replace: () => Promise<boolean>) => withFlush(two, () => runProjectFileWrite(() =>
    replaceWithRecoveryPending(helperId, hash(nextVersion), { replace, commit: () => { two.setState(s => { s.ifcSource = castDraft(nextSource); }); } }),
    noFinalPhase));
  await tick(two);
  const otherBefore = manifestDoc(await loadRecovery(), otherId).ifcSource;
  let seenDuring: Awaited<ReturnType<typeof loadRecovery>> | undefined;
  assert.equal(await helper(async () => { seenDuring = await loadRecovery(); return false; }), 'not-replaced');
  assert.equal(manifestDoc(seenDuring!, helperId).ifcSource?.pendingSha256, hash(nextVersion), 'vastgelegd vóór de vervanging');
  assert.deepEqual(manifestDoc(seenDuring!, otherId).ifcSource, otherBefore, 'het andere document houdt zijn verwijzing');
  assert.equal(manifestDoc(await loadRecovery(), helperId).ifcSource?.pendingSha256, undefined, 'veld gewist na mislukken');
  assert.equal(manifestDoc(await loadRecovery(), helperId).ifcSource?.sha256, hash(bytes), 'bron blijft de oude versie');
  await assert.rejects(helper(async () => { throw new Error('schrijffout'); }), /schrijffout/);
  assert.equal(manifestDoc(await loadRecovery(), helperId).ifcSource?.pendingSha256, undefined, 'veld gewist na een fout');
  assert.equal(pendingIfcSourceSha256(helperId), undefined);
  let replaced = 0;
  failManifest = true;
  try { assert.equal(await helper(async () => { replaced++; return true; }), 'not-recorded'); }
  finally { failManifest = false; }
  assert.equal(replaced, 0, 'manifest niet te schrijven: geen vervanging');
  assert.equal(hash(readFileSync(helperPath)), hash(bytes));
  assert.equal(pendingIfcSourceSha256(helperId), undefined);
  assert.equal(await runProjectFileWrite(() => replaceWithRecoveryPending(helperId, hash(nextVersion), {
    replace: async () => { replaced++; return true; }, commit: () => {} }), noFinalPhase), 'not-recorded', 'geen herstelronde: geen vervanging');
  assert.equal(replaced, 0);
  await assert.rejects(replaceWithRecoveryPending(helperId, hash(nextVersion), { replace: async () => true, commit: () => {} }),
    /runProjectFileWrite/, 'buiten de schrijfvolgorde geweigerd');
  // Twee documenten tegelijk: het veld van het ene raakt het andere niet.
  let both: Awaited<ReturnType<typeof loadRecovery>> | undefined, compatRecords: unknown;
  assert.equal(await helper(async () => {
    writeFileSync(helperPath, nextVersion);
    both = await loadRecovery();
    compatRecords = [...idb.store('records')];
    return true;
  }), 'replaced');
  assert.equal(manifestDoc(both!, helperId).ifcSource?.pendingSha256, hash(nextVersion));
  assert.equal(manifestDoc(both!, otherId).ifcSource?.pendingSha256, undefined);
  assert.deepEqual(manifestDoc(await loadRecovery(), otherId).ifcSource, otherBefore);
  assert.equal(manifestDoc(await loadRecovery(), helperId).ifcSource?.sha256, hash(nextVersion));
  // Het herstel van dit moment: het vervangen document neemt de nieuwe versie, de andere komen gewoon terug.
  const mixedRestore = await restoreFrom(both!, true);
  const restoredDocs = new Map(mixedRestore.getState().getOpenDocumentPayloads().map(d => [d.id, d.payload]));
  assert.equal(restoredDocs.get(helperId)?.ifcSource?.sha256, hash(nextVersion));
  assert.equal(restoredDocs.get(otherId)?.ifcSource?.sha256, hash(bytes));
  assert.equal(restoredDocs.get(otherId)?.foreignSourceMark?.sourceMissing, undefined);
  assert(restoredDocs.get(plainHelperId), 'het gewone document komt terug');
  writeFileSync(join(evidenceDir, 'pending-compat-input.json'), JSON.stringify({
    records: compatRecords, session: [...session], helperId, otherId, plainHelperId, helperPath, otherPath,
    oldSha: hash(bytes), nextSha: hash(nextVersion),
  }));
  await clearRecovery();
  console.log('PROEF 1131-3 GROEN: vastleggen/slagen/wissen, mislukken en fout wissen, manifest niet te schrijven of geen ronde: niets vervangen; twee documenten los.');
  console.log(`PENDING-COMPAT-INVOER: ${evidenceDir}/pending-compat-input.json`);

  const h7 = readFileSync(join(root, 'tests/planning/fixtures/h7-kalender-oude-writer.ifc'), 'utf8');
  const h7Origin = /^#51=(IFCPROPERTYSINGLEVALUE\('LibraryOrigin',.*\));$/m.exec(h7)![1];
  const h7Mixed = new TextEncoder().encode(h7.replace('\nENDSEC;\nEND-ISO-10303-21;',
    "\n#99001=IFCAPPLICATION(#4,'1.0','Externe planner','EXTERN');\nENDSEC;\nEND-ISO-10303-21;"));
  const browserSaveAs = async (store: Store): Promise<string | undefined> => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const { createObjectURL, revokeObjectURL } = URL;
    let blob: Blob | undefined;
    URL.createObjectURL = ((b: Blob) => { blob = b; return 'blob:ops'; }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({ href: '', download: '', click() {} }) } });
    try { await store.getState().saveFileAs(); } finally {
      URL.createObjectURL = createObjectURL; URL.revokeObjectURL = revokeObjectURL;
      if (previous) Object.defineProperty(globalThis, 'document', previous); else Reflect.deleteProperty(globalThis, 'document');
    }
    return blob && await blob.text();
  };
  for (const downloadFirst of [false, true]) {
    const before = await openAt(h7Mixed, null);
    const calendarId = before.getState().calendar.id;
    assert.equal(before.getState().ifcUnreadableJson?.length, 1, 'de LibraryOrigin is onleesbaar en wordt gedragen');
    before.getState().updateCalendar(calendarId, { libraryOrigin: { companyId: 'company-nieuw', libraryItemId: 'cal-nieuw', poolVersion: 2, syncedHash: 'nieuw' } });
    if (downloadFirst) {
      const first = await browserSaveAs(before);
      assert(first && !first.includes(h7Origin) && first.includes('company-nieuw'), 'de download heeft de vervanging');
    }
    const after = await restore(await tick(before));
    assert(after.getState().ifcSource?.foreign, 'de bron is hersteld');
    assert.equal(after.getState().calendar.libraryOrigin?.companyId, 'company-nieuw');
    after.getState().updateCalendar(after.getState().calendar.id, { libraryOrigin: undefined });
    const saved = await browserSaveAs(after);
    const refusals = after.getState().ui.notifications.filter(n => n.severity !== 'info').map(n => [n.messageKey, n.detailLines]);
    assert(saved, `Opslaan als na herstel schrijft${downloadFirst ? ' (na een download vóór de crash)' : ''}: ${JSON.stringify(refusals)}`);
    assert(!saved.includes(h7Origin) && !saved.includes('company-nieuw'), 'geen oude en geen gewiste waarde');
    for (const foreign of [false, true]) {
      const back = await openInStore(new TextEncoder().encode(saved), 'plan.ifc', { ifcForeignContent: foreign });
      assert.equal(back.store.getState().calendar.libraryOrigin, undefined);
      assert.equal(back.store.getState().ifcUnreadableJson ?? null, null, `heropend met de flag ${foreign ? 'aan' : 'uit'}: geen onleesbare waarde`);
    }
    await clearRecovery();
  }
  {
    const before = await openAt(h7Mixed, null);
    const calendarId = before.getState().calendar.id;
    before.getState().updateCalendar(calendarId, { libraryOrigin: { companyId: 'company-nieuw', libraryItemId: 'cal-nieuw', poolVersion: 2, syncedHash: 'nieuw' } });
    before.getState().updateCalendar(calendarId, { libraryOrigin: undefined });
    const after = await restore(await tick(before));
    assert.equal(after.getState().calendar.libraryOrigin, undefined);
    const saved = await browserSaveAs(after);
    assert(saved, `Opslaan als na herstel schrijft: ${JSON.stringify(after.getState().ui.notifications.filter(n => n.severity !== 'info').map(n => [n.messageKey, n.detailLines]))}`);
    assert(!saved.includes(h7Origin) && !saved.includes('company-nieuw'), 'vervangen en gewist vóór de herstelronde: geen oude en geen gewiste waarde, net als zonder crash');
    await clearRecovery();
    const untouched = await openAt(h7Mixed, null);
    untouched.getState().setProject({ description: 'losse bewerking' });
    const kept = await browserSaveAs(await restore(await tick(untouched)));
    assert(kept && kept.split('\n').some(line => line.endsWith(`=${h7Origin};`)), 'zonder vervanging blijft het origineel na herstel byte-gelijk');
    await clearRecovery();
  }
  console.log('PROEF 1451-4 GROEN (ronde 3, vierde pas, punt 3): vervangen en wissen vóór de herstelronde geeft na herstel dezelfde uitkomst als zonder crash; zonder vervanging blijft het origineel.');
  console.log('PROEF 1451-3 GROEN (ronde 3, derde pas, punt 3): de vervangen onleesbare waarde blijft na herstel vervangen; vervangen, (download,) crash, herstel, wissen en Opslaan als schrijft zonder de oude waarde.');
  checkVoltooid();
}

await main();
