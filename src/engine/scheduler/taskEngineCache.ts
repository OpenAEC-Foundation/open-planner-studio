import type { Task } from '@/types/task';
import type { WorkCalendar } from '@/types/calendar';
import { calendarForEngine } from '@/utils/effectiveWorkTime';
import { CalendarEngine } from './CalendarEngine';
import { cachedCalendarEngine } from './engineCache';
import { resolveCalendar } from './resolveCalendar';

export interface TaskEngineCache {
  readonly project: CalendarEngine;
  readonly forTask: (task: Pick<Task, 'calendarId'>) => CalendarEngine;
}

export function createTaskEngineCache(registry: WorkCalendar[], projectCalendar: WorkCalendar): TaskEngineCache {
  const project = new CalendarEngine(calendarForEngine(projectCalendar));
  const cache = new Map<string, CalendarEngine>([['', project]]);
  const forTask = (task: Pick<Task, 'calendarId'>): CalendarEngine =>
    cachedCalendarEngine(cache, task.calendarId ?? '', () => new CalendarEngine(calendarForEngine(resolveCalendar(task.calendarId, registry, projectCalendar))));
  return { project, forTask };
}
