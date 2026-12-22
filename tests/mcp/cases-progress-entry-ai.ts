import { appStoreContext, makeMcpContext, useAppStore, test, assert, assertEq, run } from './harness';
import { handleMcpMessage } from '@/services/mcp/dispatcher';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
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

const timeOf = (id: string): TaskTime => S().tasks.find((t) => t.id === id)!.time;
function refusal(res: any): string {
  assert(res.ok === false && res.code === 'VALIDATION', `verwachtte VALIDATION, kreeg: ${JSON.stringify(res)}`);
  return res.error;
}
function accepted(res: any): void {
  assert(res.ok === true, `verwachtte ok, kreeg: ${JSON.stringify(res)}`);
}

function setup(statusDate: string | undefined): { V: string; L: string; M: string } {
  S().newProject();
  S().setProject({ startDate: '2026-06-01', ...(statusDate ? { statusDate } : {}) });
  const V = S().addTask({ name: 'Vroeg', time: createDefaultTaskTime('2026-06-01', 5) });
  const L = S().addTask({ name: 'Laat', time: createDefaultTaskTime('2026-07-01', 5) });
  const M = S().addTask({ name: 'Mijlpaal', isMilestone: true, time: createDefaultTaskTime('2026-07-01', 0) });
  S().updateTask(L, { constraint: { type: 'SNET', date: '2026-07-01' } });
  S().updateTask(M, { constraint: { type: 'SNET', date: '2026-07-01' } });
  S().runCPM();
  return { V, L, M };
}

test('zonder statusdatum: geweigerd, de reden zegt wat de AI moet doen, er verandert niets', async () => {
  const { V } = setup(undefined);
  const before = JSON.stringify(timeOf(V));
  const res = await rpc('task.update', { updates: [{ id: V, progress: { completion: 40 } }] });
  const reason = refusal(res);
  assert(reason.includes(V) && /project.update/.test(reason) && /statusDate/.test(reason) && /repeat/.test(reason),
    `de reden noemt de route (project.update → statusDate) en dat de update herhaald moet worden: ${reason}`);
  assertEq(JSON.stringify(timeOf(V)), before, 'taak ongewijzigd');
  assertEq(S().project.statusDate ?? null, null, 'geen statusdatum gezet — niets automatisch');
});

test('later geplande taak zonder actualStart: geweigerd met de vraag om de werkelijke start', async () => {
  const { L } = setup('2026-06-10');
  assert(timeOf(L).earlyStart! > '2026-06-10', `voorwaarde: geplande start ${timeOf(L).earlyStart} ligt na de statusdatum`);
  const before = JSON.stringify(timeOf(L));
  const res = await rpc('task.update', { updates: [{ id: L, progress: { completion: 40 } }] });
  const reason = refusal(res);
  assert(reason.includes(L) && /progress\.actualStart/.test(reason) && /at the latest 2026-06-10/.test(reason),
    `de reden vraagt om progress.actualStart, uiterlijk de statusdatum: ${reason}`);
  assertEq(JSON.stringify(timeOf(L)), before, 'taak ongewijzigd');
});

test('later geplande taak mét actualStart: toegepast, zoals opgegeven', async () => {
  const { L } = setup('2026-06-10');
  const res = await rpc('task.update', { updates: [{ id: L, progress: { completion: 40, actualStart: '2026-06-08' } }] });
  accepted(res);
  assertEq({ as: timeOf(L).actualStart, c: timeOf(L).completion }, { as: '2026-06-08T07:00', c: 0.4 }, 'start en voortgang');
});

test('later geplande taak: alleen actualFinish zonder actualStart is ook geweigerd', async () => {
  const { L } = setup('2026-06-10');
  const res = await rpc('task.update', { updates: [{ id: L, progress: { actualFinish: '2026-06-09' } }] });
  const reason = refusal(res);
  assert(reason.includes(L) && /progress\.actualStart/.test(reason) && /at the latest 2026-06-09/.test(reason),
    `de reden vraagt om een start, uiterlijk het opgegeven einde: ${reason}`);
});

