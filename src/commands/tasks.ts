import type { Command, CommandContext, CommandOk, CommandResult } from './command';
import { CommandError, commandError, runEdit, type ItemRejection, type MutationOutcome, type Refusal } from './runtime';
import { enrichOk, freshDates, okDirect, okEnvelope, projectEndInfo } from './helpers';
import { isTreeMode } from '@/engine/view/visibleRows';
import type { AppState } from '@/state/appStore';
import { hasEditableSelection } from '@/state/editableSelection';
import { selectNeighbourAfterRemoval } from '@/state/selectionAfterRowChange';
import { hintsUnder } from './check';
import type { BulkTaskItem, PhaseAssignmentRun } from '@/state/runtime/createMcpTransactions';
import { completionPercent, validate, progress, progressView, type ProgressPlan } from '@/state/mcpValidation';
import { withoutRepeated } from '@/utils/withoutRepeated';
import { progressCanShiftOtherTasks, progressPlannedDates, taskPlacementChanged } from '@/state/progressPlannedDates';
import {
  parseProgress,
  parseTaskFields,
  TASK_FIELDS_DOC,
  SUMMARY_DURATION_READ_ONLY,
  TASK_FIELD_SCHEMA_PROPERTIES,
  TASK_FIELD_SCHEMA_PROPERTIES_BARE,
  TASK_FIELD_HINTS,
  PROGRESS_FIELD_HINTS,
  type TaskFieldContext,
  type TaskFieldPatch,
} from './taskFields';
import type { Task, TaskTime } from '@/types/task';
import type { CustomTaskType } from '@/types/taskType';
import { isSummaryTask } from '@/utils/taskHierarchy';
import { moveTaskVerdict } from '@/state/hierarchyChange';
import { indentEdit, outdentEdit } from '@/state/slices/taskSlice';
import { milestoneRefusalNotices, type PhaseAssignmentChoice, type PhaseTransitionReport } from '@/state/structuralTransition';
import { hierarchyCycleNotice, watchAncestorRelations } from '@/state/hierarchyRelationNotice';
import { applyTimephasedStartEdit, clearLevelingGaps, createDefaultTaskTime, taskTriggerChanges } from '@/utils/taskDefaults';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import { finishDurationProgress } from '@/engine/work/workRuleApply';
import { newTaskStart } from '@/state/finishAdvice';
import { localTodayIso } from '@/utils/dateUtils';
import { ancestorIds } from '@/utils/wbs';
import { hasConcreteWorkBlocks } from '@/services/subdayIo';
import { effHoursPerDay } from '@/utils/taskDuration';
import { taskDurationUnit } from '@/engine/scheduler/duration';
import { interruptionsOf, planTaskSplits, SHORTEST_PIECE_MINUTES, type SplitPlan } from './splitFields';
import { changedTaskFields } from './taskFieldsView';
import { isRecord } from '@/utils/guards';
import { hasMilestoneBlockingAssignments, taskMilestoneTransition } from '@/engine/taskMilestoneTransition';
import { planStartEntry, rootStartIsCalculated, startConstraintAfterEdit, type StartEntry } from '@/engine/startEditConstraint';
import { startIsActual, timeWithEnteredStart } from '@/utils/taskDates';
import { hasRecordedProgress, type ActualStartQuestion } from '@/engine/progressEntry';
import { durationBelowDoneWorkNotice, statusDateSetTodayNotice } from '@/state/progressEntryNotice';
import { notifyStartEdit, type StartEditNotice } from '@/state/startConstraintNotice';
import { taskDurationUnitChange } from '@/state/durationUnitBulk';
import type { NotifyInput } from '@/state/slices/types';
import type { DurationUnitChange } from '@/utils/durationUnitChange';

const PHASE_TRANSITION_DOC = 'A task that gets its first subtask passes its assignments to the first eligible new leaf ' +
  '(`phaseTransitions`); `phaseAssignments: "remove"` removes them instead.';

const PHASE_ASSIGNMENTS_PARAM = {
  type: 'string',
  enum: ['move', 'remove'],
  description: 'What happens to the assignments of a task that gets its first subtask; default move. Ask the user.',
} as const;

const ENTRY_DATE_PARAM = { type: 'string', description: 'The user\'s status date (YYYY-MM-DD)' } as const;

function notifyAll(ctx: CommandContext, notices: readonly NotifyInput[]): void {
  if (ctx.by !== 'person') return;
  const s = ctx.app.store.getState();
  for (const notice of notices) s.notify(notice);
}

function fieldContext(
  s: AppState,
  task?: Task,
): TaskFieldContext {
  return {
    currentIsMilestone: task?.isMilestone ?? false,
    currentIsHammock: task?.isHammock === true,
    hasChildren: isSummaryTask(task),
    hasAssignments: task ? hasMilestoneBlockingAssignments(task.id, s.assignments, s.resources) : false,
    wbsAutoNumber: s.project.wbsAutoNumber === true,
    currentConstraint: task?.constraint,
    currentConstraint2: task?.constraint2,
    calendarExists: (id: string) => s.calendars.some((c) => c.id === id) || id === s.calendar.id,
    customTaskTypes: s.customTaskTypes,
    durationCalendar: (requestedId) => {
      const id = requestedId === undefined ? task?.calendarId : requestedId ?? undefined;
      const calendar = resolveCalendar(id, s.calendars, s.calendar);
      return {
        hoursPerDay: effHoursPerDay(calendar),
        hasWorkBlocks: hasConcreteWorkBlocks(calendar),
      };
    },
  };
}

interface ParsedAddItem {
  tempId: string;
  parentId?: string;
  position?: number;
  patch: TaskFieldPatch;
}

