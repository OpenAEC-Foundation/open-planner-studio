import type { FileRef } from '@/services/fileAccess';
import { sameEntry } from '@/services/fileAccess/foreignSourceTarget';
import { readFormatForFile, type FormatReadOptions } from '@/services/formatRegistry';
import { isMultiDocumentImport, type OpenedImport } from '@/services/importTypes';
import type { AppState } from './appStoreFactory';
import type { DocumentPayload, TargetFingerprint } from './documentContract';
import { hasChangedOnDisk } from './documentSaveState';
import { ifcForeignContentEnabled, type FeatureFlagValues } from '@/utils/featureFlags';
import { isIfcxName } from '@/utils/filePath';
import { versionGuarded } from './versionGuard';

type Tabs = Pick<AppState, 'getOpenDocumentPayloads'>;
type TabFile = Pick<DocumentPayload, 'filePath' | 'fileHandle' | 'siteFileId' | 'siteFileVersion' | 'knownTargetFingerprint'>;
export type HandleRef = Extract<FileRef, { kind: 'handle' }>;

export interface OpenLookup {
  readonly hits: readonly { readonly id: string; readonly handle: FileSystemFileHandle }[];
}

export function looksUpOpenTab(readOptions: FormatReadOptions, name: string): boolean {
  if (readOptions.ifcx && isIfcxName(name)) return true;
  return !!readOptions.ifcBytes && !!readFormatForFile(name).canBeSaveTarget;
}

export function startOpenLookup(s: Tabs, ref: HandleRef): OpenLookup {
  const hits: { id: string; handle: FileSystemFileHandle }[] = [];
  for (const { id, payload } of s.getOpenDocumentPayloads()) {
    const handle = payload.fileHandle;
    if (!handle || payload.siteFileId) continue;
    void sameEntry(ref.handle, handle).then((same) => { if (same) hits.push({ id, handle }); });
  }
  return { hits };
}

type ReadVersion =
  | { readonly kind: 'site'; readonly version: string }
  | { readonly kind: 'bytes'; readonly fingerprint: Pick<TargetFingerprint, 'sha256' | 'byteLength'> };

export function readsOwnIfcx(parsed: OpenedImport): boolean {
  return !isMultiDocumentImport(parsed) && !!parsed.ifcxRead;
}

export function oneTabPerFile(featureFlags: Readonly<FeatureFlagValues>, parsed: OpenedImport): boolean {
  return ifcForeignContentEnabled(featureFlags) || readsOwnIfcx(parsed);
}

export function readVersionOf(ref: FileRef, parsed: OpenedImport, siteVersion?: string | null): ReadVersion | null {
  if (ref.kind === 'site') return siteVersion ? { kind: 'site', version: siteVersion } : null;
  if (isMultiDocumentImport(parsed)) return null;
  if (parsed.ifcxRead) return { kind: 'bytes', fingerprint: parsed.ifcxRead };
  const source = parsed.ifcSource;
  return source ? { kind: 'bytes', fingerprint: { sha256: source.sha256, byteLength: source.bytes.byteLength } } : null;
}

function holds(ref: FileRef, id: string, payload: TabFile, lookup: OpenLookup | null): boolean {
  if (ref.kind === 'site') return payload.siteFileId === ref.id;
  if (payload.siteFileId) return false;
  if (ref.kind === 'handle') {
    return payload.fileHandle === ref.handle
      || (!!payload.fileHandle && !!lookup?.hits.some(hit => hit.id === id && hit.handle === payload.fileHandle));
  }
  return !payload.fileHandle && payload.filePath === ref.path;
}

function versionMatches(tab: TabFile, read: ReadVersion | null): boolean | null {
  if (read === null) return null;
  if (read.kind === 'site') return tab.siteFileVersion ? tab.siteFileVersion === read.version : null;
  const known = tab.knownTargetFingerprint;
  if (!known) return null;
  return known.sha256 === read.fingerprint.sha256 && known.byteLength === read.fingerprint.byteLength;
}

interface OpenTab {
  readonly id: string;
  readonly changedOnDisk: boolean;
  readonly provenSame: boolean;
}

export function openTabFor(s: Tabs, ref: FileRef, lookup: OpenLookup | null, read: ReadVersion | null): OpenTab | null {
  let changed: string | null = null;
  for (const { id, payload } of s.getOpenDocumentPayloads()) {
    if (!holds(ref, id, payload, lookup)) continue;
    const same = versionMatches(payload, read);
    if (same) return { id, changedOnDisk: false, provenSame: true };
    if (same === false) changed ??= id;
  }
  return changed === null ? null : { id: changed, changedOnDisk: true, provenSame: false };
}

export function launchTabFor(s: Tabs, id: string, read: ReadVersion | null): OpenTab {
  const payload = s.getOpenDocumentPayloads().find(document => document.id === id)?.payload;
  const same = payload ? versionMatches(payload, read) : null;
  return { id, changedOnDisk: same === false, provenSame: same === true };
}

export function switchToOpenDocument(s: Pick<AppState, 'switchDocument' | 'markChangedOnDisk' | 'forgetChangedOnDisk'>, tab: OpenTab): void | Promise<void> {
  const switching = s.switchDocument(tab.id);
  if (tab.changedOnDisk) s.markChangedOnDisk(tab.id);
  else if (tab.provenSame) s.forgetChangedOnDisk(tab.id);
  return switching;
}

export function changedOnDiskShown(s: Pick<AppState, 'ui' | 'documents' | 'activeDocumentId' | 'fileFormat'>): boolean {
  return versionGuarded(s.ui.featureFlags, s.fileFormat) && hasChangedOnDisk(s, s.activeDocumentId);
}
