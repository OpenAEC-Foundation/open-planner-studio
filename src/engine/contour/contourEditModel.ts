import type { Task, TimephasedContourPeriod } from '@/types/task';
import { sameValue } from '@/utils/sameValue';
import type { WorkCalendar } from '@/types/calendar';
import type { Project } from '@/types/project';
import { contourSiblings, costResourceIds, type Resource, type ResourceAssignment } from '@/types/resource';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { contourLookup } from '@/engine/scheduler/ResourceLoad';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import { calendarForEngine } from '@/utils/effectiveWorkTime';
import { contourDayModel, contourPeriodsFromRates, unbookedDays } from './contourDays';
import { type ContourPhase, fitPhasesToDays, phasesFromSlots, slotsFromPhases } from './contourPhases';

export interface ContourEditSource {
  assignments: readonly ResourceAssignment[];
  resources: readonly Resource[];
  calendars: WorkCalendar[];
  calendar: WorkCalendar;
  project: Pick<Project, 'schedulingProfile' | 'schedulingOptions'>;
}

export function contourEditModel(s: ContourEditSource, task: Task, assignment: ResourceAssignment) {
  const engine = new CalendarEngine(calendarForEngine(resolveCalendar(task.calendarId, s.calendars, s.calendar)));
  const siblings = contourSiblings(s.assignments.filter(a => a.taskId === task.id), costResourceIds(s.resources));
  const contour = contourLookup(siblings)(task, assignment);
  const days = contourDayModel(task, assignment, contour, engine, effectiveSchedulingOptions(s.project));
  const mpd = days.mpd;
  const n = days.days.length;
  const placement = unbookedDays(days);
  const shares = placement.map(d => d.share);
  const phases = fitPhasesToDays(phasesFromSlots(days.remainingRates, 1, shares), n, assignment.unitsPerDay);
  return {
    engine, mpd, contour, n, phases,
    periods: days.periods,
    placement,
    isos: days.isos,
    shares,
    actual: days.actualMinutes,
    actualRate: days.actualMinutes.map((m, i) => (days.shares[i] > 0 ? m / days.shares[i] : 0)),
    hasActual: days.actualMinutes.some(m => m > 0),
    hasPartialDay: days.shares.some(sh => Math.abs(sh - 1) > 1e-6),
  };
}

export type ContourEditModel = ReturnType<typeof contourEditModel>;

export function contourPeriodsOfPhases(model: ContourEditModel, phases: readonly ContourPhase[]): TimephasedContourPeriod[] {
  if (model.periods && sameValue(model.phases, phases)) return model.periods;
  let left = model.n;
  const withinTask = phases.map((phase) => {
    const days = Math.min(Math.max(0, Math.floor(phase.days)), left);
    left -= days;
    return { ...phase, days };
  });
  return contourPeriodsFromRates(model.periods, slotsFromPhases(withinTask, 1), model.placement, model.mpd,
    model.periods ? slotsFromPhases(model.phases, 1) : undefined);
}
