import { appStoreContext, makeMcpContext, rpcCommand, useAppStore, test, assert, assertEq, run } from './harness';
import { handleMcpMessage } from '@/services/mcp/dispatcher';
import { RUN_TOOL } from '@/services/mcp/commandTools';
import { mcpTransactions } from '@/state/mcpTransaction';
import { readIFC } from '@/services/ifc/ifcReader';
import { externIfc } from '../fixtures/recordedDatesIfc';

const store = useAppStore;
const S = () => store.getState();

S().addTask({ name: 'warmup' });
S().undo();

type Guards = { paused?: boolean; readOnly?: boolean };

function ctxFor(guards: Guards) {
  return makeMcpContext(appStoreContext, { expectedDocId: S().activeDocumentId, ...guards });
}

async function rpc(id: string, params: unknown, guards: Guards = {}): Promise<any> {
  return rpcCommand(id, params, ctxFor(guards));
}

async function rpcRun(commands: { command: string; params?: unknown }[], guards: Guards = {}): Promise<any> {
  const raw = await handleMcpMessage(
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: RUN_TOOL, arguments: { commands } } }),
    ctxFor(guards),
  );
  const msg = JSON.parse(raw);
  assert(msg.result, `verwachtte een JSON-RPC-result, kreeg: ${raw.slice(0, 200)}`);
  return msg.result.structuredContent;
}

function lastEnvelope(ran: any): any {
  return [...ran.results].reverse().find((r: any) => r.envelope)?.envelope;
}

function ok(res: any): any {
  assert(res.ok === true, `verwachtte ok, kreeg fout: ${res.error}`);
  return res;
}

const applied = () => S().historyEvents.filter((e) => e.state === 'applied').length;
const undone = () => S().historyEvents.filter((e) => e.state === 'undone').length;
const task = (id: string) => S().tasks.find((t) => t.id === id)!;

function savedProject(): { a: string; b: string } {
  S().newProject();
  S().setProject({ startDate: '2026-03-02', statusDate: '2026-03-04' });
  const a = S().addTask({ name: 'Grondwerk' });
  const b = S().addTask({ name: 'Fundering' });
  S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });
  S().setTaskProgress(a, 0.5);
  S().runCPM();
  S().addTask({ name: 'weer weg' });
  S().undo();
  store.setState((s) => { s.isDirty = false; });
  assertEq(S().scheduleStale, false, 'opzet: planning is vers');
  assert(undone() > 0, 'opzet: er ligt een redo-stapel');
  return { a, b };
}

function makeStale(a: string, b: string): string | undefined {
  S().updateTask(a, { time: { ...task(a).time, scheduleDuration: 8 } });
  assertEq(S().scheduleStale, true, 'opzet: planning is verouderd');
  store.setState((s) => { s.isDirty = false; });
  return task(b).time.earlyStart;
}

function expectNothingHappened(label: string, before: { applied: number; undone: number; cpm: unknown; stale: boolean; dirty: boolean; tasks: unknown }): void {
  assertEq(applied(), before.applied, `${label}: geen undo-stap`);
  assertEq(undone(), before.undone, `${label}: de redo-stapel van de gebruiker blijft staan`);
  assert(S().cpmResult === before.cpm, `${label}: cpmResult blijft hetzelfde object (geen herberekening)`);
  assertEq(S().scheduleStale, before.stale, `${label}: scheduleStale ongewijzigd`);
  assertEq(S().isDirty, before.dirty, `${label}: document niet gewijzigd`);
  assert(S().tasks === before.tasks, `${label}: de taken zijn exact de oude`);
}

function snap() {
  return { applied: applied(), undone: undone(), cpm: S().cpmResult, stale: S().scheduleStale, dirty: S().isDirty, tasks: S().tasks };
}

test('update_tasks met dezelfde naam: geen undo-stap, redo blijft, niets herrekend, niet dirty', async () => {
  const { a } = savedProject();
  const before = snap();
  const res = ok(await rpc('task.update', { updates: [{ id: a, fields: { name: 'Grondwerk' } }] }));
  assertEq(res.data.updated, [a], 'het item telt als verwerkt (het staat al zoals gevraagd)');
  expectNothingHappened('zelfde naam', before);
});

test('controle: een echte naamswijziging is precies één undo-stap', async () => {
  const { a } = savedProject();
  const before = applied();
  ok(await rpc('task.update', { updates: [{ id: a, fields: { name: 'Grondwerk fase 1' } }] }));
  assertEq(applied(), before + 1, 'één undo-stap');
  assertEq(undone(), 0, 'een echte wijziging maakt de redo-stapel ongeldig');
  assertEq(S().isDirty, true, 'document gewijzigd');
  S().undo();
  assertEq(task(a).name, 'Grondwerk', 'undo zet de naam terug');
});

