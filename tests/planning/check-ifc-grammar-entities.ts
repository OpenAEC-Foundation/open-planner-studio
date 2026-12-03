import './domStub';
import { checkVoltooid } from './checkKit';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readIFC, readStepGrammar, stepEntitiesFromClassicLoop, stepEntitiesFromGrammar } from '@/services/ifc/ifcReader';
import { readIfcBytesDetailed } from '@/services/ifc/foreign/ifcBytesRoute';
import { IfcParseError } from '@/services/ifc/ifcErrors';
import { writeIFC, writeIFCForComparison } from '@/services/ifc/ifcWriter';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { stepInstanceBudget } from '@/services/ifc/stepInstanceBudget';
import { StepFileGrammar } from '@/services/ifc/stepFileGrammar';
import type { ImportResult } from '@/services/importTypes';
import { spaceWrittenStep } from '../fixtures/spacedIfc';

const heapChildFile = process.env.OPS_GRAMMAR_HEAP_FILE;
if (heapChildFile !== undefined) {
  try {
    const tasks = process.env.OPS_GRAMMAR_HEAP_ROUTE === 'bytes'
      ? (await readIfcBytesDetailed(new Uint8Array(readFileSync(heapChildFile)), {}, { createWorker: () => null })).result.tasks.length
      : readIFC(readFileSync(heapChildFile, 'utf8')).tasks.length;
    console.log(`taken: ${tasks}`);
  }
  catch (error) { console.log(error instanceof IfcParseError ? error.reason : 'andere fout'); }
  checkVoltooid();
  process.exit(0);
}

let checks = 0;
const failures: string[] = [];
function eq(label: string, actual: unknown, expected: unknown): void {
  checks++;
  const a = JSON.stringify(actual) ?? String(actual);
  const e = JSON.stringify(expected) ?? String(expected);
  if (a !== e) failures.push(`${label}: ${a.slice(0, 200)} ≠ ${e.slice(0, 200)}`);
}

function classicLoopOutcome(text: string, grammar: StepFileGrammar): string {
  try { return JSON.stringify(stepEntitiesFromClassicLoop(text, grammar)); }
  catch (error) { return error instanceof IfcParseError ? `weigering ${error.reason}` : 'andere fout'; }
}

function grammarOutcome(text: string, grammar: StepFileGrammar): { outcome: string; viaGrammar: boolean } {
  const fromGrammar = stepEntitiesFromGrammar(text, grammar);
  if (fromGrammar !== undefined) return { outcome: JSON.stringify(fromGrammar), viaGrammar: true };
  try { return { outcome: JSON.stringify(stepEntitiesFromClassicLoop(text, grammar)), viaGrammar: false }; }
  catch (error) { return { outcome: error instanceof IfcParseError ? `weigering ${error.reason}` : 'andere fout', viaGrammar: false }; }
}

const verdict = (grammar: StepFileGrammar) =>
  [grammar.state, grammar.failedAt, grammar.model, grammar.dataSections, grammar.literalStrings, grammar['sectionTokenAt']];
function fastMatchesStep(label: string, text: string) {
  const fast = readStepGrammar(text);
  const stepped = readStepGrammar(text, 'step');
  eq(`${label}: oordeel, foutpositie, sectiegrens en feiten`, verdict(fast), verdict(stepped));
  const read = grammarOutcome(text, fast);
  const fullRead = grammarOutcome(text, stepped);
  eq(`${label}: entiteiten uit dezelfde lezer`, read.viaGrammar, fullRead.viaGrammar);
  checks++;
  if (read.outcome !== fullRead.outcome) failures.push(`${label}: de snelle grammatica geeft andere records dan step()`);
  return { fast, read };
}

let viaGrammar = 0;
function sameAsClassicLoop(label: string, text: string, mustUseGrammar = false): void {
  const { fast, read } = fastMatchesStep(label, text);
  if (read.viaGrammar) viaGrammar++;
  if (mustUseGrammar) eq(`${label}: de entiteiten komen uit de grammatica`, read.viaGrammar, true);
  checks++;
  if (read.outcome !== classicLoopOutcome(text, fast)) failures.push(`${label}: andere entiteiten dan de lus van main`);
}

