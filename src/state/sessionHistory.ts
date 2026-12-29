import { isFrozenArray } from '@/utils/collections';
import { isDraft, original } from 'immer';
import { sameHouseStyle } from '@/utils/houseStyle';
import type { FinishSeed } from './documentSaveState';
import { draftValue } from './immerDraft';
import { createSnapshot, restoreSnapshot, type Snapshot } from './snapshot';
import type { TaskGridSurfaceId, TaskGridSurfacePreferences } from '@/types/taskGrid';
import type { LayoutOverlays, ViewState } from '@/types/view';
import type { AppState } from './appStore';
import { deriveViewRows, frozenViewRows, setViewRows } from './viewRows';
import { sameTaskGridColumns } from '@/engine/taskGrid/preferences';
import type { ResourceLoadResult } from '@/engine/scheduler/ResourceLoad';
import { resourceLoadOf } from './resourceLoadReuse';
import type { ViewRow } from '@/engine/view/visibleRows';

export const MAX_SESSION_HISTORY_EVENTS_PER_SCOPE = 100;

export const MAX_SESSION_HISTORY_BYTES = 200 * 1024 * 1024;
export const MIN_SESSION_HISTORY_EVENTS_PER_SCOPE = 10;

const BYTES_PER_CHANGED_ITEM = 300;
const BYTES_PER_CPM_TASK = 1250;
const BYTES_PER_BASELINE_TASK = 176;
const BYTES_PER_ARRAY_SLOT = 8;
const BYTES_PER_OTHER_CHANGE = 1024;
const BYTES_PER_CONTOUR_PERIOD = 80;

function changedContourBytes(before: Snapshot['tasks'][number] | undefined, after: Snapshot['tasks'][number]): number {
  const contours = after.timephasedContours;
  if (!contours || contours === before?.timephasedContours) return 0;
  let bytes = 0;
  for (let i = 0; i < contours.length; i++) {
    const periods = contours[i].periods;
    const previous = before?.timephasedContours?.[i]?.periods;
    if (periods === previous) continue;
    bytes += periods.length * BYTES_PER_ARRAY_SLOT;
    if (!previous?.length) {
      bytes += periods.length * BYTES_PER_CONTOUR_PERIOD;
      continue;
    }
    let from = 0;
    let end = periods.length;
    let oldEnd = previous.length;
    while (from < end && periods[from] === previous[from]) from++;
    while (end > from && oldEnd > from && periods[end - 1] === previous[oldEnd - 1]) {
      end--;
      oldEnd--;
    }
    const shared = new Set(previous.slice(from, oldEnd));
    for (let j = from; j < end; j++) {
      if (!shared.has(periods[j])) bytes += BYTES_PER_CONTOUR_PERIOD;
    }
  }
  return bytes;
}

function snapshotChangeBytes(before: Snapshot, after: Snapshot): number {
  let bytes = 0;
  for (const key of Object.keys(after) as (keyof Snapshot)[]) {
    const a = after[key];
    const b = before[key];
    if (a === b) continue;
    if (Array.isArray(a)) {
      const previous: readonly unknown[] = Array.isArray(b) ? b : [];
      let old: Set<unknown> | undefined;
      let searched = false;
      let changed = 0;
      let baselineTasks = 0;
      for (let i = 0; i < a.length; i++) {
        const item = a[i];
        if (i < previous.length && previous[i] === item) continue;
        if (!searched) {
          searched = true;
          if (previous.includes(item)) continue;
        } else if ((old ??= new Set(previous)).has(item)) continue;
        changed++;
        if (key === 'tasks' && after.tasks[i]?.timephasedContours) bytes += changedContourBytes(before.tasks?.[i], after.tasks[i]);
        if (key === 'baselines') baselineTasks += (item as { tasks?: unknown[] }).tasks?.length ?? 0;
      }
      bytes += a.length * BYTES_PER_ARRAY_SLOT + changed * BYTES_PER_CHANGED_ITEM + baselineTasks * BYTES_PER_BASELINE_TASK;
    } else if (key === 'cpmResult' && a) {
      bytes += ((a as NonNullable<Snapshot['cpmResult']>).tasks?.size ?? 0) * BYTES_PER_CPM_TASK;
    } else {
      bytes += BYTES_PER_OTHER_CHANGE;
    }
  }
  return bytes;
}

