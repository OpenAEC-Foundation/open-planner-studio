import { WORK_RULES, type WorkRule } from '@/types/workRule';
import { workRuleApplies } from '@/engine/work/workRuleApply';
import type { Command, CommandContext, CommandOk, CommandResult } from './command';
import { CommandError, commandError, recordingFor, runEdit, type MutationOutcome } from './runtime';
import { done, enrichOk, okDirect, projectEndInfo } from './helpers';
import { hintsUnder } from './check';
import type { AppState } from '@/state/appStore';
import { syncProjectCalendar } from '@/state/syncProjectCalendar';
import { validate } from '@/state/mcpValidation';
import { resolveCalendarHolidays } from './calendarGenerate';
import { ensureFreshSchedule, ensureFreshScheduleForRead } from './freshness';
import { createNewCalendar } from '@/engine/calendar/defaultCalendar';
import { HOLIDAY_COUNTRIES, HOLIDAY_SETS } from '@/engine/calendar/holidays';
import { computeMoveDelta } from '@/engine/moveProject';
import { diffDays, formatDate } from '@/utils/dateUtils';
import { hoursPerDayForBlocks, workDaysFromBands, workDaysSetPatch } from '@/services/subdayIo';
import { reconcileBoundedIfcClocks } from '@/services/ifc/ifcClock';
import { effHoursPerDay } from '@/utils/taskDuration';
import type { GeneratorCountry, HolidayGenParams } from '@/engine/calendar/generateCalendarHolidays';
import { isHourModeCalendar, type BoundedWorkingTime, type CalendarGeneration, type Holiday, type WorkCalendar, type WorkingException, type WorkTimeBands } from '@/types/calendar';
import { isResourceCurve, isValidUnits, RESOURCE_CURVES, type ResourceCurve } from '@/types/resource';
import type { Project } from '@/types/project';
import type { LevelingOptions, LevelingResult } from '@/engine/scheduler/ResourceLeveler';
import { isFiniteNumber, isRecord } from '@/utils/guards';
import { hasLevelingOutput } from '@/utils/taskDefaults';
import { isSummaryTask } from '@/utils/taskHierarchy';
import { withoutRepeated } from '@/utils/withoutRepeated';
import { parseProjectSettings, PROJECT_SETTINGS_KEYS, PROJECT_SETTINGS_SCHEMA } from './projectSettings';
import { projectView } from './projectView';
import { hasForeignContent } from '@/services/ifc/foreign/ifcSource';
import { sourceScanPending } from '@/state/documentSource';
import { assignmentView } from './assignmentView';
import { contourEditModel, contourPeriodsOfPhases } from '@/engine/contour/contourEditModel';
import type { ContourPhase } from '@/engine/contour/contourPhases';
import { calendarView } from './calendarView';
import { markDocumentEdited } from '@/state/documentEdited';
import type { ClearableProjectKey } from '@/state/projectPatch';
import { holidayIssue, ISO_DATE_ONLY, withCanonicalHolidayEnds } from '@/utils/holidayRange';
import { sameValue } from '@/utils/sameValue';
import {
  calendarScalarBreakIssue, effectiveWorkTimeBands, sameHoursToTheMinute, simpleBreakNetHours, simpleBreakPatch, type ScalarBreakIssue,
} from '@/utils/effectiveWorkTime';

const curveReason = (v: unknown): string =>
  `unknown curve '${String(v)}'; valid values are ${RESOURCE_CURVES.join(', ')} (case-sensitive)`;

type Rejection = { id: string; reason: string };
type StoreState = AppState;

function safeDiffDays(a: string, b: string): number {
  if (!a || !b) return 0;
  const d = diffDays(a, b);
  return Number.isFinite(d) ? d : 0;
}

interface CalendarItem {
  id: string;
  create?: boolean;
  name?: string;
  description?: string;
  workDays?: number[];
  workStartHour?: number;
  workEndHour?: number;
  hoursPerDay?: number;
  workTime?: WorkTimeBands | null;
  shift?: WorkCalendar['shift'] | null;
  simpleBreakStartMinute?: number;
  simpleBreakDurationMinutes?: number;
  workingExceptions?: WorkingException[];
  boundedWorkingTimes?: BoundedWorkingTime[];
  generation?: CalendarGeneration | null;
  holidays?: Holiday[];
  generate?: HolidayGenParams;
  rawHolidays?: Holiday[];
  holidaysMode?: 'merge' | 'replace';
  dayMinusBreakHours?: number;
}

const CAL_FIELD_KEYS: (keyof CalendarItem)[] = [
  'name', 'description', 'workDays', 'workStartHour', 'workEndHour', 'hoursPerDay',
  'simpleBreakStartMinute', 'simpleBreakDurationMinutes',
  'workTime', 'shift', 'generation', 'holidays', 'generate', 'rawHolidays', 'workingExceptions', 'boundedWorkingTimes',
];

const ASSIGNMENT_READ_FIELDS = ['resourceName', 'plannedUnitsPerDay', 'plannedWorkMinutes', 'actualWorkMinutes'];

type CalendarListKey = keyof WorkCalendar | 'isProjectDefault' | 'usedByTasks' | 'usedByResources';

const CAL_READONLY: Record<Exclude<CalendarListKey, keyof CalendarItem>, true> = {
  isProjectDefault: true, usedByTasks: true, usedByResources: true, libraryOrigin: true, ifcTimePeriods: true,
  p6Source: true, p6NonWorkPenaltyDates: true, p6NonWorkPenaltyDatesState: true,
};

const CAL_READONLY_KEYS = Object.keys(CAL_READONLY);

const GEN_COUNTRIES: GeneratorCountry[] = [...HOLIDAY_COUNTRIES, 'none'];
const BOUWVAK_CHOICES = ['geen', 'noord', 'midden', 'zuid'];
const REGION_HELP = {
  BO: { name: 'Bolivia', defaultCalendar: 'nationwide holidays' },
  CA: { name: 'Canada', defaultCalendar: 'federal holidays' },
  MX: { name: 'Mexico', defaultCalendar: 'the mandatory rest days of the Federal Labour Law (LFT art. 74)' },
};

function calendarRegionCodes(country: keyof typeof REGION_HELP): string {
  return HOLIDAY_SETS[country].regions?.map(({ id, name }) => `${id} = ${name}`).join(', ') ?? '';
}

function calendarRegionReason(country: unknown, region: unknown, field: 'generate.region' | 'generation.region'): string | null {
  if (region === undefined) return null;
  if (typeof region !== 'string') return `\`${field}\` must be a string`;
  if ((country === 'BO' || country === 'CA' || country === 'MX') && !HOLIDAY_SETS[country].regions?.some(({ id }) => id === region)) {
    const { name, defaultCalendar } = REGION_HELP[country];
    return `unknown \`${field}\` '${region}' for ${name}; use ${calendarRegionCodes(country)}, or omit it for ${defaultCalendar}`;
  }
  return null;
}

const WEEKDAY_KEYS = ['1', '2', '3', '4', '5', '6', '7'];
const MIN_PER_DAY = 1440;
const SHIFT_VALUES = ['FIRST', 'SECOND', 'THIRD', 'USERDEFINED'];
const BREAK_CHOICES = ['noord', 'midden', 'zuid'];

function clockLabel(min: number): string {
  const wrapped = min >= MIN_PER_DAY;
  const m = ((min % MIN_PER_DAY) + MIN_PER_DAY) % MIN_PER_DAY;
  const hh = String(Math.floor(m / 60)).padStart(2, '0');
  const mm = String(Math.round(m % 60)).padStart(2, '0');
  return `${hh}:${mm}${wrapped ? ' (next day)' : ''}`;
}

function holidayListReason(list: unknown, field: string, unnamedAllowed = false): string | null {
  if (!Array.isArray(list)) return `\`${field}\` must be an array`;
  for (const h of list as unknown[]) {
    if (!h || typeof h !== 'object' || Array.isArray(h)) return `every item in \`${field}\` must be an object`;
    const hh = h as Record<string, unknown>;
    if (typeof hh.name !== 'string' || (hh.name === '' && !unnamedAllowed)) return `every \`${field}\` exception requires a non-empty \`name\``;
    for (const k of ['startDate', 'endDate'] as const) {
      if (typeof hh[k] !== 'string' || !ISO_DATE_ONLY.test(hh[k] as string)) {
        return `\`${field}.${k}\` must be an ISO date (YYYY-MM-DD), got '${String(hh[k])}'`;
      }
    }
    if (holidayIssue({ startDate: hh.startDate as string, endDate: hh.endDate as string }) === 'endBeforeStart') {
      return `\`${field}\`: endDate '${String(hh.endDate)}' lies before startDate '${String(hh.startDate)}'`;
    }
  }
  return null;
}

function workTimeReason(wt: unknown): string | null {
  if (!wt || typeof wt !== 'object' || Array.isArray(wt)) {
    return '`workTime` must be an object with `byWeekday` (or `null` to go back to a DAY calendar)';
  }
  const bw = (wt as { byWeekday?: unknown }).byWeekday;
  if (!bw || typeof bw !== 'object' || Array.isArray(bw)) {
    return '`workTime.byWeekday` must be an object with the weekday keys "1" to "7" (1 = Monday … 7 = Sunday)';
  }
  const rec = bw as Record<string, unknown>;
  for (const k of Object.keys(rec)) {
    if (!WEEKDAY_KEYS.includes(k)) {
      return `unknown day key \`workTime.byWeekday.${k}\`; valid keys are "1" to "7" (1 = Monday … 7 = Sunday)`;
    }
  }
  const missing = WEEKDAY_KEYS.filter((k) => rec[k] === undefined);
  if (missing.length > 0) {
    return `\`workTime.byWeekday\` must contain ALL weekdays "1" to "7" (missing: ${missing.join(', ')}); a ` +
      'day with an empty list [] is non-working. A partial specification would SILENTLY make the missing ' +
      'days non-working — give the complete week (e.g. a reading from calendar.list).';
  }
  const firstBandOf = (key: string): { start: number; end: number } | undefined => {
    const l = rec[key];
    return Array.isArray(l) && l.length > 0 ? (l[0] as { start: number; end: number }) : undefined;
  };
  for (const key of WEEKDAY_KEYS) {
    const list = rec[key];
    if (!Array.isArray(list)) return `\`workTime.byWeekday.${key}\` must be an array of bands ([] = non-working day)`;
    const bad = bandListReason(list, `workTime.byWeekday.${key}`);
    if (bad) return bad;
    const prevEnd = list.length > 0 ? (list[list.length - 1] as { end: number }).end : -1;
    if (prevEnd > MIN_PER_DAY) {
      const nextKey = key === '7' ? '1' : String(Number(key) + 1);
      const next = firstBandOf(nextKey);
      if (next && isFiniteNumber(next.start) && next.start < prevEnd - MIN_PER_DAY) {
        return `\`workTime.byWeekday.${key}\`: the band runs until ${clockLabel(prevEnd)} and overlaps the first band of day ${nextKey} (${clockLabel(next.start)})`;
      }
    }
  }
  return null;
}

function bandListReason(list: unknown[], label: string, requiresDisjointBands = true): string | null {
  let prevEnd = -1;
  for (const raw of list) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return `every band in \`${label}\` must be an object {start, end} (minutes from midnight)`;
    }
    const b = raw as Record<string, unknown>;
    if (!isFiniteNumber(b.start) || !isFiniteNumber(b.end)) {
      return `\`${label}\`: \`start\` and \`end\` must be numbers in MINUTES from midnight (07:00 = 420)`;
    }
    const start = b.start;
    const end = b.end;
    if (start < 0 || start >= MIN_PER_DAY) {
      return `\`${label}\`: \`start\` ${start} falls outside the day; valid is 0 to 1439 minutes from midnight (0:00–23:59)`;
    }
    if (end <= start) {
      return `\`${label}\`: \`end\` ${end} (${clockLabel(end)}) does not lie after \`start\` ${start} (` +
        `${clockLabel(start)}). A shift across midnight keeps COUNTING in minutes: 22:00→06:00 is start ` +
        '1320, end 1800 — not 1320→360.';
    }
    if (end > 2 * MIN_PER_DAY) {
      return `\`${label}\`: \`end\` ${end} exceeds 2880 (a band may end at most 24 hours after midnight of the start day)`;
    }
    if (requiresDisjointBands && start < prevEnd) {
      return `\`${label}\`: the bands overlap or are out of order (band from ${clockLabel(start)} starts before the end ${clockLabel(prevEnd)} of the previous one); give them ascending and non-overlapping`;
    }
    prevEnd = end;
  }
  return null;
}

function workingExceptionsReason(list: unknown): string | null {
  const field = 'workingExceptions';
  const shape = holidayListReason(list, field);
  if (shape) return shape;
  for (const raw of list as Record<string, unknown>[]) {
    if (raw.bands === undefined) continue;
    if (!Array.isArray(raw.bands)) {
      return `\`${field}[].bands\` must be an array of bands (omitted = the normal working time of the calendar)`;
    }
    const bad = bandListReason(raw.bands, `${field}[].bands`);
    if (bad) return bad;
  }
  return null;
}


function validBoundedDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_ONLY.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && formatDate(date) === value;
}

