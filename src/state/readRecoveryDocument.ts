import { readRecoverySourceCopy } from '@/services/recovery/recoverySourceCopies';
import { fileIdentityFs, readBytesFromRef, saveTargetRef } from '@/services/fileAccess';
import { loadRecents } from '@/services/fileAccess/recentFiles';
import { readSiteSourceFile } from '@/services/fileAccess/siteBackend';
import { bindIfcxModel, findIfcxModel, ifcxModelSession } from '@/services/ifc/ifcxModelSession';
import { checkValue } from '@/services/ifc/ifcx/fieldTable';
import { MODEL_SOURCE_VALUE } from '@/services/ifc/ifcx/modelReferences';
import type { ImportLabels } from '@/services/importTypes';
import { readRecoverySourceArchive, type LoadedRecoveryDoc } from '@/services/recovery/recoveryStore';
import { requestSourceCopy } from '@/services/recovery/recoverySourceCopyRequests';
import type { RecoveryIfcSource } from '@/services/recovery/recoveryIfcSource';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import {
  recoveryIdentitiesForSnapshot, reproducesIdentities, snapshotWrittenAt, withRecoveryIdentities, type RecoveryIdentityRow,
} from '@/services/recovery/recoveryIdentity';
import { recoverySnapshotInput, writeRecoverySnapshotParts } from '@/services/recovery/recoverySnapshotInput';
import { ifcxMetaFields, readIfcxReferences } from '@/services/recovery/recoveryIfcx';
import { RecoveryManifestError } from '@/services/recovery/recoveryManifest';
import { isTauri } from '@/utils/platform';
import { pathFiles } from '@/services/fileAccess/pathFiles';
import { supersededSince } from '@/services/ifc/ifcWriter';
import { createAppStoreContext } from './appStoreFactory';
import { freshPayload, payloadFromInput, recoveryInputFromParsed, type RecoveryDocInput } from './documentContract';
import { prepareLoadedPayload } from './documentActivation';
import { recoverySourceDocument } from './recoverySourceDocument';
import { planningStartedIn, sourceOfUnsavedPlanning, workplanOf } from './otherPlannings';
import type { DocumentPayload } from './documentContract';

export async function recoveryDocumentWithSource(
  bytes: Uint8Array, snapshot: RecoveryDocInput, reference: RecoveryIfcSource, labels?: ImportLabels,
  preserveTaskGlobalIds?: ReadonlySet<string>,
): Promise<RecoveryDocInput> {
  const mismatch = () => new Error('Herstelbron wijkt af van de vastgelegde sha256 of grootte.');
  // Zonder vervanging precies als vóór 1131: een andere grootte wordt niet eens gehasht.
  if (bytes.length !== reference.byteLength && reference.pendingSha256 === undefined) throw mismatch();
  const sha256 = await precomputeSha256(bytes);
  const known = (bytes.length === reference.byteLength && sha256 === reference.sha256)
    || (reference.pendingSha256 !== undefined && sha256 === reference.pendingSha256);
  if (!known) throw mismatch();
  const { store } = createAppStoreContext();
  if (preserveTaskGlobalIds?.size) {
    const { readIfcBytes } = await import('@/services/ifc/foreign/ifcBytesRoute');
    const parsed = await readIfcBytes(bytes, labels, { preserveTaskGlobalIds });
    store.getState().openAsDocument(parsed, { name: 'herstelbron.ifc', ref: null });
  } else {
    await store.getState().openOpenedFile({ name: 'herstelbron.ifc', content: '', bytes, ref: null }, labels);
  }
  const source = await store.getState().ifcSourceOf(store.getState().activeDocumentId);
  if (!source?.foreign || !source.opened) throw new Error('Herstelbron kon niet als volledig IFC worden geopend.');
  const ifcUnreadableJson = supersededSince(store.getState().ifcUnreadableJson, snapshot.ifcUnreadableJson);
  return { ...snapshot, ...(ifcUnreadableJson ? { ifcUnreadableJson } : {}), ifcSource: source, sourceRestored: true,
    filePath: snapshot.foreignSource?.filePath ?? null,
    fileHandle: null,
    siteFileId: snapshot.foreignSource?.siteFileId ?? null,
    siteFileVersion: snapshot.foreignSource?.siteFileId ? snapshot.siteFileVersion ?? null : null,
  };
}

