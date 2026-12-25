import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readIfcx, writeIfcx, type IfcxImportResult } from '@/services/ifc/ifcx';
import { readOwnPartOfIfcx } from '@/services/ifc/ifcx/ifcxReader';
import { linkedElements } from '@/services/ifc/ifcx/linkedElements';
import { ATTRIBUTE, LATEST_PROFILE_VERSION } from '@/services/ifc/ifcx/profile';
import { SCHEMA_IMPORT } from '@/services/ifc/ifcx/schemaImport';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { ifcxImportNotice } from '@/state/ifcxGuard';
import { taskElementLinks } from '@/state/taskElementLinks';
import { CLOCK, documentOf, encode, modelDifferences } from './ifcxProof';
import { openInStore } from './ifcAppRoute';
import { checkVoltooid } from './checkKit';

const fixtures = join(import.meta.dirname, '../fixtures/ifcx');
const bytes = (name: string) => new Uint8Array(readFileSync(join(fixtures, name)));
type Store = Awaited<ReturnType<typeof openInStore>>['store'];
const saved = (store: Store) => {
  const state = store.getState();
  return writeIfcx({ ...buildWriteIFCInput(state, 'planOnly'), ...state.ifcxReferences }, CLOCK);
};
const nodesWith = (text: string, attribute: string) => documentOf(text).data.filter(entry => attribute in entry.attributes)
  .map(entry => [entry.path, entry.attributes[attribute]]);
const valuesOf = (text: string, attribute: string) => nodesWith(text, attribute).map(([, value]) => value);
const withoutReferences = ({ elementLinks: _links, work: _work, workReferences: _references, ...planning }: IfcxImportResult) => planning;

const older = bytes('eigen/planning-met-model.ifcx');
const before = readIfcx(older);
const olderDocument = documentOf(new TextDecoder().decode(older));
assert.deepEqual(olderDocument.imports, []);
const converted = writeIfcx(before, CLOCK);
const after = readIfcx(encode(converted));
assert.deepEqual(modelDifferences(withoutReferences(before), withoutReferences(after)), []);
assert.deepEqual(linkedElements(after), before.elementLinks);
assert.deepEqual(documentOf(converted).imports, [SCHEMA_IMPORT]);
assert.deepEqual(nodesWith(converted, ATTRIBUTE.links), []);
const [[workPath, onlyWork], ...otherWork] = nodesWith(converted, ATTRIBUTE.work);
assert.deepEqual(otherWork, [], 'alleen een taak met bouwdelen krijgt een werkknoop');
assert.deepEqual(onlyWork, { name: before.tasks[0].name, elements: ['e671b834-a918-42c4-9901-000000000001', '/gevel/Raam-02'] });
assert.deepEqual(valuesOf(converted, ATTRIBUTE.workReference), [[{ work: workPath }]]);
assert.equal(writeIfcx(before, CLOCK), converted);
assert.equal(writeIfcx(after, CLOCK), converted);
const plain = writeIfcx({ ...before, elementLinks: undefined }, CLOCK);
assert.ok(!plain.includes(ATTRIBUTE.work), 'zonder bouwdelen geen werk');

