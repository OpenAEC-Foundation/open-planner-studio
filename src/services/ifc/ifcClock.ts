import type { BoundedWorkingTime, WorkCalendar } from '@/types/calendar';

export function parseIfcClock(text: string, strictOffset = false): { minutes: number; preserve: boolean; hasSeconds: boolean; legacyBand: boolean } | null {
  const match = /^(\d+(?:\.\d+)?(?:e[+-]?\d+)?):(\d+(?:\.\d+)?(?:e[+-]?\d+)?)(?::(\d{2}(?:\.\d+)?))?(Z|[+-]\d{2}:\d{2})?$/i.exec(text);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = Number(match[3] ?? 0);
  if (!Number.isFinite(hour * 60) || minute >= 60 || second >= 60) return null;
  const offset = match[4];
  if (strictOffset && offset && /^[+-]/.test(offset)) {
    const [offsetHours, offsetMinutes] = offset.slice(1).split(':').map(Number);
    if (offsetMinutes >= 60 || offsetHours * 60 + offsetMinutes > 14 * 60) return null;
  }
  let legacyPrecision = hour > 24;
  if (/[.e]/i.test(match[1])) {
    const [decimal, exponent = '0'] = match[1].toLowerCase().split('e');
    const digits = decimal.replace('.', '');
    const power = Number(exponent) - (decimal.split('.')[1]?.length ?? 0);
    legacyPrecision ||= digits.length > 32 || Math.abs(power) > 32
      || (power < 0 && BigInt(digits) * 3_600_000n % (10n ** BigInt(-power)) !== 0n);
  }
  const fraction = (match[3]?.split('.')[1] ?? '').replace(/0+$/, '');
  const legacyBand = /[.e]/i.test(match[2]);
  return {
    minutes: hour * 60 + minute + second / 60,
    preserve: legacyPrecision || legacyBand || !!match[4] || fraction.length > 3,
    hasSeconds: second !== 0 || fraction.length > 0 || legacyBand,
    legacyBand,
  };
}

const bands = (list: readonly { start: number; end: number }[] | undefined) => list?.map(b => [b.start, b.end]) ?? null;

function boundedRuleScope(rule: BoundedWorkingTime) {
  return [rule.name, rule.startDate, rule.endDate, rule.recurrence, rule.weekdays];
}

function calendarBaseBandLayout(cal: WorkCalendar) {
  return [
    cal.workDays,
    cal.workTime ? ([1, 2, 3, 4, 5, 6, 7] as const).map(day => bands(cal.workTime!.byWeekday[day])) : null,
    (cal.workingExceptions ?? []).map(e => [e.name, e.startDate, e.endDate, bands(e.bands)]),
  ];
}

export function ifcCalendarBandLayout(cal: WorkCalendar): string {
  return JSON.stringify([
    ...calendarBaseBandLayout(cal),
    ...(cal.boundedWorkingTimes ? [cal.boundedWorkingTimes.map(rule =>
      [...boundedRuleScope(rule), bands(rule.bands)])] : []),
  ]);
}

type BoundClock = NonNullable<WorkCalendar['ifcTimePeriods']>[number];

function savedCalendarBandLayout(cal: WorkCalendar): readonly unknown[] {
  const layout = cal.ifcTimePeriods?.[0]?.layout;
  if (!layout) return [];
  try {
    const saved: unknown = JSON.parse(layout);
    return Array.isArray(saved) ? saved : [];
  } catch { return []; }
}

export function matchesIfcCalendarBaseBandLayout(cal: WorkCalendar): boolean {
  return JSON.stringify(savedCalendarBandLayout(cal).slice(0, 3)) === JSON.stringify(calendarBaseBandLayout(cal));
}

function matchesBoundedClock(cal: WorkCalendar, period: BoundClock, originalRules: readonly unknown[]): boolean {
  const index = /^bounded:(0|[1-9]\d*):(0|[1-9]\d*)$/.exec(period.binding);
  if (!index) return false;
  const ruleIndex = Number(index[1]), bandIndex = Number(index[2]);
  const rule = cal.boundedWorkingTimes?.[ruleIndex];
  const band = rule?.bands?.[bandIndex];
  const original = originalRules[ruleIndex];
  if (!rule?.recurrence || !band || !Array.isArray(original) || !Array.isArray(original[5])) return false;
  if (JSON.stringify(original.slice(0, 5)) !== JSON.stringify(boundedRuleScope(rule))) return false;
  const previous = original[5][bandIndex];
  if (!Array.isArray(previous) || previous[0] !== band.start || previous[1] !== band.end) return false;
  if (period.start !== band.start || period.end !== band.end) return false;
  const start = parseIfcClock(period.startText, true)?.minutes;
  const end = parseIfcClock(period.endText, true)?.minutes;
  return start !== undefined && end !== undefined && start === band.start
    && (end <= start ? end + 1440 : end) === band.end;
}

export function invalidBoundedIfcClock(cal: WorkCalendar): BoundClock | undefined {
  if (!Array.isArray(cal.ifcTimePeriods)) return undefined;
  const periods = cal.ifcTimePeriods.filter(period => typeof period?.binding === 'string' && period.binding.startsWith('bounded:')
    && [period.startText, period.endText].some(text => typeof text === 'string' && text && (parseIfcClock(text, true)?.preserve ?? true)));
  if (periods.length === 0) return undefined;
  const savedRules = savedCalendarBandLayout(cal)[3];
  const originalRules: readonly unknown[] = Array.isArray(savedRules) ? savedRules : [];
  const seen = new Set<string>();
  for (const period of periods) {
    if (seen.has(period.binding) || !matchesBoundedClock(cal, period, originalRules)) return period;
    seen.add(period.binding);
  }
  return undefined;
}
