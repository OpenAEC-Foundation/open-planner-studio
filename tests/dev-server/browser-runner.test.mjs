import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runBrowserTests } from '../../scripts/run-browser-tests.mjs';

function runnerFixture(t, name) {
  const temp = mkdtempSync(join(tmpdir(), 'ops-browser-runner-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const root = join(temp, name);
  const cli = join(root, 'node_modules', '@playwright', 'test', 'cli.js');
  mkdirSync(dirname(cli), { recursive: true });
  writeFileSync(join(dirname(cli), 'package.json'), JSON.stringify({ bin: { playwright: 'cli.js' } }));
  writeFileSync(cli, '');
  return { root, cli };
}

test('runner alloceert de browserlane, sluit de headless preflight en forwardt CLI-contract', async (t) => {
  const { root, cli } = runnerFixture(t, 'werkboom-a');
  const events = [];
  const args = ['--grep', 'kritieke flow', 'tests/browser/smoke.spec.ts'];
  const exitCode = await runBrowserTests({
    root,
    allocate: async (actualRoot, lane) => {
      events.push(['allocate', actualRoot, lane]);
      return 3142;
    },
    preflightHeadless: async (options) => {
      events.push(['launch', options]);
      return {
        close: async () => events.push(['close']),
      };
    },
    spawnTest: async ({ executable, cwd, env, args: actualArgs }) => {
      events.push(['spawn', executable, cwd, env, actualArgs]);
      return 17;
    },
    args,
  });

  assert.equal(exitCode, 17, 'de Playwright-exitcode blijft ongewijzigd');
  assert.deepEqual(events, [
    ['allocate', root, 'browser'],
    ['launch', { headless: true }],
    ['close'],
    [
      'spawn',
      process.execPath,
      root,
      {
        OPS_BROWSER_TEST_PORT: '3142',
        OPS_DEV_INSTANCE: 'werkboom-a-browser-test',
      },
      [realpathSync(cli), 'test', ...args],
    ],
  ]);
});

test('runner noemt het exacte herstelcommando als de headless shell ontbreekt', async () => {
  let spawnCalled = false;
  await assert.rejects(
    () => runBrowserTests({
      root: '/tmp/ops-fixture/werkboom-b',
      allocate: async () => 3143,
      preflightHeadless: async () => {
        throw new Error('browserType.launch: executable does not exist');
      },
      spawnTest: async () => {
        spawnCalled = true;
        return 0;
      },
      args: [],
    }),
    (error) => {
      assert.match(error.message, /npx playwright install --only-shell chromium/);
      return true;
    },
  );
  assert.equal(spawnCalled, false, 'zonder headless shell mag de testsuite niet starten');
});

test('een geslaagde headless launch volstaat zonder full-Chromiumpad', async (t) => {
  const { root } = runnerFixture(t, 'werkboom-c');
  const browser = { close: async () => {} };
  const exitCode = await runBrowserTests({
    root,
    allocate: async () => 3144,
    preflightHeadless: async () => browser,
    spawnTest: async () => 0,
    args: ['--list'],
  });

  assert.equal(exitCode, 0);
});

function launcherFixture(t, scripts) {
  const parent = mkdtempSync(join(tmpdir(), 'ops-launcher-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const root = join(parent, 'nested worktree');
  mkdirSync(join(root, 'scripts'), { recursive: true });
  for (const script of ['node-bin', 'dev-port', 'dev-lock', ...scripts]) {
    copyFileSync(new URL(`../../scripts/${script}.mjs`, import.meta.url), join(root, 'scripts', `${script}.mjs`));
  }
  execFileSync('git', ['init', '-q', root]);
  return { parent, root };
}

test('Vite en Tauri starten onder Node met de CLI uit de bovenliggende npm-installatie', (t) => {
  const { parent, root } = launcherFixture(t, ['dev-server', 'tauri-dev']);
  const launch = 'console.log(JSON.stringify({ args: process.argv.slice(2), port: process.env.OPS_DEV_PORT, guarded: process.env.OPS_DEV_GUARDED }));';
  for (const [pkg, bin] of [['vite', 'vite'], ['@tauri-apps/cli', 'tauri']]) {
    const dir = join(parent, 'node_modules', pkg);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ bin: { [bin]: 'entry.cjs' } }));
    writeFileSync(join(dir, 'entry.cjs'), launch);
  }
  const env = { ...process.env };
  delete env.OPS_DEV_GUARDED;
  const run = name => {
    const stdout = execFileSync(process.execPath, [`scripts/${name}.mjs`], { cwd: root, env, encoding: 'utf8' });
    return JSON.parse(stdout.trim().split('\n').at(-1));
  };
  const vite = run('dev-server');
  assert.match(vite.port, /^\d+$/);
  assert.deepEqual(vite.args, []);
  const tauri = run('tauri-dev');
  assert.equal(tauri.port, vite.port);
  assert.equal(tauri.guarded, '1');
  assert.deepEqual(tauri.args.slice(0, 2), ['dev', '--config']);
  assert.equal(tauri.args.length, 3);
  assert.deepEqual(JSON.parse(tauri.args[2]), { build: { devUrl: `http://localhost:${vite.port}` } });
});

test('browsertests en README-screenshots vragen om npm ci als Playwright ontbreekt', (t) => {
  const { root } = launcherFixture(t, ['run-browser-tests', 'browser-shards', 'generate-readme-screenshots']);
  for (const [script, ...args] of [['run-browser-tests', '--list'], ['generate-readme-screenshots']]) {
    const result = spawnSync(process.execPath, [`scripts/${script}.mjs`, ...args], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /@playwright\/test.*npm ci/);
    assert.doesNotMatch(result.stderr, /ERR_MODULE_NOT_FOUND/);
  }
});
