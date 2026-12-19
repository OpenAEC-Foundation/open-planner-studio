import assert from 'node:assert/strict';
import { serialize } from 'node:v8';
import type { InputDelta, MirroredInput, SliceBudget, SliceOps } from '@/services/ifc/saveWorker/writerInputMirror';
import type { InputPart } from '@/services/ifc/saveWorker/ifcSaveProtocol';
import type { IfcOutput, IfcSaveJob } from '@/state/prepareIfcOutput';
import type { IFCWriteInput } from '@/state/ifcSaveInput';
import type { AppState } from '@/state/appStoreFactory';
import type { IfcSaveWorker } from '@/services/ifc/saveWorker/ifcSaveWorker';
import { installDeterminism } from './ifcPariteitKern';
import { loadStore } from './ifcAppRoute';
import { InProcessWorker } from './inProcessSaveWorker';
import { checkVoltooid } from './checkKit';
import { readXER } from '@/services/xer/xerReader';
import { isMultiDocumentImport } from '@/services/importTypes';
import { readFileSync } from 'node:fs';

const reseed = installDeterminism();
await loadStore();
const { computeIfcOutputHere } = await import('@/state/prepareIfcOutput');
const { createIfcSaveWorker, IFC_INPUT_SLICE } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { encodeInputDelta, applyInputDelta, ValueCursor, ValueBuilder, MirrorMismatchError } = await import('@/services/ifc/saveWorker/writerInputMirror');
const { readIfcx } = await import('@/services/ifc/ifcx');
const { createAppStoreContext } = await import('@/state/appStoreFactory');
const { buildWriteIFCInput, buildExportIFCInput } = await import('@/state/ifcSaveInput');
const { hasForeignContent } = await import('@/services/ifc/foreign/ifcSource');
const { unrecordedExportFields } = await import('@/state/recordedDatesSelectors');
const { generateBenchmarkProject } = await import('@/services/benchmark/generateProject');
const { giveSaveWorkerDocumentBases } = await import('@/state/saveWorkerBase');
const { sourceScanPending } = await import('@/state/documentSource');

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

const nodesOf = (ops: SliceOps): number => {
  let nodes = 0;
  const stack: unknown[] = [];
  for (let at = 0; at < ops.length; at += 2) {
    nodes++;
    if (ops[at] === 0) stack.push(ops[at + 1]);
  }
  while (stack.length) {
    const next = stack.pop();
    nodes++;
    if (Array.isArray(next)) stack.push(...(next as unknown[]));
    else if (next instanceof Map) stack.push(...[...next].flat());
    else if (next instanceof Set) stack.push(...next);
    else if (typeof next === 'object' && next !== null && !ArrayBuffer.isView(next) && !(next instanceof ArrayBuffer)) {
      stack.push(...Object.values(next));
    }
  }
  return nodes;
};
const nodesIn = (value: unknown) => nodesOf([0, value]) - 1;

function streamed(value: unknown, budget: SliceBudget) {
  const cursor = new ValueCursor(value);
  const parts: SliceOps[] = [];
  while (!cursor.done) {
    parts.push(cursor.next(budget));
    assert.ok(parts.length < 100_000, 'het brokken eindigt');
  }
  const builder = new ValueBuilder();
  for (const part of structuredClone(parts)) builder.add(part);
  return { parts, cursor, rebuilt: builder.result() };
}

function bounded(parts: readonly SliceOps[], budget: SliceBudget, label: string) {
  for (const [at, part] of parts.entries()) {
    const nodes = nodesOf(part);
    assert.ok(nodes <= budget.nodes, `${label}, brok ${at + 1}: ${nodes} knopen`);
    assert.ok(bytesOf(part) <= budget.bytes, `${label}, brok ${at + 1}: ${bytesOf(part)} bytes van de V8-serializer, grens ${budget.bytes}`);
  }
}

await check('een waarde in brokken: elk brok blijft binnen het budget, geen knoop gaat twee keer, en de worker bouwt precies de volledige waarde na', () => {
  const a = { id: 'a', rows: [1, 2, { deep: [3, 4] }] };
  const long = 'x'.repeat(150_000) + 'y'.repeat(90_000);
  const links = new Map(Array.from({ length: 3_000 }, (_, i) => [`taak-${i}`,
    Array.from({ length: i % 7 }, (_, k) => ({ direction: 'output', target: `model/w${i}-${k}`, found: false }))]));
  const full = {
    tasks: [a, { id: 'b' }, { ...a, id: 'c' }, 'tekst', [[1, 2], [3]], {}], rec: { x: a, y: { z: [1, 2, 3, 4] } }, n: 7, u: undefined,
    bytes: new Uint8Array(120_000).map((_, i) => i % 251), runs: Int32Array.from({ length: 30_000 }, (_, i) => i - 7),
    chunks: Array.from({ length: 6 }, (_, i) => String(i).repeat(40_000)), long, links, tags: new Set(['a', 'b', 'c']),
    proto: Object.fromEntries([['__proto__', 'eigen'], ['constructor', 'ook']]), empty: { list: [], rec: {}, map: new Map(), text: '' },
    wide: { 名称: '建筑/楼层-3/墙-'.repeat(9_000), [`键-${'键'.repeat(70_000)}`]: 7, 链接: Array.from({ length: 400 }, (_, i) => `目标/墙-${i}-${'墙'.repeat(90)}`) },
  };
  assert.ok(Object.keys(full.wide).some(key => 2 * key.length > 100_000), 'een sleutel groter dan een heel brok');
  for (const nodes of [8, 9, 13, 50, 1_000, 20_000]) {
    const budget = { nodes, bytes: 100_000 };
    const { parts, cursor, rebuilt } = streamed(full, budget);
    assert.ok(parts.length > 6, `budget ${nodes}: ${parts.length} brokken`);
    bounded(parts, budget, `budget ${nodes}`);
    assert.deepEqual(rebuilt, structuredClone(full), `budget ${nodes}: gelijk aan een volledige kopie`);
    const proto = (rebuilt as { proto: object }).proto;
    assert.equal(Object.prototype.hasOwnProperty.call(proto, '__proto__'), true, `budget ${nodes}: __proto__ blijft een eigen sleutel`);
    assert.ok(cursor.sentNodes <= nodesIn(full), `budget ${nodes}: ${cursor.sentNodes} van ${nodesIn(full)} knopen verstuurd`);
  }
  assert.equal(streamed(full, { nodes: 200_000, bytes: 16_777_216 }).parts.length, 1, 'past het geheel, dan één brok');
  const edited = { ...full, tasks: [{ id: 'nieuw' }, ...full.tasks], rec: { ...full.rec, x: { ...a, id: 'a2' } }, long: long + 'z' };
  const delta = encodeInputDelta({ version: 1, input: full }, edited, 2);
  assert.ok(bytesOf(delta) < 1_000, `de bewerking als verschil: ${bytesOf(delta)} bytes`);
  roundTrip([full, edited]);
  assert.throws(() => new ValueBuilder().add([7, undefined]), MirrorMismatchError);
  assert.throws(() => new ValueBuilder().add([1, undefined, 0, 1]), MirrorMismatchError);
  assert.throws(() => { const builder = new ValueBuilder(); builder.add([2, undefined]); builder.result(); }, MirrorMismatchError);
  assert.throws(() => new ValueBuilder().add([0, 1, 0, 2]), MirrorMismatchError);
  assert.throws(() => new ValueBuilder().add([9, undefined]), MirrorMismatchError);
  assert.throws(() => new ValueBuilder().add([1, undefined, 9, undefined, 0, 'a', 7, undefined, 9, undefined]), MirrorMismatchError);
});

