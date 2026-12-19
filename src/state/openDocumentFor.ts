import type { FileRef, OpenedFile } from '@/services/fileAccess';
import { sameEntry } from '@/services/fileAccess/foreignSourceTarget';
import { readFormatForFile, readOptionsFor, type FormatReadOptions } from '@/services/formatRegistry';
import { isMultiDocumentImport, type OpenedImport } from '@/services/importTypes';
import { knownSha256, precomputeSha256, sha256Hex } from '@/services/xerSourceArchive';
import type { AppState } from './appStoreFactory';
import type { DocumentPayload, TargetFingerprint } from './documentContract';
import { hasChangedOnDisk } from './documentSaveState';
import { ifcForeignContentEnabled, type FeatureFlagValues } from '@/utils/featureFlags';
import { versionGuarded } from './versionGuard';
import { bomMark } from './prepareIfcOutput';
import { bindIfcxModel, currentModelHash, ifcxModelSession, modelReadOutdated, recordIfcxModelWrite } from '@/services/ifc/ifcxModelSession';

type Tabs = Pick<AppState, 'getOpenDocumentPayloads'>;
type TabFile = Pick<DocumentPayload, 'filePath' | 'fileHandle' | 'siteFileId' | 'siteFileVersion' | 'knownTargetFingerprint'>;
type HandleRef = Extract<FileRef, { kind: 'handle' }>;

export interface OpenLookup {
  readonly hits: readonly { readonly id: string; readonly handle: FileSystemFileHandle }[];
  readonly peers?: ReadonlySet<FileSystemFileHandle>;
  readonly startAutoSaveLookup?: (state: OpenState) => void;
  readonly done?: () => void;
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

type OpenState = Tabs & Pick<AppState, 'ui'>;

function tracksAutoSave(s: OpenState): boolean {
  return s.ui.autoSaveByDefault || s.getOpenDocumentPayloads().some(t => t.payload.autoSaveToFile || t.payload.knownTargetFingerprint?.autoSave);
}

export function documentReadOptions(s: Pick<AppState, 'ui'>): FormatReadOptions {
  const { ifcBytes } = readOptionsFor(s.ui.featureFlags);
  return { ifcBytes, fingerprintIfc: !ifcBytes };
}

type Opening = { handle: FileSystemFileHandle; peers: Set<FileSystemFileHandle> };
const openings = new WeakMap<Tabs['getOpenDocumentPayloads'], Set<Opening>>();

export function trackOpen(s: OpenState, ref: HandleRef, readOptions: FormatReadOptions, name = ref.handle.name): OpenLookup | null {
  const format = readFormatForFile(name);
  if (!format.canBeSaveTarget) return null;
  if (format.id === 'ifcx' || readOptions.ifcBytes) return startOpenLookup(s, ref);
  const opening = openings.get(s.getOpenDocumentPayloads) ?? new Set<Opening>();
  openings.set(s.getOpenDocumentPayloads, opening);
  const next = { handle: ref.handle, peers: new Set<FileSystemFileHandle>() };
  opening.add(next);
  let lookup: OpenLookup | undefined;
  const startAutoSaveLookup = (state: OpenState) => {
    if (lookup || !tracksAutoSave(state)) return;
    lookup = startOpenLookup(state, ref);
    for (const other of opening) {
      if (other === next) continue;
      void sameEntry(ref.handle, other.handle).then(same => {
        if (same) {
          next.peers.add(other.handle);
          other.peers.add(next.handle);
        }
      });
    }
  };
  startAutoSaveLookup(s);
  return {
    get hits() { return lookup?.hits ?? []; },
    peers: next.peers,
    startAutoSaveLookup,
    done: () => { opening.delete(next); },
  };
}

export function autoSaveVersion(s: AppState, file: OpenedFile): TargetFingerprint | undefined {
  if (!file.ref || file.ref.kind === 'site' || readFormatForFile(file.name).id !== 'ifc' || !tracksAutoSave(s)) return;
  const bytes = file.bytes ?? new TextEncoder().encode(file.content);
  return { sha256: sha256Hex(bytes), byteLength: bytes.byteLength, origin: 'opened', autoSave: true, ...bomMark(bytes) };
}

export function oneTabPerFile(featureFlags: Readonly<FeatureFlagValues>, parsed: OpenedImport): boolean {
  return ifcForeignContentEnabled(featureFlags) || readsOwnIfcx(parsed);
}

export function readVersionOf(ref: FileRef, parsed: OpenedImport, siteVersion?: string | null): ReadVersion | null {
  if (ref.kind === 'site') return siteVersion ? { kind: 'site', version: siteVersion } : null;
  if (isMultiDocumentImport(parsed)) return null;
  if (parsed.ifcxRead) return { kind: 'bytes', fingerprint: parsed.ifcxRead };
  const source = parsed.ifcSource;
  if (source) return { kind: 'bytes', fingerprint: { sha256: source.sha256, byteLength: source.bytes.byteLength } };
  const pending = parsed.pendingIfcSource;
  const sha256 = pending && knownSha256(pending.bytes);
  return pending && sha256 ? { kind: 'bytes', fingerprint: { sha256, byteLength: pending.bytes.byteLength } } : null;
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
      || (!!payload.fileHandle && (!!lookup?.peers?.has(payload.fileHandle)
        || !!lookup?.hits.some(hit => hit.id === id && hit.handle === payload.fileHandle)));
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

export function openTabFor(s: ScanningTabs, ref: FileRef, lookup: OpenLookup | null, read: ReadVersion | null, reuseWithoutVersion = false): OpenTab | null {
  let changed: string | null = null, unknown: string | null = null;
  for (const { id, payload } of s.getOpenDocumentPayloads()) {
    if (!holds(ref, id, payload, lookup)) continue;
    const same = versionMatches(s, id, payload, read);
    if (same) return { id, changedOnDisk: false, provenSame: true };
    if (same === false) changed ??= id;
    else if (reuseWithoutVersion) unknown ??= id;
  }
  if (changed !== null) return { id: changed, changedOnDisk: true, provenSame: false };
  return unknown === null ? null : { id: unknown, changedOnDisk: false, provenSame: false };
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
  return versionGuarded(s.ui.featureFlags, s.fileFormat, s.knownTargetFingerprint) && hasChangedOnDisk(s, s.activeDocumentId);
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
