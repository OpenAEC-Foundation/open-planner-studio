#!/usr/bin/env node
// `npm run measure:large-plans` — nulmeting van de prestaties bij grote planningen (#405 deel 2.4,
// #391 Must 4). Doel: een HERHAALBARE meting met vastgelegde omstandigheden. Geen optimalisatie en
// geen doelen; die stelt de eigenaar vast na de nulmeting.
//
// Wat het doet, in deze volgorde:
//   1. datasets: `scripts/measure-large-plans-data.ts` (via run-ts/esbuild) genereert per grootte een
//      deterministisch IFC-bestand met de bestaande benchmarkgenerator, beschrijft de dataset en meet
//      in Node los: rekenen, IFC schrijven, IFC lezen (controlegetallen, geen browser);
//   2. bouw: een productiebuild (`vite build`, React in productiemodus) met ALLEEN de bestaande
//      bouwvlag `VITE_OPS_BENCH_BRIDGE=1`, zodat `window.__OPS__` er is om state te LEZEN. Hij komt in
//      een tijdelijke map, nooit in `dist/`;
//   3. een kleine statische server op 127.0.0.1 met een vrije poort (geen dev-server, niet bereikbaar
//      van buiten deze machine);
//   4. per grootte en per herhaling een VERSE browsercontext (Playwright Chromium headless, 1600×1000,
//      nl-NL) met de route: openen → scrollen en zoomen → F5 → nivelleren (berekenen + toepassen)
//      → één autosave-tick → herstel na herladen → opslaan (Ctrl+S);
//   5. schrijft één JSON-resultaat (standaard `build/measure-large-plans/<datum>-<commit>.json`) en
//      print een Markdown-tabel (mediaan, min–max).
//
// Alle gemeten handelingen zijn echte browserinvoer (klik, toets, wiel, bestandskiezer). De brug
// `window.__OPS__` leest alleen state (aantal taken, cpmResult, isDirty).
// Meetinstrumenten in de pagina (Long Tasks-observer, een passieve wrapper om IndexedDB-transacties,
// een rAF-lus) veranderen geen productgedrag.
//
// Vlaggen: --sizes 1000,5000,10000  --repeats 3  --out <bestand.json>  --dist <bestaande build>
//          --headed  --skip <fase,...>  --step-timeout-s 900  --parity (store- en opslaghashes buiten de timers)
// Exit 0 = alle metingen gelukt; 1 = minstens één fase mislukt of time-out (staat in de JSON).
// Niet in `npm run verify` en niet in CI: zwaar en machine-afhankelijk.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { cpus, totalmem, tmpdir, release, platform, arch } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ── argumenten ──────────────────────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
function opt(name, fallback) {
  const i = argv.indexOf(name);
  if (i < 0) return fallback;
  const v = argv[i + 1];
  if (v === undefined || v.startsWith('--')) { console.error(`${name} mist een waarde`); process.exit(2); }
  return v;
}
const KNOWN = new Set(['--sizes', '--repeats', '--out', '--dist', '--headed', '--parity', '--skip', '--step-timeout-s', '--format', '--model', '--flags', '--dataset-dir']);
for (let i = 0; i < argv.length; i++) {
  if (!argv[i].startsWith('--')) continue;
  if (!KNOWN.has(argv[i])) { console.error(`onbekend argument: ${argv[i]}`); process.exit(2); }
  if (argv[i] !== '--headed' && argv[i] !== '--parity') i++;
}
const SIZES = opt('--sizes', '1000,5000,10000').split(',').map(Number);
const REPEATS = Number(opt('--repeats', '3'));
const HEADED = argv.includes('--headed');
const PARITY = argv.includes('--parity');
const SKIP = new Set(opt('--skip', '').split(',').filter(Boolean));
const WHEEL_PHASE_OFFSETS = 8;
const STEP_TIMEOUT_MS = Number(opt('--step-timeout-s', '900')) * 1000;
const fileRoute = ['--format', '--model', '--flags'].some(option => argv.includes(option));
const format = opt('--format', 'ifc');
const model = opt('--model', 'none');
const flags = opt('--flags', '').split(',').filter(Boolean);
if (!['ifc', 'ifcx'].includes(format) || (model !== 'none' && !(Number.isFinite(Number(model)) && Number(model) > 0))
  || flags.some(id => !['ifcForeignContent', 'ifcx'].includes(id)) || !(Number.isFinite(STEP_TIMEOUT_MS) && STEP_TIMEOUT_MS > 0)) throw new Error('ongeldige meetinstellingen');
