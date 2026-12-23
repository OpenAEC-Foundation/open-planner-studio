import { appStoreContext, makeMcpContext, useAppStore, test, assert, assertEq, run, type CommandContextOverrides } from './harness';
import { execute } from '@/commands/execute';
import { getCommand } from '@/commands/registry';
import { runCommands } from '@/commands/runCommands';
import { handleMcpMessage } from '@/services/mcp/dispatcher';
import { RUN_TOOL } from '@/services/mcp/commandTools';
import type { CommandContext, CommandResult, CommandOk } from '@/commands/command';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { readIFC } from '@/services/ifc/ifcReader';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { nextFreePaletteColor } from '@/engine/renderer/resourcePalette';
import type { Task } from '@/types/task';

const store = useAppStore;

store.getState().addTask({ name: 'warmup' });
store.getState().undo();

function reset(): void {
  store.getState().newProject();
}

function makeCtx(overrides: CommandContextOverrides = {}): CommandContext {
  return makeMcpContext(appStoreContext, {
    expectedDocId: store.getState().activeDocumentId,
    ...overrides,
  });
}

async function call(id: string, params: unknown, ctx: CommandContext = makeCtx()): Promise<CommandResult> {
  return await execute(id, params, ctx);
}
function okData(res: CommandResult): any {
  assert(res.ok, `verwachtte ok, kreeg fout: ${res.ok ? '' : res.error}`);
  return (res as CommandOk).data as any;
}
function schemaRefusal(res: CommandResult): string {
  assert(!res.ok && res.code === 'VALIDATION' && res.error.startsWith('resource.edit: '), `verwachtte VALIDATION met pad, kreeg: ${JSON.stringify(res).slice(0, 300)}`);
  return res.ok ? '' : res.error;
}

function refusal(res: CommandResult, id?: string): string {
  assert(!res.ok && res.code === 'VALIDATION', `verwachtte VALIDATION, kreeg: ${JSON.stringify(res).slice(0, 300)}`);
  const error = res.ok ? '' : res.error;
  assert(error.startsWith('Nothing was changed'), `de fout zegt dat er niets veranderde: ${error}`);
  if (id) assert(error.includes(id), `de fout noemt ${id}: ${error}`);
  return error;
}
async function makeResource(fields: Record<string, unknown>): Promise<string> {
  const data = okData(await call('resource.edit', { actions: [{ action: 'create', ...fields }] }));
  return data.resources[0].id as string;
}
function addTask(name: string, durationDays = 5): string {
  const id = store.getState().addTask({ name });
  const t = store.getState().tasks.find((x) => x.id === id)!;
  store.getState().updateTask(id, { time: { ...t.time, scheduleDuration: durationDays } });
  return id;
}

test('create: alle schrijfbare velden landen en komen 1-op-1 terug uit list_resources', async () => {
  reset();
  store.getState().ensureProjectCalendarInLibrary();
  const calId = store.getState().project.calendarId;

  const crewId = await makeResource({ name: 'Ploeg A', type: 'CREW' });
  const createRes = await call('resource.edit', {
    actions: [{
      action: 'create',
      tempId: 'tmp-kraan',
      name: 'Torenkraan 2',
      type: 'EQUIPMENT',
      description: 'Tweede kraan, oostzijde',
      maxUnits: 2,
      costPerHour: 87.5,
      calendarId: calId,
      parentId: crewId,
      availabilitySteps: [{ from: '2026-09-01', maxUnits: 1 }, { from: '2026-07-01', maxUnits: 2 }],
    }],
  });
  const data = okData(createRes);
  assertEq(data.resources.length, 1, 'precies één resource aangemaakt');
  const id = data.resources[0].id as string;
  assertEq(data.created['tmp-kraan'], id, '`created` draagt de tempId→echt-id-map (batch-contract)');

  const res = store.getState().resources.find((r) => r.id === id)!;
  assertEq(res.name, 'Torenkraan 2', 'naam');
  assertEq(res.type, 'EQUIPMENT', 'type');
  assertEq(res.description, 'Tweede kraan, oostzijde', 'description');
  assertEq(res.maxUnits, 2, 'maxUnits');
  assertEq(res.costPerHour, 87.5, 'costPerHour');
  assertEq(res.calendarId, calId, 'calendarId');
  assertEq(res.parentId, crewId, 'parentId');
  assertEq(res.availabilitySteps, [{ from: '2026-07-01', maxUnits: 2 }, { from: '2026-09-01', maxUnits: 1 }],
    'availabilitySteps chronologisch gesorteerd opgeslagen');

  const list = okData(await call('resource.list', {}));
  const row = list.resources.find((r: any) => r.id === id);
  assert(row, 'de nieuwe resource staat in list_resources');
  for (const key of ['name', 'type', 'maxUnits', 'costPerHour', 'calendarId', 'description', 'parentId', 'availabilitySteps']) {
    assert(key in row, `list_resources geeft \`${key}\` terug (schrijfkant spreekt de leeskant)`);
  }
  assertEq(row.availabilitySteps, res.availabilitySteps, 'availabilitySteps identiek gelezen');
  assertEq(row.parentId, crewId, 'parentId identiek gelezen');
});

