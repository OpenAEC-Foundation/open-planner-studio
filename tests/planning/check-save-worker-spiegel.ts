import assert from 'node:assert/strict';
import { serialize } from 'node:v8';
import type { InputDelta, MirroredInput } from '@/services/ifc/saveWorker/writerInputMirror';
import type { IfcOutput, IfcSaveJob } from '@/state/prepareIfcOutput';
import type { IFCWriteInput } from '@/state/ifcSaveInput';
import type { AppState } from '@/state/appStoreFactory';
import type { IfcSaveWorker } from '@/services/ifc/saveWorker/ifcSaveWorker';
import { installDeterminism } from './ifcPariteitKern';
import { loadStore } from './ifcAppRoute';
import { InProcessWorker } from './inProcessSaveWorker';
import { checkVoltooid } from './checkKit';

const reseed = installDeterminism();
await loadStore();
const { computeIfcOutputHere } = await import('@/state/prepareIfcOutput');
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { encodeInputDelta, applyInputDelta, growInput, MirrorMismatchError } = await import('@/services/ifc/saveWorker/writerInputMirror');
const { createAppStoreContext } = await import('@/state/appStoreFactory');
const { buildWriteIFCInput } = await import('@/state/ifcSaveInput');
const { unrecordedExportFields } = await import('@/state/recordedDatesSelectors');
const { generateBenchmarkProject } = await import('@/services/benchmark/generateProject');
const { giveSaveWorkerDocumentBases } = await import('@/state/saveWorkerBase');

let passed = 0, failed = 0;
async function check(name: string, action: () => void | Promise<void>) {
  try { await action(); passed++; console.log(`OK ${name}`); }
  catch (error) { failed++; console.error(`XX ${name}: ${String(error instanceof Error ? error.stack : error).slice(0, 1500)}`); }
}
const turn = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const bytesOf = (value: unknown) => serialize(value).byteLength;
const isWhole = (change: unknown) => typeof change === 'object' && change !== null && 'whole' in change;

type WireRequest = { readonly job?: { readonly kind: string; readonly delta?: InputDelta } };
const deltaOf = (request: unknown): InputDelta => {
  const delta = (request as WireRequest).job?.delta;
  assert.ok(delta, 'een opslagverzoek met een delta');
  return delta;
};

function roundTrip(targets: readonly object[]) {
  let client: MirroredInput | null = null;
  let worker: MirroredInput | null = null;
  const deltas: InputDelta[] = [];
  for (const [at, target] of targets.entries()) {
    const delta = encodeInputDelta(client, target, at + 1);
    deltas.push(delta);
    worker = applyInputDelta(worker, structuredClone(delta));
    client = { version: at + 1, input: target };
    assert.deepEqual(worker.input, structuredClone(target), `doel ${at + 1}: gelijk aan een volledige kopie`);
    assert.deepEqual(Object.keys(worker.input as object), Object.keys(target), `doel ${at + 1}: veldvolgorde`);
  }
  return { worker: worker!, deltas };
}

await check('lijsten en records: de worker bouwt precies een volledige kopie na, ook genest, met volgorde en verwijderingen', () => {
  const a = { id: 'a', rows: [1, 2] }, b = { id: 'b' }, c = { id: 'c' }, d = { id: 'd' };
  const nested = { name: 'x', deep: { list: [a, b], tag: 1 } };
  const { worker } = roundTrip([
    { list: [a, b, c], rec: { x: a, 2: b, y: 1 }, n: 1, u: undefined, m: new Map([['k', [1]]]), bytes: new Uint8Array([1, 2]), nested },
    { list: [c, a, b], rec: { y: 1, x: a, 2: b }, n: 1, u: undefined, m: new Map([['k', [1]]]), bytes: new Uint8Array([1, 2]), nested },
    { rec: { x: a, 1: d, z: c }, list: [a, c], n: 2, nested: { ...nested, deep: { ...nested.deep, tag: 2 } } },
    { list: [a, d, c, d, 'tekst', 0, -0, Number.NaN], rec: { z: c, x: { ...a, id: 'a2' } }, extra: [1, 2, 3], n: 2, nested: { name: 'y' } },
    { list: [d, 'tekst', 0, 0, Number.NaN, { ...a }], rec: { x: [a] }, extra: [3, 2, 1], n: 2, nested: [nested] },
    { list: [], rec: {}, n: null },
  ]);
  assert.deepEqual(worker.input, { list: [], rec: {}, n: null });
  assert.equal(Object.isFrozen(worker.input), true, 'de spiegel in de worker is bevroren');
  const base = applyInputDelta(null, encodeInputDelta(null, { list: [a] }, 1));
  assert.throws(() => applyInputDelta(base, { base: 7, version: 8, change: null }), MirrorMismatchError);
  assert.throws(() => applyInputDelta(null, { base: 1, version: 2, change: null }), MirrorMismatchError);
  assert.throws(() => applyInputDelta(null, { base: null, version: 2, change: null }), MirrorMismatchError);
  const outOfRange = { entries: { set: [['list', { list: { runs: Int32Array.of(3, 1), changed: [] } }]], removed: [] } } as const;
  assert.throws(() => applyInputDelta(base, { base: 1, version: 2, change: outOfRange }), MirrorMismatchError);
  const missing = { entries: { set: [], removed: [], order: ['list', 'weg'] } } as const;
  assert.throws(() => applyInputDelta(base, { base: 1, version: 2, change: missing }), MirrorMismatchError);
});

