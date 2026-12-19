import { expect, test, waitForOps } from './fixtures/ops';
import type { Page } from '@playwright/test';
import { completeTour, freshStart, startTourFromWelcome, tourStep, tutorialOffer } from './fixtures/onboarding';

const CATALOG = 'https://raw.githubusercontent.com/**';

async function catalogUnavailable(page: Page): Promise<void> {
  await page.route(CATALOG, route => route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' }));
}

const offer = tutorialOffer;
const answered = (page: Page) => page.evaluate(() => localStorage.getItem('ops-tutorialOfferAnswered'));
const pendingHelpSection = (page: Page) => page.evaluate(() => window.__OPS__!.store.getState().ui.pendingHelpSection);

async function pauseHelpAsset(page: Page, url: string): Promise<() => void> {
  let release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  await page.route(url, async route => { await ready; await route.continue(); });
  return release;
}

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

test('Ja zonder extensie en zonder catalogus → Help › Tutorials met een melding', async ({ page, ops }) => {
  ops.acceptError('Failed to load resource: the server responded with a status of 404');
  await catalogUnavailable(page);
  await freshStart(page);
  await startTourFromWelcome(page);
  await completeTour(page);

  const firstDocument = await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    const first = s.activeDocumentId;
    s.newDocument();
    return first;
  });
  const releaseManifest = await pauseHelpAsset(page, '**/docs/manifest.json');
  const releaseArticles = await pauseHelpAsset(page, '**/docs/*/*.md');
  try {
    await offer(page).getByRole('button', { name: /^(Yes|Ja)$/ }).click();
    await expect(offer(page)).toHaveCount(0);
    await expect(page.locator('.help-panel')).toBeVisible();
    await expect.poll(() => pendingHelpSection(page)).toBe('tutorials');
    await expect(page.getByRole('status').filter({ hasText: /Help › Tutorials/ })).toBeVisible();
    expect(await answered(page)).toBe('true');

    await page.locator('[data-ops-backstage-back]').click();
    await expect(page.locator('.help-panel')).toHaveCount(0);
    expect(await pendingHelpSection(page)).toBeNull();
    await page.locator(`[data-testid="document-tab"][data-ops-tab="${firstDocument}"]`).click();
    await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().activeDocumentId)).toBe(firstDocument);
    await expect(page.locator('.help-panel')).toHaveCount(0);

    await page.keyboard.press('F1');
    await expect(page.locator('.help-panel')).toBeVisible();
    releaseManifest();
    const install = page.locator('[data-help-section="kind-tutorial"] [data-help-install-tutorials]');
    await expect(install).toBeInViewport();
    expect(await pendingHelpSection(page)).toBeNull();
    releaseArticles();
    await expect(page.locator('.help-article-body')).toHaveAttribute('data-help-current', 'howto-relaties-leggen');
    await expect(page.locator('.help-article-body h1')).toHaveText('Adding relations');
    await expect(install).not.toBeFocused();
    expect(await pendingHelpSection(page)).toBeNull();
  } finally {
    releaseManifest();
    releaseArticles();
  }
});

