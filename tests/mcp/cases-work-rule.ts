import { appStoreContext, makeMcpContext, rpcCommand, useAppStore, test, assert, assertEq, run, type CommandContextOverrides } from './harness';
import { runCommands } from '@/commands/runCommands';
import type { CommandContext, CommandResult, CommandOk, CommandErr } from '@/commands/command';
import { createDefaultTaskTime } from '@/utils/taskDefaults';

const store = useAppStore;
store.getState().addTask({ name: 'warmup' });
store.getState().undo();

function makeCtx(over: CommandContextOverrides = {}): CommandContext {
  return makeMcpContext(appStoreContext, { expectedDocId: store.getState().activeDocumentId, ...over });
}
async function call(name: string, args: unknown, ctx: CommandContext = makeCtx()): Promise<CommandResult> {
  return await rpcCommand(name, args, ctx);
}
function okData(res: CommandResult): any {
  assert(res.ok, `verwachtte ok, kreeg fout: ${res.ok ? '' : (res as CommandErr).error}`);
  return (res as CommandOk).data as any;
}
function rejections(res: CommandResult): { id: string; reason: string }[] {
  assert(res.ok, `verwachtte ok (met zachte weigering), kreeg fout: ${res.ok ? '' : (res as CommandErr).error}`);
  return ((res as CommandOk).itemRejections ?? []) as { id: string; reason: string }[];
}
const task = (id: string) => store.getState().tasks.find((t) => t.id === id)!;
const asg = (taskId: string, resourceId: string) => store.getState().assignments.find((a) => a.taskId === taskId && a.resourceId === resourceId)!;
const slot = () => store.getState().calendar.hoursPerDay * 60;
function reset(): void { store.getState().newProject(); }
function seed(days = 4): { t: string; r: string } {
  reset();
  const t = store.getState().addTask({ name: 'werk', time: createDefaultTaskTime('2026-06-01', days) });
  const r = store.getState().addResource({ name: 'r1', type: 'LABOR', description: '', maxUnits: 1 });
  store.getState().assignResource(t, r, 1);
  store.getState().runCPM();
  return { t, r };
}

test('update_tasks: workRule zetten legt het restwerk vast, wissen zet terug naar de projectstandaard', async () => {
  const { t, r } = seed();
  const events0 = store.getState().historyEvents.length;
  const res = await call('task.update', { updates: [{ id: t, fields: { workRule: 'FIXED_WORK' } }] });
  assertEq(okData(res).updated, [t], 'taak bijgewerkt');
  assertEq(task(t).workRule, 'FIXED_WORK', 'workRule gezet');
  assertEq(asg(t, r).remainingWorkMinutes, 4 * slot(), 'restwerk vastgelegd (4 dagen × slot)');
  assertEq(task(t).time.scheduleDuration, 4, 'duur ongewijzigd (typewissel is getalvrij)');
  assertEq(store.getState().historyEvents.length - events0, 1, 'één undo-stap');
  const got = okData(await call('task.get', { taskId: t }));
  assertEq(got.workRule, 'FIXED_WORK', 'get_task toont de regel');
  okData(await call('task.update', { updates: [{ id: t, fields: { workRule: null } }] }));
  assertEq(task(t).workRule, undefined, 'null wist het veld');
  assertEq(asg(t, r).remainingWorkMinutes, 4 * slot(), 'het vastgelegde werk blijft staan (besluit 2)');
});

test('update_tasks: ongeldige workRule wordt geweigerd met de vier waarden in de melding', async () => {
  const { t } = seed();
  const res = await call('task.update', { updates: [{ id: t, fields: { workRule: 'fixed_work' } }] });
  assert(!res.ok && res.code === 'VALIDATION', `VALIDATION verwacht: ${JSON.stringify(res)}`);
  assert(!res.ok && res.error.includes('updates[0].fields.workRule must be one of ["FIXED_DURATION_RATE", "FIXED_DURATION_WORK", "FIXED_WORK", "FIXED_RATE", null], got "fixed_work"'), `melding noemt de waarden: ${res.ok ? '' : res.error}`);
  assertEq(task(t).workRule, undefined, 'niets gezet');
});

