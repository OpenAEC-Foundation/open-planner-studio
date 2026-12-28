import type { TFunction } from 'i18next';
import type { AppState } from '@/state/appStoreFactory';
import type { Company } from '@/types/library';
import type { Project } from '@/types/project';
import type { AssignmentCurveState } from '@/engine/contour/curveState';
import type { ViewContext } from '@/engine/view/filterEval';
import type { ResourceType } from '@/types/resource';
import type { BarDateWords } from '@/engine/renderer/barDateLabel';
import { companyManagesStyle } from '@/state/projectCompanyBinding';
import { phaseDurationUnit } from '@/state/phaseDurationUnit';
import { recordedGridBinding } from '@/state/recordedDatesSelectors';
import { createTaskGridAdapterDomain, type TaskGridAdapterDomain } from '@/engine/taskGrid/taskGridAdapter';
import { resolveColumnLabel } from '@/engine/taskGrid/columnLabel';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { knownDrivingSequenceIds } from '@/engine/scheduler/drivingInfo';
import { varianceWorkDays } from '@/engine/variance';
import { createBaselineOldDayCheck } from '@/engine/baselineOldDay';
import { buildBaselineLayers, buildBaselineOverlay, comparisonOverlays } from '@/types/baseline';
import { contractWeekStart } from '@/utils/contractWeeks';
import { contactFooterLines } from '@/utils/houseStyle';
import { durationSuffixesFrom, effectiveCalendarOf, effectiveDurationDisplay, effHoursPerDay, profileCountsWorkdays } from '@/utils/taskDuration';
import { lagHoursPerDayOf } from '@/utils/lagFormat';
import { localizedMonths } from '@/utils/monthLabel';
import type { ReportSettings } from '@/utils/reportSettings';
import { taskTypeLabelsOf } from '@/i18n/taskTypeLabels';
import { reportFontStack, type ReportFontChoice } from '@/services/pdf/reportFont';
import type { ReportTextMetrics } from '@/services/pdf/reportTextMeasure';
import {
  buildPrintRows, createTableColumnMeasureCache, curveCellFont, measureCurveColumnWidth, measureTableColumnWidths, measureTaskNameColumnWidth,
  measureUnitsValueWidth, nameCellFont,
  type PrintOptions, type PrintTableColumn, type TableHeaderLabels,
} from './printPreview';
import { studioRowPrintFields, type StudioRowSource } from './studioRowSource';
import { reportBarColors } from './reportLayouts';

export interface ReportTranslations {
  report: TFunction<'report'>;
  common: TFunction<'common'>;
  task: TFunction<'task'>;
  language: string;
  dir: 'ltr' | 'rtl';
}

export function reportCompany({ project, companies }: { project: Project; companies: readonly Company[] }): Company | undefined {
  return companies.find(c => c.id === project.companyId && companyManagesStyle(project, c));
}

export function reportProjectOf(project: Project, company: Company | undefined): Project {
  return company?.style
    ? { ...project, company: company.name, contact: company.style.contact, logo: company.style.logo }
    : project;
}

export function resourceTypeLabelsOf(tCommon: TFunction<'common'>): Partial<Record<ResourceType, string>> {
  return {
    LABOR: tCommon('resource.type.labor'), CREW: tCommon('resource.type.crew'),
    SUBCONTRACTOR: tCommon('resource.type.subcontractor'), EQUIPMENT: tCommon('resource.type.equipment'),
    MATERIAL: tCommon('resource.type.material'), COST: tCommon('resource.type.cost'),
  };
}

export function reportLayoutCtxOf(
  state: Pick<AppState, 'activityCodeTypes' | 'customFieldDefs' | 'customTaskTypes' | 'resources' | 'assignments'>,
  tr: ReportTranslations,
): ViewContext {
  return {
    activityCodeTypes: state.activityCodeTypes, customFieldDefs: state.customFieldDefs, customTaskTypes: state.customTaskTypes,
    resources: state.resources, assignments: state.assignments, noneLabel: tr.task('structure.none'),
    resourceTypeLabels: resourceTypeLabelsOf(tr.common), taskTypeLabels: taskTypeLabelsOf(tr.task),
    taskTypeCollator: new Intl.Collator(tr.language, { numeric: true }),
  };
}

