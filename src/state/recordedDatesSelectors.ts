import { isPartlyFromPlan, type RecordedDatesState, type RecordedTime } from '@/engine/scheduler/recordedDates';
import type { Task } from '@/types/task';
import type { RecordedTaskAxis, RecordedTaskMark } from '@/types/taskGrid';

export type { RecordedTaskAxis, RecordedTaskMark };

export function unrecordedAxes(rec: RecordedTime | undefined): readonly RecordedTaskAxis[] {
  if (!rec) return [];
  const axes: RecordedTaskAxis[] = [];
  if (rec.lateStart === undefined) axes.push('ls');
  if (rec.lateFinish === undefined) axes.push('lf');
  if (rec.totalFloat === undefined) axes.push('tf');
  if (rec.freeFloat === undefined) axes.push('ff');
  return axes;
}

export type UnrecordedExportField = 'earlyStart' | 'earlyFinish' | 'lateStart' | 'lateFinish' | 'totalFloat' | 'freeFloat' | 'isCritical';

const UNRECORDED_EXPORT_FIELDS: readonly UnrecordedExportField[] = ['earlyStart', 'earlyFinish', 'lateStart', 'lateFinish', 'totalFloat', 'freeFloat', 'isCritical'];
const unrecordedFieldSets = new Map<number, readonly UnrecordedExportField[]>();

function lacksField(rec: RecordedTime, field: UnrecordedExportField): boolean {
  if (field === 'earlyStart') return rec.startFromPlan === true;
  if (field === 'earlyFinish') return rec.finishFromPlan === true;
  return rec[field] === undefined;
}

export function unrecordedExportFields(rec: RecordedTime | undefined): readonly UnrecordedExportField[] {
  if (!rec) return [];
  const mask = UNRECORDED_EXPORT_FIELDS.reduce((bits, field, bit) => lacksField(rec, field) ? bits | (1 << bit) : bits, 0);
  let fields = unrecordedFieldSets.get(mask);
  if (!fields) {
    fields = Object.freeze(UNRECORDED_EXPORT_FIELDS.filter((_field, bit) => (mask & (1 << bit)) !== 0));
    unrecordedFieldSets.set(mask, fields);
  }
  return fields;
}

export function unrecordedExportGate(
  recorded: RecordedDatesState | null,
  datesAsRecorded: boolean,
): ((task: Task) => readonly UnrecordedExportField[]) | undefined {
  if (!recorded || !datesAsRecorded) return undefined;
  return task => unrecordedExportFields(recorded.times[task.id]);
}

export function recordedTaskMark(
  recorded: RecordedDatesState | null,
  datesAsRecorded: boolean,
  task: Task,
): RecordedTaskMark {
  const rec = datesAsRecorded ? recorded?.times[task.id] : undefined;
  if (!rec) return undefined;
  return unrecordedAxes(rec).length > 0 ? 'partly-unrecorded' : undefined;
}

export function recordedNoticeState(
  recorded: RecordedDatesState | null,
  datesAsRecorded: boolean,
  task: Task,
): 'active' | RecordedTaskMark {
  if (!datesAsRecorded || !recorded?.times[task.id]) return undefined;
  return recordedTaskMark(recorded, datesAsRecorded, task) ?? 'active';
}

export function recordedTaskWillShift(
  recorded: RecordedDatesState | null,
  datesAsRecorded: boolean,
  taskId: string,
): boolean | undefined {
  if (!datesAsRecorded || !recorded?.shiftedTaskIds) return undefined;
  const rec = recorded.times[taskId];
  if (rec && isPartlyFromPlan(rec)) return undefined;
  return recorded.shiftedTaskIds.includes(taskId);
}

export function recordedGridBinding(
  recorded: RecordedDatesState | null,
  datesAsRecorded: boolean,
): {
  recordedMark: ((task: Task) => RecordedTaskMark) | undefined;
  recordedUnrecordedAxes: ((task: Task) => readonly RecordedTaskAxis[]) | undefined;
} {
  return {
    recordedMark: recorded && datesAsRecorded ? (task => recordedTaskMark(recorded, datesAsRecorded, task)) : undefined,
    recordedUnrecordedAxes: recorded && datesAsRecorded
      ? (task => unrecordedAxes(recorded.times[task.id]))
      : undefined,
  };
}
