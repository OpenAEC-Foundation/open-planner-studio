import './domStub';
import {
  addedPermissions,
  availableUpdates,
  catalogUpdateFor,
  compareVersions,
} from '@/extensions/extensionVersions';
import {
  installFromCatalog,
  installFromZipBlob,
  sha256Hex,
  updateNeedsConsent,
} from '@/extensions/extensionService';
import { disableExtension, getActivePlugins, type ExtensionStorage, type StoredExtension } from '@/extensions/extensionLoader';
import { resetConsentAsker, setConsentAsker, type ExtensionConsentRequest } from '@/extensions/consent';
import { writeZip } from '@/services/zip/zipWriter';
import { useAppStore } from '@/state/appStore';
import type { CatalogEntry } from '@/extensions/types';
import { createCheckKit } from './checkKit';

const { eq, finish } = createCheckKit();
const g = globalThis as unknown as Record<string, unknown>;
if (!g.window) g.window = {};

eq('V1 patch hoger', compareVersions('1.2.2', '1.2.1'), 1);
eq('V2 numeriek, niet als tekst', compareVersions('1.10.0', '1.9.0'), 1);
eq('V3 ontbrekend deel telt als nul', compareVersions('1.2', '1.2.0'), 0);
eq('V4 voorloopnul telt niet', compareVersions('1.02.0', '1.2'), 0);
eq('V5 lager', compareVersions('1.2.1', '1.2.2'), -1);
eq('V6 app-versies', compareVersions('2026.49.1', '2026.7.12'), 1);
eq('V7 groter dan een veilig geheel getal', compareVersions('1.99999999999999999999', '1.99999999999999999998'), 1);
eq('V8 vier delen', compareVersions('1.2.3.4', '1.2.3'), 1);

const ENTRY: CatalogEntry = {
  id: 'upd-demo', name: 'Update demo', version: '1.2.2', author: 'test', description: '', category: 'Utility',
  tags: [], minAppVersion: '2026.1.0', repository: '', downloadUrl: 'https://example.invalid/upd-demo.zip',
};
eq('U1 nieuwere catalogusversie → bijwerken', catalogUpdateFor('1.2.1', ENTRY, '2026.49.1'), { kind: 'available', version: '1.2.2' });
eq('U2 dezelfde versie → niets', catalogUpdateFor('1.2.2', ENTRY, '2026.49.1'), { kind: 'none' });
eq('U3 geïnstalleerd is nieuwer → niets (geen terugzetten)', catalogUpdateFor('1.3.0', ENTRY, '2026.49.1'), { kind: 'none' });
eq('U4 app te oud → met reden', catalogUpdateFor('1.2.1', { ...ENTRY, minAppVersion: '2027.1.0' }, '2026.49.1'),
  { kind: 'needs-app', version: '1.2.2', minAppVersion: '2027.1.0' });
eq('U5 extensie-API te nieuw → met reden', catalogUpdateFor('1.2.1', { ...ENTRY, apiVersion: '9.0' }, '2026.49.1'),
  { kind: 'needs-api', version: '1.2.2' });
eq('U6 alleen geïnstalleerde extensies krijgen een uitslag',
  availableUpdates({ 'upd-demo': { manifest: { version: '1.2.1' } } },
    [ENTRY, { ...ENTRY, id: 'ander' }], '2026.49.1'),
  { 'upd-demo': { kind: 'available', version: '1.2.2' } });

eq('P1 nieuwe permissies', addedPermissions(['ribbon'], ['ribbon', 'events', 'events']), ['events']);
eq('P2 minder permissies is geen groei', addedPermissions(['ribbon', 'events'], ['ribbon']), []);
eq('P3 geverifieerd en geen groei → geen vraag', updateNeedsConsent({ permissions: ['ribbon'] }, { permissions: ['ribbon'] }, 'checksum'), false);
eq('P4 groei → vraag', updateNeedsConsent({ permissions: ['ribbon'] }, { permissions: ['ribbon', 'events'] }, 'checksum'), true);
eq('P5 zonder catalogushash → altijd vraag', updateNeedsConsent({ permissions: ['ribbon'] }, { permissions: ['ribbon'] }, 'unverified'), true);

const ID = 'upd-demo';
const text = (s: string) => new TextEncoder().encode(s);
const code = (version: string, failOnLoad = false) => `
  const log = globalThis.__updLog;
  module.exports = {
    onLoad(api) {
      ${failOnLoad ? `api.settings.set('keuze', { versie: '${version}' }); throw new Error('kapot in ${version}');` : ''}
      log.push('load ${version}:' + api.settings.get('keuze', 'geen'));
    },
    onUnload() { log.push('unload ${version}'); },
  };`;
