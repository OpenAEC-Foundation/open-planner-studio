import type { Project } from '@/types/project';
import type { WorkCalendar } from '@/types/calendar';
import type { PhaseUnitOf } from '@/types/task';
import type { RecordedTime } from '@/engine/scheduler/recordedDates';
import { durationHoursPerDay, effectiveCalendarOf, effHoursPerDay, phaseUnitOf } from '@/utils/taskDuration';
import { defaultTaskMeasure } from './newTaskMeasure';

export function phaseDurationUnit(
  project: Pick<Project, 'schedulingProfile' | 'schedulingOptions' | 'defaultTaskDurationUnit'>,
  projectCalendar: WorkCalendar,
  calendars: WorkCalendar[],
  recordedTimes: Readonly<Record<string, RecordedTime>> | undefined,
): PhaseUnitOf {
  const projectHoursPerDay = effHoursPerDay(projectCalendar);
  return phaseUnitOf(defaultTaskMeasure(project), task => durationHoursPerDay(task, recordedTimes?.[task.id]?.spanDuration
    ? effHoursPerDay(effectiveCalendarOf(task, projectCalendar, calendars)) : projectHoursPerDay));
}
