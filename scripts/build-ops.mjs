#!/usr/bin/env node
import esbuild from 'esbuild';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { esbuildNodeDefines } from './lib/esbuild-node-defines.mjs';
import { assertNoIfcComparison } from './lib/ifc-comparison-bundle.mjs';
import { forbiddenInputs, headlessStubPlugin, metafileInputs } from './lib/headless-bundle.mjs';
import { headlessAssetBytes, headlessAssetFiles } from './lib/headless-assets.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outIdx = process.argv.indexOf('--out');
const outDir = resolve(outIdx >= 0 ? process.argv[outIdx + 1] : join(root, 'dist-ops'));
const outfile = join(outDir, 'ops.mjs');
const appPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const fail = (message) => {
  console.error(`XX ${message}`);
  process.exit(1);
};

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const result = await esbuild.build({
  entryPoints: [join(root, 'headless/ops/entry.ts')],
  bundle: true,
  platform: 'neutral',
  conditions: ['browser'],
  mainFields: ['browser', 'module', 'main'],
  target: 'es2022',
  format: 'esm',
  outfile,
  alias: { '@': join(root, 'src'), '#binary-trie': join(root, 'node_modules/unicode-properties/binaryTrie.browser.js') },
  plugins: [headlessStubPlugin(root, 'the ops bundle')],
  metafile: true,
  minifySyntax: true,
  legalComments: 'eof',
  logLevel: 'warning',
  define: esbuildNodeDefines('ops', {
    'process.env.NODE_ENV': '"production"',
    'import.meta.env.BASE_URL': '"/"',
    '__APP_VERSION__': JSON.stringify(appPkg.version),
  }),
});

const code = readFileSync(outfile, 'utf8');
const nodeGlobals = [...new Set([...code.matchAll(/(?<![.\w$'"/])(?:process|Buffer)\.[A-Za-z_$][\w$]*/g)].map((match) => match[0]))];
if (nodeGlobals.length > 0) fail(`de ops-bundel gebruikt Node-globals: ${nodeGlobals.join(', ')}`);

const forbidden = forbiddenInputs(metafileInputs(result.metafile), ['src/hooks/']);
if (forbidden.length > 0) fail(`de ops-bundel bevat ${forbidden.length} verboden input(s):\n  ${forbidden.join('\n  ')}`);
assertNoIfcComparison(code, 'de ops-bundel');

const { commandsJson } = await import(pathToFileURL(outfile).href);
writeFileSync(join(outDir, 'commands.json'), commandsJson());

const assets = headlessAssetFiles(root);
let assetBytes = 0;
for (const [name, file] of assets) {
  const bytes = headlessAssetBytes(file);
  mkdirSync(dirname(join(outDir, 'assets', name)), { recursive: true });
  writeFileSync(join(outDir, 'assets', name), bytes);
  assetBytes += bytes.length;
}

console.log(`OK — ops-bundel ${appPkg.version} in ${relative(root, outDir) || '.'}: ops.mjs ${(code.length / 1024).toFixed(0)} KB, commands.json, `
  + `${assets.size} bestanden in assets/ (${(assetBytes / 1024).toFixed(0)} KB), geen Node-modules of -globals.`);