if (SIZES.some(s => !Number.isInteger(s) || s < 10) || !Number.isInteger(REPEATS) || REPEATS < 1) {
  console.error('ongeldige --sizes of --repeats'); process.exit(2);
}

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sh = (cmd, args, extra = {}) => spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...extra });
const sha256 = value => createHash('sha256').update(value).digest('hex');
// Alleen de door de schrijver gemaakte tijdstempels normaliseren; de overige IFC-bytes blijven
// deel van het opslagbewijs. Dezelfde normalisatie als in measure-large-plans-data.ts.
function normalizeWriteTime(ifc) {
  const stamp = /^FILE_NAME\('[^']*','([^']*)'/m.exec(ifc)?.[1];
  const withoutStamp = stamp ? ifc.split(`'${stamp}'`).join("'<tijd>'") : ifc;
  return withoutStamp.replace(/^(#\d+=IFCOWNERHISTORY\((?:[^,]*,){7})\d+\)/m, '$1<tijd>)');
}

// ── omstandigheden ──────────────────────────────────────────────────────────────────────────────
function conditions() {
  const git = (...a) => (sh('git', a).stdout ?? '').trim();
  const cpuinfo = existsSync('/proc/cpuinfo') ? readFileSync('/proc/cpuinfo', 'utf8') : '';
  const osRelease = existsSync('/etc/os-release') ? readFileSync('/etc/os-release', 'utf8') : '';
  const prettyOs = /^PRETTY_NAME="?([^"\n]+)"?/m.exec(osRelease)?.[1] ?? `${platform()} ${arch()}`;
  const governor = existsSync('/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor')
    ? readFileSync('/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor', 'utf8').trim() : null;
  const load = existsSync('/proc/loadavg') ? readFileSync('/proc/loadavg', 'utf8').split(' ').slice(0, 3).map(Number) : null;
  return {
    commit: git('rev-parse', 'HEAD'),
    commitShort: git('rev-parse', '--short=9', 'HEAD'),
    commitSubject: git('log', '-1', '--format=%s'),
    branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
    // Productcode: de laatste main-commit in deze stand (de meetscripts zelf raken geen productcode).
    mainBase: git('merge-base', 'HEAD', 'origin/main'),
    productCodeChangedSinceMain: git('diff', '--name-only', 'origin/main...HEAD', '--', 'src', 'public', 'index.html', 'vite.config.ts', 'package.json').split('\n').filter(Boolean),
    // Wijzigingen buiten de meetscripts zelf maken de meting niet meer gelijk aan de commit.
    worktreeDirty: git('status', '--porcelain').split('\n').filter(Boolean),
    appVersion: JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version,
    date: new Date().toISOString(),
    cpuModel: /^model name\s*:\s*(.+)$/m.exec(cpuinfo)?.[1] ?? cpus()[0]?.model ?? null,
    logicalCores: cpus().length,
    physicalCores: new Set([...cpuinfo.matchAll(/^core id\s*:\s*(\d+)$/gm)].map(m => m[1])).size || null,
    cpuGovernor: governor,
    ramGiB: Math.round(totalmem() / 2 ** 30 * 10) / 10,
    os: prettyOs,
    kernel: release(),
    node: process.version,
    loadAvgAtStart: load,
  };
}

// ── statische server ────────────────────────────────────────────────────────────────────────────
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.wasm': 'application/wasm', '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8', '.ifc': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
};
function serve(dir, datasets, dataDir) {
  // Vaste lijst van de bestanden in de buildmap, vooraf opgebouwd: het verzoekpad kiest alleen uit
  // die lijst en komt zelf nooit in een bestandspad terecht. Onbekend pad ⇒ index.html.
  const files = new Map();
  const walk = (abs, rel) => {
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      const childAbs = join(abs, entry.name);
      const childRel = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(childAbs, childRel);
      else if (entry.isFile()) files.set(childRel, childAbs);
    }
  };
  walk(resolve(dir), '');
  for (const dataset of datasets) {
    for (const file of [dataset.file, dataset.modelFile].filter(Boolean)) files.set('/__dataset/' + file, join(dataDir, file));
  }
  const index = files.get('/index.html');
  const server = createServer((req, res) => {
    let key = '/';
    try { key = decodeURIComponent((req.url ?? '/').split('?')[0]); } catch { /* ongeldig pad ⇒ index */ }
    const file = files.get(key) ?? index;
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    createReadStream(file).pipe(res);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

// ── meethulp in de pagina (alleen observeren) ────────────────────────────────────────────────────
// Long Tasks, een passieve paintteller op het Gantt-canvas, een passieve wrapper om IndexedDB-transacties op `ops-recovery` (start, einde, bytes),
// de tijdstempel van de laatste echte invoer (wheel/keydown/pointerdown) en een rAF-lus die wacht op
// een vaste voorwaarde. Voorwaarden staan hier als vaste functies (geen eval in de pagina).
const INIT_SCRIPT = `(() => {
  const nm = window.__nm = { lt: [], idb: [], input: { wheel: 0, keydown: 0, pointerdown: 0 } };
  try {
    new PerformanceObserver(list => { for (const e of list.getEntries()) nm.lt.push({ s: e.startTime, d: e.duration }); })
      .observe({ type: 'longtask', buffered: true });
  } catch {}
  for (const type of ['wheel', 'keydown', 'pointerdown']) {
    window.addEventListener(type, e => { nm.input[type] = e.timeStamp; }, { capture: true, passive: true });
  }
  // Herstelvraag: het eerste moment dat de dialoog in de DOM staat (zonder rAF-kwantisering).
  const recoveryObserver = new MutationObserver(() => {
    if (nm.recoveryDomAt == null && document.querySelector('[data-ops-recovery-dialog]')) {
      nm.recoveryDomAt = performance.now();
      recoveryObserver.disconnect();
    }
  });
  recoveryObserver.observe(document, { childList: true, subtree: true });
  const origTx = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (stores, mode, ...rest) {
    const tx = origTx.call(this, stores, mode, ...rest);
    if (this.name === 'ops-recovery' && mode === 'readwrite') {
      const rec = { start: performance.now(), end: null, bytes: 0, ok: null };
      nm.idb.push(rec);
      tx.addEventListener('complete', () => { rec.end = performance.now(); rec.ok = true; });
      tx.addEventListener('abort', () => { rec.end = performance.now(); rec.ok = false; });
      const origStore = tx.objectStore;
      tx.objectStore = function (name) {
        const store = origStore.call(this, name);
        const origPut = store.put;
        store.put = function (value, ...r) {
          if (value && typeof value.ifc === 'string') {
            rec.bytes += value.ifc.length;
            if (nm.recoveryMarker && value.kind === 'doc' && value.ifc.includes(nm.recoveryMarker)) rec.marked = true;
          }
          return origPut.call(this, value, ...r);
        };
        return store;
      };
    }
    return tx;
  };
  // Gantt-tekeningen: de brug telt paints, maar meet geen duur. Daarom herkent hier een
  // passieve wrapper om fillRect de achtergrondvulling (0,0) waarmee GanttRenderer.render() begint op
  // het primaire Gantt-canvas. Begin = die vulling; einde = de microtaak direct na de synchrone
  // tekenaanroep (dus inclusief wat dezelfde taak er nog synchroon achteraan doet).
  // Gewone start: eerste volledige Gantt-tekening, schil (lint met Openen plus die tekening) en de eerste
  // tekening met taken (de demoplanning van de webbouw). Alleen observeren.
  nm.start = { gantt: null, shell: null, demo: null, exampleFetch: null, exampleText: null };
  const anchors = ${JSON.stringify((process.env.OPS_MEET_CPU_PROFILE ?? '').split(',').includes('ordinaryStart'))};
  const __opsAnkerVoorbeeld = () => { const t = performance.now(); while (performance.now() - t < 1); };
  const __opsAnkerDemo = () => { const t = performance.now(); while (performance.now() - t < 1); };
  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : input?.url ?? '';
    const out = origFetch.call(this, input, init);
    if (!url.includes('/examples/') || !url.endsWith('.ifc') || nm.start.exampleFetch != null) return out;
    nm.start.exampleFetch = performance.now();
    return out.then(res => {
      const text = res.text;
      res.text = function () {
        return text.call(this).then(v => { nm.start.exampleText = performance.now(); if (anchors) __opsAnkerVoorbeeld(); return v; });
      };
      return res;
    });
  };
  const shellReady = () => {
    if (nm.start.shell != null || nm.start.gantt == null) return;
    for (const b of document.querySelectorAll('button.ribbon-btn')) {
      if (/^(Open|Openen)$/.test(b.textContent.trim())) { nm.start.shell = performance.now(); shellObserver.disconnect(); return; }
    }
  };
  const shellObserver = new MutationObserver(shellReady);
  shellObserver.observe(document, { childList: true, subtree: true });
  nm.startGanttPainted = () => {
    const now = performance.now();
    if (nm.start.gantt == null) nm.start.gantt = now;
    shellReady();
    if (nm.start.demo == null && nm.start.shell != null && window.__OPS__ && window.__OPS__.store.getState().tasks.length > 0) {
      nm.start.demo = now;
      if (anchors) __opsAnkerDemo();
    }
  };
  nm.paintLog = [];
  let inPaint = false;
  const origFill = CanvasRenderingContext2D.prototype.fillRect;
  CanvasRenderingContext2D.prototype.fillRect = function (x, y, w, h) {
    if (x === 0 && y === 0 && !inPaint && this.canvas.dataset && this.canvas.dataset.testid === 'gantt-primary-canvas') {
      inPaint = true;
      const gantt = window.__OPS__?.gantt;
      const before = gantt?.paintCount('primary');
      const rec = { s: performance.now(), e: null };
      nm.paintLog.push(rec);
      queueMicrotask(() => {
        if (gantt && gantt.paintCount('primary') > before) rec.e = performance.now();
        inPaint = false;
        nm.startGanttPainted();
      });
    }
    return origFill.call(this, x, y, w, h);
  };
  // Opslaan: tijdstip van de download-klik (terugvalroute) of van het sluiten van een FSA-schrijfstroom.
  const origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (this.download) nm.downloadAt = performance.now(); return origClick.call(this); };
  if (typeof FileSystemWritableFileStream !== 'undefined') {
    const origClose = FileSystemWritableFileStream.prototype.close;
    FileSystemWritableFileStream.prototype.close = function () { return origClose.call(this).then(v => { nm.fsaCloseAt = performance.now(); return v; }); };
  }
  const S = () => window.__OPS__.store.getState();
  const viewportKey = st => st.view.zoom + '|' + st.view.scrollX + '|' + st.view.scrollY;
  nm.wheelWatch = false;
  nm.wheelRec = null;
  window.addEventListener('wheel', e => {
    if (!nm.wheelWatch || nm.wheelRec || !window.__OPS__) return;
    nm.wheelRec = { at: e.timeStamp, phaseMs: e.timeStamp - nm.frameRef, keyBefore: viewportKey(S()), viewportAt: null, paintIndex: null };
  }, { capture: true, passive: true });
  nm.measureFrame = () => new Promise(resolve => {
    const stamps = [];
    const tick = stamp => {
      stamps.push(stamp);
      if (stamps.length < 31) { requestAnimationFrame(tick); return; }
      const gaps = stamps.slice(1).map((v, i) => v - stamps[i]).sort((a, b) => a - b);
      nm.frameMs = gaps[Math.floor(gaps.length / 2)];
      resolve(nm.frameMs);
    };
    requestAnimationFrame(tick);
  });
  nm.armWheel = fraction => new Promise(resolve => {
    nm.arm('wheel', {});
    nm.wheelRec = null;
    nm.wheelWatch = false;
    requestAnimationFrame(stamp => {
      nm.frameRef = stamp;
      setTimeout(() => { nm.wheelWatch = true; resolve(); }, fraction * nm.frameMs);
    });
  });
  // Store-voorwaarden: de subscription in arm() noteert het EERSTE moment dat ze waar zijn
  // (synchroon binnen de store-update, dus vóór React en vóór de tekening).
  const storeConds = {
    loaded: (s, a) => s.tasks.length === a.tasks && s.tasks !== nm.refTasks,
    modelLoaded: (s, a) => s.ifcxReferences?.modelSource?.fileName === a.file,
    cpm: s => s.cpmResult !== nm.refCpm,
    clean: s => !s.isDirty,
  };
  const paintAfter = t => nm.paintLog.find(p => p.s >= t && p.e != null) ?? null;
  const paintAfterCpm = () => nm.paintLog.find((p, index) => index >= nm.cpmPaintIndex && p.e != null) ?? null;
  const conds = {
    // Taken in de store én daarna een complete Gantt-tekening.
    store: a => nm.storeAt != null && (!a.paint || !!paintAfter(nm.storeAt)),
    levelApplied: () => nm.storeAt != null && nm.cpmAt != null && !!paintAfterCpm(),
    paint: a => nm.paintLog.length > a.p0 && nm.paintLog[a.p0].e != null,
    levelDone: () => {
      const d = document.querySelector('[role="dialog"]');
      if (!d || d.querySelector('[role="status"]')) return false;
      if (d.querySelector('[role="alert"]')) return true;
      const apply = [...d.querySelectorAll('button')].find(b => /^(Toepassen|Apply)$/.test(b.textContent.trim()));
      return !!apply && !apply.disabled;
    },
    recoveryDialog: () => !!document.querySelector('[data-ops-recovery-dialog]'),
  };
  nm.arm = (kind, a) => {
    nm.p0 = nm.paintLog.length;
    nm.storeAt = null;
    nm.cpmAt = null;
    nm.cpmPaintIndex = 0;
    if (nm.unsub) nm.unsub();
    nm.unsub = null;
    if (window.__OPS__) {
      nm.refCpm = S().cpmResult; nm.refTasks = S().tasks;
      if (kind) nm.unsub = window.__OPS__.store.subscribe(st => {
        if (kind === 'levelApply') {
          const afterClick = nm.input.pointerdown >= nm.t0;
          if (!afterClick) return;
          if (nm.storeAt == null && st.tasks !== nm.refTasks && st.cpmResult === nm.refCpm) {
            nm.storeAt = performance.now();
          }
          if (nm.storeAt != null && nm.cpmAt == null && st.cpmResult && st.cpmResult !== nm.refCpm) {
            nm.cpmAt = performance.now();
            nm.cpmPaintIndex = nm.paintLog.length;
          }
        } else if (kind === 'wheel') {
          const w = nm.wheelRec;
          if (w && w.viewportAt == null && viewportKey(st) !== w.keyBefore) {
            w.viewportAt = performance.now();
            w.paintIndex = nm.paintLog.length;
          }
        } else if (nm.storeAt == null && storeConds[kind](st, a)) nm.storeAt = performance.now();
      });
    }
    nm.t0 = performance.now();
    return { p0: nm.p0, t0: nm.t0 };
  };
  // Wacht via rAF tot de voorwaarde waar is. Geeft { hit (rAF-tijd van herkenning), storeAt,
  // paintEnd (einde van de eerste Gantt-tekening na de store-wijziging, of na p0) } terug, of null.
  nm.until = (name, a, timeoutMs) => new Promise(resolve => {
    const start = performance.now();
    const tick = () => {
      const w = name === 'wheelDrawn' ? nm.wheelRec : null;
      const wheelPaint = w?.viewportAt != null
        ? nm.paintLog.find((p, index) => index >= w.paintIndex && p.e != null) ?? null : null;
      let ok = false;
      try { ok = name === 'wheelDrawn' ? wheelPaint !== null : conds[name](a); } catch {}
      if (ok) {
        const p = name === 'levelApplied' ? paintAfterCpm()
          : name === 'paint' ? nm.paintLog[a.p0]
          : name === 'wheelDrawn' ? wheelPaint
          : (nm.storeAt != null ? paintAfter(nm.storeAt) : null);
        const wheel = name === 'wheelDrawn' ? { at: nm.wheelRec.at, phaseMs: nm.wheelRec.phaseMs, viewportAt: nm.wheelRec.viewportAt } : null;
        if (name === 'wheelDrawn') nm.wheelWatch = false;
        resolve({ hit: performance.now(), storeAt: nm.storeAt, cpmAt: nm.cpmAt, paintStart: p ? p.s : null, paintEnd: p ? p.e : null, wheel });
        return;
      }
      if (performance.now() - start > timeoutMs) { resolve(null); return; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  nm.longTasks = (from, to) => nm.lt.filter(e => e.s + e.d >= from && e.s <= to);
})();`;

// ── statistiek ──────────────────────────────────────────────────────────────────────────────────
const r1 = v => (v == null || Number.isNaN(v) ? null : Math.round(v * 10) / 10);
function summarize(samples) {
  const xs = samples.filter(v => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length === 0) return { n: 0, median: null, min: null, max: null, samples };
  const mid = Math.floor(xs.length / 2);
  const median = xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
  return { n: xs.length, median: r1(median), min: r1(xs[0]), max: r1(xs[xs.length - 1]), samples: samples.map(r1) };
}
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null; };

// ── één herhaling voor één grootte ───────────────────────────────────────────────────────────────
async function oneRun(browser, baseUrl, dataset, ifcBuffer, repIndex, recordProgress) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'nl-NL', acceptDownloads: true });
  await context.addInitScript(INIT_SCRIPT);
  const route = fileRoute ? await import('./measure-large-plans-file.mjs') : null;
  if (route) await context.addInitScript(route.installPickers, { flags, file: dataset.file });
  const page = await context.newPage();
  page.setDefaultTimeout(STEP_TIMEOUT_MS);
  const errors = [];
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`.slice(0, 400)));
  page.on('console', m => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`.slice(0, 400)); });
  // Herladen met een gewijzigd document vraagt een beforeunload-bevestiging; die accepteren we.
  page.on('dialog', d => { void d.accept(); });

  const r = { rep: repIndex + 1, phases: {}, notes: [], errors, ...(PARITY ? { parity: {} } : {}) };
  if (recordProgress) {
    r.phases = new Proxy({}, {
      set(phases, name, value) {
        phases[name] = value;
        recordProgress(r);
        return true;
      },
    });
  }
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const until = (name, a = {}, timeout = STEP_TIMEOUT_MS) => ev(([n, x, t]) => window.__nm.until(n, x, t), [name, a, timeout]);
  const arm = (kind = null, a = {}) => ev(([k, x]) => window.__nm.arm(k, x), [kind, a]);
  const longest = (from, to) => ev(([f, t]) => window.__nm.longTasks(f, t).reduce((m, e) => Math.max(m, e.d), 0), [from, to]);
  // Buiten de tijdvensters: alle taakvelden, relaties, resources, toewijzingen, kalenders en het
  // volledige CPM- en belastingresultaat. De IFC-lezer maakt per opening nieuwe assignment-ids;
  // alleen die sessie-ids worden op lijstpositie gecanonicaliseerd, alle overige velden blijven staan.
  const recordState = async phase => {
    if (!PARITY) return;
    const text = await ev(() => {
      const s = window.__OPS__.store.getState();
      return JSON.stringify({ project: s.project, tasks: s.tasks, sequences: s.sequences,
        resources: s.resources, assignments: s.assignments.map((a, index) => ({ ...a, id: `assignment-${index}` })),
        calendar: s.calendar, calendars: s.calendars,
        cpm: s.cpmResult, load: s.resourceLoadResult },
      (_key, value) => value instanceof Map || value instanceof Set ? [...value] : value);
    });
    r.parity[phase] = sha256(text);
  };
  async function waitQuiet(quietMs = 1500, timeout = 120_000) {
    const t = Date.now(); let last = -1; let since = Date.now();
    while (Date.now() - t < timeout) {
      const c = await ev(() => window.__nm.lt.length + window.__nm.idb.filter(x => x.end == null).length * 1000);
      if (c !== last) { last = c; since = Date.now(); } else if (Date.now() - since >= quietMs) return;
      await new Promise(res => setTimeout(res, 100));
    }
  }
  const fail = (phase, msg) => { r.phases[phase] = { ok: false, error: msg }; log(`  ! ${phase}: ${msg}`); };

  try {
    // Opstart: app laden tot de welkomstdialoog, dan "Overslaan" (echte klik).
    await page.goto(baseUrl + '/');
    await page.waitForFunction(() => window.__OPS__ !== undefined, null, { timeout: 60_000 });
    await page.locator('[data-ops-welcome-dialog]').waitFor({ state: 'attached', timeout: 60_000 });
    r.bootToWelcomeMs = r1(await ev(() => performance.now()));
    r.phases.firstStart = { ok: true, ms: r.bootToWelcomeMs,
      fcpMs: r1(await ev(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null)),
      note: 'eerste start: navigatiestart → welkomstvraag in de DOM' };
    await page.locator('[data-ops-welcome-dialog] button').filter({ hasText: /^(Overslaan|Skip)$/ }).click();
    await page.locator('[data-ops-welcome-dialog]').waitFor({ state: 'detached' });
    await waitQuiet(1000);

    // ── 0 gewone start: terugkerende gebruiker (welkomst gezien, geen herstel) → schil bruikbaar ──
    if (!SKIP.has('ordinaryStart')) {
      try {
        if (await ev(() => localStorage.getItem('ops-welcomeSeen')) !== 'true') throw new Error('welkomst niet als gezien bewaard');
        const startCdp = (process.env.OPS_MEET_CPU_PROFILE ?? '').split(',').includes('ordinaryStart') ? await page.context().newCDPSession(page) : null;
        if (startCdp) {
          await startCdp.send('Profiler.enable');
          await startCdp.send('Profiler.setSamplingInterval', { interval: 100 });
          await startCdp.send('Profiler.start');
        }
        await page.reload({ waitUntil: 'commit' });
        await page.waitForFunction(() => window.__nm?.start?.demo != null
          || !!document.querySelector('[data-ops-welcome-dialog], [data-ops-recovery-dialog]'), null, { timeout: 60_000 });
        const s = await ev(() => ({ ...window.__nm.start, fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null,
          question: !!document.querySelector('[data-ops-welcome-dialog], [data-ops-recovery-dialog]') }));
        if (startCdp) {
          const { profile } = await startCdp.send('Profiler.stop');
          const marks = await ev(() => ({ now: performance.now(), origin: performance.timeOrigin, start: window.__nm.start }));
          writeFileSync(`${process.env.OPS_MEET_CPU_PROFILE_DIR ?? '.'}/${process.env.OPS_MEET_SCENARIO ?? 'x'}-${dataset.tasks}-ordinaryStart-${Date.now()}.cpuprofile`,
            JSON.stringify({ ...profile, opsMarks: marks }));
          await startCdp.detach();
        }
        if (s.question) throw new Error('de gewone start toonde een welkomst- of herstelvraag');
        r.phases.ordinaryStart = { ok: true, ms: r1(s.shell), fcpMs: r1(s.fcp), shellMs: r1(s.shell), ganttMs: r1(s.gantt), demoMs: r1(s.demo),
          exampleFetchMs: r1(s.exampleFetch), exampleTextMs: r1(s.exampleText),
          longestTaskMs: r1(await longest(0, s.demo)),
          note: 'gewone start: navigatiestart → lint met Openen en de eerste Gantt-tekening (ms); demoMs: eerste tekening met taken' };
      } catch (error) {
        fail('ordinaryStart', error.message);
      }
      await waitQuiet(1000);
    }

    // ── 1 openen: bestandskiezer → taken in de store én de Gantt opnieuw getekend ──
    {
      const openButton = page.locator('button.ribbon-btn').filter({ hasText: /^(Open|Openen)$/ });
      async function timedOpen(file, condition) {
        let t0;
        const expected = { file, tasks: dataset.tasks };
        if (route) {
          await ev(name => { window.__nm.nextFile = name; window.__nm.pickedAt = null; }, file);
          await arm(condition, expected);
          await openButton.click();
        } else {
          const chooserP = page.waitForEvent('filechooser');
          await openButton.click();
          const chooser = await chooserP;
          ({ t0 } = await arm(condition, expected));
          await chooser.setFiles({ name: file, mimeType: 'application/octet-stream', buffer: ifcBuffer });
        }
        const hit = await until('store', { paint: true });
        if (!hit) throw new Error(`Geen geladen bestand met Gantt-tekening: ${file}`);
        if (route) t0 = await ev(() => window.__nm.pickedAt);
        if (t0 == null || t0 > hit.storeAt) throw new Error(`Geen geldige starttijd van de bestandskeuze: ${file}`);
        return { ms: r1(hit.paintEnd - t0), storeMs: r1(hit.storeAt - t0), paintMs: r1(hit.paintEnd - hit.paintStart),
          longestTaskMs: r1(await longest(t0, hit.paintEnd)) };
      }
      try {
        if (route) await route.prepareFiles(page, dataset, flags);
        if (route) { await route.startTrace(page); await route.markTrace(page, 'ops:phase:open:start'); }
        const model = route && dataset.format === 'ifcx' && dataset.modelFile
          ? await timedOpen(dataset.modelFile, 'modelLoaded') : null;
        const plan = await timedOpen(dataset.file, 'loaded');
        const opened = route ? await route.checkOpen(page, dataset) : null;
        const state = await ev(() => { const s = window.__OPS__.store.getState(); return { scheduleStale: s.scheduleStale, datesAsRecorded: s.datesAsRecorded, hasCpm: !!s.cpmResult, isDirty: s.isDirty, documents: s.documents.length }; });
        const timing = model ? { planMs: plan.ms, modelMs: model.ms, ms: r1(model.ms + plan.ms),
          storeMs: r1(model.storeMs + plan.storeMs), paintMs: r1(model.paintMs + plan.paintMs),
          longestTaskMs: Math.max(model.longestTaskMs, plan.longestTaskMs) } : plan;
        r.phases.open = { ok: true, ...timing, ...state, ...opened };
      } catch (error) {
        fail('open', error.message);
      }
      if (r.phases.open.ok) await recordState('open');
      await waitQuiet();
    }

    // ── 2 interactie: verticaal scrollen en zoomen in de Gantt, wiel → einde volgende Gantt-tekening ──
    // Standaard scrollmodus is 'drag' (src/utils/ganttWheel.ts): Shift+wiel scrolt de rijen, het
    // wiel zonder toets zoomt (op de cursor). Dat zijn hier de twee gemeten handelingen.
    if (!SKIP.has('interaction') && r.phases.open?.ok) {
      const canvas = page.getByTestId('gantt-primary-canvas');
      const box = await canvas.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      const frameMs = await ev(() => window.__nm.measureFrame());
      const steps = async (n, dy, shift) => {
        const lat = []; const render = []; const wait = []; const phases = []; let missed = 0;
        if (shift) await page.keyboard.down('Shift');
        for (let i = 0; i < n; i++) {
          await ev(fraction => window.__nm.armWheel(fraction), (i % WHEEL_PHASE_OFFSETS) / WHEEL_PHASE_OFFSETS);
          await page.mouse.wheel(0, dy);
          const hit = await until('wheelDrawn', {}, 3000);
          if (!hit?.wheel) { missed++; continue; }
          lat.push(hit.paintEnd - hit.wheel.at);
          render.push(hit.paintEnd - hit.paintStart);
          wait.push(hit.wheel.viewportAt - hit.wheel.at);
          phases.push(((hit.wheel.phaseMs % frameMs) + frameMs) % frameMs / frameMs);
        }
        if (shift) await page.keyboard.up('Shift');
        return { lat, render, wait, phases, missed };
      };
      const phaseQuarterMedians = st => [0, 1, 2, 3].map(quarter => {
        const inQuarter = st.lat.filter((_, i) => Math.min(3, Math.floor(st.phases[i] * 4)) === quarter);
        return inQuarter.length ? r1(pct(inQuarter, 0.5)) : null;
      });
      const pack = st => ({
        steps: st.lat.length, noViewportDraw: st.missed, frameIntervalMs: r1(frameMs),
        frameMedianMs: r1(pct(st.lat, 0.5)), frameP95Ms: r1(pct(st.lat, 0.95)), frameMaxMs: r1(Math.max(...st.lat)),
        wheelToViewportMedianMs: r1(pct(st.wait, 0.5)),
        renderMedianMs: r1(pct(st.render, 0.5)), renderMaxMs: r1(Math.max(...st.render)),
        ...Object.fromEntries(phaseQuarterMedians(st).map((median, quarter) => [`frameMedianPhaseQ${quarter + 1}Ms`, median])),
        wheelSteps: st.lat.map((ms, i) => ({
          phase: Math.round(st.phases[i] * 100) / 100, ms: r1(ms), toViewportMs: r1(st.wait[i]), renderMs: r1(st.render[i]),
        })),
      });
      const t0 = await ev(() => performance.now());
      const scroll = await steps(30, 300, true);
      const yAfter = await ev(() => window.__OPS__.store.getState().view.scrollY);
      await waitQuiet(800);
      const t1 = await ev(() => performance.now());
      const zoomIn = await steps(8, -100, false);
      const zoomOut = await steps(8, 100, false);
      await waitQuiet(800);
      const t2 = await ev(() => performance.now());
      r.phases.scroll = { ok: scroll.lat.length > 0, ...pack(scroll), scrollYAfter: r1(yAfter), longestTaskMs: r1(await longest(t0, t1)) };
      r.phases.zoom = { ok: zoomIn.lat.length + zoomOut.lat.length > 0,
        ...pack({
          lat: [...zoomIn.lat, ...zoomOut.lat], render: [...zoomIn.render, ...zoomOut.render],
          wait: [...zoomIn.wait, ...zoomOut.wait], phases: [...zoomIn.phases, ...zoomOut.phases], missed: zoomIn.missed + zoomOut.missed,
        }),
        longestTaskMs: r1(await longest(t1, t2)) };
      r.viewAfterInteraction = await ev(() => { const v = window.__OPS__.store.getState().view; return { zoom: v.zoom, scrollY: v.scrollY }; });
    }

    // ── 3 herberekenen: F5 → nieuw cpmResult in de store én de Gantt getekend ──
    if (!SKIP.has('f5') && r.phases.open?.ok) {
      await page.getByTestId('gantt-primary-canvas').hover();
      await arm('cpm');
      const idbBefore = await ev(() => window.__nm.idb.length);
      await page.keyboard.press('F5');
      const hit = await until('store', { paint: true });
      const input = await ev(() => window.__nm.input.keydown);
      if (!hit) fail('f5', 'time-out (geen nieuw cpmResult)');
      else {
        const overlap = await ev(([n, a, b]) => window.__nm.idb.slice(n).some(x => x.start >= a && x.start <= b), [idbBefore, input, hit.paintEnd]);
        r.phases.f5 = { ok: true, ms: r1(hit.paintEnd - input), storeMs: r1(hit.storeAt - input), paintMs: r1(hit.paintEnd - hit.paintStart), longestTaskMs: r1(await longest(input, hit.paintEnd)), autosaveInWindow: overlap,
          isDirtyAfter: await ev(() => window.__OPS__.store.getState().isDirty) };
        await recordState('f5');
      }
      await waitQuiet(2000);
    }

    // ── 5 nivelleren: Resources → Nivelleren → Berekenen (worker) → Toepassen ──
    if (!SKIP.has('level') && r.phases.open?.ok) {
      await page.locator('[data-ops-ribbon-tab="resources"]').click();
      await page.locator('[data-ops-ribbon-item="levelResources"]').first().click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor({ state: 'visible' });
      await dialog.getByRole('button', { name: /^(Berekenen|Calculate)$/ }).click();
      const inCalc = await ev(() => window.__nm.input.pointerdown);
      const calc = await until('levelDone', {});
      if (!calc) fail('levelCalculate', 'time-out');
      else {
        const info = await ev(() => {
          const d = document.querySelector('[role="dialog"]');
          return { rows: d.querySelectorAll('table tbody tr').length, problem: d.querySelector('[role="alert"]')?.textContent ?? null };
        });
        // Herkend in een rAF-lus: resolutie ±1 frame (16,7 ms).
        r.phases.levelCalculate = { ok: !info.problem, ms: r1(calc.hit - inCalc), longestTaskMs: r1(await longest(inCalc, calc.hit)), ...info };
        if (!info.problem) {
          await arm('levelApply');
          await dialog.getByRole('button', { name: /^(Toepassen|Apply)$/ }).click();
          const inApply = await ev(() => window.__nm.input.pointerdown);
          const applied = await until('levelApplied');
          if (!applied) {
            const bounds = await ev(() => ({ write: window.__nm.storeAt != null, cpm: window.__nm.cpmAt != null }));
            fail('levelApply', `time-out na Toepassen (taakcommit=${bounds.write}, CPM-commit=${bounds.cpm})`);
          } else if (!(inApply <= applied.storeAt && applied.storeAt <= applied.cpmAt
            && applied.cpmAt <= applied.paintStart && applied.paintStart <= applied.paintEnd)) {
            fail('levelApply', 'ongeldige volgorde van klik, store-commits en Gantt-tekening');
          } else {
            const state = await ev(() => {
              const s = window.__OPS__.store.getState();
              return { error: s.cpmResult?.error, isDirty: s.isDirty };
            });
            if (state.error) fail('levelApply', state.error);
            else {
              r.phases.levelApply = {
                ok: true, ms: r1(applied.paintEnd - inApply), storeMs: r1(applied.storeAt - inApply),
                recalculateMs: r1(applied.cpmAt - applied.storeAt),
                afterCpmMs: r1(applied.paintEnd - applied.cpmAt),
                paintMs: r1(applied.paintEnd - applied.paintStart),
                longestTaskMs: r1(await longest(inApply, applied.paintEnd)), isDirtyAfter: state.isDirty,
              };
              await recordState('levelApply');
            }
          }
        }
      }
      // Nivelleerdialoog nog open (fout)? Sluit met Escape zodat de rest kan doorgaan.
      if (await page.getByRole('dialog').count()) await page.keyboard.press('Escape');
    }

    // ── 6 autosave-tick: de eerste crashherstel-ronde na de laatste wijziging ──
    // Gemeten zonder productcode: de tick serialiseert synchroon (één long task) en schrijft daarna
    // in één IndexedDB-readwrite-transactie. Tick = start van die long task → einde transactie.
    const recoveryTaskId = route && r.phases.open?.ok
      ? await route.fileActions({ page, dataset, flags, phases: r.phases, timeout: STEP_TIMEOUT_MS, longest, fail, skip: SKIP }) : null;
    if (!route && !SKIP.has('autosave') && r.phases.open?.ok) {
      const dirty = await ev(() => window.__OPS__.store.getState().isDirty);
      if (!dirty) r.notes.push('autosave: document was niet gewijzigd; geen tick verwacht');
      // Wacht tot er een complete ronde met IFC-inhoud ligt die NA de laatste wijziging begon
      // (throttle: hoogstens ±10 s na de vorige ronde).
      const bounds = await ev(() => ({
        since: Math.max(window.__nm.input.pointerdown, window.__nm.input.keydown),
        deadline: performance.now() + 60_000,
      }));
      let tick = null;
      while (true) {
        const poll = await ev(({ since, deadline }) => ({
          commit: window.__nm.idb.findLast(x => x.start >= since && x.ok === true && x.bytes > 0
            && x.end != null && x.end <= deadline) ?? null,
          expired: performance.now() >= deadline,
        }), bounds);
        tick = poll.commit;
        if (tick || poll.expired) break;
        await new Promise(res => setTimeout(res, 250));
      }
      if (!tick) fail('autosave', 'timeout: geen geslaagde autosave-tick met IFC-inhoud na de laatste invoer');
      else {
        const ser = await ev(t => window.__nm.lt.filter(e => e.s <= t.start && e.s + e.d >= t.start - 50).sort((a, b) => b.s - a.s)[0] ?? null, tick);
        const start = ser ? ser.s : tick.start;
        r.phases.autosave = {
          ok: true, ms: r1(tick.end - start), serializeTaskMs: ser ? r1(ser.d) : null, idbTransactionMs: r1(tick.end - tick.start),
          ifcChars: tick.bytes, serializeDetected: !!ser,
        };
        r.allTicks = await ev(() => window.__nm.idb.map(x => ({ start: Math.round(x.start), ms: x.end == null ? null : Math.round(x.end - x.start), bytes: x.bytes })));
      }
    }

    // ── 7 herstel: herladen (crashherstel-kopie in IndexedDB) → herstelvraag → Herstellen → Gantt ──
    if (!SKIP.has('recovery') && (route ? r.phases.open?.ok : r.phases.autosave?.ok)) {
      if (route) await route.markTrace(page, 'ops:reload');
      const heapPhases = (process.env.OPS_MEET_HEAP_PROFILE ?? '').split(',');
      const heapFile = phase => `${process.env.OPS_MEET_CPU_PROFILE_DIR ?? '.'}/${process.env.OPS_MEET_SCENARIO ?? 'x'}-${dataset.tasks}-${phase}-${Date.now()}.heapprofile`;
      const heapCdp = heapPhases.some(p => ['recoveryOffer', 'recoveryRestore', 'liveBeforeClick'].includes(p)) ? await page.context().newCDPSession(page) : null;
      const heapSample = async gc => {
        await heapCdp.send('HeapProfiler.enable');
        if (gc) await heapCdp.send('HeapProfiler.collectGarbage');
        await heapCdp.send('HeapProfiler.startSampling', { samplingInterval: 8192, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
      };
      const heapStop = async phase => {
        const { profile } = await heapCdp.send('HeapProfiler.stopSampling');
        await heapCdp.send('Runtime.enable');
        const usage = await heapCdp.send('Runtime.getHeapUsage');
        writeFileSync(heapFile(phase), JSON.stringify({ ...profile, opsUsage: usage }));
      };
      if (heapCdp && heapPhases.includes('recoveryOffer')) await heapSample(true);
      const gcCdp = process.env.OPS_MEET_GC_TRACE ? await page.context().browser().newBrowserCDPSession() : null;
      if (gcCdp) await gcCdp.send('Tracing.start', { traceConfig: { includedCategories: ['devtools.timeline', 'v8', 'disabled-by-default-v8.gc', 'blink.user_timing', '__metadata'], recordMode: 'recordContinuously' }, transferMode: 'ReturnAsStream' });
      await page.reload({ waitUntil: 'commit' });
      await page.waitForFunction(() => window.__nm && window.__OPS__ !== undefined, null, { timeout: 60_000 });
      const shown = await until('recoveryDialog', {}, 120_000);
      if (!shown) fail('recoveryOffer', 'geen herstelvraag na herladen');
      else {
        r.phases.recoveryOffer = { ok: true, ms: r1(shown.hit), domMs: r1(await ev(() => window.__nm.recoveryDomAt)), bootToWelcomeMs: r.bootToWelcomeMs, longestTaskMs: r1(await longest(0, shown.hit)), note: 'navigatiestart → herstelvraag zichtbaar (app-start + snapshot lezen en parsen)' };
        const trace = route ? await route.finishTrace(page, 'ops:anchor') : null;
        if (trace?.anchor) {
          const nav = trace.anchor.ts - trace.anchorAt * 1000;
          r.phases.recoveryOffer.trace = route.traceWindow(trace, nav, nav + shown.hit * 1000, trace.anchor.th);
          r.phases.recoveryOffer.trace.reload = trace.marks.findLast(m => m.name === 'ops:reload') ? Math.round((trace.marks.findLast(m => m.name === 'ops:reload').ts - nav) / 100) / 10 : null;
          route.phaseWindows(trace, r.phases);
        }
        await arm('loaded', { tasks: dataset.tasks });
        if (heapCdp && heapPhases.includes('recoveryOffer')) await heapStop('recoveryOffer');
        if (heapCdp && heapPhases.includes('liveBeforeClick')) {
          const before = await heapCdp.send('Runtime.getHeapUsage');
          await heapCdp.send('HeapProfiler.collectGarbage');
          const after = await heapCdp.send('Runtime.getHeapUsage');
          log(`  LEVEND voor klik: ${(before.usedSize / 2 ** 20).toFixed(1)} MB gebruikt, ${(after.usedSize / 2 ** 20).toFixed(1)} MB na GC`);
          writeFileSync(heapFile('liveBeforeClick').replace('.heapprofile', '.json'), JSON.stringify({ before, after }));
        }
        if (gcCdp) await ev(() => performance.mark('ops:click'));
        if (heapCdp && heapPhases.includes('recoveryRestore')) await heapSample(false);
        const restoreCdp = (process.env.OPS_MEET_CPU_PROFILE ?? '').split(',').includes('recoveryRestore') ? await page.context().newCDPSession(page) : null;
        if (restoreCdp) {
          await restoreCdp.send('Profiler.enable');
          await restoreCdp.send('Profiler.setSamplingInterval', { interval: 100 });
          await restoreCdp.send('Profiler.start');
          await restoreCdp.send('Runtime.enable');
          restoreCdp.heapBefore = await restoreCdp.send('Runtime.getHeapUsage');
        }
        await page.locator('[data-ops-recovery-dialog] button').filter({ hasText: /^(Herstellen|Restore)$/ }).click();
        const inRestore = await ev(() => window.__nm.input.pointerdown);
        const done = await until('store', { paint: true });
        if (restoreCdp) {
          const { profile } = await restoreCdp.send('Profiler.stop');
          const marks = await ev(() => ({ now: performance.now(), origin: performance.timeOrigin }));
          writeFileSync(`${process.env.OPS_MEET_CPU_PROFILE_DIR ?? '.'}/${process.env.OPS_MEET_SCENARIO ?? 'x'}-${dataset.tasks}-recoveryRestore-${Date.now()}.cpuprofile`,
            JSON.stringify({ ...profile, opsMarks: { ...marks, start: inRestore, end: done?.paintEnd ?? null, heapBefore: restoreCdp.heapBefore, heapAfter: await restoreCdp.send('Runtime.getHeapUsage') } }));
          await restoreCdp.detach();
        }
        if (heapCdp && heapPhases.includes('recoveryRestore')) await heapStop('recoveryRestore');
        if (heapCdp) await heapCdp.detach();
        if (gcCdp) {
          await ev(() => performance.mark('ops:restored'));
          const doneTrace = new Promise(res => gcCdp.once('Tracing.tracingComplete', res));
          await gcCdp.send('Tracing.end');
          const { stream } = await doneTrace;
          let text = '';
          for (;;) {
            const chunk = await gcCdp.send('IO.read', { handle: stream, size: 1 << 22 });
            text += chunk.base64Encoded ? Buffer.from(chunk.data, 'base64').toString() : chunk.data;
            if (chunk.eof) break;
          }
          await gcCdp.detach();
          const parsed = JSON.parse(text);
          const events = Array.isArray(parsed) ? parsed : parsed.traceEvents;
          const click = events.find(e => e.name === 'ops:click');
          const th = click ? `${click.pid}:${click.tid}` : null;
          const gc = events.filter(e => `${e.pid}:${e.tid}` === th && e.ph === 'X' && /GC|Scavenge|MarkCompact|Sweep/i.test(e.name) && (e.dur ?? 0) >= 100)
            .map(e => ({ name: e.name, cat: e.cat, t: Math.round((e.ts - click.ts) / 100) / 10, ms: Math.round(e.dur / 100) / 10,
              before: e.args?.usedHeapSizeBefore, after: e.args?.usedHeapSizeAfter, type: e.args?.type ?? e.args?.data?.type }));
          writeFileSync(heapFile('gc').replace('.heapprofile', '.json'), JSON.stringify(gc));
          log(`  GC t.o.v. klik: ${JSON.stringify(gc.filter(g => /^(MajorGC|MinorGC|V8.GCFinalizeMC|V8.GCScavenger|V8.GCIncrementalMarkingStart|V8.GCMinorMS)$/.test(g.name)))}`);
        }
        if (!done) fail('recoveryRestore', 'time-out');
        else if (route && !await ev(id => window.__OPS__.store.getState().tasks.find(t => t.id === id)?.name === 'Meting-Herstel', recoveryTaskId)) fail('recoveryRestore', 'laatste bewerking ontbreekt in het herstelde document');
        else r.phases.recoveryRestore = { ok: true, ms: r1(done.paintEnd - inRestore), storeMs: r1(done.storeAt - inRestore), longestTaskMs: r1(await longest(inRestore, done.paintEnd)),
          isDirtyAfter: await ev(() => window.__OPS__.store.getState().isDirty) };
      }
      await waitQuiet(1500);
    }

    // ── 8 opslaan: Ctrl+S op het herstelde, gewijzigde document → bestand klaar ──
    // Een document uit de bestandskiezer van Playwright heeft geen schrijfbare handle; de app valt dan
    // terug op een download (dezelfde route als ifc-schema.spec.ts). Klaar = de download-klik van de
    // app (IFC-tekst geschreven en als Blob aangeboden); daarnaast: isDirty → false.
    if (!route && !SKIP.has('save') && r.phases.open?.ok) {
      const dirty = await ev(() => window.__OPS__.store.getState().isDirty);
      if (!dirty) r.notes.push('opslaan: document was niet gewijzigd vóór Ctrl+S');
      const downloadP = page.waitForEvent('download', { timeout: STEP_TIMEOUT_MS }).catch(() => null);
      await arm('clean');
      await ev(() => { window.__nm.downloadAt = null; window.__nm.fsaCloseAt = null; });
      await page.keyboard.press('Control+s');
      const input = await ev(() => window.__nm.input.keydown);
      const dl = await downloadP;
      const done = await ev(() => ({ downloadAt: window.__nm.downloadAt, fsaCloseAt: window.__nm.fsaCloseAt, cleanAt: window.__nm.storeAt }));
      const end = done.downloadAt ?? done.fsaCloseAt;
      if (end == null) fail('save', 'geen download of bestandsschrijfactie gezien');
      else r.phases.save = { ok: true, ms: r1(end - input), cleanMs: done.cleanAt == null ? null : r1(done.cleanAt - input),
        longestTaskMs: r1(await longest(input, end)), route: done.downloadAt != null ? 'download' : 'bestandshandle',
        bytes: dl ? statSync(await dl.path()).size : null, wasDirty: dirty };
      if (PARITY && dl) r.parity.savedIfc = sha256(normalizeWriteTime(readFileSync(await dl.path(), 'utf8')));
    }
  } catch (e) {
    if (route) {
      const detail = await ev(() => window.__OPS__?.store.getState().ui.notifications.slice(-6).map(n => [n.messageKey, n.detail?.slice(0, 300)])).catch(() => null);
      if (detail?.length) r.notes.push(JSON.stringify(detail));
    }
    r.notes.push(`afgebroken: ${e instanceof Error ? e.message.split('\n')[0] : e}`);
    log('  ! afgebroken:', e instanceof Error ? e.message.split('\n')[0] : e);
    fail('route', r.notes[r.notes.length - 1]);
  } finally {
    r.heapMB = await ev(() => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null).catch(() => null);
    await context.close();
  }
  return r;
}

// ── hoofdroute ──────────────────────────────────────────────────────────────────────────────────
const cond = conditions();
log(`commit ${cond.commitShort} (${cond.branch}) · ${cond.cpuModel} · ${cond.logicalCores} threads · ${cond.ramGiB} GiB`);
const work = mkdtempSync(join(tmpdir(), 'ops-measure-large-plans-'));

log('datasets genereren + Node-metingen …');
const dataDir = resolve(opt('--dataset-dir', work));
if (!existsSync(join(dataDir, 'datasets.json'))) {
  const dataRun = sh(process.execPath, ['scripts/run-ts.mjs', 'scripts/measure-large-plans-data.ts', '--out', dataDir, '--sizes', SIZES.join(','), '--repeats', String(REPEATS), '--format', format, '--model', model], { stdio: 'inherit' });
  if (dataRun.status !== 0) throw new Error('datasets genereren mislukt');
}
const datasets = JSON.parse(readFileSync(join(dataDir, 'datasets.json'), 'utf8'));
if (datasets.sizes.join(',') !== SIZES.join(',') || datasets.datasets.some(ds => (ds.format ?? 'ifc') !== format || (ds.modelMB ?? 0) !== (model === 'none' ? 0 : Number(model)))) throw new Error('dataset past niet bij de meetinstellingen');

let dist = opt('--dist', null);
if (dist) dist = resolve(dist);
else {
  dist = join(work, 'dist');
  log('productiebuild met VITE_OPS_BENCH_BRIDGE=1 …');
  const b = sh(join(ROOT, 'node_modules', '.bin', 'vite'), ['build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'warn'], {
    env: { ...process.env, VITE_OPS_BENCH_BRIDGE: '1' }, stdio: 'inherit',
  });
  if (b.status !== 0) { console.error('build mislukt'); process.exit(1); }
}
if (!existsSync(join(dist, 'index.html'))) { console.error(`geen build in ${dist}`); process.exit(1); }

const server = await serve(dist, datasets.datasets, dataDir);
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: !HEADED });
cond.chromium = browser.version();
cond.headless = !HEADED;
cond.viewport = '1600x1000';
cond.deviceScaleFactor = 1;
cond.locale = 'nl-NL';
cond.build = 'vite build (productie, React productiemodus) + VITE_OPS_BENCH_BRIDGE=1';
cond.repeats = REPEATS;
Object.assign(cond, { format, flags, model, fileRoute });
log(`Chromium ${cond.chromium} ${HEADED ? 'headed' : 'headless'} op ${baseUrl}`);

