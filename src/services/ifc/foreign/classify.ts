/**
 * Indeling van een STEP-bestand in P, C, A en V (#804 fase 0, ontwerp "Gebouwmodel behouden" §4.2).
 *
 * Fase 0 is een haalbaarheidsproef: deze module wordt nog nergens in de app aangeroepen. Alleen de
 * poort `tests/planning/check-ifc-foreign-classify.ts` en de meting gebruiken haar. De Python-voorproef
 * `scripts/proef/classify-v9.py` is de referentie; de poort vergelijkt beide.
 *
 * Vier stappen, een pure functie van de index (`StepIndex`):
 *  1. D: de domeinobjecten die de lezer nu kiest (`selectPlanning`).
 *  2. R: de relaties die passen op een van de zes patronen die de writer schrijft.
 *  3. Own: alles wat vooruit bereikbaar is vanuit D ∪ R, alleen via typen die de writer schrijft (W).
 *     Vanuit een eigen pset of template volgt Own alleen de properties die de lezer leest; een andere
 *     property is een vreemd lid.
 *  4. Ext: alles wat vooruit bereikbaar is vanuit een stuk buiten Own, plus de owner history van een D-
 *     of R-stuk van vreemde herkomst en de doelen van `#`-tokens in constante slots. Ext loopt niet door
 *     D en R heen.
 * Uitkomst: P = D ∪ R ∪ (Own − Ext), C = (Own ∩ Ext) − D − R, A = buiten Own met een verwijzing naar een
 * P-stuk, V = de rest.
 */
import type { StepIndex } from './stepScanner';
import { jsonMembers, parsedJson } from '../jsonMembers';
import { STRUCTURE_KEYS, fittedStructure, stepJsonReading, type StructureEvidence } from '../stepJsonMembers';
import {
  ACTIVITY_CODE_ID_SUFFIX, OPS_JSON_PROPS, OWN_PSET_PROPERTY_NAMES, OWN_TEMPLATE_NAMES, PER_TASK_PSET_BY_NAME, PER_TASK_PSETS, PROP, PSET, readContractWeekValue, PSET_OWNER_KIND_BY_NAME, isOnePerOwnerPset,
  isXerArchiveChunkName, ownValue, readRegisterPset, typedValueKind, recordedWrittenNames, parseWrittenNamesRecord, type WrittenNamesRecord, registerPsetOwner, type PsetOwnerKind,
} from '../ifcPsets';
import { IFC_TO_RESOURCE_TYPE } from '../ifcConstants';
import { decodeQuotedSegments } from '../stepLexical';
import { isBaselineWorkControl, lostPredefinedType, workControlSlots } from '../ifcWorkControlSlots';
import { pushAll } from '@/utils/pushAll';
import { ifcDateTimeValue, WRITER_ENTITY_TYPES } from '../ifcWriter';
import { isAssignmentKeyName } from '../assignmentKeys';

export type ChunkClass = 'P' | 'C' | 'A' | 'V';
const CLASS_NAMES: readonly (ChunkClass | undefined)[] = [undefined, 'P', 'C', 'A', 'V'];
const P = 1;
const C = 2;
const A = 3;
const V = 4;

/** Wat de lezer tot domeingegevens maakt (stap 1). Alle waarden zijn stukindexen in bronvolgorde. */
interface PlanningSelection {
  /** Het werkplan dat de lezer kiest: het eerste `IfcWorkPlan` in het bestand, of -1. */
  readonly workPlan: number;
  /** Alle werkschema's die geen baseline zijn. */
  readonly liveSchedules: readonly number[];
  /** De eigen baselinekoppen (`BASELINE`-schema's die bij een item in `OPS_Baselines` horen). */
  readonly ownBaselines: readonly number[];
  /** De taken die de lezer leest (alles buiten de baselinebomen, `collectBaselineTaskStepIds`). */
  readonly tasks: readonly number[];
  readonly resources: readonly number[];
  readonly calendars: readonly number[];
  /** `IfcRelSequence` tussen twee taken in D. */
  readonly sequences: readonly number[];
  /** D als vlag per stuk (1 = in D). */
  readonly inD: Uint8Array;
  readonly registerPsets: ReadonlyMap<string, number>;
  readonly project: number;
}

export interface Classification {
  readonly selection: PlanningSelection;
  /** Klasse per stuk: 0 = geen entiteit (kop, `DATA;`, staart), 1 = P, 2 = C, 3 = A, 4 = V. */
  readonly classes: Uint8Array;
  readonly inR: Uint8Array;
  readonly inOwn: Uint8Array;
  readonly inExt: Uint8Array;
  /** Aantallen over de entiteiten. */
  readonly counts: Readonly<Record<ChunkClass, number>>;
  /** Properties in een eigen pset (of property-templates in een eigen template) die de lezer niet leest. */
  readonly foreignMembers: readonly number[];
  /** D- en R-stukken waarvan de owner history niet naar de applicatie `'OPS'` wijst (§4.5). */
  readonly foreignOrigin: readonly number[];
  readonly pinnedPsets: readonly number[];
}

export function classOf(c: Classification, i: number): ChunkClass | undefined {
  return CLASS_NAMES[c.classes[i]];
}

