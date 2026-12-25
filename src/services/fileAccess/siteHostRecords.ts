import type { WorkCalendar } from '@/types/calendar';
import type { Task } from '@/types/task';
import { parseInstant } from '@/utils/dateUtils';
import { taskDateLabelIn } from '@/utils/taskDateLabel';
import { isSummaryTask } from '@/utils/taskHierarchy';
import { candidateHosts } from './siteHost';

interface SiteRecordTask {
  start: string | null;
  end: string | null;
  progress: number;
}

export interface SiteRecord {
  kind: string;
  key: string;
  title: string;
  data: unknown;
  task: SiteRecordTask;
}

export interface SiteRecordProject {
  id: string;
  title: string;
}

interface SiteHostRecords {
  projects(): Promise<SiteRecordProject[]>;
  list(scope: { project: string; kind: string }): Promise<unknown[]>;
  save(records: SiteRecord[], scope: { project: string }): Promise<unknown[]>;
}

export const TASK_RECORD_KIND = 'taak';
const MAX_RECORDS_PER_SAVE = 500;

function isSiteHostRecords(value: unknown): value is SiteHostRecords {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  return typeof r.projects === 'function' && typeof r.list === 'function' && typeof r.save === 'function';
}

export function siteHostRecords(): SiteHostRecords | null {
  for (const host of candidateHosts()) {
    if (isSiteHostRecords(host.records)) return host.records;
  }
  return null;
}

export function siteRecordsAvailable(): boolean {
  return siteHostRecords() !== null;
}

interface ScheduleCalendars {
  calendar: WorkCalendar;
  calendars: readonly WorkCalendar[];
}

function taskDay(task: Task, computed: string | undefined, entered: string, side: 'start' | 'end', calendars: ScheduleCalendars): string | null {
  const value = computed || entered;
  if (!value || Number.isNaN(parseInstant(value).getTime())) return null;
  return taskDateLabelIn(task, value, side, calendars).slice(0, 10);
}

function wholePercent(completion: number): number {
  if (completion >= 1) return 100;
  return Math.min(99, Math.max(0, Math.round(completion * 100)));
}

export function tasksToRecords(
  tasks: readonly Task[], calendars: ScheduleCalendars, globalIdOf: (taskId: string) => string,
): SiteRecord[] {
  return tasks.filter((task) => !isSummaryTask(task)).map((task) => {
    const start = taskDay(task, task.time.earlyStart, task.time.scheduleStart, 'start', calendars);
    const end = taskDay(task, task.time.earlyFinish, task.time.scheduleFinish, 'end', calendars);
    const progress = wholePercent(task.time.completion);
    return {
      kind: TASK_RECORD_KIND,
      key: globalIdOf(task.id),
      title: task.name,
      data: { wbs: task.wbsCode, start, end, progress, milestone: task.isMilestone },
      task: { start, end, progress },
    };
  });
}

export async function saveRecords(host: SiteHostRecords, records: SiteRecord[], project: string): Promise<number> {
  let saved = 0;
  for (let at = 0; at < records.length; at += MAX_RECORDS_PER_SAVE) {
    saved += (await host.save(records.slice(at, at + MAX_RECORDS_PER_SAVE), { project })).length;
  }
  return saved;
}
