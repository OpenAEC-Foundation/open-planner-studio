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
import { ifcObjectSeed } from '../ifcWriter';
import { readerBytes, readerOptions, type ForeignScanResult, type ForeignScanOutcome } from './foreignScan';
import { runForeignScan, type ForeignScanRunOptions } from './foreignScanRunner';
import { elementLinksByTask } from './elementLinks';
import type { IfcSource } from './ifcSource';
import { STEP_AMBIGUOUS_TEXT_BOUNDARIES, type StepScanReason } from './stepScanner';
import { unusedKeysFromRead } from './unusedKeys';
import { scanForeignStep } from './oldOwnHeader';
import { hasRemainingNestMembers, nestCarriesText } from './foreignReferences';
import type { IfcNestConflict, IfcPlanningRepair, IfcStepRepairs } from '../planningRepairs';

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
type IfcBytesRouteOptions = ForeignScanRunOptions & Pick<IfcReadWithXerOptions, 'resolveXerArchiveReference' | 'repairPlanning' | 'preserveTaskGlobalIds'> & {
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
  const scan = await runForeignScan(bytes, opts);
  if (!scan.ok) return currentRoute(bytes, labels, opts, { kind: 'scanner', reason: scan.reason, message: scan.message }, scan);

  const readerText = new TextDecoder('utf-8').decode(readerBytes(bytes, scan));
  const grammar = readStepGrammar(readerText);
  const schemaName = readFileSchemaName(readerText, scan.literalQuotes);
  if (schemaName === undefined || !FOREIGN_CONTENT_SCHEMAS.has(schemaName)) {
    grammar.releaseInstances();
    return currentRoute(bytes, labels, opts, { kind: 'schema', schemaName }, scan);
  }

  const { C, A, V } = scan.counts;
  const foreignObjectCount = C + A + V;
  const stepIdsOut: Record<string, string> = {};
  const unusedAssignmentKeysOut = foreignObjectCount > 0 ? new Map<string, string[]>() : undefined;
  // Knownbug 1151: de modelweigering draait ook hier, op de tekst van de lezer (zonder V). Ziet de grammatica daar een
  // modeltype dat de scanner niet als V telde (bijv. een wand na `*⏎/`, voor de scanner commentaar), dan weigert
  // openen zoals zonder flag. Anders zou opslaan in een later fase dat stuk herschrijven en de wand wissen.
  const result = await readIFCWithXerReconstruction(readerText, labels, {
    ...xerOptions(opts), ...readerOptions(scan), stepIdsOut, unusedAssignmentKeysOut, stepGrammarForContent: grammar,
    foreignSourceBytes: foreignObjectCount > 0 ? bytes : undefined, reserveSourceGlobalIds: sourceGlobalIds, chooseIfcNests,
  });
  const stepRepairs = result.ifcStepRepairs;
  const mismatch = selectionMismatch(scan, stepIdsOut, result.project.id);
  if (mismatch) return currentRoute(bytes, labels, opts, { kind: 'selectie', field: mismatch }, scan);

  if (stepRepairs?.nestMembers) {
    const actions = blockedNestActions(bytes, stepRepairs.nestMembers);
    if (actions) result.ifcPlanningRepairs = [...result.ifcPlanningRepairs!, ...actions];
  }
  const stepIds: Record<string, number> = {};
  for (const [key, id] of Object.entries(stepIdsOut)) stepIds[key] = Number(id);
  const unusedKeys = unusedAssignmentKeysOut && unusedKeysFromRead(unusedAssignmentKeysOut);
  const ifcSource: IfcSource = {
    bytes,
    sha256: await precomputeSha256(bytes),
    schemaName,
    chunkStarts: scan.chunkStarts,
    chunkIds: scan.chunkIds,
    classes: scan.classes,
    stepIds,
    ...(stepRepairs ? { stepRepairs } : {}),
    ...(opts.preserveTaskGlobalIds ? { preservedTaskGlobalIds: opts.preserveTaskGlobalIds } : {}),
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
  if (stepRepairs) delete result.ifcStepRepairs;
  result.ifcSource = ifcSource;
  return { result };
}

function chooseIfcNests(bytes: Uint8Array, conflicts: Iterable<IfcNestConflict>): ReadonlyMap<string, string> | undefined {
  const index = scanForeignStep(bytes);
  const candidates = new Map<string, { before: string[]; others: string[] }>();
  for (const { childRef, current, nests } of conflicts) {
    for (const { relation } of nests) {
      const chunk = index.chunkOf(relation);
      if (index.inStart(chunk) === index.inEnd(chunk) && !nestCarriesText(index, chunk)) continue;
      let members = candidates.get(relation);
      if (!members) candidates.set(relation, members = { before: [], others: [] });
      (relation === current ? members.before : members.others).push(childRef);
    }
  }
  const protectedNests = new Map<string, string[]>();
  for (const [relation, { before, others }] of candidates) {
    const movable = [...before, ...others];
    if (!hasRemainingNestMembers(bytes, index, index.chunkOf(relation), new Set(movable.map(Number)))) protectedNests.set(relation, movable);
  }
  if (protectedNests.size === 0) return;
  const assigned = new Map<string, string>();
  for (const relation of protectedNests.keys()) {
    const child = candidates.get(relation)!.before[0];
    if (child) assigned.set(child, relation);
  }
  for (const relation of protectedNests.keys()) {
    if (candidates.get(relation)!.before.length === 0) keepReferencedNest(relation, protectedNests, assigned);
  }
  return assigned;
}

function keepReferencedNest(relation: string, choices: ReadonlyMap<string, string[]>, assigned: Map<string, string>): void {
  const queue = [relation];
  const cameFrom = new Map<string, { nest: string; member: string }>();
  for (let i = 0; i < queue.length; i++) {
    let nest = queue[i];
    for (const member of choices.get(nest)!) {
      const other = assigned.get(member);
      if (other === undefined) {
        assigned.set(member, nest);
        for (let edge = cameFrom.get(nest); edge; edge = cameFrom.get(nest)) {
          assigned.set(edge.member, edge.nest);
          nest = edge.nest;
        }
        return;
      }
      if (other !== relation && !cameFrom.has(other)) {
        cameFrom.set(other, { nest, member });
        queue.push(other);
      }
    }
  }
}

function blockedNestActions(bytes: Uint8Array, nests: NonNullable<IfcStepRepairs['nestMembers']>): IfcPlanningRepair[] | undefined {
  const index = scanForeignStep(bytes);
  let actions: IfcPlanningRepair[] | undefined;
  for (const [stepId, members] of nests) {
    const chunk = index.chunkOf(stepId);
    const first = index.inStart(chunk), end = index.inEnd(chunk);
    if (hasRemainingNestMembers(bytes, index, chunk, new Set(Array.from(members, Number)))) continue;
    if (nestCarriesText(index, chunk)) (actions ??= []).push({ kind: 'nestText', nest: `#${stepId}` });
    if (first === end) continue;
    const records = new Set<string>();
    for (let i = first; i < end; i++) records.add(`#${index.id(index.inSource(i))}`);
    (actions ??= []).push({ kind: 'nestSourceAction', nest: `#${stepId}`, records: [...records].join(', ') });
  }
  return actions;
}

function sourceGlobalIds(bytes: Uint8Array): Set<string> {
  const index = scanForeignStep(bytes);
  const used = new Set<string>();
  for (let i = 0; i < index.count; i++) {
    const guid = index.decodedGlobalId(i);
    if (guid) used.add(guid);
  }
  return used;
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
