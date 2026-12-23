import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/state/appStore';
import { createTableColumnMeasureCache, type PrintOptions, type PrintTableColumn } from '@/services/print/printPreview';
import type { StudioRowSource } from '@/services/print/studioRowSource';
import { studioPrintOptions, type ReportTranslations, type StudioPrintState } from '@/services/print/ganttReportOptions';
import type { ReportTextMetrics } from '@/services/pdf/reportTextMeasure';
import type { ReportSettings } from '@/utils/reportSettings';
import type { ReportFontChoice } from '@/services/pdf/reportFont';

export interface StudioFont {
  id: ReportFontChoice;
  key: string;
  metrics: ReportTextMetrics;
}

export function useReportTranslations(): ReportTranslations {
  const { t: report } = useTranslation('report');
  const { t: common, i18n } = useTranslation('common');
  const { t: task } = useTranslation('task');
  const language = i18n.language;
  const dir = i18n.dir(language) === 'rtl' ? 'rtl' : 'ltr';
  return useMemo(() => ({ report, common, task, language, dir }), [report, common, task, language, dir]);
}

function useStudioPrintState(): StudioPrintState {
  const tasks = useAppStore(s => s.tasks);
  const calendar = useAppStore(s => s.calendar);
  const calendars = useAppStore(s => s.calendars);
  const project = useAppStore(s => s.project);
  const companies = useAppStore(s => s.companies);
  const cpmResult = useAppStore(s => s.cpmResult);
  const resources = useAppStore(s => s.resources);
  const customTaskTypes = useAppStore(s => s.customTaskTypes);
  const assignments = useAppStore(s => s.assignments);
  const baselines = useAppStore(s => s.baselines);
  const activeBaselineId = useAppStore(s => s.activeBaselineId);
  const comparedBaselineIds = useAppStore(s => s.comparedBaselineIds);
  const activityCodeTypes = useAppStore(s => s.activityCodeTypes);
  const customFieldDefs = useAppStore(s => s.customFieldDefs);
  const datesAsRecorded = useAppStore(s => s.datesAsRecorded);
  const recordedDates = useAppStore(s => s.recordedDates);
  const hasSelection = useAppStore(s => s.selectedTaskIds.length > 0);
  const dateNotation = useAppStore(s => s.ui.dateNotation);
  const timeNotation = useAppStore(s => s.ui.timeNotation);
  const weekStartDay = useAppStore(s => s.ui.weekStartDay);
  const barColorSelection = useAppStore(s => s.ui.barColorSelection);
  const durationDisplay = useAppStore(s => s.ui.durationDisplay);
  return useMemo(() => ({
    tasks, calendar, calendars, project, companies, cpmResult, resources, customTaskTypes, assignments, baselines, activeBaselineId,
    comparedBaselineIds, activityCodeTypes, customFieldDefs, datesAsRecorded, recordedDates, hasSelection,
    ui: { dateNotation, timeNotation, weekStartDay, barColorSelection, durationDisplay },
  }), [tasks, calendar, calendars, project, companies, cpmResult, resources, customTaskTypes, assignments, baselines, activeBaselineId,
    comparedBaselineIds, activityCodeTypes, customFieldDefs, datesAsRecorded, recordedDates, hasSelection,
    dateNotation, timeNotation, weekStartDay, barColorSelection, durationDisplay]);
}

export function useStudioPrintOptions(
  settings: ReportSettings,
  tableColumns: readonly PrintTableColumn[],
  font: StudioFont | null,
  rowSource: StudioRowSource,
): PrintOptions | null {
  const tr = useReportTranslations();
  const state = useStudioPrintState();
  const metrics = font?.metrics;
  const measureCache = useMemo(
    () => createTableColumnMeasureCache(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [metrics, state, tr, rowSource, settings.showCompletion, settings.showDeps, settings.showCritical],
  );
  return useMemo(
    () => (font ? studioPrintOptions({ state, settings, tableColumns, font, rowSource, tr, measureCache }) : null),
    [font, state, settings, tableColumns, rowSource, tr, measureCache],
  );
}
