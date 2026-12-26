import type { CommandCall } from '@/commands/command';
import type { AppState } from '@/state/appStore';
import type { PhaseAssignmentChoice } from '@/state/structuralTransition';
import type { TaskDialogDraft, TaskDialogStartEdit } from '@/state/taskDialogSave';
import { completionPercent } from '@/state/mcpValidation';
import type { Task, TaskTime } from '@/types/task';
import type { CustomTaskType } from '@/types/taskType';
import type { TaskUnitConversion } from '@/utils/taskDurationInput';
import { isSummaryTask } from '@/utils/taskHierarchy';
import { sameValue } from '@/utils/sameValue';

export const NEW_TASK_TEMP_ID = 'tmp-task-dialog';

export interface TaskDialogCallsInput {
  opened: Task | null;
  draft: TaskDialogDraft;
  startEdit?: TaskDialogStartEdit;
  phaseAssignments?: PhaseAssignmentChoice;
  actualStart?: string;
  state: Pick<AppState, 'project' | 'customTaskTypes'>;
  personalTaskTypes: readonly CustomTaskType[];
  today: string;
}

type Fields = Record<string, unknown>;

const PROGRESS_KEYS = ['completion', 'actualStart', 'actualFinish'] as const;

function nativeDuration(time: TaskTime): number {
  return time.durationUnit === 'hours' ? (time.durationMinutes ?? 0) / 60 : time.scheduleDuration;
}

export interface TaskDialogDuration {
  unit: TaskTime['durationUnit'];
  amount: number;
}

export type TaskDialogUnitConversion = TaskUnitConversion & { from: TaskDialogDuration };

function dialogDuration(time: TaskTime): TaskDialogDuration {
  return { unit: time.durationUnit, amount: nativeDuration(time) };
}

export function dialogUnitConversion(draft: TaskDialogDraft, conversion: TaskUnitConversion): TaskDialogUnitConversion {
  const previous = draft.unitConversion;
  const chained = previous && sameValue(dialogDuration(previous.time), dialogDuration(draft.time));
  return { ...conversion, from: chained ? previous.from : dialogDuration(draft.time) };
}

function fieldsOf(task: Task): Fields {
  return {
    name: task.name,
    description: task.description,
    wbs: task.wbsCode,
    taskType: task.taskType,
    customTaskType: task.customTaskTypeId ?? null,
    isMilestone: task.isMilestone,
    milestoneKind: task.milestoneKind ?? null,
    mandatory: task.mandatory === true,
    isHammock: task.isHammock === true,
    constraint: task.constraint ?? null,
    constraint2: task.constraint2 ?? null,
    deadline: task.deadline ?? null,
    expectedFinish: task.p6ExpectedFinish ?? null,
    notes: task.notes && task.notes.length > 0 ? task.notes : null,
    calendarId: task.calendarId ?? null,
    workRule: task.workRule ?? null,
  };
}

const BLANK: Fields = {
  description: '', wbs: '', customTaskType: null, isMilestone: false, milestoneKind: null, mandatory: false,
  isHammock: false, constraint: null, constraint2: null, deadline: null, expectedFinish: null, notes: null,
  calendarId: null, workRule: null,
};

function changedFields(before: Fields, after: Fields): Fields {
  return Object.fromEntries(Object.entries(after).filter(([key, value]) => !sameValue(value, before[key])));
}

function customTaskTypeParam(id: string, { state, personalTaskTypes }: TaskDialogCallsInput): Fields {
  if (state.customTaskTypes.some(type => type.id === id)) return { id };
  const own = personalTaskTypes.find(type => type.id === id);
  return own ? { id, name: own.name, color: own.color } : { id };
}

function commandFields(fields: Fields, input: TaskDialogCallsInput): Fields {
  const { customTaskType, wbs, ...rest } = fields;
  return {
    ...rest,
    ...(wbs !== undefined && !input.state.project.wbsAutoNumber ? { wbs } : {}),
    ...(customTaskType !== undefined
      ? { customTaskType: typeof customTaskType === 'string' ? customTaskTypeParam(customTaskType, input) : null }
      : {}),
  };
}

