import type { AppStore } from '@/state/appStoreFactory';
import { firstRowIndexByTask, isTreeMode } from '@/engine/view/visibleRows';
import type { Task } from '@/types/task';
import { lastTaskRow } from '@/engine/taskGrid/ghostRow';
import { refusalNotice } from '@/state/refusalNotice';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import { buildNewTask, createDefaultTaskTime, deriveScheduleDurationFromMinutes, seedNewHourTaskFinish } from '@/utils/taskDefaults';
import { newTaskTimeUnit, settleNewTaskMeasure } from '@/state/newTaskMeasure';
import { effHoursPerDay } from '@/utils/taskDuration';
import { asapFromNetwork } from '@/engine/scheduler/asap';

type InsertWhere = 'above' | 'below';

export type NewTaskInput = Partial<Task> & { name: string };

function finishNewTask(store: AppStore, id: string): string {
  const s = store.getState();
  s.focusOnTask(id, { preserveZoom: true });
  s.setUI({ showPropertiesPanel: true, pendingTaskNameFocusId: id });
  return id;
}

export function insertAnchorForScope(store: AppStore, ids: string[], where: InsertWhere): string | undefined {
  if (ids.length === 0) return undefined;
  if (ids.length === 1) return ids[0];

  const { viewRows, tasks } = store.getState();
  const rowIndex = firstRowIndexByTask(viewRows);
  const zichtbaar = ids.filter((id) => rowIndex.has(id));

  let rank: (id: string) => number;
  let pool: string[];
  if (zichtbaar.length > 0) {
    pool = zichtbaar;
    rank = (id) => rowIndex.get(id)!;
  } else {
    const docIndex = new Map(tasks.map((t, i) => [t.id, i]));
    pool = ids;
    rank = (id) => docIndex.get(id) ?? Number.MAX_SAFE_INTEGER;
  }

  let best = pool[0];
  for (const id of pool) {
    if (where === 'above' ? rank(id) < rank(best) : rank(id) > rank(best)) best = id;
  }
  return best;
}

const TASK_ADDED_AT_END_KEY = 'task-added-at-end';

function noticeAddedAtEnd(store: AppStore): void {
  store.getState().notify(refusalNotice({
    messageKey: 'notifications.taskAddedAtEnd',
    dedupeKey: TASK_ADDED_AT_END_KEY,
    action: { kind: 'clearViewArrangement', labelKey: 'view.filter.clear' },
  }));
}

export function addTaskNearSelection(store: AppStore, partial: NewTaskInput): string {
  const s = store.getState();
  const scope = s.selectedTaskIds;
  if (scope.length === 0) return finishNewTask(store, s.addTask(partial));
  if (!isTreeMode(s.view)) {
    const id = finishNewTask(store, s.addTask(partial));
    noticeAddedAtEnd(store);
    return id;
  }
  const anchorId = insertAnchorForScope(store, scope, 'below');
  return finishNewTask(store, s.addTask(anchorId ? { ...partial, position: { anchorId, where: 'below' } } : partial));
}

export function insertTaskRelativeToScope(
  store: AppStore,
  scope: string[],
  where: InsertWhere,
  partial: NewTaskInput,
): string | null {
  const s = store.getState();
  const anchorId = insertAnchorForScope(store, scope, where);
  if (!anchorId) return finishNewTask(store, s.addTask(partial));
  if (!isTreeMode(s.view)) {
    s.notifyStructureLocked();
    return null;
  }
  return finishNewTask(store, s.addTask({ ...partial, position: { anchorId, where } }));
}

export function endOfListPosition(store: AppStore): { position?: { anchorId: string; where: InsertWhere } } {
  const { viewRows, view } = store.getState();
  if (!isTreeMode(view)) return {};
  const last = lastTaskRow(viewRows);
  return last ? { position: { anchorId: last.task.id, where: 'below' } } : {};
}

export function addTaskAtEnd(store: AppStore, partial: NewTaskInput): string {
  const id = store.getState().addTask({ ...partial, ...endOfListPosition(store) });
  return id ? finishNewTask(store, id) : id;
}

export function addTaskUnder(store: AppStore, parentId: string, partial: NewTaskInput): string {
  const id = store.getState().addTask({ ...partial, parentId });
  return id ? finishNewTask(store, id) : id;
}

export function addTaskAtDate(store: AppStore, date: string, partial: NewTaskInput): string {
  const state = store.getState();
  const calendar = state.calendar;
  if (partial.isMilestone) return addTaskAtEnd(store, { ...partial, time: createDefaultTaskTime(date, 0, 'days', calendar) });
  const task = buildNewTask(partial, { id: '', parentId: null, parentTask: undefined, constructionMode: state.ui.constructionMode,
    time: createDefaultTaskTime(date, 5, newTaskTimeUnit(state.project), calendar) });
  const hoursPerDay = effHoursPerDay(calendar);
  deriveScheduleDurationFromMinutes(task.time, hoursPerDay);
  settleNewTaskMeasure(task, state.project, false, hoursPerDay);
  seedNewHourTaskFinish(task, undefined, calendar);
  const constraint = asapFromNetwork(effectiveSchedulingOptions(state.project))
    ? { type: 'SNET' as const, date: task.time.scheduleStart } : undefined;
  return addTaskAtEnd(store, { ...partial, time: task.time, constraint });
}
