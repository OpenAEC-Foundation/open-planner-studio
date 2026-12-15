// Web-crashherstel "later" (audit 2026-09-26): kiest de gebruiker in het herstel-venster voor
// uitstellen, dan moeten de gevonden snapshots de volgende crashherstel-rondes overleven. Op het web
// deelt een herlaad dezelfde sessie-id; `saveWeb` overschreef daardoor het manifest en wiste elk
// documentrecord dat niet meer open was — precies de uitgestelde snapshots.
// Loopt door de publieke grens van `recoveryStore` tegen een minimale IndexedDB-/sessionStorage-dubbel.
// Het tweede deel doet hetzelfde voor de desktop (Tauri), tegen een nep-`invoke` voor plugin-fs.
//
// Draait via run.sh (esbuild-bundel). Exit 0 = alles groen — alleen de exitcode telt.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ownRecoveryNames, type RecoveryManifest } from '@/services/recovery/recoveryPaths';
import {
  clearOwnRecovery, clearRecovery, fullRecoverySave, holdRecoveryForLater, loadRecovery, saveRecovery,
  RECOVERY_MANIFEST_VERSION, RecoveryManifestError, RecoveryHoldError, recoveryPauseReason, subscribeToRecoveryPause,
  retainRestoredRecovery,
} from '@/services/recovery/recoveryStore';
import { readRecoverySourceCopy } from '@/services/recovery/recoverySourceCopies';
import { IndexedDbUpgradeBlockedError, openDb, openDbStores } from '@/utils/idb';
import { installFakeRecoveryIndexedDb } from './fakeRecoveryIndexedDb';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { readIFC } from '@/services/ifc/ifcReader';
import { createDefaultProject } from '@/state/defaults';
import { createDefaultCalendar } from '@/engine/calendar/defaultCalendar';
import { IfcCalendarTimePrecisionError } from '@/services/ifc/ifcErrors';
import { createAppStoreContext } from '@/state/appStoreFactory';
import { capturePayload } from '@/state/documentContract';
import { RecoveryDeltaTracker, type RecoverySourceDocument } from '@/services/recovery/recoveryDelta';
import { runRecoveryTick, serializeRecoverySnapshot } from '@/services/recovery/recoverySnapshot';

import { createCheckKit } from './checkKit';
const { eq, finish } = createCheckKit();

let failRecordRead = false;
let failManifestWrite = false;
let failSourceReference = false;
const idb = installFakeRecoveryIndexedDb({
  onRead: (store, method) => {
    if (failRecordRead && store === 'records' && method === 'getAll') throw new Error('Gesimuleerde IDB-leesfout');
  },
  onPut: (store, value) => {
    if (failSourceReference && store === 'references') throw new DOMException('Gesimuleerde bronverwijzingsfout', 'QuotaExceededError');
    if (failManifestWrite && store === 'records' && value.id.endsWith('::manifest')) throw new Error('Gesimuleerde IDB-schrijffout');
  },
});
const session = new Map<string, string>();
let blockedSessionWrite: string | null = null;
(globalThis as unknown as { sessionStorage: unknown }).sessionStorage = {
  getItem: (k: string) => session.get(k) ?? null,
  setItem: (k: string, v: string) => {
    if (k === blockedSessionWrite) throw new DOMException('Gesimuleerde sessionStorage-schrijffout', 'QuotaExceededError');
    session.set(k, v);
  },
  removeItem: (k: string) => { session.delete(k); },
};

// Knownbug 99: op een HTTP-adres ontbreekt randomUUID. Forceer bovendien een bezette
// eerste sessieclaim, zodat ook het duplicaat-tabpad een nieuwe id moet maken.
const uuidDescriptor = Object.getOwnPropertyDescriptor(crypto, 'randomUUID');
Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: undefined });
const randomDescriptor = Object.getOwnPropertyDescriptor(Math, 'random')!;
Object.defineProperty(Math, 'random', {
  configurable: true,
  value: () => { throw new Error('Herstelidentiteiten mogen geen Math.random gebruiken'); },
});
const valuesDescriptor = Object.getOwnPropertyDescriptor(crypto, 'getRandomValues');
const getRandomValues = crypto.getRandomValues.bind(crypto);
const randomByteLengths: number[] = [];
Object.defineProperty(crypto, 'getRandomValues', {
  configurable: true,
  value: (bytes: Uint8Array) => {
    randomByteLengths.push(bytes.byteLength);
    return getRandomValues(bytes);
  },
});
const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const claimed: string[] = [];
const activeTestLocks = new Set<string>();
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { locks: {
    async request(name: string, _options: unknown, callback: (lock: object | null) => unknown) {
      claimed.push(name);
      if (claimed.length <= 2 || activeTestLocks.has(name)) return callback(null);
      activeTestLocks.add(name);
      try { return await callback({ name }); }
      finally { activeTestLocks.delete(name); }
    },
  } },
});

const doc = (id: string) => ({ id, ifc: `ISO-10303-21; /* ${id} */`, filePath: null, isDirty: true, datesAsRecorded: false });
const ids = async () => (await loadRecovery()).docs.map((d) => d.id).sort();

// Vorige sessie liet document A achter.
await saveRecovery(fullRecoverySave('A', [doc('A')]));
eq('voorwaarde: A staat klaar voor herstel', await ids(), ['A']);
const firstSession = session.get('ops-recovery-session');
eq('zonder randomUUID ontstaat een eigen opgeslagen sessie-id', !!firstSession && firstSession !== 'default', true);
eq('de HTTP-terugval bewaart alle 128 willekeurige bits als hex', /^inst-[0-9a-f]{32}$/.test(firstSession ?? ''), true);
eq('aanmaken en duplicaat-tabrotatie gebruiken elk 16 cryptografische bytes', randomByteLengths, [16, 16]);
eq('een bezette claim krijgt precies één retry en een nieuwe id', claimed.length, 3);
eq('de retry gebruikt dezelfde eerste id', claimed[0], claimed[1]);
eq('het gedupliceerde tab krijgt een andere id', claimed[2] !== claimed[0], true);


// Gebruiker kiest "later"; daarna schrijft de crashherstel-ronde het nieuwe (lege) document B.
// Ook een aanwezige maar werpende randomUUID gebruikt de sterke HTTP-terugval.
Object.defineProperty(crypto, 'randomUUID', {
  configurable: true,
  value: () => { throw new Error('randomUUID is niet beschikbaar'); },
});
await holdRecoveryForLater();
eq('uitstellen roteert de sessie ook zonder randomUUID', session.get('ops-recovery-session') !== firstSession, true);
eq('uitstellen na een werpende randomUUID gebruikt opnieuw 16 cryptografische bytes', randomByteLengths, [16, 16, 16]);
await saveRecovery(fullRecoverySave('B', [doc('B')]));
eq('A overleeft de volgende crashherstel-ronde', await ids(), ['A', 'B']);

// Nog een ronde met een ander document: A blijft, B's generatie volgt het open-venster.
await saveRecovery(fullRecoverySave('C', [doc('C')]));
eq('A blijft vastgehouden, eigen generatie ruimt B op', await ids(), ['A', 'C']);

// Een tweede keer uitstellen stapelt, niet vervangen.
await holdRecoveryForLater();
await saveRecovery(fullRecoverySave('D', [doc('D')]));
eq('twee vastgehouden generaties + de eigen', await ids(), ['A', 'C', 'D']);

// Hetzelfde document in eigen én vastgehouden generatie: één keer, de eigen (nieuwste) wint.
await saveRecovery(fullRecoverySave('A', [doc('A'), doc('D')]));
eq('dubbele id wordt één keer aangeboden', await ids(), ['A', 'C', 'D']);

// "Niet herstellen" / schone exit wist alles, ook de vastgehouden generaties.
await clearRecovery();
eq('clearRecovery wist eigen + vastgehouden', await ids(), []);
eq('geen records meer over', idb.store('records').size + idb.store('xer-archives').size, 0);

{
  const held = doc('1575-uitgesteld');
  const local = doc('1575-vorige-ronde');
  const fresh = doc('1575-nieuw');
  await saveRecovery(fullRecoverySave(held.id, [held]));
  await holdRecoveryForLater();
  await saveRecovery(fullRecoverySave(local.id, [local]));
  await retainRestoredRecovery((await loadRecovery()).docs);
  await saveRecovery({ ...fullRecoverySave(fresh.id, [fresh]), openDocumentIds: new Set([held.id, local.id, fresh.id]) });
  eq('1575 overgeslagen webdocumenten houden hun vorige kopie in eigen en uitgestelde generaties',
    (await loadRecovery()).docs.map(({ id, ifc }) => [id, ifc]).sort(),
    [held, local, fresh].map(({ id, ifc }) => [id, ifc]).sort());
  const replacement = { ...local, ifc: 'Vervangende herstelinhoud voor het open document' };
  await saveRecovery({ ...fullRecoverySave(fresh.id, [fresh, replacement]), openDocumentIds: new Set([local.id, fresh.id]) });
  eq('1575 volgende volledige webcommit vervangt de bestaande en ruimt de afgehandelde generatie op',
    (await loadRecovery()).docs.map(({ id, ifc }) => [id, ifc]).sort(),
    [fresh, replacement].map(({ id, ifc }) => [id, ifc]).sort());
  await clearRecovery();
}

