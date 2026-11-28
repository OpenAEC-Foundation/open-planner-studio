import { readFileSync } from 'node:fs';

export function installPickers({ flags, file }) {
  localStorage.setItem('ops-featureFlags', JSON.stringify(Object.fromEntries(flags.map(id => [id, true]))));
  const state = () => window.__nm;
  Object.defineProperty(document, 'featurePolicy', { configurable: true, value: undefined });
  window.showOpenFilePicker = async () => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle(state().nextFile ?? file);
    state().pickedAt = performance.now();
    return [handle];
  };
  window.showSaveFilePicker = async () => (await navigator.storage.getDirectory()).getFileHandle('kopie-' + file, { create: true });
  const permission = FileSystemHandle.prototype.queryPermission;
  FileSystemHandle.prototype.queryPermission = function (options) {
    if (options?.mode === 'readwrite' && this.name === state().autoTarget) state().permissionTimes.push(performance.now());
    return permission.call(this, options);
  };
  const original = FileSystemFileHandle.prototype.createWritable;
  FileSystemFileHandle.prototype.createWritable = async function (...args) {
    const stream = await original.apply(this, args);
    const close = stream.close.bind(stream);
    stream.close = async () => {
      await close();
      state().lastWrite = { end: performance.now(), file: this.name };
    };
    return stream;
  };
  const post = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (message, ...args) {
    if (state().recoveryMarker && message?.snapshot?.input?.tasks?.some(t => t.name === state().recoveryMarker)) state().snapshotStart = performance.now();
    return post.call(this, message, ...args);
  };
}

export async function prepareFiles(page, dataset, flags, openButton, timeout) {
  await page.evaluate(async ({ dataset, flags }) => {
    const values = window.__OPS__.store.getState().ui.featureFlags;
    if (['ifcx', 'ifcForeignContent'].some(id => Boolean(values[id]) !== flags.includes(id))) throw new Error('Opgeslagen schakelaars zijn niet geladen');
    const root = await navigator.storage.getDirectory();
    for (const name of [dataset.file, dataset.format === 'ifcx' && dataset.modelFile].filter(Boolean)) {
      const response = await fetch('/__dataset/' + name);
      if (!response.ok) throw new Error('Meetbestand ontbreekt: ' + name);
      const file = await root.getFileHandle(name, { create: true });
      await response.body.pipeTo(await file.createWritable());
    }
  }, { dataset, flags });
  if (dataset.format === 'ifcx' && dataset.modelFile) {
    await page.evaluate(name => { window.__nm.nextFile = name; }, dataset.modelFile);
    await openButton.click();
    await page.waitForFunction(name => window.__OPS__.store.getState().ifcxReferences?.modelSource?.fileName === name, dataset.modelFile, { timeout });
  }
  await page.evaluate(name => { window.__nm.nextFile = name; window.__nm.pickedAt = null; }, dataset.file);
}

export async function checkOpen(page, dataset) {
  await page.evaluate(ds => {
    const s = window.__OPS__.store.getState();
    if (s.fileHandle?.name !== ds.file || (s.fileFormat ?? 'ifc') !== ds.format) throw new Error('Verkeerd bestand of opslagformaat geopend');
    if (ds.modelFile && ds.format === 'ifc' && !s.ifcSource?.buildingModel) throw new Error('STEP-gebouwmodel ontbreekt');
    if (ds.modelFile && ds.format === 'ifcx' && (s.ifcxReferences?.modelSource?.fileName !== ds.modelFile ||
        s.ui.notifications.some(n => n.messageKey === 'ifcx.model.unchecked'))) throw new Error('IFCX-modelbron ontbreekt');
  }, dataset);
}

async function rename(page, name, timeout) {
  const cells = page.locator('[data-task-grid-surface-id="gantt-task-grid"] [data-grid-data-cell="true"][data-grid-column-id="task.name"]');
  await cells.first().click();
  await page.keyboard.press('Control+Home');
  const firstId = await page.evaluate(() => window.__OPS__.store.getState().tasks[0].id);
  const cell = cells.and(page.locator('[data-grid-row-key="' + firstId + '"]'));
  await cell.click();
  await page.keyboard.press('X');
  await cell.locator('input').fill(name);
  await cell.locator('input').press('Enter');
  await page.waitForFunction(n => window.__OPS__.store.getState().tasks.some(t => t.name === n), name, { timeout });
  return page.evaluate(() => window.__nm.input.keydown);
}

async function completedWrite(page, timeout, fileName, allowDownload) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const observed = await page.waitForFunction(({ fileName, allowDownload }) => {
      const m = window.__nm;
      if (m.lastWrite?.file === fileName) return { route: 'handle', end: m.lastWrite.end };
      if (allowDownload && m.downloadAt) return { route: 'download', end: m.downloadAt };
      if (document.querySelector('[data-ops-foreign-changes-save]')) return { button: '[data-ops-foreign-changes-save]' };
      if (document.querySelector('[data-ops-ifc-schema-choice="IFC4X3_ADD2"]')) return { button: '[data-ops-ifc-schema-choice="IFC4X3_ADD2"]' };
      return false;
    }, { fileName, allowDownload }, { timeout: Math.max(1, timeout - (Date.now() - start)) });
    const result = await observed.jsonValue();
    if (!result.button) return result;
    await page.locator(result.button).click({ timeout: Math.max(1, timeout - (Date.now() - start)) });
  }
  throw new Error('Geen voltooide schrijfactie');
}

