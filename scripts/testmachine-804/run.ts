import { closeSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  ROOT, failed, kiesStart, lijstIfc, leegUitkomst, mulberry32, speelRonde, shrink, zetBrowserStub,
  type EditSpec, type FaalSignature, type RondeUitkomst, type StartSpec,
} from './kern';
import { bewaarFaal, reserveerUitvoer, UitvoerBotsing } from './artefacten';

function arg(naam: string): string | undefined {
  const i = process.argv.indexOf(naam);
  if (i < 0) return undefined;
  const waarde = process.argv[i + 1];
  if (waarde === undefined || waarde.startsWith('--')) weiger(`${naam} zonder waarde`);
  return waarde;
}

const GEBRUIK = 'gebruik: node scripts/run-ts.mjs scripts/testmachine-804/run.ts --seed <0..4294967295> --rounds <1..300> --flags on|off --out <map> [--start <ifc-bestand>]';

function weiger(melding: string): never {
  console.error(`${melding}\n${GEBRUIK}`);
  process.exit(2);
}

function geheelArg(naam: string, standaard: number, min: number, max: number): number {
  const tekst = arg(naam) ?? String(standaard);
  const waarde = /^\d+$/.test(tekst) ? Number(tekst) : NaN;
  if (!Number.isSafeInteger(waarde) || waarde < min || waarde > max) weiger(`${naam} moet een geheel getal van ${min} tot en met ${max} zijn, kreeg: ${tekst}`);
  return waarde;
}

const seed = geheelArg('--seed', 1, 0, 0xffffffff);
const rounds = geheelArg('--rounds', 10, 1, 300);
const flagsArg = arg('--flags') ?? 'on';
const outArg = arg('--out');
const startArg = arg('--start');
if (!outArg) weiger('--out ontbreekt');
if (flagsArg !== 'on' && flagsArg !== 'off') weiger(`--flags moet on of off zijn, kreeg: ${flagsArg}`);
const vlaggenAan = flagsArg === 'on';
const out = resolve(outArg);
const invoer = startArg
  ? [resolve(startArg)]
  : [...lijstIfc(join(ROOT, 'tests/fixtures/ifc-foreign')), ...lijstIfc(join(ROOT, 'public/examples'))];

interface Uitvoer {
  readonly runs: number;
  readonly summary: number;
}

function reserveerVasteUitvoer(): Uitvoer {
  const gemaakt: { pad: string; fd: number }[] = [];
  try {
    mkdirSync(out, { recursive: true });
    for (const naam of ['runs.jsonl', 'summary.json']) {
      const pad = join(out, naam);
      gemaakt.push({ pad, fd: reserveerUitvoer(pad, invoer) });
    }
    return { runs: gemaakt[0].fd, summary: gemaakt[1].fd };
  } catch (err) {
    for (const { pad, fd } of gemaakt) {
      closeSync(fd);
      unlinkSync(pad);
    }
    if (err instanceof UitvoerBotsing) {
      console.error(err.message);
      process.exit(2);
    }
    throw err;
  }
}

type Rondeverslag = Record<string, unknown> & {
  status: string; vlaggen: boolean; bewerkt: boolean;
  oraakel1Ifc: { ok: boolean } | null; oraakel1Ifcx: { ok: boolean } | null;
  oraakel2: { ok: boolean; vanToepassing: boolean } | null;
  signature: FaalSignature | null; ms: number;
};

const uitvoer = reserveerVasteUitvoer();
const records: Rondeverslag[] = [];
const fails: string[] = [];

