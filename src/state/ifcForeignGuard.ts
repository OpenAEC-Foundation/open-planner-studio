// #804 fase 1c: de documentroutes schrijven een voorbereide merge naar nieuwe lokale doelen,
// browserdownloads en siteversies met een verplichte basisversie. Ook IFC-export en app-MCP schrijven volledig
// naar nieuwe doelen, zonder documentcommit. Automatisch opslaan schrijft met de flag aan een document met een
// gebouwmodel naar zijn eigen bestand, via de vervanging van Ctrl+S (#804 stap 8, `fileAutoSave.ts`). De andere
// IFC-routes houden de strikte opslagblokkade, en Automatisch opslaan ook met de flag uit. Ontbrekende bronbytes
// blokkeren IFC-opslag, ook met de flag uit. Met de flag aan schrijven alleen na de vraag "alleen de planning"
// planning zonder model naar een ander doel: Opslaan als bij een ontbrekende bron (PR 9e), en Exporteren → IFC
// zonder gebouwmodel en de export met bibliotheek (PR 13).
// Crashherstel naar de herstelopslag gaat wel door, zonder bronbytes.
import { hasBuildingModel, hasForeignContent, type IfcSource } from '@/services/ifc/foreign/ifcSource';
import type { ForeignSourceMark } from '@/services/ifc/foreign/foreignSourceMark';
import type { OwnBomVersion } from '@/services/ifc/foreign/targetForeignScan';
import { ifcxTargetRefusal, isForeignSourceTarget, sameEntry, sameLocalFile, samePath, targetRefusal, type IfcxClassify, type TargetReaders } from '@/services/fileAccess/foreignSourceTarget';
import { ifcForeignContentEnabled, type FeatureFlagValues } from '@/utils/featureFlags';
import { compareWithProtectedPaths, missingTarget, type FileIdentityFs } from '@/services/fileAccess/fileIdentity';
import type { FileRef, PickedSaveTarget, RefuseBeforePlace } from '@/services/fileAccess/fileAccessTypes';
import { ByteWriteError } from '@/services/fileAccess/byteWrite';
import type { DocumentPayload } from './documentContract';
import { refusalNotice } from './refusalNotice';
import { ifcxModelSession } from '@/services/ifc/ifcxModelSession';
import { hasCommittedSourceCopy, requestSourceCopy, type SourceReference } from '@/services/recovery/recoverySourceCopyRequests';
import { flushRecoveryNow } from '@/services/recovery/recoveryFlush';
import type { NotifyInput } from './slices/types';
import { IfcCarriedJsonConflictError, IfcMissingReferenceError } from '@/services/ifc/ifcErrors';

export function ifcWriteErrorDetail(error: unknown): Pick<NotifyInput, 'detailKey' | 'detailParams'> | undefined {
  if (error instanceof IfcMissingReferenceError) {
    return { detailKey: 'notifications.ifcMissingReference', detailParams: { reference: error.referenceKey } };
  }
  if (error instanceof IfcCarriedJsonConflictError) {
    return { detailKey: 'notifications.ifcStructureConflict', detailParams: { property: `${error.pset}.${error.property}` } };
  }
  return undefined;
}

/** De melding bij een geweigerde opslag: een weigering (eigenaarsbesluit 2026-10-17: rood, blijft staan tot het
 *  kruisje). Een herhaling telt op in dezelfde melding. */
export const IFC_FOREIGN_SAVE_BLOCKED_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.ifcForeignSaveBlocked',
  dedupeKey: 'ifc-foreign-save-blocked',
});

/** De bron ontbreekt na crashherstel; het kenmerk kan ook uit een planningsbackup komen. */
export function ifcWriteBlockedNotice(s: Parameters<typeof ifcSaveBlocked>[0] & {
  readonly ui: { readonly featureFlags: Readonly<FeatureFlagValues> };
}): NotifyInput {
  if (!s.foreignSourceMark?.sourceMissing) return IFC_FOREIGN_SAVE_BLOCKED_NOTICE;
  return ifcForeignContentEnabled(s.ui.featureFlags)
    ? refusalNotice({ messageKey: 'notifications.ifcForeignSourceMissing', dedupeKey: 'ifc-foreign-source-missing' })
    : refusalNotice({ messageKey: 'notifications.ifcForeignSourceMissingFlagOff', dedupeKey: 'ifc-foreign-source-missing' });
}

