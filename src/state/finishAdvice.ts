import { blocksClock, dayEndInstant } from '@/engine/calendar/workdayRules';
import { hasRecordedProgress } from '@/engine/progressEntry';
import { taskCountsInWorkdays } from '@/engine/scheduler/conventions/durationMeasure';
import { finishOfTaskDuration } from '@/engine/scheduler/duration';
import type { CPMResult, TaskDateDriver } from '@/engine/scheduler/cpmResultTypes';
import { solveInputFor } from '@/engine/scheduler/solveInput';
import { cloneTasksForSolve, solveProject, type SolveProjectInput } from '@/engine/scheduler/solveProject';
import { formatInstant, parseInstant } from '@/utils/dateUtils';
import { isLeafTask } from '@/utils/taskHierarchy';
import type { FinishSeed } from './documentSaveState';
import type { AppState } from './appStoreFactory';
import { DayClockCache, normalizeTaskDate, taskDateContext } from './migrations/minuteModel';

type Plan = Pick<AppState, 'project' | 'tasks' | 'sequences' | 'calendar' | 'calendars'>;

type ActivePlan = Pick<AppState, 'activeDocumentId' | 'documents' | 'project'>;

export function provisionalStart(s: ActivePlan): FinishSeed | undefined {
  if (s.project.startDate) return undefined;
  return s.documents.find(d => d.id === s.activeDocumentId)?.finishSeed;
}

export function newTaskStart(s: ActivePlan) {
  return s.project.startDate || provisionalStart(s)?.date || '';
}

export function rememberProvisionalStart(s: ActivePlan, task: Plan['tasks'][number], supplied?: string) {
  const seed = provisionalStart(s);
  if (seed && (!supplied || supplied === seed.date)) seed.anchors[task.id] = task.time.scheduleStart;
}

export function isProvisional(task: Plan['tasks'][number], seed: FinishSeed) {
  return isLeafTask(task) && !task.isHammock && !task.manuallyScheduled && !hasRecordedProgress(task.time)
    && task.time.scheduleStart === seed.anchors[task.id];
}

export function planHasProgress(tasks: Plan['tasks']) {
  return tasks.some(t => isLeafTask(t) && hasRecordedProgress(t.time));
}

export function setProvisionalTaskStarts(plan: SolveProjectInput, seed: FinishSeed, start: string) {
  const clocks = new DayClockCache(plan.calendar, plan.calendars);
  for (const task of plan.tasks) {
    if (!isProvisional(task, seed)) continue;
    const context = taskDateContext(task, clocks);
    const next = normalizeTaskDate(start, 'scheduleStart', context);
    const clock = clocks.calendarClock(task.calendarId);
    if (!next || clock.kind !== 'blocks') continue;
    const finish = finishOfTaskDuration(task, clock.engine, parseInstant(next), taskCountsInWorkdays(task, plan.schedulingOptions));
    task.time.scheduleStart = next;
    task.time.scheduleFinish = formatInstant(finish, 'hour');
  }
}

function driverPath(result: CPMResult, tasks: Plan['tasks']) {
  const byId = new Map(tasks.map(t => [t.id, t]));
  const path: string[] = [];
  let id = '';
  let finish = '';
  for (const [key, time] of result.tasks) {
    if (time.earlyFinish > finish) {
      id = key;
      finish = time.earlyFinish;
    }
  }
  const seen = new Set<string>();
  while (id && !seen.has(id)) {
    seen.add(id);
    const task = byId.get(id);
    if (!task) break;
    path.push(task.name || task.wbsCode);
    const driver: TaskDateDriver | undefined = result.dateDriverByTaskId?.[id];
    if (driver?.kind !== 'relation') {
      return {
        path: path.reverse(), reason: driver?.kind, from: result.tasks.get(id)?.earlyStart,
        constraint: task.constraint2 ? undefined : task.constraint,
      };
    }
    id = driver.predecessorIds[0];
  }
  return { path: path.reverse() };
}

function incomplete(result: CPMResult) {
  return result.error || !result.projectEnd || result.cappedTaskIds?.length || result.droppedSequenceIds?.length;
}

function conflict(result: CPMResult, sequences: Plan['sequences']) {
  return result.violatedConstraintTaskIds[0] ?? result.externalSuccessorViolations?.[0]?.taskId
    ?? sequences.find(s => s.id === result.outOfSequenceSequenceIds[0])?.successorId;
}

export function finishAdvice(plan: Plan, seed?: FinishSeed) {
  const { project, tasks, sequences, calendar, calendars } = plan;
  const progress = planHasProgress(tasks);
  const proposing = seed && !project.startDate && !progress;
  if (!tasks.some(t => isLeafTask(t) && !t.isHammock
    && (!proposing || (!t.isMilestone && (t.time.durationMinutes ?? t.time.scheduleDuration) > 0)))) return { kind: 'empty' } as const;

  const clock = blocksClock(calendar);
  const target = dayEndInstant(clock, project.endDate) ?? project.endDate;
  const limit = parseInstant(target);
  if (isNaN(limit.getTime()) || clock.kind !== 'blocks') return { kind: 'error' } as const;
  const provisional = proposing ? new Set(tasks.filter(t => isProvisional(t, seed)).map(t => t.id)) : undefined;
  const calculate = (startDate: string, backward = false) => {
    const input = solveInputFor({ ...project, startDate }, cloneTasksForSolve(tasks), sequences, calendar, calendars);
    if (seed && startDate && !progress) setProvisionalTaskStarts(input, seed, startDate);
    if (backward) {
      input.schedulingOptions.useProjectEndDateForFloat = true;
      input.provisionalTaskIds = provisional;
    }
    return solveProject({ ...input, traceDateDrivers: !backward });
  };
  let start = project.startDate;
  const propose = !!provisional?.size;
  if (propose) {
    const backward = calculate('', true);
    if (incomplete(backward) || !backward.latestProjectStart) return { kind: 'error' } as const;
    start = backward.latestProjectStart;
  }
  const result = calculate(start);
  if (incomplete(result)) return { kind: 'error' } as const;
  const finish = parseInstant(result.projectEnd);
  const blocked = conflict(result, sequences);
  return {
    kind: 'calculated' as const, target, finish: result.projectEnd, progress,
    late: finish > limit,
    daysLate: Math.round(clock.engine.measuredWorkdaysBetween(limit, finish) * 10) / 10,
    conflict: blocked ? tasks.find(t => t.id === blocked)?.name || blocked : undefined,
    latest: propose && !blocked && finish <= limit ? start : undefined,
    ...driverPath(result, tasks),
  };
}
