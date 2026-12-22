import type { Locator, Page } from '@playwright/test';
import { expect, state, test } from './fixtures/ops';

const TASK = 'Rebar fixing, basement floor — Tower A';

interface TaskFacts {
  id: string;
  name: string;
  scheduleStart: string;
  earlyStart?: string;
  scheduleDuration: number;
  actualStart?: string;
  constraint?: { type: string; date?: string };
}

async function taskFacts(page: Page, id: string): Promise<TaskFacts> {
  return page.evaluate((taskId) => {
    const task = window.__OPS__!.store.getState().tasks.find(candidate => candidate.id === taskId)!;
    return {
      id: task.id,
      name: task.name,
      scheduleStart: task.time.scheduleStart,
      earlyStart: task.time.earlyStart,
      scheduleDuration: task.time.scheduleDuration,
      actualStart: task.time.actualStart,
      constraint: task.constraint ? { type: task.constraint.type, date: task.constraint.date } : undefined,
    };
  }, id);
}

async function cpmError(page: Page): Promise<string | null> {
  return page.evaluate(() => window.__OPS__!.store.getState().cpmResult?.error ?? null);
}

async function openShowcaseTask(page: Page, opts: { notStarted?: boolean } = {}): Promise<string> {
  await page.locator('.ribbon-tab--file').first().click();
  await page.locator('button.backstage-nav-item[data-tour-anchor="backstage-examples"]').click();
  const card = page.locator('button.backstage-export-card')
    .filter({ has: page.locator('h4', { hasText: 'De Vaart Apartment Complex' }) })
    .first();
  await card.click();
  await expect.poll(
    () => page.evaluate(name => window.__OPS__!.store.getState().tasks.some(task => task.name === name), TASK),
    { timeout: 20_000 },
  ).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().isDirty)).toBe(false);
  const id = await page.evaluate((name) => {
    const s = window.__OPS__!.store.getState();
    const task = s.tasks.find(candidate => candidate.name === name)!;
    s.setUI({ showPropertiesPanel: true, rightPanelCollapsed: false });
    s.selectTask(task.id);
    return task.id;
  }, TASK);
  if (opts.notStarted) {
    await page.evaluate((taskId) => {
      const s = window.__OPS__!.store.getState();
      const task = s.tasks.find(candidate => candidate.id === taskId)!;
      s.updateTask(taskId, { time: {
        ...task.time,
        actualStart: undefined, actualFinish: undefined, actualDuration: undefined,
        remainingTime: undefined, remainingMinutes: undefined, completion: 0,
      } });
      s.setStatusDate('');
      window.__OPS__!.store.getState().runCPM();
    }, id);
    expect((await taskFacts(page, id)).actualStart).toBeUndefined();
  }
  const facts = await taskFacts(page, id);
  expect(facts.earlyStart).toBe('2027-05-13T07:00');
  expect(facts.scheduleStart).toBe('2027-03-01T07:00');
  expect(await cpmError(page)).toBeNull();
  return id;
}

function railGroup(page: Page, label: string): Locator {
  return page.locator('[data-ops-rail]').getByRole('group', { name: label, exact: true }).first();
}

async function segments(group: Locator): Promise<string> {
  return group.locator('input').evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value || '__').join('-'));
}

async function recalc(page: Page): Promise<void> {
  await page.locator('[data-ops-rail]').getByText('Start', { exact: true }).first().click();
  await page.keyboard.press('F5');
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().scheduleStale)).toBe(false);
}

test('paneel: klik-in + Tab op Start van een urentaak laat het anker ongemoeid en F5 rekent', async ({ page, ops: _ops }) => {
  const id = await openShowcaseTask(page, { notStarted: true });
  const start = railGroup(page, 'Start');
  await start.scrollIntoViewIfNeeded();
  await expect.poll(() => segments(start)).toBe('13-05-2027');
  const undoBefore = (await state(page)).undoDepth;

  await start.locator('input').first().click();
  await page.keyboard.press('Tab');

  await expect.poll(() => taskFacts(page, id).then(task => task.scheduleStart)).toBe('2027-03-01T07:00');
  expect((await state(page)).undoDepth).toBe(undoBefore);
  await recalc(page);
  expect(await cpmError(page)).toBeNull();
});

