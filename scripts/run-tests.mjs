#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { esbuildNodeDefines } from './lib/esbuild-node-defines.mjs';
import {
  BASE_ZONE, countProblems, expectedLines, expectedRuns, longestFirst, parseExpected, parseShard, planningPlan, planProblems, runsOfShard,
} from './planning-pool.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cancellation = new AbortController();
const { signal } = cancellation;

function selectTests(dir, available, names, problems) {
  if (!names.length) return null;
  const selected = new Set();
  for (const arg of names) {
    const name = basename(arg);
    const path = join(dir, name);
    if (available.has(name) && (resolve(dir, arg) === path || resolve(arg) === path)) {
      selected.add(name);
    } else {
      problems.push(`onbekend argument: ${arg} (geen testbestand in ${dir})`);
    }
  }
  return [...selected];
}

export function createPlan(suite, names) {
  if (!['planning', 'library', 'mcp'].includes(suite)) throw new Error(`onbekende testsuite: ${suite}`);
  const dir = join(ROOT, 'tests', suite);
  const files = readdirSync(dir).sort();
  const pattern = suite === 'mcp' ? /^cases-.*\.ts$/ : /^check-.*\.ts$/;
  const checks = files.filter(name => pattern.test(name));
  const cases = suite === 'planning'
    ? files.filter(name => /^cases-.*\.json$/.test(name) && name !== 'cases-p6-verified.json') : [];
  const problems = [];
  if (!checks.length) problems.push(`geen tests in ${dir}`);
  const selected = selectTests(dir, new Set([...checks, ...cases]), names, problems);
  const plan = suite === 'planning' ? planningPlan(dir, checks, cases, selected) : {
    items: (selected ?? checks).map(id => ({ id, src: join(dir, id), args: [], env: {}, matrix: false })),
    zones: [], comparison: new Set(), problems: [],
  };
  return { ...plan, suite, dir, targeted: selected !== null, checkCount: checks.length, problems: problems.concat(plan.problems) };
}

async function bundleItems(outputs, { suite, comparison, dir }) {
  const { context, stop } = await import('esbuild');
  const fontkit = createRequire(import.meta.url).resolve('fontkit');
  const unicode = dirname(createRequire(fontkit).resolve('unicode-properties'));
  const options = {
    absWorkingDir: ROOT, bundle: true, platform: 'node', format: 'esm', logLevel: 'silent',
    outdir: dir, outExtension: { '.js': '.mjs' },
    alias: { '@': join(ROOT, 'src'), '#binary-trie': join(unicode, 'binaryTrie.browser.js') },
    ...(suite === 'planning' ? { external: ['react-dom/server'], inject: [join(dir, 'checkKit.ts')] } : {}),
  };
  const failed = new Set();
  const bundle = async (sources, compare) => {
    signal.throwIfAborted();
    const entryPoints = sources.map(src => ({ in: src, out: basename(outputs.get(src), '.mjs') }));
    const define = esbuildNodeDefines('test', { __OPS_IFC_MERGE_COMPARISON__: String(compare) });
    try {
      const build = await context({ ...options, entryPoints, define });
      const cancel = () => { void build.cancel(); };
      signal.addEventListener('abort', cancel);
      try {
        signal.throwIfAborted();
        await build.rebuild();
      } finally {
        signal.removeEventListener('abort', cancel);
        await build.dispose();
      }
    } catch (error) {
      signal.throwIfAborted();
      if (sources.length === 1) {
        console.error(`XX  bundelen mislukt: ${basename(sources[0])}\n${error.message}`);
        failed.add(sources[0]);
        return;
      }
      const halfway = Math.floor(sources.length / 2);
      await bundle(sources.slice(0, halfway), compare);
      await bundle(sources.slice(halfway), compare);
    }
  };
  try {
    const groups = Map.groupBy([...outputs.keys()], src => comparison.has(basename(src)));
    for (const [compare, sources] of groups) await bundle(sources, compare);
  } finally {
    await stop();
  }
  return failed;
}

const processGroups = process.platform !== 'win32';