export function curveLabelsOf(tCommon: TFunction<'common'>, tTask: TFunction<'task'>): Record<AssignmentCurveState, string> {
  return {
    UNIFORM: tCommon('resource.curve.uniform'), FRONT_LOADED: tCommon('resource.curve.frontLoaded'),
    BACK_LOADED: tCommon('resource.curve.backLoaded'), BELL: tCommon('resource.curve.bell'),
    EARLY_PEAK: tCommon('resource.curve.earlyPeak'), LATE_PEAK: tCommon('resource.curve.latePeak'),
    DOUBLE_PEAK: tCommon('resource.curve.doublePeak'), TURTLE: tCommon('resource.curve.turtle'),
    contoured: tTask('properties.assignments.contoured'), imported: tTask('properties.assignments.importedCurve'),
  };
}

type ColumnDomainState = Pick<AppState,
  'tasks' | 'sequences' | 'assignments' | 'resources' | 'baselines' | 'activityCodeTypes' | 'customFieldDefs' | 'customTaskTypes'
  | 'project' | 'calendar' | 'calendars' | 'scheduleStale' | 'taskTypesVisible' | 'cpmResult' | 'recordedDates' | 'datesAsRecorded'
> & { ui: Pick<AppState['ui'], 'showTaskTypes' | 'dateNotation' | 'timeNotation' | 'durationDisplay'> };

export interface ReportColumnDomain {
  domain: TaskGridAdapterDomain;
  labelForColumn: (labelKey: string) => string;
}

export function reportColumnDomainOf(state: ColumnDomainState, tr: ReportTranslations): ReportColumnDomain {
  const { task: tTask, common: tCommon } = tr;
  const { project, calendar, calendars } = state;
  const labelForColumn = (labelKey: string) => resolveColumnLabel(labelKey, key => tTask(key, { defaultValue: key }));
  const calendarEngine = new CalendarEngine(calendar);
  const lagHoursPerDay = lagHoursPerDayOf(state.tasks, calendar, calendars, project.schedulingOptions?.lagCalendar);
  const countsWorkdays = profileCountsWorkdays(project);
  const domain = createTaskGridAdapterDomain({
    projectId: project.id,
    tasks: state.tasks,
    sequences: state.sequences,
    cpmResult: state.cpmResult,
    assignments: state.assignments,
    resources: state.resources,
    baselines: state.baselines,
    activityCodeTypes: state.activityCodeTypes,
    customFieldDefs: state.customFieldDefs,
    customTaskTypes: state.customTaskTypes,
    scheduleStale: state.scheduleStale,
    wbsAutoNumber: project.wbsAutoNumber === true,
    dateNotation: state.ui.dateNotation,
    timeNotation: state.ui.timeNotation,
    calendarOptions: [
      { value: '', label: tTask('properties.calendarProject') + ': ' + calendar.name },
      ...[calendar, ...calendars]
        .filter((item, index, all) => all.findIndex(candidate => candidate.id === item.id) === index)
        .map(item => ({ value: item.id, label: item.name })),
    ],
    durationDisplay: effectiveDurationDisplay(state.ui.durationDisplay, countsWorkdays),
    phaseUnit: phaseDurationUnit(project, calendar, calendars, state.datesAsRecorded ? state.recordedDates?.times : undefined),
    lagHoursPerDay: lagHoursPerDay.internal,
    externalLagHoursPerDay: lagHoursPerDay.external,
    workdayDurationMeasure: countsWorkdays,
    numberLocale: tr.language,
    effectiveHoursPerDay: task => effHoursPerDay(effectiveCalendarOf(task, calendar, calendars)),
    effectiveCalendar: task => effectiveCalendarOf(task, calendar, calendars),
    baselineVarianceDays: (fromIso, toIso, side) => varianceWorkDays(calendarEngine, fromIso, toIso, side),
    baselineOldDay: createBaselineOldDayCheck(calendar, calendars),
    ...recordedGridBinding(state.recordedDates, state.datesAsRecorded),
    taskTypesUnlocked: state.ui.showTaskTypes || state.taskTypesVisible,
    defaultWorkRule: project.defaultWorkRule,
    labelForColumn,
    labelForBoolean: value => tCommon(value ? 'yes' : 'no'),
    labelForText: (key, values) => key.startsWith('resource.curve.') || key.startsWith('duration.')
      || key.startsWith('recordedDates.')
      ? tCommon(key, { ...values, defaultValue: key })
      : tTask(key, { ...values, defaultValue: key }),
    textDirection: tr.dir,
  });
  return { domain, labelForColumn };
}

