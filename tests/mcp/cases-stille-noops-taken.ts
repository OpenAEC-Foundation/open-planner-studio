import { appStoreContext, makeMcpContext, useAppStore, test, assert, assertEq, run, command } from './harness';
import type { CommandContext, CommandResult, CommandOk } from '@/commands/command';

const store = useAppStore;

function reset(): void {
  store.getState().newProject();
}

function makeCtx(): CommandContext {
  return makeMcpContext(appStoreContext, {
    expectedDocId: store.getState().activeDocumentId,
  });
}

async function call(name: string, args: unknown): Promise<CommandResult> {
  return await command(name, args, makeCtx());
}

function okData(res: CommandResult): any {
  assert(res.ok, `verwachtte ok, kreeg fout: ${res.ok ? '' : res.error}`);
  return (res as CommandOk).data as any;
}
function rejections(res: CommandResult): { id: string; reason: string }[] {
  return (res as CommandOk).itemRejections ?? [];
}
function taskById(id: string) {
  return store.getState().tasks.find((t) => t.id === id);
}

test('K3: progress { percent: 50 } ⇒ VALIDATION die de juiste sleutel noemt, taak blijft 0%', async () => {
  reset();
  const id = store.getState().addTask({ name: 'k3-percent' });
  store.getState().setProject({ statusDate: '2027-01-01' });

  const res = await call('task.update', { updates: [{ id, progress: { percent: 50 } }] });
  assert(!res.ok, 'geweigerd');
  assertEq((res as { code: string }).code, 'VALIDATION', 'VALIDATION');
  const reason = (res as { error: string }).error;
  assert(reason.includes('updates[0].progress.percent is not a parameter'), `de weigering noemt de sleutel: ${reason}`);
  assert(reason.includes('completion'), `de weigering wijst de juiste sleutel aan: ${reason}`);
  assertEq(taskById(id)!.time.completion, 0, 'de voortgang staat nog steeds op 0');
});

test('K3: leeg progress-object ⇒ weigering (was: touchesProgress=false ⇒ applied=true)', async () => {
  reset();
  const id = store.getState().addTask({ name: 'k3-leeg' });
  store.getState().setProject({ statusDate: '2027-01-01' });

  const res = await call('task.update', { updates: [{ id, progress: {} }] });
  assertEq(okData(res).updated, [], 'niets bijgewerkt');
  assertEq(rejections(res).length, 1, 'één weigering');
  assert(/empty|at least/.test(rejections(res)[0].reason), `reden: ${rejections(res)[0].reason}`);
});

test('K3: leeg progress-object omzeilt de STATUSDATUM-guard niet meer', async () => {
  reset();
  const id = store.getState().addTask({ name: 'k3-geen-statusdatum' });
  const res = await call('task.update', { updates: [{ id, progress: {} }] });
  assertEq(okData(res).updated, [], 'niets bijgewerkt');
  assertEq(rejections(res).length, 1, 'één weigering');
});

test('K3: geldige progress-sleutels blijven gewoon werken (geen regressie)', async () => {
  reset();
  const id = store.getState().addTask({ name: 'k3-goed' });
  store.getState().runCPM();
  store.getState().setProject({ statusDate: '2027-01-01' });

  const res = await call('task.update', { updates: [{ id, progress: { completion: 40 } }] });
  assertEq(okData(res).updated, [id], 'de taak is bijgewerkt');
  assertEq(rejections(res).length, 0, 'geen weigeringen');
  assertEq(taskById(id)!.time.completion, 0.4, 'completion 40% ⇒ 0.4');
});

test('K3: actualStart als null blijft de WIS-vorm (geen valse weigering)', async () => {
  reset();
  const id = store.getState().addTask({ name: 'k3-wis' });
  store.getState().runCPM();
  store.getState().setProject({ statusDate: '2027-01-01' });
  await call('task.update', { updates: [{ id, progress: { completion: 40 } }] });
  assert(taskById(id)!.time.actualStart, 'actualStart is afgeleid');

  const res = await call('task.update', { updates: [{ id, progress: { completion: 0, actualStart: null } }] });
  assertEq(rejections(res), [], `null moet de wis-vorm blijven, kreeg: ${JSON.stringify(rejections(res))}`);
  assertEq(okData(res).updated, [id], 'wissen telt als update');
});

