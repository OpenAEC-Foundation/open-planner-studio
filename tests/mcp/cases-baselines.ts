import { appStoreContext, makeMcpContext, useAppStore, test, assert, assertEq, run, command, rpcCommand, type CommandContextOverrides } from './harness';
import { runCommands } from '@/commands/runCommands';
import type { CommandContext, CommandResult, CommandOk, CommandErr } from '@/commands/command';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { prepareLoadedPayload } from '@/state/documentActivation';
import { payloadFromImport } from '@/state/documentContract';
import { readIFC } from '@/services/ifc/ifcReader';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { formatDate, parseDate } from '@/utils/dateUtils';

const store = useAppStore;
const S = () => store.getState();

store.getState().addTask({ name: 'warmup' });
store.getState().undo();

function makeCtx(over: CommandContextOverrides = {}): CommandContext {
  return makeMcpContext(appStoreContext, {
    expectedDocId: S().activeDocumentId,
    ...over,
  });
}

async function call(name: string, args: unknown = {}, ctx: CommandContext = makeCtx()): Promise<CommandResult> {
  return await command(name, args, ctx);
}

async function callOk(name: string, args: unknown = {}, ctx: CommandContext = makeCtx()): Promise<any> {
  const res = await call(name, args, ctx);
  assert(res.ok, `tool ${name} gaf een fout: ${res.ok ? '' : res.error}`);
  return (res as CommandOk).data as any;
}

async function callErr(name: string, args: unknown = {}, ctx: CommandContext = makeCtx()): Promise<CommandErr> {
  const res = await call(name, args, ctx);
  assert(!res.ok, `tool ${name} had geweigerd moeten worden maar slaagde: ${JSON.stringify((res as CommandOk).data)}`);
  return res as CommandErr;
}

function reset(n = 3): string[] {
  S().newProject();
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = S().addTask({ name: `Taak ${i + 1}` });
    const t = S().tasks.find((x) => x.id === id)!;
    S().updateTask(id, { time: { ...t.time, scheduleDuration: 5 } });
    ids.push(id);
  }
  S().runCPM();
  return ids;
}

async function save(name: string): Promise<string> {
  const data = await callOk('baseline.save', { name });
  return data.baselineId as string;
}

test('1. list_baselines op een document zonder baselines ⇒ count 0 + bruikbare hint', async () => {
  reset(0);
  const d = await callOk('baseline.list');
  assertEq(d.count, 0, 'geen baselines');
  assertEq(d.baselines, [], 'lege lijst');
  assertEq(d.activeBaselineId, null, 'geen actieve');
  assert(typeof d.hint === 'string' && d.hint.includes('baseline.save'),
    `hint moet baseline.save noemen, kreeg: ${String(d.hint)}`);
});

test('2. save_baseline → list_baselines toont id, naam, taskCount en actief-markering', async () => {
  reset(3);
  const id = await save('Nulmeting');
  const d = await callOk('baseline.list');
  assertEq(d.count, 1, 'één baseline');
  assertEq(d.activeBaselineId, id, 'save_baseline activeert direct (bestaand gedrag)');
  const row = d.baselines[0];
  assertEq(row.id, id, 'id klopt');
  assertEq(row.name, 'Nulmeting', 'naam klopt');
  assertEq(row.isActive, true, 'gemarkeerd als actief');
  assertEq(row.taskCount, S().baselines[0].tasks.length, 'taskCount == store');
  assertEq(row.taskCount, 3, 'drie bladtaken vastgelegd');
  assert(typeof row.createdAt === 'string' && row.createdAt.length > 0, 'createdAt gevuld');
  assert(d.hint === undefined, `geen hint nodig, kreeg: ${String(d.hint)}`);
});

