import { appStoreContext, command, makeMcpContext, useAppStore, test, assert, assertEq, run, type CommandContextOverrides } from './harness';
import { handleMcpMessage } from '@/services/mcp/dispatcher';
import { RUN_TOOL } from '@/services/mcp/commandTools';
import { runCommands } from '@/commands/runCommands';
import { createSnapshot } from '@/state/snapshot';
import type { CommandContext, CommandErr, CommandOk, CommandResult } from '@/commands/command';
import type { Sequence } from '@/types/sequence';
import { LAG_SCHEMA, parseLag } from '@/commands/sequenceFields';

const store = useAppStore;

store.getState().addTask({ name: 'warmup' });
store.getState().undo();

function makeCtx(over: CommandContextOverrides = {}): CommandContext {
  return makeMcpContext(appStoreContext, {
    expectedDocId: store.getState().activeDocumentId,
    ...over,
  });
}

async function call(name: string, args: unknown, ctx: CommandContext = makeCtx()): Promise<CommandResult> {
  return await command(name, args, ctx);
}

function okData(res: CommandResult): any {
  assert(res.ok, `verwachtte ok, kreeg fout: ${res.ok ? '' : `${res.code} ${res.error}`}`);
  return (res as CommandOk).data as any;
}

function refusal(res: CommandResult, id: string): string {
  assert(!res.ok && res.code === 'VALIDATION', `verwachtte VALIDATION, kreeg: ${JSON.stringify(res)}`);
  const error = (res as CommandErr).error;
  assert(error.startsWith('Nothing was changed: ') && error.includes(`${id}: `), `de fout noemt ${id}: ${error}`);
  return error;
}

const seqById = (id: string) => store.getState().sequences.find((s) => s.id === id)!;

function addSeq(seq: Omit<Sequence, 'id'>): string {
  const id = store.getState().addSequence(seq);
  if (id === null) throw new Error(`fixture: addSequence geweigerd voor ${seq.predecessorId}->${seq.successorId}`);
  return id;
}

function threeChain(): { a: string; b: string; c: string; s1: string; s2: string } {
  store.getState().newProject();
  const a = store.getState().addTask({ name: 'A' });
  const b = store.getState().addTask({ name: 'B' });
  const c = store.getState().addTask({ name: 'C' });
  const s1 = addSeq({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });
  const s2 = addSeq({ predecessorId: b, successorId: c, type: 'FINISH_START', lagDays: 0 });
  return { a, b, c, s1, s2 };
}

test('type wijzigen: FINISH_START ⇒ START_START landt echt in de store', async () => {
  const { s1 } = threeChain();
  const res = await call('dependency.update', { updates: [{ seqId: s1, type: 'START_START' }] });
  const data = okData(res);
  assertEq(seqById(s1).type, 'START_START', 'het type is ECHT gewijzigd');
  assertEq(data.updated.length, 1, 'één relatie gewijzigd');
  assertEq(data.updated[0].id, s1, 'het rapport noemt het sequence-id');
  assertEq(data.updated[0].changes.type, { from: 'FS', to: 'SS' }, 'het VOOR/NA-verschil klopt');
  assert(data.updated[0].changes.lag === undefined, 'een ongemoeide lag staat NIET in het verschil');
});

test('type wijzigen: de KORTE leeskant-notatie (FF) wordt geaccepteerd en vertaald', async () => {
  const { s1 } = threeChain();
  const res = await call('dependency.update', { updates: [{ seqId: s1, type: 'FF' }] });
  okData(res);
  assertEq(seqById(s1).type, 'FINISH_FINISH', 'kort ⇒ FINISH_FINISH');
});

