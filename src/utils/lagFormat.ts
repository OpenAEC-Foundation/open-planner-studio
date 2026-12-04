import type { Sequence } from '@/types/sequence';
import type { Project } from '@/types/project';
import type { WorkCalendar } from '@/types/calendar';
import type { DurationDisplay } from '@/types/view';
import { trimNumber } from '@/utils/durationFormat';
import { parseFlexibleDecimal } from '@/utils/decimalInput';
import { isFiniteNumber } from '@/utils/guards';
import { effHoursPerDay } from '@/utils/taskDuration';

type LagFields = Pick<Sequence, 'lagDays' | 'lagUnit' | 'lagPercent' | 'lagMinutes'>;

export type LagCalendarOption = NonNullable<Project['schedulingOptions']>['lagCalendar'];

export interface LagShownUnit {
  display: DurationDisplay;
  hoursPerDay: number;
}

const ELAPSED_HOURS_PER_DAY = 24;

export function lagCalendarHoursPerDay(
  seq: Pick<Sequence, 'predecessorId' | 'successorId'>,
  lagCalendar: LagCalendarOption,
  projectCalendar: WorkCalendar,
  calendarOf: (taskId: string) => WorkCalendar | undefined,
): number {
  if (lagCalendar === '24hour') return ELAPSED_HOURS_PER_DAY;
  const cal = lagCalendar === 'projectDefault' ? projectCalendar
    : lagCalendar === 'successor' ? calendarOf(seq.successorId) ?? projectCalendar
    : calendarOf(seq.predecessorId) ?? projectCalendar;
  return effHoursPerDay(cal);
}

export function externalLagHoursPerDay(
  lagCalendar: LagCalendarOption,
  projectCalendar: WorkCalendar,
  ownCalendar: WorkCalendar,
): number {
  if (lagCalendar === '24hour') return ELAPSED_HOURS_PER_DAY;
  return effHoursPerDay(lagCalendar === 'projectDefault' ? projectCalendar : ownCalendar);
}

function convertibleHoursPerDay(shown: LagShownUnit | undefined, elapsed: boolean): number | null {
  const hoursPerDay = elapsed ? ELAPSED_HOURS_PER_DAY : shown?.hoursPerDay;
  return hoursPerDay !== undefined && Number.isFinite(hoursPerDay) && hoursPerDay > 0 ? hoursPerDay : null;
}

function signed(value: number, text: string): string {
  if (value < 0 && !text.startsWith('-')) return `-${text}`;
  return `${value > 0 ? '+' : ''}${text}`;
}

export function formatLagAmount(
  amount: { minutes: number } | { days: number },
  hourSuffix: 'u' | 'h',
  shown?: LagShownUnit,
  elapsed = false,
): string {
  const e = elapsed ? 'e' : '';
  const hoursPerDay = convertibleHoursPerDay(shown, elapsed);
  if ('minutes' in amount) {
    if (shown?.display === 'days' && hoursPerDay !== null) {
      const days = amount.minutes / (hoursPerDay * 60);
      return signed(days, `${trimNumber(days, 2)}${e}d`);
    }
    const hours = amount.minutes / 60;
    return signed(hours, `${trimNumber(hours, 2)}${e}${hourSuffix}`);
  }
  if (shown?.display === 'hours' && hoursPerDay !== null) {
    const hours = amount.days * hoursPerDay;
    return signed(hours, `${trimNumber(hours, 2)}${e}${hourSuffix}`);
  }
  return signed(amount.days, `${trimNumber(amount.days, shown?.display === 'days' ? 2 : 6)}${e}d`);
}

export type LagAmount = { percent: number } | { minutes: number } | { days: number };

export function lagAmountOf(seq: LagFields): LagAmount | null {
  if (isFiniteNumber(seq.lagPercent)) return { percent: seq.lagPercent };
  if (isFiniteNumber(seq.lagMinutes) && seq.lagMinutes !== 0) return { minutes: seq.lagMinutes };
  if (!seq.lagDays) return null;
  return { days: seq.lagDays };
}

export function lagFieldDays(seq: LagFields, lagHoursPerDay: number): number | null {
  const amount = lagAmountOf(seq);
  if (amount === null) return 0;
  if ('percent' in amount) return null;
  if ('days' in amount) return amount.days;
  const hoursPerDay = convertibleHoursPerDay({ display: 'days', hoursPerDay: lagHoursPerDay }, seq.lagUnit === 'ELAPSEDTIME');
  return hoursPerDay === null ? null : amount.minutes / (hoursPerDay * 60);
}

export function formatLagShort(seq: LagFields, hourSuffix: 'u' | 'h' = 'u', shown?: LagShownUnit): string {
  const elapsed = seq.lagUnit === 'ELAPSEDTIME';
  const amount = lagAmountOf(seq);
  if (amount === null) return '';
  if ('percent' in amount) return `${amount.percent >= 0 ? '+' : ''}${amount.percent}${elapsed ? 'e' : ''}%`;
  return formatLagAmount(amount, hourSuffix, shown, elapsed);
}