test('paneel: een andere datum typen of plakken op Start behoudt het tijddeel', async ({ page, context, ops: _ops }) => {
  const id = await openShowcaseTask(page, { notStarted: true });
  const start = railGroup(page, 'Start');
  await start.scrollIntoViewIfNeeded();
  await expect.poll(() => segments(start)).toBe('13-05-2027');

  await start.locator('input').first().click();
  await page.keyboard.type('17');
  await page.keyboard.press('Tab');

  await expect.poll(() => taskFacts(page, id).then(task => task.scheduleStart)).toBe('2027-05-17T07:00');

  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => navigator.clipboard.writeText('20-05-2027 10:00'));
  await start.locator('input').first().click();
  await page.keyboard.press('Control+V');
  await page.keyboard.press('Tab');
  await expect.poll(() => segments(start)).toBe('20-05-2027');
  expect((await taskFacts(page, id)).scheduleStart).toBe('2027-05-20T10:00');

  const time = page.locator('[data-ops-task-date-time-input="start"]').first();
  await time.fill('11:00');
  await time.press('Tab');
  await expect.poll(() => taskFacts(page, id).then(task => task.scheduleStart)).toBe('2027-05-20T11:00');
  await recalc(page);
  expect(await cpmError(page)).toBeNull();
});

test('paneel: Start met Backspace leegmaken wordt geweigerd en het veld valt terug', async ({ page, ops: _ops }) => {
  const id = await openShowcaseTask(page, { notStarted: true });
  const start = railGroup(page, 'Start');
  await start.scrollIntoViewIfNeeded();
  await expect.poll(() => segments(start)).toBe('13-05-2027');

  await start.locator('input').nth(2).click();
  for (let i = 0; i < 12; i++) await page.keyboard.press('Backspace');
  await expect.poll(() => segments(start)).toBe('__-__-__');
  await page.locator('[data-ops-rail]').getByText('Start', { exact: true }).first().click();

  await expect.poll(() => segments(start)).toBe('13-05-2027');
  expect((await taskFacts(page, id)).scheduleStart).toBe('2027-03-01T07:00');
  await recalc(page);
  expect(await cpmError(page)).toBeNull();
});

test('paneel: Start van de voltooide urentaak is alleen-lezen en toont de werkelijke start', async ({ page, ops: _ops }) => {
  const id = await openShowcaseTask(page);
  const start = railGroup(page, 'Start');
  await start.scrollIntoViewIfNeeded();
  await expect.poll(() => segments(start)).toBe('13-05-2027');
  await expect(start).toHaveAttribute('aria-disabled', 'true');
  await expect(start.locator('input').first()).toBeDisabled();
  expect((await taskFacts(page, id)).actualStart).toBe('2027-05-13T07:00');
});

test('paneel: Werkelijke start van een voltooide taak doortabben verandert niets', async ({ page, ops: _ops }) => {
  const id = await openShowcaseTask(page);
  const actual = railGroup(page, 'Actual start');
  await actual.scrollIntoViewIfNeeded();
  await expect.poll(() => segments(actual)).toBe('13-05-2027');
  const before = await taskFacts(page, id);
  expect(before.actualStart).toBe('2027-05-13T07:00');

  await actual.locator('input').first().click();
  await page.keyboard.press('Tab');

  expect((await taskFacts(page, id)).actualStart).toBe('2027-05-13T07:00');
});

