import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { barPoint, expect, seedProject, state, test } from './fixtures/ops';

test('document-plus kiest eerst nieuw of bestaand; annuleren verandert geen document', async ({ page, ops }) => {
  const before = await state(page);
  await page.locator('[data-ops-tabstrip] .ops-tabstrip-add').click();
  await expect(page.locator('[data-ops-new-or-open-project-dialog]')).toBeVisible();
  expect((await state(page)).documentIds).toEqual(before.documentIds);

  await page.keyboard.press('Escape');
  await expect(page.locator('[data-ops-new-or-open-project-dialog]')).toBeHidden();
  expect((await state(page)).documentIds).toEqual(before.documentIds);

  await page.locator('[data-ops-tabstrip] .ops-tabstrip-add').click();
  await page.locator('[data-ops-new-project-choice]').click();
  await expect(page.locator('[data-ops-project-dialog="new"]')).toBeVisible();
  expect((await state(page)).documentIds).toEqual(before.documentIds);
  await page.locator('[data-ops-project-cancel]').click();

  // Dezelfde route: een bestaand bestand openen mag bij weigering geen document veranderen.
  const planning = readFileSync(resolve('public/examples/10-villa-wassenaar.ifc'), 'utf8');
  const combined = planning.replace('DATA;', "DATA;\n#900001=IFCWALL('0YvctVUKr0kugbFTf53O9L',$,'Muur',$,$,$,$,$,.NOTDEFINED.);");
  ops.acceptError(/Failed to open file:.*building model objects/);
  const open = async (text: string, name = 'planning.ifc') => {
    const chooser = page.waitForEvent('filechooser');
    await page.locator('button.ribbon-btn').filter({ hasText: /^(Open|Openen)$/ }).click();
    await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(text) });
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    await open(combined);
    const toast = page.locator('.ops-toast', { hasText: 'This IFC file contains building model objects.' });
    await expect(toast).toBeVisible();
    expect((await state(page)).documentIds).toEqual(before.documentIds);
    expect((await state(page)).tasks).toEqual(before.tasks);
    await toast.locator('[data-ops-toast-close]').click();
  }
  // Onbekende XML: Engelse technische details, maar een vertaalde melding voor de planner.
  ops.acceptError(/Failed to open file:.*Unknown XML format/);
  for (const [locale, message] of [
    ['nl', 'Onbekend XML-planningsformaat. Open een MS Project-XML (Project) of Primavera P6-XML (APIBusinessObjects).'],
    ['en', 'Unknown XML schedule format. Open an MS Project XML (Project) or Primavera P6 XML (APIBusinessObjects).'],
  ] as const) {
    await page.evaluate(async (lang) => {
      const modulePath = '/src/i18n/config.ts';
      const { setLocale } = await import(/* @vite-ignore */ modulePath);
      await setLocale(lang);
    }, locale);
    const chooser = page.waitForEvent('filechooser');
    await page.locator('button.ribbon-btn').filter({ hasText: /^(Open|Openen)$/ }).click();
    await (await chooser).setFiles({ name: 'lijst.xml', mimeType: 'application/xml', buffer: Buffer.from('<Lijst/>') });
    const toast = page.locator('.ops-toast', { hasText: message });
    await expect(toast).toBeVisible();
    await expect(toast).toContainText('Unknown XML format:');
    expect((await state(page)).documentIds).toEqual(before.documentIds);
    expect((await state(page)).tasks).toEqual(before.tasks);
    await toast.locator('[data-ops-toast-close]').click();
  }
  // Ook een ongeldige MPP-container laat bestaand werk intact. De kop vertaalt, de
  // technische CFB-diagnose blijft Engels, zoals bij andere importfouten.
  // 321: maak echt onopgeslagen werk, niet alleen een leeg nieuw document.
  await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    s.addTask({ name: 'Onopgeslagen werk behouden', manuallyScheduled: true });
  });
  const mppSnapshot = () => page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    return { activeDocumentId: s.activeDocumentId, documentIds: s.documents.map(d => d.id),
      project: s.project, tasks: s.tasks, sequences: s.sequences, assignments: s.assignments, isDirty: s.isDirty };
  });
  const beforeMpp = await mppSnapshot();
  expect(beforeMpp.tasks).toHaveLength(1);
  expect(beforeMpp.tasks[0].name).toBe('Onopgeslagen werk behouden');
  expect(beforeMpp.isDirty).toBe(true);
  ops.acceptError(/Failed to open file:.*CFB: file too small for a valid header/);
  for (const [locale, message] of [
    ['nl', 'Dit MPP-bestand heeft een ongeldige bestandsstructuur en kan niet worden geopend.'],
    ['en', 'This MPP file has an invalid file structure and cannot be opened.'],
  ]) {
    await page.evaluate(async language => {
      const localePath = '/src/i18n/config.ts';
      const { setLocale } = await import(/* @vite-ignore */ localePath);
      await setLocale(language);
    }, locale);
    await open('invalid', 'planning.mpp');
    const toast = page.locator('.ops-toast').filter({ hasText: message });
    await expect(toast.locator('.ops-toast-message')).toHaveText(message);
    await expect.poll(() => page.evaluate(() => {
      const notice = window.__OPS__!.store.getState().ui.notifications.find(n => n.messageKey === 'notifications.mppInvalidContainer');
      return notice && { severity: notice.severity, refusal: notice.refusal ?? false };
    })).toEqual({ severity: 'error', refusal: false });
    await expect(toast.locator('.ops-toast-detail')).toHaveText('CFB: file too small for a valid header (7 bytes, minimum 512)');
    expect(await mppSnapshot()).toEqual(beforeMpp);
    await toast.locator('[data-ops-toast-close]').click();
  }
  await open(planning);
  await expect.poll(() => state(page).then(s => s.tasks.length)).toBeGreaterThan(0);

  // Slepen en neerzetten (#771): tijdens een sleep met bestanden ligt de laag over het venster; hij
  // gaat weg bij het verlaten van het venster, na de rusttijd zonder dragover en bij loslaten. Een
  // onbekend formaat geeft een melding en verandert geen document; met een dialoog open blijven
  // dialoog en documenten staan; een IFC-bestand opent in een nieuw tabblad. Playwright kan geen
  // bestand uit het besturingssysteem slepen: dit zijn DragEvents met een echte DataTransfer. Zo'n
  // DataTransfer negeert `dropEffect`, dus de test kijkt of de app de sleep accepteert
  // (`preventDefault`, anders opent de browser het bestand zelf) en naar wat er daarna gebeurt.
  const overlay = page.locator('[data-ops-file-drop-overlay]');
  const dragged = (name: string, text: string) => page.evaluateHandle(([n, t]) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([t], n));
    return transfer;
  }, [name, text] as const);
  type Dragged = Awaited<ReturnType<typeof dragged>>;
  /** Stuur één sleep-event naar `selector`; geeft terug of de app het accepteerde (`preventDefault`). */
  const fire = (transfer: Dragged, type: string, selector = 'body') => transfer.evaluate((dataTransfer, [t, sel]) => {
    const event = new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer });
    document.querySelector(sel)!.dispatchEvent(event);
    return event.defaultPrevented;
  }, [type, selector] as const);
  const dragOverApp = async (transfer: Dragged) => {
    await fire(transfer, 'dragenter');
    return fire(transfer, 'dragover');
  };

  const pdf = await dragged('tekening.pdf', '%PDF-1.7');
  expect(await dragOverApp(pdf)).toBe(true);
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText('Drop to open');
  await expect(overlay).toContainText('Project file or import');
  // Verlaten: een verse dragover vlak ervoor, zodat niet de rusttijd (1,5 s) de laag weghaalt.
  await fire(pdf, 'dragover', '[data-ops-file-drop-overlay]');
  await fire(pdf, 'dragleave', '[data-ops-file-drop-overlay]');
  await expect(overlay).toBeHidden({ timeout: 1000 });
  // De rusttijd: blijft dragover uit (een gemiste dragleave), dan gaat de laag vanzelf weg.
  await dragOverApp(pdf);
  await expect(overlay).toBeVisible();
  await expect(overlay).toBeHidden({ timeout: 5000 });

  const beforeDrop = await state(page);
  await dragOverApp(pdf);
  await expect(overlay).toBeVisible();
  expect(await fire(pdf, 'drop', '[data-ops-file-drop-overlay]')).toBe(true);
  await expect(overlay).toBeHidden({ timeout: 1000 });
  const refused = page.locator('.ops-toast', { hasText: 'Not opened: tekening.pdf. The app only opens IFC, IFCX, XML, MPP, XER and CSV.' });
  await expect(refused).toBeVisible();
  expect((await state(page)).documentIds).toEqual(beforeDrop.documentIds);
  await refused.locator('[data-ops-toast-close]').click();

  // Met een dialoog open: geen laag. De app accepteert de sleep wel (anders opent de browser het
  // bestand zelf), en een drop zoals de desktopapp hem dan nog levert, laat dialoog en documenten staan.
  await page.locator('[data-ops-tabstrip] .ops-tabstrip-add').click();
  const dialog = page.locator('[data-ops-new-or-open-project-dialog]');
  await expect(dialog).toBeVisible();
  const ifc = await dragged('gesleept.ifc', planning);
  expect(await dragOverApp(ifc)).toBe(true);
  await expect(overlay).toBeHidden();
  await fire(ifc, 'drop');
  const blocked = page.locator('.ops-toast', { hasText: 'Not opened: gesleept.ifc. Close the open dialog first.' });
  await expect(blocked).toBeVisible();
  await expect(dialog).toBeVisible();
  expect((await state(page)).documentIds).toEqual(beforeDrop.documentIds);
  await blocked.locator('[data-ops-toast-close]').click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await dragOverApp(ifc);
  await expect(overlay).toBeVisible();
  await fire(ifc, 'drop', '[data-ops-file-drop-overlay]');
  await expect(overlay).toBeHidden({ timeout: 1000 });
  await expect.poll(() => state(page).then(s => s.documentIds.length)).toBe(beforeDrop.documentIds.length + 1);
  const afterDrop = await state(page);
  expect(afterDrop.activeDocumentId).not.toBe(beforeDrop.activeDocumentId);
  expect(afterDrop.tasks.length).toBeGreaterThan(0);
  await expect(page.locator('[data-ops-tabstrip]')).toContainText('gesleept');

  await page.evaluate(async (text) => {
    window.__OPS__!.store.setState((s) => { s.ui.featureFlags = { ...s.ui.featureFlags, ifcForeignContent: true }; });
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle('kantoor.ifc', { create: true });
    const writable = await handle.createWritable();
    await writable.write(text);
    await writable.close();
    Object.defineProperty(document, 'featurePolicy', { configurable: true, value: undefined });
    Object.defineProperty(window, 'showOpenFilePicker', {
      configurable: true, writable: true,
      value: async () => [await (await navigator.storage.getDirectory()).getFileHandle('kantoor.ifc')],
    });
  }, planning);
  const openButton = page.locator('button.ribbon-btn').filter({ hasText: /^(Open|Openen)$/ });
  const tabs = page.locator('[data-ops-tabstrip] [role="tab"]');
  const tabsBefore = await tabs.count();
  await openButton.click();
  await expect(tabs).toHaveCount(tabsBefore + 1);
  const kantoor = page.locator('[data-ops-tabstrip] [role="tab"]', { hasText: 'kantoor' });
  await expect(kantoor).toHaveAttribute('aria-selected', 'true');
  await page.evaluate(() => window.__OPS__!.store.getState().addTask({ name: 'Onopgeslagen in kantoor', manuallyScheduled: true }));
  const kantoorWork = await page.evaluate(() => window.__OPS__!.store.getState().tasks.map(t => t.name));
  await page.locator('[data-ops-tabstrip] [role="tab"]', { hasText: 'gesleept' }).click();
  await expect(kantoor).toHaveAttribute('aria-selected', 'false');
  await openButton.click();
  await expect(kantoor).toHaveAttribute('aria-selected', 'true');
  await expect(tabs).toHaveCount(tabsBefore + 1);
  const strip = page.locator('[data-ops-changed-on-disk]');
  await expect(strip).toHaveCount(0);
  expect(await page.evaluate(() => window.__OPS__!.store.getState().tasks.map(t => t.name))).toEqual(kantoorWork);
  expect(await page.evaluate(() => window.__OPS__!.store.getState().isDirty)).toBe(true);

  await page.evaluate(async (text) => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('kantoor.ifc');
    const writable = await handle.createWritable();
    await writable.write(`${text}\n`);
    await writable.close();
  }, planning);
  await page.locator('[data-ops-tabstrip] [role="tab"]', { hasText: 'gesleept' }).click();
  await openButton.click();
  await expect(kantoor).toHaveAttribute('aria-selected', 'true');
  await expect(tabs).toHaveCount(tabsBefore + 1);
  await expect(strip).toBeVisible();
  await expect(strip).toContainText('kantoor.ifc was changed outside this tab. This tab still shows the earlier version. Close this tab and open the file again to see the new version.');
  await expect(strip.locator('button')).toHaveCount(0);
  await expect(page.locator('.ops-toast', { hasText: 'was changed outside this tab' })).toHaveCount(0);
  await page.locator('[data-ops-tabstrip] [role="tab"]', { hasText: 'gesleept' }).click();
  await expect(strip).toHaveCount(0);
  await kantoor.click();
  await expect(strip).toBeVisible();
  expect(await page.evaluate(() => window.__OPS__!.store.getState().tasks.map(t => t.name))).toEqual(kantoorWork);
  await page.evaluate(() => window.__OPS__!.store.setState((s) => { s.ui.featureFlags = { ...s.ui.featureFlags, ifcForeignContent: false }; }));
});