function boundedWorkingTimesReason(list: unknown): string | null {
  const field = 'boundedWorkingTimes';
  if (!Array.isArray(list)) return `\`${field}\` must be an array`;
  for (const [i, rule] of list.entries()) {
    const label = `${field}[${i}]`;
    if (!isRecord(rule)) return `\`${label}\` must be an object`;
    if (typeof rule.name !== 'string') return `\`${label}.name\` must be a string`;
    const { startDate, endDate, recurrence, weekdays, bands } = rule;
    if (startDate !== undefined && !validBoundedDate(startDate)) return `\`${label}.startDate\` must be a valid ISO date`;
    if (endDate !== undefined && !validBoundedDate(endDate)) return `\`${label}.endDate\` must be a valid ISO date`;
    if (startDate === undefined && endDate === undefined) return `\`${label}\` requires at least one date bound`;
    if (startDate !== undefined && endDate !== undefined && endDate < startDate) {
      return `\`${label}\`: endDate lies before startDate`;
    }
    if (recurrence === undefined) {
      if (startDate === undefined || endDate === undefined || weekdays !== undefined || bands !== undefined) {
        return `\`${label}\` without recurrence requires both dates and represents whole days without weekdays or bands`;
      }
      continue;
    }
    if (recurrence !== 'DAILY' && recurrence !== 'WEEKLY') return `\`${label}.recurrence\` must be DAILY or WEEKLY`;
    if (recurrence === 'WEEKLY') {
      if (!Array.isArray(weekdays) || weekdays.length === 0 || weekdays.some(day => !Number.isInteger(day) || day < 1 || day > 7)) {
        return `\`${label}.weekdays\` must contain ISO weekday numbers (1–7) for a WEEKLY rule`;
      }
    } else if (weekdays !== undefined) {
      return `\`${label}.weekdays\` is only allowed with WEEKLY recurrence`;
    }
    if (bands === undefined) continue;
    if (!Array.isArray(bands) || bands.length === 0) return `\`${label}.bands\` must be a non-empty array; omit it for a whole day`;
    const badBand = bandListReason(bands, `${label}.bands`, false);
    if (badBand) return badBand;
    if ((bands as NonNullable<BoundedWorkingTime['bands']>).some(band => band.end - band.start > MIN_PER_DAY)) {
      return `\`${label}.bands\`: a band cannot last more than 24 hours`;
    }
  }
  return null;
}

function scalarBreakReason(issue: ScalarBreakIssue, cal: Pick<WorkCalendar, 'workStartHour' | 'workEndHour' | 'simpleBreakStartMinute' | 'simpleBreakDurationMinutes'>): string {
  const day = `${clockLabel(cal.workStartHour * 60)}–${clockLabel(cal.workEndHour * 60)}`;
  const pause = `break from ${clockLabel(cal.simpleBreakStartMinute ?? 12 * 60)}, ${String(cal.simpleBreakDurationMinutes ?? 0)} min`;
  switch (issue) {
    case 'invalidDuration':
      return '`simpleBreakDurationMinutes` must be a whole number of minutes of 0 or more (0 = no break)';
    case 'outsideWorkingDay':
      return `the ${pause} must fall entirely within the working day ${day} (\`simpleBreakStartMinute\`/\`simpleBreakDurationMinutes\` in MINUTES, 12:30 = 750)`;
    case 'consumesWorkingDay':
      return `the ${pause} covers the whole working day ${day}; no working time is left`;
  }
}

function generationReason(gen: unknown): string | null {
  if (!gen || typeof gen !== 'object' || Array.isArray(gen)) {
    return '`generation` must be an object as calendar.list returns it (`ruleSetId`, optionally ' +
      '`region`/`breakChoice`, `generatedFromYear`, `generatedToYear`), or `null` to clear the provenance';
  }
  const g = gen as Record<string, unknown>;
  if (!(HOLIDAY_COUNTRIES as readonly string[]).includes(g.ruleSetId as string)) {
    return `unknown \`generation.ruleSetId\` '${String(g.ruleSetId)}'; valid values are ` +
      `${HOLIDAY_COUNTRIES.join(', ')} (case-sensitive; 'none' does not exist here — leave \`generation\` out or ` +
      'give `null` for a literal calendar)';
  }
  const regionIssue = calendarRegionReason(g.ruleSetId, g.region, 'generation.region');
  if (regionIssue) return regionIssue;
  if (g.breakChoice !== undefined && !BREAK_CHOICES.includes(g.breakChoice as string)) {
    return `unknown \`generation.breakChoice\` '${String(g.breakChoice)}'; valid values are ` +
      `${BREAK_CHOICES.join(', ')} (NO construction holiday = leave the field out)`;
  }
  for (const k of ['generatedFromYear', 'generatedToYear'] as const) {
    if (!Number.isInteger(g[k]) || (g[k] as number) < 1000 || (g[k] as number) > 9999) {
      return `\`generation.${k}\` must be a year (integer, 1000–9999), got '${String(g[k])}'`;
    }
  }
  if ((g.generatedToYear as number) < (g.generatedFromYear as number)) {
    return `\`generation.generatedToYear\` (${String(g.generatedToYear)}) lies before \`generatedFromYear\` (${String(g.generatedFromYear)})`;
  }
  return null;
}

function calendarItemReason(item: CalendarItem, unnamedHolidays = false): string | null {
  if (item.name !== undefined && typeof item.name !== 'string') return '`name` must be a string';
  if (item.description !== undefined && typeof item.description !== 'string') return '`description` must be a string';
  if (item.workDays !== undefined) {
    if (!Array.isArray(item.workDays) || item.workDays.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) {
      return '`workDays` must be an array of ISO weekday numbers (1 = Monday … 7 = Sunday)';
    }
  }
  for (const k of ['workStartHour', 'workEndHour', 'hoursPerDay'] as const) {
    if (item[k] !== undefined && !isFiniteNumber(item[k])) return `\`${k}\` must be a number in HOURS`;
  }
  if (item.simpleBreakStartMinute !== undefined
    && (!Number.isInteger(item.simpleBreakStartMinute) || item.simpleBreakStartMinute < 0 || item.simpleBreakStartMinute >= MIN_PER_DAY)) {
    return '`simpleBreakStartMinute` must be a whole number of MINUTES from midnight (0–1439; 12:30 = 750)';
  }
  if (item.simpleBreakDurationMinutes !== undefined
    && (!Number.isInteger(item.simpleBreakDurationMinutes) || item.simpleBreakDurationMinutes < 0 || item.simpleBreakDurationMinutes > MIN_PER_DAY)) {
    return '`simpleBreakDurationMinutes` must be a whole number of minutes (0–1440; 0 = no break)';
  }
  if (item.workingExceptions !== undefined) {
    const bad = workingExceptionsReason(item.workingExceptions);
    if (bad) return bad;
  }

  if (item.boundedWorkingTimes !== undefined) {
    const bad = boundedWorkingTimesReason(item.boundedWorkingTimes);
    if (bad) return bad;
  }

  if (item.workTime !== undefined && item.workTime !== null) {
    const bad = workTimeReason(item.workTime);
    if (bad) return bad;
  }
  if (item.shift !== undefined && item.shift !== null && !SHIFT_VALUES.includes(item.shift)) {
    return `unknown \`shift\` '${String(item.shift)}'; valid values are ${SHIFT_VALUES.join(', ')} ` +
      '(case-sensitive; `null` clears the shift classification)';
  }

  if (item.generation !== undefined && item.generation !== null) {
    const bad = generationReason(item.generation);
    if (bad) return bad;
  }
  if (item.generation !== undefined && item.generate !== undefined) {
    return 'give `generate` OR `generation`, not both: `generate` RUNS the generator over the project span ' +
      'of this document (and sets the provenance itself), while `generation` only writes the provenance ' +
      'metadata for holidays you send along';
  }
  if (item.holidays !== undefined) {
    const bad = holidayListReason(item.holidays, 'holidays', unnamedHolidays);
    if (bad) return bad;
    if (item.rawHolidays !== undefined) {
      return 'give `holidays` OR `rawHolidays`, not both: `holidays` sets the COMPLETE list exactly (the ' +
        'read form of calendar.list), `rawHolidays` adds individual exceptions';
    }
    if (item.holidaysMode !== undefined) {
      return '`holidaysMode` belongs to `rawHolidays`; `holidays` replaces the list exactly by definition';
    }
    if (item.generate !== undefined) {
      return 'give `holidays` OR `generate`, not both: the generator would immediately overwrite the list ' +
        'you sent with days over the project span of THIS document';
    }
  }

  if (item.generate !== undefined) {
    const g = item.generate as unknown;
    if (!g || typeof g !== 'object' || Array.isArray(g)) return '`generate` must be an object with at least `country`';
    const gen = g as Record<string, unknown>;
    if (!(GEN_COUNTRIES as string[]).includes(gen.country as string)) {
      return `unknown \`generate.country\` '${String(gen.country)}'; valid values are ` +
        `${GEN_COUNTRIES.join(', ')} (case-sensitive; 'none' = no holiday set, clears the generated days)`;
    }
    const regionIssue = calendarRegionReason(gen.country, gen.region, 'generate.region');
    if (regionIssue) return regionIssue;
    if (gen.bouwvak !== undefined && !BOUWVAK_CHOICES.includes(gen.bouwvak as string)) {
      return `unknown \`generate.bouwvak\` '${String(gen.bouwvak)}'; valid values are ${BOUWVAK_CHOICES.join(', ')}`;
    }
  }

  if (item.holidaysMode !== undefined) {
    if (item.holidaysMode !== 'merge' && item.holidaysMode !== 'replace') {
      return `unknown \`holidaysMode\` '${String(item.holidaysMode)}'; valid values are merge, replace`;
    }
    if (item.rawHolidays === undefined) {
      return '`holidaysMode` only has meaning together with `rawHolidays`';
    }
  }

  if (item.rawHolidays !== undefined) {
    if (!Array.isArray(item.rawHolidays)) return '`rawHolidays` must be an array';
    if (item.rawHolidays.length === 0 && (item.holidaysMode ?? 'merge') === 'merge') {
      return 'an empty `rawHolidays` changes nothing in the default ADD mode; use `holidaysMode: "replace"` ' +
        'to replace or clear the holiday list';
    }
    const bad = holidayListReason(item.rawHolidays, 'rawHolidays');
    if (bad) return bad;
  }

  if (item.workTime !== undefined && item.workTime !== null && item.workDays !== undefined) {
    const derived = workDaysFromBands(item.workTime).join(',');
    const given = [...item.workDays].sort((a, b) => a - b).join(',');
    if (derived !== given) {
      return `\`workDays\` (${given || 'empty'}) contradicts \`workTime\`: the bands yield working days ` +
        `${derived || 'empty'}. Leave \`workDays\` out (it is derived from the bands) or make both equal.`;
    }
  }
  return null;
}

type CalendarPlan =
  | { mode: 'unchanged'; item: CalendarItem; targetId: string }
  | { mode: 'update'; item: CalendarItem; targetId: string; needsPromotion: boolean }
  | { mode: 'create'; item: CalendarItem };

function classifyCalendars(s: StoreState, items: CalendarItem[]): { plans: CalendarPlan[]; rejections: Rejection[] } {
  const plans: CalendarPlan[] = [];
  const rejections: Rejection[] = [];
  for (const given of items) {
    const label = typeof given?.id === 'string' ? given.id : String(given?.id);
    if (!given || typeof given.id !== 'string' || given.id === '') {
      rejections.push({ id: label, reason: 'every calendar item requires a non-empty string `id`' });
      continue;
    }
    const known = s.calendars.find((c) => c.id === given.id) ?? (given.id === s.calendar.id ? s.calendar : undefined);
    const changed: CalendarItem = known ? { ...withoutRepeated(given, calendarView(known)), id: given.id } : given;
    const hasFields = CAL_FIELD_KEYS.some((k) => given[k] !== undefined);
    if (known && hasFields && !CAL_FIELD_KEYS.some((k) => changed[k] !== undefined) && changed.holidaysMode === undefined) {
      plans.push({ mode: 'unchanged', item: changed, targetId: given.id });
      continue;
    }
    const item = given.create ? given : changed;
    const badShape = calendarItemReason(item);
    if (badShape) {
      rejections.push({ id: item.id, reason: badShape });
      continue;
    }
    const inLibrary = s.calendars.some((c) => c.id === item.id);
    const isProjectCal = item.id === s.calendar.id;
    if (inLibrary || isProjectCal) {
      if (!hasFields) {
        rejections.push({
          id: item.id,
          reason: `no changes given; an item must carry at least one of these fields: ${CAL_FIELD_KEYS.join(', ')}`,
        });
        continue;
      }
      const existing = s.calendars.find((c) => c.id === item.id) ?? s.calendar;
      const badBreak = mergedBreakReason(item, existing) ?? netHoursReason(item, existing);
      if (badBreak) {
        rejections.push({ id: item.id, reason: badBreak });
        continue;
      }
      plans.push({ mode: 'update', item, targetId: item.id, needsPromotion: !inLibrary });
      continue;
    }
    if (item.create === true) {
      const base = newCalendarBase(item);
      const badBreak = mergedBreakReason(item, base) ?? netHoursReason(item, base);
      if (badBreak) {
        rejections.push({ id: item.id, reason: badBreak });
        continue;
      }
      plans.push({ mode: 'create', item });
      continue;
    }
    rejections.push({
      id: item.id,
      reason: `calendar '${item.id}' does not exist in this document; pass \`create: true\` to create it (calendar ids are per document)`,
    });
  }
  return { plans, rejections };
}

