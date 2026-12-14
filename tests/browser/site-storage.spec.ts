import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Frame, Page } from '@playwright/test';
import { expect, test, waitForOps, waitForWelcomeCheck } from './fixtures/ops';

const HOST_KEY = 'ops-test-site-host';
const IFC = readFileSync(resolve(process.cwd(), 'public/examples/showcase-verbouwing-eengezinswoning.ifc'), 'utf8');

interface HostFile { id: string; name: string; versions: { version: string; data: string; author: string }[] }
interface HostCall {
  fn: 'list' | 'open' | 'save' | 'versions' | 'versions-settled';
  id?: string | null;
  version?: string | null;
  name?: string;
  baseVersion?: string | null;
  type?: string;
  extensions?: string[] | null;
  realm?: 'host' | 'other';
  expectedVersion?: number | string | null;
  bytes?: boolean;
  seq?: number;
  ok?: boolean;
}

const SEED: HostFile[] = [{
  id: 'p1',
  name: 'Planning.ifc',
  versions: [
    { version: '1', data: IFC, author: 'Anna' },
    { version: '2', data: IFC, author: 'Bram' },
  ],
}];

async function installSiteHost(
  page: Page,
  seed: HostFile[],
  options: { initialFileId?: string; lateMs?: number; onlyTop?: boolean; shape?: 'storage' | 'supercloud' } = {},
): Promise<void> {
  await page.addInitScript(({ key, seedFiles, initialFileId, lateMs, onlyTop, shape }) => {
    if (onlyTop && window !== window.top) return;
    interface V { version: string; data: string; author: string }
    interface F { id: string; name: string; versions: V[] }
    interface Db { files: F[]; seq: number; calls: Record<string, unknown>[]; failOpen?: string }
    const read = (): Db => {
      const raw = sessionStorage.getItem(key);
      return raw ? JSON.parse(raw) as Db : { files: seedFiles, seq: 0, calls: [] };
    };
    const write = (db: Db) => sessionStorage.setItem(key, JSON.stringify(db));
    const log = (call: Record<string, unknown>) => { const db = read(); db.calls.push(call); write(db); };
    const latest = (f: F) => f.versions[f.versions.length - 1];
    const info = (f: F, v: V = latest(f)) => ({ id: f.id, name: f.name, version: v.version });
    const find = (db: Db, id: string): F => {
      const f = db.files.find((x) => x.id === id);
      if (!f) throw Object.assign(new Error(`Bestand ${id} bestaat niet op de site.`), { code: 'not-found' });
      return f;
    };
    const storage = {
      async list(query?: { extensions?: string[] }) {
        log({ fn: 'list', extensions: query?.extensions ?? null });
        return read().files.map((f) => info(f));
      },
      async open(id: string, version?: string) {
        log({ fn: 'open', id, version: version ?? null });
        const failOpen = read().failOpen;
        if (failOpen) throw Object.assign(new Error(failOpen), { code: 'unavailable' });
        const f = find(read(), id);
        const v = version === undefined ? latest(f) : f.versions.find((x) => x.version === version);
        if (!v) throw new Error(`Versie ${version} bestaat niet.`);
        return { file: info(f, v), data: new Blob([v.data]) };
      },
      async save(request: { id?: string; name: string; data: Blob; baseVersion?: string }) {
        const text = await request.data.text();
        log({
          fn: 'save', id: request.id ?? null, name: request.name, baseVersion: request.baseVersion ?? null, type: request.data.type,
          ...(onlyTop ? { realm: request.data instanceof Blob ? 'host' : 'other' } : {}),
        });
        const db = read();
        if (request.id === undefined) {
          db.seq += 1;
          const created: F = { id: `nieuw-${db.seq}`, name: request.name, versions: [{ version: '1', data: text, author: 'Test' }] };
          db.files.push(created);
          write(db);
          return info(created);
        }
        const f = find(db, request.id);
        if (request.baseVersion !== undefined && request.baseVersion !== latest(f).version) {
          throw Object.assign(new Error(`Op de site staat al versie ${latest(f).version}.`), { code: 'conflict' });
        }
        f.versions.push({ version: String(f.versions.length + 1), data: text, author: 'Test' });
        write(db);
        return info(f);
      },
      async versions(id: string) {
        log({ fn: 'versions', id });
        const w = window as unknown as {
          __holdSiteVersions?: boolean;
          __siteVersionSeq?: number;
          __heldSiteVersionCalls?: {
            seq: number;
            id: string;
            resolve: (items: { version: string; author?: string }[]) => void;
            reject: (err: unknown) => void;
          }[];
        };
        if (w.__holdSiteVersions) {
          const seq = w.__siteVersionSeq ?? 0;
          w.__siteVersionSeq = seq + 1;
          return new Promise<{ version: string; author?: string }[]>((resolve, reject) => {
            (w.__heldSiteVersionCalls ??= []).push({ seq, id, resolve, reject });
          });
        }
        return [...find(read(), id).versions].reverse().map((v) => ({ version: v.version, author: v.author }));
      },
    };
    const superCloud = {
      async open(id: string, version?: number) {
        log({ fn: 'open', id, version: version ?? null });
        const f = find(read(), id);
        const v = version === undefined ? latest(f) : f.versions.find((x) => Number(x.version) === version);
        if (!v) throw new Error(`Versie ${version} bestaat niet.`);
        return { id: f.id, name: f.name, version: Number(v.version), readOnly: version !== undefined, bytes: new TextEncoder().encode(v.data) };
      },
      async save(bytes: Uint8Array, opts: { id?: string; name?: string; expectedVersion?: number }) {
        log({ fn: 'save', id: opts.id ?? null, name: opts.name, expectedVersion: opts.expectedVersion ?? null, bytes: bytes instanceof Uint8Array });
        const text = new TextDecoder().decode(bytes);
        const db = read();
        const created = (name: string): F => {
          db.seq += 1;
          const f: F = { id: `nieuw-${db.seq}`, name, versions: [{ version: '1', data: text, author: 'Test' }] };
          db.files.push(f);
          return f;
        };
        let f: F;
        if (opts.id === undefined) f = created(opts.name!);
        else {
          f = find(db, opts.id);
          if (opts.expectedVersion !== undefined && opts.expectedVersion !== Number(latest(f).version)) {
            f = created(f.name.replace(/\.ifc$/, ' (kopie).ifc'));
          } else f.versions.push({ version: String(f.versions.length + 1), data: text, author: 'Test' });
        }
        write(db);
        return { id: f.id, name: f.name, version: Number(latest(f).version) };
      },
      async list() {
        log({ fn: 'list', extensions: null });
        return read().files.map((f) => ({ id: f.id, name: f.name, modified: '2026-11-01T10:00:00Z' }));
      },
      async versions(id: string) {
        log({ fn: 'versions', id });
        return [...find(read(), id).versions].reverse().map((v) => ({ version: Number(v.version), modified: '2026-11-01T10:00:00Z', author: v.author }));
      },
    };
    const host = { ...(shape === 'supercloud' ? superCloud : { storage }), ...(initialFileId ? { initialFileId } : {}) };
    if (lateMs === undefined) {
      (window as unknown as { openaecHost: unknown }).openaecHost = host;
      return;
    }
    setTimeout(() => {
      (window as unknown as { openaecHost: unknown }).openaecHost = host;
      window.dispatchEvent(new Event('openaec-host-ready'));
    }, lateMs);
  }, { key: HOST_KEY, seedFiles: seed, initialFileId: options.initialFileId, lateMs: options.lateMs, onlyTop: !!options.onlyTop, shape: options.shape ?? 'storage' });
}

