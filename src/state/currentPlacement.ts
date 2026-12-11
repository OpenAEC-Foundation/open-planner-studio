import { solveInputFor } from '@/engine/scheduler/solveInput';
import { cloneTasksForSolve, solveProject } from '@/engine/scheduler/solveProject';
import type { AppState } from './appStore';

type PlacementSource = Pick<AppState, 'tasks' | 'sequences' | 'project' | 'calendar' | 'calendars' | 'scheduleStale'>;

export type PlacedStartOf = (taskId: string) => string | null | undefined;

export function placedStartOf(state: PlacementSource): PlacedStartOf {
  if (!state.scheduleStale) return () => undefined;
  let starts: Map<string, string> | null | undefined;
  return (taskId) => {
    if (starts === undefined) {
      const tasks = cloneTasksForSolve(state.tasks);
      const result = solveProject(solveInputFor(state.project, tasks, state.sequences, state.calendar, state.calendars));
      starts = result.error ? null : new Map(tasks.map(task => [task.id, task.time.earlyStart || task.time.scheduleStart]));
    }
    return starts === null ? null : starts.get(taskId) ?? null;
  };
}
