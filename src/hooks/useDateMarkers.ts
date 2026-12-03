import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/state/appStore';
import { useTaskIdDateText } from '@/hooks/displayDate';
import { constraintMarkerDate, DATE_MARKER_GLYPHS, dateMarkersShown, type DateMarker } from '@/utils/dateMarkers';

export interface DateMarkerLabel {
  kind: DateMarker['kind'];
  glyph: string;
  title: string;
}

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
  return useCallback((marker: DateMarker): DateMarkerLabel => {
    const glyph = DATE_MARKER_GLYPHS[marker.kind];
    if (marker.kind === 'actual') {
      return {
        kind: marker.kind,
        glyph,
        title: marker.side === 'start' ? t('dateMarkers.actualStart') : t('dateMarkers.actualFinish'),
      };
    }
    const { value, side, options } = constraintMarkerDate(marker);
    return {
      kind: marker.kind,
      glyph,
      title: t('dateMarkers.constraint', {
        type: t(`constraintType.${marker.constraint.type}`),
        date: taskDate(marker.taskId, value, side, options),
      }),
    };
  }, [t, taskDate]);
}
