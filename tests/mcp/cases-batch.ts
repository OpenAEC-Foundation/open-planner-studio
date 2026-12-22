import { appStoreContext, makeMcpContext, useAppStore, test, assert, assertEq, run, type CommandContextOverrides } from './harness';
import { runCommands, MAX_COMMANDS_PER_RUN, type CommandCall } from '@/commands/runCommands';
import type { CommandContext } from '@/commands/command';
import { createSnapshot } from '@/state/snapshot';

const store = useAppStore;
const S = () => store.getState();

S().addTask({ name: 'warmup' });
S().undo();

let backupCalls: string[] = [];

function makeCtx(over: CommandContextOverrides = {}): CommandContext {
  return makeMcpContext(appStoreContext, {
    ensureBackup: async (docId) => { backupCalls.push(docId); return null; },
    ...over,
  });
}

function fresh(): void {
  S().newProject();
  S().setProject({ startDate: '2026-03-02' });
  backupCalls = [];
}

const applied = () => S().historyEvents.filter((event) => event.state === 'applied').length;
const taskNamed = (name: string) => S().tasks.find((t) => t.name === name);
const addTask = (tempId: string, name: string, duration?: number): CommandCall => ({
  command: 'task.add', params: { tasks: [{ tempId, name, ...(duration === undefined ? {} : { duration }) }] },
});

test('runCommands: elk wijzigend command is één eigen undo-stap; undo draait alleen het laatste terug', async () => {
  fresh();
  const before = applied();
  const ran = await runCommands([
    addTask('tmp-a', 'run-A'),
    { command: 'project.update', params: { company: 'Bouwbedrijf' } },
    { command: 'project.get' },
  ], makeCtx());

  assert(ran.ok, `de run hoort te slagen, kreeg: ${ran.error}`);
  assertEq(ran.results.map((r) => [r.command, r.ok]), [['task.add', true], ['project.update', true], ['project.get', true]], 'resultaten in volgorde');
  assertEq(applied(), before + 2, 'twee wijzigende commands ⇒ twee undo-stappen');
  S().undo();
  assertEq(S().project.company, '', 'undo draait de projectwijziging terug');
  assert(taskNamed('run-A') !== undefined, 'de taak uit command 1 blijft staan');
  S().undo();
  assertEq(taskNamed('run-A'), undefined, 'een tweede undo draait command 1 terug');
});

test('runCommands: een tempId uit command 1 wordt in de params van latere commands het echte id', async () => {
  fresh();
  const ran = await runCommands([
    { command: 'task.add', params: { tasks: [{ tempId: 'tmp-fundering', name: 'Fundering' }, { tempId: 'tmp-ruwbouw', name: 'Ruwbouw' }] } },
    { command: 'dependency.add', params: { dependencies: [{ predecessorId: 'tmp-fundering', successorId: 'tmp-ruwbouw', type: 'FINISH_START' }] } },
    { command: 'task.get', params: { taskId: 'tmp-ruwbouw' } },
  ], makeCtx());

  assert(ran.ok, `de run hoort te slagen, kreeg: ${ran.error}`);
  const f = taskNamed('Fundering')!;
  const r = taskNamed('Ruwbouw')!;
  assertEq((ran.results[0] as { data: { created: Record<string, string> } }).data.created, { 'tmp-fundering': f.id, 'tmp-ruwbouw': r.id }, 'created-map');
  assertEq(S().sequences.map((s) => [s.predecessorId, s.successorId]), [[f.id, r.id]], 'de relatie verbindt de echte ids');
  assertEq((ran.results[2] as { data: { id: string } }).data.id, r.id, 'het lezende command kreeg het echte id');
});

test('runCommands: tempId-vervanging raakt nooit vrije tekst', async () => {
  fresh();
  const ran = await runCommands([
    addTask('tmp-fundering', 'Fundering'),
    { command: 'task.update', params: { updates: [{ id: 'tmp-fundering', fields: { name: 'tmp-fundering', description: 'werk aan tmp-fundering' } }] } },
  ], makeCtx());

  assert(ran.ok, `de run hoort te slagen, kreeg: ${ran.error}`);
  const task = S().tasks.find((t) => t.name === 'tmp-fundering');
  assert(task !== undefined, 'de naam is letterlijk tmp-fundering gebleven, niet het echte id');
  assertEq(task!.description, 'werk aan tmp-fundering', 'een beschrijving blijft letterlijk');
});