await check('eigen sleutels als __proto__ blijven eigen sleutels, net als bij een volledige kopie', () => {
  const starts = (entries: [string, string][]) => {
    const record: Record<string, string> = Object.create(null) as Record<string, string>;
    for (const [key, value] of entries) Object.defineProperty(record, key, { value, enumerable: true, writable: true, configurable: true });
    return record;
  };
  const one = starts([['__proto__', '2027-03-01']]);
  const two = starts([['__proto__', '2027-03-02'], ['constructor', '2027-04-01']]);
  const three = starts([['constructor', '2027-04-01']]);
  const { worker, deltas } = roundTrip([
    { baselineStarts: one, list: [one] },
    { baselineStarts: two, list: [two] },
    { baselineStarts: three, list: [three] },
    { baselineStarts: one, list: [one, three] },
  ]);
  const rebuilt = (worker.input as { baselineStarts: Record<string, string> }).baselineStarts;
  assert.equal(Object.prototype.hasOwnProperty.call(rebuilt, '__proto__'), true, 'de sleutel is eigen');
  assert.equal(rebuilt['__proto__'], '2027-03-01');
  assert.equal(Object.getPrototypeOf(rebuilt), Object.prototype, 'het prototype is dat van een kopie');
  assert.equal(deltas.slice(1).every(delta => delta.base !== null), true, 'de stappen gingen als verschil');
});

await check('een kleine wijziging kopieert geen groot genest deel: basislijnrijen en XER-archiefstukken blijven staan', () => {
  const rows = Array.from({ length: 10_000 }, (_, i) => ({ taskId: `t${i}`, start: '2027-01-04', finish: '2027-01-08', isMilestone: false }));
  const chunks = Array.from({ length: 8 }, (_, i) => new Uint8Array(256 * 1024).fill(i));
  const tasks = Array.from({ length: 10_000 }, (_, i) => ({ id: `t${i}`, name: `Taak ${i}`, childIds: [] as string[] }));
  const baseline = { id: 'b1', name: 'Basis', tasks: rows };
  const archive = { format: 'xer', chunks, meta: { version: 1 } };
  const before = { tasks, baselines: [baseline], xerSourceArchive: archive };
  const full = bytesOf(encodeInputDelta(null, before, 1));
  assert.ok(full > 2_000_000, `de volledige invoer is groot (${full} bytes)`);
  const renamedBaseline = { tasks, baselines: [{ ...baseline, name: 'Hernoemd' }], xerSourceArchive: archive };
  const renamedTask = { ...renamedBaseline, tasks: tasks.map((task, i) => i === 5_000 ? { ...task, name: 'Hernoemd' } : task) };
  const archiveMeta = { ...renamedTask, xerSourceArchive: { ...archive, meta: { version: 2 } } };
  const oneChunk = { ...archiveMeta, xerSourceArchive: { ...archiveMeta.xerSourceArchive, chunks: [...chunks.slice(0, 7), new Uint8Array(4)] } };
  const insertedTask = { ...oneChunk, tasks: [{ id: 'nieuw', name: 'Nieuw', childIds: [] }, ...oneChunk.tasks] };
  const { deltas } = roundTrip([before, renamedBaseline, renamedTask, archiveMeta, oneChunk, insertedTask]);
  const sizes = deltas.slice(1).map(bytesOf);
  for (const [at, size] of sizes.entries()) assert.ok(size < 1_000, `stap ${at + 2}: ${size} bytes`);
});

