import { closeSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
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
import { writeIFC, writeIfcMergeLines, type WriteIFCInput, type WriterMergeIds } from '@/services/ifc/ifcWriter';
import { isLeafTask } from '@/utils/taskHierarchy';
import { hasForeignContent } from '@/services/ifc/foreign/ifcSource';
import type { IfcStepRepairs } from '@/services/ifc/planningRepairs';
import { parseOpenedFile } from '@/services/formatRegistry';
import { planningIdentityInput } from '@/services/ifc/foreign/planningIdentity';
import { orphanRowsWithoutId } from '@/services/ifc/foreign/sourceForm';
import { skipQuotedOrComment, splitStepArgs, type StepIndex } from '@/services/ifc/foreign/stepScanner';
import { scanForeignStep } from '@/services/ifc/foreign/oldOwnHeader';
import { projectIfcSchema } from '@/types/project';
import { classify } from '@/services/ifc/foreign/classify';
import { foreignScanFrom } from '@/services/ifc/foreign/foreignScan';
import { pristineFromScan } from '@/services/ifc/foreign/lossCheck';
import { goneStepIds } from '@/services/ifc/foreign/changeList';
import { PROP, ifcJson, ifcStr } from '@/services/ifc/ifcPsets';
import { decodeStepText } from '@/services/ifc/stepText';
import { controleerUitvoermap, controleerUitvoerpad, reserveerUitvoer } from './artefacten';
import { LIJST_ATTRIBUTEN } from './lijstAttributen.generated';
import { DAY_MEASURE_DURATIONS_PROP, DAY_MEASURE_LAGS_PROP, EXACT_FLOAT_PROP, EXACT_MINUTES_PROP, EXACT_MINUTE_LAGS_PROP } from '@/services/ifc/dayMeasureIo';

export const ROOT = process.cwd();

export function zetBrowserStub(): void {
  (globalThis as Record<string, unknown>).document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => null }),
    documentElement: { dir: 'ltr', lang: 'nl', setAttribute() { }, style: {} },
  };
}

