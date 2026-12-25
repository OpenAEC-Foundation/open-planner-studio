import { isTauri } from '@/utils/platform';
import {
  fileIdentityFsTauri, knownTargetContentOfPathTauri, observeRegularFileTauri, pathStampTauri, readBytesFromRefTauri,
  readFromRefTauri, readTargetPathTauri, saveNewBytesToRefTauri, saveToRefTauri, scanTargetPathTauri,
  sourceTargetContentOfPathTauri,
} from './tauriBackend';
import type { FileIdentityFs } from './fileIdentity';
import type { FileData, RefuseBeforePlace } from './fileAccessTypes';
import type { FileStamp, StampOut } from './fileStamps';
import type { SourceTargetContent } from './sourceTargetContent';
import type { OwnBomVersion, TargetForeignScan } from '@/services/ifc/foreign/targetForeignScan';
import type { TargetFingerprint } from '@/state/documentContractTypes';

export interface PathFiles {
  readonly replacesWithRecords: boolean;
  identity(): Promise<FileIdentityFs>;
  scanTarget(path: string, ownBomVersion?: OwnBomVersion | null): Promise<TargetForeignScan | null>;
  readTarget(path: string): Promise<Uint8Array | null>;
  stamp(path: string): Promise<FileStamp | null>;
  sourceTargetContent(path: string, expected: Uint8Array): Promise<SourceTargetContent>;
  knownTargetContent(path: string, known: TargetFingerprint): Promise<SourceTargetContent>;
  observe(path: string): Promise<Uint8Array | 'unreadable' | 'missing' | null>;
  write(path: string, data: FileData, refuseBeforePlace?: RefuseBeforePlace | null, stampOut?: StampOut | null): Promise<boolean>;
  writeNew(path: string, bytes: Uint8Array, refuseBeforePlace?: RefuseBeforePlace | null): Promise<boolean>;
  readText(path: string): Promise<string | null>;
  readBytes(path: string): Promise<Uint8Array | null>;
}

const tauriPathFiles: PathFiles = {
  replacesWithRecords: true,
  identity: fileIdentityFsTauri,
  scanTarget: scanTargetPathTauri,
  readTarget: readTargetPathTauri,
  stamp: pathStampTauri,
  sourceTargetContent: sourceTargetContentOfPathTauri,
  knownTargetContent: knownTargetContentOfPathTauri,
  observe: observeRegularFileTauri,
  write: (path, data, refuseBeforePlace, stampOut) => saveToRefTauri({ kind: 'path', path }, data, refuseBeforePlace, stampOut),
  writeNew: (path, bytes, refuseBeforePlace) => saveNewBytesToRefTauri({ kind: 'path', path }, bytes, refuseBeforePlace),
  readText: path => readFromRefTauri({ kind: 'path', path }),
  readBytes: path => readBytesFromRefTauri({ kind: 'path', path }),
};

export class UntouchedTargetError extends Error {
  constructor(readonly cause: Error) {
    super(cause.message);
    this.name = 'UntouchedTargetError';
  }
}

let installed: PathFiles | null = null;

export function installPathFiles(files: PathFiles | null): void {
  installed = files;
}

export function pathFiles(): PathFiles | null {
  return installed ?? (isTauri() ? tauriPathFiles : null);
}
