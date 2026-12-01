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
  return signed(amount.days, `${trimNumber(amount.days, 6)}${e}d`);
}

export function formatLagShort(seq: LagFields, hourSuffix: 'u' | 'h' = 'u', shown?: LagShownUnit): string {
  const elapsed = seq.lagUnit === 'ELAPSEDTIME';
  if (isFiniteNumber(seq.lagPercent)) {
    return `${seq.lagPercent >= 0 ? '+' : ''}${seq.lagPercent}${elapsed ? 'e' : ''}%`;
  }
  if (isFiniteNumber(seq.lagMinutes) && seq.lagMinutes !== 0) {
    return formatLagAmount({ minutes: seq.lagMinutes }, hourSuffix, shown, elapsed);
  }
  if (!seq.lagDays) return '';
  return formatLagAmount({ days: seq.lagDays }, hourSuffix, shown, elapsed);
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
