import { errorText } from '@/utils/errors';
import type { ExtensionManifest, CatalogEntry } from './types';
import { manifestFromJavaScript, parseCatalog, parseExtensionManifest } from './validation';
import {
  disableDuringChange,
  getActivePlugins,
  cancelPendingEnable,
  indexedDbExtensionStorage,
  readStoredExtension,
  replaceStoredExtension,
  withExtensionChange,
  type ExtensionStorage,
} from './extensionLoader';
import { getGuideView } from './guideRuntime';
import { isCatalogInstallation } from './legacyCatalog';
import { addedPermissions, appMeetsMinVersion, catalogUpdateFor, compareVersions } from './extensionVersions';
import { checkApiCompatibility } from './apiVersion';
import { useAppStore } from '@/state/appStore';
import { appLog } from '@/services/debug/appLog';
import { askExtensionConsent, type ConsentSource, type ConsentVerification, type ExtensionConsentRequest } from './consent';
import { isTauri } from '@/utils/platform';
import { EXTENSION_ZIP_LIMITS, parseZipEntries, type ZipEntry } from '@/services/zip/zipReader';
import { FetchTimeoutError, fetchWithIdleTimeout, fetchWithTimeout, readBodyBytes } from '@/services/fetchWithTimeout';
import i18next from 'i18next';

export { parseZipEntries };
export type { ZipEntry };

const CATALOG_ROOT = 'https://raw.githubusercontent.com/OpenAEC-Foundation/open-planner-studio-extensions/main/';
const CATALOG_URL = `${CATALOG_ROOT}catalog.json`;
const CATALOG_CACHE_MS = 30 * 60 * 1000;

export const CATALOG_FETCH_TIMEOUT_MS = 20_000;
export const EXTENSION_DOWNLOAD_IDLE_TIMEOUT_MS = 30_000;

function networkErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof FetchTimeoutError) {
    return i18next.t('extensions.networkTimeout', { ns: 'menu', seconds: Math.ceil(err.timeoutMs / 1000) });
  }
  return err instanceof Error ? err.message : fallback;
}

let catalogRequest: Promise<void> | undefined;

export function fetchCatalog(): Promise<void> {
  catalogRequest ??= loadCatalog().finally(() => { catalogRequest = undefined; });
  return catalogRequest;
}

async function loadCatalog(): Promise<void> {
  const store = useAppStore.getState();
  const now = Date.now();

  if (store.catalogLastFetched && now - store.catalogLastFetched < CATALOG_CACHE_MS) return;

  store.setCatalogLoading(true);
  store.setCatalogError(null);

  try {
    const json = await fetchWithTimeout(CATALOG_URL, { cache: 'no-store' }, CATALOG_FETCH_TIMEOUT_MS, async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<unknown>;
    });
    const parsed = parseCatalog(json);
    if (!parsed.ok) throw new Error(parsed.error);
    store.setCatalog(parsed.value.catalog.extensions, parsed.value.issues, now);
    if (parsed.value.issues.length > 0) {
      const details = parsed.value.issues.slice(0, 5)
        .map((issue) => `#${issue.index}: ${issue.error}`)
        .join('; ');
      const remaining = parsed.value.issues.length - 5;
      appLog.emit(
        'warn',
        'Extensies',
        `${parsed.value.issues.length} ongeldige catalogusentry(s) overgeslagen: ${details}`
          + (remaining > 0 ? `; en ${remaining} meer` : ''),
      );
    }
  } catch (err) {
    useAppStore.getState().setCatalogError(networkErrorMessage(err, 'Catalogus ophalen mislukt'));
  } finally {
    useAppStore.getState().setCatalogLoading(false);
  }
}

export type InstallOutcome = 'installed' | 'declined' | 'failed';

export interface InstallOptions {
  source?: ConsentSource;
  verification?: ConsentVerification;
  assumeConsent?: boolean;
  update?: boolean;
  readonly automatic?: boolean;
  manualUpdateRequested?: boolean;
  officialCatalog?: boolean;
}

