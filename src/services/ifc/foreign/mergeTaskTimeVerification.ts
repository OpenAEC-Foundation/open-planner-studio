import { effectiveCalendarByTask } from '@/services/subdayIo';
import type { Task } from '@/types/task';
import { PER_TASK_PSETS, type PerTaskWriteOptions } from '../ifcPsets';
import { indexedIfcSlotText } from '../ifcReader';
import { IFC_TASKTIME_SLOTS, TASK_SLOT, taskStatusArg } from '../ifcTaskSlots';
import { ifcDateTime, ifcObjectSeed, ifcTaskPropertyRow, ifcTaskSpan, ifcTaskTimeRow, projectIfcTaskTime,
  type IfcTaskProperties, type IfcTaskPropertyRecord } from '../ifcWriter';
import { WORK_CONTROL_SLOT } from '../ifcWorkControlSlots';
import { minuteModelWriteView } from '../minuteModelWrite';
import { effHoursPerDay } from '@/utils/taskDuration';
import type { TaskTimeEdit } from './mergeEditIntent';
import type { IfcSource, PreparedIfcWrite } from './ifcSource';
import { stepSlotRewrite, type StepSlotRewrite } from './mergeTaskNameSlots';
import { addWrittenSlot, clockRewrites, matchesWrittenSlots, writeCheckedStepRewrites, writtenClockSlots, type RenameIndex, type StepRecordRewrite,
  type WrittenStepArgs } from './mergeTaskNameVerification';
import { StepIndex } from './stepScanner';

const encode = new TextEncoder();

function isOwned(source: IfcSource, index: StepIndex, part: number, type: string): boolean {
  return part >= 0 && source.classes[part] === 1 && index.type(part) === type;
}

function addSlot(pieces: StepSlotRewrite[], source: IfcSource, index: StepIndex, chunk: number, slot: number, next: string): boolean {
  const before = index.argTokens(chunk)?.[slot];
  if (before === undefined) return false;
  if (before === next) return true;
  const piece = stepSlotRewrite(source.bytes, index, chunk, slot, before, next);
  if (!piece) return false;
  pieces.push(piece);
  return true;
}

function projectTaskProperties(pieces: StepRecordRewrite[], source: IfcSource, index: StepIndex, prior: IfcTaskProperties,
  task: Task, options: PerTaskWriteOptions): IfcTaskProperties | undefined {
  let groups: Map<string, readonly IfcTaskPropertyRecord[]> | undefined;
  for (const desc of PER_TASK_PSETS) {
    const specs = desc.write(task, options);
    const members = prior.get(desc.name);
    const count = specs?.length ?? 0;
    if (count !== (members?.length ?? 0)) return undefined;
    if (!members || !specs) continue;
    let updated: IfcTaskPropertyRecord[] | undefined;
    for (let i = 0; i < count; i++) {
      const { id, name, value } = members[i];
      if (specs[i].name !== name) return undefined;
      if (specs[i].value === value) continue;
      const part = index.chunkOf(String(id));
      if (!isOwned(source, index, part, 'IFCPROPERTYSINGLEVALUE')) return undefined;
      pieces.push(taskRecord(index, part, ifcTaskPropertyRow(name, specs[i].value)));
      (updated ??= [...members])[i] = { id, name, value: specs[i].value };
    }
    if (updated) (groups ??= new Map(prior)).set(desc.name, updated);
  }
  return groups ?? prior;
}

function taskRecord(index: StepIndex, chunk: number, row: string): StepRecordRewrite {
  return { chunk, start: index.entityStart(chunk), end: index.end(chunk), whole: true,
    bytes: encode.encode(`#${index.id(chunk)}=${row};`) };
}

function writtenAsProperty(index: StepIndex, part: number, written: readonly string[] | undefined, name: string, value: string): boolean {
  return !!written && index.type(part) === 'IFCPROPERTYSINGLEVALUE' && written.length === 4
    && written[0].startsWith("'") && indexedIfcSlotText(written[0], index.entityLiteralQuotes(part)) === name
    && written[1] === '$' && written[2] === value && written[3] === '$';
}

