import type { TFunction } from 'i18next';
import type { Task } from '@/types/task';
import type { CPMResult } from '@/engine/scheduler/CPMSolver';
import { constraintDateSide, type InstantSide } from '@/engine/calendar/workdayRules';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { computeVariance, type VarianceResult, type VarianceRow, type VarianceStatus } from '@/engine/variance';
import { shownStart } from '@/utils/taskDates';
import { formatSignedReportNumber } from '@/utils/reportNumber';
import { taskIdDateText, type TaskIdDateText } from '@/utils/taskDateLabel';
import { TABLE_REPORT_TYPES, type ReportOrientation, type ReportType } from '@/utils/reportSettings';
import type { PdfTableColumn } from '@/services/pdf/pdfTable';
import { ensureReportFontLoaded, loadReportTextMetrics } from '@/services/pdf/fontLoader';
import { reportFontStack, type ReportFontChoice } from '@/services/pdf/reportFont';
import type { PaperSize } from './paperSizes';
import { reportBrowser } from '@/services/pdf/reportAssets';
import { CanvasDraw2D } from '@/services/pdf/canvasDraw2d';
import type { Draw2D } from '@/services/pdf/draw2d';
import { paginateCanvasToPdfBytes } from './paginate';
import { reportTileInput } from './tileLayout';
import type { RenderReportResult } from './printPreview';
import { describeVectorFallback, loadVectorReportFonts, windowlessFailure } from './exportGanttReportPdf';
import { tableReportSpecOf, type TableReportInput, type TableReportState } from './tableReports';
import { toPdfSpec } from './tableReportSpec';

export interface MilestoneRow {
  id: string;
  wbs: string;
  name: string;
  kind: 'AUTO' | 'START' | 'FINISH';
  date: string;
  guardDate: string;
  guardSide: InstantSide;
  float: number | undefined;
  mandatory: boolean;
  status: 'late' | 'critical' | 'onSchedule';
}

export function computeMilestoneRows(tasks: readonly Task[], cpmResult: CPMResult | null): MilestoneRow[] {
  const violated = new Set(cpmResult && !cpmResult.error ? cpmResult.violatedConstraintTaskIds : []);
  const missed = new Set(cpmResult && !cpmResult.error ? cpmResult.missedDeadlineTaskIds : []);
  return tasks
    .filter(t => t.isMilestone)
    .map(t => {
      const tf = t.time.totalFloat;
      const late = violated.has(t.id) || missed.has(t.id) || (tf !== undefined && tf < 0);
      const status: MilestoneRow['status'] = late ? 'late' : t.time.isCritical ? 'critical' : 'onSchedule';
      return {
        id: t.id,
        wbs: t.wbsCode,
        name: t.name,
        kind: (t.milestoneKind ?? 'AUTO') as MilestoneRow['kind'],
        date: shownStart(t),
        guardDate: t.constraint?.date ?? t.deadline ?? '',
        guardSide: t.constraint?.date ? (constraintDateSide(t.constraint.type) ?? 'start') : 'end',
        float: tf,
        mandatory: !!t.mandatory,
        status,
      };
    });
}

export const MILESTONE_STATUS_COLOR: Record<MilestoneRow['status'], string> = {
  late: '#DC2626',
  critical: '#D97706',
  onSchedule: '#10B981',
};

export type VarianceReportResult = VarianceResult & { baselineName?: string };

export function varianceResultOf(
  state: Pick<TableReportState, 'tasks' | 'cpmResult' | 'baselines' | 'activeBaselineId' | 'calendar'>,
): VarianceReportResult {
  const active = state.activeBaselineId ? state.baselines.find(b => b.id === state.activeBaselineId) ?? null : null;
  if (!active) return { rows: [] };
  const currentEnd = state.cpmResult && !state.cpmResult.error ? state.cpmResult.projectEnd : undefined;
  return { ...computeVariance(state.tasks, active, new CalendarEngine(state.calendar), currentEnd), baselineName: active.name };
}

export const VARIANCE_STATUS_COLOR: Record<VarianceStatus, string> = {
  onSchedule: '#10B981',
  late: '#DC2626',
  early: '#2563EB',
  new: '#7C3AED',
  dropped: '#6B7280',
};

