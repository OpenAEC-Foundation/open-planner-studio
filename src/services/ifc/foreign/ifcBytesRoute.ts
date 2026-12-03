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
import { knowSha256, precomputeSha256 } from '@/services/xerSourceArchive';
import { readIFCWithXerReconstruction, type IfcReadWithXerOptions } from '../ifcReadWithXer';
import { readFileSchemaName, readStepGrammar, type ReaderScanFacts, type StepIdsOut } from '../ifcReader';
import type { StepFileGrammar } from '../stepFileGrammar';
import { ifcObjectSeed } from '../ifcWriter';
import { readerBytes, readerOptions, type ForeignScanResult, type ForeignScanOutcome, type OpenedForeignScan, type OpenedForeignScanOutcome } from './foreignScan';
import { runForeignScan, type ForeignScanRunOptions } from './foreignScanRunner';
import { elementLinksByTask } from './elementLinks';
import type { IfcSource } from './ifcSource';
import { STEP_AMBIGUOUS_TEXT_BOUNDARIES, type StepScanReason } from './stepScanner';
import { unusedKeysFromRead } from './unusedKeys';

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
  | { kind: 'selectie'; field: string };

interface IfcBytesRead {
  result: ImportResult;
  /** Gezet als de bytes-route terugviel; dan heeft `result` geen `ifcSource`. */
  fallback?: IfcBytesFallback;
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
type IfcBytesRouteOptions = ForeignScanRunOptions & Pick<IfcReadWithXerOptions, 'resolveXerArchiveReference'> & {
  /** Proefnaad binnen de bestaande leesopties: alleen lager dan de productiegrens, nooit hoger. */
  maxBytes?: number;
  deferScan?: boolean;
  sha256?: (bytes: Uint8Array) => Promise<string>;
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
  knownScan?: ForeignScanOutcome, ahead?: TextAhead,
): Promise<IfcBytesRead> {
  if (fallback.kind === 'scanner' && fallback.reason === STEP_AMBIGUOUS_TEXT_BOUNDARIES) throw new IfcForeignOpenError(fallback);
  const text = ahead?.text ?? new TextDecoder('utf-8').decode(bytes);
  const result = await readIFCWithXerReconstruction(text, labels, {
    ...xerOptions(opts), ...grammarFor(ahead, text),
    ...(fallback.kind === 'te-groot' ? { stepQuoteScanMaxBytes: opts.maxBytes } : {}),
  });
  if (fallback.kind === 'schema' && fallback.schemaName === 'IFC2X3') {
    return { result: { ...result, ifcLegacySchemaLoss: true }, fallback };
  }
  const scan = knownScan ?? await runForeignScan(bytes, opts);
  if (!scan.ok || scan.counts.C + scan.counts.A + scan.counts.V > 0) throw new IfcForeignOpenError(fallback);
  return { result, fallback };
}

export interface TextAhead {
  readonly text: string;
  readonly utf8: boolean;
  readonly grammar: StepFileGrammar;
}

function decodeAhead(bytes: Uint8Array): { text: string; utf8: boolean } {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), utf8: true };
  } catch {
    return { text: new TextDecoder('utf-8').decode(bytes), utf8: false };
  }
}

export function readAhead(bytes: Uint8Array): TextAhead {
  const decoded = decodeAhead(bytes);
  return { ...decoded, grammar: readStepGrammar(decoded.text, undefined, true) };
}

const usableGrammar = (ahead: TextAhead | undefined, text: string): StepFileGrammar | undefined =>
  ahead && ahead.grammar.source === text ? ahead.grammar : undefined;

const grammarFor = (ahead: TextAhead | undefined, text: string): { stepGrammarForContent?: StepFileGrammar } => {
  const grammar = usableGrammar(ahead, text);
  return grammar ? { stepGrammarForContent: grammar } : {};
};

export interface ReadBeforeScan {
  readonly result: ImportResult;
  readonly stepIds: () => Readonly<Record<string, string>>;
  readonly unusedAssignmentKeysOut: Map<string, string[]>;
  readonly facts: ReaderScanFacts;
}