test('bulk: 2× create + 1 update = precies één undo-stap; één undo draait alles terug', async () => {
  reset();
  const bestaand = await makeResource({ name: 'Betonploeg' });
  const undoLen = store.getState().historyEvents.filter(event => event.state === 'applied').length;
  const data = okData(await call('resource.edit', {
    actions: [
      { action: 'create', name: 'Kraan 1', type: 'EQUIPMENT' },
      { action: 'create', name: 'Kraan 2', type: 'EQUIPMENT', maxUnits: 3 },
      { action: 'update', id: bestaand, name: 'Betonploeg Noord' },
    ],
  }));
  assertEq(data.resources.length, 2, 'twee aangemaakt');
  assertEq(data.updated.length, 1, 'één gewijzigd');
  assertEq(store.getState().historyEvents.filter(event => event.state === 'applied').length, undoLen + 1, 'bulk over 3 acties = precies één undo-stap');
  assertEq(store.getState().resources.length, 3, 'drie resources');

  store.getState().undo();
  assertEq(store.getState().resources.length, 1, 'één undo verwijdert BEIDE nieuwe resources');
  assertEq(store.getState().resources[0].name, 'Betonploeg', 'en draait de hernoeming terug');
});

test('update: hernoemen en capaciteit/tarief wijzigen', async () => {
  reset();
  const id = await makeResource({ name: 'Kraan', type: 'EQUIPMENT', maxUnits: 1, costPerHour: 50 });
  const data = okData(await call('resource.edit', {
    actions: [{ action: 'update', id, name: 'Torenkraan', maxUnits: 4, costPerHour: 120 }],
  }));
  assertEq(data.updated[0].changedFields.sort(), ['costPerHour', 'maxUnits', 'name'], 'de gewijzigde velden worden benoemd');
  const r = store.getState().resources.find((x) => x.id === id)!;
  assertEq([r.name, r.maxUnits, r.costPerHour], ['Torenkraan', 4, 120], 'alle drie de waarden staan in de store');
});

test('update: `null` WIST een optioneel veld (en laat de sleutel niet als undefined achter)', async () => {
  reset();
  store.getState().ensureProjectCalendarInLibrary();
  const calId = store.getState().project.calendarId;
  const crew = await makeResource({ name: 'Ploeg', type: 'CREW' });
  const id = await makeResource({
    name: 'Metselaar', costPerHour: 45, calendarId: calId, parentId: crew,
    availabilitySteps: [{ from: '2026-05-01', maxUnits: 2 }],
  });
  okData(await call('resource.edit', {
    actions: [{ action: 'update', id, costPerHour: null, calendarId: null, parentId: null, availabilitySteps: [] }],
  }));
  const r = store.getState().resources.find((x) => x.id === id)! as unknown as Record<string, unknown>;
  for (const key of ['costPerHour', 'calendarId', 'parentId', 'availabilitySteps']) {
    assert(!(key in r), `\`${key}\` is ECHT weg (geen sleutel-met-undefined; dat houdt de IFC-round-trip schoon)`);
  }
});

test('update: availabilitySteps met een stap naar 0 (bv. uit MS Project XML) blijft bewerkbaar', async () => {
  reset();
  const id = await makeResource({ name: 'Kraan' });
  okData(await call('resource.edit', {
    actions: [{ action: 'update', id, availabilitySteps: [{ from: '1984-01-01', maxUnits: 0 }, { from: '2026-11-09', maxUnits: 3 }] }],
  }));
  const r = store.getState().resources.find((x) => x.id === id)!;
  assertEq(r.availabilitySteps, [{ from: '1984-01-01', maxUnits: 0 }, { from: '2026-11-09', maxUnits: 3 }], 'de nulstap staat erin');
  const neg = await call('resource.edit', {
    actions: [{ action: 'update', id, availabilitySteps: [{ from: '2026-11-09', maxUnits: -1 }] }],
  });
  assert(!neg.ok && neg.code === 'VALIDATION' && neg.error.includes('availabilitySteps[0].maxUnits must be ≥ 0'),
    `een negatieve stap wordt geweigerd: ${JSON.stringify(neg).slice(0, 300)}`);
});

