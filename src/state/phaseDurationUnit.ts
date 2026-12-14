import type { Project } from '@/types/project';
import type { WorkCalendar } from '@/types/calendar';
import type { PhaseUnitOf } from '@/types/task';
import { effHoursPerDay, phaseUnitOf } from '@/utils/taskDuration';
import { defaultTaskMeasure } from './newTaskMeasure';

export function phaseDurationUnit(
  project: Pick<Project, 'schedulingProfile' | 'schedulingOptions' | 'defaultTaskDurationUnit'>,
  projectCalendar: WorkCalendar,
): PhaseUnitOf {
  return phaseUnitOf({ unit: defaultTaskMeasure(project), hoursPerDay: effHoursPerDay(projectCalendar) });
}
