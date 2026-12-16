import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { asciiJson } from '@/services/ifc/ifcPsets';
import { readIFC } from '@/services/ifc/ifcReader';
import { noticedUnreadableJson, writeIFC } from '@/services/ifc/ifcWriter';
import { parsedJson } from '@/services/ifc/jsonMembers';
import { unescapeStepQuotes } from '@/services/ifc/stepLexical';
import type { ActivityCodeType, CustomFieldDef } from '@/types/structure';
import { decodeStepText } from '@/services/ifc/stepText';
import { stepTextCoding } from '@/services/ifc/stepTextCoding';
import { buildWriteIFCInput } from '@/services/documentData';
import { MergeNeedsPhase2Error } from '@/services/ifc/foreign/mergeErrors';
import { parseOutLine, type OutLine } from '@/services/ifc/foreign/lossCheck';
import { classify } from '@/services/ifc/foreign/classify';
import { scanStep } from '@/services/ifc/foreign/stepScanner';
import { prepareIfcOutput } from '@/state/prepareIfcOutput';
import { openInStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { lossProbe, openForeign, tryMerge, cloneDomain } from './ifcMergeKern';
import { checkVoltooid } from './checkKit';
import { checkIfcSchema } from './ifcSchemaCheck';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
installDeterminism();
const encode = (content: string) => new TextEncoder().encode(content);
const withLines = (content: string, lines: readonly string[]) => {
  const end = content.lastIndexOf('ENDSEC;');
  return content.slice(0, end) + lines.join('\n') + '\n' + content.slice(end);
};

const BRON = readIFC(readFileSync(join(root, 'tests/planning/fixtures/ifc-arity-oude-writer.ifc'), 'utf8'));
const OPS_APP = /IFCAPPLICATION\((#\d+),'[^']*','Open Planner Studio','OPS'\)/;

const STRUCTURE = /(IFCPROPERTYSINGLEVALUE\('structure',\$,IFCTEXT\(')((?:[^']|'')*)('\),\$\))/;

function ops01File(content: string): string {
  const structure = STRUCTURE.exec(content);
  assert(structure, 'een structuurrecord');
  const literal = decodeStepText(unescapeStepQuotes(structure[2])).replace(/'/g, "''");
  return withLines(content.replace(STRUCTURE, (_, open: string, _body: string, close: string) => open + literal + close)
    .replace(OPS_APP, (_, org: string) => `IFCAPPLICATION(${org},'0.1','Open Planner Studio','OPS')`),
  ["#99001=IFCAPPLICATION(#4,'2026','Revit','REVIT');"]);
}

function structureFile(activityCodeTypes: ActivityCodeType[], customFieldDefs: CustomFieldDef[]): string {
  return ops01File(writeIFC({ ...BRON, tasks: BRON.tasks.map(t => ({ ...t, activityCodes: undefined, customFields: undefined })), activityCodeTypes, customFieldDefs }));
}

function generator(start: number, specials: readonly string[], weight: number) {
  let seed = start;
  const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
  const word = (special: number) => {
    let out = '';
    for (let i = 1 + Math.floor(random() * 6); i > 0; i--) out += random() < special * weight ? pick(specials) : pick(['a', 'B', ' ', '-', '1', 'ü']);
    return out.trim() || 'x';
  };
  return { random, pick, word };
}
const { random, pick, word } = generator(777, ['"', '\\', "'"], 1);
const ops01 = (json: string) => asciiJson(json).replace(/'/g, "''");
const readable = (json: string) => parsedJson(decodeStepText(asciiJson(json))).ok;
const VELDEN = ['Quote "field"', 'Nieuw veld', 'C:\\map\\', "O'Neil"];

interface Sample { content: string; codes: string; codesReadable: boolean; fieldsReadable: boolean; backslashBeforeQuote: boolean; first: string }
function sample(): Sample | undefined {
  const used = new Set<string>();
  const unique = (special: number) => { let name = word(special); while (used.has(name)) name += '1'; used.add(name); return name; };
  const activityCodeTypes: ActivityCodeType[] = Array.from({ length: 1 + Math.floor(random() * 3) }, (_, i) => ({
    id: `act-${i}`, name: unique(0.15),
    values: Array.from({ length: Math.floor(random() * 3) }, (_, k) => ({ id: `act-${i}-v${k}`, code: unique(0.05), description: word(0.15), color: '#ff0000' })),
  }));
  const customFieldDefs: CustomFieldDef[] = Array.from({ length: Math.floor(random() * 3) }, (_, i) => ({ id: `cfd-${i}`, name: unique(0.15), type: 'text' }));
  const first = pick(VELDEN);
  const json = JSON.stringify({ activityCodeTypes, customFieldDefs });
  if (readable(json)) return undefined;
  const content = structureFile(activityCodeTypes, customFieldDefs);
  return {
    content,
    codes: ops01(`"activityCodeTypes":${JSON.stringify(activityCodeTypes)}`),
    codesReadable: readable(JSON.stringify(activityCodeTypes)),
    fieldsReadable: readable(JSON.stringify(customFieldDefs)),
    backslashBeforeQuote: json.includes('\\\\"'),
    first,
  };
}

async function browserDownloads(run: (downloads: () => Promise<string[]>) => Promise<void>): Promise<void> {
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const { createObjectURL, revokeObjectURL } = URL;
  const blobs: Promise<string>[] = [];
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({ href: '', download: '', click() {} }) } });
  URL.createObjectURL = ((blob: Blob) => { blobs.push(blob.text()); return 'blob:ops'; }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;
  try {
    await run(() => Promise.all(blobs));
  } finally {
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else Reflect.deleteProperty(globalThis, 'document');
  }
}

type Opened = Awaited<ReturnType<typeof openInStore>>;
const open = (content: string, foreign: boolean) => openInStore(encode(content), 'plan.ifc', { ifcForeignContent: foreign });
const unreadable = (o: Opened) => o.store.getState().ifcUnreadableJson?.flatMap(entry => entry.values).filter(value => value.pset === 'OPS_StructureMeta') ?? [];
const structureRecords = (content: string) => content.split('\n').filter(line => line.includes("IFCPROPERTYSINGLEVALUE('structure'")).join('\n');
const errors = (o: Opened) => o.store.getState().ui.notifications.filter(n => n.severity !== 'info').map(n => [n.messageKey, n.params, n.detailLines]);

const SAMPLES = 48;
const stats = { samples: 0, codesUnreadable: 0, fieldsUnreadable: 0, backslashBeforeQuote: 0 };
const failures: string[] = [];
for (let tries = 0; stats.samples < SAMPLES; tries++) {
  assert(tries < 4000, 'genoeg onleesbare monsters');
  const s = sample();
  if (!s) continue;
  stats.samples++;
  if (!s.codesReadable) stats.codesUnreadable++;
  if (!s.fieldsReadable) stats.fieldsUnreadable++;
  if (s.backslashBeforeQuote) stats.backslashBeforeQuote++;
  assert.equal(stepTextCoding(s.content), 'gemengd');
  for (const foreign of [false, true]) {
    const label = `monster ${stats.samples}, flag ${foreign ? 'aan' : 'uit'}`;
    try {
      await browserDownloads(async downloads => {
        const opened = await open(s.content, foreign);
        assert.equal(unreadable(opened).length, 1, `de structuur is onleesbaar en wordt gedragen: ${JSON.stringify(unreadable(opened).map(v => [v.pset, v.name]))}`);
        const names = opened.store.getState().customFieldDefs.map(d => d.name);
        opened.store.getState().addCustomField(s.first, 'text');
        await opened.store.getState().saveFileAs();
        const [first] = await downloads();
        assert(first, `de eerste download: ${JSON.stringify(errors(opened))}`);
        if (!s.codesReadable) assert(structureRecords(first).includes(s.codes), 'de eerste opslag houdt de onleesbare codes byte-gelijk');
        const back = await open(first, foreign);
        assert.deepEqual(back.store.getState().customFieldDefs.map(d => d.name), [...names, s.first], 'het eerste veld na heropenen');
        assert.equal(unreadable(back).length, s.codesReadable ? 0 : 1, 'de melding na de eerste opslag');
        back.store.getState().addCustomField('Tweede veld', 'text');
        await back.store.getState().saveFileAs();
        const all = await downloads();
        assert.equal(all.length, 2, `de tweede download: ${JSON.stringify(errors(back))}`);
        if (!s.codesReadable) assert(structureRecords(all[1]).includes(s.codes), 'de tweede opslag houdt de onleesbare codes byte-gelijk');
        for (const flag of [false, true]) {
          const again = await open(all[1], flag);
          assert.deepEqual(again.store.getState().customFieldDefs.map(d => d.name), [...names, s.first, 'Tweede veld'], `heropend met de flag ${flag ? 'aan' : 'uit'}: beide velden`);
          assert.equal(unreadable(again).length, s.codesReadable ? 0 : 1, `heropend met de flag ${flag ? 'aan' : 'uit'}: de melding`);
        }
      });
    } catch (error) {
      failures.push(`${label}: ${(error as Error).message}\n  ${s.content.split('\n').find(line => line.includes("'structure'"))}`);
    }
  }
}
console.log(`${stats.samples} onleesbare structuren (codes onleesbaar: ${stats.codesUnreadable}, velden onleesbaar: ${stats.fieldsUnreadable}, een tekst die op een backslash eindigt: ${stats.backslashBeforeQuote}), elk met beide flags`);
for (const failure of failures.slice(0, 8)) console.error(`XX ${failure}`);
if (failures.length > 0) console.error(`XX ${failures.length} van ${stats.samples * 2} monsters verliezen een gedragen lid`);
else console.log('OK elk gedragen lid overleeft twee opslagen, met beide flags');

let misses = 0;
const ok = (label: string, pass: boolean, detail = '') => {
  if (pass) console.log(`OK ${label}`);
  else { misses++; console.log(`XX ${label}${detail ? `: ${detail}` : ''}`); }
};
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const openBytes = (bytes: Uint8Array, foreign: boolean) => openInStore(bytes, 'plan.ifc', { ifcForeignContent: foreign });
const noticed = (o: Opened) => noticedUnreadableJson(o.store.getState().ifcUnreadableJson).length;
const fieldNames = (o: Opened) => o.store.getState().customFieldDefs.map(d => d.name);
const codeNames = (o: Opened) => o.store.getState().activityCodeTypes.map(t => [t.name, t.values.map(v => v.code)]);

async function save(o: Opened): Promise<Uint8Array | string> {
  const state = o.store.getState();
  try {
    const out = await prepareIfcOutput(state as never, buildWriteIFCInput(state, 'merge'));
    return out.prepared ? out.prepared.bytes : encode(out.content!);
  } catch (error) {
    if (error instanceof MergeNeedsPhase2Error) return error.message;
    throw error;
  }
}

async function templateCase(label: string, content: string, first: string, kept: readonly string[] = []) {
  assert.equal(stepTextCoding(content), 'gemengd', `${label}: gemengd`);
  const opened = await openBytes(encode(content), true);
  const names = fieldNames(opened), codes = codeNames(opened), notices = noticed(opened);
  opened.store.getState().addCustomField(first, 'text');
  const once = await save(opened);
  if (typeof once === 'string') { ok(`${label}: de eerste opslag schrijft`, false, once); return; }
  for (const text of kept) ok(`${label}: de eerste opslag houdt ${text}`, structureRecords(decode(once)).includes(text), structureRecords(decode(once)));
  for (const flag of [true, false]) {
    const back = await openBytes(once, flag);
    ok(`${label}: na de eerste opslag, flag ${flag ? 'aan' : 'uit'}: velden`, JSON.stringify(fieldNames(back)) === JSON.stringify([...names, first]), JSON.stringify(fieldNames(back)));
    ok(`${label}: na de eerste opslag, flag ${flag ? 'aan' : 'uit'}: codes`, JSON.stringify(codeNames(back)) === JSON.stringify(codes), JSON.stringify(codeNames(back)));
    ok(`${label}: na de eerste opslag, flag ${flag ? 'aan' : 'uit'}: geen nieuwe melding`, noticed(back) <= notices, `${noticed(back)} tegen ${notices}`);
  }
  const again = await openBytes(once, true);
  again.store.getState().addCustomField('Tweede veld', 'text');
  const twice = await save(again);
  if (typeof twice === 'string') { ok(`${label}: de tweede opslag schrijft`, false, twice); return; }
  for (const text of kept) ok(`${label}: de tweede opslag houdt ${text}`, structureRecords(decode(twice)).includes(text), structureRecords(decode(twice)));
  const last = await openBytes(twice, true);
  ok(`${label}: na de tweede opslag: velden en codes`, JSON.stringify([fieldNames(last), codeNames(last)])
    === JSON.stringify([[...names, first, 'Tweede veld'], codes]), JSON.stringify([fieldNames(last), codeNames(last)]));
}

const TWO = '\\\\';
const explicit: [string, ActivityCodeType[], CustomFieldDef[], string][] = [
  ['codetype met twee backslashes, heel record standaard leesbaar', [{ id: 'act-0', name: TWO, values: [{ id: 'act-0-v0', code: `A${TWO}B`, description: 'd', color: '#ff0000' }] }],
    [{ id: 'cfd-0', name: 'Veld', type: 'text' }], 'Nieuw veld'],
  ['codetype met twee backslashes, standaard leesbaar', [{ id: 'act-0', name: TWO, values: [] }],
    [{ id: 'cfd-0', name: '\\S\\\\S\\ü', type: 'text' }, { id: 'cfd-1', name: 'üüa', type: 'text' }], "O'Neil"],
  ['code met \\S\\ achter een ü, alleen letterlijk leesbaar', [{ id: 'act-0', name: '-B1ü"', values: [
    { id: 'act-0-v0', code: 'a', description: '1B\\\\""', color: '#ff0000' }, { id: 'act-0-v1', code: '1B-ü\\S\\ü', description: '-"', color: '#ff0000' }] }],
  [{ id: 'cfd-0', name: 'üü--,B', type: 'text' }, { id: 'cfd-1', name: ',1', type: 'text' }], 'Nieuw veld'],
  ['veldnaam C:\\map\\ en een code die op een backslash eindigt', [{ id: 'act-0', name: 'Fase', values: [
    { id: 'act-0-v0', code: 'RUW', description: 'C:\\Site\\', color: '#aabbcc' }] }],
  [{ id: 'cfd-0', name: 'C:\\map\\', type: 'text' }], 'Quote "field"'],
];
for (const [label, codes, fields, first] of explicit) {
  await templateCase(`sjabloon: ${label}`, structureFile(codes, fields), first);
}

{
  const g = generator(4242, ['"', '\\', "'", '\\\\', '\\S\\', '}', ','], 2);
  let samples = 0;
  for (let tries = 0; samples < 40; tries++) {
    assert(tries < 2000, 'genoeg onleesbare sjabloonmonsters');
    const used = new Set<string>();
    const unique = (special: number) => { let name = g.word(special); while (used.has(name)) name += '1'; used.add(name); return name; };
    const activityCodeTypes: ActivityCodeType[] = Array.from({ length: 1 + Math.floor(g.random() * 3) }, (_, i) => ({
      id: `act-${i}`, name: unique(0.15),
      values: Array.from({ length: Math.floor(g.random() * 3) }, (_, k) => ({ id: `act-${i}-v${k}`, code: unique(0.05), description: g.word(0.15), color: '#ff0000' })),
    }));
    const customFieldDefs: CustomFieldDef[] = Array.from({ length: Math.floor(g.random() * 3) }, (_, i) => ({ id: `cfd-${i}`, name: unique(0.15), type: 'text' }));
    const first = g.pick(VELDEN);
    if (readable(JSON.stringify({ activityCodeTypes, customFieldDefs }))) continue;
    samples++;
    await templateCase(`sjabloon: monster ${samples}`, structureFile(activityCodeTypes, customFieldDefs), first);
  }
}

const OTHER = '"other":{"x":1}';
const withOther = (content: string, other = OTHER) => content.replace(STRUCTURE, (_, open: string, body: string, close: string) => `${open}{${other},${body.slice(1)}${close}`);
for (const [label, codes, fields, kept] of [
  ['een onbekend lid naast codes die alleen letterlijk passen', [{ id: 'act-0', name: TWO, values: [{ id: 'act-0-v0', code: `A${TWO}B`, description: 'd', color: '#ff0000' }] }],
    [{ id: 'cfd-0', name: 'Veld', type: 'text' }], [OTHER, `"name":"${TWO}${TWO}"`]],
  ['een onbekend lid naast velden die alleen letterlijk passen', [{ id: 'act-0', name: 'Fase', values: [{ id: 'act-0-v0', code: 'RUW', description: 'd', color: '#ff0000' }] }],
    [{ id: 'cfd-0', name: TWO, type: 'text' }], [OTHER]],
  ['een onbekend lid naast leesbare codes en velden', [{ id: 'act-0', name: 'Fase', values: [{ id: 'act-0-v0', code: 'RUW', description: 'd', color: '#ff0000' }] }],
    [{ id: 'cfd-0', name: 'Veld', type: 'text' }], [OTHER]],
] as [string, ActivityCodeType[], CustomFieldDef[], string[]][]) {
  const content = withOther(structureFile(codes, fields));
  assert(structureRecords(content).includes(OTHER), `${label}: het onbekende lid staat erin`);
  await templateCase(`sjabloon: ${label}`, content, 'Nieuw veld', kept);
  for (const foreign of [true, false]) {
    await browserDownloads(async downloads => {
      const opened = await open(content, foreign);
      opened.store.getState().addCustomField('Nieuw veld', 'text');
      await opened.store.getState().saveFileAs();
      const [first] = await downloads();
      ok(`sjabloon: ${label}: Opslaan als, flag ${foreign ? 'aan' : 'uit'}, schrijft`, !!first, JSON.stringify(errors(opened)));
      if (first) for (const text of kept) ok(`sjabloon: ${label}: Opslaan als, flag ${foreign ? 'aan' : 'uit'}, houdt ${text}`, structureRecords(first).includes(text), structureRecords(first));
    });
  }
}

{
  const content = structureFile([{ id: 'act-0', name: 'Fase', values: [] }],
    [{ id: 'cfd-0', name: TWO, type: 'text' }, { id: 'cfd-1', name: 'Veld', type: 'text' }]);
  const set = /(IFCPROPERTYSETTEMPLATE\('[^']*',#\d+,'OPS_CustomFields',\$,\.PSET_OCCURRENCEDRIVEN\.,'IfcTask',\()(#\d+),(#\d+)\)/.exec(content);
  assert(set, 'de sjabloonset van de velden met twee leden');
  const reversed = content.replace(set[0], `${set[1]}${set[3]},${set[2]})`);
  const opened = await openBytes(encode(reversed), true);
  ok('sjabloon: omgekeerde sjabloonset: de velden in JSON-volgorde, met twee backslashes', JSON.stringify(fieldNames(opened)) === JSON.stringify([TWO, 'Veld']), JSON.stringify(fieldNames(opened)));
  await templateCase('sjabloon: omgekeerde sjabloonset', reversed, 'Nieuw veld');
}

{
  const content = structureFile([{ id: 'act-0', name: TWO, values: [{ id: 'act-0-v0', code: 'A', description: 'd', color: '#ff0000' }] },
    { id: 'act-1', name: 'Fase', values: [] }], [{ id: 'cfd-0', name: 'Veld', type: 'text' }]);
  const set = /(IFCPROPERTYSETTEMPLATE\('[^']*',#\d+,'OPS_ActivityCodes',\$,\.PSET_OCCURRENCEDRIVEN\.,'IfcTask',\()(#\d+),(#\d+)\)/.exec(content);
  assert(set, 'de sjabloonset van de codes met twee leden');
  const opened = await openBytes(encode(content.replace(set[0], `${set[1]}${set[3]},${set[2]})`)), true);
  const codes = codeNames(opened);
  ok('sjabloon: omgekeerde codeset: de codetypen in JSON-volgorde, met twee backslashes', JSON.stringify(codes) === JSON.stringify([[TWO, ['A']], ['Fase', []]]), JSON.stringify(codes));
  opened.store.getState().addActivityCodeType('Nieuwe code');
  const once = await save(opened);
  if (typeof once === 'string') ok('sjabloon: omgekeerde codeset: een codetype erbij schrijft', false, once);
  else {
    const back = await openBytes(once, true);
    ok('sjabloon: omgekeerde codeset: na heropenen', JSON.stringify(codeNames(back)) === JSON.stringify([...codes, ['Nieuwe code', []]]), JSON.stringify(codeNames(back)));
  }
}

{
  const COUNT = 200_000;
  const lines = ['ISO-10303-21;', 'HEADER;', "FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');", "FILE_NAME('x.ifc','2026-01-01T00:00:00',(''),(''),'','','');", "FILE_SCHEMA(('IFC4X3_ADD2'));", 'ENDSEC;', 'DATA;'];
  lines.push(`#1=IFCPROPERTYSETTEMPLATE('0000000000000000000001',$,'OPS_CustomFields',$,.PSET_OCCURRENCEDRIVEN.,'IfcTask',(${Array.from({ length: COUNT }, (_, k) => `#${k + 2}`).join(',')}));`);
  for (let k = 0; k < COUNT; k++) lines.push(`#${k + 2}=IFCSIMPLEPROPERTYTEMPLATE('0000000000000000000002',$,'F${k}',$,.P_SINGLEVALUE.,'IfcText',$,$,$,$,$,$);`);
  lines.push('ENDSEC;', 'END-ISO-10303-21;');
  let error = '';
  try { classify(scanStep(encode(lines.join('\n')))); } catch (e) { error = `${(e as Error).name}: ${(e as Error).message}`; }
  ok(`sjabloon: ${COUNT} veldsjablonen zonder structuur-JSON: de classificatie loopt`, error === '', error);
}

type Edit = (domain: ReturnType<typeof cloneDomain>) => void;
const addField: Edit = domain => { domain.customFieldDefs = [...(domain.customFieldDefs ?? []), { id: 'cfd-nieuw', name: 'Nieuw', type: 'text' }]; };
const renameTask: Edit = domain => { domain.tasks = domain.tasks.map((task, at) => (at === 0 ? { ...task, name: `${task.name} (anders)` } : task)); };

async function structureProbe(label: string, content: string, mistakes: readonly [string, (record: string) => string][], edit: Edit = addField, kept?: string) {
  const source = await openForeign(encode(content));
  const edited = cloneDomain(source);
  edit(edited);
  const merged = await tryMerge(edited, source.ifcSource!);
  if (!merged.ok) { ok(`structuurregel, ${label}: de merge schrijft`, false); return; }
  const lines = (bytes: Uint8Array) => decode(bytes).split('\n').map(line => parseOutLine(line.replace(/\r$/, ''))).filter((l): l is OutLine => !!l);
  const probe = await lossProbe(source.ifcSource!.bytes, edited, merged.bytes);
  const structureId = /^#(\d+)=IFCPROPERTYSINGLEVALUE\('structure'/m.exec(content)![1];
  const structureChunk = probe.index.chunkOf(structureId);
  assert(structureChunk >= 0, `${label}: het structuurrecord van de bron`);
  ok(`structuurregel, ${label}: de echte uitvoer houdt het structuurrecord`, !probe.run(lines(merged.bytes), edited).includes(structureChunk), probe.details.join('; '));
  const written = decode(merged.bytes);
  const structure = /^#\d+=IFCPROPERTYSINGLEVALUE\('structure',\$,IFCTEXT\('((?:[^']|'')*)'\),\$\);\r?$/m.exec(written);
  assert(structure && structure[1].includes('"activityCodeTypes"'), `${label}: de structuur draagt de codes`);
  if (kept !== undefined) ok(`structuurregel, ${label}: de echte uitvoer houdt het onbekende lid`, structureRecords(written).includes(kept), structureRecords(written));
  for (const [mistake, change] of mistakes) {
    const wrong = written.replace(structure[0], change(structure[0]));
    if (wrong === written) { ok(`structuurregel, ${label}: de nagebootste fout (${mistake}) verandert de uitvoer`, false); continue; }
    ok(`structuurregel, ${label}: ${mistake} weigert op het structuurrecord`, probe.run(lines(encode(wrong)), edited).includes(structureChunk));
  }
}

await structureProbe('codes met C:\\Site\\', structureFile([{ id: 'act-0', name: 'Fase', values: [{ id: 'act-0-v0', code: 'RUW', description: 'C:\\Site\\', color: '#aabbcc' }] }],
  [{ id: 'cfd-0', name: 'Veld', type: 'text' }]), [
  ['een weggevallen gedragen lid', record => record.replace(/"activityCodeTypes":\[[\s\S]*?\]\}\],/, '')],
  ['een veranderd gedragen lid', record => record.replace('"name":"Fase"', '"name":"Anders"')],
]);
for (const [label, codes] of [
  ['een onbekend lid naast codes met C:\\Site\\', [{ id: 'act-0', name: 'Fase', values: [{ id: 'act-0-v0', code: 'RUW', description: 'C:\\Site\\', color: '#aabbcc' }] }]],
  ['een onbekend lid naast leesbare codes', [{ id: 'act-0', name: 'Fase', values: [{ id: 'act-0-v0', code: 'RUW', description: 'd', color: '#aabbcc' }] }]],
] as [string, ActivityCodeType[]][]) {
  for (const [edit, how] of [[addField, 'een nieuw veld'], [renameTask, 'een andere taaknaam']] as const) {
    await structureProbe(`${label}, ${how}`, withOther(structureFile(codes, [{ id: 'cfd-0', name: 'Veld', type: 'text' }])), [
      ['een weggevallen onbekend lid', record => record.replace(`${OTHER},`, '')],
      ['een veranderd onbekend lid', record => record.replace(OTHER, '"other":{"x":2}')],
      ['een weggevallen structuurrecord', () => ''],
    ], edit);
  }
}

const ESCAPED: [string, string, number][] = [
  ['een sleutel met \\u0065', '"oth\\\\u0065r":1', 1],
  ['een sleutel met \\u0065 zonder STEP-escape', '"oth\\u0065r":1', 1],
  ['een sleutel met een aanhalingsteken en een waarde met een backslash', '"a\\\\"b":"c\\\\\\\\d"', 1],
  ['een sleutel en waarde met \\X2\\', '"\\X2\\00E9\\X0\\t\\X2\\00E9\\X0\\":"\\X2\\00E9\\X0\\"', 1],
  ['een waarde met een tab die geen JSON is', '"other":"a\tb"', 2],
];
for (const [label, other, records] of ESCAPED) {
  const fields: CustomFieldDef[] = [{ id: 'cfd-0', name: 'Veld', type: 'text' }];
  const codes: ActivityCodeType[] = [{ id: 'act-0', name: 'Fase', values: [{ id: 'act-0-v0', code: 'RUW', description: 'd', color: '#ff0000' }] }];
  const content = withOther(structureFile(codes, fields), other);
  assert(structureRecords(content).includes(other), `${label}: het onbekende lid staat erin`);
  await templateCase(`onbekend lid: ${label}`, content, 'Nieuw veld', [other]);
  for (const foreign of [true, false]) {
    await browserDownloads(async downloads => {
      const opened = await open(content, foreign);
      opened.store.getState().addCustomField('Nieuw veld', 'text');
      await opened.store.getState().saveFileAs();
      const [first] = await downloads();
      ok(`onbekend lid: ${label}: Opslaan als, flag ${foreign ? 'aan' : 'uit'}, schrijft`, !!first, JSON.stringify(errors(opened)));
      if (!first) return;
      ok(`onbekend lid: ${label}: Opslaan als, flag ${foreign ? 'aan' : 'uit'}, houdt het lid`, structureRecords(first).includes(other), structureRecords(first));
      ok(`onbekend lid: ${label}: Opslaan als, flag ${foreign ? 'aan' : 'uit'}, ${records === 1 ? 'één structuurrecord met elk lid' : 'het onsplitsbare record, met de nieuwe leden in structureUpdate'}`,
        structureRecords(first).split('\n').length === 1 && first.includes("IFCPROPERTYSINGLEVALUE('structureUpdate'") === (records === 2), structureRecords(first));
      const back = await open(first, foreign);
      ok(`onbekend lid: ${label}: Opslaan als, flag ${foreign ? 'aan' : 'uit'}, heropend: het nieuwe veld`, fieldNames(back).includes('Nieuw veld'), JSON.stringify(fieldNames(back)));
    });
  }
  for (const [edit, how] of [[addField, 'een nieuw veld'], [renameTask, 'een andere taaknaam']] as const) {
    await structureProbe(`onbekend lid: ${label}, ${how}`, content, [
      ['een weggevallen onbekend lid', record => record.replace(`${other},`, '')],
      ['een weggevallen structuurrecord', () => ''],
    ], edit, other);
  }
}

const STRUCTURE_SET = /^(#\d+=IFCPROPERTYSET\('[^']*',#\d+,'OPS_StructureMeta',\$,\()(#\d+)\)\);$/m;
function withStructures(content: string, records: readonly { line: string; at: 'na' | 'voor' }[]): string {
  const set = STRUCTURE_SET.exec(content);
  assert(set, 'de pset OPS_StructureMeta met één lid');
  const ids = records.map((_, k) => `#${99100 + k}`);
  const members = [...ids.filter((_, k) => records[k].at === 'voor'), set[2], ...ids.filter((_, k) => records[k].at === 'na')];
  return withLines(content.replace(set[0], `${set[1]}${members.join(',')}));`), records.map((record, k) => `${ids[k]}=${record.line};`));
}
const plainStructure = (json: Record<string, unknown>) => `IFCPROPERTYSINGLEVALUE('structure',$,IFCTEXT('${JSON.stringify(json)}'),$)`;
const uniqueNameProblems = (content: string) => checkIfcSchema('uitvoer', content).failures.filter(f => f.includes('UniquePropertyNames'));
const FASE: ActivityCodeType[] = [{ id: 'act-0', name: 'Fase', values: [{ id: 'act-0-v0', code: 'RUW', description: 'd', color: '#ff0000' }] }];
const VELD: CustomFieldDef[] = [{ id: 'cfd-0', name: 'Veld', type: 'text' }];
const TAB = '"other":"a\tb"';

async function chainCase(label: string, content: string, steps: readonly [string, (o: Opened) => void][], expect: (o: Opened) => string, kept: readonly string[]) {
  const want = await (async () => { const o = await open(content, false); for (const [, step] of steps) step(o); return expect(o); })();
  const sourceDuplicates = (content.match(/IFCPROPERTYSINGLEVALUE\('structure'/g) ?? []).length - 1;
  for (const route of ['Opslaan als', 'bewaakte merge'] as const) {
    for (const foreign of route === 'bewaakte merge' ? [true] : [false, true]) {
      const name = `${label}, ${route}, flag ${foreign ? 'aan' : 'uit'}`;
      let text = content;
      let stuck = '';
      for (const [how, step] of steps) {
        const opened = await open(text, foreign);
        step(opened);
        if (route === 'bewaakte merge') {
          const out = await save(opened);
          if (typeof out === 'string') { stuck = `${how}: ${out}`; break; }
          text = decode(out);
        } else {
          let written: string | undefined;
          await browserDownloads(async downloads => { await opened.store.getState().saveFileAs(); written = (await downloads())[0]; });
          if (!written) { stuck = `${how}: ${JSON.stringify(errors(opened))}`; break; }
          text = written;
        }
        ok(`${name}, na ${how}: geen dubbele propertynaam die de bron niet al had`, uniqueNameProblems(text).length <= sourceDuplicates, uniqueNameProblems(text).join('; '));
      }
      if (stuck) { ok(`${name}: elke opslag schrijft`, false, stuck); continue; }
      for (const text2 of kept) ok(`${name}: houdt ${text2}`, text.includes(text2), structureRecords(text));
      for (const flag of [false, true]) {
        const back = await open(text, flag);
        ok(`${name}, heropend met de flag ${flag ? 'aan' : 'uit'}: velden en codes`, expect(back) === want, `${expect(back)} tegen ${want}`);
      }
    }
  }
}
const planning = (o: Opened) => JSON.stringify([fieldNames(o), codeNames(o)]);
const describeProject = (o: Opened) => o.store.getState().setProject({ description: 'losse bewerking' });
const renameFirstTask = (o: Opened) => { const task = o.store.getState().tasks[0]; o.store.getState().updateTask(task.id, { name: `${task.name} (anders)` }); };
{
  const onsplitsbaar = withOther(structureFile(FASE, VELD), TAB);
  const toekomst = plainStructure({ activityCodeTypes: FASE, customFieldDefs: VELD, x: 1 });
  await chainCase('twee gedragen structuurrecords: een onsplitsbaar, daarna een met een onbekend lid', withStructures(onsplitsbaar, [{ line: toekomst, at: 'na' }]), [
    ['een nieuw veld', o => o.store.getState().addCustomField('Nieuw veld', 'text')],
    ['een andere taaknaam', renameFirstTask],
  ], planning, [TAB, '"x":1']);
  await chainCase('twee gedragen structuurrecords: een met een onbekend lid, daarna een onsplitsbaar', withStructures(onsplitsbaar, [{ line: toekomst, at: 'voor' }]), [
    ['een nieuw veld', o => o.store.getState().addCustomField('Nieuw veld', 'text')],
    ['een andere taaknaam', renameFirstTask],
    ['de code hernoemd', o => o.store.getState().renameActivityCodeType(o.store.getState().activityCodeTypes[0].id, 'Fase R')],
  ], planning, [TAB, '"x":1']);
}
{
  const METGEZEL: CustomFieldDef[] = [...VELD, { id: 'cfd-1', name: 'Uit de metgezel', type: 'text' }];
  const metSjablonen = (other: string) => structureFile(FASE, METGEZEL).replace(STRUCTURE, (_, open: string, _body: string, close: string) =>
    `${open}{${other},${JSON.stringify({ activityCodeTypes: FASE, customFieldDefs: VELD }).slice(1)}${close}`);
  const splitsbaar = metSjablonen(OTHER);
  const oudeMetgezel = plainStructure({ customFieldDefs: METGEZEL });
  await chainCase('een splitsbaar gedragen record met de tweede structure-property van #1451 erna', withStructures(splitsbaar, [{ line: oudeMetgezel, at: 'na' }]), [
    ['een losse bewerking', describeProject],
    ['een andere taaknaam', renameFirstTask],
    ['de code hernoemd', o => o.store.getState().renameActivityCodeType(o.store.getState().activityCodeTypes[0].id, 'Fase R')],
  ], planning, [OTHER]);
  await chainCase('een onsplitsbaar gedragen record met de tweede structure-property van #1451 erna', withStructures(metSjablonen(TAB), [{ line: oudeMetgezel, at: 'na' }]), [
    ['een losse bewerking', describeProject],
    ['een nieuw veld', o => o.store.getState().addCustomField('Nieuw veld', 'text')],
  ], planning, [TAB]);
}
await chainCase('een onsplitsbaar gedragen record', withOther(structureFile(FASE, VELD), TAB), [
  ['een nieuw veld', o => o.store.getState().addCustomField('Nieuw veld', 'text')],
  ['een losse bewerking', describeProject],
  ['de code hernoemd', o => o.store.getState().renameActivityCodeType(o.store.getState().activityCodeTypes[0].id, 'Fase R')],
], planning, [TAB]);

if (failures.length > 0 || misses > 0) process.exit(1);
checkVoltooid();
