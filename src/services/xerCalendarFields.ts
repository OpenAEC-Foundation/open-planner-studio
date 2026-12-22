import type { WorkCalendar } from '@/types/calendar';

export interface XerOnlyCalendarFields {
  calendarType: 'GLOBAL' | 'PROJECT' | 'RESOURCE' | 'UNKNOWN';
  rawCalendarType: string;
  hoursPerWeek: number;
  hoursPerMonth: number;
  hoursPerYear: number;
  baseCalendarId?: string;
  hourModeSource?: 'SHARED' | 'XER_CLOCK';
}

const XER_ONLY_CALENDAR_KEYS = [
  'calendarType', 'rawCalendarType', 'hoursPerWeek', 'hoursPerMonth', 'hoursPerYear', 'baseCalendarId', 'hourModeSource',
] as const satisfies readonly (keyof XerOnlyCalendarFields)[];

export function withoutXerCalendarFields(calendar: WorkCalendar): void {
  for (const key of XER_ONLY_CALENDAR_KEYS) delete (calendar as Partial<XerOnlyCalendarFields>)[key];
}