test('paneel: beperkingsdatum toont het datumdeel en weigert leegmaken', async ({ page, ops: _ops }) => {
  const id = await openShowcaseTask(page);
  const rail = page.locator('[data-ops-rail]');
  const constraintSelect = rail.getByRole('button', { name: /^(Constraint|Beperking)$/ });
  await constraintSelect.scrollIntoViewIfNeeded();
  await constraintSelect.click();
  await page.locator('.ops-select__menu [role="option"][data-value="SNET"]').click();
  await expect.poll(() => taskFacts(page, id).then(task => task.constraint)).toEqual({ type: 'SNET', date: '2027-03-01T07:00' });

  const date = railGroup(page, 'Constraint date');
  await expect.poll(() => segments(date)).toBe('01-03-2027');
  await date.locator('input').first().click();
  await page.keyboard.press('Tab');
  expect((await taskFacts(page, id)).constraint).toEqual({ type: 'SNET', date: '2027-03-01T07:00' });

  await date.locator('input').nth(2).click();
  for (let i = 0; i < 12; i++) await page.keyboard.press('Backspace');
  await rail.getByText('Start', { exact: true }).first().click();
  await expect.poll(() => segments(date)).toBe('01-03-2027');
  expect((await taskFacts(page, id)).constraint).toEqual({ type: 'SNET', date: '2027-03-01T07:00' });
});

test('paneel: een leeggemaakte taaknaam wordt niet vastgelegd', async ({ page, ops: _ops }) => {
  const id = await openShowcaseTask(page);
  const rail = page.locator('[data-ops-rail]');
  const name = rail.locator('input[value="' + TASK + '"]').first();
  await name.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  expect((await taskFacts(page, id)).name).toBe(TASK);
  await rail.getByText('Start', { exact: true }).first().click();
  expect((await taskFacts(page, id)).name).toBe(TASK);
  await expect(rail.locator('input[value="' + TASK + '"]')).toHaveCount(1);
});

test('Taak bewerken: met Tab door Startdatum naar Duur en Opslaan laat de start ongemoeid', async ({ page, ops: _ops }) => {
  const id = await openShowcaseTask(page, { notStarted: true });
  await page.evaluate((taskId) => {
    window.__OPS__!.store.getState().setUI({ showTaskDialog: true, editingTaskId: taskId });
  }, id);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const startGroup = dialog.getByRole('group', { name: 'Start date', exact: true });
  await expect.poll(() => segments(startGroup)).toBe('13-05-2027');

  let passedStart = false;
  for (let i = 0; i < 40; i++) {
    const info = await page.evaluate(() => {
      const active = document.activeElement;
      return {
        duration: !!active?.hasAttribute('data-ops-duration-value'),
        inStart: !!active?.closest('[role="group"][aria-label="Start date"]'),
      };
    });
    if (info.inStart) passedStart = true;
    if (info.duration) break;
    await page.keyboard.press('Tab');
  }
  expect(passedStart).toBe(true);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('6');
  await page.keyboard.press('Tab');
  await dialog.locator('[data-ops-task-save]').click();
  await expect(dialog).toBeHidden();

  const after = await taskFacts(page, id);
  expect(after.scheduleStart).toBe('2027-03-01T07:00');
  expect(after.scheduleDuration).toBe(6);
  await recalc(page);
  expect(await cpmError(page)).toBeNull();
});

test('Taak bewerken: Startdatum leegmaken en Opslaan behoudt de start', async ({ page, ops: _ops }) => {
  const id = await openShowcaseTask(page, { notStarted: true });
  await page.evaluate((taskId) => {
    window.__OPS__!.store.getState().setUI({ showTaskDialog: true, editingTaskId: taskId });
  }, id);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const startGroup = dialog.getByRole('group', { name: 'Start date', exact: true });
  await expect.poll(() => segments(startGroup)).toBe('13-05-2027');

  await startGroup.locator('input').nth(2).click();
  for (let i = 0; i < 12; i++) await page.keyboard.press('Backspace');
  await expect.poll(() => segments(startGroup)).toBe('__-__-__');
  await dialog.getByText('Start date', { exact: true }).click();
  await expect.poll(() => segments(startGroup)).toBe('13-05-2027');
  await dialog.locator('[data-ops-task-save]').click();
  await expect(dialog).toBeHidden();

  expect((await taskFacts(page, id)).scheduleStart).toBe('2027-03-01T07:00');
  await recalc(page);
  expect(await cpmError(page)).toBeNull();
});
