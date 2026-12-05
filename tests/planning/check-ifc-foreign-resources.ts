import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkVoltooid } from './checkKit';
import { loadStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { InProcessWorker } from './inProcessSaveWorker';
import { installNodeFileIpc } from './nodeFileIpc';
import { followActivation } from './openingActivation';

const reseed = installDeterminism();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const { generateBenchmarkProject } = await import('@/services/benchmark/generateProject');
const { CPMSolver } = await import('@/engine/scheduler/CPMSolver');
const { solveOptionsFor } = await import('@/engine/scheduler/solveInput');
const { expandSummaryRelations } = await import('@/engine/scheduler/expandSummaryRelations');
const { applyCpmResult } = await import('@/engine/scheduler/applyCpmResult');
const { writeIFCWithChoices } = await import('@/services/ifc/ifcWriter');
const { nativeRenameIndex } = await import('@/services/ifc/foreign/mergeNativeRename');
const { placedPlanningInOrder, prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
const { provenOracleRefusal } = await import('./provenOracle');
const { taskSaveIntent } = await import('@/services/ifc/foreign/mergeEditIntent');
const { writeVerifiedResources } = await import('@/services/ifc/foreign/mergeResourceVerification');
const { readIfcBytes } = await import('@/services/ifc/foreign/ifcBytesRoute');
const { scanForeignStep } = await import('@/services/ifc/foreign/oldOwnHeader');
const { stepIndexData } = await import('@/services/ifc/foreign/stepScanner');
const { replaceRefsOutsideText } = await import('@/services/ifc/foreign/lossCheck');
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { registerRecoveryFlush } = await import('@/services/recovery/recoveryFlush');
const { RecoveryDeltaTracker } = await import('@/services/recovery/recoveryDelta');
const { runRecoveryTick, serializeRecoverySnapshot } = await import('@/services/recovery/recoverySnapshot');
const { loadRecovery } = await import('@/services/recovery/recoveryStore');
const { recoverySourceDocument } = await import('@/state/recoverySourceDocument');
const { readRecoveryDocument } = await import('@/state/readRecoveryDocument');

const encode = new TextEncoder(), decode = new TextDecoder();
const data = generateBenchmarkProject(100, { seed: 0x5eed });
const costResource = { id: 'toets-kosten', name: 'Toetskosten', description: '', type: 'COST', maxUnits: 1 } as const;
const unusedResource = { id: 'toets-los', name: 'Toetsmachine', description: '', type: 'EQUIPMENT', maxUnits: 2 } as const;
data.resources.push(costResource, unusedResource);
data.assignments.push({ id: 'toets-toewijzing', taskId: 'bm-leaf-1', resourceId: costResource.id, unitsPerDay: 1, costAmount: 25 });
const solved = new CPMSolver(data.tasks.filter(task => task.childIds.length === 0),
  expandSummaryRelations(data.tasks, data.sequences).sequences, data.calendar, [data.calendar], solveOptionsFor(data.project)).solve();
applyCpmResult(data.tasks, solved, { projectCalendar: data.calendar, calendars: [data.calendar] });
const date = new Date();
const native = writeIFCWithChoices(data, new Date(date.getTime() - 3_600_000)).content;
const stepTask = /^#(\d+)=IFCTASK\(/m.exec(native)![1];
const stepResource = /^#(\d+)=IFC[A-Z]+RESOURCE\(/m.exec(native)![1];
const relation = `#190000=IFCRELASSIGNSTORESOURCE('0000000000000000190000',$,'Vreemde koppeling',$,(#${stepTask}),$,#${stepResource});\n`;
const bytes = encode.encode(native.replace(/ENDSEC;\nEND-ISO/, relation + 'ENDSEC;\nEND-ISO'));

for (const scenario of ['resource-tarief', 'resource-nieuw', 'resource-wissen', 'toewijzing-tarief', 'toewijzing-nieuw',
  'toewijzing-wissen', 'toewijzing-verplaatsen', 'toewijzing-contour'] as const) {
  reseed(804);
  const { store } = createAppStoreContext();
  store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  await store.getState().openOpenedFile({ name: 'resources.ifc', content: '', bytes, ref: null });
  const before = store.getState(), source = before.ifcSource!;
  const cached = nativeRenameIndex(source);
  assert.ok(cached, scenario);
  const cost = before.resources.find(resource => resource.name === costResource.name)!;
  const unused = before.resources.find(resource => resource.name === unusedResource.name)!;
  const assignedCost = before.assignments.find(assignment => assignment.resourceId === cost.id)!;
  const linked = before.resources.find(resource => source.stepIds['res:' + resource.id] === Number(stepResource))!;
  if (scenario === 'resource-tarief') before.updateResource(linked.id, { costPerHour: 91.25 });
  else if (scenario === 'resource-nieuw') before.addResource({ name: 'Toegevoegde machine', description: '', type: 'EQUIPMENT', maxUnits: 2 });
  else if (scenario === 'resource-wissen') before.removeResource(unused.id);
  else if (scenario === 'toewijzing-tarief') before.setAssignmentCost(assignedCost.id, 49.75);
  else if (scenario === 'toewijzing-nieuw') before.assignResource('bm-leaf-2', cost.id, 1, undefined, 31.5);
  else if (scenario === 'toewijzing-wissen') before.unassignResource(assignedCost.id);
  else if (scenario === 'toewijzing-verplaatsen') assert.ok(before.moveAssignment(assignedCost.id, 'bm-leaf-2'));
  else {
    const assignment = before.assignments.find(item => item.resourceId !== cost.id)!;
    before.updateAssignment(assignment.id, { curve: 'FRONT_LOADED' });
  }
  const input = buildWriteIFCInput(store.getState(), 'merge'), opened = source.opened!;
  const intent = taskSaveIntent(opened, input);
  assert.equal(intent?.kind, 'resources', scenario);
  if (intent?.kind !== 'resources') throw new Error(scenario);
  const guarded = await prepareIfcWrite(input, source);
  const proven = { ...source, renameProof: { version: 1, sha256: source.sha256, checked: 'full' } } as const;
  if (scenario === 'toewijzing-nieuw') {
    const invalid = { ...cached, recoveryPlan: { ...cached.recoveryPlan!, owner: 190000 } };
    assert.ok((await writeVerifiedResources(proven, invalid, intent.edit, date)) === undefined,
      'Een uitgegeven verwijzing naar het behouden vreemde record wordt geweigerd.');
  }
  const fast = await writeVerifiedResources(proven, cached, intent.edit, date);
  assert.equal(fast?.prepared.source.renameProof?.checked, 'resources', scenario);
  const refusal = await provenOracleRefusal(proven, fast!.prepared);
  assert.equal(refusal, undefined, `${scenario}: de opslagproef met de directe vergelijking: ${refusal}`);
  const actual = fast!.prepared.bytes, expected = guarded.bytes;
  const actualIndex = scanForeignStep(actual), expectedIndex = scanForeignStep(expected);
  if (scenario === 'toewijzing-tarief') {
    const written = decode.decode(actual);
    assert.equal(written.split('49.75').length, 2);
    const omitted = encode.encode(written.replace('49.75', '25'));
    assert.equal(placedPlanningInOrder(actualIndex, input, fast!.prepared.source.stepIds), true);
    assert.equal(await provenOracleRefusal(proven, fast!.prepared), undefined);
    assert.ok(await provenOracleRefusal(proven, fast!.prepared, omitted),
      'Het oude toewijzingstarief gaat niet door de opslagproef van het resource-bewijs.');
  }
  assert.equal(actualIndex.count, expectedIndex.count, scenario);
  const assignmentHelpers = new Set([...fast!.index.taskStructure!.emitted].flatMap(([role, id]) =>
    /^(?:_asgn_|_pset_asgn_|_rel_asgn_|_ps_tp_|_pset_tp_|_rel_tp_)/.test(role) && typeof id === 'number' ? [id] : []));
  const remap = new Map<number, string>();
  for (let part = 0; part < actualIndex.count; part++) {
    const id = Number(actualIndex.id(part)), target = expectedIndex.id(part);
    if (!actualIndex.isEntity(part) || actualIndex.id(part) === target) continue;
    assert.ok(assignmentHelpers.has(id) && fast!.prepared.source.classes[part] === 1,
      `${scenario}: alleen een eigen hulprij van een toewijzing mag een ander STEP-nummer krijgen (#${id}, #${target}).`);
    remap.set(id, '#' + target);
  }
  const normalized = remap.size ? replaceRefsOutsideText(decode.decode(actual), id => remap.get(id)) : decode.decode(actual);
  if (scenario !== 'toewijzing-wissen' && scenario !== 'toewijzing-verplaatsen') assert.equal(remap.size, 0, scenario);
  const oracle = decode.decode(expected);
  const difference = [...normalized].findIndex((character, position) => character !== oracle[position]);
  assert.ok(normalized === oracle, `${scenario} afwijking ${difference} ${JSON.stringify([
    normalized.slice(difference - 25, difference + 110), oracle.slice(difference - 25, difference + 110),
  ])}`);
  assert.ok(decode.decode(actual).includes(relation.trim()));
  const reopened = await readIfcBytes(actual), guardedReopened = await readIfcBytes(expected);
  assert.deepEqual(reopened.resources, guardedReopened.resources);
  assert.deepEqual(reopened.assignments.map(({ id: _id, ...value }) => value),
    guardedReopened.assignments.map(({ id: _id, ...value }) => value));
  assert.deepEqual(fast!.prepared.source.stepIds, guarded.source.stepIds);
  const scanned = stepIndexData(actualIndex), placed = fast!.index.data;
  for (const key of ['kind', 'start', 'end', 'entStart', 'idNum', 'outOff', 'outTarget', 'outArg', 'inOff', 'inSource', 'inArg'] as const) {
    assert.deepEqual(placed[key], scanned[key], `${scenario} indexveld ${key}`);
  }
  console.log(`OK resources ${scenario}: STEP-uitvoer, inhoud, identiteiten en topologie gelijk; ${remap.size} hernummerde hulprijen`);
}

const directory = mkdtempSync(join(tmpdir(), 'ops-ifc-resources-'));
const filepath = join(directory, 'resources.ifc');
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
const { store } = createAppStoreContext({ ifcSaveCompute: worker.compute, scanIfcForSave: worker.scanIfcForSave });
const activation = await followActivation(store, worker);
const tracker = new RecoveryDeltaTracker();
let serialized = 0;
const unregister = registerRecoveryFlush(async () => {
  const state = store.getState();
  await runRecoveryTick(tracker, state.activeDocumentId, state.getOpenDocumentPayloads().map(({ id, payload }) =>
    recoverySourceDocument(id, payload, true)), async source => { serialized++; return serializeRecoverySnapshot(source); });
});
try {
  writeFileSync(filepath, bytes);
  store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  await store.getState().openOpenedFile({ name: 'resources.ifc', content: '', bytes, ref: { kind: 'path', path: filepath } });
  const start = store.getState(), document = start.activeDocumentId, source = start.ifcSource!;
  assert.ok(await activation.proof());
  const cost = start.resources.find(resource => resource.name === costResource.name)!;
  const assignment = start.assignments.find(item => item.resourceId === cost.id)!;
  start.setAssignmentCost(assignment.id, 72.25);
  const state = store.getState(), guarded = await prepareIfcWrite(buildWriteIFCInput(state, 'merge'), source);
  let recovered = false, failure: unknown;
  internals.invoke = async (...args) => {
    if (args[0] !== 'place_file_exclusive' || recovered) return invoke(...args);
    try {
      const saved = await loadRecovery();
      const doc = saved.docs.find(d => d.id === document)!;
      assert.equal(doc.ifcSource?.pendingSha256, guarded.sha256);
      writeFileSync(filepath, bytes.subarray(0, 511));
      try {
        const restored = await readRecoveryDocument(doc, saved.archives, true);
        assert.equal(restored.assignments.find(item => item.resourceId === cost.id)?.costAmount, 72.25);
        assert.equal(restored.filePath, null);
      } finally { writeFileSync(filepath, bytes); }
      recovered = true;
      return await invoke(...args);
    } catch (error) { failure = error; throw error; }
  };
  await store.getState().saveFile();
  if (failure) throw failure;
  assert.ok(recovered && port.requests.some(request => 'resources' in request));
  assert.equal(store.getState().ifcSource?.renameProof?.checked, 'resources');
  assert.equal(store.getState().isDirty, false);
  assert.equal(serialized, 0);
  assert.equal(new Uint8Array(readFileSync(filepath)).some((byte, i) => byte !== guarded.bytes[i]), false);
  store.getState().updateResource(cost.id, { name: 'Bewaarde kosten' });
  await store.getState().saveFile();
  assert.equal(store.getState().ifcSource?.renameProof?.checked, 'resources');
  assert.equal((await readIfcBytes(new Uint8Array(readFileSync(filepath)))).resources.find(item => item.id === cost.id)?.name, 'Bewaarde kosten');
  const anchor = store.getState().tasks.find(t => !t.childIds.length)!;
  store.getState().addTask({ name: 'Bewaakte tussenstap', position: { anchorId: anchor.id, where: 'below' } });
  store.getState().setProject({ name: 'Bewaakte tussenstap' });
  InProcessWorker.bareCandidates = true;
  await store.getState().saveFile();
  InProcessWorker.bareCandidates = false;
  assert.equal(store.getState().ifcSource?.renameProof?.checked, 'full');
  store.getState().updateResource(cost.id, { name: 'Na de bewaakte opslag' });
  const asked = requestKinds().length;
  await store.getState().saveFile();
  assert.deepEqual(requestKinds().slice(asked), ['job'],
    'Een bewijs zonder structuurindeling stuurt alleen de bewaakte samenvoeging, zonder resources-verzoek.');
  assert.equal(store.getState().ifcSource?.renameProof?.checked, 'full');
  assert.equal((await readIfcBytes(new Uint8Array(readFileSync(filepath)))).resources.find(item => item.id === cost.id)?.name, 'Na de bewaakte opslag');
  console.log('OK resources worker: twee bewezen opslagacties en herstel met een afgeknot doel, daarna direct bewaakt zonder structuurindeling');
} finally {
  internals.invoke = invoke;
  unregister();
  activation.stop();
  worker.dispose();
  ipc.dispose();
  rmSync(directory, { force: true, recursive: true });
}

checkVoltooid();
