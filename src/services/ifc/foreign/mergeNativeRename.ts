import { ifcGuid128, ifcObjectSeed, writeIfcProjection, type WriteIFCInput, type WriterMergeIds } from '../ifcWriter';
import { ifcStr, PSET } from '../ifcPsets';
import { TASK_SLOT, TASKTIME_SLOT } from '../ifcTaskSlots';
import { RESOURCE_SLOT } from '../ifcResourceSlots';
import { readIndexedIfcEntity } from '../ifcReader';
import { parseIfcClock } from '../ifcClock';
import { relationRoles } from '../ifcSlotTables';
import { WORK_CONTROL_SLOT, workCalendarSlots } from '../ifcWorkControlSlots';
import { RECOVERY_SOURCE_MARKER_ROWS } from '../ifcRecoveryMarker';
import { stepStringEnd } from '../stepLexical';
import { hasSharedGlobalIds } from '@/services/recovery/recoveryIdentity';
import { RESOURCE_TYPE_TO_IFC } from '../ifcConstants';
import { openMergePlanningForVerification } from '@/state/ifcMergePlanning';
import { loadScratchDocumentContextFactory } from '@/state/runtime/scratchDocument';
import type { IfcSource, RecoveryPlanRanges } from './ifcSource';
import { scanForeignStep } from './oldOwnHeader';
import { COMPLEX_TYPE, isKnownRootType, MAX_STEP_ID, retainedStepTargets, type StepIndex } from './stepScanner';
import { renameIndex, renameSourceIndex, type RenameIndex } from './mergeTaskNameVerification';
import { hasOwnOrigin, REGISTER_PSET_NAMES, type Classification } from './classify';
import { partialDateTime, pristineDomain, remapWriterTextIdLine, replaceRefsOutsideText } from './lossCheck';
import { sameWriteValue } from './mergeEditIntent';
import { IFC_BUILDING_MODEL_TYPES } from '../ifcBuildingModelTypes';
import { hasUnstampedPlanningFooter, matchesOwnedPlanningStamp, matchesStampedMixedOwnership, ownedPlanningLayout, stampedOwnedBlock } from './ownedPlanningStamp';
import { copiedMixedRowIds, matchMixedPlanning } from './mixedPlanningProof';
import { withRenamedPlanningIds } from './planningIdentity';
import { omitRetainedCalendarProjection, retainedCalendarMetadata } from './retainedCalendarMetadata';
import { sourceDepartures } from './departures';
import { assignmentPlacementIds, partitionScheduleAggregate, placeAssignmentRows, projectedAssignmentTask, retainedAssignmentMembers, retainedScheduleMembers, splitScheduleAggregates,
  withRetainedPlanningMembership } from './retainedScheduleMembership';
import { assertSameSource, sourceFormPlan, withStoredBaselineRowGuids, writerStepIds, type FirstPlanningProjection } from './mergeWriter';

