import { freezeArray } from '@/utils/collections';
import {
  computeViewRows,
  type ViewContext,
  type ViewRow,
  type ViewRowOpts,
} from '@/engine/view/visibleRows';
import type { ResourceLoadResult } from '@/engine/scheduler/ResourceLoad';
import { getNoneLabelValue, getResourceTypeLabelsValue, getTaskTypeSort } from '@/utils/noneLabel';

interface ViewRowsState {
  viewRows?: ViewRow[];
  tasks: Parameters<typeof computeViewRows>[0];
  view: {
    filter: ViewRowOpts['filter'];
    group: ViewRowOpts['group'];
    sort: ViewRowOpts['sort'];
    collapsedGroupKeys: readonly string[];
  };
  ui: { collapsedTaskIds: readonly string[] };
  activityCodeTypes: ViewContext['activityCodeTypes'];
  customTaskTypes?: ViewContext['customTaskTypes'];
  customFieldDefs: ViewContext['customFieldDefs'];
  resources: ViewContext['resources'];
  assignments: ViewContext['assignments'];
}

export function viewRowInputs(state: ViewRowsState): { opts: ViewRowOpts; ctx: ViewContext } {
  return {
    opts: {
      filter: state.view.filter ?? null,
      group: state.view.group ?? [],
      sort: state.view.sort ?? [],
      collapsedTaskIds: new Set(state.ui.collapsedTaskIds),
      collapsedGroupKeys: new Set(state.view.collapsedGroupKeys ?? []),
    },
    ctx: {
      activityCodeTypes: state.activityCodeTypes,
      customTaskTypes: state.customTaskTypes,
      customFieldDefs: state.customFieldDefs,
      resources: state.resources,
      assignments: state.assignments,
      noneLabel: getNoneLabelValue(),
      resourceTypeLabels: getResourceTypeLabelsValue(),
      ...getTaskTypeSort(),
    },
  };
}

export function deriveViewRows(state: ViewRowsState): ViewRow[] {
  const { opts, ctx } = viewRowInputs(state);
  return computeViewRows(state.tasks, opts, ctx, state.viewRows ?? []);
}

interface DerivedResultsState {
  viewRows: ViewRow[];
  resourceLoadResult: ResourceLoadResult | null;
}

export function frozenViewRows(rows: ViewRow[]): readonly ViewRow[] {
  for (const row of rows) {
    if (row.kind === 'milestones') Object.freeze(row.tasks);
    Object.freeze(row);
  }
  return freezeArray(rows);
}

export function setViewRows(s: { viewRows: ViewRow[] }, rows: readonly ViewRow[], copy = true): void {
  s.viewRows = copy ? [...rows] : rows as ViewRow[];
}

export function setResourceLoadResult(s: { resourceLoadResult: ResourceLoadResult | null }, result: ResourceLoadResult | null): void {
  s.resourceLoadResult = result;
}

export function applyDerivedResults(
  s: DerivedResultsState,
  derived: { viewRows: readonly ViewRow[]; resourceLoadResult: ResourceLoadResult | null },
  opts?: { copyViewRows?: boolean },
): void {
  setViewRows(s, derived.viewRows, opts?.copyViewRows !== false);
  setResourceLoadResult(s, derived.resourceLoadResult);
}
