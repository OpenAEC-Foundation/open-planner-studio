import type { AppState } from './appStore';
import { uniqueTaskIds, type ViewRow } from '@/engine/view/visibleRows';
import { isTaskListInView } from './ganttVisibility';

const visibleIdsByRows = new WeakMap<readonly ViewRow[], ReadonlySet<string>>();

export function selectionInView(state: Pick<AppState, 'selectedTaskIds' | 'viewRows'>): boolean {
  const rows = state.viewRows;
  let visible = visibleIdsByRows.get(rows);
  if (!visible) {
    visible = new Set(uniqueTaskIds(rows));
    if (Object.isFrozen(rows)) visibleIdsByRows.set(rows, visible);
  }
  return state.selectedTaskIds.every(taskId => visible.has(taskId));
}

export const hasEditableSelection = (s: AppState): boolean =>
  s.selectedTaskIds.length > 0 && isTaskListInView(s.ui) && selectionInView(s);
