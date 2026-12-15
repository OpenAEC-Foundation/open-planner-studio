import { customTaskTypeInUse, renamedCustomTaskTypes } from '@/services/taskTypes/customTaskTypeRules';
import type { CustomTaskType } from '@/types/taskType';
import { rewriteDocumentHistorySnapshots, type SessionHistoryEvent } from './sessionHistory';
import type { Snapshot } from './snapshot';
import type { AppState } from './appStore';

export interface UnusedProjectTaskTypeRenamePatch {
  customTaskTypes: CustomTaskType[] | null;
  historyEvents: SessionHistoryEvent[];
}

export function computeUnusedProjectTaskTypeRenamePatch(
  state: Pick<AppState, 'customTaskTypes' | 'historyEvents'>,
  documentId: string,
  id: string,
  name: string,
): UnusedProjectTaskTypeRenamePatch {
  const renamed = new Map<readonly CustomTaskType[], CustomTaskType[] | null>();
  const rename = (types: readonly CustomTaskType[]): CustomTaskType[] | null => {
    if (!renamed.has(types)) renamed.set(types, renamedCustomTaskTypes(types, id, name));
    return renamed.get(types)!;
  };
  const customTaskTypes = rename(state.customTaskTypes);
  const historyEvents = rewriteDocumentHistorySnapshots(state.historyEvents, documentId, (snapshot: Snapshot) => {
    if (customTaskTypeInUse(snapshot.tasks, id)) return snapshot;
    const next = rename(snapshot.customTaskTypes);
    return next ? { ...snapshot, customTaskTypes: next } : snapshot;
  });
  return { customTaskTypes, historyEvents };
}

export function publishUnusedProjectTaskTypeRename(
  set: (patch: Partial<AppState>) => void,
  state: Pick<AppState, 'customTaskTypes' | 'historyEvents'>,
  documentId: string,
  id: string,
  name: string,
): void {
  const patch = computeUnusedProjectTaskTypeRenamePatch(state, documentId, id, name);
  const update: Partial<AppState> = { historyEvents: patch.historyEvents };
  if (patch.customTaskTypes) update.customTaskTypes = patch.customTaskTypes;
  set(update);
}
