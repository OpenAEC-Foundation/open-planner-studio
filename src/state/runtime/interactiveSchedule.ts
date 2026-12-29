import { calculateSchedule, type ScheduleCalculation, type ScheduleRequest } from '@/engine/scheduler/scheduleCalculation';
import type { AppState } from '../appStoreFactory';
import type { AppSlice } from '../slices/types';
import { documentContentOf, sameDocumentContent } from '../documentSaveState';
import { isAutoCalcHeld, waitForEditToFinish } from '../editHold';
import { changesOnlyDateNeutralFields } from '../taskDateChanges';
import { resourceLoadInputsUnchanged } from '../resourceLoadReuse';
import type { StoreRuntime } from './storeRuntime';

export interface ScheduleCommit {
  before: AppState;
  after: AppState;
}

export type ScheduleCompute = (request: ScheduleRequest, signal: AbortSignal) => Promise<ScheduleCalculation>;
export type CalculationReason = 'automatic' | 'manual' | 'recorded' | 'save';

export function backgroundSchedule(runtime: StoreRuntime, state: Pick<AppState, 'tasks' | 'sequences' | 'assignments'>): ScheduleCompute | undefined {
  if (state.tasks.length + state.sequences.length + state.assignments.length < 500) return undefined;
  return runtime.scheduleCompute;
}

export async function calculateInBackground(
  compute: ScheduleCompute, request: ScheduleRequest, signal: AbortSignal,
): Promise<ScheduleCalculation | undefined> {
  if (signal.aborted) return;
  try {
    return await compute(request, signal);
  } catch {
    if (!signal.aborted) return calculateSchedule(request);
  }
}

export function sameScheduleInputs(before: AppState, next: AppState, allowLabels = false): boolean {
  return next.activeDocumentId === before.activeDocumentId
    && next.sequences === before.sequences && next.project === before.project
    && next.resources === before.resources && next.assignments === before.assignments
    && next.calendar === before.calendar && next.calendars === before.calendars
    && next.cpmResult === before.cpmResult && next.scheduleStale === before.scheduleStale
    && next.datesAsRecorded === before.datesAsRecorded && next.recordedDates === before.recordedDates
    && next.recordedRecalcPending === before.recordedRecalcPending
    && next.minuteModelPending === before.minuteModelPending
    && (next.tasks === before.tasks || (allowLabels && resourceLoadInputsUnchanged(before, next)
      && next.tasks.every((task, i) => changesOnlyDateNeutralFields(before.tasks[i], task))));
}

export function interactiveSchedule(
  runtime: StoreRuntime,
  store: Parameters<AppSlice<unknown>>[2],
  requestFor: (before: AppState, report: boolean) => ScheduleRequest,
  apply: (request: ScheduleRequest, calculation: ScheduleCalculation, withinEvent?: boolean) => void,
) {
  let pending: { controller: AbortController; done: Promise<ScheduleCommit | null>; reason: CalculationReason; saving: boolean } | undefined;

  const inFlight = () => !!pending && !pending.controller.signal.aborted;
  const request = (reason: CalculationReason): Promise<ScheduleCommit | null> => {
    const before = store.getState();
    const compute = backgroundSchedule(runtime, before);
    if (!compute) {
      if (reason === 'manual') before.recalculate();
      else before.runCPM({ withinEvent: reason === 'recorded' || reason === 'save' });
      return Promise.resolve({ before, after: store.getState() });
    }

    if (pending && inFlight()) {
      if (reason === 'save') pending.saving = true;
      if (pending.reason === 'automatic' && reason !== 'automatic') pending.reason = reason;
      return pending.done;
    }

    const content = documentContentOf(before, before.activeDocumentId);
    const controller = new AbortController();
    const { signal } = controller;
    const job = requestFor(before, reason === 'manual' && !before.ui.autoCalcCPM);
    let accepted = before;
    const valid = (next: AppState) => sameScheduleInputs(accepted, next, !pending?.saving)
      && (!content || sameDocumentContent(next, content)) && (pending?.reason !== 'automatic' || next.ui.autoCalcCPM);
    const unsubscribe = store.subscribe(next => {
      if (!valid(next)) controller.abort();
      else accepted = next;
    });
    const run = async () => {
      try {
        const calculated = await calculateInBackground(compute, job, signal);
        if (!calculated) return null;
        while (!signal.aborted && isAutoCalcHeld()) await waitForEditToFinish(signal);
        const current = store.getState();
        if (signal.aborted || !valid(current)) return null;
        const applying = pending?.reason;
        unsubscribe();
        pending = undefined;
        apply(job, calculated, applying === 'recorded' || applying === 'save');
        return { before: current, after: store.getState() };
      } finally {
        unsubscribe();
        if (pending?.controller === controller) pending = undefined;
        if (!pending) store.setState({ calculationPending: false });
      }
    };
    const done = Promise.resolve().then(run);
    pending = { controller, done, reason, saving: reason === 'save' };
    store.setState({ calculationPending: true });
    return done;
  };
  return { request, inFlight };
}
