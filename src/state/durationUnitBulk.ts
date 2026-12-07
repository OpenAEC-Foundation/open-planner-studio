import { leafTaskIdsOf } from '@/engine/scheduler/summaryProgress';
import type { WorkCalendar } from '@/types/calendar';
import type { Project } from '@/types/project';
import type { Task, TaskDurationUnit, TaskTime } from '@/types/task';
import { durationUnitChange, timeWithParsedDuration } from '@/utils/durationUnitChange';
import { effectiveCalendarOf, profileCountsWorkdays } from '@/utils/taskDuration';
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
  notExact: NamedTask[];
}

export interface DurationUnitPlan {
  patches: { id: string; time: TaskTime }[];
  outcome: DurationUnitOutcome;
}

interface DurationUnitSource {
  tasks: readonly Task[];
  calendar: WorkCalendar;
  calendars: WorkCalendar[];
  project: Project;
}

export function planDurationUnitChange(
  source: DurationUnitSource,
  ids: readonly string[],
  unit: TaskDurationUnit,
): DurationUnitPlan {
  const byId = new Map(source.tasks.map(task => [task.id, task]));
  const countsWorkdays = profileCountsWorkdays(source.project);
  const plan: DurationUnitPlan = {
    patches: [],
    outcome: { unit, converted: [], derived: [], fixedWork: [], notExact: [] },
  };
  for (const id of leafTaskIdsOf(ids, byId)) {
    const task = byId.get(id);
    if (!task) continue;
    const calendar = effectiveCalendarOf(task, source.calendar, source.calendars);
    const change = durationUnitChange(task, unit, {
      calendar, countsWorkdays, defaultWorkRule: source.project.defaultWorkRule,
    });
    const named = { id: task.id, name: task.name };
    if (change.kind === 'derived') plan.outcome.derived.push(named);
    else if (change.kind === 'fixedWork') plan.outcome.fixedWork.push(named);
    else if (change.kind === 'notExact') plan.outcome.notExact.push(named);
    else if (change.kind === 'change') {
      plan.patches.push({ id, time: timeWithParsedDuration(task.time, change.parsed, calendar) });
    }
  }
  return plan;
}

const MAX_NAME = 40;
const shortName = (name: string) => (name.length > MAX_NAME ? `${name.slice(0, MAX_NAME - 1)}…` : name);

function skippedLines(outcome: DurationUnitOutcome): NotificationDetailLine[] {
  const lines: NotificationDetailLine[] = [];
  if (outcome.derived.length > 0) {
    lines.push({ messageKey: 'notifications.durationUnitSkippedDerived', params: { count: outcome.derived.length } });
  }
  if (outcome.fixedWork.length > 0) {
    lines.push({ messageKey: 'notifications.durationUnitSkippedFixedWork', params: { count: outcome.fixedWork.length } });
  }
  if (outcome.notExact.length > 0) {
    lines.push({ messageKey: 'notifications.durationUnitSkippedNotExact', params: { count: outcome.notExact.length } });
    lines.push(...refusedNamesLine(outcome.notExact.map(task => shortName(task.name)), 'untouched'));
  }
  return lines;
}

export function durationUnitNotices(outcome: DurationUnitOutcome): NotifyInput[] {
  const skipped = outcome.derived.length + outcome.fixedWork.length + outcome.notExact.length;
  const converted = outcome.converted.length;
  if (skipped === 0 && converted <= 1) return [];
  const days = outcome.unit === 'days';
  if (converted === 0) {
    return [refusalNotice({
      messageKey: days ? 'notifications.durationUnitNoneToDays' : 'notifications.durationUnitNoneToHours',
      detailLines: skippedLines(outcome),
      helpArticleId: HOUR_TASKS_HELP_ARTICLE_ID,
      dedupeKey: refusedSetKey(`duration-unit-${outcome.unit}`, [
        ...outcome.derived, ...outcome.fixedWork, ...outcome.notExact,
      ].map(task => task.id)),
    })];
  }
  return [{
    severity: 'info',
    messageKey: days ? 'notifications.durationUnitConvertedToDays' : 'notifications.durationUnitConvertedToHours',
    params: { count: converted },
    ...(skipped > 0 ? { detailLines: skippedLines(outcome), helpArticleId: HOUR_TASKS_HELP_ARTICLE_ID } : {}),
  }];
}
