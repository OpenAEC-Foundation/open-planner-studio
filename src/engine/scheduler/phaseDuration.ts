import type { Task } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import type { Sequence, SequenceType } from '@/types/sequence';
import { groupBy, minOf } from '@/utils/collections';
import { isFiniteNumber } from '@/utils/guards';
import { MS_PER_MIN, parseInstant } from '@/utils/dateUtils';
import { calendarForEngine } from '@/utils/effectiveWorkTime';
import { finishInstant } from '@/utils/taskDates';
import { phaseDays } from '@/utils/taskDuration';
import { isSummaryTask } from '@/utils/taskHierarchy';
import { CalendarEngine } from './CalendarEngine';
import { cachedCalendarEngine } from './engineCache';
import {
  isElapsedTask, isZeroDurationMilestone, writeDerivedSpan, type SpanCalendar,
} from './duration';
import { resolveCalendar } from './resolveCalendar';

export interface PhaseLag {
  percent: number;
  phase: Task;
  manualPhases: readonly Task[];
  manualLeafIds: ReadonlySet<string>;
}

export type ExpandedSequence = Sequence & {
  phaseLag?: PhaseLag;
  measuredBy?: { start: string; finish: string };
  startsAfterPhase?: boolean;
};

const CLOCK: SpanCalendar = {
  isHourMode: true,
  hoursPerDay: 24,
  hasOwnWorkBlocks: true,
  workMinutesBetween: (start, finish) => (finish.getTime() - start.getTime()) / MS_PER_MIN,
  workDaysBetween: (start, finish) => (finish.getTime() - start.getTime()) / (24 * 60 * MS_PER_MIN),
};

export type WritePhaseDuration = (phase: Task, start: string, finish: string, leaves: () => readonly Task[]) => void;

export function phaseDurationWriter(projectCalendar: WorkCalendar, calendars: readonly WorkCalendar[]): WritePhaseDuration {
  const projectEngine = new CalendarEngine(projectCalendar);
  const engines = new Map<string, CalendarEngine>();
  const calendarOf = (leaf: Task): SpanCalendar => {
    if (isElapsedTask(leaf)) return CLOCK;
    const calendar = resolveCalendar(leaf.calendarId, calendars, projectCalendar);
    return cachedCalendarEngine(engines, calendar.id, () => new CalendarEngine(calendarForEngine(calendar)));
  };
  return (phase, startIso, finishIso, leaves) => {
    if (isZeroDurationMilestone(phase) || !startIso || !finishIso) return;
    const start = parseInstant(startIso);
    const finish = projectEngine.isHourMode ? finishInstant(finishIso) : parseInstant(finishIso);
    if (Number.isNaN(start.getTime()) || Number.isNaN(finish.getTime())) return;
    writeDerivedSpan(phase, start, finish, projectEngine, true);
    if (phase.time.scheduleDuration > 0 || !(finish > start)) return;
    const calendarsInUse = new Set(leaves().filter(leaf => leaf.time.scheduleDuration > 0).map(calendarOf));
    const [busiest] = [...calendarsInUse]
      .map(calendar => ({ calendar, work: calendar.workMinutesBetween(start, finish) }))
      .filter(({ work }) => work > 0)
      .sort((x, y) => y.work - x.work || x.calendar.hoursPerDay - y.calendar.hoursPerDay);
    if (!busiest) return;
    writeDerivedSpan(phase, start, finish, busiest.calendar, busiest.calendar.hoursPerDay === projectEngine.hoursPerDay);
  };
}

export function countsFromStart(type: SequenceType): boolean {
  return type === 'START_START' || type === 'START_FINISH';
}

export function startingAfterPhase(
  relations: readonly ExpandedSequence[], startOf: (relation: ExpandedSequence) => number,
): ExpandedSequence[] {
  const later: ExpandedSequence[] = [];
  for (const [phaseLag, links] of groupBy(relations.filter(link => countsFromStart(link.type)), link => link.phaseLag)) {
    if (!phaseLag) continue;
    const phaseStart = minOf(links.map(startOf));
    later.push(...links.filter(link => startOf(link) > phaseStart));
  }
  return later;
}

export function phasePercent(relation: Pick<Sequence, 'lagPercent'>, predecessor: Task | undefined): number | undefined {
  return isSummaryTask(predecessor) && isFiniteNumber(relation.lagPercent) && relation.lagPercent !== 0
    ? relation.lagPercent : undefined;
}

export function fixedPhaseLag(percent: number, phase: Task): Pick<Sequence, 'lagDays' | 'lagMinutes' | 'lagPercent'> {
  const days = isZeroDurationMilestone(phase) ? 0 : phaseDays(phase);
  return { lagDays: days * percent / 100, lagMinutes: undefined, lagPercent: undefined };
}
