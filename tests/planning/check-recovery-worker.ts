import { ValueBuilder } from '@/services/ifc/saveWorker/writerInputMirror';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readIFC } from '@/services/ifc/ifcReader';
import { createAppStoreContext } from '@/state/appStoreFactory';
import { capturePayload } from '@/state/documentContract';
import { buildWriteIFCInput, type IFCSaveSource } from '@/state/ifcSaveInput';
import { createExtensionApi } from '@/extensions/extensionApi';
import { IfcCalendarTimePrecisionError, IfcMissingReferenceError } from '@/services/ifc/ifcErrors';
import { errorText } from '@/utils/errors';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { readXER } from '@/services/xer/xerReader';
import { isMultiDocumentImport } from '@/services/importTypes';
import { type RecoveryIfc, recoverySnapshotInput, serializeRecoveryInput, serializeRecoverySnapshot, writeRecoverySnapshot } from '@/services/recovery/recoverySnapshotInput';
import { createRecoverySnapshotSerializer, type RecoveryWorker } from '@/services/recovery/recoverySnapshotSerializer';
import type { RecoveryWorkerRequest, RecoveryWorkerResponse } from '@/services/recovery/recoverySnapshot.worker';
import { RecoveryDeltaTracker, type RecoverySourceDocument } from '@/services/recovery/recoveryDelta';
import { runRecoveryTick } from '@/services/recovery/recoverySnapshot';
import { clearRecovery, loadRecovery } from '@/services/recovery/recoveryStore';
import { installFakeRecoveryIndexedDb } from './fakeRecoveryIndexedDb';
import { createTickQueue } from '@/services/asyncUtil';
import { registerRecoveryFlush, flushRecoveryNow } from '@/services/recovery/recoveryFlush';
import { checkRecoveryUpdateFlush, checkUpdaterFinalPhase, loadModule } from './recoveryUpdateChecks';
import { checkVoltooid } from './checkKit';

