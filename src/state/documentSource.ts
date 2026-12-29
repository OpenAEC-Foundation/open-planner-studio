import type { IfcSource } from '@/services/ifc/foreign/ifcSource';
import { foreignSourceMarkFor, type ForeignSourceMark } from '@/services/ifc/foreign/foreignSourceMark';
import type { IfcSourceSettlement, ImportResult, PendingIfcSource } from '@/services/importTypes';
import type { AppState } from './appStoreFactory';
import type { DocumentPayload } from './documentContract';
import { documentContentOf, type DocumentContentRef } from './documentSaveState';
import { createSnapshot, snapshotOfPayload, type Snapshot } from './snapshot';
import { sameValue } from '@/utils/sameValue';
import type { DocumentDataHistoryDelta, OpeningPosition, SessionHistoryEvent } from './sessionHistory';
import type { NotifyInput } from './slices/types';
import { sortedKeys, type ReadBase } from './openingReread';

export interface SourceScanTarget {
  readonly filePath: string | null;
  readonly siteFileId: string | null;
  readonly fileHandle: FileSystemFileHandle | null;
}

type ScanRead = {
  readonly pending: PendingIfcSource;
  readonly opened: DocumentPayload;
  readonly reopen: (into: AppState, result: ImportResult) => void;
};

const scanReads = new WeakMap<SourceScan, ScanRead>();

function readOf(scan: SourceScan): ScanRead {
  const read = scanReads.get(scan);
  if (!read) throw new Error('SourceScan: de scan is al afgerond');
  return read;
}

export class SourceScan {
  constructor(
    pending: PendingIfcSource,
    opened: DocumentPayload,
    readonly target: SourceScanTarget,
    readonly fingerprinted: boolean,
    reopen: (into: AppState, result: ImportResult) => void,
  ) {
    scanReads.set(this, { pending, opened, reopen });
  }

  get pending(): PendingIfcSource { return readOf(this).pending; }
  get opened(): DocumentPayload { return readOf(this).opened; }
  get reopen(): (into: AppState, result: ImportResult) => void { return readOf(this).reopen; }