test('K3: onzin-datum in progress ⇒ weigering met reden (geen stille verdamping)', async () => {
  reset();
  const id = store.getState().addTask({ name: 'k3-datum' });
  store.getState().setProject({ statusDate: '2027-01-01' });
  const res = await call('task.update', { updates: [{ id, progress: { actualStart: 'gisteren' } }] });
  assertEq(okData(res).updated, [], 'niets bijgewerkt');
  assert(/ISO date/.test(rejections(res)[0].reason), `reden: ${rejections(res)[0].reason}`);
});

async function twoTasks(): Promise<[string, string]> {
  reset();
  const a = store.getState().addTask({ name: 'A' });
  const b = store.getState().addTask({ name: 'B' });
  return [a, b];
}

test('K4: lag "5" (numerieke string) ⇒ lag 5, niet stil 0', async () => {
  const [a, b] = await twoTasks();
  const res = await call('dependency.add', {
    dependencies: [{ predecessorId: a, successorId: b, type: 'FINISH_START', lag: '5' }],
  });
  assertEq(okData(res).added.length, 1, 'relatie toegevoegd');
  assertEq(store.getState().sequences[0].lagDays, 5, 'de lag is ECHT 5 (was stil 0)');
});

test('H2: leeskant-lagvormen "+2d" / "-1d" / "2d" worden omgezet', async () => {
  for (const [input, expect] of [['+2d', 2], ['-1d', -1], ['2d', 2]] as [string, number][]) {
    const [a, b] = await twoTasks();
    const res = await call('dependency.add', {
      dependencies: [{ predecessorId: a, successorId: b, type: 'FS', lag: input }],
    });
    assertEq(okData(res).added.length, 1, `${input}: relatie toegevoegd`);
    assertEq(store.getState().sequences[0].lagDays, expect, `${input} ⇒ lagDays ${expect}`);
  }
});

test('H2: procent-lag "+50%" wordt GEZET als lagPercent (leeskant-vorm is nu terugschrijfbaar)', async () => {
  const [a, b] = await twoTasks();
  const res = await call('dependency.add', {
    dependencies: [{ predecessorId: a, successorId: b, type: 'FS', lag: '+50%' }],
  });
  assertEq(okData(res).added.length, 1, 'relatie toegevoegd');
  assertEq(store.getState().sequences[0].lagPercent, 50, 'lagPercent is echt 50');
  assertEq(store.getState().sequences[0].lagDays, 0, 'dag-lag blijft 0 (procent sluit dagen uit)');
});

test('K4: onzin-lag: "morgen" ⇒ zachte weigering per item; true en {} ⇒ VALIDATION', async () => {
  const [a, b] = await twoTasks();
  const res = await call('dependency.add', {
    dependencies: [{ predecessorId: a, successorId: b, type: 'FINISH_START', lag: 'morgen' }],
  });
  assertEq(okData(res).added, [], '"morgen": niets toegevoegd');
  assertEq(store.getState().sequences.length, 0, '"morgen": store blijft leeg');
  assertEq(rejections(res).length, 1, '"morgen": één weigering');

  for (const [bad, got] of [[true, 'boolean true'], [{}, 'object']] as [unknown, string][]) {
    const [c, d] = await twoTasks();
    const refused = await call('dependency.add', {
      dependencies: [{ predecessorId: c, successorId: d, type: 'FINISH_START', lag: bad }],
    });
    assert(!refused.ok, `${JSON.stringify(bad)}: geweigerd`);
    assertEq((refused as { code: string }).code, 'VALIDATION', `${JSON.stringify(bad)}: VALIDATION`);
    assert((refused as { error: string }).error.startsWith(`dependency.add: dependencies[0].lag must be number or string, got ${got}`),
      `${JSON.stringify(bad)}: de fout noemt het veld: ${(refused as { error: string }).error}`);
    assertEq(store.getState().sequences.length, 0, `${JSON.stringify(bad)}: store blijft leeg`);
  }
});

test('K4: lag weglaten blijft 0 (default ongewijzigd)', async () => {
  const [a, b] = await twoTasks();
  const res = await call('dependency.add', { dependencies: [{ predecessorId: a, successorId: b, type: 'FS' }] });
  assertEq(okData(res).added.length, 1, 'relatie toegevoegd');
  assertEq(store.getState().sequences[0].lagDays, 0, 'default 0');
});

test('H1: de KORTE typenotatie van de leeskant (FS/SS/FF/SF) wordt geaccepteerd en vertaald', async () => {
  const pairs: [string, string][] = [
    ['FS', 'FINISH_START'],
    ['SS', 'START_START'],
    ['FF', 'FINISH_FINISH'],
    ['SF', 'START_FINISH'],
  ];
  for (const [short, long] of pairs) {
    const [a, b] = await twoTasks();
    const res = await call('dependency.add', { dependencies: [{ predecessorId: a, successorId: b, type: short }] });
    assertEq(okData(res).added.length, 1, `${short}: relatie toegevoegd`);
    assertEq(store.getState().sequences[0].type, long, `${short} ⇒ ${long}`);
  }
});

