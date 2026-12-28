#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const UNIVERSAL = 'universal-apple-darwin';
const V8_VERSION = '158.1.0';
const V8_ARCHIVE_SHA256 = {
  'x86_64-unknown-linux-gnu': 'c5182b69b5530da17d086a99deb595509af439cc26cc3612713087ebd75b7894',
  'aarch64-apple-darwin': 'f122dc10a7007ed2f7473c3f99abef18d728f78b12bbc110ebf3254bd5d21985',
  'x86_64-apple-darwin': '7df8397d1e516232b0d773368c346f9d1e242bc6819a1304391d3e565708e603',
  'x86_64-pc-windows-msvc': '6eda664328789d105601de0388a136ab603c291a1ae2b77e6be99faae0b71745',
};

function fail(message) {
  console.error(`XX ${message}`);
  process.exit(1);
}

function run(program, args, env = {}) {
  const done = spawnSync(program, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, ...env } });
  if (done.status !== 0) fail(`${program} ${args.join(' ')} stopped with ${done.status ?? done.signal}`);
}

function hostTriple() {
  const done = spawnSync('rustc', ['-vV'], { encoding: 'utf8' });
  const host = /^host: (.+)$/m.exec(done.stdout ?? '')?.[1];
  if (!host) fail('rustc -vV says no host triple');
  return host;
}

const target = process.argv[2] || hostTriple();
const triples = target === UNIVERSAL ? ['aarch64-apple-darwin', 'x86_64-apple-darwin'] : [target];
const exe = target.includes('windows') ? '.exe' : '';
const lockedV8 = /\[\[package\]\]\r?\nname = "v8"\r?\nversion = "([^"]+)"/.exec(readFileSync(join(root, 'crates/planner-cli/Cargo.lock'), 'utf8'))?.[1];
if (lockedV8 !== V8_VERSION) fail(`planner-cli uses v8 ${lockedV8}; pin the sha256 of its rusty_v8 archives in ${fileURLToPath(import.meta.url)}`);
const unpinned = triples.filter((triple) => !V8_ARCHIVE_SHA256[triple]);
if (unpinned.length) fail(`no pinned rusty_v8 archive for ${unpinned.join(', ')}`);

run('npm', ['run', 'build:ops']);
for (const triple of triples) {
  run('cargo', ['build', '--release', '--locked', '--manifest-path', 'crates/planner-cli/Cargo.toml', '--target', triple], {
    RUSTY_V8_ARCHIVE_SHA256: V8_ARCHIVE_SHA256[triple],
  });
}

const binaries = join(root, 'src-tauri/binaries');
const placed = (name) => join(binaries, `planner-cli-${name}${exe}`);
mkdirSync(binaries, { recursive: true });
for (const triple of triples) {
  copyFileSync(join(root, 'crates/planner-cli/target', triple, 'release', `planner-cli${exe}`), placed(triple));
}
if (target === UNIVERSAL) run('lipo', ['-create', '-output', placed(UNIVERSAL), ...triples.map(placed)]);
for (const name of target === UNIVERSAL ? [...triples, UNIVERSAL] : triples) {
  if (!exe) chmodSync(placed(name), 0o755);
  console.log(`OK — ${placed(name)}`);
}
