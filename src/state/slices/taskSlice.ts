import { changesOnlyDateNeutralFields } from '../taskDateChanges';
import { normalizeTaskDates, normalizeTaskPatch } from '../migrations/minuteModel';
import { isElapsedTask } from '@/engine/scheduler/duration';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import { Task, type ExternalLink, type TaskDurationUnit } from '@/types/task';
import type { IfcxPlanningRelation } from '@/services/ifc/ifcx/modelReferences';
import { relateToOtherPlanning } from '@/state/projectPatch';
import { currentAppState, originalAppState, taskAssignmentDrafts, taskIndexById } from '@/state/immerDraft';
import { carryLiveProgressPlan, liveProgressPlannedDates, progressPlacementForBatch, progressPlannedDates } from '@/state/progressPlannedDates';
import { type SplitPiece, type SplitRefusal } from '@/engine/scheduler/splitEdit';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { applyTaskSplits } from '@/state/splitMutations';
import {
  buildNewTask, createDefaultTaskTime, deriveScheduleDurationFromMinutes, mergeTaskTime,
  applyTimephasedStartEdit, taskHasActiveTimephasedSteering,
  calendarChangePatch, mergeTaskUpdate, taskTriggerChanges, clearLevelingGaps,
  taskCalendarHoursPerDay,
  contourKeepsWork, hourInputFinishBasis, reconcileHourInputFinish, seedNewHourTaskFinish,
} from '@/utils/taskDefaults';
import { sameValue } from '@/utils/sameValue';
import { generateId } from '@/utils/id';
import { newTaskStart, rememberProvisionalStart } from '../finishAdvice';
import { parseDate, localTodayIso } from '@/utils/dateUtils';
import { reconcileP6SuspendResume } from '@/utils/p6SuspendResume';
import { isSummaryTask } from '@/utils/taskHierarchy';
import { ancestorIds, applyWbsNumbering, flattenOrder } from '@/utils/wbs';
import { applyProgressInvariants, type PlannedProgressDates } from '@/engine/taskMutationRules';
import {
  actualStartQuestionFor, hasRecordedProgress, planProgressEntry, progressEntryStatusDate,
  type ProgressEdit, type ProgressEntryContext, type ProgressEntryPlan, type ProgressEntryResult,
} from '@/engine/progressEntry';
import { durationBelowDoneWorkNotice, statusDateSetTodayNotice } from '@/state/progressEntryNotice';
import type { WbsTemplate } from '@/utils/wbsTemplates';
import {
  appendSequences, detachFromParent, attachToParent, isSelfOrDescendant, removeTaskSubtrees, siblingIds,
} from '@/state/taskTree';
import { selectNeighbourAfterRemoval, selectSingleTask } from '@/state/selectionAfterRowChange';
import { setPendingPhaseAssignmentQuestion } from '@/state/uiFields';
import { setTaskTypesVisible, touchProjectStatusDate } from '@/state/projectPatch';
import { hasMilestoneBlockingAssignments, milestoneRefusal } from '@/engine/taskMilestoneTransition';
import {
  applyManualScheduling, isManuallyScheduled, manualSchedulingRefusal, withManualScheduling, type DurationClock, type ManualSchedulingRefusal,
} from '@/utils/manualScheduling';
import { createBatchTransactions } from '@/state/runtime/createBatchTransactions';
import { refusalNotice, refusedNamesLine, refusedSetKey } from '@/state/refusalNotice';
import { headerTransfers, planDissolve } from '@/state/dissolveTasks';
import { relationAddVerdict } from '@/state/relationRules';
import {
  applyPhaseTransitions, firstChildGains, manualSchedulingRefusalNotices, milestoneRefusalNotices, phaseAssignmentQuestion, phaseRefusalNotice,
  phaseTransitionNotices, planPhaseTransitions, type PendingChild, type PhaseAssignmentChoice,
  type PhaseAssignmentMode, type PhaseTransition,
} from '@/state/structuralTransition';
import { assignInsertedWbsCodes, insertRemappedRelations, notifyRelationsSkipped } from '@/state/insertedBranch';
import { notifyHierarchyCycle, watchAncestorRelations } from '@/state/hierarchyRelationNotice';
import {
  hierarchyChangeVerdict, hierarchyPhaseGains, moveTaskEdit, NO_HIERARCHY_CHANGE, type HierarchyEdit,
} from '@/state/hierarchyChange';
import { notifyTimephasedLoss } from '../timephasedLossNotice';
import {
  captureTriangle, changeTaskCalendar, durationEditRefusal, settleDurationAndProgressEdit,
  settleRuleChange, captureProgressWork, settleProgressWork, type RecomputedRemainingWork,
  hourSourceOf, routeFixedWorkDurationToHours,
} from '@/engine/work/workRuleApply';
import { mergeStepRecomputedWork, remainingWorkRecomputedNotice } from '../remainingWorkNotice';
import { newTaskTimeUnit, settleNewTaskMeasure } from '../newTaskMeasure';
import type { WorkRule } from '@/types/workRule';
import type { AppSlice, AppSliceFactory, NotifyInput, PhaseAssignmentQuestion, SiblingDirection } from './types';
import type { AppState } from '../appStore';
import type { StoreRuntime } from '../runtime/storeRuntime';
import { effHoursPerDay } from '@/utils/taskDuration';
import { buildTaskEditPlanEnvironment } from '../gridTransaction';
import { planTaskCellEdits } from '@/engine/taskGrid/taskEditPlan';
import { buildProgressImportPlan } from '@/services/progressImport';
import type { ProgressConflictChoices, ProgressImportPlan, ProgressOverrides, ProgressRow } from '@/services/progressImport';
import type { ProgressPlanDeps } from '@/services/progressImport';
import { notifyForeignLinksDropped } from '../foreignLinksNotice';
import { durationUnitNotices, planDurationUnitChange, type DurationUnitOutcome } from '../durationUnitBulk';
import { applyTaskUnitConversion } from '@/utils/durationUnitChange';
import type { TaskUnitConversion } from '@/utils/taskDurationInput';
import type { WorkCalendar } from '@/types/calendar';

export interface ManualSchedulingOutcome {
  changed: string[];
  refused: { id: string; name: string; refusal: ManualSchedulingRefusal }[];
}

interface PhaseAssignmentOptions {
  phaseAssignments?: PhaseAssignmentMode;
  answered?: boolean;
}

type NewTaskInput = Partial<Task> & {
  name: string;
  position?: { anchorId: string; where: 'above' | 'below' };
};

