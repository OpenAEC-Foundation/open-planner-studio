import type { MergePhase2Kind } from './mergePhase2Kind';
export type { MergePhase2Kind } from './mergePhase2Kind';
/**
 * De writer met een vreemd deel (#804 fase 1b, ontwerp "Gebouwmodel behouden" §4.3, §4.4, §4.6 en §4.10).
 *
 * Opbouw van de uitvoer (§4.10): de kop van de bron; de niet-P-stukken die vóór het eerste P-stuk staan; het hele P-blok
 * in de volgorde van de writer; de overige niet-P-stukken in bronvolgorde; de staart. Heeft de bron geen P-stuk, dan komt
 * het P-blok na het laatste bronstuk, vóór de staart. Niet-P-stukken blijven byte-gelijk en houden hun volgorde. De
 * samenstelling gebruikt bron-`subarray`'s en het P-blok in een paar delen. De uitvoercontrole maakt daar één buffer
 * van; de teruggegeven delen zijn views op die nieuwe bronbuffer, zodat het resultaat de oude buffer niet vasthoudt.
 *
 * Ids (§4.3): elk D-stuk houdt zijn bron-`#id` (via `ifcSource.stepIds`). Gekoppelde P-hulpstukken houden hun bron-id en GlobalId; overige
 * regels krijgen ids boven alle bron- en uitvoerids. De kale, volledig gecontroleerde terugval
 * begint boven de niet-P-ids en slaat vaste D-ids over (PR 7).
 *
 * Project (§4.4): is het `IfcProject` van de bron niet P, dan schrijft de writer geen eigen project, eenheden en context;
 * naam, omschrijving, auteur en bedrijf gaan in `OPS_ProjectSettings`, en alleen dan (de lezer leest ze ook alleen dan).
 * Het project houdt dan de owner history van de bron; daaraan ziet `classify` na opslaan dat het context (C) blijft. Een
 * eigen bestand van v2026.7.2 met een los project gaat zo ook door de gewone merge (fixronde 1 van #867, BLOKKEERT 2).
 *
 * Bewaarde relaties gaan voor (§4.6, v20): geen eigen `IfcRelNests`, `IfcRelAggregates` of `IfcRelDeclares` voor een
 * D-object dat al lid is van een bewaarde relatie van dat type (zo krijgt niets twee `Nests`/`Decomposes`/`HasContext`,
 * die zijn SET [0:1]). Geen taak in het D-schema als zij of een voorouder in de `IfcRelAssignsToControl` of `IfcRelNests`
 * van een ander werkschema staat. Een ongewijzigde gemengde relatie (§4.6) blijft byte-gelijk; de writer laat haar D-leden
 * dan weg uit zijn eigen relatie. Een vreemd lid van een eigen pset hangt hij aan de pset die hij voor hetzelfde object en
 * dezelfde naam schrijft.
 *
 * Wat zonder fase 2 niet veilig kan, schrijft deze writer niet: hij gooit `MergeNeedsPhase2Error` (code
 * `merge-needs-phase2`) met elk geval, vóór er iets geschreven is. Nooit stil weglaten.
 *
 * Regel voor de verliesbewaking (fixronde 1, 2 en 3 van #867; ook voor 1c): de verliesbewaking vergelijkt met de bron,
 * nooit met de eigen uitvoer. Elk veld dat de bron had (ook in een P-stuk, een hulpentiteit, een pset, een JSON-tekst of
 * een constant slot) en dat de uitvoer niet terug heeft, laat de merge weigeren met `merge-needs-phase2`, tenzij het
 * domein dat veld bewust veranderde. Bewijs is de leesverliestoets in `lossCheck.ts`: de merge schrijft ook het domein
 * zoals de lezer het las (O0), en elk P-stuk van de bron moet daarin veld voor veld terugkomen; alleen benoemde soorten
 * mogen anders zijn (normalisaties, de GlobalId van een eigen hulpstuk, lay-out, toevoegingen, schrijfvelden). Een slot
 * dat de lezer niet draagt, krijgt zijn bronwaarde terug zolang de planner het veld niet wijzigde (b, fixronde 3); de
 * merge leest de planning daarna terug, en geeft dat een andere planning, dan weigert hij (`readPlanning`). De tabel per
 * entiteittype staat in de PR-body van #867, secties "Fixronde 2" en "Fixronde 3".
 *
 * Voorbereiding 1c: alleen tests gebruiken deze ingang. De opslagblokkade blijft dicht tot PR 11.
 */
import { registerPsetKeys, ifcGuid, ifcGuid128, ifcObjectSeed, survivingUnreadableJson, writeIFCWithChoices, writeIfcMergeLines, type SourceTaskTime, type SourceWeekRow, type WriteIFCInput, type WriterMergeIds } from '../ifcWriter';
import { parseIntList, periodMinutes, stepTextToken } from '../workTimeRead';
import { IFC_TO_RESOURCE_TYPE } from '../ifcConstants';
import {
  ACTIVITY_CODE_ID_SUFFIX, OPS_APP_VERSION, OWN_TEMPLATE_NAMES, PROP, PSET, PSET_OWNER_KIND_BY_NAME, ifcStr, recordedWrittenNames,
  type KeptSetMember, type KeptStructureMembers, type PsetOwnerKind, type SharedDefinitionName,
} from '../ifcPsets';
import { decodeStepText } from '../stepText';
import { stepText } from '../stepLexical';
import { workCalendarSlots } from '../ifcWorkControlSlots';
import { COMPUTED_DATE_FALLBACKS, taskSlots } from '../ifcTaskSlots';
import { emptyMissingScheduleDates, resolveMissingScheduleDates } from '@/services/importDates';
import { firstById } from '@/utils/firstById';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { blocksClock, dayStartInstant, ELAPSED_CLOCK } from '@/engine/calendar/workdayRules';
import { ownValue } from '@/utils/collections';
import type { Task } from '@/types/task';
import { relationRoles, slotTableNamed, slotTableOf } from '../ifcSlotTables';
import { classify, hasOwnOrigin, isOwnBaselineHead, isOwnPsetMember, isUnreadableTaskJson, namesForDefinitions, ownedRelation, structureDefinitions, pinnedPsetOwner, type Classification, type StructureDefinitions } from './classify';
import { DURATION_SLOT_LABEL, durationForm } from './durationForms';
import { assumedRowGuid, orphanRowsWithoutId, sourceFormProblems, sourceFormWhereUnchanged, withOrphanRowGuids } from './sourceForm';
import {
  changedScopes, dateTimeTexts, decimalKey, slotFieldChanged, slotHasFields, durationTexts, LAG_VALUE_FIELDS, lossCheck, parseOutLine, partialDateTime, preserveAuxiliaryIdentities, pristineDomain, pristineFromScan, refsOutsideText, replaceRefsOutsideText, taskField,
  taskTimeSlotFields, isRootLine, isWeekRow, pairedSources, holidayPatterns, type LossCheckInput, type LossDiff, type OutLine, type SlotEdit,
} from './lossCheck';
import { elementLinksByTask, scanElementLinks } from './elementLinks';
import { foreignOriginAmong, OWNED_BY_TABLE, scanSourceSlots, type SourcePieceSlots } from './sourceSlots';
import { keepsTarget, sourceEntity, sourceSlotArgs, writerReferences } from './sourceSlotWrite';
import { assignmentOrigin } from './assignmentOrigin';
import { foreignScanFrom, type ForeignScanResult } from './foreignScan';
import { readIFCWithXerReconstruction } from '../ifcReadWithXer';
import type { IfcSource, PreparedIfcWrite, UnusedKeysOfTask } from './ifcSource';
import {
  droppedUnusedKeysProblem, duplicateAssignmentKeyProblem, foreignAssignmentKeyNamesForWriter, unusedKeysForWriter, unusedKeysFromRead, unusedKeysProblem,
} from './unusedKeys';
import { organizationContactPlan, type OrganizationContactPlan } from './organizationAddresses';
import { normalizeContact, sameContact } from '@/utils/houseStyle';
import { isContactCleared, hasProjectParty, readFileSchemaName } from '../ifcReader';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { scanForeignStep } from './oldOwnHeader';
import { MAX_STEP_ID, NAME_POSITION, splitStepArgs, StepIndex } from './stepScanner';
import { entityValue, losesItsPlace } from './stepValue';
import { freeStepIdGap, freshIds, freshRange, outsideFreshRange, type StepIdRange } from './freshStepIds';
import { pushAll } from '@/utils/pushAll';
import { MergeNeedsPhase2Error } from './mergeErrors';
import { emptyOwnPsets, holdsOnlyEmptyValues, isEmptyOwnValue, type EmptyOwnPset } from './emptyOwnValues';
export { MergeNeedsPhase2Error };
import type { DayMeasureDurationKey } from '../dayMeasureIo';
import { planningCanon, planningDifference, sameWrittenPlanning } from './planningCanon';
import { planningIdentities, planningIdentityInput } from './planningIdentity';
import { sameValue } from '@/utils/sameValue';
import { effectiveWorkTimeBands } from '@/utils/effectiveWorkTime';
import { freeze } from 'immer';
import type { ProjectContact } from '@/types/project';
import type { WorkCalendar } from '@/types/calendar';
import { openMergePlanning } from '@/state/ifcMergePlanning';
import { loadScratchDocumentContextFactory } from '@/state/runtime/scratchDocument';
import { taskTimeSlotProblem, type LiteralSourceSlots } from './taskTimeExpectation';
import type { TaskTimeReading } from '../ifcReader';
import { adoptedPieces, keptRecordedHistory, releasedPinnedSets, psetOwners, validateMergeOutput } from './mergeValidation';
import { releaseOfSets } from './registerRelease';
import { assignmentBindingProblems, boundRowsChanged, departuresOf, sourceDepartures, type Departures } from './departures';
import {
  adoptedReturn, detachedAfterWrite, returningTaskSets, renderedRestorations, restorablePieces, withoutRestoredMembers, withReturnedMembers, withReturnedSlots,
  type AdoptedComponent, type CarriedRelation, type Detached,
  type DetachedObject, type SourceView,
} from './detached';
import {
  AGGREGATES, CARRIED_RELATIONS, CONTROL, DECLARES, DEFINES, formatRefs, NESTS, parseLine, PROCESS, refList, refOf, relArgs, setArgs, SINGLE_MEMBERSHIP,
  type OwnLine,
} from './ownLine';
import { applyForeignRule, emptyForeignReferences, goneStepIds, NOTHING_GONE, type ForeignChange, type ForeignReferences, type ForeignRuleOutcome } from './changeList';
import { foreignChangeList, foreignReferences, pieceRefs, withOwnerHistory, withoutReferences } from './foreignReferences';
import {
  SECOND_FORMS, indexView, linesView, ownGroupMembers, ownGroupTrees, restoredOwnGroupDifference, restoredOwnSlots, type RestoredOwnSlots,
} from './ownGroups';
import type { ImportResult } from '@/services/importTypes';
import { foreignSourceTextCoding } from '../stepTextCoding';
import type { ResourceAssignment } from '@/types/resource';

export interface MergePhase2Case {
  readonly kind: MergePhase2Kind;
  /** Het `#id` in de bron waar het geval over gaat, als er één is. */
  readonly sourceId?: number;
  readonly detail: string;
  /** Bij `niet-gedragen`: het verschil zelf (zie `LossDiff` in `lossCheck.ts`), zonder het interne stuknummer. */
  readonly field?: Omit<LossDiff, 'chunk'>;
}

interface WrittenPiece { readonly args: readonly string[]; readonly owned?: readonly string[] }

function dropReleased(lines: readonly OwnLine[], byId: ReadonlyMap<number, OwnLine>, released: readonly number[],
  reserved: ReadonlySet<number>): void {
  if (released.length === 0) return;
  const referrers = new Map<number, number>();
  for (const line of lines) if (!line.drop) for (const id of refsInLine(line)) referrers.set(id, (referrers.get(id) ?? 0) + 1);
  const stack = [...released];
  while (stack.length > 0) {
    const id = stack.pop()!;
    const line = byId.get(id);
    if (!line || line.drop || reserved.has(id) || (referrers.get(id) ?? 0) > 0) continue;
    line.drop = true;
    for (const target of refsInLine(line)) {
      referrers.set(target, (referrers.get(target) ?? 1) - 1);
      stack.push(target);
    }
  }
}

function carryHistory(index: StepIndex, bytes: Uint8Array, ids: MergeIdPlan, lines: OwnLine[], byId: Map<number, OwnLine>, owner: number | undefined,
  sourceOf: ReadonlyMap<number, number>, emit: ReadonlySet<number>, adoptedOwner?: number): void {
  const carried = new Set(ids.carriedHistories ?? []);
  if (carried.size === 0) return;
  const duplicate = ids.appDuplicate;
  for (const c of ids.historyChain ?? []) {
    if (!emit.has(c)) continue;
    const tokens = index.argTokens(c) ?? [];
    const args = [...tokens];
    if (carried.has(c) && duplicate && index.refAt(c, 1) === duplicate.duplicate) args[1] = `#${index.id(duplicate.retained)}`;
    const line: OwnLine = { id: Number(index.id(c)), type: index.type(c), args, text: '', drop: false };
    setArgs(line, args);
    if (args.every((arg, k) => arg === tokens[k])) line.text = new TextDecoder().decode(bytes.subarray(index.entityStart(c), index.end(c)));
    lines.push(line);
    byId.set(line.id, line);
  }
  if (owner === undefined) return;
  shareChainRecords(index, lines, byId, owner, [...(ids.sharedChain ?? [])].filter(c => emit.has(c)));
  for (const line of lines) {
    if (line.drop || !isRootLine(line) || refOf(line.args[1]) !== owner) continue;
    const s = sourceOf.get(line.id);
    if (s === undefined || !carried.has(index.refAt(s, 1))) continue;
    const args = [...line.args];
    args[1] = `#${index.id(index.refAt(s, 1))}`;
    setArgs(line, args);
  }
  if (owner !== adoptedOwner) dropReleased(lines, byId, [owner], ids.reserved);
}

function shareChainRecords(index: StepIndex, lines: readonly OwnLine[], byId: ReadonlyMap<number, OwnLine>, owner: number,
  chain: readonly number[]): void {
  const kept = new Map<number, { readonly type: string; readonly args: readonly string[] }>();
  for (const c of chain) kept.set(Number(index.id(c)), byId.get(Number(index.id(c))) ?? { type: index.type(c), args: index.argTokens(c) ?? [] });
  const own: OwnLine[] = [];
  const seen = new Set<number>([owner]);
  const ownerLine = byId.get(owner);
  const stack = ownerLine ? [...refsInLine(ownerLine)] : [];
  while (stack.length > 0) {
    const id = stack.pop()!;
    const line = byId.get(id);
    if (seen.has(id) || kept.has(id) || !line || line.drop) continue;
    seen.add(id);
    own.push(line);
    for (const ref of refsInLine(line)) stack.push(ref);
  }
  const shared = new Map<number, number>();
  const shape = (line: { readonly type: string; readonly args: readonly string[] }) => `${line.type}(${line.args
    .map(arg => replaceRefsOutsideText(arg, id => (shared.has(id) ? `#${shared.get(id)}` : undefined))).join(',')})`;
  const chainByShape = new Map<string, number>();
  for (const [id, line] of kept) if (!chainByShape.has(shape(line))) chainByShape.set(shape(line), id);
  for (let changed = true; changed;) {
    changed = false;
    for (const line of own) {
      const hit = shared.has(line.id) ? undefined : chainByShape.get(shape(line));
      if (hit === undefined) continue;
      shared.set(line.id, hit);
      changed = true;
    }
  }
  if (shared.size === 0) return;
  for (const line of lines) {
    if (line.drop) continue;
    if (shared.has(line.id)) { line.drop = true; continue; }
    const args = line.args.map(arg => replaceRefsOutsideText(arg, id => (shared.has(id) ? `#${shared.get(id)}` : undefined)));
    if (args.some((arg, k) => arg !== line.args[k])) setArgs(line, args);
  }
}

function emittedChain(index: StepIndex, ids: MergeIdPlan, o1: readonly OwnLine[], sourceOf: ReadonlyMap<number, number>,
  isP: (c: number) => boolean, restored?: ReadonlySet<number>): Set<number> {
  const carried = new Set(ids.carriedHistories ?? []);
  const chain = new Set(ids.historyChain ?? []);
  const kept = new Set<number>();
  for (const line of o1) {
    if (line.drop || !isRootLine(line)) continue;
    const s = ids.pinnedPsets.has(line.id) ? index.chunkOf(String(line.id)) : sourceOf.get(line.id);
    if (s !== undefined && carried.has(index.refAt(s, 1))) kept.add(index.refAt(s, 1));
  }
  for (const history of carried) {
    if (restored?.has(Number(index.id(history)))) kept.add(history);
    for (let k = index.inStart(history); k < index.inEnd(history); k++) if (!isP(index.inSource(k))) kept.add(history);
  }
  const emit = new Set<number>();
  const walk = (c: number): void => {
    if (!chain.has(c) || emit.has(c)) return;
    emit.add(c);
    for (let k = 0; k < index.argCount(c); k++) for (const t of index.refsAt(c, k)) walk(t);
  };
  for (const history of kept) walk(history);
  return emit;
}

function editedPieces(index: StepIndex, changes: readonly ForeignChange[]): ReadonlyMap<number, Uint8Array | null> {
  const edits = new Map<number, Uint8Array | null>();
  for (const change of changes) {
    if (change.kind === 'vervallen' && change.unusedKeyOfTask !== undefined) continue;
    edits.set(index.chunkOf(String(change.id)), change.kind === 'gewijzigd' ? change.newBytes : null);
  }
  return edits;
}

function withLeaving(rule: ForeignRuleOutcome, leaving: ReadonlyMap<number, ReadonlySet<number>>,
  leavingAt: ReadonlyMap<number, ReadonlyMap<number, ReadonlySet<number>>>, readAsOwn: ReadonlySet<number>, index: StepIndex,
  bytes: Uint8Array): ForeignRuleOutcome {
  if (leaving.size === 0 && readAsOwn.size === 0) return rule;
  const dropped = new Set([...rule.dropped, ...readAsOwn]), trimmed = new Map(rule.trimmed), trimmedAt = new Map(rule.trimmedAt);
  for (const [id, away] of leaving) {
    if (dropped.has(id)) continue;
    const chunk = index.chunkOf(String(id));
    const type = index.type(chunk);
    const lost = new Set([...(rule.trimmed.get(id) ?? []), ...away]);
    const at = leavingAt.get(id), value = entityValue(bytes, index.entityStart(chunk), index.end(chunk));
    const empties = value ? losesItsPlace(value, lost)
      : index.refsAt(chunk, type === DEFINES ? 4 : relationRoles(type)!.related).every(m => lost.has(Number(index.id(m))));
    if (!at && empties) {
      dropped.add(id);
      trimmed.delete(id);
    } else {
      trimmed.set(id, lost);
      if (at) trimmedAt.set(id, at);
    }
  }
  return { ...rule, dropped, trimmed, ...(trimmedAt.size > 0 ? { trimmedAt } : {}) };
}

function ruleChangesOnly(changes: readonly ForeignChange[], rule: ForeignRuleOutcome, leaving: ReadonlyMap<number, ReadonlySet<number>>,
  leavingAt: ReadonlyMap<number, ReadonlyMap<number, ReadonlySet<number>>>, readAsOwn: ReadonlySet<number>, index: StepIndex, bytes: Uint8Array): ForeignChange[] {
  const removedSets = new Set<number>();
  for (const id of [...rule.trimmed.keys(), ...rule.dropped]) {
    const c = index.chunkOf(String(id));
    if (c >= 0 && index.type(c) === DEFINES) removedSets.add(index.refAt(c, 5));
  }
  return changes.flatMap((change): ForeignChange[] => {
    if (change.kind === 'teruggezet' || (change.kind === 'vervallen' && change.unusedKeyOfTask !== undefined)) return [change];
    if (readAsOwn.has(change.id)) return [];
    if (change.kind === 'gewijzigd' && !rule.trimmed.has(change.id)) {
      const set = index.chunkOf(String(change.id));
      if (set >= 0 && index.type(set) === 'IFCPROPERTYSET' && !removedSets.has(set)) return [];
    }
    const away = leaving.get(change.id);
    if (!away) return [change];
    const dropped = rule.dropped.has(change.id);
    if (!dropped && !rule.trimmed.has(change.id)) return [];
    const chunk = index.chunkOf(String(change.id));
    let oldBytes: Uint8Array;
    try { oldBytes = withoutReferences(bytes, index.start(chunk), index.entityStart(chunk), index.end(chunk), away, leavingAt.get(change.id)); } catch { return []; }
    return [dropped || change.kind === 'vervallen' ? { kind: 'vervallen', id: change.id, oldBytes } : { ...change, oldBytes }];
  });
}

function partArgs(args: readonly string[], related: number, guid: string, members: readonly number[]): string[] {
  const out = [...args];
  out[0] = guid;
  out[related] = formatRefs(members);
  return out;
}

