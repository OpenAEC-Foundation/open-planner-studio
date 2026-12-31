import { isFrozenArray } from '@/utils/collections';
import type { AppState } from './appStore';
import { taskIdsInRows, treeRowOrder } from '@/engine/view/visibleRows';
import { isTaskListInView } from './ganttVisibility';

const visibleIdsByOrder = new WeakMap<object, ReadonlySet<string>>();

export function selectionInView(state: Pick<AppState, 'selectedTaskIds' | 'viewRows'>): boolean {
  if (!state.selectedTaskIds.length) return true;
  const rows = state.viewRows;
  const order = treeRowOrder(rows) ?? rows;
  let visible = visibleIdsByOrder.get(order);
  if (!visible) {
    visible = taskIdsInRows(rows);
    if (isFrozenArray(rows)) visibleIdsByOrder.set(order, visible);
  }
  return state.selectedTaskIds.every(taskId => visible.has(taskId));
}

export const hasEditableSelection = (s: AppState): boolean =>
  s.selectedTaskIds.length > 0 && isTaskListInView(s.ui) && selectionInView(s);
