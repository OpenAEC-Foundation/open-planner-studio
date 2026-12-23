import { appStoreContext, command, makeMcpContext, test, assert, assertEq, run } from './harness';
import { allCommands, assistantCommands, listCommands } from '@/commands/registry';
import { handleMcpMessage } from '@/services/mcp/dispatcher';
import { SEARCH_TOOL } from '@/services/mcp/commandTools';

interface Listed {
  id: string;
  description: string;
  params: { type?: unknown; properties?: unknown; additionalProperties?: unknown };
  needsApp: boolean;
  changes: boolean;
}

interface ListAnswer { ok: boolean; commands?: Listed[]; total?: number; names?: string[]; changesNothing?: string[]; note?: string }

async function listOverRpc(search?: string, max?: number): Promise<ListAnswer> {
  const raw = await handleMcpMessage(JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: SEARCH_TOOL, arguments: { ...(search === undefined ? {} : { search }), ...(max === undefined ? {} : { max }) } },
  }), makeMcpContext(appStoreContext));
  const content = JSON.parse(raw).result.structuredContent as ListAnswer;
  assert(content.ok, `${SEARCH_TOOL} hoort te lukken, kreeg ${raw.slice(0, 200)}`);
  return content;
}

async function listCommandsOverRpc(search: string): Promise<Listed[]> {
  const { commands } = await listOverRpc(search);
  if (!commands) throw new Error(`${SEARCH_TOOL} met search "${search}" hoort de commands met hun parameters te geven`);
  return commands;
}

test(`${SEARCH_TOOL} zonder search noemt alleen de namen, van elk command dat een assistent mag gebruiken`, async () => {
  const listed = await listOverRpc();
  assertEq(listed.commands, undefined, 'zonder search geen parameters: die zouden de context van de AI vullen');
  assertEq([...(listed.names ?? [])].sort(), assistantCommands().map((c) => c.id).sort(), 'de namen zijn precies de commands voor een assistent');
  assert(listed.note?.includes('search'), 'de uitleg zegt dat de AI moet zoeken voor meer');
  assertEq(listed.changesNothing, listCommands().filter((c) => !c.changes).map((c) => c.id), 'de Claude Desktop-bundel leest hieruit welke commands alleen lezen');
});

test(`${SEARCH_TOOL} geeft hoogstens max commands, die met het woord in hun naam eerst, en zegt hoeveel er waren`, async () => {
  const matched = listCommands('task');
  const listed = await listOverRpc('task');
  const ids = (listed.commands ?? []).map((c) => c.id);
  assert(ids.length > 0 && ids.length <= 20 && ids.every((id) => id.includes('task')), `de eerste treffers hebben task in hun naam, kreeg ${ids.join(', ')}`);
  assertEq(listed.total, matched.length, 'total zegt hoeveel er overeenkwamen');
  assertEq((await listOverRpc('task', 2)).commands?.map((c) => c.id), matched.slice(0, 2).map((c) => c.id), 'max: 2 geeft de eerste twee');
  assertEq((await listOverRpc('baseline.save', 5)).total, undefined, 'niets weggelaten: geen total');
});

test('een assistent kan de AI-veiligheid niet zien of bedienen', async () => {
  const listed = (await listOverRpc()).names ?? [];
  assertEq(listed.filter((id) => id.startsWith('ai.')), [], 'geen ai.*-command in de lijst');
  const res = await command('ai.pause', { on: false });
  assert(!res.ok && res.error.startsWith('Unknown command ai.pause.'), `een assistent zet de pauze niet uit, kreeg ${JSON.stringify(res).slice(0, 200)}`);
});

test('wat zonder venster werkt, blijft zonder venster werken', () => {
  const listed = listCommands();
  assertEq(
    listed.filter((c) => !c.needsApp).map((c) => c.id).sort(),
    [
      'assignment.edit', 'baseline.activate', 'baseline.compare', 'baseline.delete', 'baseline.list', 'baseline.rename',
      'baseline.save', 'calendar.list', 'calendar.update', 'dependency.add', 'dependency.delete', 'dependency.update',
      'document.duplicate', 'document.inspect', 'document.list', 'document.switch', 'edit.redo', 'edit.undo',
      'externalLink.refresh', 'file.export', 'file.new', 'file.open', 'file.save', 'file.saveAs', 'guide.get', 'project.get', 'project.move',
      'project.renumberWbs', 'project.update', 'project.wbsAutoNumber', 'report.pdf', 'resource.clearLeveling', 'resource.edit',
      'resource.histogram', 'resource.level', 'resource.list', 'schedule.analyzeDelay', 'schedule.calculate',
      'schedule.criticalPath', 'task.add', 'task.delete', 'task.get', 'task.indent', 'task.list', 'task.move',
      'task.outdent', 'task.setInterruptions', 'task.update', 'xer.inspect',
    ],
    'een command dat headless werkte, vraagt nu de app: het ontbreekt dan voor MCP en de CLI zonder venster',
  );
});

test(`${SEARCH_TOOL} met search houdt alleen de commands waarin elk woord staat`, async () => {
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
