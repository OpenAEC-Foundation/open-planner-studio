import { calculateSchedule, type ScheduleCalculation, type ScheduleRequest } from '@/engine/scheduler/scheduleCalculation';
import type { AppState } from '../appStoreFactory';
import type { Snapshot } from '../snapshot';
import { documentFields } from '../documentVersion';
import { unchangedSaveFields } from '../ifcSaveInput';
import { solveOptionsFor } from '@/engine/scheduler/solveInput';
import { sameValue } from '@/utils/sameValue';
import type { AppSlice } from '../slices/types';
import { documentContentOf, sameDocumentContent, type DocumentContentRef } from '../documentSaveState';
import { dueCalculation } from '../failedSolveGate';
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
  } catch (error) {
    if (signal.aborted) return;
    if (error instanceof DOMException && error.name === 'TimeoutError') throw error;
    return calculateSchedule(request);
  }
}

function sameScheduleContext(before: Snapshot, next: Snapshot): boolean {
  return next.sequences === before.sequences
    && (next.project === before.project || sameValue(solveOptionsFor(next.project), solveOptionsFor(before.project)))
    && next.resources === before.resources && next.assignments === before.assignments
    && next.calendar === before.calendar && next.calendars === before.calendars
    && next.cpmResult === before.cpmResult && next.scheduleStale === before.scheduleStale
    && next.datesAsRecorded === before.datesAsRecorded && next.recordedDates === before.recordedDates
    && next.recordedRecalcPending === before.recordedRecalcPending
    && next.minuteModelPending === before.minuteModelPending;
}

export function sameScheduleInputs(before: Snapshot, next: Snapshot, allowLabels = false): boolean {
  return sameScheduleContext(before, next)
    && (next.tasks === before.tasks || (allowLabels && resourceLoadInputsUnchanged(before, next)
      && next.tasks.every((task, i) => changesOnlyDateNeutralFields(before.tasks[i], task))));
}

export interface CalculationInterruption {
  document: DocumentContentRef;
  input: Snapshot;
  retry: boolean;
  detail: string;
}

export function interruptedCalculation(state: AppState, id = state.activeDocumentId): CalculationInterruption | undefined {
  const interrupted = state.calculationInterruptions.find(item => item.document.id === id);
  if (!interrupted || !sameDocumentContent(state, interrupted.document)) return;
  const fields = documentFields(state, id);
  if (fields && dueCalculation(fields, state.ui.autoCalcCPM) && sameScheduleInputs(interrupted.input, fields)) return interrupted;
}

export function automaticCalculation(state: AppState) {
  if (state.calculationPending) return 'running';
  const due = dueCalculation(state, state.ui.autoCalcCPM);
  return due && interruptedCalculation(state)?.retry === false ? 'paused' : due;
}

interface PendingCalculation {
  controller: AbortController;
  done: Promise<ScheduleCommit | null>;
  reason: CalculationReason;
}

export interface ScheduleTarget {
  id: string;
  withinEvent: boolean;
  previousHistory?: AppState['historyEvents'];
}

export function interactiveSchedule(
  runtime: StoreRuntime,
  store: Parameters<AppSlice<unknown>>[2],
  requestFor: (before: AppState, report: boolean) => ScheduleRequest,
  apply: (request: ScheduleRequest, calculation: ScheduleCalculation, target: ScheduleTarget) => void,
) {
  const running = new Map<string, PendingCalculation>();
  const pendingFor = (id: string) => {
    const pending = running.get(id);
    return pending && !pending.controller.signal.aborted ? pending : undefined;
  };
  const publishStatus = () => {
    const state = store.getState();
    const calculationPending = !!pendingFor(state.activeDocumentId);
    if (calculationPending !== state.calculationPending) store.setState({ calculationPending });
  };
  const waitForResult = (pending: PendingCalculation, id: string, reason: CalculationReason) => {
    if (reason !== 'save') return pending.done;
    const source = documentFields(store.getState(), id);
    const matches = source && unchangedSaveFields(source);
    return pending.done.then(commit => {
      const current = commit && documentFields(commit.before, id);
      return current && matches?.(current) ? commit : null;
    });
  };
  const join = (id: string, reason: CalculationReason) => {
    const pending = pendingFor(id);
    if (!pending) return;
    if (reason === 'manual' || pending.reason === 'automatic') pending.reason = reason;
    return waitForResult(pending, id, reason);
  };
  const request = (reason: CalculationReason): Promise<ScheduleCommit | null> => {
    const before = store.getState();
    const id = before.activeDocumentId;
    const existing = join(id, reason);
    if (existing) return existing;
    const compute = backgroundSchedule(runtime, before);
    if (!compute) {
      if (reason === 'manual') before.recalculate();
      else before.runCPM({ withinEvent: reason === 'recorded' || reason === 'save' });
      return Promise.resolve({ before, after: store.getState() });
    }

    const content = documentContentOf(before, id);
    const controller = new AbortController();
    const { signal } = controller;
    const job = requestFor(before, reason === 'manual' && !before.ui.autoCalcCPM);
    let accepted: Snapshot = before;
    const valid = (state: AppState) => {
      if (signal.aborted || (content && !sameDocumentContent(state, content))) return false;
      if (pending.reason === 'automatic' && !state.ui.autoCalcCPM) return false;
      if (state.activeDocumentId !== id && pending.reason !== 'manual') return false;
      const next = documentFields(state, id);
      if (!next || !sameScheduleInputs(accepted, next, true)) return false;
      accepted = next;
      return true;
    };
    const unsubscribe = store.subscribe((next, previous) => {
      if (!valid(next)) controller.abort();
      if (next.activeDocumentId !== previous.activeDocumentId) publishStatus();
    });
    const run = async () => {
      try {
        const calculated = await calculateInBackground(compute, job, signal);
        if (!calculated) return null;
        while (!signal.aborted && store.getState().activeDocumentId === id && isAutoCalcHeld()) {
          await waitForEditToFinish(signal);
        }
        const current = store.getState();
        if (!valid(current)) return null;
        unsubscribe();
        running.delete(id);
        const withinEvent = pending.reason === 'recorded' || pending.reason === 'save';
        const previousHistory = current.historyEvents !== before.historyEvents ? before.historyEvents : undefined;
        apply(job, calculated, { id, withinEvent, previousHistory });
        return { before: current, after: store.getState() };
      } finally {
        unsubscribe();
        if (running.get(id) === pending) running.delete(id);
        publishStatus();
      }
    };
    const pending: PendingCalculation = { controller, done: Promise.resolve().then(run), reason };
    running.set(id, pending);
    const result = waitForResult(pending, id, reason);
    publishStatus();
    return result;
  };
  return { request, join };
}
