import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { expect, test, waitForOps } from './fixtures/ops';

const TASK_HEADER = [
  'task_id', 'proj_id', 'clndr_id', 'task_code', 'task_name', 'task_type', 'duration_type',
  'status_code', 'target_drtn_hr_cnt', 'remain_drtn_hr_cnt', 'target_start_date', 'target_end_date',
].join('\t');

const XER_TWO_PROJECTS = [
  'ERMHDR\t23.12\t2026-01-01\t\t\t\t\t\tEUR',
  '%T\tCALENDAR',
  '%F\tclndr_id\tclndr_name\tclndr_type\tday_hr_cnt\tweek_hr_cnt\tclndr_data',
  '%R\tC1\tStandaard 8u\tCA_Base\t8\t40\t',
  '%T\tPROJECT',
  '%F\tproj_id\tproj_short_name\tclndr_id\tlast_recalc_date\tplan_start_date',
  '%R\tP1\tHerstelAlfa\tC1\t2026-01-01\t2026-01-05',
  '%R\tP2\tHerstelBeta\tC1\t2026-01-01\t2026-01-05',
  '%T\tTASK',
  `%F\t${TASK_HEADER}`,
  '%R\tT1\tP1\tC1\tA1\tFundering\tTT_Task\tDT_FixedDUR\tTK_NotStart\t40\t40\t2026-01-05\t2026-01-09',
  '%R\tT2\tP2\tC1\tB1\tGevel\tTT_Task\tDT_FixedDUR\tTK_NotStart\t16\t16\t2026-01-05\t2026-01-06',
  '%E',
].join('\n');

const RENAMED = 'Fundering hersteld';

function taskCell(page: Page, taskId: string, columnId: string): Locator {
  return page.locator(
    `[data-task-grid-surface-id="full-task-grid"] [data-grid-data-row="true"][data-grid-row-key="${taskId}"]`
      + ` [data-grid-data-cell="true"][data-grid-column-id="${columnId}"]`,
  );
}

interface RecoveryDbView {
  version: number;
  stores: string[];
  blobs: number;
  manifestRefs: (string | null)[];
  snapshotHasName: boolean;
}

function readRecoveryDb(page: Page, needle: string): Promise<RecoveryDbView> {
  return page.evaluate((name) => new Promise<RecoveryDbView>((resolve) => {
    const empty: RecoveryDbView = { version: 0, stores: [], blobs: 0, manifestRefs: [], snapshotHasName: false };
    const request = indexedDB.open('ops-recovery');
    request.onerror = () => resolve(empty);
    request.onsuccess = () => {
      const db = request.result;
      const stores = [...db.objectStoreNames];
      if (!stores.includes('records')) { db.close(); resolve({ ...empty, version: db.version, stores }); return; }
      const names = stores.includes('xer-archives') ? ['records', 'xer-archives'] : ['records'];
      const tx = db.transaction(names, 'readonly');
      const all = tx.objectStore('records').getAll();
      all.onsuccess = () => {
        const records = all.result as Array<{ kind: string; ifc?: string; documents?: Array<{ xerArchive?: string }> }>;
        const manifestRefs = records.filter(r => r.kind === 'manifest')
          .flatMap(r => (r.documents ?? []).map(d => d.xerArchive ?? null));
        const snapshotHasName = records.some(r => r.kind === 'doc' && typeof r.ifc === 'string' && r.ifc.includes(name));
        if (!stores.includes('xer-archives')) {
          db.close();
          resolve({ version: db.version, stores, blobs: 0, manifestRefs, snapshotHasName });
          return;
        }
        const count = tx.objectStore('xer-archives').count();
        count.onsuccess = () => {
          db.close();
          resolve({ version: db.version, stores, blobs: count.result, manifestRefs, snapshotHasName });
        };
      };
      all.onerror = () => { db.close(); resolve(empty); };
    };
  }), needle);
}

function openDocuments(page: Page) {
  return page.evaluate(() => window.__OPS__!.store.getState().getOpenDocumentPayloads().map(({ payload }) => ({
    project: payload.project.name,
    tasks: payload.tasks.map(t => t.name),
    archiveSha: payload.xerSourceArchive?.sha256 ?? null,
    sourceProjectId: payload.xerSourceProjectId ?? null,
    archiveIssue: payload.xerArchiveIssue?.code ?? null,
  })));
}

async function acceptRecovery(page: Page): Promise<void> {
  const dialog = page.locator('[data-ops-recovery-dialog]');
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await dialog.getByRole('button', { name: /^(Restore|Herstellen)$/ }).click();
  await expect(dialog).toHaveCount(0);
}

function flushRecovery(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    const path = '/src/services/recovery/recoveryFlush.ts';
    const { flushRecoveryNow } = await import(/* @vite-ignore */ path) as typeof import('@/services/recovery/recoveryFlush');
    return flushRecoveryNow().then(() => null, (err: Error) => err.message);
  });
}