/** Weigert de app IFC-uitvoer van dit document (fase 1a)? Met een `ifcSource` met een vreemd deel, en na crashherstel
 *  van zo'n document zolang de bronbytes ontbreken (#886 fixronde 2, besluit Trias 11 november 2026; ook met de flag
 *  uit: de veilige kant). */
export function ifcSaveBlocked(s: {
  readonly ifcSource: IfcSource | null;
  readonly foreignSourceMark: ForeignSourceMark | null;
}): boolean {
  return hasForeignContent(s.ifcSource) || s.foreignSourceMark?.sourceMissing === true;
}

/** Documentopslag en IFC-export (ook de export met bibliotheek) gaan met de flag aan door de bewaakte voorbereiding.
 * Automatisch opslaan gebruikt deze toets sinds #804 stap 8 ook (`fileAutoSave.ts`). Paneel, hersteldoel en de
 * dev-bridge houden de strikte `ifcSaveBlocked` hierboven. */
export function ifcFullWriteBlocked(s: Parameters<typeof ifcSaveBlocked>[0] & {
  readonly ui: { readonly featureFlags: Readonly<FeatureFlagValues> };
}): boolean {
  return s.foreignSourceMark?.sourceMissing === true
    || (hasForeignContent(s.ifcSource) && !ifcForeignContentEnabled(s.ui.featureFlags));
}

export const IFC_FOREIGN_REPLACE_BLOCKED_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.ifcForeignReplaceBlocked', dedupeKey: 'ifc-foreign-replace-blocked',
});
export const IFC_FOREIGN_TARGET_CHANGED_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.ifcForeignTargetChanged', dedupeKey: 'ifc-foreign-target-changed',
});
export const IFC_FOREIGN_TARGET_GONE_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.ifcForeignTargetGone', dedupeKey: 'ifc-foreign-target-gone',
});
export const IFC_FOREIGN_REPLACE_NOT_RECORDED_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.ifcForeignReplaceNotRecorded', dedupeKey: 'ifc-foreign-replace-not-recorded',
});
export const IFC_FOREIGN_MERGE_REFUSED_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.ifcForeignMergeRefused', dedupeKey: 'ifc-foreign-merge-refused',
});
export function repairedMergeRefusedNotice(records: readonly number[], documentId: string, sourceSha256: string): NotifyInput {
  return refusalNotice({
    messageKey: 'notifications.ifcRepairedMergeRefused', params: { records: records.map(id => `#${id}`).join(', ') },
    dedupeKey: 'ifc-foreign-merge-refused',
    action: { kind: 'savePlanningSeparately', documentId, sourceSha256, labelKey: 'notifications.actions.savePlanningSeparately' },
  });
}

export function savePlanningSeparatelyFits(activeDocumentId: string, activeSourceSha256: string | undefined,
  action: { readonly documentId: string; readonly sourceSha256: string }): boolean {
  return activeDocumentId === action.documentId && activeSourceSha256 === action.sourceSha256;
}
export const IFC_SAVE_WORKER_FAILED_NOTICE: NotifyInput = {
  severity: 'error', messageKey: 'notifications.ifcSaveWorkerFailed', dedupeKey: 'ifc-save-worker-failed', replaceOnDedupe: true,
};

export function downloadCopyNotice(file: string): NotifyInput {
  return {
    severity: 'info', messageKey: 'notifications.ifcForeignDownloadCopy', params: { file },
    dedupeKey: 'ifc-foreign-download-copy', replaceOnDedupe: true,
  };
}

/** Het opslagdoel dat het herstelmanifest bewaart (§4.14). De herstelsnapshot heeft geen bronbytes; met een vreemd deel
 *  zou Ctrl+S na herstel het modelbestand overschrijven met alleen planning. Dan geen doel: opslaan wordt opslaan als.
 *  Zonder vreemd deel precies zoals vóór #804. */
export function recoverySaveTarget(p: {
  readonly ifcSource: IfcSource | null;
  readonly foreignSourceMark: ForeignSourceMark | null;
  readonly filePath: string | null;
  readonly siteFileId: string | null;
  readonly siteFileVersion: string | null;
}): { filePath: string | null; siteFileId: string | null; siteFileVersion: string | null } {
  if (ifcSaveBlocked(p)) return { filePath: null, siteFileId: null, siteFileVersion: null };
  return { filePath: p.filePath, siteFileId: p.siteFileId, siteFileVersion: p.siteFileId ? p.siteFileVersion : null };
}

