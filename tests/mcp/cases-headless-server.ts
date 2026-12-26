import { makeBands } from '@/utils/effectiveWorkTime';
import { createHash } from 'node:crypto';
import { test as registerTest, assert, assertEq, run } from './harness';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { ReadBuffer, serializeMessage } from '@modelcontextprotocol/sdk/shared/stdio.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { listCommands } from '@/commands/registry';
import { execute } from '@/commands/execute';
import { LIST_REPORT_TYPES } from '@/services/print/tableReportPdf';
import type { CommandContext } from '@/commands/command';
import { COMMAND_TOOLS, SEARCH_TOOL, RUN_TOOL } from '@/services/mcp/commandTools';
import { MCP_INSTRUCTIONS, MCP_SERVER_NAME, MCP_SERVER_VERSION, DEFAULT_PROTOCOL_VERSION } from '@/services/mcp/dispatcher';
import { AGENT_GUIDE_PATH, AGENT_SKILLS, readingText, skillAssetPath } from '@/commands/guide';
import { createHeadlessHost, headlessInstructions } from '../../headless/mcp-server/src/host';
import { startHttpTransport } from '../../headless/mcp-server/src/http';
import { createAppLock } from '../../headless/mcp-server/src/appLock';
import { checkoutReportFiles } from '../../headless/mcp-server/src/reportFiles';
import { createNodeFileFs, isInside, ScopeEscapeError, type NodeFsPhase } from '../../headless/mcp-server/src/nodeFs';
import { ByteWriteError } from '@/services/fileAccess/byteWrite';
import { createAppStoreContext } from '@/state/appStoreFactory';
import { parseOpenedFile } from '@/services/formatRegistry';
import { writeMSPDI } from '@/services/msproject/mspdiWriter';
import { writeP6XML } from '@/services/p6/p6xmlWriter';
import { writeCSV } from '@/services/csv/csvWriter';
import { externalClientChecks, connectClient, type AppProbe } from './externalClient';
import {
  foreignCorpus, foreignWorkMethodSource, ownCorpus, slotCaseLabel, slotCaseSpecs, slotCorpus, slotValueIn,
  REVIEW_WORK_METHOD,
} from './headlessCorpus';
import { IFC_SLOT_TABLES } from '@/services/ifc/ifcSlotTables';
import { PSET } from '@/services/ifc/ifcPsets';

