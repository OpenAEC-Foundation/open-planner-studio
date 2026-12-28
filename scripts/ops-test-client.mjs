#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { acquireLock } from './dev-lock.mjs';

const [, , rawBaseDir, rawCommand] = process.argv;
if (!rawBaseDir || !rawCommand) {
  console.error('Gebruik: node scripts/ops-test-client.mjs <ops-test-map> <json-opdracht>');
  process.exit(64);
}

const baseDir = resolve(rawBaseDir);
let command;
try {
  command = JSON.parse(rawCommand);
} catch (error) {
  console.error(`Ongeldige JSON-opdracht: ${String(error)}`);
  process.exit(64);
}
if (!command || typeof command !== 'object' || typeof command.id !== 'string' || !command.id) {
  console.error('De opdracht moet een niet-leeg string-id bevatten.');
  process.exit(64);
}

const requestId = randomUUID();
const cmdPath = join(baseDir, 'cmd.json');
const tempPath = join(baseDir, `cmd.tmp-${requestId}`);
const responsePath = join(baseDir, 'res.json');
try {
  const release = acquireLock(join(baseDir, 'ops-test-client.lock'), { timeoutMs: 0 });
  process.once('exit', release);
} catch (error) {
  console.error(`Kan opdracht ${command.id} niet starten: ${error.message}`);
  process.exit(1);
}
const deadline = Date.now() + 15_000;
try {
  await writeFile(tempPath, `${JSON.stringify({ ...command, id: requestId, expiresAt: deadline })}\n`, 'utf8');
  await rename(tempPath, cmdPath);
} catch (error) {
  await rm(tempPath, { force: true });
  throw error;
}

for (;;) {
  try {
    const response = JSON.parse(await readFile(responsePath, 'utf8'));
    if (response?.id === requestId) {
      process.stdout.write(`${JSON.stringify({ ...response, id: command.id })}\n`);
      process.exitCode = response.ok === true ? 0 : 2;
      break;
    }
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  if (Date.now() >= deadline) {
    console.error(`Geen antwoord voor opdracht ${command.id} binnen 15000 ms.`);
    process.exitCode = 3;
    break;
  }
  await new Promise(resolveWait => setTimeout(resolveWait, 100));
}
