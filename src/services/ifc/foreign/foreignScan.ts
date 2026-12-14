/**
 * Scanner en indeling in één stap, met een uitkomst die een Worker kan overdragen (#804 fase 1a, ontwerp §4.8 en §4.13).
 *
 * `scanStep` en `classify` geven een `StepIndex` met private velden; die kan niet over de grens van een Worker. Deze
 * module zet wat de bytes-route nodig heeft om in typed arrays: stukgrenzen, `#id`, klasse en codering per stuk, en de
 * keuze van `selectPlanning` als stukindexen. Puur: geen store, DOM, bestandstoegang of Tauri. De Worker
 * (`foreignScan.worker.ts`) en de synchrone terugval (`foreignScanRunner.ts`) roepen dezelfde functie aan.
 */
import { COMPLEX_TYPE, StepIndex, StepScanError, stepIndexDataForComparison, type StepIndexData, type StepScanReason } from './stepScanner';
import { IFC_BUILDING_MODEL_TYPES } from '../ifcBuildingModelTypes';
import { WRITER_ENTITY_TYPES } from '../ifcWriter';
import { scanForeignStep } from './oldOwnHeader';
import { classify, REGISTER_PSET_NAMES, type Classification } from './classify';
import { scanElementLinks, type StepElementLink } from './elementLinks';
import { scanSourceSlots, type SourceSlots } from './sourceSlots';
import type { ForeignReferences } from './changeList';
import { foreignReferences } from './foreignReferences';
import { standardStepBytesMapped } from '../stepTextCoding';

export { IFC_FOREIGN_SCAN_MAX_BYTES } from './stepScanner';

/** De keuze van de lezer (§4.2 stap 1) als stukindexen in bronvolgorde. */
interface ForeignScanSelection {
  /** Het eerste `IfcWorkPlan`, of -1. */
  readonly workPlan: number;
  /** Het eerste werkschema dat geen baseline is (het schema dat de lezer kiest), of -1. */
  readonly liveSchedule: number;
  readonly tasks: Int32Array;
  readonly resources: Int32Array;
  readonly calendars: Int32Array;
  readonly sequences: Int32Array;
}

export interface ForeignScanResult {
  readonly ok: true;
  /** Eerste byte van elk stuk, met de lengte van de bron als laatste waarde (`count + 1` waarden). */
  readonly chunkStarts: Uint32Array;
  /** `#id` per stuk; -1 voor kop, `DATA;` en staart. */
  readonly chunkIds: Int32Array;
  /** Klasse per stuk: 0 = geen entiteit, 1 = P, 2 = C, 3 = A, 4 = V. */
  readonly classes: Uint8Array;
  /** Het stuk van het `IfcProject` als dat V is en er precies één is (een model zonder planning, of een eigen bestand
   *  van vóór `87ebd4d46`), anders -1. De lezer leest het als context (§4.2, Gevolgen): naam, omschrijving en GlobalId. */
  readonly projectContext: number;
  /** Het eerste `IfcProject` is er en is niet P: het project van een model, of een eigen project dat de merge-writer niet
   *  zelf schreef (§4.4). Alleen dan leest de lezer naam, omschrijving, auteur en bedrijf uit `OPS_ProjectSettings`
   *  (`projectDataInSettings`, fixronde 1 van #867, BLOKKEERT 1). */
  readonly projectNotP: boolean;
  /** V-stukken die de lezer toch krijgt (§4.6 b, §4.9 punt 4): de pset uit het register onder een gemengde
   *  `IfcRelDefinesByProperties` (een D-object en een vreemd object), met haar properties en hun enumeraties. Zonder dit
   *  las de lezer `HoursPerDay = 8` niet uit een `OPS_Calendar` die een kalender met een wand deelt. */
  readonly mixedPsetChunks: Int32Array;
  readonly readerTypeHidden: boolean;
  readonly selection: ForeignScanSelection;
  /** Aantal entiteiten per klasse. */
  readonly counts: { readonly P: number; readonly C: number; readonly A: number; readonly V: number };
  /** Properties in een eigen pset die de lezer niet leest (stukindexen). */
  readonly foreignMembers: Int32Array;
  readonly lineEnding: '\r\n' | '\n';
  /** Heeft de bron een gebouwmodel (`hasBuildingModelEntity`)? */
  readonly buildingModel: boolean;
}

