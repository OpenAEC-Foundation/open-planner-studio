import { useAppStore } from '@/state/appStore';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { readIFC, decodeStepText } from '@/services/ifc/ifcReader';
import { encodeStepText, asciiJson } from '@/services/ifc/ifcPsets';
import { stepStringEnd, stepText, unquoteStepToken } from '@/services/ifc/stepLexical';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { scanForeignStep } from '@/services/ifc/foreign/oldOwnHeader';
import { escapedStepForm, fileReadsLiteral, literalStepForm } from '@/services/ifc/foreign/textForm';
import { textWriteCheck } from '@/services/ifc/foreign/targetForeignScan';
import { checkVoltooid } from './checkKit';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const S = () => useAppStore.getState();
let checks = 0;
const fails: string[] = [];
const eq = (label: string, got: unknown, want: unknown) => {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
};

eq('encode: accent en euro', encodeStepText('Café €5'), 'Caf\\X2\\00E9\\X0\\ \\X2\\20AC\\X0\\5');
eq('encode: backslash en apostrof', encodeStepText("C:\\map 't"), "C:\\\\map ''t");
eq('encode: emoji als \\X4\\', encodeStepText('a😀b'), 'a\\X4\\0001F600\\X0\\b');
eq('encode: regeleinde en tab', encodeStepText('a\r\n\tb'), 'a\\X2\\000D000A0009\\X0\\b');
eq('encode: gewoon ASCII ongewijzigd', encodeStepText('Fase 1 (ruwbouw); klaar'), 'Fase 1 (ruwbouw); klaar');
const samples = ['Café', '中文 planning', 'emoji 😀👷 en tekst', 'C:\\temp\\nieuw', "Van 't Hof", 'a\r\nb\tc', '\uD800 los', '\\X2\\ letterlijk', '€\\€', ''];
for (const s of samples) eq(`heen en terug: ${JSON.stringify(s)}`, decodeStepText(encodeStepText(s).replace(/''/g, "'")), s);
eq('decode: \\X\\ en \\S\\ (ISO 8859-1)', decodeStepText('\\X\\E9 \\S\\i'), 'é é');
eq('decode: \\PA\\ weggelaten', decodeStepText('\\PA\\abc'), 'abc');
eq('decode: onbekende reeks blijft staan', decodeStepText('a\\Qb'), 'a\\Qb');

S().newProject();
S().setProject({ name: 'Café Zuidas €', description: 'Omschrijving met 中文 en C:\\pad' });
const taskName = 'Stort 😀 fundering \\ "vloer" \'noord\'';
const id = S().addTask({ name: taskName });
S().updateTask(id, { notes: [{ id: 'n1', text: 'regel 1\r\nregel 2 — ë', done: false }] });
S().saveBaseline('Basis \\ één');
const text = writeIFC(buildWriteIFCInput(S(), 'planOnly'));
const nonAscii = [...text].filter((c) => { const k = c.charCodeAt(0); return k > 0x7E || (k < 0x20 && c !== '\n'); });
eq('geschreven bestand is zuiver ASCII (alleen \\n als regelscheiding)', nonAscii.length, 0);
eq('IFCAPPLICATION draagt het formaatteken', /IFCAPPLICATION\([^)]*'0\.2','Open Planner Studio','OPS'\)/.test(text), true);
const back = readIFC(text);
eq('projectnaam', back.project.name, 'Café Zuidas €');
eq('projectomschrijving', back.project.description, 'Omschrijving met 中文 en C:\\pad');
eq('taaknaam', back.tasks.find((t) => t.id === id)?.name, taskName);
eq('notitie', back.tasks.find((t) => t.id === id)?.notes?.[0]?.text, 'regel 1\r\nregel 2 — ë');
eq('baselinenaam (JSON-pset)', back.baselines?.map((b) => b.name), ['Basis \\ één']);

S().newProject();
const oldId = S().addTask({ name: 'PLAATSHOUDER' });
S().saveBaseline('BASISHOUDER');
const legacy = writeIFC(buildWriteIFCInput(S(), 'planOnly'))
  .replace("'0.2','Open Planner Studio','OPS'", "'0.1','Open Planner Studio','OPS'")
  .replace("'PLAATSHOUDER'", "'C:\\temp\\né ''t'")
  .split('BASISHOUDER').join('a\\\\b');
const oldBack = readIFC(legacy);
eq('oud bestand: letterlijke taaknaam', oldBack.tasks.find((t) => t.id === oldId)?.name, "C:\\temp\\né 't");
eq('oud bestand: JSON met backslash intact', oldBack.baselines?.map((b) => b.name), ['a\\b']);

