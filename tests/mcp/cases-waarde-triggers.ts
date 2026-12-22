import { appStoreContext, makeMcpContext, useAppStore, test, assert, assertEq, run, type CommandContextOverrides } from './harness';
import { handleMcpMessage } from '@/services/mcp/dispatcher';
import { mcpTransactions } from '@/state/mcpTransaction';
import type { CommandContext } from '@/commands/command';
import type { TaskSplitGap } from '@/types/task';

const store = useAppStore;
const S = () => store.getState();

S().addTask({ name: 'warmup' });
S().undo();

function makeCtx(overrides: CommandContextOverrides = {}): CommandContext {
  return makeMcpContext(appStoreContext, { expectedDocId: S().activeDocumentId, ...overrides });
}

async function rpc(name: string, args: unknown): Promise<any> {
  const raw = await handleMcpMessage(
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'planner_command_run', arguments: { commands: [{ command: name, params: args }] } } }),
    makeCtx(),
  );
  const msg = JSON.parse(raw);
  assert(msg.result, `verwachtte een JSON-RPC-result, kreeg: ${raw.slice(0, 200)}`);
  return msg.result.structuredContent.results[0] ?? msg.result.structuredContent;
}

function okResult(res: any): any {
  assert(res && res.ok === true, `verwachtte ok, kreeg: ${JSON.stringify(res).slice(0, 300)}`);
  return res;
}

const IMPORT_SPLIT: TaskSplitGap = { afterMinutes: 480, gapMinutes: 480 };
const LEVELING_GAP: TaskSplitGap = { afterMinutes: 1440, gapMinutes: 480, source: 'leveling' };
const STEERING_LOST = 'notifications.mppTimephasedSteeringLost';

type Layer = 'laag3' | 'laag4';

async function freshTask(layer: Layer): Promise<string> {
  S().newProject();
  S().setProject({ startDate: '2026-06-01' });
  const created = okResult(await rpc('task.add', {
    tasks: [{ tempId: 'tmp-t', name: 'Metselwerk', duration: 5, constraint: { type: 'SNET', date: '2026-06-01' } }],
  }));
  const id: string = created.data.created['tmp-t'];
  store.setState((s) => {
    const t = s.tasks.find((x) => x.id === id)!;
    if (layer === 'laag3') {
      t.timephasedFinishFloor = '2026-06-05T17:00';
      t.timephasedStartAnchor = '2026-06-01T08:00';
    } else {
      t.timephasedDurationWalks = [{ anchor: '2026-06-01T08:00', resourceCalendarId: s.calendar.id, workMinutes: 900 }];
    }
    t.splitGaps = [IMPORT_SPLIT, LEVELING_GAP];
    s.ui.notifications = [];
  });
  return id;
}

const task = (id: string) => S().tasks.find((t) => t.id === id)!;
const steeringOf = (id: string) => ({
  floor: task(id).timephasedFinishFloor ?? null,
  anchor: task(id).timephasedStartAnchor ?? null,
  walks: task(id).timephasedDurationWalks?.length ?? 0,
});

for (const layer of ['laag3', 'laag4'] as const) {
  test(`${layer}: task.update met exact de huidige duur laat de sturing en de nivelleergaten staan`, async () => {
    const id = await freshTask(layer);
    const before = steeringOf(id);
    assertEq(task(id).time.scheduleDuration, 5, 'opzet: duur 5');
    const res = okResult(await rpc('task.update', { updates: [{ id, fields: { duration: 5 } }] }));
    assertEq(res.envelope.timephasedGuidanceLost, undefined, 'geen timephasedGuidanceLost in de envelop');
    assertEq(steeringOf(id), before, 'MSP-sturing blijft');
    assertEq(task(id).splitGaps, [IMPORT_SPLIT, LEVELING_GAP], 'importsplit én nivelleergat blijven');
    assertEq(S().ui.notifications.map((n) => n.messageKey), [], 'geen K8a-melding');
  });

  test(`${layer}: task.update met een ándere duur ontkoppelt zoals altijd`, async () => {
    const id = await freshTask(layer);
    const res = okResult(await rpc('task.update', { updates: [{ id, fields: { duration: 9 } }] }));
    assertEq(res.envelope.timephasedGuidanceLost, 1, 'timephasedGuidanceLost === 1');
    assertEq(steeringOf(id), { floor: null, anchor: null, walks: 0 }, 'MSP-sturing losgelaten');
    assertEq(task(id).splitGaps, [IMPORT_SPLIT], 'nivelleergat gewist, importsplit blijft');
    assertEq(S().ui.notifications.map((n) => n.messageKey), [STEERING_LOST], 'K8a-melding');
  });
}