test('onbekend type ⇒ VALIDATION die BEIDE notaties noemt, relatie ongewijzigd', async () => {
  const { s1 } = threeChain();
  const res = await call('dependency.update', { updates: [{ seqId: s1, type: 'XX' }] });
  assert(!res.ok && res.code === 'VALIDATION', `VALIDATION verwacht: ${JSON.stringify(res)}`);
  assertEq(seqById(s1).type, 'FINISH_START', 'de relatie is ongemoeid');
  assertEq(res.ok ? '' : res.error,
    'dependency.update: updates[0].type must be one of ["FINISH_START", "FINISH_FINISH", "START_START", "START_FINISH", "FS", "FF", "SS", "SF"], got "XX"',
    'de melding noemt beide notaties');
});

test('lag wijzigen: getal, "+2d", "-1d" en kale "2" leveren allemaal de juiste lagDays', async () => {
  for (const [input, expect] of [[3, 3], ['+2d', 2], ['-1d', -1], ['2', 2]] as [unknown, number][]) {
    const { s1 } = threeChain();
    const res = await call('dependency.update', { updates: [{ seqId: s1, lag: input }] });
    const data = okData(res);
    assertEq(seqById(s1).lagDays, expect, `${JSON.stringify(input)} ⇒ lagDays ${expect}`);
    assertEq(data.updated[0].changes.lag.from, '0', 'de VOOR-waarde is de oude lag');
    assertEq(data.updated[0].changes.lag.to, expect > 0 ? `+${expect}d` : `${expect}d`, 'de NA-waarde in leeskant-notatie');
    assertEq(data.updated[0].changes.type, undefined, 'het type staat niet in het verschil');
  }
});

test('lag wijzigen: "+50%" zet lagPercent en wist de dag-lag', async () => {
  const { s1 } = threeChain();
  await call('dependency.update', { updates: [{ seqId: s1, lag: 4 }] });
  const res = await call('dependency.update', { updates: [{ seqId: s1, lag: '+50%' }] });
  const data = okData(res);
  assertEq(seqById(s1).lagPercent, 50, 'lagPercent is 50');
  assertEq(seqById(s1).lagDays, 0, 'de dag-lag is 0 (procent sluit dagen uit)');
  assertEq(data.updated[0].changes.lag, { from: '+4d', to: '+50%' }, 'het verschil toont beide notaties');
});

test('terug van procent naar dagen WIST lagPercent (anders overrulet die de nieuwe lag stil)', async () => {
  const { s1 } = threeChain();
  await call('dependency.update', { updates: [{ seqId: s1, lag: '+50%' }] });
  await call('dependency.update', { updates: [{ seqId: s1, lag: 2 }] });
  assertEq(seqById(s1).lagDays, 2, 'lagDays is 2');
  assert(seqById(s1).lagPercent === undefined, 'lagPercent is echt weg (niet alleen overschreven)');
  assert(!('lagPercent' in seqById(s1)), 'de sleutel bestaat niet meer (byte-identiek aan een verse relatie)');
});

test('een achtergebleven lagMinutes wordt gewist EN gemeld (anders is de dag-lag een stille no-op)', async () => {
  store.getState().newProject();
  const a = store.getState().addTask({ name: 'A' });
  const b = store.getState().addTask({ name: 'B' });
  const s = addSeq({
    predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0, lagMinutes: 240,
  });
  const res = await call('dependency.update', { updates: [{ seqId: s, lag: 2 }] });
  const data = okData(res);
  assertEq(seqById(s).lagDays, 2, 'de dag-lag staat op 2');
  assert(seqById(s).lagMinutes === undefined, 'de minuut-lag is gewist — anders won die van lagDays');
  assertEq(data.updated[0].changes.lag, { from: '+4h', to: '+2d' }, 'het verschil toont de gewiste minuut-lag');
});

