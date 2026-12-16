import { taskHasActiveTimephasedSteering } from '@/utils/taskDefaults';
import { isManuallyScheduled } from '@/utils/manualScheduling';
import type { Task } from '@/types/task';
import type { EffectiveSchedulingOptions } from '@/types/project';

export function isUnstartedAsap(task: Task): boolean {
  return !task.isMilestone && !task.isHammock && !isManuallyScheduled(task)
    && task.childIds.length === 0 && !task.time.actualStart && !task.time.actualFinish
    && task.time.completion === 0 && !taskHasActiveTimephasedSteering(task)
    && (!task.constraint || task.constraint.type === 'ASAP')
    && (!task.constraint2 || task.constraint2.type === 'ASAP');
}

export function asapFromNetwork(schedulingOptions: EffectiveSchedulingOptions): boolean {
  return schedulingOptions?.p6UseTaskPlannedStartFloor === true && !schedulingOptions.keepPlannedStartForAsap;
}