const manifest = (version: string, patch: Record<string, unknown> = {}) => ({
  id: ID, name: 'Update demo', version, apiVersion: '1.0', minAppVersion: '0.0.0', author: 'test',
  description: '', category: 'Utility', main: 'main.js', permissions: ['ribbon'], ...patch,
});
const zip = async (version: string, patch: Record<string, unknown> = {}, failOnLoad = false) => writeZip([
  { name: 'manifest.json', data: text(JSON.stringify(manifest(version, patch))) },
  { name: 'main.js', data: text(code(version, failOnLoad)) },
  { name: 'asset.txt', data: text(`asset ${version}`) },
], { deflate: null });

const records = new Map<string, StoredExtension>();
let failSave = false;
const storage: ExtensionStorage = {
  get: async (key) => (records.has(String(key)) ? { storageKey: key, value: records.get(String(key)) } : undefined),
  getAll: async () => [...records].map(([k, v]) => ({ storageKey: k, value: v })),
  save: async (ext) => {
    if (failSave) throw new Error('schijf vol');
    records.set(ext.id, { ...ext });
  },
  remove: async (key) => { records.delete(String(key)); },
};
const log: string[] = [];
g.__updLog = log;
const consentAsks: ExtensionConsentRequest[] = [];
let consentAnswer = true;
setConsentAsker(async (req) => { consentAsks.push(req); return consentAnswer; });

const reset = async (enabled: boolean) => {
  if (getActivePlugins().has(ID)) await getActivePlugins().get(ID)!.plugin.onUnload?.();
  getActivePlugins().get(ID)?.api._cleanup();
  getActivePlugins().delete(ID);
  useAppStore.getState().unregisterExtension(ID);
  records.clear();
  const outcome = await installFromZipBlob(new Blob([await zip('1.0.0') as BlobPart]), undefined,
    { source: 'zip', verification: 'local' }, storage);
  if (outcome !== 'installed') throw new Error(`fixture-installatie: ${outcome}`);
  if (!enabled) await disableExtension(ID, storage);
  log.length = 0;
  consentAsks.length = 0;
  consentAnswer = true;
  failSave = false;
};
const stored = () => ({ version: records.get(ID)?.manifest.version, enabled: records.get(ID)?.enabled });
const live = () => ({
  status: useAppStore.getState().installedExtensions[ID]?.status,
  version: useAppStore.getState().installedExtensions[ID]?.manifest.version,
  active: getActivePlugins().has(ID),
});
const update = async (version: string, patch: Record<string, unknown> = {}, failOnLoad = false, verification: 'checksum' | 'unverified' = 'checksum') =>
  installFromZipBlob(new Blob([await zip(version, patch, failOnLoad) as BlobPart]), { id: ID, version },
    { source: 'catalog', verification, update: true }, storage);

localStorage.setItem(`ops-ext:${ID}:keuze`, JSON.stringify('blauw'));

