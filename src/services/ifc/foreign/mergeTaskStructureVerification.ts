import { precomputeSha256 } from '@/services/xerSourceArchive';
import { baselineStart, type Baseline } from '@/types/baseline';
import { normalizeImportedProgress } from '@/services/importNormalize';
import { hasCheckedPlanningStamp, restampCopiedPlanning } from './ownedPlanningStamp';
import { ifcDateTime, ifcGuid128, writeIfcProjection, type ifcTaskSpan, type IfcTaskProperties, type WriteIFCInput, type WriterMergeIds } from '../ifcWriter';
import { minuteModelWriteView } from '../minuteModelWrite';
import { IFC_BASELINE_SCHEDULE_SLOTS, WORK_CONTROL_SLOT } from '../ifcWorkControlSlots';
import { taskStatusArg } from '../ifcTaskSlots';
import { relationRoles } from '../ifcSlotTables';
import { classify } from './classify';
import { foreignReferences } from './foreignReferences';
import type { IfcSource, PreparedIfcWrite } from './ifcSource';
import { pristineDomain, remapWriterTextIdLine, replaceRefsOutsideText, stepIdsInWriterText } from './lossCheck';
import { OWN_TEMPLATE_NAMES, PROP, PSET } from '../ifcPsets';
import { applyTaskStructure, sameWriteValue, type TaskStructureEdit } from './mergeEditIntent';
import { recoveryNextId, sameNativeLine, sameOpenedPlanning, storedProjectionIdentities, withNativeAuxiliaryGuid, withNativeStoredDefaults, withRetainedWorkPlanText } from './mergeNativeRename';
import { heldRelationProblems } from './departures';
import { reorderNativeTaskRows } from './mergeTaskReorder';
import { copiedMixedRowIds, preservesMixedPlanning, retainMixedPlanningRows, retainsDefaultCalendarBindings, type MixedPlanningProof } from './mixedPlanningProof';
import { projectSparseTaskStructure } from './mergeTaskSparseProjection';
import { renameSourceIndex, type RenameIndex } from './mergeTaskNameVerification';
import { matchesPlacedPlanning, mergeProjectedIdPlan, sourceFormPlan, sourceSlotsForWrittenSource, withStoredBaselineRowGuids, writerStepIds } from './mergeWriter';
import { stepIndexForPlacement, type StepPlacements } from './mergeStepLayout';
import { referenceTargetCheck } from './mergeValidation';
import { omitRetainedCalendarProjection } from './retainedCalendarMetadata';
import { assignmentPlacementIds, partitionScheduleAggregate, placeAssignmentRows, projectedAssignmentTask, splitScheduleAggregates,
  withRetainedPlanningMembership } from './retainedScheduleMembership';
import { sourceFormWhereUnchanged } from './sourceForm';
import { isKnownRootType, MAX_STEP_ID, StepIndex, stepIndexData } from './stepScanner';

const decode = new TextDecoder('utf-8', { fatal: true });
const encode = new TextEncoder();
const lineId = (line: string) => line.slice(1, line.indexOf('='));

type Piece = Uint8Array | { start: number; end: number };

function pack(source: Uint8Array, pieces: readonly Piece[], length: number): Uint8Array | undefined {
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const piece of pieces) {
    const part = piece instanceof Uint8Array ? piece : source.subarray(piece.start, piece.end);
    bytes.set(part, at);
    at += part.length;
  }
  const saved = new DataView(bytes.buffer);
  const original = new DataView(source.buffer, source.byteOffset, source.byteLength);
  at = 0;
  for (const piece of pieces) {
    if (piece instanceof Uint8Array) {
      at += piece.length;
      continue;
    }
    let i = piece.start;
    for (; i + 4 <= piece.end; i += 4, at += 4) {
      if (saved.getUint32(at) !== original.getUint32(i)) return undefined;
    }
    for (; i < piece.end; i++, at++) if (bytes[at] !== source[i]) return undefined;
  }
  return at === length ? bytes : undefined;
}

export type OwnedRow = number | { readonly line: string; readonly id: number };

export interface OwnedProjection {
  readonly rows: readonly OwnedRow[];
  readonly high: number;
  readonly stepIds: IfcSource['stepIds'];
  readonly emitted: NonNullable<RenameIndex['taskStructure']>['emitted'];
  readonly taskProperties: ReadonlyMap<string, IfcTaskProperties>;
  readonly taskSpans?: readonly ReturnType<typeof ifcTaskSpan>[];
  readonly storedProjectionInput?: WriteIFCInput;
  readonly literalCalendarIds?: readonly string[];
}