export function buildConsentRequest(
  manifest: ExtensionManifest,
  id: string,
  opts: InstallOptions,
  desktop: boolean = isTauri(),
  previous?: Pick<ExtensionManifest, 'version' | 'permissions'> | null,
): ExtensionConsentRequest {
  return {
    ...(previous
      ? {
        replaces: {
          version: previous.version,
          addedPermissions: addedPermissions(previous.permissions ?? [], manifest.permissions ?? []),
        },
      }
      : {}),
    id,
    name: manifest.name,
    version: manifest.version,
    author: manifest.author,
    description: manifest.description,
    declared: manifest.permissions ?? [],
    repository: manifest.repository,
    source: opts.source ?? 'zip',
    verification: opts.verification ?? 'local',
    isDesktop: desktop,
  };
}

export function updateNeedsConsent(
  previous: Pick<ExtensionManifest, 'permissions'>,
  next: Pick<ExtensionManifest, 'permissions'>,
  verification: ConsentVerification | undefined,
): boolean {
  return verification !== 'checksum'
    || addedPermissions(previous.permissions ?? [], next.permissions ?? []).length > 0;
}

async function gateConsent(
  manifest: ExtensionManifest,
  id: string,
  opts: InstallOptions,
  previous: ExtensionManifest | null = null,
): Promise<boolean> {
  if (opts.assumeConsent) return true;
  if (opts.update && previous && !updateNeedsConsent(previous, manifest, opts.verification)) {
    appLog.emit('info', 'Extensies',
      `Update van "${id}" (${previous.version} → ${manifest.version}) vraagt geen nieuwe permissies; geen toestemmingsvraag.`);
    return true;
  }
  const granted = await askExtensionConsent(buildConsentRequest(manifest, id, opts, isTauri(), previous));
  if (!granted) {
    appLog.emit('info', 'Extensies', `Installatie van "${id}" geannuleerd door de gebruiker.`);
  }
  return granted;
}

function officialEntry(entry: CatalogEntry): boolean {
  return entry.repository === 'https://github.com/OpenAEC-Foundation/open-planner-studio-extensions'
    && entry.downloadUrl.startsWith(`${CATALOG_ROOT}extensions/`);
}

export async function updateInstalledExtensions(storage: ExtensionStorage = indexedDbExtensionStorage): Promise<void> {
  const installed = useAppStore.getState().installedExtensions;
  if (!Object.keys(installed).length) return;
  await fetchCatalog();
  const { catalogError, catalogEntries } = useAppStore.getState();
  if (catalogError) return;
  for (const entry of catalogEntries) {
    const ext = installed[entry.id];
    if (!ext || !entry.sha256 || !officialEntry(entry)) continue;
    if (catalogUpdateFor(ext.manifest.version, entry).kind !== 'available') continue;
    try {
      const current = await readStoredExtension(entry.id, storage);
      if (!current || !await isCatalogInstallation(current, sha256Hex)) continue;
      if (getGuideView()?.extensionId === entry.id) continue;
      await installFromCatalog(entry, 'automatic', storage);
    } catch (error) {
      appLog.emit('warn', 'Extensies', errorText(error));
    }
  }
}

const catalogInstallsInFlight = new Map<string, {
  options: InstallOptions;
  version: string;
  sha256?: string;
  result: Promise<InstallOutcome>;
}>();

export async function installFromCatalog(
  entry: CatalogEntry,
  intent: 'install' | 'update' | 'automatic' = 'install',
  storage: ExtensionStorage = indexedDbExtensionStorage,
): Promise<InstallOutcome> {
  const pending = catalogInstallsInFlight.get(entry.id);
  if (pending) {
    if (pending.options.automatic && intent === 'update' && pending.version === entry.version && pending.sha256 === entry.sha256) {
      pending.options.manualUpdateRequested = true;
      return pending.result;
    }
    return 'failed';
  }
  const options: InstallOptions = {
    source: 'catalog',
    update: intent !== 'install',
    automatic: intent === 'automatic',
    officialCatalog: officialEntry(entry),
  };
  const result = downloadAndInstall(entry, options, storage);
  catalogInstallsInFlight.set(entry.id, { options, version: entry.version, sha256: entry.sha256, result });
  try {
    return await result;
  } finally {
    catalogInstallsInFlight.delete(entry.id);
  }
}