/**
 * Herkenner voor de sleutels van `OPS_Assignments` (ontwerp #804 v19 §4.2): elke sleutel in GlobalId-vorm is eigen,
 * kaal of met `#n`, ook als het er meer zijn dan toewijzingen. Een andere naam (`VendorSecretNote`) is een vreemd lid.
 * Kale sleutels schreef alleen main tussen e1ac01947 en 87ebd4d46 (3 juli 2026); het ontwerp zegt "tot en met
 * v2026.7.3", maar geen release-tag schreef ze (zie het evidence-document van fase 0).
 */
export function isOwnAssignmentKey(name: string): boolean {
  return isAssignmentKeyName(name);
}

/** De chunksleutels van het XER-bronarchief (`ByteChunk000000`, `DiagnosticsChunk000000`). */
function isXerArchiveChunkKey(name: string): boolean {
  return isXerArchiveChunkName(name);
}

/** Het register: per eigen pset de vaste property-namen (descriptors plus `OWN_PSET_PROPERTY_NAMES`). */
const FIXED_PROPERTIES: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ...PER_TASK_PSETS.map((d): [string, ReadonlySet<string>] => [d.name, new Set(d.readProps)]),
  ...Object.entries(OWN_PSET_PROPERTY_NAMES).map(([k, v]): [string, ReadonlySet<string>] => [k, new Set(v)]),
]);
/** De namen van alle eigen psets. */
export const REGISTER_PSET_NAMES: ReadonlySet<string> = new Set(FIXED_PROPERTIES.keys());
const TEMPLATE_NAMES: ReadonlySet<string> = new Set(OWN_TEMPLATE_NAMES);
const OWN_JSON = { parses: (text: string) => parsedJson(text).ok, splits: (text: string) => jsonMembers(text) !== undefined };
const RESOURCE_TYPES: ReadonlySet<string> = new Set(Object.keys(IFC_TO_RESOURCE_TYPE));

export interface OwnStructure {
  readonly codes: ReadonlyMap<string, ReadonlySet<string>>;
  readonly fields: ReadonlySet<string>;
}

export function isOwnPsetMember(index: StepIndex, structure: OwnStructure, psetName: string, prop: number): boolean {
  const t = index.type(prop);
  const name = index.name(prop) ?? '';
  if (psetName === PSET.Assignments) return t === 'IFCPROPERTYSINGLEVALUE' && isOwnAssignmentKey(name);
  if (psetName === PSET.ActivityCodes) {
    if (t === 'IFCPROPERTYSINGLEVALUE' && name.endsWith(ACTIVITY_CODE_ID_SUFFIX)) {
      return structure.codes.has(name.slice(0, -ACTIVITY_CODE_ID_SUFFIX.length));
    }
    const codes = structure.codes.get(name);
    return t === 'IFCPROPERTYENUMERATEDVALUE' && codes !== undefined && codes.has((index.enumValues(prop) ?? [])[0] ?? '\u0000');
  }
  if (psetName === PSET.CustomFields) return t === 'IFCPROPERTYSINGLEVALUE' && structure.fields.has(name);
  if (t !== 'IFCPROPERTYSINGLEVALUE') return false;
  if (psetName === PSET.XerSourceArchive && isXerArchiveChunkKey(name)) return true;
  if (psetName === PSET.ProjectSettings && (name === PROP.ProjectSettings.ShowContractWeeks || name === PROP.ProjectSettings.ContractStartDate)) {
    return readContractWeekValue(name, decodeQuotedSegments(index.argTokens(prop)?.[2] ?? '')) !== undefined;
  }
  if (!FIXED_PROPERTIES.get(psetName)?.has(name)) return false;
  return ownValue(psetName, name, {
    kind: () => index.propertyValueKind(prop) ?? typedValueKind(index.argTokens(prop)?.[2] ?? ''),
    token: () => index.argTokens(prop)?.[2] ?? '',
    text: () => index.propertyText(prop),
  }, OWN_JSON) ?? true;
}

export function isUnreadableTaskJson(index: StepIndex, set: number, prop: number): boolean {
  const setName = index.name(set) ?? '', name = index.name(prop) ?? '';
  return index.type(prop) === 'IFCPROPERTYSINGLEVALUE' && PER_TASK_PSET_BY_NAME.has(setName) && OPS_JSON_PROPS.get(setName)?.has(name) === true
    && index.propertyValueKind(prop) === 'text' && !OWN_JSON.parses(index.propertyText(prop) ?? '')
    && !carriesMoreThanValue(index, prop) && index.refsAt(set, 4).every(m => m === prop || index.name(m) !== name);
}

/** Alle doelstukken op argumentpositie `arg`, ook verwijzingen naar een `#id` dat niet bestaat (-1). */
function targetsAt(index: StepIndex, i: number, arg: number): number[] {
  const out: number[] = [];
  for (let k = index.outStart(i); k < index.outEnd(i); k++) if (index.outArg(k) === arg) out.push(index.outTarget(k));
  return out;
}

/** Eigen herkomst (§4.5): de owner history (argument 1) wijst met `OwningApplication` naar de applicatie `'OPS'`. */
/** Wijst de owner history van stuk `i` naar de applicatie `'OPS'`? (Ook voor `mergeWriter.ts`.) */
export function hasOwnOrigin(index: StepIndex, i: number): boolean {
  const oh = index.refAt(i, 1);
  if (oh < 0 || index.type(oh) !== 'IFCOWNERHISTORY') return false;
  const app = index.refAt(oh, 1);
  return app >= 0 && index.application(app)?.identifier === 'OPS';
}

