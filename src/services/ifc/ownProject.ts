export interface OwnProjectEvidence<T> {
  readonly declaresPlanning: (project: T) => boolean;
  readonly writtenWithPlanning: (project: T) => boolean;
}

export function chooseOwnProject<T>(projects: readonly T[], evidence: OwnProjectEvidence<T>): T | undefined {
  if (projects.length < 2) return projects[0];
  return projects.find(evidence.declaresPlanning) ?? projects.find(evidence.writtenWithPlanning) ?? projects[0];
}
