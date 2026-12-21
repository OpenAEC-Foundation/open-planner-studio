import { duringGuideUnload, getGuideView } from './guideRuntime';
import { errorText } from '@/utils/errors';
import type {
  ExtensionManifest,
  ExtensionPlugin,
  QuarantinedExtension,
  ReadyExtension,
  ReadyStoredExtension,
} from './types';
import { createExtensionApi, liveExtensionSettings, stagedExtensionSettings, type ExtensionHostBinding, type ExtensionSettingsStore } from './extensionApi';
import { createExtensionNotifier } from './extensionNotifications';
import { getExtensionSdk, installExtensionSdk } from './sdk';
import { sanitizeManifestPermissions } from './permissions';
import { checkApiCompatibility, EXTENSION_API_VERSION } from './apiVersion';
import { APP_VERSION, appMeetsMinVersion } from './extensionVersions';
import { appStoreContext, useAppStore } from '@/state/appStore';
import { appLog } from '@/services/debug/appLog';
import { parseStoredExtension } from './validation';
import { openDb } from '@/utils/idb';
import i18next from 'i18next';
import { buildImportLabels } from '@/i18n/importLabels';

const appExtensionHost: ExtensionHostBinding = {
  app: appStoreContext,
  showNotification: createExtensionNotifier(appStoreContext),
  importLabels: () => buildImportLabels((key) => i18next.t(key, { ns: 'common' })),
};

const activePlugins = new Map<string, { installationId?: string; plugin: ExtensionPlugin; api: ReturnType<typeof createExtensionApi> }>();

const enablingExtensions = new Set<string>();
const cancelledEnables = new Set<string>();
const enablingDone = new Map<string, Promise<void>>();

export function whenExtensionSettled(id: string): Promise<void> {
  return enablingDone.get(id) ?? Promise.resolve();
}

export function cancelPendingEnable(id: string): boolean {
  if (!enablingExtensions.has(id)) return false;
  cancelledEnables.add(id);
  return true;
}

const EXTENSION_ONLOAD_TIMEOUT_MS = 15_000;

