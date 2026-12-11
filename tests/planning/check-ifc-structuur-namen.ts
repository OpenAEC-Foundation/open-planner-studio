import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify } from '@/services/ifc/foreign/classify';
import { readIfcBytes, readIfcBytesDetailed } from '@/services/ifc/foreign/ifcBytesRoute';
import { describeIfcEdits, type IfcEdit } from '@/services/ifc/foreign/mergeEditIntent';
import { prepareIfcWrite } from '@/services/ifc/foreign/mergeWriter';
import { scanForeignStep } from '@/services/ifc/foreign/oldOwnHeader';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { indexOfStepDataSection } from '@/services/ifc/stepDataSection';
import { stepStringEnd, unescapeStepQuotes } from '@/services/ifc/stepLexical';
import { decodeStepText } from '@/services/ifc/stepText';
import { stepTextCoding } from '@/services/ifc/stepTextCoding';
import type { ActivityCodeType, CustomFieldDef } from '@/types/structure';
import { cloneDomain } from './ifcMergeKern';
import { loadStore, openInStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';
import { taskNameComparisonSource, writeTaskNameCandidate } from './ifcTaskNameComparison';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const reseed = installDeterminism();
const encode = (content: string) => new TextEncoder().encode(content);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const withLines = (content: string, lines: readonly string[]) => {
  const end = content.lastIndexOf('ENDSEC;');
  return content.slice(0, end) + lines.join('\n') + '\n' + content.slice(end);
};
const swap = (content: string, from: string, to: string) => {
  assert(content.includes(from), `de bron bevat ${from}`);
  return content.split(from).join(to);
};

let passed = 0, failed = 0;
async function check(label: string, run: () => Promise<void>) {
  try { await run(); passed++; console.log(`OK ${label}`); }
  catch (error) { failed++; console.error(`XX ${label}`, error); }
}

type Opened = Awaited<ReturnType<typeof openInStore>>;
const FLAGS = [false, true] as const;
const flagName = (on: boolean) => (on ? 'aan' : 'uit');
const open = (content: string, foreign: boolean) => openInStore(encode(content), 'plan.ifc', { ifcForeignContent: foreign });
const saveAs = async (o: Opened) => {
  const source = o.store.getState().ifcSource;
  return decode(source ? (await prepareIfcWrite(cloneDomain(o.snapshot(o.store)), source)).bytes : encode(writeIFC(cloneDomain(o.snapshot(o.store)))));
};
const unreadable = (o: Opened) => o.store.getState().ifcUnreadableJson?.flatMap(entry => entry.values).filter(value => value.pset === 'OPS_StructureMeta') ?? [];

const OPS_02_APP = "#5=IFCAPPLICATION(#4,'0.2','Open Planner Studio','OPS');";
const OPS_01_APP = "#5=IFCAPPLICATION(#4,'0.1','Open Planner Studio','OPS');";
const REVIT = "#99001=IFCAPPLICATION(#4,'2026','Revit','REVIT');";

function withoutLaterKeys(content: string): string {
  const ids = [...content.matchAll(/^#(\d+)=IFCPROPERTYSINGLEVALUE\('WorkingExceptionKeysV1',.*\n/gm)];
  let out = content;
  for (const [line, id] of ids) {
    out = out.replace(line, '').replace(new RegExp(`([(,])#${id}([,)])`), (_, before: string, after: string) => (before === '(' ? before : after === ')' ? after : ','));
  }
  return out;
}

function ops01Text(text: string): string {
  if (!/^[[{]/.test(text)) return text;
  try {
    return JSON.stringify(JSON.parse(text));
  } catch {
    return text;
  }
}

function literalFile(standard: string): string {
  const content = withoutLaterKeys(standard);
  const dataAt = indexOfStepDataSection(content, true);
  const parts = [content.slice(0, dataAt)];
  let from = dataAt;
  for (let i = dataAt; i < content.length; i++) {
    if (content.charCodeAt(i) !== 0x27) continue;
    const close = stepStringEnd(content, i);
    assert(close > i, 'een gesloten tekst');
    parts.push(content.slice(from, i), `'${ops01Text(decodeStepText(unescapeStepQuotes(content.slice(i + 1, close)))).replace(/'/g, "''")}'`);
    i = close;
    from = close + 1;
  }
  parts.push(content.slice(from));
  return withLines(swap(parts.join(''), OPS_02_APP, OPS_01_APP), [REVIT]);
}

type Assignments = { codes: string[]; fields: string[] }[];
function assignments(o: Opened): Assignments {
  const s = o.store.getState();
  return s.tasks.map(task => ({
    codes: s.activityCodeTypes.flatMap((type, t) => {
      const valueId = task.activityCodes?.[type.id];
      const v = type.values.findIndex(value => value.id === valueId);
      return valueId === undefined ? [] : [`${t}:${v}`];
    }),
    fields: s.customFieldDefs.flatMap((def, d) => (task.customFields?.[def.id] === undefined ? [] : [`${d}`])),
  }));
}

const ARITY = readFileSync(join(root, 'tests/planning/fixtures/ifc-arity-oude-writer.ifc'), 'utf8');
const PROBE = withLines(swap(swap(swap(swap(ARITY, OPS_02_APP, OPS_01_APP),
  '"description":"Ruwbouw","color":"#884400"', '"description":"C:\\\\Site","color":"#aabbcc"'),
  '"name":"Fase"', '"name":"Phase \\\\\\\\ server"'), "'Fase'", "'Phase \\\\ server'"), [REVIT]);

const PROBES = [
  ['een per lid deelbare codestructuur', PROBE],
  ['een ondeelbare codestructuur', swap(PROBE, '"customFieldDefs":', '"to\\\\u0065":"\\\\X2\\\\00FC\\\\X0\\\\","customFieldDefs":')],
] as const;
for (const [omschrijving, probe] of PROBES) for (const foreign of FLAGS) {
  await check(`bevinding 1 van ronde 4: gemengd 0.1-bestand met codetype Phase \\\\ server en ${omschrijving} die onleesbaar is, flag ${flagName(foreign)}: de toewijzing blijft na een andere wijziging, opslaan en heropenen`, async () => {
    assert.equal(stepTextCoding(probe), 'gemengd');
    const opened = await open(probe, foreign);
    assert.equal(unreadable(opened).length, 1, 'de codestructuur is onleesbaar en wordt gedragen');
    const s = opened.store.getState();
    assert.equal(s.activityCodeTypes[0]?.name, 'Phase \\ server', 'het codetype gelezen zoals de taakeigenschap');
    const before = assignments(opened);
    assert.equal(before.filter(task => task.codes.length > 0).length, 2, `twee taken met een code: ${JSON.stringify(before)}`);
    opened.store.getState().setProject({ description: 'Nieuwe omschrijving' });
    const saved = await saveAs(opened);
    for (const flag of FLAGS) {
      const back = await open(saved, flag);
      assert.equal(back.store.getState().project.description, 'Nieuwe omschrijving');
      assert.deepEqual(back.store.getState().activityCodeTypes.map(t => t.name), ['Phase \\ server'], `heropend met de flag ${flagName(flag)}: het codetype`);
      assert.deepEqual(assignments(back), before, `heropend met de flag ${flagName(flag)}: dezelfde toewijzingen`);
    }
  });
}

const BRON = readIFC(ARITY);
let seed = 4242;
const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
const word = (special: number) => {
  let out = '';
  for (let i = 1 + Math.floor(random() * 6); i > 0; i--) out += random() < special ? pick(['"', '\\', "'", '\\\\', '\\S\\', '\\X2\\00E9\\X0\\']) : pick(['a', 'B', ' ', '-', '1', 'ü']);
  return out.trim() || 'x';
};

const SAMPLES = 40;
const stats = { samples: 0, mixed: 0, unreadable: 0, differing: 0, assignments: 0 };
const failures: string[] = [];
for (let tries = 0; stats.samples < SAMPLES; tries++) {
  assert(tries < 4000, 'genoeg monsters');
  const used = new Set<string>();
  const unique = (special: number) => { let name = word(special); while (used.has(name)) name += '1'; used.add(name); return name; };
  const activityCodeTypes: ActivityCodeType[] = Array.from({ length: 1 + Math.floor(random() * 3) }, (_, i) => ({
    id: `act-${i}`, name: unique(0.25),
    values: Array.from({ length: 1 + Math.floor(random() * 3) }, (_, k) => ({ id: `act-${i}-v${k}`, code: unique(0.2), description: word(0.3), color: '#ff0000' })),
  }));
  const customFieldDefs: CustomFieldDef[] = Array.from({ length: Math.floor(random() * 3) }, (_, i) => ({ id: `cfd-${i}`, name: unique(0.25), type: 'text' }));
  const tasks = BRON.tasks.map(task => {
    if (task.childIds.length > 0 || random() < 0.3) return { ...task, activityCodes: undefined, customFields: undefined };
    const activityCodes = Object.fromEntries(activityCodeTypes.filter(() => random() < 0.7).map(type => [type.id, pick(type.values).id]));
    const customFields = Object.fromEntries(customFieldDefs.filter(() => random() < 0.7).map(def => [def.id, 'waarde']));
    return { ...task, activityCodes, customFields };
  });
  let content: string;
  try {
    content = literalFile(writeIFC({ ...BRON, tasks, activityCodeTypes, customFieldDefs }));
  } catch {
    continue;
  }
  if (stepTextCoding(content) !== 'gemengd') continue;
  const names = [...activityCodeTypes.flatMap(type => [type.name, ...type.values.map(v => v.code)]), ...customFieldDefs.map(def => def.name)];
  if (!names.some(name => decodeStepText(name) !== name)) continue;
  stats.samples++;
  stats.differing += names.filter(name => decodeStepText(name) !== name).length;
  for (const foreign of FLAGS) {
    const label = `monster ${stats.samples}, flag ${flagName(foreign)}`;
    try {
      const opened = await open(content, foreign);
      if (unreadable(opened).length > 0) stats.unreadable++;
      const s = opened.store.getState();
      assert.deepEqual(s.activityCodeTypes.map(type => [type.name, type.values.map(v => v.code)]),
        activityCodeTypes.map(type => [decodeStepText(type.name), type.values.map(v => decodeStepText(v.code))]), 'de codetypen in de standaardlezing');
      assert.deepEqual(s.customFieldDefs.map(def => def.name), customFieldDefs.map(def => decodeStepText(def.name)), 'de velden in de standaardlezing');
      const want = tasks.map(task => ({
        codes: activityCodeTypes.flatMap((type, t) => (task.activityCodes?.[type.id] === undefined ? [] : [`${t}:${type.values.findIndex(v => v.id === task.activityCodes![type.id])}`])),
        fields: customFieldDefs.flatMap((def, d) => (task.customFields?.[def.id] === undefined ? [] : [`${d}`])),
      }));
      const byGuid = new Map(s.tasks.map((task, i) => [task.id, assignments(opened)[i]]));
      const got = tasks.map(task => byGuid.get(task.id));
      assert.deepEqual(got, want, 'elke toewijzing gelezen');
      stats.assignments += want.reduce((n, task) => n + task.codes.length + task.fields.length, 0);
      opened.store.getState().setProject({ description: 'Nieuwe omschrijving' });
      const saved = await saveAs(opened);
      for (const flag of FLAGS) {
        const back = await open(saved, flag);
        const backByGuid = new Map(back.store.getState().tasks.map((task, i) => [task.id, assignments(back)[i]]));
        assert.deepEqual(tasks.map(task => backByGuid.get(task.id)), want, `heropend met de flag ${flagName(flag)}: elke toewijzing`);
      }
    } catch (error) {
      failures.push(`${label}: ${(error as Error).message.split('\n').slice(0, 12).join('\n')}`);
    }
  }
  stats.mixed++;
}
console.log(`${stats.samples} gemengde 0.1-monsters, ${stats.differing} namen die per lezing verschillen, ${stats.unreadable} keer een onleesbare structuur, ${stats.assignments} toewijzingen`);
for (const failure of failures.slice(0, 6)) console.error(`XX ${failure}`);
if (failures.length > 0) {
  failed++;
  console.error(`XX ${failures.length} van ${stats.samples * 2} monsters lezen een gedeelde naam verschillend of verliezen een toewijzing`);
} else {
  passed++;
  console.log('OK elke naam die structuur en taakeigenschap delen, leest in beide gelijk, met beide flags, ook na opslaan');
}

const { createAppStoreContext, buildWriteIFCInput } = await loadStore();
const VILLA = readFileSync(join(root, 'public/examples/10-villa-wassenaar.ifc'), 'utf8');
const MODEL = readFileSync(join(root, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc'), 'utf8');

type FieldPairs = readonly (readonly [string, string | undefined])[];
type FieldValues = { name: string; value: string | undefined }[];
type FieldDomain = { customFieldDefs?: readonly { id: string; name: string }[]; tasks: readonly { id: string; customFields?: Record<string, unknown> }[] };
const fieldsOf = (d: FieldDomain, taskId: string): FieldValues =>
  (d.customFieldDefs ?? []).map(def => ({ name: def.name, value: d.tasks.find(t => t.id === taskId)?.customFields?.[def.id] as string | undefined }));
const fieldValues = (fields: FieldPairs): FieldValues => fields.map(([name, value]) => ({ name, value }));
type Store = ReturnType<typeof createAppStoreContext>['store'];
async function openWithModel(content: string | Uint8Array): Promise<Store> {
  const { store } = createAppStoreContext();
  store.setState(state => { state.ui.featureFlags = { ifcForeignContent: true }; });
  store.getState().openAsDocument(await readIfcBytes(typeof content === 'string' ? encode(content) : content), { name: 'plan.ifc', ref: null });
  return store;
}
const leafOf = (store: Store) => store.getState().tasks.find(t => t.childIds.length === 0)!.id;
function addFields(store: Store, fields: FieldPairs, taskId = leafOf(store)): string[] {
  return fields.map(([name, value]) => {
    const id = store.getState().addCustomField(name, 'text');
    if (value !== undefined) store.getState().setTaskCustomField(taskId, id, value);
    return id;
  });
}
const guarded = async (store: Store) => decode((await prepareIfcWrite(buildWriteIFCInput(store.getState(), 'merge'), store.getState().ifcSource!)).bytes);

const stepLines = (content: string) => new Map([...content.matchAll(/^#(\d+)=(.*);$/gm)].map(m => [m[1], m[2]]));
const memberName = (line: string) => (line.startsWith('IFCSIMPLEPROPERTYTEMPLATE(')
  ? /^\w+\('[^']*',(?:#\d+|\$),'((?:[^']|'')*)'/.exec(line)
  : /^\w+\('((?:[^']|'')*)'/.exec(line))?.[1]?.replace(/''/g, "'");
const setMembers = (content: string, setName: string) => {
  const lines = stepLines(content);
  return [...lines.values()]
    .filter(line => /^IFCPROPERTYSET(TEMPLATE)?\(/.test(line) && line.includes(`'${setName}'`))
    .map(line => [...(/\(([#\d,]+)\)\)?$/.exec(line)?.[1] ?? '').matchAll(/#(\d+)/g)].map(m => lines.get(m[1]) ?? ''));
};
const uniqueNamesPerSet = (content: string) => {
  for (const setName of ['OPS_CustomFields', 'OPS_ActivityCodes']) {
    for (const members of setMembers(content, setName)) {
      const names = members.map(memberName);
      assert.equal(new Set(names).size, names.length, `${setName}: elke property en elk template in een set heeft een eigen naam: ${JSON.stringify(names)}`);
      for (const name of names) assert.ok([...(name ?? '')].length <= 255, `${setName}: de naam ${name?.slice(0, 20)}… is langer dan 255 tekens`);
    }
  }
};
const appendLines = (content: string, lines: readonly string[]) => {
  const max = Math.max(...[...content.matchAll(/^#(\d+)=/gm)].map(m => Number(m[1])));
  const ids = lines.map((_, i) => max + 1 + i);
  return { ids, content: withLines(content, lines.map((line, i) => `#${ids[i]}=${line};`)) };
};
const addToSet = (content: string, setLine: RegExp, id: number) => {
  const out = content.replace(setLine, (line: string) => line.replace(/\)\);$/, `,#${id}));`));
  assert.notEqual(out, content, 'het lid hangt aan de set');
  return out;
};
const psetHolding = (content: string, property: string): RegExp => {
  const lines = stepLines(content);
  const prop = [...lines].find(([, line]) => line === property)?.[0];
  assert.ok(prop, `het bestand heeft ${property}`);
  const pset = [...lines].find(([, line]) => line.startsWith('IFCPROPERTYSET(') && new RegExp(`[(,]#${prop}[,)]`).test(line))?.[0];
  assert.ok(pset, `een pset houdt ${property}`);
  return new RegExp(`^#${pset}=IFCPROPERTYSET\\(.*;$`, 'm');
};
const withoutMember = (content: string, id: string) => content.replace(new RegExp(`^#${id}=.*\\n`, 'm'), '')
  .replace(new RegExp(`([(,])#${id}([,)])`), (_, before: string, after: string) => (before === '(' ? before : after === ')' ? after : ','));
const asMainWriter = (content: string) => {
  const out = content.replace(/'Fase \(\d+\)'/g, "'Fase'");
  const record = /^#(\d+)=IFCPROPERTYSINGLEVALUE\('propertyNames',/m.exec(out);
  return record ? withoutMember(out, record[1]) : out;
};

const SAME_NAME_CASES: { label: string; fields: [string, string | undefined][] }[] = [
  { label: 'twee tekstvelden Fase met Eerste en Tweede', fields: [['Fase', 'Eerste'], ['Fase', 'Tweede']] },
  { label: 'drie velden Fase en een veld dat letterlijk Fase (2) heet', fields: [['Fase', 'Een'], ['Fase (2)', 'Echt twee'], ['Fase', 'Drie'], ['Fase', 'Vier']] },
  { label: 'twee velden Fase waarvan alleen het eerste een waarde heeft', fields: [['Fase', 'Alleen eerste'], ['Fase', undefined]] },
];

for (const { label, fields } of SAME_NAME_CASES) {
  await check(`flags uit, gewone IFC-opslag: ${label} blijven na opslaan en heropenen op hun eigen veld`, async () => {
    const opened = await open(VILLA, false);
    const taskId = leafOf(opened.store);
    addFields(opened.store, fields, taskId);
    assert.equal(opened.store.getState().ifcSource ?? undefined, undefined);
    const saved = writeIFC(cloneDomain(opened.snapshot(opened.store)));
    for (const flag of FLAGS) {
      const back = await open(saved, flag);
      assert.deepEqual(fieldsOf(back.store.getState(), taskId).slice(-fields.length), fieldValues(fields), `heropend met de flag ${flagName(flag)}`);
      const again = writeIFC(cloneDomain(back.snapshot(back.store)));
      assert.deepEqual(fieldsOf(readIFC(again), taskId).slice(-fields.length), fieldValues(fields), 'een tweede opslag houdt ze ook');
    }
    uniqueNamesPerSet(saved);
  });

  await check(`flags aan, bewaakte opslag met een gebouwmodel: ${label} blijven na opslaan, een wijziging en heropenen op hun eigen veld`, async () => {
    reseed(804);
    const opened = await openWithModel(MODEL);
    assert.ok(opened.getState().ifcSource?.buildingModel, 'het bestand heeft een gebouwmodel en gaat door de merge');
    const taskId = leafOf(opened);
    addFields(opened, fields, taskId);
    const first = await guarded(opened);
    assert.deepEqual(fieldsOf(await readIfcBytes(encode(first)), taskId).slice(-fields.length), fieldValues(fields), 'na de eerste opslag');
    uniqueNamesPerSet(first);
    const store = await openWithModel(first);
    const defs = store.getState().customFieldDefs.slice(-fields.length);
    store.getState().setTaskCustomField(taskId, defs[0].id, 'Gewijzigd');
    const changed: [string, string | undefined][] = fields.map(([name, value], i) => [name, i === 0 ? 'Gewijzigd' : value]);
    const second = await guarded(store);
    uniqueNamesPerSet(second);
    assert.deepEqual(fieldsOf(await readIfcBytes(encode(second)), taskId).slice(-fields.length), fieldValues(changed), 'na een wijziging en een tweede opslag');
  });
}

await check('flags aan, bewezen opslag: een hernoemde taak houdt Eerste en Tweede op hun eigen veld Fase', async () => {
  reseed(804);
  const fields: [string, string][] = [['Fase', 'Eerste'], ['Fase', 'Tweede']];
  const store = await openWithModel(MODEL);
  const taskId = leafOf(store);
  addFields(store, fields, taskId);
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
  assert.deepEqual(fieldsOf(back, taskId).slice(-2), fieldValues(fields));
});

const mainWriterFile = (fields: FieldPairs, valueTask?: (index: number) => number) => {
  const ops = readIFC(VILLA);
  const leaves = ops.tasks.filter(t => t.childIds.length === 0);
  const customFieldDefs = fields.map(([name], i) => ({ id: `cfd-oud-${i}`, name, type: 'text' as const }));
  const valuesOf = (taskIndex: number) => Object.fromEntries(fields.flatMap(([, value], i) =>
    (value === undefined || (valueTask?.(i) ?? 0) !== taskIndex ? [] : [[`cfd-oud-${i}`, value]])));
  const tasks = ops.tasks.map(t => {
    const at = leaves.findIndex(leaf => leaf.id === t.id);
    return at < 0 ? t : { ...t, customFields: valuesOf(at) };
  });
  const content = writeIFC({ ...ops, customFieldDefs, tasks });
  return { taskIds: leaves.map(t => t.id), content: asMainWriter(content) };
};

await check('een bestand van de writer van main met twee velden Fase en één waarde leest zoals main: de waarde op het laatste veld Fase', async () => {
  const { taskIds: [taskId], content } = mainWriterFile([['Fase', 'Alleen eerste'], ['Fase', undefined]]);
  assert.equal((content.match(/IFCSIMPLEPROPERTYTEMPLATE\([^;]*'Fase',/g) ?? []).length, 2, 'de writer van main schreef twee templates Fase');
  for (const flag of FLAGS) {
    const opened = await open(content, flag);
    assert.deepEqual(fieldsOf(opened.store.getState(), taskId), fieldValues([['Fase', undefined], ['Fase', 'Alleen eerste']]), `flag ${flagName(flag)}`);
  }
});

await check('een bestand van de writer van main met twee waarden onder dezelfde naam Fase leest zoals main: de laatste waarde op het laatste veld', async () => {
  const { taskIds: [taskId], content } = mainWriterFile([['Fase', 'Eerste'], ['Fase', 'Tweede']]);
  for (const flag of FLAGS) {
    const opened = await open(content, flag);
    assert.deepEqual(fieldsOf(opened.store.getState(), taskId), fieldValues([['Fase', undefined], ['Fase', 'Tweede']]), `flag ${flagName(flag)}`);
  }
});

await check('bevinding 2 van ronde 1: een vreemde Fase (2) in een bestand van de writer van main met twee velden Fase blijft vreemd, met beide flags en na opslaan', async () => {
  const legacy = mainWriterFile([['Fase', 'Alleen eerste'], ['Fase', undefined]]);
  const pset = psetHolding(legacy.content, "IFCPROPERTYSINGLEVALUE('Fase',$,IFCTEXT('Alleen eerste'),$)");
  const added = appendLines(legacy.content, ["IFCPROPERTYSINGLEVALUE('Fase (2)',$,IFCLABEL('Vreemd'),$)"]);
  const content = addToSet(added.content, pset, added.ids[0]);
  const expected = fieldValues([['Fase', undefined], ['Fase', 'Alleen eerste']]);
  for (const flag of FLAGS) {
    const opened = await open(content, flag);
    assert.deepEqual(fieldsOf(opened.store.getState(), legacy.taskIds[0]), expected, `geopend met de flag ${flagName(flag)}`);
    opened.store.getState().setProject({ description: 'Nieuwe omschrijving' });
    const saved = await saveAs(opened);
    if (flag) assert.ok(saved.includes("IFCPROPERTYSINGLEVALUE('Fase (2)',$,IFCLABEL('Vreemd'),$)"), 'de bewaakte opslag houdt het vreemde lid');
    for (const again of FLAGS) {
      const back = await open(saved, again);
      assert.deepEqual(fieldsOf(back.store.getState(), legacy.taskIds[0]), expected, `opgeslagen met de flag ${flagName(flag)}, heropend met de flag ${flagName(again)}`);
    }
  }
  const index = scanForeignStep(encode(content));
  const cls = classify(index);
  const chunk = index.chunkOf(String(added.ids[0]));
  assert.ok(cls.foreignMembers.includes(chunk), 'de classificatie ziet Fase (2) als vreemd lid');
});

const LEGACY_EDITS: { label: string; edit: (store: Opened['store'], taskId: string) => void; expect: (taskId: string, other: string) => Record<string, FieldValues> }[] = [
  {
    label: 'een andere wijziging (de omschrijving van het project)',
    edit: store => store.getState().setProject({ description: 'Nieuwe omschrijving' }),
    expect: (a, b) => ({ [a]: fieldValues([['Fase', undefined], ['Fase', 'Tweede']]), [b]: fieldValues([['Fase', undefined], ['Fase', 'Op B']]) }),
  },
  {
    label: 'een nieuwe waarde in het eerste veld Fase',
    edit: (store, a) => store.getState().setTaskCustomField(a, store.getState().customFieldDefs[0].id, 'Nieuw'),
    expect: (a, b) => ({ [a]: fieldValues([['Fase', 'Nieuw'], ['Fase', 'Tweede']]), [b]: fieldValues([['Fase', undefined], ['Fase', 'Op B']]) }),
  },
];
for (const { label, edit, expect } of LEGACY_EDITS) {
  await check(`een bestand met gebouwmodel uit de merge van main met twee velden Fase, flags aan: ${label} slaat op, en heropenen leest zoals main`, async () => {
    reseed(804);
    const store = await openWithModel(MODEL);
    const leaves = store.getState().tasks.filter(t => t.childIds.length === 0).map(t => t.id);
    const [a, b] = leaves;
    const [, second] = addFields(store, [['Fase', 'Eerste'], ['Fase', 'Tweede']], a);
    store.getState().setTaskCustomField(b, second, 'Op B');
    const content = asMainWriter(await guarded(store));
    assert.equal((content.match(/IFCSIMPLEPROPERTYTEMPLATE\([^;]*'Fase',/g) ?? []).length, 2, 'de merge van main schreef twee templates Fase');
    const opened = await open(content, true);
    assert.deepEqual(fieldsOf(opened.store.getState(), a), fieldValues([['Fase', undefined], ['Fase', 'Tweede']]), 'geopend zoals main');
    edit(opened.store, a);
    const saved = await saveAs(opened);
    uniqueNamesPerSet(saved);
    const back = await open(saved, true);
    for (const [taskId, values] of Object.entries(expect(a, b))) {
      assert.deepEqual(fieldsOf(back.store.getState(), taskId), values, `heropend: taak ${taskId}`);
    }
  });
}

const injectIntoTaskSet = async (lines: readonly string[]) => {
  reseed(804);
  const opened = await openWithModel(MODEL);
  const taskId = leafOf(opened);
  addFields(opened, [['Meetveld', 'm']], taskId);
  const first = await guarded(opened);
  const added = appendLines(first, lines);
  const pset = psetHolding(added.content, "IFCPROPERTYSINGLEVALUE('Meetveld',$,IFCTEXT('m'),$)");
  return { taskId, ids: added.ids, content: added.ids.reduce((content, id) => addToSet(content, pset, id), added.content) };
};

await check('bevinding 1 van ronde 1: de Description van een bestaande waarde blijft bij haar veld als een tweede veld Fase haar naam overneemt', async () => {
  reseed(804);
  const opened = await openWithModel(MODEL);
  const taskId = leafOf(opened);
  addFields(opened, [['Fase', 'Eerste']], taskId);
  const first = await guarded(opened);
  const withDescription = swap(first, "IFCPROPERTYSINGLEVALUE('Fase',$,IFCTEXT('Eerste'),$)", "IFCPROPERTYSINGLEVALUE('Fase','Uit de bron',IFCTEXT('Eerste'),$)");
  const store = await openWithModel(withDescription);
  addFields(store, [['Fase', 'Tweede']], taskId);
  const out = await guarded(store);
  uniqueNamesPerSet(out);
  assert.match(out, /IFCPROPERTYSINGLEVALUE\('[^']*','Uit de bron',IFCTEXT\('Eerste'\),\$\)/, 'de Description staat bij de waarde Eerste');
  assert.match(out, /IFCPROPERTYSINGLEVALUE\('Fase',\$,IFCTEXT\('Tweede'\),\$\)/, 'de nieuwe waarde Tweede heeft geen Description');
  assert.deepEqual(fieldsOf(await readIfcBytes(encode(out)), taskId).slice(-2), fieldValues([['Fase', 'Eerste'], ['Fase', 'Tweede']]));
});

await check('bevinding 3 van ronde 1: een vreemde enumeratie Fase (2) in OPS_CustomFields geeft geen dubbele naam naast twee velden Fase', async () => {
  const { taskId, ids, content } = await injectIntoTaskSet(["IFCPROPERTYENUMERATEDVALUE('Fase (2)',$,(IFCLABEL('x')),$)"]);
  const store = await openWithModel(content);
  addFields(store, [['Fase', 'Eerste'], ['Fase', 'Tweede']], taskId);
  const out = await guarded(store);
  uniqueNamesPerSet(out);
  assert.match(out, new RegExp(`^#${ids[0]}=IFCPROPERTYENUMERATEDVALUE\\('Fase \\(2\\)',\\$,\\(IFCLABEL\\('x'\\)\\),\\$\\);$`, 'm'), 'het vreemde lid blijft');
  assert.deepEqual(fieldsOf(await readIfcBytes(encode(out)), taskId).slice(-2), fieldValues([['Fase', 'Eerste'], ['Fase', 'Tweede']]));
});

await check('bevinding 4 van ronde 1: een vreemde Fase (2) blijft staan als het eerste van twee velden Fase bij die taak leeg is, en de opslag slaagt', async () => {
  const { taskId, ids, content } = await injectIntoTaskSet(["IFCPROPERTYSINGLEVALUE('Fase (2)',$,IFCLABEL('Vreemd'),$)"]);
  const store = await openWithModel(content);
  addFields(store, [['Fase', undefined], ['Fase', 'Tweede']], taskId);
  const out = await guarded(store);
  uniqueNamesPerSet(out);
  assert.match(out, new RegExp(`^#${ids[0]}=IFCPROPERTYSINGLEVALUE\\('Fase \\(2\\)',\\$,IFCLABEL\\('Vreemd'\\),\\$\\);$`, 'm'), 'het vreemde lid blijft');
  assert.deepEqual(fieldsOf(await readIfcBytes(encode(out)), taskId).slice(-2), fieldValues([['Fase', undefined], ['Fase', 'Tweede']]));
});

await check('bevinding 4 van ronde 1: een vreemd lid met de naam van een nieuw veld blijft bij een taak die dat veld niet schrijft, en wordt daar geen waarde van het veld', async () => {
  reseed(804);
  const opened = await openWithModel(MODEL);
  const leaves = opened.getState().tasks.filter(t => t.childIds.length === 0);
  addFields(opened, [['Meetveld', 'm']], leaves[0].id);
  opened.getState().setTaskCustomField(leaves[1].id, opened.getState().customFieldDefs.at(-1)!.id, 'n');
  const first = await guarded(opened);
  const added = appendLines(first, ["IFCPROPERTYSINGLEVALUE('Zone',$,IFCLABEL('A'),$)", "IFCPROPERTYSINGLEVALUE('Zone',$,IFCLABEL('B'),$)"]);
  let content = addToSet(added.content, psetHolding(added.content, "IFCPROPERTYSINGLEVALUE('Meetveld',$,IFCTEXT('m'),$)"), added.ids[0]);
  content = addToSet(content, psetHolding(content, "IFCPROPERTYSINGLEVALUE('Meetveld',$,IFCTEXT('n'),$)"), added.ids[1]);
  const store = await openWithModel(content);
  const [zone] = addFields(store, [['Zone', 'Nieuw']], leaves[0].id);
  const out = await guarded(store);
  uniqueNamesPerSet(out);
  assert.ok(out.includes("IFCLABEL('B')"), 'het vreemde lid bij de taak zonder het veld blijft');
  const back = await readIfcBytes(encode(out));
  assert.equal(back.tasks.find(t => t.id === leaves[0].id)?.customFields?.[zone], 'Nieuw');
  assert.equal(back.tasks.find(t => t.id === leaves[1].id)?.customFields?.[zone], undefined, 'het vreemde lid bij de andere taak wordt geen waarde van het veld');
});

for (const [omschrijving, value] of [['zonder waarde', undefined], ['met een waarde bij die taak', 'Eigen']] as const) {
  await check(`een nieuw eigen veld VendorVeld naast een vreemd lid VendorVeld in de pset van een taak, ${omschrijving}: de opslag slaagt`, async () => {
    const { taskId, ids, content } = await injectIntoTaskSet(["IFCPROPERTYSINGLEVALUE('VendorVeld',$,IFCLABEL('Vreemd'),$)"]);
    const store = await openWithModel(content);
    const [veld] = addFields(store, [['VendorVeld', value]], taskId);
    const out = await guarded(store);
    uniqueNamesPerSet(out);
    const kept = new RegExp(`^#${ids[0]}=IFCPROPERTYSINGLEVALUE\\('VendorVeld',\\$,IFCLABEL\\('Vreemd'\\),\\$\\);$`, 'm').test(out);
    assert.equal(kept, value === undefined, value === undefined ? 'het vreemde lid blijft' : 'het eigen veld vervangt het vreemde lid');
    assert.equal((await readIfcBytes(encode(out))).tasks.find(t => t.id === taskId)?.customFields?.[veld], value);
  });
}

const withForeignTemplate = (content: string, name: string) => {
  const added = appendLines(content, [`IFCSIMPLEPROPERTYTEMPLATE('0vreemdVeld00000000000',#6,'${name}',$,.P_SINGLEVALUE.,'IfcLabel',$,$,$,$,$,$)`]);
  return { id: added.ids[0], content: addToSet(added.content, /^#\d+=IFCPROPERTYSETTEMPLATE\([^;]*'OPS_CustomFields'.*;$/m, added.ids[0]) };
};

await check('flags aan, bewaakte opslag: een vreemd sjabloon Fase (2) in OPS_CustomFields blijft naast twee velden Fase, die elk hun waarde houden', async () => {
  reseed(804);
  const opened = await openWithModel(MODEL);
  addFields(opened, [['Meetveld', 'm']]);
  const { id, content } = withForeignTemplate(await guarded(opened), 'Fase (2)');
  const store = await openWithModel(content);
  const taskId = leafOf(store);
  addFields(store, [['Fase', 'Eerste'], ['Fase', 'Tweede']], taskId);
  const out = await guarded(store);
  assert.ok(new RegExp(`^#${id}=IFCSIMPLEPROPERTYTEMPLATE\\('0vreemdVeld00000000000'`, 'm').test(out), 'het vreemde sjabloon blijft');
  uniqueNamesPerSet(out);
  assert.deepEqual(fieldsOf(await readIfcBytes(encode(out)), taskId).slice(-2), fieldValues([['Fase', 'Eerste'], ['Fase', 'Tweede']]));
});

for (const [omschrijving, fields] of [
  ['bevinding 5 van ronde 1: twee velden Fase naast een vreemd sjabloon Fase (2) en een codetype Fase (2)', [['Fase', 'Eerste'], ['Fase', 'Tweede']]],
  ['een veld Zone dat een vreemd sjabloon Zone overneemt naast een codetype Zone', [['Zone', 'Z']]],
] as const) {
  await check(`${omschrijving}: de opslag slaagt`, async () => {
    reseed(804);
    const opened = await openWithModel(MODEL);
    addFields(opened, [['Meetveld', 'm']]);
    const codeName = fields[0][0] === 'Zone' ? 'Zone' : 'Fase (2)';
    const typeId = opened.getState().addActivityCodeType(codeName);
    opened.getState().addActivityCodeValue(typeId, { code: 'K1', description: '', color: '#ff0000' });
    const { content } = withForeignTemplate(await guarded(opened), codeName);
    const store = await openWithModel(content);
    const taskId = leafOf(store);
    addFields(store, fields, taskId);
    const out = await guarded(store);
    uniqueNamesPerSet(out);
    assert.deepEqual(fieldsOf(await readIfcBytes(encode(out)), taskId).slice(-fields.length), fieldValues(fields));
  });
}

await check('bevinding 6 van ronde 1: twee velden met een naam van 252 tekens krijgen een geschreven naam van hoogstens 255 tekens, en het label blijft heel', async () => {
  const long = 'L'.repeat(252);
  const edge = 'L'.repeat(251) + ' (2)';
  for (const fields of [[[long, 'a'], [long, 'b']], [[long + 'XYZ', 'a'], [long + 'XYZ', 'b'], [edge, 'c']]] as FieldPairs[]) {
    const opened = await open(VILLA, false);
    const taskId = leafOf(opened.store);
    addFields(opened.store, fields, taskId);
    const saved = writeIFC(cloneDomain(opened.snapshot(opened.store)));
    uniqueNamesPerSet(saved);
    for (const flag of FLAGS) {
      const back = await open(saved, flag);
      assert.deepEqual(fieldsOf(back.store.getState(), taskId).slice(-fields.length), fieldValues(fields), `heropend met de flag ${flagName(flag)}`);
    }
    reseed(804);
    const model = await openWithModel(MODEL);
    const modelTask = leafOf(model);
    addFields(model, fields, modelTask);
    const out = await guarded(model);
    uniqueNamesPerSet(out);
    assert.deepEqual(fieldsOf(await readIfcBytes(encode(out)), modelTask).slice(-fields.length), fieldValues(fields), 'bewaakte opslag');
  }
});

await check('bevinding 7 van ronde 1: velden met verschillende namen schrijven precies de bytes van de writer van main', async () => {
  reseed(804);
  const ops = readIFC(VILLA);
  const task = ops.tasks.find(t => t.childIds.length === 0)!;
  const customFieldDefs = [{ id: 'a', name: 'Fase', type: 'text' as const }, { id: 'b', name: 'Fase (2)', type: 'text' as const }];
  const content = writeIFC({ ...ops, customFieldDefs, tasks: ops.tasks.map(t => (t.id === task.id ? { ...t, customFields: { a: 'x', b: 'y' } } : t)) });
  const main = JSON.parse(readFileSync(join(root, 'tests/planning/fixtures/eigen-velden-main-writer.json'), 'utf8')) as { sha256: string; lengte: number };
  assert.deepEqual({ sha256: createHash('sha256').update(content).digest('hex'), lengte: content.length }, { sha256: main.sha256, lengte: main.lengte });
});

await check('bevinding 1 van ronde 2: twee codetypen Zone zonder toewijzing in een bestand met gebouwmodel, flags aan: de bewaakte opslag slaagt en heropenen houdt beide', async () => {
  reseed(804);
  const store = await openWithModel(MODEL);
  store.getState().addActivityCodeType('Zone');
  store.getState().addActivityCodeType('Zone');
  const out = await guarded(store);
  const back = await readIfcBytes(encode(out));
  assert.deepEqual((back.activityCodeTypes ?? []).map(t => t.name).slice(-2), ['Zone', 'Zone']);
});

await check('bevinding 2 van ronde 2: een vreemde Zone bij een taak die deze opslag verwijdert, houdt haar naam niet meer vast, en de opslag slaagt', async () => {
  reseed(804);
  const opened = await openWithModel(MODEL);
  const [a, b] = opened.getState().tasks.filter(t => t.childIds.length === 0).map(t => t.id);
  addFields(opened, [['Meetveld', 'm']], a);
  const added = appendLines(await guarded(opened), ["IFCPROPERTYSINGLEVALUE('Zone',$,IFCLABEL('Vreemd'),$)"]);
  const withZone = addToSet(added.content, psetHolding(added.content, "IFCPROPERTYSINGLEVALUE('Meetveld',$,IFCTEXT('m'),$)"), added.ids[0]);
  const store = await openWithModel(withZone);
  addFields(store, [['Zone', 'Op B']], b);
  const first = await guarded(store);
  assert.match(first, /IFCPROPERTYSINGLEVALUE\('Zone \(2\)',\$,IFCTEXT\('Op B'\),\$\)/, 'de vreemde Zone houdt de naam vast');
  const reopened = await openWithModel(first);
  reopened.getState().deleteTask(a);
  const second = await guarded(reopened);
  uniqueNamesPerSet(second);
  assert.ok(setMembers(second, 'OPS_CustomFields').every(members => members.every(line => !line.includes("IFCLABEL('Vreemd')"))), 'de vreemde Zone gaat met haar taak uit de set');
  assert.match(second, /IFCPROPERTYSINGLEVALUE\('Zone',\$,IFCTEXT\('Op B'\),\$\)/, 'het veld heet weer Zone');
  const zone = reopened.getState().customFieldDefs.find(def => def.name === 'Zone')!.id;
  assert.equal((await readIfcBytes(encode(second))).tasks.find(t => t.id === b)?.customFields?.[zone], 'Op B');
});

const replacedByNewField = async (description: boolean, fields: FieldPairs) => {
  reseed(804);
  const opened = await openWithModel(MODEL);
  const taskId = leafOf(opened);
  addFields(opened, fields, taskId);
  const written = await guarded(opened);
  const first = description ? swap(written, "IFCPROPERTYSINGLEVALUE('Fase (2)',$,IFCTEXT('Eerste'),$)", "IFCPROPERTYSINGLEVALUE('Fase (2)','Uit de bron',IFCTEXT('Eerste'),$)") : written;
  const store = await openWithModel(first);
  const defs = store.getState().customFieldDefs.slice(-fields.length);
  store.getState().removeCustomField(defs[0].id);
  addFields(store, [['Fase (2)', 'Nieuw']], taskId);
  return { taskId, save: () => guarded(store) };
};

await check('bevinding 3 van ronde 2: een nieuw veld dat letterlijk Fase (2) heet, krijgt niet de Description van het verwijderde veld met die geschreven naam', async () => {
  const plain = await replacedByNewField(false, [['Fase', 'Eerste'], ['Fase', 'Tweede']]);
  const out = await plain.save();
  uniqueNamesPerSet(out);
  assert.match(out, /IFCPROPERTYSINGLEVALUE\('Fase \(2\)',\$,IFCTEXT\('Nieuw'\),\$\)/);
  assert.deepEqual(fieldsOf(await readIfcBytes(encode(out)), plain.taskId).slice(-2), fieldValues([['Fase', 'Tweede'], ['Fase (2)', 'Nieuw']]));
  const refusal = async (fields: FieldPairs) => {
    const route = await replacedByNewField(true, fields);
    try {
      const saved = await route.save();
      return { saved };
    } catch (error) {
      return { cases: (error as { cases?: { kind: string; detail: string }[] }).cases?.map(c => `${c.kind}: ${c.detail.replace(/#\d+/g, '#')}`) };
    }
  };
  const shared = await refusal([['Fase', 'Eerste'], ['Fase', 'Tweede']]);
  assert.ok(!shared.saved?.includes("'Uit de bron',IFCTEXT('Nieuw')"), 'de Description komt niet bij de waarde van het nieuwe veld');
  const distinct = await refusal([['Fase (2)', 'Eerste'], ['Fase', 'Tweede']]);
  assert.deepEqual(shared, distinct, 'het nieuwe veld met de geschreven naam van het verwijderde veld gaat zoals een verwijderd veld met een eigen naam');
});

await check('bevinding 4 van ronde 2: een oud bestand met twee velden Fase en een Description op de overschaduwde waarde houdt die Description, en heropenen leest zoals main', async () => {
  reseed(804);
  const store = await openWithModel(MODEL);
  const [a, b] = store.getState().tasks.filter(t => t.childIds.length === 0).map(t => t.id);
  const [, second] = addFields(store, [['Fase', 'Eerste'], ['Fase', 'Tweede']], a);
  store.getState().setTaskCustomField(b, second, 'Op B');
  const legacy = swap(asMainWriter(await guarded(store)), "IFCPROPERTYSINGLEVALUE('Fase',$,IFCTEXT('Eerste'),$)", "IFCPROPERTYSINGLEVALUE('Fase','Uit de bron',IFCTEXT('Eerste'),$)");
  const opened = await open(legacy, true);
  const expected = { [a]: fieldValues([['Fase', undefined], ['Fase', 'Tweede']]), [b]: fieldValues([['Fase', undefined], ['Fase', 'Op B']]) };
  for (const [taskId, values] of Object.entries(expected)) assert.deepEqual(fieldsOf(opened.store.getState(), taskId), values, `geopend zoals main: taak ${taskId}`);
  opened.store.getState().setProject({ description: 'Nieuwe omschrijving' });
  const saved = await saveAs(opened);
  uniqueNamesPerSet(saved);
  assert.match(saved, /IFCPROPERTYSINGLEVALUE\('[^']*','Uit de bron',IFCTEXT\('Eerste'\),\$\)/, 'de Description van de overschaduwde waarde blijft');
  const again = await open(saved, true);
  for (const [taskId, values] of Object.entries(expected)) assert.deepEqual(fieldsOf(again.store.getState(), taskId), values, `heropend: taak ${taskId}`);
  again.store.getState().setProject({ description: 'Nog een omschrijving' });
  const twice = await saveAs(again);
  assert.match(twice, /IFCPROPERTYSINGLEVALUE\('[^']*','Uit de bron',IFCTEXT\('Eerste'\),\$\)/, 'ook na een tweede bewaakte opslag');
  const back = await open(twice, true);
  for (const [taskId, values] of Object.entries(expected)) assert.deepEqual(fieldsOf(back.store.getState(), taskId), values, `na een tweede opslag: taak ${taskId}`);
});

await check('samengevoegd met #1635: een 0.1-bestand met een veldnaam die alleen letterlijk past en twee velden Fase leest na een bewaakte opslag nog letterlijk', async () => {
  const TWO = '\\\\';
  const defs: CustomFieldDef[] = [{ id: 'cfd-0', name: TWO, type: 'text' }, { id: 'cfd-1', name: 'Fase', type: 'text' }, { id: 'cfd-2', name: 'Fase', type: 'text' }];
  const written = asMainWriter(writeIFC({ ...BRON, tasks: BRON.tasks.map(t => ({ ...t, activityCodes: undefined, customFields: undefined })),
    activityCodeTypes: [{ id: 'act-0', name: 'Code', values: [] }], customFieldDefs: defs }));
  const structure = /(IFCPROPERTYSINGLEVALUE\('structure',\$,IFCTEXT\(')((?:[^']|'')*)('\),\$\))/;
  const found = structure.exec(written);
  assert.ok(found, 'een structuurrecord');
  const literal = decodeStepText(unescapeStepQuotes(found[2])).replace(/'/g, "''");
  const source = withLines(written.replace(structure, (_, open: string, _body: string, close: string) => open + literal + close)
    .replace(/IFCAPPLICATION\((#\d+),'[^']*','Open Planner Studio','OPS'\)/, (_, org: string) => `IFCAPPLICATION(${org},'0.1','Open Planner Studio','OPS')`), [REVIT]);
  const names = (o: Opened) => o.store.getState().customFieldDefs.map(def => def.name);
  const opened = await open(source, true);
  assert.deepEqual(names(opened), [TWO, 'Fase', 'Fase'], 'geopend: de letterlijke lezing');
  opened.store.getState().setProject({ description: 'Nieuwe omschrijving' });
  const saved = await saveAs(opened);
  uniqueNamesPerSet(saved);
  assert.match(saved, /'Fase \(2\)'/, 'het tweede veld Fase krijgt een eigen naam');
  for (const flag of FLAGS) {
    const back = await open(saved, flag);
    assert.equal(back.store.getState().project.description, 'Nieuwe omschrijving');
    assert.deepEqual(names(back), [TWO, 'Fase', 'Fase'], `heropend met de flag ${flagName(flag)}: nog de letterlijke lezing`);
  }
});

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
checkVoltooid();
