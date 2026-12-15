import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readIFC, readStepGrammar } from '@/services/ifc/ifcReader';
import {
  grammarStepTextCoding, lexedStepTextCoding, readsLiterallyAsStandard, standardStepBytesMapped, standardStepText, stepTextCoding,
  textCodingLexPasses, type StepTextCoding,
} from '@/services/ifc/stepTextCoding';
import { scanForeignToOpen, scanForeignToOpenLiterally } from '@/services/ifc/foreign/foreignScan';
import { stepStringEnd } from '@/services/ifc/stepLexical';
import { indexOfStepDataSection } from '@/services/ifc/stepDataSection';
import { installDeterminism } from './ifcPariteitKern';
import { checkVoltooid } from './checkKit';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const reseed = installDeterminism();

let passed = 0, failed = 0;
function check(label: string, run: () => void) {
  try { run(); passed++; console.log(`OK ${label}`); }
  catch (error) { failed++; console.error(`XX ${label}`, error); }
}

const ifcFiles = (dir: string): string[] => readdirSync(join(root, dir)).flatMap(name => {
  const path = join(dir, name);
  if (statSync(join(root, path)).isDirectory()) return ifcFiles(path);
  return name.endsWith('.ifc') ? [path] : [];
});
const CORPUS = [...ifcFiles('tests/planning/fixtures'), ...ifcFiles('public/examples')]
  .map(path => [path, readFileSync(join(root, path), 'utf8')] as const);

const VILLA = CORPUS.find(([path]) => path.endsWith('oude-tags/v2026.7.7-urentaak-10-villa-wassenaar.ifc'))![1];
const BOMEN = "#44=IFCTASK('$F5XyziXjNzN3PA$1zGNM9',#6,'Bomen beschermen','$'";
const OPS_01_TAIL = "'Open Planner Studio 0.1','Open Planner Studio','');";
const swap = (content: string, from: string, to: string) => {
  assert(content.includes(from), `de bron bevat ${from}`);
  return content.replace(from, () => to);
};
const withLines = (content: string, lines: readonly string[]) => {
  const end = content.lastIndexOf('ENDSEC;');
  return content.slice(0, end) + lines.join('\n') + '\n' + content.slice(end);
};
const describe = (content: string, value: string) => swap(content, BOMEN, BOMEN.replace(",'$'", `,'${value}'`));

const comparable = (value: unknown) => JSON.stringify(value, (_key, v: unknown) => v instanceof Map ? [...v] : v instanceof Set ? [...v]
  : typeof v === 'string' && /^asgn-[a-z0-9]+$/.test(v) ? 'asgn' : v);

const factsGrammar = (text: string) => readStepGrammar(text, undefined, false, true);

function compare(label: string, text: string): StepTextCoding | undefined {
  const lexed = lexedStepTextCoding(text);
  const grammar = factsGrammar(text);
  const fromGrammar = grammarStepTextCoding(text, grammar);
  if (fromGrammar !== undefined) assert.equal(fromGrammar, lexed, `${label}: de grammatica en de lex geven dezelfde codering`);
  grammar.releaseInstances();
  return fromGrammar;
}