await check('een basis in brokken: elk brok blijft binnen het budget en de worker bouwt precies de volledige invoer na', () => {
  const a = { id: 'a', rows: [1, 2, { deep: [3, 4] }] };
  const full = { tasks: [a, { id: 'b' }, { ...a, id: 'c' }, 'tekst', [[1, 2], [3]], {}], rec: { x: a, y: { z: [1, 2, 3, 4] } }, n: 7, bytes: new Uint8Array([1]) };
  for (const budget of [2, 3, 5, 8, 1_000]) {
    let shown: unknown;
    const targets: object[] = [];
    while (shown !== full) {
      const { value, spent } = growInput(shown, full, budget);
      assert.ok(spent <= budget + 1, `budget ${budget}: ${spent} knopen`);
      assert.notEqual(value, shown, `budget ${budget}: elk brok groeit`);
      targets.push(value as object);
      shown = value;
      assert.ok(targets.length < 200, `budget ${budget}: het brokken eindigt`);
    }
    assert.equal(targets.length > 1, budget < 1_000, `budget ${budget}: ${targets.length} brokken`);
    const { worker, deltas } = roundTrip(targets);
    assert.deepEqual(worker.input, structuredClone(full), `budget ${budget}: gelijk aan een volledige kopie`);
    assert.equal(deltas.slice(1).every(delta => delta.base !== null && !isWhole(delta.change)), true, `budget ${budget}: elk volgend brok gaat als verschil`);
  }
});

const workers: InProcessWorker[] = [];
let createdWorkers = 0;
const client = createIfcSaveWorker({ createWorker: () => { createdWorkers++; const w = new InProcessWorker('auto'); workers.push(w); return w; } });
const { store } = createAppStoreContext();
store.getState().openAsDocument(generateBenchmarkProject(200), { name: 'plan-200.ifc', ref: null });
const S = () => store.getState();
const lastRequests = (count: number) => workers.flatMap(w => w.requests).slice(-count);
const lastDelta = () => deltaOf(lastRequests(1)[0]);
const leaf = (index: number) => S().tasks.filter(t => !S().tasks.some(child => child.parentId === t.id))[index]!.id;

async function sameAsFullWrite(
  label: string, mode: 'merge' | 'planOnly' = 'merge', extra: Partial<IfcSaveJob> = {}, more: object = {},
  get: () => AppState = S, through: IfcSaveWorker = client,
) {
  const input = { ...buildWriteIFCInput(get(), mode), ...more } as IFCWriteInput;
  const job = { kind: 'writer', input, ...extra } as IfcSaveJob;
  reseed(1);
  const full = await computeIfcOutputHere(job);
  reseed(1);
  const via: IfcOutput = await through.compute(job, undefined, get().activeDocumentId);
  assert.ok(via.bytes, `${label}: de worker rekende`);
  assert.equal(new TextDecoder().decode(via.bytes), full.content, `${label}: dezelfde bytes als een volledige write`);
  assert.deepEqual([...via.literalCalendarIds], [...full.literalCalendarIds], `${label}: dezelfde letterlijke kalenders`);
  return full.content ?? '';
}

await check('de basis start de worker vóór de eerste opslag, en die opslag rekent erin als verschil', async () => {
  client.seed(S().activeDocumentId, buildWriteIFCInput(S(), 'merge'));
  assert.equal(createdWorkers, 1, 'een worker voor de eerste opslag');
  client.seed(S().activeDocumentId, buildWriteIFCInput(S(), 'merge'));
  assert.equal(createdWorkers, 1, 'nog een basis start geen tweede worker');
  await new Promise(resolve => setTimeout(resolve, 0));
  await turn();
  await sameAsFullWrite('eerste opslag');
  assert.equal(createdWorkers, 1, 'de eerste opslag gebruikte de warme worker');
  assert.equal(workers[0]!.requests.length, 1);
  assert.notEqual(lastDelta().base, null, 'de eerste opslag stuurt het verschil tegen de basis');
});