function projectTaskStructure(source: IfcSource, cached: RenameIndex, layout: NonNullable<RenameIndex['taskStructure']>,
  original: StepIndex, input: WriteIFCInput, properties: ReadonlyMap<string, IfcTaskProperties>, writtenAt: Date) {
  const fixedCalendars = new Set([input.calendar, ...(input.resourceCalendars ?? [])].filter(calendar => calendar.workTime).map(calendar => calendar.id));
  for (const id of input.ifcLiteralCalendarIds ?? []) fixedCalendars.add(id);
  const before = source.opened!;
  const spans = cached.taskSpans && cached.literalCalendarIds.every(id => fixedCalendars.has(id))
    ? new Map(before.tasks.map((task, position) => [task.id, cached.taskSpans![position]] as const)) : undefined;
  const oldTasks = new Map(before.tasks.map(task => [task.id, task]));
  const taskIds = new Set<string>();
  for (const task of input.tasks) {
    const old = oldTasks.get(task.id);
    if (old) {
      if ((!task.childIds.length) !== (!old.childIds.length)) spans?.delete(task.id);
      else if (old.wbsCode === task.wbsCode) taskIds.add(task.id);
    }
  }
  return projectOwnedInput(source, cached, layout, original, input, { properties, spans, taskIds }, writtenAt);
}

export const ownedProjections = { runs: 0 };

export function projectOwnedInput(source: IfcSource, cached: RenameIndex, layout: NonNullable<RenameIndex['taskStructure']>,
  original: StepIndex, input: WriteIFCInput, keep: Omit<NonNullable<WriterMergeIds['reuseTaskRows']>, 'record'>,
  writtenAt: Date): OwnedProjection | undefined {
  ownedProjections.runs++;
  if (cached.mixedPlanning && !retainsDefaultCalendarBindings(cached.mixedPlanning, source, input)) return undefined;
  const basePlan = mergeProjectedIdPlan(source, original, cached, input.project.calendarId);
  const legacy = cached.legacySourceForms;
  const stored = cached.storedProjectionInput;
  const writerInput = stored ? sourceFormWhereUnchanged(input, source.opened, stored).input : input;
  const idPlan = (legacy || stored) && source.opened ? { ...sourceFormPlan(basePlan, stored ?? source.opened, writerInput, original, source.stepIds, true),
    retainedAggregateSchedules: legacy?.retainedSchedules } : basePlan;
  if (layout.lineOffset !== undefined && (idPlan.projectSourceId !== undefined || idPlan.appSourceId !== undefined)) return undefined;
  const originalLines = layout.lineOffset === undefined ? undefined : decode.decode(source.bytes).split('\n');
  const originalLine = (part: number) => originalLines?.[part + layout.lineOffset!]
    ?? decode.decode(source.bytes.subarray(original.entityStart(part), original.end(part)));
  const firstId = layout.lineOffset === undefined ? Math.max(idPlan.firstId, cached.recoveryPlan!.nextId) : idPlan.firstId;
  const emittedProjection = writeIfcProjection(withStoredBaselineRowGuids(writerInput, idPlan), writtenAt, { ...idPlan, firstId, reuseAuxiliary: layout.emitted,
    reuseTaskRows: { ...keep, record: key => {
      const id = layout.emitted.get(key);
      if (typeof id !== 'number') return undefined;
      const part = original.chunkOf(id);
      if (part < layout.first || part >= layout.foreignAt) return undefined;
      const line = originalLine(part);
      return line.endsWith(';') ? { id, line } : undefined;
    } },
  });
  const withCalendars = cached.retainedCalendarMetadata
    ? omitRetainedCalendarProjection(emittedProjection, original, cached.retainedCalendarMetadata, writerInput, source.stepIds)
    : emittedProjection;
  if (!withCalendars) return undefined;
  const controls = cached.mixedPlanning?.copiedScheduleControls;
  const complete = cached.retainedScheduleMembers || cached.retainedAssignmentMembers || controls?.size
    ? withRetainedPlanningMembership(withCalendars, cached.retainedScheduleMembers ?? new Set(), cached.retainedAssignmentMembers ?? new Map(),
      controls, source, input)
    : withCalendars;
  if (!complete) return undefined;
  const split = layout.splitAggregates;
  const partition = split && partitionScheduleAggregate(complete, split);
  if (split && !partition) return undefined;
  const writer = partition?.writer ?? complete;
  const literalCalendarIds = writer.literalCalendarIds;
  if (literalCalendarIds.length !== cached.literalCalendarIds.length
    || literalCalendarIds.some((id, i) => id !== cached.literalCalendarIds[i])) {
    const old = new Set(cached.literalCalendarIds);
    const next = new Set(literalCalendarIds);
    const before = source.opened;
    if (!before || [before.calendar, ...before.resourceCalendars ?? []].some(({ id }) => old.has(id) !== next.has(id))) return undefined;
  }

  let high = writer.allocationHigh;
  for (const id of source.chunkIds) if (id > high) high = id;
  const newIds = new Map<number, number>();
  const seen = new Uint8Array(original.count);
  const priorRows = new Int32Array(writer.lines.length), rowIds = new Int32Array(writer.lines.length);
  for (let i = 0; i < writer.lines.length; i++) {
    const key = lineId(writer.lines[i]), id = Number(key);
    const old = original.chunkOf(key);
    if (old >= 0 && (old < layout.first || old >= layout.foreignAt || layout.interrupted && source.classes[old] !== 1)) return undefined;
    if (old >= 0) {
      if (seen[old]) return undefined;
      seen[old] = 1;
    } else {
      if (newIds.has(id)) return undefined;
      newIds.set(id, ++high);
    }
    priorRows[i] = old;
    rowIds[i] = id;
  }
  if (high >= MAX_STEP_ID) return undefined;
  const remap = (id: number) => newIds.get(id) ?? id;
  const keepPlanName = source.opened?.project.name === input.project.name;
  const keepPlanDescription = idPlan.projectSourceId !== undefined && source.opened?.project.description === input.project.description;
  const mixed = cached.mixedPlanning && source.opened && retainMixedPlanningRows(cached.mixedPlanning, source.opened, input, idPlan);
  const rows: OwnedRow[] = [];
  for (let i = 0; i < writer.lines.length; i++) {
    let line = writer.lines[i];
    const part = priorRows[i];
    if (keepPlanName && part === cached.selection.workPlan && !cached.mixedPlanning?.slots.has(rowIds[i])) {
      line = withRetainedWorkPlanText(original, part, line, keepPlanDescription);
    }
    if (mixed) {
      const kept = mixed.project(rowIds[i], line);
      if (kept === undefined) return undefined;
      line = kept;
    }
    const actual = part >= layout.first ? originalLine(part) : undefined;
    if (actual !== undefined && sameNativeLine(original, part, layout.foreignAt, actual, line, layout.first)) {
      rows.push(part);
      continue;
    }
    const identity = actual === undefined ? line : withNativeAuxiliaryGuid(original, part, withNativeStoredDefaults(original, part, actual, line));
    const rewrite = newIds.size ? replaceRefsOutsideText(identity, id => newIds.has(id) ? `#${newIds.get(id)}` : undefined) : identity;
    rows.push({ line: newIds.size ? remapWriterTextIdLine(rewrite, remap) : rewrite, id: remap(rowIds[i]) });
  }
  if (mixed && !mixed.complete()) return undefined;
  if (cached.mixedPlanning) {
    const retained = [...copiedMixedRowIds(cached.mixedPlanning)].map(id => original.chunkOf(id)).sort((a, b) => a - b);
    if (retained.some(part => part < layout.first || part >= layout.foreignAt || seen[part])) return undefined;
    rows.push(...retained);
  }
  const stepIds = writerStepIds(input, writer.idMap, remap);
  const emitted = newIds.size ? new Map(Array.from(writer.emitted, ([key, id]) =>
    [key, typeof id === 'number' ? remap(id) : id.map(remap)] as const)) : writer.emitted;
  const taskProperties = newIds.size ? new Map(Array.from(writer.taskProperties, ([key, groups]) => [key,
    groups === keep.properties.get(key) ? groups : new Map(Array.from(groups, ([group, records]) =>
      [group, records.map(record => ({ ...record, id: remap(record.id) }))] as const))] as const))
    : writer.taskProperties;
  const copies = split && [...split.rows.keys()].map(id => original.chunkOf(id));
  if (copies?.some(part => part < layout.first || part >= layout.foreignAt || seen[part])) return undefined;
  const ordered = copies && partition ? [...rows.slice(0, partition.at), ...copies, ...rows.slice(partition.at)] : rows;
  const placed = layout.interrupted ? placeInterruptedPlanningRows(source, original, layout, input, stepIds, ordered) : ordered;
  if (!placed) return undefined;
  return { rows: placed, high, stepIds, emitted, taskProperties, taskSpans: writer.taskSpans, literalCalendarIds,
    ...(stored ? { storedProjectionInput: writerInput } : {}) };
}

