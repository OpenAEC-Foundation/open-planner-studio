import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { TaskType } from '@/types/task';

const TASK_TYPE_KEYS: TaskType[] = [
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

export function useTaskTypeLabels() {
  const { t, i18n } = useTranslation('task');

  const labels = useMemo(() => Object.fromEntries(
    TASK_TYPE_KEYS.map(key => [key, t(`taskType.${key}`)]),
  ) as Record<TaskType, string>, [t]);

  const options = TASK_TYPE_KEYS
    .filter(k => k !== 'USERDEFINED')
    .map(value => ({ value, label: labels[value] }));

  return { labels, options, locale: i18n.language };
}

export function useTaskTypeSort() {
  const { labels: taskTypeLabels, locale } = useTaskTypeLabels();
  return useMemo(() => ({
    taskTypeLabels,
    taskTypeCollator: new Intl.Collator(locale, { numeric: true }),
  }), [taskTypeLabels, locale]);
}
