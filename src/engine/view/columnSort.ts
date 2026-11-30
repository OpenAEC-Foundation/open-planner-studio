import type { FieldRef, SortLevel } from '@/types/view';
import type { TaskColumnId } from '@/types/taskGrid';
import { fieldRefToTaskColumnId } from '@/engine/taskGrid/preferences';

function sameField(a: FieldRef, b: FieldRef): boolean {
  if (a.src !== b.src) return false;
  if (a.src === 'builtin' && b.src === 'builtin') return a.key === b.key;
  if (a.src === 'activityCode' && b.src === 'activityCode') return a.typeId === b.typeId;
  if (a.src === 'customField' && b.src === 'customField') return a.defId === b.defId;
  return true;
}

export type ColumnSortAction = 'toggle' | 'add' | 'asc' | 'desc' | 'clear';

export interface ColumnSortState {
  dir: 'asc' | 'desc';
  level: number;
}

export function sortFieldsByColumn(
  fields: readonly FieldRef[],
  projectId: string,
): Map<TaskColumnId, FieldRef> {
  const byColumn = new Map<TaskColumnId, FieldRef>();
  for (const field of fields) {
    const columnId = fieldRefToTaskColumnId(field, projectId);
    if (columnId && !byColumn.has(columnId)) byColumn.set(columnId, field);
  }
  return byColumn;
}

export function columnSortState(sort: readonly SortLevel[], field: FieldRef): ColumnSortState | null {
  const index = sort.findIndex(level => sameField(level.field, field));
  return index < 0 ? null : { dir: sort[index].dir, level: index + 1 };
}

export function applyColumnSort(
  sort: readonly SortLevel[],
  field: FieldRef,
  action: ColumnSortAction,
): SortLevel[] {
  const index = sort.findIndex(level => sameField(level.field, field));
  const current = index < 0 ? null : sort[index];
  switch (action) {
    case 'asc':
    case 'desc':
      return [{ field, dir: action }];
    case 'clear':
      return sort.filter(level => !sameField(level.field, field));
    case 'toggle':
      if (sort.length === 1 && current?.dir === 'asc') return [{ field, dir: 'desc' }];
      if (sort.length === 1 && current?.dir === 'desc') return [];
      return [{ field, dir: 'asc' }];
    case 'add':
      if (!current) return [...sort, { field, dir: 'asc' }];
      if (current.dir === 'asc') return sort.map((level, i) => (i === index ? { field, dir: 'desc' } : level));
      return sort.filter(level => !sameField(level.field, field));
  }
}
