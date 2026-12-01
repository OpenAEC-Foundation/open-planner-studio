import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';

const root = process.cwd();
const work = join(process.env.RUNNER_TEMP, 'ops-2257');
mkdirSync(work, { recursive: true });
const out = resolve(process.argv.find(arg => arg.startsWith('--out='))?.slice(6));
const base = '8af68ce490ce9899d2c69d82710757dc1412b64d';
const machine = '2affa0bab601443f1a8d649c705c52224ee16183';
const run = (bin, args, cwd = root) => execFileSync(bin, args, { cwd, stdio: 'inherit' });
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const head = git('rev-parse', 'HEAD');
const evidence = { base, head, machine, replays: [], opening: [] };
const journal = () => writeFileSync(out, JSON.stringify(evidence, null, 2));
journal();
const focused = ['tests/planning/run.sh', 'check-ifc-opening-repairs.ts'];
run('bash', focused);
run('bash', ['tests/planning/run.sh', 'check-ifc-foreign-preserve.ts']);
run('bash', ['tests/planning/run.sh', 'check-recovery-gedeelde-globalids.ts']);
execFileSync('bash', ['tests/planning/run.sh', 'check-ifcx-app.ts'], {
  cwd: root, stdio: 'inherit', env: { ...process.env, OPS_IFCX_APP_ONLY: 'vreemde planning met model: muur en alle planningsobjecten houden hun bronpad' },
});
const hash = data => createHash('sha256').update(data).digest('hex');
function proveMutation(path, enabled, disabled, expected) {
  const repairSource = join(root, path);
  const backup = join(work, 'repair.orig.ts');
  run('cp', [repairSource, backup]);
  const original = readFileSync(backup, 'utf8');
  assert.ok(original.includes(enabled));
  let mutation;
  try {
    writeFileSync(repairSource, original.replace(enabled, disabled));
    mutation = spawnSync('bash', focused, { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  } finally {
    run('cp', [backup, repairSource]);
  }
  assert.deepEqual(readFileSync(repairSource), readFileSync(backup));
  assert.equal(mutation.status, 1, (mutation.stdout + mutation.stderr).slice(-6000));
  const red = (mutation.stdout + mutation.stderr).split('\n').filter(line => line.startsWith('XX  '));
  assert.equal(red.length, expected.length, red.join('\n'));
  for (const name of expected) assert.ok(red.some(line => line.includes(name)), red.join('\n'));
  return { path, exit: mutation.status, red, before: hash(original), after: hash(readFileSync(repairSource)) };
}
evidence.mutations = [
  proveMutation('src/services/ifc/foreign/ifcBytesRoute.ts', 'if (stepRepairs?.nestMembers) {', 'if (false && stepRepairs?.nestMembers) {',
    ['een bronverwijzing naar een leeg nest vermeldt welke records eerst in de bron moeten worden hersteld']),
  proveMutation('src/services/ifc/ifcx/taskPathRepairs.ts', 'if (!duplicates.length) return', 'if (duplicates.length >= 0) return',
    ['hersteld.ifcx', 'hersteld-extern.ifcx', 'rechtstreeks schrijfbare']),
];
journal();
const machineFiles = ['artefacten.ts', 'kern.ts', 'run.ts'];
const machineDir = join(root, 'scripts', 'testmachine-804');
run('git', ['fetch', '--no-tags', 'origin', 'refs/pull/1445/head']);
mkdirSync(machineDir, { recursive: true });
for (const name of machineFiles) {
  writeFileSync(join(machineDir, name), execFileSync('git', ['show', `${machine}:scripts/testmachine-804/${name}`], { cwd: root }));
}
for (const [seed, round] of [[101, 49], [102, 73], [103, 42]]) {
  const result = join(work, `machine-${seed}`);
  const command = spawnSync(process.execPath, ['scripts/run-ts.mjs', 'scripts/testmachine-804/run.ts',
    '--seed', String(seed), '--rounds', String(round + 1), '--flags', 'on', '--out', result], { cwd: root, stdio: 'inherit' });
  const rows = readFileSync(join(result, 'runs.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const replay = rows.find(row => row.round === round);
  const duplicateFixture = rows.filter(row => row.start.label.endsWith('dubbele-globalids.ifc'));
  evidence.replays.push({ seed, exit: command.status, replay, duplicateFixture });
  journal();
  console.log('2257 testmachine', JSON.stringify({ seed, round, status: replay?.status, fixture: replay?.start.label,
    ifcxOk: replay?.ifcxOk, ifcxError: replay?.ifcxError, ifcOk: replay?.exportOk }));
}

const node = process.execPath;
const baseDir = join(work, 'basis');
run('git', ['fetch', '--no-tags', 'origin', base]);
run('git', ['worktree', 'add', '--detach', baseDir, base]);
assert.deepEqual(readFileSync(join(baseDir, 'package-lock.json')), readFileSync(join(root, 'package-lock.json')));
symlinkSync(join(root, 'node_modules'), join(baseDir, 'node_modules'), 'dir');
process.env.VITE_OPS_BENCH_BRIDGE = '1';
process.env.NODE_OPTIONS = '--max-old-space-size=6144';
const builds = { base: join(work, 'dist-base'), head: join(work, 'dist-head') };
for (const [side, checkout] of [['base', baseDir], ['head', root]]) {
  run('npx', ['--no-install', 'vite', 'build', '--outDir', builds[side], '--emptyOutDir', '--logLevel', 'warn'], checkout);
}
const sizes = '1000,5000,10000,20000,50000';
const dataset = join(work, 'dataset');
run(node, ['scripts/run-ts.mjs', 'scripts/measure-large-plans-data.ts', '--out', dataset, '--sizes', sizes, '--repeats', '1']);
evidence.datasets = JSON.parse(readFileSync(join(dataset, 'datasets.json'), 'utf8')).datasets.map(({ size, file, fileBytes }) => ({
  size, file, fileBytes, sha256: hash(readFileSync(join(dataset, file))),
}));
const profileEntry = readFileSync(join(root, 'docs/superpowers/evidence/ifc-opening-reader-profile.mjs'), 'utf8');
const profileFile = join(dataset, evidence.datasets.find(row => row.size === 20000).file);
evidence.readerProfiles = [];
for (const [side, checkout] of [['base', baseDir], ['head', root]]) {
  await build({
    stdin: { contents: profileEntry, resolveDir: checkout, sourcefile: 'ifc-opening-reader-profile.mjs' },
    outfile: join(work, `reader-${side}.mjs`), bundle: true, platform: 'node', format: 'esm',
    alias: { '@': join(checkout, 'src') }, define: {
      'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true', 'import.meta.env.MODE': '"production"',
      '__OPS_DEV_INSTANCE__': '"bench"',
    },
  });
}
for (const batch of [0, 1]) {
  const order = batch ? ['head', 'base'] : ['base', 'head'];
  for (const flags of batch ? ['on', 'off'] : ['off', 'on']) {
    for (const side of order) {
      const file = join(work, `reader-${batch}-${flags}-${side}.json`);
      run(node, ['--expose-gc', join(work, `reader-${side}.mjs`), profileFile, flags, file]);
      evidence.readerProfiles.push({ side, flags, batch, ...JSON.parse(readFileSync(file, 'utf8')) });
      journal();
    }
  }
}
const skip = 'interaction,f5,level,save,saveAs,autosave,recovery';
for (let sample = 0; sample < 15; sample++) {
  for (const flags of sample % 2 === 0 ? ['off', 'on'] : ['on', 'off']) {
    for (const side of sample % 2 === 0 ? ['base', 'head'] : ['head', 'base']) {
      const output = join(work, `open-${sample}-${flags}-${side}.json`);
      run(node, ['scripts/measure-large-plans.mjs', '--sizes', sizes, '--repeats', '1', '--out', output,
        '--dist', builds[side], '--dataset-dir', dataset, '--flags', flags === 'on' ? 'ifcForeignContent,ifcx' : '',
        '--skip', skip, '--step-timeout-s', '50']);
      const result = JSON.parse(readFileSync(output, 'utf8'));
      for (const row of result.results) {
        const open = row.runs[0]?.phases.open;
        assert.ok(open?.ok);
        assert.ok(Number.isFinite(open.ms) && Number.isFinite(open.storeMs));
        evidence.opening.push({ sample, flags, side, size: row.size, ms: open.ms, storeMs: open.storeMs });
      }
      journal();
    }
  }
}
for (const { exit, replay } of evidence.replays) {
  assert.ok(replay?.start.label.endsWith('dubbele-globalids.ifc'));
  assert.equal(exit, 0);
  assert.equal(replay.status, 'ok');
  assert.equal(replay.exportOk, true);
  assert.equal(replay.ifcxOk, true);
  assert.equal(replay.heropenIfcOk, true);
  assert.equal(replay.heropenIfcxOk, true);
}
