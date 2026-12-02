import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkVoltooid } from './checkKit';
import { installDeterminism } from './ifcPariteitKern';
import { loadStore } from './ifcAppRoute';
import { mergeProblems } from './ifcMergeKern';
import { InProcessWorker } from './inProcessSaveWorker';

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
const { prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
const { replaceRefsOutsideText } = await import('@/services/ifc/foreign/lossCheck');
const { taskSaveIntent, describeIfcEdits } = await import('@/services/ifc/foreign/mergeEditIntent');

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
    console.log('OK modelopslag ' + action);
  } finally { worker.dispose(); }
}

checkVoltooid();