const showcase = readFileSync(resolve('public/examples/showcase-appartementencomplex.ifc'), 'utf8');
const firstTask = showcase.indexOf('\n#52=IFCTASK(') + 1;
const closing = showcase.lastIndexOf('ENDSEC;');
const splitAt = (terminator: string, header = 'DATA;') =>
  `${showcase.slice(0, firstTask)}${terminator}\n${header}\n${showcase.slice(firstTask)}`;
const task52 = (replacement: string) => showcase.replace('\n#52=IFCTASK(', replacement);
const owner52 = (replacement: string) =>
  showcase.replace("#52=IFCTASK('0WB_LjYd5ZEd_3uxUUupkn',#6,", `#52=IFCTASK('0WB_LjYd5ZEd_3uxUUupkn',${replacement}`);

const reviewerCases: ReadonlyArray<readonly [string, string, number]> = [
  ['ENDSEC ; en een tweede DATA-sectie', splitAt('ENDSEC ;'), 260],
  ['endsec; en een tweede DATA-sectie', splitAt('endsec;'), 260],
  ['ENDSEC⏎; en een tweede DATA-sectie', splitAt('ENDSEC\n;'), 260],
  ['ENDSEC; en een tweede DATA-sectie', splitAt('ENDSEC;'), 0],
  ['ENDSEC/*x*/; en een tweede DATA-sectie', splitAt('ENDSEC/* x */;'), 0],
  ['ENDSEC ; en een tweede sectie met sectiekop', splitAt('ENDSEC ;', "DATA('deel 2',('IFC4X3_ADD2'));"), 260],
  ['drie DATA-secties, de laatste na ENDSEC ;', splitAt('ENDSEC;').replace('\n#60=', '\nENDSEC ;\nDATA ;\n#60='), 0],
  ['commentaar vlak voor de laatste ENDSEC;', `${showcase.slice(0, closing)}/* laat commentaar */\n${showcase.slice(closing)}`, 260],
  ['commentaar tussen twee entiteiten', task52('\n/* x */#52=IFCTASK('), 260],
  ['commentaar in een entiteit', showcase.replace("#52=IFCTASK('0WB", "#52=IFCTASK(/* naam */'0WB"), 260],
  ['commentaar tussen de argumenten', owner52('/* eigenaar */#6,'), 260],
  ['#5<TAB>2', task52('\n#5\t2=IFCTASK('), 259],
  ['#5⏎2', task52('\n#5\r\n2=IFCTASK('), 259],
  ['IFC⏎TASK', task52('\n#52=IFC\nTASK('), 259],
  ['stuurteken tussen tokens', task52('\n#52\u0001=IFCTASK('), 259],
  ['verwijzing met regeleinde', owner52('#\n6,'), 260],
  ['\\N\\ tussen de argumenten', owner52('\\N\\#6,'), 260],
  ['regels met witruimte rond de tokens', task52('\n#52 =\n\tIFCTASK (\n'), 260],
  ['kleine letters in het type', task52('\n#52=ifctask('), 260],
  ['complexe instantie', task52("\n#999999=(IFCPROPERTYSINGLEVALUE('x',$,IFCTEXT('y'),$)IFCSIMPLEPROPERTY('z'));\n#52=IFCTASK("), 260],
];

const plan = (result: ImportResult) => JSON.stringify({
  tasks: result.tasks.length,
  names: result.tasks.map(task => task.name),
  sequences: result.sequences.length,
  resources: result.resources.map(resource => resource.name),
  assignments: result.assignments.length,
});

eq('de showcase heeft 260 taken', readIFC(showcase).tasks.length, 260);
for (const [label, text, tasks] of reviewerCases) {
  eq(`${label}: de grammatica keurt het bestand goed`, readStepGrammar(text).state, 'valid');
  sameAsClassicLoop(label, text, true);
  const read = readIFC(text);
  eq(`${label}: opent met ${tasks} taken, zoals main en base`, read.tasks.length, tasks);
  const rewritten = readIFC(writeIFC(read));
  eq(`${label}: herschreven nog ${tasks} taken`, rewritten.tasks.length, tasks);
  eq(`${label}: herschreven dezelfde planning`, plan(rewritten), plan(read));
}

