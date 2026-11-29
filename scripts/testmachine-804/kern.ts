import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
import { hasForeignContent, type IfcSource } from '@/services/ifc/foreign/ifcSource';
import { parseOpenedFile } from '@/services/formatRegistry';
import { planningIdentityInput } from '@/services/ifc/foreign/planningIdentity';
import { orphanRowsWithoutId } from '@/services/ifc/foreign/sourceForm';
import { scanStep, splitStepArgs, type StepIndex } from '@/services/ifc/foreign/stepScanner';
import { classify } from '@/services/ifc/foreign/classify';
import { goneStepIds } from '@/services/ifc/foreign/changeList';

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
  tool: string;
  args: Record<string, unknown>;
}

const SEQ_TYPEN = ['FINISH_START', 'START_START', 'FINISH_FINISH', 'START_FINISH'] as const;

export function genereerEdits(st: AppState, rng: () => number): EditSpec[] {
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
        ARTEFACTEN.push({
          tool: 'planner_manage_assignments',
          args: { actions: [{ action: 'remove', taskId: tw.taskId, resourceId: tw.resourceId }] },
        });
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

const GUID_PATROON = /^[0-9A-Za-z_$]{22}(#\d+)?$/;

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

const DOMEIN_SLEUTEL_VOORVOEGSELS = ['task_', 'res_', 'seq_', 'cal_'];

function guidPerDomeinId(idMap: ReadonlyMap<string, number>, lines: readonly string[]): Map<string, string> {
  const regelPerId = new Map<number, string>();
  for (const regel of lines) {
    const m = /^#(\d+)=/.exec(regel);
    if (m) regelPerId.set(Number(m[1]), regel);
  }
  const uit = new Map<string, string>();
  for (const [key, id] of idMap) {
    const regel = regelPerId.get(id);
    if (!regel) continue;
    const m = /^#\d+=[A-Za-z0-9_]+\('((?:[^']|'')*)'/.exec(regel);
    if (!m) continue;
    const guid = m[1].replace(/''/g, "'");
    if (!GUID_PATROON.test(guid)) continue;
    for (const v of DOMEIN_SLEUTEL_VOORVOEGSELS) {
      if (key.startsWith(v)) {
        uit.set(key.slice(v.length), guid);
        break;
      }
    }
  }
  return uit;
}

function stabieleSleutel(sleutel: string, guidPerDomeinId: ReadonlyMap<string, string>): string {
  let uit = sleutel;
  const ids = [...guidPerDomeinId.keys()].sort((a, b) => b.length - a.length);
  for (const id of ids) {
    if (uit.includes(id)) uit = uit.split(id).join(guidPerDomeinId.get(id)!);
  }
  return uit;
}

export function canonDeel(input: WriteIFCInput): string {
  const ids = planningIdentityInput(input);
  const resourceCalendars = [...(ids.resourceCalendars ?? [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const ordered = { ...ids, resourceCalendars };
  const { lines, idMap } = writeIfcMergeLines(orphanRowsWithoutId(ordered), undefined as unknown as WriterMergeIds, VASTE_KLOK);
  const keyPerId = new Map<number, string>();
  for (const [key, id] of idMap) if (!keyPerId.has(id)) keyPerId.set(id, key);
  const guidPerId = guidPerDomeinId(idMap, lines);
  const resolutiePerId = new Map<number, string>();
  for (const regel of lines) {
    const m = /^#(\d+)=([A-Za-z0-9_]+)\('((?:[^']|'')*)'/.exec(regel);
    if (!m) continue;
    const guid = m[3].replace(/''/g, "'");
    const id = Number(m[1]);
    const sleutel = keyPerId.get(id) ?? m[1];
    resolutiePerId.set(id, GUID_PATROON.test(guid) ? `${m[2]}:${guid}` : `${m[2]}:${stabieleSleutel(sleutel, guidPerId)}`);
  }
  const regels = lines.map(regel => losRefsOp(regel, resolutiePerId));
  const exact = JSON.stringify(resourceCalendars, sorteerSleutels);
  return `${regels.join('\n')}\nresourceCalendars=${exact}`;
}

export function canonTekst(state: AppState): string {
  return canonDeel(buildWriteIFCInput(state, 'planOnly'));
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
    .replace(/(IFCPROPERTYSINGLEVALUE\('(?:CreatedAt|ModifiedAt)',\$,IFCTEXT\(')[^']*(')/g, '$1<tijd>$2')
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

const SCHEMA_SLEUTEL_TEKENS = ['_ps_ifcschemaconfirmed', '_ps_ifcschemaunconfirmed'];

const SCHEMA_RAAKvlak = 'ifcSchemaUnconfirmed is een step-only projectveld (saveKeyPlaces.ts): de IFCX-schrijver schrapt het bewust en de lezer zet het schema bevestigd; het schema zelf wijzigt niet';

function isSchemaUitzondering(regel: string): boolean {
  return SCHEMA_SLEUTEL_TEKENS.some(t => regel.includes(t));
}

export function oraakel1(voor: string, na: string, modus: 'ifc' | 'ifcx' = 'ifc'): Oraakel1Resultaat {
  const kappen = (d: string) => (d.length > 400 ? `${d.slice(0, 400)}…` : d);
  const alle = regelDiff(voor, na);
  const ontwerp: string[] = [];
  const rest: string[] = [];
  for (const d of alle) {
    if (modus === 'ifcx' && isSchemaUitzondering(d)) ontwerp.push(`${kappen(d)} — ${SCHEMA_RAAKvlak}`);
    else rest.push(d);
  }
  return { ok: rest.length === 0, diffs: rest.slice(0, 60).map(kappen), ontwerp: ontwerp.slice(0, 20), volledig: rest };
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
}

export interface Oraakel2Resultaat {
  vanToepassing: boolean;
  ok: boolean;
  diffKind: string;
  ontbrekend: number;
  gewijzigd: number;
  nieuw: number;
  nietEntiteit: number;
  voorbeelden: string[];
  signatuur: string[];
  cKlasseAantal: number;
  verklaard: string[];
  toegestaan: number;
}

export function leegOraakel2(): Oraakel2Resultaat {
  return {
    vanToepassing: false, ok: true, diffKind: '', ontbrekend: 0, gewijzigd: 0, nieuw: 0, nietEntiteit: 0,
    voorbeelden: [], signatuur: [], cKlasseAantal: 0, verklaard: [], toegestaan: 0,
  };
}

const KLASSE_NAMEN = ['', 'P', 'C', 'A', 'V'];

function zelfdeBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function lijstItems(token: string): string[] | null {
  const t = token.trim();
  if (!t.startsWith('(') || !t.endsWith(')')) return null;
  return splitStepArgs(t.slice(1, -1)).map(x => x.trim());
}

function isVerwijderdRef(item: string, verdween: ReadonlySet<number>): boolean {
  const m = /^#(\d+)$/.exec(item);
  return !!m && verdween.has(Number(m[1]));
}

function isToegestaneWijziging(si: StepIndex, i: number, oi: StepIndex, j: number, verdween: ReadonlySet<number>): boolean {
  if (si.type(i) !== oi.type(j)) return false;
  const a = si.argTokens(i) ?? [];
  const b = oi.argTokens(j) ?? [];
  if (a.length !== b.length) return false;
  for (let k = 0; k < a.length; k++) {
    if (a[k].trim() === b[k].trim()) continue;
    const la = lijstItems(a[k]);
    const lb = lijstItems(b[k]);
    if (la === null || lb === null) return false;
    const resterend = la.filter(item => !isVerwijderdRef(item, verdween));
    if (resterend.length !== lb.length) return false;
    for (let x = 0; x < lb.length; x++) if (resterend[x] !== lb[x]) return false;
  }
  return true;
}

export function oraakel2(bron: BronKern, uitvoer: Uint8Array, verdween: ReadonlySet<number> = new Set()): Oraakel2Resultaat {
  const leeg = leegOraakel2();
  const si = scanStep(bron.bytes);
  const classes = bron.classes;
  if (!classes.some(c => c >= 2)) return leeg;
  let oi: StepIndex;
  try {
    oi = scanStep(uitvoer);
  } catch (err) {
    const melding = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { ...leeg, vanToepassing: true, ok: false, diffKind: 'scanner-uitvoer', signatuur: [`scanner weigert de uitvoer: ${melding}`], voorbeelden: [melding] };
  }
  const oc = classify(oi);
  const signatuur: string[] = [];
  const ontbrekend: string[] = [];
  const gewijzigd: string[] = [];
  const nieuw: string[] = [];
  const nietEntiteit: string[] = [];
  const verklaard: string[] = [];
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
    const bronChunk = bron.bytes.subarray(si.start(sp[k]), si.end(sp[k]));
    const outChunk = uitvoer.subarray(oi.start(op[k]), oi.end(op[k]));
    if (!zelfdeBytes(bronChunk, outChunk)) {
      const b = latin1(bronChunk);
      const o = latin1(outChunk);
      nietEntiteit.push(`stuk ${k + 1} (${si.kind(sp[k])}) is anders: bron=${b.slice(0, 160)}`);
      signatuur.push(`niet-entiteit stuk ${k + 1} (${si.kind(sp[k])}) bron=<${b}> uitvoer=<${o}>`);
    }
  }
  const outPerId = new Map<string, number>();
  for (let j = 0; j < oi.count; j++) {
    if (!oi.isEntity(j)) continue;
    const id = oi.id(j);
    if (!outPerId.has(id)) outPerId.set(id, j);
  }
  const bronPerId = new Set<string>();
  for (let i = 0; i < si.count; i++) {
    if (!si.isEntity(i)) continue;
    const id = si.id(i);
    bronPerId.add(id);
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
      const alleWeg = refs.length > 0 && refs.every(r => verdween.has(r));
      if (si.type(i).startsWith('IFCREL') && alleWeg) {
        verklaard.push(label);
      } else {
        ontbrekend.push(label);
        signatuur.push(`ontbrekend #${id} (${si.type(i)}) bron=<${bronChunkTekst}> refs=[${refs.join(',')}] verdween=[${[...verdween].sort((x, y) => x - y).join(',')}]`);
      }
      continue;
    }
    const outChunkTekst = latin1(uitvoer.subarray(oi.start(j), oi.end(j)));
    if (si.type(i) !== oi.type(j) || bronChunkTekst !== outChunkTekst) {
      if (si.type(i).startsWith('IFCREL') && isToegestaneWijziging(si, i, oi, j, verdween)) {
        toegestaan++;
        verklaard.push(`${label} — alleen het verwijderde lid uit de ledenlijst`);
      } else {
        gewijzigd.push(label);
        signatuur.push(`gewijzigd #${id} (${si.type(i)}) bron=<${bronChunkTekst}> uitvoer=<${outChunkTekst}>`);
      }
    }
  }
  for (let j = 0; j < oi.count; j++) {
    if (!oi.isEntity(j)) continue;
    const id = oi.id(j);
    if (bronPerId.has(id)) continue;
    if (oc.classes[j] === 1) continue;
    const outChunkTekst = latin1(uitvoer.subarray(oi.start(j), oi.end(j)));
    nieuw.push(`#${id} (${oi.type(j)}, klasse ${KLASSE_NAMEN[oc.classes[j]] ?? oc.classes[j]})`);
    signatuur.push(`nieuw #${id} (${oi.type(j)}) klasse ${KLASSE_NAMEN[oc.classes[j]] ?? oc.classes[j]} uitvoer=<${outChunkTekst}>`);
  }
  const ok = ontbrekend.length === 0 && gewijzigd.length === 0 && nieuw.length === 0 && nietEntiteit.length === 0;
  const diffKind = !ok
    ? (ontbrekend.length > 0 ? 'ontbrekend'
      : (nieuw.length > 0 ? 'nieuw'
        : (gewijzigd.length > 0 ? 'gewijzigd'
          : (nietEntiteit.length > 0 ? 'niet-entiteit' : 'scanner-uitvoer'))))
    : '';
  return {
    vanToepassing: true,
    ok,
    diffKind,
    ontbrekend: ontbrekend.length,
    gewijzigd: gewijzigd.length,
    nieuw: nieuw.length,
    nietEntiteit: nietEntiteit.length,
    voorbeelden: [...ontbrekend, ...gewijzigd, ...nieuw, ...nietEntiteit].slice(0, 20),
    signatuur,
    cKlasseAantal: cKlasse,
    verklaard: verklaard.slice(0, 20),
    toegestaan,
  };
}

const FASE2_PATROON = /would not be fully preserved/;
const VREEMD_DEEL_PATROON = /cannot save or export it as IFC|could lose that data/;

export function isVerwachteExportWeigering(code: string | null, fout: string | null): boolean {
  return code === 'VALIDATION' && !!fout && (FASE2_PATROON.test(fout) || VREEMD_DEEL_PATROON.test(fout));
}

export function isVerwachteBewerkingWeigering(code: string | null): boolean {
  return code === 'VALIDATION' || code === 'NOT_FOUND' || code === 'CYCLE' || code === 'STALE_PRECONDITION';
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

export function throwSignature(fase: string, err: unknown): FaalSignature {
  return {
    stage: fase,
    orakel: null,
    diffKind: 'throw',
    code: err instanceof Error ? err.name : 'ONBEKEND',
    message: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
  };
}

export function verdweenStepIds(
  stepIds: Readonly<Record<string, number>> | undefined,
  st: AppState,
  editResultaten: readonly BewerkResultaat[],
): Set<number> {
  const uit = goneStepIds(stepIds ?? {}, st);
  for (const e of editResultaten) {
    if (!e.toegepast || e.tool !== 'planner_manage_assignments') continue;
    const actions = Array.isArray(e.args.actions) ? (e.args.actions as Record<string, unknown>[]) : [];
    for (const a of actions) {
      if (a.action === 'remove' && typeof a.resourceId === 'string') {
        const sid = stepIds?.[`res:${a.resourceId}`];
        if (sid !== undefined) uit.add(sid);
      }
    }
  }
  return uit;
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
    rondeMap: '',
  };
}

function digest(tekst: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < tekst.length; i++) {
    h ^= tekst.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

export function signatureVan(u: RondeUitkomst): FaalSignature | null {
  if (!u.openOk && !isVerwachteOpenWeigering(u.openCode, u.openError)) {
    return { stage: 'open', orakel: null, diffKind: 'toolfout', code: u.openCode, message: u.openError };
  }
  for (const e of u.editResultaten) {
    if (!e.ok && !isVerwachteBewerkingWeigering(e.code)) {
      return { stage: 'bewerk', orakel: null, diffKind: 'toolfout', code: e.code, message: e.error };
    }
  }
  for (const rc of u.rekenControles) {
    if (!rc.ok) {
      return {
        stage: `reken-${rc.fase}`, orakel: null,
        diffKind: rc.scheduleError ? 'scheduleError' : 'toolfout',
        code: rc.code, message: rc.scheduleError ?? rc.error,
      };
    }
  }
  if (u.exportError && !isVerwachteExportWeigering(u.exportCode, u.exportError)) {
    return { stage: 'export-ifc', orakel: null, diffKind: 'toolfout', code: u.exportCode, message: u.exportError };
  }
  if (u.ifcxAangevraagd && u.ifcxError) return { stage: 'ifcx-schrijven', orakel: null, diffKind: 'uitvoerfout', code: null, message: u.ifcxError };
  if (u.ifcxAangevraagd && !u.ifcxOk && !u.ifcxError) return { stage: 'ifcx-schrijven', orakel: null, diffKind: 'geen-uitvoer', code: null, message: null };
  if (u.ifcxAangevraagd && !u.heropenIfcxOk) return { stage: 'ifcx-heropenen', orakel: null, diffKind: `heropenen-mislukt#${digest(u.heropenIfcxError ?? '')}`, code: null, message: u.heropenIfcxError };
  if (u.oraakel1Ifc && !u.oraakel1Ifc.ok) {
    return { stage: 'ifc', orakel: 'oraakel1', diffKind: `${u.heropenIfcOk ? 'regels-afwijken' : 'heropenen-mislukt'}#${digest((u.oraakel1Ifc.volledig ?? u.oraakel1Ifc.diffs).join('\n'))}`, code: null, message: null };
  }
  if (u.oraakel1Ifcx && !u.oraakel1Ifcx.ok) {
    return { stage: 'ifcx', orakel: 'oraakel1', diffKind: `${u.heropenIfcxOk ? 'regels-afwijken' : 'heropenen-mislukt'}#${digest((u.oraakel1Ifcx.volledig ?? u.oraakel1Ifcx.diffs).join('\n'))}`, code: null, message: null };
  }
  if (u.oraakel2.vanToepassing && !u.oraakel2.ok) {
    return { stage: 'ifc', orakel: 'oraakel2', diffKind: `${u.oraakel2.diffKind || 'afwijking'}#${digest(u.oraakel2.signatuur.join('\n'))}`, code: null, message: null };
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
}

export async function speelRonde(opts: SpeelOpties): Promise<RondeUitkomst> {
  const t0 = performance.now();
  const rondeMap = join(opts.werkRoot, `${opts.pogingsLabel}-ronde-${opts.round}`);
  rmSync(rondeMap, { recursive: true, force: true });
  mkdirSync(rondeMap, { recursive: true });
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
    if (opts.start.soort === 'gegenereerd') {
      writeFileSync(startPad, gegenereerdeIfc(opts.start.genSeed, opts.start.grootte));
    } else {
      copyFileSync(opts.start.bestand!, startPad);
    }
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
      basis.signature = { stage: 'open', orakel: null, diffKind: 'toolfout', code: open.code, message: open.error };
      basis.status = 'FAIL';
      basis.ms = performance.now() - t0;
      return basis;
    }
    const st = () => hostA.app.store.getState();
    basis.modelInBron = hasForeignContent(st().ifcSource) && !!st().ifcSource!.buildingModel;
    const edits = opts.edits ?? genereerEdits(st(), opts.rng);
    basis.edits = edits;
    let canonVóór = canonTekst(st());
    fase = 'bewerk';
    for (const edit of edits) {
      injecteer();
      const r = await callTool(hostA, edit.tool, losEditArgs(edit, st()));
      const canonNa = canonTekst(st());
      const toegepast = r.ok && canonNa !== canonVóór;
      basis.editResultaten.push({
        tool: edit.tool, args: edit.args, ok: r.ok, code: r.code, error: r.error,
        itemRejections: r.itemRejections, toegepast,
      });
      if (!r.ok && !isVerwachteBewerkingWeigering(r.code)) {
        basis.signature = { stage: 'bewerk', orakel: null, diffKind: 'toolfout', code: r.code, message: r.error };
        basis.status = 'FAIL';
        basis.ms = performance.now() - t0;
        return basis;
      }
      canonVóór = canonNa;
    }
    basis.bewerkt = basis.editResultaten.some(e => e.toegepast);
    fase = 'reken-voor-export';
    injecteer();
    basis.rekenControles.push(rekenControle(await callTool(hostA, 'planner_get_project_info', {}), 'voor-export'));
    const voor = canonTekst(st());
    const verdween = verdweenStepIds(st().ifcSource?.stepIds, st(), basis.editResultaten);
    const ifcPad = join(rondeMap, 'uit.ifc');
    try {
      fase = 'ifc';
      injecteer();
      const exportRes = await callTool(hostA, 'planner_export_ifc', { path: ifcPad, overwrite: true });
      basis.exportOk = exportRes.ok;
      basis.exportError = exportRes.error;
      basis.exportCode = exportRes.code;
      if (!exportRes.ok) {
        basis.exportStatus = isVerwachteExportWeigering(exportRes.code, exportRes.error) ? 'geweigerd-bescherming' : 'fout';
      } else {
        basis.exportStatus = 'geschreven';
        const ifcBytes = readFileSync(ifcPad);
        const bron: IfcSource | null = st().ifcSource ?? null;
        if (bron && hasForeignContent(bron)) {
          basis.oraakel2 = oraakel2({ bytes: bron.bytes, classes: bron.classes }, ifcBytes, verdween);
        }
        const hostB = await maakHost(rondeMap, opts.vlaggen);
        const heropenIfc = await callTool(hostB, 'planner_import_schedule', { path: ifcPad });
        basis.heropenIfcOk = heropenIfc.ok;
        basis.heropenIfcError = heropenIfc.error;
        if (heropenIfc.ok) {
          basis.rekenControles.push(rekenControle(await callTool(hostB, 'planner_get_project_info', {}), 'heropen-ifc'));
          basis.oraakel1Ifc = oraakel1(voor, canonTekst(hostB.app.store.getState()), 'ifc');
        } else {
          basis.oraakel1Ifc = { ok: false, diffs: [`heropenen mislukt: ${heropenIfc.error ?? 'onbekend'}`], ontwerp: [] };
        }
      }
    } catch (err) {
      basis.signature = throwSignature(fase, err);
    }
    if (opts.vlaggen) {
      const ifcxPad = join(rondeMap, 'uit.ifcx');
      try {
        fase = 'ifcx';
        injecteer();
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
          writeFileSync(ifcxPad, output.content, 'utf8');
          basis.ifcxOk = true;
        } else {
          basis.ifcxError = 'ifcx-uitvoer is bytes, geen tekst';
        }
        if (basis.ifcxOk) {
          const bytes = new Uint8Array(readFileSync(ifcxPad));
          const parsed = await parseOpenedFile({ name: 'uit.ifcx', bytes }, undefined, { ifcx: true });
          const hostC = await maakHost(rondeMap, opts.vlaggen);
          hostC.app.store.getState().openAsDocument(parsed, { name: 'uit.ifcx', ref: null, saveTarget: false });
          basis.rekenControles.push(rekenControle(await callTool(hostC, 'planner_get_project_info', {}), 'heropen-ifcx'));
          basis.heropenIfcxOk = true;
          basis.oraakel1Ifcx = oraakel1(voor, canonTekst(hostC.app.store.getState()), 'ifcx');
        }
      } catch (err) {
        if (basis.ifcxOk) {
          basis.heropenIfcxOk = false;
          basis.heropenIfcxError = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
          basis.oraakel1Ifcx = { ok: false, diffs: [`heropenen ifcx mislukt: ${basis.heropenIfcxError}`], ontwerp: [] };
        } else {
          basis.ifcxError = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
        }
        basis.signature = basis.signature ?? throwSignature(fase, err);
      }
    }
    basis.signature = basis.signature ?? signatureVan(basis);
    basis.status = basis.signature ? 'FAIL' : 'ok';
    basis.ms = performance.now() - t0;
    return basis;
  } catch (err) {
    basis.signature = throwSignature(fase, err);
    basis.status = 'FAIL';
    basis.ms = performance.now() - t0;
    return basis;
  }
}

export function zelfdeSignature(a: FaalSignature | null, b: FaalSignature | null): boolean {
  if (!a || !b) return false;
  return a.stage === b.stage && a.orakel === b.orakel && a.diffKind === b.diffKind && a.code === b.code;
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
}

export async function shrink(opts: ShrinkOpts, speel: SpeelFn, pogingen: { teller: number }, maxReplays = 60): Promise<{ edits: EditSpec[]; uitkomst: RondeUitkomst; map: string; reproductie: boolean; origineel: RondeUitkomst }> {
  let poging = 0;
  const origineel = await speel(opts.edits, `k${pogingen.teller++}`);
  poging++;
  const reproductie = zelfdeSignature(opts.signature, origineel.signature);
  let beste = { edits: opts.edits as EditSpec[], uitkomst: origineel, map: origineel.rondeMap, reproductie, origineel };
  if (reproductie) {
    for (const subset of subsetsOpGrootte(opts.edits)) {
      if (subset.length === opts.edits.length) continue;
      if (poging >= maxReplays) break;
      const u = await speel(subset, `k${pogingen.teller++}`);
      poging++;
      if (u.signature && zelfdeSignature(opts.signature, u.signature)) {
        beste = { edits: [...subset], uitkomst: u, map: u.rondeMap, reproductie, origineel };
        break;
      }
    }
  }
  return beste;
}

export { latin1, latin1Bytes };
