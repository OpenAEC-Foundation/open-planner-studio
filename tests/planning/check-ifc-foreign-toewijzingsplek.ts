import assert from 'node:assert/strict';
import { loadStore, openInStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';
import { mergeProblems, openForeign } from './ifcMergeKern';

const reseed = installDeterminism();
const { buildWriteIFCInput } = await loadStore();
const { generateBenchmarkProject } = await import('@/services/benchmark/generateProject');
const { CPMSolver } = await import('@/engine/scheduler/CPMSolver');
const { solveOptionsFor } = await import('@/engine/scheduler/solveInput');
const { expandSummaryRelations } = await import('@/engine/scheduler/expandSummaryRelations');
const { applyCpmResult } = await import('@/engine/scheduler/applyCpmResult');
const { writeIFCWithChoices, ifcObjectSeed } = await import('@/services/ifc/ifcWriter');
const { handleIfcSaveRequest, WorkerMirrors } = await import('@/services/ifc/saveWorker/ifcSaveProtocol');
const { taskSaveIntent } = await import('@/services/ifc/foreign/mergeEditIntent');
const { sameWrittenPlanning } = await import('@/services/ifc/foreign/planningCanon');

const date = new Date('2026-12-06T10:00:00Z');
const data = generateBenchmarkProject(40, { seed: 0x5eed });
const solved = new CPMSolver(data.tasks.filter(task => task.childIds.length === 0),
  expandSummaryRelations(data.tasks, data.sequences).sequences, data.calendar, [data.calendar], solveOptionsFor(data.project)).solve();
applyCpmResult(data.tasks, solved, { projectCalendar: data.calendar, calendars: [data.calendar] });
const written = writeIFCWithChoices(data, new Date(date.getTime() - 3_600_000));
const stepOf = (seed: string) => {
  const guid = written.issuedGlobalIds.get(seed);
  const found = guid && new RegExp(`^#(\\d+)=IFC[A-Z]+\\('${guid.replace(/\$/g, '\\$')}'`, 'm').exec(written.content);
  assert.ok(found, `STEP-nummer van ${seed}`);
  return found[1];
};
const leaves = data.tasks.filter(task => !task.childIds.length).map(task => task.id);
const assigned = new Set(data.assignments.map(assignment => assignment.taskId));
const resources = data.resources.filter(resource => resource.type !== 'COST').map(resource => resource.id);
assert.ok(resources.length >= 2, 'twee resources om toe te wijzen');

type Case = { readonly label: string; readonly foreignTasks: readonly string[]; readonly ownTask: string };
const free = leaves.filter(task => !assigned.has(task));
assert.ok(free.length >= 3, 'drie taken zonder toewijzing');
const cases: Case[] = [
  { label: 'eigen toewijzing achter de vreemde van dezelfde taak', foreignTasks: [free[0]], ownTask: free[0] },
  { label: 'eigen toewijzing achter twee vreemde rijen van verschillende taken', foreignTasks: [free[1], free[2]], ownTask: free[1] },
];

const WALL = [
  "#180001=IFCORGANIZATION($,'Arch',$,$,$);", "#180002=IFCAPPLICATION(#180001,'1','Revit','RVT');",
  "#180003=IFCPERSON($,'Ontwerper',$,$,$,$,$,$);", '#180004=IFCPERSONANDORGANIZATION(#180003,#180001,$);',
  '#180005=IFCOWNERHISTORY(#180004,#180002,$,.ADDED.,$,$,$,1);', "#180006=IFCWALL('2O2Fr$t4X7Zf8NOew3FLOX',#180005,'Wand',$,$,$,$,$,$);",
];

function foreignSource(foreignTasks: readonly string[]): Uint8Array {
  const rows = foreignTasks.map((task, i) => {
    const id = 190000 + i;
    return `#${id}=IFCRELASSIGNSTOPROCESS('${String(id).padStart(22, '0')}',#180005,'Vreemde toewijzing',$,(#${stepOf(ifcObjectSeed('res', resources[0]))},#180006),$,#${stepOf(ifcObjectSeed('task', task))},$);\n`;
  }).join('');
  return new TextEncoder().encode(written.content.replace(/ENDSEC;\nEND-ISO/, WALL.map(line => line + '\n').join('') + rows + 'ENDSEC;\nEND-ISO'));
}

for (const { label, foreignTasks, ownTask } of cases) {
  reseed(804);
  const bytes = foreignSource(foreignTasks);
  const { store: first } = await openInStore(bytes, 'vreemd.ifc');
  for (const task of foreignTasks) {
    assert.ok(first.getState().assignments.some(a => a.taskId === task), `${label}: vreemde toewijzing gelezen`);
  }
  assert.ok(first.getState().ifcSource?.foreign, `${label}: bron met vreemde inhoud`);
  const foreignResource = first.getState().assignments.find(a => a.taskId === ownTask)!.resourceId;
  const ownResource = first.getState().resources.find(r => r.id !== foreignResource && r.type !== 'COST')!.id;
  first.getState().assignResource(ownTask, ownResource, 4);
  const firstInput = buildWriteIFCInput(first.getState(), 'merge');
  const mirrors = new WorkerMirrors();
  const { response } = await handleIfcSaveRequest({ id: 1, job: { kind: 'merge', document: label,
    source: first.getState().ifcSource!, input: firstInput, checkRename: true } }, mirrors);
  const saved = 'result' in response && response.result.kind === 'merge' ? response.result.prepared : undefined;
  assert.ok(saved, `${label}: eerste opslag via de bewaakte merge`);

  const { store } = await openInStore(saved.bytes, 'vreemd.ifc');
  const source = store.getState().ifcSource!;
  const own = source.classes.indexOf(1);
  const interruption = source.classes.findIndex((value, part) => part > own && value !== 1);
  assert.ok(interruption > own && source.classes.indexOf(1, interruption) > interruption,
    `${label}: de eigen toewijzing staat achter de vreemde rij`);
  const reading = store.getState().assignments.filter(a => a.taskId === ownTask).map(a => a.resourceId);
  assert.deepEqual(reading, [foreignResource, ownResource], `${label}: volgorde na heropenen`);

  const opening = new WorkerMirrors();
  await handleIfcSaveRequest({ id: 2, scanOpen: source.bytes }, opening);
  const { response: ready } = await handleIfcSaveRequest({ id: 3, bindOpening: { document: label, source, opening: 2 } }, opening);
  const index = 'openingProof' in ready ? ready.openingProof : undefined;
  assert.ok(index?.taskStructure?.interrupted, `${label}: het openingsbewijs kent de onderbroken eigen planning`);
  const guarded = async (input: typeof renameInput) => {
    const { response: plain } = await handleIfcSaveRequest({ id: 4, job: { kind: 'merge', document: label, source, input, checkRename: true } },
      new WorkerMirrors());
    assert.ok('result' in plain && plain.result.kind === 'merge', `${label}: bewaakte merge`);
    return plain.result.prepared.bytes;
  };
  const identity = { document: label, source, index, fromOpen: true } as const;

  const proven = async (input: typeof firstInput, id: number, sameBytes: boolean) => {
    const { response: written } = await handleIfcSaveRequest({ id, planning: { ...identity, input } }, new WorkerMirrors());
    assert.ok('result' in written && written.result.kind === 'merge', `${label}: bewezen planning (${id})`);
    assert.equal(written.result.prepared.source.renameProof?.checked, 'planning');
    const expected = await guarded(input), actual = written.result.prepared.bytes;
    if (sameBytes) assert.deepEqual(actual, expected, `${label}: gelijk aan de bewaakte merge (${id})`);
    assert.equal(sameWrittenPlanning(await openForeign(expected), await openForeign(actual)), true, `${label}: heropent als de bewaakte merge (${id})`);
    assert.deepEqual(mergeProblems(source.bytes, actual), mergeProblems(source.bytes, expected), `${label}: vreemde bytes als bij de bewaakte merge (${id})`);
    const { store: back } = await openInStore(actual, 'vreemd.ifc');
    assert.deepEqual(back.getState().assignments.filter(a => a.taskId === ownTask).map(a => a.resourceId), reading,
      `${label}: toewijzingsvolgorde na de bewezen opslag (${id})`);
  };
  assert.equal(index.requiresWholePlanningProjection, true);

  const renamed = leaves.find(task => !foreignTasks.includes(task))!;
  store.getState().updateTask(renamed, { name: 'Hernoemd na de vreemde toewijzing' });
  const renameInput = buildWriteIFCInput(store.getState(), 'merge');
  assert.equal(taskSaveIntent(source.opened!, renameInput)?.kind, 'rename');
  await proven(renameInput, 5, true);

  const { store: structure } = await openInStore(saved.bytes, 'vreemd.ifc');
  assert.ok(structure.getState().addTask({ name: 'Nieuwe stap', position: { anchorId: ownTask, where: 'below' } }), `${label}: taak toevoegen`);
  const structureInput = buildWriteIFCInput(structure.getState(), 'merge');
  await proven(structureInput, 6, false);
  console.log(`OK ${label}: openingsbewijs, hernoemen en een nieuwe taak via de bewezen planning, toewijzingsvolgorde behouden`);
}

checkVoltooid();
