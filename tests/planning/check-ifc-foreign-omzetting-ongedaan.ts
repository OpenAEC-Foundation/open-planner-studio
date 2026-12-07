import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MergeNeedsPhase2Error } from '@/services/ifc/foreign/mergeWriter';
import { prepareIfcOutput } from '@/state/prepareIfcOutput';
import { hasForeignContent } from '@/services/ifc/foreign/ifcSource';
import { loadStore, openInStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';

installDeterminism();
const { buildWriteIFCInput } = await loadStore();
const { taskSaveIntent } = await import('@/services/ifc/foreign/mergeEditIntent');
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const enc = new TextEncoder();

let passed = 0, failed = 0;
async function check(name: string, action: () => Promise<void>) {
  try { await action(); passed++; console.log(`OK ${name}`); }
  catch (error) {
    failed++;
    console.error(`XX ${name}: ${(error instanceof Error ? error.message : String(error)).slice(0, 4000)}`);
  }
}

const refusal = (error: unknown) => error instanceof MergeNeedsPhase2Error
  ? `${[...new Set(error.cases.map(c => c.kind))].sort().join(', ')}: ${error.cases.map(c => c.detail).join(' | ').slice(0, 1500)}`
  : String(error);

function withLine(text: string, line: (id: number) => string): string {
  const max = Math.max(...[...text.matchAll(/^#(\d+)=/gm)].map(m => Number(m[1])));
  return text.replace(/ENDSEC;\s*END-ISO/, `${line(max + 1)}\nENDSEC;\nEND-ISO`);
}

const VILLA = 'tests/planning/fixtures/oude-tags/v2026.7.7-urentaak-10-villa-wassenaar.ifc';
const R7 = 'tests/fixtures/ifc-foreign/council/r7sol-vreemd-lid-bij-notitie.ifc';
const BONSAI = 'tests/fixtures/ifc-foreign/bonsai-4d.ifc';
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const r7Old = () => read(R7).replace("IFCLABEL('MINUTES-1')", "IFCLABEL('MINUTES-0')")
  .replace("'2027-03-11T07:00:00','2027-03-17T16:00:00'", "'2027-03-12T07:00:00','2027-03-18T16:00:00'");
const withoutEmptyNotes = (text: string) => text.split('\n').filter(line => !/^#911[012]=/.test(line)).join('\n');
const withEarlyDates = (text: string) => text.replace(/'P5D',('[^']+'),('[^']+'),\$,\$,/g, "'P5D',$1,$2,$1,$2,")
  .replaceAll("'2026-02-07T09:00:00','2026-02-11T17:00:00','2026-02-07T09:00:00','2026-02-11T17:00:00'",
    "'2026-02-07T09:00:00','2026-02-11T17:00:00','2026-02-09T09:00:00','2026-02-13T17:00:00'");

const withoutEarlyDates = (text: string) => [
  ["'2027-03-01T07:00:00','2027-03-05T07:00:00','2027-03-01T07:00:00','2027-03-08T07:00:00',", "'2027-03-01T07:00:00','2027-03-05T07:00:00',$,$,"],
  ["'2027-03-01T07:00:00','2027-03-02T07:00:00','2027-03-04T07:00:00','2027-03-05T07:00:00',", "'2027-03-01T07:00:00','2027-03-02T07:00:00',$,$,"],
].reduce((out, [from, to]) => {
  assert.equal(out.split(from).length, 2, `precies één ${from}`);
  return out.replace(from, to);
}, text);

interface Case { readonly name: string; readonly bytes: () => Uint8Array; readonly conversion: boolean; readonly refusal?: RegExp }
const CASES: readonly Case[] = [
  { name: '2913 villa 0.1 met een tweede IfcApplication', conversion: true,
    bytes: () => enc.encode(withLine(read(VILLA), id => `#${id}=IFCAPPLICATION(#4,'2026','Revit','REVIT');`)) },
  { name: '2914 r7sol met TimeModel MINUTES-0, zonder de lege notitielijst', conversion: true, bytes: () => enc.encode(withoutEmptyNotes(r7Old())) },
  { name: '2914 r7sol met TimeModel MINUTES-0 en de lege notitielijst (knownbug 1101)', conversion: true, bytes: () => enc.encode(r7Old()),
    refusal: /^de merge weigerde: niet-gedragen: IFCPROPERTYSET #9111 \(OPS_TaskNotes\)/ },
  { name: '2905 bonsai-4d met vroege datums: opent al in de modus, dus geen omzettingsstap', conversion: false, bytes: () => enc.encode(withEarlyDates(read(BONSAI))) },
  { name: '2905 bonsai-4d zoals in de repo: geen vastgelegde rekendatums, dus geen omzettingsstap', conversion: false, bytes: () => enc.encode(read(BONSAI)) },
  { name: 'kaal 0.1-bestand', conversion: true, bytes: () => enc.encode(read(VILLA)) },
  { name: 'kaal 0.1-bestand met een verzameltaak en een taak zonder rekendatums', conversion: true, bytes: () => enc.encode(withoutEarlyDates(read(VILLA))) },
];

type Store = Awaited<ReturnType<typeof openInStore>>['store'];
const TIME_KEYS = ['earlyStart', 'earlyFinish', 'lateStart', 'lateFinish', 'totalFloat', 'freeFloat', 'isCritical'] as const;
const shown = (store: Store) => store.getState().tasks.map(t => [t.name, t.status, ...TIME_KEYS.map(k => t.time[k])]);

async function save(store: Store): Promise<Uint8Array> {
  const state = store.getState();
  try {
    const output = await prepareIfcOutput(state, buildWriteIFCInput(state, 'merge'));
    return output.prepared ? output.prepared.bytes : enc.encode(output.content);
  }
  catch (error) { throw new Error(`de merge weigerde: ${refusal(error)}`); }
}

for (const { name, bytes, conversion, refusal: refused } of CASES) {
  await check(`${name}: Ctrl+Z direct na openen en Ctrl+S schrijft een bestand dat zo terugkomt`, async () => {
    const { store } = await openInStore(bytes(), 'bron.ifc');
    const steps = store.getState().historyEvents.filter(e => e.label === 'Omzetting naar minuten');
    store.getState().undo();
    const s = store.getState();
    console.log(`   route: vreemd deel ${hasForeignContent(s.ifcSource)}, bewerking ${s.ifcSource?.opened ? taskSaveIntent(s.ifcSource.opened, buildWriteIFCInput(s, 'merge'))?.kind ?? 'geen bewezen soort' : '-'}`);
    if (refused) {
      const outcome = await save(store).then(() => 'schrijft', (error: unknown) => String(error instanceof Error ? error.message : error));
      assert.match(outcome, refused);
      assert.equal(steps.length, conversion ? 1 : 0, 'de omzettingsstap');
      return;
    }
    const written = await save(store);
    const { store: reopened } = await openInStore(written, 'bron.ifc');
    const r = reopened.getState();
    assert.equal(r.datesAsRecorded, s.datesAsRecorded, 'heropend in dezelfde modus');
    assert.equal(r.minuteModelPending, false, 'heropend zonder open omzetting');
    assert.equal(r.historyEvents.length, 0, 'heropenen maakt geen nieuwe stap');
    assert.deepEqual(shown(reopened), shown(store));
    assert.equal(s.minuteModelPending, false, 'de stand vóór de omzetting is die van het heropende bestand');
    assert.equal(steps.length, conversion ? 1 : 0, 'de omzettingsstap');
    if (conversion) assert.equal(s.datesAsRecorded, true, 'ongedaan: de opgenomen datums');
  });
}

for (const label of ['MINUTES-0', 'MINUTES-9']) {
  await check(`een eigen bestand met TimeModel ${label}: een naamswijziging schrijft MINUTES-1 en komt zo terug`, async () => {
    const text = withoutEmptyNotes(read(R7)).replace("IFCLABEL('MINUTES-1')", `IFCLABEL('${label}')`);
    const { store } = await openInStore(enc.encode(text), 'bron.ifc');
    const task = store.getState().tasks.find(t => !t.childIds.length)!;
    store.getState().updateTask(task.id, { name: `${task.name} (hernoemd)` });
    const written = new TextDecoder().decode(await save(store));
    assert.match(written, /'TimeModel',\$,IFCLABEL\('MINUTES-1'\)/);
    const { store: reopened } = await openInStore(enc.encode(written), 'bron.ifc');
    assert.equal(reopened.getState().historyEvents.length, 0, 'heropenen zet niets meer om');
    assert.deepEqual(shown(reopened), shown(store));
  });
}

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
checkVoltooid();
if (failed) process.exitCode = 1;
