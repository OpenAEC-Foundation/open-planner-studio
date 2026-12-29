import type { RecoveryIfc } from './recoverySnapshotInput';
import { errorText } from '@/utils/errors';
import { sameValue } from '@/utils/sameValue';
import { createSerialQueue } from '@/services/asyncUtil';
import { withRetry } from '@/services/asyncRetry';
import { cleanupRecoverySourceCopies, readRecoverySourceCopy, sourceCopyReferenceKey, writeRecoverySourceCopy, type RecoverySourceCopy } from './recoverySourceCopies';
import { ifcSourceMetaFields } from './recoveryIfcSource';
import { commitSourceCopies, forgetSourceCopies } from './recoverySourceCopyRequests';
import { snapshotIdentityFields } from './recoveryIdentity';
import { ifcxMetaFields, matchesWebText, validTextReference, webIfcxFields, type WebIfcxText, type WebTextReference, type CommittedWebText } from './recoveryIfcx';
import { savedAfterFields, withSavedAfter, type RecoverySavedAfter } from './recoverySavedAfter';
import { isTauri } from '@/utils/platform';
import { IndexedDbUpgradeBlockedError, openDbStores } from '@/utils/idb';
import {
  ownRecoveryNames, recoveryTmpSuffix,
  type RecoveryDocRecord, type RecoveryNames, type RecoveryManifest, type RecoveryManifestDoc,
} from '@/services/recovery/recoveryPaths';
import { writeBytesFileAtomic, writeTextFileAtomic, writeTextFileAtomicAt } from '@/services/fileAccess/atomicWrite';
import { missingTarget } from '@/services/fileAccess/fileIdentity';
import { precomputeSha256 } from '@/services/xerSourceArchive';
import { parseForeignSourceTarget, sameForeignSourceTarget, type ForeignSourceTarget } from '@/services/ifc/foreign/foreignSourceMark';
import { checkRecoveryDocumentIds, checkRecoveryDocuments, checkRecoveryManifestVersion, RecoveryManifestError, recoveryManifestVersion } from './recoveryManifest';
export { RECOVERY_MANIFEST_VERSION, RecoveryManifestError } from './recoveryManifest';

export type RecoveryDocContent = RecoveryDocRecord;

export function recoverySiteMeta(record: object | null | undefined): {
  siteFileId: string | null;
  siteFileVersion: string | null;
} {
  const d = (record ?? {}) as { siteFileId?: unknown; siteFileVersion?: unknown };
  const siteFileId = typeof d.siteFileId === 'string' && d.siteFileId.length > 0 ? d.siteFileId : null;
  const siteFileVersion = siteFileId && typeof d.siteFileVersion === 'string' && d.siteFileVersion.length > 0
    ? d.siteFileVersion
    : null;
  return { siteFileId, siteFileVersion };
}

export function sameRecoverySiteMeta(
  a: { siteFileId?: string | null; siteFileVersion?: string | null },
  b: { siteFileId?: string | null; siteFileVersion?: string | null },
): boolean {
  return (a.siteFileId ?? null) === (b.siteFileId ?? null)
    && (a.siteFileVersion ?? null) === (b.siteFileVersion ?? null);
}

export type RecoveryDocMetadata = Omit<RecoveryDocRecord, 'ifc'>;

export type RecoveryArchiveSupplier = () => Uint8Array;

export interface RecoverySaveInput {
  activeDocumentId: string | null;
  documents: RecoveryDocMetadata[];
  upserts: (RecoveryDocMetadata & { ifc: RecoveryIfc })[];
  openDocumentIds?: ReadonlySet<string>;
  skippedDocumentIds?: ReadonlySet<string>;
  archives?: ReadonlyMap<string, RecoveryArchiveSupplier>;
  ifcSourceCopies?: ReadonlyMap<string, RecoverySourceCopy>;
  onSourceCopyFailure?: (documentId: string) => void;
  captured?: number;
}

export interface RecoveryWritten {
  readonly retryCopies: ReadonlySet<string>;
  readonly pending: ReadonlyMap<string, string>;
}

interface SaveMarks {
  after(documentId: string, capture: number | null): RecoverySavedAfter[];
  published(rows: ReadonlyMap<string, number | null>, capture: number | null): void;
}
let saveMarks: SaveMarks | null = null;

export function registerSaveMarks(marks: SaveMarks): void {
  saveMarks = marks;
}

function writtenPending(documents: readonly { readonly id: string }[]): Map<string, string> {
  return new Map(documents.flatMap(document => {
    const pending = ifcSourceMetaFields(document).ifcSource?.pendingSha256;
    return pending ? [[document.id, pending] as const] : [];
  }));
}

export function fullRecoverySave(
  activeDocumentId: string | null,
  docs: RecoveryDocContent[],
  archives?: ReadonlyMap<string, RecoveryArchiveSupplier>,
): RecoverySaveInput {
  return {
    activeDocumentId,
    documents: docs.map(({ id, filePath, isDirty, datesAsRecorded, xerArchive, siteFileId, siteFileVersion, foreignSource, ifcSource, snapshotIdentities, ifcx }) => ({
      id, filePath, isDirty, datesAsRecorded, ...(xerArchive ? { xerArchive } : {}),
      ...siteMetaFields({ siteFileId, siteFileVersion }),
      ...foreignSourceMetaFields({ foreignSource }),
      ...ifcSourceMetaFields({ ifcSource }),
      ...snapshotIdentityFields({ snapshotIdentities }),
      ...ifcxMetaFields({ ifcx }),
    })),
    upserts: docs,
    ...(archives ? { archives } : {}),
  };
}

function referencedArchives(input: RecoverySaveInput): Set<string> {
  const out = new Set<string>();
  for (const document of input.documents) {
    if (!document.xerArchive) continue;
    if (!/^[0-9a-f]{64}$/.test(document.xerArchive)) {
      throw new Error(`Recovery: ongeldige archiefverwijzing voor ${JSON.stringify(document.id)}.`);
    }
    if (!input.archives?.has(document.xerArchive)) {
      throw new Error(`Recovery: archiefverwijzing van ${JSON.stringify(document.id)} heeft geen bronbytes.`);
    }
    out.add(document.xerArchive);
  }
  return out;
}

function recoveryBlobs(document: RecoveryManifestDoc | null | undefined): string[] {
  if (!document) return [];
  const source = ifcSourceMetaFields(document).ifcSource;
  return [
    ...(typeof document.xerArchive === 'string' ? [document.xerArchive] : []),
    ...(source?.archived ? [source.sha256] : []),
  ];
}

function archivedSources(documents: readonly { readonly id: string }[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const document of documents) {
    const source = ifcSourceMetaFields(document).ifcSource;
    if (source?.archived) out.set(document.id, source.sha256);
  }
  return out;
}

function suppliedArchiveBytes(input: RecoverySaveInput, sha256: string): Uint8Array {
  const bytes = input.archives!.get(sha256)!();
  if (!(bytes instanceof Uint8Array)) throw new Error('Recovery: archiefleverancier gaf geen bytes.');
  return bytes;
}

export interface LoadedRecoveryDoc extends RecoveryDocContent {
  mtime: Date | null;
  desktopSnapshotName?: string;
  sourceCopyDocumentKey?: string;
}

export interface LoadedRecovery {
  readFailures?: readonly { id: string; detail?: string }[];
  readOlder?: (id: string) => Promise<LoadedRecoveryDoc | { savedPath: string } | undefined>;
  superseded?: readonly { doc: LoadedRecoveryDoc; path: string }[];
  activeDocumentId: string | null;
  docs: LoadedRecoveryDoc[];
  archives: ReadonlyMap<string, Uint8Array>;
}

const names = ownRecoveryNames;
const manifestName = names.manifest;
const legacyFile = names.legacy;

const TMP_SUFFIX = recoveryTmpSuffix;

export function siteMetaFields(record: object | null | undefined):
  { siteFileId?: string; siteFileVersion?: string } {
  const { siteFileId, siteFileVersion } = recoverySiteMeta(record);
  if (!siteFileId) return {};
  return siteFileVersion ? { siteFileId, siteFileVersion } : { siteFileId };
}

export function foreignSourceMetaFields(record: object | null | undefined): { foreignSource?: ForeignSourceTarget } {
  const foreignSource = parseForeignSourceTarget((record as { foreignSource?: unknown } | null | undefined)?.foreignSource);
  return foreignSource ? { foreignSource } : {};
}

export function sameRecoveryForeignSource(
  a: { foreignSource?: ForeignSourceTarget | null },
  b: { foreignSource?: ForeignSourceTarget | null },
): boolean {
  return sameForeignSourceTarget(a.foreignSource, b.foreignSource);
}

