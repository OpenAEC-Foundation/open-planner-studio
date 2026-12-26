#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BASE_ZONE = '-';
const ZONES = ['America/New_York', 'Pacific/Midway', 'Pacific/Auckland', 'Atlantic/Azores'];
const BATTERIES = [
  'advanced-cpm', 'boundary', 'calendar', 'constraints', 'driving', 'edge', 'float',
  'hours', 'hours-blokgrenzen', 'hours-relations', 'kalenders', 'lag-advanced', 'milestone-kinds',
  'milestones', 'move-project', 'msp-pariteit', 'progress', 'relations', 'resource-leveling', 'resource-load',
].map(name => `cases-${name}.json`);

const CHECK_SLICES = {
  'check-ifc-foreign-opgeslagen-datums.ts': 4,
  'check-ifc-foreign-strikt.ts': 3,
  'check-ifc-foreign-eigen-toets.ts': 2,
  'check-ifc-document-save.ts': 2,
  'check-ifc-foreign-regel-c.ts': 2,
  'check-ifc-foreign-werk.ts': 2,
  'check-ifc-foreign-preserve.ts': 2,
  'check-ifc-foreign-verwijderen.ts': 2,
};

const AMSTERDAM = { TZ: 'Europe/Amsterdam' };
const CHECK_ENV = {
  'check-reports.ts': { LC_ALL: 'nl_NL.UTF-8', LANG: 'nl_NL.UTF-8' },
  'check-ifc-foreign-merge-telling.ts': AMSTERDAM,
  'check-ifc-foreign-werk.ts': AMSTERDAM,
  'check-ifc-foreign-historie-matrix.ts': AMSTERDAM,
  'check-ifc-foreign-groot.ts': AMSTERDAM,
  'check-ifc-foreign-telling-verschil.ts': AMSTERDAM,
};

function checkNames(dir, list) {
  return new Set(readFileSync(join(dir, list), 'utf8').split(/\r?\n/)
    .map(line => line.split('#')[0].trim()).filter(Boolean));
}

export function planningPlan(dir, checks, cases, selected) {
  const matrix = checkNames(dir, 'zone-checks.txt');
  const comparison = checkNames(dir, 'ifc-comparison-checks.txt');
  const problems = [];
  for (const name of BATTERIES) if (!cases.includes(name)) problems.push(`ontbrekende batterij: ${name}`);
  for (const name of cases) if (!BATTERIES.includes(name)) problems.push(`onverwachte batterij: ${name}`);
  for (const name of new Set([...Object.keys(CHECK_SLICES), ...Object.keys(CHECK_ENV), ...matrix, ...comparison])) {
    if (!checks.includes(name)) problems.push(`check met een eigen instelling ontbreekt: ${name}`);
  }

  const targeted = selected !== null;
  const items = [];
  for (const name of selected?.filter(n => checks.includes(n)) ?? checks) {
    const slices = targeted ? 1 : CHECK_SLICES[name] ?? 1;
    const env = targeted && name !== 'check-reports.ts' ? {} : CHECK_ENV[name] ?? {};
    for (let k = 1; k <= slices; k++) {
      const slice = `${k}/${slices}`;
      items.push({
        id: slices === 1 ? name : `${name}#${slice}`,
        src: join(dir, name),
        args: [],
        matrix: !targeted && matrix.has(name),
        env: slices === 1 ? env : { ...env, OPS_SLICE: slice },
      });
    }
  }
  const batteries = selected?.filter(n => cases.includes(n)) ?? cases;
  if (batteries.length) {
    const harness = { src: join(dir, 'harness.ts'), args: batteries.map(name => join(dir, name)), matrix: false };
    items.push({ ...harness, id: 'harness.ts', env: {} });
    if (!targeted) {
      for (const run of [1, 2]) {
        items.push({ ...harness, id: `harness.ts#minutenmodel-${run}`, env: { OPS_MINUTE_MODEL_RUN: String(run) } });
      }
    }
  }
  return { items, problems, comparison, zones: targeted ? [] : ZONES };
}

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function expectedLines(plan) {
  return [
    '# Elke controle van de volledige planningssuite: `matrix` draait ook in elke zone, `los` alleen gewoon.',
    '# Ontbreekt er een, of staat er een te veel, dan is de run rood. Nieuwe check of bewuste wijziging:',
    '# bash tests/planning/run.sh --list-checks > tests/planning/expected-checks.txt',
    `zones ${plan.zones.join(' ')}`,
    ...[...plan.items].sort(byId).map(item => `${item.id} ${item.matrix ? 'matrix' : 'los'}`),
  ];
}

export function parseExpected(text) {
  const expected = { zones: [], kinds: new Map() };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [first, ...rest] = line.split(/\s+/);
    if (first === 'zones') expected.zones = rest;
    else if (rest.length === 1 && (rest[0] === 'matrix' || rest[0] === 'los')) expected.kinds.set(first, rest[0]);
    else throw new Error(`onleesbare regel in de verwachte lijst: ${raw}`);
  }
  return expected;
}

export function expectedRuns(expected) {
  const runs = [];
  for (const [id, kind] of expected.kinds) {
    runs.push(`${id}\t${BASE_ZONE}`);
    if (kind === 'matrix') for (const zone of expected.zones) runs.push(`${id}\t${zone}`);
  }
  return runs;
}

