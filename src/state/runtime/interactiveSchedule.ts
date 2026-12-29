import { calculateSchedule, type ScheduleCalculation, type ScheduleRequest } from '@/engine/scheduler/scheduleCalculation';
import type { AppState } from '../appStoreFactory';
import type { AppSlice } from '../slices/types';
import { documentContentOf, sameDocumentContent } from '../documentSaveState';
import { isAutoCalcHeld, waitForEditToFinish } from '../editHold';
import type { StoreRuntime } from './storeRuntime';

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

export function sameScheduleInputs(before: AppState, next: AppState): boolean {
  return next.activeDocumentId === before.activeDocumentId && next.tasks === before.tasks
    && next.sequences === before.sequences && next.project === before.project
    && next.resources === before.resources && next.assignments === before.assignments
    && next.calendar === before.calendar && next.calendars === before.calendars
    && next.cpmResult === before.cpmResult && next.scheduleStale === before.scheduleStale
    && next.datesAsRecorded === before.datesAsRecorded && next.recordedDates === before.recordedDates
    && next.minuteModelPending === before.minuteModelPending;
}

export function interactiveSchedule(
  runtime: StoreRuntime,
  store: Parameters<AppSlice<unknown>>[2],
  requestFor: (before: AppState, report: boolean) => ScheduleRequest,
  apply: (request: ScheduleRequest, calculation: ScheduleCalculation, withinEvent?: boolean) => void,
): (reason: CalculationReason) => Promise<boolean> {
  let pending: { controller: AbortController; done: Promise<boolean>; reason: CalculationReason } | undefined;

  return (reason) => {
    const before = store.getState();
    const compute = backgroundSchedule(runtime, before);
    if (!compute) {
      if (reason === 'manual') before.recalculate();
      else before.runCPM({ withinEvent: reason === 'recorded' || reason === 'save' });
      return Promise.resolve(true);
    }

    if (pending && !pending.controller.signal.aborted) {
      if (pending.reason === 'automatic' && reason !== 'automatic') pending.reason = reason;
      return pending.done;
    }

    const content = documentContentOf(before, before.activeDocumentId);
    const controller = new AbortController();
    const { signal } = controller;
    const request = requestFor(before, reason === 'manual' && !before.ui.autoCalcCPM);
    const valid = (next: AppState) => sameScheduleInputs(before, next) && (!content || sameDocumentContent(next, content))
      && (pending?.reason !== 'automatic' || next.ui.autoCalcCPM);
    const unsubscribe = store.subscribe(next => {
      if (!valid(next)) controller.abort();
    });
    const run = async () => {
      try {
        const calculated = await calculateInBackground(compute, request, signal);
        if (!calculated) return false;
        while (!signal.aborted && isAutoCalcHeld()) await waitForEditToFinish(signal);
        if (signal.aborted || !valid(store.getState())) return false;
        const applying = pending?.reason;
        unsubscribe();
        pending = undefined;
        apply(request, calculated, applying === 'recorded' || applying === 'save');
        return true;
      } finally {
        unsubscribe();
        if (pending?.controller === controller) pending = undefined;
        if (!pending) store.setState({ calculationPending: false });
      }
    };
    const done = Promise.resolve().then(run);
    pending = { controller, done, reason };
    store.setState({ calculationPending: true });
    return done;
  };
}
