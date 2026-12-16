import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef } from 'pdf-lib';
import type { Locator, Page } from '@playwright/test';
import { expect, seedProject, test } from './fixtures/ops';
import { chooseLocale, LOCALE_CASES } from './fixtures/locale';

async function typeDate(page: Page, field: Locator, iso: string): Promise<void> {
  const [y, m, d] = iso ? iso.split('-') : ['', '', ''];
  const segments = field.getByRole('textbox');
  await segments.nth(0).fill(d);
  await segments.nth(1).fill(m);
  await segments.nth(2).fill(y);
  await page.keyboard.press('Tab');
}

const CREDIT_BAND_FOOTNOTE = Object.fromEntries((['nl', 'en'] as const).map(code => [code, (JSON.parse(
  readFileSync(resolve(process.cwd(), `src/i18n/locales/${code}/report.json`), 'utf8'),
) as { tableReports: { progressCurve: { creditBandFootnote: string } } }).tableReports.progressCurve.creditBandFootnote])) as Record<'nl' | 'en', string>;

function pdfText(pdf: PDFDocument): string {
  const streamText = (obj: unknown) => (obj instanceof PDFRawStream ? Buffer.from(decodePDFRawStream(obj).decode()).toString('latin1') : '');
  let text = '';
  for (const page of pdf.getPages()) {
    const decoders = new Map<string, (hex: string) => string>();
    for (const [key, ref] of page.node.Resources()?.lookupMaybe(PDFName.of('Font'), PDFDict)?.entries() ?? []) {
      const map = new Map<string, string>();
      const dict = pdf.context.lookup(ref, PDFDict);
      for (const m of streamText(pdf.context.lookup(dict.get(PDFName.of('ToUnicode')))).matchAll(/<([0-9A-Fa-f]{4})> <([0-9A-Fa-f]*)>/g)) {
        map.set(m[1].toUpperCase(), String.fromCharCode(...(m[2].match(/.{4}/g) ?? []).map(h => parseInt(h, 16))));
      }
      decoders.set(key.asString(), hex => (hex.toUpperCase().match(/.{4}/g) ?? []).map(gid => map.get(gid) ?? '').join(''));
    }
    const contents = page.node.Contents();
    const parts = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : [];
    let decode: ((hex: string) => string) | undefined;
    for (const part of parts) {
      for (const m of streamText(part instanceof PDFRef ? pdf.context.lookup(part) : part).matchAll(/(\/\S+) -?[\d.]+ Tf|<([0-9A-Fa-f]*)> Tj|(ET)/g)) {
        if (m[1]) decode = decoders.get(m[1]);
        else if (m[2] !== undefined) text += decode?.(m[2]) ?? '';
        else text += '\n';
      }
    }
  }
  return text;
}

async function shownDate(field: Locator): Promise<string> {
  const [d, m, y] = await field.getByRole('textbox').evaluateAll(els => els.map(el => (el as HTMLInputElement).value));
  return `${y}-${m}-${d}`;
}

