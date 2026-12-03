import {
  computeViewRows,
  type ViewContext,
  type ViewRow,
  type ViewRowOpts,
} from '@/engine/view/visibleRows';
import { getNoneLabelValue, getResourceTypeLabelsValue } from '@/utils/noneLabel';

interface ViewRowsState {
  tasks: Parameters<typeof computeViewRows>[0];
  view: {
    filter: ViewRowOpts['filter'];
    group: ViewRowOpts['group'];
    sort: ViewRowOpts['sort'];
    collapsedGroupKeys: readonly string[];
  };
  ui: { collapsedTaskIds: readonly string[] };
  activityCodeTypes: ViewContext['activityCodeTypes'];
  customFieldDefs: ViewContext['customFieldDefs'];
  resources: ViewContext['resources'];
  assignments: ViewContext['assignments'];
  calendar: ViewContext['calendar'];
  calendars: ViewContext['calendars'];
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
      customFieldDefs: state.customFieldDefs,
      resources: state.resources,
      assignments: state.assignments,
      calendar: state.calendar,
      calendars: state.calendars,
      noneLabel: getNoneLabelValue(),
      resourceTypeLabels: getResourceTypeLabelsValue(),
    },
  };
}

export function deriveViewRows(state: ViewRowsState): ViewRow[] {
  const { opts, ctx } = viewRowInputs(state);
  return computeViewRows(state.tasks, opts, ctx);
}
