import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkVoltooid } from './checkKit';
import { loadStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { InProcessWorker } from './inProcessSaveWorker';
import { installNodeFileIpc } from './nodeFileIpc';
import { followActivation } from './openingActivation';
import type { ResourceAssignment } from '@/types/resource';
import { costResource, resourceFixture, unusedResource } from './ifcResourceFixture';
import { settledAfterOpen } from './scanNaOpenen';

const reseed = installDeterminism();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const { nativeRenameIndex } = await import('@/services/ifc/foreign/mergeNativeRename');
const { placedPlanningInOrder, prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
const { provenOracleRefusal } = await import('./provenOracle');
const { taskSaveIntent } = await import('@/services/ifc/foreign/mergeEditIntent');
const { writeVerifiedResources } = await import('@/services/ifc/foreign/mergeResourceVerification');
const { readIfcBytes } = await import('@/services/ifc/foreign/ifcBytesRoute');
const { scanForeignStep } = await import('@/services/ifc/foreign/oldOwnHeader');
const { MAX_STEP_ID, stepIndexData } = await import('@/services/ifc/foreign/stepScanner');
const { replaceRefsOutsideText } = await import('@/services/ifc/foreign/lossCheck');
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { registerRecoveryFlush } = await import('@/services/recovery/recoveryFlush');
const { RecoveryDeltaTracker } = await import('@/services/recovery/recoveryDelta');
const { runRecoveryTick, serializeRecoverySnapshot } = await import('@/services/recovery/recoverySnapshot');
const { loadRecovery } = await import('@/services/recovery/recoveryStore');
const { recoverySourceDocument } = await import('@/state/recoverySourceDocument');
const { readRecoveryDocument } = await import('@/state/readRecoveryDocument');

const encode = new TextEncoder(), decode = new TextDecoder();
const { bytes, relation, date, stepResource } = await resourceFixture(190000);
const ownedHigh = (index: ReturnType<typeof scanForeignStep>, ownedEnd: number) => {
  let high = 0;
  for (let part = 0; part < index.count; part++) {
    if (index.isEntity(part) && index.entityStart(part) < ownedEnd) high = Math.max(high, Number(index.id(part)));
  }
  return high;
};

for (const scenario of ['resource-tarief', 'resource-eerste-tarief', 'resource-stappen', 'resource-nieuw', 'resource-wissen',
  'toewijzing-tarief', 'toewijzing-nieuw', 'toewijzing-wissen', 'toewijzing-verplaatsen', 'toewijzing-contour', 'toewijzing-uniform'] as const) {
  reseed(804);
  const { store } = createAppStoreContext();
  store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  await store.getState().openOpenedFile({ name: 'resources.ifc', content: '', bytes, ref: null });
  await settledAfterOpen(store);
  const before = store.getState(), source = before.ifcSource!;
  const cached = nativeRenameIndex(source);
  assert.ok(cached, scenario);
  const cost = before.resources.find(resource => resource.name === costResource.name)!;
  const unused = before.resources.find(resource => resource.name === unusedResource.name)!;
  const assignedCost = before.assignments.find(assignment => assignment.resourceId === cost.id)!;
  const linked = before.resources.find(resource => source.stepIds['res:' + resource.id] === Number(stepResource))!;
  const loaded = before.assignments.find(item => item.curve === 'FRONT_LOADED')!;
  if (scenario === 'resource-tarief') before.updateResource(linked.id, { costPerHour: 91.25 });
  else if (scenario === 'resource-eerste-tarief') before.updateResource(unused.id, { costPerHour: 61.5 });
  else if (scenario === 'resource-stappen') before.updateResource(linked.id, { availabilitySteps: [{ from: '2027-03-01', maxUnits: 2 }, { from: '2027-01-04', maxUnits: 3 }] });
  else if (scenario === 'resource-nieuw') before.addResource({ name: 'Toegevoegde machine', description: '', type: 'EQUIPMENT', maxUnits: 2 });
  else if (scenario === 'resource-wissen') before.removeResource(unused.id);
  else if (scenario === 'toewijzing-tarief') before.setAssignmentCost(assignedCost.id, 49.75);
  else if (scenario === 'toewijzing-nieuw') before.assignResource('bm-leaf-2', cost.id, 1, undefined, 31.5);
  else if (scenario === 'toewijzing-wissen') before.unassignResource(assignedCost.id);
  else if (scenario === 'toewijzing-verplaatsen') assert.ok(before.moveAssignment(assignedCost.id, 'bm-leaf-2'));
  else if (scenario === 'toewijzing-contour') before.updateAssignment(loaded.id, { curve: 'BACK_LOADED' });
  else before.updateAssignment(loaded.id, { curve: 'UNIFORM' });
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
  if (scenario === 'resource-eerste-tarief') {
    const sourceIndex = scanForeignStep(bytes);
    const row = (index: typeof sourceIndex, content: Uint8Array, id: unknown) => {
      assert.ok(typeof id === 'number');
      const part = index.chunkOf(id);
      return { guid: index.globalId(part), text: decode.decode(content.subarray(index.entityStart(part), index.end(part))) };
    };
    for (const role of ['_pset_res_' + unused.id, '_rel_res_' + unused.id]) {
      const was = row(sourceIndex, bytes, cached.taskStructure!.emitted.get(role));
      const now = row(actualIndex, actual, fast!.index.taskStructure!.emitted.get(role));
      assert.equal(now.guid, was.guid, `${role}: de eigen property set van de resource houdt zijn GlobalId.`);
      if (role.startsWith('_pset')) assert.notEqual(now.text, was.text);
    }
  }
  const plan = fast!.prepared.recoveryPlan!;
  assert.ok(plan.nextId > ownedHigh(actualIndex, plan.ownedEnd) && plan.nextId + 3 <= MAX_STEP_ID, `${scenario}: herstelmarkering na de eigen rijen`);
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
  if (scenario === 'resource-eerste-tarief') assert.equal(reopened.resources.find(item => item.name === unusedResource.name)?.costPerHour, 61.5);
  if (scenario === 'toewijzing-uniform') assert.equal(reopened.assignments.some(item => item.curve === 'FRONT_LOADED'), false);
  assert.deepEqual(reopened.assignments.map(({ id: _id, ...value }) => value),
    guardedReopened.assignments.map(({ id: _id, ...value }) => value));
  assert.deepEqual(fast!.prepared.source.stepIds, guarded.source.stepIds);
  const scanned = stepIndexData(actualIndex), placed = fast!.index.data;
  for (const key of ['kind', 'start', 'end', 'entStart', 'idNum', 'outOff', 'outTarget', 'outArg', 'inOff', 'inSource', 'inArg'] as const) {
    assert.deepEqual(placed[key], scanned[key], `${scenario} indexveld ${key}`);
  }
  console.log(`OK resources ${scenario}: STEP-uitvoer, inhoud, identiteiten en topologie gelijk; ${remap.size} hernummerde hulprijen`);
}

async function saveWithRecovery(content: Uint8Array, foreign: string, stepResource: string, further: boolean, edit: 'toewijzing' | 'tarief') {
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
    writeFileSync(filepath, content);
    store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
    await store.getState().openOpenedFile({ name: 'resources.ifc', content: '', bytes: content, ref: { kind: 'path', path: filepath } });
    await settledAfterOpen(store);
    const start = store.getState(), document = start.activeDocumentId, source = start.ifcSource!;
    assert.ok(await activation.proof());
    const cost = start.resources.find(resource => resource.name === costResource.name)!;
    const assignment = start.assignments.find(item => item.resourceId === cost.id)!;
    const linked = start.resources.find(resource => source.stepIds['res:' + resource.id] === Number(stepResource))!;
    assert.ok(linked.costPerHour !== undefined && linked.costPerHour !== 91.25);
    const edited = (value: { assignments: readonly { resourceId: string; costAmount?: number }[]; resources: readonly { id: string; costPerHour?: number }[] }) =>
      edit === 'toewijzing' ? value.assignments.find(item => item.resourceId === cost.id)?.costAmount : value.resources.find(item => item.id === linked.id)?.costPerHour;
    const wanted = edit === 'toewijzing' ? 72.25 : 91.25;
    if (edit === 'toewijzing') start.setAssignmentCost(assignment.id, 72.25);
    else start.updateResource(linked.id, { costPerHour: 91.25 });
    const guarded = further ? await prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), source) : undefined;
    let recovered = false, failure: unknown, pending: string | undefined;
    internals.invoke = async (...args) => {
      if (args[0] !== 'place_file_exclusive' || recovered) return invoke(...args);
      try {
        const saved = await loadRecovery();
        const doc = saved.docs.find(d => d.id === document)!;
        pending = doc.ifcSource?.pendingSha256;
        if (guarded) assert.equal(pending, guarded.sha256);
        writeFileSync(filepath, content.subarray(0, 511));
        try {
          const restored = await readRecoveryDocument(doc, saved.archives, true);
          assert.equal(edited(restored), wanted);
          assert.equal(restored.filePath, null);
        } finally { writeFileSync(filepath, content); }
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
    const written = new Uint8Array(readFileSync(filepath));
    assert.equal(createHash('sha256').update(written).digest('hex'), pending);
    if (guarded) assert.equal(written.length === guarded.bytes.length && !written.some((byte, i) => byte !== guarded.bytes[i]), true);
    assert.ok(decode.decode(written).includes(foreign.trim()));
    assert.equal(edited(await readIfcBytes(written)), wanted);
    if (!further) return;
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
  } finally {
    internals.invoke = invoke;
    unregister();
    activation.stop();
    worker.dispose();
    ipc.dispose();
    rmSync(directory, { force: true, recursive: true });
  }
}

async function provenStore(content: Uint8Array, run: (route: {
  store: ReturnType<typeof createAppStoreContext>['store'];
  save: () => Promise<{ requests: (string | undefined)[]; reopened: Awaited<ReturnType<typeof readIfcBytes>> }>;
}) => Promise<void>) {
  const directory = mkdtempSync(join(tmpdir(), 'ops-ifc-resources-'));
  const filepath = join(directory, 'resources.ifc');
  const ipc = installNodeFileIpc({ appDataDir: directory });
  const ports: InProcessWorker[] = [];
  const worker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => {
    const instance = new InProcessWorker();
    ports.push(instance);
    return instance;
  } });
  const requestKinds = () => ports.flatMap(p => p.requests.map(request => Object.keys(request).find(key => key !== 'id')));
  const { store } = createAppStoreContext({ ifcSaveCompute: worker.compute, scanIfcForSave: worker.scanIfcForSave });
  const activation = await followActivation(store, worker);
  const tracker = new RecoveryDeltaTracker();
  const unregister = registerRecoveryFlush(async () => {
    const state = store.getState();
    await runRecoveryTick(tracker, state.activeDocumentId, state.getOpenDocumentPayloads().map(({ id, payload }) =>
      recoverySourceDocument(id, payload, true)), async source => serializeRecoverySnapshot(source));
  });
  try {
    writeFileSync(filepath, content);
    store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
    await store.getState().openOpenedFile({ name: 'resources.ifc', content: '', bytes: content, ref: { kind: 'path', path: filepath } });
    await settledAfterOpen(store);
    assert.ok(await activation.proof());
    await run({ store, save: async () => {
      const asked = requestKinds().length;
      await store.getState().saveFile();
      assert.equal(store.getState().isDirty, false);
      return { requests: requestKinds().slice(asked),
        reopened: await readIfcBytes(new Uint8Array(readFileSync(filepath))) };
    } });
  } finally {
    unregister();
    activation.stop();
    worker.dispose();
    ipc.dispose();
    rmSync(directory, { force: true, recursive: true });
  }
}

