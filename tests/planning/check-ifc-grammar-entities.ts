import './domStub';
import { checkVoltooid } from './checkKit';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readIFC, readStepGrammar, stepEntitiesFromClassicLoop, stepEntitiesFromGrammar } from '@/services/ifc/ifcReader';
import { IfcParseError } from '@/services/ifc/ifcErrors';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { StepFileGrammar } from '@/services/ifc/stepFileGrammar';
import type { ImportResult } from '@/services/importTypes';

const heapChildFile = process.env.OPS_GRAMMAR_HEAP_FILE;
if (heapChildFile !== undefined) {
  try { readIFC(readFileSync(heapChildFile, 'utf8')); console.log('geopend'); }
  catch (error) { console.log(error instanceof IfcParseError ? error.reason : 'andere fout'); }
  checkVoltooid();
  process.exit(0);
}

let checks = 0;
const failures: string[] = [];
function eq(label: string, actual: unknown, expected: unknown): void {
  checks++;
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) failures.push(`${label}: ${a.slice(0, 200)} ≠ ${e.slice(0, 200)}`);
}

function classicLoopOutcome(text: string): string {
  try { return JSON.stringify(stepEntitiesFromClassicLoop(text, readStepGrammar(text))); }
  catch (error) { return error instanceof IfcParseError ? `weigering ${error.reason}` : 'andere fout'; }
}

function grammarOutcome(text: string): { outcome: string; viaGrammar: boolean } {
  const grammar = readStepGrammar(text);
  const fromGrammar = stepEntitiesFromGrammar(text, grammar);
  if (fromGrammar !== undefined) return { outcome: JSON.stringify(fromGrammar), viaGrammar: true };
  try { return { outcome: JSON.stringify(stepEntitiesFromClassicLoop(text, grammar)), viaGrammar: false }; }
  catch (error) { return { outcome: error instanceof IfcParseError ? `weigering ${error.reason}` : 'andere fout', viaGrammar: false }; }
}

const verdict = (grammar: StepFileGrammar) => [grammar.state, grammar.failedAt, grammar.model, grammar.dataSections, grammar.literalStrings];
function runMatchesStep(label: string, text: string): void {
  const stepped = new StepFileGrammar(false);
  for (let i = 0; i < text.length; i++) stepped.step(text.charCodeAt(i), i);
  stepped.end(text.length);
  checks++;
  const run = verdict(readStepGrammar(text));
  if (JSON.stringify(run) !== JSON.stringify(verdict(stepped))) failures.push(`${label}: run geeft ${JSON.stringify(run)}, step ${JSON.stringify(verdict(stepped))}`);
}

let viaGrammar = 0;
function sameAsClassicLoop(label: string, text: string, mustUseGrammar = false): void {
  runMatchesStep(label, text);
  const read = grammarOutcome(text);
  if (read.viaGrammar) viaGrammar++;
  if (mustUseGrammar) eq(`${label}: de entiteiten komen uit de grammatica`, read.viaGrammar, true);
  checks++;
  if (read.outcome !== classicLoopOutcome(text)) failures.push(`${label}: andere entiteiten dan de lus van main`);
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
try {
  const walls: string[] = [];
  for (let k = 0; k < 500_000; k++) walls.push(`#${2_000_000 + k}=IFCWALL('wand${k}',#6,'wand ${k}',$,$,$,$,$,$);\n`);
  const wallFile = join(heapDir, 'wanden.ifc');
  writeFileSync(wallFile, showcase.slice(0, closing) + walls.join('') + showcase.slice(closing));
  walls.length = 0;
  let outcome: string;
  try {
    outcome = execFileSync(process.execPath, ['--max-old-space-size=192', process.argv[1]], {
      env: { ...process.env, OPS_GRAMMAR_HEAP_FILE: wallFile }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch { outcome = 'geheugen op of andere fout'; }
  eq('500.000 wanden met 192 MiB heap: weigert als model, zoals base', outcome, 'building-model');
} finally { rmSync(heapDir, { recursive: true, force: true }); }

const uri = task52("\n#999999=IFCPROPERTYSINGLEVALUE(<x);#7=IFCTASK(>,$,$,$);\n#52=IFCTASK(");
sameAsClassicLoop('een URI in een parameter: de lus van main beslist', uri);
eq('een URI in een parameter: de grammatica geeft geen entiteiten', stepEntitiesFromGrammar(uri, readStepGrammar(uri)), undefined);

function reason(text: string): string {
  try { readIFC(text); return 'geopend'; }
  catch (error) { return error instanceof IfcParseError ? error.reason : 'andere fout'; }
}
eq('complexe instantie met een wand weigert', reason(task52("\n#999999=(IFCWALL('x',$)IFCROOT());\n#52=IFCTASK(")), 'building-model');
eq('wand in de tweede sectie weigert', reason(splitAt('ENDSEC ;').replace('\n#52=IFCTASK(', "\n#999999=IFCWALL('x',$);\n#52=IFCTASK(")), 'building-model');
eq('geen DATA-sectie', reason(showcase.slice(0, showcase.indexOf('\nDATA;') + 1) + 'END-ISO-10303-21;\n'), 'no-data-section');
eq('alleen een sectiekop DATA(…): geen datasectie, zoals main', reason(showcase.replace('\nDATA;\n', "\nDATA('deel 1',('IFC4X3_ADD2'));\n")), 'no-data-section');
const broken = task52('\n#999998=IFCREAL(1E5);\n#52=IFCTASK(');
eq('een bestand buiten de grammatica: de grammatica keurt het af', readStepGrammar(broken).state, 'failed');
sameAsClassicLoop('een bestand buiten de grammatica', broken);
eq('een bestand buiten de grammatica opent zoals voorheen met de lus', readIFC(broken).tasks.length, 260);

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

console.log(`${checks - failures.length}/${checks} checks: de entiteiten uit de grammatica zijn die van de lus van main (${viaGrammar} keer via de grammatica)`);
for (const failure of failures) console.error(`XX ${failure}`);
if (failures.length) process.exitCode = 1;
checkVoltooid();
