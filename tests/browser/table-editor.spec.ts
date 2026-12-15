// Karakterisering van het gedeelde DOM-raster: de tabel opent een naamcel via het toetsenbord,
// commit met Enter en bewaart één undo-stap.
import type { Locator, Page } from '@playwright/test';
import { expect, seedProject, state, test } from './fixtures/ops';
import { checkPublishedSelection } from './fixtures/publishedSelection';

function taskRow(page: Page, taskId: string, surfaceId = 'full-task-grid'): Locator {
  return page.locator(
    `[data-task-grid-surface-id="${surfaceId}"] [data-grid-data-row="true"][data-grid-row-key="${taskId}"]`,
  );
}

function taskCell(page: Page, taskId: string, columnId: string): Locator {
  return taskRow(page, taskId).locator(
    `[data-grid-data-cell="true"][data-grid-column-id="${columnId}"]`,
  );
}

test('table surface: TableEditor navigeert, commit en Ctrl+Z via echte toetsen', async ({ page, ops: _ops }, info) => {
  const [firstId, secondId] = await seedProject(page, [
    { name: 'Oorspronkelijke naam', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 },
    { name: 'Volgende rij', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 },
  ]);
  const before = await state(page);

  await page.getByRole('button', { name: /^(Table|Tabel)$/ }).click();
  const table = page.locator('[data-task-grid-surface-id="full-task-grid"] [role="grid"]');
  await expect(table).toBeVisible();
  const nameCell = taskCell(page, firstId, 'task.name');

  // Een gewone klik selecteert de cel; Enter opent de editor. Escape herstelt de celfocus.
  await nameCell.click();
  await page.keyboard.press('Enter');
  await expect(nameCell.locator('input')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(nameCell).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(taskCell(page, secondId, 'task.name')).toHaveAttribute('data-grid-active', 'true');
  await expect.poll(() => state(page).then(snapshot => snapshot.selectedTaskIds)).toEqual([secondId]);
  await page.keyboard.press('ArrowUp');
  await expect(nameCell).toHaveAttribute('data-grid-active', 'true');
  // De grid verplaatst DOM-focus pas in een volgend animatieframe (requestCellFocus → nextFrame);
  // wacht daarop zoals een gebruiker de focusrand ziet, anders landt de toets op de vorige cel.
  await expect(nameCell).toBeFocused();
  await page.keyboard.press('Enter');

  const input = nameCell.locator('input');
  await expect(input).toBeFocused();
  await input.fill('Naam via toetsenbord');
  await page.keyboard.press('Enter');

  await expect.poll(() => state(page).then(snapshot => (
    snapshot.tasks.find(task => task.id === firstId)?.name
  ))).toBe('Naam via toetsenbord');
  const committed = await state(page);
  expect(committed.undoDepth).toBe(before.undoDepth + 1);
  // Na de commit krijgt de volgende rij de focus pas in een volgend animatieframe. Een Escape die
  // daarvóór valt, landt op <body> (de input is al weg), zodat 'exit-to-container' nooit draait en
  // het late frame de cel alsnog focust — de flake onder belasting (verify op 9eed2903).
  await expect(taskCell(page, secondId, 'task.name')).toBeFocused();

  // Enter navigeert volgens bestaand tabelgedrag naar de volgende rij; Escape geeft het globale
  // Ctrl+Z-pad daarna weer de focus zonder een tweede mutatie te veroorzaken.
  await page.keyboard.press('Escape');
  await expect(table).toBeFocused();
  await page.keyboard.press('Control+z');

  await expect.poll(() => state(page).then(snapshot => (
    snapshot.tasks.find(task => task.id === firstId)?.name
  ))).toBe('Oorspronkelijke naam');
  const restored = await state(page);
  expect(restored.undoDepth).toBe(before.undoDepth);
  expect(restored.redoDepth).toBe(before.redoDepth + 1);
  await checkPublishedSelection(page, info);
});
