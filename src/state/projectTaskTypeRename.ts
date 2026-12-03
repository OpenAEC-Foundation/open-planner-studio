import { customTaskTypeInUse, renamedCustomTaskTypes } from '@/services/taskTypes/customTaskTypeRules';
import type { CustomTaskType } from '@/types/taskType';
import { rewriteDocumentHistorySnapshots, type SessionHistoryEvent } from './sessionHistory';
import type { Snapshot } from './snapshot';

export function renameUnusedProjectTaskTypeInState(
  s: { customTaskTypes: CustomTaskType[]; historyEvents: SessionHistoryEvent[] },
  documentId: string,
  id: string,
  name: string,
): void {
  const renamed = new Map<readonly CustomTaskType[], CustomTaskType[] | null>();
  const rename = (types: readonly CustomTaskType[]): CustomTaskType[] | null => {
    if (!renamed.has(types)) renamed.set(types, renamedCustomTaskTypes(types, id, name));
    return renamed.get(types)!;
  };
  s.customTaskTypes = rename(s.customTaskTypes)!;
  s.historyEvents = rewriteDocumentHistorySnapshots(s.historyEvents, documentId, (snapshot: Snapshot) => {
    if (customTaskTypeInUse(snapshot.tasks, id)) return snapshot;
    const customTaskTypes = rename(snapshot.customTaskTypes);
    return customTaskTypes ? { ...snapshot, customTaskTypes } : snapshot;
  });
}
