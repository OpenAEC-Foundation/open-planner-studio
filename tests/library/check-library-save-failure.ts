import type { CompanyLibrary } from '@/types/library';

let checks = 0; let fails = 0;
function assert(cond: boolean, msg: string): void {
  checks++;
  if (!cond) { fails++; console.log(`   XX ${msg}`); }
}

const QUOTA_MESSAGE = 'QuotaExceededError: fake-schrijffout (quota vol)';

const oldLib: CompanyLibrary = {
  companies: [{ id: 'bedrijf-oud', name: 'Oude naam BV' }],
  defaultCompanyId: 'bedrijf-oud',
  pools: {
    'bedrijf-oud': {
      companyId: 'bedrijf-oud', companyName: 'Oude naam BV', poolVersion: 1,
      modifiedAt: '2026-01-01T00:00:00.000Z', calendars: [], resources: [],
    },
  },
};

const newLib: CompanyLibrary = {
  companies: [{ id: 'bedrijf-oud', name: 'Nieuwe naam BV' }],
  defaultCompanyId: 'bedrijf-oud',
  pools: {
    'bedrijf-oud': {
      companyId: 'bedrijf-oud', companyName: 'Nieuwe naam BV', poolVersion: 2,
      modifiedAt: '2026-06-01T00:00:00.000Z', calendars: [], resources: [],
    },
  },
};

let writeMode: 'ok' | 'fail-error' | 'fail-abort' = 'fail-error';
const records = new Map<string, unknown>([['library', { key: 'library', value: oldLib }]]);

type Handler = (() => void) | null;
interface FakeRequest {
  result: unknown;
  error: unknown;
  onupgradeneeded: Handler;
  onsuccess: Handler;
  onerror: Handler;
  onblocked: Handler;
}
interface FakeTx {
  error: unknown;
  oncomplete: Handler;
  onerror: Handler;
  onabort: Handler;
  objectStore: () => { get: (key: string) => FakeRequest; put: (value: unknown) => FakeRequest };
}

