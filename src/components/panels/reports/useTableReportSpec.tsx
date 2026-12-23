import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useAppStore } from '@/state/appStore';
import { useDisplayDate } from '@/hooks/displayDate';
import type { ResourceType } from '@/types/resource';
import { localTodayIso } from '@/utils/dateUtils';
import { makeMonthLabeler } from '@/utils/monthLabel';
import { fixedAmountText, formatReportNumber, formatSignedReportNumber, localizeDecimalPoint } from '@/utils/reportNumber';
import type { ReportType, TableReportOptions } from '@/utils/reportSettings';
import type { ReportingPeriod } from '@/engine/reports';
import { isTableReportType } from '@/utils/reportSettings';
import { filterLevel } from '@/engine/view/filterEval';
import { solveOptionsFor } from '@/engine/scheduler/solveInput';
import { SEQUENCE_TYPE_OPTIONS } from '@/types/sequence';
import { formatLagShort } from '@/utils/lagFormat';
import { parseableHourSuffix } from '@/utils/durationFormat';
import { useEffectiveDurationDisplay } from '@/hooks/useDurationMeasure';
import { useDateMarkerLabel, useDateMarkerLegend, useDateMarkersShown, type DateMarkerLabel } from '@/hooks/useDateMarkers';
import { dateMarkerFor, type DateMarkerSide } from '@/utils/dateMarkers';
import {
  durationSuffixesFrom, formatMeasuredDurationText, formatWorkDaysText, type MeasuredDuration,
} from '@/utils/taskDuration';
import type { InstantSide } from '@/engine/calendar/workdayRules';
import type { TaskDateLabelOptions } from '@/utils/taskDateLabel';
import { constraintDateField, taskDateFieldSide } from '@/state/migrations/minuteModel';
import {
  makeTaskDateLabeler,
  type ReportContext, type SolvedReportContext, type LookAheadRow, type CriticalRow, type ProgressRow, type HealthCheck, type HealthItem, type HealthLag,
  type DcmaMetric, DCMA_DAYS, type ResourceLoadingRow, type ResourceAssignmentRow, type WbsSummaryRow,
  computeLookAhead, computeCriticalReport, computeProgressReport, computeScheduleHealth,
  computeResourceLoading, computeResourceAssignments, computeWbsSummary, computeProgressCurve, curvePercentTicks, type ProgressCurveRiskRow,
  narrowReportContext, scopedActivityCounts,
} from '@/engine/reports';
import type { CurveChartSpec } from '@/services/pdf/pdfCurveChart';
import type { TableReportTaskScope } from './useTableReportTaskScope';
import { scopeNoteCountOptions, type TableReportScopeLabel } from './tableReportScope';
import { REPORT_COLORS, section, type ReportColumn, type ReportSummaryItem, type TableReportSpec } from './tableReportSpec';

type T = TFunction<'report'>;
type DD = ReturnType<typeof useDisplayDate> & {
  num: (n: number) => string;
  fixedAmount: (amount: number | undefined) => string;
  signed: (n: number) => string;
  lagText: (lag: HealthLag) => string;
  taskDate: (taskId: string, value: string | undefined, side: InstantSide, opts?: TaskDateLabelOptions) => string;
  duration: (duration: MeasuredDuration, hoursPerDay: number) => string;
  remaining: (duration: MeasuredDuration, hoursPerDay: number) => string;
  workDays: (days: number) => string;
  marker: (taskId: string, side: DateMarkerSide) => DateMarkerLabel | undefined;
};

const RESOURCE_TYPE_KEY = {
  LABOR: 'resource.type.labor',
  EQUIPMENT: 'resource.type.equipment',
  MATERIAL: 'resource.type.material',
  SUBCONTRACTOR: 'resource.type.subcontractor',
  CREW: 'resource.type.crew',
  COST: 'resource.type.cost',
} as const satisfies Record<ResourceType, string>;

const pct = (c: number) => `${Math.round(c * 100)}%`;
const floatColor = (tf: number) => (tf < 0 ? REPORT_COLORS.error : tf === 0 ? REPORT_COLORS.warn : undefined);

function useReportContext(): { ctx: SolvedReportContext; stale: boolean } {
  const tasks = useAppStore(s => s.tasks);
  const sequences = useAppStore(s => s.sequences);
  const resources = useAppStore(s => s.resources);
  const assignments = useAppStore(s => s.assignments);
  const calendar = useAppStore(s => s.calendar);
  const calendars = useAppStore(s => s.calendars);
  const cpmResult = useAppStore(s => s.cpmResult);
  const baselines = useAppStore(s => s.baselines);
  const activeBaselineId = useAppStore(s => s.activeBaselineId);
  const statusDate = useAppStore(s => s.project.statusDate);
  const progressMode = useAppStore(s => s.project.progressMode);
  const schedulingOptions = useAppStore(s => s.project.schedulingOptions);
  const schedulingProfile = useAppStore(s => s.project.schedulingProfile);
  const startDate = useAppStore(s => s.project.startDate);
  const endDate = useAppStore(s => s.project.endDate);
  const stale = useAppStore(s => s.scheduleStale);
  const datesAsRecorded = useAppStore(s => s.datesAsRecorded);
  const today = localTodayIso();
  const ctx = useMemo<SolvedReportContext>(() => ({
    tasks, sequences, resources, assignments, calendar, calendars, cpmResult,
    baseline: activeBaselineId ? baselines.find(b => b.id === activeBaselineId) ?? null : null,
    statusDate, today, datesAsRecorded,
    solveOptions: solveOptionsFor({ statusDate, progressMode, schedulingOptions, schedulingProfile, startDate, endDate }),
  }), [tasks, sequences, resources, assignments, calendar, calendars, cpmResult, baselines, activeBaselineId, statusDate, today, datesAsRecorded,
    progressMode, schedulingOptions, schedulingProfile, startDate, endDate]);
  return { ctx, stale };
}