test('3. activate_baseline maakt de gekozen baseline actief én compare_baseline meet daartegen', async () => {
  const ids = reset(2);
  const first = await save('Eerste');
  const second = await save('Tweede');
  assertEq(S().activeBaselineId, second, 'de laatst opgeslagen is actief');

  const d = await callOk('baseline.activate', { baselineId: first });
  assertEq(d.changed, true, 'er is echt iets veranderd');
  assertEq(d.activeBaselineId, first, 'nieuwe actieve gemeld');
  assertEq(d.previousActiveBaselineId, second, 'vorige actieve gemeld');
  assertEq(d.previousActiveBaselineName, 'Tweede', 'vorige naam gemeld');
  assertEq(S().activeBaselineId, first, 'de STORE is echt gewijzigd');

  const cmp = await callOk('baseline.compare');
  assertEq(cmp.baselineId, first, 'compare_baseline meet tegen de geactiveerde baseline');
  assertEq(cmp.baselineName, 'Eerste', 'en noemt zijn naam');

  const bt = S().baselines.find((b) => b.id === first)!.tasks.find((x) => x.taskId === ids[0])!;
  const later = formatDate(new CalendarEngine(S().calendar).nextWorkDayAfter(parseDate(bt.start.slice(0, 10))));
  const t0 = S().tasks.find((x) => x.id === ids[0])!;
  S().updateTask(ids[0], { constraint: { type: 'SNET', date: later }, time: { ...t0.time, scheduleDuration: 4 } });
  S().runCPM();
  const shifted = await callOk('baseline.compare');
  const row = shifted.deviations.find((r: { taskId: string }) => r.taskId === ids[0]);
  assert(!!row, `een taak die alleen later start staat in de vergelijking, kreeg: ${JSON.stringify(shifted.deviations)}`);
  assertEq([row.status, row.deltaStart, row.deltaFinish], ['onSchedule', 1, 0], 'status volgt het einde, deltaStart toont de verschuiving');
  assert(!shifted.deviations.some((r: { taskId: string }) => r.taskId === ids[1]), 'een ongewijzigde taak blijft weg');
});

test('4. activate van de al-actieve baseline ⇒ changed:false zonder undo-stap of redo-wipe', async () => {
  reset(1);
  const id = await save('Enige');
  S().addTask({ name: 'weg' });
  S().undo();
  const undoBefore = S().historyEvents.filter(event => event.state === 'applied').length;
  const redoBefore = S().historyEvents.filter(event => event.state === 'undone').length;
  assert(redoBefore > 0, 'testopzet: er moet een redo-stack liggen');

  const d = await callOk('baseline.activate', { baselineId: id });
  assertEq(d.changed, false, 'niets veranderd');
  assert(typeof d.reason === 'string' && d.reason.length > 0, 'de reden staat erbij');
  assertEq(S().historyEvents.filter(event => event.state === 'applied').length, undoBefore, 'geen extra undo-stap voor een no-op');
  assertEq(S().historyEvents.filter(event => event.state === 'undone').length, redoBefore, 'de redo-stack van de gebruiker blijft intact');
  assertEq(S().activeBaselineId, id, 'de actieve is ongewijzigd');
});

test('5. activate null ⇒ geen actieve baseline; compare_baseline noemt de tools die wél bestaan', async () => {
  reset(2);
  await save('Nulmeting');
  const d = await callOk('baseline.activate', { baselineId: null });
  assertEq(d.changed, true, 'de actieve is losgelaten');
  assertEq(d.activeBaselineId, null, 'geen actieve meer');
  assertEq(S().activeBaselineId, null, 'store klopt');
  assert(typeof d.note === 'string' && d.note.includes('baseline.compare'), 'de note waarschuwt voor het gevolg');

  const err = await callErr('baseline.compare');
  assertEq(err.code, 'VALIDATION', 'nette VALIDATION, geen crash');
  assert(err.error.includes('baseline.activate'), `fout moet baseline.activate noemen: ${err.error}`);
  assert(err.error.includes('baseline.list'), `fout moet baseline.list noemen: ${err.error}`);

  const l = await callOk('baseline.list');
  assert(typeof l.hint === 'string' && l.hint.includes('baseline.activate'),
    `hint moet naar activate wijzen: ${String(l.hint)}`);
});