const eventBytesCache = new WeakMap<SessionHistoryEvent, number>();
export function estimateSessionHistoryEventBytes(draftOrEvent: SessionHistoryEvent): number {
  const event = isDraft(draftOrEvent) ? (original(draftOrEvent) as SessionHistoryEvent) : draftOrEvent;
  const cached = eventBytesCache.get(event);
  if (cached !== undefined) return cached;
  let bytes = 0;
  for (const delta of event.deltas) {
    bytes += delta.kind === 'document-data' ? snapshotChangeBytes(delta.before, delta.after) : BYTES_PER_OTHER_CHANGE;
  }
  eventBytesCache.set(event, bytes);
  return bytes;
}

type HistoryScopeKey = `document:${string}` | `grid:${TaskGridSurfaceId}`;

export type ViewLayoutHistoryState = Pick<
  ViewState,
  'filter' | 'group' | 'sort' | 'zoom' | 'scrollX' | 'timeScale' | 'collapsedGroupKeys'
  | 'showRelations' | 'layoutSession'
>;

export type SessionHistoryDelta =
  | {
      kind: 'document-data';
      documentId: string;
      before: Snapshot;
      after: Snapshot;
      brandingChanged?: boolean;
      nonEdit?: true;
      finishSeed?: FinishSeed;
    }
  | {
      kind: 'document-view';
      documentId: string;
      before: ViewLayoutHistoryState;
      after: ViewLayoutHistoryState;
      overlays?: { before: LayoutOverlays; after: LayoutOverlays };
    }
  | {
      kind: 'grid-preference';
      surface: TaskGridSurfaceId;
      before: TaskGridSurfacePreferences;
      after: TaskGridSurfacePreferences;
    };

export type DocumentDataHistoryDelta = Extract<SessionHistoryDelta, { kind: 'document-data' }>;

export type DocumentHistoryDelta = Extract<SessionHistoryDelta, { kind: 'document-data' | 'document-view' }>;

export type AdoptedHistoryEvent = Pick<SessionHistoryEvent, 'label' | 'state' | 'by'> & {
  deltas: readonly [DocumentHistoryDelta, ...DocumentHistoryDelta[]];
};

export interface SessionHistoryEvent {
  id: string;
  sequence: number;
  label: string;
  state: 'applied' | 'undone';
  deltas: readonly [SessionHistoryDelta, ...SessionHistoryDelta[]];
  sessionKey?: string;
  by?: 'assistant';
}

let assistantRecording = 0;

export function recordingForAssistant<T>(fn: () => T): T {
  assistantRecording++;
  try {
    return fn();
  } finally {
    assistantRecording--;
  }
}

export function recordingAssistant(): boolean {
  return assistantRecording > 0;
}

function recordedOwner(sessionKey: string | undefined): Pick<SessionHistoryEvent, 'sessionKey' | 'by'> {
  if (assistantRecording > 0) return { by: 'assistant' };
  return sessionKey ? { sessionKey } : {};
}

type HistoryTargetSide = 'before' | 'after';

interface SessionHistoryDepths {
  undoDepth: number;
  redoDepth: number;
}

type MaterializedHistoryTarget =
  | {
      kind: 'document-data';
      documentId: string;
      snapshot: Snapshot;
      brandingChanged: boolean;
      finishSeed?: FinishSeed | null;
      viewRows: readonly ViewRow[];
      resourceLoadResult: ResourceLoadResult | null;
      isDirty: true;
      clearImportPristine: boolean;
    }
  | {
      kind: 'document-view';
      documentId: string;
      view: ViewLayoutHistoryState;
      overlays?: LayoutOverlays;
      viewRows: readonly ViewRow[];
      isDirty: false;
    }
  | {
      kind: 'grid-preference';
      surface: TaskGridSurfaceId;
      preferences: TaskGridSurfacePreferences;
      isDirty: false;
    };

