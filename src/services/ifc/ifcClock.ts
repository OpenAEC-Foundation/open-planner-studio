import type { BoundedWorkingTime, WorkCalendar } from '@/types/calendar';

interface IfcClock { minutes: number; preserve: boolean; hasSeconds: boolean; legacyBand: boolean; zoned: boolean; twelveHour: boolean }

const TWELVE_HOUR_CLOCK = /^(0?[1-9]|1[0-2])(:\d{2}(?::\d{2}(?:\.\d+)?)?)\s*([ap])\.?m\.?$/i;

export function parseIfcClock(text: string, strictOffset = false): IfcClock | null {
  const twelveHour = TWELVE_HOUR_CLOCK.exec(text);
  if (twelveHour) {
    const [, hour, rest, half] = twelveHour;
    const clock = parseIfcClock(`${Number(hour) % 12 + (half.toLowerCase() === 'p' ? 12 : 0)}${rest}`);
    return clock && { ...clock, preserve: true, twelveHour: true };
  }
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
    zoned: !!offset,
    twelveHour: false,
  };
}

const bands = (list: readonly { start: number; end: number }[] | undefined) => list?.map(b => [b.start, b.end]) ?? null;

function boundedRuleScope(rule: BoundedWorkingTime) {
  return [rule.name, rule.startDate, rule.endDate, rule.recurrence, rule.weekdays];
}

const ruleLayout = (rule: BoundedWorkingTime) => [...boundedRuleScope(rule), bands(rule.bands)];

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
    ...(cal.boundedWorkingTimes ? [cal.boundedWorkingTimes.map(ruleLayout)] : []),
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
  const start = period.startText === '' ? band.start : parseIfcClock(period.startText, true)?.minutes;
  const end = period.endText === '' ? band.end : parseIfcClock(period.endText, true)?.minutes;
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

const ruleWeekdays = (rule: BoundedWorkingTime) => rule.weekdays ? [...new Set(rule.weekdays)].sort((a, b) => a - b) : null;
const ruleIdentity = (rule: BoundedWorkingTime) => [rule.name, rule.recurrence, ruleWeekdays(rule)];
const orderedRuleBands = (rule: BoundedWorkingTime) =>
  bands(rule.bands)?.sort(([aStart, aEnd], [bStart, bEnd]) => aStart - bStart || aEnd - bEnd) ?? null;
const ruleTiming = (rule: BoundedWorkingTime) => [rule.startDate, rule.endDate, rule.recurrence, orderedRuleBands(rule)];
const ruleSchedule = (rule: BoundedWorkingTime) => [...ruleTiming(rule), ruleWeekdays(rule)];
const ruleWithoutWeekdays = (rule: BoundedWorkingTime) => [rule.name, ...ruleTiming(rule)];
const ruleNameAndBands = (rule: BoundedWorkingTime) => [rule.name, rule.recurrence, orderedRuleBands(rule)];
const ruleNameAndDates = (rule: BoundedWorkingTime) => [rule.name, rule.recurrence, rule.startDate, rule.endDate];
const ruleDatesAndWeekdays = (rule: BoundedWorkingTime) => [rule.recurrence, rule.startDate, rule.endDate, ruleWeekdays(rule)];

function groupRules(rules: readonly BoundedWorkingTime[], pending: ReadonlySet<number>, key: (rule: BoundedWorkingTime) => unknown) {
  const groups = new Map<string, number[]>();
  for (const index of pending) {
    const label = JSON.stringify(key(rules[index]));
    const group = groups.get(label);
    if (group) group.push(index);
    else groups.set(label, [index]);
  }
  return groups;
}

type BoundedBand = NonNullable<BoundedWorkingTime['bands']>[number];

const sameBand = (a: BoundedBand, b: BoundedBand) => a.start === b.start && a.end === b.end;
const sharesBandBoundary = (a: BoundedBand, b: BoundedBand) => a.start === b.start || a.end === b.end;