function wantsHolidays(item: CalendarItem): boolean {
  return item.generate !== undefined || item.rawHolidays !== undefined || item.holidays !== undefined;
}

function calendarItemsOf(params: unknown): CalendarItem[] {
  return isRecord(params) && Array.isArray(params.calendars) ? params.calendars.filter(isRecord) as unknown as CalendarItem[] : [];
}

function calendarSpan(s: StoreState, forCreate: boolean): { projectStart: string; projectEnd: string } {
  const endDate = s.project.endDate || '';
  const calculatedEnd = s.cpmResult?.projectEnd || '';
  return {
    projectStart: s.project.startDate,
    projectEnd: forCreate ? '' : (endDate > calculatedEnd ? endDate : calculatedEnd),
  };
}

function cloneBands(wt: WorkTimeBands): WorkTimeBands {
  const byWeekday = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] } as WorkTimeBands['byWeekday'];
  for (let wd = 1 as 1 | 2 | 3 | 4 | 5 | 6 | 7; wd <= 7; wd = (wd + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7) {
    byWeekday[wd] = (wt.byWeekday[wd] ?? []).map((b) => ({ start: b.start, end: b.end }));
  }
  return { byWeekday };
}

function newCalendarBase(item: CalendarItem): Omit<WorkCalendar, 'id'> {
  return createNewCalendar(item.name ?? 'New calendar');
}

type CalendarBase = Omit<WorkCalendar, 'id'>;

function mergedBreakReason(item: CalendarItem, existing: CalendarBase): string | null {
  const touches = item.workStartHour !== undefined || item.workEndHour !== undefined
    || item.simpleBreakStartMinute !== undefined || item.simpleBreakDurationMinutes !== undefined;
  if (!touches) return null;
  const merged = { ...existing, ...calendarFieldPatch(item, existing) };
  const issue = calendarScalarBreakIssue(merged);
  return issue ? scalarBreakReason(issue, merged) : null;
}

function keepsReadHoursPerDay(item: CalendarItem, net: number): boolean {
  return item.dayMinusBreakHours !== undefined && sameHoursToTheMinute(item.dayMinusBreakHours, net);
}

function hoursLabel(hours: number): string {
  return String(Math.round(hours * 100) / 100);
}

function netHoursReason(item: CalendarItem, existing: CalendarBase): string | null {
  if (item.hoursPerDay === undefined) return null;
  const merged: CalendarBase = { ...existing, ...calendarFieldPatch(item, existing) };
  if (item.workTime === null) delete merged.workTime;
  if (merged.workTime !== undefined) return null;
  if (merged.simpleBreakStartMinute === undefined && merged.simpleBreakDurationMinutes === undefined) return null;
  const net = simpleBreakNetHours(merged);
  if (net === undefined) {
    const issue = calendarScalarBreakIssue(merged);
    return `${issue ? scalarBreakReason(issue, merged) : 'the break pattern is invalid'}; the net hours ` +
      '(`hoursPerDay`) follow from working day minus break, so fix the break first ' +
      '(`simpleBreakStartMinute`/`simpleBreakDurationMinutes`) or the working day ' +
      '(`workStartHour`/`workEndHour`)';
  }
  if (sameHoursToTheMinute(item.hoursPerDay, net) || keepsReadHoursPerDay(item, net)) return null;

  const start = merged.workStartHour * 60;
  const end = merged.workEndHour * 60;
  const pause = merged.simpleBreakDurationMinutes ?? 0;
  const wanted = item.hoursPerDay * 60;
  const examples: string[] = [];
  if (Number.isInteger(wanted)) {
    const altEnd = start + wanted + pause;
    const endLabel = hoursLabel(altEnd / 60);
    if (altEnd > start && altEnd <= MIN_PER_DAY && Math.abs(Number(endLabel) * 60 - altEnd) < 1e-6
      && !calendarScalarBreakIssue({ ...merged, workEndHour: altEnd / 60 })) {
      examples.push(`\`workEndHour: ${endLabel}\``);
    }
    const altPause = end - start - wanted;
    if (altPause >= 0 && !calendarScalarBreakIssue({ ...merged, simpleBreakDurationMinutes: altPause })) {
      examples.push(`\`simpleBreakDurationMinutes: ${altPause}\``);
    }
  }
  return `\`hoursPerDay\` ${hoursLabel(item.hoursPerDay)} does not match this calendar: with a break the net ` +
    'hours are DERIVED from working day minus break, like the non-editable "Standard workday" in the ' +
    `calendar dialog — here ${clockLabel(start)}–${clockLabel(end)} with ${pause} min break = ` +
    `${hoursLabel(net)}h net. Leave \`hoursPerDay\` out, or change the working day ` +
    '(`workStartHour`/`workEndHour`, in HOURS) or the break duration (`simpleBreakDurationMinutes`, in ' +
    `MINUTES) so that working day minus break becomes ${hoursLabel(item.hoursPerDay)}h` +
    `${(examples.length > 0 ? ` (e.g. ${examples.join(' or ')})` : '')}`;
}

function calendarFieldPatch(item: CalendarItem, existing: CalendarBase): Partial<WorkCalendar> {
  const patch: Partial<WorkCalendar> = {};
  if (item.name !== undefined) patch.name = item.name;
  if (item.description !== undefined) patch.description = item.description;
  if (item.workDays !== undefined) patch.workDays = [...item.workDays];
  if (item.workStartHour !== undefined) patch.workStartHour = item.workStartHour;
  if (item.workEndHour !== undefined) patch.workEndHour = item.workEndHour;
  if (item.hoursPerDay !== undefined) patch.hoursPerDay = item.hoursPerDay;
  if (item.workTime !== undefined && item.workTime !== null) {
    const bands = cloneBands(item.workTime);
    patch.workTime = bands;
    if (item.workDays === undefined) patch.workDays = workDaysFromBands(bands);
    if (item.hoursPerDay === undefined) patch.hoursPerDay = hoursPerDayForBlocks(existing, existing, bands);
  }
  if (item.workDays !== undefined && item.workTime === undefined && existing.workTime !== undefined) {
    const fromBands = { ...existing, workDays: workDaysFromBands(existing.workTime) };
    Object.assign(patch, workDaysSetPatch(fromBands, item.workDays));
    if (item.hoursPerDay !== undefined) patch.hoursPerDay = item.hoursPerDay;
  }
  if (item.shift !== undefined && item.shift !== null) patch.shift = item.shift;
  if (item.simpleBreakStartMinute !== undefined) patch.simpleBreakStartMinute = item.simpleBreakStartMinute;
  if (item.simpleBreakDurationMinutes !== undefined) patch.simpleBreakDurationMinutes = item.simpleBreakDurationMinutes;
  if (item.workingExceptions !== undefined && item.workingExceptions.length > 0) {
    patch.workingExceptions = item.workingExceptions.map((w) => ({
      name: w.name, startDate: w.startDate, endDate: w.endDate,
      ...(w.bands !== undefined ? { bands: w.bands.map((b) => ({ start: b.start, end: b.end })) } : {}),
    }));
  }
  if (item.boundedWorkingTimes?.length) {
    patch.boundedWorkingTimes = item.boundedWorkingTimes.map(rule => ({
      ...rule,
      ...(rule.weekdays ? { weekdays: [...rule.weekdays] } : {}),
      ...(rule.bands ? { bands: rule.bands.map(band => ({ ...band })) } : {}),
    }));
  }
  const touchesBreak = item.simpleBreakStartMinute !== undefined || item.simpleBreakDurationMinutes !== undefined;
  const touchesDay = item.workStartHour !== undefined || item.workEndHour !== undefined;
  const hasExplicitBreak = existing.simpleBreakStartMinute !== undefined || existing.simpleBreakDurationMinutes !== undefined;
  const hourCalendar = item.workTime === null ? false : (patch.workTime ?? existing.workTime) !== undefined;
  if (!hourCalendar && (touchesBreak || (hasExplicitBreak && touchesDay))) {
    const scalar: Partial<WorkCalendar> = {};
    for (const k of ['workStartHour', 'workEndHour', 'simpleBreakStartMinute', 'simpleBreakDurationMinutes'] as const) {
      if (patch[k] !== undefined) scalar[k] = patch[k];
    }
    Object.assign(patch, simpleBreakPatch(existing, scalar));
  }
  if (item.hoursPerDay !== undefined && !hourCalendar) {
    const net = simpleBreakNetHours({ ...existing, ...patch });
    if (net !== undefined) patch.hoursPerDay = keepsReadHoursPerDay(item, net) ? item.hoursPerDay : net;
  }
  return patch;
}

function calendarMode(cal: Pick<WorkCalendar, 'workTime'>): 'hour' | 'day' {
  return isHourModeCalendar(cal) ? 'hour' : 'day';
}

function resolveHolidaysForItem(
  item: CalendarItem,
  span: { projectStart: string; projectEnd: string },
  existing: Pick<WorkCalendar, 'holidays' | 'generation'>,
): { holidays: Holiday[]; generation?: WorkCalendar['generation']; becameLiteral: boolean } {
  if (item.holidays !== undefined) {
    const holidays = [...item.holidays].sort((a, b) => a.startDate.localeCompare(b.startDate));
    if (item.generation !== undefined) return { holidays, becameLiteral: false };
    return { holidays, becameLiteral: existing.generation !== undefined };
  }
  if (item.holidaysMode === 'replace' && item.generate === undefined) {
    const holidays = [...(item.rawHolidays ?? [])].sort((a, b) => a.startDate.localeCompare(b.startDate));
    return { holidays, becameLiteral: existing.generation !== undefined };
  }
  return resolveCalendarHolidays({ generate: item.generate, rawHolidays: item.rawHolidays }, span, existing);
}

function updateCalendarCore(ctx: CommandContext, items: CalendarItem[]): MutationOutcome {
    const { plans, rejections } = classifyCalendars(ctx.app.store.getState(), items);
    const rows: Record<string, unknown>[] = [];
    for (const plan of plans) {
      const item = plan.item;
      const ignoredFields = CAL_READONLY_KEYS.filter((k) => k in (item as unknown as Record<string, unknown>));

      if (plan.mode === 'unchanged') {
        const s = ctx.app.store.getState();
        const calendar = s.calendars.find((c) => c.id === plan.targetId) ?? s.calendar;
        rows.push({
          id: plan.targetId, created: false, promoted: false, becameLiteral: false,
          mode: calendarMode(calendar),
          hoursPerDayEffective: effHoursPerDay(calendar),
          ...(calendar.shift ? { shift: calendar.shift } : {}),
          ...(ignoredFields.length > 0 ? { ignoredFields } : {}),
        });
        continue;
      }

      if (plan.mode === 'create') {
        const base = newCalendarBase(item);
        const cal: Omit<WorkCalendar, 'id'> = {
          ...base,
          ...calendarFieldPatch(item, base),
        };
        if (item.workTime === null) delete cal.workTime;
        if (item.shift === null) delete cal.shift;
        let becameLiteral = false;
        if (wantsHolidays(item)) {
          const r = resolveHolidaysForItem(
            item,
            calendarSpan(ctx.app.store.getState(), true),
            { holidays: base.holidays, generation: base.generation },
          );
          cal.holidays = r.holidays;
          if (r.generation !== undefined) cal.generation = r.generation;
          else delete cal.generation;
          becameLiteral = r.becameLiteral;
        }
        if (item.generation === null) delete cal.generation;
        else if (item.generation !== undefined) cal.generation = { ...item.generation };
        const newId = ctx.transactions.draft.addCalendar(cal);
        const holidaysFrom = item.generate !== undefined
          ? 'generate'
          : item.holidays !== undefined
            ? 'holidays'
            : item.rawHolidays !== undefined ? 'rawHolidays' : 'app-default';
        const created = ctx.app.store.getState().calendars.find((c) => c.id === newId)!;
        const createdMode = calendarMode(created);
        rows.push({
          id: newId, requestedId: item.id, created: true, promoted: false, becameLiteral,
          holidayCount: cal.holidays.length,
          holidaysFrom,
          mode: createdMode,
          hoursPerDayEffective: effHoursPerDay(created),
          ...(created.shift ? { shift: created.shift } : {}),
          ...(ignoredFields.length > 0 ? { ignoredFields } : {}),
        });
        continue;
      }

      const before = ctx.app.store.getState();
      const original = before.calendars.find(calendar => calendar.id === plan.targetId) ?? before.calendar;
      const clocks = item.boundedWorkingTimes === undefined ? undefined : reconcileBoundedIfcClocks(original, item.boundedWorkingTimes);
      if (clocks === null) {
        rejections.push({ id: item.id, reason: 'cannot match preserved IFC clocks to the changed dated working times unambiguously' });
        continue;
      }
      let promoted = false;
      if (plan.needsPromotion) {
        ctx.app.store.getState().ensureProjectCalendarInLibrary();
        promoted = true;
      }
      const existing = ctx.app.store.getState().calendars.find((c) => c.id === plan.targetId);
      if (!existing) {
        throw new CommandError('NOT_FOUND', `calendar '${plan.targetId}' does not exist (after promotion)`);
      }
      const beforeMode = calendarMode(existing);
      const updates = calendarFieldPatch(item, existing) as Partial<WorkCalendar>;
      if (clocks) updates.ifcTimePeriods = clocks.length ? clocks : undefined;
      let becameLiteral = false;
      const dropKeys: ('generation' | 'workTime' | 'shift' | 'workingExceptions' | 'boundedWorkingTimes')[] = [];
      let dropGeneration = false;
      if (wantsHolidays(item)) {
        const r = resolveHolidaysForItem(
          item,
          calendarSpan(ctx.app.store.getState(), false),
          { holidays: existing.holidays, generation: existing.generation },
        );
        updates.holidays = r.holidays;
        if (r.generation !== undefined) updates.generation = r.generation;
        else dropGeneration = existing.generation !== undefined;
        becameLiteral = r.becameLiteral;
      }
      if (item.generation === null) {
        dropGeneration = existing.generation !== undefined;
        delete updates.generation;
      } else if (item.generation !== undefined) {
        updates.generation = { ...item.generation };
        dropGeneration = false;
      }
      if (dropGeneration) dropKeys.push('generation');
      if (item.workTime === null && existing.workTime !== undefined) dropKeys.push('workTime');
      if (item.shift === null && existing.shift !== undefined) dropKeys.push('shift');
      if (item.workingExceptions?.length === 0 && existing.workingExceptions !== undefined) dropKeys.push('workingExceptions');
      if (item.boundedWorkingTimes?.length === 0 && existing.boundedWorkingTimes !== undefined) dropKeys.push('boundedWorkingTimes');

      if (dropKeys.includes('workTime')) {
        const state = ctx.app.store.getState();
        const resultingCalendar = { ...existing, ...updates };
        for (const key of dropKeys) delete resultingCalendar[key];
        const hasAffectedHourTask = state.tasks.some((task) => task.time.durationUnit === 'hours'
          && (task.calendarId ?? state.calendar.id) === plan.targetId);
        if (hasAffectedHourTask && !effectiveWorkTimeBands(resultingCalendar)) {
          throw new CommandError(
            'VALIDATION',
            `cannot remove concrete work blocks: calendar '${plan.targetId}' is used by an hour task`,
          );
        }
      }

      ctx.transactions.draft.updateCalendar(plan.targetId, updates);
      if (dropKeys.length > 0) {
        ctx.app.store.setState((s) => {
          const idx = s.calendars.findIndex((c) => c.id === plan.targetId);
          if (idx >= 0) for (const k of dropKeys) delete s.calendars[idx][k];
          syncProjectCalendar(s);
          markDocumentEdited(s);
        });
      }

      const sAfter = ctx.app.store.getState();
      const updated = sAfter.calendars.find((c) => c.id === plan.targetId)!;
      const afterMode = calendarMode(updated);
      rows.push({
        id: plan.targetId, created: false, promoted, becameLiteral,
        mode: afterMode,
        ...(beforeMode !== afterMode
          ? { modeChangedFrom: beforeMode, taskDurationsPreserved: true }
          : {}),
        hoursPerDayEffective: effHoursPerDay(updated),
        ...(updated.shift ? { shift: updated.shift } : {}),
        ...(ignoredFields.length > 0 ? { ignoredFields } : {}),
      });
    }
    return { data: { calendars: rows }, itemRejections: rejections };
}

