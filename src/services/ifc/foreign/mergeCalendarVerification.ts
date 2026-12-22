import { precomputeSha256 } from '@/services/xerSourceArchive';
import { readIndexedIfcEntity } from '../ifcReader';
import { PROP } from '../ifcPsets';
import { ifcLagMinutesPerDay, projectIfcSequenceLag, writeIfcLibraryCalendarRows, writeIfcTaskTimeRows, type IfcTaskProperties,
  type ifcTaskSpan, type WriteIFCInput } from '../ifcWriter';
import { effectiveCalendarByTask } from '@/services/subdayIo';
import { effHoursPerDay } from '@/utils/taskDuration';
import type { WorkCalendar } from '@/types/calendar';
import type { IfcSource } from './ifcSource';
import { refsOutsideText } from './lossCheck';
import { applyCalendars, type CalendarEdit } from './mergeEditIntent';
import { clockRewrites, matchesWrittenClock, writeCheckedStepRewrites, type RenameIndex, type VerifiedPiece } from './mergeTaskNameVerification';
import { stepSlotRewrite } from './mergeTaskNameSlots';
import { placeVerifiedOwnedRows, projectOwnedInput, type OwnedProjection, type OwnedRow } from './mergeTaskStructureVerification';
import { matchesPlacedPlanning, mergeProjectedIdPlan } from './mergeWriter';
import { sameNativeLine, withNativeAuxiliaryGuid } from './mergeNativeRename';
import { isKnownRootType, StepIndex } from './stepScanner';

const decode = new TextDecoder('utf-8', { fatal: true });

function ownsSameLine(source: IfcSource, index: StepIndex, part: number, foreignAt: number, line: string): boolean {
  return sameNativeLine(index, part, foreignAt, decode.decode(source.bytes.subarray(index.entityStart(part), index.end(part))), line);
}

function projectCalendarGroup(source: IfcSource, index: StepIndex, cached: RenameIndex,
  first: number, last: number, projected: ReturnType<typeof writeIfcLibraryCalendarRows>,
  roles: Iterable<string>, clock: NonNullable<ReturnType<typeof clockRewrites>>): OwnedProjection | undefined {
  const layout = cached.taskStructure!;
  const clockRows = new Map<number, OwnedRow>();
  const shifted: OwnedRow[] = [];
  for (const { chunk, position, token } of clock) {
    const args = index.argTokens(chunk)?.slice();
    if (!args || clockRows.has(chunk) || chunk >= first && chunk <= last) return undefined;
    args[position] = token;
    clockRows.set(chunk, { id: cached.data.idNum[chunk], line: `#${index.id(chunk)}=${index.type(chunk)}(${args.join(',')});` });
  }
  for (let part = layout.first; part < first; part++) shifted.push(clockRows.get(part) ?? part);
  for (const line of projected.lines) {
    const id = Number(line.slice(1, line.indexOf('='))), part = index.chunkOf(id);
    if (part >= 0 && (part < first || part > last)) return undefined;
    shifted.push(part < 0 ? { id, line } : ownsSameLine(source, index, part, layout.foreignAt, line) ? part
      : { id, line: withNativeAuxiliaryGuid(index, part, line) });
  }
  for (let part = last + 1; part < layout.foreignAt; part++) shifted.push(clockRows.get(part) ?? part);
  const emitted = new Map(layout.emitted);
  const values = (value: number | readonly number[] | undefined) => typeof value === 'number' ? [value] : value ?? [];
  for (const role of new Set([...roles, ...projected.emitted.keys()])) {
    const prefix: number[] = [], suffix: number[] = [];
    for (const id of values(layout.emitted.get(role))) {
      const part = index.chunkOf(id);
      if (part < first) prefix.push(id);
      else if (part > last) suffix.push(id);
    }
    const next = [...prefix, ...values(projected.emitted.get(role)), ...suffix];
    if (next.length) emitted.set(role, next.length === 1 ? next[0] : next);
    else emitted.delete(role);
  }
  return { rows: shifted, high: projected.high, stepIds: source.stepIds, emitted,
    taskProperties: cached.taskProperties!, taskSpans: cached.taskSpans };
}

