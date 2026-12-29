import type { RecoverySourceCopy } from './recoverySourceCopies';
import { createSerialQueue } from '@/services/asyncUtil';
import { ifcSourceMetaFields, sameRecoveryIfcSource } from './recoveryIfcSource';
import { ifcxMetaFields, sameRecoveryIfcx } from './recoveryIfcx';
import { IfcCalendarTimePrecisionError, IfcMissingReferenceError } from '@/services/ifc/ifcErrors';
import { sameIFCSource, type IFCSaveSource } from '@/state/ifcSaveInput';
import { foreignSourceTargetOf } from '@/services/ifc/foreign/foreignSourceMark';
import {
  foreignSourceMetaFields, sameRecoveryForeignSource, sameRecoverySiteMeta, siteMetaFields,
  type RecoveryArchiveSupplier, type RecoveryDocMetadata, type RecoverySaveInput, type RecoveryWritten,
} from './recoveryStore';
import { decodeXerSourceArchive } from '@/services/xerSourceArchive';
import type { RecoveryBlockedDocument } from './recoveryFlush';
import type { RecoverySnapshot } from './recoverySnapshotInput';
import { pendingIfcSourceSha256, serializeWithReplacementPlan, type RecoveryReplacementSnapshot } from './recoveryPendingSource';
import { hasSharedGlobalIds, type RecoverySnapshotIdentities } from './recoveryIdentity';

export interface RecoverySourceDocument extends RecoveryDocMetadata {
  source: IFCSaveSource;
  sourceCopy?: RecoverySourceCopy;
}

interface PersistedRecoveryState {
  activeDocumentId: string | null;
  documents: RecoveryDocMetadata[];
  sources: ReadonlyMap<string, IFCSaveSource>;
  copyVersions?: ReadonlyMap<string, string | null>;
}

interface RecoveryDelta {
  changedDocuments: RecoverySourceDocument[];
  manifestChanged: boolean;
  needsPersist: boolean;
}

function metadataOf(document: RecoverySourceDocument): RecoveryDocMetadata {
  const { id, filePath, isDirty, datesAsRecorded } = document;
  const sha = document.source.xerSourceArchive?.sha256;
  return {
    id, filePath, isDirty, datesAsRecorded,
    ...(sha ? { xerArchive: sha } : {}),
    ...siteMetaFields(document),
    ...foreignSourceMetaFields({ foreignSource: document.foreignSource !== undefined ? document.foreignSource : foreignSourceTargetOf(document.source.foreignSourceMark) }),
    ...ifcSourceMetaFields(document),
    ...ifcxMetaFields(document),
  };
}

function archiveSuppliers(documents: readonly RecoverySourceDocument[]): Map<string, RecoveryArchiveSupplier> {
  const out = new Map<string, RecoveryArchiveSupplier>();
  for (const document of documents) {
    const archive = document.source.xerSourceArchive;
    if (archive?.sha256 && !out.has(archive.sha256)) out.set(archive.sha256, () => decodeXerSourceArchive(archive));
  }
  return out;
}

function sameMetadata(a: readonly RecoveryDocMetadata[], b: readonly RecoveryDocMetadata[]): boolean {
  return a.length === b.length && a.every((value, index) => {
    const other = b[index];
    return other !== undefined
      && value.id === other.id
      && value.filePath === other.filePath
      && value.isDirty === other.isDirty
      && value.datesAsRecorded === other.datesAsRecorded
      && (value.xerArchive ?? null) === (other.xerArchive ?? null)
      && sameRecoverySiteMeta(value, other)
      && sameRecoveryForeignSource(value, other)
      && sameRecoveryIfcSource(value, other)
      && sameRecoveryIfcx(value, other);
  });
}