test('runCommands: een tempId uit een eerdere run wordt in een volgende run niet vervangen', async () => {
  fresh();
  const ctx = makeCtx();
  const first = await runCommands([addTask('tmp-cross', 'cross-1')], ctx);
  assert(first.ok, 'de eerste run hoort te slagen');
  const second = await runCommands([{ command: 'task.get', params: { taskId: 'tmp-cross' } }], ctx);
  assert(!second.ok, 'de tempId is in de tweede run onbekend');
  assertEq(second.code, 'NOT_FOUND', 'het lezende command zocht letterlijk tmp-cross');
});

test('runCommands: stopt bij het eerste falende command; de commands ervóór blijven staan, de rest draait niet', async () => {
  fresh();
  const ran = await runCommands([
    addTask('tmp-blijft', 'blijft-staan'),
    { command: 'task.get', params: { taskId: 'bestaat-niet' } },
    addTask('tmp-nooit', 'nooit-gemaakt'),
  ], makeCtx());

  assert(!ran.ok, 'de run hoort te falen');
  assertEq(ran.code, 'NOT_FOUND', 'de code van het falende command');
  assert(ran.error!.startsWith('Command 2 of 3 (task.get) failed: '), `de fout noemt nummer en command, kreeg: ${ran.error}`);
  assert(ran.error!.endsWith('\nThe one before it was carried out.'), `de fout zegt wat al gebeurd is, kreeg: ${ran.error}`);
  assertEq(ran.results.map((r) => [r.command, r.ok]), [['task.add', true], ['task.get', false]], 'resultaten tot en met de fout');
  assert(taskNamed('blijft-staan') !== undefined, 'command 1 wordt niet teruggedraaid');
  assertEq(taskNamed('nooit-gemaakt'), undefined, 'command 3 is niet uitgevoerd');
});

test('runCommands: een kring in command 2 ⇒ CYCLE, command 2 heeft niets achtergelaten', async () => {
  fresh();
  const a = S().addTask({ name: 'kring-A' });
  const b = S().addTask({ name: 'kring-B' });
  S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });
  S().runCPM();
  const ran = await runCommands([
    { command: 'project.update', params: { company: 'Eerst' } },
    { command: 'dependency.add', params: { dependencies: [{ predecessorId: b, successorId: a, type: 'FINISH_START' }] } },
  ], makeCtx());
  const afterFirst = JSON.stringify(createSnapshot(S()));

  assert(!ran.ok, 'de run hoort te falen op de kring');
  assertEq(ran.code, 'CYCLE', 'code');
  assertEq(S().project.company, 'Eerst', 'command 1 blijft staan');
  assertEq(S().sequences.length, 1, 'de kringrelatie is niet toegevoegd');
  assertEq(JSON.stringify(createSnapshot(S())), afterFirst, 'de store is in de staat van na command 1');
});

test('runCommands: een geweigerd item in command 2 stopt de run, command 1 blijft staan', async () => {
  fresh();
  const ran = await runCommands([
    addTask('tmp-z1', 'zacht-1'),
    { command: 'task.update', params: { updates: [{ id: 'bestaat-niet', fields: { name: 'x' } }] } },
    addTask('tmp-z2', 'zacht-2'),
  ], makeCtx());

  assert(!ran.ok, 'een geweigerd item laat de run falen');
  assertEq(ran.code, 'VALIDATION', 'code');
  assert(ran.error!.includes('bestaat-niet'), `de fout noemt het item, kreeg: ${ran.error}`);
  assertEq(ran.results.map((r) => [r.command, r.ok]), [['task.add', true], ['task.update', false]], 'resultaten tot en met de fout');
  assert(taskNamed('zacht-1') !== undefined, 'command 1 blijft staan');
  assertEq(taskNamed('zacht-2'), undefined, 'command 3 is niet uitgevoerd');
});

