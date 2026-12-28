import { isTauri } from '@/utils/platform';
import { saveDataDialogTauri, saveNewBytesDialogTauri, pickSaveTargetTauri } from './tauriBackend';
import { pathFiles } from './pathFiles';
import { openFileDialogTauri, readOpenedPathTauri } from './tauriOpenPath';
import { tauriPathReadCheck } from './atomicWrite';
import type { FileIdentityFs } from './fileIdentity';
import type { TargetReaders } from './foreignSourceTarget';
import { latestSiteVersion, readSiteSourceFile } from './siteBackend';
import { siteStamp, stampPathReadLater, type StampOut } from './fileStamps';
import {
  openFileDialogWeb, saveDataDialogWeb, saveToRefWeb, saveToRefWithoutPromptWeb, canWriteToRefWithoutPromptWeb, readFromRefWeb, readBytesFromRefWeb,
  saveNewBytesDialogWeb, saveNewBytesToRefWeb, handleWritePermissionWeb, replaceHandleWithBytesWeb,
} from './webBackend';
import { siteStorageAvailable } from './siteHost';
import { sourceTargetContentOfHandle, type SourceTargetContent } from './sourceTargetContent';
import { knownTargetContentOfHandle } from './knownTargetContent';
import type { TargetFingerprint } from '@/state/documentContractTypes';
import type {
  FileData, FileFilter, OpenDialogOpts, OpenedFile, PickedSaveTarget,
  RefuseBeforePlace, SaveDialogOpts, SaveOutcome, SaveTargetCheck, SaveTargetFields,
} from './fileAccessTypes';
export type {
  FileData, FileFilter, OpenDialogOpts, OpenedFile, PickedSaveTarget,
  RefuseBeforePlace, SaveDialogOpts, SaveOutcome, SaveTargetCheck, SaveTargetFields,
} from './fileAccessTypes';
import type { FileRef } from './fileRef';

export { sameFileRef, sameFileRefSync } from './fileRef';
export type { FileRef } from './fileRef';

export function saveTargetRef(doc: SaveTargetFields, paths: boolean = pathFiles() !== null): FileRef | null {
  if (doc.siteFileId) return { kind: 'site', id: doc.siteFileId };
  if (doc.fileHandle) return { kind: 'handle', handle: doc.fileHandle };
  if (paths && doc.filePath) return { kind: 'path', path: doc.filePath };
  return null;
}

type CheckedSaveDialogOpts = SaveDialogOpts & { refuseTarget: SaveTargetCheck | null };

export function canPickSaveTarget(): boolean {
  return isTauri() || typeof window !== 'undefined';
}

export function supportsHandles(): boolean {
  return isTauri() || (typeof window !== 'undefined' && 'showOpenFilePicker' in window);
}

export function supportsRecentFiles(): boolean {
  return supportsHandles() || siteStorageAvailable();
}

export function openFileDialog(filters: FileFilter[], opts?: OpenDialogOpts): Promise<OpenedFile | null> {
  return isTauri() ? openFileDialogTauri(filters, opts) : openFileDialogWeb(filters, opts);
}

export function fileIdentityFs(): Promise<FileIdentityFs | undefined> {
  const paths = pathFiles();
  return paths ? paths.identity() : Promise.resolve(undefined);
}

export function writeTargetReaders(): TargetReaders {
  const paths = pathFiles();
  return {
    ...(paths ? { scanPath: paths.scanTarget, readPath: paths.readTarget, stampPath: paths.stamp } : {}),
    ...(siteStorageAvailable() ? {
      readSite: async (id: string) => (await readSiteSourceFile(id)).bytes(),
      stampSite: async (id: string) => {
        const latest = await latestSiteVersion(id);
        return latest ? siteStamp(id, latest.version) : null;
      },
    } : {}),
  };
}

type LocalTargetRef = Extract<FileRef, { kind: 'path' | 'handle' }>;

export function localTargetName(ref: LocalTargetRef): string {
  return ref.kind === 'path' ? ref.path : ref.handle.name;
}

export function sourceTargetContent(ref: LocalTargetRef, expected: Uint8Array): Promise<SourceTargetContent> {
  if (ref.kind === 'handle') return sourceTargetContentOfHandle(ref.handle, expected);
  const paths = pathFiles();
  if (!paths) return Promise.reject(new Error('Een pad is in de browser geen doel om te vergelijken.'));
  return paths.sourceTargetContent(ref.path, expected);
}

export function knownTargetContent(ref: LocalTargetRef, known: TargetFingerprint): Promise<SourceTargetContent> {
  if (ref.kind === 'handle') return knownTargetContentOfHandle(ref.handle, known);
  const paths = pathFiles();
  if (!paths) return Promise.reject(new Error('Een pad is in de browser geen doel om te vergelijken.'));
  return paths.knownTargetContent(ref.path, known);
}