// Lokaal alleen bronproeven; de zelfstandige bundel en CLI draaien volledig in CI.
function test(name: string, fn: () => void | Promise<void>): void {
  if (process.env.OPS_HEADLESS_SOURCE_ONLY === '1' && name.startsWith('B')) return;
  registerTest(name, fn);
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PUBLIC = join(ROOT, 'public');
const EXAMPLE = join(PUBLIC, 'examples', '10-villa-wassenaar.ifc');
const appVersion = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version as string;
const tmp = mkdtempSync(join(tmpdir(), 'ops-headless-mcp-'));
const TOKEN = 'b'.repeat(64);
const FOREIGN_FIXTURES = join(ROOT, 'tests/fixtures/ifc-foreign');
const withExternPset = (own: string) => own.replace('ENDSEC;\nEND-ISO-10303-21;',
  "#99001=IFCPROPERTYSINGLEVALUE('ExternVeld',$,IFCTEXT('behouden'),$);\n" +
  "#99002=IFCPROPERTYSET('0abcdefghijkmnopqrstuv',$,'ExternPset',$,(#99001));\nENDSEC;\nEND-ISO-10303-21;");

function publicAssets(): Record<string, string> {
  const assets: Record<string, string> = {};
  for (const rel of [AGENT_GUIDE_PATH, ...AGENT_SKILLS.map((s) => skillAssetPath(s.name))]) {
    assets[rel] = readFileSync(join(PUBLIC, rel), 'utf8');
  }
  return assets;
}


/** JSON met gesorteerde sleutels: de SDK-client valideert `tools/list` met zod en zet de sleutels van een
 *  object daarbij in een andere volgorde. De inhoud moet gelijk zijn, de volgorde van sleutels niet. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value as object).sort().map((k) => [k, canonical((value as Record<string, unknown>)[k])]));
  }
  return value;
}

interface Outcome { isError: boolean; s: Record<string, any> }
async function call(client: Client, command: string, params: Record<string, unknown> = {}): Promise<Outcome> {
  const res = await client.callTool({ name: RUN_TOOL, arguments: { commands: [{ command, params }] } }, undefined, { timeout: 60_000 });
  const ran = (res.structuredContent ?? {}) as Record<string, any>;
  return { isError: res.isError === true, s: ran.results?.[0] ?? ran };
}
async function commandList(client: Client): Promise<unknown> {
  const res = await client.callTool({ name: SEARCH_TOOL, arguments: {} }, undefined, { timeout: 60_000 });
  const listed = (res.structuredContent ?? {}) as Record<string, any>;
  assert(res.isError !== true && listed.ok === true, `${SEARCH_TOOL} faalde: ${JSON.stringify(listed).slice(0, 400)}`);
  return listed.names;
}
async function ok(client: Client, name: string, args: Record<string, unknown> = {}): Promise<any> {
  const r = await call(client, name, args);
  assert(!r.isError && r.s.ok === true, `${name} faalde: ${JSON.stringify(r.s).slice(0, 600)}`);
  return r.s.data;
}
async function refused(client: Client, name: string, args: Record<string, unknown>, code: string, label: string): Promise<Outcome> {
  const r = await call(client, name, args);
  assert(r.isError, `${label}: verwacht een weigering, kreeg ${JSON.stringify(r.s).slice(0, 400)}`);
  assertEq(r.s.code, code, `${label}: foutcode`);
  return r;
}

// --- A. In proces: host + HTTP-transport met de bridgecontroles ----------------------------------

const rootA = join(tmp, 'root-a');
mkdirSync(rootA);
const dataA = join(tmp, 'data-a');
// Een lege registermap: de echte map van de app op deze machine telt in de test niet mee.
const host = await createHeadlessHost({
  root: rootA, dataDir: dataA, backup: true, readOnly: false, assets: publicAssets(), reportFiles: checkoutReportFiles(ROOT),
  discoveryDirs: [join(tmp, 'geen-register')],
});
const httpA = await startHttpTransport({
  token: TOKEN, port: 0, buildContext: host.buildContext, handleMessage: host.handleMessage,
});
const app = host.app;
const probe: AppProbe = {
  taskCount: async () => app.store.getState().tasks.length,
  undo: async () => { app.store.getState().undo(); },
  setSafety: async (flags) => { app.store.getState().setUI(flags); },
  newDocument: async () => app.store.getState().newDocument(),
  closeDocument: async (id) => { app.store.getState().closeDocument(id); },
  switchDocument: async (id) => { app.store.getState().switchDocument(id); },
  restartBridge: async () => { httpA.restart(); },
};
const checks = externalClientChecks({
  url: httpA.url,
  token: TOKEN,
  probe,
  expected: {
    name: MCP_SERVER_NAME,
    version: MCP_SERVER_VERSION,
    protocolVersion: DEFAULT_PROTOCOL_VERSION,
    instructions: `${MCP_INSTRUCTIONS}\n${headlessInstructions(host.root)}`,
    tools: COMMAND_TOOLS.map((t) => ({ name: t.name, annotations: t.annotations })),
  },
});
for (const check of checks) test(`A in proces (HTTP, bridgecontract): ${check.name}`, check.fn);

// --- A1. Het slot: register van open bestanden in de desktop-app (#730) ------------------------------
// De echte slotfunctie (`createAppLock`) in de echte bestandstoegang, met een tijdelijke registermap.

/** Pid van een kindproces dat al gestopt is: aantoonbaar dood. */
function deadPid(): number {
  const r = spawnSync(process.execPath, ['-e', ''], { encoding: 'utf8' });
  assert(typeof r.pid === 'number' && r.pid > 0, 'kindproces gestart');
  return r.pid!;
}
const registerText = (pid: number, files: string[]) =>
  JSON.stringify({ formatVersion: 1, pid, appVersion: '2026.44.1', updatedAt: '2026-10-29T08:00:00.000Z', files });

test('A1 slot: zolang de app draait geen bestaand bestand vervangen, lezen mag; nieuw bestand, dood pid, .tmp, slug en onbruikbare registers', async () => {
  const lockRoot = join(tmp, 'lock-root');
  const regDir = join(tmp, 'lock-reg');
  mkdirSync(lockRoot, { recursive: true });
  mkdirSync(regDir);
  const open = join(lockRoot, 'open.ifc');
  const other = join(lockRoot, 'ander.ifc');
  writeFileSync(open, ORIGINAL);
  const reg = (name: string, text: string) => writeFileSync(join(regDir, name), text);
  const clear = () => { for (const f of readdirSync(regDir)) rmSync(join(regDir, f)); };
  let fresh = 0;
  const newFile = () => join(lockRoot, `nieuw-${++fresh}.ifc`);
  // Een niet-bestaande map in de lijst is geen fout.
  const fs = await createNodeFileFs(lockRoot, createAppLock([join(tmp, 'lock-bestaat-niet'), regDir]));
  const refusedWrite = async (p: string, label: string, text: string) => {
    let caught: unknown = null;
    try { await fs.writeTextFile(p, 'NIEUW'); } catch (e) { caught = e; }
    assert(caught instanceof ScopeEscapeError, `${label}: verwacht SCOPE, kreeg ${String(caught)}`);
    assert(String((caught as Error).message).includes(text), `${label}: tekst ${String((caught as Error).message)}`);
  };
  const running = 'does not replace the existing file';
  const isOpen = 'is open in the Open Planner Studio desktop app';
  const noneAtAll = 'the server writes no file at all';

  // Geen register: vrij.
  await fs.writeTextFile(other, 'A');
  // Geldig register van een levende app: geen bestaand bestand, ook niet een dat niet in het register staat
  // (het register loopt achter op wat de app net opende).
  reg('open-files.json', registerText(process.pid, [open]));
  await refusedWrite(open, 'open bestand', running);
  assertEq(readFileSync(open, 'utf8'), ORIGINAL, 'open bestand byte-gelijk');
  assertEq(tmpFiles(lockRoot), [], 'geen halffabricaat');
  await refusedWrite(other, 'ander bestaand bestand', running);
  assertEq(readFileSync(other, 'utf8'), 'A', 'ander bestand byte-gelijk');
  assertEq(await fs.readTextFile(open), ORIGINAL, 'lezen van het open bestand mag');
  assertEq(await fs.confine!(open), null, 'confine (lezen) kent geen slot');
  symlinkSync(open, join(lockRoot, 'alias.ifc'));
  await refusedWrite(join(lockRoot, 'alias.ifc'), 'symlink naar het open bestand', running);
  const created = newFile();
  await fs.writeTextFile(created, 'B');
  assertEq(readFileSync(created, 'utf8'), 'B', 'nieuw bestand geschreven');
  // Dood pid: het register is achtergebleven.
  clear();
  reg('open-files.json', registerText(deadPid(), [open]));
  await fs.writeTextFile(open, ORIGINAL);
  // Onbruikbaar register met levend pid, en zonder pid: niets wordt geschreven; met dood pid wel.
  clear();
  reg('open-files.json', JSON.stringify({ formatVersion: 2, pid: process.pid, files: [] }));
  await refusedWrite(newFile(), 'onbruikbaar, levend pid', noneAtAll);
  assertEq(await fs.readTextFile(other), 'A', 'lezen blijft mogen bij refuse-all');
  clear();
  reg('open-files.json', '{ kapot');
  await refusedWrite(newFile(), 'onbruikbaar, geen pid', noneAtAll);
  clear();
  reg('open-files.json', JSON.stringify({ formatVersion: 2, pid: deadPid() }));
  await fs.writeTextFile(other, 'C');
  // Een halffabricaat telt niet; een dev-register (`open-files.<slug>.json`) wel.
  clear();
  reg('open-files.json.4f2a.tmp', '{ kapot');
  await fs.writeTextFile(other, 'D');
  reg('open-files.wt-3007.json', registerText(process.pid, []));
  await refusedWrite(other, 'dev-register met slug, leeg', running);
  // Registerpad en doel bestaan allebei niet en zijn gelijk (een open document waarvan het bestand weg is);
  // ook in een map die nog niet bestaat.
  clear();
  reg('open-files.json', registerText(process.pid, [join(lockRoot, 'weg.ifc'), join(lockRoot, 'nieuw', 'weg.ifc')]));
  await refusedWrite(join(lockRoot, 'weg.ifc'), 'beide niet bestaand, gelijk', isOpen);
  await refusedWrite(join(lockRoot, 'nieuw', 'weg.ifc'), 'beide niet bestaand, ontbrekende map', isOpen);
  assert(!existsSync(join(lockRoot, 'weg.ifc')) && !existsSync(join(lockRoot, 'nieuw')), 'niets aangemaakt');
  await fs.writeTextFile(join(lockRoot, 'nieuw', 'anders.ifc'), 'E');
  // Onzekere identiteit van een registerpad (dode link): ook een nieuw bestand weigeren.
  clear();
  symlinkSync(join(tmp, 'lock-nergens.ifc'), join(tmp, 'lock-dode-link.ifc'));
  reg('open-files.json', registerText(process.pid, [join(tmp, 'lock-dode-link.ifc')]));
  await refusedWrite(newFile(), 'dode link in het register', 'cannot establish the identity');
  // Een registermap die bestaat maar niet te lezen is: weigeren (als root is elke map leesbaar).
  clear();
  if (process.getuid?.() !== 0) {
    chmodSync(regDir, 0o000);
    try {
      await refusedWrite(newFile(), 'onleesbare registermap', noneAtAll);
    } finally {
      chmodSync(regDir, 0o700);
    }
  }
  await fs.writeTextFile(other, 'F');
  assertEq(readFileSync(other, 'utf8'), 'F', 'na opruimen weer vrij (opnieuw gelezen per schrijfactie)');
});

// --- A2. Bestandstoegang met haken (review PR #572, bevindingen 1, 2 en 4) ---------------------------
// Fouten en mapwissels op een exact moment zijn alleen met een haak in hetzelfde proces te maken. Het
// is dezelfde module die in `server.mjs` gebundeld zit (`headless/mcp-server/src/nodeFs.ts`).

const fsRoot = join(tmp, 'fs-root');
const fsOutside = join(tmp, 'fs-buiten');
const ORIGINAL = 'ISO-10303-21;\n/* origineel */\n';
const tmpFiles = (dir: string) => readdirSync(dir).filter((f) => f.endsWith('.tmp'));

async function expectReject(promise: Promise<unknown>, label: string, isScope = false): Promise<void> {
  let caught: unknown = null;
  try { await promise; } catch (e) { caught = e; }
  assert(caught !== null, `${label}: verwacht een fout`);
  if (isScope) assert(caught instanceof ScopeEscapeError, `${label}: verwacht een scopeweigering, kreeg ${String(caught)}`);
}

test('A2 bevinding 1: schrijf- en rename-fout laten het origineel byte-gelijk, ook via een link binnen de werkmap', async () => {
  mkdirSync(fsRoot, { recursive: true });
  writeFileSync(join(fsRoot, 'plan.ifc'), ORIGINAL);
  symlinkSync(join(fsRoot, 'plan.ifc'), join(fsRoot, 'link.ifc'));
  for (const phase of ['write', 'rename'] as const) {
    for (const name of ['plan.ifc', 'link.ifc']) {
      const fs = await createNodeFileFs(fsRoot, undefined, {
        fault: (p) => { if (p === phase) throw new Error(`nagebootste ${p}-fout`); },
      });
      await expectReject(fs.writeTextFile(join(fsRoot, name), 'NIEUW'), `${phase}-fout via ${name}`);
      assertEq(readFileSync(join(fsRoot, 'plan.ifc'), 'utf8'), ORIGINAL, `${phase}-fout via ${name}: origineel byte-gelijk`);
      assertEq(tmpFiles(fsRoot), [], `${phase}-fout via ${name}: halffabricaat opgeruimd`);
    }
  }
  // Zonder fout: via de link wordt het ECHTE doel atomair vervangen en blijft de link een link.
  const fs = await createNodeFileFs(fsRoot);
  await fs.writeTextFile(join(fsRoot, 'link.ifc'), 'NIEUW');
  assert(lstatSync(join(fsRoot, 'link.ifc')).isSymbolicLink(), 'de link blijft een link');
  assertEq(readFileSync(join(fsRoot, 'plan.ifc'), 'utf8'), 'NIEUW', 'het echte doel is vervangen');
  writeFileSync(join(fsRoot, 'plan.ifc'), ORIGINAL);
});

test('A2 nieuwe naam als bytes: exclusief en atomair, ook als het doel vlak voor de plaatsing verschijnt', async () => {
  mkdirSync(fsRoot, { recursive: true });
  const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from('ISO-10303-21;\n'), 0xe9, 0x0a]);
  const createNew = async (promise: Promise<void>, label: string) => {
    let caught: unknown = null;
    try { await promise; } catch (e) { caught = e; }
    assert(caught instanceof ByteWriteError && caught.reason === 'create-new', `${label}: verwacht create-new, kreeg ${String(caught)}`);
  };
  const fs = await createNodeFileFs(fsRoot);
  const fresh = join(fsRoot, 'nieuw', 'bytes.ifc');
  await fs.writeNewUserBytes!(fresh, bytes);
  assert(readFileSync(fresh).equals(Buffer.from(bytes)), 'de bytes staan ongewijzigd op de nieuwe naam');
  assertEq([lstatSync(fresh).nlink, tmpFiles(join(fsRoot, 'nieuw'))], [1, []], 'één naam, geen halffabricaat');
  const existing = join(fsRoot, 'bestaand-bytes.ifc');
  writeFileSync(existing, ORIGINAL);
  await createNew(fs.writeNewUserBytes!(existing, bytes), 'bestaand doel');
  assertEq(readFileSync(existing, 'utf8'), ORIGINAL, 'bestaand doel: byte-gelijk');
  const late = join(fsRoot, 'laat.ifc');
  const racing = await createNodeFileFs(fsRoot, undefined, {
    afterCheck: (phase) => { if (phase === 'commit') writeFileSync(late, 'VAN EEN ANDER'); },
  });
  await createNew(racing.writeNewUserBytes!(late, bytes), 'doel verschijnt vlak voor de plaatsing');
  assertEq([readFileSync(late, 'utf8'), tmpFiles(fsRoot)], ['VAN EEN ANDER', []], 'het bestand van een ander blijft staan, geen halffabricaat');
  for (const phase of ['write', 'rename'] as const) {
    const target = join(fsRoot, `fout-${phase}.ifc`);
    const failing = await createNodeFileFs(fsRoot, undefined, { fault: (p) => { if (p === phase) throw new Error(`nagebootste ${p}-fout`); } });
    await expectReject(failing.writeNewUserBytes!(target, bytes), `${phase}-fout`);
    assertEq([existsSync(target), tmpFiles(fsRoot)], [false, []], `${phase}-fout: niets geschreven, halffabricaat opgeruimd`);
  }
  for (const name of ['laat.ifc', 'bestaand-bytes.ifc']) unlinkSync(join(fsRoot, name));
  rmSync(join(fsRoot, 'nieuw'), { recursive: true });
});

test('A2 bevinding 2: een map die tussen controle en operatie een link naar buiten wordt, wordt geweigerd', async () => {
  mkdirSync(fsOutside, { recursive: true });
  writeFileSync(join(fsOutside, 'plan.ifc'), 'GEHEIM');
  /** Vervang `<root>/sub` door een link naar buiten, op het gekozen moment. */
  let swaps = 0;
  const swapAt = (when: NodeFsPhase) => (phase: NodeFsPhase) => {
    if (phase !== when) return;
    renameSync(join(fsRoot, 'sub'), join(fsRoot, `sub-weg-${when}-${++swaps}`));
    symlinkSync(fsOutside, join(fsRoot, 'sub'), 'dir');
  };
  const reset = () => {
    rmSync(join(fsRoot, 'sub'), { recursive: true, force: true });
    mkdirSync(join(fsRoot, 'sub'));
    writeFileSync(join(fsRoot, 'sub', 'plan.ifc'), ORIGINAL);
  };
  // Route A van review ronde 2 is de wissel op 'realpath': `realpath` zag de map binnen, de `stat`-
  // aanroepen daarna zien al het bestand BUITEN (en leggen die identiteit vast).
  for (const when of ['realpath', 'open'] as const) {
    reset();
    const reader = await createNodeFileFs(fsRoot, undefined, { afterCheck: swapAt(when) });
    await expectReject(reader.readTextFile(join(fsRoot, 'sub', 'plan.ifc')), `lezen na mapwissel (${when})`, true);
  }
  for (const when of ['realpath', 'create', 'rename'] as const) {
    reset();
    const writer = await createNodeFileFs(fsRoot, undefined, { afterCheck: swapAt(when) });
    await expectReject(writer.writeTextFile(join(fsRoot, 'sub', 'plan.ifc'), 'NIEUW'), `schrijven na mapwissel (${when})`, true);
    assertEq(readFileSync(join(fsOutside, 'plan.ifc'), 'utf8'), 'GEHEIM', `${when}: het bestand buiten is niet overschreven`);
    assertEq(readdirSync(fsOutside), ['plan.ifc'], `${when}: buiten de werkmap staat niets nieuws`);
  }
  {
    // Ook `exists`/`stat` (de aliascontrole van de export) geven bij route A geen gegevens van buiten.
    reset();
    const prober = await createNodeFileFs(fsRoot, undefined, { afterCheck: swapAt('realpath') });
    await expectReject(prober.stat(join(fsRoot, 'sub', 'plan.ifc')), 'stat na mapwissel (realpath)', true);
  }
  rmSync(join(fsRoot, 'sub'), { recursive: true, force: true });
});