function parseAddTasks(args: unknown, state: AppState): ParsedAddItem[] | string {
  const seenTemp = new Set<string>();
  const parsed: ParsedAddItem[] = [];
  const context = fieldContext(state);
  const customTaskTypes: Pick<CustomTaskType, 'id' | 'name'>[] = [...state.customTaskTypes];
  for (const raw of (args as { tasks: (Record<string, unknown> & { tempId: string })[] }).tasks) {
    const tid = raw.tempId;
    if (seenTemp.has(tid)) return `duplicate tempId '${tid}' within the call`;
    seenTemp.add(tid);
    const { tempId: _t, parentId: _p, position: _pos, ...fields } = raw;
    void _t; void _p; void _pos;
    const res = parseTaskFields(fields, { ...context, customTaskTypes });
    if (!res.ok) return `task '${tid}': ${res.reason}`;
    if (res.patch.customTaskType) customTaskTypes.push(res.patch.customTaskType);
    if (res.patch.convertUnit) return `task '${tid}': \`durationUnit\` must be given together with \`duration\` on a new task`;
    parsed.push({
      tempId: tid,
      ...(typeof raw.parentId === 'string' ? { parentId: raw.parentId } : {}),
      ...(typeof raw.position === 'number' ? { position: raw.position } : {}),
      patch: res.patch,
    });
  }
  const parentIds = new Set(parsed.map(item => item.parentId));
  for (const item of parsed) {
    if (parentIds.has(item.tempId) && item.patch.time?.scheduleDuration !== undefined) {
      return `task '${item.tempId}': ${SUMMARY_DURATION_READ_ONLY}`;
    }
  }
  return parsed;
}

function enteredStartTime(start: string): Partial<TaskTime> {
  return { scheduleStart: start, scheduleFinish: start, earlyStart: start, earlyFinish: start, lateStart: start, lateFinish: start };
}

function addTasksCore(ctx: CommandContext, items: ParsedAddItem[], phase: PhaseAssignmentRun): MutationOutcome {
  const st = ctx.app.store.getState();
  for (const item of items) {
    if (item.patch.customTaskType) ctx.transactions.draft.ensureCustomTaskType(item.patch.customTaskType);
  }
  const defaultAnchor = newTaskStart(st) || localTodayIso();
  const bulk: BulkTaskItem[] = items.map((it) => {
    const top = it.patch.top;
    const tp = it.patch.time;
    const anchor = it.patch.start ?? defaultAnchor;
    let time: Partial<TaskTime> | undefined = it.patch.start ? enteredStartTime(it.patch.start) : undefined;
    if (tp?.scheduleDuration !== undefined) {
      const { scheduleDuration, durationMinutes, durationUnit = 'days', durationType = 'WORKTIME' } = tp;
      const nativeAmount = durationUnit === 'hours' ? (durationMinutes ?? 0) / 60 : scheduleDuration;
      time = {
        ...createDefaultTaskTime(anchor, nativeAmount, durationUnit,
          resolveCalendar(typeof top.calendarId === 'string' ? top.calendarId : undefined, st.calendars, st.calendar)),
        scheduleDuration,
        durationType,
        ...(durationMinutes !== undefined ? { durationMinutes } : {}),
      };
    } else if (tp?.durationType !== undefined) {
      time = { ...time, durationType: tp.durationType };
    }
    return {
      ...top,
      ...(it.patch.workRule ? { workRule: it.patch.workRule } : {}),
      name: top.name as string,
      tempId: it.tempId,
      ...(it.parentId !== undefined ? { parentId: it.parentId } : {}),
      ...(it.position !== undefined ? { position: it.position } : {}),
      ...(time ? { time } : {}),
    };
  });
  const phaseTransitions: PhaseTransitionReport[] = [];
  const map = ctx.transactions.draft.addTasks(bulk, phaseTransitions, phase);
  const options = effectiveSchedulingOptions(ctx.app.store.getState().project);
  for (const item of items) {
    const created = item.patch.start ? ctx.app.store.getState().tasks.find(task => task.id === map.get(item.tempId)) : undefined;
    if (!created || (created.constraint && created.constraint.type !== 'ASAP')) continue;
    const snet = startConstraintAfterEdit(created, item.patch.start!, rootStartIsCalculated(created, options));
    if (snet) ctx.transactions.draft.patchTaskFields(created.id, { constraint: snet.constraint });
  }
  return {
    data: {
      created: Object.fromEntries(map),
      ...(phaseTransitions.length > 0 ? { phaseTransitions } : {}),
    },
  };
}

const addTasks: Command = {
  id: 'task.add',
  keywords: ['activity', 'milestone', 'phase', 'work package', 'subtask', 'step'],
  description:
    'Create tasks, a nested WBS in one call (items in any order); `parentId` = a task id or a `tempId` from ' +
    'this call. Without `duration`: the project default (5 working days, or 5 hours when new tasks are in hours). One invalid item fails ' +
    `the whole call. ${PHASE_TRANSITION_DOC} Returns \`created\` (tempId → id).`,
  hints: hintsUnder('tasks', TASK_FIELD_HINTS),
  policy: 'edit',
  params: {
    type: 'object',
    properties: {
      tasks: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          required: ['tempId', 'name'],
          properties: {
            tempId: {
              type: 'string',
              pattern: '^tmp[-_]',
              description: 'Unique in the call, e.g. `tmp-foundation`.',
            },
            parentId: { type: 'string', description: 'Omitted = root.' },
            position: { type: 'integer', description: 'Index among siblings; clamped.' },
            ...TASK_FIELD_SCHEMA_PROPERTIES,
          },
          additionalProperties: false,
        },
      },
      phaseAssignments: PHASE_ASSIGNMENTS_PARAM,
    },
    required: ['tasks'],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const parsed = parseAddTasks(args, ctx.app.store.getState());
    if (typeof parsed === 'string') return commandError(ctx, 'VALIDATION', parsed);
    const phase: PhaseAssignmentRun = { choice: (args as { phaseAssignments?: PhaseAssignmentChoice }).phaseAssignments, notices: [] };
    const res = await runEdit(ctx, (): MutationOutcome => addTasksCore(ctx, parsed, phase));
    if (res.ok) notifyAll(ctx, phase.notices ?? []);
    return enrichOk(res, () => {
      const core = (res as CommandOk).data as { created: Record<string, string>; phaseTransitions?: PhaseTransitionReport[] };
      const state = ctx.app.store.getState();
      return {
        created: core.created,
        ...(core.phaseTransitions ? { phaseTransitions: core.phaseTransitions } : {}),
        tasks: freshDates(state, Object.values(core.created)),
        ...projectEndInfo(state),
      };
    });
  },
};