/** Een multiset van ids. */
class Bag {
  readonly #m = new Map<number, number>();
  add(id: number): void { this.#m.set(id, (this.#m.get(id) ?? 0) + 1); }
  /** Haal er één weg; `true` als dat lukte. */
  take(id: number): boolean {
    const n = this.#m.get(id) ?? 0;
    if (n === 0) return false;
    this.#m.set(id, n - 1);
    return true;
  }
}

/** Het id-plan van de merge (§4.3, §4.4) en wat de merge en de bewaking ervan nodig hebben. */
interface MergeIdPlan {
  readonly plan: WriterMergeIds;
  /** sleutel van de writer → bron-#id */
  readonly keep: ReadonlyMap<string, number>;
  /** bron-#id → het domeinobject (soort en id) */
  readonly bySource: ReadonlyMap<number, { kind: string; id: string }>;
  readonly reserved: ReadonlySet<number>;
  readonly baselineHeads: ReadonlyMap<string, number>;
  /** De stukken met `IfcProject`, in bronvolgorde. */
  readonly projects: readonly number[];
  readonly appDuplicate?: { readonly retained: number; readonly duplicate: number; readonly org: number };
  readonly carriedHistories?: readonly number[];
  readonly historyChain?: readonly number[];
  readonly sharedChain?: ReadonlySet<number>;
  readonly pinnedPsets: ReadonlyMap<number, PinnedPset>;
}

interface PinnedPset {
  readonly psetKey: string;
  readonly guidKey: string;
  readonly relKey: string;
  readonly ownRel: boolean;
  readonly owner: number;
  readonly members: readonly number[];
}

function recordsChange(args: readonly string[]): boolean {
  if (args.length < 8) return false;
  const action = args[3].trim();
  return (action !== '$' && action !== '.NOCHANGE.') || args[4].trim() !== '$' || /^#\d+$/.test(args[5].trim()) || /^#\d+$/.test(args[6].trim());
}

export const idPlanScan = { taskGlobalIds: 0, hashSearches: 0 };

function highestHashNumber(bytes: Uint8Array, start: number, end: number): number {
  idPlanScan.hashSearches++;
  let max = 0;
  for (let k = bytes.indexOf(35, start); k >= 0 && k < end; k = bytes.indexOf(35, k)) {
    let v = 0;
    for (k++; k < end; k++) {
      const c = bytes[k];
      if (c >= 48 && c <= 57) { if (v <= MAX_STEP_ID) v = v * 10 + c - 48; } else if (c >= 32 && c !== 127) break;
    }
    if (v <= MAX_STEP_ID && v > max) max = v;
  }
  return max;
}

const RESOURCE_TYPES: ReadonlySet<string> = new Set(Object.keys(IFC_TO_RESOURCE_TYPE));

function carriedPinnedRels(idMap: ReadonlyMap<string, number>, pinnedPsets: MergeIdPlan['pinnedPsets']): Set<number> {
  const out = new Set<number>();
  for (const [id, pinned] of pinnedPsets) {
    if (pinned.ownRel || idMap.get(pinned.psetKey) !== id) continue;
    const rel = idMap.get(pinned.relKey);
    if (rel !== undefined) out.add(rel);
  }
  return out;
}

function isOwnerOfKind(type: string, kind: PsetOwnerKind): boolean {
  return kind === 'task' ? type === 'IFCTASK' : kind === 'calendar' ? type === 'IFCWORKCALENDAR'
    : kind === 'resource' ? RESOURCE_TYPES.has(type) : false;
}

function sameArgsExceptRefs(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let k = 0; k < a.length; k++) {
    const x = a[k].trim(), y = b[k].trim();
    if (x === y) continue;
    if (/^#\d+$/.test(x) && /^#\d+$/.test(y)) continue;
    return false;
  }
  return true;
}

const taskOfChunk = (index: StepIndex, bySource: ReadonlyMap<number, { kind: string; id: string }>) => (chunk: number): string | undefined => {
  const d = bySource.get(Number(index.id(chunk)));
  return d?.kind === 'task' ? d.id : undefined;
};

interface SourceSetMember extends KeptSetMember {
  readonly set: number;
  readonly member: number;
  readonly owner?: number;
}

interface SourceStructureMembers extends KeptStructureMembers {
  readonly members: ReadonlyMap<string, readonly SourceSetMember[]>;
}

function keptStructureMembers(index: StepIndex, cls: Pick<Classification, 'classes' | 'selection'>,
  taskOf: (chunk: number) => string | undefined): SourceStructureMembers {
  const { classes } = cls;
  const found: { setName: string; set: number; member: number; template: boolean; ownSet: boolean; task?: string; owner?: number }[] = [];
  const shared = new Set<number>();
  for (let i = 0; i < index.count; i++) {
    if (!index.isEntity(i)) continue;
    const template = index.type(i) === 'IFCPROPERTYSETTEMPLATE';
    if (!template && index.type(i) !== 'IFCPROPERTYSET') continue;
    const members = index.refsAt(i, template ? 6 : 4);
    if (members.every(m => m < 0 || classes[m] === 1)) continue;
    const setName = index.name(i) ?? '';
    if (!OWN_TEMPLATE_NAMES.includes(setName)) continue;
    const ownSet = classes[i] === 1;
    const owners = template ? [] : psetOwners(index, i);
    if (!ownSet && owners.length > 1 && owners.some(o => o >= 0 && taskOf(o) !== undefined)) shared.add(i);
    const single = ownSet && owners.length === 1 ? owners[0] : undefined;
    const task = single === undefined ? undefined : taskOf(single);
    const owner = single !== undefined && classes[single] === 1 ? { owner: Number(index.id(single)) } : {};
    for (const m of members) {
      if (m < 0 || classes[m] === 1) continue;
      found.push({ setName, set: i, member: m, template, ownSet, ...(task !== undefined ? { task } : {}), ...owner });
    }
  }
  if (found.length === 0) return { members: new Map(), sourceFieldIds: new Set(), sharedNames: new Map() };
  const definitions = structureDefinitions(index, cls.selection.registerPsets);
  const structure = namesForDefinitions(definitions);
  const sourceFieldIds = new Set(definitions.fieldDefs.flatMap(def => (typeof def.id === 'string' ? [def.id] : [])));
  const members = new Map<string, SourceSetMember[]>();
  const sharedMembers: { setName: string; name: string }[] = [];
  for (const { setName, set, member, ...rest } of found) {
    if (shared.has(set) && isOwnPsetMember(index, structure, setName, member)) {
      sharedMembers.push({ setName, name: index.name(member) ?? '' });
      continue;
    }
    let list = members.get(setName);
    if (!list) members.set(setName, list = []);
    const name = index.name(member) ?? '';
    list.push({ ...rest, name, type: index.type(member), replaceable: !structure.fields.has(name), set: Number(index.id(set)), member: Number(index.id(member)) });
  }
  return { members, sourceFieldIds, sharedNames: sharedDefinitionNames(definitions, sharedMembers) };
}

function sharedDefinitionNames({ fieldDefs, codeTypes, writtenNames }: StructureDefinitions,
  sharedMembers: readonly { readonly setName: string; readonly name: string }[]): ReadonlyMap<string, SharedDefinitionName> {
  const shared = new Map<string, SharedDefinitionName>();
  for (const [setName, defs, recorded] of [[PSET.CustomFields, fieldDefs, writtenNames?.customFieldDefs],
    [PSET.ActivityCodes, codeTypes, writtenNames?.activityCodeTypes]] as const) {
    const used = new Set(sharedMembers.flatMap(member => member.setName !== setName ? []
      : [member.name, ...(member.name.endsWith(ACTIVITY_CODE_ID_SUFFIX) ? [member.name.slice(0, -ACTIVITY_CODE_ID_SUFFIX.length)] : [])]));
    const written = recordedWrittenNames(defs, recorded);
    defs.forEach(({ id, name }, i) => {
      const own = written[i];
      if (typeof id === 'string' && own !== undefined && used.has(own) && written.lastIndexOf(own) === i) shared.set(id, { title: name, written: own });
    });
  }
  return shared;
}

function survivingStructureMembers(kept: SourceStructureMembers, rule: ForeignRuleOutcome): KeptStructureMembers {
  if (kept.members.size === 0 || (rule.gone.size === 0 && rule.dropped.size === 0)) return kept;
  const survives = (m: SourceSetMember) => !rule.dropped.has(m.set) && !rule.dropped.has(m.member) && (m.owner === undefined || !rule.gone.has(m.owner));
  return { ...kept, members: new Map([...kept.members].map(([setName, members]) => [setName, members.filter(survives)])) };
}

/** Het id-plan uit de bron en haar `stepIds` (domeinsleutel → bron-#id). */
export function mergeIdPlan(index: StepIndex, cls: { readonly classes: Uint8Array; readonly selection: Pick<Classification['selection'], 'inD' | 'workPlan' | 'liveSchedules'> },
  stepIds: Readonly<Record<string, number>>, projectCalendarId: string,
  bytes: Uint8Array, gap?: StepIdRange, detached?: IfcSource['detached']): MergeIdPlan {
  const n = index.count;
  const isP = (i: number) => cls.classes[i] === 1;
  const inD = cls.selection.inD;
  const sid = (chunk: number) => Number(index.id(chunk));
  const projects: number[] = [];
  for (let i = 0; i < n; i++) if (index.isEntity(i) && index.type(i) === 'IFCPROJECT') projects.push(i);
  const projectChunk = projects.length > 0 ? projects[0] : -1;
  const projectIsP = projectChunk >= 0 && isP(projectChunk);
  const keep = new Map<string, number>();
  const bySource = new Map<number, { kind: string; id: string }>();
  for (const [seed, stepId] of Object.entries(stepIds)) {
    const at = seed.indexOf(':');
    const kind = seed.slice(0, at);
    const id = seed.slice(at + 1);
    const key = kind === 'task' ? `task_${id}`
      : kind === 'res' ? `res_${id}`
        : kind === 'seq' ? `seq_${id}`
          : kind === 'cal' ? (id === projectCalendarId ? '_calendar' : `calendar_${id}`)
            : kind === 'proj' ? (projectIsP ? '_project' : undefined)
              : kind === 'wp' ? '_workplan'
                : kind === 'ws' ? '_worksched' : undefined;
    if (!key || bySource.has(stepId)) continue; // de eerste sleutel voor een bron-id wint
    keep.set(key, stepId);
    bySource.set(stepId, { kind, id });
  }
  let appSourceId: number | undefined;
  let appSourceChunk = -1;
  for (let i = 0; i < n; i++) {
    if (!index.isEntity(i) || index.type(i) !== 'IFCAPPLICATION' || isP(i)) continue;
    const app = index.application(i);
    if (app?.identifier !== 'OPS' || app.version !== OPS_APP_VERSION) continue;
    const org = index.refAt(i, 0);
    if (org < 0 || !index.isEntity(org) || index.type(org) !== 'IFCORGANIZATION' || isP(org)) continue;
    let retainedReference = false;
    for (let k = index.inStart(i); k < index.inEnd(i); k++) {
      const from = index.inSource(k);
      if (from >= 0 && !isP(from)) { retainedReference = true; break; }
    }
    if (!retainedReference) continue;
    appSourceId = sid(i);
    appSourceChunk = i;
    break;
  }
  let appDuplicate: { retained: number; duplicate: number; org: number } | undefined;
  if (appSourceChunk >= 0) {
    const appArgs = index.argTokens(appSourceChunk) ?? [];
    const retainedOrg = index.refAt(appSourceChunk, 0);
    const orgArgs = retainedOrg >= 0 ? index.argTokens(retainedOrg) ?? [] : [];
    let planningApp = -1;
    for (let i = 0; i < n; i++) {
      if (!index.isEntity(i) || index.type(i) !== 'IFCAPPLICATION' || !isP(i)) continue;
      if (index.application(i)?.identifier !== 'OPS') continue;
      planningApp = i;
      break;
    }
    if (planningApp >= 0) {
      const dupOrg = index.refAt(planningApp, 0);
      const sharedOrg = dupOrg === retainedOrg;
      const equivalentOrg = sharedOrg || (dupOrg >= 0 && isP(dupOrg) && index.isEntity(dupOrg)
        && index.type(dupOrg) === 'IFCORGANIZATION' && sameArgsExceptRefs(index.argTokens(dupOrg) ?? [], orgArgs));
      let onlyOwningApplicationRefs = true;
      for (let k = index.inStart(planningApp); k < index.inEnd(planningApp); k++) {
        const from = index.inSource(k);
        if (from < 0 || !index.isEntity(from) || index.type(from) !== 'IFCOWNERHISTORY' || index.inArg(k) !== 1) {
          onlyOwningApplicationRefs = false;
          break;
        }
      }
      if (equivalentOrg && onlyOwningApplicationRefs && sameArgsExceptRefs(index.argTokens(planningApp) ?? [], appArgs)) {
        appDuplicate = { retained: appSourceChunk, duplicate: planningApp, org: sharedOrg ? retainedOrg : dupOrg };
      } else {
        appSourceId = undefined;
        appSourceChunk = -1;
      }
    }
  }
  const reserved = new Set<number>();
  const detachedTargets = new Set<number>();
  for (const [key, piece] of detached?.pieces ?? []) {
    const id = piece.at ?? key;
    const at = index.chunkOf(String(id));
    if (at >= 0 && isP(at)) reserved.add(id);
    for (const ref of pieceRefs(piece.bytes)) {
      if (!piece.objects.has(ref) && !detached?.pieces.has(ref)) detachedTargets.add(ref);
    }
  }
  let maxNonP = 0;
  for (let i = 0; i < n; i++) {
    if (!isP(i)) maxNonP = Math.max(maxNonP, highestHashNumber(bytes, index.start(i), index.end(i)));
    if (!index.isEntity(i)) continue;
    if (inD[i]) reserved.add(sid(i));
  }
  const pinnedPsets = new Map<number, PinnedPset>();
  const pinnedPsetGuids = new Map<string, string>();
  const retainedPsetGuids = new Set<string>();
  let projectPartyInSettings = false;
  let contactCleared: boolean | null | undefined;
  for (let i = 0; i < n; i++) {
    if (!index.isEntity(i) || index.type(i) !== 'IFCPROPERTYSET') continue;
    const name = index.name(i) ?? '';
    const kind = PSET_OWNER_KIND_BY_NAME.get(name);
    if (kind === undefined) continue;
    for (let k = index.inStart(i); k < index.inEnd(i); k++) {
      const from = index.inSource(k);
      if (from < 0 || isP(from) || index.type(from) !== DEFINES) continue;
      const guid = index.decodedGlobalId(from);
      if (guid) retainedPsetGuids.add(guid);
    }
    if (!isP(i)) {
      const guid = index.decodedGlobalId(i);
      if (guid) retainedPsetGuids.add(guid);
      continue;
    }
    if (name === PSET.ProjectSettings && !projectPartyInSettings) {
      const props = new Map<string, string>();
      for (const m of index.refsAt(i, 4)) {
        if (m >= 0 && isP(m) && index.type(m) === 'IFCPROPERTYSINGLEVALUE') props.set(index.name(m) ?? '', index.argTokens(m)?.[2] ?? '');
      }
      projectPartyInSettings = hasProjectParty(props);
      const marker = props.get(PROP.ProjectSettings.ContactCleared);
      if (marker !== undefined) contactCleared = marker.trim() === '$' ? null : isContactCleared(marker);
    }
    let foreignRel = false;
    let ownRel = -1;
    for (let k = index.inStart(i); k < index.inEnd(i); k++) {
      const from = index.inSource(k);
      if (isP(from) && index.inArg(k) === 5 && index.type(from) === DEFINES) ownRel = from; else foreignRel = true;
    }
    if (!foreignRel && !detachedTargets.has(sid(i))) continue;
    const owner = pinnedPsetOwner(index, isP, i, projectChunk, cls.selection.liveSchedules[0] ?? -1);
    const domain = owner >= 0 ? bySource.get(sid(owner)) : undefined;
    const keys = registerPsetKeys(name, domain?.id);
    if (!keys || owner < 0) continue;
    const members = index.refsAt(i, 4).filter(isP);
    for (const m of members) reserved.add(sid(m));
    keep.set(keys.pset, sid(i));
    pinnedPsets.set(sid(i), { psetKey: keys.pset, guidKey: keys.guid, relKey: keys.rel, ownRel: ownRel >= 0, owner: sid(owner), members: members.map(sid) });
    const guid = index.decodedGlobalId(i);
    if (guid) pinnedPsetGuids.set(keys.guid, guid);
  }
  // Ook een vast id buiten D (het project als het P is) mag de reeks niet uitgeven.
  for (const id of keep.values()) reserved.add(id);
  if (appSourceId !== undefined) reserved.add(appSourceId);
  const historyChain: number[] = [];
  const workPlan = cls.selection.workPlan;
  const planHistory = workPlan < 0 ? -1 : index.refAt(workPlan, 1);
  const ownContext = (h: number): boolean => {
    if (cls.classes[h] !== 2) return false;
    const owning = index.refAt(h, 1);
    return owning >= 0 && index.application(owning)?.identifier === 'OPS';
  };
  const recordedHistory = (h: number): boolean => h >= 0 && index.isEntity(h) && index.type(h) === 'IFCOWNERHISTORY' && (isP(h) || ownContext(h))
    && (h !== planHistory || recordsChange(index.argTokens(h) ?? []));
  const carried = new Set<number>();
  if (workPlan >= 0) {
    for (let i = 0; i < n; i++) {
      if (recordedHistory(i)) carried.add(i);
    }
  }
  const carriedHistories = [...carried];
  if (isP(planHistory) && !carried.has(planHistory)
    && (detachedTargets.has(sid(planHistory)) || [...pinnedPsets.keys()].some(set => index.refAt(index.chunkOf(String(set)), 1) === planHistory))) {
    keep.set('_owner', sid(planHistory));
    reserved.add(sid(planHistory));
  }
  const seen = new Set<number>();
  for (const history of carriedHistories) {
    const replacedOwner = appDuplicate !== undefined && index.refAt(history, 1) === appDuplicate.duplicate;
    const walk = (c: number): void => {
      if (c < 0 || seen.has(c) || !index.isEntity(c) || !isP(c)) return;
      seen.add(c);
      historyChain.push(c);
      for (let k = 0; k < index.argCount(c); k++) {
        if (c === history && k === 1 && replacedOwner) continue;
        for (const t of index.refsAt(c, k)) walk(t);
      }
    };
    walk(history);
  }
  for (const c of historyChain) reserved.add(sid(c));
  const sharedChain = new Set<number>();
  const chain = new Set(historyChain);
  const plainSeen = new Set<number>();
  const plainWalk = (c: number): void => {
    if (c < 0 || plainSeen.has(c) || !index.isEntity(c) || !isP(c)) return;
    plainSeen.add(c);
    if (chain.has(c)) sharedChain.add(c);
    for (let k = 0; k < index.argCount(c); k++) for (const t of index.refsAt(c, k)) plainWalk(t);
  };
  if (carriedHistories.length > 0) {
    for (let i = 0; i < n; i++) {
      if (index.isEntity(i) && isP(i) && index.type(i) === 'IFCOWNERHISTORY' && !carried.has(i)) plainWalk(i);
    }
  }
  // De koppen van de eigen baselines (D) staan niet in `stepIds`; ze houden hun id via hun GlobalId. Een GlobalId dat
  // twee koppen delen, telt niet: dan is niet te zeggen welke kop bij welke baseline hoort.
  const baselineHeads = new Map<string, number>();
  const sharedHeadGuid = new Set<string>();
  for (let i = 0; i < n; i++) {
    if (!inD[i] || !index.isEntity(i) || index.type(i) !== 'IFCWORKSCHEDULE') continue;
    const guid = index.globalId(i);
    if (!guid || !isOwnBaselineHead(index, i)) continue;
    if (baselineHeads.has(guid)) sharedHeadGuid.add(guid);
    baselineHeads.set(guid, sid(i));
  }
  for (const guid of sharedHeadGuid) baselineHeads.delete(guid);
  const sourceTaskGlobalIds = sharedSourceTaskGlobalIds(index, stepIds);
  const plan: WriterMergeIds = {
    keep, firstId: freshRange(gap, maxNonP + 1).start, reserved, baselineHeads,
    ...(pinnedPsetGuids.size > 0 ? { pinnedPsetGuids } : {}),
    ...(retainedPsetGuids.size > 0 ? { reservedGlobalIds: retainedPsetGuids } : {}),
    ...(sourceTaskGlobalIds ? { sourceTaskGlobalIds } : {}),
    ...(projectIsP || projectChunk < 0 ? {} : { projectSourceId: sid(projectChunk) }),
    ...(appSourceId !== undefined ? { appSourceId } : {}),
    contactCleared,
    ...(projectPartyInSettings || carriedHistories.length > 0 ? { projectPartyInSettings: true } : {}),
  };
  return { plan, keep, bySource, reserved, baselineHeads, projects, pinnedPsets, ...(appDuplicate ? { appDuplicate } : {}),
    ...(carriedHistories.length > 0 ? { carriedHistories, historyChain, sharedChain } : {}) };
}

function sharedSourceTaskGlobalIds(index: StepIndex, stepIds: Readonly<Record<string, number>>): ReadonlyMap<string, string> | undefined {
  const taskGlobalIds = new Map<string, string>();
  const tasksPerGlobalId = new Map<string, number>();
  for (const [seed, stepId] of Object.entries(stepIds)) {
    if (!seed.startsWith('task:')) continue;
    idPlanScan.taskGlobalIds++;
    const chunk = index.chunkOf(String(stepId));
    const guid = chunk >= 0 && index.type(chunk) === 'IFCTASK' ? index.decodedGlobalId(chunk) : undefined;
    if (!guid) continue;
    taskGlobalIds.set(seed, guid);
    tasksPerGlobalId.set(guid, (tasksPerGlobalId.get(guid) ?? 0) + 1);
  }
  let shared: Map<string, string> | undefined;
  for (const [seed, guid] of taskGlobalIds) if (tasksPerGlobalId.get(guid)! > 1) (shared ??= new Map()).set(seed, guid);
  return shared;
}

export function mergeProjectedIdPlan(source: IfcSource, index: StepIndex, cached: import('./mergeTaskNameVerification').RenameIndex,
  calendarId: string): WriterMergeIds {
  const known = cached.projectedIds;
  return known?.stepIds === source.stepIds && known.calendarId === calendarId ? known.plan
    : mergeIdPlan(index, { classes: source.classes, selection: cached.selection }, source.stepIds, calendarId, source.bytes).plan;
}

/**
 * Schrijf het document met het vreemde deel van `source`. Zonder vreemd deel: de gewone writer (`writeIFC`), zoals nu.
 * Gooit `MergeNeedsPhase2Error` als het niet veilig kan zonder fase 2; dan is er niets geschreven. Async (fixronde 4,
 * BLOKKEERT 3): de verliesbewaking leest de bron met dezelfde ingang als het openen (`readIFCWithXerReconstruction`), ook
 * bij een compact XER-bronarchief.
 */
/** Alleen voor foutnabootsing: ontvangt de al heropende, bevroren planning. Kan de vaste
 * adapter niet vervangen; identiteit, mutatie en afwijkende uitkomsten worden geweigerd.
 */
type OpenMergePlanning = (planning: WriteIFCInput, side: 'uitvoer' | 'domein') => Promise<WriteIFCInput>;
type MergeProbe = OpenMergePlanning | { readonly onShown: (shown: WriteIFCInput) => void };

export interface MergeWriteOptions {
  readonly checkRename: true;
  readonly verifiedRename?: (prepared: PreparedIfcWrite, index: StepIndex, classification: Classification) => void;
}

export async function writeIfcMerge(input: WriteIFCInput, source: IfcSource, probe?: OpenMergePlanning): Promise<Uint8Array> {
  return (await prepareIfcWrite(input, source, probe)).bytes;
}

/** De ene schrijfingang: gecontroleerde uitvoer in één buffer, digest en bronmetadata van de geschreven versie (§4.8).
 *  `observe`, alleen voor proeven: wat (c) bij deze opslag doet met de slots die (b) terugzette, precies zoals de opslag het
 *  aan (c) geeft. */
export async function prepareIfcWrite(input: WriteIFCInput, source: IfcSource, probe?: MergeProbe,
  observe?: (restored: OwnOutputCheck) => void, options?: MergeWriteOptions): Promise<PreparedIfcWrite> {
  try {
    return await prepareIfcWriteIn(input, source, probe, observe, options);
  } catch (error) {
    const gap = error instanceof MergeNeedsPhase2Error && error.cases.length > 0 && error.cases.every(c => c.kind === 'id-te-groot')
      ? freeStepIdGap(source) : undefined;
    if (!gap) throw error;
    return prepareIfcWriteIn(input, source, probe, observe, options, gap);
  }
}

const timeKeyOf = (id: string, field: string) => `task:${id}#time.${field}`;

function sourceWithEdits(input: WriteIFCInput, opened: WriteIFCInput, pristine: ImportResult, written: ReadonlySet<string>) {
  const kept = <V>(now: V, shown: V, read: V): V => (sameValue(now, shown) ? read : now);
  const shownTasks = firstById(opened.tasks), readTasks = firstById(pristine.tasks);
  const tasks = input.tasks.flatMap(task => {
    const shown = shownTasks.get(task.id), read = readTasks.get(task.id);
    if (!shown || !read) return [];
    const time = { ...read.time } as Record<string, unknown>;
    for (const [field, value] of Object.entries(task.time)) {
      if (written.has(timeKeyOf(task.id, field))) time[field] = value;
      else time[field] = kept<unknown>(value, shown.time[field as keyof Task['time']], time[field]);
    }
    return [{ ...task, time: time as unknown as Task['time'] }];
  });
  const calendarIn = (planning: ImportResult | WriteIFCInput, task: Task | undefined) =>
    resolveCalendar(task?.calendarId, planning.resourceCalendars ?? [], planning.calendar);
  return {
    tasks, startDate: kept(input.project.startDate, opened.project.startDate, pristine.project.startDate),
    calendarOf: (task: Task) => kept(calendarIn(input, task), calendarIn(opened, shownTasks.get(task.id)), calendarIn(pristine, readTasks.get(task.id))),
  };
}

function opensAs(task: Task, field: 'scheduleStart' | 'scheduleFinish', calendar: WorkCalendar, read: string | undefined): boolean {
  const value = task.time[field];
  if (value === read) return true;
  if (field === 'scheduleFinish') return false;
  return dayStartInstant(task.time.durationType === 'ELAPSEDTIME' ? ELAPSED_CLOCK : blocksClock(calendar), value) === read;
}

function emptyDatesThatWouldMove(input: WriteIFCInput, opened: WriteIFCInput, pristine: ImportResult, edited: ReadonlySet<string>): ReadonlySet<string> {
  const readTasks = firstById(pristine.tasks), written = new Set<string>();
  const staysEmpty = (id: string, field: 'scheduleStart' | 'scheduleFinish') => {
    const present = ownValue(pristine.recordedFields, id), key = timeKeyOf(id, field);
    return present !== undefined && !present.includes(field) && !edited.has(key) && !written.has(key);
  };
  for (;;) {
    const missing = emptyMissingScheduleDates();
    for (const { id } of input.tasks) {
      if (staysEmpty(id, 'scheduleStart')) missing.start.add(id);
      if (staysEmpty(id, 'scheduleFinish')) missing.finish.add(id);
    }
    if (missing.start.size + missing.finish.size === 0) return written;
    const source = sourceWithEdits(input, opened, pristine, written);
    resolveMissingScheduleDates(source.tasks, missing, source.startDate, source.calendarOf);
    const moved = (field: 'scheduleStart' | 'scheduleFinish', ids: ReadonlySet<string>) => source.tasks
      .filter(task => ids.has(task.id) && !opensAs(task, field, source.calendarOf(task), readTasks.get(task.id)?.time[field])).map(task => timeKeyOf(task.id, field));
    const found = [...moved('scheduleStart', missing.start), ...moved('scheduleFinish', missing.finish)];
    if (found.length === 0) return written;
    for (const key of found) written.add(key);
  }
}

function hasTimeInSource(index: StepIndex, stepIds: Readonly<Record<string, number>>, taskId: string): boolean {
  const step = ownValue(stepIds, `task:${taskId}`);
  if (step === undefined) return false;
  const task = index.chunkOf(String(step)), time = index.refAt(task, taskSlots({ length: index.argCount(task) }).taskTime);
  return time >= 0 && index.type(time) === 'IFCTASKTIME';
}

function changedSourceFields(input: WriteIFCInput, opened: WriteIFCInput | undefined, pristine: ImportResult): ReadonlySet<string> {
  const edited = changedScopes(input, opened ?? pristine).keys;
  if (!pristine.recordedFields) return edited;
  const changed = new Set([...edited, ...(opened ? emptyDatesThatWouldMove(input, opened, pristine, edited) : [])]);
  for (const task of input.tasks) {
    const key = `task:${task.id}#time`;
    if (!edited.has(key)) continue;
    const present = pristine.recordedFields[task.id];
    if (!present) continue;
    for (const [field, fallback] of COMPUTED_DATE_FALLBACKS) {
      if (!present.includes(field) && edited.has(`${key}.${fallback}`) && task.time[field] !== task.time[fallback]) changed.add(`${key}.${field}`);
    }
  }
  return changed;
}

function withContact(input: WriteIFCInput, contact: ProjectContact | undefined): WriteIFCInput {
  if (sameContact(input.project.contact, contact)) return input;
  return freeze({ ...input, project: { ...input.project, contact: freeze(normalizeContact(contact), true) } });
}

function withFileContact(input: WriteIFCInput, source: IfcSource, plan: OrganizationContactPlan): { input: WriteIFCInput; source: IfcSource } {
  const opened = source.opened && withContact(source.opened, plan.opened);
  return { input: withContact(input, plan.written), source: opened === source.opened ? source : { ...source, opened } };
}

async function contactPlanOf(index: StepIndex, cls: Classification, source: IfcSource, input: WriteIFCInput,
  read: () => Promise<ImportResult>): Promise<OrganizationContactPlan> {
  const isOwn = (chunk: number) => cls.classes[chunk] === 1, opened = source.opened?.project;
  const plan = organizationContactPlan(index, isOwn, opened, input.project);
  return plan.hasClearedFirstEntry ? organizationContactPlan(index, isOwn, opened, input.project, (await read()).project) : plan;
}

async function prepareIfcWriteIn(input: WriteIFCInput, source: IfcSource, probe: MergeProbe | undefined,
  observe: ((restored: OwnOutputCheck) => void) | undefined, options: MergeWriteOptions | undefined, gap?: StepIdRange): Promise<PreparedIfcWrite> {
  input = freeze(structuredClone(input), true);
  if (!source.foreign) {
    const written = writeIFCWithChoices(input);
    const bytes = new TextEncoder().encode(written.content);
    const index = scanForeignStep(bytes);
    const scan = foreignScanFrom(index, classify(index), bytes);
    // Elk stuk is hier door de gewone writer geschreven; de scan geeft alleen grenzen/ids.
    const classes = Uint8Array.from(scan.chunkIds, id => id < 0 ? 0 : 1);
    // De gewone writer blijft ongemoeid. Deze bestaande ingang levert met een leeg id-plan
    // dezelfde nummering vanaf 1 en de sessiekaart, zonder nieuwe indeling tot eigenaar te maken.
    const metadata = writeIfcMergeLines(input, { firstId: 1, keep: new Map(), reserved: new Set(), baselineHeads: new Map() });
    const next = await writtenSource(input, bytes, index, scan, writerStepIds(input, metadata.idMap), classes, []);
    return { bytes, sha256: next.sha256, source: next, literalCalendarIds: written.literalCalendarIds };
  }
  const rename = options;
  const index = scanForeignStep(source.bytes);
  const cls = classify(index);
  index.cachePlanningArgs(cls.classes);
  assertSameSource(index, cls, source);
  let sourceScan: ForeignScanResult | undefined, sourceReading: ReturnType<typeof pristineFromScan> | undefined;
  const scanSource = () => sourceScan ??= foreignScanFrom(index, cls, source.bytes);
  const readSource = () => sourceReading ??= pristineFromScan(scanSource(), source.bytes, (source.opened ?? input).project);
  const contact = await contactPlanOf(index, cls, source, input, readSource);
  const openedSource = source, inputContact = input.project.contact;
  ({ input, source } = withFileContact(input, source, contact));
  // Stuk 1: de canon is dezelfde maat als de verliesbewaking. Ook teruggedraaide bewerkingen
  // mogen de bron letterlijk teruggeven; dit staat vóór herkomst-/project-/verstopt-stukregels.
  if (source.opened && sameWrittenPlanning(input, source.opened) && !boundRowsChanged(index, cls, source.stepIds, source.opened, input)) {
    await checkedBytes(source.bytes, input, source, index, cls, source.opened, probe);
    return { bytes: source.bytes, sha256: source.sha256,
      source: sameContact(input.project.contact, inputContact) ? openedSource : { ...openedSource, opened: withContact(input, inputContact) },
      literalCalendarIds: input.ifcLiteralCalendarIds ?? [] };
  }

  // Eén schrijfklok voor O0, O1 en de uitvoercontrole (c): die herschrijft de herlezing met dezelfde klok.
  const writtenAt = new Date();
  const cases: MergePhase2Case[] = [];
  const caseAt = (kind: MergePhase2Kind, chunk: number, detail: string, diff?: LossDiff) => {
    const field = diff ? (({ chunk: _, ...rest }) => rest)(diff) : undefined;
    cases.push({ kind, ...(chunk >= 0 ? { sourceId: Number(index.id(chunk)) } : {}), detail, ...(field ? { field } : {}) });
  };
  const n = index.count;
  const isP = (i: number) => cls.classes[i] === 1;
  const inD = cls.selection.inD;
  const sid = (chunk: number) => Number(index.id(chunk));
  const label = (chunk: number) => `${index.type(chunk)} #${index.id(chunk)}`;

  // ── 1. Wat de bron zelf al uitsluit ──
  const sourceSlots = source.sourceSlots;
  const carried = (i: number) => sourceSlots?.has(sid(i)) === true && (inD[i] === 1 || CARRIED_RELATIONS.has(index.type(i)));
  for (const i of cls.foreignOrigin) {
    if (!carried(i)) caseAt('vreemde-herkomst', i, `${label(i)} heeft de owner history van een ander programma`);
  }
  const sharedHelpers = new Set<number>();
  for (const [, piece] of sourceSlots ?? []) {
    const table = slotTableNamed(piece.table);
    if (!table) continue;
    table.slots.forEach((slot, k) => {
      for (const ref of writerReferences(table, k, piece.slots.get(slot.key))) {
        const t = index.chunkOf(String(ref));
        if (t < 0 || !isP(t) || sharedHelpers.has(t)) continue;
        const referrers = new Set<number>();
        for (let j = index.inStart(t); j < index.inEnd(t); j++) if (index.inSource(j) >= 0) referrers.add(index.inSource(j));
        if (referrers.size < 2) continue;
        sharedHelpers.add(t);
        caseAt('niet-eenduidig', t, `${label(t)} is gedeeld door ${[...referrers].map(label).join(' en ')}, en de writer schrijft voor elke verwijzer een eigen ${index.type(t)}`);
      }
    });
  }
  const ids = mergeIdPlan(index, cls, source.stepIds, input.calendar.id, source.bytes, gap, source.detached);
  const { keep, bySource, reserved, baselineHeads, projects } = ids;
  const sourceStructureMembers = keptStructureMembers(index, cls, taskOfChunk(index, bySource));
  const plan: WriterMergeIds = {
    ...ids.plan,
    unusedAssignmentKeys: unusedKeysForWriter(source, index),
    foreignAssignmentKeyNames: foreignAssignmentKeyNamesForWriter(source, index),
    keptAddresses: contact.keptInSource,
    keptStructureMembers: sourceStructureMembers,
  };
  if (projects.length > 1) caseAt('meer-projecten', projects[1], `${projects.length} keer IfcProject`);
  const gone = goneStepIds(source.stepIds, input);
  const references = gone.size > 0 ? source.foreignReferences ?? foreignReferences(index, cls.classes, source.bytes, cls.selection.inD)
    : emptyForeignReferences();
  const rule = applyForeignRule(references, gone, source.unusedKeys);
  const projectSettings: number[] = [];
  // Een verstopt stuk vóór een P-stuk (#886): het commentaar ervóór gaat met het P-stuk weg.
  for (let i = 0; i < n; i++) {
    if (!index.isEntity(i) || !isP(i)) continue;
    if (index.type(i) === 'IFCPROPERTYSET' && index.name(i) === PSET.ProjectSettings) projectSettings.push(i);
    const hidden = highestHashNumber(source.bytes, index.start(i), index.entityStart(i));
    if (hidden > 0) {
      caseAt('verstopt-stuk', i, `vóór ${label(i)} staat buiten de tokens een # met een getal (#${hidden}); daar kan volgens de norm een stuk staan,`
        + ' en dat schrijft de merge niet terug');
    }
  }
  // Een duur, datum-tijd of tijd in een P-stuk die de lezer deels of anders leest: de planner ziet dan een andere waarde dan
  // het bestand bewaart, en (b) zou de bron vasthouden. De tekst is die van de lezer, na de STEP-decodering
  // (`durationTexts`, `dateTimeTexts`). De fixes komen in de lezer zelf (besluiten van Trias, 10 november 2026); tot dan
  // weigert de merge.
  for (let i = 0; i < n; i++) {
    if (!index.isEntity(i) || !isP(i)) continue;
    // De duur: alleen een vorm van de lijst (`durationForms.ts`) mag blijven; al het andere weigert (fixronde 6).
    for (const { text, slot } of durationTexts(index, i)) {
      if (durationForm(text, slot)) continue;
      caseAt('duur-deels-gelezen', i, `${label(i)}: ${DURATION_SLOT_LABEL[slot]} '${text}' staat niet op de lijst van vormen die de lezer`
        + ` exact leest.`);
    }
    for (const { text, kind, oldClock } of dateTimeTexts(index, i)) {
      const part = partialDateTime(text, kind, oldClock);
      const what = kind === 'tijd' ? 'de tijd' : kind === 'datum' ? 'de datum' : 'de datum-tijd';
      if (part === 'zone') {
        caseAt('tijd-deels-gelezen', i, `${label(i)}: ${what} '${text}' heeft een tijdzone; de lezer leest alleen de kloktijd`);
      } else if (part === 'vorm' && kind === 'datum') {
        caseAt('tijd-deels-gelezen', i, `${label(i)}: ${what} '${text}' is geen datum in de vorm JJJJ-MM-DD; de lezer neemt de eerste tien tekens`);
      } else if (part === 'vorm') {
        caseAt('tijd-deels-gelezen', i, `${label(i)}: ${what} '${text}' heeft geen vorm die de lezer kent; hij leest haar anders`);
      }
    }
  }

  // Een al geweigerde bronklok mag niet alsnog door normalisatie in de writer
  // een andere, ongeclassificeerde precisiefout veroorzaken.
  if (cases.some(c => c.kind === 'tijd-deels-gelezen')) throw new MergeNeedsPhase2Error(cases);

  // ── 2–6. De regels van de writer voor een domein, met de bewaarde en gemengde relaties en de vreemde leden. De merge
  // doet dit voor het bewerkte domein (O1) en voor het domein zoals de lezer het las (O0, de verliesbewaking). ──
  const keptD = new Set(keep.values());
  const emptyOwn = emptyOwnPsets(index, cls.classes);
  function buildLines(input: WriteIFCInput, caseAt: (kind: MergePhase2Kind, chunk: number, detail: string) => void, rule: ForeignRuleOutcome,
    departures: Departures, before?: ReadonlyMap<number, WrittenPiece>, changed: ReadonlySet<string> = new Set(), clashedAtOpening?: ReadonlySet<number>) {
    // ── 2. Het domein ──
    const comparison = planningIdentityInput(input);
    const sourceIds = planningIdentities(source.opened ?? pristine);
    const resourceId = (id: string) => sourceIds.resource.get(id) ?? id;
    const calendarId = (id: string) => sourceIds.calendar.get(id) ?? id;
    const tasks = new Map(comparison.tasks.map(t => [t.id, t]));
    const resources = new Map(comparison.resources.map(r => [r.id, r]));

    // ── 3. De writer ──
    // Wat de planner niet wijzigde, in de vorm van de bron (fixronde 7, `SourceTaskTime`).
    const keptMembers = survivingStructureMembers(sourceStructureMembers, rule);
    const current = { ...plan, keptStructureMembers: keptMembers, ...(before ? { keptAddresses: contact.keptInOutput } : {}) };
    const formPlan = sourceFormPlan(splitEditedSets(index, current, ids.pinnedPsets, departures), pristine, input, index, source.stepIds);
    const clearContact = before && projectHasAddresses && !ids.appDuplicate && pristine.project.contact && !normalizeContact(input.project.contact);
    const written = writeIfcMergeLines(withOrphanRowGuids(input, rowGuid), clearContact ? { ...formPlan, contactCleared: true } : formPlan, writtenAt);
    const lines = written.lines.map(parseLine);
    const newIds = () => freshIds(freshRange(gap, plan.firstId), lines.map(line => line.id), reserved);
    const writerLines = !before && source.opened ? lines.map(({ id, type, args }) => ({ id, type, args })) : undefined;
    const byId = new Map<number, OwnLine>();
    for (const line of lines) {
      if (byId.has(line.id)) throw new Error(`mergeWriter: de writer gaf #${line.id} twee keer uit`);
      byId.set(line.id, line);
    }
    const leaving = new Map<number, Set<number>>(), leavingAt = new Map<number, ReadonlyMap<number, ReadonlySet<number>>>();
    const leave = (r: number, away: readonly number[], awayAt?: ReadonlyMap<number, ReadonlySet<number>>) => {
      if (awayAt) leavingAt.set(sid(r), awayAt);
      if (away.length === 0 && !awayAt) return;
      let set = leaving.get(sid(r));
      if (!set) leaving.set(sid(r), set = new Set());
      for (const m of away) set.add(sid(m));
    };
    const carriedPinned = new Set<number>();
    const releasedPinned = new Map<number, number>();
    const pinnedEmpty = new Map<number, number>();
    for (const group of emptyOwn) {
      if (!group.onlyEmpty || group.rels.length !== 1) continue;
      const pin = ids.pinnedPsets.get(sid(group.pset));
      if (pin?.ownRel && !written.idMap.has(pin.psetKey) && byId.has(pin.owner) && !rule.gone.has(pin.owner)) {
        pinnedEmpty.set(group.pset, index.chunkOf(String(pin.owner)));
      }
    }
    for (const [id, pinned] of ids.pinnedPsets) {
      const set = index.chunkOf(String(id));
      if (written.idMap.get(pinned.psetKey) !== id && !byId.has(id) && !pinnedEmpty.has(set)) releasedPinned.set(set, index.chunkOf(String(pinned.owner)));
    }
    const release = releaseOfSets(index, releasedPinned, isP, from => {
      if (rule.dropped.has(sid(from))) return undefined;
      const lost = rule.trimmed.get(sid(from));
      return index.refsAt(from, 4).filter(x => x >= 0 && !lost?.has(sid(x)));
    });
    for (const [set, relation] of release.unsplittable) {
      caseAt('gemengde-relatie', relation, `${label(relation)} koppelt ${label(set)} en andere psets aan de eigenaar en`
        + ' aan andere objecten; de pset kan er niet uit zonder een koppeling van een ander te verliezen');
    }
    for (const [from, away] of release.leave) leave(from, away);
    const removedTaskSets = new Map<number, number>();
    const extraPsets = new Map<string, { owner: number; pset: number; rel: number; members: number[] }>();
    for (const [set, owner] of releasedPinned) {
      const id = sid(set), pinned = ids.pinnedPsets.get(id)!;
      if (release.unsplittable.has(set)) continue;
      if (!release.carried.has(set)) {
        if (!pinned.ownRel || index.type(owner) !== 'IFCTASK') continue;
        const rel = ownRelationOf(index, set, owner, isP);
        if (rel < 0) continue;
        if (rule.gone.has(pinned.owner)) {
          removedTaskSets.set(set, rel);
          continue;
        }
        if (written.idMap.has(pinned.psetKey)) continue;
        const name = index.name(set) ?? '';
        const cleared = clearedTaskProperty(index, name, pinned);
        if (!cleared || byId.has(cleared.id)) continue;
        lines.push(cleared);
        byId.set(cleared.id, cleared);
        extraPsets.set(`${pinned.owner}|${name}`, { owner: pinned.owner, pset: set, rel, members: [cleared.id] });
        continue;
      }
      const tokens = index.argTokens(set);
      const memberTokens = pinned.members.map(m => {
        const c = index.chunkOf(String(m));
        for (let k = index.outStart(c); k < index.outEnd(c); k++) if (isP(index.outTarget(k))) return undefined;
        return byId.has(m) ? undefined : index.argTokens(c);
      });
      const history = index.refAt(set, 1);
      if (!tokens || tokens.length !== 5 || memberTokens.some(t => t === undefined)) continue;
      if (isP(history) && written.idMap.get('_owner') !== sid(history) && !ids.carriedHistories?.includes(history)) continue;
      const carriedLines = [
        ...pinned.members.map((m, k) => parseLine(`#${m}=${index.type(index.chunkOf(String(m)))}(${memberTokens[k]!.join(',')});`)),
        parseLine(`#${id}=IFCPROPERTYSET(${tokens.join(',')});`),
      ];
      for (const line of carriedLines) { lines.push(line); byId.set(line.id, line); }
      carriedPinned.add(id);
    }
    const outIdOf = (key: string) => written.idMap.get(key);
    const scheduleOut = outIdOf('_worksched');

    /** De baseline-koppen die met hun bron-id in de uitvoer staan (`baselineHeads`). */
    const keptHeads = new Set<number>();
    for (const [key, id] of written.idMap) if (key.startsWith('_baseline_ws_') && reserved.has(id)) keptHeads.add(id);

    const raw = new Map<number, WrittenPiece>();
    const chosen: Pick<SlotEdit, 'id' | 'arg' | 'token'>[] = [];
    const released: number[] = [];
    const carried = (id: number) => isP(index.chunkOf(String(id)));
    const fromSource = (line: OwnLine, piece: SourcePieceSlots, prior: readonly string[] | undefined,
      object: string | undefined)
      : readonly string[] | undefined => {
      const table = slotTableOf(line.type, line.args);
      if (!table || table.naam !== piece.table || line.args.length !== table.slots.length) return undefined;
      if (before && prior?.length !== line.args.length) return undefined;
      const writtenArgs = line.args, type = line.type;
      line.type = sourceEntity(table, piece, line.type);
      setArgs(line, sourceSlotArgs(table, piece, writtenArgs, prior,
        k => (object === undefined ? false : slotFieldChanged(type, k, object, changed, input, formPlan.sourceDayLagIds) || (slotHasFields(type, k) ? false : undefined)), carried));
      line.args.forEach((token, arg) => {
        if (token === writtenArgs[arg]) return;
        chosen.push({ id: line.id, arg, token });
        if (keepsTarget(table, arg, token, carried)) pushAll(released, refsOutsideText(writtenArgs[arg]));
      });
      return writtenArgs;
    };
    for (const line of lines) {
      const piece = sourceSlots && (keptD.has(line.id) || keptHeads.has(line.id)) ? sourceSlots.get(line.id) : undefined;
      if (!piece || line.drop) continue;
      const prior = before?.get(line.id);
      const owner = OWNED_BY_TABLE.get(piece.table);
      const ownedRef = owner && piece.owned ? refOf(line.args[slotTableNamed(piece.table)!.slots.findIndex(slot => slot.key === owner.slot)]) : -1;
      const d = bySource.get(line.id);
      const object = !before ? undefined : d ? `${d.kind}:${d.id}` : '';
      const args = fromSource(line, piece, prior?.args, object);
      if (!args) continue;
      const ownedLine = byId.get(ownedRef);
      const owned = ownedLine && !ownedLine.drop
        ? fromSource(ownedLine, piece.owned!, prior?.owned, object) : undefined;
      if (!before) raw.set(line.id, { args, ...(owned ? { owned } : {}) });
    }
    dropReleased(lines, byId, released, reserved);

    // ── 4. Bewaarde en gemengde relaties ──
    /** Leden die in geen eigen relatie van dit type mogen staan (SET [0:1]). */
    const noOwnRel = new Map<string, Set<number>>([[NESTS, new Set()], [AGGREGATES, new Set()], [DECLARES, new Set()]]);
    /** Per `type|relating`: leden die de writer weglaat omdat een ongewijzigde gemengde relatie ze al heeft. */
    const mixedMembers = new Map<string, Bag>();
    const ownSkips = new Map<number, ReadonlyMap<number, ReadonlySet<number>>>();
    const bagFor = (type: string, relating: number) => {
      const key = `${type}|${relating}`;
      let bag = mixedMembers.get(key);
      if (!bag) mixedMembers.set(key, bag = new Bag());
      return bag;
    };
    /** D-taken in een relatie van een ander werkschema (niet D). */
    const otherScheduleTasks = new Set<number>();
    const domainOf = (chunk: number) => bySource.get(sid(chunk));

    for (let r = 0; r < n; r++) {
      if (!index.isEntity(r) || isP(r) || rule.dropped.has(sid(r))) continue;
      const type = index.type(r);
      const pos = relArgs(type);
      if (!pos) continue;
      const relating = index.refAt(r, pos.relating);
      const members = index.refsAt(r, pos.related).filter(x => x >= 0 && inD[x] && !rule.gone.has(sid(x)));
      if (members.length === 0) continue;
      if (relating >= 0 && inD[relating]) {
        mixedRelation(r, type, relating, members);
        continue;
      }
      // Bewaarde relatie met een relating buiten D: haar D-leden houden hun plek.
      const relatingIsSchedule = relating >= 0 && index.type(relating) === 'IFCWORKSCHEDULE';
      const departure = departures(r);
      for (const m of members) {
        if ('leave' in departure && departure.leave.has(sid(m))) { leave(r, [m]); continue; }
        if (SINGLE_MEMBERSHIP.has(type)) noOwnRel.get(type)!.add(sid(m));
        if ((type === NESTS || type === CONTROL) && relatingIsSchedule && index.type(m) === 'IFCTASK') otherScheduleTasks.add(sid(m));
      }
    }

    function mixedRelation(r: number, type: string, relating: number, members: number[]): void {
      const bag = bagFor(type, sid(relating));
      // Een lid dat niet meer bestaat (of dat de planning niet kent): dat meldt de controle op verwijzingen (stap 7).
      const missing = members.some(m => (!domainOf(m) && !keptHeads.has(sid(m))) || (domainOf(m)?.kind === 'task' ? !tasks.has(domainOf(m)!.id)
        : domainOf(m)?.kind === 'res' ? !resources.has(resourceId(domainOf(m)!.id)) : false));
      if (missing) return;
      const departure = departures(r);
      if ('unknown' in departure) {
        caseAt('gemengde-relatie', r, `${label(r)} met relating ${label(relating)}: ${departure.unknown}`);
        return;
      }
      const away = members.filter(m => departure.leave.has(sid(m)));
      for (const m of members) if (!away.includes(m)) bag.add(sid(m));
      if (type === PROCESS && departure.ownSkip) ownSkips.set(sid(relating), departure.ownSkip);
      leave(r, away, departure.leaveAt);
    }

    // De taken die niet aan het D-schema mogen: zelf of via een voorouder in een relatie van een ander werkschema.
    const notInSchedule = new Set<number>();
    for (const t of input.tasks) {
      for (let cur: typeof t | undefined = t, guard = 0; cur && guard < 10000; cur = cur.parentId ? tasks.get(cur.parentId) : undefined, guard++) {
        const kept = keep.get(`task_${cur.id}`);
        if (kept !== undefined && otherScheduleTasks.has(kept)) {
          const out = outIdOf(`task_${t.id}`);
          if (out !== undefined) notInSchedule.add(out);
          break;
        }
      }
    }

    const parted = new Map<OwnLine, OwnLine[]>();
    for (const line of lines) {
      const pos = relArgs(line.type);
      if (!pos) continue;
      const relating = refOf(line.args[pos.relating]);
      const before = refList(line.args[pos.related]);
      const task = line.type === PROCESS ? bySource.get(relating) : undefined;
      const parts = task?.kind === 'task' ? departures.ownParts(task.id) : undefined;
      const bag = mixedMembers.get(`${line.type}|${relating}`);
      const banned = noOwnRel.get(line.type);
      const scheduleRel = relating === scheduleOut && (line.type === NESTS || line.type === CONTROL);
      const skip = line.type === PROCESS ? ownSkips.get(relating) : undefined;
      const seen = new Map<number, number>();
      const held = (m: number) => {
        if (!skip) return bag?.take(m) ?? false;
        const rank = seen.get(m) ?? 0;
        seen.set(m, rank + 1);
        return skip.get(m)?.has(rank) ?? false;
      };
      const after = before.filter(m => !(banned?.has(m)) && !held(m) && !(scheduleRel && notInSchedule.has(m)));
      if (parts && parts.reduce((n, part) => n + part.count, 0) === after.length) {
        let from = 0;
        const pieces = parts.map((part) => { const members = after.slice(from, from += part.count); return partArgs(line.args, pos.related, part.guid, members); });
        parted.set(line, pieces.slice(1).map(args => ({ id: 0, type: line.type, args, text: '', drop: false })));
        setArgs(line, pieces[0]);
        continue;
      }
      if (after.length === before.length) continue;
      if (after.length === 0) line.drop = true;
      else {
        const args = [...line.args];
        args[pos.related] = formatRefs(after);
        setArgs(line, args);
      }
    }

    if (parted.size > 0) {
      const nextId = newIds();
      const ordered: OwnLine[] = [];
      for (const line of lines) {
        ordered.push(line);
        for (const part of parted.get(line) ?? []) {
          const added: OwnLine = { ...part, id: nextId() };
          setArgs(added, added.args);
          byId.set(added.id, added);
          ordered.push(added);
        }
      }
      lines.length = 0;
      for (const line of ordered) lines.push(line);
    }

    const origin = assignmentOrigin(index, bySource, input, source.opened);
    if (sourceSlots) foreignRelations(sourceSlots);
    function foreignRelations(slots: NonNullable<IfcSource['sourceSlots']>): void {
      const byRelating = new Map<string, { type: string; relating: number; rels: number[] }>();
      for (const r of cls.foreignOrigin) {
        const type = index.type(r);
        if (inD[r] || !cls.inR[r] || !CARRIED_RELATIONS.has(type) || !slots.has(sid(r))) continue;
        const relating = index.refAt(r, relationRoles(type)!.relating);
        const key = `${type}|${relating}`;
        const group = byRelating.get(key);
        if (group) group.rels.push(r); else byRelating.set(key, { type, relating, rels: [r] });
      }
      if (byRelating.size === 0) return;
      const outOf = (chunk: number) => (chunk >= 0 && byId.get(sid(chunk))?.drop === false ? sid(chunk) : undefined);
      const ownRels = new Map<string, OwnLine[]>();
      for (const line of lines) {
        const roles = CARRIED_RELATIONS.has(line.type) ? relationRoles(line.type) : undefined;
        if (!roles || line.drop) continue;
        const key = `${line.type}|${refOf(line.args[roles.relating])}`;
        const list = ownRels.get(key);
        if (list) list.push(line); else ownRels.set(key, [line]);
      }
      const ownCalendar = (chunk: number): string | undefined | null => {
        const d = domainOf(chunk);
        if (d?.kind === 'task') return tasks.has(d.id) ? tasks.get(d.id)!.calendarId : null;
        if (d?.kind === 'res') return resources.has(resourceId(d.id)) ? resources.get(resourceId(d.id))!.calendarId : null;
        return null;
      };
      const nextId = newIds();
      const inserted = new Map<OwnLine | undefined, OwnLine[]>();
      for (const { type, relating, rels } of byRelating.values()) {
        const relatingOut = outOf(relating);
        if (relatingOut === undefined) continue;
        const roles = relationRoles(type)!;
        const own = ownRels.get(`${type}|${relatingOut}`) ?? [];
        const ownMembers = own.flatMap(line => refList(line.args[roles.related]));
        const pool = new Bag();
        for (const m of ownMembers) pool.add(m);
        const relatingCal = domainOf(relating);
        const projectCalendar = type === CONTROL && relatingCal?.kind === 'cal' && calendarId(relatingCal.id) === input.calendar.id;
        const fromPool = new Bag();
        const take = (m: number): number | undefined => {
          const id = outOf(m);
          if (id === undefined) return undefined;
          if (pool.take(id)) { fromPool.add(id); return id; }
          const cal = projectCalendar ? ownCalendar(m) : null;
          return cal !== null && (!cal || cal === input.calendar.id) ? id : undefined;
        };
        const task = domainOf(relating);
        if (before && type === PROCESS && task?.kind === 'task') {
          for (const r of rels) {
            for (const m of index.refsAt(r, roles.related)) {
              const resource = m >= 0 ? domainOf(m) : undefined;
              if (resource?.kind !== 'res' || !origin.unclear(task.id, resource.id)) continue;
              caseAt('niet-eenduidig', r, `${label(r)}: ${label(m)} staat bij ${label(relating)} in meer dan één toewijzing, en welke de planner wijzigde, is niet vast te stellen`);
            }
          }
        }
        const nestsFollowParent = type === NESTS && rels.length === 1;
        if (nestsFollowParent) for (const m of ownMembers) fromPool.add(m);
        const taken = nestsFollowParent ? [ownMembers]
          : rels.map(r => index.refsAt(r, roles.related).map(take).filter((id): id is number => id !== undefined));
        const guids = new Set(rels.map(r => index.argTokens(r)?.[0]?.trim()));
        const sameGuid = (line: OwnLine) => guids.has(line.args[0]?.trim());
        for (const line of [...own.filter(sameGuid), ...own.filter(line => !sameGuid(line))]) {
          const members = refList(line.args[roles.related]);
          const after = members.filter(m => !fromPool.take(m));
          if (after.length === members.length) continue;
          if (after.length === 0) line.drop = true;
          else {
            const args = [...line.args];
            args[roles.related] = formatRefs(after);
            setArgs(line, args);
          }
        }
        rels.forEach((r, i) => {
          const piece = slots.get(sid(r))!;
          const table = slotTableNamed(piece.table);
          if (!table || taken[i].length === 0) return;
          const hasWrittenArgs = own[0]?.args.length === table.slots.length;
          const writtenArgs = hasWrittenArgs ? [...own[0].args] : table.slots.map(slot => piece.slots.get(slot.key) ?? '$');
          writtenArgs[roles.relating] = `#${relatingOut}`;
          writtenArgs[roles.related] = formatRefs(taken[i]);
          const line: OwnLine = { id: nextId(), type: sourceEntity(table, piece, type), args: hasWrittenArgs ? writtenArgs : [], text: '', drop: false };
          setArgs(line, sourceSlotArgs(table, piece, writtenArgs));
          byId.set(line.id, line);
          const anchor = own.find(o => o.args[0]?.trim() === index.argTokens(r)?.[0]?.trim()) ?? own[0];
          const list = inserted.get(anchor);
          if (list) list.push(line); else inserted.set(anchor, [line]);
        });
      }
      if (inserted.size === 0) return;
      const ordered: OwnLine[] = [];
      for (const line of lines) {
        for (const added of inserted.get(line) ?? []) ordered.push(added);
        ordered.push(line);
      }
      for (const added of inserted.get(undefined) ?? []) ordered.push(added);
      lines.length = 0;
      for (const line of ordered) lines.push(line);
    }

    const { fields, codes } = written.structure;
    const outFields = new Set(fields.map(def => def.name));
    const outCodes = new Map(codes.map(t => [t.name, new Set(t.values.map(v => v.code))]));
    const outStructure = { fields: outFields, codes: outCodes };
    const foreignMember = new Set(cls.foreignMembers);
    // ── 5. Gemengde psets (§4.6 b): ongewijzigd ⇒ geen eigen pset voor dat D-object ──
    const ownPsetsOf = indexOwnPsets(lines, byId);
    const combineMembers = (previous: number[], members: number[], set: number) => {
      const merged = [...new Set([...previous, ...members])];
      const names = new Set<string>();
      for (const id of merged) {
        const name = byId.get(id)?.args[0];
        const key = name === undefined ? index.name(index.chunkOf(String(id))) : stepText(name);
        if (key === undefined) continue;
        if (names.has(key)) caseAt('vreemd-lid', set, `${label(set)} heeft twee verschillende eigenschappen met de naam ${key}`);
        names.add(key);
      }
      return merged;
    };
    for (let r = 0; r < n; r++) {
      if (!index.isEntity(r) || isP(r) || index.type(r) !== DEFINES || rule.dropped.has(sid(r))) continue;
      const pset = index.refAt(r, 5);
      if (pset < 0 || index.type(pset) !== 'IFCPROPERTYSET') continue;
      const name = index.name(pset) ?? '';
      const kind = PSET_OWNER_KIND_BY_NAME.get(name);
      if (kind === undefined) continue;
      const pinnedOwner = ids.pinnedPsets.get(sid(pset))?.owner;
      const departure = departures(r);
      const want = pinnedOwner === undefined || carriedPinned.has(sid(pset))
        ? sourceProps(index, pset, p => isOwnPsetMember(index, outStructure, name, p))
        : ownPsetsOf.get(`${pinnedOwner}|${name}`)?.props;
      for (const owner of index.refsAt(r, 4).filter(x => x >= 0 && inD[x] && !rule.gone.has(sid(x)) && isOwnerOfKind(index.type(x), kind) && sid(x) !== pinnedOwner)) {
        const own = ownPsetsOf.get(`${sid(owner)}|${name}`);
        if ('leave' in departure && departure.leave.has(sid(owner))) {
          leave(r, [owner]);
          const members = index.refsAt(pset, 4).filter(p => p >= 0 && !isOwnPsetMember(index, outStructure, name, p)).map(sid);
          if (members.length > 0) {
            if (own) {
              const args = [...own.pset.args];
              args[4] = formatRefs(combineMembers(refList(args[4]), members, pset));
              setArgs(own.pset, args);
            } else {
              const key = `${sid(owner)}|${name}`;
              const pending = extraPsets.get(key);
              if (pending) pending.members = combineMembers(pending.members, members, pset);
              else extraPsets.set(key, { owner: sid(owner), pset, rel: -1, members });
            }
          }
          continue;
        }
        if (!own && holdsOnlyEmptyValues(index, pset, p => isOwnPsetMember(index, outStructure, name, p))) continue;
        if (!own || !want || own.rels.some(rel => refList(rel.args[4]).length !== 1) || !sameProps(own.props, want)) {
          caseAt('gemengde-relatie', r, `${label(r)}: de pset ${name} van ${label(owner)} veranderde (of de writer deelt haar)`);
          continue;
        }
        own.pset.drop = true;
        for (const p of own.propLines) p.drop = true;
        for (const rel of own.rels) rel.drop = true;
      }
    }

    for (const relId of carriedPinnedRels(written.idMap, ids.pinnedPsets)) {
      const rel = byId.get(relId);
      if (rel) rel.drop = true;
    }
    const carriedEmpty = carryEmptyOwnValues(index, emptyOwn, pinnedEmpty, lines, byId, ownPsetsOf, written.idMap.get('_owner'), newIds,
      owner => !isP(owner) || (byId.has(sid(owner)) && !byId.get(sid(owner))!.drop));

    // ── 6. Vreemde leden aan de eigen pset of template hangen ──
    // Dezelfde regels als `ownProperty` en `ownTemplateProperty` in `classify.ts`, met de structuur van de uitvoer.
    const readAsOwn = (m: number, setName: string, inTemplate: boolean): boolean => {
      const name = index.name(m) ?? '';
      const type = index.type(m);
      if (inTemplate) {
        if (type !== 'IFCSIMPLEPROPERTYTEMPLATE') return false;
        return setName === PSET.CustomFields ? outFields.has(name) : outCodes.has(name);
      }
      return (setName === PSET.CustomFields || setName === PSET.ActivityCodes) && isOwnPsetMember(index, outStructure, setName, m);
    };
    const readAsOwnMembers = new Set<number>();
    const attached = new Map<OwnLine, { parent: number; at: number; members: number[] }>();
    const attach = (line: OwnLine, parent: number, at: number, m: number) => {
      const entry = attached.get(line);
      if (entry) entry.members.push(sid(m));
      else attached.set(line, { parent, at, members: [sid(m)] });
    };
    for (const m of cls.foreignMembers) {
      for (let k = index.inStart(m); k < index.inEnd(m); k++) {
        const parent = index.inSource(k);
        if (parent < 0 || !isP(parent)) continue;
        const ptype = index.type(parent);
        const name = index.name(parent) ?? '';
        if (ptype === 'IFCPROPERTYSET' && index.inArg(k) === 4 && ids.pinnedPsets.has(sid(parent))) {
          if (readAsOwn(m, name, false)) { readAsOwnMembers.add(sid(m)); continue; }
          const carried = carriedPinned.has(sid(parent));
          const line = carried ? ownPsetsOf.get(`${ids.pinnedPsets.get(sid(parent))!.owner}|${name}`)?.pset : byId.get(sid(parent));
          if (!line || line.drop) {
            const owner = releasedPinned.get(parent) ?? -1;
            if (removedTaskSets.has(parent) || (carried && owner >= 0 && rule.gone.has(sid(owner)))) continue;
            if (owner >= 0 && retainedBinding(index, m, name, owner, releasedPinned)) continue;
            const ownerLine = owner >= 0 ? byId.get(sid(owner)) : undefined;
            if (owner < 0 || rule.gone.has(sid(owner)) || (isP(owner) && (!ownerLine || ownerLine.drop))) {
              caseAt('vreemd-lid', m, `${label(m)} hoort bij ${label(parent)}, maar de writer schrijft die niet`);
              continue;
            }
            const key = `${sid(owner)}|${name}`;
            let extra = extraPsets.get(key);
            if (!extra) extraPsets.set(key, extra = { owner: sid(owner), pset: parent, rel: ownRelationOf(index, parent, owner, isP), members: [] });
            if (!extra.members.includes(sid(m))) extra.members.push(sid(m));
            continue;
          }
          attach(line, parent, 4, m);
          continue;
        }
        const owners = ptype === 'IFCPROPERTYSET' && index.inArg(k) === 4 ? psetOwners(index, parent) : undefined;
        if (owners && owners.length !== 1) {
          caseAt('vreemd-lid', m, `${label(m)} hoort bij ${label(parent)} met ${owners.length} eigenaren`);
          continue;
        }
        if (owners && isP(owners[0]) && rule.gone.has(sid(owners[0]))) continue;
        if (readAsOwn(m, name, ptype === 'IFCPROPERTYSETTEMPLATE')) {
          readAsOwnMembers.add(sid(m));
          continue;
        }
        if (owners) {
          const own = ownPsetsOf.get(`${sid(owners[0])}|${name}`);
          if (!own || own.pset.drop) {
            const owner = owners[0];
            const exists = !isP(owner) || (byId.has(sid(owner)) && !byId.get(sid(owner))!.drop);
            if (!exists) {
              if (!rule.gone.has(sid(owner))) caseAt('verwijderd', m, `${label(m)} hoort bij ${name} van ${label(owner)}, dat de planning niet kent`);
              continue;
            }
            // De writer schrijft deze pset niet (golden rule: niets eigens te schrijven). Dan een pset met alleen de vreemde
            // leden, met de GlobalIds van de bron, zodat het lidmaatschap blijft (§4.10, controle 1).
            const key = `${sid(owner)}|${name}`;
            let extra = extraPsets.get(key);
            if (!extra) extraPsets.set(key, extra = { owner: sid(owner), pset: parent, rel: psetRel(index, parent), members: [] });
            extra.members.push(sid(m));
            continue;
          }
          attach(own.pset, parent, 4, m);
        } else if (ptype === 'IFCPROPERTYSETTEMPLATE' && index.inArg(k) === 6) {
          const tmpl = lines.find(l => !l.drop && l.type === 'IFCPROPERTYSETTEMPLATE' && unquote(l.args[2]) === name);
          if (!tmpl) {
            caseAt('vreemd-lid', m, `${label(m)} hoort bij het template ${name}, maar de writer schrijft dat niet`);
            continue;
          }
          attach(tmpl, parent, 6, m);
        }
      }
    }
    const nameClashes = new Set<number>();
    for (const [line, { parent, at, members: attachedMembers }] of attached) {
      const args = [...line.args];
      const ownIds = refList(args[at]);
      let members = attachedMembers;
      if (at === 4) {
        const names = new Set(ownIds.map(id => stepText(byId.get(id)?.args[0])));
        for (const id of attachedMembers) {
          const member = index.chunkOf(String(id));
          if (names.has(index.name(member) ?? '')) {
            nameClashes.add(id);
            if (clashedAtOpening?.has(id) === false && isUnreadableTaskJson(index, parent, member)) {
              readAsOwnMembers.add(id);
              members = members.filter(other => other !== id);
              continue;
            }
            caseAt('vreemd-lid', member, `${label(member)} heeft in ${label(parent)} de naam van een property die de writer zelf schrijft`);
          }
        }
      }
      args[at] = formatRefs(inSourceOrder(index, parent, at, ownIds, members, byId));
      setArgs(line, args);
    }

    for (const settings of projectSettings) {
      const sourceId = sid(settings);
      if (carriedPinned.has(sourceId)) continue;
      const owners = psetOwners(index, settings);
      const pset = ids.pinnedPsets.has(sourceId) ? byId.get(sourceId)
        : owners.length === 1 && owners[0] >= 0 ? ownPsetsOf.get(`${sid(owners[0])}|${PSET.ProjectSettings}`)?.pset : undefined;
      if (!pset || pset.drop) continue;
      const members = refList(pset.args[4]);
      const generated = new Map<string, number>();
      for (const id of members) {
        const line = byId.get(id);
        if (line) generated.set(unquote(line.args[0]), id);
      }
      const present = new Set(members);
      const existing = new Set<number>();
      for (const member of index.refsAt(settings, 4)) {
        if (member < 0) continue;
        const name = index.name(member) ?? '';
        const id = generated.get(name);
        if (foreignMember.has(member) && id !== undefined) {
          caseAt('vreemd-lid', member, `${label(member)} heeft in ${PSET.ProjectSettings} al de naam ${name}`);
        }
        const outputId = id ?? sid(member);
        if (present.has(outputId)) existing.add(outputId);
      }
      const ordered = [...existing];
      let next = 0;
      const refs = formatRefs(members.map(id => existing.has(id) ? ordered[next++] : id));
      if (refs === pset.args[4]) continue;
      const args = [...pset.args];
      args[4] = refs;
      setArgs(pset, args);
    }

    if (extraPsets.size > 0) {
      const nextId = newIds();
      const ownerHistory = written.idMap.get('_owner');
      const start = lines.length;
      for (const extra of extraPsets.values()) {
        const text = (chunk: number, arg: number) => ifcStr(stepText(index.argTokens(chunk)?.[arg]));
        const original = sid(extra.pset);
        const reuse = isP(extra.pset) && !byId.has(original);
        const psetId = reuse && ids.pinnedPsets.get(original)?.owner === extra.owner ? original : nextId();
        const guid = reuse ? text(extra.pset, 0) : ifcStr(ifcGuid128(`pset:${index.decodedGlobalId(extra.pset)}:${extra.owner}`));
        lines.push(parseLine(`#${psetId}=IFCPROPERTYSET(${guid},#${ownerHistory},${text(extra.pset, 2)},`
          + `${text(extra.pset, 3)},${formatRefs(extra.members)});`));
        const relGuid = extra.rel >= 0 ? text(extra.rel, 0) : ifcStr(ifcGuid128(`rel:${guid}:${extra.owner}`));
        const relName = extra.rel >= 0 ? `${text(extra.rel, 2)},${text(extra.rel, 3)}` : '$,$';
        lines.push(parseLine(`#${nextId()}=IFCRELDEFINESBYPROPERTIES(${relGuid},#${ownerHistory},${relName},(#${extra.owner}),#${psetId});`));
      }
      for (let i = start; i < lines.length; i++) byId.set(lines[i].id, lines[i]);
    }

    const taskIds = input.tasks.map(t => written.idMap.get(`task_${t.id}`)).filter((id): id is number => id !== undefined);
    // Uitvoer-id → het domeinobject dat de writer daar schreef (de verliesbewaking ziet zo een nieuw lid van een relatie).
    const objects = new Map<number, string>();
    for (const [key, id] of written.idMap) {
      const m = /^(task|res|seq|calendar|_baseline_ws)_(.+)$/.exec(key);
      if (m) objects.set(id, m[1] === 'calendar' ? `cal:${m[2]}` : m[1] === '_baseline_ws' ? 'baselines' : `${m[1]}:${m[2]}`);
      else if (key === '_calendar') objects.set(id, `cal:${input.calendar.id}`);
    }
    return { lines, writerLines, byId, keptHeads, owner: written.idMap.get('_owner'), taskIds, objects, idMap: written.idMap, literalCalendarIds: written.literalCalendarIds, raw, chosen,
      sourceDayLagIds: formPlan.sourceDayLagIds, origin, leaving, leavingAt, readAsOwnMembers, nameClashes, carriedEmpty, carriedPinned, releasedPinned, extraPsets, removedTaskSets,
      writtenFieldNames: new Map(fields.map(def => [def.id, def.name])),
      writtenCodeNames: new Map(codes.map(type => [type.id, type.name])),
      returnedSet: (id: number, owner: number) => {
        const set = index.chunkOf(String(id));
        if (set < 0 || index.type(set) !== 'IFCPROPERTYSET') return;
        const name = index.name(set) ?? '';
        const own = ownPsetsOf.get(`${owner}|${name}`);
        if (!own || own.pset.drop || own.rels.some(r => refList(r.args[4]).length !== 1)) return;
        const want = sourceProps(index, set, p => isOwnPsetMember(index, outStructure, name, p));
        if (!sameProps(own.props, want) || refList(own.pset.args[4]).length !== own.propLines.length) return;
        own.pset.drop = true;
        for (const p of own.propLines) p.drop = true;
        for (const rel of own.rels) rel.drop = true;
      } };
  }
  // Het domein zoals de lezer het uit de bron las (O0 hieronder), al vóór O1: de writer vergelijkt de taken ermee
  // (`sourceTaskTimes`, `sourceDayLagIds`, `sourceBandCalendarIds`).
  const scan = scanSource();
  const pristine = await readSource();
  const rowGuid = assumedRowGuid(pristine);
  // "De planner wijzigde dit veld" betekent: het wijkt af van wat de app na het openen liet zien (`source.opened`), niet van
  // de lezing van de bron (#886). Wat alleen het openen veranderde, schrijft de merge in de vorm van de bron
  // (`sourceForm.ts`); de verliesbewaking blijft met de bron vergelijken.
  // O0: het domein zoals de lezer het uit de bron las (de verliesbewaking hieronder).
  const planHistory = cls.selection.workPlan >= 0 ? index.refAt(cls.selection.workPlan, 1) : -1;
  const party = planHistory >= 0 ? index.refAt(planHistory, 0) : -1;
  const planOrganisation = party >= 0 ? index.refAt(party, 1) : -1;
  const projectHistory = ids.projects.length ? index.refAt(ids.projects[0], 1) : -1;
  const separateApplications = projectHistory >= 0 && planHistory >= 0 && index.refAt(projectHistory, 1) !== index.refAt(planHistory, 1);
  const projectParty = separateApplications ? index.refAt(projectHistory, 0) : -1;
  const projectOrg = projectParty >= 0 ? index.refAt(projectParty, 1) : -1;
  const projectHasAddresses = projectOrg >= 0 && index.refsAt(projectOrg, 4).length > 0;
  const inheritedContact = projectHasAddresses && !!pristine.project.contact && planOrganisation >= 0
    && index.argTokens(planOrganisation)?.[4]?.trim() === '$';
  const originalPlan = inheritedContact ? { ...pristine, project: { ...pristine.project, contact: undefined } } : pristine;
  const built0 = buildLines(originalPlan, () => {}, NOTHING_GONE, sourceDepartures(index, cls, source.stepIds, pristine));
  const departures = departuresOf(index, cls, { stepIds: source.stepIds, before: source.opened ?? pristine, after: input,
    ...(source.opened ? {} : { byRank: true as const }) });
  const pristineIds = planningIdentities(pristine).calendar, domainIds = planningIdentities(input).calendar;
  const literal0 = new Set(built0.literalCalendarIds.map(id => pristineIds.get(id) ?? id));
  let newlyLiteral = new Set<string>();
  const plannerChanged = changedSourceFields(input, source.opened, pristine);
  const writesDate = (taskId: string, field: string) => plannerChanged.has(`task:${taskId}#time.${field}`) || !hasTimeInSource(index, source.stepIds, taskId);
  let form = sourceFormWhereUnchanged(input, source.opened, pristine, undefined, writesDate);
  let pending: Parameters<typeof caseAt>[] = [];
  let built = buildLines(form.input, (...a) => { pending.push(a); }, rule, departures, built0.raw, plannerChanged, built0.nameClashes);
  for (let round = 0; ; round++) {
    const next = new Set([...newlyLiteral, ...built.literalCalendarIds.filter(id => !literal0.has(domainIds.get(id) ?? id))]);
    if (next.size === newlyLiteral.size) break;
    if (round === 3) throw new Error('mergeWriter: de kalenders die letterlijk worden, blijven veranderen');
    newlyLiteral = next;
    form = sourceFormWhereUnchanged(input, source.opened, pristine, newlyLiteral, writesDate);
    pending = [];
    built = buildLines(form.input, (...a) => { pending.push(a); }, rule, departures, built0.raw, plannerChanged, built0.nameClashes);
  }
  for (const a of pending) caseAt(...a);
  const ruleOut = withLeaving(rule, built.leaving, built.leavingAt, built.readAsOwnMembers, index, source.bytes);
  const adopted = adoptedRelations(index, cls, ruleOut, ids.pinnedPsets, built.idMap, built.byId, built.carriedPinned, built.releasedPinned, built.extraPsets);
  const adoptedOwner = ids.carriedHistories?.includes(planHistory) && hasOwnOrigin(index, cls.selection.workPlan)
    ? sid(planHistory) : built.owner;
  for (const id of adopted) {
    const set = index.refAt(index.chunkOf(String(id)), 5), line = set >= 0 ? built.byId.get(sid(set)) : undefined;
    if (!line || !built.carriedPinned.has(sid(set)) || adoptedOwner === undefined || !hasOwnOrigin(index, set)) continue;
    setArgs(line, [line.args[0], `#${adoptedOwner}`, ...line.args.slice(2)]);
  }
  const changes = withAdoptedHistory(index, source.bytes, foreignChangeList(ruleOut, index, source.bytes), adopted, adoptedOwner, isP);
  const pieceEdits = editedPieces(index, changes);
  const domain = form.input;
  const { lines, byId, keptHeads, owner, taskIds, objects } = built;
  const writerIds = writerStepIds(input, built.idMap);
  const keptOwn = new Set(ids.carriedHistories?.map(sid));
  if (owner !== undefined && owner === keep.get('_owner')) keptOwn.add(owner);
  for (const id of ids.pinnedPsets.keys()) if (byId.get(id)?.drop === false) keptOwn.add(id);
  const sourceView = sourceViewOf(source, index, cls, rule.dropped, keptOwn);
  const deadopted = new Set<number>();
  const acceptReturn = (component: AdoptedComponent) => {
    const drop = adoptedReturn(component, { lines, byId, idOf: seed => writerIds[seed] });
    for (const id of drop ?? []) deadopted.add(id);
    return drop !== undefined;
  };
  const returning = restorablePieces(source.detached, seed => writerIds[seed], sourceView, acceptReturn);
  const { accepted, pending: pendingSets } = returningTaskSets(returning, acceptReturn);
  for (const id of deadopted) byId.get(id)!.drop = true;
  withoutRestoredMembers(returning, { lines, idOf: seed => writerIds[seed], scheduleSeed: `ws:${input.project.id}`, tasks: input.tasks,
    returnedSet: built.returnedSet }, sourceView);
  withReturnedSlots(source.detached?.objects, byId, seed => writerIds[seed], id => isP(index.chunkOf(String(id))));
  const carriedRelations = carriedRelationsOf(index, cls, sourceSlots, bySource);
  const carriedKeys = new Set([...carriedRelations.map(r => r.key), ...(source.detached?.relations.keys() ?? [])]);
  let highestSourceId = 0;
  for (const id of source.chunkIds) if (id > highestSourceId) highestSourceId = id;
  for (const [key, piece] of source.detached?.pieces ?? []) highestSourceId = Math.max(highestSourceId, key, piece.at ?? 0);
  const restoreRange = freshRange(gap, highestSourceId + 1);
  const freshAfter = (ids: Iterable<number>) => freshIds(restoreRange, ids);
  const retained = (id: number) => index.chunkOf(String(id)) >= 0;
  const outsideRange = (id: number) => outsideFreshRange(gap, id, retained);

  // ── 7. Verwijzingen van buiten P: alleen naar een D-object dat met zijn bron-id in de uitvoer staat ──
  const emitted = new Set<number>();
  for (const line of lines) if (!line.drop) emitted.add(line.id);
  // Een nieuw id boven de grens van de scanner: meteen weigeren, de verliesbewaking rekent dan niet meer.
  const tooHigh = lines.find(l => !l.drop && outsideRange(l.id));
  if (tooHigh) {
    caseAt('id-te-groot', -1, gap ? `het nieuwe #${tooHigh.id} past niet in het grootste vrije bereik #${gap.start} tot en met #${gap.end}`
      : `het nieuwe #${tooHigh.id} ligt boven ${MAX_STEP_ID}: de bron heeft buiten de eigen stukken een # met een getal tot ${plan.firstId - 1}`);
    throw new MergeNeedsPhase2Error(cases);
  }
  // Een vast id: een domeinobject uit `stepIds`, of de kop van een eigen baseline (`baselineHeads`).
  const fixedIds = new Set<number>([...bySource.keys(), ...baselineHeads.values(), ...ids.pinnedPsets.keys()]);
  for (const id of rule.gone) {
    if (emitted.has(id)) caseAt('uitvoer-controle', index.chunkOf(String(id)), `#${id} is volgens de planning verwijderd, maar de writer schrijft het`);
  }
  for (let c = 0; c < n; c++) {
    if (!index.isEntity(c) || isP(c) || ruleOut.dropped.has(sid(c))) continue;
    const lost = ruleOut.trimmed.get(sid(c));
    for (let k = index.outStart(c); k < index.outEnd(c); k++) {
      const t = index.outTarget(k);
      if (t < 0 || !isP(t)) continue;
      const id = sid(t);
      if (fixedIds.has(id) && emitted.has(id)) continue;
      if (lost?.has(id)) continue;
      if (inD[t] && !emitted.has(id)) {
        caseAt('verwijderd', c, `${label(c)} wijst naar ${label(t)}, dat ${fixedIds.has(id) ? 'niet meer bestaat' : 'de planning niet kent'}`);
      }
      else caseAt('verwijzing-naar-p', c, `${label(c)} wijst naar ${label(t)}, dat bij opslaan een nieuw id krijgt`);
    }
  }
  // Het type van een D-object komt uit de bron (§4.5).
  for (const [, id] of keep) {
    const line = byId.get(id);
    const chunk = index.chunkOf(String(id));
    if (line && !line.drop && chunk >= 0 && line.type !== index.type(chunk)) {
      caseAt('entiteittype', chunk, `${label(chunk)} zou ${line.type} worden`);
    }
  }

  // ── 8. De verliesbewaking (`lossCheck.ts`): O0, het domein zoals de lezer het uit de bron las, moet elk P-stuk van de
  // bron veld voor veld teruggeven; O1 mag daar alleen van afwijken waar het domein veranderde. ──
  const o0 = built0.lines.filter(l => !l.drop);
  let lossInput: LossCheckInput = {
    index, cls, fixed: fixedIds, bySource, o0, o1: lines.filter(l => !l.drop), pristine, domain, opened: source.opened,
    inheritedContact, contact,
    ...(ids.appDuplicate ? { appReplacement: ids.appDuplicate } : {}),
    ...(sourceSlots ? { sourceSlots } : {}),
    owner0: built0.owner, owner1: owner, objects1: objects, literalCalendarIds: newlyLiteral, sourceDayLagIds: built.sourceDayLagIds,
    assignmentOrigin: built.origin, ownGone: departures.ownGone,
    ...(returning.some(p => p.adopted) ? { returned: new Set(returning.flatMap(p => (p.adopted && p.at !== undefined ? [index.chunkOf(String(p.at))] : []))) } : {}),
    writtenFieldNames: { o0: built0.writtenFieldNames, o1: built.writtenFieldNames },
    writtenCodeNames: { o0: built0.writtenCodeNames, o1: built.writtenCodeNames },
    // Fixronde 1 van #886: "de planner wijzigde dit" tegenover wat de app na het openen liet zien, met de invoer van de
    // planner (niet `domain`, waarin de bronvorm al staat).
    ...(source.opened ? { plannerChanged } : {}),
    // De andere toets (PR 12b) alleen met wat de app na het openen liet zien: zonder kan (a′) niet getoetst worden.
    ...(source.opened ? openedOwnGroups(index, cls, plan, pristine, source.opened, source.stepIds, writtenAt, built0.writerLines) : {}),
  };
  if (ids.carriedHistories !== undefined) {
    const sources = pairedSources(lossInput);
    const restored = new Set(returning.flatMap(piece => [...piece.targets.values()].flatMap(t => 'source' in t ? [t.source] : [])));
    for (const piece of source.detached?.pieces.values() ?? []) {
      for (const id of pieceRefs(piece.bytes)) restored.add(id);
    }
    const emit1 = emittedChain(index, ids, lines, sources.o1, isP, restored);
    const emit0 = emittedChain(index, ids, built0.lines, sources.o0, isP);
    carryHistory(index, source.bytes, ids, lines, byId, owner, sources.o1, emit1, adopted.size ? adoptedOwner : undefined);
    carryHistory(index, source.bytes, ids, built0.lines, built0.byId, built0.owner, sources.o0, emit0);
    const all = new Set([...emit0, ...emit1]);
    lossInput = { ...lossInput, o0: built0.lines.filter(l => !l.drop), o1: lines.filter(l => !l.drop),
      carriedChain: { all, shared: ids.sharedChain ?? new Set(), released: new Set((ids.historyChain ?? []).filter(c => !all.has(c))) } };
    emitted.clear();
    for (const line of lines) if (!line.drop) emitted.add(line.id);
  }
  let patternId: (() => number) | undefined;
  const patterns = holidayPatterns(lossInput, () => {
    patternId ??= freshAfter([...lines, ...built0.lines].map(l => l.id));
    return patternId();
  });
  if (patterns) {
    for (const time of patterns.missing) caseAt('niet-eenduidig', time, `${label(time)}: het herhalingspatroon kan na de bewerking bij een andere uitzondering horen`);
    const apply = (output: typeof built, changes: ReadonlyMap<number, OutLine>) => {
      for (const { id, type, args } of changes.values()) {
        let line = output.byId.get(id);
        if (!line) {
          line = { id, type, args: [], text: '', drop: false };
          output.byId.set(id, line);
          output.lines.push(line);
        }
        setArgs(line, [...args]);
      }
    };
    apply(built0, patterns.o0);
    apply(built, patterns.o1);
    for (const id of patterns.o1.keys()) emitted.add(id);
    lossInput = { ...lossInput, o0: built0.lines.filter(l => !l.drop), o1: lines.filter(l => !l.drop) };
  }
  const { edits, output: checkedLines } = lossCheck(lossInput, f => caseAt(f.kind, f.chunk, f.detail, f.diff));
  // Waar (b) een bronwaarde terugzette, schrijft de writer het slot niet uit het domein. (c) toetst zo'n slot apart (de regel
  // en de bronwaarde), en de rest van de groep gewoon; is het slot niet eenduidig aan te wijzen, dan slaat (c) de hele groep
  // over (`restoredOwnSlots`, op O1 vóór de bewerkingen). Een verwijzing naar een stuk dat de writer niet schrijft (het
  // `IfcProject` van een ander programma), leest het type uit de bron.
  const chosen = built.chosen.filter(e => byId.get(e.id)?.drop === false);
  const restored = restoredOwnSlots(linesView(lines.filter(l => !l.drop), id => { const c = index.chunkOf(String(id)); return c >= 0 ? index.type(c) : undefined; }), edits, chosen);
  const preview = renderedRestorations(returning, seed => writerIds[seed], freshAfter(lines.map(l => l.id)), sourceView, id => byId.get(id)?.drop === false, accepted);
  const readEdits = withInPlace(index, pieceEdits, preview.inPlace);
  const readBlock = () => lines.filter(line => !line.drop).map(line => ({ id: line.id, text: line.text }));
  const read = (block: ReturnType<typeof readBlock>) => readPlanning(source, index, cls, scan, block, taskIds, readEdits, preview.appended);
  if (cases.length === 0 && edits.length > 0) {
    const plain = readBlock();
    for (const e of edits) {
      const line = byId.get(e.id)!;
      const args = [...line.args];
      args[e.arg] = e.token;
      setArgs(line, args);
    }
    // Herlezen (§4.5: "het token geeft in de codering van de uitvoer dezelfde waarde"): een bronwaarde mag de planning niet
    // veranderen. Leest de lezer de uitvoer met (b) anders dan zonder (b), dan weigert de merge: de waarde hangt dan af van
    // een ander veld dat wel veranderde (bijvoorbeeld een status die bij een andere voortgang iets anders betekent).
    const changed = changedScopes(orphanRowsWithoutId(await read(readBlock())) as unknown as WriteIFCInput,
      orphanRowsWithoutId(await read(plain)));
    if (changed.any) {
      const shown = edits.slice(0, 3).map(e => `${label(e.chunk)} argument ${e.arg}`).join(', ');
      caseAt('niet-gedragen', edits[0].chunk,
        `de bronwaarden (${edits.length}: ${shown}${edits.length > 3 ? ', …' : ''}) zouden na herlezen een andere planning geven (${[...changed.keys].slice(0, 3).join(', ') || 'project'})`);
    }
  }

  // De herleestoets van de vorm van de bron (#886): wat de omzetting bij openen maakte, moet na herlezen en
  // dezelfde omzetting weer geven wat de planner zag.
  if (cases.length === 0 && form.checked.length > 0) {
    const problems = sourceFormProblems(form.checked, input, await read(readBlock()));
    if (problems.length > 0) {
      caseAt('bronvorm-leest-anders', -1, `${problems.length} veld(en) in de vorm van de bron lezen na openen anders: ${problems.slice(0, 3).join('; ')}`);
    }
  }

  if (cases.length > 0) throw new MergeNeedsPhase2Error(cases);

  // ── 9. Bewaking (eigen zoektocht van 1b): een fout hier is een fout in deze module, geen geval van fase 2; er is dan
  // niets geschreven. Elk vast id is een P-stuk van de bron (anders botst het met een bewaard stuk), en elke verwijzing
  // uit het P-blok gaat naar een stuk dat in de uitvoer staat (geen `#0` en geen verwijzing naar een weggelaten regel).
  // Het stuk van een id komt uit de index (`chunkOf`: alleen een entiteit, de scanner weigert dubbele ids), niet uit een
  // kaart van alle ids: bij een groot model is dat 5,2 miljoen sleutels (#804, meting 21 november 2026).
  for (const id of [...keep.values(), ...keptHeads]) {
    const c = index.chunkOf(String(id));
    if (c < 0 || !isP(c)) throw new MergeNeedsPhase2Error([{ kind: 'uitvoer-controle', detail: `het vaste id #${id} is geen P-stuk van de bron` }]);
  }
  // In de uitvoer staat: wat de writer schrijft, en elk niet-P-stuk van de bron.
  const present = (id: number) => {
    if (emitted.has(id)) return true;
    const c = index.chunkOf(String(id));
    return c >= 0 && !isP(c);
  };
  for (const line of lines) {
    if (line.drop) continue;
    for (const target of refsInLine(line)) {
      if (!present(target)) throw new MergeNeedsPhase2Error([{ kind: 'uitvoer-controle', detail: `#${line.id} wijst naar #${target}, dat niet in de uitvoer staat` }]);
    }
  }
  async function checkedOutput(candidate: readonly OutLine[]): Promise<PreparedIfcWrite> {
    if (candidate.length !== block.length) throw new Error('mergeWriter: hernummering veranderde de regelaantallen');
    const remap = new Map(block.map((line, i) => [line.id, candidate[i].id]));
    const stepIds = writerStepIds(input, built.idMap, id => remap.get(id) ?? id);
    const textOf = (line: OutLine) => ('text' in line && typeof line.text === 'string' ? line.text : `#${line.id}=${line.type}(${line.args.join(',')});`);
    const outLines = withReturnedMembers(source.detached?.relations, candidate, seed => stepIds[seed], carriedKeys, freshAfter(candidate.map(l => l.id)));
    const taken = new Set(outLines.map(l => l.id));
    const back = renderedRestorations(returning, seed => stepIds[seed], freshAfter(taken), sourceView, id => taken.has(id), accepted);
    const outside = outLines.find(line => outsideRange(line.id))?.id
      ?? returning.map(piece => (piece.at === undefined ? back.placed.get(piece.key) : undefined)).find(id => id !== undefined && outsideRange(id));
    if (outside !== undefined) {
      throw new MergeNeedsPhase2Error([{ kind: 'id-te-groot', detail: gap ? `het nieuwe #${outside} ligt buiten het vrije bereik #${gap.start} tot en met #${gap.end}`
        : `het nieuwe #${outside} ligt boven ${MAX_STEP_ID}` }]);
    }
    const outputEdits = withInPlace(index, pieceEdits, back.inPlace);
    const written = [...changes, ...back.entries];
    const placed = assignmentPlacement(index, cls, stepIds, outLines, departures);
    const carriedEmpty = carriedEmptyLines(index, source.bytes, built.carriedEmpty, remap, placed, textOf);
    const outText = (line: OutLine): string | Uint8Array => carriedEmpty.get(line.id) ?? textOf(line);
    const assembled = concatParts(assemble(source, index, cls, placed.block.map(outText), undefined, outputEdits,
      new Map([...placed.after].map(([chunk, moved]) => [chunk, moved.map(outText)])), back.appended));
    // De vingerafdruk nu, vóór de uitvoerindex er is: `crypto.subtle.digest` neemt een kopie van de bytes, en als laatste
    // stap stond die kopie bovenop de hele uitvoercontrole (#804). `precomputeSha256` onthoudt hem per buffer; niets
    // verandert deze bytes nog, dus `writtenSource` krijgt dezelfde waarde zonder tweede berekening. Bij een weigering
    // blijft er niets van over: de buffer en zijn plek in die `WeakMap` vallen samen weg.
    await precomputeSha256(assembled);
    // PR 7 behoudt de regelvolgorde. Draag zijn hernummering door naar de writerkaart,
    // zonder een tweede koppelalgoritme of domein-ids van een nieuwe lezing te gebruiken.
    // De regel van elk slot van (b) in de uitvoer, door dezelfde hernummering. Een regel buiten de kaart: (c) slaat zijn groep
    // over, zoals vóór PR A.
    const unmapped = new Set(restored.slots.filter(s => !remap.has(s.id)).map(s => s.group));
    const renumbered = new Map(candidate.map(line => [line.id, line]));
    for (const e of chosen) {
      if (refsOutsideText(e.token).length === 0) continue;
      const line = renumbered.get(remap.get(e.id) ?? -1);
      if (line?.args[e.arg]?.trim() === e.token.trim()) continue;
      throw new MergeNeedsPhase2Error([{ kind: 'uitvoer-controle', detail: `#${line?.id ?? e.id} argument ${e.arg} draagt na het hernummeren niet meer de bronwaarde ${e.token.trim()}` }]);
    }
    const own: OwnOutputCheck = {
      stepIds, writtenAt, sourceRowGuid: rowGuid, rawOrphanTaskGuids: pristine.baselineRawOrphanTaskGuids, skip: new Set([...restored.skip, ...unmapped]),
      adoptedRelations: adopted, restoredPsets: back.restoredPsets, projectPartyInSettings: plan.projectPartyInSettings === true,
      ...(carriedEmpty.size ? { carriedEmpty } : {}),
      slots: restored.slots.filter(s => !unmapped.has(s.group)).map(s => ({ ...s, id: remap.get(s.id)! })),
      ...(input.recordedSourceFormat ? {
        sourceTokens: new Map(edits.filter(e => byId.get(e.id)?.type === 'IFCTASKTIME')
          .map(e => [`${remap.get(e.id) ?? e.id}#${e.arg}`, e.token])),
        emptySourceSlots: form.emptySlots,
      } : {}),
    };
    observe?.(own);
    const actual = await checkedBytes(assembled, input, source, index, cls, source.opened ?? pristine, probe, own, written);
    const writerLines = new Set(outLines.map(line => line.id));
    const keptHistory = new Set([...keptRecordedHistory(index, cls, actual.index, actual.classification, written),
      ...releasedPinnedSets(index, cls, actual.index, actual.classification)].map(c => Number(actual.index.id(c))));
    const adoptedWith = new Set([...adopted, ...back.restoredPsets]);
    for (const c of adoptedPieces(index, cls, actual.index, actual.classification, adoptedWith)) adoptedWith.add(Number(actual.index.id(c)));
    const ids = actual.scan.chunkIds, classes = actual.scan.classes;
    for (let k = 0; k < ids.length; k++) {
      if (ids[k] < 0 || (classes[k] === 1) === writerLines.has(ids[k]) || (classes[k] !== 1 && keptHistory.has(ids[k]))
        || (classes[k] === 1 && adoptedWith.has(ids[k]))) continue;
      throw new MergeNeedsPhase2Error([{ kind: 'uitvoer-controle', detail: classes[k] === 1
        ? `#${ids[k]} is in de uitvoer een eigen stuk, maar de writer schreef het niet`
        : `#${ids[k]} schreef de writer, maar in de uitvoer is het geen eigen stuk` }]);
    }
    const stillMembers = new Set(actual.classification.foreignMembers);
    const members = cls.foreignMembers.map(c => actual.index.chunkOf(index.id(c))).filter(c => stillMembers.has(c));
    const nextReferences = foreignReferences(actual.index, classes, actual.bytes, actual.classification.selection.inD);
    const seedOfOutput = new Map(Object.entries(stepIds).map(([seed, id]) => [id, seed]));
    const lineByGuid = new Map(outLines.map(l => [`${l.type}|${l.args[0]?.trim()}`, l]));
    const adoptedSets = new Map<number, Uint8Array>();
    for (const id of adopted) {
      if (!rule.trimmed.has(id)) continue;
      const set = index.refAt(index.chunkOf(String(id)), 5);
      if (set < 0 || index.type(set) !== 'IFCPROPERTYSET') continue;
      for (const c of [set, ...index.refsAt(set, 4)]) {
        if (c < 0 || actual.classification.classes[actual.index.chunkOf(index.id(c))] !== 1) continue;
        adoptedSets.set(sid(c), source.bytes.slice(index.start(c), index.end(c)));
      }
    }
    const detachedChanges = ruleChangesOnly(changes, rule, built.leaving, built.leavingAt, built.readAsOwnMembers, index, source.bytes);
    for (const [set, rel] of built.removedTaskSets) {
      for (const c of [rel, set, ...index.refsAt(set, 4)]) {
        if (c >= 0 && isP(c)) detachedChanges.push({ kind: 'vervallen', id: sid(c), oldBytes: source.bytes.slice(index.start(c), index.end(c)) });
      }
    }
    const detached = detachedAfterWrite({
      previous: source.detached, restorable: returning, placed: back.placed, adoptedSets, pendingSets,
      changes: detachedChanges,
      objectOf: id => { const d = bySource.get(id); return d && isP(index.chunkOf(String(id))) ? `${d.kind}:${d.id}` : undefined; },
      gone: goneObjects(source, gone, bySource), present: seed => stepIds[seed] !== undefined,
      carried: carriedRelations, membersOf: (key, type) => {
        const line = lineByGuid.get(`${type}|${key}`), roles = relationRoles(type);
        return line && roles ? refList(line.args[roles.related]).flatMap(id => seedOfOutput.get(id) ?? []) : undefined;
      },
    });
    const writtenVersion = await writtenSource(withContact(actual.adopted?.input ?? input, inputContact), actual.bytes, actual.index, actual.scan, stepIds, classes, members, actual.unusedKeys,
      outLines.map(line => actual.index.chunkOf(String(line.id))), nextReferences, detached, actual.repairRecords);
    const next: IfcSource = rename && writtenVersion.foreign && !writtenVersion.detached
      ? { ...writtenVersion, renameProof: { version: 1, sha256: writtenVersion.sha256, checked: 'full' } } : writtenVersion;
    // Alleen de nieuwe buffer blijft via het resultaat vastgehouden; de oude bron kan na commit weg.
    const prepared: PreparedIfcWrite = { bytes: actual.bytes, sha256: next.sha256, source: next, literalCalendarIds: built.literalCalendarIds,
      ...(written.length > 0 ? { foreignChanges: written } : {}),
      ...(actual.adopted ? { adoptedTaskGlobalIds: actual.adopted.globalIds } : {}) };
    if (next.renameProof) rename?.verifiedRename?.(prepared, actual.index, actual.classification);
    return prepared;
  }
  const block = checkedLines?.lines ?? lossInput.o1;
  let preserved: readonly OutLine[] | undefined;
  try {
    preserved = preserveAuxiliaryIdentities(lossInput, block, checkedLines?.pairing, gap);
    return await checkedOutput(preserved);
  } catch (error) {
    if (preserved === block) throw error;
    // De optimalisatie mag nooit een nieuwe weigering introduceren. Ook de kale uitvoer
    // gaat door dezelfde volledige bytes-, open-, canon- en getalcontrole.
    return checkedOutput(block);
  }
}

function sourceViewOf(source: IfcSource, index: StepIndex, cls: Classification, dropped: ReadonlySet<number>, keptOwn: ReadonlySet<number>): SourceView {
  const foreignChunk = (id: number) => { const c = index.chunkOf(String(id)); return c >= 0 && cls.classes[c] !== 1 ? c : -1; };
  return {
    kept: id => (foreignChunk(id) >= 0 || keptOwn.has(id)) && !dropped.has(id),
    own: id => { const c = index.chunkOf(String(id)); return c >= 0 && cls.classes[c] === 1; },
    ownBytes: id => { const c = index.chunkOf(String(id)); return c >= 0 && cls.classes[c] === 1 ? source.bytes.subarray(index.start(c), index.end(c)) : undefined; },
    refs: id => {
      const c = index.chunkOf(String(id)), refs: number[] = [];
      if (c >= 0) for (let k = index.outStart(c); k < index.outEnd(c); k++) if (index.outTarget(k) >= 0) refs.push(Number(index.id(index.outTarget(k))));
      return refs;
    },
    chunkBytes: id => { const c = foreignChunk(id); return c >= 0 ? source.bytes.subarray(index.start(c), index.end(c)) : undefined; },
    type: id => { const c = index.chunkOf(String(id)); return c >= 0 ? index.type(c) : undefined; },
  };
}

function carriedRelationsOf(index: StepIndex, cls: Classification, sourceSlots: IfcSource['sourceSlots'],
  bySource: ReadonlyMap<number, { kind: string; id: string }>): CarriedRelation[] {
  if (!sourceSlots) return [];
  const seed = (chunk: number) => { const d = chunk >= 0 ? bySource.get(Number(index.id(chunk))) : undefined; return d && `${d.kind}:${d.id}`; };
  return [...cls.foreignOrigin].flatMap(r => {
    const type = index.type(r), slots = sourceSlots.get(Number(index.id(r))), roles = relationRoles(type);
    if (cls.selection.inD[r] || !cls.inR[r] || !CARRIED_RELATIONS.has(type) || !slots || !roles) return [];
    const relating = seed(index.refAt(r, roles.relating)), key = slots.slots.get('globalId')?.trim();
    return relating && key ? [{ key, type, relating, members: index.refsAt(r, roles.related).flatMap(m => seed(m) ?? []), slots }] : [];
  });
}

function withInPlace(index: StepIndex, edits: ReadonlyMap<number, Uint8Array | null>, inPlace: ReadonlyMap<number, Uint8Array>): ReadonlyMap<number, Uint8Array | null> {
  if (inPlace.size === 0) return edits;
  const all = new Map(edits);
  for (const [id, bytes] of inPlace) all.set(index.chunkOf(String(id)), bytes);
  return all;
}

function goneObjects(source: IfcSource, gone: ReadonlySet<number>, bySource: ReadonlyMap<number, { kind: string; id: string }>): [string, DetachedObject][] {
  return [...gone].flatMap(stepId => {
    const d = bySource.get(stepId);
    if (!d) return [];
    const slots = source.sourceSlots?.get(stepId), links = d.kind === 'task' ? source.elementLinks.get(d.id) : undefined;
    return [[`${d.kind}:${d.id}`, { ...(slots ? { slots } : {}), ...(links ? { links } : {}) }]];
  });
}

/** De domeinsleutels van deze sessie, uit de daadwerkelijke writerkaart en haar hernummering. */
export function writerStepIds(input: WriteIFCInput, idMap: ReadonlyMap<string, number>, remap = (id: number) => id): Record<string, number> {
  const ids: Record<string, number> = {};
  const put = (seed: string, key: string) => {
    const id = idMap.get(key);
    if (id !== undefined) ids[seed] = remap(id);
  };
  put(`proj:${input.project.id}`, '_project');
  put(`wp:${input.project.id}`, '_workplan');
  put(`ws:${input.project.id}`, '_worksched');
  put(`cal:${input.calendar.id}`, '_calendar');
  for (const task of input.tasks) put(`task:${task.id}`, `task_${task.id}`);
  for (const resource of input.resources) put(`res:${resource.id}`, `res_${resource.id}`);
  for (const sequence of input.sequences) put(`seq:${sequence.id}`, `seq_${sequence.id}`);
  for (const calendar of input.resourceCalendars ?? []) {
    if (calendar.id !== input.calendar.id) put(`cal:${calendar.id}`, `calendar_${calendar.id}`);
  }
  return ids;
}

/** De scanner levert grenzen; eigendom, leden en sessie-identiteit komen van het schrijfplan. */
async function writtenSource(input: WriteIFCInput, bytes: Uint8Array, index: StepIndex, scan: ForeignScanResult,
  stepIds: Readonly<Record<string, number>>, classes: Uint8Array, foreignMembers: readonly number[],
  unusedKeys?: readonly UnusedKeysOfTask[], writtenChunks: readonly number[] = [], references?: ForeignReferences,
  detached?: Detached, planningRepairRecords?: readonly number[]): Promise<IfcSource> {
  const schemaName = readFileSchemaName(new TextDecoder().decode(bytes.subarray(0, scan.chunkStarts[1])));
  if (!schemaName) throw new Error('mergeWriter: de geschreven kop mist het schema');
  const foreignObjectCount = classes.reduce((count, c) => count + (c > 1 ? 1 : 0), 0);
  return {
    bytes, sha256: await precomputeSha256(bytes), schemaName,
    chunkStarts: scan.chunkStarts, chunkIds: scan.chunkIds, classes, stepIds, foreignMembers,
    elementLinks: elementLinksByTask(scanElementLinks(index), stepIds),
    ...(unusedKeys && foreignObjectCount > 0 ? { unusedKeys } : {}),
    ...(foreignObjectCount > 0 ? { sourceSlots: scanSourceSlots(index, foreignOriginAmong(index, writtenChunks)) } : {}),
    ...(references && references.stepIds.length > 0 && foreignObjectCount > 0 ? { foreignReferences: references } : {}),
    ...(detached && foreignObjectCount > 0 ? { detached } : {}),
    ...(planningRepairRecords && foreignObjectCount > 0 ? { planningRepairRecords } : {}),
    foreign: foreignObjectCount > 0, foreignObjectCount, buildingModel: scan.buildingModel, lineEnding: scan.lineEnding, opened: input,
  };
}

/** Wat de uitvoercontrole (c) nodig heeft: de sessiekaart van de uitvoer, de schrijfklok van O1 en wat (c) doet met de slots
 *  die (b) herstelde (`RestoredOwnSlots`, met de ids van de uitvoer). Zonder (de bronbytes zelf terug, stuk 1) loopt (c)
 *  niet: die bytes schreef deze writer niet. */
export interface OwnOutputCheck extends RestoredOwnSlots, LiteralSourceSlots {
  readonly stepIds: Readonly<Record<string, number>>;
  readonly writtenAt: Date;
  /** De GlobalId die de lezer in de bron voor een weesrij aannam (`assumedRowGuid` op de lezing van de bron). */
  readonly sourceRowGuid: (taskId: string) => string | undefined;
  readonly rawOrphanTaskGuids?: Readonly<Record<string, unknown>>;
  readonly adoptedRelations?: ReadonlySet<number>;
  readonly restoredPsets?: ReadonlySet<number>;
  readonly projectPartyInSettings?: boolean;
  readonly carriedEmpty?: ReadonlyMap<number, Uint8Array>;
}

function adoptedRelations(index: StepIndex, cls: Classification, outcome: ForeignRuleOutcome, pinnedPsets: MergeIdPlan['pinnedPsets'],
  idMap: ReadonlyMap<string, number>, written: ReadonlyMap<number, OwnLine>, carriedPinned: ReadonlySet<number>,
  releasedPinned: ReadonlyMap<number, number>, replacements: ReadonlyMap<string, unknown>): ReadonlySet<number> {
  const adopted = new Set<number>();
  const sid = (chunk: number) => Number(index.id(chunk));
  const isP = (chunk: number) => cls.classes[chunk] === 1;
  const relatedAfter = (r: number) => {
    if (isP(r)) return written.get(sid(r))?.drop === false ? index.refsAt(r, 4) : [];
    if (outcome.dropped.has(sid(r))) return [];
    const lost = outcome.trimmed.get(sid(r));
    return index.refsAt(r, 4).filter(x => x >= 0 && !lost?.has(sid(x)));
  };
  for (const [id, pinned] of pinnedPsets) {
    if (pinned.ownRel || idMap.get(pinned.psetKey) !== id) continue;
    const rel = ownedRelation(index, index.chunkOf(String(id)), relatedAfter, x => sid(x) === pinned.owner);
    if (rel >= 0) adopted.add(sid(rel));
  }
  for (const id of outcome.trimmed.keys()) {
    const r = index.chunkOf(String(id));
    if (isP(r) || index.type(r) !== DEFINES) continue;
    const set = index.refAt(r, 5);
    if (set < 0 || (isP(set) && !carriedPinned.has(sid(set))) || index.type(set) !== 'IFCPROPERTYSET') continue;
    const kind = PSET_OWNER_KIND_BY_NAME.get(index.name(set) ?? '');
    const related = relatedAfter(r);
    if (kind === undefined || related.length !== 1 || cls.selection.inD[related[0]] !== 1 || !isOwnerOfKind(index.type(related[0]), kind)) continue;
    if (ownedRelation(index, set, relatedAfter, x => x === related[0]) === r) adopted.add(id);
  }
  const relatesAfter = (set: number, owner: number) => {
    for (let k = index.inStart(set); k < index.inEnd(set); k++) {
      const r = index.inSource(k);
      if (r >= 0 && index.inArg(k) === 5 && index.type(r) === DEFINES && relatedAfter(r).includes(owner)) return true;
    }
    return false;
  };
  for (const [released, owner] of releasedPinned) {
    const name = index.name(released) ?? '', kind = PSET_OWNER_KIND_BY_NAME.get(name);
    if ((kind !== 'project' && kind !== 'schedule') || replacements.has(`${sid(owner)}|${name}`)) continue;
    for (let c = 0; c < index.count; c++) {
      if (c === released || !index.isEntity(c) || index.type(c) !== 'IFCPROPERTYSET' || index.name(c) !== name || !relatesAfter(c, owner)) continue;
      const rel = isP(c) ? -1 : ownedRelation(index, c, relatedAfter, x => x === owner);
      if (rel >= 0 && !isP(rel)) adopted.add(sid(rel));
      break;
    }
  }
  return adopted;
}

function withAdoptedHistory(index: StepIndex, bytes: Uint8Array, changes: ForeignChange[], adopted: ReadonlySet<number>, owner: number | undefined,
  isP: (chunk: number) => boolean): ForeignChange[] {
  if (adopted.size === 0 || owner === undefined) return changes;
  const pieces = new Set<number>();
  for (const id of adopted) {
    const r = index.chunkOf(String(id));
    if (!isP(r)) pieces.add(id);
    const set = index.refAt(r, 5);
    if (set >= 0 && !isP(set)) pieces.add(Number(index.id(set)));
  }
  const out = changes.map(change => {
    if (change.kind !== 'gewijzigd' || !pieces.has(change.id)) return change;
    pieces.delete(change.id);
    const newBytes = withOwnerHistory(change.newBytes, owner);
    return newBytes ? { ...change, newBytes } : change;
  });
  const added: ForeignChange[] = [];
  for (const id of pieces) {
    const chunk = index.chunkOf(String(id)), oldBytes = bytes.slice(index.start(chunk), index.end(chunk));
    const newBytes = withOwnerHistory(oldBytes, owner);
    if (newBytes) added.push({ kind: 'gewijzigd', id, oldBytes, newBytes });
  }
  if (added.length === 0) return out;
  const unused = (change: ForeignChange) => change.kind === 'vervallen' && change.unusedKeyOfTask !== undefined;
  const at = (change: ForeignChange) => index.chunkOf(String(change.id));
  return [...[...out.filter(c => !unused(c)), ...added].sort((a, b) => at(a) - at(b)), ...out.filter(unused)];
}

/** Alleen voor proeven: de volledige uitvoercontrole van `prepareIfcWrite` op gegeven uitvoerbytes (ook een gemuteerde
 *  uitvoer). Gooit `MergeNeedsPhase2Error` zoals bij opslaan. */
export async function checkMergeOutput(bytes: Uint8Array, input: WriteIFCInput, source: IfcSource,
  own?: Omit<OwnOutputCheck, 'sourceRowGuid' | 'rawOrphanTaskGuids'>, changes: readonly ForeignChange[] = []): Promise<void> {
  const index = scanForeignStep(source.bytes), cls = classify(index);
  assertSameSource(index, cls, source);
  // Zoals bij opslaan: de GlobalId van een weesrij uit de lezing van de bron.
  const pristine = own && await pristineDomain(index, cls, source);
  const checked = own && pristine && { ...own, sourceRowGuid: assumedRowGuid(pristine), rawOrphanTaskGuids: pristine.baselineRawOrphanTaskGuids };
  const contact = await contactPlanOf(index, cls, source, input, () => pristineDomain(index, cls, source));
  const inFile = withFileContact(freeze(structuredClone(input), true), source, contact);
  await checkedBytes(bytes, inFile.input, inFile.source, index, cls, inFile.source.opened ?? inFile.input, undefined, checked, changes);
}

export async function matchesPlacedPlanning(index: StepIndex, bytes: Uint8Array, before: WriteIFCInput, input: WriteIFCInput,
  literalCalendarIds: readonly string[], stepIds: Readonly<Record<string, number>>, checked?: 'task-structure' | 'relations' | 'resources' | 'calendars' | 'project-settings'): Promise<boolean> {
  if (!nestedInOrder(index, input, stepIds)) return false;
  try {
    const scan = foreignScanFrom(index, classify(index), bytes);
    const parsed = await pristineFromScan(scan, bytes, before.project);
    await loadScratchDocumentContextFactory();
    const shown = openMergePlanning(parsed, 'uitvoer');
    const wanted = openMergePlanning({ ...input, ifcLiteralCalendarIds: [...literalCalendarIds] }, 'domein');
    return sameTaskStructure(wanted, shown) && sameRelations(wanted, shown) && (checked !== 'resources' || sameResources(wanted, shown))
      && planningCanon(wanted) === planningCanon(shown)
      && !unchangedPlanningNumberProblem(input, before, wanted, shown);
  } catch {
    return false;
  }
}

function nestedInOrder(index: StepIndex, input: WriteIFCInput, stepIds: Readonly<Record<string, number>>): boolean {
  const chunk = (key: string) => stepIds[key] === undefined ? -1 : index.chunkOf(String(stepIds[key]));
  const nestsIn = (parent: number, children: readonly string[]) => {
    if (parent < 0) return false;
    const nests: number[] = [];
    for (let r = index.inStart(parent); r < index.inEnd(parent); r++) {
      if (index.inArg(r) === 4 && index.type(index.inSource(r)) === 'IFCRELNESTS') nests.push(index.inSource(r));
    }
    if (!children.length) return nests.length === 0;
    if (nests.length !== 1) return false;
    const order = new Map(children.map((id, i) => [chunk(`task:${id}`), i]));
    let last = -1;
    for (let r = index.outStart(nests[0]); r < index.outEnd(nests[0]); r++) {
      if (index.outArg(r) !== 5) continue;
      const at = order.get(index.outTarget(r));
      if (at === undefined || at <= last) return false;
      last = at;
    }
    return last >= 0;
  };
  return nestsIn(chunk(`ws:${input.project.id}`), input.tasks.filter(task => !task.parentId).map(task => task.id))
    && input.tasks.every(task => nestsIn(chunk(`task:${task.id}`), task.childIds));
}

function sameTaskStructure(wanted: WriteIFCInput, shown: WriteIFCInput): boolean {
  return wanted.tasks.length === shown.tasks.length && wanted.tasks.every((task, i) => {
    const other = shown.tasks[i];
    return task.id === other.id && task.parentId === other.parentId && task.wbsCode === other.wbsCode
      && task.childIds.length === other.childIds.length && task.childIds.every((id, k) => id === other.childIds[k]);
  });
}

function sameRelations(wanted: WriteIFCInput, shown: WriteIFCInput): boolean {
  const guid = (input: WriteIFCInput, id: string) => {
    const seed = ifcObjectSeed('seq', id);
    return input.ifcGlobalIds?.[seed] ?? ifcGuid128(seed);
  };
  return wanted.sequences.length === shown.sequences.length && wanted.sequences.every((sequence, i) => {
    const other = shown.sequences[i];
    return guid(wanted, sequence.id) === guid(shown, other.id)
      && sequence.predecessorId === other.predecessorId && sequence.successorId === other.successorId && sequence.type === other.type
      && sequence.lagDays === other.lagDays && sequence.lagMinutes === other.lagMinutes && sequence.lagPercent === other.lagPercent
      && (sequence.lagUnit ?? 'WORKTIME') === (other.lagUnit ?? 'WORKTIME')
      && !!sequence.p6StartAtPredecessorFinishBoundary === !!other.p6StartAtPredecessorFinishBoundary;
  });
}

function sameResources(wanted: WriteIFCInput, shown: WriteIFCInput): boolean {
  const left = planningIdentityInput(wanted), right = planningIdentityInput(shown);
  const byTask = (input: WriteIFCInput) => {
    const groups = new Map<string, Omit<ResourceAssignment, 'id'>[]>();
    for (const { id: _id, ...value } of input.assignments) {
      const assignment = { ...value, curve: value.curve ?? 'UNIFORM' };
      const group = groups.get(assignment.taskId);
      if (group) group.push(assignment);
      else groups.set(assignment.taskId, [assignment]);
    }
    return groups;
  };
  const resources = (input: WriteIFCInput) => input.resources.map(resource => resource.availabilitySteps
    ? { ...resource, availabilitySteps: [...resource.availabilitySteps].sort((a, b) => a.from < b.from ? -1 : a.from > b.from ? 1 : 0) }
    : resource);
  const wantedAssignments = byTask(left), shownAssignments = byTask(right);
  return sameValue(resources(left), resources(right)) && wantedAssignments.size === shownAssignments.size
    && [...wantedAssignments].every(([task, group]) => sameValue(group, shownAssignments.get(task)));
}

/** Eén buffer uit de stukken van `assemble`: de enige kopie van de hele uitvoer. */
function concatParts(parts: readonly Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) { bytes.set(part, at); at += part.length; }
  return bytes;
}