type Piece = readonly [name: string, apply: (content: string) => string, path: 'grammatica' | 'lex' | 'vrij'];
const PIECES: readonly Piece[] = [
  ['backslashtekst met gelijke grenzen', c => describe(c, String.raw`C:\map\ `), 'grammatica'],
  ['netwerkpad', c => describe(c, String.raw`\\server\share\tekening.pdf`), 'grammatica'],
  ['\\X2\\-codering', c => describe(c, String.raw`\X2\00E9\X0\t\X\E9`), 'grammatica'],
  ['verdubbeld aanhalingsteken', c => describe(c, "it''s"), 'grammatica'],
  ['regeleinde in een tekst', c => describe(c, 'a\r\nb'), 'grammatica'],
  ['applicatie van een ander programma', c => withLines(c, ["#9001=IFCAPPLICATION(#4,'2026','Revit','REVIT');"]), 'grammatica'],
  ['tweede 0.1-applicatie met spaties', c => withLines(c, ["#9002= IFCAPPLICATION (#4,'0.1','Open Planner Studio','OPS');"]), 'grammatica'],
  ['applicatie als eerste deel van een complexe instantie', c => withLines(c,
    ["#9003=(IFCAPPLICATION(#4,'2026','Revit','REVIT')IFCREPRESENTATIONITEM());"]), 'grammatica'],
  ['modeltype als eerste deel van een complexe instantie', c => withLines(c,
    ["#9004=(IFCWALL('0abcdefghijkmnopqrstuv',$,'Wand',$,$,$,$,$,$)IFCREPRESENTATIONITEM());"]), 'grammatica'],
  ['modeltype als tweede deel van een complexe instantie', c => withLines(c,
    ["#9005=(IFCREPRESENTATIONITEM()IFCWALL('0abcdefghijkmnopqrstuv',$,'Wand',$,$,$,$,$,$));"]), 'grammatica'],
  ['modeltype in kleine letters', c => withLines(c, ["#9006=IfcWall('0abcdefghijkmnopqrstuv',$,'Wand',$,$,$,$,$,$);"]), 'grammatica'],
  ['applicatie in kleine letters', c => withLines(c, ["#9007=IfcApplication(#4,'2026','Revit','REVIT');"]), 'grammatica'],
  ['commentaar tussen de tekens van een applicatie', c => withLines(c,
    ["#9008 = /* a */ IFCAPPLICATION /* b */ (#4,'2026','Revit','REVIT');"]), 'grammatica'],
  ['applicatie in commentaar', c => withLines(c, ["/* #9009=IFCAPPLICATION(#4,'1.0','Ander','ANDER'); */"]), 'grammatica'],
  ['applicatie in een tekst', c => describe(c, "#9=IFCAPPLICATION(#4,''1.0'',''X'',''X'');"), 'grammatica'],
  ['regeleinde na een id voor het isgelijkteken', c => withLines(c, ["#9010\r\n=IFCPROPERTYSINGLEVALUE('x',$,$,$);"]), 'grammatica'],
  ['grens per lezing verschilt door \\S\\', c => withLines(c,
    [String.raw`#9011=IFCPROPERTYSINGLEVALUE('Pad',$,IFCTEXT('C:\S\'),$);#9012=IFCAPPLICATION(#4,'1.0','Ander','ANDER');`]), 'lex'],
  ['\\S\\ voor een verdubbeld aanhalingsteken', c => describe(c, String.raw`a\S\'`), 'lex'],
  ['regeleinde in een verdubbeld aanhalingsteken', c => describe(c, "a'\r\n'b"), 'lex'],
  ['regeleinde tussen twee aanhalingstekens', c => withLines(c,
    ["#9013=IFCPROPERTYSINGLEVALUE('a'\r\n',$,$,$);#9014=IFCAPPLICATION(#4,'1.0','Ander','ANDER');"]), 'lex'],
  ['regeleinde tussen / en * van commentaar', c => withLines(c,
    ["/\r\n* #9015=IFCAPPLICATION(#4,'1.0','Ander','ANDER'); */"]), 'lex'],
  ['regeleinde tussen * en / van commentaar', c => withLines(c,
    ["/* x *\r\n/ #9016=IFCAPPLICATION(#4,'1.0','Ander','ANDER');"]), 'lex'],
  ['regeleinde binnen een id', c => withLines(c, ["#90\r\n17=IFCAPPLICATION(#4,'1.0','Ander','ANDER');"]), 'lex'],
  ['regeleinde binnen het type van een applicatie', c => withLines(c, ["#9018=IFCAPPLI\r\nCATION(#4,'1.0','Ander','ANDER');"]), 'lex'],
  ['regeleinde binnen een modeltype', c => withLines(c, ["#9019=IFCWA\r\nLL('0abcdefghijkmnopqrstuv',$,'Wand',$,$,$,$,$,$);"]), 'lex'],
  ['URI in een ANCHOR-sectie', c => swap(c, '\nDATA;', "\nANCHOR;\n<a'b#9020=IFCAPPLICATION(#4,'1.0','Ander','ANDER');> = #1;\nENDSEC;\nDATA;"), 'lex'],
  ['0.1-staart in commentaar voor de kop', c => swap(c, 'FILE_DESCRIPTION', `/* ${OPS_01_TAIL} */ FILE_DESCRIPTION`), 'vrij'],
  ['kop van een ander programma', c => swap(c, OPS_01_TAIL, "'Autodesk Revit 2026','Autodesk Revit','');"), 'grammatica'],
];

