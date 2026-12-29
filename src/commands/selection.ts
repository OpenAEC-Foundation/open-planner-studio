import type { AppState } from '@/state/appStore';
import type { UIState } from '@/state/slices/types';
import type { Task, TaskDurationUnit } from '@/types/task';
import type { PlannedProgressDates } from '@/engine/taskMutationRules';
import type { Command, CommandContext, CommandResult } from './command';
import { hasEditableSelection, selectionInView } from '@/state/editableSelection';
import { isTaskListInView } from '@/state/ganttVisibility';
import { canUndoScheduleShift } from '@/state/scheduleShift';
import { isManuallyScheduled } from '@/utils/manualScheduling';
import { hasMilestoneBlockingAssignments, milestoneRefusal, taskMilestoneTransition, type MilestoneRefusal } from '@/engine/taskMilestoneTransition';
import { milestoneRefusalNotices } from '@/state/structuralTransition';
import { leafTaskIdsOf } from '@/engine/scheduler/summaryProgress';
import { errorText } from '@/utils/errors';
import { localTodayIso } from '@/utils/dateUtils';
import { planStoredProgressEdit } from '@/state/slices/taskSlice';
import { progressPlacementForBatch, progressPlannedDates } from '@/state/progressPlannedDates';
import { createTaskBulkActions } from '@/state/taskBulkActions';
import { addTaskAtDate, addTaskAtEnd, addTaskNearSelection, addTaskUnder, insertTaskRelativeToScope, type NewTaskInput } from '@/state/taskInsertActions';
import { linkTasksInChain, requestRelationAssign } from '@/state/relationActions';
import { deleteWbsTemplate, listWbsTemplates, saveBranchAsWbsTemplate } from '@/utils/wbsTemplates';
import { editableSplitPieces, removeGap } from '@/engine/scheduler/splitEdit';
import { effectiveCalendarByTask } from '@/services/subdayIo';
import { isLeafTask } from '@/utils/taskHierarchy';
import { isCostResource, RESOURCE_CURVES, type ResourceCurve } from '@/types/resource';
import { commandError, dialogPatchGuard, recordingFor } from './runtime';
import { done, NO_PARAMS } from './helpers';
import { singleSelectedTask } from './dialogs';
import { screen } from './screen';

const SELECTED = 'the tasks the user selected in the app';

const INSERT_POSITIONS = ['near', 'above', 'below', 'child', 'end', 'date'] as const;
type InsertPosition = typeof INSERT_POSITIONS[number];

const INSERT_KINDS = ['task', 'startMilestone', 'finishMilestone', 'inspection'] as const;
type InsertKind = typeof INSERT_KINDS[number];

function selected(s: AppState): string[] {
  return [...s.selectedTaskIds];
}

function noSelection(ctx: CommandContext): CommandResult {
  return commandError(ctx, 'VALIDATION', 'No tasks are selected in the app; select them first (edit.select).');
}

function newTaskInput(kind: InsertKind, name: string | undefined): NewTaskInput {
  const text = (key: string) => name ?? screen().text(key, 'task');
  switch (kind) {
    case 'task': return { name: text('defaultTask') };
    case 'startMilestone': return { name: text('defaultMilestone'), isMilestone: true, milestoneKind: 'START', taskType: 'USERDEFINED' };
    case 'finishMilestone': return { name: text('defaultMilestone'), isMilestone: true, milestoneKind: 'FINISH', taskType: 'USERDEFINED' };
    case 'inspection': return { name: text('defaultInspection'), isMilestone: true, milestoneKind: 'FINISH', taskType: 'ATTENDANCE', mandatory: true };
  }
}

function insert(ctx: CommandContext, position: InsertPosition, input: NewTaskInput, date: string | undefined): string | null | CommandResult {
  const store = ctx.app.store;
  const s = store.getState();
  switch (position) {
    case 'near': return addTaskNearSelection(store, input);
    case 'above':
    case 'below': return insertTaskRelativeToScope(store, selected(s), position, input);
    case 'child': {
      const parentId = s.selectedTaskIds[0];
      if (!parentId) return noSelection(ctx);
      return addTaskUnder(store, parentId, input);
    }
    case 'end': return addTaskAtEnd(store, input);
    case 'date':
      if (!date) return commandError(ctx, 'VALIDATION', 'position date needs `date`.');
      return addTaskAtDate(store, date, input);
  }
}

