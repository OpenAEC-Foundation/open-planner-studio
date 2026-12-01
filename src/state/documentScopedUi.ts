import { SCHEDULE_SHIFT_NOTICE_KEY } from './scheduleShift';
import { clearRefusals } from './refusalNotice';
import type { UIState } from './slices/types';

interface DocumentScopedUiState {
  ui: UIState;
  scheduleShift: unknown;
}

export function resetDocumentScopedUI(s: DocumentScopedUiState): void {
  s.ui.showTaskDialog = false;
  s.ui.editingTaskId = null;
  s.ui.selectionAnchor = null;
  s.ui.pendingRelationAssign = null;
  s.ui.showLibraryLinkDialog = false;
  s.ui.libraryRefreshNotice = null;
  s.ui.showProgressImportDialog = false;
  s.ui.pendingPhaseAssignmentQuestion = null;
  clearRefusals(s.ui);
  s.scheduleShift = null;
  s.ui.notifications = s.ui.notifications.filter(n => n.dedupeKey !== SCHEDULE_SHIFT_NOTICE_KEY);
}