test('lag in dagen: een fractie wordt geaccepteerd en niet afgerond, en de teksten zeggen dat ook', async () => {
  for (const [input, expect] of [[0.5, 0.5], ['+0.5d', 0.5], ['-1.5d', -1.5]] as [unknown, number][]) {
    const { s1 } = threeChain();
    okData(await call('dependency.update', { updates: [{ seqId: s1, lag: input }] }));
    assertEq(seqById(s1).lagDays, expect, `${JSON.stringify(input)} ⇒ lagDays ${expect} (niet afgerond)`);
  }
  const { s1 } = threeChain();
  const texts: [string, string][] = [
    ['LAG_SCHEMA', String((LAG_SCHEMA as { description?: unknown }).description ?? '')],
    ['parseLag(onzin)', (() => { const r = parseLag('morgen'); return r.ok ? '' : r.reason; })()],
    ['parseLag(NaN)', (() => { const r = parseLag(Number.NaN); return r.ok ? '' : r.reason; })()],
    ['hint lagMinutes', await (async () => { const r = await call('dependency.update', { updates: [{ seqId: s1, lagMinutes: 60 }] }); return r.ok ? '' : r.error; })()],
  ];
  for (const [label, text] of texts) {
    assert(text !== '' && !/whole working days/i.test(text), `${label} belooft geen "hele werkdagen": ${text}`);
  }
  for (const [label, text] of texts.slice(0, 2)) {
    assert(/fraction/i.test(text), `${label} zegt dat een fractie mag: ${text}`);
  }
});

test('onzin-lag ("morgen") ⇒ weigering, true ⇒ VALIDATION; relatie ongewijzigd', async () => {
  const { s1 } = threeChain();
  const res = await call('dependency.update', { updates: [{ seqId: s1, lag: 'morgen' }] });
  assert(refusal(res, s1).includes("'morgen' is not a valid lag"), '"morgen": geweigerd met reden');
  assertEq(seqById(s1).lagDays, 0, '"morgen": de lag is niet stil op 0/NaN gezet');
  const hard = await call('dependency.update', { updates: [{ seqId: s1, lag: true }] });
  assertEq(hard.ok ? '' : `${hard.code} ${hard.error}`,
    'VALIDATION dependency.update: updates[0].lag must be number or string, got boolean true', 'true: harde weigering');
  assertEq(seqById(s1).lagDays, 0, 'true: de lag is niet stil op 0/NaN gezet');
});

test('pariteit: de notatie uit get_project_overview gaat er ONGEWIJZIGD weer in', async () => {
  const { s1 } = threeChain();
  await call('dependency.update', { updates: [{ seqId: s1, type: 'SS', lag: '+50%' }] });

  const overview = okData(await call('document.inspect', {}));
  const dump = JSON.stringify(overview);
  const m = new RegExp(`([A-Z]{2})([+-][^ "#]*)? #${s1}`).exec(dump);
  assert(m !== null, `de overview toont de relatie met id: ${dump.slice(0, 400)}`);
  assertEq(m![1], 'SS', 'de leeskant toont het korte type');
  assertEq(m![2], '+50%', 'de leeskant toont de procent-lag');

  const { s2 } = { s2: store.getState().sequences.find((s) => s.id !== s1)!.id };
  const res = await call('dependency.update', { updates: [{ seqId: s2, type: m![1], lag: m![2] }] });
  okData(res);
  assertEq(seqById(s2).type, 'START_START', 'het gelezen type is terugschrijfbaar');
  assertEq(seqById(s2).lagPercent, 50, 'de gelezen procent-lag is terugschrijfbaar');
});

test('onbekend seqId ⇒ de hele call geweigerd; ook het geldige item uit dezelfde call landt niet', async () => {
  const { s1 } = threeChain();
  const res = await call('dependency.update', {
    updates: [{ seqId: s1, type: 'SS' }, { seqId: 'seq-bestaat-niet', type: 'FF' }],
  });
  const reason = refusal(res, 'seq-bestaat-niet');
  assert(/does not exist/.test(reason), `reden: ${reason}`);
  assertEq(seqById(s1).type, 'FINISH_START', 'de geldige wijziging is niet toegepast');
});

