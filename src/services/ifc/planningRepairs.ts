export type IfcPlanningRepair =
  | { kind: 'globalId'; task: string; from: string; to: string }
  | { kind: 'parent'; task: string; parent: string };

export interface IfcNestConflict {
  childRef: string;
  nests: { parent: string; relation: string }[];
  current: string;
}

export type ChooseIfcNests = (conflicts: Iterable<IfcNestConflict>) => ReadonlyMap<string, string> | undefined;
