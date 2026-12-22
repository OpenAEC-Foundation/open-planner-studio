import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/ops';

const P6XML_MULTI = readFileSync(join(process.cwd(), 'tests/planning/fixtures/p6xml-genest-meerdere-projecten.xml'));
const APP = 'Open Planner Studio';

async function openMulti(page: Page): Promise<void> {
  const openButton = page.locator('button.ribbon-btn').filter({ hasText: /^(Open|Openen)$/ });
  const chooser = page.waitForEvent('filechooser');
  await openButton.click();
  await (await chooser).setFiles({ name: 'meerdere-projecten.xml', mimeType: 'application/xml', buffer: P6XML_MULTI });
  await expect(page.getByRole('tab', { name: 'Project B & bouw (B-BOUW)', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'Project C (C-AFBOUW)', exact: true })).toBeVisible();
}

async function renameActive(page: Page, from: string, to: string): Promise<void> {
  await page.locator('button.ribbon-tab').filter({ hasText: /^(Settings|Instellingen)$/ }).click();
  await page.locator('button.ribbon-btn').filter({ hasText: /^(Project\s+settings|Project\u00ad?instellingen)$/ }).click();
  const dialog = page.locator('[data-ops-project-dialog="info"]');
  await expect(dialog).toBeVisible();
  const nameField = dialog.locator('[data-ops-project-name]');
  await expect(nameField).toHaveValue(from);
  await nameField.press('ControlOrMeta+A');
  await nameField.press('Backspace');
  await nameField.pressSequentially(to);
  await expect(nameField).toHaveValue(to);
  await dialog.locator('[data-ops-project-primary]').click();
  await expect(dialog).toHaveCount(0);
}

test('P6 XML: tabblad, titelbalk, venstertitel en sluitdialoog "Naam (code)"; Projectinfo alleen de naam',
  async ({ page, ops: _ops }) => {
    await openMulti(page);
    const tabB = page.getByRole('tab', { name: 'Project B & bouw (B-BOUW)', exact: true });
    const tabC = page.getByRole('tab', { name: 'Project C (C-AFBOUW)', exact: true });
    await expect(page.locator('[data-ops-title-file-name]')).toHaveText('Project B & bouw (B-BOUW)');
    await expect(page).toHaveTitle(`Project B & bouw (B-BOUW) — ${APP}`);

    await renameActive(page, 'Project B & bouw', 'Nieuwe naam');

    const renamed = page.getByRole('tab', { name: 'Nieuwe naam (B-BOUW)', exact: true });
    await expect(renamed).toBeVisible();
    await expect(renamed).toHaveAttribute('aria-selected', 'true');
    await expect(tabB).toHaveCount(0);
    await expect(tabC).toBeVisible();
    await expect(page.locator('[data-ops-title-file-name]')).toHaveText('* Nieuwe naam (B-BOUW)');
    await expect(page).toHaveTitle(`* Nieuwe naam (B-BOUW) — ${APP}`);
    expect(await page.evaluate(() => {
      const p = window.__OPS__!.store.getState().project;
      return [p.name, p.p6ProjectCode];
    })).toEqual(['Nieuwe naam', 'B-BOUW']);

    await page.locator('button.ribbon-btn').filter({ hasText: /^(Project\s+settings|Project\u00ad?instellingen)$/ }).click();
    const dialog = page.locator('[data-ops-project-dialog="info"]');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[data-ops-project-name]')).toHaveValue('Nieuwe naam');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    const closeB = page.getByRole('button', { name: /^(Close|Sluiten) Nieuwe naam \(B-BOUW\)$/ });
    const closeDialog = page.locator('[data-ops-close-dialog]');
    await closeB.click();
    await expect(closeDialog).toBeVisible();
    await expect(closeDialog).toContainText("'Nieuwe naam (B-BOUW)'");
    await closeDialog.getByRole('button', { name: /^(Cancel|Annuleren)$/ }).click();
    await expect(closeDialog).toHaveCount(0);
    await expect(renamed).toBeVisible();

    await tabC.click();
    await expect(tabC).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveTitle(/^(\* )?Project C \(C-AFBOUW\) — Open Planner Studio$/);
    await closeB.click();
    await expect(closeDialog).toBeVisible();
    await expect(closeDialog).toContainText("'Nieuwe naam (B-BOUW)'");
    await closeDialog.getByRole('button', { name: /^(Cancel|Annuleren)$/ }).click();
    await expect(closeDialog).toHaveCount(0);
    await expect(renamed).toBeVisible();
  });