{
  const bytes = new Uint8Array(readFileSync(new URL('../fixtures/ifc-foreign/eigen-plus-model.ifc', import.meta.url)));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const model = { ...doc('1575-gedeeltelijk-model'), isDirty: false,
    ifcSource: { sha256, byteLength: bytes.byteLength, foreign: true as const } };
  const skipped = doc('1575-gedeeltelijk-overgeslagen');
  const healthy = doc('1575-gedeeltelijk-gezond');
  const copies = new Map([[model.id, { bytes, siteFileId: null, siteFileVersion: null }]]);
  const oldSid = session.get('ops-recovery-session')!;
  const oldManifestKey = oldSid + '::manifest';
  const records = idb.store('records');
  await saveRecovery({ ...fullRecoverySave(model.id, [model, skipped]), ifcSourceCopies: copies });
  const oldManifest = { ...records.get(oldManifestKey) as object, addedAt: Date.now() - 8 * 86400_000 };
  records.set(oldManifestKey, oldManifest);
  const unrelated = '1575-verlopen-vreemd';
  records.set(unrelated + '::manifest', { ...oldManifest, id: unrelated + '::manifest', sessionId: unrelated, documents: [] });
  const loaded = await loadRecovery();
  const accepted = loaded.docs.filter(document => document.id === model.id);
  eq('1575 gedeeltelijk: het aanvaarde document heeft de oorspronkelijke bronkopie',
    accepted[0]?.sourceCopyDocumentKey, oldSid + '::doc::' + model.id);
  await retainRestoredRecovery(accepted, 'partial');
  eq('1575 gedeeltelijk: de vorige generatie wordt vastgehouden', session.get('ops-recovery-session:held'), JSON.stringify([oldSid]));

  const replacementBytes = new Uint8Array(bytes.byteLength + 1);
  replacementBytes.set(bytes);
  replacementBytes[bytes.byteLength] = 10;
  const replacementSha = createHash('sha256').update(replacementBytes).digest('hex');
  const edited = { ...model, ifc: 'Vervangende planning met gewijzigde modelbron',
    ifcSource: { ...model.ifcSource, sha256: replacementSha, byteLength: replacementBytes.byteLength } };
  const replacementCopies = new Map([[model.id, { bytes: replacementBytes, siteFileId: null, siteFileVersion: null }]]);
  const replace = () => saveRecovery({ ...fullRecoverySave(healthy.id, [edited, healthy]), ifcSourceCopies: replacementCopies });
  let backupId: string | undefined;
  failSourceReference = true;
  try {
    eq('1575 gedeeltelijk: alleen de gewijzigde bronverwijzing vraagt een herpoging', [...(await replace()).retryCopies], [model.id]);
    const offered = (await loadRecovery()).docs;
    eq('1575 gedeeltelijk: gezond werk is al opgeslagen', offered.find(document => document.id === healthy.id)?.ifc, healthy.ifc);
    eq('1575 gedeeltelijk: de nieuwste planning heropent tijdens de schrijfweigering',
      offered.find(document => document.id === model.id)?.ifc, edited.ifc);
    const backup = offered.find(document => document.id !== model.id && document.ifcSource?.sha256 === sha256);
    backupId = backup?.id;
    eq('1575 gedeeltelijk: de vorige planning met model blijft apart beschikbaar', backup?.ifc, model.ifc);
    eq('1575 gedeeltelijk: de losgekoppelde kopie vraagt om opslaan', backup?.isDirty, true);
    const old = backup?.sourceCopyDocumentKey;
    eq('1575 gedeeltelijk: de oorspronkelijke bronbytes zijn opnieuw leesbaar',
      old && (await readRecoverySourceCopy(old, sha256))?.bytes.byteLength, bytes.byteLength);
    await replace();
    eq('1575 gedeeltelijk: een tweede weigering bewaart dezelfde oude kopie',
      (await loadRecovery()).docs.filter(document => document.ifcSource?.sha256 === sha256).map(document => document.id), [backupId]);
    eq('1575 gedeeltelijk: acht dagen oud uitstelmanifest blijft ongewijzigd', records.get(oldManifestKey), oldManifest);
    eq('1575 gedeeltelijk: alleen de niet-vastgehouden oude generatie verloopt', records.has(unrelated + '::manifest'), false);
  } finally { failSourceReference = false; }
  eq('1575 gedeeltelijk: de volgende vervangende bronverwijzing slaagt', [...(await replace()).retryCopies], []);
  const replaced = (await loadRecovery()).docs;
  eq('1575 gedeeltelijk: de aparte kopie verdwijnt na een geslaagde vervanging',
    replaced.some(document => document.id === backupId), false);
  eq('1575 gedeeltelijk: nieuwe planning wint na een geslaagde bronverwijzing',
    replaced.find(document => document.id === model.id)?.ifc, edited.ifc);
  const replacementKey = replaced.find(document => document.id === model.id)?.sourceCopyDocumentKey;
  eq('1575 gedeeltelijk: de vervangende momentopname verwijst naar de gewijzigde bron',
    replacementKey && (await readRecoverySourceCopy(replacementKey, replacementSha))?.bytes.byteLength, replacementBytes.byteLength);
  eq('1575 gedeeltelijk: het niet aanvaarde document blijft aangeboden',
    replaced.find(document => document.id === skipped.id)?.ifc, skipped.ifc);
  eq('1575 gedeeltelijk: opruimen blijft mogelijk na expliciet verwerpen', await clearRecovery().then(ids), []);
}

{
  const sid = session.get('ops-recovery-session')!;
  const stale = doc('1575-legacy-kalender'), healthy = doc('1575-legacy-gezond');
  const key = `${sid}::doc::${stale.id}`, manifestKey = `${sid}::manifest`;
  const records = idb.store('records');
  await saveRecovery(fullRecoverySave(healthy.id, [stale, healthy]));
  records.set(key, { ...records.get(key) as object, filePath: 'oude-kalender.ifc', isDirty: false });
  records.set(manifestKey, { id: manifestKey, kind: 'manifest', sessionId: sid, docIds: [stale.id, healthy.id],
    activeDocumentId: healthy.id, addedAt: Date.now() });
  await retainRestoredRecovery((await loadRecovery()).docs);
  failManifestWrite = true;
  try {
    eq('1575 oude docIds blijven beschikbaar na een geweigerde vervanging',
      await saveRecovery({ ...fullRecoverySave(healthy.id, [stale, healthy]), upserts: [] }).then(() => false, () => true), true);
  } finally { failManifestWrite = false; }
  const edited = { ...healthy, ifc: 'ISO-10303-21; /* gezond werk bijgewerkt */' };
  await saveRecovery({ ...fullRecoverySave(healthy.id, [edited]), openDocumentIds: new Set([stale.id, healthy.id]) });
  eq('1575 een overgeslagen docIds-kalender behoudt haar oude metadata naast gezond nieuw werk',
    (await loadRecovery()).docs.map(({ id, ifc, filePath, isDirty }) => [id, ifc, filePath, isDirty]),
    [[edited.id, edited.ifc, null, true], [stale.id, stale.ifc, 'oude-kalender.ifc', false]]);
  await clearRecovery();
}

for (const failingKey of ['ops-recovery-session:held', 'ops-recovery-session']) {
  await saveRecovery(fullRecoverySave('A', [doc('A')]));
  const before = [...idb.store('records')];
  const pointers = [...session];
  let holdRejected = false;
  let saveRejected = false;
  blockedSessionWrite = failingKey;
  try {
    try { await holdRecoveryForLater(); } catch { holdRejected = true; }
    try { await saveRecovery(fullRecoverySave('B', [doc('B')])); } catch { saveRejected = true; }
    eq(`1997 ${failingKey}: uitstellen meldt de schrijffout`, holdRejected, true);
    eq(`1997 ${failingKey}: uitstellen bewaart beide sessieverwijzingen`, [...session], pointers);
    eq(`1997 ${failingKey}: een nieuwe herstelronde blijft geblokkeerd`, saveRejected, true);
    eq(`1997 ${failingKey}: herstelrecords blijven intact`, [...idb.store('records')], before);
    eq(`1997 ${failingKey}: het oude document blijft aangeboden`, await ids(), ['A']);
  } finally { blockedSessionWrite = null; }
  await holdRecoveryForLater();
  await saveRecovery(fullRecoverySave('B', [doc('B')]));
  eq(`1997 ${failingKey}: na geslaagd uitstellen komen beide documenten terug`, await ids(), ['A', 'B']);
  await clearRecovery();
}

{
  const a = doc('A');
  const newer = { ...a, ifc: 'ISO-10303-21; /* nieuwe versie van A */' };
  await saveRecovery(fullRecoverySave('A', [a, doc('Oud document')]));
  await holdRecoveryForLater();
  await saveRecovery(fullRecoverySave('Nieuw document', [newer, doc('Nieuw document')]));
  await holdRecoveryForLater();
  const recovered = await loadRecovery();
  eq('1998: de nieuwere versie wint en unieke oudere documenten blijven beschikbaar',
    recovered.docs.map(d => [d.id, d.ifc]).sort(),
    [newer, doc('Nieuw document'), doc('Oud document')].map(d => [d.id, d.ifc]));
  eq('1998: zonder eigen generatie komt het actieve document uit de nieuwste vastgehouden generatie',
    recovered.activeDocumentId, 'Nieuw document');
  await clearRecovery();
}

// ── Versiecontract (knownbug 96), echte opslaggrens met bestaande dubbels ────────────────────
const rejectsManifest = async (label: string, action: () => Promise<unknown>) => {
  let refused = false;
  try { await action(); } catch (error) { refused = error instanceof RecoveryManifestError; }
  eq(label + ': expliciete manifestweigering', refused, true);
};
const webBytes = () => JSON.stringify(['records', 'xer-archives'].map(name =>
  [name, [...idb.store(name)].sort(([a], [b]) => a.localeCompare(b))]),
  (_key, value: unknown) => {
    // Alleen observeren: ook het verschil tussen een hole en een aanwezige undefined/null bewaren.
    if (Array.isArray(value) && Object.keys(value).length < value.length) {
      return { type: 'sparse-array', length: value.length, entries: Object.entries(value) };
    }
    return value === undefined ? { type: 'undefined' }
      : typeof value === 'number' && !Number.isFinite(value) ? { type: 'number', value: String(value) } : value;
  });
const webSid = session.get('ops-recovery-session')!;
const webDoc = { ...doc('oud'), filePath: 'oud.ifc', isDirty: false };
const webRecord = { id: webSid + '::doc::oud', kind: 'doc', sessionId: webSid,
  docId: 'oud', ifc: webDoc.ifc, filePath: webDoc.filePath, isDirty: false, addedAt: 1 };
