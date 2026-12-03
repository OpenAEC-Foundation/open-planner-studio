import {
  canWriteToRefWithoutPrompt, fileIdentityFs, handleWritePermission, knownTargetContent, localTargetName, pickSavePath, pickSaveTarget,
  readBytesFromRef, sameFileRefSync, saveDataDialog,
  saveDataToPath, saveNewBytesDialog, saveNewBytesToRef, saveTargetRef, saveToRef, sourceTargetContent, writeTargetReaders,
  type FileRef, type PickedSaveTarget, type SaveOutcome, type SaveTargetCheck,
} from '@/services/fileAccess';
import { compareFilePaths, type FileIdentity } from '@/services/fileAccess/fileIdentity';
import type { SourceTargetContent } from '@/services/fileAccess/sourceTargetContent';
import { ownPathReplaceNotices, replaceOwnHandleWithRecovery, replaceOwnPathWithRecovery } from '../../ownFileReplace';
import { isSiteConflict, siteErrorMessage, siteStorageAvailable } from '@/services/fileAccess/siteHost';
import { saveNewSiteFile, saveNewSiteFileBytes, saveSiteFileVersion, saveSiteFileVersionBytes } from '@/services/fileAccess/siteBackend';
import { askSiteSave } from '@/services/fileAccess/siteDialogs';
import { refusalNotice } from '@/state/refusalNotice';
import { ifcForeignContentEnabled, ifcxEnabled } from '@/utils/featureFlags';
import { versionGuarded } from '../../versionGuard';
import {
  IFC_FOREIGN_NEW_TARGET_ONLY_NOTICE, IFC_FOREIGN_REPLACE_BLOCKED_NOTICE, IFC_FOREIGN_REPLACE_NOT_RECORDED_NOTICE, IFC_FOREIGN_TARGET_CHANGED_NOTICE,
  IFC_FOREIGN_TARGET_GONE_NOTICE, IFC_FOREIGN_TARGET_OPEN_IN_TAB_NOTICE, IFC_FOREIGN_TARGET_SAVE_NOTICE, IFC_UNREADABLE_TARGET_SAVE_NOTICE,
  compareOtherDocumentDesktopTargets, downloadCopyNotice, ifcFullWriteBlocked, ifcWriteBlockedNotice, isIfcxModelPath, newTargetWriteNotice, refusedTargetIdentity, refusedWriteTarget,
} from '../../ifcForeignGuard';
import { askPlanOnly, type PlanOnlyConfirmation } from '@/services/ifc/planOnlyQuestion';
import { foreignSourceMarkFor } from '@/services/ifc/foreign/foreignSourceMark';
import { hasBuildingModel, hasForeignContent, type PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import { foreignChangesQuestionFor, notifyForeignChangesWritten } from '../../foreignChangesWrittenNotice';
import { askForeignChanges, type ForeignChangesQuestion } from '@/services/ifc/foreignChangesQuestion';
import { saveForeignChangesQuestion } from '@/utils/settingsStore';
import { castDraft } from 'immer';
import {
  bomMark, computeForDocument, planOnlyQuestionApplies, withUtf8Bom, writtenFingerprint, type IfcOutput, type IfcOutputCompute,
} from '../../prepareIfcOutput';
import { ByteWriteError } from '@/services/fileAccess/byteWrite';
import { capturedTargetReaders, type TargetReaders } from '@/services/fileAccess/foreignSourceTarget';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { changeSaving, clearChangedOnDisk, documentContentOf, ifcxSaveRevisionOf, sameDocumentContent, stampSaved, type DocumentContentRef } from '../../documentSaveState';
import { otherDocumentAutoSaveQuestion, saveQuestionOpen } from '@/state/blockingDialogs';
import { askIfcSchema, ifcSchemaQuestionFor } from '@/services/ifc/ifcSchemaQuestion';
import { tightAnchorsIfSaved } from '../../dependentCandidates';
import { askDependentAnchors } from '../../dependentAnchorQuestion';
import { applyIfcSchemaChoice } from '../../ifcSchemaChoice';
import { browserSaveNotice } from '../../browserSaveNotice';
import { basename, ensureExtension } from '@/utils/filePath';
import {
  documentFileFilters, fileNameWithFormat, formatOfName, IFCX_NAME_MISMATCH_NOTICE, ifcxInputWithoutXerArchive, nameFitsFormat, namesFollowFormat, nameWithFormat,
  outputFormat, saveAsFileFilters, type DocumentFileFormat,
} from '../../ifcxGuard';
import { literalCalendarIdsWritten, mergeLiteralCalendarIds, rememberLiteralCalendarsWritten } from '../../savedLiteralCalendars';
import {
  changedKnownTarget, contentLeftToKnownTarget, desktopPeerWriteProtection, guardedKnownTarget, openedTargetFingerprint,
  replacementVersionContent, stillWrittenKnownTarget, writtenKnownTarget, type KnownTargetState,
} from '../../knownTargetGuard';
import { buildWriteIFCInput, sameIFCSource, unchangedSaveFields, type IFCSaveSource, type IFCWriteInput } from '../../ifcSaveInput';
import { flushRecoveryNow } from '@/services/recovery/recoveryFlush';
import { beginQueuedDesktopPlacement, runProjectFileWrite } from '@/services/fileAccess/writeCoordinator';
import { isTauri } from '@/utils/platform';
import { ifcxModelSession } from '@/services/ifc/ifcxModelSession';
import { writerOutput } from '@/services/ifc/saveWorker/ifcSaveProtocol';
import { sameOwnIfcxContent } from '@/services/ifc/ifcx/ifcxInput';
import { saveErrorDetail, siteSaveDefaultName } from './exportImport';
import { suggestedFileBase, type FileSliceShared, type SaveAsAttempt, type SaveDestination } from './shared';
import type { FileSlice } from './index';
import type { AppState } from '../../appStore';
import type { NotifyInput } from '../types';
import type { TargetFingerprint, WrittenTargetFingerprint } from '../../documentContract';

type IfcxDroppedKey = 'xerImportMetadata' | 'xerSourceArchive' | 'xerSourceProjectId';

export type FileSaveFlow = Pick<FileSlice,
  'saveFile' | 'saveFileForDocument' | 'saveFileAs' | 'confirmForeignChangesWrite' | 'commitSavedDocument'
  | 'settleFingerprintAfterExport' | 'forgetKnownTargetFingerprint' | 'recordLiteralCalendarsWritten'
>;

type DesktopTarget = Extract<FileRef, { kind: 'path' }>;

interface QueuedDesktopCheck {
  verify: () => Promise<boolean>;
  refuse: () => boolean;
  protectPeers: () => void;
}

export function createFileSaveFlow(shared: FileSliceShared): FileSaveFlow {
  const {
    runtime, set, get,
    refuseIfcxWithoutFlag, refuseForeignDocumentWrite, writerData, ifcxCopies, SAVE_CHANGED_NOTICE, snapshotContent,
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
  const attemptFormat = (state: AppState): DocumentFileFormat => outputFormat(state, state.ui.featureFlags);
  const newTargetName = (state: AppState, name: string): string =>
    namesFollowFormat(state, state.ui.featureFlags) ? nameWithFormat(name, attemptFormat(state)) : name;
  const siteDefaultName = (state: AppState): string => namesFollowFormat(state, state.ui.featureFlags)
    ? ensureExtension(newTargetName(state, documentFileName(state)), attemptFormat(state)) : siteSaveDefaultName(state);

  const missingSourceSaveAsAllowed = (state: Parameters<typeof ifcFullWriteBlocked>[0]) =>
    planOnlyQuestionApplies(state, 'missingSourceSaveAs');
  const prepareDocumentWrite = async (
    state: AppState, input: IFCWriteInput,
    planOnly?: PlanOnlyConfirmation, format: DocumentFileFormat = attemptFormat(state),
  ): Promise<IfcOutput | null> => {
    if (state.ifcxReferences && format === 'ifc' && planOnly?.reason !== 'ifcxModelSaveAsIfc') {
      get().notify(refusalNotice({ messageKey: 'ifcx.model.saveAsIfc', dedupeKey: 'ifcx-model-save-ifc' }));
      return null;
    }
    const refs = format === 'ifcx' ? state.ifcxReferences : null;
    const copy = refs && ifcxCopies.get(refs);
    const worker = computeForDocument(runtime.ifcSaveCompute, state.activeDocumentId);
    const reuse: IfcOutputCompute | undefined = copy && worker
      ? async (job, stop) => {
        if (job.kind !== 'writer') return worker(job, stop);
        if ('matches' in copy) return copy.matches(state) ? copy.output : worker(job, stop);
        const calculated = await worker(job, stop);
        return !calculated.prepared && sameOwnIfcxContent(new TextDecoder().decode(copy.openedBytes), calculated.content)
          ? writerOutput(copy.openedBytes, calculated.literalCalendarIds, copy.sha256) : calculated;
      }
      : worker;
    const write = await shared.prepareAppIfcWrite(state, input, planOnly, format, reuse);
    if (write && !write.prepared) {
      rememberLiteralCalendarsWritten(state, write.literalCalendarIds);
      if (refs?.modelSource) ifcxCopies.set(refs, { matches: unchangedSaveFields(state), output: write });
    }
    return write;
  };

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

  const lastWriteCheck = (snapshot: AppState, write: IfcOutput, refuseUncomparedTarget?: () => boolean) => {
    let refused = false;
    return {
      refuse: () => (refused = refuseChangedDocumentWrite(snapshot, write) || refuseUncomparedTarget?.() === true),
      refused: () => refused,
    };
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
    ref: DesktopTarget, failureNoticeKey: string, queued?: QueuedDesktopCheck,
  ): Promise<boolean> => {
    let committed = false;
    const targetCheck = documentTargetCheck(state, write, true);
    try {
      const result = await replaceOwnPathWithRecovery({
        documentId, path: ref.path, prepared,
        source: { bytes: state.ifcSource!.bytes, sha256: state.ifcSource!.sha256 },
        stopBeforeWrite: () => targetCheck(ref),
        verifyBeforeDisplace: queued?.verify,
        refuseBeforePlace: () => refuseChangedDocumentWrite(state, write) || queued?.refuse() === true,
        replaceAllowed: queued && (() => !queued.refuse()),
        commit: () => {
          queued?.protectPeers();
          committed = commitSavedDocument(snapshotContent(state), state, undefined, prepared, false, null, localTargetName(ref));
        },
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
    written: WrittenTargetFingerprint | null = null,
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
    const applyKnownTarget = (target: Pick<AppState, keyof SaveDestination | 'knownTargetFingerprint' | 'queuedSaveTarget'>) => {
      target.knownTargetFingerprint = onOwnFile(target, written?.queuedOnlyRef ? null : fingerprint);
      const ref = saveTargetRef(target);
      const protectedPeer = ref && desktopPeerWriteProtection(target, ref);
      const queuedRef = written?.queuedOnlyRef;
      if (protectedPeer && ref?.kind === 'path') {
        target.queuedSaveTarget = fingerprint ? { ref, fingerprint, verifyOnWrite: true } : protectedPeer;
      } else {
        target.queuedSaveTarget = written && ref && queuedRef && sameFileRefSync(queuedRef, ref)
          ? { ref: queuedRef, fingerprint: written } : null;
      }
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

  const confirmForeignChanges = async (state: AppState, write: IfcOutput, file: string | null, canAsk = true): Promise<boolean> => {
    if (!write.prepared) return true;
    const question = foreignChangesQuestionFor(write.prepared, state.ui.foreignChangesQuestion, file);
    if (!question) return true;
    if (!canAsk) return notifyUnperformedSave(state);
    return await confirmForeignChangesWrite(write.prepared, question) && !refuseChangedDocumentWrite(state, write);
  };

  const queuedDesktopCheck = (
    target: DesktopTarget, state: AppState, previous: TargetFingerprint, next: TargetFingerprint,
  ): QueuedDesktopCheck => {
    type Compared = Awaited<ReturnType<typeof compareOtherDocumentDesktopTargets>>;
    let different: Extract<Compared, { comparison: 'different' }> | null = null;
    let peers: { document: DocumentContentRef; ref: DesktopTarget; binding?: FileIdentity }[] = [];
    return {
      verify: async () => {
        const observed = get();
        const compared = await compareOtherDocumentDesktopTargets(observed, target, fileIdentityFs, state.activeDocumentId, previous, next);
        if (compared.comparison === 'same') {
          get().notify(IFC_FOREIGN_TARGET_OPEN_IN_TAB_NOTICE);
          return false;
        }
        const content = await knownTargetContent(target, previous);
        if (content !== 'same') {
          get().notify(ownTargetContentNotice(content));
          return false;
        }
        if (compared.comparison !== 'different') return notifyUnperformedSave(state);
        different = compared;
        peers = compared.peers.flatMap(({ id, ref, binding }) => {
          const document = documentContentOf(observed, id);
          return document ? [{ document, ref, binding }] : [];
        });
        return true;
      },
      refuse: () => {
        if (movedOwnTarget(state, target)) return true;
        const live = get();
        if (different?.stillCovered(live) && peers.every(({ document }) => sameDocumentContent(live, document))) return false;
        notifyUnperformedSave(state);
        return true;
      },
      protectPeers: () => set(draft => {
        for (const { document, ref, binding } of peers) {
          if (!sameDocumentContent(draft, document)) continue;
          const peer = draft.activeDocumentId === document.id ? draft
            : draft.documents.find(entry => entry.id === document.id)?.payload;
          const liveTarget = peer && saveTargetRef(peer);
          if (!peer || !liveTarget || !sameFileRefSync(liveTarget, ref) || desktopPeerWriteProtection(peer, ref)) continue;
          const fingerprint = openedTargetFingerprint(peer, ref);
          peer.queuedSaveTarget = fingerprint
            ? { ref, fingerprint, verifyOnWrite: true }
            : { ref, fingerprint: null, verifyOnWrite: true, binding };
        }
      }),
    };
  };

  const replaceQueuedDesktop = async (
    state: AppState, ref: DesktopTarget, write: IfcOutput, bytes: Uint8Array,
    previous: TargetFingerprint, next: WrittenTargetFingerprint,
  ): Promise<boolean> => {
    const finish = beginQueuedDesktopPlacement();
    try {
      const queued = queuedDesktopCheck(ref, state, previous, next);
      if (!(await queued.verify())) return false;
      const source = await readBytesFromRef(ref);
      if (!source || source.byteLength !== previous.byteLength || await precomputeSha256(source) !== previous.sha256) {
        get().notify(ownTargetContentNotice(source ? 'changed' : 'unreadable'));
        return false;
      }
      const refuse = () => refuseChangedDocumentWrite(state, write) || queued.refuse();
      let committed = false;
      const result = await replaceOwnPathWithRecovery({
        documentId: null, path: ref.path,
        prepared: { bytes, sha256: next.sha256 }, source: { bytes: source, sha256: previous.sha256 },
        stopBeforeWrite: async () => refuse(),
        verifyBeforeDisplace: queued.verify,
        refuseBeforePlace: refuse,
        replaceAllowed: () => !refuse(),
        commit: () => {
          queued.protectPeers();
          committed = commitSavedDocument(snapshotContent(state), state, undefined, write.prepared, false, next, localTargetName(ref));
        },
      });
      for (const notice of ownPathReplaceNotices(result, ref.path)) get().notify(notice);
      if (result.code === 'unknown' || result.code === 'previous-stranded' || result.code === 'target-taken') {
        get().forgetKnownTargetFingerprint(state.activeDocumentId);
      }
      return committed;
    } finally { finish(); }
  };

  let saveAttemptSequence = 0;
  const writeActiveDocument = (requested: DocumentContentRef, onTurn: () => void): Promise<boolean> => runProjectFileWrite(async () => {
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
    if (sleeping && saveTargetRef(before)?.kind === 'handle') return notifyUnperformedSave(before);
    const existingOnly = otherDocumentAutoSaveQuestion(app.ui, documentId);
    if (existingOnly) {
      const ref = saveTargetRef(before);
      if (!ref || ref.kind === 'site' || hasForeignContent(before.ifcSource) || before.ifcxReferences) {
        return sleeping ? notifyUnperformedSave(before) : false;
      }
    }
    if (refuseForeignDocumentWrite(before)) return false;
    if (refuseIfcxWithoutFlag(before)) return false;
    if (!(await settleIfcSchemaQuestion(before, !sleeping))) return false;
    if (!(await settleDependentAnchors(sleeping ? before : get(), !sleeping))) return false;
    const live = get();
    if ((!sleeping && live.activeDocumentId !== documentId) || !sameDocumentContent(live, requested)) {
      live.notify(SAVE_CHANGED_NOTICE);
      return false;
    }
    const state = sleeping ? before : live;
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
      if (sleeping && (!ref || (ref.kind === 'site' && !siteStorageAvailable()))) return notifyUnperformedSave(state);
      const start = knownTargetOf(documentId, state);
      const ownVersion = ref && !hasForeignContent(state.ifcSource) ? guardedKnownTarget(start, ref) : null;
      const ownBomVersion = ownVersion?.utf8Bom ? ownVersion : null;
      let ownHandle: Extract<FileRef, { kind: 'handle' }> | null = null;
      let ownPath: Extract<FileRef, { kind: 'path' }> | null = null;
      let handleRefused = false;
      const mayWriteHandle = existingOnly ? canWriteToRefWithoutPrompt : handleWritePermission;
      if (!hasForeignContent(state.ifcSource) && ref?.kind === 'handle') {
        try { handleRefused = !(await mayWriteHandle(ref)); } catch (err) {
          handleRefused = handleWriteFailed = true;
          notifyWriteError(err);
        }
      }
      if (hasForeignContent(state.ifcSource) && ref && ref.kind !== 'site') {
        if (await documentTargetCheck(state, undefined, true)(ref)) return false;
        if (ref.kind === 'path') ownPath = ref;
        else if (await mayWriteHandle(ref)) {
          const content = await sourceTargetContent(ref, state.ifcSource!.bytes);
          if (content !== 'same') { get().notify(ownTargetContentNotice(content)); return false; }
          ownHandle = ref;
        } else handleRefused = true;
      }
      if (sleeping && handleRefused) return notifyUnperformedSave(state);
      const write = await prepareDocumentWrite(state, buildWriteIFCInput(state, 'merge'));
      if (!write || refuseChangedDocumentWrite(state, write)) return false;
      const questionFile = ownPath ? basename(ownPath.path) : ownHandle ? ownHandle.handle.name
        : ref?.kind === 'site' && siteStorageAvailable() ? documentFileName(state) : null;
      if (!(await confirmForeignChanges(state, write, questionFile, !sleeping))) return false;
      const ownWritten = ref && !handleRefused && !write.prepared ? writtenKnownTarget(start, ref) : null;
      const bomData = ownBomVersion && !handleRefused && !write.prepared ? withUtf8Bom(writerData(write)) : null;
      const bomHashing = bomData && write.sha256 !== undefined ? writtenFingerprint(state.ui.featureFlags, format, write, bomData) : null;
      if (ref && await documentTargetCheck(state, write, true, { leaveContentToKnownTarget: !!ownWritten, ownKnown: ownVersion })(ref)) return false;
      if (ownHandle && write.prepared) return await replaceOwnHandle(documentId, state, write.prepared, write, ownHandle, failureNoticeKey);
      if (ownPath) {
        if (!write.prepared) return false;
        const source = state.ifcSource!;
        const queued = sleeping ? queuedDesktopCheck(ownPath, state,
          { sha256: source.sha256, byteLength: source.bytes.byteLength, origin: 'opened' },
          { sha256: write.prepared.sha256, byteLength: write.prepared.bytes.byteLength, origin: 'written' }) : undefined;
        const finish = queued ? beginQueuedDesktopPlacement() : undefined;
        try {
          if (queued && !(await queued.verify())) return false;
          return await replaceOwnPath(documentId, state, write.prepared, write, ownPath, failureNoticeKey, queued);
        } finally { finish?.(); }
      }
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
          const known = stable || write.prepared || sleeping ? null : guardedKnownTarget(start, ref);
          if (known && await refuseChangedKnownTarget(ref, known, start)) return false;
          if (refuseChangedDocumentWrite(state, write)) return false;
          const data = write.prepared ? write.prepared.bytes : bomData ?? writerData(write);
          const hashing = bomHashing ?? writtenFingerprint(state.ui.featureFlags, format, write, data);
          if (sleeping && ref.kind === 'path') {
            const previous = ownVersion ?? openedTargetFingerprint(state, ref);
            const writeProof = await (hashing ?? writtenFingerprint(state.ui.featureFlags, format, write, data, ref));
            if (!previous || !writeProof) return notifyUnperformedSave(state);
            const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
            return await replaceQueuedDesktop(state, ref, write, bytes, previous, writeProof);
          }
          const protectedPeer = desktopPeerWriteProtection(state, ref);
          const verifyBeforePlace = protectedPeer && ref.kind === 'path' ? async () => {
            const content = await replacementVersionContent(ref, protectedPeer.fingerprint, protectedPeer.binding);
            if (content === 'same') return true;
            get().notify(ownTargetContentNotice(content));
            return false;
          } : undefined;
          const last = lastWriteCheck(state, write);
          const saved = write.prepared
            ? await saveNewBytesToRef(ref, write.prepared.bytes, last.refuse)
            : await saveToRef(ref, data, last.refuse, ref.kind === 'handle', verifyBeforePlace);
          if (last.refused() || (!saved && verifyBeforePlace)) return false;
          if (saved) {
            const fingerprint = await (hashing ?? writtenFingerprint(state.ui.featureFlags, format, write, data, ref));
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

      if (sleeping) return handleWriteFailed ? false : notifyUnperformedSave(state);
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
      const proof = hashing ?? writtenFingerprint(state.ui.featureFlags, format, write, undefined,
        outcome.ref);
      const fingerprint = proof instanceof Promise ? await proof : proof;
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
    const source = saveSourceForDocument(before, requested.id);
    if (!source || !sameDocumentContent(before, requested)) {
      before.notify(SAVE_CHANGED_NOTICE);
      return;
    }
    if (startDocumentId !== requested.id) {
      notifyUnperformedSave(source);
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
      const proof = hashing ?? writtenFingerprint(state.ui.featureFlags, attempt.format, attempt.write, undefined,
        outcome.ref);
      const fingerprint = proof instanceof Promise ? await proof : proof;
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
    const key = `${requested.id}\\u0000${requested.content}`;
    const waiting = waitingSaves.get(key);
    if (waiting) return waiting;
    const forget = () => { if (waitingSaves.get(key) === save) waitingSaves.delete(key); };
    const save: Promise<boolean> = trackSave(requested, writeActiveDocument(requested, forget));
    waitingSaves.set(key, save);
    void save.then(forget, forget);
    return save;
  };

  return {
    saveFile: async () => { await saveActiveDocument(); },
    saveFileForDocument: (documentId) => saveActiveDocument(documentId),
    saveFileAs: async () => {
      if (siteQuestionOpen()) return;
      await saveActiveDocumentAs();
    },
    confirmForeignChangesWrite,
    commitSavedDocument,
    settleFingerprintAfterExport: (documentId, written, destination) => {
      if (!destination || destination.kind === 'site') return undefined;
      const documentFields = (s: AppState) => s.activeDocumentId === documentId ? s
        : s.documents.find(document => document.id === documentId)?.payload;
      const content = documentContentOf(get(), documentId);
      const current = documentFields(get());
      const own = current ? saveTargetRef(current) : null;
      if (!content || !current || !own || own.kind === 'site') return undefined;
      const known = ifcForeignContentEnabled(get().ui.featureFlags) && current.knownTargetFingerprint !== null;
      const desktop = own.kind === 'path' && destination.kind === 'path';
      if (!known && !desktop) return undefined;
      const bytes = typeof written === 'string' ? new TextEncoder().encode(written) : written;
      return (async () => {
        if (known && await sourceTargetContent(own, bytes) !== 'same') return;
        let ownDesktopExport = false;
        if (desktop) {
          ownDesktopExport = sameFileRefSync(own, destination);
          if (!ownDesktopExport) {
            const fs = await fileIdentityFs().catch(() => undefined);
            ownDesktopExport = !!fs && await compareFilePaths(fs, own.path, destination.path) === 'same';
          }
        }
        if (!known && (!ownDesktopExport || await sourceTargetContent(own, bytes) !== 'same')) return;
        const sha256 = await precomputeSha256(bytes);
        set((s) => {
          const target = documentFields(s);
          const now = target ? saveTargetRef(target) : null;
          if (!target || !now || !sameFileRefSync(now, own) || !sameDocumentContent(s, content)) return;
          const fingerprint: TargetFingerprint = { sha256, byteLength: bytes.byteLength, origin: 'written', ...bomMark(bytes) };
          if (known) target.knownTargetFingerprint = fingerprint;
          if (ownDesktopExport) {
            const protection = desktopPeerWriteProtection(target, own);
            target.queuedSaveTarget = protection ? { ref: own, fingerprint, verifyOnWrite: true } : { ref: own, fingerprint };
          }
          clearChangedOnDisk(s, documentId);
        });
      })();
    },
    forgetKnownTargetFingerprint: (documentId) => {
      set((state) => {
        if (state.activeDocumentId === documentId) {
          state.knownTargetFingerprint = null;
          if (!state.queuedSaveTarget?.verifyOnWrite) state.queuedSaveTarget = null;
          return;
        }
        const entry = state.documents.find(document => document.id === documentId);
        if (entry?.payload) {
          entry.payload.knownTargetFingerprint = null;
          if (!entry.payload.queuedSaveTarget?.verifyOnWrite) entry.payload.queuedSaveTarget = null;
        }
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
  };
}
