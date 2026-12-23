import type { CalendarEngine } from './CalendarEngine';
import { isDateOnly, workdayDateOfInstant } from '@/engine/calendar/workdayRules';
import type { InstantSide } from '@/engine/calendar/workdayRules';
import { formatDate, parseDate, parseInstant } from '@/utils/dateUtils';

export function projectDurationOf(
  engine: CalendarEngine,
  projStart: Date | string | null,
  projEnd: Date | string,
  containsWork: boolean,
): number {
  if (!projStart) return 0;
  const dayOf = (value: Date | string, side: InstantSide): Date => {
    if (typeof value === 'string' && isDateOnly(value)) return parseDate(value);
    const instant = typeof value === 'string' ? parseInstant(value) : value;
    return engine.isHourMode ? workdayDateOfInstant(engine, instant, side) : instant;
  };
  const startDay = dayOf(projStart, 'start');
  const endDay = dayOf(projEnd, 'end');
  if (!containsWork && formatDate(startDay) === formatDate(endDay)) return 0;
  return engine.workDaysBetween(startDay, endDay);
}
