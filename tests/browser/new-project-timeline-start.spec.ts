import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, state, test, waitForOps, waitForWelcomeDialog } from './fixtures/ops';
import { ORIGIN_PADDING_DAYS } from '@/utils/ganttViewport';

const EXAMPLE = join(process.cwd(), 'public/examples/03-kantoorgebouw-zuidas.ifc');
const canvas = (page: Page) => page.getByTestId('gantt-primary-canvas');

const dateX = (page: Page, isoDate: string) => page.evaluate(
  date => window.__OPS__!.gantt.dateX(date),
  isoDate,
);
const projectView = (page: Page) => page.evaluate(() => {
  const s = window.__OPS__!.store.getState();
  return { startDate: s.project.startDate, zoom: s.view.zoom };
});

async function expectProjectStartAtOrigin(page: Page): Promise<void> {
  const { startDate, zoom } = await projectView(page);
  await expect.poll(() => dateX(page, startDate), {
    message: `projectstart ${startDate} staat niet op de oorsprong van de tijdlijn`,
  }).toBeCloseTo(ORIGIN_PADDING_DAYS * zoom, 0);
}

async function openExample(page: Page): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('button.ribbon-btn').filter({ hasText: /^(Open|Openen)$/ }).click();
  await (await chooser).setFiles({
    name: '03-kantoorgebouw-zuidas.ifc',
    mimeType: 'application/octet-stream',
    buffer: readFileSync(EXAMPLE),
  });
  await expect.poll(() => state(page).then(s => s.tasks.length)).toBeGreaterThan(0);
  await expect.poll(() => state(page).then(s => s.view.pendingFit)).toBe(false);
}

async function createEmptyProject(page: Page, startDate?: string): Promise<void> {
  await page.locator('[data-ops-ribbon-item="new"]').click();
  const dialog = page.locator('[data-ops-project-dialog="new"]');
  await expect(dialog).toBeVisible();
  if (startDate) {
    await dialog.getByRole('group', { name: /^(Startdatum|Start date)$/i }).locator('input').first().click();
    await page.keyboard.type(startDate.replace(/-/g, ''));
    await page.keyboard.press('Tab');
  }
  await dialog.locator('[data-ops-project-primary]').click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => state(page).then(s => s.tasks.length)).toBe(0);
}

async function panAway(page: Page): Promise<void> {
  await page.evaluate(() => window.__OPS__!.store.getState().setUI({ scrollMode: 'position', positionDivision: 'left-right' }));
  const box = (await canvas(page).boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.6);
  await page.mouse.wheel(0, 3000);
  await expect.poll(() => state(page).then(s => s.view.scrollX)).toBeGreaterThan(500);
}

test('app-start: de lege tijdlijn begint bij de projectstart', async ({ page, ops: _ops }) => {
  await expectProjectStartAtOrigin(page);
});

test('nieuw project na een geopend bestand, met eigen startdatum: tijdlijn op de projectstart', async ({ page, ops: _ops }) => {
  await openExample(page);
  const before = await state(page);
  await createEmptyProject(page, '01-03-2027');
  const after = await state(page);
  expect(after.documentIds.length).toBe(before.documentIds.length + 1);
  expect((await projectView(page)).startDate).toBe('2027-03-01');
  expect(after.view.zoom).toBe(30);
  await expectProjectStartAtOrigin(page);
});

test('nieuw project zonder ander document: tijdlijn op de projectstart', async ({ page, ops: _ops }) => {
  for (const locale of ['en', 'nl']) {
    for (const construction of [true, false]) {
      await page.evaluate(({ locale, construction }) => {
        localStorage.setItem('ops-locale', locale);
        localStorage.setItem('ops-constructionMode', JSON.stringify(construction));
      }, { locale, construction });
      await page.reload();
      await waitForOps(page);
      await waitForWelcomeDialog(page);
      await page.evaluate(() => window.__OPS__!.store.getState().setUI({ showWelcomeDialog: false, showTourOverlay: false }));
      await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe(locale);
      await createEmptyProject(page, '01-03-2027');
      await expectProjectStartAtOrigin(page);
      const calendar = await page.evaluate(() => window.__OPS__!.store.getState().calendar);
      expect(calendar.name).toBe(locale === 'nl'
        ? (construction ? 'Bouwkalender NL' : 'Standaardkalender')
        : (construction ? 'Construction calendar NL' : 'Standard calendar'));
      expect(calendar.workDays).toEqual([1, 2, 3, 4, 5]);
      expect(calendar.hoursPerDay).toBe(8);
      if (construction) expect(calendar.holidays.length).toBeGreaterThan(0);
      else expect(calendar.holidays).toEqual([]);
    }
  }
});

