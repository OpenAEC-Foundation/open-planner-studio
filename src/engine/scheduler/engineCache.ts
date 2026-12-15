import type { CalendarEngine } from './CalendarEngine';

export function cachedCalendarEngine(
  cache: Map<string, CalendarEngine>,
  key: string,
  create: () => CalendarEngine,
): CalendarEngine {
  let engine = cache.get(key);
  if (!engine) {
    engine = create();
    cache.set(key, engine);
  }
  return engine;
}
