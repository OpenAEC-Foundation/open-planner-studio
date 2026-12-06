import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runBrowserTests } from '../../scripts/run-browser-tests.mjs';

function runnerFixture(t, name) {
  const temp = mkdtempSync(join(tmpdir(), 'ops-browser-runner-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const root = join(temp, name);
  const cli = join(root, 'node_modules', '@playwright', 'test', 'cli.js');
  mkdirSync(dirname(cli), { recursive: true });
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
      [cli, 'test', ...args],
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