const FORBIDDEN_PROGRESS_IN_FIELDS = (fields: any): string | null => {
  if (fields && typeof fields === 'object') {
    if ('status' in fields) return 'use `progress`, not `fields.status`, for progress';
    const time = fields.time;
    if (time && typeof time === 'object' && ('completion' in time || 'actualStart' in time || 'actualFinish' in time)) {
      return 'use `progress`, not `fields.time.*`, for progress/actuals';
    }
  }
  return null;
};

function resolveFieldsPatch(
  state: AppState,
  id: string,
  fields: unknown,
  shown: AppState = state,
): { ok: true; patch: TaskFieldPatch | null } | { ok: false; reason: string; refusal?: Refusal } {
  const forbidden = FORBIDDEN_PROGRESS_IN_FIELDS(fields);
  if (forbidden) return { ok: false, reason: forbidden };
  const task = state.tasks.find((t) => t.id === id);
  const given = task && isRecord(fields) && Object.keys(fields).length > 0;
  const changed = given ? changedTaskFields(fields, shown.tasks.find((t) => t.id === id) ?? task, shown) : fields;
  if (given && Object.keys(changed as object).length === 0) return { ok: true, patch: null };
  const res = parseTaskFields(changed, fieldContext(state, task));
  if (res.ok) return { ok: true, patch: res.patch };
  if (!res.milestoneRefusal || !task) return { ok: false, reason: res.reason };
  return {
    ok: false,
    reason: res.reason,
    refusal: {
      refusal: 'milestone',
      notices: milestoneRefusalNotices([{ id: task.id, name: task.name, refusal: res.milestoneRefusal }]),
    },
  };
}

function rejectionOf(id: string, refused: { reason: string; refusal?: Refusal }): ItemRejection {
  return { id, reason: refused.reason, ...(refused.refusal ? { refusal: refused.refusal } : {}) };
}

function resolveProgress(shown: AppState, id: string, raw: unknown): ReturnType<typeof parseProgress> {
  const parsed = parseProgress(raw);
  const task = shown.tasks.find((t) => t.id === id);
  return parsed.ok && task ? { ...parsed, value: withoutRepeated(parsed.value, progressView(task.time)) } : parsed;
}

function classifyUpdate(
  state: AppState,
  u: { id: string; fields?: any; progress?: any },
): { executable: true } | { executable: false; rejection: ItemRejection } {
  const missing = validate.taskExists(state, u.id);
  if (missing) return { executable: false, rejection: missing };
  const hasFields = u.fields !== undefined;
  const fieldsRes = hasFields ? resolveFieldsPatch(state, u.id, u.fields) : null;
  const progRes = u.progress !== undefined ? parseProgress(u.progress) : null;
  if ((fieldsRes && fieldsRes.ok) || (progRes && progRes.ok)) return { executable: true };
  if (fieldsRes && !fieldsRes.ok) return { executable: false, rejection: rejectionOf(u.id, fieldsRes) };
  return { executable: false, rejection: { id: u.id, reason: progRes && !progRes.ok ? progRes.reason : 'no `fields` or `progress` given' } };
}

interface ProgressAdjusted {
  id: string;
  completion: number;
  remaining: number;
  durationUnit: 'days' | 'hours';
}

const round2 = (value: number) => Math.round(value * 100) / 100;

function durationBelowDoneWorkReason(refused: { done: number; unit: 'days' | 'hours' }, completion: number): string {
  const unit = refused.unit === 'hours' ? 'hours' : 'working days';
  return `the task is already ${Math.round(completion * 100)}% done (${round2(refused.done)} ${unit} of work ` +
    'done): a new duration shorter than the work done is not possible — the work done stays the same on a ' +
    `duration change. Choose a duration of at least ${round2(refused.done)} ${unit}, or adjust the progress ` +
    'first (`progress`)';
}

interface StartEditReport {
  taskId: string;
  kind: 'snet' | 'blocked';
  date?: string;
  change?: 'created' | 'updated';
  constraint?: Task['constraint'];
}

interface UpdateReport {
  updated: string[];
  progressAdjusted?: ProgressAdjusted[];
  startEdits?: StartEditReport[];
  statusDateSet?: string;
}

const UNIT_REFUSALS: Record<Exclude<DurationUnitChange['kind'], 'same' | 'change'>, string> = {
  derived: 'a milestone, summary or hammock task has a derived duration; there is no measure to convert',
  fixedWork: 'a FIXED_WORK task keeps its work in hours; it cannot be converted to days',
  stale: 'the schedule cannot be calculated right now, so the duration cannot be converted; fix the schedule first',
  notExact: 'the duration does not convert exactly to the other measure; send `duration` with `durationUnit` instead',
};

function convertDurationUnit(ctx: CommandContext, id: string, unit: 'days' | 'hours'): string | null {
  const s = ctx.app.store.getState();
  const task = s.tasks.find(t => t.id === id);
  if (!task) return null;
  const { calendar, change } = taskDurationUnitChange(s, task, unit);
  if (change.kind === 'same') return null;
  if (change.kind !== 'change') return UNIT_REFUSALS[change.kind];
  s.applyDurationUnitConversion(id, change.conversion, calendar);
  return null;
}

function startedRefusal(task: Task | undefined, patch: TaskFieldPatch, actualStartSent: boolean): string | null {
  if (patch.start === undefined || !task || !startIsActual(task) || actualStartSent) return null;
  return `the task has started (actual start ${task.time.actualStart}), so its start is the actual start: use \`progress.actualStart\``;
}