test('H1: dedup werkt over de NOTATIEGRENS heen (FS na FINISH_START is een duplicaat)', async () => {
  const [a, b] = await twoTasks();
  await call('dependency.add', { dependencies: [{ predecessorId: a, successorId: b, type: 'FINISH_START' }] });
  const res = await call('dependency.add', { dependencies: [{ predecessorId: a, successorId: b, type: 'FS' }] });
  assertEq(okData(res).added, [], 'geen tweede relatie');
  assertEq(store.getState().sequences.length, 1, 'nog steeds één relatie');
  assert(/already existed/.test(rejections(res)[0].reason), `reden: ${rejections(res)[0].reason}`);
});

test('H1: een écht onbekend type blijft geweigerd, mét de geldige verzameling in de reden', async () => {
  const [a, b] = await twoTasks();
  const res = await call('dependency.add', { dependencies: [{ predecessorId: a, successorId: b, type: 'XX' }] });
  assert(!res.ok, 'geweigerd');
  assertEq((res as { code: string }).code, 'VALIDATION', 'VALIDATION');
  const reason = (res as { error: string }).error;
  assert(reason.includes('dependencies[0].type must be one of') && reason.includes('"FINISH_START"') && reason.includes('"FS"'),
    `reden noemt beide notaties: ${reason}`);
  assertEq(store.getState().sequences.length, 0, 'niets toegevoegd');
});

test('K5: undo op een LEGE stack ⇒ ok maar `undone: false` + reden', async () => {
  reset();
  store.setState((s) => { s.historyEvents = []; s.nextHistorySequence = 1; });
  const res = await call('edit.undo', {});
  const data = okData(res);
  assertEq(data.undone, false, 'niets teruggedraaid');
  assertEq(data.undoDepth, 0, 'undoDepth 0');
  assert(typeof data.reason === 'string' && data.reason.length > 0, 'er staat een reden bij');
});

test('K5: redo op een LEGE stack ⇒ ok maar `redone: false`', async () => {
  reset();
  store.setState((s) => { s.historyEvents = []; s.nextHistorySequence = 1; });
  const data = okData(await call('edit.redo', {}));
  assertEq(data.redone, false, 'niets opnieuw uitgevoerd');
  assertEq(data.redoDepth, 0, 'redoDepth 0');
});

test('K5: drie undo\'s op één mutatie ⇒ true, false, false (was: 3× identiek ok)', async () => {
  reset();
  store.setState((s) => { s.historyEvents = []; s.nextHistorySequence = 1; });
  await call('task.add', { tasks: [{ tempId: 'tmp-u', name: 'undo-doel' }] });
  assertEq(store.getState().tasks.length, 1, 'één taak aangemaakt');

  const first = okData(await call('edit.undo', {}));
  assertEq(first.undone, true, 'de eerste undo landde');
  assertEq(store.getState().tasks.length, 0, 'de taak is weg');
  assertEq(okData(await call('edit.undo', {})).undone, false, 'de tweede undo had niets te doen');
  assertEq(okData(await call('edit.undo', {})).undone, false, 'de derde undo ook niet');
});

test('K5: undo rapporteert de resterende stackdiepte van BEIDE stacks', async () => {
  reset();
  store.setState((s) => { s.historyEvents = []; s.nextHistorySequence = 1; });
  await call('task.add', { tasks: [{ tempId: 'tmp-d1', name: 'd1' }] });
  await call('task.add', { tasks: [{ tempId: 'tmp-d2', name: 'd2' }] });
  const data = okData(await call('edit.undo', {}));
  assertEq(data.undone, true, 'teruggedraaid');
  assertEq(data.undoDepth, 1, 'nog één stap terug beschikbaar');
  assertEq(data.redoDepth, 1, 'en één stap vooruit');
});

