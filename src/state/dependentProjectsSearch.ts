import { useAppStore } from '@/state/appStore';
import { summarizeDependentLinks } from '@/engine/dependentProjects';
import type { ImportLabels } from '@/services/importTypes';
import {
  dependentFolderPermission, pickDependentFolder, readDependentFolder,
  rememberedDependentFolderHandle, type DependentFolderFile, type DependentFolderRef,
} from '@/services/fileAccess/dependentFolder';
import { candidateFromIfcText, candidatesFromOpenDocuments, dependentLinksFrom, withDependentResult } from './dependentCandidates';
import type { DependentCandidate } from '@/engine/dependentProjects';
import type { NotifyInput } from './slices/types';
import { documentContentOf, sameDocumentContent, type DocumentContentRef } from './documentSaveState';

const isTauri = () => '__TAURI_INTERNALS__' in window;

interface Search {
  document: DocumentContentRef;
  projectId: string;
  order: number;
  reading: boolean;
  deferredAuto?: () => Promise<void>;
}

const pending = new Set<Search>();
let nextOrder = 0;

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

async function readCandidates(
  ref: DependentFolderRef, current: () => boolean, labels?: ImportLabels, read?: AutoSearchDeps['read'],
) {
  const files = read ? await read(ref) : readDependentFolder(ref, current);
  const candidates: DependentCandidate[] = [];
  const repairs: NotifyInput[] = [];
  for await (const file of files) {
    if (!current()) return null;
    const candidate = await candidateFromIfcText(file.name, file.text, labels);
    if (!current()) return null;
    if (!candidate) continue;
    candidates.push(candidate);
    if (candidate.ifcPlanningRepairs) {
      const { ifcPlanningRepairNotice } = await import('./ifcPlanningRepairNotice');
      const notice = ifcPlanningRepairNotice(candidate.ifcPlanningRepairs);
      if (notice) repairs.push({ ...notice, dedupeKey: `ifc-candidate-repair:${file.name}`, replaceOnDedupe: true });
    }
  }
  return { candidates, repairs, incomplete: false };
}

async function search(labels: ImportLabels | undefined, auto?: AutoSearchDeps): Promise<void> {
  const before = useAppStore.getState();
  const documentId = before.activeDocumentId;
  const projectId = before.project.id;
  const document = documentContentOf(before, documentId);
  if (!document || !projectId) return;
  if (auto) {
    if (before.ui.dependentProjects.some(r => r.documentId === documentId && r.projectId === projectId && !r.incomplete)) return;
    for (const other of pending) {
      if (!other.reading || other.projectId !== projectId || other.document.id !== documentId
        || !sameDocumentContent(before, other.document)) continue;
      if (other.order > 0) other.deferredAuto = () => search(labels, auto);
      return;
    }
  }
  const scan: Search = { document, projectId, order: auto ? 0 : ++nextOrder, reading: !!auto };
  pending.add(scan);
  const current = () => {
    const s = useAppStore.getState();
    if (s.activeDocumentId !== documentId || s.project.id !== projectId || !sameDocumentContent(s, document)) {
      pending.delete(scan);
    }
    return pending.has(scan);
  };
  try {
    const ref = auto
      ? await (auto.resolveRef ?? defaultAutoRef)(before.project)
      : await pickDependentFolder(before.project, current);
    if (!ref || !current()) return;
    scan.reading = true;
    const result = await readCandidates(ref, current, labels, auto?.read).catch(error => {
      if (!auto) throw error;
      if (!current()) return null;
      console.warn('Afhankelijke projecten: map niet te lezen:', error);
      return { candidates: [], repairs: [], incomplete: true };
    });
    if (!result || !current()) return;
    const s = useAppStore.getState();
    const opened = candidatesFromOpenDocuments(s.getOpenDocumentPayloads(), documentId);
    const links = dependentLinksFrom(opened, result.candidates, projectId);
    const open = new Set(s.documents.map(d => d.id));
    for (const other of pending) {
      if (other.document.id === documentId && other.projectId === projectId && other.order < scan.order) {
        pending.delete(other);
      }
    }
    const next = { documentId, projectId, links, incomplete: result.incomplete };
    s.setUI({ dependentProjects: withDependentResult(s.ui.dependentProjects, next, open) });
    for (const notice of result.repairs) {
      if (!current()) return;
      s.notify(notice);
    }
    if (auto || !current()) return;
    if (ref.kind === 'path' && s.project.dependentProjectsFolder !== ref.path) {
      s.setProject({ dependentProjectsFolder: ref.path });
    } else if (ref.kind === 'handle') {
      await ref.remember?.();
    }
    if (!current()) return;
    const summary = summarizeDependentLinks(links);
    s.notify(summary.links === 0
      ? { severity: 'info', messageKey: 'notifications.dependentProjectsNone', dedupeKey: 'dependent-projects', replaceOnDedupe: true }
      : {
        severity: 'info', messageKey: 'notifications.dependentProjectsFound',
        params: { projects: summary.projects, links: summary.links },
        dedupeKey: 'dependent-projects', replaceOnDedupe: true,
      });
  } catch (err) {
    if (!current()) return;
    if (auto) {
      console.warn('Afhankelijke projecten: zoeken op de achtergrond mislukt:', err);
    } else {
      console.error('Afhankelijke projecten: zoeken mislukt:', err);
      before.notify({ severity: 'error', messageKey: 'notifications.dependentProjectsFailed' });
    }
  } finally {
    const resume = scan.deferredAuto && current() ? scan.deferredAuto : undefined;
    pending.delete(scan);
    if (resume) void resume();
  }
}

export function searchDependentProjectsManually(labels?: ImportLabels): Promise<void> {
  return search(labels);
}

export function autoSearchDependentProjects(labels?: ImportLabels, deps: AutoSearchDeps = {}): Promise<void> {
  return search(labels, deps);
}
