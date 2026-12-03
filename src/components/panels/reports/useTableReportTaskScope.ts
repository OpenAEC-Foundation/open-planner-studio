import { useEffect, useMemo } from 'react';
import { useAppStore } from '@/state/appStore';
import type { FilterNode } from '@/types/view';
import type { ViewContext } from '@/engine/view/filterEval';
import { getNoneLabelValue, getResourceTypeLabelsValue } from '@/utils/noneLabel';
import {
  latestReportSettings, patchReportSettings, tableReportTaskSourceKey, type ReportType, type TableReportOptions,
} from '@/utils/reportSettings';
import { useReportLayouts, type ReportLayouts } from '../reportStudio/useReportLayouts';
import {
  resolveTableReportScope, tableReportTaskSource, type TableReportScopeHold, type TableReportScopeLabel,
} from './tableReportScope';

export interface TableReportTaskScope {
  filter: FilterNode | null;
  viewCtx: ViewContext;
  label: TableReportScopeLabel | null;
  held: TableReportScopeHold | null;
}

export function useFilterLayouts(): ReportLayouts {
  const reportLayouts = useReportLayouts();
  return useMemo(() => ({ ...reportLayouts, layouts: reportLayouts.layouts.filter(layout => !!layout.filter) }), [reportLayouts]);
}

export function useTableReportTaskScope(reportType: ReportType, options: TableReportOptions, filterLayouts: ReportLayouts): TableReportTaskScope {
  const source = tableReportTaskSource(reportType, options);
  const viewFilter = useAppStore(s => s.view.filter);
  const activityCodeTypes = useAppStore(s => s.activityCodeTypes);
  const customFieldDefs = useAppStore(s => s.customFieldDefs);
  const resources = useAppStore(s => s.resources);
  const assignments = useAppStore(s => s.assignments);
  const calendar = useAppStore(s => s.calendar);
  const calendars = useAppStore(s => s.calendars);
  const viewCtx = useMemo<ViewContext>(() => ({
    activityCodeTypes, customFieldDefs, resources, assignments, calendar, calendars,
    noneLabel: getNoneLabelValue(), resourceTypeLabels: getResourceTypeLabelsValue(),
  }), [activityCodeTypes, customFieldDefs, resources, assignments, calendar, calendars]);

  const resolved = useMemo(
    () => resolveTableReportScope(source, viewFilter, filterLayouts.layouts, filterLayouts.status),
    [source, viewFilter, filterLayouts.layouts, filterLayouts.status]);
  const goneLayoutId = resolved.state === 'gone' ? resolved.layoutId : null;
  useEffect(() => {
    const key = tableReportTaskSourceKey(reportType);
    if (!key || !goneLayoutId) return;
    const stored = latestReportSettings().tableReports[key];
    if (stored.kind !== 'layout' || stored.id !== goneLayoutId) return;
    patchReportSettings({ tableReports: { [key]: { kind: 'all' } } });
    useAppStore.getState().notify({ severity: 'info', messageKey: 'notifications.reportLayoutGone' });
  }, [reportType, goneLayoutId]);

  return useMemo<TableReportTaskScope>(() => {
    if (resolved.state === 'filtered') return { filter: resolved.filter, viewCtx, label: resolved.label, held: null };
    return { filter: null, viewCtx, label: null, held: resolved.state === 'held' ? resolved.reason : null };
  }, [resolved, viewCtx]);
}
