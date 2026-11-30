import assert from 'node:assert/strict';
import { serialize } from 'node:v8';
import type { InputDelta, MirroredInput } from '@/services/ifc/saveWorker/writerInputMirror';
import type { IfcOutput, IfcSaveJob } from '@/state/prepareIfcOutput';
import type { IFCWriteInput } from '@/state/ifcSaveInput';
import { installDeterminism } from './ifcPariteitKern';
import { loadStore } from './ifcAppRoute';
import { InProcessWorker } from './inProcessSaveWorker';

const reseed = installDeterminism();
await loadStore();
const { computeIfcOutputHere } = await import('@/state/prepareIfcOutput');
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');
const { encodeInputDelta, applyInputDelta, MirrorMismatchError } = await import('@/services/ifc/saveWorker/writerInputMirror');
const { createAppStoreContext } = await import('@/state/appStoreFactory');
const { buildWriteIFCInput } = await import('@/state/ifcSaveInput');
const { unrecordedExportFields } = await import('@/state/recordedDatesSelectors');
const { generateBenchmarkProject } = await import('@/services/benchmark/generateProject');

let passed = 0, failed = 0;
async function check(name: string, action: () => void | Promise<void>) {
  try { await action(); passed++; console.log(`OK ${name}`); }
  catch (error) { failed++; console.error(`XX ${name}: ${String(error instanceof Error ? error.stack : error).slice(0, 1500)}`); }
}
const turn = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const bytesOf = (value: unknown) => serialize(value).byteLength;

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

const workers: InProcessWorker[] = [];
let createdWorkers = 0;
const client = createIfcSaveWorker({ createWorker: () => { createdWorkers++; const w = new InProcessWorker('auto'); workers.push(w); return w; } });
const { store } = createAppStoreContext();
store.getState().openAsDocument(generateBenchmarkProject(200), { name: 'plan-200.ifc', ref: null });
const S = () => store.getState();
const lastRequests = (count: number) => workers.flatMap(w => w.requests).slice(-count);
const lastDelta = () => deltaOf(lastRequests(1)[0]);
const leaf = (index: number) => S().tasks.filter(t => !S().tasks.some(child => child.parentId === t.id))[index]!.id;

async function sameAsFullWrite(label: string, mode: 'merge' | 'planOnly' = 'merge', extra: Partial<IfcSaveJob> = {}, more: object = {}) {
  const input = { ...buildWriteIFCInput(S(), mode), ...more } as IFCWriteInput;
  const job = { kind: 'writer', input, ...extra } as IfcSaveJob;
  reseed(1);
  const full = await computeIfcOutputHere(job);
  reseed(1);
  const via: IfcOutput = await client.compute(job);
  assert.ok(via.bytes, `${label}: de worker rekende`);
  assert.equal(new TextDecoder().decode(via.bytes), full.content, `${label}: dezelfde bytes als een volledige write`);
  assert.deepEqual([...via.literalCalendarIds], [...full.literalCalendarIds], `${label}: dezelfde letterlijke kalenders`);
  return full.content ?? '';
}

await check('warm houden: de worker start vóór de eerste opslag, en die opslag rekent erin', async () => {
  client.warm();
  assert.equal(createdWorkers, 1, 'een worker voor de eerste opslag');
  client.warm();
  assert.equal(createdWorkers, 1, 'nog eens warm houden start geen tweede');
  await sameAsFullWrite('eerste opslag');
  assert.equal(createdWorkers, 1, 'de eerste opslag gebruikte de warme worker');
  assert.equal(workers[0]!.requests.length, 1);
  assert.equal(lastDelta().base, null, 'de eerste opslag stuurt alles');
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
  workers.at(-1)!.mirror.current = null;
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

await check('een fout van de writer: de volgende opslag stuurt alles', async () => {
  store.setState(s => {
    s.calendar.workTime = { byWeekday: { 1: [{ start: Number.NaN, end: 960 }], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] } };
  });
  const input = buildWriteIFCInput(S(), 'merge');
  reseed(1);
  const full = await computeIfcOutputHere({ kind: 'writer', input }).then(() => null, (error: unknown) => error);
  reseed(1);
  const via = await client.compute({ kind: 'writer', input }).then(() => null, (error: unknown) => error);
  assert.ok(full instanceof Error && via instanceof Error && via.name === full.name, `dezelfde fout (${String(full)})`);
  store.setState(s => { delete s.calendar.workTime; });
  await sameAsFullWrite('na de fout');
  assert.equal(lastDelta().base, null, 'na een fout de volledige invoer');
});

await check('warm houden na dispose of zonder workers doet niets', () => {
  client.dispose();
  const before = createdWorkers;
  client.warm();
  assert.equal(createdWorkers, before, 'na dispose geen worker');
  let asked = 0;
  const none = createIfcSaveWorker({ createWorker: () => { asked++; return null; } });
  none.warm();
  none.warm();
  assert.equal(asked, 1, 'zonder workers één poging');
  none.dispose();
});

console.log(`\n${passed} OK, ${failed} XX`);
if (failed) process.exit(1);
