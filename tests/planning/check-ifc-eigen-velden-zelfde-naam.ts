import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadStore, openInStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { cloneDomain } from './ifcMergeKern';
import { checkVoltooid } from './checkKit';
import type { IfcEdit } from '@/services/ifc/foreign/mergeEditIntent';

const reseed = installDeterminism();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const { writeIFC } = await import('@/services/ifc/ifcWriter');
const { readIFC } = await import('@/services/ifc/ifcReader');
const { prepareIfcWrite } = await import('@/services/ifc/foreign/mergeWriter');
const { readIfcBytes, readIfcBytesDetailed } = await import('@/services/ifc/foreign/ifcBytesRoute');
const { describeIfcEdits } = await import('@/services/ifc/foreign/mergeEditIntent');
const { taskNameComparisonSource, writeTaskNameCandidate } = await import('./ifcTaskNameComparison');

let passed = 0, failed = 0;
async function check(label: string, run: () => Promise<void> | void) {
  try { await run(); passed++; console.log(`OK ${label}`); }
  catch (error) { failed++; console.error(`XX ${label}`, error); }
}

const encode = (content: string) => new TextEncoder().encode(content);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const PLAIN = readFileSync(new URL('../../public/examples/10-villa-wassenaar.ifc', import.meta.url), 'utf8');
const FOREIGN = new Uint8Array(readFileSync(new URL('../fixtures/ifc-foreign/eigen-plus-model.ifc', import.meta.url)));

type Fields = { name: string; value: string | undefined }[];
type Domain = { customFieldDefs?: { id: string; name: string }[]; tasks: { id: string; customFields?: Record<string, unknown> }[] };
const fieldsOf = (d: Domain, taskId: string): Fields =>
  (d.customFieldDefs ?? []).map(def => ({ name: def.name, value: d.tasks.find(t => t.id === taskId)?.customFields?.[def.id] as string | undefined }));

type Store = ReturnType<typeof createAppStoreContext>['store'];
async function openForeign(bytes: Uint8Array): Promise<Store> {
  const { store } = createAppStoreContext();
  store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
  store.getState().openAsDocument(await readIfcBytes(bytes), { name: 'plan.ifc', ref: null });
  return store;
}
function addFields(store: Store, fields: readonly [string, string | undefined][]): string {
  const task = store.getState().tasks.find(t => t.childIds.length === 0)!;
  for (const [name, value] of fields) {
    const id = store.getState().addCustomField(name, 'text');
    if (value !== undefined) store.getState().setTaskCustomField(task.id, id, value);
  }
  return task.id;
}
const want = (fields: readonly [string, string | undefined][]): Fields => fields.map(([name, value]) => ({ name, value }));

