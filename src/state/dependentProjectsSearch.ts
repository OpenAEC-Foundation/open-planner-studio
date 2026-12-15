import { useAppStore } from '@/state/appStore';
import { summarizeDependentLinks } from '@/engine/dependentProjects';
import type { ImportLabels } from '@/services/importTypes';
import {
  dependentFolderPermission, pickDependentFolder, readDependentFolder, rememberDependentFolderHandle,
  rememberedDependentFolderHandle, type DependentFolderFile, type DependentFolderRef,
} from '@/services/fileAccess/dependentFolder';
import { candidateFromIfcText, candidatesFromOpenDocuments, dependentLinksFrom, withDependentResult } from './dependentCandidates';
import type { DependentCandidate } from '@/engine/dependentProjects';
import type { NotifyInput } from './slices/types';

const isTauri = () => '__TAURI_INTERNALS__' in window;

async function searchIn(
  ref: DependentFolderRef, documentId: string, projectId: string, labels?: ImportLabels,
  read: (ref: DependentFolderRef) => Promise<DependentFolderFile[]> = readDependentFolder,
): Promise<{ projects: number; links: number } | null> {
  const files = await read(ref);
  const candidates: DependentCandidate[] = [];
  let repairs: NotifyInput[] | undefined;
  for (const file of files) {
    const candidate = await candidateFromIfcText(file.name, file.text, labels);
    if (!candidate) continue;
    candidates.push(candidate);
    if (candidate.ifcPlanningRepairs) {
      const { ifcPlanningRepairNotice } = await import('./ifcPlanningRepairNotice');
      const notice = ifcPlanningRepairNotice(candidate.ifcPlanningRepairs);
      if (notice) (repairs ??= []).push({ ...notice, dedupeKey: `ifc-candidate-repair:${file.name}`, replaceOnDedupe: true });
    }
  }
  const s = useAppStore.getState();
  if (s.activeDocumentId !== documentId || s.project.id !== projectId) return null;
  if (repairs) for (const notice of repairs) s.notify(notice);
  const opened = candidatesFromOpenDocuments(s.getOpenDocumentPayloads(), documentId);
  const links = dependentLinksFrom(opened, candidates, projectId);
  const open = new Set(s.documents.map(d => d.id));
  s.setUI({ dependentProjects: withDependentResult(s.ui.dependentProjects, { documentId, projectId, links }, open) });
  return summarizeDependentLinks(links);
}

export async function searchDependentProjectsManually(labels?: ImportLabels): Promise<void> {
  const before = useAppStore.getState();
  const documentId = before.activeDocumentId;
  const projectId = before.project.id;
  let ref: DependentFolderRef | null;
  try {
    ref = await pickDependentFolder(isTauri()
      ? { path: before.project.dependentProjectsFolder }
      : { handle: await rememberedDependentFolderHandle(projectId) });
  } catch (err) {
    console.error('Afhankelijke projecten: map kiezen mislukt:', err);
    before.notify({ severity: 'error', messageKey: 'notifications.dependentProjectsFailed' });
    return;
  }
  if (!ref) return;
  let summary: { projects: number; links: number } | null;
  try {
    summary = await searchIn(ref, documentId, projectId, labels);
  } catch (err) {
    console.error('Afhankelijke projecten: map lezen mislukt:', err);
    useAppStore.getState().notify({ severity: 'error', messageKey: 'notifications.dependentProjectsFailed' });
    return;
  }
  if (!summary) return;
  const s = useAppStore.getState();
  if (ref.kind === 'path' && s.project.dependentProjectsFolder !== ref.path) {
    s.setProject({ dependentProjectsFolder: ref.path });
  } else if (ref.kind === 'handle') {
    await rememberDependentFolderHandle(projectId, ref.handle);
  }
  useAppStore.getState().notify(summary.links === 0
    ? { severity: 'info', messageKey: 'notifications.dependentProjectsNone', dedupeKey: 'dependent-projects', replaceOnDedupe: true }
    : {
      severity: 'info', messageKey: 'notifications.dependentProjectsFound',
      params: { projects: summary.projects, links: summary.links },
      dedupeKey: 'dependent-projects', replaceOnDedupe: true,
    });
}

const autoSearched = new Set<string>();
const autoSearching = new Set<string>();

interface AutoSearchDeps {
  resolveRef?: (project: { id: string; dependentProjectsFolder?: string }) => Promise<DependentFolderRef | null>;
  read?: (ref: DependentFolderRef) => Promise<DependentFolderFile[]>;
}

async function defaultAutoRef(project: { id: string; dependentProjectsFolder?: string }): Promise<DependentFolderRef | null> {
  if (isTauri()) {
    return project.dependentProjectsFolder ? { kind: 'path', path: project.dependentProjectsFolder } : null;
  }
  const handle = await rememberedDependentFolderHandle(project.id);
  return handle && await dependentFolderPermission(handle) ? { kind: 'handle', handle } : null;
}

export async function autoSearchDependentProjects(labels?: ImportLabels, deps: AutoSearchDeps = {}): Promise<void> {
  const s = useAppStore.getState();
  const documentId = s.activeDocumentId;
  const projectId = s.project.id;
  const key = `${documentId}\u0000${projectId}`;
  if (!projectId || autoSearched.has(key) || autoSearching.has(key)) return;
  autoSearching.add(key);
  try {
    const ref = await (deps.resolveRef ?? defaultAutoRef)(s.project);
    if (!ref) return;
    const placed = await searchIn(ref, documentId, projectId, labels, deps.read);
    if (placed) autoSearched.add(key);
  } catch (err) {
    console.warn('Afhankelijke projecten: zoeken op de achtergrond mislukt:', err);
  } finally {
    autoSearching.delete(key);
  }
}
