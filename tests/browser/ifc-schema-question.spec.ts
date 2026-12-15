// Issue #292, besluit eigenaar 2026-10-13: de app slaat standaard op als IFC4X3_ADD2, maar verandert een
// bestandstype nooit stil. Het eerste expliciete opslaan van een geopend IFC-bestand met een ander
// schema vraagt eerst: naar IFC 4.3 ADD2, of het schema houden.
//
// Echte gebruikersflow: bestanden via de ribbonknop Openen en de bestandskiezer, opslaan met Ctrl+S (in
// de browser zonder bestandstoegang een download), de vraag met echte klikken en Esc, een wijziging via
// Projectinfo met echte invoer. `window.__OPS__` zet alleen de beginstand (één taak in een nieuw project)
// en LEEST de uitkomst; de kop van elk bestand komt uit de echte download.
//
// OPS_IFC_SCHEMA_SHOTS=<map> bewaart schermbeelden van de vraag, licht en donker.
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/ops';

const SHOTS = process.env.OPS_IFC_SCHEMA_SHOTS;
// Een bestand van een oudere app-versie (kop IFC4X3, geen schemamarkering). Met de kop op IFC4 gezet is
// het een IFC4-bestand van een ander pakket: ook geen markering, dus de app moet vragen.
const OLD_OPS_FILE = readFileSync(join(process.cwd(), 'tests/planning/fixtures/ifc-arity-oude-writer.ifc'), 'utf8');
const IFC4_FILE = Buffer.from(OLD_OPS_FILE.replace("FILE_SCHEMA(('IFC4X3'));", "FILE_SCHEMA(('IFC4'));"));

const question = (page: Page) => page.getByRole('dialog', { name: /^(Which IFC schema to save in|In welk IFC-schema opslaan)\?$/ });
const state = (page: Page) => page.evaluate(() => {
  const s = window.__OPS__!.store.getState();
  return {
    filePath: s.filePath,
    ifcSchema: s.project.ifcSchema ?? null,
    unconfirmed: s.project.ifcSchemaUnconfirmed ?? null,
    pending: s.ui.pendingIfcSchemaQuestion,
    isDirty: s.isDirty,
    name: s.project.name,
  };
});

/** Open via de ribbonknop en de bestandskiezer; wacht tot dit bestand het actieve document is. */
async function openFile(page: Page, name: string, buffer: Buffer): Promise<void> {
  const openButton = page.locator('button.ribbon-btn').filter({ hasText: /^(Open|Openen)$/ });
  const chooser = page.waitForEvent('filechooser');
  await openButton.click();
  await (await chooser).setFiles({ name, mimeType: 'application/octet-stream', buffer });
  await expect.poll(() => state(page).then(s => s.filePath)).toBe(name);
}

/** Ctrl+S die een download moet geven; geeft de inhoud terug. Een eventuele vraag beantwoordt `answer`. */
async function saveWithDownload(page: Page, answer?: (page: Page) => Promise<void>): Promise<string> {
  const download = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  if (answer) await answer(page);
  const path = await (await download).path();
  return readFile(path!, 'utf8');
}

const fileSchema = (ifc: string) => /FILE_SCHEMA\(\('([A-Z0-9_]+)'\)\);/.exec(ifc)?.[1] ?? '(geen kop)';
const hasProp = (ifc: string, name: string) => ifc.includes(`IFCPROPERTYSINGLEVALUE('${name}'`);