export function mulberry32(s: number): () => number {
  let a = s >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function kies<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

export function heleGetal(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

export function lijstIfc(map: string): string[] {
  const uit: string[] = [];
  for (const naam of readdirSync(map).sort()) {
    const pad = join(map, naam);
    const st = statSync(pad);
    if (st.isDirectory()) uit.push(...lijstIfc(pad));
    else if (naam.toLowerCase().endsWith('.ifc')) uit.push(pad);
  }
  return uit;
}

export function gegenereerdeIfc(genSeed: number, grootte: number): string {
  const data = generateBenchmarkProject(grootte, { seed: genSeed });
  const leaves = data.tasks.filter(isLeafTask);
  const { sequences } = expandSummaryRelations(data.tasks, data.sequences);
  const solver = new CPMSolver(leaves, sequences, data.calendar, [data.calendar], solveOptionsFor(data.project));
  const result = solver.solve();
  if (!result || result.error) throw new Error(`benchmarkgenerator: rekenen mislukt: ${result?.error ?? 'geen resultaat'}`);
  applyCpmResult(data.tasks, result, { projectCalendar: data.calendar, calendars: [data.calendar] });
  return writeIFC(data);
}

export type StartSoort = 'vreemd' | 'voorbeeld' | 'gegenereerd';

export interface StartSpec {
  soort: StartSoort;
  bestand: string | null;
  label: string;
  genSeed: number;
  grootte: number;
}

function grootteKeuze(rng: () => number): number {
  return heleGetal(rng, 12, 60);
}

export function kiesStart(rng: () => number): StartSpec {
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
  const grootte = grootteKeuze(rng);
  return {
    soort: 'gegenereerd',
    bestand: null,
    label: `gegenereerd-${grootte}`,
    genSeed: heleGetal(rng, 1, 0x7fffffff),
    grootte,
  };
}

export interface EditSpec {
  volgnummer?: number;
  tool: string;
  args: Record<string, unknown>;
}

const SEQ_TYPEN = ['FINISH_START', 'START_START', 'FINISH_FINISH', 'START_FINISH'] as const;

export class GeneratorStand {
  private readonly weg = new Set<string>();
  private readonly ouder = new Map<string, string | null>();
  private readonly ooitOuder = new Set<string>();
  private readonly seqWeg = new Set<string>();
  private readonly toewijzingWeg = new Set<string>();
  private readonly faseGeworden = new Set<string>();
  private readonly typeVan = new Map<string, string>();
  private readonly toegevoegd: { p: string; s: string; t: string }[] = [];

  constructor(private readonly st: AppState) {
    for (const t of st.tasks) {
      this.ouder.set(t.id, t.parentId ?? null);
      if (t.childIds.length > 0) this.ooitOuder.add(t.id);
    }
  }

  taken() { return this.st.tasks.filter(t => !this.weg.has(t.id)); }
  bladeren() { return this.taken().filter(t => !this.ooitOuder.has(t.id)); }
  seqs() { return this.st.sequences.filter(s => !this.seqWeg.has(s.id) && !this.weg.has(s.predecessorId) && !this.weg.has(s.successorId)); }
  toewijzingen() {
    return this.st.assignments.filter(a => !this.weg.has(a.taskId) && !this.faseGeworden.has(a.taskId) && !this.toewijzingWeg.has(`${a.taskId}|${a.resourceId}`));
  }

  vrijeTypen(seq: { id: string; predecessorId: string; successorId: string }): (typeof SEQ_TYPEN)[number][] {
    const zelfde = (p: string, s: string) => p === seq.predecessorId && s === seq.successorId;
    return SEQ_TYPEN.filter(t => !this.seqs().some(o => o.id !== seq.id && zelfde(o.predecessorId, o.successorId) && (this.typeVan.get(o.id) ?? o.type) === t)
      && !this.toegevoegd.some(o => zelfde(o.p, o.s) && o.t === t));
  }

  private nakomelingen(id: string): string[] {
    const uit = [id];
    for (let i = 0; i < uit.length; i++) for (const [kind, o] of this.ouder) if (o === uit[i] && !this.weg.has(kind)) uit.push(kind);
    return uit;
  }

  private wordtOuder(id: string): void {
    this.ooitOuder.add(id);
    this.faseGeworden.add(id);
  }

  pasToe(edit: EditSpec): void {
    const a = edit.args as Record<string, unknown>;
    if (edit.tool === 'planner_delete_tasks') {
      for (const id of a.ids as string[]) for (const n of this.nakomelingen(id)) this.weg.add(n);
    } else if (edit.tool === 'planner_remove_dependencies') {
      for (const id of a.ids as string[]) this.seqWeg.add(id);
    } else if (edit.tool === 'planner_update_dependencies') {
      for (const u of a.updates as { seqId: string; type?: string }[]) if (u.type) this.typeVan.set(u.seqId, u.type);
    } else if (edit.tool === 'planner_add_dependencies') {
      for (const d of a.dependencies as { predecessorId: string; successorId: string; type: string }[]) this.toegevoegd.push({ p: d.predecessorId, s: d.successorId, t: d.type });
    } else if (edit.tool === 'planner_move_task') {
      const id = a.id as string;
      const naar = a.newParentId as string | null;
      if (naar !== null && this.nakomelingen(id).includes(naar)) return;
      this.ouder.set(id, naar);
      if (naar !== null) this.wordtOuder(naar);
    } else if (edit.tool === 'planner_add_tasks') {
      for (const t of a.tasks as { parentId?: string }[]) if (t.parentId) this.wordtOuder(t.parentId);
    } else if (edit.tool === 'planner_manage_assignments') {
      for (const act of a.actions as { action: string; taskId: string; resourceId: string }[]) {
        if (act.action === 'remove') this.toewijzingWeg.add(`${act.taskId}|${act.resourceId}`);
      }
    }
  }
}

export function genereerEdits(st: AppState, rng: () => number): EditSpec[] {
  const stand = new GeneratorStand(st);
  const ARTEFACTEN: EditSpec[] = [];
  const aantal = heleGetal(rng, 1, 5);
  const kalenders = [st.calendar, ...st.calendars].map(c => c.id);
  const resources = st.resources.map(r => ({ id: r.id, kosten: r.type === 'COST' }));
  for (let i = 0; i < aantal; i++) {
    if (i > 0) stand.pasToe(ARTEFACTEN[ARTEFACTEN.length - 1]);
    const taken = stand.taken();
    const bladeren = stand.bladeren();
    const seqs = stand.seqs();
    const toewijzingen = stand.toewijzingen();
    if (taken.length === 0) {
      ARTEFACTEN.push({
        tool: 'planner_add_tasks',
        args: { tasks: [{ tempId: `tmp-${i}-${heleGetal(rng, 100, 999)}`, name: `Eerste taak ${heleGetal(rng, 100, 999)}`, duration: heleGetal(rng, 1, 10), durationUnit: 'days' }] },
      });
      break;
    }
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
      const vrij = stand.vrijeTypen(seq);
      const velden: Record<string, unknown> = {};
      if (rng() < 0.5 && vrij.length > 0) velden.type = kies(rng, vrij);
      if (rng() < 0.5) velden.lag = rng() < 0.5 ? heleGetal(rng, 1, 4) : `-${heleGetal(rng, 1, 2)}`;
      if (Object.keys(velden).length === 0) {
        if (vrij.length > 0) velden.type = kies(rng, vrij);
        else velden.lag = heleGetal(rng, 1, 4);
      }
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
        ARTEFACTEN.push({
          tool: 'planner_manage_assignments',
          args: { actions: [{ action: 'remove', taskId: tw.taskId, resourceId: tw.resourceId }] },
        });
      } else {
        const resource = kies(rng, resources);
        ARTEFACTEN.push({
          tool: 'planner_manage_assignments',
          args: {
            actions: [{
              action: 'add',
              taskId: blad.id,
              resourceId: resource.id,
              ...(resource.kosten ? { costAmount: heleGetal(rng, 100, 5000) } : { unitsPerDay: Math.round(rng() * 15) / 10 + 0.5 }),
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

export interface ToolResultaat {
  ok: boolean;
  data: Record<string, unknown> | null;
  error: string | null;
  code: string | null;
  itemRejections: { id: string; reason: string }[];
}

export function losEditArgs(edit: EditSpec, st: AppState): Record<string, unknown> {
  if (edit.tool !== 'planner_manage_assignments') return edit.args;
  const actions = Array.isArray(edit.args.actions) ? (edit.args.actions as Record<string, unknown>[]) : [];
  const opgelost = actions.map(a => {
    if (a.action === 'remove' && typeof a.taskId === 'string' && typeof a.resourceId === 'string') {
      const tw = st.assignments.find(x => x.taskId === a.taskId && x.resourceId === a.resourceId);
      return { action: 'remove', assignmentId: tw ? tw.id : `onbekend-${a.taskId}-${a.resourceId}` };
    }
    return a;
  });
  return { ...edit.args, actions: opgelost };
}

let berichtTeller = 0;

export async function callTool(host: HeadlessHost, name: string, args: Record<string, unknown>): Promise<ToolResultaat> {
  const body = JSON.stringify({
    jsonrpc: '2.0',
    id: ++berichtTeller,
    method: 'tools/call',
    params: { name, arguments: args },
  });
  const raw = await host.handleMessage(body, host.buildContext());
  if (!raw) return { ok: false, data: null, error: 'leeg antwoord van de dispatcher', code: 'LEEG', itemRejections: [] };
  let res: unknown;
  try {
    res = JSON.parse(raw);
  } catch {
    return { ok: false, data: null, error: 'geen JSON van de dispatcher', code: 'PARSE', itemRejections: [] };
  }
  const r = res as { error?: { message?: unknown; code?: unknown }; result?: { structuredContent?: unknown; isError?: unknown; content?: { text?: string }[] } };
  if (r.error) {
    return { ok: false, data: null, error: String(r.error.message ?? r.error), code: String(r.error.code ?? 'RPC'), itemRejections: [] };
  }
  const sc = r.result?.structuredContent as Record<string, unknown> | undefined;
  if (sc && typeof sc === 'object' && typeof sc.ok === 'boolean') {
    const itemRejections = Array.isArray(sc.itemRejections)
      ? sc.itemRejections
        .filter((x): x is { id: string; reason: string } => !!x && typeof x === 'object' && typeof (x as { id?: unknown }).id === 'string' && typeof (x as { reason?: unknown }).reason === 'string')
        .map(x => ({ id: x.id, reason: x.reason }))
      : [];
    if (sc.ok === true) return { ok: true, data: sc, error: null, code: null, itemRejections };
    return { ok: false, data: sc, error: String(sc.error ?? 'toolfout'), code: String(sc.code ?? 'TOOL'), itemRejections };
  }
  if (r.result?.isError) {
    return { ok: false, data: null, error: String(r.result.content?.[0]?.text ?? 'isError'), code: 'TOOL', itemRejections: [] };
  }
  return { ok: true, data: null, error: null, code: null, itemRejections: [] };
}

export async function maakHost(root: string, vlaggen: boolean): Promise<HeadlessHost> {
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

const VASTE_KLOK = new Date('1970-01-01T00:00:00.000Z');

function sorteerSleutels(_sleutel: string, waarde: unknown): unknown {
  if (waarde !== null && typeof waarde === 'object' && !Array.isArray(waarde)) {
    return Object.fromEntries(Object.entries(waarde as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  }
  return waarde;
}

function losRefsOp(regel: string, resolutiePerId: Map<number, string>): string {
  let uit = '';
  let i = 0;
  while (i < regel.length) {
    const c = regel[i];
    if (c === "'") {
      let j = i + 1;
      while (j < regel.length) {
        if (regel[j] === "'") {
          if (regel[j + 1] === "'") { j += 2; continue; }
          j++;
          break;
        }
        j++;
      }
      uit += regel.slice(i, j);
      i = j;
      continue;
    }
    if (c === '/' && regel[i + 1] === '*') {
      const einde = regel.indexOf('*/', i + 2);
      const j = einde < 0 ? regel.length : einde + 2;
      uit += regel.slice(i, j);
      i = j;
      continue;
    }
    if (c === '#') {
      const m = /^#(\d+)/.exec(regel.slice(i));
      if (m) {
        const resolutie = resolutiePerId.get(Number(m[1]));
        uit += resolutie !== undefined ? `#${resolutie}` : m[0];
        i += m[0].length;
        continue;
      }
    }
    uit += c;
    i++;
  }
  return uit;
}

const GUID_ARG = /^#\d+=[A-Za-z0-9_]+\('([0-9A-Za-z_$]{22})',/;
const EERSTE_TEKST = /^#\d+=[A-Za-z0-9_]+\('((?:[^']|'')*)'/;

function rootGuidVan(regel: string | undefined): string | undefined {
  return regel ? GUID_ARG.exec(regel)?.[1] : undefined;
}

export function stapTekst(inhoud: string): string {
  return decodeStepText(inhoud.replace(/''/g, "'"));
}

const EIGENAAR_SOORTEN = ['task_', 'res_', 'seq_', 'cal_'] as const;

function eigenaarsVan(input: WriteIFCInput, idMap: ReadonlyMap<string, number>, regelPerId: ReadonlyMap<number, string>): Map<string, string> {
  const uit = new Map<string, string>();
  const dubbel = new Set<string>();
  const zet = (id: string, waarde: string) => {
    const eerder = uit.get(id);
    if (eerder !== undefined && eerder !== waarde) dubbel.add(id);
    uit.set(id, waarde);
  };
  const objecten: Record<(typeof EIGENAAR_SOORTEN)[number], readonly { id: string }[]> = {
    task_: input.tasks, res_: input.resources, seq_: input.sequences,
    cal_: [input.calendar, ...(input.resourceCalendars ?? [])],
  };
  for (const soort of EIGENAAR_SOORTEN) {
    for (const o of objecten[soort]) {
      const guid = rootGuidVan(regelPerId.get(idMap.get(soort + o.id) ?? -1));
      if (guid !== undefined) zet(o.id, guid);
    }
  }
  for (const a of input.assignments) {
    const naam = EERSTE_TEKST.exec(regelPerId.get(idMap.get(`_asgn_${a.taskId}_${a.id}`) ?? -1) ?? '')?.[1];
    if (naam !== undefined) zet(a.id, `inzet:${stapTekst(naam)}`);
  }
  for (const id of dubbel) uit.delete(id);
  return uit;
}

export function vervangIds(sleutel: string, vervanging: ReadonlyMap<string, string>): string {
  if (vervanging.size === 0) return sleutel;
  const begins = [0];
  const eindes: number[] = [];
  for (let i = 0; i < sleutel.length; i++) {
    if (sleutel[i] !== '_') continue;
    begins.push(i + 1);
    eindes.push(i);
  }
  eindes.push(sleutel.length);
  let uit = '';
  let vanaf = 0;
  for (const begin of begins) {
    if (begin < vanaf) continue;
    for (let k = eindes.length - 1; k >= 0 && eindes[k] > begin; k--) {
      const nieuw = vervanging.get(sleutel.slice(begin, eindes[k]));
      if (nieuw === undefined) continue;
      uit += sleutel.slice(vanaf, begin) + nieuw;
      vanaf = eindes[k];
      break;
    }
  }
  return uit + sleutel.slice(vanaf);
}

export interface ReplayAnkers {
  readonly domein: Map<string, string>;
  readonly guids: Map<string, string>;
}

export function legeAnkers(): ReplayAnkers {
  return { domein: new Map(), guids: new Map() };
}

export class CanonIdentiteitFout extends Error {
  constructor(identiteit: string, a: string, b: string) {
    super(`twee planningsrijen krijgen in de canon dezelfde identiteit ${identiteit}: ${a.slice(0, 160)} en ${b.slice(0, 160)}`);
    this.name = 'CanonIdentiteitFout';
  }
}

export interface CanonObject {
  readonly soort: ObjectSoort;
  readonly id: string;
  readonly merk: string | undefined;
}

export interface Canon {
  readonly tekst: string;
  readonly objecten: readonly CanonObject[];
  readonly guidPerSleutel: ReadonlyMap<string, string>;
}

export interface Heropend {
  readonly voor: Canon;
  readonly domein: ReadonlyMap<string, string>;
}

export const OBJECTSOORTEN = ['tasks', 'sequences', 'resources', 'calendars', 'baselines', 'assignments'] as const;
export type ObjectSoort = (typeof OBJECTSOORTEN)[number];

function objectSleutels(input: WriteIFCInput): { soort: ObjectSoort; id: string; sleutel: string }[] {
  const per: Record<ObjectSoort, { id: string; sleutel: string }[]> = {
    tasks: input.tasks.map(t => ({ id: t.id, sleutel: `task_${t.id}` })),
    sequences: input.sequences.map(q => ({ id: q.id, sleutel: `seq_${q.id}` })),
    resources: input.resources.map(r => ({ id: r.id, sleutel: `res_${r.id}` })),
    calendars: [input.calendar, ...(input.resourceCalendars ?? [])].map(c => ({ id: c.id, sleutel: `cal_${c.id}` })),
    baselines: (input.baselines ?? []).map(b => ({ id: b.id, sleutel: `_baseline_ws_${b.id}` })),
    assignments: input.assignments.map(a => ({ id: a.id, sleutel: `_asgn_${a.taskId}_${a.id}` })),
  };
  return OBJECTSOORTEN.flatMap(soort => per[soort].map(o => ({ soort, ...o })));
}

export function koppel(voor: readonly CanonObject[], na: readonly CanonObject[]): Map<string, string> {
  const uit = new Map<string, string>();
  for (const soort of OBJECTSOORTEN) {
    const vrij = voor.filter(o => o.soort === soort);
    const open = na.filter(o => o.soort === soort);
    const neem = (gelijk: (a: CanonObject, b: CanonObject) => boolean) => {
      for (const o of [...open]) {
        const k = vrij.findIndex(v => gelijk(v, o));
        if (k < 0) continue;
        uit.set(o.id, vrij[k].id);
        vrij.splice(k, 1);
        open.splice(open.indexOf(o), 1);
      }
    };
    neem((v, o) => v.id === o.id);
    neem((v, o) => v.merk !== undefined && v.merk === o.merk);
    neem(() => true);
  }
  return uit;
}

export function canonStand(input: WriteIFCInput, ankers?: ReplayAnkers, heropend?: Heropend): Canon {
  const ids = planningIdentityInput(input);
  const resourceCalendars = [...(ids.resourceCalendars ?? [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const ordered = { ...ids, resourceCalendars };
  const { lines, idMap } = writeIfcMergeLines(orphanRowsWithoutId(ordered), undefined as unknown as WriterMergeIds, VASTE_KLOK);
  const keyPerId = new Map<number, string>();
  for (const [key, id] of idMap) if (!keyPerId.has(id)) keyPerId.set(id, key);
  const regelPerId = new Map<number, string>();
  for (const regel of lines) {
    const m = /^#(\d+)=/.exec(regel);
    if (m) regelPerId.set(Number(m[1]), regel);
  }
  const eigenaars = eigenaarsVan(ordered, idMap, regelPerId);
  const resolutiePerId = new Map<number, string>();
  const regelPerIdentiteit = new Map<string, string>();
  const identiteitVan = (id: number, regel: string) => {
    const type = /^#\d+=([A-Za-z0-9_]+)\(/.exec(regel)?.[1] ?? '?';
    const sleutel = keyPerId.get(id);
    return `${type}:${sleutel === undefined ? `zonder-sleutel-${id}` : vervangIds(sleutel, eigenaars)}`;
  };
  const objecten: CanonObject[] = objectSleutels(ordered).map(({ soort, id, sleutel }) => {
    const stap = idMap.get(sleutel);
    const regel = stap === undefined ? undefined : regelPerId.get(stap);
    return { soort, id, merk: stap === undefined || regel === undefined ? undefined : identiteitVan(stap, regel) };
  });
  const domein = new Map(heropend?.domein ?? ankers?.domein ?? []);
  if (heropend && ankers) {
    for (const [naId, voorId] of koppel(heropend.voor.objecten, objecten)) {
      if (naId === voorId) continue;
      const naam = heropend.domein.get(voorId) ?? voorId;
      ankers.domein.set(naId, naam);
      domein.set(naId, naam);
    }
  }
  const guidPerSleutel = new Map<string, string>();
  for (const [id, regel] of regelPerId) {
    const identiteit = identiteitVan(id, regel);
    const eerder = regelPerIdentiteit.get(identiteit);
    if (eerder !== undefined) throw new CanonIdentiteitFout(identiteit, eerder, regel);
    regelPerIdentiteit.set(identiteit, regel);
    resolutiePerId.set(id, identiteit);
    const guid = rootGuidVan(regel);
    const sleutel = keyPerId.get(id);
    if (guid === undefined || sleutel === undefined) continue;
    const anker = vervangIds(sleutel, domein);
    guidPerSleutel.set(anker, guid);
    if (!ankers) continue;
    if (heropend) {
      const voorGuid = heropend.voor.guidPerSleutel.get(anker);
      if (voorGuid !== undefined ? voorGuid !== guid : anker !== sleutel) ankers.guids.set(guid, `${anker}${GLOBALID_GEWIJZIGD}`);
    } else if (anker !== sleutel) {
      ankers.guids.set(guid, anker);
    }
  }
  const regels = lines.map(regel => losRefsOp(regel, resolutiePerId));
  const exact = JSON.stringify(resourceCalendars, sorteerSleutels);
  return {
    tekst: `FILE_SCHEMA(('${projectIfcSchema(input.project)}'));\n${regels.join('\n')}\nresourceCalendars=${exact}`,
    objecten,
    guidPerSleutel,
  };
}

export type ProjectTijden = Pick<WriteIFCInput['project'], 'createdAt' | 'modifiedAt'>;

export async function gelezenTijden(bytes: Uint8Array, terugval: ProjectTijden): Promise<ProjectTijden> {
  const index = scanForeignStep(bytes);
  const { project } = await pristineFromScan(foreignScanFrom(index, classify(index), bytes), bytes, terugval);
  return { createdAt: project.createdAt, modifiedAt: project.modifiedAt };
}

export function canonDeel(input: WriteIFCInput, ankers?: ReplayAnkers): string {
  return canonStand(input, ankers).tekst;
}

export function canonTekst(state: AppState, ankers?: ReplayAnkers): string {
  return canonDeel(buildWriteIFCInput(state, 'planOnly'), ankers);
}

function canonJson(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonJson);
  if (v !== null && typeof v === 'object') {
    return Object.fromEntries(Object.keys(v as Record<string, unknown>).sort().map(k => [k, canonJson((v as Record<string, unknown>)[k])]));
  }
  return v;
}

export const JSON_EIGENSCHAPPEN: ReadonlySet<string> = new Set([
  PROP.TaskTypes.TaskTypes, PROP.StructureMeta.structure, PROP.Library.pool, PROP.Baselines.Baselines,
  PROP.Baselines.TaskGuids, PROP.Baselines.ComparedBaselineIds, PROP.SchedulingOptions.SchedulingOptions,
  PROP.SchedulingProfile.SchedulingProfile, PROP.Calendar.LibraryOrigin, PROP.Calendar.WorkingExceptionKeysV1,
  PROP.Calendar.WorkingExceptionIds, PROP.Calendar.P6NonWorkPenaltyDates,
  PROP.Sequences.P6StartAtPredecessorFinishBoundarySequenceGuids, PROP.Resource.LibraryOrigin, PROP.Timephased.Windows,
  PROP.DurationWalks.DurationWalks, PROP.ExternalLink.Links, PROP.TaskNotes.Notes, PROP.Splits.Splits, PROP.Contours.Contours,
  DAY_MEASURE_DURATIONS_PROP, EXACT_MINUTES_PROP, DAY_MEASURE_LAGS_PROP, EXACT_MINUTE_LAGS_PROP, EXACT_FLOAT_PROP,
]);

const PLANNERSNAAM_SLEUTELS = ['_cfv_', '_acid_', 'xerarchive_prop_', 'xerdoc_prop_'];
const EIGENSCHAP_KOP = '=IFCPROPERTYSINGLEVALUE(\'';
const JSON_WAARDE = /^((?:[^']|'')*)',\$,IFCTEXT\('((?:[^']|'')*)'\),\$\);$/;

function draagtJson(identiteit: string, naam: string): boolean {
  const sleutel = identiteit.slice('#IFCPROPERTYSINGLEVALUE:'.length);
  return JSON_EIGENSCHAPPEN.has(naam) && !PLANNERSNAAM_SLEUTELS.some(p => sleutel.startsWith(p));
}

function canonRegel(regel: string): string {
  if (!regel.startsWith('#IFCPROPERTYSINGLEVALUE:')) return regel;
  const kop = regel.indexOf(EIGENSCHAP_KOP);
  if (kop < 0) return regel;
  const m = JSON_WAARDE.exec(regel.slice(kop + EIGENSCHAP_KOP.length));
  if (!m || !draagtJson(regel.slice(0, kop), stapTekst(m[1]))) return regel;
  try {
    const parsed: unknown = JSON.parse(stapTekst(m[2]));
    return `${regel.slice(0, kop)}=IFCPROPERTYSINGLEVALUE(${ifcStr(stapTekst(m[1]))},$,IFCTEXT(${ifcJson(canonJson(parsed))}),$);`;
  } catch {
    return regel;
  }
}

function regelTellingen(tekst: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const regel of tekst.split('\n')) {
    const c = canonRegel(regel);
    m.set(c, (m.get(c) ?? 0) + 1);
  }
  return m;
}

export function regelDiff(voor: string, na: string): string[] {
  const a = regelTellingen(voor);
  const b = regelTellingen(na);
  const uit: string[] = [];
  for (const [regel, n] of a) {
    const d = n - (b.get(regel) ?? 0);
    if (d > 0) uit.push(`alleen vóór opslag ×${d}: ${regel}`);
  }
  for (const [regel, n] of b) {
    const d = n - (a.get(regel) ?? 0);
    if (d > 0) uit.push(`alleen ná heropenen ×${d}: ${regel}`);
  }
  return uit;
}

export interface Oraakel1Resultaat {
  ok: boolean;
  diffs: string[];
  ontwerp: string[];
  volledig?: string[];
}

const SCHEMA_RAAKvlak = 'ifcSchemaUnconfirmed is een step-only projectveld (saveKeyPlaces.ts): de IFCX-schrijver schrapt het bewust en de lezer zet het schema bevestigd; het schema zelf wijzigt niet';

const SCHEMA_ONBEVESTIGD = '#IFCPROPERTYSINGLEVALUE:_ps_ifcschemaunconfirmed';
const SCHEMA_BEVESTIGD = '#IFCPROPERTYSINGLEVALUE:_ps_ifcschemaconfirmed';
const SCHEMA_BEVESTIGD_REGEL = `${SCHEMA_BEVESTIGD}=IFCPROPERTYSINGLEVALUE('IfcSchemaConfirmed',$,IFCBOOLEAN(.T.),$);`;
const SCHEMA_ONBEVESTIGD_REGEL = /^#IFCPROPERTYSINGLEVALUE:_ps_ifcschemaunconfirmed=IFCPROPERTYSINGLEVALUE\('IfcSchemaUnconfirmed',\$,IFCLABEL\('(?:[^']|'')*'\),\$\);$/;
const PROJECTINSTELLINGEN_KOP = '#IFCPROPERTYSET:_pset_projset=IFCPROPERTYSET(';

function metLidVervangen(regel: string, oud: string, nieuw: string): string | null {
  if (!regel.startsWith(PROJECTINSTELLINGEN_KOP) || !regel.endsWith(');')) return null;
  const args = splitStepArgs(regel.slice(PROJECTINSTELLINGEN_KOP.length, -2));
  const lijst = args[4];
  if (args.length !== 5 || !lijst.startsWith('(') || !lijst.endsWith(')')) return null;
  const leden = splitStepArgs(lijst.slice(1, -1));
  if (leden.filter(lid => lid === oud).length !== 1) return null;
  return `${PROJECTINSTELLINGEN_KOP}${[...args.slice(0, 4), `(${leden.map(lid => (lid === oud ? nieuw : lid)).join(',')})`].join(',')});`;
}

export function verwachtNaIfcx(voor: string): { canon: string; ontwerp: string[] } {
  const regels = voor.split('\n');
  const schema = regels.findIndex(r => SCHEMA_ONBEVESTIGD_REGEL.test(r));
  const set = regels.findIndex(r => r.startsWith(PROJECTINSTELLINGEN_KOP));
  if (schema < 0 || set < 0) return { canon: voor, ontwerp: [] };
  const nieuweSet = metLidVervangen(regels[set], SCHEMA_ONBEVESTIGD, SCHEMA_BEVESTIGD);
  if (nieuweSet === null) return { canon: voor, ontwerp: [] };
  const uit = [...regels];
  uit[schema] = SCHEMA_BEVESTIGD_REGEL;
  uit[set] = nieuweSet;
  return { canon: uit.join('\n'), ontwerp: [`${regels[schema]} → ${SCHEMA_BEVESTIGD_REGEL} — ${SCHEMA_RAAKvlak}`] };
}

export function oraakel1(voor: string, na: string, modus: 'ifc' | 'ifcx' = 'ifc'): Oraakel1Resultaat {
  const kappen = (d: string) => (d.length > 400 ? `${d.slice(0, 400)}…` : d);
  const verwacht = modus === 'ifcx' ? verwachtNaIfcx(voor) : { canon: voor, ontwerp: [] };
  const rest = regelDiff(verwacht.canon, na);
  return { ok: rest.length === 0, diffs: rest.slice(0, 60).map(kappen), ontwerp: verwacht.ontwerp, volledig: rest };
}

function latin1(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
}

function latin1Bytes(s: string): Uint8Array {
  return Uint8Array.from(s, c => c.charCodeAt(0));
}

export interface BronKern {
  bytes: Uint8Array;
  classes: Uint8Array;
  stepRepairs?: IfcStepRepairs;
}

export interface Oraakel2Resultaat {
  vanToepassing: boolean;
  ok: boolean;
  diffKind: string;
  ontbrekend: number;
  gewijzigd: number;
  nieuw: number;
  nietEntiteit: number;
  volgorde: number;
  losgemaakt: number;
  aangehecht: number;
  herschikt: number;
  werk: number;
  voorbeelden: string[];
  signatuur: string[];
  cKlasseAantal: number;
  verklaard: string[];
  toegestaan: number;
}

export function leegOraakel2(): Oraakel2Resultaat {
  return {
    vanToepassing: false, ok: true, diffKind: '', ontbrekend: 0, gewijzigd: 0, nieuw: 0, nietEntiteit: 0, volgorde: 0, losgemaakt: 0, aangehecht: 0, herschikt: 0, werk: 0,
    voorbeelden: [], signatuur: [], cKlasseAantal: 0, verklaard: [], toegestaan: 0,
  };
}

const KLASSE_NAMEN = ['', 'P', 'C', 'A', 'V'];

function zelfdeBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export type LedenPerRelatie = ReadonlyMap<number, ReadonlySet<number>>;

export interface Vertrekrecht {
  readonly moet: LedenPerRelatie;
  readonly mag: LedenPerRelatie;
}

export const GEEN_VERTREK: Vertrekrecht = { moet: new Map(), mag: new Map() };

export function vertrekVast(moet: LedenPerRelatie): Vertrekrecht {
  return { moet, mag: moet };
}

interface Lid { readonly id: number; readonly van: number; readonly tot: number }

interface StukDelen {
  readonly enkel: readonly number[];
  readonly lijsten: readonly (readonly Lid[])[];
  readonly overig: readonly number[];
}

function leesGetal(bytes: Uint8Array, k: number): number {
  while (bytes[k] >= 48 && bytes[k] <= 57) k++;
  return k;
}

function stukDelen(bytes: Uint8Array, index: StepIndex, rij: number): StukDelen {
  const enkel: number[] = [], overig: number[] = [], lijsten: Lid[][] = [];
  let diepte = 0, lijst: Lid[] | null = null, zuiver = true;
  const einde = index.end(rij);
  let pos = index.entityStart(rij);
  while (pos < einde && bytes[pos] !== 61) pos++;
  for (; pos < einde; pos++) {
    const c = bytes[pos];
    if (c === 39 || (c === 47 && bytes[pos + 1] === 42)) {
      if (c === 39 && diepte >= 2) zuiver = false;
      pos = skipQuotedOrComment(bytes, pos) - 1;
      continue;
    }
    if (c === 40) {
      diepte++;
      if (diepte === 2) { lijst = []; zuiver = true; }
      else if (diepte > 2) zuiver = false;
      continue;
    }
    if (c === 41) {
      if (diepte === 2 && lijst) {
        if (zuiver) lijsten.push(lijst);
        else overig.push(...lijst.map(l => l.id));
        lijst = null;
      }
      diepte--;
      continue;
    }
    if (c === 35 && diepte >= 1) {
      const tot = leesGetal(bytes, pos + 1);
      if (tot === pos + 1) continue;
      const id = Number(latin1(bytes.subarray(pos + 1, tot)));
      if (diepte === 1) enkel.push(id);
      else if (diepte === 2 && lijst) lijst.push({ id, van: pos, tot });
      else overig.push(id);
      pos = tot - 1;
      continue;
    }
    if (diepte === 2 && c !== 44 && !isStepSpatie(c)) zuiver = false;
  }
  return { enkel, lijsten, overig };
}

function isStepSpatie(c: number): boolean {
  return c === 32 || c === 9 || c === 10 || c === 13;
}

export type Oordeel =
  | { readonly soort: 'gelijk' }
  | { readonly soort: 'ingekort'; readonly vertrokken: readonly number[] }
  | { readonly soort: 'fout'; readonly reden: string };

export interface VreemdeRegel {
  readonly vervallen: ReadonlySet<number>;
  oordeel(rij: number, uitvoer: Uint8Array, uitIndex: StepIndex, uitRij: number): Oordeel;
}

function geknipt(bytes: Uint8Array, index: StepIndex, rij: number, d: StukDelen, eruit: readonly ReadonlySet<number>[]): string {
  const knippen = d.lijsten.flatMap((lijst, l) => {
    const eerste = lijst.findIndex((_, n) => !eruit[l].has(n));
    return lijst.flatMap((lid, n) => {
      if (!eruit[l].has(n)) return [];
      return n < eerste ? [[lid.van, lijst[n + 1].van]] : [[lijst[n - 1].tot, lid.tot]];
    });
  }).sort((a, b) => a[0] - b[0]);
  let uit = '', vanaf = index.start(rij);
  for (const [van, tot] of knippen) {
    uit += latin1(bytes.subarray(vanaf, Math.max(vanaf, van)));
    vanaf = Math.max(vanaf, tot);
  }
  return uit + latin1(bytes.subarray(vanaf, index.end(rij)));
}

function verwijderdePlekken(bron: readonly Lid[], uit: readonly Lid[]): Set<number> | null {
  const eruit = new Set<number>();
  let k = 0;
  bron.forEach((lid, n) => {
    if (k < uit.length && uit[k].id === lid.id) k++;
    else eruit.add(n);
  });
  return k === uit.length ? eruit : null;
}

export function vreemdeRegel(
  bytes: Uint8Array, index: StepIndex, classes: Uint8Array, verdwenen: ReadonlySet<number>, vertrek: Vertrekrecht,
  inUitvoer: (id: number) => boolean = () => true,
): VreemdeRegel {
  const delen = new Map<number, StukDelen>();
  for (let i = 0; i < index.count; i++) if (index.isEntity(i) && classes[i] >= 2) delen.set(i, stukDelen(bytes, index, i));
  const weg = new Set(verdwenen);
  const vervallen = new Set<number>();
  const moetWeg = (rel: number, lid: number) => weg.has(lid) || vertrek.moet.get(rel)?.has(lid) === true;
  const magWeg = (rel: number, lid: number) => moetWeg(rel, lid) || vertrek.mag.get(rel)?.has(lid) === true;
  for (let veranderd = true; veranderd;) {
    veranderd = false;
    for (const [i, d] of delen) {
      const rel = Number(index.id(i));
      if (vervallen.has(rel)) continue;
      const verplicht = d.enkel.some(r => weg.has(r)) || d.lijsten.some(l => l.length > 0 && l.every(lid => moetWeg(rel, lid.id)));
      const toegestaan = !inUitvoer(rel) && d.lijsten.some(l => l.length > 0 && l.every(lid => magWeg(rel, lid.id)));
      if (!verplicht && !toegestaan) continue;
      vervallen.add(rel);
      weg.add(rel);
      veranderd = true;
    }
  }
  return {
    vervallen,
    oordeel(rij: number, uitvoer: Uint8Array, uitIndex: StepIndex, uitRij: number): Oordeel {
      const rel = Number(index.id(rij));
      const bronTekst = latin1(bytes.subarray(index.start(rij), index.end(rij)));
      const uitTekst = latin1(uitvoer.subarray(uitIndex.start(uitRij), uitIndex.end(uitRij)));
      if (vervallen.has(rel)) return { soort: 'fout', reden: 'vervalt volgens §4.7 maar staat er nog' };
      const d = delen.get(rij);
      if (!d) return bronTekst === uitTekst ? { soort: 'gelijk' } : { soort: 'fout', reden: 'gewijzigd' };
      const verplicht = d.lijsten.flatMap(lijst => lijst.filter(lid => moetWeg(rel, lid.id)).map(lid => lid.id));
      if (bronTekst === uitTekst) {
        return verplicht.length === 0 ? { soort: 'gelijk' } : { soort: 'fout', reden: `houdt ${verplicht.map(id => `#${id}`).join(',')}, dat moest vertrekken` };
      }
      if (d.overig.some(r => weg.has(r))) return { soort: 'fout', reden: 'gewijzigd, en een verwijzing buiten een zuivere ledenlijst verdween' };
      const u = stukDelen(uitvoer, uitIndex, uitRij);
      if (u.lijsten.length !== d.lijsten.length) return { soort: 'fout', reden: 'gewijzigd: andere ledenlijsten' };
      const eruit: Set<number>[] = [];
      const vertrokken: number[] = [];
      for (let l = 0; l < d.lijsten.length; l++) {
        const plekken = verwijderdePlekken(d.lijsten[l], u.lijsten[l]);
        if (!plekken) return { soort: 'fout', reden: 'gewijzigd: een ledenlijst kreeg een ander of nieuw lid' };
        if (plekken.size === d.lijsten[l].length) return { soort: 'fout', reden: 'een ledenlijst raakte leeg terwijl het stuk bleef staan' };
        for (const n of plekken) {
          const lid = d.lijsten[l][n].id;
          if (!magWeg(rel, lid)) return { soort: 'fout', reden: `lid #${lid} vertrok zonder vertrekrecht` };
          vertrokken.push(lid);
        }
        const blijft = d.lijsten[l].filter((lid, n) => !plekken.has(n) && moetWeg(rel, lid.id));
        if (blijft.length > 0) return { soort: 'fout', reden: `houdt ${blijft.map(lid => `#${lid.id}`).join(',')}, dat moest vertrekken` };
        eruit.push(plekken);
      }
      if (geknipt(bytes, index, rij, d, eruit) !== uitTekst) return { soort: 'fout', reden: 'gewijzigd buiten de vertrokken leden' };
      return { soort: 'ingekort', vertrokken };
    },
  };
}

export interface BehoudenStuk {
  readonly naam: string;
  readonly bron: number;
  readonly uit: number;
}

export function bronvolgordeFouten(behouden: readonly BehoudenStuk[]): string[] {
  const fouten: string[] = [];
  let verste: BehoudenStuk | null = null;
  for (const rij of [...behouden].sort((a, b) => a.bron - b.bron)) {
    if (verste && rij.uit < verste.uit) fouten.push(`${rij.naam} staat in de uitvoer vóór ${verste.naam}, in de bron erna`);
    else verste = rij;
  }
  return fouten;
}

const STEP_VERWIJZING = /'(?:[^']|'')*'|\/\*[\s\S]*?\*\/|#(\d+)/g;

export function rootGlobalId(index: StepIndex, r: number): string {
  const args = index.argTokens(r);
  if (!args || args.length < 2) return '';
  const gid = args[0].trim();
  return /^'[0-9A-Za-z_$]{22}'$/.test(gid) && /^(#\d+|\$)$/.test(args[1].trim()) ? gid.slice(1, -1) : '';
}

export function stepIdentiteiten(bytes: Uint8Array, index: StepIndex, hersteldeTaakGlobalIds?: ReadonlyMap<string, string>): string[] {
  const id = new Array<string>(index.count).fill('');
  const staat = new Uint8Array(index.count);
  const bereken = (r: number): string => {
    const type = index.type(r);
    const gid = (type === 'IFCTASK' ? hersteldeTaakGlobalIds?.get(index.id(r)) : undefined) ?? rootGlobalId(index, r);
    if (gid) return `G|${type}|${gid}`;
    const tekst = latin1(bytes.subarray(index.start(r), index.end(r))).replace(/^\s*#\d+\s*=\s*/, '').trimEnd()
      .replace(STEP_VERWIJZING, (stuk, nummer: string | undefined) => {
        if (nummer === undefined) return stuk;
        const doel = index.chunkOf(nummer);
        if (doel < 0) return '#?';
        return staat[doel] === 2 ? `#{${id[doel]}}` : `#{@${index.type(doel)}}`;
      });
    return `H|${index.type(r)}|${createHash('sha256').update(tekst).digest('hex').slice(0, 32)}`;
  };
  for (let begin = 0; begin < index.count; begin++) {
    if (!index.isEntity(begin) || staat[begin] === 2) continue;
    const stapel = [begin];
    while (stapel.length > 0) {
      const r = stapel[stapel.length - 1];
      if (staat[r] === 0) {
        staat[r] = 1;
        for (let k = index.outStart(r); k < index.outEnd(r); k++) {
          const doel = index.outTarget(k);
          if (doel >= 0 && staat[doel] === 0) stapel.push(doel);
        }
      } else {
        stapel.pop();
        if (staat[r] === 1) {
          id[r] = bereken(r);
          staat[r] = 2;
        }
      }
    }
  }
  return id;
}

interface Binding {
  readonly sleutel: string;
  readonly pad: readonly number[];
}

export function lijstAttributen(bytes: Uint8Array, index: StepIndex): Readonly<Record<string, readonly number[]>> {
  let eind = bytes.length;
  for (let r = 0; r < index.count; r++) if (index.isEntity(r)) {
    eind = index.start(r);
    break;
  }
  const schema = /FILE_SCHEMA\s*\(\s*\(\s*'([A-Za-z0-9_]*)'/.exec(latin1(bytes.subarray(0, eind)))?.[1].toUpperCase() ?? '';
  if (schema.startsWith('IFC2X3')) return LIJST_ATTRIBUTEN.IFC2X3;
  if (schema.startsWith('IFC4X3') || !schema.startsWith('IFC4')) return LIJST_ATTRIBUTEN.IFC4X3_ADD2;
  return LIJST_ATTRIBUTEN.IFC4;
}

export interface BindingContext {
  readonly index: StepIndex;
  readonly lijsten: Readonly<Record<string, readonly number[]>>;
  readonly ids: readonly string[];
  readonly klassen: Uint8Array;
  readonly memo: Map<number, Binding[]>;
  readonly werk: { stappen: number };
  readonly wortels: Set<number>;
}

function inkomend(c: BindingContext, r: number): { readonly bron: number; readonly arg: number }[] {
  const uit: { bron: number; arg: number }[] = [];
  for (let k = c.index.inStart(r); k < c.index.inEnd(r); k++) {
    c.werk.stappen++;
    const bron = c.index.inSource(k);
    if (c.klassen[r] === 2 && c.klassen[bron] === 1) continue;
    uit.push({ bron, arg: c.index.inArg(k) });
  }
  return uit;
}

function ankerBindingen(c: BindingContext, r: number, boven: readonly { readonly bron: number; readonly arg: number }[]): Binding[] {
  const uit: Binding[] = [{ sleutel: c.ids[r], pad: [r] }];
  if (boven.length === 0) c.wortels.add(r);
  for (const { bron: q, arg } of boven) {
    if (inkomend(c, q).length > 0) continue;
    c.wortels.add(q);
    uit.push({ sleutel: `${c.ids[r]}<${c.ids[q]}@${arg}`, pad: [r, q] });
  }
  return uit;
}

function verwijzingen(index: StepIndex, ids: readonly string[], werk: { stappen: number }, rijen: readonly number[], alleenRoot: boolean, lijsten: Readonly<Record<string, readonly number[]>>): Map<string, number[][]> {
  const uit = new Map<string, number[][]>();
  const voeg = (sleutel: string, pad: number[]) => {
    const lijst = uit.get(sleutel);
    if (lijst) lijst.push(pad);
    else uit.set(sleutel, [pad]);
  };
  for (const q of rijen) {
    const geordend = lijsten[index.type(q)] ?? [];
    for (let m = index.outStart(q); m < index.outEnd(q); m++) {
      werk.stappen++;
      const t = index.outTarget(m);
      if (t < 0 || (alleenRoot && rootGlobalId(index, t) === '')) continue;
      const arg = index.outArg(m);
      voeg(`naar@${arg}:${ids[t]}`, [q, t]);
      if (geordend.includes(arg)) voeg(`reeks@${arg}`, [q, t]);
    }
  }
  return uit;
}

export function reeksBlijft(bron: readonly string[], weg: readonly boolean[], uit: readonly string[], werk: { stappen: number }): boolean {
  const vertrokken = bron.length - uit.length;
  if (vertrokken < 0) return false;
  let bereik = new Uint8Array(vertrokken + 1);
  bereik[0] = 1;
  for (let i = 0; i < bron.length; i++) {
    const volgende = new Uint8Array(vertrokken + 1);
    let iets = false;
    for (let s = Math.max(0, i - uit.length); s <= Math.min(vertrokken, i); s++) {
      werk.stappen++;
      if (!bereik[s]) continue;
      if (bron[i] === uit[i - s]) volgende[s] = 1;
      if (weg[i] && s < vertrokken) volgende[s + 1] = 1;
      iets ||= volgende[s] === 1 || (s < vertrokken && volgende[s + 1] === 1);
    }
    if (!iets) return false;
    bereik = volgende;
  }
  return bereik[vertrokken] === 1;
}

export function bindingen(c: BindingContext, doel: number): Map<string, number[][]> {
  c.werk.stappen++;
  const memo = c.memo;
  const opStapel = new Set<number>();
  let kringen = 0;
  const omhoog = (r: number): Binding[] => {
    const al = memo.get(r);
    if (al) return al;
    c.werk.stappen++;
    const boven = inkomend(c, r);
    if (rootGlobalId(c.index, r) !== '' || boven.length === 0) {
      const eigen = ankerBindingen(c, r, boven);
      memo.set(r, eigen);
      return eigen;
    }
    if (opStapel.has(r)) {
      kringen++;
      return [];
    }
    opStapel.add(r);
    const kapVoor = kringen;
    const uit: Binding[] = [];
    for (const { bron: s, arg } of boven) {
      for (const b of omhoog(s)) {
        c.werk.stappen++;
        uit.push({ sleutel: `${c.index.type(s)}@${arg}>${b.sleutel}`, pad: [r, ...b.pad] });
      }
    }
    opStapel.delete(r);
    if (kringen === kapVoor) memo.set(r, uit);
    return uit;
  };
  const uit = new Map<string, number[][]>();
  const voegToe = (sleutel: string, pad: number[]) => {
    c.werk.stappen++;
    const lijst = uit.get(sleutel);
    if (lijst) lijst.push(pad);
    else uit.set(sleutel, [pad]);
  };
  for (const { bron: r, arg } of inkomend(c, doel)) {
    for (const b of omhoog(r)) voegToe(`${c.index.type(r)}@${arg}>${b.sleutel}`, [...b.pad]);
  }
  for (const [sleutel, paden] of verwijzingen(c.index, c.ids, c.werk, [doel], false, c.lijsten)) for (const pad of paden) voegToe(sleutel, pad);
  return uit;
}

export function gewisteSluiting(index: StepIndex, classes: Uint8Array, verdween: ReadonlySet<number>): Uint8Array {
  const dood = new Uint8Array(index.count);
  for (const stepId of verdween) {
    const r = index.chunkOf(String(stepId));
    if (r >= 0) dood[r] = 1;
  }
  for (let veranderd = true; veranderd;) {
    veranderd = false;
    for (let r = 0; r < index.count; r++) {
      if (dood[r] || !index.isEntity(r) || classes[r] !== 1) continue;
      const perArg = new Map<number, boolean>();
      for (let k = index.outStart(r); k < index.outEnd(r); k++) {
        const t = index.outTarget(k);
        if (t < 0) continue;
        perArg.set(index.outArg(k), (perArg.get(index.outArg(k)) ?? true) && dood[t] === 1);
      }
      let inkomend = 0, inkomendDood = 0;
      for (let k = index.inStart(r); k < index.inEnd(r); k++) {
        inkomend++;
        if (dood[index.inSource(k)]) inkomendDood++;
      }
      if ([...perArg.values()].some(Boolean) || (inkomend > 0 && inkomend === inkomendDood)) {
        dood[r] = 1;
        veranderd = true;
      }
    }
  }
  return dood;
}

function identiteitLabel(index: StepIndex, ids: readonly string[], r: number): string {
  const gid = rootGlobalId(index, r);
  if (gid) return `${index.type(r)} '${gid}'`;
  const tekst = index.globalId(r);
  const hash = ids[r].slice(ids[r].lastIndexOf('|') + 1, ids[r].lastIndexOf('|') + 13);
  return tekst ? `${index.type(r)} '${tekst}' ${hash}` : `${index.type(r)} ${hash}`;
}

export function oraakel2(bron: BronKern, uitvoer: Uint8Array, verdween: ReadonlySet<number> = new Set(), vertrek: Vertrekrecht = GEEN_VERTREK): Oraakel2Resultaat {
  const leeg = leegOraakel2();
  const si = scanForeignStep(bron.bytes);
  const classes = bron.classes;
  if (!classes.some(c => c >= 2)) return leeg;
  let oi: StepIndex;
  try {
    oi = scanForeignStep(uitvoer);
  } catch (err) {
    const melding = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { ...leeg, vanToepassing: true, ok: false, diffKind: 'scanner-uitvoer', signatuur: [`scanner weigert de uitvoer: ${melding}`], voorbeelden: [melding] };
  }
  const oc = classify(oi);
  const outPerId = new Map<string, number>();
  for (let j = 0; j < oi.count; j++) {
    if (!oi.isEntity(j)) continue;
    const id = oi.id(j);
    if (!outPerId.has(id)) outPerId.set(id, j);
  }
  const regel = vreemdeRegel(bron.bytes, si, classes, verdween, vertrek, id => outPerId.has(String(id)));
  const signatuur: string[] = [];
  const ontbrekend: string[] = [];
  const gewijzigd: string[] = [];
  const nieuw: string[] = [];
  const nietEntiteit: string[] = [];
  const verklaard: string[] = [];
  const volgorde: string[] = [];
  const behouden: BehoudenStuk[] = [];
  let toegestaan = 0;
  let cKlasse = 0;
  if (oi.lineEnding !== si.lineEnding) {
    nietEntiteit.push(`regeleinde ${JSON.stringify(oi.lineEnding)} in plaats van ${JSON.stringify(si.lineEnding)}`);
    signatuur.push(`regeleinde: bron=${JSON.stringify(si.lineEnding)} uitvoer=${JSON.stringify(oi.lineEnding)}`);
  }
  const platte = (index: StepIndex): number[] => {
    const uit: number[] = [];
    for (let i = 0; i < index.count; i++) if (!index.isEntity(i)) uit.push(i);
    return uit;
  };
  const sp = platte(si);
  const op = platte(oi);
  if (sp.length !== op.length) {
    nietEntiteit.push(`${op.length} stukken zonder entiteit in plaats van ${sp.length}`);
    signatuur.push(`aantal niet-entiteit-stukken: bron=${sp.length} uitvoer=${op.length}`);
  }
  for (let k = 0; k < Math.min(sp.length, op.length); k++) {
    behouden.push({ naam: `stuk ${k + 1} (${si.kind(sp[k])})`, bron: sp[k], uit: op[k] });
    const bronChunk = bron.bytes.subarray(si.start(sp[k]), si.end(sp[k]));
    const outChunk = uitvoer.subarray(oi.start(op[k]), oi.end(op[k]));
    if (!zelfdeBytes(bronChunk, outChunk)) {
      const b = latin1(bronChunk);
      const o = latin1(outChunk);
      nietEntiteit.push(`stuk ${k + 1} (${si.kind(sp[k])}) is anders: bron=${b.slice(0, 160)}`);
      signatuur.push(`niet-entiteit stuk ${k + 1} (${si.kind(sp[k])}) bron=<${b}> uitvoer=<${o}>`);
    }
  }
  const vergeleken = new Set<number>();
  for (let i = 0; i < si.count; i++) {
    if (!si.isEntity(i)) continue;
    const id = si.id(i);
    const klasse = classes[i];
    if (klasse < 2) continue;
    if (klasse === 2) cKlasse++;
    const bronChunkTekst = latin1(bron.bytes.subarray(si.start(i), si.end(i)));
    const label = `#${id} (${si.type(i)}, klasse ${KLASSE_NAMEN[klasse] ?? klasse}): ${bronChunkTekst.slice(0, 160)}`;
    const j = outPerId.get(id);
    if (j === undefined) {
      const refs: number[] = [];
      for (let k = si.outStart(i); k < si.outEnd(i); k++) {
        const t = si.outTarget(k);
        if (t >= 0) refs.push(Number(si.id(t)));
      }
      if (regel.vervallen.has(Number(id))) {
        verklaard.push(`${label} — vervalt volgens de regel van §4.7`);
      } else {
        ontbrekend.push(label);
        signatuur.push(`ontbrekend #${id} (${si.type(i)}) bron=<${bronChunkTekst}> refs=[${refs.join(',')}]`);
      }
      continue;
    }
    vergeleken.add(j);
    behouden.push({ naam: `#${id}`, bron: i, uit: j });
    const oordeel = regel.oordeel(i, uitvoer, oi, j);
    if (oordeel.soort === 'fout') {
      const outChunkTekst = latin1(uitvoer.subarray(oi.start(j), oi.end(j)));
      gewijzigd.push(`${label} — ${oordeel.reden}`);
      signatuur.push(`gewijzigd #${id} (${si.type(i)}) ${oordeel.reden} bron=<${bronChunkTekst}> uitvoer=<${outChunkTekst}>`);
    } else if (oordeel.soort === 'ingekort') {
      toegestaan++;
      verklaard.push(`${label} — alleen de leden met vertrekrecht uit de ledenlijst (${oordeel.vertrokken.map(v => `#${v}`).join(',')})`);
    }
  }
  for (let j = 0; j < oi.count; j++) {
    if (!oi.isEntity(j)) continue;
    const id = oi.id(j);
    if (vergeleken.has(j)) continue;
    if (oc.classes[j] === 1) continue;
    const outChunkTekst = latin1(uitvoer.subarray(oi.start(j), oi.end(j)));
    nieuw.push(`#${id} (${oi.type(j)}, klasse ${KLASSE_NAMEN[oc.classes[j]] ?? oc.classes[j]})`);
    signatuur.push(`nieuw #${id} (${oi.type(j)}) klasse ${KLASSE_NAMEN[oc.classes[j]] ?? oc.classes[j]} uitvoer=<${outChunkTekst}>`);
  }
  const losgemaakt: string[] = [];
  const aangehecht: string[] = [];
  const herschikt: string[] = [];
  const bronIds = stepIdentiteiten(bron.bytes, si, bron.stepRepairs?.globalIds);
  const uitIds = stepIdentiteiten(uitvoer, oi);
  const dood = gewisteSluiting(si, classes, verdween);
  const magWeg = (r: number) => dood[r] === 1 || regel.vervallen.has(Number(si.id(r)));
  const werk = { stappen: 0 };
  const kapbaar = new Set<string>();
  for (let r = 0; r < si.count; r++) {
    werk.stappen++;
    if (!si.isEntity(r) || si.inStart(r) === si.inEnd(r)) continue;
    let alles = true;
    for (let k = si.inStart(r); k < si.inEnd(r) && alles; k++) {
      werk.stappen++;
      alles = magWeg(si.inSource(k));
    }
    if (alles) kapbaar.add(bronIds[r]);
  }
  const afgekapt = (r: number) => oi.inStart(r) === oi.inEnd(r) && kapbaar.has(uitIds[r]);
  const vertrokVan = (rel: number, lid: number) => vertrek.mag.get(Number(si.id(rel)))?.has(Number(si.id(lid))) === true;
  const verklaardVerlies = (pad: readonly number[]) => pad.some(magWeg) || pad.some((r, n) => n > 0 && (vertrokVan(r, pad[n - 1]) || vertrokVan(pad[n - 1], r)));
  const verklaardErbij = (pad: readonly number[]) => pad.some(afgekapt);
  const bronLijsten = lijstAttributen(bron.bytes, si);
  const uitLijsten = lijstAttributen(uitvoer, oi);
  const bronContext: BindingContext = { index: si, lijsten: bronLijsten, ids: bronIds, klassen: classes, memo: new Map(), werk, wortels: new Set() };
  const uitContext: BindingContext = { index: oi, lijsten: uitLijsten, ids: uitIds, klassen: oc.classes, memo: new Map(), werk, wortels: new Set() };
  const vergelijk = (naam: string, voor: Map<string, number[][]>, na: Map<string, number[][]>) => {
    const verschilt = new Set<string>();
    for (const [sleutel, paden] of voor) {
      if (sleutel.startsWith('reeks@')) continue;
      const over = na.get(sleutel)?.length ?? 0;
      const kwijt = paden.length - over - paden.filter(verklaardVerlies).length;
      if (kwijt <= 0) continue;
      verschilt.add(sleutel.slice(0, sleutel.indexOf(':')));
      losgemaakt.push(sleutel.startsWith('naar@')
        ? `${naam} verwijst niet meer naar ${identiteitLabel(si, bronIds, paden[0][1])} (${sleutel.slice(0, sleutel.indexOf(':'))}, ${kwijt}×)`
        : `${naam} is niet meer gebonden via ${paden[0].map(r => identiteitLabel(si, bronIds, r)).join(' < ')} (${kwijt}×)`);
      signatuur.push(`losgemaakt ${naam} ${sleutel} bron=${paden.length} uitvoer=${over}`);
    }
    for (const [sleutel, paden] of na) {
      if (sleutel.startsWith('reeks@')) continue;
      const extra = paden.length - (voor.get(sleutel)?.length ?? 0) - paden.filter(verklaardErbij).length;
      if (extra <= 0) continue;
      verschilt.add(sleutel.slice(0, sleutel.indexOf(':')));
      aangehecht.push(sleutel.startsWith('naar@')
        ? `${naam} verwijst nu naar ${identiteitLabel(oi, uitIds, paden[0][1])} (${sleutel.slice(0, sleutel.indexOf(':'))}, ${extra}×)`
        : `${naam} is nu ook gebonden via ${paden[0].map(r => identiteitLabel(oi, uitIds, r)).join(' < ')} (${extra}×)`);
      signatuur.push(`aangehecht ${naam} ${sleutel} bron=${voor.get(sleutel)?.length ?? 0} uitvoer=${paden.length}`);
    }
    for (const sleutel of new Set([...voor.keys(), ...na.keys()])) {
      if (!sleutel.startsWith('reeks@') || verschilt.has(`naar@${sleutel.slice(6)}`)) continue;
      const bronPaden = voor.get(sleutel) ?? [];
      const uitPaden = (na.get(sleutel) ?? []).filter(pad => !verklaardErbij(pad));
      const bronReeks = bronPaden.map(pad => bronIds[pad[1]]);
      const uitReeks = uitPaden.map(pad => uitIds[pad[1]]);
      if (reeksBlijft(bronReeks, bronPaden.map(verklaardVerlies), uitReeks, werk)) continue;
      herschikt.push(`${naam} noemt in de geordende lijst @${sleutel.slice(6)} nu ${uitPaden.map(pad => identiteitLabel(oi, uitIds, pad[1])).join(', ')} in plaats van ${bronPaden.map(pad => identiteitLabel(si, bronIds, pad[1])).join(', ')}`);
      signatuur.push(`herschikt ${naam} ${sleutel} bron=[${bronReeks.join(',')}] uitvoer=[${uitReeks.join(',')}]`);
    }
  };
  for (let i = 0; i < si.count; i++) {
    if (!si.isEntity(i) || classes[i] < 2 || regel.vervallen.has(Number(si.id(i)))) continue;
    const j = outPerId.get(si.id(i));
    if (j === undefined) continue;
    vergelijk(identiteitLabel(si, bronIds, i), bindingen(bronContext, i), bindingen(uitContext, j));
  }
  const emmers = (rijen: Iterable<number>, ids: readonly string[], mee: (q: number) => boolean) => {
    const uit = new Map<string, number[]>();
    for (const q of rijen) {
      werk.stappen++;
      if (!mee(q)) continue;
      const emmer = uit.get(ids[q]);
      if (emmer) emmer.push(q);
      else uit.set(ids[q], [q]);
    }
    return uit;
  };
  const uitRijen = emmers(uitContext.wortels, uitIds, () => true);
  const bronWortels = emmers(bronContext.wortels, bronIds, q => classes[q] < 2);
  for (const [id, rijen] of bronWortels) {
    const daar = uitRijen.get(id);
    if (!daar) continue;
    vergelijk(identiteitLabel(si, bronIds, rijen[0]), verwijzingen(si, bronIds, werk, rijen, true, bronLijsten), verwijzingen(oi, uitIds, werk, daar, true, uitLijsten));
  }
  for (const fout of bronvolgordeFouten(behouden)) {
    volgorde.push(fout);
    signatuur.push(`volgorde ${fout}`);
  }
  const ok = ontbrekend.length === 0 && gewijzigd.length === 0 && nieuw.length === 0 && nietEntiteit.length === 0 && volgorde.length === 0 && losgemaakt.length === 0 && aangehecht.length === 0 && herschikt.length === 0;
  const diffKind = !ok
    ? (ontbrekend.length > 0 ? 'ontbrekend'
      : (nieuw.length > 0 ? 'nieuw'
        : (gewijzigd.length > 0 ? 'gewijzigd'
          : (losgemaakt.length > 0 ? 'losgemaakt'
          : (aangehecht.length > 0 ? 'aangehecht'
          : (herschikt.length > 0 ? 'herschikt'
          : (volgorde.length > 0 ? 'volgorde'
            : (nietEntiteit.length > 0 ? 'niet-entiteit' : 'scanner-uitvoer'))))))))
    : '';
  return {
    vanToepassing: true,
    ok,
    diffKind,
    ontbrekend: ontbrekend.length,
    gewijzigd: gewijzigd.length,
    nieuw: nieuw.length,
    nietEntiteit: nietEntiteit.length,
    volgorde: volgorde.length,
    losgemaakt: losgemaakt.length,
    aangehecht: aangehecht.length,
    herschikt: herschikt.length,
    werk: werk.stappen,
    voorbeelden: [...ontbrekend, ...gewijzigd, ...nieuw, ...losgemaakt, ...aangehecht, ...herschikt, ...volgorde, ...nietEntiteit].slice(0, 20),
    signatuur,
    cKlasseAantal: cKlasse,
    verklaard: verklaard.slice(0, 20),
    toegestaan,
  };
}

const FASE2_WEIGERING = /^IFC export refused \(merge-needs-phase2: (.+?)\): the building model or data from other programs would not be fully preserved\./;
export const NOG_NIET_ONDERSTEUND: ReadonlySet<string> = new Set([
  'vreemde-herkomst', 'niet-gedragen', 'verwijderd', 'verwijzing-naar-p', 'gemengde-relatie', 'vreemd-lid', 'entiteittype',
  'meer-projecten', 'projectgegevens', 'niet-eenduidig', 'duur-deels-gelezen', 'tijd-deels-gelezen', 'id-te-groot',
  'bronvorm-leest-anders', 'verstopt-stuk',
]);

export function fase2Soorten(fout: string): string[] | null {
  const m = FASE2_WEIGERING.exec(fout);
  return m ? m[1].split(', ').map(deel => deel.replace(/ \(\d+\)$/, '')) : null;
}

function isNogNietOndersteund(fout: string): boolean {
  const soorten = fase2Soorten(fout);
  return soorten !== null && soorten.length > 0 && soorten.every(soort => NOG_NIET_ONDERSTEUND.has(soort));
}
const VREEMD_DEEL_PATROON = /cannot save or export it as IFC|could lose that data/;

export function isVerwachteExportWeigering(code: string | null, fout: string | null): boolean {
  return code === 'VALIDATION' && !!fout && (isNogNietOndersteund(fout) || VREEMD_DEEL_PATROON.test(fout));
}

export const ITEMWEIGERING = 'ITEM';

interface WeigerRegel {
  readonly tools: readonly string[];
  readonly code: string;
  readonly reden: RegExp;
}

export const VERWACHTE_WEIGERINGEN: readonly WeigerRegel[] = [
  { tools: ['planner_move_task', 'planner_add_dependencies'], code: 'CYCLE', reden: /^circular dependency detected: / },
  { tools: ['planner_move_task'], code: 'VALIDATION', reden: /^cannot place a task under itself or one of its own descendants/ },
  { tools: ['planner_move_task'], code: 'VALIDATION', reden: /^task .+ has resource assignments and would become a phase as a result, but none of the new subtasks may carry assignments/ },
  { tools: ['planner_move_task'], code: 'VALIDATION', reden: /^task .+ would become a phase as a result; its assignment of resource .+ cannot move to the first new subtask .+, because that one already has that resource/ },
  { tools: ['planner_update_calendar'], code: 'VALIDATION', reden: /^Task .+ has no valid working hours in its calendar/ },
  { tools: ['planner_update_dependencies'], code: ITEMWEIGERING, reden: /^relationship .+ is already .+; there is nothing to change$/ },
  { tools: ['planner_add_dependencies'], code: ITEMWEIGERING, reden: /^a relationship between a task and its own ancestor summary task \(direct parent or higher\) is not allowed/ },
  { tools: ['planner_add_dependencies'], code: ITEMWEIGERING, reden: /^a relationship cannot connect task .+ to itself$/ },
  { tools: ['planner_add_dependencies'], code: ITEMWEIGERING, reden: /^relationship already existed$/ },
  { tools: ['planner_manage_assignments'], code: ITEMWEIGERING, reden: /^resource .+ is already assigned to task .+ \(a second assignment would double-count the load\)$/ },
  { tools: ['planner_manage_assignments'], code: ITEMWEIGERING, reden: /^task .+ is a milestone; a milestone carries no work or material resources/ },
  { tools: ['planner_manage_assignments'], code: ITEMWEIGERING, reden: /^task .+ is a summary task; assign resources to the leaf tasks$/ },
  { tools: ['planner_update_tasks'], code: ITEMWEIGERING, reden: /^an hour task requires a task calendar with concrete work blocks$/ },
  { tools: ['planner_update_tasks'], code: ITEMWEIGERING, reden: /^a summary task duration is derived from its subtasks/ },
];

export function isVerwachteBewerkingWeigering(tool: string, code: string | null, reden: string | null): boolean {
  return code !== null && reden !== null && VERWACHTE_WEIGERINGEN.some(r => r.code === code && r.tools.includes(tool) && r.reden.test(reden));
}

export function onverwachteWeigering(e: Pick<BewerkResultaat, 'tool' | 'ok' | 'code' | 'error' | 'itemRejections'>): { code: string | null; reden: string | null } | null {
  if (!e.ok) return isVerwachteBewerkingWeigering(e.tool, e.code, e.error) ? null : { code: e.code, reden: e.error };
  const item = e.itemRejections.find(ir => !isVerwachteBewerkingWeigering(e.tool, ITEMWEIGERING, ir.reason));
  return item ? { code: ITEMWEIGERING, reden: `${item.id}: ${item.reason}` } : null;
}

const OPEN_GUARD_PATROONEN = [/IFC open refused:/, /contains building model objects\. Opening is blocked/];

export function isVerwachteOpenWeigering(code: string | null, fout: string | null): boolean {
  return code === 'VALIDATION' && !!fout && OPEN_GUARD_PATROONEN.some(p => p.test(fout));
}

export interface BewerkResultaat {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  code: string | null;
  error: string | null;
  itemRejections: { id: string; reason: string }[];
  toegepast: boolean;
}

export interface RekenControle {
  fase: string;
  ok: boolean;
  code: string | null;
  error: string | null;
  scheduleError: string | null;
}

export function rekenControle(res: ToolResultaat, fase: string): RekenControle {
  const envelope = (res.data?.envelope ?? null) as Record<string, unknown> | null;
  const data = (res.data?.data ?? null) as Record<string, unknown> | null;
  const schedule = (data?.schedule ?? null) as Record<string, unknown> | null;
  const scheduleError =
    typeof envelope?.scheduleError === 'string' ? envelope.scheduleError
      : typeof schedule?.error === 'string' ? schedule.error
      : null;
  return {
    fase,
    ok: res.ok && scheduleError === null,
    code: res.ok ? null : res.code,
    error: res.ok ? null : res.error,
    scheduleError,
  };
}

export interface FaalSignature {
  stage: string;
  orakel: string | null;
  diffKind: string;
  code: string | null;
  message: string | null;
}

type ReplayContext = Pick<RondeUitkomst, 'rondeMap' | 'ankers'> & Partial<Pick<RondeUitkomst, 'ankersNa'>>;

function vervangLangsteEerst(tekst: string, vervanging: ReadonlyMap<string, string>): string {
  let uit = tekst;
  for (const [van, naar] of [...vervanging].sort(([a], [b]) => b.length - a.length)) uit = uit.split(van).join(naar);
  return uit;
}

function stabieleReden(melding: string | null, context: string | ReplayContext): string | null {
  if (!melding) return melding;
  const { rondeMap, vervanging } = typeof context === 'string'
    ? { rondeMap: context, vervanging: new Map<string, string>() }
    : { rondeMap: context.rondeMap, vervanging: ankerVervanging(context.ankers, ...(context.ankersNa ? [context.ankersNa.ifc, context.ankersNa.ifcx] : [])) };
  return vervangLangsteEerst(rondeMap ? melding.split(rondeMap).join('<ronde>') : melding, vervanging);
}

export function throwSignature(fase: string, err: unknown, context: string | ReplayContext = ''): FaalSignature {
  return {
    stage: fase,
    orakel: null,
    diffKind: 'throw',
    code: err instanceof Error ? err.name : 'ONBEKEND',
    message: stabieleReden(err instanceof Error ? `${err.name}: ${err.message}` : String(err), context),
  };
}

export function verdweenStepIds(stepIds: Readonly<Record<string, number>> | undefined, st: AppState): Set<number> {
  return goneStepIds(stepIds ?? {}, buildWriteIFCInput(st, 'planOnly'));
}

export type PlanningStand = Pick<WriteIFCInput, 'tasks' | 'resources' | 'assignments' | 'calendar'>;

export interface VertrekBron {
  readonly bytes: Uint8Array;
  readonly stepIds: Readonly<Record<string, number>>;
  readonly opened?: PlanningStand;
}

type PlanningSoort = 'task' | 'res' | 'cal';

interface PlanningObject { readonly soort: PlanningSoort; readonly id: string }

function planningZicht(stand: PlanningStand) {
  const taken = new Map(stand.tasks.map(t => [t.id, t]));
  const ploegen = new Map(stand.resources.map(r => [r.id, r]));
  const inzet = new Map<string, string[]>();
  for (const a of stand.assignments) inzet.set(a.taskId, [...(inzet.get(a.taskId) ?? []), a.resourceId]);
  return {
    bestaat: (o: PlanningObject) => (o.soort === 'task' ? taken.has(o.id) : o.soort === 'res' ? ploegen.has(o.id) : true),
    ouder: (o: PlanningObject) => (o.soort === 'task' ? taken.get(o.id)?.parentId : o.soort === 'res' ? ploegen.get(o.id)?.parentId : undefined) ?? null,
    kinderen: (taak: string): readonly string[] => taken.get(taak)?.childIds ?? [],
    ingezet: (taak: string): readonly string[] => inzet.get(taak) ?? [],
    kalender: (o: PlanningObject) => (o.soort === 'task' ? taken.get(o.id)?.calendarId : o.soort === 'res' ? ploegen.get(o.id)?.calendarId : undefined) ?? stand.calendar.id,
  };
}

const RELATIEROLLEN: Readonly<Record<string, { readonly relating: number; readonly leden: number }>> = {
  IFCRELNESTS: { relating: 4, leden: 5 },
  IFCRELASSIGNSTOPROCESS: { relating: 6, leden: 4 },
  IFCRELASSIGNSTOCONTROL: { relating: 6, leden: 4 },
};

const zelfdeVolgorde = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const aantalIn = (lijst: readonly string[], id: string) => lijst.filter(x => x === id).length;

export function vertrekrechten(bron: VertrekBron, eind: PlanningStand): Vertrekrecht {
  const moet = new Map<number, Set<number>>();
  const mag = new Map<number, Set<number>>();
  if (!bron.opened) return { moet, mag };
  const objecten = new Map<number, PlanningObject>();
  for (const [sleutel, stepId] of Object.entries(bron.stepIds)) {
    const at = sleutel.indexOf(':');
    const soort = sleutel.slice(0, at);
    if (objecten.has(stepId) || (soort !== 'task' && soort !== 'res' && soort !== 'cal')) continue;
    objecten.set(stepId, { soort, id: sleutel.slice(at + 1) });
  }
  const was = planningZicht(bron.opened);
  const nu = planningZicht(eind);
  const index = scanForeignStep(bron.bytes);
  for (let i = 0; i < index.count; i++) {
    if (!index.isEntity(i)) continue;
    const type = index.type(i);
    const rollen = RELATIEROLLEN[type];
    if (!rollen) continue;
    const rel = Number(index.id(i));
    const relatingRij = index.refAt(i, rollen.relating);
    const eigenaar = relatingRij >= 0 ? objecten.get(Number(index.id(relatingRij))) : undefined;
    const leden = index.refsAt(i, rollen.leden)
      .map(t => ({ stap: Number(index.id(t)), object: objecten.get(Number(index.id(t))) }))
      .filter((l): l is { stap: number; object: PlanningObject } => l.object !== undefined && nu.bestaat(l.object));
    const zet = (doel: Map<number, Set<number>>, kies: (o: PlanningObject) => boolean) => {
      for (const l of leden) {
        if (!kies(l.object)) continue;
        const set = doel.get(rel) ?? new Set<number>();
        set.add(l.stap);
        doel.set(rel, set);
      }
    };
    if (type === 'IFCRELNESTS' && eigenaar?.soort === 'task') {
      const p = eigenaar.id;
      zet(moet, o => o.soort === 'task' && was.ouder(o) === p && nu.ouder(o) !== p);
      if (!zelfdeVolgorde(was.kinderen(p), nu.kinderen(p))) zet(mag, o => o.soort === 'task');
    } else if (type === 'IFCRELNESTS') {
      zet(moet, o => o.soort !== 'cal' && was.ouder(o) !== nu.ouder(o));
    } else if (type === 'IFCRELASSIGNSTOPROCESS' && eigenaar?.soort === 'task') {
      const p = eigenaar.id;
      zet(moet, o => o.soort === 'res' && aantalIn(was.ingezet(p), o.id) !== aantalIn(nu.ingezet(p), o.id));
      if (!zelfdeVolgorde(was.ingezet(p), nu.ingezet(p))) zet(mag, o => o.soort === 'res');
    } else if (type === 'IFCRELASSIGNSTOCONTROL' && eigenaar?.soort === 'cal') {
      const c = eigenaar.id;
      zet(moet, o => o.soort !== 'cal' && was.kalender(o) === c && nu.kalender(o) !== c);
    }
  }
  for (const [rel, leden] of moet) mag.set(rel, new Set([...(mag.get(rel) ?? []), ...leden]));
  return { moet, mag };
}

export interface RondeUitkomst {
  status: string;
  bewerkt: boolean;
  start: StartSpec;
  edits: EditSpec[];
  editResultaten: BewerkResultaat[];
  openOk: boolean;
  openError: string | null;
  openCode: string | null;
  exportOk: boolean;
  exportError: string | null;
  exportCode: string | null;
  exportStatus: 'geschreven' | 'geweigerd-bescherming' | 'fout' | null;
  ifcxAangevraagd: boolean;
  ifcxOk: boolean;
  ifcxError: string | null;
  heropenIfcOk: boolean;
  heropenIfcError: string | null;
  heropenIfcxOk: boolean;
  heropenIfcxError: string | null;
  oraakel1Ifc: Oraakel1Resultaat | null;
  oraakel1Ifcx: Oraakel1Resultaat | null;
  oraakel2: Oraakel2Resultaat;
  rekenControles: RekenControle[];
  modelInBron: boolean;
  ms: number;
  signature: FaalSignature | null;
  ankers: ReplayAnkers;
  ankersNa: { ifc: ReplayAnkers; ifcx: ReplayAnkers };
  rondeMap: string;
}

export function leegUitkomst(): RondeUitkomst {
  return {
    status: '',
    bewerkt: false,
    start: { soort: 'gegenereerd', bestand: null, label: '', genSeed: 0, grootte: 0 },
    edits: [],
    editResultaten: [],
    openOk: false,
    openError: null,
    openCode: null,
    exportOk: false,
    exportError: null,
    exportCode: null,
    exportStatus: null,
    ifcxAangevraagd: false,
    ifcxOk: false,
    ifcxError: null,
    heropenIfcOk: false,
    heropenIfcError: null,
    heropenIfcxOk: false,
    heropenIfcxError: null,
    oraakel1Ifc: null,
    oraakel1Ifcx: null,
    oraakel2: leegOraakel2(),
    rekenControles: [],
    modelInBron: false,
    ms: 0,
    signature: null,
    ankers: legeAnkers(),
    ankersNa: { ifc: legeAnkers(), ifcx: legeAnkers() },
    rondeMap: '',
  };
}

function digest(tekst: string): string {
  return createHash('sha256').update(tekst).digest('hex');
}

export const GLOBALID_GEWIJZIGD = '<GlobalId gewijzigd>';

function ankerVervanging(...sets: readonly ReplayAnkers[]): Map<string, string> {
  const vervanging = new Map<string, string>();
  for (const { domein, guids } of sets) {
    for (const [van, naar] of [...domein, ...guids]) {
      const eerder = vervanging.get(van);
      vervanging.set(van, eerder === undefined || eerder === naar ? naar : `${eerder}|${naar}`);
    }
  }
  return vervanging;
}

export function verankerdeRegels(regels: readonly string[], u: Pick<RondeUitkomst, 'ankers' | 'rondeMap'>, na: ReplayAnkers = legeAnkers()): string[] {
  const vervanging = ankerVervanging(u.ankers, na);
  return regels.map(regel => vervangLangsteEerst(stabieleReden(regel, u.rondeMap) ?? regel, vervanging)).sort();
}

export function vingerafdruk(regels: readonly string[], u: Pick<RondeUitkomst, 'ankers' | 'rondeMap'>, na: ReplayAnkers = legeAnkers()): string {
  return digest(JSON.stringify(verankerdeRegels(regels, u, na)));
}

function onthoudNieuweObjecten(ankers: ReplayAnkers, voor: AppState, na: AppState, edit: EditSpec, res: ToolResultaat): void {
  const data = res.data?.data as { created?: Record<string, string> } | undefined;
  const tempIds = new Map(Object.entries(data?.created ?? {}).map(([temp, id]) => [id, temp]));
  for (const veld of ['tasks', 'sequences', 'resources', 'calendars', 'baselines', 'assignments'] as const) {
    if (voor[veld] === na[veld]) continue;
    const bestond = new Set(voor[veld].map(o => o.id));
    const nieuw = na[veld].filter(o => !bestond.has(o.id));
    nieuw.forEach((o, i) => ankers.domein.set(o.id, `@edit-${edit.volgnummer}-${veld}-${tempIds.get(o.id) ?? i}`));
  }
}

export function signatureVan(u: RondeUitkomst): FaalSignature | null {
  if (!u.openOk && !isVerwachteOpenWeigering(u.openCode, u.openError)) {
    return { stage: 'open', orakel: null, diffKind: 'toolfout', code: u.openCode, message: stabieleReden(u.openError, u) };
  }
  for (const e of u.editResultaten) {
    const fout = onverwachteWeigering(e);
    if (fout) {
      return { stage: `bewerk-${e.tool}`, orakel: null, diffKind: e.ok ? 'itemweigering' : 'toolfout', code: fout.code, message: stabieleReden(fout.reden, u) };
    }
  }
  for (const rc of u.rekenControles) {
    if (!rc.ok) {
      return {
        stage: `reken-${rc.fase}`, orakel: null,
        diffKind: rc.scheduleError ? 'scheduleError' : 'toolfout',
        code: rc.code, message: stabieleReden(rc.scheduleError ?? rc.error, u),
      };
    }
  }
  if (u.exportError && !isVerwachteExportWeigering(u.exportCode, u.exportError)) {
    return { stage: 'export-ifc', orakel: null, diffKind: 'toolfout', code: u.exportCode, message: stabieleReden(u.exportError, u) };
  }
  if (u.ifcxAangevraagd && u.ifcxError) return { stage: 'ifcx-schrijven', orakel: null, diffKind: 'uitvoerfout', code: null, message: stabieleReden(u.ifcxError, u) };
  if (u.ifcxAangevraagd && !u.ifcxOk && !u.ifcxError) return { stage: 'ifcx-schrijven', orakel: null, diffKind: 'geen-uitvoer', code: null, message: null };
  if (u.ifcxAangevraagd && !u.heropenIfcxOk) return { stage: 'ifcx-heropenen', orakel: null, diffKind: 'heropenen-mislukt', code: null, message: stabieleReden(u.heropenIfcxError, u) };
  if (u.oraakel1Ifc && !u.oraakel1Ifc.ok) {
    return { stage: 'ifc', orakel: 'oraakel1', diffKind: `${u.heropenIfcOk ? 'regels-afwijken' : 'heropenen-mislukt'}#${vingerafdruk(u.oraakel1Ifc.volledig ?? u.oraakel1Ifc.diffs, u, u.ankersNa.ifc)}`, code: null, message: null };
  }
  if (u.oraakel1Ifcx && !u.oraakel1Ifcx.ok) {
    return { stage: 'ifcx', orakel: 'oraakel1', diffKind: `${u.heropenIfcxOk ? 'regels-afwijken' : 'heropenen-mislukt'}#${vingerafdruk(u.oraakel1Ifcx.volledig ?? u.oraakel1Ifcx.diffs, u, u.ankersNa.ifcx)}`, code: null, message: null };
  }
  if (u.oraakel2.vanToepassing && !u.oraakel2.ok) {
    return { stage: 'ifc', orakel: 'oraakel2', diffKind: `${u.oraakel2.diffKind || 'afwijking'}#${vingerafdruk(u.oraakel2.signatuur, u)}`, code: null, message: null };
  }
  return null;
}

export function failed(u: RondeUitkomst): boolean {
  return u.signature !== null;
}

export interface SpeelOpties {
  round: number;
  rng: () => number;
  start: StartSpec;
  edits?: EditSpec[];
  werkRoot: string;
  vlaggen: boolean;
  pogingsLabel: string;
  foutInjectie?: (fase: string) => Error | null;
  naHeropenen?: (formaat: 'ifc' | 'ifcx', host: HeadlessHost) => void;
  voorExport?: (host: HeadlessHost) => void;
  naExport?: (formaat: 'ifc' | 'ifcx', pad: string, uitkomst: RondeUitkomst) => void;
}

export async function speelRonde(opts: SpeelOpties): Promise<RondeUitkomst> {
  const t0 = performance.now();
  const rondeMap = join(opts.werkRoot, `${opts.pogingsLabel}-ronde-${opts.round}`);
  const invoer = opts.start.bestand ? [opts.start.bestand] : [];
  controleerUitvoermap(rondeMap, invoer);
  controleerUitvoerpad(rondeMap, invoer);
  mkdirSync(rondeMap);
  const schrijfNieuw = (pad: string, inhoud: string | Uint8Array) => {
    const fd = reserveerUitvoer(pad, invoer);
    try { writeFileSync(fd, inhoud); } finally { closeSync(fd); }
  };
  const basis = leegUitkomst();
  basis.start = opts.start;
  basis.rondeMap = rondeMap;
  basis.ifcxAangevraagd = opts.vlaggen;
  let fase = 'start-bestand';
  const injecteer = (): void => {
    const e = opts.foutInjectie?.(fase);
    if (e) throw e;
  };
  try {
    injecteer();
    const startPad = join(rondeMap, 'start.ifc');
    schrijfNieuw(startPad, opts.start.soort === 'gegenereerd' ? gegenereerdeIfc(opts.start.genSeed, opts.start.grootte) : readFileSync(opts.start.bestand!));
    fase = 'open';
    injecteer();
    const hostA = await maakHost(rondeMap, opts.vlaggen);
    const open = await callTool(hostA, 'planner_import_schedule', { path: startPad });
    basis.openOk = open.ok;
    basis.openError = open.error;
    basis.openCode = open.code;
    if (!open.ok) {
      if (isVerwachteOpenWeigering(open.code, open.error)) {
        basis.status = 'open-geweigerd';
        basis.ms = performance.now() - t0;
        return basis;
      }
      basis.signature = signatureVan(basis);
      basis.status = 'FAIL';
      basis.ms = performance.now() - t0;
      return basis;
    }
    const st = () => hostA.app.store.getState();
    basis.modelInBron = hasForeignContent(st().ifcSource) && !!st().ifcSource!.buildingModel;
    st().assignments.forEach((a, i) => basis.ankers.domein.set(a.id, `@open-assignments-${i}`));
    const edits = (opts.edits ?? genereerEdits(st(), opts.rng)).map((edit, i) => ({ ...edit, volgnummer: edit.volgnummer ?? i }));
    basis.edits = edits;
    let canonVóór = canonTekst(st());
    for (const edit of edits) {
      fase = `bewerk-${edit.tool}`;
      injecteer();
      const voorEdit = st();
      const r = await callTool(hostA, edit.tool, losEditArgs(edit, voorEdit));
      onthoudNieuweObjecten(basis.ankers, voorEdit, st(), edit, r);
      const canonNa = canonTekst(st(), basis.ankers);
      const toegepast = r.ok && canonNa !== canonVóór;
      basis.editResultaten.push({
        tool: edit.tool, args: edit.args, ok: r.ok, code: r.code, error: r.error,
        itemRejections: r.itemRejections, toegepast,
      });
      basis.bewerkt ||= toegepast;
      if (onverwachteWeigering(basis.editResultaten[basis.editResultaten.length - 1])) {
        basis.signature = signatureVan(basis);
        basis.status = 'FAIL';
        basis.ms = performance.now() - t0;
        return basis;
      }
      canonVóór = canonNa;
    }
    fase = 'reken-voor-export';
    injecteer();
    basis.rekenControles.push(rekenControle(await callTool(hostA, 'planner_get_project_info', {}), 'voor-export'));
    fase = 'canon-voor-export';
    const voorCanon = canonStand(buildWriteIFCInput(st(), 'planOnly'), basis.ankers);
    const voor = voorCanon.tekst;
    const heropend: Heropend = { voor: voorCanon, domein: basis.ankers.domein };
    const voorTijden: ProjectTijden = { createdAt: st().project.createdAt, modifiedAt: st().project.modifiedAt };
    const naCanon = (state: AppState, ankers: ReplayAnkers, tijden?: ProjectTijden) => {
      const invoer = buildWriteIFCInput(state, 'planOnly');
      return canonStand(tijden ? { ...invoer, project: { ...invoer.project, ...tijden } } : invoer, ankers, heropend).tekst;
    };
    const bron = st().ifcSource;
    const verdween = verdweenStepIds(bron?.stepIds, st());
    const vertrek = bron ? vertrekrechten(bron, buildWriteIFCInput(st(), 'planOnly')) : GEEN_VERTREK;
    const ifcPad = join(rondeMap, 'uit.ifc');
    try {
      fase = 'ifc-export';
      injecteer();
      controleerUitvoerpad(ifcPad, invoer);
      opts.voorExport?.(hostA);
      const exportRes = await callTool(hostA, 'planner_export_ifc', { path: ifcPad, overwrite: false });
      basis.exportOk = exportRes.ok;
      basis.exportError = exportRes.error;
      basis.exportCode = exportRes.code;
      if (!exportRes.ok) {
        basis.exportStatus = isVerwachteExportWeigering(exportRes.code, exportRes.error) ? 'geweigerd-bescherming' : 'fout';
        if (basis.exportStatus === 'fout') basis.signature = basis.signature ?? signatureVan(basis);
      } else {
        basis.exportStatus = 'geschreven';
        opts.naExport?.('ifc', ifcPad, basis);
        fase = 'ifc-lezen';
        const ifcBytes = readFileSync(ifcPad);
        if (bron && hasForeignContent(bron)) {
          fase = 'ifc-bronvergelijken';
          basis.oraakel2 = oraakel2(bron, ifcBytes, verdween, vertrek);
        }
        fase = 'ifc-heropenen-host';
        const hostB = await maakHost(rondeMap, opts.vlaggen);
        fase = 'ifc-heropenen';
        const heropenIfc = await callTool(hostB, 'planner_import_schedule', { path: ifcPad });
        basis.heropenIfcOk = heropenIfc.ok;
        basis.heropenIfcError = heropenIfc.error;
        if (heropenIfc.ok) {
          fase = 'ifc-herberekenen';
          basis.rekenControles.push(rekenControle(await callTool(hostB, 'planner_get_project_info', {}), 'heropen-ifc'));
          opts.naHeropenen?.('ifc', hostB);
          fase = 'ifc-planningvergelijken';
          const tijden = await gelezenTijden(new Uint8Array(readFileSync(ifcPad)), voorTijden);
          basis.oraakel1Ifc = oraakel1(voor, naCanon(hostB.app.store.getState(), basis.ankersNa.ifc, tijden), 'ifc');
        } else {
          basis.oraakel1Ifc = { ok: false, diffs: [`heropenen mislukt: ${heropenIfc.error ?? 'onbekend'}`], ontwerp: [] };
        }
      }
    } catch (err) {
      basis.signature = throwSignature(fase, err, basis);
    }
    if (opts.vlaggen) {
      const ifcxPad = join(rondeMap, 'uit.ifcx');
      try {
        fase = 'ifcx-schrijfinvoer';
        injecteer();
        const invoer = buildWriteIFCInput(st(), 'planOnly');
        const refs = st().ifcxReferences;
        const job: IfcSaveJob = {
          kind: 'writer',
          input: refs ? { ...invoer, ...refs } : invoer,
          hashBytes: true,
          format: 'ifcx',
        };
        fase = 'ifcx-serialiseren';
        const output = await computeIfcOutputHere(job);
        if (output.content !== undefined) {
          fase = 'ifcx-schrijven';
          schrijfNieuw(ifcxPad, output.content);
          basis.ifcxOk = true;
        } else {
          basis.ifcxError = 'ifcx-uitvoer is bytes, geen tekst';
        }
        if (basis.ifcxOk) {
          opts.naExport?.('ifcx', ifcxPad, basis);
          fase = 'ifcx-lezen';
          const bytes = new Uint8Array(readFileSync(ifcxPad));
          fase = 'ifcx-parsen';
          const parsed = await parseOpenedFile({ name: 'uit.ifcx', bytes }, undefined, { ifcx: true });
          fase = 'ifcx-heropenen-host';
          const hostC = await maakHost(rondeMap, opts.vlaggen);
          fase = 'ifcx-heropenen';
          hostC.app.store.getState().openAsDocument(parsed, { name: 'uit.ifcx', ref: null, saveTarget: false });
          fase = 'ifcx-herberekenen';
          basis.rekenControles.push(rekenControle(await callTool(hostC, 'planner_get_project_info', {}), 'heropen-ifcx'));
          basis.heropenIfcxOk = true;
          opts.naHeropenen?.('ifcx', hostC);
          fase = 'ifcx-planningvergelijken';
          basis.oraakel1Ifcx = oraakel1(voor, naCanon(hostC.app.store.getState(), basis.ankersNa.ifcx), 'ifcx');
        }
      } catch (err) {
        if (basis.ifcxOk) {
          basis.heropenIfcxOk = false;
          basis.heropenIfcxError = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
          basis.oraakel1Ifcx = { ok: false, diffs: [`heropenen ifcx mislukt: ${basis.heropenIfcxError}`], ontwerp: [] };
        } else {
          basis.ifcxError = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
        }
        basis.signature = basis.signature ?? throwSignature(fase, err, basis);
      }
    }
    basis.signature = basis.signature ?? signatureVan(basis);
    basis.status = basis.signature ? 'FAIL' : 'ok';
    basis.ms = performance.now() - t0;
    return basis;
  } catch (err) {
    basis.signature = throwSignature(fase, err, basis);
    basis.status = 'FAIL';
    basis.ms = performance.now() - t0;
    return basis;
  }
}

export function zelfdeSignature(a: FaalSignature | null, b: FaalSignature | null): boolean {
  if (!a || !b) return false;
  return a.stage === b.stage && a.orakel === b.orakel && a.diffKind === b.diffKind && a.code === b.code && a.message === b.message;
}

export function subsetsOpGrootte<T>(items: readonly T[]): T[][] {
  const uit: T[][] = [[]];
  const bouw = (start: number, huidig: T[]) => {
    for (let i = start; i < items.length; i++) {
      const volgende = [...huidig, items[i]];
      uit.push(volgende);
      bouw(i + 1, volgende);
    }
  };
  bouw(0, []);
  return uit.sort((a, b) => a.length - b.length);
}

export type SpeelFn = (edits: EditSpec[], pogingsLabel: string) => Promise<RondeUitkomst>;

export interface ShrinkOpts {
  round: number;
  start: StartSpec;
  edits: EditSpec[];
  werkRoot: string;
  vlaggen: boolean;
  signature: FaalSignature;
  uitkomst?: RondeUitkomst;
}

export interface KrimpUitkomst {
  edits: EditSpec[];
  uitkomst: RondeUitkomst;
  map: string;
  reproductie: boolean | null;
  origineel: RondeUitkomst;
  overgeslagen: string | null;
}

export function krimpOvergeslagen(signature: FaalSignature): string | null {
  if (signature.stage !== 'export-ifc' || !signature.message || !/merge-needs-phase2/.test(signature.message)) return null;
  return 'de exportweigering (merge-needs-phase2) noemt per soort alleen een aantal; twee verschillende fouten van dezelfde soort geven dezelfde signature, dus een kleinere ronde kan een andere fout reproduceren. De originele bewerkingen en uitvoer blijven bewaard.';
}

export async function shrink(opts: ShrinkOpts, speel: SpeelFn, pogingen: { teller: number }, maxReplays = 60): Promise<KrimpUitkomst> {
  const overgeslagen = krimpOvergeslagen(opts.signature);
  if (overgeslagen && opts.uitkomst) {
    return { edits: opts.edits, uitkomst: opts.uitkomst, map: opts.uitkomst.rondeMap, reproductie: null, origineel: opts.uitkomst, overgeslagen };
  }
  let poging = 0;
  const origineel = await speel(opts.edits, `k${pogingen.teller++}`);
  poging++;
  const reproductie = zelfdeSignature(opts.signature, origineel.signature);
  let beste: KrimpUitkomst = { edits: opts.edits as EditSpec[], uitkomst: origineel, map: origineel.rondeMap, reproductie, origineel, overgeslagen };
  if (reproductie && !overgeslagen) {
    for (const subset of subsetsOpGrootte(opts.edits)) {
      if (subset.length === opts.edits.length) continue;
      if (poging >= maxReplays) break;
      const u = await speel(subset, `k${pogingen.teller++}`);
      poging++;
      if (u.signature && zelfdeSignature(opts.signature, u.signature)) {
        beste = { edits: [...subset], uitkomst: u, map: u.rondeMap, reproductie, origineel, overgeslagen };
        break;
      }
    }
  }
  return beste;
}

export interface FaalRapportInvoer {
  nummer: number;
  seed: number;
  round: number;
  vlaggen: boolean;
  start: StartSpec;
  uitkomst: RondeUitkomst;
  gekrompen: KrimpUitkomst;
  pogingen: number;
  bijlagen: readonly string[];
}

export function isOnbewerkteRondgang(r: Pick<RondeUitkomst, 'bewerkt' | 'heropenIfcOk' | 'heropenIfcError' | 'heropenIfcxOk' | 'heropenIfcxError'>): boolean {
  return r.bewerkt === false && (r.heropenIfcOk || r.heropenIfcError !== null || r.heropenIfcxOk || r.heropenIfcxError !== null);
}

export function faalMap(uitkomst: RondeUitkomst, gekrompen: KrimpUitkomst): string {
  return gekrompen.reproductie ? gekrompen.map : uitkomst.rondeMap;
}

export function faalRapport(v: FaalRapportInvoer): Record<string, unknown> {
  const r = v.gekrompen.reproductie ? v.gekrompen.uitkomst : v.uitkomst;
  return {
    nummer: v.nummer,
    seed: v.seed,
    round: v.round,
    vlaggen: v.vlaggen,
    start: { soort: v.start.soort, label: v.start.label },
    signature: v.uitkomst.signature,
    reproductie: v.gekrompen.reproductie,
    krimpen: v.gekrompen.overgeslagen ? { overgeslagen: true, reden: v.gekrompen.overgeslagen } : { overgeslagen: false },
    editsOrigineel: v.uitkomst.edits,
    editsMinimaal: v.gekrompen.edits,
    editResultaten: r.editResultaten,
    oraakel1Ifc: r.oraakel1Ifc,
    oraakel1Ifcx: r.oraakel1Ifcx,
    oraakel2: r.oraakel2,
    rekenControles: r.rekenControles,
    heropenIfcOk: r.heropenIfcOk,
    heropenIfcError: r.heropenIfcError,
    heropenIfcxOk: r.heropenIfcxOk,
    heropenIfcxError: r.heropenIfcxError,
    ifcxOk: r.ifcxOk,
    ifcxError: r.ifcxError,
    exportStatus: r.exportStatus,
    exportError: r.exportError,
    exportCode: r.exportCode,
    openError: r.openError,
    bijlagen: v.bijlagen,
    pogingen: v.pogingen,
    timestamp: new Date().toISOString(),
  };
}

export { latin1, latin1Bytes };
