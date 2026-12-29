import { planningRelationLookup } from '@/services/ifc/ifcx/modelReferences';
import { otherPlanningsOf } from '@/state/otherPlannings';
import { IfcMissingReferenceError } from '@/services/ifc/ifcErrors';
import { refusalNotice } from '@/state/refusalNotice';
import { normalizeTaskDates } from '../../migrations/minuteModel';
import { replaceTasks } from '../../collectionFields';
import { fileFromHandleWeb, pickFilesWeb } from '@/services/fileAccess/webBackend';
import { beginExternalSourceHandleChoice, loadExternalSourceHandle, loadExternalSourceHandles, rememberExternalSourceHandle } from '@/services/fileAccess/externalSourceHandles';
import { normalizeExternalSourcePath } from '@/engine/taskGrid/relationFormat';
import {
  externalSourceFromOpenDocument, proposalFingerprint, isOnePlanning, openSourceDocument, openSourceDocuments, openSourceName, unsavedOpenSources, withOpenPlannings,
} from '../../openSourceDocument';
import { externalAnchorChanges } from '@/engine/externalRefreshPreview';
import { readExternalSiteSource, readExternalSource, readExternalSourceFile, type ExternalSourceRead } from '../../externalSource';
import { latestSiteVersion, listSiteFiles, readSiteSourceFile } from '@/services/fileAccess/siteBackend';
import { siteStorageAvailable, type SiteFileInfo, type SiteVersionInfo } from '@/services/fileAccess/siteHost';
import { isTauri } from '@/utils/platform';
import { samePath } from '@/services/fileAccess/foreignSourceTarget';
import type { RecentEntry } from '@/services/fileAccess/recentFiles';
import {
  externalSourceKey, externalSourceKeyOfDoc, externalSourceLocatorOf, externalSourceScope, externalSourceScopeOf,
  linkMatchesSource, refreshExternalAnchors, refreshFromSources, type ExternalSourceDoc, type ExternalSourceLocator, type MatchedExternalLink,
  type ExternalSourceMatchScope,
} from '@/engine/externalLinks';
import { clearChangedOnDisk, markChangedOnDisk as markChangedOnDiskIn } from '../../documentSaveState';
import type { AppSliceFactory, ExternalSourceUpdate } from '../types';
import type { ExternalLink, Task } from '@/types/task';
import type { ExportFormat } from '@/services/formatRegistry';
import type { IfcSource, PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import type { ForeignChangesQuestion } from '@/services/ifc/foreignChangesQuestion';
import type { IFCSaveSource } from '../../ifcSaveInput';
import type { FileData, OpenedFile, SaveTargetCheck } from '@/services/fileAccess/fileAccessTypes';
import { documentContentOf, sameDocumentContent, type DocumentContentRef } from '../../documentSaveState';
import type { TargetFingerprint } from '../../documentContractTypes';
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
  isActivePristine, OPEN_WAIT_POLL_MS, saveErrorDetail, siteVersionCopyName,
  withRecordedDatesNotice, xerImportNotice, openFailureNotices, importFailureNotice, p6xmlImportNotice,
  exportGoesToRecents, exportSplitsLostNotice, exportModelReferencesLostNotice, exportCostResourcesLostNotice,
  exportP6TruncatedNotice, exportInvalidXmlCharsNotice, exportCriticalHoursLostNotice,
  type ExportResult, type ExportOptions, type ApplyLoadedProjectOpts, type OpenedFileSource,
  type AppliedOpenedImport, type OpenOpenedFileOptions,
} from './exportImport';

export type SavedBy = 'person' | 'assistant';