export interface TaskSlice {
  tasks: Task[];
  addTask: (task: NewTaskInput, opts?: PhaseAssignmentOptions) => string;
  addTasks: (task: NewTaskInput, count: number, opts?: PhaseAssignmentOptions) => string[];
  updateTask: (id: string, updates: Partial<Task>, opts?: { coalesceKey?: string; startEdited?: boolean }) => void;
  setTaskWorkRule: (id: string, rule: WorkRule | undefined) => void;
  setTasksManuallyScheduled: (ids: readonly string[], manual: boolean) => ManualSchedulingOutcome;
  setTasksDurationUnit: (ids: readonly string[], unit: TaskDurationUnit) => DurationUnitOutcome;
  applyDurationUnitConversion: (id: string, conversion: TaskUnitConversion, calendar: WorkCalendar) => void;
  deleteTask: (id: string) => void;
  deleteTasksBulk: (ids: readonly string[]) => void;
  dissolveTasksBulk: (ids: readonly string[]) => void;
  moveTask: (id: string, newParentId: string | null, position?: number, opts?: PhaseAssignmentOptions) => void;
  moveTaskTo: (id: string, target: { parentId: string | null; childIndex: number }, opts?: PhaseAssignmentOptions) => void;
  moveTasksTo: (ids: string[], target: { parentId: string | null; childIndex: number }, opts?: PhaseAssignmentOptions) => void;
  reorderSibling: (taskId: string, direction: SiblingDirection) => void;
  renumberWbs: () => void;
  indentTasks: (ids: string[], opts?: PhaseAssignmentOptions) => void;
  outdentTasks: (ids: string[], opts?: PhaseAssignmentOptions) => void;
  insertWbsTemplate: (template: WbsTemplate, parentId: string | null, opts?: PhaseAssignmentOptions) => string | null;
  askPhaseAssignmentQuestion: (
    question: PhaseAssignmentQuestion,
    onChoice: (choice: PhaseAssignmentChoice) => void,
    recheck: () => PhaseAssignmentQuestion | null,
  ) => void;
  answerPhaseAssignmentQuestion: (choice: PhaseAssignmentChoice | null) => void;
  setTaskProgress: (taskId: string, completion: number, opts?: { coalesceKey?: string }) => boolean;
  setActualStart: (taskId: string, date: string | undefined, opts?: { coalesceKey?: string }) => boolean;
  setActualFinish: (taskId: string, date: string | undefined, opts?: { coalesceKey?: string }) => boolean;
  enterTaskProgress: (
    taskId: string,
    edit: ProgressEdit,
    opts: { today: string; actualStart?: string; coalesceKey?: string; plannedDates?: () => PlannedProgressDates | undefined },
  ) => ProgressEntryResult;
  setTaskSplits: (
    taskId: string,
    pieces: SplitPiece[] | null,
    opts?: { coalesceKey?: string },
  ) => SplitRefusal | null;
  setTaskCalendar: (taskId: string, calendarId: string | undefined) => void;
  addExternalLink: (taskId: string, link: Omit<ExternalLink, 'id'>, planning?: IfcxPlanningRelation) => string;
  updateExternalLink: (taskId: string, linkId: string, link: Omit<ExternalLink, 'id'>, planning?: IfcxPlanningRelation) => boolean;
  removeExternalLink: (taskId: string, linkId: string) => void;
  previewProgressImport: (
    rows: readonly ProgressRow[],
    overrides?: ProgressOverrides,
    opts?: ProgressImportEntryOptions,
  ) => ProgressImportPlan;
  applyProgressImport: (
    rows: readonly ProgressRow[],
    overrides?: ProgressOverrides,
    opts?: ProgressImportEntryOptions,
  ) => ProgressImportPlan;
}

interface ProgressImportEntryOptions {
  today?: string;
  conflictChoices?: ProgressConflictChoices;
}

function progressImportDeps(s: AppState, today: string | undefined): ProgressPlanDeps {
  const statusDate = progressEntryStatusDate(s.project.statusDate, today);
  const statusDateIsToday = !s.project.statusDate;
  const baseDates = progressPlannedDates(s);
  return {
    preparePlacement: ids => progressPlacementForBatch(s, ids, statusDate),
    planEdits: (task, edits, plannedDates = baseDates) => {
      const environment = { ...buildTaskEditPlanEnvironment(s, task), plannedDates };
      const planned = planTaskCellEdits(task, edits, statusDate ? { ...environment, statusDate, statusDateIsToday } : environment);
      if (!planned.ok || !today) return planned;
      const wrote = (columnId: string) => edits.some(edit => String(edit.columnId) === columnId && !!edit.value);
      const question = actualStartQuestionFor(task, planned.value.task, statusDate, {
        actualStart: wrote('task.time.actualStart'),
        actualFinish: wrote('task.time.actualFinish'),
      }, isElapsedTask(task) ? undefined : resolveCalendar(task.calendarId, s.calendars, s.calendar),
      wrote('task.time.completion') ? () => plannedDates(task)?.earlyStart : undefined, statusDateIsToday);
      if (!question) return planned;
      return {
        ok: false,
        errors: [{
          code: 'actualStartRequired',
          messageKey: 'taskGrid.validation.actualStartRequired',
          taskId: task.id,
          value: { statusDate: question.statusDate, suggested: question.suggested, latest: question.latest },
        }],
      };
    },
  };
}

function sameExternalLink(left: ExternalLink, right: ExternalLink): boolean {
  return left.id === right.id
    && left.direction === right.direction
    && left.relType === right.relType
    && left.lagDays === right.lagDays
    && left.lagMinutes === right.lagMinutes
    && left.anchorDate === right.anchorDate
    && left.sourceMissing === right.sourceMissing
    && left.sourceRef.projectId === right.sourceRef.projectId
    && left.sourceRef.projectName === right.sourceRef.projectName
    && left.sourceRef.taskId === right.sourceRef.taskId
    && left.sourceRef.taskName === right.sourceRef.taskName
    && left.sourceRef.filePath === right.sourceRef.filePath
    && left.sourceRef.siteFileId === right.sourceRef.siteFileId
    && left.sourceVersion === right.sourceVersion
    && left.anchorReadAt === right.anchorReadAt;
}

interface TaskPlacement {
  parentId: string | null;
  index: number;
  siblingIdsAfterRemoval: string[];
}

function planTaskPlacement(
  tasks: Task[],
  id: string,
  target: { parentId: string | null; childIndex: number },
  opts: { rejectNoOp: boolean },
): TaskPlacement | null {
  const task = tasks.find(t => t.id === id);
  if (!task) return null;

  const newParentId = target.parentId;
  if (newParentId !== null && !tasks.some(t => t.id === newParentId)) return null;

  if (newParentId !== null && isSelfOrDescendant(tasks, newParentId, id)) return null;

  const oldParentId = task.parentId;
  const oldParent = oldParentId ? tasks.find(t => t.id === oldParentId) : undefined;
  const newParent = newParentId ? tasks.find(t => t.id === newParentId) : undefined;

  const siblingIdsAfterRemoval = newParent
    ? newParent.childIds.filter(cid => cid !== id)
    : tasks.filter(t => !t.parentId && t.id !== id).map(t => t.id);
  const index = Math.max(0, Math.min(target.childIndex, siblingIdsAfterRemoval.length));

  if (opts.rejectNoOp && newParentId === oldParentId) {
    const curIdx = oldParent
      ? oldParent.childIds.indexOf(id)
      : tasks.filter(t => !t.parentId).map(t => t.id).indexOf(id);
    if (index === curIdx) return null;
  }

  return { parentId: newParentId, index, siblingIdsAfterRemoval };
}

function applyTaskPlacement(tasks: Task[], id: string, plan: TaskPlacement): void {
  const task = tasks.find(t => t.id === id);
  if (!task) return;
  detachFromParent(tasks, id);
  attachToParent(tasks, id, plan.parentId, plan.index);

  const rawIdx = tasks.findIndex(t => t.id === id);
  const [node] = tasks.splice(rawIdx, 1);
  if (plan.index >= plan.siblingIdsAfterRemoval.length) {
    const lastSiblingId = plan.siblingIdsAfterRemoval[plan.siblingIdsAfterRemoval.length - 1];
    const lastSiblingRawIdx = lastSiblingId ? tasks.findIndex(t => t.id === lastSiblingId) : -1;
    if (lastSiblingRawIdx >= 0) tasks.splice(lastSiblingRawIdx + 1, 0, node);
    else tasks.push(node);
  } else {
    const anchorId = plan.siblingIdsAfterRemoval[plan.index];
    const anchorRawIdx = tasks.findIndex(t => t.id === anchorId);
    if (anchorRawIdx >= 0) tasks.splice(anchorRawIdx, 0, node);
    else tasks.push(node);
  }
}

