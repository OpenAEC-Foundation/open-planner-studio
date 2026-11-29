import assert from 'node:assert/strict';
import type { InputDelta } from '@/services/ifc/saveWorker/writerInputMirror';
import type { IfcOutput } from '@/state/prepareIfcOutput';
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
const { saveWorkerInput } = await import('@/state/saveWorkerMirror');
const { unrecordedExportFields } = await import('@/state/recordedDatesSelectors');
const { generateBenchmarkProject } = await import('@/services/benchmark/generateProject');

let passed = 0, failed = 0;
async function check(name: string, action: () => void | Promise<void>) {
  try { await action(); passed++; console.log(`OK ${name}`); }
  catch (error) { failed++; console.error(`XX ${name}: ${String(error instanceof Error ? error.stack : error).slice(0, 1500)}`); }
}
const turn = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

type WireRequest = { readonly job?: { readonly kind: string; readonly delta?: InputDelta }; readonly mirror?: InputDelta };
const deltaOf = (request: unknown): InputDelta => {
  const wire = request as WireRequest;
  const delta = wire.mirror ?? wire.job?.delta;
  assert.ok(delta, 'een verzoek met een delta');
  return delta;
};
function sentElements(delta: InputDelta): number {
  return Object.values(delta.changes).reduce((sum, change) => sum
    + ('whole' in change ? 1 : 'list' in change ? change.list.added.length : Object.keys(change.entries.changed).length), 0);
}

await check('lijsten en records: de worker bouwt precies het doel na, met dezelfde volgorde, ook in kleine stappen', () => {
  const a = { id: 'a' }, b = { id: 'b' }, c = { id: 'c' }, d = { id: 'd' };
  const targets: Record<string, unknown>[] = [
    { list: [a, b, c], rec: { x: a, 2: b, y: 1 }, n: 1, u: undefined, m: new Map([['k', [1]]]), bytes: new Uint8Array([1, 2]) },
    { list: [c, a, b], rec: { y: 1, x: a, 2: b }, n: 1, u: undefined, m: new Map([['k', [1]]]), bytes: new Uint8Array([1, 2]) },
    { rec: { x: a, 1: d, z: c }, list: [a, c], n: 2 },
    { list: [a, d, c, d, 'tekst', 0], rec: { z: c, x: { ...a } }, extra: [1, 2, 3], n: 2 },
    { list: [], rec: {}, n: null },
  ];
  for (const budget of [Infinity, 1]) {
    let client = null as ReturnType<typeof encodeInputDelta>['mirrored'] | null;
    let worker = null as ReturnType<typeof applyInputDelta> | null;
    let version = 0;
    for (const [at, target] of targets.entries()) {
      let steps = 0;
      for (;;) {
        const step = encodeInputDelta(client, target, ++version, budget);
        worker = applyInputDelta(worker, structuredClone(step.delta));
        client = step.mirrored;
        steps++;
        if (step.complete) break;
        assert.ok(steps < 20, 'de stappen komen bij het doel');
      }
      const label = `doel ${at + 1}, budget ${budget}`;
      assert.deepEqual(worker.fields, target, label);
      assert.deepEqual(Object.keys(worker.fields), Object.keys(target), `${label}: veldvolgorde`);
      assert.deepEqual(Object.keys(worker.fields.rec as object), Object.keys(target.rec as object), `${label}: sleutelvolgorde`);
      assert.equal(client.fields.list, target.list, `${label}: de spiegel van de client is de lijst zelf`);
      if (budget === 1 && at === 0) assert.ok(steps > 3, `${label}: in ${steps} stappen`);
      assert.equal(encodeInputDelta(client, target, ++version).unchanged, true, `${label}: daarna geen verschil`);
    }
  }
  const base = applyInputDelta(null, encodeInputDelta(null, { list: [a] }, 1).delta);
  assert.throws(() => applyInputDelta(base, { base: 7, version: 8, keys: ['list'], changes: {} }), MirrorMismatchError);
  assert.throws(() => applyInputDelta(null, { base: 1, version: 2, keys: ['list'], changes: {} }), MirrorMismatchError);
  assert.throws(() => applyInputDelta(base, { base: 1, version: 2, keys: ['list'], changes: { list: { list: { from: Int32Array.of(3), added: [] } } } }),
    MirrorMismatchError);
});

await check('de velden die de writer niet laat schrijven zijn per combinatie dezelfde lijst', () => {
  const none = unrecordedExportFields({ start: '2026-03-02', finish: '2026-03-06' });
  assert.equal(unrecordedExportFields({ start: '2026-03-09', finish: '2026-03-13' }), none);
  assert.deepEqual(none, ['lateStart', 'lateFinish', 'totalFloat', 'freeFloat', 'isCritical']);
  const some = unrecordedExportFields({ start: '2026-03-02', finish: '2026-03-06', lateStart: '2026-03-03', isCritical: true });
  assert.deepEqual(some, ['lateFinish', 'totalFloat', 'freeFloat']);
  assert.ok(Object.isFrozen(some));
});

