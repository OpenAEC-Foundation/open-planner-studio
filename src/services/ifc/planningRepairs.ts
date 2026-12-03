export type IfcPlanningRepair =
  | { kind: 'globalId'; task: string; from: string; to: string }
  | { kind: 'parent'; task: string; parent: string }
  | { kind: 'nestSourceAction'; nest: string; records: string }
  | { kind: 'nestText'; nest: string };

export interface IfcStepRepairs {
  globalIds?: Map<string, string>;
  internalTaskIds?: Map<string, string>;
  guidMetadata?: IfcTaskGuidMetadataReads;
  nestMembers?: Map<string, Set<string>>;
}

interface IfcMetadataRead {
  pset: string;
  property: string;
}

export interface IfcTaskGuidMetadataReads {
  taskTypes?: IfcMetadataRead;
  baselineRows?: IfcMetadataRead;
  baselineGuids?: IfcMetadataRead;
}

export interface IfcNestConflict {
  childRef: string;
  nests: { parent: string; relation: string }[];
  current: string;
}

export type ChooseIfcNests = (
  bytes: Uint8Array, conflicts: Iterable<IfcNestConflict>,
) => ReadonlyMap<string, string> | undefined;
