import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { scanStep, type StepIndex } from '@/services/ifc/foreign/stepScanner';
import { classify } from '@/services/ifc/foreign/classify';
import type { WriteIFCInput } from '@/services/ifc/ifcWriter';
import {
  callTool, canonDeel, failed, gegenereerdeIfc, isVerwachteBewerkingWeigering, isVerwachteExportWeigering,
  latin1, latin1Bytes, leegUitkomst, maakHost, mulberry32, oraakel2, regelDiff, speelRonde, signatureVan,
  subsetsOpGrootte, shrink, zelfdeSignature, zetBrowserStub,
  type BronKern, type EditSpec, type FaalSignature, type SpeelFn,
} from '../../scripts/testmachine-804/kern';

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
    const res = oraakel2(bron!, uit);
    assert.ok(res.ok, `verwacht ok: ${res.voorbeelden.join(' | ')}`);
    assert.equal(res.diffKind, '');
  });

  await check('oraakel2: hele relatie weg met al haar planning-leden mee is toegestaan', () => {
    const { index, i } = relatie!;
    const pRefs: number[] = [];
    for (let k = index.outStart(i); k < index.outEnd(i); k++) {
      const t = index.outTarget(k);
      if (t >= 0 && bron!.classes[t] === 1) pRefs.push(t);
    }
    assert.ok(pRefs.length > 0);
    const skip = new Set([i, ...pRefs]);
    const uit = herbouw(index, bron!.bytes, new Map(), skip);
    const res = oraakel2(bron!, uit);
    assert.ok(res.ok, `verwacht ok: ${res.voorbeelden.join(' | ')}`);
    assert.equal(res.verklaard.length, 1, 'de relatie staat als verklaard');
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
    const a: FaalSignature = { stage: 'ifc', orakel: 'oraakel2', diffKind: 'gewijzigd', code: null };
    const b: FaalSignature = { stage: 'ifc', orakel: 'oraakel2', diffKind: 'gewijzigd', code: null };
    const c: FaalSignature = { stage: 'ifcx', orakel: 'oraakel1', diffKind: 'regels-afwijken', code: null };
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
    const sig: FaalSignature = { stage: 'ifc', orakel: 'oraakel2', diffKind: 'gewijzigd', code: null };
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
    const sig: FaalSignature = { stage: 'ifc', orakel: 'oraakel1', diffKind: 'regels-afwijken', code: null };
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
    const sigA: FaalSignature = { stage: 'ifc', orakel: 'oraakel2', diffKind: 'gewijzigd', code: null };
    const sigB: FaalSignature = { stage: 'ifcx', orakel: 'oraakel1', diffKind: 'regels-afwijken', code: null };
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

  console.log(`testmachine-804 zelftests: ${passed} geslaagd, ${failedCount} fouten`);
  if (failedCount) process.exitCode = 1;
}

await main();