function placeInterruptedPlanningRows(source: IfcSource, index: StepIndex, layout: NonNullable<RenameIndex['taskStructure']>,
  input: WriteIFCInput, stepIds: IfcSource['stepIds'], rows: readonly OwnedRow[]): readonly OwnedRow[] | undefined {
  const sourceRoles = assignmentPlacementIds(source.stepIds);
  const writerRoles = assignmentPlacementIds(stepIds);
  const process = 'IFCRELASSIGNSTOPROCESS';
  const roles = relationRoles(process)!;
  const split = placeAssignmentRows(input, index, source.classes, id => sourceRoles.get(id), rows, row => {
    if (typeof row !== 'number') return projectedAssignmentTask(row.line, writerRoles);
    if (index.type(row) !== process) return undefined;
    return sourceRoles.get(Number(index.id(index.refAt(row, roles.relating))))?.id;
  });
  if ([...split.after.keys()].some(anchor => anchor >= layout.foreignAt)) return undefined;
  const placed = [...split.block];
  for (let part = layout.first; part < layout.foreignAt; part++) {
    if (source.classes[part] === 1) continue;
    placed.push(part);
    for (const row of split.after.get(part) ?? []) placed.push(row);
  }
  const last = placed[placed.length - 1];
  return last === undefined || typeof last === 'number' && source.classes[last] !== 1 ? undefined : placed;
}

