import type { DurationType, Task, TaskSplitGap, TaskTimephasedContour, TimephasedContourPeriod, MspTaskType } from '@/types/task';
import type { ResourceAssignment, ResourceCurve } from '@/types/resource';
import { splitDayPattern } from '@/engine/scheduler/splitWalk';
import { splitTotalSpanMinutes } from '@/engine/scheduler/duration';
import { isFiniteNumber } from '@/utils/guards';

export type ContourShape =
  | 'FLAT' | 'BACK_LOADED' | 'FRONT_LOADED' | 'DOUBLE_PEAK' | 'EARLY_PEAK' | 'LATE_PEAK' | 'BELL' | 'TURTLE';

// Bron van de tabel: MPXJ `org.mpxj.WorkContour` (LGPL-2.1, github.com/joniles/mpxj).
export const CONTOUR_SHAPE_VALUES: Record<ContourShape, readonly number[]> = {
  FLAT: [0, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5],
  BACK_LOADED: [0, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 6.5, 6.5, 6.5, 6.5, 6.5, 6.5, 6.5, 6.5, 6.5, 6.5],
  FRONT_LOADED: [0, 6.5, 6.5, 6.5, 6.5, 6.5, 6.5, 6.5, 6.5, 6.5, 6.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5, 3.5],
  DOUBLE_PEAK: [0, 1.3, 2.5, 3.8, 5.1, 7.6, 10.1, 7.6, 5.1, 3.8, 2.5, 2.5, 2.5, 3.8, 5.1, 7.6, 10.1, 7.6, 5.1, 3.8, 2.5],
  EARLY_PEAK: [0, 1.2, 2.5, 3.8, 5, 7.5, 10.1, 10.1, 10.1, 8.8, 7.5, 6.3, 5.0, 5.0, 5.0, 3.8, 2.5, 2.0, 1.5, 1.3, 1.0],
  LATE_PEAK: [0, 1.0, 1.3, 1.5, 2.0, 2.5, 3.8, 5.0, 5.0, 5.0, 6.3, 7.5, 8.8, 10.1, 10.1, 10.1, 7.5, 5, 3.8, 2.5, 1.2],
  BELL: [0, 0.5, 0.5, 1.5, 1.5, 4.0, 4.0, 7.5, 7.5, 11.5, 11.5, 11.5, 11.5, 7.5, 7.5, 4, 4, 1.5, 1.5, 0.5, 0.5],
  TURTLE: [0, 1.0, 1.0, 3.5, 3.5, 5.5, 5.5, 7.5, 7.5, 7.5, 7.5, 7.5, 7.5, 7.5, 7.5, 5.5, 5.5, 3.5, 3.5, 1.0, 1.0],
};

export const MSPDI_WORKCONTOUR_CONTOURED = 8;

export const CURVE_TO_SHAPE: Record<ResourceCurve, ContourShape> = {
  UNIFORM: 'FLAT', FRONT_LOADED: 'FRONT_LOADED', BACK_LOADED: 'BACK_LOADED', BELL: 'BELL',
  EARLY_PEAK: 'EARLY_PEAK', LATE_PEAK: 'LATE_PEAK', DOUBLE_PEAK: 'DOUBLE_PEAK', TURTLE: 'TURTLE',
};

export const SHAPE_TO_CURVE: Record<ContourShape, ResourceCurve> = {
  FLAT: 'UNIFORM', FRONT_LOADED: 'FRONT_LOADED', BACK_LOADED: 'BACK_LOADED', BELL: 'BELL',
  EARLY_PEAK: 'EARLY_PEAK', LATE_PEAK: 'LATE_PEAK', DOUBLE_PEAK: 'DOUBLE_PEAK', TURTLE: 'TURTLE',
};

export const CURVE_VALUE_COUNT = 21;

export function normalizeCurveValues(values: unknown): number[] | null {
  if (!Array.isArray(values) || values.length !== CURVE_VALUE_COUNT) return null;
  const out: number[] = [];
  for (const v of values) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return null;
    out.push(v);
  }
  out[0] = 0;
  const sum = out.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return null;
  return out;
}