async function withRestoredIfcxSource(snapshot: RecoveryDocInput, labels?: ImportLabels): Promise<RecoveryDocInput> {
  const verified = await unchangedIfcxBytes(snapshot).catch(() => null);
  const retained = snapshot.ifcx?.retainedText;
  const bytes = verified ?? (retained ? new TextEncoder().encode(retained) : null);
  const opened = bytes && await openRecoveryIfcx(snapshot, bytes, labels).catch(() => null);
  const restored = snapshot.ifcx?.lossless && (!verified || !opened?.ifcxSource)
    ? { ...snapshot, filePath: null, fileHandle: null, siteFileId: null, siteFileVersion: null,
      ifcx: { ...snapshot.ifcx, known: null, targetHandle: undefined, targetRecentId: undefined } }
    : snapshot;
  if (!opened?.ifcxSource) return restored;
  const base = snapshot.ifcx?.mergeBase;
  const ifcxSource = {
    ...opened.ifcxSource,
    ...(!verified && snapshot.ifcx?.utf8Bom && { utf8Bom: true as const }),
    ...(base && { ...base, mergedText: opened.ifcxSource.text }),
  };
  const elements = ifcxModelSession(opened.ifcxReferences)?.elements;
  if (!elements?.size) return { ...restored, ifcxSource };
  const ifcxReferences = restored.ifcxReferences ?? {};
  bindIfcxModel(ifcxReferences, null, elements);
  return { ...restored, ifcxSource, ifcxReferences };
}

async function unchangedIfcxBytes(snapshot: RecoveryDocInput): Promise<Uint8Array | null> {
  if (snapshot.siteFileId) {
    if (!snapshot.siteFileVersion) return null;
    const site = await readSiteSourceFile(snapshot.siteFileId);
    return site.version === snapshot.siteFileVersion ? site.bytes() : null;
  }
  const known = snapshot.ifcx?.known;
  const ref = snapshot.fileHandle ? { kind: 'handle' as const, handle: snapshot.fileHandle }
    : pathFiles() && snapshot.filePath ? { kind: 'path' as const, path: snapshot.filePath } : null;
  const bytes = known && ref ? await readBytesFromRef(ref) : null;
  if (!known || !bytes || bytes.length !== known.byteLength || await precomputeSha256(bytes) !== known.sha256) return null;
  return bytes;
}

async function openRecoveryIfcx(
  snapshot: RecoveryDocInput, bytes: Uint8Array, labels?: ImportLabels,
): Promise<Pick<DocumentPayload, 'ifcxSource' | 'ifcxReferences'> | null> {
  const { store } = createAppStoreContext();
  await store.getState().openOpenedFile({ name: 'herstelbron.ifcx', content: '', bytes, ref: null }, labels, { ifcxPlannings: 'all' });
  const planning = snapshot.ifcxReferences?.planning;
  if (planning === undefined) return store.getState();
  const documents = store.getState().getOpenDocumentPayloads().map(document => document.payload);
  const same = documents.find(document => workplanOf(document) === planning);
  if (same?.ifcxSource) {
    const { own: _own, ...shared } = same.ifcxSource;
    return { ifcxSource: shared, ifcxReferences: same.ifcxReferences };
  }
  const [original] = documents;
  if (!original?.ifcxSource) return null;
  const startedFrom = planningStartedIn(original, { ...freshPayload(), project: payloadFromInput(snapshot).project });
  return { ifcxSource: sourceOfUnsavedPlanning(original.ifcxSource, startedFrom), ifcxReferences: null };
}