export async function writeVerifiedTaskStructure(source: IfcSource, cached: RenameIndex, edit: TaskStructureEdit,
  writtenAt = new Date()): Promise<{ prepared: PreparedIfcWrite; index: RenameIndex } | undefined> {
  const layout = cached.taskStructure, recovery = cached.recoveryPlan;
  if (!layout || !recovery || !cached.taskProperties || !source.opened || source.detached || source.sourceSlots?.size || source.unusedKeys?.length
    || source.renameProof?.version !== 1 || source.renameProof.sha256 !== source.sha256 || await precomputeSha256(source.bytes) !== source.sha256) return undefined;
  const before = source.opened;
  const input = applyTaskStructure(before, edit);
  if (!input) return undefined;
  const original = new StepIndex({ ...cached.data, bytes: source.bytes });
  const reorder = reorderNativeTaskRows(source, original, cached, layout, before, input, edit, writtenAt);
  const projection = reorder
    ? {
      rows: Array.from({ length: layout.foreignAt - layout.first }, (_, i): OwnedRow => {
        const part = layout.first + i;
        const old = reorder.moved.get(part) ?? part;
        const line = reorder.rewritten.get(old);
        return line === undefined ? old : { line, id: cached.data.idNum[old] };
      }),
      high: recovery.nextId - 1, stepIds: source.stepIds, emitted: layout.emitted,
      taskProperties: cached.taskProperties, taskSpans: reorder.taskSpans,
    }
    : projectSparseTaskStructure(source, cached, original, before, input, edit, writtenAt)
      ?? projectTaskStructure(source, cached, layout, original, input, cached.taskProperties, writtenAt);
  return projection && placeVerifiedOwnedRows(source, cached, original, input, projection, 'task-structure', !!reorder, writtenAt);
}

function unchangedBaselines(before: WriteIFCInput | undefined, after: WriteIFCInput): ReadonlySet<string> {
  const old = new Map((before?.baselines ?? []).map(baseline => [baseline.id, JSON.stringify(baseline)]));
  return new Set((after.baselines ?? []).filter(baseline => old.get(baseline.id) === JSON.stringify(baseline)).map(baseline => baseline.id));
}

interface BaselineScheduleCheck {
  readonly classes: Uint8Array;
  readonly workPlan: number;
  readonly schedule: number;
  readonly owner: number;
  readonly stored?: MixedPlanningProof['slots'];
  readonly keptFromSource: (part: number) => boolean;
  readonly unchanged: ReadonlySet<string>;
}

function matchesBaselineSchedules(index: StepIndex, input: WriteIFCInput, literalCalendarIds: readonly string[], writtenAt: Date,
  { classes, workPlan, schedule, owner, stored, keptFromSource, unchanged }: BaselineScheduleCheck): boolean {
  let parent = -1;
  for (let r = index.inStart(schedule); r < index.inEnd(schedule); r++) {
    const relation = index.inSource(r);
    if (index.inArg(r) !== 5 || index.type(relation) !== 'IFCRELAGGREGATES') continue;
    if (parent >= 0 && parent !== index.refAt(relation, 4)) return false;
    parent = index.refAt(relation, 4);
  }
  if (parent < 0) return false;
  const aggregates: number[] = [];
  for (const plan of new Set([parent, workPlan])) {
    for (let r = index.inStart(plan); r < index.inEnd(plan); r++) {
      const relation = index.inSource(r);
      if (index.inArg(r) === 4 && index.type(relation) === 'IFCRELAGGREGATES') aggregates.push(relation);
    }
  }
  const members: number[] = [];
  let owning = 0;
  for (const aggregate of aggregates.sort((a, b) => a - b)) {
    const before = members.length;
    for (let r = index.outStart(aggregate); r < index.outEnd(aggregate); r++) {
      const member = index.outTarget(r);
      if (index.outArg(r) === 5 && classes[member] === 1) members.push(member);
    }
    if (members.length > before) owning++;
  }
  const baselines = input.baselines ?? [];
  const ordered = owning === 1;
  if (!owning || members.length !== baselines.length + 1 || members.filter(member => member === schedule).length !== 1
    || (ordered && members[0] !== schedule)) return false;
  if (!baselines.length) return true;
  const start = index.argTokens(workPlan)?.[WORK_CONTROL_SLOT.startTime];
  if (start === undefined) return false;
  const now = writtenAt.toISOString().split('.')[0];
  const { tasks, calendar, resourceCalendars = [] } = input;
  const written: readonly Baseline[] = minuteModelWriteView({ tasks, calendar, resourceCalendars, baselines },
    { keepLiteralCalendarIds: literalCalendarIds }).baselines;
  const expected = written.map(baseline => {
    const begin = baselineStart(baseline), key = 'baseline_ws_' + baseline.id;
    return IFC_BASELINE_SCHEDULE_SLOTS.map(slot => slot.write({
      guid: input.ifcGlobalIds?.[key] ?? ifcGuid128(`${input.project.id}/${key}`), ownerHistId: Number(index.id(owner)),
      name: baseline.name, description: '', creationDateArg: ifcDateTime(baseline.createdAt || now),
      startTimeArg: begin ? ifcDateTime(begin) : start, finishTimeArg: ifcDateTime(baseline.projectEnd), predefinedType: 'BASELINE',
    }));
  });
  const kept = (arg: number) => arg === WORK_CONTROL_SLOT.globalId || arg === WORK_CONTROL_SLOT.startTime;
  const matches = (part: number, i: number) => {
    const args = expected[i], row = stored?.get(Number(index.id(part)));
    const actual = index.argTokens(part);
    const copied = unchanged.has(written[i].id) && keptFromSource(part);
    return index.type(part) === (row?.entity ?? 'IFCWORKSCHEDULE') && actual?.length === args.length
      && args.every((token, arg) => actual[arg] === (row?.slots.get(arg)?.stored ?? token) || copied && kept(arg));
  };
  if (ordered) return expected.every((_, i) => matches(members[i + 1], i));
  const open = new Set(expected.keys());
  return members.filter(member => member !== schedule).every(part => {
    for (const i of open) if (matches(part, i)) return open.delete(i);
    return false;
  });
}

