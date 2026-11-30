import { createServer } from 'node:http';
import { createReadStream, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';
import { installPickers, prepareFiles } from './measure-large-plans-file.mjs';

const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const index = argv.indexOf(name);
  return index < 0 ? fallback : argv[index + 1];
};
const datasetDirs = option('--dataset-dirs', '').split(',').filter(Boolean).map(dir => resolve(dir));
const outDir = resolve(option('--out', 'profile-804'));
const repeats = Number(option('--repeats', '3'));
const flags = option('--flags', '').split(',').filter(Boolean);
const interval = Number(option('--interval-us', '100'));
const builds = argv.filter(arg => arg.includes('=') && !arg.startsWith('--')).map(arg => {
  const [label, dir] = arg.split('=');
  return { label, dist: resolve(dir) };
});
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.md': 'text/markdown', '.ifc': 'text/plain' };

function serve(dist, dataDir, dataset) {
  const files = new Map();
  const walk = (abs, rel) => {
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(abs, entry.name), `${rel}/${entry.name}`);
      else if (entry.isFile()) files.set(`${rel}/${entry.name}`, join(abs, entry.name));
    }
  };
  walk(dist, '');
  files.set('/__dataset/' + dataset.file, join(dataDir, dataset.file));
  const index = files.get('/index.html');
  const server = createServer((req, res) => {
    let key = '/';
    try { key = decodeURIComponent((req.url ?? '/').split('?')[0]); } catch { key = '/'; }
    const file = files.get(key) ?? index;
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    createReadStream(file).pipe(res);
  });
  return new Promise(done => server.listen(0, '127.0.0.1', () => done(server)));
}

const chunkName = url => (url.split('/').pop() ?? '').replace(/-[A-Za-z0-9_-]{8}\.js$/, '.js');

function summarize(profile) {
  const nodes = new Map(profile.nodes.map(node => [node.id, node]));
  const parent = new Map();
  for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
  const self = new Map();
  for (let i = 0; i < profile.samples.length; i++) {
    const delta = (profile.timeDeltas[i + 1] ?? 0) / 1000;
    self.set(profile.samples[i], (self.get(profile.samples[i]) ?? 0) + delta);
  }
  const keyOf = new Map();
  const nameOf = id => {
    if (keyOf.has(id)) return keyOf.get(id);
    const frame = nodes.get(id).callFrame;
    let key;
    if (frame.functionName) key = `${frame.functionName} @${chunkName(frame.url)}`;
    else {
      const up = parent.get(id);
      const named = up === undefined ? '(root)' : nameOf(up).replace(/^\(anon in (.*)\)$/, '$1');
      key = frame.url ? `(anon in ${named})` : `(program) @${frame.url}`;
    }
    keyOf.set(id, key);
    return key;
  };
  const selfByKey = new Map();
  const inclusiveByKey = new Map();
  let busy = 0;
  for (const [id, ms] of self) {
    const key = nameOf(id);
    if (key.startsWith('(idle)') || nodes.get(id).callFrame.functionName === '(idle)') continue;
    busy += ms;
    selfByKey.set(key, (selfByKey.get(key) ?? 0) + ms);
    const seen = new Set();
    for (let at = id; at !== undefined; at = parent.get(at)) {
      const name = nameOf(at);
      if (seen.has(name)) continue;
      seen.add(name);
      inclusiveByKey.set(name, (inclusiveByKey.get(name) ?? 0) + ms);
    }
  }
  const top = (map, n) => Object.fromEntries([...map].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => [k, Math.round(v * 10) / 10]));
  return { busyMs: Math.round(busy * 10) / 10, self: top(selfByKey, 400), inclusive: top(inclusiveByKey, 600) };
}

