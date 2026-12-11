import { solveInputFor } from '@/engine/scheduler/solveInput';
import { cloneTasksForSolve, solveProject } from '@/engine/scheduler/solveProject';
import type { Task } from '@/types/task';
import { shownFinish, shownStart } from '@/utils/taskDates';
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
