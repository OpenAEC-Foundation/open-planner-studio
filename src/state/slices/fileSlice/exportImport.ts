import { bindIfcxModel, findIfcxModel, ifcxModelSession } from '@/services/ifc/ifcxModelSession';
import { ifcAssignmentWindowsNotice } from '@/state/ifcImportNotice';
import { selectCsvColumns } from '../../csvColumnQuestion';
import { MSPDI_TEXT_LIMIT } from '@/services/msproject/mspdiTextFields';
import { writeCSV } from '@/services/csv/csvWriter';
import { CsvDateImportError } from '@/services/csv/csvReader';
import { flattenOrder, inferWbsAutoNumberOnOpen } from '@/utils/wbs';
import { writeMSPDIWithReport } from '@/services/msproject/mspdiWriter';
import { mspdiDropsHourThreshold } from '@/services/msproject/mspdiCriticalSlackLimit';
import { writeP6XMLWithReport } from '@/services/p6/p6xmlWriter';
import type { XerWriteLoss } from '@/services/xerWriteTypes';
import { exportXerLossNotice } from '@/state/xerExportNotice';
import { exportProfileNotice } from '@/state/exportProfileAdvice';
import { bundleExportNotices } from '@/state/exportNoticeBundle';
import { exportP6XmlLossNotice } from '@/state/p6XmlExportNotice';
import { countSplitTasksWithoutContour } from '@/services/contourIo';
import {
  fileIdentityFs, openFileDialog, readBytesFromRef, readFromRef, readOpenedPath, saveDataDialog, saveFileDialog, saveNewBytesDialog, saveTargetRef,
  stampOpenedReadLater,
  type FileData, type FileFilter, type FileRef, type OpenedFile, type SaveOutcome, type SaveTargetCheck,
} from '@/services/fileAccess';
import { ReadAfterSettleError } from '@/services/fileAccess/tauriBackend';
import { fingerprintOfRead, plainTargetAt, plainTargetRead, unlessOpenedSince, type StampOut } from '@/services/fileAccess/fileStamps';
import { isSiteNotFound, siteErrorMessage, siteStorageAvailable } from '@/services/fileAccess/siteHost';
import { openSiteFile } from '@/services/fileAccess/siteBackend';
import { askSiteOpen, type SiteOpenChoice } from '@/services/fileAccess/siteDialogs';
import { withXerArchiveIssueNotice } from '@/state/xerArchiveIssueNotice';
import { P6XmlImportError } from '@/services/p6/p6xmlErrors';
import { withOpenNoticeSticky } from '@/state/openNoticeSticky';
import { clearRefusals, refusalNotice } from '@/state/refusalNotice';
import {
  EXPORT_LOSS_HELP_ARTICLE_ID, P6XML_IMPORT_HELP_ARTICLE_ID, RECORDED_DATES_HELP_ARTICLE_ID, XER_IMPORT_HELP_ARTICLE_ID,
} from '@/state/helpArticles';
import { formatNoticeToShow } from '@/services/formatNotice';
import {
  binaryExtensions, importErrorMessageKey, openDialogFilters, parseOpenedFile, readFormatForFile, readIfcFromText, readsAsBytes, saveTargetFor,
  writeXerExport, type ExportFormat, type FormatReadOptions,
} from '@/services/formatRegistry';
import { ifcForeignContentEnabled } from '@/utils/featureFlags';
import { exportReplaceFailedNotice, exportReplaceNotices, remnantNotices } from '../../ownFileReplace';
import {
  IFC_EXPORT_CHANGED_WHILE_WAITING_NOTICE, exportNewTargetWriteNotice, exportTargetPermission, ifcFullWriteBlocked, ifcWriteBlockedNotice,
} from '../../ifcForeignGuard';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { askPlanOnly, type PlanOnlyConfirmation } from '@/services/ifc/planOnlyQuestion';
import { foreignSourceMarkFor, foreignSourceMarkFromRecord } from '@/services/ifc/foreign/foreignSourceMark';
import { hasBuildingModel, hasForeignContent, type PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import {
  liveSnapshotOf, noticeSignature, onOpenedTarget, openedDocument, openedFor, plainStepRead, rebaseCopiedTitle, rememberOpened, reopenedAsleep,
  rereadKeepingLive,
  scanCarried, setSourceScan, SourceScan, settledSourceFields, settledUnchanged, sourceScanOf, untouchedSinceOpen, userDataSnapshots, userLineage, withOpeningNotices,
} from '../../documentSource';
import { whenIdle } from '@/services/ifc/saveWorker/ifcSaveWorker';
import { castDraft } from 'immer';
import { notifyForeignChangesWritten } from '../../foreignChangesWrittenNotice';
import { minuteModelTransition, minuteModelNotice, recordMinuteModelTransition, type MinuteModelTransition } from '../../minuteModelTransition';
import { claimTaskTypesNotice, notifyTaskTypesUnlocked, notifyTaskTypesUnlockedClaimed, TASK_TYPES_DETAIL_LINE } from '../../taskTypesNotice';
import { taskTypesNeedNotice } from '../../taskTypesVisibility';
import { ifcObjectSeed, noticedUnreadableJson } from '@/services/ifc/ifcWriter';
import { exportHitsOwnFile, mergeLiteralCalendarIds } from '../../savedLiteralCalendars';
import { setPendingFormatNotice } from '../../uiFields';
import { applyActivationResults } from '../../documentActivation';
import { primeSupersededJson } from '../../supersededJson';
import { bomMark, computeForDocument, encodedOnce, planOnlyQuestionApplies } from '../../prepareIfcOutput';
import { refreshProjectCalendarCache } from '../../syncProjectCalendar';
import { stripLibraryOrigins } from '@/services/library/libraryOps';
import { isMultiDocumentImport, type IfcSourceSettlement, type ImportLabels, type ImportResult, type ReadImportResult } from '@/services/importTypes';
import { ensureUniqueImportIds } from '@/services/importNormalize';
import { capturePayload, hydratePayload, isFreshImportOrigin, payloadFromImport, type DocumentPayload, type TargetFingerprint } from '../../documentContract';
import { createSnapshot, snapshotOfPayload, type Snapshot } from '../../snapshot';
import { canUndoScheduleShift, rebasedScheduleShift, rebaseScheduleShift } from '../../scheduleShift';
import { resourceLoadInputsEqual, resourceLoadOf } from '../../resourceLoadReuse';
import { copyTitle, openProjectNames } from '../../copyTitle';
import { applyRecordedDatesOnLoad, conversionRecordedDates, materializeLibraryBoundary, prepareLoadedPayload } from '../../documentActivation';
import { notifyCalendarLibrarySettle } from '../../calendarTasks';
import { unrecordedExportGate } from '../../recordedDatesSelectors';
import { buildExportIFCInput, buildWriteIFCInput, sameIFCSource } from '../../ifcSaveInput';
import { documentProjectCode } from '@/utils/documentProjectCode';
import { expandSummaryRelations } from '@/engine/scheduler/expandSummaryRelations';
import { detectXerExportLoss, type XerExportLossWarning } from '@/services/xerExportLoss';
import { claimProjectFileWrite, runProjectFileWrite, whenProjectFilePlacementSettled } from '@/services/fileAccess/writeCoordinator';
import { replaceDocumentContent, sameDocumentContent } from '../../documentSaveState';
import {
  autoSaveVersion, documentReadOptions, trackOpen, launchTabFor, oneTabPerFile, openTabFor, readVersionOf, hashedForTabs, switchToOpenDocument, type OpenLookup,
} from '../../openDocumentFor';
import type { ImportLabelT } from '@/i18n/importLabels';
import { parseableHourSuffix } from '@/utils/durationFormat';
import i18next from 'i18next';
import { exportFileSuffix } from '@/i18n/exportFileSuffix';
import { invalidateDocumentRedo, reconcileOpeningHistory, removeSessionHistoryForDocumentFromState, reserveHistorySequence } from '../../sessionHistory';
import { rereadRebase } from '../../openingReread';
import { scheduleFailedNotice } from '../../scheduleErrorNotice';
import { IFC_FILE_FILTERS, ifcxImportNotice, isIfcxName } from '../../ifcxGuard';
import { loadRecents, removeRecent, type RecentEntry } from '@/services/fileAccess/recentFiles';
import { HOST_EVENTS, type HostEventName } from '@/services/extensionEvents';
import { largeForeignSourceNotice, withLargeForeignOpenNotice } from '@/state/largeForeignOpenNotice';
import { withSchedulingProfileNotice } from '../../schedulingProfileNotice';
import { msProjectImportNotice } from '../../msProjectImportNotice';
import { isTauri } from '@/utils/platform';
import { nextFrame } from '@/utils/nextFrame';
import type { Task } from '@/types/task';
import type { Resource } from '@/types/resource';
import type { Project } from '@/types/project';
import type { ScheduleErrorInfo } from '@/engine/scheduler/CPMSolver';
import type { NotifyInput, NotificationDetailLine } from '../types';
import type { AppState } from '../../appStore';
import { runInScratchDocument } from '../../runtime/scratchDocument';
import { suggestedFileBase, type FileSliceShared } from './shared';
import type { FileSlice } from './index';

import { isActivePristine } from '../../activePlaceholder';
export { isActivePristine };

export const OPEN_WAIT_POLL_MS = 200;

type Reread = 'applied' | 'conflict' | 'failed';
const settling = new WeakMap<SourceScan, Promise<void>>();

export function saveErrorDetail(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  return String(err);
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
  const assignmentWindowsNotice = ifcAssignmentWindowsNotice(err);
  if (assignmentWindowsNotice) return assignmentWindowsNotice;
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

export function unreadableJsonNotice(results: readonly ImportResult[]): NotifyInput | undefined {
  const items = results.flatMap(result => noticedUnreadableJson(result.ifcUnreadableJson)).map(entry => entry.label);
  if (items.length === 0) return undefined;
  return { severity: 'info', sticky: true, messageKey: 'notifications.ifcUnreadableJson', params: { count: items.length, items: items.join('; ') } };
}

export function textReadingsNotice(results: readonly ImportResult[]): NotifyInput | undefined {
  const items = results.flatMap(result => result.ifcTextReadings ?? []);
  if (items.length === 0) return undefined;
  return {
    severity: 'info', sticky: true, messageKey: 'notifications.ifcTextReadings', params: { count: items.length },
    detailLines: items.map(({ record, field, standard, literal, boundary }) => ({
      messageKey: boundary ? 'notifications.ifcTextReadingBoundaryLine' as const : 'notifications.ifcTextReadingLine' as const,
      params: { record, field, standard, literal },
    })),
  };
}

export function workingExceptionRepairNotice(results: readonly ImportResult[]): NotifyInput | undefined {
  const repairs = results.flatMap(result => result.ifcWorkingExceptionRepairs ?? []);
  const items = repairs.flatMap(({ calendar, exceptions }) => exceptions.map(name => `${name} (${calendar})`));
  const calendars = repairs.filter(({ exceptions }) => exceptions.length === 0).map(({ calendar }) => calendar);
  const none = { messageKey: 'notifications.ifcWorkingExceptionsRepairedNone' as const, params: { count: calendars.length, calendars: calendars.join('; ') } };
  if (items.length === 0) return calendars.length === 0 ? undefined : { severity: 'info', sticky: true, ...none };
  return {
    severity: 'info', sticky: true, messageKey: 'notifications.ifcWorkingExceptionsRepaired',
    params: { count: items.length, items: items.join('; ') },
    ...(calendars.length > 0 ? { detailLines: [none] } : {}),
  };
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

export function exportGoesToRecents(format: ExportFormat): boolean {
  return format !== 'progress-xlsx';
}

export function exportSplitsLostNotice(format: ExportFormat, tasks: readonly Task[]): NotifyInput | null {
  if (format !== 'mspdi' && format !== 'p6') return null;
  const count = countSplitTasksWithoutContour(tasks);
  return count > 0 ? { severity: 'info', messageKey: 'notifications.exportSplitsLost', params: { count } } : null;
}

export function exportModelReferencesLostNotice(format: ExportFormat, state: Pick<AppState, 'ifcxReferences'>): NotifyInput | null {
  if (format !== 'ifc' || !state.ifcxReferences) return null;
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

export type ExportResult =
  | { ok: true; warnings: readonly XerExportLossWarning[]; cancelled?: true }
  | { ok: false; error: string; errorInfo?: ScheduleErrorInfo };

export interface ExportOptions { readonly withoutBuildingModel?: boolean }

export interface ApplyLoadedProjectOpts {
  autoSaveRead?: TargetFingerprint;
  intent?: 'edit';
  filePath?: string | null;
  fileHandle?: FileSystemFileHandle | null;
  siteFileId?: string | null;
  siteFileVersion?: string | null;
  recompute?: boolean;
  fit?: boolean;
  linkedOpen?: boolean;
  fromSite?: boolean;
  viewStartDate?: string;
  deferTaskTypesNotice?: boolean;
  ifcRepairNotice?: NotifyInput | false;
}

export interface OpenedFileSource {
  autoSaveRead?: TargetFingerprint;
  name: string;
  ref: FileRef | null;
  siteFileVersion?: string | null;
  saveTarget?: false;
  fromSite?: boolean;
  ifcRepairNotice?: NotifyInput;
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
  fingerprintIfc?: boolean;
}

export type FileExportImport = Pick<FileSlice,
  'exportAs' | 'exportProjectWithPool' | 'exportLibrary' | 'hydrateRecentFiles' | 'openFile' | 'openOpenedFile' | 'openRecentFile' | 'openFromSite'
  | 'openExampleFromString' | 'applyLoadedProject' | 'applyProjectEdit' | 'applyOpenedImport' | 'openAsDocument' | 'ifcSourceOf'
> & {
  readonly recentFiles: RecentEntry[];
  readonly recentFilesLoaded: boolean;
  readonly withIfcExportPriority: (run: () => Promise<ExportResult>) => Promise<ExportResult>;
};

export function createFileExportImport(shared: FileSliceShared, subscribe: (listener: () => void) => () => void): FileExportImport {
  const {
    runtime, set, get, formatReadOptions, refuseForeignDocumentWrite, writerData, prepareAppIfcWrite, ifcxCopies, snapshotContent,
    foreignTargetCheck, pushRecent, noticeIfDownloaded, onOwnFile, saveSourceForDocument, siteQuestionOpen, placeOnDesktop,
  } = shared;


  const settledForExport = async (): Promise<boolean> => {
    if (await settledUnchanged(get, snapshotContent(get()))) return true;
    get().notify(IFC_EXPORT_CHANGED_WHILE_WAITING_NOTICE);
    return false;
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

  // In de ene schrijfrij, zoals elke schrijfactie naar een projectbestand (inclusief de kiezer, zoals `exportAs`): een
  // startbestand dat intussen gelezen werd, leest de app dan opnieuw (`projectFileWriteTurns`, review ronde 5 van #1116).
  const saveLibraryFile = (documentId: string, name: string, content: string) => runProjectFileWrite(async () => {
    const outcome = await saveFileDialog(name, content, IFC_FILE_FILTERS, { refuseTarget: foreignTargetCheck(null) });
    const settling = outcome ? settleAfterExport(documentId, outcome, content) : undefined;
    if (settling) await settling;
    return outcome;
  }, () => null);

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
  const ifcWrittenUnderIfcxName = (outcome: SaveOutcome): boolean => {
    if (outcome.ref?.kind !== 'handle' || !isIfcxName(outcome.name)) return false;
    get().notify({ severity: 'info', messageKey: 'ifcx.nameMismatchWritten', params: { file: outcome.name }, sticky: true });
    return true;
  };
  const exportTargetChecks = (snapshot: AppState) => {
    const foreignCheck = foreignTargetCheck(snapshot.activeDocumentId, { ownFileToSave: true });
    let inactiveAtTarget = false;
    const refuseTarget: SaveTargetCheck = async (target, emptiedByPicker) => {
      if ((await foreignCheck(target, emptiedByPicker)) || refuseChangedExport(snapshot)) return true;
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

  const openingScan = (options: FormatReadOptions) => {
    const scan = options.ifcBytes ? runtime.scanIfcForSave : undefined;
    if (!scan) return undefined;
    let release: (() => void) | undefined;
    let opened = false;
    options.scanIfcForSave = async bytes => {
      const receipt = await scan(bytes);
      if (!opened) release = receipt?.release;
      return receipt;
    };
    return () => {
      opened = true;
      release?.();
    };
  };

  const columnWait = (waitWhile?: () => boolean) => ({
    blocked: () => get().ui.pendingCsvColumns != null || !!waitWhile?.(),
    pollMs: OPEN_WAIT_POLL_MS,
  });

  const openSiteChoice = async (choice: Extract<SiteOpenChoice, { kind: 'site' }>, labels?: ImportLabels) => {
    const readOptions = formatReadOptions();
    const opened = await openSiteFile(choice.id, { binaryExtensions: binaryExtensions(readOptions), version: choice.version });
    const releaseScan = openingScan(readOptions);
    try {
      const document = await parseOpenedFile({ name: opened.name, text: opened.content, bytes: opened.bytes }, labels,
        { ...readOptions, deferForeignScan: true });
      const parsed = await selectCsvColumns(opened.name, document, columnWait());
      if (!parsed) return;
      const modelRef = !isMultiDocumentImport(parsed) && parsed.ifcxModel ? { kind: 'site' as const, id: choice.id } : null;
      const ifcRepairNotice = 'ifcPlanningRepairs' in parsed && parsed.ifcPlanningRepairs
        ? (await import('@/state/ifcPlanningRepairNotice')).ifcPlanningRepairNotice(parsed.ifcPlanningRepairs) : undefined;
      if (choice.version === undefined && opened.readOnly) {
        get().openAsDocument(parsed, { name: opened.name, ref: modelRef, fromSite: true, ...(ifcRepairNotice && { ifcRepairNotice }) });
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
        get().openAsDocument(parsed, { name: opened.name, ref: opened.ref, siteFileVersion: opened.version, ...(ifcRepairNotice && { ifcRepairNotice }) });
        offerFormatNotice(opened.name, opened.content);
        await pushRecent(opened.ref, opened.name);
        return;
      }
      get().openAsDocument(parsed, { name: siteVersionCopyName(opened.name, choice.version, choice.copyName), ref: modelRef, fromSite: true, ...(ifcRepairNotice && { ifcRepairNotice }) });
      offerFormatNotice(opened.name, opened.content);
    } finally {
      releaseScan?.();
    }
  };

  const notePlainRead = (bytes: Uint8Array) => {
    if (ifcForeignContentEnabled(get().ui.featureFlags)) plainTargetRead(bytes);
  };

  const openedFingerprint = (scan: SourceScan, sha256: string, plain: boolean): TargetFingerprint | null => {
    if (!scan.fingerprinted || !ifcForeignContentEnabled(get().ui.featureFlags)) return null;
    const bytes = scan.pending.bytes;
    return { sha256, byteLength: bytes.byteLength, ...bomMark(bytes), ...(plain ? { plainStep: true as const } : {}), origin: 'opened' };
  };

  const publishedHostData = (event: HostEventName, data: unknown, payload: DocumentPayload): unknown => {
    if (event === HOST_EVENTS.projectLoaded) {
      return { tasks: payload.tasks.length, sequences: payload.sequences.length, resources: payload.resources.length };
    }
    if (event === HOST_EVENTS.scheduleCalculated) {
      return {
        hasError: !!payload.cpmResult?.error,
        error: payload.cpmResult?.error ?? null,
        criticalTasks: payload.tasks.filter(task => task.time.isCritical).length,
      };
    }
    return data;
  };

  const rereadInto = (scan: SourceScan, result: ImportResult, documentId: string, notices: Map<string, NotifyInput>): Reread => {
    const carries = (state: AppState) => state.documents.some(document => document.id === documentId && document.sourceScan === scan);
    if (!carries(get())) return 'failed';
    if (documentId === get().activeDocumentId) runtime.finishPendingTextEdits();
    const app = get();
    const opened = openedFor(scan, documentId);
    if (!carries(app) || !opened || !onOpenedTarget(app, opened, documentId)) return 'failed';
    const active = documentId === app.activeDocumentId;
    const live = active ? capturePayload(app) : app.documents.find(document => document.id === documentId)?.payload;
    const liveSnapshot = liveSnapshotOf(app, documentId);
    if (!live || !liveSnapshot) return 'failed';
    const out = runInScratchDocument(live, into => scan.reopen(into, result), documentId, (s) => {
      s.ui.featureFlags = app.ui.featureFlags;
      s.companies = app.companies;
      s.pools = app.pools;
    });
    if (!out.ok) return 'failed';
    const opening = out.history.filter(event => event.state === 'applied').map(event => ({
      label: event.label, deltas: event.deltas.filter(delta => delta.kind === 'document-data' && delta.documentId === documentId),
    })).filter(event => event.deltas.length > 0);
    if (opening.length > 1) return 'failed';
    const fresh = opening[0] ?? null;
    const freshDelta = fresh?.deltas[0]?.kind === 'document-data' ? fresh.deltas[0] : null;
    const rereadSnapshot = snapshotOfPayload(out.payload);
    const rebase = rebaseCopiedTitle(
      rereadRebase({ raw: opened.raw, opened: opened.effective }, { raw: freshDelta?.before ?? rereadSnapshot, opened: rereadSnapshot }),
      opened.copiedTitle, title => copyTitle(title, openProjectNames(app, documentId)),
    );
    const lineage = userLineage(app, opened);
    const current = rebase(liveSnapshot, lineage.live);
    const rebased = new Map<Snapshot, Snapshot>();
    for (const snapshot of userDataSnapshots(app, documentId, opened)) {
      const next = rebase(snapshot, lineage.history);
      if (!next) return 'conflict';
      rebased.set(snapshot, next);
    }
    if (!current) return 'conflict';
    const shift = active && app.scheduleShift?.documentId === documentId && canUndoScheduleShift(app) ? app.scheduleShift : null;
    const filteredLoad = out.payload.resourceLoadResult;
    const rebaseLoad = (next: Snapshot) => (filteredLoad !== null && resourceLoadInputsEqual(out.payload, next) ? filteredLoad : resourceLoadOf(next));
    const shiftRebased = shift && rebasedScheduleShift(shift, snapshot => rebase(snapshot, lineage.live), rebaseLoad);
    if (shift && !shiftRebased) return 'conflict';
    const kept = rereadKeepingLive(live, out.payload);
    const payload: DocumentPayload = untouchedSinceOpen(app, documentId, opened) ? kept : {
      ...kept, ...current,
      isDirty: live.isDirty || kept.isDirty,
      importPristine: live.importPristine && kept.importPristine,
      resourceLoadResult: rebaseLoad(current),
    };
    const shiftSurvives = !!shiftRebased && payload.cpmResult === live.cpmResult;
    let applied = false;
    set((s) => {
      const entry = s.documents.find(document => document.id === documentId);
      if (!entry || entry.sourceScan !== scan || (s.activeDocumentId === documentId) !== active) return;
      reconcileOpeningHistory(s, documentId, opened.opening, fresh, snapshot => rebased.get(snapshot) ?? snapshot);
      if (payload.project.id !== live.project.id) replaceDocumentContent(s, documentId);
      if (active) {
        hydratePayload(s, payload);
        setSourceScan(entry, null);
      } else reopenedAsleep(entry, castDraft(payload));
      applied = true;
    });
    if (!applied) return 'failed';
    if (shiftSurvives) {
      const published = createSnapshot(get());
      set((s) => { rebaseScheduleShift(s, documentId, shiftRebased, published); });
    }
    if (active) get().recomputeViewRows();
    for (const notice of out.notices) {
      const signature = noticeSignature(notice);
      if (!opened.notices.has(signature)) notices.set(signature, notice);
    }
    if (active) for (const { event, data } of out.hostEvents) runtime.emitHostEvent(event, publishedHostData(event, data, payload));
    const large = largeForeignSourceNotice(payload.ifcSource);
    if (large) notices.set(noticeSignature(large), large);
    return 'applied';
  };

  const reactivated = (scan: SourceScan, result: ImportResult): ReadonlyMap<string, Reread> => {
    const state = get();
    const carriers = state.documents.filter(document => document.sourceScan === scan).map(document => document.id);
    const notices = new Map<string, NotifyInput>();
    const outcomes = new Map(carriers.map(documentId => [documentId, rereadInto(scan, result, documentId, notices)] as const));
    for (const notice of notices.values()) get().notify(notice);
    return outcomes;
  };

  const applySourceSettlement = (scan: SourceScan, found: IfcSourceSettlement, sha256: string) => {
    if (!scanCarried(get(), scan)) return;
    const rereads = found.kind === 'reread' ? [...reactivated(scan, found.result).values()] : [];
    if (!scanCarried(get(), scan)) return;
    const settlement: Exclude<IfcSourceSettlement, { kind: 'reread' }> = found.kind === 'reread'
      ? { kind: 'refused', error: found.error } : found;
    const fields = settledSourceFields(scan, settlement, sha256,
      source => ({ ...source, opened: buildWriteIFCInput(scan.opened, 'merge') }));
    const plain = settlement.kind === 'ready' && plainStepRead(settlement.source);
    const fingerprint = openedFingerprint(scan, sha256, plain);
    set((s) => {
      for (const document of s.documents) {
        if (document.sourceScan !== scan) continue;
        setSourceScan(document, null);
        const target = document.id === s.activeDocumentId ? s : document.payload;
        if (!target) continue;
        target.ifcSource = castDraft(fields.ifcSource);
        target.foreignSourceMark = fields.foreignSourceMark ?? target.foreignSourceMark;
        if (fingerprint) target.knownTargetFingerprint = fingerprint;
      }
    });
    if (fingerprint) fingerprintOfRead(fingerprint, scan.pending.bytes);
    if (plain) notePlainRead(scan.pending.bytes);
    if (rereads.includes('conflict')) {
      get().notify({ severity: 'error', sticky: true, messageKey: 'notifications.ifcForeignRereadConflict' });
    } else if (settlement.kind === 'refused') {
      const refused = importFailureNotice(settlement.error, saveErrorDetail(settlement.error));
      get().notify({ ...refused, detailLines: [...(refused.detailLines ?? []), { messageKey: 'notifications.ifcForeignScanAfterOpen' }] });
    }
    const large = largeForeignSourceNotice(fields.ifcSource);
    if (large) get().notify(large);
  };

  const settledScan = (scan: SourceScan): Promise<void> => {
    let done = settling.get(scan);
    if (!done) {
      done = (async () => {
        const found = await scan.pending.settle();
        applySourceSettlement(scan, found, await precomputeSha256(scan.pending.bytes));
        scan.end();
      })();
      settling.set(scan, done);
    }
    return done;
  };

  const scanDropped = (scan: SourceScan, documentId: string): Promise<void> => new Promise((resolve) => {
    const gone = () => sourceScanOf(get(), documentId) !== scan;
    if (gone()) { resolve(); return; }
    const stop = subscribe(() => {
      if (!gone()) return;
      stop();
      resolve();
    });
  });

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

  const offerFormatNotice = (name: string, text: string | undefined) => {
    const kind = formatNoticeToShow(name, text, get().ui.formatNoticeHidden);
    if (kind) set((s) => { setPendingFormatNotice(s, kind); });
  };

  return {
    recentFiles: [],
    recentFilesLoaded: false,
    withIfcExportPriority,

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
      else if (!hasForeignContent(ownSource)) payload.ifcSource = null;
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
      }
      if (opts.linkedOpen && !editing) payload.project = inferWbsAutoNumberOnOpen(payload.project, payload.tasks);
      payload.view = opts.viewStartDate === undefined
        ? { ...current.view }
        : { ...current.view, viewStartDate: opts.viewStartDate };
      payload.collapsedTaskIds = current.ui.collapsedTaskIds;
      payload.fileHandle = opts.fileHandle !== undefined ? opts.fileHandle : current.fileHandle;
      payload.siteFileId = opts.siteFileId !== undefined ? opts.siteFileId : current.siteFileId;
      payload.autoSaveToFile = editing ? current.autoSaveToFile
        : !inheritsTarget && !opts.fromSite && !payload.siteFileId && current.ui.autoSaveByDefault;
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
      if (editing && parsed.pendingIfcSource) throw new Error('Een bewerking kan geen bron met een lopende scan meenemen.');
      const pendingSource = parsed.pendingIfcSource;
      const pendingTarget = pendingSource && saveTargetRef(payload);
      const fingerprinted = !editing && !inheritsTarget && !parsed.ifcxRead && ifcForeignContentEnabled(current.ui.featureFlags)
        && !!pendingTarget && pendingTarget.kind !== 'site';
      const read = parsed.ifcxRead ?? opts.autoSaveRead ?? (ownSource && ifcForeignContentEnabled(current.ui.featureFlags)
        ? { sha256: ownSource.sha256, byteLength: ownSource.bytes.byteLength, ...bomMark(ownSource.bytes),
          ...(plainStepRead(ownSource) ? { plainStep: true as const } : {}) } : null);
      payload.knownTargetFingerprint = editing ? current.knownTargetFingerprint
        : inheritsTarget || !read ? null : onOwnFile(payload, { ...read, origin: 'opened' });
      if (!editing && ownSource && !parsed.ifcxRead) fingerprintOfRead(payload.knownTargetFingerprint, ownSource.bytes);
      if (!editing && !parsed.ifcxRead && plainStepRead(ownSource)) notePlainRead(ownSource.bytes);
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
            () => conversionRecordedDates(payload.tasks, parsed))
        : null;
      if (conversion) activation.payload = conversion.after;
      activation.payload.autoSaveStart = editing ? current.autoSaveStart : !payload.autoSaveToFile ? 'off'
        : activation.payload.isDirty ? 'awaitingEdit' : 'on';
      if (ownSource && !editing && hasForeignContent(ownSource) && activation.payload.ifcSource === ownSource) {
        activation.payload = { ...activation.payload, ifcSource: { ...ownSource, opened: buildWriteIFCInput(activation.payload, 'merge') } };
      }
      const sourceScan = pendingSource && new SourceScan(pendingSource, activation.payload,
        { filePath: payload.filePath, siteFileId: payload.siteFileId, fileHandle: payload.fileHandle }, fingerprinted,
        (into, result) => { into.applyLoadedProject(result, parsed.ifcPlanningRepairs?.length ? { ...opts, ifcRepairNotice: false } : opts); });
      const shownBefore = sourceScan ? new Set(current.ui.notifications) : null;
      let openingSequence = 0;
      runtime.mutate(set, (s) => {
        clearRefusals(s.ui);
        if (!editing) {
          removeSessionHistoryForDocumentFromState(s, s.activeDocumentId);
          if (replacesContent) replaceDocumentContent(s, s.activeDocumentId);
        }
        if (activation.invalidateRedoScope) {
          invalidateDocumentRedo(s, s.activeDocumentId);
        }
        hydratePayload(s, activation.payload);
        const entry = editing ? undefined : s.documents.find(document => document.id === s.activeDocumentId);
        if (entry) setSourceScan(entry, sourceScan || null);
        if (conversion) recordMinuteModelTransition(s, conversion);
        if (sourceScan) openingSequence = reserveHistorySequence(s);
        applyActivationResults(s, activation);
        if (!editing) primeSupersededJson(s);
      }, { begin: editing, finish: editing, label: 'IFC toepassen' });
      if (sourceScan) {
        const documentId = get().activeDocumentId;
        rememberOpened(sourceScan, documentId, openedDocument(get(), documentId, openingSequence, sourceScan.target));
        nextFrame(() => setTimeout(() => { if (scanCarried(get(), sourceScan)) void settledScan(sourceScan); }, 0));
      }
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
      if (parsed.ifcPlanningRepairs?.length) {
        const repairs = parsed.ifcPlanningRepairs;
        if (opts.ifcRepairNotice) get().notify(opts.ifcRepairNotice);
        else if (opts.ifcRepairNotice === undefined) {
          import('@/state/ifcPlanningRepairNotice').then(({ ifcPlanningRepairNotice }) => {
            const notice = ifcPlanningRepairNotice(repairs);
            if (notice) get().notify(notice);
          }).catch(console.error);
        }
      }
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
      if (opts.fit) get().requestFitToProject('automatic');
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
      const openedId = get().activeDocumentId;
      const openedScan = sourceScan && openedFor(sourceScan, openedId);
      if (sourceScan && openedScan) {
        rememberOpened(sourceScan, openedId, withOpeningNotices(openedScan, get().ui.notifications.filter(notice => !shownBefore?.has(notice))));
      }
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

      const jsonNotice = unreadableJsonNotice(results);
      if (jsonNotice) get().notify(jsonNotice);
      const readingsNotice = textReadingsNotice(results);
      if (readingsNotice) get().notify(readingsNotice);
      const repairNotice = workingExceptionRepairNotice(results);
      if (repairNotice) get().notify(repairNotice);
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

    ifcSourceOf: async (documentId) => {
      const scan = sourceScanOf(get(), documentId);
      if (scan) await Promise.race([settledScan(scan), scanDropped(scan, documentId)]);
      const state = get();
      const fields = documentId === state.activeDocumentId ? state
        : state.documents.find(document => document.id === documentId)?.payload;
      return fields?.ifcSource ?? null;
    },

    openAsDocument: (parsed, source) => {
      const model = !isMultiDocumentImport(parsed) && parsed.ifcxModel;
      if (model && parsed.ifcxReferences) bindIfcxModel(parsed.ifcxReferences, source.ref, model);
      const target = model || source.saveTarget === false
        ? { filePath: null, fileHandle: null, siteFileId: null }
        : saveTargetFor(readFormatForFile(source.name), source.ref, source.name);

      const applied = get().applyOpenedImport(parsed, {
        autoSaveRead: source.autoSaveRead,
        filePath: target.filePath,
        fileHandle: target.fileHandle,
        siteFileId: target.siteFileId,
        siteFileVersion: target.siteFileId ? source.siteFileVersion ?? null : null,
        recompute: true,
        fit: true,
        linkedOpen: true,
        fromSite: source.fromSite || source.ref?.kind === 'site',
        ...(source.ifcRepairNotice && { ifcRepairNotice: source.ifcRepairNotice }),
      });
      if (!isMultiDocumentImport(parsed) && parsed.suggestedProfileId === 'ops'
        && /\.(?:csv|xml)$/i.test(source.name) && parsed.customFieldDefs?.length) {
        get().notify({ severity: 'info', messageKey: 'notifications.importedTextFields',
          params: { names: parsed.customFieldDefs.map(field => field.name).join(', ') } });
      }
      return applied;
    },

    openFile: async (labels) => {
      if (siteQuestionOpen()) return;
      let opened: OpenedFile | null;
      let readOptions: FormatReadOptions = {};
      const found: { lookup: OpenLookup | null } = { lookup: null };
      try {
        if (siteStorageAvailable()) {
          const extensions = [...new Set(openDialogFilters().flatMap((filter) => filter.extensions))];
          const choice = await askSiteOpen({ extensions });
          if (!choice) return;
          if (choice.kind === 'site') {
            await openSiteChoice(choice, labels);
            return;
          }
        }
        readOptions = documentReadOptions(get());
        opened = await openFileDialog(openDialogFilters(), {
          binaryExtensions: binaryExtensions(readOptions),
          beforeRead: (ref: Extract<FileRef, { kind: 'handle' }>) => {
            found.lookup = trackOpen(get(), ref, readOptions);
          },
        });
      } catch (err) {
        found.lookup?.done?.();
        console.error('Failed to open file:', err);
        for (const notice of openFailureNotices(err)) get().notify(notice);
        return;
      }
      if (opened) await get().openOpenedFile(opened, labels, { lookup: found.lookup, fingerprintIfc: readOptions.fingerprintIfc });
      else found.lookup?.done?.();
    },

    openOpenedFile: async (opened, labels, options) => {
      const readOptions = formatReadOptions();
      const releaseScan = openingScan(readOptions);
      const lookup = options?.lookup ?? (opened.ref?.kind === 'handle' && !readOptions.ifcBytes
        ? trackOpen(get(), opened.ref, readOptions, opened.name) : null);
      try {
        lookup?.startAutoSaveLookup?.(get());
        for (const notice of remnantNotices(opened.replaceRemnants ?? [])) get().notify(notice);
        const document = await parseOpenedFile({ name: opened.name, text: opened.content, bytes: opened.bytes }, labels,
          { ...readOptions, fingerprintIfc: options?.fingerprintIfc, deferForeignScan: true });
        const parsed = await selectCsvColumns(opened.name, document, columnWait(options?.waitWhile));
        if (!parsed) return;
        const ifcRepairNotice = 'ifcPlanningRepairs' in parsed && parsed.ifcPlanningRepairs
          ? (await import('@/state/ifcPlanningRepairNotice')).ifcPlanningRepairNotice(parsed.ifcPlanningRepairs) : undefined;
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
        const oneTab = oneTabPerFile(get().ui.featureFlags, parsed);
        if (oneTab && opened.ref) await hashedForTabs(get, opened.ref, lookup, parsed, !!options?.existingDocument);
        const autoSaveRead = !oneTab ? autoSaveVersion(get(), opened) : undefined;
        // In dezelfde synchrone stap: staat dit bestand nu al in een tabblad, dan dat tabblad (een startbestand, #1091).
        const read = autoSaveRead ? { kind: 'bytes' as const, fingerprint: autoSaveRead }
          : oneTab && opened.ref ? readVersionOf(opened.ref, parsed) : null;
        if (options?.existingDocument) {
          const launched = options.existingDocument();
          if (launched !== null) {
            switchToOpenDocument(get(), launchTabFor(get(), launched, read));
            return;
          }
        } else if (opened.ref && readFormatForFile(opened.name).canBeSaveTarget) {
          const existing = oneTab || autoSaveRead ? openTabFor(get(), opened.ref, lookup, read, !!autoSaveRead) : null;
          if (existing !== null) {
            switchToOpenDocument(get(), existing);
            await pushRecent(opened.ref, opened.name);
            return;
          }
        }
        if (options?.stale?.()) return;

        get().openAsDocument(parsed, {
          name: opened.name, ref: opened.ref, ifcRepairNotice, autoSaveRead: get().ui.autoSaveByDefault ? autoSaveRead : undefined,
        });
        offerFormatNotice(opened.name, opened.content);

        await pushRecent(opened.ref, opened.name);
        const readBytes = opened.bytes;
        if (readBytes && opened.ref?.kind === 'path' && ifcForeignContentEnabled(get().ui.featureFlags)) whenIdle(unlessOpenedSince(() => stampOpenedReadLater(readBytes)));
      } catch (err) {
        console.error('Failed to open file:', err);
        get().notify(importFailureNotice(err, saveErrorDetail(err)));
      } finally {
        lookup?.done?.();
        releaseScan?.();
      }
    },

    exportAs: async (format: ExportFormat, options?: ExportOptions): Promise<ExportResult> => {
      if (!(await settledForExport())) return { ok: true, warnings: [], cancelled: true };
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
        calendar: state.calendar,
        resourceCalendars: state.calendars,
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
      let datedWorkTimesLost = 0;
      let contourWorkLost = 0;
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
            parseableHourSuffix(hourSuffix), undefined, state.customFieldDefs,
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
              state.baselines, state.activeBaselineId, state.customTaskTypes, state.customFieldDefs,
            );
            payload = written.xml;
            invalidXmlChars = written.invalidXmlChars;
            datedWorkTimesLost = written.datedWorkTimesLost;
            contourWorkLost = written.contourWorkLost;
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
            const output = await prepareAppIfcWrite(state, buildExportIFCInput(state, withoutModel ? 'planOnly' : 'merge'), planOnly, undefined,
              computeForDocument(runtime.ifcSaveCompute, state.activeDocumentId));
            if (!output) return { ok: true, warnings: [], cancelled: true };
            const written = ifcForeignContentEnabled(state.ui.featureFlags) ? encodedOnce(output) : output;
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
      const plainPlan: StampOut | null = ext === 'ifc' && !preparedExport && !hasForeignContent(state.ifcSource)
        && ifcForeignContentEnabled(state.ui.featureFlags) ? {} : null;
      const dialogOpts = () => {
        const { refuseTarget, refuseBeforePlace } = ext === 'ifc'
          ? exportTargetChecks(state) : { refuseTarget: foreignTargetCheck(state.activeDocumentId), refuseBeforePlace: null };
        return format === 'progress-xlsx'
          ? { preferDownloads: true, mime, refuseTarget, refuseDownload }
          : { refuseTarget, refuseDownload, refuseBeforePlace, stampOut: plainPlan };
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
        const plainRef = written?.ref && written.ref.kind !== 'site' ? written.ref : null;
        if (plainRef) void plainPlan?.later?.then(stamp => plainTargetAt(plainRef, stamp));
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
      const ifcUnderIfcxName = ext === 'ifc' && ifcWrittenUnderIfcxName(outcome);
      if (exportGoesToRecents(format) && !ifcUnderIfcxName) await pushRecent(outcome.ref, outcome.name);
      const buildingModel = format !== 'ifc' && ifcForeignContentEnabled(state.ui.featureFlags) && hasBuildingModel(state.ifcSource);
      const notices: (NotifyInput | null)[] = [];
      let completeReport = false;
      try {
        if (format === 'mspdi') {
          const omitted = state.customFieldDefs.filter(def => def.type === 'text').slice(MSPDI_TEXT_LIMIT);
          if (omitted.length) notices.push({ severity: 'info', sticky: true, messageKey: 'notifications.mspdiTextLimit',
            params: { limit: MSPDI_TEXT_LIMIT, names: omitted.map(def => def.name).join(', ') } });
        }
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
        if (datedWorkTimesLost > 0) {
          notices.push({ severity: 'info', messageKey: 'notifications.exportDatedWorkTimesLost', params: { count: datedWorkTimesLost } });
        }
        if (contourWorkLost > 0) {
          notices.push({ severity: 'info', messageKey: 'notifications.exportContourWorkLost', params: { count: contourWorkLost } });
        }
        notices.push(exportCriticalHoursLostNotice(format, state.project));
        if (!lossNotice?.detailLines?.some(line => line.messageKey === 'notifications.exportXerLossItem.schedulingRules')) {
          notices.push(exportProfileNotice(format, state.project.schedulingProfile, name => (
            i18next.isInitialized ? i18next.t('profiles.modified', { ns: 'common', name }) : name)));
        }
        completeReport = true;
      } finally {
        const reportKey = `export-report:${state.activeDocumentId}:${format}`;
        const planOnly = format !== 'ifc' && buildingModel
          ? { severity: 'info', messageKey: 'notifications.exportPlanOnly' } as const
          : null;
        const report = bundleExportNotices([...notices, planOnly], reportKey);
        if (completeReport && !report) {
          const previous = get().ui.notifications.find(n => n.dedupeKey === reportKey);
          if (previous) get().dismissNotification(previous.id);
        }
        noticeIfDownloaded(outcome);
        if (report) get().notify(report);
      }
      return { ok: true, warnings };
    },

    exportProjectWithPool: async (): Promise<ExportResult> => {
      if (!(await settledForExport())) return { ok: true, warnings: [], cancelled: true };
      if (refuseForeignDocumentWrite()) return { ok: true, warnings: [], cancelled: true };
      if (get().scheduleStale) get().runCPM();
      const cpmFailure = get().cpmResult;
      if (cpmFailure?.error) return { ok: false, error: cpmFailure.error, errorInfo: cpmFailure.errorInfo };

      const state = get();
      const planOnly = await askPlanOnlyExport(state, 'exportWithPool');
      if (planOnly === null) return { ok: true, warnings: [], cancelled: true };
      const output = await prepareAppIfcWrite(state, buildExportIFCInput(state, 'planOnly'), planOnly, undefined,
        computeForDocument(runtime.ifcSaveCompute, state.activeDocumentId));
      if (!output || output.prepared) return { ok: true, warnings: [], cancelled: true };
      const project = ifcForeignContentEnabled(state.ui.featureFlags) ? encodedOnce(output) : output;
      if (project.prepared) return { ok: true, warnings: [], cancelled: true };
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
      if (!ifcWrittenUnderIfcxName(outcome)) await pushRecent(outcome.ref, outcome.name);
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

    exportLibrary: async (companyId) => {
      const company = get().companies.find(c => c.id === companyId);
      const content = get().exportPoolIFC(companyId);
      if (!company || !content) return;
      noticeIfDownloaded(await saveLibraryFile(get().activeDocumentId, `bibliotheek-${company.name}.ifc`, content));
    },

    hydrateRecentFiles: async () => {
      try {
        const list = await loadRecents();
        set((s) => { s.recentFiles = list; });
      } finally {
        set((s) => { s.recentFilesLoaded = true; });
      }
    },

    openRecentFile: async (id: string, labels) => {
      const entry = get().recentFiles.find((e) => e.id === id);
      if (!entry) return;
      if (entry.ref.kind === 'site') {
        await openRecentSiteFile(entry, labels);
        return;
      }
      const readOptions = documentReadOptions(get());
      const lookup = entry.ref.kind === 'handle' ? trackOpen(get(), entry.ref, readOptions, entry.name) : null;
      try {
        const opened = await readLocalRef(entry.ref, entry.name, readOptions);
        if (opened) await get().openOpenedFile(opened, labels, { lookup, fingerprintIfc: readOptions.fingerprintIfc });
      } catch (err) {
        console.error('Failed to open recent file:', err);
        for (const notice of openFailureNotices(err)) get().notify(notice);
      } finally {
        lookup?.done?.();
      }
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
        const jsonNotice = unreadableJsonNotice([parsed]);
        if (jsonNotice) get().notify(jsonNotice);
        const readingsNotice = textReadingsNotice([parsed]);
        if (readingsNotice) get().notify(readingsNotice);
        const repairNotice = workingExceptionRepairNotice([parsed]);
        if (repairNotice) get().notify(repairNotice);
        return true;
      } catch (err) {
        console.error(`Failed to open example "${name}":`, err);
        get().notify({ severity: 'error', messageKey: 'notifications.openFailed', detail: saveErrorDetail(err) });
        return false;
      }
    },
  };
}