async function oneRun(browser, build, dataDir, dataset) {
  const server = await serve(build.dist, dataDir, dataset);
  const base = `http://127.0.0.1:${server.address().port}`;
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'nl-NL' });
  await context.addInitScript(installPickers, { flags, file: dataset.file });
  const page = await context.newPage();
  page.setDefaultTimeout(240_000);
  try {
    await page.goto(base + '/');
    await page.waitForFunction(() => window.__OPS__ !== undefined, null, { timeout: 60_000 });
    await page.locator('[data-ops-welcome-dialog] button').filter({ hasText: /^(Overslaan|Skip)$/ }).click();
    await page.locator('[data-ops-welcome-dialog]').waitFor({ state: 'detached' });
    await prepareFiles(page, dataset, flags);
    await page.waitForTimeout(1500);
    await page.evaluate(name => { window.__nm.nextFile = name; window.__nm.pickedAt = null; }, dataset.file);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval });
    await cdp.send('Profiler.start');
    await page.locator('button.ribbon-btn').filter({ hasText: /^(Open|Openen)$/ }).click();
    const loaded = await page.waitForFunction(({ file, tasks }) => {
      const s = window.__OPS__.store.getState();
      return s.fileHandle?.name === file && s.tasks.length === tasks ? performance.now() : false;
    }, { file: dataset.file, tasks: dataset.tasks }, { polling: 'raf', timeout: 240_000 });
    const storeAt = await loaded.jsonValue();
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const { profile } = await cdp.send('Profiler.stop');
    const pickedAt = await page.evaluate(() => window.__nm.pickedAt);
    return { storeMs: Math.round((storeAt - pickedAt) * 10) / 10, profile };
  } finally {
    await context.close();
    server.close();
  }
}

mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ headless: true });
const results = [];
try {
  for (const dataDir of datasetDirs) {
    const datasets = JSON.parse(readFileSync(join(dataDir, 'datasets.json'), 'utf8')).datasets;
    for (const dataset of datasets) {
      for (let rep = 0; rep < repeats; rep++) {
        const order = builds.slice(rep % builds.length).concat(builds.slice(0, rep % builds.length));
        for (const build of order) {
          const { storeMs, profile } = await oneRun(browser, build, dataDir, dataset);
          const name = `${build.label}-${dataset.tasks}-${rep + 1}`;
          writeFileSync(join(outDir, name + '.cpuprofile.gz'), gzipSync(JSON.stringify(profile)));
          const summary = summarize(profile);
          results.push({ label: build.label, tasks: dataset.tasks, rep: rep + 1, storeMs, ...summary });
          console.log(`${name}: store ${storeMs} ms, busy ${summary.busyMs} ms`);
          writeFileSync(join(outDir, 'profiel.json'), JSON.stringify({ flags, interval, results }, null, 1));
        }
      }
    }
  }
} finally {
  await browser.close();
}

const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const labels = builds.map(build => build.label);
const lines = [`# CPU-profiel openen (schakelaars ${flags.length ? flags.join(',') : 'uit'})`, ''];
for (const tasks of [...new Set(results.map(r => r.tasks))]) {
  const rows = labels.map(label => results.filter(r => r.label === label && r.tasks === tasks));
  lines.push(`## ${tasks} taken`, '', `| | ${labels.join(' | ')} |`, `|---|${labels.map(() => '---:').join('|')}|`);
  lines.push(`| store (ms) | ${rows.map(rs => median(rs.map(r => r.storeMs)).toFixed(1)).join(' | ')} |`);
  lines.push(`| bezig (ms) | ${rows.map(rs => median(rs.map(r => r.busyMs)).toFixed(1)).join(' | ')} |`, '');
  for (const kind of ['inclusive', 'self']) {
    const keys = new Set(rows.flatMap(rs => rs.flatMap(r => Object.keys(r[kind]))));
    const table = [...keys].map(key => ({ key, values: rows.map(rs => median(rs.map(r => r[kind][key] ?? 0))) }));
    const spread = row => Math.max(...row.values) - Math.min(...row.values);
    table.sort((a, b) => spread(b) - spread(a));
    lines.push(`### ${kind}: grootste verschillen`, '', `| functie | ${labels.join(' | ')} |`, `|---|${labels.map(() => '---:').join('|')}|`);
    for (const row of table.slice(0, 70)) lines.push(`| \`${row.key.replace(/\|/g, '/')}\` | ${row.values.map(v => v.toFixed(1)).join(' | ')} |`);
    lines.push('');
  }
}
writeFileSync(join(outDir, 'profiel.md'), lines.join('\n') + '\n');
