import { buildWriteIFCInput } from '@/services/documentData';
import { sharedGlobalIds, taskIdsByPath, workplanPathOf } from '@/services/ifc/ifcx/projection';
import type { IfcxPlanningRelation } from '@/services/ifc/ifcx/modelReferences';
import type { DocumentPayload } from './documentContract';
import type { ExternalSourceRead } from './externalSource';
import { ifcxReferencesOf } from './ifcxReferencesOf';

type FileOf = Pick<DocumentPayload, 'filePath' | 'fileHandle' | 'ifcxReferences'>;

export interface OtherPlanning {
  readonly id: string;
  readonly payload: DocumentPayload;
  readonly source: ExternalSourceRead;
}

const inSameFile = (own: FileOf, other: FileOf) => (own.fileHandle !== null
  ? other.fileHandle === own.fileHandle
  : own.filePath !== null && other.fileHandle === null && other.filePath === own.filePath);

export function otherPlanningsOf(own: FileOf, activeId: string, documents: readonly { id: string; payload: DocumentPayload }[]): OtherPlanning[] {
  if (own.ifcxReferences?.planning === undefined) return [];
  return documents.flatMap(({ id, payload }) => id === activeId || payload.ifcxReferences?.planning === undefined || !inSameFile(own, payload) ? []
    : [{ id, payload, source: { projectId: payload.project.id, projectName: payload.project.name, tasks: payload.tasks } }]);
}

export function relationToTaskOf(other: DocumentPayload, taskId: string, sequence: string): IfcxPlanningRelation | null {
  for (const [path, id] of taskIdsByPath({ ...buildWriteIFCInput(other, 'planOnly'), ...other.ifcxReferences })) {
    if (id === taskId) return { sequence, task: path };
  }
  return null;
}

const writeInputOf = (payload: DocumentPayload) => ({ ...buildWriteIFCInput(payload, 'merge'), ...ifcxReferencesOf(payload) });

export function canAddPlanningTo(payload: Pick<DocumentPayload, 'fileFormat' | 'ifcxSource' | 'filePath' | 'fileHandle'>): boolean {
  return payload.fileFormat === 'ifcx' && payload.ifcxSource !== null && (payload.filePath !== null || payload.fileHandle !== null);
}

export function planningAddedTo(own: DocumentPayload, fresh: DocumentPayload, name: string): { own: DocumentPayload; added: DocumentPayload } {
  const ownInput = writeInputOf(own);
  const { own: _own, ...shared } = own.ifcxSource!;
  const ownWithPlanning: DocumentPayload = {
    ...own,
    ifcxSource: shared,
    ifcxReferences: { ...own.ifcxReferences, planning: own.ifcxReferences?.planning ?? workplanPathOf(ownInput) },
  };
  const { sourcePaths, otherImports, libraryItemIds } = own.ifcxReferences ?? {};
  const base: DocumentPayload = {
    ...fresh,
    project: { ...fresh.project, name },
    calendar: structuredClone(own.calendar),
    calendars: structuredClone(own.calendars),
    resources: structuredClone(own.resources),
    filePath: own.filePath,
    fileHandle: own.fileHandle,
    siteFileId: own.siteFileId,
    siteFileVersion: own.siteFileVersion,
    knownTargetFingerprint: own.knownTargetFingerprint,
    fileFormat: 'ifcx',
    autoSaveToFile: false,
    autoSaveStart: 'off',
    isDirty: true,
    ifcGlobalIds: sharedGlobalIds(ownInput),
    ifcxReferences: { ...(sourcePaths ? { sourcePaths } : {}), ...(otherImports ? { otherImports } : {}), ...(libraryItemIds ? { libraryItemIds } : {}) },
  };
  const planning = workplanPathOf(writeInputOf(base));
  const added: DocumentPayload = { ...base, ifcxReferences: { ...base.ifcxReferences, planning } };
  return { own: ownWithPlanning, added: { ...added, ifcxSource: { text: shared.text, opened: writeInputOf(added) } } };
}