test('Taak toevoegen selecteert, onthult en richt de nieuwe taak zonder zoomwijziging', async ({ page, ops: _ops }) => {
  const [firstId] = await seedProject(page, [
    { name: 'Bestaande taak', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 },
  ]);
  await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    s.setZoom(96);
    s.setUI({ showPropertiesPanel: false, rightPanelCollapsed: true });
  });
  const before = await state(page);

  await page.getByRole('button', { name: /(?:Taak toevoegen|New task at the bottom of the list)/ }).click();

  await expect.poll(() => state(page).then(s => s.tasks.length)).toBe(2);
  const after = await state(page);
  const created = after.tasks.at(-1)!;
  expect(after.selectedTaskIds).toEqual([created.id]);
  expect(after.view.zoom).toBe(before.view.zoom);
  await expect.poll(() => state(page).then(s => s.view.pendingFocusTaskId)).toBeNull();
  const name = page.locator('[data-ops-rail] input').first();
  await expect(name).toBeFocused();
  await expect(name).toHaveJSProperty('selectionStart', 0);
  await expect(name).toHaveJSProperty('selectionEnd', created.name.length);

  await page.keyboard.type('Directe naam');
  await page.keyboard.press('Enter');
  await expect.poll(() => state(page).then(s => s.tasks.find(task => task.id === created.id)?.name)).toBe('Directe naam');
  await expect(page.locator('[data-ops-rail]')).toBeVisible();

  // Ctrl+M is dezelfde gewone invoegroute: onder de selectie, geen inspectiemoment.
  await page.locator('[data-task-grid-surface-id="gantt-task-grid"] [data-grid-row-key="' + firstId + '"][data-grid-column-id="task.name"]').click();
  await page.keyboard.press('ControlOrMeta+m');
  await expect.poll(() => state(page).then(s => s.tasks.length)).toBe(3);
  const milestone = await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    const task = s.tasks.find(task => task.isMilestone)!;
    return { id: task.id, type: task.taskType, kind: task.milestoneKind, mandatory: task.mandatory ?? false,
      position: s.tasks.indexOf(task), selected: s.selectedTaskIds, zoom: s.view.zoom };
  });
  expect(milestone).toMatchObject({ type: 'USERDEFINED', kind: 'FINISH', mandatory: false, position: 1,
    selected: [milestone.id], zoom: before.view.zoom });
  await expect(name).toBeFocused();

  // Alleen de expliciete inspectiekeuze blijft een verplichte keuring.
  // De punthaak achter het label is een icoon (ui.dropdown); de knop zelf herken je aan zijn lint-icoon.
  await page.locator('.ribbon-btn').filter({ has: page.locator('[data-icon="task.milestone-menu"]') }).click();
  await page.getByRole('button', { name: 'Inspection point (mandatory)', exact: true }).click();
  await expect.poll(() => page.evaluate(() => {
    const t = window.__OPS__!.store.getState().tasks.find(t => t.mandatory);
    return t && [t.isMilestone, t.taskType, t.milestoneKind];
  })).toEqual([true, 'ATTENDANCE', 'FINISH']);
});

