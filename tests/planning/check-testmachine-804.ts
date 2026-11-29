import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { scanStep, type StepIndex } from '@/services/ifc/foreign/stepScanner';
import { classify } from '@/services/ifc/foreign/classify';
import type { WriteIFCInput } from '@/services/ifc/ifcWriter';
import * as K from '../../scripts/testmachine-804/kern';
import type { AppState } from '@/state/appStoreFactory';
import type { BronKern, EditSpec, FaalSignature, SpeelFn, ToolResultaat } from '../../scripts/testmachine-804/kern';

interface RekenControleLokaal {
  fase: string;
  ok: boolean;
  code: string | null;
  error: string | null;
  scheduleError: string | null;
}

const callTool = K.callTool;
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
const rekenControle = (K as unknown as Record<string, unknown>).rekenControle as (res: ToolResultaat, fase: string) => RekenControleLokaal;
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

async function main(): Promise<void> {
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

  await check('oraakel2: alleen het verwijderde planning-lid uit één relatie is toegestaan', () => {
    const { index, i, pRef } = relatie!;
    const pId = index.id(pRef);
    const chunk = latin1(bron!.bytes.subarray(index.start(i), index.end(i)));
    const zonderLid = chunk
      .replace(new RegExp(`#${pId}\\s*,\\s*`), '')
      .replace(new RegExp(`\\s*,\\s*#${pId}`), '');
    assert.notEqual(zonderLid, chunk, 'lid moet echt uit de relatie');
    const uit = herbouw(index, bron!.bytes, new Map([[i, zonderLid]]), new Set([pRef]));
    const res = oraakel2(bron!, uit, new Set([Number(pId)]));
    assert.ok(res.ok, `verwacht ok: ${res.voorbeelden.join(' | ')}`);
    assert.equal(res.diffKind, '');
  });

  await check('oraakel2: hele relatie weg als al haar refs door de bewerking zijn verwijderd is toegestaan', () => {
    const b = bronVan(join(root, 'tests/fixtures/ifc-foreign/latin1.ifc'));
    const index = scanStep(b.bytes);
    const i = index.chunkOf('92');
    assert.ok(i >= 0 && index.isEntity(i) && index.type(i).startsWith('IFCREL') && b.classes[i] >= 2);
    const refs: number[] = [];
    for (let k = index.outStart(i); k < index.outEnd(i); k++) {
      const t = index.outTarget(k);
      if (t >= 0) refs.push(Number(index.id(t)));
    }
    assert.ok(refs.length > 0);
    const skip = new Set([i, ...refs.filter(r => b.classes[index.chunkOf(String(r))] === 1).map(r => index.chunkOf(String(r)))]);
    const uit = herbouw(index, b.bytes, new Map(), skip);
    const res = oraakel2(b, uit, new Set(refs));
    assert.ok(res.ok, `verwacht ok: ${res.voorbeelden.join(' | ')}`);
    assert.equal(res.verklaard.length, 1, 'de relatie staat als-explaard');
    const resZonderV = oraakel2(b, uit, new Set(refs.filter(r => b.classes[index.chunkOf(String(r))] === 1)));
    assert.ok(!resZonderV.ok, 'met alleen de planning-refs in verdween moet de relatie met vreemde refs blijven staan (rood)');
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
    u.exportError = 'IFC export refused (merge-needs-phase2: x): ... would not be fully preserved. ...';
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
    assert.ok(isVerwachteExportWeigering('VALIDATION', 'IFC export refused (merge-needs-phase2: x): the building model or data from other programs would not be fully preserved. Undo.'));
    assert.ok(isVerwachteExportWeigering('VALIDATION', 'The active document contains a building model or data from other programs. The app cannot save or export it as IFC yet, because the IFC would lose that content.'));
    assert.ok(!isVerwachteExportWeigering('INTERNAL', 'would not be fully preserved'));
    assert.ok(!isVerwachteExportWeigering('VALIDATION', 'A file already exists at ...'));
    assert.ok(isVerwachteBewerkingWeigering('CYCLE'));
    assert.ok(isVerwachteBewerkingWeigering('VALIDATION'));
    assert.ok(isVerwachteBewerkingWeigering('NOT_FOUND'));
    assert.ok(!isVerwachteBewerkingWeigering('INTERNAL'));
    assert.ok(!isVerwachteBewerkingWeigering('SCOPE'));
  });

  await check('zelfafhankelijkheid: itemRejections opgenomen, geen toegepast, onbewerkte roundtrip', async () => {
    zetBrowserStub();
    const map = mkdtempSync(join(tmpdir(), 'ops-tm804-zelf-'));
    try {
      const startPad = join(map, 'start.ifc');
      writeFileSync(startPad, gegenereerdeIfc(42, 8));
      const host = await maakHost(map, true);
      const open = await callTool(host, 'planner_import_schedule', { path: startPad });
      assert.ok(open.ok, `openen moet lukken: ${open.error}`);
      const taakId = host.app.store.getState().tasks[0].id;
      const edits: EditSpec[] = [{
        tool: 'planner_add_dependencies',
        args: { dependencies: [{ predecessorId: taakId, successorId: taakId, type: 'FINISH_START' }] },
      }];
      const u = await speelRonde({
        round: 0, rng: mulberry32(1),
        start: { soort: 'vreemd', bestand: startPad, label: 'zelftest', genSeed: 0, grootte: 0 },
        edits, werkRoot: map, vlaggen: true, pogingsLabel: 'zelftest',
      });
      assert.equal(u.editResultaten.length, 1);
      assert.ok(u.editResultaten[0].ok, 'de tool answert ok met itemRejections');
      assert.ok(u.editResultaten[0].itemRejections.length > 0, 'itemRejections opgenomen in het resultaat');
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
    const edits: EditSpec[] = [{ tool: 't', args: { i: 0 } }, { tool: 't', args: { i: 1 } }, { tool: 't', args: { i: 2 } }];
    const sig: FaalSignature = { stage: 'ifc', orakel: 'oraakel2', diffKind: 'gewijzigd', code: null, message: null };
    const speel: SpeelFn = async (lst, label) => {
      const u = leegUitkomst();
      u.rondeMap = `map-${label}`;
      const match = lst.length === 3 || (lst.length === 1 && (lst[0].args.i as number) === 1);
      u.signature = match ? sig : null;
      u.status = match ? 'FAIL' : 'ok';
      return u;
    };
    const r = await shrink({ round: 0, start: leegUitkomst().start, edits, werkRoot: '', vlaggen: true, signature: sig }, speel, { teller: 0 });
    assert.equal(r.edits.length, 1, 'eén edit is genoeg');
    assert.equal(r.edits[0].args.i, 1);
    assert.ok(r.map.startsWith('map-k'), 'de map is die van de winnende replay');
    assert.ok(r.reproductie);
  });

  await check('shrink: de lege lijst wordt als eerste prooi geprobeerd en kan winnen', async () => {
    const edits: EditSpec[] = [{ tool: 't', args: { i: 0 } }, { tool: 't', args: { i: 1 } }];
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
    const edits: EditSpec[] = [{ tool: 't', args: { i: 0 } }, { tool: 't', args: { i: 1 } }, { tool: 't', args: { i: 2 } }];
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
    const schemaVoor = "#IFCPROPERTYSINGLEVALUE:_ps_ifcschemaunconfirmed=IFCPROPERTYSINGLEVALUE('IfcSchemaUnconfirmed',$,IFCLABEL('IFC4X3_ADD1'),$);";
    const schemaNa = "#IFCPROPERTYSINGLEVALUE:_ps_ifcschemaconfirmed=IFCPROPERTYSINGLEVALUE('IfcSchemaConfirmed',$,IFCBOOLEAN(.T.),$);";
    assert.ok(oraakel1(schemaVoor, schemaNa, 'ifcx').ok, 'de exacte schema-property is in ifcx-modus uitgezonderd');
    assert.ok(!oraakel1(schemaVoor, schemaNa, 'ifc').ok, 'in ifc-modus is er geen uitzondering');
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
    const res = oraakel2(b, herbouw(index, b.bytes, new Map([[i120, zonderCrew]]), new Set()), new Set([118]));
    assert.ok(res.ok, `toegestane lid-verwijdering moet groen zijn: ${res.voorbeelden.join(' | ')}`);
    const zonderMuur = chunk.replace('(#118,#30)', '(#118)');
    const res2 = oraakel2(b, herbouw(index, b.bytes, new Map([[i120, zonderMuur]]), new Set()), new Set([118]));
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
      copyFileSync(join(root, 'tests/fixtures/ifc-foreign/bonsai-4d.ifc'), startPad);
      for (let hostNr = 0; hostNr < 2; hostNr++) {
        const host = await maakHost(map, true);
        const open = await callTool(host, 'planner_import_schedule', { path: startPad });
        assert.ok(open.ok, `openen moet lukken (host ${hostNr}): ${open.error}`);
        const st = host.app.store.getState();
        const res = st.resources.find(r => r.name === 'Metselploeg');
        const tw = st.assignments.find(a => a.resourceId === res?.id);
        assert.ok(res && tw, 'de Metselploeg-toewijzing moet bestaan');
        const edit: EditSpec = { tool: 'planner_manage_assignments', args: { actions: [{ action: 'remove', taskId: tw.taskId, resourceId: tw.resourceId }] } };
        const args = losEditArgs(edit, st);
        assert.ok(JSON.stringify(args).includes(`"${tw.id}"`), `losEditArgs moet de huidige assignmentId oplossen: ${JSON.stringify(args)}`);
        const r = await callTool(host, edit.tool, args);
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
    const edits: EditSpec[] = [{ tool: 't', args: { i: 0 } }, { tool: 't', args: { i: 1 } }];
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
    const intern: ToolResultaat = { ok: false, data: null, error: 'herberekening gooide', code: 'INTERNAL', itemRejections: [] };
    const c1 = rekenControle(intern, 'voor-export');
    assert.ok(!c1.ok && c1.code === 'INTERNAL' && c1.error === 'herberekening gooide');
    const metSchedule: ToolResultaat = {
      ok: true, error: null, code: null, itemRejections: [],
      data: { envelope: { scheduleError: 'cyclus in relaties' }, data: { schedule: { error: 'cyclus in relaties' } } },
    };
    const c2 = rekenControle(metSchedule, 'heropen-ifc');
    assert.ok(!c2.ok && c2.scheduleError === 'cyclus in relaties', 'scheduleError in de envelope is een failure');
    const schoon: ToolResultaat = { ok: true, data: { envelope: {}, data: { schedule: {} } }, error: null, code: null, itemRejections: [] };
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
        foutInjectie: (fase) => (fase === 'ifc' ? new Error('geïnjecteerde ifc-throw') : null),
      });
      assert.ok(u.signature !== null && u.signature.stage === 'ifc' && !!u.signature.message && u.signature.message.includes('geïnjecteerde'),
        `de ifc-throw moet met stage en message captured worden: ${JSON.stringify(u.signature)}`);
      assert.ok(u.ifcxAangevraagd && u.ifcxOk, 'de ifcx-controle moet los van de ifc-throw alsnog draaien en slagen');
    } finally {
      rmSync(map, { recursive: true, force: true });
    }
  });

  console.log(`testmachine-804 zelftests: ${passed} geslaagd, ${failedCount} fouten`);
  if (failedCount) process.exitCode = 1;
}

await main();