async function editHost(page: Page, change: 'fail-open' | 'heal-open' | 'delete-p1' | 'push-broken' | 'pop'): Promise<void> {
  await page.evaluate(({ key, what }) => {
    const db = JSON.parse(sessionStorage.getItem(key)!) as { files: HostFile[]; failOpen?: string };
    const p1 = db.files.find((f) => f.id === 'p1');
    if (what === 'fail-open') db.failOpen = 'Netwerkfout: de site antwoordt niet.';
    if (what === 'heal-open') delete db.failOpen;
    if (what === 'delete-p1') db.files = db.files.filter((f) => f.id !== 'p1');
    if (what === 'push-broken') p1!.versions.push({ version: String(p1!.versions.length + 1), data: 'GEEN IFC', author: 'Kapot' });
    if (what === 'pop') p1!.versions.pop();
    sessionStorage.setItem(key, JSON.stringify(db));
  }, { key: HOST_KEY, what: change });
}

async function otherUserSaves(page: Page, id: string): Promise<void> {
  await page.evaluate(({ key, fileId }) => {
    const db = JSON.parse(sessionStorage.getItem(key)!) as { files: HostFile[] };
    const f = db.files.find((x) => x.id === fileId)!;
    f.versions.push({ version: String(f.versions.length + 1), data: f.versions[f.versions.length - 1].data, author: 'Collega' });
    sessionStorage.setItem(key, JSON.stringify(db));
  }, { key: HOST_KEY, fileId: id });
}

async function hostCalls(page: Page): Promise<HostCall[]> {
  return page.evaluate((key) => (JSON.parse(sessionStorage.getItem(key) ?? '{"calls":[]}') as { calls: HostCall[] }).calls, HOST_KEY);
}
const saves = async (page: Page) => (await hostCalls(page)).filter((c) => c.fn === 'save');
const versionCalls = async (page: Page) => (await hostCalls(page)).filter((c) => c.fn === 'versions');

interface HeldSiteVersionCall {
  seq: number;
  id: string;
  resolve: (items: { version: string; author?: string }[]) => void;
  reject: (err: unknown) => void;
}
type SiteHostControl = {
  __holdSiteVersions?: boolean;
  __siteVersionSeq?: number;
  __heldSiteVersionCalls?: HeldSiteVersionCall[];
};

async function holdSiteVersions(page: Page, hold: boolean): Promise<void> {
  await page.evaluate((on) => {
    const w = window as unknown as SiteHostControl;
    w.__holdSiteVersions = on;
    if (on) w.__heldSiteVersionCalls = [];
  }, hold);
}

async function settleSiteVersionCall(
  page: Page,
  seq: number,
  outcome: { items?: { version: string; author?: string }[]; error?: string },
): Promise<void> {
  await page.evaluate(({ seq: wanted, outcome: o, key }) => {
    const w = window as unknown as SiteHostControl;
    const held = w.__heldSiteVersionCalls ?? [];
    const index = held.findIndex((c) => c.seq === wanted);
    if (index === -1) throw new Error(`geen parked versions-call met seq ${wanted}`);
    const [call] = held.splice(index, 1);
    const raw = sessionStorage.getItem(key);
    const db = (raw ? JSON.parse(raw) : { calls: [] }) as { calls: Record<string, unknown>[] };
    db.calls.push({ fn: 'versions-settled', seq: wanted, ok: o.error === undefined });
    sessionStorage.setItem(key, JSON.stringify(db));
    if (o.error !== undefined) call.reject(Object.assign(new Error(o.error), { code: 'unavailable' }));
    else call.resolve(o.items ?? []);
  }, { seq, outcome, key: HOST_KEY });
  await page.evaluate(() => new Promise<void>((done) => {
    requestAnimationFrame(() => requestAnimationFrame(() => done()));
  }));
}

type Tool = Page | Frame;

async function doc(tool: Tool) {
  return tool.evaluate(() => {
    const s = window.__OPS__!.store.getState();
    return {
      activeDocumentId: s.activeDocumentId,
      documentCount: s.documents.length,
      siteFileId: s.siteFileId,
      siteFileVersion: s.siteFileVersion,
      filePath: s.filePath,
      isDirty: s.isDirty,
      tasks: s.tasks.length,
    };
  });
}