function wbsCol<R extends { wbs: string }>(t: T): ReportColumn<R> {
  return { key: 'wbs', header: t('tableReports.common.wbs'), width: 70, align: 'left', text: r => r.wbs };
}
function nameCol<R extends { name: string }>(t: T, width = 220): ReportColumn<R> {
  return { key: 'name', header: t('tableReports.common.name'), width, align: 'left', text: r => r.name };
}
function dateCol<R>(key: string, header: string, get: (r: R) => string | undefined, dd: DD, width = 95): ReportColumn<R> {
  return { key, header, width, align: 'left', text: r => dd.date(get(r)) || '—' };
}
function taskDateCol<R extends { taskId: string }>(
  key: string, header: string, get: (r: R) => string | undefined, side: InstantSide, dd: DD, width = 95,
): ReportColumn<R> {
  return { key, header, width, align: 'left', text: r => dd.taskDate(r.taskId, get(r), side) || '—' };
}
function shownDateCol<R extends { taskId: string }>(
  key: string, header: string, get: (r: R) => string | undefined, side: DateMarkerSide, dd: DD,
): ReportColumn<R> {
  return { ...taskDateCol(key, header, get, side === 'start' ? 'start' : 'end', dd), marker: r => dd.marker(r.taskId, side) };
}
function remainingCol<R extends { remaining: MeasuredDuration; hoursPerDay: number }>(t: T, dd: DD): ReportColumn<R> {
  return { key: 'remaining', header: t('tableReports.common.remaining'), width: 70, align: 'right', text: r => dd.remaining(r.remaining, r.hoursPerDay) };
}
function completionCol<R extends { completion: number }>(t: T): ReportColumn<R> {
  return { key: 'completion', header: t('tableReports.common.completion'), width: 60, align: 'right', text: r => pct(r.completion) };
}
function tfCol<R extends { totalFloat: number }>(t: T, dd: DD): ReportColumn<R> {
  return {
    key: 'tf', header: t('tableReports.common.totalFloat'), width: 70, align: 'right',
    text: r => dd.num(r.totalFloat), color: r => floatColor(r.totalFloat), bold: r => r.totalFloat < 0,
  };
}
function statusCol<R>(t: T, text: (r: R) => string, color: (r: R) => string | undefined, width = 110): ReportColumn<R> {
  return { key: 'status', header: t('tableReports.common.status'), width, align: 'left', text, color, bold: () => true };
}
function criticalCol<R extends { isCritical: boolean; isNearCritical: boolean }>(t: T): ReportColumn<R> {
  return {
    key: 'critical', header: t('tableReports.common.critical'), width: 95, align: 'left',
    text: r => (r.isCritical ? t('tableReports.common.yes') : r.isNearCritical ? t('tableReports.common.nearCritical') : ''),
    color: r => (r.isCritical ? REPORT_COLORS.error : r.isNearCritical ? REPORT_COLORS.warn : undefined),
    bold: r => r.isCritical,
  };
}

const LOOK_AHEAD_COLOR: Record<LookAheadRow['status'], string> = {
  overdue: REPORT_COLORS.error, lateStart: REPORT_COLORS.warn, inProgress: REPORT_COLORS.info, starting: REPORT_COLORS.ok,
};
const PROGRESS_COLOR: Record<ProgressRow['status'], string> = {
  complete: REPORT_COLORS.ok, inProgress: REPORT_COLORS.info, notStarted: REPORT_COLORS.muted,
  overdueStart: REPORT_COLORS.warn, overdueFinish: REPORT_COLORS.error,
};
const SEVERITY_COLOR: Record<HealthCheck['severity'], string> = {
  error: REPORT_COLORS.error, warning: REPORT_COLORS.warn, info: REPORT_COLORS.info,
};

function commonNotes(t: T, dd: DD, ctx: ReportContext, stale: boolean, statusDateMissing?: boolean): string[] {
  const notes: string[] = [];
  if (!ctx.cpmResult || ctx.cpmResult.error) notes.push(t('tableReports.notCalculatedNote'));
  else if (stale) notes.push(t('tableReports.staleNote'));
  if (statusDateMissing) notes.push(t('tableReports.statusDateMissingNote', { date: dd.date(ctx.today) }));
  return notes;
}

function scopeNote(t: T, reportType: ReportType, options: TableReportOptions, ctx: ReportContext, label: TableReportScopeLabel | null): string | null {
  if (!label || !ctx.scope) return null;
  const counts = scopedActivityCounts(ctx, scopeNoteCountOptions(reportType, options));
  return label.kind === 'view'
    ? t('tableReports.taskSource.noteView', counts)
    : t('tableReports.taskSource.noteLayout', { ...counts, name: label.name });
}

function resourcesText(names: string[]): string {
  if (names.length <= 2) return names.join(', ');
  return `${names.slice(0, 2).join(', ')} +${names.length - 2}`;
}

function periodSubtitle(t: T, dd: DD, from: string, to: string, preset?: ReportingPeriod['preset']): string {
  const base = `${t('tableReports.period')}: ${dd.date(from)} – ${dd.date(to)}`;
  return preset === 'project' ? `${base} · ${t('tableReports.periodPresets.project')}` : base;
}

function buildLookAhead(ctx: ReportContext, o: TableReportOptions, t: T, dd: DD, stale: boolean): TableReportSpec {
  const r = computeLookAhead(ctx, { period: o.lookAheadPeriod, nearCriticalDays: o.nearCriticalDays });
  const p = 'tableReports.lookAhead';
  const columns: ReportColumn<LookAheadRow>[] = [
    wbsCol(t), nameCol(t),
    shownDateCol('start', t('tableReports.common.start'), r => r.start, 'start', dd),
    shownDateCol('finish', t('tableReports.common.finish'), r => r.finish, 'finish', dd),
    remainingCol(t, dd), completionCol(t), tfCol(t, dd), criticalCol(t),
    { key: 'resources', header: t('tableReports.common.resources'), width: 150, align: 'left', text: r => resourcesText(r.resources) },
    statusCol(t, r => t(`tableReports.lookAhead.status_${r.status}`), r => LOOK_AHEAD_COLOR[r.status], 120),
  ];
  return {
    title: t(`${p}.title`),
    subtitle: periodSubtitle(t, dd, r.from, r.to, o.lookAheadPeriod.preset),
    notes: commonNotes(t, dd, ctx, stale, r.statusDateMissing),
    summary: [
      { label: t(`${p}.total`), value: String(r.counts.total) },
      { label: t(`${p}.status_overdue`), value: String(r.counts.overdue), color: r.counts.overdue ? REPORT_COLORS.error : undefined },
      { label: t(`${p}.status_inProgress`), value: String(r.counts.inProgress) },
      { label: t(`${p}.status_lateStart`), value: String(r.counts.lateStart), color: r.counts.lateStart ? REPORT_COLORS.warn : undefined },
      { label: t(`${p}.status_starting`), value: String(r.counts.starting) },
      { label: t('tableReports.common.critical'), value: String(r.counts.critical), color: r.counts.critical ? REPORT_COLORS.error : undefined },
      { label: t('tableReports.common.nearCritical'), value: String(r.counts.nearCritical), color: r.counts.nearCritical ? REPORT_COLORS.warn : undefined },
    ],
    sections: [section<LookAheadRow>({ key: 'rows', columns, rows: r.rows, emptyText: t(`${p}.empty`) })],
    fileSuffix: t('fileSuffix.lookAhead'),
  };
}

