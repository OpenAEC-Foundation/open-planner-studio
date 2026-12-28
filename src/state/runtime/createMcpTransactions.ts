import { newTaskStart, rememberProvisionalStart } from '../finishAdvice';
import { errorText } from '@/utils/errors';
import { changesOnlyDateNeutralFields, changesPlanningDates } from '../taskDateChanges';
import { markDateMutation } from '../scheduleStale';
import { isAutoCalcHeld } from '../editHold';
import { beginRecordedDateEdit, endRecordedDateEdit, keepsRecordedDates, recordedDateRuleChange } from '../recordedDateEditGate';
import { assertMinuteModelTaskDates, normalizeTaskDates, normalizeTaskPatch } from '../migrations/minuteModel';
import type { AppState, AppStoreContext } from '../appStore';
import { attachToParent, isSelfOrDescendant, removeTaskSubtrees, reparentTask } from '@/state/taskTree';
import {
  applyPhaseTransitions, describePhaseRefusal, describePhaseTransitions, firstChildGains, phaseTransitionNotices,
  planPhaseTransitions, type PhaseAssignmentChoice, type PhaseTransitionReport,
} from '../structuralTransition';
import type { NotifyInput } from '../slices/types';
import { createSnapshot, documentDataChanged, restoreSnapshot, type Snapshot } from '../snapshot';
import { mergeDocumentDataEvents, recordingForAssistant, replaceSessionHistoryState } from '../sessionHistory';
import { relationVerdict } from '../relationRules';
import { hierarchyChangeVerdict, hierarchyPhaseGains, type HierarchyEdit } from '../hierarchyChange';
import { generateId } from '@/utils/id';
import { localTodayIso } from '@/utils/dateUtils';
import {
  buildNewTask, createDefaultTaskTime, deriveScheduleDurationFromMinutes, mergeTaskTime, mergeTaskUpdate, taskTriggerChanges,
  taskCalendarHoursPerDay, taskWorkMinutesOf, clearLevelingGaps,
  writeLevelingResult, clearLevelingOutput,
  contourKeepsWork, hourInputFinishBasis, reconcileHourInputFinish, seedNewHourTaskFinish, type HourInputFinishBasis,
} from '@/utils/taskDefaults';
import { effHoursPerDay } from '@/utils/taskDuration';
import { newTaskTimeUnit, settleNewTaskMeasure } from '../newTaskMeasure';
import { sameValue } from '@/utils/sameValue';
import { applyWbsNumbering } from '@/utils/wbs';
import { assignInsertedWbsCodes } from '../insertedBranch';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import { syncProjectCalendar } from '../syncProjectCalendar';
import { commitCalendarLibraryOn, type CalendarLibraryCommit } from '../calendarLibraryCommit';
import { notifyTimephasedLoss, notifyLevelingDelayRounded } from '../timephasedLossNotice';
import { notifyWorkRuleDurationsChanged } from '../taskTypesNotice';
import { assignmentsByTask, tasksOnCalendar } from '../calendarTasks';
import type { McpTransactionLease } from './storeRuntime';
import type { DurationType, Task, TaskTime, TimephasedContourPeriod } from '@/types/task';
import {
  acceptedAssignmentPatch, acceptedCostAmount, acceptedCostResourcePatch, applyAssignmentCost, isCostAssignment,
  settleCostResourceFields,
  applyAssignmentPatch, contoursAfterEdit, insertAssignment, insertResource,
  purgeResource, relocateAssignment, removeAssignment,
} from '../assignmentMutations';
import { applyTaskSplits, taskSplitRefusal } from '../splitMutations';
import type { SplitPiece, SplitRefusal } from '@/engine/scheduler/splitEdit';
import type { Sequence } from '@/types/sequence';
import type { WorkCalendar } from '@/types/calendar';
import { isValidUnits, type Resource, type ResourceAssignment, type ResourceCurve } from '@/types/resource';
import type { Project } from '@/types/project';
import type { CustomTaskTypeDraft } from '@/types/taskType';
import { enteringDocument } from '@/services/taskTypes/customTaskTypeColors';
import type { LevelingResult } from '@/engine/scheduler/ResourceLeveler';
import { applyProjectPatch, type ClearableProjectKey, type ProjectPatchOutcome } from '../projectPatch';
import { customTaskTypeClashes } from '@/services/taskTypes/customTaskTypeRules';
import { isThenable } from '@/utils/guards';
import { isSummaryTask } from '@/utils/taskHierarchy';
import { reconcileP6SuspendResume } from '@/utils/p6SuspendResume';
import {
  captureCalendarChange, captureTriangle, changeTaskCalendar, durationEditRefusal, planWorkEdit, commitTrianglePlan, settleDurationAndProgressEdit,
  captureProgressWork, settleProgressWork, syncAssignmentWorkToContour,
  settleCalendarChange, settleDurationAftermath, settleRuleChange,
  hourSourceOf, routeFixedWorkDurationToHours,
  type DurationEditProgress, type RecomputedRemainingWork,
} from '@/engine/work/workRuleApply';
import { remainingWorkRecomputedNotice } from '../remainingWorkNotice';
import { notifyOtherWorkChanged, type AssignmentEdit } from '../otherWorkNotice';
import { notifyForeignLinksDropped } from '../foreignLinksNotice';
import type { WorkRule } from '@/types/workRule';
import { markDocumentEdited } from '@/state/documentEdited';

export type McpTransactionResult<T> =
  | {
    ok: true; value: T; timephasedGuidanceLost: number;
    remainingWorkRecomputed: readonly RecomputedRemainingWork[];
  }
  | { ok: false; error: string };

type Synchronous<T> = T extends PromiseLike<unknown> ? never : T;

export interface TransactionRunOptions {
  by: 'person' | 'assistant';
  calculate?: boolean;
  coalesceKey?: string;
}

export interface McpTransactions {
  run<T>(fn: () => Synchronous<T>, opts?: TransactionRunOptions): McpTransactionResult<T>;
  undoGroup<T>(by: TransactionRunOptions['by'], fn: () => Promise<T>): Promise<T>;
  deferSchedule<T>(fn: () => Promise<T>): Promise<T>;
  settleDeferredSchedule(): boolean;
  settleStoreEdits(fromSequence: number): boolean;
  draft: McpDraft;
  isActive(): boolean;
}

export interface PhaseAssignmentRun {
  choice?: PhaseAssignmentChoice;
  notices?: NotifyInput[];
}

