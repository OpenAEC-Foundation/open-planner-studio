export function markDocumentEdited(state: { isDirty: boolean; importPristine: boolean }): void {
  markDocumentUnsaved(state);
  state.importPristine = false;
}

export function markDocumentUnsaved(state: { isDirty: boolean; autoSaveStart?: import('./documentContract').DocumentPayload['autoSaveStart'] }): void {
  if (state.autoSaveStart === 'awaitingEdit') state.autoSaveStart = 'on';
  state.isDirty = true;
}