// Fixronde 1 (BLOKKEERT 2 en 3): het gekozen doel van Opslaan als, Opslaan of een export is het bronbestand van een open
// document met een vreemd deel. Dan schreef de app alleen planning (of CSV, XML, ...) over het modelbestand. Deze
// weigering blijft ook na fase 1c bestaan: dan bewaart Opslaan het vreemde deel wel, maar alleen in het eigen document.

export const IFC_FOREIGN_NEW_TARGET_ONLY_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.ifcForeignNewTargetOnly',
  dedupeKey: 'ifc-foreign-new-target-only',
});

export const IFC_FOREIGN_PLACE_UNKNOWN_NOTICE: NotifyInput = {
  severity: 'error',
  messageKey: 'notifications.ifcForeignPlaceUnknown',
  dedupeKey: 'ifc-foreign-place-unknown',
};

/** De melding bij een fout van de exclusieve byte-ingang naar een nieuwe naam; `null` voor een gewone schrijffout. */
export function newTargetWriteNotice(error: unknown): NotifyInput | null {
  if (!(error instanceof ByteWriteError)) return null;
  if (error.reason === 'create-new') return IFC_FOREIGN_NEW_TARGET_ONLY_NOTICE;
  if (error.reason === 'source-changed') return IFC_FOREIGN_PLACE_UNKNOWN_NOTICE;
  return null;
}

/** De weigering bij Opslaan en Opslaan als: "Kies een ander bestand om op te slaan." */
export const IFC_FOREIGN_TARGET_SAVE_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.ifcForeignTargetSave',
  dedupeKey: 'ifc-foreign-target-save',
});

/** Fixronde 1 van #1019: Opslaan als over een bestaande naam koos een bestand dat in een ander tabblad open staat. */
export const IFC_FOREIGN_TARGET_OPEN_IN_TAB_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.ifcForeignTargetOpenInTab',
  dedupeKey: 'ifc-foreign-target-open-in-tab',
});

export const IFC_FOREIGN_SOURCE_NOT_SECURED_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.ifcForeignSourceNotSecured',
  dedupeKey: 'ifc-foreign-source-not-secured',
});

export const EXPORT_TARGET_OPEN_IN_TAB_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.exportTargetOpenInTab',
  dedupeKey: 'export-target-open-in-tab',
});

/** Review van #1064: een uitvoer zonder de planning (bibliotheek, rapport) koos een bestand dat in een tabblad open
 *  staat, ook het actieve. */
export const EXPORT_TARGET_OPEN_DOCUMENT_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.exportTargetOpenDocument',
  dedupeKey: 'export-target-open-document',
});

export const IFC_EXPORT_CHANGED_WHILE_WAITING_NOTICE = {
  severity: 'error', messageKey: 'notifications.ifcExportChangedWhileWaiting', dedupeKey: 'ifc-export-changed',
} as const;

export const EXPORT_TARGET_OWN_FILE_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.exportTargetOwnFile', dedupeKey: 'export-target-own-file',
});
export const EXPORT_REPLACE_NEW_TARGET_ONLY_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.exportReplaceNewTargetOnly', dedupeKey: 'export-replace-new-target-only',
});
export const EXPORT_REPLACE_TARGET_CHANGED_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.exportReplaceTargetChanged', dedupeKey: 'export-replace-target-changed',
});
export const EXPORT_REPLACE_TARGET_GONE_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.exportReplaceTargetGone', dedupeKey: 'export-replace-target-gone',
});
export const EXPORT_REPLACE_NOT_RECORDED_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.exportReplaceNotRecorded', dedupeKey: 'export-replace-not-recorded',
});

export function exportNewTargetWriteNotice(error: unknown): NotifyInput | null {
  return error instanceof ByteWriteError && error.reason === 'create-new' ? EXPORT_REPLACE_NEW_TARGET_ONLY_NOTICE : newTargetWriteNotice(error);
}

/** De weigering bij een export: "Kies een ander bestand om naar te exporteren." */
export const IFC_FOREIGN_TARGET_EXPORT_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.ifcForeignTargetExport',
  dedupeKey: 'ifc-foreign-target-export',
});

/** De weigering van AutoSave (fixronde 2): "Automatisch opslaan is gestopt: … Kies een ander bestand om op te slaan."
 *  AutoSave toont hem één keer per document per sessie (`fileAutoSave.ts`). */