test('update_tasks: workRule + duration in één call — de duur wordt onder de OUDE regel verwerkt, de nieuwe regel legt daarna vast', async () => {
  const { t, r } = seed();
  okData(await call('task.update', { updates: [{ id: t, fields: { duration: 8, workRule: 'FIXED_WORK' } }] }));
  assertEq(task(t).time.scheduleDuration, 8, 'duur 8');
  assertEq(asg(t, r).unitsPerDay, 1, 'inzet blijft 1 (duur onder FIXED_DURATION_RATE verwerkt)');
  assertEq(asg(t, r).remainingWorkMinutes, 8 * slot(), 'daarna vastgelegd: 8 dagen × slot');
});

test('update_tasks: calendarId + duration in één call (review F2) — het verrichte deel blijft een feit', async () => {
  const { t, r } = seed(10);
  const six = store.getState().addCalendar({ ...store.getState().calendar, id: 'cal-6h', name: '6 uur', hoursPerDay: 6 } as never);
  const sixId = typeof six === 'string' ? six : 'cal-6h';
  store.getState().updateTask(t, { time: { ...task(t).time, completion: 0.5, remainingTime: 5 } });
  store.getState().runCPM();
  store.getState().setTaskWorkRule(t, 'FIXED_WORK');
  assertEq(asg(t, r).remainingWorkMinutes, 5 * slot(), 'voorwaarde: restwerk 5 d × 8 u');
  okData(await call('task.update', { updates: [{ id: t, fields: { calendarId: sixId, duration: 8 } }] }));
  assertEq([task(t).calendarId, task(t).time.scheduleDuration, task(t).time.durationMinutes, task(t).time.remainingMinutes, task(t).time.remainingTime, task(t).time.completion],
    [sixId, 8, 48 * 60, 8 * 60, 4 / 3, 5 / 6], 'kalender 6 u, duur 8 d = 48 u, rest 8 u (40 u verricht), completion volgt: 5/6');
  assertEq(asg(t, r).remainingWorkMinutes, 5 * 480, 'werk 40 u blijft (Vast werk)');
});

test('update_calendar: uren per dag wijzigen laat de werkregel per taak beslissen (K2) en meldt het aantal', async () => {
  const { t, r } = seed(4);
  const six = store.getState().addCalendar({ ...store.getState().calendar, id: 'cal-6h-b', name: '6 uur', hoursPerDay: 6 } as never);
  const sixId = typeof six === 'string' ? six : 'cal-6h-b';
  store.getState().setTaskWorkRule(t, 'FIXED_RATE');
  store.getState().setTaskCalendar(t, sixId);
  assertEq(task(t).time.scheduleDuration, 16 / 3, 'voorwaarde: 32 u op 6 u/dag = 16/3 d');
  useAppStore.setState((s) => { s.ui.notifications = []; });
  okData(await call('calendar.update', { calendars: [{ id: sixId, hoursPerDay: 4 }] }));
  assertEq([task(t).time.scheduleDuration, asg(t, r).remainingWorkMinutes], [8, 32 * 60], '4 u/dag ⇒ 8 d, werk 32 u blijft');
  const note = store.getState().ui.notifications.find((n) => n.messageKey === 'notifications.workRuleDurationsChanged');
  assertEq(note?.params?.count, 1, 'melding met aantal 1');
});

test('add_tasks: workRule op een nieuwe taak is een kaal veld', async () => {
  reset();
  const res = await call('task.add', { tasks: [{ tempId: 'tmp-a', name: 'A', duration: 3, workRule: 'FIXED_RATE' }] });
  const id = okData(res).created['tmp-a'] as string;
  assertEq(task(id).workRule, 'FIXED_RATE', 'workRule bij aanmaak gezet');
});

test('manage_assignments: remainingWorkMinutes onder FIXED_WORK verandert de duur; onder de standaardregel de inzet', async () => {
  const { t, r } = seed();
  store.getState().setTaskWorkRule(t, 'FIXED_WORK');
  const a = asg(t, r).id;
  const events0 = store.getState().historyEvents.length;
  const res = await call('assignment.edit', { actions: [{ action: 'update', assignmentId: a, remainingWorkMinutes: 8 * slot() }] });
  assertEq(okData(res).updated, [a], 'toewijzing bijgewerkt');
  assertEq(task(t).time.scheduleDuration, 8, 'FIXED_WORK: werk 8 dagen bij inzet 1 ⇒ duur 8');
  assertEq(asg(t, r).unitsPerDay, 1, 'inzet blijft');
  assertEq(store.getState().historyEvents.length - events0, 1, 'één undo-stap');
  assertEq(store.getState().scheduleStale, false, 'de transactie heeft herrekend');
  store.getState().setTaskWorkRule(t, 'FIXED_DURATION_RATE');
  okData(await call('assignment.edit', { actions: [{ action: 'update', assignmentId: a, remainingWorkMinutes: 4 * slot() }] }));
  assertEq(task(t).time.scheduleDuration, 8, 'duur blijft 8');
  assertEq(asg(t, r).unitsPerDay, 0.5, 'inzet 0,5 = 4 slots / 8 dagen');
});

