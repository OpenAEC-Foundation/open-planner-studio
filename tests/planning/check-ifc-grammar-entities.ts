import './domStub';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readIFC, readStepGrammar } from '@/services/ifc/ifcReader';
import { IfcParseError } from '@/services/ifc/ifcErrors';
import { writeIFC } from '@/services/ifc/ifcWriter';
import type { ImportResult } from '@/services/importTypes';

let checks = 0;
const failures: string[] = [];
function eq(label: string, actual: unknown, expected: unknown): void {
  checks++;
  if (JSON.stringify(actual) !== JSON.stringify(expected)) failures.push(`${label}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`);
}

const showcase = readFileSync(resolve('public/examples/showcase-appartementencomplex.ifc'), 'utf8');
const firstTask = showcase.indexOf('\n#52=IFCTASK(') + 1;
const closing = showcase.lastIndexOf('ENDSEC;');
const plan = (result: ImportResult) => JSON.stringify({
  tasks: result.tasks, sequences: result.sequences, resources: result.resources, assignments: result.assignments,
  calendar: result.calendar, baselines: result.baselines,
});
const original = readIFC(showcase);
const expected = plan(original);
const expectedRewrite = plan(readIFC(writeIFC(original)));

function reason(text: string): string {
  try { readIFC(text); return 'geopend'; }
  catch (error) { return error instanceof IfcParseError ? error.reason : 'andere fout'; }
}

function opensLikeOriginal(label: string, text: string): void {
  eq(`${label}: de grammatica keurt het bestand goed`, readStepGrammar(text).state, 'valid');
  const read = readIFC(text);
  eq(`${label}: ${original.tasks.length} taken`, read.tasks.length, original.tasks.length);
  eq(`${label}: dezelfde planning als het origineel`, plan(read) === expected, true);
  const rewritten = readIFC(writeIFC(read));
  eq(`${label}: herschreven nog ${original.tasks.length} taken`, rewritten.tasks.length, original.tasks.length);
  eq(`${label}: herschreven dezelfde planning`, plan(rewritten) === expectedRewrite, true);
}

const splitAt = (terminator: string, header = 'DATA;') =>
  `${showcase.slice(0, firstTask)}${terminator}\n${header}\n${showcase.slice(firstTask)}`;

eq('origineel: 260 taken', original.tasks.length, 260);
opensLikeOriginal('ENDSEC ; en een tweede DATA-sectie', splitAt('ENDSEC ;'));
opensLikeOriginal('endsec; en een tweede DATA-sectie', splitAt('endsec;'));
opensLikeOriginal('ENDSEC; en een tweede DATA-sectie', splitAt('ENDSEC;'));
opensLikeOriginal('ENDSEC⏎; en een tweede DATA-sectie', splitAt('ENDSEC\n;'));
opensLikeOriginal('ENDSEC/*x*/; en een tweede DATA-sectie', splitAt('ENDSEC/* x */;'));
opensLikeOriginal('tweede sectie met sectiekop', splitAt('ENDSEC;', "DATA('deel 2',('IFC4X3_ADD2'));"));
opensLikeOriginal('drie DATA-secties', splitAt('ENDSEC;').replace('\n#60=', '\nENDSEC ;\nDATA ;\n#60='));
opensLikeOriginal('commentaar vlak voor de laatste ENDSEC;',
  `${showcase.slice(0, closing)}/* laat commentaar */\n${showcase.slice(closing)}`);
opensLikeOriginal('commentaar tussen twee entiteiten', showcase.replace('\n#52=IFCTASK(', '\n/* x */#52=IFCTASK('));
opensLikeOriginal('commentaar in een entiteit', showcase.replace("#52=IFCTASK('0WB", "#52=IFCTASK(/* naam */'0WB"));
opensLikeOriginal('commentaar tussen de argumenten', showcase.replace("#52=IFCTASK('0WB_LjYd5ZEd_3uxUUupkn',#6,", "#52=IFCTASK('0WB_LjYd5ZEd_3uxUUupkn',/* eigenaar */#6,"));
opensLikeOriginal('#5<TAB>2', showcase.replace('\n#52=IFCTASK(', '\n#5\t2=IFCTASK('));
opensLikeOriginal('#5⏎2', showcase.replace('\n#52=IFCTASK(', '\n#5\r\n2=IFCTASK('));
opensLikeOriginal('IFC⏎TASK', showcase.replace('\n#52=IFCTASK(', '\n#52=IFC\nTASK('));
opensLikeOriginal('stuurteken tussen tokens', showcase.replace('\n#52=IFCTASK(', '\n#52\u0001=IFCTASK('));
opensLikeOriginal('verwijzing met regeleinde', showcase.replace("#52=IFCTASK('0WB_LjYd5ZEd_3uxUUupkn',#6,", "#52=IFCTASK('0WB_LjYd5ZEd_3uxUUupkn',#\n6,"));
opensLikeOriginal('\\N\\ tussen de argumenten', showcase.replace("#52=IFCTASK('0WB_LjYd5ZEd_3uxUUupkn',#6,", "#52=IFCTASK('0WB_LjYd5ZEd_3uxUUupkn',\\N\\#6,"));
opensLikeOriginal('regels met witruimte rond de tokens', showcase.replace('\n#52=IFCTASK(', '\n#52 =\n\tIFCTASK (\n'));
opensLikeOriginal('kleine letters in het type', showcase.replace('\n#52=IFCTASK(', '\n#52=ifctask('));
opensLikeOriginal('complexe instantie', showcase.replace('\n#52=IFCTASK(', "\n#999999=(IFCPROPERTYSINGLEVALUE('x',$,IFCTEXT('y'),$)IFCSIMPLEPROPERTY('z'));\n#52=IFCTASK("));

eq('complexe instantie met een wand weigert', reason(showcase.replace('\n#52=IFCTASK(', "\n#999999=(IFCWALL('x',$)IFCROOT());\n#52=IFCTASK(")), 'building-model');
eq('wand in de tweede sectie weigert', reason(splitAt('ENDSEC ;').replace('\n#52=IFCTASK(', "\n#999999=IFCWALL('x',$);\n#52=IFCTASK(")), 'building-model');
eq('geen DATA-sectie', reason(showcase.slice(0, showcase.indexOf('\nDATA;') + 1) + 'END-ISO-10303-21;\n'), 'no-data-section');
const broken = showcase.replace('\n#52=IFCTASK(', '\n#999998=IFCREAL(1E5);\n#52=IFCTASK(');
eq('een bestand buiten de grammatica: de grammatica keurt het af', readStepGrammar(broken).state, 'failed');
eq('een bestand buiten de grammatica opent zoals voorheen met de lus', readIFC(broken).tasks.length, 260);

console.log(`${checks - failures.length}/${checks} checks voor de entiteiten uit de grammatica groen`);
for (const failure of failures) console.error(`XX ${failure}`);
if (failures.length) process.exitCode = 1;