test('table reports: rapporttype kiezen rendert tabel, optie ververst live, PDF-export gebruikt eigen suffix', async ({ page, context, ops: _ops }) => {
  await seedProject(page, [
    { name: 'Fundering', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 },
    { name: 'Casco', start: '2026-09-21', finish: '2026-10-16', durationDays: 20 },
  ], 'Tabelrapporten');
  await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    s.setStatusDate('2026-09-14');
    s.runCPM();
  });

  await page.locator('[data-ops-ribbon-tab="resources"]').click();
  const openResources = page.locator('[data-tour-anchor="ribbon:resources:openResourcePanel"]');
  await openResources.click();
  const addResource = page.locator('[data-ops-resource-add]');
  await expect(addResource).toBeVisible();
  await openResources.click();
  await expect(addResource).toHaveCount(0);
  await openResources.click();
  await expect(addResource).toBeVisible();
  await page.locator('[data-ops-ribbon-tab="report"]').click();
  await expect(addResource).toHaveCount(0);

  await page.locator('[data-tour-anchor="ribbon-tab:file"]').click();
  const backstage = page.getByRole('region', { name: /^(File menu|Bestandsmenu)$/ });
  await backstage.locator('.backstage-sidebar').getByRole('button', { name: /^(Print|Afdruk)$/ }).click();
  await backstage.getByRole('button', { name: /^(Open print preview|Open afdrukvoorbeeld)$/ }).click();
  await expect(backstage).toHaveCount(0);
  const reportWorkspace = page.locator('[data-tour-anchor="report-panel"]').filter({
    has: page.locator('form#report-pdf-export'),
  });
  await expect(reportWorkspace).toBeVisible();
  await expect(addResource).toHaveCount(0);
  expect(await page.evaluate(() => {
    const { activeRibbonTab, showResourcePanel, resourcePanelDocked } = window.__OPS__!.store.getState().ui;
    return { activeRibbonTab, showResourcePanel, resourcePanelDocked };
  })).toEqual({ activeRibbonTab: 'report', showResourcePanel: true, resourcePanelDocked: false });

  const typePicker = page.getByLabel(/^(Report type|Rapporttype)$/).first();
  await typePicker.click();
  await page.getByRole('option', { name: /^Look-ahead$/ }).click();

  const report = page.locator('[data-ops-table-report]');
  await expect(report).toBeVisible();
  const rows = report.locator('[data-ops-report-section="rows"] tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Fundering');
  await expect(rows.nth(1)).toContainText('Casco');
  await expect(report.locator('[data-ops-report-summary] > div').first()).toHaveText(/^(Activities|Activiteiten)2$/);

  const funderingTime = await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    const fundering = s.tasks.find(t => t.name === 'Fundering')!;
    s.updateTask(fundering.id, { time: { ...fundering.time, actualStart: fundering.time.scheduleStart, completion: 0.4 } });
    s.setUI({ dateMarkers: 'on' });
    return fundering.time;
  });
  const startCell = rows.nth(0).locator('td').filter({ has: page.locator('[data-date-marker="actual"]') });
  await expect(startCell).toHaveCount(1);
  const marker = startCell.locator('[data-date-marker="actual"]');
  await expect(marker).toBeVisible();
  expect(await marker.evaluate(el => getComputedStyle(el, '::before').content)).toBe('"A"');
  await expect(marker).toHaveAttribute('title', /^(Actual start, entered as progress|Werkelijke start, ingevoerd als voortgang)$/);
  await expect(marker).toHaveAccessibleName(/^(Actual start, entered as progress|Werkelijke start, ingevoerd als voortgang)$/);
  await expect(report.locator('[data-ops-report-footnote]')).toHaveText(/^(A = actual date · \* = constraint|A = werkelijke datum · \* = constraint)$/);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => navigator.clipboard.writeText(''));
  const box = (await rows.nth(0).boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.press('ControlOrMeta+c');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('07-09-2026');
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboard).toContain('Fundering');
  expect(clipboard).not.toMatch(/07-09-2026\s*A/);
  await page.evaluate(time => {
    const s = window.__OPS__!.store.getState();
    const fundering = s.tasks.find(t => t.name === 'Fundering')!;
    s.updateTask(fundering.id, { time });
    s.setUI({ dateMarkers: 'auto' });
  }, funderingTime);
  await expect(report.locator('[data-date-marker]')).toHaveCount(0);

  const periodField = page.locator('[data-ops-report-period="lookAheadPeriod"]');
  await periodField.getByLabel(/^(Reporting period:|Rapportageperiode:)$/).click();
  await page.getByRole('option', { name: /^(Next week|Volgende week)$/ }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Fundering');
  await expect(report).not.toContainText('Casco');
  const fromInput = periodField.locator('[data-ops-report-option="lookAheadPeriod.from"]');
  const toInput = periodField.locator('[data-ops-report-option="lookAheadPeriod.to"]');
  await expect(fromInput).toHaveAttribute('data-ops-readonly', 'true');
  await expect(fromInput).toHaveText('14-09-2026');
  await expect(toInput).toHaveText('20-09-2026');
  const fitsOwnBox = (el: HTMLElement) => el.scrollWidth <= el.clientWidth + 1;
  for (const el of await periodField.locator('[data-ops-report-period-label], [data-ops-readonly]').all()) {
    expect(await el.evaluate(fitsOwnBox)).toBe(true);
  }
  const optionValues = page.locator('[data-ops-report-options] .ops-select__value');
  expect(await optionValues.count()).toBeGreaterThan(0);
  for (const el of await optionValues.all()) {
    expect(await el.evaluate(fitsOwnBox)).toBe(true);
  }

  await periodField.getByLabel(/^(Reporting period:|Rapportageperiode:)$/).click();
  await page.getByRole('option', { name: /^(Custom|Aangepast)$/ }).click();
  await expect(fromInput.getByRole('textbox').first()).toBeEnabled();
  await expect.poll(() => shownDate(fromInput)).toBe('2026-09-14');
  for (const input of [fromInput, toInput]) {
    expect((await input.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(120);
  }
  for (const el of await periodField.locator('[data-ops-report-period-label]').all()) {
    expect(await el.evaluate(fitsOwnBox)).toBe(true);
  }
  await typeDate(page, toInput, '2026-10-16');
  await typeDate(page, fromInput, '2026-10-05');
  await expect(rows).toHaveCount(2);
  await expect(report).toContainText('Casco');
  await typeDate(page, toInput, '2026-10-01');
  await expect(periodField.getByRole('alert')).toBeVisible();
  await expect(rows).toHaveCount(2);
  await typeDate(page, toInput, '2026-10-16');
  await expect(periodField.getByRole('alert')).toHaveCount(0);
  await typeDate(page, fromInput, '');
  await expect(periodField.getByRole('alert')).toBeVisible();
  await expect(report).toContainText('Casco');
  await typeDate(page, fromInput, '2026-10-05');
  await expect(periodField.getByRole('alert')).toHaveCount(0);

  const paper = page.getByLabel(/^(Paper:|Papier:)$/);
  await paper.click();
  await page.getByRole('option', { name: 'A2', exact: true }).click();
  const orientation = page.getByLabel(/^(Orientation:|Oriëntatie:)$/);
  await orientation.click();
  await page.getByRole('option', { name: /^(Portrait|Staand)$/ }).click();

  await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    const casco = s.tasks.find(t => t.name === 'Casco')!;
    s.updateTask(casco.id, { time: { ...casco.time, scheduleDuration: 40 } });
  });
  await expect(report.locator('[role=note]')).toHaveCount(1);
  const downloadPromise = page.waitForEvent('download');
  const print = page.locator('form#report-pdf-export button[type="submit"]');
  await print.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('Tabelrapporten-look-ahead.pdf');
  expect(await page.evaluate(() => window.__OPS__!.store.getState().scheduleStale)).toBe(false);
  await expect(report.locator('[role=note]')).toHaveCount(0);
  await expect(print).toBeFocused();
  await expect(typePicker).toContainText('Look-ahead');
  await expect.poll(() => shownDate(fromInput)).toBe('2026-10-05');
  await expect.poll(() => shownDate(toInput)).toBe('2026-10-16');
  await expect(paper).toContainText('A2');
  await expect(orientation).toContainText(/^(Portrait|Staand)$/);
  const pdfPath = await download.path();
  expect(pdfPath).not.toBeNull();
  const pdf = await PDFDocument.load(await readFile(pdfPath!));
  expect(pdf.getPageCount()).toBeGreaterThan(0);
  for (const pdfPage of pdf.getPages()) {
    expect(pdfPage.getWidth()).toBeCloseTo(1190.55, 1);
    expect(pdfPage.getHeight()).toBeCloseTo(1683.78, 1);
  }

  const exports = [
    { option: /^Look-ahead$/, nl: 'look-ahead', en: 'look-ahead' },
    { option: /^(Critical & near-critical|Kritiek & near-critical)$/, nl: 'kritiek', en: 'critical' },
    { option: /^(Progress report|Voortgangsrapport)$/, nl: 'voortgang', en: 'progress' },
    { option: /^(Progress curve|Voortgangscurve)$/, nl: 'voortgangscurve', en: 'progress-curve', chart: true },
    { option: /^(Schedule health|Planningsgezondheid)$/, nl: 'gezondheid', en: 'schedule-health' },
    { option: /^(Resource loading|Resourcebelasting)$/, nl: 'resourcebelasting', en: 'resource-loading' },
    { option: /^(Resource assignments|Resourcetoewijzingen)$/, nl: 'toewijzingen', en: 'resource-assignments' },
    { option: /^(WBS summary|WBS-samenvatting)$/, nl: 'wbs', en: 'wbs' },
    { option: /^(Milestone overview|Mijlpalen-overzicht)$/, nl: 'mijlpalen', en: 'milestones', table: false },
    { option: /^Variance$/, nl: 'afwijkingen', en: 'variance', table: false },
  ];
  let costWeightingChecked = false;
  for (const locale of [LOCALE_CASES[2], LOCALE_CASES[3]]) {
    await chooseLocale(page, locale);
    for (const reportExport of exports) {
      await typePicker.click();
      await page.getByRole('option', { name: reportExport.option }).click();
      if (reportExport.table !== false) await expect(report).toBeVisible();
      if (reportExport.chart) {
        await expect(page.locator('[data-ops-report-kpi]')).toHaveCount(4);
        await expect(page.locator('[data-ops-report-chart] svg[role="img"]')).toBeVisible();
        if (!costWeightingChecked) {
          costWeightingChecked = true;
          await page.locator('#report-opt-progressCurveWeighting').click();
          await page.getByRole('option', { name: /^(Cost|Kosten)$/ }).click();
          await expect(page.locator('[data-ops-report-chart] svg[role="img"]')).toHaveCount(0);
          await expect(report).toContainText(/(there is no cost curve to draw|er is geen kostencurve te tekenen)/);
          await expect(report).not.toContainText(/(the actual curve is at 0%|de werkelijke curve ligt op 0%)/);
          await expect(report).not.toContainText(/(there is no planned curve|er is geen geplande curve)/);
          await page.evaluate(() => {
            const s = window.__OPS__!.store.getState();
            const rate = s.addResource({ name: 'Uurloon', type: 'LABOR', description: '', maxUnits: 1, costPerHour: 40 });
            for (const t of s.tasks) if (t.childIds.length === 0 && !t.isMilestone) s.assignResource(t.id, rate, 1);
            const fee = s.addResource({ name: 'Leges', type: 'COST', description: '', maxUnits: 1 });
            const leaf = s.tasks.find(t => t.childIds.length === 0 && !t.isMilestone)!;
            s.assignResource(leaf.id, fee, 1, undefined, 0.49);
          });
          await expect(page.locator('[data-ops-report-kpi]')).toHaveCount(5);
          await expect(page.locator('[data-ops-report-chart] svg[role="img"]')).toBeVisible();
          await expect(report).toContainText(/(Weighted by cost|Gewogen naar kosten)/);
          await expect(report).toContainText(/(the actual curve is at 0%|de werkelijke curve ligt op 0%)/);
          await expect(report).toContainText(/(there is no planned curve|er is geen geplande curve)/);
          await expect(report).toContainText(/(the current total cost|de huidige totale kosten) \(\d[^)]*[.,]49\)/);
          await expect(report).toContainText(/(Actual \(estimate\)|Werkelijk \(schatting\))/);
          await expect(report).toContainText(/(spread over time as the work is booked|in de tijd verdeeld zoals het werk geboekt staat)/);
          await expect(report).not.toContainText(/(linear from the actual start|lineair van de werkelijke start)/);
          const costDownload = page.waitForEvent('download');
          await page.getByRole('button', { name: /^(Export PDF|PDF exporteren)$/ }).click();
          const costPdfPath = await (await costDownload).path();
          expect(costPdfPath).not.toBeNull();
          const costPdfText = pdfText(await PDFDocument.load(await readFile(costPdfPath!)));
          expect(costPdfText).toMatch(/(Weighted by cost|Gewogen naar kosten)/);
          expect(costPdfText).toMatch(/100% = (the current total cost|de huidige totale kosten) \(\d[^)\n…]*[.,]49\)/);
          expect(costPdfText).toMatch(/(Actual \(estimate\)|Werkelijk \(schatting\))/);
          await page.evaluate(() => {
            const s = window.__OPS__!.store.getState();
            const credit = s.addResource({ name: 'Korting', type: 'LABOR', description: '', maxUnits: 1, costPerHour: -1 });
            s.assignResource(s.tasks.find(t => t.childIds.length === 0 && !t.isMilestone)!.id, credit, 1);
          });
          const caveat = CREDIT_BAND_FOOTNOTE[locale.code as 'nl' | 'en'];
          await expect(report).toContainText(caveat);
          const creditDownload = page.waitForEvent('download');
          await page.getByRole('button', { name: /^(Export PDF|PDF exporteren)$/ }).click();
          const creditPdfPath = await (await creditDownload).path();
          expect(creditPdfPath).not.toBeNull();
          const creditPdfText = pdfText(await PDFDocument.load(await readFile(creditPdfPath!))).replace(/\s+/g, ' ');
          expect(creditPdfText).toContain(caveat);
          await page.locator('#report-opt-progressCurveWeighting').click();
          await page.getByRole('option', { name: /^(Work days|Werkdagen)$/ }).click();
          await expect(page.locator('[data-ops-report-kpi]')).toHaveCount(4);
        }
      }
      if (reportExport.table === false) {
        const opts = page.locator('[data-ops-report-options]');
        await expect(opts).toBeVisible();
        await expect(opts.locator('#report-opt-paper')).toBeVisible();
        await expect(opts.locator('#report-opt-orientation')).toBeVisible();
        await expect(opts.locator('#report-opt-font')).toBeVisible();
      }
      const nextDownload = page.waitForEvent('download');
      await page.getByRole('button', { name: /^(Export PDF|PDF exporteren)$/ }).click();
      const download = await nextDownload;
      expect(download.suggestedFilename()).toBe(`Tabelrapporten-${reportExport[locale.code]}.pdf`);
      if (reportExport.table === false) {
        const pdfPath = await download.path();
        expect(pdfPath).not.toBeNull();
        const pdf = await PDFDocument.load(await readFile(pdfPath!));
        expect(pdf.getPageCount()).toBeGreaterThan(0);
        for (const pdfPage of pdf.getPages()) {
          expect(pdfPage.getWidth()).toBeCloseTo(1190.55, 1);
          expect(pdfPage.getHeight()).toBeCloseTo(1683.78, 1);
        }
      }
    }
  }

  await page.evaluate(() => window.__OPS__!.store.getState().setProject({ name: '   ' }));
  for (const [locale, filename] of [
    [LOCALE_CASES[3], 'project-variance.pdf'],
    [LOCALE_CASES[2], 'project-afwijkingen.pdf'],
  ] as const) {
    await chooseLocale(page, locale);
    const nextDownload = page.waitForEvent('download');
    await page.getByRole('button', { name: /^(Export PDF|PDF exporteren)$/ }).click();
    expect((await nextDownload).suggestedFilename()).toBe(filename);
  }
});