test('onbekend veld ⇒ VALIDATION die de SLEUTEL noemt, plus de velden die wel kunnen', async () => {
  for (const [key, value] of [['lagUnit', 'ELAPSEDTIME'], ['lagPercent', 50], ['lagDays', 3], ['id', 'x'], ['zomaarwat', 1]] as [string, unknown][]) {
    const { s1 } = threeChain();
    const before = JSON.stringify(createSnapshot(store.getState()));
    const res = await call('dependency.update', { updates: [{ seqId: s1, [key]: value }] });
    const refusal = res.ok ? '' : `${res.code} ${res.error}`;
    assert(refusal.startsWith(`VALIDATION dependency.update: updates[0].${key} is not a parameter`)
      && refusal.includes('It takes: seqId, type, lag, predecessorId, successorId'),
      `${key}: de weigering noemt de sleutel en de velden die wel kunnen: ${refusal}`);
    assertEq(JSON.stringify(createSnapshot(store.getState())), before, `${key}: niets gewijzigd`);
  }
});

test('dubbele seqId in één call ⇒ weigering (geen stille laatste-wint)', async () => {
  const { s1 } = threeChain();
  const res = await call('dependency.update', {
    updates: [{ seqId: s1, type: 'SS' }, { seqId: s1, type: 'FF' }],
  });
  const reason = refusal(res, s1);
  assert(/more than once/.test(reason), `reden: ${reason}`);
  assertEq(seqById(s1).type, 'FINISH_START', 'geen van beide items landde');
});

test('een relatie naar zichzelf ⇒ weigering', async () => {
  const { a, s1 } = threeChain();
  const res = await call('dependency.update', { updates: [{ seqId: s1, successorId: a }] });
  const reason = refusal(res, s1);
  assertEq(seqById(s1).successorId !== a, true, 'de relatie is ongemoeid');
  assert(/itself/.test(reason), `reden: ${reason}`);
});

test('onbekend taak-id op een eindpunt ⇒ weigering die het id noemt', async () => {
  const { s1 } = threeChain();
  const res = await call('dependency.update', { updates: [{ seqId: s1, predecessorId: 'taak-x' }] });
  const reason = refusal(res, s1);
  assert(reason.includes('taak-x') && reason.includes('predecessorId'), `reden: ${reason}`);
});

test('een item ZONDER wijzigbaar veld ⇒ weigering, niet stil ok', async () => {
  const { s1 } = threeChain();
  const res = await call('dependency.update', { updates: [{ seqId: s1 }] });
  const reason = refusal(res, s1);
  assert(/at least one/.test(reason), `reden: ${reason}`);
});

test('een wijziging die NIETS verandert ⇒ geslaagd zonder wijziging', async () => {
  const { s1 } = threeChain();
  const before = JSON.stringify(store.getState().sequences);
  const res = await call('dependency.update', { updates: [{ seqId: s1, type: 'FS', lag: 0 }] });
  assertEq(okData(res).updated, [], 'niets gewijzigd gemeld');
  assertEq(JSON.stringify(store.getState().sequences), before, 'relaties ongewijzigd');
});

test('nul uitvoerbare items ⇒ GEEN transactie (undo-stack en redo-stack onaangeroerd)', async () => {
  const { s1 } = threeChain();
  store.getState().addTask({ name: 'undo-voer' });
  store.getState().undo();
  const undoBefore = store.getState().historyEvents.filter(event => event.state === 'applied').length;
  const redoBefore = store.getState().historyEvents.filter(event => event.state === 'undone').length;
  assert(redoBefore > 0, 'de redo-stack is gevuld (voorwaarde van deze test)');
  const res = await call('dependency.update', {
    updates: [{ seqId: 'nope', type: 'SS' }, { seqId: s1, type: 'FS' }],
  });
  assert(refusal(res, 'nope').includes('an item was refused'), 'het onbekende item weigert de opdracht');
  assertEq(store.getState().historyEvents.filter(event => event.state === 'applied').length, undoBefore, 'geen spurious undo-snapshot');
  assertEq(store.getState().historyEvents.filter(event => event.state === 'undone').length, redoBefore, 'de redo-stack van de gebruiker is intact');
});

