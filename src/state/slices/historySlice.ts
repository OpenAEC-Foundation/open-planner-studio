import { companyManagesStyle, syncCompanyStyle } from '../projectCompanyBinding';
import { restoreFinishSeed } from '../documentSaveState';
import { restoreSnapshot } from '../snapshot';
import {
  isSessionHistoryEventApplicable,
  materializeHistoryEventTargets,
  recordSessionHistoryDeltas,
  selectRedoHistoryEvent,
  selectUndoHistoryEvent,
  type DocumentDataHistoryDelta,
  type SessionHistoryDelta,
  type SessionHistoryEvent,
} from '../sessionHistory';
import { saveTaskGridPreferences } from '@/utils/settingsStore';
import { persistedTaskGridPreferences } from './taskGridSlice';
import type { AppState } from '../appStore';
import type { StoreRuntime } from '../runtime/storeRuntime';
import type { AppSlice, AppSliceFactory } from './types';
import { overlaysToUi, setTaskGridSurface } from '../layoutView';
import { applyDerivedResults, setViewRows } from '../viewRows';
import { applyViewPatch } from '../viewArrangement';
import { applyUiPatch } from '../uiFields';
import { persistOverlays } from '../overlaySettings';
import { clearRefusals, refusalNotice } from '@/state/refusalNotice';
import { notifyForeignLinksDropped } from '../foreignLinksNotice';

export interface HistorySessionMark {
  sequence: number;
  sessionKey: string;
}

export interface HistorySlice {
  historyEvents: SessionHistoryEvent[];
  nextHistorySequence: number;
  recordSessionHistoryEvent: (label: string, deltas: readonly SessionHistoryDelta[]) => void;
  undo: () => void;
  undoHistoryEvent: (eventId: string) => void;
  redo: () => void;
  historyMark: () => HistorySessionMark;
  revertHistorySince: (mark: HistorySessionMark) => void;
  rollbackHistorySince: (mark: HistorySessionMark) => void;
  squashHistorySince: (mark: HistorySessionMark, label: string) => void;
  endHistorySession: (mark: HistorySessionMark) => void;
}

function isActiveDocumentDataEvent(event: SessionHistoryEvent, documentId: string): boolean {
  return event.deltas.every(delta => delta.kind === 'document-data' && delta.documentId === documentId);
}

function isSessionEvent(event: SessionHistoryEvent, mark: HistorySessionMark, documentId: string): boolean {
  return event.sequence >= mark.sequence
    && event.sessionKey === mark.sessionKey
    && isActiveDocumentDataEvent(event, documentId);
}

function withoutSessionKey(event: SessionHistoryEvent): SessionHistoryEvent {
  const { sessionKey: _sessionKey, ...rest } = event;
  return rest;
}

function endSessionKeys(events: readonly SessionHistoryEvent[], key?: string): SessionHistoryEvent[] | null {
  if (!events.some(event => event.sessionKey !== undefined && (key === undefined || event.sessionKey === key))) return null;
  return events.map(event => (event.sessionKey !== undefined && (key === undefined || event.sessionKey === key)
    ? withoutSessionKey(event) : event));
}

function persistGridWhenNeeded(state: Readonly<AppState>, event: SessionHistoryEvent): void {
  if (event.deltas.some(delta => delta.kind === 'grid-preference')) {
    void saveTaskGridPreferences(persistedTaskGridPreferences(state));
  }
}

function applyHistoryEvent(
  runtime: StoreRuntime,
  set: Parameters<AppSlice<HistorySlice>>[0],
  get: Parameters<AppSlice<HistorySlice>>[1],
  direction: 'undo' | 'redo',
  eventId?: string,
): SessionHistoryEvent | null {
  runtime.resetUndoCoalescing();
  const current = get();
  const event = eventId !== undefined
    ? current.historyEvents.find(item => item.id === eventId && item.state === 'applied'
        && isSessionHistoryEventApplicable(item, current.activeDocumentId)) ?? null
    : direction === 'undo'
      ? selectUndoHistoryEvent(current.historyEvents, current.activeDocumentId)
      : selectRedoHistoryEvent(current.historyEvents, current.activeDocumentId);
  if (!event) return null;

  const side = direction === 'undo' ? 'before' : 'after';
  const targets = materializeHistoryEventTargets(current, event, side);
  let applied = false;
  set((state) => {
    const stored = state.historyEvents.find(item => item.id === event.id);
    if (!stored || stored.state !== (direction === 'undo' ? 'applied' : 'undone')) return;
    applied = true;
    clearRefusals(state.ui);

    for (const target of targets) {
      if (target.kind === 'document-data') {
        const managedCompany = target.brandingChanged ? undefined : state.companies.find(c =>
          c.id === state.project.companyId && companyManagesStyle(state.project, c));
        restoreSnapshot(state, target.snapshot, { clearImportPristine: target.clearImportPristine });

        const company = state.companies.find(c => c.id === state.project.companyId);
        if (company) syncCompanyStyle(state, company, company.id === managedCompany?.id ? null : company);
        if (target.finishSeed !== undefined) restoreFinishSeed(state, target.documentId, target.finishSeed);
        applyDerivedResults(state, target, { copyViewRows: false });
      } else if (target.kind === 'document-view') {
        applyViewPatch(state, target.view);
        if (target.overlays) applyUiPatch(state, overlaysToUi(target.overlays));
        setViewRows(state, target.viewRows, false);
      } else {
        setTaskGridSurface(state, target.surface, {
          columns: target.preferences.columns.map(column => ({ ...column })),
          scrollX: target.preferences.scrollX,
        });
      }
    }
    stored.state = direction === 'undo' ? 'undone' : 'applied';
  });
  persistGridWhenNeeded(get(), event);
  for (const target of targets) {
    if (target.kind === 'document-view' && target.overlays) persistOverlays(target.overlays);
  }
  return applied ? event : null;
}

