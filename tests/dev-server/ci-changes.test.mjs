import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changesOf, decide } from '../../scripts/ci-changes.mjs';

test('changesOf: src-tauri is Rust en bouwen; de pakketlijst en de build zelf alleen bouwen; de rest niets', () => {
  const both = { rust: true, build: true };
  const none = { rust: false, build: false };
  assert.deepEqual(changesOf(['src-tauri/src/main.rs']), both);
  assert.deepEqual(changesOf(['src-tauri/Cargo.lock']), both);
  assert.deepEqual(changesOf(['src-tauri/Cargo.toml']), both);
  assert.deepEqual(changesOf(['Cargo.toml']), both);
  assert.deepEqual(changesOf(['Cargo.lock']), both);
  assert.deepEqual(changesOf(['package.json']), { rust: false, build: true });
  assert.deepEqual(changesOf(['package-lock.json']), { rust: false, build: true });
  assert.deepEqual(changesOf(['.github/workflows/ci.yml']), { rust: false, build: true });
  assert.deepEqual(changesOf(['scripts/ci-apt-update.sh']), { rust: false, build: true });
  assert.deepEqual(changesOf(['.github/workflows/codeql.yml', '.github/workflows/live.yml']), none);
  assert.deepEqual(changesOf(['src/engine/renderer/GanttRenderer.ts', 'docs/x.md', 'public/docs/nl/a.md']), none);
  assert.deepEqual(changesOf(['headless/server/package.json']), none, 'alleen de pakketlijst in de root');
  assert.deepEqual(changesOf([]), none);
});

test('decide: buiten een PR draait alles; een fout bij het vergelijken laat ook alles draaien', () => {
  const outcome = (event, listFiles) => { const { rust, build } = decide(event, listFiles); return { rust, build }; };
  for (const event of ['push', 'schedule']) assert.deepEqual(outcome(event, () => []), { rust: true, build: true });
  assert.deepEqual(outcome('pull_request', () => ['src/a.ts']), { rust: false, build: false });
  assert.deepEqual(outcome('pull_request', () => ['src-tauri/src/lib.rs']), { rust: true, build: true });
  const fail = () => { throw new Error('geen ouder'); };
  assert.deepEqual(outcome('pull_request', fail), { rust: true, build: true });
  assert.match(decide('pull_request', fail).reason, /geen ouder/);
});

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

test('een leeg label-event kan de laatste echte test-check niet overschrijven (552)', () => {
  const yaml = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const job = yaml.match(/^  test:\n((?:[ \t]+[^\n]*\n|\n)*)/m)?.[1];
  assert.ok(job, 'de afsluitende test-job bestaat');
  const expression = job.match(/^    name: \$\{\{ (.+) \}\}\s*$/m)?.[1] ?? "'test'";
  const name = (eventName, event) => runInNewContext(expression, { github: { event_name: eventName, event } });
  for (const action of ['opened', 'synchronize', 'reopened']) {
    assert.equal(name('pull_request', { action }), 'test');
  }
  for (const event of ['push', 'schedule', 'workflow_dispatch']) assert.equal(name(event, {}), 'test');
  assert.equal(name('pull_request', { action: 'labeled', label: { name: 'browsertests' } }), 'test');
  for (const label of ['bug', 'documentation', 'agent-ticket']) {
    assert.notEqual(name('pull_request', { action: 'labeled', label: { name: label } }), 'test',
      `${label}: een overgeslagen lege run moet een andere checknaam hebben`);
  }
});

const script = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'ci-changes.mjs');

function cliOn(change) {
  const dir = mkdtempSync(join(tmpdir(), 'ops-ci-changes-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  try {
    git('init', '-q');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'test');
    git('config', 'commit.gpgsign', 'false');
    for (const [file, text] of [
      ['src-tauri/icons/icon.ico', 'een icoon dat groot genoeg is om als verplaatsing herkend te worden\n'.repeat(20)],
      ['src-tauri/src/oud.rs', 'fn oud() {}\n'],
      ['docs/leesmij.md', 'tekst\n'],
    ]) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    git('add', '-A');
    git('commit', '-q', '-m', 'basis');
    change(dir);
    git('add', '-A');
    git('commit', '-q', '-m', 'wijziging');
    const output = join(dir, '.output');
    execFileSync(process.execPath, [script, 'pull_request'], { cwd: dir, env: { ...process.env, GITHUB_OUTPUT: output } });
    return readFileSync(output, 'utf8').trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const RUST = 'rust=true\nbuild=true';

test('git: een verplaatsing uit src-tauri/ telt als Rust-wijziging', () => {
  assert.equal(cliOn((dir) => renameSync(join(dir, 'src-tauri/icons/icon.ico'), join(dir, 'docs/icon.ico'))), RUST);
});

test('git: een verwijdering in src-tauri/ telt als Rust-wijziging', () => {
  assert.equal(cliOn((dir) => unlinkSync(join(dir, 'src-tauri/src/oud.rs'))), RUST);
});

test('git: een pad met een niet-ASCII-teken in src-tauri/ telt als Rust-wijziging', () => {
  assert.equal(cliOn((dir) => writeFileSync(join(dir, 'src-tauri/src/één.rs'), 'fn een() {}\n')), RUST);
});

test('git: Cargo.toml in de root telt als Rust-wijziging', () => {
  assert.equal(cliOn((dir) => writeFileSync(join(dir, 'Cargo.toml'), '[workspace]\n')), RUST);
});

test('git: de pakketlijst in de root laat bouwen, maar is geen Rust-wijziging', () => {
  assert.equal(cliOn((dir) => writeFileSync(join(dir, 'package.json'), '{}\n')), 'rust=false\nbuild=true');
});

test('git: alleen documentatie is geen Rust-wijziging', () => {
  assert.equal(cliOn((dir) => writeFileSync(join(dir, 'docs/leesmij.md'), 'andere tekst\n')), 'rust=false\nbuild=false');
});