export function isFlatCurveValues(values: readonly number[]): boolean {
  if (values.length !== CURVE_VALUE_COUNT || values[0] !== 0) return false;
  const first = values[1];
  for (let i = 2; i < values.length; i++) if (values[i] !== first) return false;
  return true;
}

export function matchCurveValues(values: readonly number[]): ResourceCurve | undefined {
  const shape = matchContourShape(values);
  return shape && SHAPE_TO_CURVE[shape];
}

export function matchContourShape(values: readonly number[]): ContourShape | undefined {
  if (values.length !== CURVE_VALUE_COUNT) return undefined;
  if (isFlatCurveValues(values)) return 'FLAT';
  for (const shape of Object.keys(CONTOUR_SHAPE_VALUES) as ContourShape[]) {
    const table = CONTOUR_SHAPE_VALUES[shape];
    let same = true;
    for (let i = 0; i < CURVE_VALUE_COUNT; i++) {
      if (Math.abs(table[i] - values[i]) > 1e-6) { same = false; break; }
    }
    if (same) return shape;
  }
  return undefined;
}

export function slotWeightsFromValues(values: readonly number[], slotCount: number): number[] {
  if (!(slotCount > 0)) return [];
  const n = Math.ceil(slotCount);
  const density = values.slice(1, CURVE_VALUE_COUNT);
  const total = density.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return new Array<number>(n).fill(1 / n);
  const weights: number[] = [];
  const sliceWidth = 1 / density.length;
  for (let k = 0; k < n; k++) {
    const lo = k / n;
    const hi = (k + 1) / n;
    let acc = 0;
    for (let s = 0; s < density.length; s++) {
      const sLo = s * sliceWidth;
      const sHi = (s + 1) * sliceWidth;
      const overlap = Math.min(hi, sHi) - Math.max(lo, sLo);
      if (overlap > 0) acc += density[s] * (overlap / sliceWidth);
    }
    weights.push(acc / total);
  }
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum > 0 && Math.abs(sum - 1) > 1e-12) {
    const last = weights.length - 1;
    weights[last] += 1 - sum;
  }
  return weights;
}

function usablePeriod(p: TimephasedContourPeriod): boolean {
  return Number.isFinite(p.afterMinutes) && Number.isFinite(p.minutes) && Number.isFinite(p.workMinutes)
    && p.afterMinutes >= 0 && p.minutes > 0 && p.workMinutes >= 0;
}

function usablePeriods(periods: readonly TimephasedContourPeriod[]): TimephasedContourPeriod[] {
  return periods.filter(usablePeriod);
}

export function periodsSpanMinutes(periods: readonly TimephasedContourPeriod[]): number {
  let end = 0;
  for (const p of usablePeriods(periods)) end = Math.max(end, p.afterMinutes + p.minutes);
  return end;
}

export function periodsToSlotWork(
  periods: readonly TimephasedContourPeriod[],
  slotMinutes: number,
  minSlots = 0,
): number[] {
  const mpd = Math.max(1, slotMinutes);
  const usable = usablePeriods(periods);
  const span = periodsSpanMinutes(usable);
  const slotCount = Math.max(Math.ceil(span / mpd - 1e-9), Math.max(0, Math.ceil(minSlots)));
  const out = new Array<number>(slotCount).fill(0);
  for (const p of usable) {
    if (p.workMinutes <= 0) continue;
    const start = p.afterMinutes;
    const end = p.afterMinutes + p.minutes;
    const first = Math.floor(start / mpd);
    const last = Math.min(slotCount - 1, Math.ceil(end / mpd) - 1);
    for (let k = first; k <= last; k++) {
      const overlap = Math.min(end, (k + 1) * mpd) - Math.max(start, k * mpd);
      if (overlap > 0) out[k] += p.workMinutes * (overlap / p.minutes);
    }
  }
  return out;
}

