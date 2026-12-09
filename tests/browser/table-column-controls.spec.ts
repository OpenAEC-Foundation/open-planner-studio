import type { Locator, Page } from '@playwright/test';
import { expect, seedProject, state, test } from './fixtures/ops';
import { chooseLocale, LOCALE_CASES } from './fixtures/locale';

async function labelRoom(label: Locator): Promise<{ shown: number; needed: number }> {
  return label.evaluate(element => {
    const probe = element.cloneNode() as HTMLElement;
    probe.textContent = `${element.textContent!.charAt(0)}\u2026`;
    Object.assign(probe.style, { position: 'absolute', visibility: 'hidden', width: 'auto', overflow: 'visible' });
    element.parentElement!.append(probe);
    const needed = probe.getBoundingClientRect().width;
    probe.remove();
    return { shown: element.getBoundingClientRect().width, needed };
  });
}

type Surface = 'full-task-grid' | 'gantt-task-grid';
interface Column { id: string; width: number; pinned: boolean }

const TABLE_DEFAULT_IDS = [
  'task.wbsCode',
  'task.name',
  'task.time.scheduleDuration',
  'task.time.start',
  'task.time.finish',
  'task.taskType',
  'task.time.isCritical',
  'task.time.totalFloat',
  'task.time.completion',
];
const GANTT_DEFAULT_IDS = ['task.wbsCode', 'task.name', 'task.time.scheduleDuration'];

const CHOOSER = /^(Choose column|Kolom kiezen)$/;
const RECENT = /^(Recently used|Laatst gebruikt)$/;
const SEARCH = /^(Search|Zoeken)$/;
const SEARCH_RESULTS = /^(Search results|Zoekresultaten)$/;
const CATEGORIES = [
  /^(Task|Taak)$/,
  /^(Planning)$/,
  /^(Constraints|Beperkingen)$/,
  /^(Relations|Relaties)$/,
  /^(Resources)$/,
  /^(Progress|Voortgang)$/,
  /^(Calculated|Berekend)$/,
  /^(Baseline)$/,
  /^(Custom|Aangepast)$/,
  /^(Technical|Technisch)$/,
];

function shell(page: Page, surface: Surface): Locator {
  return page.locator(`[data-task-grid-surface-id="${surface}"] .task-grid-shell`);
}

function header(page: Page, surface: Surface, columnId: string): Locator {
  return shell(page, surface).locator(`[role="columnheader"][data-grid-column-id="${columnId}"]`);
}

async function headerIds(page: Page, surface: Surface): Promise<string[]> {
  return shell(page, surface).locator('[role="columnheader"][data-grid-column-id]').evaluateAll(
    headers => headers.map(item => item.getAttribute('data-grid-column-id')!),
  );
}

async function storeColumns(page: Page, surface: Surface): Promise<Column[]> {
  return page.evaluate(id => window.__OPS__!.store.getState().taskGridSurfaces[id].columns
    .map(column => ({ id: column.id as string, width: column.width, pinned: column.pinned })), surface);
}

async function widthOf(page: Page, surface: Surface, columnId: string): Promise<number | undefined> {
  return (await storeColumns(page, surface)).find(column => column.id === columnId)?.width;
}

async function undoDepth(page: Page): Promise<number> {
  return (await state(page)).undoDepth;
}

async function openTable(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^(Table|Tabel)$/ }).click();
  await expect(shell(page, 'full-task-grid').locator('[role="grid"]')).toBeVisible();
}

