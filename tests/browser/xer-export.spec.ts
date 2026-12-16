// XER-export (#391, Must "Write XER"): Bestand › Exporteren › Primavera P6 XER als echte
// gebruikershandeling. Deze headless Chromium heeft geen File System Access-API, dus de export valt
// terug op een download (`saveBytesDialog` → `downloadBlob`, webBackend.ts); Playwright vangt die op.
// De spec leest de gedownloade bytes met de ECHTE productielezer (`readXER`, puur, geen store) en
// toetst de melding in de toast. `window.__OPS__` LEEST alleen de store; de klikken zijn echt.
import type { Page } from '@playwright/test';
import { expect, seedProject, test } from './fixtures/ops';
import { readXER } from '@/services/xer/xerReader';
import { isMultiDocumentImport } from '@/services/importTypes';

async function downloadBytes(download: { createReadStream: () => Promise<NodeJS.ReadableStream | null> }): Promise<Buffer> {
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** Voorbeeldproject De Akkers via Bestand › Voorbeelden (echte klikken). */
async function openAkkers(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.locator('.ribbon-tab--file').first().click();
  await page.locator('button.backstage-nav-item[data-tour-anchor="backstage-examples"]').click();
  await page.locator('button.backstage-export-card')
    .filter({ has: page.locator('h4', { hasText: /De Akkers/ }) }).first().click();
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().tasks.length)).toBeGreaterThan(20);
}

test('XER-export: kaart Primavera P6 XER levert een leesbaar .xer en één verliesmelding', async ({ page, ops: _ops }) => {
  await openAkkers(page);
  const leafNames = await page.evaluate(() => window.__OPS__!.store.getState().tasks
    .filter(t => t.childIds.length === 0).map(t => t.name).sort());

  // Bestand › Exporteren › de kaart "Primavera P6 XER".
  await page.locator('.ribbon-tab--file').first().click();
  await page.locator('button.backstage-nav-item').filter({ hasText: /^(Export|Exporteren)$/ }).click();
  const card = page.locator('button.backstage-export-card').filter({ has: page.locator('h4', { hasText: 'Primavera P6 XER' }) });
  await expect(card).toHaveCount(1);
  await expect(card.locator('.backstage-export-icon')).toHaveText('XER');
  // Label "Experimenteel" (eigenaar, 2026-10-29): op de kaarten XER en P6 XML.
  await expect(card.locator('[data-ops-experimental-badge]')).toHaveText(/^(Experimenteel|Experimental)$/);
  await expect(page.locator('button.backstage-export-card [data-ops-experimental-badge]')).toHaveCount(2);
  // De Akkers rekent met het OPS-profiel: XER, P6 XML en MS Project XML krijgen de hint (eigenaar, 2026-10-31).
  await expect(card.locator('[data-ops-export-profile-hint]')).toHaveText(/Open Planner Studio.*Primavera P6/);
  await expect(page.locator('[data-ops-export-profile-hint]')).toHaveCount(3);
  const downloadPromise = page.waitForEvent('download');
  await card.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.xer$/);
  const bytes = await downloadBytes(download);

  // De bytes: ERMHDR-kop, en de productielezer leest dezelfde bladtaken terug.
  expect(bytes.subarray(0, 12).toString('latin1')).toBe('ERMHDR\t20.12');
  const read = readXER(new Uint8Array(bytes));
  expect(isMultiDocumentImport(read)).toBe(false);
  if (isMultiDocumentImport(read)) return;
  const project = read;
  const backNames = project.tasks.filter(t => t.childIds.length === 0).map(t => t.name).sort();
  expect(backNames).toEqual(leafNames);

  // Eén XER-verliesmelding met o.a. de deadline; geen algemene XER-bronmelding.
  const notices = await page.evaluate(() => window.__OPS__!.store.getState().ui.notifications
    .map(n => ({ key: n.messageKey as string, lines: (n.detailLines ?? []).map(l => l.messageKey as string) })));
  expect(notices.filter(n => n.key === 'notifications.xerExportLoss')).toEqual([]);
  const xer = notices.filter(n => n.key === 'notifications.exportXerLoss');
  expect(xer).toHaveLength(1);
  expect(xer[0].lines).toContain('notifications.exportXerLossItem.deadlines');
  const toast = page.locator('.ops-toast').filter({ hasText: /XER-export is opgeslagen|XER export is saved/ });
  await expect(toast).toBeVisible();
  await expect(toast.locator('[data-ops-toast-detail="notifications.exportXerLossItem.deadlines"]')).toHaveText(/1 deadline/);

  // Dezelfde keuze in de lintlijst (Start › Exporteren) draagt hetzelfde label, en alleen daar.
  await page.locator('button.ribbon-btn').filter({ has: page.locator('.ribbon-btn-label', { hasText: /^(Export|Exporteren)$/ }) }).click();
  const ribbonXer = page.locator('button').filter({ hasText: /^Primavera P6 XER/ }).filter({ has: page.locator('[data-ops-experimental-badge]') });
  await expect(ribbonXer).toHaveCount(1);
  await expect(page.locator('button:not(.backstage-export-card) [data-ops-experimental-badge]')).toHaveCount(2);
  await expect(ribbonXer.locator('[data-ops-export-profile-hint]')).toHaveText(/Open Planner Studio/);

  // Met het profiel Primavera P6 verdwijnt de hint bij XER uit de open lijst (fixture via de store).
  await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    s.applySchedulingSettings({ profile: { baseId: 'p6', id: 'p6', name: '', overrides: {} }, options: s.project.schedulingOptions });
  });
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().project.schedulingProfile?.id)).toBe('p6');
  await expect(ribbonXer).toHaveCount(1);
  await expect(ribbonXer.locator('[data-ops-export-profile-hint]')).toHaveCount(0);
  // MS Project XML houdt de hint: daar past het profiel Microsoft Project.
  await expect(page.locator('[data-ops-export-profile-hint]')).toHaveText(/Primavera P6.*Microsoft Project/);

  await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    const taskId = s.addTask({ name: 'Tekst\u0001' });
    s.addResource({ name: 'Vergunning', type: 'COST', description: '', maxUnits: 1 });
    s.updateTask(taskId, { notes: [{ id: 'export-note', text: 'Notitie', done: false }] });
    s.setTaskSplits(taskId, [
      { kind: 'work', minutes: 480 }, { kind: 'gap', minutes: 480, source: 'user' }, { kind: 'work', minutes: 480 },
    ]);
    s.setProject({ schedulingOptions: { ...s.project.schedulingOptions,
      criticalDefinition: { mode: 'totalFloat', thresholdHours: 4 } } });
    for (const n of [...window.__OPS__!.store.getState().ui.notifications]) s.dismissNotification(n.id);
  });
  expect(await page.evaluate(() => {
    const task = window.__OPS__!.store.getState().tasks.find(t => t.name === 'Tekst\u0001')!;
    return [!!task.splitGaps?.length, !!task.timephasedContours?.length, task.notes?.length];
  })).toEqual([true, false, 1]);
  // Na de export geeft een melding hetzelfde advies, in dezelfde tekst als de hint.
  const mspdiDownload = page.waitForEvent('download');
  await page.locator('button').filter({ hasText: /^MS Project XML/ }).click();
  expect((await mspdiDownload).suggestedFilename()).toMatch(/\.xml$/);
  await expect(page.locator('.ops-toast').filter({ hasText: /Primavera P6.*Microsoft Project/ })).toBeVisible();
  const combined = page.locator('.ops-toast').filter({
    has: page.locator('[data-ops-toast-detail="notifications.exportCriticalHoursLost"]'),
  });
  await expect(combined).toHaveCount(1);
  for (const key of ['notifications.exportSplitsLost', 'notifications.exportInvalidXmlChars',
    'notifications.exportCostResourcesLost', 'menu:export.profileHint']) {
    await expect(combined.locator(`[data-ops-toast-detail="${key}"]`)).toBeVisible();
  }
  await expect(combined.locator('.ops-toast-readmore').first()).toBeVisible();
});