export function planProblems(plan, expected) {
  const problems = [];
  if (plan.zones.join(' ') !== expected.zones.join(' ')) {
    problems.push(`zones: de lijst zegt "${expected.zones.join(' ')}", run.sh zegt "${plan.zones.join(' ')}"`);
  }
  const seenIds = new Set();
  for (const item of plan.items) {
    if (seenIds.has(item.id)) problems.push(`${item.id} staat twee keer in het plan`);
    seenIds.add(item.id);
    const kind = expected.kinds.get(item.id);
    if (!kind) problems.push(`${item.id} staat niet in de verwachte lijst (nieuwe check? zie onderaan)`);
    else if (kind !== (item.matrix ? 'matrix' : 'los')) {
      problems.push(`${item.id}: de lijst zegt "${kind}", run.sh zegt "${item.matrix ? 'matrix' : 'los'}"`);
    }
  }
  for (const id of expected.kinds.keys()) {
    if (!seenIds.has(id)) problems.push(`${id} staat in de verwachte lijst maar draait niet meer`);
  }
  return problems;
}

const runKey = (run) => `${run.item.id}\t${run.zone}`;

function allRuns(plan) {
  return plan.items.flatMap(item => [BASE_ZONE, ...(item.matrix ? plan.zones : [])].map(zone => ({ item, zone })));
}

function runSeconds(run, durations, zoneCount) {
  const total = durations[run.item.id];
  if (typeof total !== 'number') return undefined;
  return total / (run.item.matrix ? 1 + zoneCount : 1);
}

export function runsOfShard(plan, k, n, durations) {
  const runs = allRuns(plan);
  const measured = new Map(runs.map(run => [run, runSeconds(run, durations, plan.zones.length)]));
  const known = [...measured.values()].filter(seconds => seconds > 0).sort((a, b) => a - b);
  const median = known.length > 0 ? known[Math.floor(known.length / 2)] : 1;
  const estimate = (run) => (measured.get(run) > 0 ? measured.get(run) : median);
  const byKey = (a, b) => (runKey(a) < runKey(b) ? -1 : runKey(a) > runKey(b) ? 1 : 0);
  const load = Array(n).fill(0);
  const shardOf = new Map();
  for (const run of [...runs].sort((a, b) => estimate(b) - estimate(a) || byKey(a, b))) {
    const lightest = load.indexOf(Math.min(...load));
    shardOf.set(run, lightest);
    load[lightest] += estimate(run);
  }
  return runs.filter(run => shardOf.get(run) === k - 1);
}

export function longestFirst(runs, durations, zoneCount) {
  const estimate = (run) => (durations[run.item.id] ?? 1) / (run.item.matrix ? 1 + zoneCount : 1);
  return runs.map((run, i) => ({ run, i })).sort((a, b) => estimate(b.run) - estimate(a.run) || a.i - b.i).map(x => x.run);
}

export function durationsFromManifests(manifests) {
  const totals = new Map();
  for (const manifest of manifests) {
    for (const line of manifest.split('\n')) {
      if (!line) continue;
      const [id, , , ms] = line.split('\t');
      totals.set(id, (totals.get(id) ?? 0) + Number(ms));
    }
  }
  const sorted = [...totals.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(sorted.map(([id, ms]) => [id, Math.max(1, Math.round(ms / 1000))]));
}

export function parseShard(value) {
  const m = /^(\d+)\/(\d+)$/.exec(value);
  const k = m ? Number(m[1]) : 0;
  const n = m ? Number(m[2]) : 0;
  if (!m || k < 1 || k > n) throw new Error(`ongeldige shard "${value}": verwacht k/n met 1 <= k <= n`);
  return [k, n];
}

export function countProblems(expected, manifests) {
  const want = new Set(expectedRuns(expected));
  const seen = new Map();
  const red = [];
  for (const manifest of manifests) {
    for (const line of manifest.split('\n')) {
      if (!line) continue;
      const [id, zone, code] = line.split('\t');
      const key = `${id}\t${zone}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
      if (code !== '0') red.push(`${id} (${zone}): exit ${code}`);
    }
  }
  const show = (key) => key.replaceAll('\t', ' in zone ');
  const problems = [...red];
  for (const key of want) {
    const count = seen.get(key) ?? 0;
    if (count === 0) problems.push(`niet gedraaid: ${show(key)}`);
    if (count > 1) problems.push(`${count} keer gedraaid: ${show(key)}`);
  }
  for (const key of seen.keys()) if (!want.has(key)) problems.push(`niet verwacht maar wel gedraaid: ${show(key)}`);
  return { problems, expected: want.size, ran: [...seen.values()].reduce((a, b) => a + b, 0) };
}

function commandCount(argv) {
  const [expectedPath, ...manifestPaths] = argv;
  const expected = parseExpected(readFileSync(expectedPath, 'utf8'));
  const { problems, expected: want, ran } = countProblems(expected, manifestPaths.map(p => readFileSync(p, 'utf8')));
  for (const problem of problems) console.log(`XX  telling: ${problem}`);
  console.log(`${problems.length === 0 ? 'OK ' : 'XX '} telling: ${ran} runs gedraaid in ${manifestPaths.length} delen, ${want} verwacht`);
  return problems.length === 0 ? 0 : 1;
}

async function main(argv) {
  const [command, ...rest] = argv;
  if (command === 'count') return commandCount(rest);
  if (command === 'durations') {
    const durations = durationsFromManifests(rest.map(p => readFileSync(p, 'utf8')));
    console.log(JSON.stringify(durations, null, 0).replaceAll(',"', ',\n"'));
    return 0;
  }
  console.error('Gebruik: planning-pool.mjs count|durations');
  return 2;
}

const isCli = existsSync(process.argv[1]) && fileURLToPath(import.meta.url) === realpathSync(process.argv[1]);
if (isCli) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (err) => {
    console.log(`XX  planning-pool: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