function newRecoveryId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return `inst-${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
  }
}
const instanceId = newRecoveryId();

const ownWritten = new Set<string>();
const adoptedIfc = new Set<string>();
const restoredIfc = new Map<string, RecoveryManifestDoc>();
const trackedArchives = new Set<string>();
interface UnconfirmedCapture {
  readonly attempted: number;
  readonly addedAt: number;
  readonly previous?: number;
  effective?: number | null;
  storedMarks?: readonly RecoverySavedAfter[];
}
const manifestCaptures = new Map<string, number | UnconfirmedCapture>();
const pendingTauriRemovals = new Set<string>();

type ManifestOwnership = 'none' | 'own' | 'legacy' | 'foreign';

export function manifestOwnership(prev: RecoveryManifest | null, self: string): ManifestOwnership {
  if (!prev) return 'none';
  if (typeof prev.ownerId !== 'string' || prev.ownerId === '') return 'legacy';
  return prev.ownerId === self ? 'own' : 'foreign';
}

interface RecoveryCleanupInput {
  listing: string[] | null;
  prev: RecoveryManifest | null;
  self: string;
  keep: string[];
  ownWritten: string[];
  adopted: string[];
  replaced?: string[];
  names: RecoveryNames;
  keepArchives?: string[];
  ownWrittenArchives?: string[];
}

interface RecoveryCleanupPlan {
  ownership: ManifestOwnership;
  remove: string[];
  carryOver: RecoveryManifestDoc[];
  deferredArchives: string[];
}

function obsoleteArchiveHashes(candidates: Iterable<string>, referenced: ReadonlySet<string>): string[] {
  return [...new Set(candidates)].filter(sha => !referenced.has(sha) && /^[0-9a-f]{64}$/.test(sha));
}

function archiveRemovals(
  candidates: Iterable<string>, referenced: ReadonlySet<string>, present: ReadonlySet<string>, n: RecoveryNames,
): string[] {
  const remove: string[] = [];
  for (const sha of obsoleteArchiveHashes(candidates, referenced)) {
    const name = n.archiveName(sha);
    if (present.has(name)) remove.push(name);
    if (present.has(name + recoveryTmpSuffix)) remove.push(name + recoveryTmpSuffix);
  }
  return remove;
}

export function planRecoveryCleanup(input: RecoveryCleanupInput): RecoveryCleanupPlan {
  const { listing, prev, self, keep, names: n } = input;
  const ownership = manifestOwnership(prev, self);
  const present = new Set(listing);
  const keepSet = new Set(keep);
  const replaced = new Set(input.replaced ?? []);
  const adopted = new Set(input.adopted.filter(name => !replaced.has(name)));

  const candidates = new Set<string>();
  if (prev && (ownership === 'own' || ownership === 'legacy')) {
    for (const d of prev.documents) {
      if (d && typeof d.ifc === 'string') candidates.add(d.ifc);
    }
  }
  for (const name of input.ownWritten) candidates.add(name);
  for (const name of replaced) candidates.add(name);

  const remove: string[] = [];
  for (const name of candidates) {
    if (keepSet.has(name) || adopted.has(name)) continue;
    if (n.snapshotDocId(name) === null && name !== n.legacy) continue;
    if (present.has(name) || (listing === null && replaced.has(name))) remove.push(name);
    if (present.has(name + recoveryTmpSuffix)) remove.push(name + recoveryTmpSuffix);
  }

  const keepArchiveNames = (input.keepArchives ?? []).map((sha) => n.archiveName(sha));
  for (const name of [...keep, ...keepArchiveNames, n.manifest]) {
    const tmp = name + recoveryTmpSuffix;
    if (present.has(tmp) && !remove.includes(tmp)) remove.push(tmp);
  }

  const carryOver: RecoveryManifestDoc[] = [];
  if (prev) {
    for (const d of prev.documents) {
      if (!d || typeof d.ifc !== 'string' || typeof d.id !== 'string') continue;
      if (ownership !== 'foreign' && !adopted.has(d.ifc)) continue;
      if (replaced.has(d.ifc)) continue;
      if (keepSet.has(d.ifc)) continue;
      if (listing !== null && !present.has(d.ifc)) continue;
      carryOver.push({
        id: d.id, ifc: d.ifc, filePath: d.filePath ?? null, isDirty: d.isDirty ?? true,
        datesAsRecorded: d.datesAsRecorded ?? false,
        ...(typeof d.xerArchive === 'string' ? { xerArchive: d.xerArchive } : {}),
        ...siteMetaFields(d),
        ...foreignSourceMetaFields(d),
        ...ifcSourceMetaFields(d),
        ...snapshotIdentityFields(d),
        ...ifcxMetaFields(d),
        ...savedAfterFields(d),
      });
    }
  }

  const referencedArchives = new Set([
    ...(input.keepArchives ?? []),
    ...carryOver.flatMap(recoveryBlobs),
  ]);
  const archiveCandidates = [...(input.ownWrittenArchives ?? [])];
  if (prev && (ownership === 'own' || ownership === 'legacy')) {
    for (const d of prev.documents) archiveCandidates.push(...recoveryBlobs(d));
  }
  for (const d of prev?.documents ?? []) {
    if (replaced.has(d.ifc)) archiveCandidates.push(...recoveryBlobs(d));
  }
  for (const name of archiveRemovals(archiveCandidates, referencedArchives, present, n)) {
    if (!remove.includes(name)) remove.push(name);
  }

  const deferredArchives = listing === null ? obsoleteArchiveHashes(archiveCandidates, referencedArchives) : [];
  return { ownership, remove, carryOver, deferredArchives };
}

export function planRecoveryClear(
  listing: string[],
  manifest: RecoveryManifest | null,
  n: RecoveryNames,
): string[] {
  const out = new Set<string>();
  for (const name of listing) {
    if (n.isOwnFile(name)) out.add(name);
  }
  for (const d of manifest?.documents ?? []) {
    if (d && typeof d.ifc === 'string' && n.snapshotDocId(d.ifc) !== null) out.add(d.ifc);
    for (const sha of recoveryBlobs(d)) if (/^[0-9a-f]{64}$/.test(sha)) out.add(n.archiveName(sha));
  }
  return [...out];
}

export function planRecoveryExitClear(input: {
  listing: string[] | null;
  manifest: RecoveryManifest | null;
  self: string;
  ownWritten: string[];
  adopted: string[];
  restored?: string[];
  names: RecoveryNames;
  ownWrittenArchives?: string[];
}): { remove: string[]; manifest: 'keep' | 'remove' | RecoveryManifestDoc[] } {
  const present = new Set(input.listing);
  const adopted = new Set(input.adopted);
  const restored = new Set(input.restored);
  const remove: string[] = [];
  for (const name of new Set([...input.ownWritten, ...restored])) {
    if (adopted.has(name) && !restored.has(name)) continue;
    if (input.names.snapshotDocId(name) === null && name !== input.names.legacy) continue;
    if (present.has(name) || (input.listing === null && restored.has(name))) remove.push(name);
    if (present.has(name + recoveryTmpSuffix)) remove.push(name + recoveryTmpSuffix);
  }
  const ownManifest = manifestOwnership(input.manifest, input.self) === 'own';
  const documents = input.manifest?.documents ?? [];
  const kept = documents.filter(d => !restored.has(d.ifc)
    && (!ownManifest || (adopted.has(d.ifc) && (input.listing === null || present.has(d.ifc)))));
  const stillReferenced = new Set(kept.flatMap(recoveryBlobs));
  const keptRows = new Set(kept);
  const removedArchives = documents.flatMap(d => keptRows.has(d) ? [] : recoveryBlobs(d));
  remove.push(...archiveRemovals([...(input.ownWrittenArchives ?? []), ...removedArchives], stillReferenced, present, input.names));
  if (!ownManifest && kept.length === documents.length) return { remove, manifest: 'keep' };
  return { remove, manifest: kept.length > 0 ? kept : 'remove' };
}

async function readSnapshotTauri(path: string): Promise<{ ifc: string; mtime: Date | null }> {
  const { readTextFile, stat } = await import('@tauri-apps/plugin-fs');
  const ifc = await readTextFile(path);
  let mtime: Date | null = null;
  try { mtime = (await stat(path)).mtime; } catch { }
  return { ifc, mtime };
}

async function readAppDataTauri(dir: string): Promise<string[]> {
  const { readDir } = await import('@tauri-apps/plugin-fs');
  return (await readDir(dir)).map(e => e.name).filter((name): name is string => !!name);
}

async function listAppDataTauri(dir: string): Promise<string[] | null> {
  try {
    return await readAppDataTauri(dir);
  } catch (err) {
    console.error('Recovery: kon de appDataDir niet doorlopen bij het opruimen:', err);
    return null;
  }
}

async function removeTauriFile(dir: string, name: string): Promise<void> {
  const { remove } = await import('@tauri-apps/plugin-fs');
  const { join } = await import('@tauri-apps/api/path');
  const path = await join(dir, name);
  try { await remove(path); } catch (error) {
    if (!missingTarget(error)) throw error;
  }
  pendingTauriRemovals.delete(name);
  ownWritten.delete(name);
  adoptedIfc.delete(name);
  restoredIfc.delete(name);
  const sha = names.archiveSha(name);
  if (sha) trackedArchives.delete(sha);
}

function tauriRemovalsWithRetries(
  planned: string[], listing: string[] | null, documents: readonly RecoveryManifestDoc[],
): string[] {
  if (listing === null || pendingTauriRemovals.size === 0) return planned;
  const present = new Set(listing);
  const protectedNames = new Set(adoptedIfc);
  for (const document of documents) {
    protectedNames.add(document.ifc);
    for (const sha of recoveryBlobs(document)) protectedNames.add(names.archiveName(sha));
  }

  const removals = new Set(planned);
  for (const name of pendingTauriRemovals) {
    if (!present.has(name)) {
      pendingTauriRemovals.delete(name);
      continue;
    }
    const finalName = name.endsWith(TMP_SUFFIX) ? name.slice(0, -TMP_SUFFIX.length) : name;
    if (finalName === manifestName) continue;
    if (protectedNames.has(finalName)) removals.delete(name);
    else removals.add(name);
  }
  return [...removals];
}

async function removeTauriFiles(
  dir: string, candidates: Iterable<string>,
): Promise<{ name: string; error: unknown } | undefined> {
  const failures: { name: string; error: unknown }[] = [];
  for (const name of candidates) {
    try { await removeTauriFile(dir, name); } catch (error) {
      pendingTauriRemovals.add(name);
      failures.push({ name, error });
    }
  }
  for (const { name, error } of failures) {
    console.warn('Recovery: kon herstelbestand niet verwijderen:', name, error);
  }
  return failures[0];
}

function checkedUpserts(input: RecoverySaveInput): Map<string, RecoveryDocContent> {
  const documentIds = new Set<string>();
  for (const document of input.documents) {
    if (!document.id || documentIds.has(document.id)) {
      throw new Error(`Recovery: ongeldige of dubbele manifestdocument-id ${JSON.stringify(document.id)}.`);
    }
    documentIds.add(document.id);
  }
  const upserts = new Map<string, RecoveryDocContent>();
  for (const document of input.upserts) {
    if (!documentIds.has(document.id) || upserts.has(document.id)) {
      throw new Error(`Recovery: upsert ${JSON.stringify(document.id)} hoort niet uniek bij het manifest.`);
    }
    const metadata = input.documents.find((candidate) => candidate.id === document.id)!;
    if (document.filePath !== metadata.filePath || document.isDirty !== metadata.isDirty
      || document.datesAsRecorded !== metadata.datesAsRecorded
      || (document.xerArchive ?? null) !== (metadata.xerArchive ?? null)
      || !sameRecoverySiteMeta(document, metadata)
      || !sameRecoveryForeignSource(document, metadata)) {
      throw new Error(`Recovery: upsertmetadata voor ${JSON.stringify(document.id)} wijkt af van het manifest.`);
    }
    if (typeof document.ifc !== 'string') throw new Error('Recovery: IFC-tekst ontbreekt.');
    upserts.set(document.id, { ...document, ifc: document.ifc });
  }
  return upserts;
}

interface TauriSnapshotWrite {
  name: string;
  ifc: string;
}

export function planTauriV3RecoverySave(
  previous: RecoveryManifest | null,
  input: RecoverySaveInput,
  generation: string,
  recoveryNames: RecoveryNames,
): { documents: RecoveryManifestDoc[]; writes: TauriSnapshotWrite[] } {
  const upserts = checkedUpserts(input);
  const previousById = new Map((previous?.documents ?? []).map((document) => [document.id, document]));
  const documents: RecoveryManifestDoc[] = [];
  const writes: TauriSnapshotWrite[] = [];

  for (const metadata of input.documents) {
    const changed = upserts.get(metadata.id);
    if (changed) {
      const ifc = recoveryNames.generationIfcName(metadata.id, generation);
      documents.push({
        id: metadata.id, ifc, filePath: metadata.filePath, isDirty: metadata.isDirty,
        datesAsRecorded: metadata.datesAsRecorded,
        ...(metadata.xerArchive ? { xerArchive: metadata.xerArchive } : {}),
        ...siteMetaFields(metadata),
        ...foreignSourceMetaFields(metadata),
        ...ifcSourceMetaFields(metadata),
        ...snapshotIdentityFields(metadata),
        ...ifcxMetaFields(metadata),
      });
      writes.push({ name: ifc, ifc: changed.ifc });
      continue;
    }
    const previousDocument = previousById.get(metadata.id);
    if (!previousDocument) {
      throw new Error(`Recovery: ${JSON.stringify(metadata.id)} heeft geen vorige snapshot en geen upsert.`);
    }
    documents.push({
      id: metadata.id, ifc: previousDocument.ifc, filePath: metadata.filePath,
      isDirty: metadata.isDirty, datesAsRecorded: metadata.datesAsRecorded,
      ...(metadata.xerArchive ? { xerArchive: metadata.xerArchive } : {}),
      ...siteMetaFields(metadata),
      ...foreignSourceMetaFields(metadata),
      ...ifcSourceMetaFields(metadata),
      ...snapshotIdentityFields(metadata),
      ...ifcxMetaFields(metadata),
    });
  }

  return { documents, writes };
}

let generationCounter = 0;
function nextRecoveryGeneration(): string {
  generationCounter += 1;
  return `${Date.now().toString(36)}-${generationCounter.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

async function existingTauriManifest(dir: string): Promise<RecoveryManifest | null> {
  const { exists, readTextFile } = await import('@tauri-apps/plugin-fs');
  const { join } = await import('@tauri-apps/api/path');
  const path = await join(dir, manifestName);
  if (!(await exists(path))) return null;
  const manifest = parseRecoveryManifest(await readTextFile(path));
  if (!manifest) throw new RecoveryManifestError('invalid-shape');
  return manifest;
}

export function recoveryNamesDocument(documentId: string): boolean {
  return manifestCaptures.has(documentId) || [...restoredIfc.values()].some(document => document.id === documentId);
}

export function recordSavedAfter(documentId: string): Promise<void> {
  if (!saveMarks) return Promise.resolve();
  return serializeRecoveryWrite(async () => {
    if (!isTauri()) return recordWebSave(documentId);
    const { readTextFile } = await import('@tauri-apps/plugin-fs');
    const { appDataDir } = await import('@tauri-apps/api/path');
    const paths = await manifestPaths(await appDataDir());
    let raw: string;
    try { raw = await readTextFile(paths.manifest); } catch { return; }
    const manifest = parseRecoveryManifest(raw);
    const entry = manifest?.documents.find(document => document.id === documentId);
    if (!manifest || !entry) return;
    const documents = manifest.documents.map(document => document === entry
      ? markedRow(document, manifestCaptures.get(documentId)) : document);
    await writeTextFileAtomicAt(paths.manifest, paths.tmp, JSON.stringify({ ...manifest, documents }));
  });
}

const manifestPathsByDir = new Map<string, Promise<{ manifest: string; tmp: string }>>();

function manifestPaths(dir: string): Promise<{ manifest: string; tmp: string }> {
  let paths = manifestPathsByDir.get(dir);
  if (!paths) {
    paths = import('@tauri-apps/api/path').then(async ({ join }) => ({
      manifest: await join(dir, manifestName), tmp: await join(dir, `${manifestName}${TMP_SUFFIX}`),
    }));
    manifestPathsByDir.set(dir, paths);
  }
  return paths;
}

function matchWrittenCapture(id: string, addedAt: number): void {
  const capture = manifestCaptures.get(id);
  if (typeof capture === 'object' && capture.effective === undefined) {
    capture.effective = addedAt === capture.addedAt ? capture.attempted : capture.previous ?? null;
  }
}

function markedRow<T extends RecoveryManifestDoc>(document: T, capture: number | UnconfirmedCapture | undefined): T {
  if (typeof capture === 'object') {
    if (capture.effective === null) capture.storedMarks ??= savedAfterFields(document).savedAfter ?? [];
    return withSavedAfter(document, [...capture.storedMarks ?? [], ...saveMarks?.after(document.id, capture.effective ?? null) ?? []]);
  }
  return withSavedAfter(document, [...capture === undefined ? savedAfterFields(document).savedAfter ?? [] : [],
    ...saveMarks?.after(document.id, capture ?? null) ?? []]);
}

function captureRows(input: RecoverySaveInput): Map<string, number> {
  return new Map(input.documents.flatMap(document => {
    const capture = input.skippedDocumentIds?.has(document.id) ? manifestCaptures.get(document.id) : input.captured;
    return typeof capture === 'number' ? [[document.id, capture] as const] : [];
  }));
}

function publishCaptures(captures: Map<string, number>, ids: readonly string[], round?: number): void {
  for (const [id, capture] of manifestCaptures) {
    if (typeof capture === 'number' || !ids.includes(id)) manifestCaptures.delete(id);
  }
  for (const [id, capture] of captures) manifestCaptures.set(id, capture);
  saveMarks?.published(new Map(ids.map(id => [id, captures.get(id) ?? null])), round ?? null);
}

async function afterVerifiedSaves(loaded: LoadedRecovery): Promise<LoadedRecovery> {
  const { docs, activeDocumentId } = loaded;
  const out = new Map<string, string>();
  const reads = new Map<string | FileSystemFileHandle, Promise<Uint8Array | null>>();
  const readFileBytes = async (target: string | FileSystemFileHandle) => {
    if (typeof target === 'string') return (await import('@tauri-apps/plugin-fs')).readFile(target);
    return new Uint8Array(await (await target.getFile()).arrayBuffer());
  };
  const read = (mark: RecoverySavedAfter) => {
    const target = isTauri() ? mark.path : mark.handle;
    if (!target) return null;
    let bytes = reads.get(target);
    if (!bytes) {
      bytes = readFileBytes(target).catch(() => null);
      reads.set(target, bytes);
    }
    return bytes;
  };
  for (const doc of docs) {
    for (const mark of doc.savedAfter ?? []) {
      const bytes = await read(mark);
      if (bytes?.byteLength === mark.byteLength && await precomputeSha256(bytes) === mark.sha256) {
        out.set(doc.id, mark.path);
        break;
      }
    }
  }
  if (out.size === 0) return loaded;
  const kept = docs.filter(doc => !out.has(doc.id));
  return { ...loaded, docs: kept,
    activeDocumentId: activeDocumentId !== null && out.has(activeDocumentId) ? kept[0]?.id ?? null : activeDocumentId,
    superseded: docs.flatMap(doc => {
      const path = out.get(doc.id);
      return path ? [{ doc, path }] : [];
    }),
  };
}

async function saveTauri(input: RecoverySaveInput): Promise<RecoveryWritten> {
  const { exists, mkdir } = await import('@tauri-apps/plugin-fs');
  const { appDataDir, join } = await import('@tauri-apps/api/path');
  const dir = await appDataDir();
  const prev = await existingTauriManifest(dir);
  await mkdir(dir, { recursive: true });

  const writeAtomic = (name: string, text: string) => writeTextFileAtomic(dir, name, text, TMP_SUFFIX);

  const archiving = await archiveSourceCopiesTauri(dir, input);
  input = archiving.input;
  const snapshotPlan = planTauriV3RecoverySave(prev, input, nextRecoveryGeneration(), names);
  const keepArchives = [...referencedArchives(input), ...archivedSources(input.documents).values()];
  for (const sha of keepArchives) {
    const name = names.archiveName(sha);
    if (await exists(await join(dir, name))) continue;
    await writeBytesFileAtomic(dir, name, suppliedArchiveBytes(input, sha), TMP_SUFFIX);
    trackedArchives.add(sha);
  }
  for (const write of snapshotPlan.writes) {
    await writeAtomic(write.name, write.ifc);
    ownWritten.add(write.name);
  }
  const keep = snapshotPlan.documents.map((document) => document.ifc);

  const kept = new Set(keep);
  const currentIds = new Set(snapshotPlan.documents.map(document => document.id));
  const replaced: string[] = [];
  const carriedRestores: RecoveryManifestDoc[] = [];
  const previousIds = new Set(prev?.documents.map(document => document.id));
  const listing = await listAppDataTauri(dir);
  for (const [name, document] of restoredIfc) {
    if (kept.has(name)) continue;
    if (currentIds.has(document.id) || !input.openDocumentIds?.has(document.id)) replaced.push(name);
    else if (!previousIds.has(document.id) && (listing === null || listing.includes(name))) carriedRestores.push(document);
  }
  for (const document of carriedRestores) keepArchives.push(...recoveryBlobs(document));
  const plan = planRecoveryCleanup({
    listing, prev, self: instanceId, keep,
    ownWritten: [...ownWritten], adopted: [...adoptedIfc], replaced, names,
    keepArchives, ownWrittenArchives: [...trackedArchives],
  });
  if (plan.ownership === 'foreign') {
    console.warn(
      `Recovery: het manifest is van een andere instantie (${prev?.ownerId}); ` +
      `${plan.carryOver.length} snapshot(s) blijven staan en worden meegenomen.`,
    );
  }
  for (const d of plan.carryOver) adoptedIfc.add(d.ifc);

  const captures = captureRows(input);
  const previousRows = new Map((prev?.documents ?? []).map(document => [document.id, document]));
  const documents = [
    ...snapshotPlan.documents.map(document => {
      const capture = captures.get(document.id);
      const previous = previousRows.get(document.id);
      return markedRow(capture === undefined && previous ? { ...document, ...savedAfterFields(previous) } : document, capture);
    }),
    ...[...carriedRestores, ...plan.carryOver.filter(document => !currentIds.has(document.id))]
      .map(document => markedRow(document, undefined)),
  ];
  const manifest: RecoveryManifest = {
    version: recoveryManifestVersion(documents),
    activeDocumentId: input.activeDocumentId,
    documents,
    ownerId: instanceId,
    heartbeatAt: Date.now(),
  };
  await writeAtomic(manifestName, JSON.stringify(manifest));
  publishCaptures(captures, documents.map(d => d.id), input.captured);
  commitSourceCopies(archivedSources(snapshotPlan.documents));

  for (const sha of plan.deferredArchives) trackedArchives.add(sha);
  for (const name of replaced) {
    adoptedIfc.delete(name);
    restoredIfc.delete(name);
    ownWritten.add(name);
  }
  await removeTauriFiles(dir, tauriRemovalsWithRetries(plan.remove, listing, documents));
  return { retryCopies: archiving.failed, pending: writtenPending(snapshotPlan.documents) };
}

async function archiveSourceCopiesTauri(
  dir: string, input: RecoverySaveInput,
): Promise<{ input: RecoverySaveInput; failed: ReadonlySet<string> }> {
  const failed = new Set<string>();
  if (!input.ifcSourceCopies?.size) return { input, failed };
  const { exists } = await import('@tauri-apps/plugin-fs');
  const { join } = await import('@tauri-apps/api/path');
  const archived = new Set<string>();
  for (const document of input.documents) {
    const copy = input.ifcSourceCopies.get(document.id), source = ifcSourceMetaFields(document).ifcSource;
    if (!copy || !source) continue;
    const name = names.archiveName(source.sha256);
    try {
      if (!(await exists(await join(dir, name)))) {
        await writeBytesFileAtomic(dir, name, copy.bytes, TMP_SUFFIX);
        trackedArchives.add(source.sha256);
      }
      archived.add(document.id);
    } catch (error) {
      console.error('Recovery: kon de bron niet apart bewaren:', document.id, error);
      failed.add(document.id);
      if (!copy.optional) input.onSourceCopyFailure?.(document.id);
    }
  }
  const withArchive = <T extends RecoveryDocMetadata>(document: T): T => archived.has(document.id) && document.ifcSource
    ? { ...document, ifcSource: { ...document.ifcSource, archived: true } } : document;
  return { input: { ...input, documents: input.documents.map(withArchive), upserts: input.upserts.map(withArchive) }, failed };
}

export async function readRecoverySourceArchive(sha256: string): Promise<Uint8Array | null> {
  if (!/^[0-9a-f]{64}$/.test(sha256)) return null;
  const { readFile } = await import('@tauri-apps/plugin-fs');
  const { appDataDir, join } = await import('@tauri-apps/api/path');
  try {
    return await readFile(await join(await appDataDir(), names.archiveName(sha256)));
  } catch (err) {
    console.error('Recovery: kon de bewaarde bron niet lezen:', sha256, err);
    return null;
  }
}

async function readArchivesTauri(dir: string, documents: readonly RecoveryManifestDoc[]): Promise<Map<string, Uint8Array>> {
  const { readFile } = await import('@tauri-apps/plugin-fs');
  const { join } = await import('@tauri-apps/api/path');
  const archives = new Map<string, Uint8Array>();
  for (const d of documents) {
    const sha = d?.xerArchive;
    if (typeof sha !== 'string' || !/^[0-9a-f]{64}$/.test(sha) || archives.has(sha)) continue;
    try {
      archives.set(sha, await readFile(await join(dir, names.archiveName(sha))));
    } catch (err) {
      console.error('Recovery: kon archiefblob niet lezen:', sha, err);
    }
  }
  return archives;
}

export function parseRecoveryManifest(raw: string): RecoveryManifest | null {
  let parsed: unknown;
  try { parsed = JSON.parse(raw) as unknown; } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RecoveryManifestError('invalid-shape');
  }
  const m = parsed as RecoveryManifest;
  checkRecoveryManifestVersion(m.version);
  checkRecoveryDocuments(m.documents, m.version);
  return m;
}