/** De vaste uitvoercontrole van #918, ook voor ongewijzigd teruggegeven bronbytes. */
async function checkedBytes(bytes: Uint8Array, input: WriteIFCInput, source: IfcSource,
  index: StepIndex, cls: Classification, opened: WriteIFCInput, probe?: MergeProbe, own?: OwnOutputCheck,
  changes: readonly ForeignChange[] = []) {
  let actual: ReturnType<typeof validateMergeOutput>;
  let shown: WriteIFCInput, wanted: WriteIFCInput;
  let parsed: ImportResult;
  let outputScan: ForeignScanResult;
  let adopted: Readonly<Record<string, string>> | undefined;
  let repairRecords: readonly number[] | undefined;
  const writtenUnusedKeys = new Map<string, string[]>();
  const slotInput = own && input.recordedSourceFormat ? input : undefined;
  const readings = new Map<string, TaskTimeReading>();
  try {
    const planning = { stepIds: source.stepIds, before: opened, after: bytes === source.bytes ? opened : input,
      ...(source.opened ? {} : { byRank: true as const }) };
    const taskRestoration = source.detached && own && { pieces: source.detached.pieces, before: source.stepIds, after: own.stepIds };
    actual = validateMergeOutput(index, cls, source.bytes, bytes, { changes, planning, restoredPsets: own?.restoredPsets, taskRestoration });
    if (actual.problems.length) throw new MergeNeedsPhase2Error(actual.problems.map(detail => ({ kind: 'uitvoer-controle', detail })));
    const bindings = assignmentBindingProblems(index, cls, actual.index, planning);
    if (bindings.length) throw new MergeNeedsPhase2Error(bindings.map(detail => ({ kind: 'toewijzing-verschoven', detail })));
    outputScan = foreignScanFrom(actual.index, actual.classification, bytes);
    const { ifcPlanningRepairRecords, ...reread } = await pristineFromScan(outputScan, bytes, opened.project, writtenUnusedKeys, slotInput && readings, true);
    parsed = reread;
    repairRecords = ifcPlanningRepairRecords;
    const loadingPlanning = loadScratchDocumentContextFactory();
    if (loadingPlanning) await loadingPlanning;
    // ImportResult draagt ook TimeModel en opgeslagen datums: de echte openactie beslist daarover.
    shown = openMergePlanning(freeze(structuredClone(parsed), true), 'uitvoer');
    adopted = rereadTaskGlobalIds(input, shown, sharedSourceTaskGlobalIds(index, source.stepIds));
    if (adopted) input = { ...input, ifcGlobalIds: { ...input.ifcGlobalIds, ...adopted } };
    wanted = openMergePlanning(input.ifcUnreadableJson ? { ...input, ifcUnreadableJson: survivingUnreadableJson(input) } : input, 'domein');
  } catch (e) {
    if (e instanceof MergeNeedsPhase2Error) throw e;
    throw new MergeNeedsPhase2Error([{ kind: 'uitvoer-controle', detail: `uitvoer scannen of heropenen: ${String(e)}` }]);
  }
  const unusedKeys = unusedKeysFromRead(writtenUnusedKeys);
  const taskIds = input.tasks.map(t => t.id);
  const unusedProblem = droppedUnusedKeysProblem(source, index, changes, actual.index)
    ?? (own && (unusedKeysProblem(source, index, taskIds, unusedKeys, actual.index, own.stepIds)
    ?? duplicateAssignmentKeyProblem(source, index, taskIds, actual.index, own.stepIds)));
  if (unusedProblem) throw new MergeNeedsPhase2Error([{ kind: 'uitvoer-controle', detail: unusedProblem }]);
  if (typeof probe === 'function') {
    for (const [side, probeOpened] of [['uitvoer', shown], ['domein', wanted]] as const) {
      const copy = freeze(structuredClone(probeOpened), true);
      let result: WriteIFCInput;
      try { result = await probe(copy, side); }
      catch (e) { throw new MergeNeedsPhase2Error([{ kind: 'open-stappen-ontbreken', detail: `testfunctie veranderde de invoer of faalde: ${String(e)}` }]); }
      if (!result || result === copy) throw new MergeNeedsPhase2Error([{ kind: 'open-stappen-ontbreken', detail: 'de testfunctie deed niets of gaf de invoer terug' }]);
      // Foutnabootsing doorloopt ook de exacte getalcontrole; de vaste heropening blijft staan.
      if (side === 'uitvoer' && !sameValue(probeOpened, result)) {
        const problem = unchangedPlanningNumberProblem(input, opened, wanted, result);
        if (problem) throw new MergeNeedsPhase2Error([{ kind: 'ongewijzigd-getal', detail: problem }]);
      }
      if (planningCanon(probeOpened) !== planningCanon(result)) {
        throw new MergeNeedsPhase2Error([{ kind: 'planning-na-openen', detail: planningDifference(probeOpened, result) }]);
      }
    }
  }
  if (planningCanon(wanted) !== planningCanon(shown)) {
    throw new MergeNeedsPhase2Error([{ kind: 'planning-na-openen', detail: planningDifference(wanted, shown) }]);
  }
  const slotProblem = slotInput && own && taskTimeSlotProblem(slotInput, readings, parsed.milestonesAtDayEnd, own);
  if (slotProblem) throw new MergeNeedsPhase2Error([{ kind: 'planning-na-openen', detail: slotProblem }]);
  const numberProblem = unchangedPlanningNumberProblem(input, opened, wanted, shown);
  if (numberProblem) throw new MergeNeedsPhase2Error([{ kind: 'ongewijzigd-getal', detail: numberProblem }]);
  const carriedProblem = own?.carriedEmpty && carriedEmptyProblem(own.carriedEmpty, actual.index, bytes);
  if (carriedProblem) throw new MergeNeedsPhase2Error([{ kind: 'uitvoer-controle', detail: carriedProblem }]);
  // (c), als laatste: wat hiervoor al weigerde, houdt zijn soort.
  const problem = own ? ownOutputProblem(bytes, actual.index, actual.classification, index, cls, parsed, input, own) : undefined;
  if (problem) throw new MergeNeedsPhase2Error([{ kind: 'eigen-uitvoer', detail: problem }]);
  if (probe && typeof probe !== 'function') probe.onShown(structuredClone(shown));
  return { bytes, index: actual.index, classification: actual.classification, scan: outputScan, unusedKeys,
    ...(repairRecords ? { repairRecords } : {}),
    ...(adopted ? { adopted: { input, globalIds: adopted } } : {}) };
}

