export interface OwnProjectEvidence<T> {
  readonly declaresPlanning: ReadonlySet<T>;
  readonly withPlanningHistory: ReadonlySet<T>;
  readonly planningRelations: ReadonlySet<T>;
}

export interface OwnProjectChoice<T> {
  readonly project: T | undefined;
  readonly ambiguous: boolean;
}

export function chooseOwnProject<T>(projects: readonly T[], evidence: OwnProjectEvidence<T> | undefined): OwnProjectChoice<T> {
  if (projects.length < 2 || !evidence) return { project: projects[0], ambiguous: false };
  for (const rank of [evidence.declaresPlanning, evidence.withPlanningHistory, evidence.planningRelations]) {
    if (rank.size === 0) continue;
    const hits = projects.filter(p => rank.has(p));
    if (hits.length > 0) return { project: hits[0], ambiguous: hits.length > 1 };
  }
  return { project: projects[0], ambiguous: false };
}