const webManifest = { id: webSid + '::manifest', kind: 'manifest', sessionId: webSid,
  version: 5, activeDocumentId: 'oud', addedAt: 1,
  documents: [{ id: 'oud', ifc: webRecord.id, filePath: 'oud.ifc', isDirty: false,
    datesAsRecorded: true, siteFileId: 'site-oud', siteFileVersion: 'basis-oud' }] };
{
  const records = idb.store('records');
  const archives = idb.store('xer-archives');
  const addedAt = Date.now() - 8 * 86400_000;
  const seedOldGeneration = (sid: string, marker: number) => {
    const bytes = Uint8Array.of(marker);
    const archive = { id: createHash('sha256').update(bytes).digest('hex'), bytes, addedAt };
    const snapshot = { ...webRecord, id: sid + '::doc::oud', sessionId: sid, ifc: doc(sid).ifc, addedAt };
    const manifest = { ...webManifest, id: sid + '::manifest', sessionId: sid, addedAt,
      documents: [{ ...webManifest.documents[0]!, ifc: snapshot.id, xerArchive: archive.id }] };
    records.set(snapshot.id, structuredClone(snapshot));
    records.set(manifest.id, structuredClone(manifest));
    archives.set(archive.id, structuredClone(archive));
    return { archive, snapshot, manifest };
  };
  const readGeneration = ({ archive, snapshot, manifest }: ReturnType<typeof seedOldGeneration>) =>
    [archives.get(archive.id), records.get(snapshot.id), records.get(manifest.id)];
  const heldByOtherTab = seedOldGeneration('1575-actief-vastgehouden-door-ander-tabblad', 13);
  const abandoned = seedOldGeneration('1575-verlaten-door-ander-tabblad', 27);
  const heldLock = 'ops-recovery-session:' + heldByOtherTab.manifest.sessionId;
  const current = doc('1575-opgeslagen-in-huidig-tabblad');
  await navigator.locks.request(heldLock, { mode: 'exclusive', ifAvailable: true }, async lock => {
    if (!lock) throw new Error('Het andere tabblad moet zijn uitgestelde generatie kunnen claimen.');
    await saveRecovery(fullRecoverySave(current.id, [current]));
    eq('1575 verlopen generatie met actieve lock van ander tabblad behoudt archief, snapshot en manifest',
      readGeneration(heldByOtherTab), [heldByOtherTab.archive, heldByOtherTab.snapshot, heldByOtherTab.manifest]);
    eq('1575 verlopen generatie zonder actieve lock laat archief, snapshot en manifest opruimen',
      readGeneration(abandoned), [undefined, undefined, undefined]);
    eq('1575 het eigen tabblad bewaart zijn nieuwe werk en biedt andermans snapshot niet aan',
      (await loadRecovery()).docs.map(({ id, ifc }) => [id, ifc]), [[current.id, current.ifc]]);
  });
  await saveRecovery(fullRecoverySave(current.id, [current]));
  eq('1575 na het vrijgeven van de lock verloopt ook het voorheen vastgehouden archief, snapshot en manifest',
    readGeneration(heldByOtherTab), [undefined, undefined, undefined]);
  await clearRecovery();
}

for (const version of [1, 2, 3, 4, 5]) {
  idb.store('records').set(webRecord.id, webRecord);
  idb.store('records').set(webManifest.id, { ...webManifest, version });
  const loaded = await loadRecovery();
  eq('web v' + version + ': bytes en metadata blijven behouden', loaded.docs.map(d =>
    [d.ifc, d.filePath, d.isDirty, d.datesAsRecorded, d.siteFileId, d.siteFileVersion]),
  [[webDoc.ifc, 'oud.ifc', false, true, 'site-oud', 'basis-oud']]);
  await saveRecovery(fullRecoverySave('oud', [webDoc]));
  eq('web v' + version + ': volgende commit gebruikt actueel contract',
    (idb.store('records').get(webManifest.id) as { version: number }).version, 5);
  idb.store('records').set(webManifest.id, { ...webManifest, version, documents: [] });
  eq('web v' + version + ': geldig leeg manifest blijft leesbaar', (await loadRecovery()).docs, []);
  await clearRecovery();
}
// Historische webvorm b1c174f4e: géén version, docIds en metadata in doc-record.
idb.store('records').set(webRecord.id, webRecord);
idb.store('records').set(webManifest.id, { id: webManifest.id, kind: 'manifest', sessionId: webSid,
  activeDocumentId: 'oud', docIds: ['oud'], addedAt: 1 });
eq('versieloos webmanifest: bestaand pad, bewaarde dirty-vlag en geen verzonnen datumstand/site-doel',
  (await loadRecovery()).docs.map(d => [d.id, d.filePath, d.isDirty, d.datesAsRecorded, d.siteFileId ?? null]),
  [['oud', 'oud.ifc', false, false, null]]);
await clearRecovery();

// Knownbug 201: oude docIds-generaties bewaren de vlag in het documentrecord.
for (const version of [null, 1, 2]) {
  for (const dirty of [false, true, undefined]) {
    const record: Omit<typeof webRecord, 'isDirty'> & { isDirty?: boolean } = { ...webRecord, isDirty: dirty };
    if (dirty === undefined) delete record.isDirty;
    idb.store('records').set(record.id, record);
    idb.store('records').set(webManifest.id, { id: webManifest.id, kind: 'manifest', sessionId: webSid,
      ...(version === null ? {} : { version }), activeDocumentId: 'oud', docIds: ['oud'], addedAt: 1 });
    const before = webBytes();
    eq(`docIds v${version} dirty=${dirty}: opgeslagen vlag of veilige ontbrekend-terugval`,
      (await loadRecovery()).docs.map(d => d.isDirty), [dirty ?? true]);
    eq(`docIds v${version} dirty=${dirty}: lezen verandert de generatie niet`, webBytes(), before);
    await clearRecovery();
  }
}
// Knownbug 330: ook een documents-manifest kan de optionele dirty-metadata missen.
// Lees dan de bewaarde recordvlag; alleen als beide ontbreken is de veilige terugval true.
for (const version of [1, 2, 3, 4, 5]) {
  for (const dirty of [false, true, undefined]) {
    const record: Omit<typeof webRecord, 'isDirty'> & { isDirty?: boolean } = { ...webRecord };
    if (dirty === undefined) delete record.isDirty;
    else record.isDirty = dirty;
    const metadata: Omit<typeof webManifest.documents[number], 'isDirty'> & { isDirty?: boolean } = {
      ...webManifest.documents[0],
    };
    delete metadata.isDirty;
    idb.store('records').set(record.id, record);
    idb.store('records').set(webManifest.id, { ...webManifest, version, documents: [metadata] });
    const before = webBytes();
    eq(`documents v${version} zonder dirty, record=${dirty}: record of veilige terugval`,
      (await loadRecovery()).docs.map(d => d.isDirty), [dirty ?? true]);
    eq(`documents v${version} zonder dirty: lezen verandert geen herstelbytes`, webBytes(), before);
    await clearRecovery();
  }
}
// Moderne metadata is gezaghebbend, ook wanneer het oude record juist het omgekeerde zegt.
for (const dirty of [false, true]) {
  idb.store('records').set(webRecord.id, { ...webRecord, isDirty: !dirty });
  idb.store('records').set(webManifest.id, { ...webManifest,
    documents: webManifest.documents.map(d => ({ ...d, isDirty: dirty })) });
  eq(`v5 manifest dirty=${dirty}: manifest wint van oud record`, (await loadRecovery()).docs.map(d => d.isDirty), [dirty]);
  await clearRecovery();
}

for (const version of [null, 1, 2]) {
  idb.store('records').set(webManifest.id, { id: webManifest.id, kind: 'manifest', sessionId: webSid,
    ...(version === null ? {} : { version }), activeDocumentId: null, docIds: [], addedAt: 1 });
  eq('historisch web ' + version + ': geldige lege docIds blijven leesbaar', (await loadRecovery()).docs, []);
  await clearRecovery();
}

// R3-bronrepro (niet lokaal uitgevoerd): één echte hole naast een geldige documentidentiteit.
// structuredClone bewaart de ontbrekende positie; geen JSON-rondgang van de opgeslagen fixture.
const sparseDocuments = structuredClone(webManifest.documents);
sparseDocuments.length++;
const sparseDocIds = ['oud'];
sparseDocIds.length++;
eq('sparse documents-fixture heeft één afwezige positie na structured clone',
  [structuredClone(sparseDocuments).length, Object.keys(structuredClone(sparseDocuments))], [2, ['0']]);
eq('sparse docIds-fixture heeft één afwezige positie na structured clone',
  [structuredClone(sparseDocIds).length, Object.keys(structuredClone(sparseDocIds))], [2, ['0']]);

// Elke geweigerde vorm blijft ook zonder voorafgaande read beschermd tegen schrijven/wissen/rotatie.
const invalidWebManifests = [
  ...[6, 999, 0, -1, 1.5, NaN, Infinity, '5', null, true, undefined].map(version => ({ ...webManifest, version })),
  { ...webManifest, documents: sparseDocuments },
  { ...webManifest, documents: new Array<unknown>(1) }, // ook een uitsluitend ontbrekende positie is ongeldig
  ...[null, 1, 2].flatMap(version => [sparseDocIds, new Array<unknown>(1)].map(docIds => ({
    id: webManifest.id, kind: 'manifest', sessionId: webSid,
    ...(version === null ? {} : { version }), activeDocumentId: 'oud', docIds, addedAt: 1,
  }))),
  { ...webManifest, documents: {} },
  { ...webManifest, documents: [null] },
  { ...webManifest, documents: [{ id: 'oud' }] },
  { ...webManifest, kind: 'doc' }, // canonieke sleutel, maar ontbreekt in de kind=manifest-index
  { ...webManifest, documents: [webManifest.documents[0], { ...webManifest.documents[0], ifc: webSid + '::doc::andere' }] },
  ...[null, 1, 2].map(version => ({ id: webManifest.id, kind: 'manifest', sessionId: webSid,
    ...(version === null ? {} : { version }), activeDocumentId: 'oud', docIds: ['oud', 'oud'], addedAt: 1 })),
];
for (const [index, manifest] of invalidWebManifests.entries()) {
  idb.store('records').set(webRecord.id, structuredClone(webRecord));
  idb.store('records').set(webManifest.id, structuredClone(manifest));
  idb.store('xer-archives').set('onbekende-blob', { id: 'onbekende-blob', bytes: new Uint8Array([0, 255, 42]) });
  const before = webBytes();
  const sessionBefore = [...session];
  const input = fullRecoverySave('nieuw', [doc('nieuw')]);
  const sourceBefore = JSON.stringify(input);
  for (const [name, action] of [
    ['save vóór read', () => saveRecovery(input)],
    ['load', () => loadRecovery()],
    ['save na geweigerde read', () => saveRecovery(input)],
    ['clear', () => clearRecovery()],
    ['hold', () => holdRecoveryForLater()],
  ] as const) {
    await rejectsManifest('web ' + index + ' ' + name, action);
    eq('web ' + index + ' ' + name + ': alle records/archiefbytes intact', webBytes(), before);
    eq('web ' + index + ' ' + name + ': geen sessierotatie', [...session], sessionBefore);
    eq('web ' + index + ' ' + name + ': broninhoud intact', JSON.stringify(input), sourceBefore);
  }
  idb.store('records').clear();
  idb.store('xer-archives').clear();
}

