import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  failed, kiesStart, leegUitkomst, mulberry32, speelRonde, shrink, zetBrowserStub,
  type EditSpec, type FaalSignature, type RondeUitkomst, type StartSpec,
} from './kern';

function arg(naam: string): string | undefined {
  const i = process.argv.indexOf(naam);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const seedArg = Number(arg('--seed') ?? '1');
const roundsArg = Math.min(300, Math.max(1, Number(arg('--rounds') ?? '10')));
const flagsArg = arg('--flags') ?? 'on';
const outArg = arg('--out');
const startArg = arg('--start');
if (!outArg) {
  console.error('gebruik: node scripts/run-ts.mjs scripts/testmachine-804/run.ts --seed <n> --rounds <n<=300> --flags on|off --out <map> [--start <ifc-bestand>]');
  process.exit(2);
}
if (flagsArg !== 'on' && flagsArg !== 'off') {
  console.error(`--flags moet on of off zijn, kreeg: ${flagsArg}`);
  process.exit(2);
}
const vlaggenAan = flagsArg === 'on';
const seed = seedArg >>> 0;
const rounds = roundsArg;
const out = resolve(outArg);
mkdirSync(out, { recursive: true });

function schrijfSamenvatting(): void {
  const runsPad = join(out, 'runs.jsonl');
  if (!existsSync(runsPad)) return;
  const lijnen = readFileSync(runsPad, 'utf8').split('\n').filter(l => l.trim() !== '');
  const records = lijnen.map(l => JSON.parse(l) as Record<string, unknown> & {
    status: string; vlaggen: boolean; bewerkt: boolean;
    oraakel1Ifc: { ok: boolean } | null; oraakel1Ifcx: { ok: boolean } | null;
    oraakel2: { ok: boolean; vanToepassing: boolean } | null;
    signature: FaalSignature | null; ms: number;
  });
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
    fails: readdirSync(out).filter(f => f.startsWith('fail-') && f.endsWith('.json')).sort(),
  };
  writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2));
}

async function main(): Promise<void> {
  zetBrowserStub();
  const werkRoot = mkdtempSync(join(tmpdir(), 'ops-testmachine-804-'));
  const runsPad = join(out, 'runs.jsonl');
  let failTeller = 0;
  for (const naam of readdirSync(out)) {
    const m = /^fail-(\d+)\.json$/.exec(naam);
    if (m) failTeller = Math.max(failTeller, Number(m[1]));
  }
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
      const record = {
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
      appendFileSync(runsPad, JSON.stringify(record) + '\n');
      console.log(`ronde ${round}: ${uitkomst.status}${uitkomst.signature ? ` (${uitkomst.signature.stage}/${uitkomst.signature.diffKind}${uitkomst.signature.code ? `/${uitkomst.signature.code}` : ''})` : ''} (${start.soort} ${start.label}, ${uitkomst.edits.length} edits, bewerkt=${uitkomst.bewerkt}, ${Math.round(uitkomst.ms)} ms)`);
      if (failed(uitkomst)) {
        failTeller++;
        const gekrompen = await shrink(
          { round, start, edits: uitkomst.edits, werkRoot, vlaggen: vlaggenAan, signature: uitkomst.signature! },
          (edits: EditSpec[], label: string) => speelRonde({ round, rng, start, edits, werkRoot, vlaggen: vlaggenAan, pogingsLabel: label }),
          pogingen,
        );
        const rapp = gekrompen.reproductie ? gekrompen.uitkomst : uitkomst;
        const rappMap = gekrompen.reproductie ? gekrompen.map : uitkomst.rondeMap;
        const failPad = join(out, `fail-${failTeller}.json`);
        writeFileSync(failPad, JSON.stringify({
          nummer: failTeller,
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
        }, null, 2));
        for (const [bron, doel] of [['uit.ifc', 'ifc'], ['uit.ifcx', 'ifcx']] as const) {
          const pad = join(rappMap, bron);
          if (existsSync(pad)) copyFileSync(pad, join(out, `fail-${failTeller}.${doel}`));
        }
        console.log(`  FAIL fail-${failTeller}.json (minimaal ${gekrompen.edits.length} edits na ${pogingen.teller} pogingen, reproductie=${gekrompen.reproductie})`);
      }
    }
  } finally {
    schrijfSamenvatting();
    rmSync(werkRoot, { recursive: true, force: true });
  }
  console.log(`klaar: ${rounds} rondes, vlaggen ${flagsArg}, uitvoer in ${out}`);
}

await main();