async function downloadAndInstall(
  entry: CatalogEntry,
  options: InstallOptions,
  storage: ExtensionStorage,
): Promise<InstallOutcome> {
  try {
    const bytes = await fetchWithIdleTimeout(entry.downloadUrl, {}, EXTENSION_DOWNLOAD_IDLE_TIMEOUT_MS, async (res, progress) => {
      if (!res.ok) throw new Error(`Download mislukt: HTTP ${res.status}`);
      return readBodyBytes(res, progress);
    });

    const oordeel = await verifyCatalogDownload(entry, bytes);
    if (!oordeel.ok) throw new Error(oordeel.reason);
    if (oordeel.unverified) {
      appLog.emit('warn', 'Extensies',
        `Catalogusentry "${entry.id}" heeft geen sha256; de download is niet geverifieerd.`);
    }

    options.verification = oordeel.unverified ? 'unverified' : 'checksum';
    return await installFromZipBlob(
      new Blob([bytes as unknown as BlobPart]),
      { id: entry.id, version: entry.version },
      options,
      storage,
    );
  } catch (err) {
    console.error('[Extensies] Installeren vanuit catalogus mislukt:', err);
    appLog.emit('error', 'Extensies', networkErrorMessage(err, String(err)));
    return 'failed';
  }
}

export function updateFromCatalog(entry: CatalogEntry): Promise<InstallOutcome> {
  return installFromCatalog(entry, 'update');
}

export interface DownloadVerdict {
  ok: boolean;
  reason?: string;
  unverified?: boolean;
}

export async function verifyCatalogDownload(
  entry: Pick<CatalogEntry, 'id' | 'sha256'>,
  bytes: Uint8Array,
): Promise<DownloadVerdict> {
  const verwacht = entry.sha256?.trim().toLowerCase();
  if (!verwacht) return { ok: true, unverified: true };
  if (!/^[0-9a-f]{64}$/.test(verwacht)) {
    return { ok: false, reason: `Catalogusentry "${entry.id}" heeft een ongeldige sha256 ("${entry.sha256}") — verwacht 64 hex-tekens.` };
  }
  const werkelijk = await sha256Hex(bytes);
  if (werkelijk !== verwacht) {
    return {
      ok: false,
      reason: `Checksum komt niet overeen voor "${entry.id}" — verwacht ${verwacht}, kreeg ${werkelijk}. De download is niet geïnstalleerd.`,
    };
  }
  return { ok: true };
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function installFromFile(): Promise<InstallOutcome> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.zip';
    input.style.display = 'none';
    document.body.appendChild(input);
    input.addEventListener('cancel', () => { input.remove(); resolve('declined'); });
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) { input.remove(); resolve('declined'); return; }
      const result = await installFromZipBlob(file, undefined, { source: 'zip', verification: 'local' });
      input.remove();
      resolve(result);
    };
    input.click();
  });
}

export async function installFromJsFile(): Promise<InstallOutcome> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.js';
    input.style.display = 'none';
    document.body.appendChild(input);
    input.addEventListener('cancel', () => { input.remove(); resolve('declined'); });
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) { input.remove(); resolve('declined'); return; }

      try {
        const mainCode = await file.text();
        const parsed = manifestFromJavaScript(mainCode, file.name);
        if (!parsed.ok) throw new Error(parsed.error);
        const manifest = parsed.value;

        const previous = await readStoredExtension(manifest.id);
        if (!await gateConsent(manifest, manifest.id, { source: 'js', verification: 'local' }, previous?.manifest ?? null)) {
          input.remove();
          resolve('declined');
          return;
        }

        const replaced = await replaceStoredExtension(
          { id: manifest.id, manifest, mainCode, enabled: true },
          { previous, keepPreviousOnLoadFailure: false },
        );

        input.remove();
        resolve(replaced ? 'installed' : 'failed');
      } catch (err) {
        console.error('[Extensies] Installeren vanuit JS mislukt:', err);
        input.remove();
        resolve('failed');
      }
    };
    input.click();
  });
}

export interface ExpectedExtensionIdentity {
  id: string;
  version: string;
}

