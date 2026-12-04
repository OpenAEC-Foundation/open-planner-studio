import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { MergeBaseline } from '@/services/ifc/foreign/mergeWriter';
import { fakeScanWorker, fakeScanWorkerStats } from './fakeScanWorker';
import { loadStore } from './ifcAppRoute';
import { InProcessWorker } from './inProcessSaveWorker';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';

const reseed = installDeterminism();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const { readIfcBytesDetailed } = await import('@/services/ifc/foreign/ifcBytesRoute');
const { MERGE_BASELINE_CLOCK, prepareIfcWrite, prepareMergeBaseline } = await import('@/services/ifc/foreign/mergeWriter');
const { createIfcComparisonSaveWorker } = await import('./ifcSaveWorkerComparison');
const { handleIfcSaveComparisonRequest, MERGE_PREPARATION_VERSION } = await import('@/services/ifc/saveWorker/ifcSaveProtocol');
const { writeIFC, writeIfcMergeLines } = await import('@/services/ifc/ifcWriter');
const { generateBenchmarkProject } = await import('@/services/benchmark/generateProject');
const { mergeBaselineQuoteModes } = await import('@/services/ifc/foreign/mergeComparison');

const read = (file: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`../../${file}`, import.meta.url))));
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
let passed = 0, failed = 0;
async function check(name: string, action: () => Promise<void>) {
  try { await action(); passed++; console.log(`OK ${name}`); }
  catch (error) { failed++; console.error(`XX ${name}: ${error instanceof Error ? error.stack : String(error)}`); }
}

async function open(bytes: Uint8Array) {
  const stats = fakeScanWorkerStats();
  const start = performance.now();
  const { result, mergePreparation: verified } = await readIfcBytesDetailed(bytes, {}, {
    withMergeIndex: true, createWorker: () => fakeScanWorker('ok', stats, true), startTimeoutMs: 5_000,
    scanIfcForSave: Object.assign(
      async () => { throw new Error('De vergelijkingsopening vraagt haar eigen overdraagbare index.'); },
      { release: () => undefined },
    ),
  });
  assert.ok(verified);
  assert.equal(verified.sha256, hash(bytes));
  assert.equal(stats.classify, 1);
  assert.equal(stats.terminated, 1);
  const { store } = createAppStoreContext();
  store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
  store.getState().openAsDocument(result, { name: 'bron.ifc', ref: null });
  const { ifcSource: source, activeDocumentId: generation } = store.getState();
  assert.ok(source?.opened);
  assert.equal(source.bytes, bytes);
  return { store, request: { source, generation, verified }, openMs: performance.now() - start };
}

async function reference(doc: Awaited<ReturnType<typeof open>>) {
  const state = doc.store.getState();
  const task = state.tasks.find(item => item.childIds.length === 0);
  assert.ok(task);
  state.updateTask(task.id, { name: `${task.name} (bewerkt)` });
  const input = buildWriteIFCInput(doc.store.getState(), 'merge');
  let baseline: MergeBaseline | undefined;
  const start = performance.now();
  const candidate = await prepareIfcWrite(input, doc.request.source, undefined, undefined, {
    writtenAt: MERGE_BASELINE_CLOCK,
    observe: value => { baseline = value; },
  });
  const saveMs = performance.now() - start;
  assert.ok(baseline, 'De volledige opslag berekende O0.');
  assert.ok(candidate.bytes.byteLength > 0);
  assert.notEqual(candidate.sha256, doc.request.source.sha256);
  return { baseline, input, candidate, saveMs };
}

async function observeFullMergeO0(doc: Awaited<ReturnType<typeof open>>) {
  const input = buildWriteIFCInput(doc.store.getState(), 'merge');
  const stopAfterO0 = new Error('O0 van de volledige writer is vastgelegd');
  let baseline: MergeBaseline | undefined;
  await assert.rejects(prepareIfcWrite(input, doc.request.source, undefined, undefined, {
    writtenAt: MERGE_BASELINE_CLOCK,
    observe: value => { baseline = value; throw stopAfterO0; },
  }), error => error === stopAfterO0);
  assert.ok(baseline);
  return { input, baseline };
}

const fixture = read('tests/fixtures/ifc-foreign/eigen-plus-model.ifc');

