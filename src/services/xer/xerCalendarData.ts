// Bron: MPXJ `StructuredTextParser` en `TableContextReader` als referentie, geen code overgenomen (LGPL-2.1, github.com/joniles/mpxj).

import {
  canonicalizeBands,
  promoteHourCalendar,
  registerCalendarBands,
} from '@/services/subdayIo';
import type { Holiday, WorkingException, WorkCalendar, WorkTimeBands } from '@/types/calendar';
import {
  parseXerNumber,
  type XerEncoding,
  type XerImportReport,
  type XerRow,
  type XerTables,
} from './xerTables';

interface XerStructuredRecord {
  role: XerStructuredRecordRole;
  number: string;
  name: string;
  fields: Record<string, string>;
  children: XerStructuredRecord[];
}

type XerStructuredRecordRole =
  | 'ROOT'
  | 'CONTAINER'
  | 'DAY'
  | 'EXCEPTION'
  | 'BAND'
  | 'RECORD';

interface DecodedXerCalendarData {
  bands: WorkTimeBands;
  holidays: Holiday[];
  workingExceptions: WorkingException[];
  p6NonWorkPenaltyDates: string[];
  hasExplicitClockBands: boolean;
  deviates: boolean;
  recoveries: XerCalendarRecovery[];
}

type XerCalendarRecovery =
  | 'COMPACT_RECORD'
  | 'SURPLUS_CLOSE'
  | 'MULTIPLE_EXCEPTIONS'
  | 'DUPLICATE_EXCEPTION'
  | 'WEEKEND_CLAMP_RECONSTRUCTED';

type XerCalendarIssueCode =
  | 'XER_CALENDAR_COMPACT_RECORD_RECOVERED'
  | 'XER_CALENDAR_SURPLUS_CLOSE_RECOVERED'
  | 'XER_CALENDAR_INVALID_STRUCTURE'
  | 'XER_CALENDAR_INVALID_COMPACT_CONTEXT'
  | 'XER_CALENDAR_ODD_FIELD_COUNT'
  | 'XER_CALENDAR_INVALID_FIELD_PAIR'
  | 'XER_CALENDAR_DUPLICATE_FIELD'
  | 'XER_CALENDAR_INVALID_DAY'
  | 'XER_CALENDAR_DUPLICATE_DAY'
  | 'XER_CALENDAR_INVALID_CLOCK'
  | 'XER_CALENDAR_NONZERO_SECONDS'
  | 'XER_CALENDAR_OVERLAPPING_BANDS'
  | 'XER_CALENDAR_INVALID_EPOCH'
  | 'XER_CALENDAR_INVALID_PERIOD_HOURS'
  | 'XER_CALENDAR_MULTIPLE_EXCEPTIONS_MERGED'
  | 'XER_CALENDAR_DUPLICATE_EXCEPTION'
  | 'XER_CALENDAR_WEEKEND_CLAMP_RECONSTRUCTED'
  | 'XER_CALENDAR_DANGLING_BASE'
  | 'XER_CALENDAR_SELF_BASE'
  | 'XER_CALENDAR_BASE_CYCLE';

interface XerCalendarIssue {
  code: XerCalendarIssueCode;
  calendarId: string;
  line: number;
  reason: string;
  resolution: 'RECOVERED' | 'REJECTED' | 'UNLINKED';
}

type XerCalendarType = 'GLOBAL' | 'PROJECT' | 'RESOURCE' | 'UNKNOWN';

export interface XerCalendar extends WorkCalendar {
  calendarType: XerCalendarType;
  rawCalendarType: string;
  hoursPerWeek: number;
  hoursPerMonth: number;
  hoursPerYear: number;
  baseCalendarId?: string;
  baseCalendar?: XerCalendar;
  hourModeSource?: 'SHARED' | 'XER_CLOCK';
}

const XER_ONLY_CALENDAR_KEYS = [
  'calendarType', 'rawCalendarType', 'hoursPerWeek', 'hoursPerMonth', 'hoursPerYear', 'baseCalendarId', 'hourModeSource',
] as const satisfies readonly Exclude<keyof XerCalendar, keyof WorkCalendar>[];

export function withoutXerCalendarFields(calendar: WorkCalendar): void {
  for (const key of XER_ONLY_CALENDAR_KEYS) delete (calendar as Partial<XerCalendar>)[key];
}

