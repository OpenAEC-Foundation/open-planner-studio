export interface StepRecord {
  readonly type: string;
  readonly args: readonly string[];
}

export type StepLookup = (id: string) => StepRecord | undefined;

const REF = /^#(\w+)$/;
const REF_LIST = /^\(\s*#\w+(\s*,\s*#\w+)*\s*\)$/;

function recurrenceOf(id: string, get: StepLookup): { readonly time: StepRecord; readonly pattern: StepRecord } | undefined {
  const time = get(id);
  if (time?.type !== 'IFCWORKTIME') return undefined;
  const ref = REF.exec(time.args[3]?.trim() ?? '')?.[1];
  const pattern = ref === undefined ? undefined : get(ref);
  return pattern?.type === 'IFCRECURRENCEPATTERN' ? { time, pattern } : undefined;
}

export function hasWorkingTime(id: string, get: StepLookup): boolean {
  const found = recurrenceOf(id, get);
  if (!found) return false;
  const { args } = found.pattern;
  return (args[7]?.trim() ?? '$') !== '$' || args[0]?.trim() === '.DAILY.';
}

export function legacyWorkingException(id: string, get: StepLookup): boolean {
  const found = recurrenceOf(id, get);
  if (!found) return false;
  const { args } = found.pattern;
  if (args.length !== 8 || args[0].trim() !== '.DAILY.') return false;
  for (let k = 1; k < 7; k++) if (args[k].trim() !== '$') return false;
  const periods = args[7].trim();
  const date = (token: string | undefined) => token?.trim().startsWith("'") === true;
  return (periods === '$' || REF_LIST.test(periods)) && date(found.time.args[4]) && date(found.time.args[5]);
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
