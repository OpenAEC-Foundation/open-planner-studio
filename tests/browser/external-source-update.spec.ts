// Stap 1.5 (keuze 1 en het vangnet van keuze 6, Ethan 2026-11-03; `docs/relaties-tussen-projecten.md`):
// de balk bij een nieuwe versie van een bron, met echte klikken. De rekenregels (wat telt als wijziging,
// de gevolgen, Later en Accepteren in de store) staan in `tests/planning/check-external-source-update.ts`;
// hier de bedrading: openen geeft de balk, Bekijken opent het venster, Later haalt alles weg, een nieuwe
// versie geeft bij terugkeer naar het venster weer een balk, Accepteren zet de ankers en Ctrl+Z zet ze terug.
// Review #811: Enter op een knop doet wat die knop doet. Enter op het kruisje sluit alleen het venster, Enter
// op *Later* haalt de balk weg; geen van beide accepteert. Enter op *Accepteren* accepteert.
// Review #811 ronde 2: F5 terwijl het venster open staat ⇒ het voorstel volgt de nieuwe berekening.
//
// Stap 1.11 (keuze 7 en keuze 3 zonder cloud): de andere kant. In het bronproject *Installateur* zoekt de
// planner de afhankelijke projecten met een echte klik in het menu *Relatie*; het resultaat staat bij de
// taak, en Ctrl+S vraagt eerst als ankers te krap worden. De mapkiezer zelf (`showDirectoryPicker`) is een
// stub met *Aannemer.ifc* uit de fixtures; de regels staan in `tests/planning/check-dependent-projects.ts`.
//
// De fixtures zijn gewone IFC-bestanden van OPS: *Aannemer* heeft twee externe voorgangers naar
// `/projecten/Installateur.ifc` met ankers uit een oudere versie (`sourceVersion` 1 november 2026);
// *Installateur* heeft de auteur Anna de Vries. De dev-link `source=` laat de browser die bron uit de repo
// lezen, met de `Last-Modified` van de dev-server als versie (`docs/dev-link.md`).
import { readFileSync, utimesSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures/ops';

const DIR = 'tests/browser/fixtures/ifc/externe-bron';
const SOURCE_FILE = fileURLToPath(new URL('./fixtures/ifc/externe-bron/Installateur.ifc', import.meta.url));
const STRIP = '[data-ops-external-source-update]';
const DIALOG = '[data-ops-external-source-review-dialog]';

async function checkBrowserSourceReplacement(
  page: Page, dialog: Locator, checkUnchanged: () => Promise<void>, savedAnchor?: string,
) {
  await page.evaluate(async () => {
    const pick = window.showOpenFilePicker!;
    const [c] = await pick({ multiple: false });
    const root = await navigator.storage.getDirectory();
    const a = await root.getFileHandle('Bron-A.ifc', { create: true });
    const writable = await a.createWritable();
    await writable.write(await c.getFile());
    await writable.close();
    const b = await root.getFileHandle('Bron-B.ifc', { create: true });
    Object.defineProperty(b, 'getFile', {
      value: async () => { throw new DOMException('knownbug 993: bron B kan niet worden gelezen', 'NotAllowedError'); },
    });
    let calls = 0;
    window.showOpenFilePicker = async () => {
      calls++;
      if (calls === 1) return [a];
      if (calls === 2) throw new DOMException('Geannuleerd', 'AbortError');
      if (calls === 3) return [b];
      if (calls === 4) throw new DOMException('Geannuleerd', 'AbortError');
      window.showOpenFilePicker = pick;
      return [c];
    };
  });

  const choose = dialog.locator('[data-ops-external-source-choose]');
  const picked = dialog.locator('[data-ops-external-source-chosen]');
  const save = dialog.getByTestId('external-link-add');
  await choose.click();
  await expect(picked).toHaveText('Bron-A.ifc');
  await expect(save).toBeEnabled();

  await choose.click();
  await expect(choose).toBeEnabled();
  await expect(picked).toHaveText('Bron-A.ifc');
  await expect(save).toBeEnabled();
  await expect(dialog.getByRole('alert')).toHaveCount(0);

  const fallback = await page.evaluateHandle(() => {
    const originalClick = HTMLInputElement.prototype.click;
    let used = false;
    HTMLInputElement.prototype.click = function () {
      if (this.type !== 'file') return originalClick.call(this);
      used = true;
      this.dispatchEvent(new Event('cancel'));
    };
    return () => {
      HTMLInputElement.prototype.click = originalClick;
      return used;
    };
  });
  await choose.click();
  await expect(choose).toBeEnabled();
  expect(await fallback.evaluate(restore => restore())).toBe(false);
  await fallback.dispose();
  await expect(dialog.getByText('This file cannot be read.', { exact: true })).toBeVisible();
  await expect(picked).toHaveCount(0);
  await expect(dialog.getByLabel('Source task')).toHaveCount(0);
  await expect(dialog.getByText(/^Anchor date:/)).toHaveCount(0);
  await expect(save).toBeDisabled();
  await choose.blur();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await checkUnchanged();

  await choose.click();
  await expect(choose).toBeEnabled();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(picked).toHaveCount(0);
  await expect(dialog.getByLabel('Source task')).toHaveCount(0);
  await expect(dialog.getByText(/^Anchor date:/)).toHaveCount(0);
  await expect(save).toBeDisabled();
  await checkUnchanged();
  if (savedAnchor !== undefined) {
    await dialog.getByRole('button', { name: /Manual/ }).click();
    const anchor = dialog.getByLabel('Anchor date');
    const format = await anchor.getAttribute('type');
    await expect(anchor).toHaveValue(savedAnchor.slice(0, format === 'date' ? 10 : 16));
    await dialog.getByRole('button', { name: 'Source file', exact: true }).click();
    await expect(dialog.getByText(/^Anchor date:/)).toHaveCount(0);
  }

  await choose.click();
  await expect(picked).toHaveText('Installateur.ifc');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(save).toBeEnabled();
}

test('nieuwe versie van een bron: balk, Bekijken, Enter op het kruisje en op Later, opnieuw bij een volgende versie, Accepteren en undo', async ({ page, ops: _ops }) => {
  test.setTimeout(120_000);
  // Het bronbestand krijgt een verse wijzigingstijd, ook als de checkout ouder is.
  const now = new Date();
  utimesSync(SOURCE_FILE, now, now);
  await page.goto(`/?open=${DIR}/Aannemer.ifc&source=${DIR}/Installateur.ifc`);
  await expect.poll(() => page.evaluate(() => window.__OPS__?.store.getState().cpmResult?.projectEnd ?? ''), { timeout: 30_000 }).not.toBe('');
  await page.evaluate(() => window.__OPS__!.store.getState().setUI({ showWelcomeDialog: false, showTourOverlay: false }));
  const anchors = () => page.evaluate(() => window.__OPS__!.store.getState().tasks
    .flatMap(task => (task.externalLinks ?? []).map(link => `${task.name}: ${link.anchorDate}`)));
  const oldAnchors = ['Afbouw: 2027-03-19T16:00', 'Terreinafwerking: 2027-03-03T16:00'];

  // Openen ⇒ de balk, met de auteur en twee koppelingen; het plan verandert niet vanzelf.
  const strip = page.locator(STRIP);
  await expect(strip).toHaveCount(1, { timeout: 15_000 });
  await expect(strip).toContainText('Installateur.ifc');
  await expect(strip).toContainText('Anna de Vries');
  expect(await anchors()).toEqual(oldAnchors);
  expect(await page.evaluate(() => window.__OPS__!.store.getState().isDirty)).toBe(false);

  // Bekijken ⇒ het venster met beide koppelingen en de gevolgen.
  await page.locator('[data-ops-external-source-review]').click();
  const dialog = page.locator(DIALOG);
  await expect(dialog.locator('[data-ops-external-source-review-links] tbody tr')).toHaveCount(2);
  await expect(dialog.locator('[data-ops-external-source-review-effects] div')).toHaveCount(2);

  const appliedSteps = () => page.evaluate(() => window.__OPS__!.store.getState().historyEvents.filter(e => e.state === 'applied').length);
  const stepsBeforeKeys = await appliedSteps();

  // Enter op het kruisje ⇒ alleen het venster dicht; de balk blijft, het plan ongewijzigd.
  await dialog.getByRole('button', { name: 'Close', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(strip).toHaveCount(1);
  expect(await anchors()).toEqual(oldAnchors);
  expect(await appliedSteps()).toBe(stepsBeforeKeys);

  // Enter op Later in het venster ⇒ venster en balk weg, plan ongewijzigd, geen stap in de geschiedenis.
  await page.locator('[data-ops-external-source-review]').click();
  await expect(dialog.locator('[data-ops-external-source-review-links] tbody tr')).toHaveCount(2);
  await dialog.locator('[data-ops-external-source-review-later]').focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(strip).toHaveCount(0);
  expect(await anchors()).toEqual(oldAnchors);
  expect(await appliedSteps()).toBe(stepsBeforeKeys);

  // Terug naar het venster met dezelfde versie ⇒ geen balk.
  await page.waitForTimeout(2_100);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(1_000);
  await expect(strip).toHaveCount(0);

  // Een volgende versie van de bron ⇒ bij terugkeer naar het venster weer de balk.
  const later = new Date(now.getTime() + 60_000);
  utimesSync(SOURCE_FILE, later, later);
  // Een focus binnen 2 s na de vorige controle telt niet (focus en zichtbaarheid vallen vaak samen).
  await page.waitForTimeout(2_100);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(strip).toHaveCount(1, { timeout: 15_000 });

  // F5 terwijl het venster open staat ⇒ het voorstel volgt de nieuwe berekening. Opzet (fixture): de bladtaak die
  // het laatst eindigt, duurt twee keer zo lang, zonder herberekening; het venster vergelijkt dan eerst met de
  // oude berekening.
  await page.evaluate(() => {
    const S = window.__OPS__!.store.getState();
    const last = S.tasks.filter(t => t.childIds.length === 0)
      .reduce((a, b) => ((b.time.earlyFinish ?? '') > (a.time.earlyFinish ?? '') ? b : a));
    S.updateTask(last.id, { time: { ...last.time, scheduleDuration: last.time.scheduleDuration * 2 } });
  });
  expect(await page.evaluate(() => window.__OPS__!.store.getState().scheduleStale)).toBe(true);
  const effectsText = () => dialog.locator('[data-ops-external-source-review-effects]').innerText();
  await page.locator('[data-ops-external-source-review]').click();
  await expect(dialog.locator('[data-ops-external-source-review-links] tbody tr')).toHaveCount(2);
  const staleEffects = await effectsText();
  await page.keyboard.press('F5');
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().scheduleStale)).toBe(false);
  await expect.poll(effectsText).not.toBe(staleEffects);
  const recalculatedEffects = await effectsText();
  // Hetzelfde als een venster dat na de berekening opengaat.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.locator('[data-ops-external-source-review]').click();
  await expect(dialog.locator('[data-ops-external-source-review-links] tbody tr')).toHaveCount(2);
  await expect.poll(effectsText).toBe(recalculatedEffects);

  // Enter op Accepteren ⇒ de nieuwe ankers, één undo-stap, balk en venster weg.
  const steps = await appliedSteps();
  await dialog.locator('[data-ops-external-source-review-accept]').focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(strip).toHaveCount(0);
  expect(await anchors()).toEqual(['Afbouw: 2027-03-23T16:00', 'Terreinafwerking: 2027-03-05T16:00']);
  expect(await appliedSteps()).toBe(steps + 1);

  // Ctrl+Z ⇒ de oude ankers terug.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(anchors).toEqual(oldAnchors);
});

// Stap 1.8 (voorstel 5, keuze 4 en keuze 6): *Bronbestand kiezen…* in de browser zonder host. Een eigen blok:
// de beginstand is een koppeling die in de browser gekozen is, zonder pad, met een onthouden handvat; het
// blok hierboven werkt met een bron mét pad. `showOpenFilePicker` is vervangen door een stub die een echt
// handvat uit het private bestandssysteem van de browser (OPFS) geeft, met de inhoud van de fixture; zo kan
// OPS het handvat echt in IndexedDB bewaren. De klikken blijven echte klikken. De terugval met `<input>`
// loopt via het `filechooser`-event van Playwright.
test('bronbestand kiezen in de browser: koppelen zonder pad, balk bij een nieuwe versie, vernieuwen met toestemming en opnieuw kiezen', async ({ page, ops }) => {
  test.setTimeout(120_000);
  ops.acceptError(/chooseExternalSourceFile:.*knownbug 993/);
  await page.goto(`/?open=${DIR}/Aannemer.ifc`);
  await expect.poll(() => page.evaluate(() => window.__OPS__?.store.getState().cpmResult?.projectEnd ?? ''), { timeout: 30_000 }).not.toBe('');
  await page.evaluate(() => window.__OPS__!.store.getState().setUI({ showWelcomeDialog: false, showTourOverlay: false }));

  // De bron in OPFS, en de kiezer die dat handvat geeft. `lastModified` is de versie.
  const sourceText = await (await page.request.get(`/${DIR}/Installateur.ifc`)).text();
  const lastModified = await page.evaluate(async (text) => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle('Installateur.ifc', { create: true });
    const writable = await handle.createWritable();
    await writable.write(text);
    await writable.close();
    // De headless shell meldt de kiezer via `featurePolicy` als geblokkeerd; zoals in `ifc-schema.spec.ts`.
    Object.defineProperty(document, 'featurePolicy', { configurable: true, value: undefined });
    Object.defineProperty(window, 'showOpenFilePicker', { configurable: true, writable: true, value: async () => [handle] });
    return (await handle.getFile()).lastModified;
  }, sourceText);

  // De eigen taak zonder externe relatie: Ruwbouw (de eerste bladtaak zonder koppeling).
  const ownTaskId = await page.evaluate(() => {
    const S = window.__OPS__!.store.getState();
    const task = S.tasks.find(t => t.childIds.length === 0 && !(t.externalLinks?.length))!;
    S.selectTask(task.id);
    return task.id;
  });
  const linkOf = () => page.evaluate((id) => window.__OPS__!.store.getState().tasks.find(t => t.id === id)!.externalLinks?.[0] ?? null, ownTaskId);

  // Koppelen: Link ▾ → Add external relation… → Source file → Choose source file… → Add link.
  await page.getByRole('button', { name: 'Link', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Add external relation…' }).click();
  const linkDialog = page.getByTestId('external-link-dialog');
  await linkDialog.getByRole('button', { name: 'Source file', exact: true }).click();
  await checkBrowserSourceReplacement(page, linkDialog, async () => {
    expect(await linkOf()).toBeNull();
  });
  const sourceTask = linkDialog.getByLabel('Source task');
  await sourceTask.selectOption({ index: 1 });
  const selectedSourceTask = await sourceTask.inputValue();
  await linkDialog.getByRole('button', { name: /Manual/ }).click();
  await linkDialog.getByRole('button', { name: 'Source file', exact: true }).click();
  await expect.soft(sourceTask).toHaveValue(selectedSourceTask, { timeout: 1_000 });
  await expect.soft(linkDialog.getByTestId('external-link-add')).toBeEnabled({ timeout: 1_000 });
  await sourceTask.selectOption(selectedSourceTask);
  await linkDialog.getByTestId('external-link-add').click();
  await expect(linkDialog).toHaveCount(0);
  const created = (await linkOf())!;
  expect(created.sourceRef.filePath).toBeUndefined();
  expect(created.sourceRef.projectName).toBe('Installateur');
  expect(created.sourceVersion).toBe(new Date(lastModified).toISOString());
  expect(typeof created.anchorReadAt).toBe('string');
  const freshAnchor = created.anchorDate;
  // Het handvat staat in IndexedDB onder het project-id van de bron.
  await expect.poll(() => page.evaluate(() => new Promise<string[]>((resolve) => {
    const req = indexedDB.open('ops-external-sources', 1);
    req.onsuccess = () => {
      const all = req.result.transaction('handles', 'readonly').objectStore('handles').getAllKeys();
      all.onsuccess = () => resolve(all.result.map(String));
      all.onerror = () => resolve([]);
    };
    req.onerror = () => resolve([]);
  }))).toEqual([created.sourceRef.projectId]);

  // Opzet (fixture): het anker komt uit een oudere versie. Bij terugkeer naar het venster ⇒ de balk.
  const makeOld = () => page.evaluate((id) => {
    const S = window.__OPS__!.store.getState();
    const task = S.tasks.find(t => t.id === id)!;
    const link = task.externalLinks![0];
    S.updateTask(id, { externalLinks: [{ ...link, anchorDate: '2027-01-04T07:00', sourceVersion: '2026-01-01T00:00:00.000Z' }] });
  }, ownTaskId);
  const focusWindow = async () => {
    await page.waitForTimeout(2_100);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  };
  await makeOld();
  await focusWindow();
  const strip = page.locator(`[data-ops-external-source-update="project:${created.sourceRef.projectId}"]`);
  await expect(strip).toHaveCount(1, { timeout: 15_000 });
  await expect(strip).toContainText('Installateur.ifc');
  // De koppelingen met pad (uit de fixture) leest de browser niet: alleen deze balk.
  await expect(page.locator(STRIP)).toHaveCount(1);

  // Bekijken → Accepteren ⇒ het anker uit de bron, alleen voor de koppeling zonder pad.
  await strip.locator('[data-ops-external-source-review]').click();
  const dialog = page.locator(DIALOG);
  await expect(dialog.locator('[data-ops-external-source-review-links] tbody tr')).toHaveCount(1);
  await dialog.locator('[data-ops-external-source-review-accept]').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(STRIP)).toHaveCount(0);
  expect((await linkOf())!.anchorDate).toBe(freshAnchor);
  expect((await linkOf())!.sourceRef.filePath).toBeUndefined();

  // Toestemming `prompt`: het vangnet vraagt niets en toont geen balk.
  await page.evaluate(() => {
    const w = window as unknown as { __permissionRequests: number; __allowRefresh: boolean };
    w.__permissionRequests = 0;
    w.__allowRefresh = false;
    const proto = FileSystemHandle.prototype as unknown as {
      queryPermission: () => Promise<PermissionState>;
      requestPermission: () => Promise<PermissionState>;
    };
    proto.queryPermission = async () => 'prompt';
    proto.requestPermission = async () => { w.__permissionRequests++; return w.__allowRefresh ? 'granted' : 'denied'; };
  });
  const permissionRequests = () => page.evaluate(() => (window as unknown as { __permissionRequests: number }).__permissionRequests);
  await makeOld();
  await focusWindow();
  await page.waitForTimeout(1_500);
  await expect(page.locator(STRIP)).toHaveCount(0);
  expect(await permissionRequests()).toBe(0);

  const pathAnchors = () => page.evaluate(() => window.__OPS__!.store.getState().tasks
    .flatMap(task => task.externalLinks ?? []).filter(link => !!link.sourceRef.filePath)
    .map(link => ({ id: link.id, path: link.sourceRef.filePath, anchor: link.anchorDate, version: link.sourceVersion })));
  const beforePathAnchors = await pathAnchors();
  expect(beforePathAnchors.length).toBeGreaterThan(0);
  const relationColumn = created.direction === 'successor' ? 'relation.successors' : 'relation.predecessors';
  await page.evaluate(columnId => {
    const s = window.__OPS__!.store.getState();
    const columns = s.taskGridSurfaces['full-task-grid'].columns;
    if (!columns.some(column => column.id === columnId)) {
      s.setTaskGridColumns('full-task-grid', [
        ...columns, { id: columnId, width: 160, pinned: false } as unknown as (typeof columns)[number],
      ]);
    }
  }, relationColumn);
  await page.getByRole('button', { name: /^(Table|Tabel)$/ }).click();
  const relation = page.locator(`[data-task-grid-surface-id="full-task-grid"] [data-grid-row-key="${ownTaskId}"]`)
    .locator(`[data-grid-column-id="${relationColumn}"] .task-grid-relation-chip`);
  const setSiteSource = (siteFileId: string | undefined) => page.evaluate(({ id, siteFileId }) => {
    const store = window.__OPS__!.store.getState();
    const link = store.tasks.find(task => task.id === id)!.externalLinks![0];
    store.updateTask(id, { externalLinks: [{ ...link, sourceRef: { ...link.sourceRef, siteFileId } }] });
  }, { id: ownTaskId, siteFileId });
  await setSiteSource('linked-site-file');
  expect((await linkOf())!.sourceRef.siteFileId).toBe('linked-site-file');
  await relation.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Edit external relationship…', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Refresh source', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await setSiteSource(undefined);
  expect((await linkOf())!.sourceRef.siteFileId).toBeUndefined();

  const peers = await page.evaluate(id => {
    const s = window.__OPS__!.store.getState();
    const link = s.tasks.find(task => task.id === id)!.externalLinks![0];
    const peer = s.tasks.find(task => task.id !== id && task.childIds.length === 0)!;
    const original = peer.externalLinks ?? [];
    s.updateTask(peer.id, { externalLinks: [...original,
      { ...link, id: 'cell-refresh-same-project' },
      { ...link, id: 'cell-refresh-other-project', sourceRef: { ...link.sourceRef, projectId: 'cell-refresh-unread' } },
    ] });
    return { id: peer.id, original };
  }, ownTaskId);
  const peerAnchors = () => page.evaluate(id => window.__OPS__!.store.getState().tasks.find(task => task.id === id)!
    .externalLinks!.filter(link => link.id.startsWith('cell-refresh-')).map(link => link.anchorDate), peers.id);
  const linkMenuButton = page.getByRole('button', { name: 'Link', exact: true });
  const status = page.locator('.ribbon-relation-menu-status');
  const chooseFromRibbon = page.locator('[data-ops-external-sources-choose]');
  await linkMenuButton.click();
  await page.getByRole('menuitem', { name: 'Refresh all external relations' }).click();
  await expect(status).toContainText('3 sources not read.');
  await expect(chooseFromRibbon).toBeVisible();
  expect(await permissionRequests()).toBe(1);
  await page.keyboard.press('Escape');
  expect(await peerAnchors()).toEqual(['2027-01-04T07:00', '2027-01-04T07:00']);

  const refreshError = page.getByRole('alert').filter({ hasText: 'The source could not be read. The schedule stays as it is.' });
  const refreshFromMenu = async () => {
    await relation.click({ button: 'right' });
    const refreshSource = page.getByRole('menuitem', { name: 'Refresh source', exact: true });
    await expect(refreshSource).toBeVisible();
    await refreshSource.click();
  };
  const appliedSteps = () => page.evaluate(() => window.__OPS__!.store.getState().historyEvents
    .filter(event => event.state === 'applied').length);
  const stepsBeforeRefresh = await appliedSteps();
  await refreshFromMenu();
  await expect.poll(permissionRequests).toBe(2);
  await expect(refreshError).toBeVisible();
  expect(await appliedSteps()).toBe(stepsBeforeRefresh);
  expect((await linkOf())!.anchorDate).toBe('2027-01-04T07:00');
  await page.evaluate(() => { (window as unknown as { __allowRefresh: boolean }).__allowRefresh = true; });
  await refreshFromMenu();
  await expect.poll(permissionRequests).toBe(3);
  await expect.poll(async () => (await linkOf())?.anchorDate).toBe(freshAnchor);
  await expect(refreshError).toHaveCount(0);
  expect(await peerAnchors()).toEqual([freshAnchor, '2027-01-04T07:00']);
  await linkMenuButton.click();
  await expect(status.getByText('Last ribbon refresh', { exact: true })).toBeVisible();
  await expect(status.getByText('0 anchor(s) refreshed, 0 outdated', { exact: true })).toBeVisible();
  await expect(status.getByText('2 sources not read.', { exact: true })).toBeVisible();
  await expect(chooseFromRibbon).toBeVisible();
  const viewport = page.viewportSize()!;
  const chooserBeforeResize = (await chooseFromRibbon.boundingBox())!;
  const shortRibbonHeight = Math.floor(chooserBeforeResize.y + chooserBeforeResize.height / 2);
  await page.setViewportSize({ width: viewport.width, height: shortRibbonHeight });
  await chooseFromRibbon.scrollIntoViewIfNeeded();
  await expect(chooseFromRibbon).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await page.setViewportSize(viewport);
  await relation.click({ button: 'right' });
  const deleteRelation = page.getByRole('menuitem', { name: 'Delete relationship', exact: true });
  const deleteBeforeResize = (await deleteRelation.boundingBox())!;
  const shortHeight = Math.floor(deleteBeforeResize.y + deleteBeforeResize.height / 2);
  await page.setViewportSize({ width: viewport.width, height: shortHeight });
  await expect(deleteRelation).toBeInViewport({ ratio: 1 });
  const menuBounds = (await page.locator('.task-grid-relation-context').boundingBox())!;
  const deleteBounds = (await deleteRelation.boundingBox())!;
  const deleteBottomFromMenuTop = deleteBounds.y + deleteBounds.height - menuBounds.y;
  await page.keyboard.press('Escape');
  await expect(deleteRelation).toHaveCount(0);
  const target = await relation.evaluate(chip => {
    const rect = chip.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    return { x, y, hitsChip: chip.contains(document.elementFromPoint(x, y)) };
  });
  expect(target.hitsChip).toBe(true);
  expect(target.y + deleteBottomFromMenuTop).toBeGreaterThan(shortHeight);
  await page.mouse.click(target.x, target.y, { button: 'right' });
  await expect(deleteRelation).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await page.setViewportSize(viewport);
  expect(await pathAnchors()).toEqual(beforePathAnchors);
  expect(await appliedSteps()).toBe(stepsBeforeRefresh + 1);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await linkOf())?.anchorDate).toBe('2027-01-04T07:00');
  expect(await peerAnchors()).toEqual(['2027-01-04T07:00', '2027-01-04T07:00']);
  await page.evaluate(({ id, original }) => window.__OPS__!.store.getState().updateTask(id, { externalLinks: original }), peers);
  await page.getByRole('button', { name: /^(Home|Start)$/ }).click();
  await page.evaluate(() => { (window as unknown as { __permissionRequests: number }).__permissionRequests = 0; });

  // Alle externe relaties vernieuwen: de klik vraagt toestemming en leest de bron. De bron met pad leest de
  // browser niet; de uitslag zegt dat.
  await page.getByRole('button', { name: 'Link', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Refresh all external relations' }).click();
  await expect(status).toContainText('1 source not read.');
  expect(await permissionRequests()).toBe(1);
  expect((await linkOf())!.anchorDate).toBe(freshAnchor);
  // Een bron met handvat kiest de planner niet opnieuw.
  await expect(page.locator('[data-ops-external-sources-choose]')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Een andere browser (geen kiezer, geen handvat): de bron is niet gelezen, de planner kiest het bestand opnieuw.
  const forgetSources = () => page.evaluate(async () => {
    await new Promise<void>((resolve) => {
      const req = indexedDB.open('ops-external-sources', 1);
      req.onsuccess = () => {
        const tx = req.result.transaction('handles', 'readwrite');
        tx.objectStore('handles').clear();
        tx.oncomplete = () => resolve();
      };
    });
  });
  await page.evaluate(() => { delete (window as unknown as { showOpenFilePicker?: unknown }).showOpenFilePicker; });
  expect(await page.evaluate(() => 'showOpenFilePicker' in window)).toBe(false);
  await forgetSources();
  await makeOld();
  const secondProjectId = 'test-knownbug-991-project-b';
  expect(sourceText.split(created.sourceRef.projectId)).toHaveLength(2);
  const secondSourceText = sourceText.replace(created.sourceRef.projectId, secondProjectId);
  const secondOldAnchor = '2027-01-08T16:00';
  await page.evaluate(({ id, projectId, anchorDate }) => {
    const s = window.__OPS__!.store.getState();
    const [first] = s.tasks.find(t => t.id === id)!.externalLinks!;
    s.updateTask(id, { externalLinks: [first, {
      ...first, id: 'test-knownbug-991-link-b', anchorDate, sourceRef: { ...first.sourceRef, projectId },
    }] });
  }, { id: ownTaskId, projectId: secondProjectId, anchorDate: secondOldAnchor });
  const selectedAnchors = () => page.evaluate((id) =>
    window.__OPS__!.store.getState().tasks.find(t => t.id === id)!.externalLinks!.map(link => link.anchorDate), ownTaskId);
  const oldPathAnchors = await pathAnchors();
  expect(oldPathAnchors.length).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Link', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Refresh all external relations' }).click();
  await expect(status).toContainText('3 sources not read.');
  expect((await linkOf())!.anchorDate).toBe('2027-01-04T07:00');
  const documentTab = (id: string) => page.locator(`[data-testid="document-tab"][data-ops-tab="${id}"]`);
  const [linkedDoc, emptyDoc] = await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    const linked = s.activeDocumentId;
    s.setUI({ documentChromeStyle: 'tabs' });
    const empty = s.newDocument();
    s.switchDocument(linked);
    return [linked, empty];
  });
  await documentTab(emptyDoc).click();
  const linkMenu = page.getByRole('button', { name: 'Link', exact: true });
  await linkMenu.click();
  await expect.soft(status).toHaveCount(0, { timeout: 1_000 });
  await expect.soft(page.locator('[data-ops-external-sources-choose]')).toHaveCount(0, { timeout: 1_000 });
  await documentTab(linkedDoc).click();
  await linkMenu.click();
  await page.getByRole('menuitem', { name: 'Refresh all external relations' }).click();
  await expect(status).toContainText('3 sources not read.');
  expect(await selectedAnchors()).toEqual(['2027-01-04T07:00', secondOldAnchor]);
  const chooseSources = page.locator('[data-ops-external-sources-choose]');
  const chooseOne = async (file: string | { name: string; mimeType: string; buffer: Buffer }) => {
    const pending = page.waitForEvent('filechooser');
    await chooseSources.click();
    const chooser = await pending;
    expect(chooser.isMultiple()).toBe(true);
    await chooser.setFiles(file);
  };
  await chooseOne(SOURCE_FILE);
  await expect(status).toContainText('1 anchor(s) refreshed');
  await expect(status).toContainText('2 sources not read.');
  await expect(chooseSources).toBeVisible();
  expect(await selectedAnchors()).toEqual([freshAnchor, secondOldAnchor]);
  expect(await pathAnchors()).toEqual(oldPathAnchors);

  await chooseOne({ name: 'Installateur-B.ifc', mimeType: 'application/octet-stream', buffer: Buffer.from(secondSourceText) });
  await expect(status).toContainText('1 anchor(s) refreshed');
  await expect(status).toContainText('1 source not read.');
  await expect(chooseSources).toHaveCount(0);
  expect(await selectedAnchors()).toEqual([freshAnchor, freshAnchor]);
  expect(await pathAnchors()).toEqual(oldPathAnchors);
  await page.evaluate(({ id, projectId }) => {
    const s = window.__OPS__!.store.getState();
    const task = s.tasks.find(t => t.id === id)!;
    s.updateTask(id, { externalLinks: task.externalLinks!.filter(link => link.sourceRef.projectId !== projectId) });
  }, { id: ownTaskId, projectId: secondProjectId });

  const refreshAll = page.getByRole('menuitem', { name: 'Refresh all external relations' });
  const { projectId } = created.sourceRef;
  const remembered = () => page.evaluate(async (id) => (await window.__OPS__!.store.getState().externalSourceHandles()).has(id), projectId);
  const holdPickerRead = () => page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle('Installateur.ifc');
    Object.defineProperty(window, 'showOpenFilePicker', { configurable: true, writable: true, value: async () => [handle] });
    const text = File.prototype.text;
    File.prototype.text = async function (this: File) {
      if (this.name === handle.name) {
        File.prototype.text = text;
        await new Promise<void>((resume) => Object.assign(window, { resumeExternalPickerRead: resume }));
      }
      return text.call(this);
    };
  });
  const pickerReading = () => page.evaluate(() => 'resumeExternalPickerRead' in window);
  const resumePickerRead = () => page.evaluate(() => {
    const w = window as Window & { resumeExternalPickerRead?: () => void };
    w.resumeExternalPickerRead!();
    delete w.resumeExternalPickerRead;
  });
  const setPathSource = (filePath: string) => page.evaluate((path) => {
    const s = window.__OPS__!.store.getState();
    const task = s.tasks.find(t => t.externalLinks?.some(link => link.sourceRef.filePath))!;
    s.updateTask(task.id, { externalLinks: task.externalLinks!.map(link => ({
      ...link, sourceRef: { ...link.sourceRef, filePath: path },
    })) });
  }, filePath);

  await makeOld();
  await refreshAll.click();
  await expect(status).toContainText('2 sources not read.');
  await holdPickerRead();
  await chooseSources.click();
  await expect.poll(pickerReading).toBe(true);
  await setPathSource('/projecten/Andere-bron.ifc');
  await refreshAll.click();
  await expect(status).toContainText('3 sources not read.');
  expect((await linkOf())!.anchorDate).toBe('2027-01-04T07:00');
  expect(await remembered()).toBe(false);
  await resumePickerRead();
  await expect.poll(remembered).toBe(true);
  await expect.poll(async () => (await linkOf())!.anchorDate).toBe(freshAnchor);
  await expect.soft(status).toContainText('2 sources not read.', { timeout: 1_000 });
  await expect.soft(chooseSources).toHaveCount(0, { timeout: 1_000 });

  await forgetSources();
  await makeOld();
  await setPathSource('/projecten/Installateur.ifc');
  await refreshAll.click();
  await expect(status).toContainText('2 sources not read.');
  await holdPickerRead();
  await chooseSources.click();
  await expect.poll(pickerReading).toBe(true);
  const holdBatchRead = () => page.evaluate(() => {
    const getAll = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (this: IDBObjectStore, ...args: Parameters<typeof getAll>) {
      const request = getAll.apply(this, args);
      if (this.transaction.db.name === 'ops-external-sources' && this.name === 'handles') {
        IDBObjectStore.prototype.getAll = getAll;
        request.addEventListener('success', (event) => {
          event.stopImmediatePropagation();
          const resumeExternalBatchRead = () => request.onsuccess?.call(request, event);
          Object.assign(window, { resumeExternalBatchRead });
        }, { once: true });
      }
      return request;
    };
  });
  await holdBatchRead();
  await refreshAll.click();
  await expect.poll(() => page.evaluate(() => 'resumeExternalBatchRead' in window)).toBe(true);
  await resumePickerRead();
  await expect.poll(remembered).toBe(true);
  await expect(status).toContainText('1 anchor(s) refreshed');
  await expect(chooseSources).toHaveCount(0);
  const resumeBatchRead = () => page.evaluate(() => {
    const resume = (window as Window & { resumeExternalBatchRead?: () => void }).resumeExternalBatchRead;
    if (!resume) throw new Error('De lopende bronlezing kan niet worden hervat.');
    delete (window as Window & { resumeExternalBatchRead?: () => void }).resumeExternalBatchRead;
    resume();
  });
  await resumeBatchRead();
  await expect(status).toContainText('0 anchor(s) refreshed');
  await expect.soft(status).toContainText('1 source not read.', { timeout: 1_000 });
  await expect.soft(chooseSources).toHaveCount(0, { timeout: 1_000 });
  await forgetSources();
  await makeOld();
  await refreshAll.click();
  await expect(status).toContainText('2 sources not read.');
  await page.evaluate((id) => {
    const s = window.__OPS__!.store.getState();
    const task = s.tasks.find(candidate => candidate.id === id)!;
    const link = task.externalLinks![0];
    s.updateTask(id, { externalLinks: [link, {
      ...link, id: 'another-project-link', sourceRef: { ...link.sourceRef, projectId: 'another-project' },
    }] });
  }, ownTaskId);
  await holdBatchRead();
  await refreshAll.click();
  await expect.poll(() => page.evaluate(() => 'resumeExternalBatchRead' in window)).toBe(true);
  await holdPickerRead();
  await chooseSources.click();
  await expect.poll(pickerReading).toBe(true);
  await resumePickerRead();
  await expect.poll(remembered).toBe(true);
  await expect(status).toContainText('1 anchor(s) refreshed');
  await expect(chooseSources).toHaveCount(0);
  await resumeBatchRead();
  await expect.soft(status).toContainText('2 sources not read.', { timeout: 1_000 });
  await expect.soft(chooseSources).toHaveCount(1, { timeout: 1_000 });
});