test('runCommands: een ongeldig command ⇒ niets uitgevoerd, geen undo-stap, geen backup', async () => {
  fresh();
  const before = JSON.stringify(createSnapshot(S()));
  const beforeUndo = applied();
  for (const bad of [
    { command: 'task.bestaatNiet', params: {} },
    { command: 'task.delete', params: { ids: [] } },
    { command: 'task.delete', params: { ids: ['x'], cascade: true } },
  ]) {
    const ran = await runCommands([addTask('tmp-q1', 'mag-niet-ontstaan'), bad], makeCtx());
    assert(!ran.ok && ran.code === 'VALIDATION', `${bad.command} hoort VALIDATION te geven`);
    assert(ran.error!.startsWith('Nothing was run. Command 2: '), `de fout noemt het nummer, kreeg: ${ran.error}`);
    assertEq(ran.results, [], 'geen resultaten');
  }
  assertEq(JSON.stringify(createSnapshot(S())), before, 'de store is onaangeroerd');
  assertEq(applied(), beforeUndo, 'geen undo-stap');
  assertEq(backupCalls, [], 'geen backup');
});

test(`runCommands: geen of meer dan ${MAX_COMMANDS_PER_RUN} commands ⇒ VALIDATION, niets uitgevoerd`, async () => {
  fresh();
  const tooMany: CommandCall[] = Array.from({ length: MAX_COMMANDS_PER_RUN + 1 }, (_, i) => addTask(`tmp-${i}`, `t${i}`));
  const ran = await runCommands(tooMany, makeCtx());
  assert(!ran.ok && ran.code === 'VALIDATION', 'te veel commands wordt geweigerd');
  assert(ran.error!.includes(String(MAX_COMMANDS_PER_RUN)), `de fout noemt de limiet, kreeg: ${ran.error}`);
  const none = await runCommands([], makeCtx());
  assert(!none.ok && none.code === 'VALIDATION', 'een lege lijst wordt geweigerd');
  assertEq(S().tasks.length, 0, 'niets aangemaakt');
  assertEq(backupCalls, [], 'geen backup');
});

test('runCommands: een lezend command na een wijziging ziet de herrekende planning', async () => {
  fresh();
  const id = S().addTask({ name: 'verse-datums' });
  S().runCPM();
  const endBefore = S().cpmResult?.projectEnd ?? null;

  const ran = await runCommands([
    { command: 'task.update', params: { updates: [{ id, fields: { duration: 400 } }] } },
    { command: 'project.get' },
  ], makeCtx());

  assert(ran.ok, `de run hoort te slagen, kreeg: ${ran.error}`);
  const info = (ran.results[1] as { data: { schedule: { projectEnd: string | null; scheduleStale: boolean } } }).data;
  const endAfter = S().cpmResult?.projectEnd ?? null;
  assert(endAfter !== endBefore, 'voorwaarde: de verlenging verzet het projecteinde');
  assertEq(info.schedule.projectEnd, endAfter, 'het lezende command ziet het herrekende projecteinde');
  assertEq(info.schedule.scheduleStale, false, 'het lezende command ziet een verse planning');
});

test('runCommands: een resultaat herhaalt de envelop alleen als die veranderd is', async () => {
  fresh();
  S().runCPM();
  const ran = await runCommands([
    { command: 'project.get' },
    { command: 'task.list' },
    { command: 'project.update', params: { name: 'Nieuwe naam' } },
  ], makeCtx());

  assert(ran.ok, `de run hoort te slagen, kreeg: ${ran.error}`);
  assert(ran.results[0].envelope !== undefined, 'het eerste resultaat draagt de envelop');
  assertEq(ran.results[1].envelope, undefined, 'een gelijke envelop wordt weggelaten');
  assertEq(ran.results[2].envelope?.documentTitle, 'Nieuwe naam', 'een veranderde envelop komt terug');
});

await run();