function rereadTaskGlobalIds(input: WriteIFCInput, shown: WriteIFCInput, twins: ReadonlyMap<string, string> | undefined) {
  if (!twins) return undefined;
  let adopted: Record<string, string> | undefined;
  for (const task of input.tasks) {
    const seed = ifcObjectSeed('task', task.id);
    const reread = shown.ifcGlobalIds?.[seed];
    if (twins.has(seed) && reread !== undefined && reread !== input.ifcGlobalIds?.[seed]) (adopted ??= {})[seed] = reread;
  }
  return adopted;
}

/**
 * Controle (c), PR 12a: de eigen groepen op projectniveau in de uitvoer (`ownGroups.ts`) zijn gelijk aan wat de writer
 * schrijft uit de herlezing van die uitvoer (`parsed`, de lezing die `checkedBytes` al deed), met dezelfde schrijfklok en
 * dezelfde keuzes voor de bronvorm als bij het schrijven, als boomvorm zonder GlobalId en owner history van psets en hun
 * leden en zonder vreemde leden; een baselinekop wel met zijn GlobalId, en `TaskGuids` helemaal (PR 12e). Zo leest elke geschreven groep terug tot precies wat de writer ervan maakt; een verschil kan alleen een fout van de
 * writer of de lezer zijn. Alleen de stukken die de writer schreef tellen (de regel van `validateMergeOutput`); geen tweede
 * scan of herlezing. Een slot in `own.slots` (daar zette (b) een bronwaarde terug) toetst (c) apart: op die regel staat
 * precies de bronwaarde (PR A, `restoredOwnGroupDifference`); de rest van zijn groep gewoon. Groepen in `own.skip` toetst
 * (c) helemaal niet: daar was zo'n slot niet eenduidig aan te wijzen.
 */
