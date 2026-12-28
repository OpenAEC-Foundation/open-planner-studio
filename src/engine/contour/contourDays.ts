import { minutesPerWorkDay } from '@/engine/scheduler/duration';
import type { ContourPhase } from './contourPhases';
import type { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { shownRemainingWorkMinutes } from '@/engine/work/shownWork';
import { remainingMinutesOf, totalMinutesOf, workRuleApplies } from '@/engine/work/workRuleApply';
import { contourWorkAtProgress, periodsWithActualWork } from './contourEngine';
import { assignmentDaily, taskLoadPlacement, type LoadProgress } from '@/engine/scheduler/ResourceLoad';
import { assignmentPlacementLoad, hasManualPlacement, type PlacementDay, type PlacementOptions } from '@/engine/scheduler/workPlacement';
import type { ResourceAssignment } from '@/types/resource';
import type { Task, TaskTimephasedContour, TimephasedContourPeriod } from '@/types/task';

interface ContourDayModel {
  days: PlacementDay[];
  isos: string[];
  shares: number[];
  actualMinutes: number[];
  remainingRates: number[];
  mpd: number;
  periods?: TimephasedContourPeriod[];
}

const SHARE_EPS = 1e-9;

function periodsForEdit(
  assignment: ResourceAssignment, contour: TaskTimephasedContour | null, planned: () => TimephasedContourPeriod[],
): TimephasedContourPeriod[] | undefined {
  const { actualWorkMinutes: actual, remainingWorkMinutes: remaining } = assignment;
  const total = (periods: TimephasedContourPeriod[]) => periods.reduce((s, p) => s + p.workMinutes, 0);
  if (!contour) {
    if (actual === 0 || (actual === undefined && remaining === undefined)) return;
    const periods = planned();
    const booked = actual ?? (total(periods) - (remaining ?? 0));
    return booked > SHARE_EPS ? periodsWithActualWork(periods, booked) : undefined;
  }
  const { periods } = contour;
  if (actual === undefined || remaining === undefined) return periods;
  if (actual > 0 && !periods.some(p => p.kind === 'actual') && Math.abs(total(periods) - remaining) < 1e-6) {
    const performed = periodsWithActualWork(planned(), actual).filter(p => p.kind === 'actual');
    const start = periods.reduce((min, p) => p.workMinutes > 0 ? Math.min(min, p.afterMinutes) : min, Infinity);
    const end = performed.reduce((max, p) => Math.max(max, p.afterMinutes + p.minutes), 0);
    if (start >= end) return [...performed, ...periods];
    if (start > 0) {
      const history = performed.filter(p => p.afterMinutes < start)
        .map(p => ({ ...p, minutes: Math.min(p.minutes, start - p.afterMinutes) }));
      const done = total(history);
      if (done > 0) return [...history.map(p => ({ ...p, workMinutes: p.workMinutes * actual / done })), ...periods];
    }
  }
  const work = total(periods);
  if (!(work > 0)) return actual + remaining > 0 ? periodsWithActualWork(planned(), actual) : periods;
  const factor = (actual + remaining) / work;
  const balanced = Math.abs(work - actual - remaining) < 1e-6
    ? periods : periods.map(p => ({ ...p, workMinutes: p.workMinutes * factor }));
  return periodsWithActualWork(balanced, actual);
}

export function contourDayModel(
  task: Task,
  assignment: ResourceAssignment,
  contour: TaskTimephasedContour | null,
  engine: CalendarEngine,
  options: PlacementOptions,
  progress?: LoadProgress,
): ContourDayModel {
  const mpd = minutesPerWorkDay(engine.hoursPerDay);
  const placed = taskLoadPlacement(task, engine, options);
  const days = placed?.days ?? [];
  const source = assignment;
  if (task.time.completion > 0 && assignment.actualWorkMinutes === undefined
    && assignment.remainingWorkMinutes === undefined && workRuleApplies(task) && !hasManualPlacement(task)) {
    const duration = task.time.completion === 1 && !contour && days.length > 0
      ? days.reduce((sum, d) => sum + d.share * mpd, 0)
      : totalMinutesOf(task, engine);
    const remaining = remainingMinutesOf(task, engine);
    const work = contour
      ? contourWorkAtProgress(contour.periods, remaining, duration)
      : { actualWorkMinutes: Math.max(0, duration - remaining) * assignment.unitsPerDay, remainingWorkMinutes: remaining * assignment.unitsPerDay };
    assignment = { ...assignment, ...work };
  }
  const shares = days.map(d => d.share);
  let planned: number[] | undefined;
  const load = () => {
    if (planned) return planned;
    const plannedAssignment = source.actualWorkMinutes && source.remainingWorkMinutes === undefined
      ? { ...source, remainingWorkMinutes: shownRemainingWorkMinutes(task, source, undefined, engine.hoursPerDay) }
      : source;
    const daily = assignmentDaily(task, plannedAssignment, engine, null, placed, progress);
    const byIso = new Map(daily.isos.map((iso, i) => [iso, daily.units[i]]));
    planned = days.map(d => byIso.get(d.iso) ?? 0);
    if (source !== assignment && assignment.actualWorkMinutes !== undefined && assignment.remainingWorkMinutes !== undefined) {
      const loaded = planned.reduce((sum, u) => sum + u * mpd, 0);
      const total = assignment.actualWorkMinutes + assignment.remainingWorkMinutes;
      if (loaded > 0 && Math.abs(loaded - total) > 1e-6) planned = planned.map(u => u * total / loaded);
    }
    return planned;
  };
  const ratesOf = (units: number[]) => units.map((u, i) => shares[i] > SHARE_EPS ? Number((u / shares[i]).toPrecision(12)) : 0);
  const periods = periodsForEdit(assignment, contour, () => contourPeriodsFromRates(undefined, ratesOf(load()), days, mpd));
  const loadOf = (kind: TimephasedContourPeriod['kind']) => {
    const selected = periods?.filter(p => p.kind === kind);
    return selected?.length ? assignmentPlacementLoad(assignment, days, mpd, { resourceUid: null, periods: selected }, () => [])
      : days.map(() => 0);
  };
  const actualLoad = loadOf('actual');
  const remainingLoad = periods ? loadOf('remaining') : load();
  return {
    days, periods,
    isos: days.map(d => d.iso),
    shares,
    actualMinutes: actualLoad.map(u => u * mpd),
    remainingRates: ratesOf(remainingLoad),
    mpd,
  };
}

export function remainingMinutesOfRates(rates: readonly number[], shares: readonly number[], mpd: number): number {
  let sum = 0;
  for (let i = 0; i < rates.length; i++) {
    const rate = rates[i];
    if (Number.isFinite(rate) && rate > 0) sum += rate * (shares[i] ?? 0) * mpd;
  }
  return sum;
}

export function ratesFromShapeWork(work: readonly number[], shares: readonly number[], totalMinutes: number, mpd: number): number[] {
  const weighted = remainingMinutesOfRates(work.map(w => w / mpd), shares, mpd);
  if (!(weighted > 0)) return work.map(() => 0);
  const scale = totalMinutes / weighted;
  return work.map((w, i) => (shares[i] > 0 && Number.isFinite(w) && w > 0 ? (w / mpd) * scale : 0));
}

interface Span {
  afterMinutes: number;
  minutes: number;
}

function outside(spans: Span[]) {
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
      if (ranges[i].from > from + SHARE_EPS) parts.push({ afterMinutes: from, minutes: ranges[i].from - from });
      from = ranges[i].to;
    }
    if (from + SHARE_EPS < end) parts.push({ afterMinutes: from, minutes: end - from });
    return parts;
  };
}