function durationFields(draft: TaskDialogDraft, opened: Task | null): Fields {
  if (draft.isMilestone || (opened && isSummaryTask(opened))) return {};
  const unit = draft.time.durationUnit;
  const amount = nativeDuration(draft.time);
  if (!opened) return { duration: amount, durationUnit: unit };
  const unitChanged = unit !== opened.time.durationUnit;
  const conversion = draft.unitConversion;
  if (unitChanged && conversion && sameValue(dialogDuration(conversion.time), dialogDuration(draft.time))
    && sameValue(conversion.from, dialogDuration(opened.time))) {
    return { durationUnit: unit };
  }
  return unitChanged || amount !== nativeDuration(opened.time) ? { duration: amount, durationUnit: unit } : {};
}

function progressFields(draft: TaskDialogDraft, opened: Task | null, input: TaskDialogCallsInput): Fields {
  if (opened && isSummaryTask(opened)) return {};
  const before = opened?.time ?? { completion: 0, actualStart: undefined, actualFinish: undefined };
  const progress: Fields = {};
  for (const key of PROGRESS_KEYS) {
    if (draft.time[key] === before[key]) continue;
    if ((key === 'actualStart' && draft.inferredActualStart) || (key === 'actualFinish' && draft.inferredActualFinish)) continue;
    progress[key] = key === 'completion' ? completionPercent(draft.time.completion) : draft.time[key] ?? null;
  }
  if (input.actualStart) progress.actualStart = input.actualStart;
  if (Object.keys(progress).length === 0) return {};
  return input.state.project.statusDate ? progress : { ...progress, statusDate: input.today };
}

function editCalls(opened: Task, input: TaskDialogCallsInput): CommandCall[] {
  const { draft } = input;
  const fields = {
    ...commandFields(changedFields(fieldsOf(opened), fieldsOf(draft)), input),
    ...durationFields(draft, opened),
    ...(input.startEdit ? { start: input.startEdit.date } : {}),
  };
  const progress = progressFields(draft, opened, input);
  const calls: CommandCall[] = [];
  if (Object.keys(fields).length > 0 || Object.keys(progress).length > 0) {
    calls.push({
      id: 'task.update',
      params: { updates: [{ id: opened.id, ...(Object.keys(fields).length > 0 ? { fields } : {}), ...(Object.keys(progress).length > 0 ? { progress } : {}) }] },
    });
  }
  if ((draft.parentId || null) !== opened.parentId) {
    calls.push({
      id: 'task.move',
      params: { id: opened.id, newParentId: draft.parentId || null, ...(input.phaseAssignments ? { phaseAssignments: input.phaseAssignments } : {}) },
    });
  }
  return calls;
}

function newTaskCalls(input: TaskDialogCallsInput): CommandCall[] {
  const { draft } = input;
  const fields = {
    name: draft.name,
    taskType: draft.taskType,
    ...commandFields(changedFields(BLANK, fieldsOf(draft)), input),
    ...durationFields(draft, null),
    ...(input.startEdit ? { start: input.startEdit.date } : {}),
  };
  const task = { tempId: NEW_TASK_TEMP_ID, ...fields, ...(draft.parentId ? { parentId: draft.parentId } : {}) };
  const calls: CommandCall[] = [{
    id: 'task.add',
    params: { tasks: [task], ...(input.phaseAssignments ? { phaseAssignments: input.phaseAssignments } : {}) },
  }];
  const progress = progressFields(draft, null, input);
  if (Object.keys(progress).length > 0) {
    calls.push({ id: 'task.update', params: { updates: [{ id: NEW_TASK_TEMP_ID, progress }] } });
  }
  return calls;
}

export function taskDialogCalls(input: TaskDialogCallsInput): CommandCall[] {
  return input.opened ? editCalls(input.opened, input) : newTaskCalls(input);
}