check('elk bestand uit de fixtures en voorbeelden: de grammatica en de lex geven dezelfde codering', () => {
  let candidates = 0, viaGrammar = 0;
  for (const [path, text] of CORPUS) {
    const lexed = lexedStepTextCoding(text);
    if (lexed === 'standaard' && !text.includes("'0.1'")) {
      assert.equal(compare(path, text), 'standaard', `${path}: zonder 0.1-applicatie direct standaard`);
      continue;
    }
    if (factsGrammar(text).state !== 'valid') continue;
    candidates++;
    if (compare(path, text) !== undefined) viaGrammar++;
    else console.log(`   terugval op de lex: ${path} (${lexed})`);
  }
  assert(candidates >= 8, `genoeg geldige 0.1-bestanden in het corpus (${candidates})`);
  assert.equal(viaGrammar, candidates, 'elk 0.1-bestand uit het corpus krijgt zijn codering uit de grammatica, zonder lex');
});

check('elke variant: de grammatica en de lex geven dezelfde codering, en de grammatica valt alleen terug waar dat moet', () => {
  for (const [name, apply, path] of PIECES) {
    const text = apply(VILLA);
    const fromGrammar = compare(name, text);
    if (path === 'grammatica') assert.notEqual(fromGrammar, undefined, `${name}: de codering komt uit de grammatica`);
    if (path === 'lex') assert.equal(fromGrammar, undefined, `${name}: de grammatica valt terug op de lex`);
  }
});

check('de varianten die de codering bepalen: verwachte codering', () => {
  const want: Readonly<Record<string, StepTextCoding>> = {
    'applicatie van een ander programma': 'gemengd',
    'tweede 0.1-applicatie met spaties': 'gemengd',
    'modeltype als eerste deel van een complexe instantie': 'gemengd',
    'modeltype als tweede deel van een complexe instantie': 'ops-0.1',
    'modeltype in kleine letters': 'gemengd',
    'applicatie in kleine letters': 'ops-0.1',
    'applicatie als eerste deel van een complexe instantie': 'ops-0.1',
    'grens per lezing verschilt door \\S\\': 'gemengd',
    'kop van een ander programma': 'gemengd',
    'backslashtekst met gelijke grenzen': 'ops-0.1',
  };
  for (const [name, apply] of PIECES) {
    if (!(name in want)) continue;
    const text = apply(VILLA);
    assert.equal(lexedStepTextCoding(text), want[name], `${name} (lex)`);
    assert.equal(stepTextCoding(text, () => factsGrammar(text)), want[name], `${name} (via de lezer)`);
  }
});

check('willekeurige combinaties van varianten: de grammatica en de lex geven dezelfde codering', () => {
  let seed = 804;
  const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
  let viaGrammar = 0;
  for (let round = 0; round < 300; round++) {
    let text = VILLA;
    const names: string[] = [];
    const count = 1 + Math.floor(next() * 4);
    for (let k = 0; k < count; k++) {
      const [name, apply] = PIECES[Math.floor(next() * PIECES.length)];
      try { text = apply(text); names.push(name); } catch { continue; }
    }
    if (compare(`ronde ${round}: ${names.join(' + ')}`, text) !== undefined) viaGrammar++;
  }
  assert(viaGrammar > 50, `een flink deel van de combinaties gaat via de grammatica (${viaGrammar})`);
});

