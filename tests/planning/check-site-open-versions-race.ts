import { createLatestRequestGuard } from '@/utils/latestRequest';

let failures = 0;
function check(name: string, cond: boolean): void {
  if (cond) console.log(`ok ${name}`);
  else { failures += 1; console.log(`XX ${name}`); }
}
function eq(name: string, actual: unknown, expected: unknown): void {
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  check(same ? name : `${name}: kreeg ${JSON.stringify(actual)}, verwacht ${JSON.stringify(expected)}`, same);
}
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const flush = async () => { await tick(); await tick(); await tick(); };

type Loaded =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; items: string[] };

interface Pending<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(err: unknown): void;
}
function pending<T>(): Pending<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function createFakeSiteHost() {
  const calls: string[] = [];
  const waiting: Pending<string[]>[] = [];
  return {
    calls,
    waiting,
    versions(id: string): Promise<string[]> {
      calls.push(id);
      const p = pending<string[]>();
      waiting.push(p);
      return p.promise;
    },
  };
}

type Host = ReturnType<typeof createFakeSiteHost>;

function createSiteOpenVersions(host: Host, guarded: boolean) {
  const guard = createLatestRequestGuard<string>();
  let versions: Record<string, Loaded> = {};
  const toggleVersions = (id: string) => {
    if (versions[id]) {
      if (guarded) guard.end(id);
      const next = { ...versions };
      delete next[id];
      versions = next;
      return;
    }
    const token = guard.begin(id);
    versions = { ...versions, [id]: { status: 'loading' } };
    void host.versions(id).then(
      (items) => {
        if (guarded && !guard.isActive(id, token)) return;
        versions = versions[id] ? { ...versions, [id]: { status: 'ready', items } } : versions;
      },
      (err: unknown) => {
        if (guarded && !guard.isActive(id, token)) return;
        const message = err instanceof Error ? err.message : String(err);
        versions = versions[id] ? { ...versions, [id]: { status: 'error', message } } : versions;
      },
    );
  };
  return { get: () => versions, toggleVersions };
}

const guard = createLatestRequestGuard<string>();
const t1 = guard.begin('a');
const t2 = guard.begin('a');
check('guard: eerste token van dezelfde sleutel is na een nieuwe begin inactief', !guard.isActive('a', t1));
check('guard: nieuwste token is actief', guard.isActive('a', t2));
const tb = guard.begin('b');
check('guard: andere sleutel heeft een eigen token', guard.isActive('b', tb) && !guard.isActive('b', t1));
guard.end('a');
check('guard: na end is geen enkel token van de sleutel actief', !guard.isActive('a', t1) && !guard.isActive('a', t2));
check('guard: end raakt de andere sleutel niet', guard.isActive('b', tb));

{
  const host = createFakeSiteHost();
  const dialog = createSiteOpenVersions(host, false);
  dialog.toggleVersions('p1');
  dialog.toggleVersions('p1');
  dialog.toggleVersions('p1');
  eq('scenario: expand/sluit/expand deed twee host-calls', host.calls, ['p1', 'p1']);
  host.waiting[1].resolve(['v3', 'v2']);
  await flush();
  eq('scenario: nieuwere response wordt toegepast', dialog.get().p1, { status: 'ready', items: ['v3', 'v2'] });
  host.waiting[0].resolve(['v1']);
  await flush();
  eq('scenario ZONDER guard overschrijft de late oudere response (race gereproduceerd)', dialog.get().p1, { status: 'ready', items: ['v1'] });
}

{
  const host = createFakeSiteHost();
  const dialog = createSiteOpenVersions(host, true);
  dialog.toggleVersions('p1');
  eq('A1 expand zet de rij op loading', dialog.get().p1, { status: 'loading' });
  dialog.toggleVersions('p1');
  check('A2 collapse verwijdert de rij', dialog.get().p1 === undefined);
  dialog.toggleVersions('p1');
  eq('A3 her-expand zet de rij opnieuw op loading', dialog.get().p1, { status: 'loading' });
  eq('A4 twee versies-calls naar de host', host.calls, ['p1', 'p1']);
  host.waiting[1].resolve(['v3', 'v2']);
  await flush();
  eq('A5 de nieuwere response wordt toegepast', dialog.get().p1, { status: 'ready', items: ['v3', 'v2'] });
  host.waiting[0].resolve(['v1']);
  await flush();
  eq('A6 de late oudere response overschrijft NIET', dialog.get().p1, { status: 'ready', items: ['v3', 'v2'] });
}

{
  const host = createFakeSiteHost();
  const dialog = createSiteOpenVersions(host, true);
  dialog.toggleVersions('p1');
  dialog.toggleVersions('p1');
  dialog.toggleVersions('p1');
  host.waiting[1].reject(new Error('kapot'));
  await flush();
  eq('B1 fout van de actieve request wordt toegepast', dialog.get().p1, { status: 'error', message: 'kapot' });
  host.waiting[0].resolve(['v1']);
  await flush();
  eq('B2 late succes van de verdrongen request overschrijft de fout NIET', dialog.get().p1, { status: 'error', message: 'kapot' });
}

{
  const host = createFakeSiteHost();
  const dialog = createSiteOpenVersions(host, true);
  dialog.toggleVersions('p1');
  dialog.toggleVersions('p1');
  host.waiting[0].resolve(['v1']);
  await flush();
  check('C1 dicht geklapt tijdens het laden: response wordt niet meer weggeschreven', dialog.get().p1 === undefined);
  dialog.toggleVersions('p1');
  host.waiting[1].resolve(['v2', 'v1']);
  await flush();
  eq('C2 her-open toont de nieuwe lijst', dialog.get().p1, { status: 'ready', items: ['v2', 'v1'] });
}

{
  const host = createFakeSiteHost();
  const dialog = createSiteOpenVersions(host, true);
  dialog.toggleVersions('p1');
  dialog.toggleVersions('p2');
  host.waiting[1].resolve(['p2-v2']);
  host.waiting[0].resolve(['p1-v2', 'p1-v1']);
  await flush();
  eq('D1 twee bestanden hebben elk hun eigen actieve request', dialog.get(), {
    p1: { status: 'ready', items: ['p1-v2', 'p1-v1'] },
    p2: { status: 'ready', items: ['p2-v2'] },
  });
  dialog.toggleVersions('p1');
  check('D2 collapse van p1 raakt p2 niet', dialog.get().p2?.status === 'ready' && dialog.get().p1 === undefined);
}

if (failures === 0) console.log('OK #1470: SiteOpenDialog versie-lijst race — alles groen');
else console.log(`XX #1470: SiteOpenDialog versie-lijst race — ${failures} rood`);
process.exit(failures === 0 ? 0 : 1);
