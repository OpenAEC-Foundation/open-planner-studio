import { indexedIfcSlotText, readIndexedIfcEntity } from '../ifcReader';
import { PSET } from '../ifcPsets';
import { stepText } from '../stepLexical';
import type { WriteIFCInput, writeIfcProjection } from '../ifcWriter';
import type { IfcSource } from './ifcSource';
import { refsOutsideText } from './lossCheck';
import { propValue } from './mergeWriter';
import type { StepIndex } from './stepScanner';

type Projection = ReturnType<typeof writeIfcProjection>;

export interface RetainedCalendarMetadata {
  readonly calendar: number;
  readonly set: number;
}

export function retainedCalendarMetadata(index: StepIndex, classes: Uint8Array, input: WriteIFCInput,
  stepIds: IfcSource['stepIds']): RetainedCalendarMetadata[] | undefined {
  const found: RetainedCalendarMetadata[] = [];
  for (const calendar of [input.calendar, ...(input.resourceCalendars ?? []).filter(cal => cal.id !== input.calendar.id)]) {
    const id = stepIds[`cal:${calendar.id}`];
    if (id === undefined) continue;
    const part = index.chunkOf(id);
    let shared = -1;
    let count = 0;
    for (let ref = index.inStart(part); ref < index.inEnd(part); ref++) {
      const link = index.inSource(ref);
      if (index.inArg(ref) !== 4 || index.type(link) !== 'IFCRELDEFINESBYPROPERTIES') continue;
      const set = index.refAt(link, 5);
      if (index.type(set) !== 'IFCPROPERTYSET' || index.name(set) !== PSET.Calendar) continue;
      count++;
      const owners = index.refsAt(link, 4);
      if (classes[link] !== 1 && classes[set] !== 1 && owners.length > 1
        && owners.every(owner => owner === part || classes[owner] !== 1)) shared = set;
    }
    if (shared < 0) continue;
    if (count !== 1) return undefined;
    found.push({ calendar: id, set: Number(index.id(shared)) });
  }
  return found;
}

export function omitRetainedCalendarProjection(writer: Projection, index: StepIndex, retained: readonly RetainedCalendarMetadata[],
  input: WriteIFCInput, stepIds: IfcSource['stepIds']): Projection | undefined {
  if (!retained.length) return writer;
  const calendarIds = new Map([input.calendar, ...(input.resourceCalendars ?? [])].map(cal => [stepIds[`cal:${cal.id}`], cal.id]));
  const ids = new Map(writer.lines.map(line => [Number(line.slice(1, line.indexOf('='))), line]));
  if (ids.size !== writer.lines.length) return undefined;
  const omitted = new Set<number>();
  const row = (id: number) => ids.has(id) ? readIndexedIfcEntity(ids.get(id)!) : undefined;
  for (const { calendar, set } of retained) {
    const id = calendarIds.get(calendar);
    if (id === undefined) return undefined;
    const setId = writer.emitted.get(`_pset_opscal_${id}`), relationId = writer.emitted.get(`_rel_opscal_${id}`);
    if (typeof setId !== 'number' || typeof relationId !== 'number' || omitted.has(setId) || omitted.has(relationId)) return undefined;
    const projected = row(setId), binding = row(relationId);
    if (!projected || projected.type !== 'IFCPROPERTYSET' || binding?.type !== 'IFCRELDEFINESBYPROPERTIES'
      || binding.args[4] !== `(#${calendar})` || binding.args[5] !== `#${setId}`) return undefined;
    const props = refsOutsideText(projected.args[4]), preserved = index.refsAt(index.chunkOf(set), 4);
    if (props.length !== preserved.length) return undefined;
    const recorded = new Map<string, string>();
    for (const part of preserved) {
      const original = index.argTokens(part), name = index.name(part);
      if (!name || recorded.has(name) || original?.length !== 4 || index.type(part) !== 'IFCPROPERTYSINGLEVALUE'
        || original.some(token => refsOutsideText(token).length > 0)) return undefined;
      recorded.set(name, propValue(original, stepText));
    }
    for (const id of props) {
      const emitted = row(id);
      if (omitted.has(id) || emitted?.type !== 'IFCPROPERTYSINGLEVALUE' || emitted.args.length !== 4) return undefined;
      const name = indexedIfcSlotText(emitted.args[0]);
      if (recorded.get(name) !== propValue(emitted.args, indexedIfcSlotText)) return undefined;
      recorded.delete(name);
      omitted.add(id);
    }
    omitted.add(setId);
    omitted.add(relationId);
  }
  const lines: string[] = [];
  for (const [id, line] of ids) {
    if (omitted.has(id)) continue;
    if (refsOutsideText(line.slice(line.indexOf('=') + 1)).some(ref => omitted.has(ref))) return undefined;
    lines.push(line);
  }
  const emitted = new Map(writer.emitted);
  for (const [key, id] of emitted) {
    if (typeof id === 'number' && omitted.has(id)) emitted.delete(key);
    else if (typeof id !== 'number' && id.some(value => omitted.has(value))) return undefined;
  }
  return { ...writer, lines, emitted };
}