// R1: iedere kind=manifest is kandidaat, ongeacht sleutel en aanwezigheid/volgorde van de canonieke.
// Deze bronrepro's zijn hier regressies voor CI; lokaal zijn ze niet uitgevoerd.
for (const suffix of ['::aaa-manifest-v6', '::zzz-manifest-v6', '::doc::metadata', '']) {
  for (const order of ['alleen-afwijkend', 'canoniek-eerst', 'afwijkend-eerst']) {
    const alias = { ...webManifest, id: webSid + suffix, version: 99 };
    const candidates = order === 'alleen-afwijkend' ? [alias]
      : order === 'canoniek-eerst' ? [webManifest, alias] : [alias, webManifest];
    for (const candidate of candidates) idb.store('records').set(candidate.id, structuredClone(candidate));
    idb.store('records').set(webRecord.id, structuredClone(webRecord));
    idb.store('xer-archives').set('andere-vorm-blob', { id: 'andere-vorm-blob', bytes: new Uint8Array([0, 255, 91]) });
    const before = webBytes();
    const sessionBefore = [...session];
    for (const [name, action] of [
      ['save vóór read', () => saveRecovery(fullRecoverySave('nieuw', [doc('nieuw')]))],
      ['load', () => loadRecovery()], ['save na read', () => saveRecovery(fullRecoverySave('nieuw', [doc('nieuw')]))],
      ['clear', () => clearRecovery()], ['hold', () => holdRecoveryForLater()],
    ] as const) {
      const label = 'web kandidaat ' + suffix + ' ' + order + ' ' + name;
      await rejectsManifest(label, action);
      eq(label + ': manifesten/documenten/blobs behouden', webBytes(), before);
      eq(label + ': geen rotatie of wijziging van held-lijst', [...session], sessionBefore);
    }
    idb.store('records').clear(); idb.store('xer-archives').clear();
  }
}
// Ook de sleutel kan een EIGEN write raken terwijl de declaratie een andere sessie noemt.
idb.store('records').set(webSid + '::doc::nieuw', { ...webManifest, id: webSid + '::doc::nieuw', sessionId: 'andere-sessie', version: 99 });
const crossSessionBefore = webBytes();
await rejectsManifest('afwijkende manifestdeclaratie onder te overschrijven eigen docsleutel',
  () => saveRecovery(fullRecoverySave('nieuw', [doc('nieuw')])));
eq('afwijkende declaratie: geen overschrijving', webBytes(), crossSessionBefore);
idb.store('records').clear();

// Een mislukte kandidaatinventarisatie geeft uitstellen geen recht op rotatie.
idb.store('records').set(webManifest.id, structuredClone(webManifest));
idb.store('records').set(webRecord.id, structuredClone(webRecord));
const unreadableWebBefore = webBytes();
const unreadableSessionBefore = [...session];
const holdStatusChanges: ReturnType<typeof recoveryPauseReason>[] = [];
const unsubscribeHoldStatus = subscribeToRecoveryPause(() => { holdStatusChanges.push(recoveryPauseReason()); });
failRecordRead = true;
const holdReadError = await holdRecoveryForLater().catch((error: unknown) => error).finally(() => { failRecordRead = false; });
eq('uitstellen na IDB-leesfout meldt dat handmatig opslaan nodig is', holdReadError instanceof RecoveryHoldError, true);
const blockedWrite = await saveRecovery(fullRecoverySave('nieuw', [doc('nieuw')])).catch((error: unknown) => error);
eq('uitstellen na IDB-leesfout blokkeert zelfs de volgende gezonde herstelronde', blockedWrite === holdReadError, true);
eq('uitstellen na IDB-leesfout bewaart herstelbytes', webBytes(), unreadableWebBefore);
eq('uitstellen na IDB-leesfout roteert niet', [...session], unreadableSessionBefore);
eq('herstelstatus blijft op uitstelweigering staan', recoveryPauseReason(), 'hold');
await clearRecovery();
eq('expliciet verwerpen maakt de herstelstatus weer beschikbaar', recoveryPauseReason(), null);
eq('de status verandert alleen bij weigering en hervatting', holdStatusChanges, ['hold', null]);
unsubscribeHoldStatus();

// Vreemde kandidaten: bescherm zowel hun fysieke sleutel als gedeclareerde/key-sessie en alle blobs.
for (const aliasId of ['vreemd::manifest-v6', 'vreemd::doc::metadata', 'opaque-v6', 'andere-prefix::metadata']) {
  for (const version of [5, 99]) {
    const canonical = { ...webManifest, id: 'vreemd::manifest', sessionId: 'vreemd' };
    const alias = { ...canonical, id: aliasId, version };
    const foreignDoc = { ...webRecord, id: 'vreemd::doc::oud', sessionId: 'vreemd' };
    for (const record of [canonical, alias, foreignDoc,
      ...(aliasId.startsWith('andere-prefix::')
        ? [{ ...webRecord, id: 'andere-prefix::doc::oud', sessionId: 'andere-prefix' }] : [])]) {
      idb.store('records').set(record.id, structuredClone(record));
    }
    idb.store('xer-archives').set('vorm-onbekende-blob', { id: 'vorm-onbekende-blob', bytes: new Uint8Array([2, 0, 255]) });
    const before = webBytes();
    await saveRecovery(fullRecoverySave('eigen', [doc('eigen')]));
    eq('vreemde afwijkende kandidaat laat eigen ondersteunde read toe', await ids(), ['eigen']);
    await clearRecovery();
    eq('vreemde ' + aliasId + ' v' + version + ': save/GC/clear bewaren alle vreemde bytes', webBytes(), before);
    idb.store('records').clear(); idb.store('xer-archives').clear();
  }
}

// Een onbekende VREEMDE sessie mag niet door zeven-dagen-GC of gedeelde blob-GC verdwijnen.
const futureSid = 'vreemde-toekomst';
const futureManifest = { ...webManifest, id: futureSid + '::manifest', sessionId: futureSid, version: 99 };
const futureDoc = { ...webRecord, id: futureSid + '::doc::oud', sessionId: futureSid };
idb.store('records').set(futureManifest.id, structuredClone(futureManifest));
idb.store('records').set(futureDoc.id, structuredClone(futureDoc));
idb.store('xer-archives').set('toekomstige-blob', { id: 'toekomstige-blob', bytes: new Uint8Array([12, 0, 255]) });
await saveRecovery(fullRecoverySave('eigen', [doc('eigen')]));
eq('onbekend vreemd manifest blokkeert eigen ondersteunde herstelset niet', await ids(), ['eigen']);
eq('onbekend vreemd manifest blijft na verlopen ouderdom bytegelijk', idb.store('records').get(futureManifest.id), futureManifest);
eq('onbekend vreemd document blijft na verlopen ouderdom bytegelijk', idb.store('records').get(futureDoc.id), futureDoc);
await clearRecovery();
eq('eigen clear bewaart onbekende vreemde records en alle gedeelde blobs',
  [idb.store('records').size, idb.store('xer-archives').size], [2, 1]);

// Ook een vastgehouden onbekende generatie mag niet via de verse sessie worden omzeild.
idb.store('records').clear(); idb.store('xer-archives').clear();
await saveRecovery(fullRecoverySave('oud', [webDoc]));
await holdRecoveryForLater();
const heldId = webSid + '::manifest';
const heldManifest = idb.store('records').get(heldId) as object;
idb.store('records').set(heldId, { ...heldManifest, version: 99 });
const heldBefore = webBytes();
for (const [name, action] of [
  ['load', () => loadRecovery()], ['save', () => saveRecovery(fullRecoverySave('nieuw', [doc('nieuw')]))],
  ['hold', () => holdRecoveryForLater()], ['clear', () => clearRecovery()],
] as const) {
  await rejectsManifest('web vastgehouden ' + name, action);
  eq('web vastgehouden ' + name + ': alle bytes intact', webBytes(), heldBefore);
}
idb.store('records').set(heldId, heldManifest);
for (const aliasFirst of [true, false]) {
  idb.store('records').clear();
  const alias = { ...heldManifest, id: webSid + '::manifest-v6', kind: 'manifest', sessionId: webSid, version: 99 };
  const canonical = { id: heldId, ...heldManifest };
  for (const candidate of aliasFirst ? [alias, canonical] : [canonical, alias]) {
    idb.store('records').set(candidate.id, candidate);
  }
  idb.store('records').set(webRecord.id, structuredClone(webRecord));
  const before = webBytes();
  const sessionBefore = [...session];
  for (const [name, action] of [
    ['load', () => loadRecovery()], ['save', () => saveRecovery(fullRecoverySave('nieuw', [doc('nieuw')]))],
    ['clear', () => clearRecovery()], ['hold', () => holdRecoveryForLater()],
  ] as const) {
    await rejectsManifest('vastgehouden kandidaat ' + aliasFirst + ' ' + name, action);
    eq('vastgehouden kandidaat: alle bytes intact', webBytes(), before);
    eq('vastgehouden kandidaat: geen rotatie', [...session], sessionBefore);
  }
}
idb.store('records').clear();
idb.store('records').set(heldId, heldManifest);
await clearRecovery();

if (uuidDescriptor) Object.defineProperty(crypto, 'randomUUID', uuidDescriptor);
else Reflect.deleteProperty(crypto, 'randomUUID');
Object.defineProperty(Math, 'random', randomDescriptor);
if (valuesDescriptor) Object.defineProperty(crypto, 'getRandomValues', valuesDescriptor);
else Reflect.deleteProperty(crypto, 'getRandomValues');
if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
else Reflect.deleteProperty(globalThis, 'navigator');

