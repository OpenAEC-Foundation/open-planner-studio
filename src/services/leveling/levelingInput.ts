import type { LevelingSettings } from '@/types/project';

export function isP6DialogDefaultLeveling(leveling: LevelingSettings): boolean {
  return leveling.preserveScheduledDates === true && leveling.levelAllResources === true
    && leveling.priority?.length === 1 && leveling.priority[0]!.field === 'priority_type'
    && leveling.priority[0]!.direction === 'ASC'
    && (leveling.resources === undefined || leveling.resources.length === 0);
}
