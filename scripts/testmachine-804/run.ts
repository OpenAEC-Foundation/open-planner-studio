import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { createHeadlessHost, type HeadlessHost } from '../../headless/mcp-server/src/host';
import type { AppState } from '@/state/appStoreFactory';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { computeIfcOutputHere, type IfcSaveJob } from '@/state/prepareIfcOutput';
import { generateBenchmarkProject } from '@/services/benchmark/generateProject';
import { CPMSolver } from '@/engine/scheduler/CPMSolver';
import { solveOptionsFor } from '@/engine/scheduler/solveInput';
import { expandSummaryRelations } from '@/engine/scheduler/expandSummaryRelations';
import { applyCpmResult } from '@/engine/scheduler/applyCpmResult';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { isLeafTask } from '@/utils/taskHierarchy';
import { hasForeignContent, type IfcSource } from '@/services/ifc/foreign/ifcSource';
import { parseOpenedFile } from '@/services/formatRegistry';

const ROOT = process.cwd();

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

function mulberry32(s: number): () => number {
  let a = s >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function kies<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

function heleGetal(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function lijstIfc(map: string): string[] {
  const uit: string[] = [];
  for (const naam of readdirSync(map).sort()) {
    const pad = join(map, naam);
    const st = statSync(pad);
    if (st.isDirectory()) uit.push(...lijstIfc(pad));
    else if (naam.toLowerCase().endsWith('.ifc')) uit.push(pad);
  }
  return uit;
}

function gegenereerdeIfc(genSeed: number, grootte: number): string {
  const data = generateBenchmarkProject(grootte, { seed: genSeed });
  const leaves = data.tasks.filter(isLeafTask);
  const { sequences } = expandSummaryRelations(data.tasks, data.sequences);
  const solver = new CPMSolver(leaves, sequences, data.calendar, [data.calendar], solveOptionsFor(data.project));
  const result = solver.solve();
  if (!result || result.error) throw new Error(`benchmarkgenerator: rekenen mislukt: ${result?.error ?? 'geen resultaat'}`);
  applyCpmResult(data.tasks, result, { projectCalendar: data.calendar, calendars: [data.calendar] });
  return writeIFC(data);
}

type StartSoort = 'vreemd' | 'voorbeeld' | 'gegenereerd';

interface StartSpec {
  soort: StartSoort;
  bestand: string | null;
  label: string;
  genSeed: number;
  grootte: number;
}

function kiesStart(rng: () => number): StartSpec {
  const r = rng();
  if (r < 0.4) {
    const bestanden = lijstIfc(join(ROOT, 'tests/fixtures/ifc-foreign'));
    const bestand = kies(rng, bestanden);
    return { soort: 'vreemd', bestand, label: bestand.slice(ROOT.length + 1), genSeed: 0, grootte: 0 };
  }
  if (r < 0.75) {
    const bestanden = lijstIfc(join(ROOT, 'public/examples'));
    const bestand = kies(rng, bestanden);
    return { soort: 'voorbeeld', bestand, label: bestand.slice(ROOT.length + 1), genSeed: 0, grootte: 0 };
  }
  const grootte = grootteArg(rng);
  return {
    soort: 'gegenereerd',
    bestand: null,
    label: `gegenereerd-${grootte}`,
    genSeed: heleGetal(rng, 1, 0x7fffffff),
    grootte,
  };
}

function grootteArg(rng: () => number): number {
  return heleGetal(rng, 12, 60);
}

interface EditSpec {
  tool: string;
  args: Record<string, unknown>;
}

const SEQ_TYPEN = ['FINISH_START', 'START_START', 'FINISH_FINISH', 'START_FINISH'] as const;

function genereerEdits(st: AppState, rng: () => number): EditSpec[] {
  const taken = st.tasks;
  const bladeren = taken.filter(t => t.childIds.length === 0);
  const ARTEFACTEN: EditSpec[] = [];
  const aantal = heleGetal(rng, 1, 5);
  const kalenders = [st.calendar, ...st.calendars].map(c => c.id);
  const resources = st.resources.map(r => r.id);
  const seqs = st.sequences;
  const toewijzingen = st.assignments;
  for (let i = 0; i < aantal; i++) {
    if (taken.length === 0) break;
    const soort = heleGetal(rng, 0, 9);
    const taak = kies(rng, taken);
    const blad = bladeren.length > 0 ? kies(rng, bladeren) : taak;
    if (soort === 0 && bladeren.length > 0 && !blad.isMilestone) {
      const duur = rng() < 0.2 ? Math.round(rng() * 20) / 2 + 0.5 : heleGetal(rng, 1, 15);
      const eenheid = rng() < 0.15 ? 'hours' : 'days';
      ARTEFACTEN.push({
        tool: 'planner_update_tasks',
        args: { updates: [{ id: blad.id, fields: { duration: duur, durationUnit: eenheid } }] },
      });
    } else if (soort === 1) {
      ARTEFACTEN.push({
        tool: 'planner_update_tasks',
        args: { updates: [{ id: taak.id, fields: { name: `Testmachine ${heleGetal(rng, 100, 999)}` } }] },
      });
    } else if (soort === 2 && taken.length > 1) {
      const ander = kies(rng, taken);
      ARTEFACTEN.push({
        tool: 'planner_move_task',
        args: { id: taak.id, newParentId: ander.id === taak.id ? null : (rng() < 0.3 ? null : ander.id), position: heleGetal(rng, 0, 3) },
      });
    } else if (soort === 3 && taken.length > 1) {
      const a = kies(rng, taken);
      const b = kies(rng, taken);
      const lag = rng() < 0.4 ? (rng() < 0.5 ? heleGetal(rng, 1, 3) : `-${heleGetal(rng, 1, 2)}`) : undefined;
      ARTEFACTEN.push({
        tool: 'planner_add_dependencies',
        args: {
          dependencies: [{
            predecessorId: a.id,
            successorId: b.id,
            type: kies(rng, SEQ_TYPEN),
            ...(lag !== undefined ? { lag } : {}),
          }],
        },
      });
    } else if (soort === 4 && seqs.length > 0) {
      const seq = kies(rng, seqs);
      const velden: Record<string, unknown> = {};
      if (rng() < 0.5) velden.type = kies(rng, SEQ_TYPEN);
      if (rng() < 0.5) velden.lag = rng() < 0.5 ? heleGetal(rng, 1, 4) : `-${heleGetal(rng, 1, 2)}`;
      ARTEFACTEN.push({ tool: 'planner_update_dependencies', args: { updates: [{ seqId: seq.id, ...velden }] } });
    } else if (soort === 5 && seqs.length > 0) {
      const seq = kies(rng, seqs);
      ARTEFACTEN.push({ tool: 'planner_remove_dependencies', args: { ids: [seq.id] } });
    } else if (soort === 6) {
      ARTEFACTEN.push({
        tool: 'planner_add_tasks',
        args: {
          tasks: [{
            tempId: `tmp-${i}-${heleGetal(rng, 100, 999)}`,
            name: `Nieuwe taak ${heleGetal(rng, 100, 999)}`,
            duration: heleGetal(rng, 1, 10),
            durationUnit: 'days',
            ...(taken.length > 0 && rng() < 0.5 ? { parentId: kies(rng, taken).id } : {}),
          }],
        },
      });
    } else if (soort === 7 && bladeren.length > 0 && taken.length > 2) {
      ARTEFACTEN.push({ tool: 'planner_delete_tasks', args: { ids: [blad.id] } });
    } else if (soort === 8 && kalenders.length > 0) {
      const id = kies(rng, kalenders);
      const veld = heleGetal(rng, 0, 2);
      const velden: Record<string, unknown> =
        veld === 0
          ? { name: `Kalender ${heleGetal(rng, 100, 999)}` }
          : veld === 1
            ? { workDays: [1, 2, 3, 4, 5].filter(() => rng() < 0.8).concat(rng() < 0.5 ? [6] : []) }
            : { hoursPerDay: Math.round(rng() * 4 + 6) };
      ARTEFACTEN.push({ tool: 'planner_update_calendar', args: { calendars: [{ id, ...velden }] } });
    } else if (resources.length > 0 && bladeren.length > 0) {
      if (toewijzingen.length > 0 && rng() < 0.4) {
        const tw = kies(rng, toewijzingen);
        ARTEFACTEN.push({ tool: 'planner_manage_assignments', args: { actions: [{ action: 'remove', assignmentId: tw.id }] } });
      } else {
        ARTEFACTEN.push({
          tool: 'planner_manage_assignments',
          args: {
            actions: [{
              action: 'add',
              taskId: blad.id,
              resourceId: kies(rng, resources),
              unitsPerDay: Math.round(rng() * 15) / 10 + 0.5,
            }],
          },
        });
      }
    } else {
      ARTEFACTEN.push({
        tool: 'planner_update_tasks',
        args: { updates: [{ id: taak.id, fields: { description: `Beschrijving ${heleGetal(rng, 100, 999)}` } }] },
      });
    }
  }
  return ARTEFACTEN;
}

interface ToolResultaat {
  ok: boolean;
  data: Record<string, unknown> | null;
  error: string | null;
  code: string | null;
}

let berichtTeller = 0;

async function callTool(host: HeadlessHost, name: string, args: Record<string, unknown>): Promise<ToolResultaat> {
  const body = JSON.stringify({
    jsonrpc: '2.0',
    id: ++berichtTeller,
    method: 'tools/call',
    params: { name, arguments: args },
  });
  const raw = await host.handleMessage(body, host.buildContext());
  if (!raw) return { ok: false, data: null, error: 'leeg antwoord van de dispatcher', code: 'LEEG' };
  let res: unknown;
  try {
    res = JSON.parse(raw);
  } catch {
    return { ok: false, data: null, error: 'geen JSON van de dispatcher', code: 'PARSE' };
  }
  const r = res as { error?: { message?: unknown; code?: unknown }; result?: { structuredContent?: unknown; isError?: unknown; content?: { text?: string }[] } };
  if (r.error) {
    return { ok: false, data: null, error: String(r.error.message ?? r.error), code: String(r.error.code ?? 'RPC') };
  }
  const sc = r.result?.structuredContent as Record<string, unknown> | undefined;
  if (sc && typeof sc === 'object' && typeof sc.ok === 'boolean') {
    if (sc.ok === true) return { ok: true, data: sc, error: null, code: null };
    return { ok: false, data: sc, error: String(sc.error ?? 'toolfout'), code: String(sc.code ?? 'TOOL') };
  }
  if (r.result?.isError) {
    return { ok: false, data: null, error: String(r.result.content?.[0]?.text ?? 'isError'), code: 'TOOL' };
  }
  return { ok: true, data: null, error: null, code: null };
}

async function maakHost(root: string, vlaggen: boolean): Promise<HeadlessHost> {
  mkdirSync(join(root, '.data'), { recursive: true });
  const host = await createHeadlessHost({
    root,
    dataDir: join(root, '.data'),
    backup: false,
    readOnly: false,
    assets: {},
    discoveryDirs: [],
  });
  host.app.store.setState((s) => { s.ui.featureFlags = { ifcForeignContent: vlaggen, ifcx: vlaggen }; });
  return host;
}

function normaliseerSchrijfTijd(ifc: string): string {
  const stamp = /^FILE_NAME\('[^']*','([^']*)'/m.exec(ifc)?.[1];
  const zonderStamp = stamp ? ifc.split(`'${stamp}'`).join("'<tijd>'") : ifc;
  return zonderStamp
    .replace(/^(#\d+=IFCOWNERHISTORY\((?:[^,]*,){7})\d+\)/m, '$1<tijd>)')
    .replace(/(IFCPROPERTYSINGLEVALUE\('(?:CreatedAt|ModifiedAt)',\$,IFCTEXT\(')[^']*(')/g, '$1<tijd>$2');
}

function canonTekst(state: AppState): string {
  return normaliseerSchrijfTijd(writeIFC(buildWriteIFCInput(state, 'planOnly')));
}

function canonJson(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonJson);
  if (v !== null && typeof v === 'object') {
    const obj: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) obj[k] = canonJson((v as Record<string, unknown>)[k]);
    return obj;
  }
  return v;
}

function canonRegel(regel: string): string {
  return regel
    .replace(/#\d+/g, '#')
    .replace(/IFCTEXT\('((?:[^']|'')*)'\)/g, (heel, payload: string) => {
      const tekst = payload.replace(/''/g, "'");
      try {
        const parsed: unknown = JSON.parse(tekst);
        return `IFCTEXT('${JSON.stringify(canonJson(parsed)).replace(/'/g, "''")}')`;
      } catch {
        return heel;
      }
    });
}

function regelTellingen(tekst: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const regel of tekst.split('\n')) {
    const c = canonRegel(regel);
    m.set(c, (m.get(c) ?? 0) + 1);
  }
  return m;
}

function regelDiff(voor: string, na: string): string[] {
  const a = regelTellingen(voor);
  const b = regelTellingen(na);
  const uit: string[] = [];
  for (const [regel, n] of a) {
    const d = n - (b.get(regel) ?? 0);
    if (d > 0) uit.push(`alleen vóór opslag ×${d}: ${regel.slice(0, 220)}`);
  }
  for (const [regel, n] of b) {
    const d = n - (a.get(regel) ?? 0);
    if (d > 0) uit.push(`alleen ná heropenen ×${d}: ${regel.slice(0, 220)}`);
  }
  return uit.slice(0, 60);
}

interface OntwerpHerschrijving {
  pad: RegExp;
  reden: string;
}

const ONTWERP_HERSCHRIJVINGEN: OntwerpHerschrijving[] = [
  {
    pad: /IfcSchema(Unconfirmed|Confirmed)/,
    reden: 'ifcSchemaUnconfirmed is een step-only projectveld (saveKeyPlaces.ts): de IFCX-schrijver schrapt het bewust en de lezer zet het schema bevestigd; het schema zelf wijzigt niet',
  },
];

function oraakel1(voor: string, na: string): { ok: boolean; diffs: string[]; ontwerp: string[] } {
  const diffs = regelDiff(voor, na);
  const ontwerp: string[] = [];
  const rest: string[] = [];
  for (const d of diffs) {
    const hit = ONTWERP_HERSCHRIJVINGEN.find(h => h.pad.test(d));
    if (hit) ontwerp.push(`${d} — ${hit.reden}`);
    else rest.push(d);
  }
  return { ok: rest.length === 0, diffs: rest, ontwerp };
}

function entiteitType(regel: Buffer): string {
  const m = /^#(\d+)=([A-Za-z0-9_]+)/.exec(regel.toString('latin1').slice(0, 120));
  return m ? `${m[2]}#${m[1]}` : regel.toString('latin1').slice(0, 40);
}

interface Oraakel2Resultaat {
  vanToepassing: boolean;
  ok: boolean;
  ontbrekend: number;
  voorbeelden: string[];
  cKlasseAantal: number;
  verklaard: string[];
}

function oraakel2(bron: IfcSource | null | undefined, uitvoer: Buffer): Oraakel2Resultaat {
  const leeg: Oraakel2Resultaat = { vanToepassing: false, ok: true, ontbrekend: 0, voorbeelden: [], cKlasseAantal: 0, verklaard: [] };
  if (!bron || !hasForeignContent(bron)) return leeg;
  const { chunkStarts, chunkIds, classes, bytes } = bron;
  const klassePerId = new Map<number, number>();
  for (let i = 0; i < chunkIds.length; i++) if (chunkIds[i] > 0 && !klassePerId.has(chunkIds[i])) klassePerId.set(chunkIds[i], classes[i]);
  const uitvoerTekst = uitvoer.toString('latin1');
  const idsInUitvoer = new Set<number>();
  for (const m of uitvoerTekst.matchAll(/^#(\d+)=/gm)) idsInUitvoer.add(Number(m[1]));
  const ontbrekend: string[] = [];
  const verklaard: string[] = [];
  let cKlasse = 0;
  for (let i = 0; i + 1 < chunkStarts.length; i++) {
    const klasse = classes[i];
    if (klasse === 0 || klasse === 1) continue;
    if (chunkIds[i] <= 0) continue;
    if (klasse === 2) cKlasse++;
    const regel = Buffer.from(bytes.subarray(chunkStarts[i], chunkStarts[i + 1]));
    if (uitvoer.indexOf(regel) >= 0) continue;
    const refs = [...regel.toString('latin1').matchAll(/#(\d+)/g)].map(m => Number(m[1]));
    const verwijderdPlanningStuk = refs.some(id => klassePerId.get(id) === 1 && !idsInUitvoer.has(id));
    const label = `${entiteitType(regel)} (klasse ${['', 'P', 'C', 'A', 'V'][klasse] ?? klasse}): ${regel.toString('latin1').slice(0, 160)}`;
    if (verwijderdPlanningStuk) verklaard.push(label);
    else ontbrekend.push(label);
  }
  return {
    vanToepassing: true,
    ok: ontbrekend.length === 0,
    ontbrekend: ontbrekend.length,
    voorbeelden: ontbrekend.slice(0, 20),
    cKlasseAantal: cKlasse,
    verklaard: verklaard.slice(0, 20),
  };
}

interface BewerkResultaat {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  error: string | null;
}

interface RondeUitkomst {
  status: string;
  start: StartSpec;
  edits: EditSpec[];
  editResultaten: BewerkResultaat[];
  openOk: boolean;
  openError: string | null;
  exportOk: boolean;
  exportError: string | null;
  ifcxOk: boolean;
  ifcxError: string | null;
  heropenIfcOk: boolean;
  heropenIfcxOk: boolean;
  oraakel1Ifc: { ok: boolean; diffs: string[]; ontwerp: string[] } | null;
  oraakel1Ifcx: { ok: boolean; diffs: string[]; ontwerp: string[] } | null;
  oraakel2: Oraakel2Resultaat;
  modelInBron: boolean;
  ms: number;
}

interface SpeelOpties {
  round: number;
  rng: () => number;
  start: StartSpec;
  edits?: EditSpec[];
  werkRoot: string;
  vlaggen: boolean;
  pogingsLabel: string;
}

async function speelRonde(opts: SpeelOpties): Promise<RondeUitkomst> {
  const t0 = performance.now();
  const rondeMap = join(opts.werkRoot, `${opts.pogingsLabel}-ronde-${opts.round}`);
  rmSync(rondeMap, { recursive: true, force: true });
  mkdirSync(rondeMap, { recursive: true });
  const startPad = join(rondeMap, 'start.ifc');
  if (opts.start.soort === 'gegenereerd') {
    writeFileSync(startPad, gegenereerdeIfc(opts.start.genSeed, opts.start.grootte));
  } else {
    copyFileSync(opts.start.bestand!, startPad);
  }
  const hostA = await maakHost(rondeMap, opts.vlaggen);
  const open = await callTool(hostA, 'planner_import_schedule', { path: startPad });
  const basis: RondeUitkomst = {
    status: '',
    start: opts.start,
    edits: [],
    editResultaten: [],
    openOk: open.ok,
    openError: open.error,
    exportOk: false,
    exportError: null,
    ifcxOk: false,
    ifcxError: null,
    heropenIfcOk: false,
    heropenIfcxOk: false,
    oraakel1Ifc: null,
    oraakel1Ifcx: null,
    oraakel2: { vanToepassing: false, ok: true, ontbrekend: 0, voorbeelden: [], cKlasseAantal: 0, verklaard: [] },
    modelInBron: false,
    ms: 0,
  };
  if (!open.ok) {
    basis.status = 'open-geweigerd';
    basis.ms = performance.now() - t0;
    return basis;
  }
  const st = () => hostA.app.store.getState();
  basis.modelInBron = hasForeignContent(st().ifcSource) && st().ifcSource!.buildingModel;
  const edits = opts.edits ?? genereerEdits(st(), opts.rng);
  basis.edits = edits;
  for (const edit of edits) {
    const r = await callTool(hostA, edit.tool, edit.args);
    basis.editResultaten.push({ tool: edit.tool, args: edit.args, ok: r.ok, error: r.error });
  }
  await callTool(hostA, 'planner_get_project_info', {});
  const voor = canonTekst(st());
  const ifcPad = join(rondeMap, 'uit.ifc');
  const exportRes = await callTool(hostA, 'planner_export_ifc', { path: ifcPad, overwrite: true });
  basis.exportOk = exportRes.ok;
  basis.exportError = exportRes.error;
  if (!exportRes.ok) {
    basis.status = 'export-geweigerd';
    basis.ms = performance.now() - t0;
    return basis;
  }
  const ifcBytes = readFileSync(ifcPad);
  let ifcxPad: string | null = null;
  if (opts.vlaggen) {
    try {
      const invoer = buildWriteIFCInput(st(), 'planOnly');
      const refs = st().ifcxReferences;
      const job: IfcSaveJob = {
        kind: 'writer',
        input: refs ? { ...invoer, ...refs } : invoer,
        hashBytes: true,
        format: 'ifcx',
      };
      const output = await computeIfcOutputHere(job);
      if (output.content !== undefined) {
        ifcxPad = join(rondeMap, 'uit.ifcx');
        writeFileSync(ifcxPad, output.content, 'utf8');
        basis.ifcxOk = true;
      } else {
        basis.ifcxError = 'ifcx-uitvoer is bytes, geen tekst';
      }
    } catch (err) {
      basis.ifcxError = err instanceof Error ? err.message : String(err);
    }
  }
  const bron = st().ifcSource ?? null;
  basis.oraakel2 = oraakel2(bron, ifcBytes);
  const hostB = await maakHost(rondeMap, opts.vlaggen);
  const heropenIfc = await callTool(hostB, 'planner_import_schedule', { path: ifcPad });
  basis.heropenIfcOk = heropenIfc.ok;
  if (heropenIfc.ok) {
    await callTool(hostB, 'planner_get_project_info', {});
    basis.oraakel1Ifc = oraakel1(voor, canonTekst(hostB.app.store.getState()));
  } else {
    basis.oraakel1Ifc = { ok: false, diffs: [`heropenen mislukt: ${heropenIfc.error ?? 'onbekend'}`], ontwerp: [] };
  }
  if (ifcxPad) {
    try {
      const bytes = new Uint8Array(readFileSync(ifcxPad));
      const parsed = await parseOpenedFile({ name: 'uit.ifcx', bytes }, undefined, { ifcx: true });
      const hostC = await maakHost(rondeMap, opts.vlaggen);
      hostC.app.store.getState().openAsDocument(parsed, { name: 'uit.ifcx', ref: null, saveTarget: false });
      await callTool(hostC, 'planner_get_project_info', {});
      basis.heropenIfcxOk = true;
      basis.oraakel1Ifcx = oraakel1(voor, canonTekst(hostC.app.store.getState()));
    } catch (err) {
      basis.heropenIfcxOk = false;
      basis.oraakel1Ifcx = { ok: false, diffs: [`heropenen ifcx mislukt: ${err instanceof Error ? err.message : String(err)}`], ontwerp: [] };
    }
  }
  const falend =
    (basis.oraakel1Ifc !== null && !basis.oraakel1Ifc.ok) ||
    (basis.oraakel1Ifcx !== null && !basis.oraakel1Ifcx.ok) ||
    !basis.oraakel2.ok;
  basis.status = falend ? 'FAIL' : 'ok';
  basis.ms = performance.now() - t0;
  return basis;
}

function failed(u: RondeUitkomst): boolean {
  return u.status === 'FAIL';
}

async function shrink(opts: { round: number; start: StartSpec; edits: EditSpec[]; werkRoot: string; vlaggen: boolean; rng: () => number },pogingen: { teller: number }): Promise<{ edits: EditSpec[]; uitkomst: RondeUitkomst }> {
  let huidig = opts.edits;
  let beste = await speelRonde({ ...opts, edits: huidig, pogingsLabel: `k${pogingen.teller++}` });
  let n = 2;
  let replays = 1;
  const maxReplays = 40;
  while (huidig.length > 1 && replays < maxReplays) {
    const stukken: EditSpec[][] = [];
    const chunck = Math.ceil(huidig.length / n);
    for (let i = 0; i < huidig.length; i += chunck) stukken.push(huidig.slice(i, i + chunck));
    let verkleind = false;
    for (const stuk of stukken) {
      const kandidaat = huidig.filter(e => !stuk.includes(e));
      if (kandidaat.length >= huidig.length) continue;
      const u = await speelRonde({ ...opts, edits: kandidaat, pogingsLabel: `k${pogingen.teller++}` });
      replays++;
      if (failed(u)) {
        huidig = kandidaat;
        beste = u;
        n = Math.max(2, n - 1);
        verkleind = true;
        break;
      }
    }
    if (!verkleind) {
      if (n >= huidig.length) break;
      n = Math.min(huidig.length, n * 2);
    }
  }
  return { edits: huidig, uitkomst: beste };
}

function schrijfSamenvatting(): void {
  const runsPad = join(out, 'runs.jsonl');
  if (!existsSync(runsPad)) return;
  const lijnen = readFileSync(runsPad, 'utf8').split('\n').filter(l => l.trim() !== '');
  const records = lijnen.map(l => JSON.parse(l) as Record<string, unknown> & { status: string; vlaggen: boolean; oraakel1Ifc: { ok: boolean } | null; oraakel1Ifcx: { ok: boolean } | null; oraakel2: { ok: boolean; vanToepassing: boolean } | null; ms: number });
  const perVlag = (v: boolean) => records.filter(r => r.vlaggen === v);
  const tel = (rs: typeof records, f: (r: (typeof records)[number]) => boolean) => rs.filter(f).length;
  const ms = (rs: typeof records) => rs.map(r => r.ms).sort((a, b) => a - b);
  const mediaan = (arr: number[]) => arr.length === 0 ? 0 : arr[Math.floor(arr.length / 2)];
  const summary = {
    seed,
    pad: out,
    timestamp: new Date().toISOString(),
    totaal: records.length,
    perFlags: {
      on: {
        rondes: perVlag(true).length,
        ok: tel(perVlag(true), r => r.status === 'ok'),
        fail: tel(perVlag(true), r => r.status === 'FAIL'),
        openGeweigerd: tel(perVlag(true), r => r.status === 'open-geweigerd'),
        exportGeweigerd: tel(perVlag(true), r => r.status === 'export-geweigerd'),
        oraakel1Fail: tel(perVlag(true), r => (r.oraakel1Ifc !== null && !r.oraakel1Ifc.ok) || (r.oraakel1Ifcx !== null && !r.oraakel1Ifcx.ok)),
        oraakel2Toegepast: tel(perVlag(true), r => r.oraakel2 !== null && r.oraakel2.vanToepassing),
        oraakel2Fail: tel(perVlag(true), r => r.oraakel2 !== null && !r.oraakel2.ok),
        mediaanMsPerRonde: mediaan(ms(perVlag(true))),
      },
      off: {
        rondes: perVlag(false).length,
        ok: tel(perVlag(false), r => r.status === 'ok'),
        fail: tel(perVlag(false), r => r.status === 'FAIL'),
        openGeweigerd: tel(perVlag(false), r => r.status === 'open-geweigerd'),
        exportGeweigerd: tel(perVlag(false), r => r.status === 'export-geweigerd'),
        oraakel1Fail: tel(perVlag(false), r => (r.oraakel1Ifc !== null && !r.oraakel1Ifc.ok) || (r.oraakel1Ifcx !== null && !r.oraakel1Ifcx.ok)),
        oraakel2Toegepast: tel(perVlag(false), r => r.oraakel2 !== null && r.oraakel2.vanToepassing),
        oraakel2Fail: tel(perVlag(false), r => r.oraakel2 !== null && !r.oraakel2.ok),
        mediaanMsPerRonde: mediaan(ms(perVlag(false))),
      },
    },
    fails: readdirSync(out).filter(f => f.startsWith('fail-') && f.endsWith('.json')).sort(),
  };
  writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2));
}

async function main(): Promise<void> {
  (globalThis as Record<string, unknown>).document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => null }),
    documentElement: { dir: 'ltr', lang: 'nl', setAttribute() { }, style: {} },
  };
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
        const crash: RondeUitkomst = {
          status: 'crash',
          start,
          edits: [],
          editResultaten: [],
          openOk: false,
          openError: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
          exportOk: false,
          exportError: null,
          ifcxOk: false,
          ifcxError: null,
          heropenIfcOk: false,
          heropenIfcxOk: false,
          oraakel1Ifc: null,
          oraakel1Ifcx: null,
          oraakel2: { vanToepassing: false, ok: true, ontbrekend: 0, voorbeelden: [], cKlasseAantal: 0, verklaard: [] },
          modelInBron: false,
          ms: 0,
        };
        appendFileSync(runsPad, JSON.stringify({
          round, seed, vlaggen: vlaggenAan, start: { soort: start.soort, label: start.label },
          aantalEdits: 0, editResultaten: [], status: crash.status, openOk: false,
          openError: crash.openError, exportOk: false, exportError: null, ifcxOk: false, ifcxError: null,
          heropenIfcOk: false, heropenIfcxOk: false, oraakel1Ifc: null, oraakel1Ifcx: null,
          oraakel2: crash.oraakel2, modelInBron: false, ms: 0,
        }) + '\n');
        console.log(`ronde ${round}: crash (${crash.openError})`);
        continue;
      }
      const record = {
        round,
        seed,
        vlaggen: vlaggenAan,
        start: { soort: start.soort, label: start.label },
        aantalEdits: uitkomst.edits.length,
        editResultaten: uitkomst.editResultaten,
        status: uitkomst.status,
        openOk: uitkomst.openOk,
        openError: uitkomst.openError,
        exportOk: uitkomst.exportOk,
        exportError: uitkomst.exportError,
        ifcxOk: uitkomst.ifcxOk,
        ifcxError: uitkomst.ifcxError,
        heropenIfcOk: uitkomst.heropenIfcOk,
        heropenIfcxOk: uitkomst.heropenIfcxOk,
        oraakel1Ifc: uitkomst.oraakel1Ifc,
        oraakel1Ifcx: uitkomst.oraakel1Ifcx,
        oraakel2: uitkomst.oraakel2,
        modelInBron: uitkomst.modelInBron,
        ms: Math.round(uitkomst.ms),
      };
      appendFileSync(runsPad, JSON.stringify(record) + '\n');
      console.log(`ronde ${round}: ${uitkomst.status} (${start.soort} ${start.label}, ${uitkomst.edits.length} edits, ${Math.round(uitkomst.ms)} ms)`);
      if (failed(uitkomst)) {
        failTeller++;
        const gekrompen = await shrink({ round, start, edits: uitkomst.edits, werkRoot, vlaggen: vlaggenAan, rng: mulberry32((seed ^ Math.imul(round + 1, 0x9e3779b9)) >>> 0) }, pogingen);
        const failPad = join(out, `fail-${failTeller}.json`);
        writeFileSync(failPad, JSON.stringify({
          nummer: failTeller,
          seed,
          round,
          vlaggen: vlaggenAan,
          start: { soort: start.soort, label: start.label },
          editsOrigineel: uitkomst.edits,
          editsMinimaal: gekrompen.edits,
          editResultaten: gekrompen.uitkomst.editResultaten,
          oraakel1Ifc: gekrompen.uitkomst.oraakel1Ifc,
          oraakel1Ifcx: gekrompen.uitkomst.oraakel1Ifcx,
          oraakel2: gekrompen.uitkomst.oraakel2,
          heropenIfcOk: gekrompen.uitkomst.heropenIfcOk,
          heropenIfcxOk: gekrompen.uitkomst.heropenIfcxOk,
          ifcxError: gekrompen.uitkomst.ifcxError,
          exportError: gekrompen.uitkomst.exportError,
          openError: gekrompen.uitkomst.openError,
          pogingen: pogingen.teller,
          timestamp: new Date().toISOString(),
        }, null, 2));
        const rondeMap = join(werkRoot, `hoofd-ronde-${round}`);
        for (const f of ['uit.ifc', 'uit.ifcx']) {
          if (existsSync(join(rondeMap, f))) copyFileSync(join(rondeMap, f), join(out, `fail-${failTeller}.${f === 'uit.ifc' ? 'ifc' : 'ifcx'}`));
        }
        console.log(`  FAIL fail-${failTeller}.json (minimaal ${gekrompen.edits.length} edits na ${pogingen.teller} pogingen)`);
      }
    }
  } finally {
    schrijfSamenvatting();
    rmSync(werkRoot, { recursive: true, force: true });
  }
  console.log(`klaar: ${rounds} rondes, vlaggen ${flagsArg}, uitvoer in ${out}`);
}

await main();
