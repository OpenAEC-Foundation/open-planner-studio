#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createReadStream, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const values = name => argv.flatMap((a, i) => (a === name ? [argv[i + 1]] : []));
const one = (name, fallback) => values(name)[0] ?? fallback;
const builds = values('--dist').map(v => { const [label, path] = v.split('='); return { label, path: resolve(path) }; });
const SIZES = one('--sizes', '1000,10000').split(',').map(Number);
const OUT = resolve(one('--out', 'build/probe-804'));
const DPRS = one('--dpr', '1').split(',').map(Number);
const TRACE = argv.includes('--trace');
const SCROLL_STEPS = Number(one('--scroll-steps', '30'));
const ZOOM_STEPS = Number(one('--zoom-steps', '8'));
const REPEATS = Number(one('--repeats', '1'));
mkdirSync(OUT, { recursive: true });

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2',
  '.woff': 'font/woff', '.wasm': 'application/wasm', '.md': 'text/markdown; charset=utf-8', '.ifc': 'text/plain; charset=utf-8' };
function serve(dir) {
  const files = new Map();
  const walk = (abs, rel) => {
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(abs, entry.name), `${rel}/${entry.name}`);
      else if (entry.isFile()) files.set(`${rel}/${entry.name}`, join(abs, entry.name));
    }
  };
  walk(dir, '');
  const index = files.get('/index.html');
  const server = createServer((req, res) => {
    let key = '/';
    try { key = decodeURIComponent((req.url ?? '/').split('?')[0]); } catch { key = '/'; }
    const file = files.get(key) ?? index;
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    createReadStream(file).pipe(res);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

const INIT = `(() => {
  const nm = window.__nm = { input: 0, paints: [], lt: [] };
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) nm.lt.push(e.startTime + e.duration); }).observe({ type: 'longtask', buffered: true }); } catch {}
  window.addEventListener('wheel', e => { nm.input = e.timeStamp; performance.mark('probe-wheel'); }, { capture: true, passive: true });
  let inPaint = false;
  const origFill = CanvasRenderingContext2D.prototype.fillRect;
  CanvasRenderingContext2D.prototype.fillRect = function (x, y, w, h) {
    if (x === 0 && y === 0 && !inPaint && this.canvas.dataset && this.canvas.dataset.testid === 'gantt-primary-canvas') {
      inPaint = true;
      const rec = { s: performance.now(), e: null };
      nm.paints.push(rec);
      performance.mark('probe-paint-start');
      queueMicrotask(() => { rec.e = performance.now(); inPaint = false; performance.mark('probe-paint-end'); });
    }
    return origFill.call(this, x, y, w, h);
  };
  const origRaf = window.requestAnimationFrame;
  nm.rafCalls = 0;
  window.requestAnimationFrame = function (cb) { nm.rafCalls++; return origRaf.call(window, cb); };
  nm.wait = (p0, timeoutMs) => new Promise(resolve => {
    const start = performance.now();
    const tick = () => {
      if (nm.paints.length > p0 && nm.paints[p0].e != null) { resolve(nm.paints[p0]); return; }
      if (performance.now() - start > timeoutMs) { resolve(null); return; }
      origRaf.call(window, tick);
    };
    origRaf.call(window, tick);
  });
})();`;

const work = join(OUT, 'data');
const dataRun = spawnSync(process.execPath, ['scripts/run-ts.mjs', 'scripts/measure-large-plans-data.ts', '--out', work, '--sizes', SIZES.join(','), '--repeats', '1'], { cwd: ROOT, stdio: 'inherit' });
if (dataRun.status !== 0) process.exit(1);
const datasets = JSON.parse(readFileSync(join(work, 'datasets.json'), 'utf8')).datasets;

const browsers = new Map();
for (const dpr of DPRS) browsers.set(dpr, await chromium.launch({ headless: true, args: [`--force-device-scale-factor=${dpr}`] }));
const results = [];

async function route(build, baseUrl, ds, buf, dpr, rep) {
  const browser = browsers.get(dpr);
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'nl-NL' });
  await context.addInitScript(INIT);
  const page = await context.newPage();
  page.on('dialog', d => { void d.accept(); });
  const ev = (fn, a) => page.evaluate(fn, a);
  const quiet = async (ms = 800) => {
    let last = -1; let since = Date.now(); const t = Date.now();
    while (Date.now() - t < 60_000) {
      const c = await ev(() => window.__nm.lt.length + window.__nm.paints.length);
      if (c !== last) { last = c; since = Date.now(); } else if (Date.now() - since >= ms) return;
      await new Promise(r => setTimeout(r, 100));
    }
  };
  const record = { label: build.label, size: ds.size, dpr, rep, scroll: [], zoom: [] };
  try {
    await page.goto(baseUrl + '/');
    await page.waitForFunction(() => window.__OPS__ !== undefined, null, { timeout: 60_000 });
    await page.locator('[data-ops-welcome-dialog]').waitFor({ state: 'attached', timeout: 60_000 });
    await page.locator('[data-ops-welcome-dialog] button').filter({ hasText: /^(Overslaan|Skip)$/ }).click();
    await page.locator('[data-ops-welcome-dialog]').waitFor({ state: 'detached' });
    await quiet(1000);
    const chooserP = page.waitForEvent('filechooser');
    await page.locator('button.ribbon-btn').filter({ hasText: /^(Open|Openen)$/ }).click();
    const chooser = await chooserP;
    await chooser.setFiles({ name: ds.file, mimeType: 'application/octet-stream', buffer: buf });
    await page.waitForFunction(n => window.__OPS__.store.getState().tasks.length === n, ds.tasks, { timeout: 120_000 });
    await quiet(1500);
    const canvas = page.getByTestId('gantt-primary-canvas');
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await quiet(500);
    const steps = async (n, dy, shift, into) => {
      if (shift) await page.keyboard.down('Shift');
      for (let i = 0; i < n; i++) {
        const before = await ev(() => ({ p0: window.__nm.paints.length, raf: window.__nm.rafCalls, now: performance.now() }));
        await page.mouse.wheel(0, dy);
        const hit = await ev(([p0]) => window.__nm.wait(p0, 3000), [before.p0]);
        const after = await ev(([p0, t]) => ({ input: window.__nm.input, paints: window.__nm.paints.slice(p0).map(p => [p.s, p.e]), raf: window.__nm.rafCalls, now: performance.now(), t }), [before.p0, before.now]);
        into.push({ armedAt: before.now, input: after.input, hit: hit ? [hit.s, hit.e] : null, lat: hit ? hit.e - after.input : null,
          paintsSinceArm: after.paints, rafCallsInStep: after.raf - before.raf, doneAt: after.now });
      }
      if (shift) await page.keyboard.up('Shift');
    };
    if (TRACE && rep === 0) await browser.startTracing(page, { categories: [
      'devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame',
      'blink.user_timing', 'v8.execute', 'toplevel', 'disabled-by-default-v8.cpu_profiler', 'blink', 'cc', 'gpu', 'latencyInfo',
    ] });
    await steps(SCROLL_STEPS, 300, true, record.scroll);
    await quiet(800);
    const lateScroll = await ev(() => window.__nm.paints.length);
    await steps(ZOOM_STEPS, -100, false, record.zoom);
    await steps(ZOOM_STEPS, 100, false, record.zoom);
    await quiet(800);
    if (TRACE && rep === 0) {
      const trace = await browser.stopTracing();
      writeFileSync(join(OUT, `trace-${build.label}-${ds.size}-dpr${dpr}.json.gz`), gzipSync(trace));
    }
    record.totalPaints = await ev(() => window.__nm.paints.length);
    record.paintsAfterScroll = lateScroll;
    record.devicePixelRatio = await ev(() => window.devicePixelRatio);
    record.view = await ev(() => { const v = window.__OPS__.store.getState().view; return { zoom: v.zoom, scrollY: v.scrollY }; });
    await page.mouse.move(2, 2);
    await quiet(1500);
    const snapshot = () => canvas.evaluate(async c => {
      const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map(b => b.toString(16).padStart(2, '0')).join('');
    });
    const first = await snapshot();
    await quiet(1500);
    record.stableSnapshot = first === await snapshot();
    const png = await canvas.evaluate(c => c.toDataURL('image/png'));
    const bytes = Buffer.from(png.split(',')[1], 'base64');
    const sizeInfo = await canvas.evaluate(async c => {
      const ctx = c.getContext('2d');
      const m = ctx.getTransform();
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
      return { w: c.width, h: c.height, cssW: c.getBoundingClientRect().width, cssH: c.getBoundingClientRect().height,
        transform: [m.a, m.b, m.c, m.d, m.e, m.f], pixelSha256: [...digest].map(b => b.toString(16).padStart(2, '0')).join('') };
    });
    record.canvas = { ...sizeInfo, pngSha256: createHash('sha256').update(bytes).digest('hex') };
    mkdirSync(join(OUT, 'canvas'), { recursive: true });
    writeFileSync(join(OUT, 'canvas', `${build.label}-${ds.size}-dpr${dpr}-rep${rep}.png`), bytes);
  } catch (e) {
    record.error = e instanceof Error ? e.message.split('\n')[0] : String(e);
  } finally {
    await context.close();
  }
  return record;
}

