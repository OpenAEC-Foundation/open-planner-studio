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
const { idPlanScan, matchesPlacedPlanning, prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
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

for (const scenario of ['werktijd', 'werktijd-met-pauze', 'uitzondering', 'taakkalender', 'resourcekalender', 'taakkalender-bewaakte-weigering'] as const) {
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
    else if (scenario === 'taakkalender') before.setTaskCalendar('bm-leaf-0', calendar.id);
    else if (scenario === 'taakkalender-bewaakte-weigering') before.setTaskCalendar('bm-leaf-1', calendar.id);
    else before.updateResource(before.resources[0].id, { calendarId: calendar.id });
    const input = buildWriteIFCInput(store.getState(), 'merge');
    const intent = taskSaveIntent(source.opened!, input);
    assert.ok(intent?.kind === 'calendars', `${scenario}: bewerkingsintentie`);
    const provedSource = { ...source, renameProof: { version: 1, sha256: source.sha256, checked: 'full' } } as const;
    if (scenario !== 'taakkalender-bewaakte-weigering') assert.ok(await activation.proof(), scenario);
    const planBefore = { ...idPlanScan };
    const fast = await writeVerifiedCalendars(provedSource, cached, intent.edit, date);
    const planWork = { taskGlobalIds: idPlanScan.taskGlobalIds - planBefore.taskGlobalIds, hashSearches: idPlanScan.hashSearches - planBefore.hashSearches };
    if (scenario === 'taakkalender-bewaakte-weigering') {
      assert.equal(fast, undefined);
      await assert.rejects(prepareIfcWrite(input, source), { code: 'merge-needs-phase2' });
      continue;
    }
    const guarded = await prepareIfcWrite(input, source);
    assert.ok(fast, `${scenario}: gecontroleerde plaatsing`);
    if (scenario === 'werktijd') {
      assert.equal(fast.prepared.source.chunkIds, source.chunkIds, `De kalenderwijziging behoudt de oorspronkelijke STEP-index: ${JSON.stringify({
        project: intent.edit.calendar?.id, bibliotheek: intent.edit.library?.changed.map(value => value.id), taken: intent.edit.tasks.length,
      })}`);
      assert.deepEqual(planWork, { taskGlobalIds: 0, hashSearches: 0 },
        'Een kalenderopslag die elk STEP-id hergebruikt, zoekt geen ID-grens in de ruwe bytes en leest geen taak-GlobalIds.');
    }
    const taskSeeds = Object.keys(source.stepIds).filter(seed => seed.startsWith('task:')).length;
    assert.ok(planWork.taskGlobalIds === 0 || planWork.taskGlobalIds === taskSeeds, `${scenario}: hooguit één ID-plan per opslag (${planWork.taskGlobalIds})`);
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
      assert.equal(await matchesPlacedPlanning(actualIndex, actual, source.opened!, input, fast.prepared.literalCalendarIds, fast.prepared.source.stepIds), true);
      assert.equal(await matchesPlacedPlanning(scanForeignStep(omitted), omitted, source.opened!, input, fast.prepared.literalCalendarIds, fast.prepared.source.stepIds), false,
        'Een werkblok op de oude uren mag niet onder het nieuwe kalenderbewijs staan.');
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
    assert.deepEqual(fast.prepared.source.stepIds, guarded.source.stepIds, scenario);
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
      assert.equal(await placeVerifiedOwnedRows(provedSource, cached, index, input, { ...projection, rows }, 'calendars', false, date), undefined);
    }
    assert.ok(await activation.proof(), scenario);
    const output = await worker.compute({ kind: 'merge', input, source, checkRename: true }, undefined, before.activeDocumentId);
    assert.equal(output.prepared?.source.renameProof?.checked, 'calendars', scenario);
    assert.ok(port.requests.some(request => 'calendars' in request), scenario);
    assert.deepEqual(output.prepared?.bytes, actual, scenario);
    console.log(`OK kalender ${scenario}: worker, bewaakte writer, herlezen en STEP-topologie`);
  } finally { stopActivation(); worker.dispose(); }
}