test('P6 XML: rapportkop en PDF-naam dragen "Naam (code)"', async ({ page, ops: _ops }) => {
  await openMulti(page);
  await page.getByRole('tab', { name: 'Project C (C-AFBOUW)', exact: true }).click();
  await page.getByRole('button', { name: /^(Report|Rapport)$/ }).click();
  const page0 = page.locator('[data-report-page-svg="0"]');
  await expect(page0).toBeVisible();
  await expect(page0.locator('text', { hasText: /^Project C \(C-AFBOUW\)$/ }).first()).toBeAttached();

  const download = page.waitForEvent('download');
  await page.locator('[data-rs-export]').click();
  expect((await download).suggestedFilename()).toBe('Project C (C-AFBOUW)-schedule.pdf');
});

test('P6 XML: open projecten en dubbelboeking per taak met Naam (code)', async ({ page, ops: _ops }) => {
  await openMulti(page);
  const tabB = page.getByRole('tab', { name: 'Project B & bouw (B-BOUW)' });
  const tabC = page.getByRole('tab', { name: 'Project C (C-AFBOUW)' });
  const { companyId, crane, otherCrane } = await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    const companyId = s.addCompany('Codebibliotheek');
    const resource = { name: 'Codekraan', type: 'LABOR' as const, description: '', maxUnits: 1 };
    const crane = s.addPoolResource(companyId, resource)!;
    const otherCrane = s.addPoolResource(companyId, resource)!;
    s.bindProjectToCompany(companyId);
    const copy = s.addLibraryResourceToProject(companyId, crane);
    const id = s.addTask({ name: 'Montage', manuallyScheduled: true });
    const task = window.__OPS__!.store.getState().tasks.find(t => t.id === id)!;
    s.updateTask(id, { time: { ...task.time, scheduleStart: '2026-06-01', scheduleFinish: '2026-06-03',
      scheduleDuration: 3, durationMinutes: 3 * 8 * 60 } });
    s.assignResource(id, copy.resourceId!, 1);
    s.runCPM();
    return { companyId, crane, otherCrane };
  });
  await tabC.click();
  await page.evaluate(({ companyId, crane, otherCrane }) => {
    const s = window.__OPS__!.store.getState();
    s.bindProjectToCompany(companyId);
    const shared = s.addLibraryResourceToProject(companyId, crane).resourceId!;
    const separate = s.addLibraryResourceToProject(companyId, otherCrane).resourceId!;
    const tasks = s.tasks.filter(t => t.wbsCode === 'C1000' || t.wbsCode === 'C1010');
    for (const task of tasks) s.assignResource(task.id, shared, 1);
    s.assignResource(tasks[0].id, separate, 1);
    s.runCPM();
  }, { companyId, crane, otherCrane });

  const openOccupancy = async () => {
    for (const close of await page.locator("[data-ops-toast-close]").all()) await close.click();
    await page.locator('button.ribbon-tab').filter({ hasText: /^Resources$/ }).click();
    await page.locator('[data-ops-ribbon-item="openResourcePanel"]').click();
    await page.locator('[data-ops-occupancy-view-button]').click();
  };
  await openOccupancy();
  const row = page.locator(`[data-ops-occupancy-row="${crane}"]`);
  await expect(page.locator('[data-ops-occupancy-row]')).toHaveCount(2);
  await expect(page.locator(`[data-ops-occupancy-row="${otherCrane}"] .rt-side .rp-bad`)).toHaveCount(0);
  await expect(row.locator('.rt-side .rp-bad')).toBeVisible();
  const sources = page.locator('.rp-scope');
  await expect(sources).toContainText('Project B & bouw (B-BOUW)');
  await expect(sources).toContainText('Project C (C-AFBOUW)');
  await expect(sources).not.toContainText(/Excluded|Niet meegeteld/);
  await row.locator('.rt-side .rp-bad').click();
  const details = page.locator(`.rp-bookings`);
  await expect(details).toContainText('Project B & bouw (B-BOUW)');
  await expect(details.getByRole('button', { name: /Afbouw ·/ })).toBeVisible();
  await expect(details.getByRole('button', { name: /Oplevering ·/ })).toHaveCount(0);
  const nextShortage = page.locator('.rp-jump .rp-icon').last();
  await nextShortage.click();
  await expect(details.getByRole('button', { name: /Afbouw ·/ })).toBeVisible();
  await nextShortage.click();
  await expect(details.getByRole('button', { name: /Oplevering ·/ })).toBeVisible();
  await expect(details.getByRole('button', { name: /Afbouw ·/ })).toHaveCount(0);
  await details.getByRole('button', { name: /Montage ·/ }).click();
  await expect(tabB).toHaveAttribute('aria-selected', 'true');
  const name = page.locator('[data-ops-task-dialog] [data-ops-task-name]');
  await expect(name).toHaveValue('Montage');
  await name.fill('Montage gevel');
  await page.locator('[data-ops-task-save]').click();

  await page.locator('.ops-tabstrip-menu').click();
  const cards = page.locator('[data-ops-overview-card]');
  await expect(cards.filter({ hasText: 'B-BOUW' })).toContainText(/20-04-2026|04-20-2026|2026-04-20/);
  await expect(cards.filter({ hasText: 'B-BOUW' })).toContainText(/46[.,]4%/);
  await expect(cards.filter({ hasText: 'C-AFBOUW' })).toContainText('0%');
  await expect(cards.filter({ hasText: 'C-AFBOUW' })).toContainText(/Status date: —|Statusdatum: —/);
  await cards.filter({ hasText: 'C-AFBOUW' }).click();
  await expect(tabC).toHaveAttribute('aria-selected', 'true');
  await openOccupancy();
  await expect(details.getByRole('button', { name: /Montage gevel ·/ })).toBeVisible();

  await details.getByRole('button', { name: /Montage gevel ·/ }).click();
  await page.locator('[data-ops-task-save]').click();
  await page.evaluate(() => window.__OPS__!.store.getState().setFilePath('/North/Phase.ifc'));
  await tabC.click();
  await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    s.setFilePath('/South/Phase.ifc');
    s.updateTask(s.tasks.find(task => task.wbsCode === 'C1000')!.id, { name: 'Montage gevel' });
    s.runCPM();
  });
  await openOccupancy();
  await page.locator('.rp-jump .rp-icon').first().click();
  await expect(details.getByText('/South/Phase.ifc', { exact: true }).first()).toBeVisible();
  await expect(details.getByRole('button', { name: /South.*Montage gevel ·/ })).toBeVisible();
  await details.getByRole('button', { name: /North.*Montage gevel ·/ }).click();
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().filePath)).toBe('/North/Phase.ifc');
  await page.locator('[data-ops-task-save]').click();
  await page.locator('.ops-tabstrip-menu').click();
  await cards.filter({ hasText: '/South/Phase.ifc' }).click();
  await openOccupancy();
  await page.getByRole('button', { name: /^(Close|Sluiten) Phase$/ }).first().click();
  await page.locator('[data-ops-close-choice="discard"]').click();
  await expect(page.getByRole('tab', { name: 'Phase' })).toHaveCount(1);
  await expect(sources).not.toContainText('North');
  await expect(sources).toContainText('Phase');
  await expect(row.locator('.rt-side .rp-bad')).toHaveCount(0);
});