const WORKTIME_DAY_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    required: ['start', 'end'],
    properties: { start: { type: 'number' }, end: { type: 'number' } },
    additionalProperties: false,
  },
} as const;

const WORKTIME_SCHEMA = {
  type: ['object', 'null'],
  description: 'Makes an HOUR calendar; `null` = back to a DAY calendar.',
  properties: {
    byWeekday: {
      type: 'object',
      description:
        'All keys "1" (Mon)–"7" (Sun) required. Per day: ascending, non-overlapping {start,end} bands in ' +
        'minutes from midnight; [] = off. 0 ≤ start ≤ 1439; start < end ≤ 2880 (22:00–06:00 = 1320–1800).',
      additionalProperties: WORKTIME_DAY_SCHEMA,
    },
  },
  additionalProperties: false,
} as const;

const HOLIDAY_ITEM_SCHEMA = {
  type: 'object',
  required: ['name', 'startDate', 'endDate'],
  properties: {
    name: { type: 'string' },
    startDate: { type: 'string' },
    endDate: { type: 'string' },
  },
  additionalProperties: false,
} as const;

const CALENDAR_FIELD_SCHEMA = {
  name: { type: 'string' },
  description: { type: 'string' },
  workDays: {
    type: 'array',
    items: { type: 'integer', minimum: 1, maximum: 7 },
    description: '1 = Monday … 7 = Sunday. On an HOUR calendar, `workDays` alone clears removed days ' +
      'and gives new days the bands of the first day with bands (Sun, Mon … Sat); use `workTime` to ' +
      'choose hours.',
  },
  workStartHour: { type: 'number', description: 'HOURS (0–24).' },
  workEndHour: { type: 'number', description: 'HOURS (0–24).' },
  hoursPerDay: { type: 'number', description: 'Net hours.' },
  dayMinusBreakHours: { type: 'number', description: 'As read (calendar.list); lets `hoursPerDay` differ from working day minus break.' },
  simpleBreakStartMinute: {
    type: 'integer', minimum: 0, maximum: 1439,
    description: 'MINUTES from midnight (12:30 = 750).',
  },
  simpleBreakDurationMinutes: {
    type: 'integer', minimum: 0, maximum: 1440,
    description: '0 = no break.',
  },
  boundedWorkingTimes: {
    type: 'array',
    description: 'Additional working time within inclusive ISO date bounds. Replaces the complete list; [] clears it.',
    items: {
      type: 'object',
      required: ['name'],
      additionalProperties: false,
      properties: {
        name: { type: 'string' },
        startDate: { type: 'string', pattern: ISO_DATE_ONLY.source },
        endDate: { type: 'string', pattern: ISO_DATE_ONLY.source },
        recurrence: { type: 'string', enum: ['DAILY', 'WEEKLY'] },
        weekdays: {
          type: 'array', minItems: 1, items: { type: 'integer', minimum: 1, maximum: 7 },
          description: 'Required only for WEEKLY recurrence.',
        },
        bands: WORKTIME_DAY_SCHEMA,
      },
      description: 'At least one bound, or both for a whole-day period without recurrence. ' +
        'Omit bands for full days; a band uses minutes and lasts at most 24 hours.',
    },
  },
  workingExceptions: {
    type: 'array',
    description:
      'Extra WORKING days; the complete list, replaces the existing one. `bands` as one `workTime` day ' +
      '(minutes from midnight); omitted = normal hours.',
    items: {
      type: 'object',
      required: ['name', 'startDate', 'endDate'],
      properties: {
        name: { type: 'string' },
        startDate: { type: 'string' },
        endDate: { type: 'string' },
        bands: WORKTIME_DAY_SCHEMA,
      },
      additionalProperties: false,
    },
  },
  generate: {
    type: 'object',
    description: 'Covers project start year − 1 through the year after the project end (no end, or ' +
      'on create: start year + 3).',
    required: ['country'],
    properties: {
      country: {
        type: 'string',
        enum: GEN_COUNTRIES,
        description: '`none` clears the generated days.',
      },
      region: {
        type: 'string',
        description: `State/region/canton code; omitted = national (Canada: federal). Bolivia: ${calendarRegionCodes('BO')}. Canada: ${calendarRegionCodes('CA')}. Mexico: ${calendarRegionCodes('MX')} (adds customary construction days off).`,
      },
      bouwvak: { type: 'string', enum: ['geen', 'noord', 'midden', 'zuid'], description: 'NL construction holiday; omitted = `geen` (none).' },
    },
    additionalProperties: false,
  },
  holidaysMode: {
    type: 'string',
    enum: ['merge', 'replace'],
    description: 'For `rawHolidays`; default merge.',
  },
  rawHolidays: {
    type: 'array',
    description: 'Days off (frost, company closure); ISO dates.',
    items: HOLIDAY_ITEM_SCHEMA,
  },
  holidays: {
    type: 'array',
    description:
      'The complete list. Not with `rawHolidays`/`holidaysMode`/`generate`.',
    items: HOLIDAY_ITEM_SCHEMA,
  },
  workTime: WORKTIME_SCHEMA,
  shift: {
    type: ['string', 'null'],
    enum: ['FIRST', 'SECOND', 'THIRD', 'USERDEFINED', null],
  },
  generation: {
    type: ['object', 'null'],
    description:
      'Provenance only, as read from calendar.list; does NOT generate; null clears it. Not with `generate`.',
    properties: {
      ruleSetId: { type: 'string' },
      region: { type: 'string' },
      breakChoice: { type: 'string' },
      generatedFromYear: { type: 'integer' },
      generatedToYear: { type: 'integer' },
    },
    additionalProperties: false,
  },
};

export const CALENDAR_GENERATE_SCHEMA = CALENDAR_FIELD_SCHEMA.generate;

const updateCalendar: Command = {
  id: 'calendar.update',
  readsSchedule: (params) => calendarItemsOf(params).some(wantsHolidays),
  keywords: ['holiday', 'day off', 'vacation', 'working hours', 'work week', 'weekend'],
  description:
    'Update calendars by document-local `id`; create an unknown id with `create: true`, then use the returned ' +
    'id. `generate` replaces holidays; then `rawHolidays` adds (`holidaysMode: "replace"`: exact list) and ' +
    'clears generation (`becameLiteral`). Create without holiday fields inherits app-default holidays; ' +
    '`holidays: []` = none. DAY + break: `hoursPerDay` is derived; edit hours/break. HOUR: `workDays` ' +
    'follows bands; `hoursPerDay` too unless it differed from the old modal band sum; a changed `hoursPerDay` ' +
    'wins. A field equal to calendar.list counts as not sent. Duration units stay; dates can move; under FIXED_RATE (`workRule`), changed hours/day change day ' +
    'durations. Holiday and exception `endDate`s are inclusive.',
  policy: 'edit',
  params: {
    type: 'object',
    properties: {
      calendars: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'string' },
            create: { type: 'boolean' },
            ...CALENDAR_FIELD_SCHEMA,
            ...Object.fromEntries(CAL_READONLY_KEYS.map((key) => [key, { description: 'Read-only (calendar.list); ignored.' }])),
          },
          additionalProperties: false,
        },
      },
    },
    required: ['calendars'],
    additionalProperties: false,
  },
  hints: hintsUnder('generation', {
    country: 'that is a key of `generate` (the generator); in `generation` (the read form) it is `ruleSetId`',
    bouwvak: 'that is a key of `generate` (the generator); in `generation` (the read form) it is `breakChoice`',
  }),
  async run(args, ctx) {
    const items = (args as { calendars: CalendarItem[] }).calendars;

    {
      const state = ctx.app.store.getState();
      const pre = classifyCalendars(state, items);
      if (pre.plans.length === 0) {
        return okDirect(ctx, { calendars: [], warnings: [], projectEnd: projectEndInfo(state).projectEnd }, pre.rejections);
      }
    }

    const res = await runEdit(ctx, (): MutationOutcome => updateCalendarCore(ctx, items));

    return enrichOk(res, () => {
      const rows = ((res as CommandOk).data as { calendars: Record<string, unknown>[] }).calendars;
      const { projectEnd, cappedTaskIds } = projectEndInfo(ctx.app.store.getState());
      const warnings: string[] = [];
      if (cappedTaskIds) {
        warnings.push(
          `Unworkable window: ${cappedTaskIds.length} task(s) could not be scheduled within this calendar ` +
          '(see cappedTaskIds). The calendar change HAS been applied — check working days and holidays.',
        );
      }
      const inherited = rows.filter((r) => r.created === true && r.holidaysFrom === 'app-default' && (r.holidayCount as number) > 0);
      if (inherited.length > 0) {
        warnings.push(
          `${inherited.length} newly created calendar(s) TOOK OVER the holidays of the app default calendar (` +
          `${inherited.map((r) => `${r.id}: ${r.holidayCount}`).join(', ')}) because no \`generate\` or ` +
          '`rawHolidays` was given. If you want a calendar without holidays, pass `generate: { country: ' +
          '"none" }`.',
        );
      }
      const switched = rows.filter((r) => r.modeChangedFrom !== undefined);
      if (switched.length > 0) {
        warnings.push(
          `${switched.length} calendar(s) switched mode: ` +
          `${switched.map((r) => `${r.id}: ${r.modeChangedFrom} → ${r.mode}`).join(', ')}. The chosen unit ` +
          'and native quantity of every task are preserved. Only the schedule can shift; hour tasks require ' +
          'concrete work blocks to be calculated.',
        );
      }
      return { calendars: rows, warnings, projectEnd, ...(cappedTaskIds ? { cappedTaskIds } : {}) };
    });
  },
};

