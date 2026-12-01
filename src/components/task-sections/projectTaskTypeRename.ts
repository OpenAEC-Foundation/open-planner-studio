import { useAppStore } from '@/state/appStore';
import type { CustomTaskType } from '@/types/taskType';

export interface ProjectTaskTypeRename {
  documentId: string;
  id: string;
  oldName: string;
  newName: string;
}

export interface DeferredProjectRenames {
  pending: readonly ProjectTaskTypeRename[];
  defer: (rename: ProjectTaskTypeRename) => void;
}

export function projectTypesWithDeferredRenames(
  storedProject: readonly CustomTaskType[],
  pending: readonly ProjectTaskTypeRename[],
  activeDocumentId: string,
): readonly CustomTaskType[] {
  if (!pending.some(rename => rename.documentId === activeDocumentId)) return storedProject;
  return storedProject.map(type => {
    const rename = pending.find(item => item.id === type.id && item.documentId === activeDocumentId);
    return rename ? { ...type, name: rename.newName } : type;
  });
}

export function applyProjectTaskTypeRename(rename: ProjectTaskTypeRename): void {
  const store = useAppStore.getState();
  const outcome = store.renameProjectTaskType(rename.documentId, rename.id, rename.newName);
  if (outcome.status === 'unused') {
    store.renameUnusedProjectTaskType(rename.documentId, rename.id, rename.newName);
    return;
  }
  if (outcome.status !== 'nameTaken') return;
  store.notify({
    severity: 'info',
    messageKey: 'notifications.taskTypeRenameNameTaken',
    params: {
      oldName: store.customTaskTypes.find(type => type.id === rename.id)?.name ?? rename.oldName,
      takenName: outcome.takenName,
    },
  });
}