function zeroSign(text: string): string | null {
  const s = text.trim().replace(/\s+/g, '');
  if (s === '') return '';
  const m = s.match(/^([+-]?)(\d+(?:[.,]\d+)?)/);
  if (!m || parseFlexibleDecimal(m[2]) !== 0) return null;
  return m[1];
}

export function sameShownInput<T>(
  input: string,
  shown: string,
  parse: (text: string) => T | null,
  equal: (a: T, b: T) => boolean,
): boolean {
  if (input === shown) return true;
  if (zeroSign(input) !== zeroSign(shown)) return false;
  const a = parse(input);
  const b = parse(shown);
  return a !== null && b !== null && equal(a, b);
}

function sameLagFields(x: LagFields, y: LagFields): boolean {
  return (x.lagDays ?? 0) === (y.lagDays ?? 0)
    && x.lagUnit === y.lagUnit && x.lagPercent === y.lagPercent && x.lagMinutes === y.lagMinutes;
}

export function sameLagInput(a: string, b: string): boolean {
  return sameShownInput(a, b, parseLagInput, sameLagFields);
}

const EXACT_LAG_MARKER = '\u2063ops-lag:';

function lagFieldsOf(seq: LagFields): LagFields {
  const amount = lagAmountOf(seq);
  const lagUnit = seq.lagUnit === 'ELAPSEDTIME' ? 'ELAPSEDTIME' : undefined;
  if (amount === null) return { lagDays: 0, lagUnit, lagPercent: undefined, lagMinutes: undefined };
  if ('percent' in amount) return { lagDays: 0, lagUnit, lagPercent: amount.percent, lagMinutes: undefined };
  if ('minutes' in amount) return { lagDays: 0, lagUnit, lagPercent: undefined, lagMinutes: amount.minutes };
  return { lagDays: amount.days, lagUnit, lagPercent: undefined, lagMinutes: undefined };
}

export function formatLagClipboard(seq: LagFields, hourSuffix: 'u' | 'h'): string {
  const visible = formatLagShort(seq, hourSuffix);
  const exact = lagFieldsOf(seq);
  const parsed = parseLagInput(visible);
  if (parsed && sameLagFields(parsed, exact)) return visible;
  return `${visible}${EXACT_LAG_MARKER}${encodeURIComponent(JSON.stringify(exact))}`;
}

function exactLagPayload(json: string): LagFields | null {
  try {
    const value: unknown = JSON.parse(decodeURIComponent(json));
    if (typeof value !== 'object' || value === null) return null;
    const fields = value as Record<string, unknown>;
    const optionalNumber = (v: unknown) => v === undefined || isFiniteNumber(v);
    if (!isFiniteNumber(fields.lagDays) || !optionalNumber(fields.lagPercent) || !optionalNumber(fields.lagMinutes)
      || (fields.lagUnit !== undefined && fields.lagUnit !== 'ELAPSEDTIME')) return null;
    return lagFieldsOf(fields as LagFields);
  } catch {
    return null;
  }
}

export function parseLagClipboard(input: string): LagFields | null {
  const markerIndex = input.lastIndexOf(EXACT_LAG_MARKER);
  if (markerIndex < 0) return parseLagInput(input);
  const visible = parseLagInput(input.slice(0, markerIndex));
  const exact = exactLagPayload(input.slice(markerIndex + EXACT_LAG_MARKER.length));
  if (!visible || !exact) return visible;
  const shown = parseLagInput(formatLagShort(exact, 'h'));
  return shown && sameLagFields(shown, visible) ? exact : visible;
}

export const LAG_UNIT_SUFFIXES = 'ed|eu|eh|e%|d|u|h|%';
const LAG_INPUT = new RegExp(`^([+-]?\\d+(?:[.,]\\d+)?)(${LAG_UNIT_SUFFIXES})?$`);

export function parseLagInput(input: string): LagFields | null {
  const s = input.trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return { lagDays: 0, lagUnit: undefined, lagPercent: undefined, lagMinutes: undefined };
  const m = s.match(LAG_INPUT);
  if (!m) return null;
  const num = parseFlexibleDecimal(m[1]);
  if (!Number.isFinite(num)) return null;
  const suffix = m[2] || 'd';
  const elapsed = suffix === 'ed' || suffix === 'eu' || suffix === 'eh' || suffix === 'e%';
  const lagUnit = elapsed ? 'ELAPSEDTIME' : undefined;
  if (suffix === '%' || suffix === 'e%') {
    return { lagDays: 0, lagUnit, lagPercent: num, lagMinutes: undefined };
  }
  if (suffix === 'u' || suffix === 'h' || suffix === 'eu' || suffix === 'eh') {
    return { lagDays: 0, lagUnit, lagPercent: undefined, lagMinutes: Math.round(num * 60) };
  }
  const days = Number(num.toFixed(6));
  return { lagDays: days || 0, lagUnit, lagPercent: undefined, lagMinutes: undefined };
}