async function scanTauriSnapshots(): Promise<LoadedRecoveryDoc[]> {
  const { readDir } = await import('@tauri-apps/plugin-fs');
  const { appDataDir, join } = await import('@tauri-apps/api/path');
  const dir = await appDataDir();
  const docs: LoadedRecoveryDoc[] = [];

  for (const entry of await readDir(dir)) {
    const name = entry.name;
    const id = name ? names.stableSnapshotDocId(name) : null;
    if (!name || !id) continue;
    try {
      const { ifc, mtime } = await readSnapshotTauri(await join(dir, name));
      docs.push({ id, ifc, filePath: null, isDirty: true, datesAsRecorded: false, mtime, desktopSnapshotName: name });
    } catch (err) {
      console.error('Recovery: kon gescande snapshot niet lezen:', name, err);
    }
  }
  return docs;
}

async function loadTauri(): Promise<LoadedRecovery> {
  const { readTextFile, exists } = await import('@tauri-apps/plugin-fs');
  const { appDataDir, join } = await import('@tauri-apps/api/path');
  const dir = await appDataDir();
  const manifestPath = await join(dir, manifestName);

  if (await exists(manifestPath)) {
    let raw = '';
    try { raw = await readTextFile(manifestPath); } catch (err) {
      console.error('Recovery: kon het manifest niet lezen:', err);
    }
    const manifest = raw ? parseRecoveryManifest(raw) : null;

    if (manifest) {
      const docs: LoadedRecoveryDoc[] = [];
      const readFailures: { id: string; detail: string }[] = [];
      for (const d of manifest.documents) {
        try {
          const { ifc, mtime } = await readSnapshotTauri(await join(dir, d.ifc));
          docs.push({
            id: d.id, ifc, filePath: d.filePath ?? null, isDirty: d.isDirty ?? true,
            datesAsRecorded: d.datesAsRecorded ?? false, mtime, desktopSnapshotName: d.ifc,
            ...(typeof d.xerArchive === 'string' ? { xerArchive: d.xerArchive } : {}),
            ...siteMetaFields(d),
            ...foreignSourceMetaFields(d),
            ...ifcSourceMetaFields(d),
            ...snapshotIdentityFields(d),
            ...ifcxMetaFields(d),
            ...savedAfterFields(d),
          });
        } catch (err) {
          console.error('Recovery: kon documentsnapshot niet lezen:', d.id, err);
          readFailures.push({ id: d.id, detail: errorText(err) });
        }
      }
      if (docs.length > 0 || readFailures.length > 0) {
        return afterVerifiedSaves({
          activeDocumentId: manifest.activeDocumentId ?? null, docs, readFailures,
          archives: await readArchivesTauri(dir, manifest.documents),
        });
      }
    } else {
      console.error('Recovery: manifest onleesbaar of vormvreemd — terugval op directory-scan.');
    }

    const scanned = await scanTauriSnapshots();
    if (scanned.length > 0) return { activeDocumentId: scanned[0].id, docs: scanned, archives: new Map() };
  }

  const legacyPath = await join(dir, legacyFile);
  if (await exists(legacyPath)) {
    const { ifc, mtime } = await readSnapshotTauri(legacyPath);
    return {
      activeDocumentId: 'legacy',
      docs: [{ id: 'legacy', ifc, filePath: null, isDirty: true, datesAsRecorded: false, mtime, desktopSnapshotName: legacyFile }],
      archives: new Map(),
    };
  }

  return { activeDocumentId: null, docs: [], archives: new Map() };
}

async function clearTauri(): Promise<void> {
  const { exists } = await import('@tauri-apps/plugin-fs');
  const { appDataDir, join } = await import('@tauri-apps/api/path');
  const dir = await appDataDir();

  const manifest = await existingTauriManifest(dir);
  const candidates = new Set(planRecoveryClear(await readAppDataTauri(dir), manifest, names));
  const removeManifest = candidates.delete(manifestName) || manifest !== null;
  if (!candidates.has(legacyFile) && await exists(await join(dir, legacyFile))) candidates.add(legacyFile);
  if (removeManifest) await removeTauriFile(dir, manifestName);
  manifestCaptures.clear();
  const failure = await removeTauriFiles(dir, candidates);
  if (failure) throw failure.error;
}

async function clearOwnTauri(): Promise<void> {
  const { appDataDir } = await import('@tauri-apps/api/path');
  const dir = await appDataDir();
  const manifest = await existingTauriManifest(dir);
  const listing = await listAppDataTauri(dir);
  const plan = planRecoveryExitClear({
    listing, manifest, self: instanceId,
    ownWritten: [...ownWritten], adopted: [...adoptedIfc], restored: [...restoredIfc.keys()], names,
    ownWrittenArchives: [...trackedArchives],
  });
  let remainingDocuments = manifest?.documents ?? [];
  manifestCaptures.clear();
  if (plan.manifest === 'remove') {
    await removeTauriFile(dir, manifestName);
    remainingDocuments = [];
  } else if (plan.manifest !== 'keep' && manifest) {
    const next: RecoveryManifest = { ...manifest, documents: plan.manifest, heartbeatAt: Date.now() };
    if (next.version > 5) next.version = recoveryManifestVersion(next.documents);
    if (!plan.manifest.some((d) => d.id === next.activeDocumentId)) next.activeDocumentId = plan.manifest[0].id;
    await writeTextFileAtomic(dir, manifestName, JSON.stringify(next), TMP_SUFFIX);
    remainingDocuments = next.documents;
  }
  for (const name of restoredIfc.keys()) adoptedIfc.delete(name);
  restoredIfc.clear();
  const failure = await removeTauriFiles(dir, tauriRemovalsWithRetries(plan.remove, listing, remainingDocuments));
  if (failure) throw failure.error;
}

async function holdTauri(restoredDocumentIds: readonly string[]): Promise<void> {
  const { appDataDir } = await import('@tauri-apps/api/path');
  const manifest = await existingTauriManifest(await appDataDir());
  for (const d of manifest?.documents ?? []) {
    adoptedIfc.add(d.ifc);
    if (restoredDocumentIds.includes(d.id)) restoredIfc.set(d.ifc, d);
  }
}

const WEB_DB = 'ops-recovery';
const WEB_STORE = 'records';
const WEB_ARCHIVE_STORE = 'xer-archives';
const WEB_DB_VERSION = 3;
const WEB_KIND_INDEX = 'kind';
let webUpgradeBlocked: IndexedDbUpgradeBlockedError | null = null;

export class RecoveryStorageUnavailableError extends Error {
  constructor(readonly refusal?: unknown) {
    super('Crashherstel is niet beschikbaar: de browser weigert IndexedDB voor deze pagina.');
    this.name = 'RecoveryStorageUnavailableError';
  }
}

let webStorageUnavailable = false;
let webStorageProven = false;

export function recoveryStorageUnavailable(): boolean {
  return !isTauri() && (webStorageUnavailable || webSessionError !== null);
}

const isStorageRefusal = (error: unknown): boolean =>
  error instanceof RecoveryStorageUnavailableError
  || (!webStorageProven && typeof error === 'object' && error !== null
    && (error as { name?: unknown }).name === 'SecurityError');

function markStorageUnavailable(cause: unknown): RecoveryStorageUnavailableError {
  if (cause instanceof RecoveryStorageUnavailableError) return cause;
  if (!webStorageUnavailable) {
    webStorageUnavailable = true;
    console.info('Crashherstel staat uit voor deze sessie: de browser weigert IndexedDB.', cause);
  }
  return new RecoveryStorageUnavailableError(cause);
}

