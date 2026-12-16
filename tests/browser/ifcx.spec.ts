import { readFile } from 'node:fs/promises';
import type { Download, Locator, Page } from '@playwright/test';
import { expect, test, waitForOps } from './fixtures/ops';

const KERN = 'tests/fixtures/ifcx/eigen/verbouwing-eengezinswoning-kern.ifcx';
const GEVEL = 'tests/fixtures/ifcx/extern/gevel.ifcx';

const withoutFsa = test.extend({
  page: async ({ page }, use) => {
    await page.addInitScript(() => {
      for (const name of ['showOpenFilePicker', 'showSaveFilePicker']) {
        delete (window as unknown as Record<string, unknown>)[name];
        delete (Window.prototype as unknown as Record<string, unknown>)[name];
      }
    });
    await use(page);
  },
});

interface SiteFile { id: string; name: string; versions: string[] }
interface SiteSave { id: string | null; name: string; baseVersion: string | null; text: string }

const siteTest = test.extend<{ siteSeed: SiteFile[] }>({
  siteSeed: [[], { option: true }],
  page: async ({ page, siteSeed }, use) => {
    await page.addInitScript((seed: SiteFile[]) => {
      const files = seed.map(f => ({ ...f, versions: [...f.versions] }));
      const saves: SiteSave[] = [];
      const lists: (string[] | null)[] = [];
      Object.assign(window, { __siteSaves: saves, __siteLists: lists });
      const info = (f: SiteFile) => ({ id: f.id, name: f.name, version: String(f.versions.length) });
      const find = (id: string) => {
        const f = files.find(x => x.id === id);
        if (!f) throw Object.assign(new Error(`Bestand ${id} bestaat niet.`), { code: 'not-found' });
        return f;
      };
      (window as unknown as { openaecHost: unknown }).openaecHost = { storage: {
        async list(query?: { extensions?: string[] }) {
          lists.push(query?.extensions ?? null);
          return files.map(info);
        },
        async open(id: string) {
          const f = find(id);
          return { file: info(f), data: new Blob([f.versions.at(-1)!]) };
        },
        async save(request: { id?: string; name: string; data: Blob; baseVersion?: string }) {
          const text = await request.data.text();
          saves.push({ id: request.id ?? null, name: request.name, baseVersion: request.baseVersion ?? null, text });
          if (request.id === undefined) {
            const created = { id: `nieuw-${files.length}`, name: request.name, versions: [text] };
            files.push(created);
            return info(created);
          }
          const f = find(request.id);
          f.versions.push(text);
          return info(f);
        },
        async versions(id: string) {
          return find(id).versions.map((_, i) => ({ version: String(i + 1), author: 'Test' })).reverse();
        },
      } };
    }, siteSeed);
    await use(page);
  },
});

function errorKeys(page: Page): Promise<string[]> {
  return page.evaluate(() => window.__OPS__!.store.getState().ui.notifications
    .filter(n => n.severity === 'error').map(n => n.messageKey));
}

async function openViaChooser(page: Page, name: string, buffer: Buffer): Promise<void> {
  await page.locator('[data-ops-ribbon-tab="start"]').click();
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await chooser).setFiles({ name, mimeType: 'application/json', buffer });
}

function activeDocument(page: Page) {
  return page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    return {
      id: s.activeDocumentId, fileFormat: s.fileFormat, filePath: s.filePath, projectName: s.project.name,
      isDirty: s.isDirty, scheduleStale: s.scheduleStale, taskNames: s.tasks.map(t => t.name),
      modelSource: s.ifcxReferences?.modelSource?.fileName ?? null,
    };
  });
}

async function editFirstLeafDuration(page: Page): Promise<{ id: string; duration: number }> {
  const task = await page.evaluate(() => {
    const state = window.__OPS__!.store.getState();
    const leaf = state.tasks.find(t => !t.childIds.length && !t.isMilestone)!;
    state.selectTask(leaf.id);
    state.setUI({ showPropertiesPanel: true, rightPanelCollapsed: false });
    return { id: leaf.id, duration: leaf.time.scheduleDuration };
  });
  const duration = page.locator('[data-ops-task-duration] [data-ops-duration-value]').first();
  await expect(duration).toBeVisible();
  await duration.fill(String(task.duration + 1));
  await duration.press('Enter');
  await expect.poll(() => durationOf(page, task.id)).toBe(task.duration + 1);
  return task;
}

function durationOf(page: Page, id: string): Promise<number | undefined> {
  return page.evaluate(taskId => window.__OPS__!.store.getState().tasks.find(t => t.id === taskId)?.time.scheduleDuration, id);
}

