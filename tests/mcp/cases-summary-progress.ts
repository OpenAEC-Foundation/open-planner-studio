import { appStoreContext, command, makeMcpContext, useAppStore, test, assert, assertEq, run } from './harness';
import type { CommandOk } from '@/commands/command';

const S = () => useAppStore.getState();

async function callOk(name: string, args: unknown = {}): Promise<any> {
  const res = await command(name, args);
  assert(res.ok, `tool ${name} gaf een fout: ${res.ok ? '' : res.error}`);
  return (res as CommandOk).data;
}

function setup() {
  S().newProject();
  S().setProject({ startDate: '2026-03-02', statusDate: '2026-03-31' });
  const P = S().addTask({ name: 'Fase' });
  const leaf = (name: string, dur: number) => {
    const id = S().addTask({ name, parentId: P });
    const t = S().tasks.find(x => x.id === id)!;
    S().updateTask(id, { time: { ...t.time, scheduleDuration: dur } });
    return id;
  };
  const A = leaf('A', 5);
  const B = leaf('B', 15);
  const p = S().tasks.find(x => x.id === P)!;
  S().updateTask(P, { status: 'STARTED', time: { ...p.time, completion: 0.62 } });
  S().runCPM();
  return { P, A, B };
}

test('get_task op een fase toont de afgeleide, duurgewogen voortgang', async () => {
  const { P, A, B } = setup();
  S().setTaskProgress(A, 1);
  S().setTaskProgress(B, 0.2);
  S().runCPM();
  const data = await callOk('task.get', { taskId: P });
  assertEq(data.progress.completion, 40, 'fase-voortgang = 40% (afgeleid)');
  assertEq(data.status, 'STARTED', 'fase-status = STARTED');
});

test('list_tasks(status: COMPLETED) vindt een fase waarvan alle bladen klaar zijn', async () => {
  const { P, A, B } = setup();
  S().setTaskProgress(A, 1);
  S().setTaskProgress(B, 1);
  S().runCPM();
  const detail = await callOk('task.get', { taskId: P });
  assertEq(detail.progress.completion, 100, 'fase-voortgang = 100%');
  assertEq(detail.status, 'COMPLETED', 'fase-status = COMPLETED');
  const listed = await callOk('task.list', { status: 'COMPLETED' });
  const ids = (listed.tasks as { id: string }[]).map(t => t.id);
  assert(ids.includes(P), `fase ontbreekt in list_tasks(COMPLETED): ${JSON.stringify(ids)}`);
});

test('get_task op een fase toont de afgeleide werkelijke datums (vroegste start; einde pas als alles klaar is)', async () => {
  const { P, A, B } = setup();
  assert(S().setActualStart(A, '2026-03-03'), 'fixture: start A');
  assert(S().setActualFinish(A, '2026-03-06'), 'fixture: einde A');
  assert(S().setActualStart(B, '2026-03-05'), 'fixture: start B');
  S().runCPM();
  let data = await callOk('task.get', { taskId: P });
  assertEq(data.progress.actualStart, '2026-03-03T07:00', 'fase-actualStart = de vroegste van de bladen');
  assertEq(data.progress.actualFinish, undefined, 'geen fase-actualFinish zolang B nog loopt');
  assert(S().setActualFinish(B, '2026-03-20'), 'fixture: einde B');
  S().runCPM();
  data = await callOk('task.get', { taskId: P });
  assertEq(data.progress.actualFinish, '2026-03-20T16:00', 'alle bladen klaar ⇒ fase-actualFinish = het laatste einde');
  assertEq(data.status, 'COMPLETED', 'en de fase is COMPLETED');
});

test('update_tasks: werkelijke datums op een fase ⇒ geweigerd met uitleg, fase ongemoeid', async () => {
  const { P, A } = setup();
  assert(S().setActualStart(A, '2026-03-04'), 'fixture: start A');
  S().runCPM();
  const ctx = makeMcpContext(appStoreContext, { expectedDocId: S().activeDocumentId });
  const res = await command('task.update', { updates: [{ id: P, progress: { actualStart: '2026-03-02' } }] }, ctx);
  assert(!res.ok && res.code === 'VALIDATION', `de call wordt geweigerd: ${JSON.stringify(res)}`);
  const error = res.ok ? '' : res.error;
  assert(error.includes(P) && /actual dates/.test(error) && /leaf tasks/.test(error),
    `de fout noemt de fase en dat werkelijke datums uit de bladtaken komen: ${error}`);
  const phase = S().tasks.find(t => t.id === P)!;
  assertEq(phase.time.actualStart, '2026-03-04T07:00', 'de fase houdt haar afgeleide start');
});

await run();
