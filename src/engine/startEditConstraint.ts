import type { Sequence } from '@/types/sequence';
import type { Task, TaskConstraint, TaskTime } from '@/types/task';
import { expandSummaryRelations } from '@/engine/scheduler/expandSummaryRelations';
import { invalidateForTimeBaseChange, taskHasActiveTimephasedSteering } from '@/utils/taskDefaults';
import { computedStart, startAnchorAfterEdit } from '@/utils/taskDates';
import { isManuallyScheduled } from '@/utils/manualScheduling';
import { asapFromNetwork, isUnstartedAsap } from './scheduler/asap';
import { effectiveSchedulingOptions } from './scheduler/conventions/registry';
import type { EffectiveSchedulingOptions, Project } from '@/types/project';

export function predecessorDrivenTaskIds(
  tasks: readonly Task[],
  sequences: readonly Sequence[],
): Set<string> {
  const driven = new Set<string>();
  for (const sequence of expandSummaryRelations(tasks, sequences).sequences) {
    driven.add(sequence.successorId);
  }
  return driven;
}

export function rootStartIsCalculated(task: Task, options: EffectiveSchedulingOptions): boolean {
  if (!options.p6UseTaskPlannedStartFloor) return false;
  if (task.constraint?.type === 'SNET') return true;
  if (!asapFromNetwork(options)) return false;
  if (!taskHasActiveTimephasedSteering(task)) return isUnstartedAsap(task);
  const edited = { ...task, time: { ...task.time } };
  invalidateForTimeBaseChange(edited);
  return isUnstartedAsap(edited);
}

export function calculatedStartIds(
  tasks: readonly Task[], sequences: readonly Sequence[],
  project: Pick<Project, 'schedulingProfile' | 'schedulingOptions'>,
): Set<string> {
  const driven = predecessorDrivenTaskIds(tasks, sequences);
  const options = effectiveSchedulingOptions(project);
  if (options.p6UseTaskPlannedStartFloor) {
    for (const task of tasks) if (rootStartIsCalculated(task, options)) driven.add(task.id);
  }
  return driven;
}

export function isLooseDayEndMilestone(
  task: Task,
  tasks: readonly Task[],
  sequences: readonly Sequence[],
  dayEndConvention: boolean,
): boolean {
  if (!dayEndConvention || !task.isMilestone || isManuallyScheduled(task)) return false;
  if ([task.constraint, task.constraint2].some(c => c?.type === 'MSO' || c?.type === 'MFO')) return false;
  const expanded = expandSummaryRelations(tasks, sequences).sequences;
  if (expanded.some(seq => seq.successorId === task.id)) return false;
  return task.milestoneKind === 'FINISH' || !expanded.some(seq => seq.predecessorId === task.id);
}

export type StartConstraintChange = 'created' | 'updated';

export interface StartConstraintEdit {
  constraint: TaskConstraint;
  change: StartConstraintChange;
}

function startRuleApplies(task: Task, drivenByPredecessor: boolean): boolean {
  if (!drivenByPredecessor) return false;
  if (task.childIds.length > 0 || isManuallyScheduled(task) || task.isHammock === true) return false;
  return !task.time.actualStart && !(task.time.completion > 0);
}

export function startConstraintAfterEdit(
  task: Task,
  start: string,
  drivenByPredecessor: boolean,
): StartConstraintEdit | undefined {
  if (!start || !startRuleApplies(task, drivenByPredecessor)) return undefined;
  const current = task.constraint;
  if (!current || current.type === 'ASAP') {
    return { constraint: { type: 'SNET', date: start }, change: 'created' };
  }
  if (current.type === 'SNET' && current.date !== start) {
    return { constraint: { ...current, date: start }, change: 'updated' };
  }
  return undefined;
}

export function constraintBlockingStart(task: Task, drivenByPredecessor: boolean): TaskConstraint | undefined {
  if (!startRuleApplies(task, drivenByPredecessor)) return undefined;
  const current = task.constraint;
  return current && current.type !== 'ASAP' && current.type !== 'SNET' ? current : undefined;
}

export function constraintForDraggedStart(
  original: Task,
  start: string,
  drivenByPredecessor: boolean,
): StartConstraintEdit | undefined {
  if (start === computedStart(original)) return undefined;
  return startConstraintAfterEdit(original, start, drivenByPredecessor);
}

export type StartEntry =
  | { kind: 'blocked'; constraint: TaskConstraint }
  | { kind: 'anchor'; anchor: string; snet?: StartConstraintEdit };

export function planStartEntry(
  state: { tasks: readonly Task[]; sequences: readonly Sequence[]; project: Pick<Project, 'schedulingProfile' | 'schedulingOptions'> },
  task: Task,
  date: string,
  prospect: { explicitConstraint: boolean; time: TaskTime; isHammock?: boolean },
): StartEntry | null {
  const anchor = startAnchorAfterEdit(task, date);
  if (anchor === undefined) return null;
  const driven = !prospect.explicitConstraint && calculatedStartIds(state.tasks, state.sequences, state.project).has(task.id);
  const prospective = { ...task, isHammock: prospect.isHammock, time: prospect.time };
  const blocked = constraintBlockingStart(prospective, driven);
  if (blocked) return { kind: 'blocked', constraint: blocked };
  return { kind: 'anchor', anchor, snet: startConstraintAfterEdit(prospective, anchor, driven) };
}