function schrijfSamenvatting(): void {
  const perVlag = (v: boolean) => records.filter(r => r.vlaggen === v);
  const tel = (rs: typeof records, f: (r: (typeof records)[number]) => boolean) => rs.filter(f).length;
  const ms = (rs: typeof records) => rs.map(r => r.ms).sort((a, b) => a - b);
  const mediaan = (arr: number[]) => arr.length === 0 ? 0 : arr[Math.floor(arr.length / 2)];
  const stageTel = (rs: typeof records) => {
    const t = new Map<string, number>();
    for (const r of rs) {
      const s = r.signature?.stage ?? 'geen';
      t.set(s, (t.get(s) ?? 0) + 1);
    }
    return Object.fromEntries([...t.entries()].sort(([a], [b]) => a < b ? -1 : 1));
  };
  const perSet = (v: boolean) => {
    const rs = perVlag(v);
    return {
      rondes: rs.length,
      ok: tel(rs, r => r.status === 'ok'),
      fail: tel(rs, r => r.status === 'FAIL'),
      openGeweigerd: tel(rs, r => r.status === 'open-geweigerd'),
      bewerkt: tel(rs, r => r.bewerkt === true),
      onbewerkt: tel(rs, r => r.bewerkt === false && r.status !== 'open-geweigerd'),
      exportGeweigerdBescherming: tel(rs, r => r.exportStatus === 'geweigerd-bescherming'),
      ifcxGeschreven: tel(rs, r => r.ifcxOk === true),
      ifcxFout: tel(rs, r => r.ifcxError !== null),
      oraakel1Fail: tel(rs, r => (r.oraakel1Ifc !== null && !r.oraakel1Ifc.ok) || (r.oraakel1Ifcx !== null && !r.oraakel1Ifcx.ok)),
      oraakel2Toegepast: tel(rs, r => r.oraakel2 !== null && r.oraakel2.vanToepassing),
      oraakel2Fail: tel(rs, r => r.oraakel2 !== null && !r.oraakel2.ok),
      failsPerStage: stageTel(rs),
      mediaanMsPerRonde: mediaan(ms(rs)),
    };
  };
  const summary = {
    seed,
    pad: out,
    timestamp: new Date().toISOString(),
    totaal: records.length,
    perFlags: { on: perSet(true), off: perSet(false) },
    fails,
  };
  writeSync(uitvoer.summary, JSON.stringify(summary, null, 2));
  closeSync(uitvoer.summary);
}