  end(): void {
    scanReads.get(this)?.pending.release();
    scanReads.delete(this);
    openedDocuments.delete(this);
  }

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

export interface CopiedTitle {
  readonly generated: string;
  readonly from: string;
}

export interface OpenedDocument {
  readonly dirty: boolean;
  readonly history: string;
  readonly effective: Snapshot;
  readonly raw: Snapshot;
  readonly opening: OpeningPosition | null;
  readonly copiedLineage: ReadBase | null;
  readonly copiedTitle: CopiedTitle | null;
  readonly target: SourceScanTarget;
  readonly notices: ReadonlySet<string>;
}

const openedDocuments = new WeakMap<SourceScan, Map<string, OpenedDocument>>();

export function rememberOpened(scan: SourceScan, documentId: string, opened: OpenedDocument): void {
  let byDocument = openedDocuments.get(scan);
  if (!byDocument) openedDocuments.set(scan, byDocument = new Map());
  byDocument.set(documentId, opened);
}

export function openedFor(scan: SourceScan, documentId: string): OpenedDocument | undefined {
  return openedDocuments.get(scan)?.get(documentId);
}

const dataDeltaOf = (event: SessionHistoryEvent, documentId: string) => event.deltas
  .find((delta): delta is DocumentDataHistoryDelta => delta.kind === 'document-data' && delta.documentId === documentId);

const dataHistoryOf = (state: Pick<AppState, 'historyEvents'>, documentId: string): string => state.historyEvents
  .filter(event => dataDeltaOf(event, documentId)).map(event => `${event.id}:${event.state}`).join(' ');

export const noticeSignature = (notice: NotifyInput): string => JSON.stringify([
  notice.severity, notice.messageKey, notice.params ?? null, notice.numberParams ?? null, notice.detail ?? null,
  notice.detailKey ?? null, notice.detailParams ?? null, notice.detailLines ?? null,
], sortedKeys);

type DocumentFields = Pick<DocumentPayload, 'isDirty' | 'filePath' | 'siteFileId' | 'fileHandle'>;

function effectiveDocument(state: AppState, documentId: string): { fields: DocumentFields; effective: Snapshot } | null {
  if (documentId === state.activeDocumentId) return { fields: state, effective: createSnapshot(state) };
  const payload = state.documents.find(document => document.id === documentId)?.payload;
  return payload ? { fields: payload, effective: snapshotOfPayload(payload) } : null;
}

export function openedDocument(state: AppState, documentId: string, openingSequence: number, target: SourceScanTarget): OpenedDocument {
  const effective = createSnapshot(state);
  const opening = state.historyEvents.find(event => dataDeltaOf(event, documentId));
  return {
    dirty: state.isDirty,
    history: dataHistoryOf(state, documentId),
    effective,
    raw: (opening && dataDeltaOf(opening, documentId)?.before) ?? effective,
    opening: { eventId: opening?.id ?? null, sequence: openingSequence },
    copiedLineage: null,
    copiedTitle: null,
    target,
    notices: new Set(),
  };
}

export function withOpeningNotices(opened: OpenedDocument, notices: readonly NotifyInput[]): OpenedDocument {
  return { ...opened, notices: new Set(notices.map(noticeSignature)) };
}

export interface UserLineage {
  readonly live: ReadBase | null;
  readonly history: ReadBase | null;
}

export function userLineage(state: Pick<AppState, 'historyEvents'>, opened: OpenedDocument): UserLineage {
  if (!opened.opening) return { live: opened.copiedLineage, history: opened.copiedLineage };
  const id = opened.opening.eventId;
  if (id === null) return { live: 'opened', history: 'opened' };
  const event = state.historyEvents.find(candidate => candidate.id === id);
  if (!event) return { live: null, history: null };
  return { live: event.state === 'applied' ? 'opened' : 'raw', history: 'opened' };
}

export function rememberCopy(
  state: AppState, scan: SourceScan, fromId: string, copyId: string, target: SourceScanTarget, generatedTitle: string | null,
): void {
  const from = openedFor(scan, fromId);
  if (!from) return;
  const sourceTitle = liveSnapshotOf(state, fromId)?.project.name ?? '';
  const copiedTitle = generatedTitle === null ? null : {
    generated: generatedTitle,
    from: from.copiedTitle && sourceTitle === from.copiedTitle.generated ? from.copiedTitle.from : sourceTitle,
  };
  rememberOpened(scan, copyId, {
    ...from, dirty: true, history: '', opening: null, copiedLineage: userLineage(state, from).live, copiedTitle, target,
  });
}

const withTitle = (snapshot: Snapshot, name: string): Snapshot => ({ ...snapshot, project: { ...snapshot.project, name } });

export function rebaseCopiedTitle<L>(
  rebase: (snapshot: Snapshot, lineage: L) => Snapshot | null, title: CopiedTitle | null, regenerate: (from: string) => string,
): (snapshot: Snapshot, lineage: L) => Snapshot | null {
  if (!title) return rebase;
  const done = new Map<L, Map<Snapshot, Snapshot | null>>();
  return (snapshot, lineage) => {
    if (snapshot.project.name !== title.generated) return rebase(snapshot, lineage);
    let byLineage = done.get(lineage);
    if (!byLineage) done.set(lineage, byLineage = new Map());
    if (byLineage.has(snapshot)) return byLineage.get(snapshot)!;
    const next = rebase(withTitle(snapshot, title.from), lineage);
    const out = next && withTitle(next, next.project.name === title.from ? title.generated : regenerate(next.project.name));
    byLineage.set(snapshot, out);
    return out;
  };
}

export function onOpenedTarget(state: AppState, opened: OpenedDocument, documentId: string): boolean {
  const fields = effectiveDocument(state, documentId)?.fields;
  return !!fields && fields.filePath === opened.target.filePath && fields.siteFileId === opened.target.siteFileId
    && fields.fileHandle === opened.target.fileHandle;
}

export function untouchedSinceOpen(state: AppState, documentId: string, opened: OpenedDocument): boolean {
  const now = effectiveDocument(state, documentId);
  if (!now || !opened.opening) return false;
  const { fields, effective } = now;
  return fields.isDirty === opened.dirty && dataHistoryOf(state, documentId) === opened.history
    && (Object.keys(effective) as (keyof Snapshot)[]).every(key => sameValue(effective[key], opened.effective[key]));
}

export function liveSnapshotOf(state: AppState, documentId: string): Snapshot | null {
  return effectiveDocument(state, documentId)?.effective ?? null;
}

export function userDataSnapshots(state: Pick<AppState, 'historyEvents'>, documentId: string, opened: OpenedDocument): Snapshot[] {
  return state.historyEvents.filter(event => event.id !== opened.opening?.eventId).flatMap((event) => {
    const delta = dataDeltaOf(event, documentId);
    return delta ? [delta.before, delta.after] : [];
  });
}

const KEPT_ON_REREAD = {
  project: false, calendar: false, tasks: false, sequences: false, resources: false, assignments: false, calendars: false,
  activityCodeTypes: false, customFieldDefs: false, customTaskTypes: false, cpmResult: false, resourceLoadResult: false,
  scheduleStale: false, recordedRecalcPending: false, recordedDates: false, datesAsRecorded: false, minuteModelPending: false, baselines: false,
  activeBaselineId: false, comparedBaselineIds: false, knownTargetFingerprint: false, fileFormat: false, isDirty: false,
  xerImportMetadata: false, xerSourceArchive: false, xerSourceProjectId: false, ifcSource: false, ifcxSource: false, recoveredIfcxBom: false, ifcxReferences: false,
  foreignSourceMark: false, importPristine: false, xerArchiveIssue: false, ifcGlobalIds: false, ifcLiteralCalendarIds: false, ifcUnreadableJson: false,
  selectedTaskIds: true, activeTaskId: true, view: true, collapsedTaskIds: true, filePath: true, fileHandle: true,
  siteFileId: true, siteFileVersion: true, autoSaveToFile: true, autoSaveStart: true, taskTypesVisible: true,
} as const satisfies Record<keyof DocumentPayload, boolean>;

export function rereadKeepingLive(live: DocumentPayload, reread: DocumentPayload): DocumentPayload {
  const out = { ...reread } as Record<keyof DocumentPayload, unknown>;
  for (const key of Object.keys(KEPT_ON_REREAD) as (keyof DocumentPayload)[]) {
    if (KEPT_ON_REREAD[key]) out[key] = live[key];
  }
  return out as unknown as DocumentPayload;
}

export function sourceScanOf(s: ScannedDocuments, documentId: string = s.activeDocumentId): SourceScan | undefined {
  return s.documents.find(entry => entry.id === documentId)?.sourceScan;
}

export function scanCarried(s: ScannedDocuments, scan: SourceScan): boolean {
  return s.documents.some(entry => entry.sourceScan === scan);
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
