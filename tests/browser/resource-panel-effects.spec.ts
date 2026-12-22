import { expect, test } from './fixtures/ops';

async function setupLinkedProject(page: import('@playwright/test').Page): Promise<void> {
  await page.evaluate(() => {
    const store = window.__OPS__!.store.getState();
    const companyId = store.addCompany('Browserbibliotheek');
    store.setProject({ companyId });
    store.setUI({
      activeRibbonTab: 'resources',
      showResourcePanel: false,
      resourcePanelDocked: false,
      resourcesView: 'company',
      pendingNewResource: false,
    });
  });
}

test('resource panel: reset op mount maar niet na een handmatige weergavekeuze', async ({ page, ops: _ops }) => {
  await setupLinkedProject(page);
  await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    s.addPoolResource(s.project.companyId!, { name: 'Bibliotheekploeg', type: 'LABOR', description: '', maxUnits: 2 });
  });
  await expect.poll(() => page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    return s.pools[s.project.companyId!].resources.length;
  })).toBe(1);
  await page.getByTitle(/Open the full resource panel|volledige resourcepaneel/i).click();
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ui.resourcesView))
    .toBe('project');

  await page.locator('[data-ops-occupancy-view-button]').click();
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ui.resourcesView))
    .toBe('occupancy');
  await page.evaluate(() => window.__OPS__!.store.getState().setProject({ name: 'Onverwante hertekening' }));
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ui.resourcesView))
    .toBe('occupancy');
});

test('resource panel: pending-new opent één gefocuste draft en viewwissels ruimen alleen de oude variant op', async ({ page, ops: _ops }) => {
  await setupLinkedProject(page);

  await page.getByRole('button', { name: /^(New resource|Nieuwe resource)$/ }).click();
  const draft = page.locator('[data-ops-pending-new-row]');
  await expect(draft).toHaveCount(1);
  await expect(draft.getByPlaceholder(/^(Name|Naam)$/)).toBeFocused();
  const units = draft.locator('[data-ops-grid-cell="__draft:maxUnits"]');
  await expect(units).toHaveValue('1');
  await units.click();
  await page.keyboard.type('2');
  await expect(units).toHaveValue('2');
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ui.pendingNewResource))
    .toBe(false);

  await page.locator('[data-ops-ribbon-item="newResource"]').click();
  await expect(draft).toHaveCount(1);
  await expect(draft.getByPlaceholder(/^(Name|Naam)$/)).toBeFocused();

  await page.locator('[data-ops-occupancy-view-button]').click();
  await expect(draft).toHaveCount(0);
  await page.locator('.rp-tools .rp-tabs button').first().click();
  await page.locator('[data-ops-resource-add]').click();
  await expect(draft).toHaveCount(1);

  await page.evaluate(() => {
    const store = window.__OPS__!.store.getState();
    store.renameCompany(store.project.companyId!, 'Browserbibliotheek hernoemd');
  });
  await expect(draft).toHaveCount(1);

  await page.locator('[data-ops-occupancy-view-button]').click();
  await expect(draft).toHaveCount(0);
  await page.locator('.rp-tools .rp-tabs button').first().click();
  await expect(draft).toHaveCount(0);
});
