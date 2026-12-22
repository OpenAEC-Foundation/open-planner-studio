#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STATIC = 'static';

const ASSIGN = {
  'typecheck:app': 'types',
  'typecheck:tests': 'types',
  'test:planning': 'planning',
  'test:browser': 'browser',
  'test:library': 'suites',
  'test:mcp': 'mcp',
  'test:dev-server': 'suites',
};

function npmStep(part) {
  if (part === 'npm test') return 'test';
  return part.match(/^npm run ([\w:.-]+)$/)?.[1] ?? null;
}

function chainSteps(scripts, name) {
  const cmd = scripts[name];
  if (typeof cmd !== 'string') throw new Error(`package.json mist het script "${name}"`);
  return cmd.split('&&').map((raw) => {
    const part = raw.trim();
    const step = npmStep(part);
    if (!step) {
      throw new Error(`"${name}" bevat een stap die dit script niet kan indelen: "${part}" — `
        + 'alleen `npm run <script>` en `npm test` worden ondersteund');
    }
    return step;
  });
}

const isChain = (cmd) => typeof cmd === 'string' && cmd.split('&&').every(part => npmStep(part.trim()));

function leafSteps(scripts, name) {
  return isChain(scripts[name]) ? chainSteps(scripts, name).flatMap(step => leafSteps(scripts, step)) : [name];
}

export function verifySteps(scripts) {
  return chainSteps(scripts, 'verify').flatMap(step => leafSteps(scripts, step));
}

export function partition(scripts) {
  const parts = {};
  for (const step of verifySteps(scripts)) {
    const part = ASSIGN[step] ?? STATIC;
    (parts[part] ??= []).push(step);
  }
  return parts;
}