test('6. onbekend baselineId ⇒ VALIDATION met verwijzing naar baseline.list', async () => {
  reset(1);
  const id = await save('Echt');
  for (const [tool, args] of [
    ['baseline.activate', { baselineId: 'baseline-bestaat-niet' }],
    ['baseline.rename', { baselineId: 'baseline-bestaat-niet', name: 'X' }],
    ['baseline.delete', { baselineId: 'baseline-bestaat-niet' }],
  ] as const) {
    const err = await callErr(tool, args);
    assertEq(err.code, 'VALIDATION', `${tool}: VALIDATION`);
    assert(err.error.includes('baseline.list'), `${tool} moet naar de lijst-tool wijzen: ${err.error}`);
    assert(err.error.includes('baseline-bestaat-niet'), `${tool} moet het afgewezen id noemen: ${err.error}`);
  }
  assertEq(S().baselines.length, 1, 'er is niets verdwenen');
  assertEq(S().activeBaselineId, id, 'de actieve is ongemoeid');
});

test('7. rename_baseline: hernoemt echt, weigert leeg, no-opt op dezelfde naam, waarschuwt bij dubbel', async () => {
  reset(1);
  const a = await save('Oud');
  const d = await callOk('baseline.rename', { baselineId: a, name: 'Nieuw' });
  assertEq(d.changed, true, 'hernoemd');
  assertEq(d.previousName, 'Oud', 'oude naam gemeld');
  assertEq(S().baselines.find((b) => b.id === a)!.name, 'Nieuw', 'de STORE draagt de nieuwe naam');

  const leeg = await callErr('baseline.rename', { baselineId: a, name: '   ' });
  assertEq(leeg.code, 'VALIDATION', 'lege naam geweigerd');
  assert(leeg.error.includes('baseline.rename: name does not match the pattern'), `de weigering noemt het veld: ${leeg.error}`);
  assertEq(S().baselines.find((b) => b.id === a)!.name, 'Nieuw', 'naam ongewijzigd na de weigering');

  const undoBefore = S().historyEvents.filter(event => event.state === 'applied').length;
  const same = await callOk('baseline.rename', { baselineId: a, name: 'Nieuw' });
  assertEq(same.changed, false, 'zelfde naam ⇒ geen wijziging');
  assertEq(S().historyEvents.filter(event => event.state === 'applied').length, undoBefore, 'en dus geen undo-stap');

  const b = await save('Nieuw');
  const dup = await callOk('baseline.rename', { baselineId: b, name: 'Nieuw' });
  assert(typeof dup.warning === 'string' && dup.warning.includes('Nieuw'), `botsing moet gemeld worden: ${JSON.stringify(dup)}`);
});

test('8. delete_baseline van een niet-actieve ⇒ actieve blijft, telling klopt', async () => {
  reset(2);
  const oud = await save('Oud');
  const nieuw = await save('Nieuw');
  assertEq(S().activeBaselineId, nieuw, 'testopzet: de nieuwe is actief');

  const d = await callOk('baseline.delete', { baselineId: oud });
  assertEq(d.deletedBaselineId, oud, 'gemeld wat er weg is');
  assertEq(d.deletedName, 'Oud', 'met naam');
  assertEq(d.wasActive, false, 'was niet de actieve');
  assertEq(d.activeBaselineId, nieuw, 'actieve ongewijzigd');
  assertEq(d.remainingCount, 1, 'één over');
  assertEq(S().baselines.length, 1, 'store: één over');
  assertEq(S().activeBaselineId, nieuw, 'store: actieve ongewijzigd');
});

test('9. delete van de ACTIEVE ⇒ terugval op de laatst overgebleven, eerlijk gerapporteerd', async () => {
  reset(2);
  const a = await save('A');
  const b = await save('B');
  await callOk('baseline.activate', { baselineId: a });
  assertEq(S().activeBaselineId, a, 'testopzet: A is actief');

  const d = await callOk('baseline.delete', { baselineId: a });
  assertEq(d.wasActive, true, 'de verwijderde was de actieve');
  assertEq(d.previousActiveBaselineId, a, 'vorige actieve gemeld');
  assertEq(d.activeBaselineId, b, 'terugval op de overgebleven baseline');
  assertEq(d.activeBaselineName, 'B', 'met naam');
  assertEq(d.remainingCount, 1, 'één over');
  assert(typeof d.note === 'string' && d.note.includes('baseline.activate'),
    `de note moet de meetlat-verschuiving uitleggen: ${String(d.note)}`);
  assertEq(S().activeBaselineId, d.activeBaselineId, 'rapport == store (actieve)');
  assertEq(S().baselines.length, d.remainingCount, 'rapport == store (telling)');

  const cmp = await callOk('baseline.compare');
  assertEq(cmp.baselineId, b, 'compare_baseline meet nu tegen de teruggevallen baseline');
});

