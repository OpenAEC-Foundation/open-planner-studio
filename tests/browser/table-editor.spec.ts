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

async function addTableTaskDuringGesture(page: Page, name: string): Promise<string> {
  const id = await page.evaluate((taskName) => {
    const store = window.__OPS__!.store.getState();
    const createdId = store.addTask({ name: taskName, manuallyScheduled: true });
    const current = window.__OPS__!.store.getState().tasks.find(task => task.id === createdId)!;
    window.__OPS__!.store.getState().updateTask(createdId, {
      time: {
        ...current.time,
        scheduleStart: '2026-09-07',
        scheduleFinish: '2026-09-18',
        earlyStart: '2026-09-07',
        earlyFinish: '2026-09-18',
        scheduleDuration: 10,
      },
    });
    window.__OPS__!.store.getState().runCPM();
    return createdId;
  }, name);
  await expect.poll(() => state(page).then(snapshot => snapshot.tasks.some(task => task.id === id))).toBe(true);
  return id;
}

async function rowPoint(row: Locator, zone: 'center' | 'after' = 'center'): Promise<{ x: number; y: number }> {
  const bounds = await row.boundingBox();
  expect(bounds).not.toBeNull();
  return {
    x: bounds!.x + Math.min(120, bounds!.width / 2),
    y: zone === 'after' ? bounds!.y + bounds!.height - 2 : bounds!.y + bounds!.height / 2,
  };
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

/**
 * Houdt browserframes vast tot de teruggegeven `release`: het volgende frame komt dan aantoonbaar ná
 * de toetsen daartussen, zoals op een belaste runner. De toetsen zelf blijven echte browser-events.
 */
async function holdAnimationFrames(page: Page): Promise<() => Promise<void>> {
  await page.evaluate(() => {
    const held = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    const originalRequest = window.requestAnimationFrame;
    const originalCancel = window.cancelAnimationFrame;
    window.requestAnimationFrame = (callback) => {
      const id = nextId++;
      held.set(id, callback);
      return id;
    };
    window.cancelAnimationFrame = (id) => { held.delete(id); };
    (window as unknown as { __opsReleaseFrames?: () => void }).__opsReleaseFrames = () => {
      window.requestAnimationFrame = originalRequest;
      window.cancelAnimationFrame = originalCancel;
      const callbacks = [...held.values()];
      held.clear();
      const now = performance.now();
      for (const callback of callbacks) callback(now);
    };
  });
  return () => page.evaluate(() => {
    (window as unknown as { __opsReleaseFrames?: () => void }).__opsReleaseFrames?.();
  });
}

// Rode fase (CI, PR #200): de pijltoets plande de focus van de nieuwe actieve cel voor het volgende
// frame; kwam dat frame pas ná de Enter, dan pakte die cel de focus terug van het invoerveld dat de
// editor net had gefocust. De editor stond open, maar getypte tekst kwam er niet in.
test('table surface: een celfocus uit het vorige frame berooft de net geopende editor niet', async ({ page, ops: _ops }) => {
  const [firstId, secondId] = await seedProject(page, [
    { name: 'Oorspronkelijke naam', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 },
    { name: 'Volgende rij', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 },
  ]);
  await page.getByRole('button', { name: /^(Table|Tabel)$/ }).click();
  const nameCell = taskCell(page, firstId, 'task.name');
  const secondCell = taskCell(page, secondId, 'task.name');
  await nameCell.click();
  await page.keyboard.press('ArrowDown');
  await expect(secondCell).toBeFocused();

  const releaseFrames = await holdAnimationFrames(page);
  await page.keyboard.press('ArrowUp');
  await expect(nameCell).toHaveAttribute('data-grid-active', 'true');
  await page.keyboard.press('Enter');
  const input = nameCell.locator('input');
  await expect(input).toBeFocused();
  await releaseFrames();

  await expect(input).toBeFocused();
  await page.keyboard.type('Naam na traag frame');
  await page.keyboard.press('Enter');
  await expect.poll(() => state(page).then(snapshot => (
    snapshot.tasks.find(task => task.id === firstId)?.name
  ))).toBe('Naam na traag frame');
});

const THREE_ROWS = [
  { name: 'Eerste rij', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 },
  { name: 'Tweede rij', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 },
  { name: 'Derde rij', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 },
];

/** Klik de naamcel, open de editor met Enter en geef het (gefocuste) invoerveld terug. */
async function openNameEditor(page: Page, taskId: string): Promise<Locator> {
  const cell = taskCell(page, taskId, 'task.name');
  await cell.click();
  await expect(cell).toBeFocused();
  await page.keyboard.press('Enter');
  const input = cell.locator('input');
  await expect(input).toBeFocused();
  return input;
}

// Rode fase (r.88-race, H3): na een Enter-commit of een Escape-annuleren verdween het invoerveld
// meteen, maar verhuisde de grid de DOM-focus pas in het volgende animatieframe. Een Escape daartussen
// landde op <body>: 'exit-to-container' draaide niet en het late frame focuste alsnog de cel. De
// frames blijven vastgehouden tot na de Escape, zoals op een belaste machine; de toetsen zijn echt.
test('table surface: Escape vlak na commit of annuleren gaat niet verloren vóór het focusframe', async ({ page, ops: _ops }) => {
  const [firstId, secondId] = await seedProject(page, THREE_ROWS);
  await page.getByRole('button', { name: /^(Table|Tabel)$/ }).click();
  const table = page.locator('[data-task-grid-surface-id="full-task-grid"] [role="grid"]');
  const secondCell = taskCell(page, secondId, 'task.name');

  const input = await openNameEditor(page, firstId);
  await input.fill('Naam vóór Escape');
  let releaseFrames = await holdAnimationFrames(page);
  await page.keyboard.press('Enter');
  await expect.poll(() => state(page).then(snapshot => (
    snapshot.tasks.find(task => task.id === firstId)?.name
  ))).toBe('Naam vóór Escape');
  await expect(secondCell).toHaveAttribute('data-grid-active', 'true');
  await page.keyboard.press('Escape');
  await releaseFrames();
  await expect(table).toBeFocused();

  // Annuleren: de eerste Escape sluit de editor, de tweede valt nog vóór het focusframe.
  const secondInput = await openNameEditor(page, secondId);
  releaseFrames = await holdAnimationFrames(page);
  await page.keyboard.press('Escape');
  await expect(secondInput).toHaveCount(0);
  await page.keyboard.press('Escape');
  await releaseFrames();
  await expect(table).toBeFocused();
  expect((await state(page)).tasks.find(task => task.id === secondId)?.name).toBe('Tweede rij');
});

// Rode fase (H3, zelfde venster): een pijltoets of Enter vlak na de commit landde ook op <body> en
// ging verloren; daarna focuste het late frame de volgende cel alsof er niets was ingetoetst.
test('table surface: pijltoets en Enter vlak na een commit werken op de volgende cel', async ({ page, ops: _ops }) => {
  const [firstId, secondId, thirdId] = await seedProject(page, THREE_ROWS);
  await page.getByRole('button', { name: /^(Table|Tabel)$/ }).click();
  const secondCell = taskCell(page, secondId, 'task.name');
  const thirdCell = taskCell(page, thirdId, 'task.name');

  const input = await openNameEditor(page, firstId);
  await input.fill('Eerste commit');
  let releaseFrames = await holdAnimationFrames(page);
  await page.keyboard.press('Enter');
  await expect(secondCell).toHaveAttribute('data-grid-active', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(thirdCell).toHaveAttribute('data-grid-active', 'true');
  await releaseFrames();
  await expect(thirdCell).toBeFocused();

  const again = await openNameEditor(page, firstId);
  await again.fill('Tweede commit');
  releaseFrames = await holdAnimationFrames(page);
  await page.keyboard.press('Enter');
  await expect(secondCell).toHaveAttribute('data-grid-active', 'true');
  await page.keyboard.press('Enter');
  const secondInput = secondCell.locator('input');
  await expect(secondInput).toBeFocused();
  await releaseFrames();
  await expect(secondInput).toBeFocused();
  await secondInput.fill('Via Enter vóór het frame');
  await page.keyboard.press('Enter');
  await expect.poll(() => state(page).then(snapshot => (
    snapshot.tasks.find(task => task.id === secondId)?.name
  ))).toBe('Via Enter vóór het frame');
});

// Rode fase (H3, selectiemodus): na een pijltoets stond de focus van de nieuwe cel nog open voor het
// volgende frame. Een Escape daartussen zette de focus wel op de gridcontainer, maar het late frame
// pakte hem terug voor de cel.
test('table surface: Escape vlak na een pijltoets houdt de focus op de gridcontainer', async ({ page, ops: _ops }) => {
  const [firstId, secondId] = await seedProject(page, THREE_ROWS);
  await page.getByRole('button', { name: /^(Table|Tabel)$/ }).click();
  const table = page.locator('[data-task-grid-surface-id="full-task-grid"] [role="grid"]');
  const firstCell = taskCell(page, firstId, 'task.name');
  await firstCell.click();
  await expect(firstCell).toBeFocused();

  const releaseFrames = await holdAnimationFrames(page);
  await page.keyboard.press('ArrowDown');
  await expect(taskCell(page, secondId, 'task.name')).toHaveAttribute('data-grid-active', 'true');
  await page.keyboard.press('Escape');
  await releaseFrames();
  await expect(table).toBeFocused();
});

// Rode fase vóór de refactor: de nieuwe DOM-rij bestond zichtbaar, maar de listener hield de oude
// rows/tasksById vast en kon er geen droptarget voor tekenen. De drag zelf gebruikt echte muisevents.
test('table surface: rowdrag gebruikt actuele DOM-rijen en commit eenmaal', async ({ page, ops: _ops }) => {
  const [firstId, secondId] = await seedProject(page, [
    { name: 'Tabelrij A', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 },
    { name: 'Tabelrij B', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 },
  ]);
  await page.getByRole('button', { name: /^(Table|Tabel)$/ }).click();
  const source = await rowPoint(taskRow(page, firstId));
  const existingTargetRow = taskRow(page, secondId);
  const existingTarget = await rowPoint(existingTargetRow, 'after');

  await page.mouse.move(source.x, source.y);
  await page.mouse.down();
  await page.mouse.move(existingTarget.x, existingTarget.y);
  await expect(existingTargetRow).toHaveAttribute('data-grid-drop-zone', /before|after|nest/);

  // Fixture-update midden in de echte pointergesture: DOM-index, rows en tasksById veranderen.
  const thirdId = await addTableTaskDuringGesture(page, 'Tabelrij C, tijdens sleep toegevoegd');
  const midGesture = await state(page);
  const newTargetRow = taskRow(page, thirdId);
  const newTarget = await rowPoint(newTargetRow, 'after');

  await page.mouse.move(newTarget.x, newTarget.y);
  await expect(newTargetRow).toHaveAttribute('data-grid-drop-zone', /before|after|nest/);
  await page.mouse.up();

  await expect.poll(() => state(page).then(snapshot => snapshot.tasks.at(-1)?.id)).toBe(firstId);
  const dropped = await state(page);
  expect(dropped.tasks.map(task => task.id)).toEqual([secondId, thirdId, firstId]);
  expect(dropped.undoDepth).toBe(midGesture.undoDepth + 1);
});

test('table surface: rowdrag Escape annuleert zonder mutatie', async ({ page, ops: _ops }) => {
  const [firstId, secondId] = await seedProject(page, [
    { name: 'Tabel vooraan', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 },
    { name: 'Tabel achteraan', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 },
  ]);
  await page.getByRole('button', { name: /^(Table|Tabel)$/ }).click();
  const before = await state(page);
  const html = page.locator('html');
  const textSelection = () => page.evaluate(() => window.getSelection()?.toString() ?? '');
  const source = await rowPoint(taskRow(page, firstId));
  const targetRow = taskRow(page, secondId);
  const secondLabel = targetRow.locator('.full-task-grid-name-label');
  const target = await rowPoint(targetRow, 'after');
  await page.evaluate(() => {
    const frame = document.createElement('iframe');
    frame.id = 'row-drag-focus-elsewhere';
    frame.srcdoc = '<input aria-label="elders">';
    document.body.append(frame);
  });
  const focusElsewhere = () => page.frameLocator('#row-drag-focus-elsewhere').getByLabel('elders').focus();

  const startDrag = async () => {
    await page.mouse.move(source.x, source.y);
    await page.mouse.down();
    await page.mouse.move(target.x, target.y, { steps: 6 });
    await expect(targetRow).toHaveAttribute('data-grid-drop-zone', /before|after|nest/);
    await expect(html).toHaveAttribute('data-ops-row-dragging', 'active');
    await expect(secondLabel).toHaveCSS('-webkit-user-select', 'none');
    await expect(secondLabel).toHaveCSS('cursor', 'grabbing');
  };
  const expectReleased = async () => {
    await expect(html).not.toHaveAttribute('data-ops-row-dragging');
    await expect(targetRow).not.toHaveAttribute('data-grid-drop-zone', /before|after|nest/);
    await expect(secondLabel).not.toHaveCSS('-webkit-user-select', 'none');
  };

  await startDrag();
  await page.keyboard.press('Escape');
  await expectReleased();
  await page.mouse.up();
  expect(await textSelection()).toBe('');

  await startDrag();
  await focusElsewhere();
  await expectReleased();
  await page.mouse.up();

  await page.evaluate(() => window.__OPS__!.store.getState().setSort([
    { field: { src: 'builtin', key: 'name' }, dir: 'asc' },
  ]));
  const sortedSourceRow = taskRow(page, secondId);
  const sortedTargetRow = taskRow(page, firstId);
  const sortedTargetLabel = sortedTargetRow.locator('.full-task-grid-name-label');
  const startBlockedDrag = async () => {
    const start = await rowPoint(sortedSourceRow);
    const end = await rowPoint(sortedTargetRow, 'after');
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 6 });
    await expect(html).toHaveAttribute('data-ops-row-dragging', 'blocked');
    await expect(sortedTargetRow).not.toHaveAttribute('data-grid-drop-zone', /before|after|nest/);
    await expect(sortedTargetLabel).toHaveCSS('-webkit-user-select', 'none');
    await expect(sortedTargetLabel).not.toHaveCSS('cursor', 'grabbing');
    expect(await textSelection()).toBe('');
  };
  const expectBlockedReleased = async () => {
    await expect(html).not.toHaveAttribute('data-ops-row-dragging');
    await expect(sortedTargetLabel).not.toHaveCSS('-webkit-user-select', 'none');
  };

  await startBlockedDrag();
  await page.keyboard.press('Escape');
  await expectBlockedReleased();
  await page.mouse.up();

  await startBlockedDrag();
  await focusElsewhere();
  await expectBlockedReleased();
  await page.mouse.up();

  await startBlockedDrag();
  await page.mouse.up();
  await expectBlockedReleased();
  expect(await textSelection()).toBe('');

  const after = await state(page);
  expect(after.tasks.map(task => task.id)).toEqual(before.tasks.map(task => task.id));
  expect(after.undoDepth).toBe(before.undoDepth);

  await page.evaluate(() => window.__OPS__!.store.getState().setSort([]));
  await expect(taskRow(page, firstId)).toBeVisible();
  const replay = (ending: 'mouseup' | 'buttonless-move' | 'blur') => page.evaluate(({ ending, fromId, toId }) => {
    const row = (id: string) => document.querySelector<HTMLElement>(
      `[data-task-grid-surface-id="full-task-grid"] [data-grid-data-row="true"][data-grid-row-key="${id}"]`,
    )!;
    const label = row(fromId).querySelector<HTMLElement>('.full-task-grid-name-label')!;
    const box = label.getBoundingClientRect();
    const x = box.left + 8;
    const to = { y: row(toId).getBoundingClientRect().bottom - 2 };
    label.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: x, clientY: box.top + box.height / 2, button: 0, buttons: 1 }));
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: to.y, buttons: 1 }));
    const lockedAtPromotion = document.documentElement.dataset.opsRowDragging ?? null;
    if (ending === 'mouseup') window.dispatchEvent(new MouseEvent('mouseup', { clientX: x, clientY: to.y, button: 0, buttons: 0 }));
    if (ending === 'buttonless-move') window.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: to.y, buttons: 0 }));
    if (ending === 'blur') window.dispatchEvent(new Event('blur'));
    return { lockedAtPromotion, lockedAfter: document.documentElement.dataset.opsRowDragging ?? null };
  }, { ending, fromId: firstId, toId: secondId });

  for (const ending of ['buttonless-move', 'blur'] as const) {
    expect(await replay(ending)).toEqual({ lockedAtPromotion: 'active', lockedAfter: null });
    await expectReleased();
    expect((await state(page)).tasks.map(task => task.id)).toEqual([firstId, secondId]);
  }
  expect(await replay('mouseup')).toEqual({ lockedAtPromotion: 'active', lockedAfter: null });
  await expectReleased();
  await expect.poll(() => state(page).then(snapshot => snapshot.tasks.map(task => task.id))).toEqual([secondId, firstId]);
});