const asStorageRefusal = (error: unknown): unknown => (isStorageRefusal(error) ? markStorageUnavailable(error) : error);

const openRecoveryDb = async (): Promise<IDBDatabase> => {
  if (webUpgradeBlocked) throw webUpgradeBlocked;
  if (webStorageUnavailable) throw new RecoveryStorageUnavailableError();
  const refuse = (cause: unknown) => (webStorageProven ? cause : markStorageUnavailable(cause));
  let factory: unknown;
  try { factory = (globalThis as { indexedDB?: unknown }).indexedDB; } catch (error) { throw refuse(error); }
  if (!factory) throw refuse(new Error('indexedDB ontbreekt'));
  try {
    return await openDbStores(
      WEB_DB, WEB_DB_VERSION, [WEB_STORE, WEB_ARCHIVE_STORE],
      [{ storeName: WEB_STORE, name: WEB_KIND_INDEX, keyPath: 'kind' }],
    );
  } catch (error) {
    if (error instanceof IndexedDbUpgradeBlockedError) webUpgradeBlocked = error;
    throw asStorageRefusal(error);
  }
};
const SESSION_KEY = 'ops-recovery-session';
const HELD_KEY = `${SESSION_KEY}:held`;
const IFCX_SESSION_KEY = `${SESSION_KEY}:ifcx`;
const WEB_TAB_PREFIX = 'tab-';
const LEGACY_SHARED_SESSION_ID = 'default';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const CLAIM_RETRY_MS = 150;
type ReleaseLock = () => void;

export class RecoverySessionError extends Error {
  constructor(readonly failure: unknown, readonly reason: 'session' | 'read' = 'session') {
    super(reason === 'read' ? 'De herstelkopieën konden niet worden gelezen.' : 'Het tabblad kan zijn eigen herstelsessie niet vastleggen.');
    this.name = 'RecoverySessionError';
  }
}

let webSessionError: RecoverySessionError | null = null;
let webHoldError: RecoveryHoldError | null = null;
const webRecoveryPauseListeners = new Set<() => void>();

export function recoveryPauseReason() {
  return webSessionError?.reason ?? (webHoldError ? 'hold' as const : null);
}

export function subscribeToRecoveryPause(listener: () => void): () => void {
  webRecoveryPauseListeners.add(listener);
  return () => { webRecoveryPauseListeners.delete(listener); };
}

function publishRecoveryPauseChange(previous: ReturnType<typeof recoveryPauseReason>): void {
  if (recoveryPauseReason() === previous) return;
  for (const listener of webRecoveryPauseListeners) listener();
}

function pauseWebRecovery(cause: unknown): RecoverySessionError {
  if (webSessionError) return webSessionError;
  const previous = recoveryPauseReason();
  const error = cause instanceof RecoverySessionError ? cause : new RecoverySessionError(cause);
  webSessionError = error;
  publishRecoveryPauseChange(previous);
  return error;
}

function setWebHoldError(error: RecoveryHoldError | null): void {
  const previous = recoveryPauseReason();
  webHoldError = error;
  publishRecoveryPauseChange(previous);
}

async function claimLock(id: string): Promise<ReleaseLock | null> {
  const locks = navigator.locks;
  if (!locks) throw new Error('Web Locks is niet beschikbaar.');
  return new Promise((resolve, reject) => {
    locks.request(`${SESSION_KEY}:${id}`, { mode: 'exclusive', ifAvailable: true }, (lock) => {
      if (!lock) { resolve(null); return; }
      return new Promise<void>(release => resolve(release));
    }).catch(reject);
  });
}

async function claimWithRetry(id: string): Promise<ReleaseLock | null> {
  return withRetry(() => claimLock(id), {
    retries: 1,
    delayMs: CLAIM_RETRY_MS,
    retryOn: (lock) => lock === null,
    shouldRetry: () => false,
  });
}

interface WebRecoverySession {
  id: string;
  held: string[];
  hasLegacyHeldSession: boolean;
  root?: string;
  fresh?: boolean;
  lastManifestAt?: number;
  damaged?: ReadonlySet<string>;
}

function readHeldSessionIds(raw: string | null): string[] {
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function heldSessionPointers(held: readonly string[], hasLegacyHeldSession: boolean): readonly string[] {
  return hasLegacyHeldSession ? [...held, LEGACY_SHARED_SESSION_ID] : held;
}

function persistWebSession(
  sessionStorage: Storage, id: string, previousId: string | null, previousHeld: string | null, held?: readonly string[],
): void {
  let wroteHeld = false;
  let wroteId = false;
  const restore = (key: string, value: string | null) => {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  };
  try {
    if (held) {
      const nextHeld = JSON.stringify(held);
      sessionStorage.setItem(HELD_KEY, nextHeld);
      wroteHeld = true;
      if (sessionStorage.getItem(HELD_KEY) !== nextHeld) throw new Error('De uitgestelde herstelsessies zijn niet opgeslagen.');
    }
    sessionStorage.setItem(SESSION_KEY, id);
    wroteId = true;
    if (sessionStorage.getItem(SESSION_KEY) !== id) throw new Error('De herstelsessie is niet opgeslagen.');
  } catch (error) {
    if (wroteId && id !== previousId) {
      try {
        restore(SESSION_KEY, previousId);
        if (sessionStorage.getItem(SESSION_KEY) !== previousId) throw new Error('De vorige herstelsessie is niet teruggezet.');
      } catch (failure) {
        throw new RecoverySessionError(failure);
      }
    }
    if (wroteHeld) restore(HELD_KEY, previousHeld);
    throw error;
  }
}

function privateRoot(id: string): string {
  const marker = id.indexOf(':ifcx:');
  return marker < 0 ? id : id.slice(0, marker);
}

function generationNumber(id: string): number {
  return Number(id.split(':')[2] ?? 0);
}

async function claimNewSession(claims: ReleaseLock[]): Promise<string> {
  const id = newRecoveryId();
  const release = await claimLock(id);
  if (!release) throw new Error('De nieuwe herstelsessie is bezet.');
  claims.push(release);
  return id;
}

function rememberWebRoot(storage: Storage, id: string): boolean {
  if (storage.getItem(SESSION_KEY) !== id) throw new RecoverySessionError('Sessie gewijzigd.');
  if (storage.getItem(IFCX_SESSION_KEY) === id) return true;
  try {
    storage.setItem(IFCX_SESSION_KEY, id);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'QuotaExceededError') return false;
    throw error;
  }
  if (storage.getItem(IFCX_SESSION_KEY) !== id) throw new RecoverySessionError('Sessie niet opgeslagen.');
  return true;
}

async function protectedSession(
  storage: Storage, stored: string | null, rawHeld: string | null, inherited: readonly string[],
  claims: ReleaseLock[],
): Promise<WebRecoverySession | undefined> {
  const hint = storage.getItem(IFCX_SESSION_KEY);
  const root = hint ?? (stored?.startsWith(WEB_TAB_PREFIX) ? stored : null);
  if (!root || (!hint && inherited.length)) return;
  if (root === LEGACY_SHARED_SESSION_ID || root.includes(':')) throw new RecoveryManifestError('invalid-shape');
  const db = await openRecoveryDb();
  const read = (id: string) => withRetry(
    () => webRead<WebRecord | undefined>(() => db.transaction(WEB_STORE).objectStore(WEB_STORE).get(manifestKey(id))),
    { retries: 1, delayMs: 0, shouldRetry: retryableWebRead }).catch(error => { throw asStorageRefusal(error); });
  if (hint && (stored !== root || rawHeld)) {
    for (const id of new Set([stored, ...inherited])) {
      if (!id || id === root) continue;
      const other = await read(id);
      if (other && (!readableWebManifest(other) || other.generations || webDocumentIds(other).length)) return;
    }
  }
  const release = await claimWithRetry(root);
  if (release) claims.push(release);
  const record = await read(root);
  const separated = record?.kind === 'manifest' && record.version === WEB_TEXT_VERSION;
  const independentSession = async (): Promise<WebRecoverySession> => {
    for (const claim of claims.splice(0)) claim();
    const id = await claimNewSession(claims);
    persistWebSession(storage, id, stored, rawHeld, rawHeld ? [] : undefined);
    if (hint) storage.removeItem(IFCX_SESSION_KEY);
    return { id, held: [], hasLegacyHeldSession: false };
  };
  if (!release) return independentSession();
  if (!separated) {
    if (stored === root && !inherited.length) {
      return { id: root, held: [], hasLegacyHeldSession: false, fresh: !record };
    }
    claims.pop();
    release();
    return;
  }
  const header = checkWebManifest(record);
  if (header.sessionId !== root) throw new RecoveryManifestError('invalid-shape');
  const members = [root, ...header.generations ?? []];
  for (const id of members.slice(1)) {
    const claim = await claimWithRetry(id);
    if (!claim) return independentSession();
    claims.push(claim);
  }
  if (stored !== root || rawHeld) persistWebSession(storage, root, stored, rawHeld, []);
  return { id: members[members.length - 1], held: members.slice(0, -1), hasLegacyHeldSession: false, root };
}

async function resolveWebSession(): Promise<WebRecoverySession> {
  const claims: ReleaseLock[] = [];
  try {
    const storage = sessionStorage;
    const stored = storage.getItem(SESSION_KEY);
    const rawHeld = storage.getItem(HELD_KEY);
    const inherited = readHeldSessionIds(rawHeld);
    if (stored === LEGACY_SHARED_SESSION_ID) {
      throw new Error('De gedeelde herstelsessie kan niet aan dit tabblad worden toegewezen.');
    }
    const protectedGroup = await protectedSession(storage, stored, rawHeld, inherited, claims);
    if (protectedGroup) return protectedGroup;
    const fresh = !stored && inherited.length === 0;
    let id = stored || (fresh ? WEB_TAB_PREFIX : '') + newRecoveryId();
    const release = await claimWithRetry(id);
    if (release) claims.push(release);
    else id = await claimNewSession(claims);
    const held: string[] = [];
    for (const previous of new Set(inherited)) {
      if (previous === id || previous === LEGACY_SHARED_SESSION_ID) continue;
      const releaseHeld = await claimWithRetry(previous);
      if (releaseHeld) {
        claims.push(releaseHeld);
        held.push(previous);
      }
    }
    const hasLegacyHeldSession = inherited.includes(LEGACY_SHARED_SESSION_ID);
    const pointers = heldSessionPointers(held, hasLegacyHeldSession);
    persistWebSession(storage, id, stored, rawHeld, pointers.length === inherited.length ? undefined : pointers);
    return { id, held, hasLegacyHeldSession, fresh };
  } catch (error) {
    for (const release of claims) release();
    if (error instanceof RecoveryManifestError || error instanceof IndexedDbUpgradeBlockedError || error instanceof RecoveryStorageUnavailableError) throw error;
    throw pauseWebRecovery(error);
  }
}

let webSessionPromise: Promise<WebRecoverySession> | undefined;
async function webSession(): Promise<WebRecoverySession> {
  if (webSessionError) throw webSessionError;
  return webSessionPromise ??= resolveWebSession();
}

export class RecoveryHoldError extends Error {
  constructor(readonly failure: unknown) {
    super('De uitgestelde herstelset kon niet worden vastgelegd.');
    this.name = 'RecoveryHoldError';
  }
}

async function holdWeb(accepted?: ReadonlySet<string>): Promise<void> {
  const session = await webSession();
  const { id: current, held } = session;
  const fresh = session.root ? `${session.root}:ifcx:${generationNumber(current) + 1}:${newRecoveryId()}` : newRecoveryId();
  let release: ReleaseLock | null;
  let storage: Storage;
  let rawHeld: string | null;
  try {
    storage = sessionStorage;
    if (storage.getItem(SESSION_KEY) !== (session.root ?? current)) throw new Error('De actieve herstelsessie is gewijzigd.');
    rawHeld = storage.getItem(HELD_KEY);
    release = await claimLock(fresh);
    if (!release) throw new Error('De nieuwe herstelsessie is bezet.');
  } catch (error) {
    throw pauseWebRecovery(error);
  }
  try {
    const rotate = await readWebManifests(session, 'hold', (_, manifests) => {
      const active = manifests.find(record => record.id === manifestKey(current));
      if (active?.kind !== 'manifest') return false;
      if (!accepted || session.damaged?.has(current)) return true;
      return webDocumentIds(active).some(id => !accepted.has(id));
    });
    if (!rotate) {
      release();
      setWebHoldError(null);
      return;
    }
    const nextHeld = [...held, current];
    if (!session.root) {
      persistWebSession(storage, fresh, current, rawHeld, heldSessionPointers(nextHeld, session.hasLegacyHeldSession));
      session.fresh = false;
    }
    session.held = nextHeld;
    session.id = fresh;
    committedWebText.clear();
    setWebHoldError(null);
  } catch (error) {
    release();
    if (error instanceof RecoverySessionError) throw pauseWebRecovery(error);
    if (error instanceof RecoveryManifestError || error instanceof IndexedDbUpgradeBlockedError || isStorageRefusal(error)) throw error;
    const holdError = new RecoveryHoldError(error);
    setWebHoldError(holdError);
    throw holdError;
  }
}

const WEB_TEXT_VERSION = 7;
let committedWebText = new Map<string, CommittedWebText>();

function validWebSnapshot(
  record: WebRecord | undefined, generation: string, id: string, document?: WebManifestDoc,
): record is WebDocRecord {
  const key = docKey(generation, id);
  if (record?.kind !== 'doc' || record.id !== key || record.sessionId !== generation || record.docId !== id
    || typeof record.ifc !== 'string' || !/\S/.test(record.ifc)) return false;
  return document?.textRef
    ? document.ifc === key && record.textRevision === document.textRef.revision
    : record.textRevision === undefined;
}

async function readWebSnapshot(store: IDBObjectStore, generation: string, row: string | WebManifestDoc): Promise<WebSnapshot | null | undefined> {
  const document = typeof row === 'string' ? undefined : row;
  const id = typeof row === 'string' ? row : row.id;
  const get = (key: string) => webRead<WebRecord | undefined>(() => store.get(key));
  const [record, source] = await Promise.all([get(docKey(generation, id)), document?.textRef && get(textKey(generation, id))]);
  if (record === undefined) return;
  if (!validWebSnapshot(record, generation, id, document)) return null;
  if (document?.textRef && (source?.kind !== 'ifcx' || source.id !== textKey(generation, id)
    || source.sessionId !== generation || !matchesWebText(source.ifcxText, document.textRef))) return null;
  return { generation, document: document ?? legacyWebDocument(record), record, text: source?.kind === 'ifcx' ? source.ifcxText : undefined };
}

