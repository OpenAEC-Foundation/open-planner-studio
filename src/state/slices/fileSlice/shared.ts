import { ifcxPlanningsOf } from '../../ifcxPlanningQuestion';
import { documentFields } from '../../documentVersion';
import {
  fileIdentityFs, pickSaveTarget, saveNewBytesToRef, saveTargetRef, writeTargetReaders,
  type FileData, type FileFilter, type FileRef, type PickedSaveTarget, type RefuseBeforePlace, type SaveOutcome, type SaveTargetCheck,
} from '@/services/fileAccess';
import { capturedTargetReaders } from '@/services/fileAccess/foreignSourceTarget';
import { replaceOwnPathWithRecovery, type OwnPathReplaceResult } from '../../ownFileReplace';
import { pathFiles } from '@/services/fileAccess/pathFiles';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { addRecent, noteRecentIfcx, removeRecentRef } from '@/services/fileAccess/recentFiles';
import { announceModelWrite, forgetReplacedModel } from '../../openDocumentFor';
import { saveQuestionOpen } from '@/state/blockingDialogs';
import { basename, isIfcxName } from '@/utils/filePath';
import { documentContentOf, type DocumentContentRef } from '../../documentSaveState';
import { refusalNotice } from '@/state/refusalNotice';
import { MergeNeedsPhase2Error } from '@/services/ifc/foreign/mergeErrors';
import { IfcSaveWorkerError } from '@/services/ifc/saveWorker/ifcSaveWorkerError';
import { IfcxTargetChangedError, IfcxWriteRefusedError } from '@/services/ifc/ifcx/ifcxErrors';
import { OPENAEC_SCHEMA_VERSION } from '@/services/ifc/ifcx/profile';
import { schemaVersionInText } from '@/services/ifc/ifcx/schemaImport';
import { isMultiDocumentImport, type OpenedImport } from '@/services/importTypes';
import {
  bomMark, prepareDocumentWrite as prepareDocumentOutput, prepareIfcOutput, IfcWriteBlockedError, type IfcOutput, type IfcOutputCompute,
} from '../../prepareIfcOutput';
import type { PlanOnlyConfirmation } from '@/services/ifc/planOnlyQuestion';
import {
  EXPORT_TARGET_OPEN_DOCUMENT_NOTICE, EXPORT_TARGET_OPEN_IN_TAB_NOTICE, EXPORT_TARGET_OWN_FILE_NOTICE,
  IFC_FOREIGN_MERGE_REFUSED_NOTICE, repairedMergeRefusedNotice, IFC_FOREIGN_TARGET_CHANGED_NOTICE, IFC_FOREIGN_TARGET_EXPORT_NOTICE, IFCX_SAVE_CLASH_NOTICE, IFC_SAVE_WORKER_FAILED_NOTICE, IFC_UNREADABLE_TARGET_EXPORT_NOTICE,
  exportTargetPermission, ifcFullWriteBlocked, ifcWriteBlockedNotice, ifcWriteErrorDetail, refusedWriteTarget,
} from '../../ifcForeignGuard';
import { DOCUMENT_READ_OPTIONS, type FormatReadOptions } from '@/services/formatRegistry';
import { unchangedSaveFields, type IFCWriteInput } from '../../ifcSaveInput';
import type { DocumentPayload, TargetFingerprint } from '../../documentContract';
import { ifcxWriteRefusedNotice, type DocumentFileFormat } from '../../ifcxGuard';
import { documentFileBase } from '@/utils/documents';
import { documentProjectCode } from '@/utils/documentProjectCode';
import type { AppSlice, NotifyInput } from '../types';
import type { StoreRuntime } from '../../runtime/storeRuntime';
import type { AppState } from '../../appStore';
import { otherPlanningsOf } from '../../otherPlannings';

export interface FileSliceDeps {
  readonly runtime: StoreRuntime;
  readonly set: Parameters<AppSlice<unknown>>[0];
  readonly get: Parameters<AppSlice<unknown>>[1];
}

export interface SaveDestination {
  filePath: string;
  fileHandle: FileSystemFileHandle | null;
  siteFileId: string | null;
  siteFileVersion: string | null;
  fileFormat: DocumentFileFormat;
}

export type SaveAsAttempt = { readonly write: IfcOutput; readonly format: DocumentFileFormat; readonly missingSourceSaveAs: boolean };

