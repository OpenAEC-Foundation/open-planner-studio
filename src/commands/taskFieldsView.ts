import type { AppState } from '@/state/appStore';
import type { Task } from '@/types/task';
import { taskDurationUnit } from '@/engine/scheduler/duration';
import { withoutRepeated } from '@/utils/withoutRepeated';

export function nativeDuration(task: Task): number {
  return taskDurationUnit(task) === 'hours'
    ? (task.time.durationMinutes ?? 0) / 60
    : task.time.scheduleDuration;
}

export function taskFieldsView(task: Task, s: Pick<AppState, 'customTaskTypes'>) {
  return {
    name: task.name,
    description: task.description,
    duration: nativeDuration(task),
    durationUnit: taskDurationUnit(task),
    durationType: task.time.durationType,
    taskType: task.taskType,
    ...(task.customTaskTypeId ? {
      customTaskType: {
        id: task.customTaskTypeId,
        name: s.customTaskTypes.find(type => type.id === task.customTaskTypeId)?.name ?? null,
      },
    } : {}),
    isMilestone: task.isMilestone,
    ...(task.milestoneKind ? { milestoneKind: task.milestoneKind } : {}),
    ...(task.mandatory ? { mandatory: true } : {}),
    priority: task.priority ?? 500,
    ...(task.constraint ? { constraint: task.constraint } : {}),
    ...(task.constraint2 ? { constraint2: task.constraint2 } : {}),
    ...(task.isHammock ? { isHammock: true } : {}),
    ...(task.deadline ? { deadline: task.deadline } : {}),
    ...(task.p6ExpectedFinish ? { expectedFinish: task.p6ExpectedFinish } : {}),
    calendarId: task.calendarId ?? null,
    ...(task.workRule ? { workRule: task.workRule } : {}),
    wbs: task.wbsCode,
    ...(task.notes && task.notes.length > 0 ? { notes: task.notes } : {}),
  };
}

export function changedTaskFields(fields: Record<string, unknown>, task: Task, s: Pick<AppState, 'customTaskTypes'>): Record<string, unknown> {
  const sent = 'duration' in fields && !('durationUnit' in fields) ? { ...fields, durationUnit: 'days' } : fields;
  return withoutRepeated(sent, taskFieldsView(task, s), { duration: ['durationUnit'], durationUnit: ['duration'] });
}