test('table reports: resourcebelasting groepeert per resource en aggregeert per week of maand', async ({ page, ops: _ops }) => {
  await seedProject(page, [
    { name: 'Fundering', start: '2026-09-07', finish: '2026-09-18', durationDays: 10 },
    { name: 'Casco', start: '2026-09-21', finish: '2026-10-16', durationDays: 20 },
  ], 'Belasting');
  await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    const [a, b] = s.tasks;
    const crew = s.addResource({ name: 'Ploeg A', type: 'CREW', description: '', maxUnits: 1 });
    s.assignResource(a.id, crew, 1);
    s.assignResource(b.id, crew, 1);
    s.setStatusDate('2026-09-14');
    s.runCPM();
  });

  await page.getByRole('button', { name: /^(Report|Rapport)$/ }).click();
  await page.getByLabel(/^(Report type|Rapporttype)$/).first().click();
  await page.getByRole('option', { name: /^(Resource loading|Resourcebelasting)$/ }).click();
  const report = page.locator('[data-ops-table-report]');
  await expect(report).toBeVisible();
  const rows = report.locator('[data-ops-report-section="rows"] tbody tr');
  await expect(rows).toHaveCount(6);
  await expect(rows.nth(0).locator('td').first()).toHaveText('Ploeg A');
  await expect(rows.nth(1).locator('td').first()).toHaveText('');

  await page.getByLabel(/^(Aggregation:|Aggregatie:)$/).first().click();
  await page.getByRole('option', { name: /^(Monthly|Per maand)$/ }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).locator('td').nth(2)).toHaveText(/2026/);
  for (const el of await page.locator('[data-ops-report-options] .ops-select__value').all()) {
    expect(await el.evaluate((node: HTMLElement) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  }
  await expect(rows.nth(0).locator('td').first()).toHaveText('Ploeg A');
  await expect(rows.nth(1).locator('td').first()).toHaveText('');
  await expect(report.locator('[data-ops-report-summary]')).toContainText(/^(Resources1(Months|Maanden)2)/);

  const periodField = page.locator('[data-ops-report-period="resourceLoadPeriod"]');
  await periodField.getByLabel(/^(Reporting period:|Rapportageperiode:)$/).click();
  await page.getByRole('option', { name: /^(Next week|Volgende week)$/ }).click();
  await expect(rows).toHaveCount(1);
  await expect(report).toContainText(/(Period|Periode): /);
});