const lastNotification = (tool: Tool) => tool.evaluate(() => {
  const n = window.__OPS__!.store.getState().ui.notifications.at(-1);
  return n ? { messageKey: n.messageKey, detail: n.detail ?? null, name: (n.params?.name as string | undefined) ?? null } : null;
});

async function makeDirty(tool: Tool, name: string): Promise<void> {
  await tool.evaluate((taskName) => { window.__OPS__!.store.getState().addTask({ name: taskName }); }, name);
  await expect.poll(() => doc(tool).then((d) => d.isDirty)).toBe(true);
}

async function recoveryRecords(page: Page): Promise<number> {
  return page.evaluate(() => new Promise<number>((done) => {
    const request = indexedDB.open('ops-recovery');
    request.onerror = () => done(0);
    request.onsuccess = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('records')) { db.close(); done(0); return; }
      const count = db.transaction('records', 'readonly').objectStore('records').count();
      count.onsuccess = () => { db.close(); done(count.result); };
      count.onerror = () => { db.close(); done(0); };
    };
  }));
}

async function settleAfterReload(page: Page): Promise<void> {
  await waitForOps(page);
  const recovery = page.locator('[data-ops-recovery-dialog]');
  const welcomeChecked = () => page.evaluate(() => window.__OPS__!.log.snapshot().some((e) => e.channel === 'welkomst'));
  await expect.poll(async () => await recovery.count() > 0 || await welcomeChecked(), { timeout: 15_000 }).toBe(true);
  if (await recovery.count() > 0) {
    await recovery.getByRole('button', { name: /^(Don't restore|Niet herstellen)$/ }).click();
    await expect(recovery).toHaveCount(0);
  }
  expect(await waitForWelcomeCheck(page)).toBe('welkomstcontrole: overgeslagen (ingebed)');
}

const openDialog = (tool: Tool) => tool.locator('[data-ops-site-open-dialog]');
const saveDialog = (tool: Tool) => tool.locator('[data-ops-site-save-dialog]');

async function clickOpenFromSite(page: Page, id: string): Promise<void> {
  await page.keyboard.press('Control+o');
  await expect(openDialog(page)).toBeVisible();
  await openDialog(page).locator(`[data-ops-site-file="${id}"] [data-ops-site-file-open]`).click();
  await expect(openDialog(page)).toHaveCount(0);
}

async function openFromSiteDialog(page: Page, id: string): Promise<void> {
  await clickOpenFromSite(page, id);
  await expect.poll(() => doc(page).then((d) => d.siteFileId)).toBe(id);
}

const recentItem = (page: Page) => page.locator('.backstage-recent-item').filter({ hasText: 'Planning.ifc' });

const siteTest = test.extend({
  page: async ({ page }, use) => {
    await installSiteHost(page, SEED);
    await use(page);
  },
});

siteTest('openen van de site, Ctrl+S schrijft zonder dialoog, en Recent heropent na herladen', async ({ page, ops: _ops }) => {
  await openFromSiteDialog(page, 'p1');
  const opened = await doc(page);
  expect(opened.filePath).toBe('Planning.ifc');
  expect(opened.tasks).toBeGreaterThan(0);
  const calls = await hostCalls(page);
  expect(calls.filter((c) => c.fn === 'list').every((c) => c.extensions?.includes('ifc'))).toBe(true);
  expect(calls.filter((c) => c.fn === 'list').length).toBeGreaterThan(0);
  expect(calls.filter((c) => c.fn === 'open')).toEqual([{ fn: 'open', id: 'p1', version: null }]);

  await makeDirty(page, 'Extra werk');
  await page.keyboard.press('Control+s');
  await expect.poll(() => saves(page).then((s) => s.length)).toBe(1);
  expect((await saves(page))[0]).toEqual({
    fn: 'save', id: 'p1', name: 'Planning.ifc', baseVersion: '2', type: 'application/x-step',
  });
  await expect(saveDialog(page)).toHaveCount(0);
  await expect.poll(() => doc(page).then((d) => d.isDirty)).toBe(false);

  await makeDirty(page, 'Nog meer werk');
  await page.keyboard.press('Control+s');
  await expect.poll(() => saves(page).then((s) => s.length)).toBe(2);
  expect((await saves(page))[1].baseVersion).toBe('3');
  await expect(saveDialog(page)).toHaveCount(0);

  await page.locator('.ribbon-tab--file').click();
  const recent = page.locator('.backstage-recent-item').filter({ hasText: 'Planning.ifc' });
  await expect(recent).toHaveCount(1);
  await expect(recent.locator('[data-ops-recent-site]')).toHaveText(/^(On the site|Op de site)$/);

  page.on('dialog', (d) => { void d.accept(); });
  await page.reload();
  await settleAfterReload(page);
  expect((await doc(page)).siteFileId).toBeNull();

  const opensBefore = (await hostCalls(page)).filter((c) => c.fn === 'open').length;
  await page.locator('.ribbon-tab--file').click();
  const recentAfterReload = page.locator('.backstage-recent-item').filter({ hasText: 'Planning.ifc' });
  await expect(recentAfterReload).toHaveCount(1);
  await recentAfterReload.click();
  await expect.poll(() => doc(page).then((d) => d.siteFileId)).toBe('p1');
  const opens = (await hostCalls(page)).filter((c) => c.fn === 'open');
  expect(opens.length).toBe(opensBefore + 1);
  expect(opens.at(-1)).toEqual({ fn: 'open', id: 'p1', version: null });

  await makeDirty(page, 'Na herladen');
  await page.keyboard.press('Control+s');
  await expect.poll(() => saves(page).then((s) => s.length)).toBe(3);
  expect((await saves(page))[2]).toMatchObject({ id: 'p1', baseVersion: '4' });
});

siteTest('nieuw document: Ctrl+S vraagt een naam en maakt een nieuw bestand op de site', async ({ page, ops: _ops }) => {
  await page.evaluate(() => window.__OPS__!.store.getState().setProject({ name: 'Nieuwbouw school' }));
  await makeDirty(page, 'Fundering');

  await page.keyboard.press('Control+s');
  await expect(saveDialog(page)).toBeVisible();
  const nameField = saveDialog(page).locator('[data-ops-site-save-name]');
  await expect(nameField).toBeFocused();
  await expect(nameField).toHaveValue('Nieuwbouw school.ifc');
  await page.keyboard.type('School Noord');
  await expect(nameField).toHaveValue('School Noord.ifc');
  await page.keyboard.press('Control+s');
  await saveDialog(page).locator('[data-ops-site-save-confirm]').click();
  await expect(saveDialog(page)).toHaveCount(0);

  await expect.poll(() => saves(page).then((s) => s.length)).toBe(1);
  expect((await saves(page))[0]).toEqual({
    fn: 'save', id: null, name: 'School Noord.ifc', baseVersion: null, type: 'application/x-step',
  });
  await expect.poll(() => doc(page)).toMatchObject({ siteFileId: 'nieuw-1', filePath: 'School Noord.ifc', isDirty: false });

  await makeDirty(page, 'Ruwbouw');
  await page.keyboard.press('Control+s');
  await expect.poll(() => saves(page).then((s) => s.length)).toBe(2);
  expect((await saves(page))[1]).toMatchObject({ id: 'nieuw-1', baseVersion: '1' });
  await expect(saveDialog(page)).toHaveCount(0);
});

siteTest('sluiten met Opslaan: de site-vraag ligt boven de sluitvraag en het tabblad sluit na opslaan', async ({ page, ops: _ops }) => {
  await page.evaluate(() => window.__OPS__!.store.getState().setProject({ name: 'Eerste' }));
  await page.evaluate(() => window.__OPS__!.store.getState().newDocument());
  await page.evaluate(() => window.__OPS__!.store.getState().setProject({ name: 'Te sluiten' }));
  await makeDirty(page, 'Werk');
  const closing = await page.evaluate(() => window.__OPS__!.store.getState().activeDocumentId);

  await page.locator('.ops-tab-group').filter({ has: page.locator(`[data-ops-tab="${closing}"]`) }).locator('.ops-tab-close').click();
  const close = page.locator('[data-ops-close-dialog]');
  await expect(close).toBeVisible();
  await close.locator('[data-ops-close-choice="save"]').click();
  await expect(saveDialog(page)).toBeVisible();
  await expect(saveDialog(page).locator('[data-ops-site-save-name]')).toHaveValue('Te sluiten.ifc');
  await saveDialog(page).locator('[data-ops-site-save-confirm]').click();

  await expect(saveDialog(page)).toHaveCount(0);
  await expect(close).toHaveCount(0);
  await expect.poll(() => saves(page).then((s) => s.length)).toBe(1);
  expect((await saves(page))[0]).toMatchObject({ id: null, name: 'Te sluiten.ifc' });
  await expect.poll(() => page.evaluate((id) => window.__OPS__!.store.getState().documents.some((d) => d.id === id), closing)).toBe(false);
});

const siteClockTest = siteTest.extend({
  page: async ({ page }, use) => {
    await page.clock.install();
    await use(page);
  },
});

const dirtyOf = (page: Page, id: string) => page.evaluate((docId) => window.__OPS__!.store.getState()
  .getOpenDocumentPayloads().find((d) => d.id === docId)?.payload.isDirty, id);

siteClockTest('AutoSave: voor een site-bestand grijs met eigen uitleg, en de timer schrijft nooit naar de site', async ({ page, ops: _ops }) => {
  const toggle = page.locator('[data-ops-autosave]');
  await openFromSiteDialog(page, 'p1');
  await expect(toggle).toBeDisabled();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(toggle).toHaveAttribute('title', /^(On the site, Save \(Ctrl\+S\) stores a new version\.|Op de site slaat Opslaan \(Ctrl\+S\) een nieuwe versie op\.)/);
  await toggle.click({ force: true });
  expect(await page.evaluate(() => window.__OPS__!.store.getState().autoSaveToFile)).toBe(false);

  await page.evaluate(() => window.__OPS__!.store.getState().setAutoSaveToFile(true));
  await makeDirty(page, 'Niet automatisch');
  const siteDoc = (await doc(page)).activeDocumentId;

  const controlDoc = await page.evaluate(() => {
    const store = window.__OPS__!.store;
    const id = store.getState().newDocument();
    store.setState({
      filePath: 'klokcontrole.ifc',
      fileHandle: {
        queryPermission: async () => 'granted',
        createWritable: async () => ({ write: async () => {}, close: async () => {} }),
      },
    } as never);
    store.getState().setAutoSaveToFile(true);
    store.getState().addTask({ name: 'Klokcontrole' });
    return id;
  });
  await expect.poll(() => dirtyOf(page, controlDoc)).toBe(true);
  await page.locator(`[data-testid="document-tab"][data-ops-tab="${siteDoc}"]`).click();
  await expect.poll(() => doc(page).then((d) => d.activeDocumentId)).toBe(siteDoc);

  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 500);
  await page.clock.runFor(13_000);
  await expect.poll(() => dirtyOf(page, controlDoc)).toBe(false);
  expect(await saves(page)).toEqual([]);
  expect((await doc(page)).isDirty).toBe(true);
  expect(await dirtyOf(page, siteDoc)).toBe(true);
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
});

siteTest('twee tabbladen op één site-bestand: elk zijn eigen basis, ook na een mislukte heropening', async ({ page, ops }) => {
  ops.acceptError('Opslaan op de site mislukt');
  ops.acceptError('Failed to open file');
  await openFromSiteDialog(page, 'p1');
  const tabA = await doc(page);
  expect(tabA.siteFileVersion).toBe('2');
  await makeDirty(page, 'Werk in A');

  await otherUserSaves(page, 'p1');
  await clickOpenFromSite(page, 'p1');
  await expect.poll(() => doc(page).then((d) => d.activeDocumentId)).not.toBe(tabA.activeDocumentId);
  const tabB = await doc(page);
  expect(tabB).toMatchObject({ siteFileId: 'p1', siteFileVersion: '3', documentCount: 2 });

  await editHost(page, 'push-broken');
  await clickOpenFromSite(page, 'p1');
  await expect.poll(() => lastNotification(page).then((n) => n?.messageKey)).toBe('notifications.openFailed');
  await editHost(page, 'pop');

  await page.locator(`[data-testid="document-tab"][data-ops-tab="${tabA.activeDocumentId}"]`).click();
  await expect.poll(() => doc(page).then((d) => d.activeDocumentId)).toBe(tabA.activeDocumentId);
  expect((await doc(page)).siteFileVersion).toBe('2');
  await page.keyboard.press('Control+s');
  await expect.poll(() => saves(page).then((s) => s.length)).toBe(1);
  expect((await saves(page))[0]).toMatchObject({ id: 'p1', baseVersion: '2' });
  await expect.poll(() => lastNotification(page).then((n) => n?.messageKey)).toBe('notifications.siteSaveConflict');
  expect(await doc(page)).toMatchObject({ isDirty: true, siteFileVersion: '2' });

  await page.locator(`[data-testid="document-tab"][data-ops-tab="${tabB.activeDocumentId}"]`).click();
  await expect.poll(() => doc(page).then((d) => d.activeDocumentId)).toBe(tabB.activeDocumentId);
  await makeDirty(page, 'Werk in B');
  await page.keyboard.press('Control+s');
  await expect.poll(() => saves(page).then((s) => s.length)).toBe(2);
  expect((await saves(page))[1]).toMatchObject({ id: 'p1', baseVersion: '3' });
  await expect.poll(() => doc(page)).toMatchObject({ isDirty: false, siteFileVersion: '4' });
});

siteTest('Recent: een storing laat het bestand staan; alleen "bestaat niet" haalt het weg', async ({ page, ops }) => {
  ops.acceptError('Openen van de site mislukt');
  await openFromSiteDialog(page, 'p1');

  await editHost(page, 'fail-open');
  await page.locator('.ribbon-tab--file').click();
  await recentItem(page).click();
  const failToast = page.locator('.ops-toast[role="alert"]').filter({ hasText: 'Netwerkfout: de site antwoordt niet.' });
  await expect(failToast).toBeVisible();
  expect(await lastNotification(page)).toMatchObject({ messageKey: 'notifications.openFailed', detail: 'Netwerkfout: de site antwoordt niet.' });
  await page.locator('.ribbon-tab--file').click();
  await expect(recentItem(page)).toHaveCount(1);

  await editHost(page, 'heal-open');
  await editHost(page, 'delete-p1');
  await recentItem(page).click();
  const goneToast = page.locator('.ops-toast[role="alert"]').filter({ hasText: 'Planning.ifc' });
  await expect(goneToast).toBeVisible();
  expect(await lastNotification(page)).toMatchObject({ messageKey: 'notifications.siteFileGone', name: 'Planning.ifc' });
  await page.locator('.ribbon-tab--file').click();
  await expect(recentItem(page)).toHaveCount(0);
});

siteTest('conflict: iemand anders sloeg op; eigen melding en het document blijft gewijzigd', async ({ page, ops }) => {
  ops.acceptError('Opslaan op de site mislukt');
  await openFromSiteDialog(page, 'p1');
  await makeDirty(page, 'Mijn wijziging');
  await otherUserSaves(page, 'p1');

  await page.keyboard.press('Control+s');
  await expect.poll(() => saves(page).then((s) => s.length)).toBe(1);
  expect((await saves(page))[0]).toMatchObject({ id: 'p1', baseVersion: '2' });

  const toast = page.locator('.ops-toast[role="alert"]').filter({ hasText: 'Planning.ifc' });
  await expect(toast).toBeVisible();
  await expect(toast).toContainText('Op de site staat al versie 3.');
  expect(await page.evaluate(() => window.__OPS__!.store.getState().ui.notifications.at(-1)?.messageKey))
    .toBe('notifications.siteSaveConflict');
  expect(await doc(page)).toMatchObject({ siteFileId: 'p1', isDirty: true });
  await expect(saveDialog(page)).toHaveCount(0);
});

siteTest('versie-lijst race bij expand/sluit/expand en stale file-lijst; historische versie opent als kopie zonder doel; Ctrl+S vraagt dan een naam', async ({ page, ops: _ops }) => {
  await page.keyboard.press('Control+o');
  await expect(openDialog(page)).toBeVisible();
  const file = openDialog(page).locator('[data-ops-site-file="p1"]');
  const toggle = file.locator('[data-ops-site-versions-toggle]');
  const versions = file.locator('[data-ops-site-versions]');

  await holdSiteVersions(page, true);
  await toggle.click();
  await expect(versions).toBeVisible();
  await expect(versions.locator('[data-ops-site-version]')).toHaveCount(0);
  await expect.poll(() => versionCalls(page).then((c) => c.length)).toBe(1);
  await toggle.click();
  await expect(versions).toHaveCount(0);
  await toggle.click();
  await expect(versions).toBeVisible();
  await expect.poll(() => versionCalls(page).then((c) => c.length)).toBe(2);

  await settleSiteVersionCall(page, 1, { items: [
    { version: '3', author: 'Collega' },
    { version: '2', author: 'Bram' },
    { version: '1', author: 'Anna' },
  ] });
  await expect(versions.locator('[data-ops-site-version]')).toHaveCount(3);
  await expect(versions.locator('[data-ops-site-version="3"]')).toBeVisible();
  await settleSiteVersionCall(page, 0, { items: [{ version: '2', author: 'Bram' }, { version: '1', author: 'Anna' }] });
  await expect(versions.locator('[data-ops-site-version]')).toHaveCount(3);
  await expect(versions.locator('[data-ops-site-version="3"]')).toBeVisible();

  await toggle.click();
  await expect(versions).toHaveCount(0);
  await toggle.click();
  await toggle.click();
  await toggle.click();
  await expect.poll(() => versionCalls(page).then((c) => c.length)).toBe(4);
  await settleSiteVersionCall(page, 3, { items: [
    { version: '3', author: 'Collega' },
    { version: '2', author: 'Bram' },
    { version: '1', author: 'Anna' },
  ] });
  await expect(versions.locator('[data-ops-site-version]')).toHaveCount(3);
  await settleSiteVersionCall(page, 2, { error: 'Site onbereikbaar bij het oude request' });
  await expect(versions.locator('[data-ops-site-version]')).toHaveCount(3);
  await expect(versions.locator('[data-ops-site-version="3"]')).toBeVisible();

  await toggle.click();
  await expect(versions).toHaveCount(0);
  await toggle.click();
  await toggle.click();
  await toggle.click();
  await expect.poll(() => versionCalls(page).then((c) => c.length)).toBe(6);
  await settleSiteVersionCall(page, 5, { error: 'Site onbereikbaar bij het actieve request' });
  await expect(versions).toContainText('Site onbereikbaar bij het actieve request');
  await expect(versions.locator('[data-ops-site-version]')).toHaveCount(0);
  await settleSiteVersionCall(page, 4, { items: [{ version: '2', author: 'Bram' }, { version: '1', author: 'Anna' }] });
  await expect(versions).toContainText('Site onbereikbaar bij het actieve request');
  await expect(versions.locator('[data-ops-site-version]')).toHaveCount(0);

  await holdSiteVersions(page, false);
  await toggle.click();
  await expect(versions).toHaveCount(0);
  await toggle.click();
  await expect(versions.locator('[data-ops-site-version]')).toHaveCount(2);
  await otherUserSaves(page, 'p1');
  await toggle.click();
  await expect(versions).toHaveCount(0);
  await toggle.click();
  await expect(versions.locator('[data-ops-site-version]')).toHaveCount(3);
  await expect(versions.locator('[data-ops-site-version="3"]')).toContainText(/nieuwste|latest/);
  await expect(versions.locator('[data-ops-site-version="2"]')).not.toContainText(/nieuwste|latest/);
  await expect(versions.locator('[data-ops-site-version="3"] [data-ops-site-version-open]')).toHaveText(/^(Openen|Open)$/);
  await expect(versions.locator('[data-ops-site-version="2"] [data-ops-site-version-open]')).toHaveText(/^(Openen als kopie|Open as copy)$/);
  await versions.locator('[data-ops-site-version="2"] [data-ops-site-version-open]').click();
  await expect(openDialog(page)).toHaveCount(0);

  await expect.poll(() => doc(page).then((d) => d.tasks)).toBeGreaterThan(0);
  const copy = await doc(page);
  expect(copy.siteFileId).toBeNull();
  expect(copy.filePath).toMatch(/^Planning \((version|versie) 2\)\.ifc$/);
  expect((await hostCalls(page)).filter((c) => c.fn === 'open')).toEqual([{ fn: 'open', id: 'p1', version: '2' }]);

  await makeDirty(page, 'Op de kopie');
  await page.keyboard.press('Control+s');
  await expect(saveDialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(saveDialog(page)).toHaveCount(0);
  expect(await saves(page)).toEqual([]);
  expect((await doc(page)).isDirty).toBe(true);

  await page.locator('.ribbon-tab--file').click();
  await expect(page.locator('.backstage-recent-list, .backstage-empty').first()).toBeVisible();
  await expect(page.locator('[data-ops-recent-site]')).toHaveCount(0);
});

siteTest('"Van deze pc…" in de open-dialoog opent de gewone bestandskiezer', async ({ page, ops: _ops }) => {
  await page.keyboard.press('Control+o');
  await expect(openDialog(page)).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await openDialog(page).locator('[data-ops-site-open-local]').click();
  await chooser;
  await expect(openDialog(page)).toHaveCount(0);
  expect((await hostCalls(page)).filter((c) => c.fn === 'open')).toEqual([]);
});

siteTest('herstel na een crash houdt het site-doel en de basisversie', async ({ page, ops: _ops }) => {
  await openFromSiteDialog(page, 'p1');
  await makeDirty(page, 'Niet opgeslagen');
  await expect.poll(() => recoveryRecords(page), { timeout: 20_000 }).toBeGreaterThan(0);
  await page.evaluate(() => localStorage.setItem('ops-welcomeSeen', 'true'));
  page.on('dialog', (d) => { void d.accept(); });
  await page.reload();
  await waitForOps(page);

  const recovery = page.locator('[data-ops-recovery-dialog]');
  await expect(recovery).toBeVisible({ timeout: 15_000 });
  await recovery.getByRole('button', { name: /^(Restore|Herstellen)$/ }).click();
  await expect(recovery).toHaveCount(0);
  await expect.poll(() => doc(page)).toMatchObject({ siteFileId: 'p1', isDirty: true });

  await page.keyboard.press('Control+s');
  await expect.poll(() => saves(page).then((s) => s.length)).toBe(1);
  expect((await saves(page))[0]).toMatchObject({ id: 'p1', name: 'Planning.ifc', baseVersion: '2' });
  await expect(saveDialog(page)).toHaveCount(0);
  await expect.poll(() => doc(page).then((d) => d.isDirty)).toBe(false);
});

async function openToolInIframe(page: Page, options: { initialFileId?: string; lateMs?: number }): Promise<Frame> {
  await installSiteHost(page, SEED, { ...options, onlyTop: true });
  await page.route('**/site-host-test.html', (route) => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><html><body style="margin:0"><iframe id="tool" src="/" style="border:0;width:100vw;height:100vh"></iframe></body></html>',
  }));
  await page.goto('/site-host-test.html');
  await expect.poll(() => page.frames().length).toBe(2);
  const frame = page.frames().find((f) => f !== page.mainFrame())!;
  await expect.poll(() => frame.evaluate(() => window.__OPS__ !== undefined), { timeout: 15_000 }).toBe(true);
  expect(await frame.evaluate(() => 'openaecHost' in window)).toBe(false);
  const outcome = await waitForWelcomeCheck(frame);
  if (options.lateMs === undefined) expect(outcome).toBe('welkomstcontrole: overgeslagen (ingebed)');
  else await frame.evaluate(() => window.__OPS__!.store.getState().setUI({ showWelcomeDialog: false, showTourOverlay: false }));
  return frame;
}

async function refuseIndexedDbInIframe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    if (window === window.top) return;
    Object.defineProperty(IDBFactory.prototype, 'open', {
      configurable: true,
      value: () => { throw new DOMException('The user denied permission to access the database.', 'SecurityError'); },
    });
  });
}

