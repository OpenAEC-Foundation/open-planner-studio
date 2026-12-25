import { useMemo } from 'react';
import { useAppStore } from '@/state/appStore';
import { reportColumnDomainOf, type ReportColumnDomain } from '@/services/print/ganttReportOptions';
import { useReportTranslations } from './useStudioPrintOptions';

export function useReportColumnDomain(): ReportColumnDomain {
  const tr = useReportTranslations();
  const tasks = useAppStore(s => s.tasks);
  const sequences = useAppStore(s => s.sequences);
  const assignments = useAppStore(s => s.assignments);
  const resources = useAppStore(s => s.resources);
  const baselines = useAppStore(s => s.baselines);
  const activityCodeTypes = useAppStore(s => s.activityCodeTypes);
  const customFieldDefs = useAppStore(s => s.customFieldDefs);
  const customTaskTypes = useAppStore(s => s.customTaskTypes);
  const project = useAppStore(s => s.project);
  const calendar = useAppStore(s => s.calendar);
  const calendars = useAppStore(s => s.calendars);
  const scheduleStale = useAppStore(s => s.scheduleStale);
  const taskTypesVisible = useAppStore(s => s.taskTypesVisible);
  const cpmResult = useAppStore(s => s.cpmResult);
  const recordedDates = useAppStore(s => s.recordedDates);
  const datesAsRecorded = useAppStore(s => s.datesAsRecorded);
  const showTaskTypes = useAppStore(s => s.ui.showTaskTypes);
  const dateNotation = useAppStore(s => s.ui.dateNotation);
  const timeNotation = useAppStore(s => s.ui.timeNotation);
  const durationDisplay = useAppStore(s => s.ui.durationDisplay);
  return useMemo(() => reportColumnDomainOf({
    tasks, sequences, assignments, resources, baselines, activityCodeTypes, customFieldDefs, customTaskTypes, project, calendar, calendars,
    scheduleStale, taskTypesVisible, cpmResult, recordedDates, datesAsRecorded,
    ui: { showTaskTypes, dateNotation, timeNotation, durationDisplay },
  }, tr), [tasks, sequences, assignments, resources, baselines, activityCodeTypes, customFieldDefs, customTaskTypes, project, calendar, calendars,
    scheduleStale, taskTypesVisible, cpmResult, recordedDates, datesAsRecorded, showTaskTypes, dateNotation, timeNotation, durationDisplay, tr]);
}
