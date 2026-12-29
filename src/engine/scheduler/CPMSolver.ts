import { allowsExpectedFinish, expectedFinishOf } from '@/engine/expectedFinish';
import { Task, type TaskConstraint, type ExternalLink } from '@/types/task';
import type { EffectiveSchedulingOptions } from '@/types/project';
import { Sequence } from '@/types/sequence';
import type { WorkCalendar } from '@/types/calendar';
import { dayEndInstant, dayStartInstant, blocksClock, workdayDateOfInstant } from '@/engine/calendar/workdayRules';
import { calendarForEngine, calendarForSolver } from '@/utils/effectiveWorkTime';
import { CalendarEngine } from './CalendarEngine';
import { cachedCalendarEngine } from './engineCache';
import { LevelingQueue } from './levelingQueue';
import { resolveCalendar } from './resolveCalendar';
import { 
  parseDate, formatDate, parseInstant, utcDayStart, MS_PER_DAY,
  formatInstant, MS_PER_MIN } from '@/utils/dateUtils';
import { effectiveActualStart, latestFinish } from '@/utils/taskDates';
import { fixedPhaseLag, phaseDurationWriter, startingAfterPhase, type ExpandedSequence, type PhaseLag, type WritePhaseDuration } from './phaseDuration';
import {
  durationMinutesOf, elapsedMinutesOf, elapsedMilliseconds, addElapsedMinutes, subtractElapsedMinutes,
  signedElapsedSpan, isZeroDurationMilestone, splitTotalSpanMinutes, splitTotalSpanDays,
  taskDurationUnit, writeDerivedSpan, isPinnedComplete, isPinnedInProgress, isElapsedTask, finishOfTaskDuration,
} from './duration';
import { computeScheduleResults } from './scheduleAnalysis';
import { deadlineBound, finishLimitOfDate } from './deadlineBound';
import { hasValidP6SuspendResume } from '@/utils/p6SuspendResume';
import {
  explainP6CompletedDataDateWindowResolved,
  explainP6CompletedPhysicalPoint,
  type P6CompletedWindowDecision,
} from '@/engine/scheduler/p6CompletedTargetWindow';
import {
  explainBackwardActualPinEligibility,
  explainCompletedXerLoeActualFinishEligibilityResolved,
  explainP6CompletedLateRemainingWindowEligibilityResolved,
} from './p6CompletedRouteTrace';
import { explainOpenXerLoeTargetSpanEligibilityResolved } from './p6OpenLoeTargetSpanTrace';
import {
  forwardConstraint, forwardFinishFloor, forwardBoundedFinishFloor, backwardConstraint, relationMomentBeforeSnap, latestFinishForStart,
  type RelationDeps,
  dayTaskRequiredFinish, finishFinishRequirement, finishStartLaggedStart, previousBlockEndIfSame, relationBoundaryFlags,
} from './relationMath';
import { taskCountsInWorkdays, lagCountsInWorkdays } from './conventions/durationMeasure';
import { isFiniteNumber } from '@/utils/guards';
import { groupBy, recordById } from '@/utils/collections';
import { isManuallyScheduled } from '@/utils/manualScheduling';
import { isHardPin } from '@/engine/scheduler/constraintValidation';
import { asapFromNetwork, isUnstartedAsap } from './asap';

import type { CPMResult, CpmLateFinishSource, CpmTaskBackwardFloatTrace, CpmBackwardFloatTrace, CPMPlannedFloorTrace, TaskDateDriver, CPMTaskResult, ScheduleErrorInfo } from './cpmResultTypes';
export type { CPMResult, CpmProjectEndSource, CpmFreeFloatSource, CpmTaskBackwardFloatTrace, CpmBackwardFloatTrace, CPMPlannedFloorTrace, CPMTaskResult, ScheduleErrorCode, ScheduleErrorInfo } from './cpmResultTypes';
const EXTERNAL_SEQUENCE_TYPE: Record<ExternalLink['relType'], Sequence['type']> = {
  FS: 'FINISH_START', SS: 'START_START', FF: 'FINISH_FINISH', SF: 'START_FINISH',
};

const DRIVER = {
  constraint: { kind: 'constraint' },
  ownStart: { kind: 'ownStart' },
  plannedStart: { kind: 'plannedStart' },
  projectStart: { kind: 'projectStart' },
  statusDate: { kind: 'statusDate' },
  leveling: { kind: 'leveling' },
  progress: { kind: 'progress' },
  manual: { kind: 'manual' },
  hammock: { kind: 'hammock' },
  other: { kind: 'other' },
} as const satisfies Record<string, TaskDateDriver>;

export interface CPMOptions {
  dataDate?: string;
  progressMode?: 'RETAINED_LOGIC' | 'PROGRESS_OVERRIDE';
  schedulingOptions: EffectiveSchedulingOptions;
  projectStartDate?: string;
  projectEndDate?: string;
  traceDateDrivers?: boolean;
  provisionalTaskIds?: ReadonlySet<string>;
}

export function withEffectiveProjectEndAnchor(options: CPMOptions): CPMOptions {
  const so = options.schedulingOptions;
  if (so?.useProjectEndDateForFloat !== true) return options;
  if (!isNaN(parseInstant(options.projectEndDate ?? '').getTime())) return options;
  return { ...options, schedulingOptions: { ...so, useProjectEndDateForFloat: false } };
}

export function snapWorkInstantOnOrAfter(eng: CalendarEngine, from: Date): Date {
  return eng.isHourMode ? eng.nextWorkInstant(from) : eng.nextWorkDay(from);
}

export function engineForTaskCalendar(
  cache: Map<string, CalendarEngine>,
  cal: WorkCalendar,
): CalendarEngine {
  return cachedCalendarEngine(cache, cal.id, () => new CalendarEngine(calendarForEngine(cal)));
}

export function resolveEffectiveLagDays(seq: ExpandedSequence, predTask: Task, hoursPerDay?: number): number {
  if (isFiniteNumber(seq.lagPercent)) {
    const measured = seq.phaseLag?.phase ?? predTask;
    const predDur = isZeroDurationMilestone(measured) ? 0 : measured.time.scheduleDuration;
    return (predDur * seq.lagPercent) / 100;
  }
  const days = Number.isFinite(seq.lagDays) ? seq.lagDays : 0;
  if (
    days === 0 && typeof hoursPerDay === 'number' && hoursPerDay > 0 &&
    isFiniteNumber(seq.lagMinutes) && seq.lagMinutes !== 0
  ) {
    const raw = seq.lagMinutes / (hoursPerDay * 60);
    return raw;
  }
  return days;
}

type ProgressWork = { measure: 'workdays' | 'minutes' | 'elapsed'; total: number; remaining: number };

const LATE_FINISH_SEARCH_MINUTES = 100 * 366 * MS_PER_DAY / MS_PER_MIN;

const TWENTY_FOUR_HOUR_LAG_CALENDAR: WorkCalendar = {
  id: 'ops-p6-24hour-lag',
  name: '24 uur',
  description: 'Interne P6-relatielagkalender',
  workDays: [1, 2, 3, 4, 5, 6, 7],
  workStartHour: 0,
  workEndHour: 24,
  hoursPerDay: 24,
  holidays: [],
  workTime: {
    byWeekday: {
      1: [{ start: 0, end: 1440 }],
      2: [{ start: 0, end: 1440 }],
      3: [{ start: 0, end: 1440 }],
      4: [{ start: 0, end: 1440 }],
      5: [{ start: 0, end: 1440 }],
      6: [{ start: 0, end: 1440 }],
      7: [{ start: 0, end: 1440 }],
    },
  },
};

function scheduleErrorLegacyText(info: ScheduleErrorInfo): string {
  const name = info.taskName ?? '';
  switch (info.code) {
    case 'cycle': return `Circular dependency detected: ${(info.cycleNames ?? []).join(' -> ')}`;
    case 'noWorkingDays': return 'Calendar has no working days configured';
    case 'invalidDayDuration': return `Invalid day duration for task "${name}"`;
    case 'invalidHourDuration': return `Invalid hour duration for task "${name}"`;
    case 'hourTaskWithoutWorkHours': return `Hour-based task "${name}" has no valid working hours in its calendar`;
    case 'taskWithoutWorkHours': return `Task "${name}" has no valid working hours in its calendar`;
    case 'calendarWithoutWorkTime': return `Cannot schedule task "${name}" until working hours are set in calendar "${info.calendarName}"`;
    case 'noWorkingHours': return 'Project calendar has no valid working hours';
    case 'invalidStartDate': return `Invalid start date for task "${name}"`;
  }
}

function missingWorkingTime(task: Task, engine: CalendarEngine): ScheduleErrorInfo {
  return { code: 'calendarWithoutWorkTime', taskName: task.name, calendarName: engine.calendarName };
}

function hasFixedDates(task: Task): boolean {
  return isManuallyScheduled(task) || isPinnedComplete(task.time);
}

function needsWorkingTime(task: Task): boolean {
  if (hasFixedDates(task) || isElapsedTask(task) || isZeroDurationMilestone(task)) return false;
  return (taskDurationUnit(task) === 'hours' ? task.time.durationMinutes! : task.time.scheduleDuration) > 0;
}

function hasRecurringHours(engine: CalendarEngine): boolean {
  return engine.hasWorkingTime && engine.hasRecurringWorkInBothDirections();
}

function emptyResult(errorInfo: ScheduleErrorInfo, cycleTaskIds?: string[]): CPMResult {
  return {
    tasks: new Map(),
    criticalPath: [],
    drivingSequenceIds: [],
    sequenceFreeFloat: recordById(),
    truncatedLeadSequenceIds: [],
    violatedConstraintTaskIds: [],
    missedDeadlineTaskIds: [],
    outOfSequenceSequenceIds: [],
    nearCriticalTaskIds: [],
    criticalPaths: [[]],
    floatPathByTask: recordById(),
    hammockNoFinishDriverTaskIds: [],
    projectEnd: '',
    projectDuration: 0,
    error: scheduleErrorLegacyText(errorInfo),
    errorInfo,
    ...(cycleTaskIds ? { cycleTaskIds } : {}),
  };
}

export class CPMSolver {
  private tasks: Map<string, Task>;
  private sequences: ExpandedSequence[];
  private projectCal: WorkCalendar;
  private registry: WorkCalendar[];
  private projectEngine: CalendarEngine;
  private readonly twentyFourHourLagEngine = new CalendarEngine(TWENTY_FOUR_HOUR_LAG_CALENDAR);
  private engineCache = new Map<string, CalendarEngine>();

  private successors = new Map<string, ExpandedSequence[]>();
  private predecessors = new Map<string, ExpandedSequence[]>();
  private readonly taskIdsWithSuccessor: ReadonlySet<string>;
  private writePhaseDuration: WritePhaseDuration | undefined;

  private seqConstraint: Map<string, Date> = new Map();
  private requiredFinishAtShiftOpening = new Set<string>();
  private completedOutOfSequenceEs: Map<string, Date> = new Map();
  private completedOutOfSequenceRelation: Map<string, { at: Date; eng: CalendarEngine }> = new Map();
  private completedPhysicalPoints: Map<string, Date> = new Map();
  private truncatedLeadIds: string[] = [];
  private hardPinViolatedIds: string[] = [];
  private hammockNoFinishDriverIds: string[] = [];
  private cappedTaskIds: string[] = [];
  private readonly refusedExpectedFinishes = new Map<string, string>();
  private remainingStarts = new Map<string, string>();
  private boundedCalendarFailure: ScheduleErrorInfo | undefined;
  private externalLagCalendarFallbackIds = new Set<string>();
  private plannedFloorTraceByTaskId: Record<string, CPMPlannedFloorTrace> = {};
  private backwardFloatTrace: CpmBackwardFloatTrace | undefined;

  private options: CPMOptions;
  private dataDate: Date | null = null;
  private dateDrivers: Record<string, TaskDateDriver> | null = null;
  private rawDataDate: Date | null = null;
  private projectStartRaw: Date | null = null;
  private readonly droppedSequenceIds: string[];
  private readonly p6FinishBoundaryStartTaskIds: Set<string>;
  private static lastDroppedWarningSignature: string | null = null;

  constructor(
    tasks: Task[],
    sequences: ExpandedSequence[],
    projectCalendar: WorkCalendar,
    registry: WorkCalendar[] = [],
    options: CPMOptions,
    private readonly statusFloorAnchors?: Map<string, Date>,
  ) {
    this.tasks = new Map(tasks.map(t => [t.id, t]));

    const kept: ExpandedSequence[] = [];
    const dropped: string[] = [];
    for (const seq of sequences) {
      if (this.tasks.has(seq.predecessorId) && this.tasks.has(seq.successorId)) {
        kept.push(seq.phaseLag ? { ...seq } : seq);
      } else {
        dropped.push(seq.id);
      }
    }
    const schedulingOptions = options.schedulingOptions;
    this.sequences = schedulingOptions?.p6RelationFinishBoundary === true
      ? kept
      : kept.map(sequence => sequence.p6StartAtPredecessorFinishBoundary === true
        ? { ...sequence, p6StartAtPredecessorFinishBoundary: undefined }
        : sequence);
    this.droppedSequenceIds = dropped;
    this.p6FinishBoundaryStartTaskIds = new Set(
      this.sequences.filter(sequence => sequence.p6StartAtPredecessorFinishBoundary === true)
        .map(sequence => sequence.successorId),
    );
    if (dropped.length > 0) {
      const signature = [...dropped].sort().join(',');
      if (signature !== CPMSolver.lastDroppedWarningSignature) {
        CPMSolver.lastDroppedWarningSignature = signature;
        console.warn(
          `CPMSolver: ${dropped.length} relatie(s) genegeerd omdat voorganger of opvolger geen ` +
          'bladtaak is in de meegegeven set (verweesd/ongeldig taak-id, of een aanroeper die ' +
          `expandSummaryRelations niet gebruikt). Relatie-id's: ${dropped.join(', ')}.`,
        );
      }
    }

    this.projectCal = projectCalendar;
    this.registry = registry;
    this.projectEngine = new CalendarEngine(calendarForSolver(projectCalendar));
    this.engineCache.set(projectCalendar.id, this.projectEngine);
    this.options = withEffectiveProjectEndAnchor(options);
    this.taskIdsWithSuccessor = new Set(this.sequences.map(seq => seq.predecessorId));
    this.indexRelations();
  }

  private indexRelations(): void {
    for (const id of this.tasks.keys()) {
      this.successors.set(id, []);
      this.predecessors.set(id, []);
    }
    for (const seq of this.sequences) {
      this.successors.get(seq.predecessorId)?.push(seq);
      this.predecessors.get(seq.successorId)?.push(seq);
    }
  }

  private engineForCal(cal: WorkCalendar): CalendarEngine {
    return engineForTaskCalendar(this.engineCache, calendarForSolver(cal));
  }

  private calendarFor(task: Task): CalendarEngine {
    return this.engineForCal(resolveCalendar(task.calendarId, this.registry, this.projectCal));
  }

  private p6CompletedDataDateWindowDecision(task: Task): P6CompletedWindowDecision {
    return explainP6CompletedDataDateWindowResolved(task, this.dataDate, this.options.schedulingOptions);
  }

  private completedPredecessorRelationWindow(
    predTask: Task,
    window: { es: Date; ef: Date },
  ): { es: Date; ef: Date } {
    const outOfSequenceRelation = this.completedOutOfSequenceRelation.get(predTask.id);
    if (outOfSequenceRelation) return { es: outOfSequenceRelation.at, ef: outOfSequenceRelation.at };
    if (this.completedPhysicalPoints.has(predTask.id)) return window;
    if (this.options.schedulingOptions?.p6CompletedPredecessorAtDataDate !== true) return window;
    if (this.dataDate === null) return window;
    const t = predTask.time;
    if (!(t.actualFinish && t.completion >= 1)) return window;
    const progressCal = this.progressCalendarFor(predTask);
    if (!progressCal.hasOwnWorkBlocks) return window;
    const cap = progressCal.prevWorkInstant(this.snapOnOrAfter(progressCal, this.dataDate));
    if (Number.isNaN(cap.getTime()) || window.ef <= cap) return window;
    return { es: window.es, ef: cap };
  }

  private relationEngineFor(predTask: Task): CalendarEngine {
    return this.completedOutOfSequenceRelation.get(predTask.id)?.eng ?? this.calendarFor(predTask);
  }

  private completedOutOfSequenceRelationSeq(predTask: Task, seq: Sequence, succCal: CalendarEngine): Sequence {
    if (!this.completedOutOfSequenceEs.has(predTask.id) && !this.completedPhysicalPoints.has(predTask.id)) return seq;
    const lagEng = this.relDeps.lagEngine(this.relationEngineFor(predTask), succCal);
    return this.completedRemainingLagSeq(seq, predTask, lagEng);
  }

  private recordCompletedPhysicalPoint(
    task: Task,
    preds: Sequence[],
    results: Map<string, { es: Date; ef: Date }>,
    progressCal: CalendarEngine,
  ): Date | null {
    if (this.dataDate === null || this.rawDataDate === null || !progressCal.hasOwnWorkBlocks) return null;
    if (!explainP6CompletedPhysicalPoint(task, this.rawDataDate, this.options.schedulingOptions).eligible) return null;
    let point = new Date(this.rawDataDate.getTime());
    for (const seq of preds) {
      const predTask = this.tasks.get(seq.predecessorId);
      const predResult = results.get(seq.predecessorId);
      if (!predTask || !predResult || predTask.isHammock) continue;
      const predPoint = this.completedPhysicalPoints.get(predTask.id);
      if (!predPoint && predTask.time.completion >= 1) continue;
      const predEng = this.calendarFor(predTask);
      const lagEng = this.relDeps.lagEngine(predEng, progressCal);
      const relSeq = predPoint
        ? this.completedRemainingLagSeq(seq, predTask, lagEng)
        : this.inProgressStartLagSeq(predTask, seq, lagEng);
      const fromStart = seq.type === 'START_START' || seq.type === 'START_FINISH';
      const anchorResult = predPoint ? predResult : this.inProgressStartLagAnchor(predTask, seq, lagEng, predResult);
      const anchor = predPoint ?? (fromStart ? anchorResult.es : anchorResult.ef);
      const bound = this.physicalPointLag(anchor, relSeq, predTask, lagEng, 1);
      if (Number.isNaN(bound.getTime())) continue;
      if (bound > point) point = bound;
    }
    this.completedPhysicalPoints.set(task.id, point);
    return point;
  }

  private inProgressStartLagSeq(predTask: Task, seq: Sequence, lagEng: CalendarEngine): Sequence {
    const lag = this.inProgressStartLag(predTask, seq, lagEng);
    if (!lag || lag.remaining === lag.lagMinutes) return seq;
    const remaining = lag.remaining;
    return { ...seq, lagMinutes: remaining, lagDays: remaining / (lagEng.hoursPerDay * 60), lagPercent: undefined };
  }

  private inProgressStartLag(
    predTask: Task, seq: Sequence, lagEng: CalendarEngine,
  ): { lagMinutes: number; remaining: number } | null {
    const so = this.options.schedulingOptions;
    if (so?.p6InProgressStartLagElapsed !== true || so.p6UseRemainingStartForProgress !== true) return null;
    if (seq.type !== 'START_START' || this.dataDate === null || !lagEng.hasOwnWorkBlocks) return null;
    if (seq.lagUnit === 'ELAPSEDTIME') return null;
    const t = predTask.time;
    if (!t.actualStart || t.completion >= 1) return null;
    const lagMinutes = this.resolveLagMinutes(seq, predTask, lagEng);
    if (!(lagMinutes > 0)) return null;
    const actualStart = parseInstant(t.actualStart);
    if (Number.isNaN(actualStart.getTime()) || actualStart >= this.dataDate) return null;
    const remaining = Math.max(0, lagMinutes - lagEng.workMinutesBetween(actualStart, this.dataDate));
    return { lagMinutes, remaining };
  }

  private inProgressStartLagAnchor<T extends { es: Date }>(
    predTask: Task, seq: Sequence, lagEng: CalendarEngine, predResult: T,
  ): T {
    if (this.options.schedulingOptions?.startToStartLagFrom !== 'actualStart') return predResult;
    if (this.dataDate === null || !this.inProgressStartLag(predTask, seq, lagEng)) return predResult;
    return { ...predResult, es: new Date(this.dataDate.getTime()) };
  }

  private physicalPointLag(anchor: Date, seq: Sequence, predTask: Task, lagEng: CalendarEngine, sign: 1 | -1): Date {
    if (seq.lagUnit === 'ELAPSEDTIME') {
      const minutes = this.resolveElapsedMinutes(seq, predTask);
      return new Date(anchor.getTime() + sign * elapsedMilliseconds(minutes));
    }
    const minutes = sign * this.resolveLagMinutes(seq, predTask, lagEng);
    return this.walkCalendar(lagEng, anchor, minutes, 'minutes', predTask);
  }

