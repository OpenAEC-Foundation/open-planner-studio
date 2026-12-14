import { useAppStore, type AppState } from '@/state/appStore';
import { uniqueTaskIds, type ViewRow } from '@/engine/view/visibleRows';
import { relationAddVerdict, type RelationAddRejection } from '@/state/relationRules';
import type { Sequence, SequenceType } from '@/types/sequence';
import type { NotificationMessageKey, RelationAssignDirection } from '@/state/slices/types';
import { cycleLabel } from '@/state/notificationLabels';
import { refusalNotice } from '@/state/refusalNotice';
import { withTransaction } from '@/state/batchTransaction';
import { isTaskListInView } from '@/state/ganttVisibility';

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

const visibleIdsByRows = new WeakMap<readonly ViewRow[], ReadonlySet<string>>();

export function selectionInView(state: Pick<AppState, 'selectedTaskIds' | 'viewRows'>): boolean {
  const rows = state.viewRows;
  let visible = visibleIdsByRows.get(rows);
  if (!visible) {
    visible = new Set(uniqueTaskIds(rows));
    if (Object.isFrozen(rows)) visibleIdsByRows.set(rows, visible);
  }
  return state.selectedTaskIds.every(taskId => visible.has(taskId));
}

export const hasEditableSelection = (s: AppState): boolean =>
  s.selectedTaskIds.length > 0 && isTaskListInView(s.ui) && selectionInView(s);

type RowSpan = { first: number; last: number };

function spansOfChosenTasks(rows: readonly ViewRow[], taskIds: readonly string[]): Map<string, RowSpan> {
  const chosen = new Set(taskIds);
  const span = new Map<string, RowSpan>();
  const markRow = (taskId: string, position: number) => {
    if (!chosen.has(taskId)) return;
    const seen = span.get(taskId);
    if (seen) seen.last = position; else span.set(taskId, { first: position, last: position });
  };
  rows.forEach((row, position) => {
    if (row.kind === 'task') markRow(row.task.id, position);
    else if (row.kind === 'milestones') for (const task of row.tasks) markRow(task.id, position);
  });
  return span;
}

function orderedWithoutOverlap(span: ReadonlyMap<string, RowSpan>): string[] | null {
  const ordered = [...span];
  return ordered.every(([, at], index) => index === 0 || ordered[index - 1][1].last < at.first)
    ? ordered.map(([taskId]) => taskId)
    : null;
}

export function chainOrder(rows: readonly ViewRow[], taskIds: readonly string[]): string[] | null {
  return orderedWithoutOverlap(spansOfChosenTasks(rows, taskIds));
}

export interface RibbonLinkSelection {
  readonly inView: boolean;
  readonly chainOrderFixed: boolean;
}

const RIBBON_LINK_SELECTION_TOO_SMALL: RibbonLinkSelection = Object.freeze({ inView: true, chainOrderFixed: true });

let lastRibbonLinkSelection: {
  rows: readonly ViewRow[];
  taskIds: readonly string[];
  result: RibbonLinkSelection;
} | null = null;

export function ribbonLinkSelectionOfStoreSnapshot(snapshot: AppState): RibbonLinkSelection {
  const { viewRows: rows, selectedTaskIds: taskIds } = snapshot;
  if (taskIds.length < 2) return RIBBON_LINK_SELECTION_TOO_SMALL;
  const last = lastRibbonLinkSelection;
  if (last && last.rows === rows && last.taskIds === taskIds) return last.result;
  const span = spansOfChosenTasks(rows, taskIds);
  const result: RibbonLinkSelection = Object.freeze({
    inView: taskIds.every(taskId => span.has(taskId)),
    chainOrderFixed: orderedWithoutOverlap(span) !== null,
  });
  lastRibbonLinkSelection = { rows, taskIds, result };
  return result;
}

export function linkTasksInChain(taskIds: readonly string[]): (string | null)[] {
  const st = useAppStore.getState();
  const ordered = chainOrder(st.viewRows, taskIds);
  if (!ordered) {
    st.notify(refusalNotice({
      messageKey: 'notifications.relationChainOrderUnclear',
      dedupeKey: 'relation-chain-order-unclear',
    }));
    return [];
  }
  return createRelationsWithFeedback(ordered.slice(1).map((successorId, index) => ({
    predecessorId: ordered[index],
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
