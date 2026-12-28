import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/state/appStore';
import { runner } from '@/state/runCommand';
import { NoticeStrip } from './NoticeStrip';
import { recordedDatesActiveKey } from './recordedDatesNoticeText';

export function RecordedDatesNotice() {
  const { t } = useTranslation('common');
  const recordedDates = useAppStore((s) => s.recordedDates);
  const datesAsRecorded = useAppStore((s) => s.datesAsRecorded);

  if (!datesAsRecorded) return null;

  return (
    <NoticeStrip
      icon="status.recorded-dates"
      text={recordedDates && recordedDates.shifted !== undefined
        ? t(recordedDatesActiveKey(recordedDates.origin), { count: recordedDates.shifted })
        : t('recordedDates.active')}
      actionLabel={t('recordedDates.recalculate')}
      onAction={runner('schedule.calculate')}
      role="status"
      stripProps={{ 'data-ops-recorded-dates-active': true }}
      actionProps={{ 'data-ops-recorded-dates-recalculate': true }}
    />
  );
}
