import { asapFromNetwork } from '@/engine/scheduler/asap';
import { solveInputFor } from '@/engine/scheduler/solveInput';
import {
  cloneTasksForSolve, lookupProgressDates, plannedDatesBeforeStatusShift, previewBeforeStatusShift,
  progressForwardPass, solveProject, supportsProgressLookup, type ProgressPreview,
} from '@/engine/scheduler/solveProject';
import { expandSummaryRelations } from '@/engine/scheduler/expandSummaryRelations';
import type { CPMResult } from '@/engine/scheduler/CPMSolver';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { durationCompletionDates, settleDurationAftermath } from '@/engine/work/workRuleApply';
import type { PlannedProgressDates } from '@/engine/taskMutationRules';
import type { Task } from '@/types/task';
import { groupBy, isFrozenArray } from '@/utils/collections';
import { clearLevelingGaps, hourInputFinishBasis, taskCalendarHoursPerDay, taskTriggerChanges, taskWorkMinutesOf } from '@/utils/taskDefaults';
import type { AppState } from './appStore';

type ProgressPlanning = Pick<AppState,
  'tasks' | 'sequences' | 'project' | 'calendar' | 'calendars'
  | 'cpmResult' | 'datesAsRecorded' | 'scheduleStale'>;

function progressSolveInput(state: ProgressPlanning) {
  const { project, tasks, sequences, calendar, calendars } = state;
  const input = solveInputFor(project, tasks, sequences, calendar, calendars);
  return {
    ...input,
    schedulingOptions: { ...input.schedulingOptions, unstartedIgnoresStatusDate: true },
  };
}

function solveProgressPlacement(state: ProgressPlanning): CPMResult {
  return solveProject({ ...progressSolveInput(state), tasks: cloneTasksForSolve(state.tasks) });
}

type ProgressLookup = (id: string) => PlannedProgressDates | undefined;
type ProgressDates = Map<string, PlannedProgressDates | undefined>;
type Placement = Pick<ProgressPlanning, 'project' | 'sequences' | 'calendar' | 'calendars'> & {
  dates: ProgressDates;
};

const placements = new WeakMap<Task[], Placement>();

function placementsFor(state: ProgressPlanning): ProgressDates | undefined {
  const cached = placements.get(state.tasks);
  if (cached && state.project === cached.project && state.sequences === cached.sequences
    && state.calendar === cached.calendar && state.calendars === cached.calendars) return cached.dates;
}

function rememberPlacement(state: ProgressPlanning, id: string, value: PlannedProgressDates | undefined): void {
  let dates = placementsFor(state);
  if (!dates) {
    const { tasks, project, sequences, calendar, calendars } = state;
    dates = new Map();
    placements.set(tasks, { project, sequences, calendar, calendars, dates });
  }
  dates.set(id, value && { earlyStart: value.earlyStart, earlyFinish: value.earlyFinish });
}

export async function previewProgressDates(
  state: AppState, taskId: string, preview: ProgressPreview, signal: AbortSignal,
): Promise<void> {
  const { tasks, sequences, cpmResult, scheduleStale } = state;
  if (state.datesAsRecorded || tasks.length + sequences.length < 500) return;
  const task = tasks.find(item => item.id === taskId);
  if (!task || task.time.actualFinish || task.time.progressBeforeRecalculation) return;
  if (!scheduleStale && cpmResult) return previewBeforeStatusShift(cpmResult, taskId, preview, signal);
  if (placementsFor(state)?.has(taskId)) return;
  const dates = await preview(progressSolveInput(state), taskId, signal);
  if (!signal.aborted) rememberPlacement(state, taskId, dates);
}