test('task.update met dezelfde constraint laat het nivelleergat staan; een andere wist het', async () => {
  const id = await freshTask('laag3');
  const same = okResult(await rpc('task.update', {
    updates: [{ id, fields: { constraint: { date: '2026-06-01', type: 'SNET' } } }],
  }));
  assertEq(same.envelope.timephasedGuidanceLost, undefined, 'geen timephasedGuidanceLost');
  assertEq(task(id).splitGaps, [IMPORT_SPLIT, LEVELING_GAP], 'ongewijzigde constraint: gaten blijven');
  okResult(await rpc('task.update', {
    updates: [{ id, fields: { constraint: { type: 'SNET', date: '2026-06-03' } } }],
  }));
  assertEq(task(id).splitGaps, [IMPORT_SPLIT], 'andere constraint: nivelleergat gewist');
  assertEq(steeringOf(id).floor, '2026-06-05T17:00', 'een constraint is geen Z8-trigger: laag 3 blijft');
});

const cleanDoc = (): void => { store.setState((s) => { s.isDirty = false; }); };

test('task.update met alleen de huidige waarden laat het document ongewijzigd', async () => {
  const id = await freshTask('laag3');
  S().runCPM();
  const payloads: Record<string, unknown>[] = [
    { duration: 5 },
    { name: 'Metselwerk' },
    { constraint: { date: '2026-06-01', type: 'SNET' } },
    { duration: 5, name: 'Metselwerk', constraint: { type: 'SNET', date: '2026-06-01' } },
  ];
  for (const fields of payloads) {
    cleanDoc();
    const before = JSON.stringify(task(id));
    const res = okResult(await rpc('task.update', { updates: [{ id, fields }] }));
    assertEq(res.data.updated, [id], `${JSON.stringify(fields)}: het item telt als verwerkt`);
    assertEq(S().isDirty, false, `${JSON.stringify(fields)}: document niet gewijzigd`);
    assertEq(JSON.stringify(task(id)), before, `${JSON.stringify(fields)}: taak onveranderd`);
  }
  cleanDoc();
  okResult(await rpc('task.update', { updates: [{ id, fields: { name: 'Metselwerk 1e verdieping' } }] }));
  assertEq(S().isDirty, true, 'echte naamwijziging: document gewijzigd');
});

test('draft.updateTaskFields met de huidige waarden: geen isDirty; een echte wijziging wel', () => {
  S().newProject();
  const id = S().addTask({ name: 'Draft-taak' });
  cleanDoc();
  const t = task(id);
  const res = mcpTransactions.run(() => {
    mcpTransactions.draft.updateTaskFields(id, { name: t.name, time: { ...t.time } });
  });
  assert(res.ok, 'transactie hoort te slagen');
  assertEq(S().isDirty, false, 'updateTaskFields met de huidige naam en tijd: document niet gewijzigd');
  const changed = mcpTransactions.run(() => { mcpTransactions.draft.updateTaskFields(id, { name: 'Andere naam' }); });
  assert(changed.ok, 'transactie hoort te slagen');
  assertEq(S().isDirty, true, 'updateTaskFields met een nieuwe naam: document gewijzigd');
});

test('progress met de huidige waarde laat het nivelleergat staan; een andere waarde wist het', async () => {
  const id = await freshTask('laag3');
  store.setState((s) => { s.project.statusDate = '2026-06-03'; });
  okResult(await rpc('task.update', { updates: [{ id, progress: { completion: 50 } }] }));
  store.setState((s) => { s.tasks.find((x) => x.id === id)!.splitGaps = [IMPORT_SPLIT, LEVELING_GAP]; });
  S().runCPM();
  const actualStart = task(id).time.actualStart;
  assert(!!actualStart, 'opzet: 50% met afgeleide actualStart');

  for (const progress of [{ completion: 50 }, { actualStart }, { completion: 50, actualStart }]) {
    const before = JSON.stringify(task(id));
    const res = okResult(await rpc('task.update', { updates: [{ id, progress }] }));
    assertEq(res.data.updated, [id], `${JSON.stringify(progress)}: het item telt als verwerkt`);
    assertEq(task(id).splitGaps, [IMPORT_SPLIT, LEVELING_GAP], `${JSON.stringify(progress)}: nivelleergat blijft`);
    assertEq(JSON.stringify(task(id)), before, `${JSON.stringify(progress)}: taak onveranderd`);
  }

  okResult(await rpc('task.update', { updates: [{ id, progress: { completion: 60 } }] }));
  assertEq(task(id).time.completion, 0.6, 'echte voortgang: 60%');
  assertEq(task(id).splitGaps, [IMPORT_SPLIT], 'echte voortgang: nivelleergat gewist, importsplit blijft');
});

await run();
