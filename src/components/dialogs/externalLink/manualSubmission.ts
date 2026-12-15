import type { ExternalLink } from '@/types/task';
import type { Direction, RelType } from './types';

export interface ManualExternalLinkSubmission {
  existing?: ExternalLink;
  direction: Direction;
  relType: RelType;
  lag: Pick<ExternalLink, 'lagDays' | 'lagMinutes'>;
  projectId: string;
  taskId: string;
  taskName: string;
  anchor: string;
  anchorTouched: boolean;
}

/** Bouwt de handmatige submitwaarde zonder oude bronvelden stil door een nieuwe identiteit te mengen. */
export function buildManualExternalLinkSubmission({
  existing, direction, relType, lag, projectId, taskId, taskName, anchor, anchorTouched,
}: ManualExternalLinkSubmission): Omit<ExternalLink, 'id'> {
  const normalizedProjectId = projectId.trim();
  const normalizedTaskId = taskId.trim();
  const normalizedTaskName = taskName.trim();
  const sameIdentity = existing?.sourceRef.projectId === normalizedProjectId
    && existing.sourceRef.taskId === normalizedTaskId;
  const sourceRef: ExternalLink['sourceRef'] = sameIdentity && existing
    ? {
        projectId: normalizedProjectId,
        ...(existing.sourceRef.projectName ? { projectName: existing.sourceRef.projectName } : {}),
        taskId: normalizedTaskId,
        ...(normalizedTaskName ? { taskName: normalizedTaskName } : {}),
        ...(existing.sourceRef.filePath ? { filePath: existing.sourceRef.filePath } : {}),
        ...(existing.sourceRef.siteFileId ? { siteFileId: existing.sourceRef.siteFileId } : {}),
      }
    : {
        projectId: normalizedProjectId,
        taskId: normalizedTaskId,
        ...(normalizedTaskName ? { taskName: normalizedTaskName } : {}),
      };
  // De herkomst (keuze 4) hoort bij het anker: blijft het anker uit de bron staan, dan blijft ook zijn
  // herkomst. Vult de planner zelf een anker in, dan komt het niet meer uit een versie van de bron.
  const keepProvenance = !!existing && sameIdentity && !anchorTouched;
  return {
    direction, relType, ...lag,
    anchorDate: existing && !anchorTouched
      ? (sameIdentity ? existing.anchorDate : '')
      : anchor,
    sourceRef,
    sourceMissing: sameIdentity && existing ? existing.sourceMissing : true,
    ...(keepProvenance && existing.sourceVersion !== undefined ? { sourceVersion: existing.sourceVersion } : {}),
    ...(keepProvenance && existing.anchorReadAt !== undefined ? { anchorReadAt: existing.anchorReadAt } : {}),
  };
}