export function periodsToWorkDaySlots(
  periods: readonly TimephasedContourPeriod[],
  gaps: readonly TaskSplitGap[] | undefined,
  slotMinutes: number,
  minSlots = 0,
): number[] {
  const raw = periodsToSlotWork(periods, slotMinutes, 0);
  if (!gaps || gaps.length === 0) {
    while (raw.length < minSlots) raw.push(0);
    return raw;
  }
  const blocks = splitDayPattern([...gaps], slotMinutes, raw.length);
  const out: number[] = [];
  let pos = 0;
  let carry = 0;
  for (const b of blocks) {
    for (let i = 0; i < b.work && pos < raw.length; i++, pos++) {
      out.push(raw[pos] + carry);
      carry = 0;
    }
    for (let i = 0; i < b.gap && pos < raw.length; i++, pos++) carry += raw[pos];
  }
  for (; pos < raw.length; pos++) { out.push(raw[pos] + carry); carry = 0; }
  if (carry > 0) {
    if (out.length > 0) out[out.length - 1] += carry; else out.push(carry);
  }
  while (out.length < minSlots) out.push(0);
  return out;
}

export function matchContoursToAssignments(
  contours: readonly TaskTimephasedContour[] | undefined,
  assignments: readonly ResourceAssignment[],
): Map<string, TaskTimephasedContour> {
  const out = new Map<string, TaskTimephasedContour>();
  if (!contours || contours.length === 0 || assignments.length === 0) return out;
  const used = new Set<number>();
  for (const a of assignments) {
    const idx = contours.findIndex((c, i) => !used.has(i) && c.resourceId !== undefined && c.resourceId === a.resourceId);
    if (idx >= 0) { used.add(idx); out.set(a.id, contours[idx]); }
  }
  if (out.size === 0 && contours.length === 1 && assignments.length === 1 && contours[0].resourceId === undefined) {
    out.set(assignments[0].id, contours[0]);
  }
  return out;
}

export function contourIndexForAssignment(
  contours: readonly TaskTimephasedContour[] | undefined,
  siblings: readonly ResourceAssignment[],
  assignmentId: string,
): number {
  if (!contours || contours.length === 0) return -1;
  const matched = matchContoursToAssignments(contours, siblings).get(assignmentId);
  return matched ? contours.indexOf(matched) : -1;
}

export function contourWorkAtProgress(
  periods: readonly TimephasedContourPeriod[], remaining: number, duration: number, recordedActual?: number,
): { actualWorkMinutes?: number; remainingWorkMinutes: number } {
  let actual: number | undefined;
  let rest = 0;
  let fromStart = false;
  for (const p of periods) {
    if (p.kind === 'actual') actual = (actual ?? 0) + p.workMinutes;
    else rest += p.workMinutes;
    if (p.afterMinutes === 0) fromStart = true;
  }
  if (actual === undefined && recordedActual === undefined && fromStart && duration > 0 && remaining < duration) {
    actual = rest * (1 - remaining / duration);
    rest -= actual;
  }
  return { actualWorkMinutes: recordedActual ?? actual, remainingWorkMinutes: rest };
}

export function periodsWithActualWork(
  periods: TimephasedContourPeriod[], booked: number,
): TimephasedContourPeriod[] {
  const done = periods.reduce((s, p) => s + (p.kind === 'actual' ? p.workMinutes : 0), 0);
  if (Math.abs(done - booked) < 1e-6) return periods;
  const ordered = [...periods].sort((a, b) => Number(b.kind === 'actual') - Number(a.kind === 'actual')
    || a.afterMinutes - b.afterMinutes);
  const out: TimephasedContourPeriod[] = [];
  let left = booked;
  for (const p of ordered) {
    if (left <= 1e-6) out.push(p.kind === 'remaining' ? p : { ...p, kind: 'remaining' });
    else if (p.workMinutes <= left + 1e-6) {
      out.push(p.kind === 'actual' ? p : { ...p, kind: 'actual' });
      left -= p.workMinutes;
    } else {
      const elapsed = p.minutes * (left / p.workMinutes);
      out.push({ ...p, kind: 'actual', minutes: elapsed, workMinutes: left });
      out.push({
        afterMinutes: p.afterMinutes + elapsed, minutes: p.minutes - elapsed,
        workMinutes: p.workMinutes - left, kind: 'remaining',
      });
      left = 0;
    }
  }
  return out;
}

export interface Span {
  afterMinutes: number;
  minutes: number;
}