function scheduleModeOf(s: AppState): 'manual' | 'auto' | 'mixed' | null {
  if (s.selectedTaskIds.length === 0) return null;
  const chosen = new Set(s.selectedTaskIds);
  let manual = 0;
  let auto = 0;
  for (const task of s.tasks) {
    if (!chosen.has(task.id)) continue;
    if (isManuallyScheduled(task)) manual++;
    else auto++;
  }
  if (manual > 0 && auto > 0) return 'mixed';
  return manual > 0 ? 'manual' : auto > 0 ? 'auto' : null;
}

function setMilestones(ctx: CommandContext, ids: string[], isMilestone: boolean): { milestone: boolean; changed: string[]; refused: string[] } {
  const s = ctx.app.store.getState();
  const refused: { id: string; name: string; refusal: MilestoneRefusal }[] = [];
  const scope = ids.filter((id) => {
    const current = s.tasks.find((candidate) => candidate.id === id);
    if (!isMilestone || !current || current.isMilestone) return true;
    const refusal = milestoneRefusal({
      hasChildren: current.childIds.length > 0,
      hasAssignments: hasMilestoneBlockingAssignments(id, s.assignments, s.resources),
    });
    if (refusal) refused.push({ id, name: current.name, refusal });
    return !refusal;
  });
  createTaskBulkActions(ctx.app).applyToTaskIds(scope, (state, id) => {
    const current = state.tasks.find((candidate) => candidate.id === id);
    if (current) state.updateTask(id, taskMilestoneTransition(current, isMilestone));
  });
  for (const notice of milestoneRefusalNotices(refused)) ctx.app.store.getState().notify(notice);
  return { milestone: isMilestone, changed: scope, refused: refused.map((r) => r.id) };
}

async function setProgress(ctx: CommandContext, ids: string[], completion: number): Promise<boolean> {
  const today = localTodayIso();
  const edit = { field: 'completion', value: completion } as const;
  const dates = new Map<string, PlannedProgressDates | undefined>();
  let answers: Record<string, string> = {};
  let leaves: string[] = [];
  while (true) {
    const state = ctx.app.store.getState();
    const byId = new Map(state.tasks.map((t) => [t.id, t]));
    const leafIds = leafTaskIdsOf(ids, byId);
    leaves = [...leafIds];
    const baseDates = progressPlannedDates(state);
    const batch = completion > 0
      ? progressPlacementForBatch(state, leafIds, state.project.statusDate || today)
      : undefined;
    const plannedDates = batch?.plannedDates ?? baseDates;
    const questions = [];
    dates.clear();
    for (const id of batch?.order ?? leaves) {
      const task = byId.get(id) as Task;
      const plan = planStoredProgressEdit(state, task, edit, {
        today, actualStart: answers[id],
        plannedDates: () => {
          const placement = plannedDates(task);
          dates.set(id, placement);
          return placement;
        },
      });
      if (plan.ok && plan.change) batch?.accept(task, plan.change.task);
      if (!plan.ok && plan.reason === 'needsActualStart') questions.push({ ...plan.question, taskName: task.name });
    }
    if (questions.length === 0) break;
    const given = await screen().askActualStart(questions);
    if (!given) return false;
    answers = { ...answers, ...given };
  }
  recordingFor(ctx, () => createTaskBulkActions(ctx.app).applyToTaskIds(leaves, (current, id) => {
    current.enterTaskProgress(id, edit, { today, actualStart: answers[id], plannedDates: () => dates.get(id) });
  }));
  return true;
}

function onSelection(change: (ctx: CommandContext, ids: string[], params: unknown) => CommandResult | Promise<CommandResult>): Command['run'] {
  return (params, ctx) => {
    const ids = selected(ctx.app.store.getState());
    if (ids.length === 0) return noSelection(ctx);
    return change(ctx, ids, params);
  };
}

const hasSelection = (s: AppState): boolean => s.selectedTaskIds.length > 0;

function sameSelection(current: readonly string[], ids: readonly string[]): boolean {
  return current.length === ids.length && current.every((id, index) => id === ids[index]);
}

function notAdded(ctx: CommandContext, orderLocked: boolean): CommandResult {
  if (ctx.app.store.getState().ui.pendingPhaseAssignmentQuestion) {
    return commandError(ctx, 'DIALOG_OPEN', 'The app asks the user what happens to the assignments of the parent task; it adds the task once they answer.');
  }
  if (orderLocked) return commandError(ctx, 'VALIDATION', 'The task list is filtered, grouped or sorted, so a task cannot go between others now.');
  return commandError(ctx, 'VALIDATION', 'The parent task cannot become a summary task now; the app shows the user why.');
}

