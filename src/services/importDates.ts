import { formatDate, formatInstant, parseDate, parseInstant, localTodayIso } from '@/utils/dateUtils';
import type { Task } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { calendarForEngine } from '@/utils/effectiveWorkTime';
import { isDateOnly } from '@/engine/calendar/workdayRules';
import type { PlacementOptions } from '@/engine/scheduler/workPlacement';
import { taskCountsInWorkdays } from '@/engine/scheduler/conventions/durationMeasure';
import { finishOfTaskDuration, splitTotalSpanDays, taskDurationUnit } from '@/engine/scheduler/duration';

export function parseImportedInstant(raw: string): Date {
  return parseInstant(raw.includes('T') ? raw.replace(/(?:[Zz]|[+-]\d{2}:?\d{2})$/, '') : raw);
}

export function isoDatePrefixOrToday(s: string): string {
  if (!s) return localTodayIso();
  return s.substring(0, 10);
}

export function importDateTime(s: string, hour: boolean): string {
  if (!s) return localTodayIso();
  return hour && !isDateOnly(s) ? formatInstant(parseImportedInstant(s), 'hour') : s.substring(0, 10);
}

export function importDateTimeOrUndefined(s: string, hour: boolean): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}/.test(s) || Number.isNaN(parseImportedInstant(s).getTime())) return undefined;
  return importDateTime(s, hour);
}

export function importStatusDate(v: string): string {
  const day = v.substring(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return day;
  const instant = parseImportedInstant(v);
  return Number.isNaN(instant.getTime()) ? day : formatInstant(instant, 'hour');
}

export function csvDate(s: string): string | undefined {
  if (!s) return undefined;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.substring(0, 10);
  const dmyMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmyMatch) {
    return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
  }
  return undefined;
}

export function csvDateOrToday(s: string): string {
  return csvDate(s) ?? localTodayIso();
}

export interface MissingScheduleDates {
  start: Set<string>;
  finish: Set<string>;
}

export function emptyMissingScheduleDates(): MissingScheduleDates {
  return { start: new Set(), finish: new Set() };
}

function countsWholeDays(task: Task, calendar: WorkCalendar): boolean {
  const t = task.time;
  return !t.scheduleStart.includes('T')
    && t.durationType === 'WORKTIME'
    && (taskDurationUnit(task) === 'days' || !calendar.workTime)
    && Number.isInteger(t.scheduleDuration) && t.scheduleDuration >= 0;
}

function datesFromStartAndDuration(task: Task, calendar: WorkCalendar, options?: PlacementOptions): { start: string; finish: string } {
  const t = task.time;
  const unchanged = { start: t.scheduleStart, finish: t.scheduleStart };
  if (t.scheduleDuration === 0 && !t.durationMinutes) return unchanged;
  if (Number.isNaN(parseInstant(t.scheduleStart).getTime())) return unchanged;
  const engine = new CalendarEngine(calendarForEngine(calendar));
  if ((!options || !calendar.workTime) && countsWholeDays(task, calendar)) {
    const { date, capped } = engine.addWorkDaysChecked(parseDate(t.scheduleStart), Math.ceil(splitTotalSpanDays(task, engine)));
    return capped ? unchanged : { start: t.scheduleStart, finish: formatDate(date) };
  }
  const start = isDateOnly(t.scheduleStart)
    ? engine.nextWorkInstant(parseDate(t.scheduleStart)) : parseInstant(t.scheduleStart);
  let capped = false;
  const workdays = options ? taskCountsInWorkdays(task, options) : taskDurationUnit(task) === 'days';
  const finish = finishOfTaskDuration(task, engine, start, workdays, (amount, measure) => {
    const walked = measure === 'workdays'
      ? engine.addMeasuredWorkdaysChecked(start, amount)
      : engine.addWorkMinutesChecked(start, amount);
    capped = walked.capped;
    return walked.date;
  });
  return capped ? unchanged : { start: formatInstant(start, 'hour'), finish: formatInstant(finish, 'hour') };
}

function replaceMissingDate(time: Task['time'], edge: 'Start' | 'Finish', value: string): void {
  const placeholder = time[`schedule${edge}`];
  time[`schedule${edge}`] = value;
  if (time[`early${edge}`] === placeholder) time[`early${edge}`] = value;
  if (time[`late${edge}`] === placeholder) time[`late${edge}`] = value;
}

export function resolveMissingStarts(
  tasks: Task[],
  missing: MissingScheduleDates,
  fileProjectStart: string,
): string {
  let earliest = '';
  for (const t of tasks) {
    if (missing.start.has(t.id)) continue;
    const st = t.time.scheduleStart;
    if (st && (!earliest || st < earliest)) earliest = st;
  }
  const anchor = fileProjectStart
    ? fileProjectStart.substring(0, 10)
    : (earliest ? earliest.substring(0, 10) : localTodayIso());
  if (missing.start.size) {
    for (const t of tasks) if (missing.start.has(t.id)) replaceMissingDate(t.time, 'Start', anchor);
  }
  return anchor;
}

export function resolveMissingFinishes(
  tasks: Task[], missing: MissingScheduleDates, calendarOf: (task: Task) => WorkCalendar, options?: PlacementOptions,
): void {
  if (!missing.finish.size) return;
  for (const t of tasks) {
    if (!missing.finish.has(t.id)) continue;
    const derived = datesFromStartAndDuration(t, calendarOf(t), options);
    if (missing.start.has(t.id)) replaceMissingDate(t.time, 'Start', derived.start);
    replaceMissingDate(t.time, 'Finish', derived.finish);
  }
}

export function resolveMissingScheduleDates(
  tasks: Task[], missing: MissingScheduleDates, fileProjectStart: string, calendarOf: (task: Task) => WorkCalendar,
): string {
  const anchor = resolveMissingStarts(tasks, missing, fileProjectStart);
  resolveMissingFinishes(tasks, missing, calendarOf);
  return anchor;
}

export function csvDateOrUndefined(s: string): string | undefined {
  const trimmed = s.trim();
  let y: number, m: number, d: number;
  const iso = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const dmy = iso ? null : trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (iso) { y = Number(iso[1]); m = Number(iso[2]); d = Number(iso[3]); }
  else if (dmy) { y = Number(dmy[3]); m = Number(dmy[2]); d = Number(dmy[1]); }
  else return undefined;
  if (m < 1 || m > 12 || d < 1) return undefined;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > daysInMonth) return undefined;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