test('update zonder velden ⇒ geweigerd (nooit `ok` zonder effect)', async () => {
  reset();
  const id = await makeResource({ name: 'Timmerman' });
  const before = JSON.stringify(store.getState().resources);
  const res = await call('resource.edit', { actions: [{ action: 'update', id }] });
  const reason = refusal(res, id);
  assert(reason.includes('no changes'), `de reden benoemt het lege effect: ${reason}`);
  assert(reason.includes('maxUnits'), `de reden noemt de bruikbare velden: ${reason}`);
  assertEq(JSON.stringify(store.getState().resources), before, 'niets gewijzigd');
});

test('onbekend id ⇒ geweigerd; nul uitvoerbare items betreedt GEEN transactie', async () => {
  reset();
  addTask('A');
  store.getState().updateTask(store.getState().tasks[0].id, { name: 'A2' });
  store.getState().undo();
  const redoLen = store.getState().historyEvents.filter(event => event.state === 'undone').length;
  assert(redoLen > 0, 'er staat iets op de redo-stack (voorwaarde van deze test)');
  const undoLen = store.getState().historyEvents.filter(event => event.state === 'applied').length;

  const res = await call('resource.edit', { actions: [{ action: 'update', id: 'res-bestaat-niet', name: 'X' }] });
  const reason = refusal(res, 'res-bestaat-niet');
  assert(reason.includes('resource.list'), `de reden noemt het alternatief: ${reason}`);
  assertEq(store.getState().historyEvents.filter(event => event.state === 'applied').length, undoLen, 'geen spurious undo-snapshot');
  assertEq(store.getState().historyEvents.filter(event => event.state === 'undone').length, redoLen, 'de redo-stack van de gebruiker blijft intact');
});

test('onbekende sleutel ⇒ weigering die de SLEUTEL noemt én het alternatief opsomt', async () => {
  reset();
  const id = await makeResource({ name: 'Kraan', type: 'EQUIPMENT' });
  const res = await call('resource.edit', {
    actions: [{ action: 'update', id, capacity: 4 }],
  });
  const reason = schemaRefusal(res);
  assert(reason.includes('actions[0].capacity is not a parameter'), `de reden noemt de foute sleutel: ${reason}`);
  assert(reason.includes('maxUnits'), `de reden noemt het juiste veld: ${reason}`);
  assertEq(store.getState().resources.find((r) => r.id === id)!.maxUnits, 1, 'er is niets stil gewijzigd');

  const res2 = await call('resource.edit', { actions: [{ action: 'create', name: 'X', units: 2 }] });
  assert(schemaRefusal(res2).includes('actions[0].units is not a parameter'), 'ook create weigert een onbekende sleutel bij naam');
  assertEq(store.getState().resources.length, 1, 'er is geen resource aangemaakt');
});

test('onbekend `type` en ongeldige `maxUnits` worden geweigerd, met het geldige domein erbij', async () => {
  reset();
  const res = await call('resource.edit', {
    actions: [
      { action: 'create', name: 'Fout type', type: 'equipment' },
      { action: 'create', name: 'Fout maxUnits', maxUnits: 0 },
      { action: 'create', name: 'Goed' },
    ],
  });
  assert(!res.ok && res.code === 'VALIDATION', `VALIDATION verwacht, kreeg ${JSON.stringify(res).slice(0, 300)}`);
  const error = res.ok ? '' : res.error;
  assert(error.includes('actions[0].type') && error.includes('EQUIPMENT') && error.includes('"equipment"'), `het type-domein staat erbij: ${error}`);
  assert(error.includes('actions[1].maxUnits must be > 0'), `de maxUnits-regel staat erbij: ${error}`);
  assertEq(store.getState().resources.map((x) => x.name), [], 'niets aangemaakt');
});

test('delete van een resource mét toewijzingen wordt zonder `cascade` geweigerd', async () => {
  reset();
  const t1 = addTask('Storten');
  const t2 = addTask('Vlinderen');
  const id = await makeResource({ name: 'Betonpomp', type: 'EQUIPMENT' });
  okData(await call('assignment.edit', {
    actions: [
      { action: 'add', taskId: t1, resourceId: id, unitsPerDay: 1 },
      { action: 'add', taskId: t2, resourceId: id, unitsPerDay: 1 },
    ],
  }));
  const undoLen = store.getState().historyEvents.filter(event => event.state === 'applied').length;

  const res = await call('resource.edit', { actions: [{ action: 'delete', id }] });
  const reason = refusal(res, id);
  assert(reason.includes('2 assignment'), `het exacte aantal toewijzingen staat erin: ${reason}`);
  assert(reason.includes('2 task(s)'), `en het aantal taken: ${reason}`);
  assert(reason.includes('cascade: true'), `de weg vooruit staat erin: ${reason}`);
  assertEq(store.getState().resources.length, 1, 'de resource staat er nog');
  assertEq(store.getState().assignments.length, 2, 'de toewijzingen staan er nog');
  assertEq(store.getState().historyEvents.filter(event => event.state === 'applied').length, undoLen, 'en er is geen undo-stap verbruikt');
});