  private recordCompletedOutOfSequenceWindow(
    task: Task,
    preds: Sequence[],
    results: Map<string, { es: Date; ef: Date }>,
    progressCal: CalendarEngine,
  ): void {
    if (this.options.schedulingOptions?.p6CompletedOutOfSequenceWindow !== true) return;
    if (this.options.progressMode === 'PROGRESS_OVERRIDE') return;
    if (this.dataDate === null || !progressCal.hasOwnWorkBlocks || preds.length === 0) return;
    if (!this.p6CompletedDataDateWindowDecision(task).eligible) return;
    const windowEs = this.snapOnOrAfter(progressCal, this.dataDate);
    let anchor = windowEs;
    let relation: { at: Date; eng: CalendarEngine } | null = null;
    for (const seq of preds) {
      if (seq.type !== 'FINISH_START' && seq.type !== 'START_START') continue;
      const predTask = this.tasks.get(seq.predecessorId);
      const rawPredResult = results.get(seq.predecessorId);
      if (!predTask || !rawPredResult || predTask.isHammock) continue;
      const predOnWindowRoute = this.p6CompletedDataDateWindowDecision(predTask).eligible;
      if (predOnWindowRoute) {
        if (!this.completedOutOfSequenceEs.has(predTask.id)) continue;
      } else if (predTask.time.completion >= 1) {
        continue;
      }
      const predResult = this.completedPredecessorRelationWindow(predTask, rawPredResult);
      const relSeq = this.completedOutOfSequenceRelationSeq(predTask, seq, progressCal);
      const predEng = this.relationEngineFor(predTask);
      const bound = forwardConstraint(this.relDeps, predResult, predTask, relSeq, task, predEng, predEng, false);
      if (Number.isNaN(bound.getTime())) continue;
      const es = this.snapOnOrAfter(progressCal, bound);
      if (es > anchor) anchor = es;
      if (relation === null || bound > relation.at) relation = { at: bound, eng: predEng };
    }
    if (anchor > windowEs && relation !== null) {
      this.completedOutOfSequenceEs.set(task.id, anchor);
      this.completedOutOfSequenceRelation.set(task.id, relation);
    }
  }

  private lateFinishOnOwnCalendar(eng: CalendarEngine, lateFinish: Date): Date {
    if (this.options.schedulingOptions?.p6LateFinishOnOwnCalendar !== true || !eng.hasOwnWorkBlocks) return lateFinish;
    const t = lateFinish.getTime();
    if (eng.nextWorkInstant(lateFinish).getTime() === t || eng.prevWorkInstant(lateFinish).getTime() === t) return lateFinish;
    const snapped = eng.prevWorkInstant(lateFinish);
    return Number.isNaN(snapped.getTime()) ? lateFinish : snapped;
  }

  private remainingDurationTaskForStartRelation(task: Task, eng: CalendarEngine): Task {
    if (this.options.schedulingOptions?.p6UseRemainingStartForProgress !== true || !eng.hasOwnWorkBlocks) return task;
    const t = task.time;
    if (t.actualStart === undefined || !(t.completion > 0 && t.completion < 1)) return task;
    if (t.durationType === 'ELAPSEDTIME' || (task.splitGaps?.length ?? 0) > 0) return task;
    const planned = durationMinutesOf(task, eng);
    const rest = t.remainingMinutes;
    if (rest === undefined || !(rest >= 0) || rest >= planned) return task;
    if (rest === 0) {
      return { ...task, isMilestone: true, milestoneKind: undefined, time: { ...t, scheduleDuration: 0, durationMinutes: 0 } };
    }
    return taskDurationUnit(task) === 'hours'
      ? { ...task, time: { ...t, durationMinutes: rest } }
      : { ...task, time: { ...t, scheduleDuration: rest / (eng.hoursPerDay * 60) } };
  }

  private progressOverrideIgnoresRelation(predTask: Task, succTask: Task): boolean {
    if (this.options.schedulingOptions?.p6ProgressOverrideIgnoresStartedSuccessor !== true) return false;
    if (this.options.progressMode !== 'PROGRESS_OVERRIDE') return false;
    const succStarted = !!succTask.time.actualStart || succTask.time.completion > 0;
    return succStarted && succTask.time.completion < 1 && predTask.time.completion < 1;
  }

  private finishNotBeforeFinishFinishBound(
    preds: Sequence[], results: Map<string, { es: Date; ef: Date }>, cal: CalendarEngine, earlyFinish: Date,
  ): Date {
    if (this.options.schedulingOptions?.p6FinishNotBeforeFinishFinishBound !== true || !cal.hasOwnWorkBlocks) return earlyFinish;
    let out = earlyFinish;
    for (const seq of preds) {
      if (seq.type !== 'FINISH_FINISH' || seq.lagUnit === 'ELAPSEDTIME') continue;
      const predTask = this.tasks.get(seq.predecessorId);
      const rawPredResult = results.get(seq.predecessorId);
      if (!predTask || !rawPredResult || predTask.isHammock) continue;
      const predResult = this.completedPredecessorRelationWindow(predTask, rawPredResult);
      const lagEng = this.relDeps.lagEngine(this.relationEngineFor(predTask), cal);
      if (!lagEng.hasOwnWorkBlocks) continue;
      let bound = this.shiftLagPred(lagEng, predResult.ef, seq, predTask, 1);
      const predIsStartMilestone = isZeroDurationMilestone(predTask) && predTask.milestoneKind !== 'FINISH'
        && predTask.time.completion < 1;
      if (!predIsStartMilestone) bound = lagEng.prevWorkInstant(bound);
      if (Number.isNaN(bound.getTime()) || bound <= out || cal.workMinutesBetween(out, bound) !== 0) continue;
      const snapped = this.snapOnOrAfter(cal, bound);
      if (!Number.isNaN(snapped.getTime()) && snapped > out) out = snapped;
    }
    return out;
  }

  private finishFinishAtStartMilestoneLateFinish(
    seq: Sequence, succTask: Task, predEng: CalendarEngine, succEng: CalendarEngine,
  ): boolean {
    return this.options.schedulingOptions?.p6FinishFinishStartMilestoneLateFinish === true
      && seq.type === 'FINISH_FINISH'
      && predEng.hasOwnWorkBlocks && succEng.hasOwnWorkBlocks
      && succTask.isMilestone && succTask.milestoneKind === 'START'
      && isZeroDurationMilestone(succTask);
  }

  private completedRemainingLagSeq(seq: Sequence, task: Task, lagEng: CalendarEngine): Sequence {
    if (this.options.schedulingOptions?.p6CompletedRemainingLag !== true) return seq;
    if (this.dataDate === null || !lagEng.hasOwnWorkBlocks || seq.lagUnit === 'ELAPSEDTIME') return seq;
    if (!task.time.actualFinish || task.time.completion < 1) return seq;
    const lagMinutes = this.resolveLagMinutes(seq, task, lagEng);
    if (!(lagMinutes > 0)) return seq;
    const actualFinish = parseInstant(task.time.actualFinish);
    if (Number.isNaN(actualFinish.getTime()) || actualFinish >= this.dataDate) return seq;
    const elapsed = lagEng.workMinutesBetween(actualFinish, this.dataDate);
    const remaining = Math.max(0, lagMinutes - elapsed);
    if (remaining === lagMinutes) return seq;
    return { ...seq, lagMinutes: remaining, lagDays: remaining / (lagEng.hoursPerDay * 60), lagPercent: undefined };
  }

  private recordBackwardFloatTrace(
    taskId: string,
    update: Partial<CpmTaskBackwardFloatTrace>,
  ): void {
    if (!this.backwardFloatTrace) return;
    const previous = this.backwardFloatTrace.byTaskId[taskId] ?? {
      lateFinishSource: 'projectEnd',
      lateStartSource: 'subDuration',
      freeFloatSource: 'derivedFromSuccessor',
      displayActualLate: false,
      completedWindow: { eligible: false, reason: 'conventionOff' } as const,
      backwardActualPin: { eligible: false, reason: 'missingDataDate' } as const,
      displayActualLateDecision: { eligible: false, reason: 'missingDataDate' } as const,
    };
    this.backwardFloatTrace.byTaskId[taskId] = { ...previous, ...update };
  }

  private progressCalendarFor(task: Task, fallback = this.calendarFor(task)): CalendarEngine {
    let progressCal = fallback;
    if (task.timephasedDurationWalks && task.timephasedDurationWalks.length === 1) {
      const candidate = this.engineForCal(
        resolveCalendar(task.timephasedDurationWalks[0].resourceCalendarId, this.registry, this.projectCal),
      );
      if (candidate.isHourMode) progressCal = candidate;
    }
    return progressCal;
  }

  private snapOnOrAfter(eng: CalendarEngine, d: Date): Date {
    return snapWorkInstantOnOrAfter(eng, d);
  }
  private snapActualForward(eng: CalendarEngine, d: Date): Date {
    const snapped = this.snapOnOrAfter(eng, d);
    return utcDayStart(snapped).getTime() === utcDayStart(d).getTime() ? snapped : d;
  }
  private snapOnOrBefore(eng: CalendarEngine, d: Date): Date {
    return eng.prevWorkInstant(d);
  }
  private snapStrictAfter(eng: CalendarEngine, d: Date): Date {
    return eng.nextWorkInstantAfter(d);
  }
  private snapStrictBefore(eng: CalendarEngine, d: Date): Date {
    return eng.prevWorkInstantBefore(d);
  }
  private snapSuccessorEarlyStart(
    eng: CalendarEngine,
    d: Date,
    task: Task,
    preserveP6FinishBoundary = false,
  ): Date {
    if (isElapsedTask(task)) return d;
    if ([task.constraint, task.constraint2].some(c =>
      this.milestoneConstraintMoment(task, c, eng)?.getTime() === d.getTime())) return d;
    if (isZeroDurationMilestone(task)
      && this.snapOnOrBefore(eng, d).getTime() === d.getTime()
      && [task.constraint, task.constraint2].some(c =>
        c?.type === 'FNET' && this.forwardBoundOf(task, c, eng)?.getTime() === d.getTime())) return d;
    if (preserveP6FinishBoundary
      && this.snapOnOrBefore(eng, d).getTime() === d.getTime()) return d;
    const p6FinishBoundary = this.p6ZeroDurationUsesFinishBoundary(task, eng);
    if (isZeroDurationMilestone(task)
      && (task.milestoneKind === 'FINISH' || p6FinishBoundary
        || (!task.milestoneKind && (this.predecessors.get(task.id) ?? []).some(seq =>
          (seq.type === 'FINISH_FINISH' || seq.type === 'START_FINISH')
          && this.seqConstraint.get(seq.id)?.getTime() === d.getTime()))
        || (!task.milestoneKind && [task.constraint, task.constraint2].some(c =>
          (c?.type === 'FNET' || c?.type === 'MFO')
          && this.constraintInstant(c, eng)?.getTime() === d.getTime())))) {
      if (this.snapOnOrBefore(eng, d).getTime() === d.getTime()) return d;
    }
    return this.snapOnOrAfter(eng, d);
  }

  private isFinishMilestone(task: Task, eng: CalendarEngine): boolean {
    return (this.p6ZeroDurationUsesFinishBoundary(task, eng) && isZeroDurationMilestone(task))
      || (task.isMilestone && task.milestoneKind === 'FINISH');
  }
  private p6ZeroDurationUsesFinishBoundary(task: Task, eng: CalendarEngine): boolean {
    if (this.options.schedulingOptions?.p6ZeroDurationUsesPlannedBoundary !== true
      || !eng.hasOwnWorkBlocks || !isZeroDurationMilestone(task)) return false;
    const planned = parseInstant(task.time.scheduleStart);
    if (Number.isNaN(planned.getTime())) return false;
    const minute = planned.getUTCHours() * 60 + planned.getUTCMinutes();
    return eng.effectiveBandsOn(planned).some(band => band.end === minute);
  }
  private p6ZeroDurationActivityUsesBoundaryPair(task: Task, eng: CalendarEngine): boolean {
    if (this.options.schedulingOptions?.p6ZeroDurationUsesPlannedBoundary !== true
      || !eng.hasOwnWorkBlocks || task.time.scheduleDuration !== 0
      || (task.p6ActivityType !== 'TT_Task' && task.p6ActivityType !== 'TT_Rsrc')) return false;
    const plannedStart = parseInstant(task.time.scheduleStart);
    const plannedFinish = parseInstant(task.time.scheduleFinish);
    return !Number.isNaN(plannedStart.getTime()) && !Number.isNaN(plannedFinish.getTime())
      && plannedFinish < plannedStart;
  }
  private p6PreviousCalendarFinishBoundary(task: Task, start: Date): Date {
    const plannedFinish = parseInstant(task.time.scheduleFinish);
    const clockMs = (plannedFinish.getUTCHours() * 60 + plannedFinish.getUTCMinutes()) * MS_PER_MIN;
    return new Date(utcDayStart(start).getTime() - MS_PER_DAY + clockMs);
  }

  private rootFloor(task: Task, eng: CalendarEngine): Date {
    const time = task.time;
    if (hasFixedDates(task) && !hasRecurringHours(eng)) {
      const start = isManuallyScheduled(task) ? time.scheduleStart : time.actualStart ?? time.actualFinish ?? time.scheduleStart;
      const own = parseInstant(start);
      return this.projectStartRaw && this.projectStartRaw > own ? this.projectStartRaw : own;
    }
    const asap = this.asapRootStart(task, eng);
    if (asap) return asap;
    const start = parseInstant(time.scheduleStart);
    const anchor = isZeroDurationMilestone(task) && !eng.hasOwnWorkBlocks && taskDurationUnit(task) !== 'hours'
      ? this.dayFirstBandStart(eng, start) ?? start : start;
    const own = isElapsedTask(task) ? anchor : this.snapOnOrAfter(eng, anchor);
    if (!this.projectStartRaw) return own;
    const floor = this.snapOnOrAfter(eng, this.projectStartRaw);
    return floor > own ? floor : own;
  }

  private ownAnchor(eng: CalendarEngine, scheduleStart: string, task: Task): Date {
    const raw = parseInstant(scheduleStart);
    if (isZeroDurationMilestone(task) && scheduleStart.includes('T')
      && (eng.hasOwnWorkBlocks || taskDurationUnit(task) === 'hours' || eng.isWorkDay(raw))) return raw;
    if (this.isExactBandEnd(eng, raw)) return raw;
    return this.snapOnOrAfter(eng, raw);
  }

  private isExactBandEnd(eng: CalendarEngine, d: Date): boolean {
    const bands = eng.effectiveBandsOn(d);
    if (bands.length === 0) return false;
    const lastBandEndMs = utcDayStart(d).getTime() + bands[bands.length - 1].end * MS_PER_MIN;
    return d.getTime() === lastBandEndMs;
  }

  private dayFirstBandStart(eng: CalendarEngine, d: Date): Date | null {
    const bands = eng.effectiveBandsOn(d);
    if (bands.length === 0) return null;
    return new Date(utcDayStart(d).getTime() + bands[0].start * MS_PER_MIN);
  }

  private isAtDayFirstBandStart(eng: CalendarEngine, d: Date | undefined): boolean {
    return !!d && this.dayFirstBandStart(eng, d)?.getTime() === d.getTime();
  }

  private usesLastProjectDayStart(task: Task, taskId: string, earlyStart: Date | undefined): boolean {
    const eng = this.calendarFor(task);
    const preds = this.predecessors.get(taskId) ?? [];
    return isZeroDurationMilestone(task)
      && ((task.milestoneKind === 'START'
        && (!this.options.schedulingOptions.milestoneWithoutPredecessorAtDayEnd
          || preds.length > 0 || this.taskIdsWithSuccessor.has(taskId)))
        || (!task.milestoneKind && preds.length > 0
          && !preds.some(seq => seq.type === 'FINISH_FINISH' || seq.type === 'START_FINISH')))
      && taskDurationUnit(task) !== 'hours' && !eng.hasOwnWorkBlocks
      && this.isAtDayFirstBandStart(eng, earlyStart);
  }

  private lastProjectDayStart(eng: CalendarEngine, projectEnd: Date, projectEndOpensDay: boolean): Date {
    if (projectEndOpensDay) return this.dayFirstBandStart(eng, projectEnd) ?? projectEnd;
    return this.dayFirstBandStart(eng, workdayDateOfInstant(eng, projectEnd, 'end')) ?? projectEnd;
  }

  private dayLastBandEnd(eng: CalendarEngine, d: Date): Date | null {
    const bands = eng.effectiveBandsOn(d);
    if (bands.length === 0) return null;
    return new Date(utcDayStart(d).getTime() + bands[bands.length - 1].end * MS_PER_MIN);
  }

  private readonly relDeps: RelationDeps = {
    lagEngine: (predEng, succEng) => {
      switch (this.options.schedulingOptions?.lagCalendar) {
        case 'successor': return succEng;
        case 'projectDefault': return this.projectEngine;
        case '24hour': return this.twentyFourHourLagEngine;
        case 'predecessor':
        default: return predEng;
      }
    },
    isZeroWorkLag: (seq, predTask, lagEng) => this.workingLag(seq, predTask, lagEng).amount === 0,
    resolveElapsedMinutes: (seq, predTask) => this.resolveElapsedMinutes(seq, predTask),
    shiftLagPred: (predEng, base, seq, predTask, sign) => this.shiftLagPred(predEng, base, seq, predTask, sign),
    startFromFinish: (eng, finish, task) => this.startFromFinish(eng, finish, task),
    finishFromStart: (eng, start, task) => this.finishFromStart(eng, start, task),
    snapOnOrAfter: (eng, d) => this.snapOnOrAfter(eng, d),
    snapOnOrBefore: (eng, d) => this.snapOnOrBefore(eng, d),
    snapStrictAfter: (eng, d) => this.snapStrictAfter(eng, d),
    snapStrictBefore: (eng, d) => this.snapStrictBefore(eng, d),
    countsInWorkdays: (task) => this.countsInWorkdays(task),
    latestFittingFinish: (guess, fits) =>
      this.latestFittingMoment(guess, null, finish => this.probeCalendarWalk(() => fits(finish)) ?? false) ?? guess,
  };

  private addDuration(eng: CalendarEngine, start: Date, task: Task): Date {
    return this.addDurationChecked(eng, start, task).date;
  }

  private recordCappedTask(task: Task, engine: CalendarEngine): void {
    if (engine.hasFiniteWorkingTime()) {
      this.boundedCalendarFailure ??= { code: 'taskWithoutWorkHours', taskName: task.name };
    } else {
      this.cappedTaskIds.push(task.id);
    }
  }

  private walkCalendar(
    eng: CalendarEngine, anchor: Date, amount: number, measure: 'workdays' | 'minutes', task: Task,
  ): Date {
    if (amount === 0 || Number.isNaN(amount)) return new Date(anchor.getTime());
    if (!eng.hasWorkingTime) {
      this.boundedCalendarFailure ??= missingWorkingTime(task, eng);
      return new Date(anchor.getTime());
    }
    if (measure === 'minutes' && !eng.hasFiniteWorkingTime()) {
      return amount > 0 ? eng.addWorkMinutes(anchor, amount) : eng.subtractWorkMinutes(anchor, -amount);
    }
    const result = measure === 'workdays'
      ? amount > 0 ? eng.addMeasuredWorkdaysChecked(anchor, amount) : eng.subtractMeasuredWorkdaysChecked(anchor, -amount)
      : amount > 0 ? eng.addWorkMinutesChecked(anchor, amount) : eng.subtractWorkMinutesChecked(anchor, -amount);
    if (eng.hasFiniteWorkingTime() && result.capped) this.recordCappedTask(task, eng);
    return result.date;
  }

  private shiftCalendarDays(eng: CalendarEngine, anchor: Date, days: number, task: Task): Date {
    if (!eng.hasBoundedWorkingTimes()) return eng.addWorkingDaysSigned(anchor, days);
    const result = eng.addWorkingDaysSignedChecked(anchor, days);
    if (result.capped) this.recordCappedTask(task, eng);
    return result.date;
  }

  private probeCalendarWalk<T>(probe: () => T): T | undefined {
    const failure = this.boundedCalendarFailure;
    const candidate = probe();
    if (failure === this.boundedCalendarFailure) return candidate;
    this.boundedCalendarFailure = failure;
    return undefined;
  }

  private relationBound<T>(successor: Task, calculate: () => T): T | undefined {
    return isPinnedComplete(successor.time) ? this.probeCalendarWalk(calculate) : calculate();
  }

  private addMinutesChecked(eng: CalendarEngine, start: Date, minutes: number): { date: Date; capped: boolean } {
    return eng.hasFiniteWorkingTime()
      ? eng.addWorkMinutesChecked(start, minutes)
      : { date: eng.addWorkMinutes(start, minutes), capped: false };
  }

