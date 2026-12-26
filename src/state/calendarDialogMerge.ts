import type { WorkCalendar } from '@/types/calendar';
import { sameValue } from '@/utils/sameValue';

export interface CalendarLibrary {
  calendars: readonly WorkCalendar[];
  projectDefaultId: string;
}

export interface MergedCalendarLibrary {
  calendars: WorkCalendar[];
  projectDefaultId: string;
  editedButDeletedMeanwhile: string[];
}

type CalendarField = keyof WorkCalendar;

const FIELDS_CHANGED_TOGETHER: readonly (readonly CalendarField[])[] = [
  [
    'workDays', 'workStartHour', 'workEndHour', 'hoursPerDay', 'simpleBreakStartMinute', 'simpleBreakDurationMinutes',
    'workTime', 'boundedWorkingTimes', 'ifcTimePeriods', 'shift',
  ],
  ['holidays', 'generation'],
  ['p6NonWorkPenaltyDates', 'p6NonWorkPenaltyDatesState'],
];

function fieldsChangedWith(field: CalendarField): readonly CalendarField[] {
  return FIELDS_CHANGED_TOGETHER.find(group => group.includes(field)) ?? [field];
}

function changedFields(opened: WorkCalendar, edited: WorkCalendar): Set<CalendarField> {
  const fields = new Set([...Object.keys(opened), ...Object.keys(edited)] as CalendarField[]);
  const changed = new Set<CalendarField>();
  for (const field of fields) {
    if (sameValue(opened[field], edited[field])) continue;
    for (const together of fieldsChangedWith(field)) changed.add(together);
  }
  return changed;
}

function withPersonsChanges(current: WorkCalendar, edited: WorkCalendar, changed: ReadonlySet<CalendarField>): WorkCalendar {
  const merged: Record<string, unknown> = { ...current };
  for (const field of changed) {
    if (edited[field] === undefined) delete merged[field];
    else merged[field] = edited[field];
  }
  return merged as unknown as WorkCalendar;
}

export function mergeCalendarDialogEdits(
  opened: CalendarLibrary,
  edited: CalendarLibrary,
  current: CalendarLibrary,
): MergedCalendarLibrary {
  const openedById = new Map(opened.calendars.map(calendar => [calendar.id, calendar]));
  const editedById = new Map(edited.calendars.map(calendar => [calendar.id, calendar]));
  const currentIds = new Set(current.calendars.map(calendar => calendar.id));

  const calendars: WorkCalendar[] = [];
  for (const calendar of current.calendars) {
    const before = openedById.get(calendar.id);
    const after = editedById.get(calendar.id);
    if (before && !after) continue;
    if (!before || !after) {
      calendars.push(calendar);
      continue;
    }
    const changed = changedFields(before, after);
    calendars.push(changed.size === 0 ? calendar : withPersonsChanges(calendar, after, changed));
  }
  const editedButDeletedMeanwhile: string[] = [];
  for (const calendar of edited.calendars) {
    if (currentIds.has(calendar.id)) continue;
    const before = openedById.get(calendar.id);
    if (!before) calendars.push(calendar);
    else if (changedFields(before, calendar).size > 0) editedButDeletedMeanwhile.push(calendar.name);
  }

  const kept = (id: string) => calendars.some(calendar => calendar.id === id);
  const chosen = edited.projectDefaultId !== opened.projectDefaultId ? edited.projectDefaultId : current.projectDefaultId;
  const projectDefaultId = [chosen, current.projectDefaultId].find(kept) ?? calendars[0]?.id ?? chosen;
  return { calendars, projectDefaultId, editedButDeletedMeanwhile };
}
