import { isZeroDurationMilestone } from '@/engine/scheduler/duration';
import { effectiveWorkRule, workRuleApplies } from '@/engine/work/workRuleApply';
import type { WorkCalendar } from '@/types/calendar';
import { isManuallyScheduled } from '@/utils/manualScheduling';
import type { Task, TaskDurationUnit } from '@/types/task';
import type { WorkRule } from '@/types/workRule';
import { conversionNeedsPlacement, convertTaskDurationUnit, type TaskPlacement, type TaskUnitConversion } from '@/utils/taskDurationInput';
import { clearLevelingGaps, hourInputFinishBasis, invalidateForTimeBaseChange, reconcileHourInputFinish } from '@/utils/taskDefaults';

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
  placement?: TaskPlacement | null;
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
  if (context.placement === null && conversionNeedsPlacement(task, context.calendar, measure)) return { kind: 'stale' };
  const conversion = convertTaskDurationUnit(task, target, context.calendar, measure, context.placement ?? undefined);
  return conversion ? { kind: 'change', conversion } : { kind: 'notExact' };
}

const UNIT_TIME_FIELDS = [
  'durationUnit', 'scheduleDuration', 'durationMinutes', 'completion', 'remainingTime', 'remainingMinutes',
] as const;

export function durationUnitPatch(conversion: TaskUnitConversion): Partial<Task> {
  return {
    time: conversion.time,
    ...(conversion.splitGaps ? { splitGaps: conversion.splitGaps.length > 0 ? conversion.splitGaps : undefined } : {}),
    ...(conversion.timephasedContours ? { timephasedContours: conversion.timephasedContours } : {}),
  };
}

export function applyTaskUnitConversion(task: Task, conversion: TaskUnitConversion, calendar: WorkCalendar): boolean {
  const finishBasis = hourInputFinishBasis(task);
  const time = { ...task.time };
  for (const field of UNIT_TIME_FIELDS) Object.assign(time, { [field]: conversion.time[field] });
  task.time = time;
  if (conversion.splitGaps) task.splitGaps = conversion.splitGaps.length > 0 ? conversion.splitGaps : undefined;
  if (conversion.timephasedContours) task.timephasedContours = conversion.timephasedContours;
  clearLevelingGaps(task);
  const lost = invalidateForTimeBaseChange(task);
  if (!isManuallyScheduled(task)) reconcileHourInputFinish(task, finishBasis, calendar, false);
  return lost;
}