  private addDurationChecked(eng: CalendarEngine, start: Date, task: Task): { date: Date; capped: boolean } {
    if (isZeroDurationMilestone(task)) return { date: new Date(start.getTime()), capped: false };
    if (task.time.durationType === 'ELAPSEDTIME') {
      return { date: addElapsedMinutes(start, elapsedMinutesOf(task, eng)), capped: false };
    }
    if (this.countsInWorkdays(task)) {
      const totalDays = splitTotalSpanDays(task, eng);
      if (totalDays <= 0) return { date: new Date(start.getTime()), capped: false };
      return eng.addMeasuredWorkdaysChecked(start, totalDays);
    }
    const totalMinutes = splitTotalSpanMinutes(task.splitGaps, this.workMinutesOf(task, eng));
    const hasDuration = CalendarEngine.walkMs(totalMinutes) > 0;
    if (hasDuration && this.p6FinishBoundaryStartTaskIds.has(task.id)
      && this.isExactBandEnd(eng, start)) {
      return this.addMinutesChecked(eng, eng.nextWorkInstantAfter(start), totalMinutes);
    }
    const walkStart = !eng.hasBoundedWorkingTimes() && hasDuration && this.isExactBandEnd(eng, start)
      ? this.dayFirstBandStart(eng, start) ?? start
      : start;
    return this.addMinutesChecked(eng, walkStart, totalMinutes);
  }

  private countsInWorkdays(task: Task): boolean {
    return taskCountsInWorkdays(
      { time: { durationUnit: taskDurationUnit(task), durationType: task.time.durationType } },
      { workdayDurationMeasure: this.options.schedulingOptions?.workdayDurationMeasure },
    );
  }

  private workMinutesOf(task: Task, eng: CalendarEngine): number {
    const minutes = durationMinutesOf(task, eng);
    return taskDurationUnit(task) === 'hours' ? minutes : Math.round(minutes);
  }

  private static daysAsWorkMinutes(days: number, eng: CalendarEngine): number {
    return Math.round(days * eng.hoursPerDay * 60);
  }
  private subDuration(eng: CalendarEngine, end: Date, task: Task, actualEarlyStart: Date | null = null): Date {
    if (isZeroDurationMilestone(task)) return new Date(end.getTime());
    if (task.time.durationType === 'ELAPSEDTIME') {
      return subtractElapsedMinutes(end, elapsedMinutesOf(task, eng));
    }
    if (this.countsInWorkdays(task)) {
      const totalDays = splitTotalSpanDays(task, eng);
      if (totalDays <= 0) return new Date(end.getTime());
      return this.walkCalendar(eng, end, -totalDays, 'workdays', task);
    }
    const totalMinutes = splitTotalSpanMinutes(task.splitGaps, this.workMinutesOf(task, eng));
    const natural = this.walkCalendar(eng, end, -totalMinutes, 'minutes', task);
    if (
      totalMinutes > 0
      && (this.predecessors.get(task.id) ?? []).length === 0
      && task.time.scheduleStart
      && actualEarlyStart
    ) {
      const rawOwn = parseInstant(task.time.scheduleStart);
      if (this.isExactBandEnd(eng, rawOwn) && actualEarlyStart.getTime() === rawOwn.getTime()) {
        const naturalDayStart = this.dayFirstBandStart(eng, natural);
        if (naturalDayStart && naturalDayStart.getTime() === natural.getTime()) {
          const mirrored = this.dayLastBandEnd(eng, natural);
          if (mirrored) return mirrored;
        }
      }
    }
    return natural;
  }

  private subRemainingDuration(eng: CalendarEngine, end: Date, task: Task): Date {
    const work = this.progressWork(task, eng);
    if (work.measure === 'elapsed') {
      return subtractElapsedMinutes(end, CPMSolver.elapsedWorkMinutes(work.remaining, task));
    }
    const remainingWithGaps = this.remainingWithSplitGaps(task, eng, work);
    return this.walkCalendar(eng, end, -remainingWithGaps, work.measure, task);
  }

  private progressWork(task: Task, eng: CalendarEngine): ProgressWork {
    const t = task.time;
    const inHours = taskDurationUnit(task) === 'hours';
    if (!isZeroDurationMilestone(task) && t.durationType === 'ELAPSEDTIME') {
      const total = inHours ? durationMinutesOf(task, eng) : t.scheduleDuration;
      const fromCompletion = inHours ? Math.round(total * (1 - t.completion)) : total * (1 - t.completion);
      return { measure: 'elapsed', total, remaining: Math.max(0, (inHours ? t.remainingMinutes : t.remainingTime) ?? fromCompletion) };
    }
    if (this.countsInWorkdays(task)) {
      const total = t.scheduleDuration;
      return { measure: 'workdays', total, remaining: Math.max(0, t.remainingTime ?? total * (1 - t.completion)) };
    }
    const total = this.workMinutesOf(task, eng);
    const rest = inHours
      ? t.remainingMinutes
      : t.remainingTime !== undefined ? CPMSolver.daysAsWorkMinutes(t.remainingTime, eng) : undefined;
    return { measure: 'minutes', total, remaining: Math.max(0, rest ?? Math.round(total * (1 - t.completion))) };
  }

  private static elapsedWorkMinutes(amount: number, task: Task): number {
    return taskDurationUnit(task) === 'hours' ? amount : Math.round(amount * 24 * 60);
  }

  private remainingWithSplitGaps(task: Task, eng: CalendarEngine, work: ProgressWork): number {
    if (work.measure === 'elapsed' || !task.splitGaps || task.splitGaps.length === 0) return work.remaining;
    const perUnit = work.measure === 'minutes' ? 1 : eng.hoursPerDay * 60;
    const totalSpanMinutes = work.total * perUnit;
    const remainingMinutes = work.remaining * perUnit;
    const completedSpanMinutes = Math.max(0, totalSpanMinutes - remainingMinutes);
    const totalAxisMinutes = splitTotalSpanMinutes(task.splitGaps, totalSpanMinutes);
    const completedAxisMinutes = splitTotalSpanMinutes(task.splitGaps, completedSpanMinutes);
    return Math.max(0, totalAxisMinutes - completedAxisMinutes) / perUnit;
  }

  private levelingDelayMinutesUseElapsedTime(task: Task): boolean {
    return isElapsedTask(task) || task.levelingDelayElapsed === true;
  }

  private shiftByLevelingDelay(eng: CalendarEngine, task: Task, date: Date, sign: 1 | -1): Date {
    if (task.levelingDelayMinutes) {
      if (this.levelingDelayMinutesUseElapsedTime(task)) {
        return addElapsedMinutes(date, sign * task.levelingDelayMinutes);
      }
      return this.walkCalendar(eng, eng.nextWorkInstant(date), sign * task.levelingDelayMinutes, 'minutes', task);
    }
    if (task.levelingDelay) {
      return isElapsedTask(task)
        ? addElapsedMinutes(date, sign * task.levelingDelay * 24 * 60)
        : this.shiftCalendarDays(eng, date, sign * task.levelingDelay, task);
    }
    return date;
  }

  private appliesLevelingDelay(task: Task, hasPredecessors: boolean): boolean {
    return !!task.levelingDelay || (hasPredecessors && !!task.levelingDelayMinutes);
  }

  private leveledEarlyStart(eng: CalendarEngine, task: Task, start: Date, hasPredecessors: boolean): Date {
    if (!this.appliesLevelingDelay(task, hasPredecessors)) return start;
    const shifted = this.shiftByLevelingDelay(eng, task, start, 1);
    if (isElapsedTask(task)) return shifted;
    if (task.levelingDelay) return this.snapSuccessorEarlyStart(eng, shifted, task);
    return this.levelingDelayMinutesUseElapsedTime(task)
      ? this.snapOnOrAfter(eng, shifted)
      : this.snapSuccessorEarlyStart(eng, shifted, task);
  }

  private leveledFinishConstraint(
    seq: Sequence,
    pred: Task, predCal: CalendarEngine, early: { es: Date; ef: Date } | undefined,
    succ: Task, succCal: CalendarEngine, late: { ls: Date; lf: Date },
  ): { ls: Date; lf: Date } | undefined {
    const startFinish = seq.type === 'START_FINISH';
    const dataDate = this.dataDate;
    if ((!startFinish && seq.type !== 'FINISH_FINISH') || !early || !dataDate
      || this.options.schedulingOptions.unstartedIgnoresStatusDate
      || pred.time.completion !== 0 || pred.time.actualStart || pred.time.actualFinish
      || (succ.levelingDelay ?? 0) <= 0 || (succ.levelingDelayMinutes ?? 0) <= 0
      || this.levelingDelayMinutesUseElapsedTime(succ)
      || !this.seqConstraint.has(seq.id) || succ.time.completion !== 0 || succ.time.actualStart
      || isZeroDurationMilestone(succ) || (succ.isMilestone && succ.milestoneKind === 'START') || !this.countsInWorkdays(succ)
      || this.hardPinFinish(pred, predCal)
      || this.hardPinStart(succ, succCal) || this.hardPinFinish(succ, succCal)
      || dataDate > late.ls || this.finishFromStart(succCal, dataDate, succ) > late.lf) return undefined;

    const origin = early.es.getTime();
    const ownStart = !this.predecessors.get(pred.id)?.length;
    const datesAt = (minutes: number): { es: Date; ef: Date } => {
      if (minutes === 0) return early;
      const point = new Date(origin + minutes * MS_PER_MIN);
      const milestoneAtOwnStart = isZeroDurationMilestone(pred)
        && (predCal.hasOwnWorkBlocks || taskDurationUnit(pred) === 'hours' || predCal.isWorkDay(point));
      const acceptsRaw = isElapsedTask(pred) || (ownStart && (milestoneAtOwnStart || this.isExactBandEnd(predCal, point)));
      const es = acceptsRaw ? point : this.snapOnOrAfter(predCal, point);
      return es.getTime() === origin ? early : { es, ef: this.finishFromStart(predCal, es, pred) };
    };
    const startFits = (bound: Date): boolean => {
      const shiftedStart = this.leveledEarlyStart(succCal, succ, this.snapSuccessorEarlyStart(succCal, bound, succ), true);
      const start = shiftedStart < dataDate ? dataDate : shiftedStart;
      return start <= late.ls && this.finishFromStart(succCal, start, succ) <= late.lf;
    };
    const relationCal = this.relationEngineFor(pred);
    const fits = (dates: { es: Date; ef: Date }): boolean => this.probeCalendarWalk(() => {
      if (!startFits(forwardConstraint(this.relDeps, dates, pred, seq, succ, relationCal, succCal))) return false;
      const finishFloor = forwardFinishFloor(this.relDeps, dates.es, pred, seq, succ, relationCal, succCal);
      return !finishFloor || finishFloor <= late.lf;
    }) ?? false;

    const lagCal = this.relDeps.lagEngine(relationCal, succCal);
    const flags = relationBoundaryFlags(pred, succ);
    const requirement = (finish: Date) =>
      finishFinishRequirement(this.relDeps, finish, pred, seq, succ, lagCal, succCal, flags);
    const endOfWorkday = (finish: Date) => succCal.measuredWorkdayEnd(succCal.nextWorkInstant(finish));
    const finishFits = (finish: Date) =>
      this.probeCalendarWalk(() => startFits(this.startFromFinish(succCal, finish, succ))) ?? false;
    const originFits = fits(early);
    const direction = originFits ? 1 : -1;
    const staysOnSameSide = (from: { es: Date; ef: Date }, through: { es: Date; ef: Date }): boolean => {
      if (startFinish) return fits(originFits ? through : from) === originFits;
      const interval = this.probeCalendarWalk(() => ({ first: requirement(from.ef), last: requirement(through.ef) }));
      if (!interval) return false;
      const { first, last } = interval;
      if (!originFits && !finishFits(first.finish) && !finishFits(endOfWorkday(first.finish))) return true;
      if (originFits && finishFits(last.finish) && finishFits(endOfWorkday(last.finish))) return true;
      if (succCal.prevWorkInstant(first.finish) >= last.raw
        || succCal.isFinishRangeWithinWorkBand(first.raw, last.raw)) {
        return finishFits(originFits ? last.finish : first.finish) === originFits;
      }
      if (succCal.prevWorkInstant(last.finish) < first.raw) {
        return finishFits(endOfWorkday(originFits ? last.finish : first.finish)) === originFits;
      }
      return false;
    };
    const firstChange = (near: number, far: number): number | undefined => {
      if (near > far) return undefined;
      const nearDates = datesAt(direction * near);
      if (fits(nearDates) !== originFits) return near;
      if (near === far) return undefined;
      const farDates = datesAt(direction * far);
      if (staysOnSameSide(originFits ? nearDates : farDates, originFits ? farDates : nearDates)) return undefined;
      const middle = Math.floor((near + far) / 2);
      return firstChange(near + 1, middle) ?? firstChange(middle + 1, far);
    };
    for (let size = 1; !Number.isNaN(new Date(origin + direction * (size * 2 - 1) * MS_PER_MIN).getTime()); size *= 2) {
      const change = firstChange(size, size * 2 - 1);
      if (change === undefined) continue;
      const { es, ef } = datesAt(originFits ? change - 1 : -change);
      return { ls: es, lf: ef };
    }
    return undefined;
  }

  private resolveLagMinutes(seq: Sequence, predTask: Task, predEng: CalendarEngine): number {
    if (isFiniteNumber(seq.lagPercent)) {
      const predMin = isZeroDurationMilestone(predTask) ? 0 : durationMinutesOf(predTask, this.calendarFor(predTask));
      return Math.round((predMin * seq.lagPercent) / 100);
    }
    if (isFiniteNumber(seq.lagMinutes)) return seq.lagMinutes;
    const days = Number.isFinite(seq.lagDays) ? seq.lagDays : 0;
    return CPMSolver.daysAsWorkMinutes(days, predEng);
  }
  private resolveElapsedMinutes(seq: Sequence, predTask: Task): number {
    if (isFiniteNumber(seq.lagMinutes)) return seq.lagMinutes;
    return resolveEffectiveLagDays(seq, predTask) * 24 * 60;
  }
  private workingLag(
    seq: Sequence, predTask: Task, lagCal: CalendarEngine,
  ): { amount: number; measure: 'workdays' | 'minutes' } {
    const lagDays = isFiniteNumber(seq.lagPercent)
      ? resolveEffectiveLagDays(seq, predTask)
      : Number.isFinite(seq.lagDays) ? seq.lagDays : 0;
    const measured = lagDays !== 0 && lagCountsInWorkdays(
      seq, { workdayDurationMeasure: this.options.schedulingOptions?.workdayDurationMeasure },
      { time: { durationUnit: taskDurationUnit(predTask), durationType: predTask.time.durationType } },
    );
    return measured ? { amount: lagDays, measure: 'workdays' }
      : { amount: this.resolveLagMinutes(seq, predTask, lagCal), measure: 'minutes' };
  }

  private shiftLagPred(
    predEng: CalendarEngine, base: Date, seq: Sequence, predTask: Task, sign: 1 | -1,
  ): Date {
    const { amount, measure } = this.workingLag(seq, predTask, predEng);
    if (amount === 0 && sign > 0 && hasFixedDates(predTask) && !hasRecurringHours(predEng)) {
      return new Date(base.getTime());
    }
    if (measure === 'workdays' && sign * amount > 0) {
      return this.walkCalendar(predEng, predEng.nextWorkInstant(base), sign * amount, measure, predTask);
    }
    if (sign < 0 && amount > 0) {
      const projected = this.walkCalendar(predEng, base, -amount, measure, predTask);
      const projectedDayStart = this.dayFirstBandStart(predEng, projected);
      if (this.options.schedulingOptions?.p6BackwardLagFinishBoundary === true
        && this.isExactBandEnd(predEng, base)
        && projectedDayStart?.getTime() === projected.getTime()) {
        return predEng.prevWorkInstantBefore(projected);
      }
      return projected;
    }
    if (sign < 0 && amount === 0 && seq.type === 'FINISH_FINISH'
      && this.options.schedulingOptions?.p6BackwardLagFinishBoundary === true
      && this.isExactBandEnd(predEng, base)) {
      return new Date(base.getTime());
    }
    const start = predEng.nextWorkInstant(base);
    return this.walkCalendar(predEng, start, sign * amount, measure, predTask);
  }

  private backwardRelationFinish(
    successor: { ls: Date; lf: Date }, seq: Sequence, predTask: Task, succTask: Task,
    predCal: CalendarEngine, succCal: CalendarEngine, latestFinish: Date, earlyStart: Date,
    successorEarly: { es: Date; ef: Date },
  ): Date {
    const finishMilestone = this.p6ZeroDurationUsesFinishBoundary(succTask, succCal);
    const finishFinishAtStartMilestone = this.finishFinishAtStartMilestoneLateFinish(seq, succTask, predCal, succCal);
    const lagCal = this.relDeps.lagEngine(predCal, succCal);
    const solveBound = () => isElapsedTask(predTask)
      ? this.latestElapsedFinish(successor, seq, predTask, succTask, predCal, succCal, latestFinish, earlyStart, successorEarly)
      : backwardConstraint(
        this.relDeps, successor, seq, predTask, succTask, predCal, succCal, finishMilestone,
        finishFinishAtStartMilestone,
      );
    const boundedSuccessor = this.usesBoundedPlacement(succTask, succCal)
      && !isManuallyScheduled(succTask) && !this.hardPinFinish(succTask, succCal);
    const milestone = isZeroDurationMilestone(predTask);
    const checkHandoff = this.options.provisionalTaskIds && !boundedSuccessor && predCal !== succCal && this.seqConstraint.has(seq.id)
      && seq.type === 'FINISH_START' && seq.lagUnit !== 'ELAPSEDTIME' && !lagCal.hasBoundedWorkingTimes();
    if (checkHandoff || (boundedSuccessor && seq.type !== 'FINISH_FINISH')) {
      const finishSide = seq.type === 'START_FINISH';
      const successorBound = finishSide ? successor.lf : successor.ls;
      const bound = milestone || checkHandoff ? this.probeCalendarWalk(solveBound) : null;
      const finishLimit = bound && bound < latestFinish ? bound : latestFinish;
      if (checkHandoff && bound && forwardConstraint(
        this.relDeps, { es: earlyStart, ef: finishLimit }, predTask, seq, succTask, predCal, succCal, finishMilestone,
      ) <= successorBound) return bound;
      const deadline = seq.lagUnit === 'ELAPSEDTIME'
        ? new Date(successorBound.getTime() - elapsedMilliseconds(this.resolveElapsedMinutes(seq, predTask)))
        : finishLimit;
      const placement = this.latestBoundedPlacement(predTask, predCal, deadline, finishLimit, earlyStart, ({ ls, lf }) => {
        const dates = { es: ls, ef: lf };
        const bound = this.probeCalendarWalk(() => finishSide
          ? forwardBoundedFinishFloor(this.relDeps, dates, predTask, seq, succTask, predCal, succCal)
          : forwardConstraint(this.relDeps, dates, predTask, seq, succTask, predCal, succCal, finishMilestone));
        return !!bound && bound <= successorBound;
      });
      if (placement) return placement.lf;
      this.recordCappedTask(predTask, succCal);
      return latestFinish;
    }

    const boundedFinishLink = seq.type === 'FINISH_FINISH' && boundedSuccessor;
    if (seq.lagUnit === 'ELAPSEDTIME') {
      return boundedFinishLink && isElapsedTask(predTask)
        ? new Date(successor.lf.getTime() - elapsedMilliseconds(this.resolveElapsedMinutes(seq, predTask)))
        : solveBound();
    }
    if (!lagCal.hasBoundedWorkingTimes() && !boundedFinishLink) return solveBound();
    const { amount } = this.workingLag(seq, predTask, lagCal);
    if (boundedFinishLink && amount === 0) return isElapsedTask(predTask) ? successor.lf : predCal.prevWorkInstant(successor.lf);
    if (!lagCal.hasBoundedWorkingTimes() || amount >= 0) return solveBound();

    const bound = this.probeCalendarWalk(solveBound);
    if (bound) return bound;

    const finish = isElapsedTask(predTask) || isZeroDurationMilestone(predTask) ? latestFinish
      : predCal.prevWorkInstantOrNull(latestFinish);
    if (finish) {
      const fits = this.probeCalendarWalk(() => {
        const start = this.startFromFinish(predCal, finish, predTask, true);
        const dates = { es: start, ef: finish };
        const requiredStart = forwardConstraint(
          this.relDeps, dates, predTask, seq, succTask, predCal, succCal, finishMilestone, finishFinishAtStartMilestone,
        );
        if (!(requiredStart <= successor.ls)) return false;
        const finishFloor = forwardFinishFloor(this.relDeps, start, predTask, seq, succTask, predCal, succCal, finishMilestone);
        return !finishFloor || finishFloor <= successor.lf;
      });
      if (fits) return finish;
    }
    return solveBound();
  }

  private startsAtPredecessorFinish(seq: Sequence): boolean {
    return seq.p6StartAtPredecessorFinishBoundary === true;
  }