test('laatste tabblad sluiten en newDocument: het verse document begint bij de projectstart', async ({ page, ops: _ops }) => {
  await openExample(page);
  expect((await state(page)).documentIds.length).toBe(1);
  await page.locator('[data-ops-tabstrip] .ops-tab-close').first().click();
  await expect.poll(() => state(page).then(s => s.tasks.length)).toBe(0);
  await expectProjectStartAtOrigin(page);

  await openExample(page);
  await page.evaluate(() => window.__OPS__!.store.getState().newDocument());
  await expectProjectStartAtOrigin(page);
});

test('lege tijdlijn: Ctrl+0, kale 0 en Ctrl+Home brengen de projectstart terug in beeld', async ({ page, ops: _ops }) => {
  await createEmptyProject(page, '01-03-2027');

  await panAway(page);
  await canvas(page).click({ position: { x: 200, y: 200 } });
  await page.keyboard.press('Control+0');
  await expectProjectStartAtOrigin(page);

  await panAway(page);
  await canvas(page).click({ position: { x: 200, y: 200 } });
  await page.keyboard.press('0');
  await expectProjectStartAtOrigin(page);

  await page.keyboard.press('Control+/');
  const shortcuts = page.locator('[data-ops-shortcuts-dialog]');
  await expect(shortcuts).toBeVisible();
  await expect(shortcuts.getByText(/^(Spring naar statusdatum of vandaag|Jump to status date or today)$/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(shortcuts).toBeHidden();

  await page.evaluate(() => window.__OPS__!.store.getState().setProject({ statusDate: '2027-03-10' }));
  await panAway(page);
  await canvas(page).click({ position: { x: 200, y: 200 } });
  await page.keyboard.press('Control+Home');
  const { zoom } = await projectView(page);
  await expect.poll(() => dateX(page, '2027-03-10')).toBeCloseTo(3 * zoom, 0);
});

test('nieuw project: de eerste taak via de rij "Nieuwe taak" blijft in beeld', async ({ page, ops: _ops }) => {
  await createEmptyProject(page, '01-03-2027');
  await page.locator('text=/^(Nieuwe taak|New task)$/').first().click();
  await page.keyboard.type('Eerste taak');
  await page.keyboard.press('Enter');
  await expect.poll(() => state(page).then(s => s.tasks.length)).toBe(1);
  const start = (await state(page)).tasks[0]!.scheduleStart.slice(0, 10);
  const width = (await canvas(page).boundingBox())!.width;
  await expect.poll(() => dateX(page, start)).toBeGreaterThanOrEqual(0);
  expect(await dateX(page, start)).toBeLessThan(width);
});

test('sjabloon met fasen en latere start: zoom blijft gelijk, fasen in raster en Gantt, start in beeld', async ({ page, ops: _ops }) => {
  await page.locator('[data-ops-ribbon-item="new"]').click();
  const dialog = page.locator('[data-ops-project-dialog="new"]');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /^(Fasering-template|Phasing template|Template)/i }).first().click();
  await page.getByRole('option', { name: /^(Woningbouw|Residential)/i }).click();
  const later = new Date();
  later.setFullYear(later.getFullYear() + 1, later.getMonth(), 1);
  const pad = (n: number) => String(n).padStart(2, '0');
  const laterIso = `${later.getFullYear()}-${pad(later.getMonth() + 1)}-01`;
  const showWeeks = page.getByRole('checkbox', { name: /^(Contractweken weergeven|Show contract weeks)$/ });
  const follow = page.getByRole('checkbox', { name: /^(Projectstart volgen|Follow project start)$/ });
  const contract = page.getByRole('group', { name: /^(Contractstartdatum|Contract start date)$/ }).locator('input');
  await expect(showWeeks).not.toBeChecked();
  await showWeeks.check();
  await expect(follow).toBeChecked();
  await expect(contract.first()).toBeDisabled();
  await dialog.getByRole('group', { name: /^(Startdatum|Start date)$/i }).locator('input').first().click();
  await page.keyboard.type(`01${pad(later.getMonth() + 1)}${later.getFullYear()}`);
  await page.keyboard.press('Tab');
  await expect(contract.nth(2)).toHaveValue(String(later.getFullYear()));
  await follow.uncheck();
  await contract.first().fill('07');
  await page.keyboard.press('Tab');
  await dialog.locator('[data-ops-project-primary]').click();
  await expect(dialog).toBeHidden();

  const after = await state(page);
  expect(after.tasks.length).toBeGreaterThan(0);
  const lang = await page.evaluate(() => document.documentElement.lang);
  expect(after.tasks[0]!.name).toBe(lang === 'nl' ? 'Bouwplaats & grondwerk' : 'Site setup & groundwork');
  expect(after.view.zoom).toBe(30);
  expect(after.viewRows.map(row => row.kind === 'task' ? row.taskId : null)).toEqual(after.tasks.map(task => task.id));
  await expect(page.locator(
    `[data-task-grid-surface-id="gantt-task-grid"] [data-grid-data-row="true"][data-grid-row-key="${after.tasks[0]!.id}"]`,
  )).toBeVisible();
  const first = after.tasks[0]!;
  await expect.poll(() => page.evaluate(id => window.__OPS__!.gantt.taskBarPoint(id), first.id)).not.toBeNull();
  expect((await projectView(page)).startDate).toBe(laterIso);
  await expectProjectStartAtOrigin(page);
  const storedContract = () => page.evaluate(() => {
    const { showContractWeeks, contractStartDate } = window.__OPS__!.store.getState().project;
    return [showContractWeeks, contractStartDate ?? null];
  });
  expect(await storedContract()).toEqual([true, laterIso.slice(0, 8) + '07']);
  await page.getByRole('button', { name: /^(File|Bestand)$/ }).first().click();
  await page.locator('.backstage-sidebar').getByRole('button', { name: /^(Project settings|Projectinstellingen)$/ }).click();
  await expect(follow).not.toBeChecked();
  await expect(contract.first()).toHaveValue('07');
  const discard = page.locator('[data-ops-project-info-discard]');
  const apply = page.locator('[data-ops-project-info-actions]').getByRole('button', { name: /^(Apply|Toepassen)$/ });
  await contract.first().fill('32');
  await page.keyboard.press('Tab');
  await expect(contract.first()).toHaveAttribute('aria-invalid', 'true');
  await expect(apply).toBeDisabled();
  await discard.click();
  await expect(contract.first()).toHaveValue('07');
  await expect(discard).toHaveCount(0);
  await page.locator('[data-ops-project-name]').fill('Concept');
  await contract.first().click();
  await page.keyboard.type('31022026');
  await page.keyboard.press('Tab');
  await expect(contract.first()).toHaveAttribute('aria-invalid', 'true');
  await discard.click();
  await expect(contract.first()).toHaveValue('07');
  await expect(contract.nth(1)).toHaveValue(pad(later.getMonth() + 1));
  await expect(contract.first()).not.toHaveAttribute('aria-invalid', 'true');
  await follow.check();
  await expect(contract.first()).toHaveValue('01');
  await apply.click();
  await expect.poll(storedContract).toEqual([true, null]);
});