async function ifcxDownload(download: Promise<Download>, name: string | RegExp): Promise<Buffer> {
  const file = await download;
  if (typeof name === 'string') expect(file.suggestedFilename()).toBe(name);
  else expect(file.suggestedFilename()).toMatch(name);
  const bytes = await readFile((await file.path())!);
  expect((JSON.parse(bytes.toString('utf8')) as { header: { ifcxVersion: string } }).header.ifcxVersion).toBe('ifcx_alpha');
  return bytes;
}

function taskNameCell(page: Page, taskId: string): Locator {
  return page.locator(
    `[data-task-grid-surface-id="full-task-grid"] [data-grid-data-row="true"][data-grid-row-key="${taskId}"]`
      + ' [data-grid-data-cell="true"][data-grid-column-id="task.name"]',
  );
}

async function renameInGrid(page: Page, taskId: string, name: string): Promise<void> {
  const cell = taskNameCell(page, taskId);
  await cell.click();
  await expect(cell).toBeFocused();
  await page.keyboard.press('Enter');
  const input = cell.locator('input');
  await expect(input).toBeFocused();
  await input.fill(name);
  await page.keyboard.press('Enter');
  await expect(cell).toHaveText(name);
}

function recoverySnapshotHas(page: Page, needle: string): Promise<boolean> {
  return page.evaluate(name => new Promise<boolean>((resolve) => {
    const request = indexedDB.open('ops-recovery');
    request.onerror = () => resolve(false);
    request.onsuccess = () => {
      const db = request.result;
      if (![...db.objectStoreNames].includes('records')) { db.close(); resolve(false); return; }
      const all = db.transaction('records', 'readonly').objectStore('records').getAll();
      all.onsuccess = () => {
        db.close();
        resolve((all.result as Array<{ kind: string; ifc?: string }>)
          .some(r => r.kind === 'doc' && typeof r.ifc === 'string' && r.ifc.includes(name)));
      };
      all.onerror = () => { db.close(); resolve(false); };
    };
  }), needle);
}

withoutFsa('IFCX in de browser: eigen planning bewerken, F5, Ctrl+S, heropenen en Opslaan als; een model met de planning ernaast',
  async ({ page, ops: _ops }) => {
    test.setTimeout(120_000);
    await openViaChooser(page, 'verbouwing.ifcx', await readFile(KERN));
    await expect.poll(() => activeDocument(page).then(d => d.fileFormat)).toBe('ifcx');
    expect((await activeDocument(page)).filePath).toBe('verbouwing.ifcx');
    expect(await errorKeys(page)).toEqual([]);

    const task = await editFirstLeafDuration(page);
    await page.keyboard.press('F5');
    await expect.poll(() => activeDocument(page).then(d => d.scheduleStale)).toBe(false);

    const saved = page.waitForEvent('download');
    await page.keyboard.press('Control+s');
    const savedBytes = await ifcxDownload(saved, /\.ifcx$/);
    await expect.poll(() => activeDocument(page).then(d => d.isDirty)).toBe(false);
    expect(await errorKeys(page)).toEqual([]);

    const firstTab = (await activeDocument(page)).id;
    await openViaChooser(page, 'verbouwing.ifcx', savedBytes);
    await expect.poll(() => activeDocument(page).then(d => d.id)).not.toBe(firstTab);
    expect((await activeDocument(page)).fileFormat).toBe('ifcx');
    expect(await durationOf(page, task.id), 'de bewerkte duur staat er na heropenen').toBe(task.duration + 1);

    await page.locator('.ribbon-tab--file').click();
    const savedAs = page.waitForEvent('download');
    await page.locator('.backstage-nav-item').filter({ hasText: /^(Save As|Opslaan als)$/ }).click();
    const savedAsBytes = await ifcxDownload(savedAs, /\.ifcx$/);
    const reread = await page.evaluate(async ({ bytes, id }) => {
      const kernPath = '/src/services/ifc/ifcx/index.ts';
      const { readIfcx } = await import(/* @vite-ignore */ kernPath);
      const read = readIfcx(new Uint8Array(bytes)) as { tasks: { id: string; time: { scheduleDuration: number } }[] };
      return read.tasks.find(t => t.id === id)?.time.scheduleDuration;
    }, { bytes: Array.from(savedAsBytes), id: task.id });
    expect(reread).toBe(task.duration + 1);
    expect(await errorKeys(page)).toEqual([]);

    await openViaChooser(page, 'gevel.ifcx', await readFile(GEVEL));
    await expect.poll(() => activeDocument(page).then(d => d.projectName)).toMatch(/^gevel - (planning|schedule)$/);
    const plan = await activeDocument(page);
    expect(plan).toMatchObject({ fileFormat: 'ifcx', filePath: null, taskNames: [] });
    expect(await page.evaluate(() => window.__OPS__!.store.getState().ui.notifications.some(n => n.messageKey === 'ifcx.model.opened'))).toBe(true);
    await page.evaluate(() => { window.__OPS__!.store.getState().addTask({ name: 'Gevel plaatsen' }); });
    const planSaved = page.waitForEvent('download');
    await page.keyboard.press('Control+s');
    const planBytes = await ifcxDownload(planSaved, /^gevel - .+\.ifcx$/);
    expect(await errorKeys(page)).toEqual([]);

    await openViaChooser(page, 'gevel - planning.ifcx', planBytes);
    await expect.poll(() => activeDocument(page).then(d => d.id)).not.toBe(plan.id);
    await expect.poll(() => activeDocument(page).then(d => d.taskNames)).toEqual(['Gevel plaatsen']);
    expect(await activeDocument(page)).toMatchObject({ fileFormat: 'ifcx', modelSource: 'gevel.ifcx' });
    expect(await errorKeys(page)).toEqual([]);
  });

