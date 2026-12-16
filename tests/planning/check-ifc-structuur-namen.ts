import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareIfcWrite } from '@/services/ifc/foreign/mergeWriter';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { indexOfStepDataSection } from '@/services/ifc/stepDataSection';
import { stepStringEnd, unescapeStepQuotes } from '@/services/ifc/stepLexical';
import { decodeStepText } from '@/services/ifc/stepText';
import { stepTextCoding } from '@/services/ifc/stepTextCoding';
import type { ActivityCodeType, CustomFieldDef } from '@/types/structure';
import { cloneDomain } from './ifcMergeKern';
import { openInStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
installDeterminism();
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
    fields: s.customFieldDefs.flatMap((def, d) => (task.customFields?.[def.id] === undefined ? [] : [`${d}:${task.customFields[def.id]}`])),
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
    const customFields = Object.fromEntries(customFieldDefs.filter(() => random() < 0.7).map(def => [def.id, `waarde-${def.id}`]));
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
        fields: customFieldDefs.flatMap((def, d) => (task.customFields?.[def.id] === undefined ? [] : [`${d}:${task.customFields[def.id]}`])),
      }));
      const byGuid = new Map(s.tasks.map((task, i) => [task.id, assignments(opened)[i]]));
      const got = tasks.map(task => byGuid.get(task.id));
      assert.deepEqual(got, want, 'elke toewijzing gelezen');
      stats.assignments += want.reduce((n, task) => n + task.codes.length + task.fields.length, 0);
      opened.store.getState().setProject({ description: 'Nieuwe omschrijving' });
      if (stats.samples === 1) {
        const i = tasks.findIndex(task => !task.childIds.length);
        for (const value of ['Ruwbouw', 'Afwerking']) {
          const field = s.addCustomField('Fase', 'text');
          const type = s.addActivityCodeType('Fase');
          s.setTaskCustomField(tasks[i].id, field, value);
          s.setTaskActivityCode(tasks[i].id, type, s.addActivityCodeValue(type, { code: value }));
          want[i].fields.push(`${opened.store.getState().customFieldDefs.length - 1}:${value}`);
          want[i].codes.push(`${opened.store.getState().activityCodeTypes.length - 1}:0`);
        }
      }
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

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
checkVoltooid();
