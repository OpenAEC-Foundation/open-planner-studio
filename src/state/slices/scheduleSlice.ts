import { castDraft, freeze } from 'immer';
import { replaceTasks } from '../collectionFields';
import { markDocumentUnsaved } from '../documentEdited';
import { capturePayload } from '../documentContract';
import { minuteModelTransition, minuteModelNotice, recordMinuteModelTransition } from '../minuteModelTransition';
import type { CPMResult } from '@/engine/scheduler/CPMSolver';
import type { RecordedDatesState } from '@/engine/scheduler/recordedDates';
import { rememberProgressPlan } from '@/engine/scheduler/solveProject';
import { calculateSchedule, type ScheduleCalculation, type ScheduleRequest } from '@/engine/scheduler/scheduleCalculation';
import { interactiveSchedule, type CalculationReason } from '../runtime/interactiveSchedule';
import type { AppState } from '../appStore';
import { solveInputFor, solveOptionsFor } from '@/engine/scheduler/solveInput';
import { expandSummaryRelations, leafTasksForSolve } from '@/engine/scheduler/expandSummaryRelations';
import { computeReliableResourceLoad, type ResourceLoadResult } from '@/engine/scheduler/ResourceLoad';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import {
  levelResources as computeLeveling,
  type LevelingInput,
  type LevelingOptions,
  type LevelingResult,
} from '@/engine/scheduler/ResourceLeveler';
import { markScheduleStale } from '../transaction';
import { keptLevelingResult } from '../levelingResultMemo';
import { restoreSnapshot, createSnapshot } from '../snapshot';
import {
  canUndoScheduleShift, clearScheduleShift, dismissScheduleShiftNotification, previousSolveBasis,
  scheduleShiftNotice, type ScheduleShift,
} from '../scheduleShift';
import { setShowScheduleShiftPanel } from '../uiFields';
import { scheduleFailedNotice } from '../scheduleErrorNotice';
import { HOST_EVENTS } from '@/services/extensionEvents';
import { notifyLevelingDelayRounded } from '../timephasedLossNotice';
import { clearLevelingOutput, hasLevelingOutput, writeLevelingResult } from '@/utils/taskDefaults';
import type { AppSliceFactory } from './types';
import { recordById } from '@/utils/collections';

export interface ScheduleSlice {
  cpmResult: CPMResult | null;
  resourceLoadResult: ResourceLoadResult | null;
  scheduleStale: boolean;
  recordedDates: RecordedDatesState | null;
  datesAsRecorded: boolean;
  minuteModelPending: boolean;
  scheduleShift: ScheduleShift | null;
  runCPM: (options?: { withinEvent?: boolean; traceDateDrivers?: boolean }) => void;
  recalculate: () => void;
  requestCalculation: (reason: CalculationReason) => Promise<boolean>;
  calculationPending: boolean;
  undoScheduleShift: () => void;
  recomputeResourceLoad: () => void;
  levelResources: (options: LevelingOptions) => LevelingResult;
  levelingInput: (options: LevelingOptions) => LevelingInput | null;
  applyLeveling: (
    write: Pick<LevelingResult, 'delays' | 'gaps' | 'delayMinutes'>,
    opts?: { scopeTaskIds?: string[] },
  ) => void;
  clearLeveling: () => void;
}

type CalculationActions = Pick<ScheduleSlice, 'runCPM' | 'recalculate' | 'requestCalculation' | 'calculationPending'>;

function requestFor(before: AppState, report: boolean, trace = report): ScheduleRequest {
  const { project, tasks, sequences, calendar, calendars, resources, assignments } = before;
  return {
    input: { ...solveInputFor(project, tasks, sequences, calendar, calendars), traceDateDrivers: trace },
    resources, assignments,
    shift: report ? {
      basis: previousSolveBasis(before),
      previousProjectEnd: before.cpmResult && !before.cpmResult.error ? before.cpmResult.projectEnd : undefined,
    } : undefined,
  };
}

