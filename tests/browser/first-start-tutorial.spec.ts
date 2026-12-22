import { expect, test } from './fixtures/ops';
import type { Page } from '@playwright/test';
import { completeTour, freshStart, startTourFromWelcome,  tutorialOffer } from './fixtures/onboarding';

const CATALOG = 'https://raw.githubusercontent.com/**';

async function catalogUnavailable(page: Page): Promise<void> {
  await page.route(CATALOG, route => route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' }));
}

const offer = tutorialOffer;
const answered = (page: Page) => page.evaluate(() => localStorage.getItem('ops-tutorialOfferAnswered'));

test('voltooide rondleiding → tutorialvraag; Ja met een geïnstalleerde tutorials-extensie start tutorial 1', async ({ page, ops: _ops }) => {
  await page.route(CATALOG, route => route.fulfill({ json: { version: '1', lastUpdated: '2026-09-28', extensions: [] } }));
  await page.evaluate(async () => {
    await window.__OPS__!.extensions.installFromCode({
      id: 'tutorials', name: 'Tutorials', version: '1.0.0', apiVersion: '1.4', minAppVersion: '0.0.0',
      author: 'Browserfixture', description: '', category: 'Other', main: 'main.js', permissions: ['help', 'events'],
    }, `
      const sdk = require('open-planner-studio');
      module.exports = { onLoad(api) {
        api.help.registerArticles([{ id: 'tut-1-eerste-planning', kind: 'tutorial', order: 1,
          title: { nl: 'Je eerste planning', en: 'Your first schedule' }, body: { nl: '# Tutorial', en: '# Tutorial' } }]);
        api.events.on(sdk.hostEvents.tutorialRequested, (d) => {
          if (!d || d.extensionId !== 'tutorials') return;
          api.help.startGuide({ id: d.tutorialId, title: { nl: 'Je eerste planning', en: 'Your first schedule' },
            steps: [{ id: 'eerste', body: { nl: 'Klik op Nieuw.', en: 'Click New.' } }] });
        });
      } };`);
  });
  await freshStart(page);
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().installedExtensions.tutorials?.status)).toBe('enabled');

  await startTourFromWelcome(page);
  await completeTour(page);

  await expect(offer(page)).toBeVisible();
  await offer(page).getByRole('button', { name: /^(Yes|Ja)$/ }).click();

  await expect(offer(page)).toHaveCount(0);
  await expect(page.locator('[data-ops-guide-panel="tut-1-eerste-planning"]')).toBeVisible();
  expect(await answered(page)).toBe('true');

  await page.evaluate(async () => {
    const updatePath = '/src/hooks/useUpdateCheck.ts';
    const { openUpdateDialogWhenIdle } = await import(/* @vite-ignore */ updatePath);
    openUpdateDialogWhenIdle();
  });
  expect(await page.evaluate(() => window.__OPS__!.store.getState().ui.showUpdateDialog)).toBe(false);
  const update = page.getByRole('dialog').filter({ hasText: /Software[- ]update/ });
  await expect(update).toHaveCount(0);
  await page.locator('[data-ops-guide-action="close"]').click();
  await expect(page.locator('[data-ops-guide-panel]')).toHaveCount(0);
  await expect(update).toBeVisible();
  await update.getByRole('button', { name: /^(Close|Sluiten)$/ }).first().click();
  await expect(update).toHaveCount(0);
});

