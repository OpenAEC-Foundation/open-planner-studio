import type { FileRef } from '@/services/fileAccess';
import { sameEntry } from '@/services/fileAccess/foreignSourceTarget';
import { readFormatForFile } from '@/services/formatRegistry';
import { isMultiDocumentImport, type OpenedImport } from '@/services/importTypes';
import { ifcxPlanningsOf } from './ifcxPlanningQuestion';
import { workplanOf } from './otherPlannings';
import { knownSha256, precomputeSha256, sha256Hex } from '@/services/xerSourceArchive';
import { utf8BomLength } from '@/services/ifc/foreign/stepScanner';
import type { AppState } from './appStoreFactory';
import type { DocumentPayload, TargetFingerprint } from './documentContract';
import { hasChangedOnDisk } from './documentSaveState';
import { bindIfcxModel, currentModelHash, ifcxModelSession, modelReadOutdated, recordIfcxModelWrite } from '@/services/ifc/ifcxModelSession';

type Tabs = Pick<AppState, 'getOpenDocumentPayloads'>;
type TabFile = Pick<DocumentPayload, 'filePath' | 'fileHandle' | 'siteFileId' | 'siteFileVersion' | 'knownTargetFingerprint' | 'ifcxReferences'>;
type HandleRef = Extract<FileRef, { kind: 'handle' }>;

export interface OpenLookup {
  readonly hits: readonly { readonly id: string; readonly handle: FileSystemFileHandle }[];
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
  return (isMultiDocumentImport(parsed) ? parsed.results : [parsed]).some(result => !!result.ifcxRead);
}

export function trackOpen(s: Tabs, ref: HandleRef, name = ref.handle.name): OpenLookup | null {
  return readFormatForFile(name).canBeSaveTarget ? startOpenLookup(s, ref) : null;
}

export function readWithoutSource(
  opened: { name: string; ref: FileRef | null; content: string; bytes?: Uint8Array }, parsed: OpenedImport,
): TargetFingerprint | undefined {
  if (!opened.ref || opened.ref.kind === 'site' || readFormatForFile(opened.name).id !== 'ifc') return;
  if (isMultiDocumentImport(parsed) || parsed.ifcxRead || parsed.ifcSource || parsed.pendingIfcSource) return;
  const bytes = opened.bytes ?? new TextEncoder().encode(opened.content);
  return { sha256: sha256Hex(bytes), byteLength: bytes.byteLength, origin: 'opened', ...(utf8BomLength(bytes) > 0 ? { utf8Bom: true as const } : {}) };
}

export function readVersionOf(
  ref: FileRef, parsed: OpenedImport, siteVersion?: string | null, withoutSource?: TargetFingerprint,
): ReadVersion | null {
  if (ref.kind === 'site') return siteVersion ? { kind: 'site', version: siteVersion } : null;
  if (isMultiDocumentImport(parsed)) {
    const read = parsed.results[0]?.ifcxRead;
    return read && parsed.results.every(result => result.ifcxRead === read) ? { kind: 'bytes', fingerprint: read } : null;
  }
  if (parsed.ifcxRead) return { kind: 'bytes', fingerprint: parsed.ifcxRead };
  const source = parsed.ifcSource;
  if (source) return { kind: 'bytes', fingerprint: { sha256: source.sha256, byteLength: source.bytes.byteLength } };
  const pending = parsed.pendingIfcSource;
  const sha256 = pending && knownSha256(pending.bytes);
  if (pending && sha256) return { kind: 'bytes', fingerprint: { sha256, byteLength: pending.bytes.byteLength } };
  return !pending && withoutSource ? { kind: 'bytes', fingerprint: withoutSource } : null;
}

type ScanningTabs = Tabs & Pick<AppState, 'documents'>;

const scanningBytes = (s: ScanningTabs, id: string): Uint8Array | undefined => {
  const scan = s.documents.find(document => document.id === id)?.sourceScan;
  return scan?.fingerprinted ? scan.pending.bytes : undefined;
};