test('later geplande mijlpaal met een werkelijke datum: gewoon toegepast (start = einde)', async () => {
  const { M } = setup('2026-06-10');
  const res = await rpc('task.update', { updates: [{ id: M, progress: { actualFinish: '2026-06-09' } }] });
  accepted(res);
  assertEq(timeOf(M).earlyStart?.slice(11), '16:00', 'geplande tijd');
  assertEq({ as: timeOf(M).actualStart, af: timeOf(M).actualFinish }, { as: '2026-06-09T16:00', af: '2026-06-09T16:00' }, 'mijlpaal afgemeld');
});

for (const completionValues of [[100], [50, 100]]) {
  test(`#998: voltooien na F5 bewaart de geplande datums (${completionValues.join(' → ')}%)`, async () => {
    const { V, L } = setup(undefined);
    S().addSequence({ predecessorId: V, successorId: L, type: 'FINISH_START', lagDays: 0 });
    S().runCPM();
    const { earlyStart: originalStart, earlyFinish: originalFinish } = timeOf(V);
    await rpc('project.update', { statusDate: '2026-06-10' });
    S().runCPM();
    assert(timeOf(V).earlyStart > originalStart, 'voorwaarde: de statusdatum schoof open werk op');
    const res = await rpc('task.update', { updates: completionValues.map(completion => ({ id: V, progress: { completion } })) });
    accepted(res);
    assertEq(timeOf(V).actualStart, originalStart, 'afgeleide start = geplande start vóór verschuiven');
    assertEq(timeOf(V).actualFinish, originalFinish, 'afgeleid einde = geplande einde vóór verschuiven');
    const reopened = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly'))).tasks.find(task => task.name === 'Vroeg');
    assertEq(reopened?.time.actualFinish?.slice(0, 10), originalFinish.slice(0, 10), 'IFC bewaart de oorspronkelijke einddag');
  });
}

for (const scenario of [
  { label: 'startdatum', progress: { actualStart: '2026-11-04' }, dates: ['2026-11-04', '2026-11-05'] },
  { label: 'startdatum en 100%', progress: { actualStart: '2026-11-04', completion: 100 }, dates: ['2026-11-04', '2026-11-05'] },
  { label: 'twee geldige datums', progress: { actualStart: '2026-11-04', actualFinish: '2026-11-06' }, dates: ['2026-11-04', '2026-11-06'] },
]) {
  test(`#998: inkorten in één MCP-item met ${scenario.label}`, async () => {
    S().newProject();
    const today = '2026-11-18';
    S().setProject({ startDate: '2026-10-28', statusDate: today });
    const id = S().addTask({ name: 'Montage', time: createDefaultTaskTime('2026-10-28', 4) });
    S().runCPM();
    S().enterTaskProgress(id, { field: 'completion', value: 0.5 }, { today });
    S().runCPM();
    const result = await rpc('task.update', { updates: [{ id,
      fields: { duration: 2, durationUnit: 'days' }, progress: scenario.progress,
    }] });
    const facts = () => {
      const { actualStart, actualFinish, completion, scheduleDuration } = S().tasks.find(task => task.name === 'Montage')!.time;
      return [actualStart?.slice(0, 10), actualFinish?.slice(0, 10), completion, scheduleDuration];
    };
    const expected = [...scenario.dates, 1, 2];
    const recorded = facts();
    const reopened = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly')));
    S().applyLoadedProject(reopened, { linkedOpen: true, recompute: true, filePath: null });
    accepted(result);
    assertEq({ recorded, reopened: facts() }, { recorded: expected, reopened: expected },
      'aanvaarde datums en duur blijven na IFC-heropening');
  });
}

