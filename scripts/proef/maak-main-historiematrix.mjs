#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASIS = '3065ba45b2eb77e032896c0a8bfa4ae831b88017';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = join(ROOT, 'tests/planning/fixtures/historie-matrix/main.json');
const ESBUILD = join(ROOT, 'node_modules/.bin/esbuild');

mkdirSync(join(ROOT, 'temp'), { recursive: true });
const work = mkdtempSync(join(ROOT, 'temp', 'ops-historiematrix-'));
try {
  const tar = execFileSync('git', ['-C', ROOT, 'archive', BASIS, 'src'], { maxBuffer: 1 << 30 });
  execFileSync('tar', ['-x', '-C', work], { input: tar });
  writeFileSync(join(work, 'entry.ts'), `
import { writeFileSync } from 'node:fs';
import { historyMatrixCases, runMatrixCase, withoutBytes } from ${JSON.stringify(join(ROOT, 'tests/planning/ifcHistoryMatrix.ts'))};
const [root, out, basis] = process.argv.slice(2);
const rows: string[] = [];
for (const c of historyMatrixCases()) rows.push(JSON.stringify(withoutBytes(await runMatrixCase(root, c))));
writeFileSync(out, \`{"basis":\${JSON.stringify(basis)},"gevallen":[\\n\${rows.join(',\\n')}\\n]}\\n\`);
process.exit(0);
`);
  const bundle = join(work, 'entry.mjs');
  execFileSync(ESBUILD, [join(work, 'entry.ts'), '--bundle', '--platform=node', '--format=esm', `--alias:@=${join(work, 'src')}`,
    '--log-level=error', '--external:react-dom/server', '--define:import.meta.env.DEV=false',
    '--define:import.meta.env.PROD=true', '--define:import.meta.env.MODE="production"', '--define:__OPS_DEV_INSTANCE__="test"',
    `--outfile=${bundle}`], { stdio: 'inherit', cwd: ROOT });
  execFileSync(process.execPath, [bundle, ROOT, OUT, BASIS], { stdio: 'inherit', env: { ...process.env, TZ: 'Europe/Amsterdam' } });
  console.log(`OK  historiematrix tegen main ${BASIS}: ${OUT.slice(ROOT.length + 1)}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
