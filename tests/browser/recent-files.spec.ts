import { readFileSync } from 'node:fs';
import { BaseDirectory } from '@tauri-apps/api/path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/ops';

const ifc = readFileSync('public/examples/10-villa-wassenaar.ifc', 'utf8');

test('Recent: leesfout meldt de reden en behoudt project en item; opnieuw proberen opent Unicode-pad',
  async ({ page, ops }, testInfo) => {
    ops.acceptError(/Failed to open recent file:/);
    const path = 'D:\\Budowy Łódź\\Zażółć gęślą jaźń.ifc';
    await page.evaluate(({ path, ifc, appDataDirectory }) => {
      const w = window as unknown as {
        __recentReadFails: boolean;
        __TAURI_INTERNALS__: {
          invoke: (cmd: string, args: { path?: string; directory?: number }) => Promise<unknown>;
        };
      };
      w.__recentReadFails = true;
      const appData = 'C:\\Users\\planner\\AppData\\Roaming\\org.openaec.planner';
      w.__TAURI_INTERNALS__ = {
        invoke: async (cmd, args) => {
          if (cmd === 'plugin:path|resolve_directory' && args.directory === appDataDirectory) return appData;
          if (cmd === 'plugin:fs|read_dir' && args.path === appData) return [];
          if (cmd !== 'plugin:fs|read_file' || args.path !== path) {
            throw new Error(`Onverwachte bestandsaanroep: ${cmd} ${args.path}`);
          }
          if (w.__recentReadFails) throw `forbidden path: ${path}`;
          return new TextEncoder().encode(`\uFEFF${ifc}`);
        },
      };
      window.__OPS__!.store.setState({ recentFiles: [{
        id: 'recent-windows', name: 'Zażółć gęślą jaźń.ifc', ref: { kind: 'path', path }, addedAt: 1,
      }] });
    }, { path, ifc, appDataDirectory: BaseDirectory.AppData });
    const snapshot = () => page.evaluate(() => {
      const s = window.__OPS__!.store.getState();
      return JSON.stringify({ active: s.activeDocumentId, documents: s.getOpenDocumentPayloads(),
        history: s.historyEvents, recentFiles: s.recentFiles });
    });
    const before = await snapshot();
    const fileTab = page.locator('.ribbon-tab').filter({ hasText: /^(File|Bestand)$/ });
    await fileTab.click();
    const recent = page.locator('.backstage-recent-item').filter({ hasText: 'Zażółć gęślą jaźń.ifc' });
    await expect(recent).toHaveCount(1);
    await recent.click();
    const error = page.locator('.ops-toast.toast-error');
    await expect(error).toContainText(/(Bestand openen mislukt|Failed to open file)/);
    await expect(error).toContainText(`forbidden path: ${path}`);
    expect(await snapshot()).toBe(before);
    await page.screenshot({ path: testInfo.outputPath('recent-leesfout.png') });
    await error.locator('[data-ops-toast-close]').click();

    await page.evaluate(() => {
      (window as unknown as { __recentReadFails: boolean }).__recentReadFails = false;
    });
    await fileTab.click();
    await expect(recent).toHaveCount(1);
    await recent.click();
    await expect.poll(() => page.evaluate(() => window.__OPS__!.store.getState().tasks.length)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.__OPS__!.store.getState().filePath)).toBe(path);
    expect(await page.evaluate(() => window.__OPS__!.store.getState().recentFiles[0].ref))
      .toEqual({ kind: 'path', path });
    await expect(error).toHaveCount(0);
    await page.evaluate(() => { delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__; });
  });

