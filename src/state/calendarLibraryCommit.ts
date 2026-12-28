import type { WorkCalendar } from '@/types/calendar';
import type { Resource, ResourceAssignment } from '@/types/resource';
import type { Task } from '@/types/task';
import type { Project } from '@/types/project';
import { sameValue } from '@/utils/sameValue';
import { invalidateForCalendarChange } from '@/utils/taskDefaults';
import { setProjectCalendarId, syncProjectCalendar } from './syncProjectCalendar';
import { captureCalendarLibraryChange, settleCalendarLibraryChange } from './calendarTasks';

type LibraryState = {
  calendars: WorkCalendar[];
  calendar: WorkCalendar;
  project: Project;
  resources: Resource[];
  tasks: Task[];
  assignments: ResourceAssignment[];
};

function libraryCommitChanges(s: LibraryState, calendars: WorkCalendar[], projectCalendarId: string): boolean {
  if (!sameValue(s.calendars, calendars)) return true;
  const ids = new Set(calendars.map(c => c.id));
  const nextProjectId = ids.has(projectCalendarId) ? projectCalendarId : (calendars[0]?.id ?? s.project.calendarId);
  if (nextProjectId !== s.project.calendarId) return true;
  if (s.resources.some(r => r.calendarId && !ids.has(r.calendarId))) return true;
  if (s.tasks.some(t => t.calendarId && !ids.has(t.calendarId))) return true;
  const entry = calendars.find(c => c.id === nextProjectId);
  return !entry || !sameValue(s.calendar, entry);
}

export interface CalendarLibraryCommit {
  changed: number;
  lostTaskIds: string[];
}

export function commitCalendarLibraryOn(s: LibraryState, calendars: WorkCalendar[], projectCalendarId: string): CalendarLibraryCommit | null {
  if (!libraryCommitChanges(s, calendars, projectCalendarId)) return null;
  const captured = captureCalendarLibraryChange(s);
  s.calendars = calendars;
  const ids = new Set(calendars.map(c => c.id));
  for (const r of s.resources) {
    if (r.calendarId && !ids.has(r.calendarId)) r.calendarId = undefined;
  }
  const lostTaskIds: string[] = [];
  for (const task of s.tasks) {
    if (!task.calendarId || ids.has(task.calendarId)) continue;
    task.calendarId = undefined;
    if (invalidateForCalendarChange(task)) lostTaskIds.push(task.id);
  }
  if (ids.has(projectCalendarId)) setProjectCalendarId(s, projectCalendarId);
  else if (calendars[0]) setProjectCalendarId(s, calendars[0].id);
  syncProjectCalendar(s);
  const settled = settleCalendarLibraryChange(s, captured);
  return { changed: settled.changed, lostTaskIds: [...new Set([...lostTaskIds, ...settled.lostTaskIds])] };
}