const literalName = '\\X2\\0041\\X0\\';
const named = readIFC(showcase);
named.tasks[0].name = literalName;
const namedText = writeIFC(named);
const shared = readStepGrammar(namedText);
const firstRead = readIFC(namedText, {}, { stepGrammarForContent: shared });
const secondRead = readIFC(namedText, {}, { stepGrammarForContent: shared });
eq('twee keer lezen met dezelfde grammatica: de naam blijft letterlijk', [firstRead.tasks[0].name, secondRead.tasks[0].name], [literalName, literalName]);
eq('twee keer lezen met dezelfde grammatica: dezelfde planning', plan(secondRead), plan(firstRead));
eq('twee keer lezen met dezelfde grammatica: gelijk aan een verse lezing', plan(secondRead), plan(readIFC(namedText)));

const heapDir = mkdtempSync(join(tmpdir(), 'ops-grammar-heap-'));
function heapFixture(name: string, count: number, record: (id: number) => string, before: string, after: string, heapMiB = 192, route = 'text'): string {
  const file = join(heapDir, name);
  writeFileSync(file, before);
  for (let from = 0; from < count; from += 10_000) {
    let chunk = '';
    for (let i = from; i < Math.min(from + 10_000, count); i++) chunk += record(2_000_000 + i);
    appendFileSync(file, chunk);
  }
  appendFileSync(file, after);
  try {
    return execFileSync(process.execPath, [`--max-old-space-size=${heapMiB}`, process.argv[1]], {
      env: { ...process.env, OPS_GRAMMAR_HEAP_FILE: file, OPS_GRAMMAR_HEAP_ROUTE: route }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch { return 'geheugen op of andere fout'; }
}

try {
  const before = showcase.slice(0, closing);
  const after = showcase.slice(closing);
  const wall = (id: number) => `#${id}=IFCWALL('wand${id}',#6,'wand ${id}',$,$,$,$,$,$);\n`;
  const point = (id: number) => `#${id}=IFCCARTESIANPOINT((1.0,2.0,3.0));\n`;
  const property = (id: number) => `#${id}=IFCPROPERTYSINGLEVALUE('K${id}',$,IFCTEXT('V${id}'),$);\n`;
  eq('500.000 wanden met 192 MiB heap: weigert als model, zoals base',
    heapFixture('wanden.ifc', 500_000, wall, before, after), 'building-model');
  eq('750.000 punten vóór de eerste wand met 192 MiB heap: weigert als model, zoals base',
    heapFixture('punten.ifc', 750_000, point, before, wall(3_000_000) + after), 'building-model');
  eq('3.200.000 punten vóór de eerste wand met 192 MiB heap: weigert als model, zoals base',
    heapFixture('lange-puntenrij.ifc', 3_200_000, point, before, wall(6_000_000) + after), 'building-model');
  eq('300.000 eigenschappen gevolgd door een ongeldige reële waarde met 192 MiB heap: opent 260 taken, zoals base',
    heapFixture('late-fout.ifc', 300_000, property, before, '#3000000=IFCREAL(1E5);\n' + after), 'taken: 260');
  eq('500.000 eigenschappen na de letterlijke ENDSEC met 192 MiB heap: opent 260 taken, zoals base',
    heapFixture('tweede-sectie.ifc', 500_000, property, before + 'ENDSEC;\nDATA;\n', after), 'taken: 260');
  const legacyBefore = before.replace(/FILE_SCHEMA\(.*?\);/, "FILE_SCHEMA(('IFC2X3'));");
  eq('IFC2X3 via de bytesroute met 180.000 eigenschappen en 120 MiB heap: opent 260 taken, zoals base',
    heapFixture('ifc2x3.ifc', 180_000, property, legacyBefore, after, 120, 'bytes'), 'taken: 260');
} finally { rmSync(heapDir, { recursive: true, force: true }); }

const uri = task52("\n#999999=IFCPROPERTYSINGLEVALUE(<x);#7=IFCTASK(>,$,$,$);\n#52=IFCTASK(");
sameAsClassicLoop('een URI in een parameter: de lus van main beslist', uri);
eq('een URI in een parameter: de grammatica geeft geen entiteiten', stepEntitiesFromGrammar(uri, readStepGrammar(uri)), undefined);

function reason(text: string, stepGrammarForContent?: StepFileGrammar): string {
  try { readIFC(text, {}, { stepGrammarForContent }); return 'geopend'; }
  catch (error) { return error instanceof IfcParseError ? error.reason : 'andere fout'; }
}
eq('complexe instantie met een wand weigert', reason(task52("\n#999999=(IFCWALL('x',$)IFCROOT());\n#52=IFCTASK(")), 'building-model');
eq('wand in de tweede sectie weigert', reason(splitAt('ENDSEC ;').replace('\n#52=IFCTASK(', "\n#999999=IFCWALL('x',$);\n#52=IFCTASK(")), 'building-model');
eq('geen DATA-sectie', reason(showcase.slice(0, showcase.indexOf('\nDATA;') + 1) + 'END-ISO-10303-21;\n'), 'no-data-section');
eq('alleen een sectiekop DATA(…): geen datasectie, zoals main', reason(showcase.replace('\nDATA;\n', "\nDATA('deel 1',('IFC4X3_ADD2'));\n")), 'no-data-section');
const broken = task52('\n#999998=IFCREAL(1E5);\n#52=IFCTASK(');
eq('een bestand buiten de grammatica: de grammatica keurt het af', readStepGrammar(broken).state, 'failed');
eq('een bestand buiten de grammatica: de verzamelde instanties zijn vrijgegeven', readStepGrammar(broken)['instanceRecords']?.length ?? 0, 0);
sameAsClassicLoop('een bestand buiten de grammatica', broken);
eq('een bestand buiten de grammatica opent zoals voorheen met de lus', readIFC(broken).tasks.length, 260);

const afterClassicEnd = showcase.slice(0, closing) + 'ENDSEC;\nDATA;\n#3000000=IFCREAL(1.0);\n' + showcase.slice(closing);
eq('het record na de letterlijke ENDSEC wordt niet bewaard',
  readStepGrammar(afterClassicEnd)['instanceRecords']?.length, readStepGrammar(showcase)['instanceRecords']?.length);
const beforeClassicStart = showcase.replace('\nDATA;\n', "\nDATA('eerste',('IFC4X3_ADD2'));\n#3000000=IFCREAL(1.0);\nENDSEC;\nDATA;\n");
sameAsClassicLoop('na een eerste sectie zonder letterlijke DATA begint de inzameling bij DATA;', beforeClassicStart, true);

function ifcFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...ifcFiles(path));
    else if (name.endsWith('.ifc')) out.push(path);
  }
  return out;
}
const corpus = [...ifcFiles(resolve('public/examples')), ...ifcFiles(resolve('tests'))].sort();
for (const path of corpus) sameAsClassicLoop(`corpus ${path.slice(resolve('.').length + 1)}`, readFileSync(path, 'utf8'));
eq('het corpus telt bestanden', corpus.length > 50, true);