interface WebTextRecord {
  id: string;
  sessionId: string;
  kind: 'ifcx';
  ifcxText: WebIfcxText;
}

interface WebDocRecord {
  textRevision?: string;
  id: string;
  kind: 'doc';
  sessionId: string;
  docId: string;
  ifc: string;
  addedAt: number;
  filePath?: string | null;
  isDirty?: boolean;
}
interface WebManifestDoc extends RecoveryManifestDoc {
  textRef?: WebTextReference;
  ifcSourceGeneration?: string;
  ifcSourceDocumentId?: string;
  ifcFallbackFor?: string;
}

interface WebManifestRecord {
  id: string;
  kind: 'manifest';
  sessionId: string;
  activeDocumentId: string | null;
  documents?: WebManifestDoc[];
  docIds?: string[];
  generations?: string[];
  heldCopies?: { generation: string; restored: string[]; pending?: true }[];
  version?: number;
  addedAt: number;
}
type WebRecord = WebDocRecord | WebManifestRecord | WebTextRecord;
interface WebArchiveRecord {
  id: string;
  bytes: Uint8Array;
  addedAt: number;
}

function checkWebManifest(value: unknown): WebManifestRecord {
  if (!value || typeof value !== 'object') throw new RecoveryManifestError('invalid-shape');
  const m = value as WebManifestRecord;
  const unversioned = !Object.prototype.hasOwnProperty.call(m, 'version');
  const separated = m.version === WEB_TEXT_VERSION;
  if (!unversioned && !separated) checkRecoveryManifestVersion(m.version);
  if (m.kind !== 'manifest' || typeof m.sessionId !== 'string' || !m.sessionId
    || m.id !== manifestKey(m.sessionId) || typeof m.addedAt !== 'number' || !Number.isFinite(m.addedAt)) {
    throw new RecoveryManifestError('invalid-shape');
  }
  if (m.generations !== undefined) {
    checkRecoveryDocumentIds(m.generations);
    if (!separated || !m.generations.length || m.sessionId.includes(':')) throw new RecoveryManifestError('invalid-shape');
    let previous = 0;
    for (const id of m.generations) {
      const index = generationNumber(id);
      if (privateRoot(id) !== m.sessionId || !Number.isSafeInteger(index) || index <= previous
        || !/^[^:]+:ifcx:[1-9]\d*:[^:]+$/.test(id)) throw new RecoveryManifestError('invalid-shape');
      previous = index;
    }
  }
  if (privateRoot(m.sessionId) !== m.sessionId && !separated) throw new RecoveryManifestError('invalid-shape');
  if (m.heldCopies !== undefined) {
    if (!Array.isArray(m.heldCopies)) throw new RecoveryManifestError('invalid-shape');
    const seen = new Set<string>();
    for (const copy of m.heldCopies) {
      if (!copy || typeof copy.generation !== 'string' || !copy.generation || copy.generation === m.sessionId
        || seen.has(copy.generation) || (copy.pending !== undefined && copy.pending !== true)) throw new RecoveryManifestError('invalid-shape');
      seen.add(copy.generation);
      checkRecoveryDocumentIds(copy.restored);
    }
  }
  if (unversioned || (m.version! <= 2 && m.documents === undefined)) {
    if (m.documents !== undefined) throw new RecoveryManifestError('invalid-shape');
    checkRecoveryDocumentIds(m.docIds);
  } else {
    const version = separated && Array.isArray(m.documents) && m.documents.every(d => d && typeof d === 'object')
      ? recoveryManifestVersion(m.documents) : m.version;
    checkRecoveryDocuments(m.documents, version);
    const linked = !!m.generations || privateRoot(m.sessionId) !== m.sessionId;
    if (separated !== (linked || m.documents.some(d => d.textRef !== undefined))) throw new RecoveryManifestError('invalid-shape');
    for (const document of m.documents as WebManifestDoc[]) {
      if (document.textRef !== undefined && !validTextReference(document)) throw new RecoveryManifestError('invalid-shape');
      const generation = document.ifcSourceGeneration;
      if (generation !== undefined && (typeof generation !== 'string' || !generation || generation.includes('::')
        || !ifcSourceMetaFields(document).ifcSource)) throw new RecoveryManifestError('invalid-shape');
      for (const id of [document.ifcSourceDocumentId, document.ifcFallbackFor]) {
        if (id !== undefined && (typeof id !== 'string' || !id || generation === undefined)) {
          throw new RecoveryManifestError('invalid-shape');
        }
      }
    }
  }
  return m;
}

function readableWebManifest(value: unknown): value is WebManifestRecord {
  try { checkWebManifest(value); return true; } catch { return false; }
}

function isWebManifestKey(key: unknown): boolean {
  const generation = webKeySession(key);
  return generation !== null && key === manifestKey(generation);
}

function webManifestCandidates(records: readonly WebRecord[]): WebRecord[] {
  return records.filter(record => record.kind === 'manifest' || isWebManifestKey(record.id));
}

function webKeySession(key: unknown): string | null {
  if (typeof key !== 'string') return null;
  const boundary = key.indexOf('::');
  return boundary > 0 ? key.slice(0, boundary) : null;
}

function checkWebGenerations(records: readonly WebRecord[], { id, held, root }: WebRecoverySession): void {
  const members = new Set([id, ...held]);
  const ours = (key: string) => members.has(key) || members.has(privateRoot(key));
  const known = new Map<string, WebManifestRecord>();
  for (const candidate of webManifestCandidates(records)) {
    const keySession = webKeySession(candidate.id);
    if ((typeof candidate.sessionId === 'string' && ours(candidate.sessionId)) || (keySession && ours(keySession))) {
      const manifest = checkWebManifest(candidate);
      if (!members.has(manifest.sessionId) || (manifest.version === WEB_TEXT_VERSION) !== !!root) {
        throw new RecoveryManifestError('invalid-shape');
      }
      known.set(manifest.sessionId, manifest);
    }
  }
  if (!root) return;
  const anchor = known.get(root);
  const expected = held.filter(generation => generation !== root);
  if (id !== root && known.has(id)) expected.push(id);
  if (!anchor || known.size !== expected.length + 1 || !sameValue(anchor.generations ?? [], expected)) {
    throw new RecoveryManifestError('invalid-shape');
  }
}

function webArchiveReferences(records: readonly WebRecord[]): Set<string> {
  const out = new Set<string>();
  for (const manifest of webManifestCandidates(records)) {
    if (!readableWebManifest(manifest)) continue;
    for (const document of manifest.documents ?? []) {
      if (document && typeof document.xerArchive === 'string') out.add(document.xerArchive);
    }
  }
  return out;
}

const docKey = (sid: string, docId: string): string => `${sid}::doc::${docId}`;
const textKey = (sid: string, docId: string): string => `${sid}::ifcx::${docId}`;
const manifestKey = (sid: string): string => `${sid}::manifest`;
const webSourceDocumentKey = (document: WebManifestDoc, generation: string) =>
  docKey(document.ifcSourceGeneration ?? generation, document.ifcSourceDocumentId ?? document.id);

function addTransferredSourceReferences(manifest: WebManifestRecord | undefined, references: Set<string>): void {
  if (!manifest) return;
  for (const document of manifest.documents ?? []) {
    if (document.ifcSourceGeneration === undefined) continue;
    const source = ifcSourceMetaFields(document).ifcSource;
    if (source) references.add(sourceCopyReferenceKey(
      webSourceDocumentKey(document, manifest.sessionId), source.sha256, source.copyBinding,
    ));
  }
}

function legacyWebDocument(record: WebDocRecord): RecoveryManifestDoc {
  return { id: record.docId, ifc: record.id, filePath: record.filePath ?? null,
    isDirty: record.isDirty ?? true, datesAsRecorded: false };
}

function webRead<T>(start: () => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = start();
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function webRecoveryInventory(
  db: IDBDatabase, store = db.transaction(WEB_STORE, 'readonly').objectStore(WEB_STORE), retained?: ReadonlySet<string>,
) {
  const keysRequest = webRead(() => store.getAllKeys());
  if (retained && (await keysRequest).every(key => retained.has(webKeySession(key) ?? ''))) {
    return { keys: [], manifests: [] };
  }
  const [allKeys, manifests] = await Promise.all([
    keysRequest,
    webRead<WebRecord[]>(() => store.index(WEB_KIND_INDEX).getAll('manifest')),
  ]);
  const keys = allKeys.filter((key): key is string => typeof key === 'string');
  const indexed = new Set(manifests.map(record => record.id));
  const extra = keys.filter(key => isWebManifestKey(key) && !indexed.has(key));
  if (extra.length) {
    const rows = await Promise.all(extra.map(key => webRead<WebRecord | undefined>(() => store.get(key))));
    for (const row of rows) if (row !== undefined) manifests.push(row);
  }
  return { keys, manifests };
}

async function recordWebSave(documentId: string): Promise<void> {
  if (webStorageUnavailable || !recoveryNamesDocument(documentId)) return;
  const session = await webSession();
  const { id, held } = session;
  const db = await openRecoveryDb();
  const tx = db.transaction(WEB_STORE, 'readwrite');
  const store = tx.objectStore(WEB_STORE);
  const { manifests } = await webRecoveryInventory(db, store);
  checkWebGenerations(manifests, session);
  const sessions = restoredWeb ? [id, ...held.slice().reverse()] : [id];
  for (const session of sessions) {
    const manifest = manifests.find(record => record.sessionId === session && record.kind === 'manifest') as WebManifestRecord | undefined;
    const documents = manifest?.documents;
    const row = documents?.find(document => document.id === documentId);
    if (!manifest || !documents || !row) continue;
    if (!row.ifcx) return;
    matchWrittenCapture(documentId, manifest.addedAt);
    const marked = markedRow(row, manifestCaptures.get(documentId));
    return new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('Herstelmanifest niet bijgewerkt.'));
      store.put({ ...manifest, documents: documents.map(d => d === row ? marked : d) });
    });
  }
}

function expiredWebSessions(
  keys: readonly string[], manifests: Iterable<WebManifestRecord>, now: number, eligible: (id: string) => boolean,
): Set<string> {
  const protectedRoots = new Set<string>();
  for (const manifest of manifests) {
    if (now - manifest.addedAt <= MAX_AGE_MS) protectedRoots.add(privateRoot(manifest.sessionId));
  }
  const sessions = new Set<string>();
  for (const key of keys) {
    const id = webKeySession(key);
    if (!id || sessions.has(id)) continue;
    if (!eligible(id)) protectedRoots.add(privateRoot(id));
    sessions.add(id);
  }
  for (const id of sessions) if (protectedRoots.has(privateRoot(id))) sessions.delete(id);
  return sessions;
}

async function claimWebCleanup(
  db: IDBDatabase, retained: ReadonlySet<string>, now: number,
): Promise<Map<string, ReleaseLock>> {
  const claimed = new Map<string, ReleaseLock>();
  const inventory = await webRecoveryInventory(db, undefined, retained).catch(() => null);
  if (!inventory) return claimed;
  const { keys, manifests } = inventory;
  if (!manifests.every(readableWebManifest)) return claimed;
  for (const id of expiredWebSessions(keys, manifests, now, id => !retained.has(id))) {
    const release = await claimLock(id).catch(() => null);
    if (release) claimed.set(id, release);
  }
  return claimed;
}

interface WebSourceCleanup {
  generations: ReadonlySet<string>;
  transferredReferences: ReadonlySet<string>;
}

const pendingSourceGenerations = new Set<string>();
const pendingTransferredReferences = new Set<string>();

async function cleanupWebSourceCopies({ generations, transferredReferences }: WebSourceCleanup): Promise<void> {
  for (const generation of generations) pendingSourceGenerations.add(generation);
  for (const reference of transferredReferences) pendingTransferredReferences.add(reference);
  const db = await openRecoveryDb();
  const { manifests } = await webRecoveryInventory(db);
  if (!manifests.every(readableWebManifest)) return;
  const references = new Set<string>(), hashes = new Set<string>();
  for (const manifest of manifests) for (const document of manifest.documents ?? []) {
    const source = ifcSourceMetaFields(document).ifcSource;
    if (!source) { if (document.ifcSource) return; continue; }
    hashes.add(source.sha256);
    references.add(sourceCopyReferenceKey(webSourceDocumentKey(document, manifest.sessionId), source.sha256, source.copyBinding));
  }
  await cleanupRecoverySourceCopies(pendingSourceGenerations, references, hashes, pendingTransferredReferences);
  pendingSourceGenerations.clear();
  pendingTransferredReferences.clear();
}

let sourceCopiesUsed = false;
const failedSourceCopies = new Set<string>();
interface RestoredWebSource extends Pick<LoadedRecoveryDoc, 'ifcSource' | 'sourceCopyDocumentKey' | 'foreignSource'> {
  sourceLoaded: boolean;
}
let restoredWeb: {
  sources: ReadonlyMap<string, RestoredWebSource>;
  accepted: ReadonlySet<string>;
  partial: boolean;
  skipped?: ReadonlySet<string>;
} | undefined;

interface ReusedWebSource {
  generation: string;
  documentId: string;
  copyBinding?: string;
  detached: boolean;
}

function webSourceAlias(key: string | undefined, id: string): Pick<WebManifestDoc, 'ifcSourceGeneration' | 'ifcSourceDocumentId'> {
  const generation = webKeySession(key);
  if (!key || generation === null || !key.startsWith(docKey(generation, ''))) return {};
  const sourceId = key.slice(docKey(generation, '').length);
  if (!sourceId) return {};
  return { ifcSourceGeneration: generation, ...(sourceId !== id ? { ifcSourceDocumentId: sourceId } : {}) };
}