export type StudioPrintState = Pick<AppState,
  'tasks' | 'calendar' | 'calendars' | 'project' | 'companies' | 'cpmResult' | 'resources' | 'customTaskTypes' | 'assignments' | 'baselines'
  | 'activeBaselineId' | 'comparedBaselineIds' | 'activityCodeTypes' | 'customFieldDefs' | 'datesAsRecorded' | 'recordedDates'
> & { ui: Pick<AppState['ui'], 'dateNotation' | 'timeNotation' | 'weekStartDay' | 'barColorSelection' | 'durationDisplay'>; hasSelection: boolean };

export interface StudioFontMetrics {
  id: ReportFontChoice;
  metrics: ReportTextMetrics;
}

export interface StudioPrintInput {
  state: StudioPrintState;
  settings: ReportSettings;
  tableColumns: readonly PrintTableColumn[];
  font: StudioFontMetrics;
  rowSource: StudioRowSource;
  tr: ReportTranslations;
  measureCache?: ReturnType<typeof createTableColumnMeasureCache>;
}

export function studioPrintOptions(input: StudioPrintInput): PrintOptions {
  const { state, settings, tableColumns, font, rowSource, tr } = input;
  const { report: t, common: tCommon, task: tTask, language: locale } = tr;
  const { tasks, calendar, calendars, cpmResult, resources, customTaskTypes, assignments, ui } = state;
  const project = reportProjectOf(state.project, reportCompany(state));
  const { dateNotation, timeNotation, weekStartDay } = ui;
  const countsWorkdays = profileCountsWorkdays(state.project);
  const durationDisplay = effectiveDurationDisplay(ui.durationDisplay, countsWorkdays);
  const phaseUnit = phaseDurationUnit(state.project, calendar, calendars, state.datesAsRecorded ? state.recordedDates?.times : undefined);
  const durationSuffixes = durationSuffixesFrom(tCommon);
  const taskTypeLabels = taskTypeLabelsOf(tTask);
  const baselineLayers = buildBaselineLayers(state.baselines, state.activeBaselineId, state.comparedBaselineIds);
  const daySuffix = tCommon('duration.suffixDay');
  const fixedAmount = tTask('properties.assignments.amount');
  const tableHeaders: TableHeaderLabels = {
    wbs: t('tableHeaders.wbs'),
    taskName: t('tableHeaders.taskName'),
    unitsPerDay: tTask('properties.assignments.units'),
    curve: t('tableHeaders.curve'),
    start: t('tableHeaders.start'),
    end: t('tableHeaders.end'),
    duration: t('tableHeaders.duration'),
    completion: t('tableHeaders.completion', { defaultValue: 'Volt.' }),
  };
  const reportRows = rowSource.rows;
  const noSelection = !!settings.selectedOnly && !state.hasSelection;
  const resource = rowSource.resource;
  const rowFields = studioRowPrintFields(rowSource, { showDeps: settings.showDeps, showCritical: settings.showCritical });
  const fontStack = reportFontStack(font.id);
  const { metrics } = font;
  const assignmentColumns = !!rowFields.assignmentColumns;
  const rowAssignments = rowFields.rowAssignments;
  const curveLabels = curveLabelsOf(tCommon, tTask);
  const printRows = buildPrintRows(tasks, reportRows, assignmentColumns ? rowAssignments : undefined);
  const measureWith = (fontSpec: string) => (text: string) => metrics.measure(text, fontSpec);

  let curveColumnWidth: number | undefined;
  if (assignmentColumns && rowAssignments) {
    const cellLabels = new Set<string>();
    for (const a of rowAssignments.values()) cellLabels.add(a.curve === null ? '—' : (curveLabels[a.curve] ?? a.curve));
    curveColumnWidth = Math.max(
      measureCurveColumnWidth([t('tableHeaders.curve')], measureWith(curveCellFont(true, fontStack))),
      measureCurveColumnWidth(cellLabels, measureWith(curveCellFont(false, fontStack))),
    );
  }
  const autoNameWidth = settings.truncateTaskNames
    ? undefined
    : measureTaskNameColumnWidth(printRows, (text, bold) => metrics.measure(text, nameCellFont(bold, fontStack)));
  const columnWidths = measureTableColumnWidths(
    printRows,
    {
      showCompletion: settings.showCompletion, assignmentColumns, dateNotation, timeNotation, numberLocale: locale, tableHeaders,
      labels: { daySuffix, fixedAmount }, durationDisplay, phaseUnit, durationSuffixes, calendar, calendars, tableColumns,
      fontFamily: fontStack,
    },
    (text, fontSpec) => metrics.measure(text, fontSpec),
    input.measureCache ?? createTableColumnMeasureCache(),
  );
  const unitsValueWidth = assignmentColumns
    ? measureUnitsValueWidth(printRows, { numberLocale: locale, labels: { fixedAmount }, fontFamily: fontStack }, (text, fontSpec) => metrics.measure(text, fontSpec))
    : undefined;
  const barDateWords: BarDateWords = {
    range: (start, finish) => tTask('barDates.range', { start, finish }),
    from: start => tTask('barDates.from', { start }),
    until: finish => tTask('barDates.until', { finish }),
  };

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
    rtl: tr.dir === 'rtl',
    showBaselineOverlay: settings.showBaselineOverlay,
    autoFit: settings.autoFit,
    customZoom: settings.customZoom,
    paperSize: settings.paperSize,
    orientation: settings.orientation,
    companyName: project.company,
    ...(project.logo ? { logo: project.logo, logoSize: settings.logoSize } : {}),
    contactLines: contactFooterLines(project.company, project.contact),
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
    localizedMonths: localizedMonths(locale, 'long'),
    localizedMonthsShort: localizedMonths(locale, 'short'),
    locale,
    projectStartDate: project.startDate,
    projectEndDate: project.endDate,
    projectAuthor: project.author,
    dateNotation,
    timeNotation,
    weekStartDay,
    contractWeekStart: contractWeekStart(project),
    compressNonWorkdays: settings.compressNonWorkdays,
    timelineColumns: settings.timelineColumns,
    reportFontScale: settings.reportFontScale,
    fontFamily: fontStack,
    drivingSequenceIds: knownDrivingSequenceIds(cpmResult),
    barColorSelection: reportBarColors(settings, ui.barColorSelection),
    activityCodeTypes: state.activityCodeTypes,
    customFieldDefs: state.customFieldDefs,
    taskTypeLabels,
    customTaskTypes,
    barColorNoneLabel: tTask('structure.none'),
    statusLine: settings.statusLine,
    statusDate: project.statusDate,
    resources,
    assignments,
    baselineOverlay: buildBaselineOverlay(state.baselines, state.activeBaselineId),
    baselineComparisons: comparisonOverlays(baselineLayers),
    baselineNames: Object.fromEntries(baselineLayers.map(l => [l.slot, l.name])) as Partial<Record<0 | 1 | 2, string>>,
    ...rowFields,
    curveLabels,
    curveColumnWidth,
    columnWidths,
    unitsValueWidth,
    tableColumns: [...tableColumns],
    numberLocale: locale,
    durationDisplay,
    phaseUnit,
    durationSuffixes,
    calendars,
    workdayDurationMeasure: countsWorkdays,
    barColorsLegendLabels: {
      criticalOutline: t('legend.criticalOutline'),
      wbsLevel: (level: number) => t('legend.wbsLevel', { level }),
      categoriesMore: (count: number) => t('legend.categoriesMore', { count }),
    },
  };
}
