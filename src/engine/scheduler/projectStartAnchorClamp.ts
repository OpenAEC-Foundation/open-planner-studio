import type { Task, TaskConstraint } from '@/types/task';
import type { Sequence } from '@/types/sequence';
import type { WorkCalendar } from '@/types/calendar';
import { isSummaryTask } from '@/utils/taskHierarchy';
import type { CalendarEngine } from './CalendarEngine';
import { resolveCalendar } from './resolveCalendar';
import { engineForTaskCalendar, snapWorkInstantOnOrAfter } from './CPMSolver';
import { parseInstant, formatInstant } from '@/utils/dateUtils';
import { blocksClock, dayStartInstant, type DayClock } from '@/engine/calendar/workdayRules';
import { calendarForSolver } from '@/utils/effectiveWorkTime';
import { finishOfTaskDuration, isElapsedTask, isZeroDurationMilestone } from './duration';
import { taskCountsInWorkdays } from './conventions/durationMeasure';

function hasForwardConstraint(c: TaskConstraint | undefined): boolean {
  return !!c && !!c.date && (c.type === 'SNET' || c.type === 'MSO' || c.type === 'FNET' || c.type === 'MFO');
}

interface ClampProjectStartAnchorsInput {
  tasks: Task[];
  sequences: Sequence[];
  calendar: WorkCalendar;
  calendars: WorkCalendar[];
  prevStartDate: string;
  nextStartDate: string;
  workdayDurationMeasure: boolean;
}

function projectStartInstant(clock: DayClock, value: string): Date {
  return parseInstant(dayStartInstant(clock, value) ?? value);
}

export function clampProjectStartAnchors(input: ClampProjectStartAnchorsInput): number {
  const clock = blocksClock(calendarForSolver(input.calendar));
  const next = projectStartInstant(clock, input.nextStartDate);
  const prev = projectStartInstant(clock, input.prevStartDate);
  if (isNaN(next.getTime()) || isNaN(prev.getTime())) return 0;
  if (next.getTime() <= prev.getTime()) return 0;

  const hasPredecessor = new Set(input.sequences.map((seq) => seq.successorId));
  const engineCache = new Map<string, CalendarEngine>();

  let clamped = 0;
  for (const t of input.tasks) {
    if (isSummaryTask(t)) continue;
    if (t.isHammock) continue;
    if (hasPredecessor.has(t.id)) continue;
    if (hasForwardConstraint(t.constraint)) continue;
    if (hasForwardConstraint(t.constraint2)) continue;

    const eng = engineForTaskCalendar(engineCache, resolveCalendar(t.calendarId, input.calendars, input.calendar));
    const own = parseInstant(t.time.scheduleStart);
    if (isNaN(own.getTime()) || own.getTime() >= next.getTime()) continue;

    const target = isZeroDurationMilestone(t) || isElapsedTask(t) ? next : snapWorkInstantOnOrAfter(eng, next);
    const workdays = taskCountsInWorkdays(t, { workdayDurationMeasure: input.workdayDurationMeasure });
    t.time.scheduleStart = formatInstant(target, 'hour');
    t.time.scheduleFinish = formatInstant(finishOfTaskDuration(t, eng, target, workdays), 'hour');
    clamped++;
  }
  return clamped;
}