function plannedStartEntry(
  state: Pick<AppState, 'tasks' | 'sequences' | 'project'>, task: Task, start: string, explicitConstraint: boolean,
): StartEntry | null {
  return planStartEntry(state, task, start, { explicitConstraint, isHammock: task.isHammock, time: { ...task.time, actualStart: undefined } });
}

function enterStart(ctx: CommandContext, id: string, entry: StartEntry | null): StartEditReport | null {
  if (!entry) return null;
  if (entry.kind === 'blocked') return { taskId: id, kind: 'blocked', constraint: entry.constraint };
  const s = ctx.app.store.getState();
  const task = s.tasks.find(t => t.id === id);
  if (!task) return null;
  s.updateTask(id, {
    ...(entry.snet ? { constraint: entry.snet.constraint } : {}),
    time: timeWithEnteredStart(task.time, entry.anchor),
  }, { startEdited: true });
  return entry.snet ? { taskId: id, kind: 'snet', date: entry.anchor, change: entry.snet.change } : null;
}

function progressRefusal(update: { question?: ActualStartQuestion; actualFinishBeforeStart?: true }): Refusal | undefined {
  if (update.question) return { refusal: 'needsActualStart', question: update.question };
  if (update.actualFinishBeforeStart) return { refusal: 'actualFinishBeforeStart' };
  return undefined;
}

function explicitConstraintIn(top: Partial<Task>): boolean {
  return 'constraint' in top || 'constraint2' in top;
}

function prospectiveTask(
  state: AppState, task: Task, patch: TaskFieldPatch, top: Partial<Task>,
): { task: Task; start: StartEntry | null } {
  const milestone: Partial<Task> = top.isMilestone === undefined ? {} : taskMilestoneTransition(task, top.isMilestone);
  const { time: transitionTime, ...transition } = milestone;
  const time: TaskTime = { ...(transitionTime ?? task.time) };
  const { clearDurationMinutes, ...set } = patch.time ?? {};
  if (set.scheduleDuration !== undefined) time.scheduleDuration = set.scheduleDuration;
  if (set.durationUnit !== undefined) time.durationUnit = set.durationUnit;
  if (set.durationMinutes !== undefined) time.durationMinutes = set.durationMinutes;
  if (set.durationType !== undefined) time.durationType = set.durationType;
  if (clearDurationMinutes) delete time.durationMinutes;
  let patched: Task = { ...task, ...transition, ...top, time };
  const start = patch.start === undefined ? null : plannedStartEntry(
    { ...state, tasks: state.tasks.map(item => item.id === task.id ? patched : item) }, patched, patch.start, explicitConstraintIn(top),
  );
  if (start?.kind === 'anchor') {
    patched = { ...patched, ...(start.snet ? { constraint: start.snet.constraint } : {}), time: timeWithEnteredStart(time, start.anchor) };
    applyTimephasedStartEdit(patched);
  }
  if (taskTriggerChanges(task, patched).levelingGaps) clearLevelingGaps(patched);
  return { task: patched, start };
}