export function captureViewLayoutHistoryState(view: Readonly<ViewState>): ViewLayoutHistoryState {
  return {
    filter: view.filter == null ? null : JSON.parse(JSON.stringify(view.filter)) as ViewState['filter'],
    group: view.group.map(level => ({ ...level, field: { ...level.field } })),
    sort: view.sort.map(level => ({ ...level, field: { ...level.field } })),
    zoom: view.zoom,
    scrollX: view.scrollX,
    timeScale: view.timeScale,
    collapsedGroupKeys: [...view.collapsedGroupKeys],
    showRelations: view.showRelations,
    layoutSession: view.layoutSession,
  };
}

export function materializeHistoryTarget(
  state: Readonly<AppState>,
  delta: SessionHistoryDelta,
  side: HistoryTargetSide,
): MaterializedHistoryTarget {
  if (delta.kind === 'document-data') {
    const isolated = { ...state } as AppState;
    restoreSnapshot(isolated, delta[side]);
    const snapshot = createSnapshot(isolated);
    return {
      kind: 'document-data',
      documentId: delta.documentId,
      snapshot,
      brandingChanged: !!delta.brandingChanged,
      ...(delta.finishSeed ? { finishSeed: side === 'before' ? delta.finishSeed : null } : {}),
      viewRows: frozenViewRows(deriveViewRows(isolated)),
      resourceLoadResult: resourceLoadOf(isolated, state.resourceLoadResult),
      isDirty: true,
      clearImportPristine: delta.nonEdit !== true,
    };
  }

  if (delta.kind === 'document-view') {
    const view = delta[side];
    const isolated = { ...state, view: { ...state.view, ...view } } as AppState;
    return {
      kind: 'document-view',
      documentId: delta.documentId,
      view,
      ...(delta.overlays ? { overlays: delta.overlays[side] } : {}),
      viewRows: frozenViewRows(deriveViewRows(isolated)),
      isDirty: false,
    };
  }

  return {
    kind: 'grid-preference',
    surface: delta.surface,
    preferences: delta[side],
    isDirty: false,
  };
}

export function assertValidSessionHistoryEvent(event: SessionHistoryEvent): void {
  if (event.deltas.length === 0) {
    throw new Error(`History-event ${event.id || '<zonder id>'} bevat geen deltas`);
  }
  if (!Number.isSafeInteger(event.sequence) || event.sequence <= 0) {
    throw new Error(
      `History-event ${event.id || '<zonder id>'} heeft een ongeldige sequence: ${String(event.sequence)}`,
    );
  }

  const documentIds = new Set<string>();
  for (const delta of event.deltas) {
    if (delta.kind !== 'grid-preference') documentIds.add(delta.documentId);
  }
  if (documentIds.size > 1) {
    throw new Error(
      `History-event ${event.id || '<zonder id>'} raakt meerdere documenten: ${[...documentIds].join(', ')}`,
    );
  }
}

export function scopeKeysOf(event: SessionHistoryEvent): HistoryScopeKey[] {
  assertValidSessionHistoryEvent(event);
  const seen = new Set<HistoryScopeKey>();
  const scopes: HistoryScopeKey[] = [];

  for (const delta of event.deltas) {
    const scope: HistoryScopeKey = delta.kind === 'grid-preference'
      ? `grid:${delta.surface}`
      : `document:${delta.documentId}`;
    if (seen.has(scope)) continue;
    seen.add(scope);
    scopes.push(scope);
  }
  return scopes;
}

export function isSessionHistoryEventApplicable(
  event: SessionHistoryEvent,
  activeDocumentId: string | null,
): boolean {
  assertValidSessionHistoryEvent(event);
  for (const delta of event.deltas) {
    if (delta.kind !== 'grid-preference' && delta.documentId !== activeDocumentId) return false;
  }
  return true;
}

