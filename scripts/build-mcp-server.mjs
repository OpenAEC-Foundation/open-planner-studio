#!/usr/bin/env node
import esbuild from 'esbuild';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { esbuildNodeDefines } from './lib/esbuild-node-defines.mjs';
import { assertNoIfcComparison } from './lib/ifc-comparison-bundle.mjs';
import { forbiddenInputs, headlessStubPlugin, metafileInputs } from './lib/headless-bundle.mjs';
import { thirdPartyNotices } from './lib/third-party-notices.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outIdx = process.argv.indexOf('--out');
const outDir = resolve(outIdx >= 0 ? process.argv[outIdx + 1] : join(root, 'dist-mcp-server'));

const appPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
export const MCP_SERVER_PACKAGE_NAME = '@openaec/open-planner-mcp-server';
const BIN_NAME = 'open-planner-mcp';

function embeddedAssets() {
  const assets = {};
  const add = (rel) => {
    const file = join(root, 'public', rel);
    if (!existsSync(file)) throw new Error(`ingebed bestand ontbreekt: public/${rel}`);
    assets[rel] = readFileSync(file, 'utf8');
  };
  add('agent/planning-guide.md');
  for (const name of readdirSync(join(root, 'public', 'skills')).sort()) {
    if (existsSync(join(root, 'public', 'skills', name, 'SKILL.md'))) add(`skills/${name}/SKILL.md`);
  }
  return assets;
}

const assets = embeddedAssets();
const assetsPlugin = {
  name: 'ops-embedded-assets',
  setup(build) {
    build.onResolve({ filter: /^ops:embedded-assets$/ }, (args) => ({ path: args.path, namespace: 'ops-embedded-assets' }));
    build.onLoad({ filter: /.*/, namespace: 'ops-embedded-assets' }, () => ({
      contents: `export const EMBEDDED_ASSETS = Object.freeze(${JSON.stringify(assets)});`,
      loader: 'js',
    }));
  },
};

function reportFiles() {
  const pdfDir = join(root, 'src/services/pdf');
  const files = { 'hb-subset.wasm': readFileSync(join(pdfDir, 'vendor/hb-subset.wasm')).toString('base64') };
  for (const name of readdirSync(join(pdfDir, 'fonts')).sort()) {
    if (name.endsWith('.ttf')) files[name] = readFileSync(join(pdfDir, 'fonts', name)).toString('base64');
  }
  const localesDir = join(root, 'src/i18n/locales');
  const locales = {};
  for (const lng of readdirSync(localesDir).sort()) {
    const bundles = {};
    for (const ns of ['common', 'task', 'report']) bundles[ns] = JSON.parse(readFileSync(join(localesDir, lng, `${ns}.json`), 'utf8'));
    locales[lng] = JSON.stringify(bundles);
  }
  const licenses = [join(pdfDir, 'vendor/HarfBuzz-LICENSE.txt'), ...readdirSync(join(pdfDir, 'fonts')).sort()
    .filter((name) => name.endsWith('-OFL.txt')).map((name) => join(pdfDir, 'fonts', name))]
    .map((file) => `## ${relative(pdfDir, file)}\n\n\`\`\`\n${readFileSync(file, 'utf8').trim()}\n\`\`\`\n`);
  return { files, locales, licenses };
}

const report = reportFiles();
const reportFilesPlugin = {
  name: 'ops-report-files',
  setup(build) {
    build.onResolve({ filter: /^ops:report-files$/ }, (args) => ({ path: args.path, namespace: 'ops-report-files' }));
    build.onLoad({ filter: /.*/, namespace: 'ops-report-files' }, () => ({
      contents: `export const REPORT_FILES = Object.freeze(${JSON.stringify(report.files)});\n`
        + `export const REPORT_LOCALES = Object.freeze(${JSON.stringify(report.locales)});`,
      loader: 'js',
    }));
  },
};

const ifcxSaveWasm = readFileSync(join(root, 'src/services/ifc/ifcx/vendor/ifcx-save.wasm')).toString('base64');
const ifcxSavePlugin = {
  name: 'ops-ifcx-save',
  setup(build) {
    build.onResolve({ filter: /^ops:ifcx-save$/ }, (args) => ({ path: args.path, namespace: 'ops-ifcx-save' }));
    build.onLoad({ filter: /.*/, namespace: 'ops-ifcx-save' }, () => ({
      contents: `export const IFCX_SAVE_WASM = ${JSON.stringify(ifcxSaveWasm)};`,
      loader: 'js',
    }));
  },
};

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const result = await esbuild.build({
  entryPoints: [join(root, 'headless/mcp-server/src/main.ts')],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: join(outDir, 'server.mjs'),
  alias: { '@': join(root, 'src'), '#binary-trie': join(root, 'node_modules/unicode-properties/binaryTrie.browser.js') },
  plugins: [headlessStubPlugin(root, MCP_SERVER_PACKAGE_NAME), assetsPlugin, reportFilesPlugin, ifcxSavePlugin],
  metafile: true,
  minifySyntax: true,
  legalComments: 'eof',
  logLevel: 'warning',
  banner: {
    js: `#!/usr/bin/env node\n// ${MCP_SERVER_PACKAGE_NAME} ${appPkg.version} — ${appPkg.license}. Gebouwd met scripts/build-mcp-server.mjs; niet met de hand bewerken.`,
  },
  define: esbuildNodeDefines('mcp-server', {
    'import.meta.env.BASE_URL': '"/"',
    '__APP_VERSION__': JSON.stringify(appPkg.version),
  }),
});