export function progressPlannedDates(
  state: ProgressPlanning, placementEdited = false, forward?: ProgressForwardPass, solved?: CPMResult,
): (task: Task) => PlannedProgressDates | undefined {
  if (state.datesAsRecorded && !placementEdited) return () => undefined;
  let lookup: ProgressLookup | undefined;
  const current = !placementEdited && !state.scheduleStale && state.cpmResult
    ? plannedDatesBeforeStatusShift(state.cpmResult) : undefined;
  return task => {
    const before = task.time.progressBeforeRecalculation;
    if (before && task.time.actualStart && !task.time.actualFinish) {
      const { status, splitGaps, ...time } = before;
      const projected = { ...task, status, splitGaps, time: { ...task.time, ...time } };
      forward ??= createProgressForwardPass(state);
      const placed = forward?.projectedDates(projected);
      if (placed) return placed;
      const tasks = state.tasks.map(item => item.id === task.id ? projected : item);
      const result = solveProgressPlacement({ ...state, tasks });
      return result.error ? undefined : result.tasks.get(task.id);
    }
    if (solved) return solved.tasks.get(task.id);
    const placed = forward && (task.time.completion < 1 || (placementEdited && forward.onDemand))
      ? forward.earlyDates(task.id) : undefined;
    if (placed) return placed;
    if (current) return current(task);
    const cached = placementEdited ? undefined : placementsFor(state);
    if (cached?.has(task.id)) return cached.get(task.id);
    lookup ??= lookupProgressDates(progressSolveInput(state));
    const dates = lookup(task.id);
    if (!placementEdited && (cached || (isFrozenArray(state.tasks) && Object.isFrozen(state.project)
      && isFrozenArray(state.sequences) && isFrozenArray(state.calendars) && Object.isFrozen(state.calendar)))) {
      rememberPlacement(state, task.id, dates);
    }
    return dates;
  };
}

function createProgressForwardPass(state: ProgressPlanning) {
  const forward = progressForwardPass(progressSolveInput(state), 'edit');
  if (!forward) return;
  const byId = new Map(forward.tasks.map(task => [task.id, task]));
  const accept = (task: Task): boolean => {
    const work = byId.get(task.id);
    if (!work || (task.time.completion >= 1 && !task.time.actualFinish)
      || work.time.scheduleStart !== task.time.scheduleStart || work.time.scheduleFinish !== task.time.scheduleFinish
      || work.time.scheduleDuration !== task.time.scheduleDuration || work.time.durationMinutes !== task.time.durationMinutes
      || work.time.durationType !== task.time.durationType || work.time.durationUnit !== task.time.durationUnit) return false;
    work.time = { ...task.time };
    work.status = task.status;
    work.splitGaps = task.splitGaps;
    forward.markChanged(task.id);
    return true;
  };
  return {
    order: forward.order,
    earlyDates: forward.earlyDates,
    onDemand: forward.onDemand,
    accept,
    projectedDates(task: Task): PlannedProgressDates | undefined {
      const current = byId.get(task.id);
      if (!current) return undefined;
      const original = { ...current };
      if (!accept(task)) return undefined;
      const dates = forward.earlyDates(task.id);
      accept(original);
      return dates;
    },
  };
}

type ProgressForwardPass = NonNullable<ReturnType<typeof createProgressForwardPass>>;

interface LiveProgressPlan {
  lookup: ReturnType<typeof progressPlannedDates>;
  forward?: ProgressForwardPass;
}

const liveProgressStarts = new WeakMap<AppState, LiveProgressPlan>();

export function liveProgressPlannedDates(state: AppState): ReturnType<typeof progressPlannedDates> {
  return task => {
    let plan = liveProgressStarts.get(state);
    if (!plan) {
      const stale = !state.datesAsRecorded && (state.scheduleStale || !state.cpmResult);
      const cached = stale && !task.time.progressBeforeRecalculation ? placementsFor(state) : undefined;
      if (cached?.has(task.id) && supportsProgressLookup(progressSolveInput(state))) return cached.get(task.id);
      const forward = stale ? createProgressForwardPass(state) : undefined;
      plan = { lookup: progressPlannedDates(state, false, forward), forward };
      liveProgressStarts.set(state, plan);
    }
    return plan.lookup(task);
  };
}

export function carryLiveProgressPlan(before: AppState, after: AppState, taskId: string): void {
  if (before === after || before.tasks === after.tasks) return;
  const forward = liveProgressStarts.get(before)?.forward;
  if (!forward || before.project !== after.project || before.activeDocumentId !== after.activeDocumentId
    || before.sequences !== after.sequences || before.calendars !== after.calendars || before.calendar !== after.calendar
    || before.datesAsRecorded !== after.datesAsRecorded || before.cpmResult !== after.cpmResult) return;
  const index = before.tasks.findIndex(item => item.id === taskId);
  const task = after.tasks[index];
  if (!task || task.id !== taskId || before.tasks.length !== after.tasks.length
    || before.tasks.some((item, i) => i !== index && item !== after.tasks[i])
    || !forward.accept(task)) return;
  liveProgressStarts.delete(before);
  liveProgressStarts.set(after, { lookup: progressPlannedDates(after, false, forward), forward });
}

export function taskPlacementChanged(before: Task, after: Task): boolean {
  return taskTriggerChanges(before, after).levelingGaps
    || before.isMilestone !== after.isMilestone || before.milestoneKind !== after.milestoneKind
    || before.isHammock !== after.isHammock || before.time.remainingTime !== after.time.remainingTime
    || before.time.remainingMinutes !== after.time.remainingMinutes;
}