test('A2 bevinding 2, route B: een map die mét het halffabricaat naar buiten verhuist, krijgt geen rename', async () => {
  // Route B van review ronde 2: de gecontroleerde map verhuist mét het halffabricaat naar buiten en er
  // komt een link terug. Map en halffabricaat houden hun identiteit; alleen de ligging verandert.
  const away = join(tmp, 'fs-buiten-b');
  mkdirSync(away, { recursive: true });
  const moveOutAt = (when: NodeFsPhase, to: string) => (phase: NodeFsPhase) => {
    if (phase !== when) return;
    renameSync(join(fsRoot, 'sub'), to);
    symlinkSync(to, join(fsRoot, 'sub'), 'dir');
  };
  const reset = () => {
    rmSync(join(fsRoot, 'sub'), { recursive: true, force: true });
    mkdirSync(join(fsRoot, 'sub'));
    writeFileSync(join(fsRoot, 'sub', 'plan.ifc'), ORIGINAL);
  };
  // Verhuizing vóór de laatste controle (het moment uit de review): geen rename, origineel ongewijzigd.
  reset();
  const movedB = join(away, 'sub-b');
  const writer = await createNodeFileFs(fsRoot, undefined, { afterCheck: moveOutAt('rename', movedB) });
  await expectReject(writer.writeTextFile(join(fsRoot, 'sub', 'plan.ifc'), 'NIEUW'), 'route B: schrijven', true);
  assertEq(readFileSync(join(movedB, 'plan.ifc'), 'utf8'), ORIGINAL, 'route B: het bestand in de verhuisde map is niet vervangen');
  assertEq(readdirSync(movedB), ['plan.ifc'], 'route B: het halffabricaat is opgeruimd');
  // Ook bij lezen: verhuist de map tijdens het openen naar buiten, dan geeft de server niets terug.
  reset();
  const movedRead = join(away, 'sub-lezen');
  const reader = await createNodeFileFs(fsRoot, undefined, { afterCheck: moveOutAt('open', movedRead) });
  await expectReject(reader.readTextFile(join(fsRoot, 'sub', 'plan.ifc')), 'route B: lezen', true);
  // De resterende grens, eerlijk getest: een verhuizing NA de laatste controle en vóór de rename kan de
  // server niet tegenhouden. Hij merkt het direct erna en meldt een fout; de rename gebeurde in de
  // verhuisde map (hetzelfde map-object dat binnen lag), niet via een pad naar een andere map.
  reset();
  const movedLate = join(away, 'sub-laat');
  const late = await createNodeFileFs(fsRoot, undefined, { afterCheck: moveOutAt('commit', movedLate) });
  let lateError: unknown = null;
  try { await late.writeTextFile(join(fsRoot, 'sub', 'plan.ifc'), 'NIEUW'); } catch (e) { lateError = e; }
  assert(lateError instanceof ScopeEscapeError && lateError.message.includes('moved out of the working folder'),
    `laat: verwacht de melding over een verhuisde map, kreeg ${String(lateError)}`);
  assertEq(readdirSync(away).sort(), ['sub-b', 'sub-laat', 'sub-lezen'], 'laat: buiten staat alleen wat de test zelf verhuisde');
  rmSync(join(fsRoot, 'sub'), { recursive: true, force: true });
});

test('A2 bevinding 4: paden die alleen in hoofdletters verschillen tellen niet als binnen', async () => {
  assertEq([isInside('/data/Plans', '/data/Plans/x.ifc'), isInside('/data/Plans', '/data/plans/x.ifc'),
    isInside('/data/Plans', '/data/PlansX/x.ifc'), isInside('C:\\Plans', 'c:\\plans\\x.ifc', '\\')],
  [true, false, false, false], 'exacte vergelijking, ook in Windows-vorm');
  const upper = join(tmp, 'Hoofd');
  const lower = join(tmp, 'hoofd');
  mkdirSync(upper);
  mkdirSync(lower);
  writeFileSync(join(lower, 'geheim.ifc'), 'GEHEIM');
  symlinkSync(lower, join(upper, 'naar-kleine-letters'), 'dir');
  const fs = await createNodeFileFs(upper);
  const reason = await fs.confine!(join(upper, 'naar-kleine-letters', 'geheim.ifc'));
  assert(reason !== null && reason.includes('outside the working folder'), `link naar de map met kleine letters: ${reason}`);
});

test('A doelbescherming: model en externe pset blijven bytegelijk zonder draaiende app', async () => {
  const { client } = await connectClient(httpA.url, { Authorization: `Bearer ${TOKEN}` });
  try {
    const own = readFileSync(EXAMPLE, 'utf8');
    const foreign = withExternPset(own);
    writeFileSync(join(rootA, 'eigen-bron.ifc'), own);
    await ok(client, 'file.open', { path: join(rootA, 'eigen-bron.ifc') });
    for (const [name, bytes] of [
      ['model', readFileSync(join(ROOT, 'tests/fixtures/ifc-foreign/model-ifc4.ifc'))],
      ['externe-pset', Buffer.from(foreign)],
      ['onleesbaar-step', Buffer.from('ISO-10303-21;\nHEADER;\nENDSEC;\nEND-ISO-10303-21;\n')],
      ['eigen-planning-met-bom', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(own)])],
    ] as const) {
      const target = join(rootA, `${name}.ifc`);
      writeFileSync(target, bytes);
      const alias = join(rootA, `${name}-link.ifc`);
      symlinkSync(target, alias);
      for (const path of [target, alias]) {
        await refused(client, 'file.export', { path, overwrite: true }, 'VALIDATION', name);
        assert(readFileSync(target).equals(bytes), `${name}: geen byte gewijzigd`);
      }
    }
    for (const name of ['eigen-doel.ifc', 'nieuw-doel.ifc']) {
      const path = join(rootA, name);
      if (name.startsWith('eigen')) writeFileSync(path, own);
      await ok(client, 'file.export', { path, overwrite: true });
      assert(readFileSync(path, 'utf8').includes('IFCTASK('), `${name}: geschreven`);
    }
  } finally { await client.close(); }
});

test('A opslaan zonder venster: eigen bestand, gewijzigd op schijf, opslaan als, door een assistent en wat alleen de app kan', async () => {
  const person = (): CommandContext => ({ ...host.buildContext(), by: 'person' });
  const run = (id: string, params: Record<string, unknown> = {}, ctx: CommandContext = person()) => execute(id, params, ctx);
  const file = join(rootA, 'opslaan.ifc');
  copyFileSync(EXAMPLE, file);
  assert((await run('file.open', { path: file })).ok, 'geopend');
  assert((await run('task.add', { tasks: [{ tempId: 'tmp-1', name: 'Zonder venster opgeslagen' }] })).ok, 'taak toegevoegd');
  const saved = await run('file.save');
  assert(saved.ok, `opgeslagen: ${JSON.stringify(saved).slice(0, 400)}`);
  assert(readFileSync(file, 'utf8').includes('Zonder venster opgeslagen'), 'de taak staat in het bestand');
  assertEq(app.store.getState().isDirty, false, 'het document is opgeslagen');

  assert((await run('task.add', { tasks: [{ tempId: 'tmp-2', name: 'Niet over het andere werk heen' }] })).ok, 'tweede taak');
  const register = join(tmp, 'geen-register');
  mkdirSync(register, { recursive: true });
  writeFileSync(join(register, 'open-files.json'), registerText(process.pid, [file]));
  const whileAppRuns = await run('file.save');
  rmSync(join(register, 'open-files.json'));
  assert(!whileAppRuns.ok && JSON.stringify(whileAppRuns).includes('does not replace the existing file'),
    `zolang de app draait: geweigerd, kreeg ${JSON.stringify(whileAppRuns).slice(0, 400)}`);
  const other = readFileSync(file, 'utf8').replace('Zonder venster opgeslagen', 'Ander programma');
  writeFileSync(file, other);
  const stale = await run('file.save');
  assert(!stale.ok && JSON.stringify(stale).includes('notices'), `daarna in de app gewijzigd: geweigerd, kreeg ${JSON.stringify(stale).slice(0, 400)}`);
  assertEq(readFileSync(file, 'utf8'), other, 'het werk van de app staat er nog');

  const copy = join(rootA, 'opslaan-als.ifcx');
  const savedAs = await run('file.saveAs', { path: copy });
  assert(savedAs.ok, `opgeslagen als: ${JSON.stringify(savedAs).slice(0, 400)}`);
  assert(readFileSync(copy, 'utf8').includes('Niet over het andere werk heen'), 'de nieuwe file heeft de tweede taak');
  assertEq([app.store.getState().filePath, app.store.getState().fileFormat, app.store.getState().isDirty], [copy, 'ifcx', false], 'verder in het nieuwe bestand');
  assert((await run('task.add', { tasks: [{ tempId: 'tmp-3', name: 'Weer in de IFCX' }] })).ok, 'derde taak');
  assert((await run('file.save')).ok, 'de IFCX opgeslagen');
  assert(readFileSync(copy, 'utf8').includes('Weer in de IFCX'), 'de derde taak staat in de IFCX');

  const taken = await run('file.saveAs', { path: file });
  assert(!taken.ok && taken.code === 'VALIDATION', 'een bestaand bestand wordt zonder app niet vervangen');
  assertEq(readFileSync(file, 'utf8'), other, 'nog steeds onaangeroerd');
  assert((await run('task.add', { tasks: [{ tempId: 'tmp-4', name: 'Door de assistent opgeslagen' }] })).ok, 'vierde taak');
  const byAssistant = await run('file.save', {}, host.buildContext());
  assert(byAssistant.ok, `een assistent slaat het eigen bestand op: ${JSON.stringify(byAssistant).slice(0, 400)}`);
  assert(readFileSync(copy, 'utf8').includes('Door de assistent opgeslagen'), 'de vierde taak staat in de IFCX');

  const foreign = join(rootA, 'opslaan-model.ifc');
  copyFileSync(join(FOREIGN_FIXTURES, 'model-ifc4.ifc'), foreign);
  assert((await run('file.open', { path: foreign })).ok, 'model geopend');
  const model = await run('file.save');
  assert(!model.ok && model.error.includes('another program'), `een bestand met een gebouwmodel slaat alleen de app op: ${JSON.stringify(model).slice(0, 300)}`);
});

