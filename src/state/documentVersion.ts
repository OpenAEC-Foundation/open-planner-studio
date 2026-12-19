import type { AppState } from './appStore';
import { documentContentOf, hasChangedOnDisk, sameDocumentContent } from './documentSaveState';
import { sourceScanPending } from './documentSource';
import { unchangedSaveFields } from './ifcSaveInput';

export function documentFields(state: AppState, id: string) {
  return state.activeDocumentId === id ? state : state.documents.find(entry => entry.id === id)?.payload ?? null;
}

export function unchangedDocument(state: AppState, id: string): (live: AppState) => boolean {
  const ref = documentContentOf(state, id);
  const fields = documentFields(state, id);
  if (!ref || !fields || sourceScanPending(state, id)) return () => false;
  const sameData = unchangedSaveFields(fields);
  const { filePath, fileHandle, fileFormat, siteFileId, siteFileVersion, knownTargetFingerprint, isDirty, autoSaveToFile, autoSaveStart, xerArchiveIssue } = fields;
  const changed = hasChangedOnDisk(state, id);
  return live => {
    const now = documentFields(live, id);
    return !!now && sameDocumentContent(live, ref) && !sourceScanPending(live, id) && sameData(now)
      && now.filePath === filePath && now.fileHandle === fileHandle && now.fileFormat === fileFormat
      && now.siteFileId === siteFileId && now.siteFileVersion === siteFileVersion
      && now.knownTargetFingerprint === knownTargetFingerprint && hasChangedOnDisk(live, id) === changed
      && now.isDirty === isDirty && now.autoSaveToFile === autoSaveToFile && now.autoSaveStart === autoSaveStart
      && now.xerArchiveIssue === xerArchiveIssue;
  };
}