await check('een reeks bewerkingen via het verschil: na elke stap bytegelijk aan een volledige write, en klein', async () => {
  await sameAsFullWrite('zonder wijziging');
  const unchanged = lastDelta().change;
  assert.ok(unchanged === null || ('entries' in unchanged && unchanged.entries.set.length === 0 && unchanged.entries.removed.length === 0
    && !unchanged.entries.order), 'zonder wijziging een lege delta');
  const fullSize = bytesOf(encodeInputDelta(null, buildWriteIFCInput(S(), 'merge'), 1));

  S().updateTask(leaf(3), { name: 'Hernoemd' });
  await sameAsFullWrite('hernoemen');
  assert.ok(bytesOf(lastDelta()) * 20 < fullSize, `hernoemen: ${bytesOf(lastDelta())} van ${fullSize} bytes`);

  const baselineId = S().saveBaseline('Basis');
  await sameAsFullWrite('basislijn vastleggen');
  S().renameBaseline(baselineId, 'Basis hernoemd');
  await sameAsFullWrite('basislijn hernoemen');
  assert.ok(bytesOf(lastDelta()) < 2_000, `basislijn hernoemen: ${bytesOf(lastDelta())} bytes`);

  S().addTask({ name: 'Nieuw', position: { anchorId: leaf(5), where: 'below' } });
  await sameAsFullWrite('toevoegen');
  S().deleteTask(leaf(8));
  await sameAsFullWrite('verwijderen');
  S().moveTask(leaf(2), null, 0);
  await sameAsFullWrite('verplaatsen');
  S().reorderSibling(leaf(10), 'up');
  await sameAsFullWrite('omwisselen');
  S().addSequence({ predecessorId: leaf(1), successorId: leaf(12), type: 'FINISH_START', lagDays: 2 });
  await sameAsFullWrite('relatie toevoegen');
  S().undo();
  await sameAsFullWrite('ongedaan 1');
  S().undo();
  await sameAsFullWrite('ongedaan 2');
  S().redo();
  await sameAsFullWrite('opnieuw');
  S().runCPM();
  await sameAsFullWrite('herberekenen');
  await sameAsFullWrite('alleen planning', 'planOnly');
  await sameAsFullWrite('weer de gewone opslag');
  assert.equal(createdWorkers, 1, 'steeds dezelfde worker');
});

await check('IFCX: een basislijn met id __proto__ en een bronstart schrijft via het verschil zoals via een volledige kopie', async () => {
  const baselineId = S().saveBaseline('Proto');
  store.setState(s => {
    const baseline = s.baselines.find(b => b.id === baselineId)!;
    baseline.id = '__proto__';
    baseline.tasks = [];
  });
  const starts = (start: string) => Object.fromEntries([['__proto__', start]]) as Record<string, string>;
  const references = (start: string) => ({ modelSource: { fileName: 'model.ifcx', sha256: 'a'.repeat(64) }, baselineStarts: starts(start) });
  const first = await sameAsFullWrite('IFCX volledig', 'merge', { format: 'ifcx' }, references('2027-03-01'));
  assert.ok(first.includes('2027-03-01'), 'de bronstart staat in het bestand');
  const second = await sameAsFullWrite('IFCX via het verschil', 'merge', { format: 'ifcx' }, references('2027-03-02'));
  assert.ok(second.includes('2027-03-02'), 'de nieuwe bronstart staat in het bestand');
  assert.notEqual(lastDelta().base, null, 'de tweede IFCX-opslag ging als verschil');
});

await check('datums zoals opgenomen: de lijst van verzwegen velden gaat niet opnieuw mee na een bewerking', async () => {
  store.setState(s => {
    const times = Object.fromEntries(s.tasks.filter((_t, i) => i % 2 === 0).map((t, i) => [t.id,
      { start: '2026-03-02', finish: '2026-03-06', ...(i % 3 === 0 ? { lateStart: '2026-03-03', totalFloat: 1 } : {}) }]));
    s.recordedDates = { times, total: Object.keys(times).length };
    s.datesAsRecorded = true;
  });
  await sameAsFullWrite('datums zoals opgenomen');
  assert.ok(buildWriteIFCInput(S(), 'merge').withheldTaskTimeFields, 'de writer krijgt verzwegen velden');
  S().updateTask(leaf(9), { name: 'Met opgenomen datums' });
  await sameAsFullWrite('bewerkt met opgenomen datums');
  const change = lastDelta().change;
  const withheld = change && 'entries' in change ? change.entries.set.find(([key]) => key === 'withheldTaskTimeFields') : undefined;
  assert.ok(!withheld || ('entries' in withheld[1] && withheld[1].entries.set.length === 0), 'de verzwegen velden gaan niet opnieuw mee');
  const none = unrecordedExportFields({ start: '2026-03-02', finish: '2026-03-06' });
  assert.equal(unrecordedExportFields({ start: '2026-03-09', finish: '2026-03-13' }), none, 'per combinatie dezelfde lijst');
  assert.ok(Object.isFrozen(none));
  store.setState(s => { s.datesAsRecorded = false; });
  await sameAsFullWrite('zonder opgenomen datums');
});

