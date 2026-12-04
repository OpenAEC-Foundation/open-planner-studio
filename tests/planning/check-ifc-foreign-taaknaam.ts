import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';
import { InProcessWorker } from './inProcessSaveWorker';
import { installNodeFileIpc } from './nodeFileIpc';
import type { IfcEdit } from '@/services/ifc/foreign/mergeEditIntent';
import { taskColumnId } from '@/engine/taskGrid/fieldIds';
import type { IfcSaveWorkerRequest } from '@/services/ifc/saveWorker/ifcSaveProtocol';
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import type { IFCWriteInput } from '@/state/ifcSaveInput';

const RealDate = Date;
const reseed = installDeterminism();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const { readIfcBytesDetailed, readIfcBytes } = await import('@/services/ifc/foreign/ifcBytesRoute');
const { describeIfcEdits } = await import('@/services/ifc/foreign/mergeEditIntent');
const { prepareIfcWrite, checkMergeOutput } = await import('@/services/ifc/foreign/mergeWriter');
const { taskNameComparisonSource, writeTaskNameCandidate, preservesTaskNameRanges } =
  await import('./ifcTaskNameComparison');
const { ifcObjectSeed } = await import('@/services/ifc/ifcWriter');
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { handleIfcSaveRequest, WorkerMirrors } = await import('@/services/ifc/saveWorker/ifcSaveProtocol');

async function guardedOracle(input: IFCWriteInput, source: IfcSource) {
  const { response } = await handleIfcSaveRequest({ id: 1, job: { kind: 'merge', document: 'volledige referentie',
    source, input, checkRename: true, keepRenameCandidate: true } }, new WorkerMirrors());
  assert('result' in response && response.result.kind === 'merge');
  return response.result.prepared;
}
const { giveSaveWorkerDocumentBases } = await import('@/state/saveWorkerBase');
const { setPlanOnlyAsker, resetPlanOnlyAsker } = await import('@/services/ifc/planOnlyQuestion');
const { StepIndex } = await import('@/services/ifc/foreign/stepScanner');
const { createFileAutoSaveController } = await import('@/services/actualAutosave/fileAutoSave');
const { runProjectFileWrite } = await import('@/services/fileAccess/writeCoordinator');

const failures: unknown[] = [];
const checkLifecycle = async (label: string, run: () => Promise<void>) => {
  try { await run(); console.log(`OK ${label}`); }
  catch (error) { console.error(`XX ${label}`, error); failures.push(error); }
};

const waitFor = async (ready: () => boolean, label: string) => {
  for (let turn = 0; turn < 500 && !ready(); turn++) await new Promise(resolve => setTimeout(resolve, 0));
  assert.ok(ready(), label);
};

const bytes = new Uint8Array(readFileSync(new URL('../fixtures/ifc-foreign/eigen-plus-model.ifc', import.meta.url)));

reseed(804);
const original = await readIfcBytes(bytes);
const { store } = createAppStoreContext();
store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
store.getState().openAsDocument(original, { name: 'bron.ifc', ref: null });
const initial = store.getState().ifcSource!;
const task = store.getState().tasks.find(item => !item.childIds.length)!;
assert.ok(initial.opened && initial.buildingModel);
store.getState().updateTask(task.id, { name: "Naam met 'quote', komma en \u00e9" });
const warmed = await prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), initial);
assert.notEqual(warmed.bytes, initial.bytes);
const { openingReceipt: verified } = await readIfcBytesDetailed(warmed.bytes, {}, { withMergeIndex: true });
assert.ok(verified);
const base = await taskNameComparisonSource(warmed, verified);
assert.ok(base);
assert.equal(await taskNameComparisonSource(warmed, { ...verified, sha256: initial.sha256 }), undefined);
console.log('OK een echte volledig gecontroleerde opslag en heropening leveren het bronbewijs');

const name = "Kort #42); \u6e2c\u8a66 ' \\";
store.getState().updateTask(task.id, { name });
const input = buildWriteIFCInput(store.getState(), 'merge');
const edits: readonly IfcEdit[] = [{ kind: 'set', path: ['tasks', { id: task.id }, 'name'], value: name }];
assert.deepEqual(describeIfcEdits(base.source.opened, input), edits);
const candidate = writeTaskNameCandidate(base, edits, Date.now());
if (candidate.kind !== 'candidate') assert.fail(`Geen kandidaat voor de hernoeming: ${candidate.reason}`);
assert.equal(candidate.rewrites.length, 2);
assert.ok(preservesTaskNameRanges(warmed.bytes, candidate.bytes, candidate.rewrites));
const full = await prepareIfcWrite(input, base.source);
const different = candidate.bytes.findIndex((byte, i) => byte !== full.bytes[i]);
const decoder = new TextDecoder();
assert.ok(different === -1 && candidate.bytes.length === full.bytes.length, different < 0
  ? `Verschillende uitvoerlengte: ${candidate.bytes.length} / ${full.bytes.length}`
  : `Eerste byteverschil op ${different}: ${JSON.stringify([
    decoder.decode(candidate.bytes.subarray(different - 55, different + 60)),
    decoder.decode(full.bytes.subarray(different - 55, different + 60)),
  ])}`);
await checkMergeOutput(candidate.bytes, input, base.source);
const reopened = await readIfcBytes(candidate.bytes);
assert.equal(reopened.tasks.find(item => item.id === task.id)?.name, name);
assert.equal(reopened.ifcSource?.stepIds[ifcObjectSeed('task', task.id)], base.source.stepIds[ifcObjectSeed('task', task.id)]);
console.log('OK één bewerkt veld, twee STEP-projecties, identieke bytes en exacte naam en bron-id na heropenen');

const changedCopy = candidate.bytes.slice();
changedCopy[0] ^= 1;
assert.equal(preservesTaskNameRanges(warmed.bytes, changedCopy, candidate.rewrites), false);
assert.equal(preservesTaskNameRanges(warmed.bytes, warmed.bytes, candidate.rewrites), false);
const first = candidate.rewrites[0];
const brokenBoundary = candidate.bytes.slice();
brokenBoundary[first.start + first.bytes.length - 1] = 44;
assert.equal(preservesTaskNameRanges(warmed.bytes, brokenBoundary, candidate.rewrites), false);
await assert.rejects(checkMergeOutput(brokenBoundary, input, base.source));
console.log('OK ontbrekende naamwijziging, beschadigde kopie en gebroken STEP-grens worden gevonden');

store.getState().updateTask(task.id, { description: 'Nog een veld' });
const otherInput = buildWriteIFCInput(store.getState(), 'merge');
assert.deepEqual(writeTaskNameCandidate(base, describeIfcEdits(base.source.opened, otherInput), Date.now()),
  { kind: 'existing-writer', reason: 'edit' });
assert.deepEqual(writeTaskNameCandidate(base, edits, Date.now() + 1_000),
  { kind: 'existing-writer', reason: 'clock' });
assert.equal((await readIfcBytes((await prepareIfcWrite(otherInput, base.source)).bytes)).tasks
  .find(item => item.id === task.id)?.description, 'Nog een veld');
