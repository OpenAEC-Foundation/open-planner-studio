import type { Sequence } from '@/types/sequence';

export interface SharedLag {
  timeLag?: string;
  timeLagRatio?: number;
}

export interface SequenceWriteSource {
  readonly sequence: Sequence;
  readonly path: string;
  readonly predecessorPath: string;
  readonly successorPath: string;
  readonly shared: SharedLag;
}

export interface SequenceReadTarget {
  readonly sequence: Sequence;
  readonly path: string;
  predecessorPath: string;
  successorPath: string;
}