  private latestElapsedFinish(
    successor: { ls: Date; lf: Date }, seq: Sequence, predTask: Task, succTask: Task,
    predCal: CalendarEngine, succCal: CalendarEngine, latestFinish: Date, earlyStart: Date,
    successorEarly: { es: Date; ef: Date },
  ): Date {
    const lagCal = this.relDeps.lagEngine(predCal, succCal);
    const finishMilestone = this.p6ZeroDurationUsesFinishBoundary(succTask, succCal);
    const finishFinishAtStartMilestone = this.finishFinishAtStartMilestoneLateFinish(seq, succTask, predCal, succCal);
    const keepsBandEnd = this.startsAtPredecessorFinish(seq) || (isZeroDurationMilestone(succTask)
      && !succTask.milestoneKind && (seq.type === 'FINISH_FINISH' || seq.type === 'START_FINISH'));
    const slipsOverBreak = (late: Date, early: Date) => !isElapsedTask(succTask) && early > late
      && succCal.workMinutesBetween(late, early) === 0;
    const latest = (late: Date, early: Date) => slipsOverBreak(late, early)
      && this.snapOnOrBefore(succCal, late).getTime() === late.getTime() ? early : late;
    const latestStart = latest(successor.ls, successorEarly.es);
    const latestEnd = latest(successor.lf, successorEarly.ef);
    const successorStaysPut = isManuallyScheduled(succTask) || this.hardPinStart(succTask, succCal) !== null
      || (latestStart === successor.ls && slipsOverBreak(successor.ls, successorEarly.es));
    const drivesStart = seq.type === 'FINISH_START' || seq.type === 'START_START';
    const lateMoment = drivesStart ? successor.ls : successor.lf;
    const startCounts = drivesStart || !isManuallyScheduled(succTask);
    const finishCounts = !drivesStart || !isManuallyScheduled(succTask);
    const fits = (ef: Date): boolean => this.probeCalendarWalk(() => {
      const dates = { es: this.startFromFinish(predCal, ef, predTask), ef };
      if (successorStaysPut
        && relationMomentBeforeSnap(this.relDeps, dates, predTask, seq, lagCal) <= lateMoment) return true;
      const relationStart = forwardConstraint(
        this.relDeps, dates, predTask, seq, succTask, predCal, succCal, finishMilestone, finishFinishAtStartMilestone,
      );
      const inTime = [relationStart, this.startFromOwnBounds(succTask, relationStart, succCal)].some(moment => {
        const start = this.snapSuccessorEarlyStart(succCal, moment, succTask, keepsBandEnd);
        return (startCounts && start <= latestStart)
          || (finishCounts && this.finishFromStart(succCal, start, succTask) <= latestEnd);
      });
      if (!inTime) return false;
      const finishFloor = forwardFinishFloor(
        this.relDeps, dates.es, predTask, seq, succTask, predCal, succCal, finishMilestone,
      );
      return !finishFloor || finishFloor <= latestEnd;
    }) ?? false;

    if (fits(latestFinish)) return latestFinish;
    const earlyFinish = this.finishFromStart(predCal, earlyStart, predTask);
    const guess = this.probeCalendarWalk(() => backwardConstraint(
      this.relDeps, successor, seq, predTask, succTask, predCal, succCal, finishMilestone, finishFinishAtStartMilestone,
    )) ?? earlyFinish;
    const found = this.latestFittingMoment(guess < latestFinish ? guess : earlyFinish, latestFinish, fits) ?? latestFinish;
    return found;
  }

  private latestFittingMoment(guess: Date, tooLate: Date | null, fits: (moment: Date) => boolean): Date | null {
    const at = (minutes: number) => new Date(guess.getTime() + minutes * MS_PER_MIN);
    const guessFits = fits(guess);
    let near = 0;
    let step = 1;
    while (fits(at(guessFits ? near + step : near - step)) === guessFits) {
      near += guessFits ? step : -step;
      step *= 2;
      if (step > LATE_FINISH_SEARCH_MINUTES) return null;
    }
    let [last, first] = guessFits ? [near, near + step] : [near - step, near];
    while (first - last > 1) {
      const middle = Math.floor((last + first) / 2);
      if (fits(at(middle))) last = middle; else first = middle;
    }
    return tooLate && at(last) > tooLate ? tooLate : at(last);
  }

  private startFromFinish(eng: CalendarEngine, finish: Date, task: Task, requireComplete = false): Date {
    if (isZeroDurationMilestone(task)) return new Date(finish.getTime());
    if (task.time.durationType === 'ELAPSEDTIME') {
      return subtractElapsedMinutes(finish, elapsedMinutesOf(task, eng));
    }
    if (this.countsInWorkdays(task)) {
      const totalDays = splitTotalSpanDays(task, eng);
      if (totalDays <= 0) return new Date(finish.getTime());
      return requireComplete ? this.walkCalendar(eng, finish, -totalDays, 'workdays', task)
        : eng.subtractMeasuredWorkdays(finish, totalDays);
    }
    const totalMinutes = splitTotalSpanMinutes(task.splitGaps, this.workMinutesOf(task, eng));
    const natural = requireComplete ? this.walkCalendar(eng, finish, -totalMinutes, 'minutes', task)
      : eng.subtractWorkMinutes(finish, totalMinutes);
    if (totalMinutes > 0 && this.p6FinishBoundaryStartTaskIds.has(task.id)) {
      const naturalDayStart = this.dayFirstBandStart(eng, natural);
      if (naturalDayStart?.getTime() === natural.getTime()) {
        return eng.prevWorkInstantBefore(natural);
      }
    }
    return natural;
  }
  private finishFromStart(eng: CalendarEngine, start: Date, task: Task, requireComplete = false): Date {
    const workdays = this.countsInWorkdays(task);
    const walkStart = !workdays && !isZeroDurationMilestone(task) && !isElapsedTask(task)
      && this.p6FinishBoundaryStartTaskIds.has(task.id)
      && this.isExactBandEnd(eng, start)
      && splitTotalSpanMinutes(task.splitGaps, this.workMinutesOf(task, eng)) > 0
      ? eng.nextWorkInstantAfter(start)
      : start;
    const walk = requireComplete && eng.hasFiniteWorkingTime()
      ? (amount: number, measure: 'workdays' | 'minutes') => this.walkCalendar(eng, walkStart, amount, measure, task)
      : undefined;
    return finishOfTaskDuration(task, eng, walkStart, workdays, walk);
  }
  private signedFloat(a: Date, b: Date, eng: CalendarEngine, task?: Task): number {
    if (!eng.hasWorkingTime || task?.time.durationType === 'ELAPSEDTIME') return signedElapsedSpan(a, b, eng);
    if (task && this.countsInWorkdays(task)) return eng.measuredWorkdaysBetween(a, b);
    return eng.workMinutesBetween(a, b) / (eng.hoursPerDay * 60);
  }

  private signedFloatMinutes(a: Date, b: Date, eng: CalendarEngine, task?: Task): number {
    if (!eng.hasWorkingTime || task?.time.durationType === 'ELAPSEDTIME') return (b.getTime() - a.getTime()) / MS_PER_MIN;
    return eng.workMinutesBetween(a, b);
  }

  private prepareSolve(): CPMResult | string[] {
    this.seqConstraint.clear();
    this.requiredFinishAtShiftOpening.clear();
    this.completedOutOfSequenceEs.clear();
    this.completedOutOfSequenceRelation.clear();
    this.completedPhysicalPoints.clear();
    this.truncatedLeadIds = [];
    this.hardPinViolatedIds = [];
    this.hammockNoFinishDriverIds = [];
    this.cappedTaskIds = [];
    this.refusedExpectedFinishes.clear();
    this.remainingStarts.clear();
    this.boundedCalendarFailure = undefined;
    this.externalLagCalendarFallbackIds.clear();
    this.plannedFloorTraceByTaskId = {};
    this.statusFloorAnchors?.clear();
    this.backwardFloatTrace = this.options.schedulingOptions?.p6CompletedDataDateWindow === true
      ? { projectEndSource: 'maxEarlyFinish', byTaskId: {} }
      : undefined;
    this.dataDate = null;
    this.rawDataDate = null;
    this.projectStartRaw = null;

    const order = this.topologicalSort();
    if (order.length < this.tasks.size) {
      const cycle = this.detectCycle();
      if (cycle) {
        const cycleNames = cycle.map(id => this.tasks.get(id)?.name || id);
        return emptyResult({ code: 'cycle', cycleNames }, [...new Set(cycle)]);
      }
      const sorted = new Set(order);
      for (const id of this.tasks.keys()) if (!sorted.has(id)) order.push(id);
    }

    if (!this.projectEngine.hasWorkingDays() && [...this.tasks.values()].some(needsWorkingTime)) {
      return emptyResult({ code: 'noWorkingDays' });
    }

    for (const task of this.tasks.values()) {
      const unit = taskDurationUnit(task);
      const source = unit === 'hours' ? task.time.durationMinutes : task.time.scheduleDuration;
      if (typeof source !== 'number' || !Number.isFinite(source) || source < 0) {
        const code = unit === 'hours' ? 'invalidHourDuration' : 'invalidDayDuration';
        return emptyResult({ code, taskName: task.name });
      }
    }

    for (const task of this.tasks.values()) {
      if (taskDurationUnit(task) === 'hours'
        && task.time.durationType === 'WORKTIME'
        && !this.calendarFor(task).isHourMode) {
        return emptyResult({ code: 'hourTaskWithoutWorkHours', taskName: task.name });
      }
    }

    for (const task of this.tasks.values()) {
      const engine = this.calendarFor(task);
      if (!engine.isHourMode) {
        return emptyResult({ code: 'taskWithoutWorkHours', taskName: task.name });
      }
      if (!engine.hasWorkingTime && needsWorkingTime(task)) {
        return emptyResult(missingWorkingTime(task, engine));
      }
    }
    if (!this.projectEngine.isHourMode) {
      return emptyResult({ code: 'noWorkingHours' });
    }

    for (const task of this.tasks.values()) {
      if (isNaN(parseDate(task.time.scheduleStart).getTime())) {
        return emptyResult({ code: 'invalidStartDate', taskName: task.name });
      }
    }

    const projectClock = blocksClock(this.projectCal);
    const dd = this.options.dataDate ? parseInstant(dayStartInstant(projectClock, this.options.dataDate) ?? this.options.dataDate) : null;
    this.dataDate = dd && !isNaN(dd.getTime()) ? this.snapOnOrAfter(this.projectEngine, dd) : null;
    this.rawDataDate = this.dataDate === null ? null : dd;

    const psd = this.options.projectStartDate ? parseInstant(dayStartInstant(projectClock, this.options.projectStartDate) ?? this.options.projectStartDate) : null;
    this.projectStartRaw = psd && !isNaN(psd.getTime()) ? psd : null;

    return order;
  }

  solveEarlyStarts(): Map<string, string> | null {
    const order = this.prepareSolve();
    if (!Array.isArray(order)) return null;
    const earlyDates = this.forwardPass(order);
    if (this.boundedCalendarFailure) return null;
    const out = new Map<string, string>();
    for (const [taskId, early] of earlyDates) {
      const task = this.tasks.get(taskId);
      if (!task) continue;
      out.set(taskId, formatInstant(early.es, 'hour'));
    }
    return out;
  }

  createIncrementalForwardPass(scope: 'all' | 'requested' = 'all'): {
    order: readonly string[];
    markChanged: (taskId: string) => void;
    earlyStart: (taskId: string) => string | undefined;
    earlyDates: (taskId: string) => Pick<CPMTaskResult, 'earlyStart' | 'earlyFinish'> | undefined;
  } | null {
    if ([...this.tasks.values()].some(t => t.isHammock
      || t.constraint?.type === 'ALAP' || t.constraint2?.type === 'ALAP'
      || (t.time.completion >= 1 && !t.time.actualFinish))) return null;
    const order = this.prepareSolve();
    if (!Array.isArray(order)) return null;
    const rankOf = new Map<string, number>();
    order.forEach((id, rank) => rankOf.set(id, rank));
    const lazy = scope === 'requested' && !this.sequences.some(seq => seq.measuredBy);
    const earliestRoots = new Set<string>();
    let projectStart = this.sequences.length ? this.forwardProjectStart(earliestRoots) : null;
    const results = new Map<string, { es: Date; ef: Date }>();
    if (!lazy) this.forwardPass(order, results, projectStart);
    if (this.boundedCalendarFailure) return null;
    const dirty = new Set<number>();
    const queue = new LevelingQueue();
    const invalidate = (taskId: string) => {
      const rank = rankOf.get(taskId);
      if (rank === undefined || dirty.has(rank) || !results.has(taskId)) return;
      dirty.add(rank);
      queue.push(rank);
    };
    const markChanged = (taskId: string) => {
      invalidate(taskId);
      const task = this.tasks.get(taskId);
      if (!task || !projectStart || this.predecessors.get(taskId)?.length) return;
      const floor = this.rootFloor(task, this.calendarFor(task));
      if (floor.getTime() === projectStart.getTime()) {
        earliestRoots.add(taskId);
        return;
      }
      if (floor < projectStart) {
        earliestRoots.clear();
        earliestRoots.add(taskId);
        projectStart = floor;
      } else {
        if (!earliestRoots.delete(taskId) || earliestRoots.size) return;
        projectStart = this.forwardProjectStart(earliestRoots);
      }
      for (const id of results.keys()) if (this.predecessors.get(id)?.length) invalidate(id);
    };
    const readEarly = (taskId: string) => {
      const target = rankOf.get(taskId);
      if (target === undefined) return undefined;
      for (let rank = queue.peek(); rank !== undefined && rank <= target; rank = queue.peek()) {
        queue.pop();
        dirty.delete(rank);
        const id = order[rank];
        this.completedOutOfSequenceEs.delete(id);
        this.completedOutOfSequenceRelation.delete(id);
        this.completedPhysicalPoints.delete(id);
        for (const seq of this.predecessors.get(id) ?? []) this.seqConstraint.delete(seq.id);
        this.forwardPass([id], results, projectStart);
        for (const seq of this.successors.get(id) ?? []) invalidate(seq.successorId);
      }
      if (!results.has(taskId)) {
        const needed = new Set([taskId]);
        for (const id of needed) {
          for (const { predecessorId } of this.predecessors.get(id) ?? []) {
            if (!results.has(predecessorId)) needed.add(predecessorId);
          }
        }
        const pending = [...needed].sort((a, b) => rankOf.get(a)! - rankOf.get(b)!);
        this.forwardPass(pending, results, projectStart);
      }
      return this.boundedCalendarFailure ? undefined : results.get(taskId);
    };
    return {
      order,
      markChanged,
      earlyStart: taskId => {
        const early = readEarly(taskId);
        return early ? formatInstant(early.es, 'hour') : undefined;
      },
      earlyDates: taskId => {
        const early = readEarly(taskId);
        return early && {
          earlyStart: formatInstant(early.es, 'hour'),
          earlyFinish: formatInstant(early.ef, 'hour'),
        };
      },
    };
  }

  solve(): CPMResult {
    const order = this.prepareSolve();
    if (!Array.isArray(order)) return order;

    this.dateDrivers = this.options.traceDateDrivers ? recordById() : null;
    const earlyDates = this.forwardPass(order);
    if (this.boundedCalendarFailure) return emptyResult(this.boundedCalendarFailure);
    if (this.sequences.some(seq => seq.startsAfterPhase)) {
      this.sequences = this.sequences.filter(seq => !seq.startsAfterPhase);
      this.indexRelations();
    }
    const lateDates = this.backwardPass(order, earlyDates);
    if (this.boundedCalendarFailure) return emptyResult(this.boundedCalendarFailure);
    this.applyAlap(order, earlyDates, lateDates);
    const outOfSequenceSequenceIds = this.detectOutOfSequence(earlyDates);
    const externalSuccessorViolations = this.detectExternalSuccessorViolations(earlyDates);
    if (this.boundedCalendarFailure) return emptyResult(this.boundedCalendarFailure);
    const result = computeScheduleResults({
      order,
      earlyDates,
      lateDates,
      outOfSequenceSequenceIds,
      tasks: this.tasks,
      sequences: this.sequences,
      successors: this.successors,
      seqConstraint: this.seqConstraint,
      schedulingOptions: this.options.schedulingOptions,
      dataDate: this.dataDate,
      truncatedLeadIds: this.truncatedLeadIds,
      hardPinViolatedIds: this.hardPinViolatedIds,
      exactFinishLimits: this.requiredFinishAtShiftOpening,
      hammockNoFinishDriverIds: this.hammockNoFinishDriverIds,
      projectEngine: this.projectEngine,
      calendarFor: (t) => this.calendarFor(t),
      progressCalendarFor: (t) => this.progressCalendarFor(t),
      signedFloat: (a, b, eng, task) => this.signedFloat(a, b, eng, task),
      signedFloatMinutes: (a, b, eng, task) => this.signedFloatMinutes(a, b, eng, task),
      relationFinishRoom: (seq, predTask, succTask, predecessor, successor) => {
        const lagEng = this.relDeps.lagEngine(this.calendarFor(predTask), this.calendarFor(succTask));
        return {
          start: relationMomentBeforeSnap(this.relDeps, predecessor, predTask, seq, lagEng),
          latestFinish: latestFinishForStart(this.relDeps, successor.es, predTask, seq, lagEng),
        };
      },
      countsInWorkdays: (task) => this.countsInWorkdays(task),
      constraintInstant: (c, eng) => this.constraintInstant(c, eng),
      snapOnOrAfter: (eng, d) => this.snapOnOrAfter(eng, d),
      snapOnOrBefore: (eng, d) => this.snapOnOrBefore(eng, d),
      milestoneLateMoment: (t, c, eng) => this.milestoneLateMoment(t, c, eng),
      backwardFloatTrace: this.backwardFloatTrace,
      completedOutOfSequenceEs: this.completedOutOfSequenceEs,
      completedPhysicalPoints: this.completedPhysicalPoints,
    });
    if (this.options.provisionalTaskIds) {
      let first: Date | undefined;
      for (const id of this.options.provisionalTaskIds) {
        const task = this.tasks.get(id);
        const late = lateDates.get(id);
        if (!task || !late) continue;
        const delayed = this.appliesLevelingDelay(task, !!this.predecessors.get(id)?.length);
        const anchor = delayed ? this.shiftByLevelingDelay(this.calendarFor(task), task, late.ls, -1) : late.ls;
        if (!first || anchor < first) first = anchor;
      }
      if (this.boundedCalendarFailure) return emptyResult(this.boundedCalendarFailure);
      if (first) result.latestProjectStart = formatDate(first);
    }
    if (this.refusedExpectedFinishes.size > 0) result.refusedExpectedFinishes = Object.fromEntries(this.refusedExpectedFinishes);
    if (this.cappedTaskIds.length > 0) result.cappedTaskIds = [...new Set(this.cappedTaskIds)];
    if (externalSuccessorViolations.length > 0) result.externalSuccessorViolations = externalSuccessorViolations;
    if (this.externalLagCalendarFallbackIds.size > 0) {
      result.externalLagCalendarFallbackTaskIds = [...this.externalLagCalendarFallbackIds];
    }
    if (Object.keys(this.plannedFloorTraceByTaskId).length > 0) {
      result.plannedFloorTraceByTaskId = { ...this.plannedFloorTraceByTaskId };
    }
    if (this.dateDrivers) result.dateDriverByTaskId = this.dateDrivers;
    if (this.remainingStarts.size > 0) result.remainingStartByTaskId = recordById(this.remainingStarts);
    if (this.backwardFloatTrace) {
      result.backwardFloatTrace = {
        projectEndSource: this.backwardFloatTrace.projectEndSource,
        byTaskId: { ...this.backwardFloatTrace.byTaskId },
      };
    }
    if (this.droppedSequenceIds.length > 0) result.droppedSequenceIds = [...this.droppedSequenceIds];
    return result;
  }

  private detectCycle(): string[] | null {
    const color = new Map<string, number>();
    const parent = new Map<string, string | null>();

    for (const id of this.tasks.keys()) {
      color.set(id, 0);
    }

    for (const id of this.tasks.keys()) {
      if (color.get(id) === 0) {
        const cycle = this.dfsVisit(id, color, parent);
        if (cycle) return cycle;
      }
    }
    return null;
  }

