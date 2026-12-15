import { minutesPerWorkDay } from '@/engine/scheduler/duration';
import type { Task, TaskSplitGap, TaskTimephasedContour, TimephasedContourPeriod } from '@/types/task';
import type { ResourceAssignment } from '@/types/resource';
import type { EffectiveSchedulingOptions } from '@/types/project';
import { CalendarEngine } from './CalendarEngine';
import { taskCountsInWorkdays } from './conventions/durationMeasure';
import { durationMinutesOf, isPinnedComplete, isPinnedInProgress, splitTotalSpanMinutes } from './duration';
import { isDateOnly } from '@/engine/calendar/workdayRules';
import {  addCalendarDays, formatDate, parseDate, parseInstant, utcDayStart , MIN_PER_HOUR, MS_PER_MIN } from '@/utils/dateUtils';

type PlacementMeasure = 'minutes' | 'workdays';

export type PlacementOptions = Pick<EffectiveSchedulingOptions, 'workdayDurationMeasure'>;

interface PlacementRange {
  afterMinutes: number;
  axisMinutes: number;
  minutes: number;
  share: number;
  at: number;
  until: number;
}

export interface PlacementDay {
  iso: string;
  minutes: number;
  share: number;
  residueMinutes?: number;
  dayAxisMinutes: number;
  ranges: PlacementRange[];
}

export type WorkPlacement = {
  start: Date;
  measure: PlacementMeasure;
  gaps?: readonly TaskSplitGap[];
} & ({ finish: Date; duration?: never } | {
  duration: number;
  finish?: never;
});

export interface PlacementResult {
  days: PlacementDay[];
  finish: Date;
  capped?: true;
}

const AXIS_EPS = 1e-9;