test('Recent: twee browsertabbladen delen recency en migreren zonder dubbelen of gedeeltelijke opslag',
  async ({ page, context }) => {
    const other = await context.newPage();
    const db = 'ops-recent-files';
    const store = 'recents';
    const legacy = 'open-planner-studio-recent-files';
    const modulePath = '/src/services/fileAccess/recentFiles.ts';
    const idbPath = '/src/utils/idb.ts';
    const pathFor = (name: string) => '/recents/' + name;

    await context.route('**/recent-storage-test', route => route.fulfill({ contentType: 'text/html', body: '<html lang="nl"></html>' }));
    await Promise.all([page.goto('/recent-storage-test'), other.goto('/recent-storage-test')]);
    await Promise.all([page, other].map(tab => tab.evaluate(() => { Date.now = () => 2000; })));

    const seed = (names: string[]) => page.evaluate(async ({ idbPath, db, store, names, paths }) => {
      const { openDb } = await import(/* @vite-ignore */ idbPath) as typeof import('@/utils/idb');
      const connection = await openDb(db, store);
      await new Promise<void>((resolve, reject) => {
        const tx = connection.transaction(store, 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        const recents = tx.objectStore(store);
        recents.clear();
        for (const [i, name] of names.entries()) {
          recents.put({ id: 'seed-' + i, name, ref: { kind: 'path', path: paths[i] }, addedAt: 2000 + i });
        }
      });
    }, { idbPath, db, store, names, paths: names.map(pathFor) });

    const readStored = () => page.evaluate(async ({ idbPath, db, store }) => {
      const { idbGetAll } = await import(/* @vite-ignore */ idbPath) as typeof import('@/utils/idb');
      const entries = await idbGetAll<{ id: string; name: string; addedAt: number }>(db, store);
      return entries.sort((a, b) => b.addedAt - a.addedAt).map(({ name, addedAt }) => ({ name, addedAt }));
    }, { idbPath, db, store });

    const run = (tab: Page, file: string | null, pauseSnapshot = false) => tab.evaluate(async ({ modulePath, db, store, file, path, pauseSnapshot }) => {
      const status = document.documentElement.dataset;
      delete status.recentRead;
      const original = IDBObjectStore.prototype.getAll;
      if (pauseSnapshot) {
        IDBObjectStore.prototype.getAll = function (...args) {
          const request = original.apply(this, args);
          if (this.name === store && this.transaction.db.name === db && this.transaction.mode === 'readonly') {
            IDBObjectStore.prototype.getAll = original;
            request.addEventListener('success', event => {
              const complete = request.onsuccess;
              if (!complete) return;
              event.stopImmediatePropagation();
              window.addEventListener('resume-recent-read', () => complete.call(request, event), { once: true });
              status.recentRead = 'paused';
            }, { once: true });
          }
          return request;
        };
      }
      try {
        const { addRecent, loadRecents } = await import(/* @vite-ignore */ modulePath) as typeof import('@/services/fileAccess/recentFiles');
        const entries = file ? await addRecent({ kind: 'path', path }, file) : await loadRecents();
        return entries.map(entry => entry.name);
      } finally {
        IDBObjectStore.prototype.getAll = original;
        status.recentRead = 'complete';
      }
    }, { modulePath, db, store, file, path: file ? pathFor(file) : '', pauseSnapshot });

    const withOverlappingOperation = async (firstFile: string | null, secondFile: string | null) => {
      const first = run(page, firstFile, true);
      await page.waitForFunction(() => !!document.documentElement.dataset.recentRead);
      const paused = await page.evaluate(() => document.documentElement.dataset.recentRead === 'paused');
      let second: string[];
      try {
        second = await run(other, secondFile);
      } finally {
        await page.evaluate(() => window.dispatchEvent(new Event('resume-recent-read')));
      }
      const firstResult = await first;
      return paused ? firstResult : second;
    };

    const oldNames = Array.from({ length: 10 }, (_, i) => 'Oud-' + i + '.ifc');
    await seed(oldNames);
    const lastList = await withOverlappingOperation('Eerste-tab.ifc', 'Tweede-tab.ifc');
    const stored = await readStored();
    expect.soft(stored).toHaveLength(10);
    expect.soft(new Set(stored.map(entry => entry.addedAt)).size).toBe(stored.length);
    expect.soft(stored.slice(0, 2).map(entry => entry.addedAt)).toEqual([2011, 2010]);
    expect.soft(stored.map(entry => entry.name).sort()).toEqual([...oldNames.slice(2), 'Eerste-tab.ifc', 'Tweede-tab.ifc'].sort());
    expect.soft(await run(other, null)).toEqual(lastList);

    const handleRoundtrip = await page.evaluate(async modulePath => {
      const { addRecent } = await import(/* @vite-ignore */ modulePath) as typeof import('@/services/fileAccess/recentFiles');
      const root = await navigator.storage.getDirectory();
      const firstHandle = await root.getFileHandle('Handle.ifc', { create: true });
      const [first] = await addRecent({ kind: 'handle', handle: firstHandle }, 'Handle.ifc');
      const reopenedHandle = await root.getFileHandle('Handle.ifc');
      const reopened = await addRecent({ kind: 'handle', handle: reopenedHandle }, 'Heropend.ifc', true);
      return { sameId: reopened[0].id === first.id, name: reopened[0].name, handles: reopened.filter(entry => entry.ref.kind === 'handle').length };
    }, modulePath);
    expect.soft(handleRoundtrip).toEqual({ sameId: true, name: 'Heropend.ifc', handles: 1 });

    const old = 'Bekend.ifc';
    const paths = [old, 'Legacy-A.ifc', 'Legacy-B.ifc'].map(pathFor);
    const setLegacy = () => page.evaluate(({ legacy, paths }) => localStorage.setItem(legacy, JSON.stringify(paths)), { legacy, paths });
    const getLegacy = () => page.evaluate(legacy => localStorage.getItem(legacy), legacy);
    const expectMigrated = async () => {
      expect.soft((await readStored()).map(entry => entry.name)).toEqual([old, 'Legacy-A.ifc', 'Legacy-B.ifc']);
      expect.soft(await getLegacy()).toBeNull();
    };

    await seed([old]);
    await setLegacy();
    const tabs = [page, other];
    await Promise.all(tabs.map(tab => tab.evaluate(legacy => {
      const remove = Storage.prototype.removeItem;
      Storage.prototype.removeItem = function (key) {
        if (key !== legacy) remove.call(this, key);
      };
      window.addEventListener('restore-recent-storage', () => { Storage.prototype.removeItem = remove; }, { once: true });
    }, legacy)));
    try {
      const migrations = tabs.map(tab => run(tab, null, true));
      await Promise.all(tabs.map(tab => tab.waitForFunction(() => !!document.documentElement.dataset.recentRead)));
      for (const [i, tab] of tabs.entries()) {
        await tab.evaluate(() => window.dispatchEvent(new Event('resume-recent-read')));
        await migrations[i];
      }
      expect.soft((await readStored()).map(entry => entry.name)).toEqual([old, 'Legacy-A.ifc', 'Legacy-B.ifc']);
    } finally {
      await Promise.all(tabs.map(tab => tab.evaluate(() => window.dispatchEvent(new Event('restore-recent-storage')))));
    }
    await run(page, null);
    await expectMigrated();

    for (const fail of ['getAll', 'put'] as const) {
      await seed([old]);
      await setLegacy();
      const failedRequests = await page.evaluate(async ({ modulePath, db, store, fail }) => {
        const { loadRecents } = await import(/* @vite-ignore */ modulePath) as typeof import('@/services/fileAccess/recentFiles');
        const original = IDBObjectStore.prototype[fail];
        let attempted = 0;
        let accepted = 0;
        IDBObjectStore.prototype[fail] = function (this: IDBObjectStore, ...args: unknown[]) {
          if (this.name !== store || this.transaction.db.name !== db) return Reflect.apply(original, this, args);
          if (++attempted === (fail === 'getAll' ? 1 : 2)) {
            throw new DOMException('Recent ' + fail, 'UnknownError');
          }
          const request = Reflect.apply(original, this, args);
          accepted++;
          return request;
        };
        try {
          await loadRecents();
        } finally {
          Object.assign(IDBObjectStore.prototype, { [fail]: original });
        }
        return { attempted, accepted };
      }, { modulePath, db, store, fail });
      if (fail === 'getAll') expect.soft(failedRequests.attempted).toBeGreaterThan(0);
      else expect.soft(failedRequests).toEqual({ attempted: 2, accepted: 1 });
      expect.soft((await readStored()).map(entry => entry.name)).toEqual([old]);
      expect.soft(await getLegacy()).toBe(JSON.stringify(paths));
      await run(other, null);
      await expectMigrated();
    }

    await other.close();
  });