export async function writeVerifiedPlanning(source: IfcSource, cached: RenameIndex, input: WriteIFCInput,
  writtenAt = new Date()): ReturnType<typeof placeVerifiedOwnedRows> {
  const { taskStructure: layout, recoveryPlan } = cached;
  const before = source.opened;
  if (!before || !layout || layout.lineOffset !== undefined || !recoveryPlan || !hasCheckedPlanningStamp(source.bytes)
    || source.detached || source.unusedKeys?.length || (cached.mixedPlanning ? !cached.storedProjectionInput : source.sourceSlots?.size || source.foreignMembers.length)
    || source.renameProof?.version !== 1 || source.renameProof.sha256 !== source.sha256
    || input.project.id !== before.project.id || input.project.ifcSchema !== before.project.ifcSchema
    || input.project.ifcSchemaUnconfirmed !== before.project.ifcSchemaUnconfirmed || (before.tasks.length > 0 && !input.tasks.length)
    || input.xerSourceArchive || input.recordedSourceFormat || input.withheldTaskTimeFields
    || !input.project.startDate || input.baselines?.some(baseline => !baseline.createdAt)
    || sameWriteValue(before, input)) return undefined;
  if (cached.legacySourceForms && !preservesRemainingOfNewLeaves(before, input)) return undefined;
  const index = new StepIndex({ ...cached.data, bytes: source.bytes });
  const keep = { properties: new Map(), taskIds: new Set<string>() };
  let projection = projectOwnedInput(source, cached, layout, index, input, keep, writtenAt);
  if (!projection && cached.legacySourceForms && !cached.storedProjectionInput) {
    const stored = await pristineDomain(index, classify(index), source);
    const aligned = storedProjectionIdentities(source, index, stored);
    if (aligned && await sameOpenedPlanning(stored, before)) {
      projection = projectOwnedInput(source, { ...cached, storedProjectionInput: aligned }, layout, index, input, keep, writtenAt);
    }
  }
  return projection && placeVerifiedOwnedRows(source, cached, index, input, projection, 'planning', false, writtenAt);
}

function preservesRemainingOfNewLeaves(before: WriteIFCInput, after: WriteIFCInput): boolean {
  const summaries = new Set(before.tasks.filter(task => task.childIds.length > 0).map(task => task.id));
  for (const task of after.tasks) {
    if (task.childIds.length > 0 || !summaries.has(task.id)) continue;
    const leaf = { ...task, isSummary: false, time: { ...task.time } };
    const runningAtFull = taskStatusArg(leaf) === '$' ? undefined : new Set([leaf.id]);
    normalizeImportedProgress([leaf], after.project.statusDate, runningAtFull);
    if (leaf.time.remainingTime !== task.time.remainingTime || leaf.time.remainingMinutes !== task.time.remainingMinutes) return false;
  }
  return true;
}