async function reuseWebSourceCopy(
  document: RecoveryDocMetadata, copy: RecoverySourceCopy, prior: object | undefined, key: string | undefined,
): Promise<ReusedWebSource | undefined> {
  const { ifcSourceGeneration: generation, ifcSourceDocumentId = document.id } = webSourceAlias(key, document.id);
  if (!key || generation === undefined) return;
  const source = ifcSourceMetaFields(document).ifcSource;
  const previous = ifcSourceMetaFields(prior).ifcSource;
  if (!source || !previous || previous.sha256 !== source.sha256 || previous.byteLength !== source.byteLength) return;
  const existing = await readRecoverySourceCopy(key, previous.sha256, previous.copyBinding, true).catch(() => null);
  if (!existing || existing.bytes.length !== source.byteLength || await precomputeSha256(existing.bytes) !== source.sha256) return;
  const detached = existing.siteFileId !== copy.siteFileId || existing.siteFileVersion !== copy.siteFileVersion;
  return { generation, documentId: ifcSourceDocumentId, copyBinding: previous.copyBinding, detached };
}

function detachedWebDocument<T extends Pick<RecoveryDocMetadata,
  'filePath' | 'isDirty' | 'siteFileId' | 'siteFileVersion' | 'foreignSource' | 'ifcSource'>>(doc: T): T {
  const { siteFileId: _site, siteFileVersion: _version, foreignSource: _foreign, ifcSource, ...rest } = doc;
  const source = ifcSource && { sha256: ifcSource.sha256, byteLength: ifcSource.byteLength, foreign: true as const,
    ...(ifcSource.copyBinding ? { copyBinding: ifcSource.copyBinding } : {}) };
  return { ...rest, filePath: null, isDirty: true, ...(source ? { ifcSource: source } : {}) } as T;
}

interface WebSourceFallback {
  document: WebManifestDoc;
  snapshot?: WebSnapshot;
}

async function copyWebSourceFallback(
  db: IDBDatabase, manifest: WebManifestRecord, document: WebManifestDoc,
): Promise<WebSourceFallback | undefined> {
  const sourceKey = webSourceDocumentKey(document, manifest.sessionId);
  const store = db.transaction(WEB_STORE, 'readonly').objectStore(WEB_STORE);
  const snapshot = await readWebSnapshot(store, manifest.sessionId, document);
  if (!snapshot) return;
  const id = newRecoveryId();
  return { document: { ...detachedWebDocument(document), id, ifcFallbackFor: document.id, ...webSourceAlias(sourceKey, id) }, snapshot };
}

async function prepareWebSourceCopies(input: RecoverySaveInput) {
  const retry = new Set<string>(), failed: string[] = [], missing = new Set<string>(), optionalFailed = new Set<string>();
  const reusedCopies = new Map<string, ReusedWebSource>();
  const fallbacks = new Map<string, WebSourceFallback>();
  const resolvedCopies = new Set<string>();
  if (!input.ifcSourceCopies?.size) return { input, failed, retry, optionalFailed, reusedCopies, fallbacks, resolvedCopies };
  const bindings = new Map<string, string>();
  sourceCopiesUsed = true;
  const session = await webSession();
  const db = await openRecoveryDb();
  const { manifests } = await webRecoveryInventory(db);
  checkWebGenerations(manifests, session);
  const owned = new Map(manifests.filter(readableWebManifest).map(manifest => [manifest.sessionId, manifest]));
  const current = owned.get(session.id);
  const previousDocuments = new Map(current?.documents?.map(doc => [doc.id, doc]));
  const previousFallbacks = new Map(current?.documents?.flatMap(doc => doc.ifcFallbackFor ? [[doc.ifcFallbackFor, doc] as const] : []));
  const held = [...session.held].reverse().flatMap(id => owned.get(id) ?? []);
  for (const document of input.documents) {
    const copy = input.ifcSourceCopies.get(document.id);
    if (!copy || !document.ifcSource) continue;
    const restored = restoredWeb?.sources.get(document.id);
    const previous = previousDocuments.get(document.id);
    const backup = previousFallbacks.get(document.id);
    if (!restored && !previous?.ifcSource && !backup && failedSourceCopies.has(document.id)) { missing.add(document.id); continue; }
    try {
      const binding = await writeRecoverySourceCopy(docKey(session.id, document.id), document.ifcSource.sha256, copy);
      if (binding) bindings.set(document.id, binding);
      resolvedCopies.add(document.id);
      failedSourceCopies.delete(document.id);
    }
    catch {
      const candidates = [
        [previous, previous && webSourceDocumentKey(previous, session.id)],
        [restored, restored?.sourceCopyDocumentKey],
        [backup, backup && webSourceDocumentKey(backup, session.id)],
      ] as const;
      let reused: ReusedWebSource | undefined;
      for (const [candidate, key] of candidates) {
        const match = await reuseWebSourceCopy(document, copy, candidate, key);
        if (match && (!reused || !match.detached)) reused = match;
        if (reused && !reused.detached) break;
      }
      if (reused) { reusedCopies.set(document.id, reused); resolvedCopies.add(document.id); }
      if (reused && !reused.detached) { failedSourceCopies.delete(document.id); continue; }
      if (copy.optional) { optionalFailed.add(document.id); continue; }
      if (!failedSourceCopies.has(document.id)) failed.push(document.id);
      failedSourceCopies.add(document.id);
      if (!restored && !previous?.ifcSource && !backup) { missing.add(document.id); continue; }
      retry.add(document.id);
      if (reused) continue;
      if (backup) fallbacks.set(document.id, { document: backup });
      else for (const manifest of [...(current ? [current] : []), ...(restored ? held : [])]) {
        const prior = manifest.documents?.find(doc => doc.id === document.id && ifcSourceMetaFields(doc).ifcSource);
        if (!prior) continue;
        const fallback = await copyWebSourceFallback(db, manifest, prior);
        if (fallback) { fallbacks.set(document.id, fallback); break; }
      }
    }
  }
  const withPreparedSource = <T extends RecoveryDocMetadata>(document: T): T => {
    if (retry.has(document.id)) return detachedWebDocument(document);
    if (missing.has(document.id)) {
      const { ifcSource: _source, ...rest } = document;
      return rest as T;
    }
    const copyBinding = bindings.get(document.id);
    return copyBinding && document.ifcSource ? { ...document, ifcSource: { ...document.ifcSource, copyBinding } } : document;
  };
  return { input: { ...input, documents: input.documents.map(withPreparedSource), upserts: input.upserts.map(withPreparedSource) },
    failed, retry, optionalFailed, reusedCopies, fallbacks, resolvedCopies };
}

function keepHeldWebSessions(session: WebRecoverySession, held: string[]): void {
  if (session.root) {
    session.held = held;
    return;
  }
  const pointers = heldSessionPointers(held, session.hasLegacyHeldSession);
  try {
    if (pointers.length) sessionStorage.setItem(HELD_KEY, JSON.stringify(pointers));
    else sessionStorage.removeItem(HELD_KEY);
  } catch { }
  session.held = held;
}

function webDocumentIds(manifest: WebManifestRecord): string[] {
  return manifest.documents ? Array.from(manifest.documents, document => document.id) : Array.from(manifest.docIds ?? []);
}

function webFallbacks(manifests: ReadonlyMap<string, WebManifestRecord>, generations: readonly string[]) {
  const older = new Set(generations);
  const fallbacks = new Map<string, { restored: Set<string>; pending?: true }>();
  for (const id of generations) {
    older.delete(id);
    for (const { generation, restored, pending } of manifests.get(id)?.heldCopies ?? []) {
      if (older.has(generation) && !fallbacks.has(generation)) fallbacks.set(generation, { restored: new Set(restored), pending });
    }
  }
  return fallbacks;
}

function webIfcSourceFields(
  document: RecoveryDocMetadata, previous: WebManifestDoc | undefined, reused: ReusedWebSource | undefined,
): Pick<WebManifestDoc, 'ifcSource' | 'ifcSourceGeneration' | 'ifcSourceDocumentId' | 'foreignSource'> {
  const fields = ifcSourceMetaFields(document);
  const source = fields.ifcSource;
  const priorSource = ifcSourceMetaFields(previous).ifcSource;
  if (!source) {
    if (document.foreignSource?.sourceMissing === false) return fields;
    if (!restoredWeb?.accepted.has(document.id) && previous?.ifcSourceGeneration !== undefined && priorSource) {
      return { ifcSource: priorSource, ...webSourceAlias(webSourceDocumentKey(previous, previous.ifcSourceGeneration), document.id),
        ...foreignSourceMetaFields(previous) };
    }
    const accepted = restoredWeb?.sources.get(document.id);
    const restored = accepted?.sourceLoaded === false ? accepted : undefined;
    const alias = webSourceAlias(restored?.sourceCopyDocumentKey, document.id);
    const restoredSource = ifcSourceMetaFields(restored).ifcSource;
    return alias.ifcSourceGeneration !== undefined && restoredSource
      ? { ifcSource: restoredSource, ...alias, ...foreignSourceMetaFields(restored) }
      : fields;
  }
  if (reused) {
    const { copyBinding: _binding, ...fingerprint } = source;
    return { ifcSource: { ...fingerprint, ...(reused.copyBinding ? { copyBinding: reused.copyBinding } : {}) },
      ...webSourceAlias(docKey(reused.generation, reused.documentId), document.id) };
  }
  if (source.copyBinding || !previous || previous.ifcSourceGeneration !== undefined || !priorSource?.copyBinding
    || source.sha256 !== priorSource.sha256 || !sameRecoveryForeignSource(document, previous)) return fields;
  return { ifcSource: { ...source, copyBinding: priorSource.copyBinding } };
}

export class UnconfirmedRecoveryCommit extends Error {}

export interface WebRecoveryCommit {
  session: WebRecoverySession;
  input: RecoverySaveInput;
  now: number;
  cleanupClaims: ReadonlySet<string>;
  captures: Map<string, number>;
  reusedCopies: ReadonlyMap<string, ReusedWebSource>;
  fallbacks: ReadonlyMap<string, WebSourceFallback>;
  resolvedCopies: ReadonlySet<string>;
}

export type WebCommitResult = Awaited<ReturnType<typeof commitWebRecovery>>;
type BackgroundCommit = (job: WebRecoveryCommit) => Promise<WebCommitResult | null>;

async function saveWeb(input: RecoverySaveInput, reusedCopies: ReadonlyMap<string, ReusedWebSource>,
  fallbacks: ReadonlyMap<string, WebSourceFallback>, resolvedCopies: ReadonlySet<string>, commit?: BackgroundCommit,
): Promise<WebSourceCleanup> {
  const session = await webSession();
  const { id: sid, held } = session;
  const handoff = restoredWeb;
  const db = await openRecoveryDb();
  const clock = Date.now();
  const now = clock === session.lastManifestAt ? clock + 1 : clock;
  const claims = await claimWebCleanup(db, new Set([sid, LEGACY_SHARED_SESSION_ID, ...held]), now);
  const captures = captureRows(input);
  let result: WebCommitResult;
  try {
    const job = { session, input, now, cleanupClaims: new Set(claims.keys()), captures, reusedCopies, fallbacks, resolvedCopies };
    const ordinary = !session.root && !held.length && !handoff && !input.archives?.size && !input.ifcSourceCopies?.size
      && !input.skippedDocumentIds?.size && input.upserts.some(d => typeof d.ifc !== 'string')
      && !input.documents.some(d => d.ifcSource || d.snapshotIdentities || d.xerArchive || d.ifcx?.references
        || d.ifcx?.retainedText || d.ifcx?.mergeBase || (d.ifcx && saveMarks?.after(d.id, captures.get(d.id) ?? null).length));
    const remote = ordinary && commit ? await commit({ ...job, input: { ...input, onSourceCopyFailure: undefined } }) : null;
    result = remote ?? await commitWebRecovery(db, job);
  } catch (error) {
    if (error instanceof UnconfirmedRecoveryCommit) {
      for (const [id, attempted] of captures) {
        const previous = manifestCaptures.get(id);
        manifestCaptures.set(id, { attempted, addedAt: now, previous: typeof previous === 'number' ? previous : undefined });
      }
    }
    throw error;
  } finally {
    for (const release of claims.values()) release();
  }
  const { protectedId, pendingText, publishedIds, transferredReferences, consumed, unserializedIds, handoffComplete } = result;
  if (session.root && !protectedId) {
    try { sessionStorage.removeItem(IFCX_SESSION_KEY); } catch { }
  }
  session.root = protectedId;
  session.lastManifestAt = now;
  committedWebText = pendingText;
  publishCaptures(captures, publishedIds, input.captured);
  if (handoff) handoff.skipped = unserializedIds;
  if (handoffComplete) {
    restoredWeb = undefined;
    if (consumed.size) keepHeldWebSessions(session, held.filter(id => id === session.root || !consumed.has(id)));
    session.damaged = undefined;
  }
  return { generations: new Set([sid, ...held]), transferredReferences };
}