test('delete met `cascade: true` ⇒ toewijzingen weg, task.resourceIds schoon, VOLLEDIG rapport', async () => {
  reset();
  const t1 = addTask('Storten');
  const t2 = addTask('Vlinderen');
  const id = await makeResource({ name: 'Betonpomp', type: 'EQUIPMENT' });
  const asg = okData(await call('assignment.edit', {
    actions: [
      { action: 'add', taskId: t1, resourceId: id, unitsPerDay: 1 },
      { action: 'add', taskId: t2, resourceId: id, unitsPerDay: 2 },
    ],
  }));
  const asgIds: string[] = asg.added.map((a: any) => a.assignmentId);

  const res = await call('resource.edit', { actions: [{ action: 'delete', id, cascade: true }] });
  const data = okData(res);
  const row = data.deleted[0];
  assertEq(row.id, id, 'het verwijderde id');
  assertEq(row.name, 'Betonpomp', 'de naam van de verdwenen resource staat erbij');
  assertEq(row.removedAssignmentIds.sort(), asgIds.sort(), 'ELKE meegewiste toewijzing wordt bij id gerapporteerd');
  assertEq(row.removedAssignmentCount, 2, 'het aantal klopt');
  assertEq(row.affectedTaskIds.sort(), [t1, t2].sort(), 'de geraakte taken worden benoemd');
  assertEq(data.removedAssignmentCount, 2, 'en het totaal over de hele call');

  assertEq(store.getState().resources.length, 0, 'de resource is weg');
  assertEq(store.getState().assignments.length, 0, 'de toewijzingen zijn weg');
  for (const t of store.getState().tasks) {
    assertEq(t.resourceIds, [], `task.resourceIds van '${t.name}' is opgeruimd (geen verweesde verwijzing)`);
  }
  assert((data.warnings as string[]).some((w) => w.includes('deleted TOO')),
    `de respons WAARSCHUWT over het meegewiste werk: ${JSON.stringify(data.warnings)}`);
});

test('delete van een CREW ⇒ leden raken hun parentId kwijt en dat staat in het rapport', async () => {
  reset();
  const crew = await makeResource({ name: 'Ploeg A', type: 'CREW' });
  const lid1 = await makeResource({ name: 'Metselaar 1', parentId: crew });
  const lid2 = await makeResource({ name: 'Metselaar 2', parentId: crew });

  const res = await call('resource.edit', { actions: [{ action: 'delete', id: crew }] });
  const data = okData(res);
  assertEq(data.deleted[0].orphanedCrewMemberIds.sort(), [lid1, lid2].sort(), 'beide leden worden gemeld');
  for (const id of [lid1, lid2]) {
    const r = store.getState().resources.find((x) => x.id === id)! as unknown as Record<string, unknown>;
    assert(!('parentId' in r), 'het lidmaatschap is ECHT verwijderd');
  }
  assert((data.warnings as string[]).some((w) => w.includes('crew membership')),
    `er staat een waarschuwing over de verweesde leden: ${JSON.stringify(data.warnings)}`);
});

test('parentId: onbekend, niet-CREW en zichzelf worden alle drie geweigerd', async () => {
  reset();
  const gewoon = await makeResource({ name: 'Metselaar' });
  const zelf = await makeResource({ name: 'Ploeg B', type: 'CREW' });

  const res = await call('resource.edit', {
    actions: [
      { action: 'update', id: gewoon, parentId: 'res-bestaat-niet' },
      { action: 'update', id: gewoon, parentId: gewoon },
      { action: 'update', id: zelf, parentId: zelf },
    ],
  });
  const error = refusal(res, zelf);
  assert(error.includes('3 items were refused'), `drie weigeringen verwacht: ${error}`);
  assert(error.includes('does not exist'), `onbekende ploeg: ${error}`);
  assert(error.includes('CREW'), `niet-CREW-ploeg: ${error}`);
  assert(error.includes('own crew'), `zelf-ouderschap: ${error}`);
  assertEq(store.getState().resources.map((x) => x.parentId), [undefined, undefined], 'geen ploeg gezet');
});