test('10. delete van de laatste baseline ⇒ geen actieve; compare/analyze geven nette VALIDATION', async () => {
  reset(2);
  const enige = await save('Enige');
  const d = await callOk('baseline.delete', { baselineId: enige });
  assertEq(d.wasActive, true, 'was actief');
  assertEq(d.activeBaselineId, null, 'er is er geen meer');
  assertEq(d.remainingCount, 0, 'niets over');
  assert(typeof d.note === 'string' && d.note.includes('baseline.save'),
    `de note moet de weg vooruit noemen: ${String(d.note)}`);
  assertEq(S().baselines.length, 0, 'store leeg');
  assertEq(S().activeBaselineId, null, 'store: geen actieve');

  for (const tool of ['baseline.compare', 'schedule.analyzeDelay']) {
    const err = await callErr(tool);
    assertEq(err.code, 'VALIDATION', `${tool}: nette VALIDATION, geen INTERNAL/crash`);
    assert(err.error.includes('baseline.save'), `${tool} moet een bestaande opdracht noemen: ${err.error}`);
  }
  const err = await callErr('schedule.analyzeDelay');
  assert(err.error.includes('baseline.activate'), `analyze_delay moet activate noemen: ${err.error}`);

  S().undo();
  assertEq(S().baselines.length, 1, 'undo herstelt de baseline');
  assertEq(S().activeBaselineId, enige, 'inclusief de actief-markering');
});

test('11. delete met onbekend id laat geen undo-stap of wijziging achter', async () => {
  reset(1);
  const id = await save('Blijft');
  const undoBefore = S().historyEvents.filter(event => event.state === 'applied').length;
  const err = await callErr('baseline.delete', { baselineId: 'nope' });
  assertEq(err.code, 'VALIDATION', 'VALIDATION');
  assertEq(S().baselines.length, 1, 'niets verwijderd');
  assertEq(S().activeBaselineId, id, 'actieve ongewijzigd');
  assertEq(S().historyEvents.filter(event => event.state === 'applied').length, undoBefore, 'geen achtergebleven undo-stap');
});

test('12. onbekend argument ⇒ weigering die de sleutel noemt (tool zelf)', async () => {
  reset(1);
  const id = await save('X');
  const cases: [string, Record<string, unknown>, string][] = [
    ['baseline.list', { verbose: true }, 'verbose'],
    ['baseline.activate', { baselineId: id, force: true }, 'force'],
    ['baseline.rename', { baselineId: id, name: 'Y', trim: true }, 'trim'],
    ['baseline.delete', { baselineId: id, cascade: true }, 'cascade'],
  ];
  for (const [tool, args, key] of cases) {
    const err = await callErr(tool, args);
    assertEq(err.code, 'VALIDATION', `${tool}: VALIDATION`);
    assert(err.error.includes(key), `${tool} moet de sleutel '${key}' noemen: ${err.error}`);
  }
  assertEq(S().baselines.find((b) => b.id === id)!.name, 'X', 'geen enkele weigering muteerde iets');
});

