import type { WorkCalendar } from '@/types/calendar';
import { deviatingDayMinusBreakHours } from '@/utils/effectiveWorkTime';

export function calendarView(cal: WorkCalendar) {
  const dayMinusBreakHours = deviatingDayMinusBreakHours(cal);
  return { ...cal, ...(dayMinusBreakHours !== undefined ? { dayMinusBreakHours } : {}) };
}
