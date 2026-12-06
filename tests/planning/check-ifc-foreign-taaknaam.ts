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
import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import type { IFCWriteInput } from '@/state/ifcSaveInput';
import type { IfcSaveWorkerRequest } from '@/services/ifc/saveWorker/ifcSaveProtocol';
import { taskColumnId } from '@/engine/taskGrid/fieldIds';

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
const { giveSaveWorkerDocumentBases } = await import('@/state/saveWorkerBase');
const { setPlanOnlyAsker, resetPlanOnlyAsker } = await import('@/services/ifc/planOnlyQuestion');
const { StepIndex } = await import('@/services/ifc/foreign/stepScanner');
const { createFileAutoSaveController } = await import('@/services/actualAutosave/fileAutoSave');
const { runProjectFileWrite } = await import('@/services/fileAccess/writeCoordinator');

const { handleIfcSaveRequest, WorkerMirrors } = await import('@/services/ifc/saveWorker/ifcSaveProtocol');
async function guardedOracle(input: IFCWriteInput, source: IfcSource) {
  const { response } = await handleIfcSaveRequest({ id: 1, job: { kind: 'merge', document: 'volledige referentie',
    source, input, checkRename: true, keepRenameCandidate: true } }, new WorkerMirrors());
  assert('result' in response && response.result.kind === 'merge');
  return response.result.prepared;
}
const failures: unknown[] = [];
const checkLifecycle = async (label: string, run: () => Promise<void>) => {
  try { await run(); console.log(`OK ${label}`); }
  catch (error) { console.error(`XX ${label}`, error); failures.push(error); }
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
let holdOpening: ((release: (refuse?: boolean) => void) => void) | undefined;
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
  override postMessage(message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
    const request = message as IfcSaveWorkerRequest;
    if (!('bindOpening' in request) || !holdOpening) return super.postMessage(message, options);
    const notify = holdOpening;
    holdOpening = undefined;
    notify(refuse => {
      if (refuse) {
        this.mirrors.openings.delete(request.bindOpening.opening);
        this.emit({ id: request.id, openingProof: null, retainedSourceScan: false });
      } else super.postMessage(message, options);
    });
  }
}
const saveWorker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => {
  const port = new RenameProbeWorker();
  ports.push(port);
  return port;
} });
const { store: app } = createAppStoreContext({
  ifcSaveCompute: saveWorker.compute, scanIfcForSave: saveWorker.scanIfcForSave,
});
const bindOpening = saveWorker.bindOpeningSource!;
let activationProof: Promise<boolean> | undefined;
saveWorker.bindOpeningSource = (document, source) => (activationProof = bindOpening(document, source));
const unsubscribe = giveSaveWorkerDocumentBases(app, saveWorker, () => {});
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
  await checkLifecycle('alleen een activerende openpoging draagt het openingsbewijs over', async () => {
    const externalPath = join(fileDirectory, 'externe-bron.ifc');
    writeFileSync(externalPath, foreign);
    const livePorts = () => ports.filter(port => !port.terminated);
    const retained = () => livePorts().reduce((count, port) => count + port.mirrors.openings.size + port.mirrors.sourceScans.size, 0);
    const scanCount = () => ports.reduce((count, port) => count + port.requests.filter(request => 'scanOpen' in request).length, 0);
    const finishReleases = () => Promise.all(livePorts().flatMap(port => port.mirrorRequests
      .filter(request => 'forgetOpening' in request).map(request => port.mirror(request))));
    for (let read = 0; read < 8; read++) {
      assert.ok(await app.getState().parseExternalSource(externalPath));
      assert.equal(retained(), 0, 'Een externe relatielezing bewaart geen openingsscan.');
    }
    assert.equal(scanCount(), 0, 'Een externe relatielezing gebruikt de openingsworker niet.');

    const document = app.getState().activeDocumentId;
    const open = { name: 'model.ifc', content: '', bytes: foreign, ref: null } as const;
    const activate = app.getState().openAsDocument;
    app.setState({ openAsDocument: () => { throw new Error('proef: activering mislukt'); } });
    try { await app.getState().openOpenedFile(open); }
    finally { app.setState({ openAsDocument: activate }); }
    await finishReleases();
    assert.equal(retained(), 0, 'Een mislukte activering geeft zijn scan vrij.');

    let held = true;
    let parsed!: () => void;
    const parsedFirst = new Promise<void>(resolve => { parsed = resolve; });
    const opening = app.getState().openOpenedFile(open, undefined, {
      waitWhile: () => { parsed(); return held; }, stale: () => true,
    });
    try {
      await parsedFirst;
      assert.equal(retained(), 1);
      const before = scanCount();
      await app.getState().openOpenedFile({ ...open, bytes: foreign.slice() }, undefined, { stale: () => true });
      assert.equal(retained(), 1, 'Een tweede geannuleerde openpoging laat de eigen scan van de eerste poging staan.');
      assert.equal(scanCount(), before);
    } finally { held = false; await opening; }
    await finishReleases();
    assert.equal(retained(), 0);

    await app.getState().openOpenedFile(open, undefined, { existingDocument: () => document });
    await finishReleases();
    assert.equal(retained(), 0, 'Een vervangen openpoging geeft zijn scan vrij.');
    await app.getState().openOpenedFile({ ...open, bytes: new TextEncoder().encode('Geen IFC') });
    await finishReleases();
    assert.equal(retained(), 0, 'Een mislukte lezing laat geen scan achter.');

    app.setState(state => { state.ui.featureFlags = {}; });
    const before = scanCount();
    try { await app.getState().openOpenedFile({ ...open, content: text, bytes }); }
    finally { app.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; }); }
    assert.equal(app.getState().activeDocumentId, document);
    assert.equal(app.getState().ifcSource, null);
    assert.equal(scanCount(), before, 'De modelweigering met de vlag uit gebruikt de openingsworker niet.');
    assert.equal(retained(), 0);
  });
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
  await checkLifecycle('een bevestigde hernoemindex overleeft het wegvallen van de opslagworker', async () => {
    const retired = ports.at(-1)!;
    retired.fail('opslagworker beëindigd');
    assert.ok(retired.terminated);
    app.getState().updateTask(leaf.id, { name: 'Dezelfde bron na vervanging van de worker' });
    const output = await saveWorker.compute({ kind: 'merge', checkRename: true, source: committed,
      input: buildWriteIFCInput(app.getState(), 'merge') }, undefined, active);
    assert.notEqual(ports.at(-1), retired);
    assert.equal(output.prepared?.source.renameProof?.checked, 'rename');
    assert.equal(app.getState().ifcSource, committed);
  });
  app.getState().updateTask(leaf.id, { name: 'Dezelfde hernoeming na annuleren' });
  const dialog = internals.invoke;
  internals.invoke = async (...args) => args[0] === 'plugin:dialog|save' ? null : dialog(...args);
  try { await app.getState().saveFileAs(); } finally { internals.invoke = dialog; }
  assert.ok(app.getState().isDirty);
  assert.equal(app.getState().ifcSource, committed);
  assert.ok('rename' in ports.at(-1)!.requests.at(-1)!);
  const copy = await saveWorker.compute({ kind: 'merge', checkRename: true, source: committed,
    input: buildWriteIFCInput(app.getState(), 'merge') }, undefined, active);
  assert.equal(copy.prepared?.source.renameProof?.checked, 'rename');
  assert.equal(app.getState().ifcSource, committed);
  await app.getState().saveFile();
  assert.ok('rename' in ports.at(-1)!.requests.at(-1)!, 'Dezelfde bewerking blijft bewezen na annuleren en een exportkopie.');
  assert.equal(app.getState().ifcSource?.renameProof?.checked, 'rename');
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
  assert.equal(refusedProjections, 1, 'De algemene projectie wordt afgewezen om de bewaakte terugval te toetsen.');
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
  assert.equal(coldSource.renameProof, undefined);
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
  assert.equal(first.renameProof?.checked, 'full');
  const request = ports.at(-1)?.requests.at(-1);
  assert.ok(request?.job.kind === 'merge', 'De eerste opslag zonder openingsbewijs loopt via de bewaakte writer.');
  assert.deepEqual(new Uint8Array(readFileSync(coldPath)), firstOracle.bytes);
  assert.deepEqual(first.bytes, firstOracle.bytes);
  assert.equal((await readIfcBytes(first.bytes)).tasks.find(task => task.id === summary.id)?.name, 'Eerste hernoeming na openen');
  console.log('OK de eerste Ctrl+S zonder openingsbewijs gebruikt de bewaakte writer');

  const { nativeRenameFixture } = await import('./ifcNativeRenameFixture');
  const { nativeRenameIndex } = await import('@/services/ifc/foreign/mergeNativeRename');
  const { data, bytes: nativeBytes } = nativeRenameFixture();
  const nativePath = join(fileDirectory, 'native-ifc-hernoeming.ifc');
  writeFileSync(nativePath, nativeBytes);
  await app.getState().openOpenedFile({ name: 'native-ifc-hernoeming.ifc', content: '', bytes: nativeBytes,
    ref: { kind: 'path', path: nativePath } });
  let nativeDocument = app.getState().activeDocumentId;
  const nativeSource = (await app.getState().ifcSourceOf(nativeDocument))!;
  assert.ok(nativeRenameIndex(nativeSource)?.recoveryPlan, 'De native planning met een vreemde relatie heeft direct bronbewijs.');
  const openingPort = ports.at(-1)!;
  const openingRequest = openingPort.requests.map(message => 'scanOpen' in message).lastIndexOf(true);
  const openingRequests: IfcSaveWorkerRequest[] = openingPort.requests.slice();
  const openingProof = await activationProof;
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
    try { await app.getState().saveFile(); } finally { internals.invoke = dialog; }
    assert.equal(app.getState().ifcSource?.renameProof?.checked, 'rename',
      'De eerste Ctrl+S na activering gebruikt het openingsbewijs voor een bewezen hernoeming.');
    if (label !== 'Kort') {
      const request = openingRequests.find(message => 'bindOpening' in message);
      assert.ok(openingProof && request && 'bindOpening' in request && request.bindOpening.opening > 0
        && !('bytes' in request.bindOpening.source), 'Het native bewijs gebruikt de geauthenticeerde openingsscan.');
      assert.equal(openingPort.mirrors.openings.size, 0);
    }
    await runningSnapshot;
    if (crashFailure) throw crashFailure;
    if (background) assert.equal(background.aborted, true, 'De bewezen kandidaat haalt een lopende herstelschrijver in.');
    assert.equal(placements, 2);
    assert.equal(app.getState().isDirty, false);
    const savedRequest = ports.at(-1)?.requests.at(-1) as unknown as IfcSaveWorkerRequest | undefined;
    assert.ok(savedRequest && 'rename' in savedRequest && savedRequest.rename.document === nativeDocument,
      'De productieclient vraagt de bewezen hernoeming van het opgeslagen document.');
    assert.deepEqual(new Uint8Array(readFileSync(nativePath)), expected.bytes);
    assert.ok(!serialized.includes(savedInput.project.name), 'De vervanging hergebruikt de bewezen kandidaat vóór en na plaatsing.');
    const committed = (await loadRecovery()).docs.find(d => d.id === nativeDocument)!;
    assert.equal(committed.ifcSource?.sha256, expected.sha256);
    assert.equal(committed.ifcSource?.pendingSha256, undefined);
    if (label !== 'Kort') {
      const saved = new Uint8Array(readFileSync(nativePath));
      const fileName = (file: Uint8Array) => decoder.decode(file).match(/^FILE_NAME\(.*\);$/m)?.[0];
      const savedHeader = fileName(saved);
      assert.ok(savedHeader);
      assert.equal(savedHeader, fileName(nativeBytes), 'De hernoeming bewaart de FILE_NAME-regel.');
      const ownerTime = (file: Uint8Array) => decoder.decode(file).match(/^#\d+=IFCOWNERHISTORY\(.*,(\d+)\);$/m)?.[1];
      assert.equal(ownerTime(saved), String(Math.floor(now / 1000)), 'De eigenaarhistorie krijgt de actuele schrijverseconde.');
      assert.ok(await app.getState().closeDocumentAfterSaves(nativeDocument, { onlyIfClean: true }));
      activationProof = undefined;
      await app.getState().openOpenedFile({ name: 'native-ifc-hernoeming.ifc', content: '', bytes: saved,
        ref: { kind: 'path', path: nativePath } });
      nativeDocument = app.getState().activeDocumentId;
      const reopenedSource = (await app.getState().ifcSourceOf(nativeDocument))!;
      assert.notEqual(reopenedSource, previous);
      assert.equal(reopenedSource.renameProof, undefined);
      assert.ok(await activationProof,
        'Na heropenen bewijst de openingsworker de opgeslagen hernoeming met de bewaarde FILE_NAME-klok.');
      for (const header of [
        savedHeader.replace('2026-01-05T00:00:01', '2026-02-31T00:00:01'),
        savedHeader.replace(/,''\);$/, ",'Gewijzigde autorisatie');"),
      ]) {
        assert.notEqual(header, savedHeader);
        const invalid = new TextEncoder().encode(decoder.decode(saved).replace(savedHeader, header));
        const { store: invalidApp } = createAppStoreContext();
        invalidApp.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
        invalidApp.getState().openAsDocument(await readIfcBytes(invalid), { name: 'afwijkende-kop.ifc', ref: null });
        assert.equal(nativeRenameIndex(invalidApp.getState().ifcSource!), undefined,
          'Een ongeldige FILE_NAME-klok of afwijkend ander kopveld levert geen hernoembewijs.');
      }
    }
  }
  const nativeJobs = ports.slice(ports.indexOf(openingPort)).flatMap((port, i) => port.requests.slice(i === 0 ? openingRequest : 0));
  assert.deepEqual(nativeJobs.map(({ id: _id, ...request }) => Object.keys(request)), [
    ['scanOpen'], ['bindOpening'], ['rename'],
    ['scanOpen'], ['bindOpening'], ['rename'],
  ]);
  console.log('OK de herstelsnapshot uit hergebruik bewaart de bewerking vóór plaatsing, bij een kapot doel en na plaatsing');

  for (const action of ['bewijs', 'weigering', 'wissel', 'sluiten'] as const) {
    await checkLifecycle(`Ctrl+S tijdens het openingsbewijs, daarna ${action}`, async () => {
      const path = join(fileDirectory, `openingsbewijs-${action}.ifc`);
      writeFileSync(path, nativeBytes);
      activationProof = undefined;
      const bound = new Promise<(refuse?: boolean) => void>(resolve => { holdOpening = resolve; });
      await app.getState().openOpenedFile({ name: `openingsbewijs-${action}.ifc`, content: '', bytes: nativeBytes,
        ref: { kind: 'path', path } });
      const document = app.getState().activeDocumentId;
      const source = await app.getState().ifcSourceOf(document);
      assert.ok(source);
      const binding = activationProof as Promise<boolean> | undefined;
      assert.ok(binding, 'De activatie-abonnee start de openingsbinding.');
      const release = await bound;
      const port = ports.at(-1)!;
      const task = data.tasks[0].id;
      const label = `Naam tijdens openingsbewijs ${action}`;
      app.getState().updateTask(task, { name: label });
      const wait = saveWorker.compute.waitForOpening;
      let markWaiting!: () => void;
      const waiting = new Promise<void>(resolve => { markWaiting = resolve; });
      saveWorker.compute.waitForOpening = (id, job) => {
        const ready = wait?.(id, job);
        if (ready) markWaiting();
        return ready;
      };
      now += 1_000;
      const saving = app.getState().saveFile();
      try {
        await Promise.race([waiting, saving.then(() => assert.fail('Ctrl+S ging langs het lopende openingsbewijs.'))]);
        const input = buildWriteIFCInput(app.getState(), 'merge');
        assert.equal(wait?.(coldDocument, { kind: 'merge', checkRename: true, source, input }), undefined);
        assert.equal(wait?.(document, { kind: 'merge', checkRename: true, source: { ...source }, input }), undefined);
        assert.equal(port.terminated, false);
        if (action === 'wissel') {
          await app.getState().switchDocument(coldDocument);
          assert.equal(app.getState().activeDocumentId, coldDocument);
          assert.equal(port.terminated, true);
        } else if (action === 'sluiten') {
          app.getState().requestCloseDocument(document);
          assert.equal(port.terminated, true);
        } else release(action === 'weigering');
        assert.equal(await binding, action === 'bewijs');
        await saving;
        if (action === 'sluiten') await app.getState().closeDocumentAfterSaves(document, { onlyIfClean: true });
        const actual = ports.flatMap(worker => worker.requests).at(-1);
        assert.ok(actual && (action === 'bewijs' ? 'rename' in actual : actual.job?.kind === 'merge'));
        const saved = await readIfcBytes(readFileSync(path));
        assert.equal(saved.tasks.find(value => value.id === task)?.name, label);
      } finally {
        saveWorker.compute.waitForOpening = wait;
        saveWorker.compute.stopWaitingForOpening?.(document);
        if (!port.terminated && (action === 'wissel' || action === 'sluiten')) release(true);
      }
    });
  }

  await app.getState().switchDocument(coldDocument);
  assert.equal(app.getState().activeDocumentId, coldDocument);
  await checkLifecycle('export zonder gebouwmodel behoudt het hernoembewijs voor Ctrl+S', async () => {
    const source = app.getState().ifcSource!;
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
    await app.getState().saveFile();
    assert.equal(app.getState().isDirty, false);
    assert.equal(app.getState().ifcSource?.renameProof?.checked, 'rename');
    assert.ok('rename' in ports.at(-1)!.requests.at(-1)!);
    assert.equal((await readIfcBytes(readFileSync(coldPath))).tasks.find(task => task.id === leaf.id)?.name,
      'Hernoeming bij export zonder gebouwmodel');
  });

  await checkLifecycle('volledige modelexport bouwt geen hernoemindex en draagt haar bytes over', async () => {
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
    } finally {
      internals.invoke = restoreDialog;
      StepIndex.prototype.refAt = refAt;
      app.getState().updateTask(leaf.id, { description: source.opened!.tasks.find(task => task.id === leaf.id)?.description });
    }
    assert.equal(app.getState().ifcSource, source);
    assert.deepEqual([built, ports.at(-1)!.sentBack.at(-1)?.byteLength], [0, 0]);
    assert.equal((await readIfcBytes(readFileSync(target))).ifcSource?.buildingModel, true);
  });

  await checkLifecycle('AutoSave bevestigt de compacte kandidaat van een inactief model', async () => {
    const source = app.getState().ifcSource!;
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
      await auto.flushModels();
      assert.equal(app.getState().activeDocumentId, plain);
      const sent = ports.at(-1)!.requests.at(-1)!;
      assert.ok('rename' in sent);
      const rename = sent.rename as { document: string; source: typeof source; edit: { id: string; name: string } };
      assert.equal(rename.document, coldDocument);
      assert.equal(rename.source.sha256, source.sha256);
      assert.deepEqual(rename.edit, { id: leaf.id, name: 'Hernoemd door AutoSave' });
      assert.equal(ports.at(-1)!.mirrors.provenCandidates.has(coldDocument), false, 'De worker houdt geen kandidaat vast voor een inactief document.');
      assert.equal((rename as { retain?: number }).retain, undefined);
      const saved = app.getState().getOpenDocumentPayloads().find(doc => doc.id === coldDocument)!.payload;
      assert.equal(saved.isDirty, false);
      assert.equal(saved.ifcSource?.renameProof?.checked, 'rename');
      assert.equal((await readIfcBytes(readFileSync(coldPath))).tasks.find(task => task.id === leaf.id)?.name, 'Hernoemd door AutoSave');
    } finally {
      app.getState().setAutoSaveToFile(false);
      await app.getState().switchDocument(coldDocument);
    }
  });

  await checkLifecycle('geweken AutoSave verwerpt alleen zijn kandidaat', async () => {
    const source = app.getState().ifcSource!;
    let rhythmAt = 0, queued: Promise<void> | undefined;
    const compute: typeof saveWorker.compute = async (job, stop, document) => {
      const output = await saveWorker.compute(job, stop, document);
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
    assert.equal(app.getState().ifcSource, source);
    assert.deepEqual(new Uint8Array(readFileSync(coldPath)), source.bytes);
    await app.getState().saveFile();
    assert.ok('rename' in ports.at(-1)!.requests.at(-1)!);
    assert.equal((await readIfcBytes(readFileSync(coldPath))).tasks.find(task => task.id === leaf.id)?.name, 'Hernoemd nadat AutoSave week');
  });

  await checkLifecycle('alleen de actuele kandidaat mag na bestandsplaatsing het bronbewijs worden', async () => {
    const source = app.getState().ifcSource!;
    const stage = async () => (await saveWorker.compute({
      kind: 'merge', checkRename: true, source, input: buildWriteIFCInput(app.getState(), 'merge'), keepRenameCandidate: true,
    }, undefined, coldDocument)).prepared!.source;
    app.getState().updateTask(leaf.id, { name: 'Eerste wachtende kandidaat' });
    const firstCandidate = await stage();
    app.getState().updateTask(leaf.id, { name: 'Tweede wachtende kandidaat' });
    const secondCandidate = await stage();
    saveWorker.compute.finishRename!(coldDocument, undefined, firstCandidate);
    saveWorker.compute.finishRename!(coldDocument, firstCandidate);

    app.getState().updateTask(leaf.id, { name: 'Derde naam' });
    const input = buildWriteIFCInput(app.getState(), 'merge');
    const against = (base: typeof source) => saveWorker.compute({ kind: 'merge', checkRename: true, source: base, input },
      undefined, coldDocument);
    assert.equal((await against(firstCandidate)).prepared?.source.renameProof?.checked, 'full');
    assert.equal((await against(secondCandidate)).prepared?.source.renameProof?.checked, 'full');
    assert.equal((await against(source)).prepared?.source.renameProof?.checked, 'rename');

    saveWorker.compute.finishRename!(coldDocument, secondCandidate);
    assert.equal((await against(secondCandidate)).prepared?.source.renameProof?.checked, 'rename');
    assert.equal((await against(source)).prepared?.source.renameProof?.checked, 'full');
    saveWorker.forgetRename!(coldDocument);
    assert.equal((await against(secondCandidate)).prepared?.source.renameProof?.checked, 'full');
  });
} finally {
  globalThis.Date = fullClock;
  unregisterRecovery();
  unsubscribe();
  internals.invoke = invoke;
  ipc.dispose();
  saveWorker.dispose();
  rmSync(fileDirectory, { recursive: true, force: true });
}

assert.deepEqual(failures, []);
checkVoltooid();