const calculationActions: AppSliceFactory<CalculationActions> = runtime => (set, get, store) => {
  const apply = (request: ScheduleRequest, calculation: ScheduleCalculation, withinEvent?: boolean) => {
    const before = get();
    const { result, changes, resourceLoad, report } = calculation;
    const tasks = changes.length ? before.tasks.slice() : before.tasks;
    for (const { index, time, status } of changes) tasks[index] = { ...before.tasks[index], time, status };
    rememberProgressPlan(result, request.input);
    freeze(tasks, true);
    freeze(result, true);
    freeze(resourceLoad, true);

    const computed = { ...capturePayload(before), tasks, cpmResult: result, resourceLoadResult: resourceLoad,
      scheduleStale: false, datesAsRecorded: false, recordedDates: null };
    const conversion = minuteModelTransition(capturePayload(before), computed);
    const ownConversionEvent = conversion.shifted.length > 0 && !withinEvent;
    set((s) => {
      const refreshPreviousEventAfter = !ownConversionEvent && s.scheduleStale && !s.datesAsRecorded;
      let openedHistory = false;
      if (s.datesAsRecorded && !ownConversionEvent) {
        runtime.beginUndoable(s);
        openedHistory = true;
        s.datesAsRecorded = false;
        s.recordedDates = null;
      }
      s.scheduleStale = false;
      if (result.error) {
        s.cpmResult = result;
        s.resourceLoadResult = null;
        markScheduleStale(s);
        if (openedHistory) runtime.finishUndoable(s, { nonEdit: true });
        else if (refreshPreviousEventAfter) runtime.refreshLatestDocumentDataHistoryAfter(s);
        return;
      }

      replaceTasks(s, tasks);
      s.cpmResult = result;
      s.minuteModelPending = conversion.after.minuteModelPending;
      s.datesAsRecorded = false;
      s.recordedDates = null;
      if (conversion.shifted.length > 0) markDocumentUnsaved(s);
      s.resourceLoadResult = resourceLoad;
      if (ownConversionEvent) recordMinuteModelTransition(s, conversion);
      else if (openedHistory) runtime.finishUndoable(s, { nonEdit: true });
      else if (refreshPreviousEventAfter) runtime.refreshLatestDocumentDataHistoryAfter(s);
    });
    const conversionNotice = minuteModelNotice(conversion);
    if (conversionNotice) get().notify(conversionNotice);

    get().recomputeViewRows();

    const failed = scheduleFailedNotice(get().cpmResult);
    if (failed) get().notify(failed);

    const cpm = get().cpmResult;
    runtime.emitHostEvent(HOST_EVENTS.scheduleCalculated, {
      hasError: !!cpm?.error,
      error: cpm?.error ?? null,
      criticalTasks: get().tasks.filter((t) => t.time.isCritical).length,
    });

    if (!request.shift) return;
    const after = get();
    if (!report) {
      set((s) => {
        clearScheduleShift(s);
        dismissScheduleShiftNotification(s);
      });
      return;
    }
    if (report.tasks.length === 0 && !before.scheduleStale && !before.datesAsRecorded) return;
    const historyEventId = after.historyEvents.find(event => event.sequence === before.nextHistorySequence)?.id ?? null;
    set((s) => {
      s.scheduleShift = {
        documentId: s.activeDocumentId,
        report,
        before: castDraft(createSnapshot(before)),
        beforeResourceLoad: before.resourceLoadResult,
        after: castDraft(createSnapshot(after)),
        historyEventId,
        refreshedHistoryEvent: historyEventId === null && before.scheduleStale && !before.datesAsRecorded,
      };
      if (report.tasks.length === 0) dismissScheduleShiftNotification(s);
    });
    if (report.tasks.length > 0) get().notify(scheduleShiftNotice(report));

  };

  const runNow = (request: ScheduleRequest, withinEvent?: boolean) => apply(request, calculateSchedule(request), withinEvent);

  return {
    runCPM: options => runNow(requestFor(get(), false, options?.traceDateDrivers), options?.withinEvent),
    recalculate: () => runNow(requestFor(get(), !get().ui.autoCalcCPM)),
    calculationPending: false,
    requestCalculation: interactiveSchedule(runtime, store, requestFor, apply),
  };
};

export const createScheduleSlice: AppSliceFactory<ScheduleSlice> = (runtime) => (set, get, store) => ({
  cpmResult: null,
  resourceLoadResult: null,
  scheduleStale: false,
  recordedDates: null,
  datesAsRecorded: false,
  minuteModelPending: false,
  scheduleShift: null,

  recomputeResourceLoad: () => {
    const s = get();
    const result = computeReliableResourceLoad(
      s.cpmResult, s.resources, s.assignments, s.tasks, s.calendar, s.calendars, effectiveSchedulingOptions(s.project), s.project.statusDate,
    );
    set((st) => { st.resourceLoadResult = result; });
  },

  ...calculationActions(runtime)(set, get, store),

  undoScheduleShift: () => {
    const current = get();
    const shift = current.scheduleShift;
    if (!shift || !canUndoScheduleShift(current)) return;
    if (shift.historyEventId !== null) current.undoHistoryEvent(shift.historyEventId);
    else {
      set((s) => {
        restoreSnapshot(s, shift.before, { clearImportPristine: false });
        s.resourceLoadResult = shift.beforeResourceLoad;
        markScheduleStale(s);
        if (shift.refreshedHistoryEvent) runtime.refreshLatestDocumentDataHistoryAfter(s);
      });
    }
    set((s) => {
      clearScheduleShift(s);
      setShowScheduleShiftPanel(s, false);
      dismissScheduleShiftNotification(s);
    });
    get().recomputeViewRows();
  },

  levelingInput: (options) => {
    const s = get();
    const cpm = s.cpmResult;
    if (!cpm || cpm.error) return null;
    const leafTasks = leafTasksForSolve(s.tasks);
    const { sequences: expandedSequences } = expandSummaryRelations(s.tasks, s.sequences);
    return [
      leafTasks, expandedSequences, s.resources, s.assignments, s.calendar, s.calendars, cpm, options,
      solveOptionsFor(s.project),
    ];
  },

  levelResources: (options) => {
    const kept = keptLevelingResult(get(), options);
    if (kept) return kept;
    const input = get().levelingInput(options);
    if (!input) {
      const end = get().cpmResult?.projectEnd ?? '';
      return {
        delays: recordById(), unresolved: recordById(), unresolvedReasons: recordById(), shifts: recordById(),
        projectEndBefore: end, projectEndAfter: end, gaps: recordById(),
      };
    }
    return computeLeveling(...input);
  },

  applyLeveling: (write, opts) => {
    let roundedCount = 0;
    runtime.mutate(set, (s) => {
      roundedCount = writeLevelingResult(s.tasks, write, opts?.scopeTaskIds);
    }, { stale: true });
    if (roundedCount > 0) {
      notifyLevelingDelayRounded(get().notify, get().activeDocumentId, roundedCount);
    }
    get().runCPM({ withinEvent: true });
  },

  clearLeveling: () => {
    let changed = false;
    let roundedCount = 0;
    runtime.mutate(set, (s) => {
      if (!s.tasks.some(hasLevelingOutput)) return false;
      for (const task of s.tasks) {
        if (clearLevelingOutput(task)) roundedCount++;
      }
      changed = true;
    }, { stale: true });
    if (roundedCount > 0) {
      notifyLevelingDelayRounded(get().notify, get().activeDocumentId, roundedCount);
    }
    if (changed) get().runCPM({ withinEvent: true });
  },
});
