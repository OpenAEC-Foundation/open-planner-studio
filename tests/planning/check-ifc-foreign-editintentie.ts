import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installDeterminism } from './ifcPariteitKern';
import { loadStore } from './ifcAppRoute';
import { InProcessWorker } from './inProcessSaveWorker';
import { checkVoltooid } from './checkKit';

const reseed = installDeterminism();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const { readIfcBytesDetailed, readIfcBytes } = await import('@/services/ifc/foreign/ifcBytesRoute');
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { observeMergeIntent } = await import('@/state/mergeIntent');
const { computeIfcOutputHere } = await import('@/state/prepareIfcOutput');
const { describeIfcEdits } = await import('@/services/ifc/foreign/mergeEditIntent');
const { MERGE_BASELINE_CLOCK, prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
const { recoveryDocumentWithSource } = await import('@/state/readRecoveryDocument');
const { recoveryInputFromParsed } = await import('@/state/documentContract');
const { recoverySourceDocument } = await import('@/state/recoverySourceDocument');
const { writeIFC } = await import('@/services/ifc/ifcWriter');
const { installNodeFileIpc } = await import('./nodeFileIpc');
const bytes = new Uint8Array(readFileSync(new URL('../fixtures/ifc-foreign/eigen-plus-model.ifc', import.meta.url)));

let passed = 0, failed = 0;
async function check(label: string, run: () => void | Promise<void>) {
  try { await run(); passed++; console.log(`OK ${label}`); }
  catch (error) { failed++; console.error(`XX ${label}: ${error instanceof Error ? error.stack : String(error)}`); }
}

async function create(mode: 'auto' | 'manual' = 'auto') {
  reseed(804);
  const { result, mergePreparation: index } = await readIfcBytesDetailed(bytes, {}, { withMergeIndex: true });
  assert.ok(index);
  let atSave: Awaited<ReturnType<ReturnType<typeof observeMergeIntent>['compare']>>;
  const { store } = createAppStoreContext({
    ifcSaveCompute: async job => {
      if (job.kind === 'merge') atSave = await observer.compare(store.getState(), job.input);
      return computeIfcOutputHere(job);
    },
  });
  store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
  store.getState().openAsDocument(result, { name: 'bron.ifc', ref: null });
  const original = store.getState().ifcSource!;
  const ports: InProcessWorker[] = [];
  let prepares = 0;
  const worker = createIfcSaveWorker({ createWorker: () => {
    const port = new InProcessWorker(mode);
    ports.push(port);
    return port;
  } });
  const observer = observeMergeIntent(store, worker, source => {
    if (source !== original) return undefined;
    prepares++;
    return index;
  });
  const snapshot = () => buildWriteIFCInput(store.getState(), 'merge');
  const compare = () => observer.compare(store.getState(), snapshot());
  const readIntent = async () => {
    const result = await compare();
    assert.ok(result, 'De bron en snapshot leveren een vergelijkbare intentie.');
    assert.deepEqual(result.mirrored, result.expected);
    return result;
  };
  const rename = (name: string) => {
    const state = store.getState();
    const task = state.tasks.find(item => item.childIds.length === 0)!;
    state.updateTask(task.id, { name });
    return task.id;
  };
  return { store, original, ports, worker, observer, snapshot, readIntent, compare, rename, prepares: () => prepares, atSave: () => atSave,
    dispose: () => { observer.dispose(); worker.dispose(); } };
}

await check('openingsbewijs één keer in dezelfde spiegel, echte edit, undo, redo, F5 en tabwissel', async () => {
  const doc = await create();
  try {
    const initial = await doc.readIntent();
    assert.ok(initial.proof);
    const taskId = doc.rename('Nieuwe naam');
    const edited = await doc.readIntent();
    assert.deepEqual(edited.mirrored.find(edit => edit.path[2] === 'name'), {
      kind: 'set', path: ['tasks', { id: taskId }, 'name'], value: 'Nieuwe naam',
    });
    const { bytes: written } = await prepareIfcWrite(doc.snapshot(), doc.original, undefined, undefined, {
      writtenAt: MERGE_BASELINE_CLOCK, observe: proof => assert.deepEqual(proof, edited.proof),
    });
    assert.equal((await readIfcBytes(written)).tasks.find(task => task.id === taskId)?.name, 'Nieuwe naam');
    doc.store.getState().undo();
    assert.deepEqual((await doc.readIntent()).mirrored, initial.mirrored);
    doc.store.getState().redo();
    assert.deepEqual((await doc.readIntent()).mirrored, edited.mirrored);
    doc.store.getState().runCPM();
    assert.equal((await doc.readIntent()).source, initial.source);
    const id = doc.store.getState().activeDocumentId;
    doc.store.getState().newDocument();
    assert.equal(await doc.compare(), null);
    doc.store.getState().switchDocument(id);
    assert.equal((await doc.readIntent()).source, initial.source);
    assert.equal(doc.prepares(), 1);
    assert.equal(doc.ports.length, 1);
    assert.equal(doc.ports[0].mirrors.size, 1);
    const raw = doc.ports[0].requests.at(-1)! as unknown as { mergeIntent: { baseline?: unknown; prepare?: unknown } };
    assert.equal(raw.mergeIntent.baseline, undefined);
    assert.equal(raw.mergeIntent.prepare, undefined);
  } finally { doc.dispose(); }
});

await check('veldwaarden, volgorde en afwezigheid blijven zichtbaar bij gelijke waarden en herbouwde objecten', async () => {
  const doc = await create();
  try {
    const before = doc.snapshot(), clone = structuredClone(before);
    assert.deepEqual(describeIfcEdits(before, clone), []);
    const task = clone.tasks[0];
    const { deadline: _deadline, ...withoutDeadline } = task;
    const sourceWithDeadline = { ...before, tasks: [{ ...task, deadline: undefined }, ...before.tasks.slice(1)] };
    clone.tasks[0] = withoutDeadline;
    clone.tasks.reverse();
    const edits = describeIfcEdits(sourceWithDeadline, clone);
    assert(edits.some(edit => edit.kind === 'order' && edit.path[0] === 'tasks'));
    assert(edits.some(edit => edit.kind === 'remove' && edit.path[2] === 'deadline'));
    const signedZero = describeIfcEdits(before, { ...before, tasks: [{ ...task, time: { ...task.time, freeFloat: -0 } }, ...before.tasks.slice(1)] });
    assert(signedZero.some(edit => edit.kind === 'set' && edit.path.at(-1) === 'freeFloat' && Object.is(edit.value, -0)));
    const sequence = before.sequences[0];
    assert.ok(sequence);
    const changedLink = { ...before, sequences: [{ ...sequence, successorId: 'gewijzigd-doel' }, ...before.sequences.slice(1)] };
    const mirrored = await doc.observer.compare(doc.store.getState(), changedLink);
    assert.deepEqual(mirrored?.mirrored, mirrored?.expected);
    assert(mirrored?.mirrored.some(edit => edit.kind === 'set' && edit.path[2] === 'successorId' && edit.value === 'gewijzigd-doel'));
  } finally { doc.dispose(); }
});

await check('bevestigde opslag wisselt de vergelijkbasis, herstel herbouwt haar uit de bewezen bron', async () => {
  const doc = await create();
  const dir = mkdtempSync(join(tmpdir(), 'ops-merge-editintentie-'));
  const file = join(dir, 'bevestigd.ifc');
  const ipc = installNodeFileIpc({ appDataDir: dir });
  const tauri = (window as unknown as { __TAURI_INTERNALS__: { invoke: (...args: unknown[]) => Promise<unknown> } }).__TAURI_INTERNALS__;
  const invoke = tauri.invoke;
  tauri.invoke = async (...args) => args[0] === 'plugin:dialog|save' ? file : invoke(...args);
  try {
    const before = await doc.readIntent();
    const taskId = doc.rename('Bevestigde naam');
    await doc.store.getState().saveFileAs();
    assert(existsSync(file));
    const witnessed = doc.atSave();
    assert(witnessed);
    assert.equal(witnessed.source, before.source);
    assert.deepEqual(witnessed.mirrored, witnessed.expected);
    assert(witnessed.mirrored.some(edit => edit.kind === 'set' && edit.path[2] === 'name' && edit.value === 'Bevestigde naam'));
    assert.equal((await readIfcBytes(new Uint8Array(readFileSync(file)))).tasks.find(task => task.id === taskId)?.name, 'Bevestigde naam');
    const saved = doc.store.getState();
    const source = saved.ifcSource!;
    assert.notEqual(source.sha256, doc.original.sha256);
    const after = await doc.readIntent();
    assert.notEqual(after.source, before.source);
    assert(!after.mirrored.some(edit => edit.path[2] === 'name'));
    doc.store.getState().undo();
    const undone = await doc.readIntent();
    assert.equal(undone.source, after.source);
    assert(undone.mirrored.some(edit => edit.path[2] === 'name'), 'Undo vergelijkt met de bevestigde naam.');
    const parsed = await readIfcBytes(new TextEncoder().encode(writeIFC(doc.snapshot())));
    const snapshot = recoveryInputFromParsed(parsed, {
      id: saved.activeDocumentId, filePath: null, isDirty: true, datesAsRecorded: doc.store.getState().datesAsRecorded,
    });
    const savedDocument = saved.getOpenDocumentPayloads().find(document => document.id === saved.activeDocumentId);
    assert.ok(savedDocument);
    const reference = recoverySourceDocument(savedDocument.id, savedDocument.payload, true).ifcSource;
    assert.ok(reference);
    const recovered = await recoveryDocumentWithSource(source.bytes, snapshot, reference);
    assert.equal(doc.store.getState().restoreDocuments([recovered], recovered.id).skippedIds.length, 0);
    const recoveredIntent = await doc.readIntent();
    assert.notEqual(recoveredIntent.source, after.source);
    assert.equal(doc.store.getState().ifcSource?.sha256, source.sha256);
    assert.equal(doc.store.getState().ifcSource?.opened?.tasks.find(task => task.id === taskId)?.name, 'Bevestigde naam');
    assert(recoveredIntent.mirrored.some(edit => edit.path[2] === 'name'));
  } finally { ipc.dispose(); doc.dispose(); rmSync(dir, { recursive: true, force: true }); }
});

await check('schema, rekenprofiel, vlag en sluiten geven de oude bron vrij', async () => {
  const doc = await create();
  try {
    const initial = await doc.readIntent();
    const schema = doc.store.getState().project.ifcSchema;
    doc.store.setState(state => { state.project.ifcSchema = schema === 'IFC4' ? 'IFC4X3_ADD2' : 'IFC4'; });
    assert.equal(await doc.compare(), null);
    doc.store.setState(state => { state.project.ifcSchema = schema; });
    const restored = await doc.readIntent();
    assert.notEqual(restored.source, initial.source);
    const profile = doc.store.getState().project.schedulingProfile;
    doc.store.setState(state => { state.project.schedulingProfile = { baseId: 'p6', id: 'proef', name: 'Proef', overrides: {} }; });
    assert.equal(await doc.compare(), null);
    doc.store.setState(state => { state.project.schedulingProfile = profile; });
    assert.notEqual((await doc.readIntent()).source, restored.source);
    doc.store.setState(state => { state.ui.featureFlags = {}; });
    assert.equal(await doc.compare(), null);
    doc.store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
    await doc.readIntent();
    const id = doc.store.getState().activeDocumentId;
    assert(doc.store.getState().closeDocument(id));
    assert.equal(await doc.compare(), null);
    assert(doc.ports[0].mirrorRequests.some(request => 'forget' in request && request.forget === id));
  } finally { doc.dispose(); }
});

await check('een ingestorte worker bouwt de bron opnieuw op en een laat antwoord na sluiten vervalt', async () => {
  const doc = await create('manual');
  try {
    const first = doc.readIntent();
    await Promise.resolve();
    const old = doc.ports[0];
    assert(old);
    old.start();
    await old.answer(0);
    const initial = await first;
    old.fail('worker gestopt');
    const next = doc.readIntent();
    await Promise.resolve();
    const replacement = doc.ports[1];
    assert(replacement);
    replacement.start();
    await replacement.answer(0);
    assert.deepEqual((await next).proof, initial.proof);
    assert.equal(doc.prepares(), 2);
    const stale = doc.compare();
    await Promise.resolve();
    assert(doc.store.getState().closeDocument(doc.store.getState().activeDocumentId));
    await replacement.answer(1);
    assert.equal(await stale, null);
  } finally { doc.dispose(); }
});

console.log(`Editintentie: ${passed} groen, ${failed} rood`);
checkVoltooid();
process.exitCode = failed === 0 ? 0 : 1;
