import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { asciiJson } from '@/services/ifc/ifcPsets';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { parsedJson } from '@/services/ifc/jsonMembers';
import { unescapeStepQuotes } from '@/services/ifc/stepLexical';
import type { ActivityCodeType, CustomFieldDef } from '@/types/structure';
import { decodeStepText } from '@/services/ifc/stepText';
import { stepTextCoding } from '@/services/ifc/stepTextCoding';
import { openInStore } from './ifcAppRoute';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';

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

let seed = 777;
const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
const word = (special: number) => {
  let out = '';
  for (let i = 1 + Math.floor(random() * 6); i > 0; i--) out += random() < special ? pick(['"', '\\', "'"]) : pick(['a', 'B', ' ', '-', '1', 'ü']);
  return out.trim() || 'x';
};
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
  const content = ops01File(writeIFC({ ...BRON, tasks: BRON.tasks.map(t => ({ ...t, activityCodes: undefined, customFields: undefined })), activityCodeTypes, customFieldDefs }));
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
if (failures.length > 0) {
  console.error(`XX ${failures.length} van ${stats.samples * 2} monsters verliezen een gedragen lid`);
  process.exit(1);
}
console.log('OK elk gedragen lid overleeft twee opslagen, met beide flags');
checkVoltooid();
