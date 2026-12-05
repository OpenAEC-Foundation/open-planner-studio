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

const reseed = installDeterminism();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const { generateBenchmarkProject } = await import('@/services/benchmark/generateProject');
const { CPMSolver } = await import('@/engine/scheduler/CPMSolver');
const { solveOptionsFor } = await import('@/engine/scheduler/solveInput');
const { applyCpmResult } = await import('@/engine/scheduler/applyCpmResult');
const { writeIFCWithChoices } = await import('@/services/ifc/ifcWriter');
const { nativeRenameIndex } = await import('@/services/ifc/foreign/mergeNativeRename');
const { matchesPlacedPlanning, prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
const { taskSaveIntent } = await import('@/services/ifc/foreign/mergeEditIntent');
const { matchesWrittenRelationKinds, writeVerifiedRelations } = await import('@/services/ifc/foreign/mergeRelationVerification');
const { readIfcBytes } = await import('@/services/ifc/foreign/ifcBytesRoute');
const { scanForeignStep } = await import('@/services/ifc/foreign/oldOwnHeader');
const { stepIndexData } = await import('@/services/ifc/foreign/stepScanner');
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { registerRecoveryFlush } = await import('@/services/recovery/recoveryFlush');
const { RecoveryDeltaTracker } = await import('@/services/recovery/recoveryDelta');
const { runRecoveryTick, serializeRecoverySnapshot } = await import('@/services/recovery/recoverySnapshot');
const { loadRecovery } = await import('@/services/recovery/recoveryStore');
const { recoverySourceDocument } = await import('@/state/recoverySourceDocument');
const { readRecoveryDocument } = await import('@/state/readRecoveryDocument');

const encode = new TextEncoder(), decode = new TextDecoder();
const data = generateBenchmarkProject(100, { seed: 0x5eed });
const date = new Date();
const initial = { id: 'verbinding', predecessorId: 'bm-leaf-0', successorId: 'bm-leaf-1',
  type: 'FINISH_START', lagDays: 0 } as const;
const domainAdd = { predecessorId: 'bm-leaf-0', successorId: 'bm-leaf-2', type: 'START_START', lagDays: 2.5 } as const;
data.sequences = [initial];
const solved = new CPMSolver(data.tasks.filter(task => task.childIds.length === 0),
  data.sequences, data.calendar, [data.calendar], solveOptionsFor(data.project)).solve();
applyCpmResult(data.tasks, solved, { projectCalendar: data.calendar, calendars: [data.calendar] });
const native = writeIFCWithChoices(data, new Date(date.getTime() - 3_600_000)).content;
const stepTask = /^#(\d+)=IFCTASK\(/m.exec(native)![1];
const stepResource = /^#(\d+)=IFC[A-Z]+RESOURCE\(/m.exec(native)![1];
const relation = `#190000=IFCRELASSIGNSTORESOURCE('0000000000000000190000',$,'Vreemde koppeling',$,(#${stepTask}),$,#${stepResource});\n`;
const bytes = encode.encode(native.replace(/ENDSEC;\nEND-ISO/, relation + 'ENDSEC;\nEND-ISO'));

for (const scenario of ['toevoegen', 'verwijderen', 'type', 'dagvertraging', 'minuten', 'percentage'] as const) {
  reseed(804);
  const { store } = createAppStoreContext();
  store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  await store.getState().openOpenedFile({ name: 'relaties.ifc', content: '', bytes, ref: null });
  const before = store.getState(), source = before.ifcSource!;
  const cached = nativeRenameIndex(source);
  assert.ok(cached, scenario);
  const originalId = before.sequences[0].id;
  if (scenario === 'toevoegen') assert.ok(before.addSequence(domainAdd));
  else if (scenario === 'verwijderen') before.removeSequence(originalId);
  else if (scenario === 'type') assert.ok(before.updateSequence(originalId, { type: 'START_FINISH' }));
  else if (scenario === 'dagvertraging') assert.ok(before.updateSequence(originalId, { lagDays: -2.5 }));
  else if (scenario === 'minuten') assert.ok(before.updateSequence(originalId, { lagMinutes: 81, lagUnit: 'ELAPSEDTIME' }));
  else assert.ok(before.updateSequence(originalId, { lagPercent: 12.5 }));
  const input = buildWriteIFCInput(store.getState(), 'merge'), opened = source.opened!;
  const guarded = await prepareIfcWrite(input, source);
  const intent = taskSaveIntent(opened, input);
  assert.ok(intent?.kind === 'relations', scenario);
  const proven = { ...source, renameProof: { version: 1, sha256: source.sha256, checked: 'full' } } as const;
  if (scenario === 'toevoegen') {
    const invalidOwner = { ...cached, recoveryPlan: { ...cached.recoveryPlan!, owner: 190000 } };
    assert.ok((await writeVerifiedRelations(proven, invalidOwner, intent.edit, date)) === undefined,
      'Een uitgegeven verwijzing naar het behouden vreemde record wordt geweigerd.');
  }
  const fast = await writeVerifiedRelations(proven, cached, intent.edit, date);
  assert.equal(fast?.prepared.source.renameProof?.checked, 'relations', scenario);
  const actual = fast!.prepared.bytes, expected = guarded.bytes;
  const difference = actual.findIndex((byte, position) => byte !== expected[position]);
  assert.ok(difference === -1 && actual.length === expected.length, `${scenario} afwijking ${difference} ${JSON.stringify([
    decode.decode(actual.subarray(difference - 40, difference + 110)),
    decode.decode(expected.subarray(difference - 40, difference + 110)),
  ])}`);
  assert.ok(decode.decode(actual).includes(relation.trim()));
  const reopened = await readIfcBytes(actual), guardedReopened = await readIfcBytes(expected);
  assert.deepEqual(reopened.sequences, guardedReopened.sequences);
  assert.deepEqual(reopened.ifcSource?.stepIds, guardedReopened.ifcSource?.stepIds);
  assert.deepEqual(fast!.prepared.source.stepIds, guarded.source.stepIds);
  const publicIndex = scanForeignStep(actual), placed = fast!.index.data;
  if (scenario === 'type' || scenario === 'dagvertraging') {
    const originalIndex = scanForeignStep(bytes);
    const step = String(source.stepIds[`seq:${originalId}`]);
    const previous = originalIndex.chunkOf(step), current = publicIndex.chunkOf(step);
    const originalRow = decode.decode(bytes.subarray(originalIndex.entityStart(previous), originalIndex.end(previous)));
    const writtenRow = decode.decode(actual.subarray(publicIndex.entityStart(current), publicIndex.end(current)));
    assert.notEqual(writtenRow, originalRow);
    const omitted = encode.encode(decode.decode(actual).replace(writtenRow, originalRow));
    const incomplete = scanForeignStep(omitted);
    if (scenario === 'type') {
      const verify = (candidate: typeof publicIndex) => matchesWrittenRelationKinds(source, originalIndex, cached, intent.edit,
        part => candidate.argTokens(candidate.chunkOf(originalIndex.id(part))), date);
      assert.equal(verify(publicIndex), true);
      assert.equal(verify(incomplete), false, 'Het oude relatietype krijgt geen bewijs voor het nieuwe type.');
      const args = publicIndex.argTokens(current)!;
      const relatingSlot = args.findIndex(token => token.startsWith('#'));
      const swapped = writtenRow.replace(`,${args[relatingSlot]},`, `,#${stepTask},`);
      assert.notEqual(swapped, writtenRow);
      assert.equal(verify(scanForeignStep(encode.encode(decode.decode(actual).replace(writtenRow, swapped)))), false,
        'Een relatie met het nieuwe type maar een ander argument is geen relatiebewijs.');
    } else {
      assert.equal(await matchesPlacedPlanning(publicIndex, actual, opened, input, fast!.prepared.literalCalendarIds, fast!.prepared.source.stepIds), true);
      assert.equal(await matchesPlacedPlanning(incomplete, omitted, opened, input, fast!.prepared.literalCalendarIds, fast!.prepared.source.stepIds), false,
        'De oude relatie zonder de nieuwe vertraging krijgt geen plaatsingsbewijs.');
    }
  }
  const scanned = stepIndexData(publicIndex);
  for (const key of ['kind', 'start', 'end', 'entStart', 'idNum', 'outOff', 'outTarget', 'outArg', 'inOff', 'inSource', 'inArg'] as const) {
    assert.deepEqual(placed[key], scanned[key], `${scenario} indexveld ${key}`);
  }
  console.log(`OK relaties ${scenario}: bytes, inhoud, identiteiten en topologie gelijk`);
}

const directory = mkdtempSync(join(tmpdir(), 'ops-ifc-relaties-'));
const filepath = join(directory, 'relaties.ifc');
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
  writeFileSync(filepath, bytes);
  app.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  await app.getState().openOpenedFile({ name: 'relaties.ifc', content: '', bytes: bytes, ref: { kind: 'path', path: filepath } });
  const start = app.getState(), document = start.activeDocumentId;
  const source = start.ifcSource!;
  assert.ok(start.addSequence(domainAdd));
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
      writeFileSync(filepath, bytes.subarray(0, 511));
      try {
        const restored = await readRecoveryDocument(doc, saved.archives, true);
        const oracle = await readRecoveryDocument({ ...doc, ifc: snapshot }, saved.archives, true);
        assert.deepEqual(restored.sequences, oracle.sequences);
        assert.deepEqual(restored.ifcGlobalIds, oracle.ifcGlobalIds);
        assert.equal(restored.filePath, null);
      } finally { writeFileSync(filepath, bytes); }
      return await invoke(...args);
    } catch (error) { failure = error; throw error; }
  };
  assert.ok(await activation.proof());
  await app.getState().saveFile();
  if (failure) throw failure;
  assert.ok(!first && port.requests.some(request => 'relations' in request));
  assert.equal(app.getState().ifcSource?.renameProof?.checked, 'relations');
  assert.equal(app.getState().isDirty, false);
  assert.equal(serialized, 0);
  assert.deepEqual(new Uint8Array(readFileSync(filepath)), guarded.bytes);
  assert.equal((await loadRecovery()).docs.find(d => d.id === document)?.ifcSource?.sha256, guarded.sha256);
  app.getState().removeSequence(start.sequences[0].id);
  const second = app.getState();
  const expected = await prepareIfcWrite(buildWriteIFCInput(second, 'merge'), second.ifcSource!);
  await app.getState().saveFile();
  assert.equal(app.getState().ifcSource?.renameProof?.checked, 'relations');
  assert.deepEqual(new Uint8Array(readFileSync(filepath)), expected.bytes);
  const anchor = app.getState().tasks.find(t => !t.childIds.length)!;
  app.getState().addTask({ name: 'Bewaakte tussenstap', position: { anchorId: anchor.id, where: 'below' } });
  app.getState().setProject({ name: 'Bewaakte tussenstap' });
  InProcessWorker.bareCandidates = true;
  await app.getState().saveFile();
  InProcessWorker.bareCandidates = false;
  assert.equal(app.getState().ifcSource?.renameProof?.checked, 'full');
  app.getState().removeSequence(app.getState().sequences[0].id);
  const third = app.getState();
  const thirdExpected = await prepareIfcWrite(buildWriteIFCInput(third, 'merge'), third.ifcSource!);
  const asked = requestKinds().length;
  await app.getState().saveFile();
  assert.deepEqual(requestKinds().slice(asked), ['job'],
    'Een bewijs zonder structuurindeling stuurt alleen de bewaakte samenvoeging, zonder relations-verzoek.');
  assert.equal(app.getState().ifcSource?.renameProof?.checked, 'full');
  assert.deepEqual((await readIfcBytes(new Uint8Array(readFileSync(filepath)))).sequences, (await readIfcBytes(thirdExpected.bytes)).sequences);
  console.log('OK relaties worker: hervatte bewerking en herstel uit de kandidaat met gescheurd opslagdoel, daarna direct bewaakt zonder structuurindeling');
} finally {
  internals.invoke = invoke;
  unregister();
  activation.stop();
  worker.dispose();
  ipc.dispose();
  rmSync(directory, { force: true, recursive: true });
}

checkVoltooid();
