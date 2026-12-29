import type { AppState } from './appStore';
import { DOCUMENT_FIELDS } from './documentContract';
import type { Snapshot } from './snapshot';
import type { NotifyInput, UIState } from './slices/types';
import type { ResourceLoadResult } from '@/engine/scheduler/ResourceLoad';
import type { ShiftBasis, ShiftReport } from '@/engine/scheduler/shiftExplanation';

const SCHEDULE_SHIFT_NOTICE_MS = 15000;

export const SCHEDULE_SHIFT_NOTICE_KEY = 'schedule-shift';

export interface ScheduleShift {
  documentId: string;
  report: ShiftReport;
  before: Snapshot;
  beforeResourceLoad: ResourceLoadResult | null;
  after: Snapshot;
  historyEventId: string | null;
  historyUpdate: 'latest' | 'concurrent' | null;
}

export function previousSolveBasis(state: AppState): ShiftBasis | null {
  const { cpmResult, activeDocumentId, historyEvents } = state;
  if (!cpmResult) return null;
  let basis: Snapshot | null = null;
  let oldest = Infinity;
  for (const event of historyEvents) {
    if (event.state !== 'applied' || event.sequence >= oldest) continue;
    for (const delta of event.deltas) {
      if (delta.kind !== 'document-data' || delta.documentId !== activeDocumentId) continue;
      if (delta.before.cpmResult !== cpmResult) continue;
      basis = delta.before;
      oldest = event.sequence;
    }
  }
  if (!basis) return null;
  return {
    tasks: basis.tasks,
    calendar: basis.calendar,
    calendars: basis.calendars,
    assignments: basis.assignments,
    resources: basis.resources,
    project: basis.project,
    statusDate: basis.project.statusDate,
  };
}

export function canUndoScheduleShift(state: AppState): boolean {
  return scheduleShiftMatches(state, state.scheduleShift);
}

export function scheduleShiftMatches(state: AppState, shift: ScheduleShift | null): boolean {
  if (!shift || shift.documentId !== state.activeDocumentId || shift.report.tasks.length === 0) return false;
  if (shift.historyEventId !== null
    && !state.historyEvents.some(event => event.id === shift.historyEventId && event.state === 'applied')) return false;
  const after = shift.after as unknown as Record<string, unknown>;
  return DOCUMENT_FIELDS.every(field => field.snapshot !== 'data' || Object.is(field.get(state), after[field.key]));
}

export function scheduleShiftNotice(report: ShiftReport): NotifyInput {
  const days = report.projectEndWorkdays;
  return {
    severity: 'info',
    messageKey: 'scheduleShift.notice',
    params: { count: report.tasks.length },
    ...(days === undefined ? {} : {
      detailLines: [days === 0
        ? { messageKey: 'scheduleShift.deliveryUnchanged' as const }
        : {
            messageKey: days > 0 ? 'scheduleShift.deliveryLater' as const : 'scheduleShift.deliveryEarlier' as const,
            params: { count: Math.abs(days) },
            numberParams: { days: Math.abs(days) },
          }],
    }),
    action: { kind: 'showScheduleShift', labelKey: 'scheduleShift.why' },
    secondaryAction: { kind: 'undoScheduleShift', labelKey: 'scheduleShift.undo' },
    dedupeKey: SCHEDULE_SHIFT_NOTICE_KEY,
    replaceOnDedupe: true,
    atEnd: true,
    durationMs: SCHEDULE_SHIFT_NOTICE_MS,
  };
}

export function openScheduleShiftPanel(store: AppState): void {
  const tab = store.ui.activeRibbonTab;
  if (store.ui.presentationMode) store.setPresentationMode(false);
  store.setUI({
    showScheduleShiftPanel: true,
    ...(tab === 'ifc' || tab === 'report' || tab === 'file' ? { activeRibbonTab: 'start' as const } : {}),
  });
}

export function setDocumentShift(s: AppState, id: string, shift: ScheduleShift | null): void {
  if (s.activeDocumentId === id) {
    s.scheduleShift = shift;
    return;
  }
  const entry = s.documents.find(document => document.id === id);
  if (!entry) return;
  if (shift) entry.pendingScheduleShift = shift;
  else delete entry.pendingScheduleShift;
}

export function clearScheduleShift(s: { scheduleShift: ScheduleShift | null }): void {
  s.scheduleShift = null;
}

export type RebasedScheduleShift = Pick<ScheduleShift, 'before' | 'beforeResourceLoad'>;

export function rebasedScheduleShift(
  shift: ScheduleShift, rebase: (snapshot: Snapshot) => Snapshot | null,
  rebaseLoad: (next: Snapshot) => ResourceLoadResult | null,
): RebasedScheduleShift | null {
  const before = rebase(shift.before);
  return before && { before, beforeResourceLoad: rebaseLoad(before) };
}

export function rebaseScheduleShift(
  s: { scheduleShift: ScheduleShift | null }, documentId: string, rebased: RebasedScheduleShift, after: Snapshot,
): void {
  if (!s.scheduleShift || s.scheduleShift.documentId !== documentId) return;
  s.scheduleShift.before = rebased.before;
  s.scheduleShift.beforeResourceLoad = rebased.beforeResourceLoad;
  s.scheduleShift.after = after;
}

export function dismissScheduleShiftNotification(s: { ui: Pick<UIState, 'notifications'> }): void {
  s.ui.notifications = s.ui.notifications.filter(n => n.dedupeKey !== SCHEDULE_SHIFT_NOTICE_KEY);
}
