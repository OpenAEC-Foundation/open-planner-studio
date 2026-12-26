import { buildWriteIFCInput } from '@/services/documentData';
import { isRecord } from '@/utils/guards';
import { sharedGlobalIds, taskIdsByPath, workplanPathOf } from '@/services/ifc/ifcx/projection';
import type { IfcxPlanningRelation } from '@/services/ifc/ifcx/modelReferences';
import type { DocumentPayload } from './documentContract';
import type { ExternalSourceRead } from './externalSource';
import { ifcxReferencesOf } from './ifcxReferencesOf';
import { continueIfcxModel } from '@/services/ifc/ifcxModelSession';
import type { IfcxSource } from '@/services/ifc/ifcx/ifcxSource';
import { markDocumentUnsaved } from './documentEdited';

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

const pathsByText = new Map<string, ReadonlySet<string>>();

function pathsInFile(text: string): ReadonlySet<string> {
  const known = pathsByText.get(text);
  if (known) return known;
  const data = (JSON.parse(text.replace(/^\uFEFF/, '')) as { data?: unknown }).data;
  const paths = new Set(Array.isArray(data) ? data.flatMap(entry => isRecord(entry) && typeof entry.path === 'string' ? [entry.path] : []) : []);
  if (pathsByText.size >= 4) pathsByText.delete(pathsByText.keys().next().value!);
  pathsByText.set(text, paths);
  return paths;
}

const inTheFile = (payload: DocumentPayload, path: string) => payload.ifcxSource ? pathsInFile(payload.ifcxSource.text).has(path) : false;

function savedPlanningsOf(own: FileOf, activeId: string, documents: readonly { id: string; payload: DocumentPayload }[]) {
  if (own.ifcxReferences?.planning === undefined) return [];
  return documents.flatMap(({ id, payload }) => {
    const planning = payload.ifcxReferences?.planning;
    return id === activeId || planning === undefined || !inSameFile(own, payload) || !inTheFile(payload, planning) ? [] : [{ id, payload, planning }];
  });
}

export function otherWorkplansOf(own: FileOf, activeId: string, documents: readonly { id: string; payload: DocumentPayload }[]): string[] {
  return savedPlanningsOf(own, activeId, documents).map(({ planning }) => planning);
}

export function otherPlanningsOf(own: FileOf, activeId: string, documents: readonly { id: string; payload: DocumentPayload }[]): OtherPlanning[] {
  return savedPlanningsOf(own, activeId, documents).map(({ id, payload }) => {
    const saved = new Set([...pathsOfTasks(payload)].flatMap(([path, taskId]) => inTheFile(payload, path) ? [taskId] : []));
    return { id, payload, source: { projectId: payload.project.id, projectName: payload.project.name, tasks: payload.tasks.filter(task => saved.has(task.id)) } };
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

export function sourceOfUnsavedPlanning({ text, mergedText, utf8Bom }: IfcxSource, planning: DocumentPayload): IfcxSource {
  return { text: mergedText ?? text, utf8Bom, opened: writeInputOf(planning) };
}

export function planningStartedIn(file: DocumentPayload, fresh: DocumentPayload): DocumentPayload {
  const { sourcePaths, otherImports, libraryItemIds } = file.ifcxReferences ?? {};
  const base: DocumentPayload = {
    ...fresh,
    calendar: structuredClone(file.calendar),
    calendars: structuredClone(file.calendars),
    resources: structuredClone(file.resources),
    filePath: file.filePath,
    fileHandle: file.fileHandle,
    siteFileId: file.siteFileId,
    siteFileVersion: file.siteFileVersion,
    knownTargetFingerprint: file.knownTargetFingerprint,
    fileFormat: 'ifcx',
    autoSaveToFile: false,
    autoSaveStart: 'off',
    ifcGlobalIds: sharedGlobalIds(writeInputOf(file)),
    ifcxReferences: { ...(sourcePaths ? { sourcePaths } : {}), ...(otherImports ? { otherImports } : {}), ...(libraryItemIds ? { libraryItemIds } : {}) },
  };
  return { ...base, ifcxReferences: { ...base.ifcxReferences, planning: workplanPathOf(writeInputOf(base)) } };
}

export function planningAddedTo(own: DocumentPayload, fresh: DocumentPayload, name: string): { own: DocumentPayload; added: DocumentPayload } {
  const { own: _own, ...shared } = own.ifcxSource!;
  const ownReferences = { ...own.ifcxReferences, planning: own.ifcxReferences?.planning ?? workplanPathOf(writeInputOf(own)) };
  if (own.ifcxReferences) continueIfcxModel(own.ifcxReferences, ownReferences);
  const ownWithPlanning: DocumentPayload = { ...own, ifcxSource: shared, ifcxReferences: ownReferences };
  const started = planningStartedIn(own, { ...fresh, project: { ...fresh.project, name } });
  const added = { ...started, ifcxSource: sourceOfUnsavedPlanning(shared, started) };
  markDocumentUnsaved(added);
  return { own: ownWithPlanning, added };
}
