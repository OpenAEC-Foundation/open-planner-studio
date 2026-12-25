import { buildWriteIFCInput } from '@/services/documentData';
import { taskIdsByPath } from '@/services/ifc/ifcx/projection';
import type { IfcxPlanningRelation } from '@/services/ifc/ifcx/modelReferences';
import type { DocumentPayload } from './documentContract';
import type { ExternalSourceRead } from './externalSource';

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