// ── Desktop (Tauri): gedeeltelijk herstel houdt de onleesbare snapshot vast (knownbug 37) ──────
// De echte `saveTauri`/`loadTauri`/`holdTauri` tegen een nep-`invoke` met een map als schijf.
// Nagebootst wordt wat `useRecoveryRestore` doet: laden, het leesbare document herstellen, het
// onleesbare niet, `holdRecoveryForLater()`, en daarna gewone auto-saverondes met alleen het
// herstelde document open.
const DIR = '/appdata';
const disk = new Map<string, Uint8Array>();
let failManifestCommit = false;
let failDirectoryScan = false;
const deniedRemovals = new Set<string>();
const unreadableSnapshots = new Set<string>();
let failSnapshotStat = false;
const enc = new TextEncoder();
const dec = new TextDecoder();
type TauriArgs = { path: string; paths: string[]; oldPath: string; newPath: string };
(globalThis as unknown as { window: unknown }).window = { __TAURI_INTERNALS__: {
  invoke: async (cmd: string, args: TauriArgs & Uint8Array, options?: { headers?: { path?: string } }) => {
    const need = (p: string) => { const b = disk.get(p); if (!b) throw new Error(`No such file: ${p}`); return b; };
    switch (cmd) {
      case 'plugin:path|resolve_directory': return DIR;
      case 'plugin:path|join': return args.paths.join('/');
      case 'plugin:fs|mkdir': return null;
      case 'plugin:fs|exists': return disk.has(args.path);
      case 'plugin:fs|read_dir':
        if (failDirectoryScan) throw new Error('Gesimuleerde mislukte mapscan');
        return [...disk.keys()].map((p) => ({ name: p.slice(DIR.length + 1) }));
      case 'plugin:fs|read_text_file': case 'plugin:fs|read_file':
        if (unreadableSnapshots.has(args.path)) throw new Error('Snapshot tijdelijk onleesbaar');
        return need(args.path);
      case 'plugin:fs|stat':
        need(args.path);
        if (failSnapshotStat) throw new Error('Stat niet beschikbaar');
        return { mtime: 0, atime: null, birthtime: null };
      case 'plugin:fs|write_text_file': case 'plugin:fs|write_file':
        disk.set(decodeURIComponent(options!.headers!.path!), new Uint8Array(args)); return null;
      case 'plugin:fs|rename':
        if (failManifestCommit && args.newPath === DIR + '/' + ownRecoveryNames.manifest) {
          throw new Error('Gesimuleerde mislukte manifestcommit');
        }
        disk.set(args.newPath, need(args.oldPath)); disk.delete(args.oldPath); return null;
      case 'plugin:fs|remove':
        if (deniedRemovals.has(args.path)) throw new Error('Gesimuleerde geweigerde verwijdering');
        if (!disk.delete(args.path)) throw new Error(`failed to get metadata of path: ${args.path} with error: No such file (os error 2)`);
        return null;
      default: throw new Error(`nep-Tauri kent ${cmd} niet`);
    }
  },
} };

const N = ownRecoveryNames;
const BROKEN = 'BROKEN_RECOVERY_FIXTURE';
const put = (name: string, text: string) => { disk.set(`${DIR}/${name}`, enc.encode(text)); };
const bytesOf = (name: string) => { const b = disk.get(`${DIR}/${name}`); return b ? dec.decode(b) : null; };
const manifestRefs = () => (JSON.parse(bytesOf(N.manifest) ?? '{"documents":[]}') as RecoveryManifest)
  .documents.map((d) => `${d.id}=${d.ifc}`).sort();
const offered = async () => (await loadRecovery()).docs.map((d) => `${d.id}:${d.ifc}`).sort();
const restored = (ifc: string) => ({ ...doc('doc-a'), ifc });
/** Na elke ronde: bytes, manifestverwijzing en aanbod van het onleesbare document doc-b. */
const expectHeld = async (label: string, brokenName: string) => {
  eq(`${label}: bytes van doc-b staan nog op schijf`, bytesOf(brokenName), BROKEN);
  eq(`${label}: manifest verwijst nog naar doc-b`, manifestRefs().includes(`doc-b=${brokenName}`), true);
  eq(`${label}: loadRecovery biedt doc-b nog aan`, (await offered()).includes(`doc-b:${BROKEN}`), true);
};

// 1. v1-manifest zonder ownerId (legacy). Zonder vasthouden ruimde de eerste ronde doc-b op.
{
  put(N.manifest, JSON.stringify({ version: 1, activeDocumentId: 'doc-a', documents: [
    { id: 'doc-a', ifc: N.ifcName('doc-a'), filePath: null, isDirty: true },
    { id: 'doc-b', ifc: N.ifcName('doc-b'), filePath: null, isDirty: true },
  ] }));
  put(N.ifcName('doc-a'), 'ISO-10303-21; /* A0 */');
  put(N.ifcName('doc-b'), BROKEN);
  eq('tauri v1: voorwaarde, beide worden aangeboden', (await offered()).map((s) => s.split(':')[0]), ['doc-a', 'doc-b']);
  await holdRecoveryForLater();
  await saveRecovery(fullRecoverySave('doc-a', [restored('ISO-10303-21; /* A1 */')]));
  await expectHeld('tauri v1 ronde 1', N.ifcName('doc-b'));
  await saveRecovery(fullRecoverySave('doc-a', [restored('ISO-10303-21; /* A2 */')]));
  await expectHeld('tauri v1 ronde 2', N.ifcName('doc-b'));
  eq('tauri v1: zonder bevestigde herstel-ids blijft oude doc-a beschermd', bytesOf(N.ifcName('doc-a')), 'ISO-10303-21; /* A0 */');
  // Schone afsluiting haalt alleen de eigen snapshots weg; doc-b blijft voor de volgende start.
  await clearOwnRecovery();
  eq('tauri v1: na schone afsluiting alleen doc-b', (await offered()), [`doc-b:${BROKEN}`]);
  // Verwerpen blijft de uitweg: alles van deze base weg.
  await clearRecovery();
  eq('tauri v1: verwerpen wist alles', [...disk.keys()].filter((p) => N.isOwnFile(p.slice(DIR.length + 1))), []);
}

// 2. Huidig manifest van een vorige start (`foreign`). De eerste ronde droeg doc-b al mee; de
//    tweede ronde (manifest nu van ons) liet de verwijzing vallen en hield weesbytes over.
{
  const brokenName = N.generationIfcName('doc-b', 'g0');
  put(N.manifest, JSON.stringify({
    version: RECOVERY_MANIFEST_VERSION, activeDocumentId: 'doc-a', ownerId: 'vorige-start', heartbeatAt: 1,
    documents: [
      { id: 'doc-a', ifc: N.generationIfcName('doc-a', 'g0'), filePath: null, isDirty: true, datesAsRecorded: false },
      { id: 'doc-b', ifc: brokenName, filePath: null, isDirty: true, datesAsRecorded: false },
    ],
  }));
  put(N.generationIfcName('doc-a', 'g0'), 'ISO-10303-21; /* A0 */');
  put(brokenName, BROKEN);
  eq('tauri v5: voorwaarde, beide worden aangeboden', (await offered()).map((s) => s.split(':')[0]), ['doc-a', 'doc-b']);
  await holdRecoveryForLater();
  await saveRecovery(fullRecoverySave('doc-a', [restored('ISO-10303-21; /* A1 */')]));
  await expectHeld('tauri v5 ronde 1', brokenName);
  await saveRecovery(fullRecoverySave('doc-a', [restored('ISO-10303-21; /* A2 */')]));
  await expectHeld('tauri v5 ronde 2', brokenName);
  // Ronde 3 zonder nieuwe inhoud (alleen metadata): doc-a houdt zijn generatie, doc-b gaat mee.
  await saveRecovery({
    activeDocumentId: 'doc-a',
    documents: [{ id: 'doc-a', filePath: null, isDirty: false, datesAsRecorded: false }],
    upserts: [],
  });
  await expectHeld('tauri v5 ronde 3', brokenName);
  await clearRecovery();
}
// 3. Geslaagd gedeeltelijk herstel: alleen de bevestigde gezonde generatie mag verdwijnen,
//    en pas ná de nieuwe manifestcommit. De onleesbare kopie blijft ook na 250 rondes aangeboden.
for (const legacy of [true, false]) {
  const label = legacy ? 'v1' : 'v5';
  const healthyName = legacy ? N.ifcName('doc-a') : N.generationIfcName('doc-a', 'herstel');
  const brokenName = legacy ? N.ifcName('doc-b') : N.generationIfcName('doc-b', 'herstel');
  const healthy = 'ISO-10303-21; /* herstelde oude A */';
  put(N.manifest, JSON.stringify({
    version: legacy ? 1 : RECOVERY_MANIFEST_VERSION,
    ...(legacy ? {} : { ownerId: 'vorige-start', heartbeatAt: 1 }),
    activeDocumentId: 'doc-a',
    documents: [
      { id: 'doc-a', ifc: healthyName, filePath: null, isDirty: true, datesAsRecorded: false },
      { id: 'doc-b', ifc: brokenName, filePath: null, isDirty: true, datesAsRecorded: false },
    ],
  }));
  put(healthyName, healthy);
  put(brokenName, BROKEN);
  await holdRecoveryForLater(['doc-a']);
  eq(label + ': vasthouden verwijdert nog niets', bytesOf(healthyName), healthy);
  const oldManifest = bytesOf(N.manifest);
  failManifestCommit = true;
  let rejected = false;
  try { await saveRecovery(fullRecoverySave('doc-a', [restored('ISO-10303-21; /* poging */')])); }
  catch { rejected = true; }
  finally { failManifestCommit = false; }
  eq(label + ': de gesimuleerde commitfout bereikt de aanroeper', rejected, true);
  eq(label + ': oude manifest blijft intact bij commitfout', bytesOf(N.manifest), oldManifest);
  eq(label + ': gezonde oude snapshot blijft intact bij commitfout', bytesOf(healthyName), healthy);
  await expectHeld(label + ' mislukte commit', brokenName);
  for (let round = 0; round < 250; round++) {
    await saveRecovery(fullRecoverySave('doc-a', [restored('ISO-10303-21; /* ronde ' + round + ' */')]));
    eq(label + ': vervangen gezonde snapshot weg in ronde ' + round, bytesOf(healthyName), null);
    await expectHeld(label + ' ronde ' + round, brokenName);
  }
  eq(label + ': alleen actuele gezonde en beschermde onleesbare snapshot staan op schijf',
    [...disk.keys()].filter(path => N.snapshotDocId(path.slice(DIR.length + 1)) !== null).length, 2);
  await clearOwnRecovery();
  eq(label + ': na schone afsluiting geen gezonde weesbytes',
    [...disk.keys()].filter(path => N.snapshotDocId(path.slice(DIR.length + 1)) !== null),
    [DIR + '/' + brokenName]);
  await expectHeld(label + ' schone afsluiting', brokenName);
  await clearRecovery();
}
// Knownbug 202: een echte I/O-fout is iets anders dan leesbare maar onparseerbare IFC.
// Zowel gemengd als volledig onleesbaar moet een keuze opleveren en de manifestregels behouden.
for (const version of [1, RECOVERY_MANIFEST_VERSION]) {
  for (const allUnreadable of [false, true]) {
    const a = version === 1 ? N.ifcName('io-a') : N.generationIfcName('io-a', 'oud');
    const b = version === 1 ? N.ifcName('io-b') : N.generationIfcName('io-b', 'oud');
    put(a, 'A origineel'); put(b, 'B enige kopie');
    put(N.manifest, JSON.stringify({ version, activeDocumentId: 'io-a', documents: [
      { id: 'io-a', ifc: a, filePath: null, isDirty: true },
      { id: 'io-b', ifc: b, filePath: null, isDirty: true },
    ] }));
    unreadableSnapshots.add(`${DIR}/${b}`);
    if (allUnreadable) unreadableSnapshots.add(`${DIR}/${a}`);
    const loaded = await loadRecovery();
    const label = `I/O v${version}, alles onleesbaar=${allUnreadable}`;
    eq(label + ': leesbare documenten', loaded.docs.map(d => d.id), allUnreadable ? [] : ['io-a']);
    eq(label + ': I/O-uitval wordt expliciet doorgegeven', loaded.readFailures?.map(f => f.id),
      allUnreadable ? ['io-a', 'io-b'] : ['io-b']);
    eq(label + ': reden blijft beschikbaar', loaded.readFailures?.every(f => f.detail.includes('tijdelijk onleesbaar')), true);
    // Dezelfde keuze als de hook: een onvolledige set wordt vastgehouden, niet gewist.
    if (loaded.readFailures?.length) await holdRecoveryForLater(loaded.docs.map(d => d.id));
    else await clearRecovery();
    for (let round = 1; round <= 2; round++) {
      await saveRecovery(fullRecoverySave('io-a', [{ ...doc('io-a'), ifc: 'A nieuw ' + round }]));
      eq(label + `: ronde ${round} bewaart bytes B`, bytesOf(b), 'B enige kopie');
      eq(label + `: ronde ${round} bewaart verwijzing B`, manifestRefs().includes(`io-b=${b}`), true);
    }
    await clearOwnRecovery();
    eq(label + ': afsluiten bewaart B', bytesOf(b), 'B enige kopie');
    unreadableSnapshots.clear();
    eq(label + ': na herstel I/O opnieuw aangeboden', (await loadRecovery()).docs.some(d => d.id === 'io-b' && d.ifc === 'B enige kopie'), true);
    await clearRecovery();
    eq(label + ': expliciet verwerpen mag B wissen', bytesOf(b), null);
  }
}
{
  put(N.ifcName('stat'), 'leesbare bron');
  put(N.manifest, JSON.stringify({ version: 1, documents: [{ id: 'stat', ifc: N.ifcName('stat') }] }));
  failSnapshotStat = true;
  const loaded = await loadRecovery();
  eq('stat-fout is geen snapshotleesfout', loaded.readFailures ?? [], []);
  eq('stat-fout houdt leesbare IFC met onbekende mtime', loaded.docs.map(d => [d.ifc, d.mtime]), [['leesbare bron', null]]);
  failSnapshotStat = false;
  await clearRecovery();
}

