import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';
import { InProcessWorker } from './inProcessSaveWorker';

const reseed = installDeterminism();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const { readIfcBytesDetailed, readIfcBytes } = await import('@/services/ifc/foreign/ifcBytesRoute');
const { describeIfcEdits } = await import('@/services/ifc/foreign/mergeEditIntent');
const { MERGE_BASELINE_CLOCK, prepareIfcWrite, checkMergeOutput } = await import('@/services/ifc/foreign/mergeWriter');
const { taskNameComparisonSource, writeTaskNameCandidate, preservesTaskNameRanges } =
  await import('@/services/ifc/foreign/mergeTaskNameComparison');
const { ifcObjectSeed } = await import('@/services/ifc/ifcWriter');
const { createIfcSaveWorker } = await import('@/services/ifc/saveWorker/ifcSaveWorker');

const fixedClock = { writtenAt: MERGE_BASELINE_CLOCK, observe: () => {} };
const bytes = new Uint8Array(readFileSync(new URL('../fixtures/ifc-foreign/eigen-plus-model.ifc', import.meta.url)));

reseed(804);
const original = await readIfcBytes(bytes);
const { store } = createAppStoreContext();
store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
store.getState().openAsDocument(original, { name: 'bron.ifc', ref: null });
const initial = store.getState().ifcSource!;
const task = store.getState().tasks.find(item => !item.childIds.length)!;
assert.ok(initial.opened && initial.buildingModel);
store.getState().updateTask(task.id, { name: "Naam met 'quote', komma en \u00e9" });
const warmed = await prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), initial, undefined, undefined, fixedClock);
assert.notEqual(warmed.bytes, initial.bytes);
const { mergePreparation: verified } = await readIfcBytesDetailed(warmed.bytes, {}, { withMergeIndex: true });
assert.ok(verified);
const base = await taskNameComparisonSource(warmed, verified);
assert.ok(base);
assert.equal(await taskNameComparisonSource(warmed, { ...verified, sha256: initial.sha256 }), undefined);
console.log('OK een echte volledig gecontroleerde opslag en heropening leveren het bronbewijs');

const name = "Kort #42); \u6e2c\u8a66 ' \\";
store.getState().updateTask(task.id, { name });
const input = buildWriteIFCInput(store.getState(), 'merge');
const edits = describeIfcEdits(base.source.opened, input);
assert.deepEqual(edits, [{ kind: 'set', path: ['tasks', { id: task.id }, 'name'], value: name }]);
const worker = createIfcSaveWorker({ createWorker: () => new InProcessWorker() });
const receipt = await (async () => {
  try {
    assert.ok(worker.compareMergeIntent);
    return await worker.compareMergeIntent(store.getState().activeDocumentId, base.source.sha256, base.source.opened, input,
      () => ({ source: base.source, verified }));
  } finally { worker.dispose(); }
})();
assert.deepEqual(receipt?.edits, edits);
assert.ok(receipt?.proof);
const candidate = writeTaskNameCandidate(base, receipt.edits, MERGE_BASELINE_CLOCK);
if (candidate.kind !== 'candidate') assert.fail(`Geen kandidaat voor de hernoeming: ${candidate.reason}`);
assert.equal(candidate.rewrites.length, 2);
assert.ok(preservesTaskNameRanges(warmed.bytes, candidate.bytes, candidate.rewrites));
const full = await prepareIfcWrite(input, base.source, undefined, undefined, fixedClock);
const different = candidate.bytes.findIndex((byte, i) => byte !== full.bytes[i]);
const decoder = new TextDecoder();
assert.ok(different === -1 && candidate.bytes.length === full.bytes.length, different < 0
  ? `Verschillende uitvoerlengte: ${candidate.bytes.length} / ${full.bytes.length}`
  : `Eerste byteverschil op ${different}: ${JSON.stringify([
    decoder.decode(candidate.bytes.subarray(different - 55, different + 60)),
    decoder.decode(full.bytes.subarray(different - 55, different + 60)),
  ])}`);
await checkMergeOutput(candidate.bytes, input, base.source);
const reopened = await readIfcBytes(candidate.bytes);
assert.equal(reopened.tasks.find(item => item.id === task.id)?.name, name);
assert.equal(reopened.ifcSource?.stepIds[ifcObjectSeed('task', task.id)], base.source.stepIds[ifcObjectSeed('task', task.id)]);
console.log('OK één bewerkt veld, twee STEP-projecties, identieke bytes en exacte naam en bron-id na heropenen');

const changedCopy = candidate.bytes.slice();
changedCopy[0] ^= 1;
assert.equal(preservesTaskNameRanges(warmed.bytes, changedCopy, candidate.rewrites), false);
assert.equal(preservesTaskNameRanges(warmed.bytes, warmed.bytes, candidate.rewrites), false);
const first = candidate.rewrites[0];
const brokenBoundary = candidate.bytes.slice();
brokenBoundary[first.start + first.bytes.length - 1] = 44;
assert.equal(preservesTaskNameRanges(warmed.bytes, brokenBoundary, candidate.rewrites), false);
await assert.rejects(checkMergeOutput(brokenBoundary, input, base.source));
console.log('OK ontbrekende naamwijziging, beschadigde kopie en gebroken STEP-grens worden gevonden');

store.getState().updateTask(task.id, { description: 'Nog een veld' });
const otherInput = buildWriteIFCInput(store.getState(), 'merge');
assert.deepEqual(writeTaskNameCandidate(base, describeIfcEdits(base.source.opened, otherInput), MERGE_BASELINE_CLOCK),
  { kind: 'existing-writer', reason: 'edit' });
assert.deepEqual(writeTaskNameCandidate(base, edits, MERGE_BASELINE_CLOCK + 1_000),
  { kind: 'existing-writer', reason: 'clock' });
assert.equal((await readIfcBytes((await prepareIfcWrite(otherInput, base.source)).bytes)).tasks
  .find(item => item.id === task.id)?.description, 'Nog een veld');
console.log('OK andere velden en klok blijven op de bestaande bewaakte opslagroute');

checkVoltooid();