export function rewritesSnapshot(candidate: RecoveryDocInput, ifc: string, rows: readonly RecoveryIdentityRow[]): boolean {
  const writtenAt = snapshotWrittenAt(ifc);
  if (!writtenAt) return false;
  try {
    const payload = prepareLoadedPayload(payloadFromInput(candidate), { recompute: false });
    const again = writeRecoverySnapshotParts(recoverySnapshotInput(recoverySourceDocument(candidate.id, payload).source, true), writtenAt);
    return again.ifc === ifc && reproducesIdentities(rows, again.input, again.issuedGlobalIds);
  } catch {
    return false;
  }
}

function sharedTaskGlobalIds(rows: readonly RecoveryIdentityRow[]): ReadonlySet<string> | undefined {
  const seen = new Set<string>();
  let shared: Set<string> | undefined;
  for (const [seed, guid] of rows) {
    if (!seed.startsWith('task:')) continue;
    if (seen.has(guid)) (shared ??= new Set()).add(guid);
    else seen.add(guid);
  }
  return shared;
}

/** De hook gebruikt precies deze lezing; een ontbrekende/gewijzigde bron bewaart de planning. */
export async function readRecoveryDocument(
  document: LoadedRecoveryDoc, archives: ReadonlyMap<string, Uint8Array>, labels?: ImportLabels,
  modelChecks?: (() => Promise<void>)[],
): Promise<RecoveryDocInput> {
  const ifcxIdentities = !!document.ifcx?.references;
  const bytes = new TextEncoder().encode(document.ifc);
  const { readIfcBytes } = await import('@/services/ifc/foreign/ifcBytesRoute');
  const resolveXerArchiveReference = (sha: string) => archives.get(sha);
  const readSnapshot = (repairPlanning: boolean) => readIfcBytes(bytes, labels, { resolveXerArchiveReference, repairPlanning });
  const rows = document.snapshotIdentities !== undefined
    ? await recoveryIdentitiesForSnapshot(document.ifc, document.snapshotIdentities, await precomputeSha256(bytes))
    : null;
  const meta = {
    id: document.id, filePath: document.filePath, siteFileId: document.siteFileId ?? null,
    siteFileVersion: document.siteFileVersion ?? null, foreignSource: document.foreignSource ?? null,
    isDirty: document.isDirty, datesAsRecorded: document.datesAsRecorded, ...ifcxMetaFields(document),
  };
  const stepRows = ifcxIdentities ? null : rows;
  const historical = stepRows && await readSnapshot(false);
  const proved = historical && stepRows && rewritesSnapshot(
    recoveryInputFromParsed(withRecoveryIdentities(historical, stepRows), meta), document.ifc, stepRows,
  );
  const preserveTaskGlobalIds = proved ? sharedTaskGlobalIds(stepRows) : undefined;
  const read = await readSnapshot(true);
  const accepted = ifcxIdentities || proved ? rows : null;
  let snapshot = recoveryInputFromParsed(accepted ? withRecoveryIdentities(read, accepted, ifcxIdentities) : read, meta);
  const webTarget = !isTauri() && !snapshot.siteFileId && snapshot.ifcx?.format !== 'ifc' ? snapshot.ifcx?.targetHandle : undefined;
  if (webTarget) snapshot.fileHandle = webTarget;
  if (document.ifcx?.references) {
    const references = readIfcxReferences(document.ifcx.references);
    if (references.modelSource && checkValue(MODEL_SOURCE_VALUE, references.modelSource)) throw new RecoveryManifestError('invalid-shape');
    const recent = isTauri() ? [] : await loadRecents().catch(() => []);
    const target = recent.find(entry => entry.id === document.ifcx?.targetRecentId)?.ref;
    const fileHandle = webTarget ?? (target?.kind === 'handle' ? target.handle : null);
    const plan = saveTargetRef({ siteFileId: snapshot.siteFileId ?? null, filePath: snapshot.filePath, fileHandle });
    const handles = recent.flatMap(entry => entry.ref.kind === 'handle' ? [entry.ref.handle] : []);
    if (!isTauri() && snapshot.ifcx?.modelHandle) handles.unshift(snapshot.ifcx.modelHandle);
    const identityFs = await fileIdentityFs();
    const check = () => findIfcxModel(references, plan, handles,
      path => readBytesFromRef({ kind: 'path', path }), identityFs, document.ifcx?.modelLocation);
    if (modelChecks) modelChecks.push(check);
    else await check();
    snapshot = { ...snapshot, fileHandle, ifcxReferences: references };
  }
  if (snapshot.ifcx?.lossless || snapshot.ifcx?.utf8Bom || snapshot.ifcx?.known?.utf8Bom) {
    snapshot = await withRestoredIfcxSource(snapshot, labels);
  }
  if (!document.ifcSource) {
    // De planningstekst is geen bewezen actuele schijfbron (1555).
    if (!snapshot.recoveryForeignSource) delete snapshot.ifcSource;
    return snapshot;
  }
  // Het manifest geeft een vreemd document nooit een schrijfdoel. Alleen na bewezen bronherstel
  // krijgt deze versie het doel terug; sitebasis komt uitsluitend uit de bijpassende kopie.
  snapshot.filePath = null; snapshot.siteFileId = null; snapshot.siteFileVersion = null;
  // De manifesthash is actueel, ook als de planningstekst sinds een broncommit niet opnieuw
  // geserialiseerd is. De bytes van die planningstekst zijn zelf nooit de volledige bron.
  snapshot.recoveryForeignSource = { sha256: document.ifcSource.sha256, byteLength: document.ifcSource.byteLength };
  delete snapshot.ifcSource;
  try {
    const reference = document.ifcSource;
    const handle = reference.handle ?? reference.sourceHandle;
    const path = document.foreignSource?.filePath;
    const ref = document.foreignSource?.siteFileId ? null : handle
      ? { kind: 'handle' as const, handle }
      : pathFiles() && path ? { kind: 'path' as const, path } : null;
    if (ref) {
      try {
        const bytes = await readBytesFromRef(ref);
        if (bytes) {
          const restored = await recoveryDocumentWithSource(bytes, snapshot, reference, labels, preserveTaskGlobalIds);
          if (ref.kind === 'handle') {
            if (reference.handleIsSaveTarget === true && reference.handle === ref.handle && !reference.sourceHandle) {
              restored.fileHandle = ref.handle;
            } else {
              restored.foreignSourceHandle = ref.handle;
            }
          }
          return restored;
        }
      }
      catch { /* Geen leesrecht of andere bron: probeer de bewaarde kopie, als die bestaat. */ }
    }
    if (isTauri()) {
      const archived = reference.archived ? await readRecoverySourceArchive(reference.sha256) : null;
      if (!archived) return snapshot;
      const restored = await recoveryDocumentWithSource(archived, snapshot, reference, labels, preserveTaskGlobalIds);
      requestSourceCopy({ documentId: document.id, sha256: restored.ifcSource?.sha256 ?? reference.sha256 });
      return { ...restored, filePath: null };
    }
    if (!document.sourceCopyDocumentKey) return snapshot;
    const copy = await readRecoverySourceCopy(document.sourceCopyDocumentKey, reference.sha256,
      document.ifcSource?.copyBinding);
    if (!copy) return snapshot;
    const siteFileId = snapshot.foreignSource?.siteFileId;
    const withSite = { ...snapshot, siteFileVersion: siteFileId && copy.siteFileId === siteFileId ? copy.siteFileVersion : null };
    return await recoveryDocumentWithSource(copy.bytes, withSite, reference, labels, preserveTaskGlobalIds);
  } catch {
    return snapshot;
  }
}