test('alleen een einddatum: eerst advies, dan een expliciete start en daarna alleen een controle', async ({ page, ops: _ops }) => {
  await page.locator('[data-ops-ribbon-item="new"]').click();
  const dialog = page.locator('[data-ops-project-dialog="new"]');
  const start = dialog.getByRole('group', { name: /^(Startdatum|Start date)$/i });
  await expect(start).toBeVisible();
  await dialog.getByRole('button', { name: /^(Startdatum wissen|Clear start date)$/ }).click();
  await expect(start.locator('input').first()).toHaveValue('');
  await expect(dialog.locator('[data-ops-project-primary]')).toBeDisabled();
  const end = dialog.getByRole('group', { name: /^(Einddatum|End date)$/i });
  await end.locator('input').first().click();
  await page.keyboard.type('05032027');
  const weeks = page.getByRole('checkbox', { name: /^(Contractweken weergeven|Show contract weeks)$/ });
  const follow = page.getByRole('checkbox', { name: /^(Projectstart volgen|Follow project start)$/ });
  const contract = page.getByRole('group', { name: /^(Contractstartdatum|Contract start date)$/ }).locator('input');
  const expectLinkedContract = async (date: string) => {
    await expect(weeks).toBeChecked();
    await expect(follow).toBeChecked();
    await expect(contract.first()).toBeDisabled();
    await expect(contract.first()).toHaveValue(date.slice(8, 10));
    await expect(contract.nth(1)).toHaveValue(date.slice(5, 7));
    await expect(contract.nth(2)).toHaveValue(date.slice(0, 4));
  };
  await weeks.check();
  await expectLinkedContract('');
  await dialog.locator('[data-ops-project-primary]').click();
  await expect(dialog).toBeHidden();
  expect((await projectView(page)).startDate).toBe('');
  await page.getByText(/^(Nieuwe taak|New task)$/).first().click();
  await page.keyboard.type('Dek monteren');
  await page.keyboard.press('Enter');
  await expect.poll(() => state(page).then(s => s.tasks.length)).toBe(1);
  const openSettings = async () => {
    await page.getByRole('button', { name: /^(File|Bestand)$/ }).first().click();
    await page.locator('.backstage-sidebar').getByRole('button', { name: /^(Project settings|Projectinstellingen)$/ }).click();
  };
  await openSettings();
  const feedback = page.locator('[data-ops-finish-advice]');
  await expect(feedback).toHaveCount(0);
  await page.getByRole('button', { name: /^(Terugrekenen|Calculate backwards)$/ }).click();
  await expect(feedback).toContainText('01-03-2027');
  await expect(feedback).toContainText('Dek monteren');
  const choose = feedback.getByRole('button', { name: /^(Startdatum overnemen|Use this start date)$/ });
  await expectLinkedContract('');
  await choose.click();
  await expectLinkedContract('2027-03-01');
  expect((await projectView(page)).startDate).toBe('');
  await page.locator('[data-ops-project-info-actions]').getByRole('button', { name: /^(Apply|Toepassen)$/ }).click();
  await expect.poll(() => projectView(page).then(p => p.startDate)).toBe('2027-03-01');
  expect((await state(page)).tasks[0].scheduleStart.slice(0, 10)).toBe('2027-03-01');
  await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    s.updateTask(s.tasks[0].id, { constraint: { type: 'SNET', date: '2027-03-02' } });
  });
  const snapshot = () => page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    return [s.project, s.tasks, s.scheduleStale];
  });
  const before = await snapshot();
  await openSettings();
  await expect(feedback).toHaveCount(0);
  await page.getByRole('button', { name: /^(Einddatum toetsen|Check end date)$/ }).click();
  await expect(feedback).toContainText('08-03-2027');
  await expectLinkedContract('2027-03-01');
  await expect(feedback).toContainText(/1 (werkdag|work(ing)? day)/i);
  await expect(choose).toHaveCount(0);
  expect(await snapshot()).toEqual(before);
  const projectName = page.locator('[data-ops-project-name]');
  const apply = page.locator('[data-ops-project-info-actions]').getByRole('button', { name: /^(Apply|Toepassen)$/ });
  const startDay = page.getByRole('group', { name: /^(Startdatum|Start date)$/i }).locator('input').first();
  const endDay = page.getByRole('group', { name: /^(Einddatum|End date)$/i }).locator('input').first();
  for (const [day, stored] of [[startDay, '01'], [endDay, '05']] as const) {
    await day.fill('32');
    await projectName.click();
    await expect(day).toHaveAttribute('aria-invalid', 'true');
    await expect(apply).toBeDisabled();
    await page.locator('[data-ops-project-info-discard]').click();
    await projectName.fill('Brugdek');
    await expect(apply).toBeEnabled();
    await expect(day).toHaveValue(stored);
  }
  await apply.click();
  await expect.poll(() => page.evaluate(() => {
    const { name, startDate, endDate } = window.__OPS__!.store.getState().project;
    return [name, startDate, endDate];
  })).toEqual(['Brugdek', '2027-03-01', '2027-03-05']);
  await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    const deck = s.tasks[0];
    const time = { ...deck.time, scheduleDuration: 1 };
    s.updateTask(deck.id, { time, constraint: { type: 'SNLT', date: '2027-02-26' } });
    let predecessorId = deck.id;
    for (const name of ['Bevestigen', 'Afstellen', 'Testen', 'Overdracht']) {
      const successorId = s.addTask({ name, time: { ...time } });
      s.addSequence({ predecessorId, successorId, type: 'FINISH_START', lagDays: 0 });
      predecessorId = successorId;
    }
  });
  await openSettings();
  await page.getByRole('button', { name: /^(Einddatum toetsen|Check end date)$/ }).click();
  await expect(feedback.locator('.alert')).toContainText('Dek monteren');
  await expect(feedback).toContainText(/(Berekend einde op|Calculated finish on) 05-03-2027/);
  await expect(feedback).toContainText(/Dek monteren.* → Bevestigen → Afstellen → Testen → Overdracht/);
});