export async function installFromZipBlob(
  blob: Blob,
  expected?: ExpectedExtensionIdentity,
  opts: InstallOptions = {},
  storage: ExtensionStorage = indexedDbExtensionStorage,
): Promise<InstallOutcome> {
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const files = await parseZipEntries(arrayBuffer, EXTENSION_ZIP_LIMITS);

    const manifestEntries = files.filter((file) => file.name === 'manifest.json');
    if (manifestEntries.length !== 1) {
      throw new Error(
        manifestEntries.length === 0
          ? 'Geen manifest.json gevonden in ZIP'
          : 'Meer dan één manifest.json gevonden in ZIP',
      );
    }
    const manifestEntry = manifestEntries[0];

    let rawManifest: unknown;
    try {
      rawManifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestEntry.data));
    } catch (error) {
      throw new Error(`manifest.json bevat ongeldige JSON: ${errorText(error)}`);
    }
    const parsedManifest = parseExtensionManifest(rawManifest, 'fresh');
    if (!parsedManifest.ok) throw new Error(parsedManifest.error);
    const manifest = parsedManifest.value;

    const mainEntry = files.find((file) => file.name === manifest.main);
    if (!mainEntry) throw new Error(`Hoofdbestand "${manifest.main}" niet gevonden in ZIP`);

    const mainCode = new TextDecoder('utf-8', { fatal: true }).decode(mainEntry.data);

    if (expected && (manifest.id !== expected.id || manifest.version !== expected.version)) {
      throw new Error(
        `Catalogusidentiteit ${expected.id}@${expected.version} komt niet overeen met `
          + `manifest ${manifest.id}@${manifest.version}`,
      );
    }

    const assets: Record<string, Uint8Array> = Object.create(null);
    for (const f of files) {
      if (f === manifestEntry || f === mainEntry) continue;
      assets[f.name] = f.data;
    }
    const hasAssets = Object.keys(assets).length > 0;

    const previous = await readStoredExtension(manifest.id, storage);
    if (opts.update) assertUpdatable(manifest, previous);
    else if (opts.source === 'catalog' && previous) return 'failed';

    if (opts.automatic) {
      if (!opts.officialCatalog || opts.verification !== 'checksum' || !previous) return 'failed';
      if (!await isCatalogInstallation(previous, sha256Hex)) return 'failed';
      if (!opts.manualUpdateRequested && (useAppStore.getState().ui.pendingExtensionConsent || getGuideView()?.extensionId === manifest.id)) return 'declined';
    }
    if (!await gateConsent(manifest, manifest.id, opts, previous?.manifest ?? null)) return 'declined';

    const replaced = await replaceStoredExtension({
      id: manifest.id,
      catalogInstalled: opts.source === 'catalog' && opts.officialCatalog === true,
      manifest,
      mainCode,
      enabled: true,
      ...(hasAssets ? { assets } : {}),
    }, {
      previous,
      keepPreviousOnLoadFailure: opts.update === true,
      automatic: opts.automatic,
      get manualUpdateRequested() { return opts.manualUpdateRequested; },
    }, storage);

    return replaced ? 'installed' : 'failed';
  } catch (err) {
    console.error('[Extensies] ZIP-installatie mislukt:', err);
    return 'failed';
  }
}

function assertUpdatable(
  manifest: ExtensionManifest,
  previous: { manifest: ExtensionManifest } | null,
): void {
  if (!previous) throw new Error(`"${manifest.id}" is niet geïnstalleerd en kan dus niet worden bijgewerkt`);
  if (compareVersions(manifest.version, previous.manifest.version) <= 0) {
    throw new Error(
      `Versie ${manifest.version} van "${manifest.id}" is niet nieuwer dan de geïnstalleerde ${previous.manifest.version}`,
    );
  }
  if (!appMeetsMinVersion(manifest.minAppVersion)) {
    throw new Error(`Versie ${manifest.version} van "${manifest.id}" vereist app-versie ${manifest.minAppVersion}`);
  }
  const compat = checkApiCompatibility(manifest.apiVersion);
  if (!compat.ok) throw new Error(compat.reason);
}

export async function removeExtension(
  id: string,
  storage: ExtensionStorage = indexedDbExtensionStorage,
): Promise<void> {
  return withExtensionChange(id, () => removePackage(id, storage));
}

async function removePackage(id: string, storage: ExtensionStorage): Promise<void> {
  if (getActivePlugins().has(id)) {
    await disableDuringChange(id, storage);
  }
  cancelPendingEnable(id);

  await storage.remove(id);
  useAppStore.getState().unregisterExtension(id);

  const prefix = `ops-ext:${id}:`;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) keysToRemove.push(key);
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch { }
}

export async function removeQuarantinedExtension(
  quarantineId: string,
  storage: ExtensionStorage = indexedDbExtensionStorage,
): Promise<void> {
  const store = useAppStore.getState();
  const quarantined = store.quarantinedExtensions[quarantineId];
  if (!quarantined) return;

  await storage.remove(quarantined.storageKey);
  useAppStore.getState().removeQuarantinedExtension(quarantineId);
}