// Desktopversies blijven leesbaar, zonder verzonnen metadata of migratie van IFC-bytes.
for (const version of [1, 2, 3, 4, 5]) {
  const snapshot = version <= 2 ? N.ifcName('contract') : N.generationIfcName('contract', 'oud');
  put(snapshot, 'ongewijzigde IFC-bron');
  put(N.manifest, JSON.stringify({ version, activeDocumentId: 'contract', documents: [
    { id: 'contract', ifc: snapshot, filePath: '/project.ifc', isDirty: false },
  ] }));
  const loaded = await loadRecovery();
  eq('tauri v' + version + ': legacydefaults en bronbytes', loaded.docs.map(d =>
    [d.ifc, d.filePath, d.isDirty, d.datesAsRecorded, d.siteFileId ?? null]),
  [['ongewijzigde IFC-bron', '/project.ifc', false, false, null]]);
  await clearRecovery();
}

const diskBytes = () => [...disk].sort(([a], [b]) => a.localeCompare(b)).map(([name, bytes]) => [name, [...bytes]]);

const saveDesktopDoc = () => saveRecovery(fullRecoverySave('doc-a', [restored('ISO-10303-21; /* Nieuw werk */')]));
const deferredIfc = writeIFC({ project: { ...createDefaultProject(), name: 'Uitgestelde planning' },
  calendar: createDefaultCalendar(), tasks: [], sequences: [], resources: [], assignments: [] });
for (const legacy of [false, true]) {
  const id = legacy ? 'legacy' : 'doc-a';
  const filename = legacy ? N.legacy : N.generationIfcName(id, 'vorige-start');
  put(filename, deferredIfc);
  if (!legacy) put(N.manifest, JSON.stringify({ version: 5, activeDocumentId: id, ownerId: 'vorige-start',
    documents: [{ id, ifc: filename, filePath: null, isDirty: true }],
  }));
  const loaded = await loadRecovery();
  await retainRestoredRecovery(loaded.docs);
  const before = diskBytes();
  const nextIfc = deferredIfc.replace('Uitgestelde planning', 'Opnieuw bewaard');
  const save = () => saveRecovery(fullRecoverySave(id, [{ ...doc(id), ifc: nextIfc }]));
  failManifestCommit = true;
  try {
    eq(`1575 herstel legacy=${legacy}: eerste vervangende commit wordt geweigerd`, await save().then(() => false, () => true), true);
    eq(`1575 herstel legacy=${legacy}: dezelfde planning na vroegtijdige herstart`, await offered(), [`${id}:${deferredIfc}`]);
    eq(`1575 herstel legacy=${legacy}: oorspronkelijke bytes staan ongewijzigd op schijf`,
      diskBytes().filter(([path]) => before.some(([oldPath]) => oldPath === path)), before);
  } finally { failManifestCommit = false; }
  await save();
  eq(`1575 herstel legacy=${legacy}: na retry biedt de lezer de vervangende planning aan`, await offered(), [`${id}:${nextIfc}`]);
  eq(`1575 herstel legacy=${legacy}: verouderde herstelkopie is verwijderd`, bytesOf(filename), null);
  await clearOwnRecovery();
  eq(`1575 herstel legacy=${legacy}: na schone afsluiting is er geen herstel meer`, await offered(), []);
}

{
  const filename = N.generationIfcName('before-quit', 'vorige-start');
  put(filename, deferredIfc);
  put(N.manifest, JSON.stringify({ version: 5, activeDocumentId: 'before-quit', ownerId: 'vorige-start',
    documents: [{ id: 'before-quit', ifc: filename, filePath: null, isDirty: true }],
  }));
  await retainRestoredRecovery((await loadRecovery()).docs);
  await clearOwnRecovery();
  eq('1575 herstel: schone afsluiting kan bevestigde kopie vóór eerste ronde opruimen', diskBytes(), []);
}

for (const resolution of ['vervangen', 'gesloten'] as const) {
  const fixture = readFileSync(new URL('./fixtures/periode-oude-minuutfractie.ifc', import.meta.url), 'utf8')
    .replace("IFCTIMEPERIOD('07:30.5:00','16:00:00')", "IFCTIMEPERIOD('07:30:01Z','16:00:00Z')");
  const calendarName = N.generationIfcName('doc-a', 'vorige-start');
  const otherName = N.generationIfcName('ander', 'vorige-start');
  const brokenName = N.generationIfcName('doc-b', 'vorige-start');
  put(calendarName, fixture);
  put(otherName, deferredIfc);
  put(brokenName, BROKEN);
  put(N.manifest, JSON.stringify({ version: 5, activeDocumentId: 'doc-a', ownerId: 'vorige-start', documents: [
    { id: 'doc-a', ifc: calendarName, filePath: null, isDirty: true },
    { id: 'ander', ifc: otherName, filePath: null, isDirty: true },
    { id: 'doc-b', ifc: brokenName, filePath: null, isDirty: true },
  ] }));
  const loaded = await loadRecovery();
  const source = (id: string) => {
    const { store } = createAppStoreContext();
    store.getState().applyLoadedProject(readIFC(loaded.docs.find(d => d.id === id)!.ifc), { filePath: null, recompute: false });
    return capturePayload(store.getState());
  };
  const calendar: RecoverySourceDocument = { ...doc('doc-a'), source: source('doc-a') };
  const other: RecoverySourceDocument = { ...doc('ander'), source: source('ander') };
  const tracker = new RecoveryDeltaTracker();
  await holdRecoveryForLater([calendar.id, other.id]);
  const before = bytesOf(N.manifest);
  failManifestCommit = true;
  try {
    eq(`1575 kalender ${resolution}: eerste nieuwe ronde weigert alleen op de manifestcommit`,
      await runRecoveryTick(tracker, calendar.id, [calendar, other]).then(() => false,
        error => error instanceof Error && error.message.includes('mislukte manifestcommit')), true);
  } finally { failManifestCommit = false; }
  eq(`1575 kalender ${resolution}: de mislukte commit laat het manifest intact`, bytesOf(N.manifest), before);

  const editedCalendar = readIFC(fixture).calendar;
  editedCalendar.workTime!.byWeekday[1][0].start += 1;
  const unwriteable = { ...calendar, source: { ...calendar.source, calendar: editedCalendar } };
  let precisionRefusal = false;
  try { serializeRecoverySnapshot(unwriteable.source); }
  catch (error) { precisionRefusal = error instanceof IfcCalendarTimePrecisionError; }
  eq(`1575 kalender ${resolution}: de echte IFC-writer weigert de bewerkte bronklok`, precisionRefusal, true);
  eq(`1575 kalender ${resolution}: retry legt de andere planning vast`,
    await runRecoveryTick(tracker, other.id, [unwriteable, other]), true);
  eq(`1575 kalender ${resolution}: andere planning heeft een nieuwe herstelgeneratie`, bytesOf(otherName), null);
  eq(`1575 kalender ${resolution}: overgeslagen geopende planning houdt haar oorspronkelijke bytes`, bytesOf(calendarName), fixture);
  eq(`1575 kalender ${resolution}: het nieuwe manifest biedt die oorspronkelijke planning na herstart aan`,
    (await loadRecovery()).docs.find(d => d.id === calendar.id)?.ifc, fixture);
  await expectHeld(`1575 kalender ${resolution}`, brokenName);

  const next = { ...calendar, source: { ...calendar.source, project: { ...calendar.source.project, name: 'Nieuwe herstelplanning' } } };
  const editedOther = { ...other, source: { ...other.source, project: { ...other.source.project, name: 'Andere bewerkte planning' } } };
  eq(`1575 kalender ${resolution}: de volgende volledige ronde wordt vastgelegd`,
    await runRecoveryTick(tracker, other.id, resolution === 'vervangen' ? [next, other] : [editedOther]), true);
  eq(`1575 kalender ${resolution}: de oude kopie verdwijnt na de vastgelegde oplossing`, bytesOf(calendarName), null);
  const after = (await loadRecovery()).docs.find(d => d.id === calendar.id);
  eq(`1575 kalender ${resolution}: de volgende start biedt alleen de geldige versie aan`,
    after && readIFC(after.ifc).project.name, resolution === 'vervangen' ? 'Nieuwe herstelplanning' : undefined);
  await expectHeld(`1575 kalender ${resolution} afgerond`, brokenName);
  await clearRecovery();
}

