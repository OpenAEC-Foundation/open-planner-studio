import { clockToMinutes } from '@/services/subdayIo';
import { parseIfcClock } from './ifcClock';
import { parseStepRef } from './stepCharClasses';
import { decodeQuotedSegments, stepStringEnd, unquoteStepToken } from './stepLexical';

export interface StepRecord {
  readonly type: string;
  readonly args: readonly string[];
}

declare const decodedArgs: unique symbol;

export type StepLookup<R extends StepRecord = StepRecord> = ((id: string) => R | undefined) & { readonly [decodedArgs]: true };

export function lookupOfDecodedRecords<R extends StepRecord>(get: (id: string) => R | undefined): StepLookup<R> {
  return get as StepLookup<R>;
}

export function lookupOfStepTokens(get: (id: string) => StepRecord | undefined): StepLookup {
  return lookupOfDecodedRecords(id => {
    const record = get(id);
    if (!record || !record.args.some(arg => arg.includes('\\'))) return record;
    return { type: record.type, args: record.args.map(arg => arg.includes('\\') ? decodeQuotedSegments(arg) : arg) };
  });
}

export function stepAggregateMembers(token: string | undefined): string[] {
  const text = (token ?? '').trim();
  const last = text.length - 1;
  if (last < 1 || text.charCodeAt(0) !== 0x28 || text.charCodeAt(last) !== 0x29) return [];
  const members: string[] = [];
  let depth = 0;
  let start = 1;
  for (let i = 1; i < last; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x27) {
      const close = stepStringEnd(text, i);
      if (close < 0) return [];
      i = close;
    } else if (c === 0x28) depth++;
    else if (c === 0x29) depth--;
    else if (c === 0x2c && depth === 0) {
      members.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = text.slice(start, last).trim();
  if (tail || members.length > 0) members.push(tail);
  return members;
}

export function stepAggregateRefs(token: string | undefined): string[] {
  const refs: string[] = [];
  for (const member of stepAggregateMembers(token)) {
    const ref = parseStepRef(member);
    if (ref !== null) refs.push(ref);
  }
  return refs;
}

export function timePeriodMembers(rec: StepRecord): (string | null)[] {
  return stepAggregateMembers(rec.args[7]).map(parseStepRef);
}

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
export const WEEKLY_WORK_RECURRENCE = 'WEEKLY';

export function regularWorkRecurrence(rec: StepRecord): { recurrence: 'DAILY' | 'WEEKLY'; weekdays?: number[] } | null {
  const recurrence = rec.args[0]?.toUpperCase();
  const isSet = (i: number) => !!rec.args[i] && rec.args[i] !== '$';
  if ([1, 3, 4, 6].some(isSet) || (isSet(5) && Number(rec.args[5]) !== 1)) return null;
  if (recurrence === '.DAILY.' && !isSet(2)) return { recurrence: DAILY_WORK_RECURRENCE };
  if (recurrence !== '.WEEKLY.') return null;
  const weekdays = parseIntList(rec.args[2] ?? '');
  if (weekdays.length === 0 || weekdays.some(day => day < 1 || day > 7)) return null;
  return { recurrence: WEEKLY_WORK_RECURRENCE, weekdays: [...new Set(weekdays)].sort((a, b) => a - b) };
}

export function periodMinutes(text: string, clock = parseIfcClock(text)): number | null {
  return clock?.minutes ?? clockToMinutes(text);
}

export function recurrencePeriods<R extends StepRecord, P>(rec: StepRecord, get: StepLookup<R>, read: (period: R) => P | null): P[] {
  const out: P[] = [];
  for (const ref of timePeriodMembers(rec)) {
    const period = ref === null ? undefined : get(ref);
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