export const selectionCommands: Command[] = [
  {
    id: 'task.insert',
    keywords: ['row', 'cursor'],
    description:
      'Add a task or milestone where the user works: near the selection (below it, or at the end), above or below ' +
      `the selection, as a subtask of the first selected task, at the end of the list, or at \`date\` at the end. ` +
      'The new task is selected and its name field gets the focus. For tasks of your own use task.add.',
    policy: 'edit',
    needsApp: true,
    params: {
      type: 'object',
      properties: {
        position: { type: 'string', enum: [...INSERT_POSITIONS] },
        kind: { type: 'string', enum: [...INSERT_KINDS], description: 'Default task.' },
        name: { type: 'string', minLength: 1, description: 'Default: the usual name for a new task or milestone.' },
        date: { type: 'string', description: 'For position date: the start (ISO date).' },
      },
      required: ['position'],
      additionalProperties: false,
    },
    enabled: (s, params) => params.position !== 'child' || hasSelection(s),
    run: (params, ctx) => {
      const { position, kind = 'task', name, date } = params as { position: InsertPosition; kind?: InsertKind; name?: string; date?: string };
      const created = insert(ctx, position, newTaskInput(kind, name), date);
      if (created !== null && typeof created === 'object') return created;
      if (!created) return notAdded(ctx, created === null);
      return done(ctx, { created });
    },
  },
  {
    id: 'task.dissolve',
    keywords: ['ungroup', 'flatten', 'unpack', 'remove phase'],
    description: `Dissolve ${SELECTED}: summary tasks hand their subtasks to their parent and disappear.`,
    policy: 'edit',
    needsApp: true,
    params: NO_PARAMS,
    enabled: hasEditableSelection,
    run: (_params, ctx) => {
      const s = ctx.app.store.getState();
      if (!hasEditableSelection(s)) return commandError(ctx, 'VALIDATION', 'No tasks are selected in the visible task list.');
      const ids = selected(s);
      s.dissolveTasksBulk(ids);
      return done(ctx, { dissolved: ids });
    },
  },
  {
    id: 'task.setScheduling',
    keywords: ['manual', 'automatic', 'auto schedule', 'pin', 'lock dates'],
    description: `Schedule ${SELECTED} manually (dates stay where they are) or automatically (from relationships and constraints).`,
    policy: 'edit',
    needsApp: true,
    params: {
      type: 'object',
      properties: { mode: { type: 'string', enum: ['manual', 'auto'] } },
      required: ['mode'],
      additionalProperties: false,
    },
    enabled: hasEditableSelection,
    active: (s, params) => hasEditableSelection(s) && scheduleModeOf(s) === params.mode,
    run: onSelection((ctx, ids, params) => {
      const outcome = ctx.app.store.getState().setTasksManuallyScheduled(ids, (params as { mode: string }).mode === 'manual');
      return done(ctx, outcome);
    }),
  },
  {
    id: 'task.setDurationUnit',
    keywords: ['hourly', 'daily', 'time unit'],
    description: `Plan ${SELECTED} in days or in hours; the duration is converted.`,
    policy: 'edit',
    needsApp: true,
    params: {
      type: 'object',
      properties: { unit: { type: 'string', enum: ['days', 'hours'] } },
      required: ['unit'],
      additionalProperties: false,
    },
    enabled: hasEditableSelection,
    run: onSelection((ctx, ids, params) => done(ctx, ctx.app.store.getState().setTasksDurationUnit(ids, (params as { unit: TaskDurationUnit }).unit))),
  },
  {
    id: 'task.setMilestone',
    keywords: ['zero duration', 'key date', 'event', 'convert'],
    description: `Turn ${SELECTED} into milestones, or back into tasks. Summary tasks and tasks with work assignments stay tasks.`,
    policy: 'edit',
    needsApp: true,
    params: {
      type: 'object',
      properties: { milestone: { type: 'boolean' } },
      required: ['milestone'],
      additionalProperties: false,
    },
    enabled: hasSelection,
    run: onSelection((ctx, ids, params) => done(ctx, setMilestones(ctx, ids, (params as { milestone: boolean }).milestone))),
  },
  {
    id: 'task.setProgress',
    keywords: ['percent complete', 'done', 'status', 'actual'],
    description: `Set the percent complete of ${SELECTED} (summary tasks: their subtasks); the app asks the user for missing actual starts.`,
    policy: 'edit',
    needsApp: true,
    params: {
      type: 'object',
      properties: { completion: { type: 'number', minimum: 0, maximum: 100 } },
      required: ['completion'],
      additionalProperties: false,
    },
    enabled: hasSelection,
    run: onSelection(async (ctx, ids, params) => {
      const completion = (params as { completion: number }).completion;
      if (!(await setProgress(ctx, ids, completion / 100))) return commandError(ctx, 'VALIDATION', 'The user cancelled the question about the actual start.');
      return done(ctx, { completion });
    }),
  },
  {
    id: 'task.setPriority',
    keywords: ['importance', 'urgent', 'rank', 'leveling order'],
    description: `Set the leveling priority of ${SELECTED} (default 500, 1000 = never shift).`,
    policy: 'edit',
    needsApp: true,
    params: {
      type: 'object',
      properties: { priority: { type: 'integer', minimum: 0, maximum: 1000 } },
      required: ['priority'],
      additionalProperties: false,
    },
    enabled: hasSelection,
    run: onSelection((ctx, ids, params) => {
      const priority = (params as { priority: number }).priority;
      createTaskBulkActions(ctx.app).applyToTaskIds(ids, (state, id) => state.updateTask(id, { priority }));
      return done(ctx, { priority });
    }),
  },
  {
    id: 'task.setCalendar',
    keywords: ['working days', 'work hours', 'holiday', 'weekend'],
    description: `Plan ${SELECTED} on a library calendar (calendar.list), or on the project calendar (null).`,
    policy: 'edit',
    needsApp: true,
    params: {
      type: 'object',
      properties: { calendarId: { type: ['string', 'null'], minLength: 1 } },
      required: ['calendarId'],
      additionalProperties: false,
    },
    enabled: hasSelection,
    run: onSelection((ctx, ids, params) => {
      const s = ctx.app.store.getState();
      const calendarId = (params as { calendarId: string | null }).calendarId ?? undefined;
      if (calendarId && !s.calendars.some((c) => c.id === calendarId)) return commandError(ctx, 'NOT_FOUND', `Unknown calendar '${calendarId}'; see calendar.list.`);
      const changing = ids.filter((id) => s.tasks.find((t) => t.id === id)?.calendarId !== calendarId);
      createTaskBulkActions(ctx.app).applyToTaskIds(changing, (state, id) => state.setTaskCalendar(id, calendarId));
      return done(ctx, { calendarId: calendarId ?? null });
    }),
  },
  {
    id: 'task.reorder',
    keywords: ['move up', 'move down', 'position', 'rearrange'],
    description: 'Move the one selected task one place up or down among its siblings.',
    policy: 'edit',
    needsApp: true,
    params: {
      type: 'object',
      properties: { direction: { type: 'string', enum: ['up', 'down'] } },
      required: ['direction'],
      additionalProperties: false,
    },
    enabled: (s) => singleSelectedTask(s) !== undefined,
    run: (params, ctx) => {
      const s = ctx.app.store.getState();
      const id = singleSelectedTask(s);
      if (!id) return commandError(ctx, 'VALIDATION', 'Select one task first.');
      s.reorderSibling(id, (params as { direction: 'up' | 'down' }).direction);
      return done(ctx, { moved: id });
    },
  },
  {
    id: 'task.removeInterruption',
    keywords: ['unsplit', 'merge split', 'gap', 'pause', 'break'],
    description: 'Remove one work interruption (`index`, 0 = the first) of the one selected task, or all of them.',
    policy: 'edit',
    needsApp: true,
    params: {
      type: 'object',
      properties: { index: { type: 'integer', minimum: 0 } },
      additionalProperties: false,
    },
    enabled: (s) => (s.tasks.find((t) => t.id === singleSelectedTask(s))?.splitGaps?.length ?? 0) > 0,
    run: (params, ctx) => {
      const s = ctx.app.store.getState();
      const task = s.tasks.find((t) => t.id === singleSelectedTask(s));
      if (!task?.splitGaps?.length) return commandError(ctx, 'VALIDATION', 'Select one task with interruptions first.');
      const index = (params as { index?: number }).index;
      if (index === undefined) {
        s.setTaskSplits(task.id, null);
        return done(ctx, { taskId: task.id, interruptions: 0 });
      }
      const calendar = effectiveCalendarByTask([task], s.calendar, s.calendars).get(task.id) ?? s.calendar;
      const pieces = editableSplitPieces(task, calendar, task.splitGaps.length + 1);
      const result = pieces ? removeGap(pieces, index) : null;
      if (!result?.ok) return commandError(ctx, 'VALIDATION', `Interruption ${index} cannot be removed.`);
      s.setTaskSplits(task.id, result.pieces);
      return done(ctx, { taskId: task.id, interruptions: task.splitGaps.length - 1 });
    },
  },
  {
    id: 'resource.assign',
    keywords: ['staff', 'person', 'worker', 'crew', 'allocate'],
    description: 'Assign a resource to the one selected task, as the Assign button does. For tasks of your own use assignment.edit.',
    policy: 'edit',
    needsApp: true,
    params: {
      type: 'object',
      properties: {
        resourceId: { type: 'string', minLength: 1 },
        unitsPerDay: { type: 'number', exclusiveMinimum: 0, description: 'Default 1; not for a COST resource.' },
        curve: { type: 'string', enum: [...RESOURCE_CURVES] },
      },
      required: ['resourceId'],
      additionalProperties: false,
    },
    enabled: (s) => {
      const task = s.selectedTaskIds.length === 1 ? s.tasks.find((t) => t.id === s.selectedTaskIds[0]) : undefined;
      return !!task && isLeafTask(task);
    },
    run: (params, ctx) => {
      const s = ctx.app.store.getState();
      const { resourceId, unitsPerDay = 1, curve } = params as { resourceId: string; unitsPerDay?: number; curve?: ResourceCurve };
      const task = s.selectedTaskIds.length === 1 ? s.tasks.find((t) => t.id === s.selectedTaskIds[0]) : undefined;
      if (!task || !isLeafTask(task)) return commandError(ctx, 'VALIDATION', 'Select one task without subtasks first.');
      const resource = s.resources.find((r) => r.id === resourceId);
      if (!resource) return commandError(ctx, 'NOT_FOUND', `Unknown resource '${resourceId}'; see resource.list.`);
      if (isCostResource(resource)) s.assignResource(task.id, resourceId, 1);
      else s.assignResource(task.id, resourceId, unitsPerDay, curve);
      return done(ctx, { taskId: task.id, resourceId });
    },
  },
  {
    id: 'edit.select',
    keywords: ['pick', 'highlight', 'choose', 'mark', 'focus'],
    description: 'Select tasks in the app, to show them to the user or to work on them with the commands for the selection.',
    policy: 'look',
    needsApp: true,
    params: {
      type: 'object',
      properties: { ids: { type: 'array', items: { type: 'string', minLength: 1 }, description: 'Empty: select nothing.' } },
      required: ['ids'],
      additionalProperties: false,
    },
    run: (params, ctx) => {
      const s = ctx.app.store.getState();
      const ids = (params as { ids: string[] }).ids;
      const missing = ids.filter((id) => !s.tasks.some((t) => t.id === id));
      if (missing.length > 0) return commandError(ctx, 'NOT_FOUND', `Unknown task id(s): ${missing.join(', ')}.`);
      if (ids.length === 0) s.deselectAll();
      else if (!sameSelection(s.selectedTaskIds, ids)) s.selectTasks(ids, false);
      return done(ctx, { selected: ids });
    },
  },
  {
    id: 'edit.selectAll',
    keywords: ['everything', 'ctrl a', 'mark all'],
    description: 'Select every task in the task list.',
    policy: 'look',
    needsApp: true,
    params: NO_PARAMS,
    run: (_params, ctx) => {
      ctx.app.store.getState().selectAllTasks();
      return done(ctx, { selected: ctx.app.store.getState().selectedTaskIds.length });
    },
  },
  {
    id: 'edit.deselect',
    keywords: ['unselect', 'clear selection', 'escape', 'nothing'],
    description: 'Select nothing, and leave the task dialog, the drawing and splitting modes, tracing and the project overview.',
    policy: 'look',
    needsApp: true,
    params: NO_PARAMS,
    enabled: (s) => !s.ui.closeQuestionSaving,
    run: (_params, ctx) => {
      const leave: Partial<UIState> = {
        showTaskDialog: false, editingTaskId: null, showDependencyMode: false, showSplitMode: false,
        showProjectOverview: false, pendingCloseDocId: null, traceMode: 'off',
      };
      const refused = dialogPatchGuard(ctx, leave);
      if (refused) return refused;
      const s = ctx.app.store.getState();
      s.deselectAll();
      s.setUI(leave);
      return done(ctx);
    },
  },
  {
    id: 'edit.copy',
    keywords: ['ctrl c', 'copy rows'],
    description: `Copy ${SELECTED} to the clipboard of the app, with their relationships among each other.`,
    policy: 'look',
    needsApp: true,
    params: NO_PARAMS,
    enabled: (s) => hasSelection(s) && isTaskListInView(s.ui),
    run: onSelection((ctx, ids) => {
      ctx.app.store.getState().copyTasks();
      return done(ctx, { copied: ids });
    }),
  },
  {
    id: 'edit.paste',
    keywords: ['clipboard', 'ctrl v', 'insert'],
    description: 'Paste the copied tasks below the selection.',
    policy: 'edit',
    needsApp: true,
    params: NO_PARAMS,
    enabled: (s) => !!s.taskClipboard && isTaskListInView(s.ui),
    run: (_params, ctx) => {
      const s = ctx.app.store.getState();
      if (!s.taskClipboard) return commandError(ctx, 'VALIDATION', 'Nothing has been copied.');
      return done(ctx, { created: s.pasteTasks() });
    },
  },
  {
    id: 'dependency.chain',
    keywords: ['sequence', 'series', 'daisy chain', 'link all', 'relationship'],
    description: `Link ${SELECTED} one after the other, in the order they were selected, with finish-to-start relationships.`,
    policy: 'edit',
    needsApp: true,
    params: NO_PARAMS,
    enabled: (s) => s.selectedTaskIds.length >= 2 && isTaskListInView(s.ui) && selectionInView(s),
    run: (_params, ctx) => {
      const ids = selected(ctx.app.store.getState());
      if (ids.length < 2) return commandError(ctx, 'VALIDATION', 'Select at least two tasks.');
      return done(ctx, { created: linkTasksInChain(ctx.app, ids).filter(Boolean) });
    },
  },
  {
    id: 'dependency.pick',
    keywords: ['link', 'relationship', 'choose', 'logic'],
    description: 'Open the properties panel of the one selected task at its predecessors or successors, for the user to choose them.',
    policy: 'look',
    needsApp: true,
    params: {
      type: 'object',
      properties: { direction: { type: 'string', enum: ['predecessor', 'successor'] } },
      required: ['direction'],
      additionalProperties: false,
    },
    enabled: (s) => s.selectedTaskIds.length === 1 && isTaskListInView(s.ui),
    run: (params, ctx) => {
      const s = ctx.app.store.getState();
      if (s.selectedTaskIds.length !== 1) return commandError(ctx, 'VALIDATION', 'Select one task first.');
      requestRelationAssign(ctx.app.store, s.selectedTaskIds[0], (params as { direction: 'predecessor' | 'successor' }).direction);
      return done(ctx);
    },
  },
  {
    id: 'schedule.calculate',
    keywords: ['refresh', 'update dates', 'cpm', 'run'],
    description: 'Recalculate the schedule now, as F5 does.',
    policy: 'write',
    params: NO_PARAMS,
    run: async (_params, ctx) => {
      if (ctx.by === 'person' && !ctx.app.runtime.finishPendingTextEdits()) {
        return commandError(ctx, 'VALIDATION', 'Finish the cell edit before recalculating.');
      }
      const state = ctx.app.store.getState();
      if (ctx.by !== 'person') state.recalculate();
      else {
        try {
          if (!await state.requestCalculation('manual')) {
            return commandError(ctx, 'STALE_PRECONDITION', 'The schedule changed while calculating. Recalculate the active schedule again.');
          }
        } catch (error) {
          state.notify({ severity: 'error', messageKey: 'notifications.scheduleFailed', detail: errorText(error), dedupeKey: 'cpm-error' });
          return commandError(ctx, 'INTERNAL', errorText(error));
        }
      }
      const current = ctx.app.store.getState();
      const plan = current.activeDocumentId === state.activeDocumentId ? current
        : current.documents.find(d => d.id === state.activeDocumentId)?.payload;
      return done(ctx, { projectEnd: plan?.cpmResult?.projectEnd ?? null });
    },
  },
  {
    id: 'schedule.undoShift',
    keywords: ['revert dates', 'moved tasks', 'take back', 'recalculation'],
    description: 'Take back the date changes of the last recalculation, as the notice about shifted tasks offers. Only until the next change.',
    policy: 'edit',
    params: NO_PARAMS,
    enabled: canUndoScheduleShift,
    run: (_params, ctx) => {
      const s = ctx.app.store.getState();
      if (!canUndoScheduleShift(s)) return commandError(ctx, 'VALIDATION', 'There is no shift of dates to take back.');
      s.undoScheduleShift();
      return done(ctx, { projectEnd: ctx.app.store.getState().cpmResult?.projectEnd ?? null });
    },
  },
  {
    id: 'project.renumberWbs',
    keywords: ['outline number', 'numbering', 'code', 'reset numbers'],
    description: 'Give every task a fresh WBS code in outline order. Not while WBS codes are numbered automatically.',
    policy: 'edit',
    params: NO_PARAMS,
    enabled: (s) => !s.project.wbsAutoNumber,
    run: (_params, ctx) => {
      const s = ctx.app.store.getState();
      if (s.project.wbsAutoNumber) return commandError(ctx, 'VALIDATION', 'WBS codes are numbered automatically; switch that off first (project.wbsAutoNumber).');
      s.renumberWbs();
      return done(ctx);
    },
  },
  {
    id: 'project.wbsAutoNumber',
    keywords: ['outline number', 'numbering', 'codes', 'manual'],
    description: 'Number the WBS codes automatically from the outline, or let the user type them.',
    policy: 'edit',
    params: { type: 'object', properties: { on: { type: 'boolean', description: 'Omitted: switch it to the other state.' } }, additionalProperties: false },
    active: (s) => !!s.project.wbsAutoNumber,
    run: (params, ctx) => {
      const s = ctx.app.store.getState();
      const on = (params as { on?: boolean }).on ?? !s.project.wbsAutoNumber;
      s.setWbsAutoNumber(on);
      return done(ctx, { on });
    },
  },
  {
    id: 'template.insert',
    keywords: ['reuse', 'preset', 'standard phases', 'library', 'pattern', 'boilerplate'],
    description: 'Insert a saved WBS template under the first selected task, or at the top level.',
    policy: 'edit',
    needsApp: true,
    params: {
      type: 'object',
      properties: { templateId: { type: 'string', minLength: 1 } },
      required: ['templateId'],
      additionalProperties: false,
    },
    run: (params, ctx) => {
      const s = ctx.app.store.getState();
      const templateId = (params as { templateId: string }).templateId;
      const template = listWbsTemplates().find((t) => t.id === templateId);
      if (!template) return commandError(ctx, 'NOT_FOUND', `Unknown template '${templateId}'; there are: ${listWbsTemplates().map((t) => t.id).join(', ') || 'none'}.`);
      const created = s.insertWbsTemplate(template, s.selectedTaskIds[0] ?? null);
      if (!created && template.tasks.length > 0) return notAdded(ctx, false);
      return done(ctx, { created });
    },
  },
  {
    id: 'template.save',
    keywords: ['reuse', 'preset', 'library', 'pattern'],
    description: 'Save the first selected task with its subtasks and their relationships as a WBS template.',
    policy: 'write',
    needsApp: true,
    params: NO_PARAMS,
    enabled: hasSelection,
    run: (_params, ctx) => {
      const s = ctx.app.store.getState();
      const task = s.tasks.find((t) => t.id === s.selectedTaskIds[0]);
      if (!task) return noSelection(ctx);
      const template = saveBranchAsWbsTemplate(task.name, task.id, s.tasks, s.sequences);
      s.notify({ severity: 'info', messageKey: 'notifications.templateSaved', params: { name: template.name } });
      return done(ctx, { templateId: template.id, name: template.name });
    },
  },
  {
    id: 'template.delete',
    keywords: ['preset', 'library', 'pattern'],
    description: 'Delete a saved WBS template.',
    policy: 'write',
    needsApp: true,
    params: {
      type: 'object',
      properties: { templateId: { type: 'string', minLength: 1 } },
      required: ['templateId'],
      additionalProperties: false,
    },
    run: (params, ctx) => {
      const templateId = (params as { templateId: string }).templateId;
      if (!listWbsTemplates().some((t) => t.id === templateId)) return commandError(ctx, 'NOT_FOUND', `Unknown template '${templateId}'.`);
      deleteWbsTemplate(templateId);
      return done(ctx, { deleted: templateId });
    },
  },
];

