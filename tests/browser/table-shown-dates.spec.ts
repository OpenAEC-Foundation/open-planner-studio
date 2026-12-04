import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures/ops';

const surface = (page: Page) => page.locator('[data-task-grid-surface-id="full-task-grid"]');

function taskCell(page: Page, taskId: string, columnId: string): Locator {
  return surface(page).locator(
    `[data-grid-data-row="true"][data-grid-row-key="${taskId}"] [data-grid-data-cell="true"][data-grid-column-id="${columnId}"]`,
  );
}

const dmy = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;

async function openExample(page: Page, name: RegExp): Promise<void> {
  await page.locator('.ribbon-tab--file').first().click();
  await page.locator('button.backstage-nav-item[data-tour-anchor="backstage-examples"]').click();
  const card = page.locator('button.backstage-export-card').filter({ has: page.locator('h4', { hasText: name }) }).first();
  await card.click();
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().tasks.length)).toBeGreaterThan(3);
}

interface ShownTask { id: string; start: string; finish: string; anchorStart: string; anchorFinish: string; manual: boolean; leaf: boolean; preds: number }

async function shownTasks(page: Page): Promise<ShownTask[]> {
  return page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    return s.tasks.map(task => ({
      id: task.id,
      start: task.time.earlyStart || task.time.scheduleStart,
      finish: task.time.earlyFinish || task.time.scheduleFinish,
      anchorStart: task.time.scheduleStart,
      anchorFinish: task.time.scheduleFinish,
      manual: task.manuallyScheduled === true,
      leaf: task.childIds.length === 0,
      preds: s.sequences.filter(sequence => sequence.successorId === task.id).length,
    }));
  });
}

