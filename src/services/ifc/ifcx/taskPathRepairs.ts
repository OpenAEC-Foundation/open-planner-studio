import { isRecord } from '@/utils/guards';
import { replacementTaskGlobalId, type IfcPlanningRepair } from '../planningRepairs';
import { pathOfGlobalId } from './identityPath';
import { sourcePathGlobalId } from './pathUuid';
import { ATTRIBUTE } from './profile';

function taskAt(entry: Record<string, unknown>, path: string): { id: string; name: string } | undefined {
  const attributes = entry.attributes;
  if (!isRecord(attributes) || !isRecord(attributes[ATTRIBUTE.activity])) return;
  const own = attributes[ATTRIBUTE.opsTask];
  if (!isRecord(own)) return;
  const id = own.id ?? path;
  if (typeof id !== 'string' || !id) return;
  return { id, name: typeof own.name === 'string' && own.name ? own.name : id };
}

export function repairDuplicateTaskPaths(data: readonly unknown[], projectGlobalId?: string) {
  const firstAt = new Map<string, number>();
  const repeatedIds = new Map<string, Set<string>>();
  const duplicates: { index: number; entry: Record<string, unknown>; path: string; name: string; occurrence: number }[] = [];
  for (let index = 0; index < data.length; index++) {
    const entry = data[index];
    if (!isRecord(entry) || typeof entry.path !== 'string' || !entry.path) continue;
    const path = entry.path;
    const first = firstAt.get(path);
    if (first === undefined) {
      firstAt.set(path, index);
      continue;
    }
    const firstTask = taskAt(data[first] as Record<string, unknown>, path);
    const laterTask = taskAt(entry, path);
    if (!firstTask || !laterTask || laterTask.id === firstTask.id) continue;
    let taskIds = repeatedIds.get(path);
    if (!taskIds) repeatedIds.set(path, taskIds = new Set([firstTask.id]));
    if (taskIds.has(laterTask.id)) continue;
    taskIds.add(laterTask.id);
    duplicates.push({ index, entry, path, name: laterTask.name, occurrence: taskIds.size });
  }
  const originalPaths = new Map<string, string>();
  const repairs: IfcPlanningRepair[] = [];
  if (!duplicates.length) return { data, originalPaths, repairs };
  const used = new Set(Array.from(firstAt.keys(), sourcePathGlobalId));
  if (projectGlobalId) used.add(projectGlobalId);
  const restored = [...data];
  for (const duplicate of duplicates) {
    const from = sourcePathGlobalId(duplicate.path);
    const to = replacementTaskGlobalId(from, duplicate.occurrence, used);
    const path = pathOfGlobalId(to);
    originalPaths.set(path, duplicate.path);
    restored[duplicate.index] = { ...duplicate.entry, path };
    repairs.push({ kind: 'globalId', task: duplicate.name, from, to });
  }
  return { data: restored, originalPaths, repairs };
}
