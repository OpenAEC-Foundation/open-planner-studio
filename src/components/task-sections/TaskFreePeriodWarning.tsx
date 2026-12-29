import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Task } from '@/types/task';
import { useAppStore } from '@/state/appStore';
import { useDisplayDate } from '@/hooks/displayDate';
import { effectiveCalendarOf } from '@/utils/taskDuration';
import { findLongFreePeriods } from '@/engine/scheduler/freePeriods';
import { shownFinish, shownStart } from '@/utils/taskDates';
import { Icon } from '@/components/icons';

export function TaskFreePeriodWarning({ task }: { task: Task }) {
  const { t } = useTranslation('task');
  const dd = useDisplayDate();
  const calendars = useAppStore(s => s.calendars);
  const projectCal = useAppStore(s => s.calendar);

  const start = !task.isMilestone ? shownStart(task) : undefined;
  const finish = !task.isMilestone ? shownFinish(task) : undefined;
  const cal = effectiveCalendarOf(task, projectCal, calendars);

  const periods = useMemo(
    () => (start && finish ? findLongFreePeriods(cal, start, finish) : []),
    [cal, start, finish],
  );

  if (task.isMilestone || periods.length === 0) return null;

  return (
    <>
      {periods.map((p, i) => (
        <div key={`${p.start}-${p.end}-${i}`} className="!text-body flex items-start gap-1" style={{ color: 'var(--theme-warning-text)' }} data-ops-free-period-warning>
          <Icon id="status.warning" size={16} />
          <span>{p.name
            ? t('properties.longFreePeriodWarningNamed', { name: p.name, days: p.days, start: dd.date(p.start), end: dd.date(p.end) })
            : t('properties.longFreePeriodWarning', { days: p.days, start: dd.date(p.start), end: dd.date(p.end) })}</span>
        </div>
      ))}
    </>
  );
}
