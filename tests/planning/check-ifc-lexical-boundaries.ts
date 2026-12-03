import './domStub';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { payloadFromImport } from '@/state/documentContract';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { IfcForeignOpenError, readIfcBytes } from '@/services/ifc/foreign/ifcBytesRoute';
import {
  scanStep, splitStepArgs, skipQuotedOrComment as skipBytesQuotedOrComment, stripComments as stripScannerComments,
} from '@/services/ifc/foreign/stepScanner';
import { pieceRefs, renumberedPiece } from '@/services/ifc/foreign/foreignReferences';
import { structuralCounts } from '@/services/ifc/foreign/mergeValidation';
import { skipStepComment, skipStepQuotedOrComment, stripStepComments } from '@/services/ifc/stepLexical';
import { oudeKop } from './ifcOudeKop';
import { scanTargetBytes, scanTargetSource } from '@/services/ifc/foreign/targetModelScan';
import { scanForeignTargetBytes } from '@/services/ifc/foreign/targetForeignScan';
import { checkVoltooid } from './checkKit';

// Het vaste voorbeeld is een volledig IFC-bestand. Alleen de onderzochte naam/commentaar verandert.
const source = readFileSync('public/examples/showcase-appartementencomplex.ifc', 'utf8');
const original = 'CPT soundings & soil investigation';
const baseline = readIFC(source).tasks.map(t => t.name);
const enc = new TextEncoder();
const withOldHeader = (text: string) => oudeKop('Eigen planning') + text.slice(text.indexOf('\nDATA;\n') + 7);
let checks = 0;
let failures = 0;
async function check(label: string, run: () => unknown | Promise<unknown>) {
  checks++;
  try { await run(); } catch (error) { failures++; console.error('XX', label, String(error)); }
}
// Fase 1c: deze bestaande gemaakte varianten weigeren bij de scanner; geen vrije keuze tussen openen en weigeren.
async function scannerRefuses(text: string, reason: 'tekst-zonder-einde' | 'onbekend-statement') {
  await assert.rejects(() => readIfcBytes(enc.encode(text), {}, { createWorker: () => null }),
    (error: unknown) => error instanceof IfcForeignOpenError && error.code === 'IFC_FOREIGN_OPEN_REFUSED'
      && error.fallback.kind === 'scanner' && error.fallback.reason === reason);
}
const insert = (fragment: string) => {
  const at = source.lastIndexOf('ENDSEC;');
  return source.slice(0, at) + fragment + '\n' + source.slice(at);
};
const wall = "#99999=IFCWALL('0wall00000000000000000',$,'Wall',$,$,$,$,$,$);";
await check('doelcontrole zoekt lineair door veel korte strings zonder backslashes', () => {
  const input = source.slice(0, source.indexOf('DATA;') + 5)
    + "\n#1=IFCTASK('x',$);\n".repeat(4000) + 'ENDSEC;\nEND-ISO-10303-21;';
  const bytes = enc.encode(input);
  let searched = 0;
  const indexOf = bytes.indexOf.bind(bytes);
  bytes.indexOf = (value, from = 0) => {
    const found = indexOf(value, from);
    searched += (found < 0 ? bytes.length : found + 1) - from;
    return found;
  };
  assert.equal(scanTargetBytes(bytes), 'no-model');
  // Meet doorzochte bytes, geen wandkloklimiet die van de runner afhangt.
  assert.ok(searched <= bytes.length * 50, `${searched} doorzochte bytes bij ${bytes.length} bronbytes`);
});
for (const [raw, expected] of [
  ["a\\S\\'", 'a§'],
  ["a\\S\\', (x); #99999=IFCWALL($); /* tekst */", 'a§, (x); #99999=IFCWALL($); /* tekst */'],
  ["a\\S\\'''b", "a§'b"],
  ["a\\\\S\\\\''b", "a\\S\\'b"],
] as const) {
  const input = source.replace(`'${original}'`, `'${raw}'`);
  const want = baseline.map(n => n === original ? expected : n);
  await check(`shiftliteral ${raw}: openen en heropenen`, () => {
    const opened = readIFC(input);
    assert.deepEqual(opened.tasks.map(t => t.name), want);
    const reopened = readIFC(writeIFC(buildWriteIFCInput(payloadFromImport(opened, null), 'planOnly')));
    assert.deepEqual(reopened.tasks.map(t => t.name), want);
  });
  await check(`shiftliteral ${raw}: bytes-route`, async () => {
    const bytes = enc.encode(input);
    const opened = await readIfcBytes(bytes, {}, { createWorker: () => null });
    assert.ok(opened.ifcSource);
    assert.deepEqual(opened.tasks.map(t => t.name), want);
    const index = scanStep(bytes);
    const task = opened.tasks.find(t => t.name === expected)!;
    const chunk = index.chunkOf(String(opened.ifcSource.stepIds[`task:${task.id}`]));
    assert.equal(index.argTokens(chunk)?.[2], `'${raw}'`);
    assert.equal(index.tokenText(chunk, index.argTokens(chunk)?.[2]), expected);
    assert.equal(index.chunkOf('99999'), -1);
  });
  await check(`shiftliteral ${raw}: doelcontrole`, () => assert.equal(scanTargetBytes(enc.encode(input)), 'no-model'));
}
const mixedLegacy = readFileSync('tests/fixtures/ifc-foreign/oud-eigen-0.1-plus-model.ifc', 'utf8');
const competing = "'Path C:\\S\\''/* title suffix' /* trailing comment */";
const withMixedQuotes = mixedLegacy.replace("'Set up site',$,$,'1.1'", competing + ",$,$,'1.1'")
  .replace("'Wand B',$,$,#472", competing + ',$,$,#472');