test('table surface: ingebedde en volledige DOM-grid leveren dezelfde zichtbare rijuitkomst', async ({ page, ops: _ops }) => {
  const [firstId, secondId, thirdId] = await seedProject(page, [
    { name: 'Gedeeld A', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 },
    { name: 'Gedeeld B', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 },
    { name: 'Gedeeld C', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 },
  ]);
  const before = await state(page);
  const secondGanttLabel = taskRow(page, secondId, 'gantt-task-grid').locator('.full-task-grid-name-label');
  const sourceLabel = taskRow(page, firstId, 'gantt-task-grid').locator('.full-task-grid-name-label');
  const sourceBounds = await sourceLabel.boundingBox();
  expect(sourceBounds).not.toBeNull();
  const source = { x: sourceBounds!.x + 12, y: sourceBounds!.y + sourceBounds!.height / 2 };
  const targetRow = taskRow(page, thirdId, 'gantt-task-grid');
  const target = { x: source.x, y: (await rowPoint(targetRow, 'after')).y };

  await page.mouse.move(source.x, source.y);
  await page.mouse.down();
  await page.mouse.move(target.x, target.y, { steps: 12 });
  await expect(targetRow).toHaveAttribute('data-grid-drop-zone', /before|after|nest/);
  await expect(page.locator('html')).toHaveAttribute('data-ops-row-dragging', 'active');
  await expect(secondGanttLabel).toHaveCSS('-webkit-user-select', 'none');
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('');
  await page.mouse.up();
  await expect(page.locator('html')).not.toHaveAttribute('data-ops-row-dragging');
  await expect(secondGanttLabel).not.toHaveCSS('-webkit-user-select', 'none');
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('');
  await expect.poll(() => state(page).then(snapshot => snapshot.tasks.map(task => task.id)))
    .toEqual([secondId, thirdId, firstId]);
  const embeddedResult = await state(page);

  await page.keyboard.press('Control+z');
  await expect.poll(() => state(page).then(snapshot => snapshot.tasks.map(task => task.id)))
    .toEqual([firstId, secondId, thirdId]);

  await page.getByRole('button', { name: /^(Table|Tabel)$/ }).click();
  const secondTableLabel = taskRow(page, secondId).locator('.full-task-grid-name-label');
  const domSourceLabel = taskRow(page, firstId).locator('.full-task-grid-name-label');
  const domSourceBounds = await domSourceLabel.boundingBox();
  expect(domSourceBounds).not.toBeNull();
  const domSource = { x: domSourceBounds!.x + 12, y: domSourceBounds!.y + domSourceBounds!.height / 2 };
  const domTargetRow = taskRow(page, thirdId);
  const domTarget = { x: domSource.x, y: (await rowPoint(domTargetRow, 'after')).y };
  await page.mouse.move(domSource.x, domSource.y);
  await page.mouse.down();
  await page.mouse.move(domTarget.x, domTarget.y, { steps: 12 });
  await expect(domTargetRow).toHaveAttribute('data-grid-drop-zone', /before|after|nest/);
  await expect(page.locator('html')).toHaveAttribute('data-ops-row-dragging', 'active');
  await expect(secondTableLabel).toHaveCSS('-webkit-user-select', 'none');
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('');
  await page.mouse.up();
  await expect(page.locator('html')).not.toHaveAttribute('data-ops-row-dragging');
  await expect(secondTableLabel).not.toHaveCSS('-webkit-user-select', 'none');
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('');
  await expect.poll(() => state(page).then(snapshot => snapshot.tasks.map(task => task.id)))
    .toEqual([secondId, thirdId, firstId]);
  const domResult = await state(page);

  expect(domResult.viewRows).toEqual(embeddedResult.viewRows);
  expect(domResult.selectedTaskIds).toEqual(embeddedResult.selectedTaskIds);
  expect(domResult.undoDepth).toBe(before.undoDepth + 1);
  expect(embeddedResult.undoDepth).toBe(before.undoDepth + 1);
});
