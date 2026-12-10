import type { FormatNoticeKind } from '@/services/formatNoticeKinds';
import type { PhaseAssignmentQuestion, SelectionAnchor, StoredSelectionAnchor, UIState } from './slices/types';

export function setPendingPhaseAssignmentQuestion(
  s: { ui: Pick<UIState, 'pendingPhaseAssignmentQuestion'> },
  question: PhaseAssignmentQuestion | null,
): void {
  s.ui.pendingPhaseAssignmentQuestion = question;
}

export function setSelectionAnchor(s: { ui: Pick<UIState, 'selectionAnchor'> }, anchor: StoredSelectionAnchor | null): void {
  s.ui.selectionAnchor = anchor;
}

export function rememberSelectionAnchor(
  s: { ui: Pick<UIState, 'selectionAnchor'> },
  anchor: SelectionAnchor | null,
  selection: readonly string[],
): void {
  s.ui.selectionAnchor = anchor
    ? { rowKey: anchor.rowKey, taskIds: [...anchor.taskIds], selection }
    : null;
}

export function setGridActiveRowKey(s: { ui: Pick<UIState, 'gridActiveRowKey'> }, rowKey: string | null): void {
  s.ui.gridActiveRowKey = rowKey;
}

export function setSavingBeforeClose(s: { ui: Pick<UIState, 'savingBeforeClose'> }, shown: boolean): void {
  s.ui.savingBeforeClose = shown;
}

export function setPendingFormatNotice(s: { ui: Pick<UIState, 'pendingFormatNotice'> }, kind: FormatNoticeKind | null): void {
  s.ui.pendingFormatNotice = kind;
}

export function setShowScheduleShiftPanel(s: { ui: Pick<UIState, 'showScheduleShiftPanel'> }, on: boolean): void {
  s.ui.showScheduleShiftPanel = on;
}

export function applyUiPatch(s: { ui: UIState }, updates: Partial<UIState>): void {
  Object.assign(s.ui, updates);
}