test('A rapport zonder venster: elk rapport als PDF, in elke taal van de app, alleen naar een nieuwe naam', async () => {
  const run = (id: string, params: Record<string, unknown> = {}) => execute(id, params, host.buildContext());
  const file = join(rootA, 'rapport.ifc');
  copyFileSync(EXAMPLE, file);
  assert((await run('file.open', { path: file })).ok, 'geopend');
  for (const language of [undefined, 'nl', 'ar'] as const) {
    const target = join(rootA, `rapport-${language ?? 'standaard'}.pdf`);
    const made = await run('report.pdf', { path: target, ...(language ? { language } : {}) });
    assert(made.ok, `PDF in ${language ?? 'de standaardtaal'}: ${JSON.stringify(made).slice(0, 400)}`);
    assertEq((made as { data: { language: string } }).data.language, language ?? 'en', 'de taal van het rapport');
    const bytes = readFileSync(target);
    assert(bytes.subarray(0, 5).toString() === '%PDF-' && bytes.length > 10_000, `een PDF van ${bytes.length} bytes`);
  }
  for (const report of LIST_REPORT_TYPES) {
    const target = join(rootA, `rapport-${report}.pdf`);
    const made = await run('report.pdf', { path: target, report });
    assert(made.ok, `${report} als PDF: ${JSON.stringify(made).slice(0, 400)}`);
    assert(readFileSync(target).subarray(0, 5).toString() === '%PDF-', `${report} is een PDF`);
  }
  const again = await run('report.pdf', { path: join(rootA, 'rapport-nl.pdf') });
  assert(!again.ok && again.code === 'VALIDATION', 'een bestaand bestand wordt niet vervangen');
  const notPdf = await run('report.pdf', { path: join(rootA, 'rapport.ifc') });
  assert(!notPdf.ok && notPdf.code === 'VALIDATION', 'alleen .pdf');
});

test('A export_ifc over het bestand van een ander open document weigert; het eigen bestand en een vrije naam niet', async () => {
  const { client } = await connectClient(httpA.url, { Authorization: `Bearer ${TOKEN}` });
  try {
    const fileA = join(rootA, 'open-a.ifc'), fileB = join(rootA, 'open-b.ifc');
    copyFileSync(join(PUBLIC, 'examples', '05-brugvervanging-n279.ifc'), fileA);
    copyFileSync(EXAMPLE, fileB);
    for (const path of [fileA, fileB]) await ok(client, 'file.open', { path });
    const open = app.store.getState().getOpenDocumentPayloads().map(d => d.payload.filePath);
    assert(open.includes(fileA) && open.includes(fileB), 'A en B staan allebei open');
    assertEq(app.store.getState().filePath, fileB, 'B is het actieve document');
    const before = readFileSync(fileA);
    const r = await refused(client, 'file.export', { path: fileA, overwrite: true }, 'VALIDATION', 'B naar A');
    assert(String(r.s.error).includes('another open document'), `de fout zegt waarom: ${r.s.error}`);
    assert(readFileSync(fileA).equals(before), 'A is bytegelijk');
    await ok(client, 'file.export', { path: fileB, overwrite: true });
    await ok(client, 'file.export', { path: join(rootA, 'open-vrij.ifc') });
    assert(readFileSync(join(rootA, 'open-vrij.ifc'), 'utf8').includes('IFCTASK('), 'een vrije naam: geschreven');
    assert(readFileSync(fileA).equals(before), 'A blijft bytegelijk');
  } finally { await client.close(); }
});

test('A een externe pset gaat mee naar een nieuwe naam; over de bron en een bestaande naam weigert de export', async () => {
  const { client } = await connectClient(httpA.url, { Authorization: `Bearer ${TOKEN}` });
  try {
    const sourceBytes = Buffer.from(withExternPset(readFileSync(EXAMPLE, 'utf8')));
    const source = join(rootA, 'extern-bron.ifc');
    writeFileSync(source, sourceBytes);
    const opened = await ok(client, 'file.open', { path: source });
    assertEq(opened.filePath, source, 'de bron is het bestand van het document');
    const kept = app.store.getState().ifcSource;
    assertEq([kept?.foreign, kept?.buildingModel, kept?.sha256], [true, false, createHash('sha256').update(sourceBytes).digest('hex')],
      'het document bewaart de bron met de externe pset');
    const leaf = app.store.getState().tasks.find(t => t.childIds.length === 0)!;
    await ok(client, 'task.update', { updates: [{ id: leaf.id, fields: { name: 'Hernoemd headless' } }] });

    const copy = join(rootA, 'extern-kopie.ifc');
    const exported = await ok(client, 'file.export', { path: copy });
    const written = readFileSync(copy);
    assertEq([exported.overwritten, exported.byteLength, exported.characters], [false, written.byteLength, undefined],
      'de export schrijft bytes naar de nieuwe naam');
    const text = written.toString('latin1');
    assert(text.includes("'ExternPset'") && text.includes("IFCTEXT('behouden')"), 'de externe pset staat in de uitvoer');
    assert(text.includes('Hernoemd headless'), 'de wijziging van de planning staat in de uitvoer');
    assertEq(readdirSync(rootA).filter(f => f.includes('.ops-')), [], 'geen hulpbestand');

    const again = await refused(client, 'file.export', { path: copy }, 'VALIDATION', 'dezelfde naam zonder overwrite');
    assert(String(again.s.error).includes('already exists'), `de bestaande naam: ${again.s.error}`);
    for (const target of [source, copy, join(rootA, 'eigen-bron.ifc')]) {
      const before = readFileSync(target);
      const r = await refused(client, 'file.export', { path: target, overwrite: true }, 'VALIDATION', `over ${target}`);
      assert(readFileSync(target).equals(before), `${target}: bytegelijk na ${r.s.error}`);
    }
    assert(readFileSync(source).equals(sourceBytes), 'de bron is bytegelijk');

    await ok(client, 'file.open', { path: copy });
    const reopened = app.store.getState();
    assert(reopened.ifcSource?.foreign === true && reopened.tasks.some(t => t.name === 'Hernoemd headless'),
      'de kopie opent opnieuw met de externe pset en de wijziging');
  } finally { await client.close(); }
});

test('A eigenschap (1136 ronde 1): elk vreemd stuk staat bytegelijk in de kopie, of de export weigert en er is geen kopie', async () => {
  const { client } = await connectClient(httpA.url, { Authorization: `Bearer ${TOKEN}` });
  const dir = join(rootA, 'eigenschap');
  mkdirSync(dir);
  const tally = { geschreven: 0, geweigerd: 0, nietGeopend: 0 };
  const byStand = new Map<string, number>();
  const broken: string[] = [];
  try {
    const all = [
      ...ownCorpus(ROOT).map(c => ({ name: c.name, bytes: c.bytes, pieces: [] as readonly string[], stand: c.stand as string | undefined,
        opens: c.opens, writes: c.opens && c.stand === 'eigen' })),
      ...foreignCorpus(ROOT).map(c => ({ name: c.name, bytes: c.bytes, pieces: c.pieces, stand: undefined as string | undefined,
        opens: true, writes: c.kept })),
    ];
    const expected = {
      geschreven: all.filter(c => c.opens && c.writes).length,
      geweigerd: all.filter(c => c.opens && !c.writes).length,
      nietGeopend: all.filter(c => !c.opens).length,
    };
    for (const [i, c] of all.entries()) {
      const source = join(dir, `${i}-bron.ifc`);
      const copy = join(dir, `${i}-kopie.ifc`);
      writeFileSync(source, c.bytes);
      const opened = await call(client, 'file.open', { path: source });
      if (opened.isError) {
        tally.nietGeopend++;
        if (c.opens) broken.push(`${c.name}: opent niet (${opened.s.code} ${String(opened.s.error).slice(0, 120)})`);
        continue;
      }
      if (!c.opens) broken.push(`${c.name}: opent, maar hoort niet te openen`);
      const exported = await call(client, 'file.export', { path: copy });
      const written = existsSync(copy) ? readFileSync(copy).toString('latin1') : null;
      const missing = written === null ? [] : c.pieces.filter(piece => !written.includes(piece));
      if (!exported.isError && written !== null && missing.length === 0) tally.geschreven++;
      else if (exported.isError && exported.s.code === 'VALIDATION' && written === null) tally.geweigerd++;
      else broken.push(`${c.name}: ${exported.isError ? exported.s.code : 'ok'}, kopie ${written === null ? 'ontbreekt' : `mist ${missing.length} vreemde regel(s)`}`);
      if (c.writes && exported.isError) broken.push(`${c.name}: hoort te schrijven, maar de export weigert (${exported.s.error})`);
      if (!c.writes && !exported.isError) broken.push(`${c.name}: hoort te weigeren, maar de export schreef`);
      if (!readFileSync(source).equals(c.bytes)) broken.push(`${c.name}: de bron veranderde`);
      const key = `${c.stand ?? 'vreemd'} ${exported.isError ? 'geweigerd' : 'geschreven'}`;
      byStand.set(key, (byStand.get(key) ?? 0) + 1);
    }
    console.log(`  eigenschap: ${all.length} bestanden, ${tally.geschreven} geschreven, ${tally.geweigerd} geweigerd, ${tally.nietGeopend} niet geopend`
      + ` (${[...byStand].map(([k, n]) => `${k} ${n}`).join(', ')})`);
    assertEq(broken, [], 'nooit ok met een vreemd stuk minder, nooit een kopie na een weigering, elk bestand in zijn stand');
    assertEq(tally, expected, 'de tellingen per uitkomst');
  } finally {
    await client.close();
  }
});

function filesBelow(dir: string): Map<string, string> {
  const found = new Map<string, string>();
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) for (const [p, v] of filesBelow(path)) found.set(p, v);
    else if (entry.isFile()) found.set(path, createHash('sha256').update(readFileSync(path)).digest('hex'));
  }
  return found;
}