export const IFC_FOREIGN_TARGET_AUTOSAVE_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.ifcForeignTargetAutoSave',
  dedupeKey: 'ifc-foreign-target-autosave',
});

// Review van #870 (besluit Trias, wrakko 10 november 2026): een bestaand STEP-doel waarin de grammatica van ISO 10303-21
// geen datasectie vindt (`targetRefusal` 'unreadable'). De app kan niet zien of er een model in staat, dus schrijft hij
// er niet over. Dezelfde drie routes als hierboven.
export const IFC_UNREADABLE_TARGET_SAVE_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.ifcUnreadableTargetSave',
  dedupeKey: 'ifc-unreadable-target-save',
});
export const IFC_UNREADABLE_TARGET_EXPORT_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.ifcUnreadableTargetExport',
  dedupeKey: 'ifc-unreadable-target-export',
});
export const IFC_UNREADABLE_TARGET_AUTOSAVE_NOTICE: NotifyInput = refusalNotice({
  messageKey: 'notifications.ifcUnreadableTargetAutoSave',
  dedupeKey: 'ifc-unreadable-target-autosave',
});

/** De kenmerken van alle open documenten die uit een bestand met een vreemd deel kwamen (ook na crashherstel). */
export function openForeignSourceMarks(s: {
  getOpenDocumentPayloads(): readonly { readonly payload: Pick<DocumentPayload, 'foreignSourceMark'> }[];
}): ForeignSourceMark[] {
  const out: ForeignSourceMark[] = [];
  for (const { payload } of s.getOpenDocumentPayloads()) if (payload.foreignSourceMark) out.push(payload.foreignSourceMark);
  return out;
}

/**
 * Is `target` het bronbestand van een open document met een vreemd deel? Zonder zo'n document (het gewone geval) geen
 * werk: geen bestandsidentiteit, geen lezen van het doel.
 */
export async function isOpenForeignSourceTarget(
  s: Parameters<typeof openForeignSourceMarks>[0],
  target: FileRef,
  identityFs: () => Promise<FileIdentityFs | undefined>,
): Promise<boolean> {
  const marks = openForeignSourceMarks(s);
  if (marks.length === 0) return false;
  let fs: FileIdentityFs | undefined;
  try {
    fs = target.kind === 'path' ? await identityFs() : undefined;
  } catch {
    fs = undefined;
  }
  return isForeignSourceTarget(target, marks, fs ? { identityFs: fs } : {});
}

/** Is het bestaande bestand op `path` het bestand van een open document (niet `exceptDocumentId`), ook een gewone
 *  planning zonder vreemd deel (die heeft geen bronkenmerk)? Dezelfde padvergelijking als de bronkenmerken
 *  (`sameLocalFile`: hetzelfde pad of dezelfde bestandsidentiteit, dus ook via een link). Staat er op `path` geen bestand
 *  meer (buiten de app verwijderd), dan is de naam vrij, ook als een ander tabblad hem nog onthoudt (fixronde 2 van
 *  #1019). */
async function isOpenDocumentPath(
  s: Pick<WriteTargetState, 'getOpenDocumentPayloads'>, path: string, identityFs: () => Promise<FileIdentityFs | undefined>,
  exceptDocumentId: string | null,
): Promise<boolean> {
  return (await openDocumentIdForPath(s, path, identityFs, exceptDocumentId)) !== null;
}

/** Het id van het open document (niet `exceptDocumentId`) dat het bestaande bestand op `path` als bestand heeft, of
 *  `null`. De vergelijking van `isOpenDocumentPath`; ook voor een bestand dat bij het starten is meegegeven (#1091):
 *  staat het al open, dan wisselt de app naar dat tabblad. */
export async function openDocumentIdForPath(
  s: Pick<WriteTargetState, 'getOpenDocumentPayloads'>, path: string, identityFs: () => Promise<FileIdentityFs | undefined>,
  exceptDocumentId: string | null = null,
): Promise<string | null> {
  const docs = openFileDocuments(s, exceptDocumentId);
  if (docs.length === 0) return null;
  let fs: FileIdentityFs | undefined;
  try { fs = await identityFs(); } catch { fs = undefined; }
  if (fs && await missingFile(fs, path)) return null;
  for (const doc of docs) if (await sameLocalFile(path, doc.path, fs ? { identityFs: fs } : {})) return doc.id;
  return null;
}