export function unoccupiedSpans(spans: Span[]) {
  const ranges: { from: number; to: number }[] = [];
  for (const p of spans.sort((a, b) => a.afterMinutes - b.afterMinutes)) {
    const last = ranges[ranges.length - 1];
    const to = p.afterMinutes + p.minutes;
    if (last && last.to >= p.afterMinutes) last.to = Math.max(last.to, to);
    else ranges.push({ from: p.afterMinutes, to });
  }
  return (from: number, minutes: number): Span[] => {
    const end = from + minutes;
    let lo = 0;
    let hi = ranges.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (ranges[mid].to <= from) lo = mid + 1;
      else hi = mid;
    }
    const parts: Span[] = [];
    for (let i = lo; i < ranges.length && ranges[i].from < end; i++) {
      if (ranges[i].from > from + 1e-9) parts.push({ afterMinutes: from, minutes: ranges[i].from - from });
      from = ranges[i].to;
    }
    if (from + 1e-9 < end) parts.push({ afterMinutes: from, minutes: end - from });
    return parts;
  };
}

function workInSpans(
  spans: readonly Span[], work: number, kind: TimephasedContourPeriod['kind'],
): TimephasedContourPeriod[] {
  const duration = spans.reduce((s, p) => s + p.minutes, 0);
  return spans.map(p => ({ ...p, kind, workMinutes: work * p.minutes / duration }));
}

function gapsOf(task: Pick<Task, 'splitGaps'>): Span[] {
  return (task.splitGaps ?? []).map(g => ({ afterMinutes: g.afterMinutes, minutes: g.gapMinutes }));
}

export function combinedContourMinutes(
  assignment: ResourceAssignment, contour: TaskTimephasedContour | null | undefined,
): number | undefined {
  const { actualWorkMinutes: actual, remainingWorkMinutes: remaining } = assignment;
  if (!actual || remaining === undefined || assignment.plannedWorkMinutes === undefined || !contour) return;
  let total = 0;
  for (const p of contour.periods) {
    if (p.kind === 'actual') return;
    total += p.workMinutes;
  }
  return Math.abs(total - actual - remaining) < 1e-6 ? total : undefined;
}

export function contourForLoad(
  task: Pick<Task, 'splitGaps'>, assignment: ResourceAssignment, contour: TaskTimephasedContour,
): TaskTimephasedContour {
  const actual = assignment.actualWorkMinutes;
  if (actual === undefined || !(actual > 0) || !contour.periods.length) return contour;
  let work = 0;
  let start = Infinity;
  for (const p of contour.periods) {
    if (p.kind === 'actual') return contour;
    work += p.workMinutes;
    if (p.workMinutes > 0) start = Math.min(start, p.afterMinutes);
  }
  const remaining = assignment.remainingWorkMinutes ?? work;
  if (!(work > 0) || Math.abs(work - actual - remaining) < 1e-6) return contour;
  if (start > 0) {
    const history = unoccupiedSpans(gapsOf(task))(0, start);
    if (history.length) {
      const rest = contour.periods.filter(p => p.afterMinutes >= start);
      const factor = remaining / work;
      return { ...contour, periods: [
        ...workInSpans(history, actual, 'actual'),
        ...rest.map(p => ({ ...p, workMinutes: p.workMinutes * factor })),
      ] };
    }
  }
  const factor = (actual + remaining) / work;
  const combined = contour.periods.map(p => ({ ...p, workMinutes: p.workMinutes * factor }));
  return { ...contour, periods: periodsWithActualWork(combined, actual) };
}

export function periodsWithRemainingWork(
  periods: TimephasedContourPeriod[], work: number, task: Pick<Task, 'time' | 'splitGaps'>, hoursPerDay: number,
): TimephasedContourPeriod[] {
  const remaining = periods.reduce((s, p) => s + (p.kind === 'remaining' ? p.workMinutes : 0), 0);
  if (Math.abs(remaining - work) < 1e-6) return periods;
  if (remaining > 0) {
    const factor = work / remaining;
    return periods.map(p => p.kind === 'actual' ? p : { ...p, workMinutes: p.workMinutes * factor });
  }
  const actual = periods.filter(p => p.kind === 'actual');
  const free = unoccupiedSpans([...actual, ...gapsOf(task)]);
  let spans = periods.flatMap(p => p.kind === 'remaining' ? free(p.afterMinutes, p.minutes) : []);
  if (!spans.length) {
    const end = splitTotalSpanMinutes(task.splitGaps, taskAxisMinutes(task.time, hoursPerDay));
    spans = free(0, end);
  }
  if (!spans.length) spans.push({ afterMinutes: periodsSpanMinutes(actual), minutes: work });
  return [...actual, ...workInSpans(spans, work, 'remaining')];
}

