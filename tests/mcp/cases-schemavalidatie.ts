import { appStoreContext, command, makeMcpContext, useAppStore, test, assert, assertEq, run } from './harness';
import { checkParams, unsupportedKeywords } from '@/commands/check';
import { allCommands } from '@/commands/registry';
import { handleMcpMessage } from '@/services/mcp/dispatcher';
import { RUN_TOOL } from '@/services/mcp/commandTools';
import type { CommandContext, CommandResult } from '@/commands/command';

const store = useAppStore;

function makeCtx(): CommandContext {
  return makeMcpContext(appStoreContext, {
    expectedDocId: store.getState().activeDocumentId,
  });
}

async function rpcRun(commands: unknown[]): Promise<any> {
  const raw = await handleMcpMessage(
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: RUN_TOOL, arguments: { commands } } }),
    makeCtx(),
  );
  const msg = JSON.parse(raw);
  assert(msg.result, `verwachtte een JSON-RPC-result, kreeg: ${raw.slice(0, 200)}`);
  return msg.result;
}

function expectRefused(res: CommandResult, id: string): string {
  assert(!res.ok, `${id}: verwachtte een weigering, kreeg ${JSON.stringify(res).slice(0, 300)}`);
  if (res.ok) return '';
  assertEq(res.code, 'VALIDATION', `${id}: foutcode moet VALIDATION zijn`);
  assert(res.error.startsWith(`${id}: `), `${id}: de fout begint met het command, kreeg ${res.error}`);
  return res.error;
}

async function expectRunRefused(commands: unknown[]): Promise<string> {
  const res = await rpcRun(commands);
  assert(res.isError === true, `de run had geweigerd moeten worden, kreeg: ${JSON.stringify(res.structuredContent).slice(0, 400)}`);
  const sc = res.structuredContent;
  assertEq(sc.code, 'VALIDATION', 'foutcode');
  assertEq(sc.results, [], 'er is geen enkel command uitgevoerd');
  return String(sc.error);
}

test('elke enum in elk paramsschema heeft unieke waarden', () => {
  const dubbel: string[] = [];
  const walk = (s: unknown, path: string): void => {
    if (Array.isArray(s)) { s.forEach((x, i) => walk(x, `${path}[${i}]`)); return; }
    if (s === null || typeof s !== 'object') return;
    const o = s as Record<string, unknown>;
    if (Array.isArray(o.enum) && new Set(o.enum.map((v) => JSON.stringify(v))).size !== o.enum.length) dubbel.push(path);
    for (const [k, v] of Object.entries(o)) if (k !== 'enum') walk(v, `${path}.${k}`);
  };
  for (const c of allCommands()) walk(c.params, c.id);
  assertEq(dubbel, [], 'enums met een dubbele waarde');
});

test('checkParams: type-mismatch noemt command, pad, verwachting en de ontvangen waarde', () => {
  const schema = { type: 'object', properties: { duration: { type: 'number' } } };
  assertEq(checkParams('x.y', schema, { duration: '10' }), 'x.y: duration must be number, got string "10"', 'boodschap');
});

const NESTED_SCHEMA = {
  type: 'object',
  properties: {
    updates: { type: 'array', minItems: 1, items: { type: 'object', properties: { fields: { type: 'object', properties: { duration: { type: 'number' } } } } } },
  },
};

test('checkParams: de binnenkant van array-items wordt ook gecontroleerd, met index en puntnotatie', () => {
  assertEq(checkParams('x.y', NESTED_SCHEMA, { updates: [{ fields: { duration: '10' } }] }),
    'x.y: updates[0].fields.duration must be number, got string "10"', 'exact pad');
});

test('checkParams: de buitenkant van een array (array-zijn, minItems, elementtype)', () => {
  assert(checkParams('x.y', NESTED_SCHEMA, { updates: 'geen array' })!.includes('updates must be array'), 'array-type');
  assert(checkParams('x.y', NESTED_SCHEMA, { updates: [] })!.includes('updates needs at least 1 item(s), got 0'), 'minItems');
  assert(checkParams('x.y', NESTED_SCHEMA, { updates: ['een string'] })!.includes('updates[0] must be object, got string'), 'elementtype');
});

test('checkParams: type als array-vorm (["string","null"])', () => {
  const schema = { type: 'object', properties: { newParentId: { type: ['string', 'null'] } } };
  assertEq(checkParams('x.y', schema, { newParentId: null }), null, 'null is toegestaan');
  assertEq(checkParams('x.y', schema, { newParentId: 't1' }), null, 'string is toegestaan');
  assertEq(checkParams('x.y', schema, { newParentId: 7 }), 'x.y: newParentId must be string or null, got number 7', 'een getal niet');
});

test('checkParams: object-trefwoorden slaan niet op null (constraint: ["object","null"] + required)', () => {
  const schema = {
    type: 'object',
    properties: { constraint: { type: ['object', 'null'], required: ['type'], properties: { type: { type: 'string' } }, additionalProperties: false } },
  };
  assertEq(checkParams('x.y', schema, { constraint: null }), null, 'null wist de constraint en is geldig');
  assertEq(checkParams('x.y', schema, { constraint: {} }), 'x.y: constraint.type is required', 'een object zonder `type` is fout');
});

