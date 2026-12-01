import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/state/appStore';
import { useTaskIdDateText } from '@/hooks/displayDate';
import { CONSTRAINT_FIXES_SIDE, DATE_MARKER_GLYPHS, dateMarkersShown, type DateMarker } from '@/utils/dateMarkers';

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
    const { type, date } = marker.constraint;
    const side = CONSTRAINT_FIXES_SIDE[type] === 'finish' ? 'end' : 'start';
    return {
      kind: marker.kind,
      glyph,
      title: t('dateMarkers.constraint', {
        type: t(`constraintType.${type}`),
        date: taskDate(marker.taskId, date, side),
      }),
    };
  }, [t, taskDate]);
}
