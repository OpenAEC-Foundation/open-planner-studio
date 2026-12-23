import { appStoreContext, command, makeMcpContext, test, assert, assertEq, run } from './harness';
import { allCommands, assistantCommands } from '@/commands/registry';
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

test(`${LIST_TOOL} noemt elk command dat een assistent mag gebruiken`, async () => {
  const listed = await listCommandsOverRpc();
  assertEq(listed.map((c) => c.id).sort(), assistantCommands().map((c) => c.id).sort(), 'de lijst bevat precies de commands voor een assistent');
});

test('een assistent kan de AI-veiligheid niet zien of bedienen', async () => {
  const listed = (await listCommandsOverRpc()).map((c) => c.id);
  assertEq(listed.filter((id) => id.startsWith('ai.')), [], 'geen ai.*-command in de lijst');
  const res = await command('ai.pause', { on: false });
  assert(!res.ok && res.error.startsWith('Unknown command ai.pause.'), `een assistent zet de pauze niet uit, kreeg ${JSON.stringify(res).slice(0, 200)}`);
});

test('wat zonder venster werkt, blijft zonder venster werken', async () => {
  const listed = await listCommandsOverRpc();
  assertEq(
    listed.filter((c) => !c.needsApp).map((c) => c.id).sort(),
    [
      'assignment.edit', 'baseline.activate', 'baseline.compare', 'baseline.delete', 'baseline.list', 'baseline.rename',
      'baseline.save', 'calendar.list', 'calendar.update', 'dependency.add', 'dependency.delete', 'dependency.update',
      'document.duplicate', 'document.inspect', 'document.list', 'document.switch', 'edit.redo', 'edit.undo',
      'externalLink.refresh', 'file.export', 'file.new', 'file.open', 'file.save', 'file.saveAs', 'guide.get', 'project.get', 'project.move',
      'project.renumberWbs', 'project.update', 'project.wbsAutoNumber', 'resource.clearLeveling', 'resource.edit',
      'resource.histogram', 'resource.level', 'resource.list', 'schedule.analyzeDelay', 'schedule.calculate',
      'schedule.criticalPath', 'task.add', 'task.delete', 'task.get', 'task.indent', 'task.list', 'task.move',
      'task.outdent', 'task.setInterruptions', 'task.update', 'xer.inspect',
    ],
    'een command dat headless werkte, vraagt nu de app: het ontbreekt dan voor MCP en de CLI zonder venster',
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
