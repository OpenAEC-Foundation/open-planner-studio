import { spawnSync } from 'node:child_process';
import {
  clearOwnRecovery, clearRecovery, fullRecoverySave, holdRecoveryForLater, loadRecovery, recoveryStorageUnavailable,
  recoveryPauseReason, RecoverySessionError, retainRestoredRecovery, saveRecovery, subscribeToRecoveryPause,
} from '@/services/recovery/recoveryStore';
import { installFakeRecoveryIndexedDb } from './fakeRecoveryIndexedDb';
import { checkVoltooid } from './checkKit';

const routes = [
  'getter', 'request', 'reject', 'occupied', 'missing', 'granted', 'rotate', 'rotate-held', 'storage-getter',
  'storage-read', 'held-read', 'storage-write', 'storage-noop', 'fresh-write', 'legacy-default',
  'legacy-held-default', 'hold-rollback', 'hold-rollback-noop',
] as const;
const route = process.argv[2];
if (!route) {
  let failed = false;
  for (const name of routes) {
    const child = spawnSync(process.execPath, [process.argv[1]!, name], { encoding: 'utf8', timeout: 20_000 });
    process.stdout.write(child.stdout ?? '');
    process.stderr.write(child.stderr ?? '');
    if (child.error || child.status !== 0 || !child.stdout?.includes(`OK  recovery-lock-refusal/${name}:`)) {
      console.error(`XX  recovery-lock-refusal: route ${name}`, child.error ?? child.status);
      failed = true;
    }
  }
  checkVoltooid();
  process.exit(failed ? 1 : 0);
}
if (!routes.some(name => name === route)) throw new Error(`Onbekende route: ${route}`);
let checks = 0;
const diffs: string[] = [];
function eq(label: string, got: unknown, want: unknown): void {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) diffs.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
}
let opens = 0;
const idb = installFakeRecoveryIndexedDb({ onOpen: () => { opens++; } });
const activeKey = 'ops-recovery-session';
const heldKey = activeKey + ':held';
const oldId = 'gekopieerde-sessie';
const heldId = 'uitgestelde-sessie';
const reloadPointers = process.argv[3];
const initiallyHeld = route === 'legacy-held-default' ? ['default', heldId] : [heldId];
const session = new Map<string, string>(reloadPointers ? JSON.parse(reloadPointers) : [[heldKey, JSON.stringify(initiallyHeld)]]);
if (!reloadPointers && route !== 'storage-noop') session.set(activeKey, route === 'legacy-default' ? 'default' : oldId);
const beforePointers = [...session];
let failHoldReadback = false;
let failHoldRollback = false;
const security = () => new DOMException('Browseropslag geweigerd', 'SecurityError');
Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get() {
  if (route === 'storage-getter') throw security();
  return {
    getItem: (key: string) => {
      if (route === 'storage-read' || (route === 'held-read' && key === heldKey)) throw security();
      if (failHoldReadback && key === activeKey && session.get(key) !== oldId) {
        failHoldReadback = false;
        failHoldRollback = true;
        throw security();
      }
      return session.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      if (key === activeKey && (route === 'storage-write' || route === 'fresh-write')) throw security();
      if (failHoldRollback && key === activeKey && value === oldId) {
        if (route === 'hold-rollback-noop') return;
        throw security();
      }
      if (key !== activeKey || route !== 'storage-noop') session.set(key, value);
    },
    removeItem: (key: string) => { session.delete(key); },
  };
} });
const calls: string[] = [];
const released: string[] = [];
const locks = { async request(name: string, _options: unknown, callback: (lock: object | null) => unknown) {
  calls.push(name);
  if (route === 'request' || route === 'reject') throw security();
  const rotate = ['rotate', 'rotate-held', 'fresh-write'].includes(route);
  const busy = route === 'occupied' || (rotate && name === activeKey + ':' + oldId)
    || (['rotate-held', 'fresh-write'].includes(route) && name === activeKey + ':' + heldId);
  if (busy) return callback(null);
  try { return await callback({ name }); }
  finally { released.push(name); }
} };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
  get locks() {
    if (route === 'getter') throw security();
    if (route === 'request') return { request() { throw security(); } };
    return route === 'missing' ? undefined : locks;
  },
} });
const legacyArchive = 'gedeeld-xer-archief';
for (const sid of [oldId, heldId, 'default']) {
  const legacyUpgrade = sid === 'default' && route === 'legacy-held-default';
  const addedAt = legacyUpgrade ? Date.now() - 8 * 24 * 60 * 60 * 1000 : Date.now();
  const ifc = sid + '::doc::' + sid;
  const manifestDocs = legacyUpgrade
    ? { version: 3, documents: [{ id: sid, ifc, xerArchive: legacyArchive }] }
    : { docIds: [sid] };
  idb.store('records').set(sid + '::manifest', {
    id: sid + '::manifest', kind: 'manifest', sessionId: sid, activeDocumentId: sid, addedAt, ...manifestDocs,
  });
  idb.store('records').set(ifc, { id: ifc, kind: 'doc', sessionId: sid, docId: sid, ifc: sid, addedAt });
  if (legacyUpgrade) {
    idb.store('xer-archives').set(legacyArchive, { id: legacyArchive, bytes: new Uint8Array([0, 17, 255]), addedAt });
  }
}
const legacyRecords = () => [
  idb.store('records').get('default::manifest'), idb.store('records').get('default::doc::default'),
  idb.store('xer-archives').get(legacyArchive),
];
const beforeLegacy = legacyRecords();
idb.store('xer-archives').set('ongewijzigd', { id: 'ongewijzigd', bytes: new Uint8Array([0, 255, 42]) });
const records = () => [...idb.store('records'), ...idb.store('xer-archives')];
const beforeRecords = records();
const doc = { id: 'A', ifc: 'ISO-10303-21; /* lock test */', filePath: null, isDirty: true, datesAsRecorded: false };
const save = () => saveRecovery(fullRecoverySave('A', [doc]));
const statusChanges: ReturnType<typeof recoveryPauseReason>[] = [];
const unsubscribe = subscribeToRecoveryPause(() => { statusChanges.push(recoveryPauseReason()); });
eq('de onbeoordeelde sessie heeft nog geen waarschuwing', recoveryPauseReason(), null);
if (reloadPointers) {
  eq('herladen biedt de oude en eerder uitgestelde generatie opnieuw aan',
    (await loadRecovery()).docs.map(doc => doc.id).sort(), [oldId, heldId].sort());
} else if (route === 'hold-rollback' || route === 'hold-rollback-noop') {
  eq('voorwaarde: beide generaties zijn vóór het uitstellen leesbaar', (await loadRecovery()).docs.map(doc => doc.id), [oldId, heldId]);
  failHoldReadback = true;
  const error = await holdRecoveryForLater().catch((failure: unknown) => failure);
  eq('een onbevestigde terugzetting pauzeert de sessie', error instanceof RecoverySessionError, true);
  eq('de actieve verwijzing is niet teruggezet', session.get(activeKey) !== oldId, true);
  eq('de uitgestelde verwijzingen bevatten de oude actieve generatie', JSON.parse(session.get(heldKey) ?? '[]'), [heldId, oldId]);
  eq('geen schrijfbeurt voordat de sessie opnieuw is bewezen', await save().catch((failure: unknown) => failure) === error, true);
  eq('de bestaande records zijn intact', records(), beforeRecords);
  const reopened = spawnSync(process.execPath, [process.argv[1]!, 'granted', JSON.stringify([...session])],
    { encoding: 'utf8', timeout: 10_000 });
  eq('nieuwe pagina kan beide generaties weer laden', reopened.status, 0);
  if (reopened.status !== 0) console.error(reopened.stdout, reopened.stderr);
} else if (route === 'legacy-held-default') {
  eq('opstart biedt beide bewezen generaties aan', (await loadRecovery()).docs.map(doc => doc.id), [oldId, heldId]);
  eq('opstart claimt de gedeelde id niet', calls, [activeKey + ':' + oldId, activeKey + ':' + heldId]);
  eq('opstart laat de oude verwijzing intact', JSON.parse(session.get(heldKey) ?? '[]'), initiallyHeld);
  await holdRecoveryForLater();
  eq('uitstellen bewaart de gedeelde verwijzing en de twee eigen generaties',
    JSON.parse(session.get(heldKey) ?? '[]').sort(), ['default', heldId, oldId].sort());
  await save();
  eq('nieuwe ronde biedt alleen eigen en bewezen uitgestelde kopieën aan',
    (await loadRecovery()).docs.map(doc => doc.id), ['A', oldId, heldId]);
  eq('opruimen op leeftijd bewaart de oude gedeelde generatie en haar archief', legacyRecords(), beforeLegacy);
  const restored = (await loadRecovery()).docs;
  await retainRestoredRecovery(restored);
  await saveRecovery(fullRecoverySave('A', restored));
  eq('een geslaagde vervanging beëindigt alleen de bewezen uitgestelde sessies',
    JSON.parse(session.get(heldKey) ?? '[]'), ['default']);
  eq('een geslaagde vervanging bewaart de gedeelde records en hun archief', legacyRecords(), beforeLegacy);
  eq('na vervanging opent de eigen generatie alle herstelde documenten', (await loadRecovery()).docs.map(doc => doc.id),
    ['A', oldId, heldId]);
  await clearRecovery();
  eq('verwerpen verwijdert alleen de aangeboden generaties', (await loadRecovery()).docs, []);
  eq('verwerpen bewaart de gedeelde records en hun archief', legacyRecords(), beforeLegacy);
  eq('verwerpen bewaart de oude verwijzing', JSON.parse(session.get(heldKey) ?? '[]'), ['default']);
} else if (route === 'granted' || route === 'rotate' || route === 'rotate-held') {
  const prior = route === 'granted' ? [oldId, heldId] : route === 'rotate' ? [heldId] : [];
  eq('opstart leest bewezen generaties', (await loadRecovery()).docs.map(d => d.id), prior);
  eq('IndexedDB werd benaderd', opens > 0, true);
  eq('bewezen sessie blijft beschikbaar', recoveryStorageUnavailable(), false);
  eq('alleen een bezet geërfd id wordt vervangen', session.get(activeKey) !== oldId, route !== 'granted');
  await save();
  eq('de herstelschrijfbeurt landt in de eigen generatie', (await loadRecovery()).docs.map(d => d.id), ['A', ...prior.filter(id => id !== oldId)]);
  eq('vreemd default blijft buiten de herstelset', idb.store('records').has('default::manifest'), true);
} else {
  for (const [label, action] of [
    ['load', loadRecovery], ['save', save], ['hold', holdRecoveryForLater], ['clear', clearRecovery],
  ] as const) {
    const error = await action().then(() => null, (failure: unknown) => failure);
    eq(label + ' weigert de onbewezen sessie', error instanceof RecoverySessionError, true);
    eq(label + ' bewaart pointers en records', [[...session], records()], [beforePointers, beforeRecords]);
  }
  await clearOwnRecovery();
  eq('geen database geopend of geüpgraded', opens, 0);
  eq('volgende herstelrondes blijven gepauzeerd', recoveryStorageUnavailable(), true);
  if (route === 'occupied') eq('bezet id krijgt één retry en een verse poging', calls.length, 3);
  if (route === 'storage-write' || route === 'storage-noop') eq('mislukte opstart geeft alle verkregen locks vrij', released, calls);
}
const paused = !reloadPointers && !['granted', 'rotate', 'rotate-held', 'legacy-held-default'].includes(route);
eq('de waarschuwing volgt de actuele paginastatus', recoveryPauseReason(), paused ? 'session' : null);
eq('abonnees krijgen alleen de overgang naar gepauzeerd', statusChanges, paused ? ['session'] : []);
unsubscribe();
if (diffs.length) {
  console.log(`XX  recovery-lock-refusal/${route}: ${diffs.length} van ${checks} checks FOUT`);
  for (const diff of diffs) console.log(`    - ${diff}`);
  process.exit(1);
}
console.log(`OK  recovery-lock-refusal/${route}: ${checks} checks`);
checkVoltooid();
