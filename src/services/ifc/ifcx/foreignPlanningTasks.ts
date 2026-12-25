import type { WorkCalendar } from '@/types/calendar';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { isPinnedComplete } from '@/engine/scheduler/duration';
import { hourRemainingDays } from '@/engine/taskMutationRules';
import { MS_PER_DAY, parseInstant } from '@/utils/dateUtils';
import { hourTaskScheduleDuration } from '@/utils/taskDuration';
import { shownFinish, shownStart } from '@/utils/taskDates';
import type { ElementLink } from '../foreign/elementLinkTypes';
import type { IfcxWorkReference } from './modelReferences';
import { ALL_RECORDED_SLOT_KEYS, RECORDED_SPAN_SLOT_KEYS, type RecordedFieldKey } from '../ifcTaskSlots';
import { emptyTask, derivedTaskStatus, remainingIsDerived, TASK_FIELDS, type TaskReadTarget } from './fields/taskFields';
import { TASK_LAYOUT } from './fields/activityFields';
import { childrenInPlace } from './childOrder';
import { taskWindow } from './dateProjection';
import { PlanningIdentities, supplied, suppliedOneFact } from './foreignPlanningObjects';
import { invalidField, type SourceNode } from './foreignPlanningSource';
import { ATTRIBUTE } from './profile';
import { hourDurationIsDerived } from './projection';
import type { IfcPlanningRepair } from '../planningRepairs';
import { resolveAcyclicParents } from '../acyclicParents';

function readTask(node: SourceNode, ids: PlanningIdentities) {
  const shared = node.attributes.get(ATTRIBUTE.activity)!;
  const ops = node.attributes.get(ATTRIBUTE.opsTask);
  const own = ops ?? node.attributes.get(ATTRIBUTE.oneFactTask);
  const task = emptyTask();
  const target: TaskReadTarget = { task, path: node.path, unrecorded: [] };
  if (ops) {
    supplied(TASK_FIELDS, ops, target);
    supplied(TASK_FIELDS, {
      ...shared,
      ...(shared.identification !== undefined ? { wbsCode: shared.identification } : {}),
      ...(shared.predefinedType !== undefined ? { taskType: shared.predefinedType } : {}),
    }, target);
  } else suppliedOneFact(TASK_LAYOUT, shared, own, target);
  task.id = ids.add('task', node.path, own?.id as string | undefined);
  task.name = (shared.name as string | undefined) ?? node.label ?? task.name;
  task.status = derivedTaskStatus(task.time);
  return { node, target, task, shared, ops };
}

function readWindow(row: ReturnType<typeof readTask>, calendar: WorkCalendar) {
  const { task, shared, ops, target } = row;
  const { time } = task;
  const projected = taskWindow(task);
  const start = shownStart(task);
  const finish = shownFinish(task);
  const precise = ops?.time as Record<string, unknown> | undefined;
  const inFile = (key: RecordedFieldKey) => (precise ? precise[key] !== undefined && precise[key] !== '' : !!target.timeInFile?.has(key) && time[key] !== '');
  const momentsLead = !ops && (inFile('scheduleStart') || inFile('scheduleFinish'));
  const durationInFile = !ops && shared.duration !== undefined;
  if (!start && !finish && !durationInFile) {
    task.manuallyScheduled = true;
    time.durationType = 'ELAPSEDTIME';
  }
  const sharedStart = shared.start as string | undefined;
  const sharedEnd = shared.endExclusive as string | undefined;
  const changedStart = !momentsLead && projected.start !== sharedStart;
  const changedEnd = !momentsLead && projected.endExclusive !== sharedEnd;
  const keepsMoment = (key: 'scheduleStart' | 'scheduleFinish', agrees: boolean) => momentsLead && inFile(key) && !agrees;
  const useSharedStart = changedStart
    || (sharedStart !== undefined && !start.includes('T') && !keepsMoment('scheduleStart', projected.start === sharedStart));
  const useSharedEnd = changedEnd
    || (sharedEnd !== undefined && !finish.includes('T') && !keepsMoment('scheduleFinish', projected.endExclusive === sharedEnd));
  const recorded = new Set<RecordedFieldKey>(ALL_RECORDED_SLOT_KEYS.filter(key => inFile(key) && !target.unrecorded.includes(key)));
  const convert = !task.manuallyScheduled && ((!!start && changedStart) || (!!finish && changedEnd));
  const keepsDuration = durationInFile && (changedStart || changedEnd
    || (useSharedStart && !inFile('scheduleStart')) || (useSharedEnd && !inFile('scheduleFinish')));
  let windowDuration = false;
  if (useSharedStart || useSharedEnd) {
    if (changedStart || changedEnd) task.manuallyScheduled = true;
    time.scheduleStart = useSharedStart ? (sharedStart ? sharedStart + 'T00:00' : '') : start;
    time.scheduleFinish = useSharedEnd ? (sharedEnd ? sharedEnd + 'T00:00' : '') : finish;
    if (useSharedStart) {
      if (time.earlyStart) time.earlyStart = time.scheduleStart;
      if (time.actualStart || isPinnedComplete(time)) time.actualStart = time.scheduleStart;
      if (sharedStart) recorded.add('scheduleStart');
      else {
        recorded.delete('scheduleStart');
        recorded.delete('earlyStart');
      }
    }
    if (useSharedEnd) {
      if (time.earlyFinish) time.earlyFinish = time.scheduleFinish;
      if (isPinnedComplete(time)) time.actualFinish = time.scheduleFinish;
      if (sharedEnd) recorded.add('scheduleFinish');
      else {
        recorded.delete('scheduleFinish');
        recorded.delete('earlyFinish');
      }
    }
    if (time.scheduleStart && time.scheduleFinish && !keepsDuration) {
      windowDuration = true;
      const from = parseInstant(time.scheduleStart), to = parseInstant(time.scheduleFinish);
      if (time.durationType === 'ELAPSEDTIME') {
        time.scheduleDuration = Math.max(0, (to.getTime() - from.getTime()) / MS_PER_DAY);
        if (time.durationUnit === 'hours') time.durationMinutes = time.scheduleDuration * 24 * 60;
      } else {
        const minutes = Math.max(0, new CalendarEngine(calendar).workMinutesBetween(from, to));
        time.scheduleDuration = hourTaskScheduleDuration(minutes, calendar);
        if (time.durationUnit === 'hours') time.durationMinutes = minutes;
      }
    }
  }
  if (!windowDuration && !target.timeInFile?.has('scheduleDuration') && hourDurationIsDerived(task, calendar)) {
    time.scheduleDuration = hourTaskScheduleDuration(time.durationMinutes!, calendar);
  }
  if (!target.timeInFile?.has('remainingTime') && remainingIsDerived(time)) time.remainingTime = hourRemainingDays(time, time.remainingMinutes!);
  return { recorded: [...ALL_RECORDED_SLOT_KEYS.filter(key => recorded.has(key)), ...RECORDED_SPAN_SLOT_KEYS], convert };
}

