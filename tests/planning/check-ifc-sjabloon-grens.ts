import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { asciiJson } from '@/services/ifc/ifcPsets';
import { readIFC } from '@/services/ifc/ifcReader';
import { noticedUnreadableJson, writeIFC } from '@/services/ifc/ifcWriter';
import { parsedJson } from '@/services/ifc/jsonMembers';
import { unescapeStepQuotes } from '@/services/ifc/stepLexical';
import { decodeStepText } from '@/services/ifc/stepText';
import { stepTextCoding } from '@/services/ifc/stepTextCoding';
import { buildWriteIFCInput } from '@/services/documentData';
import { MergeNeedsPhase2Error } from '@/services/ifc/foreign/mergeErrors';
import { parseOutLine, type OutLine } from '@/services/ifc/foreign/lossCheck';
import { prepareIfcOutput } from '@/state/prepareIfcOutput';
import type { ActivityCodeType, CustomFieldDef } from '@/types/structure';
import { isCostResource } from '@/types/resource';
import { openInStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { lossProbe, openForeign, tryMerge, cloneDomain } from './ifcMergeKern';
import { checkVoltooid } from './checkKit';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
installDeterminism();
const encode = (content: string) => new TextEncoder().encode(content);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
let failures = 0;
const ok = (label: string, pass: boolean, detail = '') => {
  if (pass) console.log(`OK ${label}`);
  else { failures++; console.log(`XX ${label}${detail ? `: ${detail}` : ''}`); }
};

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

let seed = 4242;
const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
const word = (special: number) => {
  let out = '';
  for (let i = 1 + Math.floor(random() * 6); i > 0; i--) out += random() < special * 2 ? pick(['"', '\\', "'", '\\\\', '\\S\\', '}', ',']) : pick(['a', 'B', ' ', '-', '1', 'ü']);
  return out.trim() || 'x';
};
const readable = (json: string) => parsedJson(decodeStepText(asciiJson(json))).ok;
const VELDEN = ['Quote "field"', 'Nieuw veld', 'C:\\map\\', "O'Neil"];

function sample(): { content: string; first: string } | undefined {
  const used = new Set<string>();
  const unique = (special: number) => { let name = word(special); while (used.has(name)) name += '1'; used.add(name); return name; };
  const activityCodeTypes: ActivityCodeType[] = Array.from({ length: 1 + Math.floor(random() * 3) }, (_, i) => ({
    id: `act-${i}`, name: unique(0.15),
    values: Array.from({ length: Math.floor(random() * 3) }, (_, k) => ({ id: `act-${i}-v${k}`, code: unique(0.05), description: word(0.15), color: '#ff0000' })),
  }));
  const customFieldDefs: CustomFieldDef[] = Array.from({ length: Math.floor(random() * 3) }, (_, i) => ({ id: `cfd-${i}`, name: unique(0.15), type: 'text' }));
  const first = pick(VELDEN);
  if (readable(JSON.stringify({ activityCodeTypes, customFieldDefs }))) return undefined;
  return { content: structureFile(activityCodeTypes, customFieldDefs), first };
}

type Opened = Awaited<ReturnType<typeof openInStore>>;
const open = (bytes: Uint8Array, foreign: boolean) => openInStore(bytes, 'plan.ifc', { ifcForeignContent: foreign });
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

async function templateCase(label: string, content: string, first: string) {
  assert.equal(stepTextCoding(content), 'gemengd', `${label}: gemengd`);
  const opened = await open(encode(content), true);
  const names = fieldNames(opened), codes = codeNames(opened), notices = noticed(opened);
  opened.store.getState().addCustomField(first, 'text');
  const once = await save(opened);
  if (typeof once === 'string') { ok(`${label}: de eerste opslag schrijft`, false, once); return; }
  for (const flag of [true, false]) {
    const back = await open(once, flag);
    ok(`${label}: na de eerste opslag, flag ${flag ? 'aan' : 'uit'}: velden`, JSON.stringify(fieldNames(back)) === JSON.stringify([...names, first]), JSON.stringify(fieldNames(back)));
    ok(`${label}: na de eerste opslag, flag ${flag ? 'aan' : 'uit'}: codes`, JSON.stringify(codeNames(back)) === JSON.stringify(codes), JSON.stringify(codeNames(back)));
    ok(`${label}: na de eerste opslag, flag ${flag ? 'aan' : 'uit'}: geen nieuwe melding`, noticed(back) <= notices, `${noticed(back)} tegen ${notices}`);
  }
  const again = await open(once, true);
  again.store.getState().addCustomField('Tweede veld', 'text');
  const twice = await save(again);
  if (typeof twice === 'string') { ok(`${label}: de tweede opslag schrijft`, false, twice); return; }
  const last = await open(twice, true);
  ok(`${label}: na de tweede opslag: velden en codes`, JSON.stringify([fieldNames(last), codeNames(last)])
    === JSON.stringify([[...names, first, 'Tweede veld'], codes]), JSON.stringify([fieldNames(last), codeNames(last)]));
}

const explicit: [string, ActivityCodeType[], CustomFieldDef[], string][] = [
  ['codetype met twee backslashes, heel record standaard leesbaar', [{ id: 'act-0', name: '\\\\', values: [{ id: 'act-0-v0', code: 'A\\\\B', description: 'd', color: '#ff0000' }] }],
    [{ id: 'cfd-0', name: 'Veld', type: 'text' }], 'Nieuw veld'],
  ['codetype met twee backslashes, standaard leesbaar', [{ id: 'act-0', name: '\\\\', values: [] }],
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

const SAMPLES = 40;
let samples = 0;
for (let tries = 0; samples < SAMPLES; tries++) {
  assert(tries < 2000, 'genoeg onleesbare monsters');
  const s = sample();
  if (!s) continue;
  samples++;
  await templateCase(`sjabloon: monster ${samples}`, s.content, s.first);
}

const GRENS = readFileSync(join(root, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc'), 'utf8');
const BIG_ROWS = "#2147483646=IFCPROPERTYSINGLEVALUE('Grens',$,IFCLABEL('x'),$);\n#2147483647=IFCPROPERTYSINGLEVALUE('Los',$,IFCLABEL('y'),$);";
const withBigRows = GRENS.replace('(#397,#398));', '(#397,#398,#2147483646));').replace('ENDSEC;\nEND-ISO', `${BIG_ROWS}\nENDSEC;\nEND-ISO`);
assert.notEqual(withBigRows, GRENS, 'de grensrijen staan erin');
const stepIds = (text: string) => [...text.matchAll(/^#(\d+)=/gm)].map(m => Number(m[1]));
for (const [label, content] of [['vreemde rijen op #2147483646 en #2147483647', withBigRows],
  ['commentaar met #2147483600', GRENS.replace('#354=IFCWALL(', '/* #2147483600 */\n#354=IFCWALL(')]] as const) {
  const opened = await open(encode(content), true);
  const resource = opened.store.getState().resources.find(r => !isCostResource(r))!;
  const rate = (resource.costPerHour ?? 0) + 7;
  opened.store.getState().updateResource(resource.id, { costPerHour: rate });
  const out = await save(opened);
  if (typeof out === 'string') { ok(`id-grens: ${label}: een tariefwijziging schrijft`, false, out); continue; }
  const text = decode(out), ids = stepIds(text);
  ok(`id-grens: ${label}: elk #id één keer`, new Set(ids).size === ids.length);
  ok(`id-grens: ${label}: geen #id boven 2147483647`, ids.every(id => id <= 2147483647));
  ok(`id-grens: ${label}: de bewaarde regels staan byte-gelijk`, content.includes('#2147483646=') ? text.includes(BIG_ROWS) : text.includes('/* #2147483600 */'));
  const sourceNumbers = new Set([...content.matchAll(/#(\d+)/g)].map(m => Number(m[1])));
  const fresh = ids.filter(id => !stepIds(content).includes(id));
  ok(`id-grens: ${label}: een nieuw #id komt nergens in de bron voor`, fresh.length > 0 && fresh.every(id => !sourceNumbers.has(id)), `${fresh.length}`);
  const back = await open(out, true);
  ok(`id-grens: ${label}: het tarief na heropenen`, back.store.getState().resources.find(r => r.name === resource.name)?.costPerHour === rate);
}

{
  const content = structureFile([{ id: 'act-0', name: 'Fase', values: [{ id: 'act-0-v0', code: 'RUW', description: 'C:\\Site\\', color: '#aabbcc' }] }],
    [{ id: 'cfd-0', name: 'Veld', type: 'text' }]);
  const source = await openForeign(encode(content));
  const edited = cloneDomain(source);
  edited.customFieldDefs = [...(edited.customFieldDefs ?? []), { id: 'cfd-nieuw', name: 'Nieuw', type: 'text' }];
  const merged = await tryMerge(edited, source.ifcSource!);
  assert(merged.ok, 'de merge schrijft het nieuwe veld');
  const lines = (bytes: Uint8Array) => decode(bytes).split('\n').map(line => parseOutLine(line.replace(/\r$/, ''))).filter((l): l is OutLine => !!l);
  const probe = await lossProbe(source.ifcSource!.bytes, edited, merged.bytes);
  const structureId = /^#(\d+)=IFCPROPERTYSINGLEVALUE\('structure'/m.exec(content)![1];
  const structureChunk = probe.index.chunkOf(structureId);
  assert(structureChunk >= 0, 'het structuurrecord van de bron');
  ok('structuurregel: de echte uitvoer houdt het structuurrecord', !probe.run(lines(merged.bytes), edited).includes(structureChunk), probe.details.join('; '));
  const written = decode(merged.bytes);
  const structure = /IFCPROPERTYSINGLEVALUE\('structure',\$,IFCTEXT\('((?:[^']|'')*)'\),\$\)/.exec(written);
  assert(structure && structure[1].includes('"activityCodeTypes"'), 'de structuur draagt de codes');
  const withoutCodes = written.replace(structure[0], structure[0].replace(/"activityCodeTypes":\[[\s\S]*?\]\}\],/, ''));
  assert.notEqual(withoutCodes, written, 'de nagebootste fout laat het lid met de codes vallen');
  ok('structuurregel: een weggevallen gedragen lid weigert op het structuurrecord', probe.run(lines(encode(withoutCodes)), edited).includes(structureChunk));
  const renamedCodes = written.replace(structure[0], structure[0].replace('"name":"Fase"', '"name":"Anders"'));
  assert.notEqual(renamedCodes, written, 'de nagebootste fout verandert het lid met de codes');
  ok('structuurregel: een veranderd gedragen lid weigert op het structuurrecord', probe.run(lines(encode(renamedCodes)), edited).includes(structureChunk));
}

if (failures > 0) { console.log(`XX ${failures} fouten`); process.exit(1); }
checkVoltooid();