test('unitOfMeasure geldt alleen voor MATERIAL — óók wanneer het type in dezelfde actie meeverandert', async () => {
  reset();
  const id = await makeResource({ name: 'Zand', type: 'LABOR' });
  const bad = await call('resource.edit', { actions: [{ action: 'update', id, unitOfMeasure: 'm3' }] });
  assert(refusal(bad, id).includes('MATERIAL'), 'de reden noemt de regel');

  okData(await call('resource.edit', {
    actions: [{ action: 'update', id, type: 'MATERIAL', unitOfMeasure: 'm3' }],
  }));
  assertEq(store.getState().resources.find((r) => r.id === id)!.unitOfMeasure, 'm3', 'de eenheid staat er');
});

test('runCommands: nieuwe resource aanmaken en in het VOLGENDE command toewijzen via de tempId', async () => {
  reset();
  const taskId = addTask('Hijsen');
  const undoLen = store.getState().historyEvents.filter(event => event.state === 'applied').length;

  const res = await runCommands([
    { command: 'resource.edit', params: { actions: [{ action: 'create', tempId: 'tmp-kraan2', name: 'Kraan 2', type: 'EQUIPMENT', maxUnits: 1 }] } },
    { command: 'assignment.edit', params: { actions: [{ action: 'add', taskId, resourceId: 'tmp-kraan2', unitsPerDay: 1 }] } },
  ], makeCtx());
  assert(res.ok, `de run slaagt: ${res.error}`);
  const created = store.getState().resources.find((r) => r.name === 'Kraan 2');
  assert(created, 'de resource is aangemaakt');
  assertEq(store.getState().assignments.length, 1, 'er is één toewijzing');
  assertEq(store.getState().assignments[0].resourceId, created!.id, 'de tempId is naar het ECHTE resource-id vertaald');
  assertEq(store.getState().historyEvents.filter(event => event.state === 'applied').length, undoLen + 1, 'de hele run is één undo-stap');
});

test('runCommands: onbekende sleutel en onbekend id worden ook binnen een run geweigerd', async () => {
  reset();
  const id = await makeResource({ name: 'Kraan', type: 'EQUIPMENT' });
  const res = await runCommands([
    { command: 'resource.edit', params: { actions: [{ action: 'update', id, capacity: 9 }] } },
    { command: 'resource.edit', params: { actions: [{ action: 'update', id, name: 'Kraan 2' }] } },
  ], makeCtx());
  assert(!res.ok && res.code === 'VALIDATION', `de run stopt: ${JSON.stringify(res).slice(0, 300)}`);
  assert(res.error!.includes('Nothing was run. Command 1: resource.edit: actions[0].capacity is not a parameter'),
    `de onbekende sleutel wordt ook in de run bij naam geweigerd: ${res.error}`);
  assertEq(res.results.length, 0, 'geen enkel command draait');
  assertEq(store.getState().resources.find((r) => r.id === id)!.maxUnits, 1, 'er is niets stil gewijzigd');
  assertEq(store.getState().resources.find((r) => r.id === id)!.name, 'Kraan', 'ook het volgende command niet');

  const unknown = await runCommands([
    { command: 'resource.edit', params: { actions: [{ action: 'delete', id: 'res-nope' }] } },
  ], makeCtx());
  assert(!unknown.ok && unknown.error!.includes('res-nope'), `en het onbekende id ook: ${unknown.error}`);
});

test('schemapoort: een onbekende TOP-LEVEL sleutel wordt vóór enige mutatie afgekeurd', async () => {
  reset();
  const raw = await handleMcpMessage(
    JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: RUN_TOOL, arguments: { commands: [{ command: 'resource.edit', params: { actions: [{ action: 'create', name: 'X' }], dryRun: true } }] } },
    }),
    makeCtx(),
  );
  const msg = JSON.parse(raw);
  assertEq(msg.result.isError, true, 'de call moet worden afgekeurd');
  assertEq(msg.result.structuredContent.code, 'VALIDATION', 'met code VALIDATION');
  assert(String(msg.result.structuredContent.error).includes('dryRun'), 'de fout noemt de onbekende sleutel');
  assertEq(store.getState().resources.length, 0, 'en er is niets aangemaakt');
});