test('IFCX en AutoSave: het eigen bestand volgt de bewerking, en na een crash biedt de app de IFCX-planning weer aan',
  async ({ page, ops: _ops }) => {
    test.setTimeout(120_000);
    const text = await readFile(KERN, 'utf8');
    await page.evaluate(async (fixture) => {
      const root = await navigator.storage.getDirectory();
      const handle = await root.getFileHandle('autosave.ifcx', { create: true });
      const writer = await handle.createWritable();
      await writer.write(fixture);
      await writer.close();
      await window.__OPS__!.store.getState().openOpenedFile({
        name: 'autosave.ifcx', content: '', bytes: new TextEncoder().encode(fixture), ref: { kind: 'handle', handle },
      });
    }, text);
    await expect.poll(() => activeDocument(page).then(d => d.fileFormat)).toBe('ifcx');

    const taskId = await page.evaluate(() => window.__OPS__!.store.getState().tasks.find(t => !t.childIds.length)!.id);
    await page.getByRole('button', { name: /^(Table|Tabel)$/ }).click();
    await expect(page.locator('[data-task-grid-surface-id="full-task-grid"] [role="grid"]')).toBeVisible();

    const toggle = page.locator('[data-ops-autosave]');
    await expect(toggle).toBeEnabled();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await renameInGrid(page, taskId, 'Sloopwerk automatisch');
    const fileName = () => page.evaluate(async (id) => {
      const root = await navigator.storage.getDirectory();
      const file = await (await root.getFileHandle('autosave.ifcx')).getFile();
      const kernPath = '/src/services/ifc/ifcx/index.ts';
      const { readIfcx } = await import(/* @vite-ignore */ kernPath);
      return (readIfcx(new Uint8Array(await file.arrayBuffer())) as { tasks: { id: string; name: string }[] })
        .tasks.find(t => t.id === id)?.name ?? null;
    }, taskId);
    await expect.poll(() => activeDocument(page).then(d => d.isDirty), { timeout: 45_000, intervals: [1_000] }).toBe(false);
    expect(await fileName()).toBe('Sloopwerk automatisch');
    expect(await errorKeys(page)).toEqual([]);

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await renameInGrid(page, taskId, 'Sloopwerk in kopie');
    const copy = page.waitForEvent('download');
    await page.keyboard.press('Control+Shift+s');
    expect((await ifcxDownload(copy, /\.ifcx$/)).toString('utf8')).toContain('Sloopwerk in kopie');
    expect(await fileName()).toBe('Sloopwerk automatisch');
    expect((await activeDocument(page)).isDirty).toBe(true);
    await page.keyboard.press('Control+s');
    await expect.poll(() => activeDocument(page).then(d => d.isDirty)).toBe(false);
    expect(await fileName()).toBe('Sloopwerk in kopie');
    await renameInGrid(page, taskId, 'Sloopwerk na crash');
    await expect.poll(() => recoverySnapshotHas(page, 'Sloopwerk na crash'), { timeout: 45_000, intervals: [1_000] }).toBe(true);

    await page.evaluate(() => localStorage.setItem('ops-welcomeSeen', 'true'));
    page.on('dialog', d => { void d.accept(); });
    await page.reload();
    await waitForOps(page);
    const recovery = page.locator('[data-ops-recovery-dialog]');
    await expect(recovery).toBeVisible({ timeout: 15_000 });
    await recovery.getByRole('button', { name: /^(Restore|Herstellen)$/ }).click();
    await expect(recovery).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().getOpenDocumentPayloads()
      .some(({ payload }) => payload.fileFormat === 'ifcx' && payload.tasks.some(t => t.name === 'Sloopwerk na crash')))).toBe(true);
    await page.keyboard.press('Control+s');
    await expect.poll(() => activeDocument(page).then(d => d.isDirty)).toBe(false);
    expect(await fileName()).toBe('Sloopwerk na crash');
    expect(await errorKeys(page)).toEqual([]);
  });