const workers: InProcessWorker[] = [];
let createdWorkers = 0;
const client = createIfcSaveWorker({ createWorker: () => { createdWorkers++; const w = new InProcessWorker('auto'); workers.push(w); return w; } });
const { store } = createAppStoreContext();
store.getState().openAsDocument(generateBenchmarkProject(200), { name: 'plan-200.ifc', ref: null });
const S = () => store.getState();
const lastRequests = (count: number) => workers.flatMap(w => w.requests).slice(-count);
const lastDelta = () => deltaOf(lastRequests(1)[0]);
const lastRequestOf = (worker: InProcessWorker) => worker.requests[worker.requests.length - 1];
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

await check('een grote vervanging gaat in begrensde brokken met dezelfde uitkomst; een kleine als losse elementen', () => {
  const tasks = Array.from({ length: 1_000 }, (_, i) => ({ id: `t${i}`, name: `Taak ${i}`, dates: { start: '2027-01-04' } }));
  const other = tasks.map(task => ({ ...task, dates: { start: '2027-01-05' } }));
  const record = Object.fromEntries(tasks.map(task => [task.id, task]));
  const otherRecord = Object.fromEntries(other.map(task => [task.id, task]));
  const before = { tasks, record, n: 1 };
  const replaced = { tasks: other, record: otherRecord, n: 1 };
  const budget = { nodes: 100, bytes: 1_048_576 };
  const delta = encodeInputDelta({ version: 1, input: before }, replaced, 2);
  const { parts, rebuilt } = streamed(delta.change, budget);
  assert.ok(parts.length > 4, `${parts.length} brokken`);
  bounded(parts, budget, 'vervanging');
  const base = applyInputDelta(null, encodeInputDelta(null, before, 1));
  assert.deepEqual(applyInputDelta(base, { ...delta, change: rebuilt as typeof delta.change }).input, structuredClone(replaced));
  const few = tasks.map((task, i) => i % 100 === 0 ? { ...task, name: 'Hernoemd' } : task);
  const small = tasksChange(encodeInputDelta({ version: 1, input: { tasks, n: 1 } }, { tasks: few, n: 1 }, 2));
  assert.ok(small && 'list' in small && small.list.changed.length === 10, 'tien hernoemde taken gaan als tien elementen');
  const shifted = encodeInputDelta({ version: 1, input: { ids: tasks.map(task => task.id) } }, { ids: ['nieuw', ...tasks.map(task => task.id)] }, 2);
  assert.ok(bytesOf(shifted) < 200, `een tekst vooraan in een lijst schuift de rest mee: ${bytesOf(shifted)} bytes`);
  roundTrip([{ tasks, record }, { tasks: other, record: otherRecord }, { tasks: few, record }]);
});