type EditDay = Pick<PlacementDay, 'share' | 'residueMinutes'> & {
  axisEnd?: number;
  freeFraction?: number;
  ranges: Pick<PlacementDay['ranges'][number], 'afterMinutes' | 'axisMinutes' | 'share'>[];
};

function endOfDay(day: EditDay): number {
  const last = day.ranges[day.ranges.length - 1];
  return day.axisEnd ?? (last ? last.afterMinutes + last.axisMinutes : 0);
}

export function unbookedDays({ days, periods, remainingRates }: ContourDayModel): EditDay[] {
  const booked = periods?.filter(p => p.kind === 'actual' && p.workMinutes > 0);
  if (!periods || !booked?.length) return days;
  const free = outside(booked);
  return days.map((d, i) => {
    const axisEnd = endOfDay(d);
    const ranges = d.ranges.flatMap(r => free(r.afterMinutes, r.axisMinutes).map(p => ({
      afterMinutes: p.afterMinutes, axisMinutes: p.minutes, share: r.share * (p.minutes / r.axisMinutes),
    })));
    if (!ranges.length && remainingRates[i] > 0 && i === days.length - 1) {
      const tail = periods.reduce((max, p) => Math.max(max, p.afterMinutes + p.minutes), axisEnd);
      for (const p of free(axisEnd, tail - axisEnd)) {
        ranges.push({ afterMinutes: p.afterMinutes, axisMinutes: p.minutes, share: p.minutes });
      }
    }
    const available = ranges.reduce((sum, r) => sum + r.share, 0);
    if (!(available > SHARE_EPS)) return remainingRates[i] > 0 ? d : { axisEnd, ranges: [], share: 0 };
    for (const r of ranges) r.share *= d.share / available;
    return { axisEnd, ranges, share: d.share, freeFraction: Math.min(1, available / d.share), residueMinutes: d.residueMinutes };
  });
}