function buildCritical(ctx: ReportContext, o: TableReportOptions, t: T, dd: DD, stale: boolean): TableReportSpec {
  const r = computeCriticalReport(ctx, { nearCriticalDays: o.nearCriticalDays });
  const p = 'tableReports.critical';
  const columns: ReportColumn<CriticalRow>[] = [
    wbsCol(t), nameCol(t, 260),
    shownDateCol('start', t('tableReports.common.start'), r => r.start, 'start', dd),
    shownDateCol('finish', t('tableReports.common.finish'), r => r.finish, 'finish', dd),
    remainingCol(t, dd), tfCol(t, dd),
    { key: 'ff', header: t('tableReports.common.freeFloat'), width: 70, align: 'right', text: r => dd.num(r.freeFloat) },
    { key: 'path', header: t(`${p}.floatPath`), width: 60, align: 'right', text: r => (r.floatPath === undefined ? '—' : String(r.floatPath)) },
    statusCol(t, r => t(`tableReports.critical.status_${r.status}`), r => (r.status === 'critical' ? REPORT_COLORS.error : REPORT_COLORS.warn)),
  ];
  return {
    title: t(`${p}.title`),
    subtitle: t(`${p}.subtitle`, { days: o.nearCriticalDays }),
    notes: commonNotes(t, dd, ctx, stale),
    summary: [
      { label: t(`${p}.status_critical`), value: String(r.counts.critical), color: r.counts.critical ? REPORT_COLORS.error : undefined },
      { label: t(`${p}.status_nearCritical`), value: String(r.counts.nearCritical), color: r.counts.nearCritical ? REPORT_COLORS.warn : undefined },
      { label: t(`${p}.paths`), value: String(r.pathCount) },
      { label: t('tableReports.health.leaves'), value: String(r.counts.leaves) },
    ],
    sections: [section<CriticalRow>({ key: 'rows', columns, rows: r.rows, emptyText: t(`${p}.empty`) })],
    fileSuffix: t('fileSuffix.critical'),
  };
}

function buildProgress(ctx: ReportContext, o: TableReportOptions, t: T, dd: DD, stale: boolean): TableReportSpec {
  const r = computeProgressReport(ctx, { period: o.progressPeriod, nearCriticalDays: o.nearCriticalDays });
  const p = 'tableReports.progress';
  const s = r.summary;
  const columns: ReportColumn<ProgressRow>[] = [
    wbsCol(t), nameCol(t),
    taskDateCol('baselineFinish', t(`${p}.baselineFinish`), r => r.baselineFinish, 'end', dd),
    shownDateCol('finish', t(`${p}.forecastFinish`), r => r.finish, 'finish', dd),
    completionCol(t), remainingCol(t, dd), tfCol(t, dd), criticalCol(t),
    statusCol(t, r => t(`tableReports.progress.status_${r.status}`), r => PROGRESS_COLOR[r.status], 130),
  ];
  const sec = (key: 'completed' | 'inProgress' | 'startingNext' | 'overdue' | 'critical', rows: ProgressRow[]) =>
    section<ProgressRow>({ key, heading: t(`tableReports.progress.sections.${key}`), columns, rows, emptyText: t(`${p}.empty`) });
  const varianceColor = s.finishVarianceDays === undefined ? undefined
    : s.finishVarianceDays > 0 ? REPORT_COLORS.error : s.finishVarianceDays < 0 ? REPORT_COLORS.info : REPORT_COLORS.ok;
  const summary: ReportSummaryItem[] = [
    { label: t('tableReports.statusDate'), value: dd.date(s.statusDate) },
    { label: t('tableReports.period'), value: `${dd.date(s.periodFrom)} – ${dd.date(s.periodTo)}` },
    { label: t(`${p}.lookAheadUntil`), value: dd.date(s.lookAheadTo) },
    { label: t(`${p}.baselineFinish`), value: dd.date(s.baselineFinish) || '—' },
    { label: t(`${p}.forecastFinish`), value: dd.date(s.forecastFinish) || '—' },
    { label: t(`${p}.finishVariance`), value: s.finishVarianceDays === undefined ? '—' : dd.signed(s.finishVarianceDays), color: varianceColor },
    { label: `${t(`${p}.planned`)} ${t(`${p}.plannedBasis_${s.plannedBasis}`)}`, value: `${dd.num(s.plannedPct)}%` },
    { label: t(`${p}.actual`), value: `${dd.num(s.actualPct)}%`, color: s.actualPct + 0.05 < s.plannedPct ? REPORT_COLORS.error : REPORT_COLORS.ok },
    { label: t(`${p}.status_complete`), value: `${s.counts.complete} / ${s.counts.total}` },
    { label: t(`${p}.status_inProgress`), value: String(s.counts.inProgress) },
    { label: t(`${p}.status_notStarted`), value: String(s.counts.notStarted) },
    { label: t(`${p}.overdue`), value: String(s.counts.overdue), color: s.counts.overdue ? REPORT_COLORS.error : undefined },
    { label: t('tableReports.common.critical'), value: String(s.counts.critical), color: s.counts.critical ? REPORT_COLORS.error : undefined },
  ];
  return {
    title: t(`${p}.title`),
    notes: commonNotes(t, dd, ctx, stale, s.statusDateMissing),
    summary,
    sections: [
      sec('completed', r.completedInPeriod),
      sec('inProgress', r.inProgress),
      sec('startingNext', r.startingNext),
      sec('overdue', r.overdue),
      sec('critical', r.critical),
    ],
    fileSuffix: t('fileSuffix.progress'),
  };
}

const CURVE_COLORS = {
  planned: REPORT_COLORS.info,
  actual: REPORT_COLORS.warn,
  band: REPORT_COLORS.ok,
  marker: REPORT_COLORS.error,
} as const;