test('A eigenschap (1136 ronde 3): elk slot uit de slottabel met een waarde van een ander programma komt terug in de kopie en de back-up, of er komt geen IFC', async () => {
  const { client } = await connectClient(httpA.url, { Authorization: `Bearer ${TOKEN}` });
  const dir = join(rootA, 'slots');
  mkdirSync(dir);
  const backups = join(dataA, 'ai-backups');
  try {
    const cases = slotCorpus(ROOT);
    const constantSlots = IFC_SLOT_TABLES.flatMap(t => t.slots.filter(s => s.soort === 'constant' || s.soortVreemd === 'constant').map(s => `${t.naam}.${s.key}`));
    const covered = new Set(cases.map(c => `${c.table.naam}.${c.slot.key}`));
    assertEq(constantSlots.filter(name => !covered.has(name)), [], 'elk constant slot uit de slottabel heeft een geval');
    assertEq(cases.map(slotCaseLabel), slotCaseSpecs().map(slotCaseLabel), 'een geval per slot en herkomst uit de tabel');
    const outcome = new Map<string, string>();
    const broken: string[] = [];
    for (const [i, c] of cases.entries()) {
      const label = slotCaseLabel(c);
      const source = join(dir, `${i}-bron.ifc`);
      const copy = join(dir, `${i}-kopie.ifc`);
      writeFileSync(source, c.bytes);
      const opened = await call(client, 'file.open', { path: source });
      if (opened.isError) {
        broken.push(`${label}: opent niet (${opened.s.code} ${String(opened.s.error).slice(0, 120)})`);
        continue;
      }
      const state = app.store.getState();
      const stand = state.foreignSourceMark?.sourceMissing ? 'stand 3' : state.ifcSource ? 'stand 2' : 'stand 1';
      const exported = await call(client, 'file.export', { path: copy });
      const written = existsSync(copy) ? readFileSync(copy, 'utf8') : null;
      if (!exported.isError && written !== null && slotValueIn(written, c) === c.value) outcome.set(label, `${stand} geschreven`);
      else if (exported.isError && exported.s.code === 'VALIDATION' && written === null) outcome.set(label, `${stand} geweigerd`);
      else broken.push(`${label}: ${exported.isError ? exported.s.code : 'ok'}, in de kopie ${written === null ? 'geen bestand' : String(slotValueIn(written, c))} in plaats van ${c.value}`);
      const before = filesBelow(backups);
      const leaf = app.store.getState().tasks.find(t => t.childIds.length === 0)!;
      const edited = await call(client, 'task.update', { updates: [{ id: leaf.id, fields: { name: 'Eerste wijziging' } }] });
      const fresh = [...filesBelow(backups).keys()].filter(p => !before.has(p));
      const envelope = edited.s.envelope ?? {};
      if (edited.isError) broken.push(`${label}: de taakwijziging faalt (${edited.s.code} ${String(edited.s.error).slice(0, 120)})`);
      else if (stand === 'stand 3') {
        if (!envelope.backupWithheld || envelope.backupCreated || fresh.length > 0) {
          broken.push(`${label}: stand 3, backupWithheld ${envelope.backupWithheld ? 'ja' : 'nee'}, ${fresh.length} nieuw bestand in de back-upmap`);
        }
      } else if (fresh.length === 1 && envelope.backupCreated && !envelope.backupWithheld) {
        const backup = readFileSync(fresh[0], 'utf8');
        const kept = stand === 'stand 2' ? backup.includes(PSET.RecoveryForeignSource) : slotValueIn(backup, c) === c.value;
        if (!kept) broken.push(`${label}: ${stand}, de back-up ${stand === 'stand 2' ? 'mist OPS_RecoveryForeignSource' : `heeft ${String(slotValueIn(backup, c))} in het slot`}`);
      } else broken.push(`${label}: ${stand}, ${fresh.length} nieuwe back-up(s), backupCreated ${String(envelope.backupCreated)}`);
      if (!readFileSync(source).equals(c.bytes)) broken.push(`${label}: de bron veranderde`);
    }
    const tally = new Map<string, number>();
    for (const value of outcome.values()) tally.set(value, (tally.get(value) ?? 0) + 1);
    console.log(`  slots: ${cases.length} gevallen uit ${IFC_SLOT_TABLES.length} slottabellen (${[...tally].sort().map(([k, n]) => `${k} ${n}`).join(', ')})`);
    console.log(`  geschreven met het slot: ${[...outcome].filter(([, v]) => v.endsWith('geschreven')).map(([k]) => k).join(', ')}`);
    assertEq(broken, [], 'nooit ok met een slot dat niet terugkomt, geen kopie na een weigering, geen back-up zonder het slot');
    assertEq(outcome.size, cases.length, 'elk geval heeft een uitkomst');
    assertEq(outcome.get('IfcTask.workMethod vreemd'), 'stand 3 geweigerd', 'het geval van de review: stand 3, geen IFC');
    assertEq(outcome.get('IfcTask.workMethod eigen'), 'stand 3 geweigerd', 'een werkwijze in een eigen taak: stand 3');
    assertEq(outcome.get('IfcTask.status vreemd'), 'stand 3 geweigerd', 'een status die de lezer niet draagt: stand 3');
    assertEq(outcome.get('IfcTask.name vreemd'), 'stand 1 geschreven', 'een naam die de lezer draagt: stand 1, met de naam');
  } finally {
    await client.close();
  }
});

