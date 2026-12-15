// Meetbranch: app-start tot de welkomstdialoog, base en kandidaat om en om, elk in een verse browser.
// Per ronde een onbemeten start (tijden, geladen JS) en een start met CPU-profiel van de hoofdthread.
// Gebruik: node scripts/proef/opstart-profiel.mjs <uitmap> <herhalingen> <naam>=<dist> <naam>=<dist> ...
import { createReadStream, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { SourceMapConsumer } from 'source-map-js';

const [outDir, repsArg, ...pairs] = process.argv.slice(2);
const reps = Number(repsArg);
const builds = pairs.map(p => { const [name, dir] = p.split('='); return { name, dir: resolve(dir) }; });
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2',
  '.woff': 'font/woff', '.wasm': 'application/wasm', '.ico': 'image/x-icon', '.md': 'text/markdown; charset=utf-8' };

function serve(dir) {
  const files = new Map();
  const walk = (abs, rel) => {
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(abs, e.name), `${rel}/${e.name}`);
      else if (e.isFile() && !e.name.endsWith('.map')) files.set(`${rel}/${e.name}`, join(abs, e.name));
    }
  };
  walk(dir, '');
  const index = files.get('/index.html');
  const server = createServer((req, res) => {
    let key = '/';
    try { key = decodeURIComponent((req.url ?? '/').split('?')[0]); } catch { /* index */ }
    const file = files.get(key) ?? index;
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    createReadStream(file).pipe(res);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

const consumers = new Map();
function sourceOf(dir, url, line, column) {
  const path = new URL(url).pathname;
  const key = dir + path;
  if (!consumers.has(key)) {
    const mapFile = join(dir, path + '.map');
    consumers.set(key, existsSync(mapFile) ? new SourceMapConsumer(JSON.parse(readFileSync(mapFile, 'utf8'))) : null);
  }
  const c = consumers.get(key);
  if (!c) return path;
  const pos = c.originalPositionFor({ line: line + 1, column });
  return pos.source ? pos.source.replace(/^(\.\.\/)+/, '').replace(/^.*node_modules\//, 'node_modules/') : path;
}

function selfTimes(profile, dir) {
  const byId = new Map(profile.nodes.map(n => [n.id, n]));
  const self = new Map();
  for (let i = 0; i < profile.samples.length; i++) {
    const dt = (profile.timeDeltas[i + 1] ?? 0) / 1000;
    const node = byId.get(profile.samples[i]);
    self.set(node.id, (self.get(node.id) ?? 0) + dt);
  }
  const bySource = new Map(); const byChunk = new Map(); const byFn = new Map();
  for (const [id, ms] of self) {
    const f = byId.get(id).callFrame;
    let src; let chunk;
    if (f.url && f.url.startsWith('http')) {
      chunk = new URL(f.url).pathname;
      src = sourceOf(dir, f.url, f.lineNumber, f.columnNumber);
    } else { chunk = f.functionName || '(native)'; src = chunk; }
    bySource.set(src, (bySource.get(src) ?? 0) + ms);
    byChunk.set(chunk, (byChunk.get(chunk) ?? 0) + ms);
    const fn = `${src}:${f.functionName || '(anon)'}`;
    byFn.set(fn, (byFn.get(fn) ?? 0) + ms);
  }
  return { bySource: Object.fromEntries(bySource), byChunk: Object.fromEntries(byChunk), byFn: Object.fromEntries(byFn) };
}

async function boot(baseUrl, dir, profiled) {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'nl-NL' });
    const page = await context.newPage();
    let cdp;
    if (profiled) {
      cdp = await context.newCDPSession(page);
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
      await cdp.send('Profiler.start');
    }
    await page.goto(baseUrl + '/');
    await page.locator('[data-ops-welcome-dialog]').waitFor({ state: 'attached', timeout: 60_000 });
    const t = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      const res = performance.getEntriesByType('resource').map(r => ({ name: new URL(r.name).pathname, type: r.initiatorType,
        start: Math.round(r.startTime), end: Math.round(r.responseEnd), size: r.encodedBodySize }));
      const paint = Object.fromEntries(performance.getEntriesByType('paint').map(p => [p.name, Math.round(p.startTime)]));
      return { welcome: performance.now(), dcl: nav.domContentLoadedEventEnd, load: nav.loadEventEnd, paint, res };
    });
    const out = { ...t };
    if (profiled) {
      const { profile } = await cdp.send('Profiler.stop');
      out.self = selfTimes(profile, dir);
    }
    return out;
  } finally {
    await browser.close();
  }
}