function dissolveSummaryHeader(s: AppState, id: string): string[] {
  const before = currentAppState(s);
  const transfers = headerTransfers(before.tasks, before.sequences, id);
  const summary = s.tasks.find(task => task.id === id);
  if (!summary) return [];
  for (const link of summary.externalLinks ?? []) {
    const targets = link.direction === 'predecessor' ? transfers.first : transfers.last;
    for (const targetId of targets) {
      const target = s.tasks.find(task => task.id === targetId);
      if (!target) continue;
      target.externalLinks = [...(target.externalLinks ?? []), { ...link, id: generateId('extlink') }];
      Object.assign(target, normalizeTaskDates(target, s));
    }
  }
  const parentId = summary.parentId ?? null;
  const siblings = parentId
    ? (s.tasks.find(task => task.id === parentId)?.childIds ?? [])
    : s.tasks.filter(task => !task.parentId).map(task => task.id);
  let childIndex = siblings.indexOf(id) + 1;
  for (const childId of [...summary.childIds]) {
    const plan = planTaskPlacement(s.tasks, childId, { parentId, childIndex }, { rejectNoOp: false });
    if (!plan) continue;
    applyTaskPlacement(s.tasks, childId, plan);
    childIndex += 1;
  }
  removeTaskSubtrees(s, [id]);

  const after = currentAppState(s);
  const sequences = [...after.sequences];
  const name = (taskId: string) => after.tasks.find(task => task.id === taskId)?.name ?? '?';
  const refused: string[] = [];
  for (const relation of transfers.relations) {
    const verdict = relationAddVerdict(after.tasks, sequences, relation);
    if (verdict.ok) {
      const added = { ...relation, id: generateId('seq') };
      sequences.push(added);
      appendSequences(s, [added]);
    } else if (verdict.reason !== 'duplicate') {
      refused.push(`${name(relation.predecessorId)} → ${name(relation.successorId)}`);
    }
  }
  return refused;
}

function moveTaskToEdit(id: string, target: { parentId: string | null; childIndex: number }): HierarchyEdit {
  return (tasks) => {
    const task = tasks.find(t => t.id === id);
    if (!task) return NO_HIERARCHY_CHANGE;
    const oldParentId = task.parentId;
    const plan = planTaskPlacement(tasks, id, target, { rejectNoOp: true });
    if (!plan) return NO_HIERARCHY_CHANGE;
    applyTaskPlacement(tasks, id, plan);
    return { changed: true, reparented: plan.parentId !== oldParentId };
  };
}

function moveTasksToEdit(ids: string[], target: { parentId: string | null; childIndex: number }): HierarchyEdit {
  return (tasks) => {
    const geselecteerd = new Set(ids.filter(id => tasks.some(t => t.id === id)));
    const parentOf = (id: string) => tasks.find(t => t.id === id)?.parentId;
    const heeftGeselecteerdeVoorouder = (id: string): boolean => {
      for (const voorouder of ancestorIds(id, parentOf)) if (geselecteerd.has(voorouder)) return true;
      return false;
    };
    const teVerplaatsen = [...geselecteerd].filter(id => !heeftGeselecteerdeVoorouder(id));
    if (teVerplaatsen.length === 0) return NO_HIERARCHY_CHANGE;

    const order = flattenOrder(tasks).map(t => t.id);
    const gesorteerd = teVerplaatsen.sort((a, b) => order.indexOf(a) - order.indexOf(b));

    if (target.parentId !== null) {
      const groep = new Set(gesorteerd);
      if (groep.has(target.parentId)) return NO_HIERARCHY_CHANGE;
      for (const voorouder of ancestorIds(target.parentId, parentOf)) if (groep.has(voorouder)) return NO_HIERARCHY_CHANGE;
    }

    let changed = false;
    let reparented = false;
    let vorigeId: string | null = null;
    for (const id of gesorteerd) {
      const task = tasks.find(t => t.id === id);
      if (!task) continue;

      let childIndex = target.childIndex;
      if (vorigeId !== null) {
        const siblingsZonderId = siblingIds(tasks, target.parentId).filter(x => x !== id);
        const vorigeIdx = siblingsZonderId.indexOf(vorigeId);
        childIndex = vorigeIdx >= 0 ? vorigeIdx + 1 : siblingsZonderId.length;
      }

      const oudeOuder = task.parentId;
      const plan = planTaskPlacement(tasks, id, { parentId: target.parentId, childIndex }, { rejectNoOp: false });
      if (!plan) continue;

      const curIdx = siblingIds(tasks, oudeOuder).indexOf(id);
      if (plan.parentId !== oudeOuder || plan.index !== curIdx) {
        applyTaskPlacement(tasks, id, plan);
        changed = true;
        if (plan.parentId !== oudeOuder) reparented = true;
      }
      vorigeId = id;
    }
    return { changed, reparented };
  };
}

export function indentEdit(ids: string[]): HierarchyEdit {
  return (tasks) => {
    const selected = new Set(ids);
    let changed = false;
    const order = flattenOrder(tasks).map(t => t.id);
    const byId = new Map<string, Task>();
    for (const task of tasks) if (!byId.has(task.id)) byId.set(task.id, task);
    const previousSibling = new Map<string | null, { id: string; index: number }>();
    const visitedAt = new Map<string | null, number>();
    for (let index = 0; index < order.length; index++) {
      const id = order[index];
      const task = byId.get(id);
      if (!task) continue;
      const parentIndex = visitedAt.get(task.parentId) ?? -1;
      visitedAt.set(id, index);
      if (!selected.has(id)) {
        previousSibling.set(task.parentId, { id, index });
        continue;
      }
      const candidate = previousSibling.get(task.parentId);
      if (!candidate?.id || candidate.index < parentIndex) continue;
      detachFromParent(tasks, id, byId);
      attachToParent(tasks, id, candidate.id, undefined, byId);
      changed = true;
    }
    return { changed, reparented: changed };
  };
}

export function outdentEdit(ids: string[]): HierarchyEdit {
  return (tasks) => {
    const order = flattenOrder(tasks).map(t => t.id);
    const sorted = [...ids].sort((a, b) => order.indexOf(b) - order.indexOf(a));
    let changed = false;
    for (const id of sorted) {
      const task = tasks.find(t => t.id === id);
      if (!task || !task.parentId) continue;
      const parent = tasks.find(t => t.id === task.parentId);
      if (!parent) continue;

      const parentSiblingIds = parent.parentId
        ? (tasks.find(t => t.id === parent.parentId)?.childIds ?? [])
        : tasks.filter(t => !t.parentId).map(t => t.id);
      const parentIdx = parentSiblingIds.indexOf(parent.id);
      const childIndex = parentIdx >= 0 ? parentIdx + 1 : parentSiblingIds.length;

      const plan = planTaskPlacement(
        tasks, id, { parentId: parent.parentId, childIndex }, { rejectNoOp: false },
      );
      if (!plan) continue;
      applyTaskPlacement(tasks, id, plan);
      changed = true;
    }
    return { changed, reparented: changed };
  };
}

export function phaseAssignmentQuestionForTaskDialog(
  state: Pick<AppState, 'tasks' | 'resources' | 'assignments'>,
  taskId: string | null,
  parentId: string | null,
  draft: PendingChild,
): PhaseAssignmentQuestion | null {
  if (taskId === null) {
    const childId = 'nieuwe-taak';
    return phaseAssignmentQuestion(
      state, firstChildGains(state.tasks, [{ childId, parentId }]), new Map([[childId, draft]]),
    );
  }
  return phaseAssignmentQuestion(
    state, hierarchyPhaseGains(state.tasks, moveTaskEdit(taskId, parentId)), new Map([[taskId, draft]]),
  );
}