export function readTasks(nodes: SourceNode[], ids: PlanningIdentities, projectCalendar: WorkCalendar, calendars: WorkCalendar[]) {
  const rows = nodes.map(node => readTask(node, ids));
  const taskById = new Map(rows.map(({ task }) => [task.id, task]));
  const taskIdAt = new Map(rows.map(({ node, task }) => [node.path, task.id]));
  let repairs: IfcPlanningRepair[] | undefined;
  let alternateParents: Map<string, string[]> | undefined;
  const groups = new Map<string | null, typeof rows>();
  for (const row of rows) {
    const { task, node, target, shared, ops } = row;
    if (typeof shared.parent === 'string' && typeof ops?.parent === 'string' && shared.parent !== ops.parent) {
      const other = taskIdAt.get(ops.parent);
      if (other !== undefined) (alternateParents ??= new Map()).set(task.id, [other]);
    }
    if (target.parentPath !== undefined) task.parentId = ids.reference('task', target.parentPath, node, ATTRIBUTE.activity, 'parent');
    if (target.calendarPath !== undefined) task.calendarId = ids.reference('calendar', target.calendarPath, node, ATTRIBUTE.activity, 'calendar');
  }
  const resolvedParents = resolveAcyclicParents(taskById, alternateParents);
  if (!resolvedParents) invalidField({ attribute: ATTRIBUTE.activity, field: 'parent' },
    'De IFCX-taakboom bevat een cyclus zonder bruikbare andere ouder');
  for (const row of rows) {
    const { task } = row;
    if (resolvedParents.has(task.id)) task.parentId = resolvedParents.get(task.id)!;
    const group = groups.get(task.parentId);
    if (group) group.push(row);
    else groups.set(task.parentId, [row]);
  }
  if (alternateParents) {
    for (const { task } of rows) {
      if (!alternateParents.has(task.id)) continue;
      const parent = taskById.get(task.parentId!)!;
      (repairs ??= []).push({ kind: 'parent', task: task.name || task.id, parent: parent.name || parent.id });
    }
  }
  const ordered = (parent: string | null) => childrenInPlace(groups.get(parent) ?? [], row => row.target.place);
  const roots = ordered(null);
  const elementLinks = new Map<string, ElementLink[]>();
  const workReferences = new Map<string, readonly IfcxWorkReference[]>();
  const recordedFields: Record<string, RecordedFieldKey[]> = Object.create(null);
  let convertedToManual = 0;
  let root = 0;
  const tasks = rows.map(row => {
    const { task, node } = row;
    task.childIds = ordered(task.id).map(child => child.task.id);
    const { recorded, convert } = readWindow(row, resolveCalendar(task.calendarId, calendars, projectCalendar));
    recordedFields[task.id] = recorded;
    if (convert) convertedToManual++;
    if (node.links.length) elementLinks.set(task.id, node.links.map(target => ({ direction: 'output', target, found: false })));
    if (node.workReferences?.length) workReferences.set(task.id, node.workReferences);
    return task.parentId === null ? roots[root++].task : task;
  });
  return { tasks, elementLinks, workReferences, recordedFields, convertedToManual, repairs };
}