export type BulkTaskItem = Partial<Omit<Task, 'time'>> & {
  time?: Partial<TaskTime>;
  name: string;
  tempId: string;
  position?: number;
};

type McpDurationProgressOutcome =
  | { refused: Extract<DurationEditProgress, { refused: true }> }
  | { progress: Extract<DurationEditProgress, { refused: false }> }
  | null;

const progressFieldsOf = (
  { completion, actualStart, actualFinish, remainingTime, remainingMinutes, progressBeforeRecalculation }: TaskTime,
): Partial<TaskTime> => ({ completion, actualStart, actualFinish, remainingTime, remainingMinutes, progressBeforeRecalculation });

function createMcpDraft(
  context: AppStoreContext,
  activeLease: () => McpTransactionLease,
  recordAssignmentEdit: (edit: Omit<AssignmentEdit, 'sequence'>) => void,
  recordAssignmentDates: (taskIds: readonly string[], durationChanged: boolean) => void,
) {
  const { store, runtime } = context;
  const recordTimephasedLoss = (taskId: string): void => {
    runtime.recordMcpTimephasedLoss(activeLease(), taskId);
  };
  const recordRecomputedWork = (items: readonly RecomputedRemainingWork[]): void => {
    runtime.recordMcpRecomputedWork(activeLease(), items);
  };

  const afterTriangleDurationChange = (
    s: { calendars: WorkCalendar[]; calendar: WorkCalendar; project: Pick<Project, 'defaultWorkRule'>; resources: Resource[] },
    task: Task,
    oldWorkMinutes: number,
    finishBasis: HourInputFinishBasis,
  ): void => {
    if (settleDurationAftermath(task, s, oldWorkMinutes, finishBasis)) recordTimephasedLoss(task.id);
  };

  const rawDraft = {
  addTask(partial: Partial<Omit<Task, 'time'>> & { name: string; time?: Partial<TaskTime> }): string {
    const id = generateId('task');
    store.setState((s) => {
      const now = newTaskStart(s) || localTodayIso();
      const parentId = partial.parentId ?? null;
      const parentTask = parentId !== null ? s.tasks.find((t) => t.id === parentId) : undefined;
      if (parentId !== null && !parentTask) {
        throw new Error(`draft.addTask: unknown parentId '${parentId}'`);
      }
      const newCalendar = resolveCalendar(partial.calendarId, s.calendars, s.calendar);
      const time = mergeTaskTime(createDefaultTaskTime(now, partial.isMilestone ? 0 : 5, newTaskTimeUnit(s.project), newCalendar), partial.time);
      deriveScheduleDurationFromMinutes(time, effHoursPerDay(newCalendar));
      const task = buildNewTask(partial, {
        id, parentId, parentTask, constructionMode: s.ui.constructionMode, time,
      });
      const madeHours = settleNewTaskMeasure(task, s.project, partial.time?.durationUnit !== undefined,
        taskCalendarHoursPerDay(task, s.calendars, s.calendar));
      seedNewHourTaskFinish(task, madeHours ? undefined : partial.time, resolveCalendar(task.calendarId, s.calendars, s.calendar));
      if (partial.workRule !== undefined) s.taskTypesVisible = true;

      const normalized = normalizeTaskDates(task, s);
      rememberProvisionalStart(s, normalized, partial.time?.scheduleStart);
      s.tasks.push(normalized);
      if (parentId) attachToParent(s.tasks, id, parentId);

      if (s.project.wbsAutoNumber || !partial.wbsCode) assignInsertedWbsCodes(s, [id]);

      markDocumentEdited(s);
    });
    return id;
  },

  addTasks(items: BulkTaskItem[], phaseReport?: PhaseTransitionReport[], phase: PhaseAssignmentRun = {}): Map<string, string> {
    const leafIdsBefore = new Set(store.getState().tasks.filter((t) => t.childIds.length === 0).map((t) => t.id));

    const tempIds = new Set<string>();
    for (const item of items) {
      if (tempIds.has(item.tempId)) {
        throw new Error(`draft.addTasks: duplicate tempId '${item.tempId}' within the call`);
      }
      tempIds.add(item.tempId);
    }

    const existingIds = new Set(store.getState().tasks.map((t) => t.id));
    for (const item of items) {
      const p = item.parentId ?? null;
      if (p !== null && !existingIds.has(p) && !tempIds.has(p)) {
        throw new Error(
          `draft.addTasks: unknown parentId '${p}' (no existing task id and no tempId from the call)`,
        );
      }
    }

    for (const item of items) {
      if (item.isMilestone && (item.time?.scheduleDuration ?? 0) > 0) {
        throw new Error(
          `draft.addTasks: milestone '${item.tempId}' may not have a duration > 0 (scheduleDuration=${item.time?.scheduleDuration})`,
        );
      }
    }

    const byTempId = new Map(items.map((it) => [it.tempId, it]));
    const visitState = new Map<string, 1 | 2>();
    const sorted: BulkTaskItem[] = [];
    const visit = (item: BulkTaskItem) => {
      const st = visitState.get(item.tempId);
      if (st === 2) return;
      if (st === 1) throw new Error(`draft.addTasks: loop in tempId parents around '${item.tempId}'`);
      visitState.set(item.tempId, 1);
      const p = item.parentId ?? null;
      if (p !== null && tempIds.has(p)) visit(byTempId.get(p)!);
      visitState.set(item.tempId, 2);
      sorted.push(item);
    };
    for (const item of items) visit(item);

    const idMap = new Map<string, string>();
    for (const item of sorted) {
      const { tempId, position: _position, parentId, ...taskFields } = item;
      const rawParent = parentId ?? null;
      const resolvedParent =
        rawParent !== null && idMap.has(rawParent) ? idMap.get(rawParent)! : rawParent;
      const realId = rawDraft.addTask({ ...taskFields, parentId: resolvedParent });
      idMap.set(tempId, realId);
    }

    const positioned = items.filter((it) => it.position !== undefined);
    if (positioned.length > 0) {
    store.setState((s) => {
        for (const item of positioned) {
          const id = idMap.get(item.tempId)!;
          const task = s.tasks.find((t) => t.id === id);
          if (!task) continue;
          const pos = item.position!;

          if (task.parentId) {
            const parent = s.tasks.find((t) => t.id === task.parentId);
            if (!parent) continue;
            const curChild = parent.childIds.indexOf(id);
            if (curChild >= 0) parent.childIds.splice(curChild, 1);
            const clamped = Math.max(0, Math.min(pos, parent.childIds.length));
            parent.childIds.splice(clamped, 0, id);
            const curArr = s.tasks.findIndex((t) => t.id === id);
            const [obj] = s.tasks.splice(curArr, 1);
            const nextId = parent.childIds[clamped + 1];
            let insertAt: number;
            if (nextId !== undefined) {
              insertAt = s.tasks.findIndex((t) => t.id === nextId);
            } else {
              const prevId = parent.childIds[clamped - 1];
              insertAt =
                prevId !== undefined
                  ? s.tasks.findIndex((t) => t.id === prevId) + 1
                  : s.tasks.findIndex((t) => t.id === task.parentId) + 1;
            }
            s.tasks.splice(insertAt, 0, obj);
          } else {
            const curArr = s.tasks.findIndex((t) => t.id === id);
            const [obj] = s.tasks.splice(curArr, 1);
            const rootIds = s.tasks.filter((t) => !t.parentId).map((t) => t.id);
            const clamped = Math.max(0, Math.min(pos, rootIds.length));
            const nextRootId = rootIds[clamped];
            const insertAt =
              nextRootId !== undefined ? s.tasks.findIndex((t) => t.id === nextRootId) : s.tasks.length;
            s.tasks.splice(insertAt, 0, obj);
          }
        }
        if (s.project.wbsAutoNumber) applyWbsNumbering(s.tasks);
        markDocumentEdited(s);
      });
    }

    store.setState((s) => {
      const gains = s.tasks
        .filter((t) => leafIdsBefore.has(t.id) && t.childIds.length > 0)
        .map((t) => ({ phaseId: t.id, childIds: [...t.childIds] }));
      if (gains.length === 0) return;
      const plan = planPhaseTransitions(s, gains, undefined, phase.choice);
      if (!plan.ok) throw new Error(describePhaseRefusal(s, plan.refusal));
      for (const lostId of applyPhaseTransitions(s, plan.transitions)) recordTimephasedLoss(lostId);
      phaseReport?.push(...describePhaseTransitions(s, plan.transitions));
      phase.notices?.push(...phaseTransitionNotices(s, plan.transitions, { announceMoves: !phase.choice }));
    });

    return idMap;
  },

  moveTask(id: string, newParentId: string | null, position?: number, phase: PhaseAssignmentRun = {}): PhaseTransitionReport[] {
    let reports: PhaseTransitionReport[] = [];
    store.setState((s) => {
      if (!s.tasks.some((t) => t.id === id)) throw new Error(`draft.moveTask: unknown task '${id}'`);
      if (newParentId !== null) {
        if (!s.tasks.some((t) => t.id === newParentId)) throw new Error(`draft.moveTask: unknown parent '${newParentId}'`);
        if (isSelfOrDescendant(s.tasks, newParentId, id)) {
          throw new Error(`draft.moveTask: '${id}' cannot go under itself or one of its own descendants`);
        }
      }
      const plan = planPhaseTransitions(s, firstChildGains(s.tasks, [{ childId: id, parentId: newParentId }]), undefined, phase.choice);
      if (!plan.ok) throw new Error(describePhaseRefusal(s, plan.refusal));
      reparentTask(s.tasks, id, newParentId, position);
      if (s.project.wbsAutoNumber) applyWbsNumbering(s.tasks);
      for (const lostId of applyPhaseTransitions(s, plan.transitions)) recordTimephasedLoss(lostId);
      reports = describePhaseTransitions(s, plan.transitions);
      phase.notices?.push(...phaseTransitionNotices(s, plan.transitions, { announceMoves: !phase.choice }));
      markDocumentEdited(s);
    });
    return reports;
  },

  applyHierarchyEdit(edit: HierarchyEdit): { changed: boolean; phaseTransitions: PhaseTransitionReport[] } {
    let outcome = { changed: false, phaseTransitions: [] as PhaseTransitionReport[] };
    store.setState((s) => {
      const verdict = hierarchyChangeVerdict(s, edit);
      if (!verdict.ok) throw new Error(`circular dependency detected: ${verdict.cycle.join(' → ')}`);
      if (!verdict.changed) return;
      const plan = planPhaseTransitions(s, hierarchyPhaseGains(s.tasks, edit));
      if (!plan.ok) throw new Error(describePhaseRefusal(s, plan.refusal));
      edit(s.tasks);
      if (s.project.wbsAutoNumber) applyWbsNumbering(s.tasks);
      for (const lostId of applyPhaseTransitions(s, plan.transitions)) recordTimephasedLoss(lostId);
      outcome = { changed: true, phaseTransitions: describePhaseTransitions(s, plan.transitions) };
      markDocumentEdited(s);
    });
    return outcome;
  },

  addSequence(seq: Omit<Sequence, 'id'>): string | null {
    const id = generateId('seq');
    let result: string | null = null;
    store.setState((s) => {
      const lookup = (tid: string) => s.tasks.find((t) => t.id === tid);
      if (!relationVerdict(lookup, s.sequences, seq).ok) return;
      s.sequences.push({ ...seq, id });
      markDocumentEdited(s);
      result = id;
    });
    return result;
  },

  updateTaskFields(id: string, updates: Partial<Task>): McpDurationProgressOutcome {
    let outcome: McpDurationProgressOutcome = null;
    store.setState((s) => {
      const idx = s.tasks.findIndex((t) => t.id === id);
      if (idx < 0) return;
      const task = s.tasks[idx];
      const next = normalizeTaskDates(mergeTaskUpdate(task, updates), s);
      if (updates.time && routeFixedWorkDurationToHours(next, task.time, next.time, s.project.defaultWorkRule,
        taskCalendarHoursPerDay(next, s.calendars, s.calendar))) {
        updates = { ...updates, time: { ...updates.time, ...hourSourceOf(next.time) } };
      }
      updates = normalizeTaskPatch(updates, next);
      if (sameValue(task, next)) return;
      const dateNeutralPatch = changesOnlyDateNeutralFields(task, next);
      if (taskTriggerChanges(task, next).timeBase) {
        const refusal = durationEditRefusal(task, next.time, taskCalendarHoursPerDay(next, s.calendars, s.calendar));
        if (refusal) { outcome = { refused: refusal }; return; }
      }
      const { time, workRule, calendarId, ...rest } = updates;
      const finishBasis = hourInputFinishBasis(task);
      let lost = 'calendarId' in updates && task.calendarId !== calendarId
        && changeTaskCalendar(task, calendarId, s.assignments, s);
      const afterRest = mergeTaskUpdate(task, time ? { ...rest, time } : rest);
      const changes = taskTriggerChanges(task, afterRest);
      const contourHpd = taskCalendarHoursPerDay(task, s.calendars, s.calendar);
      const triangle = changes.timeBase ? captureTriangle(task, s.assignments, s) : null;
      const progressWork = time ? captureProgressWork(task, s) : null;
      const timeBefore = { ...task.time };
      Object.assign(task, rest);
      if (time) task.time = afterRest.time;
      if (changes.timeBase) {
        const duration = settleDurationAndProgressEdit(task, timeBefore, s.assignments, s, triangle, progressWork, contourHpd, {
          explicitRemaining: time,
          statusDate: s.project.statusDate,
          calendar: resolveCalendar(task.calendarId, s.calendars, s.calendar),
          workdayDurationMeasure: effectiveSchedulingOptions(s.project).workdayDurationMeasure === true,
          keepWork: contourKeepsWork(task, s.project.defaultWorkRule),
        });
        if (duration.progress && !duration.progress.refused) outcome = { progress: duration.progress };
        lost = duration.timephasedLost || lost;
        recordRecomputedWork(duration.recomputedWork);
      } else settleProgressWork(task, s.assignments, progressWork);
      if ('workRule' in updates && task.workRule !== workRule) {
        recordedDateRuleChange(context, task, dateNeutralPatch, () => settleRuleChange(task, s.assignments, s, workRule));
        if (workRule !== undefined) s.taskTypesVisible = true;
      }
      reconcileP6SuspendResume(task);
      if (lost) recordTimephasedLoss(id);
      if (changes.levelingGaps) clearLevelingGaps(task);
      reconcileHourInputFinish(task, finishBasis, resolveCalendar(task.calendarId, s.calendars, s.calendar),
        effectiveSchedulingOptions(s.project).workdayDurationMeasure === true);
      Object.assign(task, normalizeTaskDates(task, s));
      markDocumentEdited(s);
    });
    return outcome;
  },

  patchTaskFields(
    id: string,
    top: Partial<Task>,
    timePatch?: { scheduleDuration?: number; durationUnit?: 'days' | 'hours'; durationMinutes?: number; durationType?: DurationType; clearDurationMinutes?: boolean },
    progress?: Pick<Task, 'time' | 'status'>,
  ): McpDurationProgressOutcome {
    let outcome: McpDurationProgressOutcome = null;
    store.setState((s) => {
      const idx = s.tasks.findIndex((t) => t.id === id);
      if (idx < 0) return;
      const task = s.tasks[idx];
      let tp = timePatch;
      const patchTime = (base: Task['time']): Task['time'] => {
        const time = { ...base };
        if (!tp) return time;
        if (tp.scheduleDuration !== undefined) time.scheduleDuration = tp.scheduleDuration;
        if (tp.durationUnit !== undefined) time.durationUnit = tp.durationUnit;
        if (tp.durationMinutes !== undefined) time.durationMinutes = tp.durationMinutes;
        if (tp.durationType !== undefined) time.durationType = tp.durationType;
        if (tp.clearDurationMinutes) delete time.durationMinutes;
        if (top.isMilestone && !task.isMilestone && time.actualFinish) time.actualStart = time.actualFinish;
        return progress ? { ...time, ...progressFieldsOf(progress.time) } : time;
      };
      const next = normalizeTaskDates({ ...task, ...top, time: patchTime(top.time ?? task.time) }, s);
      if (routeFixedWorkDurationToHours(next, task.time, next.time, s.project.defaultWorkRule,
        taskCalendarHoursPerDay(next, s.calendars, s.calendar))) {
        tp = { ...tp, ...hourSourceOf(next.time), clearDurationMinutes: false };
      }
      top = normalizeTaskPatch(top, next);
      if (sameValue(task, next)) return;
      const dateNeutralPatch = changesOnlyDateNeutralFields(task, next);
      if (taskTriggerChanges(task, next).timeBase) {
        const refusal = durationEditRefusal(task, next.time, taskCalendarHoursPerDay(next, s.calendars, s.calendar));
        if (refusal) { outcome = { refused: refusal }; return; }
      }
      const { workRule, calendarId, ...topRest } = top;
      const finishBasis = hourInputFinishBasis(task);
      let lost = 'calendarId' in top && task.calendarId !== calendarId
        && changeTaskCalendar(task, calendarId, s.assignments, s);
      const patchedTime = patchTime(topRest.time ?? task.time);
      const changes = taskTriggerChanges(task, { ...task, ...topRest, time: patchedTime });
      const contourHpd = taskCalendarHoursPerDay(task, s.calendars, s.calendar);
      const triangle = changes.timeBase ? captureTriangle(task, s.assignments, s) : null;
      const progressWork = progress ? captureProgressWork(task, s) : null;
      const timeBefore = { ...task.time };
      Object.assign(task, topRest);
      task.time = patchedTime;
      if (progress) task.status = progress.status;
      if (changes.timeBase) {
        const duration = settleDurationAndProgressEdit(task, timeBefore, s.assignments, s, triangle, progressWork, contourHpd, {
          explicitRemaining: progress?.time ?? topRest.time,
          statusDate: s.project.statusDate,
          calendar: resolveCalendar(task.calendarId, s.calendars, s.calendar),
          workdayDurationMeasure: effectiveSchedulingOptions(s.project).workdayDurationMeasure === true,
          keepWork: contourKeepsWork(task, s.project.defaultWorkRule),
        });
        if (!progress && duration.progress && !duration.progress.refused) outcome = { progress: duration.progress };
        lost = duration.timephasedLost || lost;
        recordRecomputedWork(duration.recomputedWork);
      } else settleProgressWork(task, s.assignments, progressWork);
      if (progress) clearLevelingGaps(task);
      if ('workRule' in top && task.workRule !== workRule) {
        recordedDateRuleChange(context, task, dateNeutralPatch, () => settleRuleChange(task, s.assignments, s, workRule));
        if (workRule !== undefined) s.taskTypesVisible = true;
      }
      reconcileP6SuspendResume(task);
      if (lost) recordTimephasedLoss(id);
      if (changes.levelingGaps) clearLevelingGaps(task);
      reconcileHourInputFinish(task, finishBasis, resolveCalendar(task.calendarId, s.calendars, s.calendar),
        effectiveSchedulingOptions(s.project).workdayDurationMeasure === true);
      Object.assign(task, normalizeTaskDates(task, s));
      markDocumentEdited(s);
    });
    return outcome;
  },

  setTaskSplits(taskId: string, pieces: SplitPiece[] | null, shortestPieceMinutes: number): SplitRefusal | null {
    let refusal: SplitRefusal | null = null;
    store.setState((s) => {
      const task = s.tasks.find((t) => t.id === taskId);
      if (!task) throw new Error(`draft.setTaskSplits: unknown taskId '${taskId}'`);
      const hoursPerDay = taskCalendarHoursPerDay(task, s.calendars, s.calendar);
      refusal = taskSplitRefusal(task, pieces, hoursPerDay, shortestPieceMinutes);
      if (refusal) return;
      const outcome = applyTaskSplits(s, task, pieces, hoursPerDay);
      if (outcome.timephasedLost) recordTimephasedLoss(taskId);
      recordRecomputedWork(outcome.recomputedWork);
      markDocumentEdited(s);
    });
    return refusal;
  },

  ensureCustomTaskType(type: CustomTaskTypeDraft): void {
    store.setState((s) => {
      const normalized = { id: type.id.trim(), name: type.name.trim(), color: type.color };
      if (!normalized.id || !normalized.name) throw new Error('draft.ensureCustomTaskType: id and name must not be empty');
      const { sameId, sameNameOtherId } = customTaskTypeClashes(s.customTaskTypes, normalized);
      if (sameId) return;
      if (sameNameOtherId) throw new Error(`draft.ensureCustomTaskType: name '${normalized.name}' already has id '${sameNameOtherId.id}'`);
      s.customTaskTypes.push(enteringDocument(normalized, s.customTaskTypes));
      markDocumentEdited(s);
    });
  },

  deleteTask(id: string): void {
    store.setState((s) => {
      if (!s.tasks.some((t) => t.id === id)) return;
      removeTaskSubtrees(s, [id]);
      if (s.project.wbsAutoNumber) applyWbsNumbering(s.tasks);
      markDocumentEdited(s);
    });
  },

  addCalendar(cal: Omit<WorkCalendar, 'id'>): string {
    const id = generateId('cal');
    store.setState((s) => {
      s.calendars.push({ ...cal, id });
      syncProjectCalendar(s);
      markDocumentEdited(s);
    });
    return id;
  },

  updateCalendar(id: string, updates: Partial<WorkCalendar>): void {
    let changed = 0;
    store.setState((s) => {
      const idx = s.calendars.findIndex((c) => c.id === id);
      if (idx < 0) throw new Error(`draft.updateCalendar: unknown calendar id '${id}'`);
      const byTask = assignmentsByTask(s.assignments);
      const affected = tasksOnCalendar(s, id).map((task) => ({ task, before: captureCalendarChange(task, byTask.get(task.id) ?? [], s) }));
      Object.assign(s.calendars[idx], updates);
      syncProjectCalendar(s);
      for (const { task, before } of affected) {
        const settled = settleCalendarChange(task, byTask.get(task.id) ?? [], before, s);
        if (settled.durationChanged) changed++;
        if (settled.timephasedLost) recordTimephasedLoss(task.id);
      }
      markDocumentEdited(s);
    });
    if (changed > 0) notifyWorkRuleDurationsChanged(context.store.getState().notify, changed);
  },

  commitCalendarLibrary(calendars: WorkCalendar[], projectCalendarId: string): boolean {
    let commit: CalendarLibraryCommit | null = null;
    store.setState((s) => {
      commit = commitCalendarLibraryOn(s, calendars, projectCalendarId);
      if (commit) markDocumentEdited(s);
    });
    const committed = commit as CalendarLibraryCommit | null;
    if (!committed) return false;
    for (const taskId of committed.lostTaskIds) recordTimephasedLoss(taskId);
    if (committed.changed > 0) notifyWorkRuleDurationsChanged(context.store.getState().notify, committed.changed);
    return true;
  },

  addResource(res: Omit<Resource, 'id'>): string {
    const id = generateId('res');
    store.setState((s) => {
      if (!isValidUnits(res.maxUnits)) {
        throw new Error(`draft.addResource: invalid maxUnits ${String(res.maxUnits)} (strictly positive required)`);
      }
      insertResource(s, res, id);
      markDocumentEdited(s);
    });
    return id;
  },

  updateResource(id: string, updates: Partial<Resource>): void {
    store.setState((s) => {
      const idx = s.resources.findIndex((r) => r.id === id);
      if (idx < 0) throw new Error(`draft.updateResource: unknown resource id '${id}'`);
      if ('maxUnits' in updates && !isValidUnits(updates.maxUnits)) {
        throw new Error(`draft.updateResource: invalid maxUnits ${String(updates.maxUnits)} (strictly positive required)`);
      }
      const { refused } = acceptedCostResourcePatch(s, s.resources[idx], updates);
      if (refused.length > 0) throw new Error(`draft.updateResource: refused for a COST resource (${refused.join(', ')})`);
      const target = s.resources[idx] as unknown as Record<string, unknown>;
      for (const [key, value] of Object.entries(updates)) {
        if (value === undefined) delete target[key];
        else target[key] = value;
      }
      settleCostResourceFields(s.resources[idx]);
      markDocumentEdited(s);
    });
  },

  removeResource(id: string): {
    removedAssignmentIds: string[];
    affectedTaskIds: string[];
    orphanedCrewMemberIds: string[];
  } {
    const report = { removedAssignmentIds: [] as string[], affectedTaskIds: [] as string[], orphanedCrewMemberIds: [] as string[] };
    store.setState((s) => {
      if (!s.resources.some((r) => r.id === id)) {
        throw new Error(`draft.removeResource: unknown resource id '${id}'`);
      }
      const doomed = s.assignments.filter((a) => a.resourceId === id);
      report.removedAssignmentIds = doomed.map((a) => String(a.id));
      report.affectedTaskIds = [...new Set(doomed.map((a) => String(a.taskId)))];
      report.orphanedCrewMemberIds = s.resources.filter((r) => r.parentId === id).map((r) => String(r.id));

      const outcome = purgeResource(s, id, 'delete');
      for (const lostTaskId of outcome.lostTaskIds) recordTimephasedLoss(lostTaskId);
      recordAssignmentDates(report.affectedTaskIds, outcome.durationChanged);
      markDocumentEdited(s);
    });
    return report;
  },

  assignResource(taskId: string, resourceId: string, unitsPerDay: number, curve?: ResourceCurve, costAmount?: number): string {
    const id = generateId('asgn');
    store.setState((s) => {
      const task = s.tasks.find((t) => t.id === taskId);
      if (!task) throw new Error(`draft.assignResource: unknown taskId '${taskId}'`);
      const cost = isCostAssignment(s, { resourceId });
      if (isSummaryTask(task) || (task.isMilestone && !cost)) {
        throw new Error(`draft.assignResource: cannot assign a resource to a milestone/summary task '${taskId}'`);
      }
      if (!isValidUnits(unitsPerDay)) {
        throw new Error(`draft.assignResource: invalid unitsPerDay ${String(unitsPerDay)} (strictly positive required)`);
      }
      const amount = cost ? acceptedCostAmount(costAmount) : undefined;
      if (amount === false || (!cost && costAmount !== undefined)) {
        throw new Error(`draft.assignResource: costAmount ${String(costAmount)} refused (only on a COST resource, finite and >= 0)`);
      }
      const assignment: ResourceAssignment = cost
        ? { id, taskId, resourceId, unitsPerDay: 1, ...(amount !== undefined ? { costAmount: amount } : {}) }
        : { id, taskId, resourceId, unitsPerDay, curve };
      const outcome = insertAssignment(s, task, assignment);
      for (const lostTaskId of outcome.lostTaskIds) recordTimephasedLoss(lostTaskId);
      recordAssignmentDates([taskId], outcome.durationChanged);
      markDocumentEdited(s);
    });
    recordAssignmentEdit({ taskId, assignmentId: id });
    return id;
  },

  updateAssignment(assignmentId: string, updates: Partial<Pick<ResourceAssignment, 'unitsPerDay' | 'curve'>>): void {
    store.setState((s) => {
      const idx = s.assignments.findIndex((a) => a.id === assignmentId);
      if (idx < 0) throw new Error(`draft.updateAssignment: unknown assignmentId '${assignmentId}'`);
      if (isCostAssignment(s, s.assignments[idx])) {
        throw new Error(`draft.updateAssignment: assignment '${assignmentId}' is on a COST resource (no unitsPerDay or curve)`);
      }
      const patch = acceptedAssignmentPatch(updates);
      if (!patch) return;
      const outcome = applyAssignmentPatch(s, s.assignments[idx], patch);
      for (const lostTaskId of outcome.lostTaskIds) recordTimephasedLoss(lostTaskId);
      recordAssignmentDates([s.assignments[idx].taskId], outcome.durationChanged);
      recordAssignmentEdit({ taskId: s.assignments[idx].taskId, assignmentId });
      markDocumentEdited(s);
    });
  },

  setAssignmentWork(assignmentId: string, remainingWorkMinutes: number): void {
    store.setState((s) => {
      const a = s.assignments.find((x) => x.id === assignmentId);
      if (!a) throw new Error(`draft.setAssignmentWork: unknown assignmentId '${assignmentId}'`);
      if (isCostAssignment(s, a)) throw new Error(`draft.setAssignmentWork: assignment '${assignmentId}' is on a COST resource (no work)`);
      const task = s.tasks.find((t) => t.id === a.taskId);
      if (!task) throw new Error(`draft.setAssignmentWork: assignment '${assignmentId}' without a task`);
      const oldWorkMinutes = taskWorkMinutesOf(task, taskCalendarHoursPerDay(task, s.calendars, s.calendar));
      const finishBasis = hourInputFinishBasis(task);
      const plan = planWorkEdit(task, s.assignments, s, assignmentId, remainingWorkMinutes);
      if (!plan) {
        throw new Error(`draft.setAssignmentWork: work ${String(remainingWorkMinutes)} refused (strictly positive required; the work rule does not apply to milestones, hammocks, summary tasks or ELAPSEDTIME tasks)`);
      }
      const { durationChanged } = commitTrianglePlan(task, s.assignments, plan);
      if (durationChanged) afterTriangleDurationChange(s, task, oldWorkMinutes, finishBasis);
      recordAssignmentDates([task.id], durationChanged);
      recordAssignmentEdit({ taskId: task.id, assignmentId });
      s.taskTypesVisible = true;
      markDocumentEdited(s);
    });
  },

  setTaskWorkRule(taskId: string, rule: WorkRule | undefined): void {
    store.setState((s) => {
      const task = s.tasks.find((t) => t.id === taskId);
      if (!task) throw new Error(`draft.setTaskWorkRule: unknown taskId '${taskId}'`);
      if (task.workRule === rule) return;
      recordedDateRuleChange(context, task, true, () => settleRuleChange(task, s.assignments, s, rule));
      if (rule !== undefined) s.taskTypesVisible = true;
      markDocumentEdited(s);
    });
  },

  setAssignmentContour(assignmentId: string, periods: TimephasedContourPeriod[] | null): void {
    store.setState((s) => {
      const a = s.assignments.find((x) => x.id === assignmentId);
      if (!a) throw new Error(`draft.setAssignmentContour: unknown assignmentId '${assignmentId}'`);
      const task = s.tasks.find((t) => t.id === a.taskId);
      if (!task) throw new Error(`draft.setAssignmentContour: assignment '${assignmentId}' without a task`);
      const edit = contoursAfterEdit(s, task, a, periods);
      if (!edit) return;
      task.timephasedContours = edit.contours;
      syncAssignmentWorkToContour(a, periods);
      recordAssignmentDates([task.id], false);
      markDocumentEdited(s);
    });
  },

  moveAssignment(assignmentId: string, newTaskId: string): void {
    store.setState((s) => {
      const assignment = s.assignments.find((a) => a.id === assignmentId);
      if (!assignment) throw new Error(`draft.moveAssignment: unknown assignmentId '${assignmentId}'`);
      const newTask = s.tasks.find((t) => t.id === newTaskId);
      if (!newTask) throw new Error(`draft.moveAssignment: unknown taskId '${newTaskId}'`);
      if (isSummaryTask(newTask) || (newTask.isMilestone && !isCostAssignment(s, assignment))) {
        throw new Error(`draft.moveAssignment: target task '${newTaskId}' is a milestone/summary task`);
      }
      const alreadyOnTarget = s.assignments.some(
        (a) => a.taskId === newTaskId && a.resourceId === assignment.resourceId,
      );
      if (alreadyOnTarget) {
        throw new Error(`draft.moveAssignment: resource '${assignment.resourceId}' is already assigned to task '${newTaskId}'`);
      }

      const oldTaskId = assignment.taskId;
      const outcome = relocateAssignment(s, assignment, newTask);
      for (const lostTaskId of outcome.lostTaskIds) recordTimephasedLoss(lostTaskId);
      recordAssignmentDates([oldTaskId, newTaskId], outcome.durationChanged);
      markDocumentEdited(s);
    });
  },

  setAssignmentCost(assignmentId: string, amount: number | undefined): void {
    store.setState((s) => {
      const a = s.assignments.find((x) => x.id === assignmentId);
      if (!a) throw new Error(`draft.setAssignmentCost: unknown assignmentId '${assignmentId}'`);
      if (!isCostAssignment(s, a)) throw new Error(`draft.setAssignmentCost: assignment '${assignmentId}' is not on a COST resource`);
      const accepted = acceptedCostAmount(amount);
      if (accepted === false) throw new Error(`draft.setAssignmentCost: invalid amount ${String(amount)} (finite and >= 0 required)`);
      if (applyAssignmentCost(a, accepted)) markDocumentEdited(s);
      recordAssignmentDates([a.taskId], false);
    });
  },

  unassignResource(assignmentId: string): void {
    store.setState((s) => {
      const removed = s.assignments.find((a) => a.id === assignmentId);
      if (!removed) throw new Error(`draft.unassignResource: unknown assignmentId '${assignmentId}'`);
      const outcome = removeAssignment(s, removed);
      for (const lostTaskId of outcome.lostTaskIds) recordTimephasedLoss(lostTaskId);
      recordAssignmentDates([removed.taskId], outcome.durationChanged);
      recordAssignmentEdit({ taskId: removed.taskId, assignmentId });
      markDocumentEdited(s);
    });
  },

  applyLeveling(write: Pick<LevelingResult, 'delays' | 'gaps' | 'delayMinutes'>, opts?: { scopeTaskIds?: string[] }): void {
    let roundedCount = 0;
    store.setState((s) => {
      roundedCount = writeLevelingResult(s.tasks, write, opts?.scopeTaskIds);
      markDocumentEdited(s);
    });
    if (roundedCount > 0) {
      const state = store.getState();
      notifyLevelingDelayRounded(state.notify, state.activeDocumentId, roundedCount);
    }
  },

  clearLeveling(): void {
    let roundedCount = 0;
    store.setState((s) => {
      for (const task of s.tasks) {
        if (clearLevelingOutput(task)) roundedCount++;
      }
      markDocumentEdited(s);
    });
    if (roundedCount > 0) {
      const state = store.getState();
      notifyLevelingDelayRounded(state.notify, state.activeDocumentId, roundedCount);
    }
  },

  setProject(updates: Partial<Project>, clear: readonly ClearableProjectKey[] = []): ProjectPatchOutcome {
    let outcome: ProjectPatchOutcome = { clampedAnchors: 0, measureChangedTaskIds: [] };
    store.setState((s) => {
      outcome = applyProjectPatch(s, updates, clear);
      markDocumentEdited(s);
    });
    return outcome;
  },
  };

  const draft = new Proxy(rawDraft, {
    get(target, property) {
      const value = Reflect.get(target, property);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        activeLease();
        return Reflect.apply(value, target, args);
      };
    },
  }) as typeof rawDraft;

  return draft;
}

