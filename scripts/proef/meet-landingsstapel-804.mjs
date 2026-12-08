import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright';
import { connectCoverage, describeCoverage } from './bundelbereik-804.mjs';

const [mode, sizeText, action, comparison, repeatsText, sharedPath, fixturePath, firstBlock = '1'] = process.argv.slice(2);
const size = Number(sizeText), repeats = Number(repeatsText);
const shared = resolve(sharedPath), fixtures = resolve(fixturePath);
const actions = ['open', 'paint', 'save', 'save-as', 'export', 'autosave', 'close', 'tab', 'rename-close'];
const audits = []; const guards = [];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const raw = await readFile(join(shared, 'model.ifc'));
assert.equal(digest(raw), 'cfb2124497b25d9a72101075e84be0feb44ff669cb1bd3251be11efebeea945c');
const prefix = raw.lastIndexOf(Buffer.from('ENDSEC;')) - 2;
assert.equal(prefix, 10934205);
const prefixHash = digest(raw.subarray(0, prefix));
const identicalBuild = process.env.V9_STAGE_PROBE === 'same-build';
const mime = { '.js': 'application/javascript', '.html': 'text/html', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ifc': 'application/octet-stream' };
const uploads = new Set(['planned.ifc', 'ordinary.ifc']);
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname;
  const sameOriginArm = req.headers.cookie?.split('; ').find(value => value.startsWith('ops_v9_arm='));
  const base = (sameOriginArm ? sameOriginArm === 'ops_v9_arm=main' : req.headers.host?.startsWith('localhost:')) ? 'main' : 'head';
  if (req.method === 'PUT' && mode === 'prepare' && uploads.has(path.slice(9)) && path.startsWith('/capture/')) {
    try { await pipeline(req, createWriteStream(join(fixtures, path.slice(9)))); res.writeHead(204).end(); }
    catch { res.writeHead(500).end(); }
    return;
  }
  let filepath;
  if (['/planner.js', '/model.ifc', '/empty.ifc'].includes(path)) filepath = join(shared, path);
  else if (['/planned.ifc', '/ordinary.ifc'].includes(path)) filepath = join(fixtures, path);
  else {
    const bodyBuild = identicalBuild ? 'head' : base;
    const root = join(shared, bodyBuild);
    filepath = join(root, path === '/' ? 'index.html' : path);
    if (!filepath.startsWith(root + '/')) { res.writeHead(404).end(); return; }
    res.setHeader('x-ops-v9-build', base);
    res.setHeader('x-ops-v9-body-build', bodyBuild);
  }
  if (path === '/' && req.headers['x-ops-meetklok'] === '1') {
    const html = await readFile(filepath, 'utf8');
    const held = html.replace(/(<script\s+)type="module"/g, '$1type="application/x-ops-held-module"');
    if (held === html) { res.writeHead(500).end(); return; }
    res.setHeader('content-type', 'text/html');
    res.end(held);
    return;
  }
  if ((process.env.V9_STAGE_PROBE === '1' || process.env.V9_WORKER_CLOCK === '1')
    && /\/(ifcSave|recoverySnapshot)\.worker-.*\.js$/.test(filepath)) {
    const marker = `
const stageClock = () => performance.timeOrigin + performance.now();
const stageWorkerLoaded = stageClock();
const stageReceived = new Map();
self.addEventListener('message', ({ data }) => {
  if ('id' in data) stageReceived.set(data.id, stageClock());
});
const stagePost = self.postMessage.bind(self);
self.postMessage = (data, ...rest) => {
  const receive = stageReceived.get(data.id);
  if (receive !== undefined) stageReceived.delete(data.id);
  return stagePost({ ...data, stageWorkerLoaded, stageWorkerReceived: receive, stageWorkerSent: stageClock() }, ...rest);
};`;
    res.setHeader('content-type', 'application/javascript');
    res.end(marker + '\n' + await readFile(filepath, 'utf8'));
    return;
  }
  const stream = createReadStream(filepath);
  stream.on('open', () => { res.setHeader('content-type', mime[extname(filepath)] ?? 'application/octet-stream'); stream.pipe(res); });
  stream.on('error', () => res.writeHead(404).end());
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const browser = await chromium.launch();
const timeout = 120_000;
const marker = 'KIT actie na heropenen';
const firstMarker = 'KIT voorbereide planning';
console.log('ENV ' + JSON.stringify({ size, mode, action, comparison, repeats, prefixHash, chromium: browser.version() }));

function install({ model, file, autosaveProbe, ioProbe }) {
  localStorage.setItem('ops-featureFlags', JSON.stringify(model ? { ifcForeignContent: true } : {}));
  Object.defineProperty(document, 'featurePolicy', { configurable: true, value: undefined });
  const now = performance.now.bind(performance);
  const timeOrigin = performance.timeOrigin;
  const state = window.__matrix = { now, file, workers: [], writes: [], reads: [], clicks: [], marks: [], openPicker: [], downloads: [] };
  state.begin = (kind, destination, id, count) => {
    Object.assign(state, { kind, destination, id, count, start: null, opened: null, painted: null, finished: null,
      startWorker: state.workers.length, seeds: [], writes: [], reads: [], clicks: [], marks: [], openPicker: [], downloads: [], database: [] });
    state.armed = true;
    state.unsubscribe?.();
    state.unsubscribe = window.__OPS__.store.subscribe(s => {
      if (!state.armed || state.start === null) return;
      if (kind === 'open' && state.opened === null && s.fileHandle?.name === file && s.tasks.length === count && !s.isDirty) {
        state.opened = now();
        if (state.splitCoverage) { const split = state.splitCoverage; state.splitCoverage = null; split(); }
      }
      if (kind === 'tab' && s.activeDocumentId === id) state.finished ??= now();
      if (kind === 'close' && !s.documents.some(d => d.id === id)) state.finished ??= now();
      if ((kind === 'save' || kind === 'autosave') && s.activeDocumentId === id && !s.isDirty) state.finished ??= now();
    });
  };
  if (ioProbe) {
    const nativeTransaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = nativeTransaction.apply(this, args);
      if (!state.armed) return tx;
      const observed = { mode: tx.mode, start: now(), stores: [...tx.objectStoreNames] };
      state.database.push(observed);
      tx.addEventListener('complete', () => { observed.end = now(); });
      tx.addEventListener('abort', () => { observed.aborted = now(); });
      return tx;
    };
  }
  const fillRect = CanvasRenderingContext2D.prototype.fillRect;
  let painting = false;
  CanvasRenderingContext2D.prototype.fillRect = function (x, y, w, h) {
    if (state.armed && state.kind === 'open' && state.opened !== null && state.painted === null && !painting &&
        x === 0 && y === 0 && this.canvas.dataset?.testid === 'gantt-primary-canvas') {
      painting = true;
      const before = window.__OPS__.gantt.paintCount('primary');
      queueMicrotask(() => {
        if (window.__OPS__.gantt.paintCount('primary') > before) state.painted = now();
        painting = false;
      });
    }
    return fillRect.call(this, x, y, w, h);
  };
  const workerCategory = message => !message || typeof message !== 'object' || !('id' in message) ? undefined : message.job?.kind ?? [
    ['scanOpen', 'scan'], ['bindOpening', 'opening-proof'],
    ['completeAppend', 'next-source'], ['rename', 'rename'], ['taskTimes', 'task-times'], ['taskStructure', 'task-structure'],
    ['planning', 'planning'], ['relations', 'relations'], ['resources', 'resources'], ['calendars', 'calendars'], ['projectSettings', 'settings'],
    ...(ioProbe ? [['snapshot', 'recovery']] : []),
  ].find(([key]) => key in message)?.[1];
  const pendingWorkerEvents = new WeakMap();
  const bootTimes = new WeakMap();
  const NativeWorker = Worker;
  window.Worker = class extends NativeWorker {
    constructor(...args) {
      const create = now();
      super(...args);
      const boot = { create };
      bootTimes.set(this, boot);
      const pending = new Map();
      pendingWorkerEvents.set(this, pending);
      this.addEventListener('message', ({ data }) => {
        if (state.armed && data?.opsMatrixStage) state.marks.push(data.opsMatrixStage);
        if (data?.started && data.stageWorkerLoaded !== undefined) {
          boot.loaded = data.stageWorkerLoaded - timeOrigin;
          boot.signal = data.stageWorkerSent - timeOrigin;
          boot.delivered = now();
        }
        const event = pending.get(data?.id);
        if (!event) return;
        pending.delete(data.id);
        if (data.stageWorkerReceived !== undefined) {
          event.boot = bootTimes.get(this);
          event.workerReceived = data.stageWorkerReceived - timeOrigin;
          event.workerSent = data.stageWorkerSent - timeOrigin;
        }
        Object.assign(event, { end: now(), result: data.result?.kind, renameReady: 'openingProof' in data ? Boolean(data.openingProof) : undefined,
          error: data.error?.message, bytes: data.result?.prepared?.bytes?.byteLength ?? data.result?.bytes?.byteLength });
      });
    }
  };
  const post = NativeWorker.prototype.postMessage;
  NativeWorker.prototype.postMessage = function (message, ...args) {
    const category = workerCategory(message);
    if (autosaveProbe && state.armed && (message?.seed || message?.snapshot || message?.serialize)) {
      state.seeds.push({ at: now(), keys: Object.keys(message), done: message.part?.done, operations: message.part?.ops?.length });
    }
    if (category) {
      const event = { start: now(), category, armed: state.armed === true,
        thin: typeof message.job?.openingSha256 === 'string' || typeof message.rename?.openingSha256 === 'string' };
      state.workers.push(event);
      pendingWorkerEvents.get(this)?.set(message.id, event);
    }
    return post.call(this, message, ...args);
  };
  window.showOpenFilePicker = async () => {
    const at = now();
    const handle = await (await navigator.storage.getDirectory()).getFileHandle(state.file);
    if (state.armed) state.openPicker.push({ start: at, end: now() });
    return [handle];
  };
  window.showSaveFilePicker = async () => { throw new DOMException('Meet de downloadroute', 'SecurityError'); };
  window.__matrixMark = name => { if (state.armed) state.marks.push({ name, at: now(), realm: 'ui' }); };
  addEventListener('pointerdown', e => {
    if (!e.isTrusted || !state.armed) return;
    const at = now();
    state.clicks.push(at);
    if (state.kind === 'open' || state.kind === 'export' || state.kind === 'close' || state.kind === 'tab') state.start ??= at;
  }, true);
  addEventListener('keydown', e => {
    if (!e.isTrusted) return;
    if (e.key === 'Enter') state.lastEdit = now();
    if (state.armed && e.ctrlKey && e.key.toLowerCase() === 's') {
      state.saveKey ??= now();
      state.start ??= state.saveKey;
    }
  }, true);

  const getFile = FileSystemFileHandle.prototype.getFile;
  FileSystemFileHandle.prototype.getFile = async function (...args) {
    const active = state.armed, start = now();
    const file = await getFile.apply(this, args);
    if (!active) return file;
    const observation = { start, end: now(), name: this.name, size: file.size, reads: [] };
    state.reads.push(observation);
    const read = blob => {
      for (const method of ['arrayBuffer', 'text']) {
        const readBody = blob[method].bind(blob);
        blob[method] = async () => {
          const range = { start: now(), bytes: blob.size };
          observation.reads.push(range);
          try { return await readBody(); }
          finally { range.end = now(); }
        };
      }
      return blob;
    };
    const slice = file.slice.bind(file);
    file.slice = (...a) => read(slice(...a));
    return read(file);
  };

  const writable = FileSystemFileHandle.prototype.createWritable;
  FileSystemFileHandle.prototype.createWritable = async function (...args) {
    const active = state.armed, start = now();
    const stream = await writable.apply(this, args);
    if (!active) return stream;
    const info = { start, ready: now(), destination: this.name };
    const write = stream.write.bind(stream), close = stream.close.bind(stream);
    stream.write = async data => {
      info.firstWrite ??= now();
      info.blob = data instanceof Blob;
      await write(data);
      info.lastWrite = now();
    };
    stream.close = async () => {
      info.beforeClose = now();
      await close();
      info.closed = now();
      state.writes.push(info);
    };
    return stream;
  };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (...args) {
    if (state.armed && this.download) state.downloads.push({ at: now(), name: this.download });
    return click.apply(this, args);
  };
}

