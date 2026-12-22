import { appStoreContext, command, makeMcpContext, useAppStore, test, assert, assertEq, run } from './harness';
import { runCommands, type CommandCall, type CommandsRan } from '@/commands/runCommands';
import { validate } from '@/state/mcpValidation';
import { createSnapshot } from '@/state/snapshot';
import type { CommandResult } from '@/commands/command';

const store = useAppStore;

store.getState().addTask({ name: 'warmup' });
store.getState().undo();

const S = () => store.getState();
const ctx = () => makeMcpContext(appStoreContext, {
  expectedDocId: S().activeDocumentId,
  ensureBackup: async () => null,
});
async function call(name: string, args: unknown): Promise<CommandResult> {
  return await command(name, args, ctx());
}
async function runAll(calls: CommandCall[]): Promise<CommandsRan> {
  return await runCommands(calls, ctx());
}
const snapshot = () => JSON.stringify(createSnapshot(S()));
function assertPrecheckedCycle(res: CommandResult | CommandsRan, label: string): string {
  assert(!res.ok, `${label}: hoort geweigerd te worden`);
  if (res.ok || res.error === undefined) return '';
  assertEq(res.code, 'CYCLE', `${label}: code CYCLE`);
  assert(res.error.includes('circular dependency detected'), `${label}: gewone kringtekst verwacht, kreeg: ${res.error}`);
  assert(!/Circular dependency detected: .* -> /.test(res.error), `${label}: geen solvertekst uit de rollback, kreeg: ${res.error}`);
  return res.error;
}
function ranStatuses(res: CommandsRan): boolean[] {
  return res.results.map(result => result.ok);
}

function s4() {
  S().newProject();
  S().setProject({ startDate: '2026-03-02' });
  const a = S().addTask({ name: 'A' });
  const b = S().addTask({ name: 'B' });
  const c = S().addTask({ name: 'C' });
  const x = S().addTask({ name: 'X' });
  const y = S().addTask({ name: 'Y' });
  S().addSequence({ predecessorId: a, successorId: c, type: 'FINISH_START', lagDays: 0 });
  S().addSequence({ predecessorId: c, successorId: b, type: 'FINISH_START', lagDays: 0 });
  S().runCPM();
  store.setState(state => { state.ui.notifications = []; });
  return { a, b, c, x, y };
}

test('move_task: verhangen dat via de nieuwe fase een kring maakt ⇒ vooraf CYCLE', async () => {
  const { a, b, c } = s4();
  const before = snapshot();
  const res = await call('task.move', { id: b, newParentId: a });
  const error = assertPrecheckedCycle(res, 'move_task B onder A');
  assert(error.includes(b) && error.includes(c), `de kring noemt B en C, kreeg: ${error}`);
  assertEq(snapshot(), before, 'B is niet verplaatst');
  assertEq(S().ui.notifications.filter(n => n.messageKey === 'notifications.hierarchyCycle').length, 0,
    'de AI krijgt de fout; de gebruiker krijgt geen UI-melding over een verplaatsing die hij niet deed');
  S().runCPM();
  assertEq(S().cpmResult?.error, undefined, 'de planning blijft rekenen');
});

test('move_task zonder kring blijft gewoon werken (tegenproef)', async () => {
  const { a, b, c } = s4();
  S().removeSequence(S().sequences.find(sequence => sequence.predecessorId === c)!.id);
  const res = await call('task.move', { id: b, newParentId: a });
  assert(res.ok, `verplaatsen zonder kring hoort te slagen, kreeg: ${res.ok ? '' : res.error}`);
  assertEq(S().tasks.find(task => task.id === b)!.parentId, a, 'B hangt onder A');
});

test('runCommands: het task.move-commando dat de kring maakt, faalt zelf — niet pas de eindberekening', async () => {
  const { a, b, x, y } = s4();
  const res = await runAll([
    { command: 'dependency.add', params: { dependencies: [{ predecessorId: x, successorId: y, type: 'FS' }] } },
    { command: 'task.move', params: { id: b, newParentId: a } },
  ]);
  const error = assertPrecheckedCycle(res, 'run met task.move');
  assertEq(ranStatuses(res), [true, false], 'commando 2 (task.move) is het gefaalde commando');
  assert(error.startsWith('Command 2 of 2 (task.move) failed:'), `de fout noemt het gefaalde commando, kreeg: ${error}`);
  assertEq(S().tasks.find(task => task.id === b)!.parentId ?? null, null, 'B is niet verplaatst');
  assert(S().sequences.some(sequence => sequence.predecessorId === x && sequence.successorId === y), 'commando 1 blijft uitgevoerd');
});