const persisted = (value: { assignments: readonly ResourceAssignment[] }) =>
  value.assignments.map(({ taskId, resourceId, unitsPerDay, costAmount, curve }) => ({ taskId, resourceId, unitsPerDay, costAmount, curve: curve ?? 'UNIFORM' }));
const grouped = (assignments: readonly ResourceAssignment[]) => {
  const byTask = new Map<string, ResourceAssignment[]>();
  for (const item of assignments) {
    const group = byTask.get(item.taskId);
    if (group) group.push(item);
    else byTask.set(item.taskId, [item]);
  }
  return [...byTask.values()].flat();
};
const resourceOrder = (value: { tasks: readonly { id: string; resourceIds: readonly string[] }[] }) =>
  Object.fromEntries(value.tasks.filter(task => task.resourceIds.length).map(task => [task.id, task.resourceIds]));

reseed(804);
await provenStore(bytes, async ({ store, save }) => {
  const start = store.getState();
  const counts = new Map<string, number>();
  for (const item of start.assignments) counts.set(item.taskId, (counts.get(item.taskId) ?? 0) + 1);
  const only = start.assignments.find(item => counts.get(item.taskId) === 1)!;
  store.getState().unassignResource(only.id);
  const removed = await save();
  assert.deepEqual(removed.requests, ['resources']);
  assert.equal(store.getState().ifcSource?.renameProof?.checked, 'resources');
  assert.equal(removed.reopened.assignments.some(item => item.taskId === only.taskId), false);
  store.getState().assignResource(only.taskId, only.resourceId, only.unitsPerDay, only.curve, only.costAmount);
  const restored = await save();
  assert.deepEqual(restored.requests, ['resources'], 'Dezelfde resource opnieuw toewijzen na een bewezen verwijdering blijft op het resource-bewijs.');
  assert.equal(store.getState().ifcSource?.renameProof?.checked, 'resources');
  assert.deepEqual(persisted(restored.reopened), persisted({ assignments: grouped(store.getState().assignments) }));
});
console.log('OK resources opnieuw toewijzen: de enige toewijzing van een taak bewezen gewist en daarna bewezen teruggezet');