for (const stage of ['vreemd manifest', 'overgenomen manifest', 'schone afsluiting'] as const) {
  const deferred = N.generationIfcName('deferred', 'oud');
  put(deferred, deferredIfc);
  put(N.manifest, JSON.stringify({ version: 5, activeDocumentId: 'deferred', ownerId: 'vorige-start',
    documents: [{ id: 'deferred', ifc: deferred, filePath: null, isDirty: true }],
  }));
  if (stage !== 'vreemd manifest') await saveDesktopDoc();
  eq(`1994 ${stage}: voorwaarde, uitgestelde generatie aangeboden`, (await ids()).includes('deferred'), true);
  failDirectoryScan = true;
  try {
    if (stage === 'schone afsluiting') await clearOwnRecovery();
    else await saveDesktopDoc();
  } finally { failDirectoryScan = false; }
  eq(`1994 ${stage}: de bestaande snapshotbytes blijven staan`, bytesOf(deferred) === deferredIfc, true);
  eq(`1994 ${stage}: manifest houdt de verwijzing`, manifestRefs().includes(`deferred=${deferred}`), true);
  const loaded = await loadRecovery();
  eq(`1994 ${stage}: het aanbod klopt na de scanfout`, loaded.docs.map(d => d.id).sort(),
    stage === 'schone afsluiting' ? ['deferred'] : ['deferred', 'doc-a']);
  eq(`1994 ${stage}: de lezer biedt exact de uitgestelde planning aan`,
    loaded.docs.find(d => d.id === 'deferred')?.ifc === deferredIfc, true);
  await clearRecovery();
}

{
  await saveDesktopDoc();
  const oldSnapshot = manifestRefs()[0].split('=')[1];
  deniedRemovals.add(`${DIR}/${oldSnapshot}`);
  await saveDesktopDoc();
  eq('1995 herstelronde: geweigerde verwijdering laat oude snapshot staan', bytesOf(oldSnapshot) !== null, true);
  eq('1995 herstelronde: nieuwe snapshot is ondanks de opruimfout vastgelegd',
    manifestRefs()[0] !== `doc-a=${oldSnapshot}`, true);
  deniedRemovals.clear();
  await saveDesktopDoc();
  eq('1995 herstelronde: volgende ronde verwijdert de achtergebleven snapshot', bytesOf(oldSnapshot), null);
  await clearRecovery();
}

for (const [label, clear] of [['schone afsluiting', clearOwnRecovery], ['verwerpen', clearRecovery]] as const) {
  await saveDesktopDoc();
  const before = diskBytes();
  const offeredBefore = await offered();
  deniedRemovals.add(`${DIR}/${N.manifest}`);
  try {
    eq(`1995 ${label}: weigering van manifestverwijdering bereikt de aanroeper`,
      await clear().then(() => false, () => true), true);
  } finally { deniedRemovals.clear(); }
  eq(`1995 ${label}: manifest en snapshot blijven identiek bij geweigerde manifestverwijdering`, diskBytes(), before);
  const loaded = await loadRecovery();
  eq(`1995 ${label}: geen kapotte manifestverwijzing`, loaded.readFailures ?? [], []);
  eq(`1995 ${label}: het oorspronkelijke document blijft leesbaar`, await offered(), offeredBefore);
  await clear();
  eq(`1995 ${label}: volgende poging ruimt alles op`, diskBytes(), []);
}

{
  await saveDesktopDoc();
  const snapshot = manifestRefs()[0].split('=')[1];
  deniedRemovals.add(`${DIR}/${snapshot}`);
  try {
    eq('1995 verwerpen: weigering van snapshotverwijdering bereikt de aanroeper',
      await clearRecovery().then(() => false, () => true), true);
  } finally { deniedRemovals.clear(); }
  eq('1995 verwerpen: geweigerde snapshot blijft staan', bytesOf(snapshot) !== null, true);
  await clearOwnRecovery();
  eq('1995 verwerpen: afsluiten ruimt de achtergebleven eigen snapshot alsnog op', bytesOf(snapshot), null);
}

for (const [label, clear] of [['schone afsluiting', clearOwnRecovery], ['verwerpen', clearRecovery]] as const) {
  await saveRecovery(fullRecoverySave('doc-a', [restored('Eerste snapshot'), { ...doc('doc-b'), ifc: 'Tweede snapshot' }]));
  const [first, second] = manifestRefs().map(ref => ref.split('=')[1]);
  if (label === 'verwerpen') put(N.legacy, 'Oude herstelkopie');
  deniedRemovals.add(`${DIR}/${first}`);
  try {
    eq(`1995 ${label}: weigering van eerste snapshot bereikt de aanroeper`,
      await clear().then(() => false, () => true), true);
    eq(`1995 ${label}: eerste snapshot bleef bewaard`, bytesOf(first), 'Eerste snapshot');
    eq(`1995 ${label}: tweede snapshot is ondanks de fout gewist`, bytesOf(second), null);
    eq(`1995 ${label}: de oude herstelkopie wordt niet meer aangeboden`, await offered(), []);
  } finally { deniedRemovals.clear(); }
  await clear();
  eq(`1995 ${label}: herpoging ruimt de eerste snapshot op`, diskBytes(), []);
}

for (const [label, retry] of [['herstelronde', saveDesktopDoc], ['schone afsluiting', clearOwnRecovery]] as const) {
  const sha = (label === 'herstelronde' ? 'b' : 'c').repeat(64);
  const archive = N.archiveName(sha);
  put(archive, 'Bestaand bronarchief uit een vorige sessie');
  let archiveSupplied = false;
  const saveWithArchive = () => saveRecovery(fullRecoverySave('doc-a',
    [{ ...restored('Planning met bewaarde XER-bron'), xerArchive: sha }],
    new Map([[sha, () => { archiveSupplied = true; return enc.encode('XER-bron'); }]])));
  await saveWithArchive();
  eq(`1995 archief ${label}: bestaande blob hergebruikt`, archiveSupplied, false);
  deniedRemovals.add(`${DIR}/${archive}`);
  try {
    await saveDesktopDoc();
    eq(`1995 archief ${label}: opgeruimde verwijzing verdween uit vastgelegd manifest`,
      (await loadRecovery()).docs[0]?.xerArchive, undefined);
    eq(`1995 archief ${label}: geweigerde blob blijft staan`, bytesOf(archive), 'Bestaand bronarchief uit een vorige sessie');
  } finally { deniedRemovals.clear(); }
  if (label === 'herstelronde') {
    await saveWithArchive();
    const loaded = await loadRecovery();
    eq('1995 archief: een nieuwe manifestverwijzing beschermt de blob bij herpoging',
      dec.decode(loaded.archives.get(sha)), 'Bestaand bronarchief uit een vorige sessie');
    deniedRemovals.add(`${DIR}/${archive}`);
    try { await saveDesktopDoc(); } finally { deniedRemovals.clear(); }
  }
  await retry();
  eq(`1995 archief ${label}: eerdere geweigerde blob alsnog gewist`, bytesOf(archive), null);
  await clearRecovery();
}

for (const label of ['herstelronde', 'schone afsluiting', 'opnieuw verwezen'] as const) {
  const sha = 'd'.repeat(64);
  const archive = N.archiveName(sha);
  put(archive, 'Hergebruikt bronarchief');
  const saveWithArchive = () => saveRecovery(fullRecoverySave('doc-a',
    [{ ...restored('Planning met XER-bron'), xerArchive: sha }],
    new Map([[sha, () => { throw new Error('Bestaand archief moet worden hergebruikt'); }]])));
  await saveWithArchive();
  failDirectoryScan = true;
  try { await saveDesktopDoc(); } finally { failDirectoryScan = false; }
  eq(`1575 archief ${label}: scan mislukt na vervallen verwijzing`, bytesOf(archive), 'Hergebruikt bronarchief');
  if (label === 'opnieuw verwezen') {
    await saveWithArchive();
    eq('1575 archief: een nieuwe verwijzing beschermt de hergebruikte blob', bytesOf(archive), 'Hergebruikt bronarchief');
  }
  await (label === 'schone afsluiting' ? clearOwnRecovery() : saveDesktopDoc());
  eq(`1575 archief ${label}: volgende scan ruimt de blob op zodra die vrij is`, bytesOf(archive), null);
  await clearRecovery();
}

for (const shared of [false, true]) {
  const sha = 'e'.repeat(64);
  const archive = N.archiveName(sha);
  const original = N.generationIfcName('doc-a', 'xer-vorige-start');
  const deferred = N.generationIfcName('doc-b', 'xer-vorige-start');
  put(archive, 'Hergebruikte XER-bron');
  put(original, deferredIfc);
  if (shared) put(deferred, BROKEN);
  put(N.manifest, JSON.stringify({ version: 5, activeDocumentId: 'doc-a', ownerId: 'vorige-start', documents: [
    { id: 'doc-a', ifc: original, filePath: null, isDirty: true, xerArchive: sha },
    ...(shared ? [{ id: 'doc-b', ifc: deferred, filePath: null, isDirty: true, xerArchive: sha }] : []),
  ] }));
  const loaded = await loadRecovery();
  eq(`1575 XER bij afsluiten gedeeld=${shared}: herstel leest de bestaande blob`, dec.decode(loaded.archives.get(sha)), 'Hergebruikte XER-bron');
  if (shared) await holdRecoveryForLater(['doc-a']); else await retainRestoredRecovery(loaded.docs);
  const replacement = deferredIfc.replace('Uitgestelde planning', 'Herstelde XER-planning');
  await saveRecovery(fullRecoverySave('doc-a', [{ ...restored(replacement), xerArchive: sha }],
    new Map([[sha, () => { throw new Error('Bestaand archief moet worden hergebruikt'); }]])));
  eq(`1575 XER bij afsluiten gedeeld=${shared}: de vervangen snapshot is weg`, bytesOf(original), null);
  eq(`1575 XER bij afsluiten gedeeld=${shared}: de nieuwe manifestregel verwijst naar de hergebruikte blob`,
    (await loadRecovery()).docs.find(d => d.id === 'doc-a')?.xerArchive, sha);
  await clearOwnRecovery();
  eq(`1575 XER bij afsluiten gedeeld=${shared}: de blob blijft alleen bij een overgebleven herstelkopie`,
    bytesOf(archive), shared ? 'Hergebruikte XER-bron' : null);
  if (shared) await expectHeld('1575 XER bij afsluiten met gedeelde bron', deferred);
  else eq('1575 XER bij afsluiten zonder gedeelde bron: er zijn geen achtergebleven herstelbestanden', diskBytes(), []);
  await clearRecovery();
}

