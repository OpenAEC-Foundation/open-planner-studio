import { useMemo } from 'react';
import { useAppStore } from '@/state/appStore';
import { localTodayIso } from '@/utils/dateUtils';
import type { ReportType, TableReportOptions } from '@/utils/reportSettings';
import { tableReportSpecOf, type TableReportState } from '@/services/print/tableReports';
import type { TableReportSpec } from '@/services/print/tableReportSpec';
import type { TableReportTaskScope } from '@/services/print/tableReportScope';
import { useReportTranslations } from '../reportStudio/useStudioPrintOptions';

function useTableReportState(): TableReportState {
  const tasks = useAppStore(s => s.tasks);
  const sequences = useAppStore(s => s.sequences);
  const resources = useAppStore(s => s.resources);
  const assignments = useAppStore(s => s.assignments);
  const calendar = useAppStore(s => s.calendar);
  const calendars = useAppStore(s => s.calendars);
  const cpmResult = useAppStore(s => s.cpmResult);
  const baselines = useAppStore(s => s.baselines);
  const activeBaselineId = useAppStore(s => s.activeBaselineId);
  const scheduleStale = useAppStore(s => s.scheduleStale);
  const datesAsRecorded = useAppStore(s => s.datesAsRecorded);
  const statusDate = useAppStore(s => s.project.statusDate);
  const progressMode = useAppStore(s => s.project.progressMode);
  const schedulingOptions = useAppStore(s => s.project.schedulingOptions);
  const schedulingProfile = useAppStore(s => s.project.schedulingProfile);
  const startDate = useAppStore(s => s.project.startDate);
  const endDate = useAppStore(s => s.project.endDate);
  const dateNotation = useAppStore(s => s.ui.dateNotation);
  const timeNotation = useAppStore(s => s.ui.timeNotation);
  const durationDisplay = useAppStore(s => s.ui.durationDisplay);
  const dateMarkers = useAppStore(s => s.ui.dateMarkers);
  return useMemo(() => ({
    tasks, sequences, resources, assignments, calendar, calendars, cpmResult, baselines, activeBaselineId, scheduleStale, datesAsRecorded,
    project: { statusDate, progressMode, schedulingOptions, schedulingProfile, startDate, endDate },
    ui: { dateNotation, timeNotation, durationDisplay, dateMarkers },
  }), [tasks, sequences, resources, assignments, calendar, calendars, cpmResult, baselines, activeBaselineId, scheduleStale, datesAsRecorded,
    statusDate, progressMode, schedulingOptions, schedulingProfile, startDate, endDate, dateNotation, timeNotation, durationDisplay, dateMarkers]);
}

export function useTableReportSpec(reportType: ReportType, options: TableReportOptions, scope: TableReportTaskScope): TableReportSpec | null {
  const state = useTableReportState();
  const tr = useReportTranslations();
  const today = localTodayIso();
  return useMemo(
    () => tableReportSpecOf({ state, reportType, options, scope, tr, today }),
    [state, reportType, options, scope, tr, today],
  );
}