test('browserbron bij bewerken: annuleren houdt de keuze, onleesbare bron wist de keuze', async ({ page, ops }) => {
  test.setTimeout(60_000);
  ops.acceptError(/chooseExternalSourceFile:.*knownbug 993/);
  const source = readFileSync(SOURCE_FILE, 'utf8');
  await page.goto(`/?open=${DIR}/Aannemer.ifc`);
  await expect.poll(() => page.evaluate(() => window.__OPS__?.store.getState().cpmResult?.projectEnd ?? ''), { timeout: 30_000 }).not.toBe('');
  const ownTaskId = await page.evaluate(async (text) => {
    const s = window.__OPS__!.store.getState();
    s.setUI({ showWelcomeDialog: false, showTourOverlay: false });
    const task = s.tasks.find(t => t.name === 'Afbouw' && t.externalLinks?.length)!;
    s.selectTask(task.id);
    const columns = s.taskGridSurfaces['full-task-grid'].columns;
    if (!columns.some(column => column.id === 'relation.predecessors')) {
      s.setTaskGridColumns('full-task-grid', [...columns, { id: 'relation.predecessors' as (typeof columns)[number]['id'], width: 240, pinned: false }]);
    }
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle('Installateur.ifc', { create: true });
    const writable = await handle.createWritable();
    await writable.write(text);
    await writable.close();
    Object.defineProperty(document, 'featurePolicy', { configurable: true, value: undefined });
    Object.defineProperty(window, 'showOpenFilePicker', { configurable: true, writable: true, value: async () => [handle] });
    return task.id;
  }, source);
  const storedLinks = () => page.evaluate(id =>
    window.__OPS__!.store.getState().tasks.find(t => t.id === id)?.externalLinks ?? [], ownTaskId);
  const before = await storedLinks();
  expect(before).toHaveLength(1);
  await page.getByRole('button', { name: /^(Table|Tabel)$/ }).click();
  const chip = page.locator(`[data-task-grid-surface-id="full-task-grid"] [data-grid-row-key="${ownTaskId}"]`)
    .locator('[data-grid-column-id="relation.predecessors"] .task-grid-relation-chip')
    .filter({ hasText: 'Installateur / Installatie' });
  await chip.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit external relationship…', exact: true }).click();

  const dialog = page.getByTestId('external-link-dialog');
  await dialog.getByRole('button', { name: 'Source file', exact: true }).click();
  await checkBrowserSourceReplacement(page, dialog, async () => {
    expect(await storedLinks()).toEqual(before);
  }, before[0].anchorDate);
  await dialog.getByTestId('external-link-add').click();
  await expect(dialog).toHaveCount(0);
  const after = await storedLinks();
  expect(after).toHaveLength(1);
  expect(after[0].id).toBe(before[0].id);
  expect(after[0].sourceRef.filePath).toBeUndefined();
  expect(after[0].sourceRef.projectId).toBe(before[0].sourceRef.projectId);
  expect(after[0].sourceVersion).not.toBe(before[0].sourceVersion);
});