async function main(): Promise<void> {
  zetBrowserStub();
  const werkRoot = mkdtempSync(join(tmpdir(), 'ops-testmachine-804-'));
  const pogingen = { teller: 0 };
  try {
    for (let round = 0; round < rounds; round++) {
      const rng = mulberry32((seed ^ Math.imul(round + 1, 0x9e3779b9)) >>> 0);
      const start: StartSpec = startArg
        ? { soort: 'vreemd', bestand: resolve(startArg), label: startArg, genSeed: 0, grootte: 0 }
        : kiesStart(rng);
      let uitkomst: RondeUitkomst;
      try {
        uitkomst = await speelRonde({ round, rng, start, werkRoot, vlaggen: vlaggenAan, pogingsLabel: 'hoofd' });
      } catch (err) {
        const crash = leegUitkomst();
        crash.status = 'FAIL';
        crash.start = start;
        crash.rondeMap = join(werkRoot, `hoofd-ronde-${round}`);
        crash.signature = { stage: 'ronde', orakel: null, diffKind: 'throw', code: err instanceof Error ? err.name : 'ONBEKEND', message: err instanceof Error ? `${err.name}: ${err.message}` : String(err) };
        crash.openError = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
        uitkomst = crash;
      }
      const record: Rondeverslag = {
        round,
        seed,
        vlaggen: vlaggenAan,
        start: { soort: start.soort, label: start.label },
        bewerkt: uitkomst.bewerkt,
        aantalEdits: uitkomst.edits.length,
        editResultaten: uitkomst.editResultaten,
        status: uitkomst.status,
        signature: uitkomst.signature,
        openOk: uitkomst.openOk,
        openError: uitkomst.openError,
        openCode: uitkomst.openCode,
        exportOk: uitkomst.exportOk,
        exportError: uitkomst.exportError,
        exportCode: uitkomst.exportCode,
        exportStatus: uitkomst.exportStatus,
        ifcxOk: uitkomst.ifcxOk,
        ifcxError: uitkomst.ifcxError,
        heropenIfcOk: uitkomst.heropenIfcOk,
        heropenIfcError: uitkomst.heropenIfcError,
        heropenIfcxOk: uitkomst.heropenIfcxOk,
        heropenIfcxError: uitkomst.heropenIfcxError,
        oraakel1Ifc: uitkomst.oraakel1Ifc,
        oraakel1Ifcx: uitkomst.oraakel1Ifcx,
        oraakel2: uitkomst.oraakel2,
        rekenControles: uitkomst.rekenControles,
        modelInBron: uitkomst.modelInBron,
        ms: Math.round(uitkomst.ms),
      };
      records.push(record);
      writeSync(uitvoer.runs, JSON.stringify(record) + '\n');
      console.log(`ronde ${round}: ${uitkomst.status}${uitkomst.signature ? ` (${uitkomst.signature.stage}/${uitkomst.signature.diffKind}${uitkomst.signature.code ? `/${uitkomst.signature.code}` : ''})` : ''} (${start.soort} ${start.label}, ${uitkomst.edits.length} edits, bewerkt=${uitkomst.bewerkt}, ${Math.round(uitkomst.ms)} ms)`);
      if (failed(uitkomst)) {
        const gekrompen = await shrink(
          { round, start, edits: uitkomst.edits, werkRoot, vlaggen: vlaggenAan, signature: uitkomst.signature! },
          (edits: EditSpec[], label: string) => speelRonde({ round, rng, start, edits, werkRoot, vlaggen: vlaggenAan, pogingsLabel: label }),
          pogingen,
        );
        const rapp = gekrompen.reproductie ? gekrompen.uitkomst : uitkomst;
        const rappMap = gekrompen.reproductie ? gekrompen.map : uitkomst.rondeMap;
        const nummer = bewaarFaal(out, n => JSON.stringify({
          nummer: n,
          seed,
          round,
          vlaggen: vlaggenAan,
          start: { soort: start.soort, label: start.label },
          signature: uitkomst.signature,
          reproductie: gekrompen.reproductie,
          editsOrigineel: uitkomst.edits,
          editsMinimaal: gekrompen.edits,
          editResultaten: rapp.editResultaten,
          oraakel1Ifc: rapp.oraakel1Ifc,
          oraakel1Ifcx: rapp.oraakel1Ifcx,
          oraakel2: rapp.oraakel2,
          rekenControles: rapp.rekenControles,
          heropenIfcOk: rapp.heropenIfcOk,
          heropenIfcError: rapp.heropenIfcError,
          heropenIfcxOk: rapp.heropenIfcxOk,
          heropenIfcxError: rapp.heropenIfcxError,
          ifcxOk: rapp.ifcxOk,
          ifcxError: rapp.ifcxError,
          exportStatus: rapp.exportStatus,
          exportError: rapp.exportError,
          exportCode: rapp.exportCode,
          openError: rapp.openError,
          replayMap: rappMap,
          pogingen: pogingen.teller,
          timestamp: new Date().toISOString(),
        }, null, 2), [
          { bron: join(rappMap, 'uit.ifc'), extensie: 'ifc' },
          { bron: join(rappMap, 'uit.ifcx'), extensie: 'ifcx' },
        ], invoer);
        fails.push(`fail-${nummer}.json`);
        console.log(`  FAIL fail-${nummer}.json (minimaal ${gekrompen.edits.length} edits na ${pogingen.teller} pogingen, reproductie=${gekrompen.reproductie})`);
      }
    }
  } finally {
    closeSync(uitvoer.runs);
    schrijfSamenvatting();
    rmSync(werkRoot, { recursive: true, force: true });
  }
  const gefaald = records.filter(r => r.status === 'FAIL').length;
  console.log(`klaar: ${rounds} rondes, vlaggen ${flagsArg}, ${gefaald} gefaald, uitvoer in ${out}`);
  if (gefaald > 0) process.exitCode = 1;
}

await main();
