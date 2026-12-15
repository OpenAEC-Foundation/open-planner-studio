// Meetbranch: bouwt de revisie in de huidige map met de eigen vite.config.ts en schrijft per chunk de modules.
// Gebruik (in de checkout): node <dit bestand> <uit.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const out = resolve(process.argv[2]);
const cwd = process.cwd();
const { build } = await import(pathToFileURL(resolve(cwd, 'node_modules/vite/dist/node/index.js')).href);
const report = [];
const plugin = {
  name: 'opstart-rapport',
  generateBundle(_options, bundle) {
    for (const [fileName, item] of Object.entries(bundle)) {
      if (item.type !== 'chunk') {
        report.push({ fileName, type: 'asset', size: typeof item.source === 'string' ? Buffer.byteLength(item.source) : item.source.length });
        continue;
      }
      report.push({
        fileName, type: 'chunk', isEntry: item.isEntry, isDynamicEntry: item.isDynamicEntry, facade: item.facadeModuleId?.replace(cwd, ''),
        size: Buffer.byteLength(item.code), imports: item.imports, dynamicImports: item.dynamicImports,
        modules: Object.entries(item.modules).map(([id, m]) => [id.replace(cwd, '').replace(/\0/g, ''), m.renderedLength]).filter(([, n]) => n > 0),
      });
    }
  },
};
await build({ configFile: resolve(cwd, 'vite.config.ts'), logLevel: 'warn', build: { sourcemap: 'hidden' }, plugins: [plugin] });
writeFileSync(out, JSON.stringify(report));
console.log(`rapport: ${report.length} bestanden → ${out}`);
console.log((readFileSync(resolve(cwd, 'dist/index.html'), 'utf8').match(/<link[^>]*>|<script[^>]*>/g) ?? []).map(tag => `HTML ${tag}`).join('\n'));