test('A gebouwmodel: openen bewaart het model, een nieuwe naam krijgt het bytegelijk, een ongedragen wijziging weigert getypeerd', async () => {
  const { client } = await connectClient(httpA.url, { Authorization: `Bearer ${TOKEN}` });
  try {
    const model = readFileSync(join(FOREIGN_FIXTURES, 'eigen-plus-model.ifc'));
    const source = join(rootA, 'eigen-plus-model.ifc');
    writeFileSync(source, model);
    await ok(client, 'file.open', { path: source });
    assertEq(app.store.getState().ifcSource?.buildingModel, true, 'het model is bewaard');
    const copy = join(rootA, 'model-kopie.ifc');
    const exported = await ok(client, 'file.export', { path: copy });
    assertEq(exported.byteLength, model.byteLength, 'byteLength');
    assert(readFileSync(copy).equals(model), 'een ongewijzigde planning met model komt bytegelijk terug');

    const longer = async (name: string) => {
      const bytes = readFileSync(join(FOREIGN_FIXTURES, name));
      const path = join(rootA, name.replace(/^.*\//, ''));
      writeFileSync(path, bytes);
      await ok(client, 'file.open', { path });
      const task = app.store.getState().tasks.find(t => t.childIds.length === 0 && !t.isMilestone)!;
      const change = { updates: [{ id: task.id, fields: { duration: task.time.scheduleDuration + 1 } }] };
      if (name === 'bonsai-4d.ifc') {
        const kept = await call(client, 'task.update', change);
        assert(!kept.isError && kept.s.ok === true, `werktijden ontbreken: de wijziging blijft staan, kreeg ${JSON.stringify(kept.s).slice(0, 400)}`);
        const scheduleError = String(kept.s.envelope?.scheduleError);
        assert(scheduleError.includes(task.name) && scheduleError.includes('Werkweek'), 'de planfout noemt de taak en de kalender');
        assertEq(kept.s.envelope?.scheduleStale, true, 'de planning is niet herrekend');
        assertEq(app.store.getState().tasks.find(t => t.id === task.id)?.time.scheduleDuration, 6, 'de wijziging blijft staan');
        await ok(client, 'calendar.update', { calendars: [{
          id: app.store.getState().calendar.id, workTime: makeBands([1, 2, 3, 4, 5], [{ start: 540, end: 1020 }]),
        }] });
        assertEq(app.store.getState().tasks.find(t => t.id === task.id)?.time.earlyFinish, '2026-02-09T17:00', 'zes werkdagen eindigen maandag');
      }
      await ok(client, 'task.update', change);
      return { bytes, path };
    };
    await longer('bonsai-4d.ifc');
    const written = join(rootA, 'bonsai-kopie.ifc');
    await ok(client, 'file.export', { path: written });
    assert(existsSync(written), 'een langere taak in bonsai-4d.ifc schrijft, met het vreemde deel');
    const council = await longer('council/r6opus-twee-werkplannen.na.ifc');
    const target = join(rootA, 'r6opus-kopie.ifc');
    const r = await refused(client, 'file.export', { path: target }, 'VALIDATION', 'ongedragen wijziging');
    assert(String(r.s.error).includes('merge-needs-phase2') && String(r.s.error).includes('another format'), `de fout zegt waarom: ${r.s.error}`);
    assertEq(existsSync(target), false, 'er is niets geschreven');
    assert(readFileSync(council.path).equals(council.bytes), 'de bron is bytegelijk');
  } finally { await client.close(); }
});

test('A: afsluiten', async () => { await httpA.close(); });

// --- B. De gebouwde server, gekopieerd naar een lege map --------------------------------------------

const buildDir = join(tmp, 'build');
const runDir = join(tmp, 'run');
const work = join(tmp, 'werkmap');
const outside = join(tmp, 'buiten');
const dataB = join(tmp, 'data-b');
const server = join(runDir, 'server.mjs');

test('B: bouwen en de uitvoer naar een lege map buiten de repo kopiëren', () => {
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts/build-mcp-server.mjs'), '--out', buildDir], { cwd: ROOT, encoding: 'utf8' });
  assertEq(r.status, 0, `build:mcp-server faalde:\n${r.stdout}${r.stderr}`);
  cpSync(buildDir, runDir, { recursive: true });
  assertEq(readdirSync(runDir).sort(), ['LICENSE', 'LICENSE.GPL', 'README.md', 'THIRD-PARTY-NOTICES.md', 'package.json', 'server.mjs'], 'build-uitvoer');
  const pkg = JSON.parse(readFileSync(join(runDir, 'package.json'), 'utf8'));
  assertEq([pkg.version, pkg.bin?.['open-planner-mcp'], pkg.dependencies], [appVersion, './server.mjs', undefined], 'package.json');
  assert(!readFileSync(server, 'utf8').includes(ROOT), 'de bundel verwijst niet naar het repo-pad');
  mkdirSync(work);
  mkdirSync(outside);
  cpSync(EXAMPLE, join(work, 'villa.ifc'));
  writeFileSync(join(outside, 'geheim.ifc'), readFileSync(EXAMPLE, 'utf8'));
  symlinkSync(outside, join(work, 'link-naar-buiten'), 'dir');
  symlinkSync(join(outside, 'geheim.ifc'), join(work, 'geheim-link.ifc'));
  symlinkSync(join(outside, 'bestaat-niet.ifc'), join(work, 'dode-link.ifc'));
});

/** Een stdio-transport voor de SDK-client: de officiële framing (`ReadBuffer`/`serializeMessage`) rond
 *  een eigen `spawn` (de SDK-transport gebruikt `cross-spawn`, dat esbuild niet als ESM bundelt). */
class SpawnStdioTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;
  private child?: ChildProcessWithoutNullStreams;
  private buffer = new ReadBuffer();
  stderr = '';
  constructor(private args: string[], private env: Record<string, string> = {}, private fileSizeLimitKb?: number) {}
  async start(): Promise<void> {
    // Met een limiet start bash de server met `ulimit -f`: een te groot bestand schrijven breekt dan af,
    // zoals een volle schijf of een crash midden in het schrijven.
    const [cmd, argv] = this.fileSizeLimitKb === undefined
      ? [process.execPath, [server, ...this.args]]
      : ['/bin/bash', ['-c', `ulimit -f ${this.fileSizeLimitKb}; exec "$0" "$@"`, process.execPath, server, ...this.args]];
    this.child = spawn(cmd, argv, {
      cwd: work, env: { PATH: process.env.PATH ?? '', HOME: tmp, OPS_MCP_ROOT: work, ...this.env }, stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child.stderr.on('data', (d: Buffer) => { this.stderr += d.toString(); });
    this.child.stdin.on('error', () => { /* een gestopte server sluit zijn stdin; dat is geen testfout */ });
    this.child.stdout.on('data', (d: Buffer) => {
      this.buffer.append(d);
      for (let m = this.buffer.readMessage(); m; m = this.buffer.readMessage()) this.onmessage?.(m);
    });
    this.child.on('error', (e) => this.onerror?.(e));
    this.child.on('close', () => this.onclose?.());
  }
  async send(message: JSONRPCMessage): Promise<void> {
    await new Promise<void>((res) => { this.child!.stdin.write(serializeMessage(message), () => res()); });
  }
  async close(): Promise<void> {
    this.child?.stdin.end();
    // Ook een proces dat door een signaal stopte (exitCode null, signalCode gezet) is al dicht.
    await new Promise<void>((res) => {
      if (!this.child || this.child.exitCode !== null || this.child.signalCode !== null) res();
      else this.child.once('close', () => res());
    });
  }
}

async function stdioClient(args: string[], env: Record<string, string> = {}, fileSizeLimitKb?: number): Promise<{ client: Client; transport: SpawnStdioTransport }> {
  const transport = new SpawnStdioTransport(args, env, fileSizeLimitKb);
  const client = new Client({ name: 'ops-headless-test', version: '1.0.0' });
  try {
    await client.connect(transport);
  } catch (e) {
    throw new Error(`stdio-verbinding faalde: ${String(e)}\n${transport.stderr}`);
  }
  return { client, transport };
}

let stdio: Client;
let stdioTransport: SpawnStdioTransport;

test('B stdio: initialize, de twee tools en de opdrachtenlijst gelijk aan die van de app', async () => {
  ({ client: stdio, transport: stdioTransport } = await stdioClient(['--data-dir', dataB]));
  const { tools } = await stdio.listTools();
  assertEq(canonical(tools), canonical(COMMAND_TOOLS), 'tools/list = de twee tools van de app');
  assertEq(tools.map((t) => t.name), [SEARCH_TOOL, RUN_TOOL], 'dezelfde volgorde van tools');
  assertEq(await commandList(stdio), listCommands().map((c) => c.id), 'opdrachtenlijst = die van de app (geen uitzonderingen)');
  for (const { id } of listCommands()) {
    const res = await stdio.callTool({ name: SEARCH_TOOL, arguments: { search: id } }, undefined, { timeout: 60_000 });
    const listed = (res.structuredContent ?? {}) as { commands?: unknown[] };
    assertEq(canonical(listed.commands), canonical(listCommands().filter((c) => c.id === id)), `${id}: alleen dit command, met beschrijving, schema, needsApp en changes = die van de app`);
  }
});

test('B: commands --json geeft de launcher alle opdrachten met hun zoekwoorden, zonder een server te starten', () => {
  const r = spawnSync(process.execPath, [server, 'commands', '--json'], { encoding: 'utf8', env: { ...process.env, OPS_MCP_TRANSPORT: 'http' } });
  assertEq(r.status, 0, `exitcode, stderr: ${r.stderr.slice(0, 300)}`);
  const all = JSON.parse(r.stdout) as { app: string; name: string; version: string; commands: { id: string; keywords?: string[] }[] };
  assertEq([all.app, all.name, all.version], ['planner', 'Open Planner Studio', appVersion], 'wie het is');
  assertEq(all.commands.map((c) => c.id), listCommands().map((c) => c.id), 'dezelfde opdrachten als een assistent ziet');
  assert(all.commands.find((c) => c.id === 'calendar.update')?.keywords?.includes('holiday'), 'met de zoekwoorden');
  const none = spawnSync(process.execPath, [server, 'commands', '--search', 'zebra'], { encoding: 'utf8' });
  assert(none.status === 0 && none.stdout.includes('Nothing matches "zebra"') && none.stdout.includes('task'), `niets gevonden zegt dat, met de groepen: ${none.stdout}`);
});

test('B stdio: gids en beide skills komen uit de bundel (niets ontbreekt)', async () => {
  const data = await ok(stdio, 'guide.get', { part: 'goed-plannen' });
  assertEq(data.missing, undefined, 'niets ontbreekt');
  const guideFile = readFileSync(join(PUBLIC, AGENT_GUIDE_PATH), 'utf8');
  assertEq(data.guide, guideFile, 'gids = public/agent/planning-guide.md');
  const skills = await ok(stdio, 'guide.get', { part: 'skill' });
  assertEq(skills.missing, undefined, 'geen skill ontbreekt');
  assertEq(skills.skills.map((s: { name: string }) => s.name), AGENT_SKILLS.map((s) => s.name), 'beide skills');
  for (const s of skills.skills as { name: 'goed-plannen' | 'progress-update'; text: string }[]) {
    assertEq(s.text, readFileSync(join(PUBLIC, skillAssetPath(s.name)), 'utf8'), `skill ${s.name} = het bestand in public/`);
  }
  // Zonder `install` (standaard `guide`) is het antwoord leestekst (`readingText`, #818): zonder de eerste kop en
  // zonder lege regels.
  const read = await ok(stdio, 'guide.get', {});
  assertEq(read.guide, readingText(guideFile), 'gids = public/agent/planning-guide.md als leestekst');
  assert(guideFile.includes('\n\n') && !read.guide.includes('\n\n'), 'het bestand houdt zijn lege regels; het antwoord niet');
});

let firstTaskId = '';
let before: Array<{ name: string; start: string; end: string }> = [];

test('B stdio: voorbeeld openen via ~/, taken en relatie toevoegen, rekenen, opslaan, heropenen, vergelijken', async () => {
  const opened = await ok(stdio, 'file.open', { path: '~/villa.ifc' });
  assertEq([opened.format, opened.documentsOpened], ['IFC', 1], 'IFC geopend');
  const countBefore = opened.tasks as number;
  const list = await ok(stdio, 'task.list', { limit: 1000 });
  const leaf = (list.tasks as Array<{ id: string; summary?: boolean }>).find((t) => !t.summary);
  assert(leaf, 'een bladtaak in het voorbeeld');
  firstTaskId = leaf!.id;

  const added = await ok(stdio, 'task.add', {
    tasks: [
      { tempId: 'tmp-h1', name: 'Headless A', duration: 3 },
      { tempId: 'tmp-h2', name: 'Headless B', duration: 4 },
    ],
  });
  const a = added.created['tmp-h1'] as string;
  const b = added.created['tmp-h2'] as string;
  await ok(stdio, 'dependency.add', {
    dependencies: [
      { predecessorId: firstTaskId, successorId: a, type: 'FINISH_START' },
      { predecessorId: a, successorId: b, type: 'FINISH_START' },
    ],
  });
  const info = await ok(stdio, 'project.get');
  assertEq(info.statistics.totalTasks, countBefore + 2, 'twee taken erbij');
  const taskB = await ok(stdio, 'task.get', { taskId: b });
  const taskA = await ok(stdio, 'task.get', { taskId: a });
  assert(taskB.schedule.earlyStart >= taskA.schedule.earlyFinish, `B start na A: ${taskA.schedule.earlyFinish} → ${taskB.schedule.earlyStart}`);
  before = ((await ok(stdio, 'task.list', { limit: 1000 })).tasks as typeof before)
    .map(({ name, start, end }) => ({ name, start, end }));

  // Opslaan = de eigen IFC overschrijven (atomair). Geen halffabricaat blijft achter.
  const saved = await ok(stdio, 'file.export', { path: '~/villa.ifc', overwrite: true });
  assertEq(saved.overwritten, true, 'bestaand bestand vervangen');
  assertEq(readdirSync(work).filter((f) => f.endsWith('.tmp')), [], 'geen halffabricaat');

  const reopened = await ok(stdio, 'file.open', { path: `${work}/villa.ifc` });
  assertEq(reopened.tasks, countBefore + 2, 'heropend: aantal taken');
  const after = ((await ok(stdio, 'task.list', { limit: 1000 })).tasks as typeof before)
    .map(({ name, start, end }) => ({ name, start, end }));
  assertEq(after, before, 'heropend: dezelfde taken met dezelfde datums');
  const reB = (await ok(stdio, 'task.list', { limit: 1000 })).tasks.find((t: { name: string }) => t.name === 'Headless B');
  const detail = await ok(stdio, 'task.get', { taskId: reB.id });
  assertEq(detail.predecessors.length, 1, 'de relatie A → B is bewaard');
});

test('B stdio: een IFCX van een ander programma opent en slaat op in hetzelfde bestand, met alles van dat programma', async () => {
  const source = readFileSync(join(ROOT, 'tests/fixtures/ifcx/planningsimport/heiwerk.ifcx'), 'utf8');
  writeFileSync(join(work, 'heiwerk.ifcx'), source);
  await ok(stdio, 'file.open', { path: '~/heiwerk.ifcx' });
  const [task] = (await ok(stdio, 'task.list', { limit: 1000 })).tasks as Array<{ id: string }>;
  await ok(stdio, 'task.update', { updates: [{ id: task.id, fields: { name: 'Door de server hernoemd' } }] });
  await ok(stdio, 'file.save');
  const saved = JSON.parse(readFileSync(join(work, 'heiwerk.ifcx'), 'utf8'));
  const names = (document: { data: Array<{ attributes?: Record<string, { name?: string }> }> }) =>
    document.data.map(node => node.attributes?.['openaec::planning::activity']?.name).filter(Boolean);
  assert(names(saved).includes('Door de server hernoemd'), 'de nieuwe naam staat in het bestand');
  assertEq(saved.header.id, JSON.parse(source).header.id, 'de kop van het andere programma blijft');
});

test('B stdio: de eerste mutatie schreef een MCP-backup in --data-dir', () => {
  const root = join(dataB, 'ai-backups');
  const files = existsSync(root) ? readdirSync(root).flatMap((bucket) => readdirSync(join(root, bucket))) : [];
  assert(files.length >= 1, `backups in ${root}: ${files.join(', ')}`);
});

test('B stdio: padbeveiliging — buiten de werkmap, .., symlink, dode link en relatief pad geven SCOPE', async () => {
  await refused(stdio, 'file.export', { path: join(outside, 'x.ifc') }, 'SCOPE', 'absoluut buiten');
  await refused(stdio, 'file.export', { path: '~/../buiten/x.ifc' }, 'SCOPE', '.. naar buiten');
  await refused(stdio, 'file.export', { path: '~/link-naar-buiten/x.ifc' }, 'SCOPE', 'symlink-map naar buiten');
  await refused(stdio, 'file.export', { path: '~/geheim-link.ifc', overwrite: true }, 'SCOPE', 'symlink-bestand naar buiten');
  await refused(stdio, 'file.export', { path: '~/dode-link.ifc' }, 'SCOPE', 'dode link');
  await refused(stdio, 'file.export', { path: 'relatief.ifc' }, 'SCOPE', 'relatief pad');
  await refused(stdio, 'file.open', { path: '~/geheim-link.ifc' }, 'SCOPE', 'lezen via symlink naar buiten');
  await refused(stdio, 'file.open', { path: '~/link-naar-buiten/geheim.ifc' }, 'SCOPE', 'lezen via symlink-map');
  assertEq(readdirSync(outside).sort(), ['geheim.ifc'], 'buiten de werkmap is niets geschreven');
  assert(!existsSync(join(outside, 'bestaat-niet.ifc')), 'de dode link heeft niets aangemaakt');
  // Binnen de werkmap mag het wel, ook in een nieuwe submap.
  await ok(stdio, 'file.export', { path: '~/sub/kopie.ifc' });
  assert(existsSync(join(work, 'sub', 'kopie.ifc')), 'export in een submap van de werkmap');
});

test('B stdio de losse server neemt een externe pset en een gebouwmodel mee naar een nieuwe naam', async () => {
  const pset = Buffer.from(withExternPset(readFileSync(EXAMPLE, 'utf8')));
  const model = readFileSync(join(FOREIGN_FIXTURES, 'eigen-plus-model.ifc'));
  for (const [name, bytes] of [['extern', pset], ['model', model]] as const) {
    writeFileSync(join(work, `${name}-bron.ifc`), bytes);
    await ok(stdio, 'file.open', { path: `~/${name}-bron.ifc` });
    const exported = await ok(stdio, 'file.export', { path: `~/${name}-kopie.ifc` });
    const written = readFileSync(join(work, `${name}-kopie.ifc`));
    assertEq(exported.byteLength, written.byteLength, `${name}: byteLength`);
    if (name === 'model') assert(written.equals(model), 'model: bytegelijk');
    else assert(written.toString('latin1').includes("'ExternPset'"), 'extern: de externe pset staat in de uitvoer');
    await refused(stdio, 'file.export', { path: `~/${name}-bron.ifc`, overwrite: true }, 'VALIDATION', `${name}: over de bron`);
    assert(readFileSync(join(work, `${name}-bron.ifc`)).equals(bytes), `${name}: de bron is bytegelijk`);
  }
  assertEq(readdirSync(work).filter(f => f.includes('.ops-')), [], 'geen hulpbestand');
});

test('B stdio 1136 ronde 3: een taak zonder OwnerHistory met een werkwijze van een ander programma krijgt geen IFC, ook geen back-up', async () => {
  const bytes = foreignWorkMethodSource(ROOT);
  const source = join(work, 'werkwijze-bron.ifc');
  const copy = join(work, 'werkwijze-kopie.ifc');
  writeFileSync(source, bytes);
  const opened = await ok(stdio, 'file.open', { path: '~/werkwijze-bron.ifc' });
  assertEq(opened.tasks, 47, 'de planning opent zoals main');
  const first = await refused(stdio, 'file.export', { path: '~/werkwijze-kopie.ifc' }, 'VALIDATION', 'export naar een nieuwe naam');
  assert(String(first.s.error).includes('cannot keep') && String(first.s.error).includes('nothing was written'), `de fout zegt waarom: ${first.s.error}`);
  assertEq(existsSync(copy), false, 'geen kopie');
  const backups = join(dataB, 'ai-backups');
  const before = filesBelow(backups);
  const tasks = (await ok(stdio, 'task.list', { limit: 1000 })).tasks as Array<{ id: string; summary?: boolean }>;
  const edited = await call(stdio, 'task.update', { updates: [{ id: tasks.find(t => !t.summary)!.id, fields: { name: 'Eerste wijziging' } }] });
  assert(!edited.isError, `de taakwijziging gaat door: ${JSON.stringify(edited.s).slice(0, 300)}`);
  assertEq(edited.s.envelope?.backupCreated, undefined, 'geen backupCreated');
  assert(String(edited.s.envelope?.backupWithheld).includes('No AI backup was made'), 'het antwoord zegt dat er geen back-up is');
  assertEq([...filesBelow(backups).keys()].filter(p => !before.has(p)), [], 'geen nieuw bestand in de back-upmap');
  await refused(stdio, 'file.export', { path: '~/werkwijze-kopie.ifc' }, 'VALIDATION', 'export na de wijziging');
  await refused(stdio, 'file.export', { path: '~/werkwijze-bron.ifc', overwrite: true }, 'VALIDATION', 'export over de bron');
  assertEq(existsSync(copy), false, 'nog steeds geen kopie');
  assert(readFileSync(source).equals(bytes) && bytes.includes(REVIEW_WORK_METHOD), 'de bron is bytegelijk en houdt de werkwijze');
});

/** Bladtaken als gesorteerde `naam|startdatum`-regels, voor een vergelijking tussen formaten. */
async function leafSchedule(client: Client): Promise<string[]> {
  const rows = (await ok(client, 'task.list', { limit: 1000 })).tasks as Array<{ name: string; start: string; summary?: boolean }>;
  return rows.filter((t) => !t.summary).map((t) => `${t.name}|${String(t.start).slice(0, 10)}`).sort();
}

test('B stdio bevinding 3: MSPDI, P6 XML, CSV en XER openen in de losse server, met taken en datums', async () => {
  const source = readFileSync(EXAMPLE, 'utf8');
  writeFileSync(join(work, 'bron.ifc'), source);
  const app = createAppStoreContext();
  app.store.getState().openAsDocument(await parseOpenedFile({ name: 'bron.ifc', text: source }),
    { name: 'bron.ifc', ref: { kind: 'path', path: join(work, 'bron.ifc') } });
  if (app.store.getState().scheduleStale || !app.store.getState().cpmResult) app.store.getState().runCPM();
  const src = app.store.getState();
  writeFileSync(join(work, 'bron-mspdi.xml'), writeMSPDI(src.project, src.calendar, src.tasks, src.sequences, src.resources,
    src.assignments, src.calendars, src.baselines, src.activeBaselineId, src.customTaskTypes));
  writeFileSync(join(work, 'bron-p6.xml'), writeP6XML(src.project, src.calendar, src.tasks, src.sequences, src.resources,
    src.assignments, src.calendars, src.customTaskTypes));
  writeFileSync(join(work, 'bron.csv'), writeCSV(src.project, src.calendar, src.tasks, src.sequences, src.resources, src.assignments));
  cpSync(join(ROOT, 'tests/browser/fixtures/xer/zonder-bijzonderheden.xer'), join(work, 'bron.xer'));

  await ok(stdio, 'file.open', { path: '~/bron.ifc' });
  const fromIfc = await leafSchedule(stdio);
  assert(fromIfc.length > 5, `bladtaken uit IFC: ${fromIfc.length}`);

  for (const [file, format] of [['bron-mspdi.xml', 'MSPDI-XML'], ['bron-p6.xml', 'P6-XML']] as const) {
    const opened = await ok(stdio, 'file.open', { path: `~/${file}` });
    assertEq(opened.format, format, `${file}: formaat`);
    assertEq(await leafSchedule(stdio), fromIfc, `${file}: dezelfde bladtaken met dezelfde startdatum als het IFC`);
  }
  const csv = await ok(stdio, 'file.open', { path: '~/bron.csv' });
  assertEq(csv.format, 'CSV', 'CSV: formaat');
  const csvLeaves = await leafSchedule(stdio);
  assertEq(csvLeaves.map((l) => l.split('|')[0]), fromIfc.map((l) => l.split('|')[0]), 'CSV: dezelfde bladtaken');
  assert(csvLeaves.every((l) => /\|\d{4}-\d\d-\d\d$/.test(l)), 'CSV: elke bladtaak heeft een startdatum');

  const xer = await ok(stdio, 'file.open', { path: '~/bron.xer' });
  assertEq(xer.format, 'XER', 'XER: formaat');
  const xerLeaves = await leafSchedule(stdio);
  assert(xerLeaves.length > 0 && xerLeaves.every((l) => /\|\d{4}-\d\d-\d\d$/.test(l)), `XER: taken met datums: ${xerLeaves.join(', ')}`);

  // Kapotte XML en een DOCTYPE met eigen entiteiten geven een nette weigering, geen crash.
  writeFileSync(join(work, 'kapot.xml'), '<Project xmlns="http://schemas.microsoft.com/project"><Tasks></Project>');
  const broken = await refused(stdio, 'file.open', { path: '~/kapot.xml' }, 'VALIDATION', 'kapotte XML');
  assert(String(broken.s.error).includes('Invalid XML'), `melding: ${broken.s.error}`);
  writeFileSync(join(work, 'entiteit.xml'), '<?xml version="1.0"?><!DOCTYPE Project [<!ENTITY x "y">]><Project xmlns="http://schemas.microsoft.com/project"><Name>&x;</Name></Project>');
  await refused(stdio, 'file.open', { path: '~/entiteit.xml' }, 'VALIDATION', 'DOCTYPE met eigen entiteit');
});

test('B stdio: het rapport als PDF komt met letters en vertalingen uit de bundel', async () => {
  const made = await ok(stdio, 'report.pdf', { path: '~/villa.pdf', language: 'de' });
  assertEq(made.language, 'de', 'Duits');
  assertEq(readFileSync(join(work, 'villa.pdf')).subarray(0, 5).toString(), '%PDF-', 'een PDF');
});

test('B stdio: afsluiten', async () => {
  await stdio.close();
  await stdioTransport.close();
});

test('B stdio bevinding 1: afbreken midden in het opslaan (bestandsgrootte-limiet) laat het origineel byte-gelijk', async () => {
  cpSync(EXAMPLE, join(work, 'crash.ifc'));
  const before = readFileSync(join(work, 'crash.ifc'));
  // 16 KB: het IFC (ongeveer 47 KB) past er niet in. Lezen raakt de limiet niet.
  const { client, transport } = await stdioClient(['--no-backup', '--open', 'crash.ifc'], {}, 16);
  try {
    let outcome = 'geen fout';
    try {
      const r = await call(client, 'file.export', { path: '~/crash.ifc', overwrite: true });
      outcome = r.isError ? `toolfout ${r.s.code}` : 'gelukt';
    } catch (e) {
      outcome = `server afgebroken (${String(e).slice(0, 80)})`;
    }
    assert(outcome !== 'gelukt', `opslaan hoort niet te lukken onder de limiet (${outcome})`);
  } finally {
    await client.close().catch(() => {});
    await transport.close();
  }
  assert(Buffer.compare(readFileSync(join(work, 'crash.ifc')), before) === 0, 'het origineel is byte-gelijk');
});

test('B stdio: staat AI uit in de app, dan weigert de losse server elke opdracht', async () => {
  const home = join(tmp, 'ai-uit');
  mkdirSync(join(home, '.config', 'openaec', 'planner'), { recursive: true });
  writeFileSync(join(home, '.config', 'openaec', 'planner', 'agents.json'), JSON.stringify({ allow: false }));
  const { client, transport } = await stdioClient(['--no-backup'], { HOME: home });
  try {
    const res = await client.callTool({ name: RUN_TOOL, arguments: { commands: [{ command: 'project.get' }] } }, undefined, { timeout: 60_000 });
    const answer = (res.structuredContent ?? {}) as { code?: string; error?: string };
    assert(res.isError === true && answer.code === 'NOT_ALLOWED' && answer.error?.includes('Access for AI'), `geweigerd, kreeg ${JSON.stringify(res).slice(0, 300)}`);
  } finally {
    await transport.close();
  }
});

test('B stdio: OPS_MCP_READ_ONLY=1 weigert mutaties (READ_ONLY), lezen werkt', async () => {
  const { client, transport } = await stdioClient(['--no-backup', '--open', 'villa.ifc'], { OPS_MCP_READ_ONLY: '1' });
  try {
    const info = await ok(client, 'project.get');
    assert(info.statistics.totalTasks > 0, '--open opende het voorbeeld');
    await refused(client, 'task.add', { tasks: [{ tempId: 'tmp-x', name: 'x', duration: 1 }] }, 'READ_ONLY', 'alleen-lezen');
  } finally {
    await client.close();
    await transport.close();
  }
});

test('B stdio slot (#730): OPS_MCP_DISCOVERY_DIR — zolang de app draait wordt geen bestaand bestand vervangen', async () => {
  const regB = join(tmp, 'register-b');
  mkdirSync(regB);
  cpSync(EXAMPLE, join(work, 'open-b.ifc'));
  const openB = join(work, 'open-b.ifc');
  const bytes = readFileSync(openB);
  const reg = (name: string, text: string) => writeFileSync(join(regB, name), text);
  const clear = () => { for (const f of readdirSync(regB)) rmSync(join(regB, f)); };
  reg('open-files.json', registerText(process.pid, [openB]));
  const { client, transport } = await stdioClient(['--no-backup'], { OPS_MCP_DISCOVERY_DIR: regB });
  try {
    assert((client.getInstructions() ?? '').includes('the server does not replace an existing file'),
      'instructies noemen het slot');
    // Lezen van het open bestand mag.
    await ok(client, 'file.open', { path: '~/open-b.ifc' });
    const r = await refused(client, 'file.export', { path: '~/open-b.ifc', overwrite: true }, 'SCOPE', 'open bestand overschrijven');
    assert(String(r.s.error).includes('does not replace the existing file'), `tekst: ${r.s.error}`);
    assert(Buffer.compare(readFileSync(openB), bytes) === 0, 'open bestand byte-gelijk');
    assertEq(readdirSync(work).filter((f) => f.endsWith('.tmp')), [], 'geen halffabricaat');
    await ok(client, 'file.export', { path: '~/ander-b.ifc' });
    assert(existsSync(join(work, 'ander-b.ifc')), 'nieuw bestand geschreven');
    await refused(client, 'file.export', { path: '~/ander-b.ifc', overwrite: true }, 'SCOPE', 'bestaand bestand dat niet in het register staat');
    symlinkSync(openB, join(work, 'alias-b.ifc'));
    await refused(client, 'file.export', { path: '~/alias-b.ifc', overwrite: true }, 'SCOPE', 'symlink naar het open bestand');
    // Beide niet bestaand en gelijk.
    clear();
    reg('open-files.json', registerText(process.pid, [join(work, 'nog-niet-b.ifc')]));
    await refused(client, 'file.export', { path: '~/nog-niet-b.ifc' }, 'SCOPE', 'beide niet bestaand');
    assert(!existsSync(join(work, 'nog-niet-b.ifc')), 'niets aangemaakt');
    // Een dev-register telt mee; een halffabricaat niet.
    clear();
    reg('open-files.json.9c1d.tmp', '{ kapot');
    reg('open-files.wt-b.json', registerText(process.pid, [openB]));
    await refused(client, 'file.export', { path: '~/open-b.ifc', overwrite: true }, 'SCOPE', 'dev-register');
    await ok(client, 'file.export', { path: '~/nieuw-b.ifc' });
    // Dood pid: vrij.
    clear();
    reg('open-files.json', registerText(deadPid(), [openB]));
    await ok(client, 'file.export', { path: '~/open-b.ifc', overwrite: true });
    // Onbruikbaar register: met levend pid en zonder pid wordt niets geschreven; lezen mag.
    for (const text of [JSON.stringify({ formatVersion: 99, pid: process.pid }), 'geen json']) {
      clear();
      reg('open-files.json', text);
      const all = await refused(client, 'file.export', { path: '~/ander-b.ifc', overwrite: true }, 'SCOPE', `onbruikbaar: ${text}`);
      assert(String(all.s.error).includes('the server writes no file at all'), `tekst: ${all.s.error}`);
      await ok(client, 'file.open', { path: '~/ander-b.ifc' });
    }
  } finally {
    await client.close();
    await transport.close();
  }
});

/** Start de gebouwde server met HTTP en wacht op de regel `listening on <url>`. */
async function startHttp(env: Record<string, string>, args: string[] = []): Promise<{ child: ChildProcessWithoutNullStreams; url: string }> {
  const child = spawn(process.execPath, [server, '--transport', 'http', '--port', '0', '--no-backup', ...args], {
    cwd: work, env: { PATH: process.env.PATH ?? '', HOME: tmp, OPS_MCP_ROOT: work, ...env }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  let err = '';
  const url = await new Promise<string>((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`geen 'listening on' binnen 20 s:\n${err}`)), 20_000);
    child.stderr.on('data', (d: Buffer) => {
      err += d.toString();
      const m = /listening on (http:\/\/\S+)/.exec(err);
      if (m) { clearTimeout(timer); res(m[1]); }
    });
    child.on('close', (code) => { clearTimeout(timer); rej(new Error(`server stopte (exit ${code}):\n${err}`)); });
  });
  return { child, url };
}

test('B HTTP: tools/list, fout token 401, Origin 403, ontbrekende sessie-id 400, onbekende 404', async () => {
  const { child, url } = await startHttp({ OPS_MCP_TOKEN: TOKEN });
  try {
    assert(url.startsWith('http://127.0.0.1:'), `alleen loopback: ${url}`);
    const { client } = await connectClient(url, { Authorization: `Bearer ${TOKEN}` });
    const { tools } = await client.listTools();
    assertEq(canonical(tools), canonical(COMMAND_TOOLS), 'tools/list over HTTP = de twee tools');
    await ok(client, 'project.get');
    await client.close();
    const post = (headers: Record<string, string>) => fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assertEq((await post({ Authorization: 'Bearer fout' })).status, 401, 'fout token');
    assertEq((await post({})).status, 401, 'geen token');
    assertEq((await post({ Authorization: `Bearer ${TOKEN}`, Origin: 'http://evil.example' })).status, 403, 'Origin');
    const missing = await post({ Authorization: `Bearer ${TOKEN}` });
    assertEq(missing.status, 400, 'sessie-id ontbreekt');
    assertEq(((await missing.json()) as { error?: { code?: number } }).error?.code, -32600, 'JSON-RPC-fout bij 400');
    assertEq((await post({ Authorization: `Bearer ${TOKEN}`, 'Mcp-Session-Id': 'onbekend' })).status, 404, 'onbekende sessie');
  } finally {
    child.kill('SIGTERM');
  }
});

test('B HTTP: weigert te starten zonder token, met een kort token en op een niet-loopbackadres', () => {
  const runArgs = (args: string[], env: Record<string, string>) =>
    spawnSync(process.execPath, [server, '--transport', 'http', '--port', '0', ...args], {
      cwd: work, env: { PATH: process.env.PATH ?? '', HOME: tmp, ...env }, encoding: 'utf8', timeout: 20_000,
    });
  const noToken = runArgs([], {});
  assert(noToken.status === 2 && noToken.stderr.includes('OPS_MCP_TOKEN'), `zonder token: exit ${noToken.status} ${noToken.stderr}`);
  const short = runArgs([], { OPS_MCP_TOKEN: 'kort' });
  assertEq(short.status, 2, 'te kort token');
  const remote = runArgs(['--host', '0.0.0.0'], { OPS_MCP_TOKEN: TOKEN });
  assert(remote.status === 2 && remote.stderr.includes('loopback'), `0.0.0.0: exit ${remote.status} ${remote.stderr}`);
  const noRoot = spawnSync(process.execPath, [server, '--root', join(tmp, 'bestaat-niet')], {
    cwd: work, env: { PATH: process.env.PATH ?? '', HOME: tmp }, encoding: 'utf8', input: '', timeout: 20_000,
  });
  assert(noRoot.status === 1 && noRoot.stderr.includes('does not exist'), `werkmap bestaat niet: exit ${noRoot.status} ${noRoot.stderr}`);
});

test('opruimen', () => { rmSync(tmp, { recursive: true, force: true }); });

await run();