function ownOutputProblem(bytes: Uint8Array, out: StepIndex, outCls: Classification, sourceIndex: StepIndex, sourceCls: Classification,
  parsed: WriteIFCInput, input: WriteIFCInput, own: OwnOutputCheck): string | undefined {
  const view = indexView(out, i => {
    const original = sourceIndex.chunkOf(out.id(i));
    return original < 0 || sourceCls.classes[original] === 1 || own.adoptedRelations?.has(Number(out.id(i))) === true;
  });
  const adopted = new Map<number, OutLine>();
  for (const id of own.adoptedRelations ?? []) {
    const line = view.line(id), before = sourceIndex.argTokens(sourceIndex.chunkOf(String(id)));
    if (!line || !before) continue;
    if (line.args[2] !== before[2] || line.args[3] !== before[3]) return `#${id} draagt niet meer de naam en omschrijving uit de bron`;
    adopted.set(id, { ...line, args: line.args.map((arg, k) => (k === 2 || k === 3 ? '$' : arg)) });
  }
  const output = adopted.size === 0 ? view
    : { ...view, lines: [...view.lines].map(line => adopted.get(line.id) ?? line), line: (id: number) => adopted.get(id) ?? view.line(id) };
  const ids = mergeIdPlan(out, outCls, own.stepIds, parsed.calendar.id, bytes);
  const domainGuids = withOrphanRowGuids(input, own.sourceRowGuid).ifcGlobalIds ?? {};
  const reread = withOrphanRowGuids({ ...parsed, minuteModelPending: input.minuteModelPending },
    id => domainGuids[ifcObjectSeed('task', id)]);
  const formPlan = sourceFormPlan({ ...ids.plan, keptStructureMembers: keptStructureMembers(out, outCls, taskOfChunk(out, ids.bySource)) },
    parsed, parsed, out, own.stepIds);
  const rewrite = writeIfcMergeLines(reread, { ...formPlan, rawOrphanTaskGuids: own.rawOrphanTaskGuids,
    projectPartyInSettings: own.projectPartyInSettings ?? formPlan.projectPartyInSettings }, own.writtenAt);
  const carried = carriedPinnedRels(rewrite.idMap, ids.pinnedPsets);
  const rewritten = rewrite.lines.map(text => parseOutLine(text)).filter((l): l is OutLine => l !== undefined && !carried.has(l.id));
  return restoredOwnGroupDifference(output, linesView(rewritten, output.typeOf), own)?.detail;
}

