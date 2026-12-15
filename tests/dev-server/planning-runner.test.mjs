import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const planning = join(root, 'tests', 'planning');

function copyOfRunner(checks) {
  const dir = mkdtempSync(join(tmpdir(), 'ops-planning-runner-'));
  const copy = join(dir, 'tests', 'planning');
  mkdirSync(copy, { recursive: true });
  for (const name of ['node_modules', 'src', 'scripts', 'tsconfig.json', 'tsconfig.tests.json']) symlinkSync(join(root, name), join(dir, name));
  for (const name of readdirSync(planning)) if (!name.startsWith('.')) symlinkSync(join(planning, name), join(copy, name));
  for (const [name, body] of Object.entries(checks)) writeFileSync(join(copy, name), body);
  return { dir, runner: join(copy, 'run.sh') };
}

function runTargeted(name, body) {
  const { dir, runner } = copyOfRunner({ [name]: body });
  try {
    const result = spawnSync('bash', [runner, name], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const SIGNAAL = 'import { checkVoltooid } from \'./checkKit\';\n';
const HANGT = `${SIGNAAL}async function main(): Promise<void> {\n  await new Promise<void>(() => {});\n  console.log('OK runner-na-de-toetsen');\n  checkVoltooid();\n}\n`;
const ZONDER_SIGNAAL = /XX {2}check stopte zonder voltooiingssignaal: checkVoltooid\(\) is na de laatste toets niet bereikt/;

function assertRood(result, naam) {
  assert.notEqual(result.status, 0, result.output);
  assert.doesNotMatch(result.output, /OK runner-na-de-toetsen/);
  assert.match(result.output, /EINDOORDEEL planningssuite: ROOD/);
  assert.match(result.output, new RegExp(`${naam.replaceAll('.', '\\.')}`));
}

test('gerichte run: een gewone check die zijn signaal geeft is groen', () => {
  const result = runTargeted('check-zz-runner-groen.ts',
    `${SIGNAAL}async function main(): Promise<void> {\n  await Promise.resolve();\n  console.log('OK runner-groen');\n  checkVoltooid();\n}\nawait main();\n`);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /OK runner-groen/);
  assert.doesNotMatch(result.output, ZONDER_SIGNAAL);
  assert.match(result.output, /EINDOORDEEL planningssuite: GROEN/);
});

test('gerichte run: een check die zonder signaal met exitcode 0 stopt is rood', () => {
  const result = runTargeted('check-zz-runner-stil.ts', 'export {};\nconsole.log(\'klaar zonder signaal\');\nprocess.exit(0);\n');
  assertRood(result, 'check-zz-runner-stil.ts');
  assert.match(result.output, ZONDER_SIGNAAL);
});

test('gerichte run: een synchrone setup-helper die main niet afwacht is rood', () => {
  const result = runTargeted('check-zz-runner-setup.ts', `${HANGT}function setup(): void {\n  void main();\n}\nsetup();\n`);
  assertRood(result, 'check-zz-runner-setup.ts');
  assert.match(result.output, ZONDER_SIGNAAL);
});

test('gerichte run: if (true) main() met een hangende main is rood', () => {
  const result = runTargeted('check-zz-runner-if.ts', `${HANGT}if (true) main();\n`);
  assertRood(result, 'check-zz-runner-if.ts');
  assert.match(result.output, ZONDER_SIGNAAL);
});

test('gerichte run: const p = main() zonder await is rood', () => {
  const result = runTargeted('check-zz-runner-const.ts', `${HANGT}const p = main();\nexport { p };\n`);
  assertRood(result, 'check-zz-runner-const.ts');
  assert.match(result.output, ZONDER_SIGNAAL);
});

test('gerichte run: een top-level await die nooit settlet is rood met exitcode 13 van Node', () => {
  const result = runTargeted('check-zz-runner-await.ts', `${HANGT}await main();\n`);
  assertRood(result, 'check-zz-runner-await.ts');
  assert.match(result.output, /Warning: Detected unsettled top-level await/);
});
