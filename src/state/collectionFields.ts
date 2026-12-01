import { castDraft } from 'immer';
import type { RecordedDatesState } from '@/engine/scheduler/recordedDates';
import type { Baseline } from '@/types/baseline';
import type { WorkCalendar } from '@/types/calendar';
import type { Resource } from '@/types/resource';
import type { Task } from '@/types/task';

export function replaceTasks(s: { tasks: Task[] }, tasks: Task[]): void {
  s.tasks = tasks;
}

export function replaceResources(s: { resources: Resource[] }, resources: Resource[]): void {
  s.resources = resources;
}

export function appendResource(s: { resources: Resource[] }, resource: Resource): void {
  s.resources = [...s.resources, resource];
}

export function replaceCalendars(s: { calendars: WorkCalendar[] }, calendars: WorkCalendar[]): void {
  s.calendars = calendars;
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
