import { appStoreContext, makeMcpContext, useAppStore, test, assert, assertEq, run } from './harness';
import { handleMcpMessage } from '@/services/mcp/dispatcher';
import type { CommandContext } from '@/commands/command';

const store = useAppStore;

store.getState().addTask({ name: 'warmup' });
store.getState().undo();

function makeCtx(): CommandContext {
  return makeMcpContext(appStoreContext, { expectedDocId: store.getState().activeDocumentId });
}

async function rpc(name: string, args: unknown): Promise<any> {
  const raw = await handleMcpMessage(
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'planner_command_run', arguments: { commands: [{ command: name, params: args }] } } }),
    makeCtx(),
  );
  const msg = JSON.parse(raw);
  assert(msg.result, `verwachtte een JSON-RPC-result, kreeg: ${raw.slice(0, 300)}`);
  return msg.result.structuredContent.results[0] ?? msg.result.structuredContent;
}

async function runAll(commands: { command: string; params: unknown }[]): Promise<any> {
  const raw = await handleMcpMessage(
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'planner_command_run', arguments: { commands } } }),
    makeCtx(),
  );
  return JSON.parse(raw).result.structuredContent;
}

function expectOk(res: any): any {
  assert(res && res.ok === true,
    `verwachtte ok=true, kreeg ok=${String(res?.ok)} code=${String(res?.code)} error=${JSON.stringify(res?.error)}`);
  return res.data;
}

function undoLen(): number {
  return store.getState().historyEvents.filter((event) => event.state === 'applied').length;
}

function addTask(name: string): string {
  const id = store.getState().addTask({ name });
  const t = store.getState().tasks.find((x) => x.id === id)!;
  store.getState().updateTask(id, { time: { ...t.time, scheduleDuration: 5 } });
  return id;
}

async function fixture(): Promise<{ a: string; b: string; r1: string; r2: string; asg: string }> {
  store.getState().newProject();
  const a = addTask('A');
  const b = addTask('B');
  const r1 = store.getState().addResource({ name: 'Timmerman', type: 'LABOR', description: '', maxUnits: 2 });
  const r2 = store.getState().addResource({ name: 'Kraan', type: 'EQUIPMENT', description: '', maxUnits: 1 });
  const data = expectOk(await rpc('assignment.edit', {
    actions: [{ action: 'add', taskId: a, resourceId: r1, unitsPerDay: 1 }],
  }));
  const asg = data.added[0].assignmentId as string;
  assert(typeof asg === 'string' && asg.length > 0, 'testvoorwaarde: de toewijzing bestaat');
  return { a, b, r1, r2, asg };
}

test('move naar de taak waar de toewijzing al staat ⇒ zacht geweigerd; add in dezelfde call WEL toegepast', async () => {
  const { a, r1, r2, asg } = await fixture();
  const before = undoLen();

  const res = await rpc('assignment.edit', {
    actions: [
      { action: 'move', assignmentId: asg, taskId: a },
      { action: 'add', taskId: a, resourceId: r2, unitsPerDay: 1 },
    ],
  });
  const data = expectOk(res);

  assertEq(data.added.length, 1, 'de geldige add is toegepast');
  assertEq(data.moved, [], 'de move is niet uitgevoerd');
  const rej: { id: string; reason: string }[] = res.itemRejections ?? [];
  assertEq(rej.length, 1, 'precies één zachte weigering');
  assertEq(rej[0].id, asg, 'de weigering hangt aan het assignmentId');
  assert(/is already on task/.test(rej[0].reason), `de reden zegt dat hij al op de taak staat: ${rej[0].reason}`);
  assert(!/draft\./.test(rej[0].reason), 'geen interne draft.-tekst in de reden');

  const asgs = store.getState().assignments;
  assertEq(asgs.find((x) => x.id === asg)!.taskId, a, 'de bestaande toewijzing staat nog op A');
  assertEq(asgs.filter((x) => x.taskId === a && x.resourceId === r1).length, 1, 'geen dubbeltelling van r1 op A');
  assertEq(asgs.filter((x) => x.taskId === a && x.resourceId === r2).length, 1, 'r2 staat op A');
  assertEq(undoLen(), before + 1, 'één undo-stap voor de hele call');
});