function knownVersion(s: ScanningTabs, id: string, tab: TabFile): Pick<TargetFingerprint, 'sha256' | 'byteLength'> | null {
  if (tab.knownTargetFingerprint) return tab.knownTargetFingerprint;
  const bytes = scanningBytes(s, id);
  const sha256 = bytes && knownSha256(bytes);
  return bytes && sha256 ? { sha256, byteLength: bytes.byteLength } : null;
}

export async function hashedForTabs(
  state: () => ScanningTabs, ref: FileRef, lookup: OpenLookup | null, parsed: OpenedImport, always = false,
): Promise<void> {
  const pending = isMultiDocumentImport(parsed) ? undefined : parsed.pendingIfcSource?.bytes;
  for (;;) {
    const s = state();
    const held = s.getOpenDocumentPayloads().filter(({ id, payload }) => holds(ref, id, payload, lookup));
    const unhashed = [pending && (always || held.length > 0) ? pending : undefined, ...held.map(({ id }) => scanningBytes(s, id))]
      .find((bytes): bytes is Uint8Array => !!bytes && knownSha256(bytes) === undefined);
    if (!unhashed) return;
    await precomputeSha256(unhashed);
  }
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

function versionMatches(s: ScanningTabs, id: string, tab: TabFile, read: ReadVersion | null): boolean | null {
  if (read === null) return null;
  if (read.kind === 'site') return tab.siteFileVersion ? tab.siteFileVersion === read.version : null;
  const known = knownVersion(s, id, tab);
  if (!known) return null;
  return known.sha256 === read.fingerprint.sha256 && known.byteLength === read.fingerprint.byteLength;
}

interface OpenTab {
  readonly id: string;
  readonly changedOnDisk: boolean;
  readonly provenSame: boolean;
}

export function openTabFor(s: ScanningTabs, ref: FileRef, lookup: OpenLookup | null, read: ReadVersion | null, planning?: string): OpenTab | null {
  let changed: string | null = null;
  for (const { id, payload } of s.getOpenDocumentPayloads()) {
    if (!holds(ref, id, payload, lookup) || (planning !== undefined && workplanOf(payload) !== planning)) continue;
    const same = versionMatches(s, id, payload, read);
    if (same) return { id, changedOnDisk: false, provenSame: true };
    if (same === false) changed ??= id;
  }
  return changed === null ? null : { id: changed, changedOnDisk: true, provenSame: false };
}

export function openTabsFor(s: ScanningTabs, ref: FileRef, lookup: OpenLookup | null, read: ReadVersion | null, parsed: OpenedImport)
  : { readonly existing: OpenTab | null; readonly remaining: OpenedImport | null } {
  const plannings = ifcxPlanningsOf(parsed);
  if (!isMultiDocumentImport(parsed) || plannings.length === 0) {
    const existing = openTabFor(s, ref, lookup, read);
    return existing ? { existing, remaining: null } : { existing: null, remaining: parsed };
  }
  const tabs = parsed.results.map(result => openTabFor(s, ref, lookup, read, result.ifcxReferences?.planning));
  const results = parsed.results.filter((_, index) => tabs[index] === null);
  return { existing: tabs.find(tab => tab !== null) ?? null, remaining: results.length ? { ...parsed, results, activeDocumentIndex: 0 } : null };
}

export function launchTabFor(s: ScanningTabs, id: string, read: ReadVersion | null): OpenTab {
  const payload = s.getOpenDocumentPayloads().find(document => document.id === id)?.payload;
  const same = payload ? versionMatches(s, id, payload, read) : null;
  return { id, changedOnDisk: same === false, provenSame: same === true };
}

export function switchToOpenDocument(s: AppState, tab: OpenTab, parsed?: OpenedImport): void {
  s.switchDocument(tab.id);
  if (tab.changedOnDisk) s.markChangedOnDisk(tab.id);
  else if (tab.provenSame) s.forgetChangedOnDisk(tab.id);
  if (!tab.provenSame || !parsed || isMultiDocumentImport(parsed) || !parsed.ifcxRead) return;
  const source = parsed.ifcxReferences?.modelSource;
  if (!source) return;
  const current = s.getOpenDocumentPayloads().find(doc => doc.id === tab.id)?.payload.ifcxReferences;
  if (current?.modelSource?.sha256 !== source.sha256 || current.modelSource.fileName !== source.fileName) return;
  const before = ifcxModelSession(current);
  if (modelReadOutdated(parsed.ifcxReferences)) return;
  const checked = ifcxModelSession(parsed.ifcxReferences);
  const ref = checked?.ref ?? before?.ref ?? null;
  const samePath = ref?.kind === 'path' && before?.ref?.kind === 'path' && ref.path === before.ref.path;
  const previous = samePath ? before?.opened : undefined;
  const opened = previous && checked?.opened ? checked.opened.then(value => value ?? previous) : checked?.opened ?? previous;
  bindIfcxModel(current, ref, checked?.elements, opened);
  if (!!before?.elements !== !!checked?.elements) {
    s.notify({ severity: 'info', messageKey: checked?.elements ? 'ifcx.model.checked' : 'ifcx.model.unchecked',
      params: { file: source.fileName }, sticky: !checked?.elements, dedupeKey: `ifcx-model-${tab.id}`, replaceOnDedupe: true });
  }
}

export function changedOnDiskShown(s: Pick<AppState, 'ui' | 'documents' | 'activeDocumentId' | 'fileFormat' | 'knownTargetFingerprint'>): boolean {
  return hasChangedOnDisk(s, s.activeDocumentId);
}

let modelWrites: BroadcastChannel | undefined;

export async function forgetReplacedModel(get: () => AppState, name: string, picked?: FileSystemFileHandle): Promise<boolean> {
  recordIfcxModelWrite(name);
  let retry = false;
  for (const { id, payload } of get().getOpenDocumentPayloads()) {
    const refs = payload.ifcxReferences;
    const model = ifcxModelSession(refs);
    if (!refs || model?.ref?.kind !== 'handle') continue;
    const handle = model.ref.handle;
    if (picked) {
      if (handle !== picked && !await sameEntry(handle, picked)) continue;
    } else {
      if (handle.name !== name || !model.elements) continue;
      const digest = await currentModelHash(handle);
      if (!digest) { retry = true; continue; }
      if (digest === refs.modelSource?.sha256) continue;
    }
    if (ifcxModelSession(refs) !== model) continue;
    if (!get().getOpenDocumentPayloads().some(doc => doc.id === id && doc.payload.ifcxReferences === refs)) continue;
    bindIfcxModel(refs, picked ? null : model.ref);
    get().notify({ severity: 'info', messageKey: 'ifcx.model.unchecked', params: { file: name },
      sticky: true, dedupeKey: `ifcx-model-${id}`, replaceOnDedupe: true });
  }
  return retry;
}

export function watchModelWrites(get: () => AppState): (() => void) | undefined {
  if (!('showSaveFilePicker' in window) || !window.BroadcastChannel) return;
  const channel = new BroadcastChannel('ops-ifcx-model-writes');
  modelWrites = channel;
  const pending = new Set<string>();
  const check = async (name: string) => {
    pending.delete(name);
    if (await forgetReplacedModel(get, name)) pending.add(name);
  };
  const retry = () => {
    for (const name of pending) void check(name);
  };
  window.addEventListener?.('focus', retry);
  channel.onmessage = ({ data }) => {
    if (typeof data !== 'string') return;
    void check(data);
    void get().hydrateRecentFiles().catch(error => console.error('Recente bestanden laden mislukt:', error));
  };
  return () => {
    window.removeEventListener?.('focus', retry);
    channel.close();
    if (modelWrites === channel) modelWrites = undefined;
  };
}

export function announceModelWrite(name: string): void {
  modelWrites?.postMessage(name);
}