const servers = [];
for (const build of builds) servers.push({ build, server: await serve(build.path) });
for (const ds of datasets) {
  const buf = readFileSync(join(work, ds.file));
  for (let rep = 0; rep < REPEATS; rep++) {
    for (const dpr of DPRS) {
      const order = rep % 2 ? [...servers].reverse() : servers;
      for (const { build, server } of order) {
        const rec = await route(build, `http://127.0.0.1:${server.address().port}`, ds, buf, dpr, rep);
        const med = xs => { const s = xs.filter(x => x != null).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
        rec.scrollMedian = med(rec.scroll.map(s => s.lat));
        rec.zoomMedian = med(rec.zoom.map(s => s.lat));
        console.log(`${build.label} size=${ds.size} dpr=${dpr} rep=${rep} scroll=${rec.scrollMedian?.toFixed(1)} zoom=${rec.zoomMedian?.toFixed(1)} paints=${rec.totalPaints} pixels=${rec.canvas?.pixelSha256?.slice(0, 12)} stable=${rec.stableSnapshot} windowDpr=${rec.devicePixelRatio} backing=${rec.canvas?.w}x${rec.canvas?.h} css=${rec.canvas?.cssW}x${rec.canvas?.cssH} ${rec.error ?? ''}`);
        results.push(rec);
      }
    }
  }
}
const chromiumVersion = browsers.get(DPRS[0]).version();
for (const b of browsers.values()) await b.close();
for (const { server } of servers) server.close();
writeFileSync(join(OUT, 'probe.json'), JSON.stringify({ chromium: chromiumVersion, results }, null, 1));