export function connectWebCommit(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(WEB_DB, WEB_DB_VERSION);
    request.onupgradeneeded = () => request.transaction?.abort();
    request.onblocked = request.onerror = () => reject(new Error('Hersteldatabase niet beschikbaar in de worker.'));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

export async function commitWebRecovery(db: IDBDatabase, job: WebRecoveryCommit, onTransaction?: (transaction: IDBTransaction) => void) {
  const { session, now, cleanupClaims, captures, reusedCopies, fallbacks, resolvedCopies } = job;
  const { id: sid, held } = session;
  const input = { ...job.input, upserts: job.input.upserts.map(document => {
    if (typeof document.ifc === 'string') return document;
    if (!document.ifc.utf8.byteLength) throw new Error('Recovery: IFC-tekst ontbreekt.');
    return { ...document, ifc: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(document.ifc.utf8) };
  }) };
  let ready: boolean | undefined;
  const allowSeparation = () => {
    if (session.root) return true;
    if (!session.fresh || held.length) return false;
    return ready ??= rememberWebRoot(sessionStorage, sid);
  };
  let protectedId: string | undefined;
  const handoff = restoredWeb;
  const unserializedIds = new Set(handoff ? input.openDocumentIds : undefined);
  for (const id of input.skippedDocumentIds ?? []) {
    if (typeof manifestCaptures.get(id) === 'object') unserializedIds.add(id);
  }
  for (const document of input.documents) unserializedIds.delete(document.id);
  const handoffComplete = handoff !== undefined && unserializedIds.size === 0;
  const consumed = new Set(handoffComplete && !handoff.partial ? held.filter(id => id !== sid) : []);
  const transferredReferences = new Set<string>();
  const pendingText = new Map<string, CommittedWebText>();
  let publishedIds: string[] = [];
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([WEB_STORE, WEB_ARCHIVE_STORE], 'readwrite');
    onTransaction?.(tx);
    const store = tx.objectStore(WEB_STORE);
    const archiveStore = tx.objectStore(WEB_ARCHIVE_STORE);
    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    tx.oncomplete = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    tx.onerror = () => fail(tx.error ?? new Error('IndexedDB-recoverytransactie mislukt.'));
    tx.onabort = () => fail(tx.error ?? new Error('IndexedDB-recoverytransactie afgebroken.'));

    let recordKeys: string[] | undefined;
    let archiveKeys: Set<string> | undefined;
    let manifestRecords: WebRecord[] | undefined;
    const keysRequest = store.getAllKeys();
    const manifestRequest = store.index(WEB_KIND_INDEX).getAll('manifest');
    const archiveKeysRequest = archiveStore.getAllKeys();
    keysRequest.onerror = () => fail(keysRequest.error ?? new Error('IndexedDB-recoverysleutels niet leesbaar.'));
    manifestRequest.onerror = () => fail(manifestRequest.error ?? new Error('IndexedDB-recoverymanifesten niet leesbaar.'));
    archiveKeysRequest.onerror = () => fail(archiveKeysRequest.error ?? new Error('IndexedDB-archiefsleutels niet leesbaar.'));
    keysRequest.onsuccess = () => {
      recordKeys = (keysRequest.result as IDBValidKey[]).filter((key): key is string => typeof key === 'string');
      queryMissingManifests();
    };
    manifestRequest.onsuccess = () => {
      manifestRecords = manifestRequest.result as WebRecord[];
      queryMissingManifests();
    };
    archiveKeysRequest.onsuccess = () => {
      archiveKeys = new Set((archiveKeysRequest.result as IDBValidKey[]).filter((key): key is string => typeof key === 'string'));
      queryMissingManifests();
    };

    function queryMissingManifests() {
      if (!recordKeys || !archiveKeys || !manifestRecords) return;
      const read = manifestRecords;
      const keys = recordKeys, archives = archiveKeys;
      const indexedIds = new Set(read.map(record => record.id));
      const missingKeys = keys.filter(key => isWebManifestKey(key) && !indexedIds.has(key));
      let pending = missingKeys.length;
      if (pending === 0) writeWithLegacyDocuments(keys, archives, read);
      for (const key of missingKeys) {
        const request = store.get(key);
        request.onerror = () => fail(request.error ?? new Error('IndexedDB-recoverymanifest niet leesbaar.'));
        request.onsuccess = () => {
          if (request.result !== undefined) read.push(request.result as WebRecord);
          if (--pending === 0) writeWithLegacyDocuments(keys, archives, read);
        };
      }
    }

    function abortWrite(error: unknown) {
      fail(error);
      try { tx.abort(); } catch (e) {
        if (!(e instanceof DOMException && e.name === 'InvalidStateError')) throw e;
      }
    }

    function putText(id: string, ifcxText: WebIfcxText, reuse = false) {
      const row = { id: textKey(sid, id), sessionId: sid, kind: 'ifcx', ifcxText } satisfies WebTextRecord;
      if (!reuse) {
        store.put(row);
        return;
      }
      const request = store.get(row.id);
      request.onerror = () => fail(request.error);
      request.onsuccess = () => {
        try {
          if (!sameValue(row, request.result)) store.put(row);
        } catch (error) {
          abortWrite(error);
        }
      };
    }

    function replaceTextReference(id: string, previous: WebManifestDoc | undefined, text: WebIfcxText | undefined) {
      const request = store.get(docKey(sid, id));
      request.onerror = () => fail(request.error);
      request.onsuccess = () => {
        try {
          const record = request.result as WebRecord | undefined;
          if (!validWebSnapshot(record, sid, id, previous)) throw new RecoveryManifestError('invalid-shape');
          const { textRevision: _old, ...snapshot } = record;
          store.put(text ? { ...snapshot, textRevision: text.revision } : snapshot);
        } catch (error) {
          abortWrite(error);
        }
      };
    }

    function writeWithLegacyDocuments(keys: readonly string[], archives: ReadonlySet<string>, read: readonly WebRecord[]) {
      const previous = read.find(record => record.id === manifestKey(sid));
      const legacyIds = readableWebManifest(previous) && previous.documents === undefined
        ? (previous.docIds ?? []).filter(id => unserializedIds.has(id)) : [];
      const preserved: RecoveryManifestDoc[] = [];
      let pending = legacyIds.length;
      if (pending === 0) writeRound(keys, archives, read, preserved);
      for (const id of legacyIds) {
        const key = docKey(sid, id), request = store.get(key);
        request.onerror = () => fail(request.error ?? new Error('Oude browserherstelkopie niet leesbaar.'));
        request.onsuccess = () => {
          const record = request.result as WebRecord | undefined;
          if (record?.kind === 'doc' && record.id === key && record.docId === id && record.sessionId === sid) {
            if (record.textRevision !== undefined) return abortWrite(new RecoveryManifestError('invalid-shape'));
            preserved.push(legacyWebDocument(record));
          }
          if (--pending === 0) writeRound(keys, archives, read, preserved);
        };
      }
    }

      function writeRound(recordKeys: readonly string[], archiveKeys: ReadonlySet<string>, manifestRecords: readonly WebRecord[],
        preservedLegacy: readonly RecoveryManifestDoc[]) {
        try {
          const candidates = webManifestCandidates(manifestRecords);
          checkWebGenerations(candidates, session);
          const unknownManifest = candidates.some(value => !readableWebManifest(value));
          const manifests = new Map(candidates.filter(readableWebManifest).map(manifest => [manifest.sessionId, manifest]));
          const heldCopies = webFallbacks(manifests, [sid, ...held.slice().reverse()]);
          for (const [generation, copy] of heldCopies) {
            if (!copy.pending) consumed.delete(generation);
            else if (consumed.has(generation)) heldCopies.delete(generation);
          }
          const upserts = checkedUpserts(input);
          const referenced = referencedArchives(input);
          const ownDocPrefix = `${sid}::doc::`;
          const ownTextPrefix = `${sid}::ifcx::`;
          const textKeys = new Set(recordKeys.filter(key => key.startsWith(ownTextPrefix)));
          const existing = new Set(recordKeys.filter((key) => key.startsWith(ownDocPrefix)).map((key) => key.slice(ownDocPrefix.length)));
          for (const document of input.documents) {
            if (!upserts.has(document.id) && !existing.has(document.id)) {
              throw new Error(`Recovery: ${JSON.stringify(document.id)} heeft geen webrecord en geen upsert.`);
            }
          }

          const previous = manifests.get(sid);
          addTransferredSourceReferences(previous, transferredReferences);
          for (const generation of consumed) addTransferredSourceReferences(manifests.get(generation), transferredReferences);
          const preserved = (previous?.documents ?? preservedLegacy)
            .filter(document => unserializedIds.has(document.id) && existing.has(document.id));
          if (previous) for (const document of preserved) matchWrittenCapture(document.id, previous.addedAt);

          for (const sha of referenced) {
            if (archiveKeys.has(sha)) continue;
            const record: WebArchiveRecord = { id: sha, bytes: suppliedArchiveBytes(input, sha), addedAt: now };
            archiveStore.put(record);
          }

          const previousDocuments = new Map(previous?.documents?.map(document => [document.id, document]));
          const documents = input.documents.map<WebManifestDoc>((document) => {
            const published = previousDocuments.get(document.id);
            const upsert = upserts.get(document.id);
            if (published && !upsert && input.skippedDocumentIds?.has(document.id)) {
              const last = committedWebText.get(document.id);
              if (last && last.textRef.revision === published.textRef?.revision) pendingText.set(document.id, last);
              return published;
            }
            const { text, ...fields } = webIfcxFields(document, published?.textRef, committedWebText.get(document.id), allowSeparation, newRecoveryId);
            if (text && fields.textRef) pendingText.set(document.id, { text, textRef: fields.textRef });
            if (upsert) {
              store.put({
                id: docKey(sid, document.id), kind: 'doc', sessionId: sid, docId: document.id,
                ifc: upsert.ifc, addedAt: now, ...(text && { textRevision: text.revision }),
              } satisfies WebDocRecord);
            } else if (text?.revision !== published?.textRef?.revision) {
              replaceTextReference(document.id, published, text);
            }
            if (text) {
              const reuse = text.revision === published?.textRef?.revision && textKeys.has(textKey(sid, document.id));
              if (!reuse || upsert) putText(document.id, text, reuse);
            }
            return {
              id: document.id,
              ifc: docKey(sid, document.id),
              filePath: document.filePath,
              isDirty: document.isDirty,
              datesAsRecorded: document.datesAsRecorded,
              ...(document.xerArchive ? { xerArchive: document.xerArchive } : {}),
              ...siteMetaFields(document),
              ...foreignSourceMetaFields(document),
              ...webIfcSourceFields(document, published, reusedCopies.get(document.id)),
              ...snapshotIdentityFields(document),
              ...fields,
            };
          }).concat(preserved);
          const documented = new Set(documents.map(doc => doc.id));
          const openIds = input.openDocumentIds ?? documented;
          for (const document of previous?.documents ?? []) {
            const parent = document.ifcFallbackFor;
            if (parent && openIds.has(parent) && !resolvedCopies.has(parent) && !fallbacks.has(parent)
              && existing.has(document.id) && !documented.has(document.id)) {
              documents.push(document);
              documented.add(document.id);
            }
          }
          for (const { document, snapshot } of fallbacks.values()) {
            if (documented.has(document.id)) continue;
            const key = docKey(sid, document.id);
            if (snapshot) {
              store.put({ ...snapshot.record, id: key, sessionId: sid, docId: document.id } satisfies WebDocRecord);
              if (snapshot.text) putText(document.id, snapshot.text);
            }
            documents.push({ ...document, ifc: key });
          }
          publishedIds = documents.map(d => d.id);
          if (handoff) {
            for (const generation of held) {
              const prior = manifests.get(generation);
              if (!prior || consumed.has(generation)) continue;
              const previous = heldCopies.get(generation);
              const restored = previous?.restored ?? new Set<string>();
              for (const id of webDocumentIds(prior)) {
                if (!handoff.accepted.has(id)) continue;
                if (unserializedIds.has(id)) restored.delete(id);
                else restored.add(id);
              }
              const pending = !handoff.partial && (!previous || previous.pending);
              heldCopies.set(generation, { restored, ...(pending && { pending: true as const }) });
            }
          }
          const linked = session.root && sid !== session.root;
          const separated = linked || documents.some(d => d.textRef);
          if (separated) {
            protectedId = session.root ?? sid;
            if (!rememberWebRoot(sessionStorage, protectedId)) throw new RecoverySessionError('Sessie niet opgeslagen.');
          }
          const manifest: WebManifestRecord = {
            id: manifestKey(sid), kind: 'manifest', sessionId: sid,
            ...(heldCopies.size ? { heldCopies: Array.from(heldCopies, ([generation, { restored, pending }]) =>
              ({ generation, restored: [...restored], ...(pending && { pending }) })) } : {}),
            version: separated ? WEB_TEXT_VERSION : recoveryManifestVersion(documents),
            activeDocumentId: input.activeDocumentId,
            documents: documents.map(d => d.ifcx && !unserializedIds.has(d.id) ? markedRow(d, captures.get(d.id)) : d),
            addedAt: now,
          };
          store.put(manifest);
          if (linked && session.root) {
            const anchor = manifests.get(session.root);
            if (anchor?.version !== WEB_TEXT_VERSION) throw new RecoveryManifestError('invalid-shape');
            const generations = [...held.filter(id => id !== session.root && !consumed.has(id)), sid];
            if (consumed.has(session.root)) {
              store.put({ id: anchor.id, sessionId: session.root, kind: 'manifest', addedAt: now,
                version: WEB_TEXT_VERSION, activeDocumentId: null, documents: [], generations } satisfies WebManifestRecord);
            } else if (!sameValue(generations, anchor.generations)) {
              store.put({ ...anchor, generations });
            }
          }

          const keep = new Set(documents.map(document => docKey(sid, document.id)));
          for (const document of documents) if (document.textRef) keep.add(textKey(sid, document.id));
          const expired = unknownManifest || !cleanupClaims.size ? new Set<string>()
            : expiredWebSessions(recordKeys, manifests.values(), now, id => cleanupClaims.has(id));
          const survivingManifests: WebManifestRecord[] = [manifest];
          for (const key of recordKeys) {
            const keySession = webKeySession(key);
            if (keySession !== null && consumed.has(keySession)) {
              if (!session.root || key !== manifestKey(session.root)) store.delete(key);
              continue;
            }
            if (keySession === sid) {
              if ((key.startsWith(ownDocPrefix) || textKeys.has(key)) && !keep.has(key)) store.delete(key);
              continue;
            }
            if (keySession === null ? !unknownManifest : expired.has(keySession)) store.delete(key);
          }
          for (const [session, other] of manifests) {
            if (session !== sid && !consumed.has(session) && !expired.has(session)) {
              survivingManifests.push(other);
            }
          }
          const stillReferenced = webArchiveReferences(survivingManifests);
          if (!unknownManifest) {
            for (const key of archiveKeys) if (!stillReferenced.has(key)) archiveStore.delete(key);
          }
        } catch (err) {
          abortWrite(err);
        }
      }
  });
  return { protectedId, pendingText, publishedIds, transferredReferences, consumed, unserializedIds, handoffComplete };
}

async function readWebManifests<T>(
  session: WebRecoverySession, mode: 'load' | 'hold',
  read: (tx: IDBTransaction, manifests: readonly WebRecord[]) => T,
) {
  const db = await openRecoveryDb();
  const tx = db.transaction(mode === 'load' ? [WEB_STORE, WEB_ARCHIVE_STORE] : WEB_STORE, 'readonly');
  const completed = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB-recoverytransactie afgebroken.'));
  });
  const result = webRecoveryInventory(db, tx.objectStore(WEB_STORE)).then(({ manifests }) => {
    webStorageProven = true;
    checkWebGenerations(manifests, session);
    return read(tx, manifests);
  });
  const [value] = await Promise.all([result, completed]);
  return value;
}

