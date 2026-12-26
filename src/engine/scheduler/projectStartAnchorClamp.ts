import type { Task, TaskConstraint } from '@/types/task';
import type { Sequence } from '@/types/sequence';
import type { WorkCalendar } from '@/types/calendar';
import { isSummaryTask } from '@/utils/taskHierarchy';
import type { CalendarEngine } from './CalendarEngine';
import { resolveCalendar } from './resolveCalendar';
import { engineForTaskCalendar, snapWorkInstantOnOrAfter } from './CPMSolver';
import { shiftIso } from '../moveProject';
import { parseDate, parseInstant, formatInstant, diffDays, type DateMode } from '@/utils/dateUtils';

function hasForwardConstraint(c: TaskConstraint | undefined): boolean {
  return !!c && !!c.date && (c.type === 'SNET' || c.type === 'MSO' || c.type === 'FNET' || c.type === 'MFO');
}

interface ClampProjectStartAnchorsInput {
  tasks: Task[];
  sequences: Sequence[];
  calendar: WorkCalendar;
  calendars: WorkCalendar[];
  prevStartDate: string;
  nextStartDate: string;
}

export function clampProjectStartAnchors(input: ClampProjectStartAnchorsInput): number {
  const nextInstant = parseInstant(input.nextStartDate);
  const prevInstant = parseInstant(input.prevStartDate);
  if (isNaN(nextInstant.getTime()) || isNaN(prevInstant.getTime())) return 0;
  if (nextInstant.getTime() <= prevInstant.getTime()) return 0;
  const nextDay = parseDate(input.nextStartDate);

  const hasPredecessor = new Set(input.sequences.map((seq) => seq.successorId));
  const engineCache = new Map<string, CalendarEngine>();

  let clamped = 0;
  for (const t of input.tasks) {
    if (isSummaryTask(t)) continue;
    if (t.isHammock) continue;
    if (hasPredecessor.has(t.id)) continue;
    if (hasForwardConstraint(t.constraint)) continue;
    if (hasForwardConstraint(t.constraint2)) continue;

    const eng = engineForTaskCalendar(engineCache, resolveCalendar(t.calendarId, input.calendars, input.calendar));
    const mode: DateMode = eng.isHourMode ? 'hour' : 'day';
    const own = eng.isHourMode ? parseInstant(t.time.scheduleStart) : parseDate(t.time.scheduleStart);
    if (isNaN(own.getTime())) continue;
    const floor = snapWorkInstantOnOrAfter(eng, eng.isHourMode ? nextInstant : nextDay);
    if (own.getTime() >= floor.getTime()) continue;

    const newAnchorIso = formatInstant(floor, mode);
    t.time.scheduleFinish = eng.isHourMode
      ? shiftInstantIso(t.time.scheduleFinish, floor.getTime() - own.getTime())
      : shiftIso(t.time.scheduleFinish, diffDays(t.time.scheduleStart, newAnchorIso));
    t.time.scheduleStart = newAnchorIso;
    clamped++;
  }
  return clamped;
}

function shiftInstantIso(iso: string, deltaMs: number): string {
  const instant = parseInstant(iso);
  if (isNaN(instant.getTime())) return iso;
  return formatInstant(new Date(instant.getTime() + deltaMs), iso.includes('T') ? 'hour' : 'day');
}