/** Synchroon, alleen op de padtekst (`samePath`): het open document met dit pad, of `null`. Voor een controle in
 *  dezelfde stap als het activeren, waar geen `stat` tussen past (#1091). */
export function openDocumentIdForPathText(s: Pick<WriteTargetState, 'getOpenDocumentPayloads'>, path: string): string | null {
  return openFileDocuments(s, null).find((doc) => samePath(path, doc.path))?.id ?? null;
}

/** De open documenten met een lokaal pad als bestand (geen handle, geen site). */
function openFileDocuments(s: Pick<WriteTargetState, 'getOpenDocumentPayloads'>, exceptDocumentId: string | null): { id: string; path: string }[] {
  return s.getOpenDocumentPayloads().flatMap(({ id, payload }) => (
    id !== exceptDocumentId && payload.filePath && !payload.fileHandle && !payload.siteFileId ? [{ id, path: payload.filePath }] : []));
}

/** Staat er aantoonbaar niets op `path`? Een andere fout van `stat` telt als nee: de veilige kant. */
async function missingFile(fs: FileIdentityFs, path: string): Promise<boolean> {
  try { await fs.stat(path); return false; } catch (error) { return missingTarget(error); }
}

async function isOpenIfcxFile(
  s: Pick<WriteTargetState, 'getOpenDocumentPayloads'>, target: Exclude<FileRef, { kind: 'handle' }>,
  identityFs: () => Promise<FileIdentityFs | undefined>,
): Promise<boolean> {
  const ifcx = s.getOpenDocumentPayloads().filter(document => document.payload.fileFormat === 'ifcx');
  if (ifcx.length === 0) return false;
  if (target.kind === 'site') return ifcx.some(document => document.payload.siteFileId === target.id);
  return await openDocumentIdForPath({ getOpenDocumentPayloads: () => ifcx }, target.path, identityFs) !== null;
}

/** De open documenten zonder het document met deze id (`null`: alle). */
function allBut(s: Pick<WriteTargetState, 'getOpenDocumentPayloads'>, documentId: string | null): Pick<WriteTargetState, 'getOpenDocumentPayloads'> {
  return documentId === null ? s : { getOpenDocumentPayloads: () => s.getOpenDocumentPayloads().filter(d => d.id !== documentId) };
}

/** Het eigen lokale bestand van een document (zie de uitzondering "eigen doel" bij `refusedWriteTarget`). */
async function isOwnLocalFile(
  own: Pick<DocumentPayload, 'foreignSourceMark' | 'fileHandle' | 'filePath'>, target: FileRef,
): Promise<boolean> {
  const mark = own.foreignSourceMark!;
  if (target.kind === 'handle') {
    const handle = own.fileHandle;
    return !!handle && !!mark.handle && (handle === target.handle || await sameEntry(handle, target.handle))
      && (mark.handle === handle || mark.handle === target.handle || await sameEntry(mark.handle, target.handle));
  }
  return target.kind === 'path' && !own.fileHandle && own.filePath === target.path && mark.filePath === target.path;
}

let securing: Promise<boolean> | null = null;

function startSecuring(references: readonly SourceReference[]): Promise<boolean> {
  for (const reference of references) requestSourceCopy(reference);
  const round = flushRecoveryNow().then(() => true, (error: unknown) => {
    console.error('Recovery: kon de bron van een ander tabblad niet apart bewaren:', error);
    return false;
  });
  securing = round;
  void round.then(() => { if (securing === round) securing = null; });
  return round;
}

async function securedSources(
  securable: readonly SourceReference[], writer: string | null | undefined, wait = true,
): Promise<boolean> {
  const others = securable.filter(reference => reference.documentId !== writer);
  if (others.every(hasCommittedSourceCopy)) return true;
  if (!wait) {
    void startSecuring(others);
    return true;
  }
  if (securing && await securing && others.every(hasCommittedSourceCopy)) return true;
  return await startSecuring(others) && others.every(hasCommittedSourceCopy);
}

export async function sourceReferencesSecured(
  s: Pick<WriteTargetState, 'getOpenDocumentPayloads' | 'ui'>, target: FileRef, writer: string,
  identityFs: () => Promise<FileIdentityFs | undefined>,
): Promise<boolean> {
  if (target.kind === 'site' || !ifcForeignContentEnabled(s.ui.featureFlags)) return true;
  return securedSources(await sourceOnlyReferences(s, target, writer, identityFs), writer);
}

