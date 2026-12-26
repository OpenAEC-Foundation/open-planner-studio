import { leafTaskIdsOf } from '@/engine/scheduler/summaryProgress';
import type { WorkCalendar } from '@/types/calendar';
import type { Task, TaskDurationUnit } from '@/types/task';
import { durationUnitChange, type DurationUnitChange } from '@/utils/durationUnitChange';
import type { TaskUnitConversion } from '@/utils/taskDurationInput';
import { effectiveCalendarOf, profileCountsWorkdays } from '@/utils/taskDuration';
import { placementOf } from './currentPlacement';
import { HOUR_TASKS_HELP_ARTICLE_ID } from './helpArticles';
import { refusalNotice, refusedNamesLine, refusedSetKey } from './refusalNotice';
import type { NotificationDetailLine, NotifyInput } from './slices/types';

export interface NamedTask {
  id: string;
  name: string;
}

export interface DurationUnitOutcome {
  unit: TaskDurationUnit;
  converted: string[];
  derived: NamedTask[];
  fixedWork: NamedTask[];
  stale: NamedTask[];
  notExact: NamedTask[];
}

export interface DurationUnitPlan {
  conversions: { id: string; conversion: TaskUnitConversion; calendar: WorkCalendar }[];
  outcome: DurationUnitOutcome;
}

type DurationUnitSource = Parameters<typeof placementOf>[0];

export function taskDurationUnitChange(
  source: DurationUnitSource,
  task: Task,
  unit: TaskDurationUnit,
  placement = placementOf(source),
  countsWorkdays = profileCountsWorkdays(source.project),
): { calendar: WorkCalendar; change: DurationUnitChange } {
  const calendar = effectiveCalendarOf(task, source.calendar, source.calendars);
  const change = durationUnitChange(task, unit, {
    calendar, countsWorkdays, defaultWorkRule: source.project.defaultWorkRule, placement: placement(task.id),
  });
  return { calendar, change };
}

export function planDurationUnitChange(
  source: DurationUnitSource,
  ids: readonly string[],
  unit: TaskDurationUnit,
): DurationUnitPlan {
  const byId = new Map(source.tasks.map(task => [task.id, task]));
  const countsWorkdays = profileCountsWorkdays(source.project);
  const placement = placementOf(source);
  const plan: DurationUnitPlan = {
    conversions: [],
    outcome: { unit, converted: [], derived: [], fixedWork: [], stale: [], notExact: [] },
  };
  for (const id of leafTaskIdsOf(ids, byId)) {
    const task = byId.get(id);
    if (!task) continue;
    const { calendar, change } = taskDurationUnitChange(source, task, unit, placement, countsWorkdays);
    const named = { id: task.id, name: task.name };
    if (change.kind === 'derived') plan.outcome.derived.push(named);
    else if (change.kind === 'fixedWork') plan.outcome.fixedWork.push(named);
    else if (change.kind === 'stale') plan.outcome.stale.push(named);
    else if (change.kind === 'notExact') plan.outcome.notExact.push(named);
    else if (change.kind === 'change') {
      plan.conversions.push({ id, conversion: change.conversion, calendar });
      plan.outcome.converted.push(id);
    }
  }
  return plan;
}

const MAX_NAME = 40;
const shortName = (name: string) => (name.length > MAX_NAME ? `${name.slice(0, MAX_NAME - 1)}…` : name);

function skippedLines(outcome: DurationUnitOutcome): NotificationDetailLine[] {
  const lines: NotificationDetailLine[] = [];
  const count = (messageKey: NotificationDetailLine['messageKey'], tasks: readonly NamedTask[]) => {
    if (tasks.length > 0) lines.push({ messageKey, params: { count: tasks.length } });
  };
  count('notifications.durationUnitSkippedDerived', outcome.derived);
  count('notifications.durationUnitSkippedFixedWork', outcome.fixedWork);
  count('notifications.durationUnitSkippedStale', outcome.stale);
  count('notifications.durationUnitSkippedNotExact', outcome.notExact);
  if (outcome.notExact.length > 0) lines.push(...refusedNamesLine(outcome.notExact.map(task => shortName(task.name)), 'untouched'));
  return lines;
}

function skippedTasks(outcome: DurationUnitOutcome): NamedTask[] {
  return [...outcome.derived, ...outcome.fixedWork, ...outcome.stale, ...outcome.notExact];
}

export function durationUnitNotices(outcome: DurationUnitOutcome): NotifyInput[] {
  const skipped = skippedTasks(outcome);
  const converted = outcome.converted.length;
  if (skipped.length === 0 && converted <= 1) return [];
  const days = outcome.unit === 'days';
  if (converted === 0) {
    return [refusalNotice({
      messageKey: days ? 'notifications.durationUnitNoneToDays' : 'notifications.durationUnitNoneToHours',
      detailLines: skippedLines(outcome),
      helpArticleId: HOUR_TASKS_HELP_ARTICLE_ID,
      dedupeKey: refusedSetKey(`duration-unit-${outcome.unit}`, skipped.map(task => task.id)),
    })];
  }
  return [{
    severity: 'info',
    messageKey: days ? 'notifications.durationUnitConvertedToDays' : 'notifications.durationUnitConvertedToHours',
    params: { count: converted },
    ...(skipped.length > 0 ? { detailLines: skippedLines(outcome), helpArticleId: HOUR_TASKS_HELP_ARTICLE_ID } : {}),
  }];
}
