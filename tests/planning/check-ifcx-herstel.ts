import './ifcxSaveModule';
import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { loadStore } from './ifcAppRoute';
import { installNodeFileIpc } from './nodeFileIpc';
import { InProcessWorker } from './inProcessSaveWorker';
import { installFakeRecoveryIndexedDb } from './fakeRecoveryIndexedDb';
import { createIfcSaveWorker } from '@/services/ifc/saveWorker/ifcSaveWorker';
import { saveTargetRef, type FileRef } from '@/services/fileAccess';
import { loadRecents, removeRecent } from '@/services/fileAccess/recentFiles';
import { readIfcx } from '@/services/ifc/ifcx';
import { readOwnPartOfIfcx } from '@/services/ifc/ifcx/ifcxReader';
import { linkedElements } from '@/services/ifc/ifcx/linkedElements';
import { documentOf } from './ifcxProof';
import { createFileAutoSaveController } from '@/services/actualAutosave/fileAutoSave';
import { recoverySourceDocument, unchangedIfcxSaveTargets } from '@/state/recoverySourceDocument';
import { readRecoveryDocument } from '@/state/readRecoveryDocument';
import { taskElementLinks, uncheckedModelLinks } from '@/state/taskElementLinks';
import { RecoveryDeltaTracker } from '@/services/recovery/recoveryDelta';
import { runRecoveryTick } from '@/services/recovery/recoverySnapshot';
import { recoverySnapshotInput, writeRecoverySnapshot } from '@/services/recovery/recoverySnapshotInput';
import { clearOwnRecovery, clearRecovery, holdRecoveryForLater, loadRecovery } from '@/services/recovery/recoveryStore';
import { captureRecoveryState, markSaveBeforePlacement } from '@/services/recovery/recoverySaveMarks';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { recoveryManifestName } from '@/services/recovery/recoveryPaths';
import { registerRecoveryFlush } from '@/services/recovery/recoveryFlush';
import { createTickQueue } from '@/services/asyncUtil';
import { checkVoltooid } from './checkKit';
import { settledAfterOpen } from './scanNaOpenen';