// Stap 1.9 (§6.1–6.3 in `docs/relaties-tussen-projecten.md`): een bron in dezelfde map op de site. Een eigen blok:
// de beginstand is de app op de nep-site (`?fakeSite=1`), met het eigen project als startbestand. De nep-site
// krijgt vooraf twee projecten: *Aannemer* (het eigen project) en *Installateur* (de bron). Een nieuwe versie van
// de bron slaat de test op via de host, zoals een andere planner dat op de site doet. De klikken blijven echte
// klikken.
for (const shape of ['storage', 'supercloud'] as const) {
test(`bron op de site (${shape}): koppelen, balk bij een nieuwe versie, vernieuwen en een bron die weg is`, async ({ page, ops }) => {
  test.setTimeout(120_000);
  // Aan het eind is de bron weg van de site: de app logt dat lezen mislukte en telt de bron als niet gelezen.
  ops.acceptError(/parseExternalSiteSource: kon de bron op de site niet lezen: site-installateur/);
  const own = await (await page.request.get(`/${DIR}/Aannemer.ifc`)).text();
  const source = readFileSync(SOURCE_FILE, 'utf8');
  const sourceV2 = readFileSync(new URL('./fixtures/ifc/externe-bron/Installateur-v2.ifc', import.meta.url), 'utf8');
  const expectedV1 = { anchorDate: '2027-03-05T16:00', sourceVersion: '1' };
  const expectedV2 = { anchorDate: '2027-03-12T16:00', sourceVersion: '2' };
  // De nep-site vullen vóór hij start (zonder `fakeSite` opent de app die database niet).
  await page.goto('/');
  await page.evaluate(async ({ own, source }) => {
    const now = Date.now();
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('ops-fake-site', 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('files')) req.result.createObjectStore('files', { keyPath: 'id' }); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('files', 'readwrite');
      const files = tx.objectStore('files');
      files.clear();
      files.put({ id: 'site-aannemer', name: 'Aannemer.ifc', versions: [{ version: '1', modified: new Date(now).toISOString(), author: 'Nep-site', data: own }] });
      files.put({ id: 'site-installateur', name: 'Installateur.ifc', versions: [{ version: '1', modified: new Date(now - 86_400_000).toISOString(), author: 'Nep-site', data: source }] });
      // Een tweede bron in dezelfde map (review #859 ronde 1: een snelle wissel van bron).
      files.put({ id: 'site-tweede', name: 'Tweede.ifc', versions: [{ version: '1', modified: new Date(now - 2 * 86_400_000).toISOString(), author: 'Nep-site', data: source }] });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, { own, source });
  // Het nieuwste bestand (Aannemer) is het startbestand.
  await page.goto(`/?fakeSite=1&fakeSiteInitial=1&fakeSiteShape=${shape}`);
  await expect.poll(() => page.evaluate(() => window.__OPS__?.store.getState().siteFileId ?? null), { timeout: 30_000 }).toBe('site-aannemer');
  await expect.poll(() => page.evaluate(() => window.__OPS__?.store.getState().cpmResult?.projectEnd ?? ''), { timeout: 30_000 }).not.toBe('');

  const ownTaskId = await page.evaluate(() => {
    const S = window.__OPS__!.store.getState();
    const task = S.tasks.find(t => t.childIds.length === 0 && !(t.externalLinks?.length))!;
    S.selectTask(task.id);
    return task.id;
  });
  const linkOf = () => page.evaluate((id) => window.__OPS__!.store.getState().tasks.find(t => t.id === id)!.externalLinks?.[0] ?? null, ownTaskId);

  // Koppelen: Link ▾ → Add external relation… → Project on the site → Installateur.ifc → Add link.
  await page.getByRole('button', { name: 'Link', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Add external relation…' }).click();
  const linkDialog = page.getByTestId('external-link-dialog');
  await linkDialog.getByRole('button', { name: 'Project on the site', exact: true }).click();
  const picker = linkDialog.locator('[data-ops-external-site-source]');
  await expect(picker).toBeEnabled();
  // Het eigen project staat niet in de lijst; *Bronbestand kiezen…* is er met een site niet.
  await expect(picker.locator('option')).toHaveText(['—', 'Installateur.ifc', 'Tweede.ifc']);
  await expect(linkDialog.locator('[data-ops-external-source-choose]')).toHaveCount(0);
  const addButton = linkDialog.getByTestId('external-link-add');
  await picker.selectOption({ label: 'Installateur.ifc' });
  await expect(addButton).toBeEnabled();
  // Review #859 ronde 1: de planner kiest snel een andere bron en die lezing duurt. Zolang de nieuwe bron niet
  // gelezen is, kan hij niets toevoegen: anders zou de koppeling de vorige bron, taak en het vorige anker krijgen.
  // De nep-site houdt `open` voor Tweede.ifc vast tot de test hem loslaat.
  await page.evaluate(hostShape => {
    type TestHost = { open: (id: string, version?: string | number) => Promise<Record<string, unknown>> };
    const host = window.openaecHost as unknown as TestHost & { storage: TestHost };
    const layer = hostShape === 'supercloud' ? host : host.storage;
    const open = layer.open.bind(layer);
    const w = window as unknown as { __releaseSiteOpen?: () => void; __sourceOpenVersion?: unknown; __sourceReadOnly?: boolean };
    const gate = new Promise<void>((resolve) => { w.__releaseSiteOpen = resolve; });
    layer.open = async (id, version) => {
      if (id === 'site-tweede') await gate;
      const reply = version === undefined ? await open(id) : await open(id, version);
      if (hostShape !== 'supercloud' || id !== 'site-installateur') return reply;
      w.__sourceOpenVersion = reply.version;
      w.__sourceReadOnly = true;
      return { ...reply, readOnly: true };
    };
  }, shape);
  await picker.selectOption({ label: 'Tweede.ifc' });
  await expect(addButton).toBeDisabled();
  await page.keyboard.press('Enter');
  await expect(linkDialog).toHaveCount(1);
  expect(await linkOf()).toBeNull();
  await page.evaluate(() => (window as unknown as { __releaseSiteOpen: () => void }).__releaseSiteOpen());
  await expect(addButton).toBeEnabled();
  // Terug naar Installateur.ifc; de rest van de route werkt met die bron.
  await picker.selectOption({ label: 'Installateur.ifc' });
  await expect(addButton).toBeEnabled();
  await linkDialog.getByLabel('Source task').selectOption('task-mw0y30e1t7626');
  await addButton.click();
  await expect(linkDialog).toHaveCount(0);
  const created = (await linkOf())!;
  expect(created.sourceRef.siteFileId).toBe('site-installateur');
  expect(created.sourceRef.filePath).toBeUndefined();
  expect(created.sourceRef.projectName).toBe('Installateur');
  expect(created.sourceRef.taskName).toBe('Kabels leggen');
  expect(created).toMatchObject(expectedV1);
  if (shape === 'supercloud') {
    expect(await page.evaluate(() => {
      const w = window as unknown as { __sourceOpenVersion?: unknown; __sourceReadOnly?: boolean };
      return [w.__sourceOpenVersion, w.__sourceReadOnly];
    })).toEqual([1, true]);
  }
  expect(typeof created.anchorReadAt).toBe('string');
  // De bron is alleen gelezen, niet als document geopend.
  expect(await page.evaluate(() => window.__OPS__!.store.getState().documents.length)).toBe(1);

  // Opzet: het anker komt uit een oudere versie; een andere planner slaat versie 2 van de bron op.
  const focusWindow = async () => {
    await page.waitForTimeout(2_100);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  };
  await page.evaluate(async ({ text, hostShape }) => {
    const host = window.openaecHost as unknown as {
      storage: { save: (r: { id: string; name: string; data: Blob; baseVersion: string }) => Promise<unknown> };
      save: (bytes: Uint8Array, options: { id: string; expectedVersion: number }) => Promise<unknown>;
    };
    if (hostShape === 'supercloud') {
      await host.save(new TextEncoder().encode(text), { id: 'site-installateur', expectedVersion: 1 });
    } else {
      await host.storage.save({ id: 'site-installateur', name: 'Installateur.ifc', data: new Blob([text]), baseVersion: '1' });
    }
  }, { text: sourceV2, hostShape: shape });
  await focusWindow();
  const strip = page.locator('[data-ops-external-source-update="site:site-installateur"]');
  await expect(strip).toHaveCount(1, { timeout: 15_000 });
  await expect(strip).toContainText('Installateur.ifc has a new version on the site (version 2, saved by Nep-site).');
  // De koppelingen met pad (uit de fixture) leest de browser niet: alleen deze balk.
  await expect(page.locator(STRIP)).toHaveCount(1);
  expect(await linkOf()).toMatchObject(expectedV1);

  // Bekijken → Accepteren ⇒ het anker en de versie uit de site, alleen voor deze koppeling.
  await strip.locator('[data-ops-external-source-review]').click();
  const dialog = page.locator(DIALOG);
  await expect(dialog).toContainText('Version 2 on the site, saved by Nep-site.');
  await expect(dialog.locator('[data-ops-external-source-review-links] tbody tr')).toHaveCount(1);
  expect(await linkOf()).toMatchObject(expectedV1);
  await dialog.locator('[data-ops-external-source-review-accept]').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(STRIP)).toHaveCount(0);
  expect(await linkOf()).toMatchObject({ ...expectedV2, sourceRef: { siteFileId: 'site-installateur' } });

  // Alle externe relaties vernieuwen leest de site; de bron met pad niet. Geen *Bronbestanden kiezen…* op een site.
  await page.evaluate(({ id, version1Link }) => {
    window.__OPS__!.store.getState().updateTask(id, { externalLinks: [version1Link] });
  }, { id: ownTaskId, version1Link: created });
  expect(await linkOf()).toMatchObject(expectedV1);
  await page.getByRole('button', { name: 'Link', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Refresh all external relations' }).click();
  const status = page.locator('.ribbon-relation-menu-status');
  await expect(status).toContainText('1 anchor(s) refreshed');
  await expect(status).toContainText('1 source not read.');
  expect(await linkOf()).toMatchObject(expectedV2);
  await expect(page.locator('[data-ops-external-sources-choose]')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // De bron is weg van de site (`not-found`): niet gelezen, geteld, en het anker blijft.
  await page.evaluate(() => new Promise<void>((resolve) => {
    const req = indexedDB.open('ops-fake-site', 1);
    req.onsuccess = () => {
      const tx = req.result.transaction('files', 'readwrite');
      tx.objectStore('files').delete('site-installateur');
      tx.oncomplete = () => { req.result.close(); resolve(); };
    };
  }));
  await page.getByRole('button', { name: 'Link', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Refresh all external relations' }).click();
  await expect(status).toContainText('2 sources not read.');
  expect(await linkOf()).toMatchObject(expectedV2);
});
}

test('bronproject: afhankelijke projecten zoeken, het resultaat bij de taak en de vraag vóór opslaan', async ({ page, ops: _ops }) => {
  test.setTimeout(90_000);
  const aannemer = readFileSync(fileURLToPath(new URL('./fixtures/ifc/externe-bron/Aannemer.ifc', import.meta.url)), 'utf8');
  await page.goto(`/?open=${DIR}/Installateur.ifc`);
  await expect.poll(() => page.evaluate(() => window.__OPS__?.store.getState().cpmResult?.projectEnd ?? ''), { timeout: 30_000 }).not.toBe('');
  await page.evaluate(() => window.__OPS__!.store.getState().setUI({ showWelcomeDialog: false, showTourOverlay: false }));
  // Fixture: de mapkiezer geeft een map "Zuidas" met Aannemer.ifc. De klikken op de knoppen blijven echt.
  await page.evaluate((text) => {
    const w = window as unknown as Record<string, unknown>;
    const file = { kind: 'file', name: 'Aannemer.ifc', getFile: async () => new File([text], 'Aannemer.ifc') };
    const dir = {
      kind: 'directory', name: 'Zuidas',
      values: async function* () { yield file; yield { kind: 'directory', name: 'archief' }; },
      queryPermission: async () => 'granted',
    };
    w.showDirectoryPicker = async () => dir;
  }, aannemer);
  // Opslaan zonder bestandshandvat gaat in deze browser als download; zo zien we of er opgeslagen is.
  let downloads = 0;
  page.on('download', () => { downloads++; });

  // Echte klik: Relatie ▾ › Afhankelijke projecten zoeken… ⇒ een melding met 1 project en 2 koppelingen.
  await page.getByRole('button', { name: 'Link', exact: true }).first().click();
  await page.getByRole('menuitem', { name: 'Find dependent projects…' }).click();
  await expect(page.getByText('Dependent projects: 1. Links to this project: 2.')).toBeVisible({ timeout: 15_000 });
  expect(await page.evaluate(() => window.__OPS__!.store.getState().isDirty)).toBe(false);

  // Het resultaat staat bij de taak (eigenschappenpaneel), alleen-lezen.
  await page.evaluate(() => {
    const S = window.__OPS__!.store.getState();
    S.selectTask(S.tasks.find(t => t.name === 'Installatie')!.id);
  });
  const section = page.locator('[data-ops-dependents]');
  await expect(section).toHaveCount(1);
  await expect(section).toContainText('Aannemer');
  await expect(section).toContainText('Afbouw');
  await expect(section).toContainText('Successor there');
  await expect(section).toContainText('uses 2027-03-19 16:00');

  // Ctrl+S ⇒ eerst de vraag: beide ankers worden later (onze taken zijn hun voorgangers).
  const warning = page.getByRole('dialog', { name: 'Anchors of other projects get tighter', exact: true });
  await page.keyboard.press('ControlOrMeta+s');
  await expect(warning.locator('[data-ops-dependent-anchor-row]')).toHaveCount(2);
  await expect(warning).toContainText('2027-03-19 16:00 → 2027-03-23 16:00');
  // Annuleren ⇒ niets opgeslagen.
  await warning.locator('[data-ops-dependent-anchor-choice="cancel"]').click();
  await expect(warning).toHaveCount(0);
  await page.waitForTimeout(1_000);
  expect(downloads).toBe(0);
  // Toch opslaan ⇒ de app slaat op.
  await page.keyboard.press('ControlOrMeta+s');
  await warning.locator('[data-ops-dependent-anchor-choice="save"]').click();
  await expect(warning).toHaveCount(0);
  await expect.poll(() => downloads).toBe(1);
});

// Stap 1.7 (keuze 5; vinkje als vaste projectinstelling, besluit Ethan 2026-11-10; §7.1 en §9 in
// `docs/relaties-tussen-projecten.md`): de bron staat ook als document open, met niet-opgeslagen wijzigingen. Een
// eigen blok: de beginstand zijn twee documenten in de app (het eigen project en de bron), en de route wisselt van
// document. De bron komt uit OPFS, zoals in het blok van stap 1.8; de kiezer geeft dat handvat zowel bij
// *Bronbestand kiezen…* als bij *Openen*. De klikken en toetsen blijven echt; alleen de wijzigingen in de bron zijn
// een fixture.
test('bron ook geopend met niet-opgeslagen wijzigingen: vinkje in Projectinstellingen, balk uit het geopende document, Accepteren, undo, opslaan en vinkje uit', async ({ page, ops: _ops }) => {
  test.setTimeout(120_000);
  await page.goto(`/?open=${DIR}/Aannemer.ifc`);
  await expect.poll(() => page.evaluate(() => window.__OPS__?.store.getState().cpmResult?.projectEnd ?? ''), { timeout: 30_000 }).not.toBe('');
  await page.evaluate(() => window.__OPS__!.store.getState().setUI({ showWelcomeDialog: false, showTourOverlay: false }));
  const sourceText = await (await page.request.get(`/${DIR}/Installateur.ifc`)).text();
  await page.evaluate(async (text) => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle('Installateur.ifc', { create: true });
    const writable = await handle.createWritable();
    await writable.write(text);
    await writable.close();
    Object.defineProperty(document, 'featurePolicy', { configurable: true, value: undefined });
    Object.defineProperty(window, 'showOpenFilePicker', { configurable: true, writable: true, value: async () => [handle] });
  }, sourceText);
  const ownDocumentId = await page.evaluate(() => window.__OPS__!.store.getState().activeDocumentId);
  const ownTaskId = await page.evaluate(() => {
    const S = window.__OPS__!.store.getState();
    const task = S.tasks.find(t => t.childIds.length === 0 && !(t.externalLinks?.length))!;
    S.selectTask(task.id);
    return task.id;
  });
  const linkOf = () => page.evaluate((id) => window.__OPS__!.store.getState().tasks.find(t => t.id === id)!.externalLinks?.[0] ?? null, ownTaskId);

  // Koppelen aan Installateur.ifc (zonder pad, zoals in de browser).
  await page.getByRole('button', { name: 'Link', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Add external relation…' }).click();
  const linkDialog = page.getByTestId('external-link-dialog');
  await linkDialog.getByRole('button', { name: 'Source file', exact: true }).click();
  await linkDialog.locator('[data-ops-external-source-choose]').click();
  await expect(linkDialog.locator('[data-ops-external-source-chosen]')).toHaveText('Installateur.ifc');
  await linkDialog.getByTestId('external-link-add').click();
  await expect(linkDialog).toHaveCount(0);
  const created = (await linkOf())!;
  const savedAnchor = created.anchorDate;
  expect(created.sourceVersion).toBeTruthy();

  // Het vinkje *Ankers uit geopende documenten halen* aanzetten: Bestand › Projectinstellingen › Toepassen.
  const anchorsFromOpen = () => page.evaluate(() => window.__OPS__!.store.getState().project.anchorsFromOpenDocuments ?? false);
  const setCheckbox = async (on: boolean) => {
    await page.getByRole('button', { name: /^(File|Bestand)$/ }).first().click();
    await page.locator('.backstage-sidebar').getByRole('button', { name: /^(Project settings|Projectinstellingen)$/ }).click();
    const box = page.locator('[data-ops-project-anchors-from-open]');
    await expect(box).toContainText('Take anchors from open documents');
    await expect(box).toContainText('Off by default.');
    await box.getByRole('checkbox').setChecked(on);
    await page.locator('[data-ops-project-info-actions]').getByRole('button', { name: /^(Apply|Toepassen)$/ }).click();
    await expect.poll(anchorsFromOpen).toBe(on);
  };
  expect(await anchorsFromOpen()).toBe(false);
  await setCheckbox(true);

  // Installateur.ifc ook openen (Ctrl+O, dezelfde kiezer) ⇒ een tweede document.
  await page.keyboard.press('ControlOrMeta+o');
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().documents.length), { timeout: 15_000 }).toBe(2);
  const sourceDocumentId = await page.evaluate(() => window.__OPS__!.store.getState().activeDocumentId);
  expect(sourceDocumentId).not.toBe(ownDocumentId);
  expect(await page.evaluate(() => window.__OPS__!.store.getState().project.name)).toBe('Installateur');

  // Schoon geopend ⇒ vernieuwen zoals altijd, zonder melding.
  const tab = (id: string) => page.locator(`[data-testid="document-tab"][data-ops-tab="${id}"]`);
  const notice = page.locator('.ops-toast').filter({ hasText: 'Installateur.ifc has unsaved changes; the anchor comes from the saved version.' });
  const toOwn = async () => {
    await tab(ownDocumentId).click();
    await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().activeDocumentId)).toBe(ownDocumentId);
  };
  const toSource = async () => {
    await tab(sourceDocumentId).click();
    await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().project.name)).toBe('Installateur');
  };
  await toOwn();
  await page.getByRole('button', { name: 'Link', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Refresh all external relations' }).click();
  await expect(page.locator('.ribbon-relation-menu-status')).toContainText('1 anchor(s) refreshed');
  await page.waitForTimeout(500);
  await expect(notice).toHaveCount(0);
  await page.keyboard.press('Escape');
  expect((await linkOf())!.anchorDate).toBe(savedAnchor);

  // Fixture: in de bron duurt de brontaak `factor` keer zo lang, niet opgeslagen en niet herberekend.
  const editSource = (factor: number) => page.evaluate(({ taskId, factor }) => {
    const S = window.__OPS__!.store.getState();
    const task = S.tasks.find(t => t.id === taskId)!;
    S.updateTask(taskId, { time: { ...task.time, scheduleDuration: task.time.scheduleDuration * factor } });
  }, { taskId: created.sourceRef.taskId, factor });
  const sourceState = () => page.evaluate((id) => {
    const S = window.__OPS__!.store.getState();
    const payload = S.activeDocumentId === id ? S : S.documents.find(d => d.id === id)!.payload!;
    return { dirty: payload.isDirty, stale: payload.scheduleStale, tasks: JSON.stringify(payload.tasks.map(t => [t.id, t.time])) };
  }, sourceDocumentId);
  await toSource();
  await editSource(2);
  const sourceBefore = await sourceState();
  expect(sourceBefore.dirty).toBe(true);

  // Terug naar het eigen project ⇒ de balk uit het geopende document; het plan verandert niet zonder klik.
  const appliedSteps = () => page.evaluate(() => window.__OPS__!.store.getState().historyEvents.filter(e => e.state === 'applied').length);
  const steps = await appliedSteps();
  await toOwn();
  const strip = page.locator(`[data-ops-external-source-update="project:${created.sourceRef.projectId}"]`);
  await expect(strip).toHaveCount(1, { timeout: 15_000 });
  await expect(strip).toContainText('Installateur.ifc is open with unsaved changes that change the anchors.');
  expect((await linkOf())!.anchorDate).toBe(savedAnchor);
  expect(await appliedSteps()).toBe(steps);

  // Bekijken ⇒ het voorstel uit het geopende document; Accepteren ⇒ één stap, zonder versie; de bron verandert niet.
  await strip.locator('[data-ops-external-source-review]').click();
  const dialog = page.locator(DIALOG);
  await expect(dialog).toContainText('From the open document, with unsaved changes.');
  await expect(dialog.locator('[data-ops-external-source-review-links] tbody tr')).toHaveCount(1);
  await dialog.locator('[data-ops-external-source-review-accept]').click();
  await expect(dialog).toHaveCount(0);
  await expect(strip).toHaveCount(0);
  const used = (await linkOf())!;
  expect(used.anchorDate > savedAnchor).toBe(true);
  expect(used.sourceVersion).toBeUndefined();
  expect(typeof used.anchorReadAt).toBe('string');
  expect(await appliedSteps()).toBe(steps + 1);
  expect(await page.evaluate(() => window.__OPS__!.store.getState().scheduleStale)).toBe(false);
  expect(await sourceState()).toEqual(sourceBefore);

  // Heen en terug zonder verdere wijziging ⇒ geen nieuwe balk.
  await toSource();
  await toOwn();
  await page.waitForTimeout(2_000);
  await expect(page.locator(STRIP)).toHaveCount(0);

  // Ctrl+Z ⇒ het oude anker terug; Ctrl+Y ⇒ weer dat uit het geopende document.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await linkOf())!.anchorDate).toBe(savedAnchor);
  await page.keyboard.press('ControlOrMeta+y');
  await expect.poll(async () => (await linkOf())!.anchorDate).toBe(used.anchorDate);

  // De bron opslaan (Ctrl+S, in hetzelfde OPFS-bestand) zonder andere datum ⇒ geen balk; de koppeling houdt
  // "versie onbekend" (besluit Ethan 2026-11-10).
  const fileVersion = () => page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const file = await (await root.getFileHandle('Installateur.ifc')).getFile();
    return new Date(file.lastModified).toISOString();
  });
  await toSource();
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().isDirty), { timeout: 15_000 }).toBe(false);
  await toOwn();
  await page.waitForTimeout(2_000);
  await expect(page.locator(STRIP)).toHaveCount(0);
  expect([(await linkOf())!.anchorDate, (await linkOf())!.sourceVersion]).toEqual([used.anchorDate, undefined]);

  // Een latere opgeslagen datumwijziging ⇒ de gewone balk; Accepteren legt de versie vast.
  await toSource();
  await editSource(1.5);
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().isDirty), { timeout: 15_000 }).toBe(false);
  const laterVersion = await fileVersion();
  await toOwn();
  await expect(strip).toHaveCount(1, { timeout: 15_000 });
  await expect(strip).toContainText('Installateur.ifc has a new version');
  await expect(strip).toContainText('1 link changes.');
  await strip.locator('[data-ops-external-source-review]').click();
  await expect(dialog.locator('[data-ops-external-source-review-links] tbody tr')).toHaveCount(1);
  await dialog.locator('[data-ops-external-source-review-accept]').click();
  await expect(dialog).toHaveCount(0);
  const later = (await linkOf())!;
  expect(later.anchorDate > used.anchorDate).toBe(true);
  expect(later.sourceVersion).toBe(laterVersion);

  // Het vinkje weer uit ⇒ vernieuwen neemt het anker uit het opgeslagen bestand, met een gewone melding zonder knop.
  await setCheckbox(false);
  await toSource();
  await editSource(1.5);
  await toOwn();
  await page.waitForTimeout(2_000);
  await expect(page.locator(STRIP)).toHaveCount(0);
  await page.getByRole('button', { name: 'Link', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Refresh all external relations' }).click();
  await expect(page.locator('.ribbon-relation-menu-status')).toContainText('1 anchor(s) refreshed');
  await page.keyboard.press('Escape');
  await expect(notice).toHaveCount(1, { timeout: 15_000 });
  await expect(notice.locator('[data-ops-notification-action]')).toHaveCount(0);
  expect([(await linkOf())!.anchorDate, (await linkOf())!.sourceVersion]).toEqual([later.anchorDate, laterVersion]);

  await setCheckbox(true);
  await toSource();
  const loadSequences = (original?: import('@/extensions/extTypes').ExtSequence[]) => page.evaluate(async (sequences) => {
    const apiPath = '/src/extensions/extensionApi.ts', storePath = '/src/state/appStore.ts';
    const { createExtensionApi } = await import(apiPath) as typeof import('@/extensions/extensionApi');
    const { appStoreContext: app } = await import(storePath) as typeof import('@/state/appStore');
    const { data } = createExtensionApi('ifc-verwijzingen', [], undefined, app, { app, showNotification() {} });
    const before = data.getSequences();
    if (before.length === 0) throw new Error('Expected a relation in the source plan');
    data.loadProject({
      project: data.getProject(), calendar: data.getCalendar(), tasks: data.getTasks(),
      resources: data.getResources(), assignments: data.getAssignments(),
      sequences: sequences ?? [{ ...before[0]!, predecessorId: 'missing-predecessor' }, ...before.slice(1)],
    });
    return before;
  }, original);
  const original = await loadSequences();
  await page.getByRole('button', { name: 'IFC', exact: true }).click();
  const generationError = page.getByRole('alert').filter({ hasText: 'Could not generate IFC.' });
  await expect(generationError).toContainText('Missing IFC reference: task_missing-predecessor.');
  const editor = page.locator('textarea:visible');
  await expect(editor).toHaveValue('');
  await editor.fill('hand-edited text from the source plan');
  await toOwn();
  await expect(generationError).toHaveCount(0);
  await expect(editor).toHaveValue(/ISO-10303-21/);
  await expect(page.getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
  await toSource();
  await expect(generationError).toContainText('Missing IFC reference: task_missing-predecessor.');
  await expect(editor).toHaveValue('hand-edited text from the source plan');
  await page.clock.setFixedTime(new Date('2026-12-09T10:00:00Z'));
  await loadSequences(original);
  await expect(generationError).toHaveCount(0);
  await page.getByRole('button', { name: 'Generate IFC' }).click();
  await expect(editor).toHaveValue(/FILE_NAME[^\n]*2026-12-09T10:00:00/);
  await page.clock.setFixedTime(new Date('2026-12-09T10:10:00Z'));
  await page.getByRole('button', { name: 'Generate IFC' }).click();
  await expect(editor).toHaveValue(/FILE_NAME[^\n]*2026-12-09T10:10:00/);
  await page.clock.setFixedTime(new Date());
  const apply = page.getByRole('button', { name: 'Apply', exact: true });
  const sourceDraft = (await editor.inputValue()).replace('END-ISO-10303-21;', '/* source draft */\nEND-ISO-10303-21;');
  expect(sourceDraft).toContain('/* source draft */');
  await editor.fill(sourceDraft);
  await expect(apply).toBeEnabled();
  await toOwn();
  await expect(apply).toBeDisabled();
  const ownDraft = (await editor.inputValue()).replace('END-ISO-10303-21;', '/* own draft */\nEND-ISO-10303-21;');
  expect(ownDraft).toContain('/* own draft */');
  await editor.fill(ownDraft);
  await toSource();
  await expect(editor).toHaveValue(sourceDraft);
  await expect(apply).toBeEnabled();
  await toOwn();
  await expect(editor).toHaveValue(ownDraft);
  await expect(apply).toBeEnabled();
  await page.getByRole('button', { name: 'Generate IFC' }).click();
  await expect(apply).toBeDisabled();
  await toSource();
  await expect(editor).toHaveValue(sourceDraft);
  await editor.fill('hand-edited IFC text');
  await loadSequences();
  await page.getByRole('button', { name: 'Generate IFC' }).click();
  await expect(editor).toHaveValue('hand-edited IFC text');
  await expect(generationError).toBeVisible();

  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await toOwn();
  const secondId = 'knownbug-1020-healthy-source';
  const secondText = sourceText.replace(created.sourceRef.projectId, secondId);
  expect(secondText).not.toBe(sourceText);
  await page.evaluate(async ({ text, second, id, secondId }) => {
    const s = window.__OPS__!.store.getState(), first = s.tasks.find(t => t.id === id)!.externalLinks![0]!;
    s.updateTask(id, { externalLinks: [first, {
      ...first, id: 'knownbug-1020-healthy-link', anchorDate: '2027-01-08T16:00',
      sourceRef: { ...first.sourceRef, projectId: secondId },
    }] });
    const root = await navigator.storage.getDirectory();
    const handles: FileSystemFileHandle[] = [];
    for (const [name, content] of [['Installateur.ifc', text], ['Tweede bron.ifc', second]] as const) {
      const handle = await root.getFileHandle(name, { create: true });
      const writable = await handle.createWritable();
      await writable.write(content);
      await writable.close();
      handles.push(handle);
    }
    Object.defineProperty(window, 'showOpenFilePicker', { configurable: true, value: async () => handles });
  }, { text: sourceText, second: secondText, id: ownTaskId, secondId });
  await page.getByRole('button', { name: 'Link', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Refresh all external relations' }).click();
  await expect(page.getByRole('menuitem', { name: 'Choose source files…' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Choose source files…' }).click();
  await expect(page.locator('.ops-toast').filter({
    hasText: 'The open file Installateur.ifc could not be read. Its anchors were not refreshed.',
  })).toBeVisible();
  expect(await page.evaluate(() => window.__OPS__!.store.getState().ui.notifications.find(
    n => n.messageKey === 'notifications.externalOpenSourceUnread',
  )?.refusal)).toBe(true);
  await expect.poll(() => page.evaluate((id) =>
    window.__OPS__!.store.getState().tasks.find(t => t.id === id)!.externalLinks!.map(link => link.anchorDate), ownTaskId))
    .toEqual([later.anchorDate, savedAnchor]);
  expect((await linkOf())!.sourceVersion).toBe(laterVersion);
});
