export type FidelityVerdict = 'exact' | 'sameday' | 'diff' | 'missing';
export type FidelityComparator = (ours: string | undefined, truth: string | null) => FidelityVerdict;

const dayOf = (value: string): string => value.slice(0, 10);

export function classify(ours: string | undefined, truth: string | null): FidelityVerdict {
  if (!truth || !ours) return 'missing';
  if (ours.length >= 16 && ours.slice(0, 16) === truth.slice(0, 16)) return 'exact';
  if (ours.length === 10 && truth.slice(11, 16) === '00:00' && ours === dayOf(truth)) return 'exact';
  if (dayOf(ours) === dayOf(truth)) return 'sameday';
  return 'diff';
}

export interface FidelityValuePair {
  ours: string | undefined;
  truth: string | null;
}

export interface FidelityDelta extends FidelityValuePair {
  verdict: FidelityVerdict;
}

export interface FidelityComparisonRow<Axis extends string> {
  identity: string;
  axes: Record<Axis, FidelityDelta>;
}

export function compareFidelityRow<Axis extends string>(
  identity: string,
  values: Record<Axis, FidelityValuePair>,
  comparators: Partial<Record<Axis, FidelityComparator>> = {},
): FidelityComparisonRow<Axis> {
  const axes = {} as Record<Axis, FidelityDelta>;
  for (const axis of Object.keys(values) as Axis[]) {
    const pair = values[axis];
    axes[axis] = { ...pair, verdict: (comparators[axis] ?? classify)(pair.ours, pair.truth) };
  }
  return { identity, axes };
}

export interface FidelityCounts {
  exact: number;
  sameday: number;
  diff: number;
  missing: number;
  measurable: number;
  deviations: number;
}

export function emptyFidelityCounts(): FidelityCounts {
  return { exact: 0, sameday: 0, diff: 0, missing: 0, measurable: 0, deviations: 0 };
}

export function countFidelityAxis<Axis extends string>(
  rows: readonly FidelityComparisonRow<Axis>[],
  axis: Axis,
): FidelityCounts {
  const counts = emptyFidelityCounts();
  for (const row of rows) {
    const delta = row.axes[axis];
    counts[delta.verdict]++;
    if (delta.truth !== null) {
      counts.measurable++;
      if (delta.verdict !== 'exact') counts.deviations++;
    }
  }
  return counts;
}