export function selectUndoHistoryEvent(
  events: readonly SessionHistoryEvent[],
  activeDocumentId: string | null,
): SessionHistoryEvent | null {
  let selected: SessionHistoryEvent | null = null;
  for (const event of events) {
    if (event.state !== 'applied' || !isSessionHistoryEventApplicable(event, activeDocumentId)) continue;
    if (selected === null || event.sequence > selected.sequence) selected = event;
  }
  return selected;
}

export function selectRedoHistoryEvent(
  events: readonly SessionHistoryEvent[],
  activeDocumentId: string | null,
): SessionHistoryEvent | null {
  let selected: SessionHistoryEvent | null = null;
  for (const event of events) {
    if (event.state !== 'undone' || !isSessionHistoryEventApplicable(event, activeDocumentId)) continue;
    if (selected === null || event.sequence < selected.sequence) selected = event;
  }
  return selected;
}

type SessionHistoryProjectionState = Pick<AppState, 'historyEvents' | 'activeDocumentId'>;

export function canUndo(state: SessionHistoryProjectionState): boolean {
  return selectUndoHistoryEvent(state.historyEvents, state.activeDocumentId) !== null;
}

export function canRedo(state: SessionHistoryProjectionState): boolean {
  return selectRedoHistoryEvent(state.historyEvents, state.activeDocumentId) !== null;
}

export function historyDepthsForActiveScope(
  state: SessionHistoryProjectionState,
): SessionHistoryDepths {
  let undoDepth = 0;
  let redoDepth = 0;
  for (const event of state.historyEvents) {
    if (!isSessionHistoryEventApplicable(event, state.activeDocumentId)) continue;
    if (event.state === 'applied') undoDepth++;
    else redoDepth++;
  }
  return { undoDepth, redoDepth };
}

export function latestAppliedDocumentDataDelta(
  state: SessionHistoryProjectionState,
): DocumentDataHistoryDelta | null {
  let selected: { sequence: number; delta: DocumentDataHistoryDelta } | null = null;
  for (const event of state.historyEvents) {
    if (event.state !== 'applied' || !isSessionHistoryEventApplicable(event, state.activeDocumentId)) continue;
    const delta = event.deltas.find((candidate): candidate is DocumentDataHistoryDelta =>
      candidate.kind === 'document-data' && candidate.documentId === state.activeDocumentId);
    if (delta && (selected === null || event.sequence > selected.sequence)) {
      selected = { sequence: event.sequence, delta };
    }
  }
  return selected?.delta ?? null;
}

export function invalidateUndoneHistoryForEvent(
  events: readonly SessionHistoryEvent[],
  newEvent: SessionHistoryEvent,
): SessionHistoryEvent[] {
  const newScopes = new Set(scopeKeysOf(newEvent));
  return events.filter(event => {
    if (event.state !== 'undone') {
      assertValidSessionHistoryEvent(event);
      return true;
    }
    return !scopeKeysOf(event).some(scope => newScopes.has(scope));
  });
}

export function pruneSessionHistory(
  events: readonly SessionHistoryEvent[],
  maxBytes: number = MAX_SESSION_HISTORY_BYTES,
): SessionHistoryEvent[] {
  const ranked = events
    .map((event, index) => ({ event, index }))
    .sort((left, right) => right.event.sequence - left.event.sequence || right.index - left.index);
  const seenPerScope = new Map<HistoryScopeKey, number>();
  const keep = new Set<number>();
  let bytes = 0;
  let overBudget = false;
  let sessionFloor = Infinity;
  for (const event of events) {
    if (event.sessionKey !== undefined && event.sequence < sessionFloor) sessionFloor = event.sequence;
  }

  for (const { event, index } of ranked) {
    const scopes = scopeKeysOf(event);
    const within = (limit: number) => scopes.some(scope => (seenPerScope.get(scope) ?? 0) < limit);
    if (within(MAX_SESSION_HISTORY_EVENTS_PER_SCOPE)) {
      const eventBytes = estimateSessionHistoryEventBytes(event);
      if (!overBudget && bytes + eventBytes > maxBytes) overBudget = true;
      if (!overBudget || within(MIN_SESSION_HISTORY_EVENTS_PER_SCOPE) || event.sequence >= sessionFloor) {
        keep.add(index);
        bytes += eventBytes;
      }
    }
    for (const scope of scopes) seenPerScope.set(scope, (seenPerScope.get(scope) ?? 0) + 1);
  }

  return events.filter((_event, index) => keep.has(index));
}

