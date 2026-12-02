import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { openMergePlanningForVerification } from '@/state/ifcMergePlanning';
import { effHoursPerDay } from '@/utils/taskDuration';
import { firstById } from '@/utils/firstById';
import { sameValue } from '@/utils/sameValue';
import type { ImportResult } from '@/services/importTypes';
import type { Task } from '@/types/task';
import { IFC_TASKTIME_SLOTS, RECORDED_SLOT_KEYS } from '../ifcTaskSlots';
import { PER_TASK_PSET_BY_NAME, PROP, PSET } from '../ifcPsets';
import { projectIfcTaskTime, type WriteIFCInput, type WriterMergeIds } from '../ifcWriter';
import { minuteModelWriteView } from '../minuteModelWrite';
import type { LossCheckInput } from './lossCheck';
import type { SourceFormLeaf } from './sourceForm';

const freeFloatFields = ['freeFloat', 'freeFloatMinutes'] as const;
const totalFloatFields = ['totalFloat', 'totalFloatMinutes'] as const;
const floatFields = [...freeFloatFields, ...totalFloatFields] as const;
const summaryDurationFields = ['scheduleDuration', 'durationMinutes'] as const;
const derivedFields: ReadonlySet<string> = new Set([...RECORDED_SLOT_KEYS, ...floatFields]);
const summaryDuration: ReadonlySet<string> = new Set(summaryDurationFields);

const isAutomaticSummary = (task: Task | undefined) => !!task?.childIds.length && !task.manuallyScheduled;

export function openedTaskTimes(domain: WriteIFCInput, pristine: ImportResult) {
  const tasks = firstById(domain.tasks);
  const storedTasks = firstById(pristine.tasks);
  let atOpen: typeof tasks | undefined;
  const fields = new Map<string, Set<string>>();
  const fromOpen = (leaf: SourceFormLeaf): boolean => {
    if (leaf.kind !== 'task' || leaf.field !== 'time' || leaf.sub === undefined) return false;
    const current = tasks.get(leaf.id);
    const summary = summaryDuration.has(leaf.sub) && isAutomaticSummary(current) && isAutomaticSummary(storedTasks.get(leaf.id));
    if (!derivedFields.has(leaf.sub) && !summary) return false;
    const field = leaf.sub as keyof Task['time'];
    atOpen ??= firstById(openMergePlanningForVerification(pristine).tasks);
    const original = atOpen.get(leaf.id);
    if (!original || !current || (summary && (!isAutomaticSummary(original) || !sameValue(original.childIds, current.childIds)))
      || !sameValue(original.time[field], current.time[field])) return false;
    let updated = fields.get(leaf.id);
    if (!updated) fields.set(leaf.id, updated = new Set());
    updated.add(field);
    return true;
  };
  const expectedTokens = (input: WriteIFCInput, literal: readonly string[], plan: WriterMergeIds): LossCheckInput['recalculatedTaskTime'] => {
    if (!atOpen || !fields.size) return undefined;
    const sourceDurationTaskIds = new Set([...(plan.sourceTaskTimes ?? [])].filter(([, time]) => time.exactDays.has('ScheduleDuration')).map(([id]) => id));
    const sourceBandCalendarIds = plan.writeLiteralTimesForSourceBands ? undefined : plan.sourceBandCalendarIds;
    const view = minuteModelWriteView(input, { keepLiteralCalendarIds: literal, sourceDurationTaskIds, sourceBandCalendarIds });
    const projected = firstById(view.tasks), originalTasks = atOpen;
    const rows = new Map<string, ReturnType<typeof projectIfcTaskTime>>();
    return (id, slot) => {
      const selected = fields.get(id);
      if (!selected) return undefined;
      const key = slot === 'ExactFloat' ? undefined : IFC_TASKTIME_SLOTS[slot]?.key;
      const keys = slot === 'ExactFloat' ? floatFields : key === 'freeFloat' ? freeFloatFields
        : key === 'totalFloat' ? totalFloatFields : key === 'scheduleDuration' ? summaryDurationFields : key === undefined ? [] : [key];
      if (!keys.some(field => selected.has(field))) return undefined;
      const task = projected.get(id), current = tasks.get(id), original = originalTasks.get(id);
      if (!task || !current || !original || keys.some(field => !sameValue(original.time[field as keyof Task['time']], current.time[field as keyof Task['time']]))) return undefined;
      let row = rows.get(id);
      if (!row) {
        const calendar = resolveCalendar(task.calendarId, input.resourceCalendars ?? [], input.calendar);
        row = projectIfcTaskTime(task, input.project.statusDate, effHoursPerDay(calendar), plan.sourceTaskTimes?.get(id), input.withheldTaskTimeFields?.[id]);
        rows.set(id, row);
      }
      if (slot !== 'ExactFloat') return IFC_TASKTIME_SLOTS[slot].write(row.slots);
      return PER_TASK_PSET_BY_NAME.get(PSET.Analysis)?.write(task, row.properties)?.find(prop => prop.name === PROP.Analysis.ExactFloat)?.value;
    };
  };
  return { fromOpen, expectedTokens, get changes() { return fields.size > 0; } };
}