export function openedOwnGroups(index: StepIndex, cls: Classification, plan: WriterMergeIds, pristine: ImportResult, opened: WriteIFCInput,
  stepIds: Readonly<Record<string, number>>, writtenAt: Date, pristineLines?: readonly OutLine[]): {
  ownGroups: Map<number, string>; secondFormsUnchanged: Set<string>;
} {
  const source = indexView(index, i => cls.classes[i] === 1);
  const members = ownGroupMembers(source);
  const out = new Map<number, string>(), forms = new Set<string>();
  if (members.size === 0) return { ownGroups: out, secondFormsUnchanged: forms };
  const rowGuid = assumedRowGuid(pristine);
  const trees = (lines: readonly OutLine[]) => ownGroupTrees(linesView(lines, source.typeOf));
  const linesFor = (d: WriteIFCInput) => writeIfcMergeLines(withOrphanRowGuids(d, rowGuid),
    sourceFormPlan(plan, pristine, d, index, stepIds), writtenAt).lines
    .map(text => parseOutLine(text)).filter((l): l is OutLine => l !== undefined);
  const read = trees(pristineLines ?? linesFor(pristine));
  const shown = trees(linesFor(sourceFormWhereUnchanged(opened, opened, pristine).input));
  const unchanged = (g: string) => (read.get(g) ?? []).join('\n') === (shown.get(g) ?? []).join('\n');
  const secondForms = new Set(SECOND_FORMS.values());
  for (const [id, group] of members) {
    if (secondForms.has(group) || !unchanged(group)) continue;
    const chunk = index.chunkOf(String(id));
    if (chunk >= 0) out.set(chunk, group);
  }
  const inSource = ownGroupTrees(source);
  for (const [pset, form] of SECOND_FORMS) if (inSource.has(form) && unchanged(form)) forms.add(pset);
  return { ownGroups: out, secondFormsUnchanged: forms };
}