function hasNoSaveTarget(payload: Pick<DocumentPayload, 'filePath' | 'fileHandle' | 'siteFileId'>): boolean {
  return !payload.filePath && !payload.fileHandle && !payload.siteFileId;
}

async function sourceOnlyReferences(
  s: Pick<WriteTargetState, 'getOpenDocumentPayloads'>, target: Exclude<FileRef, { kind: 'site' }>,
  writer: string | null | undefined, identityFs: () => Promise<FileIdentityFs | undefined>,
): Promise<SourceReference[]> {
  const candidates = s.getOpenDocumentPayloads().filter(({ id, payload }) => (id !== writer || hasNoSaveTarget(payload))
    && payload.foreignSourceMark
    && !payload.foreignSourceMark.sourceMissing && hasForeignContent(payload.ifcSource)
    && payload.ifcSource!.sha256 === payload.foreignSourceMark.sha256);
  if (candidates.length === 0) return [];
  let fs: FileIdentityFs | undefined;
  try { fs = target.kind === 'path' ? await identityFs() : undefined; } catch { fs = undefined; }
  const deps = fs ? { identityFs: fs } : {};
  const out: SourceReference[] = [];
  for (const { id, payload } of candidates) {
    if (!await isForeignSourceTarget(target, [payload.foreignSourceMark!], deps)) continue;
    const holdsTarget = target.kind === 'handle'
      ? !!payload.fileHandle && (payload.fileHandle === target.handle || await sameEntry(payload.fileHandle, target.handle))
      : !!payload.filePath && !payload.fileHandle && !payload.siteFileId && await sameLocalFile(target.path, payload.filePath, deps);
    if (!holdsTarget) out.push({ documentId: id, sha256: payload.ifcSource!.sha256 });
  }
  return out;
}

/** Wat de doelcontrole nodig heeft: de open documenten en de flag. */
interface WriteTargetState {
  getOpenDocumentPayloads(): readonly { readonly id: string; readonly payload: Pick<DocumentPayload,
    'foreignSourceMark' | 'ifcSource' | 'siteFileId' | 'siteFileVersion' | 'fileHandle' | 'filePath' | 'fileFormat'>
    & Partial<Pick<DocumentPayload, 'ifcxReferences'>> }[];
  readonly ui: { readonly featureFlags: Readonly<FeatureFlagValues> };
}

/** De naden van de doelcontrole: bestandsidentiteit en de lezers van een bestaand doel, per platform. */
export interface WriteTargetDeps {
  /** Headless heeft geen UI-flag: bescherm bestaande doelen daar altijd (besluit T3). */
  protectExistingTargets?: boolean;
  identityFs: () => Promise<FileIdentityFs | undefined>;
  readers: () => TargetReaders;
  openDocumentsExcept?: string | null;
  /** #804 keuze 4 (besluit van de eigenaar, 19 november 2026): de doelwaarneming van de bestandskiezer van *Opslaan als*
   *  op de desktop (ook die van Ctrl+S bij een document zonder opslagdoel, fixronde 1 van #1071): het gekozen pad en wat
   *  de kiezer daar direct na zijn terugkeer las (`pickSaveTarget`). De planner bevestigde in de kiezer het vervangen;
   *  staat er op dit pad een gewoon bestand dat de kiezer las, dan weigert regel 2 daar geen gebouwmodel en geen
   *  gegevens van een ander programma. De schrijfroute vervangt daarna alleen die gelezen versie (`replaceOwnFileBytes`,
   *  fixronde 2 van #1071). Elke andere route (Ctrl+S met een opslagdoel, export, AutoSave, MCP, dev-bridge) geeft dit
   *  niet. Regel 1 en 3 en een onleesbaar doel blijven weigeren. */
  chosenTarget?: Pick<PickedSaveTarget, 'path' | 'current'>;
  protectModelTargets?: boolean;
  securesSources?: boolean | 'start';
  ownBomVersion?: OwnBomVersion | null;
  writesIfcx?: boolean;
  emptiedByPicker?: boolean;
  knownVersion?: boolean;
  classifyIfcx?: IfcxClassify;
}

