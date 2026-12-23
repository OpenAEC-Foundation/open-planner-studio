import type { TFunction } from 'i18next';
import type { TaskType } from '@/types/task';

export const TASK_TYPE_KEYS: TaskType[] = [
  'CONSTRUCTION',
  'INSTALLATION',
  'DEMOLITION',
  'LOGISTIC',
  'ATTENDANCE',
  'MOVE',
  'RENOVATION',
  'MAINTENANCE',
  'USERDEFINED',
];

export function taskTypeLabelsOf(tTask: TFunction<'task'>): Record<TaskType, string> {
  return Object.fromEntries(TASK_TYPE_KEYS.map(key => [key, tTask(`taskType.${key}`)])) as Record<TaskType, string>;
}