export function workPlacement(engine: CalendarEngine, placement: WorkPlacement): PlacementResult {
  const { start, measure } = placement;
  const endMs = placement.finish?.getTime() ?? Infinity;
  const remaining = placement.duration ?? Infinity;
  const days: PlacementDay[] = [];
  if (!Number.isFinite(start.getTime()) || Number.isNaN(endMs) || endMs <= start.getTime()
    || !(remaining > 0) || !engine.isHourMode || !engine.hasWorkingDays()) return { days, finish: start };
  const gaps = (placement.gaps ?? []).filter(g => Number.isFinite(g.afterMinutes)
    && Number.isFinite(g.gapMinutes) && g.gapMinutes > 0)
    .slice().sort((a, b) => a.afterMinutes - b.afterMinutes);
  const bounded = engine.hasBoundedWorkingTimes();
  if (measure === 'workdays') {
    const span = placement.duration !== undefined
      ? engine.addMeasuredWorkdaysChecked(start, measuredSpanDays(placement.duration, gaps, engine))
      : undefined;
    const spanEnd = span?.date.getTime();
    const result = measuredWorkdayWalk(engine, start, Math.min(endMs, spanEnd ?? Infinity), remaining, gaps, spanEnd);
    return bounded && span?.capped ? { ...result, capped: true } : result;
  }
  const toMs = CalendarEngine.walkMs;
  let axisEndMs = placement.duration !== undefined ? toMs(splitTotalSpanMinutes(gaps, remaining)) : Infinity;
  let rest = remaining;
  let gapIndex = 0;
  let axisMs = 0;
  let finish = start;
  let lastStepDay: Date | null = null;
  let lastStepDayMinutes = 0;
  const denominator = minutesPerWorkDay(engine.hoursPerDay);
  let day = addCalendarDays(utcDayStart(start), -2);
  for (let scanned = 0; scanned < 200_000 && day.getTime() < endMs && axisMs < axisEndMs; scanned++) {
    const bands = engine.effectiveBandsOn(day);
    const dayMinutes = bands.reduce((sum, b) => sum + b.end - b.start, 0);
    const ranges: PlacementRange[] = [];
    let dayResidue = 0;
    for (const band of bands) {
      let cursor = Math.max(start.getTime(), day.getTime() + band.start * MS_PER_MIN);
      const end = Math.min(endMs, day.getTime() + band.end * MS_PER_MIN);
      while (cursor < end && axisMs < axisEndMs) {
        while (gapIndex < gaps.length && toMs(gaps[gapIndex].afterMinutes + gaps[gapIndex].gapMinutes) <= axisMs) gapIndex++;
        const gap = gaps[gapIndex];
        const inGap = gap && toMs(gap.afterMinutes) <= axisMs;
        const boundary = gap ? toMs(inGap ? gap.afterMinutes + gap.gapMinutes : gap.afterMinutes) : Infinity;
        const step = Math.min(end - cursor, boundary - axisMs, axisEndMs - axisMs);
        if (!(step > 0)) { axisEndMs = axisMs; break; }
        if (!inGap) {
          const time = step / MS_PER_MIN;
          const minutes = axisMs + step >= axisEndMs ? rest : Math.min(time, rest);
          rest -= minutes;
          if (minutes > time) dayResidue += minutes - time;
          ranges.push({
            afterMinutes: axisMs / MS_PER_MIN, axisMinutes: time, minutes, share: Math.min(minutes, time) / denominator,
            at: cursor, until: cursor + step,
          });
        }
        axisMs += step;
        cursor += step;
        finish = new Date(cursor);
        lastStepDay = day;
        lastStepDayMinutes = dayMinutes;
      }
    }
    if (ranges.length > 0) days.push({
      iso: formatDate(day), ranges, dayAxisMinutes: dayMinutes,
      minutes: ranges.reduce((sum, r) => sum + r.minutes, 0),
      share: ranges.reduce((sum, r) => sum + r.share, 0),
      ...(dayResidue > 0 ? { residueMinutes: dayResidue } : {}),
    });
    const next = bounded ? engine.nextWorkDayAfter(day) : addCalendarDays(day, 1);
    if (next.getTime() === day.getTime()) break;
    day = next;
  }
  const capped = bounded && placement.duration !== undefined && axisMs < axisEndMs;
  if (!capped && rest > 0 && Number.isFinite(rest) && lastStepDay) {
    const residue: PlacementRange = {
      afterMinutes: axisMs / MS_PER_MIN, axisMinutes: 0, minutes: rest, share: 0, at: finish.getTime(), until: finish.getTime(),
    };
    const iso = formatDate(lastStepDay);
    const tail = days[days.length - 1];
    if (tail?.iso === iso) {
      tail.ranges.push(residue);
      tail.minutes += rest;
      tail.residueMinutes = (tail.residueMinutes ?? 0) + rest;
    } else {
      days.push({
        iso, ranges: [residue], dayAxisMinutes: lastStepDayMinutes,
        minutes: rest, share: 0, residueMinutes: rest,
      });
    }
  }
  return capped ? { days, finish, capped: true } : { days, finish };
}

export type { PlacementMeasure };

type DayBands = ReadonlyArray<Readonly<{ start: number; end: number }>>;

export interface TaskAxisSegment {
  iso: string;
  axisStart: number;
  axisEnd: number;
  fromMs: number;
  toMs: number;
  dayMs: number;
  workFrom: number;
  workTo: number;
  bands: DayBands;
}

export function taskAxisSegments(engine: CalendarEngine, days: readonly PlacementDay[]): TaskAxisSegment[] {
  const segments: TaskAxisSegment[] = [];
  for (const d of days) {
    const ranges = d.ranges.filter(r => r.axisMinutes > AXIS_EPS && r.until > r.at);
    if (ranges.length === 0) continue;
    const dayMs = parseDate(d.iso).getTime();
    const bands = engine.effectiveBandsOn(new Date(dayMs));
    for (const r of ranges) {
      const workFrom = workOffset(bands, dayMs, r.at);
      const workTo = workOffset(bands, dayMs, r.until);
      if (!(workTo > workFrom)) continue;
      segments.push({
        iso: d.iso, axisStart: r.afterMinutes, axisEnd: r.afterMinutes + r.axisMinutes,
        fromMs: instantAtOffset(bands, dayMs, workFrom, 'start'), toMs: instantAtOffset(bands, dayMs, workTo),
        dayMs, workFrom, workTo, bands,
      });
    }
  }
  return segments;
}