export function appendSessionHistoryEvent(
  events: readonly SessionHistoryEvent[],
  newEvent: SessionHistoryEvent,
): SessionHistoryEvent[] {
  if (!isDraft(events)) return appendAndPrune(events, newEvent);

  const positions = new Map<SessionHistoryEvent, number>();
  const length = events.length;
  for (let index = 0; index < length; index++) {
    const value = draftValue(events, index) as SessionHistoryEvent;
    const event = isDraft(value) ? events[index] : value;
    if (!event || positions.has(event)) return appendAndPrune(events, newEvent);
    positions.set(event, index);
  }

  return appendAndPrune([...positions.keys()], newEvent).map(event => {
    const index = positions.get(event);
    return index === undefined ? event : events[index];
  });
}

function appendAndPrune(
  events: readonly SessionHistoryEvent[],
  newEvent: SessionHistoryEvent,
): SessionHistoryEvent[] {
  assertValidSessionHistoryEvent(newEvent);
  if (newEvent.state !== 'applied') {
    throw new Error(`Nieuw history-event ${newEvent.id || '<zonder id>'} moet toegepast zijn`);
  }
  if (events.some(event => event.id === newEvent.id)) {
    throw new Error(`History-event-id bestaat al: ${newEvent.id}`);
  }
  if (events.some(event => event.sequence === newEvent.sequence)) {
    throw new Error(`History-sequence bestaat al: ${newEvent.sequence}`);
  }
  const highestSequence = events.reduce((highest, event) => Math.max(highest, event.sequence), 0);
  if (newEvent.sequence <= highestSequence) {
    throw new Error(
      `Nieuw history-event ${newEvent.id || '<zonder id>'} heeft geen oplopende sequence`,
    );
  }

  return pruneSessionHistory([
    ...invalidateUndoneHistoryForEvent(events, newEvent),
    newEvent,
  ]);
}

function freezeSharedSnapshot(snapshot: Snapshot): void {
  if (isDraft(snapshot) || Object.isFrozen(snapshot)) return;
  for (const value of Object.values(snapshot)) {
    if (Array.isArray(value) ? !isFrozenArray(value) : !Object.isFrozen(value)) return;
  }
  Object.freeze(snapshot);
}

export function recordSessionHistoryDeltas(
  state: AppState,
  label: string,
  deltas: readonly SessionHistoryDelta[],
  sessionKey?: string,
): SessionHistoryEvent | null {
  if (deltas.length === 0) return null;
  const sequence = state.nextHistorySequence;
  if (!Number.isSafeInteger(sequence) || sequence <= 0) {
    throw new Error(`Ongeldige volgende history-sequence: ${String(sequence)}`);
  }
  const event: SessionHistoryEvent = {
    id: `history-${sequence}`,
    sequence,
    label: label.trim() || 'Wijziging',
    state: 'applied',
    deltas: deltas.map(delta => {
      if (delta.kind !== 'document-data') return delta;
      freezeSharedSnapshot(delta.before);
      freezeSharedSnapshot(delta.after);
      const brandingChanged = !sameHouseStyle(delta.before.project, delta.after.project);
      const recorded = brandingChanged ? { ...delta, brandingChanged } : delta;
      if (delta.before.project.startDate || !delta.after.project.startDate) return recorded;
      const entry = state.documents.find(d => d.id === delta.documentId);
      if (!entry?.finishSeed) return recorded;
      const finishSeed = entry.finishSeed;
      delete entry.finishSeed;
      return { ...recorded, finishSeed };
    }) as [SessionHistoryDelta, ...SessionHistoryDelta[]],
    ...recordedOwner(sessionKey),
  };
  state.historyEvents = appendSessionHistoryEvent(state.historyEvents, event);
  state.nextHistorySequence = sequence + 1;
  return event;
}