function updateTasksCore(ctx: CommandContext, updates: { id: string; fields?: any; progress?: any }[]): MutationOutcome {
  const initial = ctx.app.store.getState();
  let statusDate = initial.project.statusDate;
  let plannedDates = progressPlannedDates(initial);
  let canShiftOtherTasks: ((id: string) => boolean) | undefined;
  const refreshPlannedDates = (before: Task | undefined, progressOnly = false): void => {
    if (!before) return;
    const updated = ctx.app.store.getState();
    const after = updated.tasks.find(task => task.id === before.id);
    if (!after || !taskPlacementChanged(before, after)) return;
    if (progressOnly && (after.time.actualStart || !before.time.actualStart)) {
      canShiftOtherTasks ??= progressCanShiftOtherTasks(updated);
      if (!canShiftOtherTasks(before.id)) return;
    } else if (!progressOnly) canShiftOtherTasks = undefined;
    plannedDates = progressPlannedDates(updated, true);
  };
  const rejections: ItemRejection[] = [];
  const applied: string[] = [];
  const progressAdjusted: ProgressAdjusted[] = [];
  const startEdits: StartEditReport[] = [];
  let statusDateSet: string | undefined;
  for (const [index, u] of updates.entries()) {
    const id = u.id;
    const beforeState = ctx.app.store.getState();
    const exists = validate.taskExists(beforeState, id);
    if (exists) { rejections.push(exists); continue; }
    let touched = false;
    let rejectedHere = false;
    let beforeDuration: TaskTime | undefined;
    const sentProgress = u.progress === undefined ? null : resolveProgress(initial, id, u.progress);
    const changesProgress = sentProgress?.ok === true && Object.keys(sentProgress.value).length > 0;
    const actualStartSent = sentProgress?.ok === true && 'actualStart' in sentProgress.value;
    const statusDateClash = sentProgress?.ok === true && !!sentProgress.statusDate && !!statusDate && sentProgress.statusDate !== statusDate;
    const enteredStatusDate = statusDate || !sentProgress?.ok ? undefined : sentProgress.statusDate;
    let progressSettled = false;
    if (sentProgress?.ok) touched = true;
    if (u.fields !== undefined) {
      const res = resolveFieldsPatch(beforeState, id, u.fields, initial);
      if (!res.ok) { rejections.push(rejectionOf(id, res)); rejectedHere = true; }
      else if (res.patch === null) touched = true;
      else {
        const patch = res.patch;
        const before = beforeState.tasks.find(task => task.id === id);
        const completionBefore = before?.time.completion ?? 0;
        let top = patch.top;
        let refusal = startedRefusal(before, patch, actualStartSent);
        if (!refusal && patch.customTaskType) ctx.transactions.draft.ensureCustomTaskType(patch.customTaskType);
        if (!refusal && patch.convertUnit) {
          if ('calendarId' in top) {
            const { calendarId, ...rest } = top;
            ctx.transactions.draft.patchTaskFields(id, { calendarId });
            top = rest;
          }
          refusal = convertDurationUnit(ctx, id, patch.convertUnit);
        }
        let progressPlan: ProgressPlan | undefined;
        let preProgressStart: StartEntry | null | undefined;
        if (!refusal && patch.time && sentProgress?.ok && changesProgress && !statusDateClash) {
          progressSettled = true;
          const current = ctx.app.store.getState();
          const currentTask = current.tasks.find(task => task.id === id)!;
          const prospect = prospectiveTask(current, currentTask, patch, top);
          const viewTask = prospect.task;
          preProgressStart = prospect.start;
          const view = { ...current, tasks: current.tasks.map(task => task.id === id ? viewTask : task) };
          const viewPlannedDates = taskPlacementChanged(currentTask, viewTask) ? progressPlannedDates(view, true) : plannedDates;
          progressPlan = progress.planProgressUpdate(view, id,
            sentProgress.value, statusDate ?? enteredStatusDate, viewPlannedDates, before?.time, !!enteredStatusDate);
          if (progressPlan.applied) progressPlan = { applied: true, task: progressPlan.task ?? viewTask };
          if (progressPlan.applied && progressPlan.task && enteredStatusDate && hasRecordedProgress(progressPlan.task.time)) {
            ctx.app.store.getState().setStatusDate(enteredStatusDate);
            statusDate = enteredStatusDate;
            statusDateSet = enteredStatusDate;
          }
        }
        const outcome = refusal || (progressPlan && !progressPlan.applied)
          ? null
          : ctx.transactions.draft.patchTaskFields(id, top, patch.time, progressPlan?.applied ? progressPlan.task : undefined);
        if (progressPlan && !progressPlan.applied) {
          rejections.push(rejectionOf(id, { reason: progressPlan.reason, refusal: progressRefusal(progressPlan) }));
          rejectedHere = true;
        } else if (refusal) {
          rejections.push({ id, reason: refusal });
          rejectedHere = true;
        } else if (outcome && 'refused' in outcome) {
          rejections.push({
            id,
            reason: durationBelowDoneWorkReason(outcome.refused, completionBefore),
            ...(before ? { refusal: { refusal: 'durationBelowDoneWork', notices: [durationBelowDoneWorkNotice(before)] } } : {}),
          });
          rejectedHere = true;
        } else {
          if (patch.workRule !== undefined) ctx.transactions.draft.setTaskWorkRule(id, patch.workRule ?? undefined);
          refreshPlannedDates(before);
          if (outcome && 'progress' in outcome) {
            beforeDuration = before?.time;
            const hours = outcome.progress.remainingMinutes !== undefined;
            progressAdjusted.push({
              id,
              completion: completionPercent(outcome.progress.completion),
              remaining: hours ? round2(outcome.progress.remainingMinutes! / 60) : round2(outcome.progress.remainingTime),
              durationUnit: hours ? 'hours' : 'days',
            });
          }
          if (patch.start !== undefined) {
            const beforeStart = ctx.app.store.getState().tasks.find(task => task.id === id);
            const entry = preProgressStart === undefined && beforeStart
              ? plannedStartEntry(ctx.app.store.getState(), beforeStart, patch.start, explicitConstraintIn(patch.top))
              : preProgressStart ?? null;
            const entered = enterStart(ctx, id, entry);
            if (entered) startEdits.push(entered);
            refreshPlannedDates(beforeStart);
          }
          touched = true;
        }
      }
    }
    if (sentProgress && !sentProgress.ok) {
      rejections.push({ id, reason: sentProgress.reason });
      rejectedHere = true;
    } else if (statusDateClash) {
      rejections.push({ id, reason: `the project already has status date ${statusDate}; leave \`progress.statusDate\` out` });
      rejectedHere = true;
    } else if (sentProgress && changesProgress && !progressSettled) {
      const before = ctx.app.store.getState().tasks.find(task => task.id === id);
      const itemStatusDate = statusDate ?? enteredStatusDate;
      let refused: { reason: string; refusal?: Refusal } | undefined;
      ctx.app.store.setState((s) => {
        const update = progress.applyProgressUpdate(s, id, sentProgress.value, itemStatusDate, plannedDates, beforeDuration, !!enteredStatusDate);
        if (!update.applied) refused = { reason: update.reason, refusal: progressRefusal(update) };
        if (refused && beforeDuration && before && before.time.completion >= 1 && !before.time.actualFinish) {
          const task = s.tasks.find(task => task.id === id)!;
          finishDurationProgress(task, beforeDuration, itemStatusDate, resolveCalendar(task.calendarId, s.calendars, s.calendar),
            effectiveSchedulingOptions(s.project).workdayDurationMeasure === true);
        }
      });
      if (refused) { rejections.push(rejectionOf(id, refused)); rejectedHere = true; }
      else if (enteredStatusDate && hasRecordedProgress(ctx.app.store.getState().tasks.find(task => task.id === id)!.time)) {
        ctx.app.store.getState().setStatusDate(enteredStatusDate);
        statusDate = enteredStatusDate;
        statusDateSet = enteredStatusDate;
      }
      if (index + 1 < updates.length) refreshPlannedDates(before, true);
    }
    if (touched) applied.push(id);
    else if (!rejectedHere) rejections.push({ id, reason: 'no `fields` or `progress` given' });
  }
  const report: UpdateReport = {
    updated: applied,
    ...(progressAdjusted.length > 0 ? { progressAdjusted } : {}),
    ...(startEdits.length > 0 ? { startEdits } : {}),
    ...(statusDateSet ? { statusDateSet } : {}),
  };
  return { data: report, itemRejections: rejections };
}

