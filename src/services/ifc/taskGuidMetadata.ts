import { isRecord } from '@/utils/guards';
import { PSET, PROP } from './ifcPsets';

export const taskGuidMetadataProperties = [
  { pset: PSET.TaskTypes, property: PROP.TaskTypes.TaskTypes, kind: 'taskTypes' },
  { pset: PSET.Baselines, property: PROP.Baselines.TaskGuids, kind: 'baselineGuids' },
] as const;

export type TaskGuidMetadataKind = typeof taskGuidMetadataProperties[number]['kind'];

export function readTaskGuidMetadata(raw: unknown, kind: TaskGuidMetadataKind) {
  if (typeof raw !== 'string') return undefined;
  try {
    const data: unknown = JSON.parse(raw);
    if (!isRecord(data)) return undefined;
    const guids = kind === 'taskTypes' ? data.taskTypeIds : data;
    return isRecord(guids) ? { data, guids } : undefined;
  } catch {
    return undefined;
  }
}

export function baselineTaskIdForRepair(rowId: string, guid: string, linked: string | undefined,
  original: string | undefined, repaired: boolean, shared: boolean): string | undefined {
  return (shared && original === guid) || (linked === undefined && repaired) ? rowId : linked;
}

export function baselineRowIds(raw: string): string[] | undefined {
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return undefined;
    return data.flatMap(baseline => isRecord(baseline) && Array.isArray(baseline.tasks)
      ? baseline.tasks.flatMap(row => isRecord(row) && typeof row.taskId === 'string' ? [row.taskId] : [])
      : []);
  } catch {
    return undefined;
  }
}