export function matrixRecords(yaml) {
  const records = [];
  let current = null;
  for (const line of yaml.split('\n')) {
    const start = /^(\s*)-\s*part:\s*['"]?([\w-]+)['"]?\s*$/.exec(line);
    if (start) {
      current = { indent: start[1].length, part: start[2], shard: null };
      records.push(current);
      continue;
    }
    const indent = /^(\s*)/.exec(line)[1].length;
    if (current && line.trim() !== '' && indent <= current.indent) current = null;
    const shard = /^\s*shard:\s*['"]?([^'"\s]+)['"]?\s*$/.exec(line);
    if (shard) {
      if (current) current.shard = shard[1];
      else records.push({ indent, part: null, shard: shard[1] });
    }
  }
  return records;
}

const SHARDED_PARTS = ['browser', 'planning'];

export function shardProblemsOf(records) {
  const problems = [];
  for (const r of records) {
    if (r.shard && !SHARDED_PARTS.includes(r.part)) {
      problems.push(`shard ${r.shard} hoort bij ${r.part ? `deel "${r.part}"` : 'geen matrixrecord'}, niet bij browsershards of planningshards`);
    }
  }
  for (const part of SHARDED_PARTS) problems.push(...partShardProblems(records, part));
  return problems;
}

function partShardProblems(records, part) {
  const problems = [];
  const all = records.filter(r => r.part === part);
  const sharded = all.filter(r => r.shard);
  if (sharded.length === 0) {
    if (all.length > 1) problems.push(`${all.length} ${part}records zonder shard draaien elk de hele suite`);
    return problems;
  }
  if (sharded.length !== all.length) problems.push(`een ${part}record zonder shard naast gesharde ${part}records`);
  const parsed = sharded.map(r => /^(\d+)\/(\d+)$/.exec(r.shard));
  if (parsed.some(m => !m)) {
    problems.push(`ongeldige ${part}shard(s): ${sharded.filter((_, i) => !parsed[i]).map(r => r.shard).join(', ')}`);
    return problems;
  }
  const totals = [...new Set(parsed.map(m => Number(m[2])))];
  if (totals.length !== 1) {
    problems.push(`verschillende totalen bij ${part}shards (${totals.join(', ')})`);
  } else {
    const ks = parsed.map(m => Number(m[1])).sort((a, b) => a - b).join(',');
    if (ks !== Array.from({ length: totals[0] }, (_, i) => i + 1).join(',')) {
      problems.push(`${part}shards ${sharded.map(r => r.shard).join(', ')} zijn niet precies 1/${totals[0]} … ${totals[0]}/${totals[0]}`);
    }
  }
  return problems;
}

function readScripts() {
  return JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts;
}

function main(argv) {
  const scripts = readScripts();
  const parts = partition(scripts);

  if (argv[0] === '--list') {
    for (const [part, steps] of Object.entries(parts)) console.log(`${part}: ${steps.join(', ')}`);
    return 0;
  }

  if (argv[0] === '--check-ci') {
    const file = argv[1] ?? join(ROOT, '.github/workflows/ci.yml');
    const yaml = readFileSync(file, 'utf8');
    const records = matrixRecords(yaml);
    const inCi = new Set(records.map(r => r.part));
    const missing = Object.keys(parts).filter(p => !inCi.has(p));
    const extra = [...inCi].filter(p => !(p in parts));
    const shardProblems = shardProblemsOf(records);
    if (missing.length || extra.length || shardProblems.length) {
      if (missing.length) console.log(`XX  ci.yml draait deel/delen niet: ${missing.join(', ')} — voeg een matrixregel \`part: <naam>\` toe`);
      if (extra.length) console.log(`XX  ci.yml noemt onbekende delen: ${extra.join(', ')} (zie --list)`);
      for (const problem of shardProblems) console.log(`XX  ci.yml: ${problem}`);
      return 1;
    }
    const shardText = SHARDED_PARTS
      .map(part => [part, records.filter(r => r.part === part && r.shard).length])
      .filter(([, count]) => count > 0)
      .map(([part, count]) => `, ${part} in ${count} shards`)
      .join('');
    console.log(`OK  verify-parts: ci.yml draait alle ${Object.keys(parts).length} delen (${Object.keys(parts).join(', ')})${shardText}`);
    return 0;
  }

  const dash = argv.indexOf('--');
  const part = argv[0];
  const extra = dash >= 0 ? argv.slice(dash + 1) : [];
  if (!part || !(part in parts)) {
    console.error(`Onbekend deel "${part ?? ''}". Bekend: ${Object.keys(parts).join(', ')} (zie --list)`);
    return 2;
  }
  const steps = parts[part];
  const runs = steps.map((step, i) => ({ args: ['run', step, ...(i === steps.length - 1 && extra.length ? ['--', ...extra] : [])] }));
  return runSteps(part, runs);
}

function runStep(run, live) {
  return new Promise((resolve) => {
    const chunks = [];
    const child = spawn('npm', run.args, { cwd: ROOT, stdio: live ? 'inherit' : ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
    child.stdout?.on('data', chunk => chunks.push(chunk));
    child.stderr?.on('data', chunk => chunks.push(chunk));
    child.on('error', (err) => { chunks.push(Buffer.from(`XX  ${err.message}\n`)); });
    child.on('close', (code) => {
      run.output = Buffer.concat(chunks).toString('utf8');
      run.code = code ?? 1;
      resolve();
    });
  });
}

async function runSteps(part, runs) {
  const started = Date.now();
  const seconds = (from) => `${Math.round((Date.now() - from) / 1000)} s`;
  const live = runs.length === 1;
  const printed = [];
  const flush = () => {
    while (printed.length < runs.length && runs[printed.length].code !== undefined) {
      const run = runs[printed.length];
      if (!live) {
        console.log(`\n── verify-parts [${part}] npm ${run.args.join(' ')} (${run.seconds}) ──`);
        process.stdout.write(run.output);
      }
      if (run.code !== 0) console.log(`XX  npm ${run.args.join(' ')}: exit ${run.code}`);
      printed.push(run);
    }
  };
  const active = new Set();
  const heartbeat = live ? undefined : setInterval(() => {
    console.log(`    nog bezig na ${seconds(started)}: ${[...active].map(run => run.args[1]).join(', ')}`);
  }, 60_000);
  let next = 0;
  const worker = async () => {
    while (next < runs.length) {
      const run = runs[next++];
      const t0 = Date.now();
      active.add(run);
      if (live) console.log(`── verify-parts [${part}] npm ${run.args.join(' ')} ──`);
      await runStep(run, live);
      active.delete(run);
      run.seconds = seconds(t0);
      flush();
    }
  };
  await Promise.all(Array.from({ length: Math.min(availableParallelism(), runs.length) }, worker));
  clearInterval(heartbeat);
  const red = runs.filter(run => run.code !== 0);
  console.log(`${red.length === 0 ? 'OK ' : 'XX '} verify-parts [${part}]: ${runs.length - red.length} van ${runs.length} stappen groen in ${seconds(started)}`);
  return red.length === 0 ? 0 : 1;
}

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isCli) {
  Promise.resolve().then(() => main(process.argv.slice(2))).then((code) => { process.exitCode = code; }, (err) => {
    console.log(`XX  verify-parts: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
