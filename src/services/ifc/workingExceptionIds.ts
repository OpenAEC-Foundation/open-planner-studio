export function workingExceptionIdsNeedRepair(
  ids: Iterable<string>, exceptionRefs: readonly string[], workingShaped: (ref: string) => boolean,
): boolean {
  const refs = new Set(exceptionRefs);
  for (const id of ids) if (!refs.has(id) || !workingShaped(id)) return true;
  return false;
}

export function workingExceptionIdListMatches(
  source: readonly string[], out: readonly number[], exceptionRefs: readonly string[],
  workingShaped: (ref: string) => boolean, allowed: (ref: string) => readonly number[],
): boolean {
  if (!workingExceptionIdsNeedRepair(source, exceptionRefs, workingShaped)) {
    return source.length === out.length && source.every((ref, i) => allowed(ref).includes(out[i]));
  }
  const working = exceptionRefs.filter(workingShaped);
  return out.length === working.length && working.every((ref, i) => allowed(ref).includes(out[i]));
}