function retainedPeriods(
  periods: readonly TimephasedContourPeriod[], days: readonly EditDay[], changed: readonly boolean[],
): TimephasedContourPeriod[] {
  const replaced: Span[] = [];
  let start = 0;
  days.forEach((day, i) => {
    const end = i === days.length - 1 ? Infinity : Math.max(start, endOfDay(day));
    if (changed[i]) replaced.push({ afterMinutes: start, minutes: end - start });
    start = end;
  });
  const keep = outside(replaced);
  return periods.flatMap(p => {
    if (p.kind === 'actual') return [];
    return keep(p.afterMinutes, p.minutes).map(span => span.minutes === p.minutes ? p : {
      ...p, ...span, workMinutes: p.workMinutes * span.minutes / p.minutes,
    });
  });
}

export function contourPeriodsFromRates(
  existing: readonly TimephasedContourPeriod[] | undefined,
  rates: readonly number[],
  days: readonly EditDay[],
  mpd: number,
  initial?: readonly ContourPhase[],
): TimephasedContourPeriod[] {
  const actual = (existing ?? []).filter(p => p.kind === 'actual');
  const changed = days.map(() => !initial);
  let start = 0;
  for (const phase of initial ?? []) {
    const end = start + phase.days;
    for (let i = start; i < end; i++) {
      if (days[i].share > 0 && (rates[i] ?? 0) !== phase.unitsPerDay) {
        changed.fill(true, start, end);
        break;
      }
    }
    start = end;
  }
  const remaining = existing && initial ? retainedPeriods(existing, days, changed) : [];
  let lastRate = 0;
  days.forEach((d, i) => {
    if (!changed[i]) return;
    const rate = Number.isFinite(rates[i]) && rates[i] > 0 ? rates[i] : 0;
    const residue = d.residueMinutes ?? 0;
    const residueRate = d.share > 0 ? rate : lastRate;
    let open: { afterMinutes: number; minutes: number; share: number; residue: number } | null = null;
    const close = () => {
      if (open) {
        const work = rate * open.share * mpd;
        remaining.push({
          afterMinutes: open.afterMinutes, minutes: open.minutes,
          workMinutes: open.residue > 0 ? work + residueRate * open.residue : work, kind: 'remaining',
        });
      }
      open = null;
    };
    for (const r of d.ranges) {
      if (!(r.axisMinutes > 0)) continue;
      if (open && Math.abs(open.afterMinutes + open.minutes - r.afterMinutes) < 1e-9) {
        open.minutes += r.axisMinutes;
        open.share += r.share;
      } else {
        close();
        open = { afterMinutes: r.afterMinutes, minutes: r.axisMinutes, share: r.share, residue: 0 };
      }
    }
    if (residue > 0 && residueRate > 0) {
      const from = Math.max(...d.ranges.map(r => r.afterMinutes + r.axisMinutes));
      if (open && Math.abs(open.afterMinutes + open.minutes - from) < 1e-9) {
        open.minutes += residue;
        open.residue = residue;
      } else {
        close();
        open = { afterMinutes: from, minutes: residue, share: 0, residue };
      }
    }
    close();
    if (d.share > 0) lastRate = rate;
  });
  if (existing && initial) remaining.sort((a, b) => a.afterMinutes - b.afterMinutes);
  return [...actual, ...remaining];
}