function literalEndsAreStandard(raw: Uint8Array): boolean {
  const data = indexOfStepDataSection(new TextDecoder('latin1').decode(raw), true);
  for (let i = Math.max(data, 0); data >= 0 && i < raw.length; i++) {
    if (raw[i] === 0x2f && raw[i + 1] === 0x2a) {
      let end = i + 2;
      while (end + 1 < raw.length && !(raw[end] === 0x2a && raw[end + 1] === 0x2f)) end++;
      i = end + 1;
    } else if (raw[i] === 0x27) {
      const close = stepStringEnd(raw, i, true);
      if (close < 0) return true;
      if (stepStringEnd(raw, i) !== close) return false;
      i = close;
    }
  }
  return true;
}

function literalScanAgrees(label: string, text: string, boundaries: { same: number; differ: number }): 'gelijk' | 'eigen' | 'geweigerd' {
  const raw = new TextEncoder().encode(text);
  const standard = standardStepBytesMapped(raw);
  const same = literalEndsAreStandard(raw);
  boundaries[same ? 'same' : 'differ']++;
  assert.equal(standard.sameBoundaries, same, `${label}: de standaardlezing heeft ${same ? 'dezelfde' : 'andere'} tekstgrenzen`);
  assert.deepEqual(Buffer.from(standard.bytes), Buffer.from(new TextEncoder().encode(standardStepText(text))), `${label}: dezelfde standaardtekst als de tekstweg`);
  const scanned = scanForeignToOpen(standard.bytes), literal = scanForeignToOpenLiterally(raw);
  if (!scanned.ok || !literal.ok) {
    assert.equal(literal.ok, scanned.ok, `${label}: dezelfde weigering`);
    return 'geweigerd';
  }
  assert.deepEqual(literal.chunkIds, scanned.chunkIds, `${label}: dezelfde stukken`);
  assert.deepEqual(literal.classes, scanned.classes, `${label}: dezelfde klassen`);
  assert.equal(literal.standardBoundariesDiffer, same ? undefined : true, `${label}: de scan meldt andere tekstgrenzen`);
  assert.equal(literal.chunkStarts[literal.chunkStarts.length - 1], raw.length, `${label}: het laatste stuk eindigt aan het einde van de bron`);
  for (let i = 0; i + 1 < literal.chunkStarts.length; i++) {
    const from = scanned.chunkStarts[i], to = Math.min(scanned.chunkStarts[i + 1], from + 24);
    const head = standard.bytes.subarray(from, to);
    const until = head.indexOf(0x27) < 0 ? head.length : head.indexOf(0x27);
    assert.deepEqual(Buffer.from(raw.subarray(literal.chunkStarts[i], literal.chunkStarts[i] + until)), Buffer.from(head.subarray(0, until)),
      `${label}: stuk ${i} begint in de bron op dezelfde tekens`);
  }
  const plain = scanForeignToOpen(raw);
  if (!plain.ok || plain.chunkIds.join() !== literal.chunkIds.join()) return 'eigen';
  assert.deepEqual(literal.chunkStarts, plain.chunkStarts, `${label}: dezelfde stukgrenzen als de gewone scan`);
  return 'gelijk';
}

check('de letterlijke scan: dezelfde standaardtekst als de tekstweg en stukgrenzen in de bron, voor het corpus, elke variant en willekeurige combinaties', () => {
  const seen = { gelijk: 0, eigen: 0, geweigerd: 0 };
  const boundaries = { same: 0, differ: 0 };
  for (const [path, text] of CORPUS) seen[literalScanAgrees(path, text, boundaries)]++;
  for (const [name, apply] of PIECES) seen[literalScanAgrees(name, apply(VILLA), boundaries)]++;
  for (const [name, value] of [['stuurteken na een aanhalingsteken', "Bomen'\r\n'beschermen"], ['backslash voor het aanhalingsteken', 'Pad C:\\S\\']] as const) {
    seen[literalScanAgrees(name, swap(VILLA, "'Bomen beschermen'", `'${value}'`), boundaries)]++;
  }
  let seed = 1451;
  const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
  for (let round = 0; round < 60; round++) {
    let text = VILLA;
    for (let k = 1 + Math.floor(next() * 4); k > 0; k--) {
      try { text = PIECES[Math.floor(next() * PIECES.length)][1](text); } catch { continue; }
    }
    seen[literalScanAgrees(`ronde ${round}`, text, boundaries)]++;
  }
  assert(seen.gelijk >= 60, JSON.stringify(seen));
  assert(boundaries.differ >= 2 && boundaries.same >= 60, JSON.stringify(boundaries));
});

