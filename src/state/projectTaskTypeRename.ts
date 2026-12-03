import { isDraft, original } from 'immer';
import { customTaskTypeInUse, renamedCustomTaskTypes } from '@/services/taskTypes/customTaskTypeRules';
import type { CustomTaskType } from '@/types/taskType';
import { rewriteDocumentHistorySnapshots, type SessionHistoryEvent } from './sessionHistory';
import type { Snapshot } from './snapshot';

function committed<T>(value: T): T {
  if (!isDraft(value)) return value;
  return original(value) ?? value;
}

export function renameUnusedProjectTaskTypeInState(
  s: { customTaskTypes: CustomTaskType[]; historyEvents: SessionHistoryEvent[] },
  documentId: string,
  id: string,
  name: string,
): void {
  const renamed = new Map<readonly CustomTaskType[], CustomTaskType[] | null>();
  const rename = (types: readonly CustomTaskType[]): CustomTaskType[] | null => {
    const base = committed(types);
    if (!renamed.has(base)) renamed.set(base, renamedCustomTaskTypes(base, id, name));
    return renamed.get(base)!;
  };
  const customTaskTypes = rename(s.customTaskTypes);
  const historyEvents = rewriteDocumentHistorySnapshots(s.historyEvents, documentId, (snapshot: Snapshot) => {
    const base = committed(snapshot);
    if (customTaskTypeInUse(base.tasks, id)) return snapshot;
    const next = rename(base.customTaskTypes);
    return next ? { ...base, customTaskTypes: next } : snapshot;
  });
  if (customTaskTypes) s.customTaskTypes = customTaskTypes;
  s.historyEvents = historyEvents;
}
