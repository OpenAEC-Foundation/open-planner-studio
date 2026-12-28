import { minutesPerWorkDay } from '@/engine/scheduler/duration';
import type { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { shownRemainingWorkMinutes } from '@/engine/work/shownWork';
import { assignmentLoadOnPlacement, taskLoadPlacement } from '@/engine/scheduler/ResourceLoad';
import { assignmentPlacementLoad, type PlacementDay, type PlacementOptions } from '@/engine/scheduler/workPlacement';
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

function periodsWithActualWork(
  periods: TimephasedContourPeriod[], booked: number, remaining?: number,
): TimephasedContourPeriod[] {
  if (remaining !== undefined) {
    let total = 0;
    let done = 0;
    for (const p of periods) {
      total += p.workMinutes;
      if (p.kind === 'actual') done += p.workMinutes;
    }
    if (Math.abs(done - booked) < 1e-6 || Math.abs(total - booked - remaining) > 1e-6) return periods;
  }
  const ordered = [...periods].sort((a, b) => Number(b.kind === 'actual') - Number(a.kind === 'actual')
    || a.afterMinutes - b.afterMinutes);
  const out: TimephasedContourPeriod[] = [];
  let left = booked;
  for (const p of ordered) {
    if (left <= 1e-9) out.push(p.kind === 'remaining' ? p : { ...p, kind: 'remaining' });
    else if (p.workMinutes <= left + 1e-9) {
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
    return [...performed, ...periods];
  }
  return periodsWithActualWork(periods, actual, remaining);
}

export function contourDayModel(
  task: Task,
  assignment: ResourceAssignment,
  contour: TaskTimephasedContour | null,
  engine: CalendarEngine,
  options: PlacementOptions,
): ContourDayModel {
  const mpd = minutesPerWorkDay(engine.hoursPerDay);
  const days = taskLoadPlacement(task, engine, options)?.days ?? [];
  const shares = days.map(d => d.share);
  let planned: number[] | undefined;
  const load = () => {
    const source = assignment.actualWorkMinutes && assignment.remainingWorkMinutes === undefined
      ? { ...assignment, remainingWorkMinutes: shownRemainingWorkMinutes(task, assignment, undefined, engine.hoursPerDay) }
      : assignment;
    return planned ??= assignmentLoadOnPlacement(task, source, days, engine, null);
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
  return work.map(w => (Number.isFinite(w) && w > 0 ? (w / mpd) * scale : 0));
}

export function contourPeriodsFromRates(
  existing: readonly TimephasedContourPeriod[] | undefined,
  rates: readonly number[],
  days: readonly PlacementDay[],
  mpd: number,
): TimephasedContourPeriod[] {
  const actual = (existing ?? []).filter(p => p.kind === 'actual');
  const remaining: TimephasedContourPeriod[] = [];
  let lastRate = 0;
  days.forEach((d, i) => {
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
  return [...actual, ...remaining];
}
