import type { P6NonWorkPenaltyDatesState, WorkCalendar } from '@/types/calendar';
import type { LibraryOrigin } from '@/types/library';
import { arrayOf, CALENDAR_DATE, enumOf, objectOf, REAL, TEXT, type IfcxField, type IfcxMember, type IfcxValue } from '../fieldTable';
import { enumOfTable, optional, passthroughField, required } from './passthroughFields';
import type { CalendarReadTarget, CalendarWriteSource } from './calendarTargets';

type CalendarField = IfcxField<CalendarWriteSource, CalendarReadTarget>;

const PENALTY_DATE_STATES = {
  ABSENT: true, VALID_EMPTY: true, VALID_VALUES: true, REJECTED: true,
} satisfies Record<P6NonWorkPenaltyDatesState, true>;

const LIBRARY_ORIGIN = objectOf({
  companyId: required(TEXT), libraryItemId: required(TEXT), poolVersion: required(REAL), syncedHash: optional(TEXT),
} satisfies Record<keyof LibraryOrigin, IfcxMember>);

const IFC_TIME_PERIOD = objectOf({
  start: required(REAL), end: required(REAL), startText: required(TEXT), endText: required(TEXT), binding: required(TEXT),
  layout: optional(TEXT), scalarStart: optional(REAL), scalarEnd: optional(REAL),
} satisfies Record<keyof NonNullable<WorkCalendar['ifcTimePeriods']>[number], IfcxMember>);

function calendarField<K extends keyof WorkCalendar>(key: K, value: IfcxValue,
  write: (calendar: WorkCalendar) => WorkCalendar[K] = calendar => calendar[key]): CalendarField {
  return passthroughField<CalendarWriteSource, CalendarReadTarget, WorkCalendar[K]>(
    key, value, source => write(source.calendar), (target, stored) => { target.calendar[key] = stored; },
  );
}

export function carriesIfcTimePeriods(calendar: { readonly ifcTimePeriods?: unknown }): boolean {
  const periods = calendar.ifcTimePeriods;
  return periods !== undefined && !(Array.isArray(periods) && periods.length === 0);
}

export const CALENDAR_SOURCE_FIELDS: readonly CalendarField[] = [
  calendarField('p6Source', enumOf(['XER'])),
  calendarField('p6NonWorkPenaltyDates', arrayOf(CALENDAR_DATE)),
  calendarField('p6NonWorkPenaltyDatesState', enumOfTable(PENALTY_DATE_STATES)),
  calendarField('libraryOrigin', LIBRARY_ORIGIN),
  calendarField('ifcTimePeriods', arrayOf(IFC_TIME_PERIOD), calendar => (carriesIfcTimePeriods(calendar) ? calendar.ifcTimePeriods : undefined)),
];

export const CALENDAR_SOURCE_KEYS_CARRIED = CALENDAR_SOURCE_FIELDS.map(field => field.key as keyof WorkCalendar);