export type DesktopPlacement = {
  readonly name: string;
  readonly filters: FileFilter[];
  readonly bytes: () => Uint8Array;
  readonly targetCheck: (picked: PickedSaveTarget) => SaveTargetCheck;
  readonly refuseBeforePlace: RefuseBeforePlace;
  readonly replacement: {
    readonly documentId: string | null;
    readonly sha256: (bytes: Uint8Array) => string | Promise<string>;
    readonly planningChanged?: () => boolean;
    readonly commit: (path: string, written: TargetFingerprint) => void;
    readonly notices: (result: OwnPathReplaceResult, path: string) => NotifyInput[];
    readonly failed: (error: unknown) => NotifyInput;
    readonly targetDamaged?: (path: string) => void;
  };
  readonly create: (place: () => Promise<boolean>, outcome: SaveOutcome, bytes: Uint8Array) => Promise<boolean>;
};

export function suggestedFileBase(s: Pick<AppState, 'project' | 'xerImportMetadata'>): string {
  return documentFileBase(s.project.name, documentProjectCode(s.project, s.xerImportMetadata));
}

export function documentFileName(s: Pick<AppState, 'filePath' | 'project' | 'xerImportMetadata'>): string {
  return s.filePath ? basename(s.filePath) : `${suggestedFileBase(s)}.ifc`;
}

