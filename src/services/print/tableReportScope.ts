import type { FilterNode, Layout } from '@/types/view';
import type { ViewContext } from '@/engine/view/filterEval';
import type { ScopedCountOptions } from '@/engine/reports/reportTaskScope';
import {
  tableReportTaskSourceKey, type ReportTaskSource, type ReportType, type TableReportOptions,
} from '@/utils/reportSettings';

export type ReportLayoutsStatus = 'loading' | 'loaded' | 'unreadable';

export type TableReportScopeLabel = { kind: 'view' } | { kind: 'layout'; name: string };

export type TableReportScopeHold = Exclude<ReportLayoutsStatus, 'loaded'>;

export type ResolvedTableReportScope =
  | { state: 'all' }
  | { state: 'filtered'; filter: FilterNode; label: TableReportScopeLabel }
  | { state: 'gone'; layoutId: string }
  | { state: 'held'; reason: TableReportScopeHold };

export interface TableReportTaskScope {
  filter: FilterNode | null;
  viewCtx: ViewContext;
  label: TableReportScopeLabel | null;
  held: TableReportScopeHold | null;
}

export function tableReportTaskSource(reportType: ReportType, options: TableReportOptions): ReportTaskSource {
  const key = tableReportTaskSourceKey(reportType);
  return key ? options[key] : { kind: 'all' };
}

export function resolveTableReportScope(
  source: ReportTaskSource,
  viewFilter: FilterNode | null,
  layouts: readonly Layout[],
  status: ReportLayoutsStatus,
): ResolvedTableReportScope {
  if (source.kind === 'all') return { state: 'all' };
  if (source.kind === 'view') return viewFilter ? { state: 'filtered', filter: viewFilter, label: { kind: 'view' } } : { state: 'all' };
  const layout = layouts.find(l => l.id === source.id);
  if (layout?.filter) return { state: 'filtered', filter: layout.filter, label: { kind: 'layout', name: layout.name } };
  if (layout || status === 'loaded') return { state: 'gone', layoutId: source.id };
  return { state: 'held', reason: status };
}

export function scopeNoteCountOptions(reportType: ReportType, options: TableReportOptions): ScopedCountOptions {
  const listsHammocks = reportType === 'resourceAssignments'
    || (reportType === 'wbsSummary' && options.wbsSummaryIncludeActivities);
  return { includeHammocks: listsHammocks };
}