const results = [];
const outFile = resolve(opt('--out', join(ROOT, 'build', 'measure-large-plans', `${cond.date.slice(0, 10)}-${cond.commitShort}.json`)));
mkdirSync(dirname(outFile), { recursive: true });
function publishResult(json) {
  const temp = outFile + '.' + process.pid + '.tmp';
  writeFileSync(temp, json);
  renameSync(temp, outFile);
}
let failed = false;
for (const ds of datasets.datasets) {
  const buf = fileRoute ? null : readFileSync(join(dataDir, ds.file));
  const runs = [];
  for (let i = 0; i < REPEATS; i++) {
    log(`grootte ${ds.size} · herhaling ${i + 1}/${REPEATS}`);
    let copyPhase;
    if (ds.modelFile) {
      const source = join(dataDir, ds.modelFile);
      const start = performance.now();
      const bytes = readFileSync(source);
      const copy = join(work, 'modelkopie');
      writeFileSync(copy, bytes);
      const ms = performance.now() - start;
      copyPhase = { ms, bytes: bytes.length, ok: bytes.length === ds.modelBytes && sha256(bytes) === sha256(readFileSync(copy)) };
    }
    const checkpoint = fileRoute ? run => {
      const partial = { ...run, phases: { ...run.phases, ...(copyPhase && { copy: copyPhase }) } };
      publishResult(JSON.stringify({ conditions: cond, partial: true, results: [...results,
        { size: ds.size, dataset: ds, runs: [...runs, partial] }] }));
    } : null;
    checkpoint?.({ phases: {} });
    const run = await oneRun(browser, baseUrl, ds, buf, i, checkpoint);
    if (copyPhase) run.phases.copy = copyPhase;
    if (fileRoute && !SKIP.size) {
      for (const phase of ['open', 'scroll', 'zoom', 'f5', 'levelCalculate', 'levelApply', 'save', 'fileAutoSave', 'saveAs', 'autosave', 'recoveryOffer', 'recoveryRestore']) {
        run.phases[phase] ??= { ok: false, error: run.phases.route?.error ?? run.phases.open?.error ?? 'meetpunt niet bereikt' };
      }
    }
    for (const [k, v] of Object.entries(run.phases)) log(`  ${k}: ${v.ok ? `${v.ms ?? v.frameMedianMs} ms` : `MISLUKT ${v.error ?? ''}`}`);
    runs.push(run);
  }
  const phaseNames = [...new Set(runs.flatMap(r => Object.keys(r.phases)))];
  const summary = {};
  for (const name of phaseNames) {
    const okRuns = runs.map(r => r.phases[name]).filter(p => p?.ok);
    if (okRuns.length < REPEATS) failed = true;
    const fields = [...new Set(okRuns.flatMap(p => Object.keys(p)))].filter(f => okRuns.every(p => typeof p[f] === 'number'));
    summary[name] = Object.fromEntries(fields.map(f => [f, summarize(okRuns.map(p => p[f]))]));
    summary[name].okRuns = okRuns.length;
  }
  results.push({ size: ds.size, dataset: ds, summary, runs });
}
await browser.close();
server.close();

