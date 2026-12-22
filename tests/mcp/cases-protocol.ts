import { makeMcpContext, test, assert, assertEq, run } from './harness';
import type { CommandContext } from '@/commands/command';
import { getCommand } from '@/commands/registry';
import { LIST_TOOL, RUN_TOOL } from '@/services/mcp/commandTools';
import {
  handleMcpMessage,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  DEFAULT_PROTOCOL_VERSION,
} from '@/services/mcp/dispatcher';

const ctx: CommandContext = makeMcpContext();

async function send(body: unknown): Promise<any> {
  const raw = await handleMcpMessage(typeof body === 'string' ? body : JSON.stringify(body), ctx);
  return raw;
}

test('initialize echoot een bekende client-protocolversie', async () => {
  const raw = await send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  const msg = JSON.parse(raw);
  assertEq(msg.jsonrpc, '2.0', 'jsonrpc-veld');
  assertEq(msg.id, 1, 'id-echo');
  assertEq(msg.result.protocolVersion, '2025-06-18', 'protocolVersion-echo');
  assertEq(msg.result.capabilities, { tools: {} }, 'capabilities.tools');
  assertEq(msg.result.serverInfo.name, MCP_SERVER_NAME, 'serverInfo.name');
  assertEq(msg.result.serverInfo.version, MCP_SERVER_VERSION, 'serverInfo.version');
});

test('initialize valt terug op de default bij een onbekende client-versie', async () => {
  const raw = await send({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } });
  const msg = JSON.parse(raw);
  assertEq(msg.result.protocolVersion, DEFAULT_PROTOCOL_VERSION, 'default protocolVersion');
});

test('notifications/initialized geeft een lege string (geen respons)', async () => {
  const raw = await send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assertEq(raw, '', 'lege string bij notificatie');
});

test('tools/list bevat precies de twee tools, met schema, annotations en beschrijving', async () => {
  const msg = JSON.parse(await send({ jsonrpc: '2.0', id: 3, method: 'tools/list' }));
  const tools: any[] = msg.result.tools;
  assertEq(tools.map((t) => t.name), [LIST_TOOL, RUN_TOOL], 'de twee tools');
  for (const t of tools) {
    assert(t.inputSchema != null && t.inputSchema.type === 'object', `inputSchema ontbreekt op ${t.name}`);
    assert(t.annotations != null && typeof t.annotations.readOnlyHint === 'boolean', `annotations ontbreekt op ${t.name}`);
    assert(typeof t.description === 'string' && t.description.length > 0, `description ontbreekt op ${t.name}`);
  }
  assertEq(tools[0].annotations.readOnlyHint, true, `${LIST_TOOL} leest alleen`);
  assertEq(tools[1].annotations.readOnlyHint, false, `${RUN_TOOL} kan wijzigen`);
});

test(`tools/call ${RUN_TOOL} routeert params naar het command en verpakt een ok-resultaat`, async () => {
  const msg = JSON.parse(await send({
    jsonrpc: '2.0', id: 4, method: 'tools/call',
    params: { name: RUN_TOOL, arguments: { commands: [{ command: 'task.list', params: { limit: 1 } }] } },
  }));
  assertEq(msg.result.isError, false, 'ok ⇒ isError false');
  assertEq(msg.result.structuredContent.ok, true, 'structuredContent.ok');
  assertEq(msg.result.structuredContent.results[0].command, 'task.list', 'het resultaat noemt het command');
  assertEq(msg.result.structuredContent.results[0].ok, true, 'het command is gelukt');
  assert(Array.isArray(msg.result.content) && msg.result.content[0].type === 'text', 'content[0] is text');
  assertEq(JSON.parse(msg.result.content[0].text).ok, true, 'content-text bevat het ok-resultaat');
});

