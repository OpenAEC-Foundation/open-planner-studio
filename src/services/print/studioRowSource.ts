import type { GanttReportRow, ResolvedPeriod, ResourceGanttRowsResult } from '@/engine/reports';
import type { LayoutReportRows } from '@/engine/reports/layoutReport';
import { groupIsMultiBand } from '@/engine/reports/layoutReport';
import { leavesOutsidePeriod, selectedReportRows, taskInPeriod, treeRowsInPeriod } from '@/engine/reports/reportPeriodRows';
import { computeViewRows, type ViewContext, type ViewRow } from '@/engine/view/visibleRows';
import { evaluate, matchesLeaf } from '@/engine/view/filterEval';
import { viewRowInputs } from '@/state/viewRows';
import type { Task } from '@/types/task';
import type { Layout, ViewState } from '@/types/view';
import type { PrintOptions } from '@/services/print/printPreview';
import type { ResourceGanttReportOptions, ReportSettings } from '@/utils/reportSettings';
import type { GanttTaskSource } from './reportLayouts';

export interface StudioRowSource {
  rows: GanttReportRow[] | undefined;
  multiBand: boolean;
  resource: {
    result: ResourceGanttRowsResult;
    options: ResourceGanttReportOptions;
  } | null;
  window: ResolvedPeriod | undefined;
}

type StudioRowPrintFields = Pick<PrintOptions,
  'rows' | 'showDeps' | 'showCritical' | 'pageBreakBeforeGroups' | 'timeWindow' | 'assignmentColumns' | 'rowAssignments'>;

export function studioRowPrintFields(
  source: StudioRowSource,
  settings: Pick<ReportSettings, 'showDeps' | 'showCritical'>,
): StudioRowPrintFields {
  const resource = source.resource;
  const assignmentColumns = !!resource && resource.options.showAssignmentColumns;
  return {
    rows: source.rows,
    showDeps: source.multiBand ? false : settings.showDeps,
    showCritical: source.multiBand ? true : settings.showCritical,
    pageBreakBeforeGroups: !!resource && resource.options.pageBreakPerResource,
    timeWindow: source.window,
    assignmentColumns,
    rowAssignments: resource?.result.assignmentByRowKey,
  };
}

export interface StudioRowsInput {
  tasks: Task[];
  sourceKind: GanttTaskSource['kind'];
  selectedIds: readonly string[];
  viewRows: ViewRow[];
  view: ViewState;
  collapsedTaskIds: readonly string[];
  ctx: ViewContext;
  chosenLayout: Layout | null;
  layoutRows: LayoutReportRows | null;
  resourceOptions: ResourceGanttReportOptions;
  periodWindow: ResolvedPeriod | undefined;
}

export function studioRowSourceOf(input: StudioRowsInput): { rowSource: StudioRowSource; outsidePeriod: number } {
  const { tasks, sourceKind, layoutRows, periodWindow, chosenLayout, view, ctx } = input;
  if (sourceKind === 'selected') {
    const { rows, outsidePeriod } = selectedReportRows(tasks, input.selectedIds, periodWindow);
    return { rowSource: { rows, multiBand: false, resource: null, window: periodWindow }, outsidePeriod };
  }
  const base: Omit<StudioRowSource, 'window'> = layoutRows ? {
    rows: layoutRows.rows,
    multiBand: layoutRows.multiBand,
    resource: layoutRows.resource ? { result: layoutRows.resource, options: input.resourceOptions } : null,
  } : {
    rows: sourceKind === 'view' ? input.viewRows : undefined,
    multiBand: sourceKind === 'view' && groupIsMultiBand(view.group),
    resource: null,
  };
  if (!periodWindow) return { rowSource: { ...base, window: undefined }, outsidePeriod: 0 };
  if (base.resource) return { rowSource: { ...base, window: periodWindow }, outsidePeriod: 0 };
  const within = (task: Task) => taskInPeriod(task, periodWindow);
  const periodFilter = (filter: ViewState['filter'], filterCtx: ViewContext, grouped: boolean) => {
    if (!filter) return undefined;
    return grouped ? matchesLeaf(tasks, filter, filterCtx) : (leaf: Task) => evaluate(filter, leaf, filterCtx);
  };
  let rows: ViewRow[];
  let passes: ((leaf: Task) => boolean) | undefined;
  if (chosenLayout && layoutRows) {
    rows = layoutRows.rows;
    passes = periodFilter(chosenLayout.filter ?? null, ctx, !!chosenLayout.group?.length);
  } else if (sourceKind === 'view') {
    const { opts, ctx: viewCtx } = viewRowInputs({
      tasks, view, ui: { collapsedTaskIds: input.collapsedTaskIds }, activityCodeTypes: ctx.activityCodeTypes,
      customFieldDefs: ctx.customFieldDefs, customTaskTypes: ctx.customTaskTypes, resources: ctx.resources, assignments: ctx.assignments,
    });
    rows = computeViewRows(tasks, { ...opts, within }, viewCtx);
    passes = periodFilter(opts.filter, viewCtx, opts.group.length > 0);
  } else {
    rows = treeRowsInPeriod(tasks, periodWindow);
  }
  return { rowSource: { ...base, rows, window: periodWindow }, outsidePeriod: leavesOutsidePeriod(tasks, periodWindow, passes) };
}