export interface OpenedForeignScan extends ForeignScanResult {
  readonly houseStyleChunks?: readonly number[];
  readonly stepElementLinks: readonly StepElementLink[];
  readonly sourceSlots?: SourceSlots;
  readonly foreignReferences?: ForeignReferences;
  readonly mergeIndex?: OpenMergeIndex;
  readonly standardBoundariesDiffer?: true;
}

export interface OpenMergeIndex {
  readonly data: StepIndexData;
  readonly classification: Classification;
}

export interface OpenedScanReceipt {
  readonly outcome: OpenedForeignScanOutcome;
  readonly sha256: string;
  readonly release: () => void;
}

export type ScanIfcForSave = (bytes: Uint8Array) => Promise<OpenedScanReceipt | undefined>;

/** De scanner weigerde de invoer (ongeschikte of onvolledige STEP); de bytes-route valt dan terug (afwijking 7). */
interface ForeignScanRefusal {
  readonly ok: false;
  readonly reason: StepScanReason;
  readonly message: string;
}

export type ForeignScanOutcome = ForeignScanResult | ForeignScanRefusal;
export type OpenedForeignScanOutcome = OpenedForeignScan | ForeignScanRefusal;

function indexOrRefusal(bytes: Uint8Array): StepIndex | ForeignScanRefusal {
  try {
    return scanForeignStep(bytes);
  } catch (err) {
    if (err instanceof StepScanError) return { ok: false, reason: err.reason, message: err.message };
    throw err;
  }
}

function houseStyleChunks(index: StepIndex, cls: Classification): number[] {
  const chunks = new Set<number>();
  const follow = (from: number, slot: number, type: string) => {
    const ref = from < 0 ? -1 : index.refAt(from, slot);
    if (ref < 0 || index.type(ref) !== type) return -1;
    if (cls.classes[ref] === 4) chunks.add(ref);
    return ref;
  };
  for (const object of [cls.selection.project, cls.selection.workPlan]) {
    const history = follow(object, 1, 'IFCOWNERHISTORY');
    const party = follow(history, 0, 'IFCPERSONANDORGANIZATION');
    const org = follow(party, 1, 'IFCORGANIZATION');
    if (org < 0) continue;
    for (const address of index.refsAt(org, 4)) {
      if (address < 0 || cls.classes[address] !== 4) continue;
      const type = index.type(address);
      if (type === 'IFCPOSTALADDRESS' || type === 'IFCTELECOMADDRESS') chunks.add(address);
    }
  }
  return [...chunks];
}

export function scanForeignToOpen(bytes: Uint8Array, withMergeIndex?: boolean,
  retainIndex?: (index: StepIndex, classification: Classification) => void): OpenedForeignScanOutcome {
  const index = indexOrRefusal(bytes);
  if (!(index instanceof StepIndex)) return index;
  const cls = classify(index);
  const scan = foreignScanFrom(index, cls, bytes);
  const foreign = scan.counts.C + scan.counts.A + scan.counts.V > 0;
  const opened = {
    ...scan, stepElementLinks: scanElementLinks(index),
    ...(scan.counts.V ? { houseStyleChunks: houseStyleChunks(index, cls) } : {}),
    ...(foreign ? { sourceSlots: scanSourceSlots(index, cls.foreignOrigin) } : {}),
    ...(foreign ? { foreignReferences: foreignReferences(index, cls.classes, bytes, cls.selection.inD) } : {}),
  };
  if (foreign) retainIndex?.(index, cls);
  if (typeof __OPS_IFC_MERGE_COMPARISON__ !== 'undefined' && __OPS_IFC_MERGE_COMPARISON__ && foreign && withMergeIndex) {
    return { ...opened, mergeIndex: { data: stepIndexDataForComparison(index), classification: cls } };
  }
  return opened;
}

export function scanForeignToOpenLiterally(bytes: Uint8Array): OpenedForeignScanOutcome {
  const standard = standardStepBytesMapped(bytes);
  const scan = scanForeignToOpen(standard.bytes);
  if (!scan.ok) return scan;
  return { ...scan, chunkStarts: standard.rawOffsets(scan.chunkStarts), ...(standard.sameBoundaries ? {} : { standardBoundariesDiffer: true as const }) };
}

/** Scan en deel in. Een weigering van de scanner is een uitkomst, geen fout; elke andere fout gooit. */
export function scanForeign(bytes: Uint8Array): ForeignScanOutcome {
  const index = indexOrRefusal(bytes);
  return index instanceof StepIndex ? foreignScanFrom(index, classify(index), bytes) : index;
}