export function segmentMoment(segment: TaskAxisSegment, axis: number, side: 'start' | 'end'): number {
  const span = segment.axisEnd - segment.axisStart;
  const fraction = span > 0 ? Math.min(1, Math.max(0, (axis - segment.axisStart) / span)) : 0;
  return instantAtOffset(segment.bands, segment.dayMs, segment.workFrom + fraction * (segment.workTo - segment.workFrom), side);
}

export function axisAtMoment(segments: readonly TaskAxisSegment[], ms: number): number {
  if (segments.length === 0) return 0;
  if (ms <= segments[0].fromMs) return segments[0].axisStart;
  let lo = 0;
  let hi = segments.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (segments[mid].fromMs <= ms) lo = mid; else hi = mid - 1;
  }
  const s = segments[lo];
  if (ms >= s.toMs) return s.axisEnd;
  const work = Math.min(s.workTo, Math.max(s.workFrom, workOffset(s.bands, s.dayMs, ms)));
  return s.axisStart + (work - s.workFrom) / (s.workTo - s.workFrom) * (s.axisEnd - s.axisStart);
}

function capacityFraction(days: readonly PlacementDay[]): number {
  let work = 0;
  let residue = 0;
  for (const d of days) {
    work += d.minutes;
    residue += d.residueMinutes ?? 0;
  }
  return residue > 0 && work > residue ? (work - residue) / work : 1;
}

export function placementResidueAxis(days: readonly PlacementDay[]): { from: number; to: number } | null {
  let residue = 0;
  let from = -Infinity;
  for (const d of days) {
    residue += d.residueMinutes ?? 0;
    for (const r of d.ranges) from = Math.max(from, r.afterMinutes + r.axisMinutes);
  }
  return residue > 0 && Number.isFinite(from) ? { from, to: from + residue } : null;
}

export function assignmentPlacementWork(
  units: readonly number[],
  days: readonly PlacementDay[],
  contour: TaskTimephasedContour | null,
  mpd: number,
): number {
  const booked = units.reduce((sum, u) => sum + u, 0);
  if (contour && contour.periods.length > 0) {
    return placementResidueAxis(days) ? booked + contourCut(days, mpd, contour).residue : booked;
  }
  return booked / capacityFraction(days);
}

export interface ContourBooking {
  day: number;
  range: number;
  from: number;
  to: number;
  workMinutes: number;
  overflow?: true;
}

export interface ContourBookings {
  bookings: ContourBooking[];
  residues: number[];
  unbookedMinutes: number;
}

export function contourBookings(
  days: readonly PlacementDay[],
  periods: readonly TimephasedContourPeriod[],
): ContourBookings {
  const bookings: ContourBooking[] = [];
  const residues: number[] = [];
  let unbookedMinutes = 0;
  const tail = placementResidueAxis(days);
  const ranges = days.flatMap((d, day) => d.ranges.map((r, range) => ({ ...r, day, range })));
  const lastDay = days.length - 1;
  const lastRange = lastDay >= 0 ? days[lastDay].ranges.length - 1 : -1;
  for (const p of periods) {
    if (!Number.isFinite(p.afterMinutes) || !Number.isFinite(p.minutes) || !Number.isFinite(p.workMinutes)
      || p.afterMinutes < 0 || p.minutes <= 0 || p.workMinutes < 0) continue;
    let cursor = p.afterMinutes;
    const end = cursor + p.minutes;
    let lo = 0;
    let hi = ranges.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (ranges[mid].afterMinutes + ranges[mid].axisMinutes <= cursor) lo = mid + 1; else hi = mid;
    }
    for (let i = lo; i < ranges.length; i++) {
      const r = ranges[i];
      const stop = Math.min(end, r.afterMinutes + r.axisMinutes);
      if (stop > cursor) {
        const from = Math.max(cursor, r.afterMinutes);
        bookings.push({
          day: r.day, range: r.range, from, to: Math.max(from, stop),
          workMinutes: p.workMinutes * (stop - cursor) / p.minutes,
        });
        cursor = stop;
      }
      if (cursor >= end) break;
    }
    if (cursor < end && days.length > 0) {
      const free = tail ? Math.max(0, Math.min(end, tail.to) - Math.max(cursor, tail.from)) : 0;
      if (free > 0) residues.push(p.workMinutes * free / p.minutes);
      bookings.push({
        day: lastDay, range: lastRange, from: cursor, to: end,
        workMinutes: p.workMinutes * (end - cursor - free) / p.minutes, overflow: true,
      });
    } else if (cursor < end) {
      unbookedMinutes += p.workMinutes * (end - cursor) / p.minutes;
    }
  }
  return { bookings, residues, unbookedMinutes };
}