function buildProgressCurve(ctx: SolvedReportContext, o: TableReportOptions, t: T, dd: DD, stale: boolean, locale: string): TableReportSpec {
  const r = computeProgressCurve(ctx, o.progressCurveWeighting === 'cost'
    ? { weighting: 'cost', loadOptions: ctx.solveOptions.schedulingOptions }
    : { weighting: 'workDays' });
  const p = 'tableReports.progressCurve';
  const notes = commonNotes(t, dd, ctx, stale, r.statusDateMissing);
  const notPositiveTotal = r.costNotPositiveTotal;
  const notPositive = notPositiveTotal !== undefined;
  const nearZeroTotal = r.costNearZeroTotal;
  const nearZero = nearZeroTotal !== undefined;
  const missingKey = nearZero ? 'costNearZero' : notPositive ? 'costNotPositive' : 'noCost';
  if (r.costMissing) {
    notes.push(nearZero ? t(`${p}.costNearZeroNote`, { total: new Intl.NumberFormat(locale, { maximumSignificantDigits: 3 }).format(nearZeroTotal) })
      : notPositive ? t(`${p}.costNotPositiveNote`, { total: dd.num(notPositiveTotal) }) : t(`${p}.noCostNote`));
  } else {
    if (!r.hasBaseline) notes.push(t(`${p}.noBaselineNote`));
    if (!r.hasProgress) notes.push(t(`${p}.noProgressNote`));
  }

  const behind = r.actualPct + 0.05 < r.plannedPct;
  const m = r.nextMilestone;
  const milestoneWhen = !m ? t(`${p}.noMilestone`)
    : m.daysUntil === 0 ? `${dd.date(m.day)} · ${t(`${p}.milestoneToday`)}`
    : m.daysUntil > 0 ? `${dd.date(m.day)} · ${t(`${p}.milestoneIn`, { count: m.daysUntil })}`
    : `${dd.date(m.day)} · ${t(`${p}.milestoneAgo`, { count: -m.daysUntil })}`;
  const kpis = [
    r.costMissing
      ? { label: t(`${p}.kpiComplete`), value: '—', detail: t(`${p}.${missingKey}Kpi`) }
      : {
        label: t(`${p}.kpiComplete`),
        value: `${dd.num(r.actualPct)}%`,
        detail: t(`${p}.kpiPlanned_${r.plannedBasis}`, { value: `${dd.num(r.plannedPct)}%` }),
        color: behind ? REPORT_COLORS.error : REPORT_COLORS.ok,
      },
    ...(r.cost ? [{
      label: t(`${p}.kpiEarnedCost`),
      value: dd.num(r.cost.actual),
      detail: t(`${p}.kpiCostDetail`, { planned: dd.num(r.cost.planned) }),
      color: behind ? REPORT_COLORS.error : REPORT_COLORS.ok,
    }] : []),
    {
      label: t(`${p}.kpiLate`),
      value: String(r.lateTasks.count),
      detail: t(`${p}.kpiLateCritical`, { value: String(r.lateTasks.critical) }),
      color: r.lateTasks.count > 0 ? REPORT_COLORS.error : REPORT_COLORS.ok,
    },
    {
      label: t(`${p}.kpiNegativeFloat`),
      value: String(r.negativeFloat.count),
      detail: r.negativeFloat.minDays === undefined ? '—' : t(`${p}.kpiLargest`, { value: dd.workDays(r.negativeFloat.minDays) }),
      color: r.negativeFloat.count > 0 ? REPORT_COLORS.error : REPORT_COLORS.ok,
    },
    {
      label: t(`${p}.kpiNextMilestone`),
      value: m ? m.name : '—',
      detail: milestoneWhen,
      color: m && m.daysUntil < 0 ? REPORT_COLORS.error : undefined,
    },
  ];

  let chart: CurveChartSpec | undefined;
  if (r.axis && !r.costMissing) {
    const monthLabel = makeMonthLabeler(locale);
    const series: CurveChartSpec['series'] = [];
    if (r.plannedCurve) {
      const label = t(r.plannedEstimate ? `${p}.seriesPlannedEstimate` : `${p}.seriesPlanned`);
      series.push({ key: 'planned', label, color: CURVE_COLORS.planned, dashed: true, points: r.plannedCurve });
    }
    if (!r.lateCurve) series.push({ key: 'early', label: t(`${p}.seriesEarly`), color: CURVE_COLORS.band, points: r.earlyCurve });
    series.push({ key: 'actual', label: t(r.cost ? `${p}.seriesActualEstimate` : `${p}.seriesActual`), color: CURVE_COLORS.actual, points: r.actualCurve });
    chart = {
      from: r.axis.from,
      to: r.axis.to,
      series,
      band: r.lateCurve ? { key: 'band', label: t(r.hasCredits ? `${p}.bandCredits` : `${p}.band`), color: CURVE_COLORS.band, upper: r.earlyCurve, lower: r.lateCurve } : undefined,
      marker: { day: r.statusDate, label: t('tableReports.statusDate'), color: CURVE_COLORS.marker },
      xTicks: r.ticks.map(tk => ({ day: tk.day, label: tk.kind === 'month' ? monthLabel(tk.day) : dd.date(tk.day) })),
      yTicks: curvePercentTicks([r.plannedCurve, r.earlyCurve, r.lateCurve, r.actualCurve]).map(v => ({ pct: v, label: `${dd.num(v)}%` })),
      ariaLabel: t(`${p}.chartLabel`),
      footnotes: r.cost
        ? [
          t(`${p}.costActualFootnote`),
          t(`${p}.costFootnote`, { total: dd.num(r.cost.total) }),
          ...(r.plannedCurve ? [t(r.plannedEstimate ? `${p}.costBaselineEstimateFootnote` : `${p}.costBaselineSavedFootnote`)] : []),
          ...(r.hasCredits && r.lateCurve ? [t(`${p}.creditBandFootnote`)] : []),
        ]
        : [t(`${p}.actualFootnote`)],
    };
  }

  const columns: ReportColumn<ProgressCurveRiskRow>[] = [
    wbsCol(t), nameCol(t),
    taskDateCol('baselineFinish', t('tableReports.progress.baselineFinish'), r => r.baselineFinish, 'end', dd),
    shownDateCol('finish', t('tableReports.progress.forecastFinish'), r => r.finish, 'finish', dd),
    {
      key: 'variance', header: t('tableReports.progress.finishVariance'), width: 80, align: 'right',
      text: r => (r.finishVarianceDays === undefined ? '—' : dd.signed(r.finishVarianceDays)),
      color: r => (r.finishVarianceDays !== undefined && r.finishVarianceDays > 0 ? REPORT_COLORS.error : undefined),
      bold: r => r.finishVarianceDays !== undefined && r.finishVarianceDays > 0,
    },
    tfCol(t, dd),
    {
      key: 'critical', header: t('tableReports.common.critical'), width: 70, align: 'left',
      text: r => (r.isCritical ? t('tableReports.common.yes') : ''), color: r => (r.isCritical ? REPORT_COLORS.error : undefined), bold: r => r.isCritical,
    },
    {
      key: 'late', header: t(`${p}.kpiLate`), width: 70, align: 'left',
      text: r => (r.late ? t('tableReports.common.yes') : ''), color: r => (r.late ? REPORT_COLORS.error : undefined),
    },
  ];
  const varianceColor = r.finishVarianceDays === undefined ? undefined
    : r.finishVarianceDays > 0 ? REPORT_COLORS.error : r.finishVarianceDays < 0 ? REPORT_COLORS.info : REPORT_COLORS.ok;
  return {
    title: t(`${p}.title`),
    subtitle: r.weighting === 'cost' ? t(`${p}.costSubtitle`) : undefined,
    notes,
    summary: [
      { label: t('tableReports.statusDate'), value: dd.date(r.statusDate) },
      ...(r.cost ? [{ label: t(`${p}.totalCost`), value: dd.num(r.cost.total) }] : []),
      { label: t('tableReports.progress.baselineFinish'), value: dd.date(r.baselineFinish) || '—' },
      { label: t('tableReports.progress.forecastFinish'), value: dd.date(r.forecastFinish) || '—' },
      { label: t('tableReports.progress.finishVariance'), value: r.finishVarianceDays === undefined ? '—' : dd.signed(r.finishVarianceDays), color: varianceColor },
    ],
    kpis,
    chart: { spec: chart, emptyText: t(!r.costMissing ? `${p}.emptyChart` : `${p}.${missingKey}Chart`) },
    sections: [section<ProgressCurveRiskRow>({ key: 'risk', heading: t(`${p}.riskHeading`), columns, rows: r.riskRows, emptyText: t(`${p}.riskEmpty`) })],
    fileSuffix: t('fileSuffix.progressCurve'),
  };
}

