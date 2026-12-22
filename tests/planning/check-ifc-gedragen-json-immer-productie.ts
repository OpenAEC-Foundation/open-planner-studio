import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ImmerMarkingRun } from './gedragenJsonImmerRoute';
import { createCheckKit } from './checkKit';

const root = process.cwd();
const require = createRequire(path.join(root, 'package.json'));
const esbuild = require('esbuild') as typeof import('esbuild');
const immerProduction = path.join(path.dirname(require.resolve('immer/package.json')), 'dist', 'immer.production.mjs');
const fontkit = require.resolve('fontkit');
const binaryTrie = path.join(path.dirname(createRequire(fontkit).resolve('unicode-properties')), 'binaryTrie.browser.js');
const cache = path.join(root, 'node_modules', '.cache');
let resolvedToProduction = 0;

async function markingRun(): Promise<ImmerMarkingRun> {
  mkdirSync(cache, { recursive: true });
  const work = mkdtempSync(path.join(cache, `ops-check-gedragen-json-immer-productie-${process.pid}-`));
  try {
    const outfile = path.join(work, 'route.mjs');
    await esbuild.build({
      entryPoints: [path.join(root, 'tests/planning/gedragenJsonImmerRoute.ts')],
      outfile, bundle: true, platform: 'node', format: 'esm', logLevel: 'silent',
      alias: { '@': path.join(root, 'src'), '#binary-trie': binaryTrie },
      external: ['react-dom/server'],
      define: {
        'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true', 'import.meta.env.MODE': '"production"',
        '__OPS_DEV_INSTANCE__': '"test"',
      },
      plugins: [{
        name: 'immer-productie',
        setup(build) {
          build.onResolve({ filter: /^immer$/ }, () => { resolvedToProduction++; return { path: immerProduction }; });
        },
      }],
    });
    const { markingWithImmer } = await import(pathToFileURL(outfile).href) as { markingWithImmer: () => Promise<ImmerMarkingRun> };
    return await markingWithImmer();
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const run = await markingRun();

const { eq, finish } = createCheckKit();
eq('de route laadt immer.production.mjs', resolvedToProduction > 0, true);
eq('de productiebouw van Immer heeft geen leesbare copy_ en base_ in de draft-toestand', run.privateFields, false);
eq('het gemengde 0.1-bestand draagt structuur en drie notities', run.carried, 4);
for (const step of run.steps) {
  eq(`${step.label}: de bewerking slaagt met de productiebouw van Immer`, step.error ?? null, null);
  eq(`${step.label}: de markering is die van de volledige writer`, step.marking, step.reference);
}
eq('minstens één gedragen waarde is vervangen', run.steps.some(step => step.marking.some(mark => mark.endsWith(':vervangen'))), true);
finish('ifc-gedragen-json-immer-productie');