function sameRecord(source: Uint8Array, { start, end, bytes }: StepRecordRewrite): boolean {
  if (end - start !== bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) if (source[start + i] !== bytes[i]) return false;
  return true;
}

export function matchesWrittenTaskTimes(source: IfcSource, index: StepIndex, cached: RenameIndex, edits: readonly TaskTimeEdit[],
  read: WrittenStepArgs, writtenAt: Date): boolean {
  const opened = source.opened;
  const slots = writtenClockSlots(index, cached, writtenAt);
  if (!opened || !cached.taskSpans || !cached.taskProperties || !slots) return false;
  const tasks: Task[] = [];
  for (const edit of edits) {
    const task = opened.tasks[edit.position];
    if (task?.id !== edit.id) return false;
    tasks.push({ ...task, time: edit.time, status: edit.status });
  }
  const view = minuteModelWriteView({ ...opened, tasks }, { keepLiteralCalendarIds: cached.literalCalendarIds });
  const calendars = effectiveCalendarByTask(view.tasks, opened.calendar, opened.resourceCalendars ?? []);
  const spans = cached.taskSpans.slice();
  for (const [position, task] of view.tasks.entries()) {
    const prior = opened.tasks[edits[position].position];
    const root = index.chunkOf(String(source.stepIds[ifcObjectSeed('task', task.id)]));
    if (root < 0) return false;
    const time = read(index.refAt(root, TASK_SLOT.taskTime));
    const projection = projectIfcTaskTime(task, opened.project.statusDate, effHoursPerDay(calendars.get(task.id) ?? opened.calendar));
    if (!time || time.length !== IFC_TASKTIME_SLOTS.length
      || IFC_TASKTIME_SLOTS.some((slot, number) => slot.write(projection.slots) !== time[number])) return false;
    const status = taskStatusArg(task);
    if (status !== taskStatusArg(prior)) addWrittenSlot(slots, root, TASK_SLOT.status, status);
    else if (!slots.has(root)) slots.set(root, new Map());
    const properties = cached.taskProperties.get(task.id);
    if (!properties) return false;
    for (const descriptor of PER_TASK_PSETS) {
      const expected = descriptor.write(task, { atDayEnd: view.atDayEnd.has(task.id), ...projection.properties }) ?? [];
      const originals = properties.get(descriptor.name) ?? [];
      if (originals.length !== expected.length) return false;
      for (const [position, property] of expected.entries()) {
        const part = index.chunkOf(String(originals[position].id));
        if (property.name !== originals[position].name
          || !writtenAsProperty(index, part, read(part), property.name, property.value)) return false;
      }
    }
    spans[edits[position].position] = ifcTaskSpan(task);
  }
  let start: string | undefined, finish: string | undefined;
  for (const span of spans) {
    if (span.start !== '$' && (start === undefined || span.start < start)) start = span.start;
    if (span.finish !== '$' && (finish === undefined || span.finish > finish)) finish = span.finish;
  }
  if (cached.selection.liveSchedules.length !== 1) return false;
  for (const control of [cached.selection.workPlan, cached.selection.liveSchedules[0]]) {
    addWrittenSlot(slots, control, WORK_CONTROL_SLOT.startTime, start ?? ifcDateTime(opened.project.startDate));
    addWrittenSlot(slots, control, WORK_CONTROL_SLOT.finishTime, finish ?? ifcDateTime(opened.project.endDate));
  }
  return matchesWrittenSlots(index, read, slots);
}

