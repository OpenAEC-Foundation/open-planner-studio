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

function refusal(res: any): string {
  assert(res && res.ok === false && res.code === 'VALIDATION', `verwachtte VALIDATION, kreeg: ${JSON.stringify(res)}`);
  return res.error;
}

function expectOk(res: any): any {
  assert(res && res.ok === true,
    `verwachtte ok=true, kreeg ok=${String(res?.ok)} code=${String(res?.code)} error=${JSON.stringify(res?.error)}`);
  return res.data;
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

test('move naar de taak waar de toewijzing al staat ⇒ niets te doen; de add in dezelfde call landt wel', async () => {
  const { a, r1, r2, asg } = await fixture();
  const res = await rpc('assignment.edit', {
    actions: [
      { action: 'move', assignmentId: asg, taskId: a },
      { action: 'add', taskId: a, resourceId: r2, unitsPerDay: 1 },
    ],
  });
  assert(res.ok, `geen fout: ${JSON.stringify(res).slice(0, 300)}`);
  const asgs = store.getState().assignments;
  assertEq(asgs.find((x) => x.id === asg)!.taskId, a, 'de bestaande toewijzing staat nog op A');
  assertEq(asgs.filter((x) => x.taskId === a && x.resourceId === r1).length, 1, 'geen dubbeltelling van r1 op A');
  assertEq(asgs.filter((x) => x.resourceId === r2).length, 1, 'r2 is toegewezen');
});

test('move naar een ANDERE taak werkt ongewijzigd', async () => {
  const { a, b, r1, asg } = await fixture();
  const res = await rpc('assignment.edit', {
    actions: [{ action: 'move', assignmentId: asg, taskId: b }],
  });
  const data = expectOk(res);
  assertEq(data.moved, [{ assignmentId: asg, taskId: b }], 'de move is gerapporteerd');
  assertEq(store.getState().assignments.find((x) => x.id === asg)!.taskId, b, 'de toewijzing staat op B');
  assertEq(store.getState().tasks.find((t) => t.id === a)!.resourceIds, [], 'resourceIds op A opgeruimd');
  assertEq(store.getState().tasks.find((t) => t.id === b)!.resourceIds, [r1], 'resourceIds op B bijgewerkt');
});

test('move naar een andere taak waar dezelfde resource al staat ⇒ geweigerd (bestaand gedrag)', async () => {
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
  const reason = refusal(res);
  assert(reason.includes(`${asg}: `) && /already assigned to task/.test(reason), `de reden noemt de dubbeltelling: ${reason}`);
  assertEq(store.getState().assignments.find((x) => x.id === asg)!.taskId, a, 'de toewijzing staat nog op A');
  assertEq(store.getState().assignments.filter((x) => x.taskId === a && x.resourceId === r2).length, 0, 'de add in dezelfde call landde niet');
});

await run();