test('IFC-schema: nieuw project zonder vraag; IFC4 houden, ADD2 kiezen, Esc slaat niets op; heropenen vraagt niet opnieuw',
  async ({ page, ops: _ops }) => {
    test.setTimeout(120_000);
    // Elke download telt: na Esc mag er niets komen.
    let downloads = 0;
    page.on('download', () => { downloads++; });

    // (a) Nieuw project: Ctrl+S zonder vraag, kop IFC4X3_ADD2.
    await page.evaluate(() => {
      const s = window.__OPS__!.store.getState();
      s.setProject({ name: 'Nieuw schemaproject' });
      s.addTask({ name: 'Ruwbouw' });
    });
    const a = await saveWithDownload(page);
    await expect(question(page)).toHaveCount(0);
    expect(fileSchema(a)).toBe('IFC4X3_ADD2');
    expect(hasProp(a, 'IfcSchemaConfirmed')).toBe(true);

    // (b) Een IFC4-bestand: Ctrl+S ⇒ de vraag ⇒ "IFC4 houden" ⇒ kop IFC4.
    await openFile(page, 'model-ifc4.ifc', IFC4_FILE);
    expect((await state(page)).unconfirmed).toBe('IFC4');
    const b = await saveWithDownload(page, async (p) => {
      await expect(question(p)).toBeVisible();
      await expect(question(p)).toHaveAttribute('data-file-schema', 'IFC4');
      // De focus staat op "IFC4 houden": Enter verandert het bestandstype nooit.
      await expect.poll(() => p.evaluate(() => document.activeElement?.getAttribute('data-ops-ifc-schema-choice') ?? null)).toBe('IFC4');
      if (SHOTS) {
        const before = await p.evaluate(() => window.__OPS__!.store.getState().ui.uiTheme);
        for (const theme of ['light', 'dark'] as const) {
          await p.evaluate((t) => window.__OPS__!.store.getState().setUI({ uiTheme: t }), theme);
          // Kleurovergangen van knoppen eerst laten uitlopen.
          await p.waitForTimeout(400);
          await p.screenshot({ path: `${SHOTS}/schemavraag-ifc4-${theme === 'light' ? 'licht' : 'donker'}.png` });
        }
        await p.evaluate((t) => window.__OPS__!.store.getState().setUI({ uiTheme: t }), before);
      }
      await question(p).getByRole('button', { name: /^(Keep IFC4|IFC4 houden)$/ }).click();
    });
    await expect(question(page)).toHaveCount(0);
    expect(fileSchema(b)).toBe('IFC4');
    expect(hasProp(b, 'IfcSchemaConfirmed')).toBe(true);
    expect(await state(page)).toMatchObject({ ifcSchema: 'IFC4', unconfirmed: null, isDirty: false });

    // Heropenen van dat bewaarde bestand en weer opslaan: geen vraag, kop IFC4.
    await openFile(page, 'bewaard-ifc4.ifc', Buffer.from(b));
    expect((await state(page)).unconfirmed).toBeNull();
    const b2 = await saveWithDownload(page);
    await expect(question(page)).toHaveCount(0);
    expect(fileSchema(b2)).toBe('IFC4');

    // (c) Hetzelfde IFC4-bestand, nu met de keuze ADD2 ⇒ kop IFC4X3_ADD2.
    await openFile(page, 'model-ifc4-c.ifc', IFC4_FILE);
    const c = await saveWithDownload(page, async (p) => {
      await expect(question(p)).toBeVisible();
      await question(p).getByRole('button', { name: /^(Save as IFC 4\.3 ADD2|Opslaan als IFC 4\.3 ADD2)$/ }).click();
    });
    expect(fileSchema(c)).toBe('IFC4X3_ADD2');
    expect(await state(page)).toMatchObject({ ifcSchema: 'IFC4X3_ADD2', unconfirmed: null });

    // (d) Esc ⇒ niets opgeslagen; de vraag staat bij het volgende opslaan weer klaar.
    await openFile(page, 'model-ifc4-d.ifc', IFC4_FILE);
    const before = downloads;
    await page.keyboard.press('Control+s');
    await expect(question(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(question(page)).toHaveCount(0);
    // Een download na Esc zou binnen een paar honderd ms komen; wacht ruim en tel.
    await page.waitForTimeout(1_500);
    expect(downloads).toBe(before);
    expect(await state(page)).toMatchObject({ unconfirmed: 'IFC4', pending: null });

    // (e) Automatisch opslaan (crashherstel) vraagt niets en bewaart de open vraag. Een echte wijziging
    // via Projectinfo (naam), dan wachten op de herstelsnapshot in IndexedDB.
    await page.getByRole('button', { name: /^(File|Bestand)$/ }).first().click();
    await page.locator('.backstage-sidebar').getByRole('button', { name: /^(Project settings|Projectinstellingen)$/ }).click();
    await page.locator('[data-ops-project-name]').fill('Herstelproef schemavraag');
    await page.locator('[data-ops-project-info-actions]').getByRole('button', { name: /^(Apply|Toepassen)$/ }).click();
    await expect.poll(() => state(page).then(s => [s.name, s.isDirty])).toEqual(['Herstelproef schemavraag', true]);
    let snapshot: string | null = null;
    await expect.poll(async () => {
      snapshot = await readRecoverySnapshot(page, 'Herstelproef schemavraag');
      return snapshot !== null;
    }, { timeout: 40_000, intervals: [1_000] }).toBe(true);
    await expect(question(page)).toHaveCount(0);
    expect(await state(page)).toMatchObject({ unconfirmed: 'IFC4', pending: null });
    expect(fileSchema(snapshot!)).toBe('IFC4');
    expect(hasProp(snapshot!, 'IfcSchemaUnconfirmed')).toBe(true);
    expect(downloads).toBe(before);
  });

/** De IFC-tekst van de herstelsnapshot met deze projectnaam uit de echte IndexedDB `ops-recovery`, of null. */
function readRecoverySnapshot(page: Page, needle: string): Promise<string | null> {
  return page.evaluate((name) => new Promise<string | null>((resolve) => {
    const request = indexedDB.open('ops-recovery');
    request.onerror = () => resolve(null);
    request.onsuccess = () => {
      const db = request.result;
      if (![...db.objectStoreNames].includes('records')) { db.close(); resolve(null); return; }
      const all = db.transaction('records', 'readonly').objectStore('records').getAll();
      all.onsuccess = () => {
        db.close();
        const records = all.result as Array<{ kind: string; ifc?: string }>;
        resolve(records.find(r => r.kind === 'doc' && typeof r.ifc === 'string' && r.ifc.includes(name))?.ifc ?? null);
      };
      all.onerror = () => { db.close(); resolve(null); };
    };
  }), needle);
}

// Andere beginstand dan de schemavraag: planning zonder de oorspronkelijke modelbytes.
// De fixture mag de herstel-/backupstand zetten; de vraag, toetsen en opslag blijven echte bediening.
test('Ontbrekend gebouwmodel: Opslaan als vraagt bewust doorgaan, Annuleren heeft de beginfocus',
  async ({ page, ops: _ops }) => {
    const model = readFileSync(join(process.cwd(), 'tests/fixtures/ifc-foreign/eigen-plus-model.ifc'), 'utf8');
    let downloads = 0;
    page.on('download', () => { downloads++; });
    for (const entry of ['herstel', 'backup'] as const) {
      await page.evaluate(async ({ model, entry }) => {
        const store = window.__OPS__!.store;
        store.getState().setUI({ featureFlags: { ifcForeignContent: true } });
        await store.getState().openOpenedFile({ name: 'met-gebouwmodel.ifc', content: '', bytes: new TextEncoder().encode(model), ref: null });
        store.getState().addTask({ name: 'Planning zonder gevonden gebouwmodel' });
        const inputPath = '/src/state/ifcSaveInput.ts';
        const writerPath = '/src/services/ifc/ifcWriter.ts';
        const markPath = '/src/services/ifc/foreign/foreignSourceMark.ts';
        const { buildWriteIFCInput } = await import(/* @vite-ignore */ inputPath);
        const { writeIFC } = await import(/* @vite-ignore */ writerPath);
        const { foreignSourceBackupRecord, foreignSourceTargetOf } = await import(/* @vite-ignore */ markPath);
        const state = store.getState();
        const text = writeIFC({ ...buildWriteIFCInput(state, 'planOnly'), recoveryForeignSource: foreignSourceBackupRecord(state.foreignSourceMark) });
        if (entry === 'backup') await state.openOpenedFile({ name: 'backup.ifc', content: '', bytes: new TextEncoder().encode(text), ref: null });
        else {
          const recoveryPath = '/src/state/readRecoveryDocument.ts';
          const { readRecoveryDocument } = await import(/* @vite-ignore */ recoveryPath);
          const restored = await readRecoveryDocument({ id: 'hersteld', filePath: null, isDirty: true, datesAsRecorded: false,
            ifc: text, foreignSource: foreignSourceTargetOf(state.foreignSourceMark) }, new Map(), true);
          state.restoreDocuments([restored], 'hersteld');
        }
      }, { model, entry });
      const dialog = page.locator('[data-ops-plan-only-question="missingSourceSaveAs"]');
      const before = downloads;
      await page.keyboard.press('Control+s');
      await expect(dialog).toHaveCount(0);
      for (const cancel of ['Enter', 'Escape', 'klik'] as const) {
        await page.keyboard.press('Control+Shift+s');
        await expect(dialog).toBeVisible();
        await expect(dialog).toHaveAccessibleName(/^(Save only the schedule|Alleen de planning opslaan)\?$/);
        await expect(dialog.getByRole('button', { name: /^(Cancel|Annuleren)$/ })).toBeFocused();
        // Terwijl de vraag wacht blijven globale opslag- en documentacties stil.
        await page.keyboard.press('Control+s');
        await expect(dialog).toBeVisible();
        if (cancel === 'klik') await dialog.getByRole('button', { name: /^(Cancel|Annuleren)$/ }).click();
        else await page.keyboard.press(cancel);
        await expect(dialog).toHaveCount(0);
        expect(downloads).toBe(before);
        expect(await page.evaluate(() => window.__OPS__!.store.getState().foreignSourceMark?.sourceMissing)).toBe(true);
      }
      await page.keyboard.press('Control+Shift+s');
      await expect(dialog).toBeVisible();
      const download = page.waitForEvent('download');
      const proceed = dialog.getByRole('button', { name: /^(Continue|Doorgaan)$/ });
      if (entry === 'herstel') await proceed.click();
      else {
        // Toetsenbord: vanaf Annuleren via de sluitknop naar Doorgaan (de focus blijft in de dialoog), dan Enter.
        await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
        await expect(proceed).toBeFocused();
        await page.keyboard.press('Enter');
      }
      const text = await readFile((await (await download).path())!, 'utf8');
      await expect(dialog).toHaveCount(0);
      expect(text).toContain('Planning zonder gevonden gebouwmodel');
      expect(text).not.toContain('IFCWALL(');
      expect(text).not.toContain('OPS_RecoveryForeignSource');
      expect(await page.evaluate(() => window.__OPS__!.store.getState().foreignSourceMark?.sourceMissing)).toBe(false);
    }
  });

test('Vreemd deel: de schema-keuze in Projectinstellingen staat uit en toont de bronkop; opslaan zonder schemavraag houdt IFC4', async ({ page, ops: _ops }) => {
  test.setTimeout(120_000);
  const model = readFileSync(join(process.cwd(), 'tests/fixtures/ifc-foreign/model-ifc4.ifc'), 'utf8');
  await page.evaluate(async (text) => {
    const store = window.__OPS__!.store;
    store.getState().setUI({ featureFlags: { ifcForeignContent: true }, foreignChangesQuestion: false });
    await store.getState().openOpenedFile({ name: 'model-ifc4.ifc', content: '', bytes: new TextEncoder().encode(text), ref: null });
  }, model);
  await expect.poll(() => state(page).then(s => s.filePath)).toBe('model-ifc4.ifc');
  const schemaVelden = () => page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    return [s.project.ifcSchema ?? null, s.project.ifcSchemaUnconfirmed ?? null, s.ifcSource?.schemaName ?? null];
  });
  const voor = await schemaVelden();
  expect(voor[2]).toBe('IFC4');

  await page.getByRole('button', { name: /^(File|Bestand)$/ }).first().click();
  await page.locator('.backstage-sidebar').getByRole('button', { name: /^(Project settings|Projectinstellingen)$/ }).click();
  const schemaVeld = page.locator('[data-ops-project-ifc-schema]');
  await expect(schemaVeld).toBeVisible();
  const kiezer = schemaVeld.getByRole('button', { name: /^(IFC schema when saving|IFC-schema bij opslaan)$/ });
  await expect(kiezer).toBeDisabled();
  await expect(kiezer).toHaveText(/^IFC4$/);
  await expect(schemaVeld).toContainText(/(gegevens van een ander programma|data from another application)/);

  await page.locator('[data-ops-project-name]').fill('Vergrendeld schema');
  await page.locator('[data-ops-project-info-actions]').getByRole('button', { name: /^(Apply|Toepassen)$/ }).click();
  await expect.poll(() => state(page).then(s => s.name)).toBe('Vergrendeld schema');
  expect((await schemaVelden()).slice(0, 2)).toEqual(voor.slice(0, 2));

  const download = page.waitForEvent('download', { timeout: 20_000 }).catch(() => null);
  await page.keyboard.press('Control+s');
  const dl = await download;
  await expect(question(page)).toHaveCount(0);
  expect((await schemaVelden()).slice(0, 2)).toEqual(voor.slice(0, 2));
  expect(dl, 'Ctrl+S schrijft het bestand met het vreemde deel').not.toBeNull();
  expect(fileSchema(await readFile((await dl!.path())!, 'utf8'))).toBe('IFC4');
});