export async function fileActions({ page, dataset, phases, timeout, longest, fail, skip }) {
  const toggle = page.locator('[data-ops-autosave]');
  const setAutoSave = async enabled => {
    if (await toggle.getAttribute('aria-checked') !== String(enabled)) await toggle.click();
    await page.waitForFunction(v => window.__OPS__.store.getState().autoSaveToFile === v, enabled, { timeout });
  };
  const attempt = async (phase, fn) => {
    try { await fn(); } catch (err) {
      const notices = await page.evaluate(() => window.__OPS__.store.getState().ui.notifications.slice(-3).map(n => n.messageKey)).catch(() => []);
      fail(phase, String(err.message).split('\n')[0] + ' ' + notices.join(', '));
    }
  };
  const measureWrite = async (phase, marker, key, target) => {
    let download;
    const downloaded = event => { download = event; };
    page.on('download', downloaded);
    try {
      await page.evaluate(({ phase, target }) => {
        Object.assign(window.__nm, { lastWrite: null, downloadAt: null, permissionTimes: [], autoTarget: phase === 'fileAutoSave' ? target : null });
      }, { phase, target });
      const edit = await rename(page, marker, timeout);
      let start = edit;
      if (key) {
        await page.keyboard.press(key);
        start = await page.evaluate(() => window.__nm.input.keydown);
      }
      const completion = await completedWrite(page, timeout, target, phase === 'saveAs');
      const route = completion.route;
      let end = completion.end;
      if (phase === 'fileAutoSave') {
        start = await page.evaluate(([edit, end]) => window.__nm.permissionTimes.find(t => t >= edit && t <= end), [edit, end]);
        if (start == null) throw new Error('Schrijfrechtcontrole van de AutoSave-tik niet gezien');
      }
      let bytes;
      if (route === 'download') {
        download ??= await page.waitForEvent('download', { timeout });
        if (!download.suggestedFilename().toLowerCase().endsWith('.' + dataset.format)) throw new Error('Verkeerde downloadextensie');
        const path = await download.path();
        end = await page.evaluate(() => performance.now());
        const buffer = readFileSync(path);
        if (!buffer.includes(marker) || (dataset.modelFile && !buffer.includes(dataset.format === 'ifc' ? 'IFCSLAB(' : dataset.modelFile))) throw new Error('Bewerking of model ontbreekt in download');
        bytes = buffer.length;
      } else {
        bytes = await page.evaluate(async ({ target, marker, dataset }) => {
          const handle = await (await navigator.storage.getDirectory()).getFileHandle(target);
          const file = await handle.getFile();
          const text = await file.text();
          if (!text.includes(marker) || !(dataset.format === 'ifc' ? text.startsWith('ISO-10303-21;') : text.includes('"ifcxVersion"'))) throw new Error('Bewerking of formaat ontbreekt in doelbestand');
          if (dataset.modelFile && !text.includes(dataset.format === 'ifc' ? 'IFCSLAB(' : dataset.modelFile)) throw new Error('Model ontbreekt in doelbestand');
          return file.size;
        }, { target, marker, dataset });
      }
      phases[phase] = { ok: true, route, bytes, ms: end - start, editToFileMs: end - edit,
        longestTaskMs: await longest(start, end), editLongestTaskMs: await longest(edit, end) };
    } finally { page.off('download', downloaded); }
  };
  if (!skip.has('save')) await attempt('save', async () => {
    await setAutoSave(false);
    await measureWrite('save', 'Meting-Opslaan', 'Control+s', dataset.file);
  });
  if (!skip.has('autosave')) await attempt('fileAutoSave', async () => {
    await setAutoSave(true);
    try {
      await measureWrite('fileAutoSave', 'Meting-Automatisch', null, dataset.file);
    } finally { await setAutoSave(false); }
  });
  if (!skip.has('saveAs')) await attempt('saveAs', () => measureWrite('saveAs', 'Meting-Kopie', 'Control+Shift+s', 'kopie-' + dataset.file));
  if (!skip.has('recovery') || !skip.has('autosave')) await attempt('autosave', async () => {
    await setAutoSave(false);
    await page.evaluate(() => { window.__nm.recoveryMarker = 'Meting-Herstel'; });
    const edit = await rename(page, 'Meting-Herstel', timeout);
    const handle = await page.waitForFunction(() => window.__nm.idb.find(x => x.marked && x.ok), null, { timeout });
    const tx = await handle.jsonValue();
    const start = await page.evaluate(() => window.__nm.snapshotStart);
    if (start == null || start < edit || tx.end < start) throw new Error('Geen begin van de bijbehorende herstelserialisatie gezien');
    phases.autosave = { ok: true, ms: tx.end - start, editToCommitMs: tx.end - edit, idbTransactionMs: tx.end - tx.start,
      ifcChars: tx.bytes, longestTaskMs: await longest(start, tx.end) };
  });
}