test('checkParams: enum, required, additionalProperties, min/maxItems, minimum/maximum/exclusiveMinimum, pattern, minLength, integer', () => {
  const check = (schema: object, params: unknown) => checkParams('x.y', schema, params);
  assert(check({ type: 'object', properties: { s: { type: 'string', enum: ['a', 'b'] } } }, { s: 'c' })!.includes('s must be one of ["a", "b"], got "c"'), 'enum');
  assertEq(check({ type: 'object', required: ['ids'], properties: { ids: { type: 'array' } } }, {}), 'x.y: ids is required', 'required');
  assertEq(check({ type: 'object', properties: { a: { type: 'string' } }, additionalProperties: false }, { b: 1 }),
    'x.y: b is not a parameter. It takes: a.', 'additionalProperties');
  assertEq(check({ type: 'object', properties: {}, additionalProperties: false }, { b: 1 }),
    'x.y: b is not a parameter. It takes none.', 'additionalProperties zonder parameters');
  assert(check({ type: 'object', properties: { xs: { type: 'array', maxItems: 1 } } }, { xs: [1, 2] })!.includes('at most 1'), 'maxItems');
  assert(check({ type: 'object', properties: { n: { type: 'number', minimum: 0 } } }, { n: -1 })!.includes('≥ 0'), 'minimum');
  assert(check({ type: 'object', properties: { n: { type: 'number', maximum: 100 } } }, { n: 101 })!.includes('≤ 100'), 'maximum');
  assert(check({ type: 'object', properties: { n: { type: 'number', exclusiveMinimum: 0 } } }, { n: 0 })!.includes('> 0'), 'exclusiveMinimum');
  assertEq(check({ type: 'object', properties: { t: { type: 'string', pattern: '\\S' } } }, { t: '  ' }),
    'x.y: t does not match the pattern /\\S/, got "  "', 'pattern');
  assertEq(check({ type: 'object', properties: { t: { type: 'string', minLength: 1 } } }, { t: '' }), 'x.y: t must not be empty', 'minLength 1');
  assert(check({ type: 'object', properties: { i: { type: 'integer' } } }, { i: 1.5 })!.includes('i must be integer'), 'integer vs number');
  assertEq(check({ type: 'object', properties: { n: { type: 'number' } } }, { n: 2 }), null, 'een geheel getal is ook een number');
  assert(check({ type: 'object', properties: { n: { type: 'number' } } }, { n: Number.NaN }) !== null, 'NaN is geen number');
  const perSleutel = { type: 'object', properties: { vast: { type: 'string' } }, additionalProperties: { type: 'array' } };
  assertEq(check(perSleutel, { vast: 'x', '1': [], '7': [] }), null, 'sleutels volgen het additionalProperties-schema');
  assertEq(check(perSleutel, { '3': 5 }), 'x.y: 3 must be array, got number 5', 'pad en verwachting');
  assert(check(perSleutel, { vast: [] })!.includes('vast must be string'), 'een genoemde sleutel volgt zijn eigen schema');
  assertEq(unsupportedKeywords({ type: 'object', additionalProperties: { type: 'array', uniqueItems: true } }), ['uniqueItems'],
    'de trefwoordcontrole kijkt ook in een additionalProperties-schema');
});

test('checkParams: ontbrekende parameters tellen als {}', () => {
  const schema = { type: 'object', required: ['ids'], properties: { ids: { type: 'array' } } };
  assertEq(checkParams('x.y', schema, undefined), 'x.y: ids is required', 'required-melding, geen "got undefined"');
  assertEq(checkParams('x.y', { type: 'object', properties: {} }, undefined), null, 'geen required ⇒ geen parameters is prima');
});

test('checkParams: meerdere schendingen in één boodschap, na acht afgekapt', () => {
  const schema = { type: 'object', properties: { a: { type: 'number' }, b: { type: 'string' } }, additionalProperties: false };
  const err = checkParams('x.y', schema, { a: 'x', b: 1, c: true });
  assert(err !== null && err.split('; ').length === 3, `drie schendingen verwacht, kreeg: ${err}`);
  const many = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`k${i}`, i]));
  const capped = checkParams('x.y', { type: 'object', properties: {}, additionalProperties: false }, many)!;
  assertEq(capped.split('; ').length, 8, 'acht schendingen getoond');
  assert(capped.endsWith(' (and 2 more)'), `de rest wordt geteld, kreeg ${capped}`);
});

test('execute: een pattern-schending wordt geweigerd vóór het command draait', async () => {
  store.getState().newProject();
  const err = expectRefused(await command('task.add', { tasks: [{ tempId: 'A', name: 'Zonder prefix' }] }, makeCtx()), 'task.add');
  assert(err.includes('tasks[0].tempId does not match the pattern'), `pad in de fout: ${err}`);
  assertEq(store.getState().tasks.length, 0, 'het command is niet bereikt: geen taak aangemaakt');
});