siteTest.use({ siteSeed: [{ id: 'p1', name: 'Planning.ifcx', versions: [] }] });

siteTest('IFCX op de site: openen, Ctrl+S als nieuwe versie en Opslaan als met een eigen IFCX-naam', async ({ page, ops: _ops }) => {
  test.setTimeout(90_000);
  const seed = await readFile(KERN, 'utf8');
  await page.evaluate(async (text) => {
    const host = (window as unknown as { openaecHost: { storage: { save: (r: object) => Promise<unknown> } } }).openaecHost;
    await host.storage.save({ id: 'p1', name: 'Planning.ifcx', data: new Blob([text]) });
    (window as unknown as { __siteSaves: unknown[] }).__siteSaves.length = 0;
  }, seed);
  const siteSaves = () => page.evaluate(() => (window as unknown as { __siteSaves: SiteSave[] }).__siteSaves);

  await page.keyboard.press('Control+o');
  const openDialog = page.locator('[data-ops-site-open-dialog]');
  await expect(openDialog).toBeVisible();
  await openDialog.locator('[data-ops-site-file="p1"] [data-ops-site-file-open]').click();
  await expect(openDialog).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().siteFileId)).toBe('p1');
  expect(await activeDocument(page)).toMatchObject({ fileFormat: 'ifcx', filePath: 'Planning.ifcx' });
  const lists = await page.evaluate(() => (window as unknown as { __siteLists: (string[] | null)[] }).__siteLists);
  expect(lists.length).toBeGreaterThan(0);
  expect(lists.every(extensions => extensions?.includes('ifcx'))).toBe(true);

  const task = await editFirstLeafDuration(page);
  await page.keyboard.press('Control+s');
  await expect.poll(() => siteSaves().then(s => s.length)).toBe(1);
  const [first] = await siteSaves();
  expect(first).toMatchObject({ id: 'p1', name: 'Planning.ifcx', baseVersion: '1' });
  expect((JSON.parse(first!.text) as { header: { ifcxVersion: string } }).header.ifcxVersion).toBe('ifcx_alpha');
  await expect.poll(() => activeDocument(page).then(d => d.isDirty)).toBe(false);

  await page.locator('.ribbon-tab--file').click();
  await page.locator('.backstage-nav-item').filter({ hasText: /^(Save As|Opslaan als)$/ }).click();
  const saveDialog = page.locator('[data-ops-site-save-dialog]');
  await expect(saveDialog).toBeVisible();
  const nameField = saveDialog.locator('[data-ops-site-save-name]');
  await expect(nameField).toBeFocused();
  await expect(nameField).toHaveValue('Planning.ifcx');
  await page.keyboard.type('Planning variant');
  await expect(nameField).toHaveValue('Planning variant.ifcx');
  await saveDialog.locator('[data-ops-site-save-confirm]').click();
  await expect(saveDialog).toHaveCount(0);
  await expect.poll(() => siteSaves().then(s => s.length)).toBe(2);
  const second = (await siteSaves())[1]!;
  expect(second).toMatchObject({ id: null, name: 'Planning variant.ifcx', baseVersion: null });
  expect((JSON.parse(second.text) as { header: { ifcxVersion: string } }).header.ifcxVersion).toBe('ifcx_alpha');
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().filePath)).toBe('Planning variant.ifcx');
  await expect.poll(() => activeDocument(page).then(d => d.isDirty)).toBe(false);
  const savedTab = await page.evaluate(() => window.__OPS__!.store.getState().activeDocumentId);
  await page.locator('.ops-tab-group').filter({ has: page.locator(`[data-ops-tab="${savedTab}"]`) }).locator('.ops-tab-close').click();
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().siteFileId)).not.toBe('nieuw-1');

  await page.keyboard.press('Control+o');
  await expect(openDialog).toBeVisible();
  await openDialog.locator('[data-ops-site-file="nieuw-1"] [data-ops-site-file-open]').click();
  await expect(openDialog).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().siteFileId)).toBe('nieuw-1');
  expect((await activeDocument(page)).fileFormat).toBe('ifcx');
  expect(await durationOf(page, task.id), 'de bewerkte duur staat er na heropenen van de site').toBe(task.duration + 1);
  expect(await errorKeys(page)).toEqual([]);
});