test(`tools/call ${RUN_TOOL} verpakt een fout met isError true`, async () => {
  const msg = JSON.parse(await send({
    jsonrpc: '2.0', id: 5, method: 'tools/call',
    params: { name: RUN_TOOL, arguments: { commands: [{ command: 'task.get', params: { taskId: 'bestaat-niet' } }] } },
  }));
  assertEq(msg.result.isError, true, 'niet-ok ⇒ isError true');
  assertEq(msg.result.structuredContent.ok, false, 'structuredContent.ok false');
  assertEq(msg.result.structuredContent.code, 'NOT_FOUND', 'error-code doorgegeven');
});

test(`tools/call met ongeldige argumenten voor ${RUN_TOOL} ⇒ VALIDATION, isError true`, async () => {
  const msg = JSON.parse(await send({
    jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: RUN_TOOL, arguments: { commands: [] } },
  }));
  assertEq(msg.result.isError, true, 'isError');
  assertEq(msg.result.structuredContent.code, 'VALIDATION', 'code');
});

test('tools/call op een onbekende tool geeft JSON-RPC -32602 die de twee tools noemt', async () => {
  const msg = JSON.parse(await send({
    jsonrpc: '2.0', id: 6, method: 'tools/call',
    params: { name: 'planner_get_project_info', arguments: {} },
  }));
  assertEq(msg.error.code, -32602, 'onbekende tool ⇒ -32602');
  assertEq(msg.error.message,
    'Unknown tool: planner_get_project_info. Open Planner Studio has two tools: planner_command_list and planner_command_run.',
    'de melding wijst naar de twee tools');
  assert(msg.result === undefined, 'geen result-veld bij een fout');
});

test('ping geeft een leeg result-object', async () => {
  const raw = await send({ jsonrpc: '2.0', id: 7, method: 'ping' });
  const msg = JSON.parse(raw);
  assertEq(msg.result, {}, 'ping ⇒ leeg result');
});

test('onbekende methode geeft JSON-RPC -32601', async () => {
  const raw = await send({ jsonrpc: '2.0', id: 8, method: 'geen/methode' });
  const msg = JSON.parse(raw);
  assertEq(msg.error.code, -32601, 'onbekende methode ⇒ -32601');
});

test('JSON-parse-fout geeft -32700 met id null', async () => {
  const raw = await handleMcpMessage('{ dit is geen json', ctx);
  const msg = JSON.parse(raw);
  assertEq(msg.error.code, -32700, 'parse-fout ⇒ -32700');
  assertEq(msg.id, null, 'parse-fout ⇒ id null');
});

test('een batch-array geeft -32600', async () => {
  const raw = await handleMcpMessage('[{"jsonrpc":"2.0","id":1,"method":"ping"}]', ctx);
  const msg = JSON.parse(raw);
  assertEq(msg.error.code, -32600, 'array ⇒ -32600');
});

test('id 0 wordt exact geëchood (falsy-valkuil-guard)', async () => {
  const raw = await send({ jsonrpc: '2.0', id: 0, method: 'ping' });
  const msg = JSON.parse(raw);
  assert('id' in msg, 'respons mist het id-veld');
  assertEq(msg.id, 0, 'id 0 moet exact terugkomen, niet naar null vallen');
  assertEq(msg.result, {}, 'ping-result');
});

test('ping zonder id (notification) geeft een lege string', async () => {
  const raw = await send({ jsonrpc: '2.0', method: 'ping' });
  assertEq(raw, '', 'notification ⇒ geen respons');
});

test('een command dat gooit wordt een INTERNAL-resultaat, geen crash van de verbinding', async () => {
  const command = getCommand('project.get')!;
  const original = command.run;
  command.run = () => { throw new Error('kapot'); };
  try {
    const msg = JSON.parse(await send({
      jsonrpc: '2.0', id: 42, method: 'tools/call',
      params: { name: RUN_TOOL, arguments: { commands: [{ command: 'project.get' }] } },
    }));
    assertEq(msg.id, 42, 'id blijft behouden');
    assertEq(msg.result.isError, true, 'isError');
    assertEq(msg.result.structuredContent.code, 'INTERNAL', 'code');
  } finally {
    command.run = original;
  }
});

await run();
