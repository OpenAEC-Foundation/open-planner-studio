import { useMemo } from 'react';
import { useAppStore } from '@/state/appStore';
import type { DurationDisplay } from '@/types/view';
import type { Sequence } from '@/types/sequence';
import type { PhaseUnitOf, Task } from '@/types/task';
import { effectiveCalendarOf, effectiveDurationDisplay, effHoursPerDay, profileCountsWorkdays } from '@/utils/taskDuration';
import { phaseDurationUnit } from '@/state/phaseDurationUnit';
import { externalLagHoursPerDay, lagCalendarHoursPerDay, type LagShownUnit } from '@/utils/lagFormat';

export function useProfileCountsWorkdays(): boolean {
  return useAppStore(s => profileCountsWorkdays(s.project));
}

export function useEffectiveDurationDisplay(): DurationDisplay {
  const countsWorkdays = useProfileCountsWorkdays();
  const display = useAppStore(s => s.ui.durationDisplay);
  return effectiveDurationDisplay(display, countsWorkdays);
}

export function usePhaseDurationUnit(): PhaseUnitOf {
  const project = useAppStore(s => s.project);
  const calendar = useAppStore(s => s.calendar);
  const calendars = useAppStore(s => s.calendars);
  const recordedTimes = useAppStore(s => (s.datesAsRecorded ? s.recordedDates?.times : undefined));
  return useMemo(() => phaseDurationUnit(project, calendar, calendars, recordedTimes), [project, calendar, calendars, recordedTimes]);
}

export function useTaskHoursPerDay(task: Task): number {
  const calendar = useAppStore(s => s.calendar);
  const calendars = useAppStore(s => s.calendars);
  return effHoursPerDay(effectiveCalendarOf(task, calendar, calendars));
}

export interface LagHoursPerDay {
  internal: (seq: Pick<Sequence, 'predecessorId' | 'successorId'>) => number;
  external: (ownTaskId: string) => number;
}

export function useLagHoursPerDay(): LagHoursPerDay {
  const tasks = useAppStore(s => s.tasks);
  const calendar = useAppStore(s => s.calendar);
  const calendars = useAppStore(s => s.calendars);
  const lagCalendar = useAppStore(s => s.project.schedulingOptions?.lagCalendar);
  return useMemo(() => {
    let tasksById: Map<string, Task> | undefined;
    const calendarOf = (taskId: string) => {
      tasksById ??= new Map(tasks.map(task => [task.id, task] as const));
      const task = tasksById.get(taskId);
      return task ? effectiveCalendarOf(task, calendar, calendars) : undefined;
    };
    return {
      internal: seq => lagCalendarHoursPerDay(seq, lagCalendar, calendar, calendarOf),
      external: ownTaskId => externalLagHoursPerDay(lagCalendar, calendar, calendarOf(ownTaskId) ?? calendar),
    };
  }, [tasks, calendar, calendars, lagCalendar]);
}

export interface LagShown {
  internal: (seq: Pick<Sequence, 'predecessorId' | 'successorId'>) => LagShownUnit | undefined;
  external: (ownTaskId: string) => LagShownUnit | undefined;
}

export function useLagShown(): LagShown {
  const display = useEffectiveDurationDisplay();
  const hoursPerDay = useLagHoursPerDay();
  return useMemo(() => ({
    internal: seq => (display === 'auto' ? undefined : { display, hoursPerDay: hoursPerDay.internal(seq) }),
    external: ownTaskId => (display === 'auto' ? undefined : { display, hoursPerDay: hoursPerDay.external(ownTaskId) }),
  }), [display, hoursPerDay]);
}
