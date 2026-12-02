import { precomputeSha256 } from '@/services/xerSourceArchive';
import { writeIfcLibraryCalendarRows, type IfcTaskProperties, type ifcTaskSpan, type WriteIFCInput } from '../ifcWriter';
import type { IfcSource } from './ifcSource';
import { applyCalendars, type CalendarEdit } from './mergeEditIntent';
import { clockRewrites, type RenameIndex } from './mergeTaskNameVerification';
import { placeVerifiedOwnedRows, projectOwnedInput, type OwnedProjection, type OwnedRow } from './mergeTaskStructureVerification';
import { sameNativeLine, withNativeAuxiliaryGuid } from './mergeNativeRename';
import { StepIndex } from './stepScanner';

const decode = new TextDecoder('utf-8', { fatal: true });

function projectUnusedLibraryCalendar(source: IfcSource, index: StepIndex, cached: RenameIndex,
  after: WriteIFCInput, edit: CalendarEdit, writtenAt: Date): OwnedProjection | undefined {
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
  const projected = writeIfcLibraryCalendarRows(after, calendar, recovery.owner, recovery.nextId, reuse, cached.literalCalendarIds);
  if (projected.length !== ordered.length) return undefined;
  const rewrites = new Map<number, OwnedRow>();
  for (let i = 0; i < ordered.length; i++) {
    const part = ordered[i], id = cached.data.idNum[part], line = projected[i];
    if (!line.startsWith(`#${id}=`)) return undefined;
    if (!sameNativeLine(index, part, layout.foreignAt, decode.decode(source.bytes.subarray(index.entityStart(part), index.end(part))), line)) {
      rewrites.set(part, { id, line: withNativeAuxiliaryGuid(index, part, line) });
    }
  }
  const clock = clockRewrites(source, index, { classes: source.classes, selection: cached.selection }, cached.clockOwner, writtenAt);
  if (!clock) return undefined;
  for (const { chunk, position, token } of clock) {
    const args = index.argTokens(chunk)?.slice();
    if (!args || rewrites.has(chunk)) return undefined;
    args[position] = token;
    rewrites.set(chunk, { id: cached.data.idNum[chunk], line: `#${index.id(chunk)}=${index.type(chunk)}(${args.join(',')});` });
  }
  const rows = Array.from({ length: layout.foreignAt - layout.first }, (_, i) => rewrites.get(layout.first + i) ?? layout.first + i);
  let high = recovery.nextId - 1;
  for (const id of source.chunkIds) if (id > high) high = id;
  return { rows, high, stepIds: source.stepIds, emitted: layout.emitted,
    taskProperties: cached.taskProperties!, taskSpans: cached.taskSpans };
}

export async function writeVerifiedCalendars(source: IfcSource, cached: RenameIndex, edit: CalendarEdit, writtenAt = new Date()):
  Promise<Awaited<ReturnType<typeof placeVerifiedOwnedRows>>> {
  const before = source.opened, layout = cached.taskStructure;
  if (!before || !layout || !cached.recoveryPlan || !cached.taskProperties || source.detached || source.sourceSlots?.size || source.unusedKeys?.length
    || source.renameProof?.version !== 1 || source.renameProof.sha256 !== source.sha256
    || await precomputeSha256(source.bytes) !== source.sha256) return undefined;
  const after = applyCalendars(before, edit);
  if (!after) return undefined;
  const index = new StepIndex({ ...cached.data, bytes: source.bytes });
  const sparse = projectUnusedLibraryCalendar(source, index, cached, after, edit, writtenAt);
  if (sparse) return placeVerifiedOwnedRows(source, cached, index, after, sparse, 'calendars', false);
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
  return projection && placeVerifiedOwnedRows(source, cached, index, after, projection, 'calendars', false);
}