const foreign = text
  .replace("'Open Planner Studio','OPS'", "'Ander Pakket','XYZ'")
  .replace(/'OPS_/g, "'XYZ_");
const foreignBack = readIFC(foreign);
eq('ander pakket: taaknaam gedecodeerd', foreignBack.tasks.some((t) => t.name === taskName), true);
eq('ander pakket: projectnaam gedecodeerd', foreignBack.project.name, 'Café Zuidas €');

const foreignOpsPset = text.replace("'Open Planner Studio','OPS'", "'Ander Pakket','XYZ'");
eq('ander pakket met OPS_-psets: de bron houdt de psets', foreignOpsPset.includes("'OPS_") && !foreignOpsPset.includes("'OPS');"), true);
const foreignOpsPsetBack = readIFC(foreignOpsPset);
eq('ander pakket met OPS_-psets: taaknaam gedecodeerd', foreignOpsPsetBack.tasks.some((t) => t.name === taskName), true);
eq('ander pakket met OPS_-psets: projectnaam gedecodeerd', foreignOpsPsetBack.project.name, 'Café Zuidas €');
{
  const index = scanForeignStep(new TextEncoder().encode(foreignOpsPset));
  const literal = Array.from({ length: index.count }, (_, c) => c).filter((c) => index.isEntity(c) && index.literalText(c));
  eq('ander pakket met OPS_-psets: de scanner leest niets letterlijk', literal.length, 0);
  eq('ander pakket met OPS_-psets: het formaat van het bestand is ontsnapt', fileReadsLiteral(new TextEncoder().encode(foreignOpsPset)), false);
  eq('ander pakket met OPS_-psets: de tekstcontrole van de kern weigert het bestand vóór elke tekstvergelijking', textWriteCheck(foreignOpsPset), 'foreign');
  const ownCheck = textWriteCheck(text);
  eq('eigen bestand: de tekstcontrole van de kern leest bron en uitvoer met de codering van de scanner',
    typeof ownCheck === 'function' ? ownCheck(text) : ownCheck, null);
  const zonderApplicatie = legacy.split('\n').filter((l) => !/=IFCAPPLICATION\(/.test(l)).join('\n');
  eq('zonder applicatie en met OPS_-psets: letterlijk, zoals main', readIFC(zonderApplicatie).tasks.find((t) => t.id === oldId)?.name, "C:\\temp\\né 't");
  eq('zonder applicatie en met OPS_-psets: het formaat van het bestand is letterlijk', fileReadsLiteral(new TextEncoder().encode(zonderApplicatie)), true);
  const oud = scanForeignStep(new TextEncoder().encode(zonderApplicatie));
  eq('zonder applicatie en met OPS_-psets: de scanner leest letterlijk', oud.literalText(oud.chunkOf(oud.id(Array.from({ length: oud.count }, (_, c) => c).find((c) => oud.type(c) === 'IFCTASK')!))), true);
}

{
  eq('asciiJson: accent en emoji', asciiJson(JSON.stringify('é😀')), '"\\u00e9\\ud83d\\ude00"');
  S().newProject();
  const jid = S().addTask({ name: 'JSON-taak' });
  const noteText = 'één café 😀 \uD800 los';
  S().updateTask(jid, { notes: [{ id: 'n1', text: noteText, done: false }] });
  S().saveBaseline('Basis één');
  const jsonText = writeIFC(buildWriteIFCInput(S(), 'planOnly'));
  const jsonLines = jsonText.split('\n').filter((l) => /IFCPROPERTYSINGLEVALUE\('(Notes|Baselines)'/.test(l));
  eq('Notes- en Baselines-pset gevonden', jsonLines.length, 2);
  eq('geen \\X2\\/\\X4\\ binnen een JSON-pset', jsonLines.some((l) => /\\X[24]\\/.test(l)), false);
  eq('accent als \\u-escape (backslash STEP-verdubbeld)', jsonLines.every((l) => l.includes('\\\\u00e9')), true);
  const jsonBack = readIFC(jsonText);
  eq('notitie verliesvrij terug', jsonBack.tasks.find((t) => t.id === jid)?.notes?.[0]?.text, noteText);
  eq('baselinenaam verliesvrij terug', jsonBack.baselines?.map((b) => b.name), ['Basis één']);
}

{
  const args = `'a\\S\\',b',42`;
  const endEncoded = stepStringEnd(args, 0);
  const endLegacy = stepStringEnd(args, 0, true);
  eq('verschoven apostrof: encoded boundary op offset 8', endEncoded, 8);
  eq('verschoven apostrof: legacy boundary op offset 5', endLegacy, 5);
  const shifted = args.slice(0, endEncoded + 1);
  eq('encoded: token gesliced op de boundary decodeert', stepText(shifted), 'a§,b');
  eq('encoded: resterend argument na de boundary is 42', args.slice(endEncoded + 1).split(',').pop(), '42');
  const legacyToken = args.slice(0, endLegacy + 1);
  eq('legacy: token gesliced op de boundary decodeert', stepText(legacyToken, true), 'a\\S\\');
  eq('legacy: resterend argument na de boundary is 42', args.slice(endLegacy + 1).split(',').pop(), '42');
  const tokens = [shifted, `'it''s'`, `'C:\\\\temp\\\\né ''t'`, '$', '42', args, ''];
  for (const tok of tokens) {
    eq(`parity encoded: stepText === decode(unquote) voor ${JSON.stringify(tok)}`, stepText(tok), decodeStepText(unquoteStepToken(tok)));
    eq(`parity literal: stepText(literal) === unquote voor ${JSON.stringify(tok)}`, stepText(tok, true), unquoteStepToken(tok));
  }
  eq('unquoteStepToken: non-quote token geeft lege string', unquoteStepToken('b\',42'), '');
  eq('unquoteStepToken: undefined geeft lege string', unquoteStepToken(undefined), '');
}

{
  const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const villa = readFileSync(join(ROOT, 'tests/planning/fixtures/oude-tags/v2026.7.7-urentaak-10-villa-wassenaar.ifc'), 'latin1');
  const zonderHistory = villa.replace("#42=IFCTASK('I5nDRRZHxbD9DTFVHdijYD',#6,'Bouwplaats inrichten','$'",
    "#42=IFCTASK('I5nDRRZHxbD9DTFVHdijYD',$,'Bouwplaats inrichten','Hekken \\X2\\2014\\X0\\ poort'");
  const losseApp = zonderHistory.replace('ENDSEC;\nEND-ISO', "#9001=IFCAPPLICATION(#4,'0.2','Open Planner Studio','OPS');\nENDSEC;\nEND-ISO");
  const omschrijving = (text: string, name: string) => readIFC(text).tasks.find(t => t.name === name)?.description;
  const letterlijk = (text: string, step: string) => {
    const index = scanForeignStep(new TextEncoder().encode(text));
    for (let i = 0; i < index.count; i++) if (index.isEntity(i) && index.id(i) === step) return index.literalText(i);
    return undefined;
  };
  eq('v2026.7.7 zonder history: omschrijving letterlijk', omschrijving(zonderHistory, 'Bouwplaats inrichten'), 'Hekken \\X2\\2014\\X0\\ poort');
  eq('v2026.7.7 met losse 0.2-applicatie: omschrijving blijft letterlijk', omschrijving(losseApp, 'Bouwplaats inrichten'), 'Hekken \\X2\\2014\\X0\\ poort');
  eq('v2026.7.7 met losse 0.2-applicatie: scanner leest #42 letterlijk', letterlijk(losseApp, '42'), true);
  const gemengd = losseApp
    .replace("#9001=IFCAPPLICATION", "#9002=IFCOWNERHISTORY(#3,#9001,$,.ADDED.,$,$,$,1768478400);\n#9001=IFCAPPLICATION")
    .replace("#44=IFCTASK('$F5XyziXjNzN3PA$1zGNM9',#6,'Bomen beschermen','$'", "#44=IFCTASK('$F5XyziXjNzN3PA$1zGNM9',#9002,'Bomen beschermen','Stam \\X2\\2014\\X0\\ kroon'")
    .replace("#46=IFCTASK('ujR1g$1P1htzNPkXgryZrv',#6,'Start bouw','$'", "#46=IFCTASK('ujR1g$1P1htzNPkXgryZrv',#6,'Start bouw','Kraan \\X2\\2014\\X0\\ mast'");
  eq('gemengd: taak onder de 0.2-history gedecodeerd', omschrijving(gemengd, 'Bomen beschermen'), 'Stam \u2014 kroon');
  eq('gemengd: taak onder de 0.1-history letterlijk', omschrijving(gemengd, 'Start bouw'), 'Kraan \\X2\\2014\\X0\\ mast');
  eq('gemengd: taak zonder history houdt de decodering van het bestand', omschrijving(gemengd, 'Bouwplaats inrichten'), 'Hekken \\X2\\2014\\X0\\ poort');
  eq('gemengd: scanner volgt dezelfde regel', [letterlijk(gemengd, '42'), letterlijk(gemengd, '44'), letterlijk(gemengd, '46')], [true, false, true]);
}

{
  const regel = "#6=IFCPERSON($,/* O'Brien */'Café \\X2\\2014\\X0\\',$);";
  eq('commentaar met apostrof: escapedStepForm laat het commentaar staan en ontsnapt de tekst', escapedStepForm(regel),
    "#6=IFCPERSON($,/* O'Brien */'Caf\\X2\\00E9\\X0\\ \\\\X2\\\\2014\\\\X0\\\\',$);");
  eq('commentaar met apostrof: literalStepForm vindt de tekst na het commentaar', literalStepForm("#7=IFCPERSON(/* O'Brien */'a\\\\b',$);", false),
    "#7=IFCPERSON(/* O'Brien */'a\\b',$);");
  eq('apostrof binnen een string blijft tekst, ook met /* erin', escapedStepForm("#8=X('it''s /* geen commentaar');"), "#8=X('it''s /* geen commentaar');");
}

if (fails.length) {
  for (const f of fails) console.log(`XX ${f}`);
  console.log(`XX  ifc-step-encoding: ${fails.length}/${checks} ROOD`);
  process.exit(1);
}
console.log(`OK  ifc-step-encoding: alle checks groen (${checks})`);
checkVoltooid();
