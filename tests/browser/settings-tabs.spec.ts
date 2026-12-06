// Het instellingenpaneel is ÉÉN gedeelde `SettingsPanelContent`-component op drie ingangen
// (tandwiel-popup, Instellingen-ribbontab, Backstage → Instellingen), opgebouwd uit één lijst
// (`settingsCatalog.tsx`): links de groepen, rechts de instellingen, bovenaan zoeken en "Alleen
// gewijzigd". Deze test bewijst dat alle drie de ingangen dezelfde groepen en instellingen tonen ná
// echte klikken, en loopt zoeken, terugzetten, het filter en de directe link door. Openen, sluiten,
// groep wisselen en de verborgen schakelaars gaan via echte DOM-interacties; de brug zet alleen
// fixtures en leest de opgeslagen keuzes.
import { expect, test, waitForOps, waitForWelcomeDialog } from './fixtures/ops';
import type { Locator, Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const GROUP_LABELS: Record<string, RegExp> = {
  appearance: /^(Appearance|Uiterlijk)$/,
  notation: /^(Formats|Notatie)$/,
  timeline: /^(Timeline|Tijdlijn)$/,
  workspace: /^(Workspace|Werkruimte)$/,
  planning: /^(Scheduling|Planning)$/,
  notices: /^(Notices|Meldingen)$/,
  advanced: /^(Advanced|Geavanceerd)$/,
  about: /^(About|Over de app)$/,
};

// De instellingen per groep, in de vaste volgorde. Schermverdeling en Muiswiel per toets horen bij
// Tijdlijn maar staan pas in beeld bij hun scrollmodus; Experimenteel pas na ontgrendelen.
const GROUP_SETTINGS: Record<string, string[]> = {
  appearance: ['theme', 'language', 'fontFamily', 'fontScale'],
  notation: ['dateNotation', 'timeNotation', 'dateMarkers', 'durationDisplay', 'weekStartDay'],
  timeline: ['compressNonWorkdays', 'quarterHourZoom', 'barSplitMode', 'scrollMode'],
  workspace: ['documentChrome', 'ribbonWheel', 'autoFitColumns'],
  planning: ['constructionMode', 'autoCalc', 'taskTypes', 'mixedDayHour', 'dissolveSummaryMode'],
  notices: ['formatNotices'],
  advanced: ['aiMode', 'aiAutostart', 'debugTerminal', 'classicViewControls'],
  about: ['version', 'tour', 'stats', 'benchmark'],
};

const PROJECT_SECTION_TEXT = /^(Project|Project information\.\.\.|Projectinformatie\.\.\.)$/;

const group = (container: Locator, id: string) => container.locator(`[data-ops-settings-group="${id}"]`);
const rows = (container: Locator) => container.locator('[data-ops-setting]');

async function expectRows(container: Locator, ids: string[]): Promise<void> {
  await expect(rows(container)).toHaveCount(ids.length);
  for (let i = 0; i < ids.length; i++) {
    await expect(rows(container).nth(i)).toHaveAttribute('data-ops-setting', ids[i]);
  }
}

/** Doorloopt alle groepen binnen `container` en vergelijkt groepsnamen en instellingen. */
async function assertGroupsAndSettings(container: Locator): Promise<void> {
  const nav = container.locator('.settings-tab');
  const ids = Object.keys(GROUP_LABELS);
  await expect(nav).toHaveCount(ids.length);
  for (let i = 0; i < ids.length; i++) {
    await expect(nav.nth(i)).toHaveAttribute('data-ops-settings-group', ids[i]);
    await expect(nav.nth(i)).toHaveText(GROUP_LABELS[ids[i]]);
  }

  for (const id of ids) {
    await group(container, id).click();
    await expect(group(container, id)).toHaveAttribute('aria-current', 'page');
    await expect(container.locator('.settings-group-title')).toHaveText(GROUP_LABELS[id]);
    if (id === 'notation') {
      // B9: Duurweergave is grijs in het OPS-profiel, met de reden eronder; onder P6 kies je weer.
      const durationRow = container.locator('[data-ops-setting="durationDisplay"]');
      const hours = durationRow.getByRole('button', { name: /^(Always hours|Altijd uren)$/ });
      const page = container.page();
      await page.evaluate(() => window.__OPS__!.store.getState().setProject({
        schedulingProfile: { baseId: 'ops', id: 'ops', name: '', overrides: {} },
      }));
      await expect(hours).toBeDisabled();
      if (await container.locator('.modal-close-btn').count()) {
        for (const uiTheme of ['light', 'dark'] as const) {
          await page.evaluate(theme => window.__OPS__!.store.getState().setUI({ uiTheme: theme }), uiTheme);
          await durationRow.screenshot({ path: `artifacts/uren-f4a/duurweergave-ops-${uiTheme}.png` });
        }
      }
      await expect(durationRow.getByText(/^(In the OPS profile, each task shows its own unit\.|In het OPS-profiel toont elke taak zijn eigen maat\.)$/)).toBeVisible();
      await page.evaluate(() => window.__OPS__!.store.getState().setProject({
        schedulingProfile: { baseId: 'p6', id: 'p6', name: '', overrides: {} },
      }));
      await expect(hours).toBeEnabled();
      await hours.click();
      await expect(hours).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ui.durationDisplay)).toBe('hours');
      // Terug naar de standaard, zodat elke ingang met dezelfde stand begint.
      await durationRow.locator('[data-ops-setting-reset="durationDisplay"]').click();
      await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ui.durationDisplay)).toBe('auto');
    }
    await expectRows(container, GROUP_SETTINGS[id]);
  }

  // De sectie Project (issue-regel 1) is nergens meer te vinden — niet als groep, niet als
  // instelling, niet als de oude snelkoppelingsknop "Projectinformatie...".
  await expect(container.getByText(PROJECT_SECTION_TEXT, { exact: true })).toHaveCount(0);
}

/**
 * Elke zichtbare knop- en labeltekst in een instelling vindt die instelling via de zoekbalk. Zo valt
 * een eigen bediening die haar teksten niet aan de zoekindex geeft meteen op (review #942).
 */
async function assertVisibleTextsFindTheirSetting(dialog: Locator): Promise<void> {
  const search = dialog.locator('[data-ops-settings-search]');
  for (const g of Object.keys(GROUP_SETTINGS)) {
    await search.fill('');
    await group(dialog, g).click();
    const rows = await dialog.locator('[data-ops-setting]').evaluateAll(els => els.map(el => ({
      id: el.getAttribute('data-ops-setting')!,
      // Bij een kaart met plaatje telt de naam eronder, niet de tekst in het plaatje.
      texts: [...el.querySelectorAll<HTMLElement>('button:not(.settings-visual-card), label, .settings-visual-card-label')]
        .filter(e => e.offsetParent !== null)
        .map(e => e.innerText.replace(/\s+/g, ' ').trim())
        // Aan/Uit onder een schakelaar is geen naam om op te zoeken.
        .filter(text => text !== '' && !/^(On|Off)$/.test(text)),
    })));
    for (const { id, texts } of rows) {
      for (const text of texts) {
        await search.fill(text);
        await expect(dialog.locator(`[data-ops-setting="${id}"]`), `zoeken op "${text}"`).toBeVisible();
      }
    }
  }
  await search.fill('');
  await group(dialog, 'appearance').click();
}

/** Zoeken, "Alleen gewijzigd", terugzetten en de directe link, in de tandwiel-popup. */
async function assertSearchChangedAndDeepLink(dialog: Locator): Promise<void> {
  const page = dialog.page();
  const search = dialog.locator('[data-ops-settings-search]');
  // De dialoog zet de cursor meteen in de zoekbalk.
  await expect(search).toBeFocused();

  // Op naam, op een zoekwoord uit MS Project/P6 en zonder treffer.
  await search.fill('weekend');
  await expectRows(dialog, ['compressNonWorkdays']);
  await expect(dialog.locator('.settings-tab[aria-current]')).toHaveCount(0);
  await search.fill('task type');
  await expectRows(dialog, ['taskTypes']);
  // Een instelling die nu niets doet, staat bij zoeken uitgegrijsd in beeld, met de reden.
  await search.fill('Ctrl');
  await expect(dialog.locator('[data-ops-setting="modifierMap"] fieldset button').first()).toBeDisabled();
  await expect(dialog.locator('[data-ops-setting="modifierMap"] .settings-unavailable-reason')).toBeVisible();
  await assertVisibleTextsFindTheirSetting(dialog);
  await search.click();
  // Ook keuzes binnen een eigen bediening: de schakelaar onder Thema en de namen van de talen.
  await search.fill('follow system');
  await expect(dialog.locator('[data-ops-setting="theme"]')).toBeVisible();
  await search.fill('Nederlands');
  await expectRows(dialog, ['language']);
  // En de veld- en toetsnamen van Muiswiel per toets (uitgegrijsd zolang Toetsen niet gekozen is).
  await search.fill('Ctrl + scroll');
  await expect(dialog.locator('[data-ops-setting="modifierMap"]')).toBeVisible();
  await search.fill('horizontal');
  await expect(dialog.locator('[data-ops-setting="modifierMap"]')).toBeVisible();
  await search.fill('qqqzzz');
  await expect(dialog.locator('[data-ops-settings-empty]')).toBeVisible();
  // Escape wist eerst de zoekterm; de dialoog blijft open en toont weer de groep.
  await page.keyboard.press('Escape');
  await expect(search).toHaveValue('');
  await expect(dialog).toBeVisible();
  await expect(group(dialog, 'appearance')).toHaveAttribute('aria-current', 'page');
  // "/" ergens in het paneel springt naar de zoekbalk, ook vanaf een vinkje; Ctrl+F ook vanaf de
  // sluitknop in de kop van de dialoog.
  await group(dialog, 'timeline').click();
  await page.keyboard.press('/');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await dialog.locator('[data-ops-setting="quarterHourZoom"]').getByRole('checkbox').focus();
  await page.keyboard.press('/');
  await expect(search).toBeFocused();
  await dialog.locator('.modal-close-btn').focus();
  await page.keyboard.press('Control+f');
  await expect(search).toBeFocused();

  // Een gewijzigde instelling krijgt een stip (alleen bij de instelling, niet bij haar groep) en telt
  // mee in het filter. De fixture zet de formaatuitleg al uit (`ops-formatNoticeHidden`), dus die telt vanaf het begin mee.
  const filter = dialog.locator('[data-ops-settings-changed-only]');
  await expect(filter).toHaveText(/\(1\)$/);
  const compress = dialog.locator('[data-ops-setting="compressNonWorkdays"]');
  await compress.getByRole('button', { name: /^(On|Aan)$/ }).click();
  await expect(compress.getByRole('checkbox')).toBeChecked();
  await expect(compress).toHaveAttribute('data-ops-setting-changed', 'true');
  await expect(compress.locator('.settings-changed-dot')).toBeVisible();
  await expect(group(dialog, 'timeline').locator('.settings-changed-dot')).toHaveCount(0);
  await expect(filter).toHaveText(/\(2\)$/);
  await filter.click();
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await expectRows(dialog, ['compressNonWorkdays', 'formatNotices']);
  await compress.locator('[data-ops-setting-reset="compressNonWorkdays"]').click();
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ui.compressNonWorkdays)).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem('ops-compressNonWorkdays'))).toBe('false');
  await expectRows(dialog, ['formatNotices']);
  await expect(filter).toHaveText(/\(1\)$/);
  await filter.click();

  // Het thema telt ook mee: zonder bewaarde keuze start de app Donker.
  await group(dialog, 'appearance').click();
  const theme = dialog.locator('[data-ops-setting="theme"]');
  await expect(theme).not.toHaveAttribute('data-ops-setting-changed', 'true');
  await theme.locator('[data-ops-theme-card="light"]').click();
  await expect(theme).toHaveAttribute('data-ops-setting-changed', 'true');
  await expect(filter).toHaveText(/\(2\)$/);
  await theme.locator('[data-ops-setting-reset="theme"]').click();
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ui.uiTheme)).toBe('dark');
  expect(await page.evaluate(() => localStorage.getItem('ops-theme'))).toBe('dark');
  await expect(filter).toHaveText(/\(1\)$/);

  // Directe link: opent op de groep, ook op een instelling die bij de huidige modus verborgen is,
  // en laat hem oplichten met de focus erin.
  await group(dialog, 'appearance').click();
  await page.evaluate(async () => {
    const path = '/src/components/settings/openSettingsAt.ts';
    const { openSettingsAt } = await import(/* @vite-ignore */ path);
    openSettingsAt('positionDivision');
  });
  const division = dialog.locator('[data-ops-setting="positionDivision"]');
  await expect(group(dialog, 'timeline')).toHaveAttribute('aria-current', 'page');
  await expect(division).toHaveClass(/is-highlighted/);
  await expect(division).toBeInViewport();
  // Schermverdeling doet in de modus Zoom + slepen niets: de rij zelf krijgt de focus.
  await expect(division).toBeFocused();
  // Het oplichten stopt; de rij blijft in beeld tot je een andere groep kiest.
  await expect(division).not.toHaveClass(/is-highlighted/, { timeout: 5_000 });
  await expect(division).toBeVisible();
  await group(dialog, 'appearance').click();
  await group(dialog, 'timeline').click();
  await expect(division).toHaveCount(0);
  expect(await page.evaluate(() => window.__OPS__!.store.getState().ui.settingsFocusId)).toBeNull();

  // Een link naar het vergrendelde blok Experimenteel toont het niet, maar landt op het versienummer.
  await page.evaluate(async () => {
    const path = '/src/components/settings/openSettingsAt.ts';
    const { openSettingsAt } = await import(/* @vite-ignore */ path);
    openSettingsAt('experimental');
  });
  await expect(group(dialog, 'about')).toHaveAttribute('aria-current', 'page');
  await expect(dialog.locator('[data-ops-setting="version"]')).toHaveClass(/is-highlighted/);
  await expect(dialog.locator('[data-ops-setting="experimental"]')).toHaveCount(0);
}