export async function readBeforeScan(ahead: TextAhead, labels: ImportLabels, opts: IfcBytesRouteOptions): Promise<ReadBeforeScan | undefined> {
  const grammar = ahead.grammar;
  if (grammar.state !== 'valid' || !grammar.holdsInstances) return undefined;
  const schemaName = readFileSchemaName(ahead.text, grammar.literalStrings);
  if (schemaName === undefined || !FOREIGN_CONTENT_SCHEMAS.has(schemaName)) return undefined;
  const stepIdsOut: StepIdsOut = {};
  const unusedAssignmentKeysOut = new Map<string, string[]>();
  const scanFactsOut: { value?: ReaderScanFacts } = {};
  try {
    const result = await readIFCWithXerReconstruction(ahead.text, labels, {
      ...xerOptions(opts), stepIdsOut, unusedAssignmentKeysOut, stepGrammarForContent: grammar, scanFactsOut,
    });
    return scanFactsOut.value ? { result, stepIds: () => stepIdsOf(stepIdsOut), unusedAssignmentKeysOut, facts: scanFactsOut.value } : undefined;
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

function literalChunkStepIds(scan: ForeignScanResult): Set<number> {
  const ids = new Set<number>();
  for (let i = 0; i < scan.literal.length; i++) if (scan.literal[i] === 1) ids.add(scan.chunkIds[i]);
  return ids;
}

function sameIds(read: ReadonlySet<string>, scanned: ReadonlySet<number>): boolean {
  if (read.size !== scanned.size) return false;
  for (const id of read) if (!scanned.has(stepNumber(id))) return false;
  return true;
}

export function readFitsScan(early: ReadBeforeScan, scan: ForeignScanResult, text: string): boolean {
  return scan.counts.V === 0 && factsFitScan(early, scan, text);
}

function factsFitScan(early: ReadBeforeScan, scan: ForeignScanResult, text: string): boolean {
  return sameIds(early.facts.planningTaskStepIds, chunkStepIds(scan, scan.selection.tasks))
    && (!text.includes('\\') || (sameIds(early.facts.literalStepIds, literalChunkStepIds(scan))
      && early.facts.literalStepQuotes === scan.literalQuotes && !scan.literalQuoteOverrides));
}

/** Alleen de herstelnaad gaat naar de lezer; de Worker-keuze niet. */
function xerOptions(opts: IfcBytesRouteOptions): IfcReadWithXerOptions {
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
  let workerRuns: () => void = () => {};
  const running = new Promise<void>(resolve => { workerRuns = resolve; });
  let started: Promise<OpenedForeignScanOutcome> | undefined;
  const scanning = () => (started ??= runForeignScan(bytes, { ...opts, onStarted: () => { workerRuns(); opts.onStarted?.(); } }));
  const sha256 = sha256Of(bytes, opts.sha256);
  if (!opts.deferScan) await untilWorkerRuns(running, scanning());
  const ahead = readAhead(bytes);
  const early = await readBeforeScan(ahead, labels, opts);
  if (opts.deferScan && early) {
    const pendingIfcSource = pendingSource(bytes, await sha256(), () => settleAfterOpen(bytes, sha256(), ahead, early, scanning()));
    return { result: { ...early.result, pendingIfcSource } };
  }
  const scan = await scanning();
  if (!scan.ok) return currentRoute(bytes, labels, opts, { kind: 'scanner', reason: scan.reason, message: scan.message }, scan, ahead);

  const readerText = scan.counts.V === 0 ? ahead.text : new TextDecoder('utf-8').decode(readerBytes(bytes, scan));
  const reused = usableGrammar(ahead, readerText);
  if (!reused) ahead.grammar.releaseInstances();
  const grammar = reused ?? readStepGrammar(readerText);
  const singleValidStep = ahead.utf8 && reused !== undefined && grammar.state === 'valid' && grammar.dataSections === 1;
  const schemaName = readFileSchemaName(readerText, scan.literalQuotes);
  if (schemaName === undefined || !FOREIGN_CONTENT_SCHEMAS.has(schemaName)) {
    if (!reused) grammar.releaseInstances();
    return currentRoute(bytes, labels, opts, { kind: 'schema', schemaName }, scan, ahead);
  }

  const foreignObjectCount = foreignCount(scan);
  const fits = early !== undefined && readFitsScan(early, scan, readerText);
  const stepIdsOut: StepIdsOut = {};
  const unusedAssignmentKeysOut = foreignObjectCount === 0 ? undefined : fits ? early.unusedAssignmentKeysOut : new Map<string, string[]>();
  // Knownbug 1151: de modelweigering draait ook hier, op de tekst van de lezer (zonder V). Ziet de grammatica daar een
  // modeltype dat de scanner niet als V telde (bijv. een wand na `*⏎/`, voor de scanner commentaar), dan weigert
  // openen zoals zonder flag. Anders zou opslaan in een later fase dat stuk herschrijven en de wand wissen.
  const result = fits ? early.result : await readIFCWithXerReconstruction(readerText, labels, {
    ...xerOptions(opts), ...readerOptions(scan), stepIdsOut, unusedAssignmentKeysOut, stepGrammarForContent: grammar,
  });
  const stepIds = fits ? early.stepIds() : stepIdsOf(stepIdsOut);
  const mismatch = selectionMismatch(scan, stepIds, result.project.id);
  if (mismatch) return currentRoute(bytes, labels, opts, { kind: 'selectie', field: mismatch }, scan);

  const ifcSource = sourceFromScan({
    bytes, sha256: await sha256(), schemaName, scan, stepIds, unusedAssignmentKeysOut, singleValidStep,
  });
  return { result: { ...result, ifcSource } };
}

function sha256Of(bytes: Uint8Array, beside: ((bytes: Uint8Array) => Promise<string>) | undefined): () => Promise<string> {
  if (!beside) {
    const own = precomputeSha256(bytes);
    return () => own;
  }
  let answered: string | undefined;
  const answer = beside(bytes).then(hex => {
    answered = hex;
    knowSha256(bytes, hex);
    return hex;
  }, () => undefined);
  return () => (answered !== undefined ? Promise.resolve(answered) : new Promise<string>(resolve => {
    let decided = false;
    const here = () => {
      if (decided) return;
      decided = true;
      resolve(precomputeSha256(bytes));
    };
    void answer.then(hex => {
      if (hex === undefined) return here();
      if (decided) return;
      decided = true;
      resolve(hex);
    });
    setTimeout(here, 0);
  }));
}

const foreignCount = (scan: ForeignScanResult) => scan.counts.C + scan.counts.A + scan.counts.V;

function pendingSource(bytes: Uint8Array, sha256: string, settleOnce: () => Promise<IfcSourceSettlement>): PendingIfcSource {
  let settling: Promise<IfcSourceSettlement> | undefined;
  return { bytes, sha256, settle: () => (settling ??= settleOnce()) };
}

async function settleAfterOpen(
  bytes: Uint8Array, sha256: Promise<string>, ahead: TextAhead, early: ReadBeforeScan, scanning: Promise<OpenedForeignScanOutcome>,
): Promise<IfcSourceSettlement> {
  const refused = (fallback: IfcBytesFallback): IfcSourceSettlement => ({ kind: 'refused', error: new IfcForeignOpenError(fallback) });
  const withoutSource = (scan: ForeignScanResult, fallback: IfcBytesFallback): IfcSourceSettlement =>
    foreignCount(scan) === 0 ? { kind: 'ready', source: null } : refused(fallback);
  try {
    const scan = await scanning;
    if (!scan.ok) return refused({ kind: 'scanner', reason: scan.reason, message: scan.message });
    if (!factsFitScan(early, scan, ahead.text)) return withoutSource(scan, { kind: 'selectie', field: 'lezing' });
    const stepIds = early.stepIds();
    const mismatch = selectionMismatch(scan, stepIds, early.result.project.id);
    if (mismatch) return withoutSource(scan, { kind: 'selectie', field: mismatch });
    const grammar = ahead.grammar;
    const source = sourceFromScan({
      bytes, sha256: await sha256, schemaName: readFileSchemaName(ahead.text, scan.literalQuotes)!, scan,
      stepIds,
      unusedAssignmentKeysOut: foreignCount(scan) === 0 ? undefined : early.unusedAssignmentKeysOut,
      singleValidStep: scan.counts.V === 0 && ahead.utf8 && grammar.state === 'valid' && grammar.dataSections === 1,
    });
    return { kind: 'ready', source };
  } catch (error) {
    return { kind: 'refused', error };
  }
}

function sourceFromScan(read: {
  bytes: Uint8Array; sha256: string; schemaName: string; scan: OpenedForeignScan; stepIds: Readonly<Record<string, string>>;
  unusedAssignmentKeysOut: Map<string, string[]> | undefined; singleValidStep: boolean;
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
  const one = (chunk: number) => (chunk >= 0 ? String(scan.chunkIds[chunk]) : undefined);
  if (stepIds[ifcObjectSeed('wp', projectId)] !== one(sel.workPlan)) return 'werkplan';
  if (stepIds[ifcObjectSeed('ws', projectId)] !== one(sel.liveSchedule)) return 'werkschema';
  return undefined;
}
