import type { AppStore, AppStoreContext } from '@/state/appStoreFactory';
import { relationAddVerdict, type RelationAddRejection } from '@/state/relationRules';
import type { Sequence } from '@/types/sequence';
import type { NotificationMessageKey, RelationAssignDirection } from '@/state/slices/types';
import { cycleLabel } from '@/state/notificationLabels';
import { refusalNotice } from '@/state/refusalNotice';
import { createBatchTransactions } from '@/state/runtime/createBatchTransactions';

const REJECTION_MESSAGE: Record<RelationAddRejection, NotificationMessageKey> = {
  duplicate: 'notifications.relationDuplicate',
  ancestor: 'notifications.relationAncestorEndpoint',
  cycle: 'notifications.relationCycle',
  self: 'notifications.relationDuplicate',
  'unknown-task': 'notifications.relationDuplicate',
};

export function relationAllowedOrNotified(store: AppStore, relation: Omit<Sequence, 'id'>): boolean {
  const st = store.getState();
  const verdict = relationAddVerdict(st.tasks, st.sequences, relation);
  if (verdict.ok) return true;
  st.notify(refusalNotice({
    messageKey: REJECTION_MESSAGE[verdict.reason],
    ...(verdict.reason === 'cycle'
      ? { params: { cycle: cycleLabel(st.tasks, verdict.cycle) } }
      : {}),
    dedupeKey: `relation-rejected-${verdict.reason}`,
  }));
  return false;
}

export function createRelationDraftWithFeedback(store: AppStore, relation: Omit<Sequence, 'id'>): string | null {
  return relationAllowedOrNotified(store, relation) ? store.getState().addSequence(relation) : null;
}

export function createRelationsWithFeedback(context: AppStoreContext, relations: readonly Omit<Sequence, 'id'>[]): (string | null)[] {
  const addOne = (relation: Omit<Sequence, 'id'>) => createRelationDraftWithFeedback(context.store, relation);
  if (relations.length <= 1) return relations.map(addOne);
  const st = context.store.getState();
  const anyAllowed = relations.some(rel => relationAddVerdict(st.tasks, st.sequences, rel).ok);
  if (!anyAllowed) return relations.map(addOne);
  return createBatchTransactions(context).withTransaction(() => relations.map(addOne), 'Relaties toevoegen');
}

export function linkTasksInChain(context: AppStoreContext, taskIds: readonly string[]): (string | null)[] {
  const chain = [...new Set(taskIds)];
  return createRelationsWithFeedback(context, chain.slice(1).map((successorId, index) => ({
    predecessorId: chain[index],
    successorId,
    type: 'FINISH_START' as const,
    lagDays: 0,
  })));
}

export function requestRelationAssign(store: AppStore, taskId: string, direction: RelationAssignDirection): void {
  const st = store.getState();
  if (!st.tasks.some(task => task.id === taskId)) return;
  const alreadySelected = st.activeTaskId === taskId && st.selectedTaskIds.length === 1 && st.selectedTaskIds[0] === taskId;
  if (!alreadySelected) st.selectTask(taskId, false);
  st.setUI({ showPropertiesPanel: true, pendingRelationAssign: { taskId, direction } });
}
