import assert from 'node:assert/strict';
import { closeSync, copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { scanStep, type StepIndex } from '@/services/ifc/foreign/stepScanner';
import { classify } from '@/services/ifc/foreign/classify';
import { validateMergeOutput } from '@/services/ifc/foreign/mergeValidation';
import { MergeNeedsPhase2Error } from '@/services/ifc/foreign/mergeWriter';
import type { WriteIFCInput } from '@/services/ifc/ifcWriter';
import { ifcJson, ifcStr } from '@/services/ifc/ifcPsets';
import { checkVoltooid } from './checkKit';
import { withBonsaiWorkWeek } from './ifcBonsaiPin';
import * as K from '../../scripts/testmachine-804/kern';
import * as A from '../../scripts/testmachine-804/artefacten';
import type { AppState } from '@/state/appStoreFactory';
import type { BronKern, EditSpec, FaalSignature, SpeelFn, CommandResultaat } from '../../scripts/testmachine-804/kern';

interface RekenControleLokaal {
  fase: string;
  ok: boolean;
  code: string | null;
  error: string | null;
  scheduleError: string | null;
}

const callCommand = K.callCommand;
const canonDeel = K.canonDeel;
const failed = K.failed;
const gegenereerdeIfc = K.gegenereerdeIfc;
const isVerwachteBewerkingWeigering = K.isVerwachteBewerkingWeigering;
const isVerwachteExportWeigering = K.isVerwachteExportWeigering;
const isVerwachteOpenWeigering = K.isVerwachteOpenWeigering;
const latin1 = K.latin1;
const latin1Bytes = K.latin1Bytes;
const leegUitkomst = K.leegUitkomst;
const losEditArgs = (K as unknown as Record<string, unknown>).losEditArgs as (edit: EditSpec, st: AppState) => Record<string, unknown>;
const maakHost = K.maakHost;
const mulberry32 = K.mulberry32;
const oraakel1 = K.oraakel1;
const oraakel2 = K.oraakel2;
const regelDiff = K.regelDiff;
const rekenControle = (K as unknown as Record<string, unknown>).rekenControle as (res: CommandResultaat, fase: string) => RekenControleLokaal;
const speelRonde = K.speelRonde;
const signatureVan = K.signatureVan;
const subsetsOpGrootte = K.subsetsOpGrootte;
const shrink = K.shrink;
const throwSignature = (K as unknown as Record<string, unknown>).throwSignature as (fase: string, err: unknown) => FaalSignature;
const zelfdeSignature = K.zelfdeSignature;
const zetBrowserStub = K.zetBrowserStub;

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');

let passed = 0, failedCount = 0;
async function check(name: string, action: () => void | Promise<void>): Promise<void> {
  try {
    await action();
    passed++;
    console.log(`OK ${name}`);
  } catch (error) {
    failedCount++;
    console.error(`XX ${name}: ${String(error).slice(0, 1600)}`);
  }
}

function gegenereerdDomein(): WriteIFCInput {
  return generateBenchmarkProject(8, { seed: 7 }) as unknown as WriteIFCInput;
}

function bronVan(pad: string): BronKern {
  const bytes = new Uint8Array(readFileSync(pad));
  return { bytes, classes: classify(scanStep(bytes)).classes };
}

function vreemdeStukken(b: BronKern): Set<string> {
  const si = scanStep(b.bytes);
  const vreemd = new Set<string>();
  for (let i = 0; i < si.count; i++) if (si.isEntity(i) && b.classes[i] >= 2) vreemd.add(latin1(b.bytes.subarray(si.start(i), si.end(i))).trim());
  return vreemd;
}

function ruilIds(tekst: string, vreemd: ReadonlySet<string>, a: string, c: string, gidA: string, gidC: string): string {
  return tekst.split('\n').map(regel => vreemd.has(regel.trim()) ? regel
    : regel.replace(/#(\d+)(?!\d)/g, (m, n: string) => (n === a ? `#${c}` : n === c ? `#${a}` : m)).split(`'${gidA}'`).join('\u0000').split(`'${gidC}'`).join(`'${gidA}'`).split('\u0000').join(`'${gidC}'`)).join('\n');
}

function vindRelatie(bron: BronKern): { index: StepIndex; i: number; pRef: number } | null {
  const index = scanStep(bron.bytes);
  for (let i = 0; i < index.count; i++) {
    if (!index.isEntity(i) || bron.classes[i] < 2) continue;
    if (!index.type(i).startsWith('IFCREL')) continue;
    for (let k = index.outStart(i); k < index.outEnd(i); k++) {
      const t = index.outTarget(k);
      if (t >= 0 && bron.classes[t] === 1) return { index, i, pRef: t };
    }
  }
  return null;
}

function herbouw(index: StepIndex, bytes: Uint8Array, aanpassingen: Map<number, string>, skip: Set<number>): Uint8Array {
  const delen: string[] = [];
  let at = 0;
  for (let i = 0; i < index.count; i++) {
    delen.push(latin1(bytes.subarray(at, index.start(i))));
    delen.push(skip.has(i) ? '' : (aanpassingen.get(i) ?? latin1(bytes.subarray(index.start(i), index.end(i)))));
    at = index.end(i);
  }
  delen.push(latin1(bytes.subarray(at)));
  return latin1Bytes(delen.join(''));
}

function vervangEens(tekst: string, oud: string, nieuw: string): string {
  assert.equal(tekst.split(oud).length, 2, `precies één keer: ${oud.slice(0, 120)}`);
  return tekst.split(oud).join(nieuw);
}

async function main(werkmap: string): Promise<void> {
  const metWerkweek = (naam: string) => {
    const bron = readFileSync(join(root, 'tests/fixtures/ifc-foreign', naam), 'latin1');
    const pad = join(werkmap, naam);
    writeFileSync(pad, withBonsaiWorkWeek(bron), 'latin1');
    return pad;
  };
  const bonsai = metWerkweek('bonsai-4d.ifc');
  const tweeWerkplannen = metWerkweek('twee-werkplannen.ifc');
  const latin1MetWerkweek = metWerkweek('latin1.ifc');
  await check('oraakel1: identieke invoer geeft geen diff', () => {
    const data = gegenereerdDomein();
    assert.equal(canonDeel(data), canonDeel(structuredClone(data)));
  });

  await check('oraakel1: herbedraden A→B naar A→C met gelijk aantal entiteiten is rood', () => {
    const data = gegenereerdDomein();
    assert.ok(data.sequences.length > 0, 'generator moet relaties maken');
    const a = canonDeel(data);
    const b = structuredClone(data);
    const seq = b.sequences[0];
    const ander = b.tasks.find(t => t.id !== seq.predecessorId && t.id !== seq.successorId);
    assert.ok(ander, 'een derde taak nodig');
    seq.successorId = ander!.id;
    const diff = regelDiff(a, canonDeel(b));
    assert.ok(diff.length > 0, 'herbedraden moet een diff geven');
    assert.ok(diff.some(d => d.includes('IFCRELSEQUENCE')), `diff noemt de relatie: ${diff.join(' | ')}`);
  });

  await check('oraakel1: tekst Inspect #12 → Inspect #34 in aanhalingstekst is rood', () => {
    const a = structuredClone(gegenereerdDomein());
    const b = structuredClone(gegenereerdDomein());
    a.tasks[0].description = 'Inspect #12';
    b.tasks[0].description = 'Inspect #34';
    const diff = regelDiff(canonDeel(a), canonDeel(b));
    assert.ok(diff.length > 0, 'tekstwijziging moet een diff geven');
    assert.ok(diff.some(d => d.includes('#34')), `diff noemt #34: ${diff.join(' | ')}`);
  });

  let bron: BronKern | null = null;
  let relatie: { index: StepIndex; i: number; pRef: number } | null = null;
  for (const naam of ['latin1.ifc', 'bonsai-4d.ifc', 'eigen-plus-model.ifc', 'twee-werkplannen.ifc', 'model-ifc4.ifc']) {
    const pad = join(root, 'tests/fixtures/ifc-foreign', naam);
    const b = bronVan(pad);
    const r = vindRelatie(b);
    if (r && b.classes.some(c => c >= 2)) {
      bron = b;
      relatie = r;
      console.log(`bron voor orakel2: ${naam}`);
      break;
    }
  }
  assert.ok(bron && relatie, 'een fixture met een vreemde relatie en een planning-ref nodig');

  await check('oraakel2: bron als uitvoer is groen', () => {
    const res = oraakel2(bron!, bron!.bytes);
    assert.ok(res.vanToepassing);
    assert.ok(res.ok, `verwacht ok: ${res.voorbeelden.join(' | ')}`);
  });

  await check('oraakel2: vreemde entiteit alleen nog in een STEP-commentaar is rood', () => {
    const index = scanStep(bron!.bytes);
    let doel = -1;
    for (let i = 0; i < index.count; i++) {
      if (index.isEntity(i) && bron!.classes[i] >= 2) { doel = i; break; }
    }
    assert.ok(doel >= 0);
    const chunk = latin1(bron!.bytes.subarray(index.start(doel), index.end(doel)));
    const zonderEntiteit = herbouw(index, bron!.bytes, new Map(), new Set([doel]));
    const uit = new Uint8Array([...zonderEntiteit, ...latin1Bytes(`\n/* ${chunk} */\n`)]);
    const res = oraakel2(bron!, uit);
    assert.ok(res.vanToepassing);
    assert.ok(!res.ok, 'commentaar telt niet als entiteit');
    assert.equal(res.diffKind, 'ontbrekend');
    assert.ok(res.voorbeelden.some(v => v.startsWith(`#${index.id(doel)} `)), `de entiteit staat als ontbrekend: ${res.voorbeelden.join(' | ')}`);
  });

  await check('oraakel2: gewijzigd lid in een vreemde relatie (planning-ref nog aanwezig) is rood', () => {
    const { index, i, pRef } = relatie!;
    const chunk = latin1(bron!.bytes.subarray(index.start(i), index.end(i)));
    const pId = index.id(pRef);
    const gemuteerd = chunk
      .replace(new RegExp(`#${pId}\\s*,\\s*`), '')
      .replace(new RegExp(`\\s*,\\s*#${pId}`), '');
    assert.notEqual(gemuteerd, chunk, 'lid moet echt weg');
    const uit = herbouw(index, bron!.bytes, new Map([[i, gemuteerd]]), new Set());
    const res = oraakel2(bron!, uit);
    assert.ok(!res.ok, 'gewijzigd lid moet rood zijn');
    assert.equal(res.diffKind, 'gewijzigd');
  });

  await check('oraakel2: alleen het vertrokken planning-lid uit één relatie is toegestaan', () => {
    const { index, i, pRef } = relatie!;
    const pId = index.id(pRef);
    const chunk = latin1(bron!.bytes.subarray(index.start(i), index.end(i)));
    const zonderLid = chunk
      .replace(new RegExp(`#${pId}\\s*,\\s*`), '')
      .replace(new RegExp(`\\s*,\\s*#${pId}`), '');
    assert.notEqual(zonderLid, chunk, 'lid moet echt uit de relatie');
    const uit = herbouw(index, bron!.bytes, new Map([[i, zonderLid]]), new Set());
    const res = oraakel2(bron!, uit, new Set(), K.vertrekVast(new Map([[Number(index.id(i)), new Set([Number(pId)])]])));
    assert.ok(res.ok, `verwacht ok: ${res.voorbeelden.join(' | ')}`);
    assert.equal(res.diffKind, '');
    assert.ok(!oraakel2(bron!, uit).ok, 'zonder vertrekrecht is hetzelfde stuk rood');
  });

  await check('oraakel2: een gewiste taak laat volgens §4.7 haar stukken vervallen en haar lijstleden vertrekken (latin1 #104)', () => {
    const b = bronVan(join(root, 'tests/fixtures/ifc-foreign/latin1.ifc'));
    const index = scanStep(b.bytes);
    const stuk = (id: number) => index.chunkOf(String(id));
    const chunk = (id: number) => latin1(b.bytes.subarray(index.start(stuk(id)), index.end(stuk(id))));
    const ingekort = new Map([
      [stuk(114), chunk(114).replace('(#104,#144)', '(#144)')],
      [stuk(122), chunk(122).replace('(#104,#108,#144,#160)', '(#108,#144,#160)')],
      [stuk(106), chunk(106).replace('(#104,#108)', '(#108)')],
    ]);
    const vervallen = [120, 126, 176].map(stuk);
    const planning = [104, 109, 112].map(stuk);
    const uit = herbouw(index, b.bytes, ingekort, new Set([...planning, ...vervallen]));
    const res = oraakel2(b, uit, new Set([104]));
    assert.ok(res.ok, `verwacht ok: ${res.voorbeelden.join(' | ')}`);
    assert.equal(res.verklaard.length, 5, res.verklaard.join(' | '));
    assert.ok(!oraakel2(b, herbouw(index, b.bytes, ingekort, new Set([...planning, stuk(120), stuk(176)])), new Set([104])).ok, '#126 verwijst alleen naar #104 en moet vervallen');
    assert.ok(!oraakel2(b, uit, new Set()).ok, 'zonder gewiste taak mag niets vervallen');
    assert.ok(!oraakel2(b, herbouw(index, b.bytes, ingekort, new Set([...planning, ...vervallen, stuk(121)])), new Set([104])).ok, 'QuantityInProcess #121 blijft staan (regel 4)');
    const blijft = oraakel2(b, herbouw(index, b.bytes, ingekort, new Set([stuk(104), ...vervallen])), new Set([104]));
    assert.ok(!blijft.ok && blijft.diffKind === 'nieuw' && blijft.voorbeelden.some(v => v.startsWith('#112 (IFCRELSEQUENCE')), `een planningstuk van de bron dat als vreemd stuk in de uitvoer staat, is nieuw: ${blijft.voorbeelden.join(' | ')}`);
  });

  await check('oraakel2: §4.7 werkt door op stukken die naar een vervallen stuk verwijzen, en een lijst die leeg raakt laat het stuk vervallen', () => {
    const tekst = [
      "ISO-10303-21;", "HEADER;", "FILE_DESCRIPTION((''),'2;1');", "FILE_NAME('','',(''),(''),'','','');", "FILE_SCHEMA(('IFC4'));", "ENDSEC;", "DATA;",
      "#1=IFCTASK('0000000000000000000001',$,'T',$,$,$,$,$,$,.F.,$,$,$);",
      "#2=IFCRELDEFINESBYOBJECT('0000000000000000000002',$,$,$,(#3),#1);",
      "#3=IFCWALL('0000000000000000000003',$,'W',$,$,$,$,$,$);",
      "#4=IFCRELASSOCIATESDOCUMENT('0000000000000000000004',$,$,$,( #2 , #3 ),#5);",
      "#5=IFCDOCUMENTREFERENCE($,$,$,$,$);",
      "#6=IFCRELASSIGNSTOGROUP('0000000000000000000006',$,$,$,(#2),$,#7);",
      "#7=IFCGROUP('0000000000000000000007',$,'G',$,$);",
      "#8=IFCPROPERTYSINGLEVALUE('Lijst (#2)',$,IFCLABEL('#2'),$);",
      "ENDSEC;", "END-ISO-10303-21;", "",
    ].join('\n');
    const bytes = latin1Bytes(tekst);
    const index = scanStep(bytes);
    const classes = new Uint8Array(index.count);
    for (let i = 0; i < index.count; i++) if (index.isEntity(i)) classes[i] = index.id(i) === '1' ? 1 : 3;
    const regel = K.vreemdeRegel(bytes, index, classes, new Set([1]), K.GEEN_VERTREK);
    assert.deepEqual([...regel.vervallen].sort(), [2, 6]);
    const b: BronKern = { bytes, classes };
    const stuk = (id: string) => index.chunkOf(id);
    const tekstVan = (id: string) => latin1(bytes.subarray(index.start(stuk(id)), index.end(stuk(id))));
    const uit = (aanpassingen: [string, string][], weg: string[]) =>
      herbouw(index, bytes, new Map(aanpassingen.map(([id, t]) => [stuk(id), t])), new Set(weg.map(stuk)));
    const ingekort: [string, string] = ['4', "\n#4=IFCRELASSOCIATESDOCUMENT('0000000000000000000004',$,$,$,( #3 ),#5);"];
    const goed = oraakel2(b, uit([ingekort], ['1', '2', '6']), new Set([1]));
    assert.ok(goed.ok, `de verwachte uitvoer: ${goed.voorbeelden.join(' | ')}`);
    assert.ok(goed.verklaard.some(v => v.startsWith('#4 ') && v.endsWith('(#2)')), goed.verklaard.join(' | '));
    assert.deepEqual(goed.verklaard.filter(v => v.includes('vervalt')).map(v => v.split(' ')[0]), ['#2', '#6']);
    const houdt = oraakel2(b, uit([], ['1', '2', '6']), new Set([1]));
    assert.ok(!houdt.ok && houdt.voorbeelden.some(v => v.startsWith('#4 ') && v.includes('houdt #2')), houdt.voorbeelden.join(' | '));
    const tekstGeknipt = oraakel2(b, uit([ingekort, ['8', tekstVan('8').replace("IFCLABEL('#2')", "IFCLABEL('')")]], ['1', '2', '6']), new Set([1]));
    assert.ok(!tekstGeknipt.ok && tekstGeknipt.voorbeelden.some(v => v.startsWith('#8 ')), 'een #2 in tekst is geen verwijzing en blijft staan');
    const zonderMuur = oraakel2(b, uit([ingekort], ['1', '2', '3', '6']), new Set([1]));
    assert.ok(!zonderMuur.ok && zonderMuur.diffKind === 'ontbrekend', '#3 verliest geen verwijzing en blijft staan');
    const zesBlijft = oraakel2(b, uit([ingekort], ['1', '2']), new Set([1]));
    assert.ok(!zesBlijft.ok && zesBlijft.voorbeelden.some(v => v.startsWith('#6 ') && v.includes('vervalt')), zesBlijft.voorbeelden.join(' | '));
  });

  await check('ifcx-schrijffout is een failure, ook als de IFC-merge een verwachte weigering gaf', () => {
    const u = leegUitkomst();
    u.openOk = true;
    u.exportOk = false;
    u.exportStatus = 'geweigerd-bescherming';
    u.exportCode = 'VALIDATION';
    u.exportError = 'IFC export refused (merge-needs-phase2: niet-gedragen (1)): the building model or data from other programs would not be fully preserved. Undo the last change or export the schedule to another format.';
    u.ifcxAangevraagd = true;
    u.ifcxOk = false;
    u.ifcxError = 'Error: boom';
    u.signature = signatureVan(u);
    assert.ok(u.signature, 'moet een signature geven');
    assert.equal(u.signature!.stage, 'ifcx-schrijven');
    assert.ok(failed(u));
  });

  await check('verwachte IFC-mergeweigering met geslaagde IFCX-check is ok', () => {
    const u = leegUitkomst();
    u.openOk = true;
    u.exportOk = false;
    u.exportStatus = 'geweigerd-bescherming';
    u.exportCode = 'VALIDATION';
    u.exportError = 'IFC export refused (merge-needs-phase2: vreemde-herkomst (2), niet-gedragen (1)): the building model or data from other programs would not be fully preserved. Undo the last change or export the schedule to another format.';
    u.ifcxAangevraagd = true;
    u.ifcxOk = true;
    u.heropenIfcxOk = true;
    u.oraakel1Ifcx = { ok: true, diffs: [], ontwerp: [] };
    assert.equal(signatureVan(u), null);
    assert.ok(!failed(u));
  });

  await check('INTERNAL bij de IFC-export is een failure met stage en code', () => {
    const u = leegUitkomst();
    u.openOk = true;
    u.exportOk = false;
    u.exportStatus = 'fout';
    u.exportCode = 'INTERNAL';
    u.exportError = 'Writing to ... failed: disk vol';
    u.ifcxAangevraagd = true;
    u.ifcxOk = true;
    u.heropenIfcxOk = true;
    u.oraakel1Ifcx = { ok: true, diffs: [], ontwerp: [] };
    u.signature = signatureVan(u);
    assert.ok(u.signature);
    assert.equal(u.signature!.stage, 'export-ifc');
    assert.equal(u.signature!.code, 'INTERNAL');
    assert.ok(failed(u));
  });

  await check('bewakingherkenning: fase2-guard en vreemd-deel-guard ja, INTERNAL en overige nee', () => {
    assert.ok(isVerwachteExportWeigering('VALIDATION', 'IFC export refused (merge-needs-phase2: niet-gedragen (1)): the building model or data from other programs would not be fully preserved. Undo.'));
    assert.ok(!isVerwachteExportWeigering('VALIDATION', 'IFC export refused (merge-needs-phase2: uitvoer-controle (1)): the building model or data from other programs would not be fully preserved. Undo.'));
    assert.ok(isVerwachteExportWeigering('VALIDATION', 'The active document contains a building model or data from other programs. The app cannot save or export it as IFC yet, because the IFC would lose that content.'));
    assert.ok(!isVerwachteExportWeigering('INTERNAL', 'would not be fully preserved'));
    assert.ok(!isVerwachteExportWeigering('VALIDATION', 'A file already exists at ...'));
    assert.ok(isVerwachteBewerkingWeigering('dependency.add', 'CYCLE', 'circular dependency detected: a → b → a'));
    assert.ok(isVerwachteBewerkingWeigering('task.move', 'VALIDATION', 'cannot place a task under itself or one of its own descendants'));
    assert.ok(!isVerwachteBewerkingWeigering('task.move', 'NOT_FOUND', "task 'x' does not exist"), 'de generator raakt nooit iets dat weg is');
    assert.ok(!isVerwachteBewerkingWeigering('task.move', 'INTERNAL', 'circular dependency detected: a → b'));
    assert.ok(!isVerwachteBewerkingWeigering('task.move', 'SCOPE', 'cannot place a task under itself or one of its own descendants'));
  });

  await check('zelfafhankelijkheid: verwachte weigering, geen toegepast, onbewerkte roundtrip', async () => {
    zetBrowserStub();
    const map = mkdtempSync(join(tmpdir(), 'ops-tm804-zelf-'));
    try {
      const startPad = join(map, 'start.ifc');
      writeFileSync(startPad, gegenereerdeIfc(42, 8));
      const host = await maakHost(map);
      const open = await callCommand(host, 'file.open', { path: startPad });
      assert.ok(open.ok, `openen moet lukken: ${open.error}`);
      const taakId = host.app.store.getState().tasks[0].id;
      const edits: EditSpec[] = [{
        command: 'dependency.add',
        params: { dependencies: [{ predecessorId: taakId, successorId: taakId, type: 'FINISH_START' }] },
      }];
      const u = await speelRonde({
        round: 0, rng: mulberry32(1),
        start: { soort: 'vreemd', bestand: startPad, label: 'zelftest', genSeed: 0, grootte: 0 },
        edits, werkRoot: map, vlaggen: true, pogingsLabel: 'zelftest',
      });
      assert.equal(u.editResultaten.length, 1);
      const e = u.editResultaten[0];
      assert.ok(!e.ok && e.code === 'VALIDATION' && e.error?.includes(taakId), `de tool weigert de zelfafhankelijkheid: ${e.error}`);
      assert.equal(K.onverwachteWeigering(e), null, 'de weigering is verwacht');
      assert.ok(!u.editResultaten[0].toegepast, 'geen toegepaste wijziging');
      assert.equal(u.bewerkt, false, 'ronde telt als onbewerkte roundtrip');
      assert.equal(u.status, 'ok', `ronde moet ok zijn: ${JSON.stringify(u.signature)}`);
    } finally {
      rmSync(map, { recursive: true, force: true });
    }
  });

  await check('subsets: lege lijst eerst, dan oplopend in grootte', () => {
    const subs = subsetsOpGrootte(['a', 'b', 'c']);
    assert.deepEqual(subs[0], []);
    assert.equal(subs.length, 8);
    for (let i = 1; i < subs.length; i++) assert.ok(subs[i].length >= subs[i - 1].length, 'gesorteerd op grootte');
  });

  await check('signature: zelfde stage/orakel/diffKind matcht, kruis IFC↔IFCX matcht niet', () => {
    const a: FaalSignature = { stage: 'ifc', orakel: 'oraakel2', diffKind: 'gewijzigd', code: null, message: null };
    const b: FaalSignature = { stage: 'ifc', orakel: 'oraakel2', diffKind: 'gewijzigd', code: null, message: null };
    const c: FaalSignature = { stage: 'ifcx', orakel: 'oraakel1', diffKind: 'regels-afwijken', code: null, message: null };
    assert.ok(zelfdeSignature(a, b));
    assert.ok(!zelfdeSignature(a, c));
    assert.ok(!zelfdeSignature(a, null));
  });

  await check('signature: oraakel1-diffKind bevat een digest van de diffregels', () => {
    const mk = (diffs: string[]): FaalSignature => {
      const u = leegUitkomst();
      u.openOk = true;
      u.heropenIfcOk = true;
      u.oraakel1Ifc = { ok: false, diffs, ontwerp: [] };
      return signatureVan(u)!;
    };
    const a = mk(['regel A']);
    const b = mk(['regel A']);
    const c = mk(['regel B']);
    assert.ok(zelfdeSignature(a, b));
    assert.ok(!zelfdeSignature(a, c), 'andere diffregels geven een andere diffKind');
  });

  await check('shrink: kleinste subset met dezelfde signature wint, map uit die replay', async () => {
    const edits: EditSpec[] = [{ command: 't', params: { i: 0 } }, { command: 't', params: { i: 1 } }, { command: 't', params: { i: 2 } }];
    const sig: FaalSignature = { stage: 'ifc', orakel: 'oraakel2', diffKind: 'gewijzigd', code: null, message: null };
    const speel: SpeelFn = async (lst, label) => {
      const u = leegUitkomst();
      u.rondeMap = `map-${label}`;
      const match = lst.length === 3 || (lst.length === 1 && (lst[0].params.i as number) === 1);
      u.signature = match ? sig : null;
      u.status = match ? 'FAIL' : 'ok';
      return u;
    };
    const r = await shrink({ round: 0, start: leegUitkomst().start, edits, werkRoot: '', vlaggen: true, signature: sig }, speel, { teller: 0 });
    assert.equal(r.edits.length, 1, 'eén edit is genoeg');
    assert.equal(r.edits[0].params.i, 1);
    assert.ok(r.map.startsWith('map-k'), 'de map is die van de winnende replay');
    assert.ok(r.reproductie);
  });

  await check('shrink: de lege lijst wordt als eerste prooi geprobeerd en kan winnen', async () => {
    const edits: EditSpec[] = [{ command: 't', params: { i: 0 } }, { command: 't', params: { i: 1 } }];
    const sig: FaalSignature = { stage: 'ifc', orakel: 'oraakel1', diffKind: 'regels-afwijken', code: null, message: null };
    const speel: SpeelFn = async (lst, label) => {
      const u = leegUitkomst();
      u.rondeMap = `map-${label}`;
      const match = lst.length === 2 || lst.length === 0;
      u.signature = match ? sig : null;
      u.status = match ? 'FAIL' : 'ok';
      return u;
    };
    const r = await shrink({ round: 0, start: leegUitkomst().start, edits, werkRoot: '', vlaggen: true, signature: sig }, speel, { teller: 0 });
    assert.equal(r.edits.length, 0, 'lege lijst reproduceret dezelfde signature');
    assert.equal(r.map, 'map-k1', 'de lege lijst is de tweede replay (k0 is de volle lijst)');
  });

  await check('shrink: een subset met een andere signature telt niet mee', async () => {
    const edits: EditSpec[] = [{ command: 't', params: { i: 0 } }, { command: 't', params: { i: 1 } }, { command: 't', params: { i: 2 } }];
    const sigA: FaalSignature = { stage: 'ifc', orakel: 'oraakel2', diffKind: 'gewijzigd', code: null, message: null };
    const sigB: FaalSignature = { stage: 'ifcx', orakel: 'oraakel1', diffKind: 'regels-afwijken', code: null, message: null };
    const speel: SpeelFn = async (lst) => {
      const u = leegUitkomst();
      u.rondeMap = 'map';
      if (lst.length === 3) { u.signature = sigA; u.status = 'FAIL'; }
      else if (lst.length === 1) { u.signature = sigB; u.status = 'FAIL'; }
      else { u.signature = null; u.status = 'ok'; }
      return u;
    };
    const r = await shrink({ round: 0, start: leegUitkomst().start, edits, werkRoot: '', vlaggen: true, signature: sigA }, speel, { teller: 0 });
    assert.equal(r.edits.length, 3, 'geen subset met dezelfde signature, dus de volle lijst blijft');
    assert.ok(r.reproductie);
  });

  await check('oraakel1: deadline tussen twee taken gewisseld is rood', () => {
    const a = structuredClone(gegenereerdDomein());
    const b = structuredClone(gegenereerdDomein());
    a.tasks[0].deadline = '2026-05-01T08:00:00';
    a.tasks[1].deadline = '2026-06-01T08:00:00';
    b.tasks[0].deadline = '2026-06-01T08:00:00';
    b.tasks[1].deadline = '2026-05-01T08:00:00';
    const diff = regelDiff(canonDeel(a), canonDeel(b));
    assert.ok(diff.length > 0, `deadline-wissel tussen twee taken moet een diff geven: ${diff.join(' | ')}`);
  });

  await check('oraakel1: een lag-rij krijgt de eigenaar (sequentie-guid) als identiteit, niet het vluchtige seq-id', () => {
    const d = structuredClone(gegenereerdDomein());
    assert.ok(d.sequences.length > 0, 'generator moet relaties maken');
    d.sequences[0].lagDays = 2;
    const canon = canonDeel(d);
    assert.ok(!canon.includes(`lag_${d.sequences[0].id}`), `de canon mag niet het vluchtige seq-id bevatten: ${canon.split('\n').filter(l => l.includes('IFCLAGTIME')).join(' | ')}`);
    assert.ok(/#IFCLAGTIME:lag_[0-9A-Za-z_$]{22}/.test(canon), `de lag-rij is op de sequentie-guid geankerd: ${canon.split('\n').filter(l => l.includes('IFCLAGTIME')).join(' | ')}`);
  });

  await check('oraakel1: schema-uitzondering alleen in ifcx-modus en alleen voor de exacte property en haar referentie', () => {
    const metTekst = structuredClone(gegenereerdDomein());
    metTekst.tasks[0].description = 'IfcSchemaConfirmed was recorded';
    const overschreven = structuredClone(metTekst);
    overschreven.tasks[0].description = 'IfcSchemaConfirmed was overwritten';
    assert.ok(!oraakel1(canonDeel(metTekst), canonDeel(overschreven), 'ifc').ok, 'tekstwijziging in ifc-modus moet rood zijn');
    assert.ok(!oraakel1(canonDeel(metTekst), canonDeel(overschreven), 'ifcx').ok, 'tekstwijziging in ifcx-modus moet rood zijn');
    const schemaVoor = structuredClone(metTekst);
    schemaVoor.project.ifcSchemaUnconfirmed = 'IFC4X3_ADD1';
    assert.ok(oraakel1(canonDeel(schemaVoor), canonDeel(metTekst), 'ifcx').ok, 'de exacte schema-property is in ifcx-modus uitgezonderd');
    assert.ok(!oraakel1(canonDeel(schemaVoor), canonDeel(metTekst), 'ifc').ok, 'in ifc-modus is er geen uitzondering');
  });

  await check('oraakel2: relatie met overlevend vreemd lid mag niet verdwijnen (latin1 #104/#114)', () => {
    const b = bronVan(join(root, 'tests/fixtures/ifc-foreign/latin1.ifc'));
    const index = scanStep(b.bytes);
    const i104 = index.chunkOf('104');
    const i114 = index.chunkOf('114');
    assert.ok(i104 >= 0 && i114 >= 0, 'beide entiteiten moeten in de bron staan');
    const uit = herbouw(index, b.bytes, new Map(), new Set([i104, i114]));
    const res = oraakel2(b, uit, new Set([104]));
    assert.ok(res.vanToepassing);
    assert.ok(!res.ok, 'moet rood zijn: #114 staat via #144 en #30 nog in het bestand');
    assert.ok(res.voorbeelden.some(v => v.startsWith('#114 ')), `voorbeeld noemt #114: ${res.voorbeelden.join(' | ')}`);
  });

  await check('oraakel2: bij toewijzing-verwijdering mag alleen het resource-lid uit de gemengde relatie weg (bonsai #120)', () => {
    const b = bronVan(join(root, 'tests/fixtures/ifc-foreign/bonsai-4d.ifc'));
    const index = scanStep(b.bytes);
    const i120 = index.chunkOf('120');
    assert.ok(i120 >= 0);
    const chunk = latin1(b.bytes.subarray(index.start(i120), index.end(i120)));
    const zonderCrew = chunk.replace('(#118,#30)', '(#30)');
    assert.notEqual(zonderCrew, chunk, 'het crew-lid moet echt uit de ledenlijst');
    const recht = K.vertrekVast(new Map([[120, new Set([118])]]));
    const res = oraakel2(b, herbouw(index, b.bytes, new Map([[i120, zonderCrew]]), new Set()), new Set(), recht);
    assert.ok(res.ok, `toegestane lid-verwijdering moet groen zijn: ${res.voorbeelden.join(' | ')}`);
    const zonderMuur = chunk.replace('(#118,#30)', '(#118)');
    const res2 = oraakel2(b, herbouw(index, b.bytes, new Map([[i120, zonderMuur]]), new Set()), new Set(), recht);
    assert.ok(!res2.ok, 'het overlevende lid #30 en de overige argumenten moeten intact blijven');
  });

  await check('oraakel2: dubbele spatie in een geciteerde vreemde property is rood (geen whitespace-normalisatie)', () => {
    const b = bronVan(join(root, 'tests/fixtures/ifc-foreign/latin1.ifc'));
    const tekst = latin1(b.bytes);
    assert.ok(tekst.includes('Steiger eerst'), 'fixture bevat de geciteerde tekst');
    const res = oraakel2(b, latin1Bytes(tekst.replace('Steiger eerst', 'Steiger  eerst')), new Set());
    assert.ok(!res.ok, 'een whitespace-wijziging in beschermde bytes moet rood zijn');
    assert.equal(res.diffKind, 'gewijzigd');
  });

  await check('oraakel2: FILE_DESCRIPTION-wijziging in de kop is rood (niet-entiteit-stukken worden byte-verglichen)', () => {
    const b = bronVan(join(root, 'tests/fixtures/ifc-foreign/latin1.ifc'));
    const tekst = latin1(b.bytes);
    const m = /FILE_DESCRIPTION\(\('([^']*)'\),/.exec(tekst);
    assert.ok(m, 'fixture heeft een FILE_DESCRIPTION');
    const uit = latin1Bytes(tekst.replace(m[0], `FILE_DESCRIPTION(('${m[1]} extra')` + ','));
    const res = oraakel2(b, uit, new Set());
    assert.ok(!res.ok, 'een wijziging in de kop moet rood zijn');
    assert.equal(res.diffKind, 'niet-entiteit');
  });

  await check('toewijzing-verwijdering: stabiele taskId/resourceId lost na elke import opnieuw op en replayt in twee verse hosts', async () => {
    zetBrowserStub();
    const map = mkdtempSync(join(tmpdir(), 'ops-tm804-assign-'));
    try {
      const startPad = join(map, 'start.ifc');
      copyFileSync(bonsai, startPad);
      for (let hostNr = 0; hostNr < 2; hostNr++) {
        const host = await maakHost(map);
        const open = await callCommand(host, 'file.open', { path: startPad });
        assert.ok(open.ok, `openen moet lukken (host ${hostNr}): ${open.error}`);
        const st = host.app.store.getState();
        const res = st.resources.find(r => r.name === 'Metselploeg');
        const tw = st.assignments.find(a => a.resourceId === res?.id);
        assert.ok(res && tw, 'de Metselploeg-toewijzing moet bestaan');
        const edit: EditSpec = { command: 'assignment.edit', params: { actions: [{ action: 'remove', taskId: tw.taskId, resourceId: tw.resourceId }] } };
        const args = losEditArgs(edit, st);
        assert.ok(JSON.stringify(args).includes(`"${tw.id}"`), `losEditArgs moet de huidige assignmentId oplossen: ${JSON.stringify(args)}`);
        const r = await callCommand(host, edit.command, args);
        assert.ok(r.ok, `verwijderen moet lukken in verse host ${hostNr}: ${r.code} ${r.error}`);
        assert.ok(!host.app.store.getState().assignments.some(a => a.id === tw.id), 'de toewijzing is weg na de verwijdering');
      }
    } finally {
      rmSync(map, { recursive: true, force: true });
    }
  });

  await check('signature: INTERNAL en SCOPE zijn niet dezelfde failure', () => {
    const a: FaalSignature = { stage: 'export-ifc', orakel: null, diffKind: 'toolfout', code: 'INTERNAL', message: null };
    const b: FaalSignature = { stage: 'export-ifc', orakel: null, diffKind: 'toolfout', code: 'SCOPE', message: null };
    assert.ok(!zelfdeSignature(a, b), 'de errorcode moet meedoen in de signature-vergelijking');
  });

  await check('signature: oraakel2-fingerprint beschrijft beide kanten van een bytewijziging vóór het afkappen', () => {
    const b = bronVan(join(root, 'tests/fixtures/ifc-foreign/latin1.ifc'));
    const tekst = latin1(b.bytes);
    const mk = (vervanging: string): FaalSignature => {
      const u = leegUitkomst();
      u.openOk = true;
      u.exportOk = true;
      u.exportStatus = 'geschreven';
      u.oraakel2 = oraakel2(b, latin1Bytes(tekst.replace('Steiger eerst', vervanging)), new Set());
      assert.ok(!u.oraakel2.ok, 'beide varianten moeten rood zijn');
      u.signature = signatureVan(u);
      assert.ok(u.signature, 'moet een signature geven');
      return u.signature!;
    };
    const s1 = mk('Steiger  eerst');
    const s2 = mk('Steiger eerstt');
    assert.notEqual(s1.diffKind, s2.diffKind, 'twee verschillende herschrijvingen van dezelfde property moeten een andere fingerprint geven');
  });

  await check('shrink: budget telt per failure — na 60 eerdere pogingen wordt de lege lijst nog beproefd', async () => {
    const edits: EditSpec[] = [{ command: 't', params: { i: 0 } }, { command: 't', params: { i: 1 } }];
    const sig: FaalSignature = { stage: 'ifc', orakel: 'oraakel1', diffKind: 'regels-afwijken#abc', code: null, message: null };
    const speel: SpeelFn = async (lst, label) => {
      const u = leegUitkomst();
      u.rondeMap = `map-${label}`;
      const match = lst.length === 2 || lst.length === 0;
      u.signature = match ? sig : null;
      u.status = match ? 'FAIL' : 'ok';
      return u;
    };
    const r = await shrink({ round: 0, start: leegUitkomst().start, edits, werkRoot: '', vlaggen: true, signature: sig }, speel, { teller: 60 });
    assert.equal(r.edits.length, 0, 'de lege lijst moet na 60 eerdere pogingen elders nog steeds beproefd en gewonnen worden');
  });

  await check('open-weigering: alleen de expliciete open-guards zijn een verwachte weigering', () => {
    assert.ok(isVerwachteOpenWeigering('VALIDATION', "'x.ifc' could not be read as a schedule: IFC open refused: unsafe schema fallback"));
    assert.ok(isVerwachteOpenWeigering('VALIDATION', "'x.ifc' could not be read as a schedule: This IFC file contains building model objects. Opening is blocked because saving would discard them. Edit the separate planning file and merge it with the building model afterwards."));
    assert.ok(!isVerwachteOpenWeigering('VALIDATION', "'x.ifc' could not be read as a schedule: parser stukgelezen bestand"), 'een parser-fout is geen verwachte weigering');
    assert.ok(!isVerwachteOpenWeigering('INTERNAL', 'IFC open refused: unsafe schema fallback'));
    assert.ok(!isVerwachteOpenWeigering('VALIDATION', null));
  });

  await check('reken-controle: toolfout en scheduleError in de envelope zijn failures met stage, code en message', () => {
    const intern: CommandResultaat = { ok: false, data: null, error: 'herberekening gooide', code: 'INTERNAL' };
    const c1 = rekenControle(intern, 'voor-export');
    assert.ok(!c1.ok && c1.code === 'INTERNAL' && c1.error === 'herberekening gooide');
    const metSchedule: CommandResultaat = {
      ok: true, error: null, code: null,
      data: { envelope: { scheduleError: 'cyclus in relaties' }, data: { schedule: { error: 'cyclus in relaties' } } },
    };
    const c2 = rekenControle(metSchedule, 'heropen-ifc');
    assert.ok(!c2.ok && c2.scheduleError === 'cyclus in relaties', 'scheduleError in de envelope is een failure');
    const schoon: CommandResultaat = { ok: true, data: { envelope: {}, data: { schedule: {} } }, error: null, code: null };
    assert.ok(rekenControle(schoon, 'voor-export').ok, 'schone herberekening is ok');
    const u = leegUitkomst();
    u.openOk = true;
    u.exportOk = true;
    u.exportStatus = 'geschreven';
    u.heropenIfcOk = true;
    u.oraakel1Ifc = { ok: true, diffs: [], ontwerp: [] };
    u.rekenControles = [c2];
    u.signature = signatureVan(u);
    assert.ok(u.signature !== null && u.signature.stage === 'reken-heropen-ifc' && u.signature.diffKind === 'scheduleError'
      && u.signature.message === 'cyclus in relaties', `signature moet stage/code/message dragen: ${JSON.stringify(u.signature)}`);
  });

  await check('throw: stage, operatie en originele message blijven bewaard', async () => {
    const sig = throwSignature('ifc-lezen', new Error('ENOENT: geen bestand'));
    assert.equal(sig.stage, 'ifc-lezen');
    assert.equal(sig.diffKind, 'throw');
    assert.ok(!!sig.message && sig.message.includes('ENOENT'), `message moet het originele errorbericht bevatten: ${JSON.stringify(sig)}`);
    zetBrowserStub();
    const map = mkdtempSync(join(tmpdir(), 'ops-tm804-throw-'));
    try {
      const u = await speelRonde({
        round: 0, rng: mulberry32(1),
        start: { soort: 'vreemd', bestand: join(map, 'bestaat-niet.ifc'), label: 'weg', genSeed: 0, grootte: 0 },
        werkRoot: map, vlaggen: false, pogingsLabel: 'throw',
      });
      assert.ok(u.signature !== null && u.signature.stage === 'start-bestand' && !!u.signature.message && u.signature.message.includes('ENOENT'),
        `een throw in de ronde moet fase en message bewaren: ${JSON.stringify(u.signature)}`);
    } finally {
      rmSync(map, { recursive: true, force: true });
    }
  });

  await check('ifc en ifcx worden onafhankelijk bewaakt: een throw in de ifc-tak slaat niet door naar de ifcx-controle', async () => {
    zetBrowserStub();
    const map = mkdtempSync(join(tmpdir(), 'ops-tm804-ifcx-'));
    try {
      const startPad = join(map, 'start.ifc');
      writeFileSync(startPad, gegenereerdeIfc(9, 8));
      const u = await speelRonde({
        round: 0, rng: mulberry32(1),
        start: { soort: 'vreemd', bestand: startPad, label: 'injectie', genSeed: 0, grootte: 0 },
        werkRoot: map, vlaggen: true, pogingsLabel: 'injectie',
        foutInjectie: (fase) => (fase === 'ifc-export' ? new Error('geïnjecteerde ifc-throw') : null),
      });
      assert.ok(u.signature !== null && u.signature.stage === 'ifc-export' && !!u.signature.message && u.signature.message.includes('geïnjecteerde'),
        `de ifc-throw moet met stage en message captured worden: ${JSON.stringify(u.signature)}`);
      assert.ok(u.ifcxAangevraagd && u.ifcxOk, 'de ifcx-controle moet los van de ifc-throw alsnog draaien en slagen');
    } finally {
      rmSync(map, { recursive: true, force: true });
    }
  });

  await check('R3.1 twee taken met dezelfde ploeg houden elk hun eigen inzet', () => {
    const voor = gegenereerdDomein();
    const resourceId = voor.resources[0].id;
    voor.assignments = voor.tasks.slice(0, 2).map((task, i) => ({
      taskId: task.id, resourceId, id: `inzet-${i}`, unitsPerDay: i === 0 ? 0.5 : 1,
    }));
    const na = structuredClone(voor);
    na.assignments.reverse().forEach((a, i) => { a.unitsPerDay = i === 0 ? 0.5 : 1; });
    assert.ok(!oraakel1(canonDeel(voor), canonDeel(na)).ok);
    na.assignments.forEach(a => { a.unitsPerDay = voor.assignments.find(b => b.taskId === a.taskId)!.unitsPerDay; });
    assert.ok(oraakel1(canonDeel(voor), canonDeel(na)).ok);
    const ids = new Map([['task-1', 'G1'], ['task-12', 'G12'], ['asgn-7', 'inzet:R#0']]);
    assert.equal(K.vervangIds('_asgn_task-1_asgn-7', ids), '_asgn_G1_inzet:R#0');
    assert.equal(K.vervangIds('_asgn_task-12_asgn-70', ids), '_asgn_G12_asgn-70');
    assert.equal(K.vervangIds('_pset_task-1x', ids), '_pset_task-1x');
  });

  await check('R3.2 schemabevestiging in IFCX laat taaktekst en overige projectinstellingen meetellen', () => {
    const voor = gegenereerdDomein();
    voor.tasks[0].description = 'Before _ps_ifcschemaconfirmed';
    const na = structuredClone(voor);
    na.tasks[0].description = 'After _ps_ifcschemaconfirmed';
    assert.ok(!oraakel1(canonDeel(voor), canonDeel(na), 'ifcx').ok, 'taaktekst');
    const canon = canonDeel(voor);
    const pset = canon.split('\n').find(l => l.includes("'OPS_ProjectSettings'"))!;
    assert.ok(pset.endsWith('));'));
    assert.ok(!oraakel1(canon, canon.replace(pset, pset.replace('));', ',#999));')), 'ifcx').ok, 'extra lid in dezelfde set');
    const onbevestigd = gegenereerdDomein();
    onbevestigd.project.ifcSchemaUnconfirmed = 'IFC4X3_ADD1';
    const bevestigd = structuredClone(onbevestigd);
    delete bevestigd.project.ifcSchemaUnconfirmed;
    assert.ok(canonDeel(onbevestigd).includes("IFCPROPERTYSINGLEVALUE('IfcSchemaUnconfirmed'"));
    assert.ok(oraakel1(canonDeel(onbevestigd), canonDeel(bevestigd), 'ifcx').ok, 'IFCX bevestigt het schema bij heropenen');
    assert.ok(!oraakel1(canonDeel(onbevestigd), canonDeel(bevestigd), 'ifc').ok, 'in IFC geen uitzondering');
    assert.ok(!oraakel1(canonDeel(bevestigd), canonDeel(onbevestigd), 'ifcx').ok, 'de uitzondering werkt maar één kant op');
    const naCanon = canonDeel(bevestigd);
    const psetNa = naCanon.split('\n').find(l => l.includes("'OPS_ProjectSettings'"))!;
    assert.ok(!oraakel1(canonDeel(onbevestigd), naCanon.replace(psetNa, psetNa.replace('));', ',#999));')), 'ifcx').ok,
      'een ander lid van OPS_ProjectSettings telt mee naast de schemamarkering');
  });

  await check('R3.3 het effectieve bestandsschema telt in IFC en IFCX mee', () => {
    const a = gegenereerdDomein();
    a.project.ifcSchema = 'IFC4';
    const b = structuredClone(a);
    b.project.ifcSchema = 'IFC4X3_ADD2';
    for (const mode of ['ifc', 'ifcx'] as const) assert.ok(!oraakel1(canonDeel(a), canonDeel(b), mode).ok, mode);
  });

  const metMap = async (actie: (map: string) => Promise<void>) => {
    zetBrowserStub();
    const map = mkdtempSync(join(tmpdir(), 'ops-804-r3-'));
    try { await actie(map); } finally { rmSync(map, { recursive: true, force: true }); }
  };
  const metWand = (pad: string, doel: string) => {
    const bron = latin1(readFileSync(pad));
    const einde = bron.lastIndexOf('ENDSEC;');
    assert.ok(einde > 0);
    writeFileSync(doel, latin1Bytes(bron.slice(0, einde) + "#90006=IFCWALL('2O2Fr$t4X7Zf8NOew3FLOX',$,'Wand',$,$,$,$,$,$);\n" + bron.slice(einde)));
  };
  await check('R3.4 verwijderen bij #104 geeft geen recht op #151 en opnieuw toewijzen trekt de vrijstelling in', () => metMap(async map => {
    const pad = join(map, 'start.ifc');
    copyFileSync(bonsai, pad);
    const host = await maakHost(map);
    assert.ok((await callCommand(host, 'file.open', { path: pad })).ok);
    const st = host.app.store.getState;
    const bron = st().ifcSource!;
    const taak = st().tasks.find(t => bron.stepIds[`task:${t.id}`] === 104)!;
    const ploeg = st().resources.find(r => r.name === 'Metselploeg')!;
    assert.ok(taak && ploeg && st().assignments.some(a => a.taskId === taak.id && a.resourceId === ploeg.id));
    const weg: EditSpec = { command: 'assignment.edit', params: { actions: [{ action: 'remove', taskId: taak.id, resourceId: ploeg.id }] } };
    const res = await callCommand(host, weg.command, losEditArgs(weg, st()));
    assert.ok(res.ok, `${res.code} ${res.error}`);
    const uit = join(map, 'uit.ifc');
    assert.ok((await callCommand(host, 'file.export', { path: uit })).ok);
    const tekst = latin1(readFileSync(uit));
    assert.ok(/#120=IFCRELASSIGNSTOPROCESS\([^\n]*\(#30\)/.test(tekst), 'de export haalt de ploeg uit #120');
    const verlies = tekst.replace(/(#151=IFCRELASSIGNSTOPROCESS[^\n]*?\()#118,(#\d+\))/, '$1$2');
    assert.notEqual(tekst, verlies, '#151 moet de ploeg in de export nog hebben');
    const vergelijk = (waarde: string) => oraakel2(bron, latin1Bytes(waarde), K.verdweenStepIds(bron.stepIds, st()), K.vertrekrechten(bron, st()));
    assert.ok(vergelijk(tekst).ok, `de echte export met alleen het vertrek uit #120: ${vergelijk(tekst).voorbeelden.join(' | ')}`);
    const fout = vergelijk(verlies);
    assert.ok(!fout.ok && fout.voorbeelden.some(v => v.startsWith('#151 ')), `dezelfde ploeg blijft in #151: ${fout.voorbeelden.join(' | ')}`);
    const terug = await callCommand(host, weg.command, { actions: [{ action: 'add', taskId: taak.id, resourceId: ploeg.id, unitsPerDay: 1 }] });
    assert.ok(terug.ok, `${terug.code} ${terug.error}`);
    const na = vergelijk(tekst);
    assert.ok(!na.ok && na.voorbeelden.some(v => v.startsWith('#120 ')), `na opnieuw toewijzen moet #120 de ploeg houden: ${na.voorbeelden.join(' | ')}`);
  }));

  await check('R3.5 een levende tweede kalender #984 houdt haar vreemde verwijzingen', () => metMap(async map => {
    const pad = join(map, 'kalender.ifc');
    metWand(join(root, 'public/examples/showcase-appartementencomplex.ifc'), pad);
    const host = await maakHost(map);
    assert.ok((await callCommand(host, 'file.open', { path: pad })).ok);
    const st = host.app.store.getState();
    const ids = st.ifcSource!.stepIds;
    assert.ok(st.calendars.some(c => ids?.[`cal:${c.id}`] === 984));
    assert.ok(!K.verdweenStepIds(ids, st).has(984));
  }));

  await check('R3.6 alleen het bytebereik van het vertrokken relatielid mag wijzigen', () => {
    const b = bronVan(bonsai);
    const tekst = latin1(b.bytes);
    const schoon = tekst.replace(/(#120=[^\n]*?)\(#118,#30\)/, '$1(#30)');
    const metSpatie = schoon.replace('(#30),$,#104,#121', '(#30), $,#104,#121');
    assert.notEqual(schoon, tekst);
    assert.notEqual(metSpatie, schoon);
    const alleenSpatie = tekst.replace('(#118,#30),$,#104,#121', '(#118,#30), $,#104,#121');
    assert.notEqual(alleenSpatie, tekst);
    assert.ok(!oraakel2(b, latin1Bytes(alleenSpatie)).ok);
    const recht = K.vertrekVast(new Map([[120, new Set([118])]]));
    assert.ok(oraakel2(b, latin1Bytes(schoon), new Set(), recht).ok, 'vertrekrecht voor #118 in #120');
    assert.ok(!oraakel2(b, latin1Bytes(metSpatie), new Set(), recht).ok, 'vertrekrecht dekt geen spatie');
    assert.ok(!oraakel2(b, latin1Bytes(schoon), new Set(), K.vertrekVast(new Map([[151, new Set([118])]]))).ok, 'een recht in #151 geldt niet voor #120');
  });

  await check("R3.7 historische O'Hara-kop overleeft hernoemen, exporteren en heropenen bytegelijk", () => metMap(async map => {
    const pad = join(map, 'oud.ifc');
    metWand(join(root, 'tests/planning/fixtures/oude-tags/v2026.7.12-ohara-showcase-verbouwing-eengezinswoning.ifc'), pad);
    const host = await maakHost(map);
    assert.ok((await callCommand(host, 'file.open', { path: pad })).ok);
    const st = host.app.store.getState();
    const u = await speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map, vlaggen: true, pogingsLabel: 'kop',
      start: { soort: 'vreemd', bestand: pad, label: 'historische kop', genSeed: 0, grootte: 0 },
      edits: [{ command: 'task.update', params: { updates: [{ id: st.tasks[0].id, fields: { name: 'Kopproef' } }] } }] });
    assert.ok(u.bewerkt && u.exportOk && u.heropenIfcOk && u.oraakel2.vanToepassing && u.oraakel2.ok, JSON.stringify(u.signature));
    const tekst = latin1(readFileSync(join(u.rondeMap, 'uit.ifc')));
    assert.ok(tekst.includes("O'Hara Tower.ifc"));
    assert.ok(!oraakel2(st.ifcSource!, latin1Bytes(tekst.replace("O'Hara Tower.ifc", "O'Hara Toren.ifc"))).ok);
  }));

  await check('R3.8 shrink onderscheidt oorzaak, operatie en MCP-tool met behoud van relatieve bestandsnamen', async () => {
    const edit = { command: 'task.update', params: {} };
    const speel: SpeelFn = async (edits, label) => {
      const u = leegUitkomst();
      u.rondeMap = `/tmp/proef/${label}-ronde-3`;
      u.signature = K.throwSignature('ifc', new Error(`${edits.length ? 'scan' : 'lees'} ${u.rondeMap}/uit.ifc`), u.rondeMap);
      return u;
    };
    const sig = (await speel([edit], 'hoofd')).signature!;
    const r = await shrink({ round: 3, start: leegUitkomst().start, edits: [edit], werkRoot: '', vlaggen: true, signature: sig }, speel, { teller: 0 });
    assert.ok(r.reproductie, 'zelfde reden met een andere pogingsmap');
    assert.deepEqual(r.edits, [edit], 'andere reden bij de lege replay');
    const fout = (command: string) => {
      const u = leegUitkomst();
      u.openOk = true;
      u.editResultaten.push({ command, params: {}, ok: false, toegepast: false, code: 'INTERNAL', error: 'zelfde fout' });
      return signatureVan(u);
    };
    assert.ok(!zelfdeSignature(fout('task.add'), fout('task.delete')));
  });

  await check('R3.9 dezelfde fout op een nieuwe MCP-taak heeft over verse hosts een stabiele, waardespecifieke signature', () => metMap(async map => {
    const signatures = async (label: string) => {
      const u = await speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map, vlaggen: true, pogingsLabel: label,
        start: { soort: 'vreemd', bestand: bonsai, label: 'Bonsai', genSeed: 0, grootte: 0 },
        edits: [{ command: 'task.add', params: { tasks: [{ tempId: 'tmp-nieuw', name: 'Unieke testtaak', duration: 3 }] } }] });
      assert.ok(u.exportOk && u.heropenIfcOk && u.bewerkt);
      const host = await maakHost(u.rondeMap);
      assert.ok((await callCommand(host, 'file.open', { path: join(u.rondeMap, 'uit.ifc') })).ok);
      const st = host.app.store.getState;
      const voor = K.canonTekst(st());
      const nieuw = st().tasks.find(t => t.name === 'Unieke testtaak')!;
      const afwijking = (id: string, description: string) => {
        host.app.store.setState(s => { s.tasks.find(t => t.id === id)!.description = description; });
        u.oraakel1Ifc = oraakel1(voor, K.canonTekst(st()));
        assert.ok(!u.oraakel1Ifc.ok);
        return signatureVan(u)!;
      };
      return { id: nieuw.id, a: afwijking(nieuw.id, 'Waarde A'), b: afwijking(nieuw.id, 'Waarde B') };
    };
    const a = await signatures('een'), b = await signatures('twee');
    assert.notEqual(a.id, b.id);
    assert.ok(zelfdeSignature(a.a, b.a), 'zelfde tempId, zelfde verschil');
    assert.ok(!zelfdeSignature(a.a, b.b), 'zelfde tempId, andere tekst');
  }));

  await check('R3.10 een gewiste taak laat stukken vervallen en inkorten volgens §4.7, met doorwerking en zonder meer', () => metMap(async map => {
    const pad = join(map, 'start.ifc');
    copyFileSync(latin1MetWerkweek, pad);
    const host = await maakHost(map);
    assert.ok((await callCommand(host, 'file.open', { path: pad })).ok);
    const st = host.app.store.getState;
    const bron = st().ifcSource!;
    const taak = st().tasks.find(t => bron.stepIds[`task:${t.id}`] === 104)!;
    assert.ok(taak);
    const res = await callCommand(host, 'task.delete', { ids: [taak.id] });
    assert.ok(res.ok, `${res.code} ${res.error}`);
    const uit = join(map, 'uit.ifc');
    assert.ok((await callCommand(host, 'file.export', { path: uit })).ok);
    const tekst = latin1(readFileSync(uit));
    const verdween = K.verdweenStepIds(bron.stepIds, st());
    assert.ok(verdween.has(104) && !verdween.has(144));
    const vergelijk = (waarde: string) => oraakel2(bron, latin1Bytes(waarde), verdween, K.vertrekrechten(bron, st()));
    const echt = vergelijk(tekst);
    assert.ok(echt.ok, `de echte export: ${echt.voorbeelden.join(' | ')}`);
    assert.ok(['#120 ', '#126 ', '#176 '].every(n => echt.verklaard.some(v => v.startsWith(n))), echt.verklaard.join(' | '));
    const bronTekst = latin1(bron.bytes);
    const regel = (id: number, t: string) => new RegExp(`(\\r?\\n)#${id}=[^\\n]*`).exec(t)?.[0];
    assert.ok(!regel(120, tekst) && regel(121, tekst), '#120 vervalt, haar QuantityInProcess #121 blijft');
    const metBron = (id: number) => vervangEens(tekst, regel(121, tekst)!, `${regel(id, bronTekst)!}${regel(121, tekst)!}`);
    assert.ok(!vergelijk(metBron(120)).ok, '#120 mag niet blijven staan');
    assert.ok(!vergelijk(vervangEens(tekst, regel(114, tekst)!, regel(114, bronTekst)!)).ok, '#114 moet #104 kwijt');
    assert.ok(!vergelijk(vervangEens(tekst, regel(121, tekst)!, '')).ok, '#121 blijft volgens regel 4');
    assert.ok(!vergelijk(vervangEens(tekst, regel(114, tekst)!, '')).ok, '#114 houdt #144 en mag niet vervallen');
  }));


  await check('R4.1 een faalrapport overschrijft nooit een bestaand bestand, ook niet de invoer', () => metMap(async map => {
    const uit = join(map, 'uit'), ronde = join(map, 'ronde');
    mkdirSync(uit);
    mkdirSync(ronde);
    writeFileSync(join(ronde, 'uit.ifc'), 'EXPORT');
    writeFileSync(join(ronde, 'uit.ifcx'), 'IFCX');
    const invoer = join(uit, 'fail-1.ifc');
    writeFileSync(invoer, 'INVOER');
    const kopieën = [{ bron: join(ronde, 'uit.ifc'), extensie: 'ifc' }, { bron: join(ronde, 'uit.ifcx'), extensie: 'ifcx' }];
    assert.equal(A.bewaarFaal(uit, n => `{"nummer":${n}}`, kopieën, [invoer]), 2, 'het nummer van fail-1.ifc is bezet');
    assert.equal(readFileSync(invoer, 'utf8'), 'INVOER');
    assert.deepEqual(['json', 'ifc', 'ifcx'].map(e => readFileSync(join(uit, `fail-2.${e}`), 'utf8')), ['{"nummer":2}', 'EXPORT', 'IFCX']);
    writeFileSync(join(uit, 'fail-3.ifcx.bak'), 'ANDER');
    assert.equal(A.bewaarFaal(uit, n => `{"nummer":${n}}`, kopieën, [invoer]), 4, 'elke extensie reserveert het nummer');
    assert.equal(readFileSync(join(uit, 'fail-3.ifcx.bak'), 'utf8'), 'ANDER');
    assert.equal(A.bewaarFaal(uit, n => `{"nummer":${n}}`, kopieën, [invoer], 1), 5, 'een bezet nummer wordt overgeslagen, ook als de telling achterloopt');
    assert.equal(readFileSync(invoer, 'utf8'), 'INVOER');
    assert.ok(!existsSync(join(uit, 'fail-1.json')), 'een halve reservering wordt opgeruimd');
    assert.deepEqual(readdirSync(uit).sort(), ['fail-1.ifc', 'fail-2.ifc', 'fail-2.ifcx', 'fail-2.json', 'fail-3.ifcx.bak',
      'fail-4.ifc', 'fail-4.ifcx', 'fail-4.json', 'fail-5.ifc', 'fail-5.ifcx', 'fail-5.json']);
  }));

  const tweedeSchema = (map: string, ruwbouwGemengd: boolean) => {
    const pad = join(map, ruwbouwGemengd ? 'tweede-schema-gemengd.ifc' : 'tweede-schema.ifc');
    let tekst = latin1(readFileSync(bonsai));
    const regel = (oud: string, nieuw: string) => { tekst = vervangEens(tekst, oud, nieuw); };
    regel("#133=IFCRELASSIGNSTOCONTROL('2cbaWOfu$vzAZC2uoxJJ4t',#132,$,$,(#131),$,#129);", "#133=IFCRELASSIGNSTOCONTROL('2cbaWOfu$vzAZC2uoxJJ4t',#132,$,$,(#131,#8501),$,#129);");
    const extra = [
      "#8501=IFCTASK('0tweedeTaakAfbouw00000',#130,'Schilderwerk',$,$,'3',$,$,$,.F.,$,$,.NOTDEFINED.);",
      "#8502=IFCRELNESTS('0nestAfbouw00000000000',#132,'WBS Afbouw','Twee leden',#129,(#131,#8501));",
    ];
    if (ruwbouwGemengd) {
      regel('#106=IFCRELNESTS(\'0fOgw0pfPVgWjqU$onaVq$\',#168,$,$,#100,(#104,#108));', '#106=IFCRELNESTS(\'0fOgw0pfPVgWjqU$onaVq$\',#168,$,$,#100,(#104,#108,#8200));');
      extra.push("#8200=IFCEVENT('0gemengdKind0000000000',#5,'Steiger opbouwen',$,$,$,$,.NOTDEFINED.,.NOTDEFINED.,$,$);");
    }
    regel('ENDSEC;\nEND-ISO-10303-21;', `${extra.join('\n')}\nENDSEC;\nEND-ISO-10303-21;`);
    writeFileSync(pad, latin1Bytes(tekst));
    return pad;
  };
  const verplaatsStucwerk = async (map: string, pad: string, label: string) => {
    const host = await maakHost(map);
    assert.ok((await callCommand(host, 'file.open', { path: pad })).ok);
    const st = host.app.store.getState;
    const bron = st().ifcSource!;
    const taak = (step: number) => st().tasks.find(t => bron.stepIds[`task:${t.id}`] === step)!.id;
    const edit: EditSpec = { command: 'task.move', params: { id: taak(131), newParentId: taak(100), position: 2 } };
    const u = await speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map, vlaggen: true, pogingsLabel: label,
      start: { soort: 'vreemd', bestand: pad, label, genSeed: 0, grootte: 0 }, edits: [edit] });
    const res = await callCommand(host, edit.command, edit.params);
    assert.ok(res.ok, `${res.code} ${res.error}`);
    const vergelijk = (bytes: Uint8Array) => oraakel2(bron, bytes, K.verdweenStepIds(bron.stepIds, st()), K.vertrekrechten(bron, st()));
    return { u, vergelijk, tekst: u.exportOk ? latin1(readFileSync(join(u.rondeMap, 'uit.ifc'))) : '', bron: latin1(bron.bytes) };
  };
  const stukRegel = (id: number, t: string) => new RegExp(`\\n#${id}=[^\\n]*`).exec(t)?.[0];

  await check('R4.2 een echte verplaatsing laat de taak uit de gemengde Nests van het tweede schema vertrekken (export en heropenen)', () => metMap(async map => {
    const { u, vergelijk, tekst, bron } = await verplaatsStucwerk(map, tweedeSchema(map, false), 'verplaats');
    assert.ok(u.bewerkt && u.exportOk && u.heropenIfcOk && u.heropenIfcxOk, `${JSON.stringify(u.signature)} ${u.exportError}`);
    assert.ok(u.oraakel1Ifc?.ok && u.oraakel1Ifcx?.ok, `planningsdiff na heropenen: ${[...(u.oraakel1Ifc?.diffs ?? []), ...(u.oraakel1Ifcx?.diffs ?? [])].join(' | ')}`);
    assert.ok(u.oraakel2.vanToepassing && u.oraakel2.ok, u.oraakel2.voorbeelden.join(' | '));
    assert.equal(u.signature, null);
    assert.ok(u.oraakel2.verklaard.some(v => v.startsWith('#8502 ') && v.endsWith('(#131)')), u.oraakel2.verklaard.join(' | '));
    assert.equal(stukRegel(8502, tekst), vervangEens(stukRegel(8502, bron)!, '(#131,#8501)', '(#8501)'));
    assert.ok(vergelijk(latin1Bytes(tekst)).ok);
    const terug = vergelijk(latin1Bytes(vervangEens(tekst, stukRegel(8502, tekst)!, stukRegel(8502, bron)!)));
    assert.ok(!terug.ok && terug.voorbeelden.some(v => v.startsWith('#8502 ') && v.includes('houdt #131')), terug.voorbeelden.join(' | '));
    const ookAnder = vergelijk(latin1Bytes(vervangEens(tekst, stukRegel(8502, tekst)!, vervangEens(stukRegel(8502, bron)!, '(#131,#8501)', '(#131)'))));
    assert.ok(!ookAnder.ok && ookAnder.voorbeelden.some(v => v.startsWith('#8502 ')), 'het andere lid #8501 heeft geen vertrekrecht');
    const weg = vergelijk(latin1Bytes(vervangEens(tekst, stukRegel(8502, tekst)!, '')));
    assert.ok(!weg.ok && weg.voorbeelden.some(v => v.startsWith('#8502 ')), 'de relatie houdt #8501 en mag niet vervallen');
  }));

  await check('R4.2b een verplaatsing naar of binnen een gemengde Nests mag de blijvers vertrekken laten, nooit het vreemde lid', () => metMap(async map => {
    const pad = tweedeSchema(map, true);
    const host = await maakHost(map);
    assert.ok((await callCommand(host, 'file.open', { path: pad })).ok);
    const st = host.app.store.getState;
    const bron = st().ifcSource!;
    const taak = (step: number) => st().tasks.find(t => bron.stepIds[`task:${t.id}`] === step)!.id;
    const bronTekst = latin1(bron.bytes);
    const gevallen = [
      { label: 'erbij', edit: { command: 'task.move', params: { id: taak(131), newParentId: taak(100), position: 2 } }, nests: '(#8200)' },
      { label: 'binnen', edit: { command: 'task.move', params: { id: taak(108), newParentId: taak(100), position: 0 } }, nests: '(#104,#8200)' },
    ];
    for (const { label, edit, nests } of gevallen) {
      const u = await speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map, vlaggen: true, pogingsLabel: label,
        start: { soort: 'vreemd', bestand: pad, label, genSeed: 0, grootte: 0 }, edits: [edit] });
      assert.ok(u.bewerkt && u.exportOk && u.oraakel1Ifc?.ok && u.oraakel1Ifcx?.ok && u.signature === null, `${label}: ${JSON.stringify(u.signature)} ${u.exportError}`);
      assert.ok(u.oraakel2.ok && u.oraakel2.verklaard.some(v => v.startsWith('#106 ')), `${label}: ${u.oraakel2.voorbeelden.join(' | ')}`);
      const tekst = latin1(readFileSync(join(u.rondeMap, 'uit.ifc')));
      assert.equal(stukRegel(106, tekst), vervangEens(stukRegel(106, bronTekst)!, '(#104,#108,#8200)', nests), label);
    }
    const res = await callCommand(host, 'task.move', gevallen[0].edit.params);
    assert.ok(res.ok, `${res.code} ${res.error}`);
    const recht = K.vertrekrechten(bron, st());
    const nest8502 = vervangEens(bronTekst, stukRegel(8502, bronTekst)!, vervangEens(stukRegel(8502, bronTekst)!, '(#131,#8501)', '(#8501)'));
    const vergelijk = (nests: string) => oraakel2(bron,
      latin1Bytes(vervangEens(nest8502, stukRegel(106, bronTekst)!, vervangEens(stukRegel(106, bronTekst)!, '(#104,#108,#8200)', nests))),
      K.verdweenStepIds(bron.stepIds, st()), recht);
    assert.ok(vergelijk('(#8200)').ok, 'beide blijvers weg');
    assert.ok(vergelijk('(#108,#8200)').ok, 'één blijver weg');
    assert.ok(vergelijk('(#104,#108,#8200)').ok, 'de blijvers mogen ook blijven');
    assert.ok(!vergelijk('(#104,#108)').ok, 'het vreemde lid #8200 heeft geen vertrekrecht');
    assert.ok(!vergelijk('(#108,#104,#8200)').ok, 'een andere volgorde is geen vertrek');
  }));

  await check('R4.3 platte tekst telt letterlijk; alleen JSON-eigenschappen van de schrijver worden genormaliseerd', () => {
    const voor = gegenereerdDomein();
    voor.customFieldDefs = [
      { id: 'cf-rev', name: 'Drawing revision', type: 'text' },
      { id: 'cf-notes', name: 'Notes', type: 'text' },
      { id: 'cf-tijd', name: 'CreatedAt', type: 'text' },
    ];
    voor.tasks[0].customFields = { 'cf-rev': '1.0', 'cf-notes': '{"a":1,"b":2}', 'cf-tijd': 'a' };
    const met = (velden: Record<string, string>) => {
      const na = structuredClone(voor);
      na.tasks[0].customFields = { ...voor.tasks[0].customFields, ...velden };
      return oraakel1(canonDeel(voor), canonDeel(na));
    };
    assert.ok(met({}).ok);
    assert.ok(!met({ 'cf-rev': '1' }).ok, 'Drawing revision 1.0 → 1');
    assert.ok(!met({ 'cf-notes': '{"b":2,"a":1}' }).ok, 'een eigen veld met de naam van een JSON-eigenschap blijft tekst');
    assert.ok(!met({ 'cf-tijd': 'b' }).ok, 'een eigen veld CreatedAt is geen schrijftijd');
    const canon = canonDeel(voor);
    const jsonRegel = canon.split('\n').find(r => {
      const m = /^#IFCPROPERTYSINGLEVALUE:_[^=]*=IFCPROPERTYSINGLEVALUE\('([^']*)',\$,IFCTEXT\('(\{[^']*\})'\),\$\);$/.exec(r);
      return !!m && K.JSON_EIGENSCHAPPEN.has(m[1]) && Object.keys(JSON.parse(m[2]) as object).length > 1;
    });
    assert.ok(jsonRegel, 'het gegenereerde domein heeft een JSON-eigenschap met meer dan één sleutel');
    const json = /IFCTEXT\('(\{[^']*\})'\)/.exec(jsonRegel)![1];
    const omgekeerd = JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(json) as Record<string, unknown>).reverse()));
    assert.notEqual(omgekeerd, json);
    assert.ok(oraakel1(canon, canon.replace(jsonRegel, jsonRegel.replace(json, omgekeerd))).ok, 'sleutelvolgorde in schrijver-JSON telt niet');
    const anders = JSON.stringify({ ...(JSON.parse(json) as Record<string, unknown>), extra: 1 });
    assert.ok(!oraakel1(canon, canon.replace(jsonRegel, jsonRegel.replace(json, anders))).ok, 'een andere JSON-waarde telt wel');
  });

  await check('R4.4 shrink herkent dezelfde fout als de GlobalId van een nieuwe taak per replay anders is', () => metMap(async map => {
    const nieuweTaak: EditSpec = { command: 'task.add', params: { tasks: [{ tempId: 'tmp-g', name: 'GlobalId-proef', duration: 2 }] } };
    let teller = 0;
    const herschrijf = (beschrijving: boolean): NonNullable<K.SpeelOpties['naHeropenen']> => (formaat, host) => {
      if (formaat !== 'ifc') return;
      host.app.store.setState(s => {
        const t = s.tasks.find(x => x.name === 'GlobalId-proef');
        if (!t) return;
        if (beschrijving) t.description = 'anders';
        else s.ifcGlobalIds = { ...s.ifcGlobalIds, [`task:${t.id}`]: `0GlobalIdGewijzigd${String(++teller).padStart(4, '0')}` };
      });
    };
    const speel = (beschrijving: boolean): SpeelFn => (edits, label) => speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map,
      vlaggen: true, pogingsLabel: label, start: { soort: 'vreemd', bestand: bonsai, label: 'Bonsai', genSeed: 0, grootte: 0 },
      edits, naHeropenen: herschrijf(beschrijving) });
    const a = await speel(false)([nieuweTaak], 'een'), b = await speel(false)([nieuweTaak], 'twee');
    assert.ok(a.oraakel1Ifc && !a.oraakel1Ifc.ok && a.signature?.stage === 'ifc', JSON.stringify(a.signature));
    assert.ok(zelfdeSignature(a.signature, b.signature), `${JSON.stringify(a.signature)} / ${JSON.stringify(b.signature)}`);
    const regels = K.verankerdeRegels(a.oraakel1Ifc.volledig!, a, a.ankersNa.ifc);
    assert.ok(regels.some(r => r.includes(K.GLOBALID_GEWIJZIGD)), regels.join(' | '));
    assert.ok(!regels.some(r => /'0GlobalIdGewijzigd\d{4}'/.test(r)), 'de vervangende GlobalId zelf staat niet in de vingerafdruk');
    const c = await speel(true)([nieuweTaak], 'drie');
    assert.ok(c.signature && !zelfdeSignature(a.signature, c.signature), 'een andere afwijking op dezelfde taak is een andere fout');
    const r = await shrink({ round: 0, start: a.start, edits: [nieuweTaak], werkRoot: map, vlaggen: true, signature: a.signature! }, speel(false), { teller: 0 });
    assert.ok(r.reproductie, 'de volle replay geeft dezelfde fout');
    assert.deepEqual(r.edits, [nieuweTaak]);
  }));

  await check('R4.5 een melding met het id van een nieuw object is over replays gelijk', () => {
    const melding = (id: string) => {
      const u = leegUitkomst();
      u.openOk = true;
      u.ankers.domein.set(id, '@edit-0-tasks-tmp-a');
      u.editResultaten.push({ command: 'task.update', params: {}, ok: false, toegepast: false, code: 'INTERNAL', error: `taak ${id} kapot` });
      return signatureVan(u);
    };
    assert.ok(zelfdeSignature(melding('task-aaa111'), melding('task-bbb222')));
    assert.equal(melding('task-aaa111')!.message, 'taak @edit-0-tasks-tmp-a kapot');
    const fout = new Error('scan task-ccc333');
    const ctx = { ...leegUitkomst(), rondeMap: '/x' };
    ctx.ankers.domein.set('task-ccc333', '@edit-1-tasks-0');
    assert.equal(K.throwSignature('ifc-export', fout, ctx).message, 'Error: scan @edit-1-tasks-0');
  });

  await check('R4.6 een melding met de GlobalId van een nieuw object is over replays gelijk', () => {
    const melding = (guid: string) => {
      const u = leegUitkomst();
      u.openOk = true;
      u.ankers.guids.set(guid, 'task_@edit-0-tasks-tmp-a');
      u.exportCode = 'INTERNAL';
      u.exportError = `taak ${guid} kon niet worden geschreven`;
      return signatureVan(u);
    };
    const a = melding('1aBcDeFgHiJkLmNoPqRsTu'), b = melding('2zYxWvUtSrQpOnMlKjIhGf');
    assert.ok(zelfdeSignature(a, b), `${a?.message} / ${b?.message}`);
    assert.equal(a!.message, 'taak task_@edit-0-tasks-tmp-a kon niet worden geschreven');
  });

  await check('R4.7 een resource die van ouder wisselt moet de gemengde Nests met een vreemde ouder verlaten', () => {
    const bytes = latin1Bytes([
      'ISO-10303-21;', 'HEADER;', "FILE_DESCRIPTION((''),'2;1');", "FILE_NAME('','',(''),(''),'','','');",
      "FILE_SCHEMA(('IFC4X3_ADD2'));", 'ENDSEC;', 'DATA;',
      "#1=IFCCREWRESOURCE('0aaaaaaaaaaaaaaaaaaaaa',$,'A',$,$,$,$,$,$,$,$);",
      "#2=IFCCREWRESOURCE('0bbbbbbbbbbbbbbbbbbbbb',$,'B',$,$,$,$,$,$,$,$);",
      "#3=IFCTASK('0ccccccccccccccccccccc',$,'T',$,$,$,$,$,$,.F.,$,$,$);",
      "#4=IFCBUILDING('0ddddddddddddddddddddd',$,'Gebouw',$,$,$,$,$,$,$,$,$);",
      "#5=IFCRELNESTS('0eeeeeeeeeeeeeeeeeeeee',$,$,$,#4,(#1,#2,#3));",
      'ENDSEC;', 'END-ISO-10303-21;', '',
    ].join('\n'));
    const stand = (ouderR1: string | undefined, ouderT: string | null) => ({
      tasks: [{ id: 't', parentId: ouderT, childIds: [] }],
      resources: [{ id: 'r1', parentId: ouderR1 }, { id: 'r2', parentId: 'g' }],
      assignments: [],
      calendar: { id: 'c' },
    }) as unknown as K.PlanningStand;
    const bron: K.VertrekBron = { bytes, stepIds: { 'res:r1': 1, 'res:r2': 2, 'task:t': 3 }, opened: stand('g', null) };
    const recht = K.vertrekrechten(bron, stand('h', null));
    assert.deepEqual([...(recht.moet.get(5) ?? [])], [1]);
    assert.deepEqual([...K.vertrekrechten(bron, stand('g', 'p')).moet.get(5) ?? []], [3]);
    assert.equal(K.vertrekrechten(bron, stand('g', null)).moet.size, 0);
  });

  await check('R5.1 elk uitvoerpad wordt vooraf getoetst en exclusief gemaakt: zelfde pad, harde link, symlink en bestaand bestand worden geweigerd', () => metMap(async map => {
    const invoer = join(map, 'project.ifc');
    copyFileSync(bonsai, invoer);
    const origineel = readFileSync(invoer);
    const ongewijzigd = () => assert.deepEqual(readFileSync(invoer), origineel, 'de invoer bleef bytegelijk');
    const soort = (actie: () => unknown) => {
      try { actie(); } catch (err) { return err instanceof A.UitvoerBotsing ? err.soort : `anders: ${String(err)}`; }
      return 'geen';
    };
    linkSync(invoer, join(map, 'hard.json'));
    symlinkSync(invoer, join(map, 'zacht.json'));
    symlinkSync(join(map, 'nergens'), join(map, 'los.json'));
    writeFileSync(join(map, 'oud.json'), 'OUD');
    assert.equal(soort(() => A.reserveerUitvoer(invoer, [invoer])), 'zelfde-pad');
    assert.equal(soort(() => A.reserveerUitvoer(join(map, 'hard.json'), [invoer])), 'zelfde-bestand');
    assert.equal(soort(() => A.reserveerUitvoer(join(map, 'zacht.json'), [invoer])), 'zelfde-pad');
    assert.equal(soort(() => A.reserveerUitvoer(join(map, 'los.json'), [invoer])), 'symlink');
    assert.equal(soort(() => A.reserveerUitvoer(join(map, 'oud.json'), [invoer])), 'bestaat');
    assert.ok(!existsSync(join(map, 'nergens')), 'een losse symlink wordt niet gevolgd');
    assert.equal(readFileSync(join(map, 'oud.json'), 'utf8'), 'OUD');
    ongewijzigd();
    const fd = A.reserveerUitvoer(join(map, 'nieuw.json'), [invoer]);
    closeSync(fd);
    assert.equal(readFileSync(join(map, 'nieuw.json'), 'utf8'), '');
    assert.equal(soort(() => A.controleerUitvoermap(map, [invoer])), 'invoer-binnen-map');
    assert.equal(soort(() => A.controleerUitvoermap(join(map, 'sub'), [invoer])), 'geen');

    const binnen = join(map, 'werk', 'hoofd-ronde-0');
    mkdirSync(binnen, { recursive: true });
    const startBinnen = join(binnen, 'start.ifc');
    copyFileSync(bonsai, startBinnen);
    const startBytes = readFileSync(startBinnen);
    await assert.rejects(speelRonde({ round: 0, rng: mulberry32(1), werkRoot: join(map, 'werk'), vlaggen: true, pogingsLabel: 'hoofd',
      start: { soort: 'vreemd', bestand: startBinnen, label: 'binnen', genSeed: 0, grootte: 0 }, edits: [] }),
    (err: unknown) => err instanceof A.UitvoerBotsing && err.soort === 'invoer-binnen-map');
    assert.deepEqual(readFileSync(startBinnen), startBytes, 'speelRonde ruimt de rondemap niet op over de invoer heen');
    await assert.rejects(speelRonde({ round: 0, rng: mulberry32(1), werkRoot: join(map, 'werk'), vlaggen: true, pogingsLabel: 'hoofd',
      start: { soort: 'vreemd', bestand: invoer, label: 'bestaat', genSeed: 0, grootte: 0 }, edits: [] }),
    (err: unknown) => err instanceof A.UitvoerBotsing && err.soort === 'bestaat');
    assert.deepEqual(readFileSync(startBinnen), startBytes);

    const draai = (uit: string, start: string) => spawnSync(process.execPath,
      ['scripts/run-ts.mjs', 'scripts/testmachine-804/run.ts', '--seed', '1', '--rounds', '1', '--flags', 'off', '--out', uit, '--start', start],
      { cwd: root, encoding: 'utf8', timeout: 300_000 });
    for (const [naam, maak] of [
      ['summary.json', (doel: string) => linkSync(invoer, doel)],
      ['runs.jsonl', (doel: string) => linkSync(invoer, doel)],
      ['summary.json', (doel: string) => symlinkSync(invoer, doel)],
      ['runs.jsonl', (doel: string) => symlinkSync(invoer, doel)],
    ] as const) {
      const uit = mkdtempSync(join(map, 'uit-'));
      const start = join(uit, 'project.ifc');
      linkSync(invoer, start);
      maak(join(uit, naam));
      const r = draai(uit, start);
      assert.equal(r.status, 2, `${naam}: ${r.stdout}\n${r.stderr}`);
      assert.ok(/UitvoerBotsing|geweigerd/.test(r.stderr), r.stderr);
      ongewijzigd();
      assert.deepEqual(readdirSync(uit).sort(), ['project.ifc', naam].sort(), `${naam}: geen halve reservering blijft achter`);
    }
    const schoon = join(map, 'schoon');
    mkdirSync(schoon);
    const startSchoon = join(schoon, 'project.ifc');
    copyFileSync(bonsai, startSchoon);
    const eerste = draai(schoon, startSchoon);
    assert.equal(eerste.status, 0, `${eerste.stdout}\n${eerste.stderr}`);
    const samenvatting = readFileSync(join(schoon, 'summary.json'), 'utf8');
    assert.equal((JSON.parse(samenvatting) as { totaal: number }).totaal, 1);
    assert.deepEqual(readFileSync(startSchoon), readFileSync(bonsai));
    const tweede = draai(schoon, startSchoon);
    assert.equal(tweede.status, 2, 'een tweede run in dezelfde map schrijft niet over de eerste heen');
    assert.equal(readFileSync(join(schoon, 'summary.json'), 'utf8'), samenvatting);
    assert.deepEqual(readFileSync(startSchoon), readFileSync(bonsai));
  }));

  await check('R5.2 de vreemde stukken houden in de uitvoer hun onderlinge bronvolgorde; alleen P-stukken en nieuwe ids staan buiten die volgorde', () => metMap(async map => {
    const hostA = await maakHost(map);
    const startPad = join(map, 'bonsai.ifc');
    copyFileSync(bonsai, startPad);
    assert.ok((await callCommand(hostA, 'file.open', { path: startPad })).ok);
    const taak = hostA.app.store.getState().tasks.find(t => t.name === 'Wand A bouwen')!;
    const hernoem: EditSpec = { command: 'task.update', params: { updates: [{ id: taak.id, fields: { name: 'Wand A metselen' } }] } };
    const ronde = (label: string, mutatie?: (tekst: string) => string) => speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map,
      vlaggen: true, pogingsLabel: label, start: { soort: 'vreemd', bestand: bonsai, label: 'Bonsai', genSeed: 0, grootte: 0 }, edits: [hernoem],
      naExport: mutatie ? (formaat, pad) => { if (formaat === 'ifc') writeFileSync(pad, latin1Bytes(mutatie(latin1(readFileSync(pad))))); } : undefined });
    const schoon = await ronde('schoon');
    assert.ok(schoon.signature === null && schoon.oraakel2.vanToepassing && schoon.oraakel2.ok, JSON.stringify(schoon.signature));
    const export_ = latin1(readFileSync(join(schoon.rondeMap, 'uit.ifc')));
    const r1 = stukRegel(1, export_)!, r2 = stukRegel(2, export_)!;
    const gewisseld = await ronde('gewisseld', t => vervangEens(vervangEens(vervangEens(t, r1, '\n#90001=PLEK'), r2, r1), '\n#90001=PLEK', r2));
    assert.ok(gewisseld.heropenIfcOk && gewisseld.oraakel1Ifc?.ok, 'heropenen en orakel 1 zien de wissel niet');
    assert.ok(!gewisseld.oraakel2.ok && gewisseld.oraakel2.diffKind === 'volgorde' && gewisseld.oraakel2.volgorde > 0, gewisseld.oraakel2.voorbeelden.join(' | '));
    assert.ok(gewisseld.oraakel2.voorbeelden.some(v => v.startsWith('#2 staat in de uitvoer vóór #1')), gewisseld.oraakel2.voorbeelden.join(' | '));
    assert.equal(gewisseld.signature?.orakel, 'oraakel2');
    const r5 = stukRegel(5, export_)!, r91 = stukRegel(91, export_)!;
    const overgestoken = await ronde('overgestoken', t => vervangEens(vervangEens(t, r5, ''), r91, `${r91}${r5}`));
    assert.ok(!overgestoken.oraakel2.ok && overgestoken.oraakel2.diffKind === 'volgorde', overgestoken.oraakel2.voorbeelden.join(' | '));
    assert.ok(overgestoken.oraakel2.voorbeelden.some(v => v.endsWith('vóór #5, in de bron erna')), overgestoken.oraakel2.voorbeelden.join(' | '));
  }));

  await check('R5.3 STEP-tekst in schrijver-JSON wordt helemaal gedecodeerd en met de schrijvercodering vergeleken', () => {
    const voor = gegenereerdDomein();
    voor.customTaskTypes = [{ id: 'tt-q', name: 'Quote "me" O\'Hara \\ é ✓', color: '#123456' }];
    voor.tasks[0].customTaskTypeId = 'tt-q';
    const canon = canonDeel(voor);
    const regel = canon.split('\n').find(r => r.startsWith('#IFCPROPERTYSINGLEVALUE:_ps_tasktypes_json='));
    assert.ok(regel, 'de schrijver schrijft TaskTypes');
    assert.ok(regel.includes('\\\\"') && regel.includes("''") && regel.includes('\\\\u00e9'), `de schrijver codeert aanhalingsteken, apostrof en é: ${regel}`);
    const m = /IFCTEXT\(('(?:[^']|'')*')\)/.exec(regel)!;
    const json = JSON.parse(K.stapTekst(m[1].slice(1, -1))) as Record<string, unknown>;
    const keer = (v: unknown): unknown => Array.isArray(v) ? v.map(keer)
      : v !== null && typeof v === 'object' ? Object.fromEntries(Object.entries(v as Record<string, unknown>).reverse().map(([k, w]) => [k, keer(w)])) : v;
    const met = (waarde: unknown) => vervangEens(canon, regel, vervangEens(regel, m[1], ifcJson(waarde)));
    assert.notEqual(met(keer(json)), canon);
    assert.ok(oraakel1(canon, met(keer(json))).ok, `omgekeerde sleutelvolgorde telt niet: ${oraakel1(canon, met(keer(json))).diffs.join(' | ')}`);
    const zonderAscii = vervangEens(canon, regel, vervangEens(regel, m[1], ifcStr(JSON.stringify(keer(json)))));
    assert.ok(oraakel1(canon, zonderAscii).ok, 'é als \\X2\\-codering in plaats van \\u00e9 telt niet: dezelfde waarde');
    const anders = JSON.parse(JSON.stringify(json).replace('Quote \\"me\\"', 'Quote \\"you\\"')) as unknown;
    assert.ok(!oraakel1(canon, met(anders)).ok, 'een andere naam telt wel');
    assert.equal(K.stapTekst("O''Hara \\\\ \\X2\\00E9\\X0\\ \\X\\E9 \\S\\i"), "O'Hara \\ é é é");
  });

  const GLOBALID = K.GLOBALID_GEWIJZIGD;
  const metVasteKlok = async <T>(actie: () => Promise<T>): Promise<T> => {
    const echteDate = globalThis.Date;
    const vast = '2026-11-30T12:00:00.000Z';
    class VasteDate extends echteDate {
      constructor(...args: unknown[]) {
        super(...((args.length === 0 ? [vast] : args) as [number, number]));
      }
      static override now(): number {
        return echteDate.parse(vast);
      }
    }
    globalThis.Date = VasteDate as DateConstructor;
    try { return await actie(); } finally { globalThis.Date = echteDate; }
  };
  const vervanger = (soort: string, n: number) => `${n}Vervangen${soort}`.padEnd(22, '0').slice(0, 22);
  const bonsaiIds = async (map: string) => {
    const host = await maakHost(map);
    const pad = join(map, 'ids.ifc');
    copyFileSync(bonsai, pad);
    assert.ok((await callCommand(host, 'file.open', { path: pad })).ok);
    const st = host.app.store.getState();
    const stap = (n: number) => st.tasks.find(t => st.ifcSource!.stepIds[`task:${t.id}`] === n)!.id;
    return { t104: stap(104), t108: stap(108), t131: stap(131), ploeg: st.resources.find(r => r.name === 'Metselploeg')!.id, seq: st.sequences[0].id };
  };
  const ankerGuid = (u: K.RondeUitkomst, anker: string) => {
    const gevonden = [...u.ankers.guids].filter(([, a]) => a === anker).map(([g]) => g);
    assert.equal(gevonden.length, 1, `precies één GlobalId met anker ${anker}: ${[...u.ankers.guids.values()].join(', ')}`);
    return gevonden[0];
  };
  const domeinId = (u: K.RondeUitkomst, anker: string) => {
    const gevonden = [...u.ankers.domein].filter(([, a]) => a === anker).map(([id]) => id);
    assert.equal(gevonden.length, 1, `precies één id met anker ${anker}`);
    return gevonden[0];
  };
  type Herschrijving = { soort: string; wat: 'GlobalId' | 'id'; anker: string; edits: EditSpec[]; oud: (u: K.RondeUitkomst) => string };
  const soorten = (ids: Awaited<ReturnType<typeof bonsaiIds>>): Herschrijving[] => [
    { soort: 'tasks', wat: 'GlobalId', anker: '@edit-0-tasks-tmp-g', edits: [{ command: 'task.add', params: { tasks: [{ tempId: 'tmp-g', name: 'GlobalId-proef', duration: 2 }] } }],
      oud: u => ankerGuid(u, 'task_@edit-0-tasks-tmp-g') },
    { soort: 'tasks', wat: 'id', anker: '@edit-0-tasks-tmp-i', edits: [{ command: 'task.add', params: { tasks: [{ tempId: 'tmp-i', name: 'Id-proef', duration: 2 }] } }],
      oud: u => domeinId(u, '@edit-0-tasks-tmp-i') },
    { soort: 'sequences', wat: 'GlobalId', anker: '@edit-0-sequences-0', edits: [{ command: 'dependency.add', params: { dependencies: [{ predecessorId: ids.t104, successorId: ids.t131, type: 'FINISH_START', lag: 2 }] } }],
      oud: u => ankerGuid(u, 'seq_@edit-0-sequences-0') },
    { soort: 'resources', wat: 'GlobalId', anker: GLOBALID, edits: [], oud: () => '1RAmjWsPoBqSfsFswNCJJX' },
    { soort: 'calendars', wat: 'GlobalId', anker: GLOBALID, edits: [], oud: () => '0tAf9Pro8HXUDjm$Q9TnIV' },
    { soort: 'baselines', wat: 'id', anker: '@edit-0-baselines-0', edits: [{ command: 'baseline.save', params: { name: 'Proefbasis' } }],
      oud: u => domeinId(u, '@edit-0-baselines-0') },
  ];

  await check('R5.4 elke objectsoort wordt na heropenen zonder GlobalId aan haar identiteit gekoppeld; een herschreven GlobalId of id in de bytes geeft over replays dezelfde fout', () => metMap(async map => {
    const ids = await bonsaiIds(map);
    for (const { soort, wat, anker, edits, oud } of soorten(ids)) {
      const label = `${soort}-${wat}`;
      const nieuw = (n: number) => (wat === 'GlobalId' ? vervanger(soort, n) : `${n}-vervangen-id-${soort}`);
      const speel = (n: number): SpeelFn => (e, poging) => speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map, vlaggen: true,
        pogingsLabel: `${label}-${poging}`, start: { soort: 'vreemd', bestand: bonsai, label: 'Bonsai', genSeed: 0, grootte: 0 }, edits: e,
        naExport: (formaat, pad, u) => {
          if (formaat !== 'ifc') return;
          const tekst = latin1(readFileSync(pad));
          const waarde = oud(u);
          assert.ok(tekst.includes(waarde), `${label}: ${waarde} staat in de export`);
          writeFileSync(pad, latin1Bytes(tekst.split(waarde).join(nieuw(n))));
        } });
      const klok = soort === 'baselines' ? metVasteKlok : <T>(actie: () => Promise<T>) => actie();
      const a = await klok(() => speel(1)(edits, 'een')), b = await klok(() => speel(2)(edits, 'twee'));
      assert.ok(a.heropenIfcOk && a.oraakel1Ifc && !a.oraakel1Ifc.ok && a.signature?.stage === 'ifc' && a.signature.orakel === 'oraakel1',
        `${label}: ${JSON.stringify(a.signature)} ${a.heropenIfcError ?? ''} ${a.editResultaten.map(r => `${r.code} ${r.error}`).join(' | ')}`);
      const regels = K.verankerdeRegels(a.oraakel1Ifc.volledig!, a, a.ankersNa.ifc);
      const regelsB = b.oraakel1Ifc ? K.verankerdeRegels(b.oraakel1Ifc.volledig!, b, b.ankersNa.ifc) : [];
      assert.ok(zelfdeSignature(a.signature, b.signature), `${label}: ${regels.filter(r => !regelsB.includes(r)).join(' | ')} //// ${regelsB.filter(r => !regels.includes(r)).join(' | ')}`);
      assert.ok(regels.some(r => r.includes(anker)), `${label}: ${regels.join(' | ')}`);
      assert.ok(!regels.some(r => r.includes(nieuw(1))), `${label}: de vervangende waarde staat niet in de vingerafdruk: ${regels.join(' | ')}`);
      if (soort === 'sequences') {
        const r = await shrink({ round: 0, start: a.start, edits, werkRoot: map, vlaggen: true, signature: a.signature! }, speel(3), { teller: 0 });
        assert.ok(r.reproductie, 'de volle replay met een andere vervangende GlobalId geeft dezelfde fout');
      }
    }
  }));

  await check('R5.4c een toewijzing heeft geen eigen GlobalId; haar willekeurige id wordt na heropenen aan haar edit- of open-identiteit gekoppeld', () => metMap(async map => {
    const ids = await bonsaiIds(map);
    const edits: EditSpec[] = [{ command: 'assignment.edit', params: { actions: [{ action: 'add', taskId: ids.t108, resourceId: ids.ploeg, unitsPerDay: 1.25 }] } }];
    const ronde = async (label: string) => {
      const heropend: string[] = [];
      const u = await speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map, vlaggen: true, pogingsLabel: label,
        start: { soort: 'vreemd', bestand: bonsai, label: 'Bonsai', genSeed: 0, grootte: 0 }, edits,
        naExport: (formaat, pad) => { if (formaat === 'ifc') writeFileSync(pad, latin1Bytes(vervangEens(latin1(readFileSync(pad)), "'1.25|UNIFORM'", "'2.5|UNIFORM'"))); },
        naHeropenen: (formaat, host) => { if (formaat === 'ifc') heropend.push(...host.app.store.getState().assignments.map(a => a.id)); } });
      return { u, namen: heropend.map(id => u.ankersNa.ifc.domein.get(id)).sort() };
    };
    const a = await ronde('een'), b = await ronde('twee');
    assert.ok(a.u.oraakel1Ifc && !a.u.oraakel1Ifc.ok && a.u.signature?.orakel === 'oraakel1', JSON.stringify(a.u.signature));
    assert.ok(zelfdeSignature(a.u.signature, b.u.signature), `${JSON.stringify(a.u.signature)} / ${JSON.stringify(b.u.signature)}`);
    assert.ok(a.namen.length >= 2 && a.namen.every(n => n !== undefined && n.startsWith('@')), `elke heropende toewijzing heeft een stabiele naam: ${a.namen.join(', ')}`);
    assert.ok(a.namen.includes('@edit-0-assignments-0'), a.namen.join(', '));
    assert.deepEqual(a.namen, b.namen);
  }));

  await check('R5.4b de koppeling gaat op id, dan op merk, dan op volgorde, per soort', () => {
    const o = (soort: K.ObjectSoort, id: string, merk?: string): K.CanonObject => ({ soort, id, merk });
    const voor = [o('sequences', 'seq-oud', 'm1'), o('sequences', 'seq-nieuw', 'm2'), o('tasks', 't1', 'mt'), o('assignments', 'a1', 'x'), o('assignments', 'a2', 'y')];
    const na = [o('assignments', 'b2', 'y'), o('sequences', 'seq-ifc-anders', 'm9'), o('sequences', 'seq-oud', 'm1'), o('tasks', 't1', 'gewijzigd'), o('assignments', 'b1', 'z')];
    assert.deepEqual([...K.koppel(voor, na)].sort(), [['b1', 'a1'], ['b2', 'a2'], ['seq-ifc-anders', 'seq-nieuw'], ['seq-oud', 'seq-oud'], ['t1', 't1']]);
  });

  await check('R6.1 een vreemd stuk op een vrijgekomen planning-id of met een dubbel id is nieuw, ook als het id in de bron bestond', () => metMap(async map => {
    const ids = await bonsaiIds(map);
    const wis: EditSpec = { command: 'task.delete', params: { ids: [ids.t108] } };
    const ronde = (label: string, mutatie?: (tekst: string) => string) => speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map,
      vlaggen: true, pogingsLabel: label, start: { soort: 'vreemd', bestand: bonsai, label: 'Bonsai', genSeed: 0, grootte: 0 }, edits: [wis],
      naExport: mutatie ? (formaat, pad) => { if (formaat === 'ifc') writeFileSync(pad, latin1Bytes(mutatie(latin1(readFileSync(pad))))); } : undefined });
    const schoon = await ronde('schoon');
    assert.ok(schoon.bewerkt && schoon.exportOk && schoon.oraakel2.vanToepassing && schoon.oraakel2.ok && schoon.signature === null, JSON.stringify(schoon.signature));
    const tekst = latin1(readFileSync(join(schoon.rondeMap, 'uit.ifc')));
    assert.equal(stukRegel(108, tekst), undefined, 'de gewiste taak #108 staat niet meer in de export');
    const wand = "#108=IFCWALL('2NieuweWandOpVrijId0001',$,'Wand op een vrij id',$,$,$,$,$,$);";
    const ingevoegd = await ronde('wand', t => vervangEens(t, '\nENDSEC;\nEND-ISO-10303-21;', `\n${wand}\nENDSEC;\nEND-ISO-10303-21;`));
    assert.ok(ingevoegd.heropenIfcOk, ingevoegd.heropenIfcError ?? '');
    assert.ok(!ingevoegd.oraakel2.ok && ingevoegd.oraakel2.diffKind === 'nieuw', ingevoegd.oraakel2.voorbeelden.join(' | '));
    assert.ok(ingevoegd.oraakel2.voorbeelden.some(v => v.startsWith('#108 (IFCWALL')), ingevoegd.oraakel2.voorbeelden.join(' | '));
    assert.equal(ingevoegd.signature?.orakel, 'oraakel2');
    const dubbel = await ronde('dubbel', t => vervangEens(t, '\nENDSEC;\nEND-ISO-10303-21;', `\n${stukRegel(61, t)!.slice(1).replace('Wand B', 'Wand C')}\nENDSEC;\nEND-ISO-10303-21;`));
    assert.ok(!dubbel.oraakel2.ok, `een tweede #61 is niet de bewaarde #61: ${dubbel.oraakel2.voorbeelden.join(' | ')}`);
  }));

  await check('R6.2 een bewerking geldt alleen als verwachte weigering bij een bekende tool, code en reden', () => metMap(async map => {
    const ids = await bonsaiIds(map);
    const V = K.isVerwachteBewerkingWeigering;
    assert.ok(V('task.move', 'CYCLE', 'circular dependency detected: a → b → a'));
    const items = (...redenen: string[]) => `Nothing was changed: ${redenen.length === 1 ? 'an item was' : `${redenen.length} items were`} refused. ${redenen.map((r, i) => `dep-${i}: ${r}`).join('; ')}`;
    assert.ok(V('dependency.add', 'VALIDATION', items("a relationship cannot connect task 'x' to itself")));
    assert.ok(V('dependency.update', 'VALIDATION', items('relationship a → b is already FS; there is nothing to change', 'relationship c → d is already SS; there is nothing to change')));
    assert.ok(!V('dependency.add', 'VALIDATION', items("a relationship cannot connect task 'x' to itself", "successor 'y' does not exist")), 'één onbekende reden tussen bekende telt');
    assert.ok(!V('task.update', 'NOT_FOUND', "task 'x' does not exist"));
    assert.ok(!V('task.move', 'NOT_FOUND', "new parent 'x' does not exist"));
    assert.ok(!V('dependency.add', 'VALIDATION', items("successor 'x' does not exist")));
    assert.ok(!V('task.add', 'VALIDATION', 'invalid arguments for task.add: tasks[0].tempId must start with tmp-'));
    assert.ok(!V('calendar.update', 'CYCLE', 'circular dependency detected: a → b'), 'een bekende reden bij een andere tool telt niet');
    assert.ok(!V('task.move', 'VALIDATION', 'iets anders'), 'een onbekende reden telt niet');
    assert.ok(!V('dependency.update', 'VALIDATION', items('no change given; give at least one of `type`, `lag`, `predecessorId`, `successorId`')), 'een lege wijziging van de generator is een fout');
    assert.ok(!V('task.move', null, null));
    const ongeldig: EditSpec = { command: 'task.add', params: { tasks: [{ tempId: 'ongeldig', name: 'Schemafout', duration: 2 }] } };
    const u = await speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map, vlaggen: true, pogingsLabel: 'schema',
      start: { soort: 'vreemd', bestand: bonsai, label: 'Bonsai', genSeed: 0, grootte: 0 }, edits: [ongeldig] });
    assert.equal(u.status, 'FAIL', `een schemafout in een bewerking is geen geslaagde ronde: ${JSON.stringify(u.editResultaten)}`);
    assert.equal(u.signature?.stage, 'bewerk-task.add');
    assert.equal(u.exportStatus, null, 'na een onverwachte weigering wordt niet geëxporteerd');
    const leeg: EditSpec = { command: 'dependency.update', params: { updates: [{ seqId: ids.seq }] } };
    const w = await speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map, vlaggen: true, pogingsLabel: 'leeg',
      start: { soort: 'vreemd', bestand: bonsai, label: 'Bonsai', genSeed: 0, grootte: 0 }, edits: [leeg] });
    assert.ok(w.status === 'FAIL' && w.signature?.diffKind === 'itemweigering', `een onbekende itemweigering is een fout: ${JSON.stringify(w.signature)} ${JSON.stringify(w.editResultaten)}`);
    for (let seed = 1; seed <= 400; seed++) {
      for (const e of K.genereerEdits({ tasks: [{ id: 't1', childIds: [] }, { id: 't2', childIds: [] }], calendar: { id: 'c' }, calendars: [], resources: [], sequences: [{ id: 's1' }], assignments: [] } as unknown as AppState, mulberry32(seed))) {
        if (e.command !== 'dependency.update') continue;
        const upd = (e.params.updates as Record<string, unknown>[])[0];
        assert.ok(Object.keys(upd).some(k => k !== 'seqId'), `seed ${seed}: de generator geeft elke relatiewijziging minstens één veld`);
      }
    }
  }));

  await check('R6.3 bij een model zonder taken maakt de generator een eerste taak, die export en heropenen in IFC en IFCX overleeft', () => metMap(async map => {
    const model = join(root, 'tests/fixtures/ifc-foreign/model-ifc4x3.ifc');
    const host = await maakHost(map);
    const pad = join(map, 'model.ifc');
    copyFileSync(model, pad);
    assert.ok((await callCommand(host, 'file.open', { path: pad })).ok);
    assert.equal(host.app.store.getState().tasks.length, 0, 'het model heeft geen taken');
    for (let seed = 1; seed <= 20; seed++) {
      const edits = K.genereerEdits(host.app.store.getState(), mulberry32(seed));
      assert.equal(edits.length, 1, `seed ${seed}`);
      assert.equal(edits[0].command, 'task.add');
      assert.ok(!('parentId' in (edits[0].params.tasks as Record<string, unknown>[])[0]), 'een taak in de wortel');
    }
    const taken: Record<string, string[]> = {};
    const u = await speelRonde({ round: 0, rng: mulberry32(7), werkRoot: map, vlaggen: true, pogingsLabel: 'model',
      start: { soort: 'vreemd', bestand: model, label: 'model-ifc4x3', genSeed: 0, grootte: 0 },
      naHeropenen: (formaat, h) => { taken[formaat] = h.app.store.getState().tasks.map(t => t.name); } });
    assert.ok(u.edits.length === 1 && u.editResultaten[0].ok && u.editResultaten[0].toegepast && u.bewerkt, JSON.stringify(u.editResultaten));
    assert.ok(u.exportOk && u.heropenIfcOk && u.ifcxOk && u.heropenIfcxOk, `${u.exportError} ${u.heropenIfcError} ${u.ifcxError} ${u.heropenIfcxError}`);
    assert.ok(u.oraakel1Ifc?.ok && u.oraakel1Ifcx?.ok && u.oraakel2.ok && u.signature === null, JSON.stringify(u.signature));
    const naam = (u.edits[0].params.tasks as { name: string }[])[0].name;
    assert.deepEqual(taken, { ifc: [naam], ifcx: [naam] });
  }));

  await check('R6.4 schrijver-JSON met een eigen sleutel __proto__ verliest die sleutel niet in de canon', () => {
    const voor = gegenereerdDomein();
    voor.customTaskTypes = [{ id: 'tt-p', name: 'Proto', color: '#123456' }];
    voor.tasks[0].customTaskTypeId = 'tt-p';
    const canon = canonDeel(voor);
    const regel = canon.split('\n').find(r => r.startsWith('#IFCPROPERTYSINGLEVALUE:_ps_tasktypes_json='))!;
    const m = /IFCTEXT\(('(?:[^']|'')*')\)/.exec(regel)!;
    const json = K.stapTekst(m[1].slice(1, -1));
    const metProto = vervangEens(canon, regel, vervangEens(regel, m[1], ifcStr(`{"__proto__":{"x":1},${json.slice(1)}`)));
    assert.ok(!oraakel1(canon, metProto).ok, 'een extra sleutel __proto__ is een andere waarde');
    const tweemaal = vervangEens(canon, regel, vervangEens(regel, m[1], ifcStr(`{"__proto__":{"x":2},${json.slice(1)}`)));
    assert.ok(!oraakel1(metProto, tweemaal).ok, 'een andere waarde onder __proto__ telt');
  });

  await check('R6.5 de CLI weigert ongeldige getallen vóór hij uitvoer reserveert, en eindigt niet met 0 na een gefaalde ronde', () => metMap(async map => {
    const draai = (args: string[]) => spawnSync(process.execPath, ['scripts/run-ts.mjs', 'scripts/testmachine-804/run.ts', ...args],
      { cwd: root, encoding: 'utf8', timeout: 300_000 });
    for (const [naam, waarde] of [['--rounds', 'oops'], ['--rounds', '0'], ['--rounds', '301'], ['--rounds', '2.5'], ['--seed', '-1'], ['--seed', '1e3'], ['--seed', '4294967296']]) {
      const uit = join(map, `ongeldig-${naam.slice(2)}-${waarde}`);
      const r = draai([...(naam === '--seed' ? ['--rounds', '1'] : ['--seed', '1']), '--flags', 'off', naam, waarde, '--out', uit]);
      assert.equal(r.status, 2, `${naam} ${waarde}: ${r.stdout}\n${r.stderr}`);
      assert.ok(r.stderr.includes('gebruik:'), r.stderr);
      assert.ok(!existsSync(uit), `${naam} ${waarde}: er is niets gereserveerd`);
    }
    const uit = join(map, 'fout');
    const geenIfc = join(map, 'geen-ifc.ifc');
    writeFileSync(geenIfc, 'dit is geen IFC-bestand\n');
    const r = draai(['--seed', '440', '--rounds', '1', '--flags', 'on', '--start', geenIfc, '--out', uit]);
    assert.equal(r.status, 1, `${r.stdout}\n${r.stderr}`);
    const faal = JSON.parse(readFileSync(join(uit, 'fail-1.json'), 'utf8')) as { signature: FaalSignature; bijlagen: string[] } & Record<string, unknown>;
    assert.deepEqual(faal.bijlagen, [], 'zonder export is er niets naast het rapport bewaard');
    assert.ok(!('replayMap' in faal), 'het rapport wijst niet naar de rondemap die de CLI weggooit');
    assert.ok(faal.signature.stage === 'open' && faal.signature.diffKind === 'toolfout' && faal.signature.message?.includes('ISO-10303-21'), JSON.stringify(faal.signature));
    const samenvatting = JSON.parse(readFileSync(join(uit, 'summary.json'), 'utf8')) as { perFlags: { on: { fail: number; onbewerkt: number } }; fails: string[] };
    assert.equal(samenvatting.perFlags.on.fail, 1);
    assert.equal(samenvatting.perFlags.on.onbewerkt, 0, 'een ronde die niet eens opende is geen onbewerkte rondgang');
    assert.deepEqual(samenvatting.fails, ['fail-1.json']);
    assert.ok(existsSync(join(uit, 'fail-1.json')) && readFileSync(join(uit, 'runs.jsonl'), 'utf8').trim().split('\n').length === 1, 'rapporten staan er vóór de exitcode');
  }));

  await check('R7.1 run.ts --seed 319 --start twee-werkplannen (ronde 0): geen bewerking op een gewiste taak, en de ronde haalt export en heropenen', () => metMap(async map => {
    const u = await speelRonde({ round: 0, rng: mulberry32((319 ^ Math.imul(1, 0x9e3779b9)) >>> 0), werkRoot: map, vlaggen: true, pogingsLabel: 'seed319',
      start: { soort: 'vreemd', bestand: tweeWerkplannen, label: 'twee-werkplannen', genSeed: 0, grootte: 0 } });
    const gewist = u.edits.filter(e => e.command === 'task.delete');
    assert.ok(gewist.length > 0, `seed 319 wist nog steeds een taak: ${JSON.stringify(u.edits)}`);
    assert.ok(u.editResultaten.every(e => !K.onverwachteWeigering(e)), JSON.stringify(u.editResultaten));
    assert.ok(u.exportOk && u.heropenIfcOk && u.ifcxOk && u.heropenIfcxOk, `${JSON.stringify(u.signature)} ${u.exportError} ${u.heropenIfcError}`);
  }));

  await check('R7.2 de generator raakt in een ronde nooit een taak, relatie of toewijzing die een eerdere bewerking al weghaalde, en maakt geen dubbele relatie', () => metMap(async map => {
    const bestanden = [tweeWerkplannen, bonsai, latin1MetWerkweek, metWerkweek('crlf-commentaar.ifc'),
      join(root, 'tests/fixtures/ifc-foreign/council/r5sol-parallelle-relaties.ifc')];
    let rondes = 0, bewerkingen = 0, wissen = 0;
    const fouten: string[] = [];
    for (const bestand of bestanden) {
      for (let seed = 1; seed <= 60; seed++) {
        const host = await maakHost(map);
        const pad = join(map, `r72-${seed}-${bestand.split('/').pop()}`);
        copyFileSync(bestand, pad);
        assert.ok((await callCommand(host, 'file.open', { path: pad })).ok);
        const edits = K.genereerEdits(host.app.store.getState(), mulberry32(seed));
        rondes++;
        for (const edit of edits) {
          const r = await callCommand(host, edit.command, losEditArgs(edit, host.app.store.getState()));
          bewerkingen++;
          if (edit.command === 'task.delete' && r.ok) wissen++;
          const redenen = r.ok ? [] : [r.error ?? ''];
          for (const reden of redenen.filter(x => /does not exist|would create a duplicate of relationship/.test(x))) fouten.push(`${bestand.split('/').pop()} seed ${seed} ${edit.command}: ${reden}`);
        }
        rmSync(pad, { force: true });
      }
    }
    assert.deepEqual(fouten, [], `${fouten.length} bewerkingen op iets dat al weg was`);
    assert.ok(rondes === 300 && wissen > 10 && bewerkingen > 600, `${rondes} rondes, ${bewerkingen} bewerkingen, ${wissen} keer gewist`);
  }));

  await check('R7.3 een toegepaste bewerking telt als bewerkt, ook als een latere bewerking onverwacht geweigerd wordt', () => metMap(async map => {
    const ids = await bonsaiIds(map);
    const u = await speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map, vlaggen: true, pogingsLabel: 'half',
      start: { soort: 'vreemd', bestand: bonsai, label: 'Bonsai', genSeed: 0, grootte: 0 },
      edits: [
        { command: 'task.update', params: { updates: [{ id: ids.t108, fields: { name: 'Wand B hernoemd' } }] } },
        { command: 'task.add', params: { tasks: [{ tempId: 'ongeldig', name: 'Schemafout', duration: 2 }] } },
      ] });
    assert.equal(u.status, 'FAIL');
    assert.ok(u.editResultaten[0].toegepast, JSON.stringify(u.editResultaten));
    assert.equal(u.bewerkt, true, 'de eerste bewerking is toegepast');
  }));

  await check('R7.4 een optie zonder waarde is een gebruiksfout vóór er uitvoer wordt gereserveerd', () => metMap(async map => {
    const draai = (args: string[]) => spawnSync(process.execPath, ['scripts/run-ts.mjs', 'scripts/testmachine-804/run.ts', ...args],
      { cwd: root, encoding: 'utf8', timeout: 300_000 });
    const gevallen: [string, string[]][] = [
      ['rounds-laatste', ['--seed', '1', '--flags', 'off', '--out', join(map, 'a'), '--rounds']],
      ['seed-laatste', ['--rounds', '1', '--flags', 'off', '--out', join(map, 'b'), '--seed']],
      ['flags-laatste', ['--seed', '1', '--rounds', '1', '--out', join(map, 'c'), '--flags']],
      ['seed-zonder-waarde', ['--seed', '--rounds', '1', '--flags', 'off', '--out', join(map, 'd')]],
      ['start-laatste', ['--seed', '1', '--rounds', '1', '--flags', 'off', '--out', join(map, 'e'), '--start']],
    ];
    for (const [naam, args] of gevallen) {
      const r = draai(args);
      assert.equal(r.status, 2, `${naam}: ${r.stdout}\n${r.stderr}`);
      assert.ok(r.stderr.includes('zonder waarde') && r.stderr.includes('gebruik:'), `${naam}: ${r.stderr}`);
    }
    assert.deepEqual(readdirSync(map), [], 'er is niets gereserveerd');
  }));

  await check('R7.5 CI-ronde seed 201 ronde 12 (r5sol-parallelle-relaties, vlaggen uit): geen typewijziging die een parallelle relatie verdubbelt', () => metMap(async map => {
    const rng = mulberry32((201 ^ Math.imul(12 + 1, 0x9e3779b9)) >>> 0);
    const start = K.kiesStart(rng);
    assert.ok(start.label.endsWith('r5sol-parallelle-relaties.ifc'), start.label);
    const u = await speelRonde({ round: 12, rng, start, werkRoot: map, vlaggen: false, pogingsLabel: 'r75' });
    assert.ok(u.edits.some(e => e.command === 'dependency.update'), JSON.stringify(u.edits));
    assert.ok(u.status === 'ok' && u.signature === null, `${JSON.stringify(u.signature)} ${JSON.stringify(u.editResultaten)}`);
  }));

  await check('R8.1 een uitvoercontrole van de merge (uitvoer-controle) is een FAIL met signature, en de IFCX-controle loopt door', () => metMap(async map => {
    const bytes = new Uint8Array(readFileSync(bonsai));
    const kopie = latin1Bytes(vervangEens(latin1(bytes), "#30=IFCWALL('1aALy$zGOcIqnTsDxwVNtC'", "#30=IFCWALL('1aALy$zGOcIqnTsDxwVNtX'"));
    const index = scanStep(bytes);
    const controle = validateMergeOutput(index, classify(index), bytes, kopie);
    assert.ok(controle.problems.some(p => p.includes('#30')), `de echte mergecontrole ziet de gewijzigde wand: ${controle.problems.join(' | ')}`);
    const fout = new MergeNeedsPhase2Error(controle.problems.map(detail => ({ kind: 'uitvoer-controle' as const, detail })));
    const voor = 'IFC export refused (';
    const na = '): the building model or data from other programs would not be fully preserved. Undo the last change or export the schedule to another format.';
    const exportBron = readFileSync(join(root, 'src/commands/files.ts'), 'utf8');
    assert.ok(exportBron.includes("`IFC export refused (${error.message}): the building model or data from other programs would not be fully preserved. ` +\n          'Undo the last change or export the schedule to another format.'"), 'de tekst van de exporttool');
    const melding = (soorten: string) => `${voor}${soorten}${na}`;
    assert.ok(!K.isVerwachteExportWeigering('VALIDATION', melding(fout.message)), melding(fout.message));
    assert.ok(K.isVerwachteExportWeigering('VALIDATION', melding('merge-needs-phase2: vreemde-herkomst (19), niet-gedragen (2)')));
    for (const soort of ['eigen-uitvoer', 'open-stappen-ontbreken', 'planning-na-openen', 'ongewijzigd-getal', 'nieuwe-pset', 'onbekende-soort']) {
      assert.ok(!K.isVerwachteExportWeigering('VALIDATION', melding(`merge-needs-phase2: niet-gedragen (1), ${soort} (1)`)), soort);
    }
    const ids = await bonsaiIds(map);
    const u = await speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map, vlaggen: true, pogingsLabel: 'uitvoercontrole',
      start: { soort: 'vreemd', bestand: bonsai, label: 'Bonsai', genSeed: 0, grootte: 0 },
      edits: [{ command: 'task.update', params: { updates: [{ id: ids.t108, fields: { name: 'Wand B hernoemd' } }] } }],
      voorExport: host => {
        const echt = host.handleMessage;
        host.handleMessage = async (body, ctx) => {
          const raw = await echt(body, ctx);
          const vraag = JSON.parse(body) as { params?: { arguments?: { commands?: { command?: string }[] } } };
          if (!raw || vraag.params?.arguments?.commands?.[0]?.command !== 'file.export') return raw;
          const antwoord = JSON.parse(raw) as { result: { structuredContent: Record<string, unknown>; content: { text: string }[]; isError?: boolean } };
          antwoord.result.structuredContent = {
            ok: false, code: 'VALIDATION', error: melding(fout.message),
            results: [{ command: 'file.export', ok: false, code: 'VALIDATION', error: melding(fout.message) }],
          };
          antwoord.result.content = [{ text: melding(fout.message) }];
          antwoord.result.isError = true;
          return JSON.stringify(antwoord);
        };
      } });
    assert.equal(u.status, 'FAIL', JSON.stringify(u.signature));
    assert.equal(u.exportStatus, 'fout');
    assert.ok(u.signature?.stage === 'export-ifc' && u.signature.code === 'VALIDATION', JSON.stringify(u.signature));
    assert.ok(u.ifcxOk && u.heropenIfcxOk && u.oraakel1Ifcx?.ok, `de IFCX-controle liep: ${u.ifcxError} ${u.heropenIfcxError}`);
  }));

  await check('R8.2 een COST-resource krijgt bij toewijzen costAmount en geen unitsPerDay; de echte tool neemt het aan (twee-werkplannen, seed 36)', () => metMap(async map => {
    const host = await maakHost(map);
    const pad = join(map, 'kosten.ifc');
    copyFileSync(tweeWerkplannen, pad);
    assert.ok((await callCommand(host, 'file.open', { path: pad })).ok);
    const maak = await callCommand(host, 'resource.edit', { actions: [{ action: 'create', tempId: 'tmp-kosten', name: 'Leges', type: 'COST' }] });
    assert.ok(maak.ok, `${maak.error}`);
    const kosten = host.app.store.getState().resources.find(r => r.type === 'COST')!;
    const edits = K.genereerEdits(host.app.store.getState(), mulberry32(36));
    const acties = edits.flatMap(e => e.command === 'assignment.edit' ? e.params.actions as Record<string, unknown>[] : []);
    const actie = acties.find(a => a.action === 'add' && a.resourceId === kosten.id);
    assert.ok(actie, `seed 36 kiest de COST-resource: ${JSON.stringify(edits)}`);
    assert.ok(typeof actie.costAmount === 'number' && !('unitsPerDay' in actie), JSON.stringify(actie));
    for (const edit of edits) {
      const r = await callCommand(host, edit.command, losEditArgs(edit, host.app.store.getState()));
      assert.ok(!K.onverwachteWeigering({ command: edit.command, ok: r.ok, code: r.code, error: r.error }), `${edit.command}: ${r.error}`);
    }
    assert.ok(host.app.store.getState().assignments.some(a => a.resourceId === kosten.id), 'de kostentoewijzing staat erin');
  }));

  await check('R8.3 een vreemd stuk dat over een sectiegrens van DATA verhuist, is een volgordefout', () => metMap(async map => {
    const tekst = latin1(readFileSync(bonsai));
    const r30 = stukRegel(30, tekst)!;
    const grens = '\nENDSEC;\nDATA;';
    const bronPad = join(map, 'twee-secties.ifc');
    writeFileSync(bronPad, latin1Bytes(vervangEens(tekst, r30, `${r30}${grens}`)));
    const b = bronVan(bronPad);
    assert.ok(oraakel2(b, b.bytes).ok, 'dezelfde bytes zijn in orde');
    const verhuisd = latin1Bytes(vervangEens(tekst, r30, `${grens}${r30}`));
    const res = oraakel2(b, verhuisd);
    assert.ok(!res.ok && res.diffKind === 'volgorde', `${res.diffKind}: ${res.voorbeelden.join(' | ')}`);
    assert.ok(res.voorbeelden.some(v => v.includes('#30') && v.includes('stuk')), res.voorbeelden.join(' | '));
  }));

  const weigerExport = (melding: string): NonNullable<K.SpeelOpties['voorExport']> => host => {
    const echt = host.handleMessage;
    host.handleMessage = async (body, ctx) => {
      const raw = await echt(body, ctx);
      const vraag = JSON.parse(body) as { params?: { arguments?: { commands?: { command?: string }[] } } };
      if (!raw || vraag.params?.arguments?.commands?.[0]?.command !== 'file.export') return raw;
      const antwoord = JSON.parse(raw) as { result: { structuredContent: Record<string, unknown>; content: { text: string }[]; isError?: boolean } };
      antwoord.result.structuredContent = {
        ok: false, code: 'VALIDATION', error: melding,
        results: [{ command: 'file.export', ok: false, code: 'VALIDATION', error: melding }],
      };
      antwoord.result.content = [{ text: melding }];
      antwoord.result.isError = true;
      return JSON.stringify(antwoord);
    };
  };
  const exportMelding = (soorten: string) => `IFC export refused (${soorten}): the building model or data from other programs would not be fully preserved. Undo the last change or export the schedule to another format.`;

  await check('R9.1 een ronde die faalt op een exportweigering wordt niet gekrompen: originele bewerkingen en uitvoer blijven, het faalrapport zegt waarom', async () => {
    const wand = new MergeNeedsPhase2Error([{ kind: 'uitvoer-controle', detail: 'stuk #30 (IFCWALL) is anders dan in de bron' }]);
    const verwijzing = new MergeNeedsPhase2Error([{ kind: 'uitvoer-controle', detail: '#900 wijst naar #901, dat niet in de uitvoer staat' }]);
    assert.equal(wand.message, verwijzing.message, 'twee verschillende uitvoerfouten geven dezelfde melding');
    const metExportFout = (melding: string, map: string) => {
      const u = leegUitkomst();
      u.openOk = true;
      u.rondeMap = map;
      u.exportOk = false;
      u.exportStatus = 'fout';
      u.exportCode = 'VALIDATION';
      u.exportError = exportMelding(melding);
      u.signature = signatureVan(u);
      return u;
    };
    const a = metExportFout(wand.message, '/ronde/hoofd');
    const b = metExportFout(verwijzing.message, '/ronde/k3');
    assert.ok(a.signature && zelfdeSignature(a.signature, b.signature), 'de shrinker kan ze niet uit elkaar houden');
    const edits: EditSpec[] = [
      { command: 'task.update', params: { updates: [{ id: 'a', fields: { name: 'A' } }] } },
      { command: 'task.update', params: { updates: [{ id: 'b', fields: { name: 'B' } }] } },
    ];
    a.edits = edits;
    let replays = 0;
    const speel: SpeelFn = async sub => { replays++; const u = metExportFout(verwijzing.message, `/ronde/k${replays}`); u.edits = sub; return u; };
    const r = await shrink({ round: 0, start: a.start, edits, werkRoot: '', vlaggen: true, signature: a.signature, uitkomst: a }, speel, { teller: 0 });
    assert.equal(replays, 0, 'geen enkele herhaling');
    assert.ok(r.overgeslagen && r.overgeslagen.includes('merge-needs-phase2'), String(r.overgeslagen));
    assert.equal(r.edits, edits);
    assert.equal(r.reproductie, null);
    assert.equal(K.faalMap(a, r), '/ronde/hoofd');
    const rapport = K.faalRapport({ nummer: 1, seed: 1, round: 0, vlaggen: true, start: a.start, uitkomst: a, gekrompen: r, pogingen: 0, bijlagen: ['fail-1.ifc'] });
    assert.deepEqual(rapport.krimpen, { overgeslagen: true, reden: r.overgeslagen });
    assert.deepEqual(rapport.editsMinimaal, edits);
    assert.deepEqual(rapport.bijlagen, ['fail-1.ifc']);
    assert.ok(!('replayMap' in rapport), 'geen pad naar de rondemap die de CLI weggooit');
    assert.equal(rapport.exportError, a.exportError);
    const anders = metExportFout('', '/ronde/hoofd');
    anders.exportCode = 'INTERNAL';
    anders.exportError = 'Writing to <ronde>/uit.ifc failed: disk vol';
    anders.signature = signatureVan(anders);
    assert.equal(K.krimpOvergeslagen(anders.signature!), null, 'een andere exportfout krimpt gewoon');
    const gewoon = await shrink({ round: 0, start: a.start, edits, werkRoot: '', vlaggen: true, signature: anders.signature!, uitkomst: anders },
      async sub => { const u = metExportFout('', '/x'); u.edits = sub; if (!sub.some(e => JSON.stringify(e.params).includes('"B"'))) { u.exportOk = true; u.exportStatus = 'geschreven'; u.exportCode = null; u.exportError = null; } else { u.exportCode = 'INTERNAL'; u.exportError = anders.exportError; } u.signature = signatureVan(u); return u; }, { teller: 0 });
    assert.ok(gewoon.edits.length === 1 && gewoon.edits[0] === edits[1] && gewoon.overgeslagen === null && gewoon.reproductie === true, JSON.stringify(gewoon.edits));
    assert.deepEqual(K.faalRapport({ nummer: 2, seed: 1, round: 0, vlaggen: true, start: a.start, uitkomst: anders, gekrompen: gewoon, pogingen: 0, bijlagen: [] }).krimpen, { overgeslagen: false });
  });

  await check('R9.2 de signature van een IFC-exportfout staat vast vóór de IFCX-controle; een IFCX-fout blijft in de velden', () => metMap(async map => {
    const ids = await bonsaiIds(map);
    const fout = new MergeNeedsPhase2Error([{ kind: 'uitvoer-controle', detail: 'stuk #30 (IFCWALL) is anders dan in de bron' }]);
    const u = await speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map, vlaggen: true, pogingsLabel: 'ifcx-gooit',
      start: { soort: 'vreemd', bestand: bonsai, label: 'Bonsai', genSeed: 0, grootte: 0 },
      edits: [{ command: 'task.update', params: { updates: [{ id: ids.t108, fields: { name: 'Wand B hernoemd' } }] } }],
      voorExport: weigerExport(exportMelding(fout.message)),
      foutInjectie: fase => (fase === 'ifcx-schrijfinvoer' ? new Error('IFCX gooit hier') : null) });
    assert.equal(u.status, 'FAIL');
    assert.ok(u.signature?.stage === 'export-ifc' && u.signature.code === 'VALIDATION' && u.signature.message?.includes('uitvoer-controle'), JSON.stringify(u.signature));
    assert.ok(u.ifcxError?.includes('IFCX gooit hier') && !u.ifcxOk, `IFCX-fout in de velden: ${u.ifcxError}`);
    assert.equal(K.krimpOvergeslagen(u.signature!) !== null, true);
  }));

  await check('R10.1 het faalrapport noemt de bestanden die er echt naast staan, niet de rondemap die de CLI weggooit', () => metMap(async map => {
    const uit = join(map, 'uit'), ronde = join(map, 'ronde');
    mkdirSync(uit);
    mkdirSync(ronde);
    writeFileSync(join(ronde, 'uit.ifc'), 'EXPORT');
    const u = leegUitkomst();
    u.rondeMap = ronde;
    u.openOk = true;
    u.exportOk = true;
    u.exportStatus = 'geschreven';
    u.heropenIfcOk = false;
    u.heropenIfcError = 'heropenen faalde';
    u.signature = signatureVan(u);
    const gekrompen: K.KrimpUitkomst = { edits: [], uitkomst: u, map: ronde, reproductie: false, origineel: u, overgeslagen: null };
    const nummer = A.bewaarFaal(uit, (n, bijlagen) => JSON.stringify(K.faalRapport({ nummer: n, seed: 1, round: 0, vlaggen: true, start: u.start, uitkomst: u, gekrompen, pogingen: 1, bijlagen })), [
      { bron: join(K.faalMap(u, gekrompen), 'uit.ifc'), extensie: 'ifc' },
      { bron: join(K.faalMap(u, gekrompen), 'uit.ifcx'), extensie: 'ifcx' },
    ], []);
    rmSync(ronde, { recursive: true, force: true });
    const rapport = JSON.parse(readFileSync(join(uit, `fail-${nummer}.json`), 'utf8')) as { bijlagen: string[] } & Record<string, unknown>;
    assert.deepEqual(rapport.bijlagen, [`fail-${nummer}.ifc`], 'alleen de kopie die er is; de IFCX bestond niet');
    assert.ok(!('replayMap' in rapport), JSON.stringify(Object.keys(rapport)));
    assert.ok(!JSON.stringify(rapport).includes(ronde), 'geen verwijzing naar de weggegooide rondemap');
    for (const naam of rapport.bijlagen) assert.equal(readFileSync(join(uit, naam), 'utf8'), 'EXPORT');
    assert.deepEqual(readdirSync(uit).sort(), [`fail-${nummer}.ifc`, `fail-${nummer}.json`]);
  }));

  const bronUit = (tekst: string): BronKern => {
    const bytes = latin1Bytes(tekst);
    return { bytes, classes: classify(scanStep(bytes)).classes };
  };

  await check('R12.1 orakel 2 vergelijkt alle aanhechtingen van elk vreemd stuk: losmaken, extra aanhechten en sjabloonleden, los van STEP-ids', () => metMap(async map => {
    const pad = join(root, 'tests/fixtures/ifc-foreign/council/r5sol-onbekende-property.ifc');
    const b = bronVan(pad);
    const tekst = latin1(b.bytes);
    const leden = '(#47,#48,#49,#50,#906));';
    assert.ok(tekst.includes(`'OPS_Calendar',$,${leden}`) && tekst.includes("#906=IFCPROPERTYSINGLEVALUE('VendorSecretNote'"));
    const gelijk = oraakel2(b, b.bytes);
    assert.ok(gelijk.ok && gelijk.losgemaakt === 0 && gelijk.aangehecht === 0, gelijk.voorbeelden.join(' | '));
    const los = oraakel2(b, latin1Bytes(vervangEens(tekst, leden, '(#47,#48,#49,#50));')));
    assert.ok(!los.ok && los.diffKind === 'losgemaakt' && los.losgemaakt === 2 && los.aangehecht === 0, `${los.diffKind} ${los.voorbeelden.join(' | ')}`);
    assert.equal(los.ontbrekend + los.gewijzigd + los.nieuw + los.volgorde + los.nietEntiteit, 0, 'alleen de aanhechting is anders; #906 zelf is bytegelijk');
    assert.ok(los.signatuur.some(r => r.startsWith('losgemaakt IFCPROPERTYSINGLEVALUE') && r.includes('IFCPROPERTYSET@4>G|IFCPROPERTYSET|qL5XmPUFgdlJ6X9$WtAtOZ')), los.signatuur.join(' | '));
    const projectLeden = "'OPS_ProjectSettings',$,(#60,#61,#62,#63,#64));";
    const erbij = oraakel2(b, latin1Bytes(vervangEens(tekst, projectLeden, "'OPS_ProjectSettings',$,(#60,#61,#62,#63,#64,#906));")));
    assert.ok(!erbij.ok && erbij.diffKind === 'aangehecht' && erbij.aangehecht === 2 && erbij.losgemaakt === 0, `extra aanhechting aan OPS_ProjectSettings: ${erbij.diffKind} ${erbij.voorbeelden.join(' | ')}`);
    assert.ok(erbij.signatuur.some(r => r.includes('G|IFCPROPERTYSET|e5a3ArlP$tNZvpDF1ZK5n5')), erbij.signatuur.join(' | '));
    const eigenaar = "#52=IFCRELDEFINESBYPROPERTIES('bXh12hy$qvOdOP_VbbYntl',#6,$,$,(#46),#51);";
    assert.ok(tekst.includes(eigenaar));
    const tweeEigenaars = oraakel2(b, latin1Bytes(vervangEens(tekst, eigenaar, eigenaar.replace('(#46)', '(#46,#57)'))));
    assert.ok(!tweeEigenaars.ok && tweeEigenaars.losgemaakt === 0 && tweeEigenaars.aangehecht === 4 && tweeEigenaars.ontbrekend + tweeEigenaars.gewijzigd === 0,
      `een eigenaar erbij (taak #57), property en setlidmaatschap intact: ${tweeEigenaars.voorbeelden.join(' | ')}`);
    assert.ok(tweeEigenaars.signatuur.some(r => r === "aangehecht IFCRELDEFINESBYPROPERTIES 'bXh12hy$qvOdOP_VbbYntl' naar@4:G|IFCTASK|urgPb5NfMvjfZ9SFNfwJQl bron=0 uitvoer=1"), tweeEigenaars.signatuur.join(' | '));
    assert.deepEqual(tweeEigenaars.signatuur.filter(r => r.startsWith('aangehecht ') && !r.includes('naar@4:G|IFCTASK|')).map(r => r.split(' ')[1]), ['IFCPERSON', 'IFCPERSON', 'IFCPERSON'],
      'de relatie met twee eigenaren is in de uitvoer vreemd, dus is de persoon van haar owner history nu ook via haar en haar pset gebonden');
    const andereEigenaar = oraakel2(b, latin1Bytes(vervangEens(tekst, eigenaar, eigenaar.replace('(#46)', '(#57)'))));
    assert.ok(!andereEigenaar.ok && andereEigenaar.losgemaakt === 1 && andereEigenaar.aangehecht === 4, `de eigenaar vervangen door taak #57: ${andereEigenaar.voorbeelden.join(' | ')}`);
    assert.deepEqual(andereEigenaar.signatuur.filter(r => r.startsWith('aangehecht ') && !r.includes('naar@4:G|IFCTASK|')).map(r => r.split(' ')[1]), ['IFCPERSON', 'IFCPERSON', 'IFCPERSON'],
      'een kalenderpset aan een taak is in de uitvoer vreemd, dus is de persoon van haar owner history nu ook via haar en haar pset gebonden');
    assert.ok(andereEigenaar.signatuur.some(r => r === "losgemaakt IFCRELDEFINESBYPROPERTIES 'bXh12hy$qvOdOP_VbbYntl' naar@4:G|IFCWORKCALENDAR|_HlbW$VPl1Yxnv_nBDbFBd bron=1 uitvoer=0"), andereEigenaar.signatuur.join(' | '));
    const andereSet = oraakel2(b, latin1Bytes(vervangEens(tekst, "#51=IFCPROPERTYSET('qL5XmPUFgdlJ6X9$WtAtOZ'", "#51=IFCPROPERTYSET('0anderePsetGlobalId000'")));
    assert.equal(andereSet.losgemaakt, 3, 'een set met een andere GlobalId is niet dezelfde set');
    const hernummerd = vervangEens(vervangEens(tekst, '#51=IFCPROPERTYSET(', '#5100=IFCPROPERTYSET('), ',(#46),#51);', ',(#46),#5100);');
    const zonderIds = oraakel2(b, latin1Bytes(hernummerd));
    assert.equal(zonderIds.losgemaakt + zonderIds.aangehecht, 0, `een nieuw STEP-id voor de set verandert niets: ${zonderIds.voorbeelden.join(' | ')}`);
    assert.equal(oraakel2(b, latin1Bytes(vervangEens(hernummerd, leden, '(#47,#48,#49,#50));'))).losgemaakt, 2);
    assert.equal(oraakel2(b, latin1Bytes(vervangEens(tekst, leden, '(#47,#48,#49,#50));')), new Set([46])).losgemaakt, 0, 'een gewiste eigenaar houdt geen aanhechting');

    const sjablonen = latin1(readFileSync(join(root, 'tests/fixtures/ifc-foreign/council/r8sol-lege-structuurmeta-met-templates.ifc')));
    const metVreemd = vervangEens(vervangEens(sjablonen, "'OPS_CustomFields',$,.PSET_OCCURRENCEDRIVEN.,'IfcTask',(#578));", "'OPS_CustomFields',$,.PSET_OCCURRENCEDRIVEN.,'IfcTask',(#578,#9000));"),
      '\nENDSEC;\nEND-ISO', "\n#9000=IFCSIMPLEPROPERTYTEMPLATE('3vreemdSjabloon0000000',#6,'VendorTemplateNote',$,.P_BOUNDEDVALUE.,'IfcText',$,$,$,$,$,$);\nENDSEC;\nEND-ISO");
    const sb = bronUit(metVreemd);
    const si = scanStep(sb.bytes);
    assert.ok(sb.classes[si.chunkOf('9000')] >= 2, `het toegevoegde sjabloon is vreemd: rij ${si.chunkOf('9000')} klasse ${sb.classes[si.chunkOf('9000')]}`);
    assert.ok(oraakel2(sb, sb.bytes).ok);
    const zonderLid = oraakel2(sb, latin1Bytes(vervangEens(metVreemd, "'IfcTask',(#578,#9000));", "'IfcTask',(#578));")));
    assert.ok(!zonderLid.ok && zonderLid.losgemaakt >= 1 && zonderLid.aangehecht === 0 && zonderLid.ontbrekend + zonderLid.gewijzigd === 0, `sjabloonlid weg, sjabloon zelf intact: ${zonderLid.diffKind} ${zonderLid.voorbeelden.join(' | ')}`);

    const taak: EditSpec = { command: 'task.update', params: { updates: [{ id: 'task-ifc-urgPb5NfMvjfZ9SFNfwJQl', fields: { name: 'Externe bronactiviteit hernoemd' } }] } };
    const u = await speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map, vlaggen: true, pogingsLabel: 'r12',
      start: { soort: 'vreemd', bestand: pad, label: 'onbekende-property', genSeed: 0, grootte: 0 }, edits: [taak] });
    assert.ok(u.editResultaten[0]?.ok && u.exportStatus === 'geschreven' && u.heropenIfcOk && u.oraakel2?.vanToepassing,
      `export, heropenen en orakel 2 liepen: ${JSON.stringify({ edit: u.editResultaten[0], export: u.exportStatus, fout: u.exportError, heropen: u.heropenIfcOk, o2: u.oraakel2?.vanToepassing })}`);
    assert.ok(u.oraakel2.ok && u.oraakel2.losgemaakt + u.oraakel2.aangehecht === 0, `de echte rondgang houdt VendorSecretNote aan de kalender: ${u.oraakel2.voorbeelden.join(' | ')}`);
    const echt = latin1(readFileSync(join(u.rondeMap, 'uit.ifc')));
    const relRegel = /^#\d+=IFCRELDEFINESBYPROPERTIES\('bXh12hy\$qvOdOP_VbbYntl',[^\n]*$/m.exec(echt)?.[0];
    const taakId = /^#(\d+)=IFCTASK\('urgPb5NfMvjfZ9SFNfwJQl'/m.exec(echt)?.[1];
    const kalId = /^#(\d+)=IFCWORKCALENDAR\('_HlbW\$VPl1Yxnv_nBDbFBd'/m.exec(echt)?.[1];
    assert.ok(relRegel && taakId && kalId && relRegel.includes(`(#${kalId})`), `de geëxporteerde #52: ${relRegel}`);
    for (const [wat, lijst] of [['erbij', `(#${kalId},#${taakId})`], ['vervangen', `(#${taakId})`]] as const) {
      const na = oraakel2(b, latin1Bytes(vervangEens(echt, relRegel, relRegel.replace(`(#${kalId})`, lijst))));
      assert.ok(!na.ok && na.aangehecht === 1 && na.losgemaakt === (wat === 'erbij' ? 0 : 1), `na een echte export, eigenaar ${wat}: ${na.diffKind} ${na.voorbeelden.join(' | ')}`);
    }

    const dubbel = metWerkweek('dubbele-globalids.ifc');
    const tweeling = await speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map, vlaggen: true, pogingsLabel: 'r12-dubbel',
      start: { soort: 'vreemd', bestand: dubbel, label: 'dubbele-globalids', genSeed: 0, grootte: 0 },
      edits: [{ command: 'task.delete', params: { ids: ['task-ifc-22icVZXFsEZ1Ius5rjnii6'] } }] });
    assert.ok(tweeling.editResultaten[0]?.ok && tweeling.exportStatus === 'geschreven' && tweeling.oraakel2?.vanToepassing, JSON.stringify(tweeling.editResultaten));
    assert.equal(tweeling.oraakel2.losgemaakt + tweeling.oraakel2.aangehecht, 0, `wissen van één van twee taken met dezelfde GlobalId (seed 102 ronde 49): ${tweeling.oraakel2.voorbeelden.join(' | ')}`);

    assert.ok(K.isOnbewerkteRondgang(u) === false, 'een bewerkte ronde is geen onbewerkte rondgang');
    const nooitGeopend = leegUitkomst();
    assert.equal(K.isOnbewerkteRondgang(nooitGeopend), false, 'zonder heropen-controle geen onbewerkte rondgang');
    assert.equal(K.isOnbewerkteRondgang({ ...nooitGeopend, heropenIfcOk: true }), true);
    assert.equal(K.isOnbewerkteRondgang({ ...nooitGeopend, heropenIfcOk: true, bewerkt: true }), false);
  }));

  await check('R12.2 een echte rondgang zonder bewerking van elk ifc-foreign-fixture geeft orakel 2 nul aanhechtingsverschillen', () => metMap(async map => {
    const bevindingen: string[] = [];
    let gecontroleerd = 0, gespeeld = 0;
    for (const bestand of K.lijstIfc(join(root, 'tests/fixtures/ifc-foreign'))) {
      const u = await speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map, vlaggen: true, pogingsLabel: `r12-${gespeeld++}`,
        start: { soort: 'vreemd', bestand, label: bestand, genSeed: 0, grootte: 0 }, edits: [] });
      if (!u.oraakel2?.vanToepassing) continue;
      gecontroleerd++;
      if (u.oraakel2.losgemaakt + u.oraakel2.aangehecht > 0) bevindingen.push(`${bestand.slice(root.length + 1)}: ${u.oraakel2.voorbeelden.join(' | ')}`);
    }
    assert.deepEqual(bevindingen, []);
    assert.ok(gecontroleerd >= 20, `orakel 2 liep op ${gecontroleerd} fixtures`);
  }));

  await check('R13.2 orakel 2 volgt een keten zonder GlobalId tot het eerste IfcRoot-anker, ook door een kring', () => {
    const pad = join(root, 'tests/fixtures/ifc-foreign/council/r5sol-onbekende-property.ifc');
    const r5 = latin1(readFileSync(pad));
    const tekst = vervangEens(vervangEens(r5, '(#47,#48,#49,#50,#906));', '(#47,#48,#49,#50,#907));'),
      '\nENDSEC;\nEND-ISO', "\n#907=IFCCOMPLEXPROPERTY('VendorGroep',$,'Leverancier',(#906));\nENDSEC;\nEND-ISO");
    const b = bronUit(tekst);
    const si = scanStep(b.bytes);
    assert.equal(K.rootGlobalId(si, si.chunkOf('907')), '', 'een naam op de eerste plek is geen GlobalId');
    assert.equal(K.rootGlobalId(si, si.chunkOf('51')), 'qL5XmPUFgdlJ6X9$WtAtOZ');
    assert.ok(oraakel2(b, b.bytes).ok);
    const verhuisd = oraakel2(b, latin1Bytes(vervangEens(vervangEens(tekst, '(#47,#48,#49,#50,#907));', '(#47,#48,#49,#50));'), '(#60,#61,#62,#63,#64)', '(#60,#61,#62,#63,#64,#907)')));
    assert.ok(!verhuisd.ok && verhuisd.ontbrekend + verhuisd.gewijzigd === 0, verhuisd.voorbeelden.join(' | '));
    assert.ok(verhuisd.signatuur.some(r => r.startsWith("losgemaakt IFCPROPERTYSINGLEVALUE 'VendorSecretNote'") && r.includes('IFCCOMPLEXPROPERTY@3>IFCPROPERTYSET@4>G|IFCPROPERTYSET|qL5XmPUFgdlJ6X9$WtAtOZ')), verhuisd.signatuur.join(' | '));
    assert.ok(verhuisd.signatuur.some(r => r.startsWith("aangehecht IFCPROPERTYSINGLEVALUE 'VendorSecretNote'") && r.includes('IFCCOMPLEXPROPERTY@3>IFCPROPERTYSET@4>G|IFCPROPERTYSET|e5a3ArlP$tNZvpDF1ZK5n5')), verhuisd.signatuur.join(' | '));
    const eigenaar = oraakel2(b, latin1Bytes(vervangEens(tekst, ',(#46),#51);', ',(#46,#57),#51);')));
    assert.ok(!eigenaar.ok && eigenaar.signatuur.some(r => r === "aangehecht IFCRELDEFINESBYPROPERTIES 'bXh12hy$qvOdOP_VbbYntl' naar@4:G|IFCTASK|urgPb5NfMvjfZ9SFNfwJQl bron=0 uitvoer=1"), eigenaar.signatuur.join(' | '));
    const kring = vervangEens(vervangEens(tekst, "'Leverancier',(#906));", "'Leverancier',(#906,#908));"),
      '\nENDSEC;\nEND-ISO', "\n#908=IFCCOMPLEXPROPERTY('VendorRing',$,'Leverancier',(#907,#909));\n#909=IFCPROPERTYSINGLEVALUE('VendorRingNote',$,IFCTEXT('ring'),$);\nENDSEC;\nEND-ISO");
    const kb = bronUit(kring);
    assert.ok(oraakel2(kb, kb.bytes).ok, 'een kring van verwijzingen zonder GlobalId eindigt');
    const kringWeg = oraakel2(kb, latin1Bytes(vervangEens(kring, '(#47,#48,#49,#50,#907));', '(#47,#48,#49,#50));')));
    assert.ok(!kringWeg.ok && kringWeg.signatuur.some(r => r.startsWith("losgemaakt IFCCOMPLEXPROPERTY 'VendorRing'")), kringWeg.signatuur.join(' | '));
    assert.ok(kringWeg.signatuur.some(r => r.startsWith("losgemaakt IFCPROPERTYSINGLEVALUE 'VendorRingNote'") && r.includes('IFCCOMPLEXPROPERTY@3>IFCCOMPLEXPROPERTY@3>IFCPROPERTYSET@4>')), `een lid achter de kring houdt zijn keten: ${kringWeg.signatuur.join(' | ')}`);
  });

  await check('R13.3 de schrijver kiest zelf welke owner history zijn planningsstukken dragen, ook verder in de keten (seed 101 ronde 66)', () => metMap(async map => {
    const pad = join(root, 'tests/fixtures/ifc-foreign/council/r5sol-gedeelde-calendar-pset.ifc');
    const bron = latin1(readFileSync(pad));
    const taak: EditSpec = { command: 'task.update', params: { updates: [{ id: 'task-ifc-urgPb5NfMvjfZ9SFNfwJQl', fields: { description: 'Beschrijving 586' } }] } };
    const u = await speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map, vlaggen: true, pogingsLabel: 'r13',
      start: { soort: 'vreemd', bestand: pad, label: 'gedeelde-calendar-pset', genSeed: 0, grootte: 0 }, edits: [taak] });
    assert.ok(u.editResultaten[0]?.ok && u.exportStatus === 'geschreven' && u.oraakel2?.vanToepassing, JSON.stringify({ export: u.exportStatus, fout: u.exportError }));
    const uit = latin1(readFileSync(join(u.rondeMap, 'uit.ifc')));
    const telOh = (t: string) => (t.match(/=IFCOWNERHISTORY\(/g) ?? []).length;
    assert.ok(telOh(uit) > telOh(bron), `de schrijver gaf zijn stukken een eigen owner history: ${telOh(bron)} -> ${telOh(uit)}`);
    assert.ok(u.oraakel2.ok, `de oude keten (persoon, organisatie, owner history) blijft voor de vreemde stukken staan: ${u.oraakel2.voorbeelden.join(' | ')}`);
  }));

  await check('R14.1 orakel 2 vergelijkt de uitgaande verwijzingen van een vreemd stuk op identiteit, niet op STEP-id (review ronde 14)', () => metMap(async map => {
    const pad = join(root, 'tests/fixtures/ifc-foreign/council/r5sol-onbekende-property.ifc');
    const b = bronVan(pad);
    const vreemd = vreemdeStukken(b);
    const product = "#905=IFCRELASSIGNSTOPRODUCT('3O2Fr$t4X7Zf8NOew3FLOH',#903,$,$,(#57),$,#904);";
    assert.ok(vreemd.has(product), 'de productrelatie is een vreemd stuk');
    const taak: EditSpec = { command: 'task.add', params: { tasks: [{ tempId: 'tmp-r14', name: 'Tweede taak', duration: 2, durationUnit: 'days' }] } };
    const u = await speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map, vlaggen: true, pogingsLabel: 'r14',
      start: { soort: 'vreemd', bestand: pad, label: 'onbekende-property', genSeed: 0, grootte: 0 }, edits: [taak] });
    assert.ok(u.editResultaten[0]?.ok && u.exportStatus === 'geschreven' && u.oraakel2?.vanToepassing && u.oraakel2.ok,
      JSON.stringify({ export: u.exportStatus, fout: u.exportError, o2: u.oraakel2?.voorbeelden }));
    const uit = latin1(readFileSync(join(u.rondeMap, 'uit.ifc')));
    assert.ok(uit.includes(product), 'de productrelatie staat bytegelijk in de uitvoer');
    const taken = [...uit.matchAll(/^#(\d+)=IFCTASK\('([0-9A-Za-z_$]{22})'/gm)].map(m => ({ id: m[1], gid: m[2] }));
    const hoofd = taken.find(t => t.gid === 'urgPb5NfMvjfZ9SFNfwJQl');
    const tweede = taken.find(t => t.gid !== 'urgPb5NfMvjfZ9SFNfwJQl');
    assert.ok(taken.length === 2 && hoofd?.id === '57' && tweede, `taken in de uitvoer: ${JSON.stringify(taken)}`);
    const ruil = (tekst: string, a: string, c: string, gidA: string, gidC: string) => ruilIds(tekst, vreemd, a, c, gidA, gidC);
    const geruild = oraakel2(b, latin1Bytes(ruil(uit, hoofd.id, tweede.id, 'x', 'y')));
    assert.ok(!geruild.ok && geruild.ontbrekend + geruild.gewijzigd + geruild.nieuw === 0 && geruild.losgemaakt === 1 && geruild.aangehecht === 1,
      `de STEP-ids van de twee taken geruild, #905 bytegelijk, elk verschil één keer gemeld: ${geruild.diffKind} ${geruild.voorbeelden.join(' | ')}`);
    assert.ok(geruild.signatuur.includes("losgemaakt IFCRELASSIGNSTOPRODUCT '3O2Fr$t4X7Zf8NOew3FLOH' naar@4:G|IFCTASK|urgPb5NfMvjfZ9SFNfwJQl bron=1 uitvoer=0"), geruild.signatuur.join(' | '));
    assert.ok(geruild.signatuur.includes(`aangehecht IFCRELASSIGNSTOPRODUCT '3O2Fr$t4X7Zf8NOew3FLOH' naar@4:G|IFCTASK|${tweede.gid} bron=0 uitvoer=1`), geruild.signatuur.join(' | '));
    const controle = oraakel2(b, latin1Bytes(ruil(uit, hoofd.id, tweede.id, hoofd.gid, tweede.gid)));
    assert.ok(controle.ok, `ids geruild, maar het doel van #905 houdt zijn identiteit: ${controle.voorbeelden.join(' | ')}`);
  }));

  await check('R13.1 het werk van orakel 2 groeit lineair met het bestand, gemeten in stappen en niet in tijd (ADR 1250)', () => {
    const maat = (bytes: Uint8Array) => {
      const index = scanStep(bytes);
      let randen = 0;
      for (let i = 0; i < index.count; i++) if (index.isEntity(i)) randen += index.outEnd(i) - index.outStart(i);
      return index.entityCount + randen;
    };
    let hoogste = 0, gemeten = 0;
    for (const pad of K.lijstIfc(join(root, 'tests/fixtures/ifc-foreign'))) {
      const b = bronVan(pad);
      const begin = performance.now();
      const res = oraakel2(b, b.bytes);
      const ms = performance.now() - begin;
      if (!res.vanToepassing) continue;
      gemeten++;
      const verhouding = res.werk / maat(b.bytes);
      if (verhouding > hoogste) {
        hoogste = verhouding;
        console.log(`  orakel 2 op ${pad.slice(root.length + 1)}: ${res.werk} stappen, ${verhouding.toFixed(1)} per entiteit of verwijzing, ${ms.toFixed(1)} ms`);
      }
      assert.ok(verhouding <= 40, `${pad}: ${res.werk} stappen op maat ${maat(b.bytes)}`);
    }
    assert.ok(gemeten >= 20, `${gemeten} fixtures met vreemde stukken`);
    const model = (n: number) => {
      const regels = ['ISO-10303-21;', 'HEADER;', "FILE_DESCRIPTION((''),'2;1');", "FILE_NAME('','',(''),(''),'','','');", "FILE_SCHEMA(('IFC4X3_ADD2'));", 'ENDSEC;', 'DATA;',
        '#1=IFCPERSON($,$,$,$,$,$,$,$);', "#2=IFCORGANIZATION($,'Arch',$,$,$);", '#3=IFCPERSONANDORGANIZATION(#1,#2,$);', "#4=IFCAPPLICATION(#2,'1','Revit','RVT');",
        '#5=IFCOWNERHISTORY(#3,#4,$,.ADDED.,$,$,$,1);', "#6=IFCBUILDINGSTOREY('0verdieping00000000000',#5,'V',$,$,$,$,$,$,$);"];
      const muren: string[] = [];
      for (let k = 0; k < n; k++) {
        const id = 100 + k;
        regels.push(`#${id}=IFCWALL('${String(k).padStart(22, '0')}',#5,'Wand',$,$,$,$,$,$);`);
        muren.push(`#${id}`);
      }
      regels.push(`#99=IFCRELCONTAINEDINSPATIALSTRUCTURE('0bevat0000000000000000',#5,$,$,(${muren.join(',')}),#6);`, 'ENDSEC;', 'END-ISO-10303-21;', '');
      const bytes = latin1Bytes(regels.join('\n'));
      const b = { bytes, classes: classify(scanStep(bytes)).classes };
      const res = oraakel2(b, bytes);
      assert.ok(res.vanToepassing && res.ok, `${n} muren: ${res.voorbeelden.join(' | ')}`);
      return res.werk;
    };
    const klein = model(500), groot = model(2000);
    console.log(`  orakel 2 op 500 en 2000 vreemde muren in één relatie: ${klein} en ${groot} stappen`);
    assert.ok(groot <= 4.5 * klein, `vier keer zoveel muren mag hooguit ruim vier keer zoveel werk geven: ${klein} -> ${groot}`);
    const basis = latin1(readFileSync(join(root, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc')));
    const punten = (n: number) => {
      const regels: string[] = [];
      for (let k = 0; k < n; k++) regels.push(`#${900000 + k}=IFCCARTESIANPOINT((0.,0.,0.));`, `#${950000 + k}=IFCPOLYLINE((#${900000 + k}));`);
      const tekst = vervangEens(basis, '\nENDSEC;\nEND-ISO-10303-21;', `\n${regels.join('\n')}\nENDSEC;\nEND-ISO-10303-21;`);
      const bytes = latin1Bytes(tekst);
      const b = { bytes, classes: classify(scanStep(bytes)).classes };
      const res = oraakel2(b, bytes);
      assert.ok(res.vanToepassing && res.ok, `${n} gelijke punten: ${res.voorbeelden.join(' | ')}`);
      return res.werk;
    };
    const p2 = punten(2000), p8 = punten(8000), p16 = punten(16000);
    console.log(`  orakel 2 op 2000, 8000 en 16000 gelijke IfcCartesianPoint-regels zonder GlobalId, elk met een gelijke IfcPolyline als wortel: ${p2}, ${p8} en ${p16} stappen`);
    assert.ok(p8 > p2, `elke regel in een identiteitsemmer telt als werk: ${p2} -> ${p8}`);
    assert.equal((p16 - p8) / 8000, (p8 - p2) / 6000, `elke extra gelijke regel kost even veel werk, ook in een grote emmer: ${p2}, ${p8}, ${p16}`);
  });

  await check('R15.1 een geordende lijst uit het schema vergelijkt haar doelen als reeks, een SET als multiset (review ronde 15)', () => {
    assert.ok(K.reeksBlijft(['a', 'b', 'c'], [false, true, false], ['a', 'c'], { stappen: 0 }), 'een lid met vertrekrecht mag uit de reeks');
    assert.ok(K.reeksBlijft(['a', 'b'], [true, false], ['a', 'b'], { stappen: 0 }), 'vertrekrecht is geen vertrekplicht');
    assert.ok(K.reeksBlijft(['a', 'a'], [true, false], ['a'], { stappen: 0 }), 'van twee gelijke leden mag het eerste vertrekken');
    assert.ok(!K.reeksBlijft(['a', 'b', 'c'], [false, false, false], ['a', 'c'], { stappen: 0 }), 'zonder vertrekrecht blijft elk lid');
    assert.ok(!K.reeksBlijft(['a', 'b', 'c'], [false, true, false], ['c', 'a'], { stappen: 0 }), 'vertrek ordent de rest niet om');
    const pad = join(root, 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc');
    const nests = "#900001=IFCRELNESTS('0VreemdeVolgorde000001',#6,'Vreemde volgorde',$,#900000,(#57,#59));";
    const tekst = vervangEens(latin1(readFileSync(pad)), '\nENDSEC;\nEND-ISO-10303-21;',
      `\n#900000=IFCBUILDINGELEMENTPROXY('0VreemdeBundel00000001',#6,'Bundel',$,$,$,$,$,$);\n${nests}\nENDSEC;\nEND-ISO-10303-21;`);
    const gidA = '1n$lOdfCwYOPEw0xCwJfs4', gidB = '0CMdRu9_igdkEDx$rLuYar';
    for (const [schema, geordend] of [['IFC4X3_ADD2', true], ['IFC4', true], ['IFC2X3', false]] as const) {
      const bronTekst = vervangEens(tekst, "FILE_SCHEMA(('IFC4X3_ADD2'));", `FILE_SCHEMA(('${schema}'));`);
      const b = { bytes: latin1Bytes(bronTekst), classes: classify(scanStep(latin1Bytes(bronTekst))).classes };
      const vreemd = vreemdeStukken(b);
      assert.ok(vreemd.has(nests), `${schema}: de lijst is een vreemd stuk`);
      assert.ok(!vreemd.has(latin1(readFileSync(pad)).split('\n').find(r => r.startsWith('#57='))!.trim()), `${schema}: taak #57 is een planningsstuk`);
      assert.ok(oraakel2(b, b.bytes).ok, `${schema}: ongewijzigd is in orde`);
      const geruild = oraakel2(b, latin1Bytes(ruilIds(bronTekst, vreemd, '57', '59', 'x', 'y')));
      if (geordend) {
        assert.ok(!geruild.ok && geruild.diffKind === 'herschikt' && geruild.herschikt === 1 && geruild.losgemaakt + geruild.aangehecht + geruild.ontbrekend + geruild.gewijzigd + geruild.nieuw === 0,
          `${schema}: RelatedObjects is een LIST, de twee doelen zijn van plaats gewisseld: ${geruild.diffKind} ${geruild.voorbeelden.join(' | ')}`);
        assert.ok(geruild.signatuur.includes(`herschikt IFCRELNESTS '0VreemdeVolgorde000001' reeks@5 bron=[G|IFCTASK|${gidA},G|IFCTASK|${gidB}] uitvoer=[G|IFCTASK|${gidB},G|IFCTASK|${gidA}]`), geruild.signatuur.join(' | '));
        const ander = oraakel2(b, latin1Bytes(ruilIds(bronTekst, vreemd, '59', '61', 'x', 'y')));
        assert.ok(!ander.ok && ander.losgemaakt === 1 && ander.aangehecht === 1 && ander.herschikt === 0,
          `${schema}: een ander lid op de plaats van #59 is één keer losgemaakt en één keer aangehecht, geen herschikking: ${ander.diffKind} ${ander.voorbeelden.join(' | ')}`);
      } else {
        assert.ok(geruild.ok, `${schema}: RelatedObjects is een SET, de volgorde telt niet: ${geruild.voorbeelden.join(' | ')}`);
      }
      const controle = oraakel2(b, latin1Bytes(ruilIds(bronTekst, vreemd, '57', '59', gidA, gidB)));
      assert.ok(controle.ok, `${schema}: ids geruild, maar elk doel houdt zijn identiteit en zijn plaats: ${controle.voorbeelden.join(' | ')}`);
    }
  });

  await check('R15.2 orakel 1 vergelijkt de bewaarde CreatedAt en ModifiedAt van het project letterlijk (review ronde 15)', () => metMap(async map => {
    const voor = gegenereerdDomein();
    voor.project = { ...voor.project, createdAt: '2026-01-05T08:00:00.000Z', modifiedAt: '2026-02-05T08:00:00.000Z' };
    const canon = canonDeel(voor);
    assert.ok(canon.includes("IFCPROPERTYSINGLEVALUE('CreatedAt',$,IFCTEXT('2026-01-05T08:00:00.000Z'),$);"), 'de canon draagt de bewaarde CreatedAt');
    assert.ok(canon.includes("IFCPROPERTYSINGLEVALUE('ModifiedAt',$,IFCTEXT('2026-02-05T08:00:00.000Z'),$);"), 'de canon draagt de bewaarde ModifiedAt');
    const met = (velden: { createdAt?: string; modifiedAt?: string }) => oraakel1(canon, canonDeel({ ...voor, project: { ...voor.project, ...velden } }));
    assert.ok(met({}).ok);
    const anders = met({ createdAt: '2026-01-06T08:00:00.000Z' });
    assert.ok(!anders.ok && anders.diffs.some(d => d.includes("'CreatedAt'")), `twee CreatedAt-waarden verschillen: ${anders.diffs.join(' | ')}`);
    assert.ok(!met({ modifiedAt: '2026-02-06T08:00:00.000Z' }).ok, 'twee ModifiedAt-waarden verschillen');
    const ronde = (bestand: string, label: string, naExport?: (tekst: string) => string) => speelRonde({ round: 0, rng: mulberry32(1), werkRoot: map, vlaggen: true,
      pogingsLabel: label, start: { soort: 'vreemd', bestand: join(root, bestand), label, genSeed: 0, grootte: 0 }, edits: [],
      naExport: naExport ? (formaat, pad) => { if (formaat === 'ifc') writeFileSync(pad, latin1Bytes(naExport(latin1(readFileSync(pad))))); } : undefined });
    const terugval = await ronde('tests/fixtures/ifc-foreign/bonsai-4d.ifc', 'r15-bonsai');
    assert.ok(!latin1(readFileSync(join(terugval.rondeMap, 'uit.ifc'))).includes("'CreatedAt'"), 'de merge schrijft hier geen OPS_ProjectSettings: de lezer valt bij heropenen terug');
    assert.ok(terugval.heropenIfcOk && terugval.oraakel1Ifc?.ok, `een terugval van de lezer is geen verschil: ${terugval.oraakel1Ifc?.diffs.join(' | ')}`);
    const echt = await ronde('public/examples/10-villa-wassenaar.ifc', 'r15-villa');
    assert.ok(echt.heropenIfcOk && echt.oraakel1Ifc?.ok, `de bewaarde CreatedAt komt letterlijk terug: ${echt.oraakel1Ifc?.diffs.join(' | ')}`);
    const verschoven = await ronde('public/examples/10-villa-wassenaar.ifc', 'r15-villa-anders',
      t => vervangEens(t, "IFCPROPERTYSINGLEVALUE('CreatedAt',$,IFCTEXT('2026-10-26T11:31:17.184Z'),$)", "IFCPROPERTYSINGLEVALUE('CreatedAt',$,IFCTEXT('2026-10-27T11:31:17.184Z'),$)"));
    assert.ok(verschoven.heropenIfcOk && verschoven.oraakel1Ifc && !verschoven.oraakel1Ifc.ok
      && verschoven.oraakel1Ifc.diffs.some(d => d.includes("IFCTEXT('2026-10-27T11:31:17.184Z')")), `een andere bewaarde CreatedAt is een verschil: ${verschoven.oraakel1Ifc?.diffs.join(' | ')}`);
  }));

  console.log(`testmachine-804 zelftests: ${passed} geslaagd, ${failedCount} fouten`);
  if (failedCount) process.exitCode = 1;
}

const werkmap = mkdtempSync(join(tmpdir(), 'ops-804-werkweek-'));
try { await main(werkmap); } finally { rmSync(werkmap, { recursive: true, force: true }); }
checkVoltooid();
