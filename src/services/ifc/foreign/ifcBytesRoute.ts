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
import type { ImportLabels, ImportResult } from '@/services/importTypes';
import { nextMessageTurn } from '@/services/asyncUtil';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { readIFCWithXerReconstruction, type IfcReadWithXerOptions } from '../ifcReadWithXer';
import { readFileSchemaName, readIFCInChunks, readStepGrammar, readStepGrammarInChunks } from '../ifcReader';
import { ifcObjectSeed } from '../ifcWriter';
import { readerBytes, readerOptions, type ForeignScanResult, type ForeignScanOutcome, type OpenMergeIndex, type ScanIfcForSave } from './foreignScan';
import { runForeignScan, type ForeignScanRunOptions } from './foreignScanRunner';
import { elementLinksByTask } from './elementLinks';
import type { IfcSource } from './ifcSource';
import { STEP_AMBIGUOUS_TEXT_BOUNDARIES, type StepScanReason } from './stepScanner';
import { unusedKeysFromRead } from './unusedKeys';
import { matchesAppendedPlanning, selectAppendedPlanning } from './independentPlanning';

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
  mergePreparation?: VerifiedOpenMergeIndex;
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
type IfcBytesRouteOptions = ForeignScanRunOptions & Pick<IfcReadWithXerOptions, 'resolveXerArchiveReference'> & {
  scanIfcForSave?: ScanIfcForSave;
  /** Proefnaad binnen de bestaande leesopties: alleen lager dan de productiegrens, nooit hoger. */
  maxBytes?: number;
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
  knownScan?: ForeignScanOutcome,
): Promise<IfcBytesRead> {
  if (fallback.kind === 'scanner' && fallback.reason === STEP_AMBIGUOUS_TEXT_BOUNDARIES) throw new IfcForeignOpenError(fallback);
  const text = new TextDecoder('utf-8').decode(bytes);
  const result = await readIFCWithXerReconstruction(text, labels, {
    ...xerOptions(opts),
    ...(fallback.kind === 'te-groot' ? { stepQuoteScanMaxBytes: opts.maxBytes } : {}),
  });
  if (fallback.kind === 'schema' && fallback.schemaName === 'IFC2X3') {
    return { result: { ...result, ifcLegacySchemaLoss: true }, fallback };
  }
  const scan = knownScan ?? await runForeignScan(bytes, opts);
  if (!scan.ok || scan.counts.C + scan.counts.A + scan.counts.V > 0) throw new IfcForeignOpenError(fallback);
  return { result, fallback };
}

/** Alleen de herstelnaad gaat naar de lezer; de Worker-keuze niet. */
function xerOptions(opts: IfcBytesRouteOptions): IfcReadWithXerOptions {
  return opts.resolveXerArchiveReference ? { resolveXerArchiveReference: opts.resolveXerArchiveReference } : {};
}

export async function readIfcBytesDetailed(
  bytes: Uint8Array,
  labels: ImportLabels = {},
  opts: IfcBytesRouteOptions = {},
): Promise<IfcBytesRead> {
  if (bytes.length > Math.min(opts.maxBytes ?? IFC_BYTES_ROUTE_MAX_BYTES, IFC_BYTES_ROUTE_MAX_BYTES)) return currentRoute(bytes, labels, opts, { kind: 'te-groot', size: bytes.length });
  const withComparisonIndex = typeof __OPS_IFC_MERGE_COMPARISON__ !== 'undefined' && __OPS_IFC_MERGE_COMPARISON__
    && opts.withMergeIndex;
  const scanning = !withComparisonIndex ? opts.scanIfcForSave?.(bytes) : undefined;
  const reading = scanning && bytes.length >= 32 * 1024 * 1024 ? readPlanningIndependently(bytes, labels, opts).catch(() => undefined) : undefined;
  const receipt = await scanning;
  const scan = receipt?.outcome ?? await runForeignScan(bytes, opts);
  let retained = false;
  try {
    const candidate = await reading;
    const read = await readScannedIfc(bytes, scan, labels, opts, receipt?.sha256, receipt ? candidate : undefined);
    retained = read.result.ifcSource?.foreign === true;
    return read;
  } finally {
    if (!retained) receipt?.release();
  }
}

async function readSelectedPlanning(bytes: Uint8Array, scan: ForeignScanResult, labels: ImportLabels, opts: IfcBytesRouteOptions) {
  const text = new TextDecoder('utf-8').decode(readerBytes(bytes, scan));
  const { C, A, V } = scan.counts;
  return readPlanningText(text, labels, { ...xerOptions(opts), ...readerOptions(scan) }, C + A + V > 0);
}

async function readPlanningIndependently(bytes: Uint8Array, labels: ImportLabels, opts: IfcBytesRouteOptions) {
  await Promise.resolve();
  const text = selectAppendedPlanning(bytes);
  if (text === undefined) return undefined;
  const parsed = await readPlanningText(text, labels, {
    ...xerOptions(opts), literalStepQuotes: false, literalStepIds: new Set<string>(), projectDataInSettings: true,
  }, true, true);
  return { text, parsed };
}

