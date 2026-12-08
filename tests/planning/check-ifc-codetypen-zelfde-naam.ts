import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadStore, openInStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { cloneDomain } from './ifcMergeKern';
import { checkVoltooid } from './checkKit';
import type { IfcEdit } from '@/services/ifc/foreign/mergeEditIntent';
import type { ActivityCodeType } from '@/types/structure';

const reseed = installDeterminism();
const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const { writeIFC } = await import('@/services/ifc/ifcWriter');
const { readIFC } = await import('@/services/ifc/ifcReader');
const { readXER } = await import('@/services/xer/xerReader');
const { isMultiDocumentImport } = await import('@/services/importTypes');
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

type Codes = { name: string; code: string | undefined }[];
type Domain = { activityCodeTypes?: ActivityCodeType[]; tasks: { id: string; activityCodes?: Record<string, string> }[] };
const codesOf = (d: Domain, taskId: string): Codes =>
  (d.activityCodeTypes ?? []).map(type => {
    const valueId = d.tasks.find(t => t.id === taskId)?.activityCodes?.[type.id];
    return { name: type.name, code: type.values.find(v => v.id === valueId)?.code };
  });

type CodeType = { name: string; codes: readonly string[]; pick?: number };
type Store = ReturnType<typeof createAppStoreContext>['store'];
async function openForeign(bytes: Uint8Array): Promise<Store> {
  const { store } = createAppStoreContext();
  store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
  store.getState().openAsDocument(await readIfcBytes(bytes), { name: 'plan.ifc', ref: null });
  return store;
}
function addCodes(store: Store, types: readonly CodeType[]): string {
  const task = store.getState().tasks.find(t => t.childIds.length === 0)!;
  for (const { name, codes, pick } of types) {
    const typeId = store.getState().addActivityCodeType(name);
    const valueIds = codes.map(code => store.getState().addActivityCodeValue(typeId, { code }));
    if (pick !== undefined) store.getState().setTaskActivityCode(task.id, typeId, valueIds[pick]!);
  }
  return task.id;
}
const want = (types: readonly CodeType[]): Codes => types.map(({ name, codes, pick }) => ({ name, code: pick === undefined ? undefined : codes[pick] }));