let seed = 0x804;
const random = (n: number) => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return (seed >>> 8) % n;
};
const inserts = [' ', '\n', '\t', '\r\n', '\u0001', '\u007f', '/* c */', '/*\n*/', '\\N\\', 'ENDSEC;\nDATA;\n', 'ENDSEC ;\nDATA;\n',
  'endsec;\ndata;\n', 'ENDSEC/**/;\nDATA;\n', "ENDSEC;\nDATA('x',('IFC4'));\n", 'ENDSEC\n;\nDATA\n;\n', '#',
  'x', "'", '(', '\uFEFF', '"0F"', '<u>', '.T.', '1.5E3', '\\X2\\00E9\\X0\\', '\u0000'];
const sources = [showcase, readFileSync(resolve('public/examples/showcase-verbouwing-eengezinswoning.ifc'), 'utf8')];
const fuzzCount = 400;
for (let k = 0; k < fuzzCount; k++) {
  let text = sources[k % sources.length];
  const dataAt = text.indexOf('\nDATA;') + 7;
  const edits = 1 + random(3);
  for (let e = 0; e < edits; e++) {
    const at = dataAt + random(text.length - dataAt - 30);
    text = text.slice(0, at) + inserts[random(inserts.length)] + text.slice(at);
  }
  sameAsClassicLoop(`fuzz ${k}`, text);
}
eq('de fuzz loopt meestal via de grammatica', viaGrammar > fuzzCount / 4, true);

