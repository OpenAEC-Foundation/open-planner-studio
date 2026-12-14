import type { TaskGridColumnPreference } from '@/types/taskGrid';
import type { BarColorSelection } from '@/types/barColor';
import type { FieldRef } from '@/types/fieldRef';
import type { TimeScale } from '@/types/display';

export type { BuiltinFieldKey, FieldRef } from '@/types/fieldRef';
export type { BarSplitMode, DateNotation, DurationDisplay, TimeNotation, TimeScale } from '@/types/display';

export interface ColumnConfig {
  field: FieldRef;
  visible: boolean;
  width: number;
}

export type FilterOperator =
  | 'eq' | 'neq' | 'lt' | 'lte' | 'gt' | 'gte'
  | 'contains' | 'startsWith' | 'between' | 'isEmpty' | 'in';

export type FilterNode =
  | { kind: 'group'; op: 'AND' | 'OR'; children: FilterNode[]; maxWbsLevel?: number }
  | {
      kind: 'rule';
      field: FieldRef;
      operator: FilterOperator;
      value?: string | number | boolean | string[];
      value2?: string | number;
    };

export interface SavedFilter {
  id: string;
  name: string;
  filter: FilterNode;
}

export interface GroupLevel {
  field: FieldRef;
  dir: 'asc' | 'desc';
}

export interface SortLevel {
  field: FieldRef;
  dir: 'asc' | 'desc';
}

export interface Layout {
  id: string;
  name: string;
  columns?: TaskGridColumnPreference[];
  group?: GroupLevel[];
  sort?: SortLevel[];
  filter?: FilterNode | null;
  timeScale?: TimeScale;
  showRelations?: boolean;
  overlays?: LayoutOverlays;
  icon?: string;
}

export interface LayoutOverlays {
  baseline: boolean;
  progressLine: boolean;
  statusDateLine: boolean;
  resourceAccent: boolean;
  floatBand: boolean;
  barColors: BarColorSelection;
}

export const LAYOUT_PARTS = ['columns', 'filter', 'group', 'sort', 'timeScale', 'showRelations', 'overlays'] as const;
export type LayoutPart = typeof LAYOUT_PARTS[number];

export interface LayoutViewParts {
  columns: TaskGridColumnPreference[];
  filter: FilterNode | null;
  group: GroupLevel[];
  sort: SortLevel[];
  timeScale: TimeScale;
  showRelations: boolean;
  overlays: LayoutOverlays;
}

export interface LayoutSession {
  layouts: Layout[];
  restore: LayoutViewParts;
}

export interface SplitViewState {
  ratio: number;
  secondaryZoom: number;
  secondaryScrollX: number;
}

export type FitRequest = 'explicit' | 'automatic';

export interface ViewState {
  scrollX: number;
  scrollY: number;
  zoom: number;
  timeScale: TimeScale;
  viewStartDate: string;
  histogramResourceId?: string;
  filter: FilterNode | null;
  group: GroupLevel[];
  sort: SortLevel[];
  collapsedGroupKeys: string[];
  splitView?: SplitViewState;
  showRelations?: boolean;
  layoutSession?: LayoutSession;
  pendingFit?: boolean;
  pendingFitExplicit?: boolean;
  pendingFocusTaskId?: string;
  pendingFocusTaskPreserveZoom?: boolean;
}
