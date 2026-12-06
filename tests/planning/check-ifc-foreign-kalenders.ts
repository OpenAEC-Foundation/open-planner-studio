import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkVoltooid } from './checkKit';
import { loadStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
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
const { placedPlanningInOrder, prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
const { provenOracleRefusal } = await import('./provenOracle');
const { taskSaveIntent } = await import('@/services/ifc/foreign/mergeEditIntent');
const { writeVerifiedCalendars } = await import('@/services/ifc/foreign/mergeCalendarVerification');
const { readIfcBytes } = await import('@/services/ifc/foreign/ifcBytesRoute');
const { scanForeignStep } = await import('@/services/ifc/foreign/oldOwnHeader');
const { stepIndexData, StepIndex } = await import('@/services/ifc/foreign/stepScanner');
const { replaceRefsOutsideText } = await import('@/services/ifc/foreign/lossCheck');
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { placeVerifiedOwnedRows, projectOwnedInput } = await import('@/services/ifc/foreign/mergeTaskStructureVerification');
const { registerRecoveryFlush } = await import('@/services/recovery/recoveryFlush');
const { RecoveryDeltaTracker } = await import('@/services/recovery/recoveryDelta');
const { runRecoveryTick, serializeRecoverySnapshot } = await import('@/services/recovery/recoverySnapshot');
const { loadRecovery } = await import('@/services/recovery/recoveryStore');
const { recoverySourceDocument } = await import('@/state/recoverySourceDocument');
const { readRecoveryDocument } = await import('@/state/readRecoveryDocument');
const { withCanonicalHolidayEnds } = await import('@/utils/holidayRange');
const { simpleBreakPatch } = await import('@/utils/effectiveWorkTime');

const date = new Date();
const data = generateBenchmarkProject(100, { seed: 0x5eed });
const extra = { ...data.calendar, id: 'toets-kalender', name: 'Toetskalender' };
const solved = new CPMSolver(data.tasks.filter(task => task.childIds.length === 0),
  expandSummaryRelations(data.tasks, data.sequences).sequences, data.calendar, [data.calendar, extra], solveOptionsFor(data.project)).solve();
applyCpmResult(data.tasks, solved, { projectCalendar: data.calendar, calendars: [data.calendar, extra] });
const native = writeIFCWithChoices({ ...data, resourceCalendars: [extra] }, new Date(date.getTime() - 3_600_000)).content;
const stepTask = /^#(\d+)=IFCTASK\(/m.exec(native)![1];
const stepResource = /^#(\d+)=IFC[A-Z]+RESOURCE\(/m.exec(native)![1];
const relation = `#190000=IFCRELASSIGNSTORESOURCE('0000000000000000190000',$,'Vreemde koppeling',$,(#${stepTask}),$,#${stepResource});\n`;
const encode = new TextEncoder(), decode = new TextDecoder();
const bytes = encode.encode(native.replace(/ENDSEC;\nEND-ISO/, relation + 'ENDSEC;\nEND-ISO'));
const writtenAt = new Date(date.getTime() - 3_600_000);
const literal = writeIFCWithChoices({ ...data, resourceCalendars: [extra],
  ifcLiteralCalendarIds: [data.calendar.id, extra.id] }, writtenAt).content;
const literalNative = writeIFCWithChoices(await readIfcBytes(encode.encode(literal)), writtenAt).content;
const literalTask = /^#(\d+)=IFCTASK\(/m.exec(literalNative)![1], literalResource = /^#(\d+)=IFC[A-Z]+RESOURCE\(/m.exec(literalNative)![1];
const literalRelation = relation.replace(`#${stepTask})`, `#${literalTask})`).replace(`#${stepResource});`, `#${literalResource});`);
const literalBytes = encode.encode(literalNative.replace(/ENDSEC;\nEND-ISO/, literalRelation + 'ENDSEC;\nEND-ISO'));

for (const scenario of ['werktijd', 'werktijd-met-pauze', 'uitzondering', 'taakkalender', 'resourcekalender', 'bibliotheek-midden', 'taakkalender-bewaakte-weigering'] as const) {
  reseed(804);
  const port = new InProcessWorker();
  const worker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => port });
  let stopActivation = () => {};
  try {
    const { store } = createAppStoreContext({ ifcSaveCompute: worker.compute, scanIfcForSave: worker.scanIfcForSave });
    const activation = await followActivation(store, worker);
    stopActivation = activation.stop;
    store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
    await store.getState().openOpenedFile({ name: 'kalender.ifc', content: '', bytes: scenario === 'taakkalender' ? literalBytes : bytes, ref: null });
    await settledAfterOpen(store);
    const before = store.getState(), source = before.ifcSource!;
    const calendar = before.calendars.find(candidate => candidate.name === extra.name)!;
    const cached = nativeRenameIndex(source);
    assert.ok(cached, `${scenario}: bronindex`);
    if (scenario === 'werktijd' || scenario === 'werktijd-met-pauze') {
      const shift = { workStartHour: calendar.workStartHour + 1, workEndHour: calendar.workEndHour + 1 };
      const patch = scenario === 'werktijd' ? shift : simpleBreakPatch(calendar, shift);
      const modified = before.calendars.map(value => withCanonicalHolidayEnds(value === calendar
        ? { ...value, ...patch } : value));
      assert.equal(before.commitCalendarLibrary(modified, before.project.calendarId), true);
      store.getState().runCPM({ withinEvent: true });
    }
    else if (scenario === 'uitzondering') before.updateCalendar(calendar.id, {
      workingExceptions: [{ name: 'Extra werk', startDate: '2026-03-07', endDate: '2026-03-07', bands: [{ start: 540, end: 660 }] }],
    });
    else if (scenario === 'bibliotheek-midden') {
      const added = { ...calendar, id: 'midden-kalender', name: 'Middenkalender', workStartHour: calendar.workStartHour + 1 };
      const modified = before.calendars.flatMap(value => value === calendar ? [added, value] : [value]);
      assert.equal(before.commitCalendarLibrary(modified, before.project.calendarId), true);
      const library = buildWriteIFCInput(store.getState(), 'merge').resourceCalendars!.map(value => value.id);
      assert.ok(library.indexOf(added.id) < library.indexOf(calendar.id), `${scenario}: de nieuwe kalender staat vóór een bestaande`);
    }
    else if (scenario === 'taakkalender') before.setTaskCalendar('bm-leaf-0', calendar.id);
    else if (scenario === 'taakkalender-bewaakte-weigering') before.setTaskCalendar('bm-leaf-1', calendar.id);
    else before.updateResource(before.resources[0].id, { calendarId: calendar.id });
    const input = buildWriteIFCInput(store.getState(), 'merge');
    const intent = taskSaveIntent(source.opened!, input);
    assert.ok(intent?.kind === 'calendars', `${scenario}: bewerkingsintentie`);
    const provedSource = { ...source, renameProof: { version: 1, sha256: source.sha256, checked: 'full' } } as const;
    const fast = await writeVerifiedCalendars(provedSource, cached, intent.edit, date);
    if (scenario === 'taakkalender-bewaakte-weigering') {
      assert.equal(fast, undefined);
      await assert.rejects(prepareIfcWrite(input, source), { code: 'merge-needs-phase2' });
      continue;
    }
    const guarded = await prepareIfcWrite(input, source);
    assert.ok(fast, `${scenario}: gecontroleerde plaatsing`);
    assert.equal(await provenOracleRefusal(provedSource, fast.prepared), undefined, `${scenario}: de opslagproef met de directe vergelijking`);
    if (scenario === 'werktijd') {
      assert.equal(fast.prepared.source.chunkIds, source.chunkIds, `De kalenderwijziging behoudt de oorspronkelijke STEP-index: ${JSON.stringify({
        project: intent.edit.calendar?.id, bibliotheek: intent.edit.library?.changed.map(value => value.id), taken: intent.edit.tasks.length,
      })}`);
    }
    if (scenario === 'werktijd-met-pauze') assert.equal(fast.prepared.source.stepIds, source.stepIds, 'Alleen de kalendersectie wordt geprojecteerd');
    const expected = guarded.bytes, actual = fast.prepared.bytes;
    const actualIndex = scanForeignStep(actual), expectedIndex = scanForeignStep(expected);
    assert.equal(actualIndex.count, expectedIndex.count, scenario);
    if (scenario === 'werktijd') {
      const old = scanForeignStep(source.bytes);
      const row = (index: typeof old, content: Uint8Array, part: number) =>
        decode.decode(content.subarray(index.entityStart(part), index.end(part)));
      const period = Array.from({ length: actualIndex.count }, (_, part) => part).find(part => {
        if (actualIndex.type(part) !== 'IFCTIMEPERIOD') return false;
        const previous = old.chunkOf(actualIndex.id(part));
        return previous >= 0 && row(old, source.bytes, previous) !== row(actualIndex, actual, part);
      });
      assert.ok(period !== undefined);
      const retained = row(old, source.bytes, old.chunkOf(actualIndex.id(period)));
      const omitted = encode.encode(decode.decode(actual).replace(row(actualIndex, actual, period), retained));
      assert.equal(placedPlanningInOrder(actualIndex, input, fast.prepared.source.stepIds), true);
      assert.equal(await provenOracleRefusal(source, fast.prepared), undefined);
      assert.ok(await provenOracleRefusal(source, fast.prepared, omitted),
        'Een werkblok op de oude uren gaat niet door de opslagproef van het kalenderbewijs.');
    }
    const remap = new Map<number, string>();
    for (let part = 0; part < actualIndex.count; part++) {
      if (!actualIndex.isEntity(part) || actualIndex.id(part) === expectedIndex.id(part)) continue;
      assert.equal(fast.prepared.source.classes[part], 1, scenario);
      remap.set(Number(actualIndex.id(part)), '#' + expectedIndex.id(part));
    }
    const normalized = replaceRefsOutsideText(decode.decode(actual), id => remap.get(id))
      .replace(/('WorkingExceptionIds',\$,IFCTEXT\(')(\[[^']*\])('\))/g, (_line, start: string, value: string, end: string) =>
        start + JSON.stringify((JSON.parse(value) as string[]).map(id => remap.get(Number(id))?.slice(1) ?? id)) + end);
    const oracle = decode.decode(expected);
    const difference = [...normalized].findIndex((character, position) => character !== oracle[position]);
    assert.ok(normalized === oracle, `${scenario}: afwijking op ${difference} ${JSON.stringify([
      normalized.slice(difference - 25, difference + 110), oracle.slice(difference - 25, difference + 110),
    ])}`);
    assert.ok(decode.decode(actual).includes((scenario === 'taakkalender' ? literalRelation : relation).trim()));
    assert.deepEqual(Object.fromEntries(Object.entries(fast.prepared.source.stepIds)
      .map(([key, id]) => [key, Number(remap.get(id)?.slice(1) ?? id)])), guarded.source.stepIds, scenario);
    const reopened = await readIfcBytes(actual), guardedReopened = await readIfcBytes(expected);
    assert.deepEqual(reopened.calendar, guardedReopened.calendar, scenario);
    assert.deepEqual(reopened.resourceCalendars, guardedReopened.resourceCalendars, scenario);
    assert.deepEqual(reopened.tasks, guardedReopened.tasks, scenario);
    assert.deepEqual(reopened.resources, guardedReopened.resources, scenario);
    const scanned = stepIndexData(actualIndex);
    for (const key of ['kind', 'start', 'end', 'entStart', 'idNum', 'outOff', 'outTarget', 'outArg', 'inOff', 'inSource', 'inArg'] as const) {
      assert.deepEqual(fast.index.data[key], scanned[key], `${scenario} indexveld ${key}`);
    }
    if (scenario === 'resourcekalender') {
      const index = new StepIndex({ ...cached.data, bytes: source.bytes });
      const projection = projectOwnedInput(provedSource, cached, cached.taskStructure!, index, input,
        { properties: new Map(), taskIds: new Set() }, date)!;
      const changed = projection.rows.find(row => typeof row !== 'number' && row.line.includes('IFCRELASSIGNSTOCONTROL'));
      assert.ok(changed && typeof changed !== 'number');
      const rows = projection.rows.map(row => row === changed ? { ...changed, line: changed.line.replace(/,#\d+\);$/, ',#190000);') } : row);
      assert.equal(await placeVerifiedOwnedRows(provedSource, cached, index, input, { ...projection, rows }, 'calendars', false), undefined);
    }
    assert.ok(await activation.proof(), scenario);
    const output = await worker.compute({ kind: 'merge', input, source, checkRename: true }, undefined, before.activeDocumentId);
    assert.equal(output.prepared?.source.renameProof?.checked, 'calendars', scenario);
    assert.ok(port.requests.some(request => 'calendars' in request), scenario);
    assert.deepEqual(output.prepared?.bytes, actual, scenario);
    console.log(`OK kalender ${scenario}: worker, bewaakte writer, herlezen en STEP-topologie`);
  } finally { stopActivation(); worker.dispose(); }
}

for (const scenario of ['gebruikte achter ongebruikte', 'ongebruikte vooraan'] as const) {
  reseed(804);
  const { store } = createAppStoreContext();
  store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
  await store.getState().openOpenedFile({ name: 'kalender.ifc', content: '', bytes, ref: null });
  await settledAfterOpen(store);
  const before = store.getState(), source = before.ifcSource!;
  const calendar = before.calendars.find(candidate => candidate.name === extra.name)!;
  const added = { ...calendar, id: 'volgorde-kalender', name: 'Volgordekalender', workStartHour: calendar.workStartHour + 1 };
  const modified = scenario === 'gebruikte achter ongebruikte' ? [...before.calendars, added]
    : before.calendars.flatMap(value => value === calendar ? [added, value] : [value]);
  assert.equal(before.commitCalendarLibrary(modified, before.project.calendarId), true);
  store.getState().updateResource(before.resources[0].id, { calendarId: scenario === 'gebruikte achter ongebruikte' ? added.id : calendar.id });
  const input = buildWriteIFCInput(store.getState(), 'merge');
  const library = (value: { project: { calendarId: string }; resourceCalendars?: { id: string; name: string }[] }) =>
    (value.resourceCalendars ?? []).filter(cal => cal.id !== value.project.calendarId).map(cal => cal.name);
  const wanted = library(input);
  assert.deepEqual(wanted.slice(-2), scenario === 'gebruikte achter ongebruikte' ? [extra.name, added.name] : [added.name, extra.name], scenario);
  const guarded = await prepareIfcWrite(input, source);
  assert.deepEqual(library(await readIfcBytes(guarded.bytes)), wanted, `${scenario}: bewaakte samenvoeging houdt de bibliotheekvolgorde`);
  const intent = taskSaveIntent(source.opened!, input);
  assert.ok(intent?.kind === 'calendars', `${scenario}: kalenderbewerking`);
  const provedSource = { ...source, renameProof: { version: 1, sha256: source.sha256, checked: 'full' } } as const;
  const fast = await writeVerifiedCalendars(provedSource, nativeRenameIndex(source)!, intent.edit, date);
  assert.equal(fast?.prepared.source.renameProof?.checked, 'calendars', `${scenario}: kalenderbewijs`);
  assert.deepEqual(library(await readIfcBytes(fast.prepared.bytes)), wanted, `${scenario}: kalenderbewijs houdt de bibliotheekvolgorde`);
  assert.equal(await provenOracleRefusal(provedSource, fast.prepared), undefined, `${scenario}: opslagproef`);
  console.log(`OK kalender volgorde ${scenario}: bewaakte samenvoeging en kalenderbewijs heropenen de bibliotheek in de volgorde van de planner`);
}

const directory = mkdtempSync(join(tmpdir(), 'ops-ifc-kalenders-'));
const filepath = join(directory, 'kalender.ifc');
const ipc = installNodeFileIpc({ appDataDir: directory });
const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (...args: unknown[]) => Promise<unknown> } }).__TAURI_INTERNALS__;
const invoke = internals.invoke;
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
let serialized = 0;
const unregister = registerRecoveryFlush(async () => {
  const state = store.getState();
  await runRecoveryTick(tracker, state.activeDocumentId, state.getOpenDocumentPayloads().map(({ id, payload }) =>
    recoverySourceDocument(id, payload, true)), async value => { serialized++; return serializeRecoverySnapshot(value); });
});
try {
  writeFileSync(filepath, bytes);
  store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
  await store.getState().openOpenedFile({ name: 'kalender.ifc', content: '', bytes, ref: { kind: 'path', path: filepath } });
  await settledAfterOpen(store);
  const start = store.getState(), document = start.activeDocumentId;
  assert.ok(await activation.proof());
  const calendar = start.calendars.find(value => value.name === extra.name)!;
  start.updateCalendar(calendar.id, { workStartHour: 9, hoursPerDay: 7 });
  let recovered = false, failure: unknown;
  internals.invoke = async (...args) => {
    if (args[0] !== 'place_file_exclusive' || recovered) return invoke(...args);
    try {
      const pending = await loadRecovery();
      const doc = pending.docs.find(d => d.id === document)!;
      assert.match(doc.ifcSource?.pendingSha256 ?? '', /^[a-f0-9]{64}$/);
      writeFileSync(filepath, bytes.subarray(0, 511));
      try {
        const restored = await readRecoveryDocument(doc, pending.archives, true);
        assert.equal(restored.resourceCalendars?.find(value => value.name === extra.name)?.workStartHour, 9);
        assert.equal(restored.filePath, null);
      } finally { writeFileSync(filepath, bytes); }
      recovered = true;
      return await invoke(...args);
    } catch (error) { failure = error; throw error; }
  };
  await store.getState().saveFile();
  if (failure) throw failure;
  assert.ok(recovered);
  assert.equal(serialized, 0);
  assert.equal(store.getState().ifcSource?.renameProof?.checked, 'calendars');
  assert.equal(store.getState().isDirty, false);
  start.updateCalendar(calendar.id, { name: 'Bewaarde kalender' });
  await store.getState().saveFile();
  assert.equal(store.getState().ifcSource?.renameProof?.checked, 'calendars');
  assert.equal((await readIfcBytes(new Uint8Array(readFileSync(filepath)))).resourceCalendars?.find(value => value.id === calendar.id)?.name, 'Bewaarde kalender');
  const anchor = store.getState().tasks.find(t => !t.childIds.length)!;
  store.getState().addTask({ name: 'Bewaakte tussenstap', position: { anchorId: anchor.id, where: 'below' } });
  store.getState().setProject({ name: 'Bewaakte tussenstap' });
  InProcessWorker.bareCandidates = true;
  await store.getState().saveFile();
  InProcessWorker.bareCandidates = false;
  assert.equal(store.getState().ifcSource?.renameProof?.checked, 'full');
  store.getState().updateCalendar(calendar.id, { name: 'Na de bewaakte opslag' });
  const asked = requestKinds().length;
  await store.getState().saveFile();
  assert.deepEqual(requestKinds().slice(asked), ['job'],
    'Een bewijs zonder structuurindeling stuurt alleen de bewaakte samenvoeging, zonder calendars-verzoek.');
  assert.equal(store.getState().ifcSource?.renameProof?.checked, 'full');
  assert.equal((await readIfcBytes(new Uint8Array(readFileSync(filepath)))).resourceCalendars?.find(value => value.id === calendar.id)?.name, 'Na de bewaakte opslag');
  console.log('OK kalenders: twee bewezen opslagacties en herstel met een afgeknot doel, daarna direct bewaakt zonder structuurindeling');
} finally {
  internals.invoke = invoke;
  unregister();
  activation.stop();
  worker.dispose();
  ipc.dispose();
  rmSync(directory, { force: true, recursive: true });
}

checkVoltooid();
