import type { LevelingOptions, LevelingResult } from '@/engine/scheduler/ResourceLeveler';
import type { AppState } from './appStore';

const BASIS = ['tasks', 'sequences', 'resources', 'assignments', 'calendar', 'calendars', 'cpmResult', 'project'] as const;

type Basis = Pick<AppState, typeof BASIS[number]>;

let kept: { basis: Basis; options: string; result: LevelingResult } | null = null;

function optionsKey(options: LevelingOptions): string {
  return JSON.stringify({ ...options, resourceIds: options.resourceIds ? [...options.resourceIds].sort() : undefined });
}

export function keepLevelingResult(basis: Basis, options: LevelingOptions, result: LevelingResult): void {
  kept = { basis: Object.fromEntries(BASIS.map((key) => [key, basis[key]])) as Basis, options: optionsKey(options), result };
}

export function keptLevelingResult(state: Basis, options: LevelingOptions): LevelingResult | null {
  if (!kept || kept.options !== optionsKey(options) || !BASIS.every((key) => kept!.basis[key] === state[key])) return null;
  return kept.result;
}