{
  await reset(true);
  eq('A1 bijwerken zonder nieuwe permissies', await update('1.1.0'), 'installed');
  eq('A1 geen toestemmingsvraag', consentAsks.length, 0);
  eq('A1 oude versie afgesloten, nieuwe geladen met de eigen instellingen', log, ['unload 1.0.0', 'load 1.1.0:blauw']);
  eq('A1 opslag en app op de nieuwe versie, ingeschakeld', [stored(), live()],
    [{ version: '1.1.0', enabled: true }, { status: 'enabled', version: '1.1.0', active: true }]);
  eq('A1 assets van het nieuwe pakket', new TextDecoder().decode(records.get(ID)?.assets?.['asset.txt']), 'asset 1.1.0');
  eq('A1 instellingen van de extensie blijven', localStorage.getItem(`ops-ext:${ID}:keuze`), '"blauw"');
}
{
  await reset(false);
  eq('A2 uitgeschakelde extensie bijwerken', await update('1.1.0'), 'installed');
  eq('A2 blijft uitgeschakeld en draait geen code', [stored(), live(), log],
    [{ version: '1.1.0', enabled: false }, { status: 'disabled', version: '1.1.0', active: false }, []]);
}
{
  await reset(true);
  consentAnswer = false;
  eq('A3 nieuwe permissie geweigerd', await update('1.1.0', { permissions: ['ribbon', 'events'] }), 'declined');
  eq('A3 vraag noemt de oude versie en de nieuwe permissie', consentAsks.map((r) => [r.version, r.replaces]),
    [['1.1.0', { version: '1.0.0', addedPermissions: ['events'] }]]);
  eq('A3 oude versie blijft geïnstalleerd en actief', [stored(), live(), log],
    [{ version: '1.0.0', enabled: true }, { status: 'enabled', version: '1.0.0', active: true }, []]);
  consentAnswer = true;
  eq('A3a toegestaan → bijgewerkt', await update('1.1.0', { permissions: ['ribbon', 'events'] }), 'installed');
  eq('A3a nieuwe versie actief', live(), { status: 'enabled', version: '1.1.0', active: true });
}
{
  await reset(true);
  eq('A4 zonder catalogushash wordt altijd gevraagd', await update('1.1.0', {}, false, 'unverified'), 'installed');
  eq('A4 precies één vraag', consentAsks.length, 1);
}
{
  await reset(true);
  eq('A5 dezelfde versie is geen update', await update('1.0.0'), 'failed');
  eq('A5a oudere versie is geen update', await update('0.9.0'), 'failed');
  eq('A5b te nieuwe minAppVersion in het pakket', await update('1.1.0', { minAppVersion: '99999.0.0' }), 'failed');
  eq('A5c te nieuwe extensie-API in het pakket', await update('1.1.0', { apiVersion: '9.0' }), 'failed');
  eq('A5 geen vraag, niets vervangen, oude versie draait door', [consentAsks.length, stored(), live(), log],
    [0, { version: '1.0.0', enabled: true }, { status: 'enabled', version: '1.0.0', active: true }, []]);
}
{
  await reset(true);
  eq('A6 nieuwe versie start niet', await update('1.1.0', {}, true), 'failed');
  eq('A6 oude versie teruggezet en weer actief', [stored(), live()],
    [{ version: '1.0.0', enabled: true }, { status: 'enabled', version: '1.0.0', active: true }]);
  eq('A6 volgorde, de oude versie krijgt zijn eigen instellingen terug', log, ['unload 1.0.0', 'load 1.0.0:blauw']);
}
{
  await reset(true);
  failSave = true;
  eq('A7 opslaan mislukt', await update('1.1.0'), 'failed');
  failSave = false;
  eq('A7 oude versie blijft en draait weer', [stored(), live()],
    [{ version: '1.0.0', enabled: true }, { status: 'enabled', version: '1.0.0', active: true }]);
}
{
  await reset(true);
  eq('A8 bijwerken van een niet-geïnstalleerde extensie', await installFromZipBlob(
    new Blob([await zip('1.1.0', { id: 'nergens' }) as BlobPart]), { id: 'nergens', version: '1.1.0' },
    { source: 'catalog', verification: 'checksum', update: true }, storage), 'failed');
  eq('A8 niets opgeslagen', records.has('nergens'), false);
}
{
  await reset(true);
  const bytes = await zip('1.2.2');
  const realFetch = globalThis.fetch;
  let downloads = 0;
  globalThis.fetch = async () => { downloads++; return new Response(bytes as BodyInit); };
  try {
    const wrong = { ...ENTRY, minAppVersion: '0.0.0', sha256: '0'.repeat(64) };
    eq('C1 checksum klopt niet → mislukt', await installFromCatalog(wrong, 'update', storage), 'failed');
    eq('C1 oude versie onaangeroerd', [stored(), live(), log],
      [{ version: '1.0.0', enabled: true }, { status: 'enabled', version: '1.0.0', active: true }, []]);
    const right = { ...ENTRY, minAppVersion: '0.0.0', sha256: await sha256Hex(bytes) };
    const [first, second] = await Promise.all([
      installFromCatalog(right, 'update', storage),
      installFromCatalog(right, 'update', storage),
    ]);
    eq('C2 dubbele klik: één update, de tweede weigert', [first, second], ['installed', 'failed']);
    eq('C2 één download per geslaagde update', downloads, 2);
    eq('C2 catalogusupdate via dezelfde geverifieerde route', [stored(), live(), consentAsks.length],
      [{ version: '1.2.2', enabled: true }, { status: 'enabled', version: '1.2.2', active: true }, 0]);
    eq('C3 catalogus met een nieuwere geïnstalleerde versie biedt niets aan',
      catalogUpdateFor(live().version!, { ...right, version: '1.2.1' }), { kind: 'none' });
  } finally {
    globalThis.fetch = realFetch;
  }
}
{
  await reset(true);
  consentAnswer = false;
  eq('Z1 een lokale ZIP over een geïnstalleerde extensie vraagt altijd toestemming',
    await installFromZipBlob(new Blob([await zip('1.1.0') as BlobPart]), undefined,
      { source: 'zip', verification: 'local' }, storage), 'declined');
  eq('Z1 vraag noemt de versie die hij vervangt', consentAsks.map((r) => r.replaces?.version), ['1.0.0']);
  eq('Z1 geweigerd laat de oude versie staan', [stored(), live()],
    [{ version: '1.0.0', enabled: true }, { status: 'enabled', version: '1.0.0', active: true }]);
}

resetConsentAsker();
delete g.__updLog;
finish('extension-update');