function remainingAxis(actual: readonly Span[], splitGaps: TaskSplitGap[] | undefined) {
  const blocked = [...actual, ...gapsOf({ splitGaps })].sort((a, b) => a.afterMinutes - b.afterMinutes);
  const available: { start: number; end: number; offset: number }[] = [];
  let start = 0;
  let offset = 0;
  for (const p of blocked) {
    const end = p.afterMinutes - offset;
    if (end > start + AXIS_EPS) {
      available.push({ start, end, offset });
      start = end;
    }
    offset += p.minutes;
  }
  available.push({ start, end: Infinity, offset });
  return available;
}

export const AXIS_EPS = 1e-9;

type WorkSpan = Span & { workMinutes: number };

export function disjointWorkSpans(rows: WorkSpan[]): WorkSpan[] {
  const beforeNext = (p: WorkSpan, i: number) => !i || rows[i - 1].afterMinutes + rows[i - 1].minutes <= p.afterMinutes + AXIS_EPS;
  if (rows.every(beforeNext)) return rows;
  rows.sort((a, b) => a.afterMinutes - b.afterMinutes);
  if (rows.every(beforeNext)) return rows;

  const changes = rows.flatMap(p => [
    { at: p.afterMinutes, rate: p.workMinutes / p.minutes, count: 1 },
    { at: p.afterMinutes + p.minutes, rate: -p.workMinutes / p.minutes, count: -1 },
  ]).sort((a, b) => a.at - b.at || a.count - b.count);
  const runs: WorkSpan[] = [];
  let rate = 0;
  let active = 0;
  let start = 0;
  for (const change of changes) {
    const minutes = change.at - start;
    if (active && minutes > 0) runs.push({ afterMinutes: start, minutes, workMinutes: Math.max(0, rate * minutes) });
    active += change.count;
    rate = active ? rate + change.rate : 0;
    start = change.at;
  }
  return runs;
}

function followsBookings(intervals: ReturnType<typeof remainingIntervals>, minutes: number, resizing: boolean): boolean {
  let end = 0;
  for (const row of intervals) {
    if (!row.work) continue;
    if (!resizing && Math.abs(row.from - end) > AXIS_EPS) return false;
    if (Math.abs(row.to - row.from - row.minutes) > AXIS_EPS) return false;
    end = row.to;
  }
  return end <= minutes + AXIS_EPS;
}

function bookedDuringPauses(
  booked: Span[], remaining: TimephasedContourPeriod[], previous: TaskSplitGap[] | undefined,
): boolean {
  if (!previous?.length || remaining[0]?.workMinutes !== 0) return false;
  const first = remaining.find(p => p.workMinutes > 0);
  const last = booked[booked.length - 1];
  if (!first || Math.abs(first.afterMinutes - last.afterMinutes - last.minutes) > AXIS_EPS) return false;
  const active = unoccupiedSpans(gapsOf({ splitGaps: previous }));
  return booked.every(p => !active(p.afterMinutes, p.minutes).length);
}

function remainingIntervals(
  remaining: TimephasedContourPeriod[], axis: ReturnType<typeof remainingAxis>,
) {
  const intervals: { from: number; to: number; work: number; minutes: number; source?: TimephasedContourPeriod }[] = [];
  let i = 0;
  const spans = disjointWorkSpans(remaining);
  for (let k = 0; k < spans.length; k++) {
    const p = spans[k];
    const end = p.afterMinutes + p.minutes;
    let at = p.afterMinutes;
    while (axis[i].end + axis[i].offset <= at + AXIS_EPS) i++;
    for (let j = i; at < end; j++) {
      const { start, end: limit, offset } = axis[j];
      const stop = end <= limit + offset + AXIS_EPS ? end : limit + offset;
      const from = Math.max(start, at - offset);
      const to = Math.max(from, stop - offset);
      const work = p.workMinutes * ((stop - at) / p.minutes);
      if (to > from || work > 0) intervals.push({ from, to, work, minutes: stop - at, source: spans === remaining ? remaining[k] : undefined });
      at = stop;
    }
  }
  return intervals;
}