test('update_tasks met de huidige duur of dezelfde constraint: geen undo-stap', async () => {
  const { a } = savedProject();
  ok(await rpc('task.update', { updates: [{ id: a, fields: { constraint: { type: 'SNET', date: '2026-03-02' } } }] }));
  S().runCPM();
  store.setState((s) => { s.isDirty = false; });
  const cases: Record<string, unknown>[] = [
    { duration: task(a).time.scheduleDuration },
    { constraint: { date: '2026-03-02', type: 'SNET' } },
  ];
  for (const fields of cases) {
    const before = { ...snap(), tasks: S().tasks };
    ok(await rpc('task.update', { updates: [{ id: a, fields }] }));
    expectNothingHappened(JSON.stringify(fields), before);
  }
});

test('update_project met de huidige naam: geen undo-stap (modifiedAt telt niet, zoals in de UI)', async () => {
  savedProject();
  const before = snap();
  const project = S().project;
  ok(await rpc('project.update', { name: project.name }));
  expectNothingHappened('zelfde projectnaam', before);
  assert(S().project === project, 'het project is exact het oude (ook modifiedAt)');
});

test('update_tasks: één item geweigerd, het andere een no-op ⇒ weigering gemeld, verder niets', async () => {
  const { b } = savedProject();
  const before = snap();
  const res = await rpc('task.update', {
    updates: [{ id: 'bestaat-niet', progress: { completion: 60 } }, { id: b, fields: { name: 'Fundering' } }],
  });
  assert(res.ok === false && res.error.includes('bestaat-niet'), `de weigering wordt gemeld: ${JSON.stringify(res)}`);
  expectNothingHappened('geweigerd + no-op', before);
});

test('planner_command_run met een no-op en een geweigerd command: geen undo-stap', async () => {
  const { a } = savedProject();
  const before = snap();
  const res = await rpcRun([
    { command: 'task.update', params: { updates: [{ id: a, fields: { name: 'Grondwerk' } }] } },
    { command: 'task.update', params: { updates: [{ id: 'bestaat-niet', progress: { completion: 60 } }] } },
  ]);
  assert(res.ok === false && res.results[1]?.error?.includes('bestaat-niet'), `de weigering uit command 2 wordt gemeld: ${JSON.stringify(res)}`);
  expectNothingHappened('run van no-ops', before);
});

test('planner_command_run met alleen lezende commands: geen undo-stap', async () => {
  const { a } = savedProject();
  const before = snap();
  const res = ok(await rpcRun([{ command: 'task.get', params: { taskId: a } }, { command: 'project.get' }]));
  assertEq(res.results.map((r: any) => r.ok), [true, true], 'beide lezende commands uitgevoerd');
  expectNothingHappened('run van lezende commands', before);
});

test('planner_command_run: no-op gevolgd door een lezend command op een verouderde planning ⇒ verse datums, geen undo-stap', async () => {
  const { a, b } = savedProject();
  const staleStartB = makeStale(a, b);
  const before = snap();
  const res = ok(await rpcRun([
    { command: 'task.update', params: { updates: [{ id: a, fields: { name: 'Grondwerk' } }] } },
    { command: 'task.get', params: { taskId: b } },
  ]));
  assertEq(res.results[1].ok, true, 'het lezende command is uitgevoerd');
  assertEq(applied(), before.applied, 'geen undo-stap');
  assertEq(undone(), before.undone, 'de redo-stapel van de gebruiker blijft staan');
  assertEq(S().isDirty, before.dirty, 'document niet gewijzigd');
  assertEq(S().scheduleStale, false, 'de planning is vóór de leesstap doorgerekend');
  assert(task(b).time.earlyStart !== staleStartB, 'B staat op zijn verse start');
  assertEq(res.results[1].data.schedule.earlyStart, task(b).time.earlyStart,
    'het lezende command gaf de verse start terug, niet de verouderde');
  assertEq(lastEnvelope(res).scheduleStale, false, 'de envelop meldt een verse planning');
});

for (const dryRun of [false, true]) {
  for (const precedingNoop of [false, true]) {
    test(`planner_command_run: nivelleren zonder resources, dryRun=${dryRun}, voorafgaande no-op=${precedingNoop} ⇒ geen lege undo-stap`, async () => {
      const { a, b } = savedProject();
      const staleStartB = makeStale(a, b);
      const before = snap();
      const commands: { command: string; params: unknown }[] = [];
      if (precedingNoop) commands.push({
        command: 'task.update', params: { updates: [{ id: a, fields: { name: 'Grondwerk' } }] },
      });
      commands.push({ command: 'resource.level', params: { dryRun } });
      const res = ok(await rpcRun(commands));
      assertEq(res.results.at(-1).data.delays, {}, 'geen inzet betekent geen nivelleervertraging');
      assertEq(applied(), before.applied, 'herberekening is geen undo-stap');
      assertEq(undone(), before.undone, 'redo blijft ongewijzigd');
      assertEq(S().isDirty, before.dirty, 'herberekening maakt document niet vuil');
      assertEq(S().scheduleStale, false, 'nivelleren krijgt een verse planning');
      assert(task(b).time.earlyStart !== staleStartB, 'datums zijn werkelijk ververst');
      assertEq(res.results.at(-1).data.recomputed, true, 'nivelleren meldt de voorafgaande herberekening');
    });
  }
}

