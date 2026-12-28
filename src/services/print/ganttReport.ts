import type { AppState } from '@/state/appStoreFactory';
import type { Layout } from '@/types/view';
import { builtinLayouts } from '@/engine/view/builtinLayouts';
import { computeLayoutReportRows } from '@/engine/reports/layoutReport';
import { resolveReportingPeriod } from '@/engine/reports/reportingPeriod';
import { projectSpan, referenceDayOf } from '@/engine/reports/reportCommon';
import { loadReportTextMetrics } from '@/services/pdf/fontLoader';
import { documentFileBase } from '@/utils/documents';
import { documentProjectCode } from '@/utils/documentProjectCode';
import { nameWithProjectCode } from '@/utils/projectCodeName';
import type { ReportSettings } from '@/utils/reportSettings';
import { buildGanttReportPdf } from './exportGanttReportPdf';
import { reportColumnDomainOf, reportLayoutCtxOf, studioPrintOptions, type ReportTranslations } from './ganttReportOptions';
import { reportColumnsFromGrid, resolveReportColumns } from './reportColumns';
import { reportTaskSource } from './reportLayouts';
import { studioRowSourceOf } from './studioRowSource';

export interface GanttReportInput {
  state: AppState;
  settings: ReportSettings;
  ownLayouts: readonly Layout[];
  tr: ReportTranslations;
  today: string;
}

export interface GanttReport {
  bytes: Uint8Array;
  fileName: string;
  rows: number;
  missingColumns: string[];
}

export class EmptyGanttReportError extends Error {}

export async function prepareGanttReport(input: GanttReportInput) {
  const { state, settings, tr } = input;
  const { tasks, project } = state;
  const { domain, labelForColumn } = reportColumnDomainOf(state, tr);
  const layouts = [...builtinLayouts(tr.common), ...input.ownLayouts];
  const chosen = reportTaskSource(settings);
  const chosenLayout = chosen.kind === 'layout' ? layouts.find(layout => layout.id === chosen.id) ?? null : null;
  const sourceKind = chosen.kind === 'layout' && !chosenLayout ? 'all' : chosen.kind;
  const available = new Set(domain.availableColumns.map(column => String(column.id)));
  const columnIds = sourceKind === 'view'
    ? reportColumnsFromGrid(state.taskGridSurfaces['gantt-task-grid'].columns.map(column => String(column.id)), available)
    : settings.columns;
  const resolved = resolveReportColumns(columnIds, domain, tasks, labelForColumn, new Map());
  const periodWindow = settings.period.preset === 'project'
    ? undefined
    : resolveReportingPeriod(settings.period, referenceDayOf(project.statusDate, input.today).day, projectSpan(tasks));
  const ctx = reportLayoutCtxOf(state, tr);
  const resourceOptions = settings.resourceGantt;
  const layoutRows = chosenLayout ? computeLayoutReportRows(chosenLayout, { tasks, ctx }, {
    includeUnassigned: resourceOptions.includeUnassigned, groupByType: resourceOptions.groupByType,
    window: periodWindow, locale: tr.language, typeLabels: ctx.resourceTypeLabels,
  }) : null;
  const { rowSource } = studioRowSourceOf({
    tasks, sourceKind, selectedIds: state.selectedTaskIds, viewRows: state.viewRows, view: state.view,
    collapsedTaskIds: state.ui.collapsedTaskIds, ctx, chosenLayout, layoutRows, resourceOptions, periodWindow,
  });
  if (sourceKind === 'selected' && !rowSource.rows?.length) throw new EmptyGanttReportError(tr.report('studio.tasks.selectFirst'));
  const fontId = settings.reportFontFamily;
  const metrics = await loadReportTextMetrics(fontId, tr.dir);
  const options = studioPrintOptions({
    state: { ...state, hasSelection: state.selectedTaskIds.length > 0 },
    settings, tableColumns: resolved.columns, font: { id: fontId, metrics }, rowSource, tr,
  });
  const projectCode = documentProjectCode(project, state.xerImportMetadata);
  return {
    options, metrics, fontId, projectCode,
    projectName: nameWithProjectCode(project.name, projectCode) || tr.common('project.untitled'),
    resource: !!rowSource.resource,
    rows: rowSource.rows ? rowSource.rows.length : tasks.length,
    missingColumns: resolved.missing,
  };
}

export async function buildGanttReport(input: GanttReportInput): Promise<GanttReport> {
  const { state, settings, tr } = input;
  const { options, fontId, projectCode, projectName, resource, rows, missingColumns } = await prepareGanttReport(input);
  const bytes = await buildGanttReportPdf({
    tasks: state.tasks, sequences: state.sequences, calendar: state.calendar, projectName,
    options, repeatHeader: settings.repeatHeader, repeatFooter: settings.repeatFooter, fontId,
  });
  const suffix = tr.report(resource ? 'fileSuffix.resourceGantt' : 'fileSuffix.gantt');
  return { bytes, fileName: `${documentFileBase(state.project.name, projectCode)}-${suffix}.pdf`, rows, missingColumns };
}