test('Herstelde planning met gebouwmodel: Ctrl+S na een bewerking weigert, Planning apart opslaan schrijft alleen de planning', async ({ page, ops: _ops }) => {
  test.setTimeout(120_000);
  const bonsai = readFileSync(join(process.cwd(), 'tests/fixtures/ifc-foreign/bonsai-4d.ifc'), 'utf8');
  const nest = "#90000=IFCRELNESTS('1Vd9NNHB1rB0zUxVyY8Ylm',#168,$,$,#131,(#104));";
  const source = Buffer.from(bonsai.replace('DATA;\n', `DATA;\n${nest}\n`));
  await page.evaluate(() => window.__OPS__!.store.getState().setUI({ featureFlags: { ifcForeignContent: true }, foreignChangesQuestion: false }));
  await openFile(page, 'herstelde-planning.ifc', source);
  const tree = () => page.evaluate(() => {
    const tasks = window.__OPS__!.store.getState().tasks;
    return tasks.map(task => [task.name, tasks.find(parent => parent.id === task.parentId)?.name ?? null]);
  });
  const opened = await tree();
  expect(opened).toContainEqual(['Wand A bouwen', 'Ruwbouw']);
  expect(await page.evaluate(() => window.__OPS__!.store.getState().ui.notifications.map(n => n.messageKey)))
    .toContain('notifications.ifcPlanningRepaired');
  const sha256 = await page.evaluate(() => window.__OPS__!.store.getState().ifcSource!.sha256);

  const wall = await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    const task = s.tasks.find(t => t.name === 'Wand B bouwen')!;
    s.selectTask(task.id);
    s.setUI({ showPropertiesPanel: true, rightPanelCollapsed: false });
    return { id: task.id, duration: task.time.scheduleDuration };
  });
  const duration = page.locator('[data-ops-task-duration] [data-ops-duration-value]').first();
  await expect(duration).toBeVisible();
  await duration.fill(String(wall.duration + 1));
  await duration.press('Enter');
  await expect.poll(() => page.evaluate(id => window.__OPS__!.store.getState().tasks.find(t => t.id === id)!.time.scheduleDuration, wall.id))
    .toBe(wall.duration + 1);

  let downloads = 0;
  const count = () => { downloads++; };
  page.on('download', count);
  await page.keyboard.press('Control+s');
  const action = page.getByRole('button', { name: /^(Save planning separately|Planning apart opslaan)$/ });
  await expect(action).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-ops-notification-action="savePlanningSeparately"]')).toHaveCount(1);
  const refusal = await page.evaluate(() => window.__OPS__!.store.getState().ui.notifications
    .find(n => n.messageKey === 'notifications.ifcRepairedMergeRefused')?.params);
  expect(refusal).toEqual({ records: '#106, #90000' });
  expect(downloads).toBe(0);

  await action.click();
  const question = page.locator('[data-ops-plan-only-question="export"]');
  await expect(question).toBeVisible();
  await expect(question.getByRole('button', { name: /^(Cancel|Annuleren)$/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  expect(downloads).toBe(0);
  await expect(action).toHaveCount(0);

  await page.keyboard.press('Control+s');
  await expect(action).toBeVisible({ timeout: 30_000 });
  const separate = page.waitForEvent('download');
  await action.click();
  await question.getByRole('button', { name: /^(Export|Exporteren)$/ }).click();
  const planning = await readFile((await (await separate).path())!, 'utf8');
  page.off('download', count);
  expect(planning).toContain('IFCTASK(');
  expect(planning).not.toContain('IFCWALL(');
  expect(await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    return { sha256: s.ifcSource!.sha256, dirty: s.isDirty, path: s.filePath };
  })).toEqual({ sha256, dirty: true, path: 'herstelde-planning.ifc' });

  const repairNotices = () => page.evaluate(() => window.__OPS__!.store.getState().ui.notifications
    .filter(n => n.messageKey === 'notifications.ifcPlanningRepaired').length);
  const noticesBefore = await repairNotices();
  await openFile(page, 'herstelde-planning-apart.ifc', Buffer.from(planning));
  expect(await tree()).toEqual(opened);
  expect(await repairNotices()).toBe(noticesBefore);
  expect(await page.evaluate(() => window.__OPS__!.store.getState().ifcSource?.buildingModel ?? false)).toBe(false);

  const documents = await page.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    return { separate: s.activeDocumentId, repaired: s.documents.find(d => d.id !== s.activeDocumentId)!.id };
  });
  const activeDocument = () => page.evaluate(() => window.__OPS__!.store.getState().activeDocumentId);
  await page.locator(`[data-testid="document-tab"][data-ops-tab="${documents.repaired}"]`).click();
  await expect.poll(activeDocument).toBe(documents.repaired);
  await page.evaluate(() => {
    const native = Worker.prototype.postMessage;
    const held: (() => void)[] = [];
    const hold = window as unknown as { __heldWorkerPosts: (() => void)[]; __releaseWorkerPosts: () => void };
    hold.__heldWorkerPosts = held;
    Worker.prototype.postMessage = function (this: Worker, ...args: Parameters<Worker['postMessage']>) {
      held.push(() => native.apply(this, args as [unknown, StructuredSerializeOptions]));
    } as Worker['postMessage'];
    hold.__releaseWorkerPosts = () => {
      Worker.prototype.postMessage = native;
      for (const post of held.splice(0)) post();
    };
  });
  downloads = 0;
  page.on('download', count);
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __heldWorkerPosts: unknown[] }).__heldWorkerPosts.length))
    .toBeGreaterThan(0);
  await page.locator(`[data-testid="document-tab"][data-ops-tab="${documents.separate}"]`).click();
  await expect.poll(activeDocument).toBe(documents.separate);
  await page.evaluate(() => (window as unknown as { __releaseWorkerPosts: () => void }).__releaseWorkerPosts());
  await expect.poll(() => page.evaluate(() => {
    const refused = window.__OPS__!.store.getState().ui.notifications.find(n => n.messageKey === 'notifications.ifcRepairedMergeRefused');
    return refused?.action?.kind === 'savePlanningSeparately' ? refused.action.documentId : null;
  }), { timeout: 30_000 }).toBe(documents.repaired);
  await expect(page.locator('[data-ops-notification-action="savePlanningSeparately"]')).toHaveCount(0);
  page.off('download', count);
  expect(downloads).toBe(0);
});
