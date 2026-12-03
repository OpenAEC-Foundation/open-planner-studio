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

interface SharedWindowGap {
  readonly capacity: number;
  readonly requireFull: boolean;
  readonly bySourceOrder: boolean;
  readonly reversedAnchors: boolean;
}

interface SharedWindowCopy {
  readonly work: string;
  readonly choices: readonly { gap: number; priority: number }[];
}

interface WindowEdge {
  to: number;
  reverse: number;
  capacity: number;
  cost: number;
}

interface WindowStep {
  from: number;
  edge: WindowEdge;
}

function shortestWindowRoutes(edges: readonly WindowEdge[][], start: number, excluded?: number) {
  const cost = Array<number>(edges.length).fill(Infinity);
  const path = Array<WindowStep | undefined>(edges.length);
  const queued = new Set([start]);
  const queue = [start];
  cost[start] = 0;
  for (let i = 0; i < queue.length; i++) {
    const from = queue[i];
    queued.delete(from);
    for (const edge of edges[from]) {
      const next = cost[from] + edge.cost;
      if (!edge.capacity || edge.to === excluded || next >= cost[edge.to]) continue;
      cost[edge.to] = next;
      path[edge.to] = { from, edge };
      if (!queued.has(edge.to)) { queued.add(edge.to); queue.push(edge.to); }
    }
  }
  return { cost, path };
}

export function assignSharedWindowGaps(gaps: readonly SharedWindowGap[], copies: readonly SharedWindowCopy[]): number[][] | null {
  const start = 0, firstGap = copies.length + 1, end = firstGap + gaps.length;
  const edges = Array.from({ length: end + 1 }, (): WindowEdge[] => []);
  const connect = (from: number, to: number, capacity: number, cost: number): WindowEdge => {
    const edge = { to, capacity, cost, reverse: edges[to].length };
    edges[to].push({ to: from, capacity: 0, cost: -cost, reverse: edges[from].length });
    edges[from].push(edge);
    return edge;
  };
  const incoming = gaps.map((): { copy: number; priority: number; edge: WindowEdge }[] => []);
  const requiredRowWeight = copies.length + 1;
  gaps.forEach(({ capacity, requireFull }, i) => {
    connect(firstGap + i, end, capacity, requireFull ? -requiredRowWeight : 0);
  });
  for (const [copy, { choices }] of copies.entries()) {
    if (choices.length === 0) continue;
    const from = copy + 1;
    connect(start, from, 1, 0);
    for (const { gap, priority } of choices) {
      const edge = connect(from, firstGap + gap, 1, Math.floor(priority / 2));
      incoming[gap].push({ copy, priority, edge });
    }
  }
  for (let path = shortestWindowRoutes(edges, start).path; path[end]; path = shortestWindowRoutes(edges, start).path) {
    for (let step: WindowStep | undefined = path[end]; step; step = path[step.from]) {
      step.edge.capacity--;
      edges[step.edge.to][step.edge.reverse].capacity++;
    }
  }
  const placements: number[][] = [];
  for (const [gap, choices] of incoming.entries()) {
    const { capacity, requireFull, bySourceOrder, reversedAnchors } = gaps[gap];
    const byPosition = (a: { copy: number; priority: number }, b: { copy: number; priority: number }) =>
      (bySourceOrder ? 0 : a.priority - b.priority) || a.copy - b.copy;
    const assigned = choices.filter(({ edge }) => edge.capacity === 0).sort(byPosition);
    if (requireFull && assigned.length !== capacity) return null;
    const work = assigned.map(({ copy }) => copies[copy].work);
    if (bySourceOrder && reversedAnchors && work.some((item, row) => item !== work[work.length - 1 - row])) return null;
    if (new Set(choices.map(({ copy }) => copies[copy].work)).size > 1) {
      const unassigned = choices.filter(({ edge }) => edge.capacity > 0);
      for (const { copy, edge } of assigned) {
        const competing = bySourceOrder ? unassigned : unassigned.filter(other => copies[copy].work !== copies[other.copy].work);
        if (competing.length === 0) continue;
        const { cost } = shortestWindowRoutes(edges, copy + 1, firstGap + gap);
        for (const other of competing) {
          if (cost[other.copy + 1] + other.edge.cost !== edge.cost) continue;
          if (copies[copy].work !== copies[other.copy].work) return null;
          if (!bySourceOrder) continue;
          const alternative = assigned.filter(item => item.copy !== copy).concat(other).sort(byPosition);
          if (alternative.some((item, row) => copies[item.copy].work !== work[row])) return null;
        }
      }
    }
    placements.push(assigned.map(({ copy }) => copy));
  }
  return placements;
}
