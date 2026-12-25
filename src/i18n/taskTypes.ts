import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { TASK_TYPE_KEYS, taskTypeLabelsOf } from './taskTypeLabels';

export function useTaskTypeLabels() {
  const { t, i18n } = useTranslation('task');

  const labels = useMemo(() => taskTypeLabelsOf(t), [t]);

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