check('de letterlijke scan zoekt elk teken één keer: 100000 teksten zonder / in ruim onder een seconde', () => {
  const data = VILLA.indexOf('DATA;') + 5;
  const lines = Array.from({ length: 100000 }, (_, k) => `#${900000 + k}=IFCLABEL('Taak ${k} \\ ${'x'.repeat(k % 7)}');`);
  const raw = new TextEncoder().encode(VILLA.slice(0, data) + '\n' + lines.join('\n') + '\nENDSEC;\nEND-ISO-10303-21;\n');
  const started = performance.now();
  const standard = standardStepBytesMapped(raw);
  const ms = performance.now() - started;
  assert.equal(standard.sameBoundaries, true);
  assert(standard.bytes.length > raw.length, 'elke backslash is verdubbeld');
  assert(ms < 1000, `${Math.round(ms)} ms`);
});

check('readIFC leest een puur en een gemengd 0.1-bestand zonder lex vooraf, met de codering uit de grammatica', () => {
  const pure = describe(VILLA, String.raw`C:\map\ zonder lex`);
  const mixed = withLines(describe(VILLA, String.raw`\\server\share gemengd`), ["#9001=IFCAPPLICATION(#4,'2026','Revit','REVIT');"]);
  for (const [label, text, coding] of [['puur', pure, 'ops-0.1'], ['gemengd', mixed, 'gemengd']] as const) {
    const before = textCodingLexPasses.count;
    const read = readIFC(text);
    assert.equal(textCodingLexPasses.count, before, `${label}: geen lex vooraf`);
    assert.equal(lexedStepTextCoding(text), coding, `${label}: de lex geeft ${coding}`);
    if (coding === 'ops-0.1') {
      assert.equal(read.tasks.find(task => task.name === 'Bomen beschermen')?.description, String.raw`C:\map\ zonder lex`, `${label}: letterlijk gelezen`);
    } else {
      assert((read.ifcTextReadings ?? []).length > 0, `${label}: de lezer noemt de afwijkende tekst`);
    }
  }
});

check('een puur 0.1-bestand zonder afwijkende tekstgrenzen: de lezer leest uit de grammatica precies wat de letterlijke klassieke lezing leest', () => {
  const shifted = PIECES.find(([name]) => name.startsWith('\\S\\ voor'))![1](VILLA);
  const shiftedGrammar = factsGrammar(shifted);
  assert.equal(shiftedGrammar.state, 'valid', 'de tekst met \\S\\ voor een verdubbeld aanhalingsteken is geldig in de normlezing');
  assert.equal(readsLiterallyAsStandard(shifted, shiftedGrammar), false, 'en de grenzen verschillen per lezing: geen lezing uit de grammatica');
  shiftedGrammar.releaseInstances();
  let compared = 0;
  const texts = [...CORPUS.map(([path, text]) => [path, text] as const), ...PIECES.map(([name, apply]) => [name, apply(VILLA)] as const)];
  for (const [label, text] of texts) {
    if (lexedStepTextCoding(text) !== 'ops-0.1') continue;
    const grammar = factsGrammar(text);
    const literalRecords = readsLiterallyAsStandard(text, grammar);
    grammar.releaseInstances();
    if (!literalRecords) continue;
    let viaGrammar: unknown, classic: unknown;
    reseed(1);
    try { viaGrammar = readIFC(text); } catch (error) { viaGrammar = String(error); }
    reseed(1);
    try { classic = readIFC(text, {}, { stepTextCoding: 'ops-0.1' }); } catch (error) { classic = String(error); }
    assert.equal(comparable(viaGrammar), comparable(classic), `${label}: gelijke lezing`);
    compared++;
  }
  assert(compared >= 8, `genoeg pure 0.1-bestanden vergeleken (${compared})`);
});

console.log(`\n${passed} geslaagd, ${failed} mislukt`);
if (failed > 0) process.exit(1);
checkVoltooid();
