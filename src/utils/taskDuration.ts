import type { PhaseUnitOf, Task, TaskDurationUnit } from '@/types/task';
import { isHourModeCalendar, type WorkCalendar } from '@/types/calendar';
import type { TFunction } from 'i18next';
import { deriveHoursPerDay } from '@/services/subdayIo';
import { formatDuration, type DurationSuffixes } from '@/utils/durationFormat';
import { formatReportNumber } from '@/utils/reportNumber';
import type { DurationDisplay } from '@/types/view';
import { isZeroDurationMilestone, taskDurationUnit } from '@/engine/scheduler/duration';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import type { Project } from '@/types/project';

export function profileCountsWorkdays(project: Pick<Project, 'schedulingProfile' | 'schedulingOptions'>): boolean {
  return effectiveSchedulingOptions(project).workdayDurationMeasure === true;
}

export function effectiveDurationDisplay(display: DurationDisplay, countsWorkdays: boolean): DurationDisplay {
  return countsWorkdays ? 'auto' : display;
}

export function durationSuffixesFrom(t: TFunction<'common'>): DurationSuffixes {
  return { day: t('duration.suffixDay'), hour: t('duration.suffixHour'), minute: t('duration.suffixMinute') };
}

export function effectiveCalendarOf(
  task: Task,
  projectCal: WorkCalendar,
  library: WorkCalendar[],
): WorkCalendar {
  return resolveCalendar(task.calendarId, library, projectCal);
}

export function effHoursPerDay(cal: WorkCalendar): number {
  return isHourModeCalendar(cal) ? deriveHoursPerDay(cal.workTime!, cal.hoursPerDay) : cal.hoursPerDay;
}

const ELAPSED_HOURS_PER_DAY = 24;

export function durationHoursPerDay(task: Pick<Task, 'time'> & { childIds?: readonly string[] }, hoursPerDay: number): number {
  if (task.time.durationType === 'ELAPSEDTIME') return ELAPSED_HOURS_PER_DAY;
  return (task.childIds?.length ? pairedHoursPerDay(task) : undefined) ?? hoursPerDay;
}

export function hourTaskScheduleDuration(minutes: number, cal: WorkCalendar): number {
  const hpd = effHoursPerDay(cal);
  return hpd > 0 ? minutes / (hpd * 60) : 0;
}

export function taskDurationMinutes(task: Task, cal: WorkCalendar): number {
  const hpd = effHoursPerDay(cal);
  if (taskDurationUnit(task) === 'hours') return task.time.durationMinutes ?? 0;
  return task.time.scheduleDuration * hpd * 60;
}

export function phaseUnitOf(unit: TaskDurationUnit, spanHoursPerDay: (task: Task) => number): PhaseUnitOf {
  return task => task.childIds.length > 0 && !task.manuallyScheduled && !task.isHammock && !isZeroDurationMilestone(task)
    ? { unit, hoursPerDay: spanHoursPerDay(task) }
    : undefined;
}

function pairedHoursPerDay(task: Pick<Task, 'time'>): number | undefined {
  const { scheduleDuration, durationMinutes } = task.time;
  return durationMinutes !== undefined && durationMinutes > 0 && scheduleDuration > 0
    ? durationMinutes / scheduleDuration / 60
    : undefined;
}

export interface DurationTextFormat {
  display?: DurationDisplay;
  suffixes?: DurationSuffixes;
  locale?: string;
  phaseUnit?: PhaseUnitOf;
}

function shownMeasure(task: Task, duration: MeasuredDuration, taskHoursPerDay: number, fmt?: DurationTextFormat): { duration: MeasuredDuration; hoursPerDay: number } {
  const phase = fmt?.phaseUnit?.(task);
  if (!phase) return { duration, hoursPerDay: durationHoursPerDay(task, taskHoursPerDay) };
  const { unit, hoursPerDay } = phase;
  if (unit === duration.unit) return { duration, hoursPerDay };
  if (duration.unit === 'hours') return { duration: { unit: 'days', days: daysOf(duration, hoursPerDay) }, hoursPerDay };
  return { duration: { unit: 'hours', minutes: duration.days * hoursPerDay * 60 }, hoursPerDay };
}

function suffixesOf(fmt: DurationTextFormat | undefined): DurationSuffixes {
  return {
    day: fmt?.suffixes?.day ?? 'd',
    hour: fmt?.suffixes?.hour ?? 'h',
    minute: fmt?.suffixes?.minute ?? 'm',
  };
}

