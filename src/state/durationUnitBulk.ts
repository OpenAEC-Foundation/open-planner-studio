import { leafTaskIdsOf } from '@/engine/scheduler/summaryProgress';
import type { Task, TaskDurationUnit } from '@/types/task';
import { durationUnitChange, durationUnitPatch } from '@/utils/durationUnitChange';
import { effectiveCalendarOf, profileCountsWorkdays } from '@/utils/taskDuration';
import { placedStartOf } from './currentPlacement';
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
  refused: NamedTask[];
}

export interface DurationUnitPlan {
  patches: { id: string; patch: Partial<Task> }[];
  outcome: DurationUnitOutcome;
}

type DurationUnitSource = Parameters<typeof placedStartOf>[0];

export function planDurationUnitChange(
  source: DurationUnitSource,
  ids: readonly string[],
  unit: TaskDurationUnit,
): DurationUnitPlan {
  const byId = new Map(source.tasks.map(task => [task.id, task]));
  const countsWorkdays = profileCountsWorkdays(source.project);
  const placedStart = placedStartOf(source);
  const plan: DurationUnitPlan = {
    patches: [],
    outcome: { unit, converted: [], derived: [], fixedWork: [], stale: [], notExact: [], refused: [] },
  };
  for (const id of leafTaskIdsOf(ids, byId)) {
    const task = byId.get(id);
    if (!task) continue;
    const calendar = effectiveCalendarOf(task, source.calendar, source.calendars);
    const change = durationUnitChange(task, unit, {
      calendar, countsWorkdays, defaultWorkRule: source.project.defaultWorkRule, placedStart: placedStart(id),
    });
    const named = { id: task.id, name: task.name };
    if (change.kind === 'derived') plan.outcome.derived.push(named);
    else if (change.kind === 'fixedWork') plan.outcome.fixedWork.push(named);
    else if (change.kind === 'stale') plan.outcome.stale.push(named);
    else if (change.kind === 'notExact') plan.outcome.notExact.push(named);
    else if (change.kind === 'change') {
      plan.patches.push({ id, patch: durationUnitPatch(change.conversion) });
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
  count('notifications.durationUnitSkippedRefused', outcome.refused);
  const untouched = [...outcome.notExact, ...outcome.refused];
  if (untouched.length > 0) lines.push(...refusedNamesLine(untouched.map(task => shortName(task.name)), 'untouched'));
  return lines;
}

function skippedTasks(outcome: DurationUnitOutcome): NamedTask[] {
  return [...outcome.derived, ...outcome.fixedWork, ...outcome.stale, ...outcome.notExact, ...outcome.refused];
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
