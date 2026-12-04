// Bron: MPXJ `MSPDIReader`, `MSPDIWriter` en `TimephasedHelper` als referentie voor de MSPDI- en P6-vorm van tijdgefaseerd werk (LGPL-2.1, github.com/joniles/mpxj).
import type { Task, TaskSplitGap, TaskTime, TaskTimephasedContour, TimephasedContourPeriod } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import type { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { periodsToSlotWork } from '@/engine/contour/contourEngine';
import { taskCountsInWorkdays } from '@/engine/scheduler/conventions/durationMeasure';
import { minutesPerWorkDay } from '@/engine/scheduler/duration';
import {
  axisAtMoment, segmentMoment, taskAxisSegments,
  type PlacementMeasure, type PlacementOptions, type TaskAxisSegment,
} from '@/engine/scheduler/workPlacement';
import { addCalendarDays, formatDate, utcDayStart } from '@/utils/dateUtils';
import { isSummaryTask } from '@/utils/taskHierarchy';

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
  const lastFinish = Math.max(...items.filter(usableItem).map(it => it.finish.getTime()));
  const segments = Number.isFinite(lastFinish) && lastFinish > taskStart.getTime()
    ? taskAxisSegments(engine, { start: taskStart, measure: axisMeasure(axis), finish: new Date(lastFinish) })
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
  return intersectAssignmentGaps(contours.map((periods) => gapsBetweenWorkedSpans(
    periods
      .filter((p) => p.workMinutes !== 0 && Number.isFinite(p.afterMinutes) && Number.isFinite(p.minutes))
      .map((p) => ({ start: p.afterMinutes, end: p.afterMinutes + p.minutes })),
  )));
}

export function collectContour(
  contoursByTaskId: Map<string, TaskTimephasedContour[]>, taskId: string, contour: TaskTimephasedContour,
): void {
  const list = contoursByTaskId.get(taskId);
  if (list) list.push(contour);
  else contoursByTaskId.set(taskId, [contour]);
}

export function attachContours(
  taskById: ReadonlyMap<string, Task>, contoursByTaskId: ReadonlyMap<string, TaskTimephasedContour[]>,
): void {
  for (const [taskId, contours] of contoursByTaskId) {
    const task = taskById.get(taskId);
    if (!task || isSummaryTask(task)) continue;
    task.timephasedContours = contours;
    if (!task.splitGaps || task.splitGaps.length === 0) {
      const gaps = splitGapsFromContours(contours.map(c => c.periods));
      if (gaps.length > 0) task.splitGaps = gaps;
    }
  }
}

