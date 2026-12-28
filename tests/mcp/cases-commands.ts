import { appStoreContext, command, makeMcpContext, test, assert, assertEq, run } from './harness';
import { assistantCommands, listCommands } from '@/commands/registry';
import { handleMcpMessage } from '@/services/mcp/dispatcher';
import { SEARCH_TOOL } from '@/services/mcp/commandTools';
import { rank } from '@/commands/rank';

interface Listed {
  id: string;
  description: string;
  params: { type?: unknown; properties?: unknown; additionalProperties?: unknown };
  needsApp: boolean;
  changes: boolean;
}

interface ListAnswer { ok: boolean; commands?: Listed[]; total?: number; names?: string[]; changesNothing?: string[]; groups?: string[]; note?: string }

async function listOverRpc(search?: string, max?: number): Promise<ListAnswer> {
  const raw = await handleMcpMessage(JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: SEARCH_TOOL, arguments: { ...(search === undefined ? {} : { search }), ...(max === undefined ? {} : { max }) } },
  }), makeMcpContext(appStoreContext));
  const content = JSON.parse(raw).result.structuredContent as ListAnswer;
  assert(content.ok, `${SEARCH_TOOL} hoort te lukken, kreeg ${raw.slice(0, 200)}`);
  return content;
}

test(`${SEARCH_TOOL} zonder search noemt alleen de namen, van elk command dat een assistent mag gebruiken`, async () => {
  const listed = await listOverRpc();
  assertEq(listed.commands, undefined, 'zonder search geen parameters: die zouden de context van de AI vullen');
  assertEq([...(listed.names ?? [])].sort(), assistantCommands().map((c) => c.id).sort(), 'de namen zijn precies de commands voor een assistent');
  assert(listed.note?.includes('search'), 'de uitleg zegt dat de AI moet zoeken voor meer');
  assertEq(listed.changesNothing, listCommands().filter((c) => !c.changes).map((c) => c.id), 'de Claude Desktop-bundel leest hieruit welke commands alleen lezen');
});

test(`${SEARCH_TOOL} geeft de beste eerst, hoogstens max, en zegt hoeveel er waren`, async () => {
  const matched = listCommands('task');
  const listed = await listOverRpc('task');
  assert((listed.commands ?? []).length <= 20 && listed.commands?.[0].id.startsWith('task.'), 'hoogstens twintig commands, een task.* bovenaan');
  assertEq(listed.total, matched.length, 'total zegt hoeveel er overeenkwamen');
  assertEq((await listOverRpc('task', 2)).commands?.map((c) => c.id), matched.slice(0, 2).map((c) => c.id), 'max: 2 geeft de eerste twee');
  assertEq([(await listOverRpc('calendar.update')).commands?.map((c) => c.id), (await listOverRpc('calendar.update')).total], [['calendar.update'], undefined], 'een hele naam geeft alleen dat command');
  assertEq(listCommands('save as')[0]?.id, 'file.saveAs', 'save as vindt eerst file.saveAs, al is as een woord dat niet telt');
  assertEq(listCommands('Baseline   save')[0]?.id, 'baseline.save', 'losse woorden vinden het ook als eerste');
  for (const [search, best] of [['postpone the project', 'project.move'], ['public holiday in may', 'calendar.update'], ['print the gantt chart', 'report.pdf']]) {
    assertEq(listCommands(search)[0]?.id, best, `"${search}" vindt eerst ${best}, ook via zoekwoorden en woorden die hetzelfde betekenen`);
  }
  const none = await listOverRpc('zebra');
  assert(none.commands?.length === 0 && none.groups?.includes('task') && none.groups.includes('report'), 'past er niets, dan de groepen');
});

const SOME = [
  { id: 'task.add', description: 'Create tasks.', keywords: [] },
  { id: 'task.delete', description: 'Delete tasks with everything below them.', keywords: [] },
  { id: 'project.move', description: 'Shift every date of the plan.', keywords: [] },
  { id: 'calendar.update', description: 'Change calendars.', keywords: ['holiday', 'day off'] },
  { id: 'layer.newLayer', description: 'Layer…', keywords: [] },
  { id: 'view.zoom', description: 'Zoom the chart.', keywords: [] },
];
const best = (search: string, entries = SOME) => rank(entries, search).map((i) => entries[i].id);

test('het zoeken rangschikt als rank.rs van de launcher: dezelfde gevallen', () => {
  assertEq(best('adding a task')[0], 'task.add', 'andere vorm');
  assertEq(best('remove tasks')[0], 'task.delete', 'woord dat hetzelfde betekent');
  assertEq(best('postpone the plan')[0], 'project.move', 'postpone vindt shift');
  assertEq(best('new layer')[0], 'layer.newLayer', 'newLayer is twee woorden');
  assertEq(best('holidays')[0], 'calendar.update', 'zoekwoord');
  assertEq(best('public holiday in may')[0], 'calendar.update', 'niet elk woord hoeft te kloppen');
  assertEq([best('zebra'), best(''), best('the of'), best('task', []), best('één ß 層')], [[], [], [], [], []], 'niets dat past');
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
      'app.folders', 'assignment.edit', 'baseline.activate', 'baseline.compare', 'baseline.delete', 'baseline.list', 'baseline.rename',
      'baseline.save', 'calendar.list', 'calendar.replaceAll', 'calendar.update', 'dependency.add', 'dependency.delete', 'dependency.update',
      'document.duplicate', 'document.inspect', 'document.list', 'document.preview', 'document.switch', 'edit.redo', 'edit.undo',
      'externalLink.edit', 'externalLink.refresh', 'file.export', 'file.new', 'file.open', 'file.save', 'file.saveAs', 'guide.get', 'progress.import', 'project.get', 'project.move',
      'project.new', 'project.renameTaskType', 'project.renumberWbs', 'project.update', 'project.wbsAutoNumber', 'report.pdf', 'resource.clearLeveling', 'resource.edit',
      'resource.histogram', 'resource.level', 'resource.list', 'schedule.analyzeDelay', 'schedule.calculate',
      'schedule.criticalPath', 'schedule.undoShift', 'structure.edit', 'structure.list', 'task.add', 'task.delete', 'task.get', 'task.indent', 'task.list', 'task.move',
      'task.outdent', 'task.setCodes', 'task.setInterruptions', 'task.update', 'weekly.import', 'xer.inspect',
    ],
    'een command dat headless werkte, vraagt nu de app: het ontbreekt dan voor MCP en de CLI zonder venster',
  );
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