export function fmtDelta(v: number | undefined, locale?: string): string {
  if (v === undefined) return '—';
  return formatSignedReportNumber(v, locale);
}

function milestoneColumns(t: TFunction<'report'>, taskDate: TaskIdDateText): PdfTableColumn<MilestoneRow>[] {
  return [
    { header: t('milestoneReport.wbs'), width: 70, align: 'left', text: r => r.wbs },
    { header: t('milestoneReport.name'), width: 260, align: 'left', text: r => `${r.mandatory ? '◆ ' : ''}${r.name}` },
    { header: t('milestoneReport.kind'), width: 90, align: 'left', text: r => t(`milestoneReport.kind_${r.kind}`) },
    { header: t('milestoneReport.date'), width: 100, align: 'left', text: r => taskDate(r.id, r.date, 'start') },
    { header: t('milestoneReport.guardDate'), width: 130, align: 'left', text: r => taskDate(r.id, r.guardDate, r.guardSide, { milestoneOwn: false }) || '—' },
    {
      header: t('milestoneReport.float'), width: 70, align: 'right',
      text: r => (r.float === undefined ? '—' : String(r.float)),
      color: r => (r.float !== undefined && r.float < 0 ? '#DC2626' : undefined),
      bold: r => r.float !== undefined && r.float < 0,
    },
    { header: t('milestoneReport.mandatory'), width: 90, align: 'left', text: r => (r.mandatory ? t('milestoneReport.yes') : '') },
    {
      header: t('milestoneReport.status'), width: 110, align: 'left',
      text: r => t(`milestoneReport.status_${r.status}`),
      color: r => MILESTONE_STATUS_COLOR[r.status],
      bold: () => true,
    },
  ];
}

function varianceColumns(t: TFunction<'report'>, taskDate: TaskIdDateText, locale: string): PdfTableColumn<VarianceRow>[] {
  return [
    { header: t('milestoneReport.wbs'), width: 70, align: 'left', text: r => r.wbs },
    { header: t('milestoneReport.name'), width: 220, align: 'left', text: r => r.name },
    { header: t('variance.baselineStart'), width: 110, align: 'left', text: r => taskDate(r.taskId, r.baselineStart, 'start') || '—' },
    { header: t('variance.baselineFinish'), width: 110, align: 'left', text: r => taskDate(r.taskId, r.baselineFinish, 'end') || '—' },
    { header: t('variance.currentStart'), width: 110, align: 'left', text: r => taskDate(r.taskId, r.currentStart, 'start') || '—' },
    { header: t('variance.currentFinish'), width: 110, align: 'left', text: r => taskDate(r.taskId, r.currentFinish, 'end') || '—' },
    {
      header: t('variance.deltaStart'), width: 90, align: 'right',
      text: r => fmtDelta(r.deltaStart, locale),
      color: r => (r.deltaStart !== undefined && r.deltaStart > 0 ? '#DC2626' : undefined),
      bold: r => r.deltaStart !== undefined && r.deltaStart > 0,
    },
    {
      header: t('variance.deltaFinish'), width: 90, align: 'right',
      text: r => fmtDelta(r.deltaFinish, locale),
      color: r => (r.deltaFinish !== undefined && r.deltaFinish > 0 ? '#DC2626' : undefined),
      bold: r => r.deltaFinish !== undefined && r.deltaFinish > 0,
    },
    {
      header: t('variance.status'), width: 110, align: 'left',
      text: r => t(`variance.status_${r.status}`),
      color: r => VARIANCE_STATUS_COLOR[r.status],
      bold: () => true,
    },
  ];
}

export type ListReportType = Exclude<ReportType, 'gantt' | 'resourceGantt'>;

export function isListReportType(type: ReportType): type is ListReportType {
  return type !== 'gantt' && type !== 'resourceGantt';
}

export const LIST_REPORT_TYPES: readonly ListReportType[] = ['milestones', 'variance', ...TABLE_REPORT_TYPES.filter(isListReportType)];

export interface TableReportPdfInput extends TableReportInput {
  reportType: ListReportType;
  paperSize: PaperSize;
  orientation: ReportOrientation;
  fontFamily: ReportFontChoice;
}

export interface TableReportPdf {
  bytes: Uint8Array;
  fileSuffix: string;
  rows: number;
}

