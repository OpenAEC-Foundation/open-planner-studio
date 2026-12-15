// Meetbranch: welke modules zitten in de JS die vóór de welkomstdialoog geladen is, base tegen kandidaat.
// Gebruik: node scripts/proef/opstart-bundel.mjs <opstart-samenvatting.json> base=<rapport.json> kandidaat=<rapport.json>
import { readFileSync } from 'node:fs';

const [summaryFile, ...pairs] = process.argv.slice(2);
const summary = JSON.parse(readFileSync(summaryFile, 'utf8'));
const sets = {};
for (const p of pairs) {
  const [name, file] = p.split('=');
  const report = JSON.parse(readFileSync(file, 'utf8'));
  const byFile = new Map(report.map(r => [r.fileName, r]));
  const loaded = summary[name].resources.filter(r => r.name.endsWith('.js')).map(r => r.name.replace(/^\//, ''));
  const modules = new Map();
  let bytes = 0;
  console.log(`== ${name}: ${loaded.length} JS-bestanden vóór welkom`);
  for (const f of loaded) {
    const chunk = byFile.get(f);
    if (!chunk) { console.log(`  ? ${f} niet in rapport`); continue; }
    bytes += chunk.size ?? 0;
    console.log(`  ${String(Math.round(chunk.size / 1024)).padStart(6)} KiB  ${f}${chunk.isEntry ? ' (entry)' : ''}${chunk.facade ? ' ← ' + chunk.facade : ''}`);
    for (const [id, n] of chunk.modules ?? []) modules.set(id, (modules.get(id) ?? 0) + n);
  }
  const big = report.filter(r => r.type === 'chunk').sort((a, b) => b.size - a.size).slice(0, 8);
  console.log(`  totaal ${Math.round(bytes / 1024)} KiB, ${modules.size} modules; grootste chunks: ${big.map(c => `${c.fileName} ${Math.round(c.size / 1024)}K`).join(', ')}`);
  sets[name] = modules;
}
const [a, b] = Object.keys(sets);
const dir = id => id.replace(/^\/?(src\/[^/]+\/[^/]+|node_modules\/(@[^/]+\/)?[^/]+|[^/]+).*$/, '$1');
for (const [from, to, label] of [[a, b, `alleen in ${b}`], [b, a, `alleen in ${a}`]]) {
  const extra = [...sets[to]].filter(([id]) => !sets[from].has(id));
  const perDir = new Map();
  for (const [id, n] of extra) perDir.set(dir(id), (perDir.get(dir(id)) ?? 0) + n);
  console.log(`== ${label}: ${extra.length} modules, ${Math.round(extra.reduce((s, [, n]) => s + n, 0) / 1024)} KiB (gerenderd)`);
  for (const [d, n] of [...perDir].sort((x, y) => y[1] - x[1]).slice(0, 40)) console.log(`  ${String(Math.round(n / 1024)).padStart(6)} KiB  ${d}`);
  for (const [id, n] of extra.sort((x, y) => y[1] - x[1]).slice(0, 60)) console.log(`    ${String(Math.round(n / 1024)).padStart(5)} KiB  ${id}`);
}
const grew = [...sets[b]].filter(([id]) => sets[a].has(id)).map(([id, n]) => [id, n - sets[a].get(id)]).sort((x, y) => y[1] - x[1]).slice(0, 30);
console.log(`== in beide, het meest gegroeid`);
for (const [id, n] of grew) console.log(`  ${String(Math.round(n / 1024)).padStart(6)} KiB  ${id}`);
