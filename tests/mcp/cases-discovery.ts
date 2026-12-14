import { useAppStore, test, assert, assertEq, run } from './harness';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MCP_APP_IDENTIFIER,
  MCP_DISCOVERY_DIR_ENV,
  MCP_DISCOVERY_FILE_MODE,
  MCP_DISCOVERY_FORMAT_VERSION,
  buildOpenFilesFile,
  buildRuntimeFile,
  mcpDiscoveryDirs,
  mcpDiscoveryNames,
  openFileList,
  openFilePathsFromDocuments,
  openFilesWritePolicy,
  readOpenFilesFile,
  readRuntimeFile,
  type PidState,
  serializeDiscoveryFile,
} from '@/services/mcp/discoveryContract';
import {
  createDiscoveryWriter,
  getMcpDiscoveryWriter,
  openFilePathsFromState,
  type DiscoveryDirFs,
  type DiscoveryWriterDeps,
} from '@/services/mcp/discoveryFiles';
import { buildMcpContext, createBridgeController, type BridgeDeps } from '@/services/mcp/server';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

interface MemFile { text: string; mode: number }

interface FsFaults { failRename?: number; failWrite?: number; failClose?: number; failRemove?: boolean }

function memFs(opts: FsFaults = {}) {
  const files = new Map<string, MemFile>();
  const ops: string[] = [];
  let renameFailures = opts.failRename ?? 0;
  let writeFailures = opts.failWrite ?? 0;
  let closeFailures = opts.failClose ?? 0;
  const fs: DiscoveryDirFs = {
    async createNew(name, mode) {
      if (files.has(name)) throw new Error(`EEXIST ${name}`);
      ops.push(`create ${name}`);
      files.set(name, { text: '', mode });
      return {
        async write(text) {
          ops.push(`write ${name}`);
          files.set(name, { text, mode });
          if (writeFailures > 0) { writeFailures--; throw new Error('ENOSPC'); }
        },
        async close() {
          ops.push(`close ${name}`);
          if (closeFailures > 0) { closeFailures--; throw new Error('EIO close'); }
        },
      };
    },
    async rename(from, to) {
      if (renameFailures > 0) { renameFailures -= 1; throw new Error('EBUSY'); }
      const f = files.get(from);
      if (!f) throw new Error(`ENOENT ${from}`);
      ops.push(`rename ${from} -> ${to}`);
      files.delete(from);
      files.set(to, f);
    },
    async remove(name) {
      if (opts.failRemove) throw new Error('EACCES remove');
      if (files.delete(name)) ops.push(`remove ${name}`);
    },
    async list() { return [...files.keys()]; },
  };
  return { fs, files, ops };
}

function makeWriter(over: Partial<DiscoveryWriterDeps> = {}, fsOpts?: FsFaults) {
  const mem = memFs(fsOpts);
  const logs: string[] = [];
  let n = 0;
  const writer = createDiscoveryWriter({
    fs: mem.fs,
    names: mcpDiscoveryNames(null),
    pid: async () => 4242,
    appVersion: async () => '2026.43.1',
    now: () => new Date('2026-10-23T10:00:00.000Z'),
    tmpId: () => `t${++n}`,
    log: (m) => { logs.push(m); },
    ...over,
  });
  return { writer, logs, ...mem };
}

const readJson = (files: Map<string, MemFile>, name: string): any => JSON.parse(files.get(name)!.text);

test('openFileList bewaart paden letterlijk (spatie aan het eind, .., backslash, hoofdletters); alleen ontdubbelen en sorteren', () => {
  const raw = ['/home/jan/plan.ifc ', '/home/jan/plan.ifc', '/a/../b.ifc', '/x/back\\slash.ifc', 'C:\\Users\\Jan\\Plan.IFC', '/b.ifc', '/b.ifc', ''];
  assertEq(
    openFileList(raw),
    ['/a/../b.ifc', '/b.ifc', '/home/jan/plan.ifc', '/home/jan/plan.ifc ', '/x/back\\slash.ifc', 'C:\\Users\\Jan\\Plan.IFC'],
    'letterlijk, uniek, gesorteerd; alleen de lege waarde valt weg',
  );
});