const lineMap = (content: string) => new Map([...content.matchAll(/^#(\d+)=(.*);$/gm)].map(m => [m[1]!, m[2]!]));
const nameOf = (line: string) => (line.startsWith('IFCSIMPLEPROPERTYTEMPLATE(')
  ? /^\w+\('[^']*',#\d+,'((?:[^']|'')*)'/.exec(line)
  : /^\w+\('((?:[^']|'')*)'/.exec(line))?.[1];
const uniqueNamesPerSet = (content: string) => {
  const lines = lineMap(content);
  for (const line of lines.values()) {
    if (!/^IFCPROPERTYSET(TEMPLATE)?\(/.test(line) || !line.includes("'OPS_ActivityCodes'")) continue;
    const names = [...(/\(([#\d,]+)\)\)?$/.exec(line)?.[1] ?? '').matchAll(/#(\d+)/g)].map(m => nameOf(lines.get(m[1]!) ?? ''));
    assert.equal(new Set(names).size, names.length, `elke property en elk template in een set heeft een eigen naam: ${JSON.stringify(names)}`);
  }
  const enumerations = [...lines.values()].filter(line => line.startsWith('IFCPROPERTYENUMERATION(')).map(nameOf);
  assert.equal(new Set(enumerations).size, enumerations.length, `elke IfcPropertyEnumeration heeft een eigen naam: ${JSON.stringify(enumerations)}`);
};

const CASES: { label: string; types: CodeType[] }[] = [
  { label: 'twee codetypen Fase met elk een eigen code', types: [{ name: 'Fase', codes: ['A', 'B'], pick: 0 }, { name: 'Fase', codes: ['C', 'D'], pick: 1 }] },
  { label: 'twee codetypen Fase met dezelfde codetekst', types: [{ name: 'Fase', codes: ['A', 'B'], pick: 1 }, { name: 'Fase', codes: ['A', 'B'], pick: 0 }] },
  { label: 'drie codetypen Fase en een codetype dat letterlijk Fase (2) heet', types: [
    { name: 'Fase', codes: ['E1'], pick: 0 }, { name: 'Fase (2)', codes: ['T1'], pick: 0 }, { name: 'Fase', codes: ['E2'], pick: 0 }, { name: 'Fase', codes: ['E3'], pick: 0 }] },
  { label: 'twee codetypen Fase waarvan alleen het eerste een code heeft', types: [{ name: 'Fase', codes: ['A'], pick: 0 }, { name: 'Fase', codes: ['B'] }] },
  { label: 'twee codetypen Fase met een dubbele codetekst binnen een type', types: [{ name: 'Fase', codes: ['A', 'A'], pick: 1 }, { name: 'Fase', codes: ['A', 'A'], pick: 0 }] },
];

for (const { label, types } of CASES) {
  await check(`flags uit, gewone IFC-opslag: ${label} blijven na opslaan en heropenen op hun eigen codetype`, async () => {
    const opened = await openInStore(encode(PLAIN), 'plan.ifc', { ifcForeignContent: false });
    const taskId = addCodes(opened.store, types);
    assert.equal(opened.store.getState().ifcSource ?? undefined, undefined);
    const saved = writeIFC(cloneDomain(opened.snapshot(opened.store)));
    for (const foreign of [false, true]) {
      const back = await openInStore(encode(saved), 'plan.ifc', { ifcForeignContent: foreign });
      assert.deepEqual(codesOf(back.store.getState(), taskId).slice(-types.length), want(types), `heropend met de flag ${foreign ? 'aan' : 'uit'}`);
      const again = writeIFC(cloneDomain(back.snapshot(back.store)));
      assert.deepEqual(codesOf(readIFC(again), taskId).slice(-types.length), want(types), 'een tweede opslag houdt ze ook');
    }
    uniqueNamesPerSet(saved);
  });

  await check(`flags aan, bewaakte opslag met een gebouwmodel: ${label} blijven na opslaan, een wijziging en heropenen op hun eigen codetype`, async () => {
    reseed(804);
    const opened = await openForeign(FOREIGN);
    const source = opened.getState().ifcSource;
    assert.ok(source?.buildingModel, 'het bestand heeft een gebouwmodel en gaat door de merge');
    const taskId = addCodes(opened, types);
    const first = await prepareIfcWrite(buildWriteIFCInput(opened.getState(), 'merge'), source);
    assert.deepEqual(codesOf(await readIfcBytes(first.bytes), taskId).slice(-types.length), want(types), 'na de eerste opslag');
    uniqueNamesPerSet(decode(first.bytes));

    const store = await openForeign(first.bytes);
    const first2 = store.getState().activityCodeTypes.slice(-types.length)[0]!;
    store.getState().setTaskActivityCode(taskId, first2.id, first2.values[0]!.id);
    const changed = want(types).map((c, i) => (i === 0 ? { ...c, code: types[0]!.codes[0] } : c));
    const second = await prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), store.getState().ifcSource!);
    uniqueNamesPerSet(decode(second.bytes));
    assert.deepEqual(codesOf(await readIfcBytes(second.bytes), taskId).slice(-types.length), changed, 'na een wijziging en een tweede opslag');
  });
}

await check('flags aan, bewaakte opslag: een tweede codetype Fase naast een bestaand codetype Fase met codes op taken houdt beide codes', async () => {
  reseed(804);
  const opened = await openForeign(FOREIGN);
  const leaves = opened.getState().tasks.filter(t => t.childIds.length === 0).slice(0, 3);
  const existing = opened.getState().addActivityCodeType('Fase');
  const existingValues = ['A', 'B'].map(code => opened.getState().addActivityCodeValue(existing, { code }));
  leaves.forEach((t, i) => opened.getState().setTaskActivityCode(t.id, existing, existingValues[i % 2]!));
  const first = await prepareIfcWrite(buildWriteIFCInput(opened.getState(), 'merge'), opened.getState().ifcSource!);

  const store = await openForeign(first.bytes);
  const added = store.getState().addActivityCodeType('Fase');
  const addedValue = store.getState().addActivityCodeValue(added, { code: 'C' });
  store.getState().setTaskActivityCode(leaves[0]!.id, added, addedValue);
  const second = await prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), store.getState().ifcSource!);
  uniqueNamesPerSet(decode(second.bytes));
  const back = await readIfcBytes(second.bytes);
  assert.deepEqual(leaves.map(t => codesOf(back, t.id).slice(-2)), [
    [{ name: 'Fase', code: 'A' }, { name: 'Fase', code: 'C' }],
    [{ name: 'Fase', code: 'B' }, { name: 'Fase', code: undefined }],
    [{ name: 'Fase', code: 'A' }, { name: 'Fase', code: undefined }],
  ]);
});

await check('flags aan, bewaakte opslag zonder de toestand na openen: een nieuw codetype naast twee codetypen Fase wordt geschreven en de codes blijven op hun type', async () => {
  reseed(804);
  const opened = await openForeign(FOREIGN);
  const types: CodeType[] = [{ name: 'Fase', codes: ['A'], pick: 0 }, { name: 'Fase', codes: ['B'], pick: 0 }];
  const taskId = addCodes(opened, types);
  const first = await prepareIfcWrite(buildWriteIFCInput(opened.getState(), 'merge'), opened.getState().ifcSource!);

  const store = await openForeign(first.bytes);
  const added = store.getState().addActivityCodeType('Ander');
  store.getState().setTaskActivityCode(taskId, added, store.getState().addActivityCodeValue(added, { code: 'X' }));
  const source = store.getState().ifcSource!;
  const second = await prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), { ...source, opened: undefined });
  uniqueNamesPerSet(decode(second.bytes));
  assert.deepEqual(codesOf(await readIfcBytes(second.bytes), taskId).slice(-3), [...want(types), { name: 'Ander', code: 'X' }]);
});

for (const which of [0, 1]) {
  await check(`flags aan, bewaakte opslag: een nieuwe code bij het ${which === 0 ? 'eerste' : 'laatste'} van twee codetypen Fase wordt geschreven en blijft op dat type`, async () => {
    reseed(804);
    const opened = await openForeign(FOREIGN);
    const types: CodeType[] = [{ name: 'Fase', codes: ['A'], pick: 0 }, { name: 'Fase', codes: ['B'], pick: 0 }];
    const taskId = addCodes(opened, types);
    const first = await prepareIfcWrite(buildWriteIFCInput(opened.getState(), 'merge'), opened.getState().ifcSource!);

    const store = await openForeign(first.bytes);
    const type = store.getState().activityCodeTypes.slice(-2)[which]!;
    const value = store.getState().addActivityCodeValue(type.id, { code: 'Nieuw' });
    store.getState().setTaskActivityCode(taskId, type.id, value);
    for (const opened of [true, false]) {
      const source = store.getState().ifcSource!;
      const second = await prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), opened ? source : { ...source, opened: undefined });
      uniqueNamesPerSet(decode(second.bytes));
      const back = await readIfcBytes(second.bytes);
      const label = opened ? 'met de toestand na openen' : 'zonder de toestand na openen';
      assert.deepEqual(codesOf(back, taskId).slice(-2), want(types).map((c, i) => (i === which ? { ...c, code: 'Nieuw' } : c)), label);
      assert.deepEqual((back.activityCodeTypes ?? []).slice(-2).map(t => t.values.map(v => v.code)), [['A'], ['B']].map((codes, i) => (i === which ? [...codes, 'Nieuw'] : codes)), label);
    }
  });
}

await check('flags aan, bewezen opslag: een hernoemde taak houdt haar codes op hun eigen codetype Fase', async () => {
  reseed(804);
  const types: CodeType[] = [{ name: 'Fase', codes: ['A', 'B'], pick: 0 }, { name: 'Fase', codes: ['C', 'D'], pick: 1 }];
  const store = await openForeign(FOREIGN);
  const taskId = addCodes(store, types);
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
  assert.deepEqual(codesOf(back, taskId).slice(-2), want(types));
});

await check('flags aan, bewaakte opslag: een vreemd sjabloon in OPS_ActivityCodes met de geschreven naam Fase (2) vervalt, en de twee codetypen Fase houden hun code', async () => {
  reseed(804);
  const opened = await openForeign(FOREIGN);
  addCodes(opened, [{ name: 'Meetcode', codes: ['m'], pick: 0 }]);
  const first = decode((await prepareIfcWrite(buildWriteIFCInput(opened.getState(), 'merge'), opened.getState().ifcSource!)).bytes);
  const max = Math.max(...[...first.matchAll(/^#(\d+)=/gm)].map(m => Number(m[1])));
  const member = `#${max + 1}=IFCSIMPLEPROPERTYTEMPLATE('0vreemdeCode0000000000',#6,'Fase (2)',$,.P_ENUMERATEDVALUE.,$,$,$,$,$,$,$);`;
  const withMember = first
    .replace(/^(#\d+=IFCPROPERTYSETTEMPLATE\([^;]*'OPS_ActivityCodes'[^;]*\(#[\d,#]+)\)\);$/m, `$1,#${max + 1}));`)
    .replace(/ENDSEC;(\s*END-ISO-10303-21;)/, (_m, tail: string) => `${member}\nENDSEC;${tail}`);
  assert.ok(withMember.includes(`,#${max + 1}));`), 'het vreemde sjabloon hangt aan het eigen sjabloon');
  const store = await openForeign(encode(withMember));
  const types: CodeType[] = [{ name: 'Fase', codes: ['A'], pick: 0 }, { name: 'Fase', codes: ['B'], pick: 0 }];
  const taskId = addCodes(store, types);
  const saved = await prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), store.getState().ifcSource!);
  const out = decode(saved.bytes);
  assert.ok(!out.includes("'0vreemdeCode0000000000'"), 'het vreemde sjabloon met de geschreven naam vervalt');
  uniqueNamesPerSet(out);
  assert.deepEqual(codesOf(await readIfcBytes(saved.bytes), taskId).slice(-2), want(types));
});

const XER = [
  'ERMHDR\t23.12',
  '%T\tPROJECT',
  '%F\tproj_id\tproj_short_name\tclndr_id\tlast_recalc_date',
  '%R\tP\tProject\tC\t2026-01-01 08:00',
  '%T\tCALENDAR',
  '%F\tclndr_id\tclndr_name\tday_hr_cnt\tweek_hr_cnt\tclndr_data',
  '%R\tC\tStandaard\t8\t40\t',
  '%T\tTASK',
  '%F\ttask_id\tproj_id\ttask_code\ttask_name\tclndr_id\ttarget_start_date\ttarget_end_date\ttarget_drtn_hr_cnt',
  '%R\tT\tP\tA-1\tTaak\tC\t2026-01-05 08:00\t2026-01-05 16:00\t8',
  '%T\tACTVTYPE',
  '%F\tactv_code_type_id\tactv_code_type\tactv_code_type_scope\tproj_id\tseq_num',
  '%R\tGLOBAAL\tFase\tAS_Global\t\t1',
  '%R\tPROJECT\tFase\tAS_Project\tP\t2',
  '%T\tACTVCODE',
  '%F\tactv_code_id\tactv_code_type_id\tshort_name\tseq_num',
  '%R\tG-A\tGLOBAAL\tA\t1',
  '%R\tP-B\tPROJECT\tB\t1',
  '%T\tTASKACTV',
  '%F\tproj_id\ttask_id\tactv_code_type_id\tactv_code_id',
  '%R\tP\tT\tGLOBAAL\tG-A',
  '%R\tP\tT\tPROJECT\tP-B',
  '%E',
].join('\n');

await check('XER-import met een globaal en een projectcodetype Fase: beide codes blijven na IFC-opslag en heropenen', async () => {
  const imported = readXER(encode(XER));
  assert.ok(!isMultiDocumentImport(imported));
  const task = imported.tasks.find(t => t.wbsCode === 'A-1')!;
  const expected = [{ name: 'Fase', code: 'A' }, { name: 'Fase', code: 'B' }];
  assert.deepEqual(codesOf(imported, task.id), expected, 'de import zelf');
  const saved = writeIFC(imported);
  uniqueNamesPerSet(saved);
  for (const foreign of [false, true]) {
    const back = await openInStore(encode(saved), 'plan.ifc', { ifcForeignContent: foreign });
    assert.deepEqual(codesOf(back.store.getState(), task.id), expected, `heropend met de flag ${foreign ? 'aan' : 'uit'}`);
  }
});

const oldWriterFile = (types: readonly CodeType[]) => {
  const ops = readIFC(PLAIN);
  const task = ops.tasks.find(t => t.childIds.length === 0)!;
  const activityCodeTypes = types.map(({ name, codes }, i) => ({ id: `act-oud-${i}`, name, values: codes.map((code, j) => ({ id: `acv-oud-${i}-${j}`, code })) }));
  const activityCodes = Object.fromEntries(types.flatMap(({ pick }, i) => (pick === undefined ? [] : [[`act-oud-${i}`, `acv-oud-${i}-${pick}`]])));
  const content = writeIFC({ ...ops, activityCodeTypes, tasks: ops.tasks.map(t => (t.id === task.id ? { ...t, activityCodes } : t)) });
  return { taskId: task.id, content: content.replace(/'Fase \(\d+\)/g, "'Fase") };
};

await check('een bestand van de oude writer met twee codetypen Fase leest zoals main: elke code op het laatste codetype Fase dat haar kent', async () => {
  const { taskId, content } = oldWriterFile([{ name: 'Fase', codes: ['A', 'B'], pick: 0 }, { name: 'Fase', codes: ['B', 'C'], pick: 0 }]);
  assert.equal((content.match(/IFCSIMPLEPROPERTYTEMPLATE\([^;]*'Fase',/g) ?? []).length, 2, 'de oude writer schreef twee templates Fase');
  for (const foreign of [false, true]) {
    const opened = await openInStore(encode(content), 'oud.ifc', { ifcForeignContent: foreign });
    assert.deepEqual(codesOf(opened.store.getState(), taskId), [{ name: 'Fase', code: undefined }, { name: 'Fase', code: 'B' }], `flag ${foreign ? 'aan' : 'uit'}`);
  }
});

await check('een bestand van de oude writer met één code op het eerste codetype Fase leest zoals main: die code gaat verloren als het laatste haar niet kent', async () => {
  const { taskId, content } = oldWriterFile([{ name: 'Fase', codes: ['A'], pick: 0 }, { name: 'Fase', codes: ['B'] }]);
  for (const foreign of [false, true]) {
    const opened = await openInStore(encode(content), 'oud.ifc', { ifcForeignContent: foreign });
    assert.deepEqual(codesOf(opened.store.getState(), taskId), [{ name: 'Fase', code: undefined }, { name: 'Fase', code: undefined }], `flag ${foreign ? 'aan' : 'uit'}`);
  }
});

await check('codetypen met verschillende namen schrijven precies dezelfde bytes als voorheen: de naam van het type is de propertynaam', () => {
  const ops = readIFC(PLAIN);
  const task = ops.tasks.find(t => t.childIds.length === 0)!;
  const activityCodeTypes = [
    { id: 'a', name: 'Fase', values: [{ id: 'a1', code: 'x' }] },
    { id: 'b', name: 'Fase (2)', values: [{ id: 'b1', code: 'y' }, { id: 'b2', code: 'y' }] },
  ];
  const content = writeIFC({ ...ops, activityCodeTypes, tasks: ops.tasks.map(t => (t.id === task.id ? { ...t, activityCodes: { a: 'a1', b: 'b2' } } : t)) });
  assert.match(content, /IFCPROPERTYENUMERATEDVALUE\('Fase',\$,\(IFCLABEL\('x'\)\),\$\)/);
  assert.match(content, /IFCPROPERTYENUMERATEDVALUE\('Fase \(2\)',\$,\(IFCLABEL\('y'\)\),\$\)/);
  assert.match(content, /IFCPROPERTYSINGLEVALUE\('Fase \(2\) #id',\$,IFCTEXT\('b2'\),\$\)/);
  assert.match(content, /IFCPROPERTYENUMERATION\('Fase',\(IFCLABEL\('x'\)\),\$\)/);
  assert.match(content, /IFCSIMPLEPROPERTYTEMPLATE\('[^']*',#\d+,'Fase \(2\)',\$,\.P_ENUMERATEDVALUE\./);
});

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
checkVoltooid();