export function formatWorkDaysText(days: number, fmt?: DurationTextFormat): string {
  const text = formatReportNumber(days, fmt?.locale);
  return text ? `${text}${suffixesOf(fmt).day}` : '—';
}

function hoursText(minutes: number, hoursPerDay: number, suffixes: DurationSuffixes): string {
  return formatDuration(Math.round(minutes), hoursPerDay, 'hours', suffixes);
}

export function formatTaskDurationText(task: Task, hoursPerDay: number, fmt?: DurationTextFormat): string {
  if (isZeroDurationMilestone(task)) return `0${suffixesOf(fmt).day}`;
  const shown = shownMeasure(task, taskMeasuredDuration(task), hoursPerDay, fmt);
  return formatMeasuredDurationText(shown.duration, shown.hoursPerDay, fmt);
}

export type MeasuredDuration = { unit: 'days'; days: number } | { unit: 'hours'; minutes: number };

function daysOf(duration: MeasuredDuration, hoursPerDay: number): number {
  if (duration.unit === 'days') return duration.days;
  return hoursPerDay > 0 ? duration.minutes / (hoursPerDay * 60) : NaN;
}

export function phaseDays(phase: Task): number {
  return phase.time.durationType === 'ELAPSEDTIME'
    ? daysOf(taskMeasuredDuration(phase), ELAPSED_HOURS_PER_DAY) : phase.time.scheduleDuration;
}

export function taskMeasuredDuration(task: Task): MeasuredDuration {
  return taskDurationUnit(task) === 'hours'
    ? { unit: 'hours', minutes: task.time.durationMinutes ?? 0 }
    : { unit: 'days', days: task.time.scheduleDuration };
}

export function formatMeasuredDurationText(duration: MeasuredDuration, hoursPerDay: number, fmt?: DurationTextFormat): string {
  const display = fmt?.display ?? 'auto';
  const shownUnit = display === 'auto' ? duration.unit : display;
  if (shownUnit === 'days') {
    return formatWorkDaysText(daysOf(duration, hoursPerDay), fmt);
  }
  const minutes = duration.unit === 'hours' ? duration.minutes : duration.days * hoursPerDay * 60;
  if (display === 'hours') return formatWorkHoursText(minutes / 60, fmt);
  return hoursText(minutes, hoursPerDay, suffixesOf(fmt));
}

function formatWorkHoursText(hours: number, fmt?: DurationTextFormat): string {
  const text = formatReportNumber(hours, fmt?.locale);
  return text ? `${text}${suffixesOf(fmt).hour}` : '—';
}

export function remainingTaskMinutes(task: Task): number {
  if (task.status === 'COMPLETED' || task.time.actualFinish) return 0;
  return Math.max(0, task.time.remainingMinutes
    ?? Math.round((task.time.durationMinutes ?? 0) * (1 - task.time.completion)));
}

export function formatRemainingDurationText(task: Task, hoursPerDay: number, fmt?: DurationTextFormat): string {
  const shown = shownMeasure(task, remainingTaskMeasure(task), hoursPerDay, fmt);
  return formatMeasuredDurationText(shown.duration, shown.hoursPerDay, fmt);
}

export function remainingTaskMeasure(task: Task): MeasuredDuration {
  if (taskDurationUnit(task) === 'hours') return { unit: 'hours', minutes: remainingTaskMinutes(task) };
  return { unit: 'days', days: task.time.remainingTime ?? task.time.scheduleDuration * (1 - task.time.completion) };
}

export function formatTaskDurationDisplay(
  task: Task,
  cal: WorkCalendar,
  display: DurationDisplay,
  suffixes?: DurationSuffixes,
  locale?: string,
  phaseUnit?: PhaseUnitOf,
): string {
  return formatTaskDurationText(task, effHoursPerDay(cal), { display, suffixes, locale, phaseUnit });
}

export type SplitLabelAmount =
  | { workMinutes: number; hoursPerDay: number }
  | { workdays: number };

const hundredths = (value: number): number => Math.round(value * 100) / 100;

export function shownSplitAmount(amount: SplitLabelAmount, display: DurationDisplay): { hours: boolean; count: number } {
  if ('workdays' in amount) return { hours: false, count: amount.workdays };
  if (display === 'days' && amount.hoursPerDay > 0) {
    return { hours: false, count: hundredths(amount.workMinutes / (amount.hoursPerDay * 60)) };
  }
  return { hours: true, count: hundredths(amount.workMinutes / 60) };
}