test('IFC-round-trip: elk schrijfbaar resourceveld overleeft opslaan + herladen', async () => {
  reset();
  store.getState().ensureProjectCalendarInLibrary();
  const calRes = okData(await call('calendar.update', {
    calendars: [{ id: 'nacht', create: true, name: 'Nachtploeg', hoursPerDay: 6 }],
  }));
  const calId = calRes.calendars[0].id as string;

  const crew = await makeResource({ name: 'Ploeg A', type: 'CREW' });
  await makeResource({
    name: 'Torenkraan', type: 'EQUIPMENT', description: 'Oostzijde',
    maxUnits: 2, costPerHour: 87.5, calendarId: calId, parentId: crew,
    availabilitySteps: [{ from: '2026-07-01', maxUnits: 2 }, { from: '2026-09-01', maxUnits: 1 }],
  });
  await makeResource({ name: 'Zand', type: 'MATERIAL', unitOfMeasure: 'm3', maxUnits: 100 });

  const ifc = writeIFC(buildWriteIFCInput(store.getState() as any, 'planOnly'));
  const back = readIFC(ifc);

  const kraan = back.resources!.find((r) => r.name === 'Torenkraan')!;
  assert(kraan, 'de kraan komt terug');
  assertEq(kraan.type, 'EQUIPMENT', 'type overleeft');
  assertEq(kraan.description, 'Oostzijde', 'description overleeft');
  assertEq(kraan.maxUnits, 2, 'maxUnits overleeft');
  assertEq(kraan.costPerHour, 87.5, 'costPerHour overleeft');
  assertEq(kraan.availabilitySteps, [{ from: '2026-07-01', maxUnits: 2 }, { from: '2026-09-01', maxUnits: 1 }],
    'availabilitySteps overleeft');
  const crewBack = back.resources!.find((r) => r.name === 'Ploeg A')!;
  assertEq(kraan.parentId, crewBack.id, 'het ploeg-lidmaatschap overleeft (IFCRELNESTS/ParentGuid)');
  const calBack = (back.resourceCalendars ?? []).find((c) => c.name === 'Nachtploeg');
  assert(calBack, 'de eigen kalender komt terug');
  assertEq(kraan.calendarId, calBack!.id, 'de resource-kalenderkoppeling overleeft');

  const zand = back.resources!.find((r) => r.name === 'Zand')!;
  assertEq(zand.unitOfMeasure, 'm3', 'unitOfMeasure overleeft');
  assertEq(zand.maxUnits, 100, 'maxUnits van het materiaal overleeft');
});

test('create: een via MCP aangemaakte resource krijgt dezelfde paletkleur als via de UI', async () => {
  reset();
  const viaStore = store.getState().addResource({ name: 'UI', type: 'LABOR', description: '', maxUnits: 1 });
  const storeColor = store.getState().resources.find((r) => r.id === viaStore)!.color;
  assertEq(storeColor, nextFreePaletteColor([]), 'de store geeft de eerste vrije paletkleur');

  const id = await makeResource({ name: 'MCP', type: 'LABOR' });
  const color = store.getState().resources.find((r) => r.id === id)!.color;
  assert(typeof color === 'string', 'de MCP-resource draagt een kleur (vóór de fix: undefined)');
  assertEq(color, nextFreePaletteColor([{ id: viaStore, color: storeColor }]),
    'de volgende vrije paletkleur, net als een tweede resource via de UI');
});

test('beschrijving: resource.edit wijst naar assignment.edit, zodat de AI de twee niet verwart', () => {
  assert(getCommand('resource.edit')!.description.includes('assignment.edit'), 'de beschrijving noemt assignment.edit');
});

const LEVELING_WARNING = 'APPLIED leveling';
const LEVELING_GAP = { afterMinutes: 1440, gapMinutes: 480, source: 'leveling' as const };
const USER_GAP = { afterMinutes: 1440, gapMinutes: 480, source: 'user' as const };

async function capacityChange(seed: (t: Task) => void): Promise<{ warnings: string[]; task: Task }> {
  reset();
  const taskId = addTask('Metselwerk');
  store.setState((s) => { seed(s.tasks.find((t) => t.id === taskId)!); });
  const id = await makeResource({ name: 'Kraan', type: 'EQUIPMENT', maxUnits: 1 });
  const data = okData(await call('resource.edit', { actions: [{ action: 'update', id, maxUnits: 2 }] }));
  assertEq(data.updated[0].changedFields, ['maxUnits'], 'voorwaarde: de capaciteit is echt gewijzigd');
  return { warnings: data.warnings as string[], task: store.getState().tasks.find((t) => t.id === taskId)! };
}
const hasLevelingWarning = (warnings: string[]) => warnings.some((w) => w.includes(LEVELING_WARNING));

test('19a: capaciteitswijziging + ALLEEN een nivelleergat ⇒ waarschuwing over de toegepaste nivellering', async () => {
  const { warnings, task } = await capacityChange((t) => { t.splitGaps = [{ ...LEVELING_GAP }]; });
  assertEq(task.levelingDelay, undefined, 'voorwaarde: geen hele-dag-levelingDelay');
  assertEq(task.splitGaps, [LEVELING_GAP], 'voorwaarde: het nivelleergat staat er ná de call nog');
  assert(hasLevelingWarning(warnings), `een nivelleergat is nivelleeruitvoer ⇒ waarschuwing: ${JSON.stringify(warnings)}`);
});

