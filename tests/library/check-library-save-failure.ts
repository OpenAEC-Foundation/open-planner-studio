import type { CompanyLibrary } from '@/types/library';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';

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

let readFails = false;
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
        queueMicrotask(() => {
          if (!readFails) { req.onsuccess?.(); return; }
          req.error = new Error('fake-leesfout');
          req.onerror?.();
        });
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
const { normalizeLoadedLibrary, persistLibrary } = await import('@/state/slices/librarySlice');
const { createAppStore } = await import('@/state/appStore');
const { appLog } = await import('@/services/debug/appLog');

const storedLibrary = async () => normalizeLoadedLibrary(await loadLibrary() as CompanyLibrary);

async function withTimeout<T>(p: Promise<T>, ms = 250): Promise<T | 'pending-timeout'> {
  return await Promise.race([p, new Promise<'pending-timeout'>((resolve) => setTimeout(() => resolve('pending-timeout'), ms))]);
}

const before = await storedLibrary();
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

const afterFail = await storedLibrary();
assert(afterFail.companies[0]?.name === 'Oude naam BV', 'na gefaalde write: herladen geeft de oude naam terug (nu wél gemeld)');

writeMode = 'ok';
await saveLibrary(newLib);
const afterOk = await storedLibrary();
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
const afterAbort = await storedLibrary();
assert(afterAbort.companies[0]?.name === 'Nieuwe naam BV', 'round 2: de retry landt in de store (nieuwe naam teruggelezen)');

const calendar = { id: 'cal-goed', name: 'Goed', description: '', workDays: [1], workStartHour: 7, workEndHour: 16, hoursPerDay: 8, holidays: [] };
const brokenWeek = { byWeekday: { 1: [null], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] } };
const damaged = {
  companies: oldLib.companies, defaultCompanyId: 'bedrijf-oud',
  pools: { 'bedrijf-oud': { ...oldLib.pools['bedrijf-oud'], calendars: [calendar, { ...calendar, id: 'cal-stuk', name: 'Stuk', workTime: brokenWeek }] } },
};
records.set('library', { key: 'library', value: damaged });

readFails = true;
const unread = createAppStore();
await unread.getState().initLibrary();
readFails = false;
unread.getState().addCompany('Mag niet landen');
await new Promise(resolve => setTimeout(resolve, 0));
assert(records.get('library') !== undefined && (records.get('library') as { value: unknown }).value === damaged, '#1235: na een mislukte lezing blijft de opgeslagen bibliotheek onaangeroerd');
assert(unread.getState().ui.notifications.some(n => n.messageKey === 'notifications.libraryLoadFailed'), '#1235: een mislukte lezing wordt gemeld');

const opened = createAppStore();
await opened.getState().initLibrary();
assert(opened.getState().ui.notifications.some(n => n.messageKey === 'notifications.libraryItemsUnreadable' && n.params?.items === 'Stuk (Oude naam BV)'), '#1235: de melding noemt de kapotte kalender');
assert([...records].some(([key, record]) => key !== 'library' && (record as { value: unknown }).value === damaged), '#1235: het origineel blijft als kopie bewaard');
opened.getState().renameCompany('bedrijf-oud', 'Na de schade');
await new Promise(resolve => setTimeout(resolve, 0));
const reopened = createAppStore();
await reopened.getState().initLibrary();
assert(reopened.getState().pools['bedrijf-oud'].companyName === 'Na de schade', '#1235: een latere bewerking staat er na herladen nog');
assert(reopened.getState().pools['bedrijf-oud'].calendars.map(c => c.name).join() === 'Goed', '#1235: de gezonde kalender blijft');
assert(reopened.getState().ui.notifications.length === 0, '#1235: de volgende start meldt niets meer');

const pool = (id: string, extra = {}) => ({ companyId: id, companyName: id.toUpperCase(), poolVersion: 1, modifiedAt: '2026-01-01T00:00:00.000Z', calendars: [], resources: [], ...extra });
const crane = { id: 'kraan', name: 'Kraan', type: 'EQUIPMENT', description: '', maxUnits: 1 };
const week = { 1: [{ start: 480, end: 960 }], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] };
const startWith = async (value: unknown) => {
  records.clear();
  records.set('library', { key: 'library', value });
  const app = createAppStore();
  await app.getState().initLibrary();
  return { ...app.getState(), warned: app.getState().ui.notifications.some(n => n.messageKey === 'notifications.libraryItemsUnreadable'), copied: records.size === 2 };
};

for (const [what, calendars, resources] of [
  ['een weekdag null', [{ ...calendar, workTime: { byWeekday: { ...week, 1: null } } }], []],
  ['een ontbrekende weekdag', [{ ...calendar, workTime: { byWeekday: { ...week, 2: undefined } } }], []],
  ['een vakantie zonder datum', [{ ...calendar, holidays: [{ name: 'Bouwvak' }] }], []],
  ['een periode met een losse weekdag', [{ ...calendar, boundedWorkingTimes: [{ name: 'Zomer', weekdays: 1 }] }], []],
  ['werkuren null', [{ ...calendar, hoursPerDay: null }], []],
  ['een capaciteit null', [], [{ ...crane, maxUnits: null }]],
] as const) {
  const app = await startWith({ companies: [{ id: 'a', name: 'A' }], defaultCompanyId: 'a', pools: { a: pool('a', { calendars, resources }) } });
  assert(app.pools.a.calendars.length + app.pools.a.resources.length === 0 && app.warned && app.copied, `#1235: ${what} valt weg, met kopie en melding`);
}

const editorCalendar = { ...calendar, holidays: [{ name: '', startDate: '2026-05-05', endDate: '' }], workTime: { byWeekday: week } };
const fromEditor = await startWith({ companies: [{ id: 'a', name: 'A' }], defaultCompanyId: 'a', pools: { a: pool('a', { calendars: [editorCalendar], resources: [{ ...crane, costPerHour: null }] }) } });
assert(!fromEditor.warned && fromEditor.pools.a.resources.length === 1 && new CalendarEngine(fromEditor.pools.a.calendars[0]).isHoliday('2026-05-05'), '#1235: wat de kalendereditor opslaat blijft leesbaar');

for (const [what, contents] of [['leeg', {}], ['gevuld', { calendars: [calendar], resources: [crane] }]] as const) {
  const app = await startWith({ companies: [{ id: 'a', name: 'A' }, { id: null, name: 'Acme' }], defaultCompanyId: 'a', pools: { a: pool('a'), acme: pool('acme', contents) } });
  assert(app.companies.map(c => c.name).join() === 'A,ACME' && app.warned && app.copied, `#1235: een kapotte bibliotheekregel (${what}) komt terug uit haar pool, met kopie en melding`);
  assert(app.pools.acme.calendars.length + app.pools.acme.resources.length === (what === 'leeg' ? 0 : 2), `#1235: de inhoud (${what}) blijft`);
}

console.log(`library-save-failure: ${checks - fails}/${checks} groen`);
process.exit(fails > 0 ? 1 : 0);