export const WHOLE_CALENDAR_KEYS: readonly (keyof WorkCalendar)[] = [
  'id', 'name', 'description', 'workDays', 'workStartHour', 'workEndHour', 'hoursPerDay',
  'simpleBreakStartMinute', 'simpleBreakDurationMinutes', 'holidays', 'generation', 'workTime',
  'boundedWorkingTimes', 'ifcTimePeriods', 'shift', 'libraryOrigin', 'workingExceptions',
  'p6Source', 'p6NonWorkPenaltyDates', 'p6NonWorkPenaltyDatesState',
];
export const KEPT_AS_READ: readonly (keyof WorkCalendar)[] = [
  'ifcTimePeriods', 'libraryOrigin', 'p6Source', 'p6NonWorkPenaltyDates', 'p6NonWorkPenaltyDatesState',
];

export const LISTED_ONLY = ['isProjectDefault', 'usedByTasks', 'usedByResources', 'dayMinusBreakHours'] as const;

export function asStoredCalendar(given: unknown): unknown {
  if (!isRecord(given)) return given;
  const stored: Record<string, unknown> = Object.fromEntries(Object.entries(given).filter(([key]) => !(LISTED_ONLY as readonly string[]).includes(key)));
  if (Array.isArray(stored.holidays)) Object.assign(stored, withCanonicalHolidayEnds(stored as unknown as WorkCalendar));
  return stored;
}

function withBandsInStartOrder(cal: WorkCalendar): WorkCalendar {
  const byWeekday: unknown = isRecord(cal.workTime) ? cal.workTime.byWeekday : undefined;
  if (!isRecord(byWeekday)) return cal;
  const sorted = Object.fromEntries(Object.entries(byWeekday).map(([day, bands]) => [day, Array.isArray(bands)
    ? [...bands].sort((a, b) => (isRecord(a) && isRecord(b) && isFiniteNumber(a.start) && isFiniteNumber(b.start) ? a.start - b.start : 0))
    : bands]));
  return { ...cal, workTime: { ...cal.workTime, byWeekday: sorted } as WorkTimeBands };
}

export const WHOLE_CALENDAR_PROPERTIES = {
  ...Object.fromEntries(Object.entries(CALENDAR_FIELD_SCHEMA).filter(([key]) => (WHOLE_CALENDAR_KEYS as readonly string[]).includes(key))),
  ...Object.fromEntries(KEPT_AS_READ.map((key) => [key, { description: 'Read-only, as read; left out = kept.' }])),
  ...Object.fromEntries(LISTED_ONLY.map((key) => [key, { description: 'As read; not stored.' }])),
};

export function keptAsRead(stored: WorkCalendar | undefined): Partial<WorkCalendar> {
  return stored ? Object.fromEntries(KEPT_AS_READ.filter((k) => stored[k] !== undefined).map((k) => [k, stored[k]])) : {};
}

export function wholeCalendarReason(given: unknown, stored: readonly WorkCalendar[]): string | null {
  if (!isRecord(given)) return 'every calendar must be an object';
  const cleared = Object.keys(given).filter((k) => given[k] === null);
  if (cleared.length > 0) return `${cleared.map((k) => `\`${k}\``).join(', ')}: leave a field out instead of sending \`null\``;
  const cal = given as unknown as WorkCalendar;
  if (typeof cal.name !== 'string') return '`name` must be a string';
  if (!Array.isArray(cal.workDays)) return '`workDays` is required';
  for (const k of ['workStartHour', 'workEndHour', 'hoursPerDay'] as const) {
    if (!isFiniteNumber(cal[k])) return `\`${k}\` is required, a number in HOURS`;
  }
  if (!Array.isArray(cal.holidays)) return '`holidays` is required: the complete list, `[]` for none';
  const shape = calendarItemReason(withBandsInStartOrder(cal) as CalendarItem, true);
  if (shape) return shape;
  const breakIssue = calendarScalarBreakIssue(cal);
  if (breakIssue) return scalarBreakReason(breakIssue, cal);
  const same = stored.find((c) => c.id === cal.id);
  for (const key of KEPT_AS_READ) {
    if (cal[key] === undefined) continue;
    const known = same ? [same] : stored;
    if (!known.some((c) => sameValue(c[key], cal[key]))) {
      return `\`${key}\` is read-only: send it back as read, or leave it out to keep it`;
    }
  }
  return null;
}

const replaceAllCalendars: Command = {
  id: 'calendar.replaceAll',
  keywords: ['delete calendar', 'remove calendar', 'project calendar', 'default calendar', 'calendar library'],
  description:
    'Replace all calendars of the document at once. `calendars` is the ' +
    'complete list, each calendar whole as calendar.list gives it: change it, add one with a new `id`, or leave ' +
    'one out to delete it; tasks and resources on a deleted calendar then follow the project calendar. ' +
    '`projectDefaultId` chooses the project calendar. Fields are taken as sent and nothing is derived; a field ' +
    'left out is cleared, except the read-only ones of an existing calendar, which stay. For a ' +
    'change with derived hours or generated holidays use calendar.update.',
  policy: 'edit',
  params: {
    type: 'object',
    properties: {
      calendars: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          required: ['id', 'name', 'workDays', 'workStartHour', 'workEndHour', 'hoursPerDay', 'holidays'],
          properties: {
            id: { type: 'string', minLength: 1 },
            ...WHOLE_CALENDAR_PROPERTIES,
          },
          additionalProperties: false,
        },
      },
      projectDefaultId: { type: 'string', minLength: 1 },
      calculate: { type: 'boolean', description: '`true`: recalculate even when automatic calculation is off, as OK in the calendar dialog does.' },
    },
    required: ['calendars', 'projectDefaultId'],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const { calendars: sent, projectDefaultId, calculate } = args as { calendars: unknown[]; projectDefaultId: string; calculate?: boolean };
    const given = sent.map(asStoredCalendar);
    const stored = ctx.app.store.getState().calendars;
    const ids = new Set<string>();
    for (const [index, cal] of given.entries()) {
      const reason = wholeCalendarReason(cal, stored);
      if (reason) return commandError(ctx, 'VALIDATION', `calendar.replaceAll: calendars[${index}]: ${reason}`);
      const id = (cal as WorkCalendar).id;
      if (ids.has(id)) return commandError(ctx, 'VALIDATION', `calendar.replaceAll: the id '${id}' occurs twice`);
      ids.add(id);
    }
    if (!ids.has(projectDefaultId)) {
      return commandError(ctx, 'VALIDATION', `calendar.replaceAll: \`projectDefaultId\` '${projectDefaultId}' is not one of the calendars sent`);
    }
    const calendars = (given as WorkCalendar[]).map((cal) =>
      ({ ...keptAsRead(stored.find((c) => c.id === cal.id)), ...structuredClone(cal), description: typeof cal.description === 'string' ? cal.description : '' }));
    return runEdit(ctx, (): MutationOutcome => {
      ctx.transactions.draft.commitCalendarLibrary(calendars, projectDefaultId);
      return {
        data: {
          projectDefaultId,
          created: [...ids].filter((id) => !stored.some((c) => c.id === id)),
          deleted: stored.filter((c) => !ids.has(c.id)).map((c) => c.id),
        },
      };
    }, { calculate: calculate === true });
  },
};

type AssignmentAction =
  | { action: 'add'; taskId: string; resourceId: string; unitsPerDay?: number; curve?: ResourceCurve; remainingWorkMinutes?: number; costAmount?: number | null }
  | { action: 'update'; assignmentId: string; unitsPerDay?: number; curve?: ResourceCurve; remainingWorkMinutes?: number; costAmount?: number | null; contour?: ContourPhase[] | null }
  | { action: 'move'; assignmentId: string; taskId: string }
  | { action: 'remove'; assignmentId: string };

const ASSIGNMENT_ACTION_FIELDS: Partial<Record<AssignmentAction['action'], readonly string[]>> = {
  update: ['unitsPerDay', 'curve', 'remainingWorkMinutes', 'costAmount', 'contour'],
  move: ['taskId'],
  remove: [],
};

const ASSIGNMENT_FIELD_ACTION: Record<string, string> = {
  taskId: 'another task: `move`',
  resourceId: 'another resource: `remove` + `add`',
};

function shownAssignment(s: StoreState, assignmentId: string): ReturnType<typeof assignmentView> | undefined {
  const current = s.assignments.find((a) => a.id === assignmentId);
  return current && assignmentView(current, s.resources.find((r) => r.id === current.resourceId));
}

function strayAssignmentFieldReason(s: StoreState, act: AssignmentAction): string | null {
  const own = ASSIGNMENT_ACTION_FIELDS[act.action];
  if (!own || !('assignmentId' in act)) return null;
  const taskId = s.assignments.find((a) => a.id === act.assignmentId)?.taskId;
  const changed = Object.keys(withoutRepeated(act, { ...shownAssignment(s, act.assignmentId), taskId, action: act.action }));
  const stray = changed.find((key) => !own.includes(key));
  if (stray === undefined) return null;
  return `\`${stray}\` cannot be changed with \`${act.action}\` (${ASSIGNMENT_FIELD_ACTION[stray] ?? (
    ASSIGNMENT_READ_FIELDS.includes(stray) ? 'read-only' : 'use `update`')})`;
}

interface SimAssignment { id: string; taskId: string; resourceId: string; unitsPerDay: number }

function classifyAssignments(
  s: StoreState,
  actions: AssignmentAction[],
): { plans: { index: number; action: AssignmentAction }[]; rejections: Rejection[] } {
  const plans: { index: number; action: AssignmentAction }[] = [];
  const rejections: Rejection[] = [];
  let sim: SimAssignment[] = s.assignments.map((a) => ({
    id: a.id, taskId: a.taskId, resourceId: a.resourceId, unitsPerDay: a.unitsPerDay,
  }));
  const simState = () => ({ tasks: s.tasks, sequences: s.sequences, assignments: sim });

  actions.forEach((act, index) => {
    if (!act || typeof (act as { action?: unknown }).action !== 'string') {
      rejections.push({ id: `#${index}`, reason: 'every item requires an `action` (add | update | move | remove)' });
      return;
    }
    const current = 'assignmentId' in act ? sim.find((x) => x.id === act.assignmentId) : undefined;
    const stray = current && strayAssignmentFieldReason(s, act);
    if (stray) {
      rejections.push({ id: current.id, reason: stray });
      return;
    }
    switch (act.action) {
      case 'add': {
        const label = `${act.taskId}->${act.resourceId}`;
        if ((act as { contour?: unknown }).contour !== undefined) {
          rejections.push({ id: label, reason: '`contour` goes with `update`: add the assignment first, then send its contour' });
          return;
        }
        if (typeof act.taskId !== 'string' || typeof act.resourceId !== 'string') {
          rejections.push({ id: label, reason: '`add` requires string `taskId` and `resourceId`' });
          return;
        }
        const resource = s.resources.find((r) => r.id === act.resourceId);
        if (!resource) {
          rejections.push({ id: label, reason: `resource '${act.resourceId}' does not exist` });
          return;
        }
        const costBad = costAssignmentReason(resource.type === 'COST', act);
        if (costBad) { rejections.push({ id: label, reason: costBad }); return; }
        if (resource.type !== 'COST' && act.unitsPerDay === undefined) {
          rejections.push({ id: label, reason: '`add` requires `unitsPerDay` (units per WORKING DAY) for a work or material resource' });
          return;
        }
        if (act.curve !== undefined && !isResourceCurve(act.curve)) {
          rejections.push({ id: label, reason: curveReason(act.curve) });
          return;
        }
        const guard = validate.assignmentAllowed(simState(), act.taskId, act.resourceId, act.unitsPerDay ?? 1, resource);
        if (!guard.ok) {
          rejections.push({ id: label, reason: guard.reason });
          return;
        }
        if (act.remainingWorkMinutes !== undefined) {
          if (!(typeof act.remainingWorkMinutes === 'number' && Number.isFinite(act.remainingWorkMinutes) && act.remainingWorkMinutes > 0)) {
            rejections.push({ id: label, reason: `invalid remainingWorkMinutes ${String(act.remainingWorkMinutes)} (work minutes, strictly positive required)` });
            return;
          }
          const owner = s.tasks.find((t) => t.id === act.taskId);
          if (!owner || !workRuleApplies(owner)) {
            rejections.push({ id: label, reason: 'remaining work can only be set on an ordinary leaf task on working time (not on a milestone, summary task, hammock or ELAPSEDTIME task)' });
            return;
          }
        }
        sim = [...sim, { id: `sim-${index}`, taskId: act.taskId, resourceId: act.resourceId, unitsPerDay: act.unitsPerDay ?? 1 }];
        plans.push({ index, action: act });
        return;
      }
      case 'update': {
        const cur = sim.find((x) => x.id === act.assignmentId);
        if (!cur) {
          rejections.push({ id: String(act.assignmentId), reason: `assignment '${act.assignmentId}' does not exist` });
          return;
        }
        const changed = { ...withoutRepeated(act, shownAssignment(s, act.assignmentId) ?? {}), action: act.action, assignmentId: act.assignmentId };
        const hasUnits = changed.unitsPerDay !== undefined;
        const hasCurve = changed.curve !== undefined;
        const hasWork = changed.remainingWorkMinutes !== undefined;
        const given = [act.unitsPerDay, act.curve, act.remainingWorkMinutes, act.costAmount, act.contour].some((value) => value !== undefined);
        const isCost = s.resources.find((r) => r.id === cur.resourceId)?.type === 'COST';
        if (act.contour !== undefined) {
          const contourBad = contourReason(act, isCost);
          if (contourBad) { rejections.push({ id: act.assignmentId, reason: contourBad }); return; }
          const placementBad = act.contour === null ? null : contourPlacementReason(s, act.assignmentId, cur.taskId, act.contour);
          if (placementBad) { rejections.push({ id: act.assignmentId, reason: placementBad }); return; }
          plans.push({ index, action: { action: 'update', assignmentId: act.assignmentId, contour: act.contour } });
          return;
        }
        const costBad = costAssignmentReason(isCost, changed);
        if (costBad) { rejections.push({ id: act.assignmentId, reason: costBad }); return; }
        if (isCost) {
          if (!given) {
            rejections.push({ id: act.assignmentId, reason: 'no `costAmount` given (a COST assignment only has an amount)' });
            return;
          }
          plans.push({ index, action: changed });
          return;
        }
        if (!given) {
          rejections.push({ id: act.assignmentId, reason: 'no `unitsPerDay`, `curve` or `remainingWorkMinutes` given' });
          return;
        }
        if (hasWork && !(typeof act.remainingWorkMinutes === 'number' && Number.isFinite(act.remainingWorkMinutes) && act.remainingWorkMinutes > 0)) {
          rejections.push({ id: act.assignmentId, reason: `invalid remainingWorkMinutes ${String(act.remainingWorkMinutes)} (work minutes, strictly positive required)` });
          return;
        }
        if (hasWork) {
          const owner = s.tasks.find((t) => t.id === cur.taskId);
          if (!owner || !workRuleApplies(owner)) {
            rejections.push({ id: act.assignmentId, reason: 'remaining work can only be set on an ordinary leaf task on working time (not on a milestone, summary task, hammock or ELAPSEDTIME task)' });
            return;
          }
        }
        if (hasUnits && !isValidUnits(act.unitsPerDay)) {
          rejections.push({ id: act.assignmentId, reason: `invalid unitsPerDay ${String(act.unitsPerDay)} (units/day, strictly positive required)` });
          return;
        }
        if (hasCurve && !isResourceCurve(act.curve)) {
          rejections.push({ id: act.assignmentId, reason: curveReason(act.curve) });
          return;
        }
        if (hasUnits) cur.unitsPerDay = act.unitsPerDay!;
        plans.push({ index, action: changed });
        return;
      }
      case 'move': {
        const cur = sim.find((x) => x.id === act.assignmentId);
        if (!cur) {
          rejections.push({ id: String(act.assignmentId), reason: `assignment '${act.assignmentId}' does not exist` });
          return;
        }
        const target = s.tasks.find((t) => t.id === act.taskId);
        if (!target) {
          rejections.push({ id: act.assignmentId, reason: `target task '${act.taskId}' does not exist` });
          return;
        }
        const movingCost = s.resources.find((r) => r.id === cur.resourceId)?.type === 'COST';
        if (isSummaryTask(target) || (target.isMilestone && !movingCost)) {
          rejections.push({ id: act.assignmentId, reason: `target task '${act.taskId}' is a milestone/summary task; those carry no resources (a milestone only carries a COST resource)` });
          return;
        }
        if (cur.taskId === act.taskId) return;
        if (sim.some((x) => x.id !== cur.id && x.taskId === act.taskId && x.resourceId === cur.resourceId)) {
          rejections.push({ id: act.assignmentId, reason: `resource '${cur.resourceId}' is already assigned to task '${act.taskId}' (moving would double-count the load)` });
          return;
        }
        cur.taskId = act.taskId;
        plans.push({ index, action: act });
        return;
      }
      case 'remove': {
        if (!sim.some((x) => x.id === act.assignmentId)) {
          rejections.push({ id: String(act.assignmentId), reason: `assignment '${act.assignmentId}' does not exist` });
          return;
        }
        sim = sim.filter((x) => x.id !== act.assignmentId);
        plans.push({ index, action: act });
        return;
      }
      default:
        rejections.push({ id: `#${index}`, reason: `unknown action '${(act as { action: string }).action}' (add | update | move | remove)` });
    }
  });
  return { plans, rejections };
}