export function isOwnBaselineHead(index: StepIndex, i: number): boolean {
  if (index.type(i) !== 'IFCWORKSCHEDULE') return false;
  const tokens = index.argTokens(i) ?? [];
  if (tokens[workControlSlots(tokens).predefinedType]?.trim() === '.BASELINE.') return true;
  return lostPredefinedType(tokens) && hasOwnOrigin(index, i) && readerLiveSchedule(index) !== i;
}

const readerLiveSchedules = new WeakMap<StepIndex, number>();

function readerLiveSchedule(index: StepIndex): number {
  let live = readerLiveSchedules.get(index);
  if (live !== undefined) return live;
  live = -1;
  for (let i = 0; i < index.count; i++) {
    if (index.isEntity(i) && index.type(i) === 'IFCWORKSCHEDULE' && !isBaselineWorkControl(index.argTokens(i) ?? [])) {
      live = i;
      break;
    }
  }
  readerLiveSchedules.set(index, live);
  return live;
}

function relatesTo(index: StepIndex, pset: number, owner: number): boolean {
  for (let k = index.inStart(pset); k < index.inEnd(pset); k++) {
    const rel = index.inSource(k);
    if (index.inArg(k) === 5 && index.type(rel) === 'IFCRELDEFINESBYPROPERTIES' && index.refsAt(rel, 4).includes(owner)) return true;
  }
  return false;
}

export function ownedRelation(index: StepIndex, pset: number, relatedOf: (rel: number) => readonly number[],
  isOwner: (x: number) => boolean): number {
  let chosen = -1;
  for (let k = index.inStart(pset); k < index.inEnd(pset); k++) {
    const rel = index.inSource(k);
    if (rel < 0 || (chosen >= 0 && rel > chosen) || index.inArg(k) !== 5 || index.type(rel) !== 'IFCRELDEFINESBYPROPERTIES'
      || !index.lastArgIsPlainRef(rel)) continue;
    const related = relatedOf(rel);
    if (related.length === 1 && isOwner(related[0])) chosen = rel;
  }
  return chosen >= 0 && sharesTaskProperty(index, pset, relatedOf(chosen)[0], relatedOf) ? -1 : chosen;
}

export function sharesTaskProperty(index: StepIndex, pset: number, owner: number,
  relatedOf: (rel: number) => readonly number[]): boolean {
  if (owner < 0 || index.type(owner) !== 'IFCTASK') return false;
  const name = index.name(pset) ?? '';
  const props = index.refsAt(pset, 4).filter(p => p >= 0 && index.inEnd(p) - index.inStart(p) > 1
    && index.type(p) === 'IFCPROPERTYSINGLEVALUE' && FIXED_PROPERTIES.get(name)?.has(index.name(p) ?? ''));
  if (!props.length) return false;
  for (let k = index.inStart(owner); k < index.inEnd(owner); k++) {
    const r = index.inSource(k);
    if (index.inArg(k) !== 4 || index.type(r) !== 'IFCRELDEFINESBYPROPERTIES' || !index.lastArgIsPlainRef(r)) continue;
    const peer = index.refAt(r, 5);
    if (peer < 0 || peer === pset || index.type(peer) !== 'IFCPROPERTYSET' || index.name(peer) !== name) continue;
    const owners = relatedOf(r);
    if (owners.length === 1 && owners[0] === owner && index.refsAt(peer, 4).some(p => props.includes(p))) return true;
  }
  return false;
}

export function pinnedPsetOwner(index: StepIndex, isP: (i: number) => boolean, pset: number, project: number, liveSchedule: number): number {
  for (let k = index.inStart(pset); k < index.inEnd(pset); k++) {
    const from = index.inSource(k);
    if (from >= 0 && isP(from) && index.inArg(k) === 5 && index.type(from) === 'IFCRELDEFINESBYPROPERTIES') return index.refAt(from, 4);
  }
  const kind = PSET_OWNER_KIND_BY_NAME.get(index.name(pset) ?? '');
  return kind === 'project' ? project : kind === 'schedule' ? liveSchedule : -1;
}

/** Is dit werkschema een baseline? Op het slot `PredefinedType` (`workControlSlots`), zoals de lezer. */
function isBaselineSchedule(index: StepIndex, i: number): boolean {
  const wc = index.workControl(i);
  if (!wc) return false;
  return isBaselineWorkControl(wc.slotTokens);
}

/**
 * Stap 1: de domeinobjecten D, met letterlijk de regels van de huidige lezer (`readIFC`):
 *  - het eerste `IfcWorkPlan` (`extractProject`);
 *  - alle taken buiten de baselinebomen; die bomen tellen alleen als er een live-schema met minstens één
 *    taak is (`collectBaselineTaskStepIds`);
 *  - alle resources (`IFC_TO_RESOURCE_TYPE`) en alle `IfcWorkCalendar`'s;
 *  - elke `IfcRelSequence` tussen twee taken in D;
 *  - het eerste live-schema (zoals `readIFC`), andere live-schema's alleen bij eigen herkomst, en de eigen
 *    baselinekoppen (§4.2, spec v20).
 *
 * Plus de ene uitzondering uit §4.2 (Opus, ronde 8): een live-schema van **eigen herkomst** sluit de baselinebomen
 * altijd uit, ook zonder taken. Anders werd een Bonsai-baselineboom D nadat de planner alle taken wiste, en verdween
 * hij bij het volgende opslaan. Die regel zit nog niet in `readIFC`: op zo'n bestand kiest `selectPlanning` andere
 * taken dan de lezer van nu. Fase 1 moet de lezer dezelfde regel geven (de poort toont het verschil op
 * `fix1-leeg-live.ifc` uit het corpus).
 */