function contourCut(
  days: readonly PlacementDay[],
  mpd: number,
  contour: TaskTimephasedContour,
): { units: number[]; residue: number } {
  const units = days.map(() => 0);
  let residue = 0;
  const { bookings, residues } = contourBookings(days, contour.periods);
  for (const b of bookings) units[b.day] += b.workMinutes / mpd;
  for (const r of residues) residue += r / mpd;
  return { units, residue };
}

function measuredWorkdayWalk(
  engine: CalendarEngine,
  start: Date,
  endMs: number,
  durationDays: number,
  gaps: readonly TaskSplitGap[],
  spanEnd: number | undefined,
): PlacementResult {
  const mpd = Math.max(1, minutesPerWorkDay(engine.hoursPerDay));
  const startMs = start.getTime();
  const days: PlacementDay[] = [];
  let remaining = durationDays * mpd;
  let gapIndex = 0;
  let axis = 0;
  let finish = start;
  const bounded = engine.hasBoundedWorkingTimes();
  let day = addCalendarDays(utcDayStart(start), -2);
  for (let scanned = 0; scanned < 200_000 && day.getTime() < endMs && remaining > AXIS_EPS; scanned++) {
    const dayMs = day.getTime();
    const bands = engine.effectiveBandsOn(day);
    const dayMinutes = bands.reduce((sum, b) => sum + b.end - b.start, 0);
    const ranges: PlacementRange[] = [];
    let at = workOffset(bands, dayMs, startMs);
    const to = workOffset(bands, dayMs, endMs);
    const scale = dayMinutes > 0 ? mpd / dayMinutes : 0;
    while (at < to && remaining > AXIS_EPS) {
      while (gapIndex < gaps.length && gaps[gapIndex].afterMinutes + gaps[gapIndex].gapMinutes <= axis + AXIS_EPS) gapIndex++;
      const gap = gaps[gapIndex];
      const inGap = gap !== undefined && gap.afterMinutes <= axis + AXIS_EPS;
      const boundary = gap ? (inGap ? gap.afterMinutes + gap.gapMinutes : gap.afterMinutes) : Infinity;
      const toBoundary = boundary - axis;
      const room = Math.min((to - at) * scale, toBoundary);
      const step = inGap ? room : Math.min(room, remaining);
      if (!(step > AXIS_EPS)) break;
      const next = at + step / scale;
      if (!inGap) {
        ranges.push({
          afterMinutes: axis, axisMinutes: step, share: step / mpd,
          minutes: Math.round(next) - Math.round(at),
          at: instantAtOffset(bands, dayMs, at), until: instantAtOffset(bands, dayMs, next),
        });
        remaining -= step;
      }
      axis = step === toBoundary ? boundary : axis + step;
      at = next;
      finish = momentAtOffset(engine, bands, dayMs, Math.round(at));
    }
    if (ranges.length > 0) days.push({
      iso: formatDate(day), ranges, dayAxisMinutes: mpd,
      minutes: ranges.reduce((sum, r) => sum + r.minutes, 0),
      share: ranges.reduce((sum, r) => sum + r.share, 0),
    });
    const next = bounded ? engine.nextWorkDayAfter(day) : addCalendarDays(day, 1);
    if (next.getTime() === dayMs) break;
    day = next;
  }
  if (spanEnd !== undefined && days.length > 0) finish = new Date(spanEnd);
  return { days, finish };
}

