import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadStore } from './ifcAppRoute';
import { installNodeFileIpc } from './nodeFileIpc';
import { InProcessWorker } from './inProcessSaveWorker';
import { installFakeRecoveryIndexedDb } from './fakeRecoveryIndexedDb';
import { createIfcSaveWorker } from '@/services/ifc/saveWorker/ifcSaveWorker';
import { saveTargetRef } from '@/services/fileAccess';
import { readIfcx } from '@/services/ifc/ifcx';
import { createFileAutoSaveController } from '@/services/actualAutosave/fileAutoSave';
import { recoverySourceDocument, unchangedIfcxSaveTargets } from '@/state/recoverySourceDocument';
import { readRecoveryDocument } from '@/state/readRecoveryDocument';
import { RecoveryDeltaTracker } from '@/services/recovery/recoveryDelta';
import { runRecoveryTick } from '@/services/recovery/recoverySnapshot';
import { clearRecovery, loadRecovery, retainRestoredRecovery } from '@/services/recovery/recoveryStore';
import { recoveryManifestName } from '@/services/recovery/recoveryPaths';
import { checkVoltooid } from './checkKit';
import { settledAfterOpen } from './scanNaOpenen';

async function main(): Promise<void> {
  const { createAppStoreContext } = await loadStore();
  const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
  const dir = mkdtempSync(join(tmpdir(), 'ops-herstel-na-opslag-'));
  const recoveryDir = mkdtempSync(join(tmpdir(), 'ops-herstel-na-opslag-set-'));
  const plan = join(dir, 'planning-met-model.ifcx');
  const ifc = join(dir, 'gewoon.ifc');
  writeFileSync(join(dir, 'model.ifcx'), readFileSync(join(root, 'docs/superpowers/evidence/2026-11-27-ifcx-verwijzing-los-modelbestand/model.ifcx')));
  const planBytes = readFileSync(join(root, 'tests/fixtures/ifcx/eigen/planning-met-model.ifcx'));
  const ifcBytes = readFileSync(join(root, 'examples/01-grachtenpand-amsterdam.ifc'));
  const worker = createIfcSaveWorker({ createWorker: () => new InProcessWorker('auto') });
  installFakeRecoveryIndexedDb();
  const app = (ifcForeignContent = false) => {
    const { store } = createAppStoreContext({ ifcSaveCompute: worker.compute, ifcxClassify: worker.classifyIfcx });
    store.getState().setUI({ featureFlags: { ...store.getState().ui.featureFlags, ifcForeignContent } });
    return store;
  };
  type Store = ReturnType<typeof app>;
  const open = async (s: Store, path: string) => {
    await s.getState().openOpenedFile({ ref: { kind: 'path', path }, name: basename(path),
      content: path.endsWith('.ifc') ? readFileSync(path, 'utf8') : '', bytes: new Uint8Array(readFileSync(path)) });
    await settledAfterOpen(s);
  };
  const save = (s: Store) => s.getState().saveFileForDocument(s.getState().activeDocumentId);
  const auto = (s: Store) => createFileAutoSaveController({ getState: s.getState, enabled: () => true,
    compute: worker.compute, classifyIfcx: worker.classifyIfcx }).flush();
  const tick = (s: Store, tracker: RecoveryDeltaTracker) => {
    const state = s.getState();
    const docs = state.getOpenDocumentPayloads().map(({ id, payload }) => recoverySourceDocument(id, payload, false));
    return runRecoveryTick(tracker, state.activeDocumentId, docs, undefined, () => unchangedIfcxSaveTargets(docs, state, s.getState()));
  };
  const manifest = () => JSON.parse(readFileSync(join(recoveryDir, recoveryManifestName), 'utf8')) as
    { documents: { id: string; savedAfter?: { path: string }[] }[] };
  const name = (s: Store, id: string) => s.getState().tasks.find(t => t.id === id)?.name;
  const restart = async () => {
    const loaded = await loadRecovery();
    const inputs = await Promise.all(loaded.docs.map(d => readRecoveryDocument(d, loaded.archives, false)));
    const s = app();
    if (inputs.length > 0) s.getState().restoreDocuments(inputs, loaded.activeDocumentId);
    return { s, loaded };
  };
  const ipc = installNodeFileIpc({ appDataDir: recoveryDir });
  let stopped: boolean;
  const stopAfterPlacement = (target: string) => {
    stopped = false;
    const before = readFileSync(target);
    ipc.faults.onCall = () => {
      if (!stopped && readFileSync(target).equals(before)) return;
      stopped = true;
      throw new Error('Het proces is gestopt.');
    };
  };
  const startAgain = () => { ipc.faults.onCall = null; };

  type Case = { file: string; bytes: Buffer; flag: boolean; write: (s: Store) => Promise<unknown>; label: string };
  const named = (path: string, text: string) => path.endsWith('.ifcx')
    ? readIfcx(readFileSync(path)).tasks.some(t => t.name === text) : readFileSync(path, 'utf8').includes(text);
  const cases: Case[] = [
    { file: plan, bytes: planBytes, flag: false, write: save, label: 'IFCX, Ctrl+S' },
    { file: ifc, bytes: ifcBytes, flag: false, write: save, label: 'IFC, Ctrl+S' },
    { file: ifc, bytes: ifcBytes, flag: true, write: save, label: 'IFC met de flag, Ctrl+S' },
    { file: ifc, bytes: ifcBytes, flag: false, write: s => { s.getState().setAutoSaveToFile(true); return auto(s); }, label: 'IFC, Automatisch opslaan' },
    { file: plan, bytes: planBytes, flag: false, write: s => { s.getState().setAutoSaveToFile(true); return auto(s); }, label: 'IFCX, Automatisch opslaan' },
  ];
  try {
    for (const c of cases) {
      writeFileSync(c.file, c.bytes);
      const s = app(c.flag);
      await open(s, c.file);
      const id = s.getState().activeDocumentId;
      const task = s.getState().tasks[0].id;
      const tracker = new RecoveryDeltaTracker();
      s.getState().updateTask(task, { name: 'Stand van de herstelset' });
      assert.equal(await tick(s, tracker), true);
      s.getState().updateTask(task, { name: 'Laatste opslag' });
      stopAfterPlacement(c.file);
      await c.write(s);
      assert(!readFileSync(c.file).equals(c.bytes), `${c.label}: de opslag plaatste het bestand`);
      startAgain();
      assert(named(c.file, 'Laatste opslag'), `${c.label}: het bestand heeft de laatste stand`);
      assert.deepEqual(manifest().documents.find(d => d.id === id)?.savedAfter?.map(m => m.path), [c.file],
        `${c.label}: het manifest noemde de opslag vóór het plaatsen`);
      const { s: r, loaded } = await restart();
      assert.deepEqual(loaded.docs.map(d => d.id), [], `${c.label}: herstel biedt de oudere stand niet aan`);
      assert.deepEqual(loaded.superseded?.map(x => [x.doc.id, x.path]), [[id, c.file]]);
      assert.equal(name(r, task), undefined);
      await retainRestoredRecovery(loaded.superseded!.map(x => x.doc));
      const next = app();
      next.getState().addTask({ name: 'Volgende sessie' });
      await tick(next, new RecoveryDeltaTracker());
      assert.equal(manifest().documents.some(d => d.id === id), false, `${c.label}: de oude stand verdwijnt bij de volgende ronde`);
      await clearRecovery();
      console.log(`OK ${c.label}: onderbroken na het plaatsen, herstel biedt de oudere stand niet aan`);
    }

    writeFileSync(ifc, ifcBytes);
    const s = app();
    await open(s, ifc);
    const task = s.getState().tasks[0].id;
    const tracker = new RecoveryDeltaTracker();
    s.getState().updateTask(task, { name: 'Stand van de herstelset' });
    await tick(s, tracker);
    s.getState().updateTask(task, { name: 'Niet geplaatst' });
    ipc.faults.onCall = (_command, path) => {
      if (path?.startsWith(dir) && manifest().documents[0].savedAfter) throw new Error('Het proces is gestopt.');
    };
    await save(s);
    ipc.faults.onCall = null;
    assert.equal(named(ifc, 'Niet geplaatst'), false);
    const before = await restart();
    assert.equal(name(before.s, task), 'Stand van de herstelset', 'zonder plaatsing is de herstelset nieuwer dan het bestand');
    assert.equal(before.s.getState().isDirty, true);
    assert.equal(saveTargetRef(before.s.getState())?.kind, 'path');
    console.log('OK onderbroken vóór het plaatsen: herstel biedt de herstelset aan, met het eigen doel');

    assert.equal(await save(s), true);
    assert(manifest().documents[0].savedAfter);
    s.getState().undo();
    assert.equal(name(s, task), 'Stand van de herstelset');
    assert.equal(await tick(s, tracker), true, 'een ronde na de opslag schrijft het manifest, ook zonder ander verschil');
    assert.equal(manifest().documents[0].savedAfter, undefined);
    const undone = await restart();
    assert.equal(name(undone.s, task), 'Stand van de herstelset', 'ongedaan maken na de opslag blijft herstelbaar');
    console.log('OK een ronde na de opslag haalt het merkteken weg, ook na ongedaan maken');

    s.getState().updateTask(task, { name: 'Na de opslag verder' });
    const calls = ipc.calls.length;
    assert.equal(await save(s), true);
    const during = ipc.calls.slice(calls).map(c => c.command);
    s.getState().updateTask(task, { name: 'Weer gewijzigd' });
    await tick(s, tracker);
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
  checkVoltooid();
}

await main();