export function selectPlanning(index: StepIndex): PlanningSelection {
  const n = index.count;
  const inD = new Uint8Array(n);
  let workPlan = -1;
  const schedules: number[] = [];
  const baseline = new Uint8Array(n);
  const live = new Uint8Array(n);
  const allTasks: number[] = [];
  const resources: number[] = [];
  const calendars: number[] = [];
  const registerCandidates = new Map<string, number[]>();
  let project = -1;
  for (let i = 0; i < n; i++) {
    if (!index.isEntity(i)) continue;
    const t = index.type(i);
    if (t === 'IFCPROPERTYSET') {
      const name = index.name(i) ?? '';
      if (isOnePerOwnerPset(name)) {
        const list = registerCandidates.get(name);
        if (list) list.push(i); else registerCandidates.set(name, [i]);
      }
    } else if (t === 'IFCPROJECT') {
      if (project < 0) project = i;
    } else if (t === 'IFCWORKSCHEDULE') {
      schedules.push(i);
      if (isBaselineSchedule(index, i)) baseline[i] = 1; else live[i] = 1;
    } else if (t === 'IFCWORKPLAN') {
      if (workPlan < 0) workPlan = i;
    } else if (t === 'IFCTASK') allTasks.push(i);
    else if (t === 'IFCWORKCALENDAR') calendars.push(i);
    else if (RESOURCE_TYPES.has(t)) resources.push(i);
  }

  // Baselinebomen (spiegel van `collectBaselineTaskStepIds`).
  const excluded = new Uint8Array(n);
  const hasBaseline = schedules.some(s => baseline[s]);
  const hasLive = schedules.some(s => live[s]);
  if (hasBaseline && hasLive) {
    const baselineRoots: number[] = [];
    const liveRoots: number[] = [];
    const nestedUnder = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      if (!index.isEntity(i)) continue;
      const t = index.type(i);
      if (t === 'IFCRELNESTS') {
        const relating = index.refAt(i, 4);
        if (relating < 0) continue;
        const related = index.refsAt(i, 5);
        if (baseline[relating]) pushAll(baselineRoots, related);
        else if (live[relating]) pushAll(liveRoots, related);
        else {
          let kids = nestedUnder.get(relating);
          if (!kids) nestedUnder.set(relating, kids = []);
          pushAll(kids, related);
        }
      } else if (t === 'IFCRELASSIGNSTOCONTROL') {
        const control = index.refAt(i, 6);
        if (control < 0) continue;
        const related = index.refsAt(i, 4);
        if (baseline[control]) pushAll(baselineRoots, related);
        else if (live[control]) pushAll(liveRoots, related);
      }
    }
    const tree = (roots: number[]): Set<number> => {
      const seen = new Set<number>();
      const todo = [...roots];
      while (todo.length > 0) {
        const id = todo.pop()!;
        if (seen.has(id)) continue;
        seen.add(id);
        pushAll(todo, nestedUnder.get(id) ?? []);
      }
      return seen;
    };
    const liveTree = tree(liveRoots);
    const ownLive = schedules.some(sc => live[sc] && hasOwnOrigin(index, sc));
    if (liveTree.size > 0 || ownLive) for (const id of tree(baselineRoots)) if (!liveTree.has(id)) excluded[id] = 1;
  }
  const tasks = allTasks.filter(i => !excluded[i]);
  for (const i of tasks) inD[i] = 1;
  const firstLive = schedules.find(s => live[s]) ?? -1;
  const registerPsets = new Map<string, number>();
  for (const [name, candidates] of registerCandidates) {
    const owner = registerPsetOwner(name, { project: () => project, schedule: () => firstLive }) ?? -1;
    if (owner < 0) continue;
    const pset = readRegisterPset(candidates, c => relatesTo(index, c, owner));
    if (pset !== undefined) registerPsets.set(name, pset);
  }

  // Eigen baselinekoppen: onder het D-werkplan geaggregeerd, Name en CreationDate gelijk aan een item in
  // `OPS_Baselines`, en geen taken eronder. `OPS_Baselines` zoals `extractBaselines`: de laatste geldige lijst.
  const aggregated = new Uint8Array(n);
  let baselineItems: { name: string; createdAt: string }[] = [];
  for (let i = 0; i < n; i++) {
    if (!index.isEntity(i)) continue;
    const t = index.type(i);
    if (t === 'IFCRELAGGREGATES' && workPlan >= 0 && index.refAt(i, 4) === workPlan) {
      for (const s of index.refsAt(i, 5)) if (index.type(s) === 'IFCWORKSCHEDULE') aggregated[s] = 1;
    } else if (t === 'IFCPROPERTYSET' && index.name(i) === PSET.Baselines && registerPsets.get(PSET.Baselines) === i) {
      for (const prop of index.refsAt(i, 4)) {
        if (index.type(prop) !== 'IFCPROPERTYSINGLEVALUE' || index.name(prop) !== 'Baselines') continue;
        const raw = index.propertyText(prop);
        if (raw === undefined) continue;
        try {
          const parsed: unknown = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            baselineItems = parsed.map((b: unknown) => {
              const o = (b && typeof b === 'object' ? b : {}) as { name?: unknown; createdAt?: unknown };
              return { name: typeof o.name === 'string' ? o.name : '', createdAt: typeof o.createdAt === 'string' ? o.createdAt : '' };
            });
          }
        } catch { /* corrupte JSON: de lezer negeert hem ook */ }
      }
    }
  }
  const hasTasksUnder = (s: number): boolean => {
    for (let k = index.inStart(s); k < index.inEnd(s); k++) {
      const rel = index.inSource(k);
      const t = index.type(rel);
      const arg = index.inArg(k);
      const relatedArg = t === 'IFCRELASSIGNSTOCONTROL' && arg === 6 ? 4 : t === 'IFCRELNESTS' && arg === 4 ? 5 : -1;
      if (relatedArg >= 0 && index.refsAt(rel, relatedArg).some(x => index.type(x) === 'IFCTASK')) return true;
    }
    return false;
  };
  const ownBaselines = schedules.filter(s => {
    if (!baseline[s] || !aggregated[s] || hasTasksUnder(s)) return false;
    const wc = index.workControl(s)!;
    return baselineItems.some(b => b.name === wc.name
      && (!b.createdAt || wc.creationDate === ifcDateTimeValue(b.createdAt)));
  });
  const liveSchedules = schedules.filter(s => live[s]);

  if (workPlan >= 0) inD[workPlan] = 1;
  // Het eerste live-schema in de volgorde van het bestand is D, zoals `readIFC` het kiest (`ifcReader.ts:445`; spec v20,
  // §4.2 stap 1; besluit wrakko, 9 november 2026). Een ander live-schema is alleen D bij eigen herkomst (de oude writer
  // schreef er soms meer); een ander live-schema van vreemde herkomst blijft vreemd, met zijn relaties als A (§4.6).
  for (const s of liveSchedules) if (s === liveSchedules[0] || hasOwnOrigin(index, s)) inD[s] = 1;
  for (const s of ownBaselines) inD[s] = 1;
  for (const r of resources) inD[r] = 1;
  for (const c of calendars) inD[c] = 1;
  const sequences: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!index.isEntity(i) || index.type(i) !== 'IFCRELSEQUENCE') continue;
    const pred = index.refAt(i, 4);
    const succ = index.refAt(i, 5);
    if (pred >= 0 && succ >= 0 && inD[pred] && inD[succ]
      && index.type(pred) === 'IFCTASK' && index.type(succ) === 'IFCTASK') sequences.push(i);
  }
  for (const s of sequences) inD[s] = 1;
  return { workPlan, liveSchedules, ownBaselines, tasks, resources, calendars, sequences, inD, registerPsets, project };
}

