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
const { ifcGuid128, writeIFCWithChoices } = await import('@/services/ifc/ifcWriter');
const { CPMSolver } = await import('@/engine/scheduler/CPMSolver');
const { solveOptionsFor } = await import('@/engine/scheduler/solveInput');
const { expandSummaryRelations } = await import('@/engine/scheduler/expandSummaryRelations');
const { applyCpmResult } = await import('@/engine/scheduler/applyCpmResult');
const { nativeRenameIndex } = await import('@/services/ifc/foreign/mergeNativeRename');
const { MergeNeedsPhase2Error, prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
const { taskSaveIntent } = await import('@/services/ifc/foreign/mergeEditIntent');
const { matchesWrittenProjectText, writeVerifiedProjectSettings } = await import('@/services/ifc/foreign/mergeProjectSettingsVerification');
const { readIfcBytes } = await import('@/services/ifc/foreign/ifcBytesRoute');
const { scanForeignStep } = await import('@/services/ifc/foreign/oldOwnHeader');
const { stepIndexData, StepIndex } = await import('@/services/ifc/foreign/stepScanner');
const { replaceRefsOutsideText } = await import('@/services/ifc/foreign/lossCheck');
const { ownedProjections, placeVerifiedOwnedRows, projectOwnedInput } = await import('@/services/ifc/foreign/mergeTaskStructureVerification');
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { registerRecoveryFlush } = await import('@/services/recovery/recoveryFlush');
const { RecoveryDeltaTracker } = await import('@/services/recovery/recoveryDelta');
const { runRecoveryTick, serializeRecoverySnapshot } = await import('@/services/recovery/recoverySnapshot');
const { loadRecovery } = await import('@/services/recovery/recoveryStore');
const { recoverySourceDocument } = await import('@/state/recoverySourceDocument');
const { readRecoveryDocument } = await import('@/state/readRecoveryDocument');

const date = new Date();
const encode = new TextEncoder(), decode = new TextDecoder();
function benchmark() {
  const data = generateBenchmarkProject(100, { seed: 0x5eed });
  const solved = new CPMSolver(data.tasks.filter(task => task.childIds.length === 0),
    expandSummaryRelations(data.tasks, data.sequences).sequences, data.calendar, [data.calendar], solveOptionsFor(data.project)).solve();
  applyCpmResult(data.tasks, solved, { projectCalendar: data.calendar, calendars: [data.calendar] });
  const native = writeIFCWithChoices(data, new Date(date.getTime() - 3_600_000)).content;
  const stepTask = /^#(\d+)=IFCTASK\(/m.exec(native)![1], stepResource = /^#(\d+)=IFC[A-Z]+RESOURCE\(/m.exec(native)![1];
  const foreign = `#190000=IFCRELASSIGNSTORESOURCE('0000000000000000190000',$,'Vreemde koppeling',$,(#${stepTask}),$,#${stepResource});\n`;
  return { foreign, bytes: encode.encode(native.replace(/ENDSEC;\nEND-ISO/, foreign + 'ENDSEC;\nEND-ISO')) };
}
const { foreign, bytes } = benchmark();
for (const [show, dateToken, expectedDate, beforeProjectStart, shared] of [
  [true, "IFCDATE('2026-06-08')", '2026-06-08', true, true],
  [true, "IFCDATETIME('2026-06-08T00:00:00')", undefined, false, true],
  [false],
  [true, "IFCDATETIME('2026-06-08T00:00:00')"],
  [undefined, "IFCTEXT('0099-06-08')", '0099-06-08'],
  [true, "IFCDATE('2026-06-08')", '2026-06-08', true],
  [true, "IFCDATE('2026-06-\\X\\308')", '2026-06-08'],
] as const) {
  reseed(804);
  const original = shared ? readFileSync('tests/fixtures/ifc-foreign/eigen-plus-model.ifc', 'utf8') : decode.decode(bytes);
  const properties = new Map<string, string>();
  if (show !== undefined) properties.set('#99901', `'ShowContractWeeks',$,IFCBOOLEAN(.${show ? 'T' : 'F'}.)`);
  if (dateToken) properties.set('#99902', `'ContractStartDate',$,${dateToken}`);
  const records = [...properties].map(([id, value]) => `${id}=IFCPROPERTYSINGLEVALUE(${value},$);`);
  if (shared) records.push("#99903=IFCRELDEFINESBYPROPERTIES('0000000000000000099903',$,$,$,(#354),#183);");
  const start = shared ? '#175' : /^(#\d+)=IFCPROPERTYSINGLEVALUE\('ProjectStartDate',/m.exec(original)![1];
  const members = /^#\d+=IFCPROPERTYSET\(.*'OPS_ProjectSettings',\$,\(([^)]+)\)\);$/m;
  const added = [...properties.keys()].join(',');
  const input = original.replace(members, (line, ids: string) => line.replace(ids, beforeProjectStart
    ? ids.replace(start, `${added},${start}`) : `${ids},${added}`))
    .replace(/ENDSEC;\nEND-ISO/, records.join('\n') + '\nENDSEC;\nEND-ISO');
  const { store } = createAppStoreContext();
  store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
  await store.getState().openOpenedFile({ name: 'project.ifc', content: '', bytes: encode.encode(input), ref: null });
  await settledAfterOpen(store);
  const state = store.getState();
  assert.equal(state.project.showContractWeeks, show);
  assert.equal(state.project.contractStartDate, expectedDate);
  state.applyProjectInfo({ name: 'Uitvoering' }, undefined);
  const save = () => prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), state.ifcSource!);
  const result = await save();
  const output = decode.decode(result.bytes);
  const reopened = await readIfcBytes(result.bytes);
  assert.equal(reopened.project.name, 'Uitvoering');
  assert.equal(reopened.project.showContractWeeks, show);
  assert.equal(reopened.project.contractStartDate, expectedDate);
  const sourceIds = members.exec(input)![1].split(',');
  const writtenIds = members.exec(output)![1].split(',');
  assert.deepEqual(shared ? writtenIds.filter(id => sourceIds.includes(id)) : writtenIds, sourceIds);
  if (!dateToken?.includes('\\')) for (const record of records) assert.ok(output.includes(record), record);
  if (dateToken && !expectedDate) {
    store.getState().applyProjectInfo({ contractStartDate: '2026-06-09' }, undefined);
    await assert.rejects(save(), error => error instanceof MergeNeedsPhase2Error
      && error.cases.some(c => c.kind === 'vreemd-lid' && c.sourceId === 99902));
    assert.equal(decode.decode(state.ifcSource!.bytes), input);
  }
}
const edits = [
  { name: "Nieuwe naam 'é'", description: 'Een andere omschrijving' },
  { author: 'Toetsplanner', company: 'Toetsbedrijf' },
  { defaultTaskDurationUnit: 'hours' },
  { showContractWeeks: true, contractStartDate: '2026-06-08' },
  'baseline',
  'structuurcatalogus',
  'taakdetails',
] as const;