test('het register op schijf draagt het pad met spatie letterlijk', async () => {
  const { writer, files } = makeWriter();
  await writer.setOpenFiles(['/home/jan/plan.ifc ']);
  assertEq(readJson(files, 'open-files.json').files, ['/home/jan/plan.ifc '], 'geen trim');
});

test('runtime.json: opbouw, slot-newline en terugleesbaar; precies de zes velden', () => {
  const file = buildRuntimeFile({ pid: 7, port: 3877, token: 'abc', appVersion: '2026.43.1', startedAt: new Date('2026-10-23T08:00:00Z') });
  const text = serializeDiscoveryFile(file);
  assert(text.endsWith('}\n'), 'eindigt op een newline');
  assertEq(Object.keys(JSON.parse(text)).sort(), ['appVersion', 'formatVersion', 'pid', 'port', 'startedAt', 'token'], 'velden');
  assertEq(readRuntimeFile(text), { status: 'valid', file: { formatVersion: 1, pid: 7, port: 3877, token: 'abc', appVersion: '2026.43.1', startedAt: '2026-10-23T08:00:00.000Z' } }, 'teruglezen');
});

test('open-files.json: opbouw ontdubbelt en sorteert; terugleesbaar', () => {
  const file = buildOpenFilesFile({ pid: 7, appVersion: 'v', updatedAt: new Date(0), paths: ['/b.ifc', '/x/../a.ifc', '/b.ifc'] });
  assertEq(file.files, ['/b.ifc', '/x/../a.ifc'], 'letterlijk, uniek, gesorteerd');
  assertEq(file.formatVersion, MCP_DISCOVERY_FORMAT_VERSION, 'formatVersion');
  assertEq(readOpenFilesFile(serializeDiscoveryFile(file)), { status: 'valid', file }, 'teruglezen');
});

test('lezen kent drie uitkomsten: ontbrekend, geldig, onbruikbaar (met pid als dat veld geldig is)', () => {
  const ok = { formatVersion: 1, pid: 1, port: 1, token: 't', appVersion: 'v', startedAt: 's' };
  assertEq(readRuntimeFile(null), { status: 'missing' }, 'runtime ontbreekt');
  assertEq(readRuntimeFile(JSON.stringify({ ...ok, later: true })).status, 'valid', 'extra veld mag');
  const bad: Array<[string, string, number | null]> = [
    [JSON.stringify({ ...ok, formatVersion: 2 }), 'formatVersion 2', 1],
    [JSON.stringify({ ...ok, formatVersion: '1' }), 'formatVersion als tekst', 1],
    ['{', 'kapotte JSON', null],
    ['[]', 'geen object', null],
    [JSON.stringify({ ...ok, pid: 0 }), 'pid 0', null],
    [JSON.stringify({ ...ok, port: 70000 }), 'poort buiten bereik', 1],
    [JSON.stringify({ ...ok, token: '' }), 'leeg token', 1],
  ];
  for (const [text, what, pid] of bad) {
    const r = readRuntimeFile(text);
    assertEq([r.status, r.status === 'unusable' ? r.pid : 'n.v.t.'], ['unusable', pid], `runtime: ${what}`);
  }
  const of = { formatVersion: 1, pid: 5, appVersion: 'v', updatedAt: 'u', files: ['/a.ifc'] };
  assertEq(readOpenFilesFile(null), { status: 'missing' }, 'register ontbreekt');
  assertEq(readOpenFilesFile(JSON.stringify(of)).status, 'valid', 'register geldig');
  const badOpen: Array<[string, string, number | null]> = [
    [JSON.stringify({ ...of, files: [1] }), 'pad geen tekst', 5],
    [JSON.stringify({ ...of, formatVersion: 3, files: { lijst: ['/a.ifc'] } }), 'nieuwere versie', 5],
    ['', 'leeg bestand', null],
  ];
  for (const [text, what, pid] of badOpen) {
    const r = readOpenFilesFile(text);
    assertEq([r.status, r.status === 'unusable' ? r.pid : 'n.v.t.'], ['unusable', pid], `register: ${what}`);
  }
});