export function periodsOnEditedSplits(
  periods: readonly TimephasedContourPeriod[], previous: TaskSplitGap[] | undefined, gaps: TaskSplitGap[] | undefined,
  oldWorkMinutes: number, newWorkMinutes: number, keepWork: boolean,
): TimephasedContourPeriod[] {
  if (!previous?.length && !gaps?.length) {
    return rescaleContourForDuration(periods, oldWorkMinutes, newWorkMinutes, keepWork ? 'FIXED_WORK' : undefined);
  }
  const actual = periods.filter(p => p.kind === 'actual');
  const remaining = periods.filter(p => p.kind === 'remaining' && usablePeriod(p));
  let occupied = disjointWorkSpans(actual.filter(p => p.workMinutes > 0 && usablePeriod(p)));
  let bookedMinutes = occupied.reduce((sum, p) => sum + p.minutes, 0);
  let intervals = remainingIntervals(remaining, remainingAxis(occupied, previous));
  if (bookedMinutes && !followsBookings(intervals, oldWorkMinutes - bookedMinutes, oldWorkMinutes !== newWorkMinutes)) {
    intervals = remainingIntervals(remaining, remainingAxis([], previous));
    if (!bookedDuringPauses(occupied, remaining, previous)) {
      occupied = [];
      bookedMinutes = 0;
    }
  }
  if (!intervals.length) return [...periods];
  const factor = remainingScale(bookedMinutes, oldWorkMinutes, newWorkMinutes);
  const axis = remainingAxis(occupied, gaps);
  const result = [...actual];
  let band = 0;
  for (let i = 0; i < intervals.length; i++) {
    const row = intervals[i];
    const next = intervals[i + 1];
    if (row.from === row.to) {
      if (next && next.from <= row.from + AXIS_EPS) {
        next.work += row.work;
        continue;
      }
      row.to = Math.min(next?.from ?? Infinity, row.from + row.minutes);
    }
    const rate = row.work / (row.to - row.from);
    const retainsSpread = result.length > 0 || i + 2 < intervals.length;
    if (retainsSpread && gaps?.length && next && Math.abs(next.from - row.to) < AXIS_EPS
      && Math.abs(next.work / (next.to - next.from) - rate) <= rate * 1e-12) {
      next.from = row.from;
      next.work += row.work;
      continue;
    }
    const start = row.from * factor;
    const end = row.to * factor;
    const work = keepWork ? row.work : row.work * factor;
    let at = start;
    while (axis[band].end <= at + AXIS_EPS) band++;
    for (let j = band; at < end; j++) {
      const { end: limit, offset } = axis[j];
      const stop = end <= limit + AXIS_EPS ? end : limit;
      const minutes = stop - at;
      const afterMinutes = at + offset;
      const workMinutes = work * (minutes / (end - start));
      const p = row.source;
      result.push(p?.afterMinutes === afterMinutes && p.minutes === minutes && p.workMinutes === workMinutes
        ? p : { afterMinutes, minutes, workMinutes, kind: 'remaining' });
      at = stop;
    }
  }
  return result;
}

export function rescaleContourForDuration(
  periods: readonly TimephasedContourPeriod[],
  oldWorkMinutes: number,
  newWorkMinutes: number,
  taskType?: MspTaskType,
): TimephasedContourPeriod[] {
  const factorInfo = rescaleFactor(periods, oldWorkMinutes, newWorkMinutes);
  if (!factorInfo) return periods.map((p) => ({ ...p }));
  const { anchor, factor } = factorInfo;
  const keepWork = taskType === 'FIXED_WORK';
  return periods.map((p) => {
    if (p.kind === 'actual' || !Number.isFinite(p.afterMinutes) || !Number.isFinite(p.minutes)) return { ...p };
    const start = Math.max(anchor, p.afterMinutes);
    const newAfter = anchor + (start - anchor) * factor;
    const newMinutes = p.minutes * factor;
    return {
      afterMinutes: newAfter,
      minutes: newMinutes,
      workMinutes: keepWork ? p.workMinutes : p.workMinutes * factor,
      kind: p.kind,
    };
  });
}

