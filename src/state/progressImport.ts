import { freeze } from 'immer';
import { actualStartQuestionFor, hasRecordedProgress, progressEntryStatusDate } from '@/engine/progressEntry';
import { isElapsedTask } from '@/engine/scheduler/duration';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { planTaskCellEdits } from '@/engine/taskGrid/taskEditPlan';
import { captureProgressWork, settleProgressWork } from '@/engine/work/workRuleApply';
import { progressPlanSteps, type ProgressPlanDeps } from '@/services/progressImport/buildPlan';
import type { ProgressConflictChoices, ProgressImportPlan, ProgressOverrides, ProgressRow } from '@/services/progressImport/types';
import type { ResourceAssignment } from '@/types/resource';
import type { Task } from '@/types/task';
import type { AppState } from './appStore';
import { prepareResourceLoad } from './resourceLoadReuse';
import { touchProjectStatusDate } from './projectPatch';
import { documentContentOf } from './documentSaveState';
import { buildTaskEditPlanEnvironment } from './gridTransaction';
import { normalizeTaskDates } from './migrations/minuteModel';
import { progressPlacementForBatch, progressPlannedDates } from './progressPlannedDates';

export interface ProgressImportEntryOptions {
  today?: string;
  conflictChoices?: ProgressConflictChoices;
}

export function progressImportDeps(s: AppState, today: string | undefined): ProgressPlanDeps {
  const statusDate = progressEntryStatusDate(s.project.statusDate, today);
  const statusDateIsToday = !s.project.statusDate;
  const baseDates = progressPlannedDates(s);
  return {
    preparePlacement: ids => progressPlacementForBatch(s, ids, statusDate),
    planEdits: (task, edits, plannedDates = baseDates) => {
      const environment = { ...buildTaskEditPlanEnvironment(s, task), plannedDates };
      const planned = planTaskCellEdits(task, edits, statusDate ? { ...environment, statusDate, statusDateIsToday } : environment);
      if (!planned.ok || !today) return planned;
      const wrote = (columnId: string) => edits.some(edit => String(edit.columnId) === columnId && !!edit.value);
      const question = actualStartQuestionFor(task, planned.value.task, statusDate, {
        actualStart: wrote('task.time.actualStart'),
        actualFinish: wrote('task.time.actualFinish'),
      }, isElapsedTask(task) ? undefined : resolveCalendar(task.calendarId, s.calendars, s.calendar),
      wrote('task.time.completion') ? () => plannedDates(task)?.earlyStart : undefined, statusDateIsToday);
      if (!question) return planned;
      return {
        ok: false,
        errors: [{
          code: 'actualStartRequired',
          messageKey: 'taskGrid.validation.actualStartRequired',
          taskId: task.id,
          value: { statusDate: question.statusDate, suggested: question.suggested, latest: question.latest },
        }],
      };
    },
  };
}

export function progressImportInputs(s: AppState): readonly unknown[] {
  return [
    s.applyProgressImport, s.activeDocumentId, documentContentOf(s, s.activeDocumentId)?.content,
    s.tasks, s.assignments, s.resources, s.sequences, s.project, s.calendar, s.calendars,
    s.cpmResult, s.scheduleStale, s.datesAsRecorded, s.customTaskTypes, s.activityCodeTypes, s.customFieldDefs,
  ];
}

export interface PreparedProgressImport {
  plan: ProgressImportPlan;
  current: (s: AppState) => boolean;
  tasks?: Task[];
  assignments?: ResourceAssignment[];
  load?: AppState['resourceLoadResult'];
  statusDateToday?: string;
}

export function* prepareProgressImport(
  s: AppState, rows: readonly ProgressRow[], overrides?: ProgressOverrides,
  opts?: ProgressImportEntryOptions & { prepareLoad?: boolean },
): Generator<void, PreparedProgressImport> {
  const inputs = progressImportInputs(s);
  const current = (state: AppState) => progressImportInputs(state).every((value, i) => value === inputs[i]);
  const plan = yield* progressPlanSteps(rows, s.tasks, progressImportDeps(s, opts?.today), overrides, opts?.conflictChoices);
  if (!plan.appliedCount || plan.unresolvedConflictCount) return { plan, current };

  const changes = new Map<string, Task>();
  let statusDateToday: string | undefined;
  for (const row of plan.rows) {
    if (row.outcome !== 'apply' || !row.taskId || !row.plannedTask) continue;
    changes.set(row.taskId, row.plannedTask);
    if (!s.project.statusDate && opts?.today && hasRecordedProgress(row.plannedTask.time)) statusDateToday = opts.today;
  }
  const assignmentIndices = new Map<string, number[]>();
  for (const [i, a] of s.assignments.entries()) {
    if (!changes.has(a.taskId)) continue;
    const group = assignmentIndices.get(a.taskId);
    if (group) group.push(i);
    else assignmentIndices.set(a.taskId, [i]);
  }
  const tasks = s.tasks.slice();
  let assignments: ResourceAssignment[] | undefined;
  for (const [index, before] of s.tasks.entries()) {
    const planned = changes.get(before.id);
    if (!planned) continue;
    const task = normalizeTaskDates(planned, s);
    const indices = assignmentIndices.get(before.id);
    if (indices) {
      const own = indices.map(i => ({ ...s.assignments[i] }));
      settleProgressWork(task, own, captureProgressWork(before, s));
      for (const [j, i] of indices.entries()) {
        const a = own[j];
        const prior = s.assignments[i];
        if (a.remainingWorkMinutes === prior.remainingWorkMinutes && a.actualWorkMinutes === prior.actualWorkMinutes) continue;
        assignments ??= s.assignments.slice();
        assignments[i] = freeze(a, true);
      }
    }
    tasks[index] = freeze(task, true);
    yield;
  }
  freeze(tasks);
  if (assignments) freeze(assignments);
  const prepared: PreparedProgressImport = { plan, current, tasks, assignments, statusDateToday };
  if (opts?.prepareLoad && s.assignments.length) {
    const project = statusDateToday ? { ...s.project, statusDate: statusDateToday } : s.project;
    prepared.load = yield* prepareResourceLoad({
      tasks, assignments: assignments ?? s.assignments, project, resources: s.resources,
      calendar: s.calendar, calendars: s.calendars, cpmResult: s.cpmResult,
    }, s.resourceLoadResult);
  }
  return prepared;
}

export function applyProgressUpdates(s: AppState, prepared: PreparedProgressImport): void {
  if (prepared.statusDateToday) touchProjectStatusDate(s, prepared.statusDateToday);
  if (prepared.tasks) s.tasks = prepared.tasks;
  if (prepared.assignments) s.assignments = prepared.assignments;
  if (prepared.load !== undefined) s.resourceLoadResult = prepared.load;
}
