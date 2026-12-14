import type { Project } from '@/types/project';
import type { WorkCalendar } from '@/types/calendar';
import type { PhaseUnitOf } from '@/types/task';
import type { RecordedTime } from '@/engine/scheduler/recordedDates';
import { effHoursPerDay, phaseUnitOf } from '@/utils/taskDuration';
import { defaultTaskMeasure } from './newTaskMeasure';

export function phaseDurationUnit(
  project: Pick<Project, 'schedulingProfile' | 'schedulingOptions' | 'defaultTaskDurationUnit'>,
  projectCalendar: WorkCalendar,
  recordedTimes: Readonly<Record<string, RecordedTime>> | undefined,
): PhaseUnitOf {
  const fileDurationIds = recordedTimes
    ? new Set(Object.entries(recordedTimes).filter(([, time]) => time.spanDuration !== undefined).map(([id]) => id))
    : undefined;
  return phaseUnitOf({ unit: defaultTaskMeasure(project), hoursPerDay: effHoursPerDay(projectCalendar) }, fileDurationIds);
}
