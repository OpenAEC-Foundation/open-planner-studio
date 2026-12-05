import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkVoltooid } from './checkKit';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(join(root, 'package.json'));
const esbuild = require('esbuild') as typeof import('esbuild');
const fontkit = createRequire(join(root, 'tests/planning/x.js')).resolve('fontkit');
const trie = join(dirname(createRequire(fontkit).resolve('unicode-properties')), 'binaryTrie.browser.js');
const WRITER = /[\\/]src[\\/]services[\\/]ifc[\\/]ifcWriter\.ts$/;
const RATE = "ifcTypedReal('IFCMONETARYMEASURE', res.costPerHour)";
const work = mkdtempSync(join(tmpdir(), 'ops-resource-emitter-'));
const outfile = join(work, 'emitter.mjs');
let replaced = 0;
try {
  await esbuild.build({
    entryPoints: [join(root, 'tests/planning/ifcResourceEmitterProef.ts')],
    outfile, bundle: true, platform: 'node', format: 'esm', logLevel: 'error',
    alias: { '@': join(root, 'src'), '#binary-trie': trie },
    external: ['react-dom/server'],
    define: {
      'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true', 'import.meta.env.MODE': '"production"',
      '__OPS_DEV_INSTANCE__': '"test"', 'import.meta.env.BASE_URL': '"/"', '__OPS_IFC_MERGE_COMPARISON__': 'false',
      'globalThis.__OPS_IFC_FIRST_SAVE_ORACLE__': 'true',
    },
    plugins: [{
      name: 'ops-resource-emitter-fout',
      setup(build) {
        build.onLoad({ filter: WRITER }, ({ path }) => {
          const contents = readFileSync(path, 'utf8');
          if (contents.split(RATE).length !== 2) throw new Error(`ifcWriter.ts heeft niet precies één ${RATE}`);
          replaced++;
          return { contents: contents.replace(RATE, "ifcTypedReal('IFCMONETARYMEASURE', res.costPerHour === 91.25 ? 90 : res.costPerHour)"), loader: 'ts' };
        });
      },
    }],
  });
  if (replaced !== 1) throw new Error('ifcWriter.ts kwam niet in de bundel');
  execFileSync(process.execPath, [outfile], { cwd: root, stdio: 'inherit' });
} catch (error) {
  console.log(`XX  ifc-foreign-resources-emitter: ${(error as Error).message.split('\n')[0]}`);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
checkVoltooid();