async function setup({ model, file, version = 'head', fakeClock = false }) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'nl-NL', reducedMotion: 'reduce',
    extraHTTPHeaders: fakeClock ? { 'x-ops-meetklok': '1' } : undefined });
  const sameOrigin = process.env.V9_STAGE_PROBE === 'same-origin';
  if (sameOrigin) await context.addCookies([{ name: 'ops_v9_arm', value: version, url: `http://127.0.0.1:${port}/` }]);
  const workerClock = process.env.V9_WORKER_CLOCK === '1';
  await context.addInitScript(install, { model, file, autosaveProbe: workerClock || process.env.V9_STAGE_PROBE === 'autosave-cpu',
    ioProbe: workerClock || process.env.V9_STAGE_PROBE === 'autosave-io' });
  const page = await context.newPage();
  const coverage = mode === 'audit' ? await connectCoverage(context, page) : undefined;
  page.setDefaultTimeout(timeout);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) errors.push(message.text()); });
  page.on('dialog', dialog => { void dialog.accept(); });
  const url = `http://${version === 'main' && !sameOrigin ? 'localhost' : '127.0.0.1'}:${port}/`;
  const navigation = await page.goto(url);
  assert.equal(await navigation?.headerValue('x-ops-v9-build'), version);
  assert.equal(await navigation?.headerValue('x-ops-v9-body-build'), identicalBuild ? 'head' : version);
  if (fakeClock) {
    await page.clock.install();
    await page.evaluate(async () => {
      const entries = Array.from(document.querySelectorAll('script[type="application/x-ops-held-module"]'));
      if (entries.length !== 1) throw new Error('De klokproef verwacht één Vite-module-ingang.');
      await Promise.all(entries.map(held => new Promise((resolve, reject) => {
        const module = document.createElement('script');
        for (const { name, value } of held.attributes) module.setAttribute(name, value);
        module.type = 'module';
        module.textContent = held.textContent;
        module.addEventListener('load', resolve, { once: true });
        module.addEventListener('error', reject, { once: true });
        held.replaceWith(module);
      })));
    });
  }
  await page.locator('[data-ops-welcome-dialog] button').filter({ hasText: /^(Overslaan|Skip)$/ }).click();
  await page.evaluate(async name => {
    const response = await fetch('/' + name);
    if (!response.ok) throw new Error('Meetbestand ontbreekt: ' + name);
    const handle = await (await navigator.storage.getDirectory()).getFileHandle(name, { create: true });
    await response.body.pipeTo(await handle.createWritable());
  }, file);
  await page.waitForFunction(() => !!window.__OPS__);
  if (!model) assert.equal(await page.evaluate(() => Object.values(window.__OPS__.store.getState().ui.featureFlags).some(Boolean)), false);
  return { context, page, errors, coverage, open: page.locator('button.ribbon-btn').filter({ hasText: /^(Open|Openen)$/ }) };
}

