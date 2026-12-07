import { isZeroDurationMilestone } from '@/engine/scheduler/duration';
import { effectiveWorkRule, workRuleApplies } from '@/engine/work/workRuleApply';
import type { WorkCalendar } from '@/types/calendar';
import type { Task, TaskDurationUnit, TaskTime } from '@/types/task';
import type { WorkRule } from '@/types/workRule';
import { hourTaskScheduleDuration } from '@/utils/taskDuration';
import { convertTaskDurationUnit, type ParsedTaskDuration } from '@/utils/taskDurationInput';

export type DurationUnitChange =
  | { kind: 'same' }
  | { kind: 'derived' }
  | { kind: 'fixedWork' }
  | { kind: 'notExact' }
  | { kind: 'change'; parsed: ParsedTaskDuration };

export interface DurationUnitContext {
  calendar: WorkCalendar;
  countsWorkdays: boolean;
  defaultWorkRule?: WorkRule;
}

export function hasDerivedDuration(task: Task): boolean {
  return isZeroDurationMilestone(task) || task.childIds.length > 0 || !!task.isHammock;
}

export function isFixedWorkTask(task: Task, defaultWorkRule?: WorkRule): boolean {
  return workRuleApplies(task) && effectiveWorkRule(task, defaultWorkRule) === 'FIXED_WORK';
}

export function durationUnitChange(task: Task, target: TaskDurationUnit, context: DurationUnitContext): DurationUnitChange {
  if (hasDerivedDuration(task)) return { kind: 'derived' };
  if (target === task.time.durationUnit) return { kind: 'same' };
  if (target === 'days' && isFixedWorkTask(task, context.defaultWorkRule)) return { kind: 'fixedWork' };
  const parsed = convertTaskDurationUnit(task, target, context.calendar, { workdayDurationMeasure: context.countsWorkdays });
  return parsed ? { kind: 'change', parsed } : { kind: 'notExact' };
}

export function timeWithParsedDuration(time: TaskTime, parsed: ParsedTaskDuration, calendar: WorkCalendar): TaskTime {
  const next: TaskTime = { ...time, durationUnit: parsed.unit };
  if (parsed.unit === 'days') {
    next.scheduleDuration = parsed.scheduleDuration ?? 0;
    next.durationMinutes = undefined;
  } else {
    const minutes = parsed.durationMinutes ?? 0;
    next.durationMinutes = minutes;
    next.scheduleDuration = hourTaskScheduleDuration(minutes, calendar);
  }
  return next;
}