async function main(): Promise<void> {
  const writes: string[] = [];
  let writeError: Error | undefined;
  installFakeRecoveryIndexedDb({ onTransaction: mode => {
    if (mode === 'readwrite' && writeError) throw writeError;
  }, onPut: (_store, value) => {
    const ifc = (value as { ifc?: string }).ifc;
    if (ifc) writes.push(ifc);
  } });
  const ctx = createAppStoreContext();
  const s = () => ctx.store.getState();
  s().newProject();
  const taskId = s().addTask({ name: 'Versie oud' });
  const old = capturePayload(s());
  s().updateTask(taskId, { name: 'Versie nieuw' });
  const newer = capturePayload(s());
  const doc = (source: IFCSaveSource): RecoverySourceDocument => ({
    id: 'a', source, filePath: null, isDirty: true, datesAsRecorded: false,
    siteFileId: 'site-a', siteFileVersion: '7',
  });
  const normalize = (ifc: string) => {
    const stamp = /^FILE_NAME\('[^']*','([^']*)'/m.exec(ifc)?.[1];
    return (stamp ? ifc.split(`'${stamp}'`).join("'<tijd>'") : ifc)
      .replace(/^(#\d+=IFCOWNERHISTORY\((?:[^,]*,){7})\d+\)/m, '$1<tijd>)');
  };
  const parity = (source: IFCSaveSource, actual: RecoveryIfc | { ifc: RecoveryIfc }) => {
    const ifc = typeof actual === 'object' && 'ifc' in actual ? actual.ifc : actual;
    assert.ok(typeof ifc === 'string');
    assert.equal(normalize(ifc), normalize(
      writeIFC({ ...buildWriteIFCInput(source, 'planOnly'), xerSourceArchiveStorage: 'recovery-reference' }),
    ));
  };

  for (const latest of [old, newer]) {
    const tracker = new RecoveryDeltaTracker(), inputs: IFCSaveSource[] = [];
    const serialize = async (source: IFCSaveSource) => {
      inputs.push(source);
      return serializeRecoverySnapshot(source);
    };
    tracker.prefetchOrdinary('vervanging', [doc(old)], serialize);
    const recovery = await tracker.prepareAsync('a', [doc(latest)], serialize);
    assert.ok(recovery?.upserts[0]);
    parity(latest, recovery.upserts[0].ifc);
    assert.equal(inputs.length, latest === old ? 1 : 2, 'Hergebruik alleen een ongewijzigde momentopname.');
  }

  class Transport extends EventTarget implements RecoveryWorker {
    onmessage: Worker['onmessage'] = null;
    onerror: Worker['onerror'] = null;
    requests: RecoveryWorkerRequest[] = [];
    terminated = false;
    postMessage(message: RecoveryWorkerRequest) { this.requests.push(structuredClone(message)); }
    terminate() { this.terminated = true; }
    reply(index: number) {
      const request = this.requests[index]!;
      this.emit({ id: request.id, ifc: serializeRecoveryInput(request.snapshot) });
    }
    emit(data: RecoveryWorkerResponse) {
      this.onmessage?.call(this as unknown as Worker, { data } as MessageEvent<RecoveryWorkerResponse>);
    }
  }
  const turn = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

  const withHandle = { ...old, fileHandle: { cannotClone: () => undefined }, siteFileId: 'site-a' };
  const transport = new Transport();
  let starts = 0;
  const client = createRecoverySnapshotSerializer(() => { starts++; return transport; });
  const first = client.serialize(withHandle);
  const second = client.serialize(newer);
  await turn();
  assert.equal(starts, 1);
  assert.equal(transport.requests.length, 1, 'maximaal één actieve serialisatie');
  assert.equal('fileHandle' in transport.requests[0]!.snapshot.input, false);
  assert.equal('siteFileId' in transport.requests[0]!.snapshot.input, false);
  assert.equal('ifcSource' in transport.requests[0]!.snapshot.input, false, 'de bron reist niet mee nu zij in IFCSaveSource staat');
  let completed = false;
  const observer = first.then(() => { completed = true; });
  transport.emit({ id: 999, ifc: 'achterhaald antwoord' });
  await turn();
  assert.equal(completed, false, 'verkeerd verzoek-id wordt genegeerd');
  transport.reply(0);
  parity(old, await first);
  await observer;
  await turn();
  assert.equal(transport.requests.length, 2);
  transport.reply(1);
  parity(newer, await second);
  assert.equal(starts, 1, 'dezelfde worker wordt hergebruikt');
  client.dispose();
  assert.equal(transport.terminated, true);

  const restarted: Transport[] = [];
  const cancellable = createRecoverySnapshotSerializer(() => {
    const transport = new Transport();
    restarted.push(transport);
    return transport;
  });
  const stop = new AbortController();
  const cancelled = cancellable.serialize(old, false, stop.signal);
  await turn();
  assert.equal(restarted[0].requests.length, 1);
  const reason = new Error('Bewijs van de geplaatste kandidaat beschikbaar');
  const rejection = assert.rejects(cancelled, error => error === reason);
  stop.abort(reason);
  await rejection;
  assert.equal(restarted[0].terminated, true);
  const restartedWrite = cancellable.serialize(newer);
  await turn();
  assert.equal(restarted.length, 2);
  restarted[1].reply(0);
  parity(newer, await restartedWrite);
  cancellable.dispose();

  const uncloneable = new Transport();
  uncloneable.postMessage = () => { throw new Error('DataCloneError'); };
  for (const factory of [() => null, () => { throw new Error('CSP'); }, () => uncloneable]) {
    const fallback = createRecoverySnapshotSerializer(factory);
    parity(old, await fallback.serialize(old));
    fallback.dispose();
  }
  const badTransport = new Transport();
  const badClient = createRecoverySnapshotSerializer(() => badTransport);
  const badResult = badClient.serialize(old);
  await turn();
  badTransport.onerror?.call(badTransport as unknown as Worker, {
    message: 'workerstartfout', preventDefault: () => undefined,
  } as ErrorEvent);
  parity(old, await badResult);
  assert.equal(badTransport.terminated, true);
  badClient.dispose();
  const writerFailure = new Transport();
  const reusable = createRecoverySnapshotSerializer(() => writerFailure);
  const failedSerialization = reusable.serialize(old);
  await turn();
  writerFailure.emit({ id: writerFailure.requests[0]!.id, error: 'ongeldige bron' });
  await assert.rejects(failedSerialization, /ongeldige bron/);
  assert.equal(writerFailure.terminated, false, 'inhoudsfout schakelt de worker niet uit');
  const nextSerialization = reusable.serialize(newer);
  await turn();
  writerFailure.reply(1);
  parity(newer, await nextSerialization);
  reusable.dispose();

  const xer = readXER(new TextEncoder().encode([
    'ERMHDR\t23.12\t2026-01-01', '%T\tPROJECT', '%F\tproj_id\tproj_short_name', '%R\tP1\tProject',
    '%T\tTASK', '%F\ttask_id\tproj_id\ttask_code\ttask_name', '%R\tT1\tP1\tA1\tTaak', '%E',
  ].join('\n')));
  const imported = isMultiDocumentImport(xer) ? xer.results[0]! : xer;
  ctx.store.getState().applyOpenedImport(imported, {
    filePath: null, fileHandle: null, recompute: false, fit: false, linkedOpen: false,
  });
  const xerSource = capturePayload(s());
  assert.ok(xerSource.xerSourceArchive);
  const originalArchive = xerSource.xerSourceArchive;
  const guarded = { ...xerSource, xerSourceArchive: new Proxy(originalArchive, { get(target, key, receiver) {
    if (key === 'byteChunks' || key === 'readModel') throw new Error(`Verboden archiefkopie: ${String(key)}`);
    return Reflect.get(target, key, receiver) as unknown;
  } }) };
  const projected = recoverySnapshotInput(guarded);
  assert.deepEqual(Object.keys(projected.archive!).sort(), ['byteLength', 'format', 'selectorValid', 'sha256']);
  assert.equal('xer' in projected.input, false);
  parity(xerSource, serializeRecoveryInput(structuredClone(projected)));
  for (const selector of [undefined, 'bestaat-niet']) {
    const invalid = { ...xerSource, xerImportMetadata: null, xerSourceProjectId: selector };
    assert.throws(() => serializeRecoverySnapshot(invalid), /selector/);
  }

  let release!: (ifc: string) => void;
  let serializations = 0;
  const tracker = new RecoveryDeltaTracker();
  const serialize = async (source: IFCSaveSource) => {
    serializations++;
    if (serializations === 1) return new Promise<string>(resolve => { release = resolve; });
    return serializeRecoverySnapshot(source);
  };
  const a = runRecoveryTick(tracker, 'a', [doc(old)], serialize);
  const b = runRecoveryTick(tracker, 'a', [doc(newer)], serialize);
  await turn();
  assert.equal(serializations, 1);
  release(serializeRecoverySnapshot(old));
  assert.equal(await a, true);
  assert.equal(await b, true);
  assert.equal(writes.length, 2);
  assert.ok(writes[0]!.includes('Versie oud'));
  assert.ok(writes[1]!.includes('Versie nieuw'));
  const loaded = await loadRecovery();
  assert.ok(loaded.docs[0]!.ifc.includes('Versie nieuw'));
  assert.equal(loaded.docs[0]!.siteFileId, 'site-a');
  assert.equal(await runRecoveryTick(tracker, 'a', [doc(newer)], serialize), false);
  assert.equal(serializations, 2, 'ongewijzigde versie doet geen extra workerwerk');

  let enabled = true;
  const stoppedTracker = new RecoveryDeltaTracker();
  const stopped = runRecoveryTick(stoppedTracker, 'a', [doc(old)], async () =>
    new Promise<string>(resolve => { release = resolve; }), () => enabled);
  await turn();
  enabled = false;
  await clearRecovery();
  release(serializeRecoverySnapshot(old));
  assert.equal(await stopped, false);
  assert.equal((await loadRecovery()).docs.length, 0);
  assert.equal(stoppedTracker.mayHaveStoredSnapshot, false);

  const retryTracker = new RecoveryDeltaTracker();
  await assert.rejects(runRecoveryTick(retryTracker, 'a', [doc(old)], async () => { throw new Error('writerfout'); }));
  assert.equal(retryTracker.mayHaveStoredSnapshot, false);
  assert.equal(await runRecoveryTick(retryTracker, 'a', [doc(newer)]), true);
  const cached = new RecoveryDeltaTracker();
  let count = 0;
  const cachedSerialize = async (source: IFCSaveSource) => { count++; return serializeRecoverySnapshot(source); };
  await cached.prepareAsync('a', [doc(old)], cachedSerialize);
  assert.equal((await cached.prepareAsync('a', [doc(old)], cachedSerialize))!.upserts.length, 1);
  assert.equal(count, 1);

  let releaseRound!: () => void;
  let currentVersion = 'oud';
  const rounds: string[] = [];
  const queue = createTickQueue(async () => {
    rounds.push(currentVersion);
    await new Promise<void>(resolve => { releaseRound = resolve; });
  }, () => true);
  const running = queue();
  await turn();
  const unregister = registerRecoveryFlush(queue);
  currentVersion = 'nieuw';
  let flushed = false;
  const flush = flushRecoveryNow().then(() => { flushed = true; });
  await turn();
  assert.equal(flushed, false);
  releaseRound();
  await turn();
  assert.deepEqual(rounds, ['oud', 'nieuw']);
  assert.equal(flushed, false, 'flush wacht ook op de tweede ronde');
  releaseRound();
  await Promise.all([running, flush]);
  assert.equal(flushed, true);
  unregister();
  let queueEnabled = true;
  let stoppedRounds = 0;
  const stopQueue = createTickQueue(async () => {
    stoppedRounds++;
    await new Promise<void>(resolve => { releaseRound = resolve; });
  }, () => queueEnabled);
  const activeRound = stopQueue();
  await turn();
  const pendingRound = stopQueue();
  queueEnabled = false;
  releaseRound();
  await Promise.all([activeRound, pendingRound]);
  assert.equal(stoppedRounds, 1, 'stop annuleert de nog niet begonnen vervolgronde');
  let attempts = 0;
  const rejectingQueue = createTickQueue(() => {
    if (++attempts === 1) throw new Error('synchrone fout');
    return Promise.resolve();
  }, () => true);
  await assert.rejects(rejectingQueue(), /synchrone fout/);
  await rejectingQueue();
  assert.equal(attempts, 2, 'ook een synchrone fout houdt de flushrij niet bezet');

  for (let depth = 0; depth <= 64; depth++) {
    await clearRecovery();
    const gapTracker = new RecoveryDeltaTracker();
    let current = old;
    let hold = true;
    let releaseFirst!: (ifc: string) => void;
    const request = createTickQueue(async () => {
      const captured = current;
      await runRecoveryTick(gapTracker, 'a', [doc(captured)], async source => {
        if (hold) return new Promise<string>(resolve => { releaseFirst = resolve; });
        return serializeRecoverySnapshot(source);
      });
    }, () => true);
    const firstFlush = request();
    await turn();
    hold = false;
    releaseFirst(serializeRecoverySnapshot(old));
    let secondFlush: Promise<void> | undefined;
    await new Promise<void>(resolve => {
      const editAndFlush = (remaining: number) => {
        if (remaining > 0) { queueMicrotask(() => editAndFlush(remaining - 1)); return; }
        current = newer;
        secondFlush = request();
        resolve();
      };
      editAndFlush(depth);
    });
    await firstFlush;
    await secondFlush;
    assert.ok((await loadRecovery()).docs[0]!.ifc.includes('Versie nieuw'),
      `microtask-flush op diepte ${depth} resolveert vóór persistentie van de nieuwe versie`);
  }

  const disposedTransport = new Transport();
  const disposable = createRecoverySnapshotSerializer(() => disposedTransport);
  const active = disposable.serialize(old);
  const queued = disposable.serialize(newer);
  await turn();
  const rejected = Promise.all([assert.rejects(active, /gestopt/), assert.rejects(queued, /gestopt/)]);
  disposable.dispose();
  await rejected;
  assert.equal(disposedTransport.requests.length, 1);
  await checkRecoveryUpdateFlush(error => { writeError = error; });

  {
    await clearRecovery();
    const partial = new RecoveryDeltaTracker();
    const secondDoc = (source: IFCSaveSource): RecoverySourceDocument => ({ ...doc(source), id: 'b' });
    await runRecoveryTick(partial, 'a', [doc(old), secondDoc(old)]);
    const before = await loadRecovery();
    const fixture = readFileSync(new URL('./fixtures/periode-oude-minuutfractie.ifc', import.meta.url), 'utf8')
      .replace("IFCTIMEPERIOD('07:30.5:00','16:00:00')", "IFCTIMEPERIOD('07:30:01Z','16:00:00Z')");
    const calendar = readIFC(fixture).calendar;
    calendar.workTime!.byWeekday[1][0].start += 1;
    const unwriteable = { ...newer, calendar };
    assert.throws(() => serializeRecoverySnapshot(unwriteable), IfcCalendarTimePrecisionError);
    let refused = 0;
    const serializePartial = async (source: IFCSaveSource) => {
      if (source === unwriteable) refused++;
      return serializeRecoverySnapshot(source);
    };
    const other = { ...newer, project: { ...newer.project, name: 'Andere planning gewijzigd' } };
    const warn = console.warn;
    console.warn = () => {};
    try {
      await runRecoveryTick(partial, 'b', [doc(unwriteable), secondDoc(other)], serializePartial);
      const after = await loadRecovery();
      assert.equal(after.docs.find(d => d.id === 'a')?.ifc, before.docs.find(d => d.id === 'a')?.ifc, 'vorige snapshot blijft staan');
      assert.match(after.docs.find(d => d.id === 'b')!.ifc, /Andere planning gewijzigd/);
      await runRecoveryTick(partial, 'b', [doc(unwriteable), secondDoc(other)], serializePartial);
      assert.equal(refused, 2, 'geweigerde wijziging wordt opnieuw geprobeerd');
    } finally { console.warn = warn; }
    const initial = new RecoveryDeltaTracker();
    console.warn = () => {};
    try { await runRecoveryTick(initial, 'a', [doc(unwriteable), secondDoc(other)], serializePartial); }
    finally { console.warn = warn; }
    assert.deepEqual((await loadRecovery()).docs.map(d => d.id), ['b']);
  }

  {
    const transport = new Transport();
    const client = createRecoverySnapshotSerializer(() => transport);
    const result = client.serialize(newer);
    const rejected = assert.rejects(result, IfcCalendarTimePrecisionError);
    await turn();
    const response = { id: transport.requests[0]!.id, error: 'precisie', calendarTimeMinutes: 451 };
    transport.emit(response);
    await rejected;
    assert.equal(transport.terminated, false);
    const next = client.serialize(old);
    await turn();
    transport.reply(1);
    parity(old, await next);
    client.dispose();
  }
  {
    await clearRecovery();
    const tracker = new RecoveryDeltaTracker();
    const { data } = createExtensionApi('ifc-verwijzingen', [], undefined, ctx, { app: ctx, showNotification() {} });
    const workerGlobal = Object.assign(new EventTarget(), {
      onmessage: null as ((event: { data: RecoveryWorkerRequest }) => void) | null,
      postMessage: (data: RecoveryWorkerResponse) => transport.emit(structuredClone(data)),
    });
    const transport = new class extends Transport {
      override postMessage(request: RecoveryWorkerRequest) {
        super.postMessage(request);
        queueMicrotask(() => workerGlobal.onmessage!({ data: structuredClone(request) }));
      }
    }();
    loadModule('src/services/recovery/recoverySnapshot.worker.ts', {
      '@/utils/errors': { errorText },
      '@/services/ifc/ifcErrors': { IfcCalendarTimePrecisionError, IfcMissingReferenceError },
      './recoverySnapshotInput': { writeRecoverySnapshot },
      '@/services/ifc/saveWorker/writerInputMirror': { ValueBuilder },
    }, { self: workerGlobal });
    const client = createRecoverySnapshotSerializer(() => transport);
    await runRecoveryTick(tracker, 'a', [doc(old), { ...doc(old), id: 'b' }], client.serialize);
    const before = await loadRecovery();
    data.loadProject({
      project: data.getProject(), calendar: data.getCalendar(), tasks: data.getTasks(),
      resources: data.getResources(), assignments: data.getAssignments(),
      sequences: [{ id: 'extensie-relatie', predecessorId: 'ontbreekt', successorId: taskId, type: 'FINISH_START', lagDays: 0 }],
    });
    const invalid = capturePayload(s());
    const warn = console.warn;
    console.warn = () => {};
    try {
      await runRecoveryTick(tracker, 'b', [doc(invalid), { ...doc(newer), id: 'b' }], client.serialize);
      assert.equal(transport.terminated, false, 'de worker bleef bruikbaar na de weigering');
      assert.equal(transport.requests.length, 4, 'beide documenten gingen in beide rondes door de worker');
    } finally { console.warn = warn; client.dispose(); }
    const after = await loadRecovery();
    assert.equal(after.docs.find(d => d.id === 'a')?.ifc, before.docs.find(d => d.id === 'a')?.ifc);
    assert.equal(readIFC(after.docs.find(d => d.id === 'b')!.ifc).tasks[0]!.name, 'Versie nieuw');
  }
  await checkUpdaterFinalPhase();
  console.log('OK  recovery-worker: pariteit, archiefgrens, volgorde, cache, fallback, afzonderlijke kalenderweigering en stopraces groen');
  checkVoltooid();
}

await main();