function makeTx(): FakeTx {
  const tx: FakeTx = {
    error: null,
    oncomplete: null,
    onerror: null,
    onabort: null,
    objectStore: () => ({
      get: (key: string) => {
        const req: FakeRequest = { result: records.get(key), error: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
      put: (value: unknown) => {
        const req: FakeRequest = { result: undefined, error: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
        if (writeMode === 'fail-error') {
          queueMicrotask(() => {
            tx.error = new Error(QUOTA_MESSAGE);
            req.error = tx.error;
            tx.onerror?.();
          });
        } else if (writeMode === 'fail-abort') {
          queueMicrotask(() => tx.onabort?.());
        } else {
          records.set((value as { key: string }).key, value);
          queueMicrotask(() => tx.oncomplete?.());
        }
        return req;
      },
    }),
  };
  return tx;
}

const fakeDb = {
  objectStoreNames: { contains: () => true },
  createObjectStore: () => ({}),
  transaction: (_store: string) => makeTx(),
  close: () => {},
  onversionchange: null as Handler,
};

const g = globalThis as unknown as { indexedDB?: unknown };
g.indexedDB = {
  open: () => {
    const req: FakeRequest = { result: fakeDb, error: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
    queueMicrotask(() => {
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};

const { loadLibrary, saveLibrary } = await import('@/services/library/libraryStore');
const { persistLibrary } = await import('@/state/slices/librarySlice');
const { appLog } = await import('@/services/debug/appLog');

async function withTimeout<T>(p: Promise<T>, ms = 250): Promise<T | 'pending-timeout'> {
  return await Promise.race([p, new Promise<'pending-timeout'>((resolve) => setTimeout(() => resolve('pending-timeout'), ms))]);
}

const before = await loadLibrary();
assert(before.companies[0]?.name === 'Oude naam BV', 'fake IDB: loadLibrary leest de ge-seede oude record');

let saveErr: Error | undefined;
try { await saveLibrary(newLib); } catch (err) { saveErr = err as Error; }
assert(!!saveErr && saveErr.message.includes('quota'), 'saveLibrary (default browser-save-pad) reject met de IDB-schrijffout');

let notification: { severity: string; messageKey: string; detail?: string; dedupeKey?: string } | undefined;
await persistLibrary(() => ({
  ...newLib,
  libraryLoaded: true,
  notify: (input) => { notification = input; },
}));
assert(notification?.severity === 'error', 'review #1544: gefaalde web-save meldt een fout aan de gebruiker (ADR 0170)');
assert(notification?.messageKey === 'notifications.librarySaveFailed', 'review #1544: melding noemt librarySaveFailed');
assert(!!notification?.detail && notification.detail.includes('quota'), 'review #1544: detail draagt de technische oorzaak van de IDB-fout');
assert(notification?.dedupeKey === 'library-save', 'review #1544: dedupeKey library-save blijft');

const logHit = appLog.snapshot().find(e => e.level === 'error' && e.channel === 'library' && e.text.includes('saveLibrary faalde'));
assert(!!logHit && logHit.text.includes('quota'), 'review #1544: debug-log slikt de gefaalde saveLibrary niet stil');

const afterFail = await loadLibrary();
assert(afterFail.companies[0]?.name === 'Oude naam BV', 'na gefaalde write: herladen geeft de oude naam terug (nu wél gemeld)');

writeMode = 'ok';
await saveLibrary(newLib);
const afterOk = await loadLibrary();
assert(afterOk.companies[0]?.name === 'Nieuwe naam BV', 'controle: bij een slaande write landt de nieuwe naam wél');

notification = undefined;
await persistLibrary(() => ({
  ...newLib,
  libraryLoaded: true,
  notify: (input) => { notification = input; },
}));
assert(notification === undefined, 'controle: slaande save via het default pad meldt niets');

writeMode = 'fail-abort';
const abortErr = await withTimeout(saveLibrary(newLib).then(() => null, (err) => err as Error));
assert(abortErr instanceof Error && !!abortErr.message && abortErr.message.includes('afgebroken'), 'round 2: commit-time abort (alleen tx.onabort, tx.error null) reject saveLibrary met fallback-Error');

let abortNotification: { severity: string; messageKey: string; detail?: string; dedupeKey?: string } | undefined;
const persistAbort = await withTimeout(persistLibrary(() => ({
  ...newLib,
  libraryLoaded: true,
  notify: (input) => { abortNotification = input; },
})));
assert(persistAbort !== 'pending-timeout', 'round 2: persistLibrary rondt af bij commit-time abort (queue niet gestald)');
assert(abortNotification?.severity === 'error', 'round 2: commit-time abort meldt een fout aan de gebruiker');
assert(abortNotification?.messageKey === 'notifications.librarySaveFailed', 'round 2: melding noemt librarySaveFailed');
assert(!!abortNotification?.detail && abortNotification.detail.includes('afgebroken') && abortNotification.detail !== 'null', 'round 2: detail is de niet-null fallback-cause, geen "null"-detail');

const abortLog = appLog.snapshot().filter(e => e.level === 'error' && e.channel === 'library' && e.text.includes('saveLibrary faalde')).pop();
assert(!!abortLog && abortLog.text.includes('afgebroken') && !abortLog.text.endsWith('null'), 'round 2: debug-log bij commit-time abort draagt de fallback-cause, geen null');

writeMode = 'ok';
const retry = await withTimeout(saveLibrary(newLib));
assert(retry !== 'pending-timeout', 'round 2: een ná de commit-abort gequeueerde save loopt door (queue niet gestald)');
const afterAbort = await loadLibrary();
assert(afterAbort.companies[0]?.name === 'Nieuwe naam BV', 'round 2: de retry landt in de store (nieuwe naam teruggelezen)');

console.log(`library-save-failure: ${checks - fails}/${checks} groen`);
process.exit(fails > 0 ? 1 : 0);