interface HealthSummaryRow { id: HealthCheck['id']; severity: HealthCheck['severity']; count: number }
interface HealthDetailRow { id: HealthCheck['id']; severity: HealthCheck['severity']; item: HealthItem }

function healthDateText(dd: DD, id: HealthCheck['id'], item: HealthItem, date: string): string {
  if (!item.taskId) return dd.date(date);
  const field = item.detail.constraintType ? constraintDateField(item.detail.constraintType) : null;
  const side: InstantSide = field ? taskDateFieldSide(field) : 'end';
  return dd.taskDate(item.taskId, date, side, { milestoneOwn: id === 'missedTask' });
}

function healthDetailText(t: T, dd: DD, id: HealthCheck['id'], item: HealthItem): string {
  const d = item.detail;
  const parts: string[] = [];
  if (d.reason) parts.push(t(`tableReports.health.reason_${d.reason}`));
  if (d.constraintType) parts.push(d.constraintType);
  if (d.relationType) parts.push(SEQUENCE_TYPE_OPTIONS.find(o => o.value === d.relationType)?.label ?? d.relationType);
  if (d.lag) parts.push(t('tableReports.health.detail_lag', { value: dd.lagText(d.lag) }));
  else if (d.days !== undefined) parts.push(t('tableReports.health.detail_days', { value: dd.num(d.days) }));
  if (d.float !== undefined) parts.push(t('tableReports.health.detail_float', { value: dd.num(d.float) }));
  if (d.date) parts.push(healthDateText(dd, id, item, d.date));
  return parts.join(' · ');
}

const DCMA_RESULT_COLOR: Record<DcmaMetric['result'], string> = {
  pass: REPORT_COLORS.ok, flag: REPORT_COLORS.warn, na: REPORT_COLORS.muted,
};

function dcmaValueText(m: DcmaMetric, dd: DD): string {
  if (m.value === undefined) return '';
  return m.norm.kind === 'minIndex' ? dd.num(m.value) : `${dd.num(m.value)}%`;
}

function dcmaNormText(t: T, dd: DD, m: DcmaMetric): string {
  const p = 'tableReports.health';
  switch (m.norm.kind) {
    case 'maxPercent': return m.norm.value === 0 ? t(`${p}.norm_none`) : t(`${p}.norm_maxPercent`, { value: dd.num(m.norm.value) });
    case 'minPercent': return t(`${p}.norm_minPercent`, { value: dd.num(m.norm.value) });
    case 'minIndex': return t(`${p}.norm_minIndex`, { value: dd.num(m.norm.value) });
    case 'test': return t(`${p}.norm_test`);
  }
}

function dcmaDetailText(t: T, dd: DD, m: DcmaMetric): string {
  const p = 'tableReports.health';
  if (m.naReason) return t(`${p}.na_${m.naReason}`);
  if (m.test) {
    return t(`${p}.test_detail`, {
      task: m.test.name, slip: dd.num(m.test.slipDays), end: m.test.endName, shift: dd.signed(m.test.endShiftDays),
    });
  }
  if (m.cpli) {
    return t(`${p}.cpli_detail`, {
      cpl: dd.num(m.cpli.criticalPathLength), tf: dd.signed(m.cpli.totalFloat), basis: t(`${p}.cpli_basis_${m.cpli.floatBasis}`),
    });
  }
  return '';
}