test('12b. planner_command_run weigert dezelfde sleutels en laat null door', async () => {
  reset(1);
  const id = await save('X');
  const ctx = makeCtx();
  const refused = await rpcCommand('baseline.delete', { baselineId: id, cascade: true }, ctx);
  assertEq(refused.ok, false, 'de run weigert');
  assertEq((refused as CommandErr).code, 'VALIDATION', 'VALIDATION');
  assert((refused as CommandErr).error.includes('cascade'), `de sleutel staat in de fout: ${(refused as CommandErr).error}`);
  assertEq(S().baselines.length, 1, 'niets verwijderd');

  const passed = await rpcCommand('baseline.activate', { baselineId: null }, ctx);
  assertEq(passed.ok, true, `null moet de parametercontrole passeren: ${JSON.stringify(passed)}`);
  assertEq(S().activeBaselineId, null, 'en echt landen in de store');
});

test('12c. ontbrekend verplicht veld ⇒ weigering die het veld noemt', async () => {
  reset(1);
  await save('X');
  const a = await callErr('baseline.activate', {});
  assert(a.error.includes('baselineId'), `activate moet baselineId eisen: ${a.error}`);
  const r = await callErr('baseline.rename', { baselineId: S().baselines[0].id });
  assert(r.error.includes('name'), `rename moet name eisen: ${r.error}`);
  const d = await callErr('baseline.delete', {});
  assert(d.error.includes('baselineId'), `delete moet baselineId eisen: ${d.error}`);
});

test('13. runCommands met activate + rename + delete ⇒ een undo-stap per opdracht, alles uitgevoerd', async () => {
  reset(2);
  const a = await save('A');
  const b = await save('B');
  const undoBefore = S().historyEvents.filter(event => event.state === 'applied').length;

  const ran = await runCommands([
    { command: 'baseline.activate', params: { baselineId: a } },
    { command: 'baseline.rename', params: { baselineId: a, name: 'A-hernoemd' } },
    { command: 'baseline.delete', params: { baselineId: b } },
    { command: 'baseline.list' },
  ], makeCtx());
  assertEq(ran.ok, true, `alle opdrachten uitgevoerd: ${JSON.stringify(ran)}`);
  assertEq(ran.results.length, 4, 'vier resultaten');
  assertEq(S().baselines.length, 1, 'B is weg');
  assertEq(S().baselines[0].name, 'A-hernoemd', 'A is hernoemd');
  assertEq(S().activeBaselineId, a, 'A is actief');
  assertEq(S().historyEvents.filter(event => event.state === 'applied').length, undoBefore + 3, 'een undo-stap per wijzigende opdracht');

  const last = ran.results[3];
  assert(JSON.stringify(last.ok ? last.data : null).includes('A-hernoemd'), `de leesopdracht ziet de nieuwe naam: ${JSON.stringify(last)}`);

  S().undo();
  assertEq(S().baselines.length, 2, 'undo brengt B terug');
  S().undo();
  assertEq(S().baselines.find((x) => x.id === a)!.name, 'A', 'en de oude naam');
  S().undo();
  assertEq(S().activeBaselineId, b, 'en de oude actieve');
});

test('14. runCommands: een onbekende sleutel ⇒ niets uitgevoerd; een onbekend id ⇒ stopt daar', async () => {
  reset(2);
  const a = await save('A');
  await save('B');
  await callOk('baseline.activate', { baselineId: a });
  const before = JSON.stringify({ b: S().baselines, act: S().activeBaselineId });
  const undoBefore = S().historyEvents.filter(event => event.state === 'applied').length;

  const bad = await runCommands([
    { command: 'baseline.rename', params: { baselineId: a, name: 'Zou-niet-mogen' } },
    { command: 'baseline.delete', params: { baselineId: a, cascade: true } },
  ], makeCtx());
  assertEq(bad.ok, false, 'geweigerd');
  assertEq(bad.code, 'VALIDATION', 'parameterfout in opdracht 2');
  assert(String(bad.error).startsWith('Nothing was run. Command 2:') && String(bad.error).includes('cascade'), `de sleutel wordt genoemd: ${bad.error}`);
  assertEq(bad.results.length, 0, 'geen resultaten');
  assertEq(JSON.stringify({ b: S().baselines, act: S().activeBaselineId }), before, 'opdracht 1 is niet uitgevoerd');
  assertEq(S().historyEvents.filter(event => event.state === 'applied').length, undoBefore, 'geen undo-stap');

  const bad2 = await runCommands([
    { command: 'baseline.rename', params: { baselineId: a, name: 'Wel-uitgevoerd' } },
    { command: 'baseline.activate', params: { baselineId: 'bestaat-niet' } },
  ], makeCtx());
  assertEq(bad2.ok, false, 'geweigerd');
  assertEq(bad2.code, 'VALIDATION', 'onbekend id in opdracht 2');
  assert(String(bad2.error).includes('baseline.list'), `de fout wijst de weg: ${bad2.error}`);
  assertEq(bad2.results.map((r) => r.ok), [true, false], 'opdracht 1 uitgevoerd, opdracht 2 niet');
  assertEq(S().baselines.find((x) => x.id === a)!.name, 'Wel-uitgevoerd', 'opdracht 1 blijft staan');
  assertEq(S().activeBaselineId, a, 'de actieve baseline is ongewijzigd');
});