function cloneGridSurfacePreferences(
  preferences: Readonly<TaskGridSurfacePreferences>,
): TaskGridSurfacePreferences {
  return {
    columns: preferences.columns.map(column => ({ ...column })),
    scrollX: preferences.scrollX,
  };
}

function sameGridSurfacePreferences(
  left: Readonly<TaskGridSurfacePreferences>,
  right: Readonly<TaskGridSurfacePreferences>,
): boolean {
  return left.scrollX === right.scrollX && sameTaskGridColumns(left.columns, right.columns);
}

export function recordGridPreferenceHistoryDelta(
  state: AppState,
  label: string,
  surface: TaskGridSurfaceId,
  before: Readonly<TaskGridSurfacePreferences>,
  after: Readonly<TaskGridSurfacePreferences>,
): SessionHistoryEvent | null {
  if (sameGridSurfacePreferences(before, after)) return null;
  return recordSessionHistoryDeltas(state, label, [{
    kind: 'grid-preference',
    surface,
    before: cloneGridSurfacePreferences(before),
    after: cloneGridSurfacePreferences(after),
  }]);
}

export function recordDocumentDataHistoryDelta(
  state: AppState,
  label: string,
  documentId: string,
  before: Snapshot,
  after: Snapshot,
  sessionKey?: string,
): SessionHistoryEvent {
  return recordSessionHistoryDeltas(state, label, [{
    kind: 'document-data', documentId, before, after,
  }], sessionKey)!;
}

export function touchesDocument(event: SessionHistoryEvent, documentId: string): boolean {
  return event.deltas.some(delta => delta.kind !== 'grid-preference' && delta.documentId === documentId);
}

function documentDataOnly(event: SessionHistoryEvent, documentId: string): event is SessionHistoryEvent & { deltas: readonly [DocumentDataHistoryDelta] } {
  return event.state === 'applied' && event.deltas.length === 1
    && event.deltas[0].kind === 'document-data' && event.deltas[0].documentId === documentId;
}

export function mergeDocumentDataEvents(
  events: readonly SessionHistoryEvent[],
  documentId: string,
  fromSequence: number,
  label: string,
  intoEventId?: string,
): { events: readonly SessionHistoryEvent[]; id: string } | null {
  const into = events.find(event => event.id === intoEventId);
  const extendsInto = into !== undefined && documentDataOnly(into, documentId) && !events.some(event =>
    event.sequence > into.sequence && event.sequence < fromSequence && touchesDocument(event, documentId));
  const othersFrom = events
    .filter(event => event.sequence >= fromSequence && event.by !== 'assistant' && touchesDocument(event, documentId))
    .reduce((first, event) => Math.min(first, event.sequence), Infinity);
  const assistantsOwn = (event: SessionHistoryEvent) =>
    event.by === 'assistant' && event.sequence >= fromSequence && event.sequence < othersFrom;
  const run = events
    .filter(event => (assistantsOwn(event) || (extendsInto && event.id === into.id)) && documentDataOnly(event, documentId))
    .sort((left, right) => left.sequence - right.sequence) as (SessionHistoryEvent & { deltas: readonly [DocumentDataHistoryDelta] })[];
  if (run.length === 0) return null;
  if (run.length === 1) return { events, id: run[0].id };
  const deltas = run.map(event => event.deltas[0]);
  const finishSeed = deltas.find(delta => delta.finishSeed)?.finishSeed;
  const merged: SessionHistoryEvent = {
    ...run[0],
    label,
    deltas: [{
      kind: 'document-data', documentId, before: deltas[0].before, after: deltas[deltas.length - 1].after,
      ...(deltas.some(delta => delta.brandingChanged) ? { brandingChanged: true } : {}),
      ...(deltas.every(delta => delta.nonEdit) ? { nonEdit: true as const } : {}),
      ...(finishSeed ? { finishSeed } : {}),
    }],
  };
  const dropped = new Set(run.slice(1).map(event => event.id));
  return {
    events: events.filter(event => !dropped.has(event.id)).map(event => (event.id === merged.id ? merged : event)),
    id: merged.id,
  };
}