await check('het O0-bewijs verschilt als precies één slot andere quote-semantiek krijgt', async () => {
  const row = { id: 8, type: 'IFCTASK', args: ["'a'", "'b'", "'c'"], text: "#8=IFCTASK('a','b','c');", drop: false };
  const onlyFirst = { ...row, literalQuoteArgs: new Set([0]) };
  const firstAndLast = { ...row, literalQuoteArgs: new Set([0, 2]) };
  const reversed = { ...row, literalQuoteArgs: new Set([2, 0]) };
  const digest = (line: typeof onlyFirst) => hash(new TextEncoder().encode(mergeBaselineQuoteModes([line])));
  assert.notEqual(digest(onlyFirst), digest(firstAndLast));
  assert.equal(digest(firstAndLast), digest(reversed));
});

await check('O0 houdt template-identiteiten, schrijversleutels, GlobalIds en metadata gelijk na een nieuwe bronlezing', async () => {
  reseed(804);
  const original = new TextDecoder().decode(read('tests/fixtures/ifc-foreign/council/r8sol-lege-structuurmeta-met-templates.ifc'));
  const withoutMeta = original.replace(/^#57[567]=[^\r\n]*\r?\n/gm, '');
  assert.notEqual(withoutMeta, original);
  const end = withoutMeta.lastIndexOf('ENDSEC;');
  const wall = "#990006=IFCWALL('2O2Fr$t4X7Zf8NOew3FLOX',$,'Wand',$,$,$,$,$,$);\n";
  const doc = await open(new TextEncoder().encode(withoutMeta.slice(0, end) + wall + withoutMeta.slice(end)));
  const state = doc.store.getState();
  assert.deepEqual(state.customFieldDefs.map(def => def.name), ['Cost estimate']);
  assert.deepEqual(state.activityCodeTypes.map(type => [type.name, type.values.length]), [['House', 7], ['Discipline', 3]]);
  const shadow = await prepareMergeBaseline(doc.request.source, doc.request.verified);
  const { baseline } = await reference(doc);
  assert.equal(shadow.lines, 1512);
  assert.equal(baseline.lines, 1512);
  assert.deepEqual(shadow, baseline);
  console.log(`   TEMPLATE-IDENTITEIT ${baseline.lines} regels, ${baseline.sha256}`);
  const reopened = await open(doc.request.source.bytes);
  const templateProjection = (opened: typeof doc) => {
    const input = buildWriteIFCInput(opened.store.getState(), 'merge');
    const written = writeIfcMergeLines(input, { firstId: 1, keep: new Map(), reserved: new Set(), baselineHeads: new Map() },
      new Date(MERGE_BASELINE_CLOCK));
    const keys = [...written.idMap.keys()].filter(key => /^(?:_cft_|_actt_|_acte_)/.test(key));
    const templates = written.lines.filter(line => /=IFC(?:SIMPLEPROPERTYTEMPLATE|PROPERTYENUMERATION)\(/.test(line));
    const structure = written.lines.find(line => line.startsWith(`#${written.idMap.get('_ps_structmeta')}=`));
    assert.equal(keys.length, 5);
    assert.equal(templates.length, 5);
    assert.ok(structure);
    return { keys, templates, structure };
  };
  const first = templateProjection(doc), second = templateProjection(reopened);
  assert.notDeepEqual(first.keys, second.keys, 'De productielezer geeft de templates verse identiteiten.');
  assert.notDeepEqual(first.templates, second.templates);
  assert.notEqual(first.structure, second.structure);
  const changedText = withoutMeta.slice(0, end) + wall + withoutMeta.slice(end);
  const changedTemplate = changedText.replace(/(=IFCSIMPLEPROPERTYTEMPLATE\([^\r\n]*?)'Cost estimate'/, "$1'Other estimate'");
  assert.notEqual(changedTemplate, changedText);
  const changed = await open(new TextEncoder().encode(changedTemplate));
  assert.equal(changed.store.getState().customFieldDefs[0].name, 'Other estimate');
  const changedProof = await prepareMergeBaseline(changed.request.source, changed.request.verified);
  assert.notEqual(changedProof.sha256, shadow.sha256, 'Een echte templatewijziging verandert het O0-bewijs.');
});

await check('een projectkalenderwissel en Undo kiezen de bijbehorende O0 uit dezelfde bronvoorbereiding', async () => {
  reseed(804);
  const doc = await open(fixture);
  const workers: InProcessWorker[] = [];
  const worker = createIfcComparisonSaveWorker({ createWorker: () => {
    const port = new InProcessWorker();
    workers.push(port);
    return port;
  } });
  try {
    assert.ok(worker.prepareMerge);
    const first = await reference(doc);
    const initialRequest = { ...doc.request, projectCalendarId: first.input.calendar.id };
    const original = worker.prepareMerge(initialRequest);
    const firstReceipt = await original;
    const state = doc.store.getState();
    const alternate = { ...state.calendar, id: 'cal-804-b', name: 'Andere projectkalender' };
    assert.ok(state.commitCalendarLibrary([...state.calendars, alternate], alternate.id));
    assert.equal(doc.store.getState().ifcSource, doc.request.source);
    const switched = await observeFullMergeO0(doc);
    assert.equal(switched.input.calendar.id, alternate.id);
    assert.notEqual(switched.baseline.sha256, first.baseline.sha256);
    const receipt = await worker.prepareMerge({ ...doc.request, projectCalendarId: alternate.id });
    assert.deepEqual({ sha256: receipt.sha256, lines: receipt.lines }, switched.baseline);
    doc.store.getState().undo();
    const undone = await observeFullMergeO0(doc);
    assert.deepEqual(undone.baseline, first.baseline);
    assert.equal(worker.prepareMerge(initialRequest), original);
    assert.equal((await original).sha256, firstReceipt.sha256);
    assert.equal(workers.length, 1, 'Eén werker bereidt de bron voor beide kalenders voor.');
    assert.deepEqual(workers[0].requests.map(request =>
      'prepare' in request ? 'bron + projectie' : 'projectPreparation' in request ? 'projectie' : 'onverwacht'),
    ['bron + projectie', 'projectie']);
    console.log('   KALENDERWISSEL 1 bronvoorbereiding, 2 kalenderprojecties');
  } finally { worker.dispose(); }
});

await check('dupliceren en terugschakelen behouden beide lopende bronvoorbereidingen', async () => {
  const doc = await open(fixture);
  const workers: InProcessWorker[] = [];
  const worker = createIfcComparisonSaveWorker({ createWorker: () => {
    const port = new InProcessWorker('manual');
    workers.push(port);
    return port;
  } });
  const ignore = (result: Promise<unknown>) => { void result.catch(() => {}); };
  try {
    assert.ok(worker.prepareMerge);
    const original = worker.prepareMerge(doc.request);
    ignore(original);
    const copyId = doc.store.getState().duplicateDocument();
    assert.equal(doc.store.getState().ifcSource, doc.request.source);
    const copyRequest = { ...doc.request, generation: copyId };
    const copy = worker.prepareMerge(copyRequest);
    ignore(copy);
    doc.store.getState().switchDocument(doc.request.generation);
    const returned = worker.prepareMerge(doc.request);
    ignore(returned);
    assert.equal(workers.length, 2);
    assert.equal(returned, original);
    assert.equal(worker.prepareMerge(copyRequest), copy);
    for (const port of workers) {
      port.start();
      await port.answer(0);
    }
    assert.equal((await returned).generation, doc.request.generation);
    assert.equal((await copy).generation, copyId);
  } finally { worker.dispose(); }
});

await check('de headless kern schakelt de vergelijking uit bij het bundelen', async () => {
  const { esbuildNodeDefines } = await import(new URL('../../scripts/lib/esbuild-node-defines.mjs', import.meta.url).href) as {
    esbuildNodeDefines(instance: string): Record<string, string>;
  };
  assert.equal(esbuildNodeDefines('core').__OPS_IFC_MERGE_COMPARISON__, 'false');
});

await check('openingsindex en O0 via de workers geven dezelfde regels, ids, slots en keuzes als de volledige opslag', async () => {
  reseed(804);
  const doc = await open(fixture);
  const workers: InProcessWorker[] = [];
  const worker = createIfcComparisonSaveWorker({ createWorker: () => {
    const port = new InProcessWorker('manual');
    workers.push(port);
    return port;
  } });
  try {
    assert.ok(worker.prepareMerge);
    const pending = worker.prepareMerge(doc.request);
    assert.equal(worker.prepareMerge(doc.request), pending);
    assert.equal(workers.length, 1);
    const { baseline, input, candidate } = await reference(doc);
    workers[0].start();
    await workers[0].answer(0);
    const receipt = await pending;
    assert.deepEqual(receipt, {
      ...baseline, generation: doc.request.generation, version: MERGE_PREPARATION_VERSION,
      sourceSha256: doc.request.source.sha256, schemaName: doc.request.source.schemaName,
      projectCalendarId: input.calendar.id,
    });
    assert.equal(workers[0].terminated, false);
    assert.equal(workers[0].requests.length, 1);
    const activeId = doc.store.getState().activeDocumentId;
    doc.store.getState().undo();
    doc.store.getState().redo();
    doc.store.getState().newDocument();
    doc.store.getState().switchDocument(activeId);
    assert.equal(doc.store.getState().ifcSource, doc.request.source);
    assert.equal(worker.prepareMerge(doc.request), pending);
    assert.equal(hash(doc.request.source.bytes), doc.request.verified.sha256);
    const later = await prepareIfcWrite(input, doc.request.source);
    assert.notEqual(later.sha256, candidate.sha256, 'De voorbereiding zet de schrijfklok van de echte opslag niet vast.');
    worker.forget(doc.request.generation);
    assert.ok(workers[0].terminated);
  } finally { worker.dispose(); }
});

await check('zonder aanvraag of vreemd deel wordt geen volledige index overgedragen', async () => {
  const ordinary = read('public/examples/03-kantoorgebouw-zuidas.ifc');
  assert.equal((await readIfcBytesDetailed(ordinary, {}, { withMergeIndex: true })).mergePreparation, undefined);
  assert.equal((await readIfcBytesDetailed(fixture)).mergePreparation, undefined);
});

await check('een nieuwe documentgeneratie rekent opnieuw en onjuiste bron of protocol leveren geen bewijs', async () => {
  const doc = await open(fixture);
  const original = doc.request.source;
  const bytes = original.bytes.slice();
  bytes[bytes.length - 1] ^= 1;
  await assert.rejects(prepareMergeBaseline({ ...original, bytes }, doc.request.verified), /horen niet bij elkaar/);
  const { response } = await handleIfcSaveComparisonRequest({ id: 1, prepare: { ...doc.request, version: 0 as 1 } });
  assert.ok('error' in response && response.error.message.includes('protocolversie'));
  let starts = 0;
  const worker = createIfcComparisonSaveWorker({ createWorker: () => { starts++; return new InProcessWorker(); } });
  try {
    assert.ok(worker.prepareMerge);
    const first = await worker.prepareMerge(doc.request);
    const replacement = await worker.prepareMerge({ ...doc.request, generation: 'vervangen-document' });
    assert.equal(starts, 2);
    assert.equal(first.sha256, replacement.sha256);
    assert.equal(replacement.generation, 'vervangen-document');
  } finally { worker.dispose(); }
});

await check('1.000 taken: voorbereiding en volledige opslag leveren dezelfde O0', async () => {
  reseed(805);
  const { store } = createAppStoreContext();
  store.getState().openAsDocument(generateBenchmarkProject(1_000), { name: 'groot.ifc', ref: null });
  const plan = writeIFC(buildWriteIFCInput(store.getState(), 'merge'));
  const end = plan.lastIndexOf('ENDSEC;');
  const wall = "#990006=IFCWALL('2O2Fr$t4X7Zf8NOew3FLOX',$,'Wand',$,$,$,$,$,$);\n";
  const doc = await open(new TextEncoder().encode(plan.slice(0, end) + wall + plan.slice(end)));
  const worker = createIfcComparisonSaveWorker({ createWorker: () => new InProcessWorker() });
  try {
    assert.ok(worker.prepareMerge);
    const start = performance.now();
    const prepared = await worker.prepareMerge(doc.request);
    const prepareMs = performance.now() - start;
    const { baseline, saveMs, input } = await reference(doc);
    assert.equal(input.tasks.length, 1_000);
    assert.deepEqual({ sha256: prepared.sha256, lines: prepared.lines }, baseline);
    console.log(`   BRONVOORBEREIDING ${JSON.stringify({ tasks: input.tasks.length, bytes: doc.request.source.bytes.length,
      openMs: doc.openMs, prepareMs, comparisonSaveMs: saveMs, o0Rows: baseline.lines })}`);
  } finally { worker.dispose(); }
});

console.log(`Bronvoorbereiding: ${passed} groen, ${failed} rood`);
checkVoltooid();
process.exitCode = failed === 0 ? 0 : 1;
