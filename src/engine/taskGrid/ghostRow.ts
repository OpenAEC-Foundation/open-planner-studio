import type { Task } from '@/types/task';
import type { GridIntent, GridWriteIntent } from '@/types/taskGrid';
import { isTreeMode, treeRowOrder, type ViewRow } from '@/engine/view/visibleRows';

export const GHOST_ROW_KEY = 'ops-ghost-row';
export const GHOST_TASK_ID = 'ops-ghost-task';

export function hasGhostRow(view: Parameters<typeof isTreeMode>[0]): boolean {
  return isTreeMode(view);
}

export function isGhostTaskId(id: string | null | undefined): boolean {
  return id === GHOST_TASK_ID;
}

export function lastTaskRow(rows: readonly ViewRow[]): { task: Task; depth: number } | null {
  for (let index = rows.length - 1; index >= 0; index--) {
    const row = rows[index];
    if (row.kind === 'milestones' && row.tasks.length > 0) return { task: row.tasks[row.tasks.length - 1], depth: row.depth };
    if (row.kind === 'task' && !isGhostTaskId(row.task.id)) return row;
  }
  return null;
}

const gridOrders = new WeakMap<readonly ViewRow[], object>();

export function gridRowOrder(rows: readonly ViewRow[]): object | undefined {
  return gridOrders.get(rows);
}

export function appendGhostRow(rows: readonly ViewRow[], ghostTask: Task): ViewRow[] {
  const last = lastTaskRow(rows);
  const ghost: ViewRow = { kind: 'task', rowKey: GHOST_ROW_KEY, task: ghostTask, depth: last?.depth ?? 0, dimmed: false };
  const grid = [...rows, ghost];
  const order = treeRowOrder(rows);
  if (order && ghostTask.id === GHOST_TASK_ID) {
    Object.freeze(ghost);
    Object.freeze(grid);
    gridOrders.set(grid, order);
  }
  return grid;
}

export function intentsTouchGhost(intents: readonly GridIntent[]): boolean {
  return intents.some(intent => intent.kind === 'paste'
    ? intent.writes.some(write => isGhostTaskId(write.taskId))
    : isGhostTaskId(intent.taskId));
}

export function newRowTaskId(index: number): string {
  return index === 0 ? GHOST_TASK_ID : `${GHOST_TASK_ID}-${index + 1}`;
}

export function newRowKey(index: number): string {
  return index === 0 ? GHOST_ROW_KEY : `${GHOST_ROW_KEY}-${index + 1}`;
}

function retargetWrite(write: GridWriteIntent, taskIds: ReadonlyMap<string, string>): GridWriteIntent {
  const taskId = taskIds.get(write.taskId);
  return taskId ? { ...write, taskId } : write;
}

export function retargetNewRowIntents(intents: readonly GridIntent[], taskIds: ReadonlyMap<string, string>): GridIntent[] {
  return intents.map(intent => intent.kind === 'paste'
    ? {
      ...intent,
      writes: intent.writes.map(write => retargetWrite(write, taskIds)),
      ...(intent.skippedReadOnlyTaskIds
        ? { skippedReadOnlyTaskIds: intent.skippedReadOnlyTaskIds.map(id => taskIds.get(id) ?? id) }
        : {}),
    }
    : retargetWrite(intent, taskIds));
}