export interface XerCalendarReadResult {
  calendars: XerCalendar[];
  byId: Map<string, XerCalendar>;
  issues: XerCalendarIssue[];
  encoding: XerEncoding;
  report: XerImportReport;
  promotion: {
    sharedRules: number;
    withXerClockRule: number;
  };
}

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

function defaultXerBands(): WorkTimeBands {
  return canonicalizeBands({
    1: [{ start: 480, end: 960 }],
    2: [{ start: 480, end: 960 }],
    3: [{ start: 480, end: 960 }],
    4: [{ start: 480, end: 960 }],
    5: [{ start: 480, end: 960 }],
  }).bands;
}

function p6DayToIso(day: number): 1 | 2 | 3 | 4 | 5 | 6 | 7 {
  return (day === 1 ? 7 : day - 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
}

class XerCalendarDataError extends Error {
  constructor(readonly code: XerCalendarIssueCode, message: string) {
    super(message);
    this.name = 'XerCalendarDataError';
  }
}

function parseXerClock(value: string, position: 'start' | 'finish'): number {
  const match = value.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!match) {
    throw new XerCalendarDataError(
      'XER_CALENDAR_INVALID_CLOCK',
      'Een aanwezige kalenderband bevat geen geldige klokwaarde.',
    );
  }
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = Number(match[3] ?? '0');
  const meridiem = match[4]?.toUpperCase();
  if (second !== 0) {
    throw new XerCalendarDataError(
      'XER_CALENDAR_NONZERO_SECONDS',
      'Niet-nul seconden worden niet stil naar hele minuten afgerond.',
    );
  }
  if (minute > 59) {
    throw new XerCalendarDataError(
      'XER_CALENDAR_INVALID_CLOCK',
      'Een aanwezige kalenderband bevat geen geldige klokwaarde.',
    );
  }
  if (meridiem) {
    if (hour < 1 || hour > 12) {
      throw new XerCalendarDataError(
        'XER_CALENDAR_INVALID_CLOCK',
        'Een aanwezige kalenderband bevat geen geldige klokwaarde.',
      );
    }
    hour = hour % 12 + (meridiem === 'PM' ? 12 : 0);
  } else if (hour > 24 || (hour === 24 && (minute !== 0 || position === 'start'))) {
    throw new XerCalendarDataError(
      'XER_CALENDAR_INVALID_CLOCK',
      'Een aanwezige kalenderband bevat geen geldige klokwaarde.',
    );
  }
  return hour * 60 + minute;
}

function bandsFromRecords(records: readonly XerStructuredRecord[]): { start: number; end: number }[] {
  const result: { start: number; end: number }[] = [];
  for (const record of records) {
    const start = parseXerClock(record.fields.s ?? '', 'start');
    const end = parseXerClock(record.fields.f ?? '', 'finish');
    result.push({ start, end });
  }
  return result;
}

function assertNoBandOverlap(bands: WorkTimeBands): void {
  for (const day of WEEKDAYS) {
    const dayBands = bands.byWeekday[day];
    for (let index = 1; index < dayBands.length; index++) {
      if (dayBands[index - 1].end <= dayBands[index].start) continue;
      throw new XerCalendarDataError(
        'XER_CALENDAR_OVERLAPPING_BANDS',
        'Overlappende kalenderbanden worden niet stil doorgegeven.',
      );
    }
  }
}

function dateFromP6Epoch(raw: string): string {
  if (!/^-?\d+$/.test(raw.trim())) {
    throw new XerCalendarDataError(
      'XER_CALENDAR_INVALID_EPOCH',
      'Een aanwezige kalenderuitzondering bevat geen geldige P6-epochdag.',
    );
  }
  const days = Number(raw);
  if (!Number.isSafeInteger(days)) {
    throw new XerCalendarDataError(
      'XER_CALENDAR_INVALID_EPOCH',
      'Een aanwezige kalenderuitzondering bevat geen geldige P6-epochdag.',
    );
  }
  const date = new Date(Date.UTC(1899, 11, 30));
  date.setUTCDate(date.getUTCDate() + days);
  if (!Number.isFinite(date.getTime())) {
    throw new XerCalendarDataError(
      'XER_CALENDAR_INVALID_EPOCH',
      'Een aanwezige kalenderuitzondering bevat geen geldige P6-epochdag.',
    );
  }
  return date.toISOString().slice(0, 10);
}