const psetsOf = (content: string, pset: string) => {
  const lines = new Map([...content.matchAll(/^#(\d+)=(.*);$/gm)].map(m => [m[1], m[2]]));
  const nameOf = (line: string) => (line.startsWith('IFCSIMPLEPROPERTYTEMPLATE(')
    ? /^\w+\('[^']*',#\d+,'((?:[^']|'')*)'/.exec(line)
    : /^\w+\('((?:[^']|'')*)'/.exec(line))?.[1];
  return [...lines.values()]
    .filter(line => /^IFCPROPERTYSET(TEMPLATE)?\(/.test(line) && line.includes(`'${pset}'`))
    .map(line => [...(/\(([#\d,]+)\)\)?$/.exec(line)?.[1] ?? '').matchAll(/#(\d+)/g)].map(m => nameOf(lines.get(m[1]) ?? '')));
};
const uniqueNamesPerSet = (content: string) => {
  for (const names of psetsOf(content, 'OPS_CustomFields')) {
    assert.equal(new Set(names).size, names.length, `elke property en elk template in een set heeft een eigen naam: ${JSON.stringify(names)}`);
  }
};

const CASES: { label: string; fields: [string, string | undefined][] }[] = [
  { label: 'twee tekstvelden Fase met Eerste en Tweede', fields: [['Fase', 'Eerste'], ['Fase', 'Tweede']] },
  { label: 'drie velden Fase en een veld dat letterlijk Fase (2) heet', fields: [['Fase', 'Een'], ['Fase (2)', 'Echt twee'], ['Fase', 'Drie'], ['Fase', 'Vier']] },
  { label: 'twee velden Fase waarvan alleen het eerste een waarde heeft', fields: [['Fase', 'Alleen eerste'], ['Fase', undefined]] },
];

for (const { label, fields } of CASES) {
  await check(`flags uit, gewone IFC-opslag: ${label} blijven na opslaan en heropenen op hun eigen veld`, async () => {
    const opened = await openInStore(encode(PLAIN), 'plan.ifc', { ifcForeignContent: false });
    const taskId = addFields(opened.store, fields);
    assert.equal(opened.store.getState().ifcSource ?? undefined, undefined);
    const saved = writeIFC(cloneDomain(opened.snapshot(opened.store)));
    for (const foreign of [false, true]) {
      const back = await openInStore(encode(saved), 'plan.ifc', { ifcForeignContent: foreign });
      assert.deepEqual(fieldsOf(back.store.getState(), taskId).slice(-fields.length), want(fields), `heropend met de flag ${foreign ? 'aan' : 'uit'}`);
      const again = writeIFC(cloneDomain(back.snapshot(back.store)));
      assert.deepEqual(fieldsOf(readIFC(again), taskId).slice(-fields.length), want(fields), 'een tweede opslag houdt ze ook');
    }
    uniqueNamesPerSet(saved);
  });

  await check(`flags aan, bewaakte opslag met een gebouwmodel: ${label} blijven na opslaan, een wijziging en heropenen op hun eigen veld`, async () => {
    reseed(804);
    const opened = await openForeign(FOREIGN);
    const source = opened.getState().ifcSource;
    assert.ok(source?.buildingModel, 'het bestand heeft een gebouwmodel en gaat door de merge');
    const taskId = addFields(opened, fields);
    const first = await prepareIfcWrite(buildWriteIFCInput(opened.getState(), 'merge'), source);
    const reopened = await readIfcBytes(first.bytes);
    assert.deepEqual(fieldsOf(reopened, taskId).slice(-fields.length), want(fields), 'na de eerste opslag');
    uniqueNamesPerSet(decode(first.bytes));

    const store = await openForeign(first.bytes);
    const defs = store.getState().customFieldDefs.slice(-fields.length);
    store.getState().setTaskCustomField(taskId, defs[0].id, 'Gewijzigd');
    const changed: [string, string | undefined][] = fields.map(([name, value], i) => [name, i === 0 ? 'Gewijzigd' : value]);
    const second = await prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), store.getState().ifcSource!);
    uniqueNamesPerSet(decode(second.bytes));
    assert.deepEqual(fieldsOf(await readIfcBytes(second.bytes), taskId).slice(-fields.length), want(changed), 'na een wijziging en een tweede opslag');
  });
}

await check('flags aan, bewezen opslag: een hernoemde taak houdt Eerste en Tweede op hun eigen veld Fase', async () => {
  reseed(804);
  const fields: [string, string][] = [['Fase', 'Eerste'], ['Fase', 'Tweede']];
  const store = await openForeign(FOREIGN);
  const taskId = addFields(store, fields);
  const warmed = await prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), store.getState().ifcSource!);
  const { openingReceipt } = await readIfcBytesDetailed(warmed.bytes, {}, { withMergeIndex: true });
  assert.ok(openingReceipt);
  const base = await taskNameComparisonSource(warmed, openingReceipt);
  assert.ok(base, 'de bewaakte opslag levert het bronbewijs');
  store.getState().updateTask(taskId, { name: 'Hernoemd' });
  const input = buildWriteIFCInput(store.getState(), 'merge');
  const edits: readonly IfcEdit[] = [{ kind: 'set', path: ['tasks', { id: taskId }, 'name'], value: 'Hernoemd' }];
  assert.deepEqual(describeIfcEdits(base.source.opened, input), edits);
  const candidate = writeTaskNameCandidate(base, edits, Date.now());
  if (candidate.kind !== 'candidate') assert.fail(`geen bewezen kandidaat: ${candidate.reason}`);
  const back = await readIfcBytes(candidate.bytes);
  assert.equal(back.tasks.find(t => t.id === taskId)?.name, 'Hernoemd');
  assert.deepEqual(fieldsOf(back, taskId).slice(-2), want(fields));
});

await check('flags aan, bewaakte opslag: een vreemd sjabloon in OPS_CustomFields met de geschreven naam Fase (2) vervalt, en de twee velden Fase houden hun waarde', async () => {
  reseed(804);
  const opened = await openForeign(FOREIGN);
  addFields(opened, [['Meetveld', 'm']]);
  const first = decode((await prepareIfcWrite(buildWriteIFCInput(opened.getState(), 'merge'), opened.getState().ifcSource!)).bytes);
  const max = Math.max(...[...first.matchAll(/^#(\d+)=/gm)].map(m => Number(m[1])));
  const member = `#${max + 1}=IFCSIMPLEPROPERTYTEMPLATE('0vreemdVeld00000000000',#6,'Fase (2)',$,.P_SINGLEVALUE.,'IfcLabel',$,$,$,$,$,$);`;
  const withMember = first
    .replace(/^(#\d+=IFCPROPERTYSETTEMPLATE\([^;]*'OPS_CustomFields'[^;]*\(#[\d,#]+)\)\);$/m, `$1,#${max + 1}));`)
    .replace(/ENDSEC;(\s*END-ISO-10303-21;)/, (_m, tail: string) => `${member}\nENDSEC;${tail}`);
  assert.notEqual(withMember, first);
  assert.ok(withMember.includes(`,#${max + 1}));`), 'het vreemde sjabloon hangt aan het eigen sjabloon');
  const store = await openForeign(encode(withMember));
  const fields: [string, string][] = [['Fase', 'Eerste'], ['Fase', 'Tweede']];
  const taskId = addFields(store, fields);
  const saved = await prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), store.getState().ifcSource!);
  const out = decode(saved.bytes);
  assert.ok(!out.includes("'0vreemdVeld00000000000'"), 'het vreemde sjabloon met de geschreven naam vervalt');
  uniqueNamesPerSet(out);
  assert.deepEqual(fieldsOf(await readIfcBytes(saved.bytes), taskId).slice(-2), want(fields));
});

const oldWriterFile = (fields: readonly [string, string | undefined][]) => {
  const ops = readIFC(PLAIN);
  const task = ops.tasks.find(t => t.childIds.length === 0)!;
  const customFieldDefs = fields.map(([name], i) => ({ id: `cfd-oud-${i}`, name, type: 'text' as const }));
  const customFields = Object.fromEntries(fields.flatMap(([, value], i) => (value === undefined ? [] : [[`cfd-oud-${i}`, value]])));
  const content = writeIFC({ ...ops, customFieldDefs, tasks: ops.tasks.map(t => (t.id === task.id ? { ...t, customFields } : t)) });
  return { taskId: task.id, content: content.replace(/'Fase \(\d+\)'/g, "'Fase'") };
};

await check('een bestand van de oude writer met twee velden Fase en één waarde leest zoals main: de waarde op het laatste veld Fase', async () => {
  const { taskId, content } = oldWriterFile([['Fase', 'Alleen eerste'], ['Fase', undefined]]);
  assert.equal((content.match(/IFCSIMPLEPROPERTYTEMPLATE\([^;]*'Fase',/g) ?? []).length, 2, 'de oude writer schreef twee templates Fase');
  for (const foreign of [false, true]) {
    const opened = await openInStore(encode(content), 'oud.ifc', { ifcForeignContent: foreign });
    assert.deepEqual(fieldsOf(opened.store.getState(), taskId), want([['Fase', undefined], ['Fase', 'Alleen eerste']]), `flag ${foreign ? 'aan' : 'uit'}`);
  }
});

await check('een bestand van de oude writer met twee waarden onder dezelfde naam Fase leest zoals main: de laatste waarde op het laatste veld', async () => {
  const { taskId, content } = oldWriterFile([['Fase', 'Eerste'], ['Fase', 'Tweede']]);
  for (const foreign of [false, true]) {
    const opened = await openInStore(encode(content), 'oud.ifc', { ifcForeignContent: foreign });
    assert.deepEqual(fieldsOf(opened.store.getState(), taskId), want([['Fase', undefined], ['Fase', 'Tweede']]), `flag ${foreign ? 'aan' : 'uit'}`);
  }
});

await check('velden met verschillende namen schrijven precies dezelfde bytes als voorheen: de naam van het veld is de propertynaam', () => {
  const ops = readIFC(PLAIN);
  const task = ops.tasks.find(t => t.childIds.length === 0)!;
  const customFieldDefs = [{ id: 'a', name: 'Fase', type: 'text' as const }, { id: 'b', name: 'Fase (2)', type: 'text' as const }];
  const content = writeIFC({ ...ops, customFieldDefs, tasks: ops.tasks.map(t => (t.id === task.id ? { ...t, customFields: { a: 'x', b: 'y' } } : t)) });
  assert.match(content, /IFCPROPERTYSINGLEVALUE\('Fase',\$,IFCTEXT\('x'\),\$\)/);
  assert.match(content, /IFCPROPERTYSINGLEVALUE\('Fase \(2\)',\$,IFCTEXT\('y'\),\$\)/);
});

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
checkVoltooid();