export const createHistorySlice: AppSliceFactory<HistorySlice> = (runtime) => (set, get, store) => {
  const undoSessionSince = (mark: HistorySessionMark): void => {
    const documentId = get().activeDocumentId;
    for (;;) {
      const current = get();
      const event = selectUndoHistoryEvent(current.historyEvents, current.activeDocumentId);
      if (!event || !isSessionEvent(event, mark, documentId)) break;
      applyHistoryEvent(runtime, set, get, 'undo');
      if (get().historyEvents.find(item => item.id === event.id)?.state !== 'undone') break;
    }
    set({ historyEvents: get().historyEvents.filter(event => !(event.state === 'undone' && isSessionEvent(event, mark, documentId))) });
  };
  const notifyRevertBlocked = (): void => {
    get().notify(refusalNotice({
      messageKey: 'notifications.taskEditRevertBlocked',
      dedupeKey: 'task-edit-revert-blocked',
    }));
  };
  return {
  historyEvents: [],
  nextHistorySequence: 1,

  recordSessionHistoryEvent: (label, deltas) => {
    let recorded: SessionHistoryEvent | null = null;
    set((state) => {
      recorded = recordSessionHistoryDeltas(state, label, deltas);
    });
    if (recorded) persistGridWhenNeeded(get(), recorded);
  },

  undo: () => { applyHistoryEvent(runtime, set, get, 'undo'); },
  undoHistoryEvent: (eventId) => { applyHistoryEvent(runtime, set, get, 'undo', eventId); },
  redo: () => {
    const before = get();
    const redone = applyHistoryEvent(runtime, set, get, 'redo');
    if (redone) notifyForeignLinksDropped(store, before, redone.sequence);
  },

  historyMark: () => {
    runtime.resetUndoCoalescing();
    const stripped = endSessionKeys(get().historyEvents);
    if (stripped) set({ historyEvents: stripped });
    return { sequence: get().nextHistorySequence, sessionKey: runtime.openHistorySession() };
  },

  endHistorySession: (mark) => {
    runtime.endHistorySession(mark.sessionKey);
    runtime.resetUndoCoalescing();
    const stripped = endSessionKeys(get().historyEvents, mark.sessionKey);
    if (stripped) set({ historyEvents: stripped });
  },

  revertHistorySince: (mark) => {
    runtime.endHistorySession(mark.sessionKey);
    undoSessionSince(mark);
    let stranded = 0;
    const events = get().historyEvents.map(event => {
      if (event.sessionKey !== mark.sessionKey) return event;
      if (event.state === 'applied') stranded++;
      return withoutSessionKey(event);
    });
    set({ historyEvents: events });
    runtime.resetUndoCoalescing();
    if (stranded > 0) notifyRevertBlocked();
  },

  rollbackHistorySince: (mark) => {
    undoSessionSince(mark);
    runtime.resetUndoCoalescing();
    const documentId = get().activeDocumentId;
    if (get().historyEvents.some(event => event.state === 'applied' && isSessionEvent(event, mark, documentId))) notifyRevertBlocked();
  },

  squashHistorySince: (mark, label) => {
    runtime.endHistorySession(mark.sessionKey);
    const current = get();
    const documentId = current.activeDocumentId;
    const later = current.historyEvents
      .filter(event => event.sequence >= mark.sequence)
      .sort((left, right) => left.sequence - right.sequence);
    const runs: SessionHistoryEvent[][] = [];
    let run: SessionHistoryEvent[] = [];
    for (const event of later) {
      if (event.state === 'applied' && isSessionEvent(event, mark, documentId)) {
        run.push(event);
      } else {
        if (run.length > 0) runs.push(run);
        run = [];
      }
    }
    if (run.length > 0) runs.push(run);

    const replaced = new Map<string, SessionHistoryEvent>();
    const dropped = new Set<string>();
    for (const session of runs) {
      const first = session[0].deltas[0] as DocumentDataHistoryDelta;
      const last = session[session.length - 1].deltas[0] as DocumentDataHistoryDelta;
      const brandingChanged = session.some(event =>
        event.deltas.some(delta => delta.kind === 'document-data' && delta.brandingChanged));
      const finishSeed = session.map(event => (event.deltas[0] as DocumentDataHistoryDelta).finishSeed).find(Boolean);
      replaced.set(session[0].id, withoutSessionKey({
        ...session[0],
        label,
        deltas: [{ kind: 'document-data', documentId, before: first.before, after: last.after, brandingChanged, ...(finishSeed ? { finishSeed } : {}) }],
      }));
      for (const event of session.slice(1)) dropped.add(event.id);
    }
    set({
      historyEvents: current.historyEvents
        .filter(event => !dropped.has(event.id))
        .map(event => replaced.get(event.id)
          ?? (event.sessionKey === mark.sessionKey ? withoutSessionKey(event) : event)),
    });
    runtime.resetUndoCoalescing();
  },
};
};