const recoveryNotices = (tool: Tool) => tool.evaluate(() => window.__OPS__!.store.getState().ui.notifications
  .map((n) => n.messageKey).filter((key) => /recovery|autoSave/i.test(key)));

for (const [label, lateMs] of [['meteen', undefined], ['pas na het laden', 3_000]] as const) {
  test(`iframe: host op de parent (${label}) — startbestand, openen en opslaan over twee vensters`, async ({ page }) => {
    const recoveryOff: string[] = [];
    page.on('console', (message) => { if (message.text().includes('Crashherstel staat uit')) recoveryOff.push(message.text()); });
    await refuseIndexedDbInIframe(page);
    const frame = await openToolInIframe(page, { initialFileId: 'p1', lateMs });
    await expect.poll(() => doc(frame).then((d) => d.siteFileId), { timeout: 20_000 }).toBe('p1');
    expect(await doc(frame)).toMatchObject({ filePath: 'Planning.ifc', siteFileVersion: '2' });
    expect((await doc(frame)).tasks).toBeGreaterThan(0);

    await frame.locator('.ribbon-tab--file').waitFor();
    await frame.locator('.title-bar').click({ position: { x: 600, y: 10 } });
    await page.keyboard.press('Control+o');
    await expect(openDialog(frame)).toBeVisible();
    await expect(openDialog(frame).locator('[data-ops-site-file="p1"]')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(openDialog(frame)).toHaveCount(0);

    await makeDirty(frame, 'Vanuit de iframe');
    await page.keyboard.press('Control+s');
    await expect.poll(() => saves(page).then((s) => s.length)).toBe(1);
    expect((await saves(page))[0]).toEqual({
      fn: 'save', id: 'p1', name: 'Planning.ifc', baseVersion: '2', type: 'application/x-step', realm: 'other',
    });
    await expect.poll(() => doc(frame)).toMatchObject({ isDirty: false, siteFileVersion: '3' });

    await makeDirty(frame, 'Nog een wijziging');
    await page.keyboard.press('Control+s');
    await expect.poll(() => saves(page).then((s) => s.length)).toBe(2);
    await expect.poll(() => doc(frame)).toMatchObject({ isDirty: false, siteFileVersion: '4' });
    expect(recoveryOff).toHaveLength(1);
    expect(await recoveryNotices(frame)).toEqual([]);
  });
}

async function readyToolFrame(page: Page, previous: Frame | null): Promise<Frame> {
  await expect.poll(() => page.frames().some((f) => f !== page.mainFrame() && f !== previous && !f.isDetached())).toBe(true);
  const frame = page.frames().find((f) => f !== page.mainFrame() && f !== previous && !f.isDetached())!;
  await expect.poll(() => frame.evaluate(() => window.__OPS__ !== undefined).catch(() => false), { timeout: 15_000 }).toBe(true);
  await waitForWelcomeCheck(frame);
  return frame;
}

test('iframe: geen luisteraar blijft op de parent achter (iframe weg, of startbestand gevonden)', async ({ page }) => {
  const first = await openToolInIframe(page, {});
  const cdp = await page.context().newCDPSession(page);
  const readyListeners = async (): Promise<number> => {
    const { result } = await cdp.send('Runtime.evaluate', { expression: 'window' });
    const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId! });
    return listeners.filter((l) => l.type === 'openaec-host-ready').length;
  };
  await expect.poll(readyListeners).toBe(1);

  await page.evaluate(() => document.getElementById('tool')!.remove());
  await expect.poll(readyListeners).toBe(0);

  await page.evaluate(() => {
    const iframe = document.createElement('iframe');
    iframe.id = 'tool';
    iframe.src = '/';
    iframe.style.cssText = 'border:0;width:100vw;height:100vh';
    document.body.appendChild(iframe);
  });
  const second = await readyToolFrame(page, first);
  await expect.poll(readyListeners).toBe(1);
  await page.evaluate(() => {
    (window as unknown as { openaecHost: { initialFileId?: string } }).openaecHost.initialFileId = 'p1';
    window.dispatchEvent(new Event('openaec-host-ready'));
  });
  await expect.poll(() => doc(second).then((d) => d.siteFileId), { timeout: 20_000 }).toBe('p1');
  await expect.poll(readyListeners).toBe(0);
  expect((await hostCalls(page)).filter((c) => c.fn === 'open' && c.id === 'p1')).toHaveLength(1);
});