function measuredSpanDays(durationDays: number, gaps: readonly TaskSplitGap[], engine: CalendarEngine): number {
  if (gaps.length === 0) return durationDays;
  const workMinutes = durationDays * engine.hoursPerDay * MIN_PER_HOUR;
  return durationDays + (splitTotalSpanMinutes(gaps, workMinutes) - workMinutes) / (minutesPerWorkDay(engine.hoursPerDay));
}

function workOffset(bands: ReadonlyArray<{ start: number; end: number }>, dayMs: number, tMs: number): number {
  let offset = 0;
  for (const b of bands) {
    const from = dayMs + b.start * MS_PER_MIN;
    if (tMs <= from) break;
    offset += (Math.min(dayMs + b.end * MS_PER_MIN, tMs) - from) / MS_PER_MIN;
  }
  return offset;
}

function instantAtOffset(
  bands: ReadonlyArray<{ start: number; end: number }>,
  dayMs: number,
  offset: number,
  side: 'start' | 'end' = 'end',
): number {
  let left = Math.max(0, offset);
  for (const b of bands) {
    const len = b.end - b.start;
    if (side === 'end' ? left <= len : left < len) return dayMs + (b.start + left) * MS_PER_MIN;
    left -= len;
  }
  const last = bands[bands.length - 1];
  return dayMs + (last ? last.end : 0) * MS_PER_MIN;
}

function momentAtOffset(
  engine: CalendarEngine,
  bands: ReadonlyArray<{ start: number; end: number }>,
  dayMs: number,
  offset: number,
): Date {
  if (offset <= 0) return engine.prevWorkInstant(new Date(dayMs + bands[0].start * MS_PER_MIN));
  let left = offset;
  for (const b of bands) {
    const len = b.end - b.start;
    if (left <= len) return new Date(dayMs + (b.start + left) * MS_PER_MIN);
    left -= len;
  }
  return new Date(dayMs + bands[bands.length - 1].end * MS_PER_MIN);
}

export function hasManualPlacement(task: Pick<Task, 'manuallyScheduled'>): boolean {
  return task.manuallyScheduled === true;
}

export type PlacementTask = Pick<Task, 'time' | 'manuallyScheduled' | 'isHammock' | 'splitGaps'>;

export function placementFollowsSpan(task: PlacementTask): boolean {
  const t = task.time;
  return t.durationType === 'ELAPSEDTIME' || isPinnedComplete(t) || isPinnedInProgress(t)
    || hasManualPlacement(task) || task.isHammock === true;
}

export function taskWorkPlacement(
  task: PlacementTask,
  engine: CalendarEngine,
  options: PlacementOptions,
  start?: Date,
): WorkPlacement | null {
  const t = task.time;
  const anchor = parseInstant(t.earlyStart ?? '');
  const from = start ?? anchor;
  if (!Number.isFinite(from.getTime())) return null;
  const measure: PlacementMeasure = taskCountsInWorkdays(task, options) ? 'workdays' : 'minutes';
  if (placementFollowsSpan(task)) {
    const elapsed = t.durationType === 'ELAPSEDTIME';
    const finish = spanFinish(t.earlyFinish ?? '', engine, elapsed);
    if (!Number.isFinite(anchor.getTime()) || !Number.isFinite(finish.getTime())) return null;
    const keepsGaps = !elapsed && !isPinnedComplete(t);
    const gaps = keepsGaps && task.splitGaps ? { gaps: task.splitGaps } : {};
    const shift = from.getTime() - anchor.getTime();
    if (shift === 0 || elapsed) return { start: from, finish: new Date(finish.getTime() + shift), measure, ...gaps };
    const span = workPlacement(engine, { start: anchor, finish, measure, ...gaps });
    const amount = span.days.reduce((sum, d) => sum + (measure === 'workdays' ? d.share : d.minutes), 0);
    return { start: from, duration: amount, measure, ...gaps };
  }
  const duration = measure === 'workdays' ? t.scheduleDuration : durationMinutesOf(task, engine);
  return { start: from, duration, measure, ...(task.splitGaps ? { gaps: task.splitGaps } : {}) };
}

