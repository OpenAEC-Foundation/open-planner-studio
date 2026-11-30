import { normalizeTaskDates } from '../migrations/minuteModel';
import { bindIfcxModel, findIfcxModel, ifcxModelSession } from '@/services/ifc/ifcxModelSession';
import { writerOutput } from '@/services/ifc/saveWorker/ifcSaveProtocol';
import { sameOwnIfcxContent } from '@/services/ifc/ifcx/ifcxInput';
import { flushRecoveryNow } from '@/services/recovery/recoveryFlush';
import { isIfcxModelPath } from '../ifcForeignGuard';
import { exportHitsOwnFile, literalCalendarIdsWritten, mergeLiteralCalendarIds, rememberLiteralCalendarsWritten } from '../savedLiteralCalendars';
import { minuteModelTransition, minuteModelNotice, recordMinuteModelTransition, type MinuteModelTransition } from '../minuteModelTransition';
import { captureRecordedDates } from '@/engine/scheduler/recordedDates';
import { claimTaskTypesNotice, notifyTaskTypesUnlocked, notifyTaskTypesUnlockedClaimed, TASK_TYPES_DETAIL_LINE } from '../taskTypesNotice';
import { taskTypesNeedNotice } from '../taskTypesVisibility';
import { ifcObjectSeed } from '@/services/ifc/ifcWriter';
import { writeCSV } from '@/services/csv/csvWriter';
import { CsvDateImportError } from '@/services/csv/csvReader';
import { flattenOrder, inferWbsAutoNumberOnOpen } from '@/utils/wbs';
import { writeMSPDIWithReport } from '@/services/msproject/mspdiWriter';
import { mspdiDropsHourThreshold } from '@/services/msproject/mspdiCriticalSlackLimit';
import { writeP6XMLWithReport } from '@/services/p6/p6xmlWriter';
import type { XerWriteLoss } from '@/services/xerWriteTypes';
import { exportXerLossNotice } from '@/state/xerExportNotice';
import { exportProfileNotice } from '@/state/exportProfileAdvice';
import { exportP6XmlLossNotice } from '@/state/p6XmlExportNotice';
import { countSplitTasksWithoutContour } from '@/services/contourIo';
import { openFileDialog, saveFileDialog, saveDataDialog, saveDataToPath, saveNewBytesDialog, saveNewBytesToRef, pickSavePath, pickSaveTarget, canWriteToRefWithoutPrompt, saveToRef, readFromRef, readBytesFromRef, readOpenedPath, sameFileRef, saveTargetRef, fileIdentityFs, localTargetName, writeTargetReaders, sourceTargetContent, handleWritePermission, type FileData, type FileFilter, type FileRef, type OpenedFile, type PickedSaveTarget, type RefuseBeforePlace, type SaveOutcome, type SaveTargetCheck } from '@/services/fileAccess';
import type { SourceTargetContent } from '@/services/fileAccess/sourceTargetContent';
import {
  exportReplaceFailedNotice, exportReplaceNotices, ownPathReplaceNotices, remnantNotices, replaceOwnHandleWithRecovery, replaceOwnPathWithRecovery,
  type OwnPathReplaceResult,
} from '../ownFileReplace';
import { ReadAfterSettleError } from '@/services/fileAccess/tauriBackend';
import {
  isSiteConflict, isSiteNotFound, siteErrorMessage, siteStorageAvailable, type SiteFileInfo, type SiteVersionInfo,
} from '@/services/fileAccess/siteHost';
import {
  latestSiteVersion, listSiteFiles, openSiteFile, readSiteSourceFile, saveNewSiteFile, saveSiteFileVersion, saveNewSiteFileBytes, saveSiteFileVersionBytes,
} from '@/services/fileAccess/siteBackend';
import { askSiteOpen, askSiteSave, type SiteOpenChoice } from '@/services/fileAccess/siteDialogs';
import { withXerArchiveIssueNotice } from '@/state/xerArchiveIssueNotice';
import { P6XmlImportError } from '@/services/p6/p6xmlErrors';
import { withOpenNoticeSticky } from '@/state/openNoticeSticky';
import { clearRefusals, refusalNotice } from '@/state/refusalNotice';
import {
  EXPORT_LOSS_HELP_ARTICLE_ID, P6XML_IMPORT_HELP_ARTICLE_ID, RECORDED_DATES_HELP_ARTICLE_ID, XER_IMPORT_HELP_ARTICLE_ID,
} from '@/state/helpArticles';
import { formatNoticeToShow } from '@/services/formatNotice';
import { openDialogFilters, binaryExtensions, readFormatForFile, readsAsBytes, parseOpenedFile, importErrorMessageKey, saveTargetFor, readIfcFromText, readOptionsFor, writeXerExport, type ExportFormat, type FormatReadOptions } from '@/services/formatRegistry';
import { ifcForeignContentEnabled, ifcxEnabled } from '@/utils/featureFlags';
import { versionGuarded } from '../versionGuard';
import {
  ifcWriteBlockedNotice, IFC_FOREIGN_TARGET_EXPORT_NOTICE, IFC_FOREIGN_TARGET_SAVE_NOTICE, IFC_UNREADABLE_TARGET_EXPORT_NOTICE,
  IFC_UNREADABLE_TARGET_SAVE_NOTICE, ifcFullWriteBlocked,
  IFC_FOREIGN_REPLACE_BLOCKED_NOTICE, IFC_FOREIGN_MERGE_REFUSED_NOTICE, IFC_SAVE_WORKER_FAILED_NOTICE,
  IFC_FOREIGN_TARGET_CHANGED_NOTICE, IFC_FOREIGN_TARGET_GONE_NOTICE, IFC_FOREIGN_REPLACE_NOT_RECORDED_NOTICE,
  refusedWriteTarget, refusedTargetIdentity, newTargetWriteNotice, downloadCopyNotice, IFC_FOREIGN_NEW_TARGET_ONLY_NOTICE,
  IFC_FOREIGN_TARGET_OPEN_IN_TAB_NOTICE, EXPORT_TARGET_OPEN_IN_TAB_NOTICE, EXPORT_TARGET_OPEN_DOCUMENT_NOTICE,
  EXPORT_TARGET_OWN_FILE_NOTICE, exportNewTargetWriteNotice, IFC_EXPORT_CHANGED_WHILE_WAITING_NOTICE, exportTargetPermission,
} from '../ifcForeignGuard';
import { MergeNeedsPhase2Error } from '@/services/ifc/foreign/mergeWriter';
import { askPlanOnly, type PlanOnlyConfirmation } from '@/services/ifc/planOnlyQuestion';
import { foreignSourceMarkFor, foreignSourceMarkFromRecord } from '@/services/ifc/foreign/foreignSourceMark';
import { hasBuildingModel, hasForeignContent, type PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import { foreignChangesQuestionFor, notifyForeignChangesWritten } from '../foreignChangesWrittenNotice';
import { askForeignChanges, type ForeignChangesQuestion } from '@/services/ifc/foreignChangesQuestion';
import { saveForeignChangesQuestion } from '@/utils/settingsStore';
import { castDraft } from 'immer';
import {
  bomMark, prepareDocumentWrite as prepareDocumentOutput, prepareIfcOutput, planOnlyQuestionApplies, withUtf8Bom, writtenFingerprint, IfcWriteBlockedError,
  type IfcOutput, type IfcOutputCompute,
} from '../prepareIfcOutput';
import { ByteWriteError } from '@/services/fileAccess/byteWrite';
import { capturedTargetReaders, type TargetReaders } from '@/services/fileAccess/foreignSourceTarget';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { loadRecents, addRecent, removeRecent, type RecentEntry } from '@/services/fileAccess/recentFiles';
import { HOST_EVENTS } from '@/services/extensionEvents';
import type { AppSliceFactory, ExternalSourceUpdate, NotifyInput, NotificationDetailLine } from './types';
import type { AppState } from '../appStore';
import { isTauri } from '@/utils/platform';
import type { Task } from '@/types/task';
import type { Resource } from '@/types/resource';
import type { Project } from '@/types/project';
import { refreshProjectCalendarCache } from '../syncProjectCalendar';
import { stripLibraryOrigins } from '@/services/library/libraryOps';
import { isMultiDocumentImport, type ImportLabels, type ImportResult, type OpenedImport, type ReadImportResult } from '@/services/importTypes';
import { ensureUniqueImportIds } from '@/services/importNormalize';
import { hydratePayload, isFreshImportOrigin, payloadFromImport, type DocumentPayload, type TargetFingerprint } from '../documentContract';
import { changedKnownTarget, contentLeftToKnownTarget, guardedKnownTarget, stillWrittenKnownTarget, writtenKnownTarget, type KnownTargetState } from '../knownTargetGuard';
import { applyRecordedDatesOnLoad, materializeLibraryBoundary, prepareLoadedPayload } from '../documentActivation';
import { notifyCalendarLibrarySettle } from '../calendarTasks';
import { unrecordedExportGate } from '../recordedDatesSelectors';
import { buildExportIFCInput, buildWriteIFCInput, sameIFCSource, unchangedSaveFields, type IFCSaveSource, type IFCWriteInput } from '../ifcSaveInput';
import { documentFileBase } from '@/utils/documents';
import { documentProjectCode } from '@/utils/documentProjectCode';
import {
  externalSourceKey, externalSourceKeyOfDoc, externalSourceLocatorOf, externalSourceScope, externalSourceScopeOf,
  linkMatchesSource, refreshExternalAnchors,
  refreshFromSources, type ExternalSourceDoc, type ExternalSourceLocator,
} from '@/engine/externalLinks';
import { externalAnchorChanges } from '@/engine/externalRefreshPreview';
import { readExternalSiteSource, readExternalSource, readExternalSourceFile, type ExternalSourceRead } from '../externalSource';
import { withLargeForeignOpenNotice } from '@/state/largeForeignOpenNotice';
import { fileFromHandleWeb, pickFilesWeb } from '@/services/fileAccess/webBackend';
import { loadExternalSourceHandles, rememberExternalSourceHandle } from '@/services/fileAccess/externalSourceHandles';
import { normalizeExternalSourcePath } from '@/engine/taskGrid/relationFormat';
import {
  externalSourceFromOpenDocument, proposalFingerprint, openSourceDocument, openSourceName, unsavedOpenSources,
} from '../openSourceDocument';
import { expandSummaryRelations } from '@/engine/scheduler/expandSummaryRelations';
import { detectXerExportLoss, type XerExportLossWarning } from '@/services/xerExportLoss';
import { claimProjectFileWrite, runProjectFileWrite, whenProjectFilePlacementSettled } from '@/services/fileAccess/writeCoordinator';
import { IfcSaveWorkerError } from '@/services/ifc/saveWorker/ifcSaveWorkerError';
import {
  changeSaving, clearChangedOnDisk, documentContentOf, markChangedOnDisk as markChangedOnDiskIn, replaceDocumentContent,
  ifcxSaveRevisionOf, sameDocumentContent, stampSaved, type DocumentContentRef,
} from '../documentSaveState';
import { otherDocumentAutoSaveQuestion, saveQuestionOpen } from '@/state/blockingDialogs';
import { askIfcSchema, ifcSchemaQuestionFor } from '@/services/ifc/ifcSchemaQuestion';
import { tightAnchorsIfSaved } from '../dependentCandidates';
import { askDependentAnchors } from '../dependentAnchorQuestion';
import { applyIfcSchemaChoice } from '../ifcSchemaChoice';
import { withSchedulingProfileNotice } from '../schedulingProfileNotice';
import { msProjectImportNotice } from '../msProjectImportNotice';
import { launchTabFor, looksUpOpenTab, oneTabPerFile, openTabFor, readVersionOf, startOpenLookup, switchToOpenDocument, type OpenLookup } from '../openDocumentFor';
import type { ImportLabelT } from '@/i18n/importLabels';
import { parseableHourSuffix } from '@/utils/durationFormat';
import i18next from 'i18next';
import { exportFileSuffix } from '@/i18n/exportFileSuffix';
import { invalidateDocumentRedo, removeSessionHistoryForDocumentFromState } from '../sessionHistory';
import { scheduleFailedNotice } from '../scheduleErrorNotice';
import { browserSaveNotice } from '../browserSaveNotice';
import { basename, ensureExtension, isIfcxName } from '@/utils/filePath';
import {
  documentFileFilters, fileNameWithFormat, formatOfName, IFC_FILE_FILTERS, IFCX_FLAG_OFF_NOTICE, IFCX_NAME_MISMATCH_NOTICE,
  ifcxImportNotice, ifcxInputWithoutXerArchive, ifcxWriteBlocked, ifcxWriteRefusedNotice, nameFitsFormat, namesFollowFormat, nameWithFormat,
  outputFormat, saveAsFileFilters, type DocumentFileFormat,
} from '../ifcxGuard';
import { IfcxWriteRefusedError } from '@/services/ifc/ifcx/ifcxErrors';
import type { ScheduleErrorInfo } from '@/engine/scheduler/CPMSolver';

export function suggestedFileBase(s: Pick<AppState, 'project' | 'xerImportMetadata'>): string {
  return documentFileBase(s.project.name, documentProjectCode(s.project, s.xerImportMetadata));
}

export function isActivePristine(s: AppState): boolean {
  return (
    s.tasks.length === 0 &&
    s.sequences.length === 0 &&
    s.resources.length === 0 &&
    s.filePath === null &&
    !s.ifcxReferences &&
    s.siteFileId === null &&
    !s.isDirty
  );
}

export const OPEN_WAIT_POLL_MS = 200;

export function saveErrorDetail(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  return String(err);
}

function documentFileName(s: Pick<AppState, 'filePath' | 'project' | 'xerImportMetadata'>): string {
  return s.filePath ? basename(s.filePath) : `${suggestedFileBase(s)}.ifc`;
}

export function siteSaveDefaultName(s: Pick<AppState, 'filePath' | 'project' | 'xerImportMetadata'>): string {
  return ensureExtension(documentFileName(s), 'ifc');
}

export function siteVersionCopyName(sourceName: string, version: string, copyLabel?: string): string {
  const ext = /\.[^.\\/]+$/.exec(sourceName)?.[0] ?? '';
  const base = ext ? sourceName.slice(0, -ext.length) : sourceName;
  return `${copyLabel || `${base} (${version})`}${ext}`;
}

export function withRecordedDatesNotice(
  notice: NotifyInput | undefined,
  freshShown: number,
): NotifyInput | undefined {
  if (freshShown <= 0) return notice;
  const line: NotificationDetailLine = {
    messageKey: 'notifications.importDatesAsRecorded',
    params: { count: freshShown },
  };
  if (!notice) {
    return { severity: 'info', ...line, helpArticleId: RECORDED_DATES_HELP_ARTICLE_ID };
  }
  const lines = notice.detailLines ?? [];
  if (lines.some(l => l.messageKey.startsWith('notifications.xerImportDatesAsRecorded'))) return notice;
  return { ...notice, detailLines: [...lines, line] };
}

export function xerImportNotice(
  results: readonly ImportResult[],
  datesAsRecordedShownTotal = 0,
): NotifyInput | undefined {
  results = results.filter(result => result.xerOrigin !== 'xer-archive');
  const xers = results.flatMap(result => result.xer ? [result.xer] : []);
  const xer = xers[0];
  if (!xer) return undefined;

  const archive = results.find(result => result.xerSourceArchive)?.xerSourceArchive;
  const fileDiagnostics = archive?.diagnostics.file;
  const report = fileDiagnostics?.importReport ?? xer.report;
  const tableReport = fileDiagnostics?.tableReport ?? xer.tableReport;
  const enumFallbacks = xers.reduce((total, item) => total + item.enumFallbacks.length, 0);
  const scheduleFallbacks = xers.reduce((total, item) => total + item.scheduleOptions.fallbacks.length, 0);
  const calendarIssues = xer.calendarIssues.length;
  const numberIssues = tableReport.issues.filter(issue => /(?:NUMBER|DECIMAL)/.test(issue.code)).length
    + xer.calendarIssues.filter(issue => issue.code === 'XER_CALENDAR_INVALID_PERIOD_HOURS').length;
  const parserIssues = tableReport.issues.length - tableReport.issues
    .filter(issue => /(?:NUMBER|DECIMAL)/.test(issue.code)).length;
  const unsupportedSemantics = scheduleFallbacks;
  const detailLines: NotificationDetailLine[] = [
    { messageKey: 'notifications.xerImportProjectsSeen', params: { count: report.projectsSeen } },
  ];
  const addCount = (count: number, messageKey: NotificationDetailLine['messageKey']) => {
    if (count > 0) detailLines.push({ messageKey, params: { count } });
  };

  addCount(report.emptyProjectsSkipped, 'notifications.xerImportEmptyProjectsSkipped');
  addCount(report.baselineProjectsExcluded, 'notifications.xerImportBaselineProjectsExcluded');
  addCount(report.baselinesMaterialized, 'notifications.xerImportBaselinesMaterialized');
  addCount(report.danglingBaselineReferences, 'notifications.xerImportDanglingBaselineReferences');
  if (report.baselineExclusionReverted || report.baselineFallbackReasons.length > 0) {
    detailLines.push({ messageKey: 'notifications.xerImportBaselineFallback' });
  }
  addCount(report.externalLinksPreserved, 'notifications.xerImportExternalLinks');

  if (tableReport.encoding !== 'utf-8') {
    detailLines.push({
      messageKey: 'notifications.xerImportEncoding',
      params: { encoding: tableReport.encoding },
    });
  }
  addCount(parserIssues, 'notifications.xerImportParserIssues');
  addCount(calendarIssues, 'notifications.xerImportCalendarIssues');
  addCount(numberIssues, 'notifications.xerImportNumberIssues');
  addCount(enumFallbacks, 'notifications.xerImportEnumFallbacks');
  addCount(
    results.reduce((total, result) => total + (result.xerMissingPlannedStarts ?? 0), 0),
    'notifications.xerImportMissingPlannedStarts',
  );
  addCount(unsupportedSemantics, 'notifications.xerImportUnsupportedSemantics');
  addCount(datesAsRecordedShownTotal, 'notifications.xerImportDatesAsRecorded');

  return {
    severity: 'info',
    messageKey: 'notifications.xerImportOpened',
    params: { count: report.documentsOpened },
    detailLines,
    helpArticleId: XER_IMPORT_HELP_ARTICLE_ID,
  };
}

export function openFailureNotices(err: unknown): NotifyInput[] {
  if (!(err instanceof ReadAfterSettleError)) return [importFailureNotice(err, saveErrorDetail(err))];
  return [...remnantNotices(err.replaceRemnants), importFailureNotice(err.cause, saveErrorDetail(err.cause))];
}

export function importFailureNotice(err: unknown, detail: string): NotifyInput {
  if (err instanceof CsvDateImportError) {
    return {
      severity: 'error',
      messageKey: 'notifications.csvInvalidDate',
      params: { row: err.row, column: err.column, value: err.value },
    };
  }
  if (err instanceof P6XmlImportError) {
    const reasonKey = err.reason === 'no-object-ids' ? 'notifications.p6xmlImportEmptyNoObjectIds' as const
      : err.reason === 'xer-columns' ? 'notifications.p6xmlImportEmptyXerColumns' as const
      : undefined;
    return {
      severity: 'error',
      messageKey: 'notifications.p6xmlImportEmpty',
      ...(reasonKey ? { detailLines: [{ messageKey: reasonKey }] } : {}),
      helpArticleId: P6XML_IMPORT_HELP_ARTICLE_ID,
    };
  }
  return { severity: 'error', messageKey: importErrorMessageKey(err), detail };
}

export function p6xmlImportNotice(results: readonly ImportResult[]): NotifyInput | undefined {
  const report = results.find(result => result.p6xmlReport)?.p6xmlReport;
  if (!report) return undefined;
  if (report.projectsSeen <= 1 && report.baselinesMaterialized === 0 && report.crossProjectRelations === 0
    && report.danglingBaselineReferences === 0 && report.unassignedActivities === 0) return undefined;
  const detailLines: NotificationDetailLine[] = [
    { messageKey: 'notifications.xerImportProjectsSeen', params: { count: report.projectsSeen } },
  ];
  const addCount = (count: number, messageKey: NotificationDetailLine['messageKey']) => {
    if (count > 0) detailLines.push({ messageKey, params: { count } });
  };
  addCount(report.emptyProjectsSkipped, 'notifications.xerImportEmptyProjectsSkipped');
  addCount(report.baselinesMaterialized, 'notifications.xerImportBaselinesMaterialized');
  addCount(report.danglingBaselineReferences, 'notifications.xerImportDanglingBaselineReferences');
  addCount(report.crossProjectRelations, 'notifications.p6xmlImportCrossProjectRelations');
  addCount(report.unassignedActivities, 'notifications.p6xmlImportUnassignedActivities');
  return {
    severity: 'info',
    messageKey: 'notifications.p6xmlImportOpened',
    params: { count: report.documentsOpened },
    detailLines,
    helpArticleId: P6XML_IMPORT_HELP_ARTICLE_ID,
  };
}

export { type ExportFormat };

export function exportGoesToRecents(format: ExportFormat): boolean {
  return format !== 'progress-xlsx';
}

export function exportSplitsLostNotice(format: ExportFormat, tasks: readonly Task[]): NotifyInput | null {
  if (format !== 'mspdi' && format !== 'p6') return null;
  const count = countSplitTasksWithoutContour(tasks);
  return count > 0 ? { severity: 'info', messageKey: 'notifications.exportSplitsLost', params: { count } } : null;
}

export function exportModelReferencesLostNotice(format: ExportFormat, state: Pick<AppState, 'ifcxReferences' | 'ui'>): NotifyInput | null {
  const references = state.ifcxReferences;
  if (format !== 'ifc' || !references || (!references.modelSource && !ifcxEnabled(state.ui.featureFlags))) return null;
  return { severity: 'info', messageKey: 'ifcx.model.ifcExportLoss' };
}

export function exportCostResourcesLostNotice(format: ExportFormat, resources: readonly Pick<Resource, 'type'>[]): NotifyInput | null {
  if (format !== 'mspdi') return null;
  const count = resources.filter(r => r.type === 'COST').length;
  return count > 0 ? { severity: 'info', messageKey: 'notifications.exportCostResourcesLost', params: { count } } : null;
}

export function exportP6TruncatedNotice(format: ExportFormat, truncated: number): NotifyInput | null {
  if (format !== 'p6' || truncated <= 0) return null;
  return { severity: 'info', messageKey: 'notifications.exportP6Truncated', params: { count: truncated } };
}

export function exportInvalidXmlCharsNotice(format: ExportFormat, replaced: number): NotifyInput | null {
  if ((format !== 'mspdi' && format !== 'p6') || replaced <= 0) return null;
  return { severity: 'info', messageKey: 'notifications.exportInvalidXmlChars', params: { count: replaced } };
}

export function exportCriticalHoursLostNotice(
  format: ExportFormat,
  project: Pick<Project, 'schedulingOptions'>,
): NotifyInput | null {
  if (format !== 'mspdi' || !mspdiDropsHourThreshold(project.schedulingOptions?.criticalDefinition)) return null;
  return { severity: 'info', messageKey: 'notifications.exportCriticalHoursLost' };
}

export function withPlanOnlyExportSentence(
  format: ExportFormat,
  buildingModel: boolean,
  notices: readonly (NotifyInput | null)[],
): NotifyInput[] {
  const shown = notices.filter((notice): notice is NotifyInput => notice !== null);
  if (format === 'ifc' || !buildingModel) return shown;
  const sentence = 'notifications.exportPlanOnly' as const;
  const last = shown[shown.length - 1] as NotifyInput | undefined;
  if (!last) return [{ severity: 'info', messageKey: sentence }];
  return [...shown.slice(0, -1), {
    ...last,
    detailLines: [...(last.detailLines ?? []), { messageKey: sentence }],
    ...(last.dedupeKey ? { dedupeKey: `${last.dedupeKey}:alleen-planning` } : {}),
  }];
}

export type ExportResult =
  | { ok: true; warnings: readonly XerExportLossWarning[]; cancelled?: true }
  | { ok: false; error: string; errorInfo?: ScheduleErrorInfo };

export interface ExportOptions { readonly withoutBuildingModel?: boolean }

export interface ApplyLoadedProjectOpts {
  intent?: 'edit';
  filePath?: string | null;
  fileHandle?: FileSystemFileHandle | null;
  siteFileId?: string | null;
  siteFileVersion?: string | null;
  recompute?: boolean;
  fit?: boolean;
  linkedOpen?: boolean;
  viewStartDate?: string;
  deferTaskTypesNotice?: boolean;
}

export interface OpenedFileSource {
  name: string;
  ref: FileRef | null;
  siteFileVersion?: string | null;
  saveTarget?: false;
}

export interface AppliedOpenedImport {
  documentIds: string[];
  activeDocumentId: string;
  reusedActiveTab: boolean;
  minuteModelConversions: (Pick<MinuteModelTransition, 'shifted' | 'maxWorkdays'> & { documentId: string })[];
}

/** Opties van `openOpenedFile`. */
export interface OpenOpenedFileOptions {
  /** Wacht vóór het activeren zolang dit waar geeft (slepen: een open dialoog, de formaatuitleg van het vorige bestand). */
  waitWhile?: () => boolean;
  /** Het open tabblad met dit bestand, of `null`. Gevraagd in dezelfde synchrone stap als het activeren, na het wachten:
   *  geeft het een tabblad, dan wisselt de app daarheen in plaats van het bestand nog eens te openen (een startbestand,
   *  #1091; voor Openen, Recent en slepen blijft dat knownbug 1957). */
  existingDocument?: () => string | null;
  /** Is wat gelezen is intussen mogelijk verouderd? In dezelfde synchrone stap, na `existingDocument`: `true` ⇒ niets
   *  activeren; de aanroeper leest opnieuw (een startbestand, #1091). */
  stale?: () => boolean;
  lookup?: OpenLookup | null;
}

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
  refreshExternalProjectAnchors: (taskId: string, linkId: string, labels?: ImportLabels) => Promise<{ refreshed: number; missing: number } | null>;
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

type IfcxDroppedKey = 'xerImportMetadata' | 'xerSourceArchive' | 'xerSourceProjectId';

export interface SaveDestination {
  filePath: string;
  fileHandle: FileSystemFileHandle | null;
  siteFileId: string | null;
  siteFileVersion: string | null;
  fileFormat: DocumentFileFormat;
}

export const createFileSlice: AppSliceFactory<FileSlice> = (runtime) => (set, get) => {
  const formatReadOptions = (): FormatReadOptions => readOptionsFor(get().ui.featureFlags);
  const proposedPlanName = (state: AppState, format: DocumentFileFormat): string => {
    const source = state.ifcxReferences?.modelSource;
    if (!source || saveTargetRef(state)) return fileNameWithFormat(suggestedFileBase(state), format);
    const ref = ifcxModelSession(state.ifcxReferences)?.ref;
    const model = ref?.kind === 'path' ? ref.path : source.fileName;
    return model.slice(0, -5) + ' - planning.ifcx';
  };
  const attemptFormat = (state: AppState): DocumentFileFormat => outputFormat(state, state.ui.featureFlags);
  const newTargetName = (state: AppState, name: string): string =>
    namesFollowFormat(state, state.ui.featureFlags) ? nameWithFormat(name, attemptFormat(state)) : name;
  const siteDefaultName = (state: AppState): string => namesFollowFormat(state, state.ui.featureFlags)
    ? ensureExtension(newTargetName(state, documentFileName(state)), attemptFormat(state)) : siteSaveDefaultName(state);

  const refuseIfcxWithoutFlag = (state: AppState = get()): boolean => {
    if (!ifcxWriteBlocked(state, state.ui.featureFlags)) return false;
    get().notify(IFCX_FLAG_OFF_NOTICE);
    return true;
  };

  const refuseForeignDocumentWrite = (state: AppState = get()): boolean => {
    if (!ifcFullWriteBlocked(state)) return false;
    get().notify(ifcWriteBlockedNotice(state));
    return true;
  };

  const writerData = (write: Extract<IfcOutput, { readonly content: string }>): FileData => write.bytes ?? write.content;
  const missingSourceSaveAsAllowed = (state: Parameters<typeof ifcFullWriteBlocked>[0]) =>
    planOnlyQuestionApplies(state, 'missingSourceSaveAs');
  const prepareAppIfcWrite = async (
    state: AppState, input: IFCWriteInput, planOnly?: PlanOnlyConfirmation, format?: DocumentFileFormat,
    worker: IfcOutputCompute | undefined = runtime.ifcSaveCompute,
  ): Promise<IfcOutput | null> => {
    try {
      return await (format ? prepareDocumentOutput(state, input, format, worker, planOnly)
        : prepareIfcOutput(state, input, planOnly, worker));
    }
    catch (error) {
      if (error instanceof IfcWriteBlockedError) get().notify(ifcWriteBlockedNotice(state));
      else if (error instanceof MergeNeedsPhase2Error) get().notify(IFC_FOREIGN_MERGE_REFUSED_NOTICE);
      else if (error instanceof IfcxWriteRefusedError) get().notify(ifcxWriteRefusedNotice(error));
      else if (error instanceof IfcSaveWorkerError) {
        console.error('De opslagworker faalde:', error);
        get().notify(IFC_SAVE_WORKER_FAILED_NOTICE);
      } else throw error;
      return null;
    }
  };

  /**
   * #804 stap 8, fixronde 2 van de review van #1033: één volgorde voor een IFC-export, van de bronkeuze via de vraag
   * "alleen de planning" en het rekenen tot en met het schrijven. Vanaf het begin houdt de export voorrang
   * (`claimProjectFileWrite`): een ronde van Automatisch opslaan met een gebouwmodel die nog vóór haar grens is, wijkt
   * meteen, en zolang de export loopt wijkt elke nieuwe ronde ook, ook terwijl de vraag open staat. Een ronde die al
   * plaatst, maakt dat eerst af (`whenProjectFilePlacementSettled`); pas daarna neemt de export zijn bron op. Een
   * wijziging van de planner zelf en een geannuleerde vraag doen wat ze deden (`refuseExportBeforePicker`). Zonder zo'n ronde
   * (ook met de flag uit) begint de export zonder wachten, zoals vóór stap 8.
   * Fixronde 3: de export legt bij de aanroep vast voor welk document en welke inhoud hij bedoeld is, vóór de wachtstap.
   * Staat na de plaatsing een ander document in het actieve tabblad, of kreeg het tabblad een andere inhoud, dan weigert
   * hij met de bestaande melding, vóór de bestandskiezer; nooit exporteert hij een ander document. Hetzelfde document
   * exporteert hij met de bron van ná de plaatsing.
   */
  const withIfcExportPriority = async (run: () => Promise<ExportResult>): Promise<ExportResult> => {
    const requested = snapshotContent(get());
    const release = claimProjectFileWrite();
    try {
      const placement = whenProjectFilePlacementSettled();
      if (placement) {
        await placement;
        const now = get();
        if (now.activeDocumentId !== requested.id || !sameDocumentContent(now, requested)) {
          now.notify(IFC_EXPORT_CHANGED_WHILE_WAITING_NOTICE);
          return { ok: true, warnings: [], cancelled: true };
        }
      }
      return await run();
    } finally { release(); }
  };
  const ifcxCopies = new WeakMap<NonNullable<DocumentPayload['ifcxReferences']>, {
    matches: ReturnType<typeof unchangedSaveFields>;
    output: Extract<IfcOutput, { readonly content: string }>;
  } | { openedBytes: Uint8Array; sha256: string }>();
  const prepareDocumentWrite = async (
    state: AppState, input: IFCWriteInput, planOnly?: PlanOnlyConfirmation, format: DocumentFileFormat = attemptFormat(state),
  ): Promise<IfcOutput | null> => {
    if (state.ifcxReferences && format === 'ifc' && planOnly?.reason !== 'ifcxModelSaveAsIfc') {
      get().notify(refusalNotice({ messageKey: 'ifcx.model.saveAsIfc', dedupeKey: 'ifcx-model-save-ifc' }));
      return null;
    }
    const refs = format === 'ifcx' ? state.ifcxReferences : null;
    const copy = refs && ifcxCopies.get(refs);
    const worker = runtime.ifcSaveCompute;
    const reuse: IfcOutputCompute | undefined = copy && worker
      ? async (job, stop) => {
        if (job.kind !== 'writer') return worker(job, stop);
        if ('matches' in copy) return copy.matches(state) ? copy.output : worker(job, stop);
        const calculated = await worker(job, stop);
        return !calculated.prepared && sameOwnIfcxContent(new TextDecoder().decode(copy.openedBytes), calculated.content)
          ? writerOutput(copy.openedBytes, calculated.literalCalendarIds, copy.sha256) : calculated;
      }
      : worker;
    const write = await prepareAppIfcWrite(state, input, planOnly, format, reuse);
    if (write && !write.prepared) {
      rememberLiteralCalendarsWritten(state, write.literalCalendarIds);
      if (refs?.modelSource) ifcxCopies.set(refs, { matches: unchangedSaveFields(state), output: write });
    }
    return write;
  };

  const SAVE_CHANGED_NOTICE = refusalNotice({ messageKey: 'notifications.ifcSaveChangedWhileWaiting', dedupeKey: 'ifc-save-changed' });
  const snapshotContent = (snapshot: AppState): DocumentContentRef => documentContentOf(snapshot, snapshot.activeDocumentId)!;
  /** Na voorbereiding én na iedere wachtende doelcontrole opnieuw toetsen, vlak vóór I/O. #804 stap 3: dit kijkt naar
   *  het document van de momentopname (`snapshot.activeDocumentId` is het document dat opgeslagen wordt), nooit naar het
   *  document dat nu actief is. Bestaat het nog en is zijn bron hetzelfde object, dan gaat de opslag door, ook als de
   *  planner intussen in een ander tabblad werkt; is het weg of is zijn bron vervangen, dan de weigering.
   *  `missingSourceSaveAs`: Opslaan als met een ontbrekende bron, na het ja op "alleen de planning". De bevestiging gaat
   *  los mee, naast de uitvoer: zo blijft de luie tekst van een workeruitvoer ongelezen (review van #1027). */
  const refuseChangedDocumentWrite = (snapshot: AppState, write: IfcOutput, missingSourceSaveAs = false): boolean => {
    const app = get();
    if (!sameDocumentContent(app, snapshotContent(snapshot))
      || (snapshot.ifcxReferences && saveSourceForDocument(app, snapshot.activeDocumentId)?.ifcxReferences !== snapshot.ifcxReferences)) {
      app.notify(SAVE_CHANGED_NOTICE);
      return true;
    }
    if (!missingSourceSaveAs && !write.prepared) return false;
    const current = saveSourceForDocument(app, snapshot.activeDocumentId);
    const doc = current && { ifcSource: current.ifcSource, foreignSourceMark: current.foreignSourceMark, ui: app.ui };
    if (missingSourceSaveAs) {
      if (doc && doc.ifcSource === snapshot.ifcSource && doc.foreignSourceMark === snapshot.foreignSourceMark
        && missingSourceSaveAsAllowed(doc)) return false;
    } else if (doc && ifcFullWriteBlocked(doc)) {
      app.notify(ifcWriteBlockedNotice(doc));
      return true;
    } else if (doc && doc.ifcSource === snapshot.ifcSource) return false;
    app.notify(SAVE_CHANGED_NOTICE);
    return true;
  };

  const lastWriteCheck = (snapshot: AppState, write: IfcOutput) => {
    let refused = false;
    return { refuse: () => (refused = refuseChangedDocumentWrite(snapshot, write)), refused: () => refused };
  };

  /** `ownTarget`: alleen Ctrl+S (en *Opslaan* in de sluitvraag) op het eigen doel van het document vraagt de
   *  uitzondering "eigen doel" voor een pad of handle; `refusedWriteTarget` toetst haar (eigen handle of eigen pad).
   *  Dan toetst hij ook of het actuele opslagdoel van het document nog `target` is (fixronde 1 van #1008). Dezelfde
   *  controle draait vóór de merge, erna, en bij het eigen pad nog eens na de eerste herstelronde (`replaceOwnPath`),
   *  zodat ook een tabblad dat intussen op hetzelfde bestand openging de vervanging tegenhoudt. Alleen voor *Opslaan als*
   *  op de desktop (`saveAsOnDesktop`): `readers` scant de inhoud die de bestandskiezer vastlegde in plaats van het pad
   *  (`capturedTargetReaders`). `openDocumentsExcept` (de bestandskiezer van Opslaan als en de
   *  vervanging daarna, met de id van het document dat opslaat) weigert ook een bestaand pad dat een ander open document
   *  als bestand heeft (fixronde 1 van #1019, #1022). `chosenTarget`: alleen *Opslaan als* op de desktop (#804 keuze 4, zie
   *  `WriteTargetDeps.chosenTarget`): het gekozen pad en zijn gelezen versie. */
  const documentTargetCheck = (
    snapshot: AppState, write?: IfcOutput, ownTarget = false,
    {
      readers = writeTargetReaders, openDocumentsExcept, chosenTarget, missingSourceSaveAs, leaveContentToKnownTarget = false, ownKnown = null,
      format = attemptFormat(snapshot),
    }: {
      readers?: () => TargetReaders; openDocumentsExcept?: string; chosenTarget?: PickedSaveTarget; missingSourceSaveAs?: boolean;
      leaveContentToKnownTarget?: boolean; ownKnown?: TargetFingerprint | null; format?: DocumentFileFormat;
    } = {},
  ): SaveTargetCheck => async target => {
    if (write && refuseChangedDocumentWrite(snapshot, write, missingSourceSaveAs)) return true;
    const ownLocal = ownTarget && target.kind !== 'site' && hasForeignContent(snapshot.ifcSource);
    if (ownLocal && movedOwnTarget(snapshot, target)) return true;
    const ownVersion = write?.prepared && target.kind === 'site' && snapshot.siteFileId === target.id
      ? { documentId: snapshot.activeDocumentId, baseVersion: snapshot.siteFileVersion, source: snapshot.ifcSource! }
      : ownLocal ? { documentId: snapshot.activeDocumentId, source: snapshot.ifcSource! } : undefined;
    if (!ownTarget && target.kind !== 'site' && namesFollowFormat(snapshot, snapshot.ui.featureFlags)
      && !nameFitsFormat(target.kind === 'handle' ? target.handle.name : target.path, format)) {
      get().notify(IFCX_NAME_MISMATCH_NOTICE);
      return true;
    }
    const known = ownTarget && target.kind !== 'site' ? ownKnown : null;
    const ifcx = format === 'ifcx' ? { writesIfcx: true, knownVersion: !!known, classifyIfcx: runtime.ifcxClassify } : {};
    const deps = {
      identityFs: fileIdentityFs, readers, openDocumentsExcept, ...(chosenTarget ? { chosenTarget } : {}), ...ifcx,
      ...(known?.utf8Bom ? { ownBomVersion: known } : {}),
    };
    const at = { getOpenDocumentPayloads: () => get().getOpenDocumentPayloads(), ui: { featureFlags: snapshot.ui.featureFlags } };
    const reason = leaveContentToKnownTarget ? contentLeftToKnownTarget(await refusedTargetIdentity(at, target, deps, ownVersion))
      : await refusedWriteTarget(at, target, deps, ownVersion);
    if (reason) {
      get().notify(reason === 'open-document' ? IFC_FOREIGN_TARGET_OPEN_IN_TAB_NOTICE
        : hasForeignContent(snapshot.ifcSource) && reason === 'open-source' && target.kind !== 'site'
        ? IFC_FOREIGN_REPLACE_BLOCKED_NOTICE
        : reason === 'unreadable-target' ? IFC_UNREADABLE_TARGET_SAVE_NOTICE : IFC_FOREIGN_TARGET_SAVE_NOTICE);
      return true;
    }
    return write ? refuseChangedDocumentWrite(snapshot, write, missingSourceSaveAs) : false;
  };

  const movedOwnTarget = (snapshot: AppState, target: FileRef): boolean => {
    const current = saveSourceForDocument(get(), snapshot.activeDocumentId);
    const now = current && saveTargetRef(current);
    if (now && sameFileRef(now, target)) return false;
    get().notify(SAVE_CHANGED_NOTICE);
    return true;
  };

  /** De bestandskiezer van een document: Opslaan als, en Ctrl+S zonder bruikbaar doel (die is Opslaan als, fixronde 1
   *  van #1071). De doelcontrole direct na de
   *  kiezer weigert, voor elk document, ook een bestaand pad dat een ander open document als bestand heeft (#1022): op de
   *  desktop wijzigt de kiezer het bestand niet, dus dan is er niets geschreven. Een handle uit de opslaankiezer van de
   *  browser vergelijkt ze niet: die kiezer heeft een bestaand doel al leeggemaakt, en weigeren liet het andere tabblad
   *  dan een leeg bestand na (knownbug 1899, 1893). Hierlangs gaan de browser en, met de flag uit, de gewone planning op
   *  de desktop (zoals main). De merge op de desktop en met de flag elke planning op de desktop gaan via
   *  `saveAsOnDesktop`, de enige route met de toestemming van #804 keuze 4. */
  const documentSaveDialog = (
    snapshot: AppState, write: IfcOutput, name: string, missingSourceSaveAs = false,
    picked?: { readonly path: string; readonly format: DocumentFileFormat },
  ) => {
    const options = {
      refuseTarget: documentTargetCheck(snapshot, write, false, {
        openDocumentsExcept: snapshot.activeDocumentId, missingSourceSaveAs, format: picked?.format,
      }),
      refuseDownload: () => refuseChangedDocumentWrite(snapshot, write, missingSourceSaveAs),
      // Niet op de handle uit de opslaankiezer van de browser: die is al leeg, een weigering liet 0 bytes (knownbug 1899).
      refuseBeforePlace: isTauri() ? () => refuseChangedDocumentWrite(snapshot, write, missingSourceSaveAs) : null,
    };
    // De merge: alleen een nieuwe naam. De gewone writer overschrijft een bestaand bestand zoals altijd, atomair
    // (`saveDataDialog`, #804 stap 6: met de bytes van de worker).
    if (picked) return saveDataToPath(picked.path, write.prepared ? write.prepared.bytes : writerData(write), options);
    const filters = documentFileFilters(attemptFormat(snapshot));
    if (write.prepared) return saveNewBytesDialog(name, write.prepared.bytes, filters, options);
    return !isTauri() && snapshot.fileFormat === 'ifcx'
      ? saveNewBytesDialog(name, writeBytes(write), filters, options)
      : saveDataDialog(name, writerData(write), filters, options);
  };

  const foreignTargetCheck = (
    exceptDocumentId: string | null,
    { permission, ownFileToSave = false }: { permission?: ReturnType<typeof exportTargetPermission>; ownFileToSave?: boolean } = {},
  ): SaveTargetCheck => {
    const readers = permission ? capturedTargetReaders(permission.chosenTarget.current, writeTargetReaders) : writeTargetReaders;
    return async (target) => {
      const reason = await refusedWriteTarget(get(), target,
        { identityFs: fileIdentityFs, readers, openDocumentsExcept: exceptDocumentId, ...permission });
      if (!reason) return false;
      const ownFile = ownFileToSave && reason === 'open-source' && ifcForeignContentEnabled(get().ui.featureFlags);
      get().notify(reason === 'open-document'
        ? exceptDocumentId === null ? EXPORT_TARGET_OPEN_DOCUMENT_NOTICE : EXPORT_TARGET_OPEN_IN_TAB_NOTICE
        : reason === 'unreadable-target' ? IFC_UNREADABLE_TARGET_EXPORT_NOTICE
          : ownFile ? EXPORT_TARGET_OWN_FILE_NOTICE : IFC_FOREIGN_TARGET_EXPORT_NOTICE);
      return true;
    };
  };

  // In de ene schrijfrij, zoals elke schrijfactie naar een projectbestand (inclusief de kiezer, zoals `exportAs`): een
  // startbestand dat intussen gelezen werd, leest de app dan opnieuw (`projectFileWriteTurns`, review ronde 5 van #1116).
  const saveLibraryFile = (documentId: string, name: string, content: string) => runProjectFileWrite(async () => {
    const outcome = await saveFileDialog(name, content, IFC_FILE_FILTERS, { refuseTarget: foreignTargetCheck(null) });
    const settling = outcome ? settleAfterExport(documentId, outcome, content) : undefined;
    if (settling) await settling;
    return outcome;
  }, () => null);

  const settledSourceVersions = new Map<string, string>();
  const settledProposals = new Map<string, string>();
  const sourceKey = (documentId: string, key: string) => `${documentId}\u0000${key}`;
  const sourceGenerations = new Map<string, number>();
  const sourceGeneration = (documentId: string, key: string) => sourceGenerations.get(sourceKey(documentId, key)) ?? 0;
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
    doc: { payload: DocumentPayload }, locator: ExternalSourceLocator, labels?: ImportLabels,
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

  const fileNameOf = (filePath: string) => filePath.split(/[\\/]/).pop() || filePath;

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

  const pushRecent = async (ref: FileRef | null, name: string) => {
    if (!ref) return;
    const list = await addRecent(ref, name, ref.kind === 'handle' && isIfcxName(name) && !!get().ifcxReferences && ifcxEnabled(get().ui.featureFlags));
    set((s) => { s.recentFiles = list; });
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

  const saveSourceForDocument = (state: AppState, documentId: string): AppState | DocumentPayload | null => {
    if (state.activeDocumentId === documentId) return state;
    return state.documents.find(document => document.id === documentId)?.payload ?? null;
  };

  const countShownBeforeWrite = new WeakSet<PreparedIfcWrite>();
  const notifyWritten = (prepared: PreparedIfcWrite | undefined, file: () => string, downloaded = false) => {
    if (prepared && countShownBeforeWrite.has(prepared)) return;
    notifyForeignChangesWritten(get().notify, prepared, file, downloaded);
  };

  let ifcxSaveRevision = 0;
  const commitSavedDocument = (
    document: DocumentContentRef,
    savedSource: IFCSaveSource,
    destination?: SaveDestination,
    prepared?: PreparedIfcWrite,
    missingSourceSaveAs = false,
    written: TargetFingerprint | null = null,
    writtenName?: string,
  ): boolean => {
    notifyWritten(prepared, () => writtenName ?? destination?.filePath ?? '');
    if (!sameDocumentContent(get(), document)) return false;
    const documentId = document.id;
    const currentSource = saveSourceForDocument(get(), documentId);
    if (!currentSource) return false;
    const unchanged = sameIFCSource(savedSource, currentSource);
    const applyDestination = (target: Pick<AppState, keyof SaveDestination | 'autoSaveToFile'>) => {
      if (!destination) return;
      target.filePath = destination.filePath;
      target.fileHandle = destination.fileHandle;
      target.siteFileId = destination.siteFileId;
      target.siteFileVersion = destination.siteFileId ? destination.siteFileVersion : null;
      target.fileFormat = destination.fileFormat;
      if (destination.siteFileId) target.autoSaveToFile = false;
    };
    const applyPrepared = (target: Pick<AppState, 'project' | 'ifcSource' | 'ifcxReferences' | 'foreignSourceMark' | IfcxDroppedKey | keyof SaveDestination>) => {
      if (destination?.fileFormat === 'ifc' && savedSource.ifcxReferences && savedSource.ifcxReferences === currentSource.ifcxReferences) {
        target.ifcxReferences = null;
      }
      if (destination?.fileFormat === 'ifcx') {
        delete target.project.ifcSchemaUnconfirmed;
        target.ifcSource = null;
        target.xerImportMetadata = null;
        target.xerSourceArchive = null;
        target.xerSourceProjectId = null;
      }
      if ((missingSourceSaveAs || destination?.fileFormat === 'ifcx') && savedSource.foreignSourceMark) {
        target.ifcSource = null;
        target.foreignSourceMark = { ...savedSource.foreignSourceMark, sourceMissing: false };
        return;
      }
      if (!prepared) return;
      target.ifcSource = castDraft(prepared.source);
      target.foreignSourceMark = foreignSourceMarkFor(prepared.source, target);
    };
    const literalIds = prepared?.literalCalendarIds ?? literalCalendarIdsWritten(savedSource);
    const fingerprint: TargetFingerprint | null = !prepared ? written
      : !versionGuarded(get().ui.featureFlags, destination?.fileFormat ?? currentSource.fileFormat) ? null
      : { sha256: prepared.sha256, byteLength: prepared.bytes.byteLength, origin: 'written', ...bomMark(prepared.bytes) };
    const applyKnownTarget = (target: Pick<AppState, keyof SaveDestination | 'knownTargetFingerprint'>) => {
      target.knownTargetFingerprint = onOwnFile(target, fingerprint);
    };
    const savedAt = Date.now();
    set((state) => {
      const revision = currentSource.ifcxReferences && ifcxEnabled(state.ui.featureFlags) ? ++ifcxSaveRevision : undefined;
      stampSaved(state, document, savedAt, revision);
      if (state.activeDocumentId === documentId) {
        applyDestination(state);
        applyPrepared(state);
        applyKnownTarget(state);
        state.ifcLiteralCalendarIds = mergeLiteralCalendarIds(state.ifcLiteralCalendarIds, literalIds);
        if (unchanged) state.isDirty = false;
        return;
      }
      const entry = state.documents.find(document => document.id === documentId);
      if (!entry?.payload) return;
      applyDestination(entry.payload);
      applyPrepared(entry.payload);
      applyKnownTarget(entry.payload);
      entry.payload.ifcLiteralCalendarIds = mergeLiteralCalendarIds(entry.payload.ifcLiteralCalendarIds, literalIds);
      if (unchanged) entry.payload.isDirty = false;
    });
    const refs = savedSource.ifcxReferences;
    const copy = refs && ifcxCopies.get(refs);
    if (unchanged && copy && 'matches' in copy && copy.matches(savedSource)) {
      const saved = saveSourceForDocument(get(), documentId);
      if (saved && saved.ifcxReferences === refs) copy.matches = unchangedSaveFields(saved);
    }
    return unchanged;
  };

  const settleAfterExport = (documentId: string, outcome: SaveOutcome, written: FileData) =>
    outcome.viaDownload ? undefined : get().settleFingerprintAfterExport(documentId, written);

  const recordOwnFileExport = async (
    state: AppState, outcome: SaveOutcome, ids: readonly string[], written: FileData,
  ): Promise<void> => {
    const settling = settleAfterExport(state.activeDocumentId, outcome, written);
    if (settling) await settling;
    if (ids.length === 0) return;
    const hitsOwnFile = await exportHitsOwnFile(saveTargetRef(state), outcome.ref, await fileIdentityFs());
    if (hitsOwnFile && !exportContentReplaced(state)) get().recordLiteralCalendarsWritten(state.activeDocumentId, ids);
  };

  const exportContentReplaced = (state: AppState): boolean => !sameDocumentContent(get(), snapshotContent(state));

  /** Review #872 ronde 5 (Terra): een IFC-export maakt zijn tekst vóór hij op de schrijflock wacht. Veranderde het
   *  document intussen (een opslag in de wachtrij legde de letterlijke kalenders vast, of de planner wijzigde iets), dan
   *  zou de export oude inhoud over een nieuwere opslag schrijven. Daarom weigert deze controle, met een melding, na de
   *  bestandskiezer (`refuseTarget`) en vlak vóór de plaatsing op de desktop (knownbug 1896). Ze kijkt naar het
   *  geëxporteerde document, ook als dat intussen in een ander tabblad staat: een tabbladwissel is geen wijziging van de
   *  planning (review van #1027 ronde 2, knownbug 1903). Weigeren: het document is gesloten of kreeg een andere inhoud
   *  (`sameDocumentContent`), de te schrijven inhoud of (met een vreemd deel, `hasForeignContent`) het bronobject is niet
   *  meer dat van de momentopname, of de app weigert nu de volledige IFC van dat document. `true` = weigeren (zoals `SaveTargetCheck`). */
  const refuseChangedExport = (snapshot: AppState): boolean => {
    const now = get();
    const exported = exportedDocument(snapshot);
    const doc = exported && { ifcSource: exported.ifcSource, foreignSourceMark: exported.foreignSourceMark, ui: now.ui };
    if (hasForeignContent(snapshot.ifcSource) && doc && ifcFullWriteBlocked(doc)) {
      now.notify(ifcWriteBlockedNotice(doc));
      return true;
    }
    if (!exportPlanningChanged(snapshot, exported)) return false;
    now.notify(IFC_EXPORT_CHANGED_WHILE_WAITING_NOTICE);
    return true;
  };
  const exportedDocument = (snapshot: AppState) => sameDocumentContent(get(), snapshotContent(snapshot))
    ? saveSourceForDocument(get(), snapshot.activeDocumentId) : null;
  const exportPlanningChanged = (snapshot: AppState, exported = exportedDocument(snapshot)): boolean =>
    !(exported && sameIFCSource(snapshot, exported) && (!hasForeignContent(snapshot.ifcSource) || exported.ifcSource === snapshot.ifcSource));
  /** Onder het schrijfslot vóór de bestandskiezer, en vóór een download (die komt in plaats van de kiezer):
   *  `refuseChangedExport`, en het geëxporteerde document moet ook nog het actieve tabblad zijn. De kiezer opent anders
   *  voor een document dat de planner niet ziet. `true` = weigeren, met de melding. */
  const refuseExportBeforePicker = (snapshot: AppState): boolean => {
    if (get().activeDocumentId === snapshot.activeDocumentId) return refuseChangedExport(snapshot);
    get().notify(IFC_EXPORT_CHANGED_WHILE_WAITING_NOTICE);
    return true;
  };
  /** De twee controles van één IFC-export na de bestandskiezer. `refuseTarget`: het gekozen doel en `refuseChangedExport`.
   *  `refuseBeforePlace`, de late controle: op de desktop altijd, vlak vóór de plaatsing. In de browser, op de handle uit
   *  de opslaankiezer, heeft de kiezer een bestaand doel al leeggemaakt (knownbug 1899) en laat een weigering daar 0 bytes
   *  staan. Daarom wordt ze daar gekozen bij de geslaagde doelcontrole: stond het geëxporteerde document daar niet
   *  vooraan (waar main nog weigerde, knownbug 1903), dan loopt ze vlak vóór `close()`, welk tabblad dan ook vooraan
   *  staat (keuze (b) van de technisch beslisser, fixronde 3 van #1097). Stond het er wel vooraan, dan niet: de browser
   *  doet wat main deed, ook bij een wissel daarna (knownbug 1958). */
  const exportTargetChecks = (snapshot: AppState) => {
    const foreignCheck = foreignTargetCheck(snapshot.activeDocumentId, { ownFileToSave: true });
    let inactiveAtTarget = false;
    const refuseTarget: SaveTargetCheck = async target => {
      if ((await foreignCheck(target)) || refuseChangedExport(snapshot)) return true;
      inactiveAtTarget = get().activeDocumentId !== snapshot.activeDocumentId;
      return false;
    };
    return { refuseTarget, refuseBeforePlace: () => (isTauri() || inactiveAtTarget) && refuseChangedExport(snapshot) };
  };

  /** De vraag "alleen de planning" vóór een IFC-export zonder gebouwmodel (#804 PR 13). `undefined`: geen vraag nodig
   *  (geen gebouwmodel, de gewone route); `null`: de planner annuleerde. Het ja geldt voor de momentopname `state`: de
   *  export bouwt daarop, en `refuseExportBeforePicker(state)` weigert onder het schrijfslot, vóór de bestandskiezer, als het
   *  document tijdens de vraag veranderde. */
  const askPlanOnlyExport = (state: AppState, reason: 'export' | 'exportWithPool'): Promise<PlanOnlyConfirmation | null | undefined> =>
    planOnlyQuestionApplies(state, reason) ? askPlanOnly(reason) : Promise.resolve(undefined);

  const localDestination = (outcome: SaveOutcome, fileFormat: DocumentFileFormat): SaveDestination => ({
    filePath: outcome.ref?.kind === 'path' ? outcome.ref.path : outcome.name,
    fileHandle: outcome.ref?.kind === 'handle' ? outcome.ref.handle : null,
    siteFileId: null,
    siteFileVersion: null,
    fileFormat,
  });

  const notifySiteSaveError = (err: unknown, name: string, dedupeKey?: string) => {
    console.error('Opslaan op de site mislukt:', err);
    if (isSiteConflict(err)) {
      get().notify({
        severity: 'error', messageKey: 'notifications.siteSaveConflict', params: { name }, detail: siteErrorMessage(err),
        dedupeKey, replaceOnDedupe: true,
      });
      return;
    }
    get().notify({ severity: 'error', messageKey: 'notifications.saveFailed', detail: siteErrorMessage(err), dedupeKey, replaceOnDedupe: true });
  };

  const saveAsNewSiteFile = async (state: AppState, write: IfcOutput, name: string, missingSourceSaveAs = false): Promise<boolean> => {
    if (refuseChangedDocumentWrite(state, write, missingSourceSaveAs)) return false;
    const siteName = namesFollowFormat(state, state.ui.featureFlags) ? ensureExtension(newTargetName(state, name), attemptFormat(state)) : name;
    const info = write.prepared ? await saveNewSiteFileBytes(siteName, write.prepared.bytes) : await saveNewSiteFile(siteName, writerData(write));
    const saved = commitSavedDocument(snapshotContent(state), state, {
      filePath: info.name, fileHandle: null, siteFileId: info.id, siteFileVersion: info.version, fileFormat: attemptFormat(state),
    }, write.prepared, missingSourceSaveAs);
    await pushRecent({ kind: 'site', id: info.id }, info.name);
    return saved;
  };

  const openSiteChoice = async (choice: Extract<SiteOpenChoice, { kind: 'site' }>, labels?: ImportLabels) => {
    const readOptions = formatReadOptions();
    const opened = await openSiteFile(choice.id, { binaryExtensions: binaryExtensions(readOptions), version: choice.version });
    const parsed = await parseOpenedFile({ name: opened.name, text: opened.content, bytes: opened.bytes }, labels, readOptions);
    const modelRef = !isMultiDocumentImport(parsed) && parsed.ifcxModel ? { kind: 'site' as const, id: choice.id } : null;
    if (choice.version === undefined && opened.readOnly) {
      get().openAsDocument(parsed, { name: opened.name, ref: modelRef });
      offerFormatNotice(opened.name, opened.content);
      await pushRecent({ kind: 'site', id: choice.id }, opened.name);
      get().notify({ severity: 'info', sticky: true, messageKey: 'notifications.siteFileReadOnly', params: { name: opened.name } });
      return;
    }
    if (choice.version === undefined) {
      const existing = opened.ref && oneTabPerFile(get().ui.featureFlags, parsed) && readFormatForFile(opened.name).canBeSaveTarget
        ? openTabFor(get(), opened.ref, null, readVersionOf(opened.ref, parsed, opened.version)) : null;
      if (existing !== null) {
        switchToOpenDocument(get(), existing);
        await pushRecent(opened.ref, opened.name);
        return;
      }
      get().openAsDocument(parsed, { name: opened.name, ref: opened.ref, siteFileVersion: opened.version });
      offerFormatNotice(opened.name, opened.content);
      await pushRecent(opened.ref, opened.name);
      return;
    }
    get().openAsDocument(parsed, { name: siteVersionCopyName(opened.name, choice.version, choice.copyName), ref: modelRef });
    offerFormatNotice(opened.name, opened.content);
  };

  const readLocalRef = async (
    ref: Exclude<FileRef, { kind: 'site' }>, name: string, readOptions: FormatReadOptions,
  ): Promise<OpenedFile | null> => {
    const isBinary = readsAsBytes(name, readOptions);
    if (ref.kind === 'path' && isTauri()) {
      return { ...await readOpenedPath(ref.path, isBinary), name };
    }
    const content = isBinary ? null : await readFromRef(ref);
    const bytes = isBinary ? await readBytesFromRef(ref) : null;
    if (isBinary ? bytes === null : content === null) {
      get().notify({ severity: 'error', messageKey: 'notifications.openFailed', detail: name });
      return null;
    }
    return { name, content: content ?? '', ...(bytes ? { bytes } : {}), ref };
  };

  const openRecentSiteFile = async (entry: RecentEntry, labels?: ImportLabels) => {
    if (entry.ref.kind !== 'site') return;
    try {
      await openSiteChoice({ kind: 'site', id: entry.ref.id }, labels);
    } catch (err) {
      console.error('Openen van de site mislukt:', err);
      if (isSiteNotFound(err)) {
        const list = await removeRecent(entry.id);
        set((s) => { s.recentFiles = list; });
        get().notify({ severity: 'error', messageKey: 'notifications.siteFileGone', params: { name: entry.name } });
        return;
      }
      get().notify(importFailureNotice(err, siteErrorMessage(err)));
    }
  };

  const siteQuestionOpen = () => saveQuestionOpen(get().ui);

  const offerFormatNotice = (name: string, text: string | undefined) => {
    const kind = formatNoticeToShow(name, text, get().ui.formatNoticeHidden);
    if (kind) set((s) => { s.ui.pendingFormatNotice = kind; });
  };

  const settleIfcSchemaQuestion = async (): Promise<boolean> => {
    const before = get();
    const question = ifcSchemaQuestionFor(before.project, before.ifcSource);
    if (!question) return true;
    if (before.ui.pendingForeignChangesQuestion) return false;
    const documentId = before.activeDocumentId;
    const answer = await askIfcSchema(question);
    if (!answer) return false;
    if (get().activeDocumentId !== documentId) return false;
    set((s) => { applyIfcSchemaChoice(s.project, answer, s.ifcSource); });
    return true;
  };

  const settleDependentAnchors = async (): Promise<boolean> => {
    const before = get();
    const tight = await tightAnchorsIfSaved(before.ui.dependentProjects, before.activeDocumentId, before);
    if (tight.length === 0) return true;
    if (get().ui.pendingForeignChangesQuestion) return false;
    const documentId = before.activeDocumentId;
    if (!(await askDependentAnchors(tight))) return false;
    return get().activeDocumentId === documentId;
  };

  const ownTargetContentNotice = (content: Exclude<SourceTargetContent, 'same'>): NotifyInput =>
    content === 'changed' ? IFC_FOREIGN_TARGET_CHANGED_NOTICE : IFC_FOREIGN_TARGET_GONE_NOTICE;

  const knownTargetOf = (documentId: string, app: AppState): KnownTargetState => {
    const source = saveSourceForDocument(app, documentId);
    return { featureFlags: app.ui.featureFlags, format: source?.fileFormat ?? 'ifc', known: source?.knownTargetFingerprint ?? null };
  };
  const refuseChangedKnownTarget = async (ref: FileRef, known: TargetFingerprint, start: KnownTargetState): Promise<boolean> => {
    const change = await changedKnownTarget(() => start, known, ref);
    if (change) get().notify(ownTargetContentNotice(change));
    return change !== null;
  };

  const replaceOwnHandle = async (
    documentId: string, state: AppState, prepared: PreparedIfcWrite, write: IfcOutput,
    ref: Extract<FileRef, { kind: 'handle' }>, failureNoticeKey: string,
  ): Promise<boolean> => {
    let committed = false;
    try {
      const result = await replaceOwnHandleWithRecovery({
        documentId, ref, prepared, source: state.ifcSource!.bytes,
        stopBeforeWrite: () => refuseChangedDocumentWrite(state, write),
        refuseBeforePlace: () => refuseChangedDocumentWrite(state, write),
        commit: () => { committed = commitSavedDocument(snapshotContent(state), state, undefined, prepared, false, null, localTargetName(ref)); },
      });
      if (result.code === 'replaced') return committed;
      if (result.code === 'not-recorded') get().notify(IFC_FOREIGN_REPLACE_NOT_RECORDED_NOTICE);
      else if (result.code === 'target-changed') get().notify(ownTargetContentNotice(result.content));
      return false;
    } catch (err) {
      console.error('Save failed:', err);
      get().notify({
        severity: 'error', messageKey: 'notifications.ifcForeignReplaceFailed',
        detail: saveErrorDetail(err instanceof ByteWriteError && err.cause !== undefined ? err.cause : err),
        dedupeKey: failureNoticeKey, replaceOnDedupe: true,
      });
      return false;
    }
  };

  const replaceOwnPath = async (
    documentId: string, state: AppState, prepared: PreparedIfcWrite, write: IfcOutput,
    ref: Extract<FileRef, { kind: 'path' }>, failureNoticeKey: string,
  ): Promise<boolean> => {
    let committed = false;
    try {
      const result = await replaceOwnPathWithRecovery({
        documentId, path: ref.path, prepared,
        source: { bytes: state.ifcSource!.bytes, sha256: state.ifcSource!.sha256 },
        stopBeforeWrite: () => documentTargetCheck(state, write, true)(ref),
        refuseBeforePlace: () => refuseChangedDocumentWrite(state, write),
        commit: () => { committed = commitSavedDocument(snapshotContent(state), state, undefined, prepared, false, null, localTargetName(ref)); },
      });
      for (const notice of ownPathReplaceNotices(result, ref.path)) get().notify(notice);
      if (result.code === 'unknown' || result.code === 'previous-stranded' || result.code === 'target-taken') {
        get().forgetKnownTargetFingerprint(documentId);
      }
      return committed;
    } catch (err) {
      console.error('Save failed:', err);
      get().notify({
        severity: 'error', messageKey: 'notifications.ifcForeignReplaceFailed', detail: saveErrorDetail(err),
        dedupeKey: failureNoticeKey, replaceOnDedupe: true,
      });
      return false;
    }
  };

  /**
   * #804 keuze 4 (knownbug 1131 stap 8; was knownbug 1891): *Opslaan als* op de desktop van een document met een vreemd
   * deel (de merge), en met de flag ook van een gewone planning; ook de bestandskiezer van Ctrl+S bij een document zonder
   * opslagdoel (fixronde 1 van #1071). Eén doelwaarneming bepaalt wat er gebeurt (fixronde 2 van #1071): het pad en wat er
   * direct na de terugkeer van de kiezer stond (`pickSaveTarget`), voor elk document en elke inhoud van het doel.
   * - Een gewoon bestand dat de kiezer las: de planner bevestigde het vervangen van die versie, ook een gebouwmodel of
   *   gegevens van een ander programma (besluit van de eigenaar, 19 november 2026). Dezelfde vervanging als Ctrl+S
   *   (`replaceExistingPath`), met die bytes als verwachte versie: een andere inhoud op het doel stopt de opslag, en een
   *   versie die een ander programma intussen schreef, blijft als kopie bewaard.
   * - Niets, een link of een map: de exclusieve aanmaak van een nieuwe naam, die een bestaande naam weigert
   *   (`target-exists`, ook knownbug 1890).
   * - Onleesbaar: de doelcontrole weigert (besluit van de technisch beslisser, 20 november 2026).
   * De doelcontrole direct na de kiezer en die na de eerste herstelronde zijn dezelfde (`check`, met de waarneming als
   * `chosenTarget`) en delen één scan van de vastgelegde bytes. `null`: niets geschreven (geannuleerd, geweigerd of
   * mislukt, met de melding). Anders is het document vastgelegd (pad, bron); `committed` is de uitkomst van
   * `commitSavedDocument` (schoon). Een fout van de exclusieve aanmaak gooit, zoals bij elke andere route
   * (`newTargetWriteNotice`).
   */
  const saveAsOnDesktop = async (
    documentId: string, state: AppState, write: IfcOutput | null, name: string, missingSourceSaveAs = false, typeChoice = false,
  ): Promise<{ outcome: SaveOutcome; committed: boolean } | null> => {
    const format = attemptFormat(state);
    const own = write && { write, format, missingSourceSaveAs };
    const picked = await pickSaveTarget(name, typeChoice ? saveAsFileFilters(format) : documentFileFilters(format));
    if (!picked) return null;
    const attempt = typeChoice ? await saveAsInFormat(state, own, picked.path) : own;
    if (!attempt) return null;
    const firstModelSave = !!state.ifcxReferences?.modelSource && !saveTargetRef(state);
    if (firstModelSave && picked.current !== null) {
      get().notify(IFC_FOREIGN_NEW_TARGET_ONLY_NOTICE);
      return null;
    }
    let committed = false;
    const outcome = await placePicked(picked, {
      bytes: () => writeBytes(attempt.write),
      targetCheck: chosen => documentTargetCheck(state, attempt.write, false, {
        readers: capturedTargetReaders(chosen.current, writeTargetReaders), openDocumentsExcept: documentId, chosenTarget: chosen,
        missingSourceSaveAs: attempt.missingSourceSaveAs, format: attempt.format,
      }),
      refuseBeforePlace: () => {
        if (firstModelSave && isIfcxModelPath(get(), picked.path)) {
          get().notify(IFC_FOREIGN_TARGET_SAVE_NOTICE);
          return true;
        }
        return refuseChangedDocumentWrite(state, attempt.write, attempt.missingSourceSaveAs);
      },
      replacement: {
        documentId: attempt.write.prepared ? documentId : null,
        sha256: bytes => attempt.write.prepared?.sha256 ?? attempt.write.sha256 ?? precomputeSha256(bytes),
        commit: (path, written) => {
          committed = commitSavedDocument(snapshotContent(state), state,
            localDestination({ ref: { kind: 'path', path }, name: basename(path) }, attempt.format), attempt.write.prepared ?? undefined,
            attempt.missingSourceSaveAs, written);
        },
        notices: (result, path) => result.code === 'save-as-only' ? [IFC_FOREIGN_NEW_TARGET_ONLY_NOTICE] : ownPathReplaceNotices(result, path),
        failed: err => {
          console.error('Save As failed:', err);
          return { severity: 'error', messageKey: 'notifications.ifcForeignReplaceFailed', detail: saveErrorDetail(err) };
        },
      },
      create: async (place, created, bytes) => {
        const hashing = writtenFingerprint(state.ui.featureFlags, attempt.format, attempt.write, bytes);
        if (!(await place())) return false;
        const fingerprint = hashing instanceof Promise ? await hashing : hashing;
        committed = commitSavedDocument(snapshotContent(state), state, localDestination(created, attempt.format),
          attempt.write.prepared ?? undefined, attempt.missingSourceSaveAs, fingerprint);
        return true;
      },
    });
    return outcome && { outcome, committed };
  };

  const carriesXerImport = (state: AppState): boolean =>
    state.xerSourceArchive !== null || state.xerImportMetadata !== null || state.xerSourceProjectId !== null;

  const saveAsInFormat = async (state: AppState, own: SaveAsAttempt | null, path: string): Promise<SaveAsAttempt | null> => {
    const format = formatOfName(path);
    if (format === own?.format) return own;
    const reason = format === 'ifcx' ? 'ifcxSaveAs' : 'ifcxModelSaveAsIfc';
    const planOnly = planOnlyQuestionApplies(state, reason) ? await askPlanOnly(reason) : undefined;
    if (planOnly === null) return null;
    const toIfcx = format === 'ifcx' && format !== attemptFormat(state);
    if (toIfcx && carriesXerImport(state) && !(await askPlanOnly('ifcxXerArchive'))) return null;
    const input = buildWriteIFCInput(state, planOnly ? 'planOnly' : 'merge');
    const write = await prepareDocumentWrite(state, toIfcx ? ifcxInputWithoutXerArchive(input) : input, planOnly, format);
    const missingSourceSaveAs = own?.missingSourceSaveAs ?? false;
    if (!write || refuseChangedDocumentWrite(state, write, missingSourceSaveAs)) return null;
    return { write, format, missingSourceSaveAs };
  };

  const exportOnDesktop = (state: AppState, name: string, filters: FileFilter[], prepared: PreparedIfcWrite): Promise<SaveOutcome | null> =>
    placeOnDesktop({
      name, filters, bytes: () => prepared.bytes,
      targetCheck: picked => {
        const foreignCheck = foreignTargetCheck(state.activeDocumentId, { permission: exportTargetPermission(state.ifcSource, picked), ownFileToSave: true });
        return async target => (await foreignCheck(target)) || refuseChangedExport(state);
      },
      refuseBeforePlace: () => refuseChangedExport(state),
      replacement: {
        documentId: null,
        sha256: () => prepared.sha256,
        planningChanged: () => exportPlanningChanged(state),
        replaceAllowed: () => ifcForeignContentEnabled(get().ui.featureFlags),
        commit: () => {},
        notices: exportReplaceNotices,
        failed: err => {
          console.error('Export failed:', err);
          return exportReplaceFailedNotice(saveErrorDetail(err));
        },
      },
      create: place => place(),
    });

  type SaveAsAttempt = { readonly write: IfcOutput; readonly format: DocumentFileFormat; readonly missingSourceSaveAs: boolean };

  type DesktopPlacement = {
    readonly name: string;
    readonly filters: FileFilter[];
    readonly bytes: () => Uint8Array;
    readonly targetCheck: (picked: PickedSaveTarget) => SaveTargetCheck;
    readonly refuseBeforePlace: RefuseBeforePlace;
    readonly replacement: {
      readonly documentId: string | null;
      readonly sha256: (bytes: Uint8Array) => string | Promise<string>;
      readonly planningChanged?: () => boolean;
      readonly replaceAllowed?: () => boolean;
      readonly commit: (path: string, written: TargetFingerprint) => void;
      readonly notices: (result: OwnPathReplaceResult, path: string) => NotifyInput[];
      readonly failed: (error: unknown) => NotifyInput;
    };
    readonly create: (place: () => Promise<boolean>, outcome: SaveOutcome, bytes: Uint8Array) => Promise<boolean>;
  };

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
    try {
      const pending = replacement.sha256(bytes);
      const prepared = { bytes, sha256: typeof pending === 'string' ? pending : await pending };
      const result = await replaceOwnPathWithRecovery({
        documentId: replacement.documentId, path, prepared,
        source: { bytes: current, sha256: await precomputeSha256(current) }, stopBeforeWrite,
        refuseBeforePlace: placement.refuseBeforePlace,
        planningChanged: replacement.planningChanged, replaceAllowed: replacement.replaceAllowed,
        commit: () => replacement.commit(path, { sha256: prepared.sha256, byteLength: bytes.byteLength, origin: 'written', ...bomMark(bytes) }),
      });
      for (const notice of replacement.notices(result, path)) get().notify(notice);
      return result.code === 'replaced';
    } catch (err) {
      get().notify(replacement.failed(err));
      return false;
    }
  };

  const trackSave = <T,>(requested: DocumentContentRef, save: Promise<T>): Promise<T> => {
    const start = get();
    const before = ifcxEnabled(start.ui.featureFlags) && saveSourceForDocument(start, requested.id)?.ifcxReferences
      ? ifcxSaveRevisionOf(start, requested.id) : null;
    set(s => { changeSaving(s, requested, 1); });
    const settled = before !== null ? save.then(async result => {
      const live = get();
      if (sameDocumentContent(live, requested) && ifcxSaveRevisionOf(live, requested.id) !== before) {
        await flushRecoveryNow().catch(() => {});
      }
      return result;
    }) : save;
    return settled.finally(() => set(s => { changeSaving(s, requested, -1); }));
  };

  const confirmForeignChangesWrite = async (prepared: PreparedIfcWrite, question: ForeignChangesQuestion): Promise<boolean> => {
    if (get().ui.pendingForeignChangesQuestion !== null) return false;
    const answer = await askForeignChanges(question);
    if (!answer.save) return false;
    countShownBeforeWrite.add(prepared);
    if (answer.dontAskAgain) {
      get().setUI({ foreignChangesQuestion: false });
      void saveForeignChangesQuestion(false);
    }
    return true;
  };

  const confirmForeignChanges = async (state: AppState, write: IfcOutput, file: string | null): Promise<boolean> => {
    if (!write.prepared) return true;
    const question = foreignChangesQuestionFor(write.prepared, state.ui.foreignChangesQuestion, file);
    return !question || (await confirmForeignChangesWrite(write.prepared, question) && !refuseChangedDocumentWrite(state, write));
  };

  let saveAttemptSequence = 0;
  const writeActiveDocument = (requested: DocumentContentRef, onTurn: () => void): Promise<boolean> => runProjectFileWrite(async () => {
    onTurn();
    const documentId = requested.id;
    if (get().activeDocumentId !== documentId || !sameDocumentContent(get(), requested)) return false;
    const existingOnly = otherDocumentAutoSaveQuestion(get().ui, documentId);
    if (existingOnly) {
      const active = get();
      const ref = saveTargetRef(active);
      if (!ref || ref.kind === 'site' || hasForeignContent(active.ifcSource) || active.ifcxReferences) return false;
    }
    if (refuseForeignDocumentWrite()) return false;
    if (refuseIfcxWithoutFlag()) return false;
    if (!(await settleIfcSchemaQuestion())) return false;
    if (!(await settleDependentAnchors())) return false;
    const state = get();
    if (state.activeDocumentId !== documentId || !sameDocumentContent(state, requested)) return false;
    if (refuseForeignDocumentWrite(state)) return false;
    if (refuseIfcxWithoutFlag(state)) return false;
    const format = attemptFormat(state);
    let siteName: string | null = null;
    let handleWriteFailed = false;
    const failureNoticeKey = `project-save:${++saveAttemptSequence}`;
    const notifyWriteError = (err: unknown) => {
      console.error('Save failed:', err);
      const newTarget = newTargetWriteNotice(err);
      if (newTarget) { get().notify(newTarget); return; }
      get().notify({
        severity: 'error', messageKey: 'notifications.saveFailed', detail: saveErrorDetail(err),
        dedupeKey: failureNoticeKey, replaceOnDedupe: true,
      });
    };

    try {
      const ref = saveTargetRef(state);
      const start = knownTargetOf(documentId, state);
      const ownVersion = ref && !hasForeignContent(state.ifcSource) ? guardedKnownTarget(start, ref) : null;
      const ownBomVersion = ownVersion?.utf8Bom ? ownVersion : null;
      let ownHandle: Extract<FileRef, { kind: 'handle' }> | null = null;
      let ownPath: Extract<FileRef, { kind: 'path' }> | null = null;
      let handleRefused = false;
      if (!hasForeignContent(state.ifcSource) && ref?.kind === 'handle') {
        try { handleRefused = !(await (existingOnly ? canWriteToRefWithoutPrompt(ref) : handleWritePermission(ref))); } catch (err) {
          handleRefused = handleWriteFailed = true;
          notifyWriteError(err);
        }
      }
      if (hasForeignContent(state.ifcSource) && ref && ref.kind !== 'site') {
        if (await documentTargetCheck(state, undefined, true)(ref)) return false;
        if (ref.kind === 'path') ownPath = ref;
        else if (await handleWritePermission(ref)) {
          const content = await sourceTargetContent(ref, state.ifcSource!.bytes);
          if (content !== 'same') { get().notify(ownTargetContentNotice(content)); return false; }
          ownHandle = ref;
        }
      }
      const write = await prepareDocumentWrite(state, buildWriteIFCInput(state, 'merge'));
      if (!write || refuseChangedDocumentWrite(state, write)) return false;
      const questionFile = ownPath ? basename(ownPath.path) : ownHandle ? ownHandle.handle.name
        : ref?.kind === 'site' && siteStorageAvailable() ? documentFileName(state) : null;
      if (!(await confirmForeignChanges(state, write, questionFile))) return false;
      const ownWritten = ref && !handleRefused && !write.prepared ? writtenKnownTarget(start, ref) : null;
      const bomData = ownBomVersion && !handleRefused && !write.prepared ? withUtf8Bom(writerData(write)) : null;
      const bomHashing = bomData && write.sha256 !== undefined ? writtenFingerprint(state.ui.featureFlags, format, write, bomData) : null;
      if (ref && await documentTargetCheck(state, write, true, { leaveContentToKnownTarget: !!ownWritten, ownKnown: ownVersion })(ref)) return false;
      if (ownHandle && write.prepared) return await replaceOwnHandle(documentId, state, write.prepared, write, ownHandle, failureNoticeKey);
      if (ownPath) return write.prepared ? await replaceOwnPath(documentId, state, write.prepared, write, ownPath, failureNoticeKey) : false;
      if (ref?.kind === 'site' && siteStorageAvailable()) {
        siteName = documentFileName(state);
        if (refuseChangedDocumentWrite(state, write)) return false;
        const saved = write.prepared
          ? await saveSiteFileVersionBytes(ref.id, siteName, write.prepared.bytes, state.siteFileVersion)
          : await saveSiteFileVersion(ref.id, siteName, writerData(write), state.siteFileVersion);
        if (saved.conflictCopy) {
          const committed = commitSavedDocument(snapshotContent(state), state, {
            filePath: saved.name, fileHandle: null, siteFileId: saved.id, siteFileVersion: saved.version, fileFormat: format,
          }, write.prepared);
          await pushRecent({ kind: 'site', id: saved.id }, saved.name);
          get().notify({
            severity: 'info', sticky: true, messageKey: 'notifications.siteSaveConflictCopy',
            params: { name: saved.name, original: siteName },
          });
          return committed;
        }
        return commitSavedDocument(snapshotContent(state), state, {
          filePath: state.filePath ?? saved.name, fileHandle: null, siteFileId: ref.id, siteFileVersion: saved.version, fileFormat: format,
        }, write.prepared, false, null, saved.name);
      }
      if (ref && !handleRefused && !(write.prepared && ref.kind === 'handle')) {
        try {
          const stable = !!ownWritten && await stillWrittenKnownTarget(ownWritten, ref);
          if (!stable && ownWritten && await documentTargetCheck(state, write, true, { ownKnown: ownVersion })(ref)) return false;
          const known = stable || write.prepared ? null : guardedKnownTarget(start, ref);
          if (known && await refuseChangedKnownTarget(ref, known, start)) return false;
          if (refuseChangedDocumentWrite(state, write)) return false;
          const last = lastWriteCheck(state, write);
          const hashing = bomData ? bomHashing ?? writtenFingerprint(state.ui.featureFlags, format, write, bomData) : writtenFingerprint(state.ui.featureFlags, format, write);
          const saved = write.prepared
            ? await saveNewBytesToRef(ref, write.prepared.bytes, last.refuse)
            : await saveToRef(ref, bomData ?? writerData(write), last.refuse, ref.kind === 'handle');
          if (last.refused()) return false;
          if (saved) {
            const fingerprint = hashing instanceof Promise ? await hashing : hashing;
            return commitSavedDocument(snapshotContent(state), state, undefined, write.prepared, false, fingerprint,
              ref.kind === 'site' ? undefined : localTargetName(ref));
          }
        } catch (err) {
          if (ref.kind === 'path') get().forgetKnownTargetFingerprint(documentId);
          if (write.prepared || isTauri() || ref.kind !== 'handle') throw err;
          handleWriteFailed = true;
          notifyWriteError(err);
        }
      }

      if (existingOnly) return false;
      if (siteStorageAvailable()) {
        const choice = await askSiteSave({ defaultName: siteDefaultName(state) });
        if (!choice) return false;
        if (choice.kind === 'site') {
          siteName = choice.name;
          return await saveAsNewSiteFile(state, write, choice.name);
        }
      }

      const hadFile = !isTauri() && (state.fileHandle !== null || !!state.filePath);
      // Fixronde 1 van #1071: de bestandskiezer van Ctrl+S is Opslaan als, op de desktop met dezelfde bevestigde doelroute.
      if (isTauri() && (state.ifcxReferences || write.prepared || ifcForeignContentEnabled(state.ui.featureFlags))) {
        const saved = await saveAsOnDesktop(documentId, state, write, proposedPlanName(state, format));
        if (!saved || !sameDocumentContent(get(), snapshotContent(state))) return false;
        await pushRecent(saved.outcome.ref, saved.outcome.name);
        return saved.committed;
      }
      const hashing = writtenFingerprint(state.ui.featureFlags, format, write);
      const outcome = await documentSaveDialog(state, write, proposedPlanName(state, format));
      if (!outcome) return false;
      if (write.prepared && outcome.viaDownload && ref?.kind === 'handle' && hasBuildingModel(state.ifcSource)) {
        get().notify(downloadCopyNotice(outcome.name));
        notifyWritten(write.prepared, () => outcome.name, true);
        return false;
      }
      const fingerprint = hashing instanceof Promise ? await hashing : hashing;
      if (write.prepared && outcome.viaDownload) notifyWritten(write.prepared, () => outcome.name, true);
      const saved = write.prepared && outcome.viaDownload
        ? commitSavedDocument(snapshotContent(state), state)
        : commitSavedDocument(snapshotContent(state), state, localDestination(outcome, format), write.prepared, false, fingerprint);
      if (!sameDocumentContent(get(), snapshotContent(state))) return false;
      await pushRecent(outcome.ref, outcome.name);
      if (!isTauri() && (!handleWriteFailed || outcome.viaDownload)) {
        const notice = browserSaveNotice({ hadFile, existingName: state.filePath ? basename(state.filePath) : null, outcome });
        if (notice) get().notify(notice);
      }
      return saved;
    } catch (err) {
      if (siteName !== null) {
        notifySiteSaveError(err, siteName, failureNoticeKey);
        return false;
      }
      notifyWriteError(err);
      return false;
    }
  }, () => false);

  const saveActiveDocumentAs = (): Promise<void> => {
    const requested = documentContentOf(get(), get().activeDocumentId)!;
    return trackSave(requested, runProjectFileWrite(() => saveDocumentAsOnTurn(requested), () => undefined));
  };
  const saveDocumentAsOnTurn = async (requested: DocumentContentRef): Promise<void> => {
    const before = get();
    const startDocumentId = before.activeDocumentId;
    if (startDocumentId !== requested.id || !sameDocumentContent(before, requested)) return;
    const missingSourceSaveAs = missingSourceSaveAsAllowed(before);
    let planOnly: PlanOnlyConfirmation | undefined;
    if (missingSourceSaveAs) {
      planOnly = await askPlanOnly('missingSourceSaveAs') ?? undefined;
      if (!planOnly) return;
      if (get().activeDocumentId !== startDocumentId || get().foreignSourceMark !== before.foreignSourceMark
        || get().ifcSource !== before.ifcSource || !missingSourceSaveAsAllowed(get())) return;
    } else if (refuseForeignDocumentWrite()) return;
    if (!(await settleIfcSchemaQuestion())) return;
    if (!(await settleDependentAnchors())) return;
    const state = get();
    const documentId = state.activeDocumentId;
    if (documentId !== startDocumentId || !sameDocumentContent(state, requested)) return;
    if (missingSourceSaveAs) {
      if (!missingSourceSaveAsAllowed(state) || state.foreignSourceMark !== before.foreignSourceMark
        || state.ifcSource !== before.ifcSource) return;
    } else if (refuseForeignDocumentWrite(state)) return;
    let siteName: string | null = null;

    try {
      const defaultName = state.filePath ? newTargetName(state, state.filePath) : proposedPlanName(state, attemptFormat(state));
      const typeChoice = isTauri() && ifcxEnabled(state.ui.featureFlags);
      const saveDesktop = async (write: IfcOutput | null) => {
        const saved = await saveAsOnDesktop(documentId, state, write, defaultName, missingSourceSaveAs, typeChoice);
        if (saved && sameDocumentContent(get(), snapshotContent(state))) await pushRecent(saved.outcome.ref, saved.outcome.name);
      };
      if (typeChoice && planOnlyQuestionApplies(state, 'ifcxModelSaveAsIfc')) {
        await saveDesktop(null);
        return;
      }
      const write = await prepareDocumentWrite(state, buildWriteIFCInput(state, missingSourceSaveAs ? 'planOnly' : 'merge'), planOnly);
      if (!write || refuseChangedDocumentWrite(state, write, missingSourceSaveAs)) return;
      if (!(await confirmForeignChanges(state, write, null))) return;
      if (siteStorageAvailable()) {
        const choice = await askSiteSave({ defaultName: siteDefaultName(state) });
        if (!choice) return;
        if (choice.kind === 'site') {
          siteName = choice.name;
          await saveAsNewSiteFile(state, write, choice.name, missingSourceSaveAs);
          return;
        }
      }
      // Met de flag ook een gewone planning: de toestemming van de kiezer hoort bij het gekozen doel en zijn gelezen
      // versie (fixronde 1 van #1071, A). Met de flag uit de route van main hieronder.
      if (isTauri() && (state.ifcxReferences || write.prepared || ifcForeignContentEnabled(state.ui.featureFlags))) {
        // Zie hieronder: een vervangen inhoud krijgt geen Recent (knownbug 1899).
        await saveDesktop(write);
        return;
      }
      const own: SaveAsAttempt = { write, format: attemptFormat(state), missingSourceSaveAs };
      const ownHashing = writtenFingerprint(state.ui.featureFlags, own.format, write);
      const path = typeChoice ? await pickSavePath(defaultName, saveAsFileFilters(own.format)) : null;
      if (typeChoice && !path) return;
      const attempt = path ? await saveAsInFormat(state, own, path) : own;
      if (!attempt) return;
      const hashing = attempt === own ? ownHashing : writtenFingerprint(state.ui.featureFlags, attempt.format, attempt.write);
      const outcome = await documentSaveDialog(state, attempt.write, defaultName, attempt.missingSourceSaveAs,
        path ? { path, format: attempt.format } : undefined);
      if (!outcome) return;
      const fingerprint = hashing instanceof Promise ? await hashing : hashing;
      const { prepared } = attempt.write;
      if (prepared && outcome.viaDownload) {
        notifyWritten(prepared, () => outcome.name, true);
        commitSavedDocument(snapshotContent(state), state);
      } else {
        commitSavedDocument(snapshotContent(state), state, localDestination(outcome, attempt.format), prepared,
          attempt.missingSourceSaveAs, fingerprint);
      }
      if (!sameDocumentContent(get(), snapshotContent(state))) return;
      await pushRecent(outcome.ref, outcome.name);
      noticeIfDownloaded(outcome);
    } catch (err) {
      if (siteName !== null) {
        notifySiteSaveError(err, siteName);
        return;
      }
      console.error('Save As failed:', err);
      get().notify(newTargetWriteNotice(err)
        ?? { severity: 'error', messageKey: 'notifications.saveFailed', detail: saveErrorDetail(err) });
    }
  };

  const waitingSaves = new Map<string, Promise<boolean>>();
  const saveActiveDocument = (expectedDocumentId?: string): Promise<boolean> => {
    if (saveQuestionOpen(get().ui, expectedDocumentId ?? get().activeDocumentId)) return Promise.resolve(false);
    const requested = documentContentOf(get(), expectedDocumentId ?? get().activeDocumentId);
    if (!requested) return Promise.resolve(false);
    const key = `${requested.id}\u0000${requested.content}`;
    const waiting = waitingSaves.get(key);
    if (waiting) return waiting;
    const forget = () => { if (waitingSaves.get(key) === save) waitingSaves.delete(key); };
    const save: Promise<boolean> = trackSave(requested, writeActiveDocument(requested, forget));
    waitingSaves.set(key, save);
    void save.then(forget, forget);
    return save;
  };

  const slice: FileSlice = {
    commitSavedDocument,
    confirmForeignChangesWrite,
    applyProjectEdit: (parsed, opts) => get().applyLoadedProject(parsed, {
      intent: 'edit',
      recompute: true,
      viewStartDate: opts?.viewStartDate,
    }),

    applyLoadedProject: (parsed, opts) => {
      runtime.finishPendingTextEdits();
      const current = get();
      const editing = opts.intent === 'edit';
      const filePath = opts.filePath !== undefined ? opts.filePath : current.filePath;
      const { result: uniqueParsed, renamed: duplicateIds } = ensureUniqueImportIds(parsed);
      const payload = payloadFromImport(uniqueParsed, filePath);
      const replacesContent = !editing && payload.project.id !== current.project.id;
      const inheritsTarget = opts.filePath === undefined && opts.fileHandle === undefined && opts.siteFileId === undefined;
      if (editing || inheritsTarget) payload.ifcxReferences = current.ifcxReferences;
      const ownSource = payload.ifcSource;
      if (!payload.ifcSource && inheritsTarget) payload.ifcSource = current.ifcSource;
      if (editing) {
        payload.ifcLiteralCalendarIds = mergeLiteralCalendarIds(current.ifcLiteralCalendarIds, payload.ifcLiteralCalendarIds);
        if (payload.ifcGlobalIds && payload.project.id !== current.project.id) {
          const globalIds = { ...payload.ifcGlobalIds };
          for (const kind of ['proj', 'wp', 'ws'] as const) {
            const sourceKey = ifcObjectSeed(kind, payload.project.id);
            const guid = globalIds[sourceKey];
            if (guid === undefined) continue;
            globalIds[ifcObjectSeed(kind, current.project.id)] = guid;
            delete globalIds[sourceKey];
          }
          payload.ifcGlobalIds = globalIds;
        }
        payload.project = {
          ...payload.project,
          id: current.project.id,
          companyId: current.project.companyId,
          companyName: current.project.companyName,
        };
        payload.autoSaveToFile = current.autoSaveToFile;
      }
      if (opts.linkedOpen && !editing) payload.project = inferWbsAutoNumberOnOpen(payload.project, payload.tasks);
      payload.view = opts.viewStartDate === undefined
        ? { ...current.view }
        : { ...current.view, viewStartDate: opts.viewStartDate };
      payload.collapsedTaskIds = current.ui.collapsedTaskIds;
      payload.fileHandle = opts.fileHandle !== undefined ? opts.fileHandle : current.fileHandle;
      payload.siteFileId = opts.siteFileId !== undefined ? opts.siteFileId : current.siteFileId;
      payload.siteFileVersion = !payload.siteFileId
        ? null
        : opts.siteFileVersion !== undefined
          ? opts.siteFileVersion
          : (opts.siteFileId !== undefined ? null : current.siteFileVersion);
      payload.foreignSourceMark = ownSource
        ? foreignSourceMarkFor(ownSource, { filePath: payload.filePath, siteFileId: payload.siteFileId, fileHandle: payload.fileHandle })
        : inheritsTarget ? current.foreignSourceMark : null;
      const recordMark = !editing && !payload.foreignSourceMark ? foreignSourceMarkFromRecord(uniqueParsed.recoveryForeignSource) : null;
      if (recordMark) {
        payload.foreignSourceMark = ifcForeignContentEnabled(current.ui.featureFlags)
          ? { ...recordMark, sourceMissing: true } : recordMark;
        payload.filePath = null;
        payload.fileHandle = null;
        payload.siteFileId = null;
        payload.siteFileVersion = null;
      }
      payload.fileFormat = editing || inheritsTarget ? current.fileFormat : parsed.ifcxRead || parsed.ifcxModel ? 'ifcx' : 'ifc';
      if (parsed.ifcxModel) {
        payload.filePath = null;
        payload.fileHandle = null;
        payload.siteFileId = null;
        payload.siteFileVersion = null;
      }
      const read = parsed.ifcxRead ?? (ownSource && ifcForeignContentEnabled(current.ui.featureFlags)
        ? { sha256: ownSource.sha256, byteLength: ownSource.bytes.byteLength, ...bomMark(ownSource.bytes) } : null);
      payload.knownTargetFingerprint = editing ? current.knownTargetFingerprint
        : inheritsTarget || !read ? null : onOwnFile(payload, { ...read, origin: 'opened' });
      if (!opts.linkedOpen && !editing) {
        payload.project = { ...payload.project, companyId: undefined, companyName: undefined };
        stripLibraryOrigins(payload);
        refreshProjectCalendarCache(payload);
      }
      const prepared = prepareLoadedPayload(payload, { recompute: !!opts.recompute });
      if (opts.recompute && !editing) {
        applyRecordedDatesOnLoad(payload.tasks, prepared, parsed);
      }
      const activation = materializeLibraryBoundary({
        payload: prepared,
        companies: current.companies,
        pools: current.pools,
        mode: opts.linkedOpen && !editing ? 'open-boundary' : 'silent-switch',
      });
      const conversion = opts.recompute && !editing
        ? minuteModelTransition(payload, activation.payload,
            captureRecordedDates(payload.tasks, parsed.recordedFields, parsed.recordedTimes))
        : null;
      if (conversion) activation.payload = conversion.after;
      if (ownSource && !editing && hasForeignContent(ownSource) && activation.payload.ifcSource === ownSource) {
        activation.payload = { ...activation.payload, ifcSource: { ...ownSource, opened: buildWriteIFCInput(activation.payload, 'merge') } };
      }
      set((s) => {
        clearRefusals(s.ui);
        if (editing) runtime.beginUndoable(s, { label: 'IFC toepassen' });
        else {
          removeSessionHistoryForDocumentFromState(s, s.activeDocumentId);
          if (replacesContent) replaceDocumentContent(s, s.activeDocumentId);
        }
        if (activation.invalidateRedoScope) {
          invalidateDocumentRedo(s, s.activeDocumentId);
        }
        hydratePayload(s, activation.payload);
        if (conversion) recordMinuteModelTransition(s, conversion);
        s.viewRows = [...activation.viewRows];
        s.resourceLoadResult = activation.resourceLoadResult;
        s.ui.showLibraryLinkDialog = activation.signals.showLibraryLinkDialog;
        s.ui.libraryRefreshNotice = activation.signals.libraryRefreshNotice;
        if (editing) runtime.finishMutation(s);
      });
      if (parsed.ownIfcxPlanBytes && parsed.ifcxRead && !editing && opts.linkedOpen && !payload.minuteModelPending && !activation.signals.refreshed) {
        const opened = get();
        if (opened.ifcxReferences) ifcxCopies.set(opened.ifcxReferences, {
          openedBytes: parsed.ownIfcxPlanBytes, sha256: parsed.ifcxRead.sha256,
        });
      }
      for (const cal of [payload.calendar, ...payload.calendars].filter((cal, i, all) => all.findIndex(c => c.id === cal.id) === i)) {
        const source = cal.id === parsed.calendar.id ? parsed.calendar : parsed.resourceCalendars?.find(c => c.id === cal.id);
        if (source && (source.workEndHour !== cal.workEndHour || source.simpleBreakStartMinute !== cal.simpleBreakStartMinute
          || source.simpleBreakDurationMinutes !== cal.simpleBreakDurationMinutes)) {
          get().notify({ severity: 'info', messageKey: 'notifications.minuteModelCalendarRepaired', params: { calendar: cal.name }, sticky: true });
        }
      }
      const conversionNotice = conversion && minuteModelNotice(conversion);
      if (conversionNotice) get().notify(conversionNotice);
      notifyCalendarLibrarySettle(get().notify, get().activeDocumentId, activation.workRuleSettle);
      {
        const st = get();
        if (!opts.deferTaskTypesNotice && st.taskTypesVisible && !st.ui.showTaskTypes
          && taskTypesNeedNotice(st.tasks, st.assignments, st.project)) {
          notifyTaskTypesUnlocked(st.notify, st.activeDocumentId);
        }
      }
      if (opts.recompute) {
        const cpm = activation.payload.cpmResult;
        const failed = scheduleFailedNotice(cpm);
        if (failed) get().notify(failed);
        runtime.emitHostEvent(HOST_EVENTS.scheduleCalculated, {
          hasError: !!cpm?.error,
          error: cpm?.error ?? null,
          criticalTasks: activation.payload.tasks.filter(task => task.time.isCritical).length,
        });
      }
      if (opts.fit) get().requestFitToProject();
      if (duplicateIds > 0) {
        get().notify({
          severity: 'info',
          messageKey: 'notifications.duplicateIdsRenamed',
          params: { total: duplicateIds },
          dedupeKey: 'duplicate-ids-renamed',
          sticky: true,
        });
      }
      const dropped = expandSummaryRelations(parsed.tasks, parsed.sequences).droppedSequenceIds.length;
      if (dropped > 0) {
        get().notify({
          severity: 'info',
          messageKey: 'notifications.summaryRelationsDropped',
          params: { total: dropped },
          dedupeKey: 'summary-relations-dropped',
          sticky: true,
        });
      }
      const scheduleNotesTotal = parsed.sourceScheduleNotes?.total ?? 0;
      if (scheduleNotesTotal > 0) {
        get().notify({
          severity: 'info',
          messageKey: 'notifications.mppSourceScheduleNotes',
          params: { count: scheduleNotesTotal },
          dedupeKey: 'mpp-split-leveled',
        });
      }
      runtime.emitHostEvent(HOST_EVENTS.projectLoaded, {
        tasks: parsed.tasks.length,
        sequences: parsed.sequences.length,
        resources: parsed.resources.length,
      });
      return conversion;
    },

    applyOpenedImport: (parsed, opts) => {
      const results: readonly ReadImportResult[] = isMultiDocumentImport(parsed) ? parsed.results : [parsed];
      if (results.length === 0) throw new Error('Openroute ontving geen projectdocumenten');

      const opensModel = !isMultiDocumentImport(parsed) && !!parsed.ifcxModel;
      const reusedActiveTab = !opensModel && isActivePristine(get());
      const openedDocumentIds: string[] = [];
      const minuteModelConversions: AppliedOpenedImport['minuteModelConversions'] = [];
      let datesAsRecordedShownTotal = 0;
      let taskTypesUnlockedDocs = 0;
      let freshShownTotal = 0;
      for (const result of results) {
        if (opensModel || !isActivePristine(get())) get().newDocument();
        openedDocumentIds.push(get().activeDocumentId);
        const conversion = get().applyLoadedProject(result, { ...opts, deferTaskTypesNotice: true });
        const source = result.ifcxReferences?.modelSource;
        if (source && result.ifcxImport) {
          get().notify(ifcxImportNotice(source.fileName, result.ifcxImport));
        } else if (source && (result.ifcxModel || !ifcxModelSession(result.ifcxReferences)?.elements)) {
          get().notify({ severity: 'info', messageKey: result.ifcxModel ? 'ifcx.model.opened' : 'ifcx.model.unchecked',
            params: { file: source.fileName }, sticky: !result.ifcxModel });
        }
        if (conversion && conversion.shifted.length > 0) {
          minuteModelConversions.push({ documentId: get().activeDocumentId,
            shifted: [...conversion.shifted], maxWorkdays: conversion.maxWorkdays });
        }
        const cur = get();
        if (cur.taskTypesVisible && !cur.ui.showTaskTypes
          && taskTypesNeedNotice(cur.tasks, cur.assignments, cur.project)
          && claimTaskTypesNotice(cur.activeDocumentId)) {
          taskTypesUnlockedDocs++;
        }
        const fresh = isFreshImportOrigin(get().recordedDates?.origin);
        if (get().datesAsRecorded) {
          const shown = get().recordedDates?.total ?? 0;
          datesAsRecordedShownTotal += shown;
          if (fresh) freshShownTotal += shown;
        }
      }

      const notice = withOpenNoticeSticky(withLargeForeignOpenNotice(withXerArchiveIssueNotice(
        withRecordedDatesNotice(
          withSchedulingProfileNotice(
            results,
            xerImportNotice(results, datesAsRecordedShownTotal)
              ?? p6xmlImportNotice(results)
              ?? msProjectImportNotice(results),
            openedDocumentIds[0] ?? '',
          ),
          freshShownTotal,
        ),
        results.map(result => result.xerArchiveIssue),
      ), parsed));
      if (notice && taskTypesUnlockedDocs > 0) {
        get().notify({ ...notice, detailLines: [...(notice.detailLines ?? []), TASK_TYPES_DETAIL_LINE] });
      } else if (notice) {
        get().notify(notice);
      } else if (taskTypesUnlockedDocs > 0) {
        notifyTaskTypesUnlockedClaimed(get().notify);
      }

      if (results.some(result => result.ifcLegacySchemaLoss)) {
        get().notify({ severity: 'info', sticky: true, messageKey: 'notifications.ifc2x3PlanningOnly' });
      }

      const activeIndex = isMultiDocumentImport(parsed) ? parsed.activeDocumentIndex : 0;
      const activeId = openedDocumentIds[activeIndex];
      if (activeId && activeId !== get().activeDocumentId) get().switchDocument(activeId);
      return {
        documentIds: openedDocumentIds,
        activeDocumentId: get().activeDocumentId,
        reusedActiveTab,
        minuteModelConversions,
      };
    },

    openAsDocument: (parsed, source) => {
      const model = !isMultiDocumentImport(parsed) && parsed.ifcxModel;
      if (model && parsed.ifcxReferences) bindIfcxModel(parsed.ifcxReferences, source.ref, model);
      const target = model || source.saveTarget === false
        ? { filePath: null, fileHandle: null, siteFileId: null }
        : saveTargetFor(readFormatForFile(source.name, formatReadOptions()), source.ref, source.name);

      return get().applyOpenedImport(parsed, {
        filePath: target.filePath,
        fileHandle: target.fileHandle,
        siteFileId: target.siteFileId,
        siteFileVersion: target.siteFileId ? source.siteFileVersion ?? null : null,
        recompute: true,
        fit: true,
        linkedOpen: true,
      });
    },

    openFile: async (labels) => {
      if (siteQuestionOpen()) return;
      let opened: OpenedFile | null;
      let readOptions: FormatReadOptions = {};
      const found: { lookup: OpenLookup | null } = { lookup: null };
      try {
        if (siteStorageAvailable()) {
          const extensions = [...new Set(openDialogFilters(formatReadOptions()).flatMap((filter) => filter.extensions))];
          const choice = await askSiteOpen({ extensions });
          if (!choice) return;
          if (choice.kind === 'site') {
            await openSiteChoice(choice, labels);
            return;
          }
        }
        readOptions = formatReadOptions();
        opened = await openFileDialog(openDialogFilters(readOptions), {
          binaryExtensions: binaryExtensions(readOptions),
          ...(readOptions.ifcBytes || readOptions.ifcx ? { beforeRead: (ref: Extract<FileRef, { kind: 'handle' }>) => {
            if (looksUpOpenTab(readOptions, ref.handle.name)) found.lookup = startOpenLookup(get(), ref);
          } } : {}),
        });
      } catch (err) {
        console.error('Failed to open file:', err);
        for (const notice of openFailureNotices(err)) get().notify(notice);
        return;
      }
      if (opened) await get().openOpenedFile(opened, labels, { lookup: found.lookup });
    },

    openOpenedFile: async (opened, labels, options) => {
      try {
        for (const notice of remnantNotices(opened.replaceRemnants ?? [])) get().notify(notice);
        const parsed = await parseOpenedFile({ name: opened.name, text: opened.content, bytes: opened.bytes }, labels, formatReadOptions());
        if (!isMultiDocumentImport(parsed) && parsed.ifcxRead && parsed.ifcxReferences?.modelSource) {
          const handles = get().getOpenDocumentPayloads().flatMap(({ payload }) => {
            const ref = ifcxModelSession(payload.ifcxReferences)?.ref;
            return ref?.kind === 'handle' ? [ref.handle] : [];
          });
          handles.push(...get().recentFiles.flatMap(entry => entry.ref.kind === 'handle' ? [entry.ref.handle] : []));
          await findIfcxModel(parsed.ifcxReferences, opened.ref, handles,
            path => readBytesFromRef({ kind: 'path', path }), await fileIdentityFs());
        }
        if (options?.waitWhile) {
          while (options.waitWhile()) await new Promise((resolve) => setTimeout(resolve, OPEN_WAIT_POLL_MS));
        }
        // In dezelfde synchrone stap: staat dit bestand nu al in een tabblad, dan dat tabblad (een startbestand, #1091).
        const oneTab = oneTabPerFile(get().ui.featureFlags, parsed);
        const read = oneTab && opened.ref ? readVersionOf(opened.ref, parsed) : null;
        if (options?.existingDocument) {
          const launched = options.existingDocument();
          if (launched !== null) {
            switchToOpenDocument(get(), launchTabFor(get(), launched, read));
            return;
          }
        } else if (oneTab && opened.ref && readFormatForFile(opened.name).canBeSaveTarget) {
          const existing = openTabFor(get(), opened.ref, options?.lookup ?? null, read);
          if (existing !== null) {
            switchToOpenDocument(get(), existing);
            await pushRecent(opened.ref, opened.name);
            return;
          }
        }
        if (options?.stale?.()) return;

        get().openAsDocument(parsed, { name: opened.name, ref: opened.ref });
        offerFormatNotice(opened.name, opened.content);

        await pushRecent(opened.ref, opened.name);
      } catch (err) {
        console.error('Failed to open file:', err);
        get().notify(importFailureNotice(err, saveErrorDetail(err)));
      }
    },

    saveFile: async () => { await saveActiveDocument(); },
    saveFileForDocument: (documentId) => saveActiveDocument(documentId),

    saveFileAs: async () => {
      if (siteQuestionOpen()) return;
      await saveActiveDocumentAs();
    },

    exportAs: async (format: ExportFormat, options?: ExportOptions): Promise<ExportResult> => {
      if (format === 'ifc' && refuseForeignDocumentWrite()) return { ok: true, warnings: [], cancelled: true };
      if (get().scheduleStale) get().runCPM();
      const cpmFailure = get().cpmResult;
      if (cpmFailure?.error) return { ok: false, error: cpmFailure.error, errorInfo: cpmFailure.errorInfo };

      const state = get();
      const withoutModel = format === 'ifc' && options?.withoutBuildingModel === true;
      const planOnly = withoutModel ? await askPlanOnlyExport(state, 'export') : undefined;
      if (planOnly === null) return { ok: true, warnings: [], cancelled: true };
      const warnings = detectXerExportLoss(format, {
        sourceArchive: state.xerSourceArchive,
        importMetadata: state.xerImportMetadata,
        project: state.project,
        tasks: state.tasks,
        sequences: state.sequences,
        assignments: state.assignments,
        activityCodeTypes: state.activityCodeTypes,
        customFieldDefs: state.customFieldDefs,
        baselines: state.baselines,
        activeBaselineId: state.activeBaselineId,
      });

      let payload: string | Uint8Array;
      let preparedExport: PreparedIfcWrite | undefined;
      let ext: string;
      let p6Truncated = 0;
      let xerLoss: readonly XerWriteLoss[] | null = null;
      let invalidXmlChars = 0;
      let filters: { name: string; extensions: string[] }[];
      let mime: string | undefined;
      let nameOverride: string | undefined;
      let exportedLiteral: readonly string[] = [];

      switch (format) {
        case 'progress-xlsx': {
          const [{ default: i18n }, { buildProgressHeaderNotes, buildProgressSummaryNote, buildProgressXlsxValidationText }, { writeProgressSheetXLSX }] = await Promise.all([
            import('@/i18n/config'),
            import('@/i18n/progressHeaderNotes'),
            import('@/services/xlsx/writeProgressXlsx'),
          ]);
          const menuT: ImportLabelT = (key) => i18n.t(key, { ns: 'menu' });
          payload = await writeProgressSheetXLSX([...flattenOrder(state.tasks)], {
            headerNotes: buildProgressHeaderNotes(menuT),
            summaryNote: buildProgressSummaryNote(menuT),
            sheetName: menuT('export.progressXlsxSheetName'),
            validation: buildProgressXlsxValidationText(menuT),
          }, { exportedAt: new Date().toISOString() });
          ext = 'xlsx';
          filters = [{ name: 'Excel Workbook', extensions: ['xlsx'] }];
          mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
          nameOverride = `${suggestedFileBase(state)}-${exportFileSuffix('progress')}.${ext}`;
          break;
        }
        case 'csv': {
          const hourSuffix = i18next.isInitialized
            ? i18next.t('duration.suffixHour', { ns: 'common' })
            : undefined;
          payload = writeCSV(
            state.project, state.calendar, state.tasks,
            state.sequences, state.resources, state.assignments, state.customTaskTypes,
            unrecordedExportGate(state.recordedDates, state.datesAsRecorded),
            parseableHourSuffix(hourSuffix),
          );
          ext = 'csv';
          filters = [{ name: 'CSV Files', extensions: ['csv'] }];
          break;
        }
        case 'mspdi':
          {
            const written = writeMSPDIWithReport(
              state.project, state.calendar, state.tasks,
              state.sequences, state.resources, state.assignments, state.calendars,
              state.baselines, state.activeBaselineId, state.customTaskTypes,
            );
            payload = written.xml;
            invalidXmlChars = written.invalidXmlChars;
          }
          ext = 'xml';
          filters = [{ name: 'XML Files', extensions: ['xml'] }];
          break;
        case 'p6':
          {
            const written = writeP6XMLWithReport(
              state.project, state.calendar, state.tasks,
              state.sequences, state.resources, state.assignments, state.calendars, state.customTaskTypes,
              documentProjectCode(state.project, state.xerImportMetadata),
            );
            payload = written.xml;
            p6Truncated = written.truncated;
            invalidXmlChars = written.invalidXmlChars;
          }
          ext = 'xml';
          filters = [{ name: 'XML Files', extensions: ['xml'] }];
          break;
        case 'xer': {
          const resourceCodes = new Map<string, string>();
          for (const source of state.xerSourceArchive?.readModel.resourceCatalog.rows.resources ?? []) {
            const code = source.rawRow?.cells.rsrc_short_name?.trim();
            if (code) resourceCodes.set(source.internalId, code);
          }
          const written = await writeXerExport({
            project: state.project, calendar: state.calendar, calendars: state.calendars,
            tasks: state.tasks, sequences: state.sequences, resources: state.resources, assignments: state.assignments,
            baselineCount: state.baselines.length,
            projectCode: documentProjectCode(state.project, state.xerImportMetadata),
            resourceCodes,
          });
          payload = written.bytes;
          xerLoss = written.loss;
          ext = 'xer';
          filters = [{ name: 'Primavera XER', extensions: ['xer'] }];
          break;
        }
        case 'ifc':
        default:
          {
            const written = await prepareAppIfcWrite(state, buildExportIFCInput(state, withoutModel ? 'planOnly' : 'merge'), planOnly);
            if (!written) return { ok: true, warnings: [], cancelled: true };
            preparedExport = written.prepared;
            payload = written.prepared ? written.prepared.bytes : writerData(written);
            exportedLiteral = written.literalCalendarIds;
          }
          ext = 'ifc';
          filters = [{ name: 'IFC Files', extensions: ['ifc'] }];
          break;
      }

      const defaultName = nameOverride ?? `${suggestedFileBase(state)}.${ext}`;
      // Het voortgangsblad opent waar mogelijk meteen in de downloadmap.
      // Fixronde 1 (BLOKKEERT 2): elk formaat weigert het bronbestand van een document met een vreemd deel. Een
      // IFC-export wacht op de schrijflock (hieronder): na de kiezer ook kijken of het document nog gelijk is, en
      // (knownbug 1896) vlak vóór de plaatsing (`exportTargetChecks`).
      const refuseDownload = ext === 'ifc' ? () => refuseExportBeforePicker(state) : null;
      const dialogOpts = () => {
        const { refuseTarget, refuseBeforePlace } = ext === 'ifc'
          ? exportTargetChecks(state) : { refuseTarget: foreignTargetCheck(state.activeDocumentId), refuseBeforePlace: null };
        return format === 'progress-xlsx'
          ? { preferDownloads: true, mime, refuseTarget, refuseDownload }
          : { refuseTarget, refuseDownload, refuseBeforePlace };
      };
      const writeAndRecord = async () => {
        if (ext === 'ifc' && refuseExportBeforePicker(state)) return null;
        let written: SaveOutcome | null;
        try {
          written = !preparedExport ? await saveDataDialog(defaultName, payload, filters, dialogOpts())
            : isTauri() ? await exportOnDesktop(state, defaultName, filters, preparedExport)
              : await saveNewBytesDialog(defaultName, preparedExport.bytes, filters, dialogOpts());
        } catch (error) {
          if (!preparedExport) throw error;
          get().notify(exportNewTargetWriteNotice(error)
            ?? refusalNotice({ messageKey: 'notifications.saveFailed', dedupeKey: 'ifc-export-write-failed' }));
          return null;
        }
        if (written) await recordOwnFileExport(state, written, preparedExport || planOnly ? [] : exportedLiteral, payload);
        if (written) notifyForeignChangesWritten(get().notify, preparedExport, () => written.ref?.kind === 'path' ? written.ref.path : written.name, written.viaDownload === true);
        if (written && ext === 'ifc' && exportContentReplaced(state)) return null;
        return written;
      };
      // Review #872 ronde 4 (Terra): een IFC-export kan het eigen bestand schrijven. Schrijven en vastleggen staan dan
      // onder dezelfde lock als Opslaan als; anders schreef AutoSave er tussendoor de ankertekst en markeerde hij het
      // document als opgeslagen (knownbug 1026). Elk ander formaat loopt door dezelfde rij (review ronde 6 van #1116):
      // CSV, MSPDI, P6 en XER opent de app ook, en een startbestand dat tijdens de export gelezen wordt, herkent een
      // nieuwere versie alleen aan een beurt in die rij; afsluiten en de updater wachten ook alleen op die rij.
      // In de laatste fase van afsluiten of van de updater (fixronde 1) schrijft een export niets, net als na annuleren.
      const outcome = await runProjectFileWrite(writeAndRecord, () => null);
      if (!outcome) return { ok: true, warnings: [], cancelled: true };
      if (exportGoesToRecents(format)) await pushRecent(outcome.ref, outcome.name);
      const buildingModel = format !== 'ifc' && ifcForeignContentEnabled(state.ui.featureFlags) && hasBuildingModel(state.ifcSource);
      const notices: (NotifyInput | null)[] = [downloadNotice(outcome)];
      try {
        const lossFormat = format === 'mspdi' ? 'MSPDI' : format.toUpperCase();
        const categories = warnings.flatMap(warning => warning.categories);
        const lossNotice = xerLoss ? exportXerLossNotice(xerLoss, categories)
          : format === 'p6' ? exportP6XmlLossNotice({
            project: state.project, calendars: [state.calendar, ...state.calendars.filter(cal => cal.id !== state.calendar.id)], tasks: state.tasks,
            sequences: state.sequences, resources: state.resources, assignments: state.assignments,
            baselineCount: state.baselines.length,
          }, categories) : null;
        if (xerLoss || format === 'p6') {
          notices.push(lossNotice);
        } else if (warnings.some(warning => warning.code === 'XER_ONLY_DATA_NOT_EXPRESSIBLE')) {
          notices.push({
            severity: 'info',
            messageKey: 'notifications.xerExportLoss',
            params: { format: lossFormat },
            dedupeKey: `xer-export-loss:${state.activeDocumentId}:${format}`,
            helpArticleId: XER_IMPORT_HELP_ARTICLE_ID,
          });
        } else if (warnings.some(warning => warning.code === 'EXPORT_DATA_NOT_EXPRESSIBLE')) {
          notices.push({
            severity: 'info',
            messageKey: 'notifications.exportDataLoss',
            params: { format: lossFormat },
            dedupeKey: `export-data-loss:${state.activeDocumentId}:${format}`,
            helpArticleId: EXPORT_LOSS_HELP_ARTICLE_ID,
          });
        }
        notices.push(exportSplitsLostNotice(format, state.tasks));
        notices.push(exportModelReferencesLostNotice(format, state));
        notices.push(exportCostResourcesLostNotice(format, state.resources));
        notices.push(exportP6TruncatedNotice(format, p6Truncated));
        notices.push(exportInvalidXmlCharsNotice(format, invalidXmlChars));
        notices.push(exportCriticalHoursLostNotice(format, state.project));
        if (!lossNotice?.detailLines?.some(line => line.messageKey === 'notifications.exportXerLossItem.schedulingRules')) {
          notices.push(exportProfileNotice(format, state.project.schedulingProfile, name => (
            i18next.isInitialized ? i18next.t('profiles.modified', { ns: 'common', name }) : name)));
        }
      } finally {
        for (const notice of withPlanOnlyExportSentence(format, buildingModel, notices)) get().notify(notice);
      }
      return { ok: true, warnings };
    },

    settleFingerprintAfterExport: (documentId, written) => {
      if (!ifcForeignContentEnabled(get().ui.featureFlags)) return undefined;
      const documentFields = (s: AppState) => s.activeDocumentId === documentId ? s
        : s.documents.find(document => document.id === documentId)?.payload;
      const content = documentContentOf(get(), documentId);
      const current = documentFields(get());
      const ref = current?.knownTargetFingerprint ? saveTargetRef(current) : null;
      if (!content || !ref || ref.kind === 'site') return undefined;
      const own = ref;
      const bytes = typeof written === 'string' ? new TextEncoder().encode(written) : written;
      return (async () => {
        if (await sourceTargetContent(own, bytes) !== 'same') return;
        const sha256 = await precomputeSha256(bytes);
        set((s) => {
          const target = documentFields(s);
          const now = target ? saveTargetRef(target) : null;
          if (!target || !now || !sameFileRef(now, own) || !sameDocumentContent(s, content)) return;
          target.knownTargetFingerprint = { sha256, byteLength: bytes.byteLength, origin: 'written', ...bomMark(bytes) };
          clearChangedOnDisk(s, documentId);
        });
      })();
    },

    forgetKnownTargetFingerprint: (documentId) => {
      set((state) => {
        if (state.activeDocumentId === documentId) {
          state.knownTargetFingerprint = null;
          return;
        }
        const entry = state.documents.find(document => document.id === documentId);
        if (entry?.payload) entry.payload.knownTargetFingerprint = null;
      });
    },

    recordLiteralCalendarsWritten: (documentId, ids) => {
      set((state) => {
        if (state.activeDocumentId === documentId) {
          state.ifcLiteralCalendarIds = mergeLiteralCalendarIds(state.ifcLiteralCalendarIds, ids);
          return;
        }
        const entry = state.documents.find(document => document.id === documentId);
        if (entry?.payload) entry.payload.ifcLiteralCalendarIds = mergeLiteralCalendarIds(entry.payload.ifcLiteralCalendarIds, ids);
      });
    },

    exportProjectWithPool: async (): Promise<ExportResult> => {
      if (refuseForeignDocumentWrite()) return { ok: true, warnings: [], cancelled: true };
      if (get().scheduleStale) get().runCPM();
      const cpmFailure = get().cpmResult;
      if (cpmFailure?.error) return { ok: false, error: cpmFailure.error, errorInfo: cpmFailure.errorInfo };

      const state = get();
      const planOnly = await askPlanOnlyExport(state, 'exportWithPool');
      if (planOnly === null) return { ok: true, warnings: [], cancelled: true };
      const project = await prepareAppIfcWrite(state, buildExportIFCInput(state, 'planOnly'), planOnly);
      if (!project || project.prepared) return { ok: true, warnings: [], cancelled: true };
      const projectData = writerData(project);
      const base = suggestedFileBase(state);
      const { refuseTarget, refuseBeforePlace } = exportTargetChecks(state);
      // Review #872 ronde 4 (Terra): schrijven en vastleggen onder dezelfde lock als Opslaan als (zie `exportAs`); ronde 5:
      // direct vóór de write kijken of het document nog gelijk is (`refuseExportBeforePicker`).
      const outcome = await runProjectFileWrite(async () => {
        if (refuseExportBeforePicker(state)) return null;
        const written = await saveDataDialog(`${base}.ifc`, projectData, IFC_FILE_FILTERS,
          { refuseTarget, refuseDownload: () => refuseExportBeforePicker(state), refuseBeforePlace });
        if (written) await recordOwnFileExport(state, written, planOnly ? [] : project.literalCalendarIds, projectData);
        if (written && exportContentReplaced(state)) return null;
        return written;
      }, () => null);
      if (!outcome) return { ok: true, warnings: [], cancelled: true };
      await pushRecent(outcome.ref, outcome.name);
      noticeIfDownloaded(outcome);
      const referencesLost = exportModelReferencesLostNotice('ifc', state);
      if (referencesLost) get().notify(referencesLost);
      const companyId = state.project.companyId;
      if (!companyId) return { ok: true, warnings: [] };
      const poolContent = state.exportPoolIFC(companyId);
      if (!poolContent) return { ok: true, warnings: [] };
      const poolOutcome = await saveLibraryFile(state.activeDocumentId, `${base}-${exportFileSuffix('library')}.ifc`, poolContent);
      if (!poolOutcome) return { ok: true, warnings: [], cancelled: true };
      noticeIfDownloaded(poolOutcome);
      return { ok: true, warnings: [] };
    },

    foreignTargetCheck,

    exportLibrary: async (companyId) => {
      const company = get().companies.find(c => c.id === companyId);
      const content = get().exportPoolIFC(companyId);
      if (!company || !content) return;
      noticeIfDownloaded(await saveLibraryFile(get().activeDocumentId, `bibliotheek-${company.name}.ifc`, content));
    },

    recentFiles: [],
    recentFilesLoaded: false,

    hydrateRecentFiles: async () => {
      try {
        const list = await loadRecents();
        set((s) => { s.recentFiles = list; });
      } finally {
        set((s) => { s.recentFilesLoaded = true; });
      }
    },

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
      const src = await readPreferringOpen({ kind: 'path', filePath }, labels, () => get().parseExternalSource(filePath, labels));
      if (!src) return null;
      if (get().activeDocumentId !== targetDocumentId) return { refreshed: 0, missing: 0 };
      const result = refreshExternalAnchors(get().tasks, src);
      if (result.changed) applyRefreshedTasks(targetDocumentId, result.tasks);
      const key = normalizeExternalSourcePath(filePath);
      if (key !== null) dropSourceUpdates(targetDocumentId, new Set([key]));
      announceUnsavedOpenSources(targetDocumentId, [{ kind: 'path', filePath }]);
      return { refreshed: result.refreshed, missing: result.missing };
    },

    refreshExternalProjectAnchors: async (taskId, linkId, labels) => {
      if (isTauri() || siteStorageAvailable()) return null;
      const { activeDocumentId: documentId, tasks: tasksAtStart } = get();
      const findLink = (tasks: Task[]) => tasks.find(task => task.id === taskId)?.externalLinks?.find(link => link.id === linkId);
      const selected = findLink(tasksAtStart);
      const locator = selected ? externalSourceLocatorOf(selected.sourceRef) : null;
      if (locator?.kind !== 'project') return null;
      const { projectId } = locator;
      const key = externalSourceKey(locator)!;
      const generation = sourceGeneration(documentId, key);
      const src = await readPreferringOpen(locator, labels,
        () => get().parseExternalProjectSource(projectId, { prompt: true }, labels));
      if (!src || src.projectId !== projectId || src.filePath || src.siteFileId) return null;
      const current = get();
      if (current.activeDocumentId !== documentId || findLink(current.tasks) !== selected
        || sourceGeneration(documentId, key) !== generation) return null;
      const scope = externalSourceScopeOf(locator);
      if (current.tasks !== tasksAtStart) {
        const linksAtStart = new Set(tasksAtStart.flatMap(task => task.externalLinks ?? []));
        if (current.tasks.some(task => task.externalLinks?.some(link =>
          !linksAtStart.has(link) && linkMatchesSource(link, src, scope)))) return null;
      }
      const result = refreshExternalAnchors(current.tasks, src, scope);
      if (result.changed) applyRefreshedTasks(documentId, result.tasks);
      dropSourceUpdates(documentId, new Set([key]));
      announceUnsavedOpenSources(documentId, [locator]);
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
      let picked;
      try {
        picked = await pickFilesWeb(SOURCE_FILE_FILTERS, true);
      } catch (err) {
        console.error('refreshExternalAnchorsFromChosenFiles:', err);
        return null;
      }
      if (!picked) return null;
      const projectIds = new Set<string>();
      for (const task of get().tasks) {
        for (const link of task.externalLinks ?? []) {
          const locator = externalSourceLocatorOf(link.sourceRef);
          if (locator?.kind === 'project') projectIds.add(locator.projectId);
        }
      }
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
      const { tasks, refreshed, missing, changed } = refreshFromSources(get().tasks, sourceDocs);
      if (changed) applyRefreshedTasks(targetDocumentId, tasks);
      dropSourceUpdates(targetDocumentId, new Set(readProjectIds.map(projectId => externalSourceKey({ kind: 'project', projectId })!)));
      announceUnsavedOpenSources(targetDocumentId, sourceDocs.map(source => ({ kind: 'project', projectId: source.projectId })));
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

      const result = refreshFromSources(get().tasks, sourceDocs, readPaths);
      const { tasks, refreshed, changed: anyChanged } = result;
      const missing = unusablePathCount + result.missing;

      if (anyChanged) applyRefreshedTasks(targetDocumentId, tasks);
      dropSourceUpdates(targetDocumentId, readKeys);
      announceUnsavedOpenSources(targetDocumentId, readSources);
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

    openRecentFile: async (id: string, labels) => {
      const entry = get().recentFiles.find((e) => e.id === id);
      if (!entry) return;
      if (entry.ref.kind === 'site') {
        await openRecentSiteFile(entry, labels);
        return;
      }
      try {
        const readOptions = formatReadOptions();
        const lookup = entry.ref.kind === 'handle' && looksUpOpenTab(readOptions, entry.name)
          ? startOpenLookup(get(), entry.ref) : null;
        const opened = await readLocalRef(entry.ref, entry.name, readOptions);
        if (!opened) return;
        await get().openOpenedFile(opened, labels, { lookup });
      } catch (err) {
        console.error('Failed to open recent file:', err);
        for (const notice of openFailureNotices(err)) get().notify(notice);
      }
    },

    markChangedOnDisk: (documentId) => {
      set((s) => { markChangedOnDiskIn(s, documentId); });
    },

    forgetChangedOnDisk: (documentId) => {
      set((s) => { clearChangedOnDisk(s, documentId); });
    },

    openFromSite: async (id, labels) => {
      try {
        await openSiteChoice({ kind: 'site', id }, labels);
        return true;
      } catch (err) {
        console.error('Openen van de site mislukt:', err);
        get().notify(importFailureNotice(err, siteErrorMessage(err)));
        return false;
      }
    },

    openExampleFromString: async (content: string, name: string, labels) => {
      try {
        const parsed = await readIfcFromText(content, labels, formatReadOptions());

        if (!isActivePristine(get())) get().newDocument();

        get().applyLoadedProject(parsed, {
          filePath: null,
          fileHandle: null,
          siteFileId: null,
          recompute: true,
          fit: true,
        });
        const archiveNotice = withOpenNoticeSticky(withXerArchiveIssueNotice(undefined, [parsed.xerArchiveIssue]));
        if (archiveNotice) get().notify(archiveNotice);
        return true;
      } catch (err) {
        console.error(`Failed to open example "${name}":`, err);
        get().notify({ severity: 'error', messageKey: 'notifications.openFailed', detail: saveErrorDetail(err) });
        return false;
      }
    },
  };
  return {
    ...slice,
    exportAs: (format, options) => format === 'ifc'
      ? withIfcExportPriority(() => slice.exportAs(format, options)) : slice.exportAs(format, options),
    exportProjectWithPool: () => withIfcExportPriority(slice.exportProjectWithPool),
  };
};