export function planRecoveryDelta(
  activeDocumentId: string | null,
  documents: readonly RecoverySourceDocument[],
  persisted: PersistedRecoveryState | null,
): RecoveryDelta {
  const metadata = documents.map(metadataOf);
  const changedDocuments = documents.filter((document) => {
    const previous = persisted?.sources.get(document.id);
    return previous === undefined || !sameIFCSource(previous, document.source);
  });
  const manifestChanged = persisted === null
    || persisted.activeDocumentId !== activeDocumentId
    || !sameMetadata(persisted.documents, metadata)
    || documents.some(d => d.sourceCopy && d.sourceCopy.siteFileVersion !== persisted.copyVersions?.get(d.id));
  return {
    changedDocuments,
    manifestChanged,
    needsPersist: manifestChanged || changedDocuments.length > 0,
  };
}

export function persistedRecoveryState(
  activeDocumentId: string | null,
  documents: readonly RecoverySourceDocument[],
): PersistedRecoveryState {
  return {
    activeDocumentId,
    documents: documents.map(metadataOf),
    sources: new Map(documents.map((document) => [document.id, comparisonSource(document.source)])),
    copyVersions: new Map(documents.flatMap(d => d.sourceCopy ? [[d.id, d.sourceCopy.siteFileVersion] as const] : [])),
  };
}

interface SnapshotIdentities {
  readonly tracked: boolean;
  readonly identities?: RecoverySnapshotIdentities;
}

type CachedSnapshot = { ifc: RecoverySnapshot['ifc']; pendingSha256?: string } & SnapshotIdentities;
type SerializeRecovery = (source: IFCSaveSource, identities: boolean, stop?: AbortSignal) => Promise<string | RecoverySnapshot>;

function snapshotOf(output: string | RecoverySnapshot | RecoveryReplacementSnapshot, tracked: boolean): CachedSnapshot {
  if (typeof output === 'string') return { ifc: output, tracked };
  if ('pendingSha256' in output) return { ...output, tracked };
  return { ifc: output.ifc, tracked, ...(output.identities ? { identities: output.identities } : {}) };
}

const identitiesOf = ({ tracked, identities }: SnapshotIdentities): SnapshotIdentities =>
  identities ? { tracked, identities } : { tracked };

const tracksIdentities = (doc: RecoverySourceDocument) => doc.ifcSource !== undefined || !!doc.ifcx?.references;

function comparisonSource(source: IFCSaveSource): IFCSaveSource {
  return source.ifcSource ? { ...source, ifcSource: null } : source;
}

export class RecoveryDeltaTracker {
  private persisted: PersistedRecoveryState | null = null;
  private unconfirmed = false;
  private readonly serialized = new Map<string, { source: IFCSaveSource } & CachedSnapshot>();
  private readonly prefetched = new Map<string, { source: IFCSaveSource; snapshot: Promise<string | RecoverySnapshot | undefined> }>();
  private committed = new Map<string, SnapshotIdentities>();
  private recordedPending: ReadonlyMap<string, string> = new Map();
  private upserted = new Map<string, SnapshotIdentities>();
  private readonly skipped = new Map<string, RecoveryBlockedDocument>();
  private readonly queue = createSerialQueue();

  runExclusive<T>(action: () => Promise<T>): Promise<T> {
    return this.queue.run(action);
  }

  prefetchOrdinary(documentId: string, documents: readonly RecoverySourceDocument[], serialize: SerializeRecovery): void {
    if (this.queue.isBusy()) return;
    const open = new Set(documents.map(doc => doc.id));
    for (const id of this.prefetched.keys()) if (!open.has(id)) this.prefetched.delete(id);
    for (const document of documents) {
      if (document.id === documentId || tracksIdentities(document) || document.source.ifcSource?.foreign
        || document.source.foreignSourceMark || this.cachedSnapshot(document)) continue;
      const { source, id } = document;
      const persisted = this.persisted?.sources.get(id), existing = this.prefetched.get(id);
      if ((persisted && sameIFCSource(persisted, source)) || (existing && sameIFCSource(existing.source, source))) continue;
      const snapshot = Promise.resolve().then(() => serialize(source, false)).catch(() => undefined);
      this.prefetched.set(id, { source: comparisonSource(source), snapshot });
    }
  }