test('M1: een verzameltaak wissen rapporteert de VOLLEDIGE cascade, niet alleen het gevraagde id', async () => {
  reset();
  const parent = store.getState().addTask({ name: 'ouder' });
  const kid1 = store.getState().addTask({ name: 'kind1', parentId: parent });
  const kid2 = store.getState().addTask({ name: 'kind2', parentId: parent });
  const grand = store.getState().addTask({ name: 'kleinkind', parentId: kid1 });
  const outsider = store.getState().addTask({ name: 'buitenstaander' });
  store.getState().addSequence({ predecessorId: kid2, successorId: outsider, type: 'FINISH_START', lagDays: 0 });

  const data = okData(await call('task.delete', { ids: [parent] }));
  assertEq(data.deleted, [parent], '`deleted` blijft de gevraagde id\'s');
  assertEq(data.deletedTaskCount, 4, 'er zijn ECHT vier taken weg (ouder + 2 kinderen + kleinkind)');
  assertEq([...data.deletedTaskIds].sort(), [parent, kid1, kid2, grand].sort(), 'alle verwijderde id\'s worden gemeld');
  assertEq([...data.cascadedTaskIds].sort(), [kid1, kid2, grand].sort(), 'de niet-gevraagde meegewiste taken staan apart');
  assertEq(data.removedDependencyCount, 1, 'de meegewiste relatie wordt geteld');
  assertEq(store.getState().tasks.length, 1, 'alleen de buitenstaander blijft over');
});

test('M1: ouder ÉN kind in dezelfde ids-array ⇒ beide succes, geen "bestaat niet"-weigering', async () => {
  reset();
  const parent = store.getState().addTask({ name: 'ouder' });
  const kid = store.getState().addTask({ name: 'kind', parentId: parent });

  const res = await call('task.delete', { ids: [parent, kid] });
  const data = okData(res);
  assertEq(rejections(res), [], 'een volstrekt redelijk verzoek levert GEEN weigering meer op');
  assertEq([...data.deleted].sort(), [parent, kid].sort(), 'beide gevraagde id\'s tellen als verwijderd');
  assertEq(data.deletedTaskCount, 2, 'twee taken echt weg');
  assertEq(store.getState().tasks.length, 0, 'de boom is leeg');
});

test('M1: hetzelfde id tweemaal in `ids` ⇒ één keer in het rapport, geen weigering', async () => {
  reset();
  const a = store.getState().addTask({ name: 'dubbel' });
  const res = await call('task.delete', { ids: [a, a] });
  assertEq(okData(res).deleted, [a], 'geen dubbele vermelding');
  assertEq(okData(res).deletedTaskCount, 1, 'één taak echt weg');
  assertEq(rejections(res), [], 'een dubbel id is geen weigering');
});

test('M1: een id dat NOOIT bestond blijft een zachte weigering', async () => {
  reset();
  const a = store.getState().addTask({ name: 'echt' });
  const res = await call('task.delete', { ids: [a, 'bestaat-niet'] });
  assertEq(okData(res).deleted, [a], 'alleen het bestaande id');
  assertEq(rejections(res).length, 1, 'één weigering');
  assert(rejections(res)[0].id === 'bestaat-niet', 'de weigering noemt het onbekende id');
});

test('M1: toewijzingen van de subboom worden geteld', async () => {
  reset();
  const parent = store.getState().addTask({ name: 'ouder' });
  const kid = store.getState().addTask({ name: 'kind', parentId: parent });
  const rid = store.getState().addResource({ name: 'R', maxUnits: 1 } as any);
  store.getState().assignResource(kid, rid, 1);

  const data = okData(await call('task.delete', { ids: [parent] }));
  assertEq(data.removedAssignmentCount, 1, 'de meegewiste toewijzing wordt geteld');
});

test('L3: move_task met een niet-numerieke `position` ⇒ VALIDATION, niet stil genegeerd', async () => {
  reset();
  const a = store.getState().addTask({ name: 'a' });
  const res = await call('task.move', { id: a, newParentId: null, position: 'abc' });
  assertEq(res.ok, false, 'de call wordt geweigerd');
  assertEq((res as any).code, 'VALIDATION', 'code VALIDATION');
  assert(/position/.test((res as any).error), `de fout noemt het veld: ${(res as any).error}`);
});

test('L3: een geldige `position` blijft gewoon werken (en klemt stil)', async () => {
  reset();
  const p = store.getState().addTask({ name: 'ouder' });
  const k1 = store.getState().addTask({ name: 'k1', parentId: p });
  store.getState().addTask({ name: 'k2', parentId: p });
  const los = store.getState().addTask({ name: 'los' });

  okData(await call('task.move', { id: los, newParentId: p, position: 0 }));
  assertEq(store.getState().tasks.find((t) => t.id === p)!.childIds[0], los, 'op index 0 ingevoegd');
  okData(await call('task.move', { id: k1, newParentId: p, position: 99 }));
  const kids = store.getState().tasks.find((t) => t.id === p)!.childIds;
  assertEq(kids[kids.length - 1], k1, 'geklemd naar de laatste positie');
});

await run();
