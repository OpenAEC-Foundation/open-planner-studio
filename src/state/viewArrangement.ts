import type { CommandCall } from '@/commands/command';
import type { FieldRef, GroupLevel, SortLevel, ViewState } from '@/types/view';

export const CLEAR_VIEW_ARRANGEMENT: readonly CommandCall[] = [
  { id: 'view.clearFilter' },
  { id: 'view.group', params: { levels: [] } },
  { id: 'view.sort', params: { levels: [] } },
];

export function pruneViewGroupSort(
  s: { view: { group: GroupLevel[]; sort: SortLevel[] } },
  drop: (field: FieldRef) => boolean,
): void {
  s.view.group = s.view.group.filter(g => !drop(g.field));
  s.view.sort = s.view.sort.filter(g => !drop(g.field));
}

export function clampViewZoom(s: { view: Pick<ViewState, 'zoom'> }, max: number): void {
  if (s.view.zoom > max) s.view.zoom = max;
}

export function applyViewPatch(s: { view: ViewState }, patch: Partial<ViewState>): void {
  Object.assign(s.view, patch);
}
