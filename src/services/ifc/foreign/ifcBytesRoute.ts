/**
 * De IFC-bytes-route (#804 fase 1a, ontwerp "Gebouwmodel behouden" §4.9): openen van een IFC-bestand met of zonder
 * gebouwmodel, achter de flag `ifcForeignContent`. `formatRegistry` laadt deze module pas met de flag (lui), zodat
 * scanner en indeling zonder flag niet in de hoofdbundel komen en niets veranderen.
 *
 * Stappen:
 *  1. Scanner en indeling op de bytes, in een Worker (`foreignScanRunner.ts`).
 *  2. De lezer krijgt de tekst van de stukken P, C en A, met kop, `DATA;` en staart (§4.9 punt 4). Het model (V) zit er
 *     niet in, op het enige `IfcProject` na: dat leest de lezer altijd als context (§4.2, Gevolgen). De lezer volgt de keuze van `selectPlanning` voor de taken (§4.2 stap 1) en de codering per stuk (§4.9
 *     punt 5). De lezer houdt de modelweigering op die tekst: een modeltype buiten V weigert openen (knownbug 1151).
 *  3. De lezer legt de kaart domein-id → `#id` vast; een controle eist dat taken, resources, kalenders, werkplan en
 *     werkschema precies de keuze van `selectPlanning` zijn.
 *  4. Het `ImportResult` krijgt `ifcSource` (§4.8).
 *
 * Een terugval zonder bron is alleen veilig als de volledige indeling geen vreemd deel vindt. Bij een onzekere
 * indeling weigert openen. IFC2X3 zonder model houdt de expliciete uitzondering uit §4.11, met verliesmelding.
 */
import type { ImportLabels, ImportResult, IfcSourceSettlement, PendingIfcSource } from '@/services/importTypes';
import type { Project } from '@/types/project';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { readIFCWithXerReconstruction, type IfcReadWithXerOptions } from '../ifcReadWithXer';
import { readFileSchemaName, readStepGrammar, type IfcStepReadResult, type ReaderScanFacts, type StepIdsOut } from '../ifcReader';
import type { StepFileGrammar } from '../stepFileGrammar';
import {
  grammarStepTextCoding, likelyStepTextCoding, listsTextReadings, readsLiteralText, stepTextCoding, type StepTextCoding,
} from '../stepTextCoding';
import { ifcObjectSeed } from '../ifcWriter';
import {
  readerBytes, readerOptions, type ForeignScanResult, type ForeignScanOutcome, type OpenedForeignScan, type OpenedForeignScanOutcome,
  type OpenedScanReceipt, type OpenMergeIndex, type ScanIfcForSave,
} from './foreignScan';
import { runForeignScan, type ForeignScanRunOptions } from './foreignScanRunner';
import { elementLinksByTask } from './elementLinks';
import type { IfcSource } from './ifcSource';
import type { StepScanReason } from './stepScanner';
import { unusedKeysFromRead } from './unusedKeys';
import { planningRepairChoices } from './planningRepairChoices';

/** Grootste bron voor de bytes-route: 300 MiB. De meting van fase 0 (vraag 4) liep tot 300 MB zonder harde grens;
 *  daarboven alleen de gewone route als bewezen is dat er geen vreemd deel is. Geen nieuwe grens zonder meting. */
export { IFC_FOREIGN_SCAN_MAX_BYTES as IFC_BYTES_ROUTE_MAX_BYTES } from './foreignScan';
import { IFC_FOREIGN_SCAN_MAX_BYTES as IFC_BYTES_ROUTE_MAX_BYTES } from './foreignScan';

/** De kopnamen waarvoor de bytes-route een vreemd deel bewaart (§4.11). */
const FOREIGN_CONTENT_SCHEMAS: ReadonlySet<string> = new Set(['IFC4', 'IFC4X3', 'IFC4X3_ADD1', 'IFC4X3_ADD2', 'IFC4X3_TC1']);