test('duplicaat: een type-wijziging die een BESTAANDE relatie dubbelt ⇒ weigering die hem noemt', async () => {
  store.getState().newProject();
  const a = store.getState().addTask({ name: 'A' });
  const b = store.getState().addTask({ name: 'B' });
  const fs = addSeq({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });
  const ss = addSeq({ predecessorId: a, successorId: b, type: 'START_START', lagDays: 0 });
  const res = await call('dependency.update', { updates: [{ seqId: ss, type: 'FS' }] });
  const reason = refusal(res, ss);
  assertEq(seqById(ss).type, 'START_START', 'de relatie is ongemoeid (store-updateSequence zou dit STIL negeren)');
  assert(reason.includes(fs), `de weigering noemt de botsende relatie: ${reason}`);
  assertEq(store.getState().sequences.length, 2, 'er zijn nog steeds twee relaties');
});

test('duplicaat BINNEN dezelfde call ⇒ het tweede item weigert de hele call', async () => {
  store.getState().newProject();
  const a = store.getState().addTask({ name: 'A' });
  const b = store.getState().addTask({ name: 'B' });
  const ss = addSeq({ predecessorId: a, successorId: b, type: 'START_START', lagDays: 0 });
  const ff = addSeq({ predecessorId: a, successorId: b, type: 'FINISH_FINISH', lagDays: 0 });
  const res = await call('dependency.update', {
    updates: [{ seqId: ss, type: 'SF' }, { seqId: ff, type: 'SF' }],
  });
  const reason = refusal(res, ff);
  assert(reason.includes(ss), `de weigering noemt de botsing: ${reason}`);
  assertEq(seqById(ss).type, 'START_START', 'het eerste item is teruggedraaid');
  assertEq(seqById(ff).type, 'FINISH_FINISH', 'het tweede item is geweigerd, niet stil toegepast');
});

test('kringverwijzing via een verlegd eindpunt ⇒ CYCLE + byte-identieke rollback', async () => {
  const { a, s2 } = threeChain();
  store.getState().runCPM();
  const before = JSON.stringify(createSnapshot(store.getState()));
  const res = await call('dependency.update', { updates: [{ seqId: s2, successorId: a }] });
  assert(!res.ok, 'een kring moet een HARDE fout zijn, geen zachte weigering');
  assertEq((res as any).code, 'CYCLE', 'de foutcode is CYCLE');
  const err = (res as any).error as string;
  assert(/circular dependency detected/.test(err), `de pre-check levert de precieze melding: ${err}`);
  assert(err.includes(a), `de melding noemt de betrokken taken: ${err}`);
  assertEq(JSON.stringify(createSnapshot(store.getState())), before, 'de store is byte-identiek teruggerold');
});

test('kring: ook de GELDIGE items uit dezelfde call worden teruggerold', async () => {
  const { a, s1, s2 } = threeChain();
  store.getState().runCPM();
  const res = await call('dependency.update', {
    updates: [{ seqId: s1, lag: 5 }, { seqId: s2, successorId: a }],
  });
  assert(!res.ok, 'de call faalt hard');
  assertEq(seqById(s1).lagDays, 0, 'de lag-wijziging van het geldige item is teruggedraaid');
});

test('eindpunt verleggen: de relatie hangt daarna ECHT aan de andere taak, id blijft gelijk', async () => {
  const { a, c, s1 } = threeChain();
  const res = await call('dependency.update', { updates: [{ seqId: s1, successorId: c }] });
  const data = okData(res);
  assertEq(seqById(s1).predecessorId, a, 'de voorganger is ongemoeid');
  assertEq(seqById(s1).successorId, c, 'de opvolger is verlegd');
  assertEq(data.updated[0].changes.successorId.to, c, 'het VOOR/NA-verschil noemt de nieuwe opvolger');
  assert(Array.isArray(data.tasks) && data.tasks.length >= 1, 'de herrekende datums van de geraakte taken komen mee');
  assert(typeof data.projectEnd === 'string' && data.projectEnd.length > 0, 'projectEnd gevuld');
});