export function rescaleSplitGaps(
  gaps: readonly TaskSplitGap[] | undefined,
  periods: readonly TimephasedContourPeriod[],
  oldWorkMinutes: number,
  newWorkMinutes: number,
  unitMinutes?: number,
): TaskSplitGap[] | undefined {
  if (!gaps || gaps.length === 0) return gaps ? [...gaps] : gaps;
  const factorInfo = rescaleFactor(periods, oldWorkMinutes, newWorkMinutes);
  if (!factorInfo) return gaps.map((g) => ({ ...g }));
  const { anchor, factor } = factorInfo;
  const unit = unitMinutes !== undefined && unitMinutes > 0 ? unitMinutes : 0;
  return gaps.map((g) => {
    if (g.source === 'leveling' || !Number.isFinite(g.afterMinutes) || !Number.isFinite(g.gapMinutes)) return { ...g };
    if (g.afterMinutes < anchor) return { ...g };
    const after = anchor + (g.afterMinutes - anchor) * factor;
    const gapMinutes = g.gapMinutes * factor;
    if (g.source === 'user' && unit > 0) {
      return {
        ...g,
        afterMinutes: Math.round(after / unit) * unit,
        gapMinutes: Math.max(unit, Math.round(gapMinutes / unit) * unit),
      };
    }
    return { ...g, afterMinutes: after, gapMinutes };
  });
}

export function rescaleFactor(
  periods: readonly TimephasedContourPeriod[],
  oldWorkMinutes: number,
  newWorkMinutes: number,
): { anchor: number; factor: number } | null {
  if (!Number.isFinite(oldWorkMinutes) || !Number.isFinite(newWorkMinutes) || newWorkMinutes <= 0) return null;
  let anchor = 0;
  let actualWork = 0;
  for (const p of usablePeriods(periods)) {
    if (p.kind !== 'actual') continue;
    anchor = Math.max(anchor, p.afterMinutes + p.minutes);
    if (p.workMinutes > 0) actualWork += p.minutes;
  }
  const factor = remainingScale(actualWork, oldWorkMinutes, newWorkMinutes);
  return factor === 1 ? null : { anchor, factor };
}

function remainingScale(actualWork: number, oldWorkMinutes: number, newWorkMinutes: number): number {
  const oldRest = oldWorkMinutes - actualWork;
  const newRest = newWorkMinutes - actualWork;
  if (!(oldRest > 0) || !(newRest > 0)) return 1;
  const factor = newRest / oldRest;
  return Number.isFinite(factor) && factor > 0 && Math.abs(factor - 1) >= 1e-12 ? factor : 1;
}

export function taskWorkMinutes(
  time: { durationUnit?: 'days' | 'hours'; durationMinutes?: number; scheduleDuration: number },
  hoursPerDay: number,
): number {
  if (time.durationUnit === 'hours' && isFiniteNumber(time.durationMinutes)) {
    return Math.max(0, time.durationMinutes);
  }
  return Math.max(0, time.scheduleDuration) * Math.max(0, hoursPerDay) * 60;
}

export function taskAxisMinutes(
  time: { durationType?: DurationType; durationUnit?: 'days' | 'hours'; durationMinutes?: number; scheduleDuration: number },
  hoursPerDay: number,
): number {
  if (time.durationType !== 'ELAPSEDTIME') return taskWorkMinutes(time, hoursPerDay);
  const clockDays = time.durationUnit === 'hours' && isFiniteNumber(time.durationMinutes)
    ? time.durationMinutes / 1440
    : time.scheduleDuration;
  return Math.max(0, clockDays) * Math.max(0, hoursPerDay) * 60;
}
