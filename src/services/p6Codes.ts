export function clip(value: string, max: number, counter: { truncated: number }): string {
  const chars = Array.from(value);
  if (chars.length <= max) return value;
  counter.truncated++;
  return chars.slice(0, max).join('');
}

export function normalizeCode(value: string | undefined): string {
  return (value ?? '').replace(/[\t\r\n]+/g, ' ').trim();
}

export function uniqueCode(
  raw: string | undefined, max: number, used: Set<string>, fallback: () => string,
  counter: { truncated: number }, changes: { changed: number },
): string {
  let code = clip(normalizeCode(raw), max, counter);
  if (!code || used.has(code)) {
    const base = code || fallback();
    let n = code ? 2 : 1;
    let candidate = code ? '' : clipChars(base, max);
    while (!candidate || used.has(candidate)) {
      const suffix = `-${n++}`;
      candidate = `${clipChars(base, Math.max(1, max - suffix.length))}${suffix}`;
    }
    code = candidate;
    changes.changed++;
  }
  used.add(code);
  return code;
}

export function clipChars(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length <= max ? value : chars.slice(0, max).join('');
}

export function codesKeepingOwn<T extends { id: string; wbsCode: string }>(
  items: readonly T[], max: number, fallback: (item: T) => string,
  counter: { truncated: number }, changes: { changed: number },
): Map<string, string> {
  const codes = new Map<string, string>();
  const used = new Set<string>();
  for (const item of items) {
    const own = normalizeCode(item.wbsCode);
    if (!own || Array.from(own).length > max || used.has(own)) continue;
    used.add(own);
    codes.set(item.id, own);
  }
  for (const item of items) {
    if (!codes.has(item.id)) codes.set(item.id, uniqueCode(item.wbsCode, max, used, () => fallback(item), counter, changes));
  }
  return codes;
}
