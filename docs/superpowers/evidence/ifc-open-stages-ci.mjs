import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';

const root = process.cwd();
const work = join(process.env.RUNNER_TEMP, 'ops-2257-stages');
mkdirSync(work, { recursive: true });
const out = resolve(process.argv.find(arg => arg.startsWith('--out=')).slice(6));
const full = process.argv.includes('--mb=2');
const sizes = full ? '1000,5000,10000,20000,50000' : '1000,20000';
const samples = full ? 15 : 5;
const base = '8af68ce490ce9899d2c69d82710757dc1412b64d';
const run = (bin, args, cwd = root) => execFileSync(bin, args, { cwd, stdio: 'inherit' });
const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const evidence = { base, head, samples, sizes, opening: [] };
const journal = () => writeFileSync(out, JSON.stringify(evidence, null, 2));
const mark = name => `performance.mark('${name}');`;
journal();

if (full) {
  for (const test of ['ifc-opening-repairs', 'ifc-foreign-preserve', 'recovery-gedeelde-globalids', 'ifc-pset-register', 'ifc-globalid', 'ifc-nesting-index', 'ifc-building-model-guard', 'ifcx-app', 'ifcx-kern']) {
    run('bash', ['tests/planning/run.sh', `check-${test}.ts`]);
  }
  const file = join(root, 'src/services/ifc/ifcReader.ts');
  const backup = join(work, 'nest-original.ts');
  cpSync(file, backup);
  const original = readFileSync(backup, 'utf8');
  const start = 'const preferred = bytes && options.chooseIfcNests?.(bytes, competingNests.values());';
  assert.ok(original.includes(start));
  let mutated;
  try {
    writeFileSync(file, original.replace(start, 'const preferred = undefined;'));
    mutated = spawnSync('bash', ['tests/planning/run.sh', 'check-ifc-opening-repairs.ts'], { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  } finally {
    cpSync(backup, file);
  }
  assert.deepEqual(readFileSync(file), readFileSync(backup));
  assert.equal(mutated.status, 1, (mutated.stdout + mutated.stderr).slice(-6000));
  const failures = (mutated.stdout + mutated.stderr).split('\n').filter(line => line.startsWith('XX  '));
  assert.equal(failures.length, 1, failures.join('\n'));
  assert.ok(failures[0].includes('een bronverwijzing houdt het anders lege nest in stand'), failures[0]);
  evidence.mutation = { exit: mutated.status, failures, before: createHash('sha256').update(original).digest('hex'),
    after: createHash('sha256').update(readFileSync(file)).digest('hex') };
  journal();
}

const baseDir = join(work, 'basis');
run('git', ['fetch', '--no-tags', 'origin', base]);
run('git', ['worktree', 'add', '--detach', baseDir, base]);
assert.deepEqual(readFileSync(join(baseDir, 'package-lock.json')), readFileSync(join(root, 'package-lock.json')));
symlinkSync(join(root, 'node_modules'), join(baseDir, 'node_modules'), 'dir');
process.env.VITE_OPS_BENCH_BRIDGE = '1';
process.env.NODE_OPTIONS = '--max-old-space-size=6144';
const builds = { base: join(work, 'dist-base'), head: join(work, 'dist-head') };
for (const [side, checkout] of [['base', baseDir], ['head', root]]) {
  const backups = [];
  function patch(file, update) {
    const path = join(checkout, file);
    const original = readFileSync(path, 'utf8');
    const updated = update(original);
    assert.notEqual(updated, original, file);
    const backup = join(work, `${side}-${backups.length}.bak`);
    cpSync(path, backup);
    backups.push([path, backup]);
    writeFileSync(path, updated);
  }
  try {
    patch('src/services/fileAccess/webBackend.ts', text => {
      const start = text.indexOf('export async function openedFromFile(');
      const end = text.indexOf('\nfunction openViaInput', start);
      assert.ok(start >= 0 && end > start);
      return text.slice(0, start) + text.slice(start, end)
        .replace('  if ((opts?.binaryExtensions', `  ${mark('ops2257-read-start')}\n  try {\n  if ((opts?.binaryExtensions`)
        .replace('\n}\n', `\n  } finally { ${mark('ops2257-read-end')} }\n}\n`) + text.slice(end);
    });
    patch('src/state/slices/fileSlice/exportImport.ts', text => {
      const start = text.indexOf('    openOpenedFile: async');
      const end = text.indexOf('    exportAs:', start);
      assert.ok(start >= 0 && end > start);
      return text.slice(0, start) + text.slice(start, end)
        .replace('        const parsed = await parseOpenedFile', `        ${mark('ops2257-parse-start')}\n        const parsed = await parseOpenedFile`)
        .replace('        if (!isMultiDocumentImport(parsed)', `        ${mark('ops2257-parse-end')}\n        if (!isMultiDocumentImport(parsed)`)
        .replace('        get().openAsDocument(parsed,', `        ${mark('ops2257-activation-start')}\n        get().openAsDocument(parsed,`) + text.slice(end);
    });
    patch('src/state/documentActivation.ts', text => text
      .replace('  payload.cpmResult = solveProject(', `  ${mark('ops2257-schedule-start')}\n  payload.cpmResult = solveProject(`)
      .replace('  payload.scheduleStale = false;', `  ${mark('ops2257-schedule-end')}\n  payload.scheduleStale = false;`));
    patch('src/services/ifc/ifcReader.ts', text => text
      .replace('  const entities = parseSTEP(content, grammar);', `  const entities = parseSTEP(content, grammar);\n  ${mark('ops2257-lex-end')}`)
      .replace('  const taskIdentityByStepId =', `  ${mark('ops2257-index-end')}\n  const taskIdentityByStepId =`)
      .replace('  const { tasks, taskStepIdMap, taskTimeEntities,', `  ${mark('ops2257-tasks-start')}\n  const { tasks, taskStepIdMap, taskTimeEntities,`)
      .replace('  const { boundaryGuids:', `  ${mark('ops2257-tasks-end')}\n  const { boundaryGuids:`)
      .replace(/^(  (?:const nesting = )?extractNesting\([^\n]*\);)$/m, line => `  ${mark('ops2257-nests-start')}\n${line}\n  ${mark('ops2257-nests-end')}`)
      .replace('  assertIfcIntegrity(content);', `  ${mark('ops2257-reader-start')}\n  assertIfcIntegrity(content);`)
      .replace('  return {\n    project, calendar, tasks, sequences, resources, assignments,',
        `  ${mark('ops2257-reader-end')}\n  return {\n    project, calendar, tasks, sequences, resources, assignments,`));
    run('npx', ['--no-install', 'vite', 'build', '--outDir', builds[side], '--emptyOutDir', '--logLevel', 'warn'], checkout);
  } finally {
    for (const [path, backup] of backups) {
      cpSync(backup, path);
      assert.deepEqual(readFileSync(path), readFileSync(backup));
    }
  }
}
const dataset = join(work, 'dataset');
run(process.execPath, ['scripts/run-ts.mjs', 'scripts/measure-large-plans-data.ts', '--out', dataset, '--sizes', sizes, '--repeats', '1']);
evidence.datasets = JSON.parse(readFileSync(join(dataset, 'datasets.json'), 'utf8')).datasets.map(({ size, file, fileBytes }) => ({
  size, file, fileBytes, sha256: createHash('sha256').update(readFileSync(join(dataset, file))).digest('hex'),
}));
const skip = 'interaction,f5,level,save,saveAs,autosave,recovery';
for (let sample = 0; sample < samples; sample++) {
  for (const flags of sample % 2 === 0 ? ['off', 'on'] : ['on', 'off']) {
    for (const side of sample % 2 === 0 ? ['base', 'head'] : ['head', 'base']) {
      const resultFile = join(work, `open-${sample}-${flags}-${side}.json`);
      run(process.execPath, ['scripts/measure-large-plans.mjs', '--sizes', sizes, '--repeats', '1', '--out', resultFile,
        '--dist', builds[side], '--dataset-dir', dataset, '--flags', flags === 'on' ? 'ifcForeignContent,ifcx' : '',
        '--skip', skip, '--step-timeout-s', '65']);
      const result = JSON.parse(readFileSync(resultFile, 'utf8'));
      for (const row of result.results) {
        const open = row.runs[0]?.phases.open;
        assert.ok(open?.ok && Number.isFinite(open.stages?.reader), JSON.stringify(row));
        if (full && side === 'head') assert.deepEqual(open.stages.repairRequests, [], JSON.stringify(row));
        evidence.opening.push({ sample, flags, side, size: row.size, ...open });
      }
      journal();
    }
  }
}