function isoWeekdayOf(date: string): 1 | 2 | 3 | 4 | 5 | 6 | 7 {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return (day === 0 ? 7 : day) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
}

function shiftIsoDate(date: string, offset: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
}

function weekendClampTarget(
  date: string, bands: WorkTimeBands, exceptionDates: ReadonlySet<string>,
): string | null {
  const weekday = isoWeekdayOf(date);
  const target = weekday === 5 ? shiftIsoDate(date, 1)
    : weekday === 1 ? shiftIsoDate(date, -1)
      : null;
  if (target === null) return null;
  const targetWeekday = isoWeekdayOf(target);
  if (targetWeekday !== 6 && targetWeekday !== 7) return null;
  if (bands.byWeekday[targetWeekday].length === 0) return null;
  if (exceptionDates.has(target)) return null;
  return target;
}

function exceptionRunLength(date: string, exceptionDates: ReadonlySet<string>): number {
  const LIMIT = 8;
  let total = 1;
  for (const direction of [-1, 1]) {
    let current = date;
    for (let step = 0; step < LIMIT; step++) {
      const next = [1, 2, 3]
        .map(gap => shiftIsoDate(current, direction * gap))
        .find(candidate => exceptionDates.has(candidate));
      if (next === undefined) break;
      total++;
      current = next;
    }
  }
  return total;
}

function hasWeekendClampEvidence(
  date: string, exceptionDates: ReadonlySet<string>, adjacentDuplicates: ReadonlySet<string>,
): boolean {
  const weekday = isoWeekdayOf(date);
  if (weekday !== 1 && weekday !== 5) return false;
  if (exceptionRunLength(date, exceptionDates) < 3) return false;
  const continuesAwayFromWeekend = (candidate: string): boolean =>
    exceptionDates.has(shiftIsoDate(candidate, isoWeekdayOf(candidate) === 5 ? -1 : 1));
  const partner = shiftIsoDate(date, weekday === 5 ? 3 : -3);
  if (exceptionDates.has(partner)
    && (continuesAwayFromWeekend(date) || continuesAwayFromWeekend(partner))) return true;
  return adjacentDuplicates.has(date) && continuesAwayFromWeekend(date);
}

function calendarType(raw: string): XerCalendarType {
  switch (raw.trim().toLowerCase()) {
    case 'ca_base': return 'GLOBAL';
    case 'ca_project': return 'PROJECT';
    case 'ca_rsrc': return 'RESOURCE';
    default: return 'UNKNOWN';
  }
}

function periodHours(row: XerRow, field: string, tables: XerTables): number | undefined {
  const raw = row.cells[field]?.trim() ?? '';
  if (!raw) return undefined;
  try {
    const value = parseXerNumber(raw, tables.numberFormat);
    if (value !== null && value >= 0) return value;
  } catch {
  }
  throw new XerCalendarDataError(
    'XER_CALENDAR_INVALID_PERIOD_HOURS',
    'Aanwezige uren-per-periode zijn ongeldig en worden niet stil afgeleid.',
  );
}

function actualWeekHours(bands: WorkTimeBands): { week: number; weekMinutes: number; workingDays: number } {
  let minutes = 0;
  let workingDays = 0;
  for (const day of WEEKDAYS) {
    const dayBands = bands.byWeekday[day];
    if (dayBands.length === 0) continue;
    workingDays++;
    minutes += dayBands.reduce((sum, band) => sum + band.end - band.start, 0);
  }
  return { week: minutes / 60, weekMinutes: minutes, workingDays };
}

function scalarBounds(bands: WorkTimeBands): { start: number; end: number } {
  for (const day of WEEKDAYS) {
    const dayBands = bands.byWeekday[day];
    if (dayBands.length === 0) continue;
    return {
      start: Math.floor(dayBands[0].start / 60),
      end: Math.floor((dayBands[dayBands.length - 1].end % 1440) / 60),
    };
  }
  return { start: 8, end: 16 };
}

type XerStructuredParseContext =
  | 'ROOT'
  | 'ROOT_CHILD'
  | 'DAY'
  | 'EXCEPTION'
  | 'BAND'
  | 'GENERIC';

class StructuredTextTokenizer {
  private index = 0;
  usedCompactRecord = false;

