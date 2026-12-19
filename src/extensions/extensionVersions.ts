import { checkApiCompatibility } from './apiVersion';
import type { CatalogEntry, ExtensionManifest } from './types';

export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';

function comparePart(a: string, b: string): number {
  const x = a.replace(/^0+(?=\d)/, '');
  const y = b.replace(/^0+(?=\d)/, '');
  if (x.length !== y.length) return x.length < y.length ? -1 : 1;
  if (x === y) return 0;
  return x < y ? -1 : 1;
}

export function compareVersions(a: string, b: string): number {
  const pa = a.trim().split('.');
  const pb = b.trim().split('.');
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = comparePart(/^\d+$/.test(pa[i] ?? '') ? pa[i] : '0', /^\d+$/.test(pb[i] ?? '') ? pb[i] : '0');
    if (diff !== 0) return diff;
  }
  return 0;
}

export function appMeetsMinVersion(minAppVersion: string | undefined, appVersion: string = APP_VERSION): boolean {
  return !minAppVersion || compareVersions(appVersion, minAppVersion) >= 0;
}

export type CatalogUpdate =
  | { kind: 'none' }
  | { kind: 'available'; version: string }
  | { kind: 'needs-app'; version: string; minAppVersion: string }
  | { kind: 'needs-api'; version: string };

export function catalogUpdateFor(
  installedVersion: string,
  entry: Pick<CatalogEntry, 'version' | 'minAppVersion' | 'apiVersion'>,
  appVersion: string = APP_VERSION,
): CatalogUpdate {
  if (compareVersions(entry.version, installedVersion) <= 0) return { kind: 'none' };
  if (!appMeetsMinVersion(entry.minAppVersion, appVersion)) {
    return { kind: 'needs-app', version: entry.version, minAppVersion: entry.minAppVersion };
  }
  if (!checkApiCompatibility(entry.apiVersion).ok) return { kind: 'needs-api', version: entry.version };
  return { kind: 'available', version: entry.version };
}

export function availableUpdates(
  installed: Record<string, { manifest: Pick<ExtensionManifest, 'version'> }>,
  entries: readonly CatalogEntry[],
  appVersion: string = APP_VERSION,
): Record<string, CatalogUpdate> {
  const out: Record<string, CatalogUpdate> = {};
  for (const entry of entries) {
    const ext = installed[entry.id];
    if (ext) out[entry.id] = catalogUpdateFor(ext.manifest.version, entry, appVersion);
  }
  return out;
}

export function addedPermissions(previous: readonly string[], next: readonly string[]): string[] {
  const had = new Set(previous);
  return [...new Set(next)].filter((permission) => !had.has(permission));
}