const invalidTauriManifests = [
  ...[6, 999, 0, -1, 1.5, '5', null, true, undefined].map(version => JSON.stringify({ version,
    documents: [{ id: 'contract', ifc: N.ifcName('contract') }] })),
  '{"version":5,"documents":{}}', '{"version":5,"documents":[null]}',
  '{"version":5,"documents":[{"id":"contract"}]}', '[]', 'null',
];
for (const [index, raw] of invalidTauriManifests.entries()) {
  // Eerst eigen bytes schrijven: ook clearOwn mag deze straks niet weghalen onder een onbekend contract.
  await saveRecovery(fullRecoverySave('eigen', [doc('eigen')]));
  put(N.manifest, raw);
  put(N.ifcName('contract'), 'stabiele snapshot: geen terugval bij onbekende versie');
  put(N.legacy, 'legacy: geen terugval bij onbekende versie');
  put(N.archiveName('a'.repeat(64)), 'archiefbytes');
  put(N.manifest + '.tmp', 'halffabricaat');
  const before = diskBytes();
  const input = fullRecoverySave('nieuw', [doc('nieuw')]);
  const sourceBefore = JSON.stringify(input);
  for (const [name, action] of [
    ['save vóór read', () => saveRecovery(input)], ['load', () => loadRecovery()],
    ['save na geweigerde read', () => saveRecovery(input)], ['clear', () => clearRecovery()],
    ['clearOwn', () => clearOwnRecovery()], ['hold', () => holdRecoveryForLater()],
  ] as const) {
    await rejectsManifest('tauri ' + index + ' ' + name, action);
    eq('tauri ' + index + ' ' + name + ': alle bytes/manifest intact', diskBytes(), before);
    eq('tauri ' + index + ' ' + name + ': broninhoud intact', JSON.stringify(input), sourceBefore);
  }
  disk.clear();
}
// R1: twee verschillende, geldige snapshots met dezelfde documentidentiteit mogen niet samenvallen.
const duplicateSnapshots = ['Generatie Alfa', 'Generatie Beta'].map((name, index) => {
  const ifc = writeIFC({ project: { ...createDefaultProject(), name }, calendar: createDefaultCalendar(),
    tasks: [], sequences: [], resources: [], assignments: [] });
  eq('dubbele-id fixture ' + name + ' is afzonderlijk leesbare IFC', readIFC(ifc).project.name, name);
  return { name: N.generationIfcName('dup', 'generatie-' + index), ifc };
});
for (const reverse of [false, true]) {
  const snapshots = reverse ? [...duplicateSnapshots].reverse() : duplicateSnapshots;
  put(N.manifest, JSON.stringify({ version: 5, activeDocumentId: 'dup', documents: snapshots.map(snapshot =>
    ({ id: 'dup', ifc: snapshot.name, filePath: null, isDirty: true })) }));
  for (const snapshot of snapshots) put(snapshot.name, snapshot.ifc);
  const before = diskBytes();
  for (const [name, action] of [
    ['load', () => loadRecovery()], ['save', () => saveRecovery(fullRecoverySave('nieuw', [doc('nieuw')]))],
    ['clear', () => clearRecovery()], ['clearOwn', () => clearOwnRecovery()], ['hold', () => holdRecoveryForLater()],
  ] as const) {
    await rejectsManifest('tauri dubbele id, volgorde ' + reverse + ' ' + name, action);
    eq('tauri dubbele id: beide generaties en manifest blijven exact behouden', diskBytes(), before);
  }
  disk.clear();
}
// De bestaande terugval bij onparseerbare JSON blijft uitsluitend stabiele snapshots lezen.
put(N.manifest, '{"version":');
put(N.ifcName('stabiel'), 'stabiele legacybron');
put(N.generationIfcName('ongecommit', 'g1'), 'ongecommitte generatie');
eq('afgekapt JSON: alleen stabiele legacybron aangeboden', await offered(), ['stabiel:stabiele legacybron']);
const corruptBefore = diskBytes();
for (const [name, action] of [
  ['save', () => saveRecovery(fullRecoverySave('nieuw', [doc('nieuw')]))],
  ['clear', () => clearRecovery()], ['clearOwn', () => clearOwnRecovery()], ['hold', () => holdRecoveryForLater()],
] as const) {
  await rejectsManifest('tauri afgekapt JSON ' + name, action);
  eq('tauri afgekapt JSON ' + name + ': alle bytes intact', diskBytes(), corruptBefore);
}
disk.clear();
// Zonder manifest blijft de oude enkele herstelkopie leesbaar.
put(N.legacy, 'enkele legacybron');
eq('manifestloze legacykopie blijft leesbaar', await offered(), ['legacy:enkele legacybron']);
await clearRecovery();
Reflect.deleteProperty(globalThis, 'window');

// ── Openaanvraag-lifecycle: echte browserblokkade staat in de bestaande browserroute. ─────────
// Hier ook de defensieve gebeurtenisvolgordes die de browser niet deterministisch kan leveren:
// blocked → retry → late upgrade/error/success. Geen oude aanvraag mag een nieuwe verbinding wissen.
const makeOpening = () => {
  const observed = { closes: 0, aborts: 0, schemaWrites: 0, transactions: 0, unique: false };
  const store = {
    indexNames: { contains: () => false },
    createIndex: () => { observed.schemaWrites++; },
    index: () => ({ keyPath: 'kind', unique: observed.unique }),
  };
  const dbHandlers: Record<'onversionchange' | 'onclose', (() => void) | null> = { onversionchange: null, onclose: null };
  const db = {
    ...dbHandlers,
    close: () => { observed.closes++; },
    objectStoreNames: { contains: () => true },
    transaction: () => { observed.transactions++; return { objectStore: () => store }; },
  };
  const requestHandlers: Record<'onupgradeneeded' | 'onblocked' | 'onerror' | 'onsuccess', (() => void) | null> = {
    onupgradeneeded: null, onblocked: null, onerror: null, onsuccess: null,
  };
  const request = {
    ...requestHandlers,
    result: db, error: new Error('gesimuleerde openfout'),
    transaction: { abort: () => { observed.aborts++; }, objectStore: () => store },
  };
  return { observed, request };
};
let openings = Array.from({ length: 6 }, makeOpening);
let openCount = 0;
Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {
  open: () => openings[openCount++]!.request,
} });
const openLifecycle = () => openDbStores('recovery-open-lifecycle', 3, ['records'],
  [{ storeName: 'records', name: 'kind', keyPath: 'kind' }]);
const rejectedOpen = openLifecycle().catch((error: unknown) => error);
openings[0]!.request.onblocked?.();
const blocked = await rejectedOpen;
eq('IDB blocked: getypeerde fout zonder op succes te wachten',
  blocked instanceof IndexedDbUpgradeBlockedError && blocked.databaseName === 'recovery-open-lifecycle' && blocked.version === 3, true);
const retryOpen = openLifecycle();
eq('IDB blocked: volgende generieke open kan opnieuw proberen', openCount, 2);
openings[0]!.request.onupgradeneeded?.();
openings[0]!.request.onerror?.();
openings[0]!.request.onsuccess?.();
eq('IDB late events: upgrade afgebroken, verbinding gesloten, geen schema-/recordtransacties',
  openings[0]!.observed, { closes: 1, aborts: 1, schemaWrites: 0, transactions: 0, unique: false });
eq('IDB late error: nieuwe cache-entry blijft staan', openLifecycle() === retryOpen, true);
openings[1]!.request.onupgradeneeded?.();
openings[1]!.request.onsuccess?.();
await retryOpen;
eq('IDB gezond: index aanmaken en valideren, verbinding gecachet',
  [openings[1]!.observed.schemaWrites, openings[1]!.observed.transactions, openLifecycle() === retryOpen], [1, 1, true]);
openings[1]!.request.result.onversionchange?.();
eq('IDB versionchange: verbinding sluit', openings[1]!.observed.closes, 1);
const errorOpen = openLifecycle().catch((error: unknown) => error);
openings[2]!.request.onerror?.();
eq('IDB openfout: oorspronkelijke fout propageert', await errorOpen === openings[2]!.request.error, true);
const invalidIndex = openLifecycle().catch((error: unknown) => error);
openings[3]!.observed.unique = true;
openings[3]!.request.onsuccess?.();
eq('IDB afwijkende index: fout en verbinding gesloten',
  [await invalidIndex instanceof Error, openings[3]!.observed.closes], [true, 1]);
const healthyAgain = openLifecycle();
openings[4]!.request.onsuccess?.();
await healthyAgain;
openings[4]!.request.result.onclose?.();
const afterClose = openLifecycle();
openings[5]!.request.onsuccess?.();
await afterClose;
eq('IDB onverwacht sluiten: volgende aanroep opent opnieuw', openCount, 6);
openings[5]!.request.result.onversionchange?.();

openings = Array.from({ length: 3 }, makeOpening);
openCount = 0;
const openSingle = () => openDb('single-store-open-lifecycle', 'records');
const blockedSingle = openSingle().catch((error: unknown) => error);
openings[0]!.request.onblocked?.();
const firstError = await blockedSingle;
eq('990 openDb: blocked wijst de eerste aanvraag direct af',
  firstError instanceof Error && firstError.message.includes('openen geblokkeerd'), true);
const retrySingle = openSingle();
eq('990 openDb: een tweede aanvraag start na blocked', openCount, 2);
openings[0]!.request.onerror?.();
const stillRetry = openSingle();
eq('990 openDb: late fout kan de nieuwe aanvraag niet uit de cache halen', [stillRetry === retrySingle, openCount], [true, 2]);
openings[1]!.request.onsuccess?.();
eq('990 openDb: de nieuwe verbinding blijft beschikbaar',
  [Object.is(await retrySingle, openings[1]!.request.result), openSingle() === retrySingle], [true, true]);
if (stillRetry !== retrySingle) {
  openings[2]!.request.onsuccess?.();
  await stillRetry;
  openings[2]!.request.result.onversionchange?.();
}
openings[1]!.request.result.onversionchange?.();

finish('recovery-web-hold');
