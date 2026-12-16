import type { Page } from '@playwright/test';
import { FORMAT_NOTICE_KINDS } from '@/services/formatNoticeKinds';
import { RELEASES_API } from '@/services/updater/releaseInfo';
import { expect, seedProject, test, waitForOps, waitForWelcomeDialog } from './fixtures/ops';

test.beforeEach(async ({ page, ops: _ops }) => {
  await page.goto('/');
  await waitForOps(page);
  await waitForWelcomeDialog(page);
  await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    s.newProject();
    s.setUI({ showWelcomeDialog: false, showTourOverlay: false, activeRibbonTab: 'start' });
  });
  await expect(page.locator('svg[data-icon]').first()).toBeVisible();
  await expect(page.locator('svg[data-icon].lucide')).toHaveCount(0);
});

const MONO_PLACES = [
  'button:disabled', '[aria-disabled="true"]', '.ribbon-btn.disabled', '.ribbon-btn.active', '.ribbon-btn.primary',
  '.ribbon-split-large.active .ribbon-split-bottom', '.backstage-nav-item.active', '.btn--primary', '.ops-toast',
].join(', ');

function iconColourErrors(page: Page): Promise<string[]> {
  return page.evaluate((mono) => {
    const probe = document.createElement('i');
    probe.style.color = 'var(--theme-accent)';
    document.body.append(probe);
    const accent = getComputedStyle(probe).color;
    probe.style.color = 'var(--theme-critical-text)';
    const red = getComputedStyle(probe).color;
    probe.style.color = 'var(--theme-text)';
    const ink = getComputedStyle(probe).color;
    probe.remove();
    const critical = new Set(['edit.delete', 'activity.clear', 'capture.clear-annotations', 'planning.interruption-remove', 'status.resource-overallocated', 'status.error']);
    const neutral = new Set(['input.confirm-draft', 'list.item-remove', 'planning.driving', 'status.success', 'status.bridge-live', 'status.info', 'status.warning', 'status.library-item-deviated', 'status.library-item-missing']);
    const colour = (path: SVGPathElement) => {
      const cs = getComputedStyle(path);
      return cs.stroke !== 'none' ? cs.stroke : cs.fill;
    };
    const errors: string[] = [];
    for (const svg of document.querySelectorAll<SVGSVGElement>('svg[data-icon]')) {
      if (svg.getBoundingClientRect().width === 0) continue;
      const paths = [...svg.querySelectorAll('path')].filter(path => path.getClientRects().length > 0);
      if (!paths.length) continue;
      const meant = paths.filter(path => /icon-accent/.test(`${path.getAttribute('stroke')} ${path.getAttribute('fill')}`));
      const orange = paths.filter(path => colour(path) === accent);
      const place = `${svg.dataset.icon} in ${String(svg.parentElement?.className ?? '').slice(0, 50)}`;
      const id = svg.dataset.icon!;
      const filled = svg.closest('.ops-toast, .btn--secondary:hover:not(:disabled)');
      if (filled) {
        const foreground = getComputedStyle(filled).color;
        if (paths.some(path => colour(path) !== foreground)) errors.push(`${place}: wijkt af van de tekstkleur`);
      } else if (!svg.closest(mono) && (critical.has(id) || neutral.has(id))) {
        const wrong = paths.some(path => colour(path) !== (critical.has(id) ? red : meant.includes(path) ? accent : ink));
        if (wrong) errors.push(`${place}: onverwachte kleuren ${paths.map(colour).join(', ')}`);
      } else if (orange.length === paths.length) errors.push(`${place}: helemaal oranje`);
      else if (meant.length && !orange.length && !svg.closest(mono)) errors.push(`${place}: oranje deel niet oranje`);
    }
    return errors;
  }, MONO_PLACES);
}

async function setTheme(page: Page, theme: 'light' | 'dark') {
  await page.evaluate(id => window.__OPS__!.store.getState().setUI({ uiTheme: id }), theme);
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ui.uiTheme)).toBe(theme);
}

type UiPatch = Parameters<ReturnType<NonNullable<Window['__OPS__']>['store']['getState']>['setUI']>[0];

async function setUI(page: Page, patch: UiPatch) {
  await page.evaluate(value => window.__OPS__!.store.getState().setUI(value), patch);
}

