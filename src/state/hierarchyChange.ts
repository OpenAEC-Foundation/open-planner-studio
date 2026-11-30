import { introducedCycle, type RelationTree } from '@/engine/scheduler/relationRules';
import { attachToParent, detachFromParent, isSelfOrDescendant } from '@/state/taskTree';
import type { Task } from '@/types/task';

export interface HierarchyEditResult {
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

    detachFromParent(tasks, id);

    attachToParent(tasks, id, newParentId, position);
    const fromIdx = tasks.findIndex(t => t.id === id);
    const [moved] = tasks.splice(fromIdx, 1);
    const sibIdx: number[] = [];
    tasks.forEach((t, i) => { if (t.parentId === newParentId) sibIdx.push(i); });
    const at = position === undefined
      ? sibIdx.length
      : Math.max(0, Math.min(position, sibIdx.length));
    let insertAt: number;
    if (at < sibIdx.length) {
      insertAt = sibIdx[at];
    } else if (sibIdx.length > 0) {
      insertAt = sibIdx[sibIdx.length - 1] + 1;
    } else if (newParentId) {
      const p = tasks.findIndex(t => t.id === newParentId);
      insertAt = p >= 0 ? p + 1 : tasks.length;
    } else {
      insertAt = tasks.length;
    }
    tasks.splice(insertAt, 0, moved);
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
