import { sameValue } from './sameValue';

type SentAlongWith = Readonly<Record<string, readonly string[]>>;

export function withoutRepeated<T extends object>(sent: T, shown: object, sentAlongWith: SentAlongWith = {}): Partial<T> {
  const current = shown as Record<string, unknown>;
  const entries = Object.entries(sent);
  const changed = new Set(entries.filter(([key, value]) => !sameValue(value ?? null, current[key] ?? null)).map(([key]) => key));
  return Object.fromEntries(entries.filter(([key]) =>
    changed.has(key) || (sentAlongWith[key] ?? []).some(other => changed.has(other)))) as Partial<T>;
}
