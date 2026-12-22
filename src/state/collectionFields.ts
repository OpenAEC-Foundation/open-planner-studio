import { castDraft } from 'immer';
import type { RecordedDatesState } from '@/engine/scheduler/recordedDates';
import type { Baseline } from '@/types/baseline';
import type { WorkCalendar } from '@/types/calendar';
import type { LibraryOrigin } from '@/types/libraryOrigin';
import type { Resource } from '@/types/resource';
import type { Task } from '@/types/task';
import { hasOwn } from '@/utils/guards';

export function appendTasks(s: { tasks: Task[] }, tasks: readonly Task[]): void {
  for (const task of tasks) s.tasks.push(task);
}

export function replaceTasks(s: { tasks: Task[] }, tasks: Task[]): void {
  s.tasks = tasks;
}

export function replaceTaskAt(s: { tasks: Task[] }, index: number, task: Task): void {
  s.tasks[index] = castDraft(task);
}

export function assignTaskTimeAt(s: { tasks: Task[] }, index: number, time: Task['time']): void {
  Object.assign(s.tasks[index].time, time);
}

export function assignTaskStatusAt(s: { tasks: Task[] }, index: number, status: Task['status']): void {
  s.tasks[index].status = status;
}

export function replaceResources(s: { resources: Resource[] }, resources: Resource[]): void {
  s.resources = resources;
}

export function replaceResourceAt(s: { resources: Resource[] }, index: number, resource: Resource): void {
  s.resources[index] = castDraft(resource);
}

export function assignResourceLibraryOriginAt(s: { resources: Resource[] }, index: number, origin: LibraryOrigin): void {
  s.resources[index].libraryOrigin = origin;
}

export function assignCalendarLibraryOriginAt(s: { calendars: WorkCalendar[] }, index: number, origin: LibraryOrigin): void {
  s.calendars[index].libraryOrigin = origin;
}

export function replaceCalendarAt(s: { calendars: WorkCalendar[] }, index: number, calendar: WorkCalendar): void {
  s.calendars[index] = castDraft(calendar);
}

export function assignTaskTimephasedContoursAt(s: { tasks: Task[] }, index: number, contours: Task['timephasedContours']): void {
  s.tasks[index].timephasedContours = contours;
}

export function pruneTaskActivityCode(s: { tasks: Task[] }, typeId: string, valueId?: string): void {
  for (const task of s.tasks) {
    if (!task.activityCodes || !hasOwn(task.activityCodes, typeId)) continue;
    if (valueId === undefined || task.activityCodes[typeId] === valueId) delete task.activityCodes[typeId];
  }
}

export function pruneTaskCustomField(s: { tasks: Task[] }, defId: string): void {
  for (const task of s.tasks) {
    if (task.customFields && hasOwn(task.customFields, defId)) delete task.customFields[defId];
  }
}

export function appendResource(s: { resources: Resource[] }, resource: Resource): void {
  s.resources = [...s.resources, resource];
}

export function appendCalendar(s: { calendars: WorkCalendar[] }, calendar: WorkCalendar): void {
  s.calendars = [...s.calendars, calendar];
}

export function replaceBaselines(s: { baselines: Baseline[] }, baselines: Baseline[]): void {
  s.baselines = baselines;
}

export function assignRecordedDates(s: { recordedDates: RecordedDatesState | null }, recorded: RecordedDatesState | null): void {
  s.recordedDates = castDraft(recorded);
}
