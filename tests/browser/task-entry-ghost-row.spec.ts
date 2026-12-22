import type { Page } from '@playwright/test';
import {  expect, seedProject, state, test } from './fixtures/ops';

const SHOT_DIR = process.env.OPS_QA_SHOTS;

async function shot(page: Page, name: string): Promise<void> {
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/${name}.png` });
}

const ganttGrid = '[data-task-grid-surface-id="gantt-task-grid"]';
const ghostRow = (page: Page) => page.locator(`${ganttGrid} [data-grid-ghost="true"]`);
const ghostCell = (page: Page, columnId: string) => ghostRow(page).locator(`[data-grid-column-id="${columnId}"]`);

async function dirty(page: Page): Promise<boolean> {
  return page.evaluate(() => window.__OPS__!.store.getState().isDirty);
}

test('spookregel: alleen een duur invullen maakt "New task" in één undo-stap', async ({ page, ops: _ops }) => {
  await seedProject(page, [
    { name: 'Fundering', start: '2026-09-07', finish: '2026-09-11', durationDays: 5 },
  ]);
  const before = await state(page);
  const wasDirty = await dirty(page);

  await ghostCell(page, 'task.time.scheduleDuration').click();
  await page.keyboard.type('3');
  await page.keyboard.press('Enter');

  await expect.poll(() => state(page).then(s => s.tasks.map(task => task.name))).toEqual(['Fundering', 'New task']);
  const created = await page.evaluate(() => {
    const tasks = window.__OPS__!.store.getState().tasks;
    return tasks[tasks.length - 1].time.scheduleDuration;
  });
  expect(created).toBe(3);
  expect((await state(page)).undoDepth).toBe(before.undoDepth + 1);
  await expect(ghostRow(page)).toBeVisible();
  await shot(page, 'spookregel-na-duur');

  await page.keyboard.press('Control+z');
  await expect.poll(() => state(page).then(s => s.tasks.length)).toBe(1);
  expect(await dirty(page)).toBe(wasDirty);

  for (const [profile, unit, fixedWork, seed] of [
    ['ops', 'hours', false, '5'], ['p6', 'days', false, '40'],
    ['msproject', 'days', false, '40'], ['ops', 'days', true, '40'],
  ] as const) {
    await page.evaluate(({ profile, unit, fixedWork }) => {
      window.__OPS__!.store.getState().setProject({
        schedulingProfile: { baseId: profile, id: profile, name: '', overrides: {} },
        defaultTaskDurationUnit: unit,
        defaultWorkRule: fixedWork ? 'FIXED_WORK' : 'FIXED_DURATION_RATE',
      });
    }, { profile, unit, fixedWork });
    const depth = (await state(page)).undoDepth;
    await ghostCell(page, 'task.time.scheduleDuration').click();
    await page.keyboard.press('Enter');
    await expect(ghostRow(page).locator('.task-grid-editor-input')).toHaveValue(seed);
    await page.keyboard.type('3');
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => {
      const t = window.__OPS__!.store.getState().tasks.at(-1)!;
      return [t.time.durationUnit, t.time.durationMinutes];
    })).toEqual(['hours', 180]);
    expect((await state(page)).undoDepth).toBe(depth + 1);
    await page.keyboard.press('Control+z');
    await expect.poll(() => state(page).then(s => s.tasks.length)).toBe(1);
  }
});

test('spookregel: met pijltje omlaag erin en een naam typen', async ({ page, ops: _ops }) => {
  const [first] = await seedProject(page, [
    { name: 'Fundering', start: '2026-09-07', finish: '2026-09-11', durationDays: 5 },
  ]);
  await page.locator(`${ganttGrid} [data-grid-row-key="${first}"][data-grid-column-id="task.name"]`).click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.type('Metselwerk');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Dak');
  await page.keyboard.press('Enter');

  await expect.poll(() => state(page).then(s => s.tasks.map(task => task.name))).toEqual(['Fundering', 'Metselwerk', 'Dak']);

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => navigator.clipboard.writeText('Kozijnen\t3d\r\nAfbouw\t4d'));
  const beforePaste = await state(page);
  await ghostCell(page, 'task.name').click();
  await page.keyboard.press('Control+v');
  await expect.poll(() => state(page).then(s => s.tasks.map(task => task.name)))
    .toEqual(['Fundering', 'Metselwerk', 'Dak', 'Kozijnen', 'Afbouw']);
  expect(await page.evaluate(() => window.__OPS__!.store.getState().tasks.slice(3).map(t => t.time.scheduleDuration)))
    .toEqual([3, 4]);
  expect((await state(page)).undoDepth).toBe(beforePaste.undoDepth + 1);
  await expect(ghostRow(page)).toBeVisible();
  await shot(page, 'spookregel-na-plakken');

  await page.keyboard.press('Control+z');
  await expect.poll(() => state(page).then(s => s.tasks.map(task => task.name))).toEqual(['Fundering', 'Metselwerk', 'Dak']);
});

test('tabel: rechtsklik op lege ruimte → Nieuwe taak, naam meteen typen', async ({ page, ops: _ops }) => {
  const [first] = await seedProject(page, [
    { name: 'Fundering', start: '2026-09-07', finish: '2026-09-11', durationDays: 5 },
  ]);
  const grid = page.locator(`${ganttGrid} [role="grid"]`);
  const box = await grid.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box!.x + 60, box!.y + box!.height - 40, { button: 'right' });

  await expect(page.getByRole('button', { name: 'New task', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reset zoom' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Paste', exact: true })).toBeDisabled();
  await shot(page, 'tabel-menu');
  await page.getByRole('button', { name: 'New task', exact: true }).click();
  await page.keyboard.type('Ruwbouw');
  await page.keyboard.press('Enter');

  await expect.poll(() => state(page).then(s => s.tasks.map(task => task.name))).toEqual(['Fundering', 'Ruwbouw']);
  await page.evaluate(id => window.__OPS__!.store.getState().copyTasks([id]), first);
  const beforePaste = await state(page);
  const pasteBox = (await grid.boundingBox())!;
  await page.mouse.click(pasteBox.x + 60, pasteBox.y + pasteBox.height - 40, { button: 'right' });
  await expect(page.getByRole('button', { name: 'Paste', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Paste', exact: true }).click();
  await expect.poll(() => state(page).then(s => s.tasks.map(t => t.name)))
    .toEqual(['Fundering', 'Ruwbouw', 'Fundering']);
  const afterPaste = await state(page);
  expect(new Set(afterPaste.tasks.map(t => t.id)).size).toBe(3);
  expect(afterPaste.undoDepth).toBe(beforePaste.undoDepth + 1);
  const freshBox = (await grid.boundingBox())!;
  await page.mouse.click(freshBox.x + 60, freshBox.y + freshBox.height - 40, { button: 'right' });
  await page.getByRole('button', { name: 'Add milestone', exact: true }).click();
  await page.keyboard.type('Gewone mijlpaal');
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => {
    const t = window.__OPS__!.store.getState().tasks.find(t => t.isMilestone);
    return t && [t.taskType, t.milestoneKind, t.parentId, t.mandatory ?? false];
  })).toEqual(['USERDEFINED', 'FINISH', null, false]);
  await page.locator(ganttGrid + ' [data-grid-row-key="' + first + '"][data-grid-column-id="task.name"]').click({ button: 'right' });
  await page.getByRole('button', { name: 'Add milestone', exact: true }).click();
  await expect.poll(() => page.evaluate(parentId => {
    const t = window.__OPS__!.store.getState().tasks.find(t => t.isMilestone && t.parentId === parentId);
    return t && [t.taskType, t.milestoneKind, t.mandatory ?? false];
  }, first)).toEqual(['USERDEFINED', 'FINISH', false]);

});