function calendarSlots(source: IfcSource, index: StepIndex, cached: RenameIndex, ordered: readonly number[],
  lines: readonly string[], clock: NonNullable<ReturnType<typeof clockRewrites>>): VerifiedPiece[] | undefined {
  if (lines.length !== ordered.length) return undefined;
  const rewrites: VerifiedPiece[] = [...clock];
  for (let i = 0; i < ordered.length; i++) {
    const part = ordered[i], id = cached.data.idNum[part], line = lines[i];
    if (!line.startsWith(`#${id}=`)) return undefined;
    if (ownsSameLine(source, index, part, cached.taskStructure!.foreignAt, line)) continue;
    const entity = readIndexedIfcEntity(withNativeAuxiliaryGuid(index, part, line)), original = index.argTokens(part);
    if (!entity || !original || entity.id !== String(id) || entity.type !== index.type(part)
      || entity.args.length !== original.length || source.classes[part] !== 1) return undefined;
    if (isKnownRootType(entity.type) && entity.args[0] !== original[0]) return undefined;
    if (entity.type === 'IFCPROPERTYSINGLEVALUE' && index.name(part) === PROP.Calendar.WorkingExceptionIds) return undefined;
    for (let position = 0; position < original.length; position++) {
      const before = original[position], after = entity.args[position];
      if (before === after) continue;
      if (refsOutsideText(before).length || refsOutsideText(after).length) return undefined;
      const rewrite = stepSlotRewrite(source.bytes, index, part, position, before, after);
      if (!rewrite) return undefined;
      rewrites.push(rewrite);
    }
  }
  return rewrites.sort((a, b) => a.start - b.start);
}

function projectUnusedLibraryCalendar(source: IfcSource, index: StepIndex, cached: RenameIndex,
  after: WriteIFCInput, edit: CalendarEdit, writtenAt: Date): VerifiedPiece[] | OwnedProjection | undefined {
  const layout = cached.taskStructure!, recovery = cached.recoveryPlan!;
  const library = edit.library, calendar = library?.changed[0];
  if (!library || !calendar || edit.calendar || library.changed.length !== 1 || library.added.length || library.removed.length
    || edit.tasks.length || edit.resources.length || edit.assignments || calendar.id === after.calendar.id
    || after.tasks.some(task => task.calendarId === calendar.id) || after.resources.some(resource => resource.calendarId === calendar.id)
    || Boolean(calendar.workTime || after.ifcLiteralCalendarIds?.includes(calendar.id)) !== cached.literalCalendarIds.includes(calendar.id)) return undefined;
  const root = index.chunkOf(layout.emitted.get('calendar_' + calendar.id) as number | undefined);
  if (root < layout.first || root >= layout.foreignAt || index.type(root) !== 'IFCWORKCALENDAR') return undefined;
  const parts = new Set([root]);
  const visit = (part: number) => {
    for (let ref = index.outStart(part); ref < index.outEnd(part); ref++) {
      const target = index.outTarget(ref), type = index.type(target);
      if (target >= layout.first && target < root && !parts.has(target)
        && (type === 'IFCWORKTIME' || type === 'IFCRECURRENCEPATTERN' || type === 'IFCTIMEPERIOD')) {
        parts.add(target);
        visit(target);
      }
    }
  };
  visit(root);
  for (const role of ['_pset_opscal_', '_rel_opscal_']) {
    const part = index.chunkOf(layout.emitted.get(role + calendar.id) as number | undefined);
    if (part < 0) continue;
    parts.add(part);
    if (role === '_pset_opscal_') for (let ref = index.outStart(part); ref < index.outEnd(part); ref++) {
      const target = index.outTarget(ref);
      if (index.type(target) === 'IFCPROPERTYSINGLEVALUE') parts.add(target);
    }
  }
  const ordered = [...parts].sort((a, b) => a - b);
  const first = ordered[0], last = ordered[ordered.length - 1];
  if (first < layout.first || last >= layout.foreignAt || last - first + 1 !== ordered.length) return undefined;
  const ids = new Set(ordered.map(part => cached.data.idNum[part]));
  const reuse = new Map<string, number | readonly number[]>();
  for (const [role, id] of layout.emitted) {
    if (typeof id === 'number') {
      if (ids.has(id)) reuse.set(role, id);
    } else {
      const retained = id.filter(id => ids.has(id));
      if (retained.length) reuse.set(role, retained);
    }
  }
  let high = recovery.nextId - 1;
  for (const id of source.chunkIds) if (id > high) high = id;
  let projected = writeIfcLibraryCalendarRows(after, calendar, recovery.owner, high + 1, reuse, cached.literalCalendarIds);
  if (projected.lines.some(line => Number(line.slice(1, line.indexOf('='))) > high)) {
    const bound = mergeProjectedIdPlan(source, index, cached, after.project.calendarId).firstId - 1;
    if (bound > high) projected = writeIfcLibraryCalendarRows(after, calendar, recovery.owner, bound + 1, reuse, cached.literalCalendarIds);
  }
  const clock = clockRewrites(source, index, { classes: source.classes, selection: cached.selection }, cached.clockOwner, writtenAt);
  if (!clock) return undefined;
  return calendarSlots(source, index, cached, ordered, projected.lines, clock)
    ?? projectCalendarGroup(source, index, cached, first, last, projected, reuse.keys(), clock);
}