  async prepareAsync(
    activeDocumentId: string | null,
    documents: readonly RecoverySourceDocument[],
    serialize: SerializeRecovery,
    rewrite?: () => boolean,
  ): Promise<RecoverySaveInput | null> {
    this.skipped.clear();
    const delta = this.delta(activeDocumentId, documents);
    if (!delta.needsPersist && !rewrite?.()) return null;
    for (const document of delta.changedDocuments) {
      if (!this.cachedSnapshot(document)) {
        const tracked = tracksIdentities(document);
        try {
          const prefetched = this.prefetched.get(document.id);
          this.prefetched.delete(document.id);
          const prepared = !tracked && prefetched && sameIFCSource(prefetched.source, document.source) ? await prefetched.snapshot : undefined;
          const output = prepared ?? (document.source.ifcSource?.foreign
            ? await serializeWithReplacementPlan(document.id, document.source, stop => serialize(document.source, tracked, stop))
            : await serialize(document.source, tracked));
          const snapshot = snapshotOf(output, tracked);
          this.serialized.set(document.id, { source: comparisonSource(document.source), ...snapshot });
        } catch (error) {
          if (!(error instanceof IfcCalendarTimePrecisionError || error instanceof IfcMissingReferenceError)) throw error;
          const identity = { id: document.id, name: document.source.project.name };
          this.skipped.set(document.id, error instanceof IfcMissingReferenceError
            ? { ...identity, kind: 'missing-reference', reference: error.referenceKey }
            : { ...identity, kind: 'calendar-precision', minutes: error.minutes });
          console.warn('Crashherstel slaat een document dat niet als IFC kan worden opgeslagen over; de vorige snapshot blijft staan.', document.id, error);
        }
      }
    }
    const retained = this.recoverableDocuments(documents);
    return this.prepare(this.recoverableActiveId(activeDocumentId, retained), retained, () => { throw new Error('Crashherstel-cache ontbreekt.'); },
      rewrite?.());
  }

  private recoverableDocuments(documents: readonly RecoverySourceDocument[]): RecoverySourceDocument[] {
    return documents.flatMap(document => {
      if (!this.skipped.has(document.id)) {
        const snapshot = document.ifcSource && this.cachedSnapshot(document);
        const sha256 = snapshot?.pendingSha256;
        if (document.ifcSource && sha256 && sha256 === pendingIfcSourceSha256(document.id)) {
          return [{ ...document, ifcSource: { ...document.ifcSource, pendingSha256: sha256 } }];
        }
        return [document];
      }
      if (this.unconfirmed) return [];
      const previous = this.persisted?.documents.find(d => d.id === document.id);
      const source = this.persisted?.sources.get(document.id);
      return previous && source ? [{ ...previous, source }] : [];
    });
  }

  private delta(activeDocumentId: string | null, documents: readonly RecoverySourceDocument[]): RecoveryDelta {
    const delta = planRecoveryDelta(activeDocumentId, documents, this.unconfirmed ? null : this.persisted);
    const changed = new Set(delta.changedDocuments);
    const untracked = documents.filter(d => !changed.has(d) && d.ifcSource !== undefined && this.committed.get(d.id)?.tracked === false
      && hasSharedGlobalIds(d.source.ifcGlobalIds));
    if (untracked.length === 0) return delta;
    for (const document of untracked) changed.add(document);
    return { changedDocuments: documents.filter(d => changed.has(d)), manifestChanged: delta.manifestChanged, needsPersist: true };
  }

  private cachedSnapshot(document: RecoverySourceDocument): CachedSnapshot | undefined {
    const cached = this.serialized.get(document.id);
    if (!cached || !sameIFCSource(cached.source, document.source) || (tracksIdentities(document) && !cached.tracked)) return undefined;
    if (typeof cached.ifc !== 'string' && !cached.ifc.utf8.byteLength) return undefined;
    return { ifc: cached.ifc, ...identitiesOf(cached), ...(cached.pendingSha256 ? { pendingSha256: cached.pendingSha256 } : {}) };
  }