function editedBandIndex(
  original: BoundedBand, previous: readonly BoundedBand[], next: readonly BoundedBand[],
): number | undefined | null {
  const exact = next.flatMap((band, index) => sameBand(original, band) ? [index] : []);
  if (exact.length > 0) return exact.length === 1 ? exact[0] : null;
  const partial = next.flatMap((band, index) =>
    sharesBandBoundary(original, band) && !previous.some(old => sameBand(old, band)) ? [index] : []);
  if (partial.length !== 1) return partial.length === 0 ? undefined : null;
  const index = partial[0];
  const possibleOrigins = previous.filter(band =>
    sharesBandBoundary(band, next[index]) && !next.some(candidate => sameBand(band, candidate)));
  return possibleOrigins.length === 1 ? index : null;
}

export function reconcileBoundedIfcClocks(cal: WorkCalendar, next: readonly BoundedWorkingTime[]): BoundClock[] | null | undefined {
  const previous = cal.boundedWorkingTimes ?? [];
  const periods = cal.ifcTimePeriods ?? [];
  const bounded = periods.filter(period => period.binding.startsWith('bounded:'));
  if (!bounded.length || JSON.stringify(previous.map(ruleLayout)) === JSON.stringify(next.map(ruleLayout))) return undefined;

  const pendingPrevious = new Set(previous.map((_, index) => index));
  const pendingNext = new Set(next.map((_, index) => index));
  const owners = new Set(bounded.map(period => Number(period.binding.split(':')[1])));
  const destinations = new Map<number, number>();
  const matchPasses = [
    { key: ruleLayout, mustBeUnique: true },
    { key: boundedRuleScope, mustBeUnique: false },
    { key: ruleSchedule, mustBeUnique: true },
    { key: ruleNameAndDates, mustBeUnique: false },
    { key: (rule: BoundedWorkingTime) => [...ruleIdentity(rule), bands(rule.bands)], mustBeUnique: false },
    { key: ruleIdentity, mustBeUnique: true },
    { key: ruleWithoutWeekdays, mustBeUnique: true },
    { key: ruleNameAndBands, mustBeUnique: true },
    { key: ruleNameAndDates, mustBeUnique: true },
    { key: ruleDatesAndWeekdays, mustBeUnique: true },
  ];
  for (const { key, mustBeUnique } of matchPasses) {
    const older = groupRules(previous, pendingPrevious, key);
    const newer = groupRules(next, pendingNext, key);
    for (const [label, from] of older) {
      const to = newer.get(label);
      if (!to) continue;
      if (from.length !== 1 || to.length !== 1) {
        if (mustBeUnique && from.some(index => owners.has(index))) return null;
        continue;
      }
      destinations.set(from[0], to[0]);
      pendingPrevious.delete(from[0]);
      pendingNext.delete(to[0]);
    }
  }

  const saved = savedCalendarBandLayout(cal);
  const oldRules: readonly unknown[] = Array.isArray(saved[3]) ? saved[3] : [];
  const rebound: BoundClock[] = periods.filter(period => !period.binding.startsWith('bounded:'));
  const used = new Set<string>();
  for (const period of bounded) {
    const [, from] = period.binding.split(':');
    const origin = Number(from);
    const destination = destinations.get(origin);
    if (destination === undefined) continue;
    const nextBands = next[destination].bands ?? [];
    const index = editedBandIndex(period, previous[origin].bands ?? [], nextBands);
    if (index === null) return null;
    if (index === undefined) continue;
    const binding = `bounded:${destination}:${index}`;
    if (used.has(binding) || !matchesBoundedClock(cal, period, oldRules)) return null;
    const { start, end } = nextBands[index];
    const startText = start === period.start ? period.startText : '';
    const endText = end === period.end ? period.endText : '';
    if (!startText && !endText) continue;
    used.add(binding);
    rebound.push({ ...period, binding, start, end, startText, endText });
  }

  const layout = JSON.stringify([...saved.slice(0, 3), next.map(ruleLayout)]);
  return rebound.map(({ layout: _layout, ...period }, index) => index === 0 ? { ...period, layout } : period);
}
