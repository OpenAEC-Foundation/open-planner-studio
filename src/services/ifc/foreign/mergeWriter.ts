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
import { LAG_SLOT, lagValueSlot } from '../ifcLagTimeSlots';
import { lagTimeSlots, SEQUENCE_SLOT } from '../ifcSequenceSlots';
import { ifcGuid, ifcGuid128, ifcObjectSeed, plainWriteLiteralCalendarIds, writeIFCWithChoices, writeIfcMergeLines, writeIfcProjection, type SourceTaskTime, type WriteIFCInput, type WriterMergeIds } from '../ifcWriter';
import { ACTIVITY_CODE_ID_SUFFIX, OPS_APP_VERSION, PROP, PSET, ifcStr } from '../ifcPsets';
import { decodeStepText } from '../stepText';
import { ifcCompletionReal, IFC_TASK_STATUS_RUNNING, LEGACY_TASK_ARITY, TASK_SLOT, TASKTIME_SLOT, taskStatusArg } from '../ifcTaskSlots';
import { normalizeImportedProgress } from '@/services/importNormalize';
import { hasOwn, isRecord } from '@/utils/guards';
import { isLeafTask } from '@/utils/taskHierarchy';
import { parseIfcDuration } from '../isoDuration';
import { MAX_PROFILE_JSON_LENGTH, sanitizeSchedulingProfile, schedulingProfileToJson } from '../schedulingOptionsRead';
import { workCalendarSlots } from '../ifcWorkControlSlots';
import { relationRoles, slotTableNamed, slotTableOf } from '../ifcSlotTables';
import { classify, classifyAppendedPlanning, hasOwnOrigin, REGISTER_PSET_NAMES, type Classification } from './classify';
import { DURATION_SLOT_LABEL, durationForm } from './durationForms';
import { assumedRowGuid, orphanRowsWithoutId, sourceFormProblems, sourceFormWhereUnchanged, withOrphanRowGuids } from './sourceForm';
import { openedTaskTimes } from './openDerivedTaskTimes';
import {
  changedScopes, dateTimeTexts, decimalKey, slotFieldChanged, slotHasFields, durationTexts, LAG_VALUE_FIELDS, lossCheck, parseOutLine, partialDateTime, prepareLossSource, preserveAuxiliaryIdentities, pristineDomain, pristineFromScan, refsOutsideText, taskField,
  taskTimeSlotFields, type LossCheckInput, type LossDiff, type OutLine, type SlotEdit,
} from './lossCheck';
import { elementLinksByTask, scanElementLinks } from './elementLinks';
import { foreignOriginAmong, OWNED_BY_TABLE, scanSourceSlots, type SourcePieceSlots } from './sourceSlots';
import { keepsTarget, sourceEntity, sourceSlotArgs, writerReferences } from './sourceSlotWrite';
import { assignmentOrigin } from './assignmentOrigin';
import { foreignScanFrom, type ForeignScanResult } from './foreignScan';
import { readIFCWithXerReconstruction } from '../ifcReadWithXer';
import { assertSameSource, type IfcSource, type PreparedIfcWrite, type UnusedKeysOfTask } from './ifcSource';
export { assertSameSource };
import {
  droppedUnusedKeysProblem, duplicateAssignmentKeyProblem, foreignAssignmentKeyNamesForWriter, unusedKeysForWriter, unusedKeysFromRead, unusedKeysProblem,
} from './unusedKeys';
import { readFileSchemaName } from '../ifcReader';
import { precomputeSha256, sha256Prefix } from '@/services/xerSourceArchive';
import { appendIfcBytes, type IfcAppendBytes } from './ifcAppendBytes';
import { equalByteSpan } from '@/utils/equalByteSpan';
import { scanForeignStep } from './oldOwnHeader';
import { createWrittenStepRows, MAX_STEP_ID, prepareStepTailSource, StepIndex, stepTailData } from './stepScanner';
import { appendedStepIndex, appendedSuffixIndex, checkWrittenStepTail, packWrittenStepTail } from './mergeStepLayout';
import { DAY_MEASURE_DURATION_KEYS, roundDays, type DayMeasureDurationKey, type DayMeasureRecord } from '../dayMeasureIo';
import { dayMeasuresOfTask } from './openedDayMeasures';
import { MergeNeedsPhase2Error } from './mergeErrors';
export { MergeNeedsPhase2Error };
import { planningCanon, planningDifference, sameWrittenPlanning } from './planningCanon';
import { planningIdentities, planningIdentityInput } from './planningIdentity';
import { sameWriteValue } from './mergeEditIntent';
import { sameValue } from '@/utils/sameValue';
import { freeze } from 'immer';
import { openMergePlanning, openMergePlanningForVerification } from '@/state/ifcMergePlanning';
import { loadScratchDocumentContextFactory } from '@/state/runtime/scratchDocument';
import { taskTimeSlotProblem, type LiteralSourceSlots } from './taskTimeExpectation';
import type { TaskTimeReading } from '../ifcReader';
import { classifyVerifiedSuffix, proveWrittenPlanningTail, psetOwners, retainedAppendClaims, validateMergeOutput, type RetainedAppendClaims } from './mergeValidation';
import { assignmentBindingProblems, departuresOf, sourceDepartures, type Departure, type OwnBetween } from './departures';
import {
  detachedAfterWrite, renderedRestorations, restorablePieces, withoutRestoredMembers, withReturnedMembers, withReturnedSlots, type CarriedRelation, type Detached,
  type DetachedObject, type SourceView,
} from './detached';
import {
  AGGREGATES, CARRIED_RELATIONS, CONTROL, DECLARES, DEFINES, formatRefs, NESTS, parseLine, PROCESS, refList, refOf, relArgs, setArgs, SINGLE_MEMBERSHIP, writerLineWithoutEagerArgs,
  type OwnLine,
} from './ownLine';
import { applyForeignRule, emptyForeignReferences, goneStepIds, NOTHING_GONE, type ForeignChange, type ForeignReferences, type ForeignRuleOutcome } from './changeList';
import { foreignChangeList, foreignReferences, withoutReferences } from './foreignReferences';
import {
  SECOND_FORMS, indexView, linesView, ownGroupMembers, ownGroupTrees, restoredOwnGroupDifference, restoredOwnSlots, type RestoredOwnSlots,
} from './ownGroups';
import type { ImportResult } from '@/services/importTypes';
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

function editedPieces(index: StepIndex, changes: readonly ForeignChange[]): ReadonlyMap<number, Uint8Array | null> {
  const edits = new Map<number, Uint8Array | null>();
  for (const change of changes) {
    if (change.kind === 'vervallen' && change.unusedKeyOfTask !== undefined) continue;
    edits.set(index.chunkOf(String(change.id)), change.kind === 'gewijzigd' ? change.newBytes : null);
  }
  return edits;
}

function withLeaving(rule: ForeignRuleOutcome, leaving: ReadonlyMap<number, ReadonlySet<number>>, readAsOwn: ReadonlySet<number>,
  index: StepIndex): ForeignRuleOutcome {
  if (leaving.size === 0 && readAsOwn.size === 0) return rule;
  const dropped = new Set([...rule.dropped, ...readAsOwn]), trimmed = new Map(rule.trimmed);
  for (const [id, away] of leaving) {
    if (dropped.has(id)) continue;
    const chunk = index.chunkOf(String(id));
    const type = index.type(chunk);
    const lost = new Set([...(rule.trimmed.get(id) ?? []), ...away]);
    const related = index.refsAt(chunk, type === DEFINES ? 4 : relationRoles(type)!.related);
    if (related.every(m => lost.has(Number(index.id(m))))) {
      dropped.add(id);
      trimmed.delete(id);
    } else trimmed.set(id, lost);
  }
  return { ...rule, dropped, trimmed };
}

function ruleChangesOnly(changes: readonly ForeignChange[], rule: ForeignRuleOutcome, leaving: ReadonlyMap<number, ReadonlySet<number>>,
  readAsOwn: ReadonlySet<number>, index: StepIndex, bytes: Uint8Array): ForeignChange[] {
  return changes.flatMap((change): ForeignChange[] => {
    if (change.kind === 'teruggezet' || (change.kind === 'vervallen' && change.unusedKeyOfTask !== undefined)) return [change];
    if (readAsOwn.has(change.id)) return [];
    const away = leaving.get(change.id);
    if (!away) return [change];
    const dropped = rule.dropped.has(change.id);
    if (!dropped && !rule.trimmed.has(change.id)) return [];
    const chunk = index.chunkOf(String(change.id));
    let oldBytes: Uint8Array;
    try { oldBytes = withoutReferences(bytes, index.start(chunk), index.entityStart(chunk), index.end(chunk), away, index.entityLiteralQuotes(chunk)); } catch { return []; }
    return [dropped || change.kind === 'vervallen' ? { kind: 'vervallen', id: change.id, oldBytes } : { ...change, oldBytes }];
  });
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
}

/**
 * Het hoogste getal na een `#` in `bytes[start, end)`, overal: ook in commentaar en in strings, en stuurtekens tellen niet
 * mee (fixronde 8 van #867, knownbug 1100). Volgens de norm vallen stuurtekens overal weg; dan is `/* a *⏎/ #402=…;` geen
 * commentaar maar een entiteit die de scanner niet kent. Te hoog beginnen kan geen kwaad. Een getal boven `MAX_STEP_ID`
 * telt niet: de writer geeft geen id boven die grens uit, dus het kan niet botsen. Eén doorloop, zonder kopie.
 */