test('crashherstel: een XER met twee projecten komt terug mét archief, uit één gedeelde blob', async ({ page, ops }) => {
  test.setTimeout(90_000);
  ops.acceptError(/Auto-save failed:.*Test manifest commit refused/);
  const workers: string[] = [];
  page.on('worker', worker => workers.push(worker.url()));
  await page.evaluate(() => {
    const requests: Array<{ inputKeys: string[]; archiveKeys: string[] }> = [];
    Object.assign(window, { __recoveryWorkerRequests: requests });
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (value: unknown, ...rest: unknown[]) {
      const message = value as { snapshot?: { input: object; archive?: object } };
      if (message?.snapshot) requests.push({
        inputKeys: Object.keys(message.snapshot.input), archiveKeys: Object.keys(message.snapshot.archive ?? {}),
      });
      Reflect.apply(post, this, [value, ...rest]);
    };
  });
  const openButton = page.locator('button.ribbon-btn').filter({ hasText: /^(Open|Openen)$/ });
  await expect(openButton).toHaveCount(1);
  const chooserPromise = page.waitForEvent('filechooser');
  await openButton.click();
  const chooser = await chooserPromise;
  await chooser.setFiles({ name: 'herstel-twee.xer', mimeType: 'application/octet-stream', buffer: Buffer.from(XER_TWO_PROJECTS) });
  await expect.poll(() => openDocuments(page).then(docs => docs.length)).toBe(2);
  const opened = await openDocuments(page);
  expect(opened.every(doc => doc.archiveSha !== null)).toBe(true);
  expect(new Set(opened.map(doc => doc.archiveSha)).size).toBe(1);

  await page.getByRole('button', { name: /^(Table|Tabel)$/ }).click();
  await expect(page.locator('[data-task-grid-surface-id="full-task-grid"] [role="grid"]')).toBeVisible();
  const taskId = await page.evaluate(() => window.__OPS__!.store.getState().tasks[0]!.id);
  const cell = taskCell(page, taskId, 'task.name');
  await cell.click();
  await expect(cell).toBeFocused();
  await page.keyboard.press('Enter');
  const input = cell.locator('input');
  await expect(input).toBeFocused();
  await input.fill(RENAMED);
  await page.keyboard.press('Enter');
  await expect(cell).toHaveText(RENAMED);

  await expect.poll(() => readRecoveryDb(page, RENAMED), { timeout: 30_000, intervals: [500] }).toMatchObject({
    version: 3, blobs: 1, snapshotHasName: true,
  });
  expect(workers.some(url => url.includes('recoverySnapshot.worker'))).toBe(true);
  const requests = await page.evaluate(() => (window as unknown as {
    __recoveryWorkerRequests: Array<{ inputKeys: string[]; archiveKeys: string[] }>;
  }).__recoveryWorkerRequests);
  expect(requests.length).toBeGreaterThan(0);
  for (const request of requests) {
    expect(request.archiveKeys.sort()).toEqual(['byteLength', 'format', 'selectorValid', 'sha256']);
    expect(request.inputKeys).not.toContain('xerSourceArchive');
    expect(request.inputKeys).not.toContain('xer');
    expect(request.inputKeys).not.toContain('fileHandle');
    expect(request.inputKeys).not.toContain('siteFileId');
  }
  const db = await readRecoveryDb(page, RENAMED);
  expect(db.stores.sort()).toEqual(['records', 'xer-archives']);
  expect(db.manifestRefs).toHaveLength(2);
  expect(new Set(db.manifestRefs)).toEqual(new Set([opened[0]!.archiveSha]));

  await page.evaluate(() => localStorage.setItem('ops-welcomeSeen', 'true'));
  page.on('dialog', d => { void d.accept(); });
  const dialog = page.locator('[data-ops-recovery-dialog]');
  await page.reload();
  await waitForOps(page);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('ops-recovery-session:held'))).not.toBeNull();

  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: { kind?: string }, key?: IDBValidKey) {
      if (this.transaction.db.name === 'ops-recovery' && value.kind === 'manifest'
        && sessionStorage.getItem('test-deny-recovery-commit') === 'yes') {
        throw new Error('Test manifest commit refused');
      }
      return put.call(this, value, key);
    };
  });
  await page.evaluate(() => sessionStorage.setItem('test-deny-recovery-commit', 'yes'));
  await page.reload();
  await waitForOps(page);
  await acceptRecovery(page);
  expect(await flushRecovery(page)).toBe('Test manifest commit refused');
  expect.soft(await readRecoveryDb(page, RENAMED)).toEqual(db);

  await page.reload();
  await waitForOps(page);
  await acceptRecovery(page);

  await expect.poll(() => openDocuments(page).then(docs => docs.length)).toBe(2);
  const restored = await openDocuments(page);
  expect(restored.map(doc => doc.archiveSha)).toEqual([opened[0]!.archiveSha, opened[0]!.archiveSha]);
  expect(restored.map(doc => doc.archiveIssue)).toEqual([null, null]);
  expect(restored.map(doc => doc.sourceProjectId).sort()).toEqual(['P1', 'P2']);
  expect(restored.flatMap(doc => doc.tasks)).toContain(RENAMED);
  await page.evaluate(() => sessionStorage.removeItem('test-deny-recovery-commit'));
  expect(await flushRecovery(page)).toBeNull();
  expect(await readRecoveryDb(page, RENAMED)).toEqual(db);
  expect(await page.evaluate(() => sessionStorage.getItem('ops-recovery-session:held'))).toBeNull();
});