export type McpDraft = ReturnType<typeof createMcpDraft>;

const MCP_EDIT_LABEL = 'MCP-bewerking';

export function createMcpTransactions(context: AppStoreContext): McpTransactions {
  const { store, runtime } = context;
  let currentLease: McpTransactionLease | null = null;

  const requireCurrentLease = (): McpTransactionLease => {
    if (!currentLease) {
      throw new Error('MCP draft requires an active run on the same factory object');
    }
    return currentLease;
  };

  let assignmentEdits: Omit<AssignmentEdit, 'sequence'>[] = [];
  let assignmentDates = { taskIds: new Set<string>(), durationChanged: false };
  const draft = createMcpDraft(context, requireCurrentLease, (edit) => { assignmentEdits.push(edit); }, (taskIds, durationChanged) => {
    for (const id of taskIds) assignmentDates.taskIds.add(id);
    if (durationChanged) assignmentDates.durationChanged = true;
  });
  const undoGroups: Record<TransactionRunOptions['by'], Map<string, string> | null> = { person: null, assistant: null };
  let coalesced: { key: string; documentId: string; eventId: string } | null = null;
  const coalescedInto = (key: string | undefined, documentId: string): string | undefined => {
    if (key === undefined || coalesced?.key !== key || coalesced.documentId !== documentId) return undefined;
    const eventId = coalesced.eventId;
    return store.getState().historyEvents.some(event => event.id === eventId && event.state === 'applied') ? eventId : undefined;
  };

  const undoGroup: McpTransactions['undoGroup'] = async (by, fn) => {
    if (undoGroups[by] !== null) return fn();
    undoGroups[by] = new Map();
    try {
      return await fn();
    } finally {
      undoGroups[by] = null;
    }
  };

  let deferrals = 0;
  const deferredDocumentIds = new Set<string>();

  const settlesNow = (state: AppState): boolean => state.scheduleStale && !state.datesAsRecorded;

  let stopWatchingSwitch: (() => void) | null = null;

  const forgetDeferred = (documentId: string): boolean => {
    const known = deferredDocumentIds.delete(documentId);
    if (deferredDocumentIds.size === 0) {
      stopWatchingSwitch?.();
      stopWatchingSwitch = null;
    }
    return known;
  };

  const settleOnReturn = (next: AppState, previous: AppState): void => {
    if (next.activeDocumentId === previous.activeDocumentId || !deferredDocumentIds.has(next.activeDocumentId)) return;
    queueMicrotask(() => {
      const state = store.getState();
      if (deferrals > 0 || currentLease !== null || isAutoCalcHeld() || !forgetDeferred(state.activeDocumentId)) return;
      if (settlesNow(state)) state.runCPM();
    });
  };

  const rememberDeferred = (documentId: string): void => {
    deferredDocumentIds.add(documentId);
    stopWatchingSwitch ??= store.subscribe(settleOnReturn);
  };

  const recalculateUnlessDeferred = (): boolean => {
    const state = store.getState();
    if (deferrals > 0) {
      rememberDeferred(state.activeDocumentId);
      return false;
    }
    state.runCPM({ withinEvent: true });
    return true;
  };

  const deferSchedule: McpTransactions['deferSchedule'] = async (fn) => {
    deferrals++;
    try {
      return await fn();
    } finally {
      deferrals--;
    }
  };

  const settleDeferredSchedule: McpTransactions['settleDeferredSchedule'] = () => {
    const state = store.getState();
    if (!forgetDeferred(state.activeDocumentId) || !settlesNow(state)) return false;
    state.runCPM({ withinEvent: true });
    return true;
  };

  const settleStoreEdits: McpTransactions['settleStoreEdits'] = (fromSequence) => {
    const before = store.getState();
    if (before.nextHistorySequence === fromSequence) return false;
    const recalculate = before.scheduleStale && !before.datesAsRecorded && recalculateUnlessDeferred();
    const documentId = before.activeDocumentId;
    const events = store.getState().historyEvents;
    const group = undoGroups.assistant;
    const merged = group && mergeDocumentDataEvents(events, documentId, fromSequence, MCP_EDIT_LABEL, group.get(documentId));
    if (!merged) return recalculate;
    group?.set(documentId, merged.id);
    if (merged.events !== events) {
      store.setState((state) => replaceSessionHistoryState(state, [...merged.events], state.nextHistorySequence));
      runtime.resetUndoCoalescing();
    }
    return recalculate;
  };

  const runTransaction = <T>(
    fn: () => Synchronous<T>,
    opts?: TransactionRunOptions,
  ): McpTransactionResult<T> => {
    const lease = runtime.enterMcpTransaction();
    currentLease = lease;
    assignmentEdits = [];
    assignmentDates = { taskIds: new Set<string>(), durationChanged: false };

    try {
      const initial = store.getState();
      const snapshot: Snapshot = createSnapshot(initial);
      beginRecordedDateEdit(context, snapshot);
      const documentId = initial.activeDocumentId;
      const previousHistory = initial.historyEvents;
      const previousSequence = initial.nextHistorySequence;
      const previousViewRows = initial.viewRows;
      const previousResourceLoad = initial.resourceLoadResult;
      const previousDirty = initial.isDirty;
      const previousPristine = initial.importPristine;
      const prevNotifications = initial.ui.notifications;

      const restoreDocument = (state: AppState): void => {
        restoreSnapshot(state, snapshot, { markDirty: false, clearImportPristine: false });
        state.viewRows = previousViewRows;
        state.resourceLoadResult = previousResourceLoad;
        state.isDirty = previousDirty;
        state.importPristine = previousPristine;
      };

      const rollback = (error: string): { ok: false; error: string } => {
        store.setState((state) => {
          restoreDocument(state);
          replaceSessionHistoryState(state, previousHistory, previousSequence);
          state.ui.notifications = prevNotifications;
        });
        runtime.resetUndoCoalescing();
        return { ok: false, error };
      };

      let value: T;
      let dataChanged = false;
      try {
        value = fn() as T;
        if (isThenable(value)) {
          throw new Error('MCP transaction callback must be strictly synchronous and may not return a Promise/thenable');
        }
        if (import.meta.env?.DEV) assertMinuteModelTaskDates(store.getState().tasks);
        dataChanged = documentDataChanged(snapshot, createSnapshot(store.getState()));

        if (dataChanged) {
          const person = opts?.by === 'person';
          const datesMoved = person
            ? assignmentDates.durationChanged || changesPlanningDates(initial, store.getState(), assignmentDates.taskIds)
            : !keepsRecordedDates(context);
          if (datesMoved) {
            store.setState(markDateMutation);
            if (!person || opts.calculate || (store.getState().ui.autoCalcCPM && !isAutoCalcHeld())) recalculateUnlessDeferred();
          }
          store.getState().recomputeViewRows();
          store.getState().recomputeResourceLoad();
        }
      } catch (error) {
        return rollback(errorText(error));
      }

      if (!dataChanged) {
        store.setState(restoreDocument);
        runtime.resetUndoCoalescing();
        return { ok: true, value, timephasedGuidanceLost: 0, remainingWorkRecomputed: [] };
      }

      runtime.resetUndoCoalescing();
      let recordedSequence: number | undefined;
      store.setState((state) => {
        const group = undoGroups[opts?.by ?? 'assistant'];
        const extend = group?.get(documentId) ?? coalescedInto(opts?.coalesceKey, documentId);
        const event = runtime.recordDocumentDataHistory(state, snapshot, documentId, MCP_EDIT_LABEL, extend, opts?.by === 'person');
        if (event && group) group.set(documentId, event.id);
        coalesced = event && opts?.coalesceKey ? { key: opts.coalesceKey, documentId, eventId: event.id } : null;
        recordedSequence = event?.sequence;
        markDocumentEdited(state);
      });
      if (recordedSequence !== undefined) {
        notifyForeignLinksDropped(store, initial, recordedSequence);
        if (assignmentEdits.length === 1) notifyOtherWorkChanged(store, { sequence: recordedSequence, ...assignmentEdits[0] });
      }
      const lostCount = runtime.countMcpTimephasedLoss(lease);
      if (lostCount > 0) {
        const state = store.getState();
        notifyTimephasedLoss(state.notify, state.activeDocumentId, lostCount);
      }
      const remainingWorkRecomputed = [...runtime.mcpRecomputedWork(lease)];
      const workNotice = remainingWorkRecomputedNotice(remainingWorkRecomputed);
      if (workNotice) store.getState().notify(workNotice);
      return { ok: true, value, timephasedGuidanceLost: lostCount, remainingWorkRecomputed };
    } finally {
      endRecordedDateEdit(context);
      currentLease = null;
      runtime.exitMcpTransaction(lease);
    }
  };

  const run: McpTransactions['run'] = <T>(fn: () => Synchronous<T>, opts?: TransactionRunOptions): McpTransactionResult<T> =>
    (opts?.by === 'assistant' ? recordingForAssistant(() => runTransaction(fn, opts)) : runTransaction(fn, opts));

  return { run, undoGroup, deferSchedule, settleDeferredSchedule, settleStoreEdits, draft, isActive: () => currentLease !== null };
}
