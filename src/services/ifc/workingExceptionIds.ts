import { parseStepRef, parseStepRefs } from './stepCharClasses';
import {
  DAILY_WORK_RECURRENCE, recurrencePeriods, regularWorkRecurrence, usablePeriod, workTimeDateRange,
  type StepLookup, type StepRecord,
} from './workTimeRead';

export type { StepLookup, StepRecord } from './workTimeRead';

function recurrenceOf(id: string, get: StepLookup): { readonly time: StepRecord; readonly pattern: StepRecord } | undefined {
  const time = get(id);
  if (time?.type !== 'IFCWORKTIME') return undefined;
  const ref = parseStepRef(time.args[3] ?? '');
  const pattern = ref === null ? undefined : get(ref);
  return pattern?.type === 'IFCRECURRENCEPATTERN' ? { time, pattern } : undefined;
}

export function hasWorkingTime(id: string, get: StepLookup): boolean {
  const found = recurrenceOf(id, get);
  if (!found) return false;
  const { pattern } = found;
  return recurrencePeriods(pattern, get, usablePeriod).length > 0
    || (pattern.args[0] === '.DAILY.' && (pattern.args[7] ?? '$') === '$');
}

export function legacyWorkingException(id: string, get: StepLookup): boolean {
  const found = recurrenceOf(id, get);
  if (!found || workTimeDateRange(found.time) === null) return false;
  const { pattern } = found;
  if (regularWorkRecurrence(pattern)?.recurrence !== DAILY_WORK_RECURRENCE) return false;
  const periods = pattern.args[7] ?? '$';
  if (periods === '$') return true;
  const refs = parseStepRefs(periods);
  return refs.length > 0 && recurrencePeriods(pattern, get, usablePeriod).length === refs.length;
}

export function workingExceptionIdsNeedRepair(ids: Iterable<string>, exceptionRefs: readonly string[], get: StepLookup): boolean {
  const refs = new Set(exceptionRefs);
  for (const id of ids) if (!refs.has(id) || !hasWorkingTime(id, get)) return true;
  return false;
}

export function repairedWorkingExceptionRefs(ids: ReadonlySet<string>, exceptionRefs: readonly string[], get: StepLookup): string[] {
  return exceptionRefs.filter(ref => ids.has(ref) ? hasWorkingTime(ref, get) : legacyWorkingException(ref, get));
}

export function workingExceptionIdListMatches(
  source: readonly string[], out: readonly number[], exceptionRefs: readonly string[],
  get: StepLookup, allowed: (ref: string) => readonly number[],
): boolean {
  const expected = workingExceptionIdsNeedRepair(source, exceptionRefs, get)
    ? repairedWorkingExceptionRefs(new Set(source), exceptionRefs, get) : source;
  return out.length === expected.length && expected.every((ref, i) => allowed(ref).includes(out[i]));
}
