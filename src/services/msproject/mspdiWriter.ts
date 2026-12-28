import type { CustomFieldDef } from '@/types/structure';
import { mspdiTextColumns } from './mspdiTextFields';
// Bron: MPXJ `MPPTaskField`, `WorkContour` en `MSPDIWriter` als referentie voor veld-id's, contourcodes en `<TimephasedData>` (LGPL-2.1, github.com/joniles/mpxj).
import { cachedCalendarEngine } from '@/engine/scheduler/engineCache';
import { Task, TaskConstraint } from '@/types/task';
import { minuteModelWriteView } from '@/services/ifc/minuteModelWrite';
import { isP6DialogDefaultLeveling } from '@/services/leveling/levelingInput';
import { effectiveSchedulingOptions, resolveConventions } from '@/engine/scheduler/conventions/registry';
import { Sequence, SequenceType } from '@/types/sequence';
import { Resource, ResourceAssignment, ResourceCurve } from '@/types/resource';
import { Project } from '@/types/project';
import { holidayEndDate, WorkCalendar } from '@/types/calendar';
import { Baseline, BaselineTask } from '@/types/baseline';
import type { CustomTaskType } from '@/types/taskType';
import { projectFileBase } from '@/utils/documents';
import {
  exportCalendarLayout, minutesToClock, minutesToIsoDuration, taskMinutesForWrite,
} from '@/services/subdayIo';
import { taskDurationUnit } from '@/engine/scheduler/duration';
import { effHoursPerDay } from '@/utils/taskDuration';
import { createBaselineOldDayCheck } from '@/engine/baselineOldDay';
import {
  encodeCustomTaskType, escapeXml, replaceInvalidXmlChars, literalCalendarsJson, OPS_DURATION_UNIT_NAME, OPS_LITERAL_CALENDARS_NAME, toXmlDateTime,
} from '@/services/xmlInterchange';
import {
  LagRecordCollector, OPS_DAY_MEASURE_DURATIONS_NAME, OPS_DAY_MEASURE_LAGS_NAME, OPS_EXACT_MINUTES_NAME,
  OPS_LAG_CALENDAR_NAME, dayMeasureMinutesPerDay, fieldRecordsJson, lagRecordKey, lagWorkMinutesPerDay, writeDays, writeMinutes,
  type LagRecord, type WrittenAmount,
} from '@/services/xmlDayMeasure';
import { mspdiCriticalSlackLimit } from '@/services/msproject/mspdiCriticalSlackLimit';
import { availabilityPeriodsOf } from '@/services/msproject/mspdiAvailability';
import { ELAPSED_MINUTES_PER_DAY, dayMeasureMinutes, dayMeasureRecord } from '@/services/ifc/dayMeasureIo';
import { isSummaryTask } from '@/utils/taskHierarchy';
import { effectiveWorkTimeBands, calendarForEngine } from '@/utils/effectiveWorkTime';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { resolveCalendar } from '@/engine/scheduler/resolveCalendar';
import { matchContoursToAssignments, MSPDI_WORKCONTOUR_CONTOURED } from '@/engine/contour/contourEngine';
import { type ContourDayExport, contourPeriodsToDayItems, countSplitTasksWithoutContour, minutesToMspdiValue } from '@/services/contourIo';
import {
  parseInstant, formatDate, isoDayOfWeek, MS_PER_DAY, MS_PER_MIN, parseDate, utcDayIndex,
} from '@/utils/dateUtils';
import { MAX_CALENDAR_EXCEPTIONS, MAX_HOLIDAY_RANGE_DAYS } from '@/services/calendarRecurrence';
import { flattenOrder, taskDepths } from '@/utils/wbs';
import { groupBy, invertRecord, ownValue } from '@/utils/collections';
import { computedStart, shownStart, shownFinish } from '@/utils/taskDates';
import { MSPDI_TASK_TYPE_CODE, mspFromWorkRule } from '@/engine/work/workRuleMapping';

export const OPS_DURATION_UNIT_FIELD_ID = '188744016';
export const OPS_DURATION_UNIT_LEGACY_FIELD_ID = '188743760';
export const OPS_DURATION_UNIT_FIELD_NAME = 'OPS_TaskDurationUnit';

export const OPS_MILESTONE_KIND_FIELD_ID = '188744015';
export const OPS_MILESTONE_KIND_FIELD_NAME = 'OPS_MilestoneKind';

export const OPS_CUSTOM_TASK_TYPE_FIELD_ID = '188743731';

export const OPS_DAY_MEASURE_DURATIONS_FIELD_ID = '188744014';
export const OPS_EXACT_MINUTES_FIELD_ID = '188744013';
export const OPS_DAY_MEASURE_LAGS_FIELD_ID = '188744012';
export const OPS_LAG_CALENDAR_FIELD_ID = '188744011';
export const OPS_LITERAL_CALENDARS_FIELD_ID = '188744010';

export const CURVE_TO_WORKCONTOUR: Record<ResourceCurve, number> = {
  UNIFORM: 0,
  BACK_LOADED: 1,
  FRONT_LOADED: 2,
  DOUBLE_PEAK: 3,
  EARLY_PEAK: 4,
  LATE_PEAK: 5,
  BELL: 6,
  TURTLE: 7,
};

export const WORKCONTOUR_TO_CURVE: Record<number, ResourceCurve> = invertRecord(CURVE_TO_WORKCONTOUR);

export const MSP_LINK_TYPE_CODE: Record<SequenceType, number> = {
  FINISH_FINISH: 0,
  FINISH_START: 1,
  START_FINISH: 2,
  START_START: 3,
};

function durationToISO8601(days: number, hoursPerDay: number): string {
  return minutesToIsoDuration(days * hoursPerDay * 60);
}

function pushOpsTaskField(lines: string[], indent: (level: number) => string, fieldId: string, value: string | undefined): void {
  if (value === undefined) return;
  lines.push(`${indent(3)}<ExtendedAttribute>`);
  lines.push(`${indent(4)}<FieldID>${fieldId}</FieldID>`);
  lines.push(`${indent(4)}<Value>${escapeXml(value).replace(/\r/g, '&#13;')}</Value>`);
  lines.push(`${indent(3)}</ExtendedAttribute>`);
}

