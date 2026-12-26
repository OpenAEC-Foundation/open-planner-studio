export interface FileFilter {
  name: string;
  extensions: string[];
}

import type { FileRef } from './fileRef';
import type { ProtectedPath } from './fileIdentity';
import type { StampOut } from './fileStamps';
export type { FileRef } from './fileRef';

export interface SaveTargetFields {
  filePath: string | null;
  fileHandle: FileSystemFileHandle | null;
  siteFileId: string | null;
}

export interface OpenedFile {
  name: string;
  content: string;
  bytes?: Uint8Array;
  ref: FileRef | null;
  replaceRemnants?: RemnantEvent[];
}

export interface OpenDialogOpts {
  binaryExtensions?: string[];
  beforeRead?: (ref: Extract<FileRef, { kind: 'handle' }>) => void;
}

export interface SaveDialogOpts {
  preferDownloads?: boolean;
  mime?: string;
  refuseTarget?: SaveTargetCheck | null;
  refuseDownload?: (() => boolean) | null;
  refuseBeforePlace?: RefuseBeforePlace | null;
  stampOut?: StampOut | null;
}

export type SaveTargetCheck = (target: FileRef, emptiedByPicker?: boolean) => Promise<boolean>;

export type RefuseBeforePlace = (() => boolean) & {
  readonly ready?: Promise<unknown>;
  readonly refuseStagedHandle?: (handle: FileSystemFileHandle) => Promise<boolean>;
  readonly protectedPaths?: () => readonly ProtectedPath[];
  readonly onProtectedTarget?: () => void;
};

export type FileData = string | Uint8Array;

export interface SaveOutcome {
  ref: FileRef | null;
  name: string;
  viaDownload?: boolean;
}

export interface PickedSaveTarget {
  path: string;
  current: Uint8Array | 'unreadable' | null;
}

export type RemnantEvent =
  | { kind: 'unsaved-schedule'; target: string; copy: string }
  | { kind: 'left-over'; target: string; path: string };

export type ReplaceCopyKind = 'other-program' | 'unsaved-schedule';
export type ReplaceCopyLabel = (kind: ReplaceCopyKind) => string;

export interface ReplaceRecord {
  id: string;
  path: string;
  vorigeSha256: string;
  pendingSha256: string;
  legacyPreviousName?: true;
}

export interface SiteFileInfo {
  id: string;
  name: string;
  version?: string;
  modified?: string;
  size?: number;
}

export interface SiteVersionInfo {
  version: string;
  modified?: string;
  author?: string;
  label?: string;
}

export interface SiteStorage {
  list(query?: { extensions?: string[] }): Promise<SiteFileInfo[]>;
  open(id: string, version?: string): Promise<{ file: SiteFileInfo; data: Blob | ArrayBuffer | Uint8Array | string; readOnly?: boolean }>;
  save(request: { id?: string; name: string; data: Blob; baseVersion?: string }): Promise<SiteFileInfo>;
  versions(id: string): Promise<SiteVersionInfo[]>;
}

export const SITE_CONFLICT_CODE = 'conflict';