const decode = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const auxiliaryGuid = /^(#\d+=IFC(?:PROPERTYSET|RELDEFINESBYPROPERTIES|RELNESTS|RELAGGREGATES|RELASSIGNSTO(?:PROCESS|CONTROL))\(')[0-9A-Za-z_$]{22}(',)/;
const ifcGlobalId = /^[0-3][0-9A-Za-z_$]{21}$/;
const preservedGlobalId = /^[0-9A-Za-z_$]{22}$/;
const legacyWeekLine = /^#\d+=IFCWORKTIME\('Standaard werkweek',\.PREDICTED\.,\$,#\d+,\$,\$\);$/;
const resourceTypes = new Set<string>(Object.values(RESOURCE_TYPE_TO_IFC));
const shortTaskDateInLine = /'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}'/;
const shortTaskDate = /^'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}'$/;
const taskDateSlots = [
  TASKTIME_SLOT.scheduleStart, TASKTIME_SLOT.scheduleFinish, TASKTIME_SLOT.earlyStart, TASKTIME_SLOT.earlyFinish,
  TASKTIME_SLOT.lateStart, TASKTIME_SLOT.lateFinish, TASKTIME_SLOT.statusTime, TASKTIME_SLOT.actualStart, TASKTIME_SLOT.actualFinish,
];
const fileNameHeader = 'FILE_NAME(';
const nativeFileTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;

function sameNativeHeaderLine(actual: string, written: string): boolean {
  if (actual === written) return true;
  if (!written.startsWith(fileNameHeader)) return false;
  const nameEnd = stepStringEnd(written, fileNameHeader.length);
  const timeStart = nameEnd + 3;
  const timeEnd = stepStringEnd(written, timeStart - 1);
  if (nameEnd < 0 || timeEnd < timeStart || actual.slice(0, timeStart) !== written.slice(0, timeStart)
    || actual.slice(timeEnd) !== written.slice(timeEnd)) return false;
  const time = actual.slice(timeStart, timeEnd);
  if (!nativeFileTime.test(time)) return false;
  const date = new Date(time + 'Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19) === time;
}

export interface NativeRenameScope {
  readonly index: StepIndex;
  readonly actual: readonly string[];
  readonly first: number;
  readonly foreignAt: number;
  readonly entityCount: number;
  readonly taskCount: number;
  readonly workPlan: number;
  readonly schedule: number;
  readonly seconds: number;
  readonly recoveryPlan: RecoveryPlanRanges;
  readonly renameSource: ReturnType<typeof renameSourceIndex>;
  readonly rootGuids: ReadonlySet<string>;
}

type NativeSource = Pick<IfcSource, 'bytes' | 'sha256' | 'lineEnding' | 'sourceSlots' | 'buildingModel' | 'classes'>
  & Partial<Pick<IfcSource, 'chunkIds' | 'chunkStarts'>> & { readonly foreignMembers: { readonly length: number } };

function keepsAuxiliaryGuid(index: StepIndex, part: number): boolean {
  const type = index.type(part);
  if (type === 'IFCRELAGGREGATES') {
    return index.type(index.refAt(part, 4)) === 'IFCWORKPLAN'
      && index.refsAt(part, 5).every(schedule => index.type(schedule) === 'IFCWORKSCHEDULE');
  }
  if (type === 'IFCRELASSIGNSTOPROCESS' || type === 'IFCRELASSIGNSTOCONTROL') {
    const relatedType = index.type(index.refAt(part, 6));
    return hasOwnOrigin(index, part) && (type === 'IFCRELASSIGNSTOPROCESS' ? relatedType === 'IFCTASK'
      : relatedType === 'IFCWORKSCHEDULE' || relatedType === 'IFCWORKCALENDAR');
  }
  if (type === 'IFCRELNESTS') {
    const parent = index.refAt(part, 4);
    const parentType = index.type(parent);
    if (parentType === 'IFCCREWRESOURCE') return true;
    if (!hasOwnOrigin(index, part)) return false;
    if (parentType === 'IFCWORKSCHEDULE') return index.argTokens(part)?.[2] === "'WBS Hoofd'";
    if (parentType !== 'IFCTASK') return false;
    const name = index.tokenText(parent, index.argTokens(parent)?.[TASK_SLOT.name]);
    return !!name && index.argTokens(part)?.[2] === ifcStr('WBS ' + name);
  }
  const pset = index.type(part) === 'IFCPROPERTYSET' ? part : index.refAt(part, 5);
  if (pset < 0 || index.type(pset) !== 'IFCPROPERTYSET') return false;
  const name = index.name(pset);
  return name === PSET.Calendar || name === PSET.Resource
    || name !== undefined && REGISTER_PSET_NAMES.has(name) && hasOwnOrigin(index, part);
}

export function sameNativeLine(index: StepIndex, part: number, foreignAt: number, actual: string, written: string, first = 0): boolean {
  if (actual === written) return true;
  const withDefaults = withNativeStoredDefaults(index, part, actual, written);
  if (actual === withDefaults) return true;
  const legacyWeek = legacyWeekLine.test(actual) && actual.replace("'Standaard werkweek'", "'Standard work week'") === written
    && isGeneratedWeek(index, part);
  const legacySchedule = index.type(part) === 'IFCWORKSCHEDULE' && index.argTokens(part)?.[WORK_CONTROL_SLOT.name] === "'Bouwplanning v1.0'"
    && actual.replace("'Bouwplanning v1.0'", "'Construction schedule v1.0'") === withDefaults && hasOwnOrigin(index, part);
  const retainedIdentity = auxiliaryGuid.test(actual) && auxiliaryGuid.test(withDefaults) && keepsAuxiliaryGuid(index, part)
    && actual.replace(auxiliaryGuid, '$1$2') === withDefaults.replace(auxiliaryGuid, '$1$2');
  if (!legacyWeek && !legacySchedule && !retainedIdentity) return false;
  for (let ref = index.inStart(part); ref < index.inEnd(part); ref++) {
    const from = index.inSource(ref);
    if (from < first || from >= foreignAt) return false;
  }
  return true;
}

export function withNativeStoredDefaults(index: StepIndex, part: number, actual: string, line: string): string {
  const type = index.type(part);
  const memberSlot = relationRoles(type);
  if (memberSlot?.members) {
    const stored = index.argTokens(part)?.[memberSlot.related];
    const written = readIndexedIfcEntity(line);
    const offered = written?.args[memberSlot.related];
    const list = /^\([\t ]*#\d+(?:[\t ]*,[\t ]*#\d+)*[\t ]*\)$/;
    if (!stored || !offered || !written || written.type !== type || stored === offered || !list.test(stored) || !list.test(offered)
      || stored.replace(/[\t ]/g, '') !== offered.replace(/[\t ]/g, '')) return line;
    const args = written.args.slice();
    args[memberSlot.related] = stored;
    return '#' + written.id + '=' + type + '(' + args.join(',') + ');';
  }
  if (type === 'IFCTIMEPERIOD') {
    const stored = index.argTokens(part);
    const written = readIndexedIfcEntity(line);
    if (stored?.length !== 2 || written?.type !== type || written.args.length !== 2) return line;
    const clock = (token: string) => {
      if (!/^'[^']+'$/.test(token)) return undefined;
      const text = token.slice(1, -1);
      const parsed = parseIfcClock(text);
      return parsed && !parsed.preserve && !partialDateTime(text, 'tijd', true) ? parsed.minutes : undefined;
    };
    const [oldStart, oldEnd] = stored.map(clock);
    const [start, end] = written.args.map(clock);
    if (start === undefined || start >= 1440 || end === undefined) return line;
    const periodEnd = (value: number) => value <= start ? value + 1440 : value;
    const keptStart = oldStart === start ? stored[0] : written.args[0];
    const keptEnd = oldEnd !== undefined && periodEnd(oldEnd) === periodEnd(end) ? stored[1] : written.args[1];
    return '#' + written.id + '=IFCTIMEPERIOD(' + keptStart + ',' + keptEnd + ');';
  }
  if (type === 'IFCTASKTIME') {
    const preserveZero = actual.endsWith(',0.00);') && line.endsWith(',$);');
    if (!preserveZero && !shortTaskDateInLine.test(actual)) return line;
    const stored = index.argTokens(part);
    if (!stored || (!preserveZero && !taskDateSlots.some(slot => shortTaskDate.test(stored[slot] ?? '')))) return line;
    const emitted = readIndexedIfcEntity(line);
    if (emitted?.type !== type || emitted.args.length !== stored.length) return line;
    const args = emitted.args.slice();
    for (const slot of taskDateSlots) {
      if (shortTaskDate.test(stored[slot]) && args[slot] === stored[slot].slice(0, -1) + ":00'") args[slot] = stored[slot];
    }
    if (preserveZero) args[TASKTIME_SLOT.completion] = '0.00';
    return '#' + emitted.id + '=IFCTASKTIME(' + args.join(',') + ');';
  }
  if (resourceTypes.has(type) && line.endsWith(',.NOTDEFINED.);')) {
    const args = index.argTokens(part);
    const stored = args?.[RESOURCE_SLOT.predefinedType];
    if (args?.[RESOURCE_SLOT.objectType] === '$' && (stored === '$' || stored === '.USERDEFINED.')
      && hasOwnOrigin(index, part)) return line.slice(0, -'.NOTDEFINED.);'.length) + stored + ');';
  }
  if (type !== 'IFCWORKPLAN' && type !== 'IFCWORKSCHEDULE') return line;
  const args = index.argTokens(part);
  if (!args || !hasOwnOrigin(index, part)) return line;
  if (line.endsWith(',.PLANNED.);') && args.length === WORK_CONTROL_SLOT.predefinedType + 1
    && args[WORK_CONTROL_SLOT.predefinedType] === '$') return line.replace(/,\.PLANNED\.\);$/, ',$);');
  if (type !== 'IFCWORKSCHEDULE' || !line.endsWith(',.BASELINE.);')
    || args[WORK_CONTROL_SLOT.predefinedType] !== '.BASELINE.' || args[WORK_CONTROL_SLOT.startTime] !== '$') return line;
  const emitted = readIndexedIfcEntity(line);
  if (!emitted || emitted.args[WORK_CONTROL_SLOT.globalId] !== args[WORK_CONTROL_SLOT.globalId]) return line;
  const emittedArgs = emitted.args.slice();
  emittedArgs[WORK_CONTROL_SLOT.startTime] = '$';
  return '#' + emitted.id + '=IFCWORKSCHEDULE(' + emittedArgs.join(',') + ');';
}

function isGeneratedWeek(index: StepIndex, part: number): boolean {
  const start = index.inStart(part), owner = index.inSource(start), recurrence = index.refAt(part, 3);
  return start + 1 === index.inEnd(part) && index.type(owner) === 'IFCWORKCALENDAR'
    && index.inArg(start) === workCalendarSlots(index.argTokens(owner) ?? []).workingTimes
    && index.type(recurrence) === 'IFCRECURRENCEPATTERN' && index.argTokens(recurrence)?.[0] === '.WEEKLY.';
}

export function withNativeAuxiliaryGuid(index: StepIndex, part: number, line: string): string {
  if (!auxiliaryGuid.test(line) || !keepsAuxiliaryGuid(index, part)) return line;
  const guid = index.globalId(part);
  return preservedGlobalId.test(guid) ? line.replace(auxiliaryGuid, (_match, before: string, after: string) => before + guid + after) : line;
}

export function withRetainedWorkPlanText(index: StepIndex, part: number, line: string, retainDescription: boolean): string {
  if (index.type(part) !== 'IFCWORKPLAN' || !line.includes('=IFCWORKPLAN(')) return line;
  const before = index.argTokens(part);
  const next = readIndexedIfcEntity(line);
  if (!before || !next || before.length !== next.args.length) return line;
  const args = next.args.slice();
  args[WORK_CONTROL_SLOT.name] = before[WORK_CONTROL_SLOT.name];
  if (retainDescription) args[WORK_CONTROL_SLOT.description] = before[WORK_CONTROL_SLOT.description];
  return '#' + next.id + '=IFCWORKPLAN(' + args.join(',') + ');';
}

export function inspectNativeRenameSource(source: NativeSource, scanned?: StepIndex): NativeRenameScope | undefined {
  if (source.lineEnding !== '\n' || source.sourceSlots?.size || source.foreignMembers.length || source.buildingModel) return undefined;
  const index = scanned ?? scanForeignStep(source.bytes);
  const { classes } = source;
  if (classes.length !== index.count || (source.chunkStarts && source.chunkStarts.length !== index.count + 1)) return undefined;
  let project: number | undefined, first = -1, part = 0, workPlan = -1, schedule = -1, taskCount = 0;
  const roots = new Set<string>();
  for (let i = 0; i < index.count; i++) {
    if (!index.isEntity(i)) continue;
    if (first < 0) first = i;
    const root = isKnownRootType(index.type(i)) ? index.globalId(i) : '';
    if (root && roots.has(root)) return undefined;
    if (root) roots.add(root);
    const id = Number(index.id(i));
    if (!Number.isSafeInteger(id) || (source.chunkIds && id !== source.chunkIds[i])
      || (source.chunkStarts && source.chunkStarts[i] !== index.start(i))) return undefined;
    if (index.type(i) === 'IFCPROJECT') {
      if (project !== undefined) return undefined;
      project = id;
    }
    if (index.type(i) === 'IFCWORKPLAN') {
      if (workPlan >= 0 || classes[i] !== 1) return undefined;
      workPlan = i;
    }
    if (index.type(i) === 'IFCWORKSCHEDULE') {
      if (schedule >= 0 || classes[i] !== 1) return undefined;
      schedule = i;
    }
    if (index.type(i) === 'IFCTASK') taskCount++;
    part++;
  }
  if (project === undefined || workPlan < 0 || schedule < 0 || taskCount === 0) return undefined;
  const owner = index.refAt(schedule, WORK_CONTROL_SLOT.ownerHistory);
  if (owner < 0 || index.type(owner) !== 'IFCOWNERHISTORY') return undefined;
  const seconds = Number(index.argTokens(owner)?.[7]);
  if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds >= 253402300800) return undefined;
  const after = first + part;
  let foreignAt = after;
  while (foreignAt > first && classes[foreignAt - 1] !== 1 && index.type(foreignAt - 1) === 'IFCRELASSIGNSTORESOURCE') foreignAt--;
  if (foreignAt === after || foreignAt <= first) return undefined;
  for (let i = foreignAt; i < after; i++) {
    const args = index.argTokens(i);
    const resource = index.refAt(i, 6);
    if (!ifcGlobalId.test(index.globalId(i)) || args?.length !== 7 || args[1] !== '$' || resource < first || resource >= foreignAt) return undefined;
    for (let ref = index.outStart(i); ref < index.outEnd(i); ref++) {
      if (index.outTarget(ref) < first || index.outTarget(ref) >= foreignAt) return undefined;
    }
  }
  const ownedEnd = index.entityStart(foreignAt);
  if (source.bytes[ownedEnd - 1] !== 10) return undefined;
  const markerGuid = ifcGuid128(`recovery_foreign:${source.sha256}`);
  const relationGuid = ifcGuid128(`recovery_foreign_rel:${source.sha256}`);
  if (roots.has(markerGuid) || roots.has(relationGuid) || markerGuid === relationGuid) return undefined;
  const recoveryPlan = { ownedEnd, owner: Number(index.id(owner)), project,
    nextId: Number(index.id(foreignAt - 1)) + 1, markerGuid, relationGuid };
  return { index, first, foreignAt, entityCount: part, taskCount, workPlan, schedule, seconds, recoveryPlan, rootGuids: roots,
    actual: decode.decode(source.bytes).split('\n'), renameSource: renameSourceIndex(index, classes, schedule) };
}

export function nativeRenameIndex(source: IfcSource, scanned?: StepIndex, known?: NativeRenameScope | null): RenameIndex | undefined {
  const opened = source.opened;
  if (!opened?.project.startDate || opened.xerSourceArchive || opened.baselines?.length || opened.recordedSourceFormat
    || opened.withheldTaskTimeFields || source.unusedKeys?.length || source.detached || hasSharedGlobalIds(opened.ifcGlobalIds)) return undefined;
  const scope = known === undefined ? inspectNativeRenameSource(source, scanned) : known;
  if (!scope || scope.taskCount !== opened.tasks.length) return undefined;
  const { index, actual, first, foreignAt, entityCount, workPlan, schedule, seconds, recoveryPlan } = scope;
  const { classes } = source;
  const written = writeIfcProjection(opened, new Date(seconds * 1000));
  const header = written.header.slice(0, -1).split('\n'), footer = written.footer.slice(1).split('\n');
  if (actual.length !== header.length + entityCount + footer.length || written.lines.length !== foreignAt - first
    || header.some((line, i) => !sameNativeHeaderLine(actual[i], line))
    || footer.some((line, i) => line !== actual[header.length + entityCount + i])) return undefined;
  for (let i = 0; i < written.lines.length; i++) {
    if (!sameNativeLine(index, first + i, foreignAt, actual[header.length + i], written.lines[i])) return undefined;
  }
  const inD = new Uint8Array(index.count);
  for (const { id } of opened.tasks) {
    const chunk = index.chunkOf(String(source.stepIds[ifcObjectSeed('task', id)]));
    if (chunk < first || chunk >= foreignAt || classes[chunk] !== 1 || index.type(chunk) !== 'IFCTASK' || inD[chunk]) return undefined;
    inD[chunk] = 1;
  }
  return { ...scope.renameSource, selection: { inD, workPlan, liveSchedules: [schedule] },
    literalCalendarIds: written.literalCalendarIds, recoveryPlan,
    taskSpans: written.taskSpans, taskProperties: written.taskProperties,
    taskStructure: { first, foreignAt, lineOffset: header.length - first, emitted: written.emitted, rootGuids: scope.rootGuids } };
}

export function verifyNormalizedOwnedProjection(source: IfcSource, index: StepIndex, classification: Classification,
  idPlan: () => WriterMergeIds, projection?: FirstPlanningProjection, writtenInput?: WriteIFCInput,
  storedOutput?: WriteIFCInput): RenameIndex | undefined {
  if (source.renameProof?.checked !== 'full') return undefined;
  if (classification.foreignOrigin.length || classification.foreignMembers.length) {
    const stored = storedOutput && storedProjectionIdentities(source, index, storedOutput);
    if (!stored) return undefined;
    return matchStoredOwnedRows(source, stored, index, classification, idPlan);
  }
  const current = projectMatchingOwnedRows(source, index, classification, idPlan, projection)
    ?? matchLegacyOwnedRows(source, index, classification, idPlan);
  if (current) {
    const stored = !current.taskStructure?.independentPrefix && storedOutput
      ? storedProjectionIdentities(source, index, storedOutput) : undefined;
    return stored ? { ...current, storedProjectionInput: stored } : current;
  }
  const written = writtenInput && matchStoredOwnedRows(source, writtenInput, index, classification, idPlan);
  if (written || !storedOutput || !source.opened) return written;
  const stored = storedProjectionIdentities(source, index, storedOutput);
  return stored && matchStoredOwnedRows(source, stored, index, classification, idPlan);
}

export function storedProjectionIdentities(source: IfcSource, index: StepIndex, stored: WriteIFCInput): WriteIFCInput | undefined {
  const opened = source.opened;
  const otherCalendars = (input: WriteIFCInput) => (input.resourceCalendars ?? []).filter(calendar => calendar.id !== input.project.calendarId);
  if (!opened || stored.project.id !== opened.project.id || stored.calendar.id !== opened.calendar.id
    || stored.tasks.length !== opened.tasks.length || stored.tasks.some((task, i) => task.id !== opened.tasks[i].id)
    || stored.assignments.length !== opened.assignments.length) return undefined;

  const guids = { ...stored.ifcGlobalIds };
  const align = (kind: 'res' | 'cal' | 'seq', read: readonly { id: string }[], active: readonly { id: string }[]) => {
    if (read.length !== active.length) return undefined;
    const same = new Set(active.map(item => item.id));
    const ids = new Map<string, string>();
    if (same.size !== active.length) return undefined;
    if (read.every(item => same.delete(item.id))) return ids;
    const byGuid = new Map<string, string>();
    for (const { id } of active) {
      const step = source.stepIds[ifcObjectSeed(kind, id)];
      const guid = step === undefined ? '' : index.globalId(index.chunkOf(step));
      if (!guid || byGuid.has(guid)) return undefined;
      byGuid.set(guid, id);
    }
    for (const { id } of read) {
      const seed = ifcObjectSeed(kind, id), guid = stored.ifcGlobalIds?.[seed];
      if (!guid) return undefined;
      const session = byGuid.get(guid);
      if (!session) return undefined;
      byGuid.delete(guid);
      if (session === id) continue;
      ids.set(id, session);
      delete guids[seed];
    }
    for (const [id, session] of ids) guids[ifcObjectSeed(kind, session)] = stored.ifcGlobalIds![ifcObjectSeed(kind, id)];
    return ids;
  };
  const resources = align('res', stored.resources, opened.resources);
  const calendars = align('cal', otherCalendars(stored), otherCalendars(opened));
  const sequences = align('seq', stored.sequences, opened.sequences);
  if (!resources || !calendars || !sequences) return undefined;
  const resource = (id: string) => resources.get(id) ?? id;
  const domain = resources.size || calendars.size || sequences.size
    ? withRenamedPlanningIds(stored, { resource, calendar: id => calendars.get(id) ?? id, ifcGlobalIds: guids })
    : stored;
  const pair = (assignment: WriteIFCInput['assignments'][number]) => JSON.stringify([assignment.taskId, assignment.resourceId]);
  const byPair = new Map<string, { ids: string[]; read: number }>();
  for (const assignment of opened.assignments) {
    const key = pair(assignment);
    const bucket = byPair.get(key) ?? { ids: [], read: 0 };
    bucket.ids.push(assignment.id);
    byPair.set(key, bucket);
  }
  const assignments: WriteIFCInput['assignments'] = [];
  for (const assignment of domain.assignments) {
    const bucket = byPair.get(pair(assignment));
    const id = bucket?.ids[bucket.read++];
    if (id === undefined) return undefined;
    assignments.push({ ...assignment, id });
  }
  return { ...domain, assignments,
    sequences: sequences.size ? domain.sequences.map(sequence => ({ ...sequence, id: sequences.get(sequence.id) ?? sequence.id })) : domain.sequences };
}

function matchStoredOwnedRows(source: IfcSource, stored: WriteIFCInput, index: StepIndex, classification: Classification,
  idPlan: () => WriterMergeIds): RenameIndex | undefined {
  const storedSource = { ...source, opened: stored };
  const projected = matchLegacyOwnedRows(storedSource, index, classification, idPlan)
    ?? projectMatchingOwnedRows(storedSource, index, classification, idPlan);
  return projected && { ...projected, requiresWholePlanningProjection: true, legacySourceForms: projected.legacySourceForms ?? {},
    storedProjectionInput: stored };
}

function hasDefaultSourceProjection(plan: WriterMergeIds): boolean {
  return !plan.baselineHeads.size && !plan.sourceTaskTimes?.size && !plan.sourceDayLagIds?.size && !plan.sourceBandCalendarIds?.size
    && !plan.sourceCalendarsWithoutShift?.size && !plan.sourceBaselineHeadGuids?.size && !plan.sourceBaselineTaskAliases?.rows.size && !plan.retainedAggregateSchedules?.size
    && !plan.unusedAssignmentKeys?.size && !plan.foreignAssignmentKeyNames?.size && !plan.sourceBareAssignmentKeys?.size && !plan.sourceSchedulingProfileJson
    && !plan.reuseAuxiliary && !plan.reuseTaskRows;
}

function matchLegacyOwnedRows(source: IfcSource, index: StepIndex, classification: Classification,
  idPlan: () => WriterMergeIds): RenameIndex | undefined {
  const { opened } = source;
  if (!opened?.tasks.length || source.detached || source.unusedKeys?.length) return undefined;
  const retainedSchedules = retainedAggregateSchedules(index, classification);
  const plan = { ...sourceFormPlan(idPlan(), opened, opened, index, source.stepIds, true),
    ...(retainedSchedules?.size ? { retainedAggregateSchedules: retainedSchedules } : {}) };
  if (hasDefaultSourceProjection(plan)) return undefined;
  const verified = projectMatchingOwnedRows(source, index, classification, () => plan);
  return verified && { ...verified, requiresWholePlanningProjection: true, legacySourceForms: { retainedSchedules } };
}

function retainedAggregateSchedules(index: StepIndex, { selection, classes }: Classification): ReadonlySet<number> | undefined {
  if (selection.workPlan < 0 || !selection.liveSchedules.length) return undefined;
  const schedules = [selection.liveSchedules[0], ...selection.ownBaselines];
  const covered = new Set<number>();
  for (const schedule of schedules) {
    const id = Number(index.id(schedule));
    for (let ref = index.inStart(schedule); ref < index.inEnd(schedule); ref++) {
      const relation = index.inSource(ref);
      if (classes[relation] === 1 || index.inArg(ref) !== 5 || index.type(relation) !== 'IFCRELAGGREGATES') continue;
      if (index.type(index.refAt(relation, 4)) !== 'IFCWORKPLAN'
        || index.refsAt(relation, 5).some(part => index.type(part) !== 'IFCWORKSCHEDULE')) return undefined;
      if (covered.has(id)) return undefined;
      covered.add(id);
    }
  }
  return covered;
}

function reuseFirstPlanningProjection(projection: FirstPlanningProjection, opened: WriteIFCInput, plan: WriterMergeIds, seconds: number) {
  const { plan: before, written } = projection;
  if (projection.input !== opened || projection.seconds !== seconds || before.keep.size
    || !hasDefaultSourceProjection(before) || !hasDefaultSourceProjection(plan)
    || before.firstId !== plan.firstId || before.projectSourceId !== plan.projectSourceId || before.appSourceId !== plan.appSourceId
    || [opened.calendar, ...(opened.resourceCalendars ?? [])].some(calendar => calendar.workingExceptions?.length)) return undefined;
  const kept = new Set<number>();
  for (const [role, id] of plan.keep) {
    const first = written.emittedId(role);
    if (typeof first !== 'number' || projection.placedIds.get(first) !== id || !plan.reserved.has(id)) return undefined;
    kept.add(id);
  }
  for (const id of before.reserved) if (!plan.reserved.has(id)) return undefined;
  for (const id of plan.reserved) if (!before.reserved.has(id) && !kept.has(id)) return undefined;
  return written;
}

export async function verifyStampedOwnedProjection(source: IfcSource, index: StepIndex, classification: Classification,
  idPlan: () => WriterMergeIds): Promise<RenameIndex | undefined> {
  const block = stampedOwnedBlock(index, classification.classes);
  if (!block || index.danglingRefCount || !await matchesOwnedPlanningStamp(source.bytes, block)) return undefined;
  const first = classification.classes.indexOf(1), last = classification.classes.lastIndexOf(1);
  const separator = new TextEncoder().encode(source.lineEnding);
  for (let part = first; part <= last; part++) {
    const start = index.start(part);
    if (classification.classes[part] === 1 && index.entityStart(part) !== start + separator.length
      || separator.some((byte, at) => byte !== source.bytes[start + at])) return undefined;
  }
  const mixed = classification.foreignOrigin.length > 0 || classification.foreignMembers.length > 0;
  const projected = mixed ? undefined : projectMatchingOwnedRows(source, index, classification, idPlan)
    ?? matchLegacyOwnedRows(source, index, classification, idPlan);
  if (projected?.taskStructure?.independentPrefix && !projected.taskStructure.interrupted && !projected.taskStructure.splitAggregates
    && await matchesStampedMixedOwnership(source.bytes, undefined)) return projected;
  if (!source.opened) return undefined;
  const stored = await pristineDomain(index, classification, source);
  const aligned = mixed || projected ? storedProjectionIdentities(source, index, stored) : stored;
  if (!aligned) return undefined;
  const verified = projected ? { ...projected, storedProjectionInput: aligned }
    : matchStoredOwnedRows(source, aligned, index, classification, idPlan);
  if (!verified?.taskStructure || !await matchesStampedMixedOwnership(source.bytes, verified.mixedPlanning)) return undefined;
  if (!await sameOpenedPlanning(stored, source.opened)) return undefined;
  return verified;
}

export function verifyUnstampedModelProjection(source: IfcSource, index: StepIndex, classification: Classification,
  idPlan: () => WriterMergeIds): RenameIndex | undefined {
  if (!source.buildingModel || index.danglingRefCount || classification.foreignOrigin.length || classification.foreignMembers.length
    || source.sourceSlots?.size || source.foreignMembers.length) return undefined;
  const layout = ownedPlanningLayout(index, classification.classes);
  if (!layout || layout.interrupted || !hasUnstampedPlanningFooter(source.bytes, index.start(index.count - 1))) return undefined;
  assertSameSource(index, classification, source);
  if (source.chunkStarts.length !== index.count + 1 || source.chunkStarts[index.count] !== source.bytes.length
    || source.chunkStarts.subarray(0, index.count).some((offset, part) => offset !== index.start(part))) return undefined;
  const projected = projectMatchingOwnedRows(source, index, classification, idPlan);
  return projected?.taskStructure?.independentPrefix && !projected.requiresWholePlanningProjection ? projected : undefined;
}

export async function sameOpenedPlanning(stored: WriteIFCInput, opened: WriteIFCInput): Promise<boolean> {
  await loadScratchDocumentContextFactory();
  const withAssignmentOrdinals = (input: WriteIFCInput) => ({ ...input, assignments: input.assignments.map((a, i) => ({ ...a, id: String(i) })) });
  return sameWriteValue(withAssignmentOrdinals(openMergePlanningForVerification(stored)), withAssignmentOrdinals(opened));
}

function inStoredCalendarOrder(opened: WriteIFCInput, index: StepIndex, stepIds: IfcSource['stepIds']): WriteIFCInput {
  const calendars = opened.resourceCalendars;
  if (!calendars || calendars.length < 2) return opened;
  const parts = calendars.map(calendar => ({ calendar, part: index.chunkOf(stepIds[`cal:${calendar.id}`]) }));
  if (parts.some(({ part }) => part < 0 || index.type(part) !== 'IFCWORKCALENDAR')
    || parts.every(({ part }, i) => i === 0 || parts[i - 1].part <= part)) return opened;
  return { ...opened, resourceCalendars: parts.sort((a, b) => a.part - b.part).map(({ calendar }) => calendar) };
}

function projectMatchingOwnedRows(source: IfcSource, index: StepIndex, classification: Classification,
  idPlan: () => WriterMergeIds, projection?: FirstPlanningProjection): RenameIndex | undefined {
  const { opened, classes, lineEnding } = source;
  const { selection } = classification;
  if (!opened?.project.startDate || opened.xerSourceArchive || opened.recordedSourceFormat || opened.withheldTaskTimeFields
    || source.detached || source.unusedKeys?.length
    || !selection.liveSchedules.length || hasSharedGlobalIds(opened.ifcGlobalIds)) return undefined;
  const layout = ownedPlanningLayout(index, classes, projection?.retainedPlan?.claims.index.count);
  if (!layout) return undefined;
  const { first, foreignAt, interrupted } = layout;
  const schedule = selection.liveSchedules[0];
  if (source.stepIds[`ws:${opened.project.id}`] !== Number(index.id(schedule))
    || selection.liveSchedules.slice(1).some(part => classes[part] === 1)) return undefined;
  const mixed = !!(classification.foreignOrigin.length || classification.foreignMembers.length || source.sourceSlots?.size || source.foreignMembers.length);
  const splitAggregates = splitScheduleAggregates(index, classification, first, foreignAt);
  const foreign = mixed ? matchMixedPlanning(source, index, classification, splitAggregates?.rows) : undefined;
  if (mixed && !foreign) return undefined;
  const scheduleOwner = index.refAt(schedule, WORK_CONTROL_SLOT.ownerHistory);
  let owner = scheduleOwner;
  if (mixed && (owner < first || owner >= foreignAt || classes[owner] !== 1)) {
    const ownClocks = [];
    for (let part = first; part < foreignAt; part++) {
      if (classes[part] === 1 && index.type(part) === 'IFCOWNERHISTORY'
        && index.application(index.refAt(part, 1))?.identifier === 'OPS') ownClocks.push(part);
    }
    if (ownClocks.length !== 1) return undefined;
    owner = ownClocks[0];
  }
  const seconds = Number(index.argTokens(owner)?.[7]);
  if (owner < first || owner >= foreignAt || classes[owner] !== 1 || index.type(owner) !== 'IFCOWNERHISTORY'
    || !Number.isSafeInteger(seconds) || seconds < 0 || seconds >= 253402300800) return undefined;
  const plan = idPlan();
  const reused = projection && reuseFirstPlanningProjection(projection, opened, plan, seconds);
  const retainedMetadata = retainedCalendarMetadata(index, classes, opened, source.stepIds);
  if (!retainedMetadata) return undefined;
  const writerInput = inStoredCalendarOrder(opened, index, source.stepIds);
  const projected = omitRetainedCalendarProjection(
    reused ?? writeIfcProjection(withStoredBaselineRowGuids(writerInput, plan), new Date(seconds * 1000), plan),
    index, retainedMetadata, opened, source.stepIds);
  if (!projected) return undefined;
  const retainedMembers = retainedScheduleMembers(index, classification);
  const retainedAssignments = mixed || interrupted ? retainedAssignmentMembers(index, classification) : new Map();
  if (!retainedAssignments) return undefined;
  const complete = withRetainedPlanningMembership(projected, retainedMembers, retainedAssignments, foreign?.proof.copiedScheduleControls, source, opened);
  if (!complete) return undefined;
  const partition = splitAggregates && partitionScheduleAggregate(complete, splitAggregates);
  if (splitAggregates && (!partition || partition.added)) return undefined;
  const writer = partition?.writer ?? complete;
  const exactPlacedRows = projection?.exactPlacedRows && reused === writer && !mixed && !interrupted && !splitAggregates;
  const retainedRows = foreign && copiedMixedRowIds(foreign.proof);
  const compared = retainedRows?.size || interrupted || splitAggregates
    ? Array.from({ length: foreignAt - first }, (_, i) => first + i)
      .filter(part => classes[part] === 1 && !retainedRows?.has(source.chunkIds[part]) && !splitAggregates?.rows.has(source.chunkIds[part]))
    : undefined;
  let lines = writer.lines;
  if (interrupted) {
    const sourceRoles = assignmentPlacementIds(source.stepIds);
    const writerRoles = assignmentPlacementIds(writerStepIds(opened, writer.idMap));
    const split = placeAssignmentRows(opened, index, classes, id => sourceRoles.get(id), lines, line => projectedAssignmentTask(line, writerRoles),
      sourceDepartures(index, classification, source.stepIds, opened));
    let position = split.block.length;
    const ordered = [...split.block];
    const anchors = [...split.after].sort(([a], [b]) => a - b);
    for (const [anchor, delayed] of anchors) {
      if (delayed.some((_, ordinal) => compared![position + ordinal] !== anchor + ordinal + 1)) return undefined;
      position += delayed.length;
      for (const line of delayed) ordered.push(line);
    }
    if (split.block.some((_, ordinal) => compared![ordinal] >= (anchors[0]?.[0] ?? foreignAt))) return undefined;
    lines = ordered;
  }
  if (lines.length !== (compared?.length ?? foreignAt - first)) return undefined;
  const separator = new TextEncoder().encode(lineEnding);
  const boundary = (end: number) => separator.every((byte, at) => byte === source.bytes[end + at]);
  let ids: Map<number, number> | undefined;
  for (let i = 0; !exactPlacedRows && i < lines.length; i++) {
    const part = compared?.[i] ?? first + i;
    const line = lines[i];
    const id = Number(line.slice(1, line.indexOf('='))), before = source.chunkIds[part];
    if (!index.isEntity(part) || !boundary(index.end(part))) return undefined;
    if (id !== before && !ids) {
      ids = new Map();
      for (let earlier = 0; earlier < i; earlier++) {
        const kept = source.chunkIds[compared?.[earlier] ?? first + earlier];
        ids.set(kept, kept);
      }
    }
    if (ids) {
      if (ids.has(id)) return undefined;
      ids.set(id, before);
    }
  }
  const sameIds = ids === undefined;
  const remap = (id: number) => ids?.get(id) ?? id;
  for (let i = 0; !exactPlacedRows && i < lines.length; i++) {
    const part = compared?.[i] ?? first + i;
    const current = decode.decode(source.bytes.subarray(index.entityStart(part), index.end(part)));
    const line = lines[i];
    const raw = sameIds ? line : remapWriterTextIdLine(
      replaceRefsOutsideText(line, id => ids?.has(id) ? '#' + remap(id) : undefined), remap);
    const pure = part !== selection.workPlan || source.sourceSlots?.has(Number(index.id(part)))
      ? raw : withRetainedWorkPlanText(index, part, raw, plan.projectSourceId !== undefined);
    const projected = foreign ? foreign.project(part, pure) : pure;
    if (projected === undefined || !sameNativeLine(index, part, foreignAt, current, projected, first)) return undefined;
  }
  if (foreign && !foreign.complete()) return undefined;
  const project = plan.projectSourceId ?? remap(writer.idMap.get('_project') ?? -1);
  if (index.type(index.chunkOf(project)) !== 'IFCPROJECT') return undefined;
  const retained = projection?.retained?.index.count === first + 1 && !interrupted ? projection.retained : undefined;
  if (retained?.rootGuids === null) return undefined;
  const retainedRootGuids = retained?.rootGuids ?? undefined;
  const rootGuids = new Set<string>();
  for (let part = retained ? first : 0; part < index.count; part++) {
    if (!isKnownRootType(index.type(part))) continue;
    const root = index.globalId(part);
    if (!root || rootGuids.has(root) || retainedRootGuids?.has(root)) return undefined;
    rootGuids.add(root);
  }
  const markerGuid = ifcGuid128('recovery_foreign:' + source.sha256);
  const relationGuid = ifcGuid128('recovery_foreign_rel:' + source.sha256);
  if (markerGuid === relationGuid || rootGuids.has(markerGuid) || rootGuids.has(relationGuid)
    || retainedRootGuids?.has(markerGuid) || retainedRootGuids?.has(relationGuid)) return undefined;
  const snapshot = interrupted ? undefined : planningRecoveryRanges(projection?.retainedBytes ?? source.bytes, index, first, foreignAt, index.chunkOf(project));
  const ownedEnd = index.end(foreignAt - 1) + lineEnding.length;
  const nextId = recoveryNextId(index.count, part => index.isEntity(part) ? index.entityStart(part) : -1, part => source.chunkIds[part], ownedEnd, snapshot);
  if (nextId === undefined) return undefined;
  const recoveryPlan = { ownedEnd, owner: source.chunkIds[owner], project, nextId, markerGuid, relationGuid, ...(snapshot ? { snapshot } : {}) };
  const remappedEmitted = sameIds ? undefined : new Map(Array.from(writer.emitted, ([key, id]) =>
    [key, typeof id === 'number' ? remap(id) : id.map(remap)] as const));
  const remappedTaskProperties = sameIds ? undefined : new Map(Array.from(writer.taskProperties, ([key, groups]) => [key, new Map(Array.from(groups,
    ([name, rows]) => [name, rows.map(row => ({ ...row, id: remap(row.id) }))] as const))] as const));
  const emitted = Object.getOwnPropertyDescriptor(writer, 'emitted') as TypedPropertyDescriptor<typeof writer.emitted>;
  const properties = Object.getOwnPropertyDescriptor(writer, 'taskProperties') as TypedPropertyDescriptor<typeof writer.taskProperties>;
  const ready = renameIndex(index, { ...classification, selection: { ...selection, liveSchedules: [schedule] } }, writer.literalCalendarIds);
  const independentPrefix = retained || ready.data.outTarget.subarray(0, ready.data.outOff[first]).every(target => target >= 0 && target < first);
  return {
    get data() { return ready.data; },
    selection: ready.selection, literalCalendarIds: ready.literalCalendarIds, clockReferences: ready.clockReferences,
    clockOwner: owner, recoveryPlan, taskSpans: writer.taskSpans,
    get taskProperties() { return remappedTaskProperties ?? properties.get?.() ?? properties.value!; },
    ...(foreign ? { mixedPlanning: foreign.proof } : {}),
    ...(retainedMetadata.length ? { retainedCalendarMetadata: retainedMetadata } : {}),
    ...(retainedMembers.size ? { retainedScheduleMembers: retainedMembers } : {}),
    ...(retainedAssignments.size ? { retainedAssignmentMembers: retainedAssignments } : {}),
    ...(!independentPrefix || interrupted || foreign || splitAggregates || retainedMetadata.length || retainedMembers.size || retainedAssignments.size
      ? { requiresWholePlanningProjection: true } : {}),
    projectedIds: { stepIds: source.stepIds, calendarId: opened.project.calendarId, plan },
    taskStructure: { ...layout, get emitted() { return remappedEmitted ?? emitted.get?.() ?? emitted.value!; },
      rootGuids, ...(retainedRootGuids ? { retainedRootGuids } : {}),
      ...(splitAggregates ? { splitAggregates } : {}), ...(independentPrefix ? { independentPrefix: true } : {}) },
  };
}

export function recoveryNextId(count: number, entityStart: (part: number) => number, id: (part: number) => number, ownedEnd: number,
  snapshot: RecoveryPlanRanges['snapshot']): number | undefined {
  const ranges = snapshot ? [...snapshot.retained, [snapshot.ownedStart, ownedEnd] as const].sort((a, b) => a[0] - b[0]) : [[0, ownedEnd] as const];
  let high = 0, at = 0;
  for (let part = 0; part < count && at < ranges.length; part++) {
    const start = entityStart(part);
    if (start < 0) continue;
    while (at < ranges.length && start >= ranges[at][1]) at++;
    if (at < ranges.length && start >= ranges[at][0]) high = Math.max(high, id(part));
  }
  return high + RECOVERY_SOURCE_MARKER_ROWS <= MAX_STEP_ID ? high + 1 : undefined;
}

export function planningRecoveryRanges(bytes: Uint8Array, index: StepIndex, first: number, end: number, project: number): RecoveryPlanRanges['snapshot'] {
  const retained = new Set<number>();
  const queue: number[] = [];
  const include = (part: number) => {
    if (part >= first && part < end || retained.has(part)) return;
    retained.add(part);
    queue.push(part);
  };
  include(project);
  const targets = retainedStepTargets(index, first, end);
  if (targets) {
    for (const target of targets) include(target);
  } else {
    for (let part = first; part < end; part++) {
      for (let ref = index.outStart(part); ref < index.outEnd(part); ref++) include(index.outTarget(ref));
    }
  }
  for (let at = 0; at < queue.length; at++) {
    const part = queue[at];
    if (part < 0 || !index.isEntity(part)) return undefined;
    const type = index.type(part);
    if (type === COMPLEX_TYPE || IFC_BUILDING_MODEL_TYPES.has(type)) return undefined;
    for (let ref = index.outStart(part); ref < index.outEnd(part); ref++) include(index.outTarget(ref));
  }
  let firstEntity = 0;
  while (firstEntity < first && !index.isEntity(firstEntity)) firstEntity++;
  const headerEnd = index.entityStart(firstEntity);
  const ranges = [...retained].sort((a, b) => a - b).map(part => [index.entityStart(part), index.end(part)] as const);
  try {
    decode.decode(bytes.subarray(0, headerEnd));
    for (const [start, end] of ranges) decode.decode(bytes.subarray(start, end));
  } catch {
    return undefined;
  }
  return {
    headerEnd, ownedStart: index.entityStart(first), retained: ranges,
  };
}