function costAssignmentReason(
  isCost: boolean,
  act: { unitsPerDay?: number; curve?: ResourceCurve; remainingWorkMinutes?: number; costAmount?: number | null },
): string | null {
  if (!isCost) {
    return act.costAmount !== undefined
      ? '`costAmount` only applies to an assignment to a COST resource; use `unitsPerDay` and `remainingWorkMinutes` for work'
      : null;
  }
  const bad = (['unitsPerDay', 'curve', 'remainingWorkMinutes'] as const).filter((k) => act[k] !== undefined);
  if (bad.length > 0) {
    return `an assignment to a COST resource has no ${bad.join(', ')}; it only carries \`costAmount\` (a fixed budgeted amount)`;
  }
  if (act.costAmount !== undefined && act.costAmount !== null
    && !(typeof act.costAmount === 'number' && Number.isFinite(act.costAmount) && act.costAmount >= 0)) {
    return `invalid costAmount ${String(act.costAmount)} (a finite amount >= 0, or \`null\` to clear it)`;
  }
  return null;
}

function contourPlacementReason(s: StoreState, assignmentId: string, taskId: string, contour: ContourPhase[]): string | null {
  const stored = s.assignments.find((a) => a.id === assignmentId);
  const task = s.tasks.find((t) => t.id === taskId);
  if (!stored || !task) return null;
  const assignment = { ...stored, taskId };
  const model = contourEditModel({ ...s, assignments: s.assignments.map((a) => (a.id === assignmentId ? assignment : a)) }, task, assignment);
  if (model.n === 0) return 'the task has no working day to spread work over, so it takes no contour';
  const periods = contourPeriodsOfPhases(model, contour);
  const total = periods.reduce((sum, p) => sum + p.workMinutes, 0);
  if (!periods.every((p) => Number.isFinite(p.minutes) && Number.isFinite(p.workMinutes)) || !Number.isFinite(total)) {
    return '`contour` gives more work per day than can be stored; lower `unitsPerDay`';
  }
  return null;
}

function contourReason(act: Extract<AssignmentAction, { action: 'update' }>, isCost: boolean): string | null {
  if (isCost) return 'a COST assignment has no contour';
  if ([act.unitsPerDay, act.curve, act.remainingWorkMinutes, act.costAmount].some((value) => value !== undefined)) {
    return 'send `contour` on its own: it sets the work per day itself';
  }
  if (act.contour === null) return null;
  if (!Array.isArray(act.contour) || act.contour.length === 0) return '`contour` must be a non-empty list of phases, or `null` to release it';
  for (const [i, phase] of act.contour.entries()) {
    if (!isRecord(phase) || Object.keys(phase).some((k) => k !== 'days' && k !== 'unitsPerDay')) return `contour[${i}] must be { days, unitsPerDay }`;
    if (!Number.isInteger(phase.days) || phase.days < 1) return `contour[${i}].days must be a whole number of at least 1`;
    if (!isFiniteNumber(phase.unitsPerDay) || phase.unitsPerDay < 0) return `contour[${i}].unitsPerDay must be a number of at least 0`;
  }
  return null;
}

function manageAssignmentsCore(ctx: CommandContext, actions: AssignmentAction[]): MutationOutcome {
    const { plans, rejections } = classifyAssignments(ctx.app.store.getState(), actions);
    const added: Record<string, unknown>[] = [];
    const updated: string[] = [];
    const moved: { assignmentId: string; taskId: string }[] = [];
    const removed: string[] = [];
    for (const { action } of plans) {
      switch (action.action) {
        case 'add': {
          const cost = typeof action.costAmount === 'number' ? action.costAmount : undefined;
          const id = ctx.transactions.draft.assignResource(action.taskId, action.resourceId, action.unitsPerDay ?? 1, action.curve, cost);
          if (action.remainingWorkMinutes !== undefined) ctx.transactions.draft.setAssignmentWork(id, action.remainingWorkMinutes);
          added.push({
            assignmentId: id,
            taskId: action.taskId,
            resourceId: action.resourceId,
            unitsPerDay: action.unitsPerDay ?? 1,
            ...(action.curve ? { curve: action.curve } : {}),
            ...(cost !== undefined ? { costAmount: cost } : {}),
          });
          break;
        }
        case 'update': {
          if (action.contour !== undefined) {
            const s = ctx.app.store.getState();
            const assignment = s.assignments.find((a) => a.id === action.assignmentId);
            const task = assignment && s.tasks.find((t) => t.id === assignment.taskId);
            if (!assignment || !task) break;
            const periods = action.contour === null ? null : contourPeriodsOfPhases(contourEditModel(s, task, assignment), action.contour);
            ctx.transactions.draft.setAssignmentContour(action.assignmentId, periods);
            updated.push(action.assignmentId);
            break;
          }
          if (action.costAmount !== undefined) {
            ctx.transactions.draft.setAssignmentCost(action.assignmentId, action.costAmount ?? undefined);
            updated.push(action.assignmentId);
            break;
          }
          const patch: { unitsPerDay?: number; curve?: ResourceCurve } = {};
          if (action.unitsPerDay !== undefined) patch.unitsPerDay = action.unitsPerDay;
          if (action.curve !== undefined) patch.curve = action.curve;
          if (Object.keys(patch).length > 0) ctx.transactions.draft.updateAssignment(action.assignmentId, patch);
          if (action.remainingWorkMinutes !== undefined) ctx.transactions.draft.setAssignmentWork(action.assignmentId, action.remainingWorkMinutes);
          updated.push(action.assignmentId);
          break;
        }
        case 'move': {
          ctx.transactions.draft.moveAssignment(action.assignmentId, action.taskId);
          moved.push({ assignmentId: action.assignmentId, taskId: action.taskId });
          break;
        }
        case 'remove': {
          ctx.transactions.draft.unassignResource(action.assignmentId);
          removed.push(action.assignmentId);
          break;
        }
      }
    }
    return { data: { added, updated, moved, removed }, itemRejections: rejections };
}

const manageAssignments: Command = {
  id: 'assignment.edit',
  keywords: ['assign', 'resource', 'allocate', 'staff', 'people', 'unassign', 'cost'],
  description:
    '`add`: `taskId`, `resourceId`, `unitsPerDay` (+ `curve`/`remainingWorkMinutes`); `update`: ' +
    '`assignmentId` + `unitsPerDay`/`curve`/`remainingWorkMinutes` (other resource: remove + add); `move`: ' +
    '`assignmentId` to `taskId`; `remove`: `assignmentId`. Leaf tasks only, no milestones (except COST) or duplicate ' +
    'resources. Under FIXED_WORK/FIXED_RATE (`workRule`) `unitsPerDay`, `remainingWorkMinutes` or adding/removing a ' +
    'resource can change the DURATION (reread the task); otherwise `remainingWorkMinutes` sets the units. ' +
    'MATERIAL never drives duration. COST resource: `add` without `unitsPerDay`, optional `costAmount` ' +
    '(fixed amount >= 0); `update`: `costAmount` (`null` clears); no units, curve or work, never drives ' +
    'duration. `update` with only `contour`: the work per working day of the task from its start, as phases ' +
    '`{ days, unitsPerDay }` (days past the task are ignored, days not covered get no work); `null` releases ' +
    'it back to `curve`, also dropping how actual work was spread over the days (its total stays). One call = one undo step.',
  policy: 'edit',
  params: {
    type: 'object',
    properties: {
      actions: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          required: ['action'],
          properties: {
            action: { type: 'string', enum: ['add', 'update', 'move', 'remove'] },
            taskId: { type: 'string' },
            resourceId: { type: 'string' },
            assignmentId: { type: 'string' },
            unitsPerDay: { type: 'number', exclusiveMinimum: 0, description: '1 = one person full time. Not for a COST resource.' },
            costAmount: { type: ['number', 'null'], minimum: 0, description: 'COST resource only: fixed amount; `null` clears it.' },
            curve: { type: 'string', enum: [...RESOURCE_CURVES], description: 'Omitted = UNIFORM.' },
            remainingWorkMinutes: {
              type: 'number',
              exclusiveMinimum: 0,
              description: 'Work minutes.',
            },
            contour: {
              type: ['array', 'null'],
              items: {
                type: 'object',
                required: ['days', 'unitsPerDay'],
                properties: { days: { type: 'integer', minimum: 1 }, unitsPerDay: { type: 'number', minimum: 0 } },
                additionalProperties: false,
              },
            },
            ...Object.fromEntries(ASSIGNMENT_READ_FIELDS.map((key) => [key, { description: 'Read-only (task.get); ignored.' }])),
          },
          additionalProperties: false,
        },
      },
    },
    required: ['actions'],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const actions = (args as { actions: AssignmentAction[] }).actions;

    {
      const state = ctx.app.store.getState();
      const pre = classifyAssignments(state, actions);
      if (pre.plans.length === 0) {
        return okDirect(
          ctx,
          { added: [], updated: [], moved: [], removed: [], projectEnd: projectEndInfo(state).projectEnd },
          pre.rejections,
        );
      }
    }

    const res = await runEdit(ctx, (): MutationOutcome => manageAssignmentsCore(ctx, actions));

    return enrichOk(res, () => ({
      ...((res as CommandOk).data as object),
      projectEnd: projectEndInfo(ctx.app.store.getState()).projectEnd,
    }));
  },
};