test('desktopherstel: tweede herstart bij commitfout en opnieuw verwerpen bij wisfout', async ({ page, ops }) => {
  test.setTimeout(90_000);
  ops.acceptError(/Auto-save failed:.*Test manifest commit refused/);
  ops.acceptError(/Recovery: verwerpen mislukt:.*Test manifest deletion refused/);
  await page.route('**/src/utils/platform.ts*', route => route.fulfill({
    contentType: 'application/javascript', body: 'export const isTauri = () => false;',
  }));
  await page.route('**/src/services/recovery/recoveryStore.ts*', async route => {
    const response = await route.fetch();
    const body = await response.text();
    const desktopStore = body.replace(/import\s*\{\s*isTauri\s*\}\s*from\s*["'][^"']+["'];?/, 'const isTauri = () => true;');
    expect(desktopStore).not.toBe(body);
    await route.fulfill({ response, body: desktopStore });
  });

  await page.addInitScript(() => {
    const prefix = 'test-desktop-file:';
    const get = (path: string) => sessionStorage.getItem(prefix + path);
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {
      invoke: async (cmd: string, args: { path: string; paths: string[]; oldPath: string; newPath: string } & Uint8Array,
        options?: { headers?: { path?: string } }) => {
        switch (cmd) {
          case 'plugin:path|resolve_directory': return '/appdata';
          case 'plugin:path|join': return args.paths.join('/');
          case 'plugin:fs|mkdir': return null;
          case 'plugin:fs|exists': return get(args.path) !== null;
          case 'plugin:fs|read_dir': return Object.keys(sessionStorage).filter(key => key.startsWith(prefix + '/appdata/'))
            .map(key => ({ name: key.slice((prefix + '/appdata/').length) }));
          case 'plugin:fs|read_text_file': return new TextEncoder().encode(get(args.path) ?? '');
          case 'plugin:fs|stat': return { mtime: 0, atime: null, birthtime: null };
          case 'plugin:fs|write_text_file':
            sessionStorage.setItem(prefix + decodeURIComponent(options!.headers!.path!), new TextDecoder().decode(args));
            return null;
          case 'plugin:fs|rename': {
            if (args.newPath.endsWith('.documents.json') && sessionStorage.getItem('test-deny-desktop-commit') === 'yes') {
              throw new Error('Test manifest commit refused');
            }
            const text = get(args.oldPath);
            if (text === null) throw new Error('Expected temporary file');
            sessionStorage.setItem(prefix + args.newPath, text);
            sessionStorage.removeItem(prefix + args.oldPath);
            return null;
          }
          case 'plugin:fs|remove':
            if (args.path.endsWith('.documents.json') && sessionStorage.getItem('test-deny-desktop-discard') === 'yes') {
              throw new Error('Test manifest deletion refused');
            }
            sessionStorage.removeItem(prefix + args.path);
            return null;
          default: throw new Error(`Unexpected desktop recovery command: ${cmd}`);
        }
      },
    } });
  });
  await page.goto('/icon.png');
  const keys = await page.evaluate(async (ifc) => {
    const viteEnv = '/@vite/env';
    await import(/* @vite-ignore */ viteEnv);
    const path = '/src/services/recovery/recoveryPaths.ts';
    const { ownRecoveryNames: names } = await import(/* @vite-ignore */ path) as typeof import('@/services/recovery/recoveryPaths');
    const id = 'unsaved-plan';
    const filename = names.generationIfcName(id, 'previous-start');
    const manifest = 'test-desktop-file:/appdata/' + names.manifest;
    const snapshot = 'test-desktop-file:/appdata/' + filename;
    sessionStorage.setItem(manifest, JSON.stringify({ version: 5, activeDocumentId: id, ownerId: 'previous-start',
      documents: [{ id, ifc: filename, filePath: null, isDirty: true }] }));
    sessionStorage.setItem(snapshot, ifc);
    sessionStorage.setItem('test-deny-desktop-commit', 'yes');
    return { manifest, snapshot };
  }, readFileSync('public/examples/10-villa-wassenaar.ifc', 'utf8'));
  const durable = () => page.evaluate(({ manifest, snapshot }) =>
    [sessionStorage.getItem(manifest), sessionStorage.getItem(snapshot)], keys);
  const before = await durable();
  page.on('dialog', d => { void d.accept(); });
  await page.goto('/');
  await waitForOps(page);
  await acceptRecovery(page);
  expect(await flushRecovery(page)).toBe('Test manifest commit refused');
  expect.soft(await durable()).toEqual(before);
  const recovered = await openDocuments(page);
  expect(recovered[0]!.tasks.length).toBeGreaterThan(0);

  await page.reload();
  await waitForOps(page);
  await acceptRecovery(page);
  expect(await openDocuments(page)).toEqual(recovered);
  await page.evaluate(() => sessionStorage.removeItem('test-deny-desktop-commit'));
  expect(await flushRecovery(page)).toBeNull();
  const [replacement, oldSnapshot] = await durable();
  expect(replacement).not.toBeNull();
  expect(replacement).not.toBe(before[0]);
  expect(oldSnapshot).toBeNull();

  await page.reload();
  await waitForOps(page);
  const dialog = page.locator('[data-ops-recovery-dialog]');
  await expect(dialog).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem('test-deny-desktop-discard', 'yes'));
  const discard = dialog.getByRole('button', { name: /^(Don't restore|Niet herstellen)$/ });
  await discard.click();
  await expect(dialog.getByRole('alert')).toContainText('Test manifest deletion refused');
  expect((await durable())[0]).toBe(replacement);
  await page.evaluate(() => sessionStorage.removeItem('test-deny-desktop-discard'));
  await discard.click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith('test-desktop-file:')))).toEqual([]);
});