/** Het merge-plan met de keuzes voor de bronvorm (fixronde 7 van #867): wat de planner niet wijzigde, in de vorm van de bron. */
function sourceFormPlan(plan: WriterMergeIds, pristine: WriteIFCInput, domain: WriteIFCInput, index: StepIndex,
  stepIds: Readonly<Record<string, number>>): WriterMergeIds {
  return {
    ...plan, sourceTaskTimes: sourceTaskTimes(pristine, domain, index, stepIds), sourceDayLagIds: sourceDayLagIds(pristine, domain, index, stepIds),
    sourceBandCalendarIds: sourceBandCalendarIds(pristine, domain, index, stepIds),
    sourceWeekRows: unchangedWeekRows(pristine, domain, index, stepIds),
    sourceBaselineHeadGuids: legacyBaselineHeadGuids(domain, plan.baselineHeads),
    rawOrphanTaskGuids: pristine.baselineRawOrphanTaskGuids,
  };
}

/** Trias 1107: gelijk aan opened is ongewijzigd; zonder opened geldt pristine, zoals in de verliesbewaking.
 * Eén doorloop over alle numerieke bladeren van de planning. Id-lijsten koppelen op id, baselineregels op taskId;
 * overige lijsten blijven op plek gekoppeld.
 * Toewijzings-ids worden niet opgeslagen (ifcReader.extractAssignments maakt ze opnieuw): hun identiteit is het
 * taak/resource-paar met een volgnummer voor dubbele voorkomens. Er verdwijnt geen dubbel object in een Map.
 * Verandert openen van het domein zelf het getal, dan geldt de bestaande vergelijking na dezelfde open-stappen.
 */
function unchangedPlanningNumberProblem(input: WriteIFCInput, opened: WriteIFCInput,
  wanted: WriteIFCInput, shown: WriteIFCInput): string | undefined {
  // Alleen de objectidentiteit en haar verwijzingen; geen getal wordt genormaliseerd.
  const view = (value: WriteIFCInput) => {
    const normalized = planningIdentityInput(value, 'number-check');
    return { ...normalized,
      sequences: normalized.sequences.map(sequence => sequence.lagDays === 0 ? { ...sequence, lagMinutes: sequence.lagMinutes ?? 0 } : sequence),
      resourceCalendars: (normalized.resourceCalendars ?? []).filter(c => c.id !== normalized.project.calendarId) };
  };
  [input, opened, wanted, shown] = [input, opened, wanted, shown].map(view);
  const field = (value: unknown, key: string): unknown => value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)[key] : undefined;
  const idOf = (value: unknown) => field(value, 'id');
  const taskIds = new Set([...opened.tasks, ...input.tasks].map(t => t.id));
  const taskIdByGuid = new Map<string, string | null>();
  for (const [seed, guid] of Object.entries(opened.ifcGlobalIds ?? input.ifcGlobalIds ?? {})) {
    if (!seed.startsWith('task:')) continue;
    const id = seed.slice(5);
    taskIdByGuid.set(guid, !taskIdByGuid.has(guid) || taskIdByGuid.get(guid) === id ? id : null);
  }
  const keyOf = (value: unknown, index: number, path: string): string => {
    if (path === 'planning.assignments') return `pair:${field(value, 'taskId')}\0${field(value, 'resourceId')}`;
    const taskId = field(value, 'taskId');
    if (/^planning\.baselines\[[\s\S]*\]\.tasks$/.test(path) && typeof taskId === 'string') {
      // Oude baseline-JSON zonder TaskGuids houdt na het wissen haar interne bron-id (#1104).
      // De lezer koppelt dat via ifcGuid aan de taak; gebruik alleen een eenduidig bekende bron-GUID.
      const stable = taskIds.has(taskId) ? taskId : taskIdByGuid.get(ifcGuid(taskId)) ?? taskId;
      return `task:${stable}`;
    }
    const id = idOf(value);
    return typeof id === 'string' || typeof id === 'number' ? `id:${id}` : `index:${index}`;
  };
  const indexed = (value: unknown, path: string, reference?: Map<string, unknown[]>) => {
    const map = new Map<string, unknown[]>();
    if (Array.isArray(value)) value.forEach((item: unknown, index) => {
      const key = keyOf(item, index, path), bucket = map.get(key) ?? [];
      bucket.push(item); map.set(key, bucket);
    });
    if (reference && /^planning\.baselines\[[\s\S]*\]\.tasks$/.test(path)) {
      for (const [key, rows] of reference) {
        const remaining = [...(map.get(key) ?? [])];
        // Eerst ALLE geheel gelijke voorkomens reserveren, pas daarna de rest op volgorde.
        // Anders kan een gewijzigde eerste dubbele rij de ongewijzigde tweede rij opsouperen.
        const exact = rows.map(row => {
          const at = remaining.findIndex(other => sameValue(row, other));
          return at < 0 ? undefined : { row: remaining.splice(at, 1)[0] };
        });
        map.set(key, exact.map(match => match ? match.row : remaining.shift()));
      }
    }
    return map;
  };
  function first(was: unknown, now: unknown, afterOpen: unknown, back: unknown, path: string, paired = false): string | undefined {
    if (typeof now === 'number') {
      if (now === was && now === afterOpen && now !== back) return `${path}: ${now} → ${JSON.stringify(back)}`;
    } else if (Array.isArray(now)) {
      const reference = indexed(now, path);
      const originalBefore = /^planning\.baselines\[[\s\S]*\]\.tasks$/.test(path) ? indexed(was, path) : undefined;
      const before = indexed(was, path, reference), normalized = indexed(afterOpen, path, reference), actual = indexed(back, path, reference);
      if (path === 'planning.resources' || path === 'planning.resourceCalendars') {
        for (const [key, items] of reference) {
          if (normalized.get(key)?.length !== items.length || actual.get(key)?.length !== items.length) {
            return `${path}[${key}]: tegenhanger ontbreekt of aantal voorkomens verschilt`;
          }
        }
        if ([...normalized.keys(), ...actual.keys()].some(key => !reference.has(key))) return `${path}: onverwachte tegenhanger`;
      }
      const seen = new Map<string, number>();
      for (let index = 0; index < now.length; index++) {
        const item: unknown = now[index], key = keyOf(item, index, path), occurrence = seen.get(key) ?? 0;
        seen.set(key, occurrence + 1);
        const itemPath = path === 'planning.tasks' ? `taak ${idOf(item)} (${field(item, 'name')})`
          : `${path}[${key}${occurrence ? `,${occurrence}` : ''}]`;
        const candidates = originalBefore?.get(key);
        // Bij niet meer herkenbare dubbele bronregels is een afwijkende uitvoer niet veilig te verklaren.
        // Exacte uitvoer blijft toegestaan; anders conservatief weigeren, ook als de planner datums wijzigde.
        if (candidates && candidates.length > 1 && !candidates.some(old => sameValue(old, item))
          && !sameValue(normalized.get(key)?.[occurrence], actual.get(key)?.[occurrence])) return `${itemPath}: dubbele baselineregels niet eenduidig te koppelen aan een afwijkende uitvoer`;
        const problem = first(before.get(key)?.[occurrence], item, normalized.get(key)?.[occurrence], actual.get(key)?.[occurrence], itemPath, true);
        if (problem) return problem;
      }
    } else if (now !== null && typeof now === 'object') {
      if (!paired && idOf(now) !== undefined && idOf(now) !== idOf(was)) return; // Nieuw/vervangen ding: niet ongewijzigd.
      for (const [key, value] of Object.entries(now)) {
        const problem = first(field(was, key), value, field(afterOpen, key), field(back, key), `${path}.${key}`);
        if (problem) return problem;
      }
    }
  }
  return first(opened, input, wanted, shown, 'planning');
}

function* refsInLine(line: OwnLine): Generator<number> {
  for (const arg of line.args) yield* refsOutsideText(arg);
}


function inSourceOrder(index: StepIndex, parent: number, at: number, written: readonly number[], foreign: readonly number[],
  byId: ReadonlyMap<number, OwnLine>): number[] {
  const names = new Map(written.map(id => {
    const line = byId.get(id);
    return [id, line ? stepText(line.args[NAME_POSITION[line.type] ?? 0]) : undefined] as const;
  }));
  const out = [...written], rest = new Set(foreign), anchored = new Set<number>();
  let after = -1;
  for (const c of index.refsAt(parent, at)) {
    const id = Number(index.id(c));
    if (rest.delete(id)) { out.splice(++after, 0, id); continue; }
    const name = index.name(c) ?? '';
    const match = out.findIndex(m => names.get(m) === name && !anchored.has(m));
    if (match >= 0) { anchored.add(out[match]); after = match; }
  }
  out.push(...rest);
  return out;
}

function unquote(token: string | undefined): string {
  const t = (token ?? '').trim();
  return t.startsWith("'") && t.endsWith("'") && t.length >= 2 ? t.slice(1, -1).replace(/''/g, "'") : '';
}

function carriedEmptyLines(index: StepIndex, bytes: Uint8Array, carried: ReadonlyMap<OwnLine, number>, remap: ReadonlyMap<number, number>,
  placed: { readonly block: readonly OutLine[]; readonly after: ReadonlyMap<number, readonly OutLine[]> }, textOf: (line: OutLine) => string): Map<number, Uint8Array> {
  const out = new Map<number, Uint8Array>();
  if (carried.size === 0) return out;
  const byOutId = new Map<number, OutLine>();
  for (const line of placed.block) byOutId.set(line.id, line);
  for (const moved of placed.after.values()) for (const line of moved) byOutId.set(line.id, line);
  const encoder = new TextEncoder();
  for (const [line, chunk] of carried) {
    if (line.drop) continue;
    const id = remap.get(line.id), placedLine = id === undefined ? undefined : byOutId.get(id);
    if (!placedLine) throw new MergeNeedsPhase2Error([{ kind: 'uitvoer-controle', detail: `de lege eigen waarde #${line.id} staat niet in de uitvoer` }]);
    const tokens = index.argTokens(chunk);
    const unchanged = tokens !== undefined && placedLine.id === Number(index.id(chunk)) && placedLine.type === index.type(chunk)
      && tokens.length === placedLine.args.length && tokens.every((token, k) => sameStepToken(token, placedLine.args[k]));
    out.set(placedLine.id, unchanged ? bytes.subarray(index.entityStart(chunk), index.end(chunk)) : encoder.encode(textOf(placedLine)));
  }
  return out;
}

function sameStepToken(a: string, b: string): boolean {
  const x = a.trim(), y = b.trim();
  if (x === y) return true;
  const p = /^([A-Z0-9_]*)\s*\(([\s\S]*)\)$/.exec(x), q = /^([A-Z0-9_]*)\s*\(([\s\S]*)\)$/.exec(y);
  if (!p || !q || p[1] !== q[1]) return false;
  const left = splitStepArgs(p[2]), right = splitStepArgs(q[2]);
  return left.length === right.length && left.every((token, k) => sameStepToken(token, right[k]));
}

function carriedEmptyProblem(carried: ReadonlyMap<number, Uint8Array>, out: StepIndex, bytes: Uint8Array): string | undefined {
  const decoder = new TextDecoder();
  for (const [id, expected] of carried) {
    const chunk = out.chunkOf(String(id));
    const found = chunk < 0 ? undefined : bytes.subarray(out.entityStart(chunk), out.end(chunk));
    if (found === undefined || found.length !== expected.length || found.some((byte, k) => byte !== expected[k])) {
      return `de gedragen lege eigen waarde #${id} staat niet ongewijzigd in de uitvoer: verwacht ${decoder.decode(expected)}, gevonden ${found ? decoder.decode(found) : 'niets'}`;
    }
  }
  return undefined;
}

