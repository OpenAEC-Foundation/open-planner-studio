#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let text = readFileSync(join(ROOT, 'scripts/measure-large-plans.mjs'), 'utf8');
const swaps = [
  [
    "window.addEventListener(type, e => { nm.input[type] = e.timeStamp; }, { capture: true, passive: true });",
    "window.addEventListener(type, e => { nm.input[type] = e.timeStamp; if (type === 'wheel') (nm.wheels ??= []).push([e.timeStamp, performance.now()]); }, { capture: true, passive: true });",
  ],
  [
    "      const t2 = await ev(() => performance.now());\n",
    "      const t2 = await ev(() => performance.now());\n      r.detail = await ev(() => ({ wheels: window.__nm.wheels ?? [], paints: window.__nm.paintLog.map(p => [p.s, p.e]) }));\n",
  ],
];
for (const [from, to] of swaps) {
  if (text.split(from).length !== 2) {
    console.error(`harnesstekst niet precies één keer gevonden: ${from.slice(0, 80)}`);
    process.exit(2);
  }
  text = text.replace(from, to);
}
const copy = join(ROOT, 'scripts', 'measure-large-plans-detail.mjs');
writeFileSync(copy, text);
const run = spawnSync(process.execPath, [copy, ...process.argv.slice(2)], { cwd: ROOT, stdio: 'inherit' });
process.exit(run.status ?? 1);