test('crashherstel: oude v1-snapshot herstelt en I/O- of parsefoutkopie blijft bewaard na nieuwe auto-save', async ({ page, ops }) => {
  test.setTimeout(150_000);
  await page.addInitScript(() => { Object.defineProperty(window, 'Worker', { value: undefined, configurable: true }); });
  await page.goto('/icon.png');
  await page.route('**/src/services/recovery/recoveryStore.ts*', async route => {
    const response = await route.fetch();
    const body = await response.text();
    await route.fulfill({ response, body: body + `
      const realLoadRecoveryForIoTest = loadRecovery;
      loadRecovery = async () => {
        const loaded = await realLoadRecoveryForIoTest();
        if (sessionStorage.getItem('ops-recovery-session') !== 'oude-sessie-v1-io') return loaded;
        const unreadable = loaded.docs.find(doc => doc.id === 'doc-corrupt');
        if (!unreadable) throw new Error('I/O fixture mist doc-corrupt');
        window.__recoveryIoFailureInjected = true;
        return { ...loaded, docs: loaded.docs.filter(doc => doc.id !== unreadable.id),
          readFailures: [...(loaded.readFailures ?? []), { id: unreadable.id, detail: 'Test snapshot read failed' }] };
      };
    ` });
  });

  const seedOldSession = (sessionId: string, temporaryReadFailure: boolean) => page.evaluate(async ({ xer, sid, temporaryReadFailure }) => {
    const readerPath = '/src/services/xer/xerReader.ts';
    const writerPath = '/src/services/ifc/ifcWriter.ts';
    const { readXER } = (await import(/* @vite-ignore */ readerPath)) as { readXER: (bytes: Uint8Array) => unknown };
    const { writeIFC } = (await import(/* @vite-ignore */ writerPath)) as { writeIFC: (input: unknown) => string };
    const opened = readXER(new TextEncoder().encode(xer)) as { results?: unknown[] };
    const first = opened.results ? opened.results[0] : opened;
    const ifc = writeIFC(first);
    const secondProject = opened.results?.[1];
    if (temporaryReadFailure && !secondProject) throw new Error('fixture: tweede XER-project ontbreekt');
    const second = temporaryReadFailure ? writeIFC(secondProject) : 'BROKEN_RECOVERY_FIXTURE';
    if (!ifc.includes('ByteChunk000000')) throw new Error('fixture: de oude snapshot moet het archief ingebed dragen');
    await new Promise<void>((resolve, reject) => {
      const del = indexedDB.deleteDatabase('ops-recovery');
      del.onsuccess = () => resolve();
      del.onerror = () => reject(del.error);
    });
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('ops-recovery', 1);
      request.onupgradeneeded = () => { request.result.createObjectStore('records', { keyPath: 'id' }); };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('records', 'readwrite');
        const store = tx.objectStore('records');
        const addedAt = temporaryReadFailure ? Date.now() - 8 * 24 * 60 * 60 * 1000 : Date.now();
        store.put({ id: `${sid}::doc::doc-oud`, kind: 'doc', sessionId: sid, docId: 'doc-oud', ifc, addedAt });
        store.put({ id: `${sid}::doc::doc-corrupt`, kind: 'doc', sessionId: sid, docId: 'doc-corrupt', ifc: second, addedAt });
        store.put({
          id: `${sid}::manifest`, kind: 'manifest', sessionId: sid, version: 4, activeDocumentId: 'doc-oud',
          documents: [
            { id: 'doc-oud', ifc: `${sid}::doc::doc-oud`, filePath: null, isDirty: true, datesAsRecorded: false },
            { id: 'doc-corrupt', ifc: `${sid}::doc::doc-corrupt`, filePath: null, isDirty: true, datesAsRecorded: false },
          ],
          addedAt,
        });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
    });
    sessionStorage.setItem('ops-recovery-session', sid);
    sessionStorage.removeItem('ops-recovery-session:held');
    localStorage.setItem('ops-welcomeSeen', 'true');
  }, { xer: XER_TWO_PROJECTS, sid: sessionId, temporaryReadFailure });

  ops.acceptError('Failed to read recovery document: doc-corrupt');
  for (const variant of ['parse', 'io'] as const) {
  const sessionId = variant === 'io' ? 'oude-sessie-v1-io' : 'oude-sessie-v1';
  if (variant === 'io') await page.goto('/icon.png');
  await seedOldSession(sessionId, variant === 'io');

  await page.goto('/');
  await waitForOps(page);
  await acceptRecovery(page);
  expect(await page.evaluate(() => (window as unknown as { __recoveryIoFailureInjected?: boolean }).__recoveryIoFailureInjected ?? false))
    .toBe(variant === 'io');
  await expect.poll(() => openDocuments(page).then(docs => docs.length)).toBe(1);
  const [restored] = await openDocuments(page);
  expect(restored!.project).toContain('HerstelAlfa');
  expect(restored!.archiveSha).toMatch(/^[0-9a-f]{64}$/);
  expect(restored!.archiveIssue).toBeNull();
  expect(restored!.sourceProjectId).toBe('P1');
  const db = await readRecoveryDb(page, 'Fundering');
  expect(db.version).toBe(3);
  expect(db.stores.sort()).toEqual(['records', 'xer-archives']);

  const edited = 'Herstel na gedeeltelijk herstel';
  await page.getByRole('button', { name: /^(Table|Tabel)$/ }).click();
  const taskId = await page.evaluate(() => window.__OPS__!.store.getState().tasks[0]!.id);
  const cell = taskCell(page, taskId, 'task.name');
  await cell.click();
  await page.keyboard.press('Enter');
  await cell.locator('input').fill(edited);
  await page.keyboard.press('Enter');
  await expect.poll(() => readRecoveryDb(page, edited), { timeout: 30_000, intervals: [500] })
    .toMatchObject({ snapshotHasName: true });
  const unavailable = variant === 'io' ? 'HerstelBeta' : 'BROKEN_RECOVERY_FIXTURE';
  expect((await readRecoveryDb(page, unavailable)).snapshotHasName).toBe(true);
  if (variant === 'io') {
    await page.reload();
    await waitForOps(page);
    const dialog = page.locator('[data-ops-recovery-dialog]');
    await expect(dialog.getByText('HerstelBeta', { exact: false })).toBeVisible();
    await acceptRecovery(page);
    const recovered = await openDocuments(page);
    expect(recovered).toHaveLength(2);
    expect(recovered).toEqual(expect.arrayContaining([
      expect.objectContaining({ project: expect.stringContaining('HerstelAlfa'), tasks: [edited] }),
      expect.objectContaining({ project: expect.stringContaining('HerstelBeta'), tasks: ['Gevel'] }),
    ]));
  }
  }

  const READER_MODULE = '**/src/state/readRecoveryDocument.ts*';
  ops.acceptError(/Herstellezer niet geladen/);
  ops.acceptError(/Failed to fetch dynamically imported module/);
  ops.acceptError(/Failed to load resource/);
  await page.goto('/icon.png');
  await seedOldSession('lezer-niet-geladen', false);
  await page.route(READER_MODULE, route => route.abort());
  await page.goto('/');
  await waitForOps(page);
  const recoveryDialog = page.locator('[data-ops-recovery-dialog]');
  await expect(page.locator('.ops-toast', { hasText: /laad dit tabblad opnieuw om ze terug te zien|reload this tab to see them again/ })).toBeVisible({ timeout: 15_000 });
  await expect(recoveryDialog).toHaveCount(0);
  const afterFailure = 'Werk na een mislukte herstellezer';
  await page.evaluate((name) => { window.__OPS__!.store.getState().addTask({ name }); }, afterFailure);
  await expect.poll(() => readRecoveryDb(page, afterFailure), { timeout: 30_000, intervals: [500] })
    .toMatchObject({ snapshotHasName: true });
  expect((await readRecoveryDb(page, 'HerstelAlfa')).snapshotHasName, 'de oude kopie staat er nog').toBe(true);
  await page.unroute(READER_MODULE);
  await page.reload();
  await waitForOps(page);
  await expect(recoveryDialog.getByText('HerstelAlfa', { exact: false })).toBeVisible({ timeout: 15_000 });
  await acceptRecovery(page);
  expect((await openDocuments(page)).map(doc => doc.project).join(' ')).toContain('HerstelAlfa');

  for (const locale of ['nl', 'en']) {
    await page.goto('/icon.png');
    await page.evaluate(async ({ sid, locale }) => {
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('ops-recovery');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(['records', 'xer-archives'], 'readwrite');
          const records = tx.objectStore('records');
          records.clear();
          tx.objectStore('xer-archives').clear();
          records.put({ id: sid + '::doc::doc-corrupt', kind: 'doc', sessionId: sid,
            docId: 'doc-corrupt', ifc: 'BROKEN_RECOVERY_FIXTURE', addedAt: Date.now() });
          records.put({ id: sid + '::manifest', kind: 'manifest', sessionId: sid,
            version: 4, activeDocumentId: 'doc-corrupt', addedAt: Date.now(),
            documents: [{ id: 'doc-corrupt', ifc: sid + '::doc::doc-corrupt',
              filePath: null, isDirty: true, datesAsRecorded: false }] });
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onerror = () => { db.close(); reject(tx.error); };
        };
      });
      sessionStorage.setItem('ops-recovery-session', sid);
      sessionStorage.removeItem('ops-recovery-session:held');
      localStorage.setItem('ops-locale', locale);
    }, { sid: 'alleen-onleesbaar-' + locale, locale });
    await page.goto('/');
    await waitForOps(page);
    const dialog = page.locator('[data-ops-recovery-dialog]');
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByRole('button', { name: /^(Herstellen|Restore)$/ })).toHaveCount(0);
    const keepName = locale === 'nl' ? 'Kopieën bewaren' : 'Keep copies';
    const discardName = locale === 'nl' ? 'Kopieën verwijderen' : 'Delete copies';
    await expect(dialog.getByText(locale === 'nl'
      ? /Verwijderen kan niet ongedaan worden gemaakt/
      : /Deletion cannot be undone/)).toBeVisible();
    if (locale === 'nl') await dialog.getByRole('button', { name: keepName, exact: true }).click();
    else await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect((await readRecoveryDb(page, 'BROKEN_RECOVERY_FIXTURE')).snapshotHasName).toBe(true);
    await page.reload();
    await waitForOps(page);
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    if (locale === 'nl') {
      await page.keyboard.press('Enter');
      await expect(dialog).toHaveCount(0);
      expect((await readRecoveryDb(page, 'BROKEN_RECOVERY_FIXTURE')).snapshotHasName).toBe(true);
      await page.reload();
      await waitForOps(page);
      await expect(dialog).toBeVisible({ timeout: 15_000 });
    }
    const discard = dialog.getByRole('button', { name: discardName, exact: true });
    await page.evaluate(() => {
      const transaction = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (stores, mode, options) {
        if (this.name === 'ops-recovery' && mode === 'readwrite'
          && sessionStorage.getItem('test-deny-recovery-discard') === 'yes') {
          throw new Error('Test cleanup denied');
        }
        return transaction.call(this, stores, mode, options);
      };
      sessionStorage.setItem('test-deny-recovery-discard', 'yes');
    });
    ops.acceptError(/Recovery: verwerpen mislukt:.*Test cleanup denied/);
    await discard.click();
    await expect(dialog.getByRole('alert')).toContainText('Test cleanup denied');
    expect((await readRecoveryDb(page, 'BROKEN_RECOVERY_FIXTURE')).snapshotHasName).toBe(true);
    await page.evaluate(() => sessionStorage.removeItem('test-deny-recovery-discard'));
    await discard.click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => readRecoveryDb(page, 'BROKEN_RECOVERY_FIXTURE'))
      .toMatchObject({ snapshotHasName: false });
    await page.reload();
    await waitForOps(page);
    await expect(dialog).toHaveCount(0);
  }

  await page.clock.install();
  await page.addInitScript(() => {
    const observed = Object.assign(window, { __manifestWriteAttempts: 0 });
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (this: IDBDatabase, stores: string | string[], mode?: IDBTransactionMode, options?: IDBTransactionOptions) {
      if (this.name === 'ops-recovery' && mode === 'readwrite') {
        observed.__manifestWriteAttempts++;
      }
      return transaction.call(this, stores, mode, options);
    };
  });
  const recoveryBytes = () => page.evaluate(() => new Promise<string>((resolve, reject) => {
    const request = indexedDB.open('ops-recovery');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(['records', 'xer-archives'], 'readonly');
      const records = tx.objectStore('records').getAll();
      const blobs = tx.objectStore('xer-archives').getAll();
      tx.oncomplete = () => {
        resolve(JSON.stringify([records.result, blobs.result.map((b: { id: string; bytes: Uint8Array }) =>
          ({ ...b, bytes: [...b.bytes] }))], (_key, value: unknown) => {
          if (Array.isArray(value) && Object.keys(value).length < value.length) {
            return { type: 'sparse-array', length: value.length, entries: Object.entries(value) };
          }
          return value;
        }));
        db.close();
      };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  }));
  for (const { locale, shape } of [
    { locale: 'nl', shape: 'unknown' }, { locale: 'en', shape: 'invalid-version' },
    { locale: 'en', shape: 'sparse-documents' }, { locale: 'en', shape: 'sparse-docIds' },
  ]) {
    await page.goto('/icon.png');
    await page.evaluate(async ({ xer, locale, shape }) => {
      const sid = 'geweigerd-manifest-' + locale + (shape.startsWith('sparse-') ? '-' + shape : '');
      const readerPath = '/src/services/xer/xerReader.ts';
      const writerPath = '/src/services/ifc/ifcWriter.ts';
      const { readXER } = (await import(/* @vite-ignore */ readerPath)) as { readXER: (bytes: Uint8Array) => { results: unknown[] } };
      const { writeIFC } = (await import(/* @vite-ignore */ writerPath)) as { writeIFC: (input: unknown) => string };
      const ifc = writeIFC(readXER(new TextEncoder().encode(xer)).results[0]);
      if (locale === 'nl') await new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase('ops-recovery');
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('ops-recovery', locale === 'nl' ? 2 : 3);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('records', { keyPath: 'id' });
          request.result.createObjectStore('xer-archives', { keyPath: 'id' });
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(['records', 'xer-archives'], 'readwrite');
          const records = tx.objectStore('records');
          records.clear(); tx.objectStore('xer-archives').clear();
          records.put({ id: sid + '::doc::doc-oud', kind: 'doc', sessionId: sid,
            docId: 'doc-oud', ifc, addedAt: 1 });
          const manifest = { id: sid + '::manifest', kind: 'manifest', sessionId: sid,
            version: locale === 'nl' ? 5 : '5', activeDocumentId: 'doc-oud', addedAt: 1,
            documents: [{ id: 'doc-oud', ifc: sid + '::doc::doc-oud', filePath: 'oud.ifc',
              isDirty: true, datesAsRecorded: true, siteFileId: 'oude-site', siteFileVersion: 'oude-basis' }] };
          if (shape === 'sparse-documents') {
            manifest.version = 5;
            manifest.documents.length++;
            records.put(manifest);
          } else if (shape === 'sparse-docIds') {
            const docIds = ['doc-oud'];
            docIds.length++;
            records.put({ id: manifest.id, kind: manifest.kind, sessionId: sid,
              activeDocumentId: 'doc-oud', addedAt: 1, docIds });
          } else records.put(manifest);
          if (locale === 'nl') records.put({ ...manifest, id: sid + '::manifest-v6', version: 99 });
          tx.objectStore('xer-archives').put({ id: 'onbekende-blob', bytes: new Uint8Array([0, 255, 42]), addedAt: 1 });
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onerror = () => { db.close(); reject(tx.error); };
        };
      });
      sessionStorage.setItem('ops-recovery-session', sid);
      sessionStorage.removeItem('ops-recovery-session:held');
      localStorage.setItem('ops-locale', locale);
    }, { xer: XER_TWO_PROJECTS, locale, shape });
    const before = await recoveryBytes();
    if (shape.startsWith('sparse-')) {
      expect(before).toContain('"type":"sparse-array","length":2,"entries":[["0",');
    }
    const sidBefore = await page.evaluate(() => sessionStorage.getItem('ops-recovery-session'));
    await page.goto('/');
    await waitForOps(page);
    const warning = page.getByRole('alert').filter({ hasText: locale === 'nl'
      ? 'De herstelgegevens hebben een onbekende versie of een ongeldige indeling.'
      : 'The recovery data has an unknown version or an invalid structure.' });
    await expect(warning).toBeVisible();
    await expect(page.locator('[data-ops-recovery-dialog]')).toHaveCount(0);
    expect(await recoveryBytes()).toBe(before);
    if (locale === 'nl') {
      const upgraded = await page.evaluate(() => new Promise((resolve, reject) => {
        const request = indexedDB.open('ops-recovery');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const index = db.transaction('records', 'readonly').objectStore('records').index('kind');
          const manifests = index.getAll('manifest');
          manifests.onsuccess = () => {
            resolve({ version: db.version, keyPath: index.keyPath, unique: index.unique,
              ids: manifests.result.map((record: { id: string }) => record.id).sort() });
            db.close();
          };
          manifests.onerror = () => { db.close(); reject(manifests.error); };
        };
      }));
      expect(upgraded).toEqual({ version: 3, keyPath: 'kind', unique: false, ids: [
        'geweigerd-manifest-nl::manifest', 'geweigerd-manifest-nl::manifest-v6',
      ] });
    }
    const documentState = () => page.evaluate(() => {
      const state = window.__OPS__!.store.getState();
      return { tasks: state.tasks.length, filePath: state.filePath, siteFileId: state.siteFileId,
        siteFileVersion: state.siteFileVersion, documents: state.documents.length };
    });
    expect(await documentState()).toEqual({ tasks: 0, filePath: null, siteFileId: null, siteFileVersion: null, documents: 1 });
    const attempts = () => page.evaluate(() => {
      const value: unknown = Reflect.get(window, '__manifestWriteAttempts');
      if (typeof value !== 'number') throw new Error('De herstelobservatie is niet geïnstalleerd.');
      return value;
    });
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500));
    expect(await page.evaluate(() => window.__OPS__!.store.getState().selectedTaskIds)).toEqual([]);
    const addTask = page.locator('button[data-ops-ribbon-item="addTask"]');
    await expect(addTask).toHaveAccessibleName(locale === 'nl'
      ? 'Nieuwe taak onderaan de lijst' : 'New task at the bottom of the list');
    let previousAttempts = await attempts();
    await addTask.click();
    await page.clock.runFor(10_000);
    await expect.poll(attempts).toBeGreaterThan(previousAttempts);
    expect(await recoveryBytes()).toBe(before);
    expect(await documentState()).toEqual({ tasks: 1, filePath: null, siteFileId: null, siteFileVersion: null, documents: 1 });
    expect(await page.evaluate(() => window.__OPS__!.store.getState().ui.notifications
      .filter(n => n.messageKey === 'notifications.recoveryManifestBlocked').map(n => n.count))).toEqual([1]);
    await warning.locator('[data-ops-toast-close]').click();
    previousAttempts = await attempts();
    await addTask.click();
    await page.clock.runFor(10_000);
    await expect.poll(attempts).toBeGreaterThan(previousAttempts);
    await expect(warning).toHaveCount(0);
    expect(await recoveryBytes()).toBe(before);
    expect(await page.evaluate(() => sessionStorage.getItem('ops-recovery-session'))).toBe(sidBefore);
    expect(await documentState()).toEqual({ tasks: 2, filePath: null, siteFileId: null, siteFileVersion: null, documents: 1 });
    await page.clock.resume();
  }

  const previousData: unknown = JSON.parse(await recoveryBytes());
  if (!Array.isArray(previousData) || !Array.isArray(previousData[0])) throw new Error('Herstelfixture ontbreekt.');
  const snapshot: unknown = previousData[0].find((record: unknown) =>
    record !== null && typeof record === 'object' && typeof Reflect.get(record, 'ifc') === 'string');
  const ifc: unknown = snapshot && typeof snapshot === 'object' ? Reflect.get(snapshot, 'ifc') : undefined;
  if (typeof ifc !== 'string') throw new Error('Leesbare IFC-fixture ontbreekt.');
  await page.goto('/icon.png');
  const blocker = await page.context().newPage();
  try {
    await blocker.goto('/icon.png');
    await blocker.evaluate(async (ifc) => {
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase('ops-recovery');
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('ops-recovery', 2);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('records', { keyPath: 'id' });
          request.result.createObjectStore('xer-archives', { keyPath: 'id' });
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const observed = Object.assign(window, { __blockedRecoveryDb: db, __recoveryVersionChanges: 0 });
          db.onversionchange = () => { observed.__recoveryVersionChanges++; };
          const tx = db.transaction(['records', 'xer-archives'], 'readwrite');
          tx.objectStore('records').put({ id: 'blocked-upgrade::doc::oud', kind: 'doc', sessionId: 'blocked-upgrade',
            docId: 'oud', ifc, addedAt: 1 });
          tx.objectStore('records').put({ id: 'blocked-upgrade::manifest', kind: 'manifest', sessionId: 'blocked-upgrade',
            version: 5, activeDocumentId: 'oud', addedAt: 1,
            documents: [{ id: 'oud', ifc: 'blocked-upgrade::doc::oud', filePath: 'bestaand.ifc', isDirty: false, datesAsRecorded: true }] });
          tx.objectStore('xer-archives').put({ id: 'bewaarde-blob', bytes: new Uint8Array([0, 255, 42]), addedAt: 1 });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        };
      });
    }, ifc);
    const blockedBytes = () => blocker.evaluate(() => new Promise<string>((resolve, reject) => {
      const db: unknown = Reflect.get(window, '__blockedRecoveryDb');
      if (!(db instanceof IDBDatabase)) throw new Error('Blokkadeverbinding ontbreekt.');
      const tx = db.transaction(['records', 'xer-archives'], 'readonly');
      const records = tx.objectStore('records').getAll();
      const blobs = tx.objectStore('xer-archives').getAll();
      tx.oncomplete = () => resolve(JSON.stringify([records.result, blobs.result.map((b: { id: string; bytes: Uint8Array }) =>
        ({ ...b, bytes: [...b.bytes] }))]));
      tx.onerror = () => reject(tx.error);
    }));
    const before = await blockedBytes();
    await page.evaluate(() => {
      sessionStorage.setItem('ops-recovery-session', 'blocked-upgrade');
      sessionStorage.removeItem('ops-recovery-session:held');
      localStorage.setItem('ops-locale', 'en');
      localStorage.removeItem('ops-welcomeSeen');
    });
    await page.addInitScript(() => {
      const events: string[] = [];
      Object.assign(window, { __recoveryOpenEvents: events });
      const open = indexedDB.open;
      indexedDB.open = function (this: IDBFactory, name: string, version?: number) {
        const request = version === undefined ? open.call(this, name) : open.call(this, name, version);
        if (name === 'ops-recovery' && version === 3) {
          for (const event of ['blocked', 'upgradeneeded', 'error', 'success']) {
            request.addEventListener(event, () => events.push(event));
          }
        }
        return request;
      };
    });
    await page.goto('/');
    await waitForOps(page);
    const warning = page.getByRole('alert').filter({ hasText: 'Recovery storage is temporarily blocked by another open connection.' });
    await expect(warning).toBeVisible();
    await expect(warning).toContainText('Save your work yourself');
    await expect(page.locator('[data-ops-recovery-dialog]')).toHaveCount(0);
    await expect(page.locator('[data-ops-welcome-dialog]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-ops-welcome-dialog]')).toHaveCount(0);
    expect(await blocker.evaluate(() => Reflect.get(window, '__recoveryVersionChanges'))).toBe(1);
    const openEvents = () => page.evaluate(() => Reflect.get(window, '__recoveryOpenEvents'));
    expect(await openEvents()).toEqual(['blocked']);
    expect(await blockedBytes()).toBe(before);
    const refusedOperations = () => page.evaluate(async () => {
      const path = '/src/services/recovery/recoveryStore.ts';
      const recovery: typeof import('@/services/recovery/recoveryStore') = await import(/* @vite-ignore */ path);
      const errors: string[] = [];
      for (const action of [
        () => recovery.loadRecovery(), () => recovery.clearRecovery(), () => recovery.holdRecoveryForLater(),
        () => recovery.saveRecovery(recovery.fullRecoverySave('nieuw', [{ id: 'nieuw', ifc: 'nieuwe bron',
          filePath: null, isDirty: true, datesAsRecorded: false }])),
      ]) {
        try { await action(); errors.push('onverwacht geslaagd'); }
        catch (error) { errors.push(error instanceof Error ? error.name : 'ongetypeerde fout'); }
      }
      return errors;
    });
    expect(await refusedOperations()).toEqual(Array(4).fill('IndexedDbUpgradeBlockedError'));
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500));
    expect(await page.evaluate(() => window.__OPS__!.store.getState().selectedTaskIds)).toEqual([]);
    const addTask = page.locator('button[data-ops-ribbon-item="addTask"]');
    await expect(addTask).toHaveAccessibleName('New task at the bottom of the list');
    await addTask.click();
    await page.clock.runFor(10_000);
    await expect(warning).toBeVisible();
    expect(await blockedBytes()).toBe(before);
    await blocker.evaluate(() => {
      const db: unknown = Reflect.get(window, '__blockedRecoveryDb');
      if (!(db instanceof IDBDatabase)) throw new Error('Blokkadeverbinding ontbreekt.');
      db.close();
    });
    await expect.poll(openEvents).toEqual(['blocked', 'upgradeneeded', 'error']);
    expect((await readRecoveryDb(page, 'Fundering')).version).toBe(2);
    expect(await refusedOperations()).toEqual(Array(4).fill('IndexedDbUpgradeBlockedError'));
    await addTask.click();
    await page.clock.runFor(10_000);
    expect(await recoveryBytes()).toBe(before);
    expect(await page.evaluate(() => window.__OPS__!.store.getState().ui.notifications
      .filter(n => n.messageKey === 'notifications.recoveryStorageBlocked').map(n => n.count))).toEqual([1]);
    await warning.locator('[data-ops-toast-close]').click();
    await addTask.click();
    await page.clock.runFor(10_000);
    await expect(warning).toHaveCount(0);
    expect(await recoveryBytes()).toBe(before);
    expect(await openEvents()).toEqual(['blocked', 'upgradeneeded', 'error']);
    expect(await page.evaluate(() => {
      const state = window.__OPS__!.store.getState();
      return { tasks: state.tasks.length, filePath: state.filePath, siteFileId: state.siteFileId,
        documents: state.documents.length, session: sessionStorage.getItem('ops-recovery-session') };
    })).toEqual({ tasks: 3, filePath: null, siteFileId: null, documents: 1, session: 'blocked-upgrade' });
    await page.clock.resume();
    page.once('dialog', dialog => { void dialog.accept(); });
    await page.reload();
    await waitForOps(page);
    await acceptRecovery(page);
    expect((await readRecoveryDb(page, 'Fundering')).version).toBe(3);
    expect((await openDocuments(page)).flatMap(doc => doc.tasks)).toEqual(['Fundering']);
    await expect(page.getByRole('alert').filter({ hasText: 'Recovery storage is temporarily blocked' })).toHaveCount(0);
  } finally {
    await blocker.close();
  }

});