test('execute: `duration: "10"` wordt met pad en verwachting geweigerd, ook als het tweede item fout is', async () => {
  store.getState().newProject();
  const err = expectRefused(await command('task.add', {
    tasks: [{ tempId: 'tmp-goed', name: 'Goed' }, { tempId: 'tmp-fout', name: 'Fout', duration: '10' }],
  }, makeCtx()), 'task.add');
  assert(err.includes('tasks[1].duration must be number, got string "10"'), `pad en verwachting: ${err}`);
  assertEq(store.getState().tasks.length, 0, 'geen enkele taak aangemaakt');
});

test('execute: een onbekende parameter wordt geweigerd en de fout noemt de toegestane', async () => {
  store.getState().newProject();
  const id = store.getState().addTask({ name: 'blijft bestaan' });
  const err = expectRefused(await command('task.delete', { ids: [id], cascade: true }, makeCtx()), 'task.delete');
  assertEq(err, 'task.delete: cascade is not a parameter. It takes: ids.', 'boodschap');
  assert(store.getState().tasks.some((t) => t.id === id), 'het command is niet bereikt: de taak staat er nog');
});

test('execute: een onbekende sleutel diep in een item wordt geweigerd, en niets landt', async () => {
  store.getState().newProject();
  const goed = store.getState().addTask({ name: 'goed' });
  const ook = store.getState().addTask({ name: 'ook-goed' });
  const err = expectRefused(await command('task.update', {
    updates: [{ id: goed, fields: { name: 'hernoemd' } }, { id: ook, progress: { percent: 50 } }],
  }, makeCtx()), 'task.update');
  assert(err.includes('updates[1].progress.percent is not a parameter: use `completion` (PERCENT 0–100). It takes: completion, actualStart, actualFinish.'), `boodschap: ${err}`);
  assertEq(store.getState().tasks.find((t) => t.id === goed)!.name, 'goed', 'ook het goede item is niet verwerkt');
});

test('execute: lege verplichte array, ontbrekende parameter en een niet-geheel getal worden geweigerd', async () => {
  assert(expectRefused(await command('task.delete', { ids: [] }, makeCtx()), 'task.delete').includes('ids needs at least 1 item(s), got 0'), 'minItems');
  assertEq(expectRefused(await command('task.update', {}, makeCtx()), 'task.update'), 'task.update: updates is required', 'required');
  const err = expectRefused(await command('task.move', { id: 't1', newParentId: null, position: 'abc' }, makeCtx()), 'task.move');
  assert(err.includes('position must be integer, got string "abc"'), `integer-melding: ${err}`);
});

test('execute: een onbekend command wordt geweigerd', async () => {
  const res = await command('task.verwijder', { ids: ['x'] }, makeCtx());
  assert(!res.ok && res.code === 'VALIDATION' && res.error.startsWith('Unknown command task.verwijder.'),
    `verwachtte een weigering, kreeg ${JSON.stringify(res).slice(0, 300)}`);
});

test('execute: een geldige call passeert ongehinderd', async () => {
  store.getState().newProject();
  const res = await command('task.add', { tasks: [{ tempId: 'tmp-ok', name: 'Geldig', duration: 3 }] }, makeCtx());
  assert(res.ok, `geldige call moet slagen: ${JSON.stringify(res).slice(0, 300)}`);
  assertEq(store.getState().tasks.length, 1, 'de taak is echt aangemaakt');
});

test(`${RUN_TOOL}: een foute parameter in command 3 ⇒ niets uitgevoerd, de fout noemt het nummer`, async () => {
  store.getState().newProject();
  const nameBefore = store.getState().project.name;
  const err = await expectRunRefused([
    { command: 'project.update', params: { name: 'Stap 1' } },
    { command: 'task.add', params: { tasks: [{ tempId: 'tmp-a', name: 'Stap 2' }] } },
    { command: 'task.get', params: { taskId: 't1', diepte: 3 } },
  ]);
  assertEq(err, 'Nothing was run. Command 3: task.get: diepte is not a parameter. It takes: taskId.', 'boodschap');
  assertEq(store.getState().project.name, nameBefore, 'command 1 is niet uitgevoerd');
  assertEq(store.getState().tasks.length, 0, 'command 2 is niet uitgevoerd');
});

test(`${RUN_TOOL}: een onbekend command, een verkeerd type of een foute enum ⇒ niets uitgevoerd`, async () => {
  store.getState().newProject();
  const add = { command: 'task.add', params: { tasks: [{ tempId: 'tmp-a', name: 'Wordt niet gemaakt' }] } };
  assert((await expectRunRefused([add, { command: 'task.verwijder', params: {} }]))
    .startsWith('Nothing was run. Command 2: Unknown command task.verwijder.'), 'onbekend command');
  assert((await expectRunRefused([add, { command: 'task.update', params: { updates: 'geen array' } }]))
    .includes('Command 2: task.update: updates must be array'), 'type');
  assert((await expectRunRefused([{ command: 'resource.histogram', params: { bucket: 'jaar' } }]))
    .includes('Command 1: resource.histogram: bucket must be one of'), 'enum');
  assertEq(store.getState().tasks.length, 0, 'geen enkele taak aangemaakt');
});

await run();
