#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [given, ...before] = process.argv.slice(2);
if (!given) {
  console.error('XX usage: node scripts/check-planner-cli.mjs <program> [arguments before the command, such as --cli]');
  process.exit(2);
}
const program = /[\\/]/.test(given) ? resolve(given) : given;
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const home = mkdtempSync(join(tmpdir(), 'planner-cli-check-'));
const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), APPDATA: join(home, 'AppData'), LOCALAPPDATA: join(home, 'Local') };
const failures = [];
const fail = (message) => { failures.push(message); console.error(`XX ${message}`); };

const started = Date.now();
const listed = spawnSync(program, [...before, 'commands', '--json'], { env, encoding: 'utf8', timeout: 20_000, maxBuffer: 64 << 20 });
const listSeconds = (Date.now() - started) / 1000;
if (listed.error || listed.status !== 0) {
  fail(`commands --json: ${listed.error?.message ?? `exit ${listed.status}`} ${listed.stderr ?? ''}`.trim());
} else {
  try {
    const list = JSON.parse(listed.stdout);
    if (list.app !== 'planner') fail(`commands --json: app is ${JSON.stringify(list.app)}, not "planner"`);
    if (typeof list.name !== 'string' || list.name === '') fail('commands --json: no name');
    if (list.version !== version) fail(`commands --json: version ${JSON.stringify(list.version)}, the app is ${version}`);
    if (!Array.isArray(list.commands) || list.commands.length === 0) fail('commands --json: no commands');
    else console.log(`OK  commands --json in ${listSeconds.toFixed(1)} s: ${list.name} ${list.version}, ${list.commands.length} commands`);
  } catch (error) {
    fail(`commands --json is not JSON: ${error.message}`);
  }
}

const engineStarted = Date.now();
const ran = spawnSync(program, [...before, 'run', '--cmd', 'document.inspect'], { cwd: home, env, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 << 20 });
const engineSeconds = (Date.now() - engineStarted) / 1000;
if (ran.error || ran.status !== 0) {
  fail(`run --cmd document.inspect: ${ran.error?.message ?? `exit ${ran.status ?? ran.signal}`} ${ran.stderr ?? ''}`.trim());
} else {
  const answer = ran.stdout.split('\n').map((line) => { try { return JSON.parse(line); } catch { return null; } }).find((line) => line?.command === 'document.inspect');
  if (answer?.ok === true && answer.envelope?.activeDocumentId) console.log(`OK  the engine runs document.inspect on a new document in ${engineSeconds.toFixed(1)} s`);
  else fail(`run --cmd document.inspect did not answer: ${ran.stdout.slice(0, 300)} ${ran.stderr ?? ''}`.trim());
}

const initialized = await new Promise((done) => {
  const since = Date.now();
  const child = spawn(program, [...before, 'mcp'], { env, stdio: ['pipe', 'pipe', 'inherit'] });
  const finish = (result) => {
    clearTimeout(timer);
    child.stdin.end();
    child.kill();
    done(result);
  };
  const timer = setTimeout(() => finish({ error: 'no answer to initialize within 60 s' }), 60_000);
  child.on('error', (error) => finish({ error: error.message }));
  child.on('exit', (code) => finish({ error: `mcp stopped with ${code} before it answered` }));
  createInterface({ input: child.stdout }).on('line', (line) => {
    try {
      const answer = JSON.parse(line);
      if (answer.id === 1) finish(answer.result ? { result: answer.result, seconds: (Date.now() - since) / 1000 } : { error: JSON.stringify(answer.error) });
    } catch {
      finish({ error: `mcp wrote something that is not JSON: ${line.slice(0, 200)}` });
    }
  });
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'check-planner-cli', version: '1' } } })}\n`);
});
if (initialized.error) fail(`mcp: ${initialized.error}`);
else console.log(`OK  mcp answers initialize in ${initialized.seconds.toFixed(1)} s: ${initialized.result.serverInfo?.name ?? '?'} ${initialized.result.serverInfo?.version ?? ''}`);

if (failures.length > 0) {
  console.error(`XX ${program}: ${failures.length} wrong`);
  process.exit(1);
}
console.log(`OK  ${program} keeps the launcher contract`);
