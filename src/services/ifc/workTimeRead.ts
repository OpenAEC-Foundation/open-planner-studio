import { clockToMinutes } from '@/services/subdayIo';
import { parseIfcClock } from './ifcClock';
import { parseStepRefs } from './stepCharClasses';
import { unquoteStepToken } from './stepLexical';

export interface StepRecord {
  readonly type: string;
  readonly args: readonly string[];
}

export type StepLookup = (id: string) => StepRecord | undefined;

export function stepTextToken(s: string): string {
  return s.startsWith("'") && s.endsWith("'") ? unquoteStepToken(s) : s;
}

export function ifcDateToken(s: string | undefined): string | undefined {
  return s && s !== '$' ? stepTextToken(s).substring(0, 10) : undefined;
}

export function workTimeDateRange(wt: StepRecord): { startDate: string; endDate: string } | null {
  const start = ifcDateToken(wt.args[4]);
  const end = ifcDateToken(wt.args[5]);
  if (!start && !end) return null;
  return { startDate: start ?? end!, endDate: end ?? start! };
}

export function parseIntList(s: string): number[] {
  const inner = (s || '').trim().replace(/^\(|\)$/g, '');
  if (!inner) return [];
  return inner.split(',').map(x => parseInt(x.trim(), 10)).filter(Number.isFinite);
}

export const DAILY_WORK_RECURRENCE = 'DAILY';

export function regularWorkRecurrence(rec: StepRecord): { recurrence: 'DAILY' | 'WEEKLY'; weekdays?: number[] } | null {
  const recurrence = rec.args[0]?.toUpperCase();
  const isSet = (i: number) => !!rec.args[i] && rec.args[i] !== '$';
  if ([1, 3, 4, 6].some(isSet) || (isSet(5) && Number(rec.args[5]) !== 1)) return null;
  if (recurrence === '.DAILY.' && !isSet(2)) return { recurrence: DAILY_WORK_RECURRENCE };
  if (recurrence !== '.WEEKLY.') return null;
  const weekdays = parseIntList(rec.args[2] ?? '');
  if (weekdays.length === 0 || weekdays.some(day => day < 1 || day > 7)) return null;
  return { recurrence: 'WEEKLY', weekdays: [...new Set(weekdays)].sort((a, b) => a - b) };
}

export function periodMinutes(text: string, clock = parseIfcClock(text)): number | null {
  return clock?.minutes ?? clockToMinutes(text);
}

export function recurrencePeriods<R extends StepRecord, P>(rec: StepRecord, get: (id: string) => R | undefined, read: (period: R) => P | null): P[] {
  const out: P[] = [];
  for (const ref of parseStepRefs(rec.args[7] || '')) {
    const period = get(ref);
    if (period?.type !== 'IFCTIMEPERIOD') continue;
    const value = read(period);
    if (value) out.push(value);
  }
  return out;
}

export function usablePeriod(period: StepRecord): StepRecord | null {
  return periodMinutes(stepTextToken(period.args[0] || '')) !== null && periodMinutes(stepTextToken(period.args[1] || '')) !== null
    ? period : null;
}