async function openCalendarFixture(fileBytes: Uint8Array) {
  reseed(804);
  const port = new InProcessWorker();
  const worker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => port });
  const { store } = createAppStoreContext({ ifcSaveCompute: worker.compute, scanIfcForSave: worker.scanIfcForSave });
  const activation = await followActivation(store, worker);
  store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
  await store.getState().openOpenedFile({ name: 'kalender.ifc', content: '', bytes: fileBytes, ref: null });
  await settledAfterOpen(store);
  const before = store.getState(), source = before.ifcSource!;
  const calendar = before.calendars.find(candidate => candidate.name === extra.name)!;
  const save = (input: ReturnType<typeof buildWriteIFCInput>) =>
    worker.compute({ kind: 'merge', input, source, checkRename: true }, undefined, before.activeDocumentId);
  const close = () => { activation.stop(); worker.dispose(); };
  return { store, port, activation, before, source, calendar, cached: nativeRenameIndex(source), save, close,
    proved: { ...source, renameProof: { version: 1, sha256: source.sha256, checked: 'full' } } as const };
}

const nativeIndex = scanForeignStep(encode.encode(native));
const toetsCalendar = Array.from({ length: nativeIndex.count }, (_, part) => part)
  .find(part => nativeIndex.type(part) === 'IFCWORKCALENDAR' && nativeIndex.argTokens(part)?.[2] === `'${extra.name}'`)!;
const periodOf = (part: number): number => {
  if (nativeIndex.type(part) === 'IFCTIMEPERIOD') return part;
  for (let ref = nativeIndex.outStart(part); ref < nativeIndex.outEnd(part); ref++) {
    const found = periodOf(nativeIndex.outTarget(ref));
    if (found >= 0) return found;
  }
  return -1;
};
const sharedPeriod = Number(nativeIndex.id(periodOf(toetsCalendar)));
const sharedRelation = relation.replace(`(#${stepTask})`, `(#${stepTask},#${sharedPeriod})`);
const sharedBytes = encode.encode(native.replace(/ENDSEC;\nEND-ISO/, sharedRelation + 'ENDSEC;\nEND-ISO'));
{
  const opened = await openCalendarFixture(sharedBytes);
  try {
    const { store, before, source, calendar, cached } = opened;
    assert.equal(source.classes[scanForeignStep(source.bytes).chunkOf(sharedPeriod)], 2, 'De periode is gedeelde context');
    assert.ok(cached && await opened.activation.proof());
    const modified = before.calendars.map(value => withCanonicalHolidayEnds(value === calendar
      ? { ...value, workStartHour: calendar.workStartHour + 1, workEndHour: calendar.workEndHour + 1 } : value));
    assert.equal(before.commitCalendarLibrary(modified, before.project.calendarId), true);
    store.getState().runCPM({ withinEvent: true });
    const input = buildWriteIFCInput(store.getState(), 'merge');
    const intent = taskSaveIntent(source.opened!, input);
    assert.ok(intent?.kind === 'calendars');
    assert.equal(await writeVerifiedCalendars(opened.proved, cached, intent.edit, date) === undefined, true,
      'Een kalenderbewijs mag een gedeelde periode niet herschrijven.');
    await assert.rejects(prepareIfcWrite(input, source), { code: 'merge-needs-phase2' });
    await assert.rejects(opened.save(input), { code: 'merge-needs-phase2' });
    assert.ok(opened.port.requests.some(request => 'calendars' in request));
  } finally { opened.close(); }
}
{
  const opened = await openCalendarFixture(sharedBytes);
  try {
    const { store, before, calendar, cached } = opened;
    assert.ok(cached && await opened.activation.proof());
    before.updateResource(before.resources[0].id, { calendarId: calendar.id });
    const input = buildWriteIFCInput(store.getState(), 'merge');
    const output = await opened.save(input);
    assert.equal(output.prepared?.source.renameProof?.checked, 'calendars');
    const saved = output.prepared!.source;
    assert.equal(saved.classes[scanForeignStep(saved.bytes).chunkOf(sharedPeriod)], 2,
      'Na een bewezen opslag blijft de gedeelde periode gedeelde context.');
    const next = await prepareIfcWrite(input, saved);
    assert.equal((await readIfcBytes(next.bytes)).resources[0].calendarId, calendar.id);
  } finally { opened.close(); }
}
console.log('OK kalenders: een gedeelde periode gaat naar de bewaakte merge en blijft gedeelde context na een bewezen opslag');

