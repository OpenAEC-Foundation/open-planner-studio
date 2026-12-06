import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';
import { InProcessWorker } from './inProcessSaveWorker';
import { installNodeFileIpc } from './nodeFileIpc';
import { followActivation } from './openingActivation';
import { settledAfterOpen } from './scanNaOpenen';
import type { Sequence } from '@/types/sequence';
import type { WriteIFCInput } from '@/services/ifc/ifcWriter';

assert.equal(globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__, false, 'Deze check draait zoals de productie: zonder opslagorakel.');

const reseed = installDeterminism();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const { generateBenchmarkProject } = await import('@/services/benchmark/generateProject');
const { CPMSolver } = await import('@/engine/scheduler/CPMSolver');
const { solveOptionsFor } = await import('@/engine/scheduler/solveInput');
const { applyCpmResult } = await import('@/engine/scheduler/applyCpmResult');
const { ifcObjectSeed, writeIFCWithChoices } = await import('@/services/ifc/ifcWriter');
const { nativeRenameIndex } = await import('@/services/ifc/foreign/mergeNativeRename');
const { applyCalendars, applyRelations, taskSaveIntent } = await import('@/services/ifc/foreign/mergeEditIntent');
const { projectRelationRange } = await import('@/services/ifc/foreign/mergeRelationProjection');
const { clockRewrites } = await import('@/services/ifc/foreign/mergeTaskNameVerification');
const { placeVerifiedOwnedRows, projectOwnedInput } = await import('@/services/ifc/foreign/mergeTaskStructureVerification');
const { placedPlanningInOrder, prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
const { scanForeignStep } = await import('@/services/ifc/foreign/oldOwnHeader');
const { StepIndex } = await import('@/services/ifc/foreign/stepScanner');
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { registerRecoveryFlush } = await import('@/services/recovery/recoveryFlush');
const { RecoveryDeltaTracker } = await import('@/services/recovery/recoveryDelta');
const { runRecoveryTick, serializeRecoverySnapshot } = await import('@/services/recovery/recoverySnapshot');
const { recoverySourceDocument } = await import('@/state/recoverySourceDocument');

const encode = new TextEncoder();
const data = generateBenchmarkProject(100, { seed: 0x5eed });
const date = new Date();
const leaves = data.tasks.filter(task => task.childIds.length === 0).map(task => task.id);
data.sequences = [
  { id: 'zonder', predecessorId: leaves[0], successorId: leaves[1], type: 'FINISH_START', lagDays: 0 },
  { id: 'dagen', predecessorId: leaves[1], successorId: leaves[2], type: 'START_START', lagDays: 2.5 },
  { id: 'minuten', predecessorId: leaves[2], successorId: leaves[3], type: 'FINISH_FINISH', lagDays: 0, lagMinutes: 81, lagUnit: 'ELAPSEDTIME' },
  { id: 'procent', predecessorId: leaves[3], successorId: leaves[4], type: 'FINISH_START', lagDays: 0, lagPercent: 12.5 },
];
const solved = new CPMSolver(data.tasks.filter(task => task.childIds.length === 0),
  data.sequences, data.calendar, [data.calendar], solveOptionsFor(data.project)).solve();
applyCpmResult(data.tasks, solved, { projectCalendar: data.calendar, calendars: [data.calendar] });
const native = writeIFCWithChoices(data, new Date(date.getTime() - 3_600_000)).content;
const stepTask = /^#(\d+)=IFCTASK\(/m.exec(native)![1];
const stepResource = /^#(\d+)=IFC[A-Z]+RESOURCE\(/m.exec(native)![1];
const relation = `#190000=IFCRELASSIGNSTORESOURCE('0000000000000000190000',$,'Vreemde koppeling',$,(#${stepTask}),$,#${stepResource});\n`;
const bytes = encode.encode(native.replace(/ENDSEC;\nEND-ISO/, relation + 'ENDSEC;\nEND-ISO'));

reseed(804);
const { store } = createAppStoreContext();
store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
await store.getState().openOpenedFile({ name: 'productie.ifc', content: '', bytes, ref: null });
await settledAfterOpen(store);
const source = store.getState().ifcSource!, opened = source.opened!;
const cached = nativeRenameIndex(source)!;
assert.ok(cached?.taskStructure && cached.recoveryPlan && cached.taskProperties);
assert.ok(store.getState().addSequence({ predecessorId: leaves[5], successorId: leaves[6], type: 'START_START', lagDays: 1 }));
const intent = taskSaveIntent(opened, buildWriteIFCInput(store.getState(), 'merge'));
assert.ok(intent?.kind === 'relations');
const proven = { ...source, renameProof: { version: 1, sha256: source.sha256, checked: 'full' } } as const;
const after = applyRelations(opened, intent.edit)!;
const index = new StepIndex({ ...cached.data, bytes: source.bytes });
const projection = projectRelationRange(proven, cached, index, opened, after, intent.edit)!;
const clock = clockRewrites(proven, index, { classes: source.classes, selection: cached.selection }, cached.clockOwner, date)!;
assert.ok(projection && clock);
const clockLines = new Map(clock.map(piece => {
  const args = index.argTokens(piece.chunk)!.slice();
  args[piece.position] = piece.token;
  return [piece.chunk, { id: Number(index.id(piece.chunk)), line: `#${index.id(piece.chunk)}=${index.type(piece.chunk)}(${args.join(',')});` }];
}));
const layout = cached.taskStructure;
const rows = [
  ...Array.from({ length: projection.start - layout.first }, (_, i) => clockLines.get(layout.first + i) ?? layout.first + i),
  ...projection.rows,
  ...Array.from({ length: layout.foreignAt - projection.end }, (_, i) => projection.end + i),
];
const place = (input: WriteIFCInput) => placeVerifiedOwnedRows(proven, cached, index, input,
  { ...projection, rows, taskProperties: cached.taskProperties!, taskSpans: cached.taskSpans }, 'relations', false);

const placed = await place(after);
assert.equal(placed?.prepared.source.renameProof?.checked, 'relations', 'De juiste uitvoer houdt het relatiebewijs.');
const written = scanForeignStep(placed.prepared.bytes);
assert.equal(placedPlanningInOrder(written, after, placed.prepared.source.stepIds), true);

const byId = (id: string) => after.sequences.find(sequence => sequence.id === id)!;
const withSequence = (id: string, change: Partial<Sequence>): WriteIFCInput => ({
  ...after, sequences: after.sequences.map(sequence => sequence.id === id ? { ...sequence, ...change } : sequence),
});
const summary = after.tasks.find(task => task.childIds.length > 1)!;
const roots = after.tasks.filter(task => !task.parentId);
assert.ok(summary && roots.length > 1);
const seqIds = after.sequences.map(sequence => sequence.id);
const reordered = <T,>(list: readonly T[], a: number, b: number) => list.map((value, i) => i === a ? list[b] : i === b ? list[a] : value);
const [zonder, dagen, minuten, procent] = ['zonder', 'dagen', 'minuten', 'procent']
  .map(name => seqIds.find(id => byId(id).predecessorId === data.sequences.find(s => s.id === name)!.predecessorId)!);
assert.ok(zonder && dagen && minuten && procent);
assert.equal(byId(minuten).lagUnit, 'ELAPSEDTIME');
const mutations: Array<[string, WriteIFCInput]> = [
  ['relatievolgorde', { ...after, sequences: reordered(after.sequences, 0, 1) }],
  ['relatietype', withSequence(zonder, { type: 'START_FINISH' })],
  ['GlobalId', { ...after, ifcGlobalIds: { ...after.ifcGlobalIds, [ifcObjectSeed('seq', dagen)]: '0000000000000000000000' } }],
  ['voorganger', withSequence(dagen, { predecessorId: leaves[7] })],
  ['opvolger', withSequence(dagen, { successorId: leaves[7] })],
  ['vertraging weg', withSequence(dagen, { lagDays: 0 })],
  ['vertraging erbij', withSequence(zonder, { lagDays: 1 })],
  ['eenheid', withSequence(minuten, { lagUnit: 'WORKTIME' })],
  ['soort vertraging', withSequence(procent, { lagPercent: undefined, lagDays: 1 })],
  ['soort vertraging omgekeerd', withSequence(dagen, { lagPercent: 10 })],
  ['extra relatie', { ...after, sequences: after.sequences.filter(sequence => sequence.id !== zonder) }],
  ['kindvolgorde', { ...after, tasks: after.tasks.map(task => task.id === summary.id
    ? { ...task, childIds: reordered(task.childIds, 0, 1) } : task) }],
  ['hoofdtaakvolgorde', { ...after, tasks: reordered(after.tasks, after.tasks.indexOf(roots[0]), after.tasks.indexOf(roots[1])) }],
];
for (const [name, input] of mutations) {
  assert.equal(placedPlanningInOrder(written, input, placed.prepared.source.stepIds), false, `${name}: de indexcontrole ziet het verschil`);
  assert.equal(await place(input), undefined, `${name}: de productieroute weigert de geplaatste rijen`);
  console.log(`OK productie: ${name} geweigerd zonder orakel`);
}

{
  const library = [{ ...data.calendar, id: 'eerste-kalender', name: 'Eerste kalender' }, { ...data.calendar, id: 'tweede-kalender', name: 'Tweede kalender' }];
  const libraryNative = writeIFCWithChoices({ ...data, resourceCalendars: library }, new Date(date.getTime() - 3_600_000)).content;
  const libraryRelation = `#190000=IFCRELASSIGNSTORESOURCE('0000000000000000190000',$,'Vreemde koppeling',$,(#${/^#(\d+)=IFCTASK\(/m.exec(libraryNative)![1]}),$,#${/^#(\d+)=IFC[A-Z]+RESOURCE\(/m.exec(libraryNative)![1]});\n`;
  const libraryBytes = encode.encode(libraryNative.replace(/ENDSEC;\nEND-ISO/, libraryRelation + 'ENDSEC;\nEND-ISO'));
  reseed(804);
  const { store: calendarStore } = createAppStoreContext();
  calendarStore.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  await calendarStore.getState().openOpenedFile({ name: 'kalendervolgorde.ifc', content: '', bytes: libraryBytes, ref: null });
  await settledAfterOpen(calendarStore);
  const calendarSource = calendarStore.getState().ifcSource!, calendarOpened = calendarSource.opened!;
  const calendarCached = nativeRenameIndex(calendarSource)!;
  const first = calendarStore.getState().calendars.find(calendar => calendar.name === library[0].name)!;
  calendarStore.getState().updateCalendar(first.id, { workStartHour: first.workStartHour + 1 });
  const calendarIntent = taskSaveIntent(calendarOpened, buildWriteIFCInput(calendarStore.getState(), 'merge'));
  assert.ok(calendarIntent?.kind === 'calendars');
  const calendarAfter = applyCalendars(calendarOpened, calendarIntent.edit)!;
  assert.deepEqual((calendarAfter.resourceCalendars ?? []).filter(calendar => calendar.id !== calendarAfter.project.calendarId)
    .map(calendar => calendar.name), library.map(calendar => calendar.name));
  const calendarProven = { ...calendarSource, renameProof: { version: 1, sha256: calendarSource.sha256, checked: 'full' } } as const;
  const calendarIndex = new StepIndex({ ...calendarCached.data, bytes: calendarSource.bytes });
  const ownedProjection = projectOwnedInput(calendarProven, calendarCached, calendarCached.taskStructure!, calendarIndex, calendarAfter,
    { properties: new Map(), taskIds: new Set() }, date)!;
  assert.ok(ownedProjection);
  const placeCalendars = (input: WriteIFCInput) => placeVerifiedOwnedRows(calendarProven, calendarCached, calendarIndex, input, ownedProjection, 'calendars', false);
  const calendarPlaced = await placeCalendars(calendarAfter);
  assert.equal(calendarPlaced?.prepared.source.renameProof?.checked, 'calendars', 'De juiste uitvoer houdt het kalenderbewijs.');
  const calendarWritten = scanForeignStep(calendarPlaced.prepared.bytes);
  const swapped = { ...calendarAfter, resourceCalendars: [...(calendarAfter.resourceCalendars ?? [])].reverse() };
  assert.equal(placedPlanningInOrder(calendarWritten, calendarAfter, calendarPlaced.prepared.source.stepIds), true);
  assert.equal(placedPlanningInOrder(calendarWritten, swapped, calendarPlaced.prepared.source.stepIds), false,
    'kalendervolgorde: de indexcontrole ziet het verschil');
  assert.equal(await placeCalendars(swapped), undefined, 'kalendervolgorde: de productieroute weigert de geplaatste rijen');
  console.log('OK productie: kalendervolgorde geweigerd zonder orakel');
}

const directory = mkdtempSync(join(tmpdir(), 'ops-ifc-bewijs-productie-'));
const filepath = join(directory, 'productie.ifc');
const ipc = installNodeFileIpc({ appDataDir: directory });
const port = new InProcessWorker();
const worker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => port });
const { store: app } = createAppStoreContext({ ifcSaveCompute: worker.compute, scanIfcForSave: worker.scanIfcForSave });
const activation = await followActivation(app, worker);
const tracker = new RecoveryDeltaTracker();
const unregister = registerRecoveryFlush(async () => {
  const state = app.getState();
  await runRecoveryTick(tracker, state.activeDocumentId, state.getOpenDocumentPayloads().map(({ id, payload }) =>
    recoverySourceDocument(id, payload, true)), source => Promise.resolve(serializeRecoverySnapshot(source)));
});
try {
  writeFileSync(filepath, bytes);
  app.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  await app.getState().openOpenedFile({ name: 'productie.ifc', content: '', bytes, ref: { kind: 'path', path: filepath } });
  await settledAfterOpen(app);
  assert.ok(app.getState().addSequence({ predecessorId: leaves[5], successorId: leaves[6], type: 'START_START', lagDays: 1 }));
  const expected = await prepareIfcWrite(buildWriteIFCInput(app.getState(), 'merge'), app.getState().ifcSource!);
  assert.ok(await activation.proof());
  await app.getState().saveFile();
  assert.ok(port.requests.some(request => 'relations' in request));
  assert.equal(app.getState().ifcSource?.renameProof?.checked, 'relations');
  assert.deepEqual(new Uint8Array(readFileSync(filepath)), expected.bytes);
  console.log('OK productie: Ctrl+S schrijft de bewezen relaties via de opslagworker zonder orakel, bytegelijk aan de bewaakte merge');
} finally {
  unregister();
  activation.stop();
  worker.dispose();
  ipc.dispose();
  rmSync(directory, { recursive: true, force: true });
}

checkVoltooid();