test('een lag-wijziging verschuift de opvolger ECHT (de eind-runCPM draait)', async () => {
  const { b, s1 } = threeChain();
  store.getState().runCPM();
  const startBefore = store.getState().tasks.find((t) => t.id === b)!.time.earlyStart;
  const res = await call('dependency.update', { updates: [{ seqId: s1, lag: 5 }] });
  okData(res);
  const startAfter = store.getState().tasks.find((t) => t.id === b)!.time.earlyStart;
  assert(startAfter > startBefore, `de opvolger schuift op: ${startBefore} ⇒ ${startAfter}`);
  const row = okData(res).tasks.find((t: any) => t.id === b);
  assertEq(row.earlyStart, startAfter, 'de gerapporteerde datum komt uit de herrekende store');
});

async function rpc(name: string, args: unknown): Promise<any> {
  const raw = await handleMcpMessage(
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: RUN_TOOL, arguments: { commands: [{ command: name, params: args }] } } }),
    makeCtx(),
  );
  const msg = JSON.parse(raw);
  assert(msg.result, `verwachtte een JSON-RPC-result, kreeg: ${raw.slice(0, 300)}`);
  return msg.result;
}

test('schemapoort: een onbekende TOP-level sleutel wordt door de dispatcher geweigerd', async () => {
  threeChain();
  const res = await rpc('dependency.update', { updaties: [] });
  assertEq(res.isError, true, 'de call moet falen');
  assertEq(res.structuredContent.code, 'VALIDATION', 'foutcode VALIDATION');
  assert(String(res.structuredContent.error).includes('dependency.update: updates is required; updaties is not a parameter. It takes: updates.'), `de melding noemt de sleutel: ${res.structuredContent.error}`);
});

test('schemapoort: een lege `updates`-array wordt geweigerd (minItems)', async () => {
  threeChain();
  const res = await rpc('dependency.update', { updates: [] });
  assertEq(res.isError, true, 'de call moet falen');
  assertEq(res.structuredContent.code, 'VALIDATION', 'foutcode VALIDATION');
});

test('runCommands: een schema-ongeldig commando houdt de hele run tegen, ook de geldige commando’s ervoor', async () => {
  const { a } = threeChain();
  const res = await runCommands([
    { command: 'task.update', params: { updates: [{ id: a, fields: { name: 'mag-niet-landen' } }] } },
    { command: 'dependency.update', params: { updaties: [] } },
  ], makeCtx());
  assert(!res.ok, 'de run faalt');
  assertEq(res.code, 'VALIDATION', 'foutcode VALIDATION');
  assert(res.error?.startsWith('Nothing was run. Command 2: dependency.update: updates is required; updaties is not a parameter. It takes: updates.'), `de melding noemt het commando en de sleutel: ${res.error}`);
  assertEq(res.results, [], 'geen enkel commando gedraaid');
  assertEq(store.getState().tasks.find((t) => t.id === a)!.name, 'A', 'het eerste commando is niet uitgevoerd');
});

test('één call = één undo-stap; undo herstelt de oude relatie exact', async () => {
  const { s1 } = threeChain();
  store.getState().runCPM();
  const undoBefore = store.getState().historyEvents.filter(event => event.state === 'applied').length;
  await call('dependency.update', { updates: [{ seqId: s1, type: 'SS', lag: '+3d' }] });
  assertEq(store.getState().historyEvents.filter(event => event.state === 'applied').length, undoBefore + 1, 'precies één undo-stap');
  store.getState().undo();
  assertEq(seqById(s1).type, 'FINISH_START', 'undo herstelt het type');
  assertEq(seqById(s1).lagDays, 0, 'undo herstelt de lag');
});