function deltaScope(delta: SessionHistoryDelta): string {
  return delta.kind === 'grid-preference' ? `grid:${delta.surface}` : `${delta.kind}:${delta.documentId}`;
}

function joinedDelta(first: SessionHistoryDelta, next: SessionHistoryDelta): SessionHistoryDelta {
  if (first.kind === 'document-data' && next.kind === 'document-data') {
    const finishSeed = first.finishSeed ?? next.finishSeed;
    return {
      kind: 'document-data', documentId: next.documentId, before: first.before, after: next.after,
      ...(first.brandingChanged || next.brandingChanged ? { brandingChanged: true } : {}),
      ...(first.nonEdit && next.nonEdit ? { nonEdit: true as const } : {}),
      ...(finishSeed ? { finishSeed } : {}),
    };
  }
  if (first.kind === 'document-view' && next.kind === 'document-view') {
    const overlays = first.overlays && next.overlays ? { before: first.overlays.before, after: next.overlays.after } : first.overlays ?? next.overlays;
    return { kind: 'document-view', documentId: next.documentId, before: first.before, after: next.after, ...(overlays ? { overlays } : {}) };
  }
  return { ...next, before: first.before } as SessionHistoryDelta;
}

export function mergeHistoryEvents(events: readonly SessionHistoryEvent[], ids: ReadonlySet<string>): SessionHistoryEvent[] {
  const run = events.filter(event => ids.has(event.id)).sort((left, right) => left.sequence - right.sequence);
  if (run.length < 2) return [...events];
  const deltas = new Map<string, SessionHistoryDelta>();
  for (const delta of run.flatMap(event => event.deltas)) {
    const first = deltas.get(deltaScope(delta));
    deltas.set(deltaScope(delta), first ? joinedDelta(first, delta) : delta);
  }
  const merged: SessionHistoryEvent = {
    ...run[0],
    label: run.find(event => event.deltas.some(delta => delta.kind === 'document-data'))?.label ?? run[0].label,
    deltas: [...deltas.values()] as [SessionHistoryDelta, ...SessionHistoryDelta[]],
  };
  const dropped = new Set(run.slice(1).map(event => event.id));
  return events.filter(event => !dropped.has(event.id)).map(event => (event.id === merged.id ? merged : event));
}

export function invalidateDocumentRedo(
  state: { historyEvents: SessionHistoryEvent[] },
  documentId: string,
): void {
  const scope: HistoryScopeKey = `document:${documentId}`;
  state.historyEvents = invalidateUndoneHistoryForScopes(state.historyEvents, new Set([scope]));
}

export function setSessionHistoryEventState(
  state: { historyEvents: SessionHistoryEvent[] },
  eventId: string,
  eventState: SessionHistoryEvent['state'],
): void {
  const stored = state.historyEvents.find(e => e.id === eventId);
  if (stored) stored.state = eventState;
}

export function invalidateUndoneHistoryForScopes(
  events: readonly SessionHistoryEvent[],
  scopes: ReadonlySet<HistoryScopeKey>,
): SessionHistoryEvent[] {
  return events.filter(event =>
    event.state !== 'undone' || !scopeKeysOf(event).some(scope => scopes.has(scope)));
}

export function removeSessionHistoryForDocument(
  events: readonly SessionHistoryEvent[],
  documentId: string,
): SessionHistoryEvent[] {
  return events.filter(event => !event.deltas.some(delta =>
    delta.kind !== 'grid-preference' && delta.documentId === documentId));
}

export interface OpeningPosition {
  readonly eventId: string | null;
  readonly sequence: number;
}

export function reserveHistorySequence(state: Pick<AppState, 'nextHistorySequence'>): number {
  return state.nextHistorySequence++;
}

