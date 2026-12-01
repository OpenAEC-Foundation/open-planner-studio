import { ifcGuid128 } from './ifcWriter';

export type IfcPlanningRepair =
  | { kind: 'globalId'; task: string; from: string; to: string }
  | { kind: 'parent'; task: string; parent: string }
  | { kind: 'nestSourceAction'; nest: string; records: string };

export interface IfcStepRepairs {
  globalIds?: Map<string, string>;
  nestMembers?: Map<string, Set<string>>;
}
export function replacementTaskGlobalId(guid: string, occurrence: number, used: Set<string>): string {
  let salt = 0;
  let replacement = ifcGuid128(`task-globalid-repair:${guid}:${occurrence}:${salt}`);
  while (used.has(replacement)) replacement = ifcGuid128(`task-globalid-repair:${guid}:${occurrence}:${++salt}`);
  used.add(replacement);
  return replacement;
}