/** Namen van de codetypen en velden uit `OPS_StructureMeta`, met terugval op de templates (`extractStructure`). */
export interface StructureDefinitions {
  readonly codeTypes: readonly { id?: unknown; name: string; codes: string[] }[];
  readonly fieldDefs: readonly { id?: unknown; name: string }[];
  readonly fieldsFromTemplates: boolean;
  readonly writtenNames: WrittenNamesRecord | undefined;
}

export function structureNames(index: StepIndex, registerPsets: ReadonlyMap<string, number>) {
  return namesForDefinitions(structureDefinitions(index, registerPsets));
}

export function namesForDefinitions(definitions: StructureDefinitions): {
  codes: Map<string, Set<string>>; fields: Set<string>; legacyShared: ReadonlySet<string>;
} {
  const { codeTypes, fieldDefs, writtenNames } = definitions;
  const fields = recordedWrittenNames(fieldDefs, writtenNames?.customFieldDefs).filter((name): name is string => name !== undefined);
  const codeNames = recordedWrittenNames(codeTypes, writtenNames?.activityCodeTypes);
  return { codes: new Map(codeTypes.map((t, i) => [codeNames[i]!, new Set(t.codes)])), fields: new Set(fields), legacyShared: legacySharedFieldNames(definitions) };
}

export function legacySharedFieldNames({ fieldDefs, fieldsFromTemplates, writtenNames }: StructureDefinitions): ReadonlySet<string> {
  const shared = new Set<string>();
  if (fieldsFromTemplates || writtenNames?.customFieldDefs !== undefined) return shared;
  const seen = new Set<string>();
  for (const def of fieldDefs) {
    if (typeof def.id !== 'string') continue;
    if (seen.has(def.name)) shared.add(def.name);
    seen.add(def.name);
  }
  return shared;
}

export function shadowedFieldProperty(index: StepIndex, pset: number, prop: number, legacyShared: ReadonlySet<string>): boolean {
  const name = index.name(prop) ?? '';
  if (!legacyShared.has(name)) return false;
  const members = index.refsAt(pset, 4);
  const at = members.lastIndexOf(prop);
  return members.slice(at + 1).some(m => m >= 0 && index.type(m) === 'IFCPROPERTYSINGLEVALUE' && (index.name(m) ?? '') === name);
}

export function carriesMoreThanValue(index: StepIndex, prop: number): boolean {
  const args = index.argTokens(prop) ?? [];
  if ((args[1]?.trim() ?? '$') !== '$' || (args[3]?.trim() ?? '$') !== '$') return true;
  const referrers = new Set<number>();
  for (let k = index.inStart(prop); k < index.inEnd(prop); k++) if (index.inSource(k) >= 0) referrers.add(index.inSource(k));
  return referrers.size > 1;
}

