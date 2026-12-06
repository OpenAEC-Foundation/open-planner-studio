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
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { readIFCWithXerReconstruction, type IfcReadWithXerOptions } from '../ifcReadWithXer';
import { readFileSchemaName, readStepGrammar } from '../ifcReader';
import { foreignSourceTextCoding, readsLiteralText, standardStepBytes, stepTextCoding, type StepTextCoding } from '../stepTextCoding';
import { ifcObjectSeed } from '../ifcWriter';
import { readerBytes, readerOptions, type ForeignScanResult, type ForeignScanOutcome, type OpenMergeIndex, type ScanIfcForSave } from './foreignScan';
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
  knownScan?: ForeignScanOutcome, coding?: StepTextCoding,
): Promise<IfcBytesRead> {
  const text = new TextDecoder('utf-8').decode(bytes);
  const textCoding = coding ?? stepTextCoding(text);
  const result = await readIFCWithXerReconstruction(text, labels, {
    ...xerOptions(opts), stepTextCoding: textCoding,
  });
  if (fallback.kind === 'schema' && fallback.schemaName === 'IFC2X3') {
    return { result: { ...result, ifcLegacySchemaLoss: true }, fallback };
  }
  const scan = knownScan ?? await runForeignScan(readsLiteralText(textCoding) ? standardStepBytes(bytes) : bytes, opts);
  if (!scan.ok) throw new IfcForeignOpenError(fallback.kind === 'ops-0.1' ? { kind: 'scanner', reason: scan.reason, message: scan.message } : fallback);
  if (scan.counts.C + scan.counts.A + scan.counts.V > 0) throw new IfcForeignOpenError(fallback);
  return { result, fallback };
}

/** Alleen de herstelnaad gaat naar de lezer; de Worker-keuze niet. */
function xerOptions(opts: IfcBytesRouteOptions): IfcReadWithXerOptions {
  if (opts.preserveTaskGlobalIds || opts.repairPlanning === false) {
    return { resolveXerArchiveReference: opts.resolveXerArchiveReference, preserveTaskGlobalIds: opts.preserveTaskGlobalIds,
      repairPlanning: opts.repairPlanning };
  }
  return opts.resolveXerArchiveReference ? { resolveXerArchiveReference: opts.resolveXerArchiveReference } : {};
}

export async function readIfcBytesDetailed(
  bytes: Uint8Array,
  labels: ImportLabels = {},
  opts: IfcBytesRouteOptions = {},
): Promise<IfcBytesRead> {
  if (bytes.length > Math.min(opts.maxBytes ?? IFC_BYTES_ROUTE_MAX_BYTES, IFC_BYTES_ROUTE_MAX_BYTES)) return currentRoute(bytes, labels, opts, { kind: 'te-groot', size: bytes.length });
  let textCoding = stepTextCoding(bytes);
  let pure: ForeignScanOutcome | undefined;
  if (readsLiteralText(textCoding)) {
    pure = await runForeignScan(standardStepBytes(bytes), opts);
    if (!pure.ok) return currentRoute(bytes, labels, opts, { kind: 'ops-0.1' }, pure, textCoding);
    if (pure.counts.C + pure.counts.A + pure.counts.V > 0) {
      textCoding = foreignSourceTextCoding(bytes);
      pure = undefined;
    }
  }
  const withComparisonIndex = typeof __OPS_IFC_MERGE_COMPARISON__ !== 'undefined' && __OPS_IFC_MERGE_COMPARISON__
    && opts.withMergeIndex;
  const receipt = opts.scanIfcForSave && !withComparisonIndex ? await opts.scanIfcForSave(bytes) : undefined;
  const scan = receipt?.outcome ?? await runForeignScan(bytes, opts);
  let retained = false;
  try {
    if (pure && (!scan.ok || scan.counts.C + scan.counts.A + scan.counts.V > 0)) return await currentRoute(bytes, labels, opts, { kind: 'ops-0.1' }, pure, textCoding);
    const read = await readScannedIfc(bytes, scan, labels, opts, textCoding, receipt?.sha256);
    retained = read.result.ifcSource?.foreign === true;
    return read;
  } finally {
    if (!retained) receipt?.release();
  }
}

async function readScannedIfc(bytes: Uint8Array, scan: Awaited<ReturnType<typeof runForeignScan>>, labels: ImportLabels,
  opts: IfcBytesRouteOptions, textCoding: StepTextCoding, sha256?: string): Promise<IfcBytesRead> {
  if (!scan.ok) return currentRoute(bytes, labels, opts, { kind: 'scanner', reason: scan.reason, message: scan.message }, scan, textCoding);

  const readerText = new TextDecoder('utf-8').decode(readerBytes(bytes, scan));
  const grammar = readStepGrammar(readerText);
  const schemaName = readFileSchemaName(readerText);
  if (schemaName === undefined || !FOREIGN_CONTENT_SCHEMAS.has(schemaName)) {
    grammar.releaseInstances();
    return currentRoute(bytes, labels, opts, { kind: 'schema', schemaName }, scan, textCoding);
  }

  const { C, A, V } = scan.counts;
  const foreignObjectCount = C + A + V;
  const stepIdsOut: Record<string, string> = {};
  const unusedAssignmentKeysOut = foreignObjectCount > 0 ? new Map<string, string[]>() : undefined;
  // Knownbug 1151: de modelweigering draait ook hier, op de tekst van de lezer (zonder V). Ziet de grammatica daar een
  // modeltype dat de scanner niet als V telde (bijv. een wand na `*⏎/`, voor de scanner commentaar), dan weigert
  // openen zoals zonder flag. Anders zou opslaan in een later fase dat stuk herschrijven en de wand wissen.
  const result = await readIFCWithXerReconstruction(readerText, labels, {
    ...xerOptions(opts), ...readerOptions(scan), stepIdsOut, unusedAssignmentKeysOut, stepGrammarForContent: grammar, stepTextCoding: textCoding,
    planningRepairRecords: foreignObjectCount > 0, ...planningRepairChoices(() => bytes),
  });
  const mismatch = selectionMismatch(scan, stepIdsOut, result.project.id);
  if (mismatch) return currentRoute(bytes, labels, opts, { kind: 'selectie', field: mismatch }, scan, textCoding);

  const stepIds: Record<string, number> = {};
  for (const [key, id] of Object.entries(stepIdsOut)) stepIds[key] = Number(id);
  const unusedKeys = unusedAssignmentKeysOut && unusedKeysFromRead(unusedAssignmentKeysOut);
  const { ifcPlanningRepairRecords: planningRepairRecords, ...read } = result;
  const ifcSource: IfcSource = {
    bytes,
    sha256: sha256 ?? await precomputeSha256(bytes),
    schemaName,
    chunkStarts: scan.chunkStarts,
    chunkIds: scan.chunkIds,
    classes: scan.classes,
    stepIds,
    ...(planningRepairRecords ? { planningRepairRecords } : {}),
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
      result: { ...read, ifcSource },
      openingReceipt: { ...mergeIndex, scan: readerScan, sha256: ifcSource.sha256, schemaName },
    };
  }
  return { result: { ...read, ifcSource } };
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