function mspConstraintCode(c: TaskConstraint): { code: number; softLoss?: boolean } | undefined {
  switch (c.type) {
    case 'ASAP': return undefined;
    case 'ALAP': return { code: 1 };
    case 'SNET': return { code: 4 };
    case 'SNLT': return { code: 5 };
    case 'FNET': return { code: 6 };
    case 'FNLT': return { code: 7 };
    case 'MSO': return c.hard ? { code: 2 } : { code: 4, softLoss: true };
    case 'MFO': return c.hard ? { code: 3 } : { code: 6, softLoss: true };
  }
}

function lagFields(seq: Sequence, minutesPerLagDay: number): { linkLag: number; lagFormat: number; record?: LagRecord } {
  const elapsed = seq.lagUnit === 'ELAPSEDTIME';
  if (typeof seq.lagPercent === 'number' && Number.isFinite(seq.lagPercent)) {
    return { linkLag: Math.round(seq.lagPercent * 10), lagFormat: elapsed ? 20 : 19 };
  }
  if (typeof seq.lagMinutes === 'number' && Number.isFinite(seq.lagMinutes)) {
    return { linkLag: Math.round(seq.lagMinutes * 10), lagFormat: elapsed ? 6 : 7 };
  }
  const days = Number.isFinite(seq.lagDays) ? seq.lagDays : 0;
  if (elapsed) {
    return { linkLag: Math.round(days * ELAPSED_MINUTES_PER_DAY * 10), lagFormat: 8 };
  }
  const record = dayMeasureRecord(days, minutesPerLagDay);
  return { linkLag: record[1] * 10, lagFormat: 7, ...(days !== 0 ? { record } : {}) };
}

function dateTimeXmlText(iso: string): string {
  return escapeXml(toXmlDateTime(iso));
}

interface DatedWorkException {
  name: string;
  firstDay: number;
  lastDay: number;
  bands: { start: number; end: number }[];
}

const MIN_PER_DAY = MS_PER_DAY / MS_PER_MIN;

function dayIndexOf(date: string): number {
  return utcDayIndex(Date.parse(date));
}

export function datedWorkExceptions(cal: WorkCalendar): { exceptions: DatedWorkException[]; lost: boolean } {
  const rules = cal.boundedWorkingTimes ?? [];
  if (rules.length === 0) return { exceptions: [], lost: false };
  let lost = rules.some(rule => !rule.startDate || !rule.endDate);
  const exceptionDays = new Set<number>();
  for (const exc of cal.workingExceptions ?? []) {
    const first = utcDayIndex(parseDate(exc.startDate).getTime());
    const last = utcDayIndex(parseDate(exc.endDate).getTime());
    for (let day = first; day <= last; day++) exceptionDays.add(day);
  }
  const engine = new CalendarEngine(cal);
  const nameByDay = new Map<number, string>();
  for (const rule of rules) {
    if (!rule.startDate || !rule.endDate || (rule.bands && rule.bands.length === 0)) continue;
    const weekdays = rule.weekdays ?? [1, 2, 3, 4, 5, 6, 7];
    for (let day = dayIndexOf(rule.startDate); day <= dayIndexOf(rule.endDate); day++) {
      const date = new Date(day * MS_PER_DAY);
      if (nameByDay.has(day) || !weekdays.includes(isoDayOfWeek(date))) continue;
      if (exceptionDays.has(day) || engine.isHoliday(formatDate(date))) continue;
      nameByDay.set(day, rule.name);
    }
  }
  const exceptions: DatedWorkException[] = [];
  for (const day of [...nameByDay.keys()].sort((a, b) => a - b)) {
    const name = nameByDay.get(day)!;
    const bands = engine.workBandsOfDay(new Date(day * MS_PER_DAY)).map(band => {
      if (band.end <= MIN_PER_DAY || band.end - MIN_PER_DAY <= band.start) return band;
      lost = true;
      return { start: band.start, end: MIN_PER_DAY };
    });
    const previous = exceptions[exceptions.length - 1];
    if (previous && previous.lastDay === day - 1 && previous.name === name
      && day - previous.firstDay < MAX_HOLIDAY_RANGE_DAYS
      && JSON.stringify(previous.bands) === JSON.stringify(bands)) {
      previous.lastDay = day;
    } else {
      exceptions.push({ name, firstDay: day, lastDay: day, bands });
    }
  }
  const total = exceptions.length + cal.holidays.length + (cal.workingExceptions?.length ?? 0);
  if (total > MAX_CALENDAR_EXCEPTIONS) return { exceptions: [], lost: true };
  return { exceptions, lost };
}

function writeWorkingTimes(
  lines: string[],
  indent: (level: number) => string,
  level: number,
  bands: readonly { start: number; end: number }[],
): void {
  lines.push(`${indent(level)}<WorkingTimes>`);
  for (const b of bands) {
    lines.push(`${indent(level + 1)}<WorkingTime>`);
    lines.push(`${indent(level + 2)}<FromTime>${minutesToClock(b.start)}</FromTime>`);
    lines.push(`${indent(level + 2)}<ToTime>${minutesToClock(b.end)}</ToTime>`);
    lines.push(`${indent(level + 1)}</WorkingTime>`);
  }
  lines.push(`${indent(level)}</WorkingTimes>`);
}