function structureTemplates(index: StepIndex): { codeTypes: { name: string; codes: string[] }[]; fieldNames: string[] } {
  const codeTypes: { name: string; codes: string[] }[] = [];
  const fieldNames: string[] = [];
  for (let i = 0; i < index.count; i++) {
    if (!index.isEntity(i) || index.type(i) !== 'IFCPROPERTYSETTEMPLATE') continue;
    const setName = index.name(i);
    for (const tmpl of index.refsAt(i, 6)) {
      if (index.type(tmpl) !== 'IFCSIMPLEPROPERTYTEMPLATE') continue;
      const name = index.name(tmpl) ?? '';
      const templateType = index.templateType(tmpl);
      if (setName === PSET.CustomFields && templateType === 'P_SINGLEVALUE') fieldNames.push(name);
      else if (setName === PSET.ActivityCodes && templateType === 'P_ENUMERATEDVALUE') {
        const en = index.refAt(tmpl, 7);
        codeTypes.push({ name, codes: en >= 0 && index.type(en) === 'IFCPROPERTYENUMERATION' ? index.enumValues(en) ?? [] : [] });
      }
    }
  }
  return { codeTypes, fieldNames };
}

export function structureDefinitions(index: StepIndex, registerPsets: ReadonlyMap<string, number>): StructureDefinitions {
  let codeTypes: { id?: unknown; name: string; codes: string[] }[] = [];
  let fieldDefs: { id?: unknown; name: string }[] = [];
  let writtenNames: WrittenNamesRecord | undefined;
  const unreadable = new Set<string>();
  let templates: ReturnType<typeof structureTemplates> | undefined;
  const fromTemplates = () => templates ??= structureTemplates(index);
  const evidence = (): StructureEvidence => ({
    activityCodeTypes: fromTemplates().codeTypes, customFieldDefs: fromTemplates().fieldNames, writtenFieldNames: writtenNames?.customFieldDefs,
    writtenCodeNames: writtenNames?.activityCodeTypes,
  });
  const meta = registerPsets.get(PSET.StructureMeta);
  for (const i of meta === undefined ? [] : [meta]) {
    const props = index.refsAt(i, 4).filter(prop => index.type(prop) === 'IFCPROPERTYSINGLEVALUE');
    const isUpdate = (prop: number) => index.name(prop) === PROP.StructureMeta.structureUpdate;
    const isRecord = (prop: number) => index.name(prop) === PROP.StructureMeta.propertyNames;
    for (const prop of props.filter(isRecord)) writtenNames = parseWrittenNamesRecord(index.propertyText(prop));
    const structures = props.filter(prop => !isRecord(prop));
    for (const prop of [...structures.filter(prop => !isUpdate(prop)), ...structures.filter(isUpdate)]) {
      const raw = index.propertyText(prop);
      if (raw === undefined) continue;
      const whole = parsedJson(raw);
      let meta: { activityCodeTypes?: unknown; customFieldDefs?: unknown } = {};
      const body = /^IFC\w+\s*\(\s*'([\s\S]*)'\s*\)$/i.exec(index.argTokens(prop)?.[2]?.trim() ?? '')?.[1];
      if (whole.ok) {
        if (whole.value !== null && typeof whole.value === 'object') {
          meta = body === undefined || Array.isArray(whole.value) ? whole.value as typeof meta
            : fittedStructure(whole.value as Record<string, unknown>, body, evidence);
        }
      } else {
        if (body === undefined) continue;
        const reading = stepJsonReading(body, STRUCTURE_KEYS, evidence);
        for (const key of reading.unreadable) unreadable.add(key);
        meta = reading.values;
      }
      if (Array.isArray(meta.activityCodeTypes)) {
        codeTypes = meta.activityCodeTypes.map((t: unknown) => {
          const o = (t && typeof t === 'object' ? t : {}) as { id?: unknown; name?: unknown; values?: unknown };
          const values = Array.isArray(o.values) ? o.values : [];
          return {
            id: o.id, name: typeof o.name === 'string' ? o.name : '',
            codes: values.map((v: unknown) => (v && typeof v === 'object' ? (v as { code?: unknown }).code : undefined))
              .filter((c): c is string => typeof c === 'string'),
          };
        });
      }
      if (Array.isArray(meta.customFieldDefs)) {
        fieldDefs = meta.customFieldDefs
          .map((d: unknown) => (d && typeof d === 'object' ? d as { id?: unknown; name?: unknown } : {}))
          .filter((d): d is { id?: unknown; name: string } => typeof d.name === 'string');
      }
    }
  }
  const codesFromTemplates = codeTypes.length === 0 && (fieldDefs.length === 0 || unreadable.has('activityCodeTypes'));
  const fieldsFromTemplates = fieldDefs.length === 0 && (codeTypes.length === 0 || unreadable.has('customFieldDefs'));
  if (codesFromTemplates) pushAll(codeTypes, fromTemplates().codeTypes);
  if (fieldsFromTemplates) pushAll(fieldDefs, fromTemplates().fieldNames.map(name => ({ name })));
  return { codeTypes, fieldDefs, fieldsFromTemplates, writtenNames };
}

