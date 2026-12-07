import { MAX_DAY_ZOOM, pickTiers, TIER_CONFIG } from '@/engine/renderer/timelineTiers';
import type { WorkCalendar } from '@/types/calendar';
import type { GanttAxis } from '@/engine/renderer/timeAxis';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { shiftByDisplayedColumns } from '@/engine/renderer/barDragMath';
import { workdayOfInstant } from '@/engine/calendar/workdayRules';
import { addCalendarDays, formatInstant, parseDate, utcDayStart } from '@/utils/dateUtils';
import type { SplitLabelAmount } from '@/utils/taskDuration';

export function hourSnapMinutesFor(zoom: number, enableQuarterHourZoom: boolean): number {
  if (zoom < MAX_DAY_ZOOM) return 1440;
  const minorTier = pickTiers(zoom, enableQuarterHourZoom).minor;
  return Math.max(enableQuarterHourZoom ? 15 : 60, Math.round(TIER_CONFIG[minorTier].stepDays * 1440));
}

export function snapTimelineDate(axis: GanttAxis, x: number, hourMode: boolean, hourSnapMinutes: number): Date | null {
  const raw = axis.xToDate(x);
  if (Number.isNaN(raw.getTime())) return null;
  if (!hourMode) return utcDayStart(raw);
  const q = Math.max(1, hourSnapMinutes) * 60_000;
  return new Date(Math.round(raw.getTime() / q) * q);
}

export function splitWorkdayStart(raw: Date, eng: CalendarEngine, calendar: WorkCalendar): Date {
  const day = workdayOfInstant({ kind: 'blocks', engine: eng, calendar }, formatInstant(raw, 'hour'), 'start');
  return firstWorkdayStartOnOrAfter(parseDate(day), eng);
}

export function dragWorkdaySteps(
  anchor: Date, side: 'start' | 'end', columns: number, axisEngine: CalendarEngine, compressed: boolean,
  eng: CalendarEngine, calendar: WorkCalendar,
): number {
  if (!Number.isFinite(columns) || columns === 0) return 0;
  const dir = Math.sign(columns);
  const from = parseDate(workdayOfInstant({ kind: 'blocks', engine: eng, calendar }, formatInstant(anchor, 'hour'), side));
  const target = shiftByDisplayedColumns(axisEngine, from, columns, compressed).getTime();
  let day = from;
  let steps = 0;
  let working = true;
  for (let i = 0; i < 3660 && (dir > 0 ? day.getTime() < target : day.getTime() > target); i++) {
    day = addCalendarDays(day, dir);
    working = eng.effectiveBandsOn(day).length > 0;
    if (working) steps += dir;
  }
  return working ? steps : steps + dir;
}

function firstWorkdayStartOnOrAfter(date: Date, eng: CalendarEngine): Date {
  for (let i = 0; i < 3660; i++, date = addCalendarDays(date, 1)) {
    const bands = eng.effectiveBandsOn(date);
    if (bands.length) return new Date(date.getTime() + bands[0].start * 60_000);
  }
  return new Date(Number.NaN);
}

export function splitWorkdayMinutes(at: Date, eng: CalendarEngine, calendar: WorkCalendar): number {
  const day = workdayOfInstant({ kind: 'blocks', engine: eng, calendar }, formatInstant(at, 'hour'), 'start');
  return eng.effectiveBandsOn(parseDate(day)).reduce((sum, band) => sum + band.end - band.start, 0);
}

export function splitWorkMinimum(start: Date, eng: CalendarEngine, calendar: WorkCalendar): number {
  const day = workdayOfInstant({ kind: 'blocks', engine: eng, calendar }, formatInstant(start, 'hour'), 'start');
  const next = firstWorkdayStartOnOrAfter(addCalendarDays(parseDate(day), 1), eng);
  return eng.workMinutesBetween(start, next);
}

export function splitWorkdayUnits(start: Date, minutes: number, eng: CalendarEngine, calendar: WorkCalendar): number {
  let at = start;
  let rest = minutes;
  let days = 0;
  for (let i = 0; rest > 1e-6 && i < 3660; i++) {
    const capacity = splitWorkMinimum(at, eng, calendar);
    if (!(capacity > 0)) break;
    days += Math.min(1, rest / capacity);
    rest -= capacity;
    const day = workdayOfInstant({ kind: 'blocks', engine: eng, calendar }, formatInstant(at, 'hour'), 'start');
    at = firstWorkdayStartOnOrAfter(addCalendarDays(parseDate(day), 1), eng);
  }
  return Math.round(days * 100) / 100;
}

export interface SplitLabelAxis {
  axisKind: 'minutes' | 'dagslots' | 'days';
  dayZoom: boolean;
  hoursUnit: boolean;
  unitMinutes: number;
  eng: CalendarEngine;
  cal: WorkCalendar;
}

export function splitLabelAmount(axis: SplitLabelAxis, start: Date, minutes: number): SplitLabelAmount {
  if (axis.axisKind === 'dagslots') return { workdays: Math.round((minutes / dagslotMinutes(axis.eng)) * 100) / 100 };
  if (axis.axisKind === 'minutes' && axis.dayZoom) return { workdays: splitWorkdayUnits(start, minutes, axis.eng, axis.cal) };
  if (axis.axisKind === 'minutes' && axis.hoursUnit) return { workMinutes: minutes, hoursPerDay: axis.eng.hoursPerDay };
  return { workdays: axis.unitMinutes > 0 ? Math.round(minutes / axis.unitMinutes) : 0 };
}

export function dagslotMinutes(eng: CalendarEngine): number {
  return Math.max(1, eng.hoursPerDay * 60);
}

const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

export function dagslotMinutesBetween(from: Date, to: Date, eng: CalendarEngine): number {
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return 0;
  return round6(eng.measuredWorkdaysBetween(from, to) * dagslotMinutes(eng));
}

export function dagslotMoment(start: Date, axisMinutes: number, eng: CalendarEngine): Date {
  if (!(axisMinutes > 0)) return eng.nextWorkInstant(start);
  return eng.nextWorkInstant(eng.addMeasuredWorkdays(eng.nextWorkInstant(start), axisMinutes / dagslotMinutes(eng)));
}

export function workOffsetOnAxis(
  pieces: readonly { kind: 'work' | 'gap'; minutes: number }[],
  axisMinutes: number,
): { workMinutes: number; inGap: boolean } {
  const EPS = 1e-6;
  let work = 0;
  let rest = Math.max(0, axisMinutes);
  for (const p of pieces) {
    if (rest < p.minutes - EPS) {
      if (p.kind === 'gap') return { workMinutes: work, inGap: true };
      return { workMinutes: round6(work + rest), inGap: false };
    }
    rest -= p.minutes;
    if (p.kind === 'work') work += p.minutes;
  }
  return { workMinutes: work, inGap: false };
}

export function dagslotWorkMinimum(start: Date, eng: CalendarEngine, calendar: WorkCalendar): number {
  const day = workdayOfInstant({ kind: 'blocks', engine: eng, calendar }, formatInstant(start, 'hour'), 'start');
  const next = firstWorkdayStartOnOrAfter(addCalendarDays(parseDate(day), 1), eng);
  return dagslotMinutesBetween(start, next, eng);
}
