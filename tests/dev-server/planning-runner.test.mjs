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
  for (const name of ['node_modules', 'src', 'tsconfig.json', 'tsconfig.tests.json']) symlinkSync(join(root, name), join(dir, name));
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

const HANGT = 'export {};\nlet klaar = false;\nasync function main(): Promise<void> {\n  await new Promise<void>(() => {});\n  klaar = true;\n}\n';
const EINDE = 'process.on(\'exit\', () => { if (!klaar) console.log(\'XX niet klaar\'); });\n';

test('gerichte run: een afgewachte main die settlet is groen', () => {
  const result = runTargeted('check-zz-runner-groen.ts',
    'export {};\nasync function main(): Promise<void> {\n  await Promise.resolve();\n  console.log(\'OK runner-groen\');\n}\nawait main();\n');
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /OK runner-groen/);
  assert.match(result.output, /EINDOORDEEL planningssuite: GROEN/);
});

test('gerichte run: if (true) main() met een hangende main is rood', () => {
  const result = runTargeted('check-zz-runner-if.ts', `${HANGT}${EINDE}if (true) main();\n`);
  assert.notEqual(result.status, 0, result.output);
  assert.match(result.output, /check-zz-runner-if\.ts: elke belofte op moduleniveau loopt via een directe await: regel \d+ \(belofte zonder await\): main\(\)/);
  assert.match(result.output, /EINDOORDEEL planningssuite: ROOD/);
});

test('gerichte run: const p = main() zonder await is rood', () => {
  const result = runTargeted('check-zz-runner-const.ts', `${HANGT}${EINDE}const p = main();\nexport { p };\n`);
  assert.notEqual(result.status, 0, result.output);
  assert.match(result.output, /check-zz-runner-const\.ts: elke belofte op moduleniveau loopt via een directe await: regel \d+ \(belofte zonder await\): main\(\)/);
  assert.match(result.output, /EINDOORDEEL planningssuite: ROOD/);
});

test('gerichte run: een top-level await die nooit settlet is rood met exitcode 13 van Node', () => {
  const result = runTargeted('check-zz-runner-await.ts', `${HANGT}await main();\n`);
  assert.notEqual(result.status, 0, result.output);
  assert.match(result.output, /check-zz-runner-await\.ts: elke belofte op moduleniveau loopt via een directe await$/m);
  assert.match(result.output, /Warning: Detected unsettled top-level await/);
  assert.match(result.output, /EINDOORDEEL planningssuite: ROOD \(exit 1\)/);
});