export interface FileSlice {
  openFile: (labels?: ImportLabels) => Promise<void>;
  openOpenedFile: (
    opened: OpenedFile, labels?: ImportLabels, options?: OpenOpenedFileOptions,
  ) => Promise<void>;
  saveFile: (by?: SavedBy) => Promise<boolean>;
  saveFileForDocument: (documentId: string) => Promise<boolean>;
  saveDocumentBackup: (documentId: string) => Promise<{ name: string; viaDownload?: boolean } | null>;
  saveFileAs: (path?: string, by?: SavedBy) => Promise<boolean>;
  confirmForeignChangesWrite: (prepared: PreparedIfcWrite, question: ForeignChangesQuestion) => Promise<boolean>;
  commitSavedDocument: (document: DocumentContentRef, savedSource: IFCSaveSource, destination?: SaveDestination, prepared?: PreparedIfcWrite, missingSourceSaveAs?: boolean, written?: TargetFingerprint | null, writtenName?: string,
    ifcxSource?: import('@/services/ifc/ifcx/ifcxSource').IfcxSource) => boolean;
  exportAs: (format: ExportFormat, options?: ExportOptions) => Promise<ExportResult>;
  exportProjectWithPool: () => Promise<ExportResult>;
  recordLiteralCalendarsWritten: (documentId: string, ids: readonly string[]) => void;
  forgetKnownTargetFingerprint: (documentId: string) => void;
  settleFingerprintAfterExport: (documentId: string, written: FileData) => Promise<void> | undefined;
  foreignTargetCheck: (exceptDocumentId: string | null) => SaveTargetCheck;
  exportLibrary: (companyId: string) => Promise<boolean>;
  recentFiles: RecentEntry[];
  recentFilesLoaded: boolean;
  chosenFiles: string[];
  chooseFile: (path: string) => void;
  hydrateRecentFiles: () => Promise<void>;
  openRecentFile: (id: string, labels?: ImportLabels) => Promise<void>;
  openFromSite: (id: string, labels?: ImportLabels) => Promise<boolean>;
  markChangedOnDisk: (documentId: string) => void;
  forgetChangedOnDisk: (documentId: string) => void;
  parseExternalSource: (filePath: string, labels?: ImportLabels) => Promise<ExternalSourceRead | null>;
  externalSourceVersion: (filePath: string) => Promise<string | undefined>;
  checkExternalSources: (labels?: ImportLabels) => Promise<void>;
  dismissExternalSourceUpdate: (key: string) => void;
  beginExternalSourceRefresh: () => ExternalSourceRefresh;
  acceptExternalSourceUpdate: (source: ExternalSourceDoc, opts?: { calculate?: boolean }) => boolean;
  followOtherPlannings: () => void;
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
  subscribeExternalProjectRefresh: (listener: (documentId: string, projectId: string) => void) => () => void;
  refreshExternalProjectAnchors: (taskId: string, linkId: string, labels?: ImportLabels) => Promise<{ refreshed: number; missing: number } | null>;
  refreshAllExternalAnchors: (labels?: ImportLabels) => Promise<ExternalRefreshAllResult>;
  readExternalSourceUpdate: (
    update: Pick<ExternalSourceUpdate, 'locator' | 'openDocumentId' | 'version'>, labels?: ImportLabels,
  ) => Promise<ExternalSourceRead | null>;
  openExampleFromString: (content: string, name: string, labels?: ImportLabels, stillWanted?: () => boolean) => Promise<boolean>;
  applyLoadedProject: (parsed: ReadImportResult, opts: ApplyLoadedProjectOpts) => MinuteModelTransition | null;
  applyProjectEdit: (parsed: ImportResult, opts?: { viewStartDate?: string }) => void;
  applyOpenedImport: (parsed: OpenedImport, opts: ApplyLoadedProjectOpts) => AppliedOpenedImport;
  openAsDocument: (parsed: OpenedImport, source: OpenedFileSource) => AppliedOpenedImport;
  ifcSourceOf: (documentId: string) => Promise<IfcSource | null>;
}

interface ExternalSourceRefresh {
  documentId: string;
  isCurrent: (source: ExternalSourceDoc) => boolean;
  observe: () => (source: ExternalSourceDoc) => void;
  skipsLink: (link: ExternalLink, taskId: string) => boolean;
  prepareBatch: (tasks: Task[], sources: readonly ExternalSourceDoc[]) => {
    result: ReturnType<typeof refreshFromSources>;
    accepted: ExternalSourceDoc[];
  };
  publish: (sources: readonly ExternalSourceDoc[], matchedLinks: readonly MatchedExternalLink[]) => void;
}