test('19b: capaciteitswijziging + ALLEEN sub-dag-vertraging (levelingDelayMinutes) ⇒ waarschuwing', async () => {
  const { warnings, task } = await capacityChange((t) => { t.levelingDelayMinutes = 90; });
  assertEq(task.levelingDelay, undefined, 'voorwaarde: geen hele-dag-levelingDelay');
  assertEq(task.levelingDelayMinutes, 90, 'voorwaarde: de sub-dag-vertraging staat er ná de call nog');
  assert(hasLevelingWarning(warnings), `sub-dag-vertraging is nivelleeruitvoer ⇒ waarschuwing: ${JSON.stringify(warnings)}`);
});

test('19c: capaciteitswijziging + ALLEEN levelingDelay ⇒ waarschuwing (bestaand gedrag)', async () => {
  const { warnings, task } = await capacityChange((t) => { t.levelingDelay = 2; });
  assertEq(task.levelingDelay, 2, 'voorwaarde: de levelingDelay staat er ná de call nog');
  assert(hasLevelingWarning(warnings), `levelingDelay ⇒ waarschuwing: ${JSON.stringify(warnings)}`);
});

test('19d: capaciteitswijziging zonder enige nivelleeruitvoer ⇒ GEEN nivelleerwaarschuwing', async () => {
  const { warnings } = await capacityChange(() => {});
  assert(!hasLevelingWarning(warnings), `geen nivellering ⇒ geen waarschuwing: ${JSON.stringify(warnings)}`);
});

test('19e: capaciteitswijziging + ALLEEN een gebruikersgat (source: user) ⇒ GEEN nivelleerwaarschuwing', async () => {
  const { warnings, task } = await capacityChange((t) => { t.splitGaps = [{ ...USER_GAP }]; });
  assertEq(task.splitGaps, [USER_GAP], 'voorwaarde: het gebruikersgat staat er ná de call nog');
  assert(!hasLevelingWarning(warnings), `een gebruikersgat is brondata, geen nivellering: ${JSON.stringify(warnings)}`);
});


test('20a: COST aanmaken; tarief/capaciteit/eenheid/kalender/ploeg geweigerd', async () => {
  reset();
  const id = await makeResource({ name: 'Leges', type: 'COST' });
  const r = store.getState().resources.find((x) => x.id === id)!;
  assertEq([r.type, r.maxUnits], ['COST', 1], 'COST met capaciteit 1');
  for (const field of [{ costPerHour: 10 }, { maxUnits: 2 }, { unitOfMeasure: 'st' }]) {
    const res = await call('resource.edit', { actions: [{ action: 'update', id, ...field }] });
    const reason = refusal(res, id);
    assert(/COST/.test(reason), `weigering noemt COST (${JSON.stringify(field)}): ${reason}`);
  }
  assertEq(store.getState().resources.find((x) => x.id === id)!.costPerHour, undefined, 'geen tarief op COST');
});

test('20b: typewissel over de COST-grens met toewijzingen geweigerd, zonder toewijzingen toegestaan', async () => {
  reset();
  const t = addTask('T');
  const labor = await makeResource({ name: 'Timmerman', type: 'LABOR' });
  okData(await call('assignment.edit', { actions: [{ action: 'add', taskId: t, resourceId: labor, unitsPerDay: 1 }] }));
  const reason = refusal(await call('resource.edit', { actions: [{ action: 'update', id: labor, type: 'COST' }] }), labor);
  assert(/assignment/i.test(reason), `de reden noemt de toewijzingen: ${reason}`);
  assertEq(store.getState().resources.find((x) => x.id === labor)!.type, 'LABOR', 'type blijft LABOR');
  const spare = await makeResource({ name: 'Los', type: 'LABOR', costPerHour: 40 });
  okData(await call('resource.edit', { actions: [{ action: 'update', id: spare, type: 'COST' }] }));
  const sp = store.getState().resources.find((x) => x.id === spare)!;
  assertEq([sp.type, sp.costPerHour], ['COST', undefined], 'zonder toewijzing: COST, tarief gewist');
});