for (const [label, lateMs, shape] of [
  ['meteen', undefined, 'storage'],
  ['pas na het laden', 3_000, 'storage'],
  ['SuperCloud-vorm, pas na het laden', 3_000, 'supercloud'],
] as const) {
  test(`startbestand van de host (${label}) opent als site-bestand`, async ({ page }) => {
    await installSiteHost(page, SEED, { initialFileId: 'p1', lateMs, shape });
    await page.goto('/');
    await waitForOps(page);
    await expect.poll(() => doc(page).then((d) => d.siteFileId), { timeout: 20_000 }).toBe('p1');
    expect((await doc(page)).filePath).toBe('Planning.ifc');
    expect((await hostCalls(page)).filter((c) => c.fn === 'open')).toEqual([{ fn: 'open', id: 'p1', version: null }]);
    if (shape !== 'supercloud') return;

    expect((await doc(page)).siteFileVersion).toBe('2');
    await makeDirty(page, 'Werk in de SuperCloud');
    await page.keyboard.press('Control+s');
    await expect.poll(() => saves(page).then((s) => s.length)).toBe(1);
    expect((await saves(page))[0]).toEqual({ fn: 'save', id: 'p1', expectedVersion: 2, bytes: true });
    await expect(saveDialog(page)).toHaveCount(0);
    await expect.poll(() => doc(page)).toMatchObject({ isDirty: false, siteFileVersion: '3' });

    await otherUserSaves(page, 'p1');
    await makeDirty(page, 'Botsend werk');
    await page.keyboard.press('Control+s');
    await expect.poll(() => saves(page).then((s) => s.length)).toBe(2);
    expect((await saves(page))[1]).toEqual({ fn: 'save', id: 'p1', expectedVersion: 3, bytes: true });
    await expect.poll(() => doc(page)).toMatchObject({
      siteFileId: 'nieuw-1', filePath: 'Planning (kopie).ifc', siteFileVersion: '1', isDirty: false,
    });
    await expect(page.locator('.ops-toast').filter({ hasText: 'Planning (kopie).ifc' })).toBeVisible();
    expect(await lastNotification(page)).toMatchObject({ messageKey: 'notifications.siteSaveConflictCopy', name: 'Planning (kopie).ifc' });

    await makeDirty(page, 'Verder in de kopie');
    await page.keyboard.press('Control+s');
    await expect.poll(() => saves(page).then((s) => s.length)).toBe(3);
    expect((await saves(page))[2]).toEqual({ fn: 'save', id: 'nieuw-1', expectedVersion: 1, bytes: true });
    await expect(saveDialog(page)).toHaveCount(0);

    await page.keyboard.press('Control+Shift+s');
    await expect(saveDialog(page)).toBeVisible();
    await page.keyboard.type('Variant');
    await saveDialog(page).locator('[data-ops-site-save-confirm]').click();
    await expect(saveDialog(page)).toHaveCount(0);
    await expect.poll(() => saves(page).then((s) => s.length)).toBe(4);
    expect((await saves(page))[3]).toEqual({ fn: 'save', id: null, name: 'Variant.ifc', expectedVersion: null, bytes: true });
    await expect.poll(() => doc(page)).toMatchObject({ siteFileId: 'nieuw-2', filePath: 'Variant.ifc', isDirty: false });
  });
}