test('15. baselines (meerdere, namen met apostrof) + actief-markering overleven writeIFC→readIFC', async () => {
  reset(3);
  const a = await save("Nulmeting 'A', v2");
  const b = await save('Tweede meting');
  await callOk('baseline.activate', { baselineId: a });

  const ifc = writeIFC(buildWriteIFCInput(S(), 'planOnly'));
  const back = prepareLoadedPayload(payloadFromImport(readIFC(ifc), null), { recompute: false });
  assertEq(back.baselines?.length, 2, 'beide baselines komen terug');
  assertEq(back.baselines?.map((x) => x.name), ["Nulmeting 'A', v2", 'Tweede meting'], 'namen (incl. apostrof/komma) intact');
  assertEq(back.baselines?.map((x) => x.id), [a, b], "id's intact");
  assertEq(back.activeBaselineId, a, 'de actief-markering overleeft de round-trip');
  assertEq(back.baselines?.[0].tasks.length, 3, 'de vastgelegde taken komen mee');
  assertEq(back.baselines?.[0].projectEnd, S().baselines[0].projectEnd, 'projecteinde intact');
  assertEq(back.baselines?.[0].projectDuration, S().baselines[0].projectDuration, 'projectduur intact');
});

test('15b. "geen actieve baseline" round-trippt óók (activate null blijft null na herladen)', async () => {
  reset(2);
  await save('Eén');
  await callOk('baseline.activate', { baselineId: null });
  const back = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly')));
  assertEq(back.baselines?.length, 1, 'de baseline blijft bestaan');
  assertEq(back.activeBaselineId, null, 'en er is nog steeds geen actieve');
});

test('17. pauze / alleen-lezen weigeren zowel de echte mutatie als het no-op-snelpad', async () => {
  reset(1);
  const a = await save('A');
  const b = await save('B');

  for (const flag of ['paused', 'readOnly'] as const) {
    const ctx = makeCtx({ [flag]: true } as CommandContextOverrides);
    const noop = await callErr('baseline.activate', { baselineId: b }, ctx);
    assertEq(noop.code, flag === 'paused' ? 'PAUSED' : 'READ_ONLY', `${flag}: no-op-pad geweigerd`);
    const mut = await callErr('baseline.activate', { baselineId: a }, ctx);
    assertEq(mut.code, flag === 'paused' ? 'PAUSED' : 'READ_ONLY', `${flag}: mutatie-pad geweigerd`);
    const del = await callErr('baseline.delete', { baselineId: a }, ctx);
    assertEq(del.code, flag === 'paused' ? 'PAUSED' : 'READ_ONLY', `${flag}: delete geweigerd`);
    const ren = await callErr('baseline.rename', { baselineId: b, name: 'B' }, ctx);
    assertEq(ren.code, flag === 'paused' ? 'PAUSED' : 'READ_ONLY', `${flag}: rename-no-op geweigerd`);
  }
  assertEq(S().baselines.length, 2, 'niets verwijderd');
  assertEq(S().activeBaselineId, b, 'niets geactiveerd');

  const l = await callOk('baseline.list', {}, makeCtx({ paused: true, readOnly: true }));
  assertEq(l.count, 2, 'list_baselines blijft beschikbaar');
});

await run();