interface WebSnapshot {
  generation: string;
  document: WebManifestDoc;
  record: WebDocRecord;
  text?: WebIfcxText;
}

interface OlderWebDocument {
  id: string;
  archives: ReadonlyMap<string, Uint8Array>;
}

async function readWebDocuments(
  tx: IDBTransaction, manifests: readonly WebRecord[], generations: readonly string[], older?: OlderWebDocument,
) {
  const onlyId = older?.id;
  const store = tx.objectStore(WEB_STORE);
  const sessions = new Map<string, WebManifestRecord>();
  for (const manifest of manifests) {
    if (manifest.kind === 'manifest') sessions.set(manifest.sessionId, manifest);
  }
  const snapshots: WebSnapshot[] = [];
  const fallbacks = webFallbacks(sessions, generations);
  const seen = new Set<string>();
  const failed = new Set<string>(onlyId ? [onlyId] : []);
  const damaged = new Set<string>();
  const references = new Set<string>();
  let activeDocumentId: string | null = null;
  for (const generation of generations) {
    if (onlyId && seen.has(onlyId)) break;
    const manifest = sessions.get(generation);
    if (!manifest) continue;
    const restored = fallbacks.get(generation)?.restored;
    if (activeDocumentId === null && (!manifest.activeDocumentId || !restored?.has(manifest.activeDocumentId))) {
      activeDocumentId = manifest.activeDocumentId;
    }
    const rows: readonly (WebManifestDoc | string)[] = manifest.documents ?? manifest.docIds ?? [];
    const selected = await Promise.all(Array.from(rows, async row => {
      const id = typeof row === 'string' ? row : row.id;
      if (onlyId && id !== onlyId) return;
      if (seen.has(id) || (restored?.has(id) && !failed.has(id))) return;
      const snapshot = await readWebSnapshot(store, generation, row);
      if (!snapshot) {
        failed.add(id);
        if (snapshot === null) damaged.add(generation);
        return;
      }
      failed.delete(id);
      seen.add(id);
      return snapshot;
    }));
    for (const snapshot of selected) {
      if (!snapshot) continue;
      snapshots.push(snapshot);
      const sha = snapshot.document.xerArchive;
      if (typeof sha === 'string' && sha && !older?.archives.has(sha)) references.add(sha);
    }
  }
  const archiveStore = tx.objectStore(WEB_ARCHIVE_STORE);
  const archives = new Map<string, Uint8Array>();
  await Promise.all(Array.from(references, async sha => {
    const record = await webRead<WebArchiveRecord | undefined>(() => archiveStore.get(sha));
    if (record?.bytes instanceof Uint8Array) archives.set(sha, record.bytes);
  }));
  const readFailures = Array.from(failed, id => ({ id }));
  return { activeDocumentId, snapshots, archives, readFailures, damaged };
}

function loadedWebDocument({ document, generation, record, text }: WebSnapshot): LoadedRecoveryDoc {
  const source = ifcSourceMetaFields(document);
  const mtime = typeof record.addedAt === 'number' ? new Date(record.addedAt) : null;
  const { retainedText, mergeBase } = text ?? {};
  const ifcx = document.ifcx && text ? { ...document.ifcx, retainedText, mergeBase } : document.ifcx;
  return {
    id: record.docId,
    ...(source.ifcSource ? { sourceCopyDocumentKey: webSourceDocumentKey(document, generation) } : {}),
    ifc: record.ifc,
    filePath: typeof document.filePath === 'string' ? document.filePath : null,
    isDirty: document.isDirty ?? record.isDirty ?? true,
    datesAsRecorded: document.datesAsRecorded ?? false,
    ...siteMetaFields(document),
    ...foreignSourceMetaFields(document),
    ...source,
    ...snapshotIdentityFields(document),
    ...ifcxMetaFields({ ifcx }),
    ...savedAfterFields(document),
    mtime: mtime && Number.isFinite(mtime.getTime()) ? mtime : null,
    ...(typeof document.xerArchive === 'string' ? { xerArchive: document.xerArchive } : {}),
  };
}

const retryableWebRead = (error: unknown) =>
  !(error instanceof RecoveryManifestError || error instanceof IndexedDbUpgradeBlockedError
    || error instanceof RecoverySessionError || isStorageRefusal(error));

async function guardWebRead<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    if (isStorageRefusal(error)) { markStorageUnavailable(error); return; }
    if (retryableWebRead(error)) pauseWebRecovery(new RecoverySessionError(error, 'read'));
    throw error;
  }
}

async function loadWeb(): Promise<LoadedRecovery> {
  const session = await webSession();
  const { id, held } = session;
  const generations = [id, ...held.slice().reverse()];
  const read = (ordered: readonly string[], fallback?: OlderWebDocument) => withRetry(
    () => readWebManifests(session, 'load', (tx, manifests) => readWebDocuments(tx, manifests, ordered, fallback)),
    { retries: 1, delayMs: 0, shouldRetry: retryableWebRead });
  const { snapshots, damaged, ...loaded } = await read(generations);
  if (webSessionError) throw webSessionError;
  if (webStorageUnavailable) return emptyRecovery();
  session.damaged = damaged;
  const result = await afterVerifiedSaves({ ...loaded, docs: snapshots.map(loadedWebDocument) });
  if (!held.length) return result;
  const selected = new Map(snapshots.map(snapshot => [snapshot.document.id, snapshot.generation]));
  const readOlder = async (id: string) => {
    const generation = selected.get(id);
    if (!generation) return;
    damaged.add(generation);
    selected.delete(id);
    const older = generations.slice(generations.indexOf(generation) + 1);
    if (!older.length) return;
    const fallback = await read(older, { id, archives: loaded.archives });
    const [snapshot] = fallback.snapshots;
    if (!snapshot) return;
    const { docs, superseded } = await afterVerifiedSaves({ ...fallback, docs: [loadedWebDocument(snapshot)] });
    if (superseded?.length) return { savedPath: superseded[0].path };
    for (const [sha, bytes] of fallback.archives) {
      await precomputeSha256(bytes);
      loaded.archives.set(sha, bytes);
    }
    selected.set(id, snapshot.generation);
    return docs[0];
  };
  return { ...result, readOlder: id => guardWebRead(() => readOlder(id)) };
}

async function clearWeb(): Promise<WebSourceCleanup> {
  const session = await webSession();
  const generations = new Set([session.id, ...session.held]);
  const transferredReferences = new Set<string>();
  const db = await openRecoveryDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([WEB_STORE, WEB_ARCHIVE_STORE], 'readwrite');
    const store = tx.objectStore(WEB_STORE);
    const archiveStore = tx.objectStore(WEB_ARCHIVE_STORE);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB-recoverytransactie afgebroken.'));
    const allRequest = store.getAll();
    allRequest.onerror = () => reject(allRequest.error);
    allRequest.onsuccess = () => {
      const keysRequest = archiveStore.getAllKeys();
      keysRequest.onerror = () => reject(keysRequest.error);
      keysRequest.onsuccess = () => {
        const all = allRequest.result as WebRecord[];
        const candidates = webManifestCandidates(all);
        try { checkWebGenerations(candidates, session); } catch (err) {
          reject(err);
          tx.abort();
          return;
        }
        const unknownManifest = candidates.some(record => !readableWebManifest(record));
        for (const manifest of candidates) {
          if (generations.has(manifest.sessionId) && readableWebManifest(manifest)) {
            addTransferredSourceReferences(manifest, transferredReferences);
          }
        }
        const ours = all.filter(record => generations.has(webKeySession(record.id) ?? record.sessionId));
        for (const record of ours) store.delete(record.id);
        const stillReferenced = webArchiveReferences(candidates.filter(record => !generations.has(record.sessionId)));
        const orphanArchives = (unknownManifest ? [] : keysRequest.result as IDBValidKey[])
          .filter((key): key is string => typeof key === 'string' && !stillReferenced.has(key));
        for (const key of orphanArchives) archiveStore.delete(key);
        if (ours.length === 0 && orphanArchives.length === 0) queueMicrotask(resolve);
      };
    };
  });
  committedWebText.clear();
  manifestCaptures.clear();
  restoredWeb = undefined;
  session.damaged = undefined;
  if (session.root) {
    session.id = session.root;
    session.root = undefined;
    session.fresh = true;
    try { sessionStorage.removeItem(IFCX_SESSION_KEY); } catch { }
  }
  keepHeldWebSessions(session, []);
  return { generations, transferredReferences };
}

const recoveryWriteQueue = createSerialQueue();
function serializeRecoveryWrite<T>(action: () => Promise<T>): Promise<T> {
  return recoveryWriteQueue.run(action);
}

const emptyRecovery = (): LoadedRecovery => ({ activeDocumentId: null, docs: [], archives: new Map() });

async function quietWhenRefused(action: () => Promise<void>): Promise<void> {
  if (webStorageUnavailable) return;
  try { await action(); webStorageProven = true; } catch (error) {
    if (isStorageRefusal(error)) { markStorageUnavailable(error); return; }
    throw error;
  }
}

export function saveRecovery(input: RecoverySaveInput, commit?: BackgroundCommit): Promise<RecoveryWritten> {
  return serializeRecoveryWrite(async () => {
    if (isTauri()) return await saveTauri(input);
    if (webStorageUnavailable) throw new RecoveryStorageUnavailableError();
    await webSession();
    if (webHoldError) throw webHoldError;
    try {
      const prepared = await prepareWebSourceCopies(input);
      const hadRestoredWeb = restoredWeb !== undefined;
      const cleanup = await saveWeb(prepared.input, prepared.reusedCopies, prepared.fallbacks, prepared.resolvedCopies, commit);
      webStorageProven = true;
      commitSourceCopies(new Map(prepared.input.documents.flatMap(document => document.ifcSource
        && prepared.resolvedCopies.has(document.id) && !prepared.retry.has(document.id)
        ? [[document.id, document.ifcSource.sha256] as const] : [])));
      for (const id of prepared.failed) input.onSourceCopyFailure?.(id);
      if (sourceCopiesUsed || hadRestoredWeb || cleanup.transferredReferences.size > 0
        || pendingSourceGenerations.size > 0) await cleanupWebSourceCopies(cleanup).catch(() => {});
      return { retryCopies: new Set([...prepared.retry, ...prepared.optionalFailed]), pending: writtenPending(prepared.input.documents) };
    } catch (error) { throw asStorageRefusal(error); }
  });
}

export async function loadRecovery(): Promise<LoadedRecovery> {
  let loaded: LoadedRecovery;
  if (isTauri()) {
    loaded = await loadTauri();
    if (loaded.superseded) await retainRestoredRecovery(loaded.superseded.map(({ doc }) => doc));
  } else if (webStorageUnavailable) return emptyRecovery();
  else loaded = await guardWebRead(loadWeb) ?? emptyRecovery();
  for (const bytes of loaded.archives.values()) await precomputeSha256(bytes);
  return loaded;
}

export function clearRecovery(): Promise<void> {
  forgetSourceCopies();
  return serializeRecoveryWrite(() => (isTauri() ? clearTauri() : quietWhenRefused(async () => {
    const cleanup = await clearWeb();
    setWebHoldError(null);
    await cleanupWebSourceCopies(cleanup).catch(() => {});
  })));
}

export function clearOwnRecovery(): Promise<void> {
  commitSourceCopies(new Map());
  return serializeRecoveryWrite(() => (isTauri() ? clearOwnTauri() : Promise.resolve()));
}

export function holdRecoveryForLater(restoredDocumentIds: readonly string[] = []): Promise<void> {
  return serializeRecoveryWrite(() => (isTauri() ? holdTauri(restoredDocumentIds) : quietWhenRefused(holdWeb)));
}

export function retainRestoredRecovery(
  docs: readonly LoadedRecoveryDoc[], mode: 'complete' | 'partial' = 'complete', loadedSourceIds?: ReadonlySet<string>,
): Promise<void> {
  return serializeRecoveryWrite(async () => {
    if (isTauri()) {
      if (mode === 'partial') {
        await holdTauri(docs.map(doc => doc.id));
        return;
      }
      for (const document of docs) {
        const { desktopSnapshotName: name, id, filePath, isDirty, datesAsRecorded, xerArchive } = document;
        if (!name) continue;
        adoptedIfc.add(name);
        restoredIfc.set(name, { id, ifc: name, filePath, isDirty, datesAsRecorded,
          ...(xerArchive ? { xerArchive } : {}), ...siteMetaFields(document), ...foreignSourceMetaFields(document),
          ...ifcSourceMetaFields(document), ...snapshotIdentityFields(document), ...ifcxMetaFields(document),
          ...savedAfterFields(document),
        });
      }
    } else {
      for (const doc of docs) if (doc.ifcx && !manifestCaptures.has(doc.id)) manifestCaptures.set(doc.id, 0);
      const sources = new Map(docs.filter(doc => doc.ifcSource && doc.sourceCopyDocumentKey).map(doc => [
        doc.id, { ifcSource: doc.ifcSource, sourceCopyDocumentKey: doc.sourceCopyDocumentKey,
          foreignSource: doc.foreignSource, sourceLoaded: loadedSourceIds?.has(doc.id) ?? true },
      ]));
      const accepted = new Set(docs.map(doc => doc.id));
      const partial = mode === 'partial' || !!(await webSession()).damaged?.size;
      restoredWeb = { sources, accepted, partial };
      if (partial) await quietWhenRefused(() => holdWeb(accepted));
    }
  });
}

export function recoveryHandoffPending(): boolean {
  return restoredIfc.size > 0 || restoredWeb !== undefined;
}

export function closedDuringRecoveryHandoff(open: readonly { id: string }[]): boolean {
  const skipped = restoredWeb?.skipped;
  for (const [id, capture] of manifestCaptures) {
    if (typeof capture === 'object' && !open.some(document => document.id === id)) return true;
  }
  if (!skipped?.size) return false;
  const remaining = new Set(open.map(document => document.id));
  for (const id of skipped) if (!remaining.has(id)) return true;
  return false;
}