function notifyUpdateReport(ctx: CommandContext, report: UpdateReport): void {
  if (ctx.by !== 'person') return;
  const s = ctx.app.store.getState();
  if (report.statusDateSet) s.notify(statusDateSetTodayNotice(report.statusDateSet, s.ui.dateNotation));
  const nameOf = (id: string) => s.tasks.find(task => task.id === id)?.name ?? id;
  const notices: StartEditNotice[] = (report.startEdits ?? []).map(edit => (edit.kind === 'snet'
    ? { kind: 'snet', name: nameOf(edit.taskId), date: edit.date!, change: edit.change! }
    : { kind: 'blocked', name: nameOf(edit.taskId), constraint: edit.constraint!, taskId: edit.taskId }));
  notifyStartEdit(s.notify, notices, s.ui.dateNotation, s.ui.timeNotation);
}

const updateTasks: Command = {
  id: 'task.update',
  keywords: ['rename', 'start date', 'finish date', 'constraint', 'deadline', 'percent complete', 'activity'],
  description:
    'Always pair `duration` with `durationUnit` (omitted = days); `durationUnit` alone converts the measure. One ' +
    `refused item changes nothing at all. ${TASK_FIELDS_DOC} \`progress\` needs the user's status date ` +
    '(project.update, or `progress.statusDate` when the project has none; ask, never invent it); pass the user\'s ' +
    'actual dates. Otherwise completion > 0 derives actualStart from the planned ' +
    'start; planned start after the status date: refused, pass `actualStart`. No `duration` or `progress` on ' +
    'summary tasks. On a ' +
    'started, unfinished task a new duration keeps the work done (10 d at 40% → 12 d: 8 d left, 33%; ' +
    '`progressAdjusted`); less than the work done is refused. Report `remainingWorkRecomputed`. Hypothetical ' +
    'delay: change duration or constraint, not `progress`.',
  hints: { ...hintsUnder('fields', TASK_FIELD_HINTS), ...hintsUnder('progress', PROGRESS_FIELD_HINTS) },
  policy: 'edit',
  params: {
    type: 'object',
    properties: {
      updates: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'string' },
            fields: {
              type: 'object',
              description: 'Fields of task.add items (meaning per field there); `constraint` fixes a ' +
                'date, `deadline` does not.',
              properties: { ...TASK_FIELD_SCHEMA_PROPERTIES_BARE },
              additionalProperties: false,
            },
            progress: {
              type: 'object',
              properties: {
                completion: { type: 'number', minimum: 0, maximum: 100, description: 'Percent.' },
                actualStart: { type: ['string', 'null'], description: 'ISO date; may lie after the status date; null clears.' },
                actualFinish: { type: ['string', 'null'], description: 'ISO date ≥ actualStart; may lie after the status date; null clears.' },
                statusDate: { ...ENTRY_DATE_PARAM, description: `${ENTRY_DATE_PARAM.description}; set as the project status date when the project has none.` },
              },
              additionalProperties: false,
            },
          },
          additionalProperties: false,
        },
      },
    },
    required: ['updates'],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const updates = (args as { updates: { id: string; fields?: any; progress?: any }[] }).updates;
    {
      const st = ctx.app.store.getState();
      const staticRej: { id: string; reason: string }[] = [];
      let anyExecutable = false;
      for (const u of updates) {
        const c = classifyUpdate(st, u);
        if (c.executable) anyExecutable = true;
        else staticRej.push(c.rejection);
      }
      if (!anyExecutable) {
        return okDirect(ctx, { updated: [], tasks: [], projectEnd: projectEndInfo(st).projectEnd }, staticRej);
      }
    }
    const res = await runEdit(ctx, (): MutationOutcome => updateTasksCore(ctx, updates));
    if (res.ok) notifyUpdateReport(ctx, res.data as UpdateReport);
    return enrichOk(res, () => {
      const { updated, ...reported } = (res as CommandOk).data as UpdateReport;
      const state = ctx.app.store.getState();
      return { updated, tasks: freshDates(state, updated), projectEnd: projectEndInfo(state).projectEnd, ...reported };
    });
  },
};

function deleteTasksCore(ctx: CommandContext, ids: string[]): MutationOutcome {
  const before = ctx.app.store.getState();
  const existedBefore = new Set(before.tasks.map((t) => t.id));
  const seqBefore = before.sequences.length;
  const asgBefore = before.assignments.length;

  const rejections: { id: string; reason: string }[] = [];
  const deletedSet = new Set<string>();
  for (const id of ids) {
    const exists = validate.taskExists(ctx.app.store.getState(), id);
    if (exists) {
      if (existedBefore.has(id)) { deletedSet.add(id); continue; }
      rejections.push(exists);
      continue;
    }
    ctx.transactions.draft.deleteTask(id);
    deletedSet.add(id);
  }
  const deleted = [...deletedSet];

  const after = ctx.app.store.getState();
  const stillThere = new Set(after.tasks.map((t) => t.id));
  const deletedTaskIds = [...existedBefore].filter((id) => !stillThere.has(id));
  const requested = new Set(ids);
  return {
    data: {
      deleted,
      deletedTaskIds,
      deletedTaskCount: deletedTaskIds.length,
      cascadedTaskIds: deletedTaskIds.filter((id) => !requested.has(id)),
      removedDependencyCount: seqBefore - after.sequences.length,
      removedAssignmentCount: asgBefore - after.assignments.length,
    },
    itemRejections: rejections,
  };
}

const TASK_IDS = { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 } } as const;