test('manage_assignments: unitsPerDay onder FIXED_WORK verkort de taak; remainingWorkMinutes ≤ 0 en een lege update geweigerd', async () => {
  const { t, r } = seed();
  store.getState().setTaskWorkRule(t, 'FIXED_WORK');
  const a = asg(t, r).id;
  okData(await call('assignment.edit', { actions: [{ action: 'update', assignmentId: a, unitsPerDay: 2 }] }));
  assertEq(task(t).time.scheduleDuration, 2, 'inzet 1→2: duur 4→2');
  const bad = await call('assignment.edit', { actions: [{ action: 'update', assignmentId: a, remainingWorkMinutes: 0 }] });
  assert(!bad.ok && bad.code === 'VALIDATION' && bad.error.includes('actions[0].remainingWorkMinutes must be > 0, got 0'), `0 geweigerd met reden: ${JSON.stringify(bad)}`);
  const bad2 = await call('assignment.edit', { actions: [{ action: 'update', assignmentId: a }] });
  const rej = rejections(bad2);
  assert(rej.length === 1 && rej[0].reason.includes('remainingWorkMinutes'), `lege update noemt het nieuwe veld: ${rej[0]?.reason}`);
  assertEq(task(t).time.scheduleDuration, 2, 'niets veranderd');
});

test('manage_assignments: resource erbij onder FIXED_WORK verdeelt het werk en verkort de taak (8-B, zuiver P6)', async () => {
  const { t, r } = seed();
  store.getState().setTaskWorkRule(t, 'FIXED_WORK');
  const r2 = store.getState().addResource({ name: 'r2', type: 'LABOR', description: '', maxUnits: 1 });
  okData(await call('assignment.edit', { actions: [{ action: 'add', taskId: t, resourceId: r2, unitsPerDay: 1 }] }));
  assertEq(task(t).time.scheduleDuration, 2, 'werk 4 slots over 2 × 1 ⇒ 2 dagen');
  assertEq([asg(t, r).remainingWorkMinutes, asg(t, r2).remainingWorkMinutes], [2 * slot(), 2 * slot()], 'werk 2 + 2');
  okData(await call('assignment.edit', { actions: [{ action: 'remove', assignmentId: asg(t, r2).id }] }));
  assertEq(task(t).time.scheduleDuration, 4, 'eraf: terug naar 4');
});

test('update_project: defaultWorkRule zetten/wissen, zichtbaar in get_project_info', async () => {
  const { t, r } = seed();
  const res = await call('project.update', { defaultWorkRule: 'FIXED_DURATION_WORK' });
  const data = okData(res);
  assertEq(data.updated, ['defaultWorkRule'], 'gerapporteerd');
  assertEq(data.project.defaultWorkRule, 'FIXED_DURATION_WORK', 'respons toont de regel');
  assertEq(store.getState().project.defaultWorkRule, 'FIXED_DURATION_WORK', 'gezet');
  assertEq(okData(await call('project.get', {})).project.defaultWorkRule, 'FIXED_DURATION_WORK', 'get_project_info toont hem');
  okData(await call('assignment.edit', { actions: [{ action: 'update', assignmentId: asg(t, r).id, unitsPerDay: 0.5 }] }));
  assertEq([task(t).time.scheduleDuration, asg(t, r).remainingWorkMinutes], [4, 2 * slot()], 'FIXED_DURATION_WORK via de projectstandaard');
  okData(await call('project.update', { defaultWorkRule: null }));
  assertEq('defaultWorkRule' in store.getState().project, false, 'null verwijdert de sleutel echt');
  const bad = await call('project.update', { defaultWorkRule: 'Fixed Work' });
  assert(!bad.ok, 'ongeldige waarde is een harde fout');
});