function levelingData(
  state: AppState,
  r: LevelingResult,
  dryRun: boolean,
  recomputed: boolean,
  constrainToFloat: boolean,
) {
  const calendarDays = safeDiffDays(r.projectEndBefore, r.projectEndAfter);
  const unresolvedCount = Object.keys(r.unresolved).length;
  const warnings: string[] = [];
  if (!constrainToFloat && calendarDays !== 0) {
    warnings.push(
      `The project end date SHIFTS: ${r.projectEndBefore} → ${r.projectEndAfter} (` +
      `${calendarDays > 0 ? '+' : ''}${calendarDays} calendar days). This is the consequence of ` +
      '`constrainToFloat: false`; with `true` the end date is sacred.',
    );
  }
  if (unresolvedCount > 0) {
    warnings.push(
      `${unresolvedCount} task(s) keep an unresolved peak; see \`unresolved\` for conflict dates and, when available, \`unresolvedReasons\` (INTRINSIC_OVERRUN = ` +
      'the task on its own already asks for more than the capacity, CALENDAR_MISMATCH = resource and task ' +
      'calendar do not line up, INSUFFICIENT_CAPACITY = there is simply too little capacity, ' +
      'CEILING_TOO_TIGHT = the extension ceiling leaves too little room, CEILING_UNREACHABLE = a ' +
      'deadline/backward constraint makes every ceiling unreachable, RESIDUAL_FULL = the project\'s own ' +
      'allocation had room but the residual capacity of the library pool item is used up — other documents ' +
      'occupy the pool, NO_WINDOW_IN_HORIZON = the search horizon ran out without finding a fitting window). ' +
      'Pinned tasks are not moved or searched for a new window, so their conflict dates may have no search reason.',
    );
  }
  const { projectEnd, cappedTaskIds } = projectEndInfo(state);
  if (cappedTaskIds) {
    warnings.push(
      `Unworkable window: ${cappedTaskIds.length} task(s) do not fit within their calendar (see cappedTaskIds).`,
    );
  }
  return {
    dryRun,
    recomputed,
    constrainToFloat,
    delays: r.delays,
    unresolved: r.unresolved,
    unresolvedReasons: r.unresolvedReasons,
    shifts: r.shifts,
    projectEndBefore: r.projectEndBefore,
    projectEndAfter: r.projectEndAfter,
    projectEndDelta: { before: r.projectEndBefore, after: r.projectEndAfter, calendarDays },
    projectEnd,
    ...(cappedTaskIds ? { cappedTaskIds } : {}),
    warnings,
  };
}

function parseLeveling(
  args: unknown,
  state: AppState,
): { options: LevelingOptions; constrainToFloat: boolean; dryRun: boolean } | string {
  const a = args as { constrainToFloat?: boolean; resourceIds?: string[]; dryRun?: boolean };
  if (a.resourceIds !== undefined) {
    if (a.resourceIds.length === 0) {
      return '`resourceIds` is empty; leave the parameter out to level ALL renewable resources';
    }
    const known = new Set(state.resources.map((r) => r.id));
    const unknown = (a.resourceIds as string[]).filter((id) => !known.has(id));
    if (unknown.length > 0) {
      return `unknown resource id(s): ${unknown.join(', ')} — leveling would then silently do nothing; get ` +
        'valid ids with resource.list';
    }
    const costIds = new Set(state.resources.filter((r) => r.type === 'COST').map((r) => r.id));
    const cost = (a.resourceIds as string[]).filter((id) => costIds.has(id));
    if (cost.length > 0) {
      return `resource(s) ${cost.join(', ')} are COST resources: they have no load and are never leveled; ` +
        'leave them out of `resourceIds`';
    }
  }
  const constrainToFloat = a.constrainToFloat !== false;
  return {
    options: {
      constrainToFloat,
      ...(Array.isArray(a.resourceIds) ? { resourceIds: a.resourceIds as string[] } : {}),
    },
    constrainToFloat,
    dryRun: a.dryRun === true,
  };
}

function levelResourcesCore(ctx: CommandContext, p: { options: LevelingOptions; dryRun: boolean }): MutationOutcome {
  const fresh = ensureFreshSchedule(ctx.app);
  if (fresh.error) {
    throw new CommandError('VALIDATION', `the schedule could not be recalculated before leveling: ${fresh.error}`);
  }
  const preview = ctx.app.store.getState().levelResources(p.options);
  if (!p.dryRun) ctx.transactions.draft.applyLeveling(preview);
  return { data: preview };
}

const levelResources: Command = {
  id: 'resource.level',
  keywords: ['overallocation', 'overload', 'balance', 'smooth', 'conflict'],
  description:
    'Level resource overloads by delaying tasks. Default `constrainToFloat: true` stays within total float ' +
    '(end fixed; remaining peaks in `unresolved`); `false` may move the end (`projectEndDelta`). Material is ' +
    'never leveled. Preview with `dryRun: true` first. Resets earlier leveling itself, so reruns do not stack.',
  policy: 'edit',
  readsWhen: (params) => (params as { dryRun?: boolean }).dryRun === true,
  params: {
    type: 'object',
    properties: {
      constrainToFloat: { type: 'boolean' },
      resourceIds: { type: 'array', items: { type: 'string', minLength: 1 }, description: 'Omitted = all renewable resources; a COST id is refused.' },
      dryRun: { type: 'boolean' },
    },
    additionalProperties: false,
  },
  async run(args, ctx) {
    const parsed = parseLeveling(args, ctx.app.store.getState());
    if (typeof parsed === 'string') return commandError(ctx, 'VALIDATION', parsed);
    const { options, constrainToFloat, dryRun } = parsed;

    const fresh = dryRun ? ensureFreshScheduleForRead(ctx.app) : ensureFreshSchedule(ctx.app);
    if (fresh.error) {
      return commandError(ctx, 'VALIDATION', `the schedule could not be recalculated before leveling: ${fresh.error}`);
    }
    if ('heldByEdit' in fresh || 'datesAsRecorded' in fresh) {
      return commandError(ctx, 'VALIDATION', 'A preview needs a calculated schedule, and the app cannot calculate now (the user is editing, or the dates are as recorded in the imported file). Try again after the edit, or level without `dryRun`.');
    }

    if (dryRun) {
      const preview = ctx.app.store.getState().levelResources(options);
      return okDirect(ctx, levelingData(ctx.app.store.getState(), preview, true, fresh.recomputed, constrainToFloat), []);
    }

    const res = await runEdit(ctx, (): MutationOutcome =>
      levelResourcesCore(ctx, { options, dryRun: false }), { calculate: true });
    return enrichOk(res, () =>
      levelingData(
        ctx.app.store.getState(),
        (res as CommandOk).data as LevelingResult,
        false,
        fresh.recomputed,
        constrainToFloat,
      ),
    );
  },
};

function levelingOutputCount(state: Pick<AppState, 'tasks'>): number {
  return state.tasks.filter(hasLevelingOutput).length;
}

function clearLevelingCore(ctx: CommandContext): MutationOutcome {
  const count = levelingOutputCount(ctx.app.store.getState());
  if (count === 0) return { data: { cleared: 0 } };
  ctx.transactions.draft.clearLeveling();
  return { data: { cleared: count } };
}

const clearLeveling: Command = {
  id: 'resource.clearLeveling',
  keywords: ['reset', 'unlevel', 'overallocation'],
  description:
    'Remove all leveling delays.',
  policy: 'edit',
  params: { type: 'object', properties: {}, additionalProperties: false },
  enabled: (s) => s.tasks.some(hasLevelingOutput),
  async run(_args, ctx) {
    const state = ctx.app.store.getState();
    const count = levelingOutputCount(state);
    if (count === 0) {
      return okDirect(ctx, { cleared: 0, projectEnd: projectEndInfo(state).projectEnd }, []);
    }
    if (ctx.by === 'person') {
      state.clearLeveling();
      return done(ctx, { cleared: count });
    }
    const res = await runEdit(ctx, (): MutationOutcome => clearLevelingCore(ctx));
    return enrichOk(res, () => ({ cleared: count, projectEnd: projectEndInfo(ctx.app.store.getState()).projectEnd }));
  },
};

type DatePrecision = 'day' | 'minute' | 'second';

function isProjectDateValue(v: unknown, precision: DatePrecision): v is string {
  if (typeof v !== 'string') return false;
  const m = /^(\d{4}-\d{2}-\d{2})(T\d{2}:\d{2})?(:\d{2})?$/.exec(v);
  if (!m || (m[3] && !m[2])) return false;
  if ((m[2] && precision === 'day') || (m[3] && precision !== 'second')) return false;
  const d = new Date(`${m[1]}${m[2] ?? 'T00:00'}${m[3] ?? ':00'}Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, v.length) === v;
}

const PROJECT_KEYS = [
  'name', 'description', 'author', 'company', 'startDate', 'endDate', 'statusDate', 'progressMode',
  'defaultWorkRule', ...PROJECT_SETTINGS_KEYS,
] as const;

const PROJECT_REFUSED: Readonly<Record<string, string>> = {
  leveling: '`leveling` belongs in `schedulingOptions`; manual leveling is done with `resource.level`.',
  floatPaths: '`floatPaths` belongs in `schedulingOptions`.',
  criticalDefinition: '`criticalDefinition` belongs in `schedulingOptions`.',
  lagCalendar: '`lagCalendar` belongs in `schedulingOptions`.',
  calendarId:
    'choose the project calendar with `projectDefaultId` in calendar.replaceAll. To change the CONTENT of the ' +
    'project calendar, write with `calendar.update` to the id from `calendar.list.projectDefaultId`; attaching ' +
    'a task to another calendar is done with `calendarId` in task.update. Calendar ids are per document.',
  wbsAutoNumber: 'automatic WBS numbering is switched with project.wbsAutoNumber.',
  id: '`id` is the stable project identity and is never overwritten.',
  createdAt: 'timestamps are managed by the app.',
  modifiedAt: 'timestamps are managed by the app.',
};

type ProjectUpdate = { updates: Partial<Project>; clearStatusDate: boolean; clearProgressMode: boolean; clearDefaultWorkRule: boolean; touched: string[] };

function parseUpdateProject(
  args: unknown,
  current: Project,
): ProjectUpdate | string {
  const given = (args ?? {}) as Record<string, unknown>;
  const a = withoutRepeated(given, projectView(current));
  const updates: Partial<Project> = {};
  for (const key of ['name', 'description', 'author', 'company'] as const) {
    if (a[key] !== undefined) {
      if (typeof a[key] !== 'string') return `\`${key}\` must be a string`;
      updates[key] = a[key] as string;
    }
  }
  if (a.startDate !== undefined) {
    if (!isProjectDateValue(a.startDate, 'second')) {
      return '`startDate` must be an existing ISO date (YYYY-MM-DD) or date-time (YYYY-MM-DDTHH:mm, seconds optional)';
    }
    updates.startDate = a.startDate;
  }
  if (a.endDate !== undefined) {
    if (a.endDate !== '' && !isProjectDateValue(a.endDate, 'second')) {
      return '`endDate` must be an existing ISO date (YYYY-MM-DD) or date-time (YYYY-MM-DDTHH:mm, seconds optional), or an empty string to clear it';
    }
    updates.endDate = a.endDate;
  }
  let clearProgressMode = false;
  if (a.progressMode !== undefined) {
    if (a.progressMode === null || a.progressMode === '') {
      clearProgressMode = true;
    } else if (a.progressMode !== 'RETAINED_LOGIC' && a.progressMode !== 'PROGRESS_OVERRIDE') {
      return '`progressMode` must be RETAINED_LOGIC or PROGRESS_OVERRIDE (or null to fall back to the ' +
        `default RETAINED_LOGIC), got '${String(a.progressMode)}'`;
    } else {
      updates.progressMode = a.progressMode;
    }
  }
  let clearDefaultWorkRule = false;
  if (a.defaultWorkRule !== undefined) {
    if (a.defaultWorkRule === null || a.defaultWorkRule === '') {
      clearDefaultWorkRule = true;
    } else if (typeof a.defaultWorkRule !== 'string' || !(WORK_RULES as readonly string[]).includes(a.defaultWorkRule)) {
      return `\`defaultWorkRule\` must be one of ${WORK_RULES.join(' | ')} (or null for the default FIXED_DURATION_RATE)`;
    } else {
      updates.defaultWorkRule = a.defaultWorkRule as WorkRule;
    }
  }
  let clearStatusDate = false;
  if (a.statusDate !== undefined) {
    if (a.statusDate === null || a.statusDate === '') {
      clearStatusDate = true;
    } else if (!isProjectDateValue(a.statusDate, 'minute')) {
      return '`statusDate` must be an existing ISO date (YYYY-MM-DD) or, with hour planning, a date-time to ' +
        'the minute (YYYY-MM-DDTHH:mm); null or an empty string clears it';
    } else {
      updates.statusDate = a.statusDate;
    }
  }
  const settings = parseProjectSettings(a);
  if (typeof settings === 'string') return settings;
  Object.assign(updates, settings);
  const touched = [
    ...Object.keys(updates),
    ...(clearStatusDate ? ['statusDate'] : []),
    ...(clearProgressMode ? ['progressMode'] : []),
    ...(clearDefaultWorkRule ? ['defaultWorkRule'] : []),
  ];
  if (Object.keys(given).length === 0) {
    return `project.update needs at least one field (${PROJECT_KEYS.join('/')})`;
  }
  return { updates, clearStatusDate, clearProgressMode, clearDefaultWorkRule, touched };
}