async function readPlanningText(text: string, labels: ImportLabels, options: IfcReadWithXerOptions,
  preserveAssignmentKeys: boolean, cooperative = false) {
  const grammar = cooperative ? await readStepGrammarInChunks(text, nextMessageTurn) : readStepGrammar(text);
  const schemaName = readFileSchemaName(text, options.literalStepQuotes);
  if (schemaName === undefined || !FOREIGN_CONTENT_SCHEMAS.has(schemaName)) {
    grammar.releaseInstances();
    return { unsupportedSchema: true as const, schemaName };
  }

  const stepIdsOut: Record<string, string> = {};
  const unusedAssignmentKeysOut = preserveAssignmentKeys ? new Map<string, string[]>() : undefined;
  // Knownbug 1151: de modelweigering draait ook hier, op de tekst van de lezer (zonder V). Ziet de grammatica daar een
  // modeltype dat de scanner niet als V telde (bijv. een wand na `*⏎/`, voor de scanner commentaar), dan weigert
  // openen zoals zonder flag. Anders zou opslaan in een later fase dat stuk herschrijven en de wand wissen.
  const result = await readIFCWithXerReconstruction(text, labels, {
    ...options, stepIdsOut, unusedAssignmentKeysOut, stepGrammarForContent: grammar,
  }, cooperative ? (readerText, names, flags) => readIFCInChunks(readerText, names, flags, nextMessageTurn) : undefined);
  return { unsupportedSchema: false as const, schemaName, result, stepIdsOut, unusedAssignmentKeysOut };
}

async function readScannedIfc(bytes: Uint8Array, scan: Awaited<ReturnType<typeof runForeignScan>>, labels: ImportLabels,
  opts: IfcBytesRouteOptions, sha256?: string, reading?: Awaited<ReturnType<typeof readPlanningIndependently>>): Promise<IfcBytesRead> {
  if (!scan.ok) return currentRoute(bytes, labels, opts, { kind: 'scanner', reason: scan.reason, message: scan.message }, scan);
  let parsed = reading && matchesAppendedPlanning(reading.text, bytes, scan) ? reading.parsed : undefined;
  if (!parsed || parsed.unsupportedSchema || selectionMismatch(scan, parsed.stepIdsOut, parsed.result.project.id)) {
    parsed = await readSelectedPlanning(bytes, scan, labels, opts);
    if (parsed.unsupportedSchema) return currentRoute(bytes, labels, opts, { kind: 'schema', schemaName: parsed.schemaName }, scan);
    const mismatch = selectionMismatch(scan, parsed.stepIdsOut, parsed.result.project.id);
    if (mismatch) return currentRoute(bytes, labels, opts, { kind: 'selectie', field: mismatch }, scan);
  }
  const { schemaName, result, stepIdsOut, unusedAssignmentKeysOut } = parsed;
  const { C, A, V } = scan.counts;
  const foreignObjectCount = C + A + V;

  const stepIds: Record<string, number> = {};
  for (const [key, id] of Object.entries(stepIdsOut)) stepIds[key] = Number(id);
  const unusedKeys = unusedAssignmentKeysOut && unusedKeysFromRead(unusedAssignmentKeysOut);
  const ifcSource: IfcSource = {
    bytes,
    sha256: sha256 ?? await precomputeSha256(bytes),
    schemaName,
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
  };
  if (typeof __OPS_IFC_MERGE_COMPARISON__ !== 'undefined' && __OPS_IFC_MERGE_COMPARISON__ && scan.mergeIndex) {
    const { mergeIndex, sourceSlots: _slots, foreignReferences: _refs, stepElementLinks: _links, ...readerScan } = scan;
    return {
      result: { ...result, ifcSource },
      mergePreparation: { ...mergeIndex, scan: readerScan, sha256: ifcSource.sha256, schemaName },
    };
  }
  return { result: { ...result, ifcSource } };
}

/**
 * Kiest de lezer dezelfde objecten als `selectPlanning`? Taken, resources, kalenders, werkplan en werkschema moeten gelijk
 * zijn; de relaties die de lezer las, moeten in de keuze staan (de lezer laat een ongeldige relatie weg, zoals nu).
 * Geeft het eerste veld dat verschilt, of `undefined`.
 */
function selectionMismatch(scan: ForeignScanResult, stepIds: Readonly<Record<string, string>>, projectId: string): string | undefined {
  const ids = (chunks: Int32Array) => new Set(Array.from(chunks, c => String(scan.chunkIds[c])));
  const read = (prefix: string) => {
    const out = new Set<string>();
    for (const [key, id] of Object.entries(stepIds)) if (key.startsWith(prefix)) out.add(id);
    return out;
  };
  const same = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every(x => b.has(x));
  const sel = scan.selection;
  if (!same(read('task:'), ids(sel.tasks))) return 'taken';
  if (!same(read('res:'), ids(sel.resources))) return 'resources';
  if (!same(read('cal:'), ids(sel.calendars))) return 'kalenders';
  const sequences = ids(sel.sequences);
  if (![...read('seq:')].every(id => sequences.has(id))) return 'relaties';
  const one = (chunk: number) => (chunk >= 0 ? String(scan.chunkIds[chunk]) : undefined);
  if (stepIds[ifcObjectSeed('wp', projectId)] !== one(sel.workPlan)) return 'werkplan';
  if (stepIds[ifcObjectSeed('ws', projectId)] !== one(sel.liveSchedule)) return 'werkschema';
  return undefined;
}