await check('gemengde STEP-bron kiest per entiteit de quotegrenzen van haar maker', async () => {
  const bytes = enc.encode(withMixedQuotes);
  const index = scanStep(bytes);
  const task = index.chunkOf('42');
  const wall = index.chunkOf('490');
  const legacyTitle = "Path C:\\S\\'/* title suffix";
  assert.equal(index.entityLiteralQuotes(task), true);
  assert.equal(index.tokenText(task, index.argTokens(task)?.[2]), legacyTitle);
  assert.equal(index.entityLiteralQuotes(wall), false);
  assert.equal(index.tokenText(wall, index.argTokens(wall)?.[2]), 'Path C:§');
  const opened = await readIfcBytes(bytes, {}, { createWorker: () => null });
  assert.equal(opened.tasks.find(t => opened.ifcSource?.stepIds['task:' + t.id] === 42)?.name, legacyTitle);
});
await check('structurele STEP-controle telt een hekje binnen letterlijke taaktekst niet als verwijzing', () => {
  const title = "'Path C:\\S\\'' #999999'";
  const input = mixedLegacy.replace("'Set up site',$,$,'1.1'", title + ",$,$,'1.1'");
  assert.notEqual(input, mixedLegacy);
  const index = scanStep(enc.encode(input));
  const task = index.chunkOf('42');
  assert.equal(index.entityLiteralQuotes(task), true);
  assert.equal(index.argTokens(task)?.[2], title);
  assert.equal(index.chunkOf('999999'), -1);
  assert.equal(structuralCounts(index).dangling.has('42|2|999999'), false);
});

