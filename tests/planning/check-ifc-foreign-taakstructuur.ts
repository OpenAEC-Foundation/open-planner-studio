import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';
import { InProcessWorker } from './inProcessSaveWorker';
import { installNodeFileIpc } from './nodeFileIpc';
import { installFakeRecoveryIndexedDb } from './fakeRecoveryIndexedDb';
import { followActivation } from './openingActivation';
import { settledAfterOpen } from './scanNaOpenen';

const reseed = installDeterminism();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const { generateBenchmarkProject } = await import('@/services/benchmark/generateProject');
const { CPMSolver } = await import('@/engine/scheduler/CPMSolver');
const { solveOptionsFor } = await import('@/engine/scheduler/solveInput');
const { expandSummaryRelations } = await import('@/engine/scheduler/expandSummaryRelations');
const { applyCpmResult } = await import('@/engine/scheduler/applyCpmResult');
const { writeIFCWithChoices } = await import('@/services/ifc/ifcWriter');
const { reorderNativeTaskRows } = await import('@/services/ifc/foreign/mergeTaskReorder');
const { nativeRenameIndex } = await import('@/services/ifc/foreign/mergeNativeRename');
const { placedPlanningInOrder, prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
const { provenOracleRefusal } = await import('./provenOracle');
const { taskSaveIntent } = await import('@/services/ifc/foreign/mergeEditIntent');
const { writeVerifiedTaskStructure } = await import('@/services/ifc/foreign/mergeTaskStructureVerification');
const { projectSparseTaskStructure } = await import('@/services/ifc/foreign/mergeTaskSparseProjection');
const { readIfcBytes } = await import('@/services/ifc/foreign/ifcBytesRoute');
const { scanForeignStep } = await import('@/services/ifc/foreign/oldOwnHeader');
const { StepIndex, stepIndexData } = await import('@/services/ifc/foreign/stepScanner');
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { registerRecoveryFlush } = await import('@/services/recovery/recoveryFlush');
const { RecoveryDeltaTracker } = await import('@/services/recovery/recoveryDelta');
const { runRecoveryTick, serializeRecoverySnapshot } = await import('@/services/recovery/recoverySnapshot');
const { clearRecovery, loadRecovery } = await import('@/services/recovery/recoveryStore');
const { recoverySourceDocument } = await import('@/state/recoverySourceDocument');
const { readRecoveryDocument } = await import('@/state/readRecoveryDocument');

const encode = new TextEncoder(), decode = new TextDecoder();
let workerFixture: { bytes: Uint8Array; taskId: string } | undefined;

for (const [scenario, ownCalendar] of [
  ...(['toevoegen', 'verwijderen', 'inspringen', 'uitspringen', 'verplaatsen', 'hoofdniveau'] as const).map(name => [name, false] as const),
  ...(['toevoegen', 'verwijderen', 'verplaatsen', 'andere ouder', 'hoofdniveau'] as const).map(name => [name, true] as const),
]) {
  const data = generateBenchmarkProject(100, { seed: 0x5eed });
  const own = { ...data.calendar, id: 'eigen-kalender', name: 'Eigen kalender' };
  if (ownCalendar) {
    data.resourceCalendars = [own];
    const parent = data.tasks.find(t => t.childIds.length >= 3)!;
    for (const id of parent.childIds) data.tasks.find(t => t.id === id)!.calendarId = own.id;
    data.tasks.filter(t => !t.childIds.length && !parent.childIds.includes(t.id)).at(-1)!.calendarId = own.id;
  }
  const calendars = ownCalendar ? [data.calendar, own] : [data.calendar];
  if (scenario === 'inspringen') {
    data.sequences = [];
    data.assignments = [];
    for (const task of data.tasks) task.resourceIds = [];
  }
  const solved = new CPMSolver(data.tasks.filter(t => t.childIds.length === 0),
    expandSummaryRelations(data.tasks, data.sequences).sequences, data.calendar, calendars, solveOptionsFor(data.project)).solve();
  applyCpmResult(data.tasks, solved, { projectCalendar: data.calendar, calendars });
  const native = writeIFCWithChoices(data, new Date('2026-01-05T00:00:01Z')).content;
  const stepTask = /^#(\d+)=IFCTASK\(/m.exec(native)![1];
  const stepResource = /^#(\d+)=IFC[A-Z]+RESOURCE\(/m.exec(native)![1];
  const relation = `#190000=IFCRELASSIGNSTORESOURCE('0000000000000000190000',$,'Vreemde koppeling',$,(#${stepTask}),$,#${stepResource});\n`;
  const bytes = encode.encode(native.replace(/ENDSEC;\nEND-ISO/, relation + 'ENDSEC;\nEND-ISO'));
  reseed(804);
  const { store } = createAppStoreContext();
  store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  await store.getState().openOpenedFile({ name: 'taakstructuur.ifc', content: '', bytes, ref: null });
  await settledAfterOpen(store);
  const before = store.getState(), source = before.ifcSource!;
  const cached = nativeRenameIndex(source);
  assert.ok(cached);
  const summary = before.tasks.find(t => t.childIds.length >= 3)!;
  const siblings = summary.childIds.flatMap(id => before.tasks.filter(t => t.id === id));
  const leaf = siblings[1];
  if (scenario === 'verplaatsen' && !ownCalendar) workerFixture = { bytes, taskId: leaf.id };
  if (scenario === 'toevoegen') {
    const calendarId = ownCalendar ? before.calendars.find(calendar => calendar.name === own.name)!.id : undefined;
    before.addTask({ name: 'Nieuwe taak', ...(calendarId ? { calendarId } : {}), position: { anchorId: leaf.id, where: 'below' } });
  }
  else if (scenario === 'verwijderen') before.deleteTask(leaf.id);
  else if (scenario === 'inspringen') before.indentTasks([leaf.id]);
  else if (scenario === 'uitspringen') before.outdentTasks([leaf.id]);
  else if (scenario === 'verplaatsen') before.moveTask(leaf.id, leaf.parentId, 0);
  else if (scenario === 'andere ouder') before.moveTask(leaf.id, before.tasks.find(t => t.childIds.length && t.id !== leaf.parentId && t.id !== summary.parentId)!.id, 0);
  else before.moveTask(before.tasks.filter(t => !t.parentId).at(-1)!.id, null, 0);
  const input = buildWriteIFCInput(store.getState(), 'merge'), opened = source.opened!;
  assert.notDeepEqual(input.tasks, opened.tasks, scenario);
  const guarded = await prepareIfcWrite(input, source);
  const intent = taskSaveIntent(opened, input);
  assert.ok(intent?.kind === 'task-structure', scenario);
  const proven = { ...source, renameProof: { version: 1, sha256: source.sha256, checked: 'full' } } as const;
  if (scenario === 'verplaatsen') {
    const reordered = reorderNativeTaskRows(proven, new StepIndex({ ...cached.data, bytes }), cached,
      cached.taskStructure!, opened, input, intent.edit, new Date());
    assert.ok(reordered && reordered.moved.size > 0 && reordered.rewritten.size > 0, 'Zusterposities hebben geen volledige writerprojectie nodig.');
  } else {
    const index = new StepIndex({ ...cached.data, bytes });
    const sparse = projectSparseTaskStructure(proven, cached, index, opened, input, intent.edit, new Date());
    assert.ok(sparse && sparse.rows.some(row => typeof row === 'number'), `Alleen de gewijzigde records uitgeven: ${scenario}`);
    if (scenario === 'toevoegen') {
      const added = intent.edit.added.map(task => ({ ...task, timephasedDurationWalks: [
        { anchor: task.time.scheduleStart, resourceCalendarId: opened.calendar.id, workMinutes: 45 },
      ] }));
      const withWalks = { ...input, tasks: input.tasks.map(task => added.find(candidate => candidate.id === task.id) ?? task) };
      assert.ok(projectSparseTaskStructure(proven, cached, index, opened, withWalks, { ...intent.edit, added }, new Date()) === undefined,
        'Een nieuwe taak met duurloop gebruikt de volledige writerprojectie.');
    }
  }
  const fast = await writeVerifiedTaskStructure(proven, cached, intent.edit);
  assert.equal(fast?.prepared.source.renameProof?.checked, 'task-structure', scenario);
  const actual = fast!.prepared.bytes, expected = guarded.bytes;
  const difference = actual.findIndex((byte, position) => byte !== expected[position]);
  assert.ok(difference === -1 && actual.length === expected.length, `${scenario} afwijking ${difference} ${JSON.stringify([
    decode.decode(actual.subarray(difference - 40, difference + 110)),
    decode.decode(expected.subarray(difference - 40, difference + 110)),
  ])}`);
  assert.ok(decode.decode(actual).includes(relation.trim()));
  const reopened = await readIfcBytes(actual), guardedReopened = await readIfcBytes(expected);
  assert.equal(reopened.tasks.length, input.tasks.length);
  assert.deepEqual(reopened.tasks, guardedReopened.tasks);
  assert.deepEqual(reopened.ifcSource?.stepIds, fast!.prepared.source.stepIds);
  const publicIndex = scanForeignStep(actual), placed = fast!.index.data;
  const scanned = stepIndexData(publicIndex);
  for (const key of ['kind', 'start', 'end', 'entStart', 'idNum', 'outOff', 'outTarget', 'outArg', 'inOff', 'inSource', 'inArg'] as const) {
    assert.deepEqual(placed[key], scanned[key], `${scenario} indexveld ${key}`);
  }
  const placedIndex = new StepIndex({ ...placed, bytes: actual });
  for (let i = 0; i < publicIndex.count; i++) assert.equal(placedIndex.type(i), publicIndex.type(i));
  if (ownCalendar) {
    const ownId = opened.resourceCalendars?.find(calendar => calendar.name === own.name)?.id;
    const id = cached.taskStructure!.emitted.get(`taskctrl_${ownId}`);
    const control = (content: Uint8Array) => decode.decode(content).split('\n').find(line => line.startsWith(`#${id}=IFCRELASSIGNSTOCONTROL(`));
    assert.ok(typeof id === 'number' && control(bytes), `${scenario}: het bestand heeft een kalenderkoppeling met taken`);
    if (scenario === 'toevoegen' || scenario === 'verwijderen') assert.notEqual(control(actual), control(bytes), `${scenario}: de kalenderkoppeling verandert mee`);
  }
  if (scenario === 'verplaatsen' || scenario === 'hoofdniveau') {
    const oldIndex = new StepIndex({ ...cached.data, bytes });
    const parent = oldIndex.chunkOf(String(source.stepIds[scenario === 'verplaatsen' ? `task:${summary.id}` : `ws:${opened.project.id}`]));
    const nests = Array.from({ length: oldIndex.inEnd(parent) - oldIndex.inStart(parent) }, (_, i) => oldIndex.inStart(parent) + i)
      .find(ref => oldIndex.inArg(ref) === 4 && oldIndex.type(oldIndex.inSource(ref)) === 'IFCRELNESTS');
    assert.ok(nests !== undefined);
    const group = oldIndex.inSource(nests);
    const current = placedIndex.chunkOf(oldIndex.id(group));
    const row = (index: InstanceType<typeof StepIndex>, content: Uint8Array, part: number) =>
      decode.decode(content.subarray(index.entityStart(part), index.end(part)));
    const previous = row(oldIndex, bytes, group), moved = row(placedIndex, actual, current);
    assert.notEqual(previous, moved);
    const omitted = encode.encode(decode.decode(actual).replace(moved, previous));
    const stepIds = fast!.prepared.source.stepIds;
    assert.equal(placedPlanningInOrder(placedIndex, input, stepIds), true);
    assert.equal(placedPlanningInOrder(scanForeignStep(omitted), input, stepIds), false,
      `De oude nesten-volgorde (${scenario}) mag niet onder het nieuwe structuur-bewijs staan.`);
    assert.equal(await provenOracleRefusal(proven, fast!.prepared), undefined);
    assert.ok(await provenOracleRefusal(proven, fast!.prepared, omitted));
  }
  if (scenario === 'verwijderen') {
    const linked = Object.entries(source.stepIds).find(([id, step]) => id.startsWith('task:') && String(step) === stepTask)![0].slice(5);
    store.getState().deleteTask(linked);
    const conflict = taskSaveIntent(opened, buildWriteIFCInput(store.getState(), 'merge'));
    assert.ok(conflict?.kind === 'task-structure');
    assert.ok((await writeVerifiedTaskStructure(proven, cached, conflict.edit)) === undefined,
      'Een verwijderde taak met een behouden vreemde verwijzing blijft voor de bewaakte route.');
  }
  console.log(`OK structuur ${scenario}${ownCalendar ? ' met eigen taakkalender' : ''}: bytes, taakvolgorde en bronidentiteiten gelijk`);
}

{
  const bytes = new Uint8Array(readFileSync('tests/fixtures/ifc-foreign/bonsai-4d.ifc'));
  const { store } = createAppStoreContext();
  store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  await store.getState().openOpenedFile({ name: 'bonsai-4d.ifc', content: '', bytes, ref: null });
  await settledAfterOpen(store);
  const source = store.getState().ifcSource!, opened = source.opened!;
  const roots = store.getState().tasks.filter(t => !t.parentId);
  store.getState().moveTask(roots.at(-1)!.id, null, 0);
  const input = buildWriteIFCInput(store.getState(), 'merge');
  const written = await prepareIfcWrite(input, source);
  const index = scanForeignStep(written.bytes);
  const schedule = index.chunkOf(String(written.source.stepIds[`ws:${opened.project.id}`]));
  const nest = Array.from({ length: index.inEnd(schedule) - index.inStart(schedule) }, (_, i) => index.inStart(schedule) + i)
    .find(ref => index.inArg(ref) === 4 && index.type(index.inSource(ref)) === 'IFCRELNESTS')!;
  const members = Array.from({ length: index.outEnd(index.inSource(nest)) - index.outStart(index.inSource(nest)) },
    (_, i) => index.outStart(index.inSource(nest)) + i).filter(ref => index.outArg(ref) === 5);
  assert.ok(roots.length > members.length, 'Een taak in een tweede werkschema staat niet in de nest van het eigen werkschema.');
  assert.equal(placedPlanningInOrder(index, input, written.source.stepIds), true,
    'Een hoofdtaak in een ander werkschema maakt de geplaatste nesten-volgorde niet ongeldig.');
  console.log('OK structuur: hoofdtaak in een tweede werkschema buiten de eigen nest');
}

assert.ok(workerFixture);
const fixture = workerFixture;
const directory = mkdtempSync(join(tmpdir(), 'ops-ifc-taakstructuur-'));
const filepath = join(directory, 'taakstructuur.ifc');
const ipc = installNodeFileIpc({ appDataDir: directory });
const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (...args: unknown[]) => Promise<unknown> } }).__TAURI_INTERNALS__;
const invoke = internals.invoke;
const port = new InProcessWorker();
const ports: InProcessWorker[] = [];
const worker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => {
  const instance = ports.length ? new InProcessWorker() : port;
  ports.push(instance);
  return instance;
} });
const requestKinds = () => ports.flatMap(p => p.requests.map(request => Object.keys(request).find(key => key !== 'id')));
const { store: app } = createAppStoreContext({ ifcSaveCompute: worker.compute, scanIfcForSave: worker.scanIfcForSave });
const activation = await followActivation(app, worker);
const tracker = new RecoveryDeltaTracker();
let serialized = 0;
const unregister = registerRecoveryFlush(async () => {
  const state = app.getState();
  await runRecoveryTick(tracker, state.activeDocumentId, state.getOpenDocumentPayloads().map(({ id, payload }) =>
    recoverySourceDocument(id, payload, true)), async source => { serialized++; return serializeRecoverySnapshot(source); });
});
try {
  writeFileSync(filepath, fixture.bytes);
  app.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  await app.getState().openOpenedFile({ name: 'taakstructuur.ifc', content: '', bytes: fixture.bytes, ref: { kind: 'path', path: filepath } });
  await settledAfterOpen(app);
  const start = app.getState(), document = start.activeDocumentId;
  const source = start.ifcSource!;
  const leaf = start.tasks.find(t => t.id === fixture.taskId)!;
  start.moveTask(leaf.id, leaf.parentId, 0);
  const state = app.getState(), input = buildWriteIFCInput(state, 'merge');
  const guarded = await prepareIfcWrite(input, source);
  const snapshot = serializeRecoverySnapshot(state);
  let first = true;
  let failure: unknown;
  internals.invoke = async (...args) => {
    if (args[0] !== 'place_file_exclusive' || !first) return invoke(...args);
    first = false;
    try {
      const saved = await loadRecovery();
      const doc = saved.docs.find(d => d.id === document)!;
      assert.equal(doc.ifcSource?.pendingSha256, guarded.sha256);
      assert.ok(doc.ifc.includes('OPS_RecoveryForeignSource') && !doc.ifc.includes('Vreemde koppeling'));
      writeFileSync(filepath, fixture.bytes.subarray(0, 511));
      try {
        const restored = await readRecoveryDocument(doc, saved.archives, true);
        const oracle = await readRecoveryDocument({ ...doc, ifc: snapshot }, saved.archives, true);
        assert.deepEqual(restored.tasks, oracle.tasks);
        assert.deepEqual(restored.ifcGlobalIds, oracle.ifcGlobalIds);
        assert.equal(restored.filePath, null);
      } finally { writeFileSync(filepath, fixture.bytes); }
      return await invoke(...args);
    } catch (error) { failure = error; throw error; }
  };
  assert.ok(await activation.proof());
  await app.getState().saveFile();
  if (failure) throw failure;
  assert.ok(!first && port.requests.some(request => 'taskStructure' in request));
  assert.equal(app.getState().ifcSource?.renameProof?.checked, 'task-structure');
  assert.equal(app.getState().isDirty, false);
  assert.equal(serialized, 0);
  assert.deepEqual(new Uint8Array(readFileSync(filepath)), guarded.bytes);
  assert.equal((await loadRecovery()).docs.find(d => d.id === document)?.ifcSource?.sha256, guarded.sha256);
  app.getState().moveTask(leaf.id, leaf.parentId, 2);
  const second = app.getState();
  const expected = await prepareIfcWrite(buildWriteIFCInput(second, 'merge'), second.ifcSource!);
  await app.getState().saveFile();
  assert.equal(app.getState().ifcSource?.renameProof?.checked, 'task-structure');
  assert.deepEqual(new Uint8Array(readFileSync(filepath)), expected.bytes);
  app.getState().addTask({ name: 'Bewaakte tussenstap', position: { anchorId: leaf.id, where: 'below' } });
  app.getState().setProject({ name: 'Bewaakte tussenstap' });
  InProcessWorker.bareCandidates = true;
  await app.getState().saveFile();
  InProcessWorker.bareCandidates = false;
  assert.equal(app.getState().ifcSource?.renameProof?.checked, 'full');
  app.getState().moveTask(leaf.id, leaf.parentId, 1);
  const third = app.getState();
  const thirdExpected = await prepareIfcWrite(buildWriteIFCInput(third, 'merge'), third.ifcSource!);
  const asked = requestKinds().length;
  await app.getState().saveFile();
  assert.deepEqual(requestKinds().slice(asked), ['job'],
    'Een bewijs zonder structuurindeling stuurt alleen de bewaakte samenvoeging, zonder taskStructure-verzoek.');
  assert.equal(app.getState().ifcSource?.renameProof?.checked, 'full');
  assert.deepEqual((await readIfcBytes(new Uint8Array(readFileSync(filepath)))).tasks, (await readIfcBytes(thirdExpected.bytes)).tasks);
  console.log('OK structuur worker: tweemaal bewezen plaatsing met herstel uit de kandidaat, daarna direct bewaakt zonder structuurindeling');
} finally {
  internals.invoke = invoke;
  unregister();
  activation.stop();
  worker.dispose();
  ipc.dispose();
  rmSync(directory, { force: true, recursive: true });
}