test('Overslaan of Escape in de rondleiding → geen tutorialvraag', async ({ page, ops: _ops }) => {
  await catalogUnavailable(page);
  await freshStart(page);
  await startTourFromWelcome(page);
  await page.locator('[data-ops-tour-card]').getByRole('button', { name: /^(Skip|Overslaan)$/ }).click();
  await expect(page.locator('[data-ops-tour-card]')).toHaveCount(0);
  await expect(offer(page)).toHaveCount(0);

  await page.getByRole('button', { name: /^(File|Bestand)$/ }).click();
  await page.getByRole('button', { name: /^(Start tour|Rondleiding starten)$/ }).click();
  const card = page.locator('[data-ops-tour-card]');
  await expect(card).toBeVisible();
  await card.locator('.btn--primary').click();
  await expect.poll(() => tourStep(page)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await expect(offer(page)).toHaveCount(0);
  expect(await answered(page)).toBeNull();
});

test('Overslaan in het welkomstvenster → geen rondleiding en geen tutorialvraag', async ({ page, ops: _ops }) => {
  await catalogUnavailable(page);
  await freshStart(page);
  await page.locator('[data-ops-welcome-dialog]').getByRole('button', { name: /^(Skip|Overslaan)$/ }).click();
  await expect(page.locator('[data-ops-welcome-dialog]')).toHaveCount(0);
  await expect(page.locator('[data-ops-tour-card]')).toHaveCount(0);
  await expect(offer(page)).toHaveCount(0);
});

test('Nee → melding over Help › Tutorials, en de vraag komt niet opnieuw', async ({ page, ops: _ops }) => {
  await catalogUnavailable(page);
  await freshStart(page);
  await startTourFromWelcome(page);
  await completeTour(page);

  await offer(page).getByRole('button', { name: /^(No|Nee)$/ }).click();
  await expect(offer(page)).toHaveCount(0);
  const toast = page.getByRole('status').filter({ hasText: /Help › Tutorials/ });
  await expect(toast).toBeVisible();
  await expect(toast.locator('[data-ops-notification-action]')).toHaveText(/^(Open Help|Help openen)$/);
  expect(await answered(page)).toBe('true');

  await page.getByRole('button', { name: /^(File|Bestand)$/ }).click();
  await page.getByRole('button', { name: /^(Start tour|Rondleiding starten)$/ }).click();
  await expect(page.locator('[data-ops-tour-card]')).toBeVisible();
  await completeTour(page);
  await expect(offer(page)).toHaveCount(0);

  await page.reload();
  await waitForOps(page);
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ui.tutorialOfferAnswered)).toBe(true);
});

async function reachOffer(page: Page): Promise<void> {
  await freshStart(page);
  await startTourFromWelcome(page);
  await completeTour(page);
  await expect(offer(page)).toBeVisible();
}

async function countCatalogRequests(page: Page): Promise<() => number> {
  let n = 0;
  await page.route(CATALOG, route => { n++; return route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' }); });
  return () => n;
}

for (const target of ['Nee', 'kruisje'] as const) {
  test(`Enter op ${target} → Nee, niet Ja`, async ({ page, ops: _ops }) => {
    const catalogRequests = await countCatalogRequests(page);
    await reachOffer(page);
    const yes = offer(page).getByRole('button', { name: /^(Yes|Ja)$/ });
    const no = offer(page).getByRole('button', { name: /^(No|Nee)$/ });
    const close = offer(page).getByRole('button', { name: /^(Close|Sluiten)$/ });
    await expect(yes).toBeFocused();

    await page.keyboard.press('Shift+Tab');
    await expect(no).toBeFocused();
    if (target === 'kruisje') {
      await page.keyboard.press('Shift+Tab');
      await expect(close).toBeFocused();
    }
    await page.keyboard.press('Enter');

    await expect(offer(page)).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: /Help › Tutorials/ })
      .locator('[data-ops-notification-action]')).toHaveText(/^(Open Help|Help openen)$/);
    expect(catalogRequests()).toBe(0);
    expect(await page.evaluate(() => window.__OPS__!.store.getState().ui.backstageSection)).not.toBe('help');
    expect(await answered(page)).toBe('true');
  });
}