await check('onbekende maker kiest geen van twee geldige quotegrenzen', async () => {
  const text = insert("#99999=IFCAPPLICATION($,'0.1','Open Planner Studio','OPS');")
    .replace(/(=IFCTASK\('[^']+',)#\d+(,'CPT soundings & soil investigation')/, '$1$$$2')
    .replace("'" + original + "'", competing);
  const bytes = enc.encode(text);
  assert.throws(() => scanStep(bytes), (error: unknown) =>
    (error as { reason?: unknown }).reason === 'onduidelijke-tekstgrenzen');
  assert.throws(() => readIFC(text), (error: unknown) =>
    (error as { reason?: unknown }).reason === 'onduidelijke-tekstgrenzen');
  await assert.rejects(() => readIfcBytes(bytes, {}, { createWorker: () => null }),
    (error: unknown) => error instanceof IfcForeignOpenError
      && error.fallback.kind === 'scanner' && error.fallback.reason === 'onduidelijke-tekstgrenzen');
  assert.equal(scanForeignTargetBytes(bytes), 'unreadable');
});
await check('shiftapostrof en komma blijven in één argument', () => {
  assert.deepEqual(splitStepArgs("'a\\S\\',b',42"), ["'a\\S\\',b'", '42']);
});
await check('shiftapostrof houdt tekst buiten de echte verwijzingen', () => {
  const piece = enc.encode("#1=IFCUNKNOWN('a\\S\\',#99,b',#42);");
  assert.deepEqual(pieceRefs(piece), [42]);
  assert.equal(new TextDecoder().decode(renumberedPiece(piece, 2, id => id + 1)), "#2=IFCUNKNOWN('a\\S\\',#99,b',#43);");
});
// De planningparser leest de eerste datasectie: een applicatie in een latere sectie mag haar tekst niet omduiden.
await check('tekstversie uit latere DATA verandert de eerste planning niet', () => {
  const external = source.replace(",'OPS');", ",'THIRD');").replace(/'OPS_/g, "'EXT_");
  const at = external.lastIndexOf('ENDSEC;');
  const extra = external.slice(0, at) + "ENDSEC;\nDATA;\n#99999=IFCAPPLICATION($,'0.1','Open Planner Studio','OPS');\n" + external.slice(at);
  const name = "a\\S\\'";
  const withShift = extra.replace(`'${original}'`, `'${name}'`);
  const expected = readIFC(external.replace(`'${original}'`, `'${name}'`)).tasks.map(t => t.name);
  assert.equal(expected.length, baseline.length);
  assert.ok(expected.includes('a§'));
  assert.deepEqual(readIFC(withShift).tasks.map(t => t.name), expected);
});
// Oude OPS 0.1 schreef backslashes letterlijk. De dialectkeuze moet vóór de quotegrenzen gelden.
const legacySource = source.replace("'0.2','Open Planner Studio','OPS'", "'0.1','Open Planner Studio','OPS'");
assert.notEqual(legacySource, source);
const legacyBaseline = readIFC(legacySource).tasks.map(t => t.name);
for (const laterData of [false, true]) await check('de gewone lezer bewaart de oude quotegrens, maker in latere DATA: ' + laterData, () => {
  const withExternalOwner = legacySource
    .replace(`'${original}'`, "'Pad C:\\S\\'")
    .replace("#6,'Obtain building permit'", '#99002,' + competing)
    .replace('ENDSEC;\nEND-ISO-10303-21;', [
      ...(laterData ? ['ENDSEC;', 'DATA;'] : []),
      "#99001=IFCAPPLICATION(#4,'1.0','Externe planner','EXTERN');",
      '#99002=IFCOWNERHISTORY(#3,#99001,$,.ADDED.,$,$,$,0);',
      'ENDSEC;', 'END-ISO-10303-21;',
    ].join('\n'));
  assert(withExternalOwner.includes('#99002,' + competing));
  const fullIndex = scanStep(enc.encode(withExternalOwner));
  const task = fullIndex.chunkOf('58');
  assert.equal(fullIndex.tokenText(task, fullIndex.argTokens(task)?.[2]), 'Path C:§');
  const want = legacyBaseline.map(name => name === original ? 'Pad C:\\S\\'
    : name === 'Obtain building permit' ? "Path C:\\S\\'/* title suffix" : name);
  assert.deepEqual(readIFC(withExternalOwner).tasks.map(t => t.name), want);
});
for (const boundary of ['ENDSEC ;', 'ENDSEC/* einde */;']) await check('quotegrens volgt de klassieke DATA-afsluiting: ' + boundary, () => {
  const input = legacySource.replace(`'${original}'`, competing)
    .replace("'Obtain building permit',$,", competing + ',$,')
    .replace('\n#58=IFCTASK(', '\n' + boundary + '\nDATA;\n#58=IFCTASK(');
  assert(input.includes(boundary + '\nDATA;\n#58=IFCTASK('));
  const names = readIFC(input).tasks.map(task => task.name);
  if (boundary === 'ENDSEC ;') {
    assert.equal(names.length, legacyBaseline.length);
    assert.equal(names.filter(name => name === "Path C:\\S\\'/* title suffix").length, 2);
  } else {
    assert.equal(names.length, 3);
    assert.equal(names.filter(name => name === "Path C:\\S\\'/* title suffix").length, 1);
  }
});
for (const [label, text, want] of [
  ['oud letterlijk pad', legacySource.replace(`'${original}'`, "'Pad C:\\S\\'"), legacyBaseline.map(n => n === original ? 'Pad C:\\S\\' : n)],
  ['tolerant letterlijk pad', source.replace(`'${original}'`, "'Pad C:\\S\\'"), baseline.map(n => n === original ? 'Pad C:\\S\\' : n)],
  ['CRLF na backslash', source.replace(`'${original}'`, "'a\\\r\nb'"), baseline.map(n => n === original ? 'a\\\r\nb' : n)],
] as const) {
  for (const bytesRoute of [false, true]) {
    await check(`${label}, bytes=${bytesRoute}: openen en opslaan/heropenen`, async () => {
      const opened = bytesRoute ? await readIfcBytes(enc.encode(text), {}, { createWorker: () => null }) : readIFC(text);
      assert.deepEqual(opened.tasks.map(t => t.name), want);
      if (bytesRoute && label === 'oud letterlijk pad') {
        assert.ok(opened.ifcSource);
        const index = scanStep(enc.encode(text));
        const task = opened.tasks.find(t => t.name === 'Pad C:\\S\\')!;
        const chunk = index.chunkOf(String(opened.ifcSource.stepIds[`task:${task.id}`]));
        assert.equal(index.argTokens(chunk)?.[2], "'Pad C:\\S\\'");
      }
      const saved = writeIFC(buildWriteIFCInput(payloadFromImport(opened, null), 'planOnly'));
      const reopened = bytesRoute ? await readIfcBytes(enc.encode(saved), {}, { createWorker: () => null }) : readIFC(saved);
      assert.deepEqual(reopened.tasks.map(t => t.name), want);
      // #916: de huidige kop met gebroken DATA valt buiten het oude sjabloon; geen doelvrijbrief meer.
      assert.equal(scanTargetBytes(enc.encode(text)), label === 'CRLF na backslash' ? 'no-model' : 'unreadable');
      const old = withOldHeader(text);
      assert.deepEqual(readIFC(old).tasks.map(t => t.name), want);
      assert.equal(scanTargetBytes(enc.encode(old)), 'no-model');
    });
  }
}
await check('quotecontrole bij te grote UTF-8-terugval weigert onopgeloste tekstgrenzen', async () => {
  const text = source.replace(`'${original}'`, "'é Pad C:\\S\\'");
  const data = enc.encode(text);
  assert(data.length > text.length, 'de fixture maakt het verschil tussen bytes en code-eenheden zichtbaar');
  const reason = (error: unknown) => (error as { reason?: string }).reason === 'onduidelijke-tekstgrenzen';
  assert.throws(() => readIFC(text, {}, { stepQuoteScanMaxBytes: data.length - 1 }), reason);
  await assert.rejects(() => readIfcBytes(data, {}, { maxBytes: data.length - 1 }), reason);
  assert(readIFC(text, {}, { stepQuoteScanMaxBytes: data.length }).tasks.some(task => task.name === 'é Pad C:\\S\\'));
});
await check('tolerante quotegrenzen bij expliciete literalStepIds-route', () => {
  const text = source.replace(`'${original}'`, "'Pad C:\\S\\'");
  const opened = readIFC(text, {}, { literalStepIds: new Set() });
  assert.deepEqual(opened.tasks.map(t => t.name), baseline.map(n => n === original ? 'Pad C:\\S\\' : n));
  assert.deepEqual(readIFC(writeIFC(buildWriteIFCInput(payloadFromImport(opened, null), 'planOnly'))).tasks.map(t => t.name), opened.tasks.map(t => t.name));
});
// De doelcontrole mag een echte wand ná zo'n oude letterlijke padnaam niet missen.
const legacyModel = source.slice(0, source.indexOf('DATA;') + 5)
  + "\n#1=IFCAPPLICATION($,'0.1','Open Planner Studio','OPS');\n"
  + "#2=IFCTASK('g',$,'Pad C:\\S\\',$,$,'1',$,$,$,.F.,$,$,.CONSTRUCTION.);\n"
  + wall + '\nENDSEC;\nEND-ISO-10303-21;';
for (const oldHeader of [false, true]) for (const size of [1, 2, 7]) {
  await check(`oud letterlijk pad, oude kop=${oldHeader}, stroom ${size}: echte wand weigeren`, async () => {
    const text = oldHeader ? withOldHeader(legacyModel) : legacyModel;
    assert.throws(() => readIFC(text), (e: unknown) => (e as { reason?: string }).reason === 'building-model');
    const bytes = enc.encode(text);
    let at = 0;
    const got = await scanTargetSource({
      next: async () => { if (at === bytes.length) return null; const b = bytes.subarray(at, at + size); at += b.length; return b; },
      seek: async (offset) => { at = offset; },
    });
    // De huidige kapotte vorm weigert conservatief; het exacte oude sjabloon ziet de wand via de leeslus.
    assert.equal(got, oldHeader ? 'model' : 'unreadable');
  });
}
for (const control of ['\n', '\r', '\t', '\0', '\x1f', '\x7f']) {
  const fragment = `/${control}* ${wall} */`;
  const commented = insert(fragment);
  // Dezelfde geldige kop met een kleine datasectie: elke bytegrens testen kost zo geen miljoenen microtaken.
  const streamText = source.slice(0, source.indexOf('DATA;') + 5)
    + "\n#1=IFCTASK('g',$,'Taak',$,$,'1',$,$,$,.F.,$,$,.CONSTRUCTION.);\n"
    + fragment + '\nENDSEC;\nEND-ISO-10303-21;';
  await check(`commentaarstart ${JSON.stringify(control)}: geen model`, async () => {
    assert.deepEqual(readIFC(commented).tasks.map(t => t.name), baseline);
    assert.equal(scanTargetBytes(enc.encode(commented)), 'no-model');
    await scannerRefuses(commented, 'onbekend-statement');
  });
  const exposed = insert(`/* tekst *${control}/ ${wall} /* tekst */`);
  await check(`commentaareinde ${JSON.stringify(control)}: model geweigerd`, () => {
    assert.throws(() => readIFC(exposed), (e: unknown) => (e as { reason?: string }).reason === 'building-model');
    assert.equal(scanTargetBytes(enc.encode(exposed)), 'model');
  });
  for (const size of [1, 2, 7]) {
    await check(`stroom ${size}, ${JSON.stringify(control)}: dezelfde grens`, async () => {
      const bytes = enc.encode(streamText);
      let at = 0;
      const got = await scanTargetSource({
        next: async () => { if (at === bytes.length) return null; const b = bytes.subarray(at, at + size); at += b.length; return b; },
        seek: async (offset) => { at = offset; },
      });
      assert.equal(got, 'no-model');
    });
  }
}
const delimiterControls = ['\n', '\r', '\t', '\0', '\x1f', '\x7f'];
for (const control of delimiterControls) {
  const spacedOpen = `/${control}*x*/`;
  const spacedClose = `/*x*${control}/`;
  await check(`gedeelde fixture ${JSON.stringify(control)}: canonieke string-regel (stepLexical) staat controle-tekens in beide commentaar-delimiters toe`, () => {
    assert.equal(skipStepComment(spacedOpen, 0), spacedOpen.length);
    assert.equal(skipStepComment(spacedClose, 0), spacedClose.length);
    assert.equal(stripStepComments(`a${spacedOpen}b`), 'ab');
    assert.equal(stripStepComments(`a${spacedClose}b`), 'ab');
    assert.equal(stripStepComments(`a/*x*${control}/y*/b`), 'ay*/b');
    assert.equal(skipStepQuotedOrComment(`a${spacedOpen}b`, 1), 1 + spacedOpen.length);
    assert.equal(skipStepComment('/x', 0), -1);
    assert.equal(skipStepComment(`/${control}x`, 0), -1);
  });
  await check(`gedeelde fixture ${JSON.stringify(control)}: scanner-string-regel (stepScanner.stripComments) vereist direct aangrenzende delimiters`, () => {
    assert.equal(stripScannerComments(`a${spacedOpen}b`), `a${spacedOpen}b`);
    assert.equal(stripScannerComments(`a${spacedClose}b`), 'a');
    assert.equal(stripScannerComments(`a/*x*${control}/y*/b`), 'ab');
  });
  await check(`gedeelde fixture ${JSON.stringify(control)}: aangrenzende delimiters strippen in beide regels gelijk`, () => {
    assert.equal(stripStepComments('a/*x*/b'), 'ab');
    assert.equal(stripScannerComments('a/*x*/b'), 'ab');
    assert.equal(stripStepComments("a'/*x*/'b"), "a'/*x*/'b");
    assert.equal(stripScannerComments("a'/*x*/'b"), "a'/*x*/'b");
  });
}
await check('gedeelde fixture: string- en bytescan gebruiken dezelfde STEP-quotegrenzen', () => {
  const quoted = "'a\\S\\',b'";
  assert.equal(skipStepQuotedOrComment(quoted, 0, false), quoted.length);
  assert.equal(skipStepQuotedOrComment(quoted, 0, true), 6);
  assert.equal(skipBytesQuotedOrComment(enc.encode(quoted), 0, false), quoted.length);
  assert.equal(skipBytesQuotedOrComment(enc.encode(quoted), 0, true), 6);
  assert.equal(stripScannerComments("'a\\S\\',/* tekst */b'/* commentaar */"), "'a\\S\\',/* tekst */b'");
});
console.log(`${checks} controles, ${failures} fouten`);
process.exitCode = failures ? 1 : 0;
checkVoltooid();