await check('de worker kent de basis niet: de client stuurt alles opnieuw', async () => {
  S().updateTask(leaf(11), { name: 'Basis kwijt' });
  workers.at(-1)!.mirrors.clear();
  await sameAsFullWrite('basis kwijt');
  const [first, second] = lastRequests(2).map(deltaOf);
  assert.notEqual(first!.base, null, 'eerst het verschil');
  assert.equal(second!.base, null, 'daarna de volledige invoer');
  S().updateTask(leaf(11), { name: 'Basis weer bekend' });
  await sameAsFullWrite('daarna weer het verschil');
  assert.notEqual(lastDelta().base, null);
});

await check('een herstart van de worker: de nieuwe worker krijgt de volledige invoer', async () => {
  const stop = new AbortController();
  const run = client.compute({ kind: 'writer', input: buildWriteIFCInput(S(), 'merge') }, stop.signal);
  await turn();
  const count = workers.length;
  stop.abort(new Error('afgebroken'));
  await assert.rejects(run);
  assert.equal(workers.at(-1)!.terminated, true, 'de worker is gestopt');
  S().updateTask(leaf(13), { name: 'Na de herstart' });
  await sameAsFullWrite('na de herstart');
  assert.equal(workers.length, count + 1, 'een nieuwe worker');
  assert.equal(workers.at(-1)!.requests.length, 1);
  assert.equal(lastDelta().base, null, 'de nieuwe worker krijgt alles');
  S().undo();
  await sameAsFullWrite('ongedaan na de herstart');
  assert.notEqual(lastDelta().base, null, 'en daarna weer het verschil');
});

await check('een fout van de writer: de worker houdt de geposte invoer, de volgende opslag gaat als verschil', async () => {
  store.setState(s => {
    s.calendar.workTime = { byWeekday: { 1: [{ start: Number.NaN, end: 960 }], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] } };
  });
  const input = buildWriteIFCInput(S(), 'merge');
  reseed(1);
  const full = await computeIfcOutputHere({ kind: 'writer', input }).then(() => null, (error: unknown) => error);
  reseed(1);
  const via = await client.compute({ kind: 'writer', input }, undefined, S().activeDocumentId).then(() => null, (error: unknown) => error);
  assert.ok(full instanceof Error && via instanceof Error && via.name === full.name, `dezelfde fout (${String(full)})`);
  store.setState(s => { delete s.calendar.workTime; });
  await sameAsFullWrite('na de fout');
  assert.notEqual(lastDelta().base, null, 'na een fout het verschil tegen de geposte invoer');
});

await check('een basis na dispose of zonder workers doet niets', () => {
  client.dispose();
  const before = createdWorkers;
  client.seed(S().activeDocumentId, buildWriteIFCInput(S(), 'merge'));
  assert.equal(createdWorkers, before, 'na dispose geen worker');
  let asked = 0;
  const none = createIfcSaveWorker({ createWorker: () => { asked++; return null; } });
  none.seed('x', buildWriteIFCInput(S(), 'merge'));
  none.seed('x', buildWriteIFCInput(S(), 'merge'));
  assert.equal(asked, 1, 'zonder workers één poging');
  none.dispose();
});

const tasksChange = (delta: InputDelta) => {
  const change = delta.change;
  if (!change || isWhole(change)) return change;
  return 'entries' in change ? change.entries.set.find(([key]) => key === 'tasks')?.[1] : undefined;
};

await check('een grote vervanging gaat als geheel, zonder per element te vergelijken; een kleine niet', () => {
  const tasks = Array.from({ length: 1_000 }, (_, i) => ({ id: `t${i}`, name: `Taak ${i}`, dates: { start: '2027-01-04' } }));
  const other = tasks.map(task => ({ ...task, dates: { ...task.dates } }));
  const replaced = encodeInputDelta({ version: 1, input: { tasks, n: 1 } }, { tasks: other, n: 1 }, 2);
  assert.ok(isWhole(tasksChange(replaced)), 'een lijst met vooral nieuwe elementen gaat als geheel');
  const record = Object.fromEntries(tasks.map(task => [task.id, task]));
  const otherRecord = Object.fromEntries(other.map(task => [task.id, task]));
  const recordReplaced = encodeInputDelta({ version: 1, input: { record } }, { record: otherRecord }, 2);
  const recordChange = recordReplaced.change && 'entries' in recordReplaced.change ? recordReplaced.change.entries.set[0]?.[1] : undefined;
  assert.ok(isWhole(recordChange), 'een record met vooral nieuwe waarden gaat als geheel');
  const few = tasks.map((task, i) => i % 100 === 0 ? { ...task, name: 'Hernoemd' } : task);
  const small = tasksChange(encodeInputDelta({ version: 1, input: { tasks, n: 1 } }, { tasks: few, n: 1 }, 2));
  assert.ok(small && 'list' in small && small.list.changed.length === 10, 'tien hernoemde taken gaan als tien elementen');
  roundTrip([{ tasks, record }, { tasks: other, record: otherRecord }, { tasks: few, record }]);
});

