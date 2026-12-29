import { gridRowOrder } from './ghostRow';
import type { TaskViewRow, ViewRow } from '@/engine/view/visibleRows';

type MilestonesViewRow = Extract<ViewRow, { kind: 'milestones' }>;

export interface TaskGridRowIndex {
  readonly rows: readonly ViewRow[];
  readonly taskRows: readonly TaskViewRow[];
  taskRow(rowKey: string): TaskViewRow | undefined;
  readonly taskIndexByRowKey: ReadonlyMap<string, number>;
  readonly absoluteIndexByRowKey: ReadonlyMap<string, number>;
  readonly taskAbsoluteIndices: readonly number[];
  readonly runByRowKey: ReadonlyMap<string, MilestonesViewRow>;
}

interface RowPositions {
  taskIndexByRowKey: Map<string, number>;
  absoluteIndexByRowKey: Map<string, number>;
  taskAbsoluteIndices: number[];
}

const positionsByOrder = new WeakMap<object, RowPositions>();

export function createTaskGridRowIndex(rows: readonly ViewRow[]): TaskGridRowIndex {
  const order = gridRowOrder(rows);
  const known = order && positionsByOrder.get(order);
  const positions: RowPositions = known ?? {
    taskIndexByRowKey: new Map(), absoluteIndexByRowKey: new Map(), taskAbsoluteIndices: [],
  };
  const taskRows: TaskViewRow[] = [];
  const runByRowKey = new Map<string, MilestonesViewRow>();

  for (let absoluteIndex = 0; absoluteIndex < rows.length; absoluteIndex++) {
    const row = rows[absoluteIndex];
    if (!known) {
      if (positions.absoluteIndexByRowKey.has(row.rowKey)) {
        throw new TypeError(`ViewRow.rowKey moet uniek zijn: ${row.rowKey}`);
      }
      positions.absoluteIndexByRowKey.set(row.rowKey, absoluteIndex);
      if (row.kind === 'task') {
        positions.taskIndexByRowKey.set(row.rowKey, taskRows.length);
        positions.taskAbsoluteIndices.push(absoluteIndex);
      }
    }
    if (row.kind === 'milestones') runByRowKey.set(row.rowKey, row);
    if (row.kind !== 'task') continue;
    taskRows.push(row);
  }
  if (order && !known) positionsByOrder.set(order, positions);
  return {
    rows, taskRows, runByRowKey, ...positions,
    taskRow(rowKey) {
      const index = positions.taskIndexByRowKey.get(rowKey);
      return index === undefined ? undefined : taskRows[index];
    },
  };
}

export function nearestIndexedTaskRow(
  index: TaskGridRowIndex,
  absoluteIndex: number,
): TaskViewRow | null {
  const positions = index.taskAbsoluteIndices;
  if (positions.length === 0) return null;
  let low = 0;
  let high = positions.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (positions[middle] < absoluteIndex) low = middle + 1;
    else high = middle;
  }
  if (low === 0) return index.taskRows[0];
  if (low === positions.length) return index.taskRows[index.taskRows.length - 1] ?? null;
  const before = low - 1;
  return absoluteIndex - positions[before] <= positions[low] - absoluteIndex
    ? index.taskRows[before]
    : index.taskRows[low];
}
