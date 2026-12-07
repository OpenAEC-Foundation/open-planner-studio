import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MergeNeedsPhase2Error } from '@/services/ifc/foreign/mergeWriter';
import { planningDifference, sameWrittenPlanning } from '@/services/ifc/foreign/planningCanon';
import { prepareIfcOutput } from '@/state/prepareIfcOutput';
import type { TaskNote } from '@/types/task';
import { loadStore, openInStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';

installDeterminism();
const { buildWriteIFCInput } = await loadStore();
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const enc = new TextEncoder(), dec = new TextDecoder();
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

let passed = 0, failed = 0;
async function check(name: string, action: () => Promise<void>) {
  try { await action(); passed++; console.log(`OK ${name}`); }
  catch (error) {
    failed++;
    console.error(`XX ${name}: ${(error instanceof Error ? error.message : String(error)).slice(0, 3000)}`);
  }
}

const NOTITIE = 'tests/fixtures/ifc-foreign/council/r7sol-vreemd-lid-bij-notitie.ifc';
const TOEWIJZING = 'tests/fixtures/ifc-foreign/council/r7sol-vreemd-lid-bij-toewijzing.ifc';
const minutes0 = (text: string) => {
  const out = text.replace("IFCLABEL('MINUTES-1')", "IFCLABEL('MINUTES-0')")
    .replace("'2027-03-11T07:00:00','2027-03-17T16:00:00'", "'2027-03-12T07:00:00','2027-03-18T16:00:00'");
  assert.notEqual(out, text);
  return out;
};
const withSpacedList = (text: string) => text.replace("#9110=IFCPROPERTYSINGLEVALUE('Notes',$,IFCTEXT('[]'),$);",
  "#9110=IFCPROPERTYSINGLEVALUE('Notes',$,IFCTEXT('[ ]'),$);");

interface Source { readonly name: string; readonly text: string; readonly foreignMember: boolean; readonly mayRefuseElsewhere?: true }
const withoutList = (text: string) => text.split('\n').filter(line => !/^#911[012]=/.test(line))
  .map(line => line.replace('(#9110,#9100)', '(#9100)')).join('\n');
const SOURCES: readonly Source[] = [
  { name: 'r7sol-vreemd-lid-bij-notitie', text: read(NOTITIE), foreignMember: true },
  { name: 'r7sol-vreemd-lid-bij-toewijzing', text: read(TOEWIJZING), foreignMember: false },
  { name: '2914-patroon: r7sol-vreemd-lid-bij-notitie met TimeModel MINUTES-0', text: minutes0(read(NOTITIE)), foreignMember: true, mayRefuseElsewhere: true },
  { name: 'r7sol-vreemd-lid-bij-toewijzing met een lege lijst in een andere schrijfwijze', text: withSpacedList(read(TOEWIJZING)), foreignMember: false },
];

type Store = Awaited<ReturnType<typeof openInStore>>['store'];
const refusal = (error: unknown) => error instanceof MergeNeedsPhase2Error
  ? `${[...new Set(error.cases.map(c => c.kind))].sort().join(', ')}: ${error.cases.map(c => c.detail).join(' | ').slice(0, 1500)}`
  : String(error);

async function save(store: Store): Promise<string> {
  const state = store.getState();
  try {
    const output = await prepareIfcOutput(state, buildWriteIFCInput(state, 'merge'));
    assert(output.prepared, 'de opslag ging door de merge');
    return dec.decode(output.prepared.bytes);
  } catch (error) {
    throw new Error(`de merge weigerde: ${refusal(error)}`);
  }
}

const lineOf = (text: string, id: number) => text.split('\n').find(line => line.startsWith(`#${id}=`));
const notesLines = (text: string) => text.split('\n').filter(line => line.includes("'OPS_TaskNotes'"));
const relationsTo = (text: string, pset: string) => text.split('\n').filter(line => line.includes('IFCRELDEFINESBYPROPERTIES') && line.endsWith(`,${pset});`));
const notesTask = (store: Store) => {
  const s = store.getState(), id = Object.entries(s.ifcSource!.stepIds).find(([, step]) => step === 52)?.[0] ?? '';
  assert(id.startsWith('task:'), 'de taak met de notitiepset');
  return id.slice('task:'.length);
};
const snapshot = (store: Store) => buildWriteIFCInput(store.getState(), 'merge');

async function refusedElsewhere(source: Source, steps: (store: Store) => void): Promise<string | undefined> {
  const { store } = await openInStore(enc.encode(withoutList(source.text)), 'bron.ifc');
  steps(store);
  return save(store).then(() => undefined, (error: unknown) => (error as Error).message);
}

async function sameRefusal(source: Source, store: Store, steps: (store: Store) => void): Promise<boolean> {
  if (!source.mayRefuseElsewhere) return false;
  const elsewhere = await refusedElsewhere(source, steps);
  if (elsewhere === undefined) return false;
  const here = await save(store).then(() => 'schrijft', (error: unknown) => (error as Error).message);
  assert.equal(here, elsewhere, 'dezelfde weigering als zonder de lege lijst');
  assert.doesNotMatch(here, /#911[012]/, 'de lege lijst is niet de reden');
  return true;
}

async function reopensEqual(store: Store, written: string): Promise<Store> {
  const { store: reopened } = await openInStore(enc.encode(written), 'bron.ifc');
  const a = snapshot(store), b = snapshot(reopened);
  assert(sameWrittenPlanning(a, b), `heropend gelijk: ${planningDifference(a, b)}`);
  return reopened;
}

function keptAsSource(source: string, written: string) {
  for (const id of [9110, 9111, 9112]) assert.equal(lineOf(written, id), lineOf(source, id), `#${id} bytegelijk`);
  assert.deepEqual(notesLines(written), [lineOf(source, 9111)], 'precies één OPS_TaskNotes');
  assert.deepEqual(relationsTo(written, '#9111'), [lineOf(source, 9112)], 'precies één relatie naar de pset');
}

const NOTE: TaskNote = { id: 'n1', text: 'Bouwhek plaatsen', done: false };
const EDITS: readonly { readonly name: string; readonly apply: (store: Store) => void }[] = [
  { name: 'projectbeschrijving', apply: store => store.getState().setProject({ description: 'Lege notitielijst' }) },
  { name: 'taak hernoemen', apply: store => {
    const s = store.getState(), task = s.tasks.find(t => t.childIds.length === 0 && t.id !== notesTask(store))!;
    s.updateTask(task.id, { name: `${task.name} (hernoemd)` });
  } },
  { name: 'de taak met de lege lijst hernoemen', apply: store => {
    const s = store.getState(), id = notesTask(store);
    s.updateTask(id, { name: `${s.tasks.find(t => t.id === id)!.name} (hernoemd)` });
  } },
];

for (const source of SOURCES) {
  for (const edit of EDITS) {
    await check(`${source.name}, ${edit.name}: schrijft met de lege lijst bytegelijk, heropent gelijk`, async () => {
      const { store } = await openInStore(enc.encode(source.text), 'bron.ifc');
      edit.apply(store);
      if (await sameRefusal(source, store, edit.apply)) return;
      const written = await save(store);
      keptAsSource(source.text, written);
      const reopened = await reopensEqual(store, written);
      assert.equal(reopened.getState().tasks.find(t => t.id === notesTask(store))?.notes, undefined, 'geen notities na heropenen');
    });
  }

  await check(`${source.name}: notitie erbij en weer weg in één sessie houdt de bronbytes`, async () => {
    const { store } = await openInStore(enc.encode(source.text), 'bron.ifc');
    const id = notesTask(store);
    const addNote = (s: Store) => s.getState().updateTask(id, { notes: [NOTE] });
    addNote(store);
    if (await sameRefusal(source, store, addNote)) return;
    const withNote = await save(store);
    assert.match(lineOf(withNote, 9110) ?? '', /^#9110=IFCPROPERTYSINGLEVALUE\('Notes',\$,IFCTEXT\('\[\{"id":"n1","text":"Bouwhek plaatsen","done":false\}\]'\),\$\);$/);
    assert.equal(lineOf(withNote, 9111), lineOf(source.text, 9111), 'de pset houdt id, GlobalId en leden');
    assert.equal(lineOf(withNote, 9112), lineOf(source.text, 9112));
    assert.equal(notesLines(withNote).length, 1);
    const reopened = await reopensEqual(store, withNote);
    assert.deepEqual(reopened.getState().tasks.find(t => t.id === id)?.notes, [NOTE]);
    store.getState().updateTask(id, { notes: [] });
    const without = await save(store);
    assert.equal(without, source.text, 'zonder andere wijziging blijven de bronbytes');
    EDITS[1].apply(store);
    const renamed = await save(store);
    assert.notEqual(renamed, source.text, 'de hernoeming schrijft');
    keptAsSource(source.text, renamed);
    await reopensEqual(store, renamed);
  });

  await check(`${source.name}: notitie erbij, opslaan, heropenen, alle notities weg`, async () => {
    const { store } = await openInStore(enc.encode(source.text), 'bron.ifc');
    const id = notesTask(store);
    const addNote = (s: Store) => s.getState().updateTask(id, { notes: [NOTE] });
    addNote(store);
    if (await sameRefusal(source, store, addNote)) return;
    const withNote = await save(store);
    const { store: next } = await openInStore(enc.encode(withNote), 'bron.ifc');
    next.getState().updateTask(id, { notes: [] });
    const without = await save(next);
    assert.equal(without.split('\n').filter(line => line.startsWith("#9110=") || line.includes("'Notes'")).length, 0, 'geen Notes meer');
    if (source.foreignMember) {
      assert.deepEqual(notesLines(without), [lineOf(source.text, 9111)!.replace('(#9110,#9100)', '(#9100)')], 'het vreemde lid blijft in zijn pset');
      assert.equal(lineOf(without, 9100), lineOf(source.text, 9100));
    } else {
      assert.deepEqual(notesLines(without), [], 'de lege pset vervalt');
      assert.deepEqual(relationsTo(without, '#9111'), []);
    }
    const reopened = await reopensEqual(next, without);
    assert.equal(reopened.getState().tasks.find(t => t.id === id)?.notes, undefined);
  });
}

console.log(`${failed === 0 ? 'OK ' : 'XX '} check-ifc-foreign-lege-notities: ${passed} groen, ${failed} rood`);
if (failed === 0) checkVoltooid();
else process.exitCode = 1;
