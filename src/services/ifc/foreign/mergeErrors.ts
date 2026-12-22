import type { MergePhase2Case, MergePhase2Kind } from './mergeWriter';

/** Schrijven met dit vreemde deel kan pas veilig met fase 2. Er is niets geschreven. */
export class MergeNeedsPhase2Error extends Error {
  readonly code = 'merge-needs-phase2' as const;
  readonly cases: readonly MergePhase2Case[];
  constructor(cases: readonly MergePhase2Case[]) {
    const kinds = new Map<MergePhase2Kind, number>();
    for (const c of cases) kinds.set(c.kind, (kinds.get(c.kind) ?? 0) + 1);
    super(`merge-needs-phase2: ${[...kinds].map(([k, n]) => `${k} (${n})`).join(', ')}`);
    this.name = 'MergeNeedsPhase2Error';
    this.cases = cases;
  }
}
