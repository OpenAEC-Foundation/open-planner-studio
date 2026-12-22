import { castDraft } from 'immer';
import { foreignSourceMarkFor, type ForeignSourceMark } from '@/services/ifc/foreign/foreignSourceMark';
import type { IfcSource, PreparedIfcWrite } from '@/services/ifc/foreign/ifcSource';
import type { IfcxModelReferences } from '@/services/ifc/ifcx/modelReferences';
import type { UnreadableOpsJson, XerImportMetadata } from '@/services/importTypes';
import { survivingUnreadableJson, withoutSupersededJson, type WriteIFCInput } from '@/services/ifc/ifcWriter';
import type { XerSourceArchive } from '@/services/xerSourceArchive';
import type { DocumentFileFormat, TargetFingerprint } from './documentContract';

export interface SaveDestinationShape {
  readonly filePath: string | null;
  readonly fileHandle: FileSystemFileHandle | null;
  readonly siteFileId: string | null;
  readonly siteFileVersion: string | null;
  readonly fileFormat: DocumentFileFormat;
}

export interface SavedWriteTarget {
  filePath: string | null;
  fileHandle: FileSystemFileHandle | null;
  siteFileId: string | null;
  siteFileVersion: string | null;
  fileFormat: DocumentFileFormat;
  autoSaveToFile: boolean;
  ifcxReferences: IfcxModelReferences | null;
  ifcSource: IfcSource | null;
  xerImportMetadata: XerImportMetadata | null;
  xerSourceArchive: XerSourceArchive | null;
  xerSourceProjectId: string | null;
  foreignSourceMark: ForeignSourceMark | null;
  knownTargetFingerprint: TargetFingerprint | null;
  ifcGlobalIds: Record<string, string> | null;
  ifcUnreadableJson: readonly UnreadableOpsJson[] | null;
  project: { ifcSchemaUnconfirmed?: string };
}

export function applySaveDestination<T extends SavedWriteTarget>(target: T, destination: SaveDestinationShape): void {
  target.filePath = destination.filePath;
  target.fileHandle = destination.fileHandle;
  target.siteFileId = destination.siteFileId;
  target.siteFileVersion = destination.siteFileId ? destination.siteFileVersion : null;
  target.fileFormat = destination.fileFormat;
  if (destination.siteFileId) target.autoSaveToFile = false;
}

export interface PreparedSourceStampOptions {
  readonly clearIfcxReferences: boolean;
  readonly writtenIfcxReferences: IfcxModelReferences | null;
  readonly dropXerSource: boolean;
  readonly clearForeignMark: boolean;
  readonly foreignSourceMark: ForeignSourceMark | null | undefined;
  readonly prepared: PreparedIfcWrite | undefined;
}

export function applyPreparedSourceStamp(target: SavedWriteTarget, opts: PreparedSourceStampOptions): void {
  if (opts.clearIfcxReferences) target.ifcxReferences = null;
  target.ifcxReferences ??= opts.writtenIfcxReferences;
  if (opts.dropXerSource) {
    delete target.project.ifcSchemaUnconfirmed;
    target.ifcSource = null;
    target.xerImportMetadata = null;
    target.xerSourceArchive = null;
    target.xerSourceProjectId = null;
  }
  if (opts.clearForeignMark && opts.foreignSourceMark) {
    target.ifcSource = null;
    target.foreignSourceMark = { ...opts.foreignSourceMark, sourceMissing: false };
    return;
  }
  if (!opts.prepared) return;
  target.ifcSource = castDraft(opts.prepared.source);
  if (opts.prepared.adoptedTaskGlobalIds) target.ifcGlobalIds = { ...target.ifcGlobalIds, ...opts.prepared.adoptedTaskGlobalIds };
  target.foreignSourceMark = foreignSourceMarkFor(opts.prepared.source, target);
}

export function preparedSourceStampKeepsSource(opts: PreparedSourceStampOptions): boolean {
  return !opts.prepared && !opts.dropXerSource && !(opts.clearForeignMark && opts.foreignSourceMark);
}

export interface CarriedJsonStamp {
  readonly from: readonly UnreadableOpsJson[] | null;
  readonly to: readonly UnreadableOpsJson[] | null;
}

export function carriedJsonStamp(
  from: readonly UnreadableOpsJson[] | null, inputFor: () => WriteIFCInput, keepsBaseline: () => boolean,
): CarriedJsonStamp | undefined {
  if (!from?.length) return undefined;
  const marked = survivingUnreadableJson(inputFor(), true) ?? null;
  const to = keepsBaseline() || !marked?.some(entry => entry.values.some(value => value.superseded)) ? marked : withoutSupersededJson(marked);
  return to === from ? undefined : { from, to };
}

export function applyCarriedJsonStamp(target: SavedWriteTarget, stamp: CarriedJsonStamp | undefined): void {
  if (stamp) target.ifcUnreadableJson = castDraft(stamp.to);
}
