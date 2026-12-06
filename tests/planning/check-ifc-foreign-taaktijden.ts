import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';
import { taskColumnId } from '@/engine/taskGrid/fieldIds';
import { InProcessWorker } from './inProcessSaveWorker';
import { installNodeFileIpc } from './nodeFileIpc';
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
const { nativeRenameIndex } = await import('@/services/ifc/foreign/mergeNativeRename');
const { taskSaveIntent } = await import('@/services/ifc/foreign/mergeEditIntent');
const { writeVerifiedTaskTimes, matchesWrittenTaskTimes } = await import('@/services/ifc/foreign/mergeTaskTimeVerification');
const { writeCheckedStepRewrites } = await import('@/services/ifc/foreign/mergeTaskNameVerification');
const { StepIndex } = await import('@/services/ifc/foreign/stepScanner');
const { scanForeignStep } = await import('@/services/ifc/foreign/oldOwnHeader');
const { TASK_SLOT } = await import('@/services/ifc/ifcTaskSlots');
const { prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
const { readIfcBytes } = await import('@/services/ifc/foreign/ifcBytesRoute');
const { scanForeignToOpen } = await import('@/services/ifc/foreign/foreignScan');
const { OPS_APP_VERSION } = await import('@/services/ifc/ifcPsets');
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { registerRecoveryFlush, flushRecoveryNow } = await import('@/services/recovery/recoveryFlush');
const { confirmRecordedPending } = await import('@/services/recovery/recoveryPendingSource');
const { runProjectFileWrite } = await import('@/services/fileAccess/writeCoordinator');
const { replaceOwnHandleWithRecovery } = await import('@/state/ownFileReplace');
const { RecoveryDeltaTracker } = await import('@/services/recovery/recoveryDelta');
const { runRecoveryTick, serializeRecoverySnapshot } = await import('@/services/recovery/recoverySnapshot');
const { loadRecovery } = await import('@/services/recovery/recoveryStore');
const { readRecoveryDocument } = await import('@/state/readRecoveryDocument');
const { recoverySourceDocument } = await import('@/state/recoverySourceDocument');

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const data = generateBenchmarkProject(100, { seed: 0x5eed });
const solved = new CPMSolver(data.tasks.filter(t => t.childIds.length === 0),
  expandSummaryRelations(data.tasks, data.sequences).sequences, data.calendar, [data.calendar], solveOptionsFor(data.project)).solve();
applyCpmResult(data.tasks, solved, { projectCalendar: data.calendar, calendars: [data.calendar] });
const native = writeIFCWithChoices(data, new Date('2026-01-05T00:00:01Z')).content;
const stepTask = /^#(\d+)=IFCTASK\(/m.exec(native)![1];
const stepResource = /^#(\d+)=IFC[A-Z]+RESOURCE\(/m.exec(native)![1];
const relation = `#190000=IFCRELASSIGNSTORESOURCE('0000000000000000190000',$,'Vreemde koppeling',$,(#${stepTask}),$,#${stepResource});\n`;
const bytes = encoder.encode(native.replace(/ENDSEC;\nEND-ISO/, relation + 'ENDSEC;\nEND-ISO'));

for (const scenario of ['duur', 'f5', 'datum', 'voortgang'] as const) {
  reseed(804);
  const { store } = createAppStoreContext();
  store.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  await store.getState().openOpenedFile({ name: 'taaktijden.ifc', content: '', bytes, ref: null });
  await settledAfterOpen(store);
  const before = store.getState();
  const source = before.ifcSource!;
  const cached = nativeRenameIndex(source);
  assert.ok(cached);
  const target = before.tasks.find(t => !t.childIds.length && t.time.scheduleDuration >= 2)!;
  const column = scenario === 'datum' ? 'task.time.scheduleStart'
    : scenario === 'voortgang' ? 'task.time.completion' : 'task.time.scheduleDuration';
  const value = scenario === 'datum' ? '2026-05-04' : scenario === 'voortgang' ? 0.5
    : { unit: 'days', scheduleDuration: target.time.scheduleDuration + 2 };
  const result = before.runGridMutation([{ kind: 'cell-edit', taskId: target.id, columnId: taskColumnId(column),
    route: scenario === 'voortgang' ? 'task-progress' : 'task-schedule', value }]);
  assert.ok(result.ok, JSON.stringify(result));
  if (scenario === 'f5') store.getState().runCPM();
  const input = buildWriteIFCInput(store.getState(), 'merge');
  const intent = taskSaveIntent(source.opened!, input);
  assert.ok(intent?.kind === 'task-time', scenario);
  if (scenario === 'f5') assert.ok(intent.edits.length > 10, 'F5 wijzigt ook niet direct bewerkte taken.');
  const writtenAt = new Date();
  const fast = await writeVerifiedTaskTimes({ ...source, renameProof: { version: 1, sha256: source.sha256, checked: 'full' } },
    cached, intent.edits, writtenAt);
  assert.ok(fast?.prepared.recoveryPlan && fast.prepared.source.renameProof?.checked === 'task-time', scenario);
  const guarded = await prepareIfcWrite(input, source);
  const firstDifference = fast.prepared.bytes.findIndex((byte, i) => byte !== guarded.bytes[i]);
  assert.ok(firstDifference === -1 && fast.prepared.bytes.length === guarded.bytes.length, `${scenario}: ${firstDifference} ${JSON.stringify([
    decoder.decode(fast.prepared.bytes.subarray(firstDifference - 80, firstDifference + 90)),
    decoder.decode(guarded.bytes.subarray(firstDifference - 80, firstDifference + 90)),
  ])}`);
  if (scenario === 'duur') {
    const checkedSource = fast.prepared.source;
    const index = new StepIndex({ ...fast.index.data, bytes: checkedSource.bytes });
    const originalIndex = new StepIndex({ ...cached.data, bytes: source.bytes });
    const originalTask = originalIndex.chunkOf(String(source.stepIds[`task:${target.id}`]));
    const originalTime = originalIndex.refAt(originalTask, TASK_SLOT.taskTime);
    const emittedTime = index.chunkOf(originalIndex.id(originalTime));
    const originalRow = decoder.decode(source.bytes.subarray(originalIndex.entityStart(originalTime), originalIndex.end(originalTime)));
    const emittedRow = decoder.decode(checkedSource.bytes.subarray(index.entityStart(emittedTime), index.end(emittedTime)));
    assert.notEqual(emittedRow, originalRow);
    const omitted = scanForeignStep(encoder.encode(decoder.decode(checkedSource.bytes).replace(emittedRow, originalRow)));
    const verify = (candidate: InstanceType<typeof StepIndex>) => matchesWrittenTaskTimes(source, originalIndex, cached, intent.edits,
      part => candidate.argTokens(candidate.chunkOf(originalIndex.id(part))), writtenAt);
    assert.equal(verify(index), true);
    assert.equal(verify(omitted), false, 'De oude IFCTASKTIME mag niet onder het nieuwe duur-bewijs staan.');
    const time = index.refAt(index.chunkOf(stepTask), TASK_SLOT.taskTime);
    assert.equal(index.type(time), 'IFCTASKTIME');
    const start = index.entityStart(time), end = index.end(time);
    const row = decoder.decode(checkedSource.bytes.subarray(start, end));
    const withReference = row.replace(",.PREDICTED.,$,", ",.PREDICTED.,#190000,");
    const withText = row.replace(",.PREDICTED.,$,", ",.PREDICTED.,'#190000',");
    assert.notEqual(withReference, row);
    const check = (changed: string, verifyIntent: (read: (part: number) => readonly string[] | undefined) => boolean =
      read => read(time) !== undefined) => writeCheckedStepRewrites(checkedSource, index, fast.index, input,
      [{ whole: true, chunk: time, start, end, bytes: encoder.encode(changed) }], 'task-time', verifyIntent);
    assert.ok(await check(withText), 'Een STEP-id tussen aanhalingstekens is geen verwijzing.');
    assert.ok((await check(withText, () => true)) === undefined, 'Een geschreven record dat het bewijs niet las, valt buiten het bewijs.');
    assert.equal(index.type(index.chunkOf('190000')), 'IFCRELASSIGNSTORESOURCE');
    assert.ok((await check(withReference)) === undefined, 'Controle weigert een uitgegeven verwijzing naar het behouden vreemde stuk.');
    const externalVersion = Uint8Array.of(42);
    for (const scenario of ['opgeslagen', 'herstel-mislukt', 'extern-gewijzigd'] as const) {
      let disk = source.bytes;
      let staged: Uint8Array | undefined;
      let flushes = 0, closed = 0, aborted = 0, committed = 0;
      let streamOpening = false;
      let wasStagedAtReceipt = false;
      let recorded = false;
      let releaseFlush: (() => void) | undefined;
      let closedDuringFlush = false;
      const release = registerRecoveryFlush(async () => {
        if (++flushes !== 1) return;
        assert.ok(streamOpening, 'De tijdelijke stream wordt aangevraagd voordat de herstelronde begint.');
        await new Promise(resolve => setImmediate(resolve));
        wasStagedAtReceipt = staged !== undefined;
        assert.deepEqual(disk, source.bytes, 'Voor het herstelbewijs zijn de oude bytes zichtbaar.');
        if (scenario === 'extern-gewijzigd') disk = externalVersion;
        if (scenario === 'herstel-mislukt') return;
        recorded = true;
        confirmRecordedPending(id => id === before.activeDocumentId ? fast.prepared.sha256 : undefined);
        if (scenario === 'opgeslagen') await new Promise<void>(resolve => {
          const limit = setTimeout(() => { releaseFlush = undefined; resolve(); }, 500);
          releaseFlush = () => { closedDuringFlush = true; clearTimeout(limit); resolve(); };
        });
      });
      const handle = {
        getFile: async () => new File([disk as BlobPart], 'taaktijden.ifc'),
        createWritable: async () => {
          streamOpening = true;
          return {
            write: async (bytes: Uint8Array) => { staged = bytes; },
            close: async () => { assert.ok(recorded && staged); disk = staged; closed++; releaseFlush?.(); },
            abort: async () => { aborted++; },
          };
        },
      } as unknown as FileSystemFileHandle;
      try {
        const replaceHandle = (): Promise<{ code: string }> => replaceOwnHandleWithRecovery({
          documentId: before.activeDocumentId, ref: { kind: 'handle', handle }, prepared: fast.prepared,
          recovery: { input: store.getState(), candidate: fast.prepared }, source: source.bytes,
          stopBeforeWrite: () => false, refuseBeforePlace: () => false, commit: () => { committed++; },
        });
        const placement = await runProjectFileWrite(replaceHandle, () => { throw new Error('De schrijfpoort moet beschikbaar zijn.'); });
        assert.ok(wasStagedAtReceipt, 'De app schrijft de tijdelijke stream terwijl herstel duurzaam wordt.');
        const saved = scenario === 'opgeslagen';
        if (saved) assert.ok(closedDuringFlush, 'Het duurzame ontvangstbewijs is genoeg om de tijdelijke stream te sluiten.');
        assert.deepEqual([closed, aborted, committed], saved ? [1, 0, 1] : [0, 1, 0]);
        assert.equal(placement.code, saved ? 'replaced' : scenario === 'herstel-mislukt' ? 'not-recorded' : 'target-changed');
        assert.deepEqual(disk, saved ? fast.prepared.bytes : scenario === 'extern-gewijzigd' ? externalVersion : source.bytes);
      } finally { release(); }
    }
  }
  if (scenario === 'f5') {
    const index = new StepIndex({ ...fast.index.data, bytes: fast.prepared.bytes });
    const originalIndex = new StepIndex({ ...cached.data, bytes: source.bytes });
    const rowOf = (step: InstanceType<typeof StepIndex>, stepBytes: Uint8Array, id: number) => {
      const part = step.chunkOf(String(id));
      return decoder.decode(stepBytes.subarray(step.entityStart(part), step.end(part)));
    };
    const property = intent.edits.flatMap(edit => [...cached.taskProperties!.get(edit.id)!.values()].flat())
      .find(record => rowOf(index, fast.prepared.bytes, record.id) !== rowOf(originalIndex, source.bytes, record.id));
    assert.ok(property, 'F5 schrijft een eigenschap van een bewerkte taak opnieuw.');
    const verify = (text: string) => {
      const candidate = scanForeignStep(encoder.encode(text));
      return matchesWrittenTaskTimes(source, originalIndex, cached, intent.edits,
        part => candidate.argTokens(candidate.chunkOf(originalIndex.id(part))), writtenAt);
    };
    const written = decoder.decode(fast.prepared.bytes);
    const row = rowOf(index, fast.prepared.bytes, property.id);
    assert.equal(verify(written), true);
    const renamed = row.replace(/^(#\d+=IFCPROPERTYSINGLEVALUE\()'[^']*'/, "$1'Verkeerde naam'");
    assert.notEqual(renamed, row);
    assert.equal(verify(written.replace(row, renamed)), false, 'Een eigenschap met de juiste waarde onder een andere naam is geen taaktijdbewijs.');
    const extra = row.replace(/,\$\);$/, ',$,$);');
    assert.notEqual(extra, row);
    assert.equal(verify(written.replace(row, extra)), false, 'Een eigenschap met een extra argument is geen taaktijdbewijs.');
    const described = row.replace(/^(#\d+=IFCPROPERTYSINGLEVALUE\('[^']*'),\$,/, "$1,'Uitleg',");
    assert.notEqual(described, row);
    assert.equal(verify(written.replace(row, described)), false, 'Een eigenschap met een beschrijving is geen taaktijdbewijs.');
    const withUnit = row.replace(/,\$\);$/, ',#1);');
    assert.notEqual(withUnit, row);
    assert.equal(verify(written.replace(row, withUnit)), false, 'Een eigenschap met een eenheid is geen taaktijdbewijs.');
    const root = index.chunkOf(String(source.stepIds[`task:${intent.edits[0].id}`]));
    const taskRow = rowOf(index, fast.prepared.bytes, Number(index.id(root)));
    const name = index.argTokens(root)![TASK_SLOT.name];
    const renamedTask = taskRow.replace(`,${name},`, ",'Andere naam',");
    assert.notEqual(renamedTask, taskRow);
    assert.equal(verify(written.replace(taskRow, renamedTask)), false, 'Een taak met een andere naam is geen taaktijdbewijs.');
    const ownerRow = rowOf(index, fast.prepared.bytes, Number(index.id(fast.index.clockOwner)));
    const changedOwner = ownerRow.replace('.NOCHANGE.', '.MODIFIED.');
    assert.notEqual(changedOwner, ownerRow);
    assert.equal(verify(written.replace(ownerRow, changedOwner)), false, 'Alleen de schrijfklok van de eigenaarhistorie mag veranderen.');
  }
  assert.ok(decoder.decode(fast.prepared.bytes).includes(relation.trim()));
  const reopened = await readIfcBytes(fast.prepared.bytes);
  const guardedReopened = await readIfcBytes(guarded.bytes);
  assert.deepEqual(reopened.tasks, guardedReopened.tasks);
  assert.deepEqual(reopened.ifcSource?.stepIds, source.stepIds);
  assert.equal(reopened.tasks.length, data.tasks.length);
  assert.equal(reopened.tasks.find(t => t.id === target.id)?.time.scheduleDuration,
    input.tasks.find(t => t.id === target.id)?.time.scheduleDuration);
  console.log(`OK ${scenario}: ${intent.edits.length} bewerkte taken, bewaakte bytes en herlezen duur gelijk`);
}

const directory = mkdtempSync(join(tmpdir(), 'ops-ifc-taaktijden-'));
const filepath = join(directory, 'taaktijden.ifc');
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
  await runRecoveryTick(tracker, state.activeDocumentId,
    state.getOpenDocumentPayloads().map(({ id, payload }) => recoverySourceDocument(id, payload, true)),
    async source => { serialized++; return serializeRecoverySnapshot(source); });
});
try {
  writeFileSync(filepath, bytes);
  app.setState(s => { s.ui.featureFlags = { ifcForeignContent: true }; });
  await app.getState().openOpenedFile({ name: 'taaktijden.ifc', content: '', bytes, ref: { kind: 'path', path: filepath } });
  await settledAfterOpen(app);
  const opened = app.getState();
  const document = opened.activeDocumentId;
  const initial = opened.ifcSource!;
  await flushRecoveryNow();
  const target = opened.tasks.find(t => !t.childIds.length && t.time.scheduleDuration >= 2)!;
  const durationEdit = (scheduleDuration: number) => app.getState().runGridMutation([{
    kind: 'cell-edit', taskId: target.id, columnId: taskColumnId('task.time.scheduleDuration'), route: 'task-schedule',
    value: { unit: 'days', scheduleDuration },
  }]);
  assert.ok(durationEdit(target.time.scheduleDuration + 2).ok);
  app.getState().runCPM();
  const state = app.getState();
  const input = buildWriteIFCInput(state, 'merge');
  const guarded = await prepareIfcWrite(input, initial);
  const oracleSnapshot = serializeRecoverySnapshot(state);
  let serializerEntered!: () => void;
  const serializerStarted = new Promise<void>(resolve => { serializerEntered = resolve; });
  const initialRecoveryDocs = state.getOpenDocumentPayloads().map(({ id, payload }) => recoverySourceDocument(id, payload, true));
  assert.equal(initialRecoveryDocs.find(d => d.id === document)?.ifcSource?.pendingSha256, undefined);
  const startedRecovery = runRecoveryTick(tracker, document, initialRecoveryDocs, async (_source, _identities, stop) => {
    serializerEntered();
    return new Promise<string>(resolve => {
      const deadline = setTimeout(() => resolve(oracleSnapshot), 2_000);
      stop?.addEventListener('abort', () => { clearTimeout(deadline); resolve(oracleSnapshot); }, { once: true });
    });
  }).then(() => tracker.persistedIfcSource(document)?.pendingSha256);
  await serializerStarted;
  serialized = 0;
  let placements = 0;
  let failure: unknown;
  const assertRecovery = async (version: 'previous' | 'torn' | 'candidate') => {
    const saved = await loadRecovery();
    const entry = saved.docs.find(d => d.id === document)!;
    assert.equal(entry.ifcSource?.pendingSha256, guarded.sha256);
    assert.ok(entry.ifc.includes('OPS_RecoveryForeignSource') && !entry.ifc.includes('Vreemde koppeling'));
    const candidate = await readRecoveryDocument(entry, saved.archives, true);
    const oracle = await readRecoveryDocument({ ...entry, ifc: oracleSnapshot }, saved.archives, true);
    assert.deepEqual(candidate.tasks, oracle.tasks);
    assert.deepEqual(candidate.ifcGlobalIds, oracle.ifcGlobalIds);
    assert.equal(candidate.sourceRestored ?? false, version !== 'torn');
    assert.equal(candidate.filePath, version === 'torn' ? null : filepath);
  };
  internals.invoke = async (...args) => {
    if (args[0] !== 'place_file_exclusive') return invoke(...args);
    try {
      if (++placements === 1) {
        await assertRecovery('previous');
        writeFileSync(filepath, bytes.subarray(0, 511));
        try { await assertRecovery('torn'); } finally { writeFileSync(filepath, bytes); }
      }
      const result = await invoke(...args);
      if (placements === 2) await assertRecovery('candidate');
      return result;
    } catch (error) { failure = error; throw error; }
  };
  assert.ok(await activation.proof(), 'De activatie-abonnee bindt de native openingsscan als bewijs voor de opslag.');
  await app.getState().saveFile();
  assert.equal(await startedRecovery, guarded.sha256, 'De al lopende herstelronde maakt de kandidaat duurzaam.');
  if (failure) throw failure;
  assert.ok(port.requests.some(request => 'taskTimes' in request));
  assert.equal(app.getState().ifcSource?.renameProof?.checked, 'task-time');
  assert.equal(app.getState().isDirty, false);
  assert.equal(placements, 2);
  assert.equal(serialized, 0, 'De herstelronde gebruikt de kandidaatbytes.');
  assert.deepEqual(new Uint8Array(readFileSync(filepath)), guarded.bytes);
  assert.equal((await loadRecovery()).docs.find(d => d.id === document)?.ifcSource?.sha256, guarded.sha256);

  internals.invoke = invoke;
  const next = app.getState().ifcSource!;
  assert.ok(durationEdit(target.time.scheduleDuration + 3).ok);
  app.getState().runCPM();
  const secondGuarded = await prepareIfcWrite(buildWriteIFCInput(app.getState(), 'merge'), next);
  await app.getState().saveFile();
  const second = app.getState().ifcSource!;
  assert.equal(second.renameProof?.checked, 'task-time');
  assert.deepEqual(second.bytes, secondGuarded.bytes);

  assert.ok(durationEdit(target.time.scheduleDuration + 3.25).ok);
  const shapeChange = await prepareIfcWrite(buildWriteIFCInput(app.getState(), 'merge'), second);
  const guardedBytes = Buffer.from(shapeChange.bytes);
  const endMarker = guardedBytes.lastIndexOf('END-ISO-10303-21;');
  const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
  let expected: Buffer | undefined;
  scanForeignToOpen(guardedBytes, false, (index, { classes }) => {
    const first = classes.indexOf(1), last = classes.lastIndexOf(1);
    assert.ok(first >= 0 && last >= first);
    const ownStart = index.entityStart(first), ownEnd = index.end(last), footerStart = index.start(index.count - 1);
    assert.ok(ownEnd <= footerStart && footerStart < endMarker);
    const beforeMarker = guardedBytes.subarray(0, endMarker), afterMarker = guardedBytes.subarray(endMarker);
    const footer = Buffer.concat([guardedBytes.subarray(footerStart, endMarker), afterMarker]);
    const digests = [guardedBytes.subarray(ownStart, ownEnd), guardedBytes.subarray(0, ownStart),
      guardedBytes.subarray(ownEnd, footerStart), footer].map(sha256);
    const proof = Buffer.from(`/*OPS-PLANNING-PROOF test-${OPS_APP_VERSION}-1 ${digests.join(' ')}*/${second.lineEnding}`);
    expected = Buffer.concat([beforeMarker, proof, afterMarker]);
  });
  assert.ok(expected);
  InProcessWorker.bareCandidates = true;
  await app.getState().saveFile();
  InProcessWorker.bareCandidates = false;
  assert.equal(app.getState().ifcSource?.renameProof?.checked, 'full');
  assert.deepEqual(readFileSync(filepath), expected, 'De bewaakte vormwijziging schrijft exact de referentiebytes met de gecontroleerde stempel.');
  assert.equal(app.getState().ifcSource?.sha256, sha256(expected));
  assert.ok(durationEdit(target.time.scheduleDuration + 4).ok);
  app.getState().runCPM();
  const afterShape = await prepareIfcWrite(buildWriteIFCInput(app.getState(), 'merge'), app.getState().ifcSource!);
  const asked = requestKinds().length;
  await app.getState().saveFile();
  assert.deepEqual(requestKinds().slice(asked), ['job'],
    'Een gestempelde bron met een bewijs zonder indeling stuurt alleen de bewaakte samenvoeging, zonder taskTimes- of planning-verzoek.');
  assert.equal(app.getState().ifcSource?.renameProof?.checked, 'full');
  assert.equal(sha256(readFileSync(filepath)), app.getState().ifcSource?.sha256);
  assert.deepEqual((await readIfcBytes(readFileSync(filepath))).tasks, (await readIfcBytes(afterShape.bytes)).tasks);
  console.log('OK bewezen opslag gebruikt openingsbewijs, hergebruikt de kandidaat vóór, tijdens en na plaatsing en valt bij nieuwe records bewaakt terug');
} finally {
  internals.invoke = invoke;
  unregister();
  activation.stop();
  worker.dispose();
  ipc.dispose();
  rmSync(directory, { recursive: true, force: true });
}

checkVoltooid();