  constructor(
    private readonly text: string,
    private readonly allowCompactRecords = false,
  ) {}

  parse(): XerStructuredRecord {
    this.skipFormatting();
    const record = this.readRecord('ROOT');
    this.skipFormatting();
    if (this.index !== this.text.length) {
      throw new Error('Ongeldige XER-kalenderdata: onverwachte tekst na het hoofdrecord.');
    }
    return record;
  }

  private readRecord(context: XerStructuredParseContext): XerStructuredRecord {
    this.expect('(');
    if (this.allowCompactRecords && this.text.startsWith('s|', this.index)) {
      if (context !== 'BAND') this.invalidCompactContext();
      this.usedCompactRecord = true;
      this.expect('s|');
      const start = this.readUntil('|');
      this.expect('|f|');
      const finish = this.readUntil(')');
      this.expect(')');
      return { role: 'BAND', number: '', name: '', fields: { s: start, f: finish }, children: [] };
    }
    const number = this.readWhile(char => /\d/.test(char));
    if (!number) throw new Error('Ongeldige XER-kalenderdata: recordnummer ontbreekt.');
    this.expect('||');
    if (this.allowCompactRecords && this.text.startsWith('d|', this.index)) {
      if (context !== 'EXCEPTION') this.invalidCompactContext();
      this.usedCompactRecord = true;
      this.expect('d|');
      const epoch = this.readUntil('(');
      this.expect('(');
      const children: XerStructuredRecord[] = [];
      this.skipFormatting();
      while (this.peek() === '(') {
        children.push(this.readRecord('BAND'));
        this.skipFormatting();
      }
      this.expect(')');
      this.expect(')');
      return { role: 'EXCEPTION', number, name: '', fields: { d: epoch }, children };
    }
    const name = this.readUntil('(');
    this.expect('(');
    const fields = this.readFields();
    this.expect(')');
    this.skipFormatting();
    this.expect('(');
    const children: XerStructuredRecord[] = [];
    const childContext: XerStructuredParseContext = context === 'ROOT'
      ? 'ROOT_CHILD'
      : context === 'ROOT_CHILD' && name === 'DaysOfWeek'
        ? 'DAY'
        : context === 'ROOT_CHILD' && name === 'Exceptions'
          ? 'EXCEPTION'
          : context === 'DAY' || context === 'EXCEPTION'
            ? 'BAND'
            : 'GENERIC';
    this.skipFormatting();
    while (this.peek() === '(') {
      children.push(this.readRecord(childContext));
      this.skipFormatting();
    }
    this.expect(')');
    this.expect(')');
    if (this.allowCompactRecords && context === 'EXCEPTION'
      && !Object.prototype.hasOwnProperty.call(fields, 'd')) {
      this.invalidCompactContext();
    }
    const role: XerStructuredRecordRole = context === 'ROOT'
      ? 'ROOT'
      : context === 'ROOT_CHILD' && (name === 'DaysOfWeek' || name === 'Exceptions')
        ? 'CONTAINER'
        : context === 'DAY' || context === 'EXCEPTION' || context === 'BAND'
          ? context
          : 'RECORD';
    return { role, number, name, fields, children };
  }

  private invalidCompactContext(): never {
    throw new XerCalendarDataError(
      'XER_CALENDAR_INVALID_COMPACT_CONTEXT',
      'Een compact kalenderrecord staat niet op zijn toegestane grammaticale positie.',
    );
  }

  private readFields(): Record<string, string> {
    const result: Record<string, string> = {};
    if (this.peek() === ')') return result;
    const tokens: string[] = [];
    while (true) {
      tokens.push(this.readUntil('|', ')'));
      if (this.peek() === ')') break;
      this.expect('|');
    }
    if (tokens.length % 2 !== 0) {
      throw new XerCalendarDataError(
        'XER_CALENDAR_ODD_FIELD_COUNT',
        'Een kalenderrecord bevat geen volledige key/value-paren.',
      );
    }
    for (let index = 0; index + 1 < tokens.length; index += 2) {
      const field = tokens[index];
      if (!field) {
        throw new XerCalendarDataError(
          'XER_CALENDAR_INVALID_FIELD_PAIR',
          'Een kalenderrecord bevat een key/value-paar zonder sleutel.',
        );
      }
      if (Object.prototype.hasOwnProperty.call(result, field)) {
        throw new XerCalendarDataError(
          'XER_CALENDAR_DUPLICATE_FIELD',
          'Een kalenderrecord bevat dezelfde veldsleutel meer dan eenmaal.',
        );
      }
      result[field] = tokens[index + 1];
    }
    return result;
  }