const otherImports = [{ uri: 'urn:voorbeeld:gevel', integrity: 'x' }, { uri: 'https://voorbeeld.test/onbekend.ifcx' }];
const imported = documentOf(plain);
const olderSchema = { uri: SCHEMA_IMPORT.uri.replace(/v[\d.]+\//, 'v2026.52.0/') };
const importsText = (imports: unknown[]) => `"imports": ${JSON.stringify(imports, null, 2).replace(/\n/g, '\n  ')},`;
for (const imports of [[...otherImports, olderSchema], [olderSchema], otherImports, []]) {
  const others = imports.filter(entry => entry !== olderSchema);
  const read = readIfcx(encode(plain.replace(importsText(imported.imports), importsText(imports))));
  assert.deepEqual(read.otherImports ?? [], others);
  const again = writeIfcx(read, CLOCK);
  assert.deepEqual(documentOf(again).imports, [SCHEMA_IMPORT, ...others]);
  assert.deepEqual(readIfcx(encode(again)).otherImports ?? [], others);
}
const withOtherImport = plain.replace(importsText(imported.imports), importsText(otherImports));
const { store: importing } = await openInStore(encode(withOtherImport), 'eigen.ifcx');
assert.deepEqual(documentOf(saved(importing)).imports, [SCHEMA_IMPORT, ...otherImports]);
const { store: withForeignImport } = await openInStore(encode(JSON.stringify({
  ...JSON.parse(new TextDecoder().decode(bytes('planningsimport/gevel.ifcx'))), imports: otherImports,
})), 'gevel.ifcx');
assert.deepEqual(documentOf(saved(withForeignImport)).imports, [SCHEMA_IMPORT, ...otherImports]);

const piling = JSON.parse(new TextDecoder().decode(bytes('planningsimport/heiwerk.ifcx')));
const sourceWork = [...piling.data].flatMap(entry => entry.attributes[ATTRIBUTE.work] ? [[entry.path, entry.attributes[ATTRIBUTE.work]]] : []);
const part = (...elements: string[]) => [{ work: 'werk-heien', elements }];
const first = part('paal-01', 'paal-02', 'paal-03'), second = part('paal-04', 'paal-05', 'paal-06');
const { store } = await openInStore(bytes('planningsimport/heiwerk.ifcx'), 'heiwerk.ifcx');
const state = () => store.getState();
const [one, two] = state().tasks.map(task => task.id);
assert.deepEqual(nodesWith(saved(store), ATTRIBUTE.work), sourceWork);
assert.deepEqual(valuesOf(saved(store), ATTRIBUTE.workReference), [first, second]);
assert.deepEqual(taskElementLinks(state(), one)?.map(link => [link.target, link.found]), first[0].elements.map(path => [path, true]));

state().updateTask(one, { name: 'Heien, eerste ploeg' });
state().selectTask(one);
state().copyTasks();
const [copy] = state().pasteTasks();
assert.deepEqual(valuesOf(saved(store), ATTRIBUTE.workReference), [first, second, first]);
assert.deepEqual(taskElementLinks(state(), copy), taskElementLinks(state(), one), 'de kopie kent dezelfde gevonden bouwdelen');
state().undo();
assert.deepEqual(valuesOf(saved(store), ATTRIBUTE.workReference), [first, second]);
state().redo();
state().deleteTask(two);
assert.deepEqual(valuesOf(saved(store), ATTRIBUTE.workReference), [first, first]);
assert.deepEqual(nodesWith(saved(store), ATTRIBUTE.work), sourceWork, 'gedeeld werk blijft als een taak vervalt');
state().undo();
const edited = saved(store);
assert.deepEqual(valuesOf(edited, ATTRIBUTE.workReference), [first, second, first]);
assert.equal(documentOf(edited).data[0].attributes[ATTRIBUTE.oneFactDocument].formatVersion, LATEST_PROFILE_VERSION);

const { store: reopened } = await openInStore(encode(edited), 'planning.ifcx');
assert.equal(saved(reopened), edited);
state().copyTasks([one]);
reopened.setState({ taskClipboard: state().taskClipboard });
reopened.getState().pasteTasks();
assert.deepEqual(valuesOf(saved(reopened), ATTRIBUTE.workReference), [first, second, first, first], 'zelfde model: de verwijzing gaat mee');
importing.setState({ taskClipboard: state().taskClipboard });
importing.getState().pasteTasks();
assert.deepEqual(valuesOf(saved(importing), ATTRIBUTE.workReference), [], 'ander model: geen verwijzing naar bouwdelen die er niet zijn');

const { modelSource: _source, sourcePaths: _paths, ...withoutSource } = before;
const versionWith = async (...elements: string[]) => (await openInStore(encode(writeIfcx({
  ...withoutSource, elementLinks: new Map([[before.tasks[0].id, elements.map(target => ({ direction: 'output' as const, target, found: false }))]]),
}, CLOCK)), 'versie.ifcx')).store;
const [firstVersion, secondVersion] = [await versionWith('wand-a'), await versionWith('wand-b')];
firstVersion.getState().copyTasks([before.tasks[0].id]);
secondVersion.setState({ taskClipboard: firstVersion.getState().taskClipboard });
const pastedTwice = [...secondVersion.getState().pasteTasks(), ...secondVersion.getState().pasteTasks()];
const targetsOf = (id: string) => taskElementLinks(secondVersion.getState(), id)?.map(link => link.target);
assert.deepEqual([before.tasks[0].id, ...pastedTwice].map(targetsOf), [['wand-b'], ['wand-a'], ['wand-a']], 'andere versie: de kopie houdt haar eigen bouwdelen');
assert.deepEqual(valuesOf(saved(secondVersion), ATTRIBUTE.work).length, 2);

const damaged = structuredClone(piling);
const attributesAt = (path: string) => damaged.data.find((entry: { path: string }) => entry.path === path).attributes;
attributesAt('werk-leveren')[ATTRIBUTE.work] = { elements: 5 };
attributesAt('taak-heien-1')[ATTRIBUTE.work] = { name: 'Taak en werk op een pad', elements: ['paal-01'] };
attributesAt('taak-heien-2')[ATTRIBUTE.workReference][0].share = 0.5;
damaged.header.openaecSchema = '2026.52.0';
const { store: mixed, result } = await openInStore(encode(JSON.stringify(damaged)), 'heiwerk.ifcx').then(async opened => {
  const { openIfcx } = await import('@/services/ifc/ifcxOpen');
  const result = await openIfcx(encode(JSON.stringify(damaged)), 'heiwerk.ifcx');
  if ('results' in result) throw new Error('heiwerk.ifcx opende als meer planningen');
  return { ...opened, result };
});
assert.deepEqual(result.ifcxImport?.leftBehind.attributes, [{ attribute: ATTRIBUTE.work, count: 1 }]);
assert.deepEqual(result.ifcxImport?.leftBehind.fields, [{ attribute: ATTRIBUTE.workReference, field: '[].share', count: 1 }]);
assert.ok(ifcxImportNotice('heiwerk.ifcx', result.ifcxImport!).detailLines?.some(line => line.messageKey === 'ifcx.import.schemaVersions'));
const both = saved(mixed);
const bothRead = readOwnPartOfIfcx(both).planning;
assert.deepEqual(bothRead.work?.get('taak-heien-1'), { name: 'Taak en werk op een pad', elements: ['paal-01'] });
assert.equal(writeIfcx(bothRead, CLOCK), both);

console.log('Gedeeld werk en imports: oude bestanden, delen, kopiëren, ongedaan maken en opslaan geslaagd');
checkVoltooid();