test('add_dependencies: verzameltaak-eindpunt toegestaan; alleen een voorouder-relatie wordt geweigerd (mijlpaal blijft toegestaan)', async () => {
  store.getState().newProject();
  const fase = store.getState().addTask({ name: 'Fase' });
  const kind = store.getState().addTask({ name: 'Kind', parentId: fase });
  const los = store.getState().addTask({ name: 'Los' });
  const mp = store.getState().addTask({ name: 'MP', isMilestone: true });
  assert(
    store.getState().tasks.find((t) => t.id === fase)!.childIds.length > 0,
    'voorwaarde: Fase is echt een verzameltaak (heeft een kind)',
  );

  const refused = await call('dependency.add', {
    dependencies: [{ predecessorId: kind, successorId: fase, type: 'FINISH_START' }],
  });
  const reason = refusal(refused, `${kind}->${fase}`);
  assert(/ancestor/.test(reason), `de reden noemt "voorouder": ${reason}`);
  assert(
    !store.getState().sequences.some((s) => s.predecessorId === kind && s.successorId === fase),
    'er staat geen Kind→Fase-relatie in de store',
  );

  const res = await call('dependency.add', {
    dependencies: [
      { predecessorId: fase, successorId: los, type: 'FINISH_START' },
      { predecessorId: mp, successorId: los, type: 'FINISH_START' },
    ],
  });
  const data = okData(res);

  assertEq(data.added.length, 2, 'exact twee relaties toegevoegd (Fase→Los en MP→Los)');
  const addedSeqs = data.added.map((id: string) => seqById(id));
  assert(
    addedSeqs.some((s: Sequence) => s.predecessorId === fase && s.successorId === los),
    'Fase→Los is echt aangemaakt (verzameltaak-eindpunt, sinds 2026-08-15 toegestaan)',
  );
  assert(
    addedSeqs.some((s: Sequence) => s.predecessorId === mp && s.successorId === los),
    'MP→Los is echt aangemaakt (mijlpaal-anker, ongewijzigd)',
  );
});

test('update_dependencies: voorganger verhangen naar een verzameltaak slaagt sinds 2026-08-15', async () => {
  store.getState().newProject();
  const fase = store.getState().addTask({ name: 'Fase' });
  store.getState().addTask({ name: 'Kind', parentId: fase });
  const a = store.getState().addTask({ name: 'A' });
  const b = store.getState().addTask({ name: 'B' });
  const s1 = addSeq({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });

  const res = await call('dependency.update', { updates: [{ seqId: s1, predecessorId: fase }] });
  const data = okData(res);
  assertEq(data.updated.length, 1, 'de wijziging naar de verzameltaak slaagt');
  assertEq(seqById(s1).predecessorId, fase, 'de voorganger hangt nu echt aan de verzameltaak');
});

test('update_dependencies: opvolger verhangen naar een verzameltaak slaagt sinds 2026-08-15', async () => {
  store.getState().newProject();
  const fase = store.getState().addTask({ name: 'Fase' });
  store.getState().addTask({ name: 'Kind', parentId: fase });
  const a = store.getState().addTask({ name: 'A' });
  const b = store.getState().addTask({ name: 'B' });
  const s1 = addSeq({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });

  const res = await call('dependency.update', { updates: [{ seqId: s1, successorId: fase }] });
  const data = okData(res);
  assertEq(data.updated.length, 1, 'de wijziging naar de verzameltaak slaagt');
  assertEq(seqById(s1).successorId, fase, 'de opvolger hangt nu echt aan de verzameltaak');
});