test('schrijfbeleid: een onbruikbaar register van een (mogelijk) levende app weigert alles', () => {
  const states: PidState[] = ['alive', 'unknown', 'dead'];
  const policy = (text: string | null) => states.map((st) => openFilesWritePolicy(readOpenFilesFile(text), () => st));
  const valid = JSON.stringify({ formatVersion: 1, pid: 5, appVersion: 'v', updatedAt: 'u', files: ['/a.ifc'] });
  const newer = JSON.stringify({ formatVersion: 2, pid: 5, files: { lijst: ['/a.ifc'] } });
  assertEq(policy(null), ['free', 'free', 'free'], 'ontbreekt: vrij');
  assertEq(policy(valid), ['check-files', 'check-files', 'free'], 'geldig: per bestand toetsen, tenzij de app dood is');
  assertEq(policy(newer), ['refuse-all', 'refuse-all', 'free'], 'nieuwere versie: alles weigeren, tenzij de app dood is');
  assertEq(policy('{kapot'), ['refuse-all', 'refuse-all', 'refuse-all'], 'onleesbaar zonder pid: altijd weigeren');
});

test('bestandsnamen: canoniek in productie, met slug voor een dev-instantie', () => {
  assertEq(mcpDiscoveryNames(null), { runtime: 'runtime.json', openFiles: 'open-files.json' }, 'productie');
  assertEq(mcpDiscoveryNames(''), { runtime: 'runtime.json', openFiles: 'open-files.json' }, 'lege slug = productie');
  assertEq(mcpDiscoveryNames('wt-a'), { runtime: 'runtime.wt-a.json', openFiles: 'open-files.wt-a.json' }, 'dev');
});

test('mappen voor een lezer: per besturingssysteem, Snap erbij op Linux, en de vervangmap (#730)', () => {
  const tauri = JSON.parse(readFileSync(join(ROOT, 'src-tauri/tauri.conf.json'), 'utf8')) as { identifier: string };
  assertEq(MCP_APP_IDENTIFIER, tauri.identifier, 'identifier = die van de app');
  const id = MCP_APP_IDENTIFIER;
  assertEq(mcpDiscoveryDirs({ platform: 'linux', home: '/home/jan', env: {} }),
    [`/home/jan/.local/share/${id}/mcp`, `/home/jan/snap/open-planner-studio/current/.local/share/${id}/mcp`], 'Linux standaard');
  assertEq(mcpDiscoveryDirs({ platform: 'linux', home: '/home/jan', env: { XDG_DATA_HOME: '/data/' } })[0], `/data/${id}/mcp`, 'XDG_DATA_HOME');
  assertEq(mcpDiscoveryDirs({ platform: 'linux', home: '/home/jan', env: { XDG_DATA_HOME: 'rel' } })[0],
    `/home/jan/.local/share/${id}/mcp`, 'een relatief XDG_DATA_HOME telt niet');
  assertEq(mcpDiscoveryDirs({ platform: 'darwin', home: '/Users/jan', env: {} }),
    [`/Users/jan/Library/Application Support/${id}/mcp`], 'macOS');
  assertEq(mcpDiscoveryDirs({ platform: 'win32', home: 'C:\\Users\\Jan', env: { APPDATA: 'C:\\Users\\Jan\\AppData\\Roaming' } }),
    [`C:\\Users\\Jan\\AppData\\Roaming\\${id}\\mcp`], 'Windows');
  assertEq(mcpDiscoveryDirs({ platform: 'win32', home: 'C:\\Users\\Jan', env: {} }),
    [`C:\\Users\\Jan\\AppData\\Roaming\\${id}\\mcp`], 'Windows zonder APPDATA');
  assertEq(mcpDiscoveryDirs({ platform: 'linux', home: '/h', env: { [MCP_DISCOVERY_DIR_ENV]: '/tmp/x' } }), ['/tmp/x'], 'vervangmap');
  assertEq(mcpDiscoveryDirs({ platform: 'linux', home: '/h', env: { [MCP_DISCOVERY_DIR_ENV]: '${user_config.x}' } }).length, 2,
    'een niet-ingevulde manifestvariabele telt niet');
});

test('alleen FileRef van de soort path telt: site, browserhandle en naamloos niet; browser ⇒ niets', () => {
  const docs = [
    { filePath: '/a.ifc', fileHandle: null, siteFileId: null },
    { filePath: 'site.ifc', fileHandle: null, siteFileId: 'f-1' },
    { filePath: 'h.ifc', fileHandle: {}, siteFileId: null },
    { filePath: null, fileHandle: null, siteFileId: null },
  ];
  assertEq(openFilePathsFromDocuments(docs, true), ['/a.ifc'], 'desktop');
  assertEq(openFilePathsFromDocuments(docs, false), [], 'browser');
});