test('WBS: eigen niveaus in een layout, afdruk en geplande kosten per werkpakket', async ({ page, ops: _ops }) => {
  test.setTimeout(90_000);
  await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    s.setUI({ uiTheme: 'light' });
    s.setProject({ name: 'WBS', startDate: '2026-09-07', wbsAutoNumber: false });
    s.setViewStartDate('2026-09-07');
    const root = s.addTask({ name: 'Project', wbsCode: 'Z.90.extra' });
    const pkg = s.addTask({ name: 'Dak', parentId: root, wbsCode: '7' });
    const work = s.addTask({ name: 'Montage', parentId: pkg, wbsCode: 'A' });
    const fee = s.addTask({ name: 'Leges', parentId: root, wbsCode: 'Q.3.8.9', manuallyScheduled: true });
    const date = '2026-09-10';
    const task = window.__OPS__!.store.getState().tasks.find(t => t.id === fee)!;
    s.updateTask(fee, { time: { ...task.time, scheduleStart: date + 'T08:00', scheduleFinish: date + 'T17:00',
      scheduleDuration: 1, durationUnit: 'hours', durationMinutes: 480, remainingMinutes: 480 } });
    s.setCalendar({ ...s.calendar, holidays: [{ name: 'Vrij', startDate: date, endDate: date }] });
    const priced = s.addResource({ name: 'Adviseur', type: 'LABOR', description: '', maxUnits: 1, costPerHour: 40 });
    s.assignResource(fee, priced, 1);
    const fixed = s.addResource({ name: 'Bedrag', type: 'COST', description: '', maxUnits: 1 });
    const missing = s.addResource({ name: 'Ploeg', type: 'CREW', description: '', maxUnits: 1 });
    s.assignResource(work, fixed, 1, undefined, 230);
    s.assignResource(work, missing, 1);
    s.assignResource(fee, fixed, 1, undefined, 125);
    s.runCPM();
  });
  expect(await page.evaluate(() => window.__OPS__!.store.getState().tasks.map(t => t.wbsCode))).toEqual(['Z.90.extra', '7', 'A', 'Q.3.8.9']);
  const names = () => page.evaluate(() => window.__OPS__!.store.getState().viewRows.flatMap(r => r.kind === 'task' ? [r.task.name] : []));
  await page.locator('[data-ops-ribbon-tab="beeld"]').click();
  await page.locator('[data-ops-bar-colors-toggle]').click();
  await page.getByRole('button', { name: /^(By WBS level|Per WBS-niveau)$/ }).click();
  for (const [i, color] of ['#990011', '#005522', '#113399'].entries()) {
    await page.locator('input[type=color][aria-label^="WBS"]').nth(i).fill(color);
  }
  await page.keyboard.press('Escape');
  const screenColors = () => page.getByTestId('gantt-primary-canvas').evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const colors = new Set<number>();
    for (let i = 0; i < data.length; i += 4) colors.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    return [0x990011, 0x005522, 0x113399].map(color => colors.has(color));
  });
  await expect.poll(screenColors).toEqual([true, true, true]);
  await page.getByRole('button', { name: /^(New layout|Nieuwe layout)$/ }).click();
  await page.locator('[data-ops-layout-name]').fill('Hoofdlijnen');
  await page.getByRole('combobox', { name: /^(Up to level|Tot en met niveau)$/ }).selectOption('2');
  await page.locator('[data-ops-layout-save]').click();
  await expect(page.locator('[data-ops-layout-dialog]')).toHaveCount(0);
  await page.locator('[data-ops-bar-colors-toggle]').click();
  await page.locator('[data-ops-bar-color-mode="critical"]').click();
  await page.keyboard.press('Escape');
  await expect.poll(screenColors).toEqual([false, false, false]);
  const own = page.locator('[data-ops-layout-button]').filter({ hasText: 'Hoofdlijnen' }).locator('button');
  await own.click();
  await expect.poll(names).toEqual(['Project', 'Dak', 'Leges']);
  await own.click();
  await expect.poll(names).toEqual(['Project', 'Dak', 'Montage', 'Leges']);
  await own.click();
  await expect.poll(screenColors).toEqual([true, true, false]);
  await page.locator('[data-ops-ribbon-tab="report"]').click();
  const tasksStep = page.locator('[data-rs-step-head="tasks"]');
  if (await tasksStep.getAttribute('aria-expanded') !== 'true') await tasksStep.click();
  await page.locator('[data-rs-step-body="tasks"] [data-rs-value="view"]').click();
  const paper = page.locator('[data-report-page-svg="0"]');
  await expect(paper).toContainText(/WBS[- ](?:level|niveau) 2/);
  await expect(paper).not.toContainText('Montage');
  for (const color of ['#990011', '#005522']) await expect.poll(() => paper.locator(`[fill="${color}"]`).count()).toBeGreaterThan(1);
  await expect(paper.locator('[fill="#113399"]')).toHaveCount(0);
  const ganttDownload = page.waitForEvent('download');
  await page.locator('[data-rs-export]').click();
  const ganttText = pdfText(await PDFDocument.load(await readFile(await (await ganttDownload).path())));
  expect(ganttText).toMatch(/WBS[- ](?:level|niveau) 2/);
  expect(ganttText).not.toMatch(/Montage|WBS[- ](?:level|niveau) 3/);
  const ownPeriod = page.locator('[data-rs-option="ownPeriod"]');
  await ownPeriod.check();
  const period = page.locator('[data-ops-report-period="ganttPeriod"]');
  await typeDate(page, period.getByRole('group', { name: /^(To|Tot)$/ }), '2026-09-25');
  await typeDate(page, period.getByRole('group', { name: /^(From|Van)$/ }), '2026-09-21');
  await expect(page.locator('[data-rs-period-outside]')).toHaveText(/2/);
  await page.locator('[data-rs-layout]').filter({ hasText: 'Hoofdlijnen' }).click();
  await expect(page.locator('[data-rs-period-outside]')).toHaveText(/2/);
  await ownPeriod.uncheck();
  await page.getByLabel(/^(Report type|Rapporttype)$/).first().click();
  await page.getByRole('option', { name: /^(WBS summary|WBS-samenvatting)$/ }).click();
  await page.locator('#report-opt-taskSource').click();
  await page.getByRole('option', { name: /^(As the view|Zoals de weergave)/ }).click();
  const report = page.locator('[data-ops-table-report]');
  await page.getByLabel(/^(Level:|Niveau:)$/).first().click();
  await page.getByRole('option', { name: /^(Full WBS|Volledige WBS)$/ }).click();
  await page.locator('[data-ops-report-option="wbsSummaryIncludeActivities"]').check();
  await expect(report.locator('tbody tr').filter({ hasText: 'Leges' })).toContainText('125†');
  await expect(report).toContainText(/Assignment hours|Toegewezen uren/);
  await expect(report).not.toContainText('Montage');
  await expect(report.locator('tbody tr').filter({ hasText: 'Project' })).toContainText('355*†');
  await expect(report.locator('tbody tr').filter({ hasText: 'Dak' })).toContainText('230*');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /^(Export PDF|PDF exporteren)$/ }).click();
  const text = pdfText(await PDFDocument.load(await readFile(await (await download).path())));
  expect(text).toMatch(/Planned cost|Geplande kosten/);
  expect(text).toContain('355*†');
  expect(text).toContain('125†');
  expect(text).toMatch(/Assignment hours|Toegewezen uren/);
  expect(text).toContain('230*');
  expect(text).toMatch(/rate or amount|Tarief of bedrag/);
});