test('zonder site: Ctrl+O en Ctrl+S gaan als vanouds naar bestandskiezer en download', async ({ page, ops: _ops }) => {
  expect(await page.evaluate(() => 'openaecHost' in window)).toBe(false);

  await page.evaluate(() => {
    Reflect.deleteProperty(window, 'showOpenFilePicker');
    Reflect.deleteProperty(window, 'showSaveFilePicker');
  });
  expect(await page.evaluate(() => 'showOpenFilePicker' in window)).toBe(false);
  for (const locale of ['nl', 'en']) {
    await page.evaluate(async lang => {
      const localePath = '/src/i18n/config.ts';
      const { setLocale } = await import(/* @vite-ignore */ localePath);
      await setLocale(lang);
    }, locale);
    await page.locator('.ribbon-tab--file').click();
    await page.locator('.backstage-nav-item').filter({ hasText: /^Recent$/ }).click();
    await expect(page.locator('.backstage-title')).toHaveText(locale === 'nl' ? 'Recente projecten' : 'Recent projects');
    await expect(page.locator('[data-ops-recent-unavailable]')).toHaveText(locale === 'nl'
      ? 'Deze browser kan eerder geopende lokale bestanden niet opnieuw openen vanuit Recent. Gebruik Openen om je projectbestand opnieuw te kiezen.'
      : 'This browser cannot reopen local files from Recent. Use Open to choose your project file again.');
    await expect(page.locator('.backstage-recent-item')).toHaveCount(0);
    await page.locator('[data-ops-backstage-back]').click();
  }

  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Control+o');
  await chooser;
  await expect(openDialog(page)).toHaveCount(0);

  await page.evaluate(() => window.__OPS__!.store.getState().setProject({ name: 'Lokaal plan' }));
  await makeDirty(page, 'Taak');
  const download = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  expect((await download).suggestedFilename()).toBe('Lokaal plan.ifc');
  await expect(saveDialog(page)).toHaveCount(0);
  expect((await doc(page)).siteFileId).toBeNull();
  const warning = page.getByRole('alert').filter({ hasText: /Crashherstel is gepauzeerd|Crash recovery is paused/ });
  await expect(warning).toHaveCount(0);

  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'locks', { value: undefined });
    Reflect.deleteProperty(window, 'showSaveFilePicker');
  });
  await page.reload();
  await waitForOps(page);
  await expect(warning).toBeVisible();
  await expect(page.locator('[data-ops-recovery-dialog]')).toHaveCount(0);

  await page.evaluate(() => {
    const { notify } = window.__OPS__!.store.getState();
    for (let i = 1; i <= 4; i++) {
      notify({
        severity: 'error', messageKey: 'notifications.openFailed',
        dedupeKey: `recovery-toast-${i}`, detail: `Fout bij openen ${i}`,
      });
    }
  });
  const toasts = page.locator('.ops-toast');
  await expect(toasts).toHaveCount(3);
  await expect(toasts.locator('.ops-toast-detail')).toHaveText(['Fout bij openen 2', 'Fout bij openen 3', 'Fout bij openen 4']);
  await expect(warning).toBeVisible();
  await expect(warning).toHaveAttribute('data-ops-recovery-session-paused');
  await expect(warning.locator('[data-ops-toast-close]')).toHaveCount(0);
  await toasts.last().locator('[data-ops-toast-close]').click();
  await expect(toasts).toHaveCount(2);
  await expect(warning).toBeVisible();

  await page.evaluate(() => window.__OPS__!.store.getState().setProject({ name: 'Plan zonder crashherstel' }));
  await makeDirty(page, 'Gewijzigde taak');
  const saveAsDownload = page.waitForEvent('download');
  await page.keyboard.press('Control+Shift+s');
  expect((await saveAsDownload).suggestedFilename()).toBe('Plan zonder crashherstel.ifc');
  await expect(warning).toBeVisible();
});
