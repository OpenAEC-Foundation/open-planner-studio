import { useAppStore } from '@/state/appStore';
import { withTransaction } from '@/state/batchTransaction';
import { createSnapshot, restoreSnapshot } from '@/state/snapshot';
import { endOfListPosition } from '@/state/taskInsertActions';
import { GHOST_TASK_ID, lastTaskRow, retargetNewRowIntents } from '@/engine/taskGrid/ghostRow';
import { newTaskTimeUnit, settleNewTaskMeasure } from '@/state/newTaskMeasure';
import { buildNewTask, createDefaultTaskTime, deriveScheduleDurationFromMinutes, seedNewHourTaskFinish } from '@/utils/taskDefaults';
import { effHoursPerDay } from '@/utils/taskDuration';
import { localTodayIso } from '@/utils/dateUtils';
import type { ViewRow } from '@/engine/view/visibleRows';
import type { Project } from '@/types/project';
import type { Task } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import type { GridMutationOptions } from '@/state/gridTransaction';
import type { TaskGridPastePlan } from '@/engine/taskGrid/clipboard';
import type { CellValidationError, GridIntent, GridResult } from '@/types/taskGrid';

export interface NewRowTemplateInput {
  calendar: WorkCalendar;
  constructionMode: boolean;
  project: Project;
  tasks: readonly Task[];
  viewRows: readonly ViewRow[];
}

export function newRowTemplate(input: NewRowTemplateInput): Task {
  const { calendar, project } = input;
  const parentId = lastTaskRow(input.viewRows)?.task.parentId ?? null;
  const task = buildNewTask({ name: '' }, {
    id: GHOST_TASK_ID,
    parentId,
    parentTask: parentId ? input.tasks.find(candidate => candidate.id === parentId) : undefined,
    constructionMode: input.constructionMode,
    time: createDefaultTaskTime(project.startDate || localTodayIso(), 5, newTaskTimeUnit(project), calendar),
  });
  const hoursPerDay = effHoursPerDay(calendar);
  deriveScheduleDurationFromMinutes(task.time, hoursPerDay);
  settleNewTaskMeasure(task, project, false, hoursPerDay);
  seedNewHourTaskFinish(task, undefined, calendar);
  return task;
}

export function newRowNames(plan: TaskGridPastePlan, defaultName: string): Map<string, string> {
  const names = new Map((plan.newTaskIds ?? []).map(id => [id, defaultName] as const));
  for (const write of plan.writes) {
    if (write.kind === 'cell-edit' && write.columnId === 'task.name' && names.has(write.taskId)
      && typeof write.value === 'string') {
      names.set(write.taskId, write.value);
    }
  }
  return names;
}

const notCreated: GridResult<never, readonly CellValidationError[]> = {
  ok: false,
  errors: [{ code: 'invalid', messageKey: 'taskGrid.validation.invalid' }],
};

export function runGridMutationWithNewTasks(
  intents: readonly GridIntent[],
  newTaskIds: readonly string[],
  newTaskName: string,
  options: GridMutationOptions = {},
): GridResult<readonly string[], readonly CellValidationError[]> {
  if (newTaskIds.length === 0) {
    const result = useAppStore.getState().runGridMutation(intents, options);
    return result.ok ? { ok: true, value: [] } : result;
  }
  const start = useAppStore.getState();
  const before = createSnapshot(start);
  const { isDirty, importPristine } = start;
  const created: string[] = [];
  let result: GridResult<void, readonly CellValidationError[]> = notCreated;
  withTransaction(() => {
    for (let index = 0; index < newTaskIds.length; index++) {
      const previous = created[index - 1];
      const id = useAppStore.getState().addTask({
        name: newTaskName,
        ...(previous ? { position: { anchorId: previous, where: 'below' as const } } : endOfListPosition()),
      });
      if (!id) break;
      created.push(id);
    }
    if (created.length === newTaskIds.length) {
      const taskIds = new Map(newTaskIds.map((placeholder, index) => [placeholder, created[index]] as const));
      result = useAppStore.getState().runGridMutation(
        retargetNewRowIntents(intents, taskIds),
        { ...options, recordHistory: false },
      );
    }
    if (!result.ok) {
      useAppStore.setState(state => {
        restoreSnapshot(state, before, { markDirty: false, clearImportPristine: false });
        state.isDirty = isDirty;
        state.importPristine = importPristine;
      });
    }
  }, newTaskIds.length === 1 ? 'Taak toevoegen' : 'Taken toevoegen');
  if (!result.ok) {
    useAppStore.getState().recomputeViewRows();
    const placeholders = new Map(created.map((id, index) => [id, newTaskIds[index]] as const));
    return {
      ok: false,
      errors: result.errors.map(error => (error.taskId && placeholders.has(error.taskId)
        ? { ...error, taskId: placeholders.get(error.taskId) }
        : error)),
    };
  }
  return { ok: true, value: created };
}