  private dfsVisit(
    start: string,
    color: Map<string, number>,
    parent: Map<string, string | null>,
  ): string[] | null {
    color.set(start, 1);
    const stack: Array<{ u: string; succ: Sequence[]; i: number }> = [
      { u: start, succ: this.successors.get(start) || [], i: 0 },
    ];

    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      if (frame.i >= frame.succ.length) {
        color.set(frame.u, 2);
        stack.pop();
        continue;
      }
      const u = frame.u;
      const v = frame.succ[frame.i++].successorId;
      if (!this.tasks.has(v)) continue;

      if (color.get(v) === 1) {
        const cycle: string[] = [v, u];
        let current = u;
        while (current !== v) {
          const p = parent.get(current);
          if (p === null || p === undefined) break;
          cycle.push(p);
          current = p;
          if (current === v) break;
        }
        cycle.reverse();
        return cycle;
      }

      if (color.get(v) === 0) {
        parent.set(v, u);
        color.set(v, 1);
        stack.push({ u: v, succ: this.successors.get(v) || [], i: 0 });
      }
    }
    return null;
  }

  private topologicalSort(): string[] {
    const inDegree = new Map<string, number>();
    for (const [id, predecessors] of this.predecessors) inDegree.set(id, predecessors.length);

    let waiting = this.successors;
    if (this.sequences.some(seq => seq.measuredBy)) {
      waiting = new Map();
      const waitFor = (id: string, seq: ExpandedSequence) => {
        const list = waiting.get(id);
        if (list) list.push(seq);
        else waiting.set(id, [seq]);
      };
      for (const seq of this.sequences) {
        waitFor(seq.predecessorId, seq);
        if (!seq.measuredBy) continue;
        waitFor(seq.measuredBy.start, seq);
        waitFor(seq.measuredBy.finish, seq);
        inDegree.set(seq.successorId, inDegree.get(seq.successorId)! + 2);
      }
    }

    const order: string[] = [];
    for (const [id, degree] of inDegree) if (!degree) order.push(id);
    for (let head = 0; head < order.length; head++) {
      for (const { successorId } of waiting.get(order[head]) ?? []) {
        const remaining = inDegree.get(successorId)! - 1;
        inDegree.set(successorId, remaining);
        if (!remaining) order.push(successorId);
      }
    }
    return order;
  }

  private asapRootStart(task: Task, cal: CalendarEngine): Date | null {
    if (!asapFromNetwork(this.options.schedulingOptions) || !isUnstartedAsap(task)) return null;
    const base = this.projectStartRaw ?? (this.options.schedulingOptions.unstartedIgnoresStatusDate ? null : this.rawDataDate);
    return base && !isElapsedTask(task) ? this.snapOnOrAfter(cal, base) : base;
  }

  private forwardProjectStart(earliestRoots?: Set<string>): Date | null {
    let projectStart: Date | null = null;
    for (const t of this.tasks.values()) {
      if ((this.predecessors.get(t.id) || []).length > 0) continue;
      const s = this.rootFloor(t, this.calendarFor(t));
      if (!projectStart || s < projectStart) {
        projectStart = s;
        earliestRoots?.clear();
      }
      if (earliestRoots && s.getTime() === projectStart.getTime()) earliestRoots.add(t.id);
    }
    return projectStart;
  }

  private bindingPredecessors(taskId: string, results: ReadonlyMap<string, { es: Date; ef: Date }>): ExpandedSequence[] {
    const preds = this.predecessors.get(taskId) || [];
    const percentages = preds.filter(seq => seq.phaseLag);
    if (percentages.length === 0) return preds;
    for (const [phaseLag, sequences] of groupBy(percentages, seq => seq.phaseLag!)) {
      const phase = this.phaseWithDuration(phaseLag, sequences, results);
      for (const seq of sequences) Object.assign(seq, fixedPhaseLag(phaseLag.percent, phase));
    }
    const later = new Set(startingAfterPhase(percentages, seq => results.get(seq.predecessorId)?.es.getTime() ?? Infinity));
    for (const seq of percentages) seq.startsAfterPhase = later.has(seq);
    return preds.filter(seq => !later.has(seq));
  }

  private phaseWithDuration(
    { phase, manualPhases, manualLeafIds }: PhaseLag, sequences: ExpandedSequence[],
    results: ReadonlyMap<string, { es: Date; ef: Date }>,
  ): Task {
    if (isManuallyScheduled(phase)) return phase;
    const starts = manualPhases.map(({ time }) => time.scheduleStart);
    const finishes = manualPhases.map(({ time }) => time.scheduleFinish);
    for (const { predecessorId, measuredBy = { start: predecessorId, finish: predecessorId } } of sequences) {
      const start = results.get(measuredBy.start);
      const finish = results.get(measuredBy.finish);
      if (!start || !finish || manualLeafIds.has(measuredBy.start)) continue;
      starts.push(formatInstant(start.es, 'hour'));
      finishes.push(formatInstant(finish.ef, 'hour'));
    }
    const measured = { ...phase, time: { ...phase.time } };
    this.writePhaseDuration ??= phaseDurationWriter(this.projectCal, this.registry);
    this.writePhaseDuration(measured, starts.sort()[0], latestFinish(finishes),
      () => sequences.map(seq => this.tasks.get(seq.predecessorId)!));
    return measured;
  }

  private forwardPass(
    order: string[],
    results = new Map<string, { es: Date; ef: Date }>(),
    projectStart = this.forwardProjectStart(),
  ): Map<string, { es: Date; ef: Date }> {
    const drivers = this.dateDrivers;
    for (const taskId of order) {
      this.statusFloorAnchors?.delete(taskId);
      this.requiredFinishAtShiftOpening.delete(taskId);
      const task = this.tasks.get(taskId)!;
      const cal = this.calendarFor(task);
      const preds = this.bindingPredecessors(taskId, results);
      const hardFinishPin = this.hardPinFinish(task, cal);
      const usesBoundedPlacement = this.usesBoundedPlacement(task, cal);

      const completedXerLoeActualFinish = explainCompletedXerLoeActualFinishEligibilityResolved(
        task,
        this.options.dataDate ? parseInstant(this.options.dataDate) : null,
        this.options.schedulingOptions,
        preds,
        this.successors.get(taskId) || [],
      );
      if (task.isHammock && !completedXerLoeActualFinish.eligible) {
        const relationalEarlyStart = this.hammockEarlyStart(task, preds, results, projectStart, cal);
        const targetWindowWorkMinutes = this.options.schedulingOptions?.p6OpenLoeTargetSpan === true
          && cal.hasOwnWorkBlocks
          ? cal.workMinutesBetween(
              parseInstant(task.time.scheduleStart),
              parseInstant(task.time.scheduleFinish),
            )
          : Number.NaN;
        const openXerLoeTargetSpan = explainOpenXerLoeTargetSpanEligibilityResolved(
          task,
          this.options.schedulingOptions,
          preds,
          this.successors.get(taskId) || [],
          relationalEarlyStart,
          targetWindowWorkMinutes,
          cal.hoursPerDay * 60,
        );
        const es = openXerLoeTargetSpan.eligible
          ? parseInstant(task.time.scheduleStart)
          : relationalEarlyStart;
        const { ef, hasFinishDriver } = openXerLoeTargetSpan.eligible
          ? { ef: parseInstant(task.time.scheduleFinish), hasFinishDriver: true }
          : this.hammockEarlyFinish(task, preds, results, es, cal);
        if (!hasFinishDriver) this.hammockNoFinishDriverIds.push(taskId);
        writeDerivedSpan(task, es, ef, cal);
        if (drivers) drivers[taskId] = DRIVER.hammock;
        results.set(taskId, { es, ef });
        continue;
      }

      if (task.manuallyScheduled) {
        let es = parseInstant(task.time.scheduleStart);
        const ef = parseInstant(task.time.scheduleFinish);
        if (ef < es) es = ef;
        if (drivers) drivers[taskId] = DRIVER.manual;
        results.set(taskId, { es, ef });
        continue;
      }

      let earlyStart: Date;
      let driver: TaskDateDriver = DRIVER.other;
      let sfFinishFloor: Date | null = null;
      let sfFinishFloorPredecessorId: string | null = null;
      let boundedFinishFloor: Date | null = null;
      let ffShiftOpening: { at: Date; predecessorId: string } | null = null;
      let inheritedExactFinish: Date | null = null;
      let timephasedFinishFloorIsDegenerateResnap = false;

      const timephasedStartAnchor = task.timephasedStartAnchor;
      const noPreds = preds.length === 0;
      if (noPreds) {
        const rootElapsed = isElapsedTask(task);
        const rawOwnAnchor = parseInstant(task.time.scheduleStart);
        const rootAnchorIsBandEnd = this.isExactBandEnd(cal, rawOwnAnchor);
        const timephasedAnchor = rootAnchorIsBandEnd ? undefined : timephasedStartAnchor;
        timephasedFinishFloorIsDegenerateResnap = !!task.timephasedFinishFloor && rootAnchorIsBandEnd;
        earlyStart = rootElapsed
          ? parseInstant(task.time.scheduleStart)
          : timephasedAnchor
            ? parseInstant(timephasedAnchor)
            : this.ownAnchor(cal, task.time.scheduleStart, task);
        driver = DRIVER.ownStart;
        const base = this.asapRootStart(task, cal);
        if (base) {
          earlyStart = base;
          driver = this.projectStartRaw ? DRIVER.projectStart : DRIVER.statusDate;
        }
        if (this.dataDate && this.isUnstartedAlapPositionedFromSuccessors(task, cal)) {
          earlyStart = this.snapOnOrAfter(cal, this.dataDate);
          driver = DRIVER.statusDate;
        }
        const beforeConstraint = earlyStart;
        earlyStart = this.applyForwardConstraints(task, earlyStart, null, cal);
        const constraintMoved = earlyStart.getTime() !== beforeConstraint.getTime();
        if (drivers && (constraintMoved || this.hardPinStart(task, cal))) driver = this.constraintDriver(task);
        earlyStart = (rootElapsed || timephasedAnchor || !constraintMoved) ? earlyStart : this.snapSuccessorEarlyStart(cal, earlyStart, task);
      } else {
        const networkStartFloor = projectStart ?? new Date(0);
        earlyStart = networkStartFloor;
        let rawMax: Date | null = null;
        const c6FloatBoundaries: Array<[string, Date, Date]> = [];
        for (const seq of preds) {
          const rawPredResult = results.get(seq.predecessorId);
          const predTask = this.tasks.get(seq.predecessorId);
          if (!rawPredResult || !predTask) continue;
          const c6LagEng = this.relDeps.lagEngine(this.relationEngineFor(predTask), cal);
          const oosSeq = this.completedOutOfSequenceRelationSeq(predTask, seq, cal);
          const relSeq = this.inProgressStartLagSeq(predTask, oosSeq, c6LagEng);
          const predResult = this.inProgressStartLagAnchor(
            predTask, oosSeq, c6LagEng, this.completedPredecessorRelationWindow(predTask, rawPredResult),
          );
          const predCal = this.relationEngineFor(predTask);
          const requiredFinish = relSeq.type === 'FINISH_FINISH' && this.requiredFinishAtShiftOpening.has(predTask.id)
            ? forwardBoundedFinishFloor(this.relDeps, predResult, predTask, relSeq, task, predCal, cal)
            : null;
          const previousWorkFinish = requiredFinish && cal.prevWorkInstantOrNull(requiredFinish);
          const exactFinishStart = requiredFinish && previousWorkFinish && previousWorkFinish < requiredFinish
            && !isElapsedTask(task) && !isZeroDurationMilestone(task)
            && (!usesBoundedPlacement || cal.isWorkInstant(cal.nextWorkInstant(requiredFinish)))
            ? this.probeCalendarWalk(() => {
                const start = this.startFromFinish(cal, previousWorkFinish, task, true);
                const placement = this.addDurationChecked(cal, start, task);
                return !placement.capped && placement.date.getTime() === previousWorkFinish.getTime() ? start : null;
              })
            : null;
          const relationFinishFloor = usesBoundedPlacement && !hardFinishPin
            ? requiredFinish ?? forwardBoundedFinishFloor(this.relDeps, predResult, predTask, relSeq, task, predCal, cal)
            : null;
          if (relationFinishFloor && (!boundedFinishFloor || relationFinishFloor > boundedFinishFloor)) {
            boundedFinishFloor = relationFinishFloor;
          }
          const constraintDate = exactFinishStart ?? (relationFinishFloor
            ? this.boundedStartForFinishFloor(task, cal, networkStartFloor, relationFinishFloor) ?? networkStartFloor
            : this.relationBound(task, () => forwardConstraint(
              this.relDeps, predResult, predTask, relSeq, task, predCal, cal,
              this.p6ZeroDurationUsesFinishBoundary(task, cal),
            )));
          if (!constraintDate) continue;
          const inheritedFinish = requiredFinish && (isElapsedTask(task) || isZeroDurationMilestone(task))
            ? requiredFinish
            : relSeq.type === 'FINISH_START' && isZeroDurationMilestone(task)
              && task.milestoneKind === 'FINISH' && this.requiredFinishAtShiftOpening.has(predTask.id)
              && constraintDate.getTime() === predResult.ef.getTime()
              ? predResult.ef : null;
          if (inheritedFinish && (!inheritedExactFinish || inheritedFinish > inheritedExactFinish)) {
            inheritedExactFinish = inheritedFinish;
          }
          if (exactFinishStart && requiredFinish) {
            if (hardFinishPin && task.constraint?.type === 'MFO' && requiredFinish > hardFinishPin
              && !this.hardPinRespectedByActual(task, cal)) {
              this.registerHardPinViolation(task.id);
            }
            if (!hardFinishPin && (!ffShiftOpening || requiredFinish > ffShiftOpening.at)) {
              ffShiftOpening = { at: requiredFinish, predecessorId: predTask.id };
            }
          }
          this.seqConstraint.set(seq.id, constraintDate);
          if (this.finishFinishAtStartMilestoneLateFinish(seq, task, this.relationEngineFor(predTask), cal)) {
            c6FloatBoundaries.push([seq.id, forwardConstraint(
              this.relDeps, predResult, predTask, relSeq, task, this.relationEngineFor(predTask), cal,
              this.p6ZeroDurationUsesFinishBoundary(task, cal), true,
            ), constraintDate]);
          }
          if (!rawMax || constraintDate > rawMax) rawMax = constraintDate;
          if (constraintDate > earlyStart) {
            earlyStart = constraintDate;
          }
          const finishFloor = relSeq.type === 'START_FINISH'
            ? relationFinishFloor ?? forwardFinishFloor(
              this.relDeps, predResult.es, predTask, relSeq, task, predCal, cal,
              this.p6ZeroDurationUsesFinishBoundary(task, cal),
            ) : null;
          if (finishFloor && (!sfFinishFloor || finishFloor > sfFinishFloor)) {
            sfFinishFloor = finishFloor;
            sfFinishFloorPredecessorId = seq.predecessorId;
          }
        }
        for (const [seqId, c6Boundary, normalBoundary] of c6FloatBoundaries) {
          if (rawMax && normalBoundary < rawMax) this.seqConstraint.set(seqId, c6Boundary);
        }
        const networkEarlyStart = earlyStart;
        if (this.options.schedulingOptions?.p6UseTaskPlannedStartFloor === true) {
          const plannedFloor = this.ownAnchor(cal, task.time.scheduleStart, task);
          const networkFinish = this.finishFromStart(cal, earlyStart, task);
          const plannedFinish = parseInstant(task.time.scheduleFinish);
          const p6InvertedFinishBoundary = isZeroDurationMilestone(task)
            && task.milestoneKind === 'FINISH' && plannedFinish < plannedFloor;
          const asap = isUnstartedAsap(task);
          const plannedWindowIsLater = p6InvertedFinishBoundary
            ? plannedFloor > earlyStart
            : plannedFloor.getTime() - earlyStart.getTime() > MS_PER_DAY
              && plannedFinish.getTime() - networkFinish.getTime() > MS_PER_DAY;
          const startedTaskSkipsFloor = this.options.schedulingOptions?.p6StartedTaskIgnoresPlannedStartFloor === true
            && !!task.time.actualStart && task.time.completion < 1;
          const floorApplied = asap
            ? this.options.schedulingOptions.keepPlannedStartForAsap === true && plannedFloor > earlyStart
            : plannedWindowIsLater && !startedTaskSkipsFloor && !this.isUnstartedAlapPositionedFromSuccessors(task, cal);
          if (
            task.p6ActivityType !== undefined
            && task.p6ExplicitTargetWindow === true
            && !Number.isNaN(plannedFloor.getTime())
            && !Number.isNaN(plannedFinish.getTime())
            && !Number.isNaN(networkFinish.getTime())
          ) {
            const drivingSequences = preds.filter(sequence =>
              this.seqConstraint.get(sequence.id)?.getTime() === earlyStart.getTime());
            const drivingSequence = drivingSequences.length === 1 ? drivingSequences[0] : undefined;
            const projectStartIsBoundary = drivingSequences.length === 0
              && projectStart?.getTime() === earlyStart.getTime();
            const drivingPredecessor = drivingSequence
              ? this.tasks.get(drivingSequence.predecessorId)
              : undefined;
            const boundarySource = drivingSequence
              ? drivingSequence.p6StartAtPredecessorFinishBoundary
                ? 'relationship:p6-predecessor-finish-boundary' as const
                : 'relationship' as const
              : 'project-start' as const;
            if (drivingSequence || projectStartIsBoundary) {
              this.plannedFloorTraceByTaskId[taskId] = {
                preFloorEarlyStart: earlyStart.toISOString().slice(0, 16),
                preFloorEarlyFinish: networkFinish.toISOString().slice(0, 16),
                targetStart: plannedFloor.toISOString().slice(0, 16),
                targetFinish: plannedFinish.toISOString().slice(0, 16),
                plannedWindowIsLater,
                floorApplied,
                boundarySource,
                ...(drivingSequence ? { boundarySequenceId: drivingSequence.id } : {}),
                ...(drivingPredecessor ? { boundaryPredecessorTaskCode: drivingPredecessor.wbsCode } : {}),
              };
            }
          }
          if (floorApplied) earlyStart = plannedFloor;
        }
        if (rawMax && projectStart && rawMax < projectStart) {
          for (const seq of preds) {
            const c = this.seqConstraint.get(seq.id);
            const predTask = this.tasks.get(seq.predecessorId);
            if (!c || !predTask) continue;
            const predLagDays = resolveEffectiveLagDays(
              seq, predTask, this.calendarFor(predTask).hoursPerDay,
            );
            if (formatDate(c) === formatDate(rawMax) && predLagDays < 0) {
              this.truncatedLeadIds.push(seq.id);
            }
          }
        }
        const beforeConstraints = earlyStart;
        earlyStart = this.applyForwardConstraints(task, earlyStart, rawMax, cal);
        if (drivers) {
          driver = this.networkDriver(task, cal, preds, rawMax, networkEarlyStart, beforeConstraints, earlyStart);
        }
        const preserveP6FinishBoundary = preds.some(sequence =>
          this.startsAtPredecessorFinish(sequence)
          && this.seqConstraint.get(sequence.id)?.getTime() === earlyStart.getTime());
        earlyStart = this.snapSuccessorEarlyStart(
          cal,
          earlyStart,
          task,
          preserveP6FinishBoundary,
        );
      }

      const undelayedEarlyStart = earlyStart;
      earlyStart = this.leveledEarlyStart(cal, task, earlyStart, !noPreds);
      const shiftedByLeveling = earlyStart.getTime() !== undelayedEarlyStart.getTime();
      if (shiftedByLeveling) driver = DRIVER.leveling;

      const dataDate = this.dataDate;
      const progressCal = this.progressCalendarFor(task, cal);
      this.recordCompletedOutOfSequenceWindow(task, preds, results, progressCal);
      const physicalPoint = this.recordCompletedPhysicalPoint(task, preds, results, progressCal);
      if (physicalPoint !== null) {
        if (this.options.schedulingOptions?.preserveActualDatesInBackwardPass === true) {
          for (const seq of preds) this.seqConstraint.delete(seq.id);
        }
        if (drivers) drivers[taskId] = DRIVER.progress;
        results.set(taskId, { es: physicalPoint, ef: new Date(physicalPoint.getTime()) });
        continue;
      }
      {
        const t = task.time;
        if (isPinnedComplete(t)) {
          const preserveP6ActualInstants = task.p6ProjectId !== undefined
            && this.options.schedulingOptions?.p6PreserveActualInstants === true;
          const actualStart = parseInstant(t.actualStart ?? t.actualFinish);
          const preserveActualInstants = preserveP6ActualInstants || isElapsedTask(task) || isZeroDurationMilestone(task)
            || !hasRecurringHours(progressCal);
          let es = preserveActualInstants
            ? actualStart
            : this.snapActualForward(progressCal, actualStart);
          const actualFinish = parseInstant(t.actualFinish);
          let ef = preserveActualInstants ? actualFinish : this.snapOnOrBefore(progressCal, actualFinish);
          if (t.actualFinish.includes('T')
            && utcDayStart(ef).getTime() === utcDayStart(actualFinish).getTime()) ef = actualFinish;
          if (isZeroDurationMilestone(task)) es = ef;
          if (ef < es) es = ef;
          if (this.options.schedulingOptions?.preserveActualDatesInBackwardPass === true) {
            for (const seq of preds) this.seqConstraint.delete(seq.id);
          }
          if (drivers) drivers[taskId] = DRIVER.progress;
          results.set(taskId, { es, ef });
          continue;
        }
        if (isPinnedInProgress(t)) {
          const actualES = t.actualStart
            ? task.p6ProjectId !== undefined
                && this.options.schedulingOptions?.p6PreserveActualInstants === true
              ? parseInstant(t.actualStart)
              : this.snapActualForward(progressCal, parseInstant(t.actualStart))
            : earlyStart;
          const work = this.progressWork(task, progressCal);
          const totalSpan = work.total;
          const remaining = work.remaining;
          const isElapsedTask = work.measure === 'elapsed';
          const remainingElapsedMinutes = isElapsedTask ? CPMSolver.elapsedWorkMinutes(remaining, task) : 0;
          let remStart = dataDate ?? actualES;
          if (remStart < actualES) remStart = actualES;
          const resumeInstant = t.resume ? parseInstant(t.resume) : null;
          let usedResumeOverride = false;
          for (const seq of preds) {
            const predTask = this.tasks.get(seq.predecessorId);
            if (predTask && this.progressOverrideIgnoresRelation(predTask, task)) this.seqConstraint.delete(seq.id);
          }
          if (this.options.progressMode !== 'PROGRESS_OVERRIDE') {
            const resumeOverride = !task.p6ProjectId && task.resourceIds.length <= 1 ? resumeInstant : null;
            if (resumeOverride && !isNaN(resumeOverride.getTime())) {
              remStart = resumeOverride;
              usedResumeOverride = true;
            } else {
            if (earlyStart > remStart) remStart = earlyStart;
            const elapsed = this.options.schedulingOptions?.resumeFromActualElapsed && remaining > 0
              ? Math.max(0, totalSpan - remaining)
              : 0;
            if (elapsed > 0) {
              const elapsedAnchor = work.measure === 'elapsed'
                ? addElapsedMinutes(actualES, CPMSolver.elapsedWorkMinutes(elapsed, task))
                : this.snapOnOrAfter(progressCal, this.walkCalendar(
                    progressCal, actualES, elapsed, work.measure, task,
                  ));
              if (elapsedAnchor > remStart) remStart = elapsedAnchor;
            }
            }
          }
          const p6Resume = hasValidP6SuspendResume(task) ? resumeInstant : null;
          if (p6Resume && p6Resume > remStart) {
            remStart = p6Resume;
            usedResumeOverride = true;
          }
          const remainingWithGaps = this.remainingWithSplitGaps(task, progressCal, work);
          this.remainingStarts.delete(taskId);
          let ef: Date;
          if (isElapsedTask) {
            ef = addElapsedMinutes(remStart, remainingElapsedMinutes);
          } else {
            const r = work.measure === 'minutes'
              ? this.addMinutesChecked(progressCal, remStart, remainingWithGaps)
              : progressCal.addMeasuredWorkdaysChecked(remStart, remainingWithGaps);
            ef = r.date;
            if (r.capped) this.recordCappedTask(task, progressCal);
          }
          const walkedFinish = ef;
          if (usedResumeOverride && ef < actualES) ef = actualES;
          const expectedFinish = this.options.schedulingOptions?.useExpectedFinishDates !== false && allowsExpectedFinish(task)
            ? expectedFinishOf(task) : undefined;
          let usedExpectedFinish: Date | undefined;
          if (expectedFinish) {
            const parsedExpected = parseInstant(expectedFinish);
            const expected = !expectedFinish.includes('T')
              ? progressCal.prevWorkInstantOrNull(new Date(
                utcDayStart(parsedExpected).getTime() + MS_PER_DAY,
              ))
              : parsedExpected;
            if (expected && !isNaN(expected.getTime()) && expected > remStart) {
              ef = expected;
              usedExpectedFinish = expected;
            }
          }
          const unboundedRemainingFinish = ef;
          ef = this.finishNotBeforeFinishFinishBound(preds, results, progressCal, ef);
          if (expectedFinish && ef.getTime() !== usedExpectedFinish?.getTime()) this.refusedExpectedFinishes.set(taskId, expectedFinish);
          else this.refusedExpectedFinishes.delete(taskId);
          if (!isElapsedTask && (task.splitGaps?.length ?? 0) === 0
            && ef.getTime() === walkedFinish.getTime() && ef > remStart) {
            this.remainingStarts.set(taskId, formatInstant(remStart, 'hour'));
          }
          if (drivers) {
            const networkDrivesRest = !usedResumeOverride
              && this.options.progressMode !== 'PROGRESS_OVERRIDE'
              && remStart.getTime() === earlyStart.getTime()
              && earlyStart > (dataDate ?? actualES);
            if (ef.getTime() !== unboundedRemainingFinish.getTime()) driver = DRIVER.other;
            else if (!networkDrivesRest) {
              driver = !usedResumeOverride && dataDate && remStart.getTime() === dataDate.getTime()
                ? DRIVER.statusDate
                : DRIVER.progress;
            }
            drivers[taskId] = driver;
          }
          const displayedEarlyStart =
            this.options.schedulingOptions?.p6UseRemainingStartForProgress === true
            ? remStart
            : actualES;
          results.set(taskId, { es: displayedEarlyStart, ef });
          continue;
        }
        if (dataDate && t.completion === 0 && (!hardFinishPin || shiftedByLeveling)
          && !this.options.schedulingOptions?.unstartedIgnoresStatusDate) {
          const networkStart = asapFromNetwork(this.options.schedulingOptions) && isUnstartedAsap(task);
          const floor = networkStart ? this.rawDataDate : dataDate;
          if (floor && earlyStart < floor) {
            this.statusFloorAnchors?.set(taskId, undelayedEarlyStart);
            earlyStart = networkStart && !isElapsedTask(task) ? this.snapOnOrAfter(cal, floor) : floor;
            driver = DRIVER.statusDate;
          }
        }
      }

      if (noPreds && isZeroDurationMilestone(task)
        && ![task.constraint, task.constraint2].some(c => this.milestoneConstraintMoment(task, c, cal))
        && (task.milestoneKind === 'FINISH' || !this.taskIdsWithSuccessor.has(taskId))
        && this.options.schedulingOptions.milestoneWithoutPredecessorAtDayEnd
        && earlyStart.getTime() === this.dayFirstBandStart(cal, earlyStart)?.getTime()) {
        earlyStart = this.dayLastBandEnd(cal, earlyStart) ?? earlyStart;
      }

      const preserveP6Boundary = this.p6FinishBoundaryStartTaskIds.has(taskId)
        && this.isExactBandEnd(cal, earlyStart);
      if (usesBoundedPlacement && !hardFinishPin && !preserveP6Boundary) {
        earlyStart = this.snapOnOrAfter(cal, earlyStart);
      }
      const { date: earlyFinishRaw, capped } = this.addDurationChecked(cal, earlyStart, task);
      if (capped) this.recordCappedTask(task, cal);
      const finishPinAfterIdleGap = !capped && task.constraint?.type === 'MFO' && task.constraint.date?.includes('T')
        && hardFinishPin && parseInstant(task.constraint.date).getTime() === hardFinishPin.getTime() && earlyFinishRaw < hardFinishPin && earlyFinishRaw > earlyStart
        && !isElapsedTask(task) && cal.isWorkInstant(hardFinishPin)
        && cal.prevWorkInstantOrNull(hardFinishPin)?.getTime() === earlyFinishRaw.getTime()
        ? hardFinishPin : null;
      const relationFinish = !hardFinishPin && !boundedFinishFloor && sfFinishFloor && sfFinishFloor > earlyFinishRaw
        ? sfFinishFloor : null;
      let earlyFinish = finishPinAfterIdleGap ?? relationFinish ?? earlyFinishRaw;
      if (drivers && finishPinAfterIdleGap) {
        driver = this.constraintDriver(task);
      } else if (drivers && relationFinish && sfFinishFloorPredecessorId) {
        driver = { kind: 'relation', predecessorIds: [sfFinishFloorPredecessorId] };
      }
      const tf = this.timephasedFinish(
        task, timephasedStartAnchor ? null : earlyStart, hardFinishPin, sfFinishFloor, timephasedFinishFloorIsDegenerateResnap,
      );
      if (tf) {
        earlyFinish = tf;
        driver = DRIVER.other;
      }
      if (tf && earlyFinish < earlyStart) earlyFinish = earlyStart;
      if (!hardFinishPin && !boundedFinishFloor) {
        const unboundedFinish = earlyFinish;
        earlyFinish = this.finishNotBeforeFinishFinishBound(preds, results, cal, earlyFinish);
        if (earlyFinish.getTime() !== unboundedFinish.getTime()) driver = DRIVER.other;
      }

      if (this.options.schedulingOptions?.p6FinishMilestoneBoundaryWindow === true
        && isZeroDurationMilestone(task) && task.milestoneKind === 'FINISH') {
        const plannedStart = parseInstant(task.time.scheduleStart);
        const plannedFinish = parseInstant(task.time.scheduleFinish);
        if (plannedFinish < plannedStart && earlyStart.getTime() === plannedStart.getTime()) {
          earlyFinish = plannedFinish;
        }
      } else if (this.p6ZeroDurationActivityUsesBoundaryPair(task, cal)) {
        earlyFinish = this.p6PreviousCalendarFinishBoundary(task, earlyStart);
      }

      const ffFinishAfterIdleGap = ffShiftOpening && !capped && !isElapsedTask(task)
        && earlyFinish > earlyStart && earlyFinish < ffShiftOpening.at
        && cal.prevWorkInstantOrNull(ffShiftOpening.at)?.getTime() === earlyFinish.getTime();
      if (ffFinishAfterIdleGap && ffShiftOpening) {
        earlyFinish = ffShiftOpening.at;
        if (drivers) driver = { kind: 'relation', predecessorIds: [ffShiftOpening.predecessorId] };
      }
      if ((finishPinAfterIdleGap && earlyFinish.getTime() === finishPinAfterIdleGap.getTime())
        || ffFinishAfterIdleGap
        || (inheritedExactFinish && earlyFinish.getTime() === inheritedExactFinish.getTime())) {
        this.requiredFinishAtShiftOpening.add(taskId);
      }

      if (boundedFinishFloor && (earlyFinish < boundedFinishFloor
        || (!ffFinishAfterIdleGap && cal.prevWorkInstantOrNull(earlyFinish)?.getTime() !== earlyFinish.getTime()))) {
        this.recordCappedTask(task, cal);
      }
      const mandatoryDate = hardFinishPin && task.constraint?.type === 'MFO' ? task.constraint.date : undefined;
      if (usesBoundedPlacement && mandatoryDate) {
        const moment = parseInstant(mandatoryDate);
        const required = mandatoryDate.includes('T') ? moment : this.dayLastBandEnd(cal, moment);
        if (!required || earlyFinish.getTime() !== required.getTime()) this.recordCappedTask(task, cal);
      }
      if (!hardFinishPin && usesBoundedPlacement
        && [task.constraint, task.constraint2].some(constraint => {
          const floor = constraint?.type === 'FNET' ? this.constraintInstant(constraint, cal) : null;
          return floor !== null && earlyFinish < floor;
        })) this.recordCappedTask(task, cal);

      if (drivers) drivers[taskId] = driver;
      results.set(taskId, { es: earlyStart, ef: earlyFinish });
    }

    return results;
  }

  private constraintDriver(task: Task): TaskDateDriver {
    return task.externalLinks?.length ? DRIVER.other : DRIVER.constraint;
  }

  private networkDriver(
    task: Task,
    cal: CalendarEngine,
    preds: Sequence[],
    rawMax: Date | null,
    networkEarlyStart: Date,
    beforeConstraints: Date,
    afterConstraints: Date,
  ): TaskDateDriver {
    if (this.hardPinStart(task, cal) || afterConstraints.getTime() !== beforeConstraints.getTime()) {
      return this.constraintDriver(task);
    }
    if (beforeConstraints.getTime() !== networkEarlyStart.getTime()) return DRIVER.plannedStart;
    if (!rawMax || rawMax.getTime() !== networkEarlyStart.getTime()) return DRIVER.projectStart;
    const predecessorIds = preds
      .filter(seq => this.seqConstraint.get(seq.id)?.getTime() === rawMax.getTime())
      .map(seq => seq.predecessorId);
    return { kind: 'relation', predecessorIds: [...new Set(predecessorIds)] };
  }

  private hammockEarlyStart(
    task: Task,
    preds: Sequence[],
    results: Map<string, { es: Date; ef: Date }>,
    projectStart: Date | null,
    cal: CalendarEngine,
  ): Date {
    let es = projectStart ? new Date(projectStart.getTime()) : new Date(0);
    for (const seq of preds) {
      if (seq.type !== 'START_START' && seq.type !== 'FINISH_START') continue;
      const predResult = results.get(seq.predecessorId);
      const predTask = this.tasks.get(seq.predecessorId);
      if (!predResult || !predTask) continue;
      const c = forwardConstraint(
        this.relDeps, predResult, predTask, seq, task, this.calendarFor(predTask), cal,
        this.p6ZeroDurationUsesFinishBoundary(task, cal),
      );
      if (c > es) es = c;
    }
    return this.snapOnOrAfter(cal, es);
  }

  private hammockEarlyFinish(
    task: Task,
    preds: Sequence[],
    results: Map<string, { es: Date; ef: Date }>,
    es: Date,
    cal: CalendarEngine,
  ): { ef: Date; hasFinishDriver: boolean } {
    let ef: Date | null = null;
    for (const seq of preds) {
      if (seq.type !== 'FINISH_FINISH' && seq.type !== 'START_FINISH') continue;
      const predResult = results.get(seq.predecessorId);
      const predTask = this.tasks.get(seq.predecessorId);
      if (!predResult || !predTask) continue;
      const startEquiv = forwardConstraint(
        this.relDeps, predResult, predTask, seq, task, this.calendarFor(predTask), cal,
        this.p6ZeroDurationUsesFinishBoundary(task, cal),
      );
      const finishBound = this.finishFromStart(cal, startEquiv, task);
      if (!ef || finishBound > ef) ef = finishBound;
    }
    const hasFinishDriver = ef !== null;
    let earlyFinish = ef ?? new Date(es.getTime());
    if (earlyFinish < es) earlyFinish = new Date(es.getTime());
    return { ef: earlyFinish, hasFinishDriver };
  }

  private detectOutOfSequence(earlyDates: Map<string, { es: Date; ef: Date }>): string[] {
    const out: string[] = [];
    for (const seq of this.sequences) {
      const pred = this.tasks.get(seq.predecessorId);
      const succ = this.tasks.get(seq.successorId);
      if (!pred || !succ) continue;
      const succStart = effectiveActualStart(succ);
      const predStart = effectiveActualStart(pred);
      const succAS = succStart ? parseInstant(succStart) : null;
      const succAF = succ.time.actualFinish ? parseInstant(succ.time.actualFinish) : null;
      const predAS = predStart ? parseInstant(predStart) : null;
      const predAF = pred.time.actualFinish ? parseInstant(pred.time.actualFinish) : null;
      const predEF = earlyDates.get(seq.predecessorId)?.ef ?? null;
      switch (seq.type) {
        case 'START_START': {
          if (succAS && predAS && succAS < predAS) out.push(seq.id);
          break;
        }
        case 'START_FINISH': {
          if (!succAF) break;
          if (!predAS) {
            out.push(seq.id);
            break;
          }
          const succCal = this.calendarFor(succ);
          const requiredFinish = seq.lagDays || seq.lagMinutes || seq.lagPercent
            ? this.relationBound(succ, () => forwardFinishFloor(
                this.relDeps, predAS, pred, seq, succ, this.relationEngineFor(pred), succCal,
                this.p6ZeroDurationUsesFinishBoundary(succ, succCal),
              ))
            : predAS;
          if (requiredFinish && succAF < requiredFinish) out.push(seq.id);
          break;
        }
        case 'FINISH_FINISH': {
          if (succAF) {
            const predFin = predAF ?? predEF;
            if (!predAF || (predFin && succAF < predFin)) out.push(seq.id);
          }
          break;
        }
        case 'FINISH_START':
        default: {
          if (succAS) {
            const prefEF = predAF ?? predEF;
            if (!predAF || (prefEF && succAS < prefEF)) out.push(seq.id);
          }
          break;
        }
      }
    }
    return out;
  }

  private constraintInstant(c: TaskConstraint | undefined, eng: CalendarEngine): Date | null {
    const raw = c?.date;
    if (!raw) return null;
    if (c && ['FNET', 'FNLT', 'MFO'].includes(c.type) && !raw.includes('T')) {
      if (c.type === 'FNET' && eng.hasBoundedWorkingTimes()) {
        const day = parseInstant(raw);
        return Number.isNaN(day.getTime()) ? null : this.dayLastBandEnd(eng, day) ?? day;
      }
      return finishLimitOfDate(raw, eng);
    }
    const d = parseInstant(raw);
    return isNaN(d.getTime()) ? null : d;
  }

  private hardPinStart(task: Task, eng: CalendarEngine): Date | null {
    const c = task.constraint;
    if (!isHardPin(c)) return null;
    const d = this.constraintInstant(c, eng);
    if (!d) return null;
    const milestoneMoment = this.milestoneConstraintMoment(task, c, eng);
    if (milestoneMoment) return milestoneMoment;
    const snapped = c.type === 'MFO'
      && this.snapOnOrBefore(eng, d).getTime() === d.getTime()
      ? d : this.snapOnOrAfter(eng, d);
    return c.type === 'MSO' ? snapped : this.startFromFinish(eng, snapped, task);
  }

  private hardPinFinish(task: Task, eng: CalendarEngine): Date | null {
    const c = task.constraint;
    if (!isHardPin(c)) return null;
    const d = this.constraintInstant(c, eng);
    if (!d) return null;
    const milestoneMoment = this.milestoneConstraintMoment(task, c, eng);
    if (milestoneMoment) return milestoneMoment;
    const snapped = c.type === 'MFO'
      && this.snapOnOrBefore(eng, d).getTime() === d.getTime()
      ? d : this.snapOnOrAfter(eng, d);
    return c.type === 'MFO' ? snapped : this.addDuration(eng, snapped, task);
  }

  private timephasedFinish(
    task: Task, unanchoredStart: Date | null, hardFinishPin: Date | null, sfFinishFloor: Date | null,
    finishFloorIsDegenerateResnap = false,
  ): Date | null {
    if (hardFinishPin) return null;
    let windowValue: Date | null = null;
    if (task.timephasedFinishFloor && !finishFloorIsDegenerateResnap) {
      windowValue = parseInstant(task.timephasedFinishFloor);
    } else if (task.timephasedDurationWalks && task.timephasedDurationWalks.length > 0) {
      const durMin = task.time.durationMinutes;
      if (durMin != null) {
        for (const walk of task.timephasedDurationWalks) {
          const resCal = resolveCalendar(walk.resourceCalendarId, this.registry, this.projectCal);
          const resEng = this.engineForCal(resCal);
          if (!resEng.isHourMode) continue;
          const walkMinutes = walk.workMinutes ?? durMin;
          const followsTaskStart = walk.workMinutes === undefined && walk.anchor === task.time.scheduleStart;
          const walkStart = followsTaskStart && unanchoredStart ? unanchoredStart : parseInstant(walk.anchor);
          const { date: candidate, capped } = this.addMinutesChecked(resEng, walkStart, walkMinutes);
          if (capped) {
            this.recordCappedTask(task, resEng);
            return null;
          }
          if (!windowValue || candidate > windowValue) windowValue = candidate;
        }
      }
    }
    if (!windowValue) return null;
    return sfFinishFloor && sfFinishFloor > windowValue ? sfFinishFloor : windowValue;
  }

  private hardPinRespectedByActual(task: Task, eng: CalendarEngine): boolean {
    const c = task.constraint;
    if (!isHardPin(c)) return false;
    const t = task.time;
    if (c.type === 'MSO') {
      if (!t.actualStart) return false;
      const pin = this.hardPinStart(task, eng);
      if (!pin) return false;
      const actualES = this.snapOnOrAfter(eng, parseInstant(t.actualStart));
      return formatDate(actualES) === formatDate(pin);
    }
    if (!t.actualFinish) return false;
    const pinFinish = this.hardPinFinish(task, eng);
    if (!pinFinish) return false;
    const actualEF = this.snapOnOrAfter(eng, parseInstant(t.actualFinish));
    return formatDate(actualEF) === formatDate(pinFinish);
  }

  private usesBoundedPlacement(task: Task, eng: CalendarEngine): boolean {
    if (!eng.hasBoundedWorkingTimes() || isElapsedTask(task) || isZeroDurationMilestone(task)
      || isPinnedInProgress(task.time) || isPinnedComplete(task.time)) return false;
    return this.countsInWorkdays(task) ? splitTotalSpanDays(task, eng) > 0
      : CalendarEngine.walkMs(splitTotalSpanMinutes(task.splitGaps, this.workMinutesOf(task, eng))) > 0;
  }

  private usesMeasuredBoundedPlacement(task: Task, eng: CalendarEngine): boolean {
    return this.usesBoundedPlacement(task, eng) && this.countsInWorkdays(task);
  }

  private boundedStartForFinishFloor(task: Task, eng: CalendarEngine, start: Date, floor: Date): Date | null {
    start = eng.nextWorkInstant(start);
    const current = this.addDurationChecked(eng, start, task);
    if (current.capped) {
      this.recordCappedTask(task, eng);
      return null;
    }
    if (current.date >= floor) return start;

    let first = Math.ceil(start.getTime() / MS_PER_MIN);
    let last = Math.ceil(floor.getTime() / MS_PER_MIN);
    while (first < last) {
      const probe = Math.floor((first + last) / 2);
      const candidate = eng.nextWorkInstant(new Date(probe * MS_PER_MIN));
      const finish = this.addDurationChecked(eng, candidate, task);
      if (finish.capped || finish.date >= floor) last = probe;
      else first = probe + 1;
    }
    const candidate = eng.nextWorkInstant(new Date(first * MS_PER_MIN));
    const finish = this.addDurationChecked(eng, candidate, task);
    const exactStart = this.probeCalendarWalk(() => this.startFromFinish(eng, floor, task, true));
    if (exactStart && exactStart >= start && eng.isWorkInstant(exactStart)
      && (finish.capped || finish.date < floor || exactStart < candidate)) {
      const exactFinish = this.addDurationChecked(eng, exactStart, task);
      if (!exactFinish.capped && exactFinish.date >= floor) return exactStart;
    }
    if (!finish.capped && finish.date >= floor) return candidate;
    this.recordCappedTask(task, eng);
    return null;
  }

  private forwardBoundOf(task: Task, c: TaskConstraint | undefined, eng: CalendarEngine, start?: Date): Date | null {
    const d = this.constraintInstant(c, eng);
    if (!c || !d) return null;
    const noSnap = isZeroDurationMilestone(task) && c.date?.includes('T');
    if (c.type === 'SNET' || c.type === 'MSO') return noSnap ? d : this.snapOnOrAfter(eng, d);
    if (c.type === 'FNET' || c.type === 'MFO') {
      if (c.type === 'FNET' && eng.hasBoundedWorkingTimes() && !isElapsedTask(task) && !isZeroDurationMilestone(task)
        && !isPinnedComplete(task.time)) {
        if (start && this.usesBoundedPlacement(task, eng)) {
          return this.boundedStartForFinishFloor(task, eng, start, d);
        }
        const finish = eng.nextWorkFinishOnOrAfter(d);
        if (finish) return this.startFromFinish(eng, finish, task);
        this.recordCappedTask(task, eng);
        return null;
      }
      const finish = this.snapOnOrBefore(eng, d).getTime() === d.getTime()
        ? d : noSnap ? d : this.snapOnOrAfter(eng, d);
      return this.startFromFinish(eng, finish, task);
    }
    return null;
  }

  private milestoneConstraintMoment(task: Task, c: TaskConstraint | undefined, eng: CalendarEngine): Date | null {
    if (!isZeroDurationMilestone(task) || (c?.type !== 'MSO' && c?.type !== 'MFO')) return null;
    return this.forwardBoundOf(task, c, eng);
  }

  private milestoneLateMoment(task: Task, c: TaskConstraint | undefined, eng: CalendarEngine): Date | null {
    if (c?.type === 'SNLT' && isZeroDurationMilestone(task)) {
      return this.forwardBoundOf(task, { ...c, type: 'SNET' }, eng);
    }
    return this.milestoneConstraintMoment(task, c, eng);
  }

  private boundedDeadlineMoment(eng: CalendarEngine, deadline: Date, dateOnly: boolean): Date {
    if (!dateOnly) return deadline;
    const firstWork = eng.nextWorkInstant(deadline);
    return utcDayStart(firstWork).getTime() === utcDayStart(deadline).getTime() ? firstWork : deadline;
  }

  private boundedStartDeadline(
    task: Task, eng: CalendarEngine, deadline: Date, latestFinish: Date,
  ): Date | null {
    const availableFinish = eng.prevWorkInstantOrNull(latestFinish);
    if (availableFinish) {
      const latestStart = this.probeCalendarWalk(() => this.startFromFinish(eng, availableFinish, task, true));
      if (latestStart && latestStart <= deadline) return availableFinish;
    }
    const lastStart = eng.prevWorkStartOnOrBefore(deadline);
    if (lastStart) return this.finishFromStart(eng, lastStart, task, true);
    this.recordCappedTask(task, eng);
    return null;
  }

  private boundedPlacementStartDeadline(task: Task, eng: CalendarEngine): Date | null {
    if (!this.usesBoundedPlacement(task, eng) || this.hardPinFinish(task, eng)) return null;
    let deadline: Date | null = null;
    if (this.usesMeasuredBoundedPlacement(task, eng)) {
      for (const constraint of [task.constraint, task.constraint2]) {
        if (constraint?.type !== 'SNLT') continue;
        const date = this.constraintInstant(constraint, eng);
        if (!date) continue;
        const bound = this.boundedDeadlineMoment(eng, date, !constraint.date?.includes('T'));
        if (!deadline || bound < deadline) deadline = bound;
      }
    }
    for (const link of task.externalLinks ?? []) {
      const shift = this.externalSuccessorShift(task, link, eng);
      if (shift && !shift.finishSide && (!deadline || shift.at < deadline)) deadline = shift.at;
    }
    return deadline;
  }

  private latestBoundedPlacement(
    task: Task, eng: CalendarEngine, deadline: Date, latestFinish: Date, earlyStart: Date,
    accepts?: (placement: { ls: Date; lf: Date }) => boolean,
  ): { ls: Date; lf: Date } | null {
    const canStartAtAnyInstant = isElapsedTask(task) || isZeroDurationMilestone(task);
    const startOnOrBefore = (date: Date) => canStartAtAnyInstant ? date : eng.prevWorkStartOnOrBefore(date);
    const fits = (start: Date | null) => {
      if (!start || start > deadline || (!canStartAtAnyInstant && !eng.isWorkInstant(start))) return null;
      const finish = this.addDurationChecked(eng, start, task);
      const placement = { ls: start, lf: finish.date };
      return !finish.capped && finish.date <= latestFinish && (!accepts || accepts(placement)) ? placement : null;
    };

    const latestStart = startOnOrBefore(deadline < latestFinish ? deadline : latestFinish);
    if (!latestStart) return null;
    const exact = fits(latestStart);
    if (exact) return exact;

    const availableFinish = canStartAtAnyInstant ? latestFinish : eng.prevWorkInstantOrNull(latestFinish);
    const estimated = availableFinish
      && this.probeCalendarWalk(() => this.startFromFinish(eng, availableFinish, task, true));
    const seed = estimated && estimated < latestStart ? startOnOrBefore(estimated) : latestStart;
    let placement = fits(seed) ?? fits(earlyStart);
    const pivot = Math.floor((seed ?? latestStart).getTime() / MS_PER_MIN);
    const firstSupportedMinute = Date.parse('0000-01-01T00:00:00Z') / MS_PER_MIN;
    for (let distance = 1; !placement; distance *= 2) {
      const probe = Math.max(firstSupportedMinute, pivot - distance);
      const moment = new Date(probe * MS_PER_MIN);
      const previous = startOnOrBefore(moment);
      placement = fits(previous ?? eng.nextWorkInstant(moment));
      if (!previous || probe === firstSupportedMinute) break;
    }
    if (!placement) return null;

    let first = Math.ceil(placement.ls.getTime() / MS_PER_MIN);
    let last = Math.floor(latestStart.getTime() / MS_PER_MIN);
    while (first < last) {
      const probe = Math.ceil((first + last) / 2);
      const candidate = fits(startOnOrBefore(new Date(probe * MS_PER_MIN)));
      if (candidate) {
        first = probe;
        placement = candidate;
      } else {
        last = probe - 1;
      }
    }
    return placement;
  }

  private backwardBoundOf(task: Task, c: TaskConstraint | undefined, eng: CalendarEngine, latestFinish: Date): Date | null {
    const d = this.constraintInstant(c, eng);
    if (!c || !d) return null;
    const milestoneMoment = this.milestoneLateMoment(task, c, eng);
    if (milestoneMoment) return milestoneMoment;
    const preserveMilestoneInstant =
      this.options.schedulingOptions?.p6PreserveZeroDurationConstraintInstants === true
      && isZeroDurationMilestone(task) && eng.hasOwnWorkBlocks && c.date?.includes('T');
    const elapsedFinishBound = c.type === 'FNLT' && isElapsedTask(task) && c.date?.includes('T');
    const dW = preserveMilestoneInstant || elapsedFinishBound ? d : this.snapOnOrBefore(eng, d);
    if (c.type === 'FNLT' || c.type === 'MFO') {
      return this.requiredFinishAtShiftOpening.has(task.id) && c.date?.includes('T') && eng.isWorkInstant(d) ? d : dW;
    }
    if (c.type === 'SNLT' || c.type === 'MSO') {
      if (c.type === 'SNLT' && eng.hasBoundedWorkingTimes() && !isElapsedTask(task) && !isZeroDurationMilestone(task)) {
        return this.usesMeasuredBoundedPlacement(task, eng) ? null
          : this.boundedStartDeadline(task, eng, this.boundedDeadlineMoment(eng, d, !c.date?.includes('T')), latestFinish);
      }
      const start = !isElapsedTask(task) && !isZeroDurationMilestone(task)
        ? this.snapOnOrAfter(eng, dW) : dW;
      return this.finishFromStart(eng, start, task, true);
    }
    return null;
  }

  private externalLagMinutes(link: ExternalLink, eng: CalendarEngine): number {
    if (isFiniteNumber(link.lagMinutes)) return link.lagMinutes;
    const days = isFiniteNumber(link.lagDays) ? link.lagDays : 0;
    return days * eng.hoursPerDay * 60;
  }

  private externalLagEngine(link: ExternalLink, ownEng: CalendarEngine): { eng: CalendarEngine; fallback: boolean } {
    switch (this.options.schedulingOptions?.lagCalendar) {
      case '24hour': return { eng: this.twentyFourHourLagEngine, fallback: false };
      case 'projectDefault': return { eng: this.projectEngine, fallback: false };
      case 'successor': return { eng: ownEng, fallback: link.direction === 'successor' };
      case 'predecessor':
      default: return { eng: ownEng, fallback: link.direction === 'predecessor' };
    }
  }

  private externalLag(
    task: Task, link: ExternalLink, anchor: Date, eng: CalendarEngine, sign: 1 | -1,
  ): { at: Date; foreign: boolean; lagEng: CalendarEngine } {
    const { eng: lagEng, fallback } = this.externalLagEngine(link, eng);
    const minutes = this.externalLagMinutes(link, lagEng);
    if (minutes === 0) return { at: eng.addWorkingMinutesSigned(anchor, 0), foreign: false, lagEng: eng };
    if (fallback) this.externalLagCalendarFallbackIds.add(task.id);
    const seq: Sequence = {
      id: link.id, predecessorId: '', successorId: '', type: EXTERNAL_SEQUENCE_TYPE[link.relType],
      lagDays: isFiniteNumber(link.lagDays) ? link.lagDays : 0,
      ...(isFiniteNumber(link.lagMinutes) ? { lagMinutes: link.lagMinutes } : {}),
    };
    return { at: this.shiftLagPred(lagEng, anchor, seq, task, sign), foreign: true, lagEng };
  }

  private externalForwardBound(task: Task, link: ExternalLink, eng: CalendarEngine, start?: Date): Date | null {
    if (link.direction !== 'predecessor') return null;
    const anchor = parseInstant(link.anchorDate);
    if (isNaN(anchor.getTime())) return null;
    const rel = link.relType;
    const startSide = rel === 'FS' || rel === 'SS';
    const { at: shifted, foreign, lagEng } = this.externalLag(task, link, anchor, eng, 1);
    if (startSide && isElapsedTask(task)) return foreign ? shifted : anchor;
    if (!startSide && start && this.usesBoundedPlacement(task, eng)) {
      return this.boundedStartForFinishFloor(task, eng, start, foreign ? shifted : anchor);
    }
    if (foreign) {
      if (rel === 'FS') return finishStartLaggedStart(this.relDeps, lagEng, eng, shifted, this.isFinishMilestone(task, eng));
      if (startSide) return eng.nextWorkInstant(shifted);
      const dayTask = !isZeroDurationMilestone(task) && !isElapsedTask(task) && this.countsInWorkdays(task);
      const finish = dayTask ? dayTaskRequiredFinish(this.relDeps, lagEng, eng, shifted, anchor) : shifted;
      return this.startFromFinish(eng, finish, task);
    }
    const finish = !startSide && taskDurationUnit(task) !== 'hours' && !isElapsedTask(task)
      && !isZeroDurationMilestone(task) ? eng.prevWorkInstant(shifted) : shifted;
    return startSide ? shifted : this.startFromFinish(eng, finish, task);
  }

  private externalSuccessorShift(
    task: Task, link: ExternalLink, eng: CalendarEngine,
  ): { at: Date; foreign: boolean; lagEng: CalendarEngine; finishSide: boolean } | null {
    if (link.direction !== 'successor') return null;
    const anchor = parseInstant(link.anchorDate);
    if (isNaN(anchor.getTime())) return null;
    const finishSide = link.relType === 'FS' || link.relType === 'FF';
    const shift = this.externalLag(task, link, anchor, eng, -1);
    if (!shift.foreign && (isElapsedTask(task) || (!finishSide && this.usesBoundedPlacement(task, eng)))) {
      return { ...shift, at: anchor, finishSide };
    }
    return { ...shift, finishSide };
  }

  private externalBackwardBound(task: Task, link: ExternalLink, eng: CalendarEngine): Date | null {
    const shift = this.externalSuccessorShift(task, link, eng);
    if (!shift) return null;
    const { at: shifted, foreign, lagEng, finishSide } = shift;
    if (!finishSide && this.usesBoundedPlacement(task, eng)) return null;
    const rel = link.relType;
    if (foreign) {
      if (!finishSide) return this.finishFromStart(eng, shifted, task);
      if (isElapsedTask(task) || isZeroDurationMilestone(task)) return shifted;
      if (rel === 'FS') return eng.prevWorkInstant(shifted);
      return this.countsInWorkdays(task) ? previousBlockEndIfSame(this.relDeps, lagEng, eng, shifted) : shifted;
    }
    if (!finishSide) return this.finishFromStart(eng, shifted, task);
    if (isZeroDurationMilestone(task) || isElapsedTask(task)) return shifted;
    return this.snapOnOrBefore(eng, shifted);
  }

  private registerHardPinViolation(taskId: string): void {
    if (!this.hardPinViolatedIds.includes(taskId)) this.hardPinViolatedIds.push(taskId);
  }

  private detectExternalSuccessorViolations(
    earlyDates: Map<string, { es: Date; ef: Date }>,
  ): { taskId: string; linkId: string }[] {
    const out: { taskId: string; linkId: string }[] = [];
    for (const task of this.tasks.values()) {
      if (!task.externalLinks?.some(l => l.direction === 'successor')) continue;
      const early = earlyDates.get(task.id);
      if (!early) continue;
      const eng = this.calendarFor(task);
      for (const link of task.externalLinks) {
        if (link.direction !== 'successor') continue;
        const shift = this.externalSuccessorShift(task, link, eng);
        if (!shift) continue;
        const recordedStart = shift.finishSide ? '' : effectiveActualStart(task);
        const actualStart = recordedStart ? parseInstant(recordedStart) : null;
        const own = actualStart && !isNaN(actualStart.getTime()) ? actualStart : shift.finishSide ? early.ef : early.es;
        if (own.getTime() <= shift.at.getTime()) continue;
        const late = isElapsedTask(task) || (!shift.finishSide && this.usesBoundedPlacement(task, eng))
          || shift.lagEng.workMinutesBetween(shift.at, own) > 0;
        if (late) out.push({ taskId: task.id, linkId: link.id });
      }
    }
    return out;
  }


  private applyForwardConstraints(task: Task, earlyStart: Date, rawMax: Date | null, eng: CalendarEngine): Date {
    const pin = this.hardPinStart(task, eng);
    if (pin) {
      const internalLate = !!rawMax && rawMax > pin && !this.hardPinRespectedByActual(task, eng);
      let externalLate = false;
      for (const link of task.externalLinks ?? []) {
        const bound = this.externalForwardBound(task, link, eng);
        if (bound && bound > pin) externalLate = true;
      }
      if (internalLate || externalLate) this.registerHardPinViolation(task.id);
      return pin;
    }
    return this.startFromOwnBounds(task, earlyStart, eng);
  }

  private startFromOwnBounds(task: Task, earliest: Date, eng: CalendarEngine): Date {
    let es = earliest;
    for (const cc of [task.constraint, task.constraint2]) {
      const bound = this.forwardBoundOf(task, cc, eng, es);
      if (bound && bound > es) es = bound;
    }
    if (task.externalLinks && task.externalLinks.length > 0) {
      for (const link of task.externalLinks) {
        const bound = this.externalForwardBound(task, link, eng, es);
        if (bound && bound > es) es = bound;
      }
    }
    return es;
  }

  private applyBackwardBound(task: Task, lateFinish: Date, eng: CalendarEngine): Date {
    const pinFinish = this.hardPinFinish(task, eng);
    if (pinFinish) {
      const pinStart = this.hardPinStart(task, eng);
      let externalLate = false;
      for (const link of task.externalLinks ?? []) {
        const shift = this.externalSuccessorShift(task, link, eng);
        const pin = shift?.finishSide ? pinFinish : pinStart;
        if (shift && pin && shift.at < pin
          && (isElapsedTask(task) || shift.lagEng.workMinutesBetween(shift.at, pin) > 0)) externalLate = true;
      }
      if (externalLate) this.registerHardPinViolation(task.id);
      return pinFinish;
    }
    let lf = lateFinish;
    for (const cc of [task.constraint, task.constraint2]) {
      const bound = this.backwardBoundOf(task, cc, eng, lf);
      if (bound && bound < lf) lf = bound;
    }
    if (task.externalLinks && task.externalLinks.length > 0) {
      for (const link of task.externalLinks) {
        const bound = this.externalBackwardBound(task, link, eng);
        if (bound && bound < lf) lf = bound;
      }
    }
    const dlW = deadlineBound(task, eng, this.requiredFinishAtShiftOpening.has(task.id));
    if (dlW && dlW < lf) lf = dlW;
    return lf;
  }

  private applyAlap(
    order: string[],
    earlyDates: Map<string, { es: Date; ef: Date }>,
    lateDates: Map<string, { ls: Date; lf: Date }>,
  ): void {
    const fromSuccessors = this.options.schedulingOptions?.p6AlapPositionedFromSuccessors === true;
    for (let i = order.length - 1; i >= 0; i--) {
      const taskId = order[i];
      const task = this.tasks.get(taskId);
      if (task?.constraint?.type !== 'ALAP') continue;
      if (task.manuallyScheduled) continue;
      if (fromSuccessors && this.isUnstartedAlapPositionedFromSuccessors(task, this.calendarFor(task))) {
        this.positionAlapFromSuccessors(taskId, earlyDates, lateDates);
        if (this.dateDrivers) this.dateDrivers[taskId] = DRIVER.constraint;
        continue;
      }
      const early = earlyDates.get(taskId);
      const late = lateDates.get(taskId);
      if (!early || !late) continue;

      const cal = this.calendarFor(task);
      const succs = this.successors.get(taskId) || [];
      if (!task.isHammock && !task.time.actualStart && task.time.completion === 0) {
        this.placeUnstartedAlap(taskId, task, cal, early, late, earlyDates);
        if (this.dateDrivers) this.dateDrivers[taskId] = DRIVER.constraint;
        continue;
      }
      let ff = Infinity;
      if (succs.length === 0) {
        ff = cal.signedWorkDaysBetween(early.ef, late.lf);
      } else {
        for (const seq of succs) {
          const cRaw = this.seqConstraint.get(seq.id);
          const succEarly = earlyDates.get(seq.successorId);
          const succTask = this.tasks.get(seq.successorId);
          if (!cRaw || !succEarly || !succTask) continue;
          const succCal = this.calendarFor(succTask);
          const f = succCal.workDaysBetween(succCal.nextWorkDay(cRaw), succEarly.es) - 1;
          if (f < ff) ff = f;
        }
      }
      if (!Number.isFinite(ff) || ff <= 0) continue;

      early.es = this.shiftCalendarDays(cal, early.es, ff, task);
      early.ef = this.shiftCalendarDays(cal, early.ef, ff, task);
      if (this.dateDrivers) this.dateDrivers[taskId] = DRIVER.constraint;
      for (const seq of succs) {
        const succTask = this.tasks.get(seq.successorId);
        if (!succTask) continue;
        if (succTask.manuallyScheduled) continue;
        this.seqConstraint.set(
          seq.id,
          forwardConstraint(
            this.relDeps, early, task, seq, succTask, cal, this.calendarFor(succTask),
            this.p6ZeroDurationUsesFinishBoundary(succTask, this.calendarFor(succTask)),
          ),
        );
      }
    }
  }

  private alapLatestFinish(
    taskId: string,
    task: Task,
    cal: CalendarEngine,
    earlyDates: Map<string, { es: Date; ef: Date }>,
    late: { ls: Date; lf: Date },
  ): Date | null {
    const succs = this.successors.get(taskId) || [];
    let finish: Date | null = succs.length === 0 ? late.lf : null;
    for (const seq of succs) {
      const succTask = this.tasks.get(seq.successorId);
      const succEarly = earlyDates.get(seq.successorId);
      if (!succTask || !succEarly || !this.seqConstraint.has(seq.id)) continue;
      const succCal = this.calendarFor(succTask);
      const bound = this.backwardRelationFinish(
        { ls: succEarly.es, lf: succEarly.ef }, seq, task, succTask, cal, succCal, finish ?? late.lf,
        earlyDates.get(taskId)?.es ?? late.ls, succEarly,
      );
      if (!finish || bound < finish) finish = bound;
    }
    return finish;
  }

  private placeUnstartedAlap(
    taskId: string,
    task: Task,
    cal: CalendarEngine,
    early: { es: Date; ef: Date },
    late: { ls: Date; lf: Date },
    earlyDates: Map<string, { es: Date; ef: Date }>,
  ): void {
    let finish = this.alapLatestFinish(taskId, task, cal, earlyDates, late);
    if (!finish) return;
    if (late.lf < finish) finish = late.lf;
    const elapsed = isElapsedTask(task);
    if (!elapsed && !isZeroDurationMilestone(task)) finish = this.snapOnOrBefore(cal, finish);
    const span = this.signedFloatMinutes(early.ef, finish, cal, task);
    if (!(span > 0)) return;
    const startDeadline = this.boundedPlacementStartDeadline(task, cal);
    const at = (ef: Date) => {
      if (!startDeadline) return { es: this.startFromFinish(cal, ef, task, true), ef };
      const placement = ef.getTime() === late.lf.getTime() ? late
        : this.latestBoundedPlacement(task, cal, startDeadline, ef, early.es);
      return placement && { es: placement.ls, ef: placement.lf };
    };
    let placed = at(finish);
    let updates = placed && this.alapSuccessorBounds(taskId, task, cal, placed, earlyDates);
    if (!updates) {
      let lo = 0;
      let hi = Math.round(span);
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        const candidate = at(elapsed
          ? new Date(early.ef.getTime() + mid * MS_PER_MIN)
          : cal.addWorkMinutes(early.ef, mid));
        const found = candidate && this.alapSuccessorBounds(taskId, task, cal, candidate, earlyDates);
        if (found) {
          lo = mid;
          placed = candidate;
          updates = found;
        } else {
          hi = mid;
        }
      }
    }
    if (!updates || !placed || placed.es <= early.es) return;
    early.es = placed.es;
    early.ef = placed.ef;
    for (const [seqId, bound] of updates) this.seqConstraint.set(seqId, bound);
  }

  private boundedAlapSuccessorFits(
    placement: { es: Date; ef: Date }, pred: Task, seq: Sequence, succ: Task, predCal: CalendarEngine,
    succCal: CalendarEngine, succEarly: { es: Date; ef: Date } | undefined,
  ): boolean {
    if (!succEarly || (seq.type !== 'FINISH_FINISH' && seq.type !== 'START_FINISH')
      || !this.usesBoundedPlacement(succ, succCal) || isManuallyScheduled(succ) || succ.isHammock
      || this.hardPinFinish(succ, succCal)) return true;
    const floor = this.probeCalendarWalk(() =>
      forwardBoundedFinishFloor(this.relDeps, placement, pred, seq, succ, predCal, succCal));
    return floor !== undefined && (!floor || floor <= succEarly.ef);
  }

  private alapSuccessorBounds(
    taskId: string,
    task: Task,
    cal: CalendarEngine,
    placed: { es: Date; ef: Date },
    earlyDates: Map<string, { es: Date; ef: Date }>,
  ): Array<[string, Date]> | null {
    const updates: Array<[string, Date]> = [];
    for (const seq of this.successors.get(taskId) || []) {
      const succTask = this.tasks.get(seq.successorId);
      const before = this.seqConstraint.get(seq.id);
      if (!succTask || !before) continue;
      const succCal = this.calendarFor(succTask);
      const succEarly = earlyDates.get(seq.successorId);
      if (!this.boundedAlapSuccessorFits(placed, task, seq, succTask, cal, succCal, succEarly)) return null;
      const bound = this.probeCalendarWalk(() => forwardConstraint(
        this.relDeps, placed, task, seq, succTask, cal, succCal,
        this.p6ZeroDurationUsesFinishBoundary(succTask, succCal),
      ));
      if (!bound) return null;
      if (succEarly && bound > before
        && this.signedFloatMinutes(succEarly.es, bound, succCal, succTask) > 0) return null;
      updates.push([seq.id, bound]);
    }
    return updates;
  }

  private isUnstartedAlapPositionedFromSuccessors(task: Task, cal: CalendarEngine): boolean {
    return this.options.schedulingOptions?.p6AlapPositionedFromSuccessors === true
      && task.constraint?.type === 'ALAP' && cal.hasOwnWorkBlocks
      && !task.time.actualStart && task.time.completion === 0;
  }

  private positionAlapFromSuccessors(
    taskId: string,
    earlyDates: Map<string, { es: Date; ef: Date }>,
    lateDates: Map<string, { ls: Date; lf: Date }>,
  ): void {
    {
      const task = this.tasks.get(taskId);
      if (!task) return;
      const cal = this.calendarFor(task);
      const early = earlyDates.get(taskId);
      const late = lateDates.get(taskId);
      if (!early || !late) return;
      const succs = this.successors.get(taskId) || [];
      let finish = this.alapLatestFinish(taskId, task, cal, earlyDates, late);
      if (!finish) return;
      const upper = this.backwardBoundOf(task, task.constraint2, cal, finish);
      if (upper && finish > upper) finish = upper;
      const useBoundedPlacement = this.usesBoundedPlacement(task, cal);
      const placement = useBoundedPlacement ? this.latestBoundedPlacement(
        task, cal, this.boundedPlacementStartDeadline(task, cal) ?? finish, finish, early.es,
      ) : null;
      if (useBoundedPlacement && !placement) {
        this.recordCappedTask(task, cal);
        return;
      }
      let start = placement?.ls ?? this.startFromFinish(cal, finish, task, true);
      finish = placement?.lf ?? finish;
      let floor: Date | null = this.dataDate;
      for (const seq of this.predecessors.get(taskId) || []) {
        const c = this.seqConstraint.get(seq.id);
        if (c && (!floor || c > floor)) floor = c;
      }
      const secondaryFloor = this.forwardBoundOf(task, task.constraint2, cal, early.es);
      if (secondaryFloor && (!floor || secondaryFloor > floor)) floor = secondaryFloor;
      if (floor && start < floor) {
        if (placement) return;
        start = this.snapOnOrAfter(cal, floor);
        finish = this.finishFromStart(cal, start, task, true);
      }
      if (start.getTime() === early.es.getTime() && finish.getTime() === early.ef.getTime()) return;
      const placed = { es: start, ef: finish };
      const updates: Array<[string, Date]> = [];
      for (const seq of succs) {
        const succTask = this.tasks.get(seq.successorId);
        if (!succTask || !this.seqConstraint.has(seq.id)) continue;
        const succCal = this.calendarFor(succTask);
        if (!this.boundedAlapSuccessorFits(placed, task, seq, succTask, cal, succCal, earlyDates.get(seq.successorId))) return;
        updates.push([seq.id, forwardConstraint(
          this.relDeps, placed, task, seq, succTask, cal, succCal,
          this.p6ZeroDurationUsesFinishBoundary(succTask, succCal),
        )]);
      }
      early.es = start;
      early.ef = finish;
      for (const [seqId, bound] of updates) this.seqConstraint.set(seqId, bound);
    }
  }

  private backwardPass(
    order: string[],
    earlyDates: Map<string, { es: Date; ef: Date }>,
  ): Map<string, { ls: Date; lf: Date }> {
    const results = new Map<string, { ls: Date; lf: Date }>();

    let projectEnd = new Date(0);
    for (const taskId of order) {
      const early = earlyDates.get(taskId);
      const task = this.tasks.get(taskId);
      if (!early || !task) continue;
      const completedWindow = this.p6CompletedDataDateWindowDecision(task);
      const usesCompletedDisplayWindow = completedWindow.eligible;
      let candidateEf = early.ef;
      if (usesCompletedDisplayWindow) {
        const progressCal = this.progressCalendarFor(task);
        const projectedEs = this.completedOutOfSequenceEs.get(taskId)
          ?? this.snapOnOrAfter(progressCal, this.dataDate!);
        candidateEf = progressCal.prevWorkInstant(projectedEs);
      }
      if (candidateEf > projectEnd) {
        projectEnd = candidateEf;
        if (this.backwardFloatTrace) {
          this.backwardFloatTrace.projectEndSource = usesCompletedDisplayWindow
            ? 'completedDisplayWindow'
            : 'maxEarlyFinish';
        }
      }
    }
    let projectEndOpensDay = order.some(taskId => {
      const task = this.tasks.get(taskId);
      const es = earlyDates.get(taskId)?.es;
      return !!task && es?.getTime() === projectEnd.getTime() && this.usesLastProjectDayStart(task, taskId, es);
    });
    if (this.options.schedulingOptions?.useProjectEndDateForFloat === true) {
      const configuredProjectEnd = parseInstant(dayEndInstant(blocksClock(this.projectCal), this.options.projectEndDate ?? '') ?? this.options.projectEndDate ?? '');
      if (!isNaN(configuredProjectEnd.getTime())) {
        projectEndOpensDay = false;
        projectEnd = this.options.provisionalTaskIds ? configuredProjectEnd : this.snapOnOrBefore(this.projectEngine, configuredProjectEnd);
        if (this.backwardFloatTrace) this.backwardFloatTrace.projectEndSource = 'useProjectEndDateForFloat';
      }
    }

    const reversed = [...order].reverse();
    const preserveActualDates = this.dataDate !== null
      && this.options.schedulingOptions?.preserveActualDatesInBackwardPass === true;
    for (const taskId of reversed) {
      const task = this.tasks.get(taskId)!;
      const succs = this.successors.get(taskId) || [];
      const completedWindow = this.p6CompletedDataDateWindowDecision(task);
      const backwardActualPin = explainBackwardActualPinEligibility(
        task,
        this.dataDate,
        this.options.schedulingOptions,
      );
      this.recordBackwardFloatTrace(taskId, { completedWindow, backwardActualPin });

      const physicalPoint = this.completedPhysicalPoints.get(taskId);
      if (physicalPoint) {
        let latePoint: Date | null = null;
        const ownEng = this.calendarFor(task);
        for (const seq of succs) {
          const succResult = results.get(seq.successorId);
          const succTask = this.tasks.get(seq.successorId);
          if (!succResult || !succTask || succTask.isHammock) continue;
          const succCompleted = !!succTask.time.actualFinish && succTask.time.completion >= 1;
          if (succCompleted && !this.completedPhysicalPoints.has(succTask.id)
            && !explainP6CompletedLateRemainingWindowEligibilityResolved(
              succTask, this.dataDate, this.options.schedulingOptions,
            ).eligible) continue;
          const lagEng = this.relDeps.lagEngine(ownEng, this.calendarFor(succTask));
          const relSeq = this.completedRemainingLagSeq(seq, task, lagEng);
          const toStart = seq.type === 'FINISH_START' || seq.type === 'START_START';
          const bound = this.physicalPointLag(toStart ? succResult.ls : succResult.lf, relSeq, task, lagEng, -1);
          if (Number.isNaN(bound.getTime())) continue;
          if (latePoint === null || bound < latePoint) latePoint = bound;
        }
        const late = latePoint ?? new Date(projectEnd.getTime());
        this.recordBackwardFloatTrace(taskId, {
          lateFinishSource: latePoint === null ? 'projectEnd' : 'successorConstraint',
        });
        results.set(taskId, { ls: late, lf: new Date(late.getTime()) });
        continue;
      }

      if (backwardActualPin.eligible) {
        if (explainP6CompletedLateRemainingWindowEligibilityResolved(
          task, this.dataDate, this.options.schedulingOptions,
        ).eligible) {
          const progressCal = this.progressCalendarFor(task);
          const windowEs = this.snapOnOrAfter(progressCal, this.dataDate!);
          let candidateLs: Date | null = null;
          for (const seq of succs) {
            const succResult = results.get(seq.successorId);
            const succTask = this.tasks.get(seq.successorId);
            if (!succResult || !succTask) continue;
            if (succTask.isHammock) continue;
            const succCal = this.calendarFor(succTask);
            const succRawCompleted = !!succTask.time.actualFinish && succTask.time.completion >= 1;
            const succUsesRemainingWindow = explainP6CompletedLateRemainingWindowEligibilityResolved(
              succTask, this.dataDate, this.options.schedulingOptions,
            ).eligible;
            if (succRawCompleted && !succUsesRemainingWindow) continue;
            const hasPercentLag = typeof seq.lagPercent === 'number' && Number.isFinite(seq.lagPercent);
            const lagEng = this.relDeps.lagEngine(progressCal, succCal);
            const percentResolvedSeq: Sequence = !hasPercentLag
              ? seq
              : seq.lagUnit === 'ELAPSEDTIME'
                ? { ...seq, lagDays: resolveEffectiveLagDays(seq, task), lagPercent: undefined }
                : {
                  ...seq,
                  lagDays: resolveEffectiveLagDays(seq, task, lagEng.hoursPerDay),
                  lagMinutes: this.resolveLagMinutes(seq, task, lagEng),
                  lagPercent: undefined,
                };
            const effectiveSeq = succUsesRemainingWindow
              ? { ...seq, lagDays: 0, lagMinutes: 0, lagPercent: undefined }
              : this.completedRemainingLagSeq(percentResolvedSeq, task, lagEng);
            const delayShiftedSuccResult = {
              ls: this.shiftByLevelingDelay(succCal, succTask, succResult.ls, -1),
              lf: this.shiftByLevelingDelay(succCal, succTask, succResult.lf, -1),
            };
            const isStartSideRelation = seq.type === 'START_START' || seq.type === 'START_FINISH';
            const zeroRemainingPredTask: Task = isStartSideRelation
              ? {
                ...task,
                isMilestone: true,
                milestoneKind: undefined,
                time: { ...task.time, scheduleDuration: 0, durationMinutes: 0 },
              }
              : task;
            const constraintFinish = backwardConstraint(
              this.relDeps, delayShiftedSuccResult, effectiveSeq, zeroRemainingPredTask, succTask,
              progressCal, succCal, this.p6ZeroDurationUsesFinishBoundary(succTask, succCal),
            );
            const candidateLsFromSeq = isStartSideRelation
              ? constraintFinish
              : progressCal.nextWorkInstant(constraintFinish);
            if (candidateLs === null || candidateLsFromSeq < candidateLs) candidateLs = candidateLsFromSeq;
          }
          const ls = candidateLs === null || candidateLs < windowEs ? windowEs : candidateLs;
          const lf = progressCal.prevWorkInstant(ls);
          this.recordBackwardFloatTrace(taskId, {
            lateFinishSource: 'completedRemainingWindow',
            lateStartSource: 'completedRemainingWindow',
          });
          results.set(taskId, { ls, lf });
          continue;
        }
        const ed = earlyDates.get(taskId)!;
        this.recordBackwardFloatTrace(taskId, {
          lateStartSource: this.options.schedulingOptions?.p6UseRemainingStartForProgress === true
            ? 'subRemainingDuration'
            : 'subDuration',
        });
        results.set(taskId, { ls: new Date(ed.es.getTime()), lf: new Date(ed.ef.getTime()) });
        continue;
      }

      const predCal = this.calendarFor(task);
      const keepActualDates = isPinnedComplete(task.time) && !isElapsedTask(task) && !hasRecurringHours(predCal);
      if (task.isHammock || isManuallyScheduled(task) || keepActualDates) {
        const ed = earlyDates.get(taskId)!;
        results.set(taskId, { ls: new Date(ed.es.getTime()), lf: new Date(ed.ef.getTime()) });
        continue;
      }

      if (this.options.schedulingOptions?.p6FinishMilestoneBoundaryWindow === true
        && this.options.schedulingOptions?.useProjectEndDateForFloat !== true
        && succs.length === 0
        && (this.predecessors.get(taskId)?.length ?? 0) > 0
        && task.milestoneKind === 'FINISH' && isZeroDurationMilestone(task)) {
        const ed = earlyDates.get(taskId)!;
        this.recordBackwardFloatTrace(taskId, { lateFinishSource: 'projectEnd', lateStartSource: 'subDuration' });
        results.set(taskId, { ls: new Date(ed.es.getTime()), lf: new Date(ed.ef.getTime()) });
        continue;
      }

      let lateFinish = this.usesLastProjectDayStart(task, taskId, earlyDates.get(taskId)?.es)
        ? this.lastProjectDayStart(predCal, projectEnd, projectEndOpensDay) : projectEnd;
      let leveledLateStart: Date | undefined;
      let lateFinishSource: CpmLateFinishSource = 'projectEnd';
      for (const seq of succs) {
        const succResult = results.get(seq.successorId);
        const succTask = this.tasks.get(seq.successorId);
        if (!succResult || !succTask) continue;
        const succCompletedHistoric = preserveActualDates && !!succTask.time.actualFinish
          && succTask.time.completion >= 1;
        const succUsesRemainingWindow = explainP6CompletedLateRemainingWindowEligibilityResolved(
          succTask, this.dataDate, this.options.schedulingOptions,
        ).eligible;
        const succIsPhysicalPoint = this.completedPhysicalPoints.has(succTask.id);
        if (succCompletedHistoric && !succUsesRemainingWindow && !succIsPhysicalPoint) continue;
        if (this.progressOverrideIgnoresRelation(task, succTask)) continue;
        if (succTask.isHammock) continue;
        const succCal = this.calendarFor(succTask);
        const lateLagEng = this.relDeps.lagEngine(predCal, succCal);
        if (this.options.schedulingOptions?.startToStartLagFrom === 'actualStart'
          && this.dataDate !== null && this.inProgressStartLag(task, seq, lateLagEng)) continue;
        const lateSeq = this.inProgressStartLagSeq(task, seq, lateLagEng);
        const remainingTask = seq.type === 'START_START'
          ? this.remainingDurationTaskForStartRelation(task, predCal) : task;
        const leveled = this.leveledFinishConstraint(
          seq, task, predCal, earlyDates.get(taskId), succTask, succCal, succResult,
        );
        const constraintDate = leveled?.lf ?? this.relationBound(succTask, () => this.backwardRelationFinish(
          {
            ls: this.shiftByLevelingDelay(succCal, succTask, succResult.ls, -1),
            lf: this.shiftByLevelingDelay(succCal, succTask, succResult.lf, -1),
          }, lateSeq, remainingTask, succTask, predCal, succCal, lateFinish, earlyDates.get(taskId)!.es,
          earlyDates.get(seq.successorId)!,
        ));
        if (!constraintDate) continue;
        if (constraintDate < lateFinish) {
          lateFinish = constraintDate;
          leveledLateStart = leveled?.ls;
          lateFinishSource = 'successorConstraint';
        } else if (constraintDate.getTime() === lateFinish.getTime()) {
          if (leveled && (!leveledLateStart || leveled.ls < leveledLateStart)) leveledLateStart = leveled.ls;
        }
      }

      const successorBound = lateFinish;
      lateFinish = this.applyBackwardBound(task, lateFinish, predCal);
      if (!isElapsedTask(task) && lateFinishSource === 'successorConstraint' && lateFinish.getTime() === successorBound.getTime()) {
        lateFinish = this.lateFinishOnOwnCalendar(predCal, lateFinish);
      }
      if (this.p6ZeroDurationActivityUsesBoundaryPair(task, predCal)) {
        lateFinish = predCal.prevWorkInstant(lateFinish);
      }

      const useP6RemainingProgress = this.options.schedulingOptions?.p6UseRemainingStartForProgress === true
        && task.time.actualStart !== undefined && task.time.completion > 0 && task.time.completion < 1;

      const leveledDeadline = leveledLateStart && lateFinish.getTime() === successorBound.getTime()
        ? leveledLateStart : undefined;
      let boundedDeadline: Date | null = null;
      if (this.usesBoundedPlacement(task, predCal) && !this.hardPinFinish(task, predCal)) {
        boundedDeadline = this.boundedPlacementStartDeadline(task, predCal) ?? lateFinish;
        if (leveledDeadline && leveledDeadline < boundedDeadline) boundedDeadline = leveledDeadline;
      }
      const boundedPlacement = boundedDeadline && this.latestBoundedPlacement(
        task, predCal, boundedDeadline, lateFinish, earlyDates.get(taskId)!.es,
      );
      if (boundedDeadline && !boundedPlacement) {
        this.recordCappedTask(task, predCal);
        continue;
      }
      lateFinish = boundedPlacement?.lf ?? lateFinish;
      const computedLateStart = useP6RemainingProgress
        ? this.subRemainingDuration(predCal, lateFinish, task)
        : boundedPlacement?.ls ?? leveledDeadline
          ?? this.subDuration(predCal, lateFinish, task, earlyDates.get(taskId)?.es ?? null);
      let lateStart = preserveActualDates && task.time.actualStart && task.time.completion < 1
          && this.options.schedulingOptions?.p6UseRemainingStartForProgress !== true
        ? new Date(earlyDates.get(taskId)!.es.getTime())
        : computedLateStart;
      if (this.options.schedulingOptions?.p6FinishMilestoneBoundaryWindow === true
        && isZeroDurationMilestone(task) && task.milestoneKind === 'FINISH') {
        const plannedStart = parseInstant(task.time.scheduleStart);
        const plannedFinish = parseInstant(task.time.scheduleFinish);
        if (plannedFinish < plannedStart && lateFinish.getTime() === plannedFinish.getTime()) {
          lateStart = plannedStart;
        }
      } else if (this.p6ZeroDurationActivityUsesBoundaryPair(task, predCal)) {
        lateStart = predCal.nextWorkInstant(lateFinish);
      }

      this.recordBackwardFloatTrace(taskId, {
        lateFinishSource,
        lateStartSource: useP6RemainingProgress ? 'subRemainingDuration' : 'subDuration',
      });
      results.set(taskId, { ls: lateStart, lf: lateFinish });
    }

    return results;
  }

}