function buildHealth(ctx: ReportContext, o: TableReportOptions, t: T, dd: DD, stale: boolean): TableReportSpec {
  const r = computeScheduleHealth(ctx, {
    highFloatDays: o.healthHighFloatDays, longDurationDays: o.healthLongDurationDays,
    lagDays: o.healthLagDays, nearCriticalDays: o.nearCriticalDays,
  });
  const p = 'tableReports.health';
  const summaryRows: HealthSummaryRow[] = r.checks.map(c => ({ id: c.id, severity: c.severity, count: c.items.length }));
  const detailRows: HealthDetailRow[] = r.checks.flatMap(c => c.items.map(item => ({ id: c.id, severity: c.severity, item })));
  const sevColor = (row: { severity: HealthCheck['severity']; count?: number }) =>
    (row.count === 0 ? REPORT_COLORS.muted : SEVERITY_COLOR[row.severity]);
  const summaryColumns: ReportColumn<HealthSummaryRow>[] = [
    { key: 'check', header: t(`${p}.check`), width: 320, align: 'left', text: r => t(`${p}.check_${r.id}`) },
    { key: 'severity', header: t(`${p}.severity`), width: 110, align: 'left', text: r => t(`${p}.severity_${r.severity}`), color: sevColor, bold: r => r.count > 0 },
    { key: 'count', header: t(`${p}.count`), width: 80, align: 'right', text: r => String(r.count), color: sevColor, bold: r => r.count > 0 },
  ];
  const dcmaColor = (m: DcmaMetric) => DCMA_RESULT_COLOR[m.result];
  const dcmaColumns: ReportColumn<DcmaMetric>[] = [
    { key: 'point', header: t(`${p}.dcma_point`), width: 40, align: 'right', text: m => String(m.point) },
    { key: 'metric', header: t(`${p}.dcma_metric`), width: 250, align: 'left', text: m => t(`${p}.metric_${m.id}`, { days: DCMA_DAYS }) },
    { key: 'count', header: t(`${p}.count`), width: 60, align: 'right', text: m => (m.count === undefined ? '' : String(m.count)) },
    { key: 'base', header: t(`${p}.dcma_base`), width: 60, align: 'right', text: m => (m.base === undefined ? '' : String(m.base)) },
    { key: 'value', header: t(`${p}.dcma_value`), width: 70, align: 'right', text: m => dcmaValueText(m, dd), color: dcmaColor, bold: m => m.result === 'flag' },
    { key: 'norm', header: t(`${p}.dcma_norm`), width: 90, align: 'left', text: m => dcmaNormText(t, dd, m) },
    { key: 'result', header: t(`${p}.dcma_result`), width: 90, align: 'left', text: m => t(`${p}.result_${m.result}`), color: dcmaColor, bold: m => m.result !== 'na' },
    { key: 'detail', header: t(`${p}.detail`), width: 300, align: 'left', text: m => dcmaDetailText(t, dd, m) },
  ];
  const detailColumns: ReportColumn<HealthDetailRow>[] = [
    { key: 'check', header: t(`${p}.check`), width: 220, align: 'left', text: r => t(`${p}.check_${r.id}`), color: r => SEVERITY_COLOR[r.severity], bold: () => true },
    { key: 'wbs', header: t('tableReports.common.wbs'), width: 110, align: 'left', text: r => r.item.wbs },
    { key: 'name', header: t(`${p}.item`), width: 300, align: 'left', text: r => r.item.name },
    { key: 'detail', header: t(`${p}.detail`), width: 260, align: 'left', text: r => healthDetailText(t, dd, r.id, r.item) },
  ];
  return {
    title: t(`${p}.title`),
    subtitle: t(`${p}.subtitle`, { float: o.healthHighFloatDays, duration: o.healthLongDurationDays, lag: o.healthLagDays, near: o.nearCriticalDays }),
    notes: [...commonNotes(t, dd, ctx, stale), t(`${p}.dcma_note`, { tasks: r.dcma.incompleteCount, relations: r.dcma.relationCount })],
    summary: [
      { label: t(`${p}.summary_dcmaFlags`), value: String(r.dcma.flags), color: r.dcma.flags ? REPORT_COLORS.warn : REPORT_COLORS.ok },
      { label: t(`${p}.errors`), value: String(r.totals.errors), color: r.totals.errors ? REPORT_COLORS.error : REPORT_COLORS.ok },
      { label: t(`${p}.warnings`), value: String(r.totals.warnings), color: r.totals.warnings ? REPORT_COLORS.warn : undefined },
      { label: t(`${p}.infos`), value: String(r.totals.infos) },
      { label: t(`${p}.leaves`), value: String(r.leafCount) },
      { label: t(`${p}.relations`), value: String(r.relationCount) },
    ],
    sections: [
      section<DcmaMetric>({ key: 'dcma', heading: t(`${p}.dcma_section`), columns: dcmaColumns, rows: r.dcma.metrics }),
      section<HealthSummaryRow>({ key: 'summary', heading: t(`${p}.sectionSummary`), columns: summaryColumns, rows: summaryRows }),
      section<HealthDetailRow>({ key: 'details', heading: t(`${p}.sectionDetails`), columns: detailColumns, rows: detailRows, emptyText: t(`${p}.empty`) }),
    ],
    fileSuffix: t('fileSuffix.health'),
  };
}

function firstOfResourceGroup<R extends { resourceId: string }>(rows: R[], keyOf: (r: R) => string): Set<string> {
  const first = new Set<string>();
  let prev = '';
  for (const row of rows) {
    if (row.resourceId !== prev) first.add(keyOf(row));
    prev = row.resourceId;
  }
  return first;
}


function buildResourceLoading(ctx: SolvedReportContext, o: TableReportOptions, t: T, tCommon: TFunction<'common'>, dd: DD, stale: boolean, locale: string): TableReportSpec {
  const r = computeResourceLoading(ctx, { period: o.resourceLoadPeriod, bucket: o.resourceLoadBucket, onlyOverloaded: o.resourceLoadOnlyOverloaded });
  const p = 'tableReports.resourceLoading';
  const monthly = o.resourceLoadBucket === 'month';
  const rowKey = (row: ResourceLoadingRow) => `${row.resourceId}\u0000${row.bucketStart}`;
  const firstOfGroup = firstOfResourceGroup(r.rows, rowKey);
  const monthLabel = makeMonthLabeler(locale);
  const columns: ReportColumn<ResourceLoadingRow>[] = [
    { key: 'resource', header: t(`${p}.resource`), width: 180, align: 'left', text: row => (firstOfGroup.has(rowKey(row)) ? row.resourceName : ''), bold: () => true },
    { key: 'type', header: t(`${p}.type`), width: 100, align: 'left', text: row => (firstOfGroup.has(rowKey(row)) ? tCommon(RESOURCE_TYPE_KEY[row.resourceType]) : '') },
    monthly
      ? { key: 'month', header: t(`${p}.month`), width: 95, align: 'left', text: row => monthLabel(row.bucketStart) }
      : dateCol('week', t(`${p}.week`), row => row.bucketStart, dd),
    { key: 'required', header: t(`${p}.required`), width: 85, align: 'right', text: r => dd.num(r.required) },
    { key: 'available', header: t(`${p}.available`), width: 90, align: 'right', text: r => dd.num(r.available) },
    { key: 'variance', header: t(`${p}.variance`), width: 80, align: 'right', text: r => dd.signed(r.variance), color: r => (r.variance < 0 ? REPORT_COLORS.error : undefined), bold: r => r.variance < 0 },
    { key: 'peak', header: t(`${p}.peak`), width: 80, align: 'right', text: r => dd.num(r.peakDayLoad) },
    { key: 'overloaded', header: t(`${p}.overloaded`), width: 100, align: 'right', text: r => (r.overloaded ? String(r.overloadedDays) : ''), color: r => (r.overloaded ? REPORT_COLORS.error : undefined), bold: r => r.overloaded },
  ];
  const subtitleParts = [
    periodSubtitle(t, dd, r.from, r.to, o.resourceLoadPeriod.preset),
    t(`tableReports.options.aggregation_${o.resourceLoadBucket}`),
    ...(o.resourceLoadOnlyOverloaded ? [t('tableReports.options.onlyOverloaded')] : []),
  ];
  return {
    title: t(`${p}.title`),
    subtitle: subtitleParts.join(' · '),
    notes: commonNotes(t, dd, ctx, stale, r.statusDateMissing),
    summary: [
      { label: t(`${p}.resources`), value: String(r.counts.resources) },
      { label: t(monthly ? `${p}.months` : `${p}.weeks`), value: String(r.counts.buckets) },
      { label: t(monthly ? `${p}.overloadedMonths` : `${p}.overloadedWeeks`), value: String(r.counts.overloadedBuckets), color: r.counts.overloadedBuckets ? REPORT_COLORS.error : REPORT_COLORS.ok },
      { label: t(`${p}.overloadedResources`), value: String(r.counts.overloadedResources), color: r.counts.overloadedResources ? REPORT_COLORS.error : undefined },
    ],
    sections: [section<ResourceLoadingRow>({ key: 'rows', columns, rows: r.rows, emptyText: t(`${p}.empty`) })],
    fileSuffix: t('fileSuffix.resourceLoading'),
  };
}