/** De overdraagbare uitkomst uit een index en een indeling die er al zijn (ook voor `mergeWriter.ts`, fase 1b). */
export function foreignScanFrom(index: StepIndex, cls: Classification, bytes: Uint8Array): ForeignScanResult {
  const n = index.count;
  const chunkStarts = new Uint32Array(n + 1);
  const chunkIds = new Int32Array(n);
  let projects = 0;
  let project = -1;
  let firstProject = -1;
  for (let i = 0; i < n; i++) {
    chunkStarts[i] = index.start(i);
    const id = index.id(i);
    chunkIds[i] = id === '' ? -1 : Number(id);
    if (index.isEntity(i) && index.type(i) === 'IFCPROJECT') {
      projects++;
      project = i;
      if (firstProject < 0) firstProject = i;
    }
  }
  // §4.2, Gevolgen: de lezer leest het enige `IfcProject` altijd als context, ook als het V is. Alleen dat stuk, niet zijn
  // eenheden of context: de lezer volgt van het project geen verwijzing.
  const projectContext = projects === 1 && cls.classes[project] === 4 ? project : -1;
  const mixedPsetChunks = mixedPsetChunksOf(index, cls);
  const alsoRead = new Set(mixedPsetChunks);
  let readerTypeHidden = false;
  for (let i = 0; i < n && !readerTypeHidden; i++) {
    if (cls.classes[i] !== 4 || i === projectContext || alsoRead.has(i) || !index.isEntity(i)) continue;
    const type = index.type(i);
    readerTypeHidden = type === COMPLEX_TYPE || WRITER_ENTITY_TYPES.has(type);
  }
  // Elk byte valt in precies één stuk (§4.1; de poort eist dat), dus het laatste stuk eindigt op de lengte van de bron.
  chunkStarts[n] = bytes.length;
  const sel = cls.selection;
  return {
    ok: true,
    chunkStarts,
    chunkIds,
    classes: cls.classes,
    projectContext,
    projectNotP: firstProject >= 0 && cls.classes[firstProject] !== 1,
    mixedPsetChunks,
    readerTypeHidden,
    selection: {
      workPlan: sel.workPlan,
      liveSchedule: sel.liveSchedules.length > 0 ? sel.liveSchedules[0] : -1,
      tasks: Int32Array.from(sel.tasks),
      resources: Int32Array.from(sel.resources),
      calendars: Int32Array.from(sel.calendars),
      sequences: Int32Array.from(sel.sequences),
    },
    counts: { ...cls.counts },
    foreignMembers: Int32Array.from(cls.foreignMembers),
    lineEnding: index.lineEnding,
    buildingModel: hasBuildingModelEntity(index),
  };
}

/**
 * Heeft de bron een gebouwmodel (#804, review van #1002 ronde 2 en 3)? Een entiteit met een modeltype: dezelfde lijst als
 * de modelweigering bij openen en de doelscan (`IFC_BUILDING_MODEL_TYPES`), uit de index die deze scan al heeft, dus bij
 * openen en bij de controle van de uitvoer. Vreemde inhoud zonder modeltype (alleen een eigenschappenset van een ander
 * programma) is geen gebouwmodel. Van een complexe instantie kent de index alleen `(COMPLEX)` en niet haar deeltypen; die
 * telt daarom altijd als gebouwmodel, zonder de tekst te lezen (de veilige kant: het document blijft na een kopie
 * gewijzigd, de exportzin staat erbij). Een complexe instantie zonder modeltype krijgt dus ook de zin (knownbug 1845).
 */
function hasBuildingModelEntity(index: StepIndex): boolean {
  for (let i = 0; i < index.count; i++) {
    if (!index.isEntity(i)) continue;
    const type = index.type(i);
    if (type === COMPLEX_TYPE || IFC_BUILDING_MODEL_TYPES.has(type)) return true;
  }
  return false;
}

/** §4.6 b: de V-stukken van een pset uit het register onder een gemengde `IfcRelDefinesByProperties` (A, met een D-object
 *  onder related). Alleen de pset, haar properties en hun `IfcPropertyEnumeration`; geen owner history (die zou de keuze
 *  "eerste owner history" van de lezer veranderen) en geen eenheden. Oplopend in bronvolgorde. */