/** Waarom de bytes-route terugviel op de huidige route. */
type IfcBytesFallback =
  | { kind: 'te-groot'; size: number }
  | { kind: 'scanner'; reason: StepScanReason; message: string }
  | { kind: 'schema'; schemaName: string | undefined }
  | { kind: 'selectie'; field: string }
  | { kind: 'ops-0.1' };

interface IfcBytesRead {
  result: ImportResult;
  openingReceipt?: VerifiedOpenMergeIndex;
  /** Gezet als de bytes-route terugviel; dan heeft `result` geen `ifcSource`. */
  fallback?: IfcBytesFallback;
}

export interface VerifiedOpenMergeIndex extends OpenMergeIndex {
  readonly scan: ForeignScanResult;
  readonly sha256: string;
  readonly schemaName: string;
}

/** Een geweigerde terugval: geen document activeren dat zijn vreemde deel zou kunnen verliezen. */
export class IfcForeignOpenError extends Error {
  readonly code = 'IFC_FOREIGN_OPEN_REFUSED';
  constructor(readonly fallback: IfcBytesFallback) {
    super(`IFC open refused: unsafe ${fallback.kind} fallback`);
    this.name = 'IfcForeignOpenError';
  }
}

/** De Worker-keuze voor tests, en de herstelnaad voor een XER-archiefverwijzing (crashherstel, zoals de huidige route). */
type IfcBytesRouteOptions = ForeignScanRunOptions & Pick<IfcReadWithXerOptions, 'resolveXerArchiveReference' | 'repairPlanning' | 'preserveTaskGlobalIds'> & {
  scanIfcForSave?: ScanIfcForSave;
  /** Proefnaad binnen de bestaande leesopties: alleen lager dan de productiegrens, nooit hoger. */
  maxBytes?: number;
  deferScan?: boolean;
};

/** Open IFC-bytes via de bytes-route (`readIfcBytesDetailed`); de open-routes gebruiken deze vorm. */
export async function readIfcBytes(bytes: Uint8Array, labels: ImportLabels = {}, opts: IfcBytesRouteOptions = {}): Promise<ImportResult> {
  return (await readIfcBytesDetailed(bytes, labels, opts)).result;
}

/** De gewone lezer houdt zijn modelweigering. Alleen een bewezen eigen deel mag daarna zonder bron verder.
 * De gedeelde herkenning van oude eigen koppen draait vóór de indeling (`foreignScan`); deze terugval voegt
 * geen eigen kopherkenning of reparatie toe. */
async function currentRoute(
  bytes: Uint8Array, labels: ImportLabels, opts: IfcBytesRouteOptions, fallback: IfcBytesFallback,
  knownScan?: ForeignScanOutcome, coding?: StepTextCoding, ahead?: TextAhead, projectTimestampFallback?: Pick<Project, 'createdAt' | 'modifiedAt'>,
): Promise<IfcBytesRead> {
  const text = ahead?.text ?? new TextDecoder('utf-8').decode(bytes);
  const textCoding = coding ?? stepTextCoding(text);
  const result = await readIFCWithXerReconstruction(text, labels, {
    ...xerOptions(opts), ...grammarFor(ahead, text), projectTimestampFallback, stepTextCoding: textCoding,
  });
  if (fallback.kind === 'schema' && fallback.schemaName === 'IFC2X3') {
    return { result: { ...result, ifcLegacySchemaLoss: true }, fallback };
  }
  const scan = knownScan ?? await runForeignScan(bytes, { ...opts, literal: readsLiteralText(textCoding) });
  if (!scan.ok || scan.counts.C + scan.counts.A + scan.counts.V > 0) throw new IfcForeignOpenError(fallback);
  return { result, fallback };
}

export interface TextAhead {
  readonly bytes: Uint8Array;
  readonly text: string;
  readonly utf8: boolean;
  readonly grammar: StepFileGrammar;
}