test('20c: manage_assignments: bedrag toevoegen, wijzigen, wissen; inzet/werk/curve geweigerd; mijlpaal toegestaan', async () => {
  reset();
  const t = addTask('Vergunning');
  const ms = store.getState().addTask({ name: 'Oplevering' });
  store.getState().updateTask(ms, { isMilestone: true });
  const cost = await makeResource({ name: 'Leges', type: 'COST' });
  const labor = await makeResource({ name: 'Timmerman', type: 'LABOR' });
  okData(await call('assignment.edit', { actions: [
    { action: 'add', taskId: t, resourceId: cost, costAmount: 1250.55 },
    { action: 'add', taskId: ms, resourceId: cost, costAmount: 0 },
  ] }));
  const onTask = store.getState().assignments.find((a) => a.taskId === t && a.resourceId === cost)!;
  assertEq([onTask.unitsPerDay, onTask.costAmount], [1, 1250.55], 'add zonder unitsPerDay: inzet 1, bedrag');
  assertEq(store.getState().assignments.find((a) => a.taskId === ms)?.costAmount, 0, 'kosten op een mijlpaal');
  assert(/COST|unitsPerDay/.test(refusal(await call('assignment.edit', { actions: [{ action: 'add', taskId: t, resourceId: labor }] }))),
    'werkresource zonder unitsPerDay geweigerd');
  assert(/milestone/i.test(refusal(await call('assignment.edit', { actions: [{ action: 'add', taskId: ms, resourceId: labor, unitsPerDay: 1 }] }))),
    'werkresource op een mijlpaal geweigerd');
  for (const bad of [{ unitsPerDay: 2 }, { curve: 'BELL' }, { remainingWorkMinutes: 60 }]) {
    const reason = refusal(await call('assignment.edit', { actions: [{ action: 'update', assignmentId: onTask.id, ...bad }] }), onTask.id);
    assert(reason.length > 0, `update ${JSON.stringify(bad)} geweigerd`);
  }
  const negative = await call('assignment.edit', { actions: [{ action: 'update', assignmentId: onTask.id, costAmount: -1 }] });
  assert(!negative.ok && negative.code === 'VALIDATION' && negative.error.includes('actions[0].costAmount must be ≥ 0'),
    `een negatief bedrag wordt geweigerd: ${JSON.stringify(negative).slice(0, 300)}`);
  assertEq(store.getState().assignments.find((a) => a.id === onTask.id)?.costAmount, 1250.55, 'het bedrag is ongewijzigd');
  okData(await call('assignment.edit', { actions: [{ action: 'update', assignmentId: onTask.id, costAmount: 99.5 }] }));
  assertEq(store.getState().assignments.find((a) => a.id === onTask.id)?.costAmount, 99.5, 'update zet het bedrag');
  okData(await call('assignment.edit', { actions: [{ action: 'update', assignmentId: onTask.id, costAmount: null }] }));
  assertEq('costAmount' in store.getState().assignments.find((a) => a.id === onTask.id)!, false, '`null` wist het bedrag');
  store.getState().undo();
  assertEq(store.getState().assignments.find((a) => a.id === onTask.id)?.costAmount, 99.5, 'undo zet het bedrag terug');
  okData(await call('assignment.edit', { actions: [{ action: 'add', taskId: t, resourceId: labor, unitsPerDay: 1 }] }));
  const laborA = store.getState().assignments.find((a) => a.taskId === t && a.resourceId === labor)!;
  assert(/COST/.test(refusal(await call('assignment.edit', { actions: [{ action: 'update', assignmentId: laborA.id, costAmount: 5 }] }), laborA.id)),
    'costAmount op een werkresource geweigerd');
});

test('20d: leestools: get_task geeft costAmount, list_resources totalCostAmount, histogram weigert COST', async () => {
  reset();
  const t = addTask('Vergunning');
  const cost = await makeResource({ name: 'Leges', type: 'COST' });
  const labor = await makeResource({ name: 'Timmerman', type: 'LABOR' });
  okData(await call('assignment.edit', { actions: [
    { action: 'add', taskId: t, resourceId: cost, costAmount: 300 },
    { action: 'add', taskId: t, resourceId: labor, unitsPerDay: 2 },
  ] }));
  const task = okData(await call('task.get', { taskId: t }));
  const row = (task.assignments as any[]).find((a) => a.resourceId === cost);
  assertEq(row?.costAmount, 300, 'get_task geeft costAmount');
  const list = okData(await call('resource.list', {}));
  const costRow = list.resources.find((r: any) => r.id === cost);
  const laborRow = list.resources.find((r: any) => r.id === labor);
  assertEq(costRow.totalCostAmount, 300, 'list_resources: totalCostAmount');
  assertEq('totalCostAmount' in laborRow, false, 'werkresource heeft geen totalCostAmount');
  let refused = '';
  try {
    const res = await call('resource.histogram', { resourceIds: [cost] });
    refused = res.ok ? '' : res.error;
  } catch (e) { refused = e instanceof Error ? e.message : String(e); }
  assert(/COST/.test(refused), `histogram op een COST-id geweigerd: ${refused}`);
  const hist = okData(await call('resource.histogram', {}));
  const ids = JSON.stringify(hist);
  assert(!ids.includes(cost), 'histogram zonder resourceIds laat COST weg');
});

await run();