test('geweigerde nivellering ververst niet vóór de guards', async () => {
  for (const guards of [{ paused: true }, { readOnly: true }]) {
    const { a, b } = savedProject();
    makeStale(a, b);
    const before = snap();
    const res = await rpc('resource.level', {}, guards);
    assertEq(res.ok, false, 'nivelleren wordt geweigerd');
    expectNothingHappened('geweigerde nivellering', before);
  }
});

test('planner_command_run: echte wijziging vóór lege nivellering blijft één undo-stap', async () => {
  const { a, b } = savedProject();
  makeStale(a, b);
  const before = applied();
  ok(await rpcRun([
    { command: 'task.update', params: { updates: [{ id: b, fields: { name: 'Gewijzigde fundering' } }] } },
    { command: 'resource.level', params: {} },
  ]));
  assertEq(applied(), before + 1, 'één undo-stap voor de echte wijziging');
  assertEq(S().isDirty, true, 'echte wijziging maakt document vuil');
  S().undo();
  assertEq(task(b).name, 'Fundering', 'undo herstelt de echte wijziging');
});

test('controle: planner_command_run met een no-op en een echte wijziging is één undo-stap', async () => {
  const { a, b } = savedProject();
  const before = applied();
  ok(await rpcRun([
    { command: 'task.update', params: { updates: [{ id: a, fields: { name: 'Grondwerk' } }] } },
    { command: 'task.update', params: { updates: [{ id: b, fields: { name: 'Fundering en kelder' } }] } },
  ]));
  assertEq(applied(), before + 1, 'één undo-stap');
  assertEq(S().isDirty, true, 'document gewijzigd');
});

test('no-op op een verouderde planning: blijft verouderd, cpmResult ongemoeid', async () => {
  const { a, b } = savedProject();
  const staleStartB = makeStale(a, b);
  const before = snap();
  const res = ok(await rpc('task.update', { updates: [{ id: a, fields: { name: 'Grondwerk' } }] }));
  expectNothingHappened('verouderd + no-op', before);
  assertEq(task(b).time.earlyStart, staleStartB, 'B staat nog op zijn oude berekende start');
  assertEq(res.envelope.scheduleStale, true, 'de envelop meldt de verouderde planning');
});

test('no-op in "datums zoals opgeslagen": de modus blijft aan, geen undo-stap', async () => {
  S().newProject();
  S().applyLoadedProject(readIFC(externIfc('g5')), { filePath: null, recompute: true });
  assertEq(S().datesAsRecorded, true, 'opzet: de modus staat aan');
  const bId = S().tasks.find((t) => t.wbsCode === '1.2')!.id;
  const recordedStart = task(bId).time.earlyStart;
  const before = snap();
  ok(await rpc('task.update', { updates: [{ id: bId, fields: { name: task(bId).name } }] }));
  expectNothingHappened('opgeslagen datums + no-op', before);
  assertEq(S().datesAsRecorded, true, 'de modus blijft aan');
  assertEq(task(bId).time.earlyStart, recordedStart, 'de opgeslagen datum blijft staan');
});

test('een lege MCP-transactie laat geen undo-stap achter', () => {
  savedProject();
  const before = snap();
  const res = mcpTransactions.run(() => 'niets');
  assert(res.ok, 'de transactie slaagt');
  assertEq(res.ok && res.value, 'niets', 'de waarde van de callback komt terug');
  expectNothingHappened('lege run', before);
});

test('baseline activeren is wél een wijziging: één undo-stap, undo zet de vorige terug', async () => {
  savedProject();
  const first = S().saveBaseline('Eerste');
  const second = S().saveBaseline('Tweede');
  S().setActiveBaseline(second);
  store.setState((s) => { s.isDirty = false; });
  const before = applied();
  const res = ok(await rpc('baseline.activate', { baselineId: first }));
  assertEq(res.data.changed, true, 'de activatie wijzigt iets');
  assertEq(S().activeBaselineId, first, 'de gekozen baseline is actief');
  assertEq(applied(), before + 1, 'één undo-stap');
  assertEq(S().isDirty, true, 'document gewijzigd (de actieve baseline gaat mee in het bestand)');
  S().undo();
  assertEq(S().activeBaselineId, second, 'undo zet de vorige actieve baseline terug');
});

await run();
