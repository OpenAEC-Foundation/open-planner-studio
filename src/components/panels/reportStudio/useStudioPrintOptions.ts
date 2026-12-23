import { useReportProject } from '@/components/companyWorkspace/useReportProject';
import { contractWeekStart } from '@/utils/contractWeeks';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/state/appStore';
import { useEffectiveDurationDisplay, usePhaseDurationUnit, useProfileCountsWorkdays } from '@/hooks/useDurationMeasure';
import { useFieldCatalogCtx } from '@/components/viewControls/useFieldCatalogCtx';
import {
  buildPrintRows, createTableColumnMeasureCache, curveCellFont, measureCurveColumnWidth, measureTableColumnWidths, measureUnitsValueWidth,
  measureTaskNameColumnWidth, nameCellFont,
  type PrintOptions, type PrintTableColumn, type TableColumnWidths, type TableHeaderLabels,
} from '@/services/print/printPreview';
import { studioRowPrintFields, type StudioRowSource } from './studioRowSource';
import { useCurveLabels } from '@/components/panels/reports/useResourceGanttLabels';
import { getLocalizedMonths, getLocalizedMonthsShort } from '@/i18n/dateFormat';
import { durationSuffixesFrom } from '@/utils/taskDuration';
import { buildBaselineLayers, buildBaselineOverlay, comparisonOverlays } from '@/types/baseline';
import { knownDrivingSequenceIds } from '@/engine/scheduler/drivingInfo';
import type { ReportTextMetrics } from '@/services/pdf/reportTextMeasure';
import type { ReportSettings } from '@/utils/reportSettings';
import { reportFontStack, type ReportFontChoice } from '@/services/pdf/reportFont';
import { reportBarColors } from './reportLayouts';
import { contactFooterLines } from '@/utils/houseStyle';
import type { BarDateWords } from '@/engine/renderer/barDateLabel';

export interface StudioFont {
  id: ReportFontChoice;
  key: string;
  metrics: ReportTextMetrics;
}