reseed(804);
await provenStore(bytes, async ({ store, save }) => {
  const leaves = store.getState().tasks.filter(task => !task.childIds.length && !task.isMilestone).map(task => task.id);
  const labour = store.getState().resources.filter(resource => resource.type !== 'COST');
  let state = 0x1560;
  const pick = (n: number) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return state % n;
  };
  let rounds = 0, moves = 0, middle = 0, undone = 0, inside = 0;
  const move = () => {
    const { assignments } = store.getState();
    const item = assignments[pick(assignments.length)];
    const free = leaves.filter(id => !assignments.some(value => value.taskId === id && value.resourceId === item.resourceId));
    const from = assignments.indexOf(item);
    assert.ok(store.getState().moveAssignment(item.id, free[pick(free.length)]));
    const to = store.getState().assignments.findIndex(value => value.id === item.id);
    if (to !== from && to < assignments.length - 1) middle++;
    moves++;
  };
  const undo = () => {
    const known = new Set(store.getState().assignments.map(value => value.id));
    store.getState().undo();
    const now = store.getState().assignments;
    if (now.some((value, i) => !known.has(value.id) && now.slice(i + 1).some(next => next.taskId === value.taskId))) inside++;
    undone++;
  };
  const edit = () => {
    const { assignments } = store.getState();
    const item = assignments[pick(assignments.length)], op = pick(5);
    if (op === 0) move();
    else if (op === 1 && assignments.length > 4) store.getState().unassignResource(item.id);
    else if (op === 2) store.getState().assignResource(pick(2) ? item.taskId : leaves[pick(leaves.length)], labour[pick(labour.length)].id, 0.5 + pick(4) / 2);
    else if (op === 3) store.getState().updateAssignment(item.id, { unitsPerDay: 0.25 + pick(8) / 4 });
    else undo();
  };
  for (let round = 0; round < 100; round++) {
    const before = JSON.stringify(store.getState().assignments);
    const phase = round % 4;
    if (phase === 0) move();
    else if (phase === 1) {
      const { assignments } = store.getState();
      const inner = assignments.filter((value, i) => assignments.slice(i + 1).some(next => next.taskId === value.taskId));
      if (inner.length) store.getState().unassignResource(inner[pick(inner.length)].id);
    } else {
      if (phase === 2) undo();
      for (let step = phase === 2 ? pick(3) : 1 + pick(4); step > 0; step--) edit();
    }
    if (JSON.stringify(store.getState().assignments) === before) continue;
    const { requests, reopened } = await save();
    assert.deepEqual(requests, ['resources'], `ronde ${round}: de opslag gaat over het resource-bewijs`);
    assert.equal(store.getState().ifcSource?.renameProof?.checked, 'resources', `ronde ${round}`);
    const now = store.getState();
    assert.deepEqual(persisted(reopened), persisted({ assignments: grouped(now.assignments) }), `ronde ${round}: de toewijzingen komen in de volgorde van de planner terug`);
    assert.deepEqual(resourceOrder(reopened), resourceOrder(now), `ronde ${round}: de resourcevolgorde per taak komt terug`);
    rounds++;
  }
  assert.ok(rounds > 85 && moves > 30 && middle > 10 && undone > 25 && inside > 15, `${rounds} ${moves} ${middle} ${undone} ${inside}`);
  console.log(`OK resources volgorde: ${rounds} willekeurige bewerkingen bewezen opgeslagen en heropend in de volgorde van de planner, ${moves} verplaatsingen waarvan ${middle} midden in de lijst, ${undone} keer ongedaan gemaakt waarvan ${inside} keer een toewijzing terug vóór een andere van dezelfde taak`);
});

await saveWithRecovery(bytes, relation, stepResource, true, 'toewijzing');
console.log('OK resources worker: twee bewezen opslagacties en herstel met een afgeknot doel, daarna direct bewaakt zonder structuurindeling');
const highest = await resourceFixture(MAX_STEP_ID);
for (const edit of ['toewijzing', 'tarief'] as const) {
  await saveWithRecovery(highest.bytes, highest.relation, highest.stepResource, false, edit);
  console.log(`OK resources worker: ${edit} bewezen opgeslagen en hersteld met een vreemd STEP-nummer #${MAX_STEP_ID}, de vreemde rij bytegelijk`);
}

checkVoltooid();
