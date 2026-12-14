import type { TaskSplitGap } from '@/types/task';
export type LevelingReason =
  | 'CALENDAR_MISMATCH' | 'INSUFFICIENT_CAPACITY' | 'INTRINSIC_OVERRUN'
  | 'CEILING_TOO_TIGHT'
  | 'CEILING_UNREACHABLE'
  | 'NO_WINDOW_IN_HORIZON'
  | 'RESIDUAL_FULL';

export interface LevelingShift {
  oldStart: string;
  newStart: string;
  delta: number;
}

export interface LevelingIntrinsicOverrun {
  resourceId: string;
  peak: number;
  capacity: number;
}

export interface LevelingResult {
  delays: Record<string, number>;
  delayMinutes?: Record<string, number>;
  unresolved: Record<string, string[]>;
  unresolvedReasons: Record<string, LevelingReason>;
  intrinsicOverruns?: Record<string, LevelingIntrinsicOverrun>;
  shifts: Record<string, LevelingShift>;
  projectEndBefore: string;
  projectEndAfter: string;
  gaps: Record<string, TaskSplitGap[]>;
}
