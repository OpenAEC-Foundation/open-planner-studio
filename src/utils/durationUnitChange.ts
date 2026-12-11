import { isZeroDurationMilestone } from '@/engine/scheduler/duration';
import { effectiveWorkRule, workRuleApplies } from '@/engine/work/workRuleApply';
import type { WorkCalendar } from '@/types/calendar';
import type { Task, TaskDurationUnit } from '@/types/task';
import type { WorkRule } from '@/types/workRule';
import { conversionNeedsPlacement, convertTaskDurationUnit, type TaskUnitConversion } from '@/utils/taskDurationInput';

export type DurationUnitChange =
  | { kind: 'same' }
  | { kind: 'derived' }
  | { kind: 'fixedWork' }
  | { kind: 'stale' }
  | { kind: 'notExact' }
  | { kind: 'change'; conversion: TaskUnitConversion };

export interface DurationUnitContext {
  calendar: WorkCalendar;
  countsWorkdays: boolean;
  defaultWorkRule?: WorkRule;
  placedStart?: string | null;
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
  const measure = { workdayDurationMeasure: context.countsWorkdays };
  if (context.placedStart === null && conversionNeedsPlacement(task, context.calendar, measure)) return { kind: 'stale' };
  const conversion = convertTaskDurationUnit(task, target, context.calendar, measure, context.placedStart ?? undefined);
  return conversion ? { kind: 'change', conversion } : { kind: 'notExact' };
}

export function durationUnitPatch(conversion: TaskUnitConversion): Pick<Task, 'time'> & Partial<Pick<Task, 'splitGaps'>> {
  return conversion.splitGaps ? { time: conversion.time, splitGaps: conversion.splitGaps } : { time: conversion.time };
}
