import type { Project } from '@/types/project';
import type { PhaseUnitOf } from '@/types/task';
import type { RecordedTime } from '@/engine/scheduler/recordedDates';
import { phaseUnitOf } from '@/utils/taskDuration';
import { defaultTaskMeasure } from './newTaskMeasure';

export function phaseDurationUnit(
  project: Pick<Project, 'schedulingProfile' | 'schedulingOptions' | 'defaultTaskDurationUnit'>,
  recordedTimes: Readonly<Record<string, RecordedTime>> | undefined,
): PhaseUnitOf {
  return phaseUnitOf(defaultTaskMeasure(project), recordedTimes ? new Set(Object.keys(recordedTimes)) : undefined);
}
