import { externalSourceKey, externalSourceScope, refreshExternalAnchors, type ExternalSourceDoc, type ExternalSourceLocator } from '@/engine/externalLinks';
import { externalAnchorChanges, type ExternalAnchorChange } from '@/engine/externalRefreshPreview';
import { planningRelationLookup } from '@/services/ifc/ifcx/modelReferences';
import type { Task } from '@/types/task';
import { normalizeExternalSourcePath } from '@/engine/taskGrid/relationFormat';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { parseOpenedFile } from '@/services/formatRegistry';
import { activeImportResult, type ImportLabels } from '@/services/importTypes';
import { basename } from '@/utils/filePath';
import { recordById } from '@/utils/collections';
import type { DocumentPayload } from './documentContract';
import { externalSourceFromImport, type ExternalSourceRead } from './externalSource';
import { buildWriteIFCInput } from './ifcSaveInput';

interface OpenDocumentForSource {
  id: string;
  payload: Pick<DocumentPayload, 'filePath' | 'siteFileId' | 'project' | 'isDirty' | 'ifcxReferences'>;
}

export function openSourceDocument<T extends OpenDocumentForSource>(
  locator: ExternalSourceLocator,
  docs: readonly T[],
  activeDocumentId: string,
): T | null {
  const matches = openSourceDocuments(locator, docs, activeDocumentId);
  if (matches.length === 1) return matches[0];
  const plannings = matches.filter(isOnePlanning);
  return plannings.length > 0 && plannings.length === matches.length ? plannings.find(doc => doc.payload.isDirty) ?? plannings[0] : null;
}

export function openSourceDocuments<T extends OpenDocumentForSource>(locator: ExternalSourceLocator, docs: readonly T[], activeDocumentId: string): T[] {
  return docs.filter(doc => doc.id !== activeDocumentId && documentIsSource(locator, doc.payload));
}

export const isOnePlanning = (doc: Pick<OpenDocumentForSource, 'payload'>) => doc.payload.ifcxReferences?.planning !== undefined;

export function withOpenPlannings(saved: ExternalSourceRead, open: readonly ExternalSourceRead[]): ExternalSourceRead {
  const openIds = new Set(open.flatMap(source => source.tasks.map(task => task.id)));
  const { version: _version, ...read } = saved;
  return {
    ...read,
    tasks: [...open.flatMap(source => source.tasks), ...saved.tasks.filter(task => !openIds.has(task.id))],
    lateDatesInFile: Object.assign(recordById(), saved.lateDatesInFile, ...open.map(source => source.lateDatesInFile)),
    ...(open[0]?.readAt !== undefined ? { readAt: open[0].readAt } : {}),
  };
}

function documentIsSource(locator: ExternalSourceLocator, payload: OpenDocumentForSource['payload']): boolean {
  const siteFileId = payload.siteFileId?.trim();
  if (locator.kind === 'site') return !!siteFileId && siteFileId === locator.siteFileId;
  if (siteFileId) return false;
  if (locator.kind === 'path') {
    const wanted = normalizeExternalSourcePath(locator.filePath);
    return wanted !== null && !!payload.filePath && normalizeExternalSourcePath(payload.filePath) === wanted;
  }
  return !!payload.filePath && payload.project.id === locator.projectId;
}

export function openSourceName(locator: ExternalSourceLocator, payload: Pick<DocumentPayload, 'filePath' | 'project'>): string {
  if (locator.kind === 'path') return basename(locator.filePath);
  return payload.filePath ? basename(payload.filePath) : payload.project.name;
}

interface UnsavedOpenSource {
  key: string;
  fileName: string;
}

export function unsavedOpenSources(
  locators: readonly ExternalSourceLocator[],
  docs: readonly OpenDocumentForSource[],
  activeDocumentId: string,
): UnsavedOpenSource[] {
  const out: UnsavedOpenSource[] = [];
  const seen = new Set<string>();
  for (const locator of locators) {
    const key = externalSourceKey(locator);
    if (key === null || seen.has(key)) continue;
    seen.add(key);
    const doc = openSourceDocument(locator, docs, activeDocumentId);
    if (!doc || !doc.payload.isDirty) continue;
    out.push({ key, fileName: openSourceName(locator, doc.payload) });
  }
  return out;
}

export async function externalSourceFromOpenDocument(
  payload: DocumentPayload,
  locator: ExternalSourceLocator,
  labels?: ImportLabels,
  now: () => Date = () => new Date(),
): Promise<ExternalSourceRead> {
  const fileName = openSourceName(locator, payload);
  const name = fileName.toLowerCase().endsWith('.ifc') ? fileName : `${fileName}.ifc`;
  const text = writeIFC(buildWriteIFCInput(payload, 'planOnly'));
  const { filePath: _path, version: _version, ...read } = externalSourceFromImport(
    activeImportResult(await parseOpenedFile({ name, text }, labels)), name,
  );
  void _path; void _version;
  return {
    ...read,
    ...(locator.kind === 'path' ? { filePath: locator.filePath } : {}),
    ...(locator.kind === 'site' ? { siteFileId: locator.siteFileId } : {}),
    fileName,
    readAt: now().toISOString(),
  };
}

export function proposalFingerprint(changes: readonly ExternalAnchorChange[]): string {
  const parts = changes.map(c => JSON.stringify([c.taskId, c.linkId, c.link.sourceMissing ? null : c.link.anchorDate]));
  return `open:[${parts.sort().join(',')}]`;
}

export function sourceProposal(tasks: Task[], planningRelations: Parameters<typeof planningRelationLookup>[0], source: ExternalSourceDoc): string {
  const relationOf = planningRelationLookup(planningRelations);
  const refreshed = refreshExternalAnchors(tasks, source, externalSourceScope(source), link => relationOf(link) !== undefined);
  return proposalFingerprint(externalAnchorChanges(tasks, refreshed.tasks));
}
