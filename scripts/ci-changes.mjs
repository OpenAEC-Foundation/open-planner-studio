#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const RUST_PATHS = [/^src-tauri\//, /^Cargo\.toml$/, /^Cargo\.lock$/];
const BUILD_PATHS = [/^package\.json$/, /^package-lock\.json$/, /^\.github\/workflows\/ci\.yml$/, /^scripts\/ci-apt-update\.sh$/];

const touches = (files, paths) => files.some(file => paths.some(re => re.test(file)));

export function changesOf(files) {
  const rust = touches(files, RUST_PATHS);
  return { rust, build: rust || touches(files, BUILD_PATHS) };
}

export function decide(event, listFiles) {
  if (event !== 'pull_request') return { rust: true, build: true, reason: `${event}: alles draait` };
  let files;
  try {
    files = listFiles();
  } catch (err) {
    return { rust: true, build: true, reason: `wijzigingen niet te bepalen (${err instanceof Error ? err.message : String(err)}): alles draait` };
  }
  const { rust, build } = changesOf(files);
  return { rust, build, reason: `${files.length} gewijzigde bestanden; Rust geraakt: ${rust ? 'ja' : 'nee'}; Rust, pakketlijst of build geraakt: ${build ? 'ja' : 'nee'}` };
}

export const gitFiles = (cwd = process.cwd()) => execFileSync('git', ['diff', '--no-renames', '--name-only', '-z', 'HEAD^1', 'HEAD'], { cwd, encoding: 'utf8' })
  .split('\0').filter(Boolean);

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isCli) {
  const [event = ''] = process.argv.slice(2);
  const { rust, build, reason } = decide(event, gitFiles);
  console.log(reason);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `rust=${rust}\nbuild=${build}\n`);
}