test('#998: inkorten met een ongeldig datumpaar weigert het hele item; duur en voortgang blijven', async () => {
  S().newProject();
  const today = '2026-11-18';
  S().setProject({ startDate: '2026-10-28', statusDate: today });
  const id = S().addTask({ name: 'Montage', time: createDefaultTaskTime('2026-10-28', 4) });
  S().runCPM();
  S().enterTaskProgress(id, { field: 'completion', value: 0.5 }, { today });
  S().runCPM();
  const before = JSON.stringify(timeOf(id));
  const reason = refusal(await rpc('task.update', { updates: [{ id,
    fields: { duration: 2, durationUnit: 'days' }, progress: { actualStart: '2026-11-04', actualFinish: '2026-11-03' },
  }] }));
  assert(reason.includes(id) && /before actualStart/.test(reason), `verwachte reden: ${reason}`);
  assertEq(JSON.stringify(timeOf(id)), before, 'taak ongewijzigd');
});

test('#998: een onbekend voortgangsveld weigert het hele command; de taak blijft ongewijzigd', async () => {
  S().newProject();
  const today = '2026-11-18';
  S().setProject({ startDate: '2026-10-28', statusDate: today });
  const id = S().addTask({ name: 'Montage', time: createDefaultTaskTime('2026-10-28', 4) });
  S().runCPM();
  S().enterTaskProgress(id, { field: 'completion', value: 0.5 }, { today });
  S().runCPM();
  const before = JSON.stringify(timeOf(id));
  const result = await rpc('task.update', { updates: [{ id,
    fields: { duration: 2, durationUnit: 'days' }, progress: { percent: 100 },
  }] });
  assertEq({ ok: result.ok, code: result.code }, { ok: false, code: 'VALIDATION' }, 'VALIDATION');
  assert(String(result.error).includes('task.update: updates[0].progress.percent is not a parameter: use `completion` (PERCENT 0–100). It takes: completion, actualStart, actualFinish.'),
    `de fout noemt het veld: ${result.error}`);
  assertEq(JSON.stringify(timeOf(id)), before, 'taak ongewijzigd');
});

test('#998: nieuwe startbeperking en percentage in één item vragen om actualStart', async () => {
  const { V } = setup('2026-06-10');
  const result = await rpc('task.update', { updates: [{ id: V,
    fields: { constraint: { type: 'SNET', date: '2026-06-22' } }, progress: { completion: 50 },
  }] });
  const reason = refusal(result);
  assert(/progress\.actualStart/.test(reason) && /2026-06-22/.test(reason),
    `weigering noemt de nieuwe geplande start en vraagt om actualStart: ${reason}`);
  assertEq(timeOf(V).completion, 0, 'percentage geweigerd');
  assertEq(S().tasks.find(t => t.id === V)?.constraint?.date, undefined, 'beperking ook niet toegepast');
  const earlier = await rpc('task.update', { updates: [{ id: V,
    fields: { constraint: { type: 'SNET', date: '2026-06-04' } }, progress: { completion: 50 },
  }] });
  accepted(earlier);
  assertEq(timeOf(V).actualStart, '2026-06-04T07:00', 'het percentage gebruikt de nieuw geplande start');
});

test('#998: een eerder gewijzigd voorgangeritem telt mee', async () => {
  const { V } = setup('2026-06-10');
  const next = S().addTask({ name: 'Opvolger', time: createDefaultTaskTime('2026-06-01', 2) });
  S().addSequence({ predecessorId: V, successorId: next, type: 'FINISH_START', lagDays: 0 });
  S().runCPM();
  const res = await rpc('task.update', { updates: [
    { id: V, fields: { constraint: { type: 'SNET', date: '2026-06-22' } } },
    { id: next, progress: { completion: 50 } },
  ] });
  const reason = refusal(res);
  assert(reason.includes(next) && /progress\.actualStart/.test(reason) && /2026-06-29/.test(reason),
    `weigering noemt de herberekende begindatum: ${reason}`);
  assertEq(timeOf(next).completion, 0, 'percentage van opvolger geweigerd');
  assertEq(S().tasks.find(t => t.id === V)?.constraint?.date, undefined, 'beperking ook niet toegepast');
});