  private manifestDocument(document: RecoverySourceDocument): RecoveryDocMetadata {
    const identities = tracksIdentities(document) ? (this.upserted.get(document.id) ?? this.committed.get(document.id))?.identities : undefined;
    return { ...metadataOf(document), ...(identities ? { snapshotIdentities: identities } : {}) };
  }

  private recoverableActiveId(id: string | null, documents: readonly RecoverySourceDocument[]): string | null {
    return documents.some(d => d.id === id) ? id : documents[0]?.id ?? null;
  }

  get skippedDocuments(): readonly RecoveryBlockedDocument[] {
    return [...this.skipped.values()];
  }

  hasPendingSnapshot(activeDocumentId: string | null, documents: readonly RecoverySourceDocument[]): boolean {
    const required = documents.map(d => d.sourceCopy?.optional ? { ...d, sourceCopy: undefined } : d);
    return this.delta(activeDocumentId, required).needsPersist;
  }

  get mayHaveStoredSnapshot(): boolean {
    return this.unconfirmed || this.persisted !== null;
  }

  requireFullWrite(): void {
    this.unconfirmed = true;
  }

  forgetPersisted(): void {
    this.unconfirmed = false;
    this.persisted = null;
    this.committed = new Map();
    this.recordedPending = new Map();
  }

  recordedPendingSha256(documentId: string): string | undefined {
    return this.recordedPending.get(documentId);
  }

  prepare(
    activeDocumentId: string | null,
    documents: readonly RecoverySourceDocument[],
    serialize: (source: IFCSaveSource, identities: boolean) => string | RecoverySnapshot,
    rewrite = false,
  ): RecoverySaveInput | null {
    const delta = this.delta(activeDocumentId, documents);
    if (!delta.needsPersist && !rewrite) return null;
    this.upserted = new Map();
    const upserts: RecoverySaveInput['upserts'] = delta.changedDocuments.map((document) => {
      const tracked = tracksIdentities(document);
      const snapshot = this.cachedSnapshot(document) ?? snapshotOf(serialize(document.source, tracked), tracked);
      this.serialized.set(document.id, { ...snapshot, source: comparisonSource(document.source) });
      this.upserted.set(document.id, identitiesOf(snapshot));
      return { ...this.manifestDocument(document), ifc: snapshot.ifc };
    });
    const archives = archiveSuppliers(documents);
    return {
      activeDocumentId,
      documents: documents.map(document => this.manifestDocument(document)),
      upserts,
      ...(this.skipped.size > 0 ? { skippedDocumentIds: new Set(this.skipped.keys()) } : {}),
      ...(archives.size > 0 ? { archives } : {}),
      ifcSourceCopies: new Map(documents.flatMap(d => d.sourceCopy ? [[d.id, d.sourceCopy] as const] : [])),
    };
  }

  commit(activeDocumentId: string | null, documents: readonly RecoverySourceDocument[], written?: RecoveryWritten): void {
    const retained = this.recoverableDocuments(documents);
    this.unconfirmed = false;
    this.persisted = persistedRecoveryState(this.recoverableActiveId(activeDocumentId, retained), retained);
    this.recordedPending = written?.pending ?? new Map();
    const retryCopies = written?.retryCopies;
    if (retryCopies?.size) {
      this.persisted.copyVersions = new Map([...this.persisted.copyVersions ?? []].filter(([id]) => !retryCopies.has(id)));
    }
    const committed = new Map<string, SnapshotIdentities>();
    for (const { id } of retained) {
      const entry = this.upserted.get(id) ?? this.committed.get(id);
      if (entry) committed.set(id, entry);
    }
    this.committed = committed;
    this.upserted = new Map();
    const openIds = new Set(documents.map((document) => document.id));
    for (const id of this.serialized.keys()) if (!openIds.has(id)) this.serialized.delete(id);
    for (const id of this.prefetched.keys()) if (!openIds.has(id)) this.prefetched.delete(id);
  }
}
