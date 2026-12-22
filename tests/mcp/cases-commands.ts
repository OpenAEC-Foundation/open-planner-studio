import { appStoreContext, command, makeMcpContext, test, assert, assertEq, run } from './harness';
import { allCommands } from '@/commands/registry';
import { handleMcpMessage } from '@/services/mcp/dispatcher';
import { LIST_TOOL } from '@/services/mcp/commandTools';

interface Listed {
  id: string;
  description: string;
  params: { type?: unknown; properties?: unknown; additionalProperties?: unknown };
  needsApp: boolean;
  changes: boolean;
}

async function listCommandsOverRpc(search?: string): Promise<Listed[]> {
  const raw = await handleMcpMessage(JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: LIST_TOOL, arguments: search === undefined ? {} : { search } },
  }), makeMcpContext(appStoreContext));
  const content = JSON.parse(raw).result.structuredContent as { ok: boolean; commands: Listed[] };
  assert(content.ok, `${LIST_TOOL} hoort te lukken, kreeg ${raw.slice(0, 200)}`);
  return content.commands;
}

test(`${LIST_TOOL} noemt elk command`, async () => {
  const listed = await listCommandsOverRpc();
  assertEq(listed.map((c) => c.id).sort(), allCommands().map((c) => c.id).sort(), 'de lijst bevat precies alle commands');
});

test('alleen schermcommands hebben de app nodig; de rest werkt headless', async () => {
  const listed = await listCommandsOverRpc();
  assertEq(
    listed.filter((c) => c.needsApp).map((c) => c.id).sort(),
    ['file.save', 'file.saveAs', 'view.histogram', 'view.warnings', 'view.zoomIn', 'view.zoomOut'],
    'een command dat de app nodig heeft, ontbreekt voor headless gebruikers via MCP en de CLI',
  );
});

test(`${LIST_TOOL} met search houdt alleen de commands waarin elk woord staat`, async () => {
  const listed = await listCommandsOverRpc('Baseline   save');
  const misses = listed.filter((c) => !/baseline/i.test(`${c.id} ${c.description}`) || !/save/i.test(`${c.id} ${c.description}`));
  assertEq(misses.map((c) => c.id), [], 'elk gevonden command bevat beide woorden');
  assert(listed.some((c) => c.id === 'baseline.save'), 'baseline.save hoort erbij');
  const all = (await listCommandsOverRpc('baseline')).map((c) => c.id);
  const baselineIds = allCommands().map((c) => c.id).filter((id) => id.startsWith('baseline.'));
  assertEq(baselineIds.filter((id) => !all.includes(id)), [], 'elk baseline-command wordt gevonden');
});

test('een onbekend id noemt de commands die erop lijken', async () => {
  const res = await command('tasks.ad', {});
  assert(!res.ok, 'een onbekend id wordt geweigerd');
  if (res.ok) return;
  assertEq(res.code, 'VALIDATION', 'code');
  assert(res.error.startsWith('Unknown command tasks.ad. There are: '), `foutmelding, kreeg ${res.error}`);
  assert(res.error.includes('task.add') && res.error.includes('task.update'), `de task-commands worden genoemd, kreeg ${res.error}`);
});

await run();
