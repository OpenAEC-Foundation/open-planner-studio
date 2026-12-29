import type { ReportZones } from '@/utils/reportZones';
import type { PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import { minuteModelTransition, minuteModelNotice, recordMinuteModelTransition, type MinuteModelTransition } from '../minuteModelTransition';
import { castDraft } from 'immer';
import type { AppState } from '../appStore';
import { rememberCopy, sourceScanOf, type SourceScan } from '../documentSource';
import { documentContentOf, type DocumentContentRef, type DocumentSaveState, type FinishSeed } from '../documentSaveState';
import { modelOrigin, preparePromotion, type VariantLink, type VariantPromotion } from '../planVariant';
import { snapshotOfPayload } from '../snapshot';
import { copyTitle, openProjectNames } from '../copyTitle';
import { canAddPlanningTo, planningAddedTo, workplanOf } from '../otherPlannings';
import { samePath } from '@/services/fileAccess/foreignSourceTarget';
import type { StoreRuntime } from '../runtime/storeRuntime';
import type { AppSlice, AppSliceFactory } from './types';
import { generateId } from '@/utils/id';
import { dropSourceCopyRequest, inheritSourceCopy } from '@/services/recovery/recoverySourceCopyRequests';
import {
  capturePayload,
  hydratePayload,
  freshPayload,
  payloadFromInput,
  type DocumentPayload,
  type TargetFingerprint,
  type RecoveryDocInput,
} from '../documentContract';
import { HOST_EVENTS } from '@/services/extensionEvents';
import { whenProjectFileWritesIdle } from '@/services/fileAccess/writeCoordinator';
import { documentTitle, untitledOrdinals } from '@/utils/documents';
import { documentProjectCode } from '@/utils/documentProjectCode';
import { solveProject, cloneTasksForSolve } from '@/engine/scheduler/solveProject';
import { solveInputFor } from '@/engine/scheduler/solveInput';
import type { XerImportMetadata, XerResourceMetadata } from '@/services/importTypes';
import {
  bindXerImportMetadataToArchive,
  XerSourceArchiveValidationError,
  type XerSourceArchive,
} from '@/services/xerSourceArchive';
import {
  appendAdoptedHistory,
  invalidateDocumentRedo,
  removeSessionHistoryForDocumentFromState,
  replaceSessionHistoryState,
  type AdoptedHistoryEvent,
} from '../sessionHistory';
import { isActivePristine } from '../activePlaceholder';
import {
  applyRecordedDatesOnLoad,
  conversionRecordedDates,
  materializeLibraryBoundary,
  prepareLoadedPayload,
  type DocumentActivationMaterialization,
} from '../documentActivation';
import type { IFCSaveSource } from '../ifcSaveInput';
import { withXerArchiveIssueNotice } from '../xerArchiveIssueNotice';
import { finishModelRead, ifcxModelSession } from '@/services/ifc/ifcxModelSession';
import { scheduleFailedNotice } from '../scheduleErrorNotice';
import { resetDocumentScopedUI } from '../documentScopedUi';
import { scheduleShiftMatches, scheduleShiftNotice, setDocumentShift, type ScheduleShift } from '../scheduleShift';
import { applyActivationResults } from '../documentActivation';
import { primeSupersededJson } from '../supersededJson';
import { setSavingBeforeClose } from '../uiFields';
import { setProjectAutoSave } from '../projectPatch';
import {
  mergeCalendarLibrarySettle, notifyCalendarLibrarySettle, NO_CALENDAR_LIBRARY_SETTLE, type CalendarLibrarySettle,
} from '../calendarTasks';

export type { DocumentPayload, RecoveryDocInput } from '../documentContract';

interface DocumentEntry {
  id: string;
  reportZones?: ReportZones;
  payload: DocumentPayload | null;
  pendingWorkRuleSettle?: CalendarLibrarySettle;
  pendingScheduleShift?: ScheduleShift;
  saveState?: DocumentSaveState;
  content?: number;
  finishSeed?: FinishSeed;
  changedOnDisk?: true;
  sourceScan?: SourceScan;
  variant?: VariantLink;
}

function publishActivation(s: AppState, activation: DocumentActivationMaterialization): void {
  hydratePayload(s, activation.payload);
  applyActivationResults(s, activation);
  primeSupersededJson(s);
}

function announceWorkRuleSettle(
  notify: AppState['notify'],
  documentId: string,
  entry: Pick<DocumentEntry, 'pendingWorkRuleSettle'> | null,
  activation: DocumentActivationMaterialization,
): void {
  const pending = entry?.pendingWorkRuleSettle ?? NO_CALENDAR_LIBRARY_SETTLE;
  notifyCalendarLibrarySettle(notify, documentId, mergeCalendarLibrarySettle(pending, activation.workRuleSettle));
}

export interface DocumentInfo {
  id: string;
  title: string;
  isDirty: boolean;
  isActive: boolean;
  untitledOrdinal?: number;
}

export interface DocumentSlice {
  documents: DocumentEntry[];
  activeDocumentId: string;
  setReportZones: (zones: ReportZones | undefined) => void;
  newDocument: () => string;
  duplicateDocument: (name?: string, asVariant?: boolean) => string;
  addPlanningToFile: (name: string) => string | null;
  prepareVariantPromotion: () => VariantPromotion | null;
  switchDocument: (id: string) => void;
  closeDocument: (id: string, options?: { onlyIfClean?: boolean }) => boolean;
  waitForSavesBeforeClose: () => Promise<void> | null;
  requestCloseDocument: (id: string) => void;
  closeDocumentAfterSaves: (id: string, options?: { onlyIfClean?: boolean }) => Promise<boolean>;
  getOpenDocuments: () => DocumentInfo[];
  getOpenDocumentPayloads: () => { id: string; payload: DocumentPayload }[];
  settledOpenDocuments: () => { state: AppState; docs: { id: string; payload: DocumentPayload }[] };
  restoreDocuments: (docs: RecoveryDocInput[], activeId: string | null) => { skippedIds: string[] };
  adoptDocument: (doc: RecoveryDocInput, history: readonly AdoptedHistoryEvent[], from: DocumentOrigin) => Adopted;
  adoptHistory: (history: readonly AdoptedHistoryEvent[]) => void;
  recalculateStaleSleepingDocuments: () => number;
  setAutoSaveToFile: (enabled: boolean) => void;
  markAutoSaveVersionSaved: (document: DocumentContentRef, source: IFCSaveSource, prepared?: PreparedIfcWrite, written?: TargetFingerprint | null, writtenName?: string,
    ifcxSource?: import('@/services/ifc/ifcx/ifcxSource').IfcxSource) => void;
}

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function cloneXerResourceMetadata(source: XerResourceMetadata): XerResourceMetadata {
  return {
    catalog: source.catalog,
    assignments: source.assignments.map(assignment => ({
      ...assignment,
      entity: { ...assignment.entity },
      ...(assignment.assignedRole ? { assignedRole: { ...assignment.assignedRole } } : {}),
      quantities: { ...assignment.quantities },
      rawCurves: { ...assignment.rawCurves },
      costs: { ...assignment.costs },
    })),
    issues: source.issues.map(issue => ({ ...issue })),
  };
}

function cloneXerImportMetadata(
  source: XerImportMetadata,
  archive: XerSourceArchive | null,
): XerImportMetadata {
  if (archive && source.sourceProjectId) {
    return bindXerImportMetadataToArchive(archive, source.sourceProjectId);
  }
  const { resources, metadata, ...withoutCatalogs } = source;
  const clone = deepClone(withoutCatalogs);
  return {
    ...clone,
    ...(resources ? { resources: cloneXerResourceMetadata(resources) } : {}),
    ...(metadata ? { metadata } : {}),
  };
}

function restoredPayload(candidate: RecoveryDocInput): { raw: DocumentPayload; prepared: DocumentPayload } {
  const raw = payloadFromInput(candidate);
  const prepared = prepareLoadedPayload(raw, { recompute: true });
  applyRecordedDatesOnLoad(raw.tasks, prepared, candidate, candidate.datesAsRecorded);
  return { raw, prepared };
}

function shareRecoveredXerArchives(docs: readonly RecoveryDocInput[]): RecoveryDocInput[] {
  const canonicalByDigest = new Map<string, XerSourceArchive[]>();
  const metadataCache = new WeakMap<XerSourceArchive, string>();
  const canonicalMetadata = (archive: XerSourceArchive): string => {
    const cached = metadataCache.get(archive);
    if (cached !== undefined) return cached;
    const stable = (value: unknown): string => {
      if (value === null || typeof value !== 'object') return JSON.stringify(value);
      if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
      return `{${Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
        .map(([key, child]) => `${JSON.stringify(key)}:${stable(child)}`).join(',')}}`;
    };
    const result = stable({ diagnostics: archive.diagnostics, readModel: archive.readModel });
    metadataCache.set(archive, result);
    return result;
  };
  const sameArchive = (left: XerSourceArchive, right: XerSourceArchive): boolean =>
    left.schemaVersion === right.schemaVersion
    && left.format === right.format
    && left.byteLength === right.byteLength
    && left.sha256 === right.sha256
    && left.encoding === right.encoding
    && left.bom === right.bom
    && left.newline === right.newline
    && left.byteChunks.length === right.byteChunks.length
    && left.byteChunks.every((chunk, index) => chunk === right.byteChunks[index])
    && canonicalMetadata(left) === canonicalMetadata(right);
  const bindDocumentToArchive = (
    doc: RecoveryDocInput,
    archive: XerSourceArchive,
  ): RecoveryDocInput => {
    const selector = doc.xerSourceProjectId ?? doc.xer?.sourceProjectId;
    if (!selector) {
      throw new XerSourceArchiveValidationError('XER-recovery mist een documentselector');
    }
    const metadata = bindXerImportMetadataToArchive(archive, selector);
    return {
      ...doc,
      xerSourceArchive: archive,
      xerSourceProjectId: selector,
      xer: metadata,
    };
  };
  return docs.map(doc => {
    const archive = doc.xerSourceArchive;
    if (!archive) return doc;
    const key = `${archive.byteLength}:${archive.sha256}`;
    const candidates = canonicalByDigest.get(key) ?? [];
    const canonical = candidates.find(candidate => sameArchive(candidate, archive));
    if (canonical) return bindDocumentToArchive(doc, canonical);
    candidates.push(archive);
    canonicalByDigest.set(key, candidates);
    return bindDocumentToArchive(doc, archive);
  });
}

export interface DocumentOrigin {
  path: string | null;
  part?: string;
}

export type Adopted = 'adopted' | 'open here' | 'not calculable';

export function openHere(state: AppState, id: string, from: DocumentOrigin): boolean {
  if (state.documents.some((d) => d.id === id)) return true;
  const { path, part } = from;
  if (path === null) return false;
  return state.getOpenDocumentPayloads().some(({ payload }) =>
    payload.filePath !== null && samePath(payload.filePath, path) && (part === undefined || workplanOf(payload) === part));
}

interface RestoredActivation {
  doc: RecoveryDocInput;
  payload: DocumentPayload;
  activation: DocumentActivationMaterialization;
  conversion: MinuteModelTransition;
}

function restoredActivation(doc: RecoveryDocInput, state: AppState): RestoredActivation {
  const { raw, prepared } = restoredPayload(doc);
  const activation = materializeLibraryBoundary({
    payload: prepared, companies: state.companies, pools: state.pools, mode: 'open-boundary',
  });
  const conversion = minuteModelTransition(raw, activation.payload, () => conversionRecordedDates(raw.tasks, doc));
  activation.payload = conversion.after;
  return { doc, payload: conversion.after, activation, conversion };
}

function announceRestored(
  runtime: StoreRuntime, get: () => AppState, restored: RestoredActivation, docs: readonly RecoveryDocInput[],
): void {
  const { doc, payload, activation, conversion } = restored;
  announceWorkRuleSettle(get().notify, doc.id, null, activation);
  const conversionNotice = minuteModelNotice(conversion);
  if (conversionNotice) get().notify(conversionNotice);
  const cpm = payload.cpmResult;
  const failed = scheduleFailedNotice(cpm);
  if (failed) get().notify(failed);
  const archiveNotice = withXerArchiveIssueNotice(undefined, docs.map(d => d.xerArchiveIssue));
  if (archiveNotice) get().notify(archiveNotice);
  for (const d of docs) {
    const source = d.ifcxReferences?.modelSource;
    if (source && !ifcxModelSession(d.ifcxReferences)?.elements) {
      get().notify({ severity: 'info', messageKey: 'ifcx.model.unchecked', params: { file: source.fileName },
        sticky: true, dedupeKey: `ifcx-model-${d.id}` });
    }
  }
  runtime.emitHostEvent(HOST_EVENTS.scheduleCalculated, {
    hasError: !!cpm?.error,
    error: cpm?.error ?? null,
    criticalTasks: payload.tasks.filter(task => task.time.isCritical).length,
  });
  runtime.emitHostEvent(HOST_EVENTS.projectLoaded, {
    tasks: doc.tasks.length,
    sequences: doc.sequences.length,
    resources: doc.resources.length,
  });
}

function saveWaitWithNotice(setShown: (shown: boolean) => void): () => Promise<void> | null {
  let waiters = 0;
  return () => {
    const idle = whenProjectFileWritesIdle('close');
    if (!idle) return null;
    if (waiters++ === 0) setShown(true);
    return idle.finally(() => { if (--waiters === 0) setShown(false); });
  };
}

function initialDocumentRegistry(): Pick<DocumentSlice, 'documents' | 'activeDocumentId'> {
  const id = generateId('doc');
  return { documents: [{ id, payload: null }], activeDocumentId: id };
}

function announcePendingShift(
  entry: DocumentEntry, set: Parameters<AppSlice<DocumentSlice>>[0], get: () => AppState,
): void {
  const shift = entry.pendingScheduleShift;
  if (!shift || !scheduleShiftMatches(get(), shift)) return;
  set(s => setDocumentShift(s, entry.id, shift));
  get().notify(scheduleShiftNotice(shift.report));
}

function activateOpenDocument(
  runtime: StoreRuntime, set: Parameters<AppSlice<DocumentSlice>>[0], get: () => AppState, id: string, promotion?: DocumentPayload,
): void {
  const state = get();
  runtime.resetUndoCoalescing();
  const target = state.documents.find((d) => d.id === id);
  if (!target || !target.payload) return;
  runtime.ifcSaveCompute?.stopWaitingForOpening?.(state.activeDocumentId);
  const outgoing = capturePayload(state);
  const before = target.payload;
  const incoming = promotion ?? before;
  const activation = materializeLibraryBoundary({
    payload: incoming, companies: state.companies, pools: state.pools, mode: 'silent-switch',
  });
  set((s) => {
    const cur = s.documents.find((d) => d.id === s.activeDocumentId);
    if (cur) cur.payload = castDraft(outgoing);
    const inc = s.documents.find((d) => d.id === id);
    if (inc) {
      inc.payload = null;
      delete inc.pendingWorkRuleSettle;
      delete inc.pendingScheduleShift;
    }
    s.activeDocumentId = id;
    resetDocumentScopedUI(s);
    if (activation.invalidateRedoScope) invalidateDocumentRedo(s, id);
    publishActivation(s, activation);
    if (promotion) runtime.recordDocumentDataHistory(s, snapshotOfPayload(before), id, 'Variant overnemen');
  });
  announcePendingShift(target, set, get);
  announceWorkRuleSettle(get().notify, id, target, activation);
  runtime.emitHostEvent(HOST_EVENTS.projectLoaded, {
    tasks: incoming.tasks.length,
    sequences: incoming.sequences.length,
    resources: incoming.resources.length,
  });
}

export const createDocumentSlice: AppSliceFactory<DocumentSlice> = (runtime) => (set, get) => ({
  ...initialDocumentRegistry(),

  setReportZones: zones => set(s => {
    const entry = s.documents.find(d => d.id === s.activeDocumentId);
    if (!entry) return;
    if (zones) entry.reportZones = zones;
    else delete entry.reportZones;
  }),

  newDocument: () => {
    runtime.finishPendingTextEdits();
    const state = get();
    const outgoing = capturePayload(state);
    const newId = generateId('doc');
    const activation = materializeLibraryBoundary({
      payload: freshPayload(state.ui.autoSaveByDefault), companies: state.companies, pools: state.pools, mode: 'silent-switch',
    });
    set((s) => {
      const cur = s.documents.find((d) => d.id === s.activeDocumentId);
      if (cur) cur.payload = castDraft(outgoing);
      s.documents.push({ id: newId, payload: null });
      s.activeDocumentId = newId;
      resetDocumentScopedUI(s);
      publishActivation(s, activation);
    });
    runtime.emitHostEvent(HOST_EVENTS.projectNew);
    return newId;
  },

  addPlanningToFile: (name) => {
    runtime.finishPendingTextEdits();
    runtime.resetUndoCoalescing();
    const source = get();
    const src = capturePayload(source);
    if (!canAddPlanningTo(src)) return null;
    const { own, added } = planningAddedTo(src, freshPayload(), name);
    const newId = generateId('doc');
    const activation = materializeLibraryBoundary({
      payload: added, companies: source.companies, pools: source.pools, mode: 'silent-switch',
    });
    set((s) => {
      const cur = s.documents.find((d) => d.id === s.activeDocumentId);
      if (cur) cur.payload = castDraft(own);
      s.documents.push({ id: newId, payload: null });
      s.activeDocumentId = newId;
      resetDocumentScopedUI(s);
      publishActivation(s, activation);
    });
    get().settleLayoutSession();
    runtime.emitHostEvent(HOST_EVENTS.projectNew);
    return newId;
  },

  duplicateDocument: (name, asVariant = false) => {
    runtime.finishPendingTextEdits();
    runtime.resetUndoCoalescing();
    const source = get();
    const src = capturePayload(source);
    const copyName = name ?? copyTitle(src.project.name, openProjectNames(source));
    const newId = generateId('doc');
    if (source.activeDocumentId) inheritSourceCopy(source.activeDocumentId, newId);

    const autoSaveToFile = !asVariant && source.ui.autoSaveByDefault;
    const copy: DocumentPayload = {
      project: { ...deepClone(src.project), name: copyName },
      calendar: deepClone(src.calendar),
      tasks: deepClone(src.tasks),
      sequences: deepClone(src.sequences),
      resources: deepClone(src.resources),
      assignments: deepClone(src.assignments),
      calendars: deepClone(src.calendars),
      activityCodeTypes: deepClone(src.activityCodeTypes),
      customFieldDefs: deepClone(src.customFieldDefs),
      customTaskTypes: deepClone(src.customTaskTypes),
      baselines: deepClone(src.baselines),
      activeBaselineId: src.activeBaselineId,
      comparedBaselineIds: [src.comparedBaselineIds[0], src.comparedBaselineIds[1]],
      cpmResult: src.cpmResult,
      resourceLoadResult: src.resourceLoadResult,
      scheduleStale: src.scheduleStale,
      recordedRecalcPending: src.recordedRecalcPending,
      recordedDates: src.recordedDates,
      datesAsRecorded: src.datesAsRecorded,
      minuteModelPending: src.minuteModelPending,
      selectedTaskIds: [],
      activeTaskId: null,
      view: deepClone(src.view),
      collapsedTaskIds: deepClone(src.collapsedTaskIds),
      filePath: null,
      fileHandle: null,
      siteFileId: null,
      siteFileVersion: null,
      knownTargetFingerprint: null,
      fileFormat: src.fileFormat,
      autoSaveToFile,
      autoSaveStart: autoSaveToFile ? 'on' : 'off',
      isDirty: true,
      xerImportMetadata: src.xerImportMetadata
        ? cloneXerImportMetadata(src.xerImportMetadata, src.xerSourceArchive)
        : null,
      xerSourceArchive: src.xerSourceArchive,
      xerSourceProjectId: src.xerSourceProjectId,
      ifcSource: src.ifcSource,
      ifcxSource: src.ifcxSource,
      recoveredIfcxBom: src.recoveredIfcxBom,
      foreignSourceMark: src.foreignSourceMark,
      ifcxReferences: src.ifcxReferences,
      taskTypesVisible: src.taskTypesVisible,
      importPristine: false,
      xerArchiveIssue: src.xerArchiveIssue,
      ifcGlobalIds: src.ifcGlobalIds,
      ifcLiteralCalendarIds: src.ifcLiteralCalendarIds,
      ifcUnreadableJson: src.ifcUnreadableJson,
    };
    const activation = materializeLibraryBoundary({
      payload: copy, companies: source.companies, pools: source.pools, mode: 'silent-switch',
    });
    const variant = asVariant ? {
      main: documentContentOf(source, source.activeDocumentId)!, generatedName: copyName,
      original: { ...snapshotOfPayload(src), cpmResult: null }, modelOrigin: modelOrigin(src.ifcSource),
    } : undefined;
    const pendingScan = sourceScanOf(source, source.activeDocumentId);
    if (pendingScan) {
      rememberCopy(source, pendingScan, source.activeDocumentId, newId, { filePath: null, siteFileId: null, fileHandle: null },
        name === undefined ? copyName : null);
    }

    set((s) => {
      const cur = s.documents.find((d) => d.id === s.activeDocumentId);
      if (cur) cur.payload = castDraft(src);
      const scan = sourceScanOf(s, s.activeDocumentId);
      s.documents.push(castDraft({ id: newId, payload: null, ...(variant ? { variant } : {}), ...(scan ? { sourceScan: scan } : {}) }));
      s.activeDocumentId = newId;
      resetDocumentScopedUI(s);
      publishActivation(s, activation);
    });
    announceWorkRuleSettle(get().notify, newId, null, activation);
    get().settleLayoutSession();
    runtime.emitHostEvent(HOST_EVENTS.projectLoaded, {
      tasks: copy.tasks.length,
      sequences: copy.sequences.length,
      resources: copy.resources.length,
    });
    return newId;
  },

  prepareVariantPromotion: () => {
    runtime.finishPendingTextEdits();
    return preparePromotion(get, (id, payload) => activateOpenDocument(runtime, set, get, id, payload), runtime.ifcSaveCompute);
  },

  switchDocument: (id) => {
    if (id === get().activeDocumentId) return;
    runtime.finishPendingTextEdits();
    activateOpenDocument(runtime, set, get, id);
    get().followOtherPlannings();
  },

  closeDocument: (id, options) => {
    runtime.finishPendingTextEdits();
    const state = get();
    if (!state.documents.some((d) => d.id === id)) return false;
    if (options?.onlyIfClean && state.getOpenDocuments().some((doc) => doc.id === id && doc.isDirty)) return false;
    dropSourceCopyRequest(id);

    if (state.documents.length === 1) {
      const newId = generateId('doc');
      const activation = materializeLibraryBoundary({
        payload: freshPayload(state.ui.autoSaveByDefault), companies: state.companies, pools: state.pools, mode: 'silent-switch',
      });
      set((s) => {
        removeSessionHistoryForDocumentFromState(s, id);
        s.documents = [{ id: newId, payload: null }];
        s.activeDocumentId = newId;
        resetDocumentScopedUI(s);
        publishActivation(s, activation);
      });
      runtime.emitHostEvent(HOST_EVENTS.projectNew);
      return true;
    }

    if (id !== state.activeDocumentId) {
      set((s) => {
        removeSessionHistoryForDocumentFromState(s, id);
        s.documents = s.documents.filter((d) => d.id !== id);
      });
      return true;
    }

    const idx = state.documents.findIndex((d) => d.id === id);
    const neighbor = state.documents[idx + 1] ?? state.documents[idx - 1];
    const incoming = neighbor.payload!;
    const activation = materializeLibraryBoundary({
      payload: incoming, companies: state.companies, pools: state.pools, mode: 'silent-switch',
    });
    set((s) => {
      removeSessionHistoryForDocumentFromState(s, id);
      s.documents = s.documents.filter((d) => d.id !== id);
      const n = s.documents.find((d) => d.id === neighbor.id);
      if (n) {
        n.payload = null;
        delete n.pendingWorkRuleSettle;
        delete n.pendingScheduleShift;
      }
      s.activeDocumentId = neighbor.id;
      resetDocumentScopedUI(s);
      if (activation.invalidateRedoScope) invalidateDocumentRedo(s, neighbor.id);
      publishActivation(s, activation);
    });
    announcePendingShift(neighbor, set, get);
    announceWorkRuleSettle(get().notify, neighbor.id, neighbor, activation);
    runtime.emitHostEvent(HOST_EVENTS.projectLoaded, {
      tasks: incoming.tasks.length,
      sequences: incoming.sequences.length,
      resources: incoming.resources.length,
    });
    return true;
  },

  waitForSavesBeforeClose: (() => {
    const wait = saveWaitWithNotice((shown) => set((s) => { setSavingBeforeClose(s, shown); }));
    return () => {
      runtime.ifcSaveCompute?.stopWaitingForOpening?.();
      return wait();
    };
  })(),

  requestCloseDocument: (id) => {
    if (!get().documents.some(document => document.id === id) || !runtime.finishPendingTextEdits()) return;
    const saving = get().waitForSavesBeforeClose();
    if (saving) {
      void saving.then(() => get().requestCloseDocument(id));
      return;
    }
    const doc = get().getOpenDocuments().find((d) => d.id === id);
    if (!doc) return;
    if (doc.isDirty) get().setUI({ pendingCloseDocId: id });
    else get().closeDocument(id);
  },

  closeDocumentAfterSaves: async (id, options) => {
    if (!runtime.finishPendingTextEdits()) return false;
    for (let saving = get().waitForSavesBeforeClose(); saving; saving = get().waitForSavesBeforeClose()) await saving;
    return get().closeDocument(id, options);
  },

  getOpenDocuments: () => {
    const s = get();
    const rows = s.documents.map((d) => {
      const active = d.id === s.activeDocumentId;
      const filePath = active ? s.filePath : d.payload!.filePath;
      const project = active ? s.project : d.payload!.project;
      const isDirty = active ? s.isDirty : d.payload!.isDirty;
      const xerMeta = active ? s.xerImportMetadata : d.payload!.xerImportMetadata;
      const planning = (active ? s.ifcxReferences : d.payload!.ifcxReferences)?.planning !== undefined;
      return { id: d.id, title: documentTitle(filePath, project.name, documentProjectCode(project, xerMeta), planning), isDirty, isActive: active };
    });
    const ordinals = untitledOrdinals(rows.map((r) => r.title));
    return rows.map((r, i) => (ordinals[i] === undefined ? r : { ...r, untitledOrdinal: ordinals[i] }));
  },

  getOpenDocumentPayloads: () => {
    const s = get();
    return s.documents.map((d) => ({
      id: d.id,
      payload: d.id === s.activeDocumentId ? capturePayload(s) : d.payload!,
    }));
  },

  settledOpenDocuments: () => {
    const state = get();
    return { state, docs: state.getOpenDocumentPayloads().filter(({ id }) => !sourceScanOf(state, id)) };
  },

  setAutoSaveToFile: (enabled) => {
    set((s) => { setProjectAutoSave(s, enabled); });
  },

  markAutoSaveVersionSaved: (document, source, prepared, written = null, writtenName, ifcxSource) => {
    get().commitSavedDocument(document, source, undefined, prepared, false, written, writtenName, ifcxSource);
  },

  restoreDocuments: (docs, activeId) => {
    if (docs.length === 0) return { skippedIds: [] };
    runtime.finishPendingTextEdits();
    const sharedDocs = shareRecoveredXerArchives(docs);
    for (const doc of sharedDocs) finishModelRead(doc.ifcxReferences);
    const state = get();
    const skippedIds: string[] = [];

    const tryOrder = [
      ...sharedDocs.filter((d) => d.id === activeId),
      ...sharedDocs.filter((d) => d.id !== activeId),
    ];
    let restored: RestoredActivation | null = null;
    for (const candidate of tryOrder) {
      try {
        restored = restoredActivation(candidate, state);
        break;
      } catch (err) {
        console.error('Recovery: hersteld document kon niet worden doorgerekend — overgeslagen:', candidate.id, err);
        skippedIds.push(candidate.id);
      }
    }

    const sleepingById = new Map<string, DocumentPayload>();
    for (const d of sharedDocs) {
      if (restored && d.id === restored.doc.id) continue;
      if (skippedIds.includes(d.id)) continue;
      try {
        sleepingById.set(d.id, d.datesAsRecorded ? restoredPayload(d).prepared : payloadFromInput(d));
      } catch (err) {
        console.error('Recovery: hersteld document kon niet worden voorbereid — overgeslagen:', d.id, err);
        skippedIds.push(d.id);
      }
    }

    if (skippedIds.length > 0) {
      get().notify({
        severity: 'error',
        messageKey: 'notifications.recoveryDocumentsSkipped',
        params: { count: skippedIds.length },
        dedupeKey: 'recovery-restore-skipped',
      });
    }

    if (!restored) return { skippedIds };
    const { doc: activeDoc, activation, conversion } = restored;

    set((s) => {
      replaceSessionHistoryState(s, [], 1);
      s.documents = castDraft(sharedDocs
        .filter((d) => !skippedIds.includes(d.id))
        .map((d) => ({
          id: d.id,
          payload: d.id === activeDoc.id ? null : (sleepingById.get(d.id) ?? null),
        })));
      s.activeDocumentId = activeDoc.id;
      resetDocumentScopedUI(s);
      if (activation.invalidateRedoScope) invalidateDocumentRedo(s, activeDoc.id);
      publishActivation(s, activation);
      recordMinuteModelTransition(s, conversion, activeDoc.id);
    });
    announceRestored(runtime, get, restored, sharedDocs.filter(d => !skippedIds.includes(d.id)));
    return { skippedIds };
  },

  adoptDocument: (doc, history, from) => {
    runtime.finishPendingTextEdits();
    runtime.resetUndoCoalescing();
    const state = get();
    if (openHere(state, doc.id, from)) return 'open here';
    const [shared] = shareRecoveredXerArchives([doc]);
    finishModelRead(shared.ifcxReferences);
    let restored: RestoredActivation;
    try {
      restored = restoredActivation(shared, state);
    } catch (err) {
      console.error('Overnemen: document kon niet worden doorgerekend:', doc.id, err);
      return 'not calculable';
    }
    const { activation, conversion } = restored;
    const replaced = isActivePristine(state) ? state.activeDocumentId : null;
    const outgoing = replaced === null ? capturePayload(state) : null;
    runtime.ifcSaveCompute?.stopWaitingForOpening?.(state.activeDocumentId);
    set((s) => {
      if (replaced !== null) {
        removeSessionHistoryForDocumentFromState(s, replaced);
        s.documents = s.documents.filter((d) => d.id !== replaced);
      } else {
        const cur = s.documents.find((d) => d.id === s.activeDocumentId);
        if (cur) cur.payload = castDraft(outgoing);
      }
      s.documents.push({ id: shared.id, payload: null });
      s.activeDocumentId = shared.id;
      resetDocumentScopedUI(s);
      appendAdoptedHistory(s, history);
      if (activation.invalidateRedoScope) invalidateDocumentRedo(s, shared.id);
      publishActivation(s, activation);
      recordMinuteModelTransition(s, conversion, shared.id);
    });
    announceRestored(runtime, get, restored, [shared]);
    return 'adopted';
  },

  adoptHistory: (history) => set((s) => { appendAdoptedHistory(s, history); }),

  recalculateStaleSleepingDocuments: () => {
    const state = get();
    const updates: { id: string; payload: DocumentPayload }[] = [];
    for (const entry of state.documents) {
      if (entry.id === state.activeDocumentId) continue;
      const payload = entry.payload;
      if (!payload || !payload.scheduleStale || payload.minuteModelPending) continue;

      let next: DocumentPayload;
      try {
        const tasks = cloneTasksForSolve(payload.tasks);
        const result = solveProject(
          solveInputFor(payload.project, tasks, payload.sequences, payload.calendar, payload.calendars), payload.tasks);
        if (result.error) continue;
        next = {
          ...payload, tasks, cpmResult: result, scheduleStale: false, resourceLoadResult: null,
          datesAsRecorded: false, recordedDates: null, recordedRecalcPending: false,
        };
      } catch {
        continue;
      }
      updates.push({ id: entry.id, payload: next });
    }

    if (updates.length === 0) return 0;
    set((s) => {
      for (const u of updates) {
        const entry = s.documents.find((d) => d.id === u.id);
        if (!entry || entry.payload === null) continue;
        entry.payload = castDraft(u.payload);
      }
    });
    return updates.length;
  },
});