async function main(): Promise<void> {
  const { createAppStoreContext } = await loadStore();
  const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
  const dir = mkdtempSync(join(tmpdir(), 'ops-ifcx-herstel-'));
  const recoveryDir = mkdtempSync(join(tmpdir(), 'ops-ifcx-herstelset-'));
  const plan = join(dir, 'planning-met-model.ifcx');
  const model = join(dir, 'model.ifcx');
  const modelBytes = readFileSync(join(root, 'tests/fixtures/ifcx/eigen/model.ifcx'));
  const planBytes = readFileSync(join(root, 'tests/fixtures/ifcx/eigen/planning-met-model.ifcx'));
  writeFileSync(model, modelBytes);
  writeFileSync(plan, planBytes);
  const worker = createIfcSaveWorker({ createWorker: () => new InProcessWorker('auto') });
  const db = installFakeRecoveryIndexedDb({ onRead: (store, method, entries) => {
    if (store === 'recents' && method === 'getAll' && Array.isArray(entries)) {
      for (const entry of entries) if (entry.ref.kind === 'handle') Object.setPrototypeOf(entry.ref.handle, BrowserHandle.prototype);
    }
    if (store === 'records' && Array.isArray(entries)) for (const entry of entries) {
      for (const row of entry.documents ?? []) {
        if (row.ifcx?.targetHandle) Object.setPrototypeOf(row.ifcx.targetHandle, BrowserHandle.prototype);
        if (row.ifcx?.modelHandle) Object.setPrototypeOf(row.ifcx.modelHandle, BrowserHandle.prototype);
        for (const mark of row.savedAfter ?? []) if (mark.handle) Object.setPrototypeOf(mark.handle, BrowserHandle.prototype);
      }
    }
  } });
  function app() {
    return createAppStoreContext({ ifcSaveCompute: worker.compute, ifcxClassify: worker.classifyIfcx }).store;
  }
  type Store = ReturnType<typeof app>;
  const open = async (s: Store, path: string, ref: FileRef | null = { kind: 'path', path }) => {
    await s.getState().openOpenedFile({ ref, name: basename(path), content: path.endsWith('.ifc') ? readFileSync(path, 'utf8') : '',
      bytes: new Uint8Array(readFileSync(path)) });
    await settledAfterOpen(s);
  };
  const save = (s: Store) => s.getState().saveFileForDocument(s.getState().activeDocumentId);
  const auto = (s: Store) => createFileAutoSaveController({ getState: s.getState, enabled: () => true,
    compute: worker.compute, classifyIfcx: worker.classifyIfcx }).flush();
  function tick(s: Store, tracker = new RecoveryDeltaTracker(), serialize?: Parameters<typeof runRecoveryTick>[3]) {
    const state = s.getState();
    const docs = state.getOpenDocumentPayloads().map(({ id, payload }) => recoverySourceDocument(id, payload));
    return runRecoveryTick(tracker, state.activeDocumentId, docs, serialize, () =>
      unchangedIfcxSaveTargets(docs, state, s.getState()));
  }
  async function restore(beforeConfirm?: () => void) {
    const loaded = await loadRecovery();
    const s = app();
    const modelChecks: (() => Promise<void>)[] = [];
    const inputs = await Promise.all(loaded.docs.map(d => readRecoveryDocument(d, loaded.archives, undefined, modelChecks)));
    beforeConfirm?.();
    for (const check of modelChecks) await check();
    assert.deepEqual(s.getState().restoreDocuments(inputs, loaded.activeDocumentId).skippedIds, []);
    assert.equal(s.getState().activeDocumentId, loaded.activeDocumentId);
    return s;
  }
  async function saveDuringRecovery(s: Store, task: string, name: string) {
    const tracker = new RecoveryDeltaTracker();
    let release!: () => void, started!: () => void;
    const busy = new Promise<void>(r => { started = r; });
    const waiting = new Promise<void>(r => { release = r; });
    const committed: boolean[] = [];
    const queue = createTickQueue(async () => {
      committed.push(await tick(s, tracker, async source => {
        if (source.ifcxReferences) { started(); await waiting; }
        return writeRecoverySnapshot(recoverySnapshotInput(source));
      }));
    }, () => true);
    const unregister = registerRecoveryFlush(queue);
    const running = queue();
    try {
      await busy;
      s.getState().updateTask(task, { name });
      const unsubscribe = s.subscribe(state => { if (!state.isDirty) release(); });
      try { assert.equal(await save(s), true); } finally { unsubscribe(); }
    } finally {
      release();
      unregister();
      await running;
    }
    return committed;
  }
  const manifestPath = join(recoveryDir, recoveryManifestName);
  const manifest = () => JSON.parse(readFileSync(manifestPath, 'utf8'));
  const ipc = installNodeFileIpc({ appDataDir: recoveryDir });
  try {
    const architect = join(dir, 'architect.ifcx');
    writeFileSync(architect, modelBytes);
    const fresh = app();
    await open(fresh, architect);
    const id = fresh.getState().addTask({ name: 'Muur stellen' });
    await tick(fresh);
    assert.equal(manifest().version, 6);
    assert.deepEqual(readFileSync(architect), modelBytes);
    const after = await restore();
    assert.equal(after.getState().tasks.find(t => t.id === id)?.name, 'Muur stellen');
    assert.deepEqual(after.getState().ifcxReferences, fresh.getState().ifcxReferences);
    assert.deepEqual(saveTargetRef(after.getState()), { kind: 'path', path: architect });
    assert.equal(uncheckedModelLinks(after.getState()), false);
    const bridge = (window as unknown as { __TAURI_INTERNALS__: { invoke: (name: string, args: unknown, ...rest: unknown[]) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    let dialog = 0;
    bridge.invoke = async (cmd, args, ...rest) => {
      if (cmd === 'plugin:dialog|save') dialog++;
      return invoke(cmd, args, ...rest);
    };
    try { assert.equal(await save(after), true); } finally { bridge.invoke = invoke; }
    assert.equal(dialog, 0, 'de eerste opslag na herstel schrijft in het geopende bestand, zonder kiezer');
    const writtenText = readFileSync(architect, 'utf8');
    assert.equal(readOwnPartOfIfcx(writtenText).planning.tasks.find(t => t.id === id)?.name, 'Muur stellen');
    const original = documentOf(modelBytes.toString('utf8'));
    const written = documentOf(writtenText);
    assert.deepEqual(written.header.id, original.header.id);
    assert(original.imports.every(entry => written.imports.some(other => isDeepStrictEqual(other, entry))));
    assert(Object.keys(original.schemas).every(name => isDeepStrictEqual(written.schemas[name], original.schemas[name])));
    for (const entry of original.data) {
      assert(written.data.some(other => other.path === entry.path && isDeepStrictEqual(other.attributes, entry.attributes)), `${entry.path} blijft ongewijzigd`);
    }
    assert.deepEqual(readFileSync(model), modelBytes);
    console.log('OK crash vóór de eerste opslag: hersteld met het geopende bestand als doel, de eerste opslag schrijft erin en houdt het model');

    const s = app();
    await open(s, plan);
    const task = s.getState().tasks[0].id;
    const initial = readIfcx(planBytes);
    const edit = (name: string) => s.getState().updateTask(task, { name });
    edit('Op schijf');
    assert.equal(await save(s), true);
    const savedBeforeCrash = readFileSync(plan);
    edit('Na handmatig opslaan');
    await tick(s);
    for (const blocked of [false, true]) {
      const r = await restore(() => {
        ipc.faults.onCall = (cmd, path) => { if (blocked && cmd === 'plugin:fs|read_file' && path === model) throw new Error('Geen leesrecht'); };
      });
      assert.equal(r.getState().tasks.find(t => t.id === task)?.name, 'Na handmatig opslaan');
      assert.deepEqual(r.getState().ifcxReferences, s.getState().ifcxReferences);
      assert.deepEqual(saveTargetRef(r.getState()), { kind: 'path', path: plan });
      assert.equal(uncheckedModelLinks(r.getState()), blocked);
      assert.deepEqual(taskElementLinks(r.getState(), task)?.map(link => link.found), [!blocked, false]);
      assert.equal(r.getState().ui.notifications.some(n => n.messageKey === 'ifcx.model.unchecked'), blocked);
      assert.equal(await save(r), true);
      const written = readIfcx(readFileSync(plan));
      assert.equal(written.tasks.find(t => t.id === task)?.name, 'Na handmatig opslaan');
      assert.deepEqual(written.modelSource, initial.modelSource);
      assert.deepEqual(linkedElements(written), initial.elementLinks);
      assert.deepEqual(readFileSync(model), modelBytes);
      console.log('OK herstel met twee exacte doelpaden, Ctrl+S en bytegelijk model, leesrecht', !blocked);
      writeFileSync(plan, savedBeforeCrash);
    }
    ipc.faults.onCall = null;
    assert.deepEqual(await saveDuringRecovery(s, task, 'Laatste handmatige opslag'), [false, true]);
    const last = await restore();
    assert.equal(last.getState().tasks.find(t => t.id === task)?.name, 'Laatste handmatige opslag');
    assert.deepEqual(last.getState().ifcxReferences, s.getState().ifcxReferences);
    assert.deepEqual(linkedElements(readIfcx(readFileSync(plan))), initial.elementLinks);
    console.log('OK handmatig opslaan tijdens herstelserialisatie, alleen de laatste opslag komt terug');

    s.getState().setAutoSaveToFile(true);
    edit('Automatisch bijgewerkt');
    await auto(s);
    const automatic = readIfcx(readFileSync(plan));
    assert.equal(automatic.tasks.find(t => t.id === task)?.name, 'Automatisch bijgewerkt');
    assert.deepEqual(linkedElements(automatic), initial.elementLinks);
    assert.deepEqual(automatic.modelSource, initial.modelSource);
    edit('Automatische tussenstand');
    let resumeAuto!: () => void, autoStarted!: () => void;
    const holdingAuto = new Promise<void>(r => { resumeAuto = r; });
    const computingAuto = new Promise<void>(r => { autoStarted = r; });
    const simultaneous = createFileAutoSaveController({ getState: s.getState, enabled: () => true, classifyIfcx: worker.classifyIfcx,
      compute: async job => {
        autoStarted();
        await holdingAuto;
        const output = await worker.compute(job);
        assert(!output.prepared);
        const temporary = readIfcx(output.bytes ?? new TextEncoder().encode(output.content));
        assert.deepEqual(temporary.modelSource, initial.modelSource);
        assert.deepEqual(linkedElements(temporary), initial.elementLinks);
        return output;
      },
    }).flush();
    await computingAuto;
    edit('Nieuwere handmatige opslag');
    const nextSave = save(s);
    resumeAuto();
    await simultaneous;
    assert.equal(await nextSave, true);
    const newest = readIfcx(readFileSync(plan));
    assert.equal(newest.tasks.find(t => t.id === task)?.name, 'Nieuwere handmatige opslag');
    assert.deepEqual(linkedElements(newest), initial.elementLinks);
    assert.deepEqual(newest.modelSource, initial.modelSource);
    edit('Verkeerd doel');
    for (const path of [model, join(dir, 'geen-ifcx.ifc')]) {
      s.setState(st => { st.filePath = path; st.knownTargetFingerprint = null; });
      const before = ipc.calls.length;
      await auto(s);
      assert.equal(ipc.calls.slice(before).some(c => c.wrote), false);
      assert.equal(s.getState().isDirty, true);
      assert.deepEqual(readFileSync(model), modelBytes);
    }
    console.log('OK Automatisch opslaan neemt de verwijzingen mee en weigert het model en een STEP-doel');

    await clearRecovery();
    const ordinary = app();
    const ordinaryTask = ordinary.getState().addTask({ name: 'Gewone planning' });
    assert.equal(await tick(ordinary), true);
    assert.equal(manifest().version, 5);
    assert.equal((await restore()).getState().tasks.find(t => t.id === ordinaryTask)?.name, 'Gewone planning');
    console.log('OK gewone herstelsets zonder IFCX-verwijzingen blijven versie 5');

    await clearRecovery();
    const ifc = join(dir, 'gewoon.ifc');
    const ifcBytes = readFileSync(join(root, 'examples/01-grachtenpand-amsterdam.ifc'));
    const named = (path: string, text: string) => path.endsWith('.ifcx')
      ? readIfcx(readFileSync(path)).tasks.some(t => t.name === text) : readFileSync(path, 'utf8').includes(text);
    const taskName = (st: Store, id: string) => st.getState().tasks.find(t => t.id === id)?.name;
    const restart = async () => {
      const loaded = await loadRecovery();
      const inputs = await Promise.all(loaded.docs.map(d => readRecoveryDocument(d, loaded.archives)));
      const r = app();
      if (inputs.length > 0) r.getState().restoreDocuments(inputs, loaded.activeDocumentId);
      return { r, loaded };
    };
    let stopped = false;
    const stopAfterPlacement = (target: string) => {
      stopped = false;
      const before = readFileSync(target);
      ipc.faults.onCall = () => {
        const now = existsSync(target) ? readFileSync(target) : null;
        if (!stopped && (!now || now.equals(before))) return;
        stopped = true;
        throw new Error('Het proces is gestopt.');
      };
    };
    type Intercept = (cmd: string, args: Record<string, unknown>) => Promise<{ answer: unknown } | void> | { answer: unknown } | void;
    const intercept = (hook: Intercept | null) => {
      bridge.invoke = hook ? async (cmd, args, ...rest) => {
        const out = await hook(cmd, args as Record<string, unknown>);
        return out ? out.answer : invoke(cmd, args, ...rest);
      } : invoke;
    };
    const saveAs = (st: Store, path: string) => {
      intercept(cmd => cmd === 'plugin:dialog|save' ? { answer: path } : undefined);
      return st.getState().saveFileAs().finally(() => intercept(null));
    };

    type Case = { file: string; bytes: Buffer; write: (st: Store) => Promise<unknown>; label: string };
    const autoSave = (st: Store) => { st.getState().setAutoSaveToFile(true); return auto(st); };
    const cases: Case[] = [
      { file: plan, bytes: planBytes, write: save, label: 'IFCX, Ctrl+S' },
      { file: ifc, bytes: ifcBytes, write: save, label: 'IFC, Ctrl+S' },
      { file: ifc, bytes: ifcBytes, write: autoSave, label: 'IFC, Automatisch opslaan' },
      { file: plan, bytes: planBytes, write: autoSave, label: 'IFCX, Automatisch opslaan' },
      { file: ifc, bytes: ifcBytes, write: st => saveAs(st, ifc), label: 'IFC, Opslaan als over het eigen pad' },
    ];
    for (const c of cases) {
      writeFileSync(c.file, c.bytes);
      const st = app();
      await open(st, c.file);
      const id = st.getState().activeDocumentId;
      const task = st.getState().tasks[0].id;
      const tracker = new RecoveryDeltaTracker();
      st.getState().updateTask(task, { name: 'Stand van de herstelset' });
      assert.equal(await tick(st, tracker), true);
      st.getState().updateTask(task, { name: 'Laatste opslag' });
      stopAfterPlacement(c.file);
      await c.write(st);
      ipc.faults.onCall = null;
      assert(!readFileSync(c.file).equals(c.bytes), `${c.label}: de opslag plaatste het bestand`);
      assert(named(c.file, 'Laatste opslag'), `${c.label}: het bestand heeft de laatste stand`);
      assert.deepEqual((manifest().documents as { id: string; savedAfter?: { path: string }[] }[])
        .find(d => d.id === id)?.savedAfter?.map(m => m.path), [c.file], `${c.label}: het manifest noemde de opslag vóór het plaatsen`);
      const { r, loaded } = await restart();
      assert.deepEqual(loaded.docs.map(d => d.id), [], `${c.label}: herstel biedt de oudere stand niet aan`);
      assert.deepEqual(loaded.superseded?.map(x => [x.doc.id, x.path]), [[id, c.file]]);
      assert.equal(taskName(r, task), undefined);
      const next = app();
      next.getState().addTask({ name: 'Volgende sessie' });
      await tick(next);
      assert.equal((manifest().documents as { id: string }[]).some(d => d.id === id), false, `${c.label}: de oude stand verdwijnt bij de volgende ronde`);
      await clearRecovery();
      console.log(`OK ${c.label}: onderbroken na het plaatsen, herstel biedt de oudere stand niet aan`);
    }

    writeFileSync(ifc, ifcBytes);
    const first = app();
    await open(first, ifc);
    const firstId = first.getState().activeDocumentId;
    first.getState().updateTask(first.getState().tasks[0].id, { name: 'Eerste herstelpunt' });
    let reached!: () => void, resume!: () => void;
    const paused = new Promise<void>(r => { reached = r; });
    const resumed = new Promise<void>(r => { resume = r; });
    intercept(async (cmd, args) => {
      if (cmd === 'plugin:fs|rename' && args.newPath === manifestPath) { reached(); await resumed; }
    });
    const firstRound = tick(first);
    await paused;
    const placedDuringRound = new Uint8Array([...ifcBytes, 10]);
    await precomputeSha256(placedDuringRound);
    const marking = markSaveBeforePlacement(firstId, captureRecoveryState(), { kind: 'path', path: ifc }, placedDuringRound);
    await new Promise(r => setImmediate(r));
    resume();
    assert.equal(await firstRound, true);
    await marking;
    intercept(null);
    writeFileSync(ifc, placedDuringRound);
    const duringFirst = await loadRecovery();
    assert.deepEqual(duringFirst.docs.map(d => d.id), [], 'een opslag tijdens de eerste herstelronde van het document staat in het manifest');
    assert.deepEqual(duringFirst.superseded?.map(x => x.doc.id), [firstId]);
    await clearRecovery();
    console.log('OK een opslag tijdens de ronde die de eerste stand van het document vastlegt, houdt haar merkteken');

    writeFileSync(ifc, ifcBytes);
    const failing = app();
    await open(failing, ifc);
    const failingId = failing.getState().activeDocumentId;
    const failingTask = failing.getState().tasks[0].id;
    const failingTracker = new RecoveryDeltaTracker();
    failing.getState().updateTask(failingTask, { name: 'Stand A' });
    assert.equal(await tick(failing, failingTracker), true);
    failing.getState().updateTask(failingTask, { name: 'Opslag B' });
    assert.equal(await save(failing), true);
    failing.getState().updateTask(failingTask, { name: 'Ronde die mislukt' });
    intercept((cmd, args) => {
      if (cmd === 'plugin:fs|rename' && args.newPath === manifestPath) throw new Error('Schijf vol');
    });
    await assert.rejects(tick(failing, failingTracker));
    intercept(null);
    const savedC = new Uint8Array([...readFileSync(ifc), 10]);
    await markSaveBeforePlacement(failingId, captureRecoveryState(), { kind: 'path', path: ifc }, savedC);
    const afterFailure = await loadRecovery();
    assert.deepEqual(afterFailure.docs.map(d => d.id), [], 'een mislukte herstelronde laat het merkteken van de vorige opslag staan');
    assert.deepEqual(afterFailure.superseded?.map(x => x.doc.id), [failingId]);
    await clearRecovery();
    console.log('OK een mislukte manifestschrijf houdt de merktekens van eerdere opslagen');

    writeFileSync(ifc, ifcBytes);
    const closing = app();
    await open(closing, ifc);
    const closingTask = closing.getState().tasks[0].id;
    const closingTracker = new RecoveryDeltaTracker();
    closing.getState().updateTask(closingTask, { name: 'Voor het sluiten' });
    assert.equal(await tick(closing, closingTracker), true);
    closing.getState().updateTask(closingTask, { name: 'Opgeslagen en gesloten' });
    assert.equal(await save(closing), true);
    assert.equal(closing.getState().closeDocument(closing.getState().activeDocumentId), true);
    assert.equal(await tick(closing, closingTracker), true);
    assert.deepEqual([await tick(closing, closingTracker), await tick(closing, closingTracker)], [false, false],
      'na het sluiten van een opgeslagen document schrijft een ronde zonder verschil het manifest niet opnieuw');
    await clearRecovery();
    console.log('OK het merkteken van een gesloten document vraagt geen nieuwe manifestschrijf');

    writeFileSync(ifc, ifcBytes);
    writeFileSync(plan, planBytes);
    const two = app();
    await open(two, ifc);
    const savedId = two.getState().activeDocumentId;
    const savedTask = two.getState().tasks[0].id;
    two.getState().updateTask(savedTask, { name: 'Herstelpunt van het bewaarde bestand' });
    await open(two, plan);
    const heldId = two.getState().activeDocumentId;
    two.getState().updateTask(two.getState().tasks[0].id, { name: 'Uitgestelde planning' });
    assert.equal(await tick(two), true);
    two.getState().switchDocument(savedId);
    two.getState().updateTask(savedTask, { name: 'Opgeslagen vóór de uitval' });
    assert.equal(await save(two), true);
    const escaped = await loadRecovery();
    assert.deepEqual(escaped.docs.map(d => d.id), [heldId]);
    assert.deepEqual(escaped.superseded?.map(x => x.doc.id), [savedId]);
    await holdRecoveryForLater();
    const reopened = app();
    await open(reopened, ifc);
    reopened.getState().updateTask(reopened.getState().tasks[0].id, { name: 'Later opnieuw opgeslagen' });
    assert.equal(await save(reopened), true);
    await clearOwnRecovery();
    const later = await loadRecovery();
    assert.deepEqual(later.docs.map(d => d.id), [heldId], 'Escape houdt de andere planning vast; de vervangen stand komt niet terug');
    assert.equal(later.superseded, undefined);
    await clearRecovery();
    console.log('OK een vervangen stand verdwijnt ook als de planner het herstel uitstelt');

    writeFileSync(ifc, ifcBytes);
    const s2 = app();
    await open(s2, ifc);
    const task2 = s2.getState().tasks[0].id;
    const tracker2 = new RecoveryDeltaTracker();
    s2.getState().updateTask(task2, { name: 'Stand van de herstelset' });
    await tick(s2, tracker2);
    s2.getState().updateTask(task2, { name: 'Niet geplaatst' });
    ipc.faults.onCall = (_command, path) => {
      if (path?.startsWith(dir) && manifest().documents[0].savedAfter) throw new Error('Het proces is gestopt.');
    };
    await save(s2);
    ipc.faults.onCall = null;
    assert.equal(named(ifc, 'Niet geplaatst'), false);
    const unplaced = await restart();
    assert.equal(taskName(unplaced.r, task2), 'Stand van de herstelset', 'zonder plaatsing is de herstelset nieuwer dan het bestand');
    assert.equal(unplaced.r.getState().isDirty, true);
    assert.equal(saveTargetRef(unplaced.r.getState())?.kind, 'path');
    console.log('OK onderbroken vóór het plaatsen: herstel biedt de herstelset aan, met het eigen doel');

    assert.equal(await save(s2), true);
    assert(manifest().documents[0].savedAfter);
    s2.getState().undo();
    assert.equal(taskName(s2, task2), 'Stand van de herstelset');
    assert.equal(await tick(s2, tracker2), true, 'een ronde na de opslag schrijft het manifest, ook zonder ander verschil');
    assert.equal(manifest().documents[0].savedAfter, undefined);
    const undone = await restart();
    assert.equal(taskName(undone.r, task2), 'Stand van de herstelset', 'ongedaan maken na de opslag blijft herstelbaar');
    console.log('OK een ronde na de opslag haalt het merkteken weg, ook na ongedaan maken');

    s2.getState().updateTask(task2, { name: 'Na de opslag verder' });
    const calls = ipc.calls.length;
    assert.equal(await save(s2), true);
    const during = ipc.calls.slice(calls).map(c => c.command);
    s2.getState().updateTask(task2, { name: 'Weer gewijzigd' });
    await tick(s2, tracker2);
    const plain = app();
    writeFileSync(join(dir, 'los.ifc'), ifcBytes);
    await open(plain, join(dir, 'los.ifc'));
    plain.getState().updateTask(plain.getState().tasks[0].id, { name: 'Zonder herstelset' });
    const plainCalls = ipc.calls.length;
    assert.equal(await save(plain), true);
    const without = ipc.calls.slice(plainCalls).map(c => c.command);
    assert.equal(during.length - without.length, 4, `vier aanroepen extra: ${during.join(', ')} tegen ${without.join(', ')}`);
    console.log('OK een opslag met een herstelset doet vier bestandsaanroepen extra, zonder herstelset geen');
    await clearRecovery();
  } finally { ipc.dispose(); }

  class BrowserHandle {
    readonly kind = 'file';
    constructor(readonly name: string, readonly path: string) {}
    async getFile() { return new File([new Uint8Array(readFileSync(this.path))], this.name); }
    async isSameEntry(other: BrowserHandle) { return this.path === other.path; }
    async queryPermission() { return 'granted'; }
    async createWritable() {
      let bytes: Uint8Array;
      return { write: async (data: Uint8Array | Blob) => { bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data; },
        close: async () => writeFileSync(this.path, bytes) };
    }
  }
  const webManifest = () => [...db.store('records').values()]
    .find(value => (value as { kind: string }).kind === 'manifest') as { version: number };
  const large = app();
  const largePath = join(dir, 'gevel.ifcx');
  const source = modelBytes.toString('utf8').replace('Muur A', 'Gevel 🧱'.repeat(12_000));
  writeFileSync(largePath, source);
  await open(large, largePath, null);
  const wall = large.getState().addTask({ name: 'Gevel plaatsen' });
  assert.equal(await tick(large), true);
  assert(webManifest().version > 6, 'oudere lezers moeten een herstelset met aparte modeltekst weigeren');
  const restored = (await restore()).getState();
  assert.equal(restored.ifcxSource?.text, source);
  assert.equal(restored.tasks.find(t => t.id === wall)?.name, 'Gevel plaatsen');
  await clearRecovery();

  const browser = app();
  await open(browser, plan, null);
  browser.getState().updateTask(browser.getState().tasks[0].id, { name: 'Browserbewerking' });
  await tick(browser);
  assert.equal(webManifest().version, 6);
  const web = await restore();
  assert.deepEqual(web.getState().ifcxReferences, browser.getState().ifcxReferences);
  assert.equal(saveTargetRef(web.getState()), null);
  assert.equal(uncheckedModelLinks(web.getState()), true);
  console.log('OK webmanifest met exacte doelpaden, zonder modeltoegang of schrijfdoel');

  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const downloads: { name: string; bytes: Promise<ArrayBuffer> }[] = [];
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    documentElement: {},
    createElement: () => ({
      href: '', download: '',
      click() {
        const blob = resolveObjectURL(this.href);
        assert(blob);
        downloads.push({ name: this.download, bytes: blob.arrayBuffer() });
      },
    }),
  } });
  try {
    assert.equal(await save(browser), true);
    const task = browser.getState().tasks[0].id;
    browser.getState().updateTask(task, { name: 'Gevel A' });
    const committed = await saveDuringRecovery(browser, task, 'Gevel B');
    assert.deepEqual(downloads.map(d => d.name), ['model - planning.ifcx', 'model - planning.ifcx']);
    const downloaded = readIfcx(new Uint8Array(await downloads[1].bytes));
    const fixture = readIfcx(planBytes);
    assert.equal(downloaded.tasks.find(t => t.id === task)?.name, 'Gevel B');
    assert.deepEqual(downloaded.modelSource, fixture.modelSource);
    assert.deepEqual(linkedElements(downloaded), fixture.elementLinks);
    assert.equal(saveTargetRef(browser.getState()), null);
    assert.equal(browser.getState().knownTargetFingerprint, null);
    const recovered = (await restore()).getState();
    assert.equal(recovered.tasks.find(t => t.id === task)?.name, 'Gevel B');
    assert.deepEqual(recovered.ifcxReferences?.modelSource, fixture.modelSource);
    assert.deepEqual(recovered.ifcxReferences?.elementLinks, fixture.elementLinks);
    assert.equal(saveTargetRef(recovered), null);
    assert.deepEqual(committed, [false, true]);
    console.log('OK tweede browserdownload tijdens herstel: laatste taaknaam, modelverwijzing en beide doelpaden uit IndexedDB');
  } finally {
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else Reflect.deleteProperty(globalThis, 'document');
  }

  const browserFiles = app();
  const modelHandle = new BrowserHandle(basename(model), model) as unknown as FileSystemFileHandle;
  const planHandle = new BrowserHandle(basename(plan), plan) as unknown as FileSystemFileHandle;
  await open(browserFiles, model, { kind: 'handle', handle: modelHandle });
  await open(browserFiles, plan, { kind: 'handle', handle: planHandle });
  assert.equal(browserFiles.getState().fileHandle, planHandle);
  assert((await loadRecents()).some(e => e.ref.kind === 'handle' && e.name === basename(plan)), 'de browser bewaart het planningsdoel in Recent');
  await tick(browserFiles);
  const webWithTarget = await restore();
  assert.equal(await webWithTarget.getState().fileHandle?.isSameEntry(planHandle), true);
  assert.equal(uncheckedModelLinks(webWithTarget.getState()), false);
  for (const entry of await loadRecents()) if (entry.ref.kind === 'handle') await removeRecent(entry.id);
  const evicted = await restore();
  assert.equal(await evicted.getState().fileHandle?.isSameEntry(planHandle), true);
  assert.equal(uncheckedModelLinks(evicted.getState()), false);
  assert.deepEqual(evicted.getState().ifcxReferences, browserFiles.getState().ifcxReferences);
  evicted.getState().updateTask(evicted.getState().tasks[0].id, { name: 'Herstelde browserplanning' });
  assert.equal(await save(evicted), true);
  assert.equal(readIfcx(readFileSync(plan)).tasks[0].name, 'Herstelde browserplanning');
  assert.deepEqual(linkedElements(readIfcx(readFileSync(plan))), readIfcx(planBytes).elementLinks);
  assert.deepEqual(readFileSync(model), modelBytes);
  const records = [...db.store('records').values()];
  assert(!JSON.stringify(records).includes('"kind":"handle"'));
  const restoredId = evicted.getState().activeDocumentId;
  const afterSave = await loadRecovery();
  assert.equal(afterSave.docs.some(d => d.id === restoredId), false);
  assert.deepEqual(afterSave.superseded?.map(s => s.path), [basename(plan)]);
  writeFileSync(plan, planBytes);
  assert((await loadRecovery()).docs.some(d => d.id === restoredId));
  console.log('OK herstel zonder Recent, model gecontroleerd en Ctrl+S op de eigen planning. Alleen de bewezen nieuwere opslag gaat voor.');
  checkVoltooid();
}

await main();
