import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/state/appStore';
import { useTaskIdDateText } from '@/hooks/displayDate';
import { dateMarkerLabeler, dateMarkersShown, type DateMarker, type DateMarkerLabel } from '@/utils/dateMarkers';

export function useDateMarkersShown(): boolean {
  const mode = useAppStore(s => s.ui.dateMarkers);
  const profile = useAppStore(s => s.project.schedulingProfile);
  return dateMarkersShown(mode, profile);
}

export function useDateMarkerLegend(): string {
  const { t } = useTranslation('task');
  return t('dateMarkers.legend');
}

export function useDateMarkerLabel(): (marker: DateMarker) => DateMarkerLabel {
  const { t } = useTranslation('task');
  const taskDate = useTaskIdDateText();
  return useMemo(() => dateMarkerLabeler(t, taskDate), [t, taskDate]);
}
