import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { classify } from '@/services/ifc/foreign/classify';
import { foreignScanFrom } from '@/services/ifc/foreign/foreignScan';
import { readIfcBytesDetailed } from '@/services/ifc/foreign/ifcBytesRoute';
import { scanForeignStep } from '@/services/ifc/foreign/oldOwnHeader';
import { stepIndexDataForComparison } from '@/services/ifc/foreign/stepScanner';
import { IfcParseError } from '@/services/ifc/ifcErrors';
import { ifcObjectSeed } from '@/services/ifc/ifcWriter';
import { checkVoltooid } from './checkKit';
import { fakeScanWorker, fakeScanWorkerStats } from './fakeScanWorker';
import { openingReceiptIndex } from './ifcOpeningScanReceipt';

const read = (file: string) => new Uint8Array(readFileSync(new URL(file, import.meta.url)));
const bytes = read('../fixtures/ifc-foreign/eigen-plus-model.ifc');
const stats = fakeScanWorkerStats();
const { result, openingReceipt } = await readIfcBytesDetailed(bytes, {}, {
  withMergeIndex: true, createWorker: () => fakeScanWorker('ok', stats, true),
  scanIfcForSave: Object.assign(
    async () => { throw new Error('Het openingsbewijs gebruikt de index van de scanworker.'); },
    { release: () => undefined },
  ),
});
const source = result.ifcSource;
assert.ok(source?.buildingModel && openingReceipt);
assert.equal(source.bytes, bytes);
assert.equal(openingReceipt.sha256, createHash('sha256').update(bytes).digest('hex'));
assert.equal(openingReceipt.schemaName, result.project.ifcSchema);
assert.equal(stats.classify, 1);
assert.equal(stats.terminated, 1);
const reused = openingReceiptIndex(source, openingReceipt);
assert.ok(reused);
const fresh = scanForeignStep(bytes);
assert.deepEqual(stepIndexDataForComparison(reused), stepIndexDataForComparison(fresh));
const classification = classify(fresh);
assert.deepEqual(openingReceipt.classification, classification);
assert.deepEqual(openingReceipt.scan, foreignScanFrom(fresh, classification, bytes));

const { selection, chunkIds } = openingReceipt.scan;
const selected = (chunks: Int32Array) => new Set(Array.from(chunks, chunk => chunkIds[chunk]));
const readIds = (kind: string) => new Set(Object.entries(source.stepIds)
  .filter(([seed]) => seed.startsWith(kind + ':')).map(([, id]) => id));
assert.deepEqual(readIds('task'), selected(selection.tasks));
assert.deepEqual(readIds('res'), selected(selection.resources));
assert.deepEqual(readIds('cal'), selected(selection.calendars));
assert.ok([...readIds('seq')].every(id => selected(selection.sequences).has(id)));
assert.equal(source.stepIds[ifcObjectSeed('wp', result.project.id)], chunkIds[selection.workPlan]);
assert.equal(source.stepIds[ifcObjectSeed('ws', result.project.id)], chunkIds[selection.liveSchedule]);
console.log('OK een openingsscan levert dezelfde bytes, indeling en leesselectie, met dezelfde hash en hetzelfde schema');

const changed = bytes.slice();
changed[changed.length - 1] ^= 1;
assert.equal(openingReceiptIndex({ ...source, bytes: changed }, openingReceipt), undefined);
assert.equal(openingReceiptIndex(source, { ...openingReceipt, sha256: '0'.repeat(64) }), undefined);
assert.equal(openingReceiptIndex(source, { ...openingReceipt, schemaName: 'IFC2X3' }), undefined);
const classes = openingReceipt.classification.classes.slice();
classes[selection.tasks[0]] = 4;
assert.equal(openingReceiptIndex(source, { ...openingReceipt, classification: { ...classification, classes } }), undefined);
await assert.rejects(readIfcBytesDetailed(bytes, {}, {
  withMergeIndex: true, createWorker: () => fakeScanWorker('vals-werkschema', undefined, true),
}), error => error instanceof IfcParseError && error.reason === 'building-model');
console.log('OK afwijkende bronbytes, hash, schema, indeling en leesselectie leveren geen herbruikbaar openingsbewijs');

const ordinary = read('../../public/examples/03-kantoorgebouw-zuidas.ifc');
assert.equal((await readIfcBytesDetailed(ordinary, {}, { withMergeIndex: true })).openingReceipt, undefined);
assert.equal((await readIfcBytesDetailed(bytes)).openingReceipt, undefined);
console.log('OK gewoon IFC en openen zonder aanvraag leveren geen uitgebreide openingsindex');
checkVoltooid();
