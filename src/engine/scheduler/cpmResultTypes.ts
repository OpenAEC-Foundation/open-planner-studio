import type { P6CompletedWindowDecision } from '@/engine/scheduler/p6CompletedTargetWindow';
import type { CpmBackwardActualPinDecision, CpmDisplayActualLateDecision } from './p6CompletedRouteTrace';
export interface CPMResult {
  tasks: Map<string, CPMTaskResult>;
  criticalPath: string[];
  backwardFloatTrace?: CpmBackwardFloatTrace;
  plannedFloorTraceByTaskId?: Readonly<Record<string, CPMPlannedFloorTrace>>;
  dateDriverByTaskId?: Record<string, TaskDateDriver>;
  remainingStartByTaskId?: Record<string, string>;
  drivingSequenceIds: string[];
  drivingUnknown?: true;
  sequenceFreeFloat: Record<string, number>;
  truncatedLeadSequenceIds: string[];
  violatedConstraintTaskIds: string[];
  missedDeadlineTaskIds: string[];
  outOfSequenceSequenceIds: string[];
  nearCriticalTaskIds: string[];
  criticalPaths: string[][];
  floatPathByTask: Record<string, number>;
  hammockNoFinishDriverTaskIds: string[];
  cappedTaskIds?: string[];
  refusedExpectedFinishes?: Record<string, string>;
  externalSuccessorViolations?: { taskId: string; linkId: string }[];
  externalLagCalendarFallbackTaskIds?: string[];
  droppedSequenceIds?: string[];
  projectEnd: string;
  latestProjectStart?: string;
  projectDuration: number;
  error?: string;
  errorInfo?: ScheduleErrorInfo;
  cycleTaskIds?: string[];
}

export type CpmProjectEndSource =
  | 'maxEarlyFinish'
  | 'completedDisplayWindow'
  | 'useProjectEndDateForFloat';

export type CpmLateFinishSource =
  | 'projectEnd'
  | 'successorConstraint'
  | 'completedRemainingWindow';

export type CpmLateStartSource =
  | 'subDuration'
  | 'subRemainingDuration'
  | 'completedRemainingWindow';

export type CpmFreeFloatSource =
  | 'derivedFromSuccessor'
  | 'projectEndFinishMilestoneBoundary'
  | 'clampedZero';

export interface CpmTaskBackwardFloatTrace {
  lateFinishSource: CpmLateFinishSource;
  lateStartSource: CpmLateStartSource;
  freeFloatSource: CpmFreeFloatSource;
  displayActualLate: boolean;
  completedWindow: P6CompletedWindowDecision;
  backwardActualPin: CpmBackwardActualPinDecision;
  displayActualLateDecision: CpmDisplayActualLateDecision;
}

export interface CpmBackwardFloatTrace {
  projectEndSource: CpmProjectEndSource;
  byTaskId: Record<string, CpmTaskBackwardFloatTrace>;
}

export interface CPMPlannedFloorTrace {
  preFloorEarlyStart: string;
  preFloorEarlyFinish: string;
  targetStart: string;
  targetFinish: string;
  plannedWindowIsLater: boolean;
  floorApplied: boolean;
  boundarySource: 'project-start' | 'relationship' | 'relationship:p6-predecessor-finish-boundary';
  boundarySequenceId?: string;
  boundaryPredecessorTaskCode?: string;
}

export type TaskDateDriver =
  | { kind: 'relation'; predecessorIds: string[] }
  | { kind: 'constraint' | 'ownStart' | 'plannedStart' | 'projectStart' | 'statusDate' | 'leveling'
    | 'progress' | 'manual' | 'hammock' | 'other' };

export interface CPMTaskResult {
  earlyStart: string;
  earlyFinish: string;
  lateStart: string;
  lateFinish: string;
  totalFloat: number;
  freeFloat: number;
  totalFloatMinutes?: number;
  freeFloatMinutes?: number;
  isCritical: boolean;
  interferingFloat?: number;
  isNearCritical?: boolean;
  floatPath?: number;
}

export type ScheduleErrorCode =
  | 'cycle'
  | 'noWorkingDays'
  | 'invalidDayDuration'
  | 'invalidHourDuration'
  | 'hourTaskWithoutWorkHours'
  | 'taskWithoutWorkHours'
  | 'calendarWithoutWorkTime'
  | 'noWorkingHours'
  | 'invalidStartDate';

export interface ScheduleErrorInfo {
  code: ScheduleErrorCode;
  taskName?: string;
  calendarName?: string;
  cycleNames?: string[];
}
