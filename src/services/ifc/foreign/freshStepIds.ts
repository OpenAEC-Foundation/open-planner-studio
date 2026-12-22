import type { IfcSource } from './ifcSource';
import { MAX_STEP_ID } from './stepScanner';

export interface StepIdRange {
  readonly start: number;
  readonly end: number;
}

export function freeStepIdGap(source: Pick<IfcSource, 'bytes' | 'detached'>): StepIdRange | undefined {
  const used: number[] = [];
  const { bytes } = source;
  for (let k = bytes.indexOf(35); k >= 0; k = bytes.indexOf(35, k)) {
    let v = 0, digits = 0;
    for (k++; k < bytes.length; k++) {
      const c = bytes[k];
      if (c >= 48 && c <= 57) { digits++; if (v <= MAX_STEP_ID) v = v * 10 + c - 48; } else if (c >= 32 && c !== 127) break;
    }
    if (digits > 0 && v <= MAX_STEP_ID) used.push(v);
  }
  for (const [key, piece] of source.detached?.pieces ?? []) used.push(key, piece.at ?? 0);
  used.push(0, MAX_STEP_ID + 1);
  used.sort((a, b) => a - b);
  let best: StepIdRange | undefined;
  for (let i = 1; i < used.length; i++) {
    const start = used[i - 1] + 1, end = used[i] - 1;
    if (end >= start && (!best || end - start > best.end - best.start)) best = { start, end };
  }
  return best;
}

export function freshRange(gap: StepIdRange | undefined, floor: number): StepIdRange {
  return gap ?? { start: floor, end: MAX_STEP_ID };
}

export function freshIds(range: StepIdRange, used: Iterable<number>, reserved?: ReadonlySet<number>): () => number {
  let next = range.start;
  for (const id of used) if (id >= next && id <= range.end) next = id + 1;
  return () => {
    while (reserved?.has(next)) next++;
    return next++;
  };
}

export function outsideFreshRange(gap: StepIdRange | undefined, id: number, retained: (id: number) => boolean): boolean {
  if (id > MAX_STEP_ID) return true;
  return gap !== undefined && !retained(id) && (id < gap.start || id > gap.end);
}