function withHookTimeout(work: Promise<void> | void, id: string, timeoutMs: number, hook: 'onLoad' | 'onUnload'): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${hook} van "${id}" reageerde niet binnen ${Math.ceil(timeoutMs / 1000)} s`));
    }, timeoutMs);
  });
  return Promise.race([Promise.resolve(work), timeout]).finally(() => clearTimeout(timer));
}

const openExtensionDb = (): Promise<IDBDatabase> => openDb('ops-extensions', 'extensions');

export interface StoredExtension {
  fallback?: StoredExtension;
  installationId?: string;
  catalogInstalled?: boolean;
  id: string;
  manifest: ExtensionManifest;
  mainCode: string;
  enabled: boolean;
  assets?: Record<string, Uint8Array>;
}

export async function saveExtensionToDb(ext: StoredExtension, expected?: ReadyStoredExtension): Promise<void> {
  if (expected) return changeStoredPackage(expected, () => ext, true);
  const db = await openExtensionDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('extensions', 'readwrite');
    tx.objectStore('extensions').put(ext);
    tx.onabort = () => reject(tx.error ?? new Error('Opslaan van extensie afgebroken'));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function removeExtensionFromDb(key: IDBValidKey): Promise<void> {
  const db = await openExtensionDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('extensions', 'readwrite');
    tx.objectStore('extensions').delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB-delete is mislukt'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB-delete is afgebroken'));
  });
}

interface RawStoredExtension {
  storageKey: IDBValidKey;
  value: unknown;
}

export interface ExtensionStorage {
  get(key: IDBValidKey): Promise<RawStoredExtension | undefined>;
  getAll(): Promise<RawStoredExtension[]>;
  save(extension: StoredExtension, expected?: ReadyStoredExtension): Promise<void>;
  setEnabled?(expected: ReadyStoredExtension, enabled: boolean): Promise<void>;
  remove(key: IDBValidKey): Promise<void>;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

function encodeIdbKey(key: IDBValidKey): string {
  if (typeof key === 'string') {
    const bytes = new TextEncoder().encode(key);
    return `s${bytes.byteLength}:${bytesToHex(bytes)}`;
  }
  if (typeof key === 'number') {
    if (!Number.isFinite(key)) throw new TypeError('IndexedDB-getalsleutel moet eindig zijn');
    return `n${Object.is(key, -0) ? '0' : String(key)}`;
  }
  if (key instanceof Date) {
    if (!Number.isFinite(key.getTime())) throw new TypeError('IndexedDB-datumsleutel moet geldig zijn');
    return `d${key.toISOString()}`;
  }
  if (key instanceof ArrayBuffer) {
    const bytes = new Uint8Array(key);
    return `b${bytes.byteLength}:${bytesToHex(bytes)}`;
  }
  if (ArrayBuffer.isView(key)) {
    const bytes = new Uint8Array(key.buffer, key.byteOffset, key.byteLength);
    return `b${bytes.byteLength}:${bytesToHex(bytes)}`;
  }
  if (Array.isArray(key)) {
    const parts = key.map(encodeIdbKey);
    const encoded = parts.map((part) => {
      const length = new TextEncoder().encode(part).byteLength;
      return `${length}:${part}`;
    }).join('');
    return `a${parts.length}:${encoded}`;
  }
  throw new TypeError('Onbekend IndexedDB-sleuteltype');
}

export function quarantineIdForStorageKey(key: IDBValidKey): string {
  return `q:${bytesToHex(new TextEncoder().encode(encodeIdbKey(key)))}`;
}

export async function getAllExtensionRecordsFromDb(): Promise<RawStoredExtension[]> {
  const db = await openExtensionDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('extensions', 'readonly');
    const records: RawStoredExtension[] = [];
    const req = tx.objectStore('extensions').openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      records.push({ storageKey: cursor.primaryKey, value: cursor.value });
      cursor.continue();
    };
    req.onerror = () => reject(req.error ?? new Error('IndexedDB-cursor is mislukt'));
    tx.oncomplete = () => resolve(records);
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB-read is mislukt'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB-read is afgebroken'));
  });
}

export async function getExtensionRecordFromDb(
  key: IDBValidKey,
): Promise<RawStoredExtension | undefined> {
  const db = await openExtensionDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('extensions', 'readonly');
    const req = tx.objectStore('extensions').openCursor(IDBKeyRange.only(key));
    req.onsuccess = () => {
      const cursor = req.result;
      resolve(cursor
        ? { storageKey: cursor.primaryKey, value: cursor.value }
        : undefined);
    };
    req.onerror = () => reject(req.error ?? new Error('IndexedDB-recordlezing is mislukt'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB-recordlezing is afgebroken'));
  });
}

function matchesPackage(current: ReadyStoredExtension | null, expected: ReadyStoredExtension): current is ReadyStoredExtension {
  return current !== null && current.installationId === expected.installationId
    && current.manifest.version === expected.manifest.version && current.mainCode === expected.mainCode;
}

function packageChanged(id: string): Error {
  return new Error(`Extensie "${id}" is intussen vervangen of verwijderd.`);
}

async function changeStoredPackage(
  expected: ReadyStoredExtension,
  change: (record: StoredExtension) => StoredExtension,
  requireSameStatus: boolean,
): Promise<void> {
  const db = await openExtensionDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('extensions', 'readwrite');
    const store = tx.objectStore('extensions');
    const request = store.get(expected.id);
    request.onsuccess = () => {
      const current = parseStoredExtension(request.result, expected.id);
      if (!current.ok || !matchesPackage(current.value, expected)
        || (requireSameStatus && current.value.enabled !== expected.enabled)) {
        reject(packageChanged(expected.id));
        return;
      }
      store.put(change(request.result));
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Opslaan van extensiestatus afgebroken'));
  });
}

async function persistEnabled(storage: ExtensionStorage, expected: ReadyStoredExtension, enabled: boolean): Promise<void> {
  if (storage.setEnabled) return storage.setEnabled(expected, enabled);
  const current = await readStoredExtension(expected.id, storage);
  if (!matchesPackage(current, expected)) throw packageChanged(expected.id);
  await storage.save(storableExtension(current, enabled));
}

export const indexedDbExtensionStorage: ExtensionStorage = {
  get: getExtensionRecordFromDb,
  getAll: getAllExtensionRecordsFromDb,
  save: saveExtensionToDb,
  setEnabled: (expected, enabled) => changeStoredPackage(expected, record => {
    if (enabled) delete record.fallback;
    return { ...record, enabled };
  }, false),
  remove: removeExtensionFromDb,
};

function storableExtension(
  extension: ReadyStoredExtension,
  enabled: boolean,
): StoredExtension {
  return {
    id: extension.id,
    installationId: extension.installationId,
    catalogInstalled: extension.catalogInstalled,
    manifest: extension.manifest,
    mainCode: extension.mainCode,
    enabled,
    ...(extension.assets !== undefined ? { assets: extension.assets } : {}),
  };
}

function fallbackPackage(ext: ReadyStoredExtension): StoredExtension | undefined {
  if (!ext.fallback) return undefined;
  const parsed = parseStoredExtension(ext.fallback, ext.id);
  return parsed.ok ? storableExtension(parsed.value, false) : undefined;
}

function quarantineRecord(id: string, raw: RawStoredExtension, reason: string): void {
  const store = useAppStore.getState();
  store.unregisterExtension(id);
  store.registerQuarantinedExtension({
    kind: 'quarantined',
    quarantineId: quarantineIdForStorageKey(raw.storageKey),
    storageKey: raw.storageKey,
    displayName: '',
    reason,
    status: 'quarantined',
  });
}

function reportStorageWriteFailure(id: string, error: unknown): void {
  const message = errorText(error);
  useAppStore.getState().setExtensionPersistenceError(id, message);
  appLog.emit('error', 'Extensies', `Status van "${id}" kon niet worden opgeslagen: ${message}`);
}

export function executeExtensionCode(mainCode: string): ExtensionPlugin {
  const moduleExports: Record<string, unknown> = {};
  const moduleObj = { exports: moduleExports as Record<string, unknown> };

  const requireFn = (moduleName: string) => {
    if (moduleName === 'open-planner-studio') {
      return getExtensionSdk();
    }
    throw new Error(`Module "${moduleName}" is niet beschikbaar in de extensie-sandbox`);
  };

  try {
    const AFGESCHERMD = ['__TAURI_INTERNALS__', '__TAURI__', '__OPS__'] as const;
    const fn = new Function('module', 'exports', 'require', ...AFGESCHERMD, mainCode);
    fn(moduleObj, moduleExports, requireFn, ...AFGESCHERMD.map(() => undefined));
  } catch (err) {
    throw new Error(`Uitvoeren van extensie-code mislukt: ${err}`);
  }

  const plugin = (moduleObj.exports as { default?: unknown }).default || moduleObj.exports;
  if (typeof (plugin as ExtensionPlugin).onLoad !== 'function') {
    throw new Error('Extensie moet een onLoad-functie exporteren');
  }

  return plugin as ExtensionPlugin;
}

export function enableExtension(
  id: string,
  storage: ExtensionStorage = indexedDbExtensionStorage,
  onLoadTimeoutMs: number = EXTENSION_ONLOAD_TIMEOUT_MS,
): Promise<void> {
  pendingDisables.delete(id);
  return activateExtension(id, storage, onLoadTimeoutMs, 'enable');
}

async function activateExtension(
  id: string,
  storage: ExtensionStorage = indexedDbExtensionStorage,
  onLoadTimeoutMs: number = EXTENSION_ONLOAD_TIMEOUT_MS,
  intent: 'enable' | 'restore' | { candidate: StoredExtension; previous: ReadyStoredExtension } = 'restore',
): Promise<void> {
  const store = useAppStore.getState();

  const candidate = typeof intent === 'object' ? intent.candidate : undefined;
  if (activePlugins.has(id)) return;
  if (enablingExtensions.has(id)) {
    if (!cancelledEnables.has(id)) return;
    await enablingDone.get(id);
    return activateExtension(id, storage, onLoadTimeoutMs, intent);
  }
  enablingExtensions.add(id);
  cancelledEnables.delete(id);
  let markDone: () => void = () => {};
  enablingDone.set(id, new Promise<void>((resolve) => { markDone = resolve; }));

  let api: ReturnType<typeof createExtensionApi> | undefined;
  let trial: ReadyStoredExtension | undefined;
  let retry = false;

  try {
    const raw = candidate ? { storageKey: id, value: candidate } : await storage.get(id);
    if (!raw) throw new Error(`Extensie "${id}" niet gevonden in opslag`);
    const parsed = parseStoredExtension(raw.value, raw.storageKey);
    if (!parsed.ok) {
      quarantineRecord(id, raw, parsed.error);
      return;
    }
    const stored = parsed.value;
    if (intent === 'enable' && !stored.enabled && stored.fallback) trial = stored;

    store.setExtensionStatus(id, 'loading');

    const minVersion = stored.manifest.minAppVersion;
    if (!appMeetsMinVersion(minVersion)) {
      throw new Error(
        i18next.t('extensions.minAppVersionRequired', { ns: 'menu', minVersion, appVersion: APP_VERSION }),
      );
    }

    const compat = checkApiCompatibility(stored.manifest.apiVersion);
    if (!compat.ok) {
      throw new Error(`${compat.reason} (extensie-API van deze app: ${EXTENSION_API_VERSION})`);
    }
    if (compat.legacy) {
      appLog.emit('warn', 'Extensies',
        `"${id}" declareert geen apiVersion; aangenomen dat hij past bij extensie-API ${EXTENSION_API_VERSION}.`);
    }

    installExtensionSdk();

    const plugin = executeExtensionCode(stored.mainCode);
    const permissions = sanitizeManifestPermissions(stored.manifest.permissions, id);
    const settings = trial || typeof intent === 'object' ? stagedExtensionSettings(id) : liveExtensionSettings(id);
    api = createExtensionApi(
      id,
      permissions,
      stored.assets,
      appStoreContext,
      appExtensionHost,
      settings,
    );

    await withHookTimeout(plugin.onLoad(api), id, onLoadTimeoutMs, 'onLoad');

    if (cancelledEnables.has(id)) {
      try { await plugin.onUnload?.(); } catch (unloadErr) {
        console.error(`[Extensies] Fout in onUnload van "${id}" na verwijderen tijdens laden:`, unloadErr);
      }
      api._cleanup();
      return;
    }

    if (typeof intent === 'object') {
      try {
        await storage.save(intent.candidate, intent.previous);
      } catch (error) {
        try {
          await withHookTimeout(plugin.onUnload?.(), id, 2_000, 'onUnload');
        } catch (unloadError) {
          console.error(`[Extensies] Fout bij opruimen van "${id}":`, unloadError);
        }
        throw error;
      }
      commitSettings(id, settings);
    }
    activePlugins.set(id, { plugin, api, installationId: stored.installationId });
    store.setExtensionStatus(id, 'enabled');

    if (intent !== 'enable') return;
    try {
      await serializeChange(statusWrites, id, () => persistEnabled(storage, stored, true));
    } catch (persistErr) {
      reportStorageWriteFailure(id, persistErr);
      return;
    }
    commitSettings(id, settings);
  } catch (err) {
    if (cancelledEnables.has(id)) {
      try { api?._cleanup(); } catch { }
      return;
    }
    try {
      api?._cleanup();
    } catch (cleanupErr) {
      console.error(`[Extensies] Cleanup na mislukte activatie van "${id}" faalde:`, cleanupErr);
    }
    const message = errorText(err);
    store.setExtensionStatus(id, 'error', message);
    const fallback = trial && fallbackPackage(trial);
    if (fallback && trial) {
      try {
        await storage.save(fallback, trial);
        if (!cancelledEnables.has(id)) {
          registerPackage(fallback);
          retry = true;
        }
      } catch (restoreError) {
        reportStorageWriteFailure(id, restoreError);
      }
    }
    console.error(`[Extensies] Activeren van "${id}" mislukt:`, err);
  } finally {
    enablingExtensions.delete(id);
    cancelledEnables.delete(id);
    enablingDone.delete(id);
    try {
      if (retry) await enableExtension(id, storage, onLoadTimeoutMs);
    } finally {
      markDone();
    }
  }
}

function commitSettings(id: string, settings: ExtensionSettingsStore): void {
  try {
    settings.commit();
  } catch (err) {
    console.error(`[Extensies] Instellingen van "${id}" opslaan na bijwerken mislukt:`, err);
  }
}

async function unloadActivePlugin(id: string): Promise<void> {
  const active = activePlugins.get(id);
  if (!active) return;
  try {
    await active.plugin.onUnload?.();
  } catch (err) {
    console.error(`[Extensies] Fout in onUnload van "${id}":`, err);
  }
  active.api._cleanup();
  activePlugins.delete(id);
}

export async function readStoredExtension(
  id: string,
  storage: ExtensionStorage = indexedDbExtensionStorage,
): Promise<ReadyStoredExtension | null> {
  const raw = await storage.get(id);
  if (!raw) return null;
  const parsed = parseStoredExtension(raw.value, raw.storageKey);
  return parsed.ok ? parsed.value : null;
}

export interface ReplaceOptions {
  automatic?: boolean;
  manualUpdateRequested?: boolean;
  previous: ReadyStoredExtension | null;
  keepPreviousOnLoadFailure: boolean;
}

const pendingDisables = new Map<string, Promise<void>>();
const pendingChanges = new Map<string, Promise<void>>();

const statusWrites = new Map<string, Promise<void>>();

export function withExtensionChange<T>(id: string, change: () => Promise<T>): Promise<T> {
  return serializeChange(pendingChanges, id, change);
}

async function serializeChange<T>(queue: Map<string, Promise<void>>, id: string, change: () => Promise<T>): Promise<T> {
  const previous = queue.get(id);
  let release!: () => void;
  const done = new Promise<void>(resolve => { release = resolve; });
  queue.set(id, done);
  try {
    if (previous) await previous;
    return await change();
  } finally {
    if (queue.get(id) === done) queue.delete(id);
    release();
  }
}

function registerPackage(ext: Pick<StoredExtension, 'id' | 'manifest'>): void {
  useAppStore.getState().registerReadyExtension({
    kind: 'ready', id: ext.id, manifest: ext.manifest, status: 'disabled',
  });
}

async function restoreAfterFailedUpdate(previous: ReadyStoredExtension, storage: ExtensionStorage, wasEnabled = true): Promise<void> {
  const current = await readStoredExtension(previous.id, storage);
  if (!current) {
    useAppStore.getState().unregisterExtension(previous.id);
    return;
  }
  registerPackage(current);
  if (current.enabled || (wasEnabled && matchesPackage(current, previous) && current.enabled === previous.enabled)) {
    await activateExtension(current.id, storage);
  }
}

export async function replaceStoredExtension(
  next: StoredExtension,
  opts: ReplaceOptions,
  storage: ExtensionStorage = indexedDbExtensionStorage,
): Promise<boolean> {
  const id = next.id;
  return withExtensionChange(id, async () => {
    await whenExtensionSettled(id);
    const previous = await readStoredExtension(id, storage);
    if (opts.previous ? !matchesPackage(previous, opts.previous) : previous !== null) return false;

    const card = useAppStore.getState().installedExtensions[id];
    const status = card?.status;
    const enabled = opts.automatic
      ? previous?.enabled === true && !(status === 'disabled' && card.error)
      : status === 'enabled' || (status !== 'disabled' && previous?.enabled === true);
    const updating = opts.keepPreviousOnLoadFailure && previous !== null;
    const replacement = {
      ...next,
      catalogInstalled: next.catalogInstalled ?? false,
      installationId: bytesToHex(crypto.getRandomValues(new Uint8Array(16))),
      enabled: updating ? enabled : next.enabled,
      ...(updating && !enabled ? { fallback: fallbackPackage(previous) ?? storableExtension(previous, false) } : {}),
    };
    const wasActive = activePlugins.has(id);
    if (opts.automatic && !opts.manualUpdateRequested) {
      if (getGuideView()?.extensionId === id) return false;
      await duringGuideUnload(id, () => unloadActivePlugin(id));
    } else {
      await unloadActivePlugin(id);
    }

    if (updating && replacement.enabled) {
      registerPackage(replacement);
      await activateExtension(id, storage, EXTENSION_ONLOAD_TIMEOUT_MS, { candidate: replacement, previous });
      if (activePlugins.has(id)) return true;
      const reason = useAppStore.getState().installedExtensions[id]?.error ?? '';
      appLog.emit('error', 'Extensies',
        `Versie ${next.manifest.version} van "${id}" kon niet worden bijgewerkt (${reason}); versie ${previous.manifest.version} is behouden.`);
      await restoreAfterFailedUpdate(previous, storage);
      return false;
    }

    try {
      await storage.save(replacement, previous ?? undefined);
    } catch (err) {
      if (previous && (enabled || wasActive)) await restoreAfterFailedUpdate(previous, storage, enabled);
      throw err;
    }
    registerPackage(replacement);
    if (replacement.enabled) await activateExtension(id, storage);
    return true;
  });
}

export function disableExtension(
  id: string,
  storage: ExtensionStorage = indexedDbExtensionStorage,
): Promise<void> {
  const pending = pendingDisables.get(id);
  if (pending) return pending;
  const disabling = withExtensionChange(id, () => disableDuringChange(id, storage)).finally(() => {
    if (pendingDisables.get(id) === disabling) pendingDisables.delete(id);
  });
  pendingDisables.set(id, disabling);
  return disabling;
}

export async function disableDuringChange(
  id: string,
  storage: ExtensionStorage = indexedDbExtensionStorage,
): Promise<void> {
  const active = activePlugins.get(id);
  await unloadActivePlugin(id);
  useAppStore.getState().setExtensionStatus(id, 'disabled');

  try {
    await serializeChange(statusWrites, id, async () => {
      const raw = await storage.get(id);
      if (!raw) throw packageChanged(id);
      const parsed = parseStoredExtension(raw.value, raw.storageKey);
      if (!parsed.ok) {
        quarantineRecord(id, raw, parsed.error);
        return;
      }
      if (active && active.installationId !== parsed.value.installationId) throw packageChanged(id);
      await persistEnabled(storage, parsed.value, false);
    });
  } catch (error) {
    reportStorageWriteFailure(id, error);
  }
}

export async function loadAllExtensions(
  storage: ExtensionStorage = indexedDbExtensionStorage,
): Promise<void> {
  installExtensionSdk();

  let allExtensions: RawStoredExtension[];
  try {
    allExtensions = await storage.getAll();
  } catch (err) {
    console.error('[Extensies] Lezen van extensieopslag mislukt:', err);
    return;
  }

  for (const raw of allExtensions) {
    try {
      const parsed = parseStoredExtension(raw.value, raw.storageKey);
      if (!parsed.ok) {
        const quarantined: QuarantinedExtension = {
          kind: 'quarantined',
          quarantineId: quarantineIdForStorageKey(raw.storageKey),
          storageKey: raw.storageKey,
          displayName: '',
          reason: parsed.error,
          status: 'quarantined',
        };
        useAppStore.getState().registerQuarantinedExtension(quarantined);
        continue;
      }
      const ext = parsed.value;
      if (useAppStore.getState().installedExtensions[ext.id]) continue;

      const installed: ReadyExtension = {
        kind: 'ready',
        id: ext.id,
        manifest: ext.manifest,
        status: 'disabled',
      };
      useAppStore.getState().registerReadyExtension(installed);

      if (ext.enabled) {
        await activateExtension(ext.id, storage);
      }
    } catch (err) {
      const reason = errorText(err);
      const quarantined: QuarantinedExtension = {
        kind: 'quarantined',
        quarantineId: quarantineIdForStorageKey(raw.storageKey),
        storageKey: raw.storageKey,
        displayName: '',
        reason,
        status: 'quarantined',
      };
      useAppStore.getState().registerQuarantinedExtension(quarantined);
    }
  }
}

export function getActivePlugins() {
  return activePlugins;
}