for (const edit of edits) {
  reseed(804);
  const { store } = createAppStoreContext();
  store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
  await store.getState().openOpenedFile({ name: 'project.ifc', content: '', bytes, ref: null });
  await settledAfterOpen(store);
  const start = store.getState(), source = start.ifcSource!;
  const cached = nativeRenameIndex(source);
  assert.ok(cached, 'bronindex');
  const task = start.tasks.find(value => !value.childIds.length)!;
  if (edit === 'baseline') start.saveBaseline('Contractplan');
  else if (edit === 'structuurcatalogus') {
    const code = start.addActivityCodeType('Fase');
    start.setTaskActivityCode(task.id, code, start.addActivityCodeValue(code, { code: 'A' }));
    const field = start.addCustomField('Uitvoerder', 'text');
    start.setTaskCustomField(task.id, field, 'Bouwploeg');
    start.ensureProjectTaskType({ id: 'toetstaaktype', name: 'Werkvoorbereiding', color: '#334455' });
    start.updateTask(task.id, { taskType: 'USERDEFINED', customTaskTypeId: 'toetstaaktype' });
  } else if (edit === 'taakdetails') {
    start.updateTask(task.id, { description: 'Nieuwe taakomschrijving', color: '#334455', notes: [{ id: 'toets', text: 'Notitie', done: false }] });
  } else start.setProject(edit);
  const input = buildWriteIFCInput(store.getState(), 'merge'), intent = taskSaveIntent(source.opened!, input);
  assert.ok(intent?.kind === 'project-settings', `${JSON.stringify(edit)}: bewerkingsintentie`);
  const guarded = await prepareIfcWrite(input, source);
  const proved = { ...source, renameProof: { version: 1, sha256: source.sha256, checked: 'full' } } as const;
  const fast = await writeVerifiedProjectSettings(proved, cached, intent.edit, date);
  assert.ok(fast, 'gecontroleerde plaatsing');
  if (typeof edit !== 'string' && ('name' in edit || 'author' in edit)) {
    assert.equal(fast.prepared.source.chunkIds, source.chunkIds, 'De projecttekst behoudt de oorspronkelijke STEP-index');
  }
  const actual = fast.prepared.bytes, expected = guarded.bytes;
  const actualIndex = scanForeignStep(actual), expectedIndex = scanForeignStep(expected);
  assert.equal(actualIndex.count, expectedIndex.count);
  const remap = new Map<number, string>();
  for (let part = 0; part < actualIndex.count; part++) {
    if (!actualIndex.isEntity(part) || actualIndex.id(part) === expectedIndex.id(part)) continue;
    assert.equal(fast.prepared.source.classes[part], 1);
    remap.set(Number(actualIndex.id(part)), '#' + expectedIndex.id(part));
  }
  const normalized = replaceRefsOutsideText(decode.decode(actual), id => remap.get(id));
  const oracle = decode.decode(expected);
  const difference = [...normalized].findIndex((character, position) => character !== oracle[position]);
  assert.ok(normalized === oracle, `afwijking op ${difference} ${JSON.stringify([
    normalized.slice(difference - 25, difference + 110), oracle.slice(difference - 25, difference + 110),
  ])}`);
  assert.ok(decode.decode(actual).includes(foreign.trim()));
  assert.deepEqual(fast.prepared.source.stepIds, guarded.source.stepIds);
  const reopened = await readIfcBytes(actual), guardedReopened = await readIfcBytes(expected);
  assert.deepEqual(reopened.project, guardedReopened.project);
  if (edit === 'baseline') {
    assert.deepEqual(reopened.baselines, guardedReopened.baselines);
    assert.equal(reopened.baselines?.[0].name, 'Contractplan');
    const index = new StepIndex({ ...cached.data, bytes: source.bytes });
    const projection = projectOwnedInput(proved, cached, cached.taskStructure!, index, input, { properties: new Map(), taskIds: new Set() }, date)!;
    const place = (rows: typeof projection.rows) =>
      placeVerifiedOwnedRows(proved, cached, index, input, { ...projection, rows }, 'project-settings', false, date);
    assert.ok(await place(projection.rows), 'De ongewijzigde projectie met een baseline is bewijs');
    const head = projection.rows.find(row => typeof row !== 'number' && /^#\d+=IFCWORKSCHEDULE\(.*\.BASELINE\.\);$/.test(row.line));
    const plan = projection.rows.find(row => typeof row !== 'number' && row.line.includes('=IFCRELAGGREGATES('));
    assert.ok(head && typeof head !== 'number' && plan && typeof plan !== 'number');
    const guid = /^#\d+=IFCWORKSCHEDULE\('([^']+)'/.exec(head.line)![1];
    const mutants = [
      ['GlobalId', head, head.line.replace(guid, ifcGuid128('ander baselinehoofd'))],
      ['naam', head, head.line.replace("'Contractplan'", "'Ander plan'")],
      ['lidmaatschap', plan, plan.line.replace(`,#${head.id})`, ')')],
    ] as const;
    for (const [what, row, line] of mutants) {
      assert.notEqual(line, row.line, what);
      assert.equal(await place(projection.rows.map(value => value === row ? { ...row, line } : value)), undefined,
        `Een baselineschema met een ander ${what} is geen bewijs`);
    }
  } else if (edit === 'structuurcatalogus') {
    assert.deepEqual(reopened.activityCodeTypes, guardedReopened.activityCodeTypes);
    assert.deepEqual(reopened.customFieldDefs, guardedReopened.customFieldDefs);
    assert.deepEqual(reopened.customTaskTypes, guardedReopened.customTaskTypes);
    assert.deepEqual(reopened.tasks, guardedReopened.tasks);
    assert.equal(reopened.activityCodeTypes?.[0].values[0].code, 'A');
    assert.equal(reopened.customTaskTypes?.[0].name, 'Werkvoorbereiding');
    assert.equal(reopened.tasks.find(value => value.id === task.id)?.customFields?.[reopened.customFieldDefs![0].id], 'Bouwploeg');
  } else if (edit === 'taakdetails') {
    assert.deepEqual(reopened.tasks, guardedReopened.tasks);
    const details = reopened.tasks.find(value => value.id === task.id);
    assert.equal(details?.description, 'Nieuwe taakomschrijving');
    assert.equal(details?.notes?.[0]?.text, 'Notitie');
  } else {
    for (const [field, value] of Object.entries(edit)) assert.equal(reopened.project[field as keyof typeof reopened.project], value);
  }
  const scanned = stepIndexData(actualIndex);
  for (const key of ['kind', 'start', 'end', 'entStart', 'idNum', 'outOff', 'outTarget', 'outArg', 'inOff', 'inSource', 'inArg'] as const) {
    assert.deepEqual(fast.index.data[key], scanned[key]);
  }
  if (typeof edit !== 'string' && 'name' in edit) {
    const index = new StepIndex({ ...cached.data, bytes: source.bytes });
    const plan = cached.selection.workPlan;
    const from = actualIndex.entityStart(plan), to = actualIndex.end(plan);
    const { ifcStr } = await import('@/services/ifc/ifcPsets');
    const oldName = ifcStr(source.opened!.project.name);
    const writtenRow = decode.decode(actual.subarray(from, to));
    const omitted = writtenRow.replace(ifcStr(edit.name), () => oldName);
    assert.notEqual(omitted, writtenRow);
    const mutant = scanForeignStep(encode.encode(decode.decode(actual.subarray(0, from)) + omitted + decode.decode(actual.subarray(to))));
    const verify = (placed: typeof actualIndex) => matchesWrittenProjectText(index, cached, source.opened!, input, date,
      part => placed.argTokens(placed.chunkOf(index.id(part))));
    assert.ok(verify(actualIndex));
    assert.equal(verify(mutant), false, 'Een weggelaten werkplannaam mag niet worden bewezen door de juiste projectnaam');
    const projection = projectOwnedInput(proved, cached, cached.taskStructure!, index, input,
      { properties: new Map(), taskIds: new Set() }, date)!;
    const row = projection.rows.find(value => typeof value !== 'number' && value.line.includes('=IFCPROJECT('));
    assert.ok(row && typeof row !== 'number');
    const rows = projection.rows.map(value => value === row ? { ...row, line: row.line.replace(/,#\d+\);$/, ',#190000);') } : value);
    assert.equal(await placeVerifiedOwnedRows(proved, cached, index, input, { ...projection, rows }, 'project-settings', false, date), undefined);
  }
  if (typeof edit !== 'string' && ('name' in edit || 'author' in edit)) {
    const index = new StepIndex({ ...cached.data, bytes: source.bytes });
    const part = 'name' in edit ? cached.selection.workPlan : index.chunkOf(cached.taskStructure!.emitted.get('_person') as number);
    const from = actualIndex.entityStart(part), to = actualIndex.end(part);
    const writtenRow = decode.decode(actual.subarray(from, to));
    const widened = writtenRow.replace(/\)(;?\s*)$/, ',$)$1');
    assert.notEqual(widened, writtenRow);
    const mutant = scanForeignStep(encode.encode(decode.decode(actual.subarray(0, from)) + widened + decode.decode(actual.subarray(to))));
    const verify = (placed: typeof actualIndex) => matchesWrittenProjectText(index, cached, source.opened!, input, date,
      at => placed.argTokens(placed.chunkOf(index.id(at))));
    assert.ok(verify(actualIndex), 'De juiste projectregels zijn bewijs');
    assert.ok(verify(mutant) === false, 'Een extra argument in een herschreven projectregel is geen bewijs');
  }
  console.log(`OK projectinstellingen ${typeof edit === 'string' ? edit : Object.keys(edit).join(', ')}: bewaakte writer, herlezen en STEP-topologie`);
}

const directory = mkdtempSync(join(tmpdir(), 'ops-ifc-projectinstellingen-'));
const filepath = join(directory, 'project.ifc');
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
  await store.getState().openOpenedFile({ name: 'project.ifc', content: '', bytes, ref: { kind: 'path', path: filepath } });
  await settledAfterOpen(store);
  const start = store.getState(), document = start.activeDocumentId;
  assert.ok(await activation.proof());
  start.setProject({ name: 'Herstelbare projectnaam' });
  let recovered = false, failure: unknown;
  internals.invoke = async (...args) => {
    if (args[0] !== 'place_file_exclusive' || recovered) return invoke(...args);
    try {
      const saved = await loadRecovery();
      const doc = saved.docs.find(d => d.id === document)!;
      assert.match(doc.ifcSource?.pendingSha256 ?? '', /^[a-f0-9]{64}$/);
      writeFileSync(filepath, bytes.subarray(0, 511));
      try {
        const restored = await readRecoveryDocument(doc, saved.archives, true);
        assert.equal(restored.project.name, 'Herstelbare projectnaam');
        assert.equal(restored.filePath, null);
      } finally { writeFileSync(filepath, bytes); }
      recovered = true;
      return await invoke(...args);
    } catch (error) { failure = error; throw error; }
  };
  await store.getState().saveFile();
  if (failure) throw failure;
  assert.ok(recovered && port.requests.some(request => 'projectSettings' in request));
  assert.equal(store.getState().ifcSource?.renameProof?.checked, 'project-settings');
  assert.equal(store.getState().isDirty, false);
  assert.equal(serialized, 0);
  assert.equal((await readIfcBytes(new Uint8Array(readFileSync(filepath)))).project.name, 'Herstelbare projectnaam');
  store.getState().saveBaseline('Vervolgmeting');
  await store.getState().saveFile();
  assert.equal(store.getState().ifcSource?.renameProof?.checked, 'project-settings');
  assert.equal(store.getState().isDirty, false);
  assert.equal(serialized, 0);
  assert.equal((await readIfcBytes(new Uint8Array(readFileSync(filepath)))).baselines?.[0].name, 'Vervolgmeting');
  const anchor = store.getState().tasks.find(t => !t.childIds.length)!;
  store.getState().addTask({ name: 'Bewaakte tussenstap', position: { anchorId: anchor.id, where: 'below' } });
  store.getState().setProject({ name: 'Bewaakte tussenstap' });
  await store.getState().saveFile();
  assert.equal(store.getState().ifcSource?.renameProof?.checked, 'full');
  store.getState().setProject({ name: 'Na de bewaakte opslag' });
  const asked = requestKinds().length;
  await store.getState().saveFile();
  assert.deepEqual(requestKinds().slice(asked), ['job'],
    'Een bewijs zonder structuurindeling stuurt alleen de bewaakte samenvoeging, zonder projectSettings-verzoek.');
  assert.equal(store.getState().ifcSource?.renameProof?.checked, 'full');
  assert.equal((await readIfcBytes(new Uint8Array(readFileSync(filepath)))).project.name, 'Na de bewaakte opslag');
  console.log('OK projectinstellingen: bewezen opslag, herstel met een afgeknot doel en herhaalde opslag van een baseline, daarna direct bewaakt zonder structuurindeling');
} finally {
  internals.invoke = invoke;
  unregister();
  activation.stop();
  worker.dispose();
  ipc.dispose();
  rmSync(directory, { force: true, recursive: true });
}

const progressDirectory = mkdtempSync(join(tmpdir(), 'ops-ifc-projectinstellingen-voortgang-'));
const progressPath = join(progressDirectory, 'project.ifc');
const progressIpc = installNodeFileIpc({ appDataDir: progressDirectory });
const progressPorts: InProcessWorker[] = [];
const progressWorker = createIfcSaveWorker({ reuseMergeSource: true, createWorker: () => {
  const instance = new InProcessWorker();
  progressPorts.push(instance);
  return instance;
} });
const progressKinds = () => progressPorts.flatMap(p => p.requests.map(request => Object.keys(request).find(key => key !== 'id')));
const progressStore = createAppStoreContext({ ifcSaveCompute: progressWorker.compute, scanIfcForSave: progressWorker.scanIfcForSave }).store;
const progressActivation = await followActivation(progressStore, progressWorker);
const progressTracker = new RecoveryDeltaTracker();
const unregisterProgress = registerRecoveryFlush(async () => {
  const state = progressStore.getState();
  await runRecoveryTick(progressTracker, state.activeDocumentId, state.getOpenDocumentPayloads().map(({ id, payload }) =>
    recoverySourceDocument(id, payload, true)), async value => serializeRecoverySnapshot(value));
});
try {
  writeFileSync(progressPath, bytes);
  progressStore.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
  await progressStore.getState().openOpenedFile({ name: 'project.ifc', content: '', bytes, ref: { kind: 'path', path: progressPath } });
  await settledAfterOpen(progressStore);
  assert.ok(await progressActivation.proof());
  const state = progressStore.getState();
  const [task, started] = state.tasks.filter(value => !value.childIds.length);
  const field = state.addCustomField('Uitvoerder', 'text');
  for (const value of ['Bouwploeg', null, 'Bouwploeg']) {
    const asked = progressKinds().length;
    progressStore.getState().setTaskCustomField(task.id, field, value);
    await progressStore.getState().saveFile();
    assert.deepEqual(progressKinds().slice(asked), ['projectSettings'], `Eigen veld ${value}: alleen de bewezen opslag`);
    assert.equal(progressStore.getState().ifcSource?.renameProof?.checked, 'project-settings', `Eigen veld ${value}: bewezen opslag`);
    const reopened = await readIfcBytes(new Uint8Array(readFileSync(progressPath)));
    assert.equal(reopened.tasks.find(value => value.id === task.id)?.customFields?.[reopened.customFieldDefs![0].id], value ?? undefined);
  }
  assert.ok(progressStore.getState().setActualStart(started.id, started.time.scheduleStart));
  await progressStore.getState().saveFile();
  assert.ok(progressStore.getState().tasks.find(value => value.id === started.id)?.time.actualStart);
  assert.notEqual(progressStore.getState().ifcSource?.renameProof?.checked, 'full', 'De werkelijke start blijft in de bewezen keten');
  const previous = progressStore.getState().project.statusDate;
  const statusDate = new Date(Date.parse((previous ?? started.time.scheduleStart.slice(0, 10)) + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10);
  const asked = progressKinds().length, projections = ownedProjections.runs;
  progressStore.getState().setProject({ statusDate });
  await progressStore.getState().saveFile();
  assert.deepEqual(progressKinds().slice(asked), ['job'], 'Een statusdatum die taaktijden verschuift gaat direct naar de bewaakte samenvoeging');
  assert.equal(ownedProjections.runs - projections, 0, 'Een statusdatum die taaktijden verschuift projecteert niets');
  assert.equal(progressStore.getState().isDirty, false);
  assert.equal((await readIfcBytes(new Uint8Array(readFileSync(progressPath)))).project.statusDate, statusDate);
  console.log('OK projectinstellingen: eigen veld wissen en opnieuw invullen blijft bewezen; statusdatum met voortgang direct bewaakt zonder projectie');
} finally {
  unregisterProgress();
  progressActivation.stop();
  progressWorker.dispose();
  progressIpc.dispose();
  rmSync(progressDirectory, { force: true, recursive: true });
}

checkVoltooid();