function writeCalendarBlock(
  lines: string[],
  indent: (level: number) => string,
  cal: WorkCalendar,
  uid: number,
  isBaseCalendar: boolean,
): boolean {
  lines.push(`${indent(2)}<Calendar>`);
  lines.push(`${indent(3)}<UID>${uid}</UID>`);
  lines.push(`${indent(3)}<Name>${escapeXml(cal.name)}</Name>`);
  lines.push(`${indent(3)}<IsBaseCalendar>${isBaseCalendar ? 1 : 0}</IsBaseCalendar>`);
  lines.push(`${indent(3)}<WeekDays>`);

  for (let day = 1; day <= 7; day++) {
    const isWorkDay = cal.workDays.includes(day);
    const mspDay = day === 7 ? 1 : day + 1;

    const workTime = cal.workTime ?? effectiveWorkTimeBands(cal);
    const hourBands = workTime ? (workTime.byWeekday[day as 1] ?? []) : null;
    const dayWorking = hourBands ? hourBands.length > 0 : isWorkDay;
    lines.push(`${indent(4)}<WeekDay>`);
    lines.push(`${indent(5)}<DayType>${mspDay}</DayType>`);
    lines.push(`${indent(5)}<DayWorking>${dayWorking ? 1 : 0}</DayWorking>`);
    if (hourBands) {
      if (hourBands.length > 0) {
        lines.push(`${indent(5)}<WorkingTimes>`);
        for (const b of hourBands) {
          lines.push(`${indent(6)}<WorkingTime>`);
          lines.push(`${indent(7)}<FromTime>${minutesToClock(b.start)}</FromTime>`);
          lines.push(`${indent(7)}<ToTime>${minutesToClock(b.end)}</ToTime>`);
          lines.push(`${indent(6)}</WorkingTime>`);
        }
        lines.push(`${indent(5)}</WorkingTimes>`);
      }
    } else if (isWorkDay) {
      lines.push(`${indent(5)}<WorkingTimes>`);
      lines.push(`${indent(6)}<WorkingTime>`);
      lines.push(`${indent(7)}<FromTime>${minutesToClock(Math.round(cal.workStartHour * 60))}</FromTime>`);
      lines.push(`${indent(7)}<ToTime>${minutesToClock(Math.round(cal.workEndHour * 60))}</ToTime>`);
      lines.push(`${indent(6)}</WorkingTime>`);
      lines.push(`${indent(5)}</WorkingTimes>`);
    }
    lines.push(`${indent(4)}</WeekDay>`);
  }

  lines.push(`${indent(3)}</WeekDays>`);

  const workingExceptions = cal.workingExceptions ?? [];
  const { exceptions: dated, lost } = datedWorkExceptions(cal);
  if (cal.holidays.length > 0 || workingExceptions.length > 0 || dated.length > 0) {
    lines.push(`${indent(3)}<Exceptions>`);
    for (const h of cal.holidays) {
      lines.push(`${indent(4)}<Exception>`);
      lines.push(`${indent(5)}<EnteredByOccurrences>0</EnteredByOccurrences>`);
      lines.push(`${indent(5)}<TimePeriod>`);
      lines.push(`${indent(6)}<FromDate>${dateTimeXmlText(h.startDate)}</FromDate>`);
      lines.push(`${indent(6)}<ToDate>${dateTimeXmlText(holidayEndDate(h))}</ToDate>`);
      lines.push(`${indent(5)}</TimePeriod>`);
      lines.push(`${indent(5)}<Name>${escapeXml(h.name)}</Name>`);
      lines.push(`${indent(5)}<Type>1</Type>`);
      lines.push(`${indent(5)}<DayWorking>0</DayWorking>`);
      lines.push(`${indent(4)}</Exception>`);
    }
    for (const we of workingExceptions) {
      lines.push(`${indent(4)}<Exception>`);
      lines.push(`${indent(5)}<EnteredByOccurrences>0</EnteredByOccurrences>`);
      lines.push(`${indent(5)}<TimePeriod>`);
      lines.push(`${indent(6)}<FromDate>${dateTimeXmlText(we.startDate)}</FromDate>`);
      lines.push(`${indent(6)}<ToDate>${dateTimeXmlText(we.endDate)}</ToDate>`);
      lines.push(`${indent(5)}</TimePeriod>`);
      lines.push(`${indent(5)}<Name>${escapeXml(we.name)}</Name>`);
      lines.push(`${indent(5)}<Type>1</Type>`);
      lines.push(`${indent(5)}<DayWorking>1</DayWorking>`);
      if (we.bands && we.bands.length > 0) writeWorkingTimes(lines, indent, 5, we.bands);
      lines.push(`${indent(4)}</Exception>`);
    }
    for (const exc of dated) {
      lines.push(`${indent(4)}<Exception>`);
      lines.push(`${indent(5)}<EnteredByOccurrences>0</EnteredByOccurrences>`);
      lines.push(`${indent(5)}<TimePeriod>`);
      lines.push(`${indent(6)}<FromDate>${dateTimeXmlText(formatDate(new Date(exc.firstDay * MS_PER_DAY)))}</FromDate>`);
      lines.push(`${indent(6)}<ToDate>${dateTimeXmlText(formatDate(new Date(exc.lastDay * MS_PER_DAY)))}</ToDate>`);
      lines.push(`${indent(5)}</TimePeriod>`);
      lines.push(`${indent(5)}<Name>${escapeXml(exc.name)}</Name>`);
      lines.push(`${indent(5)}<Type>1</Type>`);
      lines.push(`${indent(5)}<DayWorking>1</DayWorking>`);
      writeWorkingTimes(lines, indent, 5, exc.bands);
      lines.push(`${indent(4)}</Exception>`);
    }
    lines.push(`${indent(3)}</Exceptions>`);
  }

  lines.push(`${indent(2)}</Calendar>`);
  return lost;
}

function timephasedSeconds(items: ContourDayExport['items']): number[] {
  if (!items.length) return [];
  const budget = () => ({ seconds: 0, periods: 0, elapsed: 0, written: 0 });
  const work = { actual: budget(), remaining: budget() };
  for (const item of items) {
    if (item.workMinutes <= 0) continue;
    work[item.kind].seconds += item.workMinutes * 60;
    work[item.kind].periods++;
  }
  return items.map(({ kind, workMinutes }) => {
    if (workMinutes <= 0) return 0;
    const row = work[kind];
    const total = Math.round(row.seconds);
    const minimum = total - row.written >= row.periods ? 1 : 0;
    row.elapsed += workMinutes * 60;
    row.periods--;
    const requested = Math.round(row.elapsed) - row.written;
    const available = total - row.written - minimum * row.periods;
    const seconds = Math.max(minimum, Math.min(available, requested));
    row.written += seconds;
    return seconds;
  });
}

export function writeMSPDI(...args: Parameters<typeof writeMSPDIWithReport>): string {
  return writeMSPDIWithReport(...args).xml;
}