test('P6 XML: het herstelvenster noemt de documenten "Naam (code)", ook na hernoemen', async ({ page, ops: _ops }) => {
  test.setTimeout(90_000);
  await openMulti(page);
  await renameActive(page, 'Project B & bouw', 'Hersteld hal');
  await expect(page.getByRole('tab', { name: 'Hersteld hal (B-BOUW)', exact: true })).toBeVisible();

  await expect.poll(() => page.evaluate(() => new Promise<boolean>((resolve) => {
    const request = indexedDB.open('ops-recovery');
    request.onerror = () => resolve(false);
    request.onsuccess = () => {
      const db = request.result;
      if (![...db.objectStoreNames].includes('records')) { db.close(); resolve(false); return; }
      const all = db.transaction('records', 'readonly').objectStore('records').getAll();
      all.onsuccess = () => {
        db.close();
        const records = all.result as Array<{ kind: string; ifc?: string }>;
        resolve(records.some(r => r.kind === 'doc' && typeof r.ifc === 'string' && r.ifc.includes('Hersteld hal')
          && r.ifc.includes("'P6ProjectCode'")));
      };
      all.onerror = () => { db.close(); resolve(false); };
    };
  })), { timeout: 30_000, intervals: [500] }).toBe(true);

  await page.evaluate(() => localStorage.setItem('ops-welcomeSeen', 'true'));
  page.on('dialog', d => { void d.accept(); });
  await page.reload();
  const recovery = page.locator('[data-ops-recovery-dialog]');
  await expect(recovery).toBeVisible({ timeout: 15_000 });
  await expect(recovery).toContainText('Hersteld hal (B-BOUW)');
  await expect(recovery).toContainText('Project C (C-AFBOUW)');
  await recovery.getByRole('button', { name: /^(Restore|Herstellen)$/ }).click();
  await expect(recovery).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Hersteld hal (B-BOUW)', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Project C (C-AFBOUW)', exact: true })).toBeVisible();
});
