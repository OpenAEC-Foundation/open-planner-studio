import { precomputeSha256 } from '@/services/xerSourceArchive';
import { baselineStart, type Baseline } from '@/types/baseline';
import { ifcDateTime, ifcGuid128, writeIfcProjection, type ifcTaskSpan, type IfcTaskProperties, type WriteIFCInput, type WriterMergeIds } from '../ifcWriter';
import { minuteModelWriteView } from '../minuteModelWrite';
import { RECOVERY_SOURCE_MARKER_ROWS } from '../ifcRecoveryMarker';
import { writeSlots } from '../ifcSlotSoort';
import { IFC_BASELINE_SCHEDULE_SLOTS, WORK_CONTROL_SLOT } from '../ifcWorkControlSlots';
import type { IfcSource, PreparedIfcWrite } from './ifcSource';
import { parseOutLine, remapWriterTextIds, replaceRefsOutsideText, stepIdsInWriterText } from './lossCheck';
import { PROP } from '../ifcPsets';
import { applyTaskStructure, type TaskStructureEdit } from './mergeEditIntent';
import { sameNativeLine, withNativeAuxiliaryGuid } from './mergeNativeRename';
import { reorderNativeTaskRows } from './mergeTaskReorder';
import { projectSparseTaskStructure } from './mergeTaskSparseProjection';
import { renameSourceIndex, type RenameIndex } from './mergeTaskNameVerification';
import { matchesPlacedPlanning, mergeProjectedIdPlan, writerStepIds } from './mergeWriter';
import { stepIndexForPlacement, type StepPlacements } from './mergeStepLayout';
import { referenceTargetCheck } from './mergeValidation';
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
  const idPlan = mergeProjectedIdPlan(source, original, cached, input.project.calendarId);
  if (idPlan.projectSourceId !== undefined || idPlan.appSourceId !== undefined) return undefined;
  const originalLines = decode.decode(source.bytes).split('\n');
  const writer = writeIfcProjection(input, writtenAt, { ...idPlan, reuseAuxiliary: layout.emitted,
    reuseTaskRows: { ...keep, record: key => {
      const id = layout.emitted.get(key);
      if (typeof id !== 'number') return undefined;
      const part = original.chunkOf(id);
      const line = originalLines[part + layout.lineOffset];
      return part < layout.first || part >= layout.foreignAt || !line?.endsWith(';') ? undefined : { id, line };
    } },
  });
  if (writer.literalCalendarIds.length !== cached.literalCalendarIds.length
    || writer.literalCalendarIds.some((id, i) => id !== cached.literalCalendarIds[i])) return undefined;

  let high = writer.allocationHigh;
  for (const id of source.chunkIds) if (id > high) high = id;
  const newIds = new Map<number, number>();
  const seen = new Uint8Array(original.count);
  const priorRows = new Int32Array(writer.lines.length), rowIds = new Int32Array(writer.lines.length);
  for (let i = 0; i < writer.lines.length; i++) {
    const key = lineId(writer.lines[i]), id = Number(key);
    const old = original.chunkOf(key);
    if (old >= layout.foreignAt) return undefined;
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
  const rows: OwnedRow[] = writer.lines.map((line, i) => {
    const part = priorRows[i];
    if (part >= layout.first && sameNativeLine(original, part, layout.foreignAt, originalLines[part + layout.lineOffset], line)) return part;
    const identity = part >= layout.first ? withNativeAuxiliaryGuid(original, part, line) : line;
    const rewrite = newIds.size ? replaceRefsOutsideText(identity, id => newIds.has(id) ? `#${newIds.get(id)}` : undefined) : identity;
    const property = newIds.size && line.includes(`('${PROP.Calendar.WorkingExceptionIds}',`) ? parseOutLine(rewrite) : undefined;
    const ids = property && stepIdsInWriterText(property);
    if (!ids) return { line: rewrite, id: remap(rowIds[i]) };
    const args = property!.args.slice();
    args[2] = remapWriterTextIds(ids, remap);
    return { line: `#${property!.id}=${property!.type}(${args.join(',')});`, id: remap(rowIds[i]) };
  });
  const stepIds = writerStepIds(input, writer.idMap, remap);
  const emitted = newIds.size ? new Map(Array.from(writer.emitted, ([key, id]) =>
    [key, typeof id === 'number' ? remap(id) : id.map(remap)] as const)) : writer.emitted;
  const taskProperties = newIds.size ? new Map(Array.from(writer.taskProperties, ([key, groups]) => [key,
    groups === keep.properties.get(key) ? groups : new Map(Array.from(groups, ([group, records]) =>
      [group, records.map(record => ({ ...record, id: remap(record.id) }))] as const))] as const))
    : writer.taskProperties;
  return { rows, high, stepIds, emitted, taskProperties, taskSpans: writer.taskSpans };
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

function matchesBaselineSchedules(index: StepIndex, input: WriteIFCInput, literalCalendarIds: readonly string[], foreignAt: number,
  workPlan: number, schedule: number, owner: number, writtenAt: Date): boolean {
  let aggregate = -1;
  for (let r = index.inStart(workPlan); r < index.inEnd(workPlan); r++) {
    const relation = index.inSource(r);
    if (relation >= foreignAt || index.inArg(r) !== 4 || index.type(relation) !== 'IFCRELAGGREGATES') continue;
    if (aggregate >= 0) return false;
    aggregate = relation;
  }
  if (aggregate < 0) return false;
  const members: number[] = [];
  for (let r = index.outStart(aggregate); r < index.outEnd(aggregate); r++) if (index.outArg(r) === 5) members.push(index.outTarget(r));
  const baselines = input.baselines ?? [];
  if (members.length !== baselines.length + 1 || members[0] !== schedule) return false;
  if (!baselines.length) return true;
  const start = index.argTokens(workPlan)?.[WORK_CONTROL_SLOT.startTime];
  if (start === undefined) return false;
  const now = writtenAt.toISOString().split('.')[0];
  const { tasks, calendar, resourceCalendars = [] } = input;
  const written: readonly Baseline[] = minuteModelWriteView({ tasks, calendar, resourceCalendars, baselines },
    { keepLiteralCalendarIds: literalCalendarIds }).baselines;
  return written.every((baseline, i) => {
    const part = members[i + 1], begin = baselineStart(baseline), key = 'baseline_ws_' + baseline.id;
    return index.type(part) === 'IFCWORKSCHEDULE' && index.argTokens(part)?.join(',') === writeSlots(IFC_BASELINE_SCHEDULE_SLOTS, {
      guid: input.ifcGlobalIds?.[key] ?? ifcGuid128(`${input.project.id}/${key}`), ownerHistId: Number(index.id(owner)),
      name: baseline.name, description: '', creationDateArg: ifcDateTime(baseline.createdAt || now),
      startTimeArg: begin ? ifcDateTime(begin) : start, finishTimeArg: ifcDateTime(baseline.projectEnd), predefinedType: 'BASELINE',
    });
  });
}

export async function placeVerifiedOwnedRows(source: IfcSource, cached: RenameIndex, original: StepIndex, input: WriteIFCInput,
  projection: OwnedProjection, checked: 'task-structure' | 'relations' | 'resources' | 'calendars' | 'project-settings', reordered: boolean,
  writtenAt: Date): Promise<{ prepared: PreparedIfcWrite; index: RenameIndex } | undefined> {
  const layout = cached.taskStructure, recovery = cached.recoveryPlan;
  if (!layout || !recovery) return undefined;
  const { rows, high, stepIds, emitted, taskProperties, taskSpans } = projection;

  const pieces: Piece[] = [];
  const foreignAt = layout.first + rows.length;
  const count = foreignAt + original.count - layout.foreignAt;
  const written = new Map<number, { id: number; start: number; end: number }>();
  const placements: StepPlacements = { original: new Int32Array(count), shifts: new Int32Array(count), written };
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
    if (typeof row === 'number') {
      const end = original.end(row);
      if (source.bytes[end] !== 10) return undefined;
      const start = original.entityStart(row);
      survives[row] = 1;
      placements.original[at] = row;
      placements.shifts[at] = length - start;
      copy(start, end + 1);
    } else {
      const { id, line } = row;
      const replaced = original.chunkOf(id);
      if (replaced >= 0) {
        if (source.classes[replaced] !== 1) return undefined;
        survives[replaced] = 1;
      }
      const bytes = encode.encode(line + '\n');
      placements.original[at] = -1;
      written.set(at, { id, start: length - 1, end: length + bytes.length - 1 });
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
  for (let part = layout.first; part < foreignAt; part++) {
    const kept = placements.original[part];
    classes[part] = kept < 0 ? 1 : source.classes[kept];
  }
  classes.set(source.classes.subarray(layout.foreignAt), foreignAt);
  const inOwnedSection = (part: number) => part >= layout.first && part < foreignAt;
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
    for (let r = index.outStart(part); r < index.outEnd(part); r++) {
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
  for (let i = layout.foreignAt; i < original.count; i++) {
    if (original.isEntity(i)) {
      const after = foreignAt + i - layout.foreignAt;
      if (original.id(i) !== index.id(after) || preservedForeign(i, after)) return undefined;
      if (retainedTargetsAreRoots) for (let r = original.outStart(i); r < original.outEnd(i); r++) {
        const target = original.outTarget(r);
        if (target < 0 || !isKnownRootType(original.type(target)) || !original.globalId(target)) {
          retainedTargetsAreRoots = false;
          break;
        }
      }
    }
  }
  const inD = new Uint8Array(index.count);
  if (reordered || checked !== 'task-structure') {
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
  if (clockOwner < 0 || clockOwner !== index.refAt(schedule, WORK_CONTROL_SLOT.ownerHistory)
    || !matchesBaselineSchedules(index, input, cached.literalCalendarIds, foreignAt, workPlan, schedule, clockOwner, writtenAt)) return undefined;
  if (!source.opened || !await matchesPlacedPlanning(index, bytes, source.opened, input, cached.literalCalendarIds, stepIds, checked)) return undefined;
  const preparedIndex = reordered || retainedTargetsAreRoots
    ? { data: stepIndexData(index), clockOwner,
      clockReferences: new Set(Array.from(cached.clockReferences, original => oldToNew[original])) }
    : renameSourceIndex(index, classes, schedule);
  let owned = 0;
  for (let part = 0; part < foreignAt; part++) owned = Math.max(owned, preparedIndex.data.idNum[part]);
  if (owned + RECOVERY_SOURCE_MARKER_ROWS > MAX_STEP_ID) return undefined;
  const recoveryPlan = { ...recovery, ownedEnd: index.entityStart(foreignAt), nextId: owned + 1 };
  const chunkStarts = new Uint32Array(index.count + 1);
  chunkStarts.set(preparedIndex.data.start);
  chunkStarts[index.count] = bytes.length;
  const sha256 = await precomputeSha256(bytes);
  const next: IfcSource = {
    ...source, bytes, sha256, classes, stepIds, opened: input, chunkIds: preparedIndex.data.idNum,
    chunkStarts,
    renameProof: { version: 1, sha256, checked },
  };
  return {
    prepared: { bytes, sha256, source: next, literalCalendarIds: cached.literalCalendarIds, recoveryPlan },
    index: { ...preparedIndex, selection: { inD, workPlan, liveSchedules: [schedule], project: index.chunkOf(String(recovery.project)) }, recoveryPlan, literalCalendarIds: cached.literalCalendarIds,
      ...(stepIds === source.stepIds ? { projectedIds: cached.projectedIds } : {}),
      taskSpans, taskProperties, taskStructure: { ...layout, foreignAt, emitted,
        rootGuids: departed.size || newRoots.size
          ? new Set([...Array.from(layout.rootGuids).filter(guid => !departed.has(guid)), ...newRoots]) : layout.rootGuids } },
  };
}
