import { readFile } from 'node:fs/promises';
import { expect, test } from './fixtures/ops';

test('AutoSave staat bovenin, is voor een naamloos project uitgeschakeld en wisselt per document', async ({ page, ops }) => {
  test.setTimeout(45_000);
  const toggle = page.locator('[data-ops-autosave]');
  await expect(toggle).toBeVisible();
  await expect(toggle).toBeDisabled();
  await expect(toggle).toHaveAttribute('title', /Save this project first/);

  const docA = await page.evaluate(async () => {
    const s = window.__OPS__!.store.getState();
    const onDisk = await (await fetch('/examples/10-villa-wassenaar.ifc')).blob();
    window.__OPS__!.store.setState({
      filePath: 'autosave-browser.ifc',
      fileHandle: {
        queryPermission: async () => 'granted',
        getFile: async () => new File([onDisk], 'autosave-browser.ifc'),
        createWritable: async () => { throw new Error('test: doel verdwenen'); },
      },
      isDirty: true,
    } as never);
    return s.activeDocumentId;
  });
  await expect(toggle).toBeEnabled();
  ops.acceptError(/Werkelijke AutoSave mislukt:.*AutoSaveTargetUnavailableError/);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().autoSaveToFile)).toBe(true);

  const notice = page.locator('.ops-toast').filter({ hasText: 'Auto-save failed: the existing project file is not writable.' });
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().isDirty)).toBe(true);
  for (const [locale, text] of [
    ['nl', 'Automatisch opslaan mislukt: het bestaande projectbestand is niet schrijfbaar.'],
    ['en', 'Auto-save failed: the existing project file is not writable.'],
  ]) {
    await page.evaluate(async language => {
      const localePath = '/src/i18n/config.ts';
      const { setLocale } = await import(/* @vite-ignore */ localePath);
      await setLocale(language);
    }, locale);
    await expect(page.locator('.ops-toast').filter({ hasText: text })).toBeVisible();
  }

  const docB = await page.evaluate(() => window.__OPS__!.store.getState().newDocument());
  await expect(toggle).toBeDisabled();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');

  await page.locator(`[data-testid="document-tab"][data-ops-tab="${docA}"]`).click();
  await expect(toggle).toBeEnabled();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().activeDocumentId)).toBe(docA);
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().autoSaveToFile)).toBe(false);

  await page.locator(`[data-testid="document-tab"][data-ops-tab="${docB}"]`).click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');

  await page.locator(`[data-ops-tab="${docA}"]`).click();
  await page.evaluate(() => window.__OPS__!.store.setState({ isDirty: false }));
  const offer = page.getByRole('dialog').filter({ hasText: 'You often turn on AutoSave' });
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(offer).toHaveCount(0);
  await toggle.click();
  await toggle.click();
  await offer.getByRole('button', { name: 'Turn on by default' }).click();
  await expect(offer).toHaveCount(0);
  await page.locator(`[data-ops-tab="${docB}"]`).click();
  await expect(toggle).not.toBeChecked();
  await page.locator('[data-ops-tabstrip] .ops-tabstrip-add').click();
  await page.locator('[data-ops-new-project-choice]').click();
  await page.locator('[data-ops-project-name]').fill('Default AutoSave');
  await page.locator('[data-ops-project-primary]').click();
  await expect(toggle).toBeChecked();
  await expect(toggle).toHaveAttribute('title', /first save/);
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();

  await page.getByTitle('App settings', { exact: true }).click();
  await page.locator('[data-ops-settings-group="workspace"]').click();
  const preference = page.locator('[data-ops-setting="autoSaveByDefault"]').getByRole('checkbox');
  await expect(preference).toBeChecked();
  await preference.uncheck();
  await page.keyboard.press('Escape');
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await page.locator(`[data-ops-tab="${docA}"]`).click();
  await toggle.click();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(offer).toHaveCount(0);
});

test('Na afwijzen blijft de vraag weg en de instelling werkt na herstart op een geopend IFC-bestand', async ({ page, ops: _ops }) => {
  test.setTimeout(45_000);
  const toggle = page.locator('[data-ops-autosave]');
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const fileHandle = await root.getFileHandle('first.ifc', { create: true });
    window.__OPS__!.store.setState(s => {
      s.fileHandle = fileHandle;
      s.project.ifcSchemaUnconfirmed = 'IFC4';
    });
  });
  for (let i = 0; i < 3; i++) {
    if (i > 0) await toggle.click();
    await toggle.click();
    await expect(toggle).toBeChecked();
  }
  const question = page.locator('[data-ops-ifc-schema-question]');
  await page.keyboard.press('Control+s');
  await expect(question).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await page.getByRole('button', { name: 'No thanks' }).click();
  await expect(toggle).toBeChecked();
  await page.getByTitle('App settings', { exact: true }).click();
  await page.locator('[data-ops-settings-group="workspace"]').click();
  const preference = page.locator('[data-ops-setting="autoSaveByDefault"]').getByRole('checkbox');
  await expect(preference).not.toBeChecked();
  await preference.check();
  await page.keyboard.press('Escape');
  await page.reload();
  await page.locator('[data-ops-welcome-dialog]').getByRole('button', { name: 'Skip' }).click();
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();

  await page.evaluate(async text => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle('autosave.ifc', { create: true });
    const output = await handle.createWritable();
    await output.write(text);
    await output.close();
    Object.defineProperty(document, 'featurePolicy', { configurable: true, value: undefined });
    Object.defineProperty(window, 'showOpenFilePicker', { configurable: true, value: async () => [handle] });
  }, await readFile('public/examples/10-villa-wassenaar.ifc', 'utf8'));
  await page.locator('button.ribbon-btn').filter({ hasText: /^Open$/ }).click();
  await expect(toggle).toBeChecked();
  await expect(toggle).toHaveAttribute('title', /permission/);
  await page.getByRole('button', { name: 'File', exact: true }).first().click();
  await page.locator('.backstage-sidebar').getByRole('button', { name: 'Project settings', exact: true }).click();
  await page.locator('[data-ops-project-name]').fill('Saved automatically');
  await page.locator('[data-ops-project-info-actions]').getByRole('button', { name: 'Apply' }).click();
  await expect.poll(() => page.evaluate(async () => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('autosave.ifc');
    return (await (await handle.getFile()).text()).includes('Saved automatically');
  }), { timeout: 15_000 }).toBe(true);
  await page.getByTitle('App settings', { exact: true }).click();
  await page.locator('[data-ops-settings-group="workspace"]').click();
  await preference.uncheck();
  await page.keyboard.press('Escape');
  await toggle.click();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(page.getByRole('button', { name: 'No thanks' })).toHaveCount(0);
});