  private readUntil(...stops: string[]): string {
    const start = this.index;
    while (this.index < this.text.length && !stops.includes(this.text[this.index])) this.index++;
    if (this.index >= this.text.length) {
      throw new Error('Ongeldige XER-kalenderdata: onverwacht einde van structured text.');
    }
    return this.text.slice(start, this.index).trim();
  }

  private readWhile(predicate: (char: string) => boolean): string {
    const start = this.index;
    while (this.index < this.text.length && predicate(this.text[this.index])) this.index++;
    return this.text.slice(start, this.index);
  }

  private skipFormatting(): void {
    while (this.index < this.text.length) {
      const code = this.text.charCodeAt(this.index);
      if (!/\s/.test(this.text[this.index]) && code > 31 && code !== 127) break;
      this.index++;
    }
  }

  private peek(): string {
    return this.text[this.index] ?? '';
  }

  private expect(token: string): void {
    if (!this.text.startsWith(token, this.index)) {
      throw new Error(`Ongeldige XER-kalenderdata: ${JSON.stringify(token)} verwacht.`);
    }
    this.index += token.length;
  }
}

export function parseXerStructuredText(text: string): XerStructuredRecord {
  return new StructuredTextTokenizer(text).parse();
}

function parseCalendarDataWithRecovery(text: string): {
  root: XerStructuredRecord;
  recoveries: XerCalendarRecovery[];
} {
  try {
    return { root: parseXerStructuredText(text), recoveries: [] };
  } catch (strictError) {
    if (strictError instanceof XerCalendarDataError) throw strictError;
    const compact = new StructuredTextTokenizer(text, true);
    try {
      const root = compact.parse();
      if (compact.usedCompactRecord) return { root, recoveries: ['COMPACT_RECORD'] };
    } catch (compactError) {
      if (compactError instanceof XerCalendarDataError) throw compactError;
    }
    const surplusCloseMatches = Array.from(text.matchAll(/\)(\s*)(?=\(0\|\|Exceptions\()/g));
    if (surplusCloseMatches.length === 1) {
      const matchIndex = surplusCloseMatches[0].index;
      const recovered = `${text.slice(0, matchIndex)}${text.slice(matchIndex + 1)}`;
      try {
        return { root: parseXerStructuredText(recovered), recoveries: ['SURPLUS_CLOSE'] };
      } catch {
      }
    }
    throw new XerCalendarDataError(
      'XER_CALENDAR_INVALID_STRUCTURE',
      strictError instanceof Error ? strictError.message : 'Ongeldige XER-kalenderdata.',
    );
  }
}

export function decodeXerCalendarData(text: string): DecodedXerCalendarData {
  if (!text.trim()) {
    return {
      bands: defaultXerBands(),
      holidays: [],
      workingExceptions: [],
      p6NonWorkPenaltyDates: [],
      hasExplicitClockBands: false,
      deviates: false,
      recoveries: [],
    };
  }

  const { root, recoveries } = parseCalendarDataWithRecovery(text);
  const dayContainers = root.children.filter(record => record.name === 'DaysOfWeek');
  if (dayContainers.length !== 1) {
    throw new XerCalendarDataError(
      'XER_CALENDAR_INVALID_STRUCTURE',
      'Aanwezige kalenderdata mist precies één DaysOfWeek-record.',
    );
  }
  const days = dayContainers[0];
  const raw: Partial<Record<1 | 2 | 3 | 4 | 5 | 6 | 7, { start: number; end: number }[]>> = {};
  let hasExplicitClockBands = false;
  const seenDays = new Set<number>();
  for (const day of days.children) {
    if (!/^\d+$/.test(day.name)) {
      throw new XerCalendarDataError(
        'XER_CALENDAR_INVALID_DAY',
        'Een aanwezige weekdag is geen P6-dagnummer van 1 tot en met 7.',
      );
    }
    const p6Day = Number(day.name);
    if (!WEEKDAYS.includes(p6Day as (typeof WEEKDAYS)[number])) {
      throw new XerCalendarDataError(
        'XER_CALENDAR_INVALID_DAY',
        'Een aanwezige weekdag is geen P6-dagnummer van 1 tot en met 7.',
      );
    }
    if (seenDays.has(p6Day)) {
      throw new XerCalendarDataError(
        'XER_CALENDAR_DUPLICATE_DAY',
        'Een P6-weekdag komt meer dan eenmaal voor in dezelfde kalender.',
      );
    }
    seenDays.add(p6Day);
    const dayBands = bandsFromRecords(day.children);
    if (dayBands.length > 0) hasExplicitClockBands = true;
    raw[p6DayToIso(p6Day)] = dayBands;
  }
  const canonical = canonicalizeBands(raw);
  const bands = canonical.bands;
  assertNoBandOverlap(bands);

  const holidaysByDate = new Map<string, Holiday>();
  const workingByDate = new Map<string, WorkingException>();
  const p6NonWorkPenaltyDates = new Set<string>();
  const exceptionDates = new Set<string>();
  const adjacentDuplicateDates = new Set<string>();
  let duplicateException = false;
  let previousNonWorkDate: string | undefined;
  const exceptionContainers = root.children.filter(record => record.name === 'Exceptions');
  if (exceptionContainers.length > 1) recoveries.push('MULTIPLE_EXCEPTIONS');
  for (const exception of exceptionContainers.flatMap(container => container.children)) {
    const date = dateFromP6Epoch(exception.fields.d ?? '');
    exceptionDates.add(date);
    const canonicalException = canonicalizeBands({ 1: bandsFromRecords(exception.children) }).bands;
    assertNoBandOverlap(canonicalException);
    const exceptionBands = canonicalException.byWeekday[1];
    const nonWork = exceptionBands.length === 0;
    if (nonWork) {
      const day = new Date(`${date}T00:00:00Z`).getUTCDay();
      const isoDay = (day === 0 ? 7 : day) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
      if (bands.byWeekday[isoDay].length === 0 || previousNonWorkDate === date) {
        p6NonWorkPenaltyDates.add(date);
      }
      if (previousNonWorkDate === date) adjacentDuplicateDates.add(date);
      previousNonWorkDate = date;
    } else {
      previousNonWorkDate = undefined;
    }
    if (holidaysByDate.has(date) || workingByDate.has(date)) duplicateException = true;
    if (exceptionBands.length > 0) {
      holidaysByDate.delete(date);
      if (!workingByDate.has(date)) {
        workingByDate.set(date, {
          name: 'Calendar exception', startDate: date, endDate: date, bands: exceptionBands,
        });
      }
    } else if (!workingByDate.has(date) && !holidaysByDate.has(date)) {
      holidaysByDate.set(date, { name: 'Calendar exception', startDate: date, endDate: date });
    }
  }
  for (const date of workingByDate.keys()) p6NonWorkPenaltyDates.delete(date);
  let weekendClampReconstructed = false;
  for (const date of [...p6NonWorkPenaltyDates]) {
    if (!hasWeekendClampEvidence(date, exceptionDates, adjacentDuplicateDates)) continue;
    const target = weekendClampTarget(date, bands, exceptionDates);
    if (target === null) continue;
    holidaysByDate.set(target, {
      name: 'Calendar exception (weekend reconstruction)', startDate: target, endDate: target,
    });
    weekendClampReconstructed = true;
    p6NonWorkPenaltyDates.delete(date);
  }
  if (duplicateException) recoveries.push('DUPLICATE_EXCEPTION');
  if (weekendClampReconstructed) recoveries.push('WEEKEND_CLAMP_RECONSTRUCTED');

  return {
    bands,
    holidays: Array.from(holidaysByDate.values()),
    workingExceptions: Array.from(workingByDate.values()),
    p6NonWorkPenaltyDates: Array.from(p6NonWorkPenaltyDates).sort(),
    hasExplicitClockBands,
    deviates: hasExplicitClockBands && canonical.deviates,
    recoveries,
  };
}

function cyclicCalendarIds(
  calendars: readonly XerCalendar[],
  byId: ReadonlyMap<string, XerCalendar>,
): Set<string> {
  const state = new Map<string, 'VISITING' | 'DONE'>();
  const cycles = new Set<string>();
  for (const start of calendars) {
    if (state.get(start.id) === 'DONE') continue;
    const path: XerCalendar[] = [];
    const pathIndex = new Map<string, number>();
    let current: XerCalendar | undefined = start;
    while (current) {
      const currentState = state.get(current.id);
      if (currentState === 'DONE') break;
      if (currentState === 'VISITING') {
        const cycleStart = pathIndex.get(current.id);
        if (cycleStart !== undefined) {
          for (let index = cycleStart; index < path.length; index++) {
            cycles.add(path[index].id);
          }
        }
        break;
      }
      state.set(current.id, 'VISITING');
      pathIndex.set(current.id, path.length);
      path.push(current);
      const baseId: string | undefined = current.baseCalendarId;
      current = baseId && baseId !== current.id ? byId.get(baseId) : undefined;
    }
    for (const calendar of path) state.set(calendar.id, 'DONE');
  }
  return cycles;
}

function linkBaseCalendar(calendar: XerCalendar, base: XerCalendar): void {
  Object.defineProperty(calendar, 'baseCalendar', {
    configurable: true,
    enumerable: false,
    value: base,
    writable: true,
  });
}

export function readXerCalendars(tables: XerTables): XerCalendarReadResult {
  const rows = tables.tables.get('CALENDAR')?.rows ?? [];
  const calendars: XerCalendar[] = [];
  const lineByCalendarId = new Map<string, number>();
  const issues: XerCalendarIssue[] = [];
  for (const row of rows) {
    const calendarId = row.cells.clndr_id.trim();
    let decoded: DecodedXerCalendarData;
    try {
      decoded = decodeXerCalendarData(row.cells.clndr_data ?? '');
    } catch (error) {
      if (!(error instanceof XerCalendarDataError)) throw error;
      issues.push({
        code: error.code,
        calendarId,
        line: row.line,
        reason: error.message,
        resolution: 'REJECTED',
      });
      continue;
    }
    const actual = actualWeekHours(decoded.bands);
    let explicitDay: number | undefined;
    let explicitWeek: number | undefined;
    let explicitMonth: number | undefined;
    let explicitYear: number | undefined;
    try {
      explicitDay = periodHours(row, 'day_hr_cnt', tables);
      explicitWeek = periodHours(row, 'week_hr_cnt', tables);
      explicitMonth = periodHours(row, 'month_hr_cnt', tables);
      explicitYear = periodHours(row, 'year_hr_cnt', tables);
    } catch (error) {
      if (!(error instanceof XerCalendarDataError)) throw error;
      issues.push({
        code: error.code,
        calendarId,
        line: row.line,
        reason: error.message,
        resolution: 'REJECTED',
      });
      continue;
    }
    const hoursPerWeek = explicitWeek ?? actual.week;
    const hoursPerDay = explicitDay
      ?? (actual.workingDays > 0 ? actual.weekMinutes / actual.workingDays / 60 : 8);
    const hoursPerMonth = explicitMonth ?? hoursPerWeek * 4;
    const hoursPerYear = explicitYear ?? hoursPerMonth * 12;
    const bounds = scalarBounds(decoded.bands);
    const workDays = WEEKDAYS.filter(day => decoded.bands.byWeekday[day].length > 0);
    const baseCalendarId = row.cells.base_clndr_id?.trim() || undefined;
    const rawCalendarType = row.cells.clndr_type?.trim() ?? '';
    const calendar: XerCalendar = {
      id: row.cells.clndr_id.trim(),
      name: row.cells.clndr_name?.trim() || 'Kalender',
      description: '',
      workDays: [...workDays],
      workStartHour: bounds.start,
      workEndHour: bounds.end,
      hoursPerDay,
      holidays: decoded.holidays,
      ...(decoded.workingExceptions.length > 0
        ? { workingExceptions: decoded.workingExceptions }
        : {}),
      ...(explicitDay === undefined && decoded.p6NonWorkPenaltyDates.length > 0
        ? {
          p6Source: 'XER' as const,
          p6NonWorkPenaltyDates: decoded.p6NonWorkPenaltyDates,
          p6NonWorkPenaltyDatesState: 'VALID_VALUES' as const,
        }
        : {}),
      calendarType: calendarType(rawCalendarType),
      rawCalendarType,
      hoursPerWeek,
      hoursPerMonth,
      hoursPerYear,
      ...(baseCalendarId ? { baseCalendarId } : {}),
    };
    const bandInfo = { canonical: decoded.bands, deviates: decoded.deviates };
    registerCalendarBands(calendar, bandInfo);
    const hourModeSource = decoded.deviates
      ? 'SHARED'
      : decoded.hasExplicitClockBands
        ? 'XER_CLOCK'
        : undefined;
    if (hourModeSource && promoteHourCalendar(calendar, bandInfo, true, false)) {
      calendar.hourModeSource = hourModeSource;
      calendar.hoursPerDay = hoursPerDay;
    }
    calendars.push(calendar);
    lineByCalendarId.set(calendarId, row.line);
    if (decoded.recoveries.includes('COMPACT_RECORD')) {
      issues.push({
        code: 'XER_CALENDAR_COMPACT_RECORD_RECOVERED',
        calendarId,
        line: row.line,
        reason: 'De exact ondersteunde compacte band- en exceptionrecords zijn hersteld.',
        resolution: 'RECOVERED',
      });
    }
    if (decoded.recoveries.includes('SURPLUS_CLOSE')) {
      issues.push({
        code: 'XER_CALENDAR_SURPLUS_CLOSE_RECOVERED',
        calendarId,
        line: row.line,
        reason: 'Precies één surplus-sluithaak vóór het Exceptions-record is verwijderd.',
        resolution: 'RECOVERED',
      });
    }
    if (decoded.recoveries.includes('DUPLICATE_EXCEPTION')) {
      issues.push({
        code: 'XER_CALENDAR_DUPLICATE_EXCEPTION',
        calendarId,
        line: row.line,
        reason: 'Een werkende uitzondering wint van een vrije dag; binnen dezelfde klasse blijft de eerste staan.',
        resolution: 'RECOVERED',
      });
    }
    if (decoded.recoveries.includes('MULTIPLE_EXCEPTIONS')) {
      issues.push({
        code: 'XER_CALENDAR_MULTIPLE_EXCEPTIONS_MERGED',
        calendarId,
        line: row.line,
        reason: 'Meerdere Exceptions-containers zijn deterministisch in bronvolgorde samengevoegd.',
        resolution: 'RECOVERED',
      });
    }
    if (decoded.recoveries.includes('WEEKEND_CLAMP_RECONSTRUCTED')) {
      issues.push({
        code: 'XER_CALENDAR_WEEKEND_CLAMP_RECONSTRUCTED',
        calendarId,
        line: row.line,
        reason: 'Vrije weekenddagen die de P6-schrijver op de vrijdag ervóór of de maandag erná klemde, zijn als vrije dag gereconstrueerd; ze staan niet als record in het bestand.',
        resolution: 'RECOVERED',
      });
    }
  }

  const byId = new Map(calendars.map(calendar => [calendar.id, calendar]));
  const cycleIds = cyclicCalendarIds(calendars, byId);
  for (const calendar of calendars) {
    const baseId = calendar.baseCalendarId;
    if (!baseId) continue;
    const line = lineByCalendarId.get(calendar.id) ?? 0;
    if (baseId === calendar.id) {
      issues.push({
        code: 'XER_CALENDAR_SELF_BASE',
        calendarId: calendar.id,
        line,
        reason: 'Een kalender kan zichzelf niet als basiskalender koppelen.',
        resolution: 'UNLINKED',
      });
      continue;
    }
    const base = byId.get(baseId);
    if (!base) {
      issues.push({
        code: 'XER_CALENDAR_DANGLING_BASE',
        calendarId: calendar.id,
        line,
        reason: 'De opgegeven basiskalender ontbreekt in het gelezen kalenderresultaat.',
        resolution: 'UNLINKED',
      });
      continue;
    }
    if (cycleIds.has(calendar.id)) {
      issues.push({
        code: 'XER_CALENDAR_BASE_CYCLE',
        calendarId: calendar.id,
        line,
        reason: 'De basiskalenderverwijzing maakt deel uit van een cyclus en blijft ongekoppeld.',
        resolution: 'UNLINKED',
      });
      continue;
    }
    linkBaseCalendar(calendar, base);
  }

  return {
    calendars,
    byId,
    issues,
    encoding: tables.report.encoding,
    report: tables.report,
    promotion: {
      sharedRules: calendars.filter(calendar => calendar.hourModeSource === 'SHARED').length,
      withXerClockRule: calendars.filter(calendar => calendar.workTime !== undefined).length,
    },
  };
}