async function openReady(session, file, count, model, waitForBase) {
  const { page, open } = session;
  await open.click();
  const live = await (await page.waitForFunction(({ file, count, model }) => {
    const s = window.__OPS__.store.getState();
    if (s.fileHandle?.name !== file || s.tasks.length !== count || s.isDirty) return false;
    return { id: s.activeDocumentId, first: s.tasks[0]?.id, model: Boolean(s.ifcSource?.buildingModel), flag: Boolean(s.ui.featureFlags.ifcForeignContent) };
  }, { file, count, model })).jsonValue();
  assert.equal(live.model, model);
  assert.equal(live.flag, model);
  if (model && waitForBase) {
    await page.waitForFunction(() => window.__matrix.workers.some(row => row.category === 'opening-proof' && row.end &&
      typeof row.renameReady === 'boolean'), null, { timeout: 20_000 })
      .catch(() => undefined);
  }
  return live;
}

async function editName(page, id, name, interactive = false) {
  const cell = page.locator('[data-task-grid-surface-id="gantt-task-grid"] [data-grid-data-cell="true"]' +
    '[data-grid-column-id="task.name"][data-grid-row-key="' + id + '"]');
  await cell.click();
  if (interactive) await cell.evaluate(element => {
    const state = window.__matrix;
    const accepted = () => {
      const input = element.querySelector('input');
      if (input?.value.toLowerCase() !== 'x') return;
      state.interactive ??= state.now();
      observer.disconnect();
      element.removeEventListener('input', accepted);
    };
    const observer = new MutationObserver(accepted);
    observer.observe(element, { childList: true, subtree: true });
    element.addEventListener('input', accepted);
  });
  await page.keyboard.press('X');
  await cell.locator('input').fill(name);
  await cell.locator('input').press('Enter');
  await page.waitForFunction(value => {
    const state = window.__OPS__.store.getState();
    return state.isDirty && state.tasks[0]?.name === value;
  }, name);
}