test('Ctrl+S via een handvat uit de bestandskiezer: schrijftoestemming gevraagd, duur gemeten, wijziging staat in het OPFS-bestand', async ({ page, ops: _ops }) => {
  test.setTimeout(120_000);
  const model = readFileSync(resolve('tests/fixtures/ifc-foreign/eigen-plus-model.ifc'), 'utf8');
  await page.evaluate(async (text) => {
    const store = window.__OPS__!.store;
    store.getState().setUI({ featureFlags: { ifcForeignContent: true }, foreignChangesQuestion: false });
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle('kiezer.ifc', { create: true });
    const writable = await handle.createWritable();
    await writable.write(text);
    await writable.close();
    Object.defineProperty(document, 'featurePolicy', { configurable: true, value: undefined });
    Object.defineProperty(window, 'showOpenFilePicker', {
      configurable: true, writable: true,
      value: async () => {
        const gekozen = await (await navigator.storage.getDirectory()).getFileHandle('kiezer.ifc');
        (window as unknown as { __gekozenHandvat: FileSystemHandle }).__gekozenHandvat = gekozen;
        return [gekozen];
      },
    });
  }, model);
  await page.locator('button.ribbon-btn').filter({ hasText: /^(Open|Openen)$/ }).click();
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().fileHandle?.name ?? null)).toBe('kiezer.ifc');

  await page.evaluate(() => {
    window.__OPS__!.store.getState().addTask({ name: 'Kiezerwijziging' });
    const w = window as unknown as {
      __permissionRequests: { name: string; mode?: string; gekozen: boolean }[];
      __gekozenHandvat: FileSystemHandle;
    };
    w.__permissionRequests = [];
    const proto = FileSystemHandle.prototype as unknown as {
      queryPermission: (opts?: FileSystemHandlePermissionDescriptor) => Promise<PermissionState>;
      requestPermission: (this: FileSystemHandle, opts?: FileSystemHandlePermissionDescriptor) => Promise<PermissionState>;
    };
    proto.queryPermission = async () => 'prompt';
    proto.requestPermission = async function (this: FileSystemHandle, opts?: FileSystemHandlePermissionDescriptor) {
      const gekozen = await this.isSameEntry(w.__gekozenHandvat);
      w.__permissionRequests.push({ name: this.name, mode: opts?.mode, gekozen });
      return gekozen && opts?.mode === 'readwrite' ? 'granted' : 'denied';
    };
  });
  const t0 = Date.now();
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().isDirty)).toBe(false);
  const duurMs = Date.now() - t0;
  const requests = await page.evaluate(() => (window as unknown as { __permissionRequests: { name: string; mode?: string; gekozen: boolean }[] }).__permissionRequests);
  expect(requests.length).toBeGreaterThan(0);
  expect(requests).toEqual(requests.map(() => ({ name: 'kiezer.ifc', mode: 'readwrite', gekozen: true })));
  const leesKiezer = () => page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle('kiezer.ifc');
    const namen: string[] = [];
    for await (const key of (root as unknown as { keys(): AsyncIterable<string> }).keys()) namen.push(key);
    return { tekst: new TextDecoder().decode(await (await handle.getFile()).arrayBuffer()), namen };
  });
  const saved = await leesKiezer();
  expect(saved.tekst).toContain('Kiezerwijziging');
  console.log(`Ctrl+S via kiezer-handvat: ${duurMs} ms, ${requests.length} toestemmingsvraag(en) (${requests.map(r => `${r.name} ${r.mode}`).join(', ')}), OPFS: ${saved.namen.join(', ')}`);
});

