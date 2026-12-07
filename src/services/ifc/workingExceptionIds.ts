export function staleWorkingExceptionIds(ids: Iterable<string>, exceptionRefs: readonly string[]): boolean {
  const refs = new Set(exceptionRefs);
  for (const id of ids) if (!refs.has(id)) return true;
  return false;
}
