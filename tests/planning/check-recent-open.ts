import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { mock } from 'node:test';
import { installFakeRecoveryIndexedDb } from './fakeRecoveryIndexedDb';
import { checkVoltooid } from './checkKit';

const g = globalThis as unknown as Record<string, unknown>;
const win: Record<string, unknown> = {};
win.parent = win;
g.window = win;
const mem = new Map<string, string>();
const storage = {
  getItem: (key: string) => mem.get(key) ?? null,
  setItem: (key: string, value: string) => { mem.set(key, value); },
  removeItem: (key: string) => { mem.delete(key); },
};
g.localStorage = storage;
g.sessionStorage = storage;
let failRecentWrite = false;
let recentWriteTransactions = 0;
const fakeDb = installFakeRecoveryIndexedDb({
  onTransaction: (mode) => { if (mode === 'readwrite') recentWriteTransactions++; },
  onPut: (store) => {
    if (store === 'recents' && failRecentWrite) throw new Error('Geen ruimte voor Recent');
  },
});

const { createAppStoreContext } = await import('@/state/appStoreFactory');
const { addRecent, loadRecents } = await import('@/services/fileAccess/recentFiles');
const { writeIFC } = await import('@/services/ifc/ifcWriter');
const { buildWriteIFCInput } = await import('@/state/ifcSaveInput');
const { store } = createAppStoreContext();
const S = () => store.getState();
let checks = 0;
const diffs: string[] = [];
function eq(label: string, got: unknown, want: unknown) {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    diffs.push(`${label}: ${JSON.stringify(got)} != ${JSON.stringify(want)}`);
  }
}
function documentState() {
  return JSON.stringify({
    active: S().activeDocumentId,
    documents: S().getOpenDocumentPayloads(),
    history: S().historyEvents,
    nextHistorySequence: S().nextHistorySequence,
  });
}

{
  const key = 'open-planner-studio-recent-files';
  const paths = ['C:\\Legacy\\Bouw.ifc', 'C:\\Legacy\\Grond.ifc'];
  storage.setItem(key, JSON.stringify(paths));
  failRecentWrite = true;
  await loadRecents();
  eq('#1435 de oude lijst blijft na een schrijffout', storage.getItem(key), JSON.stringify(paths));
  eq('#1435 de mislukte batch heeft niets opgeslagen', fakeDb.store('recents', 'ops-recent-files').size, 0);
  failRecentWrite = false;
  const before = recentWriteTransactions;
  eq('#1435 de herhaling bewaart beide namen in volgorde', (await loadRecents()).map(entry => entry.name), ['Bouw.ifc', 'Grond.ifc']);
  eq('#1435 de oude lijst verdwijnt na de geslaagde migratie', storage.getItem(key), null);
  eq('#1435 één transactie voor alle migratieregels', recentWriteTransactions - before, 1);
  fakeDb.store('recents', 'ops-recent-files').clear();
}

{
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-01-05T09:00:00Z') });
  const a = { kind: 'path', path: '/test/A.ifc' } as const;
  const b = { kind: 'path', path: '/test/B.ifc' } as const;
  await addRecent(a, 'A.ifc');
  const next = await addRecent(b, 'B.ifc');
  eq('#1446 tweede toevoeging in dezelfde milliseconde staat bovenaan', next.map(entry => entry.name), ['B.ifc', 'A.ifc']);
  eq('#1446 volgorde blijft na herladen gelijk', (await loadRecents()).map(entry => entry.name), ['B.ifc', 'A.ifc']);
  const c = { kind: 'path', path: '/test/C.ifc' } as const;
  const d = { kind: 'path', path: '/test/D.ifc' } as const;
  await Promise.all([addRecent(c, 'C.ifc'), addRecent(d, 'D.ifc')]);
  eq('#1446 twee tegelijk aangevraagde toevoegingen blijven in volgorde', (await loadRecents()).map(entry => entry.name),
    ['D.ifc', 'C.ifc', 'B.ifc', 'A.ifc']);
  mock.timers.reset();
  fakeDb.store('recents', 'ops-recent-files').clear();
}

S().newProject();
S().setProject({ name: 'Źródło Łódź', startDate: '2026-01-05' });
S().addTask({ name: 'Zażółć gęślą jaźń' });
const ifc = writeIFC(buildWriteIFCInput(S(), 'planOnly'));
let failure: unknown = null;
const reads: Array<[string, string]> = [];
win.__TAURI_INTERNALS__ = {
  invoke: async (cmd: string, args: { path: string }) => {
    if (!['plugin:fs|read_text_file', 'plugin:fs|read_file'].includes(cmd)) {
      throw new Error(`Onverwachte plugin-aanroep: ${cmd}`);
    }
    reads.push([cmd, args.path]);
    if (failure !== null) throw failure;
    return new TextEncoder().encode(ifc);
  },
};