test('planner_command_run: move naar dezelfde taak ⇒ zacht geweigerd; add en volgend command blijven staan', async () => {
  const { a, b, r1, r2, asg } = await fixture();
  const before = undoLen();

  const ran = await runAll([
    {
      command: 'assignment.edit',
      params: {
        actions: [
          { action: 'move', assignmentId: asg, taskId: a },
          { action: 'add', taskId: a, resourceId: r2, unitsPerDay: 1 },
        ],
      },
    },
    { command: 'assignment.edit', params: { actions: [{ action: 'add', taskId: b, resourceId: r2, unitsPerDay: 1 }] } },
  ]);
  assert(ran.ok === true, `run gaf een fout: ${JSON.stringify(ran)}`);

  const reasons = (ran.results[0].itemRejections as { id: string; reason: string }[]);
  assertEq(reasons.length, 1, 'precies één deel-weigering in het eerste command');
  assertEq(ran.results[1].itemRejections ?? [], [], 'geen weigering in het tweede command');
  assertEq(reasons[0].id, asg, 'de weigering hangt aan het assignmentId');
  assert(/is already on task/.test(reasons[0].reason), `de reden zegt dat hij al op de taak staat: ${reasons[0].reason}`);
  assert(!/draft\./.test(reasons[0].reason), 'geen interne draft.-tekst in de reden');

  const asgs = store.getState().assignments;
  assertEq(asgs.find((x) => x.id === asg)!.taskId, a, 'de bestaande toewijzing staat nog op A');
  assertEq(asgs.filter((x) => x.taskId === a && x.resourceId === r1).length, 1, 'geen dubbeltelling van r1 op A');
  assertEq(asgs.filter((x) => x.taskId === a && x.resourceId === r2).length, 1, 'de add uit command 1 is toegepast');
  assertEq(asgs.filter((x) => x.taskId === b && x.resourceId === r2).length, 1, 'command 2 is toegepast');
  assertEq(undoLen(), before + 2, 'één undo-stap per command');
});

test('move naar een ANDERE taak werkt ongewijzigd', async () => {
  const { a, b, r1, asg } = await fixture();
  const res = await rpc('assignment.edit', {
    actions: [{ action: 'move', assignmentId: asg, taskId: b }],
  });
  const data = expectOk(res);
  assertEq(data.moved, [{ assignmentId: asg, taskId: b }], 'de move is gerapporteerd');
  assertEq(res.itemRejections ?? [], [], 'geen weigering');
  assertEq(store.getState().assignments.find((x) => x.id === asg)!.taskId, b, 'de toewijzing staat op B');
  assertEq(store.getState().tasks.find((t) => t.id === a)!.resourceIds, [], 'resourceIds op A opgeruimd');
  assertEq(store.getState().tasks.find((t) => t.id === b)!.resourceIds, [r1], 'resourceIds op B bijgewerkt');
});

test('move naar een andere taak waar dezelfde resource al staat ⇒ zacht geweigerd (bestaand gedrag)', async () => {
  const { a, b, r1, r2, asg } = await fixture();
  expectOk(await rpc('assignment.edit', {
    actions: [{ action: 'add', taskId: b, resourceId: r1, unitsPerDay: 1 }],
  }));

  const res = await rpc('assignment.edit', {
    actions: [
      { action: 'move', assignmentId: asg, taskId: b },
      { action: 'add', taskId: a, resourceId: r2, unitsPerDay: 1 },
    ],
  });
  const data = expectOk(res);
  assertEq(data.moved, [], 'de move is niet uitgevoerd');
  assertEq(data.added.length, 1, 'de add in dezelfde call is toegepast');
  const rej: { id: string; reason: string }[] = res.itemRejections ?? [];
  assertEq(rej.length, 1, 'precies één zachte weigering');
  assert(/already assigned to task/.test(rej[0].reason), `de reden noemt de dubbeltelling: ${rej[0].reason}`);
  assertEq(store.getState().assignments.find((x) => x.id === asg)!.taskId, a, 'de toewijzing staat nog op A');
});

await run();