test('Enter zonder knopfocus = Ja (de standaardactie)', async ({ page, ops }) => {
  ops.acceptError('Failed to load resource: the server responded with a status of 404');
  ops.acceptError('[Help] Artikel "howto-relaties-leggen"');
  await page.route('**/docs/manifest.json', route => route.fulfill({ status: 200, json: {
    version: 2,
    articles: [{ id: 'howto-relaties-leggen', kind: 'howto', title: { nl: 'Relaties leggen', en: 'Adding relations' } }],
  } }));
  await page.route('**/docs/*/howto-relaties-leggen.md', route =>
    route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' }));
  const catalogRequests = await countCatalogRequests(page);
  await reachOffer(page);
  await offer(page).locator('#ops-tutorial-offer-question').click();
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BUTTON');
  await page.keyboard.press('Enter');
  await expect(offer(page)).toHaveCount(0);
  const install = page.locator('[data-help-section="kind-tutorial"] [data-help-install-tutorials]');
  await expect(install).toBeInViewport();
  await expect(page.locator('.help-article .backstage-empty')).toHaveText('Article not found.');
  await expect.poll(() => pendingHelpSection(page)).toBeNull();
  await expect(install).toBeFocused();
  expect(catalogRequests()).toBe(1);
});

test('catalogus antwoordt nooit → na de tijdslimiet Help › Tutorials met een melding', async ({ page, ops: _ops }) => {
  let requested!: () => void;
  const catalogRequested = new Promise<void>(r => { requested = r; });
  await page.route(CATALOG, () => { requested(); });
  await reachOffer(page);
  const releaseArticles = await pauseHelpAsset(page, '**/docs/*/*.md');

  await page.clock.install();
  await offer(page).getByRole('button', { name: /^(Yes|Ja)$/ }).click();
  await catalogRequested;
  await expect(offer(page).getByRole('status')).toBeVisible();
  await page.clock.runFor(20_000);

  await expect(offer(page)).toHaveCount(0);
  const install = page.locator('[data-help-section="kind-tutorial"] [data-help-install-tutorials]');
  try {
    await expect(install).toBeInViewport();
    await expect(page.getByRole('status').filter({ hasText: /Help › Tutorials/ })).toBeVisible();
    expect(await page.evaluate(() => window.__OPS__!.store.getState().catalogError)).toMatch(/20 s/);
    expect(await answered(page)).toBe('true');
    expect(await pendingHelpSection(page)).toBe('tutorials');
    await page.locator('[data-help-article="howto-taken-en-mijlpalen-toevoegen"]').click();
    await expect.poll(() => pendingHelpSection(page)).toBeNull();
    releaseArticles();
    await expect(page.locator('.help-article-body')).toHaveAttribute('data-help-current', 'howto-taken-en-mijlpalen-toevoegen');
    await expect(page.locator('.help-article-body h1')).toHaveText('Adding tasks and milestones');
    await expect(install).not.toBeFocused();
  } finally {
    releaseArticles();
  }
});

test('extensie-ZIP antwoordt nooit → na de stiltelimiet Help › Tutorials met een melding', async ({ page, ops }) => {
  ops.acceptError('Installeren vanuit catalogus mislukt');
  let requested!: () => void;
  const zipRequested = new Promise<void>(r => { requested = r; });
  await page.route(CATALOG, route => {
    if (route.request().url().endsWith('/tutorials.zip')) { requested(); return; }
    return route.fulfill({ status: 200, json: { version: '1', lastUpdated: '2026-09-28', extensions: [{
      id: 'tutorials', name: 'Tutorials', version: '1.0.0', author: 'Browserfixture', description: 'Tutorials',
      category: 'Other', tags: [], minAppVersion: '0.0.0', repository: 'https://example.invalid/tutorials',
      downloadUrl: 'https://raw.githubusercontent.com/fixture/tutorials.zip',
    }] } });
  });
  await reachOffer(page);

  await page.clock.install();
  await offer(page).getByRole('button', { name: /^(Yes|Ja)$/ }).click();
  await zipRequested;
  await expect(offer(page).getByRole('status')).toBeVisible();
  await page.clock.runFor(30_000);

  await expect(offer(page)).toHaveCount(0);
  await expect(page.locator('[data-help-section="kind-tutorial"] [data-help-install-tutorials]')).toBeInViewport();
  await expect(page.getByRole('status').filter({ hasText: /Help › Tutorials/ })).toBeVisible();
  expect(await page.evaluate(() => window.__OPS__!.store.getState().installedExtensions.tutorials)).toBeUndefined();
  expect(await answered(page)).toBe('true');
  await expect.poll(() => pendingHelpSection(page)).toBeNull();
  await expect(page.locator('[data-help-install-tutorials]')).toBeFocused();
});

test('trage Backstage: de stap Voorbeelden wacht op zijn anker en wordt niet overgeslagen', async ({ page, ops: _ops }) => {
  await catalogUnavailable(page);
  await page.route('**/src/components/backstage/Backstage.tsx*', async route => {
    await new Promise(resolve => setTimeout(resolve, 900));
    await route.continue();
  });
  await freshStart(page);
  await startTourFromWelcome(page);
  const titles: string[] = [];
  await completeTour(page, async () => {
    titles.push(await page.locator('[data-ops-tour-card] span.font-semibold').innerText());
  });
  expect(titles).toContain('Example projects');
  expect(titles[titles.length - 1]).toBe('Your feedback matters');
  await expect(offer(page)).toBeVisible();
});