test('bridgeStarted schrijft runtime.json atomair (nieuw halffabricaat, 0600, dan rename)', async () => {
  const { writer, files, ops } = makeWriter();
  await writer.bridgeStarted(3877, 'tok');
  assertEq(ops, ['create runtime.json.t1.tmp', 'write runtime.json.t1.tmp', 'close runtime.json.t1.tmp', 'rename runtime.json.t1.tmp -> runtime.json'], 'volgorde');
  assertEq([...files.keys()], ['runtime.json'], 'geen halffabricaat over');
  assertEq(files.get('runtime.json')!.mode, MCP_DISCOVERY_FILE_MODE, 'rechten 0600');
  assertEq(readJson(files, 'runtime.json'), {
    formatVersion: 1, pid: 4242, port: 3877, token: 'tok', appVersion: '2026.43.1', startedAt: '2026-10-23T10:00:00.000Z',
  }, 'inhoud');
});

test('bridgeStopped verwijdert runtime.json; een herstart met nieuw token schrijft opnieuw', async () => {
  const { writer, files } = makeWriter();
  await writer.bridgeStarted(3877, 'oud');
  await writer.bridgeStopped();
  assert(!files.has('runtime.json'), 'weg na stop');
  await writer.bridgeStarted(3999, 'nieuw');
  assertEq([readJson(files, 'runtime.json').port, readJson(files, 'runtime.json').token], [3999, 'nieuw'], 'nieuwe poort en token');
});

test('wachtrij: start en direct stop laten geen runtime.json achter', async () => {
  const { writer, files } = makeWriter();
  void writer.bridgeStarted(3877, 'tok');
  void writer.bridgeStopped();
  await writer.idle();
  assert(!files.has('runtime.json'), 'de stop wint, ook als de start nog liep');
});

test('setOpenFiles schrijft alleen bij een andere lijst (volgorde en dubbelen tellen niet)', async () => {
  const { writer, files, ops } = makeWriter();
  await writer.setOpenFiles([]);
  await writer.setOpenFiles([]);
  await writer.setOpenFiles(['/p/a.ifc']);
  await writer.setOpenFiles(['/p/a.ifc', '/p/a.ifc']);
  assertEq(ops.filter((o) => o.startsWith('rename')).length, 2, 'twee schrijfacties: leeg, dan één pad');
  assertEq(readJson(files, 'open-files.json'), {
    formatVersion: 1, pid: 4242, appVersion: '2026.43.1', updatedAt: '2026-10-23T10:00:00.000Z', files: ['/p/a.ifc'],
  }, 'inhoud');
  assertEq(files.get('open-files.json')!.mode, MCP_DISCOVERY_FILE_MODE, 'rechten 0600');
});

test('een mislukte schrijfactie laat geen halffabricaat achter en wordt bij dezelfde lijst opnieuw geprobeerd', async () => {
  const { writer, files, logs } = makeWriter({}, { failRename: 2 });
  await writer.setOpenFiles(['/a.ifc']);
  assertEq([...files.keys()], [], 'halffabricaat opgeruimd');
  assert(logs.some((l) => l.includes('mislukt')), 'fout gelogd');
  await writer.setOpenFiles(['/a.ifc']);
  assertEq(readJson(files, 'open-files.json').files, ['/a.ifc'], 'tweede poging schrijft');
});