function buildResourceAssignments(ctx: ReportContext, o: TableReportOptions, t: T, tCommon: TFunction<'common'>, tTask: TFunction<'task'>, dd: DD, stale: boolean): TableReportSpec {
  const r = computeResourceAssignments(ctx, { period: o.resourceAssignmentPeriod, includeCompleted: o.resourceAssignmentIncludeCompleted });
  const p = 'tableReports.resourceAssignments';
  const firstOfGroup = firstOfResourceGroup(r.rows, row => row.assignmentId);
  const columns: ReportColumn<ResourceAssignmentRow>[] = [
    { key: 'resource', header: t(`${p}.resource`), width: 170, align: 'left', text: row => (firstOfGroup.has(row.assignmentId) ? row.resourceName : ''), bold: () => true },
    { key: 'type', header: t('tableReports.resourceLoading.type'), width: 95, align: 'left', text: row => (firstOfGroup.has(row.assignmentId) ? tCommon(RESOURCE_TYPE_KEY[row.resourceType]) : '') },
    wbsCol(t), nameCol(t, 200),
    shownDateCol('start', t('tableReports.common.start'), r => r.start, 'start', dd),
    shownDateCol('finish', t('tableReports.common.finish'), r => r.finish, 'finish', dd),
    remainingCol(t, dd),
    { key: 'units', header: tTask('properties.assignments.units'), width: 75, align: 'right', fitCells: true,
      text: r => r.resourceType === 'COST' ? dd.fixedAmount(r.costAmount) : dd.num(r.unitsPerDay) },
    completionCol(t),
    { key: 'critical', header: t('tableReports.common.critical'), width: 60, align: 'left', text: r => (r.isCritical ? t('tableReports.common.yes') : ''), color: r => (r.isCritical ? REPORT_COLORS.error : undefined), bold: r => r.isCritical },
    statusCol(t, r => t(`tableReports.progress.status_${r.state}`), r => PROGRESS_COLOR[r.state], 110),
  ];
  return {
    title: t(`${p}.title`),
    subtitle: periodSubtitle(t, dd, r.from, r.to, o.resourceAssignmentPeriod.preset),
    notes: commonNotes(t, dd, ctx, stale, r.statusDateMissing),
    summary: [
      { label: t(`${p}.resources`), value: String(r.counts.resources) },
      { label: t(`${p}.assignments`), value: String(r.counts.assignments) },
      { label: t(`${p}.unassigned`), value: String(r.counts.unassignedTasks), color: r.counts.unassignedTasks ? REPORT_COLORS.warn : undefined },
    ],
    sections: [section<ResourceAssignmentRow>({ key: 'rows', columns, rows: r.rows, emptyText: t(`${p}.empty`) })],
    fileSuffix: t('fileSuffix.resourceAssignments'),
  };
}

function buildWbsSummary(ctx: ReportContext, o: TableReportOptions, t: T, dd: DD, stale: boolean): TableReportSpec {
  const r = computeWbsSummary(ctx, { maxLevel: o.wbsSummaryLevel, includeActivities: o.wbsSummaryIncludeActivities });
  const p = 'tableReports.wbsSummary';
  const columns: ReportColumn<WbsSummaryRow>[] = [
    { key: 'wbs', header: t('tableReports.common.wbs'), width: 80, align: 'left', text: r => r.wbs, bold: r => r.isSummary },
    { key: 'name', header: t('tableReports.common.name'), width: 240, align: 'left', text: r => r.name, bold: r => r.isSummary, indent: r => Math.max(0, r.level - 1) * 14 },
    shownDateCol('start', t('tableReports.common.start'), r => r.start, 'start', dd),
    shownDateCol('finish', t('tableReports.common.finish'), r => r.finish, 'finish', dd),
    taskDateCol('baselineStart', t(`${p}.baselineStart`), r => r.baselineStart, 'start', dd),
    taskDateCol('baselineFinish', t(`${p}.baselineFinish`), r => r.baselineFinish, 'end', dd),
    { key: 'duration', header: t(`${p}.duration`), width: 70, align: 'right', text: r => (r.duration ? dd.duration(r.duration, r.hoursPerDay) : dd.workDays(r.durationDays)) },
    { key: 'completion', header: t('tableReports.common.completion'), width: 60, align: 'right', text: r => pct(r.completion) },
    { key: 'variance', header: t(`${p}.finishVariance`), width: 80, align: 'right', text: r => (r.finishVarianceDays === undefined ? '—' : dd.signed(r.finishVarianceDays)), color: r => (r.finishVarianceDays !== undefined && r.finishVarianceDays > 0 ? REPORT_COLORS.error : undefined), bold: r => r.finishVarianceDays !== undefined && r.finishVarianceDays > 0 },
    { key: 'plannedCost', header: t(`${p}.plannedCost`), width: 120, align: 'right', bold: r => r.isSummary,
      text: r => (r.plannedCost === undefined ? '—' : dd.num(r.plannedCost))
        + (r.missingPrice ? '*' : '') + (r.unavailableHours ? '†' : '') },
    { key: 'minFloat', header: t(`${p}.minFloat`), width: 70, align: 'right', text: r => dd.num(r.minTotalFloat), color: r => floatColor(r.minTotalFloat), bold: r => r.minTotalFloat < 0 },
    { key: 'activities', header: t(`${p}.activities`), width: 55, align: 'right', text: r => (r.isSummary ? String(r.counts.total) : '') },
    { key: 'critical', header: t(`${p}.critical`), width: 55, align: 'right', text: r => (r.isSummary ? String(r.counts.critical) : ''), color: r => (r.counts.critical ? REPORT_COLORS.error : undefined) },
    { key: 'inProgress', header: t(`${p}.inProgress`), width: 55, align: 'right', text: r => (r.isSummary ? String(r.counts.inProgress) : '') },
    { key: 'complete', header: t(`${p}.complete`), width: 55, align: 'right', text: r => (r.isSummary ? String(r.counts.complete) : '') },
  ];
  return {
    title: t(`${p}.title`),
    subtitle: o.wbsSummaryLevel > 0 ? t(`${p}.levelSubtitle`, { level: o.wbsSummaryLevel }) : t('tableReports.options.wbsLevelAll'),
    notes: [
      ...commonNotes(t, dd, ctx, stale),
      ...(r.rows.some(row => row.missingPrice) ? [t(`${p}.incompleteCost`)] : []),
      ...(r.rows.some(row => row.unavailableHours) ? [t(`${p}.unavailableHours`)] : []),
    ],
    summary: [
      { label: t(`${p}.elements`), value: String(r.counts.elements) },
      { label: t(`${p}.activitiesLabel`), value: String(r.counts.activities) },
    ],
    sections: [section<WbsSummaryRow>({ key: 'rows', columns, rows: r.rows, emptyText: t(`${p}.empty`) })],
    fileSuffix: t('fileSuffix.wbsSummary'),
  };
}