const baseWorkers: InProcessWorker[] = [];
const baseIdle: (() => void)[] = [];
const flushBaseIdle = () => { while (baseIdle.length) baseIdle.shift()!(); };
const settle = async () => { await turn(); await new Promise(resolve => setTimeout(resolve, 0)); await turn(); };
const based = createIfcSaveWorker({
  createWorker: () => { const w = new InProcessWorker('auto'); baseWorkers.push(w); return w; },
  idle: run => { baseIdle.push(run); }, seedSliceNodes: 2_000,
});
const tabs = createAppStoreContext().store;
const T = () => tabs.getState();
tabs.getState().openAsDocument(generateBenchmarkProject(300), { name: 'plan-a.ifc', ref: null });
const docA = T().activeDocumentId;
tabs.getState().openAsDocument(generateBenchmarkProject(300), { name: 'plan-b.ifc', ref: null });
const docB = T().activeDocumentId;
const baseRequests = () => baseWorkers.flatMap(w => w.requests);
const lastBaseDelta = () => deltaOf(baseRequests().at(-1));
const leafIn = (get: () => AppState, index: number) => get().tasks.filter(t => !get().tasks.some(child => child.parentId === t.id))[index]!.id;

await check('de basis na het openen: in brokken buiten de opslag, en de eerste Ctrl+S stuurt alleen het verschil', async () => {
  assert.notEqual(docA, docB, 'twee tabbladen');
  T().switchDocument(docA);
  const input = buildWriteIFCInput(T(), 'merge');
  const fullSize = bytesOf(encodeInputDelta(null, input, 1));
  based.seed(docA, input);
  const seeds = baseWorkers[0]!.mirrorRequests;
  assert.equal(seeds.length, 1, 'eerst één brok');
  flushBaseIdle();
  assert.ok(seeds.length > 3, `${seeds.length} brokken`);
  assert.equal(seeds.every(request => 'seed' in request && request.seed === docA), true, 'alle brokken voor A');
  const largest = Math.max(...seeds.map(request => 'seed' in request ? bytesOf(request.delta) : 0));
  assert.ok(largest * 3 < fullSize, `het grootste brok ${largest} van ${fullSize} bytes`);
  await settle();
  assert.deepEqual(baseWorkers[0]!.mirrors.get(docA)?.input, structuredClone(input), 'de worker kent de volledige basis van A');
  T().updateTask(leafIn(T, 4), { name: 'Eerste bewerking' });
  await sameAsFullWrite('eerste Ctrl+S na de basis', 'merge', {}, {}, T, based);
  assert.equal(baseRequests().length, 1, 'één opslagverzoek');
  assert.notEqual(lastBaseDelta().base, null, 'de eerste Ctrl+S ging als verschil');
  assert.ok(bytesOf(lastBaseDelta()) * 20 < fullSize, `verschil ${bytesOf(lastBaseDelta())} tegen ${fullSize} bytes`);
});

await check('twee grote tabbladen om en om: B krijgt nooit een verschil tegen A, en elk tabblad houdt zijn eigen basis', async () => {
  T().switchDocument(docB);
  T().updateTask(leafIn(T, 6), { name: 'B bewerkt' });
  await sameAsFullWrite('B voor het eerst', 'merge', {}, {}, T, based);
  assert.equal(lastBaseDelta().base, null, 'B zonder eigen basis: de volledige invoer, geen verschil tegen A');
  T().switchDocument(docA);
  T().updateTask(leafIn(T, 7), { name: 'A weer bewerkt' });
  await sameAsFullWrite('A na B', 'merge', {}, {}, T, based);
  assert.notEqual(lastBaseDelta().base, null, 'A stuurt het verschil tegen zijn eigen basis');
  assert.ok(bytesOf(lastBaseDelta()) < 5_000, `A: ${bytesOf(lastBaseDelta())} bytes`);
  T().switchDocument(docB);
  T().updateTask(leafIn(T, 8), { name: 'B weer bewerkt' });
  await sameAsFullWrite('B na A', 'merge', {}, {}, T, based);
  assert.notEqual(lastBaseDelta().base, null, 'B stuurt het verschil tegen zijn eigen basis');
  assert.ok(bytesOf(lastBaseDelta()) < 5_000, `B: ${bytesOf(lastBaseDelta())} bytes`);
  T().undo();
  await sameAsFullWrite('B ongedaan', 'merge', {}, {}, T, based);
  T().switchDocument(docA);
  await sameAsFullWrite('A zonder wijziging', 'merge', {}, {}, T, based);
  assert.deepEqual([...baseWorkers[0]!.mirrors.keys()].sort(), [docA, docB].sort(), 'een spiegel per document');
  assert.equal(baseWorkers.length, 1, 'steeds dezelfde worker');
});

