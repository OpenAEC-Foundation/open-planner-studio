import { solveInputFor } from '@/engine/scheduler/solveInput';
import { cloneTasksForSolve, solveProject } from '@/engine/scheduler/solveProject';
import { CPMSolver } from '@/engine/scheduler/CPMSolver';
import { expandSummaryRelations, leafTasksForSolve } from '@/engine/scheduler/expandSummaryRelations';
import { countsFromStart } from '@/engine/scheduler/phaseDuration';
import type { Task } from '@/types/task';
import { shownFinish, shownStart, startIsActual } from '@/utils/taskDates';
import type { TaskPlacement } from '@/utils/taskDurationInput';
import type { AppState } from './appStore';

type PlacementSource = Pick<AppState, 'tasks' | 'sequences' | 'project' | 'calendar' | 'calendars' | 'scheduleStale' | 'cpmResult'>;

export type PlacementOf = (taskId: string) => TaskPlacement | null | undefined;

function placementFrom(tasks: readonly Task[], resumes: Readonly<Record<string, string>> | undefined): PlacementOf {
  let byId: Map<string, Task> | null = null;
  return (taskId) => {
    byId ??= new Map(tasks.map(task => [task.id, task]));
    const task = byId.get(taskId);
    if (!task) return undefined;
    const resume = resumes?.[taskId];
    return { start: shownStart(task), finish: shownFinish(task), ...(resume ? { resume } : {}) };
  };
}

export function placementOf(state: PlacementSource): PlacementOf {
  if (!state.scheduleStale) return placementFrom(state.tasks, state.cpmResult?.remainingStartByTaskId);
  let solved: PlacementOf | null | undefined;
  return (taskId) => {
    if (solved === undefined) {
      const tasks = cloneTasksForSolve(state.tasks);
      const result = solveProject(solveInputFor(state.project, tasks, state.sequences, state.calendar, state.calendars));
      solved = result.error ? null : placementFrom(tasks, result.remainingStartByTaskId);
    }
    return solved === null ? null : solved(taskId);
  };
}

function finishingAt(task: Task, finish: string): Task {
  return {
    ...task,
    id: `${task.id}:typed-finish`,
    manuallyScheduled: true,
    constraint: undefined,
    constraint2: undefined,
    splitGaps: undefined,
    status: 'NOT_STARTED',
    time: { ...task.time, scheduleStart: finish, scheduleFinish: finish, completion: 0, actualStart: undefined, actualFinish: undefined },
  };
}

export function startsForTypedFinishes(
  state: PlacementSource, finishes: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  const input = solveInputFor(state.project, cloneTasksForSolve(state.tasks), state.sequences, state.calendar, state.calendars);
  const leaves = leafTasksForSolve(input.tasks);
  const typedEnds = new Map(leaves.flatMap(task => {
    const finish = finishes.get(task.id);
    return finish === undefined ? [] : [[task.id, finishingAt(task, finish)] as const];
  }));
  const sequences = expandSummaryRelations(input.tasks, input.sequences).sequences.map(sequence => {
    const end = typedEnds.get(sequence.predecessorId);
    if (!end) return sequence;
    const predecessorId = countsFromStart(sequence.type) ? sequence.predecessorId : end.id;
    return { ...sequence, predecessorId, measuredBy: { start: sequence.predecessorId, finish: end.id } };
  });
  const result = new CPMSolver([...leaves, ...typedEnds.values()], sequences, input.calendar, input.calendars, input).solve();
  if (result.error) return new Map();
  return new Map(leaves.flatMap(task => {
    const start = startIsActual(task) ? shownStart(task) : result.tasks.get(task.id)?.earlyStart;
    return finishes.has(task.id) && start ? [[task.id, start] as const] : [];
  }));
}
