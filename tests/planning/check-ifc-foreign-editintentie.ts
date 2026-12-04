import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installDeterminism } from './ifcPariteitKern';
import { loadStore } from './ifcAppRoute';
import { InProcessWorker } from './inProcessSaveWorker';
import { checkVoltooid } from './checkKit';
import { builtInProfile } from '@/engine/scheduler/conventions/registry';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import type { WriteIFCInput } from '@/services/ifc/ifcWriter';
import type { Sequence } from '@/types/sequence';
import { createDefaultTaskTime } from '@/utils/taskDefaults';

const reseed = installDeterminism();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const { readIfcBytes } = await import('@/services/ifc/foreign/ifcBytesRoute');
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { observeMergeIntent } = await import('@/state/mergeIntent');
const { computeIfcOutputHere } = await import('@/state/prepareIfcOutput');
const { describeIfcEdits } = await import('@/services/ifc/foreign/mergeEditIntent');
const { prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
const { recoveryDocumentWithSource } = await import('@/state/readRecoveryDocument');
const { recoveryInputFromParsed } = await import('@/state/documentContract');
const { recoverySourceDocument } = await import('@/state/recoverySourceDocument');
const { writeIFC } = await import('@/services/ifc/ifcWriter');
const { installNodeFileIpc } = await import('./nodeFileIpc');
const bytes = new Uint8Array(readFileSync(new URL('../fixtures/ifc-foreign/eigen-plus-model.ifc', import.meta.url)));

function modelBytes(input: WriteIFCInput) {
  const plain = writeIFC(input);
  const at = plain.lastIndexOf('ENDSEC;');
  const wall = "#990006=IFCWALL('2O2Fr$t4X7Zf8NOew3FLOX',$,'Wand',$,$,$,$,$,$);\n";
  return new TextEncoder().encode(`${plain.slice(0, at)}${wall}${plain.slice(at)}`);
}

let passed = 0, failed = 0;
async function check(label: string, run: () => void | Promise<void>) {
  try { await run(); passed++; console.log(`OK ${label}`); }
  catch (error) { failed++; console.error(`XX ${label}: ${error instanceof Error ? error.stack : String(error)}`); }
}

async function create(mode: 'auto' | 'manual' = 'auto', inputBytes = bytes) {
  reseed(804);
  const result = await readIfcBytes(inputBytes);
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
  const worker = createIfcSaveWorker({ createWorker: () => {
    const port = new InProcessWorker(mode);
    ports.push(port);
    return port;
  } });
  const observer = observeMergeIntent(store, worker);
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
  return { store, original, ports, worker, observer, snapshot, readIntent, compare, rename, atSave: () => atSave,
    dispose: () => { observer.dispose(); worker.dispose(); } };
}

await check('bron één keer in dezelfde spiegel, echte edit, undo, redo, F5 en tabwissel', async () => {
  const doc = await create();
  try {
    const initial = await doc.readIntent();
    const taskId = doc.rename('Nieuwe naam');
    const edited = await doc.readIntent();
    assert.deepEqual(edited.mirrored.find(edit => edit.path[2] === 'name'), {
      kind: 'set', path: ['tasks', { id: taskId }, 'name'], value: 'Nieuwe naam',
    });
    const { bytes: written } = await prepareIfcWrite(doc.snapshot(), doc.original);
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
    assert.equal(doc.ports.length, 1);
    assert.equal(doc.ports[0].mirrors.size, 1);
    assert.equal(doc.ports[0].mirrorRequests.filter(request => 'mergeIntentBaseline' in request).length, 1);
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
    assert.equal(doc.store.getState().ifcLiteralCalendarIds, null);
    const time = doc.store.getState().tasks.find(task => task.childIds.length === 0 && !task.isMilestone)!.time;
    doc.store.getState().addTask({ name: 'Uurtaak', time: { ...time, durationUnit: 'hours', durationMinutes: 240 } });
    doc.store.getState().runCPM();
    const taskId = doc.rename('Bevestigde naam');
    await doc.store.getState().saveFileAs();
    assert(existsSync(file));
    const witnessed = doc.atSave();
    assert(witnessed);
    assert.equal(witnessed.source, before.source);
    assert.deepEqual(witnessed.mirrored, witnessed.expected);
    assert(witnessed.mirrored.some(edit => edit.kind === 'set' && edit.path[2] === 'name' && edit.value === 'Bevestigde naam'));
    const reopened = await readIfcBytes(new Uint8Array(readFileSync(file)));
    assert.equal(reopened.tasks.find(task => task.id === taskId)?.name, 'Bevestigde naam');
    const saved = doc.store.getState();
    assert.equal(saved.isDirty, false);
    assert(reopened.ifcLiteralCalendarIds?.includes(saved.calendar.id));
    assert(saved.ifcLiteralCalendarIds?.includes(saved.calendar.id));
    const source = saved.ifcSource!;
    assert.notEqual(source.sha256, doc.original.sha256);
    const after = await doc.readIntent();
    assert.notEqual(after.source, before.source);
    assert.deepEqual(after.mirrored, []);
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
  const { store } = createAppStoreContext();
  store.getState().setProject({ startDate: '2026-05-04', schedulingProfile: builtInProfile('msproject') });
  store.getState().addTask({ name: 'Voor de statusdatum', time: createDefaultTaskTime('2026-05-04', 3) });
  store.getState().setStatusDate('2026-06-01');
  store.getState().runCPM();
  const doc = await create('auto', modelBytes(buildWriteIFCInput(store.getState(), 'merge')));
  try {
    const initial = await doc.readIntent();
    const schema = doc.store.getState().project.ifcSchema;
    doc.store.setState(state => { state.project.ifcSchema = schema === 'IFC4' ? 'IFC4X3_ADD2' : 'IFC4'; });
    assert.equal(await doc.compare(), null);
    doc.store.setState(state => { state.project.ifcSchema = schema; });
    const restored = await doc.readIntent();
    assert.notEqual(restored.source, initial.source);
    const profile = doc.store.getState().project.schedulingProfile;
    const currentProfile = builtInProfile('p6');
    assert(doc.store.getState().applyProjectInfo({}, { profile: currentProfile, options: undefined }).changed);
    const withProfile = await doc.readIntent();
    assert.notEqual(withProfile.source, restored.source);
    assert.deepEqual(doc.snapshot().project.schedulingProfile, currentProfile);
    assert(withProfile.mirrored.some(edit => edit.path[0] === 'project' && edit.path[1] === 'schedulingProfile'));
    assert(withProfile.mirrored.some(edit => edit.path[0] === 'tasks' && edit.path.includes('time')),
      'De herberekening door Projectgegevens komt mee met de profielwijziging.');
    assert.equal((await doc.readIntent()).source, withProfile.source);
    const written = await prepareIfcWrite(doc.snapshot(), doc.original);
    assert.deepEqual((await readIfcBytes(written.bytes)).project.schedulingProfile, currentProfile);
    doc.store.getState().undo();
    assert.deepEqual(doc.store.getState().project.schedulingProfile, profile);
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

await check('twee echte plakbewerkingen: de werkerspiegel geeft alle 1.042 edits bij 540 taken', async () => {
  const plan = generateBenchmarkProject(180, { resourceCount: 0 });
  const leaf = plan.tasks.find(task => task.childIds.length === 0)!;
  const tasks = plan.tasks.map((_, i) => ({
    ...leaf, id: `plak-${i}`, name: `Taak ${i + 1}`, wbsCode: String(i + 1), parentId: null,
    notes: Array.from({ length: 6 }, (_, j) => ({ id: `noot-${i}-${j}`, text: `Opmerking ${j + 1}`, done: false })),
  }));
  const sequences: Sequence[] = [];
  for (let first = 0; first < tasks.length; first += 9) {
    for (let index = 0; index < 9; index++) {
      for (const distance of [1, 2, 3]) {
        if (index + distance >= 9 || (distance === 3 && index > 1)) continue;
        sequences.push({ id: `rel-${sequences.length}`, predecessorId: tasks[first + index].id,
          successorId: tasks[first + index + distance].id, type: 'FINISH_START', lagDays: 0 });
      }
    }
  }
  const { store } = createAppStoreContext();
  store.getState().openAsDocument({ ...plan, tasks, sequences }, { name: 'plakbron.ifc', ref: null });
  const doc = await create('auto', modelBytes(buildWriteIFCInput(store.getState(), 'merge')));
  try {
    const state = doc.store.getState();
    assert.equal(state.tasks.length, 180);
    assert.equal(state.sequences.length, 340);
    const baseline = await doc.readIntent();
    const before = doc.snapshot();
    state.copyTasks(state.tasks.map(task => task.id));
    state.pasteTasks();
    state.pasteTasks();
    assert.equal(doc.store.getState().tasks.length, 540);
    assert.equal(doc.store.getState().sequences.length, 1020);
    assert.equal(describeIfcEdits(before, doc.snapshot()).length, 1042);
    const partsBefore = doc.ports[0].mirrorRequests.length;
    const result = await doc.readIntent();
    assert.equal(result.source, baseline.source);
    assert.equal(result.mirrored.length, 1042);
    const chunks = doc.ports[0].mirrorRequests.slice(partsBefore).filter(request => 'seed' in request);
    assert(chunks.length > 1 && chunks.every(request => request.part.base !== null));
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
    await new Promise(resolve => setImmediate(resolve));
    await old.answer(0);
    const initial = await first;
    old.fail('worker gestopt');
    const next = doc.readIntent();
    await Promise.resolve();
    const replacement = doc.ports[1];
    assert(replacement);
    replacement.start();
    await new Promise(resolve => setImmediate(resolve));
    await replacement.answer(0);
    assert.deepEqual(await next, initial);
    assert.equal(replacement.mirrors.size, 1);
    const stale = doc.compare();
    await new Promise(resolve => setImmediate(resolve));
    assert(doc.store.getState().closeDocument(doc.store.getState().activeDocumentId));
    await replacement.answer(1);
    assert.equal(await stale, null);
  } finally { doc.dispose(); }
});

console.log(`Editintentie: ${passed} groen, ${failed} rood`);
checkVoltooid();
process.exitCode = failed === 0 ? 0 : 1;