export async function refusedWriteTarget(
  s: WriteTargetState,
  target: FileRef,
  deps: WriteTargetDeps,
  ownVersion?: OwnTargetVersion,
): Promise<WriteTargetRefusal | null> {
  const { reason: identity, secure } = await targetIdentity(s, target, deps, ownVersion);
  if (identity !== null && identity !== 'check-content') return identity;
  let content: WriteTargetRefusal | null = null;
  if (deps.writesIfcx) {
    const ifcx = deps.knownVersion ? null : await ifcxTargetRefusal(target, deps.readers(), deps.classifyIfcx);
    content = ifcx === null ? null : ifcx === 'unreadable' ? 'unreadable-target' : 'foreign-content';
  } else if (identity === 'check-content') content = await refusedTargetContent(target, deps);
  return content ?? (await secure() ? null : 'source-not-secured');
}

export type WriteTargetRefusal = 'open-source' | 'open-document' | 'building-model' | 'foreign-content' | 'unreadable-target'
  | 'source-not-secured';

function modelRefs(s: WriteTargetState) {
  return s.getOpenDocumentPayloads().map(({ payload }) => {
    const model = ifcxModelSession(payload.ifcxReferences);
    return model?.ref?.kind === 'path' ? { ...model.ref, opened: model.opened } : model?.ref;
  }).filter(ref => ref != null);
}

export function protectIfcxModels(
  get: () => WriteTargetState, refuse?: RefuseBeforePlace | null, onProtectedTarget?: () => void,
): RefuseBeforePlace {
  return Object.assign(() => refuse?.() ?? false, {
    ready: refuse?.ready,
    onProtectedTarget,
    protectedPaths: () => modelRefs(get()).filter(ref => ref.kind === 'path'),
  });
}

export function isIfcxModelPath(s: WriteTargetState, path: string): boolean {
  return modelRefs(s).some(ref => ref.kind === 'path' && samePath(ref.path, path));
}

async function isIfcxModelTarget(
  s: WriteTargetState, target: FileRef, { identityFs, writesIfcx }: Pick<WriteTargetDeps, 'identityFs' | 'writesIfcx'>,
): Promise<boolean> {
  const refs = modelRefs(s);
  if (target.kind === 'site') return refs.some(ref => ref.kind === 'site' && ref.id === target.id);
  if (target.kind === 'handle') {
    for (const ref of refs) {
      if (ref.kind === 'handle' && (target.handle === ref.handle || await sameEntry(target.handle, ref.handle))) return true;
    }
    return false;
  }
  const paths = refs.filter(ref => ref.kind === 'path');
  if (!paths.length) return false;
  if (paths.some(ref => samePath(ref.path, target.path))) return true;
  const fs = await identityFs();
  if (!fs) return !writesIfcx;
  try {
    const match = await compareWithProtectedPaths(fs, await fs.stat(target.path), paths);
    return match === 'same' || (match === 'unknown' && !writesIfcx);
  } catch (error) { return !missingTarget(error) && !writesIfcx; }
}
type OwnTargetVersion = { readonly documentId: string; readonly baseVersion?: string | null; readonly source: IfcSource };

type IdentityDeps = Omit<WriteTargetDeps, 'readers' | 'chosenTarget' | 'protectModelTargets' | 'ownBomVersion' | 'knownVersion' | 'classifyIfcx'>;

export async function refusedTargetIdentity(
  s: WriteTargetState, target: FileRef, deps: IdentityDeps, ownVersion?: OwnTargetVersion,
): Promise<WriteTargetRefusal | null | 'check-content'> {
  const { reason, secure } = await targetIdentity(s, target, deps, ownVersion);
  if (reason !== null && reason !== 'check-content') return reason;
  return await secure() ? reason : 'source-not-secured';
}

const nothingToSecure = async () => true;

async function targetIdentity(
  s: WriteTargetState, target: FileRef, deps: IdentityDeps, ownVersion?: OwnTargetVersion,
): Promise<{ reason: WriteTargetRefusal | null | 'check-content'; secure: () => Promise<boolean> }> {
  let secure = nothingToSecure;
  let sources: Pick<WriteTargetState, 'getOpenDocumentPayloads'> = s;
  if (deps.securesSources && target.kind !== 'site' && ifcForeignContentEnabled(s.ui.featureFlags)) {
    const writer = ownVersion?.documentId ?? deps.openDocumentsExcept;
    const securable = await sourceOnlyReferences(s, target, writer, deps.identityFs);
    if (securable.length > 0) {
      secure = () => securedSources(securable, writer, deps.securesSources !== 'start');
      const kept = new Set(securable.map(reference => reference.documentId));
      sources = { getOpenDocumentPayloads: () => s.getOpenDocumentPayloads().filter(d => !kept.has(d.id)) };
    }
  }
  return { reason: await identityRefusal(s, sources, target, deps, ownVersion), secure };
}