export function useStudioPrintOptions(
  settings: ReportSettings,
  tableColumns: readonly PrintTableColumn[],
  font: StudioFont | null,
  rowSource: StudioRowSource,
): PrintOptions | null {
  const { t } = useTranslation('report');
  const { t: tCommon, i18n } = useTranslation('common');
  const { t: tTask } = useTranslation('task');
  const tasks = useAppStore(s => s.tasks);
  const calendar = useAppStore(s => s.calendar);
  const calendars = useAppStore(s => s.calendars);
  const project = useReportProject();
  const contactLines = useMemo(() => contactFooterLines(project.company, project.contact), [project.company, project.contact]);
  const dateNotation = useAppStore(s => s.ui.dateNotation);
  const timeNotation = useAppStore(s => s.ui.timeNotation);
  const contractStart = contractWeekStart(project);
  const weekStartDay = useAppStore(s => s.ui.weekStartDay);
  const cpmResult = useAppStore(s => s.cpmResult);
  const resources = useAppStore(s => s.resources);
  const customTaskTypes = useAppStore(s => s.customTaskTypes);
  const assignments = useAppStore(s => s.assignments);
  const baselines = useAppStore(s => s.baselines);
  const activeBaselineId = useAppStore(s => s.activeBaselineId);
  const comparedBaselineIds = useAppStore(s => s.comparedBaselineIds);
  const screenBarColors = useAppStore(s => s.ui.barColorSelection);
  const barColorSelection = reportBarColors(settings, screenBarColors);
  const durationDisplay = useEffectiveDurationDisplay();
  const phaseUnit = usePhaseDurationUnit();
  const workdayDurationMeasure = useProfileCountsWorkdays();
  const durationSuffixes = useMemo(() => durationSuffixesFrom(tCommon), [tCommon]);
  const fieldCtx = useFieldCatalogCtx();
  const taskTypeLabelsSignature = JSON.stringify(fieldCtx.taskTypeLabels);
  const taskTypeLabels = useMemo<Record<string, string>>(
    () => JSON.parse(taskTypeLabelsSignature) as Record<string, string>,
    [taskTypeLabelsSignature],
  );
  const baselineOverlay = useMemo(() => buildBaselineOverlay(baselines, activeBaselineId), [baselines, activeBaselineId]);
  const baselineLayers = useMemo(
    () => buildBaselineLayers(baselines, activeBaselineId, comparedBaselineIds),
    [baselines, activeBaselineId, comparedBaselineIds],
  );
  const baselineComparisons = useMemo(() => comparisonOverlays(baselineLayers), [baselineLayers]);
  const baselineNames = useMemo(
    () => Object.fromEntries(baselineLayers.map(l => [l.slot, l.name])) as Partial<Record<0 | 1 | 2, string>>,
    [baselineLayers],
  );

  const locale = i18n.language;
  const daySuffix = tCommon('duration.suffixDay');
  const fixedAmount = tTask('properties.assignments.amount');
  const tableHeaders = useMemo<TableHeaderLabels>(() => ({
    wbs: t('tableHeaders.wbs'),
    taskName: t('tableHeaders.taskName'),
    unitsPerDay: tTask('properties.assignments.units'),
    curve: t('tableHeaders.curve'),
    start: t('tableHeaders.start'),
    end: t('tableHeaders.end'),
    duration: t('tableHeaders.duration'),
    completion: t('tableHeaders.completion', { defaultValue: 'Volt.' }),
  }), [t, tTask]);

  const reportRows = rowSource.rows;
  const noSelection = useAppStore(s => settings.selectedOnly && !s.selectedTaskIds.length);
  const resource = rowSource.resource;
  const rowFields = useMemo(
    () => studioRowPrintFields(rowSource, { showDeps: settings.showDeps, showCritical: settings.showCritical }),
    [rowSource, settings.showDeps, settings.showCritical],
  );
  const fontReady = font !== null;
  const fontStack = reportFontStack(font?.id ?? 'inter');
  const metrics = font?.metrics ?? null;
  const assignmentColumns = !!rowFields.assignmentColumns;
  const rowAssignments = rowFields.rowAssignments;
  const curveLabels = useCurveLabels();
  const curveHeaderLabel = t('tableHeaders.curve');

  const printRows = useMemo(
    () => buildPrintRows(tasks, reportRows, assignmentColumns ? rowAssignments : undefined),
    [tasks, reportRows, assignmentColumns, rowAssignments],
  );

  const curveColumnWidth = useMemo(() => {
    if (!metrics || !assignmentColumns || !rowAssignments) return undefined;
    const cellLabels = new Set<string>();
    for (const a of rowAssignments.values()) cellLabels.add(a.curve === null ? '—' : (curveLabels[a.curve] ?? a.curve));
    const measure = (font: string) => (text: string) => metrics.measure(text, font);
    return Math.max(
      measureCurveColumnWidth([curveHeaderLabel], measure(curveCellFont(true, fontStack))),
      measureCurveColumnWidth(cellLabels, measure(curveCellFont(false, fontStack))),
    );
  }, [metrics, assignmentColumns, rowAssignments, curveLabels, curveHeaderLabel, fontStack]);

  const autoNameWidth = useMemo(() => {
    if (!metrics || settings.truncateTaskNames) return undefined;
    return measureTaskNameColumnWidth(printRows, (text, bold) => metrics.measure(text, nameCellFont(bold, fontStack)));
  }, [metrics, settings.truncateTaskNames, printRows, fontStack]);

  const measureCache = useMemo(
    () => createTableColumnMeasureCache(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [metrics, printRows, settings.showCompletion, assignmentColumns, dateNotation, timeNotation, locale, tableHeaders, daySuffix, fixedAmount,
      durationDisplay, phaseUnit, durationSuffixes, calendar, calendars, fontStack],
  );

  const columnWidths = useMemo<TableColumnWidths | undefined>(() => {
    if (!metrics) return undefined;
    return measureTableColumnWidths(
      printRows,
      {
        showCompletion: settings.showCompletion, assignmentColumns, dateNotation, timeNotation, numberLocale: locale, tableHeaders,
        labels: { daySuffix, fixedAmount }, durationDisplay, phaseUnit, durationSuffixes, calendar, calendars, tableColumns,
        fontFamily: fontStack,
      },
      (text, font) => metrics.measure(text, font),
      measureCache,
    );
  }, [metrics, printRows, settings.showCompletion, assignmentColumns, dateNotation, timeNotation, locale, tableHeaders, daySuffix, fixedAmount,
    durationDisplay, phaseUnit, durationSuffixes, calendar, calendars, tableColumns, fontStack, measureCache]);

  const unitsValueWidth = useMemo(() => {
    if (!metrics || !assignmentColumns) return undefined;
    return measureUnitsValueWidth(printRows, { numberLocale: locale, labels: { fixedAmount }, fontFamily: fontStack }, (text, font) => metrics.measure(text, font));
  }, [metrics, assignmentColumns, printRows, locale, fixedAmount, fontStack]);

  const barDateWords = useMemo<BarDateWords>(() => ({
    range: (start, finish) => tTask('barDates.range', { start, finish }),
    from: start => tTask('barDates.from', { start }),
    until: finish => tTask('barDates.until', { finish }),
  }), [tTask]);

  return useMemo<PrintOptions | null>(() => {
    if (!fontReady) return null;
    return {
      showFloat: settings.showFloat,
      showWeekends: settings.showWeekends,
      showLegend: settings.showLegend,
      legendGroups: settings.legendGroups,
      zones: settings.zones,
      reportTitle: t(resource ? 'reportType.resourceGantt' : 'reportType.gantt'),
      showTaskNames: settings.showTaskNames,
      showCompletion: settings.showCompletion,
      showBarDates: settings.showBarDates,
      barDateWords,
      rtl: i18n.dir(locale) === 'rtl',
      showBaselineOverlay: settings.showBaselineOverlay,
      autoFit: settings.autoFit,
      customZoom: settings.customZoom,
      paperSize: settings.paperSize,
      orientation: settings.orientation,
      companyName: project.company,
      ...(project.logo ? { logo: project.logo, logoSize: settings.logoSize } : {}),
      contactLines: contactLines,
      taskNameColumnWidth: settings.truncateTaskNames ? settings.taskNameColumnWidth : (autoNameWidth ?? settings.taskNameColumnWidth),
      labels: {
        noTasks: noSelection ? t('studio.tasks.selectFirst') : resource && tasks.length > 0
          ? (resource.result.counts.inPeriod === 0 && resource.result.counts.outsidePeriod > 0 ? t('resourceGantt.emptyPeriod') : t('resourceGantt.empty'))
          : rowSource.window && tasks.length > 0 && reportRows?.length === 0 ? t('resourceGantt.emptyPeriod') : t('noTasks'),
        printed: t('printed'),
        legend: {
          criticalPath: t('legend.criticalPath'),
          normal: t('legend.normal'),
          nearCritical: tTask('table.isNearCritical'),
          baseline: t('legend.baseline'),
          milestone: t('legend.milestone'),
          summary: t('legend.summary'),
          float: t('legend.float'),
          completion: t('legend.completion'),
          relationStyle: t('legend.relationStyle'),
          weekend: t('studio.zones.weekend'),
          holiday: t('studio.zones.holiday'),
          status: t(settings.statusLine === 'progress' ? 'statusLine_progress' : 'studio.bars.statusLine'),
        },
        tableHeaders,
        today: t('today', { defaultValue: 'Vandaag' }),
        statusDate: t('statusDateLabel', { defaultValue: 'Statusdatum' }),
        progressDate: t('progressDateLabel', { defaultValue: 'Voortgangsdatum' }),
        projectStart: t('projectStart'),
        projectEnd: t('projectEnd'),
        projectDuration: t('projectDuration'),
        daySuffix,
        fixedAmount,
      },
      localizedMonths: getLocalizedMonths(locale),
      localizedMonthsShort: getLocalizedMonthsShort(locale),
      locale,
      projectStartDate: project.startDate,
      projectEndDate: project.endDate,
      projectAuthor: project.author,
      dateNotation,
      timeNotation,
      weekStartDay,
      contractWeekStart: contractStart,
      compressNonWorkdays: settings.compressNonWorkdays,
      timelineColumns: settings.timelineColumns,
      reportFontScale: settings.reportFontScale,
      fontFamily: fontStack,
      drivingSequenceIds: knownDrivingSequenceIds(cpmResult),
      barColorSelection,
      activityCodeTypes: fieldCtx.activityCodeTypes,
      customFieldDefs: fieldCtx.customFieldDefs,
      taskTypeLabels,
      customTaskTypes,
      barColorNoneLabel: tTask('structure.none'),
      statusLine: settings.statusLine,
      statusDate: project.statusDate,
      resources,
      assignments,
      baselineOverlay,
      baselineComparisons,
      baselineNames,
      ...rowFields,
      curveLabels,
      curveColumnWidth,
      columnWidths,
      unitsValueWidth,
      tableColumns,
      numberLocale: locale,
      durationDisplay,
      phaseUnit,
      durationSuffixes,
      calendars,
      workdayDurationMeasure,
      barColorsLegendLabels: {
        criticalOutline: t('legend.criticalOutline'),
        wbsLevel: (level: number) => t('legend.wbsLevel', { level }),
        categoriesMore: (count: number) => t('legend.categoriesMore', { count }),
      },
    };
  }, [fontReady, noSelection, settings.showFloat, settings.showWeekends, settings.showLegend,
    settings.showTaskNames, settings.showCompletion, settings.showBarDates, barDateWords, i18n, settings.showBaselineOverlay, settings.autoFit, settings.customZoom,
    settings.paperSize, settings.orientation, settings.truncateTaskNames, settings.taskNameColumnWidth,
    settings.compressNonWorkdays, settings.timelineColumns, settings.reportFontScale, settings.statusLine,
    project.company, project.logo, settings.zones, settings.legendGroups, settings.logoSize, contactLines, autoNameWidth, t, tTask, tableHeaders, daySuffix, fixedAmount, locale, project.startDate,
    project.endDate, contractStart, project.author, project.statusDate, dateNotation, timeNotation, weekStartDay, cpmResult, barColorSelection,
    fieldCtx.activityCodeTypes, fieldCtx.customFieldDefs, taskTypeLabels, customTaskTypes, resources, assignments, baselineOverlay,
    baselineComparisons, baselineNames, columnWidths, unitsValueWidth, tableColumns, durationDisplay, phaseUnit, durationSuffixes, calendars,
    workdayDurationMeasure, fontStack, rowFields, resource, curveLabels, curveColumnWidth, tasks.length, rowSource.window, reportRows]);
}