const shortFile = (records: string) => "ISO-10303-21;HEADER;FILE_DESCRIPTION(('x'),'2;1');"
  + "FILE_NAME('x','',$,$,$,$,$);FILE_SCHEMA(('IFC4'));ENDSEC;DATA;" + records + 'ENDSEC;END-ISO-10303-21;';
const spacedRecord = "#1 = _A01($ ,* ,#0001  ,+12.3E-2 ,.T. ,'a,)= ''b''' ,IFCTEXT ( 'tekst'  )  );";
const spacedText = shortFile(spacedRecord);
const spacedGrammar = new StepFileGrammar(false);
const fallbackWords: string[] = [];
const finishWord = spacedGrammar['wordDone'].bind(spacedGrammar);
spacedGrammar['wordDone'] = () => {
  const at = spacedGrammar['wordAt'];
  const recordStart = spacedText.indexOf(spacedRecord);
  if (at >= recordStart && at < recordStart + spacedRecord.length) fallbackWords.push(spacedText.slice(at, at + 8));
  finishWord();
};
spacedGrammar.run(spacedText);
eq('spaties rond = en vóór scheidingstekens houden de instantie in het snelle pad', fallbackWords, []);
sameAsClassicLoop('spaties rond = en vóór gewone en getypeerde parameterscheiding', spacedText, true);
sameAsClassicLoop('commentaar en stuurtekens na gewone spaties blijven op het volledige pad',
  shortFile("#1 = _A01(#2 /* tussenruimte */ ,1. \u007f,'tekst' \n );"), true);
sameAsClassicLoop('spaties maken een ongeldig scheidingsteken niet geldig', shortFile('#1 = _A01(1.  ;);'));

const generated = generateBenchmarkProject(5000, { seed: 0x5eed });
generated.tasks[0].name = "Tekst, ) = 'met citaat'";
const generatedIfc = writeIFCForComparison(generated);
const spacedIfc = spaceWrittenStep(generatedIfc);
sameAsClassicLoop('5.000 geschreven taken met spaties buiten literals', spacedIfc, true);
const spacedPlan = readIFC(spacedIfc);
eq('de geschreven planning met spaties blijft volledig', spacedPlan.tasks.length, 5000);
eq('de geschreven planning met spaties houdt de waarden van de compacte invoer', plan(spacedPlan), plan(readIFC(generatedIfc)));

const rawText = shortFile("#1=IFCTASK('tekst');#2=IFCTASK(/*commentaar*/'andere tekst');");
const withoutRaw = stepEntitiesFromGrammar(rawText, readStepGrammar(rawText), false);
eq('de leesroute bewaart geen ruwe instantie bij gewone en afwijkende records',
  withoutRaw?.map(record => 'raw' in record), [false, false]);
eq('de leesroute zonder ruwe instanties behoudt tekst, id en type', withoutRaw,
  stepEntitiesFromClassicLoop(rawText, readStepGrammar(rawText), false));