async function identityRefusal(
  s: WriteTargetState, sources: Pick<WriteTargetState, 'getOpenDocumentPayloads'>, target: FileRef, deps: IdentityDeps,
  ownVersion?: OwnTargetVersion,
): Promise<WriteTargetRefusal | null | 'check-content'> {
  if (!(deps.emptiedByPicker && target.kind === 'handle') && await isIfcxModelTarget(s, target, deps)) return 'open-source';
  if (!deps.writesIfcx && target.kind !== 'handle' && await isOpenIfcxFile(s, target, deps.identityFs)) return 'open-document';
  const own = ownVersion && s.getOpenDocumentPayloads().find(d => d.id === ownVersion.documentId)?.payload;
  const ownSource = !!own && own.ifcSource === ownVersion.source && hasForeignContent(own.ifcSource)
    && ifcForeignContentEnabled(s.ui.featureFlags)
    && !!own.foreignSourceMark && !own.foreignSourceMark.sourceMissing
    && own.foreignSourceMark.sha256 === ownVersion.source.sha256;
  const isOwnVersion = ownSource && target.kind === 'site' && own.siteFileId === target.id
    && !!ownVersion.baseVersion && own.siteFileVersion === ownVersion.baseVersion
    && own.foreignSourceMark!.siteFileId === target.id;
  if (ownSource && !own.siteFileId && await isOwnLocalFile(own, target)) {
    return await isOpenForeignSourceTarget(allBut(sources, ownVersion.documentId), target, deps.identityFs) ? 'open-document' : null;
  }
  // Fixronde 1 van #1071, alleen met de flag aan (fixronde 2): het open tabblad gaat voor. Is het doel het bestand of de
  // bron van een ANDER open document, dan is de reden 'open-document', ook als dat document een gebouwmodel heeft;
  // 'open-source' blijft over voor de bron van het document zelf (en voor routes die niet zeggen welk document schrijft).
  const flagOn = ifcForeignContentEnabled(s.ui.featureFlags);
  if (flagOn && deps.openDocumentsExcept !== undefined && target.kind !== 'site') {
    if (target.kind === 'path' && await isOpenDocumentPath(s, target.path, deps.identityFs, deps.openDocumentsExcept)) {
      return 'open-document';
    }
    if (await isOpenForeignSourceTarget(allBut(sources, deps.openDocumentsExcept), target, deps.identityFs)) return 'open-document';
  }
  const openSource = await isOpenForeignSourceTarget(sources, target, deps.identityFs);
  if (openSource && !isOwnVersion) return 'open-source';
  if (isOwnVersion) return null;
  // Met de flag uit regel 3 hier, na regel 1, zoals main.
  if (!flagOn && deps.openDocumentsExcept !== undefined && target.kind === 'path'
    && await isOpenDocumentPath(s, target.path, deps.identityFs, deps.openDocumentsExcept)) {
    return 'open-document';
  }
  if (!deps.protectExistingTargets && !flagOn) return null;
  return 'check-content';
}

export async function refusedTargetContent(
  target: FileRef, deps: Pick<WriteTargetDeps, 'readers' | 'chosenTarget' | 'protectModelTargets' | 'ownBomVersion'>,
): Promise<WriteTargetRefusal | null> {
  const refusal = await targetRefusal(target, deps.readers(), deps.ownBomVersion ?? null);
  if (refusal === 'unreadable') return 'unreadable-target';
  if (refusal === null) return null;
  const chosen = deps.chosenTarget;
  if (target.kind === 'path' && chosen?.path === target.path && chosen.current instanceof Uint8Array
    && !(refusal === 'model' && deps.protectModelTargets)) return null;
  return refusal === 'model' ? 'building-model' : 'foreign-content';
}

export function exportTargetPermission(
  source: IfcSource | null | undefined, chosenTarget: Pick<PickedSaveTarget, 'path' | 'current'>,
): Required<Pick<WriteTargetDeps, 'chosenTarget' | 'protectModelTargets'>> {
  return { chosenTarget, protectModelTargets: !hasBuildingModel(source) };
}
