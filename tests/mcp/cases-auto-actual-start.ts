import { appStoreContext, makeMcpContext, useAppStore, test, assert, assertEq, run } from './harness';
import { handleMcpMessage } from '@/services/mcp/dispatcher';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import type { WorkCalendar } from '@/types/calendar';
import type { TaskTime } from '@/types/task';

const S = () => useAppStore.getState();

S().addTask({ name: 'warmup' });
S().undo();

let rpcId = 0;
async function rpc(name: string, args: unknown): Promise<any> {
  const raw = await handleMcpMessage(
    JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name: 'planner_command_run', arguments: { commands: [{ command: name, params: args }] } } }),
    makeMcpContext(appStoreContext, { expectedDocId: S().activeDocumentId }),
  );
  const parsed = JSON.parse(raw!);
  assert(parsed.result?.structuredContent, `geen structuredContent voor ${name}: ${raw}`);
  return parsed.result.structuredContent.results[0] ?? parsed.result.structuredContent;
}

type Kind = 'dag' | 'uur';
const BAND = [{ start: 480, end: 1020 }];

function setup(kind: Kind, statusDate: string): string {
  S().newProject();
  S().setProject({ startDate: '2026-06-01', statusDate });
  if (kind === 'uur') {
    S().setCalendar({
      ...S().calendar,
      workTime: { byWeekday: { 1: BAND, 2: BAND, 3: BAND, 4: BAND, 5: BAND, 6: [], 7: [] } },
    } as WorkCalendar);
  }
  const time = (days: number) => kind === 'uur'
    ? createDefaultTaskTime('2026-06-01', days * 8, 'hours')
    : createDefaultTaskTime('2026-06-01', days);
  const pre = S().addTask({ name: 'Voorganger', time: time(20) });
  const t = S().addTask({ name: 'T', time: time(5) });
  S().addSequence({ predecessorId: pre, successorId: t, type: 'FINISH_START', lagDays: 0 });
  S().runCPM();
  return t;
}

const timeOf = (id: string): TaskTime => S().tasks.find((t) => t.id === id)!.time;
const statusOf = (id: string) => S().tasks.find((t) => t.id === id)!.status;

function refusal(res: any, label: string): string {
  assert(res.ok === false && res.code === 'VALIDATION', `${label}: verwachtte VALIDATION, kreeg: ${JSON.stringify(res)}`);
  return res.error;
}

function assertAccepted(res: any, label: string): void {
  assert(res.ok === true, `${label}: tool gaf een fout: ${JSON.stringify(res)}`);
}

const SCENARIOS: readonly {
  kind: Kind; statusDate: string; finish: string; explicitStart: string; applied: { as: string; af: string };
}[] = [
  { kind: 'dag', statusDate: '2026-06-10', finish: '2026-06-09', explicitStart: '2026-06-03',
    applied: { as: '2026-06-03T07:00', af: '2026-06-10T16:00' } },
  { kind: 'uur', statusDate: '2026-06-10T12:00', finish: '2026-06-09T11:00', explicitStart: '2026-06-03T09:00',
    applied: { as: '2026-06-03T09:00', af: '2026-06-10T12:00' } },
];

for (const { kind, statusDate, finish, explicitStart, applied } of SCENARIOS) {
  function assertAskedForActualStart(res: any, t: string, before: string, label: string): void {
    const reason = refusal(res, label);
    assert(reason.includes(t) && /progress\.actualStart/.test(reason), `${label}: de reden vraagt om actualStart: ${reason}`);
    assertEq(JSON.stringify(timeOf(t)), before, `${label}: taak ongewijzigd`);
  }

  test(`${kind}: completion 100 zonder actualStart ⇒ geweigerd, de AI moet de werkelijke start meegeven`, async () => {
    const t = setup(kind, statusDate);
    const es = timeOf(t).earlyStart;
    assert(es > statusDate, `voorwaarde: vroege start (${es}) ligt ná de statusdatum (${statusDate})`);
    const before = JSON.stringify(timeOf(t));
    const res = await rpc('task.update', { updates: [{ id: t, progress: { completion: 100 } }] });
    assertAskedForActualStart(res, t, before, 'completion 100');
    assertEq(statusOf(t), 'NOT_STARTED', 'taak niet gestart');
  });

  test(`${kind}: completion 100 + actualFinish zonder actualStart ⇒ ook geweigerd (geen verzonnen start)`, async () => {
    const t = setup(kind, statusDate);
    const before = JSON.stringify(timeOf(t));
    const res = await rpc('task.update', {
      updates: [{ id: t, progress: { completion: 100, actualFinish: finish } }],
    });
    assertAskedForActualStart(res, t, before, 'completion 100 + actualFinish');
  });

  test(`${kind}: een OPGEGEVEN actualStart blijft onaangeroerd`, async () => {
    const t = setup(kind, statusDate);
    const res = await rpc('task.update', {
      updates: [{ id: t, progress: { completion: 100, actualStart: explicitStart } }],
    });
    assertAccepted(res, 'completion 100 + actualStart');
    assertEq({ as: timeOf(t).actualStart, af: timeOf(t).actualFinish }, applied,
      'opgegeven start blijft, einde = statusdatum');
  });

  test(`${kind}: opgegeven actualStart ná opgegeven actualFinish blijft geweigerd (geen stille klem)`, async () => {
    const t = setup(kind, statusDate);
    const before = JSON.stringify(timeOf(t));
    const res = await rpc('task.update', {
      updates: [{ id: t, progress: { actualStart: finish, actualFinish: explicitStart } }],
    });
    const reason = refusal(res, 'omgekeerd datumpaar');
    assert(reason.includes(t) && /before actualStart/.test(reason), `reden noemt de volgorde: ${reason}`);
    assertEq(JSON.stringify(timeOf(t)), before, 'taak ongemoeid');
  });
}

await run();
