import { buildWriteIFCInput } from '@/services/documentData';
import { sharedGlobalIds, taskIdsByPath, workplanPathOf } from '@/services/ifc/ifcx/projection';
import type { IfcxPlanningRelation } from '@/services/ifc/ifcx/modelReferences';
import type { DocumentPayload } from './documentContract';
import type { ExternalSourceRead } from './externalSource';
import { ifcxReferencesOf } from './ifcxReferencesOf';
import { continueIfcxModel } from '@/services/ifc/ifcxModelSession';
import type { IfcxSource } from '@/services/ifc/ifcx/ifcxSource';

type FileOf = Pick<DocumentPayload, 'filePath' | 'fileHandle' | 'siteFileId' | 'ifcxReferences'>;

export interface OtherPlanning {
  readonly id: string;
  readonly payload: DocumentPayload;
  readonly source: ExternalSourceRead;
}

const inSameFile = (own: FileOf, other: FileOf) => (own.siteFileId !== null ? other.siteFileId === own.siteFileId
  : own.fileHandle !== null ? other.fileHandle === own.fileHandle
  : own.filePath !== null && other.fileHandle === null && other.siteFileId === null && other.filePath === own.filePath);

const pathsOfTasks = (payload: DocumentPayload) => taskIdsByPath({ ...buildWriteIFCInput(payload, 'planOnly'), ...payload.ifcxReferences });

const inTheFile = (payload: DocumentPayload, path: string) => payload.ifcxSource?.text.includes(JSON.stringify(path)) === true;

export function otherPlanningsOf(own: FileOf, activeId: string, documents: readonly { id: string; payload: DocumentPayload }[]): OtherPlanning[] {
  if (own.ifcxReferences?.planning === undefined) return [];
  return documents.flatMap(({ id, payload }) => {
    const planning = payload.ifcxReferences?.planning;
    if (id === activeId || planning === undefined || !inSameFile(own, payload) || !inTheFile(payload, planning)) return [];
    const saved = new Set([...pathsOfTasks(payload)].flatMap(([path, taskId]) => inTheFile(payload, path) ? [taskId] : []));
    return [{ id, payload, source: { projectId: payload.project.id, projectName: payload.project.name, tasks: payload.tasks.filter(task => saved.has(task.id)) } }];
  });
}

export function relationToTaskOf(other: DocumentPayload, taskId: string, sequence: string): IfcxPlanningRelation | null {
  for (const [path, id] of pathsOfTasks(other)) {
    if (id === taskId && inTheFile(other, path)) return { sequence, task: path, projectId: other.project.id, taskId };
  }
  return null;
}

const writeInputOf = (payload: DocumentPayload) => ({ ...buildWriteIFCInput(payload, 'merge'), ...ifcxReferencesOf(payload) });

export function workplanOf(payload: DocumentPayload): string {
  return payload.ifcxReferences?.planning ?? workplanPathOf(writeInputOf(payload));
}

export function canAddPlanningTo(payload: Pick<DocumentPayload, 'fileFormat' | 'ifcxSource' | 'filePath' | 'fileHandle'>): boolean {
  return payload.fileFormat === 'ifcx' && payload.ifcxSource !== null && (payload.filePath !== null || payload.fileHandle !== null);
}

export function sourceOfUnsavedPlanning(text: string, planning: DocumentPayload): IfcxSource {
  return { text, opened: writeInputOf(planning) };
}

export function planningAddedTo(own: DocumentPayload, fresh: DocumentPayload, name: string): { own: DocumentPayload; added: DocumentPayload } {
  const ownInput = writeInputOf(own);
  const { own: _own, ...shared } = own.ifcxSource!;
  const ownReferences = { ...own.ifcxReferences, planning: own.ifcxReferences?.planning ?? workplanPathOf(ownInput) };
  if (own.ifcxReferences) continueIfcxModel(own.ifcxReferences, ownReferences);
  const ownWithPlanning: DocumentPayload = { ...own, ifcxSource: shared, ifcxReferences: ownReferences };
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
    ifcGlobalIds: sharedGlobalIds(ownInput),
    ifcxReferences: { ...(sourcePaths ? { sourcePaths } : {}), ...(otherImports ? { otherImports } : {}), ...(libraryItemIds ? { libraryItemIds } : {}) },
  };
  const planning = workplanPathOf(writeInputOf(base));
  const added: DocumentPayload = { ...base, ifcxReferences: { ...base.ifcxReferences, planning } };
  return { own: ownWithPlanning, added: { ...added, ifcxSource: sourceOfUnsavedPlanning(shared.text, added) } };
}