const servers = [];
for (const b of builds) { const s = await serve(b.dir); servers.push(s); b.url = `http://127.0.0.1:${s.address().port}`; }
const results = Object.fromEntries(builds.map(b => [b.name, []]));
for (let rep = 0; rep < reps; rep++) {
  const shift = rep % builds.length;
  const order = [...builds.slice(shift), ...builds.slice(0, shift)];
  for (const b of order) {
    const plain = await boot(b.url, b.dir, false);
    const prof = await boot(b.url, b.dir, true);
    results[b.name].push({ plain, prof });
    console.log(`ronde ${rep + 1} ${b.name}: welkom ${plain.welcome.toFixed(1)} ms (met profiel ${prof.welcome.toFixed(1)})`);
  }
}
for (const s of servers) s.close();
writeFileSync(join(outDir, 'opstart-profiel.json'), JSON.stringify(results));

const med = a => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const summary = {};
for (const b of builds) {
  const runs = results[b.name];
  const agg = key => {
    const all = new Map();
    for (const r of runs) for (const [k, v] of Object.entries(r.prof.self[key])) all.set(k, [...(all.get(k) ?? []), v]);
    return Object.fromEntries([...all].map(([k, v]) => [k, med([...v, ...Array(runs.length - v.length).fill(0)])]));
  };
  const js = runs[0].plain.res.filter(r => r.name.endsWith('.js'));
  summary[b.name] = { welcome: med(runs.map(r => r.plain.welcome)), welcomeAll: runs.map(r => Math.round(r.plain.welcome)),
    fcp: med(runs.map(r => r.plain.paint['first-contentful-paint'] ?? NaN)), dcl: med(runs.map(r => r.plain.dcl)),
    jsFiles: js.length, jsBytes: js.reduce((s, r) => s + r.size, 0), lastJsEnd: Math.max(...js.map(r => r.end)),
    bySource: agg('bySource'), byChunk: agg('byChunk'), byFn: agg('byFn'), resources: runs[0].plain.res };
}
writeFileSync(join(outDir, 'opstart-samenvatting.json'), JSON.stringify(summary));
for (const b of builds) {
  const s = summary[b.name];
  console.log(`SAMENVATTING ${b.name}: welkom mediaan ${s.welcome.toFixed(1)} ms ${JSON.stringify(s.welcomeAll)}, FCP ${s.fcp}, DCL ${s.dcl.toFixed(1)}, `
    + `JS ${s.jsFiles} bestanden ${(s.jsBytes / 1024).toFixed(0)} KiB, laatste JS binnen ${s.lastJsEnd} ms`);
}
for (const other of builds.slice(1)) {
  const [a, b] = [summary[builds[0].name], summary[other.name]];
  console.log(`=== ${other.name} tegen ${builds[0].name}`);
  for (const key of ['bySource', 'byFn', 'byChunk']) {
    const keys = new Set([...Object.keys(a[key]), ...Object.keys(b[key])]);
    const rows = [...keys].map(k => [k, a[key][k] ?? 0, b[key][k] ?? 0]).sort((x, y) => (y[2] - y[1]) - (x[2] - x[1]));
    console.log(`VERSCHIL ${key} (kandidaat − base, mediaan zelftijd ms): top 25`);
    for (const [k, x, y] of rows.slice(0, 25)) console.log(`  ${(y - x).toFixed(1).padStart(7)}  ${x.toFixed(1).padStart(7)} → ${y.toFixed(1).padStart(7)}  ${k}`);
    console.log(`  … onderaan: ${rows.slice(-5).map(([k, x, y]) => `${k} ${(y - x).toFixed(1)}`).join('; ')}`);
  }
  console.log(`TOTAAL zelftijd base ${Object.values(a.byChunk).reduce((s, v) => s + v, 0).toFixed(1)} kandidaat ${Object.values(b.byChunk).reduce((s, v) => s + v, 0).toFixed(1)}`);
}
