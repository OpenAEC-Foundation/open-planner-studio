import { ifcGuid128, ifcObjectSeed } from './ifcWriter';
import type { Task } from '@/types/task';

export type IfcPlanningRepair =
  | { kind: 'globalId'; task: string; from: string; to: string }
  | { kind: 'parent'; task: string; parent: string };

export interface IfcStepRepairs {
  globalIds: Map<string, string>;
  nestMembers: Map<string, Set<string>>;
}

export class TaskGlobalIdRepairs {
  private readonly seen = new Set<string>();
  private readonly repeats = new Map<string, number>();
  private readonly duplicates: { id: string; guid: string; occurrence: number }[] = [];

  get hasDuplicates(): boolean {
    return this.duplicates.length > 0;
  }

  add(id: string, guid: string): void {
    const size = this.seen.size;
    this.seen.add(guid);
    if (this.seen.size !== size) return;
    const occurrence = (this.repeats.get(guid) ?? 1) + 1;
    this.repeats.set(guid, occurrence);
    this.duplicates.push({ id, guid, occurrence });
  }

  replacements(used: Set<string>) {
    for (const guid of this.seen) used.add(guid);
    return this.duplicates.map(({ id, guid, occurrence }) => {
      let salt = 0;
      let replacement = ifcGuid128(`task-globalid-repair:${guid}:${occurrence}:${salt}`);
      while (used.has(replacement)) replacement = ifcGuid128(`task-globalid-repair:${guid}:${occurrence}:${++salt}`);
      used.add(replacement);
      return { id, from: guid, to: replacement };
    });
  }

  apply(globalIds: Record<string, string>, tasks: readonly Task[], changed?: (id: string, guid: string) => void): IfcPlanningRepair[] {
    if (!this.hasDuplicates) return [];
    const names = new Map(tasks.map(task => [task.id, task.name]));
    return this.replacements(new Set(Object.values(globalIds))).map(({ id, from, to }) => {
      globalIds[ifcObjectSeed('task', id)] = to;
      changed?.(id, to);
      return { kind: 'globalId', task: names.get(id) || id, from, to };
    });
  }
}