const compact = readStepGrammar(shortFile('#1=IFCREAL(1.0,$,*,#1);'.repeat(600_000)))['instanceRecords'];
eq('600.000 gewone instanties behouden hun index', compact?.length, 600_000);
eq('600.000 gewone instanties gebruiken hoogstens 26 MiB aan posities', (compact?.bytes ?? Infinity) <= 26 * 1024 * 1024, true);
eq('een gedecodeerde planning van 60 MiB krijgt het volledige indexbudget', stepInstanceBudget(60 * 1024 * 1024), 80 * 1024 * 1024);
eq('de lange puntenrij vult het bronbudget vóór de modelweigering', stepInstanceBudget(138_081_815), 0);
const testRecords = [
  "#1=_A01($,*,#0001,+010,-002,13.,-2.0E-08,1.2e+3,.Enum_1.,'tekst','',('t',#1),IFCREAL(1.));",
  "#0001=ifcreal(1.);#2=IFC-DING('x');#3=!IFC_EXT(*);",
  "#1=IFCREAL(1E5);", "#1=IFCREAL(.5);", "#1=IFCREAL(1.E+);", "#1=IFCREAL(-);",
  "#1=IFCREAL(1.2E-3E4);", "#1=IFCREAL(1.2\u0001E-3);", "#1=IFCREAL(.A-.);",
  "#1=IFCTASK(*$,##1,.A.0);", "#1=IFCTASK(IFCTEXT('a','b'));",
  "#1=IFCTASK(ifcText('naam'),_T2(+3.0e-5),!A(#01),A-B(.T.));",
  "#1=IFCTASK(IFCTEXT('a,b)'),IFCTEXT('dubbel''citaat'),IFCTEXT(/*c*/'tekst'));",
  "#1=IFCTASK(IFCTEXT(''),IFCREAL(IFCNUMBER(1.)));",
  "#1=IFCTASK(IFCREAL(1.)$);", "#1=IFCTASK(IFCREAL());", "#1=IFCTASK(IFCTEXT('a';,$);",
  "#1=IFCTASK('a''b','a\u0000b','a'\u007f'b','a\\\\b','a\\S\\'b','&é📅');",
  "#1=IFCTASK('a'\u0000,'b');", "#1=IFCTASK('onafgesloten", "#1=IFCTASK('\\S\\');",
  "#1=IFCTASK('a'/*opmerking*/,$);", "#1=IFCTASK(#1\u007f,$\u0001, * );",
  "#1\u0001=IFC\u0001TASK('x');", "#1=IFCTASK(1\u00012,@32);", "#1=IFCTASK(#1#2);",
  "#1=IFCAPPLICATION(#2,'0.1','x','OPS');", "#1=IFCPROPERTYSET('guid',$,'OPS_Taken',(),$);",
  "#1=IFCAPPLICATION('OPS','0.2','OPS','ANDERS');#2=IFCPROPERTYSET('OPS_GUID',$,'Normaal','OPS_Omschrijving',$);",
  "#1=IFCAPPLICATION('naam','0.1','0.2','OPS');#2=IFCPROPERTYSET('guid',$,'OPS_Taken','anders',$);",
  "#1=IFCTASK('x');ENDSEC/* einde */;DATA;#2=IFCWALL($);",
  "#1=IFCTASK('x');ENDSEC ;DATA;#2=IFCTASK('y');",
  "#1=IFCTASK('x');ENDSEC;DATA;#2=IFCTASK(<u>);",
  "#1=(IFCWALL()IFCTASK($));", "#1=IFCTASK(());", "#1=IFCTASK(,);",
  `#${'1'.repeat((1 << 20) - 1)}=IFCREAL(1.);`,
  `#${'1'.repeat(1 << 20)}=IFCREAL(1.);`,
  `#1=${'A'.repeat(1 << 20)}(1.);`,
  `#1=IFCREAL(${'1'.repeat(1 << 20)});`,
  `#1=IFCREAL(${'1'.repeat((1 << 20) + 1)});`,
];
for (const [k, records] of testRecords.entries()) {
  const text = shortFile(records);
  fastMatchesStep(`grensgeval ${k + 1}`, text);
  eq(`grensgeval ${k + 1}: weigering via readIFC`, reason(text), reason(text, readStepGrammar(text, 'step')));
}

const tokens = ['$', '*', '#023', '+55.0', '1.E+0', '1E1', '.UNKNOWN_1.', '()', '(#1,*)',
  'IFCTEXT(\'tekst\')', "''", "'a''b'", "'a\\S\\'", "'a\u0000b'", "'einde'\u007f", '@4', '<u>'];
const heads = ['IFCTASK', 'IFCCARTESIANPOINT', '_IFC42', 'ifcTask', 'IFC-TEST', 'IFCWALL',
  "IFC\u0001TASK", 'IFCAPPLICATION', 'IFCPROPERTYSET', '!IFC_TEST'];
for (let k = 0; k < 800; k++) {
  const id = random(10_000);
  const type = heads[random(heads.length)];
  const args = Array.from({ length: random(10) }, () => tokens[random(tokens.length)]);
  const text = shortFile(`#${id}=${type}(${args.join(',')});#${id + 1}=IFCREAL(1.4E+4);`);
  fastMatchesStep(`gegenereerde instantie ${k + 1}`, text);
}

console.log(`${checks - failures.length}/${checks} checks: de entiteiten uit de grammatica zijn die van de lus van main (${viaGrammar} keer via de grammatica)`);
for (const failure of failures) console.error(`XX ${failure}`);
if (failures.length) process.exitCode = 1;
checkVoltooid();