type SliceSet = Parameters<AppSlice<TaskSlice>>[0];
type SliceGet = Parameters<AppSlice<TaskSlice>>[1];

function applyHierarchyEdit(
  runtime: StoreRuntime,
  set: SliceSet,
  get: SliceGet,
  edit: HierarchyEdit,
  staleWhen: 'always' | 'on-reparent',
  opts: PhaseAssignmentOptions | undefined,
  ask: AskPhaseAssignments,
): void {
  const before = get();
  const verdict = hierarchyChangeVerdict(before, edit);
  if (!verdict.ok) {
    notifyHierarchyCycle(before, verdict.cycle);
    return;
  }
  if (!verdict.changed) return;
  const mode = opts?.phaseAssignments ?? 'ask';
  const gains = hierarchyPhaseGains(before.tasks, edit);
  if (mode === 'ask') {
    const question = phaseAssignmentQuestion(before, gains);
    if (question) {
      ask(
        question,
        choice => applyHierarchyEdit(runtime, set, get, edit, staleWhen, { phaseAssignments: choice, answered: true }, ask),
        () => phaseAssignmentQuestion(get(), hierarchyPhaseGains(get().tasks, edit)),
      );
      return;
    }
  }
  const phasePlan = planPhaseTransitions(before, gains, undefined, mode === 'ask' ? 'move' : mode);
  if (!phasePlan.ok) {
    get().notify(phaseRefusalNotice(before, phasePlan.refusal));
    return;
  }
  const outcome = emptyOutcome();
  const reportAncestorRelations = watchAncestorRelations(before);
  runtime.mutate(set, (s) => {
    edit(s.tasks);
    if (s.project.wbsAutoNumber) applyWbsNumbering(s.tasks);
    settlePhaseTransitions(s, phasePlan.transitions, outcome, opts);
      return { stale: staleWhen === 'always' || verdict.reparented };
    });
  finishStructural(get, outcome);
  reportAncestorRelations(get());
  get().recomputeViewRows();
}

export { applyProgressInvariants };

export function planStoredProgressEdit(
  state: Pick<AppState, 'project' | 'calendar' | 'calendars'>,
  task: Task, edit: ProgressEdit, ctx: Omit<ProgressEntryContext, 'statusDate' | 'calendar'>,
): ProgressEntryPlan {
  const plan = planProgressEntry(task, edit, { ...ctx, statusDate: state.project.statusDate,
    calendar: resolveCalendar(task.calendarId, state.calendars, state.calendar) });
  if (!plan.ok || !plan.change) return plan;
  const normalized = normalizeTaskDates(plan.change.task, state);
  if (sameValue(task, normalized) && !plan.change.statusDateToday) return { ok: true, change: null };
  clearLevelingGaps(normalized);
  return { ok: true, change: { ...plan.change, task: normalized } };
}

function commitProgressEdit(
  s: AppState,
  taskId: string,
  edit: ProgressEdit,
  ctx: Omit<ProgressEntryContext, 'statusDate'>,
): ProgressEntryResult & { statusDateToday?: string; applied?: boolean } {
  const index = taskIndexById(s, taskId);
  const task = s.tasks[index] as Task | undefined;
  if (!task) return { ok: true };
  if (isSummaryTask(task)) return { ok: false, reason: 'summaryTask' };
  const base = originalAppState(s);
  const plannedDates = ctx.plannedDates
    ?? (() => base ? liveProgressPlannedDates(base)(task) : progressPlannedDates(s)(task));
  const plan = planStoredProgressEdit(s, task, edit, { ...ctx, plannedDates });
  if (!plan.ok) return plan;
  if (!plan.change) return { ok: true };
  const progressWork = captureProgressWork(task, s);
  const { task: updated, statusDateToday } = plan.change;
  if (statusDateToday) touchProjectStatusDate(s, statusDateToday);
  task.time = updated.time;
  task.status = updated.status;
  if (task.splitGaps !== updated.splitGaps) task.splitGaps = updated.splitGaps;
  settleProgressWork(task, taskAssignmentDrafts(s, task.id), progressWork);
  return statusDateToday ? { ok: true, statusDateToday, applied: true } : { ok: true, applied: true };
}

interface StructuralOutcome {
  notices: NotifyInput[];
  lostSteering: number;
  assignmentsMoved: boolean;
}

type AskPhaseAssignments = (
  question: PhaseAssignmentQuestion,
  onChoice: (choice: PhaseAssignmentChoice) => void,
  recheck: () => PhaseAssignmentQuestion | null,
) => void;
const emptyOutcome = (): StructuralOutcome => ({ notices: [], lostSteering: 0, assignmentsMoved: false });

function settlePhaseTransitions(
  s: AppState,
  transitions: readonly PhaseTransition[],
  outcome: StructuralOutcome,
  opts: PhaseAssignmentOptions | undefined,
): void {
  if (transitions.length === 0) return;
  outcome.lostSteering += applyPhaseTransitions(s, transitions).length;
  outcome.notices.push(...phaseTransitionNotices(s, transitions, { announceMoves: !opts?.answered }));
  if (transitions.some(t => t.assignmentIds.length > 0)) outcome.assignmentsMoved = true;
}

function notifyRecomputedWork(
  runtime: StoreRuntime,
  get: () => AppState,
  fresh: readonly RecomputedRemainingWork[],
  coalesceKey: string | undefined,
): void {
  if (!coalesceKey) {
    const notice = remainingWorkRecomputedNotice(fresh);
    if (notice) get().notify(notice);
    return;
  }
  const carried = runtime.coalescedRecomputedWork(coalesceKey);
  if (carried.length === 0 && fresh.length === 0) return;
  const s = get();
  const { items, notify } = mergeStepRecomputedWork(carried, fresh,
    (id) => s.assignments.find((a) => a.id === id)?.remainingWorkMinutes);
  runtime.setCoalescedRecomputedWork(coalesceKey, items);
  const notice = remainingWorkRecomputedNotice(notify, { dedupeKey: `remaining-work:${coalesceKey}` });
  if (notice) s.notify(notice);
}

function finishStructural(get: () => AppState, outcome: StructuralOutcome): void {
  for (const notice of outcome.notices) get().notify(notice);
  if (outcome.lostSteering > 0) notifyTimephasedLoss(get().notify, get().activeDocumentId, outcome.lostSteering);
  if (outcome.assignmentsMoved) get().recomputeResourceLoad();
}

