import { effectiveWorkTimeBands } from '@/utils/effectiveWorkTime';
import type { Task } from '@/types/task';
import type { PlannedProgressDates } from '@/engine/taskMutationRules';
import type { Sequence } from '@/types/sequence';
import type { WorkCalendar } from '@/types/calendar';
import type { EffectiveSchedulingOptions, ProgressMode } from '@/types/project';
import { CPMSolver, type CPMResult } from './CPMSolver';
import { applyCpmResult } from './applyCpmResult';
import { expandSummaryRelations, foldSyntheticSequenceIds, leafTasksForSolve } from './expandSummaryRelations';

export interface SolveProjectInput {
  tasks: Task[];
  sequences: Sequence[];
  calendar: WorkCalendar;
  calendars: WorkCalendar[];
  dataDate?: string;
  progressMode?: ProgressMode;
  schedulingOptions: EffectiveSchedulingOptions;
  projectStartDate?: string;
  projectEndDate?: string;
  traceDateDrivers?: boolean;
  provisionalTaskIds?: ReadonlySet<string>;
}

export function solveProject(input: SolveProjectInput, originalTasks?: readonly Task[]): CPMResult {
  const leafTasks = leafTasksForSolve(input.tasks);
  const { sequences: expandedSequences, droppedSequenceIds: expansionDropped } =
    expandSummaryRelations(input.tasks, input.sequences);
  const solver = new CPMSolver(leafTasks, expandedSequences, input.calendar, input.calendars, {
    dataDate: input.dataDate,
    progressMode: input.progressMode,
    schedulingOptions: input.schedulingOptions,
    projectStartDate: input.projectStartDate,
    projectEndDate: input.projectEndDate,
    traceDateDrivers: input.traceDateDrivers,
    provisionalTaskIds: input.provisionalTaskIds,
  });
  const result = solver.solve();
  foldSyntheticSequenceIds(result);
  if (expansionDropped.length > 0) {
    result.droppedSequenceIds = [...new Set([...(result.droppedSequenceIds ?? []), ...expansionDropped])];
  }

  if (result.error) return result;

  applyCpmResult(input.tasks, result, { projectCalendar: input.calendar, calendars: input.calendars });

  if (originalTasks) rememberProgressPlan(result, { ...input, tasks: originalTasks });
  return result;
}

type ProgressPlanInput = Omit<SolveProjectInput, 'tasks'> & { tasks: readonly Task[] };
type ProgressPlan = {
  input?: ProgressPlanInput;
  dates: Map<string, PlannedProgressDates | undefined>;
};

export function supportsProgressLookup(input: ProgressPlanInput): boolean {
  return !input.schedulingOptions.p6CompletedDataDateWindow
    && [input.calendar, ...input.calendars].every(cal =>
      !cal.boundedWorkingTimes?.length && cal.workDays.length > 0 && effectiveWorkTimeBands(cal));
}

export function progressForwardPass(input: ProgressPlanInput, mode: 'lookup' | 'edit') {
  const onDemand = supportsProgressLookup(input);
  if (!onDemand && mode === 'lookup') return;
  const leaves = leafTasksForSolve(input.tasks);
  const tasks = mode === 'edit' ? cloneTasksForSolve(leaves) : leaves;
  const { sequences } = expandSummaryRelations(input.tasks, input.sequences);
  const solver = new CPMSolver(tasks, sequences, input.calendar, input.calendars, input);
  const forward = solver.createIncrementalForwardPass(onDemand ? 'requested' : 'all');
  return forward && { ...forward, tasks, onDemand };
}

const progressPlans = new WeakMap<CPMResult, ProgressPlan>();

export function rememberProgressPlan(result: CPMResult, input: ProgressPlanInput): void {
  if (!result.error && input.dataDate && !input.schedulingOptions.unstartedIgnoresStatusDate) {
    progressPlans.set(result, { input, dates: new Map() });
  }
}

export type ProgressPreview = (input: SolveProjectInput, taskId: string, signal: AbortSignal) =>
  Promise<PlannedProgressDates | undefined>;

function progressCalculation(input: ProgressPlanInput) {
  return progressForwardPass(input, 'lookup')?.earlyDates
    ?? solveProject({ ...input, tasks: cloneTasksForSolve(input.tasks) });
}

export function lookupProgressDates(input: ProgressPlanInput) {
  const result = progressCalculation(input);
  return typeof result === 'function' ? result : (id: string) => result.error ? undefined : result.tasks.get(id);
}

function beforeStatusShift(input: ProgressPlanInput) {
  return {
    ...input, traceDateDrivers: false,
    schedulingOptions: { ...input.schedulingOptions, unstartedIgnoresStatusDate: true },
  };
}

function changedDates(result: CPMResult, id: string, dates?: PlannedProgressDates) {
  const previous = result.tasks.get(id);
  if (dates && (dates.earlyStart !== previous?.earlyStart || dates.earlyFinish !== previous.earlyFinish)) {
    return { earlyStart: dates.earlyStart, earlyFinish: dates.earlyFinish };
  }
}

export async function previewBeforeStatusShift(
  result: CPMResult, taskId: string, preview: ProgressPreview, signal: AbortSignal,
): Promise<void> {
  const plan = progressPlans.get(result);
  if (!plan?.input || plan.dates.has(taskId)) return;
  const input = beforeStatusShift(plan.input);
  const dates = await preview({ ...input, tasks: input.tasks.slice() }, taskId, signal);
  if (!signal.aborted) plan.dates.set(taskId, changedDates(result, taskId, dates));
}

export function plannedDatesBeforeStatusShift(result: CPMResult) {
  const plan = progressPlans.get(result);
  let lookup: ReturnType<typeof lookupProgressDates> | undefined;
  return (task: Task): PlannedProgressDates | undefined => {
    const computed = result.tasks.get(task.id);
    if (!plan || !computed || computed.earlyStart !== task.time.earlyStart
      || computed.earlyFinish !== task.time.earlyFinish) return undefined;
    if (!plan.input || plan.dates.has(task.id)) return plan.dates.get(task.id);
    if (!lookup) {
      const calculation = progressCalculation(beforeStatusShift(plan.input));
      if (typeof calculation !== 'function') {
        plan.input = undefined;
        for (const [id, dates] of calculation.tasks) {
          const changed = changedDates(result, id, dates);
          if (changed) plan.dates.set(id, changed);
        }
        return plan.dates.get(task.id);
      }
      lookup = calculation;
    }
    const dates = changedDates(result, task.id, lookup(task.id));
    plan.dates.set(task.id, dates);
    return dates;
  };
}

export function cloneTasksForSolve(tasks: readonly Task[]): Task[] {
  return tasks.map(task => ({ ...task, time: { ...task.time } }));
}
