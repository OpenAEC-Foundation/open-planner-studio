import type { Task, TimephasedContourPeriod } from '@/types/task';
import { sameValue } from '@/utils/sameValue';
import type { WorkCalendar } from '@/types/calendar';
import type { Project } from '@/types/project';
import { contourSiblings, costResourceIds, type Resource, type ResourceAssignment } from '@/types/resource';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { contourLookup, loadProgressOf } from '@/engine/scheduler/ResourceLoad';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import { calendarForEngine } from '@/utils/effectiveWorkTime';
import { combinedContourMinutes } from './contourEngine';
import { contourDayModel, contourPeriodsFromRates, unbookedDays } from './contourDays';
import { type ContourPhase, fitPhasesToDays, phasesFromSlots, slotsFromPhases } from './contourPhases';

export interface ContourEditSource {
  assignments: readonly ResourceAssignment[];
  resources: readonly Resource[];
  calendars: WorkCalendar[];
  calendar: WorkCalendar;
  project: Pick<Project, 'schedulingProfile' | 'schedulingOptions' | 'statusDate'>;
  cpmResult?: Parameters<typeof loadProgressOf>[1];
}

export function contourEditModel(s: ContourEditSource, task: Task, assignment: ResourceAssignment) {
  const engine = new CalendarEngine(calendarForEngine(resolveCalendar(task.calendarId, s.calendars, s.calendar)));
  const siblings = contourSiblings(s.assignments.filter(a => a.taskId === task.id), costResourceIds(s.resources));
  const contour = contourLookup(siblings)(task, assignment);
  const days = contourDayModel(task, assignment, contour, engine, effectiveSchedulingOptions(s.project), loadProgressOf(s.project, s.cpmResult));
  const mpd = days.mpd;
  const n = days.days.length;
  const placement = unbookedDays(days);
  const shares = placement.map(d => d.share);
  const phases = fitPhasesToDays(phasesFromSlots(days.remainingRates, 1, shares), n, assignment.unitsPerDay);
  const combined = combinedContourMinutes(assignment, contour) !== undefined;
  return {
    engine, mpd, contour, n, phases,
    periods: days.periods,
    combined,
    remainingRates: days.remainingRates,
    placement,
    isos: days.isos,
    shares,
    actual: days.actualMinutes,
    actualRate: combined ? [] : days.actualMinutes.map((m, i) => (days.shares[i] > 0 ? m / days.shares[i] : 0)),
    hasActual: days.actualMinutes.some(m => m > 0),
    hasPartialDay: days.shares.some(sh => Math.abs(sh - 1) > 1e-6),
  };
}

export type ContourEditModel = ReturnType<typeof contourEditModel>;

export function editedRates(model: ContourEditModel, phases: readonly ContourPhase[]): number[] {
  const rates = slotsFromPhases(phases, 1);
  if (!model.periods) return rates;
  let day = 0;
  for (const phase of model.phases) {
    const end = day + phase.days;
    for (; day < end; day++) {
      if (rates[day] === phase.unitsPerDay) rates[day] = model.remainingRates[day];
    }
  }
  return rates;
}

export function contourPeriodsOfPhases(model: ContourEditModel, phases: readonly ContourPhase[]): TimephasedContourPeriod[] {
  if (model.periods && sameValue(model.phases, phases)) {
    return model.combined && model.contour ? model.contour.periods : model.periods;
  }
  let left = model.n;
  const withinTask = phases.map((phase) => {
    const days = Math.min(Math.max(0, Math.floor(phase.days)), left);
    left -= days;
    return { ...phase, days };
  });
  const periods = contourPeriodsFromRates(model.periods, editedRates(model, withinTask), model.placement, model.mpd,
    model.periods ? model.remainingRates : undefined);
  return model.combined ? periods.map(p => p.kind === 'actual' ? { ...p, kind: 'remaining' } : p) : periods;
}