export function useTableReportSpec(reportType: ReportType, options: TableReportOptions, scope: TableReportTaskScope): TableReportSpec | null {
  const { t, i18n } = useTranslation('report');
  const { t: tCommon } = useTranslation('common');
  const { t: tTask } = useTranslation('task');
  const dates = useDisplayDate();
  const { ctx, stale } = useReportContext();
  const locale = i18n.language;
  const hourSuffix = parseableHourSuffix(tCommon('duration.suffixHour'));
  const durationDisplay = useEffectiveDurationDisplay();
  const markersShown = useDateMarkersShown();
  const markerLegend = useDateMarkerLegend();
  const markerLabel = useDateMarkerLabel();
  const dd = useMemo<DD>(() => {
    const label = makeTaskDateLabeler(ctx);
    const suffixes = durationSuffixesFrom(tCommon);
    const tasksById = new Map(ctx.tasks.map(task => [task.id, task] as const));
    return {
      ...dates,
      num: n => formatReportNumber(n, locale),
      fixedAmount: amount => fixedAmountText(amount, tTask('properties.assignments.amount'), locale),
      signed: n => formatSignedReportNumber(n, locale),
      lagText: lag => localizeDecimalPoint(formatLagShort(
        lag.fields, hourSuffix, durationDisplay === 'auto' ? undefined : { display: durationDisplay, hoursPerDay: lag.hoursPerDay },
      ), locale),
      taskDate: (taskId, value, side, opts) => dates.dateTime(label(taskId, value, side, opts)),
      duration: (duration, hoursPerDay) => formatMeasuredDurationText(duration, hoursPerDay, { display: durationDisplay, suffixes, locale }),
      remaining: (duration, hoursPerDay) => formatMeasuredDurationText(duration, hoursPerDay, { display: durationDisplay, suffixes, locale }),
      workDays: days => formatWorkDaysText(days, { suffixes, locale }),
      marker: (taskId, side) => {
        const task = markersShown ? tasksById.get(taskId) : undefined;
        const marker = task ? dateMarkerFor(task, side) : null;
        return marker ? markerLabel(marker) : undefined;
      },
    };
  }, [dates, locale, hourSuffix, ctx, tCommon, tTask, durationDisplay, markersShown, markerLabel]);
  const datesAsRecorded = useAppStore(s => s.datesAsRecorded);
  const depthLimit = reportType === 'wbsSummary' ? filterLevel(scope.filter) : undefined;
  const scoped = useMemo(() => {
    const filter = scope.filter;
    if (depthLimit && filter?.kind === 'group') {
      return narrowReportContext(ctx, filter.children.length ? { ...filter, maxWbsLevel: undefined } : null, scope.viewCtx);
    }
    return narrowReportContext(ctx, filter, scope.viewCtx);
  }, [ctx, scope.filter, scope.viewCtx, depthLimit]);
  return useMemo(() => {
    if (!isTableReportType(reportType)) return null;
    const build = (): TableReportSpec | null => {
      switch (reportType) {
        case 'lookAhead': return buildLookAhead(scoped, options, t, dd, stale);
        case 'critical': return buildCritical(scoped, options, t, dd, stale);
        case 'progress': return buildProgress(scoped, options, t, dd, stale);
        case 'progressCurve': return buildProgressCurve(ctx, options, t, dd, stale, locale);
        case 'health': return buildHealth(ctx, options, t, dd, stale);
        case 'resourceLoading': return buildResourceLoading(ctx, options, t, tCommon, dd, stale, locale);
        case 'resourceAssignments': return buildResourceAssignments(scoped, options, t, tCommon, tTask, dd, stale);
        case 'wbsSummary': {
          const maxLevel = depthLimit && (!options.wbsSummaryLevel || depthLimit < options.wbsSummaryLevel)
            ? depthLimit : options.wbsSummaryLevel;
          return buildWbsSummary(scoped, { ...options, wbsSummaryLevel: maxLevel }, t, dd, stale);
        }
        default: return null;
      }
    };
    const spec = build();
    if (!spec) return spec;
    const filterNote = scopeNote(t, reportType, options, scoped, scope.label);
    if (filterNote) spec.notes = [filterNote, ...spec.notes];
    if (datesAsRecorded) spec.notes = [t('tableReports.recordedDatesNote'), ...spec.notes];
    if (markersShown && spec.sections.some(s => s.columns.some(c => c.marker))) spec.footnote = markerLegend;
    return spec;
  }, [reportType, options, ctx, scoped, depthLimit, scope.label, stale, datesAsRecorded, t, tCommon, tTask, dd, locale, markersShown, markerLegend]);
}