const exception = { name: 'Extra werk', startDate: '2026-03-07', endDate: '2026-03-07', bands: [{ start: 540, end: 660 }] };
for (const hidden of ['tab', 'commentaar'] as const) {
  const hiddenId = 190019;
  const tail = hidden === 'tab'
    ? `/* verborgen *\t/#${hiddenId}=IFCWORKTIME('Verborgen',$,$,$,$,$);/* einde */`
    : `/* #${hiddenId}=IFCWORKTIME('Verborgen',$,$,$,$,$); */`;
  const fileBytes = encode.encode(native.replace(/ENDSEC;\nEND-ISO/, relation.trimEnd() + tail + '\nENDSEC;\nEND-ISO'));
  const opened = await openCalendarFixture(fileBytes);
  try {
    const { store, before, calendar } = opened;
    await opened.activation.proof();
    before.updateCalendar(calendar.id, { workingExceptions: [exception] });
    const input = buildWriteIFCInput(store.getState(), 'merge');
    const output = await opened.save(input);
    const bytes = output.prepared!.bytes, text = decode.decode(bytes);
    const declared = text.match(new RegExp(`#${hiddenId}\\s*=`, 'g'))?.length ?? 0;
    if (hidden === 'tab') {
      assert.notEqual(output.prepared?.source.renameProof?.checked, 'calendars',
        'Een record achter een sluitteken met een tab is voor de scanner een record, zoals voor de lezer.');
      assert.equal(declared, 1, `#${hiddenId} staat één keer in het bestand`);
      assert.ok(scanForeignStep(bytes).chunkOf(hiddenId) >= 0);
    } else {
      assert.equal(output.prepared?.source.renameProof?.checked, 'calendars');
      assert.equal(declared, 1, `Een nieuw kalenderrecord krijgt geen nummer dat al in behouden bytes staat (#${hiddenId})`);
    }
    const reopened = await readIfcBytes(bytes);
    assert.deepEqual(reopened.resourceCalendars?.find(value => value.id === calendar.id)?.workingExceptions?.map(value => value.name), [exception.name]);
  } finally { opened.close(); }
}
console.log('OK kalenders: nieuwe kalenderrecords nemen geen nummer uit behouden bytes, ook niet achter een sluitteken met een tab');

for (const edit of ['vrijdag', 'feestdag', 'werkuren'] as const) {
  const opened = await openCalendarFixture(bytes);
  const decodeText = TextDecoder.prototype.decode;
  try {
    const { store, before, source, cached } = opened;
    assert.ok(cached && await opened.activation.proof());
    const project = before.calendars.find(value => value.id === before.project.calendarId)!;
    const changed = edit === 'vrijdag' ? { ...project, workDays: project.workDays.filter(day => day !== 5) }
      : edit === 'feestdag' ? { ...project, holidays: [...project.holidays, { name: 'Extra vrij', startDate: before.project.startDate!.slice(0, 10), endDate: before.project.startDate!.slice(0, 10) }] }
      : { ...project, workStartHour: project.workStartHour + 1, workEndHour: project.workEndHour + 1 };
    assert.equal(before.commitCalendarLibrary(before.calendars.map(value => withCanonicalHolidayEnds(value === project ? changed : value)),
      before.project.calendarId), true);
    store.getState().runCPM({ withinEvent: true });
    const input = buildWriteIFCInput(store.getState(), 'merge');
    const intent = taskSaveIntent(source.opened!, input);
    assert.ok(intent?.kind === 'calendars', edit);
    assert.ok(intent.edit.tasks.length > 0, edit);
    let wholeSource = 0;
    TextDecoder.prototype.decode = function (this: TextDecoder, ...args: Parameters<TextDecoder['decode']>) {
      const [input] = args;
      if (input && 'byteLength' in input && input.byteLength >= source.bytes.length) wholeSource++;
      return decodeText.apply(this, args);
    };
    const fast = await writeVerifiedCalendars(opened.proved, cached, intent.edit, date);
    TextDecoder.prototype.decode = decodeText;
    assert.equal(fast === undefined, true, edit);
    assert.equal(wholeSource, 0, `${edit}: de kalenderroute weigert op de taaktijden zonder de hele eigen sectie te projecteren`);
    const output = await opened.save(input);
    assert.equal(output.prepared?.source.renameProof?.checked, 'full', edit);
    assert.deepEqual((await readIfcBytes(output.prepared!.bytes)).calendar, (await readIfcBytes((await prepareIfcWrite(input, source)).bytes)).calendar, edit);
  } finally {
    TextDecoder.prototype.decode = decodeText;
    opened.close();
  }
}
console.log('OK kalenders: projectkalender met nieuwe taaktijden gaat zonder volledige projectie naar de bewaakte merge');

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