console.log('OK andere velden en klok blijven op de bestaande bewaakte opslagroute');

const fileDirectory = mkdtempSync(join(tmpdir(), 'ops-ifc-naamcontrole-'));
const filepath = join(fileDirectory, 'naamcontrole.ifc');
const ipc = installNodeFileIpc({ appDataDir: fileDirectory });
const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (...args: unknown[]) => Promise<unknown> } }).__TAURI_INTERNALS__;
const invoke = internals.invoke;
internals.invoke = async (...args) => args[0] === 'plugin:dialog|save' ? filepath : invoke(...args);
const fullClock = Date;
let now = RealDate.UTC(2026, 10, 14, 11, 11, 48);
class RenameClock extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length) super(...args as [number]); else super(now);
  }
  static now() { return now; }
}
globalThis.Date = RenameClock as DateConstructor;
const ports: InProcessWorker[] = [];
let refuseProjection = false;
let refusedProjections = 0;
class RenameProbeWorker extends InProcessWorker {
  override async answer(index: number) {
    const request = this.requests[index]!;
    if (refuseProjection && 'planning' in request) {
      refusedProjections++;
      this.emit({ id: request.id, renameMissing: true });
      return;
    }
    await super.answer(index);
  }
}
const saveWorker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => {
  const port = new RenameProbeWorker();
  ports.push(port);
  return port;
} });
const { store: app } = createAppStoreContext({ ifcSaveCompute: saveWorker.compute, scanIfcForSave: saveWorker.scanIfcForSave });
const { scanForeignStep } = await import('@/services/ifc/foreign/oldOwnHeader');
const { classify } = await import('@/services/ifc/foreign/classify');
const { checkedRename, renamePieces } = await import('@/services/ifc/foreign/mergeTaskNameVerification');
const { writeTaskNameRanges } = await import('@/services/ifc/foreign/mergeTaskNameSlots');
const { precomputeSha256 } = await import('@/services/xerSourceArchive');
const { registerRecoveryFlush, flushRecoveryNow } = await import('@/services/recovery/recoveryFlush');
const { RecoveryDeltaTracker } = await import('@/services/recovery/recoveryDelta');
const { runRecoveryTick, serializeRecoverySnapshot } = await import('@/services/recovery/recoverySnapshot');
const { loadRecovery } = await import('@/services/recovery/recoveryStore');
const { readRecoveryDocument } = await import('@/state/readRecoveryDocument');
const { recoverySourceDocument } = await import('@/state/recoverySourceDocument');
const tracker = new RecoveryDeltaTracker();
let serialized: string[] = [];
let heldSnapshot: { project: string; entered: () => void; aborted: boolean } | undefined;
const unregisterRecovery = registerRecoveryFlush(async () => {
  const state = app.getState();
  await runRecoveryTick(tracker, state.activeDocumentId,
    state.getOpenDocumentPayloads().map(({ id, payload }) => recoverySourceDocument(id, payload, true)),
    async (source, _identities, stop) => {
      if (heldSnapshot?.project === source.project.name) {
        const held = heldSnapshot;
        heldSnapshot = undefined;
        held.entered();
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(resolve, 5_000);
          stop?.addEventListener('abort', () => {
            held.aborted = true;
            clearTimeout(timeout);
            reject(stop.reason);
          }, { once: true });
        });
      }
      serialized.push(source.project.name);
      return serializeRecoverySnapshot(source);
    });
});
try {
  const text = decoder.decode(bytes);
  const end = text.lastIndexOf('ENDSEC;');
  const added = "#90008=IFCRELASSIGNSTORESOURCE('1VreemdeToewijzing____',$,$,$,(#55,#57),$,#109);\n";
  const foreign = new TextEncoder().encode(text.slice(0, end) + added + text.slice(end));
  app.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
  await app.getState().openOpenedFile({ name: 'bron.ifc', content: '', bytes: foreign, ref: null });
  const leaf = app.getState().tasks.find(t => t.name === 'Earthworks for extension')!;
  const summary = app.getState().tasks.find(t => t.id === leaf.parentId && t.childIds.length > 0)!;
  assert.ok(leaf && summary);
  app.getState().updateTask(leaf.id, { name: 'Eerste gecontroleerde opslag' });
  await app.getState().saveFileAs();
  assert.equal(app.getState().isDirty, false, JSON.stringify(['eerste Opslaan als', app.getState().ui.notifications.slice(-5)]));
  const committed = app.getState().ifcSource!;
  assert.equal(committed.renameProof?.checked, 'full');
  assert.equal(committed.bytes.length, readFileSync(filepath).length);
  await flushRecoveryNow();

  const active = app.getState().activeDocumentId;
  const port = ports.at(-1)!;
  app.getState().updateTask(leaf.id, { name: 'Dezelfde hernoeming na annuleren' });
  const dialog = internals.invoke;
  internals.invoke = async (...args) => args[0] === 'plugin:dialog|save' ? null : dialog(...args);
  try { await app.getState().saveFileAs(); } finally { internals.invoke = dialog; }
  assert.ok(app.getState().isDirty);
  assert.equal(app.getState().ifcSource, committed);
  assert.ok(port.requests.at(-1) && 'rename' in port.requests.at(-1)!);
  await waitFor(() => !port.mirrors.renames.get(active)?.candidate, 'De geannuleerde kandidaat is weggegooid.');
  assert.equal(port.mirrors.renames.get(active)?.confirmed?.sha256, committed.sha256);
  const copy = await saveWorker.compute({ kind: 'merge', checkRename: true, source: committed,
    input: buildWriteIFCInput(app.getState(), 'merge') }, undefined, active);
  assert.equal(copy.prepared?.source.renameProof?.checked, 'rename');
  assert.equal(port.mirrors.renames.get(active)?.candidate, undefined);
  assert.equal(port.mirrors.renames.get(active)?.confirmed?.sha256, committed.sha256);
  await app.getState().saveFile();
  assert.ok(port.requests.at(-1) && 'rename' in port.requests.at(-1)!, 'Dezelfde bewerking blijft compact na annuleren en een exportkopie.');
  assert.equal(app.getState().ifcSource?.renameProof?.checked, 'rename');
  await waitFor(() => port.mirrors.renames.get(active)?.confirmed?.sha256 === app.getState().ifcSource?.sha256,
    'Pas de geplaatste bytes worden de bevestigde werkbron.');
  console.log('OK geannuleerde Opslaan als en een exportkopie laten het bevestigde bewijs intact');

  for (const [id, label] of [[leaf.id, "Langer #55 ' met é"], [summary.id, 'Nieuwe WBS'], [leaf.id, 'Kort']] as const) {
    now += 1_000;
    const saved = app.getState().ifcSource!;
    app.getState().updateTask(id, { name: label });
    const input = buildWriteIFCInput(app.getState(), 'merge');
    const expected = await guardedOracle(input, saved);
    await app.getState().saveFile();
    assert.equal(app.getState().isDirty, false, JSON.stringify([label, app.getState().ui.notifications.slice(-5)]));
    const actual = app.getState().ifcSource!;
    assert.equal(actual.renameProof?.checked, 'rename', `De echte opslag gebruikt de deelcontrole voor ${label}.`);
    const disk = new Uint8Array(readFileSync(filepath));
    assert.deepEqual(disk, expected.bytes);
    assert.deepEqual(actual.bytes, disk);
    assert.deepEqual(actual.chunkStarts, expected.source.chunkStarts);
    assert.deepEqual(actual.chunkIds, expected.source.chunkIds);
    assert.deepEqual(actual.classes, expected.source.classes);
    assert.deepEqual(actual.foreignReferences, expected.source.foreignReferences);
    assert.deepEqual(actual.elementLinks, expected.source.elementLinks);
    assert.deepEqual(actual.sourceSlots, expected.source.sourceSlots);
    assert.equal(actual.renameProof?.sha256, await precomputeSha256(disk));
    const read = await readIfcBytes(disk);
    assert.equal(read.tasks.find(item => item.id === id)?.name, label);
    assert.equal(read.ifcSource?.stepIds[ifcObjectSeed('task', id)], saved.stepIds[ifcObjectSeed('task', id)]);
    const sourceIndex = scanForeignStep(saved.bytes), outputIndex = scanForeignStep(disk);
    const foreignId = '90008';
    const line = outputIndex.chunkOf(foreignId), originalLine = sourceIndex.chunkOf(foreignId);
    assert.deepEqual(outputIndex.argTokens(line), sourceIndex.argTokens(originalLine));
    for (const target of [55, 57]) {
      assert.equal(outputIndex.globalId(outputIndex.chunkOf(String(target))), sourceIndex.globalId(sourceIndex.chunkOf(String(target))));
    }

    const classification = classify(sourceIndex);
    const rename = { id, name: label };
    const writtenAt = new Date();
    const pieces = renamePieces(saved, sourceIndex, classification, rename, writtenAt);
    assert.ok(pieces);
    const candidate = writeTaskNameRanges(saved.bytes, pieces);
    const checkCandidate = (bytes: Uint8Array) =>
      checkedRename(saved, sourceIndex, classification, bytes, input, expected.literalCalendarIds, rename, writtenAt);
    assert.ok(await checkCandidate(candidate));
    for (const omitted of pieces) {
      const incomplete = writeTaskNameRanges(saved.bytes, pieces.filter(piece => piece !== omitted));
      assert.ok((await checkCandidate(incomplete)) === undefined,
        `Een weggelaten ${sourceIndex.type(omitted.chunk)}-projectie mag geen hernoembewijs krijgen.`);
    }
    const candidateIndex = scanForeignStep(candidate);
    candidate[candidateIndex.entityStart(candidateIndex.chunkOf(foreignId))] ^= 1;
    assert.equal(await checkCandidate(candidate), undefined);
  }
  console.log('OK echte plaatsing, blad en WBS, veranderende klok en meermaals het bevestigde bronbewijs overnemen');

  now += 1_000;
  const previous = app.getState().ifcSource!;
  app.getState().updateTask(leaf.id, { name: 'Andere bewerking', description: 'Ander veld' });
  refuseProjection = true;
  try { await app.getState().saveFile(); } finally { refuseProjection = false; }
  assert.equal(refusedProjections, 1, 'De proef haalt de bewezen algemene projectie in om de bewaakte terugval te toetsen.');
  assert.equal(app.getState().isDirty, false);
  const fallback = app.getState().ifcSource!;
  assert.equal(fallback.renameProof?.checked, 'full');
  assert.equal((await readIfcBytes(fallback.bytes)).tasks.find(t => t.id === leaf.id)?.description, 'Ander veld');

  writeFileSync(filepath, previous.bytes);
  app.getState().updateTask(leaf.id, { name: 'Naam bij veranderd doel' });
  await app.getState().saveFile();
  assert.equal(app.getState().ifcSource, fallback);
  assert.deepEqual(new Uint8Array(readFileSync(filepath)), previous.bytes);
  assert.equal(app.getState().isDirty, true);
  console.log('OK andere bewerking loopt volledig en een veranderd doel vervangt bronbewijs of doelbestand niet');

  const coldPath = join(fileDirectory, 'eerste-ifc-hernoeming.ifc');
  writeFileSync(coldPath, foreign);
  await app.getState().openOpenedFile({ name: 'eerste-ifc-hernoeming.ifc', content: '', bytes: foreign,
    ref: { kind: 'path', path: coldPath } });
  const coldSource = app.getState().ifcSource!;
  const coldDocument = app.getState().activeDocumentId;
  const { handleIfcMirrorRequest, handleIfcSaveRequest, WorkerMirrors } = await import('@/services/ifc/saveWorker/ifcSaveProtocol');
  const forgottenMirrors = new WorkerMirrors();
  const forgottenPreparation = handleIfcSaveRequest({ id: 1, prepareRename: { document: coldDocument, source: coldSource } }, forgottenMirrors);
  handleIfcMirrorRequest({ forget: coldDocument }, forgottenMirrors);
  assert.deepEqual((await forgottenPreparation).response, { id: 1, renameReady: false },
    'Vergeten tijdens bronvoorbereiding geeft geen nieuw bronbewijs.');
  assert.equal(forgottenMirrors.has(coldDocument), false, 'De voorbereiding kan de vergeten bron niet terugzetten.');
  assert.equal(coldSource.renameProof, undefined);
  assert.ok(await saveWorker.prepareRename!(coldDocument, coldSource), 'De pas geopende bron krijgt een bruikbare O0.');
  assert.equal(app.getState().ifcSource, coldSource);
  assert.deepEqual(new Uint8Array(readFileSync(coldPath)), foreign);
  await flushRecoveryNow();
  now += 1_000;
  assert.ok(app.getState().runGridMutation([{
    kind: 'cell-edit', taskId: summary.id, columnId: taskColumnId('task.name'), route: 'task-field', value: 'Eerste hernoeming na openen',
  }]).ok);
  const coldInput = buildWriteIFCInput(app.getState(), 'merge');
  assert.deepEqual(describeIfcEdits(coldSource.opened!, coldInput),
    [{ kind: 'set', path: ['tasks', { id: summary.id }, 'name'], value: 'Eerste hernoeming na openen' }]);
  const firstOracle = await guardedOracle(coldInput, coldSource);
  await app.getState().saveFile();
  assert.equal(app.getState().isDirty, false);
  const first = app.getState().ifcSource!;
  assert.equal(first.renameProof?.checked, 'rename');
  const request: unknown = ports.at(-1)?.requests.at(-1);
  assert.ok(request && typeof request === 'object' && 'rename' in request && !('job' in request));
  assert.deepEqual(request.rename, { document: coldDocument, sha256: coldSource.sha256, schemaName: coldSource.schemaName,
    edit: { id: summary.id, name: 'Eerste hernoeming na openen' }, keepRenameCandidate: true });
  assert.deepEqual(new Uint8Array(readFileSync(coldPath)), firstOracle.bytes);
  assert.deepEqual(first.bytes, firstOracle.bytes);
  assert.equal((await readIfcBytes(first.bytes)).tasks.find(task => task.id === summary.id)?.name, 'Eerste hernoeming na openen');
  console.log('OK de eerste Ctrl+S na openen schrijft met de O0-deelcontrole en levert exact de volledig bewaakte bytes');

  const waiting = new InProcessWorker('manual');
  const guardedWorker = new InProcessWorker();
  let created = 0;
  const early = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => created++ === 0 ? waiting : guardedWorker });
  try {
    assert.ok(coldSource.buildingModel);
    const pending = early.prepareRename!(coldDocument, coldSource);
    await Promise.resolve();
    assert.equal(waiting.requests.length, 1);
    const opening = waiting.requests[0] as IfcSaveWorkerRequest;
    assert.ok('prepareRename' in opening && !opening.prepareRename.onlyWritten);
    const saving = early.compute({ kind: 'merge', checkRename: true, keepRenameCandidate: true, source: coldSource, input: coldInput },
      undefined, coldDocument);
    assert.equal(waiting.terminated, true, 'Ctrl+S onderbreekt de volledige voorbereiding van het gebouwmodel.');
    assert.equal(await pending, false);
    const result = await saving;
    assert.ok(guardedWorker.requests.some(request => 'job' in request && request.job.kind === 'merge'));
    assert.equal(result.prepared?.source.renameProof?.checked, 'full');
    assert.deepEqual(result.prepared?.bytes, firstOracle.bytes);
  } finally { early.dispose(); }
  console.log('OK een hernoeming tijdens volledige O0 wacht niet en schrijft exact de bewaakte uitvoer');
  const unrelated = new InProcessWorker('manual');
  let unrelatedStarts = 0;
  const fallbackWorker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () =>
    unrelatedStarts++ === 0 ? unrelated : new InProcessWorker() });
  try {
    const pending = fallbackWorker.prepareRename!(coldDocument, coldSource);
    await Promise.resolve();
    const changed = { ...coldInput, tasks: coldInput.tasks.map(task => task.id === summary.id
      ? { ...task, description: 'Geen enkele hernoeming' } : task) };
    const result = await fallbackWorker.compute({ kind: 'merge', checkRename: true, source: coldSource, input: changed }, undefined, coldDocument);
    assert.equal(await pending, false);
    assert.equal(unrelated.terminated, true);
    assert.equal(result.prepared?.source.renameProof?.checked, 'full');
  } finally { fallbackWorker.dispose(); }

  const { generateBenchmarkProject } = await import('@/services/benchmark/generateProject');
  const { CPMSolver } = await import('@/engine/scheduler/CPMSolver');
  const { solveOptionsFor } = await import('@/engine/scheduler/solveInput');
  const { expandSummaryRelations } = await import('@/engine/scheduler/expandSummaryRelations');
  const { applyCpmResult } = await import('@/engine/scheduler/applyCpmResult');
  const { writeIFCWithChoices } = await import('@/services/ifc/ifcWriter');
  const { nativeRenameIndex } = await import('@/services/ifc/foreign/mergeNativeRename');
  const data = generateBenchmarkProject(100, { seed: 0x5eed });
  const solved = new CPMSolver(data.tasks.filter(t => t.childIds.length === 0),
    expandSummaryRelations(data.tasks, data.sequences).sequences, data.calendar, [data.calendar], solveOptionsFor(data.project)).solve();
  applyCpmResult(data.tasks, solved, { projectCalendar: data.calendar, calendars: [data.calendar] });
  const native = writeIFCWithChoices(data, new RealDate('2026-01-05T00:00:01Z')).content;
  const stepTask = /^#(\d+)=IFCTASK\(/m.exec(native)![1];
  const stepResource = /^#(\d+)=IFC[A-Z]+RESOURCE\(/m.exec(native)![1];
  const at = native.lastIndexOf('ENDSEC;');
  const relation = `#190000=IFCRELASSIGNSTORESOURCE('0000000000000000190000',$,'Vreemde koppeling',$,(#${stepTask}),$,#${stepResource});\n`;
  const nativeBytes = new TextEncoder().encode(native.slice(0, at) + relation + native.slice(at));
  const nativePath = join(fileDirectory, 'native-ifc-hernoeming.ifc');
  writeFileSync(nativePath, nativeBytes);
  await app.getState().openOpenedFile({ name: 'native-ifc-hernoeming.ifc', content: '', bytes: nativeBytes,
    ref: { kind: 'path', path: nativePath } });
  const nativeSource = app.getState().ifcSource!;
  const nativeDocument = app.getState().activeDocumentId;
  assert.ok(nativeRenameIndex(nativeSource)?.recoveryPlan, 'De native planning met een vreemde relatie heeft direct bronbewijs.');
  const openedPort = ports.at(-1)!;
  const firstOpeningRequest = openedPort.requests.length - 1;
  const firstMirrorRequest = openedPort.mirrorRequests.length;
  const lastScan: unknown = openedPort.requests.at(-1);
  assert.ok(lastScan && typeof lastScan === 'object' && 'scanOpen' in lastScan);
  assert.equal(nativeSource.sha256, await precomputeSha256(nativeSource.bytes));
  assert.ok(saveWorker.hasOpeningScan!(nativeSource.bytes));
  const idleTasks: (() => void)[] = [];
  let renameReady: Promise<boolean> | undefined;
  const stopPreparation = giveSaveWorkerDocumentBases(app, {
    generation: saveWorker.generation,
    seed: saveWorker.seed,
    forget: () => { },
    hasOpeningScan: saveWorker.hasOpeningScan,
    onMergeRetired: saveWorker.onMergeRetired,
    prepareRename: (document, source) => (renameReady = saveWorker.prepareRename!(document, source)),
  }, run => { idleTasks.push(run); });
  try {
    idleTasks.shift()!();
    assert.ok(renameReady, 'Met een openingsscan start O0 al op het eerste rustmoment.');
    assert.ok(await renameReady);
  } finally { stopPreparation(); }
  const preparation: unknown = openedPort.requests.at(-1);
  assert.ok(preparation && typeof preparation === 'object' && 'prepareRename' in preparation);
  const input = preparation.prepareRename as { opening: number; source: { bytes?: Uint8Array } };
  assert.ok(input.opening > 0 && !input.source.bytes, 'O0 neemt de openingsscan over zonder de bronbytes opnieuw te versturen.');
  assert.equal(saveWorker.hasOpeningScan!(nativeSource.bytes), false);
  assert.equal(openedPort.mirrors.opened, undefined, 'De openingsindex wordt door de documentspiegel overgenomen.');
  await flushRecoveryNow();
  for (const [taskId, label] of [[data.tasks[0].id, 'Naam met é en een langere WBS'], [data.tasks[1].id, 'Kort']] as const) {
    now += 1_000;
    const previous = app.getState().ifcSource!;
    app.getState().updateTask(taskId, { name: label });
    const savedInput = app.getState();
    const expected = await prepareIfcWrite(buildWriteIFCInput(savedInput, 'merge'), previous);
    const knownSnapshot = serializeRecoverySnapshot(savedInput);
    serialized = [];
    let entered!: () => void;
    const snapshotStarted = new Promise<void>(resolve => { entered = resolve; });
    const background = label === 'Kort' ? { project: savedInput.project.name, entered, aborted: false } : undefined;
    heldSnapshot = background;
    const runningSnapshot = background ? flushRecoveryNow() : undefined;
    if (background) await snapshotStarted;
    let placements = 0;
    let crashFailure: unknown;
    const checkCrash = async (version: Uint8Array | undefined) => {
      const crashed = await loadRecovery();
      const doc = crashed.docs.find(d => d.id === nativeDocument)!;
      assert.equal(doc.ifcSource?.sha256, previous.sha256);
      assert.equal(doc.ifcSource?.pendingSha256, expected.sha256);
      assert.ok(doc.ifc.includes('OPS_RecoveryForeignSource'));
      assert.ok(!doc.ifc.includes('Vreemde koppeling'));
      const recovered = await readRecoveryDocument(doc, crashed.archives, true);
      const oracle = await readRecoveryDocument({ ...doc, ifc: knownSnapshot }, crashed.archives, true);
      assert.deepEqual([recovered.project, recovered.tasks, recovered.resources, recovered.sequences, recovered.ifcGlobalIds],
        [oracle.project, oracle.tasks, oracle.resources, oracle.sequences, oracle.ifcGlobalIds]);
      assert.deepEqual(recovered.assignments.map(({ id: _id, ...fields }) => fields),
        oracle.assignments.map(({ id: _id, ...fields }) => fields));
      assert.equal(recovered.tasks.find(t => t.id === taskId)?.name, label);
      assert.equal(recovered.sourceRestored ?? false, !!version);
      assert.equal(recovered.filePath, version ? nativePath : null);
      if (version) assert.equal(recovered.ifcSource?.sha256, await precomputeSha256(version));
      const flagOff = await readRecoveryDocument(doc, crashed.archives, false);
      assert.equal(flagOff.filePath, null);
      assert.equal(flagOff.recoveryForeignSource?.sha256, previous.sha256);
    };
    internals.invoke = async (...args) => {
      if (args[0] !== 'place_file_exclusive') return invoke(...args);
      placements++;
      try {
        if (placements === 1) {
          await checkCrash(previous.bytes);
          writeFileSync(nativePath, previous.bytes.subarray(0, 511));
          try { await checkCrash(undefined); } finally { writeFileSync(nativePath, previous.bytes); }
        }
        const result = await invoke(...args);
        if (placements === 2) await checkCrash(expected.bytes);
        return result;
      } catch (error) {
        crashFailure = error;
        throw error;
      }
    };
    await app.getState().saveFile();
    await runningSnapshot;
    if (crashFailure) throw crashFailure;
    if (background) assert.equal(background.aborted, true, 'De bewezen kandidaat haalt een lopende herstelschrijver in.');
    assert.equal(placements, 2);
    assert.equal(app.getState().isDirty, false);
    assert.equal(app.getState().ifcSource?.renameProof?.checked, 'rename');
    assert.deepEqual(new Uint8Array(readFileSync(nativePath)), expected.bytes);
    assert.ok(!serialized.includes(savedInput.project.name), 'De vervanging hergebruikt de bewezen kandidaat vóór en na plaatsing.');
    const committed = (await loadRecovery()).docs.find(d => d.id === nativeDocument)!;
    assert.equal(committed.ifcSource?.sha256, expected.sha256);
    assert.equal(committed.ifcSource?.pendingSha256, undefined);
  }
  const sourcePorts = ports.slice(ports.indexOf(openedPort));
  const saveRequests = sourcePorts.flatMap((port, index) => port.requests.slice(index === 0 ? firstOpeningRequest : 0));
  assert.deepEqual(saveRequests.map(({ id: _id, ...request }) => Object.keys(request)),
    [['scanOpen'], ['prepareRename'], ['rename'], ['rename']], 'Eén scan en één O0 voor beide opslagen, zonder volledige save-job.');
  const mirrorRequests = sourcePorts.flatMap((port, index) => port.mirrorRequests.slice(index === 0 ? firstMirrorRequest : 0));
  assert.ok(!mirrorRequests.some(request => 'seed' in request && request.seed === nativeDocument),
    'De mergebron krijgt geen gewone writerinvoer naast O0.');
  console.log('OK de herstelsnapshot uit hergebruik bewaart de bewerking vóór plaatsing, bij een kapot doel en na plaatsing');

  const otherRow = [...native.matchAll(/^#\d+=IFCTASK\(.*;$/gm)][1][0];
  const spelling = otherRow.replace('IFCTASK(', 'IFCTASK( ');
  const noncanonical = new TextEncoder().encode(decoder.decode(nativeBytes).replace(otherRow, spelling));
  const { store: different } = createAppStoreContext();
  different.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
  await different.getState().openOpenedFile({ name: 'variant.ifc', content: '', bytes: noncanonical, ref: null });
  const differentSource = different.getState().ifcSource!;
  assert.equal(nativeRenameIndex(differentSource), undefined, 'Een afwijkend onberoerd taakrecord vraagt de volledige voorbereiding.');
  different.getState().updateTask(data.tasks[0].id, { name: 'De enige bewerkte naam' });
  const variant = await prepareIfcWrite(buildWriteIFCInput(different.getState(), 'merge'), differentSource);
  const originalLabel = otherRow.split('=')[0] + '=IFCTASK(';
  const variantText = decoder.decode(variant.bytes);
  assert.ok(variantText.includes(originalLabel) && !variantText.includes(originalLabel + ' '));
  console.log('OK alleen de hernoemingsrecords vergelijken mist normalisatie van een andere taak');

  const scheduled: (() => void)[] = [];
  const drain = () => { while (scheduled.length) scheduled.shift()!(); };
  const models = createAppStoreContext().store;
  models.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
  await models.getState().openOpenedFile({ name: 'eerste.ifc', content: '', bytes: foreign, ref: null });
  const modelA = models.getState().activeDocumentId;
  const replay = new InProcessWorker('manual');
  const scheduler = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => replay });
  const unsubscribe = giveSaveWorkerDocumentBases(models, scheduler, action => { scheduled.push(action); });
  try {
    drain();
    await waitFor(() => { drain(); return replay.requests.length === 1; }, 'De eerste modelvoorbereiding wacht op de worker.');
    await models.getState().openOpenedFile({ name: 'tweede.ifc', content: '', bytes: foreign, ref: null });
    const modelB = models.getState().activeDocumentId;
    assert.notEqual(modelA, modelB);
    drain();
    await new Promise(resolve => setTimeout(resolve, 0));
    drain();
    assert.equal(replay.requests.length, 1, 'De tweede voorbereiding wacht op een vrije worker.');
    replay.start();
    await replay.answer(0);
    await waitFor(() => { drain(); return replay.requests.length === 2; }, 'De tweede voorbereiding komt na het eerste antwoord terug.');
    const next = replay.requests[1]!;
    assert.ok('prepareRename' in next && next.prepareRename && typeof next.prepareRename === 'object'
      && 'document' in next.prepareRename && next.prepareRename.document === modelB);
    await replay.answer(1);
    assert.ok(replay.mirrors.renames.get(modelA)?.confirmed && replay.mirrors.renames.get(modelB)?.confirmed);
    await models.getState().switchDocument(modelA);
    drain();
    assert.equal(replay.requests.length, 2, 'Het vorige tabblad behoudt zijn index.');
    await models.getState().openOpenedFile({ name: 'derde.ifc', content: '', bytes: foreign, ref: null });
    const modelC = models.getState().activeDocumentId;
    assert.ok(modelC !== modelA && modelC !== modelB);
    await waitFor(() => { drain(); return replay.requests.length === 3; }, 'Het derde model bereidt zich voor.');
    await replay.answer(2, async () => {
      assert.ok(replay.mirrors.renames.has(modelC), 'De handler is met het derde model begonnen.');
      const beforeClose = replay.mirrorRequests.length;
      assert.ok(models.getState().closeDocument(modelC));
      const forgottenC = replay.mirrorRequests.slice(beforeClose).find(message => 'forget' in message && message.forget === modelC)!;
      assert.ok(forgottenC);
      await replay.mirror(forgottenC);
      assert.equal(replay.mirrors.renames.has(modelC), false, 'De worker ontvangt de sluiting vóór het antwoord.');
    });
    await scheduler.mergeQueueIdle?.();
    assert.equal(replay.terminated, false, 'Het sluiten van een model laat de andere modellen op dezelfde worker.');
    assert.equal(replay.mirrors.renames.has(modelC), false, 'Een laat antwoord brengt een gesloten model niet terug.');
    assert.ok(replay.mirrors.renames.get(modelA)?.confirmed && replay.mirrors.renames.get(modelB)?.confirmed);
    await models.getState().openOpenedFile({ name: 'ander-derde.ifc', content: '', bytes: foreign, ref: null });
    const otherC = models.getState().activeDocumentId;
    await waitFor(() => { drain(); return replay.requests.length === 4; }, 'Het nieuwe derde model bereidt zich voor.');
    await replay.answer(3);
    await scheduler.mergeQueueIdle?.();
    assert.ok(replay.mirrors.renames.get(otherC)?.confirmed);
    models.getState().updateTask(leaf.id, { name: 'Kandidaat van het derde tabblad' });
    const staged = scheduler.compute({
      kind: 'merge', checkRename: true, source: models.getState().ifcSource!, input: buildWriteIFCInput(models.getState(), 'merge'),
      keepRenameCandidate: true,
    }, undefined, otherC);
    await waitFor(() => replay.requests.length === 5, 'Het derde tabblad maakt een kandidaat.');
    await replay.answer(4);
    assert.ok((await staged).prepared);
    assert.ok(replay.mirrors.renames.get(otherC)?.candidate);
    const beforeClose = replay.mirrorRequests.length;
    assert.ok(models.getState().closeDocument(otherC));
    await replay.mirror(replay.mirrorRequests.slice(beforeClose).find(message => 'forget' in message && message.forget === otherC)!);
    assert.equal(replay.mirrors.renames.has(otherC), false);
    assert.ok(replay.mirrors.renames.get(modelA)?.confirmed);
    models.getState().openAsDocument({ ...original, ifcSource: undefined }, { name: 'gewoon.ifc', ref: null });
    const disableFrom = replay.mirrorRequests.length;
    models.setState(state => { state.ui.featureFlags = {}; });
    const disabled = replay.mirrorRequests.slice(disableFrom);
    assert.ok(disabled.some(request => 'forget' in request && request.forget === modelA));
    assert.ok(disabled.some(request => 'forget' in request && request.forget === modelB));
    await waitFor(() => replay.terminated, 'De worker zonder resterend modelbewijs stopt.');
  } finally { unsubscribe(); scheduler.dispose(); }
  console.log('OK twee geopende modellen krijgen elk hun beurt en uitzetten op een gewoon tabblad vergeet beide');

  const expiringPorts: InProcessWorker[] = [];
  const expiring = createIfcSaveWorker({ reuseMergeSource: true, mergeIndexLifetimeMs: 1, createWorker: () => {
    const port = new InProcessWorker();
    expiringPorts.push(port);
    return port;
  } });
  const stopExpiringBases = giveSaveWorkerDocumentBases(models, expiring, action => { scheduled.push(action); });
  try {
    drain();
    const plainDocument = models.getState().activeDocumentId;
    assert.ok(expiringPorts[0]?.mirrorRequests.some(request => 'seed' in request && request.seed === plainDocument));
    assert.equal(await expiring.prepareRename!(coldDocument, coldSource), true);
    await waitFor(() => expiringPorts[0].terminated, 'De bevestigde bronindex vervalt ook zonder nieuwe bewerking.');
    const newPort = expiringPorts[1];
    assert.ok(newPort?.mirrorRequests.some(request => 'seed' in request && request.seed === plainDocument),
      'De vervangende worker krijgt de gewone opslagbasis vóór de volgende gebruikersactie, ook zonder volgend idle-moment.');
    await expiring.compute({ kind: 'writer', input: buildWriteIFCInput(models.getState(), 'merge') }, undefined, plainDocument);
    const ordinary = newPort.requests.at(-1)?.job;
    assert.ok(ordinary?.kind === 'writer' && ordinary.delta.base !== null);
  } finally { stopExpiringBases(); expiring.dispose(); }
  console.log('OK een herbruikbare modelindex houdt een worker slechts tijdelijk vast');

  const interruptedPort = new InProcessWorker('manual');
  const replacementPort = new InProcessWorker();
  let starts = 0;
  const interruptible = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => starts++ === 0 ? interruptedPort : replacementPort });
  const stopInterruptibleBases = giveSaveWorkerDocumentBases(models, interruptible, action => { scheduled.push(action); });
  try {
    drain();
    const plainDocument = models.getState().activeDocumentId;
    assert.ok(interruptedPort.mirrorRequests.some(request => 'seed' in request && request.seed === plainDocument));
    const preparing = interruptible.prepareRename!(coldDocument, coldSource);
    await waitFor(() => interruptedPort.requests.length === 1, 'De modelvoorbereiding wacht op haar antwoord.');
    await interruptible.compute({ kind: 'writer', input: buildWriteIFCInput(models.getState(), 'merge') }, undefined, plainDocument);
    assert.equal(await preparing, false);
    assert.ok(interruptedPort.terminated);
    const ordinary = replacementPort.requests.at(-1)?.job;
    assert.ok(ordinary?.kind === 'writer' && ordinary.delta.base !== null,
      'De gewone opslag houdt haar basis als zij een lopende modelvoorbereiding onderbreekt.');
  } finally { stopInterruptibleBases(); interruptible.dispose(); }

  await app.getState().switchDocument(coldDocument);
  assert.equal(app.getState().activeDocumentId, coldDocument);
  await checkLifecycle('export zonder gebouwmodel behoudt het hernoembewijs voor Ctrl+S', async () => {
    const source = app.getState().ifcSource!;
    const currentPort = ports.at(-1)!;
    const target = join(fileDirectory, 'alleen-planning.ifc');
    app.getState().updateTask(leaf.id, { name: 'Hernoeming bij export zonder gebouwmodel' });
    const restoreDialog = internals.invoke;
    internals.invoke = async (...args) => args[0] === 'plugin:dialog|save' ? target : restoreDialog(...args);
    setPlanOnlyAsker(async () => true);
    try {
      const exported = await app.getState().exportAs('ifc', { withoutBuildingModel: true });
      assert.ok(exported.ok && !exported.cancelled);
    } finally { resetPlanOnlyAsker(); internals.invoke = restoreDialog; }
    assert.equal(app.getState().ifcSource, source);
    assert.equal((await readIfcBytes(readFileSync(target))).ifcSource?.buildingModel, false);
    const requestCount = currentPort.requests.length;
    await app.getState().saveFile();
    assert.equal(app.getState().isDirty, false);
    assert.equal(app.getState().ifcSource?.renameProof?.checked, 'rename');
    assert.equal(currentPort.requests.length, requestCount + 1);
    assert.ok('rename' in currentPort.requests.at(-1)!);
    assert.equal((await readIfcBytes(readFileSync(coldPath))).tasks.find(task => task.id === leaf.id)?.name,
      'Hernoeming bij export zonder gebouwmodel');
  });

  await checkLifecycle('volledige modelexport bouwt geen hernoemindex en draagt haar bytes over', async () => {
    await app.getState().openOpenedFile({ name: 'verse-exportbron.ifc', content: '', bytes: foreign, ref: null });
    const exportDocument = app.getState().activeDocumentId;
    assert.notEqual(exportDocument, coldDocument);
    const source = app.getState().ifcSource!;
    const target = join(fileDirectory, 'volledige-modelkopie.ifc');
    app.getState().updateTask(leaf.id, { description: 'Bewerking die de volledige export gebruikt' });
    const restoreDialog = internals.invoke, refAt = StepIndex.prototype.refAt;
    let built = 0;
    internals.invoke = async (...args) => args[0] === 'plugin:dialog|save' ? target : restoreDialog(...args);
    StepIndex.prototype.refAt = function (part, position) {
      if (position === 1 && this.type(part) === 'IFCWORKSCHEDULE' && /at renameIndex\b/.test(new Error().stack ?? '')) built++;
      return refAt.call(this, part, position);
    };
    try {
      const exported = await app.getState().exportAs('ifc');
      assert.ok(exported.ok && !exported.cancelled);
      assert.equal(app.getState().ifcSource, source);
      const currentPort = ports.at(-1)!;
      const job = currentPort.requests.at(-1)?.job;
      assert.ok(job?.kind === 'merge' && job.exportCopy);
      assert.deepEqual([built, currentPort.sentBack.at(-1)?.byteLength], [0, 0]);
      assert.equal((await readIfcBytes(readFileSync(target))).ifcSource?.buildingModel, true);
    } finally {
      internals.invoke = restoreDialog;
      StepIndex.prototype.refAt = refAt;
      app.getState().closeDocument(exportDocument);
      await app.getState().switchDocument(coldDocument);
    }
  });

  await checkLifecycle('AutoSave bevestigt de compacte kandidaat van een inactief model', async () => {
    const source = app.getState().ifcSource!;
    const currentPort = ports.at(-1)!;
    let rhythmAt = 0;
    app.getState().updateTask(leaf.id, { name: 'Hernoemd door AutoSave' });
    app.getState().setAutoSaveToFile(true);
    const auto = createFileAutoSaveController({
      getState: app.getState, enabled: () => true, compute: saveWorker.compute, now: () => rhythmAt,
    });
    const plain = app.getState().newDocument();
    try {
      auto.observe();
      rhythmAt += 31_000;
      const requestCount = currentPort.requests.length;
      await auto.flushModels();
      assert.equal(app.getState().activeDocumentId, plain);
      assert.equal(currentPort.requests.length, requestCount + 1);
      const sent = currentPort.requests.at(-1)!;
      assert.ok('rename' in sent);
      assert.deepEqual(sent.rename, {
        document: coldDocument, sha256: source.sha256, schemaName: source.schemaName,
        edit: { id: leaf.id, name: 'Hernoemd door AutoSave' }, keepRenameCandidate: true,
      });
      const saved = app.getState().getOpenDocumentPayloads().find(doc => doc.id === coldDocument)!.payload;
      assert.equal(saved.isDirty, false);
      assert.equal(saved.ifcSource?.renameProof?.checked, 'rename');
      await waitFor(() => currentPort.mirrors.renames.get(coldDocument)?.confirmed?.sha256 === saved.ifcSource?.sha256,
        'De bevestiging staat op het juiste document.');
      assert.equal(currentPort.mirrors.renames.get(coldDocument)?.candidate, undefined);
      assert.equal((await readIfcBytes(readFileSync(coldPath))).tasks.find(task => task.id === leaf.id)?.name, 'Hernoemd door AutoSave');
    } finally {
      app.getState().setAutoSaveToFile(false);
      await app.getState().switchDocument(coldDocument);
    }
  });

  await checkLifecycle('geweken AutoSave verwerpt alleen zijn kandidaat', async () => {
    const source = app.getState().ifcSource!;
    const currentPort = ports.at(-1)!;
    const before = currentPort.mirrors.renames.get(coldDocument)?.confirmed;
    assert.ok(before);
    let rhythmAt = 0, queued: Promise<void> | undefined;
    const compute: typeof saveWorker.compute = async (job, stop, document) => {
      const output = await saveWorker.compute(job, stop, document);
      assert.ok(currentPort.mirrors.renames.get(coldDocument)?.candidate);
      queued = runProjectFileWrite(async () => {}, () => undefined);
      return output;
    };
    compute.finishRename = saveWorker.compute.finishRename;
    app.getState().updateTask(leaf.id, { name: 'Hernoemd nadat AutoSave week' });
    app.getState().setAutoSaveToFile(true);
    try {
      const auto = createFileAutoSaveController({
        getState: app.getState, enabled: () => true, compute, now: () => rhythmAt,
      });
      auto.observe();
      rhythmAt += 31_000;
      await auto.flushModels();
      assert.ok(queued);
      await queued;
    } finally { app.getState().setAutoSaveToFile(false); }
    await waitFor(() => !currentPort.mirrors.renames.get(coldDocument)?.candidate, 'De geweken kandidaat wordt losgelaten.');
    assert.equal(currentPort.mirrors.renames.get(coldDocument)?.confirmed, before);
    assert.equal(app.getState().ifcSource, source);
    assert.deepEqual(new Uint8Array(readFileSync(coldPath)), source.bytes);
    const requestCount = currentPort.requests.length;
    await app.getState().saveFile();
    assert.equal(currentPort.requests.length, requestCount + 1);
    assert.ok('rename' in currentPort.requests.at(-1)!);
    assert.equal((await readIfcBytes(readFileSync(coldPath))).tasks.find(task => task.id === leaf.id)?.name, 'Hernoemd nadat AutoSave week');
  });

  await checkLifecycle('writerinvoer en verouderde afronding raken bevestigde en wachtende index niet', async () => {
    const source = app.getState().ifcSource!;
    const currentPort = ports.at(-1)!;
    await waitFor(() => currentPort.mirrors.renames.get(coldDocument)?.confirmed?.sha256 === source.sha256,
      'De laatste echte opslag is als bron bevestigd.');
    const confirmed = currentPort.mirrors.renames.get(coldDocument)!.confirmed;
    app.getState().updateTask(leaf.id, { name: 'Eerste wachtende kandidaat' });
    const stage = async () => (await saveWorker.compute({
      kind: 'merge', checkRename: true, source, input: buildWriteIFCInput(app.getState(), 'merge'), keepRenameCandidate: true,
    }, undefined, coldDocument)).prepared!.source;
    const firstCandidate = await stage();
    app.getState().updateTask(leaf.id, { name: 'Tweede wachtende kandidaat' });
    const secondCandidate = await stage();
    const candidate = currentPort.mirrors.renames.get(coldDocument)!.candidate;
    assert.equal(candidate?.sha256, secondCandidate.sha256);
    const copyJob = { kind: 'merge', checkRename: true, source, input: buildWriteIFCInput(app.getState(), 'merge') } as const;
    assert.equal((await saveWorker.compute(copyJob, undefined, coldDocument)).prepared?.source.renameProof?.checked, 'rename');
    app.getState().updateTask(leaf.id, { description: 'Volledige kopie tijdens wachtende kandidaat' });
    const { response, transfer } = await handleIfcSaveRequest({ id: 12, job: { ...copyJob, document: coldDocument, exportCopy: true,
      source: structuredClone(source), input: buildWriteIFCInput(app.getState(), 'merge') } }, currentPort.mirrors);
    assert.ok('result' in response && response.result.kind === 'merge');
    const sentBytes = response.result.prepared.bytes;
    const fullCopy = structuredClone(response.result, { transfer });
    assert.equal(fullCopy.prepared.source.renameProof?.checked, 'full');
    assert.equal(sentBytes.byteLength, 0);
    assert.equal(currentPort.mirrors.renames.get(coldDocument)?.candidate, candidate);
    saveWorker.compute.finishRename!(coldDocument, undefined, firstCandidate);
    saveWorker.compute.finishRename!(coldDocument, firstCandidate);
    currentPort.postMessage({ finishRename: { document: coldDocument, sha256: firstCandidate.sha256 } });
    currentPort.postMessage({ seed: coldDocument, part: { index: 3, base: null, version: 777, ops: [], done: true } });
    await saveWorker.compute({ kind: 'writer', input: buildWriteIFCInput(app.getState(), 'merge') }, undefined, coldDocument);
    assert.equal(currentPort.mirrors.renames.get(coldDocument)?.confirmed, confirmed);
    assert.equal(currentPort.mirrors.renames.get(coldDocument)?.candidate, candidate);
    saveWorker.compute.finishRename!(coldDocument, undefined, secondCandidate);
    await waitFor(() => !currentPort.mirrors.renames.get(coldDocument)?.candidate, 'Alleen de tweede kandidaat wordt losgelaten.');
    assert.equal(currentPort.mirrors.renames.get(coldDocument)?.confirmed, confirmed);
  });

  await checkLifecycle('verlopen voorbereiding van tweede model gebruikt een verse worker', async () => {
    const stagedPorts: InProcessWorker[] = [];
    const modelStore = createAppStoreContext().store;
    modelStore.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
    await modelStore.getState().openOpenedFile({ name: 'termijn-eerste.ifc', content: '', bytes: foreign, ref: null });
    const timer = globalThis.setTimeout;
    let expire: (() => void) | undefined;
    const lease = 827;
    globalThis.setTimeout = Object.assign((fn: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => {
      if (delay !== lease) return timer(fn, delay, ...args);
      expire = () => fn(...args);
      return timer(() => undefined, 60_000);
    }, timer);
    const client = createIfcSaveWorker({ reuseMergeSource: true, mergeIndexLifetimeMs: lease, createWorker: () => {
      const port = new InProcessWorker('manual');
      stagedPorts.push(port);
      return port;
    } });
    const stop = giveSaveWorkerDocumentBases(modelStore, client, action => { scheduled.push(action); });
    try {
      await waitFor(() => { drain(); return stagedPorts[0]?.requests.length === 1; }, 'Eerste model komt bij de worker.');
      const old = stagedPorts[0];
      old.start();
      await old.answer(0);
      await waitFor(() => !!expire, 'Eerste index bewaart een modeltermijn.');
      await modelStore.getState().openOpenedFile({ name: 'termijn-tweede.ifc', content: '', bytes: foreign, ref: null });
      await waitFor(() => { drain(); return old.requests.length === 2; }, 'Tweede model bereidt zich voor.');
      expire?.();
      await old.answer(1);
      await waitFor(() => { drain(); return stagedPorts[1]?.requests.length === 1; },
        'Na de verlopen termijn keert de actieve bron terug in een verse worker.');
      assert.ok(old.terminated);
      const fresh = stagedPorts[1], state = modelStore.getState();
      fresh.start();
      await fresh.answer(0);
      await client.mergeQueueIdle?.();
      state.updateTask(leaf.id, { name: 'Compact na vervanging van de worker' });
      const saving = client.compute({ kind: 'merge', checkRename: true, keepRenameCandidate: true, input: buildWriteIFCInput(modelStore.getState(), 'merge'),
        source: state.ifcSource! }, undefined, state.activeDocumentId);
      await waitFor(() => fresh.requests.length === 2, 'De opslag vraagt de hernoeming aan.');
      assert.ok('rename' in fresh.requests[1]);
      await fresh.answer(1);
      const candidate = (await saving).prepared!.source;
      assert.equal(candidate.renameProof?.checked, 'rename');
      assert.ok(client.hasRenameSource?.(state.activeDocumentId, state.ifcSource!));
      assert.ok(client.hasRenameSource?.(state.activeDocumentId, candidate));
      fresh.fail('Gebroken worker met een bevestigde bron en een kandidaat');
      assert.equal(client.hasRenameSource?.(state.activeDocumentId, state.ifcSource!), false);
      assert.equal(client.hasRenameSource?.(state.activeDocumentId, candidate), false);
      await waitFor(() => { drain(); return stagedPorts[2]?.requests.length === 1; }, 'Na een crash wordt alleen de actieve bron hersteld.');
      const replaced = stagedPorts[2];
      replaced.start();
      await replaced.answer(0);
      await client.mergeQueueIdle?.();
      client.compute.finishRename!(state.activeDocumentId, candidate);
      assert.equal(replaced.mirrors.renames.get(state.activeDocumentId)?.confirmed?.sha256, state.ifcSource!.sha256);
      assert.equal(replaced.mirrors.renames.get(state.activeDocumentId)?.candidate, undefined);
    } finally { stop(); client.dispose(); globalThis.setTimeout = timer; }
  });
} finally {
  globalThis.Date = fullClock;
  unregisterRecovery();
  internals.invoke = invoke;
  ipc.dispose();
  saveWorker.dispose();
  rmSync(fileDirectory, { recursive: true, force: true });
}

assert.deepEqual(failures, []);
checkVoltooid();