export function createFileSliceShared({ runtime, set, get }: FileSliceDeps) {
  const formatReadOptions = (): FormatReadOptions => ({ ...DOCUMENT_READ_OPTIONS });

  const refuseForeignDocumentWrite = (state: AppState = get()): boolean => {
    if (!ifcFullWriteBlocked(state)) return false;
    get().notify(ifcWriteBlockedNotice(state));
    return true;
  };

  const writerData = (write: Extract<IfcOutput, { readonly content: string }>): FileData => write.bytes ?? write.content;
  const prepareAppIfcWrite = async (
    state: AppState, input: IFCWriteInput, planOnly?: PlanOnlyConfirmation, format?: DocumentFileFormat,
    worker: IfcOutputCompute | undefined = runtime.ifcSaveCompute, notify: AppState['notify'] = notice => get().notify(notice),
  ): Promise<IfcOutput | null> => {
    try {
      return await (format ? prepareDocumentOutput(state, input, format, worker, planOnly)
        : prepareIfcOutput(state, input, planOnly, worker));
    }
    catch (error) {
      const detail = ifcWriteErrorDetail(error);
      if (error instanceof IfcWriteBlockedError) notify(ifcWriteBlockedNotice(state));
      else if (error instanceof IfcxTargetChangedError) notify(error.clash ? IFCX_SAVE_CLASH_NOTICE : IFC_FOREIGN_TARGET_CHANGED_NOTICE);
      else if (error instanceof MergeNeedsPhase2Error) {
        const source = state.ifcSource, records = source?.planningRepairRecords;
        notify(source && records?.length ? repairedMergeRefusedNotice(records, state.activeDocumentId, source.sha256) : IFC_FOREIGN_MERGE_REFUSED_NOTICE);
      }
      else if (detail) notify({ severity: 'error', messageKey: 'notifications.saveFailed', ...detail });
      else if (error instanceof IfcxWriteRefusedError) notify(ifcxWriteRefusedNotice(error));
      else if (error instanceof IfcSaveWorkerError) {
        console.error('De opslagworker faalde:', error);
        notify(IFC_SAVE_WORKER_FAILED_NOTICE);
      } else throw error;
      return null;
    }
  };

  const ifcxCopies = new WeakMap<NonNullable<DocumentPayload['ifcxReferences']>, {
    matches: ReturnType<typeof unchangedSaveFields>;
    output: Extract<IfcOutput, { readonly content: string }>;
  } | { openedBytes: Uint8Array; sha256: string }>();

  const SAVE_CHANGED_NOTICE = refusalNotice({ messageKey: 'notifications.ifcSaveChangedWhileWaiting', dedupeKey: 'ifc-save-changed' });
  const snapshotContent = (snapshot: AppState): DocumentContentRef => documentContentOf(snapshot, snapshot.activeDocumentId)!;

  const foreignTargetCheck = (
    exceptDocumentId: string | null,
    { permission, ownFileToSave = false }: { permission?: ReturnType<typeof exportTargetPermission>; ownFileToSave?: boolean } = {},
  ): SaveTargetCheck => {
    const readers = permission ? capturedTargetReaders(permission.chosenTarget.current, writeTargetReaders) : writeTargetReaders;
    return async (target, emptiedByPicker = false) => {
      if (emptiedByPicker) await pickerEmptied(target);
      const reason = await refusedWriteTarget(get(), target,
        { identityFs: fileIdentityFs, readers, openDocumentsExcept: exceptDocumentId, ...permission, ...(emptiedByPicker ? { emptiedByPicker } : {}) });
      if (!reason) return false;
      const ownFile = ownFileToSave && reason === 'open-source';
      get().notify(reason === 'open-document'
        ? exceptDocumentId === null ? EXPORT_TARGET_OPEN_DOCUMENT_NOTICE : EXPORT_TARGET_OPEN_IN_TAB_NOTICE
        : reason === 'unreadable-target' ? IFC_UNREADABLE_TARGET_EXPORT_NOTICE
          : ownFile ? EXPORT_TARGET_OWN_FILE_NOTICE : IFC_FOREIGN_TARGET_EXPORT_NOTICE);
      return true;
    };
  };

  const replacedIfcx = (ref: FileRef | null, name: string, writtenFormat: string) =>
    ref?.kind === 'handle' && writtenFormat !== 'ifcx' && isIfcxName(name);

  const pickerEmptied = async (ref: FileRef) => {
    if (ref.kind !== 'handle' || !isIfcxName(ref.handle.name)) return;
    await forgetReplacedModel(get, ref.handle.name, ref.handle);
    try {
      const list = await removeRecentRef(ref, get().recentFiles);
      set(s => { s.recentFiles = list; });
    } finally {
      announceModelWrite(ref.handle.name);
    }
  };

  const afterPickerWrite = (outcome: SaveOutcome | null, format: string) => {
    if (format === 'ifc' && outcome?.ref && replacedIfcx(outcome.ref, outcome.name, format)) {
      get().notify({ severity: 'info', messageKey: 'ifcx.nameMismatchWritten', params: { file: outcome.name }, sticky: true });
    }
  };

  const recordRecent = async (ref: FileRef | null, name: string, ifcxSchema: string | undefined, writtenFormat?: string, ifcxPlannings?: string[]) => {
    if (!ref || (writtenFormat && replacedIfcx(ref, name, writtenFormat))) return;
    const list = await addRecent(ref, name, ref.kind === 'handle' && isIfcxName(name) && !!get().ifcxReferences, ifcxSchema, ifcxPlannings);
    set((s) => { s.recentFiles = list; });
  };

  const writtenIfcxSchema = (document: Pick<DocumentPayload, 'ifcxSource'>): string | undefined =>
    document.ifcxSource && !document.ifcxSource.own ? schemaVersionInText(document.ifcxSource.text) : OPENAEC_SCHEMA_VERSION;

  const openPlanningsOf = (documentId: string): string[] | undefined => {
    const documents = get().getOpenDocumentPayloads();
    const own = documents.find(document => document.id === documentId)?.payload;
    const planning = own?.ifcxReferences?.planning;
    if (!own || planning === undefined) return undefined;
    return [planning, ...otherPlanningsOf(own, documentId, documents).flatMap(other => other.payload.ifcxReferences?.planning ?? [])];
  };

  const pushRecent = (ref: FileRef | null, name: string, writtenFormat?: string) =>
    recordRecent(ref, name, (writtenFormat ? writtenFormat === 'ifcx' : isIfcxName(name)) ? writtenIfcxSchema(get()) : undefined, writtenFormat,
      openPlanningsOf(get().activeDocumentId));

  const pushOpenedRecent = (ref: FileRef | null, name: string, opened: OpenedImport) =>
    recordRecent(ref, name, isMultiDocumentImport(opened) ? opened.results[0]?.ifcxSchema : opened.ifcxSchema, undefined,
      openPlanningsOf(get().activeDocumentId) ?? ifcxPlanningsOf(opened));

  const noteWrittenIfcxSchema = (documentId: string) => {
    const state = get();
    const document = state.activeDocumentId === documentId ? state : state.documents.find(entry => entry.id === documentId)?.payload;
    const ref = document?.fileFormat === 'ifcx' ? saveTargetRef(document) : null;
    const version = document && writtenIfcxSchema(document);
    if (!ref || !version) return;
    void noteRecentIfcx(ref, version, openPlanningsOf(documentId)).then(list => { if (list) set(s => { s.recentFiles = list; }); }, () => undefined);
  };

  const downloadNotice = (outcome: SaveOutcome | null): NotifyInput | null => outcome?.viaDownload ? {
    severity: 'info',
    messageKey: 'notifications.savedViaDownload',
    params: { name: outcome.name },
    dedupeKey: 'saved-via-download',
  } : null;
  const noticeIfDownloaded = (outcome: SaveOutcome | null) => {
    const notice = downloadNotice(outcome);
    if (notice) get().notify(notice);
  };

  const onOwnFile = (target: Parameters<typeof saveTargetRef>[0], fingerprint: TargetFingerprint | null): TargetFingerprint | null => {
    const ref = saveTargetRef(target);
    return ref && ref.kind !== 'site' ? fingerprint : null;
  };

  const siteQuestionOpen = () => saveQuestionOpen(get().ui);

  const placeOnDesktop = async (placement: DesktopPlacement): Promise<SaveOutcome | null> => {
    const picked = await pickSaveTarget(placement.name, placement.filters);
    return picked && placePicked(picked, placement);
  };

  const placePicked = async (picked: PickedSaveTarget, placement: Omit<DesktopPlacement, 'name' | 'filters'>): Promise<SaveOutcome | null> => {
    const ref = { kind: 'path', path: picked.path } as const, outcome = { ref, name: basename(picked.path) };
    const check = placement.targetCheck(picked);
    if (await check(ref)) return null;
    // De doelcontrole weigert een onleesbaar doel al (met haar melding); dit houdt de route er ook zonder haar vanaf.
    if (picked.current === 'unreadable') return null;
    const bytes = placement.bytes();
    if (picked.current) return (await replaceExistingPath(placement, bytes, picked.path, picked.current, () => check(ref))) ? outcome : null;
    return (await placement.create(() => saveNewBytesToRef(ref, bytes, placement.refuseBeforePlace), outcome, bytes)) ? outcome : null;
  };

  /** De bytes van een documentopslag: de voorbereide merge, of de uitvoer van de gewone writer (tekst als UTF-8, zoals
   *  plugin-fs `writeTextFile` die schrijft). */
  const writeBytes = (write: IfcOutput): Uint8Array => {
    if (write.prepared) return write.prepared.bytes;
    const data = writerData(write);
    return typeof data === 'string' ? new TextEncoder().encode(data) : data;
  };

  const replaceExistingPath = async (
    placement: Omit<DesktopPlacement, 'name' | 'filters'>, bytes: Uint8Array, path: string, current: Uint8Array, stopBeforeWrite: () => Promise<boolean>,
  ): Promise<boolean> => {
    const { replacement } = placement;
    if (!pathFiles()?.replacesWithRecords) {
      get().notify(replacement.failed(new Error(`${path} exists; without the app a file is only saved under a new name.`)));
      return false;
    }
    try {
      const pending = replacement.sha256(bytes);
      const prepared = { bytes, sha256: typeof pending === 'string' ? pending : await pending };
      const result = await replaceOwnPathWithRecovery({
        documentId: replacement.documentId, path, prepared,
        source: { bytes: current, sha256: await precomputeSha256(current) }, stopBeforeWrite,
        refuseBeforePlace: placement.refuseBeforePlace,
        planningChanged: replacement.planningChanged,
        mayOverwriteWithoutHelpers: async () => true,
        commit: () => replacement.commit(path, { sha256: prepared.sha256, byteLength: bytes.byteLength, origin: 'written', ...bomMark(bytes) }),
      });
      for (const notice of replacement.notices(result, path)) get().notify(notice);
      if (result.code === 'unknown' && result.damagedByOwnWrite) replacement.targetDamaged?.(path);
      return result.code === 'replaced';
    } catch (err) {
      get().notify(replacement.failed(err));
      return false;
    }
  };

  return {
    runtime,
    set,
    get,
    formatReadOptions,
    refuseForeignDocumentWrite,
    writerData,
    prepareAppIfcWrite,
    ifcxCopies,
    SAVE_CHANGED_NOTICE,
    snapshotContent,
    foreignTargetCheck,
    pushRecent,
    pushOpenedRecent,
    noteWrittenIfcxSchema,
    afterPickerWrite,
    pickerEmptied,
    downloadNotice,
    noticeIfDownloaded,
    onOwnFile,
    saveSourceForDocument: documentFields,
    siteQuestionOpen,
    documentFileName,
    placeOnDesktop,
    placePicked,
    writeBytes,
    replaceExistingPath,
  };
}

export type FileSliceShared = ReturnType<typeof createFileSliceShared>;