await check('een opslag zonder document stuurt de volledige invoer; een opslag midden in de basis rekent verder op de geposte brokken', async () => {
  const input = buildWriteIFCInput(T(), 'merge');
  reseed(1);
  const full = await computeIfcOutputHere({ kind: 'writer', input });
  reseed(1);
  const via = await based.compute({ kind: 'writer', input });
  assert.equal(new TextDecoder().decode(via.bytes!), full.content, 'zonder document: dezelfde bytes');
  assert.equal(lastBaseDelta().base, null, 'zonder document: de volledige invoer');
  assert.equal(lastBaseDelta().change && isWhole(lastBaseDelta().change), true);

  const fullSize = bytesOf(encodeInputDelta(null, input, 1));
  const manual: InProcessWorker[] = [];
  const pausedIdle: (() => void)[] = [];
  const early = createIfcSaveWorker({
    createWorker: () => { const w = new InProcessWorker('manual'); manual.push(w); return w; },
    idle: run => { pausedIdle.push(run); }, seedSliceNodes: 2_000,
  });
  early.seed(docA, input);
  pausedIdle.shift()!();
  pausedIdle.shift()!();
  const w = manual[0]!;
  const seeds = w.mirrorRequests.map(request => 'seed' in request ? request.delta : null);
  assert.equal(seeds.length, 3, 'drie brokken gepost, de basis is nog niet klaar');
  assert.equal(pausedIdle.length, 1, 'het volgende brok wacht');
  reseed(1);
  const run = early.compute({ kind: 'writer', input }, undefined, docA);
  await turn();
  assert.equal(w.requests.length, 1, 'de opslag is verstuurd zonder op de worker te wachten');
  const save = deltaOf(w.requests[0]);
  assert.equal(save.base, seeds.at(-1)!.version, 'de opslag rekent tegen het laatst geposte brok');
  const posted = seeds.reduce((sum, delta) => sum + bytesOf(delta), 0) + bytesOf(save);
  assert.ok(posted < fullSize * 1.2, `brokken plus opslag ${posted} tegen één volledige kopie ${fullSize} bytes`);
  assert.ok(bytesOf(save) < fullSize, `de opslag ${bytesOf(save)} van ${fullSize} bytes`);
  pausedIdle.shift()!();
  assert.equal(w.mirrorRequests.length, 3, 'na de opslag stopt de basis');
  w.start();
  for (const request of w.mirrorRequests) await w.mirror(request);
  await w.answer(0);
  const later = await run;
  assert.equal(new TextDecoder().decode(later.bytes!), full.content, 'midden in de basis: dezelfde bytes als een volledige write');
  T().updateTask(leafIn(T, 9), { name: 'Na de vroege opslag' });
  const next = early.compute({ kind: 'writer', input: buildWriteIFCInput(T(), 'merge') }, undefined, docA);
  await turn();
  assert.equal(deltaOf(w.requests[1]).base, save.version, 'daarna het verschil tegen de opslag');
  assert.ok(bytesOf(deltaOf(w.requests[1])) < 5_000, `daarna klein: ${bytesOf(deltaOf(w.requests[1]))} bytes`);
  await w.answer(1);
  await next;
  early.dispose();
});

await check('een gesloten document: de client en de worker vergeten zijn basis', async () => {
  based.forget(docB);
  await turn();
  await new Promise(resolve => setTimeout(resolve, 0));
  await turn();
  assert.deepEqual([...baseWorkers[0]!.mirrors.keys()], [docA], 'alleen A blijft');
  T().switchDocument(docB);
  T().updateTask(leafIn(T, 10), { name: 'B na vergeten' });
  await sameAsFullWrite('B na vergeten', 'merge', {}, {}, T, based);
  assert.equal(lastBaseDelta().base, null, 'na vergeten de volledige invoer');
  based.dispose();
});