export function progressCanShiftOtherTasks(state: ProgressPlanning): (id: string) => boolean {
  if (state.tasks.some(task => task.isHammock || task.constraint?.type === 'ALAP' || task.constraint2?.type === 'ALAP')) {
    return () => true;
  }
  const { sequences } = expandSummaryRelations(state.tasks, state.sequences);
  const predecessors = new Set(sequences.map(sequence => sequence.predecessorId));
  if (sequences.length && !state.datesAsRecorded) {
    const input = progressSolveInput(state);
    if (asapFromNetwork(input.schedulingOptions) || !supportsProgressLookup(input)) {
      const successors = new Set(sequences.map(sequence => sequence.successorId));
      return id => predecessors.has(id) || !successors.has(id);
    }
  }
  return id => predecessors.has(id);
}

function recordedProgressChanges(state: ProgressPlanning) {
  const { sequences } = expandSummaryRelations(state.tasks, state.sequences);
  const links = groupBy(sequences, sequence => sequence.predecessorId);
  const affected = new Set<string>();
  const changed = (id: string) => {
    const queue = [id];
    for (const taskId of queue) {
      for (const { successorId } of links.get(taskId) ?? []) {
        if (affected.has(successorId)) continue;
        affected.add(successorId);
        queue.push(successorId);
      }
    }
  };
  return { canShift: (id: string) => links.has(id), changed, affected };
}

export function progressPlacementForBatch(
  state: ProgressPlanning, ids: ReadonlySet<string>, statusDate: string | undefined,
) {
  if (ids.size < 2) return;
  const recorded = state.datesAsRecorded ? recordedProgressChanges(state) : undefined;
  const canShiftOtherTasks = recorded?.canShift ?? progressCanShiftOtherTasks(state);
  if (![...ids].some(canShiftOtherTasks)) return;
  let forward = createProgressForwardPass(state);
  const initial = forward ? undefined : solveProgressPlacement(state);
  if (initial?.error) return;

  const tasks = [...state.tasks];
  const indexes = new Map(tasks.map((task, index) => [task.id, index]));
  let lookup = progressPlannedDates(state, false, forward, initial);
  let activeStatusDate = state.project.statusDate;
  const order = (forward?.order ?? [...initial!.tasks.keys()]).filter(id => ids.has(id));
  return {
    order,
    plannedDates: (task: Task) => recorded && !recorded.affected.has(task.id) ? undefined : lookup(task),
    accept: (before: Task, after: Task) => {
      const index = indexes.get(before.id);
      if (index === undefined || !taskPlacementChanged(before, after)) return;
      tasks[index] = after;
      if (canShiftOtherTasks(before.id)) {
        recorded?.changed(before.id);
        const updated = { ...state, tasks, project: { ...state.project, statusDate } };
        if (activeStatusDate !== statusDate) forward = createProgressForwardPass(updated);
        else if (forward && !forward.accept(after)) forward = undefined;
        activeStatusDate = statusDate;
        lookup = progressPlannedDates(updated, true, forward);
      }
    },
  };
}

export function progressPlannedDatesAfterEdit(
  state: AppState, before: Task, edited: Task, completing: boolean,
): PlannedProgressDates | undefined {
  const { completion, actualStart, actualFinish } = before.time;
  const placement = !actualStart && edited.time.actualStart
    ? { ...edited, status: before.status, time: { ...edited.time, completion, actualStart, actualFinish } }
    : edited;
  if (!taskPlacementChanged(before, placement)) return progressPlannedDates(state)(placement);
  const updated = { ...placement, time: { ...placement.time } };
  const changes = taskTriggerChanges(before, updated);
  if (changes.timeBase) {
    const hoursPerDay = taskCalendarHoursPerDay(before, state.calendars, state.calendar);
    settleDurationAftermath(updated, state, taskWorkMinutesOf(before, hoursPerDay), hourInputFinishBasis(before));
    if (completing) {
      const dates = durationCompletionDates(updated, before.time,
        resolveCalendar(updated.calendarId, state.calendars, state.calendar),
        effectiveSchedulingOptions(state.project).workdayDurationMeasure === true);
      if (dates) return dates;
    }
  } else if (changes.levelingGaps) clearLevelingGaps(updated);
  const tasks = state.tasks.map(task => task.id === updated.id ? updated : task);
  return progressPlannedDates({ ...state, tasks }, true)(updated);
}