test('schrijf- en sluitfout ruimen het eigen token-halffabricaat op en behouden de vorige versie (209)', async () => {
  for (const faults of [{ failWrite: 1 }, { failClose: 1 }]) {
    const { writer, files, ops, logs } = makeWriter({}, faults);
    files.set('runtime.json', { text: 'vorige versie', mode: 0o600 });
    await writer.bridgeStarted(3877, 'synthetic-secret');
    assertEq([...files.keys()], ['runtime.json'], 'geen token-halffabricaat na fout');
    assertEq(files.get('runtime.json')!.text, 'vorige versie', 'vorige definitieve versie intact');
    assert(ops.indexOf('close runtime.json.t1.tmp') < ops.indexOf('remove runtime.json.t1.tmp'), 'sluiten vóór opruimen');
    assert(!ops.some(o => o.startsWith('rename')), 'mislukte inhoud nooit gepubliceerd');
    assert(logs.some(l => l.includes('mislukt')), 'fout gemeld');
    await writer.bridgeStarted(3877, 'retry');
    assertEq(readJson(files, 'runtime.json').token, 'retry', 'wachtrij herstelt na fout');
  }
  const { writer, files } = makeWriter({}, { failWrite: 1 });
  await writer.setOpenFiles(['/a.ifc']);
  assertEq(files.size, 0, 'ook gedeeltelijk register opgeruimd');
  await writer.setOpenFiles(['/a.ifc']);
  assertEq(readJson(files, 'open-files.json').files, ['/a.ifc'], 'dezelfde lijst na schrijffout opnieuw geprobeerd');
});

test('mislukte exclusieve aanmaak verwijdert nooit een bestaand halffabricaat (209)', async () => {
  const { writer, files, ops } = makeWriter({ tmpId: () => 'collision' });
  files.set('runtime.json.collision.tmp', { text: 'niet van ons', mode: 0o600 });
  await writer.bridgeStarted(3877, 'synthetic-secret');
  assertEq(files.get('runtime.json.collision.tmp')!.text, 'niet van ons', 'geen eigendom na EEXIST');
  assertEq(ops, [], 'niet geschreven, gesloten, hernoemd of verwijderd');
});

test('ook mislukte cleanup wordt gemeld, zonder token in de melding (209)', async () => {
  const { writer, files, logs } = makeWriter({}, { failWrite: 1, failRemove: true });
  await writer.bridgeStarted(3877, 'synthetic-secret');
  assert(files.has('runtime.json.t1.tmp'), 'geweigerde cleanup kan bestand laten liggen');
  assert(logs.some(l => l.includes('halffabricaat opruimen mislukt')), 'cleanupfout expliciet gemeld');
  assert(!logs.join(' ').includes('synthetic-secret'), 'geen token in onze logteksten');
});

test('Windows-achtige rename-fout: één herhaling volstaat', async () => {
  const { writer, files } = makeWriter({}, { failRename: 1 });
  await writer.bridgeStarted(1, 't');
  assert(files.has('runtime.json'), 'na één herhaling geschreven');
});

test('shutdown verwijdert beide bestanden; latere aanroepen schrijven niets meer', async () => {
  const { writer, files } = makeWriter();
  await writer.bridgeStarted(3877, 'tok');
  await writer.setOpenFiles(['/a.ifc']);
  await writer.shutdown();
  assertEq([...files.keys()], [], 'beide weg');
  await writer.setOpenFiles(['/b.ifc']);
  await writer.bridgeStarted(3877, 'tok');
  await writer.idle();
  assertEq([...files.keys()], [], 'na afsluiten niets nieuws');
});

test('resume publiceert alleen de actuele toestand na de lopende shutdown', async () => {
  const { fs, files } = memFs();
  const published: { name: string; paths?: string[] }[] = [];
  let release!: () => void;
  let removing!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const removingFiles = new Promise<void>(resolve => { removing = resolve; });
  const { writer } = makeWriter({
    fs: {
      ...fs,
      async remove(name) {
        if (name === 'open-files.json') { removing(); await wait; }
        await fs.remove(name);
      },
      async rename(from, to) {
        await fs.rename(from, to);
        published.push(to === 'open-files.json' ? { name: to, paths: readJson(files, to).files } : { name: to });
      },
    },
  });
  await writer.bridgeStarted(3877, 'oude-bridge');
  await writer.setOpenFiles(['/a.ifc']);
  published.length = 0;
  const closing = writer.shutdown();
  await removingFiles;
  await writer.setOpenFiles(['/b.ifc']);
  const resumed = writer.resume();
  const stopped = writer.bridgeStopped();
  const updated = writer.setOpenFiles(['/c.ifc']);
  release();
  await closing;
  await resumed;
  assert(published.every(p => p.name === 'open-files.json' && p.paths?.length === 1 && p.paths[0] === '/c.ifc'),
    'ook tijdens hervatten is geen gestopte bridge of oude lijst gepubliceerd');
  await Promise.all([stopped, updated]);
  assertEq(published, [{ name: 'open-files.json', paths: ['/c.ifc'] }], 'alleen de actuele lijst gepubliceerd');
  assertEq([...files.keys()], ['open-files.json'], 'de gestopte bridge komt niet terug');
  assertEq(readJson(files, 'open-files.json').files, ['/c.ifc'], 'het register draagt de laatste paden');
  await writer.bridgeStarted(3888, 'nieuwe-bridge');
  assertEq(readJson(files, 'runtime.json').port, 3888, 'een volgende start publiceert weer');
  await writer.shutdown();
  assertEq([...files.keys()], [], 'een nieuwe afsluitpoging ruimt beide bestanden op');
});