function carryEmptyOwnValues(index: StepIndex, groups: readonly EmptyOwnPset[], pinned: ReadonlyMap<number, number>, lines: OwnLine[], byId: Map<number, OwnLine>,
  ownPsetsOf: Map<string, OwnPset>, ownerHistory: number | undefined, newIds: () => () => number,
  exists: (owner: number) => boolean): Map<OwnLine, number> {
  const carried = new Map<OwnLine, number>();
  if (groups.length === 0) return carried;
  const nextId = newIds();
  const add = (type: string, args: readonly string[], id = nextId()) => {
    const line = parseLine(`#${id}=${type}(${args.join(',')});`);
    lines.push(line);
    byId.set(line.id, line);
    return line;
  };
  const copy = (chunk: number) => {
    const line = add(index.type(chunk), index.argTokens(chunk)!);
    carried.set(line, chunk);
    return line;
  };
  const valueOf = (line: OwnLine) => propValue(line.args, t => decodeStepText(unquote(t)));
  for (const group of groups) {
    const name = index.name(group.pset) ?? '';
    const fixed = pinned.get(group.pset);
    const owners = fixed !== undefined ? [fixed] : group.owners.filter(exists);
    if (owners.length === 0) continue;
    const owns = owners.map(o => {
      const own = ownPsetsOf.get(`${index.id(o)}|${name}`);
      return own && !own.pset.drop ? own : undefined;
    });
    if (owns.every(own => own === undefined)) {
      const rel = fixed !== undefined ? group.rels[0] : group.rel;
      if (!group.onlyEmpty || rel < 0 || ownerHistory === undefined) continue;
      const props = group.props.map(copy);
      const psetArgs = [...index.argTokens(group.pset)!];
      psetArgs[1] = `#${ownerHistory}`;
      psetArgs[4] = formatRefs(props.map(p => p.id));
      const pset = add('IFCPROPERTYSET', psetArgs, fixed === undefined ? undefined : Number(index.id(group.pset)));
      const relArgs = [...index.argTokens(rel)!];
      relArgs[1] = `#${ownerHistory}`;
      relArgs[4] = formatRefs(owners.map(o => Number(index.id(o))));
      relArgs[5] = `#${pset.id}`;
      const own: OwnPset = { pset, propLines: props, rels: [add(DEFINES, relArgs)], props: new Map(props.map(p => [unquote(p.args[0]), valueOf(p)])) };
      for (const o of owners) ownPsetsOf.set(`${index.id(o)}|${name}`, own);
      carried.set(pset, group.pset).set(own.rels[0], rel);
      continue;
    }
    if (owners.length !== 1) continue;
    const own = owns[0]!;
    const missing = group.props.filter(p => !own.props.has(index.name(p) ?? ''));
    if (missing.length === 0) continue;
    const order = index.refsAt(group.pset, 4);
    const members = refList(own.pset.args[4]);
    for (const p of missing) {
      const line = copy(p);
      let at = 0;
      for (let j = order.indexOf(p) - 1; j >= 0 && at === 0; j--) {
        const before = index.name(order[j]);
        at = members.findIndex(id => byId.get(id)?.args[0] !== undefined && unquote(byId.get(id)!.args[0]) === before) + 1;
      }
      members.splice(at, 0, line.id);
      own.propLines.push(line);
      own.props.set(unquote(line.args[0]), valueOf(line));
    }
    const args = [...own.pset.args];
    args[4] = formatRefs(members);
    setArgs(own.pset, args);
    carried.set(own.pset, group.pset);
    const sourceRels = new Map(group.rels.map(rel => [Number(index.id(rel)), rel]));
    for (const rel of own.rels) {
      const chunk = sourceRels.get(rel.id) ?? (own.rels.length === 1 && group.rels.length === 1 ? group.rels[0] : undefined);
      if (chunk !== undefined) carried.set(rel, chunk);
    }
  }
  return carried;
}

/** De eigen psets van de writer per `eigenaar-id|psetnaam`, met hun property-regels en relaties. */
interface OwnPset { pset: OwnLine; propLines: OwnLine[]; rels: OwnLine[]; props: Map<string, string> }
function indexOwnPsets(lines: readonly OwnLine[], byId: ReadonlyMap<number, OwnLine>): Map<string, OwnPset> {
  const out = new Map<string, OwnPset>();
  for (const rel of lines) {
    if (rel.type !== DEFINES) continue;
    const pset = byId.get(refOf(rel.args[5]));
    if (!pset || pset.type !== 'IFCPROPERTYSET') continue;
    const name = unquote(pset.args[2]);
    const propLines = refList(pset.args[4]).map(id => byId.get(id)).filter((l): l is OwnLine => !!l);
    const props = new Map<string, string>();
    for (const p of propLines) props.set(unquote(p.args[0]), propValue(p.args, t => decodeStepText(unquote(t))));
    for (const owner of refList(rel.args[4])) {
      const key = `${owner}|${name}`;
      const have = out.get(key);
      if (have && have.pset === pset) have.rels.push(rel);
      else if (!have) out.set(key, { pset, propLines, rels: [rel], props });
    }
  }
  return out;
}

/** De properties van een pset in de bron: naam → de overige argumenten als tekst. */
function sourceProps(index: StepIndex, pset: number, keep: (p: number) => boolean = () => true): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of index.refsAt(pset, 4)) {
    if (p < 0 || !keep(p)) continue;
    const args = index.argTokens(p) ?? [];
    out.set(index.name(p) ?? '', propValue(args, stepText));
  }
  return out;
}

/**
 * De waarde van een property zoals de lezer haar ziet: het type en de waarde (een getal exact, tekst gedecodeerd), plus
 * `Description` en `Unit`. Zo is `IFCREAL(8)` gelijk aan `IFCREAL(8.)` (de writer schrijft sinds 2026-10-13 altijd een
 * punt) en `'caf\X2\00E9\X0\'` gelijk aan dezelfde tekst in een bestand met letterlijke codering.
 */
function propValue(args: readonly string[], text: (token: string) => string): string {
  const typed = (token: string | undefined): unknown => {
    const t = (token ?? '').trim();
    const m = /^([A-Z0-9_]+)\s*\(([\s\S]*)\)$/.exec(t);
    if (!m) return t.startsWith("'") ? ['', text(t)] : t;
    const inner = m[2].trim();
    if (inner.startsWith("'")) return [m[1], text(inner)];
    // Een getal exact als decimaal getal (fixronde 4, BLOKKEERT 4), niet via `Number`.
    return [m[1], decimalKey(inner) ?? inner];
  };
  return JSON.stringify([typed(args[1]), typed(args[2]), typed(args[3])]);
}

function sameProps(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}

function splitEditedSets(index: StepIndex, plan: WriterMergeIds, pinned: MergeIdPlan['pinnedPsets'], departures: Departures): WriterMergeIds {
  let keep: Map<string, number> | undefined;
  let guids: Map<string, string> | undefined;
  let reserved: Set<string> | undefined;
  for (const [id, pin] of pinned) {
    if (!pin.ownRel) continue;
    const set = index.chunkOf(String(id));
    for (let k = index.inStart(set); k < index.inEnd(set); k++) {
      const rel = index.inSource(k);
      if (rel < 0 || index.inArg(k) !== 5 || index.type(rel) !== DEFINES) continue;
      const moved = departures(rel);
      if (!('leave' in moved) || !moved.leave.has(pin.owner)) continue;
      (keep ??= new Map(plan.keep)).delete(pin.psetKey);
      (guids ??= new Map(plan.pinnedPsetGuids)).delete(pin.guidKey);
      const guid = index.decodedGlobalId(set);
      if (guid) (reserved ??= new Set(plan.reservedGlobalIds)).add(guid);
      break;
    }
  }
  return keep ? { ...plan, keep, pinnedPsetGuids: guids, reservedGlobalIds: reserved ?? plan.reservedGlobalIds } : plan;
}

function retainedBinding(index: StepIndex, member: number, name: string, owner: number, released: ReadonlyMap<number, number>): boolean {
  for (let k = index.inStart(member); k < index.inEnd(member); k++) {
    const set = index.inSource(k);
    if (set < 0 || index.inArg(k) !== 4 || released.get(set) === owner || index.type(set) !== 'IFCPROPERTYSET') continue;
    if (index.name(set) === name && psetOwners(index, set).includes(owner)) return true;
  }
  return false;
}

function clearedTaskProperty(index: StepIndex, name: string, pinned: PinnedPset): OwnLine | undefined {
  if (pinned.members.length !== 1) return;
  const [id] = pinned.members, prop = index.chunkOf(String(id));
  if (index.type(prop) !== 'IFCPROPERTYSINGLEVALUE') return;
  const args = [...(index.argTokens(prop) ?? [])];
  if (args.length !== 4) return;
  args[2] = '$';
  if (isEmptyOwnValue(name, index.name(prop) ?? '', args)) return parseLine(`#${id}=IFCPROPERTYSINGLEVALUE(${args.join(',')});`);
}

function ownRelationOf(index: StepIndex, pset: number, owner: number, isP: (chunk: number) => boolean): number {
  for (let k = index.inStart(pset); k < index.inEnd(pset); k++) {
    const rel = index.inSource(k);
    if (rel >= 0 && isP(rel) && index.type(rel) === DEFINES && index.inArg(k) === 5 && index.refsAt(rel, 4).includes(owner)) return rel;
  }
  return -1;
}

function psetRel(index: StepIndex, pset: number): number {
  for (let k = index.inStart(pset); k < index.inEnd(pset); k++) {
    const rel = index.inSource(k);
    if (rel >= 0 && index.type(rel) === DEFINES && index.inArg(k) === 5) return rel;
  }
  return -1;
}

/** De bron moet de bron zijn waaruit `ifcSource` kwam: dezelfde stukken met dezelfde ids en klassen. */
function assertSameSource(index: StepIndex, cls: Classification, source: IfcSource): void {
  let same = index.count === source.classes.length && cls.classes.every((c, i) => c === source.classes[i]);
  // Een gewone lus, zonder lijst van alle stuknummers (#804).
  for (let i = 0; same && i < index.count; i++) {
    const id = index.id(i);
    same = (id === '' ? -1 : Number(id)) === source.chunkIds[i];
  }
  if (!same) throw new Error('mergeWriter: de bronbytes passen niet bij ifcSource');
}

/** Het P-blok tussen de bronstukken (§4.10). */
function readPlanning(source: IfcSource, index: StepIndex, cls: Classification, scan: ForeignScanResult,
  block: readonly { id: number; text: string }[], taskIds: readonly number[], edits: ReadonlyMap<number, Uint8Array | null>, appended: readonly Uint8Array[] = []) {
  const alsoRead = new Set(scan.mixedPsetChunks);
  const skip = (i: number) => cls.classes[i] === 4 && i !== scan.projectContext && !alsoRead.has(i);
  const bytes = concatParts(assemble(source, index, cls, block.map(line => line.text), skip, edits, new Map(), appended));
  return readIFCWithXerReconstruction(new TextDecoder('utf-8').decode(bytes), {}, {
    planningTaskStepIds: new Set(taskIds.map(String)), projectDataInSettings: scan.projectNotP, stepTextCoding: foreignSourceTextCoding(source.bytes), textReadings: false,
  });
}

function assignmentPlacement(index: StepIndex, cls: Classification, stepIds: Readonly<Record<string, number>>, candidate: readonly OutLine[],
  departures: Departures): { block: OutLine[]; after: Map<number, OutLine[]> } {
  const roles = relationRoles(PROCESS)!;
  let insertAt = -1;
  for (let i = 0; i < index.count && insertAt < 0; i++) if (cls.classes[i] === 1) insertAt = i;
  if (insertAt < 0) insertAt = index.count - 1;
  const taskOf = new Map<number, string>();
  for (const [key, id] of Object.entries(stepIds)) if (key.startsWith('task:')) taskOf.set(id, key.slice(5));
  const block: OutLine[] = [], after = new Map<number, OutLine[]>();
  for (const line of candidate) {
    const task = line.type === PROCESS ? taskOf.get(refOf(line.args[roles.relating])) : undefined;
    const part = task === undefined ? undefined : departures.ownParts(task)?.find(p => p.guid === line.args[0]?.trim());
    const slot = part?.slot ?? (task === undefined ? undefined : departures.ownSlot(task));
    if (slot === undefined || slot === insertAt - 0.5) { block.push(line); continue; }
    const target = Math.floor(slot);
    const list = after.get(target);
    if (list) list.push(line); else after.set(target, [line]);
  }
  return { block, after };
}

function assemble(source: IfcSource, index: StepIndex, cls: Classification, block: readonly (string | Uint8Array)[],
  skip: (i: number) => boolean = () => false, edits: ReadonlyMap<number, Uint8Array | null> = new Map(),
  after: ReadonlyMap<number, readonly (string | Uint8Array)[]> = new Map(), appended: readonly Uint8Array[] = []): Uint8Array[] {
  const n = index.count;
  const bytes = source.bytes;
  const starts = source.chunkStarts;
  let insertAt = -1;
  for (let i = 0; i < n; i++) if (cls.classes[i] === 1) { insertAt = i; break; }
  if (insertAt < 0) insertAt = n - 1; // geen P-stuk: vóór de staart
  const parts: Uint8Array[] = [];
  let runStart = -1;
  const flush = (end: number) => {
    if (runStart >= 0 && end > runStart) parts.push(bytes.subarray(starts[runStart], starts[end]));
    runStart = -1;
  };
  const enc = new TextEncoder();
  const le = source.lineEnding;
  const BATCH = 2000;
  const linesOf = (list: readonly (string | Uint8Array)[]) => {
    let text: string[] = [];
    const out = () => {
      if (text.length > 0) parts.push(enc.encode(le + text.join(le)));
      text = [];
    };
    for (const line of list) {
      if (typeof line !== 'string') { out(); parts.push(enc.encode(le), line); continue; }
      text.push(line);
      if (text.length === BATCH) out();
    }
    out();
  };
  for (let i = 0; i < n; i++) {
    const moved = i > 0 ? after.get(i - 1) : undefined;
    if (moved) {
      flush(i);
      linesOf(moved);
    }
    if (i === insertAt) {
      flush(i);
      linesOf(block);
      for (const piece of appended) parts.push(enc.encode(le), piece);
    }
    if (cls.classes[i] === 1 || skip(i)) { flush(i); continue; }
    const edited = edits.get(i);
    if (edited !== undefined) {
      flush(i);
      if (edited) parts.push(edited);
      continue;
    }
    if (runStart < 0) runStart = i;
  }
  flush(n);
  return parts;
}

/** Een dagduur in de oude vormen van OPS, ook met een breuk, minteken of exponent. */
const DAY_FORM = /^-?P(?:0Y0M)?-?(\d+(?:\.\d+)?(?:e[-+]\d+)?)D$/;
/** De velden achter de slots van `SourceTaskTime`, uit de ene tabel van de verliesbewaking (`taskTimeSlotFields`): duur en
 *  rest elk apart (slots 4 en 18), de werkelijke duur (15), en elke speling apart (11 en 12). */
const DURATION_FIELDS = taskTimeSlotFields(4);
const REMAINING_FIELDS = taskTimeSlotFields(18);
const ACTUAL_FIELDS = taskTimeSlotFields(15);
const FREE_FLOAT_FIELDS = taskTimeSlotFields(11);
const TOTAL_FLOAT_FIELDS = taskTimeSlotFields(12);

/**
 * Per taak van `domain`: de slots die de writer in de dagvorm van de bron schrijft (`SourceTaskTime` in `ifcWriter.ts`;
 * fixronde 7 van #867, BLOKKEERT 1 en 4). Een slot doet mee als de bron daar een dagduur in de oude vorm had en de
 * planner het veld niet wijzigde (tegenover `pristine`, het domein zoals de lezer het las). Regel van Trias: wat OPS zelf
 * schreef en de planner niet wijzigde, blijft staan zoals in de bron; wijzigde hij het, dan geldt de writer.
 */
function sourceTaskTimes(pristine: WriteIFCInput, domain: WriteIFCInput, index: StepIndex, stepIds: Readonly<Record<string, number>>): ReadonlyMap<string, SourceTaskTime> {
  const before = new Map(pristine.tasks.map(t => [t.id, t]));
  const out = new Map<string, SourceTaskTime>();
  for (const task of domain.tasks) {
    const was = before.get(task.id);
    if (!was) continue;
    const same = (fields: readonly string[]) => fields.every(f => taskField(was, f) === taskField(task, f));
    // Ook een hele duur/rest blijft in dagvorm. Werkelijke duur en speling houden hun bestaande breukregel;
    // hele spelingen kunnen daarnaast een ExactFloat-record met minuten dragen, dat moet blijven staan.
    const daySlots = new Set<number>();
    const step = stepIds[`task:${task.id}`];
    const chunk = step === undefined ? -1 : index.chunkOf(String(step));
    for (let k = 0; chunk >= 0 && k < index.argCount(chunk); k++) {
      for (const tt of index.refsAt(chunk, k)) {
        if (index.type(tt) !== 'IFCTASKTIME') continue;
        for (const { text, arg } of durationTexts(index, tt)) {
          const m = DAY_FORM.exec(text);
          if (m && arg !== undefined && (arg === 4 || arg === 18 || !Number.isInteger(Number(m[1])))) daySlots.add(arg);
        }
      }
    }
    const exactDays = new Set<DayMeasureDurationKey>();
    if (same(DURATION_FIELDS) && daySlots.has(4)) exactDays.add('ScheduleDuration');
    if (same(REMAINING_FIELDS) && daySlots.has(18)) exactDays.add('RemainingTime');
    if (same(ACTUAL_FIELDS) && daySlots.has(15)) exactDays.add('ActualDuration');
    const exactFloat = new Set<'freeFloat' | 'totalFloat'>();
    if (same(FREE_FLOAT_FIELDS) && daySlots.has(11)) exactFloat.add('freeFloat');
    if (same(TOTAL_FLOAT_FIELDS) && daySlots.has(12)) exactFloat.add('totalFloat');
    if (exactDays.size > 0 || exactFloat.size > 0) out.set(task.id, { exactDays, exactFloat });
  }
  return out;
}

/** De relaties van `domain` met een lag die de planner niet wijzigde, en die de bron als gebroken dag in de oude vorm had
 *  (`WriterMergeIds.sourceDayLagIds`; fixronde 7 van #867, BLOKKEERT 4). */
function sourceDayLagIds(pristine: WriteIFCInput, domain: WriteIFCInput, index: StepIndex, stepIds: Readonly<Record<string, number>>): ReadonlySet<string> {
  const before = new Map(pristine.sequences.map(q => [q.id, q]));
  const out = new Set<string>();
  for (const seq of domain.sequences) {
    const was = before.get(seq.id);
    if (!was || LAG_VALUE_FIELDS.some(f => (was as unknown as Record<string, unknown>)[f] !== (seq as unknown as Record<string, unknown>)[f])) continue;
    const step = stepIds[`seq:${seq.id}`];
    const chunk = step === undefined ? -1 : index.chunkOf(String(step));
    const lag = chunk >= 0 ? index.refAt(chunk, 6) : -1;
    if (lag < 0 || index.type(lag) !== 'IFCLAGTIME') continue;
    for (const { text } of durationTexts(index, lag)) {
      const m = DAY_FORM.exec(text);
      if (m && !Number.isInteger(Number(m[1]))) out.add(seq.id);
    }
  }
  return out;
}

/**
 * De kalenders van `domain` die de planner niet wijzigde en die de bron als scalaire kalender met meer dan één blok had: één
 * `IFCWORKTIME` in `WorkingTimes` met een patroon van meer perioden (`WriterMergeIds.sourceBandCalendarIds`). Zo schreef OPS
 * van v2026.7.7 tot en met v2026.43.0 de kalender van een urentaak (fixronde 7 van #867, bevinding 6). Schrijft de writer
 * daar andere blokken dan de bron, dan weigert de verliesbewaking nog steeds.
 */
/**
 * De baselines waarvan de kop in de bron het GlobalId van OPS tot en met v2026.9.x heeft (`ifcGuid('baseline_ws_' + id)`,
 * zonder zout; het zout kwam in `0768132bb`). De huidige writer hasht met het project-id als zout; zonder deze lijst kreeg
 * de kop een ander GlobalId en weigerde de merge een ongewijzigd eigen bestand (fixronde 7 van #867, v2026.7.12).
 */
function legacyBaselineHeadGuids(domain: WriteIFCInput, baselineHeads: ReadonlyMap<string, number>): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const b of domain.baselines ?? []) {
    const guid = ifcGuid('baseline_ws_' + b.id);
    if (baselineHeads.has(guid)) out.set(b.id, guid);
  }
  return out;
}

function weekRowsOf(index: StepIndex, calendar: number): SourceWeekRow[] | undefined {
  const rows: SourceWeekRow[] = [];
  for (const time of index.refsAt(calendar, workCalendarSlots(index.argTokens(calendar) ?? []).workingTimes)) {
    if (time < 0 || !isWeekRow(index, time)) return undefined;
    const pattern = index.refAt(time, 3), recurrence = { args: index.argTokens(pattern)! };
    const days = [...new Set(parseIntList(recurrence.args[2]))].sort((a, b) => a - b);
    const periods = index.refsAt(pattern, 7).map(part => {
      const clocks = part >= 0 && index.type(part) === 'IFCTIMEPERIOD' ? index.argTokens(part)?.map(clock => periodMinutes(stepTextToken(clock))) : undefined;
      const start = clocks?.[0], end = clocks?.[1];
      return typeof start === 'number' && typeof end === 'number'
        ? { id: Number(index.id(part)), start, end: end <= start ? end + 24 * 60 : end } : undefined;
    });
    if (!days.length || days.some(day => day < 1 || day > 7) || !periods.length || !periods.every(period => period !== undefined)) return undefined;
    rows.push({ pattern: Number(index.id(pattern)), days, periods });
  }
  return rows;
}

function unchangedWeekRows(pristine: WriteIFCInput, domain: WriteIFCInput, index: StepIndex,
  stepIds: Readonly<Record<string, number>>): ReadonlyMap<string, readonly SourceWeekRow[]> {
  const read = planningIdentities(pristine).calendar, planned = planningIdentities(domain).calendar;
  const before = new Map([pristine.calendar, ...(pristine.resourceCalendars ?? [])].map(cal => [read.get(cal.id) ?? cal.id, cal]));
  const hoursPerWeekday = (cal: WorkCalendar) => JSON.stringify([
    [...cal.workDays].sort((a, b) => a - b), effectiveWorkTimeBands(cal), cal.workStartHour, cal.workEndHour, cal.boundedWorkingTimes]);
  const out = new Map<string, readonly SourceWeekRow[]>();
  for (const cal of [domain.calendar, ...(domain.resourceCalendars ?? [])]) {
    const was = before.get(planned.get(cal.id) ?? cal.id);
    const chunk = index.chunkOf(String(stepIds[`cal:${cal.id}`]));
    if (!was || chunk < 0 || hoursPerWeekday(was) !== hoursPerWeekday(cal)) continue;
    const rows = weekRowsOf(index, chunk);
    if (rows && rows.length > 1) out.set(cal.id, rows);
  }
  return out;
}

function sourceBandCalendarIds(pristine: WriteIFCInput, domain: WriteIFCInput, index: StepIndex, stepIds: Readonly<Record<string, number>>): ReadonlySet<string> {
  const a = planningIdentityInput(pristine), b = planningIdentityInput(domain), ids = planningIdentities(domain).calendar;
  const before = new Map([a.calendar, ...(a.resourceCalendars ?? [])].map(c => [c.id, c]));
  const after = new Map([b.calendar, ...(b.resourceCalendars ?? [])].map(c => [c.id, c]));
  const out = new Set<string>();
  for (const cal of [domain.calendar, ...(domain.resourceCalendars ?? [])]) {
    const id = ids.get(cal.id) ?? cal.id, was = before.get(id);
    if (!was || cal.workTime || JSON.stringify(was) !== JSON.stringify(after.get(id))) continue;
    const step = stepIds[`cal:${cal.id}`];
    const chunk = step === undefined ? -1 : index.chunkOf(String(step));
    const times = chunk >= 0 ? index.refsAt(chunk, workCalendarSlots(index.argTokens(chunk) ?? []).workingTimes) : [];
    if (times.length !== 1 || index.type(times[0]) !== 'IFCWORKTIME') continue;
    const pattern = index.refAt(times[0], 3);
    if (pattern >= 0 && index.type(pattern) === 'IFCRECURRENCEPATTERN' && index.refsAt(pattern, 7).length > 1) out.add(cal.id);
  }
  return out;
}
