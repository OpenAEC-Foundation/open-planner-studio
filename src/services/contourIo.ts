// Bron: MPXJ `MSPDIReader`, `MSPDIWriter` en `TimephasedHelper` als referentie voor de MSPDI- en P6-vorm van tijdgefaseerd werk (LGPL-2.1, github.com/joniles/mpxj).
import type { Task, TaskSplitGap, TaskTime, TaskTimephasedContour, TimephasedContourPeriod } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import type { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { AXIS_EPS, disjointWorkSpans, periodsToSlotWork } from '@/engine/contour/contourEngine';
import { taskCountsInWorkdays } from '@/engine/scheduler/conventions/durationMeasure';
import { durationMinutesOf, finishOfTaskDuration, splitTotalSpanMinutes } from '@/engine/scheduler/duration';
import {
  axisAtMoment, contourBookings, placementFollowsSpan, segmentMoment, taskAxisSegments, taskWorkPlacement, workPlacement,
  type PlacementDay, type PlacementMeasure, type PlacementOptions, type PlacementTask, type TaskAxisSegment,
} from '@/engine/scheduler/workPlacement';
import { addCalendarDays, formatDate, parseInstant, utcDayStart } from '@/utils/dateUtils';
import { isSummaryTask } from '@/utils/taskHierarchy';
import type { MissingScheduleDates } from './importDates';

type ContourKind = TimephasedContourPeriod['kind'];

export function countSplitTasksWithoutContour(tasks: readonly Task[]): number {
  return tasks.filter(t => t.splitGaps && t.splitGaps.length > 0
    && !(t.timephasedContours && t.timephasedContours.length > 0)).length;
}

export interface AbsoluteWorkItem {
  start: Date;
  finish: Date;
  workMinutes: number;
  kind: ContourKind;
}

export function slotMinutesOf(engine: CalendarEngine): number {
  return Math.max(1, engine.hoursPerDay * 60);
}

function hasTimeOfDay(d: Date): boolean {
  return d.getTime() !== utcDayStart(d).getTime();
}

export function axisOffsetMinutes(engine: CalendarEngine, taskStart: Date, at: Date, inclusiveDay = false): number {
  if (engine.isHourMode) return Math.max(0, engine.workMinutesBetween(taskStart, at));
  const mpd = slotMinutesOf(engine);
  const startDay = utcDayStart(taskStart);
  const atDay = utcDayStart(at);
  if (atDay.getTime() < startDay.getTime()) return 0;
  const before = engine.workDaysBetween(startDay, addCalendarDays(atDay, -1));
  const own = inclusiveDay && hasTimeOfDay(at) && engine.isWorkDay(atDay) ? 1 : 0;
  return (before + own) * mpd;
}

export type ContourExportTask = { time: Pick<TaskTime, 'durationUnit' | 'durationType'> };

export interface TaskAxis {
  engine: CalendarEngine;
  task: ContourExportTask;
  taskStart: Date;
  options: PlacementOptions;
}

export interface TaskPlacementAxis extends TaskAxis {
  task: PlacementTask;
}

function axisMeasure(axis: TaskAxis): PlacementMeasure {
  return taskCountsInWorkdays(axis.task, axis.options) ? 'workdays' : 'minutes';
}

function usableItem(it: AbsoluteWorkItem): boolean {
  return !isNaN(it.start.getTime()) && !isNaN(it.finish.getTime()) && Number.isFinite(it.workMinutes);
}

export function itemAxisSpans(axis: TaskAxis, items: readonly AbsoluteWorkItem[]): ({ after: number; end: number } | null)[] {
  const { engine, taskStart } = axis;
  if (!engine.isHourMode) {
    return items.map(it => (usableItem(it)
      ? { after: axisOffsetMinutes(engine, taskStart, it.start, false), end: axisOffsetMinutes(engine, taskStart, it.finish, true) }
      : null));
  }
  let lastFinish = -Infinity;
  for (const it of items) if (usableItem(it) && it.finish.getTime() > lastFinish) lastFinish = it.finish.getTime();
  const segments = Number.isFinite(lastFinish) && lastFinish > taskStart.getTime()
    ? taskAxisSegments(engine, workPlacement(engine, { start: taskStart, measure: axisMeasure(axis), finish: new Date(lastFinish) }).days)
    : [];
  return items.map(it => (usableItem(it)
    ? { after: axisAtMoment(segments, it.start.getTime()), end: axisAtMoment(segments, it.finish.getTime()) }
    : null));
}

export function absoluteItemsToContourPeriods(axis: TaskAxis, items: readonly AbsoluteWorkItem[]): TimephasedContourPeriod[] {
  const out: TimephasedContourPeriod[] = [];
  const spans = itemAxisSpans(axis, items);
  items.forEach((it, i) => {
    const span = spans[i];
    if (!span || !(span.end - span.after > 0)) return;
    out.push({ afterMinutes: span.after, minutes: span.end - span.after, workMinutes: Math.max(0, it.workMinutes), kind: it.kind });
  });
  out.sort((a, b) => a.afterMinutes - b.afterMinutes || a.minutes - b.minutes);
  return out;
}

export function splitGapsFromContours(contours: readonly (readonly TimephasedContourPeriod[])[]): TaskSplitGap[] {
  const spans = contours.flatMap(periods => {
    const worked = periods.filter(p => p.workMinutes > 0 && Number.isFinite(p.afterMinutes) && p.minutes > 0 && Number.isFinite(p.minutes));
    const assignmentEnd = worked.reduce((end, p) => Math.max(end, p.afterMinutes + p.minutes), 0);
    return worked.map(p => ({ start: p.afterMinutes, end: p.afterMinutes + p.minutes, assignmentEnd }));
  });
  return gapsBetweenWorkedSpans(spans);
}

export function collectContour(
  contoursByTaskId: Map<string, TaskTimephasedContour[]>, taskId: string, contour: TaskTimephasedContour,
): void {
  const list = contoursByTaskId.get(taskId);
  if (list) list.push(contour);
  else contoursByTaskId.set(taskId, [contour]);
}

function forecastIntervals(periods: readonly TimephasedContourPeriod[]): readonly TimephasedContourPeriod[] {
  let first = Infinity;
  let last = -Infinity;
  for (const p of periods) {
    if (p.kind !== 'remaining' || !(p.workMinutes > 0)) continue;
    first = Math.min(first, p.afterMinutes);
    last = Math.max(last, p.afterMinutes);
  }
  if (!(last > first)) return periods;
  const shared = (p: TimephasedContourPeriod) => p.kind === 'actual' && p.workMinutes > 0
    && p.afterMinutes < last - AXIS_EPS && p.afterMinutes + p.minutes > first + AXIS_EPS;
  return periods.some(shared) ? periods.filter(p => !shared(p)) : periods;
}

function inferredGaps(
  task: Task, periods: TimephasedContourPeriod[][], engine: CalendarEngine, options: PlacementOptions,
): TaskSplitGap[] {
  const gaps = splitGapsFromContours(periods);
  const { scheduleStart, scheduleFinish } = task.time;
  if (!scheduleStart || !scheduleFinish || placementFollowsSpan(task)) return gaps;
  const forecast = periods.map(forecastIntervals);
  const shared = forecast.some((rows, i) => rows !== periods[i]);
  if (!gaps.length && !shared) return gaps;
  const start = parseInstant(scheduleStart);
  const finish = parseInstant(scheduleFinish);
  if (!(finish > start)) return gaps;
  const workdays = taskCountsInWorkdays(task, options);
  const timed = scheduleFinish.includes('T');
  const finishDifference = (splitGaps: TaskSplitGap[]) => {
    const end = finishOfTaskDuration({ ...task, splitGaps }, engine, start, workdays);
    return (timed ? end : utcDayStart(end)).getTime() - finish.getTime();
  };
  if (shared && timed) {
    const pauses = splitGapsFromContours(forecast);
    if (pauses.length && Math.abs(finishDifference(pauses)) < MS_PER_SECOND) return pauses;
  }
  if (!gaps.length) return gaps;
  const span = splitTotalSpanMinutes(gaps, durationMinutesOf(task, engine));
  if (periods.some(rows => rows.some(p => p.workMinutes > 0 && p.afterMinutes + p.minutes >= span - AXIS_EPS))) return gaps;
  if (finishDifference(gaps) <= 0) return gaps;
  if (gaps.length < 2 || periods.length < 2) return [];
  const common = intersectAssignmentGaps(periods.map(rows => splitGapsFromContours([rows])));
  return common.length && Math.abs(finishDifference(common)) < MS_PER_SECOND ? common : [];
}

export function attachContours(
  taskById: ReadonlyMap<string, Task>, contoursByTaskId: ReadonlyMap<string, TaskTimephasedContour[]>,
  engineForTask: (task: Task) => CalendarEngine, options: PlacementOptions, missing: MissingScheduleDates,
): void {
  for (const [taskId, contours] of contoursByTaskId) {
    const task = taskById.get(taskId);
    if (!task || isSummaryTask(task)) continue;
    task.timephasedContours = contours;
    if (!task.splitGaps || task.splitGaps.length === 0) {
      const periods = contours.map(c => c.periods);
      const gaps = missing.start.has(taskId) || missing.finish.has(taskId)
        ? splitGapsFromContours(periods)
        : inferredGaps(task, periods, engineForTask(task), options);
      if (gaps.length > 0) task.splitGaps = gaps;
    }
  }
}

export function gapsBetweenWorkedSpans(spans: readonly { start: number; end: number; assignmentEnd?: number }[]): TaskSplitGap[] {
  const worked = spans.slice().sort((a, b) => a.start - b.start);
  const gaps: TaskSplitGap[] = [];
  let end = -Infinity;
  let assignmentEnd = -Infinity;
  for (const p of worked) {
    if (p.start > end + AXIS_EPS && assignmentEnd > end + AXIS_EPS) {
      gaps.push({ afterMinutes: end, gapMinutes: p.start - end });
    }
    end = Math.max(end, p.end);
    assignmentEnd = Math.max(assignmentEnd, p.assignmentEnd ?? Infinity);
  }
  return gaps;
}

export function intersectAssignmentGaps(gapsByAssignment: readonly (readonly TaskSplitGap[])[]): TaskSplitGap[] {
  if (gapsByAssignment.length === 0) return [];
  return gapsByAssignment.slice(1).reduce<TaskSplitGap[]>(
    (acc, gaps) => intersectGapIntervals(acc, gaps),
    [...gapsByAssignment[0]],
  );
}

function intersectGapIntervals(a: readonly TaskSplitGap[], b: readonly TaskSplitGap[]): TaskSplitGap[] {
  const result: TaskSplitGap[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const aStart = a[i].afterMinutes;
    const aEnd = aStart + a[i].gapMinutes;
    const bStart = b[j].afterMinutes;
    const bEnd = bStart + b[j].gapMinutes;
    const start = Math.max(aStart, bStart);
    const end = Math.min(aEnd, bEnd);
    if (start < end) result.push({ afterMinutes: start, gapMinutes: end - start });
    if (aEnd < bEnd) i++; else j++;
  }
  return result;
}

interface ContourDayItem {
  iso: string;
  start: Date;
  finish: Date;
  workMinutes: number;
  kind: ContourKind;
}

export interface ContourDayExport {
  items: ContourDayItem[];
  lostWork: boolean;
}

const DAY_ITEM_KINDS: readonly ContourKind[] = ['actual', 'remaining'];
const MS_PER_SECOND = 1000;

export function contourPeriodsToDayItems(
  axis: TaskPlacementAxis,
  calendar: WorkCalendar,
  periods: readonly TimephasedContourPeriod[],
): ContourDayExport {
  return axis.engine.isHourMode
    ? workTimeDayItems(axis, periods)
    : { items: workDaySlotItems(axis.engine, calendar, axis.taskStart, periods), lostWork: false };
}

function workDaySlotItems(
  engine: CalendarEngine,
  calendar: WorkCalendar,
  taskStart: Date,
  periods: readonly TimephasedContourPeriod[],
): ContourDayItem[] {
  const mpd = slotMinutesOf(engine);
  const out: ContourDayItem[] = [];
  for (const kind of DAY_ITEM_KINDS) {
    const own = periods.filter((p) => p.kind === kind);
    if (own.length === 0) continue;
    const slots = periodsToSlotWork(own, mpd, 0);
    let first = -1;
    let last = -1;
    for (let k = 0; k < slots.length; k++) {
      if (slots[k] > 0) { if (first < 0) first = k; last = k; }
    }
    if (first < 0) continue;
    let day = utcDayStart(taskStart);
    let k = 0;
    let guard = 0;
    while (k <= last && guard++ < 200_000) {
      if (engine.isWorkDay(day)) {
        if (k >= first) {
          const { start, finish } = workDayInstants(calendar, day);
          out.push({ iso: formatDate(day), start, finish, workMinutes: slots[k], kind });
        }
        k++;
      }
      day = addCalendarDays(day, 1);
    }
  }
  return out;
}

function workDayInstants(calendar: WorkCalendar, day: Date): { start: Date; finish: Date } {
  const base = utcDayStart(day).getTime();
  const sh = Number.isFinite(calendar.workStartHour) ? calendar.workStartHour : 8;
  const eh = Number.isFinite(calendar.workEndHour) ? calendar.workEndHour : 17;
  return { start: new Date(base + sh * 3_600_000), finish: new Date(base + eh * 3_600_000) };
}

function roundedToSecond(ms: number): number {
  return Math.round(ms / MS_PER_SECOND) * MS_PER_SECOND;
}

interface WorkRun {
  iso: string;
  from: number;
  to: number;
  workMinutes: number;
}

interface PlacementGap {
  from: number;
  to: number;
  fromMs: number;
  toMs: number;
  iso: string;
}

function segmentAt(segments: readonly TaskAxisSegment[], axis: number, side: 'start' | 'end'): TaskAxisSegment | undefined {
  let lo = 0;
  let hi = segments.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const before = side === 'start' ? segments[mid].axisStart <= axis + AXIS_EPS : segments[mid].axisStart < axis - AXIS_EPS;
    if (before) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return segments[Math.max(0, found)];
}

function lastOf<T>(list: readonly T[], match: (item: T) => boolean): T | undefined {
  for (let i = list.length - 1; i >= 0; i--) if (match(list[i])) return list[i];
  return undefined;
}

function placementGapsOf(days: readonly PlacementDay[]): PlacementGap[] {
  const gaps: PlacementGap[] = [];
  let prev: { end: number; until: number; iso: string } | null = null;
  for (const d of days) {
    for (const r of d.ranges) {
      if (!(r.axisMinutes > AXIS_EPS) || !(r.until > r.at)) continue;
      if (prev && r.afterMinutes > prev.end + AXIS_EPS) {
        gaps.push({ from: prev.end, to: r.afterMinutes, fromMs: prev.until, toMs: r.at, iso: prev.iso });
      }
      prev = { end: r.afterMinutes + r.axisMinutes, until: r.until, iso: d.iso };
    }
  }
  return gaps;
}

function sameWorkRate(a: WorkRun, b: Pick<WorkRun, 'from' | 'to' | 'workMinutes'>): boolean {
  const left = a.to - a.from;
  const right = b.to - b.from;
  if (left <= AXIS_EPS || right <= AXIS_EPS) return true;
  if (!a.workMinutes || !b.workMinutes) return a.workMinutes === b.workMinutes;
  return Math.abs(a.workMinutes / left - b.workMinutes / right) < AXIS_EPS;
}

function workTimeDayItems(axis: TaskPlacementAxis, periods: readonly TimephasedContourPeriod[]): ContourDayExport {
  const out: ContourDayItem[] = [];
  let lostWork = false;
  let placed: { days: PlacementDay[]; segments: TaskAxisSegment[]; gaps: PlacementGap[] } | null = null;
  for (const kind of DAY_ITEM_KINDS) {
    const own = periods
      .filter((p) => p.kind === kind && Number.isFinite(p.afterMinutes) && Number.isFinite(p.minutes)
        && Number.isFinite(p.workMinutes) && p.afterMinutes >= 0 && p.minutes > 0)
      .sort((a, b) => a.afterMinutes - b.afterMinutes);
    if (!own.some((p) => p.workMinutes > 0)) continue;
    if (!placed) {
      const placement = taskWorkPlacement(axis.task, axis.engine, axis.options, axis.taskStart);
      const days = placement ? workPlacement(axis.engine, placement).days : [];
      placed = { days, segments: taskAxisSegments(axis.engine, days), gaps: placementGapsOf(days) };
    }
    let { days, segments, gaps } = placed;
    if (kind === 'actual' && gaps.length && segments.length && !placementFollowsSpan(axis.task)
      && forecastIntervals(periods) !== periods) {
      const finish = new Date(segments[segments.length - 1].toMs);
      days = workPlacement(axis.engine, { start: axis.taskStart, finish, measure: axisMeasure(axis) }).days;
      segments = taskAxisSegments(axis.engine, days);
      gaps = [];
    }
    const booked = contourBookings(days, own);
    if (booked.unbookedMinutes > 0 || booked.residues.some((r) => r > 0)) lostWork = true;
    const runs: WorkRun[] = [];
    for (const b of booked.bookings) {
      const iso = days[b.day].iso;
      if (b.overflow) {
        if (!(b.workMinutes > 0)) continue;
        const target = lastOf(runs, (r) => r.iso === iso && r.workMinutes > 0);
        const tail = lastOf(segments, (seg) => seg.iso === iso);
        if (target) target.workMinutes += b.workMinutes;
        else if (tail) runs.push({ iso, from: tail.axisStart, to: tail.axisEnd, workMinutes: b.workMinutes });
        else lostWork = true;
        continue;
      }
      if (!(b.to - b.from > AXIS_EPS) && !(b.workMinutes > 0)) continue;
      const last = runs[runs.length - 1];
      if (last && last.iso === iso && Math.abs(last.to - b.from) <= AXIS_EPS && sameWorkRate(last, b)) {
        last.to = Math.max(last.to, b.to);
        last.workMinutes += b.workMinutes;
      } else {
        runs.push({ iso, from: b.from, to: b.to, workMinutes: b.workMinutes });
      }
    }
    const firstWork = runs.findIndex((r) => r.workMinutes > 0);
    let lastWork = runs.length - 1;
    while (lastWork >= 0 && !(runs[lastWork].workMinutes > 0)) lastWork--;
    let g = 0;
    for (let k = Math.max(0, firstWork); k <= lastWork; k++) {
      const run = runs[k];
      if (k > firstWork) {
        const before = runs[k - 1].to;
        while (g < gaps.length && gaps[g].to <= before + AXIS_EPS) g++;
        while (g < gaps.length && gaps[g].from >= before - AXIS_EPS && gaps[g].to <= run.from + AXIS_EPS) {
          const gap = gaps[g++];
          if (!own.some((p) => p.afterMinutes < gap.to - AXIS_EPS && p.afterMinutes + p.minutes > gap.from + AXIS_EPS)) continue;
          const startMs = roundedToSecond(gap.fromMs);
          const finishMs = Math.max(startMs + MS_PER_SECOND, roundedToSecond(gap.toMs));
          out.push({ iso: gap.iso, start: new Date(startMs), finish: new Date(finishMs), workMinutes: 0, kind });
        }
      }
      if (!(run.to - run.from > AXIS_EPS)) {
        const next = runs[k + 1];
        const limit = next && next.iso === run.iso ? next.from : Infinity;
        run.to = Math.min(limit, segmentAt(segments, run.from, 'start')?.axisEnd ?? run.to);
      }
      const first = segmentAt(segments, run.from, 'start');
      const last = segmentAt(segments, run.to, 'end');
      if (!first || !last) { lostWork = true; continue; }
      const startMs = roundedToSecond(segmentMoment(first, run.from, 'start'));
      const finishMs = Math.max(startMs + MS_PER_SECOND, roundedToSecond(segmentMoment(last, run.to, 'end')));
      out.push({ iso: run.iso, start: new Date(startMs), finish: new Date(finishMs), workMinutes: run.workMinutes, kind });
    }
  }
  return { items: out, lostWork };
}

export function p6SpreadToContourPeriods(spread: string, anchorOffsetMinutes: number, kind: ContourKind): TimephasedContourPeriod[] {
  if (!spread || spread.indexOf(':') === -1) return [];
  const out: TimephasedContourPeriod[] = [];
  let cursor = Math.max(0, anchorOffsetMinutes);
  let roundingError = 0;
  for (const item of spread.split(';')) {
    const parts = item.split(':');
    if (parts.length !== 2) return [];
    const work = parseFloat(parts[0]);
    const period = parseFloat(parts[1]);
    if (!Number.isFinite(work) || !Number.isFinite(period) || period <= 0 || work < 0) return [];
    const minutes = period * 60;
    out.push({ afterMinutes: cursor, minutes, workMinutes: work * 60, kind });
    const step = minutes - roundingError;
    const next = cursor + step;
    roundingError = (next - cursor) - step;
    cursor = next;
  }
  return out;
}

export function contourPeriodsToP6Spread(periods: readonly TimephasedContourPeriod[], anchorOffsetMinutes = 0): string | null {
  const sorted = disjointWorkSpans(periods.filter(p =>
    Number.isFinite(p.afterMinutes) && Number.isFinite(p.minutes) && p.minutes > 0));
  if (sorted.length === 0) return null;
  const parts: string[] = [];
  let cursor = Math.max(0, anchorOffsetMinutes);
  for (const p of sorted) {
    const offset = p.afterMinutes - cursor;
    if (offset > AXIS_EPS) parts.push(`0:${fmtHours(offset)}`);
    const len = offset < -AXIS_EPS ? p.minutes + offset : p.minutes;
    if (len <= 0) continue;
    parts.push(`${fmtHours(Math.max(0, p.workMinutes))}:${fmtHours(len)}`);
    cursor = p.afterMinutes + p.minutes;
  }
  return parts.length > 0 ? parts.join(';') : null;
}

function fmtHours(minutes: number): string {
  return String(minutes / 60);
}

export function mspdiValueToMinutes(value: string): number | null {
  if (!value) return null;
  const m = value.match(/^P(?:(\d+)D)?T?(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/);
  if (!m || (!m[1] && !m[2] && !m[3] && !m[4])) return null;
  const days = parseFloat(m[1] || '0');
  const hours = parseFloat(m[2] || '0');
  const mins = parseFloat(m[3] || '0');
  const secs = parseFloat(m[4] || '0');
  return days * 24 * 60 + hours * 60 + mins + secs / 60;
}

export function minutesToMspdiValue(minutes: number, precision: 1 | 1000 = 1): string {
  const ticks = Math.max(0, Math.round(minutes * 60 * precision));
  const totalSeconds = Math.floor(ticks / precision);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = (ticks % (60 * precision)) / precision;
  return `PT${h}H${m}M${s}S`;
}
