import type { AppState } from './appStore';
import type { SolveProjectFields } from '@/engine/scheduler/solveInput';

type GateState = Pick<AppState, 'cpmResult' | 'tasks' | 'sequences' | 'calendar' | 'calendars' | 'project'>;

interface PlanningInput {
  tasks: GateState['tasks'];
  sequences: GateState['sequences'];
  calendar: GateState['calendar'];
  calendars: GateState['calendars'];
  statusDate: SolveProjectFields['statusDate'];
  progressMode: SolveProjectFields['progressMode'];
  schedulingOptions: SolveProjectFields['schedulingOptions'];
  schedulingProfile: SolveProjectFields['schedulingProfile'];
  startDate: SolveProjectFields['startDate'];
  endDate: SolveProjectFields['endDate'];
}

export const planningInputOf = (s: GateState): PlanningInput => ({
  tasks: s.tasks,
  sequences: s.sequences,
  calendar: s.calendar,
  calendars: s.calendars,
  statusDate: s.project.statusDate,
  progressMode: s.project.progressMode,
  schedulingOptions: s.project.schedulingOptions,
  schedulingProfile: s.project.schedulingProfile,
  startDate: s.project.startDate,
  endDate: s.project.endDate,
});

function samePlanningInput(a: PlanningInput, b: PlanningInput): boolean {
  const keys = Object.keys(a) as (keyof PlanningInput)[];
  return keys.length === Object.keys(b).length && keys.every((k) => Object.is(a[k], b[k]));
}

const failedInputs = new WeakMap<NonNullable<GateState['cpmResult']>, PlanningInput>();

function failureFor(state: GateState) {
  const result = state.cpmResult;
  if (!result?.error) return null;
  const known = failedInputs.get(result);
  if (known) return known;
  const input = planningInputOf(state);
  failedInputs.set(result, input);
  return input;
}

export function rememberFailedSolve(state: GateState): void {
  if (state.cpmResult?.error) failedInputs.set(state.cpmResult, planningInputOf(state));
}

export function dueCalculation(
  state: GateState & Pick<AppState, 'scheduleStale' | 'datesAsRecorded' | 'recordedRecalcPending'>,
  automatic: boolean,
): 'recorded' | 'automatic' | undefined {
  if (!state.scheduleStale || state.datesAsRecorded || (!state.recordedRecalcPending && !automatic)) return;
  const failed = failureFor(state);
  if (failed && samePlanningInput(failed, planningInputOf(state))) return;
  return state.recordedRecalcPending ? 'recorded' : 'automatic';
}

export function automaticCalculation(state: AppState) {
  if (state.calculationPending) return 'running';
  const due = dueCalculation(state, state.ui.autoCalcCPM);
  return due && state.automaticCalculationPaused ? 'paused' : due;
}

export interface FailedSolveGate {
  blocks(state: GateState): boolean;
}

export function createFailedSolveGate(initial: GateState): FailedSolveGate {
  let seen = initial.cpmResult;
  let failedInput = failureFor(initial);
  return {
    blocks(state) {
      if (state.cpmResult !== seen) {
        seen = state.cpmResult;
        failedInput = failureFor(state);
      }
      return failedInput !== null && samePlanningInput(failedInput, planningInputOf(state));
    },
  };
}
