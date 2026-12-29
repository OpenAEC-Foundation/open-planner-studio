import { freeze } from 'immer';
import { replaceTasks } from '../collectionFields';
import { markDocumentUnsaved } from '../documentEdited';
import { capturePayload, replaceDocumentPayload, type DocumentPayload } from '../documentContract';
import { documentContentOf, sameDocumentContent } from '../documentSaveState';
import { errorText } from '@/utils/errors';
import { documentFields } from '../documentVersion';
import { dueCalculation, rememberFailedSolve } from '../failedSolveGate';
import { minuteModelTransition, minuteModelNotice, recordMinuteModelTransition } from '../minuteModelTransition';
import type { CPMResult } from '@/engine/scheduler/CPMSolver';
import type { RecordedDatesState } from '@/engine/scheduler/recordedDates';
import { rememberProgressPlan } from '@/engine/scheduler/solveProject';
import { calculateSchedule, type ScheduleCalculation, type ScheduleRequest } from '@/engine/scheduler/scheduleCalculation';
import type { StoreRuntime } from '../runtime/storeRuntime';
import { appendAdoptedHistory, recordSessionHistoryDeltas, rewriteDocumentHistorySnapshots, touchesDocument } from '../sessionHistory';
import { originalAppState } from '../immerDraft';
import {
  backgroundSchedule, calculateInBackground, interactiveSchedule, sameScheduleInputs,
  interruptedCalculation, type CalculationInterruption, type CalculationReason, type ScheduleCommit, type ScheduleTarget,
} from '../runtime/interactiveSchedule';
import type { AppState } from '../appStore';
import { solveInputFor, solveOptionsFor } from '@/engine/scheduler/solveInput';
import { expandSummaryRelations, leafTasksForSolve } from '@/engine/scheduler/expandSummaryRelations';
import type { ResourceLoadResult } from '@/engine/scheduler/ResourceLoad';
import { currentResourceLoad, rememberResourceLoad, resourceLoadOf } from '../resourceLoadReuse';
import {
  levelResources as computeLeveling,
  type LevelingInput,
  type LevelingOptions,
  type LevelingResult,
} from '@/engine/scheduler/ResourceLeveler';
import { markScheduleStale } from '../transaction';
import { keptLevelingResult } from '../levelingResultMemo';
import { restoreSnapshot, createSnapshot, snapshotOfPayload, type Snapshot } from '../snapshot';
import {
  canUndoScheduleShift, clearScheduleShift, dismissScheduleShiftNotification, previousSolveBasis,
  scheduleShiftNotice, setDocumentShift, type ScheduleShift,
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
  recordedRecalcPending: boolean;
  recordedDates: RecordedDatesState | null;
  datesAsRecorded: boolean;
  minuteModelPending: boolean;
  scheduleShift: ScheduleShift | null;
  runCPM: (options?: { withinEvent?: boolean; traceDateDrivers?: boolean }) => void;
  recalculate: () => void;
  requestCalculation: (reason: CalculationReason) => Promise<boolean>;
  settleScheduleForSave: (documentId: string, signal?: AbortSignal, mode?: 'pending' | 'automatic') => Promise<ScheduleCommit | null> | undefined;
  calculationPending: boolean;
  calculationInterruptions: CalculationInterruption[];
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

type CalculationActions = Pick<ScheduleSlice, 'runCPM' | 'recalculate' | 'requestCalculation' | 'calculationPending' | 'calculationInterruptions' | 'settleScheduleForSave'>;

function requestFor(before: AppState, report: boolean, trace = report): ScheduleRequest {
  const { project, tasks, sequences, calendar, calendars, resources, assignments } = before;
  return {
    input: { ...solveInputFor(project, tasks, sequences, calendar, calendars), traceDateDrivers: trace },
    resources, assignments, currentLoad: currentResourceLoad(before),
    shift: report ? {
      basis: previousSolveBasis(before),
      previousProjectEnd: before.cpmResult && !before.cpmResult.error ? before.cpmResult.projectEnd : undefined,
    } : undefined,
  };
}

function calculatedPayload(before: DocumentPayload, request: ScheduleRequest, calculation: ScheduleCalculation) {
  const { result, changes, resourceLoad } = calculation;
  const tasks = changes.length ? before.tasks.slice() : before.tasks;
  for (const { index, time, status } of changes) tasks[index] = { ...before.tasks[index], time, status };
  rememberProgressPlan(result, request.input);
  freeze(tasks, true);
  freeze(result, true);
  freeze(resourceLoad, true);

  const computed = { ...before, tasks, cpmResult: result, resourceLoadResult: resourceLoad,
    scheduleStale: !!result.error, recordedRecalcPending: false, datesAsRecorded: false, recordedDates: null };
  rememberFailedSolve(computed);
  rememberResourceLoad(resourceLoad, computed);
  return minuteModelTransition(before, computed);
}

function rebaseSchedule(from: Snapshot, after: Snapshot) {
  const calculated = new Map([[from.tasks, after.tasks]]);
  return (previous: Snapshot): Snapshot => {
    if (!sameScheduleInputs(from, previous, true)) return previous;
    let tasks = calculated.get(previous.tasks);
    if (!tasks) {
      tasks = from.tasks === after.tasks ? previous.tasks : after.tasks.map((updated, index) => {
        const prior = from.tasks[index], own = previous.tasks[index];
        if (own === prior) return updated;
        return prior === updated ? own : { ...own, time: updated.time, status: updated.status };
      });
      freeze(tasks, true);
      calculated.set(previous.tasks, tasks);
    }
    return { ...previous, tasks, cpmResult: after.cpmResult, scheduleStale: after.scheduleStale,
      datesAsRecorded: after.datesAsRecorded, recordedDates: after.recordedDates,
      minuteModelPending: after.minuteModelPending, recordedRecalcPending: after.recordedRecalcPending };
  };
}

function interveningSnapshots(state: AppState, documentId: string, previous: AppState['historyEvents']) {
  const unchanged = new Set(previous);
  const snapshots = new Set<Snapshot>();
  let anchor: Snapshot | undefined;
  let sequence = -1;
  for (const event of (originalAppState(state) ?? state).historyEvents) {
    for (const delta of event.deltas) {
      if (delta.kind !== 'document-data' || delta.documentId !== documentId) continue;
      if (!unchanged.has(event)) {
        snapshots.add(delta.before);
        snapshots.add(delta.after);
      } else if (event.state === 'applied' && event.sequence > sequence) {
        sequence = event.sequence;
        anchor = delta.after;
      }
    }
  }
  if (anchor && snapshots.size) snapshots.add(anchor);
  return snapshots;
}

function refreshScheduleHistory(
  state: AppState, runtime: StoreRuntime, target: ScheduleTarget, from: DocumentPayload, after: DocumentPayload,
) {
  const changed = target.previousHistory && interveningSnapshots(state, target.id, target.previousHistory);
  const rebase = rebaseSchedule(from, after);
  runtime.refreshLatestDocumentDataHistoryAfter(state, target.id, snapshotOfPayload(after),
    changed?.size ? snapshot => changed.has(snapshot) ? rebase(snapshot) : snapshot : undefined);
}

function preserveInterveningRedo(
  state: AppState, target: ScheduleTarget, from: DocumentPayload, after: DocumentPayload,
) {
  const { id, previousHistory } = target;
  if (!previousHistory) return;
  const before = originalAppState(state);
  if (!before || before.nextHistorySequence === state.nextHistorySequence) return;
  const previouslyUndone = new Set(previousHistory.filter(e => e.state === 'undone').map(e => e.id));
  const undone = before.historyEvents.filter(event =>
    event.state === 'undone' && !previouslyUndone.has(event.id) && touchesDocument(event, id));
  if (!undone.length) return;
  appendAdoptedHistory(state, rewriteDocumentHistorySnapshots(undone, id, rebaseSchedule(from, after)));
}

function shiftFor(
  target: ScheduleTarget, report: ScheduleShift['report'], before: Snapshot, beforeResourceLoad: ResourceLoadResult | null,
  after: Snapshot, historyEventId: string | null,
): ScheduleShift {
  return {
    documentId: target.id, report, before, beforeResourceLoad, after, historyEventId,
    historyUpdate: historyEventId === null && before.scheduleStale && !before.datesAsRecorded
      ? target.previousHistory ? 'concurrent' : 'latest' : null,
  };
}

const calculationActions: AppSliceFactory<CalculationActions> = runtime => (set, get, store) => {
  const applySleeping = (payload: DocumentPayload, request: ScheduleRequest, calculation: ScheduleCalculation, target: ScheduleTarget) => {
    const { id } = target;
    const conversion = calculatedPayload(payload, request, calculation);
    const sequence = get().nextHistorySequence;
    set(s => {
      replaceDocumentPayload(s, id, conversion.after);
      if (conversion.shifted.length) recordMinuteModelTransition(s, conversion, id);
      else if (payload.datesAsRecorded) {
        recordSessionHistoryDeltas(s, 'Wijziging', [{
          kind: 'document-data', documentId: id, before: snapshotOfPayload(payload),
          after: snapshotOfPayload(conversion.after), nonEdit: true,
        }]);
      } else if (payload.scheduleStale) {
        refreshScheduleHistory(s, runtime, target, payload, conversion.after);
      }
      preserveInterveningRedo(s, target, payload, conversion.after);
      if (request.shift && calculation.report?.tasks.length) {
        const eventId = s.historyEvents.find(event => event.sequence === sequence)?.id ?? null;
        setDocumentShift(s, id, shiftFor(target, calculation.report, snapshotOfPayload(payload),
          payload.resourceLoadResult, snapshotOfPayload(conversion.after), eventId));
      } else {
        setDocumentShift(s, id, null);
      }
    });
    runtime.advanceWaitingSaves?.(id, payload, conversion.after);
    const notice = minuteModelNotice(conversion) ?? scheduleFailedNotice(calculation.result);
    if (notice) get().notify(notice);
    return conversion.after;
  };

  const apply = (request: ScheduleRequest, calculation: ScheduleCalculation, target: ScheduleTarget) => {
    const before = get();
    if (target.id !== before.activeDocumentId) {
      const sleeping = before.documents.find(d => d.id === target.id)?.payload;
      if (sleeping) applySleeping(sleeping, request, calculation, target);
      return;
    }
    const { withinEvent } = target;
    const payload = capturePayload(before);
    const { result, resourceLoad, report } = calculation;
    const conversion = calculatedPayload(payload, request, calculation);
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
      s.recordedRecalcPending = false;
      if (result.error) {
        s.cpmResult = result;
        s.resourceLoadResult = null;
        markScheduleStale(s);
      } else {
        replaceTasks(s, conversion.after.tasks);
        s.cpmResult = result;
        s.minuteModelPending = conversion.after.minuteModelPending;
        s.datesAsRecorded = false;
        s.recordedDates = null;
        if (conversion.shifted.length > 0) markDocumentUnsaved(s);
        s.resourceLoadResult = resourceLoad;
      }
      if (ownConversionEvent) recordMinuteModelTransition(s, conversion);
      else if (openedHistory) runtime.finishUndoable(s, { nonEdit: true });
      else if (refreshPreviousEventAfter) refreshScheduleHistory(s, runtime, target, payload, conversion.after);
      preserveInterveningRedo(s, target, payload, conversion.after);
    });
    runtime.advanceWaitingSaves?.(target.id, payload, conversion.after);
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
      setDocumentShift(s, target.id, shiftFor(target, report, createSnapshot(before), before.resourceLoadResult,
        createSnapshot(after), historyEventId));
      if (report.tasks.length === 0) dismissScheduleShiftNotification(s);
    });
    if (report.tasks.length > 0) get().notify(scheduleShiftNotice(report));

  };

  const runNow = (request: ScheduleRequest, withinEvent?: boolean) => apply(request, calculateSchedule(request), {
    id: get().activeDocumentId, withinEvent: !!withinEvent,
  });

  const active = interactiveSchedule(runtime, store, requestFor, apply);

  const recordInterruption = (before: AppState, id: string, error: unknown) => {
    const live = get();
    const document = documentContentOf(before, id);
    const previous = documentFields(before, id);
    const current = documentFields(live, id);
    if (!document || !sameDocumentContent(live, document) || !previous || !current
      || !sameScheduleInputs(previous, current) || !dueCalculation(current, live.ui.autoCalcCPM)) return;
    const retry = error instanceof DOMException && error.name === 'TimeoutError' && !interruptedCalculation(live, id);
    const input = 'activeDocumentId' in current ? createSnapshot(current) : snapshotOfPayload(current);
    set({ calculationInterruptions: [
      ...live.calculationInterruptions.filter(entry => entry.document.id !== id),
      { document, input, retry, detail: errorText(error) },
    ] });
  };

  const settleSleeping = async (id: string, payload: DocumentPayload, signal?: AbortSignal): Promise<ScheduleCommit | null> => {
    const state = get();
    const document = documentContentOf(state, id);
    if (!document || signal?.aborted) return null;
    const valid = (next: AppState) => sameDocumentContent(next, document)
      && next.documents.find(d => d.id === id)?.payload === payload;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    const unsubscribe = store.subscribe(next => { if (!valid(next)) abort(); });
    try {
      const request = requestFor({ ...state, ...payload, activeDocumentId: id }, false);
      const compute = backgroundSchedule(runtime, payload);
      const calculated = compute ? await calculateInBackground(compute, request, controller.signal) : calculateSchedule(request);
      if (!calculated || controller.signal.aborted || !valid(get())) return null;
      unsubscribe();
      const committed = applySleeping(payload, request, calculated, { id, withinEvent: true });
      const after = get();
      return after.documents.find(d => d.id === id)?.payload === committed ? { before: state, after } : null;
    } finally {
      signal?.removeEventListener('abort', abort);
      unsubscribe();
    }
  };

  return {
    runCPM: options => runNow(requestFor(get(), false, options?.traceDateDrivers), options?.withinEvent),
    recalculate: () => runNow(requestFor(get(), !get().ui.autoCalcCPM)),
    calculationPending: false,
    calculationInterruptions: [],
    requestCalculation: async reason => {
      const state = get();
      try {
        return !!await active.request(reason);
      } catch (error) {
        if (reason !== 'automatic' && reason !== 'recorded') throw error;
        recordInterruption(state, state.activeDocumentId, error);
        return false;
      }
    },
    settleScheduleForSave: (id, signal, mode) => {
      const state = get();
      if (signal?.aborted) return Promise.resolve(null);
      const running = active.join(id, 'save');
      if (running || mode === 'pending') return running;
      if (id === state.activeDocumentId) {
        if (dueCalculation(state, state.ui.autoCalcCPM)) return active.request('save');
      } else {
        const payload = state.documents.find(d => d.id === id)?.payload;
        if (payload && dueCalculation(payload, state.ui.autoCalcCPM)) {
          const calculation = settleSleeping(id, payload, signal);
          return mode !== 'automatic' ? calculation : calculation.catch(error => {
            if (!signal?.aborted) recordInterruption(state, id, error);
            return null;
          });
        }
      }
    },
  };
};

export const createScheduleSlice: AppSliceFactory<ScheduleSlice> = (runtime) => (set, get, store) => ({
  cpmResult: null,
  resourceLoadResult: null,
  scheduleStale: false,
  recordedRecalcPending: false,
  recordedDates: null,
  datesAsRecorded: false,
  minuteModelPending: false,
  scheduleShift: null,

  recomputeResourceLoad: () => {
    const s = get();
    const result = resourceLoadOf(s, s.resourceLoadResult);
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
        s.recordedRecalcPending = false;
        markScheduleStale(s);
        if (shift.historyUpdate) {
          const rebase = shift.historyUpdate === 'concurrent'
            ? rebaseSchedule(shift.after, { ...shift.before, recordedRecalcPending: false }) : undefined;
          runtime.refreshLatestDocumentDataHistoryAfter(s, shift.documentId, undefined, rebase);
        }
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
