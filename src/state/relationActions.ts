import { useAppStore } from '@/state/appStore';
import { relationAddVerdict, type RelationAddRejection } from '@/state/relationRules';
import type { Sequence, SequenceType } from '@/types/sequence';
import type { NotificationMessageKey, RelationAssignDirection } from '@/state/slices/types';
import { cycleLabel } from '@/state/notificationLabels';
import { refusalNotice } from '@/state/refusalNotice';
import { withTransaction } from '@/state/batchTransaction';

const REJECTION_MESSAGE: Record<RelationAddRejection, NotificationMessageKey> = {
  duplicate: 'notifications.relationDuplicate',
  ancestor: 'notifications.relationAncestorEndpoint',
  cycle: 'notifications.relationCycle',
  self: 'notifications.relationDuplicate',
  'unknown-task': 'notifications.relationDuplicate',
};

export function createRelationWithFeedback(
  predecessorId: string,
  successorId: string,
  type: SequenceType = 'FINISH_START',
): string | null {
  return createRelationDraftWithFeedback({ predecessorId, successorId, type, lagDays: 0 });
}

export function createRelationDraftWithFeedback(relation: Omit<Sequence, 'id'>): string | null {
  const st = useAppStore.getState();
  const verdict = relationAddVerdict(st.tasks, st.sequences, relation);
  if (!verdict.ok) {
    st.notify(refusalNotice({
      messageKey: REJECTION_MESSAGE[verdict.reason],
      ...(verdict.reason === 'cycle'
        ? { params: { cycle: cycleLabel(st.tasks, verdict.cycle) } }
        : {}),
      dedupeKey: `relation-rejected-${verdict.reason}`,
    }));
    return null;
  }

  return st.addSequence(relation);
}

export function createRelationsWithFeedback(relations: readonly Omit<Sequence, 'id'>[]): (string | null)[] {
  if (relations.length <= 1) return relations.map(createRelationDraftWithFeedback);
  const st = useAppStore.getState();
  const anyAllowed = relations.some(rel => relationAddVerdict(st.tasks, st.sequences, rel).ok);
  if (!anyAllowed) return relations.map(createRelationDraftWithFeedback);
  return withTransaction(() => relations.map(createRelationDraftWithFeedback), 'Relaties toevoegen');
}

export function linkTasksInChain(taskIds: readonly string[]): (string | null)[] {
  const chain = [...new Set(taskIds)];
  return createRelationsWithFeedback(chain.slice(1).map((successorId, index) => ({
    predecessorId: chain[index],
    successorId,
    type: 'FINISH_START' as const,
    lagDays: 0,
  })));
}

export function requestRelationAssign(taskId: string, direction: RelationAssignDirection, rowKey?: string): void {
  const st = useAppStore.getState();
  if (!st.tasks.some(task => task.id === taskId)) return;
  const alreadySelected = st.activeTaskId === taskId && st.selectedTaskIds.length === 1 && st.selectedTaskIds[0] === taskId;
  if (rowKey !== undefined) st.selectTask(taskId, false, false, { rowKey });
  else if (!alreadySelected) st.selectTask(taskId, false);
  st.setUI({ showPropertiesPanel: true, pendingRelationAssign: { taskId, direction } });
}
