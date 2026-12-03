interface WindowGap {
  readonly rowCount: number;
  readonly leftBefore: number;
  readonly leftAfter: number;
  readonly rightBefore: number;
  readonly rightAfter: number;
  readonly differentWork: boolean;
  readonly requireFull?: boolean;
  readonly orderedWorkSequence?: (placement: GapPlacement) => string | null;
}

type GapPlacement = readonly [leftPreferred: number, rightPreferred: number, leftFallback: number, rightFallback: number];

function placementAt(gap: WindowGap, leftUsed: number, fromRight: number): GapPlacement {
  const fromLeft = Math.min(gap.leftBefore + gap.leftAfter - leftUsed, gap.rowCount - fromRight);
  const leftPreferred = Math.min(fromLeft, gap.leftAfter);
  const rightPreferred = Math.min(fromRight, gap.rightBefore);
  return [leftPreferred, rightPreferred, fromLeft - leftPreferred, fromRight - rightPreferred];
}

function placementScore(gap: WindowGap, [left, right, leftFallback, rightFallback]: GapPlacement, retentionWeight: number): number {
  const count = left + right + leftFallback + rightFallback;
  if (gap.requireFull && count < gap.rowCount) return -Infinity;
  return retentionWeight * count - leftFallback - rightFallback;
}

function trackRowChoices(left: Int32Array, right: Int32Array, [leftPreferred, rightPreferred, leftFallback, rightFallback]: GapPlacement) {
  const preferred = leftPreferred + rightPreferred;
  const beforeRightFallback = preferred + leftFallback;
  left[0]++;
  left[leftPreferred]--;
  right[leftPreferred]++;
  right[preferred]--;
  left[preferred]++;
  left[beforeRightFallback]--;
  right[beforeRightFallback]++;
  right[beforeRightFallback + rightFallback]--;
}

function hasConflictingRows(left: Int32Array, right: Int32Array): boolean {
  let leftChoices = 0;
  let rightChoices = 0;
  for (let row = 0; row < left.length - 1; row++) {
    leftChoices += left[row];
    rightChoices += right[row];
    if (leftChoices > 0 && rightChoices > 0) return true;
  }
  return false;
}

export function assignWindowGaps(gaps: readonly WindowGap[]): GapPlacement[] | null {
  const retentionWeight = 1 + gaps.reduce((total, gap) => total + gap.rowCount, 0);
  const scores = [[0]];
  for (const [i, gap] of gaps.entries()) {
    const rightLimit = Math.min(gap.rowCount, gap.rightBefore + gap.rightAfter);
    const next = new Array<number>(rightLimit + 1).fill(-Infinity);
    for (let fromRight = 0; fromRight <= rightLimit; fromRight++) {
      for (const [leftUsed, earlier] of scores[i].entries()) {
        const score = earlier + placementScore(gap, placementAt(gap, leftUsed, fromRight), retentionWeight);
        next[fromRight] = Math.max(next[fromRight], score);
      }
    }
    scores.push(next);
  }

  let reachable = new Set([0]);
  let selectedRight = 0;
  const placements = new Array<GapPlacement>(gaps.length);
  for (let i = gaps.length - 1; i >= 0; i--) {
    const gap = gaps[i];
    const previous = new Set<number>();
    const rowChoices = gap.differentWork && !gap.orderedWorkSequence
      ? [new Int32Array(gap.rowCount + 1), new Int32Array(gap.rowCount + 1)] as const : null;
    let selectedLeft: number | undefined;
    let workSequence: string | undefined;
    for (const fromRight of reachable) {
      if (scores[i + 1][fromRight] === -Infinity) continue;
      for (const [leftUsed, earlier] of scores[i].entries()) {
        const placement = placementAt(gap, leftUsed, fromRight);
        if (earlier + placementScore(gap, placement, retentionWeight) !== scores[i + 1][fromRight]) continue;
        previous.add(leftUsed);
        if (gap.orderedWorkSequence) {
          const sequence = gap.orderedWorkSequence(placement);
          if (sequence === null || (workSequence !== undefined && workSequence !== sequence)) return null;
          workSequence = sequence;
        } else if (rowChoices) trackRowChoices(...rowChoices, placement);
        if (fromRight === selectedRight) {
          selectedLeft = leftUsed;
          placements[i] = placement;
        }
      }
    }
    if (selectedLeft === undefined || (rowChoices && hasConflictingRows(...rowChoices))) return null;
    selectedRight = selectedLeft;
    reachable = previous;
  }
  return placements;
}
