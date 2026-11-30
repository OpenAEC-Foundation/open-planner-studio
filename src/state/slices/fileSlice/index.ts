import { normalizeTaskDates } from '../../migrations/minuteModel';
import { fileFromHandleWeb, pickFilesWeb } from '@/services/fileAccess/webBackend';
import { loadExternalSourceHandles, rememberExternalSourceHandle } from '@/services/fileAccess/externalSourceHandles';
import { normalizeExternalSourcePath } from '@/engine/taskGrid/relationFormat';
import {
  externalSourceFromOpenDocument, proposalFingerprint, openSourceDocument, openSourceName, unsavedOpenSources,
} from '../../openSourceDocument';
import { externalAnchorChanges } from '@/engine/externalRefreshPreview';
import { readExternalSiteSource, readExternalSource, readExternalSourceFile, type ExternalSourceRead } from '../../externalSource';
import { latestSiteVersion, listSiteFiles, readSiteSourceFile } from '@/services/fileAccess/siteBackend';
import { siteStorageAvailable, type SiteFileInfo, type SiteVersionInfo } from '@/services/fileAccess/siteHost';
import { isTauri } from '@/utils/platform';
import type { RecentEntry } from '@/services/fileAccess/recentFiles';
import {
  externalSourceKey, externalSourceKeyOfDoc, externalSourceLocatorOf, externalSourceScope, externalSourceScopeOf,
  refreshExternalAnchors, refreshFromSources, type ExternalSourceDoc, type ExternalSourceLocator,
} from '@/engine/externalLinks';
import { clearChangedOnDisk, markChangedOnDisk as markChangedOnDiskIn } from '../../documentSaveState';
import type { AppSliceFactory, ExternalSourceUpdate } from '../types';
import type { Task } from '@/types/task';
import type { ExportFormat } from '@/services/formatRegistry';
import type { PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import type { ForeignChangesQuestion } from '@/services/ifc/foreignChangesQuestion';
import type { IFCSaveSource } from '../../ifcSaveInput';
import type { FileData, OpenedFile, SaveTargetCheck } from '@/services/fileAccess';
import type { DocumentContentRef } from '../../documentSaveState';
import type { TargetFingerprint } from '../../documentContract';
import type { ImportLabels, OpenedImport, ReadImportResult, ImportResult } from '@/services/importTypes';
import type { MinuteModelTransition } from '../../minuteModelTransition';
import { createFileSliceShared, type SaveDestination } from './shared';
import { createFileSaveFlow } from './saveFlow';
import {
  createFileExportImport, type ApplyLoadedProjectOpts, type AppliedOpenedImport, type ExportOptions, type ExportResult,
  type OpenedFileSource, type OpenOpenedFileOptions,
} from './exportImport';

export type { ExportFormat };
export { suggestedFileBase, type SaveDestination } from './shared';
export {
  isActivePristine, OPEN_WAIT_POLL_MS, saveErrorDetail, siteSaveDefaultName, siteVersionCopyName,
  withRecordedDatesNotice, xerImportNotice, openFailureNotices, importFailureNotice, p6xmlImportNotice,
  exportGoesToRecents, exportSplitsLostNotice, exportModelReferencesLostNotice, exportCostResourcesLostNotice,
  exportP6TruncatedNotice, exportInvalidXmlCharsNotice, exportCriticalHoursLostNotice, withPlanOnlyExportSentence,
  type ExportResult, type ExportOptions, type ApplyLoadedProjectOpts, type OpenedFileSource,
  type AppliedOpenedImport, type OpenOpenedFileOptions,
} from './exportImport';

export interface FileSlice {
  openFile: (labels?: ImportLabels) => Promise<void>;
  openOpenedFile: (
    opened: OpenedFile, labels?: ImportLabels, options?: OpenOpenedFileOptions,
  ) => Promise<void>;
  saveFile: () => Promise<void>;
  saveFileForDocument: (documentId: string) => Promise<boolean>;
  saveFileAs: () => Promise<void>;
  confirmForeignChangesWrite: (prepared: PreparedIfcWrite, question: ForeignChangesQuestion) => Promise<boolean>;
  commitSavedDocument: (document: DocumentContentRef, savedSource: IFCSaveSource, destination?: SaveDestination, prepared?: PreparedIfcWrite, missingSourceSaveAs?: boolean, written?: TargetFingerprint | null, writtenName?: string) => boolean;
  exportAs: (format: ExportFormat, options?: ExportOptions) => Promise<ExportResult>;
  exportProjectWithPool: () => Promise<ExportResult>;
  recordLiteralCalendarsWritten: (documentId: string, ids: readonly string[]) => void;
  forgetKnownTargetFingerprint: (documentId: string) => void;
  settleFingerprintAfterExport: (documentId: string, written: FileData) => Promise<void> | undefined;
  foreignTargetCheck: (exceptDocumentId: string | null) => SaveTargetCheck;
  exportLibrary: (companyId: string) => Promise<void>;
  recentFiles: RecentEntry[];
  recentFilesLoaded: boolean;
  hydrateRecentFiles: () => Promise<void>;
  openRecentFile: (id: string, labels?: ImportLabels) => Promise<void>;
  openFromSite: (id: string, labels?: ImportLabels) => Promise<boolean>;
  markChangedOnDisk: (documentId: string) => void;
  forgetChangedOnDisk: (documentId: string) => void;
  parseExternalSource: (filePath: string, labels?: ImportLabels) => Promise<ExternalSourceRead | null>;
  externalSourceVersion: (filePath: string) => Promise<string | undefined>;
  checkExternalSources: (labels?: ImportLabels) => Promise<void>;
  dismissExternalSourceUpdate: (key: string) => void;
  dropExternalSourceUpdates: (documentId: string, keys: ReadonlySet<string>) => void;
  acceptExternalSourceUpdate: (source: ExternalSourceDoc) => boolean;
  externalProjectSourceVersion: (projectId: string) => Promise<string | undefined>;
  parseExternalProjectSource: (projectId: string, opts: { prompt: boolean }, labels?: ImportLabels) => Promise<ExternalSourceRead | null>;
  readExternalProjectSources: (projectIds: readonly string[], labels?: ImportLabels) => Promise<Map<string, ExternalSourceRead | null>>;
  externalSourceHandles: () => Promise<Map<string, FileSystemFileHandle>>;
  listExternalSiteSources: () => Promise<SiteFileInfo[] | null>;
  externalSiteSourceVersion: (siteFileId: string) => Promise<SiteVersionInfo | undefined>;
  parseExternalSiteSource: (siteFileId: string, labels?: ImportLabels) => Promise<ExternalSourceRead | null>;
  readExternalSourceAt: (locator: ExternalSourceLocator, labels?: ImportLabels) => Promise<ExternalSourceRead | null>;
  chooseExternalSourceFile: (labels?: ImportLabels) => Promise<ChosenExternalSource>;
  refreshExternalAnchorsFromChosenFiles: (labels?: ImportLabels) => Promise<ChosenFilesRefresh | null>;
  refreshExternalAnchorsFrom: (filePath: string, labels?: ImportLabels) => Promise<{ refreshed: number; missing: number } | null>;
  refreshAllExternalAnchors: (labels?: ImportLabels) => Promise<ExternalRefreshAllResult>;
  readExternalSourceUpdate: (
    update: Pick<ExternalSourceUpdate, 'locator' | 'openDocumentId' | 'version'>, labels?: ImportLabels,
  ) => Promise<ExternalSourceRead | null>;
  openExampleFromString: (content: string, name: string, labels?: ImportLabels) => Promise<boolean>;
  applyLoadedProject: (parsed: ReadImportResult, opts: ApplyLoadedProjectOpts) => MinuteModelTransition | null;
  applyProjectEdit: (parsed: ImportResult, opts?: { viewStartDate?: string }) => void;
  applyOpenedImport: (parsed: OpenedImport, opts: ApplyLoadedProjectOpts) => AppliedOpenedImport;
  openAsDocument: (parsed: OpenedImport, source: OpenedFileSource) => AppliedOpenedImport;
}

export interface ExternalRefreshAllResult {
  refreshed: number;
  missing: number;
  sources: number;
  unread: number;
  unreadProjectIds: string[];
}

export interface ChosenFilesRefresh {
  refreshed: number;
  missing: number;
  sources: number;
  unmatched: number;
  readProjectIds: string[];
}

export type ChosenExternalSource =
  | { kind: 'cancelled' }
  | { kind: 'failed' }
  | { kind: 'path'; filePath: string }
  | { kind: 'file'; source: ExternalSourceRead; handle: FileSystemFileHandle | null };

const SOURCE_FILE_FILTERS = [{ name: 'IFC', extensions: ['ifc'] }];
/** De bestandskiezer van een IFC-projectbestand (Opslaan, Opslaan als, de bibliotheek). */

export const createFileSlice: AppSliceFactory<FileSlice> = (runtime) => (set, get) => {
  const shared = createFileSliceShared({ runtime, set, get });
  const { formatReadOptions } = shared;
  const saveFlow = createFileSaveFlow(shared);
  const exportImport = createFileExportImport(shared);
  const { recentFiles, recentFilesLoaded, withIfcExportPriority, ...exportImportActions } = exportImport;

  const settledSourceVersions = new Map<string, string>();
  const settledProposals = new Map<string, string>();
  const sourceKey = (documentId: string, key: string) => `${documentId}\\u0000${key}`;
  const sourceGenerations = new Map<string, number>();
  const sourceGeneration = (documentId: string, key: string) => sourceGenerations.get(sourceKey(documentId, key)) ?? 0;
  const beginSourceRefresh = (documentId: string, keys: readonly string[]) => {
    const mine = new Map<string, number>();
    for (const key of keys) {
      const generation = sourceGeneration(documentId, key) + 1;
      sourceGenerations.set(sourceKey(documentId, key), generation);
      mine.set(key, generation);
    }
    return (key: string) => sourceGeneration(documentId, key) !== mine.get(key);
  };
  let sourceCheckRunning = false;
  let sourceCheckAgain = false;

  const applyRefreshedTasks = (targetDocumentId: string, tasks: Task[]): boolean => {
    let applied = false;
    set((s) => {
      if (s.activeDocumentId !== targetDocumentId) return;
      runtime.beginUndoable(s);
      s.tasks = tasks.map(task => normalizeTaskDates(task, s));
      runtime.finishMutation(s, { stale: true });
      applied = true;
    });
    if (applied) {
      get().recomputeViewRows();
      get().runCPM({ withinEvent: true });
    }
    return applied;
  };

  const dropSourceUpdates = (documentId: string, keys: ReadonlySet<string>) => {
    for (const key of keys) sourceGenerations.set(sourceKey(documentId, key), sourceGeneration(documentId, key) + 1);
    const ui = get().ui;
    const next = ui.externalSourceUpdates.filter(u => u.documentId !== documentId || !keys.has(u.key));
    if (next.length === ui.externalSourceUpdates.length) return;
    get().setUI({
      externalSourceUpdates: next,
      ...(ui.externalSourceReview !== null && keys.has(ui.externalSourceReview) ? { externalSourceReview: null } : {}),
    });
  };

  const sleepingDocuments = () => {
    const s = get();
    return s.documents.flatMap(d => (d.id !== s.activeDocumentId && d.payload ? [{ id: d.id, payload: d.payload }] : []));
  };

  const openDirtySource = (locator: ExternalSourceLocator) => {
    if (!get().project.anchorsFromOpenDocuments) return null;
    const doc = openSourceDocument(locator, sleepingDocuments(), get().activeDocumentId);
    return doc?.payload.isDirty ? doc : null;
  };

  const readPreferringOpen = (
    locator: ExternalSourceLocator, labels: ImportLabels | undefined, readSaved: () => Promise<ExternalSourceRead | null>,
  ): Promise<ExternalSourceRead | null> => {
    const open = openDirtySource(locator);
    return open ? readOpenSource(open, locator, labels) : readSaved();
  };

  const readOpenSource = async (
    doc: { payload: import('../../documentContract').DocumentPayload }, locator: ExternalSourceLocator, labels?: ImportLabels,
  ): Promise<ExternalSourceRead | null> => {
    try {
      return await externalSourceFromOpenDocument(doc.payload, locator, labels);
    } catch (err) {
      console.error('externalSourceFromOpenDocument: kon het geopende document niet lezen:', err);
      return null;
    }
  };

  const announceUnsavedOpenSources = (targetDocumentId: string, locators: readonly ExternalSourceLocator[]): void => {
    if (get().project.anchorsFromOpenDocuments) return;
    for (const source of unsavedOpenSources(locators, sleepingDocuments(), targetDocumentId)) {
      get().notify({
        severity: 'info',
        messageKey: 'notifications.externalOpenSourceUnsaved',
        params: { file: source.fileName },
        dedupeKey: `external-open-source:${targetDocumentId}:${source.key}`,
        replaceOnDedupe: true,
      });
    }
  };

  const sourceVersionAt = async (locator: ExternalSourceLocator) => {
    if (locator.kind === 'site') return (await get().externalSiteSourceVersion(locator.siteFileId))?.version;
    return locator.kind === 'path'
      ? get().externalSourceVersion(locator.filePath)
      : get().externalProjectSourceVersion(locator.projectId);
  };

  const sourceHandleFor = async (projectId: string): Promise<FileSystemFileHandle | null> =>
    (await get().externalSourceHandles()).get(projectId) ?? null;

  const readProjectFile = async (projectId: string, file: File, labels?: ImportLabels): Promise<ExternalSourceRead | null> => {
    try {
      const source = await readExternalSourceFile(file, labels, formatReadOptions());
      return source.projectId === projectId ? source : null;
    } catch (err) {
      console.error('readExternalSourceFile: kon bronbestand niet lezen:', err);
      return null;
    }
  };

  const fileNameOf = (filePath: string) => filePath.split(/[\\\\/]/).pop() || filePath;

  const checkExternalSourcesOnce = async (labels?: ImportLabels) => {
    const documentId = get().activeDocumentId;
    const sources = new Map<string, { locator: ExternalSourceLocator; versions: Set<string | undefined> }>();
    for (const task of get().tasks) {
      for (const link of task.externalLinks ?? []) {
        const locator = externalSourceLocatorOf(link.sourceRef);
        if (!locator) continue;
        const key = externalSourceKey(locator);
        if (key === null) continue;
        const entry = sources.get(key) ?? { locator, versions: new Set<string | undefined>() };
        entry.versions.add(link.sourceVersion);
        sources.set(key, entry);
      }
    }
    const generations = new Map([...sources.keys()].map(key => [key, sourceGeneration(documentId, key)]));
    const stale = (key: string) => sourceGeneration(documentId, key) !== generations.get(key);
    let discarded = false;
    const found = new Map<string, ExternalSourceUpdate>();
    const settled = new Set<string>();
    for (const [key, { locator, versions }] of sources) {
      const existing = () => get().ui.externalSourceUpdates.find(u => u.documentId === documentId && u.key === key);
      const open = openDirtySource(locator);
      if (open) {
        const src = await readOpenSource(open, locator, labels);
        if (get().activeDocumentId !== documentId) return;
        if (!src) continue;
        if (stale(key)) { discarded = true; continue; }
        const tasks = get().tasks;
        const changes = externalAnchorChanges(tasks, refreshExternalAnchors(tasks, src, externalSourceScopeOf(locator)).tasks);
        if (changes.length === 0) { settled.add(key); continue; }
        const fingerprint = proposalFingerprint(changes);
        if (existing()?.version === fingerprint) continue;
        if (settledProposals.get(sourceKey(documentId, key)) === fingerprint) { settled.add(key); continue; }
        found.set(key, {
          documentId, key, locator, fileName: openSourceName(locator, open.payload), version: fingerprint,
          proposal: fingerprint, openDocumentId: open.id, changedLinks: changes.length,
        });
        continue;
      }
      const siteVersion = locator.kind === 'site' ? await get().externalSiteSourceVersion(locator.siteFileId) : undefined;
      const version = locator.kind === 'site' ? siteVersion?.version : await sourceVersionAt(locator);
      if (get().activeDocumentId !== documentId) return;
      if (!version) continue;
      if (versions.size === 1 && versions.has(version)) { settled.add(key); continue; }
      if (existing()?.version === version) continue;
      if (settledSourceVersions.get(sourceKey(documentId, key)) === version) { settled.add(key); continue; }
      const src = await get().readExternalSourceAt(locator, labels);
      if (get().activeDocumentId !== documentId) return;
      if (!src) continue;
      if (stale(key)) { discarded = true; continue; }
      if (locator.kind === 'site' && src.version !== undefined && src.version !== version) continue;
      const tasks = get().tasks;
      const result = refreshExternalAnchors(tasks, src, externalSourceScopeOf(locator));
      const changes = externalAnchorChanges(tasks, result.tasks);
      const changedLinks = changes.length;
      const readVersion = src.version ?? version;
      if (changedLinks === 0) {
        settledSourceVersions.set(sourceKey(documentId, key), readVersion);
        settled.add(key);
        continue;
      }
      found.set(key, {
        documentId, key, locator,
        fileName: locator.kind === 'path' ? fileNameOf(locator.filePath) : src.fileName ?? src.projectName,
        version: readVersion,
        proposal: proposalFingerprint(changes),
        ...(siteVersion ? { siteVersionLabel: siteVersion.label?.trim() || siteVersion.version } : {}),
        ...(siteVersion?.author?.trim() ? { author: siteVersion.author.trim() }
          : src.author ? { author: src.author } : {}),
        changedLinks,
      });
    }
    for (const key of sources.keys()) {
      if (!stale(key)) continue;
      discarded = true;
      found.delete(key);
      settled.delete(key);
    }
    if (discarded) sourceCheckAgain = true;
    const current = get().ui.externalSourceUpdates;
    const next = [
      ...current.filter(u => u.documentId !== documentId
        || (sources.has(u.key) && !settled.has(u.key) && !found.has(u.key))),
      ...found.values(),
    ];
    const same = next.length === current.length && next.every(u => current.includes(u));
    if (!same) get().setUI({ externalSourceUpdates: next });
  };

  const slice: FileSlice = {
    ...saveFlow,
    ...exportImportActions,
    foreignTargetCheck: shared.foreignTargetCheck,
    recentFiles,
    recentFilesLoaded,

    parseExternalSource: async (filePath: string, labels) => {
      if (!isTauri()) return null;
      try {
        const { readTextFile, readFile } = await import('@tauri-apps/plugin-fs');
        const version = await get().externalSourceVersion(filePath);
        const source = await readExternalSource(filePath, { readTextFile, readFile }, labels, formatReadOptions());
        return { ...source, ...(version ? { version } : {}), readAt: new Date().toISOString() };
      } catch (err) {
        console.error('parseExternalSource: kon bronbestand niet lezen:', err);
        return null;
      }
    },

    externalSourceVersion: async (filePath: string) => {
      if (!isTauri()) return undefined;
      try {
        const { stat } = await import('@tauri-apps/plugin-fs');
        return (await stat(filePath)).mtime?.toISOString();
      } catch {
        return undefined;
      }
    },

    refreshExternalAnchorsFrom: async (filePath: string, labels) => {
      const targetDocumentId = get().activeDocumentId;
      const refreshKey = normalizeExternalSourcePath(filePath);
      const superseded = beginSourceRefresh(targetDocumentId, refreshKey !== null ? [refreshKey] : []);
      const src = await readPreferringOpen({ kind: 'path', filePath }, labels, () => get().parseExternalSource(filePath, labels));
      if (!src) return null;
      if (get().activeDocumentId !== targetDocumentId) return { refreshed: 0, missing: 0 };
      if (refreshKey !== null && superseded(refreshKey)) return { refreshed: 0, missing: 0 };
      const result = refreshExternalAnchors(get().tasks, src);
      if (result.changed) applyRefreshedTasks(targetDocumentId, result.tasks);
      if (refreshKey !== null && !superseded(refreshKey)) dropSourceUpdates(targetDocumentId, new Set([refreshKey]));
      announceUnsavedOpenSources(targetDocumentId, [{ kind: 'path', filePath }]);
      return { refreshed: result.refreshed, missing: result.missing };
    },

    checkExternalSources: async (labels) => {
      if (sourceCheckRunning) { sourceCheckAgain = true; return; }
      sourceCheckRunning = true;
      try {
        do {
          sourceCheckAgain = false;
          await checkExternalSourcesOnce(labels);
        } while (sourceCheckAgain);
      } catch (err) {
        console.error('checkExternalSources:', err);
      } finally {
        sourceCheckRunning = false;
      }
    },

    dismissExternalSourceUpdate: (key: string) => {
      const documentId = get().activeDocumentId;
      const update = get().ui.externalSourceUpdates.find(u => u.documentId === documentId && u.key === key);
      if (!update) return;
      settledSourceVersions.set(sourceKey(documentId, key), update.version);
      if (update.proposal !== undefined) settledProposals.set(sourceKey(documentId, key), update.proposal);
      dropSourceUpdates(documentId, new Set([key]));
    },

    dropExternalSourceUpdates: (documentId, keys) => dropSourceUpdates(documentId, keys),

    acceptExternalSourceUpdate: (source: ExternalSourceDoc) => {
      const documentId = get().activeDocumentId;
      const result = refreshExternalAnchors(get().tasks, source, externalSourceScope(source));
      const applied = result.changed && applyRefreshedTasks(documentId, result.tasks);
      const key = externalSourceKeyOfDoc(source);
      if (key !== null) dropSourceUpdates(documentId, new Set([key]));
      return applied;
    },

    externalProjectSourceVersion: async (projectId: string) => {
      const handle = await sourceHandleFor(projectId);
      if (!handle) return undefined;
      const file = await fileFromHandleWeb(handle, false);
      if (!file) return undefined;
      const modified = new Date(file.lastModified);
      return isNaN(modified.getTime()) ? undefined : modified.toISOString();
    },

    parseExternalProjectSource: async (projectId: string, opts, labels) => {
      const handle = await sourceHandleFor(projectId);
      if (!handle) return null;
      const file = await fileFromHandleWeb(handle, opts.prompt);
      return file ? readProjectFile(projectId, file, labels) : null;
    },

    externalSourceHandles: async () => {
      if (isTauri() || siteStorageAvailable()) return new Map();
      return loadExternalSourceHandles();
    },

    readExternalProjectSources: async (projectIds, labels) => {
      const handles = await get().externalSourceHandles();
      const files = await Promise.all(projectIds.map((projectId) => {
        const handle = handles.get(projectId);
        return handle ? fileFromHandleWeb(handle, true) : Promise.resolve(null);
      }));
      const out = new Map<string, ExternalSourceRead | null>();
      for (const [index, projectId] of projectIds.entries()) {
        const file = files[index];
        out.set(projectId, file ? await readProjectFile(projectId, file, labels) : null);
      }
      return out;
    },

    listExternalSiteSources: async () => {
      if (isTauri() || !siteStorageAvailable()) return null;
      try {
        const own = get().siteFileId;
        return (await listSiteFiles(['ifc'])).filter(file => file.id !== own);
      } catch (err) {
        console.error('listExternalSiteSources:', err);
        return null;
      }
    },

    externalSiteSourceVersion: async (siteFileId) => {
      if (isTauri() || !siteStorageAvailable()) return undefined;
      try {
        return (await latestSiteVersion(siteFileId)) ?? undefined;
      } catch (err) {
        console.warn('externalSiteSourceVersion: geen versie van de site:', siteFileId, err);
        return undefined;
      }
    },

    parseExternalSiteSource: async (siteFileId, labels) => {
      if (isTauri() || !siteStorageAvailable()) return null;
      try {
        return await readExternalSiteSource(await readSiteSourceFile(siteFileId), labels, formatReadOptions());
      } catch (err) {
        console.error('parseExternalSiteSource: kon de bron op de site niet lezen:', siteFileId, err);
        return null;
      }
    },

    readExternalSourceAt: (locator, labels) => (locator.kind === 'site'
      ? get().parseExternalSiteSource(locator.siteFileId, labels)
      : locator.kind === 'path'
        ? get().parseExternalSource(locator.filePath, labels)
        : get().parseExternalProjectSource(locator.projectId, { prompt: false }, labels)),

    chooseExternalSourceFile: async (labels) => {
      if (isTauri()) {
        try {
          const { open } = await import('@tauri-apps/plugin-dialog');
          const selected = await open({ multiple: false, filters: SOURCE_FILE_FILTERS });
          return typeof selected === 'string' ? { kind: 'path', filePath: selected } : { kind: 'cancelled' };
        } catch (err) {
          console.error('chooseExternalSourceFile:', err);
          return { kind: 'failed' };
        }
      }
      try {
        const picked = await pickFilesWeb(SOURCE_FILE_FILTERS, false);
        if (!picked) return { kind: 'cancelled' };
        const [{ file, handle }] = picked;
        return { kind: 'file', source: await readExternalSourceFile(file, labels, formatReadOptions()), handle };
      } catch (err) {
        console.error('chooseExternalSourceFile:', err);
        return { kind: 'failed' };
      }
    },

    refreshExternalAnchorsFromChosenFiles: async (labels) => {
      const targetDocumentId = get().activeDocumentId;
      const projectIds = new Set<string>();
      for (const task of get().tasks) {
        for (const link of task.externalLinks ?? []) {
          const locator = externalSourceLocatorOf(link.sourceRef);
          if (locator?.kind === 'project') projectIds.add(locator.projectId);
        }
      }
      const superseded = beginSourceRefresh(
        targetDocumentId,
        [...projectIds].map(projectId => externalSourceKey({ kind: 'project', projectId })!),
      );
      let picked;
      try {
        picked = await pickFilesWeb(SOURCE_FILE_FILTERS, true);
      } catch (err) {
        console.error('refreshExternalAnchorsFromChosenFiles:', err);
        return null;
      }
      if (!picked) return null;
      const sourceDocs: ExternalSourceRead[] = [];
      let unmatched = 0;
      for (const { file, handle } of picked) {
        let source: ExternalSourceRead;
        try {
          source = await readExternalSourceFile(file, labels, formatReadOptions());
        } catch (err) {
          console.error('refreshExternalAnchorsFromChosenFiles: kon bestand niet lezen:', file.name, err);
          unmatched++;
          continue;
        }
        if (!projectIds.has(source.projectId)) { unmatched++; continue; }
        sourceDocs.push(source);
        if (handle) await rememberExternalSourceHandle(source.projectId, handle);
      }
      for (const [index, source] of sourceDocs.entries()) {
        const locator: ExternalSourceLocator = { kind: 'project', projectId: source.projectId };
        sourceDocs[index] = await readPreferringOpen(locator, labels, async () => source) ?? source;
      }
      const readProjectIds = [...new Set(sourceDocs.map(source => source.projectId))];
      if (get().activeDocumentId !== targetDocumentId) return { refreshed: 0, missing: 0, sources: 0, unmatched, readProjectIds: [] };
      const projectKey = (projectId: string) => externalSourceKey({ kind: 'project', projectId })!;
      const liveDocs = sourceDocs.filter(source => !superseded(projectKey(source.projectId)));
      const { tasks, refreshed, missing, changed } = refreshFromSources(get().tasks, liveDocs);
      if (changed) applyRefreshedTasks(targetDocumentId, tasks);
      dropSourceUpdates(targetDocumentId, new Set(readProjectIds.filter(projectId => !superseded(projectKey(projectId))).map(projectKey)));
      announceUnsavedOpenSources(targetDocumentId, liveDocs.map(source => ({ kind: 'project', projectId: source.projectId })));
      return { refreshed, missing, sources: sourceDocs.length, unmatched, readProjectIds };
    },

    refreshAllExternalAnchors: async (labels) => {
      const targetDocumentId = get().activeDocumentId;
      const paths = new Map<string, string>();
      let unusablePathCount = 0;
      const projectIds = new Set<string>();
      const siteFileIds = new Set<string>();
      for (const task of get().tasks) {
        for (const link of task.externalLinks ?? []) {
          const locator = externalSourceLocatorOf(link.sourceRef);
          if (locator?.kind === 'site') { siteFileIds.add(locator.siteFileId); continue; }
          const originalPath = link.sourceRef.filePath;
          if (!originalPath) {
            if (locator?.kind === 'project') projectIds.add(locator.projectId);
            continue;
          }
          const normalizedPath = normalizeExternalSourcePath(originalPath);
          if (normalizedPath === null) { unusablePathCount++; continue; }
          if (!paths.has(normalizedPath)) paths.set(normalizedPath, originalPath);
        }
      }
      const superseded = beginSourceRefresh(targetDocumentId, [
        ...[...projectIds].map(projectId => externalSourceKey({ kind: 'project', projectId })!),
        ...[...paths.keys()],
        ...[...siteFileIds].map(siteFileId => externalSourceKey({ kind: 'site', siteFileId })!),
      ]);

      const sourceDocs: ExternalSourceDoc[] = [];
      const readPaths = new Set<string>();
      let unread = 0;
      const readKeys = new Set<string>();
      const unreadProjectIds: string[] = [];
      const savedProjectIds = [...projectIds].filter(projectId => !openDirtySource({ kind: 'project', projectId }));
      const projectSources = savedProjectIds.length > 0
        ? await get().readExternalProjectSources(savedProjectIds, labels)
        : new Map<string, ExternalSourceRead | null>();
      const projectDocs: ExternalSourceDoc[] = [];
      const readSources: ExternalSourceLocator[] = [];
      for (const projectId of projectIds) {
        const locator: ExternalSourceLocator = { kind: 'project', projectId };
        const src = await readPreferringOpen(locator, labels, async () => projectSources.get(projectId) ?? null);
        if (!src) { unread++; unreadProjectIds.push(projectId); continue; }
        projectDocs.push(src);
        readSources.push(locator);
        readKeys.add(externalSourceKey(locator)!);
      }
      for (const [normalized, p] of paths) {
        const locator: ExternalSourceLocator = { kind: 'path', filePath: p };
        const src = await readPreferringOpen(locator, labels, () => get().parseExternalSource(p, labels));
        if (!src) { unread++; continue; }
        sourceDocs.push(src);
        readPaths.add(normalized);
        readSources.push(locator);
      }
      for (const path of readPaths) readKeys.add(path);
      sourceDocs.push(...projectDocs);
      for (const siteFileId of siteFileIds) {
        const locator: ExternalSourceLocator = { kind: 'site', siteFileId };
        const src = await readPreferringOpen(locator, labels, () => get().parseExternalSiteSource(siteFileId, labels));
        if (!src) { unread++; continue; }
        sourceDocs.push(src);
        readKeys.add(externalSourceKey(locator)!);
        readSources.push(locator);
      }

      if (get().activeDocumentId !== targetDocumentId) {
        return { refreshed: 0, missing: 0, sources: sourceDocs.length, unread, unreadProjectIds };
      }

      const liveDocs = sourceDocs.filter(doc => {
        const key = externalSourceKeyOfDoc(doc);
        return key === null || !superseded(key);
      });
      const liveReadPaths = new Set([...readPaths].filter(path => !superseded(path)));
      const liveReadKeys = new Set([...readKeys].filter(key => !superseded(key)));
      const liveReadSources = readSources.filter(locator => {
        const key = externalSourceKey(locator);
        return key === null || !superseded(key);
      });
      const result = refreshFromSources(get().tasks, liveDocs, liveReadPaths);
      const { tasks, refreshed, changed: anyChanged } = result;
      const missing = unusablePathCount + result.missing;

      if (anyChanged) applyRefreshedTasks(targetDocumentId, tasks);
      dropSourceUpdates(targetDocumentId, liveReadKeys);
      announceUnsavedOpenSources(targetDocumentId, liveReadSources);
      return { refreshed, missing, sources: sourceDocs.length, unread, unreadProjectIds };
    },

    readExternalSourceUpdate: async (update, labels) => {
      if (update.openDocumentId === undefined) {
        const src = await get().readExternalSourceAt(update.locator, labels);
        if (update.locator.kind === 'site' && src?.version !== undefined && src.version !== update.version) return null;
        return src;
      }
      const open = openDirtySource(update.locator);
      return open?.id === update.openDocumentId ? readOpenSource(open, update.locator, labels) : null;
    },

    markChangedOnDisk: (documentId) => {
      set((s) => { markChangedOnDiskIn(s, documentId); });
    },

    forgetChangedOnDisk: (documentId) => {
      set((s) => { clearChangedOnDisk(s, documentId); });
    },
  };
  return {
    ...slice,
    exportAs: (format, options) => format === 'ifc'
      ? withIfcExportPriority(() => slice.exportAs(format, options)) : slice.exportAs(format, options),
    exportProjectWithPool: () => withIfcExportPriority(slice.exportProjectWithPool),
  };
};