test('kolomkiezer: plus, zoeken, groepen, toevoegen en Laatst gebruikt zoals de gids ze beschrijft', async ({ page, ops: _ops }) => {
  await seedProject(page, [{ name: 'Ruwbouw', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 }]);
  await openTable(page);
  expect(await headerIds(page, 'full-task-grid')).toEqual(TABLE_DEFAULT_IDS);

  const plus = shell(page, 'full-task-grid').locator('.task-grid-add-column');
  const chooser = page.getByRole('dialog', { name: CHOOSER });
  await plus.click();
  await expect(chooser).toBeVisible();

  await expect(chooser.getByRole('region', { name: RECENT })).toHaveCount(0);
  await expect(chooser.getByRole('searchbox', { name: SEARCH })).toBeVisible();
  const categoryButtons = chooser.locator('.task-grid-column-chooser-category');
  await expect(categoryButtons).toHaveCount(CATEGORIES.length);
  for (const [index, label] of CATEGORIES.entries()) {
    const button = categoryButtons.nth(index);
    await expect(button.locator('span').first()).toHaveText(label);
    await expect(button.locator('.task-grid-column-chooser-category-count')).toHaveText(/^\d+$/);
    await expect(button).toHaveAttribute('aria-expanded', 'false');
  }

  const calculated = categoryButtons.nth(CATEGORIES.findIndex(label => label.test('Calculated')));
  await calculated.click();
  await expect(calculated).toHaveAttribute('aria-expanded', 'true');
  const critical = chooser.getByRole('menuitemcheckbox', { name: /^(Critical|Kritiek)$/ });
  await expect(critical).toHaveAttribute('aria-checked', 'true');
  await expect(critical).toBeDisabled();
  for (const name of [/^(Free float|Vrije speling)$/, /^(Interfering float|Interfererende speling)$/,
    /^(Near critical|Bijna kritiek)$/, /^(Float path|Spelingpad)$/]) {
    await expect(chooser.getByRole('menuitemcheckbox', { name })).toHaveAttribute('aria-checked', 'false');
  }

  const beforeAdd = await undoDepth(page);
  await chooser.getByRole('menuitemcheckbox', { name: /^(Free float|Vrije speling)$/ }).click();
  await expect(chooser).toHaveCount(0);
  await expect.poll(() => headerIds(page, 'full-task-grid'))
    .toEqual([...TABLE_DEFAULT_IDS, 'task.time.freeFloat']);
  expect(await undoDepth(page)).toBe(beforeAdd + 1);
  expect((await storeColumns(page, 'gantt-task-grid')).map(column => column.id)).toEqual(GANTT_DEFAULT_IDS);

  await plus.click();
  const recent = chooser.getByRole('region', { name: RECENT });
  await expect(recent).toBeVisible();
  await expect(recent.getByRole('menuitemcheckbox', { name: /^(Free float|Vrije speling)$/ }))
    .toHaveAttribute('aria-checked', 'true');

  await chooser.getByRole('searchbox', { name: SEARCH }).fill('float');
  const results = chooser.getByRole('region', { name: SEARCH_RESULTS });
  await expect(results.getByRole('menuitemcheckbox', { name: /^(Total float|Totale speling)$/ })).toBeVisible();
  await expect(results.getByRole('menuitemcheckbox', { name: /^(Interfering float|Interfererende speling)$/ })).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(chooser).toHaveCount(0);
  await plus.click();
  await expect(chooser).toBeVisible();
  await plus.click();
  await expect(chooser).toHaveCount(0);

  await page.keyboard.press('Control+z');
  await expect.poll(() => headerIds(page, 'full-task-grid')).toEqual(TABLE_DEFAULT_IDS);
});

