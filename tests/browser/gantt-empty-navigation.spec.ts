import type { Page } from '@playwright/test';
import { expect, state, test } from './fixtures/ops';

async function primaryCanvasBounds(page: Page) {
  const bounds = await page.getByTestId('gantt-primary-canvas').boundingBox();
  expect(bounds).not.toBeNull();
  return bounds!;
}

test('Gantt viewport: een lege kalender blijft zoomen en naar een verre feestdag pannen', async ({ page, ops: _ops }) => {
  await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    s.setCalendar({
      ...s.calendar,
      holidays: [{ name: 'Eerste kerstdag', startDate: '2030-12-25', endDate: '2030-12-25' }],
    });
    s.setViewStartDate('2026-01-01');
    s.setZoom(100);
    s.setScroll(0, 0);
    s.setUI({ scrollMode: 'position', positionDivision: 'left-right' });
  });

  const bounds = await primaryCanvasBounds(page);
  await page.mouse.move(bounds.x + bounds.width * 0.8, bounds.y + bounds.height * 0.2);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -200);
  await page.keyboard.up('Control');
  await expect.poll(() => state(page).then(snapshot => snapshot.view.zoom)).toBeGreaterThan(100);

  await page.mouse.move(bounds.x + bounds.width * 0.8, bounds.y + bounds.height * 0.6);
  await page.mouse.wheel(0, 200_000);

  await expect.poll(() => state(page).then(snapshot => snapshot.view.scrollX)).toBeGreaterThan(150_000);

  const viewport = () => state(page).then(({ view }) => ({ zoom: view.zoom, scrollX: view.scrollX, scrollY: view.scrollY }));
  const panned = await viewport();
  const startBefore = await page.evaluate(() => window.__OPS__!.store.getState().project.startDate);
  await page.locator('[data-ops-ribbon-tab="planning"]').click();
  await page.locator('[data-ops-ribbon-item="moveProject"]').click();
  const dialog = page.locator('[data-ops-move-project-dialog]');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('group', { name: /^(New project start|Nieuwe projectstart)$/ }).locator('input').first().click();
  const [year, month, day] = startBefore.slice(0, 10).split('-').map(Number);
  const weekLater = new Date(Date.UTC(year, month - 1, day + 7)).toISOString().slice(0, 10);
  await page.keyboard.type(weekLater.split('-').reverse().join(''));
  await page.keyboard.press('Tab');
  await dialog.getByRole('button', { name: /^(Calculate preview|Voorbeeld berekenen)$/ }).click();
  await dialog.getByRole('button', { name: /^(Move|Verplaatsen)$/ }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().project.startDate)).not.toBe(startBefore);
  await expect.poll(() => state(page).then(snapshot => snapshot.view.pendingFit)).toBe(false);
  expect(await viewport()).toEqual(panned);

  await page.locator('[data-tour-anchor="status-bar"] [data-ops-status-zoom="fit"]').click();
  await expect.poll(viewport).toEqual({ zoom: 30, scrollX: 0, scrollY: 0 });
});