async function validateStored(page, file, count, model, name) {
  const actual = await page.evaluate(async ({ file, cap }) => {
    const opened = await (await (await navigator.storage.getDirectory()).getFileHandle(file)).getFile();
    const bytes = await opened.arrayBuffer();
    const text = new TextDecoder().decode(bytes);
    const hex = array => Array.from(new Uint8Array(array), b => b.toString(16).padStart(2, '0')).join('');
    return { bytes: bytes.byteLength, tasks: (text.match(/=IFCTASK\(/g) ?? []).length,
      edited: text.includes('KIT actie na heropenen'), prepared: text.includes('KIT voorbereide planning'),
      stamp: /\/\*OPS-PLANNING-PROOF /.test(text.slice(-1024)),
      prefix: cap ? hex(await crypto.subtle.digest('SHA-256', bytes.slice(0, cap))) : null };
  }, { file, cap: model ? prefix : 0 });
  assert.equal(actual.tasks, count);
  assert.equal(name === marker ? actual.edited : actual.prepared, true);
  if (model) assert.equal(actual.prefix, prefixHash);
  return actual;
}

async function validateDownloaded(download, count, model) {
  const output = await readFile(await download.path());
  const text = output.toString('utf8');
  assert.equal((text.match(/=IFCTASK\(/g) ?? []).length, count);
  assert(text.includes(marker));
  if (model) assert.equal(digest(output.subarray(0, prefix)), prefixHash);
  return { bytes: output.length, tasks: count, edited: true, prefix: model ? prefixHash : null,
    stamp: /\/\*OPS-PLANNING-PROOF /.test(text.slice(-1024)) };
}

async function prepareFixture(model, count, destination) {
  const file = model ? 'model.ifc' : 'empty.ifc';
  const session = await setup({ model, file });
  const { page, errors, context } = session;
  try {
    const live = await openReady(session, file, 0, model, true);
    const id = await page.evaluate(async count => {
      const { generateBenchmarkProject } = await import('/planner.js');
      const s = window.__OPS__.store.getState();
      const generated = generateBenchmarkProject(count, { seed: 0x5eed });
      s.applyProjectEdit({ ...generated,
        project: { ...generated.project, id: s.project.id, ifcSchema: 'IFC4', calendarId: s.calendar.id },
        ifcGlobalIds: s.ifcGlobalIds, calendar: { ...generated.calendar, id: s.calendar.id }, timeModel: 'MINUTES-1' });
      return window.__OPS__.store.getState().tasks[0].id;
    }, count);
    await editName(page, id, firstMarker);
    await page.evaluate(({ file, id, count }) => window.__matrix.begin('save', file, id, count), { file, id: live.id, count });
    await page.keyboard.press('Control+s');
    await page.waitForFunction(file => window.__matrix.writes.some(row => row.destination === file) && !window.__OPS__.store.getState().isDirty, file);
    const actual = await validateStored(page, file, count, model, firstMarker);
    if (model) assert(actual.stamp);
    await page.evaluate(async ({ file, destination }) => {
      const opened = await (await (await navigator.storage.getDirectory()).getFileHandle(file)).getFile();
      const stored = await fetch('/capture/' + destination, { method: 'PUT', body: opened });
      if (!stored.ok) throw new Error('Upload mislukt');
    }, { file, destination });
    assert.deepEqual(errors, []);
    return actual;
  } finally { await context.close(); }
}

async function prepare() {
  const model = await prepareFixture(true, size, 'planned.ifc');
  let ordinaryCount = { 1000: 10297, 10000: 19724, 30000: 39750 }[size];
  for (let attempt = 0; attempt < 5; attempt++) {
    const ordinary = await prepareFixture(false, ordinaryCount, 'ordinary.ifc');
    const ratio = ordinary.bytes / model.bytes;
    console.log('CALIBRATE ' + JSON.stringify({ size, ordinaryCount, ratio, model, ordinary }));
    if (Math.abs(ratio - 1) <= .005) {
      await writeFile(join(fixtures, 'manifest.json'), JSON.stringify({ size, ordinaryCount, model, ordinary, prefixHash }));
      return;
    }
    ordinaryCount = Math.round(ordinaryCount / ratio);
  }
  assert.fail('Geen gewone IFC van gelijke bestandsgrootte');
}

async function observe(arm, kind, measureCompare, rep, position, manifest) {
  const model = arm === 'guarded';
  const count = model ? size : manifest.ordinaryCount;
  const file = model ? 'planned.ifc' : 'ordinary.ifc';
  const session = await setup({ model, file, version: arm === 'main' ? 'main' : 'head', fakeClock: kind === 'autosave' });
  const { page, open, context, errors, coverage } = session;
  let download;
  let openReadyAt;
  let captured;
  let second;
  let profiler;
  let profileOrigin;
  const startProfiler = async () => {
    profiler = await context.newCDPSession(page);
    await profiler.send('Profiler.enable');
    await profiler.send('Performance.enable');
    await profiler.send('Profiler.setSamplingInterval', { interval: 250 });
    const clock = await profiler.send('Performance.getMetrics');
    const timestamp = clock.metrics.find(metric => metric.name === 'Timestamp').value;
    profileOrigin = 1e6 * timestamp - 1000 * await page.evaluate(() => window.__matrix.now());
    await profiler.send('Profiler.start');
  };
  try {
    if (kind === 'immediate') {
      await page.evaluate(({ file, count }) => window.__matrix.begin('open', file, null, count), { file, count });
      const live = await openReady(session, file, count, model, false);
      await editName(page, live.first, marker, true);
      await page.keyboard.press('Control+s');
      await page.waitForFunction(file => window.__matrix.writes.some(row => row.destination === file) && !window.__OPS__.store.getState().isDirty, file);
    } else if (kind === 'open' || kind === 'paint') {
      if (process.env.V9_STAGE_PROBE === 'open-cpu') await startProfiler();
      await page.evaluate(({ file, count }) => window.__matrix.begin('open', file, null, count), { file, count });
      if (coverage) {
        await page.evaluate(() => { window.__matrix.splitCoverage = Function('debugger'); });
        await coverage.clear();
      }
      await open.click();
      await page.waitForFunction(() => window.__matrix.painted !== null);
      if (coverage) {
        captured = { open: await coverage.split(), paint: await coverage.take() };
        assert(captured.open?.length && captured.paint?.length, 'Open and first paint must both produce coverage');
      }
      const info = await page.evaluate(({ count, model }) => {
        const s = window.__OPS__.store.getState();
        return { count: s.tasks.length === count, model: Boolean(s.ifcSource?.buildingModel) === model, name: s.tasks[0]?.name,
          flag: Boolean(s.ui.featureFlags.ifcForeignContent) === model };
      }, { count, model });
      assert.deepEqual(info, { count: true, model: true, name: firstMarker, flag: true });
      openReadyAt = await page.evaluate(() => window.__matrix.now());
      if (model) {
        await page.waitForFunction(() => window.__matrix.workers.some(row => row.category === 'opening-proof' && row.end &&
          typeof row.renameReady === 'boolean'), null, { timeout: 20_000 }).catch(() => undefined);
      }
    } else {
      const live = await openReady(session, file, count, model, true);
      if (kind === 'tab') {
        second = 'second-ordinary.ifc';
        await page.evaluate(async ({ file, second }) => {
          const dir = await navigator.storage.getDirectory();
          const source = await (await dir.getFileHandle(file)).getFile();
          await source.stream().pipeTo(await (await dir.getFileHandle(second, { create: true })).createWritable());
          window.__matrix.file = second;
        }, { file, second });
        const other = await openReady(session, second, count, model, false);
        assert.notEqual(other.id, live.id);
        await page.evaluate(({ file, id, count }) => window.__matrix.begin('tab', file, id, count), { file, id: live.id, count });
        await coverage?.clear();
        await page.locator(`[data-ops-tab="${live.id}"]`).click();
        await page.waitForFunction(() => window.__matrix.finished !== null);
      } else {
      if (kind === 'autosave') {
        const toggle = page.locator('[data-ops-autosave]');
        await toggle.click();
        await page.waitForFunction(() => window.__OPS__.store.getState().autoSaveToFile);
      }
      if (kind === 'rename-close') await coverage?.clear();
      await editName(page, live.first, marker);
      if (kind === 'autosave') await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
      if (kind === 'autosave' && process.env.V9_STAGE_PROBE === 'autosave-cpu') {
        await startProfiler();
      }
      if (kind === 'export') {
        await page.getByRole('button', { name: /^(File|Bestand)$/ }).click();
        await page.locator('.backstage-sidebar').getByRole('button', { name: /^(Export|Exporteren)$/ }).click();
        const card = page.locator('.backstage-export-card').filter({ has: page.getByRole('heading', { name: /^IFC/ }) }).first();
        await card.waitFor();
        await page.evaluate(({ file, id, count }) => window.__matrix.begin('export', file, id, count), { file, id: live.id, count });
        await coverage?.clear();
        const event = page.waitForEvent('download');
        await card.click();
        download = await event;
        const keep = await page.evaluate(id => {
          const s = window.__OPS__.store.getState();
          return s.activeDocumentId === id && s.isDirty;
        }, live.id);
        assert(keep);
      } else if (kind === 'close') {
        await page.locator('.ops-tab-group').filter({ has: page.locator(`[data-ops-tab="${live.id}"]`) }).locator('.ops-tab-close').click();
        const confirm = page.locator('[data-ops-close-dialog] [data-ops-close-choice="save"]');
        await confirm.waitFor();
        await page.evaluate(({ file, id, count }) => window.__matrix.begin('close', file, id, count), { file, id: live.id, count });
        await coverage?.clear();
        await confirm.click();
        await page.waitForFunction(() => window.__matrix.finished !== null && window.__matrix.writes.length > 0);
      } else if (kind === 'save-as') {
        await page.evaluate(({ file, id, count }) => window.__matrix.begin('save-as', file, id, count), { file, id: live.id, count });
        await coverage?.clear();
        const event = page.waitForEvent('download');
        await page.keyboard.press('Control+Shift+s');
        download = await event;
      } else {
        await page.evaluate(({ kind, file, id, count }) => {
          window.__matrix.begin(kind === 'rename-close' ? 'save' : kind, file, id, count);
          if (kind === 'autosave') window.__matrix.start = window.__matrix.now();
        }, { kind, file, id: live.id, count });
        if (kind !== 'rename-close') await coverage?.clear();
        if (kind === 'autosave') {
          await page.clock.fastForward(31_000);
          await page.clock.resume();
          assert(await page.evaluate(() => window.__matrix.now() - window.__matrix.start) < 10_000,
            'De monotone klok mag niet met de AutoSave-wekker verspringen.');
        } else await page.keyboard.press('Control+s');
        await page.waitForFunction(file => window.__matrix.writes.some(row => row.destination === file) && !window.__OPS__.store.getState().isDirty, file);
      }
      }
    }
    if (coverage && !captured) captured = { [kind]: await coverage.take() };
    const trace = await page.evaluate(openReadyAt => {
      const { start, opened, painted, finished, lastEdit, workers, seeds, writes, reads, marks, downloads, openPicker, startWorker, database, saveKey, interactive } = window.__matrix;
      window.__matrix.armed = false;
      return { start, opened, painted, finished, lastEdit, saveKey, interactive, workers: workers.slice(startWorker), before: workers.slice(0, startWorker),
        ...(seeds?.length ? { seeds } : {}), ...(database?.length ? { database } : {}), writes, reads, marks, downloads, openPicker, openReadyAt };
    }, openReadyAt);
    if (profiler) {
      const { profile } = await profiler.send('Profiler.stop');
      await writeFile(`profile-${arm}-${rep}-${position}.json.gz`, gzipSync(JSON.stringify({ profile, profileOrigin, trace })));
    }
    const output = download ? await validateDownloaded(download, count, model)
      : await validateStored(page, file, count, model, ['open', 'paint', 'tab'].includes(kind) ? firstMarker : marker);
    if (kind === 'open' && model) assert(output.stamp);
    if (process.env.V9_LEGACY === '1' && model && kind !== 'immediate') {
      assert(!trace.before.some(row => row.category === 'merge' || row.category === 'next-source'));
      assert(trace.before.some(row => row.category === 'opening-proof' && typeof row.renameReady === 'boolean'));
      assert(trace.workers.some(row => row.result === 'merge' || row.result === 'merge-rename'));
    }
    assert.deepEqual(errors, []);
    if (coverage) for (const [path, scripts] of Object.entries(captured)) {
      const root = join(shared, arm === 'main' ? 'main' : 'head');
      const workerScripts = scripts.filter(s => /ifcSave[.-]/i.test(s.url));
      if (['save','autosave','close','rename-close'].includes(path)) assert(workerScripts.length, 'Coverage ontbreekt voor de gewone opslagworker: ' + path);
      await writeFile('coverage-' + arm + '-' + path + '.json.gz', gzipSync(JSON.stringify(scripts)));
      audits.push({ arm, path, scripts: scripts.map(s => s.url).filter(u => u.includes('/assets/')),
        functions: await describeCoverage(root, scripts) });
    }
    const end = kind === 'open' ? trace.opened : kind === 'paint' ? trace.painted : kind === 'close' || kind === 'tab' ? trace.finished
      : download ? trace.downloads[0]?.at : trace.writes.find(row => row.destination === file)?.closed;
    const start = kind === 'immediate' ? trace.saveKey : kind === 'paint' ? trace.opened : kind === 'rename-close' ? trace.lastEdit : trace.start;
    if (kind === 'immediate') {
      assert(trace.opened <= trace.painted && trace.opened <= trace.interactive && trace.interactive < trace.saveKey, JSON.stringify(trace));
      if (model) assert(trace.workers.some(row => row.category === 'opening-proof' && row.start < trace.saveKey), JSON.stringify(trace));
    }
    assert(Number.isFinite(start) && end > start, JSON.stringify({ kind, trace }));
    const sample = { arm, action: kind, comparison: measureCompare, size, rep, position, count, elapsed: end - start,
      editToClose: kind === 'save' ? end - trace.lastEdit : undefined, output, trace };
    console.log('MATRIX ' + JSON.stringify(sample));
    return sample;
  } catch (error) {
    const state = await page.evaluate(() => ({
      ...window.__matrix, unsubscribe: undefined, now: undefined,
      notices: window.__OPS__?.store.getState().ui.notifications.slice(-5),
    })).catch(() => null);
    console.log('MATRIX ERROR ' + JSON.stringify({ arm, kind, rep, position, errors, state }));
    throw error;
  } finally { await context.close(); }
}

async function confirmModelGuard(version) {
  const session = await setup({ model: false, file: 'model.ifc', version });
  const { page, open, context } = session;
  try {
    const before = await page.evaluate(() => {
      const state = window.__OPS__.store.getState();
      return { id: state.activeDocumentId, count: state.tasks.length, tabs: state.documents.length, notices: state.ui.notifications.length };
    });
    await open.click();
    const refused = await (await page.waitForFunction(before => {
      const state = window.__OPS__.store.getState();
      if (state.ui.notifications.length <= before.notices) return false;
      return { id: state.activeDocumentId, count: state.tasks.length, tabs: state.documents.length,
        hasFile: Boolean(state.fileHandle), flag: Boolean(state.ui.featureFlags.ifcForeignContent),
        notices: state.ui.notifications.slice(before.notices) };
    }, before)).jsonValue();
    assert.equal(refused.id, before.id);
    assert.equal(refused.count, before.count);
    assert.equal(refused.tabs, before.tabs);
    assert.equal(refused.hasFile, false);
    assert.equal(refused.flag, false);
    const notice = refused.notices.find(item => item.messageKey === 'notifications.openFailed' && item.severity === 'error');
    assert.match(notice?.detail ?? '', /bouwmodelobjecten|building model objects/i);
    guards.push({ version, before, refused });
    await writeFile('guard-production.json', JSON.stringify(guards));
  } finally { await context.close(); }
}

try {
  if (mode === 'prepare') await prepare();
  else {
    const manifest = JSON.parse(await readFile(join(fixtures, 'manifest.json'), 'utf8'));
    if (mode === 'audit') { await confirmModelGuard('main'); await confirmModelGuard('head'); }
    const requested = action === 'all' ? actions.filter(path => mode !== 'audit' || path !== 'paint') : action.split(',');
    const paired = new Map();
    if (mode === 'measure' && action !== 'all') {
      if (requested.includes('open') && requested.includes('paint')) paired.set('open', 'paint');
      if (requested.includes('save') && requested.includes('rename-close')) paired.set('save', 'rename-close');
    }
    for (const kind of requested.filter(path => ![...paired.values()].includes(path))) {
      for (const compare of comparison === 'both' ? ['on', 'off'] : [comparison]) {
        const [a, b] = compare === 'on' ? ['guarded', 'ordinary'] : ['ordinary', 'main'];
        for (let rep = Number(firstBlock); rep < Number(firstBlock) + repeats; rep++) {
          for (const [position, arm] of (mode === 'audit' ? [a, b] : rep % 2 ? [a, b, b, a] : [b, a, a, b]).entries()) {
            const sample = await observe(arm, kind, compare, rep, position, manifest);
            const second = paired.get(kind);
            if (second) {
              const elapsed = second === 'paint' ? sample.trace.painted - sample.trace.opened : sample.editToClose;
              assert(Number.isFinite(elapsed) && elapsed > 0);
              console.log('MATRIX ' + JSON.stringify({ ...sample, action: second, elapsed }));
            }
          }
        }
      }
    }
  }
} finally {
  if (mode === 'audit') await writeFile('audit.json', JSON.stringify(audits));
  await browser.close();
  server.close();
}