const SMALL_SLICE = { nodes: 2_000, bytes: 1_048_576 };
const baseWorkers: InProcessWorker[] = [];
const baseIdle: (() => void)[] = [];
const flushBaseIdle = () => { while (baseIdle.length) baseIdle.shift()!(); };
const settle = async () => { await turn(); await new Promise(resolve => setTimeout(resolve, 0)); await turn(); };
const based = createIfcSaveWorker({
  createWorker: () => { const w = new InProcessWorker('auto'); baseWorkers.push(w); return w; },
  idle: run => { baseIdle.push(run); }, slice: SMALL_SLICE,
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
  const largest = Math.max(...seeds.map(bytesOf));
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
  const beforeB = baseWorkers[0]!.mirrorRequests.length;
  await sameAsFullWrite('B voor het eerst', 'merge', {}, {}, T, based);
  const bSlices = baseWorkers[0]!.mirrorRequests.slice(beforeB).flatMap(request => 'seed' in request ? [request] : []);
  assert.ok(bSlices.length > 0 && bSlices.every(request => request.seed === docB), 'B gaat in brokken onder zijn eigen scope');
  assert.equal(bSlices.every(request => request.part.base === null), true, 'B zonder eigen basis begint bij niets, geen verschil tegen A');
  assert.equal(lastBaseDelta().base, bSlices.at(-1)!.part.version, 'de job van B rekent tegen zijn overdracht');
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

const waitFor = async (ready: () => boolean, label: string) => {
  for (let i = 0; i < 500 && !ready(); i++) await new Promise(resolve => setTimeout(resolve, 0));
  assert.ok(ready(), label);
};
const seedParts = (w: InProcessWorker): InputPart[] => w.mirrorRequests.flatMap(request => 'seed' in request ? [request.part] : []);
const seedMessages = (w: InProcessWorker) => w.mirrorRequests.filter(request => 'seed' in request);

await check('een opslag zonder document gaat in brokken onder een tijdelijke scope die daarna verdwijnt', async () => {
  const input = buildWriteIFCInput(T(), 'merge');
  const fullSize = bytesOf(encodeInputDelta(null, input, 1));
  reseed(1);
  const full = await computeIfcOutputHere({ kind: 'writer', input });
  const before = baseWorkers[0]!.mirrorRequests.length;
  reseed(1);
  const via = await based.compute({ kind: 'writer', input });
  assert.equal(new TextDecoder().decode(via.bytes!), full.content, 'zonder document: dezelfde bytes');
  const posted = baseWorkers[0]!.mirrorRequests.slice(before);
  const slices = posted.filter(request => 'seed' in request);
  assert.ok(slices.length > 3, `${slices.length} brokken`);
  assert.ok(Math.max(...slices.map(bytesOf), bytesOf(lastBaseDelta())) * 3 < fullSize, 'elk bericht is klein');
  assert.ok(posted.some(request => 'forget' in request), 'de tijdelijke scope wordt vergeten');
  await settle();
  assert.deepEqual([...baseWorkers[0]!.mirrors.keys()].sort(), [docA, docB].sort(), 'geen tijdelijke spiegel over');
});

await check('een opslag vóór het eerste brok en na één brok: de rest in begrensde brokken met een pauze ertussen, zonder tweede volledige kopie, daarna de writer', async () => {
  const input = buildWriteIFCInput(T(), 'merge');
  const fullSize = bytesOf(encodeInputDelta(null, input, 1));
  reseed(1);
  const full = await computeIfcOutputHere({ kind: 'writer', input });
  for (const seedSlices of [0, 1]) {
    const label = seedSlices ? 'na één brok' : 'vóór het eerste brok';
    const manual: InProcessWorker[] = [];
    const pausedIdle: (() => void)[] = [];
    let yields = 0;
    const early = createIfcSaveWorker({
      createWorker: () => { const w = new InProcessWorker('manual'); manual.push(w); return w; },
      idle: run => { pausedIdle.push(run); }, slice: SMALL_SLICE,
      yieldTurn: async () => { yields++; await new Promise(resolve => setTimeout(resolve, 0)); },
    });
    if (seedSlices) early.seed(docA, input);
    assert.equal(manual[0]?.mirrorRequests.length ?? 0, seedSlices, `${label}: brokken van de basis`);
    reseed(1);
    const run = early.compute({ kind: 'writer', input }, undefined, docA);
    await waitFor(() => manual[0]?.requests.length === 1, `${label}: de opslag is verstuurd zonder op de worker te wachten`);
    const w = manual[0]!;
    const parts = seedParts(w);
    const job = deltaOf(w.requests[0]);
    assert.ok(parts.length - seedSlices > 3, `${label}: de rest in ${parts.length - seedSlices} brokken`);
    assert.equal(new Set(parts.map(part => part.version)).size, 1, `${label}: één overdracht; de opslag gaat verder waar de basis was`);
    assert.deepEqual(parts.map(part => part.index), parts.map((_, at) => at), `${label}: elk brok één keer en op volgorde`);
    assert.equal(parts.every(part => part.base === null), true, `${label}: een koude overdracht`);
    assert.equal(parts.at(-1)!.done, true, `${label}: de overdracht is af vóór de job`);
    assert.equal(job.base, parts[0]!.version, `${label}: de job rekent tegen de overdracht`);
    assert.equal(job.change, null, `${label}: de job draagt de invoer niet opnieuw`);
    assert.ok(yields >= parts.length - seedSlices, `${label}: een pauze na elk brok (${yields})`);
    const largest = Math.max(...seedMessages(w).map(bytesOf), bytesOf(w.requests[0]));
    assert.ok(largest * 3 < fullSize, `${label}: het grootste bericht ${largest} van ${fullSize} bytes`);
    const posted = seedMessages(w).reduce((sum, request) => sum + bytesOf(request), 0) + bytesOf(w.requests[0]);
    assert.ok(posted < fullSize * 1.2, `${label}: alles samen ${posted} tegen één volledige kopie ${fullSize} bytes`);
    const count = w.mirrorRequests.length;
    while (pausedIdle.length) pausedIdle.shift()!();
    assert.equal(w.mirrorRequests.length, count, `${label}: de basis stopt na de opslag`);
    w.start();
    for (const request of w.mirrorRequests) await w.mirror(request);
    await w.answer(0);
    const later = await run;
    assert.equal(new TextDecoder().decode(later.bytes!), full.content, `${label}: dezelfde bytes als een volledige write`);
    if (seedSlices) {
      T().updateTask(leafIn(T, 9), { name: 'Na de vroege opslag' });
      const next = early.compute({ kind: 'writer', input: buildWriteIFCInput(T(), 'merge') }, undefined, docA);
      await waitFor(() => w.requests.length === 2, 'de volgende opslag is verstuurd');
      assert.equal(deltaOf(w.requests[1]).base, job.version, 'daarna het verschil tegen de opslag');
      assert.ok(bytesOf(deltaOf(w.requests[1])) < 5_000, `daarna klein: ${bytesOf(deltaOf(w.requests[1]))} bytes`);
      await w.answer(1);
      await next;
    }
    early.dispose();
  }
});

await check('een behouden XER-archief: geen bericht van de basis of de opslag boven de grens, en dezelfde bytes', async () => {
  const rows = Array.from({ length: 2_400 }, (_, i) => `%R\tT${i}\tP1\tA${i}\t${'Taak '.repeat(500)}${i}`);
  const xer = readXER(new TextEncoder().encode(['ERMHDR\t23.12\t2026-01-01', '%T\tPROJECT', '%F\tproj_id\tproj_short_name',
    '%R\tP1\tProject', '%T\tTASK', '%F\ttask_id\tproj_id\ttask_code\ttask_name', ...rows, '%E'].join('\n')));
  const imported = isMultiDocumentImport(xer) ? xer.results[0]! : xer;
  const xerStore = createAppStoreContext().store;
  xerStore.getState().applyOpenedImport(imported, { filePath: null, fileHandle: null, recompute: false, fit: false, linkedOpen: false });
  const X = () => xerStore.getState();
  const input = buildWriteIFCInput(X(), 'merge');
  const archive = input.xerSourceArchive;
  assert.ok(archive, 'het archief zit in de writerinvoer');
  const archiveChars = archive.byteChunks.reduce((sum, chunk) => sum + chunk.length, 0);
  assert.ok(archiveChars > 6_000_000, `een groot archief: ${archiveChars} tekens in ${archive.byteChunks.length} stukken`);
  const bound = IFC_INPUT_SLICE.bytes;
  const xerWorkers: InProcessWorker[] = [];
  const idleQueue: (() => void)[] = [];
  const xc = createIfcSaveWorker({ createWorker: () => { const w = new InProcessWorker('auto'); xerWorkers.push(w); return w; }, idle: run => { idleQueue.push(run); } });
  xc.seed(X().activeDocumentId, input);
  assert.equal(seedParts(xerWorkers[0]!).length, 1, 'één brok per rustmoment');
  while (idleQueue.length) idleQueue.shift()!();
  const seeds = seedMessages(xerWorkers[0]!);
  const largest = Math.max(...seeds.map(bytesOf));
  assert.ok(largest <= bound, `het grootste brok van de basis: ${largest} bytes`);
  assert.ok(seeds.length >= Math.ceil(archiveChars / 1_048_576), `${seeds.length} brokken`);
  await settle();
  assert.deepEqual(xerWorkers[0]!.mirrors.get(X().activeDocumentId)?.input, structuredClone(input), 'de worker kent de volledige basis');
  X().updateTask(X().tasks.find(task => !task.childIds.length)!.id, { name: 'XER bewerkt' });
  await sameAsFullWrite('XER na de basis', 'merge', {}, {}, X, xc);
  assert.ok(bytesOf(deltaOf(xerWorkers[0]!.requests.at(-1))) < 5_000, 'de opslag na de basis is klein');
  xc.dispose();
  const coldWorkers: InProcessWorker[] = [];
  const cold = createIfcSaveWorker({ createWorker: () => { const w = new InProcessWorker('auto'); coldWorkers.push(w); return w; } });
  await sameAsFullWrite('XER vóór het eerste brok', 'merge', {}, {}, X, cold);
  const coldLargest = Math.max(...seedMessages(coldWorkers[0]!).map(bytesOf), ...coldWorkers[0]!.requests.map(bytesOf));
  assert.ok(coldLargest <= bound, `het grootste bericht van een opslag vóór het eerste brok: ${coldLargest} bytes`);
  cold.dispose();
});

await check('een gesloten document: de client en de worker vergeten zijn basis', async () => {
  based.forget(docB);
  await turn();
  await new Promise(resolve => setTimeout(resolve, 0));
  await turn();
  assert.deepEqual([...baseWorkers[0]!.mirrors.keys()], [docA], 'alleen A blijft');
  T().switchDocument(docB);
  T().updateTask(leafIn(T, 10), { name: 'B na vergeten' });
  const beforeForgotten = baseWorkers[0]!.mirrorRequests.length;
  await sameAsFullWrite('B na vergeten', 'merge', {}, {}, T, based);
  const again = baseWorkers[0]!.mirrorRequests.slice(beforeForgotten).flatMap(request => 'seed' in request ? [request.part] : []);
  assert.equal(again[0]?.base, null, 'na vergeten begint B weer bij niets');
  based.dispose();
});

await check('de app geeft de basis bij openen en bij een nieuw tabblad, aan het startdocument pas na de eerste taak, niet opnieuw bij terugschakelen, en vergeet bij sluiten', async () => {
  const calls: string[] = [];
  const seen = (): string[] => [...calls];
  const queue: (() => void)[] = [];
  const idle = (run: () => void) => { queue.push(run); };
  const flush = () => { while (queue.length) queue.shift()!(); };
  const app = createAppStoreContext().store;
  const A = () => app.getState();
  const stop = giveSaveWorkerDocumentBases(app, {
    seed: (document, input) => { calls.push(`seed:${document}:${input.tasks.length}`); },
    warmIfcx: () => {},
    forget: document => { calls.push(`forget:${document}`); },
    generation: 0,
    onMergeRetired: () => () => {},
  }, idle);
  assert.equal(queue.length, 1, 'bij de start één rustmoment');
  flush();
  assert.deepEqual(seen(), [], 'het lege startdocument krijgt geen basis');
  const start = A().activeDocumentId;
  A().addTask({ name: 'eerste taak in het startdocument' });
  assert.equal(queue.length, 1, 'de eerste taak in het startdocument plant een rustmoment');
  flush();
  assert.deepEqual(seen(), [`seed:${start}:1`], 'het startdocument krijgt zijn basis na de eerste taak');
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

await check('met de flag aan: een IFC dat nog gescand wordt, krijgt zijn basis zodra de scan klaar is, zonder tweede rustmoment', async () => {
  const maker = createAppStoreContext().store;
  maker.getState().openAsDocument(generateBenchmarkProject(120), { name: 'bron.ifc', ref: null });
  const written = await computeIfcOutputHere({ kind: 'writer', input: buildWriteIFCInput(maker.getState(), 'merge') });
  const bytes = new TextEncoder().encode(written.content!);
  const seeds: { document: string; pending: boolean }[] = [];
  const queue: (() => void)[] = [];
  const app = createAppStoreContext().store;
  app.setState(s => { s.ui.featureFlags = { ...s.ui.featureFlags, ifcForeignContent: true }; });
  const A = () => app.getState();
  const stop = giveSaveWorkerDocumentBases(app, {
    seed: document => { seeds.push({ document, pending: sourceScanPending(A(), document) }); },
    warmIfcx: () => {},
    forget: () => {},
    forgetRename: () => {},
    generation: 0,
    onMergeRetired: () => () => {},
  }, run => { queue.push(run); });
  while (queue.length) queue.shift()!();
  seeds.length = 0;
  await A().openOpenedFile({ name: 'gescand.ifc', content: '', bytes, ref: null });
  const doc = A().activeDocumentId;
  assert.equal(sourceScanPending(A()), true, 'na openen loopt de scan nog');
  const first = queue.splice(0);
  assert.equal(first.length, 1, 'openen vraagt één rustmoment');
  first[0]!();
  assert.deepEqual(seeds, [], 'tijdens de scan nog geen basis');
  await A().ifcSourceOf(doc);
  await settle();
  assert.equal(sourceScanPending(A()), false, 'de scan is klaar');
  assert.deepEqual(seeds, [{ document: doc, pending: false }], 'de basis volgt op de scan, binnen het eerste rustmoment');
  queue.splice(0).forEach(run => run());
  assert.equal(seeds.length, 1, 'een later rustmoment geeft geen tweede basis');
  stop();
});

await check('een gewone documentupdate zonder vlagwijziging raadpleegt de modelvlag niet', () => {
  const app = createAppStoreContext().store;
  let flagReads = 0;
  const featureFlags = new Proxy({}, {
    getOwnPropertyDescriptor: (target, key) => {
      if (key === 'ifcForeignContent') flagReads++;
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
  });
  const before = { ...app.getState(), ui: { ...app.getState().ui, featureFlags } };
  const after = { ...before, isDirty: true };
  const stop = giveSaveWorkerDocumentBases({
    getState: () => after,
    subscribe: listener => { listener(after, before); return () => {}; },
  }, {
    seed: () => {},
    warmIfcx: () => {},
    forget: () => {},
    forgetRename: () => assert.fail('Een gewone update vergeet geen modelbewijs.'),
    generation: 0,
    onMergeRetired: () => () => {},
  }, () => {});
  stop();
  assert.equal(flagReads, 0);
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

for (const [alphabet, targetOf] of [
  ['ASCII', (i: number, k: number) => `gebouw/verdieping-${k % 9}/wand-${i}-${k}-${'x'.repeat(160)}`],
  ['CJK', (i: number, k: number) => `建筑/楼层-${k % 9}/墙-${i}-${k}-${'墙'.repeat(160)}`],
] as const) {
  await check(`IFCX met 12.000 koppelingen naar het model (${alphabet}): elk bericht, koud en na de basis, binnen de gemeten grens, en heropenen geeft alle koppelingen terug`, async () => {
    const linkStore = createAppStoreContext().store;
    linkStore.getState().openAsDocument(generateBenchmarkProject(1_500), { name: 'koppelingen.ifcx', ref: null });
    const L = () => linkStore.getState();
    const ids = L().tasks.map(task => task.id);
    const perTask = Math.ceil(8_000 / (ids.length - 1));
    const links = new Map(ids.map((id, i) => [id, Array.from({ length: i === 0 ? 4_000 : perTask }, (_, k) => ({
      direction: 'output' as const, target: targetOf(i, k), found: false,
    }))]));
    const total = [...links.values()].reduce((sum, list) => sum + list.length, 0);
    assert.ok(total >= 12_000, `${total} koppelingen`);
    const references = { modelSource: { fileName: 'gebouw.ifcx', sha256: 'b'.repeat(64) }, elementLinks: links };
    assert.ok(bytesOf(links) > 2_000_000, `de koppelingen alleen al: ${bytesOf(links)} bytes`);
    const sorted = (map: ReadonlyMap<string, readonly object[]> | undefined) => [...map ?? []].sort(([x], [y]) => x.localeCompare(y));
    for (const seeded of [false, true]) {
      const label = `${alphabet}, ${seeded ? 'na de basis' : 'koud'}`;
      const linkWorkers: InProcessWorker[] = [];
      const lc = createIfcSaveWorker({ createWorker: () => { const w = new InProcessWorker('auto'); linkWorkers.push(w); return w; } });
      if (seeded) {
        lc.seed(L().activeDocumentId, { ...buildWriteIFCInput(L(), 'merge'), ...references } as IFCWriteInput);
        await waitFor(() => seedParts(linkWorkers[0]!).at(-1)?.done === true, `${label}: de basis is af`);
        await settle();
      }
      L().updateTask(ids.at(-1)!, { name: `Hernoemd met koppelingen ${label}` });
      const text = await sameAsFullWrite(`IFCX met koppelingen, ${label}`, 'merge', { format: 'ifcx' }, references, L, lc);
      const messages = [...linkWorkers[0]!.mirrorRequests, ...linkWorkers[0]!.requests];
      const largest = Math.max(...messages.map(bytesOf));
      assert.ok(largest <= IFC_INPUT_SLICE.bytes, `${label}: het grootste bericht ${largest} bytes in ${messages.length} berichten, grens ${IFC_INPUT_SLICE.bytes}`);
      if (seeded) assert.ok(bytesOf(linkWorkers[0]!.requests.at(-1)) < 5_000, `${label}: de opslag na de basis is klein`);
      const reread = readIfcx(new TextEncoder().encode(text));
      assert.deepEqual(sorted(reread.elementLinks), sorted(links), `${label}: alle koppelingen terug`);
      lc.dispose();
    }
  });
}

await check('een model opgeslagen in een ander tabblad vervangt de worker: het planningstabblad van 10.000 taken krijgt bij terugkomst in rust een nieuwe basis, en Ctrl+S stuurt daarna alleen het verschil', async () => {
  const genWorkers: InProcessWorker[] = [];
  const idleQueue: (() => void)[] = [];
  const idle = (run: () => void) => { idleQueue.push(run); };
  const drain = () => { while (idleQueue.length) idleQueue.shift()!(); };
  const reg = createIfcSaveWorker({ createWorker: () => { const w = new InProcessWorker('auto'); genWorkers.push(w); return w; }, idle });
  const app = createAppStoreContext().store;
  app.setState(s => { s.ui.featureFlags = { ...s.ui.featureFlags, ifcForeignContent: true }; });
  const A = () => app.getState();
  const stop = giveSaveWorkerDocumentBases(app, reg, idle);
  A().openAsDocument(generateBenchmarkProject(10_000), { name: 'plan-10000.ifc', ref: null });
  const plan = A().activeDocumentId;
  drain();
  await waitFor(() => seedParts(genWorkers[0]!).at(-1)?.done === true && genWorkers[0]!.mirrors.has(plan), 'de basis van het plan is af');
  await A().openOpenedFile({ name: 'eigen-plus-model.ifc', content: '', bytes: new Uint8Array(readFileSync('tests/fixtures/ifc-foreign/eigen-plus-model.ifc')), ref: null });
  const model = A().activeDocumentId;
  assert.notEqual(model, plan, 'het model staat in een eigen tabblad');
  assert.equal(hasForeignContent(A().ifcSource), true, 'het tabblad heeft een gebouwmodel');
  drain();
  await reg.compute({ kind: 'merge', input: buildWriteIFCInput(A(), 'merge'), source: A().ifcSource! }, undefined, model);
  assert.equal(genWorkers[0]!.terminated, true, 'het model opslaan vervangt de worker');
  drain();
  A().switchDocument(plan);
  assert.equal(idleQueue.length, 1, 'terugschakelen vraagt één rustmoment');
  drain();
  await waitFor(() => genWorkers.length === 2 && seedParts(genWorkers[1]!).at(-1)?.done === true && genWorkers[1]!.mirrors.has(plan),
    'het plan kreeg in rust een nieuwe basis bij de nieuwe worker');
  A().updateTask(leafIn(A, 3), { name: 'Na het model' });
  const parts = genWorkers[1]!.mirrorRequests.length;
  await sameAsFullWrite('Ctrl+S na terugkomst', 'merge', {}, {}, A, reg);
  assert.equal(genWorkers.length, 2, 'dezelfde nieuwe worker');
  assert.equal(genWorkers[1]!.mirrorRequests.length, parts, 'de opslag post geen brokken');
  assert.notEqual(deltaOf(genWorkers[1]!.requests.at(-1)).base, null, 'de opslag gaat als verschil');
  assert.ok(bytesOf(genWorkers[1]!.requests.at(-1)) < 5_000, `de opslag: ${bytesOf(genWorkers[1]!.requests.at(-1))} bytes`);
  stop();
  reg.dispose();
});

await check('een model opgeslagen terwijl het planningstabblad al weer actief is: het vervangen van de worker geeft het plan in rust een nieuwe basis', async () => {
  const genWorkers: InProcessWorker[] = [];
  const idleQueue: (() => void)[] = [];
  const idle = (run: () => void) => { idleQueue.push(run); };
  const drain = () => { while (idleQueue.length) idleQueue.shift()!(); };
  const reg = createIfcSaveWorker({ createWorker: () => { const w = new InProcessWorker('auto'); genWorkers.push(w); return w; }, idle });
  const app = createAppStoreContext().store;
  app.setState(s => { s.ui.featureFlags = { ...s.ui.featureFlags, ifcForeignContent: true }; });
  const A = () => app.getState();
  const stop = giveSaveWorkerDocumentBases(app, reg, idle);
  A().openAsDocument(generateBenchmarkProject(1_000), { name: 'plan-1000.ifc', ref: null });
  const plan = A().activeDocumentId;
  drain();
  await waitFor(() => seedParts(genWorkers[0]!).at(-1)?.done === true && genWorkers[0]!.mirrors.has(plan), 'de basis van het plan is af');
  await A().openOpenedFile({ name: 'eigen-plus-model.ifc', content: '', bytes: new Uint8Array(readFileSync('tests/fixtures/ifc-foreign/eigen-plus-model.ifc')), ref: null });
  const model = A().activeDocumentId;
  assert.notEqual(model, plan, 'het model staat in een eigen tabblad');
  drain();
  const saving = reg.compute({ kind: 'merge', input: buildWriteIFCInput(A(), 'merge'), source: A().ifcSource! }, undefined, model);
  A().switchDocument(plan);
  drain();
  assert.equal(genWorkers.length, 1, 'tijdens de modelopslag nog de eerste worker');
  await saving;
  assert.equal(genWorkers[0]!.terminated, true, 'het model opslaan vervangt de worker');
  assert.equal(idleQueue.length, 1, 'het vervangen van de worker vraagt één rustmoment voor het actieve plan');
  drain();
  await waitFor(() => genWorkers.length === 2 && seedParts(genWorkers[1]!).at(-1)?.done === true && genWorkers[1]!.mirrors.has(plan),
    'het plan kreeg in rust een nieuwe basis bij de nieuwe worker');
  A().updateTask(leafIn(A, 3), { name: 'Na het model' });
  const parts = genWorkers[1]!.mirrorRequests.length;
  await sameAsFullWrite('Ctrl+S na de modelopslag', 'merge', {}, {}, A, reg);
  assert.equal(genWorkers[1]!.mirrorRequests.length, parts, 'de opslag post geen brokken');
  assert.notEqual(deltaOf(genWorkers[1]!.requests.at(-1)).base, null, 'de opslag gaat als verschil');
  stop();
  reg.dispose();
});

await check('een export die achter een andere job wacht terwijl zijn tabblad sluit: geen spiegel van het gesloten tabblad blijft over', async () => {
  const queueWorkers: InProcessWorker[] = [];
  const reg = createIfcSaveWorker({ createWorker: () => { const w = new InProcessWorker('auto'); queueWorkers.push(w); return w; } });
  const app = createAppStoreContext().store;
  const A = () => app.getState();
  A().openAsDocument(generateBenchmarkProject(200), { name: 'eerst.ifc', ref: null });
  const first = A().activeDocumentId;
  const firstInput = buildWriteIFCInput(A(), 'merge');
  A().openAsDocument(generateBenchmarkProject(150), { name: 'gesloten.ifc', ref: null });
  const closed = A().activeDocumentId;
  const closedInput = buildExportIFCInput(A(), 'merge');
  const ahead = reg.compute({ kind: 'writer', input: firstInput }, undefined, first);
  const queued = reg.compute({ kind: 'writer', input: closedInput }, undefined, closed);
  reg.forget(closed);
  const [, output] = await Promise.all([ahead, queued]);
  assert.ok((output.bytes?.byteLength ?? 0) > 0, 'de export rekende gewoon');
  await settle();
  const w = queueWorkers[0]!;
  assert.deepEqual([...w.mirrors.keys()], [first], 'de worker houdt alleen de spiegel van het open tabblad');
  await reg.compute({ kind: 'writer', input: closedInput }, undefined, closed);
  assert.equal(deltaOf(w.requests.at(-1)).base, null, 'de client houdt geen spiegel van het gesloten tabblad');
  reg.dispose();
});

await check('Exporteren → IFC gebruikt de spiegel van het document: geen brokken, de exportvelden als verschil, dezelfde bytes, en Ctrl+S daarna ook als verschil', async () => {
  const exWorkers: InProcessWorker[] = [];
  const idleQueue: (() => void)[] = [];
  const ex = createIfcSaveWorker({
    createWorker: () => { const w = new InProcessWorker('auto'); exWorkers.push(w); return w; }, idle: run => { idleQueue.push(run); },
  });
  const documents: (string | undefined)[] = [];
  const app = createAppStoreContext({ ifcSaveCompute: (job, stop, document) => { documents.push(document); return ex.compute(job, stop, document); } }).store;
  const A = () => app.getState();
  A().openAsDocument(generateBenchmarkProject(2_000), { name: 'export.ifc', ref: null });
  A().runCPM();
  const doc = A().activeDocumentId;
  ex.seed(doc, buildWriteIFCInput(A(), 'merge'));
  while (idleQueue.length) idleQueue.shift()!();
  await waitFor(() => exWorkers[0]!.mirrors.has(doc), 'de basis is af');
  A().updateTask(leafIn(A, 2), { name: 'Voor de export' });
  const w = exWorkers[0]!;
  const fullSize = bytesOf(encodeInputDelta(null, buildExportIFCInput(A(), 'merge'), 1));
  for (const round of [1, 2]) {
    const parts = w.mirrorRequests.length;
    const requests = w.requests.length;
    await A().exportAs('ifc').catch(() => undefined);
    assert.equal(documents.at(-1), doc, `export ${round}: de writer krijgt het document`);
    assert.equal(w.requests.length, requests + 1, `export ${round}: één verzoek`);
    assert.equal(w.mirrorRequests.length, parts, `export ${round}: geen brokken`);
    assert.notEqual(deltaOf(w.requests.at(-1)).base, null, `export ${round}: een verschil tegen de spiegel`);
    assert.ok(bytesOf(w.requests.at(-1)) * 50 < fullSize, `export ${round}: ${bytesOf(w.requests.at(-1))} tegen ${fullSize} bytes`);
  }
  const exportInput = buildExportIFCInput(A(), 'merge');
  reseed(1);
  const full = await computeIfcOutputHere({ kind: 'writer', input: exportInput });
  reseed(1);
  const via = await ex.compute({ kind: 'writer', input: exportInput }, undefined, doc);
  assert.equal(new TextDecoder().decode(via.bytes!), full.content, 'de export via de spiegel: dezelfde bytes als een volledige write');
  A().updateTask(leafIn(A, 3), { name: 'Na de export' });
  await sameAsFullWrite('Ctrl+S na de export', 'merge', {}, {}, A, ex);
  assert.ok(bytesOf(w.requests.at(-1)) < 5_000, `Ctrl+S na de export: ${bytesOf(w.requests.at(-1))} bytes`);
  assert.equal(exWorkers.length, 1, 'steeds dezelfde worker');
  ex.dispose();
});

await check('een eigen veld met een id van meer dan 1 MiB: de sleutel gaat in stukken, koud en na de basis, met dezelfde bytes, en heropenen geeft het veld terug', async () => {
  const fieldId = `veld-${'x'.repeat(1_048_577)}`;
  const keyStore = createAppStoreContext().store;
  keyStore.getState().openAsDocument(generateBenchmarkProject(200), { name: 'veld.ifcx', ref: null });
  const K = () => keyStore.getState();
  const holder = leafIn(K, 1);
  keyStore.setState(s => {
    s.customFieldDefs = [...s.customFieldDefs ?? [], { id: fieldId, name: 'Lang veld', type: 'text' }];
    const task = s.tasks.find(t => t.id === holder)!;
    task.customFields = { ...task.customFields, [fieldId]: 'waarde' };
  });
  for (const seeded of [false, true]) {
    const label = seeded ? 'na de basis' : 'koud';
    const keyWorkers: InProcessWorker[] = [];
    const kc = createIfcSaveWorker({ createWorker: () => { const w = new InProcessWorker('auto'); keyWorkers.push(w); return w; } });
    if (seeded) {
      kc.seed(K().activeDocumentId, buildWriteIFCInput(K(), 'merge'));
      await waitFor(() => keyWorkers[0]!.mirrors.has(K().activeDocumentId), `${label}: de basis is af`);
    }
    K().updateTask(leafIn(K, 2), { name: `Hernoemd ${label}` });
    const text = await sameAsFullWrite(`lang veld-id, ${label}`, 'merge', { format: 'ifcx' }, {}, K, kc);
    const messages = [...keyWorkers[0]!.mirrorRequests, ...keyWorkers[0]!.requests];
    const largest = Math.max(...messages.map(bytesOf));
    assert.ok(largest <= IFC_INPUT_SLICE.bytes, `${label}: het grootste bericht ${largest} bytes`);
    assert.ok(messages.length > 2, `${label}: de sleutel ging in ${messages.length} berichten`);
    const reread = readIfcx(new TextEncoder().encode(text));
    assert.ok(reread.customFieldDefs?.some(def => def.id === fieldId), `${label}: de definitie is terug`);
    assert.equal(reread.tasks.find(task => task.id === holder)?.customFields?.[fieldId], 'waarde', `${label}: de waarde is terug`);
    kc.dispose();
  }
});

await check('een logo van bijna de grens en contactgegevens: koud en na de basis dezelfde bytes, elk bericht binnen de grens, een contactwijziging stuurt het logo niet opnieuw, en heropenen geeft beide terug', async () => {
  const { TINY_PNG, FIXTURE_CONTACT } = await import('./houseStyleFixture');
  const { base64ToBytes, bytesToBase64, logoFromStored, PROJECT_LOGO_MAX_BYTES } = await import('@/utils/houseStyle');
  const { readIFC } = await import('@/services/ifc/ifcReader');
  const head = base64ToBytes(TINY_PNG)!;
  const bytes = new Uint8Array(PROJECT_LOGO_MAX_BYTES - 16);
  bytes.set(head);
  for (let i = head.length; i < bytes.length; i++) bytes[i] = (i * 2_654_435_761) >>> 24;
  const logo = logoFromStored('image/png', bytesToBase64(bytes));
  assert.ok(logo, 'fixture: een geldig logo net onder de grens');
  const logoStore = createAppStoreContext().store;
  logoStore.getState().openAsDocument(generateBenchmarkProject(200), { name: 'huisstijl.ifc', ref: null });
  const L = () => logoStore.getState();
  logoStore.setState(s => { s.project.logo = logo; s.project.contact = FIXTURE_CONTACT; });
  for (const seeded of [false, true]) {
    const label = seeded ? 'na de basis' : 'koud';
    const logoWorkers: InProcessWorker[] = [];
    const lc = createIfcSaveWorker({ createWorker: () => { const w = new InProcessWorker('auto'); logoWorkers.push(w); return w; } });
    if (seeded) {
      lc.seed(L().activeDocumentId, buildWriteIFCInput(L(), 'merge'));
      await waitFor(() => logoWorkers[0]!.mirrors.has(L().activeDocumentId), `${label}: de basis is af`);
    }
    logoStore.setState(s => { s.project.contact = { ...FIXTURE_CONTACT, town: `Delft ${label}` }; });
    const text = await sameAsFullWrite(`logo, ${label}`, 'merge', {}, {}, L, lc);
    const messages = [...logoWorkers[0]!.mirrorRequests, ...logoWorkers[0]!.requests];
    const largest = Math.max(...messages.map(bytesOf));
    assert.ok(largest <= IFC_INPUT_SLICE.bytes, `${label}: het grootste bericht ${largest} bytes`);
    if (seeded) {
      const sent = bytesOf(lastRequestOf(logoWorkers[0]!));
      assert.ok(sent < 20_000, `${label}: de contactwijziging stuurt ${sent} bytes, niet het logo`);
    }
    const reread = readIFC(text);
    assert.equal(reread.project.logo?.data, logo.data, `${label}: het logo is terug`);
    assert.equal(reread.project.contact?.town, `Delft ${label}`, `${label}: het contact is terug`);
    lc.dispose();
  }
});

await check('de overdracht van een groot plan: elke knoop één keer verstuurd, het wegen nauwelijks meer dan één keer, en een opslag vóór de basis is één kopie', async () => {
  const big = createAppStoreContext().store;
  big.getState().openAsDocument(generateBenchmarkProject(10_000), { name: 'plan-10000.ifc', ref: null });
  const input = buildWriteIFCInput(big.getState(), 'merge');
  const nodes = nodesIn({ whole: input });
  let started = performance.now();
  structuredClone(input);
  const oneClone = performance.now() - started;
  started = performance.now();
  const cursor = new ValueCursor({ whole: input });
  let parts = 0;
  while (!cursor.done) { structuredClone(cursor.next(IFC_INPUT_SLICE)); parts++; }
  const streamedClone = performance.now() - started;
  console.log(`  10k: ${parts} brokken, ${streamedClone.toFixed(1)} ms in brokken tegen ${oneClone.toFixed(1)} ms voor één kopie; gewogen ${cursor.weighed}, verstuurd ${cursor.sentNodes} van ${nodes} knopen`);
  assert.ok(parts > 3, `${parts} brokken`);
  assert.ok(cursor.sentNodes <= nodes, 'geen knoop twee keer verstuurd');
  assert.ok(cursor.weighed <= nodes * 1.1 + parts * 2_000, `gewogen ${cursor.weighed} van ${nodes} knopen`);
});

console.log(`\n${passed} OK, ${failed} XX`);
if (failed) process.exit(1);
checkVoltooid();