test('export: laadt de MS Project-schrijver niet, dan melden lint en Bestand dat er niets is geëxporteerd', async ({ page, ops }) => {
  ops.acceptError(/Failed to load resource/);
  await seedProject(page, [{ name: 'Metselwerk', start: '2026-09-07', finish: '2026-09-11', durationDays: 5 }]);
  await page.route('**/src/services/msproject/mspdiWriter.ts*', route => route.abort());
  let downloads = 0;
  page.on('download', () => { downloads++; });
  await page.locator('button.ribbon-btn').filter({ has: page.locator('.ribbon-btn-label', { hasText: /^(Export|Exporteren)$/ }) }).click();
  await page.locator('button').filter({ hasText: /^MS Project XML/ }).click();
  await expect(page.locator('.ops-toast').filter({ hasText: /Niet geëxporteerd|Not exported/ })).toBeVisible();
  await page.locator('.ribbon-tab--file').first().click();
  await page.locator('button.backstage-nav-item').filter({ hasText: /^(Export|Exporteren)$/ }).click();
  await page.locator('button.backstage-export-card').filter({ has: page.locator('h4', { hasText: /^MS Project XML/ }) }).click();
  await expect(page.locator('.backstage-empty')).toHaveText(/exportonderdeel kon niet laden|export component could not load/);
  expect(downloads).toBe(0);

  await page.keyboard.press('Escape');
  await page.evaluate(() => window.__OPS__!.store.setState(s => {
    s.ui.notifications = [];
    s.tasks[0].time.scheduleStart = '';
    s.scheduleStale = true;
  }));
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.locator('button.ribbon-btn').filter({ has: page.locator('.ribbon-btn-label', { hasText: /^(Export|Exporteren)$/ }) }).click();
    await page.locator('button').filter({ hasText: /^CSV$/ }).click();
    await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ui.notifications
      .find(n => n.dedupeKey === 'cpm-error')?.count)).toBe(attempt + 1);
  }
  expect(await page.evaluate(() => window.__OPS__!.store.getState().ui.notifications.map(n => n.messageKey)))
    .toEqual(['notifications.scheduleFailed']);
  await page.evaluate(() => window.__OPS__!.store.setState(s => { s.ui.notifications = []; }));
  await page.locator('button.ribbon-btn').filter({ has: page.locator('.ribbon-btn-label', { hasText: /^(Export|Exporteren)$/ }) }).click();
  await page.locator('button').filter({ hasText: /^CSV$/ }).click();
  await expect(page.locator('.ops-toast')).toHaveCount(1);
  expect(await page.evaluate(() => window.__OPS__!.store.getState().ui.notifications.map(n => n.messageKey)))
    .toEqual(['notifications.scheduleFailed']);
  expect(downloads).toBe(0);
});