test('kolomkop: verplaatsen, verbreden, passend maken, vastzetten en verwijderen, elk één stap', async ({ page, ops: _ops }) => {
  await seedProject(page, [
    { name: 'Ruwbouw', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 },
    { name: 'Afbouw', start: '2026-09-21', finish: '2026-10-02', durationDays: 10 },
  ]);
  await openTable(page);
  const surface = 'full-task-grid';

  let depth = await undoDepth(page);
  await header(page, surface, 'task.time.finish').dragTo(header(page, surface, 'task.time.start'), {
    targetPosition: { x: 4, y: 10 },
  });
  await expect.poll(() => headerIds(page, surface)).toEqual([
    'task.wbsCode', 'task.name', 'task.time.scheduleDuration', 'task.time.finish', 'task.time.start',
    'task.taskType', 'task.time.isCritical', 'task.time.totalFloat', 'task.time.completion',
  ]);
  expect(await undoDepth(page)).toBe(++depth);

  const startHandle = header(page, surface, 'task.time.start').locator('.task-grid-resize-handle');
  const box = (await startHandle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2, { steps: 4 });
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => widthOf(page, surface, 'task.time.start')).toBe(170);
  expect(await undoDepth(page)).toBe(++depth);

  await startHandle.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => widthOf(page, surface, 'task.time.start')).toBe(178);
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => widthOf(page, surface, 'task.time.start')).toBe(210);
  depth += 2;
  expect(await undoDepth(page)).toBe(depth);

  await header(page, surface, 'task.name').locator('.task-grid-resize-handle').dblclick();
  await expect.poll(() => widthOf(page, surface, 'task.name')).not.toBe(240);
  const fitted = (await widthOf(page, surface, 'task.name'))!;
  expect(fitted).toBeGreaterThanOrEqual(40);
  expect(fitted).toBeLessThanOrEqual(480);
  expect(await undoDepth(page)).toBe(++depth);

  await header(page, surface, 'task.time.totalFloat').click({ button: 'right' });
  const menu = page.getByRole('menu', { name: /^(Total float|Totale speling)$/ });
  await expect(menu.getByRole('menuitem')).toHaveText([
    /^(Sort ascending|Oplopend sorteren)$/,
    /^(Sort descending|Aflopend sorteren)$/,
    /^(Pin|Vastzetten)$/,
    /^(Auto fit|Automatisch passend maken)$/,
    /^(Remove|Verwijderen): (Total float|Totale speling)$/,
  ]);
  await menu.getByRole('menuitem', { name: /^(Pin|Vastzetten)$/ }).click();
  await expect.poll(() => headerIds(page, surface).then(ids => ids[0])).toBe('task.time.totalFloat');
  expect((await storeColumns(page, surface))[0]).toMatchObject({ id: 'task.time.totalFloat', pinned: true });
  expect(await undoDepth(page)).toBe(++depth);

  const idsBefore = await headerIds(page, surface);
  await header(page, surface, 'task.wbsCode').dragTo(header(page, surface, 'task.time.totalFloat'), {
    targetPosition: { x: 4, y: 10 },
  });
  expect(await headerIds(page, surface)).toEqual(idsBefore);
  expect(await undoDepth(page)).toBe(depth);

  await header(page, surface, 'task.time.totalFloat').click({ button: 'right' });
  await expect(menu.getByRole('menuitem', { name: /^(Unpin|Losmaken)$/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  const taskTypeHeader = header(page, surface, 'task.taskType');
  const minus = taskTypeHeader.locator('.task-grid-remove-column');
  await page.mouse.move(0, 0);
  await expect(minus).toHaveCSS('opacity', '0');
  await taskTypeHeader.hover();
  await expect(minus).toHaveCSS('opacity', '1');
  await minus.click();
  await expect.poll(() => headerIds(page, surface).then(ids => ids.includes('task.taskType'))).toBe(false);
  expect(await undoDepth(page)).toBe(++depth);

  await shell(page, surface).locator('.task-grid-add-column').click();
  const chooser = page.getByRole('dialog', { name: CHOOSER });
  const nl = (await page.evaluate(() => document.documentElement.lang)).startsWith('nl');
  await chooser.getByRole('searchbox', { name: SEARCH }).fill(nl ? 'werksoort' : 'work category');
  await expect(chooser.getByRole('region', { name: SEARCH_RESULTS })
    .getByRole('menuitemcheckbox', { name: /^(Work category|Werksoort)$/ })).toBeEnabled();
  await page.keyboard.press('Escape');

  for (let step = 0; step < 7; step++) await page.keyboard.press('Control+z');
  await expect.poll(() => headerIds(page, surface)).toEqual(TABLE_DEFAULT_IDS);
  expect(await widthOf(page, surface, 'task.time.start')).toBe(130);
  expect(await widthOf(page, surface, 'task.name')).toBe(240);
  expect((await storeColumns(page, surface)).every(column => !column.pinned)).toBe(true);
  expect((await state(page)).tasks.map(task => task.name)).toEqual(['Ruwbouw', 'Afbouw']);

  const shownNames = () => page.evaluate(() => window.__OPS__!.store.getState().viewRows
    .flatMap(row => (row.kind === 'task' ? [row.task.name] : [])));
  const nameHeader = header(page, surface, 'task.name');
  depth = await undoDepth(page);
  await expect(nameHeader).toHaveAttribute('aria-sort', 'none');
  await nameHeader.locator('.task-grid-column-label').click();
  await expect.poll(shownNames).toEqual(['Afbouw', 'Ruwbouw']);
  await expect(nameHeader).toHaveAttribute('aria-sort', 'ascending');
  await nameHeader.locator('.task-grid-column-label').click();
  await expect.poll(shownNames).toEqual(['Ruwbouw', 'Afbouw']);
  await expect(nameHeader).toHaveAttribute('aria-sort', 'descending');
  await header(page, surface, 'task.time.start').click({ modifiers: ['Shift'] });
  await expect(header(page, surface, 'task.time.start').locator('.task-grid-column-sort')).toHaveText(/2$/);
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().view.sort.length)).toBe(2);
  await nameHeader.click({ button: 'right' });
  const nameMenu = page.getByRole('menu', { name: /^(Name|Naam|Task name|Taaknaam)$/ });
  await nameMenu.getByRole('menuitem', { name: /^(Clear sort on this column|Sortering op deze kolom wissen)$/ }).click();
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().view.sort))
    .toEqual([{ field: { src: 'builtin', key: 'start' }, dir: 'asc' }]);
  await header(page, surface, 'task.time.start').locator('.task-grid-column-label').click();
  await header(page, surface, 'task.time.start').locator('.task-grid-column-label').click();
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().view.sort)).toEqual([]);
  await expect(nameHeader).toHaveAttribute('aria-sort', 'none');

  const durationOnlyHeader = header(page, surface, 'task.time.scheduleDuration');
  await expect(durationOnlyHeader).not.toHaveAttribute('aria-sort', /.*/);
  await durationOnlyHeader.locator('.task-grid-column-label').click();
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().view.sort)).toEqual([]);

  const finishHeader = header(page, surface, 'task.time.finish');
  await finishHeader.locator('.task-grid-column-label').click();
  const finishArrow = finishHeader.locator('.task-grid-column-sort');
  await finishArrow.hover();
  const arrowBox = (await finishArrow.boundingBox())!;
  const removeBox = (await finishHeader.locator('.task-grid-remove-column').boundingBox())!;
  expect(arrowBox.x + arrowBox.width).toBeLessThanOrEqual(removeBox.x);
  await finishArrow.click();
  await expect(finishHeader).toHaveAttribute('aria-sort', 'descending');
  expect((await storeColumns(page, surface)).some(column => column.id === 'task.time.finish')).toBe(true);
  await finishHeader.locator('.task-grid-column-label').click();
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().view.sort)).toEqual([]);

  const floatHeader = header(page, surface, 'task.time.totalFloat');
  expect(await widthOf(page, surface, 'task.time.totalFloat')).toBe(50);
  const floatLabel = floatHeader.locator('.task-grid-column-label');
  await floatLabel.hover();
  const unsortedLabelBox = (await floatLabel.boundingBox())!;
  const unsortedRemoveBox = (await floatHeader.locator('.task-grid-remove-column').boundingBox())!;
  expect(unsortedLabelBox.x + unsortedLabelBox.width).toBeLessThanOrEqual(unsortedRemoveBox.x);
  await floatLabel.click({ position: { x: unsortedLabelBox.width - 1, y: unsortedLabelBox.height / 2 } });
  await expect(floatHeader).toHaveAttribute('aria-sort', 'ascending');
  expect((await storeColumns(page, surface)).some(column => column.id === 'task.time.totalFloat')).toBe(true);
  await expect(floatLabel).toBeVisible();
  const floatLabelRoom = await labelRoom(floatLabel);
  expect(floatLabelRoom.shown).toBeGreaterThanOrEqual(floatLabelRoom.needed);
  await floatHeader.locator('.task-grid-column-sort').hover();
  const floatArrowBox = (await floatHeader.locator('.task-grid-column-sort').boundingBox())!;
  const floatRemoveBox = (await floatHeader.locator('.task-grid-remove-column').boundingBox())!;
  expect(floatArrowBox.x + floatArrowBox.width).toBeLessThanOrEqual(floatRemoveBox.x);
  await floatLabel.click();
  await floatLabel.click();
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().view.sort)).toEqual([]);
  await nameHeader.locator('.task-grid-column-label').click();
  await floatHeader.click({ position: { x: 6, y: 10 }, modifiers: ['Shift'] });
  await expect(floatHeader.locator('.task-grid-column-sort')).toHaveText(/2$/);
  await expect(floatLabel).toBeVisible();
  const rankedLabelRoom = await labelRoom(floatLabel);
  expect(rankedLabelRoom.shown).toBeGreaterThanOrEqual(rankedLabelRoom.needed);
  await floatHeader.locator('.task-grid-column-sort').hover();
  const rankedArrowBox = (await floatHeader.locator('.task-grid-column-sort').boundingBox())!;
  const rankedRemoveBox = (await floatHeader.locator('.task-grid-remove-column').boundingBox())!;
  expect(rankedArrowBox.x + rankedArrowBox.width).toBeLessThanOrEqual(rankedRemoveBox.x);
  await nameHeader.locator('.task-grid-column-label').click();
  await nameHeader.locator('.task-grid-column-label').click();
  await nameHeader.locator('.task-grid-column-label').click();
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().view.sort)).toEqual([]);

  const nameHandle = nameHeader.locator('.task-grid-resize-handle');
  const nameHandleBox = (await nameHandle.boundingBox())!;
  await page.mouse.move(nameHandleBox.x + nameHandleBox.width / 2, nameHandleBox.y + nameHandleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(nameHandleBox.x - 400, nameHandleBox.y + nameHandleBox.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => widthOf(page, surface, 'task.name')).toBe(40);
  depth++;
  await nameHeader.click({ position: { x: 6, y: 10 } });
  await header(page, surface, 'task.time.start').click({ modifiers: ['Shift'] });
  const nameArrow = nameHeader.locator('.task-grid-column-sort');
  await expect(nameArrow).toHaveText(/1$/);
  await expect(nameHeader.locator('.task-grid-column-label')).toBeAttached();
  await nameArrow.hover();
  const nameRemove = nameHeader.locator('.task-grid-remove-column');
  await expect(nameRemove).toBeVisible();
  const narrowArrowBox = (await nameArrow.boundingBox())!;
  const narrowRemoveBox = (await nameRemove.boundingBox())!;
  expect(narrowArrowBox.x + narrowArrowBox.width).toBeLessThanOrEqual(narrowRemoveBox.x);
  await nameArrow.click();
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().view.sort))
    .toEqual([{ field: { src: 'builtin', key: 'name' }, dir: 'asc' }]);
  expect((await storeColumns(page, surface)).some(column => column.id === 'task.name')).toBe(true);
  await nameArrow.hover();
  await nameRemove.click();
  await expect.poll(async () => (await storeColumns(page, surface)).some(column => column.id === 'task.name')).toBe(false);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await storeColumns(page, surface)).some(column => column.id === 'task.name')).toBe(true);
  await nameArrow.click();
  await nameArrow.click();
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().view.sort)).toEqual([]);
  expect(await undoDepth(page)).toBe(depth);

  await chooseLocale(page, LOCALE_CASES.find(locale => locale.code === 'fa')!);
  await header(page, surface, 'task.time.start').locator('.task-grid-column-label').click();
  await floatHeader.click({ position: { x: 25, y: 10 }, modifiers: ['Shift'] });
  await expect(floatHeader.locator('.task-grid-column-sort')).toHaveText(/2$/);
  await expect(floatLabel).toBeVisible();
  const rtlLabelRoom = await labelRoom(floatLabel);
  expect(rtlLabelRoom.shown).toBeGreaterThanOrEqual(rtlLabelRoom.needed);
  await floatLabel.hover();
  const rtlLabelBox = (await floatLabel.boundingBox())!;
  const rtlArrowBox = (await floatHeader.locator('.task-grid-column-sort').boundingBox())!;
  const rtlRemoveBox = (await floatHeader.locator('.task-grid-remove-column').boundingBox())!;
  expect(rtlLabelBox.x + rtlLabelBox.width).toBeLessThanOrEqual(rtlRemoveBox.x);
  expect(rtlArrowBox.x + rtlArrowBox.width).toBeLessThanOrEqual(rtlLabelBox.x + 0.5);
});