export async function placeVerifiedOwnedRows(source: IfcSource, cached: RenameIndex, original: StepIndex, input: WriteIFCInput,
  projection: OwnedProjection, checked: 'task-structure' | 'relations' | 'resources' | 'calendars' | 'project-settings' | 'planning', reordered: boolean,
  writtenAt: Date): Promise<{ prepared: PreparedIfcWrite; index: RenameIndex } | undefined> {
  const layout = cached.taskStructure, recovery = cached.recoveryPlan;
  if (!layout || !recovery) return undefined;
  const { rows, high, stepIds, emitted, taskProperties, taskSpans } = projection;
  const literalCalendarIds = projection.literalCalendarIds ?? cached.literalCalendarIds;

  const pieces: Piece[] = [];
  const separator = encode.encode(source.lineEnding);
  const foreignAt = layout.first + rows.length;
  const count = foreignAt + original.count - layout.foreignAt;
  const written = new Map<number, { id: number; start: number; end: number }>();
  const placements: StepPlacements = { original: new Int32Array(count), shifts: new Int32Array(count), written,
    ...(layout.independentPrefix ? { independentPrefix: layout.first } : {}) };
  const survives = new Uint8Array(original.count);
  let lastCopy: { start: number; end: number } | undefined;
  let length = 0;
  const copy = (start: number, end: number) => {
    if (lastCopy?.end === start) lastCopy.end = end;
    else {
      lastCopy = { start, end };
      pieces.push(lastCopy);
    }
    length += end - start;
  };
  for (let i = 0; i < layout.first; i++) placements.original[i] = i;
  copy(0, original.entityStart(layout.first));
  let at = layout.first;
  for (const row of rows) {
    const kind = layout.interrupted && typeof row === 'number' ? source.classes[row] : 1;
    if (typeof row === 'number') {
      const end = original.end(row);
      if (separator.some((byte, position) => source.bytes[end + position] !== byte)) return undefined;
      const start = kind === 1 ? original.entityStart(row) : original.start(row) + separator.length;
      if (kind !== 1 && separator.some((byte, position) => source.bytes[original.start(row) + position] !== byte)) return undefined;
      survives[row] = 1;
      placements.original[at] = row;
      placements.shifts[at] = length - start;
      copy(start, end + separator.length);
    } else {
      const { id, line } = row;
      const replaced = original.chunkOf(id);
      if (replaced >= 0) {
        if (source.classes[replaced] !== 1) return undefined;
        survives[replaced] = 1;
      }
      const bytes = encode.encode(line + source.lineEnding);
      placements.original[at] = -1;
      written.set(at, { id, start: length - separator.length, end: length + bytes.length - separator.length });
      pieces.push(bytes);
      length += bytes.length;
      lastCopy = undefined;
    }
    at++;
  }
  const tailShift = length - recovery.ownedEnd;
  for (let i = layout.foreignAt; i < original.count; i++, at++) {
    placements.original[at] = i;
    placements.shifts[at] = tailShift;
  }
  copy(recovery.ownedEnd, source.bytes.length);
  const bytes = pack(source.bytes, pieces, length);
  if (!bytes) return undefined;
  const placed = stepIndexForPlacement(bytes, cached.data, placements, cached.data.kind[layout.first], reordered, high);
  if (!placed) return undefined;
  const { index, oldToNew } = placed;
  if (index.count - foreignAt !== original.count - layout.foreignAt) return undefined;
  const classes = new Uint8Array(index.count);
  classes.set(source.classes.subarray(0, layout.first));
  for (let part = layout.first; part < foreignAt; part++) {
    const kept = placements.original[part];
    classes[part] = kept < 0 ? 1 : source.classes[kept];
  }
  classes.set(source.classes.subarray(layout.foreignAt), foreignAt);
  const inOwnedSection = (part: number) => part >= layout.first && part < foreignAt;
  const keptFromSource = (part: number) => {
    const old = part >= foreignAt ? part - foreignAt + layout.foreignAt : part >= layout.first ? placements.original[part] : part;
    return old >= 0 && original.argTokens(old)?.join(',') === index.argTokens(part)?.join(',');
  };
  const departed = new Set<string>();
  for (let part = layout.first; part < layout.foreignAt; part++) {
    if (!survives[part] && isKnownRootType(original.type(part))) departed.add(original.globalId(part));
  }
  const newRoots = new Set<string>();
  for (const { id } of written.values()) {
    const part = index.chunkOf(id);
    if (classes[part] !== 1) return undefined;
    const old = original.chunkOf(id);
    if (old >= 0 && index.type(part) !== original.type(old)) return undefined;
    if (isKnownRootType(index.type(part))) {
      const global = index.globalId(part);
      if (!global || global === recovery.markerGuid || global === recovery.relationGuid) return undefined;
      if (old >= 0) {
        if (global !== original.globalId(old)) return undefined;
      } else {
        if ((layout.rootGuids.has(global) && !departed.has(global)) || newRoots.has(global)) return undefined;
        newRoots.add(global);
      }
    }
    if (layout.lineOffset === undefined) {
      if (!sameOwnedAndForeignBoundary(original, source.classes, old, index, classes, part, recovery.project)) return undefined;
    } else for (let r = index.outStart(part); r < index.outEnd(part); r++) {
      if (!inOwnedSection(index.outTarget(r))) return undefined;
    }
    if (index.type(part) === 'IFCPROPERTYSINGLEVALUE' && index.name(part) === PROP.Calendar.WorkingExceptionIds) {
      const args = index.argTokens(part);
      const ids = args && stepIdsInWriterText({ id, type: index.type(part), args });
      if (!ids || ids.some(id => {
        const target = index.chunkOf(id);
        return !inOwnedSection(target) || index.type(target) !== 'IFCWORKTIME';
      })) return undefined;
    }
  }
  const preservedForeign = referenceTargetCheck(original, source.bytes, index, bytes, source.classes);
  let retainedTargetsAreRoots = !reordered && cached.clockReferences.size === 0;
  for (let i = layout.independentPrefix && !layout.interrupted ? layout.foreignAt : 0; i < original.count; i++) {
    if (i === layout.first && !layout.interrupted) i = layout.foreignAt;
    if (source.classes[i] === 1) continue;
    if (original.isEntity(i)) {
      const after = oldToNew[i];
      if (after < 0 || classes[after] !== source.classes[i]) return undefined;
      let touchesPlanning = false;
      for (let r = original.outStart(i); r < original.outEnd(i); r++) {
        const target = original.outTarget(r);
        if (source.classes[target] !== 1) continue;
        touchesPlanning = true;
        if (retainedTargetsAreRoots && (!isKnownRootType(original.type(target)) || !original.globalId(target))) retainedTargetsAreRoots = false;
      }
      if (original.id(i) !== index.id(after) || touchesPlanning && preservedForeign(i, after)) return undefined;
    }
  }
  const inD = new Uint8Array(index.count);
  if (reordered || checked !== 'task-structure' && checked !== 'planning') {
    for (let i = 0; i < oldToNew.length; i++) if (cached.selection.inD[i]) {
      if (oldToNew[i] < 0) return undefined;
      inD[oldToNew[i]] = 1;
    }
  } else {
    for (const { id } of input.tasks) {
      const part = index.chunkOf(stepIds[`task:${id}`]);
      if (part < 0 || classes[part] !== 1 || index.type(part) !== 'IFCTASK') return undefined;
      inD[part] = 1;
    }
  }
  const workPlan = index.chunkOf(stepIds[`wp:${input.project.id}`]);
  const schedule = index.chunkOf(stepIds[`ws:${input.project.id}`]);
  if (workPlan < 0 || schedule < 0) return undefined;
  const clockOwner = oldToNew[cached.clockOwner];
  const mixed = cached.mixedPlanning;
  if (clockOwner < 0 || (!mixed && clockOwner !== index.refAt(schedule, WORK_CONTROL_SLOT.ownerHistory))) return undefined;
  const split = layout.splitAggregates;
  const actualClassification = (mixed || layout.interrupted || split) && classify(index);
  if (actualClassification && (mixed && !preservesMixedPlanning(mixed, index, actualClassification, split?.rows)
    || actualClassification.classes.some((kind, position) => kind !== classes[position])
    || actualClassification.selection.tasks.length !== input.tasks.length
    || actualClassification.selection.tasks.some(part => inD[part] !== 1)
    || actualClassification.selection.workPlan !== workPlan
    || actualClassification.selection.liveSchedules[0] !== schedule
    || actualClassification.selection.liveSchedules.slice(1).some(part => classes[part] === 1))) return undefined;
  const nextSplit = split && actualClassification && splitScheduleAggregates(index, actualClassification, layout.first, foreignAt);
  if (split) {
    if (!nextSplit || nextSplit.workPlan !== split.workPlan || nextSplit.rows.size > split.rows.size + 1) return undefined;
    const nextRows = nextSplit.rows.entries();
    for (const [id, members] of split.rows) {
      const current = nextRows.next().value;
      if (!current || current[0] !== id || current[1].length !== members.length
        || current[1].some((member, position) => member !== members[position])) return undefined;
    }
  }
  if (!matchesBaselineSchedules(index, projection.storedProjectionInput ?? input, literalCalendarIds, writtenAt,
    { classes, workPlan, schedule, owner: clockOwner, keptFromSource, unchanged: unchangedBaselines(source.opened, input), ...(mixed ? { stored: mixed.slots } : {}) })) return undefined;
  if (!source.opened || heldRelationProblems(original, { classes: source.classes, selection: cached.selection }, index,
    { stepIds: source.stepIds, before: source.opened, after: input }).length) return undefined;
  if (!await matchesPlacedPlanning(index, bytes, source.opened, input, literalCalendarIds, stepIds, checked)) return undefined;
  const preparedIndex = reordered || retainedTargetsAreRoots
    ? { data: stepIndexData(index), clockOwner,
      clockReferences: new Set(Array.from(cached.clockReferences, original => oldToNew[original])) }
    : { ...renameSourceIndex(index, classes, schedule), clockOwner };
  const snapshot = recovery.snapshot && { ...recovery.snapshot, retained: recovery.snapshot.retained.map(([start, end]) => start >= recovery.ownedEnd
    ? [start + tailShift, end + tailShift] as const : [start, end] as const) };
  const ownedEnd = index.end(foreignAt - 1) + separator.length;
  const { entStart, idNum } = preparedIndex.data;
  const nextId = recoveryNextId(index.count, part => entStart[part], part => idNum[part], ownedEnd, snapshot);
  if (nextId === undefined) return undefined;
  const recoveryPlan = { ...recovery, ownedEnd, nextId, ...(snapshot ? { snapshot } : {}) };
  const chunkStarts = new Uint32Array(index.count + 1);
  chunkStarts.set(preparedIndex.data.start);
  chunkStarts[index.count] = bytes.length;
  if (layout.lineOffset === undefined && foreignAt > layout.first) {
    await restampCopiedPlanning(source.bytes, bytes, {
      start: index.entityStart(layout.first), end: index.end(foreignAt - 1), tail: index.start(index.count - 1),
    });
  }
  const sha256 = await precomputeSha256(bytes);
  const next: IfcSource = {
    ...source, bytes, sha256, classes, stepIds, opened: input, chunkIds: preparedIndex.data.idNum,
    chunkStarts,
    ...(actualClassification ? {
      foreignMembers: actualClassification.foreignMembers,
      sourceSlots: sourceSlotsForWrittenSource(index, actualClassification.foreignOrigin),
      foreignReferences: foreignReferences(index, classes, bytes, actualClassification.selection.inD),
    } : {}),
    renameProof: { version: 1, sha256, checked },
  };
  return {
    prepared: { bytes, sha256, source: next, literalCalendarIds,
      ...(snapshot || layout.lineOffset !== undefined ? { recoveryPlan } : {}) },
    index: { ...preparedIndex, selection: actualClassification ? actualClassification.selection : { inD, workPlan, liveSchedules: [schedule] },
      recoveryPlan, literalCalendarIds,
      ...(stepIds === source.stepIds ? { projectedIds: cached.projectedIds } : {}),
      ...(cached.requiresWholePlanningProjection ? { requiresWholePlanningProjection: true } : {}),
      ...(cached.legacySourceForms ? { legacySourceForms: cached.legacySourceForms } : {}),
      ...(mixed ? { mixedPlanning: mixed } : {}),
      ...(projection.storedProjectionInput ? { storedProjectionInput: projection.storedProjectionInput } : {}),
      ...(cached.retainedCalendarMetadata ? { retainedCalendarMetadata: cached.retainedCalendarMetadata } : {}),
      ...(cached.retainedScheduleMembers ? { retainedScheduleMembers: cached.retainedScheduleMembers } : {}),
      ...(cached.retainedAssignmentMembers ? { retainedAssignmentMembers: cached.retainedAssignmentMembers } : {}),
      taskSpans, taskProperties, taskStructure: { ...layout, foreignAt, emitted, ...(nextSplit ? { splitAggregates: nextSplit } : {}),
        rootGuids: departed.size || newRoots.size
          ? new Set([...Array.from(layout.rootGuids).filter(guid => !departed.has(guid)), ...newRoots]) : layout.rootGuids } },
  };
}

