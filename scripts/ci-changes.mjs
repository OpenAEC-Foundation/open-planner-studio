#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const RUST_PATHS = [/^src-tauri\//, /^package\.json$/, /^package-lock\.json$/, /^Cargo\.toml$/, /^Cargo\.lock$/];
const IFC_SAVE_PATHS = [
  /^src\/services\/ifc\//,
  /^src\/state\/slices\/fileSlice\//,
  /^src\/state\/(?:ifc(?:SaveInput|MergePlanning|ForeignGuard|SchemaChoice)|prepareIfcOutput|documentSaveState|saveWorkerBase|savedLiteralCalendars|ownFileReplace|openSourceDocument)\.ts$/,
  /^src\/core\//,
  /^headless\/server\/(?:server|worker)\.mjs$/,
  /^headless\/mcp-server\/src\/(?:host|nodeFs)\.ts$/,
  /^src\/services\/mcp\/tools\/fileTools\.ts$/,
  /^tests\/planning\/ifc-save-oracle\.ts$/,
  /^tests\/fixtures\/ifc-foreign\//,
];

export function touchesRust(files) {
  return files.some(file => RUST_PATHS.some(re => re.test(file)));
}

export function touchesIfcSave(files) {
  return files.some(file => IFC_SAVE_PATHS.some(re => re.test(file)));
}

export function decide(event, listFiles) {
  if (event !== 'pull_request') return { rust: true, ifcSave: false, reason: `${event}: Rust en de pakketlijst` };
  let files;
  try {
    files = listFiles();
  } catch (err) {
    return { rust: true, ifcSave: true, reason: `wijzigingen niet te bepalen (${err instanceof Error ? err.message : String(err)}): alles draait` };
  }
  const rust = touchesRust(files);
  const ifcSave = touchesIfcSave(files);
  return { rust, ifcSave, reason: `${files.length} gewijzigde bestanden; Rust of pakketlijst: ${rust ? 'ja' : 'nee'}, IFC-opslag: ${ifcSave ? 'ja' : 'nee'}` };
}

export const gitFiles = (cwd = process.cwd()) => execFileSync('git', ['diff', '--no-renames', '--name-only', '-z', 'HEAD^1', 'HEAD'], { cwd, encoding: 'utf8' })
  .split('\0').filter(Boolean);

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isCli) {
  const [event = ''] = process.argv.slice(2);
  const { rust, ifcSave, reason } = decide(event, gitFiles);
  console.log(reason);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `rust=${rust}\nifc-save=${ifcSave}\n`);
}