/** Stap 1 tot en met 4. */
export function classify(index: StepIndex, selection: PlanningSelection = selectPlanning(index)): Classification {
  const n = index.count;
  const { inD, workPlan } = selection;
  const isType = (i: number, t: string) => i >= 0 && index.type(i) === t;
  const dTask = (i: number) => i >= 0 && inD[i] === 1 && index.type(i) === 'IFCTASK';
  const dResource = (i: number) => i >= 0 && inD[i] === 1 && RESOURCE_TYPES.has(index.type(i));
  const dSchedule = (i: number) => i >= 0 && inD[i] === 1 && index.type(i) === 'IFCWORKSCHEDULE';
  const ownerOfKind = (x: number, kind: Exclude<PsetOwnerKind, 'project' | 'schedule'>): boolean => {
    switch (kind) {
      case 'task': return dTask(x);
      case 'resource': return dResource(x);
      case 'calendar': return x >= 0 && inD[x] === 1 && isType(x, 'IFCWORKCALENDAR');
    }
  };
  const structure = structureNames(index, selection.registerPsets);

  // ── Stap 2: R ──
  const inR = new Uint8Array(n);
  const ownedRel = new Int32Array(n).fill(-1);
  const ownedSets: number[] = [];
  const fitsPattern = (i: number): boolean => {
    switch (index.type(i)) {
      case 'IFCRELNESTS': {
        const relating = index.refAt(i, 4);
        return relating >= 0 && inD[relating] === 1 && targetsAt(index, i, 5).every(x => x >= 0 && inD[x] === 1);
      }
      case 'IFCRELASSIGNSTOCONTROL': {
        const control = index.refAt(i, 6);
        const related = targetsAt(index, i, 4);
        if (dSchedule(control)) return related.every(dTask);
        if (control >= 0 && inD[control] === 1 && isType(control, 'IFCWORKCALENDAR')) {
          return related.every(x => dTask(x) || dResource(x));
        }
        return false;
      }
      case 'IFCRELASSIGNSTOPROCESS':
        return dTask(index.refAt(i, 6)) && targetsAt(index, i, 4).every(dResource);
      case 'IFCRELAGGREGATES':
        return workPlan >= 0 && index.refAt(i, 4) === workPlan && targetsAt(index, i, 5).every(dSchedule);
      case 'IFCRELDECLARES':
        return isType(index.refAt(i, 4), 'IFCPROJECT') && targetsAt(index, i, 5)
          .every(x => isType(x, 'IFCPROPERTYSETTEMPLATE') && TEMPLATE_NAMES.has(index.name(x) ?? ''));
      case 'IFCRELDEFINESBYPROPERTIES': {
        const pset = index.refAt(i, 5);
        if (!isType(pset, 'IFCPROPERTYSET')) return false;
        const name = index.name(pset) ?? '';
        const kind = PSET_OWNER_KIND_BY_NAME.get(name);
        if (kind === undefined) return false;
        if (ownedRel[pset] === -1) {
          const isOwner = kind === 'project' || kind === 'schedule'
            ? (x: number) => x === (kind === 'project' ? selection.project : selection.liveSchedules[0]) && selection.registerPsets.get(name) === pset
            : (x: number) => ownerOfKind(x, kind);
          const chosen = ownedRelation(index, pset, r => targetsAt(index, r, 4), isOwner);
          ownedRel[pset] = chosen >= 0 ? chosen : -2;
          if (chosen >= 0) ownedSets.push(pset);
        }
        return ownedRel[pset] === i;
      }
      default:
        return false;
    }
  };
  for (let i = 0; i < n; i++) {
    if (index.isEntity(i) && index.type(i).startsWith('IFCREL') && !inD[i] && fitsPattern(i)) inR[i] = 1;
  }

  // ── Stap 3: Own ──
  const ownProperty = (psetName: string, prop: number, pset: number): boolean =>
    isOwnPsetMember(index, structure, psetName, prop)
    && !(psetName === PSET.CustomFields && shadowedFieldProperty(index, pset, prop, structure.legacyShared) && carriesMoreThanValue(index, prop));
  const ownTemplateProperty = (templateName: string, tmpl: number): boolean => {
    if (index.type(tmpl) !== 'IFCSIMPLEPROPERTYTEMPLATE') return false;
    const name = index.name(tmpl) ?? '';
    return templateName === PSET.CustomFields ? structure.fields.has(name) : structure.codes.has(name);
  };
  const inOwn = new Uint8Array(n);
  const memberFlag = new Uint8Array(n);
  const stack: number[] = [];
  const pinned = new Uint8Array(n);
  const pinnedPsets: number[] = [];
  const pin = (pset: number) => {
    if (pinned[pset]) return;
    for (let k = index.inStart(pset); k < index.inEnd(pset); k++) {
      if (index.inSource(k) === ownedRel[pset]) continue;
      pinned[pset] = 1;
      pinnedPsets.push(pset);
      return;
    }
  };
  for (const pset of selection.registerPsets.values()) {
    stack.push(pset);
    pin(pset);
  }
  for (const pset of ownedSets) pin(pset);
  pinnedPsets.sort((a, b) => a - b);
  for (let i = 0; i < n; i++) if (inD[i] || inR[i]) stack.push(i);
  while (stack.length > 0) {
    const x = stack.pop()!;
    if (x < 0 || inOwn[x]) continue;
    if (!inD[x] && !inR[x] && !WRITER_ENTITY_TYPES.has(index.type(x))) continue;
    inOwn[x] = 1;
    const t = index.type(x);
    const setName = t === 'IFCPROPERTYSET' || t === 'IFCPROPERTYSETTEMPLATE' ? index.name(x) ?? '' : '';
    const memberArg = t === 'IFCPROPERTYSET' && REGISTER_PSET_NAMES.has(setName) ? 4
      : t === 'IFCPROPERTYSETTEMPLATE' && TEMPLATE_NAMES.has(setName) ? 6 : -1;
    for (let k = index.outStart(x); k < index.outEnd(x); k++) {
      const target = index.outTarget(k);
      if (target < 0) continue;
      if (memberArg >= 0 && index.outArg(k) === memberArg) {
        const own = memberArg === 4 ? ownProperty(setName, target, x) : ownTemplateProperty(setName, target);
        if (!own) { memberFlag[target] = 1; continue; }
      }
      stack.push(target);
    }
  }

  // ── Stap 4: Ext ──
  const foreignOrigin: number[] = [];
  const extStarts: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!inD[i] && !inR[i]) continue;
    if (!hasOwnOrigin(index, i)) {
      foreignOrigin.push(i);
      const oh = index.refAt(i, 1);
      if (oh >= 0) extStarts.push(oh);
    }
    // Constante slots met een `#`-token (§4.5): het brontoken blijft staan, dus zijn doel is context.
    // Resources (11 argumenten): Usage 7, BaseCosts 8, BaseQuantity 9. `IfcRelAssignsToProcess`: QuantityInProcess 7.
    // Werkplan en werkschema: Creators 7 (spec v20; de writer schrijft daar `$`, `ifcWriter.ts:208`).
    if (inD[i] && RESOURCE_TYPES.has(index.type(i)) && index.argCount(i) === 11) {
      for (const arg of [7, 8, 9]) pushAll(extStarts, index.refsAt(i, arg));
    } else if (inD[i] && (index.type(i) === 'IFCWORKPLAN' || index.type(i) === 'IFCWORKSCHEDULE')) {
      pushAll(extStarts, index.refsAt(i, 7));
    } else if (inR[i] && index.type(i) === 'IFCRELASSIGNSTOPROCESS') {
      pushAll(extStarts, index.refsAt(i, 7));
    }
  }
  // Het project dat de writer niet samen met de planning schreef (§4.4; fixronde 1 van #867, BLOKKEERT 2). De writer
  // schrijft één owner history en hangt die aan alles wat hij schrijft, ook aan het project en het werkplan. Is het
  // `IfcProject` van de bron niet P, dan schrijft de merge-writer geen eigen project: het project houdt de owner history
  // van de bron, het werkplan krijgt de nieuwe. Een project met een andere owner history dan het D-werkplan is dus context
  // (C), met wat het bereikt (eenheden, context, owner history). Anders werd een oud los project (v2026.7.2) na het eerste
  // opslaan P, en schreef de writer bij het tweede opslaan een eigen project, zonder wat de bron daar had (een extra
  // eenheid, millimeter). Een eigen bestand heeft altijd één owner history voor project en werkplan, dus daar blijft het
  // project P.
  const planOwner = workPlan >= 0 ? index.refAt(workPlan, 1) : -1;
  if (planOwner >= 0) {
    for (let i = 0; i < n; i++) {
      if (index.isEntity(i) && index.type(i) === 'IFCPROJECT' && index.refAt(i, 1) !== planOwner) extStarts.push(i);
    }
  }
  const inExt = new Uint8Array(n);
  const seen = new Uint8Array(n);
  const walk = (start: number) => {
    stack.length = 0;
    stack.push(start);
    while (stack.length > 0) {
      const x = stack.pop()!;
      if (x < 0 || seen[x]) continue;
      seen[x] = 1;
      if (inOwn[x]) inExt[x] = 1;
      if (inD[x] || inR[x] || pinned[x]) continue; // Ext loopt niet door D ∪ R heen: die houden hun #id.
      for (let k = index.outStart(x); k < index.outEnd(x); k++) stack.push(index.outTarget(k));
    }
  };
  for (let i = 0; i < n; i++) if (index.isEntity(i) && !inOwn[i]) walk(i);
  for (const s of extStarts) walk(s);

  // ── Uitkomst ──
  const classes = new Uint8Array(n);
  const counts: Record<ChunkClass, number> = { P: 0, C: 0, A: 0, V: 0 };
  for (let i = 0; i < n; i++) {
    if (!index.isEntity(i)) continue;
    if (inD[i] || inR[i] || pinned[i] || (inOwn[i] && !inExt[i])) classes[i] = P;
    else if (inOwn[i]) classes[i] = C;
  }
  for (let i = 0; i < n; i++) {
    if (!index.isEntity(i) || classes[i]) continue;
    let refersToP = false;
    for (let k = index.outStart(i); k < index.outEnd(i) && !refersToP; k++) {
      const t = index.outTarget(k);
      refersToP = t >= 0 && classes[t] === P;
    }
    classes[i] = refersToP ? A : V;
  }
  for (let i = 0; i < n; i++) {
    const c = CLASS_NAMES[classes[i]];
    if (c) counts[c]++;
  }
  // Een vreemd lid dat via een ander eigen pad toch Own is, telt niet (het is dan P of C).
  const foreignMembers: number[] = [];
  for (let i = 0; i < n; i++) if (memberFlag[i] && !inOwn[i]) foreignMembers.push(i);
  return { selection, classes, inR, inOwn, inExt, counts, foreignMembers, foreignOrigin, pinnedPsets };
}
