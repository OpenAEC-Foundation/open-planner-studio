import { clearScheduleShift, dismissScheduleShiftNotification, type ScheduleShift } from './scheduleShift';
import { clearRefusals } from './refusalNotice';
import type { UIState } from './slices/types';

interface DocumentScopedUiState {
  ui: UIState;
  scheduleShift: ScheduleShift | null;
}

export function resetDocumentScopedUI(s: DocumentScopedUiState): void {
  s.ui.showTaskDialog = false;
  s.ui.editingTaskId = null;
  s.ui.selectionAnchor = null;
  s.ui.pendingRelationAssign = null;
  s.ui.showLibraryLinkDialog = false;
  s.ui.libraryRefreshNotice = null;
  s.ui.showWeeklyDialog = false;
  s.ui.showProgressImportDialog = false;
  s.ui.pendingPhaseAssignmentQuestion = null;
  clearRefusals(s.ui);
  clearScheduleShift(s);
  dismissScheduleShiftNotification(s);
}
