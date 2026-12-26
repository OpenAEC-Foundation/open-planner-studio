import { cpSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, assert, assertEq, run } from './harness';
import { readAgentChoice } from '../../headless/mcp-server/src/node/agentFiles';
import { createHeadlessHost } from '../../headless/mcp-server/src/host';
import { nodePlatform } from '../../headless/mcp-server/src/node/platform';
import { checkoutAssets } from '../../headless/mcp-server/src/node/checkoutAssets';
import { DEFAULT_AGENT_SETTINGS, type AgentChoice } from '@/services/agents/agentChoice';
import { RUN_TOOL } from '@/services/mcp/commandTools';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const tmp = mkdtempSync(join(tmpdir(), 'ops-agent-choice-'));
const loc = { platform: 'linux', home: join(tmp, 'home'), env: { XDG_CONFIG_HOME: join(tmp, 'config') } };
const ownFile = join(tmp, 'config', 'openaec', 'planner', 'agents.json');
const launcherFile = join(tmp, 'config', 'openaec', 'launcher', 'agents.json');
mkdirSync(dirname(ownFile), { recursive: true });
mkdirSync(dirname(launcherFile), { recursive: true });

const now = () => {
  const choice = readAgentChoice(loc);
  return [choice.settings.allow, choice.launcher];
};
const writeLauncher = (version: number, program: string, apps: object) =>
  writeFileSync(launcherFile, JSON.stringify({ version, launcher: program, apps }));

test('de eigen schakelaar telt, en de OpenAEC-launcher gaat voor als die er is', () => {
  assertEq(now(), [true, false], 'zonder bestanden mag een AI erin');
  writeFileSync(ownFile, JSON.stringify({ allow: false }));
  assertEq(now(), [false, false], 'de eigen schakelaar staat uit');
  writeFileSync(ownFile, '{');
  assertEq(now(), [false, false], 'een kapot eigen bestand laat niemand toe');
  writeFileSync(ownFile, JSON.stringify({ allow: true, whenAppClosed: 'headless' }));
  writeLauncher(1, process.execPath, { planner: { allow: false } });
  assertEq(now(), [false, true], 'de launcher gaat voor');
  writeLauncher(1, process.execPath, { planner: { allow: true, whenAppClosed: 'error', readFolder: '/werk' } });
  const chosen = readAgentChoice(loc);
  assertEq([chosen.settings.whenAppClosed, chosen.settings.readFolder, chosen.launcher], ['error', '/werk', true], 'alle keuzes komen van de launcher');
  writeLauncher(1, process.execPath, { calc: { allow: false } });
  assertEq(now(), [true, false], 'een app die de launcher niet noemt, houdt zijn eigen schakelaar');
  writeLauncher(1, join(tmp, 'weg'), { planner: { allow: false } });
  assertEq(now(), [false, true], 'het programma van de launcher is weg, maar het bestand is vers: misschien een update');
  const old = new Date(Date.now() - 11 * 60_000);
  utimesSync(launcherFile, old, old);
  assertEq(now(), [true, false], 'weg en ouder dan tien minuten: de launcher telt niet meer');
  writeLauncher(2, process.execPath, { planner: { allow: true } });
  assertEq(now(), [false, true], 'een onbekende versie laat niemand toe');
  writeFileSync(launcherFile, '{');
  assertEq(now(), [false, true], 'een kapot launcher-bestand laat niemand toe');
});

test('zonder venster: een AI blijft in de gekozen mappen, en AI uit weigert elke opdracht', async () => {
  const home = join(tmp, 'home');
  const documents = join(home, 'Documents');
  const reading = join(home, 'lezen');
  mkdirSync(documents, { recursive: true });
  mkdirSync(reading);
  mkdirSync(join(home, 'elders'));
  cpSync(join(ROOT, 'public', 'examples', '10-villa-wassenaar.ifc'), join(reading, 'villa.ifc'));
  cpSync(join(ROOT, 'public', 'examples', '10-villa-wassenaar.ifc'), join(home, 'elders', 'villa.ifc'));
  let choice: AgentChoice = { settings: { ...DEFAULT_AGENT_SETTINGS, readFolder: reading }, launcher: false };
  const host = await createHeadlessHost(nodePlatform({
    asset: checkoutAssets(ROOT), agent: () => choice, home, documents, dataDir: join(tmp, 'data'), discoveryDirs: [join(tmp, 'geen-register')],
  }), { root: null, backup: false, readOnly: false });
  const ran = async (command: string, params: object) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: RUN_TOOL, arguments: { commands: [{ command, params }] } } });
    const content = JSON.parse(await host.handleMessage(body, host.buildContext())).result.structuredContent as {
      ok: boolean; code?: string; error?: string; results?: { ok: boolean; code?: string; error?: string; data?: unknown }[];
    };
    return content.results?.[0] ?? content;
  };

  assertEq((await ran('app.folders', {}) as { data?: unknown }).data, { read: [reading, documents], write: [documents] }, 'app.folders noemt de gekozen mappen');
  assert((await ran('file.open', { path: '~/lezen/villa.ifc' })).ok, 'openen uit de map om te lezen');
  const elsewhere = await ran('file.open', { path: '~/elders/villa.ifc' });
  assert(!elsewhere.ok && elsewhere.code === 'SCOPE' && elsewhere.error?.includes('app.folders'), `buiten de mappen geweigerd, kreeg ${JSON.stringify(elsewhere)}`);
  const intoReading = await ran('file.export', { path: '~/lezen/kopie.ifc' });
  assert(!intoReading.ok && intoReading.code === 'SCOPE', `niet opslaan in de map om te lezen, kreeg ${JSON.stringify(intoReading)}`);
  assert((await ran('file.export', { path: '~/Documents/kopie.ifc' })).ok, 'opslaan in de map om op te slaan');

  choice = { settings: { ...choice.settings, allow: false }, launcher: true };
  const refused = await ran('app.folders', {});
  assert(!refused.ok && refused.code === 'NOT_ALLOWED' && refused.error?.includes('OpenAEC launcher'), `AI uit weigert, kreeg ${JSON.stringify(refused)}`);
});

await run();