function rewritesTaskTimesOrLags(source: IfcSource, index: StepIndex, cached: RenameIndex, before: WriteIFCInput,
  after: WriteIFCInput, edit: CalendarEdit): boolean {
  const layout = cached.taskStructure!;
  const sameRecord = (key: string, body: string | undefined) => {
    const id = layout.emitted.get(key), part = typeof id === 'number' ? index.chunkOf(id) : -1;
    return body === undefined ? id === undefined
      : part >= 0 && ownsSameLine(source, index, part, layout.foreignAt, `#${index.id(part)}=${body};`);
  };
  const calendars = (input: WriteIFCInput) => new Map([...input.resourceCalendars ?? [], input.calendar].map(calendar => [calendar.id, calendar]));
  const beforeCalendars = calendars(before), afterCalendars = calendars(after);
  const hours = (known: Map<string, WorkCalendar>, id: string) => {
    const calendar = known.get(id);
    return calendar ? effHoursPerDay(calendar) : NaN;
  };
  const retimed = before.calendar.id !== after.calendar.id
    || [...new Set([...beforeCalendars.keys(), ...afterCalendars.keys()])].some(id => hours(beforeCalendars, id) !== hours(afterCalendars, id))
    || edit.tasks.some(({ position, task }) => before.tasks[position].calendarId !== task.calendarId);
  const checked = new Set(edit.tasks.map(({ position }) => position));
  const beforeOf = retimed ? effectiveCalendarByTask(before.tasks, before.calendar, before.resourceCalendars ?? []) : undefined;
  const afterOf = retimed ? effectiveCalendarByTask(after.tasks, after.calendar, after.resourceCalendars ?? []) : undefined;
  if (beforeOf && afterOf) for (let position = 0; position < after.tasks.length; position++) {
    const id = after.tasks[position].id;
    if (effHoursPerDay(beforeOf.get(id)!) !== effHoursPerDay(afterOf.get(id)!)) checked.add(position);
  }
  const tasks = [...checked].sort((a, b) => a - b).map(position => after.tasks[position]);
  const literal = [...new Set([...cached.literalCalendarIds, ...after.ifcLiteralCalendarIds ?? []])];
  const rows = tasks.length ? writeIfcTaskTimeRows(after, tasks, literal) : [];
  if (rows.some((row, i) => !sameRecord(`tasktime_${tasks[i].id}`, row))) return true;
  if (!beforeOf || !afterOf) return false;
  return after.sequences.some(sequence => {
    const minutes = ifcLagMinutesPerDay(sequence, after.project.schedulingOptions?.lagCalendar, after.calendar, afterOf);
    return minutes !== ifcLagMinutesPerDay(sequence, before.project.schedulingOptions?.lagCalendar, before.calendar, beforeOf)
      && !sameRecord(`lag_${sequence.id}`, projectIfcSequenceLag(sequence, minutes, false)?.body);
  });
}