function validUtf8(bytes: Uint8Array, text: string): boolean {
  if (!text.includes('\uFFFD')) return true;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

export function readAhead(bytes: Uint8Array, textFacts = false): TextAhead {
  const text = new TextDecoder('utf-8').decode(bytes);
  let utf8: boolean | undefined;
  return { bytes, text, get utf8() { return utf8 ??= validUtf8(bytes, text); }, grammar: readStepGrammar(text, undefined, true, textFacts) };
}

const aheadTextCoding = (ahead: TextAhead): StepTextCoding =>
  grammarStepTextCoding(ahead.text, ahead.grammar) ?? stepTextCoding(ahead.text);

const usableGrammar = (ahead: TextAhead | undefined, text: string): StepFileGrammar | undefined =>
  ahead && ahead.grammar.source === text ? ahead.grammar : undefined;

const grammarFor = (ahead: TextAhead | undefined, text: string): { stepGrammarForContent?: StepFileGrammar } => {
  const grammar = usableGrammar(ahead, text);
  return grammar ? { stepGrammarForContent: grammar } : {};
};

export interface ReadBeforeScan {
  readonly result: ImportResult;
  readonly planningRepairRecords?: number[];
  readonly stepIds: () => Readonly<Record<string, string>>;
  readonly unusedAssignmentKeysOut: Map<string, string[]>;
  readonly facts: () => ReaderScanFacts;
}

export async function readBeforeScan(
  ahead: TextAhead, labels: ImportLabels, opts: IfcBytesRouteOptions, textCoding = stepTextCoding(ahead.text),
  projectTimestampFallback?: Pick<Project, 'createdAt' | 'modifiedAt'>,
): Promise<ReadBeforeScan | undefined> {
  const grammar = ahead.grammar;
  if (listsTextReadings(textCoding) || grammar.state !== 'valid' || !grammar.holdsInstances) return undefined;
  const schemaName = readFileSchemaName(ahead.text);
  if (schemaName === undefined || !FOREIGN_CONTENT_SCHEMAS.has(schemaName)) return undefined;
  const stepIdsOut: StepIdsOut = {};
  const unusedAssignmentKeysOut = new Map<string, string[]>();
  const scanFactsOut: { value?: () => ReaderScanFacts } = {};
  try {
    const { ifcPlanningRepairRecords: planningRepairRecords, ...result } = await readIFCWithXerReconstruction(ahead.text, labels, {
      ...xerOptions(opts), projectTimestampFallback, stepIdsOut, unusedAssignmentKeysOut, stepGrammarForContent: grammar, scanFactsOut, stepTextCoding: textCoding,
      planningRepairRecords: true, ...planningRepairChoices(() => ahead.bytes),
    });
    const derive = scanFactsOut.value;
    if (!derive) return undefined;
    let facts: ReaderScanFacts | undefined;
    return {
      result, ...(planningRepairRecords ? { planningRepairRecords } : {}),
      stepIds: () => stepIdsOf(stepIdsOut), unusedAssignmentKeysOut, facts: () => (facts ??= derive()),
    };
  } catch {
    return undefined;
  }
}

const stepIdsOf = (out: StepIdsOut): Readonly<Record<string, string>> => out.read?.() ?? {};

const stepNumber = (id: string) => (/^(?:0|[1-9]\d*)$/.test(id) ? Number(id) : NaN);

function chunkStepIds(scan: ForeignScanResult, chunks: ArrayLike<number>): Set<number> {
  const ids = new Set<number>();
  for (let i = 0; i < chunks.length; i++) ids.add(scan.chunkIds[chunks[i]]);
  return ids;
}

function sameIds(read: ReadonlySet<string>, scanned: ReadonlySet<number>): boolean {
  if (read.size !== scanned.size) return false;
  for (const id of read) if (!scanned.has(stepNumber(id))) return false;
  return true;
}

export function readFitsScan(early: ReadBeforeScan, scan: ForeignScanResult): boolean {
  return scan.counts.V === 0 && factsFitScan(early, scan);
}

function sameProject(scan: ForeignScanResult, read: string | undefined): boolean {
  const project = scan.selection.project;
  if (project < 0 || read === undefined) return project < 0 && read === undefined;
  return /^\d+$/.test(read) && Number(read) === scan.chunkIds[project];
}

function factsFitScan(early: ReadBeforeScan, scan: ForeignScanResult): boolean {
  const facts = early.facts();
  return sameProject(scan, facts.projectStepId) && sameIds(facts.planningTaskStepIds, chunkStepIds(scan, scan.selection.tasks));
}

/** Alleen de herstelnaad gaat naar de lezer; de Worker-keuze niet. */
function xerOptions(opts: IfcBytesRouteOptions): IfcReadWithXerOptions {
  if (opts.preserveTaskGlobalIds || opts.repairPlanning === false) {
    return { resolveXerArchiveReference: opts.resolveXerArchiveReference, preserveTaskGlobalIds: opts.preserveTaskGlobalIds,
      repairPlanning: opts.repairPlanning };
  }
  return opts.resolveXerArchiveReference ? { resolveXerArchiveReference: opts.resolveXerArchiveReference } : {};
}

export const SCAN_WORKER_START_WAIT_MS = 100;

async function untilWorkerRuns(running: Promise<void>, scanning: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<void>(resolve => { timer = setTimeout(resolve, SCAN_WORKER_START_WAIT_MS); });
  await Promise.race([running, scanning.then(() => {}, () => {}), waited]);
  clearTimeout(timer);
}

export async function readIfcBytesDetailed(
  bytes: Uint8Array,
  labels: ImportLabels = {},
  opts: IfcBytesRouteOptions = {},
): Promise<IfcBytesRead> {
  if (bytes.length > Math.min(opts.maxBytes ?? IFC_BYTES_ROUTE_MAX_BYTES, IFC_BYTES_ROUTE_MAX_BYTES)) return currentRoute(bytes, labels, opts, { kind: 'te-groot', size: bytes.length });
  const likely = likelyStepTextCoding(bytes);
  const withComparisonIndex = typeof __OPS_IFC_MERGE_COMPARISON__ !== 'undefined' && __OPS_IFC_MERGE_COMPARISON__
    && opts.withMergeIndex;
  const scanForSave = withComparisonIndex ? undefined : opts.scanIfcForSave;
  let workerRuns: () => void = () => {};
  const running = new Promise<void>(resolve => { workerRuns = resolve; });
  let receipt: OpenedScanReceipt | undefined;
  const started = new Map<boolean, Promise<OpenedForeignScanOutcome>>();
  const scanOnce = (literal: boolean): Promise<OpenedForeignScanOutcome> => {
    const onStarted = () => { workerRuns(); opts.onStarted?.(); };
    if (literal) return runForeignScan(bytes, { ...opts, literal, onStarted });
    if (!scanForSave) return runForeignScan(bytes, { ...opts, onStarted });
    workerRuns();
    return scanForSave(bytes).then(found => {
      receipt = found;
      return found?.outcome ?? runForeignScan(bytes, opts);
    });
  };
  const scanning = (literal: boolean) => {
    let scan = started.get(literal);
    if (!scan) started.set(literal, scan = scanOnce(literal));
    return scan;
  };
  const release = () => receipt?.release();
  const likelyLiteral = readsLiteralText(likely);
  if (!opts.deferScan || likelyLiteral) await untilWorkerRuns(running, scanning(likelyLiteral));
  const ahead = readAhead(bytes, likely !== 'standaard');
  let textCoding = aheadTextCoding(ahead);
  const literal = readsLiteralText(textCoding);
  const generatedAt = new Date().toISOString();
  const projectTimestampFallback = { createdAt: generatedAt, modifiedAt: generatedAt };
  let early = await readBeforeScan(ahead, labels, opts, textCoding, projectTimestampFallback);
  if (opts.deferScan && early && !literal) {
    const deferred = early;
    const reread = (scan: OpenedForeignScan) => readScannedIfc(bytes, scan, labels, opts, textCoding, ahead, undefined, () => receipt?.sha256,
      projectTimestampFallback);
    const pendingIfcSource = pendingSource(bytes, () => settleAfterOpen(bytes, ahead, deferred, scanning(false), reread).then(settlement => {
      if (settlement.kind !== 'ready' || !settlement.source?.foreign) release();
      return settlement;
    }), release);
    return { result: { ...early.result, pendingIfcSource } };
  }
  let retained = false;
  try {
    let scan = await scanning(literal);
    if (literal && scan.ok && foreignCount(scan) > 0) {
      textCoding = 'gemengd';
      early = undefined;
      scan = await scanning(false);
    }
    if (literal && scan.ok && scan.standardBoundariesDiffer) return await currentRoute(bytes, labels, opts, { kind: 'ops-0.1' }, scan, textCoding, ahead, projectTimestampFallback);
    const read = await readScannedIfc(bytes, scan, labels, opts, textCoding, ahead, early, () => receipt?.sha256, projectTimestampFallback);
    retained = read.result.ifcSource?.foreign === true;
    return read;
  } finally {
    if (!retained) release();
  }
}

async function readScannedIfc(
  bytes: Uint8Array, scan: OpenedForeignScanOutcome, labels: ImportLabels, opts: IfcBytesRouteOptions, textCoding: StepTextCoding,
  ahead: TextAhead, early: ReadBeforeScan | undefined, scannedSha256: () => string | undefined,
  projectTimestampFallback?: Pick<Project, 'createdAt' | 'modifiedAt'>,
): Promise<IfcBytesRead> {
  if (!scan.ok) return currentRoute(bytes, labels, opts, { kind: 'scanner', reason: scan.reason, message: scan.message }, scan, textCoding, ahead, projectTimestampFallback);

  const readerText = scan.counts.V === 0 ? ahead.text : new TextDecoder('utf-8').decode(readerBytes(bytes, scan));
  const reused = usableGrammar(ahead, readerText);
  if (!reused) ahead.grammar.releaseInstances();
  const grammar = reused ?? readStepGrammar(readerText);
  const singleValidStep = ahead.utf8 && reused !== undefined && grammar.state === 'valid' && grammar.dataSections === 1;
  const schemaName = readFileSchemaName(readerText);
  if (schemaName === undefined || !FOREIGN_CONTENT_SCHEMAS.has(schemaName)) {
    if (!reused) grammar.releaseInstances();
    return currentRoute(bytes, labels, opts, { kind: 'schema', schemaName }, scan, textCoding, ahead, projectTimestampFallback);
  }

  const foreignObjectCount = foreignCount(scan);
  const fits = early !== undefined && readFitsScan(early, scan);
  const stepIdsOut: StepIdsOut = {};
  const unusedAssignmentKeysOut = foreignObjectCount === 0 ? undefined : fits ? early.unusedAssignmentKeysOut : new Map<string, string[]>();
  // Knownbug 1151: de modelweigering draait ook hier, op de tekst van de lezer (zonder V). Ziet de grammatica daar een
  // modeltype dat de scanner niet als V telde (bijv. een wand na `*⏎/`, voor de scanner commentaar), dan weigert
  // openen zoals zonder flag. Anders zou opslaan in een later fase dat stuk herschrijven en de wand wissen.
  const { ifcPlanningRepairRecords: planningRepairRecords, ...result }: IfcStepReadResult = fits
    ? { ...early.result, ifcPlanningRepairRecords: early.planningRepairRecords }
    : await readIFCWithXerReconstruction(readerText, labels, {
      ...xerOptions(opts), ...readerOptions(scan), projectTimestampFallback, stepIdsOut, unusedAssignmentKeysOut, stepGrammarForContent: grammar, stepTextCoding: textCoding,
      planningRepairRecords: foreignObjectCount > 0, ...planningRepairChoices(() => bytes),
    });
  const stepIds = fits ? early.stepIds() : stepIdsOf(stepIdsOut);
  const mismatch = selectionMismatch(scan, stepIds, result.project.id);
  if (mismatch) return currentRoute(bytes, labels, opts, { kind: 'selectie', field: mismatch }, scan, textCoding, undefined, projectTimestampFallback);

  const ifcSource = sourceFromScan({
    bytes, sha256: scannedSha256() ?? await precomputeSha256(bytes), schemaName, scan, stepIds, unusedAssignmentKeysOut, singleValidStep,
    planningRepairRecords,
  });
  if (typeof __OPS_IFC_MERGE_COMPARISON__ !== 'undefined' && __OPS_IFC_MERGE_COMPARISON__ && scan.mergeIndex) {
    const { mergeIndex, sourceSlots: _slots, foreignReferences: _refs, stepElementLinks: _links, ...readerScan } = scan;
    return {
      result: { ...result, ifcSource },
      openingReceipt: { ...mergeIndex, scan: readerScan, sha256: ifcSource.sha256, schemaName },
    };
  }
  return { result: { ...result, ifcSource } };
}

const foreignCount = (scan: ForeignScanResult) => scan.counts.C + scan.counts.A + scan.counts.V;

type PendingSettle =
  | { readonly start: () => Promise<IfcSourceSettlement>; readonly stop: () => void }
  | { readonly settling: Promise<IfcSourceSettlement>; readonly stop: () => void };

const releasedSettlement = (): Promise<IfcSourceSettlement> =>
  Promise.resolve({ kind: 'refused', error: new Error('De wachtende IFC-bron is al vrijgegeven') });

function pendingSource(
  bytes: Uint8Array, settleOnce: () => Promise<IfcSourceSettlement>, release: () => void,
): PendingIfcSource {
  let pending: PendingSettle | null = { start: settleOnce, stop: release };
  return {
    bytes,
    settle: () => {
      if (!pending) return releasedSettlement();
      if ('start' in pending) pending = { settling: pending.start(), stop: pending.stop };
      return pending.settling;
    },
    release: () => {
      pending?.stop();
      pending = null;
    },
  };
}

async function settleAfterOpen(
  bytes: Uint8Array, ahead: TextAhead, early: ReadBeforeScan, scanning: Promise<OpenedForeignScanOutcome>,
  reread: (scan: OpenedForeignScan) => Promise<IfcBytesRead>,
): Promise<IfcSourceSettlement> {
  const refused = (fallback: IfcBytesFallback): IfcSourceSettlement => ({ kind: 'refused', error: new IfcForeignOpenError(fallback) });
  const withoutSource = (scan: ForeignScanResult, fallback: IfcBytesFallback): IfcSourceSettlement =>
    foreignCount(scan) === 0 ? { kind: 'ready', source: null } : refused(fallback);
  try {
    const scan = await scanning;
    if (!scan.ok) return refused({ kind: 'scanner', reason: scan.reason, message: scan.message });
    if (scan.readerTypeHidden) {
      return { kind: 'reread', result: (await reread(scan)).result, error: new IfcForeignOpenError({ kind: 'selectie', field: 'lezing' }) };
    }
    if (!factsFitScan(early, scan)) return withoutSource(scan, { kind: 'selectie', field: 'lezing' });
    const stepIds = early.stepIds();
    const mismatch = selectionMismatch(scan, stepIds, early.result.project.id);
    if (mismatch) return withoutSource(scan, { kind: 'selectie', field: mismatch });
    const grammar = ahead.grammar;
    const source = sourceFromScan({
      bytes, sha256: await precomputeSha256(bytes), schemaName: readFileSchemaName(ahead.text)!, scan,
      stepIds,
      unusedAssignmentKeysOut: foreignCount(scan) === 0 ? undefined : early.unusedAssignmentKeysOut,
      singleValidStep: scan.counts.V === 0 && ahead.utf8 && grammar.state === 'valid' && grammar.dataSections === 1,
      planningRepairRecords: early.planningRepairRecords,
    });
    return { kind: 'ready', source };
  } catch (error) {
    return { kind: 'refused', error };
  }
}

function sourceFromScan(read: {
  bytes: Uint8Array; sha256: string; schemaName: string; scan: OpenedForeignScan; stepIds: Readonly<Record<string, string>>;
  unusedAssignmentKeysOut: Map<string, string[]> | undefined; singleValidStep: boolean; planningRepairRecords: number[] | undefined;
}): IfcSource {
  const { scan } = read;
  const stepIds: Record<string, number> = {};
  for (const key in read.stepIds) stepIds[key] = Number(read.stepIds[key]);
  const unusedKeys = read.unusedAssignmentKeysOut && unusedKeysFromRead(read.unusedAssignmentKeysOut);
  const foreignObjectCount = foreignCount(scan);
  return {
    bytes: read.bytes,
    sha256: read.sha256,
    schemaName: read.schemaName,
    chunkStarts: scan.chunkStarts,
    chunkIds: scan.chunkIds,
    classes: scan.classes,
    stepIds,
    ...(foreignObjectCount > 0 && read.planningRepairRecords ? { planningRepairRecords: read.planningRepairRecords } : {}),
    foreignMembers: Array.from(scan.foreignMembers),
    elementLinks: elementLinksByTask(scan.stepElementLinks, stepIds),
    ...(unusedKeys ? { unusedKeys } : {}),
    ...(scan.sourceSlots ? { sourceSlots: scan.sourceSlots } : {}),
    ...(foreignObjectCount > 0 && scan.foreignReferences && scan.foreignReferences.stepIds.length > 0 ? { foreignReferences: scan.foreignReferences } : {}),
    foreign: foreignObjectCount > 0,
    foreignObjectCount,
    buildingModel: scan.buildingModel,
    lineEnding: scan.lineEnding,
    ...(read.singleValidStep ? { singleValidStep: true as const } : {}),
  };
}

/**
 * Kiest de lezer dezelfde objecten als `selectPlanning`? Taken, resources, kalenders, werkplan en werkschema moeten gelijk
 * zijn; de relaties die de lezer las, moeten in de keuze staan (de lezer laat een ongeldige relatie weg, zoals nu).
 * Geeft het eerste veld dat verschilt, of `undefined`.
 */
function selectionMismatch(scan: ForeignScanResult, stepIds: Readonly<Record<string, string>>, projectId: string): string | undefined {
  const tasks = new Set<string>(), resources = new Set<string>(), calendars = new Set<string>(), sequenceIds = new Set<string>();
  for (const key in stepIds) {
    const ids = key.startsWith('task:') ? tasks : key.startsWith('res:') ? resources : key.startsWith('cal:') ? calendars
      : key.startsWith('seq:') ? sequenceIds : undefined;
    ids?.add(stepIds[key]);
  }
  const sel = scan.selection;
  if (!sameIds(tasks, chunkStepIds(scan, sel.tasks))) return 'taken';
  if (!sameIds(resources, chunkStepIds(scan, sel.resources))) return 'resources';
  if (!sameIds(calendars, chunkStepIds(scan, sel.calendars))) return 'kalenders';
  const sequences = chunkStepIds(scan, sel.sequences);
  for (const id of sequenceIds) if (!sequences.has(stepNumber(id))) return 'relaties';
  if (!sameProject(scan, stepIds[ifcObjectSeed('proj', projectId)])) return 'project';
  const one = (chunk: number) => (chunk >= 0 ? String(scan.chunkIds[chunk]) : undefined);
  if (stepIds[ifcObjectSeed('wp', projectId)] !== one(sel.workPlan)) return 'werkplan';
  if (stepIds[ifcObjectSeed('ws', projectId)] !== one(sel.liveSchedule)) return 'werkschema';
  return undefined;
}