function sameOwnedAndForeignBoundary(before: StepIndex, beforeClasses: Uint8Array, old: number,
  after: StepIndex, afterClasses: Uint8Array, current: number, project: number): boolean {
  const retained = new Map<string, number>();
  const key = (index: StepIndex, ref: number) => index.outArg(ref) + ':' + index.id(index.outTarget(ref));
  if (old >= 0) for (let r = before.outStart(old); r < before.outEnd(old); r++) {
    if (beforeClasses[before.outTarget(r)] === 1) continue;
    const ref = key(before, r);
    retained.set(ref, (retained.get(ref) ?? 0) + 1);
  }
  for (let r = after.outStart(current); r < after.outEnd(current); r++) {
    if (afterClasses[after.outTarget(r)] === 1) continue;
    const ref = key(after, r), remaining = retained.get(ref);
    if (!remaining) {
      if (old < 0 && after.outArg(r) === 4 && Number(after.id(after.outTarget(r))) === project
        && isOwnedProjectCatalogRelation(after, afterClasses, current, after.outTarget(r))) continue;
      return false;
    }
    if (remaining === 1) retained.delete(ref);
    else retained.set(ref, remaining - 1);
  }
  return retained.size === 0;
}

function isOwnedProjectCatalogRelation(index: StepIndex, classes: Uint8Array, relation: number, project: number): boolean {
  if (index.type(project) !== 'IFCPROJECT' || index.refsAt(relation, 4).length !== 1) return false;
  const related = index.refsAt(relation, 5);
  if (index.type(relation) === 'IFCRELDEFINESBYPROPERTIES' && related.length === 1) {
    const [set] = related;
    return classes[set] === 1 && index.type(set) === 'IFCPROPERTYSET'
      && (index.name(set) === PSET.StructureMeta || index.name(set) === PSET.TaskTypes);
  }
  return index.type(relation) === 'IFCRELDECLARES' && related.length > 0
    && related.every(template => {
      const name = index.name(template);
      return classes[template] === 1 && index.type(template) === 'IFCPROPERTYSETTEMPLATE'
        && name !== undefined && OWN_TEMPLATE_NAMES.includes(name);
    });
}