publishResult(JSON.stringify({ kind: 'ops-measure-large-plans', schema: 1, conditions: cond, seed: datasets.seed, results }, null, 2) + '\n');

// ── Markdown-tabel ──────────────────────────────────────────────────────────────────────────────
const fmt = s => (s && s.median != null ? `${s.median} (${s.min}–${s.max})` : '—');
const ROWS = [
  ['open', 'ms', 'Openen: bestand gekozen → Gantt getekend'],
  ['open', 'storeMs', 'Openen: bestand gekozen → taken in de store'],
  ['scroll', 'frameMedianMs', 'Verticaal scrollen (Shift+wiel): wiel → tekening klaar, mediaan per stap'],
  ['scroll', 'frameP95Ms', 'Verticaal scrollen: p95 per stap'],
  ['scroll', 'wheelToViewportMedianMs', 'Verticaal scrollen: wiel → nieuwe viewport in de store, mediaan'],
  ['scroll', 'renderMedianMs', 'Verticaal scrollen: duur van één Gantt-tekening, mediaan'],
  ['zoom', 'frameMedianMs', 'Zoomen (wiel): wiel → tekening klaar, mediaan per stap'],
  ['zoom', 'frameP95Ms', 'Zoomen: p95 per stap'],
  ['zoom', 'wheelToViewportMedianMs', 'Zoomen: wiel → nieuwe viewport in de store, mediaan'],
  ['zoom', 'renderMedianMs', 'Zoomen: duur van één Gantt-tekening, mediaan'],
  ['f5', 'ms', 'F5: toets → Gantt getekend'],
  ['f5', 'storeMs', 'F5: toets → nieuw rekenresultaat in de store'],
  ['levelCalculate', 'ms', 'Nivelleren: Berekenen → voorstel zichtbaar'],
  ['levelApply', 'ms', 'Nivelleren: Toepassen → Gantt na nieuwe CPM getekend'],
  ['levelApply', 'storeMs', 'Nivelleren: klik → taakcommit (incl. undo)'],
  ['levelApply', 'recalculateMs', 'Nivelleren: taakcommit → nieuw rekenresultaat in de store'],
  ['levelApply', 'afterCpmMs', 'Nivelleren: nieuw rekenresultaat → Gantt getekend'],
  ['levelApply', 'paintMs', 'Nivelleren: gemeten Gantt-tekening (deel van vorige regel)'],
  ['autosave', 'ms', 'Autosave-tick: serialiseren + IndexedDB-transactie'],
  ['autosave', 'serializeTaskMs', 'Autosave-tick: serialiseren (long task)'],
  ['autosave', 'idbTransactionMs', 'Autosave-tick: IndexedDB-transactie'],
  ['recoveryOffer', 'ms', 'Herstel: herladen → herstelvraag zichtbaar'],
  ['recoveryRestore', 'ms', 'Herstel: Herstellen → Gantt getekend'],
  ['save', 'ms', 'Opslaan: Ctrl+S → bestand klaar (download)'],
];
const lines = [];
lines.push(`Nulmeting grote planningen — commit ${cond.commitShort}, ${cond.date.slice(0, 10)}, ${REPEATS}× per grootte, mediaan (min–max) in ms`);
lines.push('');
lines.push(`| Fase | Waar | ${results.map(r => `${r.size}`).join(' | ')} |`);
lines.push(`| --- | --- | ${results.map(() => '---:').join(' | ')} |`);
for (const [phase, field, label] of ROWS) {
  lines.push(`| ${label} | browser | ${results.map(r => fmt(r.summary[phase]?.[field])).join(' | ')} |`);
}
for (const [field, label] of [['cpmMs', 'Rekenen (CPMSolver.solve)'], ['ifcWriteMs', 'IFC schrijven (writeIFC)'], ['ifcReadMs', 'IFC lezen (readIFC)']]) {
  lines.push(`| ${label} | Node | ${results.map(r => fmt(r.dataset.node[field])).join(' | ')} |`);
}
console.log('\n' + lines.join('\n') + '\n');
log(`resultaat: ${outFile}`);
process.exit(failed ? 1 : 0);