for (const theme of ['light', 'dark'] as const) {
  test(`iconen (${theme}): grijs als basis, oranje als accent op het lint`, async ({ page, ops: _ops }) => {
    await setTheme(page, theme);
    for (const tab of ['start', 'planning', 'resources', 'beeld'] as const) {
      await page.evaluate(id => window.__OPS__!.store.getState().setUI({ activeRibbonTab: id }), tab);
      await expect(page.locator(`[data-ops-ribbon-tab="${tab}"]`)).toHaveClass(/\bactive\b/);
      expect(await iconColourErrors(page), `tab ${tab}`).toEqual([]);
    }
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`iconen (${theme}): nooit helemaal oranje in meldingen, taakvelden, dialogen en het menu Bestand`, async ({ page, ops: _ops }) => {
    await page.route(RELEASES_API, route => route.fulfill({ json: [] }));
    await setTheme(page, theme);
    const [first, second] = await seedProject(page, [
      { name: 'Fundering', start: '2026-06-01', finish: '2026-06-12', durationDays: 10 },
      { name: 'Opbouw', start: '2026-06-15', finish: '2026-06-26', durationDays: 10 },
    ]);
    await page.evaluate(({ from, to }) => {
      const s = window.__OPS__!.store.getState();
      s.addSequence({ predecessorId: from, successorId: to, type: 'FINISH_START', lagDays: 0 });
      s.runCPM();
      s.selectTask(to);
      s.setUI({ showPropertiesPanel: true, rightPanelCollapsed: false });
    }, { from: first, to: second });

    await expect(page.locator('[data-ops-note-add]').first()).toBeVisible();
    expect.soft(await iconColourErrors(page), 'taakvelden').toEqual([]);

    for (const flag of ['showDependencyMode', 'showSplitMode'] as const) {
      await setUI(page, { [flag]: true });
      await expect(page.locator('[data-ops-notice-tone]').first()).toBeVisible();
      expect.soft(await iconColourErrors(page), flag).toEqual([]);
      await setUI(page, { [flag]: false });
    }
    await page.evaluate(() => window.__OPS__!.store.setState({ datesAsRecorded: true }));
    await expect(page.locator('[data-ops-notice-tone]').first()).toBeVisible();
    expect.soft(await iconColourErrors(page), 'datums zoals opgeslagen').toEqual([]);
    await page.evaluate(() => window.__OPS__!.store.setState({ datesAsRecorded: false }));

    const dialogs: Array<[string, UiPatch, UiPatch]> = [
      ['bijwerken', { showUpdateDialog: true }, { showUpdateDialog: false }],
      ['kalenders', { showCalendarDialog: true }, { showCalendarDialog: false }],
      ['net bijgewerkt', { justUpdated: { from: '2026.8.0', to: '2026.8.1' } }, { justUpdated: null }],
      ['uitleg formaat', { pendingFormatNotice: FORMAT_NOTICE_KINDS[0] }, { pendingFormatNotice: null }],
    ];
    for (const [name, open, close] of dialogs) {
      await setUI(page, open);
      await expect(page.locator('[role="dialog"]').first(), name).toBeVisible();
      expect.soft(await iconColourErrors(page), `dialoog ${name}`).toEqual([]);
      await setUI(page, close);
      await expect(page.locator('[role="dialog"]')).toHaveCount(0);
    }

    for (const section of ['export', 'import', 'extensions'] as const) {
      await setUI(page, { activeRibbonTab: 'file', backstageSection: section });
      await expect(page.locator('.backstage-nav-icon').first()).toBeVisible();
      expect.soft(await iconColourErrors(page), `Bestand › ${section}`).toEqual([]);
    }

    await setUI(page, { activeRibbonTab: 'file', backstageSection: 'settings' });
    const tabs = page.locator('.settings-tab');
    await expect(tabs.first()).toBeVisible();
    let taskTypesNote = 0;
    for (let i = 0; i < await tabs.count(); i++) {
      await tabs.nth(i).click();
      await expect(tabs.nth(i)).toHaveClass(/\bactive\b/);
      taskTypesNote += await page.locator('[data-ops-setting-note="taskTypes"] svg[data-icon]').count();
      expect.soft(await iconColourErrors(page), `App-instellingen, groep ${i + 1}`).toEqual([]);
    }
    expect(taskTypesNote, 'de melding bij de taaktypes is gemeten').toBe(1);

    await page.evaluate(() => window.__OPS__!.store.getState().openHelpArticle('howto-ai-assistent-koppelen'));
    await expect(page.locator('[data-help-prompt] svg[data-icon]').first()).toBeVisible();
    expect.soft(await iconColourErrors(page), 'Help met een promptblok').toEqual([]);

    await page.evaluate(() => window.__OPS__!.store.getState().notify({ severity: 'error', messageKey: 'notifications.saveFailed' }));
    await expect(page.locator('.ops-toast.toast-error [data-icon="status.error"]').first()).toBeVisible();
    expect(await iconColourErrors(page), 'foutmelding').toEqual([]);
  });
}

test('iconen: een tekstkleur-klasse op een icoon wint van de kleur van de plek', async ({ page, ops: _ops }) => {
  const result = await page.evaluate(() => {
    const host = document.createElement('div');
    host.style.color = 'rgb(1, 2, 3)';
    host.innerHTML = '<span class="text-critical">x</span><svg class="oa-icon text-critical" width="16" height="16"></svg>';
    document.body.append(host);
    const out = { text: getComputedStyle(host.children[0]).color, icon: getComputedStyle(host.children[1]).color };
    host.remove();
    return out;
  });
  expect(result.icon).not.toBe('rgb(1, 2, 3)');
  expect(result.icon).toBe(result.text);
});