test('#998: een opgegeven werkelijk einde van een voorganger telt mee in hetzelfde verzoek', async () => {
  const { V } = setup('2026-06-10');
  const next = S().addTask({ name: 'Opvolger', time: createDefaultTaskTime('2026-06-01', 2) });
  S().addSequence({ predecessorId: V, successorId: next, type: 'FINISH_START', lagDays: 0 });
  S().runCPM();
  const res = await rpc('task.update', { updates: [
    { id: V, progress: { actualStart: '2026-06-01', actualFinish: '2026-06-10' } },
    { id: next, progress: { completion: 50 } },
  ] });
  const reason = refusal(res);
  assert(reason.includes(next) && /progress\.actualStart/.test(reason) && /2026-06-11/.test(reason),
    `de opgegeven werkelijke einddatum verplaatst de start van de opvolger: ${reason}`);
  assertEq(timeOf(V).actualFinish, undefined, 'opgegeven einde ook niet toegepast');
  assertEq(timeOf(next).completion, 0, 'percentage van opvolger geweigerd');
});

for (const change of ['actualFinish', 'milestoneKind'] as const) {
  test(`#998: ${change} van voorganger telt mee`, async () => {
    S().newProject();
    S().setProject({ startDate: '2026-06-08', statusDate: '2026-06-10' });
    const milestone = change === 'milestoneKind';
    const A = S().addTask({ name: 'A', isMilestone: milestone, ...(milestone ? { milestoneKind: 'START' } : {}),
      time: createDefaultTaskTime(milestone ? '2026-06-10' : '2026-06-08', milestone ? 0 : 1) });
    const B = S().addTask({ name: 'B', time: createDefaultTaskTime('2026-06-08', 2) });
    S().addSequence({ predecessorId: A, successorId: B, type: 'FINISH_START', lagDays: 0 });
    S().runCPM();
    const args = { updates: [
      milestone ? { id: A, fields: { milestoneKind: 'FINISH' } } : { id: A, progress: { actualStart: '2026-06-08', actualFinish: '2026-06-10' } },
      { id: B, progress: { completion: 50 } },
    ] };
    const res = await rpc('task.update', args);
    const reason = refusal(res);
    assert(reason.includes(B) && /progress\.actualStart/.test(reason) && /2026-06-11/.test(reason),
      `weigering noemt de nieuwe begindatum: ${reason}`);
    assertEq(timeOf(B).completion, 0, 'percentage van opvolger geweigerd');
    if (milestone) assertEq(S().tasks.find(task => task.id === A)?.milestoneKind, 'START', 'mijlpaalsoort ongewijzigd');
    else assertEq(timeOf(A).actualFinish, undefined, 'voorganger niet afgemeld');
  });
}

for (const [statusDate, actualFinish, want] of [
  ['2026-06-03', '2026-06-03', '2026-06-03T16:00'],
  ['2026-06-03T12:00', '2026-06-03', '2026-06-03T12:00'],
  ['2026-06-03T12:00', '2026-06-03T14:00', null],
] as const) {
  test('F1 statusregel via MCP: ' + statusDate + ' / ' + actualFinish, async () => {
    const { V } = setup(statusDate);
    const bands = [{ start: 480, end: 960 }];
    S().setCalendar({ ...S().calendar, workTime: { byWeekday: {
      1: bands, 2: bands, 3: bands, 4: bands, 5: bands, 6: [], 7: [],
    } } });
    S().updateTask(V, { time: { ...timeOf(V), durationUnit: 'hours', durationMinutes: 2400 } });
    S().runCPM();
    const before = JSON.stringify(timeOf(V));
    const res = await rpc('task.update', {
      updates: [{ id: V, progress: { actualStart: '2026-06-01T08:00', actualFinish } }],
    });
    if (want === null) refusal(res);
    else accepted(res);
    assertEq(timeOf(V).actualFinish ?? null, want, 'het juiste eindmoment opgeslagen');
    if (want === null) assertEq(JSON.stringify(timeOf(V)), before, 'weigering verandert niets');
    else assertEq(timeOf(V).earlyFinish, want, 'de solver behoudt D6');
  });
}

await run();
