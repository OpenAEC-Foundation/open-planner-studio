import type { WorkCalendar } from '@/types/calendar';
import type { ResourceAssignment } from '@/types/resource';
import type { Task } from '@/types/task';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import type { PlacementOptions } from '@/engine/scheduler/workPlacement';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { absoluteItemsToContourPeriods, contourPeriodsToDayItems, type AbsoluteWorkItem } from '@/services/contourIo';
import { calendarForEngine } from '@/utils/effectiveWorkTime';
import { parseInstant, utcDayStart } from '@/utils/dateUtils';

const XML_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(?:[Zz]|[+-]\d{2}:?\d{2})?$/;

export function isExistingXmlDateTime(raw: string): boolean {
  const m = XML_DATE_TIME.exec(raw.trim());
  if (!m) return false;
  const [year, month, dayOfMonth, hour, minute, second] = m.slice(1).map(v => v === undefined ? 0 : Number(v));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return month >= 1 && month <= 12 && dayOfMonth >= 1 && dayOfMonth <= daysInMonth
    && hour <= 23 && minute <= 59 && second <= 59;
}

export function workKeepsPlacementFrom(engine: CalendarEngine, anchor: Date, items: readonly AbsoluteWorkItem[]): boolean {
  const anchorDay = utcDayStart(anchor).getTime();
  return items.every(item => !(item.workMinutes > 0) || !(item.finish.getTime() > item.start.getTime())
    || (utcDayStart(item.start).getTime() >= anchorDay
      && absoluteItemsToContourPeriods(engine, anchor, [item]).length === 1));
}

export type MspdiManualExportTask = Pick<Task, 'id' | 'manuallyScheduled' | 'calendarId' | 'timephasedContours' | 'time'>;

export function mspdiReopensAsManual(
  task: MspdiManualExportTask,
  assignments: readonly Pick<ResourceAssignment, 'taskId' | 'actualWorkMinutes'>[],
  calendar: WorkCalendar,
  resourceCalendars: WorkCalendar[],
  options: PlacementOptions,
): boolean {
  const { scheduleStart, scheduleFinish, earlyStart, earlyFinish, actualStart, actualFinish, completion } = task.time;
  if (task.manuallyScheduled !== true || actualStart || actualFinish || (completion ?? 0) > 0) return false;
  if (assignments.some(a => a.taskId === task.id && (a.actualWorkMinutes ?? 0) > 0)) return false;
  if (!scheduleStart || !scheduleFinish) return false;
  const anchor = parseInstant(scheduleStart);
  const anchorFinish = parseInstant(scheduleFinish);
  if (!(anchor.getTime() <= anchorFinish.getTime())) return false;
  if (parseInstant(earlyStart || scheduleStart).getTime() !== anchor.getTime()
    || parseInstant(earlyFinish || scheduleFinish).getTime() !== anchorFinish.getTime()) return false;
  const contours = (task.timephasedContours ?? []).filter(c => c.periods.some(p => p.workMinutes > 0));
  if (contours.length === 0) return true;
  if (contours.some(c => c.periods.some(p => p.kind === 'actual' && p.workMinutes > 0))) return false;
  const taskCalendar = resolveCalendar(task.calendarId, resourceCalendars, calendar);
  const engine = new CalendarEngine(calendarForEngine(taskCalendar));
  return contours.every(c => workKeepsPlacementFrom(engine, anchor, contourPeriodsToDayItems(engine, taskCalendar, task, anchor, c.periods, options)));
}
