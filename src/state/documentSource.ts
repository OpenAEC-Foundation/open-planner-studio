import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import { foreignSourceMarkFor, type ForeignSourceMark } from '@/services/ifc/foreign/foreignSourceMark';
import type { IfcSourceSettlement, ImportResult, PendingIfcSource } from '@/services/importTypes';
import type { AppState } from './appStoreFactory';
import type { DocumentPayload } from './documentContract';
import { documentContentOf, type DocumentContentRef } from './documentSaveState';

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
    readonly fingerprinted: boolean,
    readonly reopen: (into: AppState, result: ImportResult) => void,
  ) {}

  refusedMark(sha256: string): ForeignSourceMark {
    return {
      sha256, byteLength: this.pending.bytes.byteLength,
      filePath: this.target.filePath, siteFileId: this.target.siteFileId, handle: this.target.fileHandle, sourceMissing: true,
    };
  }
}

export interface ScannedDocuments {
  readonly activeDocumentId: string;
  readonly documents: readonly { readonly id: string; readonly sourceScan?: SourceScan }[];
}

export function setSourceScan(entry: { sourceScan?: SourceScan }, scan: SourceScan | null): void {
  if (scan) entry.sourceScan = scan;
  else delete entry.sourceScan;
}

export function reopenedAsleep<P>(entry: { payload: P | null; sourceScan?: SourceScan }, payload: P): void {
  entry.payload = payload;
  delete entry.sourceScan;
}

export function sourceScanOf(s: ScannedDocuments, documentId: string = s.activeDocumentId): SourceScan | undefined {
  return s.documents.find(entry => entry.id === documentId)?.sourceScan;
}

export function sourceScanPending(s: ScannedDocuments, documentId: string = s.activeDocumentId): boolean {
  return sourceScanOf(s, documentId) !== undefined;
}

type SettledSourceFields = Pick<DocumentPayload, 'ifcSource' | 'foreignSourceMark'>;

export function settledSourceFields(
  scan: SourceScan, settlement: Exclude<IfcSourceSettlement, { kind: 'reread' }>, sha256: string, opened: (source: IfcSource) => IfcSource,
): SettledSourceFields {
  if (settlement.kind === 'refused') return { ifcSource: null, foreignSourceMark: scan.refusedMark(sha256) };
  const source = settlement.source?.foreign ? opened(settlement.source) : null;
  return { ifcSource: source, foreignSourceMark: foreignSourceMarkFor(source, scan.target) };
}

export const plainStepRead = (source: IfcSource | null | undefined): source is IfcSource =>
  !!source && !source.foreign && source.singleValidStep === true;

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

export async function settledUnchanged(
  state: () => SettlingDocuments & Parameters<typeof documentContentOf>[0], requested: DocumentContentRef,
): Promise<boolean> {
  if (!sourceScanPending(state(), requested.id)) return true;
  await untilSourceSettled(state, () => requested.id);
  const now = state();
  return now.activeDocumentId === requested.id && documentContentOf(now, requested.id)?.content === requested.content;
}

export function afterSourceSettled<T>(state: () => SettlingDocuments, documentId: string, then: () => Promise<T>): Promise<T> {
  return sourceScanPending(state(), documentId) ? untilSourceSettled(state, () => documentId).then(then) : then();
}
