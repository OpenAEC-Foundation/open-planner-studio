export type IfcPlanningRepair =
  | { kind: 'globalId'; task: string; from: string; to: string }
  | { kind: 'parent'; task: string; parent: string }
  | { kind: 'nestSourceAction'; nest: string; records: string };

export interface IfcStepRepairs {
  globalIds?: Map<string, string>;
  internalTaskIds?: Map<string, string>;
  nestMembers?: Map<string, Set<string>>;
}

export interface IfcNestConflict {
  childRef: string;
  nests: { parent: string; relation: string }[];
  current: string;
}

export type ChooseIfcNests = (
  bytes: Uint8Array, conflicts: Iterable<IfcNestConflict>,
) => ReadonlyMap<string, string> | undefined;