test('een publicatie uit de vorige afsluitronde wacht op de nieuwe toestand', async () => {
  const { writer, ops, files } = makeWriter();
  const started = writer.bridgeStarted(3877, 'bridge');
  const closing = writer.shutdown();
  const resumed = writer.resume();
  await Promise.all([started, closing, resumed]);
  assertEq(ops.filter(op => op.startsWith('rename ')), ['rename runtime.json.t1.tmp -> runtime.json'],
    'alleen de publicatie na de opruimronde');
  assertEq(readJson(files, 'runtime.json').port, 3877, 'doorlopende bridge is opnieuw vindbaar');
});

test('resume ruimt een halffabricaat op dat tijdens het schrijven achterhaald raakt', async () => {
  for (const name of ['runtime.json', 'open-files.json']) {
    const { fs, files, ops } = memFs();
    let release!: () => void;
    let closingTemp!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    const closing = new Promise<void>(resolve => { closingTemp = resolve; });
    let pause = false;
    const { writer } = makeWriter({
      fs: {
        ...fs,
        async createNew(path, mode) {
          const file = await fs.createNew(path, mode);
          if (!pause || !path.startsWith(`${name}.`)) return file;
          pause = false;
          return { ...file, async close() { closingTemp(); await wait; await file.close(); } };
        },
      },
    });
    if (name === 'runtime.json') await writer.bridgeStarted(3877, 'oude-bridge');
    else await writer.setOpenFiles(['/a.ifc']);
    await writer.shutdown();
    ops.length = 0;
    pause = true;
    const resumed = writer.resume();
    await closing;
    const updated = name === 'runtime.json' ? writer.bridgeStopped() : writer.setOpenFiles(['/b.ifc']);
    release();
    await resumed;
    assert(!ops.includes(`rename ${name}.t2.tmp -> ${name}`), `${name}: achterhaalde inhoud is nooit gepubliceerd`);
    await updated;
    assertEq([...files.keys()], name === 'runtime.json' ? [] : ['open-files.json'], 'geen halffabricaat of gestopte bridge');
    if (name === 'open-files.json') assertEq(readJson(files, name).files, ['/b.ifc'], 'actuele lijst');
  }
});

test('startup ruimt eigen halffabricaten en een runtime.json van een vorige sessie op, vreemde bestanden niet', async () => {
  const { writer, files } = makeWriter();
  files.set('runtime.json', { text: '{}', mode: 0o600 });
  files.set('runtime.json.oud.tmp', { text: '{}', mode: 0o600 });
  files.set('open-files.json.oud.tmp', { text: '{}', mode: 0o600 });
  files.set('runtime.wt-a.json', { text: '{}', mode: 0o600 });
  files.set('runtime.wt-a.json.x.tmp', { text: '{}', mode: 0o600 });
  await writer.startup();
  assertEq([...files.keys()].sort(), ['runtime.wt-a.json', 'runtime.wt-a.json.x.tmp'], 'alleen eigen namen opgeruimd');
});

test('startup na een bridge-start in deze sessie laat runtime.json staan (autostart was eerder)', async () => {
  const { writer, files } = makeWriter();
  void writer.bridgeStarted(3877, 'tok');
  await writer.startup();
  assert(files.has('runtime.json'), 'eigen runtime-bestand blijft');
});

test('onbekend proces-id: niets schrijven, één waarschuwing', async () => {
  const { writer, files, logs } = makeWriter({ pid: async () => null });
  await writer.bridgeStarted(3877, 'tok');
  await writer.setOpenFiles(['/a.ifc']);
  assertEq([...files.keys()], [], 'geen bestanden');
  assertEq(logs.filter((l) => l.includes('proces-id')).length, 1, 'één waarschuwing');
});