test('tabel: Start/Einde tonen de datums van de Gantt-balk, Einde bewerken verzet de planning na F5', async ({ page, ops: _ops }) => {
  await openExample(page, /Refurbishment/i);
  await page.evaluate(() => window.__OPS__!.store.getState().setUI({ dateNotation: 'dmy' }));
  await page.getByRole('button', { name: /^(Table|Tabel)$/ }).click();
  await expect(surface(page).locator('[role="grid"]')).toBeVisible();

  const tasks = await shownTasks(page);
  const drifted = tasks.filter(task => task.leaf && !task.manual && task.preds > 0 && task.start !== task.anchorStart);
  expect(drifted.length).toBeGreaterThan(3);

  const rowKeys = await surface(page).locator('[data-grid-data-row="true"]').evaluateAll(
    rows => rows.map(row => row.getAttribute('data-grid-row-key')!),
  );
  expect(rowKeys.length).toBeGreaterThan(3);
  const byId = new Map(tasks.map(task => [task.id, task]));
  let compared = 0;
  for (const rowKey of rowKeys) {
    const task = byId.get(rowKey);
    if (!task) continue;
    await expect(taskCell(page, rowKey, 'task.time.start')).toHaveText(dmy(task.start));
    await expect(taskCell(page, rowKey, 'task.time.finish')).toHaveText(dmy(task.finish));
    compared++;
  }
  expect(compared).toBeGreaterThan(3);
  await expect(surface(page).locator('[data-grid-column-id="task.time.scheduleStart"]')).toHaveCount(0);

  const target = drifted[0];
  const newFinish = await page.evaluate(({ id, finish }) => {
    const s = window.__OPS__!.store.getState();
    const task = s.tasks.find(candidate => candidate.id === id)!;
    const calendar = s.calendars.find(candidate => candidate.id === task.calendarId) ?? s.calendar;
    const day = new Date(`${finish.slice(0, 10)}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() + 7);
    const iso = () => day.toISOString().slice(0, 10);
    const isoWeekday = () => ((day.getUTCDay() + 6) % 7) + 1;
    const holiday = () => calendar.holidays.some(h => h.startDate <= iso() && iso() <= (h.endDate ?? h.startDate));
    while (!calendar.workDays.includes(isoWeekday()) || holiday()) day.setUTCDate(day.getUTCDate() + 1);
    return iso();
  }, { id: target.id, finish: target.finish });

  const finishCell = taskCell(page, target.id, 'task.time.finish');
  await finishCell.scrollIntoViewIfNeeded();
  await finishCell.click();
  await page.keyboard.press('Enter');
  const input = finishCell.locator('input').first();
  await expect(input).toBeFocused();
  await input.fill(dmy(newFinish));
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().scheduleStale)).toBe(true);

  await page.keyboard.press('F5');
  await expect.poll(() => page.evaluate(id => {
    const task = window.__OPS__!.store.getState().tasks.find(candidate => candidate.id === id)!;
    return task.time.earlyFinish || task.time.scheduleFinish;
  }, target.id)).toBe(`${newFinish}T16:00`);
  const after = (await shownTasks(page)).find(task => task.id === target.id)!;
  expect(after.start).toBe(target.start);
  expect(after.anchorFinish).toBe(target.anchorFinish);
  await expect(finishCell).toHaveText(dmy(newFinish));

  const [startedId, fixedId] = drifted.filter(task => task.id !== target.id).slice(0, 2).map(task => task.id);
  const fixedStart = await page.evaluate(({ startedId, fixedId }) => {
    const s = window.__OPS__!.store.getState();
    const started = s.tasks.find(task => task.id === startedId)!;
    s.updateTask(startedId, { time: { ...started.time, actualStart: started.time.earlyStart || started.time.scheduleStart, completion: 0.5 } });
    const fixed = s.tasks.find(task => task.id === fixedId)!;
    const day = (fixed.time.earlyStart || fixed.time.scheduleStart).slice(0, 10);
    s.updateTask(fixedId, { constraint: { type: 'SNET', date: day } });
    return day;
  }, { startedId, fixedId });
  const markers = surface(page).locator('[data-date-marker]');
  await expect(markers).toHaveCount(0);

  await page.evaluate(async () => {
    const path = '/src/components/settings/openSettingsAt.ts';
    const { openSettingsAt } = await import(/* @vite-ignore */ path);
    openSettingsAt('dateMarkers');
  });
  const markerRow = page.locator('[data-ops-setting="dateMarkers"]');
  await expect(markerRow).toBeVisible();
  const choose = async (name: RegExp) => {
    await markerRow.getByRole('button', { name: /^(Date markers|Datumtekens)/ }).click();
    await page.getByRole('option', { name }).click();
  };
  await choose(/^(Always on|Altijd aan)$/);
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ui.dateMarkers)).toBe('on');
  await page.keyboard.press('Escape');

  const startedStart = taskCell(page, startedId, 'task.time.start');
  const startedMarker = startedStart.locator('[data-date-marker="actual"]');
  await expect(startedMarker).toHaveAttribute('data-date-marker-glyph', 'A');
  await expect(startedMarker).toHaveAttribute('title', /^(Actual start, entered as progress|Werkelijke start, ingevoerd als voortgang)$/);
  await expect(startedStart.locator('.task-grid-cell-content')).not.toContainText('A');
  const fixedMarker = taskCell(page, fixedId, 'task.time.start').locator('[data-date-marker="constraint"]');
  await expect(fixedMarker).toHaveAttribute('data-date-marker-glyph', '*');
  await expect(fixedMarker).toHaveAttribute('title', new RegExp(`\\(SNET\\), ${dmy(fixedStart)}`));
  await expect(taskCell(page, fixedId, 'task.time.finish').locator('[data-date-marker]')).toHaveCount(0);
  await expect(surface(page).locator('[role="columnheader"][data-grid-column-id="task.time.start"]'))
    .toHaveAttribute('title', /^(A = actual date · \* = constraint\nSort by .+ \(Shift\+click adds a level\)|A = werkelijke datum · \* = constraint\nSorteren op .+ \(Shift\+klik voegt een niveau toe\))$/);

  await page.evaluate(async () => {
    const path = '/src/components/settings/openSettingsAt.ts';
    const { openSettingsAt } = await import(/* @vite-ignore */ path);
    openSettingsAt('dateMarkers');
  });
  await choose(/^(Off|Uit)$/);
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ui.dateMarkers)).toBe('off');
  await expect(markers).toHaveCount(0);
  await choose(/^(Automatic|Automatisch)$/);
  await expect(markers).toHaveCount(0);
  await page.evaluate(() => window.__OPS__!.store.getState().setProject({
    schedulingProfile: { baseId: 'p6', id: 'p6', name: '', overrides: {} },
  }));
  await expect(startedMarker).toHaveAttribute('data-date-marker-glyph', 'A');
  await expect(fixedMarker).toHaveAttribute('data-date-marker-glyph', '*');
  await page.keyboard.press('Escape');
});

test('tabel: Gepland einde van een automatisch geplande taak weigert met een reden', async ({ page, ops: _ops }) => {
  await openExample(page, /Refurbishment/i);
  const target = (await shownTasks(page)).find(task => task.leaf && !task.manual && task.preds > 0)!;
  await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    const columns = s.taskGridSurfaces['full-task-grid'].columns;
    s.setTaskGridColumns('full-task-grid', [
      ...columns,
      { id: 'task.time.scheduleFinish', width: 110, pinned: false } as unknown as (typeof columns)[number],
    ]);
  });
  await page.getByRole('button', { name: /^(Table|Tabel)$/ }).click();
  const cell = taskCell(page, target.id, 'task.time.scheduleFinish');
  await cell.scrollIntoViewIfNeeded();
  await expect(cell).toHaveAttribute('aria-readonly', 'true');
  await cell.click();
  await page.keyboard.press('Enter');
  await expect(cell.locator('input')).toHaveCount(0);
  await expect(surface(page).locator('.full-task-grid-error[role="alert"]'))
    .toHaveText(/manually scheduled|handmatig geplande/);
  const unchanged = (await shownTasks(page)).find(task => task.id === target.id)!;
  expect(unchanged.anchorFinish).toBe(target.anchorFinish);
});