type RenderTableReport = (makeDraw2D: (w: number, h: number) => Draw2D) => RenderReportResult;

const RASTER_SCALE = 2;
const MAX_CANVAS_SIDE = 32767;

function rasterTableReportPdf(report: RenderTableReport, input: Pick<TableReportPdfInput, 'paperSize' | 'orientation'>): Uint8Array {
  const canvas = document.createElement('canvas');
  const result = report((w, h) => {
    const scale = Math.min(RASTER_SCALE, MAX_CANVAS_SIDE / Math.max(w, h));
    if (scale < 1) {
      throw new Error('This report has characters the report fonts do not have, so the app makes it as a picture, '
        + `and the report is too long for one picture (${Math.round(h)} px). Show fewer tasks in it, `
        + 'or install a font extension for these characters.');
    }
    return new CanvasDraw2D(canvas, w, h, scale);
  });
  return paginateCanvasToPdfBytes(canvas, reportTileInput(result, {
    paperSize: input.paperSize, orientation: input.orientation, mode: 'fit-width', repeatHeader: false, repeatFooter: false,
  }));
}

export async function buildTableReportPdf(input: TableReportPdfInput): Promise<TableReportPdf> {
  try {
    return await renderTableReportPdf(input);
  } catch (err) {
    if (reportBrowser()) throw err;
    throw new Error(windowlessFailure(err));
  }
}

async function renderTableReportPdf(input: TableReportPdfInput): Promise<TableReportPdf> {
  const { state, reportType, tr, fontFamily } = input;
  const t = tr.report;
  await ensureReportFontLoaded(fontFamily);
  const [{ makeTableRenderReport, makeSectionedRenderReport }, metrics] = await Promise.all([
    import('@/services/pdf/pdfTable'),
    loadReportTextMetrics(fontFamily, tr.dir),
  ]);
  const measure = (text: string, font: string) => metrics.measure(text, font);
  const fontStack = reportFontStack(fontFamily);
  const render = async (report: RenderTableReport): Promise<Uint8Array> => {
    try {
      const [{ paginateVectorToPdfBytes }, { subsetFont }, fonts] = await Promise.all([
        import('@/services/print/paginateVector'),
        import('@/services/pdf/hbSubset'),
        loadVectorReportFonts(fontFamily),
      ]);
      return await paginateVectorToPdfBytes(report, {
        paperSize: input.paperSize, orientation: input.orientation, mode: 'fit-width', baseDir: tr.dir, subsetFont, fallbackFonts: fonts.fallbackFonts,
      }, fonts.main, fonts.arabic);
    } catch (err) {
      if (!reportBrowser()) throw err;
      console.warn('[tableReportPdf] Vector-PDF mislukt, terugval op raster:', describeVectorFallback(err));
      return rasterTableReportPdf(report, input);
    }
  };
  const taskDate = taskIdDateText({ ...state, ...state.ui });

  if (reportType === 'milestones') {
    const rows = computeMilestoneRows(state.tasks, state.cpmResult);
    const bytes = await render(makeTableRenderReport({
      title: t('milestoneReport.title'), columns: milestoneColumns(t, taskDate), rows, emptyText: t('milestoneReport.empty'),
    }, measure, fontStack));
    return { bytes, fileSuffix: t('fileSuffix.milestones'), rows: rows.length };
  }
  if (reportType === 'variance') {
    const variance = varianceResultOf(state);
    const bytes = await render(makeTableRenderReport({
      title: variance.baselineName ? t('variance.withBaseline', { name: variance.baselineName }) : t('variance.title'),
      columns: varianceColumns(t, taskDate, tr.language), rows: variance.rows, emptyText: t('variance.noBaseline'),
    }, measure, fontStack));
    return { bytes, fileSuffix: t('fileSuffix.variance'), rows: variance.rows.length };
  }
  const spec = tableReportSpecOf(input);
  if (!spec) throw new Error(`There is no table report '${reportType}'.`);
  const bytes = await render(makeSectionedRenderReport(toPdfSpec(spec), measure, fontStack));
  return { bytes, fileSuffix: spec.fileSuffix, rows: spec.sections.reduce((count, s) => count + s.rows.length, 0) };
}