export function reconcileOpeningHistory(
  state: AppState,
  documentId: string,
  opening: OpeningPosition | null,
  fresh: { readonly label: string; readonly deltas: readonly SessionHistoryDelta[] } | null,
  rebase: (snapshot: Snapshot) => Snapshot,
): void {
  const base: readonly SessionHistoryEvent[] = isDraft(state.historyEvents) ? original(state.historyEvents)! : state.historyEvents;
  const old = opening?.eventId == null ? undefined : base.find(event => event.id === opening.eventId);
  const events = rewriteDocumentHistorySnapshots(base.filter(event => event !== old), documentId, rebase);
  const placed: SessionHistoryEvent | null = !opening || !fresh || fresh.deltas.length === 0 ? null
    : old ? { ...old, label: fresh.label, deltas: fresh.deltas as SessionHistoryEvent['deltas'] }
      : opening.eventId === null ? {
        id: `history-${opening.sequence}`, sequence: opening.sequence, label: fresh.label, state: 'applied',
        deltas: fresh.deltas as SessionHistoryEvent['deltas'],
      } : null;
  if (placed) {
    const at = events.findIndex(event => event.sequence > placed.sequence);
    events.splice(at < 0 ? events.length : at, 0, placed);
  }
  state.historyEvents = pruneSessionHistory(events);
}

export function appendAdoptedHistory(state: AppState, events: readonly (AdoptedHistoryEvent | SessionHistoryEvent)[]): void {
  if (events.length === 0) return;
  const adopted = events.map((event): SessionHistoryEvent => {
    const sequence = state.nextHistorySequence++;
    return { ...event, id: `history-${sequence}`, sequence };
  });
  state.historyEvents = pruneSessionHistory([...state.historyEvents, ...adopted]);
}

export function removeSessionHistoryForDocumentFromState(
  state: AppState,
  documentId: string,
): void {
  state.historyEvents = removeSessionHistoryForDocument(state.historyEvents, documentId);
}

export function rewriteDocumentHistorySnapshots(
  events: readonly SessionHistoryEvent[],
  documentId: string,
  rewrite: (snapshot: Snapshot) => Snapshot,
): SessionHistoryEvent[] {
  const rewritten = new Map<Snapshot, Snapshot>();
  const once = (snapshot: Snapshot): Snapshot => {
    let next = rewritten.get(snapshot);
    if (!next) {
      next = rewrite(snapshot);
      rewritten.set(snapshot, next);
    }
    return next;
  };
  return events.map((event) => {
    let changed = false;
    const deltas = event.deltas.map((delta) => {
      if (delta.kind !== 'document-data' || delta.documentId !== documentId) return delta;
      const before = once(delta.before);
      const after = once(delta.after);
      if (before === delta.before && after === delta.after) return delta;
      changed = true;
      return { ...delta, before, after };
    }) as unknown as SessionHistoryEvent['deltas'];
    return changed ? { ...event, deltas } : event;
  });
}

export function replaceSessionHistoryState(
  state: AppState,
  events: SessionHistoryEvent[],
  nextHistorySequence: number,
): void {
  state.historyEvents = events;
  state.nextHistorySequence = nextHistorySequence;
}

export function materializeHistoryEventTargets(
  state: Readonly<AppState>,
  event: SessionHistoryEvent,
  side: HistoryTargetSide,
): MaterializedHistoryTarget[] {
  let isolated = { ...state } as AppState;
  const targets: MaterializedHistoryTarget[] = [];
  for (const delta of event.deltas) {
    const target = materializeHistoryTarget(isolated, delta, side);
    targets.push(target);
    if (target.kind === 'document-data') {
      restoreSnapshot(isolated, target.snapshot);
      setViewRows(isolated, target.viewRows, false);
      isolated.resourceLoadResult = target.resourceLoadResult;
    } else if (target.kind === 'document-view') {
      isolated.view = { ...isolated.view, ...target.view };
      setViewRows(isolated, target.viewRows, false);
    } else {
      isolated.taskGridSurfaces = {
        ...isolated.taskGridSurfaces,
        [target.surface]: {
          columns: target.preferences.columns.map(column => ({ ...column })),
          scrollX: target.preferences.scrollX,
        },
      };
    }
  }
  return targets;
}