export async function writeVerifiedCalendars(source: IfcSource, cached: RenameIndex, edit: CalendarEdit, writtenAt = new Date()):
  Promise<Awaited<ReturnType<typeof placeVerifiedOwnedRows>>> {
  const before = source.opened, layout = cached.taskStructure;
  if (!before || !layout || !cached.recoveryPlan || !cached.taskProperties || source.detached || source.sourceSlots?.size || source.unusedKeys?.length
    || source.renameProof?.version !== 1 || source.renameProof.sha256 !== source.sha256) return undefined;
  const after = applyCalendars(before, edit);
  if (!after) return undefined;
  const index = new StepIndex({ ...cached.data, bytes: source.bytes });
  const sparse = projectUnusedLibraryCalendar(source, index, cached, after, edit, writtenAt);
  if (Array.isArray(sparse)) {
    const written = await writeCheckedStepRewrites(source, index, cached, after, sparse, 'calendars',
      read => matchesWrittenClock(index, cached, read, writtenAt));
    if (!written) return undefined;
    const bytes = written.prepared.bytes;
    const placed = new StepIndex({ ...written.index.data, bytes });
    return await matchesPlacedPlanning(placed, bytes, before, after, written.prepared.literalCalendarIds, written.prepared.source.stepIds) ? written : undefined;
  }
  if (!sparse && rewritesTaskTimesOrLags(source, index, cached, before, after, edit)) return undefined;
  if (await precomputeSha256(source.bytes) !== source.sha256) return undefined;
  if (sparse) return placeVerifiedOwnedRows(source, cached, index, after, sparse, 'calendars', false, writtenAt);
  const changedCalendars = new Set([
    ...(edit.calendar ? [before.calendar.id, after.calendar.id] : []),
    ...edit.library?.changed.map(calendar => calendar.id) ?? [],
    ...edit.library?.added.map(calendar => calendar.id) ?? [],
    ...edit.library?.removed ?? [],
  ]);
  for (const { position, task } of edit.tasks) {
    changedCalendars.add(before.tasks[position].calendarId ?? before.calendar.id);
    changedCalendars.add(task.calendarId ?? after.calendar.id);
  }
  const properties = new Map<string, IfcTaskProperties>(), taskIds = new Set<string>();
  const fixedCalendars = new Set([after.calendar, ...(after.resourceCalendars ?? [])].filter(calendar => calendar.workTime).map(calendar => calendar.id));
  for (const id of after.ifcLiteralCalendarIds ?? []) fixedCalendars.add(id);
  const spans = cached.taskSpans && cached.literalCalendarIds.every(id => fixedCalendars.has(id))
    ? new Map<string, ReturnType<typeof ifcTaskSpan>>() : undefined;
  for (let position = 0; position < after.tasks.length; position++) {
    const task = after.tasks[position];
    if (task !== before.tasks[position] || changedCalendars.has(task.calendarId ?? after.calendar.id)) continue;
    taskIds.add(task.id);
    const kept = cached.taskProperties.get(task.id);
    if (kept) properties.set(task.id, kept);
    if (spans) spans.set(task.id, cached.taskSpans![position]);
  }
  const projection = projectOwnedInput(source, cached, layout, index, after, { properties, spans, taskIds }, writtenAt);
  if (projection?.rows.some(row => typeof row !== 'number'
    && /^#\d+=IFC(?:TASK(?:TIME)?|LAGTIME|RELSEQUENCE)\(/.test(row.line))) return undefined;
  return projection && placeVerifiedOwnedRows(source, cached, index, after, projection, 'calendars', false, writtenAt);
}