test('takenlijst naast de Gantt: eigen plus en eigen kolommen; het lint opent de kiezer van de Tabel', async ({ page, ops: _ops }) => {
  await seedProject(page, [{ name: 'Ruwbouw', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 }]);
  await expect(shell(page, 'gantt-task-grid').locator('[role="grid"]')).toBeVisible();
  expect(await headerIds(page, 'gantt-task-grid')).toEqual(GANTT_DEFAULT_IDS);

  await shell(page, 'gantt-task-grid').locator('.task-grid-add-column').click();
  const chooser = page.getByRole('dialog', { name: CHOOSER });
  await chooser.getByRole('searchbox', { name: SEARCH }).fill('start');
  await chooser.getByRole('region', { name: SEARCH_RESULTS })
    .getByRole('menuitemcheckbox', { name: /^Start$/ }).click();
  await expect.poll(() => headerIds(page, 'gantt-task-grid')).toEqual([...GANTT_DEFAULT_IDS, 'task.time.start']);
  expect((await storeColumns(page, 'full-task-grid')).map(column => column.id)).toEqual(TABLE_DEFAULT_IDS);

  await openTable(page);
  const columnsButton = page.getByRole('button', { name: /^(Choose the columns of the Table view|Kolommen van de Tabel-weergave kiezen)$/ });
  await columnsButton.click();
  await expect(chooser).toBeVisible();
  await expect(shell(page, 'full-task-grid').locator('.task-grid-add-column')).toHaveAttribute('aria-expanded', 'true');
  await columnsButton.click();
  await expect(chooser).toHaveCount(0);
  expect(await page.evaluate(() => window.__OPS__!.store.getState().ui.showColumnsDialog)).toBe(false);
  await columnsButton.click();
  await expect(chooser).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(chooser).toHaveCount(0);
  await page.evaluate(() => window.__OPS__!.store.getState().setUI({ showResourcePanel: true, resourcePanelDocked: true }));
  await expect(shell(page, 'full-task-grid')).toBeVisible();
  await columnsButton.click();
  await expect(chooser).toBeVisible();
  await columnsButton.click();
  await expect(chooser).toHaveCount(0);
  await page.evaluate(() => window.__OPS__!.store.getState().setUI({ showResourcePanel: false, resourcePanelDocked: false }));

  await page.evaluate(() => window.__OPS__!.store.getState().setUI({ showClassicViewControls: true }));
  await page.getByRole('button', { name: /^(View|Beeld)$/ }).click();
  await expect(shell(page, 'full-task-grid')).toHaveCount(0);
  await page.locator('.ribbon-display-grid button', { hasText: /^(Columns…|Kolommen…)$/ }).click();
  await expect(chooser).toBeVisible();
  await expect(shell(page, 'full-task-grid').locator('.task-grid-add-column')).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => window.__OPS__!.store.getState().ui.activeRibbonTab)).toBe('table');

  await header(page, 'full-task-grid', 'task.wbsCode').click();
  await expect(chooser).toHaveCount(0);
});

