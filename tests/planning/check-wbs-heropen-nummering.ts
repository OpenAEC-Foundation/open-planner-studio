import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareIfcWrite } from '@/services/ifc/foreign/mergeWriter';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { readIFC } from '@/services/ifc/ifcReader';
import { readIfcx, writeIfcx } from '@/services/ifc/ifcx';
import { buildExportIFCInput } from '@/state/ifcSaveInput';
import { flattenOrder } from '@/utils/wbs';
import { checkVoltooid } from './checkKit';
import { cloneDomain, openForeign } from './ifcMergeKern';
import { loadStore, openInStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';

installDeterminism();
await loadStore();
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const FIXTURE = encode(readFileSync(join(root, 'tests/fixtures/ifc-foreign/twee-werkplannen.ifc'), 'utf8'));

let passed = 0, failed = 0;
async function check(label: string, run: () => Promise<void> | void) {
  try { await run(); passed++; console.log(`OK ${label}`); }
  catch (error) { failed++; console.error(`XX ${label}`, error); }
}

type Opened = Awaited<ReturnType<typeof openInStore>>;
const codesOf = (opened: Opened) => flattenOrder(opened.store.getState().tasks).map(t => t.wbsCode);
const deleteCode9 = (opened: Opened) => {
  const st = opened.store.getState();
  const task = st.tasks.find(t => t.wbsCode === '9');
  assert(task, 'de bron heeft een taak met code 9');
  st.deleteTask(task.id);
};
const mergeSave = (opened: Opened) =>
  prepareIfcWrite(cloneDomain(opened.snapshot(opened.store)), opened.store.getState().ifcSource!);

await check('openen van de bron: code 9 houdt de vlag leeg', async () => {
  const opened = await openInStore(FIXTURE);
  assert.equal(opened.store.getState().project.wbsAutoNumber, undefined);
  assert.deepEqual(codesOf(opened), ['1', '1.1', '1.2', '9']);
});

await check('merge-opslaan zonder bewerking: de bron zonder vlag blijft zonder vlag', async () => {
  const opened = await openInStore(FIXTURE);
  const prepared = await mergeSave(opened);
  assert.equal(prepared.foreignChanges, undefined);
  assert(!decode(prepared.bytes).includes("'wbsAutoNumber'"), 'geen wbsAutoNumber in de uitvoer');
  assert.equal((await openForeign(prepared.bytes)).project.wbsAutoNumber, undefined);
});

await check('code 9 wissen + merge-opslaan: de uitvoer draagt wbsAutoNumber false', async () => {
  const opened = await openInStore(FIXTURE);
  deleteCode9(opened);
  assert.deepEqual(codesOf(opened), ['1', '1.1', '1.2']);
  const prepared = await mergeSave(opened);
  assert.match(decode(prepared.bytes), /'wbsAutoNumber',\$,IFCBOOLEAN\(\.F\.\)/);
  assert.equal((await openForeign(prepared.bytes)).project.wbsAutoNumber, false);
});

await check('heropenen van die merge: de vlag blijft uit en een strukturele bewerking hernummert niet', async () => {
  const opened = await openInStore(FIXTURE);
  deleteCode9(opened);
  const prepared = await mergeSave(opened);
  const reopened = await openInStore(prepared.bytes);
  assert.equal(reopened.store.getState().project.wbsAutoNumber, false);
  assert.deepEqual(codesOf(reopened), ['1', '1.1', '1.2']);
  const st = reopened.store.getState();
  const wandB = st.tasks.find(t => t.name === 'Wand B bouwen');
  assert(wandB, 'Wand B bouwen staat er nog');
  st.addTask({ name: 'Nieuw', position: { anchorId: wandB.id, where: 'above' } });
  const codes = new Map(flattenOrder(reopened.store.getState().tasks).map(t => [t.name, t.wbsCode]));
  assert.deepEqual([codes.get('Ruwbouw'), codes.get('Wand A bouwen'), codes.get('Wand B bouwen')], ['1', '1.1', '1.2']);
});

await check('tweede merge-opslag na heropenen zonder bewerking is byte-gelijk', async () => {
  const opened = await openInStore(FIXTURE);
  deleteCode9(opened);
  const prepared = await mergeSave(opened);
  const reopened = await openInStore(prepared.bytes);
  const again = await mergeSave(reopened);
  assert.deepEqual(again.bytes, prepared.bytes);
});

await check('plain writer (buildExportIFCInput + writeIFC): na het wissen van code 9 schrijft de export false', async () => {
  const opened = await openInStore(FIXTURE);
  deleteCode9(opened);
  const text = writeIFC(buildExportIFCInput(opened.store.getState(), 'planOnly'));
  assert.equal(readIFC(text).project.wbsAutoNumber, false);
  const reopened = await openInStore(encode(text));
  assert.equal(reopened.store.getState().project.wbsAutoNumber, false);
  assert.deepEqual(codesOf(reopened), ['1', '1.1', '1.2']);
});

await check('IFCX-opslag: na het wissen van code 9 schrijft writeIfcx false en readIfcx leest false', async () => {
  const opened = await openInStore(FIXTURE);
  deleteCode9(opened);
  const text = writeIfcx(buildExportIFCInput(opened.store.getState(), 'merge'));
  assert.equal(readIfcx(encode(text)).project.wbsAutoNumber, false);
});

await check('een bron zonder vlag waarvan de codes wel matchen, opent nog steeds met vlag true', async () => {
  const opened = await openInStore(FIXTURE);
  deleteCode9(opened);
  const text = writeIFC(buildExportIFCInput(opened.store.getState(), 'planOnly'));
  const zonderVlag = text.replace("'wbsAutoNumber'", "'OnleesbareVlag'");
  assert.equal(readIFC(zonderVlag).project.wbsAutoNumber, undefined);
  const reopened = await openInStore(encode(zonderVlag));
  assert.equal(reopened.store.getState().project.wbsAutoNumber, true);
});

console.log(`WBS-nummering na wissen + opslaan + heropenen: ${passed} geslaagd, ${failed} mislukt.`);
if (failed) process.exitCode = 1;
else checkVoltooid();