function spanFinish(
  value: string,
  engine: Pick<CalendarEngine, 'effectiveBandsOn' | 'typicalWorkdayBands'>,
  elapsed: boolean,
): Date {
  const parsed = parseInstant(value);
  if (!isDateOnly(value) || !Number.isFinite(parsed.getTime())) return parsed;
  if (elapsed) return addCalendarDays(parsed, 1);
  const own = engine.effectiveBandsOn(parsed);
  const bands = own.length > 0 ? own : engine.typicalWorkdayBands();
  return bands.length > 0
    ? new Date(parsed.getTime() + bands[bands.length - 1].end * MS_PER_MIN)
    : addCalendarDays(parsed, 1);
}

export interface ProgressSplit {
  done: readonly number[];
  remaining: readonly number[];
  doneShare: number;
  remainingShare: number;
}

function bookProgressPhases(
  shape: readonly number[] | null,
  days: readonly PlacementDay[],
  unitsPerDay: number,
  split: ProgressSplit,
): number[] {
  const phase = (window: readonly number[], total: number): number[] => {
    const shaped = shape ? window.map((w, i) => (days[i].share > 0 ? shape[i] * w / days[i].share : 0)) : [];
    const shapedSum = shaped.reduce((sum, u) => sum + u, 0);
    if (shapedSum > 0) return shaped.map(w => w * total / shapedSum);
    const sum = window.reduce((acc, w) => acc + w, 0);
    if (!(sum > 0)) return window.map(() => 0);
    return Math.abs(sum - total) <= 1e-9 ? [...window] : window.map(w => w * total / sum);
  };
  const done = phase(split.done, split.doneShare);
  const remaining = phase(split.remaining, split.remainingShare);
  return done.map((u, i) => (u + remaining[i]) * unitsPerDay);
}

export function assignmentPlacementLoad(
  assignment: ResourceAssignment,
  days: readonly PlacementDay[],
  mpd: number,
  contour: TaskTimephasedContour | null,
  slots: () => readonly number[],
  progress: ProgressSplit | null = null,
): number[] {
  if (contour && contour.periods.length > 0) return contourCut(days, mpd, contour).units;
  const totalShare = days.reduce((sum, d) => sum + d.share, 0);
  if (!(totalShare > 0)) return days.map(() => 0);
  const uniformShape = (): number[] => days.map(d => d.share * assignment.unitsPerDay);
  const uniform = (): number[] => (progress
    ? bookProgressPhases(null, days, assignment.unitsPerDay, progress)
    : uniformShape());
  if (!assignment.curveValues && assignment.remainingWorkMinutes === undefined
    && (!assignment.curve || assignment.curve === 'UNIFORM')) {
    return uniform();
  }
  const source = slots();
  const storedWork = assignment.remainingWorkMinutes !== undefined && Number.isFinite(assignment.remainingWorkMinutes);
  const sourceTotal = source.reduce((sum, u) => sum + u, 0);
  if (!storedWork && !(sourceTotal > 0)) return uniform();
  const scale = storedWork ? capacityFraction(days) : assignment.unitsPerDay * totalShare / sourceTotal;
  let position = 0;
  const load = days.map(d => {
    const end = position + d.share / totalShare * source.length;
    let load = 0;
    for (let i = Math.floor(position); i < Math.min(source.length, Math.ceil(end)); i++) {
      load += source[i] * Math.max(0, Math.min(end, i + 1) - Math.max(position, i));
    }
    position = end;
    return load * scale;
  });
  return storedWork || !progress ? load : bookProgressPhases(load, days, assignment.unitsPerDay, progress);
}

export function placementWork(days: readonly PlacementDay[], split: ProgressSplit | null): number[] {
  return split ? bookProgressPhases(null, days, 1, split) : days.map(d => d.share);
}
