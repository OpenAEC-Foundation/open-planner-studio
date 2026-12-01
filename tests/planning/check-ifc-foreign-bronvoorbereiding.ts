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
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { handleIfcSaveComparisonRequest, MERGE_PREPARATION_VERSION } = await import('@/services/ifc/saveWorker/ifcSaveProtocol');
const { writeIFC } = await import('@/services/ifc/ifcWriter');
const { generateBenchmarkProject } = await import('@/services/benchmark/generateProject');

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

const fixture = read('tests/fixtures/ifc-foreign/eigen-plus-model.ifc');

await check('openingsindex en O0 via de workers geven dezelfde regels, ids, slots en keuzes als de volledige opslag', async () => {
  reseed(804);
  const doc = await open(fixture);
  const workers: InProcessWorker[] = [];
  const worker = createIfcSaveWorker({ createWorker: () => {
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
    });
    assert.ok(workers[0].terminated);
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
  const worker = createIfcSaveWorker({ createWorker: () => { starts++; return new InProcessWorker(); } });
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
  const worker = createIfcSaveWorker({ createWorker: () => new InProcessWorker() });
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
