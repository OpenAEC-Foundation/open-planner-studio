import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkVoltooid } from './checkKit';
import { installDeterminism } from './ifcPariteitKern';
import { loadStore } from './ifcAppRoute';
import { mergeProblems } from './ifcMergeKern';
import { InProcessWorker } from './inProcessSaveWorker';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import type { RenameIndex } from '@/services/ifc/foreign/mergeTaskNameVerification';
import type { StepIndex } from '@/services/ifc/foreign/stepScanner';

const reseed = installDeterminism();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const { generateBenchmarkProject } = await import('@/services/benchmark/generateProject');
const { writeIFCWithChoices } = await import('@/services/ifc/ifcWriter');
const { CPMSolver } = await import('@/engine/scheduler/CPMSolver');
const { solveOptionsFor } = await import('@/engine/scheduler/solveInput');
const { expandSummaryRelations } = await import('@/engine/scheduler/expandSummaryRelations');
const { applyCpmResult } = await import('@/engine/scheduler/applyCpmResult');
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { readIfcBytes } = await import('@/services/ifc/foreign/ifcBytesRoute');
const { mergeIdPlan, prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
const { replaceRefsOutsideText } = await import('@/services/ifc/foreign/lossCheck');
const { taskSaveIntent, describeIfcEdits } = await import('@/services/ifc/foreign/mergeEditIntent');
const { verifyNormalizedOwnedProjection } = await import('@/services/ifc/foreign/mergeNativeRename');
const { writeVerifiedRelations } = await import('@/services/ifc/foreign/mergeRelationVerification');
const { renameIndex } = await import('@/services/ifc/foreign/mergeTaskNameVerification');
const { placeVerifiedOwnedRows, projectOwnedInput } = await import('@/services/ifc/foreign/mergeTaskStructureVerification');
const { registerRecoveryFlush } = await import('@/services/recovery/recoveryFlush');
const { confirmRecordedPending, replaceWithRecoveryPending, serializeWithReplacementPlan } = await import('@/services/recovery/recoveryPendingSource');
const { runProjectFileWrite } = await import('@/services/fileAccess/writeCoordinator');

const fixture = new URL('../fixtures/ifc-foreign/model-ifc4.ifc', import.meta.url);
const model = readFileSync(fixture, 'utf8').replace(/\r?\n/g, '\r\n');
const modelProject = /^#(\d+)=IFCPROJECT\(/m.exec(model)![1];
const offset = Math.max(...[...model.matchAll(/^#(\d+)=/gm)].map(([, id]) => Number(id)));
const prefix = model.slice(0, model.lastIndexOf('ENDSEC;'));
const input = generateBenchmarkProject(100, { seed: 0x5eed });
input.project.ifcSchema = 'IFC4';
const solved = new CPMSolver(input.tasks.filter(task => task.childIds.length === 0),
  expandSummaryRelations(input.tasks, input.sequences).sequences, input.calendar, [input.calendar], solveOptionsFor(input.project)).solve();
applyCpmResult(input.tasks, solved, { projectCalendar: input.calendar, calendars: [input.calendar] });
const planning = writeIFCWithChoices(input, new Date('2026-01-05T00:00:01Z')).content;
const planningProject = Number(/^#(\d+)=IFCPROJECT\(/m.exec(planning)![1]);
const rows = planning.slice(planning.indexOf('DATA;\n') + 6, planning.lastIndexOf('ENDSEC;')).trimEnd().split('\n')
  .filter(row => !row.startsWith('#' + planningProject + '='))
  .map(row => replaceRefsOutsideText(row, id => '#' + (id === planningProject ? modelProject : offset + id)));
const bytes = new TextEncoder().encode(prefix + rows.join('\r\n') + '\r\n' + model.slice(model.lastIndexOf('ENDSEC;')));

for (const action of ['duur en F5', 'verplaatsen', 'toevoegen', 'relatievertraging'] as const) {
  reseed(804);
  const port = new InProcessWorker();
  const worker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => port });
  try {
    const { store } = createAppStoreContext({ ifcSaveCompute: worker.compute, scanIfcForSave: worker.scanIfcForSave });
    store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
    await store.getState().openOpenedFile({ name: 'gebouwmodel.ifc', content: '', bytes, ref: null });
    const before = store.getState(), source = before.ifcSource!;
    assert.ok(source.buildingModel, 'Het gebouwmodel opent via de bytes-route');
    assert.ok(await worker.prepareRename!(before.activeDocumentId, source), 'O0 voor het gebouwmodel');
    const task = before.tasks.find(value => value.id === 'bm-leaf-0')!;
    let expected = 'task-structure';
    if (action === 'duur en F5') {
      before.updateTask(task.id, { time: { ...task.time, scheduleDuration: task.time.scheduleDuration + 2 } });
      store.getState().runCPM();
      expected = 'task-time';
    } else if (action === 'verplaatsen') before.moveTask(task.id, task.parentId, 3);
    else if (action === 'toevoegen') before.addTask({ name: 'Nieuwe modeltaak', parentId: task.parentId,
      position: { anchorId: task.id, where: 'below' } });
    else {
      const { id, lagDays } = before.sequences[0];
      assert.ok(before.updateSequence(id, { lagDays: (lagDays ?? 0) + 2 }));
      expected = 'relations';
    }
    const edited = buildWriteIFCInput(store.getState(), 'merge');
    assert.equal(taskSaveIntent(source.opened!, edited)?.kind, expected, JSON.stringify(describeIfcEdits(source.opened!, edited).map(edit => edit.path).slice(0, 15)));
    const guarded = await prepareIfcWrite(edited, source);
    const fast = await worker.compute({ kind: 'merge', input: edited, source, checkRename: true }, undefined, before.activeDocumentId);
    assert.equal(fast.prepared?.source.renameProof?.checked, expected, action);
    const saved = fast.prepared!.bytes;
    assert.deepEqual(mergeProblems(bytes, saved), [], action);
    assert.equal(new TextDecoder().decode(saved.subarray(0, Buffer.byteLength(prefix))), prefix, action);
    const reopened = await readIfcBytes(saved), oracle = await readIfcBytes(guarded.bytes);
    assert.deepEqual(reopened.tasks, oracle.tasks, action);
    assert.deepEqual(reopened.sequences, oracle.sequences, action);
    assert.equal(reopened.project.ifcSchema, 'IFC4', action);
    assert.deepEqual(fast.prepared?.source.chunkStarts, reopened.ifcSource?.chunkStarts, action);
    if (action === 'duur en F5' || action === 'toevoegen') {
      const state = store.getState(), document = state.activeDocumentId, candidate = fast.prepared!;
      assert.ok(candidate.recoveryPlan?.snapshot);
      let verified = false;
      let failed: unknown;
      const unregister = registerRecoveryFlush(async () => {
        try {
          const snapshot = await serializeWithReplacementPlan(document, state, async () => {
            throw new Error('De herstelplanning komt uit de voorbereide kandidaat');
          });
          const readback = await readIfcBytes(new TextEncoder().encode(snapshot.ifc));
          assert.ok(!readback.ifcSource?.buildingModel);
          assert.deepEqual(readback.tasks, reopened.tasks);
          assert.deepEqual(readback.sequences, reopened.sequences);
          confirmRecordedPending(id => id === document ? snapshot.pendingSha256 : undefined);
          verified = true;
        } catch (error) { failed = error; throw error; }
      });
      try {
        const result = await runProjectFileWrite(() => replaceWithRecoveryPending(document, candidate.sha256, {
          stageBeforeRecovery: true, replace: async ready => ready, commit: () => { assert.ok(verified); },
        }, { candidate, input: state }), () => assert.fail('Schrijfpoort bezet'));
        if (failed) throw failed;
        assert.equal(result, 'replaced');
      } finally { unregister(); }
    }
    if (action === 'toevoegen') {
      const verified: { candidate?: { source: IfcSource; index: StepIndex; certified: RenameIndex } } = {};
      await prepareIfcWrite(edited, source, undefined, undefined, {
        checkRename: true,
        verifiedRename: (out, index, classification) => {
          const next = out.source;
          const certified = verifyNormalizedOwnedProjection(next, index, classification,
            () => mergeIdPlan(index, classification, next.stepIds, edited.project.calendarId, next.bytes).plan);
          assert.ok(certified?.taskStructure);
          verified.candidate = { source: next, index, certified };
        },
      });
      assert.ok(verified.candidate);
      const { source: next, index, certified } = verified.candidate;
      const original = index.chunkOf(next.stepIds['task:' + task.id]);
      const args = index.argTokens(original)!.slice();
      args[1] = '#5';
      assert.equal(index.type(index.chunkOf(5)), 'IFCOWNERHISTORY');
      assert.notEqual(next.classes[index.chunkOf(5)], 1);
      const projection = projectOwnedInput(next, certified, certified.taskStructure!, index, edited,
        { properties: new Map(), taskIds: new Set() }, new Date())!;
      const id = Number(index.id(original));
      const rows = projection.rows.map(row => row === original || typeof row !== 'number' && row.id === id
        ? { id, line: '#' + id + '=IFCTASK(' + args.join(',') + ');' } : row);
      assert.ok(!await placeVerifiedOwnedRows(next, certified, index, edited, { ...projection, rows }, 'task-structure', false),
        'Een nieuw grensdoel mag niet worden ingevoegd');
    }
    console.log('OK modelopslag ' + action);
  } finally { worker.dispose(); }
}

const { store } = createAppStoreContext();
store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
await store.getState().openOpenedFile({ name: 'gebouwmodel.ifc', content: '', bytes, ref: null });
const unchanged = store.getState().ifcSource!, current = buildWriteIFCInput(store.getState(), 'merge');
const saved = await prepareIfcWrite(current, unchanged, undefined, undefined, { checkRename: true });
assert.equal(saved.source, unchanged);
const damaged = bytes.slice();
const wallName = new TextEncoder().encode('Wand A');
const found = Buffer.from(damaged).indexOf(wallName);
assert.ok(found >= 0);
damaged[found] = 66;
await assert.rejects(prepareIfcWrite(current, { ...unchanged, bytes: damaged }, undefined, undefined, { checkRename: true }),
  /andere vingerafdruk/);

const latinHeader = bytes.slice();
const headerByte = Buffer.from(latinHeader).indexOf('CoordinationView');
assert.ok(headerByte >= 0);
latinHeader[headerByte] = 233;
const latinPort = new InProcessWorker();
const latinWorker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => latinPort });
try {
  const { store: latinStore } = createAppStoreContext({ ifcSaveCompute: latinWorker.compute, scanIfcForSave: latinWorker.scanIfcForSave });
  latinStore.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
  await latinStore.getState().openOpenedFile({ name: 'gebouwmodel-latin1.ifc', content: '', bytes: latinHeader, ref: null });
  const state = latinStore.getState(), source = state.ifcSource!;
  assert.ok(await latinWorker.prepareRename!(state.activeDocumentId, source));
  const task = state.tasks.find(value => value.id === 'bm-leaf-0')!;
  state.addTask({ name: 'Taak met vreemde kop', parentId: task.parentId, position: { anchorId: task.id, where: 'below' } });
  const edited = buildWriteIFCInput(latinStore.getState(), 'merge');
  const result = await latinWorker.compute({ kind: 'merge', input: edited, source, checkRename: true }, undefined, state.activeDocumentId);
  assert.equal(result.prepared?.source.renameProof?.checked, 'task-structure');
  assert.ok(!result.prepared?.recoveryPlan, 'Een vreemde bestandskop mag de gewone herstelwriter niet vervangen');
  assert.equal(result.prepared?.bytes[headerByte], 233);
} finally { latinWorker.dispose(); }

const olderBytes = readFileSync(new URL('../fixtures/ifc-foreign/eigen-plus-model.ifc', import.meta.url));
await store.getState().openOpenedFile({ name: 'ouder-gebouwmodel.ifc', content: '', bytes: olderBytes, ref: null });
const older = store.getState().ifcSource!;
assert.ok(older.buildingModel && older.opened);
let checkLegacyRelation: (() => Promise<void>) | undefined;
await prepareIfcWrite(older.opened, older, undefined, undefined, {
  checkRename: true, prepareRenameBaseline: true,
  verifiedRename: (out, index, classification) => {
    const source = out.source;
    const input = source.opened!;
    const sequence = input.sequences.find(value => value.type === 'FINISH_START')!;
    const after = { ...input, sequences: input.sequences.map(value => value === sequence ? { ...value, type: 'START_START' as const } : value) };
    const intent = taskSaveIntent(input, after);
    assert.ok(intent?.kind === 'relations');
    assert.equal(verifyNormalizedOwnedProjection(source, index, classification,
      () => mergeIdPlan(index, classification, source.stepIds, input.project.calendarId, source.bytes).plan), undefined);
    const ready = renameIndex(index, classification, out.literalCalendarIds);
    checkLegacyRelation = async () => {
      const fast = await writeVerifiedRelations(source, ready, intent.edit);
      assert.equal(fast?.prepared.source.renameProof?.checked, 'relations', 'Een relatietype heeft geen volledige writerprojectie nodig');
      const reopened = await readIfcBytes(fast!.prepared.bytes);
      const oracle = await readIfcBytes((await prepareIfcWrite(after, source)).bytes);
      assert.deepEqual(reopened.sequences, oracle.sequences);
      assert.deepEqual(reopened.tasks, oracle.tasks);
      assert.deepEqual(mergeProblems(source.bytes, fast!.prepared.bytes), []);
    };
  },
});
assert.ok(checkLegacyRelation);
await checkLegacyRelation();

checkVoltooid();