async function stopCheck(child) {
  if (!child.pid) return;
  if (!processGroups) {
    const result = spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true });
    if (result.status !== 0) child.kill();
    return;
  }
  try {
    for (const phase of ['SIGTERM', 'SIGKILL']) {
      process.kill(-child.pid, phase);
      const deadline = Date.now() + 2000;
      do {
        await delay(25);
        process.kill(-child.pid, 0);
      } while (Date.now() < deadline);
    }
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

async function runProcess(args, env, run) {
  const logPath = run.log;
  const fd = logPath ? openSync(logPath, 'a') : undefined;
  const report = note => logPath ? appendFileSync(logPath, `${note}\n`) : console.error(note);
  try {
    const stdio = fd === undefined ? 'inherit' : ['ignore', fd, fd];
    const child = spawn(process.execPath, args, { env, stdio, detached: processGroups });
    let stopping;
    const cancel = () => { stopping = stopCheck(child); };
    signal.addEventListener('abort', cancel);
    try {
      const [code, killedBy] = await once(child, 'close');
      run.outcome = killedBy ? `gestopt door ${killedBy}` : `exit ${code}`;
      return code ?? 1;
    } finally {
      signal.removeEventListener('abort', cancel);
      await stopping;
    }
  } catch (error) {
    run.outcome = `testproces: ${error.message}`;
    report(`XX  ${run.outcome}`);
    return 127;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

async function runPool(runs, jobs, start, onDone) {
  let next = 0;
  const worker = async () => {
    while (!signal.aborted && next < runs.length) {
      const run = runs[next++];
      await start(run);
      onDone(run);
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, runs.length) }, worker));
  signal.throwIfAborted();
}

const label = (run) => (run.zone === BASE_ZONE ? run.item.id : `${run.item.id} [TZ ${run.zone}]`);

function failureLabel(run) {
  const zone = run.effectiveTZ ? ` [TZ ${run.effectiveTZ}]` : '';
  const reason = run.localTimeRead ? ' — lokale tijd gelezen buiten de tijdzonematrix' : '';
  return `${run.item.id}${zone}: ${run.outcome}${reason}`;
}

function reportFailures(failed, runs) {
  const limit = 32;
  const lines = Array.from(failed, src => `bundelen mislukt: ${basename(src)}`);
  for (const run of runs) {
    if (run.code !== 0) lines.push(failureLabel(run));
  }
  console.log(`XX  Mislukt (${lines.length}):`);
  for (const line of lines.slice(0, limit)) console.log(`    ${line}`);
  if (lines.length > limit) console.log(`    … en nog ${lines.length - limit}`);
}

async function executeRuns(toRun, { zones, fullPlanning, work, outputs, durations, jobs, started }) {
  const makeRun = ({ item, zone }) => ({ item, zone, index: 0, log: '', code: null, ms: 0 });
  const baseRuns = toRun.filter(run => run.zone === BASE_ZONE).map(makeRun);
  const zoneRuns = zones.flatMap(zone => toRun.filter(run => run.zone === zone).map(makeRun));
  const parallel = durations ? longestFirst([...baseRuns, ...zoneRuns], durations, zones.length) : baseRuns;
  parallel.forEach((run, i) => { run.index = i; });

  const active = new Set();
  const start = async (run) => {
    const dir = join(work, 'tmp', String(run.index));
    mkdirSync(dir, { recursive: true });
    if (fullPlanning || jobs > 1) run.log = join(work, `${run.index}.log`);
    const env = { NODE_COMPILE_CACHE: join(work, 'compile-cache'), ...process.env, TMPDIR: dir, TMP: dir, TEMP: dir };
    if (fullPlanning) env.TZ = run.zone === BASE_ZONE ? 'UTC' : run.zone;
    const tzReads = join(dir, 'tz-reads.txt');
    const traced = fullPlanning && run.zone === BASE_ZONE && !run.item.matrix;
    if (traced) {
      env.OPS_TZ_READS = tzReads;
      env.NODE_OPTIONS = `${env.NODE_OPTIONS ?? ''} --import=${pathToFileURL(join(ROOT, 'tests/planning/tz-reads.mjs')).href}`.trim();
    }
    Object.assign(env, run.item.env);
    run.effectiveTZ = env.TZ;
    const t0 = Date.now();
    active.add(run);
    run.code = await runProcess([outputs.get(run.item.src), ...run.item.args], env, run);
    active.delete(run);
    run.ms = Date.now() - t0;
    if (traced && existsSync(tzReads)) {
      run.localTimeRead = true;
      const sites = [...new Set(readFileSync(tzReads, 'utf8').split('\n').filter(Boolean))];
      appendFileSync(run.log, `XX  ${run.item.id} leest de lokale tijdzone, maar staat niet in tests/planning/zone-checks.txt:\n`
        + sites.map(site => `      ${site}\n`).join(''));
      if (run.code === 0) run.code = 1;
    }
    rmSync(dir, { recursive: true, force: true });
  };

  let printed = 0;
  const flush = () => {
    while (printed < baseRuns.length && baseRuns[printed].code !== null) {
      const run = baseRuns[printed++];
      if (run.log) process.stdout.write(readFileSync(run.log, 'utf8'));
      if (run.code !== 0) console.log(`XX  ${failureLabel(run)} — de uitvoer hierboven is van deze check`);
    }
  };
  const heartbeat = setInterval(() => {
    const names = [...active].map(label);
    console.log(`    nog bezig na ${Math.round((Date.now() - started) / 1000)} s: ${names.join(', ')}`);
  }, 60_000);

  try {
    await runPool(parallel, jobs, start, flush);
  } finally {
    clearInterval(heartbeat);
  }
  const runs = [...baseRuns, ...zoneRuns];
  for (const [zone, group] of Map.groupBy(zoneRuns, run => run.zone)) {
    const red = group.filter(run => run.code !== 0);
    if (red.length === 0) {
      console.log(`TZ ${zone}: groen`);
      continue;
    }
    console.log(`TZ ${zone}: ROOD — ${red.length} check(s), de eigen uitvoer volgt`);
    for (const run of red) {
      console.log(`--- ${failureLabel(run)} ---`);
      process.stdout.write(readFileSync(run.log, 'utf8'));
    }
  }

  const slowest = [...runs].sort((a, b) => b.ms - a.ms).slice(0, 8);
  console.log(`    klaar in ${((Date.now() - started) / 1000).toFixed(1)} s; traagste runs: `
    + slowest.map(run => `${label(run)} ${(run.ms / 1000).toFixed(1)} s`).join(', '));
  return runs;
}

function jobsFor(plan) {
  if (plan.suite === 'library' || (plan.suite === 'planning' && plan.targeted)) return 1;
  if (plan.suite === 'mcp') return Math.min(4, availableParallelism());
  const requested = Number(process.env.OPS_PLANNING_JOBS);
  return Number.isInteger(requested) && requested > 0 ? requested : Math.min(4, availableParallelism());
}

function fileSizeHint(path) {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

async function runPlan(plan, [k, n], manifestPath) {
  const { dir, items, problems, zones, suite } = plan;
  const fullPlanning = suite === 'planning' && !plan.targeted;
  let durations;
  let expected;
  if (fullPlanning) {
    expected = parseExpected(readFileSync(join(dir, 'expected-checks.txt'), 'utf8'));
    problems.push(...planProblems(plan, expected));
    if (problems.length) {
      console.log('    Nieuwe check of bewuste wijziging? Werk de lijst bij met:');
      console.log('    bash tests/planning/run.sh --list-checks > tests/planning/expected-checks.txt');
    } else {
      console.log(`OK  verwachte checks: plan klopt met de lijst (${expectedRuns(expected).length} runs over ${items.length} checks)`);
    }
    durations = JSON.parse(readFileSync(join(dir, 'check-durations.json'), 'utf8'));
  } else if (suite === 'mcp') {
    durations = Object.fromEntries(items.map(item => [item.id, fileSizeHint(item.src)]));
  }
  for (const problem of problems) console.error(`XX  ${problem}`);
  if (!items.length) return 1;
  const shardRuns = fullPlanning ? runsOfShard(plan, k, n, durations) : items.map(item => ({ item, zone: BASE_ZONE }));
  const jobs = Math.min(jobsFor(plan), shardRuns.length);
  const sources = new Set(shardRuns.map(run => run.item.src));
  const shardText = n > 1 ? ` (deel ${k}/${n})` : '';
  console.log(`── ${suite}${shardText} · runs: ${shardRuns.length} · bestanden: ${sources.size} · parallel: ${jobs} ──`);

  const work = mkdtempSync(join(tmpdir(), `ops-${suite}-`));
  const outputs = new Map([...sources].map(src => [src, join(dir, `.${basename(work)}-${basename(src, '.ts')}.mjs`)]));
  try {
    const started = Date.now();
    const failed = await bundleItems(outputs, plan);
    console.log(`    gebundeld in ${((Date.now() - started) / 1000).toFixed(1)} s`);
    const toRun = shardRuns.filter(run => !failed.has(run.item.src));
    const runs = await executeRuns(toRun, { zones, fullPlanning, work, outputs, durations, jobs, started });
    if (fullPlanning) {
      const manifest = runs.map(run => `${run.item.id}\t${run.zone}\t${run.code}\t${run.ms}\n`).join('');
      if (manifestPath) writeFileSync(manifestPath, manifest);
      if (n === 1) {
        const { problems: gaps, expected: want, ran } = countProblems(expected, [manifest]);
        for (const gap of gaps) console.log(`XX  telling: ${gap}`);
        problems.push(...gaps);
        console.log(`${gaps.length === 0 ? 'OK ' : 'XX '} telling: ${ran} runs gedraaid, ${want} verwacht`);
      }
    }
    const hasFailures = failed.size > 0 || runs.some(run => run.code !== 0);
    if (hasFailures && (plan.targeted || n > 1)) reportFailures(failed, runs);
    return Number(problems.length > 0 || hasFailures);
  } finally {
    for (const output of outputs.values()) {
      rmSync(output, { force: true });
      rmSync(output.replace(/\.mjs$/, '.css'), { force: true });
    }
    rmSync(work, { recursive: true, force: true });
  }
}

async function main() {
  const [suite, ...args] = process.argv.slice(2);
  const { values, positionals } = parseArgs({
    args,
    options: { shard: { type: 'string' }, manifest: { type: 'string' }, 'list-checks': { type: 'boolean' } },
    allowPositionals: true,
  });
  if ((suite !== 'planning' || positionals.length) && Object.keys(values).length) {
    throw new Error('--shard, --manifest en --list-checks horen bij een volledige planningsrun, zonder namen erachter');
  }
  const plan = createPlan(suite, positionals);
  if (values['list-checks']) {
    for (const problem of plan.problems) console.error(`XX  ${problem}`);
    console.log(expectedLines(plan).join('\n'));
    return Number(plan.problems.length > 0);
  }
  const shard = values.shard === undefined ? [1, 1] : parseShard(values.shard);
  const status = await runPlan(plan, shard, values.manifest);
  if (plan.targeted && suite === 'planning') {
    const selected = plan.items.filter(item => item.id.startsWith('check-')).length;
    console.log(`GERICHTE RUN — ${plan.checkCount - selected} van de ${plan.checkCount} check-*.ts overgeslagen, plus de tijdzone-matrix.`);
  }
  console.log(`EINDOORDEEL ${suite === 'planning' ? 'planningssuite' : suite}: ${status ? 'ROOD (exit 1)' : 'GROEN (exit 0)'}`);
  return status;
}

if (existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.on('SIGINT', () => cancellation.abort('SIGINT'));
  process.on('SIGTERM', () => cancellation.abort('SIGTERM'));
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(`XX  tests: ${signal.aborted ? signal.reason : error.message}`);
    process.exitCode = signal.reason === 'SIGINT' ? 130 : signal.reason === 'SIGTERM' ? 143 : 1;
  }
}