function highestHashNumber(bytes: Uint8Array, start: number, end: number): number {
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

/** Het id-plan uit de bron en haar `stepIds` (domeinsleutel → bron-#id). */
export function mergeIdPlan(index: StepIndex, cls: { readonly classes: Uint8Array; readonly selection: Pick<Classification['selection'], 'inD'> },
  stepIds: Readonly<Record<string, number>>, projectCalendarId: string,
  bytes: Uint8Array, retainedFirstId?: number, retained?: RetainedRawAppend): MergeIdPlan {
  const n = index.count;
  const isP = (i: number) => cls.classes[i] === 1;
  const inD = cls.selection.inD;
  const sid = (chunk: number) => Number(index.id(chunk));
  const first = retained ? retained.claims.index.count - 1 : 0;
  const projects = retained ? [...retained.ids.projects] : [];
  for (let i = first; i < n; i++) if (index.isEntity(i) && index.type(i) === 'IFCPROJECT') projects.push(i);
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
  let appSourceId = retained?.ids.plan.appSourceId;
  let appSourceChunk = appSourceId === undefined ? -1 : index.chunkOf(appSourceId);
  for (let i = retained ? n : 0; i < n; i++) {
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
    for (let i = first; i < n; i++) {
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
      if (equivalentOrg && sameArgsExceptRefs(index.argTokens(planningApp) ?? [], appArgs)) {
        appDuplicate = { retained: appSourceChunk, duplicate: planningApp, org: sharedOrg ? retainedOrg : dupOrg };
      } else {
        appSourceId = undefined;
        appSourceChunk = -1;
      }
    }
  }
  const reserved = new Set<number>();
  let maxNonP = retainedFirstId === undefined ? 0 : retainedFirstId - 1;
  for (let i = first; i < n; i++) {
    // Elk byte dat de merge letterlijk overneemt (elk stuk dat niet P is, ook kop en staart) telt mee voor het eerste
    // nieuwe id, ook een `#` in commentaar of een string (knownbug 1100). De P-stukken vervangt de writer helemaal
    // (`assemble`); wat (b) daaruit terugzet, is een token zonder commentaar. Telden zij mee, dan schoof elke opslag de ids op.
    if (retainedFirstId === undefined && !isP(i)) maxNonP = Math.max(maxNonP, highestHashNumber(bytes, index.start(i), index.end(i)));
    if (!index.isEntity(i)) continue;
    if (inD[i]) reserved.add(sid(i));
  }
  // Ook een vast id buiten D (het project als het P is) mag de reeks niet uitgeven.
  for (const id of keep.values()) reserved.add(id);
  if (appSourceId !== undefined) reserved.add(appSourceId);
  // De koppen van de eigen baselines (D) staan niet in `stepIds`; ze houden hun id via hun GlobalId. Een GlobalId dat
  // twee koppen delen, telt niet: dan is niet te zeggen welke kop bij welke baseline hoort.
  const baselineHeads = new Map<string, number>();
  const sharedHeadGuid = new Set<string>();
  for (let i = first; i < n; i++) {
    if (!inD[i] || !index.isEntity(i) || index.type(i) !== 'IFCWORKSCHEDULE') continue;
    const guid = index.globalId(i);
    if (!guid || !index.argTokens(i)?.includes('.BASELINE.')) continue;
    if (baselineHeads.has(guid)) sharedHeadGuid.add(guid);
    baselineHeads.set(guid, sid(i));
  }
  for (const guid of sharedHeadGuid) baselineHeads.delete(guid);
  const sourceTaskGlobalIds = sharedSourceTaskGlobalIds(index, stepIds);
  const plan: WriterMergeIds = {
    keep, firstId: maxNonP + 1, reserved, baselineHeads,
    ...(sourceTaskGlobalIds ? { sourceTaskGlobalIds } : {}),
    ...(projectIsP || projectChunk < 0 ? {} : { projectSourceId: sid(projectChunk) }),
    ...(appSourceId !== undefined ? { appSourceId } : {}),
  };
  return { plan, keep, bySource, reserved, baselineHeads, projects, ...(appDuplicate ? { appDuplicate } : {}) };
}

function sharedSourceTaskGlobalIds(index: StepIndex, stepIds: Readonly<Record<string, number>>): ReadonlyMap<string, string> | undefined {
  const taskGlobalIds = new Map<string, string>();
  const tasksPerGlobalId = new Map<string, number>();
  for (const [seed, stepId] of Object.entries(stepIds)) {
    if (!seed.startsWith('task:')) continue;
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

export interface MergeWriteOptions {
  readonly checkRename: true;
  readonly workerInput?: true;
  readonly authenticatedOpening?: true;
  readonly writeClock?: number;
  readonly retainedAppend?: RetainedRawAppend;
  readonly sourceScan?: { readonly bytes: Uint8Array; readonly index: StepIndex; readonly classification: Classification };
  readonly verifiedRename?: (prepared: PreparedIfcWrite, index: StepIndex, classification: Classification, projection?: FirstPlanningProjection,
    writtenInput?: WriteIFCInput, storedOutput?: WriteIFCInput) => void;
}

export interface FirstPlanningProjection {
  readonly input: WriteIFCInput;
  readonly plan: WriterMergeIds;
  readonly seconds: number;
  readonly written: ReturnType<typeof writeIfcProjection>;
  readonly placedIds: Pick<ReadonlyMap<number, number>, 'get'>;
  readonly exactPlacedRows?: true;
  readonly retained?: RetainedAppendClaims;
  readonly retainedBytes?: Uint8Array;
  readonly retainedPlan?: RetainedRawAppend;
}

export interface FirstPlanningTail {
  readonly bytes: Uint8Array;
  readonly writeClock: number;
  readonly prefixLength: number;
  readonly index: StepIndex;
  readonly retained: RetainedRawAppend;
  readonly roots: ReadonlySet<string>;
  readonly project: number;
  readonly owner: number;
  readonly nextId: number;
  readonly checksum?: IfcAppendBytes['checksum'];
  readonly literalCalendarIds: readonly string[];
  readonly finish: (bytes: Uint8Array, sha256: string, registerStamp: (bytes: Uint8Array) => void) => Promise<{
    prepared: PreparedIfcWrite; classification: Classification; projection: FirstPlanningProjection;
  }>;
}

export interface RetainedRawAppend {
  readonly claims: RetainedAppendClaims;
  readonly ids: MergeIdPlan;
  readonly scan: ForeignScanResult;
  readonly highestId: number;
  readonly digest: ReturnType<typeof sha256Prefix>;
  readonly stampPrefix: string;
}

export function prepareRetainedRawAppend(index: StepIndex, classification: Classification, bytes: Uint8Array,
  scan: ForeignScanResult): RetainedRawAppend {
  prepareStepTailSource(index);
  const digest = sha256Prefix(bytes.subarray(0, index.start(index.count - 1)));
  return { claims: retainedAppendClaims(index, bytes), ids: mergeIdPlan(index, classification, {}, '', bytes),
    scan, highestId: scan.chunkIds.reduce((high, id) => Math.max(high, id), 0),
    digest, stampPrefix: digest.digest(new TextEncoder().encode(index.lineEnding)) };
}

interface PreparedGuardedSource {
  readonly sha256: string;
  readonly opened: WriteIFCInput;
  readonly stepIds: IfcSource['stepIds'];
  readonly calendarId: string;
  readonly ids: MergeIdPlan;
  readonly plan: WriterMergeIds;
  readonly scan: ForeignScanResult;
  readonly pristine: ImportResult;
  readonly projection: {
    readonly lines: readonly OwnLine[];
    readonly writerLines?: readonly OutLine[];
    readonly raw: ReadonlyMap<number, WrittenPiece>;
    readonly owner?: number;
    readonly idMap: ReadonlyMap<string, number>;
    readonly literalCalendarIds: readonly string[];
    readonly sourceDayLagIds?: ReadonlySet<string>;
    readonly chosen: readonly Pick<SlotEdit, 'id' | 'arg' | 'token'>[];
  };
  readonly groups: ReturnType<typeof openedOwnGroups>;
  readonly loss: ReturnType<typeof prepareLossSource>;
}

const preparedGuardedSources = new WeakMap<StepIndex, PreparedGuardedSource>();

function stableSourceClock(input: WriteIFCInput): boolean {
  return !!input.project.startDate && (input.baselines ?? []).every(baseline => !!baseline.createdAt);
}

export async function writeIfcMerge(input: WriteIFCInput, source: IfcSource, probe?: OpenMergePlanning): Promise<Uint8Array> {
  return (await prepareIfcWrite(input, source, probe)).bytes;
}

/** De ene schrijfingang: gecontroleerde uitvoer in één buffer, digest en bronmetadata van de geschreven versie (§4.8).
 *  `observe`, alleen voor proeven: wat (c) bij deze opslag doet met de slots die (b) terugzette, precies zoals de opslag het
 *  aan (c) geeft. */
export function prepareIfcWrite(input: WriteIFCInput, source: IfcSource, probe: undefined,
  observe: undefined, options: MergeWriteOptions & { readonly deferAppend: true }): Promise<PreparedIfcWrite | FirstPlanningTail>;
export function prepareIfcWrite(input: WriteIFCInput, source: IfcSource, probe?: OpenMergePlanning,
  observe?: (restored: OwnOutputCheck) => void, options?: MergeWriteOptions): Promise<PreparedIfcWrite>;
export async function prepareIfcWrite(input: WriteIFCInput, source: IfcSource, probe?: OpenMergePlanning,
  observe?: (restored: OwnOutputCheck) => void, options?: MergeWriteOptions & { readonly deferAppend?: true }):
  Promise<PreparedIfcWrite | FirstPlanningTail> {
  const rename = options;
  input = freeze(rename?.workerInput ? input : structuredClone(input), true);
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
  const sourceScan = rename?.sourceScan?.bytes === source.bytes ? rename.sourceScan : undefined;
  const index = sourceScan?.index ?? scanForeignStep(source.bytes);
  const cls = sourceScan?.classification ?? classify(index);
  index.cachePlanningArgs(cls.classes);
  if (!rename?.authenticatedOpening || !sourceScan) assertSameSource(index, cls, source);
  // Stuk 1: de canon is dezelfde maat als de verliesbewaking. Ook teruggedraaide bewerkingen
  // mogen de bron letterlijk teruggeven; dit staat vóór herkomst-/project-/verstopt-stukregels.
  if (source.opened && sameWrittenPlanning(input, source.opened)) {
    if (rename && !probe && await precomputeSha256(source.bytes) !== source.sha256) {
      throw new Error('mergeWriter: de ongewijzigde bron heeft een andere vingerafdruk');
    }
    if (!sourceScan) await checkedBytes(source.bytes, input, source, index, cls, source.opened, probe);
    else if (globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__) await checkUnchangedInOracle(source.bytes, input, source, index, cls, source.opened, probe);
    return { bytes: source.bytes, sha256: source.sha256, source,
      literalCalendarIds: input.ifcLiteralCalendarIds ?? [] };
  }

  // Eén schrijfklok voor O0, O1 en de uitvoercontrole (c): die herschrijft de herlezing met dezelfde klok.
  const writtenAt = rename?.writeClock === undefined ? new Date() : new Date(rename.writeClock);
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
  const opened = source.opened;
  const normalizeOwnedPlanning = !!(opened && rename && !source.sourceSlots?.size && !input.recordedSourceFormat);
  const firstModelPlan = !!(rename && source.buildingModel && opened?.tasks.length === 0 && cls.counts.P === 0);
  const cacheable = sourceScan && !probe && opened && stableSourceClock(opened) && !opened.xerSourceArchive
    && !source.detached && !source.sourceSlots?.size && !source.unusedKeys?.length;
  const projectCalendarId = input.calendar.id;
  const previous = cacheable ? preparedGuardedSources.get(index) : undefined;
  const preparedSource = previous?.sha256 === source.sha256 && previous.calendarId === projectCalendarId
    && sameWriteValue(previous.stepIds, source.stepIds) && sameWriteValue(previous.opened, opened) ? previous : undefined;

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
  const retainedAppend = firstModelPlan && rename?.retainedAppend?.claims.index === index
    ? rename.retainedAppend : undefined;
  const retainedIds = retainedAppend && Object.keys(source.stepIds).every(seed => seed.startsWith('proj:')) ? retainedAppend.ids : undefined;
  const ids = preparedSource?.ids ?? retainedIds ?? mergeIdPlan(index, cls, source.stepIds, projectCalendarId, source.bytes);
  const { keep, bySource, reserved, baselineHeads, projects } = ids;
  const plan: WriterMergeIds = preparedSource?.plan ?? {
    ...ids.plan,
    unusedAssignmentKeys: unusedKeysForWriter(source, index),
    foreignAssignmentKeyNames: foreignAssignmentKeyNamesForWriter(source, index),
  };
  if (projects.length > 1) caseAt('meer-projecten', projects[1], `${projects.length} keer IfcProject`);
  const gone = goneStepIds(source.stepIds, input);
  const references = gone.size > 0 ? source.foreignReferences ?? foreignReferences(index, cls.classes, source.bytes, cls.selection.inD)
    : emptyForeignReferences();
  const rule = applyForeignRule(references, gone, source.unusedKeys);
  const sourcePlanningLimit = cls.counts.P ? n : 0;
  const independentNewPlanning = firstModelPlan && !probe && !source.detached && !sourceSlots?.size && !source.unusedKeys?.length
    && !cls.counts.C && !cls.counts.A && !cls.foreignMembers.length && !keep.size && !baselineHeads.size;
  // Een verstopt stuk vóór een P-stuk (#886): het commentaar ervóór gaat met het P-stuk weg.
  for (let i = 0; i < sourcePlanningLimit; i++) {
    if (!index.isEntity(i) || !isP(i)) continue;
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
  for (let i = 0; i < sourcePlanningLimit; i++) {
    if (!index.isEntity(i) || !isP(i)) continue;
    // De duur: alleen een vorm van de lijst (`durationForms.ts`) mag blijven; al het andere weigert (fixronde 6).
    for (const { text, slot } of durationTexts(index, i)) {
      if (durationForm(text, slot)) continue;
      const temporary = text.includes(',') ? ' Tijdelijk, tot de fix van knownbug 1029 in main staat.' : '';
      caseAt('duur-deels-gelezen', i, `${label(i)}: ${DURATION_SLOT_LABEL[slot]} '${text}' staat niet op de lijst van vormen die de lezer`
        + ` exact leest.${temporary}`);
    }
    for (const { text, kind, oldClock } of dateTimeTexts(index, i)) {
      const part = partialDateTime(text, kind, oldClock);
      const what = kind === 'tijd' ? 'de tijd' : kind === 'datum' ? 'de datum' : 'de datum-tijd';
      if (part === 'zone') {
        caseAt('tijd-deels-gelezen', i, `${label(i)}: ${what} '${text}' heeft een tijdzone; de lezer leest alleen de kloktijd (knownbug 1031)`);
      } else if (part === 'vorm' && kind === 'datum') {
        caseAt('tijd-deels-gelezen', i, `${label(i)}: ${what} '${text}' is geen datum in de vorm JJJJ-MM-DD; de lezer neemt de eerste tien tekens (knownbug 1031)`);
      } else if (part === 'vorm') {
        caseAt('tijd-deels-gelezen', i, `${label(i)}: ${what} '${text}' heeft geen vorm die de lezer kent; hij leest haar anders (knownbug 1031)`);
      }
    }
  }

  // Een al geweigerde bronklok mag niet alsnog door normalisatie in de writer
  // een andere, ongeclassificeerde precisiefout veroorzaken.
  if (cases.some(c => c.kind === 'tijd-deels-gelezen')) throw new MergeNeedsPhase2Error(cases);

  // ── 2–6. De regels van de writer voor een domein, met de bewaarde en gemengde relaties en de vreemde leden. De merge
  // doet dit voor het bewerkte domein (O1) en voor het domein zoals de lezer het las (O0, de verliesbewaking). ──
  const keptD = new Set(keep.values());
  function buildLines(input: WriteIFCInput, caseAt: (kind: MergePhase2Kind, chunk: number, detail: string) => void, rule: ForeignRuleOutcome,
    departures: (relation: number) => Departure, before?: ReadonlyMap<number, WrittenPiece>, changed: ReadonlySet<string> = new Set()) {
    // ── 2. Het domein ──
    const comparison = sourcePlanningLimit ? planningIdentityInput(input) : input;
    const sourceIds = planningIdentities(source.opened ?? pristine);
    const resourceId = (id: string) => sourceIds.resource.get(id) ?? id;
    const calendarId = (id: string) => sourceIds.calendar.get(id) ?? id;
    const tasks = new Map(comparison.tasks.map(t => [t.id, t]));
    const resources = new Map(comparison.resources.map(r => [r.id, r]));

    // ── 3. De writer ──
    // Wat de planner niet wijzigde, in de vorm van de bron (fixronde 7, `SourceTaskTime`).
    const formPlan = writerPlan(input, !!before);
    const writerInput = withOrphanRowGuids(input, rowGuid);
    const projected = firstModelPlan && before && (rename?.verifiedRename || rename?.deferAppend)
      ? writeIfcProjection(writerInput, writtenAt, formPlan, !!retainedAppend && independentNewPlanning)
      : undefined;
    const written = projected ?? writeIfcMergeLines(writerInput, formPlan, writtenAt);
    const lines = written.lines.map(independentNewPlanning && before ? writerLineWithoutEagerArgs : parseLine);
    const writerLines = !before && source.opened ? lines.map(({ id, type, args }) => ({ id, type, args })) : undefined;
    const byId = new Map<number, OwnLine>();
    for (const line of lines) {
      if (byId.has(line.id)) throw new Error(`mergeWriter: de writer gaf #${line.id} twee keer uit`);
      byId.set(line.id, line);
    }
    const outIdOf = (key: string) => written.idMap.get(key);
    const scheduleOut = outIdOf('_worksched');

    /** De baseline-koppen die met hun bron-id in de uitvoer staan (`baselineHeads`). */
    const keptHeads = new Set<number>();
    for (const [key, id] of written.idMap) if (key.startsWith('_baseline_ws_') && reserved.has(id)) keptHeads.add(id);

    const raw = new Map<number, WrittenPiece>();
    const chosen: (Pick<SlotEdit, 'id' | 'arg' | 'token'> & { readonly literalQuotes: boolean })[] = [];
    const released: number[] = [];
    const carried = (id: number) => isP(index.chunkOf(String(id)));
    const fromSource = (line: OwnLine, sourceChunk: number, piece: SourcePieceSlots, prior: readonly string[] | undefined,
      object: string | undefined)
      : readonly string[] | undefined => {
      const table = slotTableOf(line.type, line.args);
      if (!table || table.naam !== piece.table || line.args.length !== table.slots.length) return undefined;
      if (before && prior?.length !== line.args.length) return undefined;
      const writtenArgs = line.args, type = line.type;
      line.type = sourceEntity(table, piece, line.type);
      const literalQuotes = index.entityLiteralQuotes(sourceChunk);
      setArgs(line, sourceSlotArgs(table, piece, writtenArgs, prior,
        k => (object === undefined ? false : slotFieldChanged(type, k, object, changed, input, formPlan.sourceDayLagIds) || (slotHasFields(type, k) ? false : undefined)), carried), literalQuotes);
      line.args.forEach((token, arg) => {
        if (token === writtenArgs[arg]) return;
        chosen.push({ id: line.id, arg, token, literalQuotes });
        if (keepsTarget(table, arg, token, carried)) released.push(...refsOutsideText(writtenArgs[arg]));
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
      const args = fromSource(line, index.chunkOf(String(line.id)), piece, prior?.args, object);
      if (!args) continue;
      const ownedLine = byId.get(ownedRef);
      const ownedChunk = owner ? index.chunkOf(String(refOf(piece.slots.get(owner.slot)))) : -1;
      const owned = ownedLine && !ownedLine.drop
        ? fromSource(ownedLine, ownedChunk, piece.owned!, prior?.owned, object) : undefined;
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
    const leaving = new Map<number, Set<number>>();
    const leave = (r: number, away: readonly number[]) => {
      if (away.length === 0) return;
      let set = leaving.get(sid(r));
      if (!set) leaving.set(sid(r), set = new Set());
      for (const m of away) set.add(sid(m));
    };

    for (let r = 0; r < sourcePlanningLimit; r++) {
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
      const away: number[] = [];
      for (const m of members) {
        const id = sid(m);
        if (departure.leave.has(id)) away.push(m);
        else bag.add(id);
      }
      if (type === PROCESS && departure.ownSkip) ownSkips.set(sid(relating), departure.ownSkip);
      leave(r, away);
    }

    // De taken die niet aan het D-schema mogen: zelf of via een voorouder in een relatie van een ander werkschema.
    const notInSchedule = new Set<number>();
    if (otherScheduleTasks.size) {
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
    }

    const existingMembership = mixedMembers.size || notInSchedule.size || [...noOwnRel.values()].some(set => set.size > 0);
    for (const line of existingMembership ? lines : []) {
      const pos = relArgs(line.type);
      if (!pos) continue;
      const relating = refOf(line.args[pos.relating]);
      const before = refList(line.args[pos.related]);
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
      if (after.length === before.length) continue;
      if (after.length === 0) line.drop = true;
      else {
        const args = [...line.args];
        args[pos.related] = formatRefs(after);
        setArgs(line, args);
      }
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
      let next = plan.firstId;
      for (const line of lines) if (line.id >= next) next = line.id + 1;
      const nextId = () => { while (reserved.has(next)) next++; return next++; };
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
        for (const line of own) {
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
          const literalQuoteArgs = hasWrittenArgs && own[0].literalQuoteArgs ? new Set(own[0].literalQuoteArgs) : undefined;
          const line: OwnLine = { id: nextId(), type: sourceEntity(table, piece, type), args: hasWrittenArgs ? writtenArgs : [], text: '', drop: false, literalQuoteArgs };
          for (const arg of [roles.relating, roles.related]) literalQuoteArgs?.delete(arg);
          setArgs(line, sourceSlotArgs(table, piece, writtenArgs), index.entityLiteralQuotes(r));
          byId.set(line.id, line);
          const anchor = own[0];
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

    // ── 5. Gemengde psets (§4.6 b): ongewijzigd ⇒ geen eigen pset voor dat D-object ──
    let ownPsetsOf: ReturnType<typeof indexOwnPsets> | undefined;
    const ownPset = (owner: number, name: string) => (ownPsetsOf ??= indexOwnPsets(lines, byId)).get(`${owner}|${name}`);
    for (let r = 0; r < sourcePlanningLimit; r++) {
      if (!index.isEntity(r) || isP(r) || index.type(r) !== DEFINES || rule.dropped.has(sid(r))) continue;
      const pset = index.refAt(r, 5);
      if (pset < 0 || index.type(pset) !== 'IFCPROPERTYSET') continue;
      const name = index.name(pset) ?? '';
      // Alleen bij een pset van het register is een gemengde pset mogelijk.
      if (!REGISTER_PSET_NAMES.has(name)) continue;
      const owners = index.refsAt(r, 4).filter(x => x >= 0 && inD[x] && !rule.gone.has(sid(x)));
      if (owners.length === 0) continue;
      const want = sourceProps(index, pset);
      for (const owner of owners) {
        const own = ownPset(sid(owner), name);
        if (!own || own.rels.some(rel => refList(rel.args[4]).length !== 1) || !sameProps(own.props(), want)) {
          caseAt('gemengde-relatie', r, `${label(r)}: de pset ${name} van ${label(owner)} veranderde (of de writer deelt haar)`);
          continue;
        }
        own.pset.drop = true;
        for (const p of own.propLines) p.drop = true;
        for (const rel of own.rels) rel.drop = true;
      }
    }

    // ── 6. Vreemde leden aan de eigen pset of template hangen ──
    const extraPsets = new Map<string, { owner: number; pset: number; rel: number; members: number[] }>();
    const outFields = new Set((input.customFieldDefs ?? []).map(d => d.name));
    const outCodes = new Map((input.activityCodeTypes ?? []).map(t => [t.name, new Set(t.values.map(v => v.code))]));
    // Dezelfde regels als `ownProperty` en `ownTemplateProperty` in `classify.ts`, met de structuur van de uitvoer.
    const readAsOwn = (m: number, setName: string, inTemplate: boolean): boolean => {
      const name = index.name(m) ?? '';
      const type = index.type(m);
      if (inTemplate) {
        if (type !== 'IFCSIMPLEPROPERTYTEMPLATE') return false;
        return setName === PSET.CustomFields ? outFields.has(name) : outCodes.has(name);
      }
      if (setName === PSET.CustomFields) return type === 'IFCPROPERTYSINGLEVALUE' && outFields.has(name);
      if (setName === PSET.ActivityCodes) {
        if (type === 'IFCPROPERTYSINGLEVALUE' && name.endsWith(ACTIVITY_CODE_ID_SUFFIX)) {
          return outCodes.has(name.slice(0, -ACTIVITY_CODE_ID_SUFFIX.length));
        }
        return type === 'IFCPROPERTYENUMERATEDVALUE' && (outCodes.get(name)?.has((index.enumValues(m) ?? [])[0] ?? '\u0000') ?? false);
      }
      return false;
    };
    const readAsOwnMembers = new Set<number>();
    for (const m of cls.foreignMembers) {
      for (let k = index.inStart(m); k < index.inEnd(m); k++) {
        const parent = index.inSource(k);
        if (parent < 0 || !isP(parent)) continue;
        const ptype = index.type(parent);
        const name = index.name(parent) ?? '';
        const owners = ptype === 'IFCPROPERTYSET' && index.inArg(k) === 4 ? psetOwners(index, parent) : undefined;
        if (owners && owners.length !== 1) {
          caseAt('vreemd-lid', m, `${label(m)} hoort bij ${label(parent)} met ${owners.length} eigenaren`);
          continue;
        }
        if (readAsOwn(m, name, ptype === 'IFCPROPERTYSETTEMPLATE')) {
          readAsOwnMembers.add(sid(m));
          continue;
        }
        if (owners) {
          const own = ownPset(sid(owners[0]), name);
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
          const args = [...own.pset.args];
          args[4] = formatRefs([...refList(args[4]), sid(m)]);
          setArgs(own.pset, args);
        } else if (ptype === 'IFCPROPERTYSETTEMPLATE' && index.inArg(k) === 6) {
          const tmpl = lines.find(l => !l.drop && l.type === 'IFCPROPERTYSETTEMPLATE' && unquote(l.args[2]) === name);
          if (!tmpl) {
            caseAt('vreemd-lid', m, `${label(m)} hoort bij het template ${name}, maar de writer schrijft dat niet`);
            continue;
          }
          const args = [...tmpl.args];
          args[6] = formatRefs([...refList(args[6]), sid(m)]);
          setArgs(tmpl, args);
        }
      }
    }

    if (extraPsets.size > 0) {
      let next = Math.max(plan.firstId - 1, ...lines.map(l => l.id)) + 1;
      const nextId = () => { while (reserved.has(next)) next++; return next++; };
      const ownerHistory = written.idMap.get('_owner');
      for (const extra of extraPsets.values()) {
        const text = (chunk: number, arg: number) => ifcStr(index.tokenText(chunk, index.argTokens(chunk)?.[arg]));
        const psetId = nextId();
        lines.push(parseLine(`#${psetId}=IFCPROPERTYSET(${text(extra.pset, 0)},#${ownerHistory},${text(extra.pset, 2)},`
          + `${text(extra.pset, 3)},${formatRefs(extra.members)});`));
        const relGuid = extra.rel >= 0 ? text(extra.rel, 0) : ifcStr(`${index.globalId(extra.pset)}`);
        const relName = extra.rel >= 0 ? `${text(extra.rel, 2)},${text(extra.rel, 3)}` : '$,$';
        lines.push(parseLine(`#${nextId()}=IFCRELDEFINESBYPROPERTIES(${relGuid},#${ownerHistory},${relName},(#${extra.owner}),#${psetId});`));
      }
    }

    const taskIds = input.tasks.map(t => written.idMap.get(`task_${t.id}`)).filter((id): id is number => id !== undefined);
    // Uitvoer-id → het domeinobject dat de writer daar schreef (de verliesbewaking ziet zo een nieuw lid van een relatie).
    const objects = new Map<number, string>();
    for (const [key, id] of written.idMap) {
      const m = /^(task|res|seq|calendar|_baseline_ws)_(.+)$/.exec(key);
      if (m) objects.set(id, m[1] === 'calendar' ? `cal:${m[2]}` : m[1] === '_baseline_ws' ? 'baselines' : `${m[1]}:${m[2]}`);
      else if (key === '_calendar') objects.set(id, `cal:${input.calendar.id}`);
    }
    return { lines, writerLines, byId, keptHeads, owner: written.idMap.get('_owner'), taskIds, objects, idMap: written.idMap, literalCalendarIds: written.literalCalendarIds, raw, chosen, projected, writerInput,
      sourceDayLagIds: formPlan.sourceDayLagIds, formPlan, origin, leaving, readAsOwnMembers };
  }
  // Het domein zoals de lezer het uit de bron las (O0 hieronder), al vóór O1: de writer vergelijkt de taken ermee
  // (`sourceTaskTimes`, `sourceDayLagIds`, `sourceBandCalendarIds`).
  const scan = preparedSource?.scan ?? retainedAppend?.scan ?? foreignScanFrom(index, cls, source.bytes);
  const pristine = preparedSource?.pristine ?? await pristineFromScan(scan, source.bytes, (opened ?? input).project);
  // De GlobalId van een weesrij zoals de lezer hem in de bron aannam (PR 12e, was knownbug 1702): de writer houdt hem, in O0
  // en O1 (`buildLines`), in de andere toets (`openedOwnGroups`) en in de verwachting van (c) (`OwnOutputCheck.sourceRowGuid`).
  const rowGuid = assumedRowGuid(pristine);
  function writerPlan(domain: WriteIFCInput, after: boolean): WriterMergeIds {
    const sourceForm = sourceFormPlan(plan, pristine, domain, index, source.stepIds);
    return after && normalizeOwnedPlanning ? { ...sourceForm, writeLiteralTimesForSourceBands: true } : sourceForm;
  }
  // "De planner wijzigde dit veld" betekent: het wijkt af van wat de app na het openen liet zien (`source.opened`), niet van
  // de lezing van de bron (#886). Wat alleen het openen veranderde, schrijft de merge in de vorm van de bron
  // (`sourceForm.ts`); de verliesbewaking blijft met de bron vergelijken.
  // O0: het domein zoals de lezer het uit de bron las (de verliesbewaking hieronder).
  const built0 = preparedSource?.projection ?? buildLines(pristine, () => {}, NOTHING_GONE, sourceDepartures(index, cls, source.stepIds, pristine));
  const departures = departuresOf(index, cls, { stepIds: source.stepIds, before: source.opened ?? pristine, after: input });
  const pristineIds = planningIdentities(pristine).calendar, domainIds = planningIdentities(input).calendar;
  const literal0 = new Set(built0.literalCalendarIds.map(id => pristineIds.get(id) ?? id));
  // Was knownbug 1102 (besluit van Trias, 10 november 2026): een kalender die bij deze opslag letterlijk wordt (letterlijk in O1,
  // niet in O0), krijgt al haar datums in de vorm van de writer, zoals een gewone opslag op main; zie `sourceForm.ts`. De
  // bronvorm hangt daarvan af, dus de merge bouwt O1 opnieuw tot de kalenders die letterlijk worden niet meer veranderen.
  // De gevallen van een ronde die niet blijft, tellen niet.
  let newlyLiteral = new Set<string>();
  const normalizesTaskTimes = normalizeOwnedPlanning && pristine.tasks.length > 0;
  if (normalizesTaskTimes) await loadScratchDocumentContextFactory();
  const derivedTimes = normalizesTaskTimes ? openedTaskTimes(input, pristine) : undefined;
  const sourceFormOptions = { normalizedTime: derivedTimes?.fromOpen, newProjectPlanning: firstModelPlan };
  let form = sourceFormWhereUnchanged(input, source.opened, pristine, newlyLiteral, sourceFormOptions);
  function preparePlanningTail(suffix: Uint8Array, suffixIndex: StepIndex, retained: RetainedRawAppend,
    writing: Pick<FirstPlanningProjection, 'input' | 'plan' | 'written' | 'placedIds'>, nextId: number,
    stepIds: () => Readonly<Record<string, number>>, checksum?: IfcAppendBytes['checksum']): FirstPlanningTail | undefined {
    const { projectSourceId, appSourceId } = writing.plan;
    const owner = writing.written.idMap.get('_owner');
    if (owner === undefined || projectSourceId === undefined) return undefined;
    const roots = proveWrittenPlanningTail(suffixIndex, cls, retained.claims, projectSourceId, appSourceId);
    if (!roots) return undefined;
    const first = index.count - 1, prefixLength = index.start(first), { literalCalendarIds } = writing.written;
    return { bytes: suffix, writeClock: writtenAt.getTime(), prefixLength, index: suffixIndex, retained, roots, checksum,
      project: projectSourceId, owner, nextId, literalCalendarIds,
      finish: async (bytes, sha256, registerStamp) => {
        const classification = classifyAppendedPlanning(suffixIndex, index, cls, retained.claims.projects);
        const scan = writtenAppendScan(suffixIndex, classification, prefixLength + bytes.length, source.buildingModel, source, prefixLength);
        const written = await writtenSource(input, bytes, suffixIndex, scan, stepIds(), classification.classes, [], undefined,
          Array.from({ length: suffixIndex.count - 1 - first }, (_, i) => first + i), undefined, undefined, first, sha256, source.schemaName);
        const tail: PreparedIfcWrite = { bytes, sha256, source: { ...written, renameProof: { version: 1, sha256, checked: 'full' } }, literalCalendarIds };
        return { prepared: appendIfcBytes(tail, prefixLength, source.bytes, input, registerStamp), classification,
          projection: { ...writing, seconds: Math.floor(writtenAt.getTime() / 1000), retained: retained.claims,
            retainedBytes: source.bytes, retainedPlan: retained, exactPlacedRows: true } };
      } };
  }

  function emitPlanningTail(retained: RetainedRawAppend): FirstPlanningTail | undefined {
    const first = index.count - 1, prefixLength = index.start(first);
    const formPlan = writerPlan(form.input, true);
    if (formPlan.firstId <= retained.highestId || formPlan.reuseAuxiliary?.size || formPlan.reuseTaskRows) return undefined;
    const writerInput = withOrphanRowGuids(form.input, rowGuid);
    const rows = createWrittenStepRows(index, formPlan.firstId, 128 + input.tasks.length * 12);
    const written = writeIfcProjection(writerInput, writtenAt, formPlan, true, rows.record);
    const addedLiteral = new Set(written.literalCalendarIds.filter(id => !literal0.has(domainIds.get(id) ?? id)));
    if (!rows.accepted || !rows.text.length || (addedLiteral.size &&
      sourceFormWhereUnchanged(input, source.opened, pristine, addedLiteral, sourceFormOptions).input !== form.input)) return undefined;
    const suffix = packWrittenStepTail(written.lines, index.lineEnding, rows.length, source.bytes.subarray(prefixLength));
    const verified = suffix && checkWrittenStepTail(suffix, index, source.bytes, rows, retained.digest);
    if (!suffix || !verified) return undefined;
    const nextId = written.allocationHigh + 1;
    const placedIds = { get: (id: number) => id >= formPlan.firstId && id < nextId ? id : undefined };
    return preparePlanningTail(suffix, verified.index, retained, { input: writerInput, plan: formPlan, written, placedIds }, nextId,
      () => writerStepIds(input, written.idMap), verified.checksum);
  }

  const mayDefer = rename?.deferAppend && input.project.startDate && !input.xerSourceArchive && !input.recordedSourceFormat && !input.withheldTaskTimeFields;
  const emittedTail = mayDefer && independentNewPlanning && retainedAppend && rule === NOTHING_GONE && !cases.length && !observe
    ? emitPlanningTail(retainedAppend) : undefined;
  if (emittedTail && !globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__) return emittedTail;
  let pending: Parameters<typeof caseAt>[] = [];
  const plannerChanged = independentNewPlanning ? new Set<string>() : changedScopes(input, (source.opened ?? pristine) as unknown as ImportResult).keys;
  let built = buildLines(form.input, (...a) => { pending.push(a); }, rule, departures, built0.raw, plannerChanged);
  for (let round = 0; ; round++) {
    const next = new Set([...newlyLiteral, ...built.literalCalendarIds.filter(id => !literal0.has(domainIds.get(id) ?? id))]);
    if (next.size === newlyLiteral.size) break;
    if (round === 3) throw new Error('mergeWriter: de kalenders die letterlijk worden, blijven veranderen');
    newlyLiteral = next;
    const nextForm = sourceFormWhereUnchanged(input, source.opened, pristine, newlyLiteral, sourceFormOptions);
    if (nextForm.input !== form.input) {
      pending = [];
      built = buildLines(nextForm.input, (...a) => { pending.push(a); }, rule, departures, built0.raw, plannerChanged);
    }
    form = nextForm;
  }
  for (const a of pending) caseAt(...a);
  const changes = foreignChangeList(withLeaving(rule, built.leaving, built.readAsOwnMembers, index), index, source.bytes);
  const pieceEdits = editedPieces(index, changes);
  const domain = form.input;
  const { lines, byId, keptHeads, owner, taskIds, objects } = built;
  const literalBeforeOpen = normalizeOwnedPlanning && (derivedTimes?.changes || newlyLiteral.size > 0)
    ? built.formPlan.sourceTaskTimes?.size ? plainWriteLiteralCalendarIds(domain) : [...built.literalCalendarIds]
    : undefined;
  const writerIds = writerStepIds(input, built.idMap);
  const sourceView = sourceViewOf(source, index, cls, rule.dropped);
  const returning = restorablePieces(source.detached, seed => writerIds[seed] !== undefined, sourceView);
  withoutRestoredMembers(returning, { lines, idOf: seed => writerIds[seed], scheduleSeed: `ws:${input.project.id}`, tasks: input.tasks }, sourceView);
  withReturnedSlots(source.detached?.objects, byId, seed => writerIds[seed], id => isP(index.chunkOf(String(id))));
  const carriedRelations = carriedRelationsOf(index, cls, sourceSlots, bySource);
  const carriedKeys = new Set([...carriedRelations.map(r => r.key), ...(source.detached?.relations.keys() ?? [])]);
  const highestSourceId = retainedAppend?.highestId ?? source.chunkIds.reduce((high, id) => Math.max(high, id), 0);
  const firstFreeId = (ids: Iterable<number>) => {
    let max = highestSourceId;
    for (const id of ids) if (id > max) max = id;
    for (const [key, piece] of source.detached?.pieces ?? []) max = Math.max(max, key, piece.at ?? 0);
    return max + 1;
  };

  // ── 7. Verwijzingen van buiten P: alleen naar een D-object dat met zijn bron-id in de uitvoer staat ──
  const emitted = new Set<number>();
  for (const line of lines) if (!line.drop) emitted.add(line.id);
  // Een nieuw id boven de grens van de scanner: meteen weigeren, de verliesbewaking rekent dan niet meer.
  const tooHigh = lines.find(l => !l.drop && l.id > MAX_STEP_ID);
  if (tooHigh) {
    caseAt('id-te-groot', -1, `het nieuwe #${tooHigh.id} ligt boven ${MAX_STEP_ID}: de bron heeft buiten de eigen stukken een # met een getal tot ${plan.firstId - 1}`);
    throw new MergeNeedsPhase2Error(cases);
  }
  // Een vast id: een domeinobject uit `stepIds`, of de kop van een eigen baseline (`baselineHeads`).
  const fixedIds = new Set<number>([...bySource.keys(), ...baselineHeads.values()]);
  for (const id of rule.gone) {
    if (emitted.has(id)) caseAt('uitvoer-controle', index.chunkOf(String(id)), `#${id} is volgens de planning verwijderd, maar de writer schrijft het`);
  }
  for (let c = 0; c < sourcePlanningLimit; c++) {
    if (!index.isEntity(c) || isP(c) || rule.dropped.has(sid(c))) continue;
    const lost = rule.trimmed.get(sid(c));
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
  const groups = preparedSource?.groups ?? (!independentNewPlanning && opened
    ? openedOwnGroups(index, cls, plan, pristine, opened, source.stepIds, writtenAt, built0.writerLines) : undefined);
  const lossInput: LossCheckInput = {
    index, cls, fixed: fixedIds, bySource, o0, o1: lines.filter(l => !l.drop), pristine, domain, opened: source.opened,
    recalculatedTaskTime: derivedTimes?.expectedTokens(domain, built.literalCalendarIds, built.formPlan),
    normalizeOwnedPlanning,
    ...(ids.appDuplicate ? { appReplacement: ids.appDuplicate } : {}),
    ...(sourceSlots ? { sourceSlots } : {}),
    owner0: built0.owner, owner1: owner, objects1: objects, literalCalendarIds: newlyLiteral, sourceDayLagIds: built.sourceDayLagIds,
    assignmentOrigin: built.origin,
    // Fixronde 1 van #886: "de planner wijzigde dit" tegenover wat de app na het openen liet zien, met de invoer van de
    // planner (niet `domain`, waarin de bronvorm al staat).
    ...(source.opened ? { plannerChanged } : {}),
    // De andere toets (PR 12b) alleen met wat de app na het openen liet zien: zonder kan (a′) niet getoetst worden.
    ...groups,
  };
  const lossSource = preparedSource?.loss ?? (independentNewPlanning ? undefined : prepareLossSource(lossInput));
  if (!preparedSource && lossSource && cacheable && groups && stableSourceClock(pristine)) {
    const projection = {
      lines: built0.lines, writerLines: built0.writerLines, raw: built0.raw, owner: built0.owner, idMap: built0.idMap,
      literalCalendarIds: built0.literalCalendarIds, sourceDayLagIds: built0.sourceDayLagIds, chosen: built0.chosen,
    };
    preparedGuardedSources.set(index, { sha256: source.sha256, opened, stepIds: source.stepIds, calendarId: projectCalendarId,
      ids, plan, scan, pristine, projection, groups, loss: lossSource });
  }
  const { edits, output: checkedLines } = lossSource
    ? lossCheck(lossInput, f => caseAt(f.kind, f.chunk, f.detail, f.diff), lossSource) : { edits: [], output: undefined };
  // Waar (b) een bronwaarde terugzette, schrijft de writer het slot niet uit het domein. (c) toetst zo'n slot apart (de regel
  // en de bronwaarde), en de rest van de groep gewoon; is het slot niet eenduidig aan te wijzen, dan slaat (c) de hele groep
  // over (`restoredOwnSlots`, op O1 vóór de bewerkingen). Een verwijzing naar een stuk dat de writer niet schrijft (het
  // `IfcProject` van een ander programma), leest het type uit de bron.
  const chosen = built.chosen.filter(e => byId.get(e.id)?.drop === false);
  const restored = globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__
    ? restoredOwnSlots(linesView(lines.filter(l => !l.drop), id => { const c = index.chunkOf(String(id)); return c >= 0 ? index.type(c) : undefined; }), edits, chosen)
    : undefined;
  const preview = globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__
    ? renderedRestorations(returning, seed => writerIds[seed], firstFreeId(lines.map(l => l.id)), sourceView)
    : undefined;
  const readEdits = preview ? withInPlace(index, pieceEdits, preview.inPlace) : pieceEdits;
  const readBlock = () => lines.filter(line => !line.drop).map(line => ({
    id: line.id, text: line.text, literalQuotes: (line.literalQuoteArgs?.size ?? 0) > 0,
  }));
  const read = (block: ReturnType<typeof readBlock>) => readPlanning(source, index, cls, scan, block, taskIds, readEdits, preview?.appended ?? []);
  const checkAtOutput = firstModelPlan && !probe && !edits.length && !readEdits.size && !preview?.appended.length;
  const checkSourceForm = !globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__ || form.checked.length === 0 ? undefined : (parsed: ImportResult) => {
    const problems = sourceFormProblems(form.checked, input, parsed);
    if (problems.length === 0) return;
    throw new MergeNeedsPhase2Error([{ kind: 'bronvorm-leest-anders',
      detail: `${problems.length} veld(en) in de vorm van de bron lezen na openen anders: ${problems.slice(0, 3).join('; ')}` }]);
  };
  const checkPreparedForm = async () => {
    if (checkSourceForm) checkSourceForm(await read(readBlock()));
  };
  if (cases.length === 0 && edits.length > 0) {
    const plain = globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__ ? readBlock() : undefined;
    for (const e of edits) {
      const line = byId.get(e.id)!;
      const args = [...line.args];
      args[e.arg] = e.token;
      setArgs(line, args, index.entityLiteralQuotes(e.chunk));
    }
    // Herlezen (§4.5: "het token geeft in de codering van de uitvoer dezelfde waarde"): een bronwaarde mag de planning niet
    // veranderen. Leest de lezer de uitvoer met (b) anders dan zonder (b), dan weigert de merge: de waarde hangt dan af van
    // een ander veld dat wel veranderde (bijvoorbeeld een status die bij een andere voortgang iets anders betekent).
    if (globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__ && plain) {
      const changed = changedScopes(orphanRowsWithoutId(await read(readBlock())) as unknown as WriteIFCInput,
        orphanRowsWithoutId(await read(plain)));
      if (changed.any) {
        const shown = edits.slice(0, 3).map(e => `${label(e.chunk)} argument ${e.arg}`).join(', ');
        caseAt('niet-gedragen', edits[0].chunk,
          `de bronwaarden (${edits.length}: ${shown}${edits.length > 3 ? ', …' : ''}) zouden na herlezen een andere planning geven (${[...changed.keys].slice(0, 3).join(', ') || 'project'})`);
      }
    }
  }

  // De herleestoets van de vorm van de bron (#886): wat de omzetting bij openen maakte, moet na herlezen en
  // dezelfde omzetting weer geven wat de planner zag.
  if (globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__ && cases.length === 0 && !checkAtOutput && checkSourceForm) await checkPreparedForm();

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
  for (const line of independentNewPlanning ? [] : lines) {
    if (line.drop) continue;
    for (const target of refsInLine(line)) {
      if (!present(target)) throw new MergeNeedsPhase2Error([{ kind: 'uitvoer-controle', detail: `#${line.id} wijst naar #${target}, dat niet in de uitvoer staat` }]);
    }
  }
  async function checkedOutput(candidate: readonly OutLine[]): Promise<PreparedIfcWrite | FirstPlanningTail> {
    if (candidate.length !== block.length) throw new Error('mergeWriter: hernummering veranderde de regelaantallen');
    const remap = new Map(block.map((line, i) => [line.id, candidate[i].id]));
    const stepIds = writerStepIds(input, built.idMap, id => remap.get(id) ?? id);
    const textOf = (line: OutLine) => ('text' in line && typeof line.text === 'string' ? line.text : `#${line.id}=${line.type}(${line.args.join(',')});`);
    let nextLineId = firstFreeId(candidate.map(l => l.id));
    const outLines = withReturnedMembers(source.detached?.relations, candidate, seed => stepIds[seed], carriedKeys, () => nextLineId++);
    const back = renderedRestorations(returning, seed => stepIds[seed], firstFreeId(outLines.map(l => l.id)), sourceView);
    const outputEdits = withInPlace(index, pieceEdits, back.inPlace);
    const written = [...changes, ...back.entries];
    const placed = assignmentPlacement(input, index, cls, bySource, stepIds, outLines, outputEdits, departures);
    const placedText = placed.block.map(textOf);
    const parts = assemble(source, index, cls, placedText, undefined, outputEdits,
      new Map([...placed.after].map(([chunk, moved]) => [chunk, moved.map(textOf)])), back.appended);
    const appended = firstModelPlan && !probe && !written.length && !outputEdits.size && !placed.after.size && !back.appended.length;
    const prefixLength = index.start(index.count - 1);
    const suffix = (!globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__ || rename?.deferAppend) && independentNewPlanning && retainedAppend && appended
      ? concatParts(parts.slice(1)) : undefined;
    const suffixIndex = suffix && retainedAppend ? appendedSuffixIndex(suffix, index, source.bytes, placed.block) : undefined;
    const projected = built.projected;
    const exactPlacedRows = independentNewPlanning && candidate === block && placed.block === outLines && projected
      && placedText.length === projected.lines.length && placedText.every((text, ordinal) => text === projected.lines[ordinal]);
    if (emittedTail && (!suffix || suffix.length !== emittedTail.bytes.length ||
      !equalByteSpan(suffix, 0, emittedTail.bytes, 0, suffix.length))) throw new Error('De plaatsingsuitvoer wijkt af van de bewaakte writer.');
    const deferred = emittedTail ?? (mayDefer && suffix && suffixIndex && retainedAppend && projected && exactPlacedRows
      ? preparePlanningTail(suffix, suffixIndex, retainedAppend, { input: built.writerInput, plan: built.formPlan, written: projected, placedIds: remap },
        nextLineId, () => stepIds) : undefined);
    if (deferred && !globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__) return deferred;
    const suffixClasses = !globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__ && suffixIndex && retainedAppend
      && classifyVerifiedSuffix(suffixIndex, cls, source.bytes, retainedAppend.claims);
    const segmented = suffix && suffixIndex && suffixClasses && retainedAppend
      ? { bytes: suffix, index: suffixIndex, classification: suffixClasses,
        scan: writtenAppendScan(suffixIndex, suffixClasses, prefixLength + suffix.length, source.buildingModel, source, prefixLength),
        unusedKeys: undefined, appendedAt: index.count - 1, parsed: undefined, repairRecords: undefined, adopted: undefined } : undefined;
    const assembled = segmented?.bytes ?? concatParts(parts);
    // De vingerafdruk nu, vóór de uitvoerindex er is: `crypto.subtle.digest` neemt een kopie van de bytes, en als laatste
    // stap stond die kopie bovenop de hele uitvoercontrole (#804). `precomputeSha256` onthoudt hem per buffer; niets
    // verandert deze bytes nog, dus `writtenSource` krijgt dezelfde waarde zonder tweede berekening. Bij een weigering
    // blijft er niets van over: de buffer en zijn plek in die `WeakMap` vallen samen weg.
    const tailAt = segmented ? segmented.index.start(segmented.index.count - 1) - prefixLength : 0;
    const suffixChecksum = segmented && retainedAppend
      ? { at: tailAt, checkpoint: retainedAppend.digest.extend(assembled.subarray(0, tailAt)) } : undefined;
    const fingerprint = suffixChecksum
      ? suffixChecksum.checkpoint.digest(assembled.subarray(tailAt)) : precomputeSha256(assembled);
    // PR 7 behoudt de regelvolgorde. Draag zijn hernummering door naar de writerkaart,
    // zonder een tweede koppelalgoritme of domein-ids van een nieuwe lezing te gebruiken.
    // De regel van elk slot van (b) in de uitvoer, door dezelfde hernummering. Een regel buiten de kaart: (c) slaat zijn groep
    // over, zoals vóór PR A.
    const renumbered = new Map(candidate.map(line => [line.id, line]));
    for (const e of chosen) {
      if (refsOutsideText(e.token, e.literalQuotes).length === 0) continue;
      const line = renumbered.get(remap.get(e.id) ?? -1);
      if (line?.args[e.arg]?.trim() === e.token.trim()) continue;
      throw new MergeNeedsPhase2Error([{ kind: 'uitvoer-controle', detail: `#${line?.id ?? e.id} argument ${e.arg} draagt na het hernummeren niet meer de bronwaarde ${e.token.trim()}` }]);
    }
    let own: OwnOutputCheck | undefined;
    if (globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__ && restored) {
      const unmapped = new Set(restored.slots.filter(s => !remap.has(s.id)).map(s => s.group));
      own = {
        stepIds, writtenAt, sourceRowGuid: rowGuid, skip: new Set([...restored.skip, ...unmapped]), literalBeforeOpen,
        rawOrphanTaskGuids: pristine.baselineRawOrphanTaskGuids,
        slots: restored.slots.filter(s => !unmapped.has(s.group)).map(s => ({ ...s, id: remap.get(s.id)! })),
        ...(input.recordedSourceFormat ? {
          sourceTokens: new Map(edits.filter(e => byId.get(e.id)?.type === 'IFCTASKTIME')
            .map(e => [`${remap.get(e.id) ?? e.id}#${e.arg}`, e.token])),
          emptySourceSlots: form.emptySlots,
        } : {}),
      };
      observe?.(own);
    }
    const placedIndex = appended && !segmented
      ? appendedStepIndex(assembled, index, source.bytes, placed.block) : undefined;
    if (globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__ && checkAtOutput && !appended) await checkPreparedForm();
    const actual = segmented ?? await checkedBytes(assembled, input, source, index, cls, source.opened ?? pristine, probe, own, written, {
      placedIndex, stepIds, retained: retainedAppend?.claims, checkSourceForm: checkAtOutput && appended ? checkSourceForm : undefined,
    });
    const ids = actual.scan.chunkIds, classes = actual.scan.classes;
    if (actual.appendedAt === undefined) {
      const writerLines = new Set(outLines.map(line => line.id));
      for (let k = 0; k < ids.length; k++) {
        if (ids[k] < 0 || (classes[k] === 1) === writerLines.has(ids[k])) continue;
        throw new MergeNeedsPhase2Error([{ kind: 'uitvoer-controle', detail: classes[k] === 1
          ? `#${ids[k]} is in de uitvoer een eigen stuk, maar de writer schreef het niet`
          : `#${ids[k]} schreef de writer, maar in de uitvoer is het geen eigen stuk` }]);
      }
    }
    if (deferred) return deferred;
    const stillMembers = new Set(actual.classification.foreignMembers);
    const members = cls.foreignMembers.map(c => actual.index.chunkOf(index.id(c))).filter(c => stillMembers.has(c));
    const nextReferences = actual.appendedAt === undefined ? foreignReferences(actual.index, classes, actual.bytes, actual.classification.selection.inD) : undefined;
    let seedOfOutput: Map<number, string> | undefined;
    let lineByGuid: Map<string, OutLine> | undefined;
    const detached = detachedAfterWrite({
      previous: source.detached, restorable: returning, placed: back.placed,
      literalQuotesOf: id => index.entityLiteralQuotes(index.chunkOf(String(id))),
      changes: ruleChangesOnly(changes, rule, built.leaving, built.readAsOwnMembers, index, source.bytes),
      objectOf: id => { const d = bySource.get(id); return d && isP(index.chunkOf(String(id))) ? `${d.kind}:${d.id}` : undefined; },
      gone: goneObjects(source, gone, bySource), present: seed => stepIds[seed] !== undefined,
      carried: carriedRelations, membersOf: (key, type) => {
        lineByGuid ??= new Map(outLines.map(l => [`${l.type}|${l.args[0]?.trim()}`, l]));
        const line = lineByGuid.get(`${type}|${key}`), roles = relationRoles(type);
        if (!line || !roles) return undefined;
        const seeds = seedOfOutput ??= new Map(Object.entries(stepIds).map(([seed, id]) => [id, seed]));
        return refList(line.args[roles.related]).flatMap(id => seeds.get(id) ?? []);
      },
    });
    const writtenVersion = await writtenSource(actual.adopted?.input ?? input, actual.bytes, actual.index, actual.scan, stepIds, classes, members,
      actual.unusedKeys, outLines.map(line => actual.index.chunkOf(line.id)), nextReferences, detached, actual.appendedAt, await fingerprint,
      segmented ? source.schemaName : undefined, actual.repairRecords);
    const checkedSource: IfcSource | undefined = rename && writtenVersion.foreign
      ? { ...writtenVersion, detached: undefined, renameProof: { version: 1, sha256: writtenVersion.sha256, checked: 'full' } } : undefined;
    const next = writtenVersion.detached ? writtenVersion : checkedSource ?? writtenVersion;
    // Alleen de nieuwe buffer blijft via het resultaat vastgehouden; de oude bron kan na commit weg.
    const tailWrite: PreparedIfcWrite = { bytes: actual.bytes, sha256: next.sha256, source: next, literalCalendarIds: built.literalCalendarIds,
      ...(written.length > 0 ? { foreignChanges: written } : {}),
      ...(actual.adopted ? { adoptedTaskGlobalIds: actual.adopted.globalIds } : {}) };
    const prepared = segmented ? appendIfcBytes(tailWrite, prefixLength, source.bytes, input, undefined, suffixChecksum) : tailWrite;
    if (checkedSource) rename?.verifiedRename?.(next === checkedSource ? prepared : { ...prepared, source: checkedSource },
      actual.index, actual.classification, actual.appendedAt !== undefined && built.projected
      ? { input: built.writerInput, plan: built.formPlan, seconds: Math.floor(writtenAt.getTime() / 1000), written: built.projected, placedIds: remap,
        ...(retainedAppend ? { retained: retainedAppend.claims, retainedBytes: source.bytes,
          ...(segmented ? { retainedPlan: retainedAppend } : {}) } : {}),
        ...(exactPlacedRows ? { exactPlacedRows: true } : {}) }
      : undefined, normalizeOwnedPlanning && built.writerInput !== input ? built.writerInput : undefined, actual.parsed);
    return prepared;
  }
  const block = checkedLines?.lines ?? lossInput.o1;
  if (firstModelPlan && !source.detached && !changes.length && !returning.length) return checkedOutput(block);
  let preserved: readonly OutLine[] | undefined;
  try {
    preserved = preserveAuxiliaryIdentities(lossInput, block, checkedLines?.pairing);
    return await checkedOutput(preserved);
  } catch (error) {
    if (preserved === block) throw error;
    // De optimalisatie mag nooit een nieuwe weigering introduceren. Ook de kale uitvoer
    // gaat door dezelfde volledige bytes-, open-, canon- en getalcontrole.
    return checkedOutput(block);
  }
}

function sourceViewOf(source: IfcSource, index: StepIndex, cls: Classification, dropped: ReadonlySet<number>): SourceView {
  const foreignChunk = (id: number) => { const c = index.chunkOf(String(id)); return c >= 0 && cls.classes[c] !== 1 ? c : -1; };
  return {
    kept: id => foreignChunk(id) >= 0 && !dropped.has(id),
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

export function sourceSlotsForWrittenSource(index: StepIndex, foreignOrigin: Iterable<number>) {
  return scanSourceSlots(index, foreignOrigin);
}

type WrittenScan = Pick<ForeignScanResult, 'chunkStarts' | 'chunkIds' | 'classes' | 'counts' | 'buildingModel' | 'lineEnding'>;

/** De scanner levert grenzen; eigendom, leden en sessie-identiteit komen van het schrijfplan. */
async function writtenSource(input: WriteIFCInput, bytes: Uint8Array, index: StepIndex, scan: WrittenScan,
  stepIds: Readonly<Record<string, number>>, classes: Uint8Array, foreignMembers: readonly number[],
  unusedKeys?: readonly UnusedKeysOfTask[], writtenChunks: readonly number[] = [], references?: ForeignReferences,
  detached?: Detached, appendedAt?: number, sha256?: string, retainedSchema?: string,
  planningRepairRecords?: readonly number[]): Promise<IfcSource> {
  const schemaName = retainedSchema ?? readFileSchemaName(new TextDecoder().decode(bytes.subarray(0, scan.chunkStarts[1])));
  if (!schemaName) throw new Error('mergeWriter: de geschreven kop mist het schema');
  const foreignObjectCount = classes === scan.classes
    ? scan.counts.C + scan.counts.A + scan.counts.V : classes.reduce((count, c) => count + (c > 1 ? 1 : 0), 0);
  return {
    bytes, sha256: sha256 ?? await precomputeSha256(bytes), schemaName,
    chunkStarts: scan.chunkStarts, chunkIds: scan.chunkIds, classes, stepIds, foreignMembers,
    elementLinks: elementLinksByTask(scanElementLinks(index, appendedAt), stepIds),
    ...(unusedKeys && foreignObjectCount > 0 ? { unusedKeys } : {}),
    ...(foreignObjectCount > 0 ? { sourceSlots: sourceSlotsForWrittenSource(index, foreignOriginAmong(index, writtenChunks)) } : {}),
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
  readonly literalBeforeOpen?: string[];
  readonly stepIds: Readonly<Record<string, number>>;
  readonly writtenAt: Date;
  /** De GlobalId die de lezer in de bron voor een weesrij aannam (`assumedRowGuid` op de lezing van de bron). */
  readonly sourceRowGuid: (taskId: string) => string | undefined;
  readonly rawOrphanTaskGuids?: Readonly<Record<string, unknown>>;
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
  await checkedBytes(bytes, freeze(structuredClone(input), true), source, index, cls, source.opened ?? input, undefined, checked, changes);
}

export async function checkProvenMergeOutput(source: IfcSource, written: PreparedIfcWrite): Promise<void> {
  const input = written.source.opened;
  if (!input) throw new Error('Geen planning om te heropenen voor de opslagproef');
  const before = source.opened ?? input;
  const index = scanForeignStep(written.bytes);
  if (!placedPlanningInOrder(index, input, written.source.stepIds)) {
    throw new MergeNeedsPhase2Error([{ kind: 'planning-na-openen', detail: 'nesting of relaties niet in de bedoelde volgorde' }]);
  }
  const parsed = await pristineFromScan(foreignScanFrom(index, classify(index), written.bytes), written.bytes, before.project);
  await loadScratchDocumentContextFactory();
  const shown = openMergePlanningForVerification(parsed);
  const wanted = openMergePlanningForVerification({ ...input, ifcLiteralCalendarIds: [...written.literalCalendarIds] }, 'domein');
  if (!sameTaskStructure(wanted, shown)) {
    throw new MergeNeedsPhase2Error([{ kind: 'planning-na-openen', detail: 'taakvolgorde, ouder, kinderen of WBS-code na heropenen anders' }]);
  }
  if (!sameRelations(wanted, shown)) {
    throw new MergeNeedsPhase2Error([{ kind: 'planning-na-openen', detail: 'relaties na heropenen anders of in een andere volgorde' }]);
  }
  const difference = directValueDifference(wanted, shown);
  if (difference) throw new MergeNeedsPhase2Error([{ kind: 'planning-na-openen', detail: `${difference} na heropenen anders` }]);
  checkReopenedCanon(wanted, shown);
  checkReopenedNumbers(input, before, wanted, shown);
}

function directValueDifference(wanted: WriteIFCInput, shown: WriteIFCInput): string | undefined {
  const left = planningIdentityInput(wanted), right = planningIdentityInput(shown);
  const libraryOf = (input: WriteIFCInput) => (input.resourceCalendars ?? []).filter(calendar => calendar.id !== input.project.calendarId)
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const byTask = (input: WriteIFCInput) => {
    const groups = new Map<string, Omit<ResourceAssignment, 'id'>[]>();
    for (const { id: _id, ...value } of input.assignments) {
      const assignment = { ...value, curve: value.curve ?? 'UNIFORM' };
      const group = groups.get(assignment.taskId);
      if (group) group.push(assignment);
      else groups.set(assignment.taskId, [assignment]);
    }
    return Object.fromEntries(groups);
  };
  const resources = (input: WriteIFCInput) => input.resources.map(resource => resource.availabilitySteps
    ? { ...resource, availabilitySteps: [...resource.availabilitySteps].sort((a, b) => a.from < b.from ? -1 : a.from > b.from ? 1 : 0) }
    : resource);
  return valueDifference(resources(left), resources(right), 'resources')
    ?? valueDifference(byTask(left), byTask(right), 'toewijzingen')
    ?? valueDifference(left.calendar, right.calendar, 'projectkalender')
    ?? valueDifference(libraryOf(left), libraryOf(right), 'resourcekalenders')
    ?? valueDifference(left.project, right.project, 'project')
    ?? valueDifference(left.tasks.map(comparableTask), right.tasks.map(comparableTask), 'taken');
}

function comparableTask(task: WriteIFCInput['tasks'][number]): WriteIFCInput['tasks'][number] {
  const time = task.time, round = (days: number | undefined) => typeof days === 'number' ? roundDays(days) : days;
  return { ...task, ...(task.resourceIds ? { resourceIds: [...task.resourceIds].sort() } : {}), time: { ...time, scheduleDuration: roundDays(time.scheduleDuration),
    remainingTime: round(time.remainingTime), actualDuration: round(time.actualDuration) } };
}

function valueDifference(a: unknown, b: unknown, path: string): string | undefined {
  if (sameValue(a, b)) return undefined;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null
    || Array.isArray(a) !== Array.isArray(b) || (Array.isArray(a) && Array.isArray(b) && a.length !== b.length)) {
    return `${path}: ${JSON.stringify(a)?.slice(0, 80)} → ${JSON.stringify(b)?.slice(0, 80)}`;
  }
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    const found = valueDifference(left[key], right[key], `${path}.${key}`);
    if (found) return found;
  }
  return path;
}

interface PlanningChunks {
  readonly chunk: (key: string) => number;
  readonly task: (id: string) => number;
}

function planningChunks(index: StepIndex, input: WriteIFCInput, stepIds: Readonly<Record<string, number>>): PlanningChunks {
  const chunk = (key: string) => {
    const id = stepIds[key];
    return id === undefined ? -1 : index.chunkOf(id);
  };
  const tasks = new Map<string, number>();
  for (const { id } of input.tasks) tasks.set(id, chunk(`task:${id}`));
  return { chunk, task: id => tasks.get(id) ?? chunk(`task:${id}`) };
}

export function placedPlanningInOrder(index: StepIndex, input: WriteIFCInput, stepIds: Readonly<Record<string, number>>): boolean {
  const chunks = planningChunks(index, input, stepIds);
  return nestedInOrder(index, input, chunks) && sequencesInOrder(index, input, chunks) && assignmentsInOrder(index, input, chunks);
}

function assignmentsInOrder(index: StepIndex, input: WriteIFCInput, { chunk, task: taskChunk }: PlanningChunks): boolean {
  const roles = relationRoles(PROCESS)!;
  const resources = new Set(input.resources.map(resource => chunk(`res:${resource.id}`)));
  if (resources.has(-1)) return false;
  const wanted = new Map<number, number[]>(), shown = new Map<number, number[]>();
  const group = (groups: Map<number, number[]>, task: number, resource: number) => {
    const list = groups.get(task);
    if (list) list.push(resource);
    else groups.set(task, [resource]);
  };
  for (const { taskId, resourceId } of input.assignments) {
    const task = taskChunk(taskId), resource = chunk(`res:${resourceId}`);
    if (task < 0 || resource < 0) return false;
    group(wanted, task, resource);
  }
  const relations: number[] = [];
  for (const { id } of input.tasks) {
    const task = taskChunk(id);
    if (task < 0) return false;
    for (let r = index.inStart(task); r < index.inEnd(task); r++) {
      if (index.inArg(r) === roles.relating && index.type(index.inSource(r)) === PROCESS) relations.push(index.inSource(r));
    }
  }
  relations.sort((a, b) => a - b);
  for (let i = 0; i < relations.length; i++) {
    if (relations[i] === relations[i - 1]) continue;
    const task = index.refAt(relations[i], roles.relating);
    for (const target of index.refsAt(relations[i], roles.related)) {
      if (resources.has(target)) group(shown, task, target);
      else if (index.type(target).endsWith('RESOURCE')) return false;
    }
  }
  if (wanted.size !== shown.size) return false;
  const shownGroups = [...shown];
  let at = 0;
  for (const [task, list] of wanted) {
    const [other, found] = shownGroups[at++];
    if (other !== task || found.length !== list.length || found.some((resource, k) => resource !== list[k])) return false;
  }
  return true;
}

function sequencesInOrder(index: StepIndex, input: WriteIFCInput, { chunk, task: taskChunk }: PlanningChunks): boolean {
  const tasks = new Set<number>();
  for (const { id } of input.tasks) {
    const part = taskChunk(id);
    if (part < 0) return false;
    tasks.add(part);
  }
  let last = -1;
  for (const sequence of input.sequences) {
    const seed = ifcObjectSeed('seq', sequence.id);
    const part = chunk(seed);
    if (part <= last || index.type(part) !== 'IFCRELSEQUENCE') return false;
    last = part;
    const args = index.argTokens(part);
    const guid = input.ifcGlobalIds?.[seed] ?? ifcGuid128(seed);
    if (!args || (/['\\]/.test(guid) ? index.globalId(part) !== guid : args[0] !== `'${guid}'`)
      || index.refAt(part, SEQUENCE_SLOT.relatingProcess) !== taskChunk(sequence.predecessorId)
      || index.refAt(part, SEQUENCE_SLOT.relatedProcess) !== taskChunk(sequence.successorId)
      || args[SEQUENCE_SLOT.sequenceType] !== `.${sequence.type}.`) return false;
    const percent = typeof sequence.lagPercent === 'number' && Number.isFinite(sequence.lagPercent);
    const minutes = typeof sequence.lagMinutes === 'number' && Number.isFinite(sequence.lagMinutes) && sequence.lagMinutes !== 0;
    if (sequence.lagDays === 0 && !percent && !minutes) {
      if (args[SEQUENCE_SLOT.timeLag] !== '$') return false;
      continue;
    }
    const lag = index.refAt(part, SEQUENCE_SLOT.timeLag);
    const lagArgs = lag < 0 || index.type(lag) !== 'IFCLAGTIME' ? undefined : index.argTokens(lag);
    if (!lagArgs || lagArgs[lagTimeSlots(lagArgs).durationType] !== `.${sequence.lagUnit === 'ELAPSEDTIME' ? 'ELAPSEDTIME' : 'WORKTIME'}.`
      || (lagValueSlot(lagArgs).kind === LAG_SLOT.ratio) !== percent) return false;
  }
  let count = 0;
  for (const task of tasks) {
    for (let r = index.inStart(task); r < index.inEnd(task); r++) {
      const relation = index.inSource(r);
      if (index.inArg(r) === SEQUENCE_SLOT.relatingProcess && index.type(relation) === 'IFCRELSEQUENCE'
        && tasks.has(index.refAt(relation, SEQUENCE_SLOT.relatedProcess))) count++;
    }
  }
  return count === input.sequences.length;
}

function nestedInOrder(index: StepIndex, input: WriteIFCInput, { chunk, task: taskChunk }: PlanningChunks): boolean {
  const nestsIn = (parent: number, children: readonly string[]) => {
    if (parent < 0) return false;
    const nests: number[] = [];
    for (let r = index.inStart(parent); r < index.inEnd(parent); r++) {
      if (index.inArg(r) === 4 && index.type(index.inSource(r)) === 'IFCRELNESTS') nests.push(index.inSource(r));
    }
    if (!children.length) return nests.length === 0;
    if (nests.length !== 1) return false;
    const order = new Map(children.map((id, i) => [taskChunk(id), i]));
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
    && input.tasks.every(task => nestsIn(taskChunk(task.id), task.childIds));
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

/** Eén buffer uit de stukken van `assemble`: de enige kopie van de hele uitvoer. */
function concatParts(parts: readonly Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) { bytes.set(part, at); at += part.length; }
  return bytes;
}

async function checkUnchangedInOracle(...args: Parameters<typeof checkedBytes>): ReturnType<typeof checkedBytes> {
  return await checkedBytes(...args);
}

function writtenAppendScan(index: StepIndex, classification: Classification, length: number, buildingModel: boolean,
  source?: IfcSource, offset = 0): WrittenScan {
  const { start, idNum } = stepTailData(index);
  const { classes, counts } = classification;
  const chunkStarts = new Uint32Array(index.count + 1);
  const chunkIds = new Int32Array(index.count);
  const first = index.count - start.length;
  if (source) {
    chunkStarts.set(source.chunkStarts.subarray(0, first));
    chunkIds.set(source.chunkIds.subarray(0, first));
  }
  chunkStarts.set(start, first);
  if (offset) for (let part = first; part < index.count; part++) chunkStarts[part] += offset;
  chunkStarts[index.count] = length;
  chunkIds.set(idNum, first);
  return { chunkStarts, chunkIds, classes, counts, buildingModel, lineEnding: index.lineEnding };
}

/** De vaste uitvoercontrole van #918, ook voor ongewijzigd teruggegeven bronbytes. */
async function checkedBytes(bytes: Uint8Array, input: WriteIFCInput, source: IfcSource,
  index: StepIndex, cls: Classification, opened: WriteIFCInput, probe?: OpenMergePlanning, own?: OwnOutputCheck,
  changes: readonly ForeignChange[] = [], placement?: { placedIndex?: StepIndex; stepIds: OwnOutputCheck['stepIds'];
    retained?: RetainedAppendClaims; checkSourceForm?: (parsed: ImportResult) => void }) {
  let actual: ReturnType<typeof validateMergeOutput>;
  let reopened: { shown: WriteIFCInput; wanted: WriteIFCInput } | undefined;
  let parsed: ImportResult | undefined;
  let outputScan: WrittenScan;
  let adopted: Readonly<Record<string, string>> | undefined;
  let repairRecords: readonly number[] | undefined;
  const writtenUnusedKeys = new Map<string, string[]>();
  const stepIds = placement?.stepIds ?? own?.stepIds;
  const slotInput = globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__ && own && input.recordedSourceFormat ? input : undefined;
  const readings = slotInput ? new Map<string, TaskTimeReading>() : undefined;
  try {
    actual = validateMergeOutput(index, cls, source.bytes, bytes, {
      changes, planning: { stepIds: source.stepIds, before: opened, after: input }, placedIndex: placement?.placedIndex,
      retained: placement?.retained,
    });
    if (actual.problems.length) throw new MergeNeedsPhase2Error(actual.problems.map(detail => ({ kind: 'uitvoer-controle', detail })));
    const bindings = assignmentBindingProblems(index, cls, actual.index, source.stepIds);
    if (bindings.length) throw new MergeNeedsPhase2Error(bindings.map(detail => ({ kind: 'toewijzing-verschoven', detail })));
    actual.index.cachePlanningArgs(actual.classification.classes);
    const twins = sharedSourceTaskGlobalIds(index, source.stepIds);
    const reread = globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__ || twins !== undefined || !!source.planningRepairRecords?.length;
    if (reread || actual.appendedAt === undefined) {
      const scan = foreignScanFrom(actual.index, actual.classification, bytes);
      outputScan = scan;
      if (reread || stepIds) {
        const { ifcPlanningRepairRecords, ...read } = await pristineFromScan(scan, bytes, opened.project, writtenUnusedKeys, readings, true);
        parsed = read;
        repairRecords = ifcPlanningRepairRecords;
      }
    } else {
      outputScan = writtenAppendScan(actual.index, actual.classification, bytes.length, source.buildingModel);
    }
    let shown: WriteIFCInput | undefined;
    if (parsed && (twins || globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__)) {
      if (globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__) placement?.checkSourceForm?.(parsed);
      const loadingPlanning = loadScratchDocumentContextFactory();
      if (loadingPlanning) await loadingPlanning;
      // ImportResult draagt ook TimeModel en opgeslagen datums: de echte openactie beslist daarover.
      shown = openMergePlanning(parsed, 'uitvoer');
      adopted = rereadTaskGlobalIds(input, shown, twins);
      if (adopted) input = { ...input, ifcGlobalIds: { ...input.ifcGlobalIds, ...adopted } };
    }
    if (globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__ && parsed && shown) {
      reopened = {
        shown,
        wanted: openMergePlanning(own?.literalBeforeOpen ? { ...input, ifcLiteralCalendarIds: own.literalBeforeOpen } : input, 'domein'),
      };
    }
  } catch (e) {
    if (e instanceof MergeNeedsPhase2Error) throw e;
    throw new MergeNeedsPhase2Error([{ kind: 'uitvoer-controle', detail: `uitvoer scannen of heropenen: ${String(e)}` }]);
  }
  const unusedKeys = unusedKeysFromRead(writtenUnusedKeys);
  const taskIds = input.tasks.map(t => t.id);
  const unusedProblem = droppedUnusedKeysProblem(source, index, changes, actual.index)
    ?? (stepIds && (unusedKeysProblem(source, index, taskIds, unusedKeys, actual.index, stepIds)
    ?? duplicateAssignmentKeyProblem(source, index, taskIds, actual.index, stepIds)));
  if (unusedProblem) throw new MergeNeedsPhase2Error([{ kind: 'uitvoer-controle', detail: unusedProblem }]);
  if (globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__ && parsed && reopened) {
    await compareReopenedOutput(bytes, actual, index, cls, input, opened, parsed, reopened, own, probe, slotInput, readings);
  }
  return { bytes, index: actual.index, classification: actual.classification, scan: outputScan, unusedKeys, appendedAt: actual.appendedAt, parsed,
    ...(repairRecords ? { repairRecords } : {}),
    ...(adopted ? { adopted: { input, globalIds: adopted } } : {}) };
}

async function compareReopenedOutput(bytes: Uint8Array, actual: ReturnType<typeof validateMergeOutput>, index: StepIndex,
  cls: Classification, input: WriteIFCInput, opened: WriteIFCInput, parsed: ImportResult,
  { shown, wanted }: { shown: WriteIFCInput; wanted: WriteIFCInput }, own: OwnOutputCheck | undefined,
  probe: OpenMergePlanning | undefined, slotInput: WriteIFCInput | undefined, readings: Map<string, TaskTimeReading> | undefined): Promise<void> {
  if (probe) {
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
  checkReopenedCanon(wanted, shown);
  const slotProblem = slotInput && readings && own && taskTimeSlotProblem(slotInput, readings, parsed.milestonesAtDayEnd, own);
  if (slotProblem) throw new MergeNeedsPhase2Error([{ kind: 'planning-na-openen', detail: slotProblem }]);
  checkReopenedNumbers(input, opened, wanted, shown);
  // (c), als laatste: wat hiervoor al weigerde, houdt zijn soort.
  const problem = own ? ownOutputProblem(bytes, actual.index, actual.classification, index, cls, parsed, input, own) : undefined;
  if (problem) throw new MergeNeedsPhase2Error([{ kind: 'eigen-uitvoer', detail: problem }]);
}

function checkReopenedCanon(wanted: WriteIFCInput, shown: WriteIFCInput): void {
  if (planningCanon(wanted) !== planningCanon(shown)) {
    throw new MergeNeedsPhase2Error([{ kind: 'planning-na-openen', detail: planningDifference(wanted, shown) }]);
  }
}

function checkReopenedNumbers(input: WriteIFCInput, opened: WriteIFCInput, wanted: WriteIFCInput, shown: WriteIFCInput): void {
  const problem = unchangedPlanningNumberProblem(input, opened, wanted, shown);
  if (problem) throw new MergeNeedsPhase2Error([{ kind: 'ongewijzigd-getal', detail: problem }]);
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
  const output = indexView(out, i => { const original = sourceIndex.chunkOf(out.id(i)); return original < 0 || sourceCls.classes[original] === 1; });
  const ids = mergeIdPlan(out, outCls, own.stepIds, parsed.calendar.id, bytes);
  // Een weesrij krijgt in de herlezing de GlobalId die de writer uit het domein had (PR 12e, was knownbug 1706), niet die uit de
  // uitvoer zelf: zo ziet (c) een verkeerde waarde in `TaskGuids`, net als een sleutel zonder rij.
  const domainGuids = withOrphanRowGuids(input, own.sourceRowGuid).ifcGlobalIds ?? {};
  const reread = withOrphanRowGuids(parsed, id => domainGuids[ifcObjectSeed('task', id)]);
  const formPlan = sourceFormPlan(ids.plan, parsed, parsed, out, own.stepIds);
  const rewritten = writeIfcMergeLines(reread, { ...formPlan, rawOrphanTaskGuids: own.rawOrphanTaskGuids }, own.writtenAt).lines
    .map(text => parseOutLine(text)).filter((l): l is OutLine => l !== undefined);
  return restoredOwnGroupDifference(output, linesView(rewritten, output.typeOf), own)?.detail;
}

/**
 * De andere toets, PR 12b (onderzoek van 14 november 2026, vraag 2, voorwaarde a′): per bronstuk de eigen groep op
 * projectniveau (`ownGroups.ts`, dezelfde indeling als (c), op de bronregels) waarvan het openen in de app niets veranderde.
 * Het openen veranderde een groep niet als de writer in die groep op de lezing van de bron (`pristine`) hetzelfde schrijft
 * als op wat de app na het openen liet zien (`opened`), in de bronvorm (`sourceFormWhereUnchanged`, zoals bij het
 * schrijven: op de ruwe vorm verschilt een oud bestand al door de omzetting, en weigert de toets te veel). Zo valt een
 * groep die het openen zelf veranderde (een herstelkenmerk dat bij openen verdwijnt, knownbug 1703) terug op de
 * verliescontrole van main. Een groep die het openen nieuw maakt, staat niet in de bron en telt dus niet. De tweede vormen
 * buiten de psets (`SECOND_FORMS`: de baselinekoppen, PR 12c, en de typenaam op de taak, PR 12d) staan niet in `ownGroups`:
 * zij zijn geen pset, en wat er met hen mag, beslist de verliescontrole apart. Hier alleen per vorm: hij staat in de bron, en
 * het openen veranderde hem niet, in dezelfde bronvorm (`secondFormsUnchanged`, op de pset).
 *
 * Voorwaarde (a), "de groep is in de bron gedragen", toetst de verliescontrole: geen stuk van de groep had de herleestoets (b)
 * nodig (`lossCheck`, `ownGroups`). Een vreemd lid (zoals een property van een ander programma in een eigen pset) sluit de
 * groep niet uit (stap 5 deel 1, was knownbug 1707): de boomvorm telt alleen eigen leden, dus de writer schrijft de groep uit de
 * lezing van de bron precies zoals ze in de bron staat; de merge hangt het lid weer aan de pset, of zet een pset met alleen
 * de vreemde leden neer als de writer de pset niet meer schrijft (stap 6 van `writeIfcMerge`), en controle 1
 * (`validateMergeOutput`) toetst dat het lid aan hetzelfde object en dezelfde psetnaam blijft. Een vreemde verwijzing in een
 * baselinekop (zoals `Creators`) staat in een slot dat de lezer niet leest: (b) zet het terug, en dan beweegt de kop niet mee
 * (`SECOND_FORMS` in `lossCheck.ts`).
 *
 * Geëxporteerd voor de proeven van de verliescontrole (`check-ifc-foreign-eigen-toets.ts`).
 */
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
export function sourceFormPlan(plan: WriterMergeIds, pristine: WriteIFCInput, domain: WriteIFCInput, index: StepIndex,
  stepIds: Readonly<Record<string, number>>, exactWrittenForm = false): WriterMergeIds {
  return {
    ...plan, sourceTaskTimes: sourceTaskTimes(pristine, domain, index, stepIds, exactWrittenForm), sourceDayLagIds: sourceDayLagIds(pristine, domain, index, stepIds),
    sourceBandCalendarIds: sourceBandCalendarIds(pristine, domain, index, stepIds),
    sourceCalendarsWithoutShift: exactWrittenForm ? sourceCalendarsWithoutShift(pristine, domain, index, stepIds) : undefined,
    sourceBareAssignmentKeys: exactWrittenForm ? sourceBareAssignmentKeys(pristine, index, stepIds) : undefined,
    sourceBaselineHeadGuids: legacyBaselineHeadGuids(domain, plan.baselineHeads),
    sourceBaselineTaskAliases: exactWrittenForm && plan.baselineHeads.size > 0 ? sourceBaselineTaskAliases(pristine, index, stepIds) : undefined,
    sourceSchedulingProfileJson: exactWrittenForm ? sourceSchedulingProfileJson(domain, index, stepIds) : undefined,
    rawOrphanTaskGuids: pristine.baselineRawOrphanTaskGuids,
  };
}

export function withStoredBaselineRowGuids(input: WriteIFCInput, plan: WriterMergeIds): WriteIFCInput {
  const rows = plan.sourceBaselineTaskAliases?.rows;
  if (!rows?.size) return input;
  const guidByRow = new Map([...rows].map(([guid, row]) => [row, guid]));
  return withOrphanRowGuids(input, row => guidByRow.get(row));
}

function* ownProperties(index: StepIndex, owner: number, name: string): Iterable<number> {
  for (let ref = index.inStart(owner); ref < index.inEnd(owner); ref++) {
    const relation = index.inSource(ref);
    if (index.inArg(ref) !== 4 || index.type(relation) !== DEFINES || index.refsAt(relation, 4).length !== 1) continue;
    const pset = index.refAt(relation, 5);
    if (index.type(pset) !== 'IFCPROPERTYSET' || index.name(pset) !== name || !hasOwnOrigin(index, pset)) continue;
    for (const property of index.refsAt(pset, 4)) if (index.type(property) === 'IFCPROPERTYSINGLEVALUE') yield property;
  }
}

function sourceSchedulingProfileJson(domain: WriteIFCInput, index: StepIndex, stepIds: Readonly<Record<string, number>>): string | undefined {
  const profile = domain.project.schedulingProfile;
  const step = stepIds[`ws:${domain.project.id}`];
  if (!profile || step === undefined) return undefined;
  const schedule = index.chunkOf(step);
  if (schedule < 0 || index.type(schedule) !== 'IFCWORKSCHEDULE') return undefined;
  const properties = [...ownProperties(index, schedule, PSET.SchedulingProfile)]
    .filter(part => index.name(part) === PROP.SchedulingProfile.SchedulingProfile);
  if (properties.length !== 1) return undefined;
  const json = index.propertyText(properties[0]);
  if (!json || json.length > MAX_PROFILE_JSON_LENGTH) return undefined;
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { return undefined; }
  if (!isRecord(raw) || !isRecord(raw.conventions)) return undefined;
  const current = schedulingProfileToJson(profile);
  const read = sanitizeSchedulingProfile(raw);
  if (!read || !sameWriteValue(schedulingProfileToJson(read), current)) return undefined;
  const values = current as Record<string, unknown>;
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'conventions' || key === 'overrides') {
      const expected = values[key];
      if (!isRecord(value) || !isRecord(expected)
        || !Object.entries(value).every(([name, flag]) => typeof flag === 'boolean' && hasOwn(expected, name) && flag === expected[name])) return undefined;
    } else if (!hasOwn(values, key) || value !== values[key]) return undefined;
  }
  return json;
}

function sourceBaselineTaskAliases(pristine: WriteIFCInput, index: StepIndex,
  stepIds: Readonly<Record<string, number>>): WriterMergeIds['sourceBaselineTaskAliases'] {
  const step = stepIds[`ws:${pristine.project.id}`];
  if (step === undefined) return undefined;
  const schedule = index.chunkOf(step);
  if (schedule < 0 || index.type(schedule) !== 'IFCWORKSCHEDULE') return undefined;
  const props = new Map<string, string>();
  for (const property of ownProperties(index, schedule, PSET.Baselines)) {
    const name = index.name(property);
    if (name !== PROP.Baselines.Baselines && name !== PROP.Baselines.TaskGuids) continue;
    const value = index.propertyText(property);
    if (value === undefined || props.has(name)) return undefined;
    props.set(name, value);
  }
  const rawRows = props.get(PROP.Baselines.Baselines);
  if (!rawRows) return undefined;
  let baselines: unknown, guids: unknown;
  try {
    baselines = JSON.parse(rawRows);
    guids = JSON.parse(props.get(PROP.Baselines.TaskGuids) ?? '{}');
  } catch { return undefined; }
  if (!Array.isArray(baselines) || !isRecord(guids)) return undefined;
  const rows = new Map<string, string>(), taskGuids = new Map<string, string>();
  for (const [name, guid] of Object.entries(guids)) {
    if (!name || name in Object.prototype || typeof guid !== 'string' || !/^[0-9A-Za-z_$]{22}$/.test(guid)
      || taskGuids.has(guid)) return undefined;
    taskGuids.set(guid, name);
  }
  for (const baseline of baselines) {
    if (!isRecord(baseline) || !Array.isArray(baseline.tasks)) return undefined;
    for (const task of baseline.tasks) {
      const name = isRecord(task) ? task.taskId : undefined;
      if (typeof name !== 'string' || name === '' || name in Object.prototype) return undefined;
      const guid = hasOwn(guids, name) ? guids[name] : ifcGuid(name);
      if (typeof guid !== 'string' || !/^[0-9A-Za-z_$]{22}$/.test(guid)) return undefined;
      if (rows.has(guid) && rows.get(guid) !== name) return undefined;
      rows.set(guid, name);
    }
  }
  return { rows, taskGuids };
}

function sourceBareAssignmentKeys(pristine: WriteIFCInput, index: StepIndex,
  stepIds: Readonly<Record<string, number>>): ReadonlyMap<string, ReadonlySet<string>> {
  const out = new Map<string, ReadonlySet<string>>();
  for (const taskId of new Set(pristine.assignments.map(assignment => assignment.taskId))) {
    const taskStep = stepIds[`task:${taskId}`];
    if (taskStep === undefined) continue;
    const task = index.chunkOf(taskStep);
    if (task < 0) continue;
    const keys = new Set<string>(), ambiguous = new Set<string>();
    for (const property of ownProperties(index, task, PSET.Assignments)) {
      const key = /^([0-9A-Za-z_$]{22})(#\d+)?$/.exec(index.name(property) ?? '');
      if (!key) continue;
      if (key[2] || keys.has(key[1])) ambiguous.add(key[1]);
      keys.add(key[1]);
    }
    for (const guid of ambiguous) keys.delete(guid);
    if (keys.size > 0) out.set(taskId, keys);
  }
  return out;
}

function sourceCalendarsWithoutShift(pristine: WriteIFCInput, domain: WriteIFCInput, index: StepIndex,
  stepIds: Readonly<Record<string, number>>): ReadonlySet<string> {
  const before = new Map([pristine.calendar, ...(pristine.resourceCalendars ?? [])].map(calendar => [calendar.id, calendar]));
  const out = new Set<string>();
  for (const calendar of [domain.calendar, ...(domain.resourceCalendars ?? [])]) {
    if (calendar.shift !== undefined || !before.has(calendar.id) || before.get(calendar.id)?.shift !== undefined) continue;
    const step = stepIds[`cal:${calendar.id}`];
    const part = step === undefined ? -1 : index.chunkOf(step);
    if (part < 0 || index.type(part) !== 'IFCWORKCALENDAR') continue;
    const args = index.argTokens(part) ?? [];
    if (args[workCalendarSlots(args).predefinedType] === '$') out.add(calendar.id);
  }
  return out;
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
    return { ...normalized, resourceCalendars: (normalized.resourceCalendars ?? []).filter(c => c.id !== normalized.project.calendarId) };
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
  for (const [i, arg] of line.args.entries()) yield* refsOutsideText(arg, line.literalQuoteArgs?.has(i));
}


function unquote(token: string | undefined): string {
  const t = (token ?? '').trim();
  return t.startsWith("'") && t.endsWith("'") && t.length >= 2 ? t.slice(1, -1).replace(/''/g, "'") : '';
}

/** De eigen psets van de writer per `eigenaar-id|psetnaam`, met hun property-regels en relaties. */
interface OwnPset { pset: OwnLine; propLines: OwnLine[]; rels: OwnLine[]; props: () => ReadonlyMap<string, string> }
function indexOwnPsets(lines: readonly OwnLine[], byId: ReadonlyMap<number, OwnLine>): Map<string, OwnPset> {
  const out = new Map<string, OwnPset>();
  for (const rel of lines) {
    if (rel.type !== DEFINES) continue;
    const pset = byId.get(refOf(rel.args[5]));
    if (!pset || pset.type !== 'IFCPROPERTYSET') continue;
    const name = unquote(pset.args[2]);
    const propLines = refList(pset.args[4]).map(id => byId.get(id)).filter((l): l is OwnLine => !!l);
    let properties: ReadonlyMap<string, string> | undefined;
    const props = () => properties ??= new Map(propLines.map(p => [unquote(p.args[0]), propValue(p.args, t => decodeStepText(unquote(t)))]));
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
function sourceProps(index: StepIndex, pset: number): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of index.refsAt(pset, 4)) {
    if (p < 0) continue;
    const args = index.argTokens(p) ?? [];
    out.set(index.name(p) ?? '', propValue(args, t => index.tokenText(p, t)));
  }
  return out;
}

/**
 * De waarde van een property zoals de lezer haar ziet: het type en de waarde (een getal exact, tekst gedecodeerd), plus
 * `Description` en `Unit`. Zo is `IFCREAL(8)` gelijk aan `IFCREAL(8.)` (de writer schrijft sinds 2026-10-13 altijd een
 * punt) en `'caf\X2\00E9\X0\'` gelijk aan dezelfde tekst in een bestand met letterlijke codering.
 */
export function propValue(args: readonly string[], text: (token: string) => string): string {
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

/** De (eerste) `IfcRelDefinesByProperties` van een pset in de bron, of -1. */
function psetRel(index: StepIndex, pset: number): number {
  for (let k = index.inStart(pset); k < index.inEnd(pset); k++) {
    const rel = index.inSource(k);
    if (rel >= 0 && index.type(rel) === DEFINES && index.inArg(k) === 5) return rel;
  }
  return -1;
}

/** Het P-blok tussen de bronstukken (§4.10). */
/**
 * De planning zoals de lezer haar uit de uitvoer met dit P-blok zou lezen: dezelfde stukken als `readerBytes` (geen
 * V-stuk, behalve het project als context en de stukken van een gemengde pset), met het P-blok op de plek van `assemble`,
 * en dezelfde leesopties als de bytes-route. De regels van de writer zijn nooit letterlijk gecodeerd.
 */
function readPlanning(source: IfcSource, index: StepIndex, cls: Classification, scan: ForeignScanResult,
  block: readonly { id: number; text: string; literalQuotes: boolean }[], taskIds: readonly number[], edits: ReadonlyMap<number, Uint8Array | null>, appended: readonly Uint8Array[] = []) {
  const alsoRead = new Set(scan.mixedPsetChunks);
  const skip = (i: number) => cls.classes[i] === 4 && i !== scan.projectContext && !alsoRead.has(i);
  const bytes = concatParts(assemble(source, index, cls, block.map(line => line.text), skip, edits, new Map(), appended));
  const literalStepIds = new Set<string>();
  const literalStepQuoteOverrides = new Set<string>();
  for (let i = 0; i < scan.literal.length; i++) {
    if (cls.classes[i] === 1 || !index.isEntity(i)) continue;
    const id = String(scan.chunkIds[i]);
    if (scan.literal[i] === 1) literalStepIds.add(id);
    if (index.entityLiteralQuotes(i) !== scan.literalQuotes) literalStepQuoteOverrides.add(id);
  }
  for (const line of block) {
    if (line.literalQuotes !== scan.literalQuotes) literalStepQuoteOverrides.add(String(line.id));
  }
  return readIFCWithXerReconstruction(new TextDecoder('utf-8').decode(bytes), {}, {
    literalStepIds, literalStepQuotes: scan.literalQuotes, literalStepQuoteOverrides,
    planningTaskStepIds: new Set(taskIds.map(String)), projectDataInSettings: scan.projectNotP,
  });
}

function assignmentPlacement(input: WriteIFCInput, index: StepIndex, cls: Classification, bySource: ReadonlyMap<number, { kind: string; id: string }>,
  stepIds: Readonly<Record<string, number>>, candidate: readonly OutLine[], edits: ReadonlyMap<number, Uint8Array | null>,
  departures: (relation: number) => Departure): { block: OutLine[]; after: Map<number, OutLine[]> } {
  const roles = relationRoles(PROCESS)!;
  const rank = new Map<string, number>();
  for (const a of input.assignments ?? []) if (!rank.has(a.taskId)) rank.set(a.taskId, rank.size);
  let insertAt = -1;
  for (let i = 0; i < index.count && insertAt < 0; i++) if (cls.classes[i] === 1) insertAt = i;
  if (insertAt < 0) insertAt = index.count - 1;
  const kept: [number, number][] = [];
  const between = new Map<number, OwnBetween>();
  for (let c = 0; c < index.count; c++) {
    if (!index.isEntity(c) || cls.classes[c] === 1 || index.type(c) !== PROCESS || edits.get(c) === null) continue;
    const relating = index.refAt(c, roles.relating);
    const task = relating >= 0 ? bySource.get(Number(index.id(relating))) : undefined;
    const g = task?.kind === 'task' ? rank.get(task.id) : undefined;
    if (g === undefined) continue;
    if (index.refsAt(c, roles.related).some(m => m >= 0 && bySource.get(Number(index.id(m)))?.kind === 'res')) kept.push([c, g]);
    const departure = departures(c);
    if ('leave' in departure && departure.ownBetween) between.set(g, departure.ownBetween);
  }
  const block: OutLine[] = [], after = new Map<number, OutLine[]>();
  if (kept.length === 0 && between.size === 0) return { block: [...candidate], after };
  const taskOf = new Map<number, string>();
  for (const [key, id] of Object.entries(stepIds)) if (key.startsWith('task:')) taskOf.set(id, key.slice(5));
  const first = new Map<number, number>();
  for (const [c, g] of kept) if (c < (first.get(g) ?? Infinity)) first.set(g, c);
  const groupOf = new Map<OutLine, number>(), linesOf = new Map<number, OutLine[]>();
  for (const line of candidate) {
    const task = line.type === PROCESS ? taskOf.get(refOf(line.args[roles.relating])) : undefined;
    const g = task === undefined ? undefined : rank.get(task);
    if (g === undefined) continue;
    groupOf.set(line, g);
    const lines = linesOf.get(g);
    if (lines) lines.push(line); else linesOf.set(g, [line]);
  }
  const at = new Map<OutLine, number>();
  let earlier = -Infinity;
  const groups = [...new Set([...first.keys(), ...linesOf.keys()])].sort((a, b) => a - b);
  for (const g of groups) {
    const bounds = between.get(g) ?? { after: -1, before: index.count };
    const lower = Math.max(bounds.after, earlier);
    for (const line of linesOf.get(g) ?? []) {
      const place = insertAt - 0.5 > lower && insertAt < bounds.before ? insertAt - 0.5
        : lower >= 0 && lower < bounds.before ? Math.floor(lower) + 0.5 : bounds.before - 0.5;
      at.set(line, place);
      if (place < (first.get(g) ?? Infinity)) first.set(g, place);
    }
    earlier = Math.max(earlier, first.get(g) ?? -Infinity);
  }
  for (const line of candidate) {
    const place = at.get(line);
    if (place === undefined || place === insertAt - 0.5) { block.push(line); continue; }
    const target = Math.floor(place);
    const list = after.get(target);
    if (list) list.push(line); else after.set(target, [line]);
  }
  for (const list of after.values()) list.sort((a, b) => groupOf.get(a)! - groupOf.get(b)!);
  return { block, after };
}

function assemble(source: IfcSource, index: StepIndex, cls: Classification, block: readonly string[],
  skip?: (i: number) => boolean, edits: ReadonlyMap<number, Uint8Array | null> = new Map(),
  after: ReadonlyMap<number, readonly string[]> = new Map(), appended: readonly Uint8Array[] = []): Uint8Array[] {
  const n = index.count;
  const bytes = source.bytes;
  const starts = source.chunkStarts;
  let insertAt = -1;
  if (cls.counts.P) insertAt = cls.classes.indexOf(1);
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
  if (!cls.counts.P && !skip && !edits.size && !after.size && !appended.length) {
    const tail = starts[n - 1];
    parts.push(bytes.subarray(0, tail));
    for (let b = 0; b < block.length; b += BATCH) parts.push(enc.encode(le + block.slice(b, b + BATCH).join(le)));
    parts.push(bytes.subarray(tail));
    return parts;
  }
  for (let i = 0; i < n; i++) {
    const moved = i > 0 ? after.get(i - 1) : undefined;
    if (moved) {
      flush(i);
      parts.push(enc.encode(le + moved.join(le)));
    }
    if (i === insertAt) {
      flush(i);
      for (let b = 0; b < block.length; b += BATCH) parts.push(enc.encode(le + block.slice(b, b + BATCH).join(le)));
      for (const piece of appended) parts.push(enc.encode(le), piece);
    }
    if (cls.classes[i] === 1 || skip?.(i)) { flush(i); continue; }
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
const COMPLETION_FIELDS = taskTimeSlotFields(TASKTIME_SLOT.completion);

/**
 * Per taak van `domain`: de slots die de writer in de dagvorm van de bron schrijft (`SourceTaskTime` in `ifcWriter.ts`;
 * fixronde 7 van #867, BLOKKEERT 1 en 4). Een slot doet mee als de bron daar een dagduur in de oude vorm had en de
 * planner het veld niet wijzigde (tegenover `pristine`, het domein zoals de lezer het las). Regel van Trias: wat OPS zelf
 * schreef en de planner niet wijzigde, blijft staan zoals in de bron; wijzigde hij het, dan geldt de writer.
 */
function sourceTaskTimes(pristine: WriteIFCInput, domain: WriteIFCInput, index: StepIndex, stepIds: Readonly<Record<string, number>>,
  exactWrittenForm: boolean): ReadonlyMap<string, SourceTaskTime> {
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
    const taskTime = !exactWrittenForm || chunk < 0 ? -1
      : index.refAt(chunk, TASK_SLOT.taskTime - Number(index.argCount(chunk) === LEGACY_TASK_ARITY));
    const recordedDayTokens = exactWrittenForm ? new Map<DayMeasureDurationKey, { text: string; days: number }>() : undefined;
    for (let k = 0; chunk >= 0 && k < index.argCount(chunk); k++) {
      for (const tt of index.refsAt(chunk, k)) {
        if (index.type(tt) !== 'IFCTASKTIME') continue;
        for (const { text, arg } of durationTexts(index, tt)) {
          const m = DAY_FORM.exec(text);
          if (!m || arg === undefined) continue;
          if (arg === 4 || arg === 18 || !Number.isInteger(Number(m[1]))) daySlots.add(arg);
          if (tt !== taskTime || !recordedDayTokens) continue;
          if (arg === 4 && same(DURATION_FIELDS)) recordedDayTokens.set('ScheduleDuration', { text, days: parseIfcDuration(text).days });
          if (arg === 18 && same(REMAINING_FIELDS)) recordedDayTokens.set('RemainingTime', { text, days: parseIfcDuration(text).days });
          if (arg === 15 && same(ACTUAL_FIELDS)) recordedDayTokens.set('ActualDuration', { text, days: parseIfcDuration(text).days });
        }
      }
    }
    const exactDays = new Set<DayMeasureDurationKey>();
    if (same(DURATION_FIELDS) && daySlots.has(4)) exactDays.add('ScheduleDuration');
    if (same(REMAINING_FIELDS) && daySlots.has(18)) exactDays.add('RemainingTime');
    if (same(ACTUAL_FIELDS) && daySlots.has(15)) exactDays.add('ActualDuration');
    const timeArgs = taskTime >= 0 && index.type(taskTime) === 'IFCTASKTIME' ? index.argTokens(taskTime) : undefined;
    const rawCompletion = same(COMPLETION_FIELDS) ? timeArgs?.[TASKTIME_SLOT.completion] : undefined;
    const writtenCompletion = rawCompletion === undefined ? undefined : ifcCompletionReal(task.time.completion ?? 0);
    const rawValue = rawCompletion === undefined ? undefined : decimalKey(rawCompletion);
    const writtenValue = writtenCompletion === '$' && (task.time.completion ?? 0) === 0 ? '0' : decimalKey(writtenCompletion ?? '');
    const completionArg = rawValue !== undefined && rawValue === writtenValue && rawCompletion !== writtenCompletion
      ? rawCompletion : undefined;
    const recordedEmptyRemaining = timeArgs?.[TASKTIME_SLOT.remainingTime] === '$' && same(REMAINING_FIELDS) && isLeafTask(task)
      && (task.time.remainingTime !== undefined || task.time.remainingMinutes !== undefined)
      && derivesRemainingOnImport(task, domain.project.statusDate);
    const exactFloat = new Set<'freeFloat' | 'totalFloat'>();
    if (same(FREE_FLOAT_FIELDS) && daySlots.has(11)) exactFloat.add('freeFloat');
    if (same(TOTAL_FLOAT_FIELDS) && daySlots.has(12)) exactFloat.add('totalFloat');
    const recorded = exactWrittenForm && chunk >= 0 ? dayMeasuresOfTask(index, chunk) : undefined;
    const recordedDayMinutes = recorded && new Map<DayMeasureDurationKey, DayMeasureRecord>();
    if (recorded && recordedDayMinutes) for (const key of DAY_MEASURE_DURATION_KEYS) {
      const measure = recorded[key];
      if (measure
        && same(key === 'ScheduleDuration' ? DURATION_FIELDS : key === 'RemainingTime' ? REMAINING_FIELDS : ACTUAL_FIELDS)) {
        recordedDayMinutes.set(key, measure);
      }
    }
    if (exactDays.size > 0 || exactFloat.size > 0 || recordedDayMinutes?.size || recordedDayTokens?.size || completionArg !== undefined || recordedEmptyRemaining) {
      out.set(task.id, { exactDays, exactFloat, recordedDayMinutes, recordedDayTokens, completionArg, recordedEmptyRemaining });
    }
  }
  return out;
}

function derivesRemainingOnImport(task: WriteIFCInput['tasks'][number], statusDate: string | undefined): boolean {
  const withoutRemaining = { ...task, time: { ...task.time, remainingTime: undefined, remainingMinutes: undefined } };
  const runningAtFull = taskStatusArg(task) === ifcStr(IFC_TASK_STATUS_RUNNING) ? new Set([task.id]) : undefined;
  normalizeImportedProgress([withoutRemaining], statusDate, runningAtFull);
  return withoutRemaining.time.remainingTime === task.time.remainingTime
    && withoutRemaining.time.remainingMinutes === task.time.remainingMinutes;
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

function sourceBandCalendarIds(pristine: WriteIFCInput, domain: WriteIFCInput, index: StepIndex, stepIds: Readonly<Record<string, number>>): ReadonlySet<string> {
  const calendars = [domain.calendar, ...(domain.resourceCalendars ?? [])].filter(cal => stepIds[`cal:${cal.id}`] !== undefined);
  const out = new Set<string>();
  if (!calendars.length) return out;
  const a = planningIdentityInput(pristine), b = planningIdentityInput(domain), ids = planningIdentities(domain).calendar;
  const before = new Map([a.calendar, ...(a.resourceCalendars ?? [])].map(c => [c.id, c]));
  const after = new Map([b.calendar, ...(b.resourceCalendars ?? [])].map(c => [c.id, c]));
  for (const cal of calendars) {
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
