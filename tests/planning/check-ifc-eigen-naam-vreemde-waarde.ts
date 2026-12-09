import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readIFC } from '@/services/ifc/ifcReader';
import { OPS_JSON_PROPS, OWN_VALUE_KINDS, typedValueKind, PSET_OWNER_KIND, PSET, type OwnValueKind, type PsetOwnerKind } from '@/services/ifc/ifcPsets';
import { writeIFC } from '@/services/ifc/ifcWriter';
import type { ActivityCodeType, CustomFieldDef } from '@/types/structure';
import { buildWriteIFCInput } from '@/services/documentData';
import { MergeNeedsPhase2Error } from '@/services/ifc/foreign/mergeErrors';
import { IfcCarriedJsonConflictError } from '@/services/ifc/ifcErrors';
import { classify } from '@/services/ifc/foreign/classify';
import { scanStep } from '@/services/ifc/foreign/stepScanner';
import { prepareIfcOutput } from '@/state/prepareIfcOutput';
import { openInStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';
import { checkIfcSchema } from './ifcSchemaCheck';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const reseed = installDeterminism();
const encode = (content: string) => new TextEncoder().encode(content);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const withLines = (content: string, lines: readonly string[]) => {
  const end = content.lastIndexOf('ENDSEC;');
  return content.slice(0, end) + lines.join('\n') + '\n' + content.slice(end);
};

const BRON = readIFC(readFileSync(join(root, 'tests/planning/fixtures/ifc-arity-oude-writer.ifc'), 'utf8'));
const FASE: ActivityCodeType[] = [{ id: 'act-0', name: 'Fase', values: [{ id: 'act-0-v0', code: 'RUW', description: 'd', color: '#ff0000' }] }];
const VELD: CustomFieldDef[] = [{ id: 'cfd-0', name: 'Veld', type: 'text' }];
const eigen = writeIFC({ ...BRON, tasks: BRON.tasks.map(t => ({ ...t, activityCodes: undefined, customFields: undefined })), activityCodeTypes: FASE, customFieldDefs: VELD });

type Opened = Awaited<ReturnType<typeof openInStore>>;
const open = (content: string, foreign: boolean) => openInStore(encode(content), 'plan.ifc', { ifcForeignContent: foreign });
const fieldNames = (o: Opened) => o.store.getState().customFieldDefs.map(d => d.name);

let misses = 0;
const ok = (label: string, pass: boolean, detail = '') => {
  if (pass) console.log(`OK ${label}`);
  else { misses++; console.log(`XX ${label}${detail ? `: ${detail}` : ''}`); }
};

async function save(o: Opened): Promise<Uint8Array | string> {
  const state = o.store.getState();
  try {
    const out = await prepareIfcOutput(state as never, buildWriteIFCInput(state, 'merge'));
    return out.prepared ? out.prepared.bytes : encode(out.content!);
  } catch (error) {
    if (error instanceof MergeNeedsPhase2Error || error instanceof IfcCarriedJsonConflictError) return `${error.name}: ${error.message}`;
    throw error;
  }
}

function inSet(content: string, setName: string, line: string): string {
  const set = new RegExp(`^(#\\d+=IFCPROPERTYSET\\('[^']*',#\\d+,'${setName}',\\$,\\()([^)]*)\\)\\);$`, 'm').exec(content);
  assert(set, `de pset ${setName}`);
  return withLines(content.replace(set[0], `${set[1]}${set[2]},#99100));`), [`#99100=${line};`]);
}

const foreignMembers = (content: string) => classify(scanStep(encode(content))).foreignMembers.length;

{
  const note = "IFCPROPERTYSINGLEVALUE('structureUpdate',$,IFCLABEL('Owner note'),$)";
  const content = inSet(eigen, 'OPS_StructureMeta', note);
  ok('geval 1: de notitie onder structureUpdate is een vreemd lid', foreignMembers(content) === 1, String(foreignMembers(content)));
  const opened = await open(content, true);
  ok('geval 1: de lezer hangt een vreemde bron aan', !!opened.store.getState().ifcSource, '');
  opened.store.getState().addCustomField('Nieuw', 'text');
  const out = await save(opened);
  if (typeof out === 'string') ok('geval 1: de opslag schrijft', false, out);
  else {
    const text = decode(out);
    ok('geval 1: de opslag houdt de notitie', text.includes("IFCLABEL('Owner note')"));
    const back = await open(text, true);
    ok('geval 1: heropend: het nieuwe veld', JSON.stringify(fieldNames(back)) === JSON.stringify(['Veld', 'Nieuw']), JSON.stringify(fieldNames(back)));
  }
}

const TAB = '"other":"a\tb"';
const unsplit = eigen.replace(/(IFCPROPERTYSINGLEVALUE\('structure',\$,IFCTEXT\(')\{/, (_, open: string) => `${open}{${TAB},`);
const updateLine = (body: string) => `IFCPROPERTYSINGLEVALUE('structureUpdate',$,IFCTEXT('${body}'),$)`;
const VELD_JSON = '[{"id":"cfd-0","name":"Veld","type":"text"}]';
const PAYLOAD = '"payload":"C:\\\\map\\\\x"';
const carriedNames = (o: Opened) => (o.store.getState().ifcUnreadableJson ?? []).flatMap(e => e.values).map(v => v.name);
const structureLines = (text: string) => text.split('\n').filter(l => /'structure(Update)?'/.test(l)).join('\n');
const addField = (o: Opened) => o.store.getState().addCustomField('Nieuw', 'text');
const renameTask = (o: Opened) => { const task = o.store.getState().tasks[0]; o.store.getState().updateTask(task.id, { name: `${task.name} (anders)` }); };

async function updateCase(label: string, content: string, edit: (o: Opened) => void, expect: { kept?: string; fields?: string[]; refused?: true }) {
  for (const foreign of [false, true]) {
    const name = `${label}, flag ${foreign ? 'aan' : 'uit'}`;
    const opened = await open(content, foreign);
    ok(`${name}: de lezer draagt structureUpdate`, carriedNames(opened).includes('structureUpdate'), JSON.stringify(carriedNames(opened)));
    edit(opened);
    const out = await save(opened);
    if (expect.refused) { ok(`${name}: de opslag weigert met een reden`, typeof out === 'string' && out.startsWith('IfcCarriedJsonConflictError'), typeof out === 'string' ? out : 'geschreven'); continue; }
    if (typeof out === 'string') { ok(`${name}: de opslag schrijft`, false, out); continue; }
    const text = decode(out);
    if (expect.kept) ok(`${name}: de opslag houdt ${expect.kept}`, text.includes(expect.kept), structureLines(text));
    ok(`${name}: hooguit één structureUpdate`, (text.match(/'structureUpdate'/g) ?? []).length <= 1, structureLines(text));
    for (const flag of [false, true]) {
      const back = await open(text, flag);
      ok(`${name}, heropend met de flag ${flag ? 'aan' : 'uit'}: de velden`, JSON.stringify(fieldNames(back)) === JSON.stringify(expect.fields), JSON.stringify(fieldNames(back)));
    }
  }
}

await updateCase('geval 2: onsplitsbaar structure, onleesbare structureUpdate met payload, nieuw veld',
  inSet(unsplit, 'OPS_StructureMeta', updateLine(`{"customFieldDefs":${VELD_JSON},${PAYLOAD}}`)), addField, { kept: PAYLOAD, fields: ['Veld', 'Nieuw'] });
await updateCase('geval 2: zelfde bestand, een bewerking zonder structuur',
  inSet(unsplit, 'OPS_StructureMeta', updateLine(`{"customFieldDefs":${VELD_JSON},${PAYLOAD}}`)), renameTask, { kept: PAYLOAD, fields: ['Veld'] });
await updateCase('geval 3: leesbaar structure, onleesbare structureUpdate met payload, nieuw veld',
  inSet(eigen, 'OPS_StructureMeta', updateLine(`{"customFieldDefs":${VELD_JSON},${PAYLOAD}}`)), addField, { kept: PAYLOAD, fields: ['Veld', 'Nieuw'] });
await updateCase('geval 4: onsplitsbare structureUpdate, nieuw veld',
  inSet(unsplit, 'OPS_StructureMeta', updateLine(`{"customFieldDefs":${VELD_JSON},"payload":"C:\\\\map\\\\x}`)), addField, { refused: true });
await updateCase('geval 5: leesbaar structure, onsplitsbare structureUpdate, nieuw veld',
  inSet(eigen, 'OPS_StructureMeta', updateLine(`{"customFieldDefs":${VELD_JSON},"payload":"C:\\\\map\\\\x}`)), addField, { kept: 'map', fields: ['Veld', 'Nieuw'] });
const ONBEKEND = '"vendorKey":"bewaar mij"';
await updateCase('geval 6: leesbare structureUpdate met een onbekende sleutel, nieuw veld',
  inSet(eigen, 'OPS_StructureMeta', updateLine(`{"customFieldDefs":${VELD_JSON},${ONBEKEND}}`)), addField, { kept: ONBEKEND, fields: ['Veld', 'Nieuw'] });
await updateCase('geval 6: zelfde bestand, een bewerking zonder structuur',
  inSet(eigen, 'OPS_StructureMeta', updateLine(`{"customFieldDefs":${VELD_JSON},${ONBEKEND}}`)), renameTask, { kept: ONBEKEND, fields: ['Veld'] });
await updateCase('geval 4: onsplitsbare structureUpdate, een bewerking zonder structuur',
  inSet(unsplit, 'OPS_StructureMeta', updateLine(`{"customFieldDefs":${VELD_JSON},"payload":"C:\\\\map\\\\x}`)), renameTask, { kept: 'map', fields: ['Veld'] });


const PSET_LINE = /^#(\d+)=IFCPROPERTYSET\('[^']*',#(\d+),'(OPS_\w+)',\$,\(([^)]*)\)\);$/gm;
const REL_LINE = /^#\d+=IFCRELDEFINESBYPROPERTIES\('[^']*',#\d+,[^,]*,[^,]*,\(([^)]*)\),#(\d+)\);$/gm;
const psetsIn = (content: string) => [...content.matchAll(PSET_LINE)].map(m => ({ id: m[1], oh: m[2], name: m[3], line: m[0], members: m[4] }));
const relsIn = (content: string) => [...content.matchAll(REL_LINE)].map(m => ({ objects: m[1].split(',').map(x => x.trim().slice(1)), pset: m[2] }));
const OWNER_PSET: Record<PsetOwnerKind, string> = {
  task: PSET.TaskIdentity, project: PSET.ProjectSettings, schedule: PSET.Baselines, calendar: PSET.Calendar, resource: PSET.Resource,
};
const guid = (k: number) => `0probe${String(k).padStart(16, '0')}`;

function withProbe(content: string, setName: string, name: string, value: string): string {
  const kind = PSET_OWNER_KIND[(Object.keys(PSET) as (keyof typeof PSET)[]).find(k => PSET[k] === setName)!];
  const sets = psetsIn(content), rels = relsIn(content);
  const ownerSet = sets.find(set => set.name === OWNER_PSET[kind]);
  assert(ownerSet, `een pset ${OWNER_PSET[kind]}`);
  const owner = rels.find(rel => rel.pset === ownerSet.id && rel.objects.length === 1)!.objects[0];
  const prop = `#99300=IFCPROPERTYSINGLEVALUE('${name}',$,${value},$);`;
  const existing = sets.find(set => set.name === setName && rels.some(rel => rel.pset === set.id && rel.objects.length === 1 && rel.objects[0] === owner));
  if (existing) {
    return withLines(content.replace(existing.line, existing.line.replace(/\)\);$/, ',#99300));')), [prop]);
  }
  return withLines(content, [prop, `#99301=IFCPROPERTYSET('${guid(1)}',#${ownerSet.oh},'${setName}',$,(#99300));`,
    `#99302=IFCRELDEFINESBYPROPERTIES('${guid(2)}',#${ownerSet.oh},$,$,(#${owner}),#99301);`]);
}

const PROBES: readonly { readonly label: string; readonly value: string; readonly own: (kind: OwnValueKind, setName: string, name: string) => boolean }[] = [
  { label: 'geen waarde', value: '$', own: () => true },
  { label: 'boolean', value: 'IFCBOOLEAN(.T.)', own: kind => kind === 'boolean' || kind === 'any' },
  { label: 'getal', value: 'IFCREAL(2.5)', own: kind => kind === 'number' || kind === 'any' },
  { label: 'notitie', value: "IFCLABEL('Owner note')", own: (kind, setName, name) => kind === 'text' || kind === 'any'
    || (kind === 'json' && setName === PSET.StructureMeta && name === 'structure') },
  { label: 'JSON', value: "IFCTEXT('[1]')", own: kind => kind !== 'boolean' && kind !== 'number' },
  { label: 'deels JSON', value: "IFCTEXT('{\"x\":[1],\"payload\":broken}')", own: (kind, setName) => kind === 'text' || kind === 'any'
    || (kind === 'json' && setName === PSET.StructureMeta) },
];
const sortedJson = (value: unknown) => JSON.stringify(value, (_, v: unknown) => (v instanceof Set ? [...v].sort() : v instanceof Map ? [...v].sort() : v));
const stableIds = (text: string) => text.replace(/-mw97lhc0[0-9a-z]*/g, '-id');
const readOf = (content: string) => { reseed(1); try { return stableIds(sortedJson(readIFC(content))); } catch (error) { return `fout: ${(error as Error).message}`; } };

const WITH_PYTHON = process.env.OPS_IFC_PYTHON === '1';
const pyDir = WITH_PYTHON ? mkdtempSync(join(tmpdir(), 'ops-eigen-naam-')) : '';
function pythonMembers(content: string): number[] | string {
  const path = join(pyDir, 'probe.ifc');
  writeFileSync(path, content);
  const r = spawnSync('python3', ['-I', join(root, 'scripts', 'proef', 'classify-v9.py'), path, '--json'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0) return (r.stderr || r.stdout).trim().split('\n').pop() ?? '';
  return JSON.parse(r.stdout.split('\n').find(l => l.startsWith('{')) ?? '{}').vreemde_leden;
}
const jsonKinds = new Set<string>();
let names = 0;
for (const [setName, kinds] of Object.entries(OWN_VALUE_KINDS) as [string, Readonly<Record<string, OwnValueKind>>][]) {
  for (const [name, kind] of Object.entries(kinds)) {
    names++;
    if (kind === 'json') jsonKinds.add(`${setName}.${name}`);
    const absent = readOf(withProbe(eigen, setName, name, '$'));
    for (const probe of PROBES) {
      const content = withProbe(eigen, setName, name, probe.value);
      const members = classify(scanStep(encode(content))).foreignMembers.length;
      const own = probe.own(kind, setName, name);
      ok(`${setName}.${name} (${kind}), ${probe.label}: ${own ? 'eigen' : 'vreemd lid'}`, members === (own ? 0 : 1), `${members} vreemde leden`);
      if (WITH_PYTHON) {
        const py = pythonMembers(content);
        ok(`${setName}.${name} (${kind}), ${probe.label}: classify-v9.py ziet hetzelfde`, Array.isArray(py) && py.length === members, JSON.stringify(py));
      }
      if (!own) {
        const seen = readOf(content);
        let at = 0;
        while (at < seen.length && seen[at] === absent[at]) at++;
        ok(`${setName}.${name} (${kind}), ${probe.label}: de lezer laat het vreemde lid liggen`, seen === absent, `${absent.slice(at - 80, at + 80)} || ${seen.slice(at - 80, at + 80)}`);
      }
    }
  }
}
const registered = [...OPS_JSON_PROPS].flatMap(([setName, props]) => [...props].map(name => `${setName}.${name}`));
const JSON_AS_OTHER = ['OPS_Calendar.P6NonWorkPenaltyDates', 'OPS_Calendar.WorkingExceptionKeysV1'];
ok('elke JSON-soort staat in OPS_JSON_PROPS', [...jsonKinds].every(key => registered.includes(key)), [...jsonKinds].filter(key => !registered.includes(key)).join(', '));
ok('elk OPS_JSON_PROPS-lid is JSON, op de twee gelezen uitzonderingen na', JSON.stringify(registered.filter(key => !jsonKinds.has(key)).sort()) === JSON.stringify(JSON_AS_OTHER),
  registered.filter(key => !jsonKinds.has(key)).join(', '));
console.log(`${names} vaste eigen propertynamen, elk met ${PROBES.length} waarden${WITH_PYTHON ? ', ook tegen classify-v9.py' : ''}`);
if (WITH_PYTHON) rmSync(pyDir, { recursive: true, force: true });

const SHAPES: readonly [string, string, string, string][] = [
  ['boolean', PSET.Hammock, 'IsHammock', "IFCLABEL('Owner note')"],
  ['getal', PSET.Leveling, 'LevelingDelay', "IFCLABEL('Owner note')"],
  ['tekst', PSET.Resume, 'Resume', 'IFCBOOLEAN(.T.)'],
  ['JSON', PSET.TaskNotes, 'Notes', "IFCLABEL('Owner note')"],
  ['JSON bij het project', PSET.Library, 'pool', "IFCTEXT('{\"pool\":broken')"],
];
const OWN_EDITS: Record<string, (o: Opened) => void> = {
  IsHammock: o => { for (const task of o.store.getState().tasks) o.store.getState().updateTask(task.id, { isHammock: true }); },
  Notes: o => { for (const task of o.store.getState().tasks) o.store.getState().updateTask(task.id, { notes: [{ id: 'n1', text: 'eigen', done: false }] }); },
};
const uniqueNameProblems = (content: string) => checkIfcSchema('uitvoer', content).failures.filter(f => f.includes('UniquePropertyNames'));
for (const [shape, setName, name, value] of SHAPES) for (const edit of ['een andere taaknaam', ...(OWN_EDITS[name] ? ['dezelfde naam eigen gevuld'] : [])]) {
  const label = `soort ${shape} (${setName}.${name}), ${edit}`;
  const content = withProbe(eigen, setName, name, value);
  const opened = await open(content, true);
  ok(`${label}: de lezer hangt een vreemde bron aan`, !!opened.store.getState().ifcSource);
  if (edit === 'een andere taaknaam') renameTask(opened);
  else OWN_EDITS[name](opened);
  const out = await save(opened);
  if (edit !== 'een andere taaknaam') { ok(`${label}: de opslag weigert met een reden`, typeof out === 'string' && /vreemd-lid/.test(out), typeof out === 'string' ? out : 'geschreven'); continue; }
  if (typeof out !== 'string') ok(`${label}: geen dubbele propertynaam`, uniqueNameProblems(decode(out)).length === 0, uniqueNameProblems(decode(out)).join('; '));
  if (typeof out === 'string') { ok(`${label}: de opslag schrijft`, false, out); continue; }
  const text = decode(out);
  const kept = text.split('\n').find(line => line.includes(`IFCPROPERTYSINGLEVALUE('${name}',$,${value},$)`));
  ok(`${label}: de opslag houdt het vreemde lid`, !!kept);
  ok(`${label}: heropend is het nog een vreemd lid`, classify(scanStep(out)).foreignMembers.length === 1, String(classify(scanStep(out)).foreignMembers.length));
  const again = await open(text, true);
  ok(`${label}: heropend dezelfde planning als de bewerkte`, sortedJson(again.store.getState().tasks.map(t => [t.name, t.notes, t.isHammock, t.levelingDelay, t.time.resume]))
    === sortedJson(opened.store.getState().tasks.map(t => [t.name, t.notes, t.isHammock, t.levelingDelay, t.time.resume])));
}

{
  const vormen = [
    "IFCPROPERTYSINGLEVALUE('A',$,IFCBOOLEAN(.T.),$)", "IFCPROPERTYSINGLEVALUE('A' , 'b' ,  IFCREAL( 1.5E3 ) , $ )",
    "IFCPROPERTYSINGLEVALUE('A',$,IFCLABEL('x,y)(''z'),$)", "IFCPROPERTYSINGLEVALUE('A',$,IFCTEXT('{\\\"a\\\":1}'),$)",
    "IFCPROPERTYSINGLEVALUE('A',$,/* c, ) */IFCINTEGER(3),$)", "IFCPROPERTYSINGLEVALUE('A',$,IFCLABEL('é,中'),$)",
    "IFCPROPERTYSINGLEVALUE('A',$,$,$)", "IFCPROPERTYSINGLEVALUE('A',$)",
    "IFCPROPERTYSINGLEVALUE('A',$,IFCX((1,2)),$)", "IFCPROPERTYSINGLEVALUE('A',$,IFCLABEL('a'),$,'extra')",
    "IFCPROPERTYSINGLEVALUE('A',$,ifcBoolean ( .F. ) ,$)", "IFCPROPERTYSINGLEVALUE('A',$,IFCLOGICAL(.U.),$)", "IFCPROPERTYSINGLEVALUE('A',$,IFCREAL(12abc),$)",
    "IFCPROPERTYSINGLEVALUE('A',$,IFC(1),$)", "IFCPROPERTYSINGLEVALUE('A',$,IFCREAL(),$)", "IFCPROPERTYSINGLEVALUE('A',$,IFCREAL($),$)",
    "IFCPROPERTYSINGLEVALUE('A',$,'los',$)", "IFCPROPERTYSINGLEVALUE('A',$,IFCREAL(1)x,$)", "IFCPROPERTYSINGLEVALUE('A',$,IFCREAL(-.5e-2),$)",
  ];
  const bronnen = [encode(eigen), encode(withLines(eigen, vormen.map((v, k) => `#${99200 + k}=${v};`))),
    ...readdirSync(join(root, 'tests/fixtures/ifc-foreign')).filter(f => f.endsWith('.ifc')).map(f => new Uint8Array(readFileSync(join(root, 'tests/fixtures/ifc-foreign', f))))];
  let compared = 0, fallback = 0;
  const differ: string[] = [];
  for (const content of bronnen) {
    const index = scanStep(content);
    for (let i = 0; i < index.count; i++) {
      if (!index.isEntity(i) || index.type(i) !== 'IFCPROPERTYSINGLEVALUE') continue;
      compared++;
      const fast = index.propertyValueKind(i), slow = typedValueKind(index.argTokens(i)?.[2] ?? '');
      if (fast === undefined) { fallback++; continue; }
      if (fast !== slow) differ.push(`${index.idLabel(i)}: ${JSON.stringify(fast)} ≠ ${JSON.stringify(slow)}`);
    }
  }
  ok(`propertyValueKind leest dezelfde soort als typedValueKind (${compared} properties, ${fallback} via argTokens)`, differ.length === 0 && compared - fallback > vormen.length, differ.slice(0, 5).join(' | '));
}

if (misses > 0) process.exit(1);
checkVoltooid();