const deleteTasks: Command = {
  id: 'task.delete',
  keywords: ['activity', 'drop', 'discard', 'wipe'],
  description:
    'Delete tasks WITH their whole subtree, relationships and assignments; check `cascadedTaskIds`. Without ' +
    '`ids` the app deletes the tasks the user selected, as the Delete key does; an assistant always passes `ids`.',
  policy: 'edit',
  params: {
    type: 'object',
    properties: { ids: TASK_IDS },
    additionalProperties: false,
  },
  enabled: hasEditableSelection,
  async run(args, ctx) {
    const { ids } = args as { ids?: string[] };
    if (ids === undefined) return deleteSelection(ctx);
    {
      const st = ctx.app.store.getState();
      const staticRej = validate.tasksExist(st, ids);
      if (staticRej.length === ids.length) {
        return okDirect(
          ctx,
          {
            deleted: [],
            deletedTaskIds: [],
            deletedTaskCount: 0,
            cascadedTaskIds: [],
            removedDependencyCount: 0,
            removedAssignmentCount: 0,
            projectEnd: projectEndInfo(st).projectEnd,
          },
          staticRej,
        );
      }
    }
    const { viewRows, selectedTaskIds, ui: { gridActiveRowKey } } = ctx.app.store.getState();
    const res = runEdit(ctx, (): MutationOutcome => deleteTasksCore(ctx, ids));
    if (res.ok) ctx.app.store.setState((s) => { selectNeighbourAfterRemoval(s, viewRows, selectedTaskIds, gridActiveRowKey); });
    return enrichOk(res, () => ({
      ...((res as CommandOk).data as object),
      projectEnd: projectEndInfo(ctx.app.store.getState()).projectEnd,
    }));
  },
};


interface MoveParams { id: string; newParentId: string | null; position?: number; phaseAssignments?: PhaseAssignmentChoice }

function moveTaskCore(ctx: CommandContext, p: MoveParams, phase: PhaseAssignmentRun): MutationOutcome {
  const { id, newParentId, position } = p;
  const st = ctx.app.store.getState();
  if (!st.tasks.some((t) => t.id === id)) throw new CommandError('NOT_FOUND', `task '${id}' does not exist`);
  if (newParentId !== null) {
    if (!st.tasks.some((t) => t.id === newParentId)) {
      throw new CommandError('NOT_FOUND', `new parent '${newParentId}' does not exist`);
    }
    const parentById = new Map(st.tasks.map((t) => [t.id, t.parentId]));
    const ownDescendant = newParentId === id
      || [...ancestorIds(newParentId, (tid) => parentById.get(tid))].includes(id);
    if (ownDescendant) throw new CommandError('VALIDATION', 'cannot place a task under itself or one of its own descendants');
  }
  const verdict = moveTaskVerdict(st, id, newParentId, position);
  if (!verdict.ok) {
    throw new CommandError(
      'CYCLE',
      `circular dependency detected: ${verdict.cycle.join(' → ')} — the relationships of a summary task ` +
      'apply to all its subtasks, so this move would deadlock the schedule; the task has not been moved',
      [{ refusal: 'cycle', cycle: verdict.cycle, notices: [hierarchyCycleNotice(st.tasks, verdict.cycle)] }],
    );
  }
  const reportAncestorRelations = watchAncestorRelations(ctx.app.store.getState());
  const phaseTransitions = ctx.transactions.draft.moveTask(id, newParentId, position, phase);
  reportAncestorRelations(ctx.app.store.getState());
  return { data: { moved: id, ...(phaseTransitions.length > 0 ? { phaseTransitions } : {}) } };
}

const moveTask: Command = {
  id: 'task.move',
  keywords: ['reparent', 'nest', 'parent', 'drag', 'reorder'],
  description:
    `Move a task under \`newParentId\` (null = root) at \`position\` (index among the siblings). Refused under ` +
    `itself or a descendant, or when it creates a cycle. ${PHASE_TRANSITION_DOC}`,
  policy: 'edit',
  params: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      newParentId: { type: ['string', 'null'] },
      position: { type: 'integer' },
      phaseAssignments: PHASE_ASSIGNMENTS_PARAM,
    },
    required: ['id', 'newParentId'],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const parsed = args as MoveParams;
    const id = parsed.id;
    const phase: PhaseAssignmentRun = { choice: parsed.phaseAssignments, notices: [] };
    const res = await runEdit(ctx, (): MutationOutcome => moveTaskCore(ctx, parsed, phase));
    if (res.ok) notifyAll(ctx, phase.notices ?? []);
    return enrichOk(res, () => ({
      ...((res as CommandOk).data as { moved: string; phaseTransitions?: PhaseTransitionReport[] }),
      moved: id,
      tasks: freshDates(ctx.app.store.getState(), [id]),
      projectEnd: projectEndInfo(ctx.app.store.getState()).projectEnd,
    }));
  },
};

function planSplitsFor(
  st: AppState,
  p: { taskId: string; interruptions: unknown[] },
): SplitPlan & { ok: true } | { ok: false; code: 'NOT_FOUND' | 'VALIDATION'; reason: string } {
  const task = st.tasks.find((t) => t.id === p.taskId);
  if (!task) return { ok: false, code: 'NOT_FOUND', reason: `task '${p.taskId}' does not exist` };
  const plan = planTaskSplits(task, p.interruptions, st);
  return plan.ok ? plan : { ok: false, code: 'VALIDATION', reason: plan.reason };
}

function setTaskSplitsCore(ctx: CommandContext, p: { taskId: string; interruptions: unknown[] }): MutationOutcome {
  const plan = planSplitsFor(ctx.app.store.getState(), p);
  if (!plan.ok) throw new CommandError(plan.code, plan.reason);
  if (plan.unchanged) return { data: splitsReport(ctx.app.store.getState(), p.taskId) };
  const refusal = ctx.transactions.draft.setTaskSplits(p.taskId, plan.pieces, SHORTEST_PIECE_MINUTES);
  if (refusal) throw new CommandError('VALIDATION', `task '${p.taskId}': interruption refused (${refusal})`);
  return { data: splitsReport(ctx.app.store.getState(), p.taskId) };
}

function splitsReport(st: AppState, taskId: string) {
  const task = st.tasks.find((t) => t.id === taskId);
  if (!task) return { taskId };
  const { interruptions } = interruptionsOf(task, st);
  return {
    taskId,
    interruptions: interruptions ?? [],
    durationUnit: taskDurationUnit(task),
    scheduleDuration: task.time.scheduleDuration,
  };
}