export async function writeVerifiedTaskTimes(source: IfcSource, cached: RenameIndex, edits: readonly TaskTimeEdit[],
  writtenAt = new Date()): Promise<{ prepared: PreparedIfcWrite; index: RenameIndex } | undefined> {
  const opened = source.opened;
  if (!opened?.project.startDate || !cached.taskSpans || !cached.taskProperties || !cached.recoveryPlan || edits.length === 0) return undefined;
  const tasks = opened.tasks.slice();
  const changed: Task[] = [];
  let previous = -1;
  for (const { id, position, time, status } of edits) {
    const task = tasks[position];
    if (!Number.isInteger(position) || position <= previous || task?.id !== id) return undefined;
    previous = position;
    tasks[position] = { ...task, time, status };
    changed.push(tasks[position]);
  }
  const view = minuteModelWriteView({ ...opened, tasks: changed }, { keepLiteralCalendarIds: cached.literalCalendarIds });
  if (view.literalCalendarIds.size !== cached.literalCalendarIds.length) return undefined;

  const index = new StepIndex({ ...cached.data, bytes: source.bytes });
  const records: StepRecordRewrite[] = [];
  const slots: StepSlotRewrite[] = [];
  const spans = cached.taskSpans.slice();
  let properties: Map<string, IfcTaskProperties> | undefined;
  const calendars = effectiveCalendarByTask(view.tasks, opened.calendar, opened.resourceCalendars ?? []);
  for (let i = 0; i < edits.length; i++) {
    const task = view.tasks[i];
    const root = index.chunkOf(String(source.stepIds[ifcObjectSeed('task', task.id)]));
    if (!isOwned(source, index, root, 'IFCTASK') || !cached.selection.inD[root]) return undefined;
    const time = index.refAt(root, TASK_SLOT.taskTime);
    if (!isOwned(source, index, time, 'IFCTASKTIME') || index.inEnd(time) - index.inStart(time) !== 1
      || index.inSource(index.inStart(time)) !== root || index.inArg(index.inStart(time)) !== TASK_SLOT.taskTime
      || index.outEnd(time) !== index.outStart(time)) return undefined;
    const calendar = calendars.get(task.id) ?? opened.calendar;
    const projection = projectIfcTaskTime(task, opened.project.statusDate, effHoursPerDay(calendar));
    const record = taskRecord(index, time, ifcTaskTimeRow(projection.slots));
    if (!sameRecord(source.bytes, record)) records.push(record);
    const status = taskStatusArg(task);
    if (status !== taskStatusArg(opened.tasks[edits[i].position]) && !addSlot(slots, source, index, root, TASK_SLOT.status, status)) return undefined;
    const prior = cached.taskProperties.get(task.id);
    const next = prior && projectTaskProperties(records, source, index, prior, task,
      { atDayEnd: view.atDayEnd.has(task.id), ...projection.properties });
    if (!next) return undefined;
    if (next !== prior) (properties ??= new Map(cached.taskProperties)).set(task.id, next);
    spans[edits[i].position] = ifcTaskSpan(task);
  }
  if (records.length === 0 && slots.length === 0) return undefined;

  let start: string | undefined, finish: string | undefined;
  for (const span of spans) {
    if (span.start !== '$' && (start === undefined || span.start < start)) start = span.start;
    if (span.finish !== '$' && (finish === undefined || span.finish > finish)) finish = span.finish;
  }
  const classification = { classes: source.classes, selection: cached.selection };
  const clock = clockRewrites(source, index, classification, cached.clockOwner, writtenAt);
  if (!clock || cached.selection.liveSchedules.length !== 1) return undefined;
  for (const control of [cached.selection.workPlan, cached.selection.liveSchedules[0]]) {
    if (!addSlot(slots, source, index, control, WORK_CONTROL_SLOT.startTime, start ?? ifcDateTime(opened.project.startDate))
      || !addSlot(slots, source, index, control, WORK_CONTROL_SLOT.finishTime, finish ?? ifcDateTime(opened.project.endDate))) return undefined;
  }
  const pieces = [...records, ...slots, ...clock];
  pieces.sort((a, b) => a.start - b.start);
  return writeCheckedStepRewrites(source, index, { ...cached, taskSpans: spans, taskProperties: properties ?? cached.taskProperties },
    { ...opened, tasks }, pieces, 'task-time', read => matchesWrittenTaskTimes(source, index, cached, edits, read, writtenAt));
}
