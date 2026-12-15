import {
  canWriteToRefWithoutPrompt, fileIdentityFs, handleWritePermission, localTargetName, pickSavePath, pickSaveTarget, sameFileRefSync, saveDataDialog,
  saveDataToPath, saveNewBytesDialog, saveNewBytesToRef, saveTargetRef, saveToRef, sourceTargetContent, writeTargetReaders,
  type FileRef, type PickedSaveTarget, type SaveOutcome, type SaveTargetCheck,
} from '@/services/fileAccess';
import type { SourceTargetContent } from '@/services/fileAccess/sourceTargetContent';
import { ownPathReplaceNotices, replaceOwnHandleWithRecovery, replaceOwnPathWithRecovery } from '../../ownFileReplace';
import { isSiteConflict, siteErrorMessage, siteStorageAvailable } from '@/services/fileAccess/siteHost';
import { saveNewSiteFile, saveNewSiteFileBytes, saveSiteFileVersion, saveSiteFileVersionBytes } from '@/services/fileAccess/siteBackend';
import { askSiteSave } from '@/services/fileAccess/siteDialogs';
import { refusalNotice } from '@/state/refusalNotice';
import { ifcForeignContentEnabled } from '@/utils/featureFlags';
import { versionGuarded } from '../../versionGuard';
import { fingerprintPlaced, plainTargetAt, siteStamp, type StampOut } from '@/services/fileAccess/fileStamps';
import {
  IFC_FOREIGN_NEW_TARGET_ONLY_NOTICE, IFC_FOREIGN_REPLACE_BLOCKED_NOTICE, IFC_FOREIGN_REPLACE_NOT_RECORDED_NOTICE, IFC_FOREIGN_TARGET_CHANGED_NOTICE,
  IFC_FOREIGN_TARGET_GONE_NOTICE, IFC_FOREIGN_TARGET_OPEN_IN_TAB_NOTICE, IFC_FOREIGN_TARGET_SAVE_NOTICE,
  IFC_FOREIGN_SOURCE_NOT_SECURED_NOTICE, sourceReferencesSecured, IFC_UNREADABLE_TARGET_SAVE_NOTICE,
  downloadCopyNotice, ifcFullWriteBlocked, ifcWriteBlockedNotice, isIfcxModelPath, newTargetWriteNotice, refusedTargetIdentity, refusedWriteTarget,
} from '../../ifcForeignGuard';
import { askPlanOnly, type PlanOnlyConfirmation } from '@/services/ifc/planOnlyQuestion';
import { hasBuildingModel, hasForeignContent, type PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import { writtenForeignChangeCount, foreignChangesQuestionFor, notifyForeignChangesWritten } from '../../foreignChangesWrittenNotice';
import { askForeignChanges, type ForeignChangesQuestion } from '@/services/ifc/foreignChangesQuestion';
import { saveForeignChangesQuestion } from '@/utils/settingsStore';
import {
  bomMark, computeForDocument, planOnlyQuestionApplies, withUtf8Bom, writtenFingerprint, type IfcOutput, type IfcOutputCompute,
} from '../../prepareIfcOutput';
import { ByteWriteError } from '@/services/fileAccess/byteWrite';
import { capturedTargetReaders, type TargetReaders } from '@/services/fileAccess/foreignSourceTarget';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { changeSaving, clearChangedOnDisk, documentContentOf, ifcxSaveRevisionOf, sameDocumentContent, stampSaved, type DocumentContentRef } from '../../documentSaveState';
import { otherDocumentAutoSaveQuestion, saveQuestionOpen } from '@/state/blockingDialogs';
import { askIfcSchema, ifcSchemaBlocksSilentWrite, ifcSchemaQuestionFor } from '@/services/ifc/ifcSchemaQuestion';
import { tightAnchorsIfSaved } from '../../dependentCandidates';
import { askDependentAnchors } from '../../dependentAnchorQuestion';
import { applyIfcSchemaChoice } from '../../ifcSchemaChoice';
import { browserSaveNotice } from '../../browserSaveNotice';
import { basename, ensureExtension, stripExtension } from '@/utils/filePath';
import { generateId } from '@/utils/id';
import {
  documentFileFilters, fileNameWithFormat, formatOfName, IFCX_NAME_MISMATCH_NOTICE, ifcxInputWithoutXerArchive, nameFitsFormat, nameWithFormat,
  saveAsFileFilters, type DocumentFileFormat,
} from '../../ifcxGuard';
import { literalCalendarIdsWritten, mergeDocumentLiteralCalendarIds, mergeProjectLiteralCalendarIds, rememberLiteralCalendarsWritten } from '../../savedLiteralCalendars';
import { clearKnownTargetFingerprint, clearProjectDirty, setKnownTargetFingerprint } from '../../projectPatch';
import {
  applyCarriedJsonStamp, applyPreparedSourceStamp, applySaveDestination, carriedJsonStamp, preparedSourceStampKeepsSource, type SavedWriteTarget,
} from '../../savedWriteStamp';
import {
  changedKnownTarget, contentLeftToKnownTarget, guardedKnownTarget, stillWrittenKnownTarget, verifiedKnownTarget, type KnownTargetState,
} from '../../knownTargetGuard';
import { buildWriteIFCInput, sameIFCSource, unchangedSaveFields, type IFCSaveSource, type IFCWriteInput } from '../../ifcSaveInput';
import { flushRecoveryNow, prepareRecoveryForReplacement } from '@/services/recovery/recoveryFlush';
import { captureRecoveryState, markSaveBeforePlacement } from '@/services/recovery/recoverySaveMarks';
import { runProjectFileWrite } from '@/services/fileAccess/writeCoordinator';
import { isTauri } from '@/utils/platform';
import { ifcxModelSession } from '@/services/ifc/ifcxModelSession';
import { writerOutput } from '@/services/ifc/saveWorker/ifcSaveProtocol';
import { sameOwnIfcxContent } from '@/services/ifc/ifcx/ifcxInput';
import { saveErrorDetail } from './exportImport';
import { suggestedFileBase, type FileSliceShared, type SaveAsAttempt, type SaveDestination } from './shared';
import type { FileSlice } from './index';
import type { AppState } from '../../appStore';
import type { NotifyInput } from '../types';
import { clearDocumentKnownTargetFingerprint, clearDocumentPayloadDirty, type TargetFingerprint } from '../../documentContract';
import { activeVariant, askVariantDownload, rememberSavedOrigin } from '../../planVariant';
import { unchangedDocument } from '../../documentVersion';
import { afterSourceSettled, untilSourceSettled } from '../../documentSource';


export type FileSaveFlow = Pick<FileSlice,
  'saveFile' | 'saveDocumentBackup' | 'saveFileForDocument' | 'saveFileAs' | 'confirmForeignChangesWrite' | 'commitSavedDocument'
  | 'settleFingerprintAfterExport' | 'forgetKnownTargetFingerprint' | 'recordLiteralCalendarsWritten'
>;

function boundedCopyName(base: string, format: DocumentFileFormat): string {
  const suffix = isTauri() ? '' : ` - ${generateId()}`;
  const name = fileNameWithFormat(base + suffix, format);
  const encoder = new TextEncoder();
  const limit = 240;
  if (encoder.encode(name).length <= limit) return name;
  const ending = '…' + Array.from(name).slice(-32 - suffix.length).join('');
  const budget = new Uint8Array(limit - encoder.encode(ending).length);
  return name.slice(0, encoder.encodeInto(name, budget).read) + ending;
}

export function createFileSaveFlow(shared: FileSliceShared): FileSaveFlow {
  const {
    runtime, set, get,
    refuseForeignDocumentWrite, writerData, ifcxCopies, SAVE_CHANGED_NOTICE, snapshotContent,
    pushRecent, noticeIfDownloaded, onOwnFile, saveSourceForDocument, siteQuestionOpen, documentFileName,
    placePicked, writeBytes,
  } = shared;
  
  const proposedPlanName = (state: AppState, format: DocumentFileFormat): string => {
    const source = state.ifcxReferences?.modelSource;
    if (!source || saveTargetRef(state)) return fileNameWithFormat(suggestedFileBase(state), format);
    const ref = ifcxModelSession(state.ifcxReferences)?.ref;
    const model = ref?.kind === 'path' ? ref.path : source.fileName;
    return model.slice(0, -5) + ' - planning.ifcx';
  };
  const attemptFormat = (state: AppState): DocumentFileFormat => state.fileFormat;
  const newTargetName = (state: AppState, name: string): string => nameWithFormat(name, attemptFormat(state));
  const siteDefaultName = (state: AppState): string => ensureExtension(newTargetName(state, documentFileName(state)), attemptFormat(state));

  const missingSourceSaveAsAllowed = (state: Parameters<typeof ifcFullWriteBlocked>[0]) =>
    planOnlyQuestionApplies(state, 'missingSourceSaveAs');
  const prepareDocumentWrite = async (
    state: AppState, input: IFCWriteInput,
    planOnly?: PlanOnlyConfirmation, format: DocumentFileFormat = attemptFormat(state), waitForOpening = false, cancel?: AbortSignal,
    notify: AppState['notify'] = notice => get().notify(notice),
  ): Promise<IfcOutput | null> => {
    if (state.ifcxReferences && format === 'ifc' && planOnly?.reason !== 'ifcxModelSaveAsIfc') {
      notify(refusalNotice({ messageKey: 'ifcx.model.saveAsIfc', dedupeKey: 'ifcx-model-save-ifc' }));
      return null;
    }
    const refs = format === 'ifcx' ? state.ifcxReferences : null;
    const copy = refs && ifcxCopies.get(refs);
    const scoped = computeForDocument(runtime.ifcSaveCompute, state.activeDocumentId);
    const worker: IfcOutputCompute | undefined = cancel && scoped ? (job, stop) => scoped(job, stop ?? cancel) : scoped;
    const reuse: IfcOutputCompute | undefined = copy && worker
      ? async (job, stop) => {
        if (job.kind !== 'writer') return worker(job, stop);
        if ('matches' in copy) return copy.matches(state) ? copy.output : worker(job, stop);
        const calculated = await worker(job, stop);
        return !calculated.prepared && sameOwnIfcxContent(new TextDecoder().decode(copy.openedBytes), calculated.content)
          ? writerOutput(copy.openedBytes, calculated.literalCalendarIds, copy.sha256) : calculated;
      }
      : worker;
    const opening = waitForOpening && hasForeignContent(state.ifcSource) && runtime.ifcSaveCompute?.waitForOpening;
    const compute: IfcOutputCompute | undefined = opening && reuse
      ? (job, stop) => {
        const live = get();
        const ready = live.activeDocumentId === state.activeDocumentId && live.ifcSource === state.ifcSource
          && !live.ui.savingBeforeClose && !live.ui.pendingCloseDocId ? opening(state.activeDocumentId, job) : undefined;
        return ready ? ready.then(() => reuse(job, stop)) : reuse(job, stop);
      } : reuse;
    const write = await shared.prepareAppIfcWrite(state, input, planOnly, format, compute, notify);
    if (write && !write.prepared) {
      rememberLiteralCalendarsWritten(state, write.literalCalendarIds);
      if (refs?.modelSource) ifcxCopies.set(refs, { matches: unchangedSaveFields(state), output: write });
    }
    return write;
  };

  const plainPlanWrite = (state: AppState, format: DocumentFileFormat): boolean => format === 'ifc'
    && !hasForeignContent(state.ifcSource) && ifcForeignContentEnabled(state.ui.featureFlags);

  /** Na voorbereiding én na iedere wachtende doelcontrole opnieuw toetsen, vlak vóór I/O. #804 stap 3: dit kijkt naar
   *  het document van de momentopname (`snapshot.activeDocumentId` is het document dat opgeslagen wordt), nooit naar het
   *  document dat nu actief is. Bestaat het nog en is zijn bron hetzelfde object, dan gaat de opslag door, ook als de
   *  planner intussen in een ander tabblad werkt; is het weg of is zijn bron vervangen, dan de weigering.
   *  `missingSourceSaveAs`: Opslaan als met een ontbrekende bron, na het ja op "alleen de planning". De bevestiging gaat
   *  los mee, naast de uitvoer: zo blijft de luie tekst van een workeruitvoer ongelezen (review van #1027). */
  const refuseChangedDocumentWrite = (snapshot: AppState, write: IfcOutput, missingSourceSaveAs = false,
    notify: AppState['notify'] = notice => get().notify(notice)): boolean => {
    const app = get();
    if (!sameDocumentContent(app, snapshotContent(snapshot))
      || (snapshot.ifcxReferences && saveSourceForDocument(app, snapshot.activeDocumentId)?.ifcxReferences !== snapshot.ifcxReferences)) {
      notify(SAVE_CHANGED_NOTICE);
      return true;
    }
    if (!missingSourceSaveAs && !write.prepared) return false;
    const current = saveSourceForDocument(app, snapshot.activeDocumentId);
    const doc = current && { ifcSource: current.ifcSource, foreignSourceMark: current.foreignSourceMark, ui: app.ui };
    if (missingSourceSaveAs) {
      if (doc && doc.ifcSource === snapshot.ifcSource && doc.foreignSourceMark === snapshot.foreignSourceMark
        && missingSourceSaveAsAllowed(doc)) return false;
    } else if (doc && ifcFullWriteBlocked(doc)) {
      notify(ifcWriteBlockedNotice(doc));
      return true;
    } else if (doc && doc.ifcSource === snapshot.ifcSource) return false;
    notify(SAVE_CHANGED_NOTICE);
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
      format = attemptFormat(snapshot), securesSources = false,
    }: {
      readers?: () => TargetReaders; openDocumentsExcept?: string | null; chosenTarget?: PickedSaveTarget; missingSourceSaveAs?: boolean;
      leaveContentToKnownTarget?: boolean; ownKnown?: TargetFingerprint | null; format?: DocumentFileFormat; securesSources?: boolean | 'start';
    } = {},
  ): SaveTargetCheck => async (target, emptiedByPicker = false) => {
    if (write && refuseChangedDocumentWrite(snapshot, write, missingSourceSaveAs)) return true;
    const ownLocal = ownTarget && target.kind !== 'site' && hasForeignContent(snapshot.ifcSource);
    if (ownLocal && movedOwnTarget(snapshot, target)) return true;
    const ownVersion = write?.prepared && target.kind === 'site' && snapshot.siteFileId === target.id
      ? { documentId: snapshot.activeDocumentId, baseVersion: snapshot.siteFileVersion, source: snapshot.ifcSource! }
      : ownLocal ? { documentId: snapshot.activeDocumentId, source: snapshot.ifcSource! } : undefined;
    if (!ownTarget && !emptiedByPicker && target.kind !== 'site'
      && !nameFitsFormat(target.kind === 'handle' ? target.handle.name : target.path, format)) {
      get().notify(IFCX_NAME_MISMATCH_NOTICE);
      return true;
    }
    const known = ownTarget && target.kind !== 'site' ? ownKnown : null;
    const ifcx = format === 'ifcx' ? { writesIfcx: true, knownVersion: !!known, classifyIfcx: runtime.ifcxClassify } : {};
    const deps = {
      identityFs: fileIdentityFs, readers, openDocumentsExcept, ...(chosenTarget ? { chosenTarget } : {}), ...ifcx,
      ...(known?.utf8Bom ? { ownBomVersion: known } : {}), ...(securesSources ? { securesSources } : {}),
      ...(emptiedByPicker ? { emptiedByPicker } : {}),
    };
    const at = { getOpenDocumentPayloads: () => get().getOpenDocumentPayloads(), ui: { featureFlags: snapshot.ui.featureFlags } };
    const reason = leaveContentToKnownTarget ? contentLeftToKnownTarget(await refusedTargetIdentity(at, target, deps, ownVersion))
      : await refusedWriteTarget(at, target, deps, ownVersion);
    if (reason) {
      get().notify(reason === 'open-document' ? IFC_FOREIGN_TARGET_OPEN_IN_TAB_NOTICE
        : reason === 'source-not-secured' ? IFC_FOREIGN_SOURCE_NOT_SECURED_NOTICE
        : hasForeignContent(snapshot.ifcSource) && reason === 'open-source' && target.kind !== 'site'
        ? IFC_FOREIGN_REPLACE_BLOCKED_NOTICE
        : reason === 'unreadable-target' ? IFC_UNREADABLE_TARGET_SAVE_NOTICE : IFC_FOREIGN_TARGET_SAVE_NOTICE);
      return true;
    }
    return write ? refuseChangedDocumentWrite(snapshot, write, missingSourceSaveAs) : false;
  };

  const sourcesSecuredFor = async (documentId: string, ref: FileRef, notify: AppState['notify']): Promise<boolean> => {
    if (await sourceReferencesSecured(get(), ref, documentId, fileIdentityFs)) return true;
    notify(IFC_FOREIGN_SOURCE_NOT_SECURED_NOTICE);
    return false;
  };

  const movedOwnTarget = (snapshot: AppState, target: FileRef): boolean => {
    const current = saveSourceForDocument(get(), snapshot.activeDocumentId);
    const now = current && saveTargetRef(current);
    if (now && sameFileRefSync(now, target)) return false;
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
  const documentSaveDialog = async (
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
    if (!isTauri() && activeVariant(snapshot)) {
      const format = attemptFormat(snapshot);
      const base = stripExtension(saveTargetRef(snapshot) ? name : proposedPlanName(snapshot, format));
      const copy = await saveNewBytesDialog(boundedCopyName(base, format), writeBytes(write), filters, options);
      if (copy?.viaDownload && saveTargetRef(snapshot)) {
        get().notify(downloadCopyNotice(copy.name));
        notifyWritten(write.prepared, () => copy.name, true);
        return null;
      }
      if (copy?.viaDownload) {
        const unchanged = unchangedDocument(snapshot, snapshot.activeDocumentId);
        if (!(await askVariantDownload(copy.name))) return null;
        if (!unchanged(get())) {
          get().notify(SAVE_CHANGED_NOTICE);
          return null;
        }
      }
      return copy;
    }
    if (write.prepared) return saveNewBytesDialog(name, write.prepared.bytes, filters, options);
    if (!isTauri() && snapshot.fileFormat === 'ifcx') return saveNewBytesDialog(name, writeBytes(write), filters, options);
    const outcome = await saveDataDialog(name, writerData(write), filters, options);
    if (outcome?.ref?.kind === 'handle' && !nameFitsFormat(outcome.name, attemptFormat(snapshot))) {
      get().notify({ severity: 'info', messageKey: 'ifcx.nameMismatchWritten', params: { file: outcome.name }, sticky: true });
    }
    return outcome;
  };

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
    const siteName = ensureExtension(newTargetName(state, name), attemptFormat(state));
    const info = write.prepared ? await saveNewSiteFileBytes(siteName, write.prepared.bytes) : await saveNewSiteFile(siteName, writerData(write));
    if (!write.prepared && plainPlanWrite(state, attemptFormat(state))) plainTargetAt({ kind: 'site', id: info.id }, siteStamp(info.id, info.version));
    const saved = commitSavedDocument(snapshotContent(state), state, {
      filePath: info.name, fileHandle: null, siteFileId: info.id, siteFileVersion: info.version, fileFormat: attemptFormat(state),
    }, write.prepared, missingSourceSaveAs);
    await pushRecent({ kind: 'site', id: info.id }, info.name);
    return saved;
  };

  const notifyUnperformedSave = (state: Parameters<typeof documentFileName>[0]): false => {
    get().notify({ severity: 'error', messageKey: 'notifications.saveFailed', detail: documentFileName(state) });
    return false;
  };

  const settleIfcSchemaQuestion = async (before = get(), canAsk = true): Promise<boolean> => {
    const question = ifcSchemaQuestionFor(before.project, before.ifcSource);
    if (!question) return true;
    if (!canAsk) return notifyUnperformedSave(before);
    if (before.ui.pendingForeignChangesQuestion) return false;
    const documentId = before.activeDocumentId;
    const answer = await askIfcSchema(question);
    if (!answer) return false;
    if (get().activeDocumentId !== documentId) return false;
    set((s) => { applyIfcSchemaChoice(s.project, answer, s.ifcSource); });
    return true;
  };

  const settleDependentAnchors = async (before = get(), canAsk = true): Promise<boolean> => {
    const tight = await tightAnchorsIfSaved(before.ui.dependentProjects, before.activeDocumentId, before);
    if (tight.length === 0) return true;
    if (!canAsk) return notifyUnperformedSave(before);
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
    ref: Extract<FileRef, { kind: 'handle' }>, failureNoticeKey: string, mayStage?: () => Promise<boolean>,
    notify: AppState['notify'] = notice => get().notify(notice),
  ): Promise<boolean> => {
    let committed = false;
    try {
      const result = await replaceOwnHandleWithRecovery({
        documentId, ref, prepared, source: state.ifcSource!.bytes,
        ...(prepared.recoveryPlan ? { recovery: { input: state, candidate: prepared } } : {}),
        mayStage,
        stopBeforeWrite: () => refuseChangedDocumentWrite(state, write, false, notify),
        sourcesSecured: () => sourcesSecuredFor(documentId, ref, notify),
        refuseBeforePlace: () => refuseChangedDocumentWrite(state, write, false, notify),
        commit: () => { committed = commitSavedDocument(snapshotContent(state), state, undefined, prepared, false, null, localTargetName(ref)); },
      });
      if (result.code === 'replaced') return committed;
      if (result.code === 'not-recorded') notify(IFC_FOREIGN_REPLACE_NOT_RECORDED_NOTICE);
      else if (result.code === 'target-changed') notify(ownTargetContentNotice(result.content));
      return false;
    } catch (err) {
      console.error('Save failed:', err);
      notify({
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
        ...(prepared.recoveryPlan ? { recovery: { input: state, candidate: prepared } } : {}),
        source: { bytes: state.ifcSource!.bytes, sha256: state.ifcSource!.sha256 },
        stopBeforeWrite: () => documentTargetCheck(state, write, true, { securesSources: true })(ref),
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

  const markSaveOnOwnPath = (documentId: string, state: AppState, captured: number | null, path: string, write: IfcOutput) => {
    const own = saveTargetRef(state);
    return captured !== null && own?.kind === 'path' && own.path === path
      ? markSaveBeforePlacement(documentId, captured, own, write.prepared ? write.prepared.bytes : writerData(write)) : Promise.resolve();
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
    captured: number | null = null,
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
    await markSaveOnOwnPath(documentId, state, captured, picked.path, attempt.write);
    let committed = false;
    const outcome = await placePicked(picked, {
      bytes: () => writeBytes(attempt.write),
      targetCheck: chosen => documentTargetCheck(state, attempt.write, false, {
        readers: capturedTargetReaders(chosen.current, writeTargetReaders), openDocumentsExcept: documentId, chosenTarget: chosen,
        missingSourceSaveAs: attempt.missingSourceSaveAs, format: attempt.format, securesSources: true,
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
        const fingerprintLater = writtenFingerprint(state, attempt.format, attempt.write, bytes);
        if (!(await place())) return false;
        const hashing = fingerprintLater?.() ?? null;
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
    const applyDestination = (target: SavedWriteTarget) => {
      if (!destination) return;
      applySaveDestination(target, destination);
    };
    const sourceStamp = {
      clearIfcxReferences: destination?.fileFormat === 'ifc' && !!savedSource.ifcxReferences
        && savedSource.ifcxReferences === currentSource.ifcxReferences,
      dropXerSource: destination?.fileFormat === 'ifcx',
      clearForeignMark: missingSourceSaveAs || destination?.fileFormat === 'ifcx',
      foreignSourceMark: savedSource.foreignSourceMark,
      prepared,
    };
    const applyPrepared = (target: SavedWriteTarget) => {
      applyPreparedSourceStamp(target, sourceStamp);
    };
    const literalIds = prepared?.literalCalendarIds ?? literalCalendarIdsWritten(savedSource);
    const fingerprint: TargetFingerprint | null = !prepared ? written
      : !versionGuarded(get().ui.featureFlags, destination?.fileFormat ?? currentSource.fileFormat) ? null
      : { sha256: prepared.sha256, byteLength: prepared.bytes.byteLength, origin: 'written', ...bomMark(prepared.bytes) };
    const applyKnownTarget = (target: SavedWriteTarget) => {
      setKnownTargetFingerprint(target, onOwnFile(target, fingerprint));
    };
    const before = get();
    const beforeDocument = before.activeDocumentId === documentId ? before : before.documents.find(document => document.id === documentId)?.payload;
    const carriedStamp = beforeDocument && beforeDocument.ifcUnreadableJson === savedSource.ifcUnreadableJson
      && (destination?.fileFormat ?? beforeDocument.fileFormat) === 'ifc'
      ? carriedJsonStamp(savedSource.ifcUnreadableJson, () => buildWriteIFCInput(savedSource, 'merge'),
        () => !!beforeDocument.ifcSource && preparedSourceStampKeepsSource(sourceStamp))
      : undefined;
    const applyCarried = (target: SavedWriteTarget) => {
      applyCarriedJsonStamp(target, carriedStamp);
    };
    const savedAt = Date.now();
    set((state) => {
      const revision = currentSource.ifcxReferences ? ++ifcxSaveRevision : undefined;
      stampSaved(state, document, savedAt, revision);
      if (state.activeDocumentId === documentId) {
        applyDestination(state);
        applyPrepared(state);
        applyCarried(state);
        applyKnownTarget(state);
        mergeProjectLiteralCalendarIds(state, literalIds);
        if (unchanged) clearProjectDirty(state);
        return;
      }
      const entry = state.documents.find(document => document.id === documentId);
      if (!entry?.payload) return;
      applyDestination(entry.payload);
      applyPrepared(entry.payload);
      applyCarried(entry.payload);
      applyKnownTarget(entry.payload);
      mergeDocumentLiteralCalendarIds(state, documentId, literalIds);
      if (unchanged) clearDocumentPayloadDirty(state, documentId);
    });
    if (prepared && saveSourceForDocument(get(), documentId)?.ifcSource === prepared.source) {
      rememberSavedOrigin(savedSource.ifcSource, prepared.source);
      runtime.ifcSaveCompute?.finishRename?.(documentId, prepared.source);
    }
    const refs = savedSource.ifcxReferences;
    const copy = refs && ifcxCopies.get(refs);
    if (unchanged && copy && 'matches' in copy && copy.matches(savedSource)) {
      const saved = saveSourceForDocument(get(), documentId);
      if (saved && saved.ifcxReferences === refs) copy.matches = unchangedSaveFields(saved);
    }
    return unchanged;
  };

  const trackSave = <T,>(requested: DocumentContentRef, save: Promise<T>): Promise<T> => {
    const start = get();
    const before = saveSourceForDocument(start, requested.id)?.ifcxReferences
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

  const confirmForeignChanges = async (state: AppState, write: IfcOutput, file: string | null, canAsk = true): Promise<boolean> => {
    if (!write.prepared) return true;
    const question = foreignChangesQuestionFor(write.prepared, state.ui.foreignChangesQuestion, file);
    if (!question) return true;
    if (!canAsk) return notifyUnperformedSave(state);
    return await confirmForeignChangesWrite(write.prepared, question) && !refuseChangedDocumentWrite(state, write);
  };

  let saveAttemptSequence = 0;
  const writeActiveDocument = (requested: DocumentContentRef, onTurn: () => void, waitForOpening: boolean): Promise<boolean> => runProjectFileWrite(async () => {
    onTurn();
    const documentId = requested.id;
    const app = get();
    const source = saveSourceForDocument(app, documentId);
    if (!source || !sameDocumentContent(app, requested)) {
      app.notify(SAVE_CHANGED_NOTICE);
      return false;
    }
    const sleeping = app.activeDocumentId !== documentId;
    const before = sleeping ? { ...app, ...source, activeDocumentId: documentId } : app;
    const target = saveTargetRef(before);
    if (sleeping && (target?.kind !== 'site' || !before.siteFileVersion || !siteStorageAvailable())) {
      return notifyUnperformedSave(before);
    }
    const existingOnly = otherDocumentAutoSaveQuestion(app.ui, documentId);
    if (existingOnly && (!target || target.kind === 'site' || hasForeignContent(before.ifcSource) || before.ifcxReferences)) {
      return sleeping ? notifyUnperformedSave(before) : false;
    }
    if (refuseForeignDocumentWrite(before)) return false;
    if (!(await settleIfcSchemaQuestion(before, !sleeping))) return false;
    if (!(await settleDependentAnchors(sleeping ? before : get(), !sleeping))) return false;
    const live = get();
    if ((!sleeping && live.activeDocumentId !== documentId) || !sameDocumentContent(live, requested)) {
      live.notify(SAVE_CHANGED_NOTICE);
      return false;
    }
    const state = sleeping ? before : live;
    const captured = captureRecoveryState();
    if (refuseForeignDocumentWrite(state)) return false;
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
      let ownPath: Extract<FileRef, { kind: 'path' }> | null = null;
      let ownBrowserTarget: Promise<{ ref: Extract<FileRef, { kind: 'handle' }>; content: SourceTargetContent } | null> | undefined;
      let handleRefused = false;
      if (!hasForeignContent(state.ifcSource) && ref?.kind === 'handle') {
        try { handleRefused = !(await (existingOnly ? canWriteToRefWithoutPrompt(ref) : handleWritePermission(ref))); } catch (err) {
          handleRefused = handleWriteFailed = true;
          notifyWriteError(err);
        }
      }
      if (hasForeignContent(state.ifcSource) && ref && ref.kind !== 'site') {
        if (await documentTargetCheck(state, undefined, true, { securesSources: 'start' })(ref)) return false;
        if (ref.kind === 'path') ownPath = ref;
        else {
          const expected = state.ifcSource!.bytes;
          const firstRead = sourceTargetContent(ref, expected);
          ownBrowserTarget = handleWritePermission(ref).then(async allowed => {
            if (!allowed) return null;
            const first = await firstRead;
            return { ref, content: first === 'unreadable' ? await sourceTargetContent(ref, expected) : first };
          });
        }
      }
      const speculation = ownBrowserTarget && new AbortController();
      const held: Parameters<AppState['notify']>[0][] = [];
      const hold = speculation ? (notice: Parameters<AppState['notify']>[0]) => { held.push(notice); } : undefined;
      const preparing = prepareDocumentWrite(state, buildWriteIFCInput(state, 'merge'), undefined, undefined, waitForOpening,
        speculation?.signal, hold).then(write => ({ write }), (error: unknown) => ({ error }));
      if (ownBrowserTarget && state.documents.length > 1) prepareRecoveryForReplacement(documentId);
      let placementStarted = false;
      const placing = ownBrowserTarget && ref?.kind === 'handle'
        ? preparing.then(async outcome => {
          const write = 'write' in outcome ? outcome.write : null;
          if (speculation!.signal.aborted || !write?.prepared?.recoveryPlan || write.prepared.foreignChanges?.length) return [outcome] as const;
          if (refuseChangedDocumentWrite(state, write, false, hold)) return [outcome, false] as const;
          let denied = false;
          placementStarted = true;
          const placed = await replaceOwnHandle(documentId, state, write.prepared, write, ref, failureNoticeKey, async () => {
            const target = await ownBrowserTarget;
            if (!target) denied = true;
            return target?.content === 'same' && !await documentTargetCheck(state, write, true, { securesSources: true })(ref);
          }, hold);
          return [outcome, denied ? undefined : placed] as const;
        })
        : undefined;
      let browserTarget: Awaited<typeof ownBrowserTarget> | undefined;
      try {
        browserTarget = ownBrowserTarget && await ownBrowserTarget;
      } catch (error) {
        speculation!.abort();
        if (placementStarted) await placing;
        throw error;
      }
      if (browserTarget && browserTarget.content !== 'same') {
        speculation!.abort();
        get().notify(ownTargetContentNotice(browserTarget.content));
        if (placementStarted) await placing;
        return false;
      }
      const [prepared, placed] = placing ? await placing : [await preparing, undefined] as const;
      for (const notice of held) get().notify(notice);
      if ('error' in prepared) throw prepared.error;
      if (placed !== undefined) return placed;
      const write = prepared.write;
      const ownHandle = browserTarget?.ref ?? null;
      if (!write || refuseChangedDocumentWrite(state, write)) return false;
      const questionFile = ownPath ? basename(ownPath.path) : ownHandle ? ownHandle.handle.name
        : ref?.kind === 'site' && siteStorageAvailable() ? documentFileName(state) : null;
      if (!(await confirmForeignChanges(state, write, questionFile, !sleeping))) return false;
      const ownVerified = ref && !handleRefused && !write.prepared ? verifiedKnownTarget(start, ref, state.ifcSource) : null;
      const bomData = ownBomVersion && !handleRefused && !write.prepared ? withUtf8Bom(writerData(write)) : null;
      const bomHashing = bomData && write.bytes !== undefined ? writtenFingerprint(state, format, write, bomData)?.() ?? null : null;
      if (ref && await documentTargetCheck(state, write, true, {
        leaveContentToKnownTarget: !!ownVerified, ownKnown: ownVersion, securesSources: !!write.prepared,
      })(ref)) return false;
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
        if (!write.prepared && !saved.conflictCopy && plainPlanWrite(state, format)) plainTargetAt(ref, siteStamp(ref.id, saved.version));
        return commitSavedDocument(snapshotContent(state), state, {
          filePath: state.filePath ?? saved.name, fileHandle: null, siteFileId: ref.id, siteFileVersion: saved.version, fileFormat: format,
        }, write.prepared, false, null, saved.name);
      }
      if (sleeping) return notifyUnperformedSave(state);
      if (ref && !handleRefused && !(write.prepared && ref.kind === 'handle')) {
        let targetUntouched = false;
        try {
          let stable = false;
          const guardedKnown = !ownVerified && !write.prepared && ref.kind !== 'site' ? guardedKnownTarget(start, ref) : null;
          const settling = ownVerified && ref.kind !== 'site'
            ? stillWrittenKnownTarget(ownVerified, ref).then(same => { stable = same; }, () => undefined)
            : guardedKnown ? changedKnownTarget(() => start, guardedKnown, ref).then(change => { stable = change === null; }, () => undefined)
              : null;
          const refusedTarget = async (): Promise<boolean> => {
            if (ownVerified && await documentTargetCheck(state, write, true, { ownKnown: ownVersion })(ref)) return true;
            const known = write.prepared ? null : guardedKnownTarget(start, ref);
            return !!known && await refuseChangedKnownTarget(ref, known, start);
          };
          if (!settling && (ownVerified || (!write.prepared && guardedKnownTarget(start, ref))) && await refusedTarget()) return false;
          if (refuseChangedDocumentWrite(state, write)) return false;
          const fingerprintLater = bomData ? (bomHashing ? () => bomHashing : writtenFingerprint(state, format, write, bomData))
            : writtenFingerprint(state, format, write);
          const place = async (pending: Promise<void> | null) => {
            const last = lastWriteCheck(state, write);
            let unsettled = false;
            let reached = false;
            const refuse = Object.assign(() => {
              reached = true;
              return (unsettled = pending !== null && !stable) || last.refuse();
            }, pending ? { ready: pending } : {});
            const placed: StampOut | null = fingerprintLater ? { from: Date.now() } : null;
            try {
              const saved = write.prepared
                ? await saveNewBytesToRef(ref, write.prepared.bytes, refuse)
                : await saveToRef(ref, bomData ?? writerData(write), refuse, ref.kind === 'handle', placed);
              return { saved, placed, refused: last.refused, unsettled };
            } catch (error) {
              if (pending) await pending;
              targetUntouched = !reached;
              if (!reached && pending !== null && !stable && await refusedTarget()) return null;
              throw error;
            } finally {
              if (pending) await pending;
            }
          };
          await markSaveBeforePlacement(documentId, captured, ref, write.prepared ? write.prepared.bytes : bomData ?? writerData(write));
          let round = await place(settling);
          if (round === null) return false;
          if (round.unsettled) {
            if (await refusedTarget()) return false;
            if (refuseChangedDocumentWrite(state, write)) return false;
            round = await place(null);
            if (round === null) return false;
          }
          const { saved, placed } = round;
          if (round.refused()) return false;
          if (saved) {
            const hashing = fingerprintLater?.() ?? null;
            const fingerprint = hashing instanceof Promise ? await hashing : hashing;
            fingerprintPlaced(fingerprint, placed);
            return commitSavedDocument(snapshotContent(state), state, undefined, write.prepared, false, fingerprint,
              ref.kind === 'site' ? undefined : localTargetName(ref));
          }
        } catch (err) {
          if (ref.kind === 'path' && !targetUntouched) get().forgetKnownTargetFingerprint(documentId);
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
      const hashing = writtenFingerprint(state, format, write)?.() ?? null;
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
      if (!isTauri() && !activeVariant(state) && (!handleWriteFailed || outcome.viaDownload)) {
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
    } finally {
      if (state.ifcSource?.foreign) runtime.ifcSaveCompute?.finishRename?.(documentId);
    }
  }, () => false);

  const saveActiveDocumentAs = (): Promise<void> => {
    const requested = documentContentOf(get(), get().activeDocumentId)!;
    return afterSourceSettled(get, requested.id,
      () => trackSave(requested, runProjectFileWrite(() => saveDocumentAsOnTurn(requested), () => undefined)));
  };
  const saveDocumentAsOnTurn = async (requested: DocumentContentRef): Promise<void> => {
    const before = get();
    const startDocumentId = before.activeDocumentId;
    if (!sameDocumentContent(before, requested)) {
      before.notify(SAVE_CHANGED_NOTICE);
      return;
    }
    if (startDocumentId !== requested.id) {
      const source = saveSourceForDocument(before, requested.id);
      if (source) notifyUnperformedSave(source);
      return;
    }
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
    const captured = captureRecoveryState();
    const documentId = state.activeDocumentId;
    if (documentId !== startDocumentId || !sameDocumentContent(state, requested)) return;
    if (missingSourceSaveAs) {
      if (!missingSourceSaveAsAllowed(state) || state.foreignSourceMark !== before.foreignSourceMark
        || state.ifcSource !== before.ifcSource) return;
    } else if (refuseForeignDocumentWrite(state)) return;
    let siteName: string | null = null;

    try {
      const defaultName = state.filePath ? newTargetName(state, state.filePath) : proposedPlanName(state, attemptFormat(state));
      const typeChoice = isTauri();
      const saveDesktop = async (write: IfcOutput | null) => {
        const saved = await saveAsOnDesktop(documentId, state, write, defaultName, missingSourceSaveAs, typeChoice, captured);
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
      const ownHashing = writtenFingerprint(state, own.format, write)?.() ?? null;
      const path = typeChoice ? await pickSavePath(defaultName, saveAsFileFilters(own.format)) : null;
      if (typeChoice && !path) return;
      const attempt = path ? await saveAsInFormat(state, own, path) : own;
      if (!attempt) return;
      if (path) await markSaveOnOwnPath(documentId, state, captured, path, attempt.write);
      const hashing = attempt === own ? ownHashing : writtenFingerprint(state, attempt.format, attempt.write)?.() ?? null;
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
      if (!activeVariant(state)) noticeIfDownloaded(outcome);
    } catch (err) {
      if (siteName !== null) {
        notifySiteSaveError(err, siteName);
        return;
      }
      console.error('Save As failed:', err);
      get().notify(newTargetWriteNotice(err)
        ?? { severity: 'error', messageKey: 'notifications.saveFailed', detail: saveErrorDetail(err) });
    } finally {
      if (state.ifcSource?.foreign) runtime.ifcSaveCompute?.finishRename?.(documentId);
    }
  };

  const saveDocumentBackup: FileSlice['saveDocumentBackup'] = async id => {
    try {
      runtime.finishPendingTextEdits();
      const requested = documentContentOf(get(), id);
      if (!requested) return null;
      await untilSourceSettled(get, () => id);
      const app = get(), fields = saveSourceForDocument(app, id);
      if (!fields || !sameDocumentContent(app, requested) || saveQuestionOpen(app.ui, id)) return null;
      const state = app.activeDocumentId === id ? app : { ...app, ...fields, activeDocumentId: id };
      const unchanged = unchangedDocument(app, id);
      const stale = () => {
        if (unchanged(get()) && !ifcFullWriteBlocked({ ...state, ui: get().ui })) return false;
        get().notify(SAVE_CHANGED_NOTICE);
        return true;
      };
      if (refuseForeignDocumentWrite(state)) return null;
      const format = state.fileFormat;
      if (state.xerArchiveIssue || state.ifcUnreadableJson?.length || ifcSchemaBlocksSilentWrite(state.project, state.ifcSource)
        || (format === 'ifcx' ? carriesXerImport(state) || hasForeignContent(state.ifcSource) : state.ifcxReferences)) {
        notifyUnperformedSave(state);
        return null;
      }
      return await runProjectFileWrite(async () => {
        if (stale()) return null;
        const write = await shared.prepareAppIfcWrite(state, buildWriteIFCInput(state, 'merge'), undefined,
          format === 'ifcx' ? format : undefined, computeForDocument(runtime.ifcSaveCompute, id));
        if (!write || stale()) return null;
        if (writtenForeignChangeCount(write.prepared)) {
          notifyUnperformedSave(state);
          return null;
        }
        const check = documentTargetCheck(state, write, false, { openDocumentsExcept: null });
        const name = boundedCopyName(suggestedFileBase(state) + ' - backup', format);
        const saved = await saveNewBytesDialog(name, writeBytes(write), documentFileFilters(format), {
          refuseTarget: async target => stale() || await check(target) || stale(),
          refuseDownload: stale, refuseBeforePlace: stale,
        });
        if (!saved || stale()) return null;
        return saved.viaDownload ? { name: saved.name, viaDownload: true } : { name: saved.name };
      }, () => null);
    } catch (error) {
      get().notify(newTargetWriteNotice(error) ?? { severity: 'error', messageKey: 'notifications.saveFailed', detail: saveErrorDetail(error) });
      return null;
    }
  };

  const waitingSaves = new Map<string, Promise<boolean>>();
  const saveActiveDocument = (expectedDocumentId?: string): Promise<boolean> => {
    const requested = documentContentOf(get(), expectedDocumentId ?? get().activeDocumentId);
    if (!requested) return Promise.resolve(false);
    return afterSourceSettled(get, requested.id, () => saveSettledDocument(requested, expectedDocumentId === undefined));
  };
  const saveSettledDocument = (requested: DocumentContentRef, waitForOpening: boolean): Promise<boolean> => {
    if (saveQuestionOpen(get().ui, requested.id)) return Promise.resolve(false);
    const key = `${requested.id}\\u0000${requested.content}`;
    const waiting = waitingSaves.get(key);
    if (waiting) return waiting;
    const forget = () => { if (waitingSaves.get(key) === save) waitingSaves.delete(key); };
    const save: Promise<boolean> = trackSave(requested, writeActiveDocument(requested, forget, waitForOpening));
    waitingSaves.set(key, save);
    void save.then(forget, forget);
    return save;
  };

  return {
    saveFile: async () => { await saveActiveDocument(); },
    saveDocumentBackup,
    saveFileForDocument: (documentId) => saveActiveDocument(documentId),
    saveFileAs: async () => {
      if (siteQuestionOpen()) return;
      await saveActiveDocumentAs();
    },
    confirmForeignChangesWrite,
    commitSavedDocument,
    settleFingerprintAfterExport: (documentId, written) => {
      const documentFields = (s: AppState) => s.activeDocumentId === documentId ? s
        : s.documents.find(document => document.id === documentId)?.payload;
      const content = documentContentOf(get(), documentId);
      const current = documentFields(get());
      const autoSave = current?.knownTargetFingerprint?.autoSave;
      if (!autoSave && !ifcForeignContentEnabled(get().ui.featureFlags)) return undefined;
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
          if (!target || !now || !sameFileRefSync(now, own) || !sameDocumentContent(s, content)) return;
          target.knownTargetFingerprint = { sha256, byteLength: bytes.byteLength, origin: 'written', ...bomMark(bytes), ...(autoSave ? { autoSave } : {}) };
          clearChangedOnDisk(s, documentId);
        });
      })();
    },
    forgetKnownTargetFingerprint: (documentId) => {
      set((state) => {
        if (state.activeDocumentId === documentId) {
          clearKnownTargetFingerprint(state);
          return;
        }
        clearDocumentKnownTargetFingerprint(state, documentId);
      });
    },
    recordLiteralCalendarsWritten: (documentId, ids) => {
      set((state) => {
        if (state.activeDocumentId === documentId) {
          mergeProjectLiteralCalendarIds(state, ids);
          return;
        }
        mergeDocumentLiteralCalendarIds(state, documentId, ids);
      });
    },
  };
}