{
  let file = fixture.bytes;
  let staged: Uint8Array | undefined;
  let serialized = 0, torn = false;
  let atClose: (() => Promise<void>) | undefined;
  class BrowserHandle {
    readonly kind = 'file';
    readonly name = 'taakstructuur-browser.ifc';
    async queryPermission() { return 'granted'; }
    async isSameEntry(other: BrowserHandle) { return this.name === other.name; }
    async getFile() { return new File([new Uint8Array(torn ? file.subarray(0, 511) : file)], this.name); }
    async createWritable() {
      return {
        write: async (bytes: Uint8Array) => { staged = bytes; },
        abort: async () => { staged = undefined; },
        close: async () => { await atClose?.(); file = staged!; },
      };
    }
  }
  const handle = new BrowserHandle();
  const hydrate = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    if (Reflect.get(value, 'name') === handle.name && Reflect.get(value, 'kind') === 'file') Object.setPrototypeOf(value, BrowserHandle.prototype);
    else for (const child of Object.values(value)) hydrate(child);
  };
  installFakeRecoveryIndexedDb({ onRead: (_store, _method, value) => hydrate(value) });
  const browserWorker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => new InProcessWorker() });
  const { store } = createAppStoreContext({ ifcSaveCompute: browserWorker.compute, scanIfcForSave: browserWorker.scanIfcForSave });
  const browserActivation = await followActivation(store, browserWorker);
  const tracker = new RecoveryDeltaTracker();
  const documents = () => store.getState().getOpenDocumentPayloads().map(({ id, payload }) => recoverySourceDocument(id, payload, true));
  const serialize = async (source: ReturnType<typeof documents>[number]['source']) => {
    serialized++;
    return serializeRecoverySnapshot(source);
  };
  let ahead = false;
  const unregister = registerRecoveryFlush(async () => {
    assert.equal(ahead && serialized === 1, true, 'De momentopname van het andere tabblad begon vóór de herstelronde.');
    await runRecoveryTick(tracker, store.getState().activeDocumentId, documents(), serialize);
  }, documentId => {
    tracker.prefetchOrdinary(documentId, documents(), serialize);
    ahead = true;
  });
  try {
    store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
    store.getState().newDocument();
    await store.getState().openOpenedFile({ name: handle.name, content: '', bytes: file,
      ref: { kind: 'handle', handle: handle as unknown as FileSystemFileHandle } });
    await settledAfterOpen(store);
    const start = store.getState();
    const { activeDocumentId: id } = start;
    assert.equal(start.documents.length, 2);
    assert.equal(await browserActivation.proof(), true);
    const task = start.tasks.find(t => t.id === fixture.taskId)!;
    start.moveTask(task.id, task.parentId, 0);
    const expected = await prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), start.ifcSource!);
    let restored = false;
    atClose = async () => {
      assert.ok(staged);
      torn = true;
      try {
        const crash = await loadRecovery();
        assert.equal(crash.docs.length, 2);
        assert.equal(serialized, 1, 'Geen herhaalde serialisatie van het andere tabblad.');
        const doc = crash.docs.find(document => document.id === id)!;
        assert.equal(doc.ifcSource?.pendingSha256, expected.sha256);
        const recovered = await readRecoveryDocument(doc, crash.archives, true);
        assert.equal(recovered.sourceRestored ?? false, false);
        assert.equal(recovered.tasks.find(t => t.id === task.parentId)?.childIds[0], task.id);
        restored = true;
      } finally { torn = false; }
    };
    assert.equal(await store.getState().saveFileForDocument(id), true);
    assert.equal(restored, true);
    assert.equal(store.getState().ifcSource?.renameProof?.checked, 'task-structure');
    assert.equal(file.byteLength, expected.bytes.byteLength);
    assert.equal(file.some((byte, position) => byte !== expected.bytes[position]), false);
    console.log('OK browservervanging: twee snapshots duurzaam vóór close, met herstel bij een afgeknot doel');
  } finally { unregister(); browserActivation.stop(); browserWorker.dispose(); await clearRecovery(); }
}

checkVoltooid();