/** Lees via dezelfde functie als de titelbalk, zonder de geteste actie te vervangen. */
async function enabledDemo(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const registryPath = '/src/utils/featureFlags.ts';
    const { isFeatureEnabled } = await import(/* @vite-ignore */ registryPath);
    return isFeatureEnabled(window.__OPS__!.store.getState().ui.featureFlags, 'demo-topbar-animation');
  });
}

async function reloadSettingsApp(page: Page): Promise<void> {
  await page.reload();
  await waitForOps(page);
  // `assertGroupsAndSettings` wisselt het rekenprofiel (het document is dan gewijzigd), dus na de
  // herlaad kan eerst het herstelvenster komen; de welkomst wacht daarop. Zelfde aanpak als
  // `settleAfterReload` in site-storage.spec.ts.
  const recovery = page.locator('[data-ops-recovery-dialog]');
  const welcome = page.locator('[data-ops-welcome-dialog]');
  await expect(recovery.or(welcome).first()).toBeAttached({ timeout: 15_000 });
  if (await recovery.count() > 0) {
    await recovery.getByRole('button', { name: /^(Don't restore|Niet herstellen)$/ }).click();
    await expect(recovery).toHaveCount(0);
  }
  await waitForWelcomeDialog(page);
  await page.evaluate(() => {
    window.__OPS__!.store.getState().setUI({ showWelcomeDialog: false, showTourOverlay: false });
  });
}

type SaveWorkerPost = { kind: 'seed' | 'job'; document?: string; base: number | null; version: number };
type SaveWorkerTrace = { url: string; type?: string; messages: string[]; writerBytes?: number[]; terminated: boolean;
  posts: SaveWorkerPost[]; requests: { kind: string; document?: string; at: number }[]; mergeBytes?: number[] };
const provenSaveRequests = ['rename', 'taskTimes', 'taskStructure', 'relations', 'resources', 'calendars', 'projectSettings', 'planning'] as const;

test('de drie instellingen-ingangen delen groepen, zoeken en verborgen, bewaarde experimentele schakelaars', async ({ page, ops }) => {
  // Lange route: drie ingangen, twee talen en een zoekopdracht per zichtbare tekst van elke instelling.
  test.setTimeout(150_000);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const titleBar = page.locator('.title-bar');
  const animation = titleBar.locator('[data-ops-topbar-animation]');
  expect(await enabledDemo(page)).toBe(false);
  await expect(animation).toHaveCount(0);
  await page.evaluate(async () => {
    const localePath = '/src/i18n/config.ts';
    const { setLocale } = await import(/* @vite-ignore */ localePath);
    await setLocale('en');
  });
  // 1) Tandwiel-popup (⚙) in de titelbalk.
  await page.getByTitle(/^(App settings|App-instellingen)$/, { exact: true }).click();
  const gearDialog = page.locator('.settings-dialog');
  await expect(gearDialog).toBeVisible();
  await assertSearchChangedAndDeepLink(gearDialog);
  await assertGroupsAndSettings(gearDialog);
  await gearDialog.locator('.modal-close-btn').click();
  await expect(gearDialog).toBeHidden();

  // 2) Instellingen-ribbontab → knop "Instellingen"/"Settings" in de Project-lintgroep.
  await page.locator('.ribbon-tab').filter({ hasText: /^(Settings|Instellingen)$/ }).click();
  await page.locator('.ribbon-content').getByRole('button', { name: /^(App settings|App-instellingen)$/, exact: true }).click();
  const ribbonDialog = page.locator('.settings-dialog');
  await expect(ribbonDialog).toBeVisible();
  await assertGroupsAndSettings(ribbonDialog);
  await ribbonDialog.locator('.modal-close-btn').click();
  await expect(ribbonDialog).toBeHidden();

  // 3) Backstage (Bestand-tab) → navitem "Instellingen"/"Settings" — geen dialoog, direct in de body.
  await page.locator('.ribbon-tab--file').click();
  const backstage = page.locator('.backstage');
  await expect(backstage).toBeVisible();
  await backstage.locator('.backstage-nav-item').filter({ hasText: /^(App settings|App-instellingen)$/ }).click();
  // Ctrl+F werkt ook als de focus nog op de navigatie van Backstage staat. Eerst wachten tot het
  // paneel er staat: in CI drukte de test soms vóór het paneel geladen was (geen gebruikersgeval).
  const backstageSearch = backstage.locator('[data-ops-settings-search]');
  await expect(backstageSearch).toBeVisible();
  await expect(backstage.locator('.backstage-nav-item').filter({ hasText: /^(App settings|App-instellingen)$/ })).toBeFocused();
  await page.keyboard.press('Control+f');
  await expect(backstageSearch).toBeFocused();
  await assertGroupsAndSettings(backstage.locator('.backstage-main'));

  // Taalfixture: dezelfde groepen en instellingen ook in het Nederlands.
  await page.evaluate(async () => {
    const localePath = '/src/i18n/config.ts';
    const { setLocale } = await import(/* @vite-ignore */ localePath);
    await setLocale('nl');
  });
  await assertGroupsAndSettings(backstage.locator('.backstage-main'));

  // Verborgen bediening: één losse klik en zelfs 6 s langzaam klikken (> 0,5 s ertussen)
  // ontgrendelen niet. De stilgezette Playwright-klok voorkomt echte wachttijd en grensflaky's.
  const backstageSettings = backstage.locator('.backstage-main');
  const version = backstageSettings.locator('[data-ops-settings-version]');
  const experimental = backstageSettings.locator('[data-ops-experimental-settings]');
  await version.scrollIntoViewIfNeeded();
  await page.clock.install();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500));
  await version.click();
  await expect(experimental).toHaveCount(0);
  for (let i = 0; i < 12; i++) {
    await page.clock.runFor(501);
    await version.click();
  }
  await expect(experimental).toHaveCount(0);
  // Ook veel clicks zonder vijf seconden verstreken tijd zijn onvoldoende.
  await version.click({ clickCount: 12 });
  await expect(experimental).toHaveCount(0);

  // VERVOLG #549: focusverlies na 2 s breekt de reeks af. Focus en activering keren
  // al na 100 ms terug: alleen onBlur kan resetten, niet de pauzegrens van 500 ms.
  await page.clock.runFor(501);
  await version.click();
  for (let i = 0; i < 4; i++) {
    await page.clock.runFor(500);
    await version.click();
  }
  const beforeBlur = await page.evaluate(() => performance.now());
  await page.keyboard.press('Tab');
  await expect(version).not.toBeFocused();
  await page.clock.runFor(100);
  await page.keyboard.press('Shift+Tab');
  await expect(version).toBeFocused();
  await version.click();
  expect(await page.evaluate(() => performance.now()) - beforeBlur).toBe(100);
  // Precies 0,5 s is toegestaan. Vanaf de terugkeer zijn opnieuw volle 5 s nodig.
  for (let i = 0; i < 9; i++) {
    await page.clock.runFor(500);
    await version.click();
  }
  await expect(experimental).toHaveCount(0);
  await page.clock.runFor(500);
  await version.click();
  await expect(experimental).toBeVisible();
  await expect(experimental).toContainText('Demo: animatie in de bovenbalk');
  // Elke echte flag is kiesbaar, ook ifcForeignContent met de technische IFC-markering.
  await expect(experimental.getByRole('checkbox')).toHaveCount(3);
  expect(await page.evaluate(() => localStorage.getItem('ops-experimentalSettingsVisible'))).toBe('true');
  await page.clock.resume();

  // Hetzelfde ontgrendelde blok staat in de tandwiel-popup, met alle echte flags.
  await backstage.locator('[data-ops-backstage-back]').click();
  expect(await enabledDemo(page)).toBe(false);
  await page.getByTitle(/^(App settings|App-instellingen)$/, { exact: true }).click();
  await group(gearDialog, 'about').click();
  const gearExperimental = gearDialog.locator('[data-ops-experimental-settings]');
  const demo = gearExperimental.locator('[data-ops-feature-flag="demo-topbar-animation"]');
  await expect(gearExperimental).toBeVisible();
  await expect(demo).not.toBeChecked();
  await expect(gearExperimental.getByRole('checkbox')).toHaveCount(3);
  await expect(gearExperimental.locator('[data-ops-feature-flag="ifcForeignContent"]')).not.toBeChecked();
  await demo.check();
  expect(await enabledDemo(page)).toBe(true);
  await expect(animation).toBeVisible();
  await expect(animation).toHaveAttribute('aria-hidden', 'true');
  await expect(animation).toHaveCSS('pointer-events', 'none');
  await expect(titleBar).toHaveAttribute('data-tauri-drag-region', 'true');
  await expect(titleBar).toHaveCSS('-webkit-app-region', 'drag');
  await expect.poll(() => animation.evaluate(el => getComputedStyle(el, '::before').animationName))
    .toBe('title-bar-demo-sweep');

  // Echte themakeuze: het nieuwe blok past in zowel Light als Dark, met de bestaande kleurrollen.
  for (const theme of ['light', 'dark']) {
    await group(gearDialog, 'appearance').click();
    await gearDialog.locator(`[data-ops-theme-card="${theme}"]`).click();
    await group(gearDialog, 'about').click();
    await expect(demo).toBeChecked();
    await expect(animation).toBeVisible();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(() => animation.evaluate(el => getComputedStyle(el, '::before').animationName))
      .toBe('none');
    await gearExperimental.scrollIntoViewIfNeeded();
    expect(await gearDialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: `test-results/experimental-settings-${theme}.png` });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect.poll(() => animation.evaluate(el => getComputedStyle(el, '::before').animationName))
      .toBe('title-bar-demo-sweep');
  }

  // Beide RTL-talen spiegelen de glans. Ook dan blijft de echte titelbalkknop bereikbaar.
  for (const locale of ['ar', 'fa']) {
    await page.evaluate(async language => {
      const localePath = '/src/i18n/config.ts';
      const { setLocale } = await import(/* @vite-ignore */ localePath);
      await setLocale(language);
    }, locale);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(animation).toHaveCSS('--demo-sweep-end', '-300%');
    await gearDialog.locator('.modal-close-btn').click();
    await expect(gearDialog).toBeHidden();
    await titleBar.locator('.quick-access-btn').last().click();
    await expect(gearDialog).toBeVisible();
    await group(gearDialog, 'about').click();
    await expect(demo).toBeChecked();
  }
  await page.evaluate(async () => {
    const localePath = '/src/i18n/config.ts';
    const { setLocale } = await import(/* @vite-ignore */ localePath);
    await setLocale('nl');
  });
  await expect(animation).toHaveCSS('--demo-sweep-end', '300%');

  // Verbergen bewaart de keuzes en verbergt ook na een echte reload.
  await gearExperimental.getByRole('button', { name: /^(Hide|Verbergen)$/ }).click();
  await expect(gearExperimental).toHaveCount(0);
  expect(await enabledDemo(page)).toBe(true);
  await expect(animation).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('ops-experimentalSettingsVisible'))).toBe('false');
  await reloadSettingsApp(page);
  await expect.poll(() => enabledDemo(page)).toBe(true);
  await expect(animation).toBeVisible();
  await page.getByTitle(/^(App settings|App-instellingen)$/, { exact: true }).click();
  await group(gearDialog, 'about').click();
  await expect(gearExperimental).toHaveCount(0);

  // Via echte Tab/Shift+Tab naar het versienummer. Enter blijft ingedrukt: volgende down-events
  // zijn native repeat-events. Er is geen synthetische dispatchEvent of store-ontgrendeling.
  const gearVersion = gearDialog.locator('[data-ops-settings-version]');
  await gearVersion.click();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(gearVersion).toBeFocused();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500));
  await page.keyboard.down('Enter');
  for (let i = 0; i < 9; i++) {
    await page.clock.runFor(500);
    await page.keyboard.down('Enter');
  }
  await expect(gearExperimental).toHaveCount(0);
  await page.clock.runFor(500);
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(gearExperimental).toBeVisible();
  await expect(demo).toBeChecked();
  await page.clock.resume();
  await gearDialog.locator('.modal-close-btn').click();

  // De lint-ingang en Backstage delen de zichtbaarheid en de aangevinkte keuze.
  await page.locator('.ribbon-tab').filter({ hasText: /^(Settings|Instellingen)$/ }).click();
  await page.locator('.ribbon-content').getByRole('button', { name: /^(App settings|App-instellingen)$/, exact: true }).click();
  await group(ribbonDialog, 'about').click();
  await expect(ribbonDialog.locator('[data-ops-feature-flag="demo-topbar-animation"]')).toBeChecked();
  await ribbonDialog.locator('.modal-close-btn').click();
  await page.locator('.ribbon-tab--file').click();
  await backstage.locator('.backstage-nav-item').filter({ hasText: /^(App settings|App-instellingen)$/ }).click();
  await group(backstage, 'about').click();
  await expect(backstage.locator('[data-ops-feature-flag="demo-topbar-animation"]')).toBeChecked();

  // Ook de ontgrendelde zichtbaarheid zelf overleeft herladen; geen tweede gebaar nodig.
  await reloadSettingsApp(page);
  await expect.poll(() => enabledDemo(page)).toBe(true);
  await expect(animation).toBeVisible();
  await page.getByTitle(/^(App settings|App-instellingen)$/, { exact: true }).click();
  await group(gearDialog, 'about').click();
  await expect(demo).toBeChecked();

  // Echt uitvinken verwijdert de laag direct en bewaart ook die keuze na herladen.
  await demo.uncheck();
  expect(await enabledDemo(page)).toBe(false);
  await expect(animation).toHaveCount(0);
  // #804 stap 5 (knownbug 1849): de app start de opslagworker zelf, via zijn eigen constructor, bij de eerste opslag met
  // een gebouwmodel. De proef kijkt alleen mee: welke workers de app maakt, wat de opslagworker terugstuurt en (knownbug
  // 1936) of de app hem stopt.
  await page.addInitScript((provenKinds: readonly string[]) => {
    const Native = window.Worker;
    const log: SaveWorkerTrace[] = [];
    (window as unknown as { __saveWorkerLog: typeof log }).__saveWorkerLog = log;
    const entries = new WeakMap<Worker, (typeof log)[number]>();
    window.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (!String(url).includes('ifcSave.worker')) return;
        const entry: SaveWorkerTrace = { url: String(url), type: options?.type, messages: [], terminated: false, posts: [], requests: [] };
        log.push(entry);
        entries.set(this, entry);
        this.addEventListener('message', (event: MessageEvent) => {
          const data = event.data as { started?: true; result?: { kind?: string; bytes?: Uint8Array };
            mirrorMissing?: true; renameMissing?: true; heldCandidate?: object; openScan?: object; openingProof?: object | null };
          entry.messages.push(data.started ? 'started' : data.result ? `result:${data.result.kind}`
            : data.mirrorMissing ? 'mirrorMissing' : data.renameMissing ? 'renameMissing' : data.heldCandidate ? 'heldCandidate' : data.openScan ? 'openScan'
              : 'openingProof' in data ? (data.openingProof ? 'openingProof' : 'noOpeningProof') : 'error');
          // #804 stap 6: wat de worker voor de gewone writer teruggaf, om met het bestand te vergelijken.
          if (data.result?.kind === 'writer') entry.writerBytes = Array.from(data.result.bytes!);
          const merged = data.result as { kind?: string; bytes?: Uint8Array; prepared?: { bytes: Uint8Array } } | undefined;
          const mergeBytes = merged?.kind?.startsWith('merge') ? merged.prepared?.bytes ?? merged.bytes : undefined;
          if (mergeBytes) entry.mergeBytes = Array.from(mergeBytes);
        });
      }
      override postMessage(message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
        type Delta = { base: number | null; version: number };
        type Part = Delta & { index: number };
        type Proven = { [kind in (typeof provenSaveRequests)[number]]?: { document: string } };
        const request = message as Proven & { seed?: string; part?: Part; job?: { kind?: string; document?: string; delta?: Delta };
          scanOpen?: Uint8Array; bindOpening?: { document: string }; forgetSourceScan?: { document: string } };
        const entry = entries.get(this);
        const proven = provenKinds.find((kind): kind is keyof Proven => kind in request);
        const at = performance.now();
        if (entry && request.scanOpen) entry.requests.push({ kind: 'scanOpen', at });
        if (entry && request.bindOpening) entry.requests.push({ kind: 'bindOpening', document: request.bindOpening.document, at });
        if (entry && request.forgetSourceScan) entry.requests.push({ kind: 'forgetSourceScan', document: request.forgetSourceScan.document, at });
        if (entry && proven) entry.requests.push({ kind: proven, document: request[proven]!.document, at });
        if (entry && request.job?.kind === 'merge') entry.requests.push({ kind: 'merge', document: request.job.document, at });
        if (entry && request.seed !== undefined && request.part) {
          entry.posts.push({ kind: 'seed', document: request.seed, base: request.part.base, version: request.part.version });
          if (request.part.index === 0 && request.part.base === null) entry.messages.push('seed');
        }
        if (entry && request.job?.delta) {
          entry.posts.push({ kind: 'job', document: request.job.document, base: request.job.delta.base, version: request.job.delta.version });
        }
        super.postMessage(message, options as StructuredSerializeOptions);
      }
      override terminate() {
        const entry = entries.get(this);
        if (entry) entry.terminated = true;
        super.terminate();
      }
    };
  }, provenSaveRequests);
  await reloadSettingsApp(page);
  await expect.poll(() => enabledDemo(page)).toBe(false);
  await expect(animation).toHaveCount(0);
  await page.getByTitle(/^(App settings|App-instellingen)$/, { exact: true }).click();
  await group(gearDialog, 'about').click();
  await expect(demo).not.toBeChecked();
  // De echte IFC-schakelaar bestuurt de bytes-route; schrijven blijft door de bestaande guard begrensd.
  const ifcToggle = gearExperimental.locator('[data-ops-feature-flag="ifcForeignContent"]');
  await expect(ifcToggle).not.toBeChecked();
  await ifcToggle.check();
  await expect(ifcToggle).toBeChecked();
  expect(await page.evaluate(() => window.__OPS__!.store.getState().ui.featureFlags.ifcForeignContent)).toBe(true);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('ops-featureFlags') ?? '{}').ifcForeignContent)).toBe(true);
  const ifcxToggle = gearExperimental.locator('[data-ops-feature-flag="ifcx"]');
  await expect(ifcxToggle).not.toBeChecked();
  await ifcxToggle.check();
  await expect(ifcxToggle).toBeChecked();
  expect(await page.evaluate(() => window.__OPS__!.store.getState().ui.featureFlags.ifcx)).toBe(true);
  await gearDialog.locator('.modal-close-btn').click();

  // #804 stap 5 en 6: de statusbalk toont "Opslaan…" en daarna "Opgeslagen <tijd>". Een waarnemer noteert elke stand,
  // want "Opslaan…" kan kort zijn.
  const watchSaveStatus = () => page.evaluate(() => {
    const bar = document.querySelector('[data-tour-anchor="status-bar"]')!;
    const seen: string[] = [];
    (window as unknown as { __saveStatusSeen: string[] }).__saveStatusSeen = seen;
    const note = () => {
      const shown = bar.querySelector('[data-ops-save-status]');
      const value = shown ? `${shown.getAttribute('data-ops-save-status')}|${shown.textContent}` : '';
      if (seen.at(-1) !== value) seen.push(value);
    };
    note();
    new MutationObserver(note).observe(bar, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  /** `first`: de stand vóór de opslag; een schone opslag begint zonder "Niet opgeslagen". */
  const expectSavingThenSaved = async (first: RegExp = /^unsaved\|/) => {
    await expect(page.locator('[data-ops-save-status="saved"]')).toHaveText(/^(Opgeslagen|Saved) \d{1,2}:\d{2}( [AP]M)?$/);
    const seen = await page.evaluate(() => (window as unknown as { __saveStatusSeen: string[] }).__saveStatusSeen);
    expect(seen[0]).toMatch(first);
    expect(seen.some(v => /^saving\|(Opslaan…|Saving…)$/.test(v)), seen.join(' → ')).toBe(true);
    expect(seen.at(-1)).toMatch(/^saved\|(Opgeslagen|Saved) \d/);
  };
  const saveWorkerLog = () => page.evaluate(() => (window as unknown as { __saveWorkerLog: SaveWorkerTrace[] }).__saveWorkerLog);
  const answersOf = (worker: SaveWorkerTrace) => worker.messages.filter(message => message !== 'heldCandidate');
  const plainWorkerOf = (log: SaveWorkerTrace[]) => log.find(worker => !worker.terminated && worker.posts.some(post => post.kind === 'seed'));
  const saveRequestKinds: readonly string[] = ['merge', ...provenSaveRequests];
  const saveRequests = (log: SaveWorkerTrace[]) => log.flatMap(worker => worker.requests.filter(request => saveRequestKinds.includes(request.kind))
    .map(request => request.kind));
  let seenSaveRequests = 0;
  let seenSaves = 0;
  const expectNoNewMergeJob = async (label: string) =>
    expect(saveRequests(await saveWorkerLog()).slice(seenSaveRequests), `${label}: geen nieuwe opslagaanvraag`).toEqual([]);
  const expectMergeWorker = async (answer: RegExp, label: string, route: readonly string[] = ['merge'], held = false) => {
    seenSaves++;
    const log = await saveWorkerLog();
    expect(saveRequests(log).slice(seenSaveRequests), `${label}: de aanvragen van deze opslag`).toEqual(route);
    seenSaveRequests += route.length;
    const replies = log.flatMap(worker => worker.messages.filter(message => message.startsWith('result:merge')).map(message => ({ worker, message })));
    expect(replies.length, label).toBe(seenSaves);
    const { worker, message } = replies.at(-1)!;
    expect(worker.type, label).toBe('module');
    expect(worker.messages, label).toContain('started');
    expect(message, label).toMatch(answer);
    expect(worker.terminated, held ? `${label}: de merge-worker houdt de bewezen kandidaat vast` : `${label}: de merge-worker is gestopt`).toBe(!held);
    return worker;
  };
  /** Een echte duurbewerking van de eerste bladtaak, via het eigenschappenpaneel; F5 rekent. */
  const editFirstLeafDuration = async () => {
    const task = await page.evaluate(() => {
      const state = window.__OPS__!.store.getState();
      const task = state.tasks.find(t => !t.childIds.length && !t.isMilestone)!;
      state.selectTask(task.id);
      state.setUI({ showPropertiesPanel: true, rightPanelCollapsed: false });
      return { id: task.id, duration: task.time.scheduleDuration };
    });
    const duration = page.locator('[data-ops-task-duration] [data-ops-duration-value]').first();
    await expect(duration).toBeVisible();
    await duration.fill(String(task.duration + 1));
    await duration.press('Enter');
    await expect.poll(() => page.evaluate(id => window.__OPS__!.store.getState().tasks.find(t => t.id === id)!.time.scheduleDuration, task.id)).toBe(task.duration + 1);
    await page.keyboard.press('F5');
    return task;
  };

  // Alleen de aanmaaktijd (de kop, de eigenaarsgeschiedenis, werkplan en werkschema) hangt van het rekenmoment af.
  const timeLine = /^(FILE_NAME\(|#\d+=IFC(OWNERHISTORY|WORKPLAN|WORKSCHEDULE)\()/;
  const withoutTime = (text: string) => text.split('\n').map(line => !timeLine.test(line) ? line
    : line.replace(/'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'/g, "'T'").replace(/^(#\d+=IFCOWNERHISTORY\(.*,)\d+\);$/, '$1T);')).join('\n');
  const withoutStamp = (text: string) => text.replace(/^(\/\*OPS-PLANNING-PROOF \S+)((?: [0-9a-f]{64})+)\*\//m,
    (_, version: string, digests: string) => `${version}${' H'.repeat(digests.length / 65)}*/`);
  const checkedMergeHere = () => page.evaluate(async () => {
    const state = window.__OPS__!.store.getState();
    const checked = '/src/services/ifc/saveWorker/mergeRenameWorker.ts', input = '/src/state/ifcSaveInput.ts';
    const mirror = '/src/services/ifc/saveWorker/writerInputMirror.ts';
    const { runCheckedMerge } = await import(/* @vite-ignore */ checked);
    const { buildWriteIFCInput } = await import(/* @vite-ignore */ input);
    const { WorkerMirrors } = await import(/* @vite-ignore */ mirror);
    const result = await runCheckedMerge({ kind: 'merge', input: buildWriteIFCInput(state, 'merge'), source: state.ifcSource!, checkRename: true },
      state.activeDocumentId, new WorkerMirrors());
    return new TextDecoder().decode(result.prepared.bytes as Uint8Array);
  });

  // De stand vóór de eerste opslag met een gebouwmodel; vanaf hier telt de proef door.
  await expect.poll(async () => (await saveWorkerLog()).map(worker => ({ messages: worker.messages, terminated: worker.terminated })),
    { message: 'de app geeft de opslagworker vóór de eerste opslag de basis van het startdocument' })
    .toEqual([{ messages: ['seed', 'started'], terminated: false }]);

  // De brug zet alleen een geopende bestandsfixture. Ctrl+S is de echte gebruikershandeling.
  // De eigen planning wordt na openen niet bewerkt: ook dan moet de doelcontrole schrijven toelaten.
  // Knownbug 1131 stap 2: de handle uit OPFS is een echte bestandshandle van Chromium. Ctrl+S op het eigen bestand
  // met een gebouwmodel weigert niet meer vóór de merge; ongewijzigd schrijft de app de bronbytes zelf terug.
  for (const fixture of [
    { path: 'tests/fixtures/ifc-foreign/bonsai-4d.ifc', foreign: true },
    { path: 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc', foreign: true },
    { path: 'public/examples/03-kantoorgebouw-zuidas.ifc', foreign: false },
  ]) {
    const text = await readFile(fixture.path, 'utf8');
    const before = await page.evaluate(async ({ text, name }) => {
      const root = await navigator.storage.getDirectory();
      const handle = await root.getFileHandle(name, { create: true });
      const writer = await handle.createWritable();
      await writer.write(text);
      await writer.close();
      await window.__OPS__!.store.getState().openOpenedFile({
        name, content: '', bytes: new TextEncoder().encode(text), ref: { kind: 'handle', handle },
      });
      const opened = window.__OPS__!.store.getState();
      const source = await opened.ifcSourceOf(opened.activeDocumentId);
      const state = window.__OPS__!.store.getState();
      const guardPath = '/src/state/ifcForeignGuard.ts';
      const { ifcSaveBlocked } = await import(/* @vite-ignore */ guardPath);
      return {
        foreign: source?.foreign ?? false, blocked: ifcSaveBlocked(state), dirty: state.isDirty,
        tasks: JSON.stringify(state.tasks), modified: (await handle.getFile()).lastModified,
      };
    }, { text, name: fixture.path.split('/').pop()! });
    expect(before.foreign, fixture.path).toBe(fixture.foreign);
    expect(before.blocked, fixture.path).toBe(fixture.foreign);
    if (!fixture.foreign) expect(before.dirty, fixture.path).toBe(false);
    if (fixture.foreign) await watchSaveStatus();
    const plainDocument = fixture.foreign ? null : await page.evaluate(() => window.__OPS__!.store.getState().activeDocumentId);
    if (plainDocument) {
      await expect.poll(async () => plainWorkerOf(await saveWorkerLog())?.posts.some(post => post.kind === 'seed' && post.document === plainDocument
        && post.base === null), { message: 'het gewone document kreeg na openen zijn basis, vóór zijn eerste Ctrl+S' }).toBe(true);
    }
    const jobsFor = (log: SaveWorkerTrace[], document: string) => log.flatMap(worker =>
      worker.posts.filter(post => post.kind === 'job' && post.document === document).map(job => ({ worker, job })));
    const jobsBefore = plainDocument ? jobsFor(await saveWorkerLog(), plainDocument).length : 0;
    await page.keyboard.press('Control+s');
    if (plainDocument) {
      await expect.poll(async () => jobsFor(await saveWorkerLog(), plainDocument).length,
        { message: 'de schone Ctrl+S postte zijn job' }).toBe(jobsBefore + 1);
      const { worker, job } = jobsFor(await saveWorkerLog(), plainDocument).at(-1)!;
      const posts = worker.posts.filter(post => post.document === plainDocument);
      const previous = posts[posts.indexOf(job) - 1];
      expect(job.base, 'de schone Ctrl+S rekende tegen wat al gepost was, niet tegen niets').not.toBeNull();
      expect(job.base, 'de job rekent tegen het laatst geposte brok van zijn eigen document').toBe(previous?.version);
    }
    if (fixture.foreign) {
      // De schone opslag liep echt: "Opslaan…" en daarna "Opgeslagen <tijd>", met één eigen worker.
      await expectSavingThenSaved(/^(?!saving\|)/);
      await expectMergeWorker(/^result:merge(-unchanged)?$/, `${fixture.path}: schone Ctrl+S`);
      await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().isDirty)).toBe(false);
      expect(await page.evaluate(async () => (await window.__OPS__!.store.getState().fileHandle!.getFile()).text())).toBe(text);
      expect(await page.evaluate(() => window.__OPS__!.store.getState().ui.notifications
        .filter(n => n.messageKey === 'notifications.ifcForeignReplaceBlocked'))).toEqual([]);
    } else {
      await expect.poll(() => page.evaluate(async () =>
        (await window.__OPS__!.store.getState().fileHandle!.getFile()).lastModified)).toBeGreaterThan(before.modified);
      expect(await page.evaluate(() => window.__OPS__!.store.getState().ui.notifications.filter(n => n.refusal))).toEqual([]);
    }
    expect(await page.evaluate(() => JSON.stringify(window.__OPS__!.store.getState().tasks))).toBe(before.tasks);
    if (fixture.path.endsWith('bonsai-4d.ifc')) {
      await page.evaluate(() => window.__OPS__!.store.getState().setUI({ showPropertiesPanel: true, rightPanelCollapsed: false }));
      const nameCell = (name: string) => page.locator(
        '[data-task-grid-surface-id="gantt-task-grid"] [data-grid-data-cell="true"][data-grid-column-id="task.name"]', { hasText: name });
      const taskId = (name: string) => page.evaluate(n => window.__OPS__!.store.getState().tasks.find(t => t.name === n)!.id, name);
      const linksNotice = page.locator('[data-ops-task-element-links]');
      for (const [name, elements] of [['Wand A bouwen', 1], ['Ruwbouw', 0]] as const) {
        await expect(nameCell(name), `${name} staat in de taaktabel`).toBeVisible();
        await nameCell(name).click();
        const id = await taskId(name);
        await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().activeTaskId), `${name} is de actieve taak`).toBe(id);
        if (elements === 0) {
          await expect(linksNotice, `${name}: geen koppeling, geen blok`).toHaveCount(0);
        } else {
          await expect(linksNotice, `${name}: één wand, als invoer en als uitvoer`)
            .toHaveText(/^(Gekoppeld aan 1 bouwdeel|Linked to 1 building element)$/);
          await expect(linksNotice).toHaveAttribute('data-ops-task-element-links', String(elements));
          await expect(linksNotice).toHaveAttribute('data-ops-task-element-links-not-found', '0');
        }
      }
      const question = page.locator('[data-ops-foreign-changes-question]');
      const state = () => page.evaluate(async () => {
        const s = window.__OPS__!.store.getState();
        return { tasks: s.tasks.length, dirty: s.isDirty, ask: s.ui.foreignChangesQuestion, file: await (await s.fileHandle!.getFile()).text(),
          counts: s.ui.notifications.filter(n => n.messageKey === 'notifications.foreignChangesWritten').length };
      });
      await nameCell('Wand A bouwen').click({ button: 'right' });
      await page.getByRole('button', { name: /^(Delete|Verwijderen)$/ }).last().click();
      await expect(nameCell('Wand A bouwen')).toHaveCount(0);
      const expectedCount = await page.evaluate(async () => {
        const noticePath = '/src/state/foreignLinksNotice.ts';
        const { foreignChangesIfSaved } = await import(/* @vite-ignore */ noticePath);
        return foreignChangesIfSaved(window.__OPS__!.store.getState()) as number;
      });
      expect(expectedCount).toBeGreaterThan(0);
      const deleted = await state();
      await page.keyboard.press('Control+s');
      await expect(question).toBeVisible();
      await expect(question).toHaveAttribute('data-ops-foreign-changes-question', 'own');
      await expect(question).toHaveAttribute('data-ops-foreign-changes-count', String(expectedCount));
      await expect(question).toHaveAccessibleName(/^(Save to|Opslaan in) bonsai-4d\.ifc$/);
      await expect(question.locator('[data-ops-foreign-changes-cancel]')).toBeFocused();
      await page.keyboard.press('Delete');
      await page.keyboard.press('Control+s');
      await expect(question).toHaveCount(1);
      expect((await state()).tasks, 'Delete doet niets terwijl de vraag staat').toBe(deleted.tasks);
      await page.keyboard.press('Enter');
      await expect(question).toHaveCount(0);
      await expectMergeWorker(/^result:merge$/, 'de geannuleerde vraag');
      expect(await state(), 'Enter annuleert: niets geschreven, het document blijft gewijzigd')
        .toEqual({ ...deleted, dirty: true, file: text, counts: 0 });
      await page.keyboard.press('Control+s');
      await expect(question).toBeVisible();
      await question.locator('[data-ops-foreign-changes-dont-ask]').check();
      await question.locator('[data-ops-foreign-changes-save]').click();
      await expect(question).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().isDirty)).toBe(false);
      await expectMergeWorker(/^result:merge$/, 'Opslaan in de vraag');
      const savedAfterQuestion = await state();
      expect(savedAfterQuestion.file).not.toBe(text);
      const named = (file: string) => file.split("'Wand A bouwen'").length - 1;
      expect(named(savedAfterQuestion.file), 'de gewiste taak staat niet meer in het bestand').toBe(named(text) - 1);
      expect(savedAfterQuestion.counts, 'na de beantwoorde vraag geen telling').toBe(0);
      expect(savedAfterQuestion.ask).toBe(false);
      await expect.poll(() => page.evaluate(() => localStorage.getItem('ops-foreignChangesQuestion'))).toBe('false');
      await page.getByTitle(/^(App settings|App-instellingen)$/, { exact: true }).click();
      const noticesDialog = page.locator('.settings-dialog');
      const changedFilter = noticesDialog.locator('[data-ops-settings-changed-only]');
      const changedRows = async () => {
        const counted = Number(/\((\d+)\)$/.exec((await changedFilter.textContent()) ?? '')?.[1]);
        if (counted === 0) {
          await expect(changedFilter).toBeDisabled();
          return { counted, ids: [] as string[] };
        }
        await changedFilter.click();
        await expect(changedFilter).toHaveAttribute('aria-pressed', 'true');
        const ids = await noticesDialog.locator('[data-ops-setting]').evaluateAll(rows => rows.map(r => r.getAttribute('data-ops-setting')!));
        await changedFilter.click();
        await expect(changedFilter).toHaveAttribute('aria-pressed', 'false');
        return { counted, ids };
      };
      const flagToggle = noticesDialog.locator('[data-ops-experimental-settings] [data-ops-feature-flag="ifcForeignContent"]');
      const questionSetting = noticesDialog.locator('[data-ops-setting="foreignChangesQuestion"]');
      const questionBox = questionSetting.locator('[data-ops-setting-foreign-changes-question]');
      const withQuestionOff = await changedRows();
      expect(withQuestionOff.ids).toContain('foreignChangesQuestion');
      expect(withQuestionOff.ids.length, 'de teller telt wat de lijst toont').toBe(withQuestionOff.counted);
      await group(noticesDialog, 'about').click();
      await flagToggle.uncheck();
      await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ui.featureFlags.ifcForeignContent)).toBe(false);
      const flagOff = await changedRows();
      expect(flagOff.ids, 'met de flag uit staat de vraag niet in de lijst').not.toContain('foreignChangesQuestion');
      expect(flagOff.counted, 'en de teller telt haar niet mee').toBe(flagOff.ids.length);
      expect(flagOff.counted).toBe(withQuestionOff.counted - 1);
      await group(noticesDialog, 'notices').click();
      await expect(questionSetting).toHaveCount(0);
      expect(await page.evaluate(() => window.__OPS__!.store.getState().ui.foreignChangesQuestion), 'de keuze blijft bewaard').toBe(false);
      expect(await page.evaluate(() => localStorage.getItem('ops-foreignChangesQuestion'))).toBe('false');
      await group(noticesDialog, 'about').click();
      await flagToggle.check();
      await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ui.featureFlags.ifcForeignContent)).toBe(true);
      expect(await changedRows(), 'met de flag weer aan geldt de bewaarde keuze weer').toEqual(withQuestionOff);
      await group(noticesDialog, 'notices').click();
      await expect(questionBox).not.toBeChecked();
      await expect(questionSetting).toHaveAttribute('data-ops-setting-changed', 'true');
      await questionSetting.locator('[data-ops-setting-reset="foreignChangesQuestion"]').click();
      await expect(questionBox).toBeChecked();
      await expect.poll(() => page.evaluate(() => localStorage.getItem('ops-foreignChangesQuestion'))).toBe('true');
      await noticesDialog.locator('.modal-close-btn').click();
      await expect(noticesDialog).toBeHidden();
    }
    if (!fixture.foreign) {
      // #804 stap 6: een gewoon bestand rekent ook in de opslagworker van de app. Een echte bewerking, Ctrl+S; de statusbalk
      // toont "Opslaan…" en "Opgeslagen <tijd>", het antwoord van de worker is een writerantwoord, en het bestand achter de
      // handle is byte voor byte wat de worker teruggaf (geen omweg via tekst). De hoofdthread rekent voor dezelfde
      // momentopname hetzelfde bestand, op de aanmaaktijd na.
      const task = await editFirstLeafDuration();
      await expect(page.locator('[data-ops-save-status]')).toHaveAttribute('data-ops-save-status', 'unsaved');
      const workersBefore = await saveWorkerLog();
      const previousWriter = plainWorkerOf(workersBefore)!;
      expect(previousWriter, 'het gewone document kreeg na openen zijn basis')
        .toMatchObject({ terminated: false, messages: expect.arrayContaining(['seed', 'started']) });
      const plainId = await page.evaluate(() => window.__OPS__!.store.getState().activeDocumentId);
      const jobsBefore = previousWriter.posts.filter(post => post.kind === 'job' && post.document === plainId);
      const answersBefore = previousWriter.messages.length;
      await watchSaveStatus();
      await page.keyboard.press('Control+s');
      await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().isDirty)).toBe(false);
      await expectSavingThenSaved();
      const saveWorkers = await saveWorkerLog();
      // Knownbug 1936: de gewone writer houdt zijn worker; alleen na een merge stopt de app hem.
      expect(saveWorkers.length, 'dezelfde opslagworker als bij de vorige gewone opslag').toBe(workersBefore.length);
      const plainWorker = plainWorkerOf(saveWorkers)!;
      expect(saveWorkers.indexOf(plainWorker), 'modelopslag vervangt de gewone worker niet').toBe(workersBefore.indexOf(previousWriter));
      expect(plainWorker.messages.slice(answersBefore), 'de gewone writer rekende in de worker').toEqual(['result:writer']);
      const jobsAfter = plainWorker.posts.filter(post => post.kind === 'job' && post.document === plainId);
      expect(jobsAfter.length, 'één nieuwe job voor de bewerkte Ctrl+S').toBe(jobsBefore.length + 1);
      expect(jobsAfter.at(-1)!.base, 'de bewerkte Ctrl+S rekende als verschil tegen de vorige opslag van dit document')
        .toBe(jobsBefore.at(-1)!.version);
      expect(plainWorker.terminated, 'de gewone writer laat de worker staan').toBe(false);
      const plain = await page.evaluate(async () => {
        const state = window.__OPS__!.store.getState();
        const file = new Uint8Array(await (await state.fileHandle!.getFile()).arrayBuffer());
        const prepare = '/src/state/prepareIfcOutput.ts', input = '/src/state/ifcSaveInput.ts';
        const { computeIfcOutputHere } = await import(/* @vite-ignore */ prepare);
        const { buildWriteIFCInput } = await import(/* @vite-ignore */ input);
        const here = await computeIfcOutputHere({ kind: 'writer', input: buildWriteIFCInput(state, 'merge') });
        return { file: Array.from(file), here: here.content as string,
          refusals: state.ui.notifications.filter(n => n.severity === 'error').map(n => n.messageKey) };
      });
      expect(plain.refusals).toEqual([]);
      expect(plain.file.length).toBe(plainWorker.writerBytes!.length);
      expect(Buffer.from(plain.file).equals(Buffer.from(plainWorker.writerBytes!)), 'het bestand is de bytes van de worker').toBe(true);
      expect(withoutTime(Buffer.from(plain.file).toString('utf8'))).toBe(withoutTime(plain.here));
      expect(Buffer.from(plain.file).toString('utf8')).toContain(`IFCTASK(`);
      expect(await page.evaluate(id => window.__OPS__!.store.getState().tasks.find(t => t.id === id)!.time.scheduleDuration, task.id))
        .toBe(task.duration + 1);
    }
    if (fixture.path.endsWith('eigen-plus-model.ifc')) {
      // De fixture en selectie via de brug; duur bewerken, Opslaan als en heropenen via echte bediening.
      const foreignBefore = await page.evaluate(() => {
        const source = window.__OPS__!.store.getState().ifcSource!;
        return Array.from(source.classes, (kind, i) => ({ kind, i })).filter(c => c.kind > 1).map(({ i }) => ({
          id: source.chunkIds[i],
          bytes: btoa(String.fromCharCode(...source.bytes.subarray(source.chunkStarts[i], source.chunkStarts[i + 1]))),
        }));
      });
      const task = { ...await editFirstLeafDuration(), foreign: foreignBefore };
      // Knownbug 1131 stap 2: Ctrl+S na de bewerking schrijft het volledige bestand via de echte handle. Teruglezen via
      // dezelfde handle en heropenen via de bestandskiezer: de nieuwe duur, het vreemde deel byte voor byte.
      // #804 stap 5: de merge rekent in de opslagworker van de app.
      await expect(page.locator('[data-ops-save-status]')).toHaveAttribute('data-ops-save-status', 'unsaved');
      await watchSaveStatus();
      await page.keyboard.press('Control+s');
      await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().isDirty)).toBe(false);
      await expectSavingThenSaved();
      // Knownbug 1936: elke opslag met een gebouwmodel rekent in een eigen opslagworker, door de app zelf gestart, en de
      // app stopt hem na zijn antwoord. Het bestand hieronder komt uit de worker die toen al gestopt was.
      await expectMergeWorker(/^result:merge$/, 'de bewerkte Ctrl+S');
      const readSaved = () => page.evaluate(async () => {
        const state = window.__OPS__!.store.getState();
        const file = await state.fileHandle!.getFile();
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
        const bytes = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
        return { text: await file.text(), bytes, name: file.name, source: state.ifcSource!.sha256, mark: state.foreignSourceMark!.sha256,
          refusals: state.ui.notifications.filter(n => n.severity === 'error').map(n => n.messageKey) };
      });
      let saved = await readSaved();
      expect(saved.refusals).toEqual([]);
      expect(saved.text).not.toBe(text);
      expect(saved.text).toContain('IFCWALL(');
      expect(saved.source).toBe(saved.mark);
      ops.acceptError(/^Save failed: ByteWriteError: Bytes konden niet worden opgeslagen \(close\)\./);
      await editFirstLeafDuration();
      task.duration += 1;
      await page.evaluate(() => {
        const tellers = window as unknown as {
          __writes: number; __closes: number; __origineelCreateWritable?: () => Promise<FileSystemWritableFileStream>;
        };
        tellers.__writes = 0;
        tellers.__closes = 0;
        const proto = FileSystemFileHandle.prototype as unknown as {
          createWritable: () => Promise<FileSystemWritableFileStream>;
        };
        tellers.__origineelCreateWritable = proto.createWritable;
        proto.createWritable = async function (this: FileSystemFileHandle) {
          const stream = await tellers.__origineelCreateWritable!.call(this);
          return {
            write: async (data: unknown) => { await stream.write(data as FileSystemWriteChunkType); tellers.__writes++; },
            seek: (pos: number) => stream.seek(pos),
            truncate: (size: number) => stream.truncate(size),
            abort: () => stream.abort(),
            close: async () => { tellers.__closes++; throw new DOMException('crash midden in close()', 'AbortError'); },
          } as unknown as FileSystemWritableFileStream;
        };
      });
      await page.keyboard.press('Control+s');
      await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ui.notifications
        .some(n => n.messageKey === 'notifications.ifcForeignReplaceFailed')), { timeout: 20_000 }).toBe(true);
      expect(await page.evaluate(() => ({
        writes: (window as unknown as { __writes: number }).__writes,
        closes: (window as unknown as { __closes: number }).__closes,
      }))).toEqual({ writes: 1, closes: 1 });
      const interrupted = await expectMergeWorker(/^result:merge-task-time$/, 'de onderbroken opslag', ['taskTimes']);
      expect(await page.evaluate(() => window.__OPS__!.store.getState().isDirty)).toBe(true);
      const provenTaskTimes = Buffer.from(interrupted.mergeBytes!).toString('utf8');
      expect(provenTaskTimes, 'de vorige Ctrl+S stempelde het eigen deel; de bewezen route houdt die stempel').toContain('/*OPS-PLANNING-PROOF ');
      expect(withoutStamp(withoutTime(provenTaskTimes)), 'de bewezen taaktijden zijn de bytes van de volledige gecontroleerde merge')
        .toBe(withoutStamp(withoutTime(await checkedMergeHere())));
      const naCrash = await readSaved();
      expect(naCrash.bytes).toBe(saved.bytes);
      expect(naCrash.refusals).toEqual(['notifications.ifcForeignReplaceFailed']);
      await page.evaluate(() => {
        const proto = FileSystemFileHandle.prototype as unknown as {
          createWritable: () => Promise<FileSystemWritableFileStream>;
        };
        proto.createWritable = (window as unknown as {
          __origineelCreateWritable: () => Promise<FileSystemWritableFileStream>;
        }).__origineelCreateWritable;
        const state = window.__OPS__!.store.getState();
        const melding = state.ui.notifications.find(n => n.messageKey === 'notifications.ifcForeignReplaceFailed');
        if (melding) state.dismissNotification(melding.id);
      });
      // #804 stap 8: Automatisch opslaan bij dit bestand met een gebouwmodel. De schakelaar in de titelbalk, een echte
      // bewerking, en de klok vooruit: na 10 s (het ritme van een gewoon document) nog niets, na 30 s rust vervangt de app
      // het eigen bestand via dezelfde handle, met de merge uit de opslagworker. Het heropenen hieronder leest dat bestand:
      // de nieuwe duur, en het vreemde deel byte voor byte.
      // De klok staat stil vanaf vóór de bewerking: alleen de sprongen hieronder laten tijd verstrijken, niet het wachten
      // van de proef. Is de ronde verschuldigd, dan loopt de klok weer gewoon tot de opslag klaar is, zodat de echte start
      // en het echte antwoord van de worker hun eigen tijd houden (knownbug 1936, review van #1111).
      const autoSaveToggle = page.locator('[data-ops-autosave]');
      await autoSaveToggle.click();
      await expect(autoSaveToggle).toHaveAttribute('aria-checked', 'true');
      const ctrlSText = saved.text;
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
      await editFirstLeafDuration();
      task.duration += 1;
      await expect(page.locator('[data-ops-save-status]')).toHaveAttribute('data-ops-save-status', 'unsaved');
      await page.clock.fastForward(10_000);
      expect(await page.evaluate(() => window.__OPS__!.store.getState().isDirty), 'na 10 s nog niet: het model wacht op 30 s rust').toBe(true);
      await expectNoNewMergeJob('na 10 s');
      await page.clock.fastForward(21_000);
      await page.clock.resume();
      await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().isDirty), { timeout: 20_000 }).toBe(false);
      saved = await readSaved();
      expect(saved.refusals).toEqual([]);
      expect(saved.text).not.toBe(ctrlSText);
      expect(saved.text).toContain('IFCWALL(');
      expect(saved.source).toBe(saved.mark);
      const firstRound = await expectMergeWorker(/^result:merge-task-time$/, 'de eerste ronde van Automatisch opslaan', ['taskTimes'], true);
      expect(saved.text, 'de eerste ronde van Automatisch opslaan: het bestand is wat de bewezen route teruggaf').toBe(Buffer.from(firstRound.mergeBytes!).toString('utf8'));
      // Fixronde 1 van de review van #1033 (punt 6): typen in een cel van de taakgrid telt als werken, ook vóór Enter. Een
      // vastgelegde wijziging, 28 s later een taaknaam typen zonder Enter: 31 s na die wijziging schrijft de ronde nog
      // niet. Na Escape (niets vastgelegd) en 30 s rust wel. Fixronde 2: de eerste letter op een geselecteerde cel opent de
      // editor met die letter (zonder F2) en telt ook; daarna verder typen, en 28 s later nog steeds niets geschreven.
      const autoSavedText = saved.text;
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
      await editFirstLeafDuration();
      task.duration += 1;
      await page.clock.fastForward(28_000);
      const nameCell = page.locator(`[data-grid-data-row="true"][data-grid-row-key="${task.id}"] [data-grid-data-cell="true"][data-grid-column-id="task.name"]`).first();
      await nameCell.click();
      await page.keyboard.press('X');
      const nameInput = nameCell.locator('input');
      await expect(nameInput).toBeVisible();
      await expect(nameInput).toHaveValue('X');
      await page.clock.fastForward(3_000);
      await page.waitForTimeout(2_000);
      expect(await page.evaluate(() => window.__OPS__!.store.getState().isDirty), 'de eerste letter in de cel houdt de ronde tegen').toBe(true);
      expect((await readSaved()).text, 'het bestand bleef staan').toBe(autoSavedText);
      await expectNoNewMergeJob('de eerste letter in de cel');
      await nameInput.pressSequentially(' en verder');
      await page.clock.fastForward(28_000);
      await page.waitForTimeout(2_000);
      expect(await page.evaluate(() => window.__OPS__!.store.getState().isDirty), 'verder typen in de cel houdt de ronde tegen').toBe(true);
      expect((await readSaved()).text, 'het bestand bleef staan').toBe(autoSavedText);
      await expectNoNewMergeJob('verder typen in de cel');
      await nameInput.press('Escape');
      // Escape legt niets vast: hier mag nog geen opslag beginnen, anders telt die later als de ronde na de rusttijd.
      await expectNoNewMergeJob('direct na Escape');
      await page.clock.fastForward(31_000);
      await page.clock.resume();
      await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().isDirty), { timeout: 20_000 }).toBe(false);
      saved = await readSaved();
      expect(saved.refusals).toEqual([]);
      expect(saved.text).not.toBe(autoSavedText);
      expect(saved.text).toContain('IFCWALL(');
      const escapeRound = await expectMergeWorker(/^result:merge-task-time$/, 'de ronde na Escape', ['taskTimes'], true);
      expect(saved.text, 'de ronde na Escape: het bestand is wat de bewezen route teruggaf').toBe(Buffer.from(escapeRound.mergeBytes!).toString('utf8'));
      await autoSaveToggle.click();
      await expect(autoSaveToggle).toHaveAttribute('aria-checked', 'false');
      // Eerst wachten tot het heropende document actief is: het bewerkte document heeft dezelfde duur.
      const savedDocument = await page.evaluate(() => window.__OPS__!.store.getState().activeDocumentId);
      const savedChooser = page.waitForEvent('filechooser');
      await page.keyboard.press('Control+o');
      await (await savedChooser).setFiles({ name: saved.name, mimeType: 'application/octet-stream', buffer: Buffer.from(saved.text) });
      await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().activeDocumentId)).not.toBe(savedDocument);
      await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().ifcSource?.foreign)).toBe(true);
      await expect.poll(async () => (await saveWorkerLog()).some(worker => worker.messages.some(message => message.startsWith('result:merge'))
        && worker.requests.some(request => request.kind === 'forgetSourceScan' && request.document === savedDocument)),
        { message: 'de tabbladwissel geeft de vastgehouden kandidaat van het vorige document vrij', timeout: 20_000 }).toBe(true);
      await expect.poll(() => page.evaluate(id => window.__OPS__!.store.getState().tasks.find(t => t.id === id)?.time.scheduleDuration, task.id)).toBe(task.duration + 1);
      expect(await page.evaluate(() => {
        const source = window.__OPS__!.store.getState().ifcSource!;
        return Array.from(source.classes, (kind, i) => ({ kind, i })).filter(c => c.kind > 1).map(({ i }) => ({
          id: source.chunkIds[i], bytes: btoa(String.fromCharCode(...source.bytes.subarray(source.chunkStarts[i], source.chunkStarts[i + 1]))),
        }));
      })).toEqual(task.foreign);
      // De eerdere meldingen eerst echt sluiten: zij kunnen de exportkaart bedekken.
      while (await page.locator('[data-ops-toast-close]').count()) {
        await page.locator('[data-ops-toast-close]').last().click();
      }
      // #804 PR 13: Exporteren → IFC zonder gebouwmodel. Echte klikken: vinkje, kaart, de vraag; Enter en Escape
      // annuleren (Annuleren heeft de focus), Exporteren geeft een download met alleen de planning. Het document blijft
      // zoals het was; het volledig heropenen van zo'n bestand staat in check-ifc-document-save.ts.
      const beforePlanOnly = await page.evaluate(() => {
        const state = window.__OPS__!.store.getState();
        return { id: state.activeDocumentId, path: state.filePath, dirty: state.isDirty, sha256: state.ifcSource!.sha256 };
      });
      await page.getByRole('button', { name: /^(File|Bestand)$/ }).click();
      await page.locator('.backstage-sidebar').getByRole('button', { name: /^(Export|Exporteren)$/ }).click();
      await page.locator('[data-ops-export-without-model]').check();
      let planOnlyDownloads = 0;
      const countDownload = () => { planOnlyDownloads++; };
      page.on('download', countDownload);
      const ifcCard = page.locator('.backstage-export-card').filter({ has: page.getByRole('heading', { name: /^IFC/ }) }).first();
      const question = page.locator('[data-ops-plan-only-question="export"]');
      for (const key of ['Enter', 'Escape']) {
        await ifcCard.click();
        await expect(question).toBeVisible();
        await expect(question.getByRole('button', { name: /^(Cancel|Annuleren)$/ })).toBeFocused();
        await page.keyboard.press(key);
        await expect(question).toHaveCount(0);
      }
      expect(planOnlyDownloads).toBe(0);
      expect(await page.evaluate(() => window.__OPS__!.store.getState().ui.notifications.filter(n => n.refusal))).toEqual([]);
      const planOnlyEvent = page.waitForEvent('download');
      await ifcCard.click();
      await question.getByRole('button', { name: /^(Export|Exporteren)$/ }).click();
      const planOnly = await readFile((await (await planOnlyEvent).path())!, 'utf8');
      page.off('download', countDownload);
      expect(planOnly).toContain('IFCTASK(');
      expect(planOnly).not.toContain('IFCWALL(');
      expect(planOnly).not.toContain('IFCBUILDINGSTOREY(');
      expect(await page.evaluate(() => {
        const state = window.__OPS__!.store.getState();
        return { id: state.activeDocumentId, path: state.filePath, dirty: state.isDirty, sha256: state.ifcSource!.sha256 };
      })).toEqual(beforePlanOnly);
      while (await page.locator('[data-ops-toast-close]').count()) {
        await page.locator('[data-ops-toast-close]').last().click();
      }
      // Eerst de echte IFC-export: volledig downloaden en heropenen, zonder documentcommit.
      const beforeExport = await page.evaluate(() => {
        const state = window.__OPS__!.store.getState();
        return { path: state.filePath, dirty: state.isDirty, sha256: state.ifcSource!.sha256 };
      });
      await page.getByRole('button', { name: /^(File|Bestand)$/ }).click();
      await page.locator('.backstage-sidebar').getByRole('button', { name: /^(Export|Exporteren)$/ }).click();
      const exportedEvent = page.waitForEvent('download');
      await page.locator('.backstage-export-card').filter({ has: page.getByRole('heading', { name: /^IFC/ }) }).first().click();
      const exported = await exportedEvent;
      expect(await page.evaluate(() => {
        const state = window.__OPS__!.store.getState();
        return { path: state.filePath, dirty: state.isDirty, sha256: state.ifcSource!.sha256 };
      })).toEqual(beforeExport);
      const beforeExportOpen = await page.evaluate(() => window.__OPS__!.store.getState().activeDocumentId);
      const exportChooser = page.waitForEvent('filechooser');
      await page.keyboard.press('Control+o');
      await (await exportChooser).setFiles({ name: exported.suggestedFilename(), mimeType: 'application/octet-stream',
        buffer: await readFile((await exported.path())!) });
      await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().activeDocumentId), { message: 'de heropende export is het actieve document' }).not.toBe(beforeExportOpen);
      await expect.poll(() => page.evaluate(id => window.__OPS__!.store.getState().tasks.find(t => t.id === id)?.time.scheduleDuration, task.id)).toBe(task.duration + 1);
      const exportChunks = await page.evaluate(() => {
        const source = window.__OPS__!.store.getState().ifcSource!;
        return Array.from(source.classes, (kind, i) => ({ kind, i })).filter(c => c.kind > 1).map(({ i }) => ({
          id: source.chunkIds[i], bytes: btoa(String.fromCharCode(...source.bytes.subarray(source.chunkStarts[i], source.chunkStarts[i + 1]))),
        }));
      });
      expect(exportChunks).toEqual(task.foreign);
      const downloadEvent = page.waitForEvent('download');
      await page.keyboard.press('Control+Shift+s');
      const download = await downloadEvent;
      const downloadedPath = (await download.path())!;
      const beforeDownloadOpen = await page.evaluate(() => window.__OPS__!.store.getState().activeDocumentId);
      const chooserEvent = page.waitForEvent('filechooser');
      await page.keyboard.press('Control+o');
      await (await chooserEvent).setFiles({ name: download.suggestedFilename(), mimeType: 'application/octet-stream', buffer: await readFile(downloadedPath) });
      await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().activeDocumentId), { message: 'de heropende download is het actieve document' }).not.toBe(beforeDownloadOpen);
      await expect.poll(() => page.evaluate(id => window.__OPS__!.store.getState().tasks.find(t => t.id === id)?.time.scheduleDuration, task.id)).toBe(task.duration + 1);
      const reopened = await page.evaluate(() => {
        const source = window.__OPS__!.store.getState().ifcSource!;
        return { foreign: source.foreign, chunks: Array.from(source.classes, (kind, i) => ({ kind, i }))
          .filter(c => c.kind > 1).map(({ i }) => ({ id: source.chunkIds[i],
            bytes: btoa(String.fromCharCode(...source.bytes.subarray(source.chunkStarts[i], source.chunkStarts[i + 1]))),
          })) };
      });
      expect(reopened.foreign).toBe(true);
      expect(reopened.chunks).toEqual(task.foreign);
    }
    if (!fixture.foreign) {
      // Zonder gebouwmodel is er geen keuze "Zonder gebouwmodel" op de exportkaart.
      await page.getByRole('button', { name: /^(File|Bestand)$/ }).click();
      await page.locator('.backstage-sidebar').getByRole('button', { name: /^(Export|Exporteren)$/ }).click();
      await expect(page.locator('.backstage-export-card').first()).toBeVisible();
      await expect(page.locator('[data-ops-export-without-model]')).toHaveCount(0);
    }

  }

  await page.keyboard.press('Escape');
  const proofFile = await page.evaluate(async () => {
    const fixturePath = '/tests/planning/ifcNativeRenameFixture.ts';
    const { nativeRenameFixture } = await import(/* @vite-ignore */ fixturePath);
    const { bytes } = nativeRenameFixture() as { bytes: Uint8Array };
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle('openingsbewijs.ifc', { create: true });
    const writer = await handle.createWritable();
    await writer.write(bytes as BufferSource);
    await writer.close();
    const opening = performance.now();
    await window.__OPS__!.store.getState().openOpenedFile({ name: handle.name, content: '', bytes, ref: { kind: 'handle', handle } });
    const activated = window.__OPS__!.store.getState();
    const source = await activated.ifcSourceOf(activated.activeDocumentId);
    const settled = performance.now();
    const state = window.__OPS__!.store.getState();
    return { document: state.activeDocumentId, name: state.filePath, foreign: source?.foreign,
      saveProof: Boolean(source?.renameProof), task: state.tasks[0].id, opening, settled };
  });
  expect(proofFile).toMatchObject({ name: 'openingsbewijs.ifc', foreign: true, saveProof: false });
  const proofName = 'Hernoemd via het openingsbewijs';
  const proofCell = page.locator(`[data-grid-data-row="true"][data-grid-row-key="${proofFile.task}"] [data-grid-data-cell="true"][data-grid-column-id="task.name"]`).first();
  await proofCell.click();
  await page.keyboard.press('F2');
  const proofInput = proofCell.locator('input');
  await expect(proofInput).toBeVisible();
  await proofInput.fill(proofName);
  await proofInput.press('Enter');
  await expect.poll(() => page.evaluate(id => window.__OPS__!.store.getState().tasks.find(t => t.id === id)!.name, proofFile.task)).toBe(proofName);
  await expect(page.locator('[data-ops-save-status]')).toHaveAttribute('data-ops-save-status', 'unsaved');
  await page.evaluate(async () => {
    const state = window.__OPS__!.store.getState();
    const input = '/src/state/ifcSaveInput.ts';
    const { buildWriteIFCInput } = await import(/* @vite-ignore */ input);
    const proof = window as unknown as { __proofReference: object; __proofSaveKey?: number };
    proof.__proofReference = { input: buildWriteIFCInput(state, 'merge'), source: state.ifcSource! };
    addEventListener('keydown', event => {
      if (event.isTrusted && event.ctrlKey && event.key.toLowerCase() === 's') proof.__proofSaveKey ??= performance.now();
    }, { capture: true });
  });
  await watchSaveStatus();
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().isDirty)).toBe(false);
  await expectSavingThenSaved();
  const fullMerge = await page.evaluate(async () => {
    const prepare = '/src/state/prepareIfcOutput.ts';
    const { computeIfcOutputHere } = await import(/* @vite-ignore */ prepare);
    const { __proofReference: reference } = window as unknown as { __proofReference: object };
    const merged = await computeIfcOutputHere({ kind: 'merge', ...reference });
    return new TextDecoder().decode(merged.prepared!.bytes as Uint8Array);
  });
  const proofSaveKey = await page.evaluate(() => (window as unknown as { __proofSaveKey?: number }).__proofSaveKey);
  const firstSaveWorker = (await saveWorkerLog()).find(worker => worker.requests
    .some(request => request.document === proofFile.document && (request.kind === 'rename' || request.kind === 'merge')))!;
  const openingScan = firstSaveWorker.requests.map(request => request.kind).lastIndexOf('scanOpen');
  const proofBinding = firstSaveWorker.requests.find(request => request.kind === 'bindOpening' && request.document === proofFile.document)!;
  expect(proofBinding.at, 'de app bindt het openingsbewijs zodra de scan na openen klaar is').toBeGreaterThanOrEqual(proofFile.opening);
  expect(proofBinding.at, 'de app bindt het openingsbewijs zodra de scan na openen klaar is').toBeLessThanOrEqual(proofFile.settled);
  expect(proofSaveKey, 'de Ctrl+S-toetsaanslag is gemeten').toBeGreaterThan(proofFile.settled);
  expect(firstSaveWorker.requests.slice(openingScan).map(({ kind, document }) => ({ kind, document })),
    'de eerste Ctrl+S hernoemt met het bewijs uit de openingsscan, zonder volledige merge').toEqual([
    { kind: 'scanOpen' }, { kind: 'bindOpening', document: proofFile.document }, { kind: 'rename', document: proofFile.document },
  ]);
  expect(answersOf(firstSaveWorker).slice(-3)).toEqual(['openScan', 'openingProof', 'result:merge-rename']);
  expect(firstSaveWorker, 'de eigen modulewerker van de app houdt de bewezen kandidaat vast').toMatchObject({ type: 'module', terminated: false });
  const proofSaved = await page.evaluate(async () => {
    const state = window.__OPS__!.store.getState();
    return { text: await (await state.fileHandle!.getFile()).text(),
      refusals: state.ui.notifications.filter(n => n.severity === 'error').map(n => n.messageKey) };
  });
  expect(proofSaved.refusals).toEqual([]);
  expect(proofSaved.text).toContain(`'${proofName}'`);
  expect(withoutTime(proofSaved.text), 'de hernoeming schrijft hetzelfde bestand als de volledige merge').toBe(withoutTime(fullMerge));
  const structureMove = await page.evaluate(() => {
    const { tasks } = window.__OPS__!.store.getState();
    const byId = new Map(tasks.map(t => [t.id, t]));
    const parent = tasks.find(t => t.childIds.length >= 3)!;
    const ancestors: string[] = [];
    for (let task: typeof parent | undefined = parent; task; task = task.parentId ? byId.get(task.parentId) : undefined) ancestors.unshift(task.id);
    return { task: parent.childIds[1], parent: parent.id, ancestors };
  });
  const structureCell = (id: string) => page.locator(`[data-grid-data-row="true"][data-grid-row-key="${id}"] [data-grid-data-cell="true"][data-grid-column-id="task.name"]`).first();
  for (const id of structureMove.ancestors) {
    const disclosure = structureCell(id).locator('button.full-task-grid-disclosure');
    if (await disclosure.getAttribute('aria-expanded') === 'false') await disclosure.click();
  }
  await structureCell(structureMove.task).click();
  await page.keyboard.press('Alt+ArrowUp');
  await expect.poll(() => page.evaluate(({ parent }) => window.__OPS__!.store.getState().tasks.find(t => t.id === parent)!.childIds[0],
    structureMove)).toBe(structureMove.task);
  await page.evaluate(async () => {
    const state = window.__OPS__!.store.getState();
    const input = '/src/state/ifcSaveInput.ts';
    const { buildWriteIFCInput } = await import(/* @vite-ignore */ input);
    (window as unknown as { __proofReference: object }).__proofReference = { input: buildWriteIFCInput(state, 'merge'), source: state.ifcSource! };
  });
  const structureLogBefore = (await saveWorkerLog()).map(worker => worker.requests.length);
  await watchSaveStatus();
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().isDirty)).toBe(false);
  await expectSavingThenSaved();
  const structureMerge = await page.evaluate(async () => {
    const prepare = '/src/state/prepareIfcOutput.ts';
    const { computeIfcOutputHere } = await import(/* @vite-ignore */ prepare);
    const { __proofReference: reference } = window as unknown as { __proofReference: object };
    const merged = await computeIfcOutputHere({ kind: 'merge', ...reference });
    return new TextDecoder().decode(merged.prepared!.bytes as Uint8Array);
  });
  const structureWorkers = await saveWorkerLog();
  const structureRequests = structureWorkers.flatMap((worker, i) => worker.requests.slice(structureLogBefore[i] ?? 0)
    .filter(request => request.document === proofFile.document).map(request => request.kind));
  expect(structureRequests, 'Alt+Pijl-omhoog en Ctrl+S verplaatsen met het bevestigde bewijs, zonder volledige merge').toEqual(['taskStructure']);
  const structureWorker = structureWorkers.find((worker, i) => worker.requests.slice(structureLogBefore[i] ?? 0)
    .some(request => request.kind === 'taskStructure'))!;
  expect(answersOf(structureWorker).at(-1)).toBe('result:merge');
  const structureSaved = await page.evaluate(async () => {
    const state = window.__OPS__!.store.getState();
    return { text: await (await state.fileHandle!.getFile()).text(), checked: state.ifcSource?.renameProof?.checked,
      refusals: state.ui.notifications.filter(n => n.severity === 'error').map(n => n.messageKey) };
  });
  expect(structureSaved.refusals).toEqual([]);
  expect(structureSaved.checked).toBe('task-structure');
  expect(withoutTime(structureSaved.text), 'de verplaatsing schrijft hetzelfde bestand als de volledige merge').toBe(withoutTime(structureMerge));
  const relationEdit = await page.evaluate(() => {
    const { tasks, sequences } = window.__OPS__!.store.getState();
    const byId = new Map(tasks.map(t => [t.id, t]));
    const relation = sequences.find(sequence => !byId.get(sequence.predecessorId)!.childIds.length)!;
    const ancestors: string[] = [];
    for (let task = byId.get(byId.get(relation.predecessorId)!.parentId ?? ''); task; task = task.parentId ? byId.get(task.parentId) : undefined) {
      ancestors.unshift(task.id);
    }
    const successor = byId.get(relation.successorId)!;
    return { id: relation.id, predecessor: relation.predecessorId, ancestors, successorLabel: successor.wbsCode || successor.name,
      lagDays: relation.lagDays === 2.5 ? 3.5 : 2.5, count: sequences.length };
  });
  for (const id of relationEdit.ancestors) {
    const disclosure = structureCell(id).locator('button.full-task-grid-disclosure');
    if (await disclosure.getAttribute('aria-expanded') === 'false') await disclosure.click();
  }
  await structureCell(relationEdit.predecessor).click();
  if (!await page.evaluate(() => window.__OPS__!.store.getState().ui.showPropertiesPanel)) {
    await page.locator('[data-ops-ribbon-tab="beeld"]').click();
    await page.locator('[data-ops-ribbon-item="properties"]').click();
  }
  const relationSuccessor = page.locator('.dependency-wbs-link[data-dependency-role="successor"]')
    .and(page.getByText(relationEdit.successorLabel, { exact: true }));
  const lagField = page.locator('.dependency-item').filter({ has: relationSuccessor }).locator('.dependency-lag-field');
  await lagField.fill(`${relationEdit.lagDays}d`);
  await lagField.press('Enter');
  await expect.poll(() => page.evaluate(id => window.__OPS__!.store.getState().sequences.find(s => s.id === id)?.lagDays,
    relationEdit.id)).toBe(relationEdit.lagDays);
  await page.evaluate(async () => {
    const state = window.__OPS__!.store.getState();
    const input = '/src/state/ifcSaveInput.ts';
    const { buildWriteIFCInput } = await import(/* @vite-ignore */ input);
    (window as unknown as { __proofReference: object }).__proofReference = { input: buildWriteIFCInput(state, 'merge'), source: state.ifcSource! };
  });
  const relationLogBefore = (await saveWorkerLog()).map(worker => worker.requests.length);
  await watchSaveStatus();
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().isDirty)).toBe(false);
  await expectSavingThenSaved();
  const relationMerge = await page.evaluate(async () => {
    const prepare = '/src/state/prepareIfcOutput.ts';
    const { computeIfcOutputHere } = await import(/* @vite-ignore */ prepare);
    const { __proofReference: reference } = window as unknown as { __proofReference: object };
    const merged = await computeIfcOutputHere({ kind: 'merge', ...reference });
    return new TextDecoder().decode(merged.prepared!.bytes as Uint8Array);
  });
  const relationWorkers = await saveWorkerLog();
  expect(relationWorkers.flatMap((worker, i) => worker.requests.slice(relationLogBefore[i] ?? 0)
    .filter(request => request.document === proofFile.document).map(request => request.kind)),
  'een vertraging in het eigenschappenpaneel en Ctrl+S gaan als één relations-verzoek, zonder volledige merge').toEqual(['relations']);
  const relationWorker = relationWorkers.find((worker, i) => worker.requests.slice(relationLogBefore[i] ?? 0)
    .some(request => request.kind === 'relations'))!;
  expect(answersOf(relationWorker).at(-1)).toBe('result:merge');
  const relationSaved = await page.evaluate(async () => {
    const state = window.__OPS__!.store.getState();
    return { text: await (await state.fileHandle!.getFile()).text(), checked: state.ifcSource?.renameProof?.checked,
      refusals: state.ui.notifications.filter(n => n.severity === 'error').map(n => n.messageKey) };
  });
  expect(relationSaved.refusals).toEqual([]);
  expect(relationSaved.checked).toBe('relations');
  expect(withoutTime(relationSaved.text), 'de vertraging schrijft hetzelfde bestand als de volledige merge').toBe(withoutTime(relationMerge));
  const resourceEdit = await page.evaluate(() => {
    const { resources } = window.__OPS__!.store.getState();
    const resource = resources.find(value => value.type === 'LABOR')!;
    return { id: resource.id, costPerHour: resource.costPerHour === 91.25 ? 87.5 : 91.25, count: resources.length };
  });
  await page.locator('[data-ops-ribbon-tab="resources"]').click();
  if (!await page.locator('[data-ops-resource-add]').isVisible()) {
    await page.locator('[data-tour-anchor="ribbon:resources:openResourcePanel"]').click();
  }
  const rateField = page.locator(`[data-ops-grid-cell="${resourceEdit.id}:cost"]`);
  await rateField.fill(String(resourceEdit.costPerHour));
  await rateField.press('Tab');
  await expect.poll(() => page.evaluate(id => window.__OPS__!.store.getState().resources.find(r => r.id === id)?.costPerHour,
    resourceEdit.id)).toBe(resourceEdit.costPerHour);
  await page.evaluate(async () => {
    const state = window.__OPS__!.store.getState();
    const input = '/src/state/ifcSaveInput.ts';
    const { buildWriteIFCInput } = await import(/* @vite-ignore */ input);
    (window as unknown as { __proofReference: object }).__proofReference = { input: buildWriteIFCInput(state, 'merge'), source: state.ifcSource! };
  });
  const resourceLogBefore = (await saveWorkerLog()).map(worker => worker.requests.length);
  await watchSaveStatus();
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().isDirty)).toBe(false);
  await expectSavingThenSaved();
  const resourceMerge = await page.evaluate(async () => {
    const prepare = '/src/state/prepareIfcOutput.ts';
    const { computeIfcOutputHere } = await import(/* @vite-ignore */ prepare);
    const { __proofReference: reference } = window as unknown as { __proofReference: object };
    const merged = await computeIfcOutputHere({ kind: 'merge', ...reference });
    return new TextDecoder().decode(merged.prepared!.bytes as Uint8Array);
  });
  const resourceWorkers = await saveWorkerLog();
  expect(resourceWorkers.flatMap((worker, i) => worker.requests.slice(resourceLogBefore[i] ?? 0)
    .filter(request => request.document === proofFile.document).map(request => request.kind)),
  'een tarief in het resourcepaneel en Ctrl+S gaan als één resources-verzoek, zonder volledige merge').toEqual(['resources']);
  const resourceWorker = resourceWorkers.find((worker, i) => worker.requests.slice(resourceLogBefore[i] ?? 0)
    .some(request => request.kind === 'resources'))!;
  expect(answersOf(resourceWorker).at(-1)).toBe('result:merge');
  const resourceSaved = await page.evaluate(async () => {
    const state = window.__OPS__!.store.getState();
    return { text: await (await state.fileHandle!.getFile()).text(), checked: state.ifcSource?.renameProof?.checked,
      refusals: state.ui.notifications.filter(n => n.severity === 'error').map(n => n.messageKey) };
  });
  expect(resourceSaved.refusals).toEqual([]);
  expect(resourceSaved.checked).toBe('resources');
  expect(withoutTime(resourceSaved.text), 'het tarief schrijft hetzelfde bestand als de volledige merge').toBe(withoutTime(resourceMerge));
  await page.locator('[data-ops-ribbon-tab="start"]').click();
  const proofChooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await (await proofChooser).setFiles({ name: 'openingsbewijs.ifc', mimeType: 'application/octet-stream', buffer: Buffer.from(resourceSaved.text) });
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().activeDocumentId)).not.toBe(proofFile.document);
  await expect.poll(() => page.evaluate(id => window.__OPS__!.store.getState().tasks.find(t => t.id === id)?.name, proofFile.task)).toBe(proofName);
  await expect.poll(() => page.evaluate(({ parent }) => window.__OPS__!.store.getState().tasks.find(t => t.id === parent)?.childIds[0],
    structureMove)).toBe(structureMove.task);
  await expect.poll(() => page.evaluate(({ predecessor, lagDays, count }) => {
    const { sequences } = window.__OPS__!.store.getState();
    return sequences.length === count && sequences.some(s => s.predecessorId === predecessor && s.lagDays === lagDays);
  }, relationEdit), 'de vertraging staat er na heropenen').toBe(true);
  await expect.poll(() => page.evaluate(({ id, costPerHour, count }) => {
    const { resources } = window.__OPS__!.store.getState();
    return resources.length === count && resources.find(r => r.id === id)?.costPerHour === costPerHour;
  }, resourceEdit), 'het tarief staat er na heropenen').toBe(true);

  const ifcxText = await readFile('tests/fixtures/ifcx/eigen/verbouwing-eengezinswoning-kern.ifcx', 'utf8');
  await page.evaluate(async ({ text }) => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle('plan.ifcx', { create: true });
    const writer = await handle.createWritable();
    await writer.write(text);
    await writer.close();
    await window.__OPS__!.store.getState().openOpenedFile({
      name: 'plan.ifcx', content: '', bytes: new TextEncoder().encode(text), ref: { kind: 'handle', handle },
    });
  }, { text: ifcxText });
  expect(await page.evaluate(() => window.__OPS__!.store.getState().filePath)).toBe('plan.ifcx');
  const ifcxTask = await editFirstLeafDuration();
  await expect(page.locator('[data-ops-save-status]')).toHaveAttribute('data-ops-save-status', 'unsaved');
  const ifcxWorkersBefore = await saveWorkerLog();
  const ifcxAnswersBefore = plainWorkerOf(ifcxWorkersBefore)!.messages.length;
  await watchSaveStatus();
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().isDirty)).toBe(false);
  await expectSavingThenSaved();
  const ifcxWorker = plainWorkerOf(await saveWorkerLog())!;
  expect(ifcxWorker.messages.slice(ifcxAnswersBefore).filter(message => message !== 'seed'), 'IFCX rekende in de opslagworker')
    .toEqual(['result:writer']);
  const ifcxSaved = await page.evaluate(async (id) => {
    const state = window.__OPS__!.store.getState();
    const file = new Uint8Array(await (await state.fileHandle!.getFile()).arrayBuffer());
    const kernPath = '/src/services/ifc/ifcx/index.ts';
    const { readIfcx } = await import(/* @vite-ignore */ kernPath);
    const reread = readIfcx(file) as { tasks: { id: string; time: { scheduleDuration: number } }[] };
    return { file: Array.from(file), header: JSON.parse(new TextDecoder().decode(file)).header.ifcxVersion as string,
      duration: reread.tasks.find(t => t.id === id)!.time.scheduleDuration,
      refusals: state.ui.notifications.filter(n => n.severity === 'error').map(n => n.messageKey) };
  }, ifcxTask.id);
  expect(ifcxSaved.refusals).toEqual([]);
  expect(ifcxSaved.header).toBe('ifcx_alpha');
  expect(ifcxSaved.duration).toBe(ifcxTask.duration + 1);
  expect(Buffer.from(ifcxSaved.file).equals(Buffer.from(ifcxWorker.writerBytes!)), 'het bestand is de bytes van de worker').toBe(true);

});
