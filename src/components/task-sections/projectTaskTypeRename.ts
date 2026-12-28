import { useAppStore } from '@/state/appStore';
import { runShowingRefusal } from '@/state/runCommand';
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
  if (useAppStore.getState().activeDocumentId !== rename.documentId) return;
  void runShowingRefusal('project.renameTaskType', { id: rename.id, name: rename.newName });
}
