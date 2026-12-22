import { appStoreContext, command, makeMcpContext, useAppStore, test, assert, assertEq, run } from './harness';
import { runCommands } from '@/commands/runCommands';
import type { CommandContext, CommandResult, CommandOk } from '@/commands/command';

const store = useAppStore;

function makeCtx(): CommandContext {
  return makeMcpContext(appStoreContext, { expectedDocId: store.getState().activeDocumentId });
}

function call(id: string, params: unknown): Promise<CommandResult> {
  return command(id, params, makeCtx());
}

function okData(res: CommandResult): any {
  assert(res.ok, `verwachtte ok, kreeg fout: ${res.ok ? '' : res.error}`);
  return (res as CommandOk).data as any;
}

function savedProjectWithProgress(): string {
  store.getState().newProject();
  store.getState().setProject({ startDate: '2026-03-02', statusDate: '2026-03-04' });
  const id = store.getState().addTask({ name: 'Grondwerk' });
  const cur = store.getState().tasks.find((t) => t.id === id)!;
  store.getState().updateTask(id, { time: { ...cur.time, scheduleStart: '2026-03-02', scheduleDuration: 5 } });
  store.getState().runCPM();
  store.getState().setTaskProgress(id, 0.5);
  store.getState().runCPM();
  store.setState((s) => { s.isDirty = false; });
  return id;
}

test('update_tasks progress 50% → 60% maakt een opgeslagen document dirty', async () => {
  const id = savedProjectWithProgress();
  assertEq(store.getState().isDirty, false, 'voorwaarde: het document is opgeslagen');
  const eventsBefore = store.getState().historyEvents.length;

  const data = okData(await call('task.update', { updates: [{ id, progress: { completion: 60 } }] }));
  assertEq(data.updated, [id], 'de taak is bijgewerkt');
  assertEq(store.getState().tasks.find((t) => t.id === id)!.time.completion, 0.6, 'voortgang staat op 60%');
  assert(store.getState().historyEvents.length > eventsBefore, 'de wijziging is een undo-stap (voorwaarde)');
  assertEq(store.getState().isDirty, true, 'een echte voortgangswijziging hoort het document dirty te maken');
});

test('planner_command_run met alleen een voortgangsstap maakt het document ook dirty', async () => {
  const id = savedProjectWithProgress();
  const ran = await runCommands([{ command: 'task.update', params: { updates: [{ id, progress: { completion: 60 } }] } }], makeCtx());
  assert(ran.ok, `verwachtte ok, kreeg ${ran.error}`);
  assertEq(store.getState().tasks.find((t) => t.id === id)!.time.completion, 0.6, 'voortgang staat op 60%');
  assertEq(store.getState().isDirty, true, 'dezelfde commit-plek ⇒ ook via planner_command_run dirty');
});

test('een geweigerd item laat een opgeslagen document schoon', async () => {
  const id = savedProjectWithProgress();
  const res = await call('task.update', { updates: [{ id: 'bestaat-niet', progress: { completion: 60 } }] });
  assert(!res.ok && res.error.includes('bestaat-niet: '), `geweigerd: ${JSON.stringify(res)}`);
  assertEq(store.getState().tasks.find((t) => t.id === id)!.time.completion, 0.5, 'voortgang onveranderd');
  assertEq(store.getState().isDirty, false, 'niets gewijzigd ⇒ het document blijft schoon');
});

await run();