const workers: InProcessWorker[] = [];
const client = createIfcSaveWorker({ createWorker: () => { const w = new InProcessWorker('auto'); workers.push(w); return w; } });
const { store } = createAppStoreContext();
store.getState().openAsDocument(generateBenchmarkProject(200), { name: 'plan-200.ifc', ref: null });
const S = () => store.getState();
const lastRequests = (count: number) => workers.flatMap(w => w.requests).slice(-count);
const lastDelta = () => deltaOf(lastRequests(1)[0]);
const leaf = (index: number) => S().tasks.filter(t => !S().tasks.some(child => child.parentId === t.id))[index]!.id;

async function sameAsFullWrite(label: string, mode: 'merge' | 'planOnly' = 'merge') {
  const input = buildWriteIFCInput(S(), mode);
  reseed(1);
  const full = await computeIfcOutputHere({ kind: 'writer', input });
  const answered = workers.flatMap(w => w.jobs).length;
  reseed(1);
  const via: IfcOutput = await client.compute({ kind: 'writer', input });
  assert.equal(workers.flatMap(w => w.jobs).length, answered + 1, `${label}: de worker rekende`);
  assert.equal(via.content, full.content, `${label}: dezelfde bytes als een volledige write`);
  assert.deepEqual([...via.literalCalendarIds], [...full.literalCalendarIds], `${label}: dezelfde letterlijke kalenders`);
}
async function mirrorSteps(budget: number, most = Infinity) {
  let steps = 0;
  while (steps < most) {
    const input = saveWorkerInput(S());
    assert.ok(input, 'een gewone writer');
    steps++;
    if (await client.mirrorInput(input, budget)) return steps;
  }
  return steps;
}

await check('een reeks bewerkingen via het verschil: na elke stap bytegelijk aan een volledige write', async () => {
  await sameAsFullWrite('eerste opslag');
  assert.equal(lastDelta().base, null, 'de eerste opslag stuurt alles');
  await sameAsFullWrite('zonder wijziging');
  assert.deepEqual(Object.keys(lastDelta().changes), [], 'zonder wijziging een lege delta');

  const renamed = leaf(3);
  S().updateTask(renamed, { name: 'Hernoemd' });
  await sameAsFullWrite('hernoemen');
  const rename = lastDelta();
  const tasks = rename.changes.tasks;
  assert.ok(tasks && 'list' in tasks, 'de taken als lijst');
  assert.equal(tasks.list.added.length, 1, 'alleen de hernoemde taak gaat mee');
  assert.ok(sentElements(rename) <= 3, `hernoemen kopieert ${sentElements(rename)} elementen`);

  S().addTask({ name: 'Nieuw', position: { anchorId: leaf(5), where: 'below' } });
  await sameAsFullWrite('toevoegen');
  S().deleteTask(leaf(8));
  await sameAsFullWrite('verwijderen');
  const moved = leaf(2);
  S().moveTask(moved, null, 0);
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
});

await check('de spiegel in kleine stappen bijhouden: tussenstanden en daarna een Ctrl+S met alleen de bewerking', async () => {
  S().openAsDocument(generateBenchmarkProject(150), { name: 'plan-150.ifc', ref: null });
  assert.equal(await mirrorSteps(25, 2), 2, 'twee stappen, nog niet klaar');
  await sameAsFullWrite('opslaan halverwege de spiegel');
  S().openAsDocument(generateBenchmarkProject(120, { seed: 7 }), { name: 'plan-120.ifc', ref: null });
  S().updateTask(leaf(6), { name: 'Na de spiegel' });
  const steps = await mirrorSteps(25);
  const mirrorRequests = lastRequests(steps).map(deltaOf);
  assert.ok(steps > 2, `${steps} stappen`);
  for (const delta of mirrorRequests) assert.ok(sentElements(delta) <= 25 + Object.keys(delta.changes).length, 'elke stap blijft binnen het budget');
  assert.equal(await client.mirrorInput(saveWorkerInput(S())!, 25), true, 'bijgewerkt');
  const before = workers.flatMap(w => w.requests).length;
  assert.equal(await client.mirrorInput(saveWorkerInput(S())!, 25), true);
  assert.equal(workers.flatMap(w => w.requests).length, before, 'zonder verschil geen bericht');
  await sameAsFullWrite('na de spiegel');
  assert.deepEqual(Object.keys(lastDelta().changes), [], 'Ctrl+S na de spiegel stuurt niets mee');
  S().updateTask(leaf(7), { name: 'Na de spiegel bewerkt' });
  await sameAsFullWrite('bewerkt na de spiegel');
  assert.ok(sentElements(lastDelta()) <= 3, `${sentElements(lastDelta())} elementen`);
});

await check('datums zoals opgenomen: de lijst van verzwegen velden gaat per sleutel, en blijft na een bewerking staan', async () => {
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
  const withheld = lastDelta().changes.withheldTaskTimeFields;
  assert.ok(!withheld || ('entries' in withheld && Object.keys(withheld.entries.changed).length === 0),
    'de verzwegen velden gaan niet opnieuw mee');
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

client.dispose();
console.log(`\n${passed} OK, ${failed} XX`);
if (failed) process.exit(1);