function mixedPsetChunksOf(index: StepIndex, cls: Classification): Int32Array {
  const { classes } = cls;
  const inD = cls.selection.inD;
  const out = new Set<number>();
  const take = (i: number) => { if (i >= 0 && classes[i] === 4) out.add(i); };
  for (let r = 0; r < index.count; r++) {
    if (classes[r] !== 3 || index.type(r) !== 'IFCRELDEFINESBYPROPERTIES') continue;
    const pset = index.refAt(r, 5);
    if (pset < 0 || classes[pset] !== 4 || index.type(pset) !== 'IFCPROPERTYSET') continue;
    if (!REGISTER_PSET_NAMES.has(index.name(pset) ?? '')) continue;
    if (!index.refsAt(r, 4).some(x => x >= 0 && inD[x] === 1)) continue;
    take(pset);
    for (const prop of index.refsAt(pset, 4)) {
      if (prop < 0) continue;
      take(prop);
      if (index.type(prop) === 'IFCPROPERTYENUMERATEDVALUE') {
        const enumeration = index.refAt(prop, 3);
        if (enumeration >= 0 && index.type(enumeration) === 'IFCPROPERTYENUMERATION') take(enumeration);
      }
    }
  }
  return Int32Array.from([...out].sort((a, b) => a - b));
}

/** De bytes van de stukken die de lezer krijgt: kop, `DATA;`, staart (klasse 0), P, C en A, het `IfcProject` als
 *  context als dat V is (§4.2, Gevolgen; `projectContext`) en de V-stukken van een gemengde pset (`mixedPsetChunks`). Zonder V is dat de bron zelf (geen kopie). Stukgrenzen vallen
 *  op ASCII-bytes, dus het knippen breekt nooit een UTF-8-teken. */
export function readerBytes(bytes: Uint8Array, scan: ForeignScanResult, houseStyleChunks?: readonly number[]): Uint8Array {
  const { classes, chunkStarts, projectContext } = scan;
  if (scan.counts.V === 0) return bytes;
  const alsoRead = new Set(scan.mixedPsetChunks);
  if (houseStyleChunks) for (const chunk of houseStyleChunks) alsoRead.add(chunk);
  const skip = (i: number) => classes[i] === 4 && i !== projectContext && !alsoRead.has(i);
  let size = 0;
  for (let i = 0; i < classes.length; i++) if (!skip(i)) size += chunkStarts[i + 1] - chunkStarts[i];
  const out = new Uint8Array(size);
  let at = 0;
  for (let i = 0; i < classes.length; i++) {
    if (skip(i)) continue;
    out.set(bytes.subarray(chunkStarts[i], chunkStarts[i + 1]), at);
    at += chunkStarts[i + 1] - chunkStarts[i];
  }
  return out;
}

export function readerOptions(scan: ForeignScanResult): {
  planningTaskStepIds: Set<string>; projectDataInSettings: boolean;
} {
  const idOf = (chunk: number) => String(scan.chunkIds[chunk]);
  return {
    planningTaskStepIds: new Set(Array.from(scan.selection.tasks, idOf)),
    projectDataInSettings: scan.projectNotP,
  };
}

/** De buffers die de Worker overdraagt in plaats van kopieert. */
export function foreignScanTransferables(outcome: ForeignScanOutcome): ArrayBuffer[] {
  if (!outcome.ok) return [];
  const s = outcome.selection;
  const r = 'foreignReferences' in outcome ? (outcome as OpenedForeignScan).foreignReferences : undefined;
  const arrays = [
    outcome.chunkStarts, outcome.chunkIds, outcome.classes, outcome.foreignMembers, outcome.mixedPsetChunks,
    s.tasks, s.resources, s.calendars, s.sequences,
    ...(r ? [r.stepIds, r.groupStart, r.groupSize, r.targetStart, r.targets] : []),
  ];
  if (typeof __OPS_IFC_MERGE_COMPARISON__ !== 'undefined' && __OPS_IFC_MERGE_COMPARISON__) {
    const index = (outcome as OpenedForeignScan).mergeIndex;
    if (index) arrays.push(
      ...Object.values(index.data).filter((value): value is Uint8Array | Int32Array => value instanceof Uint8Array || value instanceof Int32Array),
      index.classification.inR, index.classification.inOwn, index.classification.inExt, index.classification.selection.inD,
    );
  }
  const buffers = new Set<ArrayBuffer>();
  for (const a of arrays) if (a.buffer instanceof ArrayBuffer) buffers.add(a.buffer);
  return [...buffers];
}
