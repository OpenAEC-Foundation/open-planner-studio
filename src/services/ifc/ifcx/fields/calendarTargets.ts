import type { WorkCalendar } from '@/types/calendar';

export interface CalendarWriteSource {
  readonly calendar: WorkCalendar;
  readonly isProjectCalendar: boolean;
  readonly path: string;
}

export interface CalendarReadTarget {
  readonly calendar: WorkCalendar;
  readonly isProjectCalendar: boolean;
  readonly path: string;
}