async function openCategory(chooser: Locator, label: 'Calculated' | 'Custom'): Promise<Locator> {
  const section = chooser.locator('.task-grid-column-chooser-categories > section')
    .nth(CATEGORIES.findIndex(category => category.test(label)));
  const button = section.locator('.task-grid-column-chooser-category');
  if (await button.getAttribute('aria-expanded') !== 'true') await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  return section;
}

test('andere gidsen: velden als kolom toevoegen met het plusje, onder Berekend en Aangepast', async ({ page, ops: _ops }) => {
  await seedProject(page, [{ name: 'Ruwbouw', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 }]);
  await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    s.addActivityCodeType('Discipline');
    s.addCustomField('Aannemer', 'text');
  });

  await page.getByRole('button', { name: /^(View|Beeld)$/ }).click();
  await expect(page.locator('.ribbon-display-grid')).toHaveCount(0);
  await expect(page.locator('.ribbon-content button', { hasText: /^(Columns…|Kolommen…)$/ })).toHaveCount(0);

  const surface = 'gantt-task-grid';
  const plus = shell(page, surface).locator('.task-grid-add-column');
  const chooser = page.getByRole('dialog', { name: CHOOSER });
  await expect(shell(page, surface).locator('[role="grid"]')).toBeVisible();
  expect(await headerIds(page, surface)).toEqual(GANTT_DEFAULT_IDS);
  let depth = await undoDepth(page);
  await plus.click();
  await (await openCategory(chooser, 'Calculated'))
    .getByRole('menuitemcheckbox', { name: /^(Critical|Kritiek)$/ }).click();
  await expect(chooser).toHaveCount(0);
  await expect.poll(() => headerIds(page, surface)).toEqual([...GANTT_DEFAULT_IDS, 'task.time.isCritical']);
  expect(await undoDepth(page)).toBe(++depth);
  await plus.click();
  await (await openCategory(chooser, 'Calculated'))
    .getByRole('menuitemcheckbox', { name: /^(Total float|Totale speling)$/ }).click();
  await expect(chooser).toHaveCount(0);
  const withFloat = [...GANTT_DEFAULT_IDS, 'task.time.isCritical', 'task.time.totalFloat'];
  await expect.poll(() => headerIds(page, surface)).toEqual(withFloat);
  expect(await undoDepth(page)).toBe(++depth);

  await plus.click();
  const calculated = await openCategory(chooser, 'Calculated');
  for (const [name, checked] of [
    [/^(Early start|Vroegste start)$/, 'false'],
    [/^(Early finish|Vroegste einde)$/, 'false'],
    [/^(Late start|Laatste start)$/, 'false'],
    [/^(Late finish|Laatste einde)$/, 'false'],
    [/^(Free float|Vrije speling)$/, 'false'],
    [/^(Interfering float|Interfererende speling)$/, 'false'],
    [/^(Total float|Totale speling)$/, 'true'],
    [/^(Critical|Kritiek)$/, 'true'],
  ] as const) {
    await expect(calculated.getByRole('menuitemcheckbox', { name })).toHaveAttribute('aria-checked', checked);
  }

  const custom = await openCategory(chooser, 'Custom');
  await expect(custom.getByRole('menuitemcheckbox', { name: 'Discipline', exact: true }))
    .toHaveAttribute('aria-checked', 'false');
  await custom.getByRole('menuitemcheckbox', { name: 'Aannemer', exact: true }).click();
  await expect(chooser).toHaveCount(0);
  await expect.poll(async () => (await headerIds(page, surface)).length).toBe(withFloat.length + 1);
  const ids = await headerIds(page, surface);
  expect(ids.slice(0, -1)).toEqual(withFloat);
  expect(ids[ids.length - 1]).toMatch(/^custom-field:/);
  expect(await undoDepth(page)).toBe(++depth);

  await openTable(page);
  expect(await headerIds(page, 'full-task-grid')).toEqual(TABLE_DEFAULT_IDS);
});