test('runCommands: workRule en daarna unitsPerDay ⇒ duur volgt de nieuwe regel, één undo-stap per commando', async () => {
  const { t, r } = seed();
  const events0 = store.getState().historyEvents.length;
  const res = await runCommands([
    { command: 'task.update', params: { updates: [{ id: t, fields: { workRule: 'FIXED_WORK' } }] } },
    { command: 'assignment.edit', params: { actions: [{ action: 'update', assignmentId: asg(t, r).id, unitsPerDay: 0.5 }] } },
  ], makeCtx());
  assert(res.ok, `run ok: ${res.error}`);
  assertEq(task(t).time.scheduleDuration, 8, 'inzet 1→0,5 onder FIXED_WORK ⇒ duur 8');
  assertEq(store.getState().historyEvents.length - events0, 2, 'twee undo-stappen');
  store.getState().undo();
  assertEq([task(t).workRule, task(t).time.scheduleDuration, asg(t, r).unitsPerDay], ['FIXED_WORK', 4, 1], 'de eerste undo zet alleen de inzet terug');
  store.getState().undo();
  assertEq(task(t).workRule, undefined, 'de tweede undo wist de werkregel');
});

test('manage_assignments: add met remainingWorkMinutes zet het werk in dezelfde stap; hangmat/ELAPSEDTIME zacht geweigerd', async () => {
  const { t, r } = seed();
  store.getState().setTaskWorkRule(t, 'FIXED_WORK');
  const r2 = store.getState().addResource({ name: 'r2', type: 'LABOR', description: '', maxUnits: 1 });
  const res = await call('assignment.edit', { actions: [{ action: 'add', taskId: t, resourceId: r2, unitsPerDay: 1, remainingWorkMinutes: 4 * slot() }] });
  assert(res.ok, `assignment.edit ok: ${res.ok ? '' : (res as CommandErr).error}`);
  assertEq(asg(t, r2).remainingWorkMinutes, 4 * slot(), 'werk op de nieuwe toewijzing gezet');
  assertEq(task(t).time.scheduleDuration, 4, 'duur volgt het grootste restwerk (4 d)');
  assertEq([asg(t, r).unitsPerDay, asg(t, r).remainingWorkMinutes], [0.5, 2 * slot()], 'r1: werk 2 slots blijft, inzet volgt (0,5)');
  const e = store.getState().addTask({ name: 'elapsed', time: { ...createDefaultTaskTime('2026-06-01', 4), durationType: 'ELAPSEDTIME' } });
  const bad = await call('assignment.edit', { actions: [{ action: 'add', taskId: e, resourceId: r2, unitsPerDay: 1, remainingWorkMinutes: 480 }] });
  const rej = rejections(bad);
  assert(rej.length === 1 && rej[0].reason.includes('ELAPSEDTIME'), `ELAPSEDTIME zacht geweigerd: ${rej[0]?.reason}`);
  assert(!store.getState().assignments.some((a) => a.taskId === e), 'geen toewijzing aangemaakt bij weigering');
});


test('manage_assignments: kostenresource erbij/eraf onder FIXED_WORK laat duur en werk staan; level weigert COST', async () => {
  const { t, r } = seed();
  store.getState().setTaskWorkRule(t, 'FIXED_WORK');
  const workBefore = asg(t, r).remainingWorkMinutes;
  const cost = store.getState().addResource({ name: 'Leges', type: 'COST', description: '', maxUnits: 1 });
  okData(await call('assignment.edit', { actions: [{ action: 'add', taskId: t, resourceId: cost, costAmount: 500 }] }));
  assertEq(task(t).time.scheduleDuration, 4, 'kosten erbij: duur blijft 4');
  assertEq(asg(t, r).remainingWorkMinutes, workBefore, 'kosten erbij: werk van de werkresource blijft');
  okData(await call('assignment.edit', { actions: [{ action: 'remove', assignmentId: asg(t, cost).id }] }));
  assertEq(task(t).time.scheduleDuration, 4, 'kosten eraf: duur blijft 4');
  let refused = '';
  try {
    const res = await call('resource.level', { resourceIds: [cost] });
    refused = res.ok ? JSON.stringify(rejections(res)) : res.error;
  } catch (e) { refused = e instanceof Error ? e.message : String(e); }
  assert(/COST/.test(refused), `nivelleren op een COST-id geweigerd: ${refused}`);
});

await run();
