import type { BoundedWorkingTime, CalendarGeneration, Holiday, WorkCalendar, WorkingException, WorkTimeBands } from '@/types/calendar';
import { RESOURCE_TYPES, type AvailabilityStep, type Resource } from '@/types/resource';
import { periodMinutes } from '@/services/ifc/workTimeRead';
import { parseDate } from '@/utils/dateUtils';
import { isFiniteNumber, isRecord } from '@/utils/guards';
import { ownValue } from '@/utils/collections';

type Accepts = (value: unknown) => boolean;
type Shape<T> = Readonly<Record<keyof T, Accepts>>;
type Band = WorkTimeBands['byWeekday'][1][number];

const anything: Accepts = () => true;
const isText: Accepts = value => typeof value === 'string';
const optional = (accepts: Accepts): Accepts => value => value === undefined || accepts(value);
const listOf = (accepts: Accepts): Accepts => value => Array.isArray(value) && value.every(accepts);
const oneOf = (values: readonly unknown[]): Accepts => value => values.includes(value);
const blankOr = (time: (text: string) => number): Accepts => value =>
  typeof value === 'string' && (value === '' || Number.isFinite(time(value)));

function hasShape<T>(shape: Shape<T>): (value: unknown) => value is T {
  const fields = Object.entries<Accepts>(shape);
  return (value): value is T => isRecord(value) && fields.every(([key, accepts]) => accepts(ownValue(value, key)));
}

const isDay = blankOr(text => parseDate(text).getTime());
const isPeriodLimit = blankOr(Date.parse);
const isClockText = blankOr(text => periodMinutes(text) ?? NaN);
const isBandList = listOf(hasShape<Band>({ start: isFiniteNumber, end: isFiniteNumber }));

const isWorkCalendar = hasShape<WorkCalendar>({
  id: isText,
  name: isText,
  description: isText,
  workDays: listOf(isFiniteNumber),
  workStartHour: isFiniteNumber,
  workEndHour: isFiniteNumber,
  hoursPerDay: isFiniteNumber,
  simpleBreakStartMinute: optional(isFiniteNumber),
  simpleBreakDurationMinutes: optional(isFiniteNumber),
  holidays: listOf(hasShape<Holiday>({ name: isText, startDate: isDay, endDate: optional(isDay) })),
  generation: optional(hasShape<CalendarGeneration>({
    ruleSetId: isText,
    region: optional(isText),
    breakChoice: optional(isText),
    generatedFromYear: isFiniteNumber,
    generatedToYear: isFiniteNumber,
  })),
  workTime: optional(hasShape<WorkTimeBands>({
    byWeekday: hasShape<WorkTimeBands['byWeekday']>({
      1: isBandList, 2: isBandList, 3: isBandList, 4: isBandList, 5: isBandList, 6: isBandList, 7: isBandList,
    }),
  })),
  boundedWorkingTimes: optional(listOf(hasShape<BoundedWorkingTime>({
    name: isText,
    startDate: optional(isPeriodLimit),
    endDate: optional(isPeriodLimit),
    recurrence: optional(isText),
    weekdays: optional(listOf(isFiniteNumber)),
    bands: optional(isBandList),
  }))),
  ifcTimePeriods: optional(listOf(hasShape<NonNullable<WorkCalendar['ifcTimePeriods']>[number]>({
    start: isFiniteNumber,
    end: isFiniteNumber,
    startText: isClockText,
    endText: isClockText,
    binding: isText,
    layout: optional(isText),
    scalarStart: optional(isFiniteNumber),
    scalarEnd: optional(isFiniteNumber),
  }))),
  shift: optional(isText),
  libraryOrigin: optional(isRecord),
  workingExceptions: optional(listOf(hasShape<WorkingException>({
    name: isText, startDate: isDay, endDate: isDay, bands: optional(isBandList),
  }))),
  p6Source: anything,
  p6NonWorkPenaltyDates: anything,
  p6NonWorkPenaltyDatesState: anything,
});

const isResource = hasShape<Resource>({
  id: isText,
  name: isText,
  type: oneOf(RESOURCE_TYPES),
  description: isText,
  costPerHour: optional(isFiniteNumber),
  availability: optional(isFiniteNumber),
  maxUnits: isFiniteNumber,
  calendarId: optional(isText),
  availabilitySteps: optional(listOf(hasShape<AvailabilityStep>({ from: isText, maxUnits: isFiniteNumber }))),
  unitOfMeasure: optional(isText),
  parentId: optional(isText),
  color: optional(isText),
  libraryOrigin: optional(isRecord),
});

function withoutNullFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutNullFields);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).flatMap(([key, field]) => field === null ? [] : [[key, withoutNullFields(field)]]));
}

const reader = <T>(accepts: (value: unknown) => value is T) => (raw: unknown): T | undefined => {
  const item = withoutNullFields(raw);
  const described = isRecord(item) ? { description: '', ...item } : item;
  return accepts(described) ? described : undefined;
};

export const readCalendar = reader(isWorkCalendar);
export const readResource = reader(isResource);