test('variant via document-plus: gewijzigde hoofdplanning eerst downloaden, daarna vervangen en ongedaan maken', async ({ page, ops: _ops }) => {
  test.setTimeout(60_000);
  const projectName = 'Brug ' + 'Ĳ'.repeat(250);
  const [id] = await seedProject(page, [
    { name: 'Eén ploeg', start: '2026-03-02', finish: '2026-03-06', durationDays: 5 },
  ], projectName);
  const main = await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    s.setViewStartDate('2026-03-02');
    s.setZoom(18);
    s.setScroll(0, 0);
    s.saveBaseline('Contract');
    return s.activeDocumentId;
  });
  const plus = page.locator('[data-ops-tabstrip] .ops-tabstrip-add');
  const rename = async (name: string) => {
    const point = await barPoint(page, id);
    await page.mouse.dblclick(point.x, point.y);
    const dialog = page.locator('[data-ops-task-dialog]');
    await dialog.locator('[data-ops-task-name]').fill(name);
    await dialog.locator('[data-ops-task-save]').click();
    await expect(dialog).toBeHidden();
  };
  await plus.click();
  await page.getByRole('button', { name: 'Create variant' }).click();
  const copy = await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    return { id: s.activeDocumentId, target: s.filePath, auto: s.autoSaveToFile, dirty: s.isDirty };
  });
  expect(copy).toEqual({ id: expect.any(String), target: null, auto: false, dirty: true });
  expect(copy.id).not.toBe(main);
  await page.evaluate(() => {
    Object.defineProperty(window, 'showDirectoryPicker', { configurable: true, value: () => { throw new Error('folder picker'); } });
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: () => { throw new Error('save picker'); } });
  });
  const closeVariant = async () => {
    await page.locator('.ops-tab-group').filter({ has: page.locator(`[data-ops-tab="${copy.id}"]`) }).locator('.ops-tab-close').click();
    await page.locator('[data-ops-close-choice="save"]').click();
  };
  const receipt = page.getByRole('checkbox', { name: /finished downloading/ });
  const confirmDownload = page.getByRole('button', { name: 'Mark as saved' });
  const dirty = () => page.evaluate(() => window.__OPS__!.store.getState().isDirty);
  const unconfirmed = page.waitForEvent('download');
  await closeVariant();
  await (await unconfirmed).delete();
  await expect(receipt).toBeVisible();
  await expect(confirmDownload).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-ops-close-dialog]')).toBeHidden();
  expect((await state(page)).activeDocumentId).toBe(copy.id);
  expect(await dirty()).toBe(true);
  const names = new Set<string>();
  const downloadVariant = async (shortcut: string, task: string) => {
    const downloaded = page.waitForEvent('download');
    if (shortcut !== 'close') await page.keyboard.press(shortcut);
    else await closeVariant();
    const file = await downloaded;
    expect(Buffer.byteLength(file.suggestedFilename())).toBeLessThanOrEqual(240);
    expect(file.suggestedFilename()).toMatch(/ \(variant 2\) - [a-z0-9]+\.ifc$/);
    expect(names.has(file.suggestedFilename())).toBe(false);
    names.add(file.suggestedFilename());
    await expect(receipt).toHaveAccessibleName(`I checked that “${file.suggestedFilename()}” finished downloading.`);
    expect(readFileSync((await file.path())!, 'utf8')).toContain(task);
    expect(await page.evaluate(() => window.__OPS__!.store.getState().fileHandle)).toBeNull();
    await expect(confirmDownload).toBeDisabled();
    expect(await dirty()).toBe(true);
    await receipt.check();
    await confirmDownload.click();
    if (shortcut !== 'close') await expect.poll(dirty).toBe(false);
    else await expect.poll(() => state(page).then(s => s.documentIds)).not.toContain(copy.id);
  };
  await downloadVariant('Control+Shift+s', 'IFCTASK');
  await rename('Twee ploegen');
  await page.evaluate(() => {
    document.documentElement.requestFullscreen = () => Promise.reject(new Error('Fullscreen denied'));
  });
  await page.locator('.ribbon-tab').filter({ hasText: /^View$/ }).click();
  await page.getByRole('button', { name: 'Presentation', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ui.presentationMode)).toBe(true);
  expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false);
  await downloadVariant('Control+s', 'Twee ploegen');
  await page.keyboard.press('F11');
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ui.presentationMode)).toBe(false);
  await page.locator('[data-ops-ribbon-tab="start"]').click();
  await page.locator(`[data-ops-tab="${main}"]`).click();
  expect((await state(page)).tasks[0].name).toBe('Eén ploeg');
  await rename('Nieuwe afspraak');
  await page.locator(`[data-ops-tab="${copy.id}"]`).click();
  const promote = page.getByRole('button', { name: 'Use as main schedule' });
  await plus.click();
  await promote.click();
  await expect(page.getByRole('alert')).toContainText('has changed since');
  await page.keyboard.press('Escape');
  expect((await state(page)).activeDocumentId).toBe(copy.id);
  await plus.click();
  await promote.click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Create backup' }).click();
  const saved = await download;
  expect(Buffer.byteLength(saved.suggestedFilename())).toBeLessThanOrEqual(240);
  expect(saved.suggestedFilename()).toMatch(/ - backup - [a-z0-9]+\.ifc$/);
  await expect(receipt).toHaveAccessibleName(`I checked that “${saved.suggestedFilename()}” finished downloading.`);
  await expect(promote).toBeDisabled();
  await page.getByRole('checkbox', { name: /finished downloading/ }).check();
  await promote.click();
  await expect.poll(() => state(page).then(s => s.activeDocumentId)).toBe(main);
  expect((await state(page)).tasks[0].name).toBe('Twee ploegen');
  expect(await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    return [s.project.name, s.isDirty, s.autoSaveToFile, s.baselines.map(b => b.name)];
  })).toEqual([projectName, true, false, ['Contract']]);
  await page.keyboard.press('Control+z');
  await expect.poll(() => state(page).then(s => s.tasks[0].name)).toBe('Nieuwe afspraak');
  await page.keyboard.press('Control+y');
  await expect.poll(() => state(page).then(s => s.tasks[0].name)).toBe('Twee ploegen');
  await page.locator(`[data-ops-tab="${copy.id}"]`).click();
  await rename('Drie ploegen');
  await downloadVariant('close', 'Drie ploegen');
  const chooser = page.waitForEvent('filechooser');
  await page.locator('button.ribbon-btn').filter({ hasText: /^Open$/ }).click();
  await (await chooser).setFiles({ name: saved.suggestedFilename(), mimeType: 'application/octet-stream', buffer: readFileSync((await saved.path())!) });
  await expect.poll(() => state(page).then(s => s.tasks[0].name)).toBe('Nieuwe afspraak');
  expect(await page.evaluate(() => window.__OPS__!.store.getState().baselines.map(b => b.name))).toEqual(['Contract']);
});
