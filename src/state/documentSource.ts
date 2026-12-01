import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import { foreignSourceMarkFor, type ForeignSourceMark } from '@/services/ifc/foreign/foreignSourceMark';
import type { IfcSourceSettlement, PendingIfcSource } from '@/services/importTypes';
import type { DocumentPayload } from './documentContract';
import type { AppState } from './appStore';

export interface SourceScanTarget {
  readonly filePath: string | null;
  readonly siteFileId: string | null;
  readonly fileHandle: FileSystemFileHandle | null;
}

export class SourceScan {
  constructor(
    readonly pending: PendingIfcSource,
    readonly opened: DocumentPayload,
    readonly target: SourceScanTarget,
  ) {}

  get sha256(): string {
    return this.pending.sha256;
  }

  refusedMark(): ForeignSourceMark {
    return {
      sha256: this.pending.sha256, byteLength: this.pending.bytes.byteLength,
      filePath: this.target.filePath, siteFileId: this.target.siteFileId, handle: this.target.fileHandle, sourceMissing: true,
    };
  }
}

export interface ScannedDocuments {
  readonly activeDocumentId: string;
  readonly documents: readonly { readonly id: string; readonly sourceScan?: SourceScan }[];
}

export function sourceScanOf(s: ScannedDocuments, documentId: string = s.activeDocumentId): SourceScan | undefined {
  return s.documents.find(entry => entry.id === documentId)?.sourceScan;
}

export function sourceScanPending(s: ScannedDocuments, documentId: string = s.activeDocumentId): boolean {
  return sourceScanOf(s, documentId) !== undefined;
}

type SettledSourceFields = Pick<DocumentPayload, 'ifcSource' | 'foreignSourceMark'>;

export function settledSourceFields(scan: SourceScan, settlement: IfcSourceSettlement, opened: (source: IfcSource) => IfcSource): SettledSourceFields {
  if (settlement.kind === 'refused') return { ifcSource: null, foreignSourceMark: scan.refusedMark() };
  const source = settlement.source && settlement.source.foreign ? opened(settlement.source) : settlement.source;
  return { ifcSource: source, foreignSourceMark: foreignSourceMarkFor(source, scan.target) };
}

interface SettlingDocuments extends ScannedDocuments {
  ifcSourceOf(documentId: string): Promise<IfcSource | null>;
}

export async function untilSourceSettled(state: () => SettlingDocuments, documentId: () => string = () => state().activeDocumentId): Promise<void> {
  for (let id = documentId(); sourceScanPending(state(), id); id = documentId()) await state().ifcSourceOf(id);
}

export async function untilAllSourcesSettled(state: () => SettlingDocuments): Promise<void> {
  for (let entry = state().documents.find(document => document.sourceScan); entry; entry = state().documents.find(document => document.sourceScan)) {
    await state().ifcSourceOf(entry.id);
  }
}

export function afterSourceSettled<T>(state: () => SettlingDocuments, documentId: () => string, then: () => Promise<T>): Promise<T> {
  return sourceScanPending(state(), documentId()) ? untilSourceSettled(state, documentId).then(then) : then();
}

export function afterAllSourcesSettled<T>(state: () => SettlingDocuments, then: () => Promise<T>): Promise<T> {
  return state().documents.some(document => document.sourceScan) ? untilAllSourcesSettled(state).then(then) : then();
}

export async function settledOpenDocuments(state: () => AppState): Promise<{ state: AppState; docs: { id: string; payload: DocumentPayload }[] }> {
  await untilAllSourcesSettled(state);
  const settled = state();
  return { state: settled, docs: settled.getOpenDocumentPayloads() };
}