test('buiten de desktop-app is er geen writer (browser, platformbouw, tests)', () => {
  assertEq(getMcpDiscoveryWriter(), null, 'geen Tauri ⇒ null');
});

function fakeBridge(opts: { failStart?: boolean; token?: () => string; port?: () => number } = {}) {
  const events: string[] = [];
  const deps: BridgeDeps = {
    listen: async () => () => {},
    invoke: async (cmd) => { if (opts.failStart && cmd === 'mcp_bridge_start') throw new Error('kon niet binden'); },
    emit: () => {},
    setStatus: () => {},
    buildContext: buildMcpContext,
    handleMessage: async () => '{}',
    getPort: opts.port ?? (() => 3877),
    getToken: opts.token ?? (() => 'tok'),
    onBridgeStarted: (port, token) => { events.push(`start ${port} ${token}`); },
    onBridgeStopped: () => { events.push('stop'); },
  };
  return { deps, events };
}

test('controller: start meldt poort en token; stop meldt stop', async () => {
  const fake = fakeBridge();
  const c = createBridgeController(fake.deps);
  await c.start();
  await c.stop();
  assertEq(fake.events, ['start 3877 tok', 'stop'], 'start en stop');
});

test('controller: een mislukte start (poort bezet) meldt stop, nooit start', async () => {
  const fake = fakeBridge({ failStart: true });
  await createBridgeController(fake.deps).start();
  assertEq(fake.events, ['stop'], 'geen runtime-bestand bij een bezette poort');
});

test('controller: herstart na nieuw token of andere poort schrijft de nieuwe waarden', async () => {
  let token = 'oud';
  let port = 3877;
  const fake = fakeBridge({ token: () => token, port: () => port });
  const c = createBridgeController(fake.deps);
  await c.start();
  token = 'nieuw';
  port = 3900;
  await c.restart();
  assertEq(fake.events, ['start 3877 oud', 'stop', 'start 3900 nieuw'], 'stop, dan start met nieuwe waarden');
});

test('controller: een fout in het ontdekkingsbestand stopt de bridge niet', async () => {
  const fake = fakeBridge();
  fake.deps.onBridgeStarted = () => { throw new Error('schijf vol'); };
  const c = createBridgeController(fake.deps);
  await c.start();
  assertEq(c.activeListenerCount(), 2, 'listeners blijven gekoppeld');
});

test('register volgt de store: openen, tweede document, documentwissel, Opslaan als, sluiten', async () => {
  const { writer, files } = makeWriter();
  const current = () => readJson(files, 'open-files.json').files as string[];
  const push = () => { void writer.setOpenFiles(openFilePathsFromState(useAppStore.getState(), true)); };
  push();
  const unsubscribe = useAppStore.subscribe(push);
  try {
    await writer.idle();
    assertEq(current(), [], 'vers, naamloos document: leeg register');

    useAppStore.setState({ filePath: '/proj/a.ifc' });
    await writer.idle();
    assertEq(current(), ['/proj/a.ifc'], 'na openen');

    const first = useAppStore.getState().activeDocumentId;
    const second = useAppStore.getState().newDocument();
    await writer.idle();
    assertEq(current(), ['/proj/a.ifc'], 'slapend document telt mee, naamloos niet');

    useAppStore.setState({ filePath: '/proj/b.ifc' });
    await writer.idle();
    assertEq(current(), ['/proj/a.ifc', '/proj/b.ifc'], 'na Opslaan als');

    useAppStore.getState().switchDocument(first);
    await writer.idle();
    assertEq(current(), ['/proj/a.ifc', '/proj/b.ifc'], 'na wissel');

    useAppStore.setState({ filePath: '/proj/a-v2.ifc' });
    await writer.idle();
    assertEq(current(), ['/proj/a-v2.ifc', '/proj/b.ifc'], 'oud pad weg');

    useAppStore.getState().closeDocument(second);
    await writer.idle();
    assertEq(current(), ['/proj/a-v2.ifc'], 'na sluiten');

    useAppStore.setState({ siteFileId: 'f-9' });
    await writer.idle();
    assertEq(current(), [], 'site-bestand telt niet');
  } finally {
    unsubscribe();
  }
});

await run();
