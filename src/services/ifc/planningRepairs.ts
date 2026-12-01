import { ifcGuid128 } from './ifcWriter';

export type IfcPlanningRepair =
  | { kind: 'globalId'; task: string; from: string; to: string }
  | { kind: 'parent'; task: string; parent: string };

export interface IfcStepRepairs {
  globalIds: Map<string, string>;
  nestMembers: Map<string, Set<string>>;
}

export function replacementTaskGlobalId(guid: string, occurrence: number, used: Set<string>): string {
  let salt = 0;
  let replacement = ifcGuid128(`task-globalid-repair:${guid}:${occurrence}:${salt}`);
  while (used.has(replacement)) replacement = ifcGuid128(`task-globalid-repair:${guid}:${occurrence}:${++salt}`);
  used.add(replacement);
  return replacement;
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
    return this.duplicates.map(({ id, guid, occurrence }) =>
      ({ id, from: guid, to: replacementTaskGlobalId(guid, occurrence, used) }));
  }
}