export function handleWritePermission(ref: Extract<FileRef, { kind: 'handle' }>): Promise<boolean> {
  return handleWritePermissionWeb(ref.handle);
}
export function replaceHandleWithBytes(
  ref: Extract<FileRef, { kind: 'handle' }>, bytes: Uint8Array, stillSource: () => Promise<boolean>,
  refuseBeforePlace: RefuseBeforePlace,
): Promise<boolean> {
  return replaceHandleWithBytesWeb(ref.handle, bytes, stillSource, refuseBeforePlace);
}

export function saveDataDialog(
  defaultName: string, data: FileData, filters: FileFilter[], opts: CheckedSaveDialogOpts,
): Promise<SaveOutcome | null> {
  return isTauri() ? saveDataDialogTauri(defaultName, data, filters, opts) : saveDataDialogWeb(defaultName, data, filters, opts);
}

export function saveFileDialog(
  defaultName: string, content: string, filters: FileFilter[], opts: CheckedSaveDialogOpts,
): Promise<SaveOutcome | null> {
  return saveDataDialog(defaultName, content, filters, opts);
}

export function saveBytesDialog(
  defaultName: string, bytes: Uint8Array, filters: FileFilter[], opts: CheckedSaveDialogOpts,
): Promise<SaveOutcome | null> {
  return saveDataDialog(defaultName, bytes, filters, opts);
}

export function saveNewBytesDialog(
  defaultName: string, bytes: Uint8Array, filters: FileFilter[], opts: CheckedSaveDialogOpts,
): Promise<SaveOutcome | null> {
  return isTauri()
    ? saveNewBytesDialogTauri(defaultName, bytes, filters, opts)
    : saveNewBytesDialogWeb(defaultName, bytes, opts);
}

export function pickSaveTarget(defaultName: string, filters: FileFilter[]): Promise<PickedSaveTarget | null> {
  if (!isTauri()) return Promise.reject(new Error('De bestandskiezer zonder schrijven bestaat alleen op de desktop.'));
  return pickSaveTargetTauri(defaultName, filters);
}

export function saveNewBytesToRef(ref: FileRef, bytes: Uint8Array, refuseBeforePlace?: RefuseBeforePlace | null): Promise<boolean> {
  if (ref.kind === 'site') return Promise.resolve(false);
  const paths = pathFiles();
  if (paths) return ref.kind === 'path' ? paths.writeNew(ref.path, bytes, refuseBeforePlace) : Promise.resolve(false);
  return saveNewBytesToRefWeb(ref, bytes);
}

export function saveToRef(
  ref: FileRef, data: FileData, refuseBeforePlace?: RefuseBeforePlace | null, writeGranted = false, stampOut?: StampOut | null,
): Promise<boolean> {
  if (ref.kind === 'site') return Promise.resolve(false);
  const paths = pathFiles();
  if (paths) return ref.kind === 'path' ? paths.write(ref.path, data, refuseBeforePlace, stampOut) : Promise.resolve(false);
  return saveToRefWeb(ref, data, refuseBeforePlace, writeGranted, stampOut);
}

export function canWriteToRefWithoutPrompt(ref: FileRef): Promise<boolean> {
  if (ref.kind === 'site') return Promise.resolve(false);
  return pathFiles() ? Promise.resolve(ref.kind === 'path') : canWriteToRefWithoutPromptWeb(ref);
}

export function saveToRefWithoutPrompt(
  ref: FileRef, data: FileData, refuseBeforePlace?: RefuseBeforePlace | null, stampOut?: StampOut | null,
): Promise<boolean> {
  if (ref.kind === 'site') return Promise.resolve(false);
  const paths = pathFiles();
  if (paths) return ref.kind === 'path' ? paths.write(ref.path, data, refuseBeforePlace, stampOut) : Promise.resolve(false);
  return saveToRefWithoutPromptWeb(ref, data, refuseBeforePlace, stampOut);
}

export function readFromRef(ref: FileRef): Promise<string | null> {
  if (ref.kind === 'site') return Promise.resolve(null);
  const paths = pathFiles();
  if (paths) return ref.kind === 'path' ? paths.readText(ref.path) : Promise.resolve(null);
  return readFromRefWeb(ref);
}

export function readOpenedPath(path: string, asBytes: boolean): Promise<OpenedFile> {
  return readOpenedPathTauri(path, asBytes);
}

export function stampOpenedReadLater(bytes: Uint8Array): void {
  if (!isTauri()) return;
  void import('@tauri-apps/plugin-fs').then(fs => stampPathReadLater(bytes, tauriPathReadCheck(fs))).catch(() => {});
}

export function readBytesFromRef(ref: FileRef): Promise<Uint8Array | null> {
  if (ref.kind === 'site') return Promise.resolve(null);
  const paths = pathFiles();
  if (paths) return ref.kind === 'path' ? paths.readBytes(ref.path) : Promise.resolve(null);
  return readBytesFromRefWeb(ref);
}