const inputs = metafileInputs(result.metafile);
const leaks = forbiddenInputs(inputs, ['src/hooks/']);
if (leaks.length > 0) {
  console.error(`XX de MCP-serverbundel bevat ${leaks.length} verboden input(s):\n  ${leaks.join('\n  ')}`);
  process.exit(1);
}
assertNoIfcComparison(readFileSync(join(outDir, 'server.mjs'), 'utf8'), 'de MCP-serverbundel');
chmodSync(join(outDir, 'server.mjs'), 0o755);

let notices;
try {
  notices = thirdPartyNotices(inputs);
} catch (error) {
  console.error(`XX ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
writeFileSync(join(outDir, 'THIRD-PARTY-NOTICES.md'), `# Third-party notices

\`server.mjs\` of ${MCP_SERVER_PACKAGE_NAME} ${appPkg.version} bundles code from the packages below. Their
licenses and copyright notices follow in full. Generated by scripts/build-mcp-server.mjs from the bundle
metafile.

Bundled packages: ${notices.packages.join(', ')}.

${notices.sections}

# Report fonts and HarfBuzz

\`server.mjs\` also carries the fonts and the HarfBuzz subsetter of the PDF report, from \`src/services/pdf/\`.

${report.licenses.join('\n')}`);

const pkg = {
  name: MCP_SERVER_PACKAGE_NAME,
  version: appPkg.version,
  description: 'Headless MCP server of Open Planner Studio: the planner_* tools of the desktop app, on an IFC schedule on disk, without the app.',
  license: appPkg.license,
  repository: { type: 'git', url: 'https://github.com/OpenAEC-Foundation/open-planner-studio' },
  type: 'module',
  bin: { [BIN_NAME]: './server.mjs' },
  main: './server.mjs',
  files: ['server.mjs', 'README.md', 'LICENSE', 'LICENSE.GPL', 'THIRD-PARTY-NOTICES.md'],
  engines: { node: '>=22' },
};
writeFileSync(join(outDir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
copyFileSync(join(root, 'LICENSE'), join(outDir, 'LICENSE'));
copyFileSync(join(root, 'LICENSE.GPL'), join(outDir, 'LICENSE.GPL'));
writeFileSync(join(outDir, 'README.md'), `# ${MCP_SERVER_PACKAGE_NAME}

Headless MCP server of [Open Planner Studio](https://github.com/OpenAEC-Foundation/open-planner-studio), version ${appPkg.version}.
The same \`planner_*\` tools as the MCP bridge in the desktop app, on a schedule in memory, with the files
in one working folder. No desktop app, no browser. Node ${pkg.engines.node}, one file, no dependencies.
While the Open Planner Studio desktop app runs, it does not replace an existing file (see \`--discovery-dir\`).

\`\`\`bash
node server.mjs --root /path/to/schedules                 # stdio (default)
OPS_MCP_TOKEN=... node server.mjs --transport http        # streamable HTTP on 127.0.0.1:3878/mcp
node server.mjs --help
\`\`\`

Claude Code: \`claude mcp add open-planner -- node /path/to/server.mjs --root /path/to/schedules\`

Documentation (Dutch): docs/headless-mcp.md in the repository. License: ${appPkg.license} (see LICENSE and LICENSE.GPL).
The bundle contains third-party code (${notices.packages.join(', ')}); see THIRD-PARTY-NOTICES.md.
`);

const kb = (result.metafile.outputs[relative(process.cwd(), join(outDir, 'server.mjs')).replace(/\\/g, '/')]?.bytes ?? 0) / 1024;
console.log(`OK — ${MCP_SERVER_PACKAGE_NAME}@${appPkg.version} gebouwd in ${relative(root, outDir) || '.'} ` +
  `(${inputs.length} bronmodules, ${Object.keys(assets).length} ingebedde teksten${kb ? `, ${kb.toFixed(0)} KB` : ''}).`);