export const createTaskSlice: AppSliceFactory<TaskSlice> = (runtime) => (set, get, store) => {
  let pendingPhaseChoice: ((choice: PhaseAssignmentChoice) => void) | null = null;
  let recheckPhaseQuestion: (() => PhaseAssignmentQuestion | null) | null = null;
  const askPhaseAssignments: AskPhaseAssignments = (question, onChoice, recheck) => {
    pendingPhaseChoice = onChoice;
    recheckPhaseQuestion = recheck;
    set((s) => { setPendingPhaseAssignmentQuestion(s, question); });
  };

  const writeProgress = (
    taskId: string, edit: ProgressEdit, ctx: Omit<ProgressEntryContext, 'statusDate'>,
    opts?: { coalesceKey?: string },
  ): ProgressEntryResult => {
    const before = get();
    let result: ReturnType<typeof commitProgressEdit> = { ok: true };
    runtime.mutate(set, (s) => {
      result = commitProgressEdit(s, taskId, edit, ctx);
      if (!result.applied) return false;
    }, { coalesceKey: opts?.coalesceKey, stale: true });
    if (!result.ok) return result;
    get().recomputeViewRows();
    if (result.statusDateToday) {
      get().notify(statusDateSetTodayNotice(result.statusDateToday, get().ui.dateNotation));
    }
    carryLiveProgressPlan(before, get(), taskId);
    return { ok: true };
  };

  return {
  tasks: [],

  askPhaseAssignmentQuestion: askPhaseAssignments,

  answerPhaseAssignmentQuestion: (choice) => {
    const asked = get().ui.pendingPhaseAssignmentQuestion;
    if (asked === null) return;
    const run = pendingPhaseChoice;
    const recheck = recheckPhaseQuestion;
    pendingPhaseChoice = null;
    recheckPhaseQuestion = null;
    set((s) => { setPendingPhaseAssignmentQuestion(s, null); });
    if (choice === null || !run) return;
    if (JSON.stringify(recheck?.() ?? null) !== JSON.stringify(asked)) {
      get().notify(refusalNotice({ messageKey: 'notifications.phaseQuestionOutdated', dedupeKey: 'phase-question-outdated' }));
      return;
    }
    run(choice);
  },

  addTask: (partial, opts) => get().addTasks(partial, 1, opts)[0] ?? '',

  addTasks: (partial, count, opts) => {
    const ids = Array.from({ length: count }, () => generateId('task'));
    const pending = new Map<string, PendingChild>(ids.map(id => [id, {
      name: partial.name, isMilestone: !!partial.isMilestone, hasChildren: false,
    }]));
    const outcome = emptyOutcome();
    const mode = opts?.phaseAssignments ?? 'ask';
    const asked: { question: PhaseAssignmentQuestion | null } = { question: null };
    let refused = false;
    const recheck = () => {
      const st = get();
      const anchor = partial.position ? st.tasks.find(t => t.id === partial.position!.anchorId) : undefined;
      const parentId = anchor ? anchor.parentId : (partial.parentId || null);
      return phaseAssignmentQuestion(st, firstChildGains(st.tasks, ids.map(childId => ({ childId, parentId }))), pending);
    };
    runtime.mutate(set, (s) => {
      const anchorTask = partial.position
        ? s.tasks.find(t => t.id === partial.position!.anchorId)
        : undefined;
      const parentId = anchorTask ? anchorTask.parentId : (partial.parentId || null);
      const parentTask = parentId ? s.tasks.find(t => t.id === parentId) : undefined;

      const gains = firstChildGains(s.tasks, ids.map(childId => ({ childId, parentId })));
      if (mode === 'ask') {
        asked.question = phaseAssignmentQuestion(s, gains, pending);
        if (asked.question) return false;
      }
      const phasePlan = planPhaseTransitions(s, gains, pending, mode === 'ask' ? 'move' : mode);
      if (!phasePlan.ok) {
        outcome.notices.push(phaseRefusalNotice(s, phasePlan.refusal, pending));
        refused = true;
        return false;
      }


      const now = newTaskStart(s) || localTodayIso();
      const effectiveNewTaskCalendar = resolveCalendar(partial.calendarId, s.calendars, s.calendar);
      const created = ids.map((id) => {
        const initialTime = mergeTaskTime(createDefaultTaskTime(
          now,
          partial.isMilestone ? 0 : 5,
          newTaskTimeUnit(s.project),
          effectiveNewTaskCalendar,
        ), partial.time);
        deriveScheduleDurationFromMinutes(initialTime, effHoursPerDay(effectiveNewTaskCalendar));

        const task = buildNewTask(partial, {
          id, parentId, parentTask, constructionMode: s.ui.constructionMode, time: initialTime,
        });
        const madeHours = settleNewTaskMeasure(task, s.project, partial.time?.durationUnit !== undefined, effHoursPerDay(effectiveNewTaskCalendar));
        seedNewHourTaskFinish(task, madeHours ? undefined : partial.time, effectiveNewTaskCalendar);
        Object.assign(task, normalizeTaskDates(task, s));
        rememberProvisionalStart(s, task, partial.time?.scheduleStart);
        return task;
      });
      if (partial.workRule !== undefined) setTaskTypesVisible(s, true);

      if (anchorTask) {
        const anchorIdx = s.tasks.findIndex(t => t.id === anchorTask.id);
        const insertAt = partial.position!.where === 'above' ? anchorIdx : anchorIdx + 1;
        s.tasks.splice(insertAt, 0, ...created);
      } else {
        s.tasks.push(...created);
      }

      if (parentId) {
        const parent = s.tasks.find(t => t.id === parentId);
        if (parent) {
          if (anchorTask) {
            const anchorChildIdx = parent.childIds.indexOf(anchorTask.id);
            const insertAt = anchorChildIdx >= 0
              ? (partial.position!.where === 'above' ? anchorChildIdx : anchorChildIdx + 1)
              : parent.childIds.length;
            parent.childIds.splice(insertAt, 0, ...ids);
          } else {
            parent.childIds.push(...ids);
          }
        }
      }

      if (s.project.wbsAutoNumber || !partial.wbsCode) assignInsertedWbsCodes(s, ids);

      settlePhaseTransitions(s, phasePlan.transitions, outcome, opts);
    }, { stale: true });
    if (asked.question) {
      askPhaseAssignments(asked.question, (choice) => {
        get().addTasks(partial, count, { phaseAssignments: choice, answered: true });
      }, recheck);
      return [];
    }
    finishStructural(get, outcome);
    if (refused) return [];
    get().recomputeViewRows();
    return ids;
  },

  updateTask: (id, updates, opts) => {
    let lostTimephasedGuidance = false;
    let refusedNotices: NotifyInput[] = [];
    let recomputedWork: RecomputedRemainingWork[] = [];
    runtime.mutate(set, (s) => {
      const idx = taskIndexById(s, id);
      if (idx < 0) return false;
      const task = s.tasks[idx];
      if (updates.time && 'scheduleStart' in updates.time && isNaN(parseDate(updates.time.scheduleStart ?? '').getTime())) {
        updates = { ...updates, time: { ...updates.time, scheduleStart: task.time.scheduleStart } };
      }
      if (updates.isMilestone === true && !task.isMilestone) {
        const refusal = milestoneRefusal({
          hasChildren: isSummaryTask(task),
          hasAssignments: hasMilestoneBlockingAssignments(id, s.assignments, s.resources),
        });
        if (refusal) {
          refusedNotices = milestoneRefusalNotices([{ id: task.id, name: task.name, refusal }]);
          return false;
        }
      }
      const explicitMode = 'manuallyScheduled' in updates;
      let requestedManual = isManuallyScheduled(task);
      if (explicitMode) {
        const { manuallyScheduled, ...others } = updates;
        updates = others;
        requestedManual = manuallyScheduled === true;
      }
      let mode: boolean | null = requestedManual !== isManuallyScheduled(task) ? requestedManual : null;
      if (requestedManual) {
        const asAutomatic = (shape: Task) => ({ ...shape, manuallyScheduled: undefined });
        const refusal = manualSchedulingRefusal(asAutomatic({ ...task, ...updates }), true);
        if (refusal && (mode !== null || refusal !== manualSchedulingRefusal(asAutomatic(task), true))) {
          if (explicitMode) {
            refusedNotices = manualSchedulingRefusalNotices([{ id: task.id, name: task.name, refusal }]);
            return false;
          }
          mode = false;
        }
      }
      const clock: DurationClock = {
        calendar: resolveCalendar(task.calendarId, s.calendars, s.calendar),
        workdayDurationMeasure: effectiveSchedulingOptions(s.project).workdayDurationMeasure === true,
      };
      const base = mode === null ? task : normalizeTaskDates(withManualScheduling(task, mode, clock), s);
      updates = calendarChangePatch(base, updates);
      const next = normalizeTaskDates(mergeTaskUpdate(base, updates), s);
      if (updates.time && routeFixedWorkDurationToHours(next, base.time, next.time, s.project.defaultWorkRule,
        taskCalendarHoursPerDay(next, s.calendars, s.calendar))) {
        updates = { ...updates, time: { ...updates.time, ...hourSourceOf(next.time) } };
      }
      updates = normalizeTaskPatch(updates, next);
      const replaceStart = (opts?.startEdited || base.time.scheduleStart !== next.time.scheduleStart)
        && taskHasActiveTimephasedSteering(base);
      if (!replaceStart && sameValue(base, next)) {
        if (mode === null) return false;
        applyManualScheduling(task, mode, clock);
        Object.assign(task, normalizeTaskDates(task, s));
        return { stale: true };
      }
      let keepsRecordedMode = mode === null && s.datesAsRecorded && changesOnlyDateNeutralFields(base, next);
      if (taskTriggerChanges(base, next).timeBase) {
        const refusal = durationEditRefusal(base, next.time, taskCalendarHoursPerDay(next, s.calendars, s.calendar));
        if (refusal) {
          refusedNotices = [durationBelowDoneWorkNotice(task)];
          return false;
        }
      }
      if (mode !== null) {
        applyManualScheduling(task, mode, clock);
        Object.assign(task, normalizeTaskDates(task, s));
      }
      const { time, workRule, calendarId, ...rest } = updates;
      const finishBasis = hourInputFinishBasis(task);
      if ('calendarId' in updates && task.calendarId !== calendarId) {
        lostTimephasedGuidance = changeTaskCalendar(task, calendarId, s.assignments, s);
      }
      const afterRest = mergeTaskUpdate(task, time ? { ...rest, time } : rest);
      const changes = taskTriggerChanges(task, afterRest);
      const contourHpd = taskCalendarHoursPerDay(task, s.calendars, s.calendar);
      const triangle = changes.timeBase ? captureTriangle(task, s.assignments, s) : null;
      const progressWork = time ? captureProgressWork(task, s) : null;
      const timeBefore = { ...task.time };
      Object.assign(task, rest);
      if (time) task.time = afterRest.time;
      if (replaceStart) {
        lostTimephasedGuidance = applyTimephasedStartEdit(task) || lostTimephasedGuidance;
        keepsRecordedMode = false;
      }
      if (changes.timeBase) {
        const duration = settleDurationAndProgressEdit(task, timeBefore, s.assignments, s, triangle, progressWork, contourHpd, {
          explicitRemaining: time,
          statusDate: s.project.statusDate,
          calendar: resolveCalendar(task.calendarId, s.calendars, s.calendar),
          workdayDurationMeasure: effectiveSchedulingOptions(s.project).workdayDurationMeasure === true,
          keepWork: contourKeepsWork(task, s.project.defaultWorkRule),
        });
        lostTimephasedGuidance = duration.timephasedLost || lostTimephasedGuidance;
        recomputedWork = duration.recomputedWork;
      } else settleProgressWork(task, s.assignments, progressWork);
      if ('workRule' in updates && task.workRule !== workRule) {
        if (settleRuleChange(task, s.assignments, s, workRule).durationUnitChanged) keepsRecordedMode = false;
        if (workRule !== undefined) setTaskTypesVisible(s, true);
      }
      reconcileP6SuspendResume(task);
      if (changes.levelingGaps || replaceStart) clearLevelingGaps(task);
      reconcileHourInputFinish(task, finishBasis, resolveCalendar(task.calendarId, s.calendars, s.calendar),
        effectiveSchedulingOptions(s.project).workdayDurationMeasure === true);
      Object.assign(task, normalizeTaskDates(task, s));
      return { stale: !keepsRecordedMode };
    }, { coalesceKey: opts?.coalesceKey });
    for (const notice of refusedNotices) get().notify(notice);
    if (lostTimephasedGuidance) notifyTimephasedLoss(get().notify, get().activeDocumentId, 1);
    notifyRecomputedWork(runtime, get, recomputedWork, opts?.coalesceKey);
    get().recomputeViewRows();
  },

  setTaskWorkRule: (id, rule) => {
    runtime.mutate(set, (s) => {
      const task = s.tasks.find(t => t.id === id);
      if (!task || task.workRule === rule) return false;
      const { durationUnitChanged } = settleRuleChange(task, s.assignments, s, rule);
      setTaskTypesVisible(s, true);
      return { stale: durationUnitChanged };
    });
    get().recomputeResourceLoad();
    get().recomputeViewRows();
  },

  setTasksManuallyScheduled: (ids, manual) => {
    const { tasks } = get();
    const byId = new Map(tasks.map(task => [task.id, task]));
    const outcome: ManualSchedulingOutcome = { changed: [], refused: [] };
    const targets: string[] = [];
    for (const id of new Set(ids)) {
      const task = byId.get(id);
      if (!task || isManuallyScheduled(task) === manual) continue;
      const refusal = manualSchedulingRefusal(task, manual);
      if (refusal) outcome.refused.push({ id, name: task.name, refusal });
      else targets.push(id);
    }
    const apply = (id: string) => get().updateTask(id, { manuallyScheduled: manual ? true : undefined });
    if (targets.length === 1) apply(targets[0]);
    else if (targets.length > 1) {
      createBatchTransactions({ store, runtime }).withTransaction(() => { for (const id of targets) apply(id); });
    }
    const after = new Map(get().tasks.map(task => [task.id, task]));
    outcome.changed = targets.filter(id => (after.get(id)?.manuallyScheduled === true) === manual);
    for (const notice of manualSchedulingRefusalNotices(outcome.refused)) get().notify(notice);
    return outcome;
  },

  setTasksDurationUnit: (ids, unit) => {
    const { conversions, outcome } = planDurationUnitChange(get(), ids, unit);
    let lost = 0;
    if (conversions.length > 0) {
      runtime.mutate(set, (s) => {
        for (const { id, conversion, calendar } of conversions) {
          const idx = taskIndexById(s, id);
          if (idx >= 0 && applyTaskUnitConversion(s.tasks[idx], conversion, calendar)) lost++;
        }
        return { stale: true };
      });
    }
    if (lost > 0) notifyTimephasedLoss(get().notify, get().activeDocumentId, lost);
    for (const notice of durationUnitNotices(outcome)) get().notify(notice);
    get().recomputeViewRows();
    return outcome;
  },

  applyDurationUnitConversion: (id, conversion, calendar) => {
    let lost = false;
    runtime.mutate(set, (s) => {
      const idx = taskIndexById(s, id);
      if (idx < 0) return false;
      lost = applyTaskUnitConversion(s.tasks[idx], conversion, calendar);
      return { stale: true };
    });
    if (lost) notifyTimephasedLoss(get().notify, get().activeDocumentId, 1);
    get().recomputeViewRows();
  },

  setTaskSplits: (taskId, pieces, opts) => {
    let lostTimephasedGuidance = false;
    let recomputedWork: RecomputedRemainingWork[] = [];
    let refusal: SplitRefusal | null = null;
    let notice: NotifyInput | undefined;
    runtime.mutate(set, (s) => {
      const task = s.tasks.find(t => t.id === taskId);
      if (!task) { refusal = 'not-editable'; return false; }
      const outcome = applyTaskSplits(s, task, pieces);
      if (typeof outcome === 'string') {
        refusal = outcome;
        if (refusal === 'before-completed-work') notice = durationBelowDoneWorkNotice(task);
        return false;
      }
      lostTimephasedGuidance = outcome.timephasedLost;
      recomputedWork = outcome.recomputedWork;
    }, { coalesceKey: opts?.coalesceKey, stale: true });
    if (notice) get().notify(notice);
    if (lostTimephasedGuidance) notifyTimephasedLoss(get().notify, get().activeDocumentId, 1);
    notifyRecomputedWork(runtime, get, recomputedWork, opts?.coalesceKey);
    get().recomputeViewRows();
    return refusal;
  },

  setTaskCalendar: (taskId, calendarId) => {
    let lostTimephasedGuidance = false;
    runtime.mutate(set, (s) => {
      const task = s.tasks[taskIndexById(s, taskId)] as Task | undefined;
      if (!task) return false;
      if (task.calendarId === calendarId) return false;
      const finishBasis = hourInputFinishBasis(task);
      lostTimephasedGuidance = changeTaskCalendar(task, calendarId, taskAssignmentDrafts(s, taskId), s);
      reconcileHourInputFinish(task, finishBasis, resolveCalendar(calendarId, s.calendars, s.calendar),
        effectiveSchedulingOptions(s.project).workdayDurationMeasure === true);
      Object.assign(task, normalizeTaskDates(task, s));
    }, { stale: true });
    if (lostTimephasedGuidance) notifyTimephasedLoss(get().notify, get().activeDocumentId, 1);
    get().recomputeViewRows();
  },

  addExternalLink: (taskId, link, planning) => {
    const id = generateId('extlink');
    runtime.mutate(set, (s) => {
      const task = s.tasks.find((t) => t.id === taskId);
      if (!task) return false;
      const full: ExternalLink = { ...link, id };
      task.externalLinks = [...(task.externalLinks ?? []), full];
      Object.assign(task, normalizeTaskDates(task, s));
      if (planning) relateToOtherPlanning(s, id, planning);
    }, { stale: true });
    get().recomputeViewRows();
    return id;
  },

  updateExternalLink: (taskId, linkId, link, planning) => {
    let found = false;
    let changed = false;
    runtime.mutate(set, (s) => {
      const task = s.tasks.find((t) => t.id === taskId);
      const index = task?.externalLinks?.findIndex(candidate => candidate.id === linkId) ?? -1;
      if (!task?.externalLinks || index < 0) return false;
      found = true;
      const current = task.externalLinks[index];
      const next = normalizeTaskDates({
        ...task,
        externalLinks: task.externalLinks.map((candidate, candidateIndex) => (
          candidateIndex === index ? { ...link, id: linkId } : candidate
        )),
      }, s);
      const relation = s.ifcxReferences?.planningRelations?.[linkId];
      const relationChanged = !!planning && (relation?.sequence !== planning.sequence || relation?.task !== planning.task);
      if (sameExternalLink(current, next.externalLinks![index]) && !relationChanged) return false;
      Object.assign(task, next);
      if (planning && relationChanged) relateToOtherPlanning(s, linkId, planning);
      changed = true;
    }, { stale: true });
    if (changed) get().recomputeViewRows();
    return found;
  },

  removeExternalLink: (taskId, linkId) => {
    runtime.mutate(set, (s) => {
      const task = s.tasks.find((t) => t.id === taskId);
      if (!task || !task.externalLinks) return false;
      const next = task.externalLinks.filter((l) => l.id !== linkId);
      if (next.length === task.externalLinks.length) return false;
      task.externalLinks = next.length > 0 ? next : undefined;
    }, { stale: true });
    get().recomputeViewRows();
  },

  deleteTask: (id) => {
    const before = get();
    const { viewRows: rowsBefore, selectedTaskIds: selectedBefore, ui: { gridActiveRowKey } } = before;
    runtime.mutate(set, (s) => {
      const task = s.tasks.find(t => t.id === id);
      if (!task) return false;
      removeTaskSubtrees(s, [id]);
      if (s.project.wbsAutoNumber) applyWbsNumbering(s.tasks);
    }, { stale: true });
    get().recomputeViewRows();
    set((s) => { selectNeighbourAfterRemoval(s, rowsBefore, selectedBefore, gridActiveRowKey); });
    notifyForeignLinksDropped(store, before, before.nextHistorySequence);
  },

  deleteTasksBulk: (ids) => {
    const frozen = [...ids];
    if (frozen.length === 0) return;
    if (frozen.length === 1) {
      get().deleteTask(frozen[0]);
      return;
    }

    const before = get();
    const { viewRows: rowsBefore, selectedTaskIds: selectedBefore, ui: { gridActiveRowKey } } = before;
    runtime.mutate(set, (s) => {
      const existing = new Set(s.tasks.map((task) => task.id));
      const roots = frozen.filter((id) => existing.has(id));
      if (roots.length === 0) return false;
      removeTaskSubtrees(s, roots);
      if (s.project.wbsAutoNumber) applyWbsNumbering(s.tasks);
    }, { stale: true });
    get().recomputeViewRows();
    set((s) => { selectNeighbourAfterRemoval(s, rowsBefore, selectedBefore, gridActiveRowKey); });
    notifyForeignLinksDropped(store, before, before.nextHistorySequence);
  },

  dissolveTasksBulk: (ids) => {
    const existing = new Set(get().tasks.map(task => task.id));
    const known = ids.filter(id => existing.has(id));
    if (known.length === 0) return;
    const before = get();
    const headerOnly = before.ui.dissolveSummaryMode === 'header';
    const refused: string[] = [];
    runtime.mutate(set, (s) => {
      let roots = known;
      if (headerOnly) {
        const position = new Map(flattenOrder(s.tasks).map((task, index) => [task.id, index] as const));
        const isSummary = (id: string) => (s.tasks.find(task => task.id === id)?.childIds.length ?? 0) > 0;
        const headers = known.filter(isSummary).sort((x, y) => (position.get(x) ?? 0) - (position.get(y) ?? 0));
        for (const id of headers) refused.push(...dissolveSummaryHeader(s, id));
        roots = known.filter(id => !headers.includes(id));
      }
      if (roots.length > 0) {
        const plain = currentAppState(s);
        const plan = planDissolve(plain.tasks, plain.sequences, roots);
        removeTaskSubtrees(s, roots);
        appendSequences(s, plan.bridges.map(bridge => ({ ...bridge, id: generateId('seq') })));
        for (const { taskId, link } of plan.externalBridges) {
          const target = s.tasks.find(task => task.id === taskId);
          if (!target) continue;
          target.externalLinks = [...(target.externalLinks ?? []), { ...link, id: generateId('extlink') }];
          Object.assign(target, normalizeTaskDates(target, s));
        }
        refused.push(...plan.refused);
      }
      if (s.project.wbsAutoNumber) applyWbsNumbering(s.tasks);
    }, { stale: true });
    get().recomputeViewRows();
    notifyForeignLinksDropped(store, before, before.nextHistorySequence);
    if (refused.length > 0) {
      get().notify(refusalNotice({
        messageKey: 'notifications.relationsSkippedOnDissolve',
        params: { count: refused.length },
        detailLines: refusedNamesLine(refused, 'relations'),
        dedupeKey: refusedSetKey('dissolve', refused),
      }));
    }
  },

  moveTask: (id, newParentId, position, opts) => {
    applyHierarchyEdit(runtime, set, get, moveTaskEdit(id, newParentId, position), 'always', opts, askPhaseAssignments);
  },

  moveTaskTo: (id, target, opts) => {
    applyHierarchyEdit(runtime, set, get, moveTaskToEdit(id, target), 'on-reparent', opts, askPhaseAssignments);
  },

  moveTasksTo: (ids, target, opts) => {
    applyHierarchyEdit(runtime, set, get, moveTasksToEdit(ids, target), 'on-reparent', opts, askPhaseAssignments);
  },

  indentTasks: (ids, opts) => {
    applyHierarchyEdit(runtime, set, get, indentEdit(ids), 'always', opts, askPhaseAssignments);
  },

  outdentTasks: (ids, opts) => {
    applyHierarchyEdit(runtime, set, get, outdentEdit(ids), 'always', opts, askPhaseAssignments);
  },

  reorderSibling: (taskId, direction) => {
    runtime.mutate(set, (s) => {
      const task = s.tasks.find(t => t.id === taskId);
      if (!task) return false;

      if (task.parentId) {
        const parent = s.tasks.find(t => t.id === task.parentId);
        if (!parent) return false;
        const idx = parent.childIds.indexOf(taskId);
        if (idx < 0) return false;
        const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (swapIdx < 0 || swapIdx >= parent.childIds.length) return false;
        const otherId = parent.childIds[swapIdx];

        const tmp = parent.childIds[idx];
        parent.childIds[idx] = parent.childIds[swapIdx];
        parent.childIds[swapIdx] = tmp;

        const rawIdx = s.tasks.findIndex(t => t.id === taskId);
        const [node] = s.tasks.splice(rawIdx, 1);
        const otherRawIdx = s.tasks.findIndex(t => t.id === otherId);
        if (direction === 'up') {
          s.tasks.splice(otherRawIdx, 0, node);
        } else {
          s.tasks.splice(otherRawIdx + 1, 0, node);
        }
      } else {
        const rootIds = s.tasks.filter(t => !t.parentId).map(t => t.id);
        const idx = rootIds.indexOf(taskId);
        const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (swapIdx < 0 || swapIdx >= rootIds.length) return false;

        const otherId = rootIds[swapIdx];
        const absA = s.tasks.findIndex(t => t.id === taskId);
        const absB = s.tasks.findIndex(t => t.id === otherId);

        const tmp = s.tasks[absA];
        s.tasks[absA] = s.tasks[absB];
        s.tasks[absB] = tmp;
      }

      if (s.project.wbsAutoNumber) applyWbsNumbering(s.tasks);
    });
    get().recomputeViewRows();
  },

  renumberWbs: () => {
    runtime.mutate(set, (s) => {
      applyWbsNumbering(s.tasks);
    });
    get().recomputeViewRows();
  },

  insertWbsTemplate: (template, parentId, opts) => {
    if (template.tasks.length === 0) return null;
    let newRootId: string | null = null;
    let skippedRelations: string[] = [];
    const outcome = emptyOutcome();
    const mode = opts?.phaseAssignments ?? 'ask';
    const asked: { question: PhaseAssignmentQuestion | null } = { question: null };
    let recheck: () => PhaseAssignmentQuestion | null = () => null;
    runtime.mutate(set, (s) => {
      const idMap = new Map<string, string>();
      for (const tt of template.tasks) idMap.set(tt.id, generateId('task'));

      const root = [...template.tasks].reverse().find(tt => tt.parentId === null);
      const pending = new Map<string, PendingChild>();
      if (root) {
        pending.set(idMap.get(root.id)!, {
          name: root.name,
          isMilestone: root.isMilestone,
          hasChildren: template.tasks.some(c => c.parentId === root.id),
        });
      }
      const gains = firstChildGains(s.tasks, [...pending.keys()].map(childId => ({ childId, parentId })));
      if (mode === 'ask') {
        asked.question = phaseAssignmentQuestion(s, gains, pending);
        recheck = () => phaseAssignmentQuestion(
          get(), firstChildGains(get().tasks, [...pending.keys()].map(childId => ({ childId, parentId }))), pending,
        );
        if (asked.question) return false;
      }
      const phasePlan = planPhaseTransitions(s, gains, pending, mode === 'ask' ? 'move' : mode);
      if (!phasePlan.ok) {
        outcome.notices.push(phaseRefusalNotice(s, phasePlan.refusal, pending));
        return false;
      }


      const startDate = newTaskStart(s) || localTodayIso();

      for (const tt of template.tasks) {
        const id = idMap.get(tt.id)!;
        const parent = tt.parentId ? idMap.get(tt.parentId)! : parentId;
        if (tt.parentId === null) newRootId = id;
        const task = normalizeTaskDates({
          id,
          name: tt.name,
          description: tt.description,
          wbsCode: '',
          taskType: tt.taskType,
          status: 'NOT_STARTED',
          isMilestone: tt.isMilestone,
          priority: 500,
          parentId: parent ?? null,
          childIds: template.tasks.filter(c => c.parentId === tt.id).map(c => idMap.get(c.id)!),
          time: createDefaultTaskTime(startDate, tt.isMilestone ? 0 : tt.durationDays, 'days'),
          resourceIds: [],
        }, s);
        rememberProvisionalStart(s, task);
        s.tasks.push(task);
      }
      if (parentId && newRootId) {
        const parent = s.tasks.find(t => t.id === parentId);
        if (parent) parent.childIds.push(newRootId);
      }
      skippedRelations = insertRemappedRelations(s, template.sequences, idMap);
      assignInsertedWbsCodes(s, idMap.values());

      if (newRootId) selectSingleTask(s, newRootId);
      settlePhaseTransitions(s, phasePlan.transitions, outcome, opts);
    }, { stale: true });
    if (asked.question) {
      askPhaseAssignments(asked.question, (choice) => {
        get().insertWbsTemplate(template, parentId, { phaseAssignments: choice, answered: true });
      }, recheck);
      return null;
    }
    finishStructural(get, outcome);
    get().recomputeViewRows();
    notifyRelationsSkipped(get().notify, skippedRelations, 'relations-skipped-on-insert-template');
    return newRootId;
  },

  setTaskProgress: (taskId, raw, opts) =>
    writeProgress(taskId, { field: 'completion', value: raw }, {}, opts).ok,

  setActualStart: (taskId, date, opts) =>
    writeProgress(taskId, { field: 'actualStart', value: date }, {}, opts).ok,

  setActualFinish: (taskId, date, opts) =>
    writeProgress(taskId, { field: 'actualFinish', value: date }, {}, opts).ok,

  enterTaskProgress: (taskId, edit, opts) =>
    writeProgress(taskId, edit, { today: opts.today, actualStart: opts.actualStart, plannedDates: opts.plannedDates }, opts),

  previewProgressImport: (rows, overrides, opts) => {
    const s = get();
    return buildProgressImportPlan(rows, s.tasks, progressImportDeps(s, opts?.today), overrides, opts?.conflictChoices);
  },

  applyProgressImport: (rows, overrides, opts) => {
    let plan!: ProgressImportPlan;
    let statusDateToday: string | undefined;
    runtime.mutate(set, (s) => {
      const live = originalAppState(s) ?? s;
      plan = buildProgressImportPlan(rows, live.tasks, progressImportDeps(live, opts?.today), overrides, opts?.conflictChoices);
      if (plan.appliedCount === 0 || plan.unresolvedConflictCount > 0) return false;
      if (!s.project.statusDate && opts?.today
        && plan.rows.some(row => row.outcome === 'apply' && row.plannedTask && hasRecordedProgress(row.plannedTask.time))) {
        touchProjectStatusDate(s, opts.today);
        statusDateToday = opts.today;
      }
      for (const row of plan.rows) {
        if (row.outcome !== 'apply') continue;
        const index = s.tasks.findIndex((t) => t.id === row.taskId);
        if (index >= 0) {
          const progressWork = captureProgressWork(s.tasks[index], s);
          s.tasks[index] = normalizeTaskDates(row.plannedTask!, s);
          settleProgressWork(s.tasks[index], s.assignments, progressWork);
        }
      }
    }, { stale: true });
    get().recomputeViewRows();
    if (statusDateToday) get().notify(statusDateSetTodayNotice(statusDateToday, get().ui.dateNotation));
    return plan;
  },
  };
};
