import type { Page } from '@playwright/test';
import { expect, seedProject, test } from './fixtures/ops';

const taskCount = (page: Page) => page.evaluate(() => window.__OPS__!.store.getState().tasks.length);
const uiState = (page: Page) => page.evaluate(() => window.__OPS__!.store.getState().ui);
const selectedIds = (page: Page) => page.evaluate(() => window.__OPS__!.store.getState().selectedTaskIds);
const hasTask = (page: Page, id: string) => page.evaluate(
  (taskId) => window.__OPS__!.store.getState().tasks.some(t => t.id === taskId), id,
);

async function seedTwoSelectA(page: Page): Promise<string> {
  const ids = await seedProject(page, [
    { name: 'A', start: '2026-06-01', finish: '2026-06-02', durationDays: 2 },
    { name: 'B', start: '2026-06-03', finish: '2026-06-05', durationDays: 3 },
  ]);
  await page.evaluate((id) => window.__OPS__!.store.getState().selectTask(id), ids[0]!);
  return ids[0]!;
}

async function openFullResourcePanel(page: Page): Promise<void> {
  await page.locator('[data-ops-ribbon-tab="resources"]').click();
  await page.locator('[data-ops-ribbon-item="openResourcePanel"]').click();
  await expect.poll(() => uiState(page).then(ui => ui.showResourcePanel && !ui.resourcePanelDocked)).toBe(true);
}

const deleteBtn = (page: Page) => page.locator('[data-ops-ribbon-item="delete"]');
const dissolveBtn = (page: Page) => page.locator('[data-ops-ribbon-item="dissolve"]');
const nameCell = (page: Page, taskId: string) => page.locator(
  `[data-task-grid-surface-id="gantt-task-grid"] [data-grid-data-row="true"][data-grid-row-key="${taskId}"] [data-grid-data-cell="true"][data-grid-column-id="task.name"]`,
);
const contextItem = (page: Page, label: RegExp) => page.locator('[data-ops-context-menu] button', { hasText: label });
const contextDelete = (page: Page) => contextItem(page, /^(Delete|Verwijderen)$/);
const contextDissolve = (page: Page) => contextItem(page, /^(Dissolve \(keep chain\)|Dissolve \(keten behouden\))$/);

for (const tab of ['start', 'table'] as const) {
  test(`volledig resourcepaneel open, tabblad ${tab}: Verwijderen en Dissolve staan uit en verwijderen niets`, async ({ page, ops: _ops }) => {
    const idA = await seedTwoSelectA(page);
    await openFullResourcePanel(page);
    await page.locator(`[data-ops-ribbon-tab="${tab}"]`).click();

    await expect.poll(() => uiState(page).then(ui => (
      ui.showResourcePanel && !ui.resourcePanelDocked && ui.activeRibbonTab === tab
    ))).toBe(true);
    expect(await selectedIds(page)).toEqual([idA]);

    await expect(deleteBtn(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(dissolveBtn(page)).toHaveAttribute('aria-disabled', 'true');

    await deleteBtn(page).click({ force: true });
    await dissolveBtn(page).click({ force: true });
    expect(await taskCount(page)).toBe(2);
    expect(await hasTask(page, idA)).toBe(true);

    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Delete');
    await page.keyboard.press('Backspace');
    expect(await taskCount(page)).toBe(2);
  });
}

test('zonder volledig resourcepaneel staan de knoppen aan en verwijdert Verwijderen wél', async ({ page, ops: _ops }) => {
  const idA = await seedTwoSelectA(page);
  await page.locator('[data-ops-ribbon-tab="start"]').click();
  const ids = await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    s.setFilter({ kind: 'rule', field: { src: 'builtin', key: 'name' }, operator: 'eq', value: 'B' });
    return s.tasks.map(task => task.id);
  });
  const idB = ids.find(id => id !== idA)!;
  for (const selection of [[idA], [idA, idB]]) {
    await page.evaluate(ids => window.__OPS__!.store.getState().selectTasks(ids, false), selection);
    expect(await selectedIds(page)).toEqual(selection);
    await expect(deleteBtn(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(dissolveBtn(page)).toHaveAttribute('aria-disabled', 'true');
    await deleteBtn(page).click({ force: true });
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Delete');
    await page.keyboard.press('Backspace');
    expect(await taskCount(page)).toBe(2);
  }

  await nameCell(page, idB).click({ button: 'right' });
  expect(await selectedIds(page)).toEqual([idA, idB]);
  await expect(contextDelete(page)).toBeDisabled();
  await expect(contextDissolve(page)).toBeDisabled();
  await contextDelete(page).click({ force: true });
  await contextDissolve(page).click({ force: true });
  expect(await taskCount(page)).toBe(2);
  await page.keyboard.press('Escape');
  await expect(contextDelete(page)).toBeHidden();

  await page.evaluate(id => window.__OPS__!.store.getState().selectTasks([id], false), idA);
  await nameCell(page, idB).click({ button: 'right' });
  expect(await selectedIds(page)).toEqual([idB]);
  await expect(contextDelete(page)).toBeEnabled();
  await contextDelete(page).click();
  await expect.poll(() => taskCount(page)).toBe(1);
  expect(await hasTask(page, idA)).toBe(true);

  await page.evaluate(id => {
    const s = window.__OPS__!.store.getState();
    s.setFilter(null);
    s.selectTask(id);
  }, idA);
  await expect(deleteBtn(page)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(dissolveBtn(page)).not.toHaveAttribute('aria-disabled', 'true');
  await deleteBtn(page).click();
  await expect.poll(() => taskCount(page)).toBe(0);
  expect(await hasTask(page, idA)).toBe(false);
});

test('volledig resourcepaneel sluiten zet de knoppen weer aan', async ({ page, ops: _ops }) => {
  await seedTwoSelectA(page);
  await openFullResourcePanel(page);
  await page.locator('[data-ops-ribbon-tab="start"]').click();
  await expect(deleteBtn(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(dissolveBtn(page)).toHaveAttribute('aria-disabled', 'true');

  await page.locator('[data-ops-ribbon-tab="resources"]').click();
  await page.locator('[data-ops-ribbon-item="openResourcePanel"]').click();
  await page.locator('[data-ops-ribbon-tab="start"]').click();
  await expect.poll(() => uiState(page).then(ui => !ui.showResourcePanel)).toBe(true);
  await expect(deleteBtn(page)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(dissolveBtn(page)).not.toHaveAttribute('aria-disabled', 'true');
  expect(await taskCount(page)).toBe(2);
});