const setTaskSplits: Command = {
  id: 'task.setInterruptions',
  keywords: ['split', 'break', 'gap', 'suspend', 'resume', 'halt'],
  description:
    'Replace one task\'s work interruptions ([] clears) instead of splitting the task. Positions exclude ' +
    'pauses and count WORK from task start: `{afterWorkDays: 5, pauseDays: 3}`; hour tasks use ' +
    '`afterWorkHours`/`pauseHours`. A fraction must be a whole minute (2.25 h); pauses extend duration. Interruptions passed as read stay as they are. No milestones, summary tasks, ' +
    'hammocks, ELAPSEDTIME or manually scheduled tasks.',
  policy: 'edit',
  params: {
    type: 'object',
    properties: {
      taskId: { type: 'string', minLength: 1 },
      interruptions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            afterWorkDays: { type: 'number', minimum: 0 },
            afterWorkHours: { type: 'number', minimum: 0 },
            pauseDays: { type: 'number', minimum: 0 },
            pauseHours: { type: 'number', minimum: 0 },
          },
          additionalProperties: false,
        },
      },
    },
    required: ['taskId', 'interruptions'],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const parsed = args as { taskId: string; interruptions: unknown[] };
    const plan = planSplitsFor(ctx.app.store.getState(), parsed);
    if (!plan.ok) return commandError(ctx, plan.code, plan.reason);
    const res = await runEdit(ctx, (): MutationOutcome => setTaskSplitsCore(ctx, parsed));
    return enrichOk(res, () => {
      const state = ctx.app.store.getState();
      return {
        ...splitsReport(state, parsed.taskId),
        tasks: freshDates(state, [parsed.taskId]),
        projectEnd: projectEndInfo(state).projectEnd,
      };
    });
  },
};

function deleteSelection(ctx: CommandContext): CommandResult {
  if (ctx.by === 'assistant') return commandError(ctx, 'VALIDATION', 'task.delete: ids is required.');
  const s = ctx.app.store.getState();
  if (!hasEditableSelection(s)) return commandError(ctx, 'VALIDATION', 'No tasks are selected in the visible task list.');
  const ids = [...s.selectedTaskIds];
  s.deleteTasksBulk(ids);
  return { ok: true, envelope: okEnvelope(ctx), data: { deleted: ids } };
}

function shiftTasks(direction: 'indent' | 'outdent'): Command['run'] {
  return (params, ctx) => {
    const given = (params as { ids?: string[] }).ids;
    if (given === undefined && ctx.by === 'assistant') return commandError(ctx, 'VALIDATION', `task.${direction}: ids is required.`);
    const s = ctx.app.store.getState();
    const ids = given ?? [...s.selectedTaskIds];
    if (ids.length === 0) return commandError(ctx, 'VALIDATION', 'No tasks are selected in the app.');
    const missing = ids.filter((id) => !s.tasks.some((task) => task.id === id));
    if (missing.length > 0) return commandError(ctx, 'VALIDATION', `Unknown task id(s): ${missing.join(', ')}; get valid ids with task.list.`);
    if (!isTreeMode(s.view)) {
      if (ctx.by === 'person') s.notifyStructureLocked();
      return commandError(ctx, 'VALIDATION', 'The task list is filtered, grouped or sorted, so its structure cannot change now.');
    }
    const key = direction === 'indent' ? 'indented' : 'outdented';
    if (given === undefined) {
      if (direction === 'indent') s.indentTasks(ids);
      else s.outdentTasks(ids);
      return { ok: true, envelope: okEnvelope(ctx), data: { [key]: ids } };
    }
    const parentOf = (id: string): string | null => ctx.app.store.getState().tasks.find((task) => task.id === id)?.parentId ?? null;
    return runEdit(ctx, (): MutationOutcome => {
      const parentBefore = new Map(ids.map((id) => [id, parentOf(id)]));
      const shifted = ctx.transactions.draft.applyHierarchyEdit(direction === 'indent' ? indentEdit(ids) : outdentEdit(ids));
      const stayed = [...parentBefore].filter(([id, parent]) => parentOf(id) === parent);
      return {
        data: {
          [key]: [...parentBefore.keys()],
          ...(shifted.phaseTransitions.length > 0 ? { phaseTransitions: shifted.phaseTransitions } : {}),
        },
        itemRejections: stayed.map(([id, parent]) => ({ id, reason: cannotShift(direction, parent) })),
      };
    });
  };
}

function cannotShift(direction: 'indent' | 'outdent', parent: string | null): string {
  if (direction === 'outdent') return parent === null ? 'is already at the top level' : 'cannot move up a level';
  return 'has no task above it at its level to become its subtask (a task indented in the same call does not count)';
}

const canShiftSelection = (s: AppState): boolean => s.selectedTaskIds.length > 0 && isTreeMode(s.view);

const TASK_IDS_PARAMS = {
  type: 'object',
  properties: { ids: { ...TASK_IDS, description: 'Omitted: the tasks the user selected (the app only).' } },
  additionalProperties: false,
} as const;

export const taskCommands: Command[] = [
  addTasks,
  updateTasks,
  deleteTasks,
  moveTask,
  setTaskSplits,
  {
    id: 'task.indent',
    keywords: ['demote', 'subtask', 'level down', 'nest'],
    description: 'Indent tasks: each becomes a subtask of the task above it.',
    policy: 'edit',
    params: TASK_IDS_PARAMS,
    enabled: canShiftSelection,
    run: shiftTasks('indent'),
  },
  {
    id: 'task.outdent',
    keywords: ['promote', 'level up', 'unindent'],
    description: 'Outdent tasks: each moves one level up in the structure.',
    policy: 'edit',
    params: TASK_IDS_PARAMS,
    enabled: canShiftSelection,
    run: shiftTasks('outdent'),
  },
];