function s5() {
  S().newProject();
  S().setProject({ startDate: '2026-03-02' });
  const p = S().addTask({ name: 'P' });
  const p1 = S().addTask({ name: 'P1', parentId: p });
  const q = S().addTask({ name: 'Q' });
  const x = S().addTask({ name: 'X' });
  const y = S().addTask({ name: 'Y' });
  S().addSequence({ predecessorId: p1, successorId: q, type: 'FINISH_START', lagDays: 0 });
  S().runCPM();
  return { p, p1, q, x, y };
}

test('validate.noCycle: een relatie naar een fase die via haar kind rondloopt, is een kring', () => {
  const { p, p1, q } = s5();
  const cycle = validate.noCycle(S(), [{ predecessorId: q, successorId: p }]);
  assertEq(cycle, [q, p1, q], 'de kring loopt via de bladtaak P1 en begint bij de nieuwe relatie');
});

test('add_dependencies: kring via een fase ⇒ vooraf CYCLE, hele aanroep terug (ook het geldige item)', async () => {
  const { p, q, x, y } = s5();
  const before = snapshot();
  const res = await call('dependency.add', { dependencies: [
    { predecessorId: x, successorId: y, type: 'FS' },
    { predecessorId: q, successorId: p, type: 'FS' },
  ] });
  const error = assertPrecheckedCycle(res, 'add_dependencies Q→P');
  assert(error.includes(q), 'de kring noemt de taken (ids), zoals bij een kring tussen bladtaken');
  assertEq(snapshot(), before, 'niets toegepast: ook X→Y niet (bestaand contract: kring = hele call terug)');
});

test('update_dependencies: een relatie omleggen tot een kring via een fase ⇒ vooraf CYCLE', async () => {
  const { p, q, x, y } = s5();
  S().addSequence({ predecessorId: x, successorId: y, type: 'FINISH_START', lagDays: 0 });
  const seqId = S().sequences.find(sequence => sequence.predecessorId === x)!.id;
  const before = snapshot();
  const res = await call('dependency.update', { updates: [{ seqId, predecessorId: q, successorId: p }] });
  assertPrecheckedCycle(res, 'update_dependencies X→Y ⇒ Q→P');
  assertEq(snapshot(), before, 'de relatie is niet omgelegd');
});

test('runCommands: het dependency.add-commando dat de kring maakt, faalt zelf', async () => {
  const { p, q } = s5();
  const res = await runAll([
    { command: 'task.add', params: { tasks: [{ tempId: 'tmp-n', name: 'Nieuw' }] } },
    { command: 'dependency.add', params: { dependencies: [{ predecessorId: q, successorId: p, type: 'FS' }] } },
  ]);
  assertPrecheckedCycle(res, 'run met dependency.add');
  assertEq(ranStatuses(res), [true, false], 'commando 2 (dependency.add) is het gefaalde commando');
  assert(!S().sequences.some(sequence => sequence.predecessorId === q && sequence.successorId === p), 'de kringrelatie is niet toegevoegd');
});

test('add_dependencies: een bestaande kring elders wordt de nieuwe relatie niet aangerekend', async () => {
  const { x, y } = s5();
  store.setState(state => {
    state.sequences.push(
      { id: 'imp-xy', predecessorId: x, successorId: y, type: 'FINISH_START', lagDays: 0 },
      { id: 'imp-yx', predecessorId: y, successorId: x, type: 'FINISH_START', lagDays: 0 },
    );
  });
  const q = S().tasks.find(task => task.name === 'Q')!.id;
  const p1 = S().tasks.find(task => task.name === 'P1')!.id;
  assertEq(validate.noCycle(S(), [{ predecessorId: q, successorId: y }]), null,
    'Q→Y voegt niets toe aan de kring X↔Y: geen kring op naam van deze relatie');
  assert(Array.isArray(validate.noCycle(S(), [{ predecessorId: q, successorId: p1 }])),
    'een NIEUWE kring (Q→P1 naast P1→Q) wordt wel gevonden');
});

await run();
