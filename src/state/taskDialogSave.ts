import { isZeroDurationMilestone } from '@/engine/scheduler/duration';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { appStoreContext, type AppState, type AppStoreContext } from '@/state/appStore';
import type { CommandsRan } from '@/commands/runCommands';
import { runAll } from '@/state/runCommand';
import { taskDialogCalls, type TaskDialogCallsInput, type TaskDialogUnitConversion } from '@/state/taskDialogCalls';
import { getPersonalTaskTypes } from '@/services/taskTypes/personalTaskTypes';
import type { HistorySessionMark } from '@/state/slices/historySlice';
import { taskMilestoneTransition } from '@/engine/taskMilestoneTransition';
import { timeWithEnteredStart } from '@/utils/taskDates';
import { planStartEntry } from '@/engine/startEditConstraint';
import {
  planProgressEntry, type ProgressEdit, type ProgressEntryContext, type ProgressEntryPlan,
} from '@/engine/progressEntry';
import { progressPlannedDatesAfterEdit } from '@/state/progressPlannedDates';
import { applyTimephasedStartEdit } from '@/utils/taskDefaults';
import type { Task } from '@/types/task';
import { isSummaryTask } from '@/utils/taskHierarchy';

export interface TaskDialogInitialDuration {
  unit: 'days' | 'hours';
  scheduleDuration: number;
  durationMinutes?: number;
}

export interface TaskDialogStartEdit {
  date: string;
  completion: number;
}

export type TaskDialogDraft = Task & {
  inferredActualStart?: true;
  inferredActualFinish?: true;
  unitConversion?: TaskDialogUnitConversion;
};

type TaskDialogProgressPlan = Extract<ProgressEntryPlan, { ok: false }>
  | { ok: true; change: { task: TaskDialogDraft; statusDateToday?: string } | null };

function previewStart(
  state: Pick<AppState, 'tasks' | 'sequences' | 'project'>, live: Task, draft: Task, startEdit: TaskDialogStartEdit | undefined,
): { anchor?: string; constraint: Task['constraint'] } {
  const unchanged = { constraint: draft.constraint };
  if (!startEdit) return unchanged;
  const explicitConstraint = JSON.stringify(draft.constraint) !== JSON.stringify(live.constraint)
    || JSON.stringify(draft.constraint2) !== JSON.stringify(live.constraint2);
  const entry = planStartEntry(state, live, startEdit.date, {
    explicitConstraint,
    isHammock: draft.isHammock,
    time: { ...live.time, completion: startEdit.completion, actualStart: undefined },
  });
  if (entry?.kind !== 'anchor') return unchanged;
  return { anchor: entry.anchor, constraint: entry.snet?.constraint ?? draft.constraint };
}

function previewTime(live: Task, draft: Task, initialDuration: TaskDialogInitialDuration | null | undefined): Task['time'] {
  const durationTouched = !initialDuration
    || draft.time.durationUnit !== initialDuration.unit
    || draft.time.scheduleDuration !== initialDuration.scheduleDuration
    || draft.time.durationMinutes !== initialDuration.durationMinutes;
  const time = {
    ...live.time,
    ...(durationTouched ? {
      durationUnit: draft.time.durationUnit,
      scheduleDuration: draft.time.scheduleDuration,
      durationMinutes: draft.time.durationUnit === 'hours' ? draft.time.durationMinutes : undefined,
    } : {}),
  };
  const milestoneTransition = taskMilestoneTransition(live, draft.isMilestone);
  if (milestoneTransition.time) Object.assign(time, milestoneTransition.time);
  const progressOf = isSummaryTask(live) ? live.time : draft.time;
  time.completion = progressOf.completion;
  time.actualStart = progressOf.actualStart;
  time.actualFinish = progressOf.actualFinish;
  return time;
}

export function planTaskDialogProgress(
  state: AppState, draft: TaskDialogDraft, startEdit: TaskDialogStartEdit | undefined, edit: ProgressEdit,
  { initialDuration, ...context }: Pick<ProgressEntryContext, 'today' | 'actualStart'>
    & { initialDuration?: TaskDialogInitialDuration | null },
): TaskDialogProgressPlan {
  const live = state.tasks.find(task => task.id === draft.id);
  const start = live ? previewStart(state, live, draft, startEdit) : undefined;
  const time = live ? previewTime(live, draft, initialDuration) : { ...draft.time };
  const task = { ...draft, constraint: live ? start?.constraint : draft.constraint, time };
  if (start?.anchor !== undefined) {
    Object.assign(time, timeWithEnteredStart(time, start.anchor));
    applyTimephasedStartEdit(task);
  }
  if (edit.field === 'completion') {
    if (edit.value > 0 && draft.inferredActualStart) time.actualStart = undefined;
  }
  if (edit.field !== 'actualFinish' && draft.inferredActualFinish) time.actualFinish = undefined;
  const plan = planProgressEntry(task, edit, {
    ...context,
    statusDate: state.project.statusDate,
    calendar: resolveCalendar(task.calendarId, state.calendars, state.calendar),
    plannedDates: live ? candidate => progressPlannedDatesAfterEdit(state, live, {
      ...candidate, status: live.status, time: { ...candidate.time, completion: live.time.completion },
    }, (edit.field === 'completion' ? edit.value : time.completion) >= 1) : undefined,
  });
  if (!plan.ok) return plan;
  const next = plan.change?.task ?? task;
  const { completion, actualStart, actualFinish, remainingTime, remainingMinutes } = next.time;
  const inferredActualStart = actualStart && edit.field !== 'actualStart' && !context.actualStart
    && (draft.inferredActualStart || (edit.field === 'completion' && !time.actualStart)) ? true : undefined;
  const finishedAtAnswer = !!context.actualStart && isZeroDurationMilestone(next);
  const inferredActualFinish = actualFinish && edit.field !== 'actualFinish' && !finishedAtAnswer
    && (draft.inferredActualFinish || (edit.field === 'completion' && !time.actualFinish)) ? true : undefined;
  if (!plan.change && draft.inferredActualStart === inferredActualStart
    && draft.inferredActualFinish === inferredActualFinish) return { ok: true, change: null };
  return {
    ok: true,
    change: {
      ...plan.change,
      task: {
        ...draft, status: next.status, inferredActualStart, inferredActualFinish,
        time: { ...draft.time, completion, actualStart, actualFinish, remainingTime, remainingMinutes },
      },
    },
  };
}

export type TaskDialogSave = Omit<TaskDialogCallsInput, 'state' | 'personalTaskTypes'> & { session: HistorySessionMark | null };

export async function saveTaskDialog(input: TaskDialogSave, app: AppStoreContext = appStoreContext): Promise<CommandsRan> {
  const state = app.store.getState();
  const calls = taskDialogCalls({ ...input, state, personalTaskTypes: getPersonalTaskTypes() });
  const attempt = input.session && { ...input.session, sequence: state.nextHistorySequence };
  const ran: CommandsRan = calls.length > 0 ? await runAll(calls, app) : { ok: true, results: [] };
  if (ran.ok && input.session) app.store.getState().squashHistorySince(input.session, input.opened ? 'Taak bewerken' : 'Taak toevoegen');
  else if (!ran.ok && attempt && ran.results.some(result => result.ok)) app.store.getState().rollbackHistorySince(attempt);
  return ran;
}