const STATUS_DATE_NOTE =
  'The status date is the DATA DATE. In profiles that use it as a lower limit, unstarted work moves forward ' +
  'to that date except work that stays pinned by MSO/MFO with `constraint.hard: true`. The project end can move ' +
  'even without recorded progress. Set the status date only for progress. ' +
  '`startDate` stays unchanged; clear the status date (null) to remove that lower limit.';

function updateProjectAsPerson(ctx: CommandContext, p: ProjectUpdate): CommandResult {
  const s = ctx.app.store.getState();
  const { statusDate, progressMode, schedulingProfile, schedulingOptions, ...rest } = p.updates;
  if (p.touched.includes('statusDate')) s.setStatusDate(statusDate);
  if (p.touched.includes('progressMode')) s.setProgressMode(progressMode);
  const scheduling = 'schedulingProfile' in p.updates || 'schedulingOptions' in p.updates ? {
    profile: 'schedulingProfile' in p.updates ? schedulingProfile : s.project.schedulingProfile,
    options: 'schedulingOptions' in p.updates ? schedulingOptions : s.project.schedulingOptions,
  } : undefined;
  if (Object.keys(rest).length > 0 || scheduling) ctx.app.store.getState().applyProjectInfo(rest, scheduling);
  if (p.clearDefaultWorkRule) ctx.app.store.getState().setProject({}, ['defaultWorkRule']);
  return done(ctx, { updated: p.touched });
}

function updateProjectCore(ctx: CommandContext, p: ProjectUpdate): MutationOutcome {
  if (Object.keys(p.updates).length === 0 && !p.clearStatusDate && !p.clearProgressMode && !p.clearDefaultWorkRule) return { data: { updated: p.touched } };
  const clear: ClearableProjectKey[] = [
    ...(p.clearStatusDate ? ['statusDate' as const] : []),
    ...(p.clearProgressMode ? ['progressMode' as const] : []),
    ...(p.clearDefaultWorkRule ? ['defaultWorkRule' as const] : []),
  ];
  const { clampedAnchors: anchorsClamped, measureChangedTaskIds } = ctx.transactions.draft.setProject(p.updates, clear);
  return {
    data: {
      updated: p.touched,
      ...(anchorsClamped > 0 ? { anchorsClamped } : {}),
      ...(measureChangedTaskIds.length > 0 ? { hourMeasureTaskIds: measureChangedTaskIds } : {}),
      ...(p.updates.statusDate ? { statusDateNote: STATUS_DATE_NOTE } : {}),
    },
  };
}

const updateProject: Command = {
  id: 'project.update',
  readsSchedule: (params) => isRecord(params) && params.statusDate !== undefined,
  keywords: ['rename project', 'title', 'client', 'data date', 'status date', 'settings', 'properties', 'calculation profile', 'contract weeks', 'logo', 'ifc schema'],
  description:
    'Change project details. Set `startDate` before task.add: it anchors new tasks; a later start ' +
    'clamps roots without predecessor/constraint forward (`anchorsClamped`), leaving the rest. Shift all ' +
    'with project.move. `statusDate` (DATA DATE) can push unstarted work (completion 0) forward, ' +
    'except work that stays pinned by MSO/MFO with `constraint.hard: true`. It can move the project end even ' +
    'without progress; set it only for progress (`statusDateEffect`). Clearing it ' +
    'makes actuals inert. `endDate` enforces nothing; it can extend generated-holiday coverage. Also the ' +
    'project settings: contact and logo, contract weeks, the unit of new tasks, the IFC schema, and the ' +
    'calculation profile and options (as project.get shows them).',
  hints: PROJECT_REFUSED,
  policy: 'edit',
  params: {
    type: 'object',
    properties: {
      name: { type: 'string' },
      description: { type: 'string' },
      author: { type: 'string' },
      company: { type: 'string' },
      startDate: { type: 'string', description: 'YYYY-MM-DD or YYYY-MM-DDTHH:mm[:ss].' },
      endDate: { type: 'string', description: 'YYYY-MM-DD or YYYY-MM-DDTHH:mm[:ss]; "" clears.' },
      statusDate: {
        type: ['string', 'null'],
        description: 'DATA DATE: YYYY-MM-DD, or YYYY-MM-DDTHH:mm in an hour schedule; null or "" clears.',
      },
      progressMode: {
        type: ['string', 'null'],
        enum: ['RETAINED_LOGIC', 'PROGRESS_OVERRIDE', null],
        description: 'Out-of-sequence progress; null = RETAINED_LOGIC.',
      },
      defaultWorkRule: {
        type: ['string', 'null'],
        enum: [...WORK_RULES, null],
        description:
          'For tasks without own `workRule`; null = FIXED_DURATION_RATE. FIXED_WORK converts those tasks to ' +
          'hours (also after switching back).',
      },
      ...PROJECT_SETTINGS_SCHEMA,
    },
    additionalProperties: false,
  },
  async run(args, ctx) {
    const parsed = parseUpdateProject(args, ctx.app.store.getState().project);
    if (typeof parsed === 'string') return commandError(ctx, 'VALIDATION', parsed);
    const state = ctx.app.store.getState();
    if ('ifcSchema' in parsed.updates && (hasForeignContent(state.ifcSource) || sourceScanPending(state))) {
      return commandError(ctx, 'VALIDATION', 'This file carries a building model or data from another program: its IFC schema stays as it was read. Nothing was changed.');
    }
    if (ctx.by === 'person') return updateProjectAsPerson(ctx, parsed);
    const touched = parsed.touched;
    const { ifcSchema, ...updates } = parsed.updates;

    const statusDateTouched = touched.includes('statusDate');
    const before = ctx.app.store.getState();
    const projectEndBefore = statusDateTouched ? (before.cpmResult?.projectEnd ?? null) : null;
    const staleBefore = before.scheduleStale;

    const res = await runEdit(ctx, (): MutationOutcome => updateProjectCore(ctx, { ...parsed, updates }));
    if (res.ok && ifcSchema) recordingFor(ctx, () => ctx.app.store.getState().setIfcSchema(ifcSchema));
    const anchorsClamped =
      res.ok && res.data && typeof res.data === 'object' && 'anchorsClamped' in res.data
        ? (res.data as { anchorsClamped: number }).anchorsClamped
        : 0;
    const hourMeasureTaskIds =
      res.ok && res.data && typeof res.data === 'object' && 'hourMeasureTaskIds' in res.data
        ? (res.data as { hourMeasureTaskIds: string[] }).hourMeasureTaskIds
        : [];
    return enrichOk(res, () => {
      const state = ctx.app.store.getState();
      const p = state.project;
      const projectEnd = projectEndInfo(state).projectEnd;
      return {
        updated: touched,
        project: {
          name: p.name, startDate: p.startDate, endDate: p.endDate,
          statusDate: p.statusDate ?? null, progressMode: p.progressMode ?? null,
          defaultWorkRule: p.defaultWorkRule ?? null,
        },
        note: '`startDate` is the anchor for NEW tasks and does not shift the REST of the existing schedule. ' +
          'Exception (edit protection, not a Δ shift): with a LATER startDate, root tasks without ' +
          'predecessor/constraint that lie before the new date move along TO that date — see ' +
          '`anchorsClamped`. Use project.move to shift the WHOLE existing schedule (every anchor).',
        ...(anchorsClamped > 0 ? { anchorsClamped } : {}),
        ...(hourMeasureTaskIds.length > 0 ? { hourMeasureTaskIds } : {}),
        ...(statusDateTouched
          ? {
              statusDateEffect: {
                statusDate: p.statusDate ?? null,
                projectEndBefore,
                projectEndAfter: projectEnd,
                shifted: !!projectEndBefore && projectEndBefore !== projectEnd,
                staleBefore,
                note: STATUS_DATE_NOTE,
              },
            }
          : {}),
        projectEnd,
      };
    });
  },
};

function parseMoveProject(args: unknown): { newStartDate: string; shiftBaselines: boolean } | string {
  const a = args as { newStartDate: string; shiftBaselines?: boolean };
  if (!isProjectDateValue(a.newStartDate, 'day')) {
    return '`newStartDate` must be an existing ISO date (YYYY-MM-DD)';
  }
  return { newStartDate: a.newStartDate, shiftBaselines: a.shiftBaselines === true };
}

function moveProjectCore(ctx: CommandContext, p: { newStartDate: string; shiftBaselines: boolean }): MutationOutcome {
  const s0 = ctx.app.store.getState();
  const delta = computeMoveDelta(s0.project.startDate, p.newStartDate);
  if (!Number.isFinite(delta)) {
    throw new CommandError('VALIDATION', `cannot determine the shift from project start '${s0.project.startDate}'`);
  }
  if (delta === 0) {
    return { data: { moved: false, deltaDays: 0, taskCount: s0.tasks.length, reason: 'the project start is already this date' } };
  }
  const out = ctx.app.store.getState().moveProject(p.newStartDate, { shiftBaselines: p.shiftBaselines });
  if (!out.moved) throw new CommandError('VALIDATION', `shifting to '${p.newStartDate}' produced no change`);
  return { data: out };
}

const moveProject: Command = {
  id: 'project.move',
  readsSchedule: () => true,
  keywords: ['start later', 'push back', 'reschedule'],
  description:
    'Shift every date to start on `newStartDate`: tasks (incl. actuals, constraints, deadlines), `statusDate`, ' +
    '`endDate`, resource `availabilitySteps[].from`. Calendars and external link anchors stay, so the end can ' +
    'move by a different number of days. Baselines only with `shiftBaselines: true`.',
  policy: 'edit',
  params: {
    type: 'object',
    properties: {
      newStartDate: { type: 'string', description: 'YYYY-MM-DD.' },
      shiftBaselines: { type: 'boolean' },
    },
    required: ['newStartDate'],
    additionalProperties: false,
  },
  async run(args, ctx) {
    const parsed = parseMoveProject(args);
    if (typeof parsed === 'string') return commandError(ctx, 'VALIDATION', parsed);
    const { newStartDate, shiftBaselines } = parsed;

    const s0 = ctx.app.store.getState();
    const delta = computeMoveDelta(s0.project.startDate, newStartDate);
    if (!Number.isFinite(delta)) {
      return commandError(ctx, 'VALIDATION', `cannot determine the shift from project start '${s0.project.startDate}'`);
    }
    if (delta === 0) {
      return okDirect(
        ctx,
        { moved: false, deltaDays: 0, taskCount: s0.tasks.length, reason: 'the project start is already this date', projectEnd: projectEndInfo(s0).projectEnd },
        [],
      );
    }
    const projectEndBefore = s0.cpmResult?.projectEnd ?? '';

    const res = await runEdit(ctx, (): MutationOutcome => moveProjectCore(ctx, parsed));

    return enrichOk(res, () => {
      const out = (res as CommandOk).data as { moved: boolean; deltaDays: number; taskCount: number };
      const { projectEnd, cappedTaskIds } = projectEndInfo(ctx.app.store.getState());
      const endDeltaDays = safeDiffDays(projectEndBefore, projectEnd);
      return {
        ...out,
        newStartDate,
        shiftBaselines,
        projectEndBefore,
        projectEnd,
        endDeltaDays,
        ...(endDeltaDays !== out.deltaDays
          ? { note: `The finish moves ${endDeltaDays} calendar days while the start moves ${out.deltaDays} days — the calendar (holidays/construction holiday) intervenes.` }
          : {}),
        ...(cappedTaskIds ? { cappedTaskIds } : {}),
      };
    });
  },
};

const saveBaseline: Command = {
  id: 'baseline.save',
  keywords: ['snapshot', 'freeze', 'target', 'original plan'],
  description:
    'Save the current schedule as the new active baseline.',
  policy: 'edit',
  params: {
    type: 'object',
    properties: { name: { type: 'string' } },
    additionalProperties: false,
  },
  async run(args, ctx) {
    const a = args as { name?: string };

    const fresh = ctx.by === 'person' ? { recomputed: false } : ensureFreshSchedule(ctx.app);
    if ('error' in fresh && fresh.error) {
      return commandError(ctx, 'VALIDATION', `the schedule could not be recalculated before the baseline: ${fresh.error}`);
    }

    const name = a.name || `Baseline ${ctx.app.store.getState().baselines.length + 1}`;
    const res = await runEdit(ctx, (): MutationOutcome => {
      const id = ctx.app.store.getState().saveBaseline(name);
      return { data: { baselineId: id } };
    });

    return enrichOk(res, () => {
      const id = ((res as CommandOk).data as { baselineId: string }).baselineId;
      const state = ctx.app.store.getState();
      const bl = state.baselines.find((b) => b.id === id);
      return {
        baselineId: id,
        name,
        recomputed: fresh.recomputed,
        taskCount: bl?.tasks.length ?? 0,
        projectEnd: bl?.projectEnd ?? projectEndInfo(state).projectEnd,
      };
    });
  },
};

export const calendarAndProjectCommands: Command[] = [
  updateCalendar,
  replaceAllCalendars,
  manageAssignments,
  levelResources,
  clearLeveling,
  updateProject,
  moveProject,
  saveBaseline,
];
