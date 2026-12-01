import { effectiveCalendarByTask } from '@/services/subdayIo';
import type { Task } from '@/types/task';
import { ifcStr, PER_TASK_PSETS, type PerTaskWriteOptions } from '../ifcPsets';
import { IFC_TASK_SLOTS, IFC_TASKTIME_SLOTS, TASK_SLOT, taskStatusArg } from '../ifcTaskSlots';
import { ifcDateTime, ifcObjectSeed, ifcTaskSpan, projectIfcTaskTime } from '../ifcWriter';
import { WORK_CONTROL_SLOT } from '../ifcWorkControlSlots';
import { minuteModelWriteView } from '../minuteModelWrite';
import { effHoursPerDay } from '@/utils/taskDuration';
import type { TaskTimeEdit } from './mergeEditIntent';
import type { IfcSource, PreparedIfcWrite } from './ifcSource';
import { stepSlotRewrite, type StepSlotRewrite } from './mergeTaskNameSlots';
import { clockRewrites, writeCheckedStepRewrites, type RenameIndex, type StepRecordRewrite } from './mergeTaskNameVerification';
import { StepIndex } from './stepScanner';

const encode = new TextEncoder();
const perTaskPsets = new Set(PER_TASK_PSETS.map(p => p.name));

function isOwned(source: IfcSource, index: StepIndex, part: number, type: string): boolean {
  return part >= 0 && source.classes[part] === 1 && index.type(part) === type && !index.literalText(part);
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

function collectTaskProperties(pieces: StepSlotRewrite[], source: IfcSource, index: StepIndex, root: number,
  task: Task, options: PerTaskWriteOptions): boolean {
  const psets = new Map<string, number>();
  for (let ref = index.inStart(root); ref < index.inEnd(root); ref++) {
    const relation = index.inSource(ref);
    if (index.inArg(ref) !== 4 || index.type(relation) !== 'IFCRELDEFINESBYPROPERTIES') continue;
    const group = index.refAt(relation, 5);
    if (index.type(group) !== 'IFCPROPERTYSET') continue;
    const name = index.name(group);
    if (name === undefined || !perTaskPsets.has(name)) continue;
    if (psets.has(name) || !isOwned(source, index, relation, 'IFCRELDEFINESBYPROPERTIES')
      || !isOwned(source, index, group, 'IFCPROPERTYSET') || index.refsAt(relation, 4).length !== 1
      || index.inEnd(group) - index.inStart(group) !== 1) return false;
    psets.set(name, group);
  }
  for (const desc of PER_TASK_PSETS) {
    const specs = desc.write(task, options) ?? [];
    const group = psets.get(desc.name);
    const members = group === undefined ? [] : index.refsAt(group, 4);
    if (members.length !== specs.length) return false;
    for (let i = 0; i < specs.length; i++) {
      const part = members[i];
      const args = index.argTokens(part);
      if (!isOwned(source, index, part, 'IFCPROPERTYSINGLEVALUE') || args?.[0] !== ifcStr(specs[i].name)
        || index.inEnd(part) - index.inStart(part) !== 1 || !addSlot(pieces, source, index, part, 2, specs[i].value)) return false;
    }
  }
  return true;
}

export async function writeVerifiedTaskTimes(source: IfcSource, cached: RenameIndex, edits: readonly TaskTimeEdit[],
  writtenAt = new Date()): Promise<{ prepared: PreparedIfcWrite; index: RenameIndex } | undefined> {
  const opened = source.opened;
  if (!opened?.project.startDate || !cached.taskSpans || !cached.recoveryPlan || edits.length === 0) return undefined;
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
  const pieces: (StepRecordRewrite | StepSlotRewrite)[] = [];
  const slots: StepSlotRewrite[] = [];
  const spans = cached.taskSpans.slice();
  const calendars = effectiveCalendarByTask(view.tasks, opened.calendar, opened.resourceCalendars ?? []);
  for (let i = 0; i < edits.length; i++) {
    const task = view.tasks[i];
    const root = index.chunkOf(String(source.stepIds[ifcObjectSeed('task', task.id)]));
    if (!isOwned(source, index, root, 'IFCTASK') || !cached.selection.inD[root]
      || index.argCount(root) !== IFC_TASK_SLOTS.length || !index.globalId(root)) return undefined;
    const time = index.refAt(root, TASK_SLOT.taskTime);
    if (!isOwned(source, index, time, 'IFCTASKTIME') || index.inEnd(time) - index.inStart(time) !== 1
      || index.inSource(index.inStart(time)) !== root || index.inArg(index.inStart(time)) !== TASK_SLOT.taskTime
      || index.outEnd(time) !== index.outStart(time)) return undefined;
    const before = index.argTokens(time);
    const calendar = calendars.get(task.id) ?? opened.calendar;
    const projection = projectIfcTaskTime(task, opened.project.statusDate, effHoursPerDay(calendar));
    const args = IFC_TASKTIME_SLOTS.map(slot => slot.write(projection.slots));
    if (before?.length !== args.length) return undefined;
    if (args.some((arg, k) => arg !== before[k])) pieces.push({
      chunk: time, start: index.entityStart(time), end: index.end(time), args,
      bytes: encode.encode(`#${index.id(time)}=IFCTASKTIME(${args.join(',')});`),
    });
    const status = taskStatusArg(task);
    if (!addSlot(slots, source, index, root, TASK_SLOT.status, status)
      || !collectTaskProperties(slots, source, index, root, task, { atDayEnd: view.atDayEnd.has(task.id), ...projection.properties })) return undefined;
    spans[edits[i].position] = ifcTaskSpan(task);
  }
  if (pieces.length === 0 && slots.length === 0) return undefined;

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
  pieces.push(...slots, ...clock);
  pieces.sort((a, b) => a.start - b.start);
  return writeCheckedStepRewrites(source, index, { ...cached, taskSpans: spans }, { ...opened, tasks }, pieces, 'task-time');
}
