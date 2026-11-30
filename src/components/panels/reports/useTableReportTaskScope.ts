import { useEffect, useMemo } from 'react';
import { useAppStore } from '@/state/appStore';
import type { FilterNode, Layout } from '@/types/view';
import type { ViewContext } from '@/engine/view/filterEval';
import { getNoneLabelValue, getResourceTypeLabelsValue } from '@/utils/noneLabel';
import {
  latestReportSettings, patchReportSettings, tableReportTaskSourceKey,
  type ReportTaskSource, type ReportType, type TableReportOptions,
} from '@/utils/reportSettings';
import { useReportLayouts } from '../reportStudio/useReportLayouts';

export type TableReportScopeLabel = { kind: 'view' } | { kind: 'layout'; name: string };

export interface TableReportTaskScope {
  filter: FilterNode | null;
  viewCtx: ViewContext;
  label: TableReportScopeLabel | null;
}

export function useFilterLayouts(): { layouts: Layout[]; loaded: boolean } {
  const { layouts, loaded } = useReportLayouts();
  return useMemo(() => ({ layouts: layouts.filter(layout => !!layout.filter), loaded }), [layouts, loaded]);
}

export function tableReportTaskSource(reportType: ReportType, options: TableReportOptions): ReportTaskSource {
  const key = tableReportTaskSourceKey(reportType);
  return key ? options[key] : { kind: 'all' };
}

export function useTableReportTaskScope(reportType: ReportType, options: TableReportOptions): TableReportTaskScope {
  const { layouts, loaded } = useFilterLayouts();
  const source = tableReportTaskSource(reportType, options);
  const viewFilter = useAppStore(s => s.view.filter);
  const activityCodeTypes = useAppStore(s => s.activityCodeTypes);
  const customFieldDefs = useAppStore(s => s.customFieldDefs);
  const resources = useAppStore(s => s.resources);
  const assignments = useAppStore(s => s.assignments);
  const viewCtx = useMemo<ViewContext>(() => ({
    activityCodeTypes, customFieldDefs, resources, assignments,
    noneLabel: getNoneLabelValue(), resourceTypeLabels: getResourceTypeLabelsValue(),
  }), [activityCodeTypes, customFieldDefs, resources, assignments]);

  const layoutId = source.kind === 'layout' ? source.id : null;
  const layout = layoutId ? layouts.find(l => l.id === layoutId) ?? null : null;
  useEffect(() => {
    const key = tableReportTaskSourceKey(reportType);
    if (!key || !loaded || !layoutId || layout) return;
    const stored = latestReportSettings().tableReports[key];
    if (stored.kind !== 'layout' || stored.id !== layoutId) return;
    patchReportSettings({ tableReports: { [key]: { kind: 'all' } } });
    useAppStore.getState().notify({ severity: 'info', messageKey: 'notifications.reportLayoutGone' });
  }, [reportType, loaded, layoutId, layout]);

  return useMemo<TableReportTaskScope>(() => {
    if (source.kind === 'view' && viewFilter) return { filter: viewFilter, viewCtx, label: { kind: 'view' } };
    if (layout?.filter) return { filter: layout.filter, viewCtx, label: { kind: 'layout', name: layout.name } };
    return { filter: null, viewCtx, label: null };
  }, [source.kind, viewFilter, layout, viewCtx]);
}
