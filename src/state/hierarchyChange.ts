import { introducedCycle, type RelationTree } from '@/engine/scheduler/relationRules';
import { isSelfOrDescendant, reparentTask } from '@/state/taskTree';
import type { Task } from '@/types/task';

interface HierarchyEditResult {
  changed: boolean;
  reparented: boolean;
}

export type HierarchyEdit = (tasks: Task[]) => HierarchyEditResult;

export const NO_HIERARCHY_CHANGE: HierarchyEditResult = { changed: false, reparented: false };

export type HierarchyChangeVerdict =
  | ({ ok: true } & HierarchyEditResult)
  | { ok: false; reason: 'cycle'; cycle: string[] };

export function hierarchyChangeVerdict(state: RelationTree, edit: HierarchyEdit): HierarchyChangeVerdict {
  const trial = state.tasks.map(task => ({ ...task, childIds: [...task.childIds] }));
  const result = edit(trial);
  if (!result.changed) return { ok: true, ...result };
  const cycle = introducedCycle(state, { tasks: trial, sequences: state.sequences });
  return cycle ? { ok: false, reason: 'cycle', cycle } : { ok: true, ...result };
}

export function moveTaskEdit(id: string, newParentId: string | null, position?: number): HierarchyEdit {
  return (tasks) => {
    const task = tasks.find(t => t.id === id);
    if (!task) return NO_HIERARCHY_CHANGE;
    if (newParentId != null && isSelfOrDescendant(tasks, newParentId, id)) return NO_HIERARCHY_CHANGE;
    const oldParentId = task.parentId;

    reparentTask(tasks, id, newParentId, position);
    return { changed: true, reparented: newParentId !== oldParentId };
  };
}

export function moveTaskVerdict(
  state: RelationTree,
  id: string,
  newParentId: string | null,
  position?: number,
): HierarchyChangeVerdict {
  return hierarchyChangeVerdict(state, moveTaskEdit(id, newParentId, position));
}