test('update_dependencies: opvolger verhangen naar de EIGEN (voor)ouder-samenvatting wordt geweigerd, relatie ongemoeid', async () => {
  store.getState().newProject();
  const fase = store.getState().addTask({ name: 'Fase' });
  const kind = store.getState().addTask({ name: 'Kind', parentId: fase });
  const los = store.getState().addTask({ name: 'Los' });
  const s1 = addSeq({ predecessorId: kind, successorId: los, type: 'FINISH_START', lagDays: 0 });

  const res = await call('dependency.update', { updates: [{ seqId: s1, successorId: fase }] });
  const reason = refusal(res, s1);
  assert(/ancestor/.test(reason), `de reden noemt "voorouder": ${reason}`);
  assertEq(seqById(s1).predecessorId, kind, 'de voorganger is ongemoeid');
  assertEq(seqById(s1).successorId, los, 'de opvolger is ongemoeid');
});

test('update_dependencies: voorganger verhangen naar de EIGEN (voor)ouder-samenvatting wordt geweigerd, relatie ongemoeid', async () => {
  store.getState().newProject();
  const fase = store.getState().addTask({ name: 'Fase' });
  const kind = store.getState().addTask({ name: 'Kind', parentId: fase });
  const los = store.getState().addTask({ name: 'Los' });
  const s1 = addSeq({ predecessorId: los, successorId: kind, type: 'FINISH_START', lagDays: 0 });

  const res = await call('dependency.update', { updates: [{ seqId: s1, predecessorId: fase }] });
  const reason = refusal(res, s1);
  assert(/ancestor/.test(reason), `de reden noemt "voorouder": ${reason}`);
  assertEq(seqById(s1).predecessorId, los, 'de voorganger is ongemoeid');
  assertEq(seqById(s1).successorId, kind, 'de opvolger is ongemoeid');
});

test('update_dependencies: opvolger verhangen naar een MIJLPAAL slaagt (regressie-anker, ongewijzigd)', async () => {
  store.getState().newProject();
  const a = store.getState().addTask({ name: 'A' });
  const b = store.getState().addTask({ name: 'B' });
  const mp = store.getState().addTask({ name: 'MP', isMilestone: true });
  const s1 = addSeq({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });

  const res = await call('dependency.update', { updates: [{ seqId: s1, successorId: mp }] });
  const data = okData(res);
  assertEq(data.updated.length, 1, 'de wijziging naar de mijlpaal slaagt');
  assertEq(seqById(s1).successorId, mp, 'de opvolger hangt nu echt aan de mijlpaal');
});

test('update_dependencies: alleen type/lag wijzigen op een relatie met een BESTAAND voorouder-eindpunt slaagt', async () => {
  store.getState().newProject();
  const fase = store.getState().addTask({ name: 'Fase' });
  const kind = store.getState().addTask({ name: 'Kind', parentId: fase });
  const s1 = 'seq-existing-ancestor';
  store.setState((s) => {
    s.sequences.push({ id: s1, predecessorId: kind, successorId: fase, type: 'FINISH_START', lagDays: 0 });
  });
  assert(
    store.getState().sequences.some((s) => s.id === s1 && s.predecessorId === kind && s.successorId === fase),
    'voorwaarde: de bestaande voorouder-relatie staat in de store',
  );

  const resType = await call('dependency.update', { updates: [{ seqId: s1, type: 'SS' }] });
  const dataType = okData(resType);
  assertEq(dataType.updated.length, 1, 'type-only wijziging slaagt ondanks het bestaande voorouder-eindpunt');
  assertEq(seqById(s1).type, 'START_START', 'het type is echt gewijzigd');
  assertEq(seqById(s1).predecessorId, kind, 'de voorganger is ongemoeid (nog steeds de voorouder-relatie)');
  assertEq(seqById(s1).successorId, fase, 'de opvolger is ongemoeid (nog steeds de voorouder-relatie)');

  const resLag = await call('dependency.update', { updates: [{ seqId: s1, lag: 2 }] });
  const dataLag = okData(resLag);
  assertEq(dataLag.updated.length, 1, 'lag-only wijziging slaagt ondanks het bestaande voorouder-eindpunt');
  assertEq(seqById(s1).lagDays, 2, 'de lag is echt gewijzigd');
});

await run();
