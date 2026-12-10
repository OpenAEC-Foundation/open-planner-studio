import type { AppState } from './appStore';
import type { FieldRef, GroupLevel, SortLevel, ViewState } from '@/types/view';

export function clearViewArrangement(s: Pick<AppState, 'setFilter' | 'setGroup' | 'setSort'>): void {
  s.setFilter(null);
  s.setGroup([]);
  s.setSort([]);
}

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