export function gapsBetweenWorkedSpans(spans: readonly { start: number; end: number }[]): TaskSplitGap[] {
  const worked = spans.slice().sort((a, b) => a.start - b.start);
  const gaps: TaskSplitGap[] = [];
  for (let i = 1; i < worked.length; i++) {
    const prevEnd = worked[i - 1].end;
    const nextStart = worked[i].start;
    if (nextStart > prevEnd) gaps.push({ afterMinutes: prevEnd, gapMinutes: nextStart - prevEnd });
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

const DAY_ITEM_KINDS: readonly ContourKind[] = ['actual', 'remaining'];
const AXIS_EPS = 1e-9;
const MS_PER_SECOND = 1000;

export function contourPeriodsToDayItems(
  axis: TaskAxis,
  calendar: WorkCalendar,
  periods: readonly TimephasedContourPeriod[],
): ContourDayItem[] {
  return axis.engine.isHourMode
    ? workTimeDayItems(axis, periods)
    : workDaySlotItems(axis.engine, calendar, axis.taskStart, periods);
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

function workTimeDayItems(axis: TaskAxis, periods: readonly TimephasedContourPeriod[]): ContourDayItem[] {
  const measure = axisMeasure(axis);
  const mpd = minutesPerWorkDay(axis.engine.hoursPerDay);
  const out: ContourDayItem[] = [];
  for (const kind of DAY_ITEM_KINDS) {
    const own = periods
      .filter((p) => p.kind === kind && Number.isFinite(p.afterMinutes) && Number.isFinite(p.minutes)
        && Number.isFinite(p.workMinutes) && p.afterMinutes >= 0 && p.minutes > 0)
      .sort((a, b) => a.afterMinutes - b.afterMinutes);
    if (!own.some((p) => p.workMinutes > 0)) continue;
    const axisEnd = Math.max(...own.map((p) => p.afterMinutes + p.minutes));
    const segments = taskAxisSegments(axis.engine, {
      start: axis.taskStart, measure, duration: measure === 'workdays' ? Math.ceil(axisEnd / mpd) + 1 : axisEnd,
    });
    const runs: { from: number; to: number; first: TaskAxisSegment; last: TaskAxisSegment; workMinutes: number }[] = [];
    let first = 0;
    for (const p of own) {
      const end = p.afterMinutes + p.minutes;
      while (first < segments.length && segments[first].axisEnd <= p.afterMinutes + AXIS_EPS) first++;
      for (let i = first; i < segments.length && segments[i].axisStart < end - AXIS_EPS; i++) {
        const segment = segments[i];
        const from = Math.max(p.afterMinutes, segment.axisStart);
        const to = Math.min(end, segment.axisEnd);
        if (!(to - from > AXIS_EPS)) continue;
        const work = Math.max(0, p.workMinutes) * (to - from) / p.minutes;
        const last = runs[runs.length - 1];
        if (last && last.last.iso === segment.iso && Math.abs(last.to - from) <= AXIS_EPS
          && (last.workMinutes > 0) === (work > 0)) {
          last.to = to;
          last.last = segment;
          last.workMinutes += work;
        } else {
          runs.push({ from, to, first: segment, last: segment, workMinutes: work });
        }
      }
    }
    const firstWork = runs.findIndex((r) => r.workMinutes > 0);
    let lastWork = runs.length - 1;
    while (lastWork >= 0 && !(runs[lastWork].workMinutes > 0)) lastWork--;
    for (const run of runs.slice(firstWork, lastWork + 1)) {
      const startMs = roundedToSecond(segmentMoment(run.first, run.from, 'start'));
      const finishMs = Math.max(startMs + MS_PER_SECOND, roundedToSecond(segmentMoment(run.last, run.to, 'end')));
      out.push({ iso: run.first.iso, start: new Date(startMs), finish: new Date(finishMs), workMinutes: run.workMinutes, kind });
    }
  }
  return out;
}

export function p6SpreadToContourPeriods(spread: string, anchorOffsetMinutes: number, kind: ContourKind): TimephasedContourPeriod[] {
  if (!spread || spread.indexOf(':') === -1) return [];
  const out: TimephasedContourPeriod[] = [];
  let cursor = Math.max(0, anchorOffsetMinutes);
  for (const item of spread.split(';')) {
    const parts = item.split(':');
    if (parts.length !== 2) return [];
    const work = parseFloat(parts[0]);
    const period = parseFloat(parts[1]);
    if (!Number.isFinite(work) || !Number.isFinite(period) || period <= 0 || work < 0) return [];
    out.push({ afterMinutes: cursor, minutes: period * 60, workMinutes: work * 60, kind });
    cursor += period * 60;
  }
  return out;
}

export function contourPeriodsToP6Spread(periods: readonly TimephasedContourPeriod[], anchorOffsetMinutes = 0): string | null {
  const sorted = periods
    .filter((p) => Number.isFinite(p.afterMinutes) && Number.isFinite(p.minutes) && p.minutes > 0)
    .sort((a, b) => a.afterMinutes - b.afterMinutes);
  if (sorted.length === 0) return null;
  const parts: string[] = [];
  let cursor = Math.max(0, anchorOffsetMinutes);
  for (const p of sorted) {
    const start = Math.max(p.afterMinutes, cursor);
    if (start > cursor + 1e-9) parts.push(`0:${fmtHours(start - cursor)}`);
    const end = p.afterMinutes + p.minutes;
    const len = end - start;
    if (len <= 0) continue;
    parts.push(`${fmtHours(Math.max(0, p.workMinutes))}:${fmtHours(len)}`);
    cursor = end;
  }
  return parts.length > 0 ? parts.join(';') : null;
}

function fmtHours(minutes: number): string {
  const h = Math.round((minutes / 60) * 100) / 100;
  return String(h);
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

export function minutesToMspdiValue(minutes: number): string {
  const totalSeconds = Math.max(0, Math.round(minutes * 60));
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `PT${h}H${m}M${s}S`;
}