export interface ExternalRefreshAllResult {
  refreshed: number;
  missing: number;
  sources: number;
  unread: number;
  unreadProjectIds: string[];
  readProjectIds: string[];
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
  | { kind: 'file'; source: ExternalSourceRead; rememberHandle: () => Promise<void> };

const SOURCE_FILE_FILTERS = [{ name: 'IFC', extensions: ['ifc'] }];
/** De bestandskiezer van een IFC-projectbestand (Opslaan, Opslaan als, de bibliotheek). */

export const createFileSlice: AppSliceFactory<FileSlice> = (runtime) => (set, get, api) => {
  const shared = createFileSliceShared({ runtime, set, get });
  const { formatReadOptions } = shared;
  const saveFlow = createFileSaveFlow(shared);
  const exportImport = createFileExportImport(shared, api.subscribe);
  const { recentFiles, recentFilesLoaded, withIfcExportPriority, ...exportImportActions } = exportImport;

  const settledSourceVersions = new Map<string, string>();
  const settledProposals = new Map<string, string>();
  const sourceKey = (documentId: string, key: string) => `${documentId}\\u0000${key}`;
  const sourceGenerations = new Map<string, number>();
  const sourceGeneration = (documentId: string, key: string) => sourceGenerations.get(sourceKey(documentId, key)) ?? 0;
  let nextEvent = 0;
  const publishedRefreshes = new Map<string, number>();
  const publishedLinks = new Map<string, number>();
  const updateObservations = new WeakMap<ExternalSourceUpdate, { order: number; source: ExternalSourceDoc }>();
  const externalProjectRefreshListeners = new Set<(documentId: string, projectId: string) => void>();
  let sourceCheckRunning = false;
  let sourceCheckAgain = false;

  const applyRefreshedTasks = (targetDocumentId: string, tasks: Task[], calculate = true): boolean => {
    let applied = false;
    runtime.mutate(set, (s) => {
      if (s.activeDocumentId !== targetDocumentId) return false;
      replaceTasks(s, tasks.map(task => normalizeTaskDates(task, s)));
      applied = true;
    }, { stale: true });
    if (applied && calculate) {
      get().recomputeViewRows();
      get().runCPM({ withinEvent: true });
    }
    return applied;
  };

  const dropSourceUpdates = (
    documentId: string, keys: ReadonlySet<string>, keep?: (update: ExternalSourceUpdate) => boolean,
  ) => {
    for (const key of keys) sourceGenerations.set(sourceKey(documentId, key), sourceGeneration(documentId, key) + 1);
    const ui = get().ui;
    const next = ui.externalSourceUpdates.filter(u => u.documentId !== documentId || !keys.has(u.key) || keep?.(u));
    if (next.length === ui.externalSourceUpdates.length) return;
    const reviewKey = ui.externalSourceReview;
    const reviewRemoved = get().activeDocumentId === documentId && reviewKey !== null && keys.has(reviewKey)
      && !next.some(update => update.documentId === documentId && update.key === reviewKey);
    get().setUI({ externalSourceUpdates: next, ...(reviewRemoved ? { externalSourceReview: null } : {}) });
  };

  const lookups = new WeakMap<object, ReturnType<typeof planningRelationLookup>>();
  const isPlanningRelation = (link: ExternalLink) => {
    const relations = get().ifcxReferences?.planningRelations;
    if (!relations) return false;
    let lookup = lookups.get(relations);
    if (!lookup) {
      lookup = planningRelationLookup(relations);
      lookups.set(relations, lookup);
    }
    return lookup(link) !== undefined;
  };
  const refreshFromOutside = (tasks: Task[], source: ExternalSourceDoc, scope: ExternalSourceMatchScope) =>
    refreshExternalAnchors(tasks, source, scope, isPlanningRelation);

  const beginExternalSourceRefresh = (): ExternalSourceRefresh => {
    const { activeDocumentId: documentId } = get();
    const order = ++nextEvent;
    const observations = new Map<ExternalSourceDoc, number>();
    const linkKey = (taskId: string, linkId: string) => JSON.stringify([documentId, taskId, linkId]);
    const hasNewerPublication = (key: string) => (publishedRefreshes.get(sourceKey(documentId, key)) ?? 0) > order;
    const isCurrent = (source: ExternalSourceDoc) => {
      const key = externalSourceKeyOfDoc(source);
      return key !== null && get().activeDocumentId === documentId && !hasNewerPublication(key);
    };
    const skipsLink = (link: ExternalLink, taskId: string) => {
      if (isPlanningRelation(link)) return true;
      if ((publishedLinks.get(linkKey(taskId, link.id)) ?? 0) > order) return true;
      const locator = externalSourceLocatorOf(link.sourceRef);
      const key = locator && externalSourceKey(locator);
      return key !== null && hasNewerPublication(key);
    };
    return {
      documentId,
      isCurrent,
      observe: () => {
        const observed = ++nextEvent;
        return source => { observations.set(source, observed); };
      },
      skipsLink,
      prepareBatch: (tasks, sources) => {
        const accepted = new Set(sources.filter(isCurrent));
        const readPaths = new Set<string>();
        for (const source of accepted) {
          const path = normalizeExternalSourcePath(source.filePath ?? '');
          if (!source.siteFileId && path !== null) readPaths.add(path);
        }
        const result = refreshFromSources(tasks, sources, readPaths, source => accepted.has(source), skipsLink);
        return { result, accepted: [...accepted] };
      },
      publish: (sources, matchedLinks) => {
        if (get().activeDocumentId !== documentId) return;
        for (const [taskId, linkId] of matchedLinks) {
          const key = linkKey(taskId, linkId);
          if ((publishedLinks.get(key) ?? 0) < order) publishedLinks.set(key, order);
        }
        const published = new Map<string, number>();
        for (const source of sources) {
          if (!isCurrent(source)) continue;
          const key = externalSourceKeyOfDoc(source)!;
          publishedRefreshes.set(sourceKey(documentId, key), order);
          published.set(key, observations.get(source) ?? order);
        }
        dropSourceUpdates(documentId, new Set(published.keys()), update => {
          const observation = updateObservations.get(update);
          if (!observation || observation.order <= published.get(update.key)!) return false;
          const tasks = get().tasks;
          const proposed = refreshFromOutside(tasks, observation.source, externalSourceScopeOf(update.locator));
          return externalAnchorChanges(tasks, proposed.tasks).length > 0;
        });
      },
    };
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
      if (!isOnePlanning(doc)) return await externalSourceFromOpenDocument(doc.payload, locator, labels);
      const saved = await get().readExternalSourceAt(locator, labels);
      if (!saved) return null;
      const dirty = openSourceDocuments(locator, sleepingDocuments(), get().activeDocumentId).filter(open => open.payload.isDirty && isOnePlanning(open));
      return withOpenPlannings(saved, await Promise.all(dirty.map(open => externalSourceFromOpenDocument(open.payload, locator, labels))));
    } catch (err) {
      if (err instanceof IfcMissingReferenceError) console.warn('externalSourceFromOpenDocument: ongeldige IFC-verwijzing:', err.referenceKey);
      else console.error('externalSourceFromOpenDocument: kon het geopende document niet lezen:', err);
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
    isTauri() || siteStorageAvailable() ? null : loadExternalSourceHandle(projectId);

  const notifySourceRepair = async (source: ExternalSourceRead) => {
    const { ifcPlanningRepairNotice } = await import('../../ifcPlanningRepairNotice');
    const notice = ifcPlanningRepairNotice(source.ifcPlanningRepairs);
    if (notice) get().notify({ ...notice, dedupeKey: `ifc-source-repair:${source.siteFileId ?? source.filePath ?? source.projectId}`, replaceOnDedupe: true });
  };

  const readProjectFile = async (projectId: string, file: File, labels?: ImportLabels): Promise<ExternalSourceRead | null> => {
    try {
      const source = await readExternalSourceFile(file, labels, formatReadOptions());
      if (source.projectId !== projectId) return null;
      if (source.ifcPlanningRepairs) await notifySourceRepair(source);
      return source;
    } catch (err) {
      console.error('readExternalSourceFile: kon bronbestand niet lezen:', err);
      return null;
    }
  };

  const linksFromOutside = (task: Task): readonly ExternalLink[] => (task.externalLinks ?? []).filter(link => !isPlanningRelation(link));

  const fileNameOf = (filePath: string) => filePath.split(/[\\\\/]/).pop() || filePath;

  const checkExternalSourcesOnce = async (labels?: ImportLabels) => {
    const documentId = get().activeDocumentId;
    const sources = new Map<string, { locator: ExternalSourceLocator; versions: Set<string | undefined> }>();
    for (const task of get().tasks) {
      for (const link of linksFromOutside(task)) {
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
    const record = (update: ExternalSourceUpdate, order: number, source: ExternalSourceDoc) => {
      found.set(update.key, update);
      updateObservations.set(update, { order, source });
    };
    const settled = new Set<string>();
    for (const [key, { locator, versions }] of sources) {
      const observed = ++nextEvent;
      const existing = () => get().ui.externalSourceUpdates.find(u => u.documentId === documentId && u.key === key);
      const open = openDirtySource(locator);
      if (open) {
        const src = await readOpenSource(open, locator, labels);
        if (get().activeDocumentId !== documentId) return;
        if (!src) continue;
        if (stale(key)) { discarded = true; continue; }
        const tasks = get().tasks;
        const changes = externalAnchorChanges(tasks, refreshFromOutside(tasks, src, externalSourceScopeOf(locator)).tasks);
        if (changes.length === 0) { settled.add(key); continue; }
        const fingerprint = proposalFingerprint(changes);
        if (existing()?.version === fingerprint) continue;
        if (settledProposals.get(sourceKey(documentId, key)) === fingerprint) { settled.add(key); continue; }
        record({
          documentId, key, locator, fileName: openSourceName(locator, open.payload), version: fingerprint,
          proposal: fingerprint, openDocumentId: open.id, changedLinks: changes.length,
        }, observed, src);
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
      const result = refreshFromOutside(tasks, src, externalSourceScopeOf(locator));
      const changes = externalAnchorChanges(tasks, result.tasks);
      const changedLinks = changes.length;
      const readVersion = src.version ?? version;
      if (changedLinks === 0) {
        settledSourceVersions.set(sourceKey(documentId, key), readVersion);
        settled.add(key);
        continue;
      }
      record({
        documentId, key, locator,
        fileName: locator.kind === 'path' ? fileNameOf(locator.filePath) : src.fileName ?? src.projectName,
        version: readVersion,
        proposal: proposalFingerprint(changes),
        ...(siteVersion ? { siteVersionLabel: siteVersion.label?.trim() || siteVersion.version } : {}),
        ...(siteVersion?.author?.trim() ? { author: siteVersion.author.trim() }
          : src.author ? { author: src.author } : {}),
        changedLinks,
      }, observed, src);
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

  const chosenOnSave = async (save: () => Promise<boolean>, documentId: string, by: SavedBy = 'person'): Promise<boolean> => {
    if (by === 'person' && get().activeDocumentId === documentId) {
      const document = documentContentOf(get(), documentId);
      if (!runtime.finishPendingTextEdits() || get().activeDocumentId !== documentId
        || (document && !sameDocumentContent(get(), document))) return false;
    }
    const saved = await save();
    const s = get();
    const path = s.activeDocumentId === documentId ? s.filePath : s.documents.find(({ id }) => id === documentId)?.payload?.filePath;
    if (saved && by === 'person' && path) s.chooseFile(path);
    return saved;
  };

  const slice: FileSlice = {
    ...saveFlow,
    ...exportImportActions,
    foreignTargetCheck: shared.foreignTargetCheck,
    recentFiles,
    recentFilesLoaded,
    chosenFiles: [],

    chooseFile: (path) => set((s) => {
      if (!s.chosenFiles.some((chosen) => samePath(chosen, path))) s.chosenFiles.push(path);
    }),

    saveFile: (by) => chosenOnSave(() => saveFlow.saveFile(), get().activeDocumentId, by),
    saveFileAs: (path, by) => chosenOnSave(() => saveFlow.saveFileAs(path), get().activeDocumentId, by),
    saveFileForDocument: (documentId) => chosenOnSave(() => saveFlow.saveFileForDocument(documentId), documentId),

    openOpenedFile: async (opened, labels, options) => {
      await exportImportActions.openOpenedFile(opened, labels, options);
      const { filePath } = get();
      if (opened.ref?.kind === 'path' && filePath !== null && samePath(filePath, opened.ref.path)) get().chooseFile(opened.ref.path);
    },

    parseExternalSource: async (filePath: string, labels) => {
      if (!isTauri()) return null;
      try {
        const { readTextFile, readFile } = await import('@tauri-apps/plugin-fs');
        const version = await get().externalSourceVersion(filePath);
        const source = await readExternalSource(filePath, { readTextFile, readFile }, labels, formatReadOptions());
        if (source.ifcPlanningRepairs) await notifySourceRepair(source);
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
      const refresh = beginExternalSourceRefresh();
      const observe = refresh.observe();
      const src = await readPreferringOpen({ kind: 'path', filePath }, labels, () => get().parseExternalSource(filePath, labels));
      if (!src) return null;
      observe(src);
      if (!refresh.isCurrent(src)) return { refreshed: 0, missing: 0 };
      const result = refreshExternalAnchors(get().tasks, src, 'project-or-path', refresh.skipsLink);
      if (result.changed) applyRefreshedTasks(refresh.documentId, result.tasks);
      refresh.publish([src], result.matchedLinks);
      announceUnsavedOpenSources(refresh.documentId, [{ kind: 'path', filePath }]);
      return { refreshed: result.refreshed, missing: result.missing };
    },

    subscribeExternalProjectRefresh: listener => {
      externalProjectRefreshListeners.add(listener);
      return () => { externalProjectRefreshListeners.delete(listener); };
    },

    refreshExternalProjectAnchors: async (taskId, linkId, labels) => {
      if (isTauri() || siteStorageAvailable()) return null;
      const tasksAtStart = get().tasks;
      const selected = tasksAtStart.find(task => task.id === taskId)?.externalLinks?.find(link => link.id === linkId);
      const locator = selected ? externalSourceLocatorOf(selected.sourceRef) : null;
      if (locator?.kind !== 'project') return null;
      const scope = externalSourceScopeOf(locator);
      const refresh = beginExternalSourceRefresh();
      const observe = refresh.observe();
      const src = await readPreferringOpen(locator, labels,
        () => get().parseExternalProjectSource(locator.projectId, { prompt: true }, labels));
      if (!src || src.projectId !== locator.projectId || src.filePath || src.siteFileId) return null;
      observe(src);
      if (!refresh.isCurrent(src)) return { refreshed: 0, missing: 0 };
      const { tasks } = get();
      if (tasks !== tasksAtStart) {
        const scopedLinks = (rows: readonly Task[]) => new Map(rows.flatMap(task =>
          (task.externalLinks ?? []).filter(link => linkMatchesSource(link, src, scope))
            .map(link => [JSON.stringify([task.id, link.id]), link] as const)));
        const before = scopedLinks(tasksAtStart);
        const after = scopedLinks(tasks);
        if (before.size !== after.size || [...before].some(([key, link]) => after.get(key) !== link)) return null;
      }
      const result = refreshExternalAnchors(tasks, src, scope, refresh.skipsLink);
      if (result.changed) applyRefreshedTasks(refresh.documentId, result.tasks);
      refresh.publish([src], result.matchedLinks);
      announceUnsavedOpenSources(refresh.documentId, [locator]);
      if (result.matchedLinks.length > 0) {
        for (const listener of externalProjectRefreshListeners) listener(refresh.documentId, locator.projectId);
      }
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

    beginExternalSourceRefresh,

    followOtherPlannings: () => {
      const state = get();
      if (!state.tasks.some(task => task.externalLinks?.some(isPlanningRelation))) return;
      for (const { source } of otherPlanningsOf(state, state.activeDocumentId, state.getOpenDocumentPayloads())) {
        const refresh = beginExternalSourceRefresh();
        const result = refreshExternalAnchors(get().tasks, source, 'project-without-path');
        if (!result.changed) continue;
        applyRefreshedTasks(refresh.documentId, result.tasks);
        refresh.publish([source], result.matchedLinks);
      }
    },

    acceptExternalSourceUpdate: (source: ExternalSourceDoc, { calculate = true } = {}) => {
      const refresh = beginExternalSourceRefresh();
      const result = refreshFromOutside(get().tasks, source, externalSourceScope(source));
      const applied = result.changed && applyRefreshedTasks(refresh.documentId, result.tasks, calculate);
      refresh.publish([source], result.matchedLinks);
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
        const source = await readExternalSiteSource(await readSiteSourceFile(siteFileId), labels, formatReadOptions());
        if (source.ifcPlanningRepairs) await notifySourceRepair(source);
        return source;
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
      const choice = beginExternalSourceHandleChoice();
      try {
        const picked = await pickFilesWeb(SOURCE_FILE_FILTERS, false, { failOnSelectedReadError: true });
        if (!picked) return { kind: 'cancelled' };
        const [{ file, handle }] = picked;
        const source = await readExternalSourceFile(file, labels, formatReadOptions());
        if (source.ifcPlanningRepairs) await notifySourceRepair(source);
        return {
          kind: 'file', source,
          rememberHandle: () => handle ? rememberExternalSourceHandle(source.projectId, handle, choice) : Promise.resolve(),
        };
      } catch (err) {
        console.error('chooseExternalSourceFile:', err);
        return { kind: 'failed' };
      }
    },

    refreshExternalAnchorsFromChosenFiles: async (labels) => {
      const refresh = beginExternalSourceRefresh();
      const choice = beginExternalSourceHandleChoice();
      let picked;
      try {
        picked = await pickFilesWeb(SOURCE_FILE_FILTERS, true);
      } catch (err) {
        console.error('refreshExternalAnchorsFromChosenFiles:', err);
        return null;
      }
      if (!picked || get().activeDocumentId !== refresh.documentId) return null;
      const projectIds = new Set<string>();
      for (const task of get().tasks) {
        for (const link of linksFromOutside(task)) {
          const locator = externalSourceLocatorOf(link.sourceRef);
          if (locator?.kind === 'project') projectIds.add(locator.projectId);
        }
      }
      const candidates = new Map<string, { source: ExternalSourceRead; handle: FileSystemFileHandle | null }>();
      let unmatched = 0;
      for (const { file, handle } of picked) {
        const observe = refresh.observe();
        let source: ExternalSourceRead;
        try {
          source = await readExternalSourceFile(file, labels, formatReadOptions());
        } catch (err) {
          console.error('refreshExternalAnchorsFromChosenFiles: kon bestand niet lezen:', file.name, err);
          unmatched++;
          continue;
        }
        if (!projectIds.has(source.projectId)) { unmatched++; continue; }
        observe(source);
        candidates.set(source.projectId, { source, handle });
      }
      for (const [projectId, candidate] of candidates) {
        const observe = refresh.observe();
        const locator: ExternalSourceLocator = { kind: 'project', projectId };
        const open = openDirtySource(locator);
        if (!open) continue;
        const source = await readOpenSource(open, locator, labels);
        if (get().activeDocumentId !== refresh.documentId) return null;
        if (!source) {
          candidates.delete(projectId);
          get().notify(refusalNotice({
            messageKey: 'notifications.externalOpenSourceUnread',
            params: { file: openSourceName(locator, open.payload) },
          }));
          continue;
        }
        observe(source);
        candidate.source = source;
      }
      const accepted = [...candidates.values()].filter(({ source }) => refresh.isCurrent(source));
      const sourceDocs = accepted.map(({ source }) => source);
      const readProjectIds = sourceDocs.map(source => source.projectId);
      const { tasks, refreshed, missing, changed, matchedLinks } = refreshFromSources(
        get().tasks, sourceDocs, undefined, undefined, refresh.skipsLink,
      );
      if (changed) applyRefreshedTasks(refresh.documentId, tasks);
      refresh.publish(sourceDocs, matchedLinks);
      announceUnsavedOpenSources(refresh.documentId, readProjectIds.map(projectId => ({ kind: 'project', projectId })));
      await Promise.all(accepted.flatMap(({ source, handle }) => {
        const updates: Promise<void>[] = [];
        if (handle) updates.push(rememberExternalSourceHandle(source.projectId, handle, choice));
        if (source.ifcPlanningRepairs) updates.push(notifySourceRepair(source));
        return updates;
      }));
      return { refreshed, missing, sources: sourceDocs.length, unmatched, readProjectIds };
    },

    refreshAllExternalAnchors: async (labels) => {
      const refresh = beginExternalSourceRefresh();
      const paths = new Map<string, string>();
      let unusablePathCount = 0;
      const projectIds = new Set<string>();
      const siteFileIds = new Set<string>();
      get().followOtherPlannings();
      for (const task of get().tasks) {
        for (const link of linksFromOutside(task)) {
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

      const sourceDocs: ExternalSourceDoc[] = [];
      let unread = 0;
      const unreadProjectIds: string[] = [];
      const savedProjectIds = [...projectIds].filter(projectId => !openDirtySource({ kind: 'project', projectId }));
      const observeSavedProjects = refresh.observe();
      const projectSources = savedProjectIds.length > 0
        ? await get().readExternalProjectSources(savedProjectIds, labels)
        : new Map<string, ExternalSourceRead | null>();
      const projectDocs: ExternalSourceDoc[] = [];
      for (const projectId of projectIds) {
        const observeOpenProject = refresh.observe();
        const locator: ExternalSourceLocator = { kind: 'project', projectId };
        const src = await readPreferringOpen(locator, labels, async () => projectSources.get(projectId) ?? null);
        if (!src) { unread++; unreadProjectIds.push(projectId); continue; }
        if (src === projectSources.get(projectId)) observeSavedProjects(src);
        else observeOpenProject(src);
        projectDocs.push(src);
      }
      for (const p of paths.values()) {
        const observe = refresh.observe();
        const locator: ExternalSourceLocator = { kind: 'path', filePath: p };
        const src = await readPreferringOpen(locator, labels, () => get().parseExternalSource(p, labels));
        if (!src) { unread++; continue; }
        observe(src);
        sourceDocs.push(src);
      }
      sourceDocs.push(...projectDocs);
      for (const siteFileId of siteFileIds) {
        const observe = refresh.observe();
        const locator: ExternalSourceLocator = { kind: 'site', siteFileId };
        const src = await readPreferringOpen(locator, labels, () => get().parseExternalSiteSource(siteFileId, labels));
        if (!src) { unread++; continue; }
        observe(src);
        sourceDocs.push(src);
      }

      if (get().activeDocumentId !== refresh.documentId) {
        return { refreshed: 0, missing: 0, sources: sourceDocs.length, unread, unreadProjectIds, readProjectIds: [] };
      }

      const { result, accepted } = refresh.prepareBatch(get().tasks, sourceDocs);
      const { tasks, refreshed, changed: anyChanged } = result;
      const missing = unusablePathCount + result.missing;

      if (anyChanged) applyRefreshedTasks(refresh.documentId, tasks);
      refresh.publish(accepted, result.matchedLinks);
      const locators = accepted.flatMap(source => externalSourceLocatorOf(source) ?? []);
      announceUnsavedOpenSources(refresh.documentId, locators);
      const readProjectIds = locators.flatMap(locator => locator.kind === 'project' ? [locator.projectId] : []);
      return { refreshed, missing, sources: sourceDocs.length, unread, unreadProjectIds, readProjectIds };
    },

    readExternalSourceUpdate: async (update, labels) => {
      if (update.openDocumentId === undefined) {
        const src = await get().readExternalSourceAt(update.locator, labels);
        return src?.version !== undefined && src.version !== update.version ? null : src;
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