export function writeMSPDIWithReport(
  project: Project,
  calendar: WorkCalendar,
  tasks: Task[],
  sequences: Sequence[],
  resources: Resource[],
  assignments: ResourceAssignment[],
  resourceCalendars: WorkCalendar[] = [],
  baselines: Baseline[] = [],
  activeBaselineId: string | null = null,
  customTaskTypes: readonly CustomTaskType[] = [],
  customFieldDefs: readonly CustomFieldDef[] = [],
): { xml: string; invalidXmlChars: number; datedWorkTimesLost: number; contourWorkLost: number } {
  const costIds = new Set(resources.filter(r => r.type === 'COST').map(r => r.id));
  if (costIds.size > 0) {
    resources = resources.filter(r => !costIds.has(r.id));
    assignments = assignments.filter(a => !costIds.has(a.resourceId));
  }
  const writeView = minuteModelWriteView({ tasks, calendar, resourceCalendars, baselines },
    { literalAutomaticMilestones: true, realTimes: true });
  tasks = writeView.tasks;
  baselines = writeView.baselines;
  const lines: string[] = [];
  const indent = (level: number) => '  '.repeat(level);

  tasks = [...flattenOrder(tasks)];
  const depthById = taskDepths(tasks);

  const extLinkCount = tasks.reduce((n, t) => n + (t.externalLinks?.length ?? 0), 0);
  if (extLinkCount > 0) {
    console.warn(`MSPDI-export: ${extLinkCount} externe (cross-project) dependency(s) weggelaten — niet uitdrukbaar in MSPDI (§6).`);
  }

  const softLossCount = tasks.filter(t =>
    t.constraint && !t.constraint.hard && (t.constraint.type === 'MSO' || t.constraint.type === 'MFO')).length;
  if (softLossCount > 0) {
    console.warn(`MSPDI-export: ${softLossCount} soft Start On/Finish On-constraint(s) gedegradeerd naar SNET/FNET — MSPDI-code 2/3 is HARD (Must), backward-bovengrens gaat verloren (§6).`);
  }
  const secondaryCount = tasks.filter(t => t.constraint2).length;
  if (secondaryCount > 0) {
    console.warn(`MSPDI-export: ${secondaryCount} secundaire constraint(s) weggelaten — MSPDI kent maar één ConstraintType-element (§6).`);
  }
  const hammockCount = tasks.filter(t => t.isHammock).length;
  if (hammockCount > 0) {
    console.warn(`MSPDI-export: ${hammockCount} hammock/LOE-taak/-taken geëxporteerd als gewone taak met berekende datums — MSPDI kent geen native LOE (§6).`);
  }

  const noteCount = tasks.reduce((n, t) => n + (t.notes?.length ?? 0), 0);
  if (noteCount > 0) {
    console.warn(`MSPDI-export: ${noteCount} taak-aantekening(en) weggelaten — MSPDI's native <Notes>-element is bewust niet gebruikt (lossy voor de checklist-vorm, §6).`);
  }

  const levelingPrecisionCount = tasks.filter(t => t.levelingDelayMinutes != null).length;
  if (levelingPrecisionCount > 0) {
    console.warn(`MSPDI-export: ${levelingPrecisionCount} taak/taken met sub-dag-nivelleervertraging (levelingDelayMinutes) geëxporteerd zonder native <LevelingDelay>/<LevelingDelayFormat> — MSPDI-lezer kent die elementen nog niet (§6).`);
  }
  const splitWithoutContour = countSplitTasksWithoutContour(tasks);
  if (splitWithoutContour > 0) {
    console.warn(`MSPDI-export: ${splitWithoutContour} onderbroken taak/taken zonder urenverdeling geëxporteerd ZONDER hun onderbrekingen (gebruikers-, nivelleer- of importsplits) — alleen een contour wordt als <TimephasedData> geschreven (§6; de gebruiker krijgt een melding via exportAs).`);
  }
  const resumeStopCount = tasks.filter(t => t.time.resume || t.time.stop).length;
  if (resumeStopCount > 0) {
    console.warn(`MSPDI-export: ${resumeStopCount} taak/taken met resume/stop (uit-volgorde-hervatting) geëxporteerd zonder native <Resume>/<Stop> — MSPDI-lezer kent die elementen nog niet (§6).`);
  }

  const activeBaseline = baselines.find(b => b.id === activeBaselineId) ?? null;
  const baselineByTask = new Map<string, BaselineTask>(
    (activeBaseline?.tasks ?? []).map(bt => [bt.taskId, bt]),
  );

  lines.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>');
  lines.push('<Project xmlns="http://schemas.microsoft.com/project">');

  const exportName = projectFileBase(project.name);
  lines.push(`${indent(1)}<Name>${escapeXml(exportName)}</Name>`);
  lines.push(`${indent(1)}<Title>${escapeXml(exportName)}</Title>`);
  lines.push(`${indent(1)}<Author>${escapeXml(project.author)}</Author>`);
  lines.push(`${indent(1)}<Company>${escapeXml(project.company)}</Company>`);
  lines.push(`${indent(1)}<CreationDate>${dateTimeXmlText(project.createdAt.substring(0, 10))}</CreationDate>`);
  lines.push(`${indent(1)}<StartDate>${dateTimeXmlText(project.startDate)}</StartDate>`);
  if (project.endDate) {
    lines.push(`${indent(1)}<FinishDate>${dateTimeXmlText(project.endDate)}</FinishDate>`);
  }
  if (project.statusDate) {
    lines.push(`${indent(1)}<StatusDate>${dateTimeXmlText(project.statusDate)}</StatusDate>`);
  }
  lines.push(`${indent(1)}<ScheduleFromStart>1</ScheduleFromStart>`);
  lines.push(`${indent(1)}<CalendarUID>1</CalendarUID>`);
  lines.push(`${indent(1)}<MinutesPerDay>${calendar.hoursPerDay * 60}</MinutesPerDay>`);
  lines.push(`${indent(1)}<MinutesPerWeek>${calendar.hoursPerDay * calendar.workDays.length * 60}</MinutesPerWeek>`);
  lines.push(`${indent(1)}<DaysPerMonth>20</DaysPerMonth>`);

  lines.push(`${indent(1)}<ExtendedAttributes>`);
  lines.push(`${indent(2)}<ExtendedAttribute>`);
  lines.push(`${indent(3)}<FieldID>${OPS_DURATION_UNIT_FIELD_ID}</FieldID>`);
  lines.push(`${indent(3)}<FieldName>${OPS_DURATION_UNIT_NAME}</FieldName>`);
  lines.push(`${indent(3)}<Alias>${OPS_DURATION_UNIT_NAME}</Alias>`);
  lines.push(`${indent(2)}</ExtendedAttribute>`);
  lines.push(`${indent(2)}<ExtendedAttribute>`);
  lines.push(`${indent(3)}<FieldID>${OPS_MILESTONE_KIND_FIELD_ID}</FieldID>`);
  lines.push(`${indent(3)}<FieldName>${OPS_MILESTONE_KIND_FIELD_NAME}</FieldName>`);
  lines.push(`${indent(3)}<Alias>${OPS_MILESTONE_KIND_FIELD_NAME}</Alias>`);
  lines.push(`${indent(2)}</ExtendedAttribute>`);
  for (const [fieldId, name] of [
    [OPS_DAY_MEASURE_DURATIONS_FIELD_ID, OPS_DAY_MEASURE_DURATIONS_NAME],
    [OPS_EXACT_MINUTES_FIELD_ID, OPS_EXACT_MINUTES_NAME],
    [OPS_DAY_MEASURE_LAGS_FIELD_ID, OPS_DAY_MEASURE_LAGS_NAME],
  ] as const) {
    lines.push(`${indent(2)}<ExtendedAttribute>`);
    lines.push(`${indent(3)}<FieldID>${fieldId}</FieldID>`);
    lines.push(`${indent(3)}<FieldName>${name}</FieldName>`);
    lines.push(`${indent(3)}<Alias>${name}</Alias>`);
    lines.push(`${indent(2)}</ExtendedAttribute>`);
  }
  lines.push(`${indent(2)}<ExtendedAttribute>`);
  lines.push(`${indent(3)}<FieldID>${OPS_LITERAL_CALENDARS_FIELD_ID}</FieldID>`);
  lines.push(`${indent(3)}<FieldName>${OPS_LITERAL_CALENDARS_NAME}</FieldName>`);
  lines.push(`${indent(3)}<Alias>${OPS_LITERAL_CALENDARS_NAME}</Alias>`);
  lines.push(`${indent(2)}</ExtendedAttribute>`);
  const lagCalendarOption = project.schedulingOptions?.lagCalendar;
  if (lagCalendarOption) {
    lines.push(`${indent(2)}<ExtendedAttribute>`);
    lines.push(`${indent(3)}<FieldID>${OPS_LAG_CALENDAR_FIELD_ID}</FieldID>`);
    lines.push(`${indent(3)}<FieldName>${OPS_LAG_CALENDAR_NAME}</FieldName>`);
    lines.push(`${indent(3)}<Alias>${OPS_LAG_CALENDAR_NAME}</Alias>`);
    lines.push(`${indent(2)}</ExtendedAttribute>`);
  }
  const textColumns = mspdiTextColumns(customFieldDefs);
  for (const { fieldId, fieldName, def } of textColumns) {
    lines.push(`${indent(2)}<ExtendedAttribute>`);
    lines.push(`${indent(3)}<FieldID>${fieldId}</FieldID>`);
    lines.push(`${indent(3)}<FieldName>${fieldName}</FieldName>`);
    lines.push(`${indent(3)}<Alias>${escapeXml(def.name)}</Alias>`);
    lines.push(`${indent(2)}</ExtendedAttribute>`);
  }
  lines.push(`${indent(1)}</ExtendedAttributes>`);

  const so = project.schedulingOptions;
  const lost: string[] = [];
  if (so) {
    const cd = so.criticalDefinition;
    const slackLimit = mspdiCriticalSlackLimit(cd);
    if (slackLimit !== undefined) {
      lines.push(`${indent(1)}<CriticalSlackLimit>${slackLimit}</CriticalSlackLimit>`);
    } else if (cd) {
      console.warn(`MSPDI-export: kritiek-definitie (${cd.mode}${cd.threshold != null ? `, drempel ${cd.threshold}` : ''}${cd.thresholdHours != null ? `, drempel ${cd.thresholdHours} u` : ''}) niet uitdrukbaar als CriticalSlackLimit — weggelaten (§6).`);
    }
    if (so.lagCalendar && so.lagCalendar !== 'predecessor') lost.push('lagCalendar');
    if (so.totalFloatMode) lost.push('totalFloatMode');
    if (so.makeOpenEndedCritical) lost.push('makeOpenEndedCritical');
    if (so.nearCriticalThreshold != null) lost.push('nearCriticalThreshold');
    if (so.floatPaths?.enabled) lost.push('floatPaths');
    if (so.startToStartLagFrom === 'actualStart') lost.push('startToStartLagFrom');
    if (so.leveling && !isP6DialogDefaultLeveling(so.leveling)) lost.push('leveling');
  }
  const conventions = resolveConventions(project.schedulingProfile);
  if (conventions.resumeFromActualElapsed) lost.push('resumeFromActualElapsed');
  if (conventions.unstartedIgnoresStatusDate) lost.push('unstartedIgnoresStatusDate');
  if (lost.length > 0) {
    console.warn(`MSPDI-export: scheduling-opties ${lost.join('/')} niet native uitdrukbaar — weggelaten, alleen via IFC OPS_SchedulingOptions (§6).`);
  }

  const {
    libraryCalendars, calendarNumber: calUidMap, effCalByTask,
  } = exportCalendarLayout(tasks, calendar, resourceCalendars);

  lines.push(`${indent(1)}<Calendars>`);
  let datedWorkTimesLost = writeCalendarBlock(lines, indent, calendar, 1, true) ? 1 : 0;
  let contourWorkLost = 0;
  for (const cal of libraryCalendars) {
    if (writeCalendarBlock(lines, indent, cal, calUidMap.get(cal.id)!, false)) datedWorkTimesLost++;
  }
  lines.push(`${indent(1)}</Calendars>`);

  const oldDayBaseline = createBaselineOldDayCheck(calendar, resourceCalendars);

  const taskUidMap = new Map<string, number>();
  for (let i = 0; i < tasks.length; i++) {
    taskUidMap.set(tasks[i].id, i + 1);
  }

  const lagCalendar = project.schedulingOptions?.lagCalendar;
  const predecessorsByTask = groupBy(sequences, seq => seq.successorId);
  const linkFields = new Map<string, ReturnType<typeof lagFields>>();
  const lagRecords = new LagRecordCollector();
  for (const seq of sequences) {
    const predUid = taskUidMap.get(seq.predecessorId);
    if (predUid === undefined || !taskUidMap.has(seq.successorId)) continue;
    const fields = lagFields(seq, lagWorkMinutesPerDay(seq, lagCalendar, calendar, effCalByTask));
    linkFields.set(seq.id, fields);
    lagRecords.add(seq.successorId, lagRecordKey(predUid, seq.type), fields.record);
  }

  lines.push(`${indent(1)}<Tasks>`);

  lines.push(`${indent(2)}<Task>`);
  lines.push(`${indent(3)}<UID>0</UID>`);
  lines.push(`${indent(3)}<ID>0</ID>`);
  lines.push(`${indent(3)}<Name>${escapeXml(exportName)}</Name>`);
  lines.push(`${indent(3)}<OutlineLevel>0</OutlineLevel>`);
  lines.push(`${indent(3)}<Summary>1</Summary>`);
  pushOpsTaskField(lines, indent, OPS_LAG_CALENDAR_FIELD_ID, lagCalendarOption);
  pushOpsTaskField(lines, indent, OPS_LITERAL_CALENDARS_FIELD_ID, literalCalendarsJson(
    [...writeView.literalCalendarIds].flatMap(id => calUidMap.get(id) ?? [])));
  lines.push(`${indent(2)}</Task>`);

  for (let i = 0; i < tasks.length; i++) {
    const task = tasks[i];
    const uid = i + 1;
    const isSummary = isSummaryTask(task);
    const isMilestone = !isSummary && (task.isMilestone || task.time.scheduleDuration === 0);

    const effCal = effCalByTask.get(task.id) ?? calendar;
    const workHpd = effHoursPerDay(effCal);
    const dayMinutesPerDay = dayMeasureMinutesPerDay(effCal, task.time.durationType === 'ELAPSEDTIME');
    const isHourTask = taskDurationUnit(task) === 'hours';
    const writtenDuration: WrittenAmount = isHourTask
      ? writeMinutes(taskMinutesForWrite(task, workHpd))
      : writeDays(task.time.scheduleDuration, dayMinutesPerDay);
    const durationTag = minutesToIsoDuration(writtenDuration.minutes);
    const writtenRemaining: WrittenAmount | undefined = isHourTask && task.time.remainingMinutes != null
      ? writeMinutes(task.time.remainingMinutes)
      : task.time.remainingTime == null ? undefined
      : isHourTask ? { minutes: dayMeasureMinutes(task.time.remainingTime, workHpd * 60) }
      : writeDays(task.time.remainingTime, dayMinutesPerDay);
    const durationRecords = fieldRecordsJson({ Duration: writtenDuration.record, RemainingDuration: writtenRemaining?.record });
    const durationFormat = isHourTask
      ? (task.time.durationType === 'ELAPSEDTIME' ? 6 : 5)
      : (task.time.durationType === 'ELAPSEDTIME' ? 8 : 7);

    lines.push(`${indent(2)}<Task>`);
    lines.push(`${indent(3)}<UID>${uid}</UID>`);
    lines.push(`${indent(3)}<ID>${uid}</ID>`);
    lines.push(`${indent(3)}<Name>${escapeXml(task.name)}</Name>`);
    if (task.manuallyScheduled) lines.push(`${indent(3)}<Manual>1</Manual>`);
    const mspType = task.workRule
      ? mspFromWorkRule(task.workRule, task.mspTaskType ? (task.effortDriven ?? false) : undefined)
      : task.mspTaskType ? { type: task.mspTaskType, effortDriven: task.effortDriven ?? false } : undefined;
    if (mspType && !isSummary) {
      lines.push(`${indent(3)}<Type>${MSPDI_TASK_TYPE_CODE[mspType.type]}</Type>`);
    }
    lines.push(`${indent(3)}<Duration>${durationTag}</Duration>`);
    lines.push(`${indent(3)}<DurationFormat>${durationFormat}</DurationFormat>`);
    if (mspType && !isSummary) {
      lines.push(`${indent(3)}<EffortDriven>${mspType.effortDriven ? 1 : 0}</EffortDriven>`);
    }
    lines.push(`${indent(3)}<Start>${dateTimeXmlText(shownStart(task))}</Start>`);
    lines.push(`${indent(3)}<Finish>${dateTimeXmlText(shownFinish(task))}</Finish>`);
    if (task.manuallyScheduled) {
      lines.push(`${indent(3)}<ManualStart>${dateTimeXmlText(task.time.scheduleStart)}</ManualStart>`);
      lines.push(`${indent(3)}<ManualFinish>${dateTimeXmlText(task.time.scheduleFinish)}</ManualFinish>`);
    }
    lines.push(`${indent(3)}<WBS>${escapeXml(task.wbsCode)}</WBS>`);
    lines.push(`${indent(3)}<OutlineLevel>${depthById.get(task.id) ?? 1}</OutlineLevel>`);
    lines.push(`${indent(3)}<Summary>${isSummary ? 1 : 0}</Summary>`);
    lines.push(`${indent(3)}<Milestone>${isMilestone ? 1 : 0}</Milestone>`);
    lines.push(`${indent(3)}<PercentComplete>${Math.round((task.time.completion ?? 0) * 100)}</PercentComplete>`);
    if (task.time.actualStart) {
      lines.push(`${indent(3)}<ActualStart>${dateTimeXmlText(task.time.actualStart)}</ActualStart>`);
    }
    if (task.time.actualFinish) {
      lines.push(`${indent(3)}<ActualFinish>${dateTimeXmlText(task.time.actualFinish)}</ActualFinish>`);
    }
    if (writtenRemaining) {
      lines.push(`${indent(3)}<RemainingDuration>${minutesToIsoDuration(writtenRemaining.minutes)}</RemainingDuration>`);
    }
    lines.push(`${indent(3)}<Priority>${Number.isFinite(task.priority) ? task.priority : 500}</Priority>`);
    for (const { def, fieldId } of textColumns) {
      const text = ownValue(task.customFields, def.id);
      if (typeof text === 'string') pushOpsTaskField(lines, indent, fieldId, text);
    }
    if (task.customTaskTypeId) {
      const value = encodeCustomTaskType(task.customTaskTypeId, customTaskTypes);
      lines.push(`${indent(3)}<ExtendedAttribute><FieldID>${OPS_CUSTOM_TASK_TYPE_FIELD_ID}</FieldID><Value>${escapeXml(value)}</Value></ExtendedAttribute>`);
    }
    if (task.constraint) {
      const mapped = mspConstraintCode(task.constraint);
      if (mapped) {
        lines.push(`${indent(3)}<ConstraintType>${mapped.code}</ConstraintType>`);
        if (mapped.code !== 1 && task.constraint.date) {
          lines.push(`${indent(3)}<ConstraintDate>${dateTimeXmlText(task.constraint.date)}</ConstraintDate>`);
        }
      }
    }
    if (task.deadline) {
      lines.push(`${indent(3)}<Deadline>${dateTimeXmlText(task.deadline)}</Deadline>`);
    }
    const taskCalUid = (task.calendarId && calUidMap.get(task.calendarId)) || 1;
    lines.push(`${indent(3)}<CalendarUID>${taskCalUid}</CalendarUID>`);
    lines.push(`${indent(3)}<ExtendedAttribute>`);
    lines.push(`${indent(4)}<FieldID>${OPS_DURATION_UNIT_FIELD_ID}</FieldID>`);
    lines.push(`${indent(4)}<Value>${isHourTask ? 'hours' : 'days'}</Value>`);
    lines.push(`${indent(3)}</ExtendedAttribute>`);
    pushOpsTaskField(lines, indent, isHourTask ? OPS_EXACT_MINUTES_FIELD_ID : OPS_DAY_MEASURE_DURATIONS_FIELD_ID, durationRecords);
    pushOpsTaskField(lines, indent, OPS_DAY_MEASURE_LAGS_FIELD_ID, lagRecords.json(task.id));
    if (isMilestone) {
      const kind = task.isMilestone && (task.milestoneKind === 'START' || task.milestoneKind === 'FINISH')
        ? task.milestoneKind : 'AUTO';
      lines.push(`${indent(3)}<ExtendedAttribute>`);
      lines.push(`${indent(4)}<FieldID>${OPS_MILESTONE_KIND_FIELD_ID}</FieldID>`);
      lines.push(`${indent(4)}<Value>${kind}</Value>`);
      lines.push(`${indent(3)}</ExtendedAttribute>`);
    }
    if (task.description) {
      lines.push(`${indent(3)}<Notes>${escapeXml(task.description)}</Notes>`);
    }
    const bt = baselineByTask.get(task.id);
    if (bt) {
      lines.push(`${indent(3)}<Baseline>`);
      lines.push(`${indent(4)}<Number>0</Number>`);
      lines.push(`${indent(4)}<Start>${dateTimeXmlText(bt.start)}</Start>`);
      lines.push(`${indent(4)}<Finish>${dateTimeXmlText(bt.finish)}</Finish>`);
      const baselineHpd = !isHourTask ? dayMinutesPerDay / 60
        : oldDayBaseline(task, bt) ? effCal.hoursPerDay : workHpd;
      lines.push(`${indent(4)}<Duration>${durationToISO8601(bt.duration, baselineHpd)}</Duration>`);
      lines.push(`${indent(3)}</Baseline>`);
    }

    for (const seq of predecessorsByTask.get(task.id) ?? []) {
      const predUid = taskUidMap.get(seq.predecessorId);
      const fields = linkFields.get(seq.id);
      if (predUid === undefined || !fields) continue;
      const { linkLag, lagFormat } = fields;
      lines.push(`${indent(3)}<PredecessorLink>`);
      lines.push(`${indent(4)}<PredecessorUID>${predUid}</PredecessorUID>`);
      lines.push(`${indent(4)}<Type>${MSP_LINK_TYPE_CODE[seq.type]}</Type>`);
      lines.push(`${indent(4)}<LinkLag>${linkLag}</LinkLag>`);
      lines.push(`${indent(4)}<LagFormat>${lagFormat}</LagFormat>`);
      lines.push(`${indent(3)}</PredecessorLink>`);
    }

    lines.push(`${indent(2)}</Task>`);
  }

  lines.push(`${indent(1)}</Tasks>`);

  const resUidMap = new Map<string, number>();
  let nextResUid = 1;
  for (const res of resources) {
    resUidMap.set(res.id, nextResUid++);
  }

  lines.push(`${indent(1)}<Resources>`);
  for (const res of resources) {
    const uid = resUidMap.get(res.id)!;
    const calUid = (res.calendarId && calUidMap.get(res.calendarId)) || 1;
    lines.push(`${indent(2)}<Resource>`);
    lines.push(`${indent(3)}<UID>${uid}</UID>`);
    lines.push(`${indent(3)}<Name>${escapeXml(res.name)}</Name>`);
    lines.push(`${indent(3)}<Type>${res.type === 'MATERIAL' ? 0 : 1}</Type>`);
    lines.push(`${indent(3)}<MaxUnits>${res.maxUnits}</MaxUnits>`);
    if (res.type === 'MATERIAL' && res.unitOfMeasure) {
      lines.push(`${indent(3)}<MaterialLabel>${escapeXml(res.unitOfMeasure)}</MaterialLabel>`);
    }
    lines.push(`${indent(3)}<CalendarUID>${calUid}</CalendarUID>`);
    if (res.costPerHour !== undefined) {
      lines.push(`${indent(3)}<StandardRate>${res.costPerHour}</StandardRate>`);
    }
    const periods = availabilityPeriodsOf(res);
    if (periods.length > 0) {
      lines.push(`${indent(3)}<AvailabilityPeriods>`);
      for (const period of periods) {
        lines.push(`${indent(4)}<AvailabilityPeriod>`);
        lines.push(`${indent(5)}<AvailableFrom>${period.from}T00:00:00</AvailableFrom>`);
        lines.push(`${indent(5)}<AvailableTo>${period.to}T23:59:00</AvailableTo>`);
        lines.push(`${indent(5)}<AvailableUnits>${period.units}</AvailableUnits>`);
        lines.push(`${indent(4)}</AvailabilityPeriod>`);
      }
      lines.push(`${indent(3)}</AvailabilityPeriods>`);
    }
    lines.push(`${indent(2)}</Resource>`);
  }
  lines.push(`${indent(1)}</Resources>`);

  if (assignments.length > 0) {
    lines.push(`${indent(1)}<Assignments>`);
    let asgnUid = 1;
    let assignmentsByTask: Map<string, ResourceAssignment[]> | undefined;
    const contourMatchCache = new Map<string, Map<string, import('@/types/task').TaskTimephasedContour>>();
    const contourOf = (task: Task, a: ResourceAssignment) => {
      if (!task.timephasedContours || task.timephasedContours.length === 0) return undefined;
      let m = contourMatchCache.get(task.id);
      if (!m) {
        assignmentsByTask ??= groupBy(assignments, assignment => assignment.taskId);
        m = matchContoursToAssignments(task.timephasedContours, assignmentsByTask.get(task.id)!);
        contourMatchCache.set(task.id, m);
      }
      return m.get(a.id);
    };
    const placementOptions = effectiveSchedulingOptions(project);
    const engineCache = new Map<string, CalendarEngine>();
    const engineForTask = (task: Task): CalendarEngine => {
      return cachedCalendarEngine(engineCache, task.calendarId ?? '', () => new CalendarEngine(calendarForEngine(resolveCalendar(task.calendarId, resourceCalendars, calendar))));
    };
    for (const a of assignments) {
      const taskUid = taskUidMap.get(a.taskId);
      const resUid = resUidMap.get(a.resourceId);
      if (taskUid === undefined || resUid === undefined) continue;
      const task = tasks[taskUid - 1];
      const workHpd = effHoursPerDay(effCalByTask.get(task.id) ?? calendar);
      const fallbackWorkMinutes = taskDurationUnit(task) === 'hours'
        ? (task.time.durationMinutes ?? 0) * a.unitsPerDay
        : task.time.scheduleDuration * a.unitsPerDay * workHpd * 60;
      const taskContour = contourOf(task, a);
      const contourExport = taskContour && computedStart(task)
        ? contourPeriodsToDayItems(
          { engine: engineForTask(task), task, taskStart: parseInstant(computedStart(task)), options: placementOptions },
          resolveCalendar(task.calendarId, resourceCalendars, calendar), taskContour.periods,
        )
        : null;
      const dayItems = contourExport?.items ?? [];
      if (contourExport?.lostWork) contourWorkLost++;

      const uid = asgnUid++;
      lines.push(`${indent(2)}<Assignment>`);
      lines.push(`${indent(3)}<UID>${uid}</UID>`);
      lines.push(`${indent(3)}<TaskUID>${taskUid}</TaskUID>`);
      lines.push(`${indent(3)}<ResourceUID>${resUid}</ResourceUID>`);
      if (a.actualWorkMinutes !== undefined) {
        lines.push(`${indent(3)}<ActualWork>${minutesToMspdiValue(a.actualWorkMinutes)}</ActualWork>`);
      }
      if (a.remainingWorkMinutes !== undefined) {
        lines.push(`${indent(3)}<RemainingWork>${minutesToMspdiValue(a.remainingWorkMinutes)}</RemainingWork>`);
      }
      lines.push(`${indent(3)}<Units>${a.unitsPerDay}</Units>`);
      const contourWorkMinutes = dayItems.reduce((n, d) => n + d.workMinutes, 0);
      const plannedWork = a.plannedWorkMinutes
        ?? (a.remainingWorkMinutes !== undefined
          ? (a.actualWorkMinutes ?? 0) + a.remainingWorkMinutes
          : undefined);
      lines.push(`${indent(3)}<Work>${plannedWork !== undefined
        ? minutesToMspdiValue(plannedWork)
        : dayItems.length > 0 ? minutesToMspdiValue(contourWorkMinutes) : minutesToIsoDuration(fallbackWorkMinutes)}</Work>`);
      const contour = dayItems.length > 0 ? MSPDI_WORKCONTOUR_CONTOURED : CURVE_TO_WORKCONTOUR[a.curve ?? 'UNIFORM'];
      if (contour !== 0) {
        lines.push(`${indent(3)}<WorkContour>${contour}</WorkContour>`);
      }
      const seconds = timephasedSeconds(dayItems);
      for (const [i, d] of dayItems.entries()) {
        lines.push(`${indent(3)}<TimephasedData>`);
        lines.push(`${indent(4)}<Type>${d.kind === 'actual' ? 2 : 1}</Type>`);
        lines.push(`${indent(4)}<UID>${uid}</UID>`);
        lines.push(`${indent(4)}<Start>${dateTimeXmlText(d.start.toISOString().slice(0, 19))}</Start>`);
        lines.push(`${indent(4)}<Finish>${dateTimeXmlText(d.finish.toISOString().slice(0, 19))}</Finish>`);
        lines.push(`${indent(4)}<Unit>2</Unit>`);
        lines.push(`${indent(4)}<Value>${minutesToMspdiValue(seconds[i] / 60)}</Value>`);
        lines.push(`${indent(3)}</TimephasedData>`);
      }
      lines.push(`${indent(2)}</Assignment>`);
    }
    lines.push(`${indent(1)}</Assignments>`);
  }

  lines.push('</Project>');

  const { xml, replaced } = replaceInvalidXmlChars(lines.join('\n'));
  return { xml, invalidXmlChars: replaced, datedWorkTimesLost, contourWorkLost };
}