mock.timers.enable({ apis: ['Date'], now: new Date('2026-01-05T09:00:00Z') });
for (const pristine of [true, false]) {
  S().newProject();
  if (!pristine) S().addTask({ name: 'Bestaand onopgeslagen werk' });
  for (const extension of ['ifc', 'mpp']) {
    const path = `D:\\Budowy Łódź\\Zażółć gęślą jaźń.${extension}`;
    for (const reason of [
      `failed to open file at path: ${path}: The system cannot find the file specified. (os error 2)`,
      `forbidden path: ${path}`,
      new Error('Permission denied (os error 13)'),
    ]) {
      mock.timers.tick(1);
      store.setState({ recentFiles: await addRecent({ kind: 'path', path }, path.split('\\').pop()!) });
      const entry = S().recentFiles[0];
      failure = reason;
      store.setState(s => { s.ui.notifications = []; });
      const before = documentState();
      const recentsBefore = await loadRecents();
      await S().openRecentFile(entry.id);
      const label = `${pristine ? 'leeg' : 'gevuld'}/${extension}/${typeof reason}`;
      eq(`${label}: bestaande foutmelding met reden`,
        S().ui.notifications.map(n => [n.severity, n.messageKey, n.detail]),
        [['error', 'notifications.openFailed', reason instanceof Error ? reason.message : reason]]);
      eq(`${label}: geen document- of undo-mutatie`, documentState(), before);
      eq(`${label}: recente lijst behouden`, S().recentFiles, recentsBefore);
      eq(`${label}: ook na herladen behouden`, await loadRecents(), recentsBefore);
      eq(`${label}: ongewijzigd Windows-pad en juiste leesroute`, reads.at(-1),
        ['plugin:fs|read_file', path]);
    }
  }
}

mock.timers.reset();
failure = null;
for (const path of ['C:\\Users\\Łukasz\\Dokumenty\\Żółć.ifc', '\\\\serwer\\Budowy Łódź\\Żółć.ifc']) {
  S().newProject();
  store.setState({ recentFiles: await addRecent({ kind: 'path', path }, 'Żółć.ifc') });
  store.setState(s => { s.ui.notifications = []; });
  await S().openRecentFile(S().recentFiles[0].id);
  eq('Unicode/UNC: inhoud geopend', S().tasks.map(t => t.name), ['Zażółć gęślą jaźń']);
  eq('Unicode/UNC: pad blijft opslagdoel', S().filePath, path);
  eq('Unicode/UNC: recent blijft bovenaan', S().recentFiles[0].ref, { kind: 'path', path });
  eq('Unicode/UNC: geen foutmelding', S().ui.notifications.filter(n => n.severity === 'error'), []);
}

delete win.__TAURI_INTERNALS__;
for (const denied of [true, false]) {
  S().newProject();
  store.setState(s => { s.ui.notifications = []; });
  const handle = {
    queryPermission: async () => denied ? 'denied' : 'granted',
    requestPermission: async () => 'denied',
    getFile: async () => { throw new DOMException('Bestand verdwenen', 'NotFoundError'); },
  } as unknown as FileSystemFileHandle;
  const entry = { id: 'web-recent', name: 'Żółć.ifc', ref: { kind: 'handle' as const, handle }, addedAt: 1 };
  store.setState({ recentFiles: [entry] });
  const before = documentState();
  await S().openRecentFile(entry.id);
  eq('Web: foutmelding met reden of bestandsnaam',
    S().ui.notifications.map(n => [n.severity, n.messageKey, n.detail]),
    [['error', 'notifications.openFailed', denied ? entry.name : 'Bestand verdwenen']]);
  eq('Web: document intact', documentState(), before);
  eq('Web: recent behouden', S().recentFiles, [entry]);
}

{
  S().newProject();
  let reads = 0;
  let textReads = 0;
  const name = 'Bron met bytevolgordemarkering.ifc';
  const file = new File(['\uFEFF', ifc], name);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const handle = {
    kind: 'file', name,
    queryPermission: async () => 'granted',
    getFile: async () => {
      reads++;
      return {
        arrayBuffer: () => file.arrayBuffer(),
        text: () => { textReads++; return file.text(); },
      };
    },
  } as unknown as FileSystemFileHandle;
  const entry = { id: 'web-recent-bom', name, ref: { kind: 'handle' as const, handle }, addedAt: 1 };
  store.setState(s => { s.recentFiles = [entry]; s.ui.featureFlags = {}; });
  await S().openRecentFile(entry.id);
  eq('Web: de planning en de oorspronkelijke bytes komen uit dezelfde geautoriseerde lezing', [reads, textReads], [1, 0]);
  eq('Web: recente IFC met BOM opent met standaardinstellingen', S().tasks.map(task => task.name), ['Zażółć gęślą jaźń']);
  eq('Web: recente IFC onthoudt de oorspronkelijke bytes op de eigen handle', [
    S().queuedSaveTarget?.ref.kind === 'handle' && S().queuedSaveTarget.ref.handle === handle,
    S().queuedSaveTarget?.fingerprint?.sha256, S().queuedSaveTarget?.fingerprint?.byteLength,
  ], [true, createHash('sha256').update(bytes).digest('hex'), bytes.byteLength]);
}

const main = readFileSync('src-tauri/src/main.rs', 'utf8').replace(/\/\/[^\n]*/g, '');
const plugins = [...main.matchAll(/\.plugin\(tauri_plugin_(\w+)::init\(\)\)/g)].map(m => m[1]);
eq('Desktop: scope-opslag na fs geregistreerd', plugins.includes('fs') && plugins.includes('persisted_scope')
  && plugins.indexOf('persisted_scope') > plugins.indexOf('fs'), true);
eq('Desktop: scope-plugin als dependency',
  /^tauri-plugin-persisted-scope\s*=/m.test(readFileSync('src-tauri/Cargo.toml', 'utf8')), true);

for (const diff of diffs) console.log(`XX ${diff}`);
console.log(`recent-open: ${checks} controles, ${diffs.length} afwijkingen`);
if (diffs.length) process.exitCode = 1;
checkVoltooid();