await check('de app geeft de basis bij openen en bij een nieuw tabblad, niet opnieuw bij terugschakelen, en vergeet bij sluiten', async () => {
  const calls: string[] = [];
  const seen = (): string[] => [...calls];
  const queue: (() => void)[] = [];
  const idle = (run: () => void) => { queue.push(run); };
  const flush = () => { while (queue.length) queue.shift()!(); };
  const app = createAppStoreContext().store;
  const A = () => app.getState();
  const stop = giveSaveWorkerDocumentBases(app, {
    seed: (document, input) => { calls.push(`seed:${document}:${input.tasks.length}`); },
    forget: document => { calls.push(`forget:${document}`); },
  }, idle);
  assert.equal(queue.length, 1, 'bij de start één rustmoment');
  flush();
  assert.deepEqual(seen(), [`seed:${A().activeDocumentId}:${A().tasks.length}`], 'het startdocument');
  calls.length = 0;
  A().openAsDocument(generateBenchmarkProject(120), { name: 'p.ifc', ref: null });
  const p = A().activeDocumentId;
  A().updateTask(leafIn(A, 1), { name: 'nog voor het rustmoment' });
  assert.equal(queue.length, 1, 'één rustmoment, hoe vaak de store ook wijzigt');
  flush();
  assert.deepEqual(seen().filter(call => call.startsWith('seed')), [`seed:${p}:${A().tasks.length}`], 'het geopende document, één keer');
  calls.length = 0;
  A().updateTask(leafIn(A, 2), { name: 'een bewerking' });
  flush();
  assert.deepEqual(seen(), [], 'een bewerking geeft geen nieuwe basis');
  A().openAsDocument(generateBenchmarkProject(80), { name: 'q.ifc', ref: null });
  const q = A().activeDocumentId;
  flush();
  assert.deepEqual(seen().filter(call => call.startsWith('seed')), [`seed:${q}:${A().tasks.length}`], 'het tweede tabblad');
  calls.length = 0;
  A().switchDocument(p);
  flush();
  A().switchDocument(q);
  flush();
  assert.deepEqual(seen(), [], 'terugschakelen geeft geen nieuwe basis');
  assert.equal(A().closeDocument(p), true);
  flush();
  assert.deepEqual(seen(), [`forget:${p}`], 'sluiten vergeet de basis');
  stop();
});

await check('een opslag vóór de basis, dan een ander tabblad, dan het opgeslagen tabblad sluiten: de spiegel verdwijnt aan beide kanten', async () => {
  const appWorkers: InProcessWorker[] = [];
  const idleQueue: (() => void)[] = [];
  const reg = createIfcSaveWorker({
    createWorker: () => { const w = new InProcessWorker('auto'); appWorkers.push(w); return w; },
    idle: run => { idleQueue.push(run); },
  });
  const app = createAppStoreContext().store;
  const A = () => app.getState();
  const stop = giveSaveWorkerDocumentBases(app, reg, run => { idleQueue.push(run); });
  A().openAsDocument(generateBenchmarkProject(120), { name: 'opgeslagen.ifc', ref: null });
  const saved = A().activeDocumentId;
  const input = buildWriteIFCInput(A(), 'merge');
  await sameAsFullWrite('opslag vóór de basis', 'merge', {}, {}, A, reg);
  const w = appWorkers[0]!;
  assert.equal(w.mirrorRequests.length, 0, 'er was nog geen basis');
  assert.equal(deltaOf(w.requests.at(-1)).base, null, 'de opslag ging volledig');
  assert.ok(w.mirrors.has(saved), 'de worker kent het opgeslagen tabblad');
  A().openAsDocument(generateBenchmarkProject(60), { name: 'ander.ifc', ref: null });
  const other = A().activeDocumentId;
  assert.notEqual(other, saved);
  while (idleQueue.length) idleQueue.shift()!();
  assert.equal(A().closeDocument(saved), true);
  await settle();
  assert.ok(w.mirrorRequests.some(request => 'forget' in request && request.forget === saved), 'de worker kreeg de opdracht te vergeten');
  assert.equal(w.mirrors.has(saved), false, 'de worker kent het gesloten tabblad niet meer');
  const again = reg.compute({ kind: 'writer', input }, undefined, saved);
  await again;
  assert.equal(deltaOf(w.requests.at(-1)).base, null, 'de client kent het gesloten tabblad niet meer');
  stop();
  reg.dispose();
});

console.log(`\n${passed} OK, ${failed} XX`);
if (failed) process.exit(1);
checkVoltooid();
