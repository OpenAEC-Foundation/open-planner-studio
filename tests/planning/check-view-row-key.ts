import './domStub';
import * as visibleRows from '@/engine/view/visibleRows';
import { useAppStore } from '@/state/appStore';
import type { Task } from '@/types/task';
import type { Resource, ResourceAssignment } from '@/types/resource';
import type { FilterNode, GroupLevel } from '@/types/view';
import type { ViewContext, ViewRow, ViewRowOpts } from '@/engine/view/visibleRows';
import { checkVoltooid } from './checkKit';

type TaskViewRow = Extract<ViewRow, { kind: 'task' }>;
const diffs: string[] = [];
let checks = 0;

function eq(label: string, got: unknown, want: unknown): void {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    diffs.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
  }
}

function ok(label: string, condition: boolean): void {
  checks++;
  if (!condition) diffs.push(label);
}

function task(id: string, name = id): Task {
  return {
    id,
    name,
    wbsCode: id,
    parentId: null,
    childIds: [],
  } as unknown as Task;
}

function opts(group: GroupLevel[] = [], filter: FilterNode | null = null): ViewRowOpts {
  return {
    filter,
    group,
    sort: [],
    collapsedTaskIds: new Set(),
    collapsedGroupKeys: new Set(),
  };
}

const ctx: ViewContext = {
  activityCodeTypes: [],
  customFieldDefs: [],
  resources: [],
  assignments: [],
  noneLabel: '(geen)',
};

{
  const field = { src: 'builtin', key: 'name' } as const;
  for (const names of [['2', '10', '1A'], ['1A', '2', '10'], ['10', '1A', '2']]) {
    const tasks = names.map(name => task(name));
    eq(`#1511 oplopend vanaf ${names.join(', ')}`,
      visibleRows.sortTasks(tasks, [{ field, dir: 'asc' }], ctx).map(t => t.name), ['2', '10', '1A']);
    eq(`#1511 aflopend vanaf ${names.join(', ')}`,
      visibleRows.sortTasks(tasks, [{ field, dir: 'desc' }], ctx).map(t => t.name), ['1A', '10', '2']);
  }
}

{
  const rows = visibleRows.computeViewRows([task('boom-a'), task('boom-b')], opts(), ctx);
  eq('01 boomtaken gebruiken exact task.id als rowKey', rows.map(row => row.rowKey), ['boom-a', 'boom-b']);
}

const hostileTaskId = 'Ploeg B';
const groupedTask = task(hostileTaskId, 'Fundering');
const resources: Resource[] = [
  { id: 'r-a', name: 'Ploeg A', type: 'CREW', description: '', maxUnits: 4 },
  { id: 'r-b', name: hostileTaskId, type: 'CREW', description: '', maxUnits: 4 },
];
const assignments = [
  { taskId: hostileTaskId, resourceId: 'r-a' } as ResourceAssignment,
  { taskId: hostileTaskId, resourceId: 'r-b' } as ResourceAssignment,
];
const groupedCtx: ViewContext = { ...ctx, resources, assignments };
const grouping: GroupLevel[] = [
  { field: { src: 'builtin', key: 'name' }, dir: 'asc' },
  { field: { src: 'resource' }, dir: 'asc' },
];
const groupedRows = visibleRows.computeViewRows([groupedTask], opts(grouping), groupedCtx);
const groupRows = groupedRows.filter((row): row is Extract<ViewRow, { kind: 'group' }> => row.kind === 'group');
const taskRows = groupedRows.filter((row): row is TaskViewRow => row.kind === 'task');
const expectedTaskKeys = [
  JSON.stringify({ kind: 'task', groupPath: ['Fundering', 'Ploeg A'], taskId: hostileTaskId }),
  JSON.stringify({ kind: 'task', groupPath: ['Fundering', hostileTaskId], taskId: hostileTaskId }),
];

eq('02 iedere groepsrij gebruikt exact zijn bestaande group.key als rowKey',
  groupRows.map(row => row.rowKey), groupRows.map(row => row.key));
eq('03 dubbele resource-occurrences krijgen exact de raw-groupPath-objectencoding',
  taskRows.map(row => row.rowKey), expectedTaskKeys);
ok('04 dezelfde taak in twee resourcebanden moet twee verschillende rowKeys hebben',
  new Set(taskRows.map(row => row.rowKey)).size === 2);
ok('05 hostile task-id/raw-groupkeycase houdt alle task- en group-rowKeys uniek',
  new Set(groupedRows.map(row => row.rowKey)).size === groupedRows.length);

{
  const rawPathTask = task('raw-path-task');
  const rawPathCtx: ViewContext = {
    ...ctx,
    activityCodeTypes: [{ id: 'phase', name: 'Fase', values: [] }],
  };
  const rawPathGrouping: GroupLevel[] = [
    { field: { src: 'activityCode', typeId: 'phase' }, dir: 'asc' },
  ];
  const rawPathRows = visibleRows.computeViewRows([rawPathTask], opts(rawPathGrouping), rawPathCtx);
  const rawPathGroup = rawPathRows.find(row => row.kind === 'group');
  const rawPathOccurrence = rawPathRows.find((row): row is TaskViewRow => row.kind === 'task');
  eq('05b onderscheidende fixture toont het vertaalde label maar bewaart de rauwe groepskey',
    { label: rawPathGroup?.label, key: rawPathGroup?.key },
    { label: '(geen)', key: JSON.stringify([visibleRows.NONE_RAWKEY]) });
  eq('05c grouped task rowKey bevat NONE_RAWKEY en nooit het zichtbare noneLabel',
    rawPathOccurrence?.rowKey,
    JSON.stringify({
      kind: 'task',
      groupPath: [visibleRows.NONE_RAWKEY],
      taskId: rawPathTask.id,
    }));
}

{
  const S = () => useAppStore.getState();
  S().newProject();
  const resourceA = S().addResource({ name: 'Band A', type: 'CREW', description: '', maxUnits: 4 });
  const resourceB = S().addResource({ name: 'Band B', type: 'CREW', description: '', maxUnits: 4 });
  const taskId = S().addTask({ name: 'Dubbel zichtbaar' });
  S().assignResource(taskId, resourceA, 1);
  S().assignResource(taskId, resourceB, 1);
  S().setGroup([{ field: { src: 'resource' }, dir: 'asc' }]);
  S().selectAllTasks();
  eq('09 echte selectedTaskIds dedupliceert dubbele zichtbare occurrences', S().selectedTaskIds, [taskId]);
  S().selectTasks([taskId, taskId], false);
  eq('09b selectedTaskIds bewaakt deduplicatie ook op de box/range-setter', S().selectedTaskIds, [taskId]);
}

{
  const leaf = { ...task('blad'), parentId: 'kring-a' } as Task;
  const a = { ...task('kring-a'), parentId: 'kring-b', childIds: ['blad', 'kring-b'] } as Task;
  const b = { ...task('kring-b'), parentId: 'kring-a', childIds: ['kring-a'] } as Task;
  const nameFilter: FilterNode = {
    kind: 'rule', field: { src: 'builtin', key: 'name' }, operator: 'eq', value: 'blad',
  };
  const rows = visibleRows.computeViewRows([a, b, leaf], opts([], nameFilter), ctx);
  const shown = rows.flatMap(row => row.kind === 'task' ? [[row.task.id, row.dimmed]] : []);
  eq('18 filter boven een parentId-kring eindigt en dimt beide ouders', [...shown].sort(),
    [['blad', false], ['kring-a', true], ['kring-b', true]]);
}

{
  const root = { ...task('wortel'), childIds: ['b', 'a', 'weg', 'b'] };
  const a = { ...task('a'), parentId: root.id, childIds: ['klein', root.id] };
  const b = { ...task('b'), parentId: root.id };
  const small = { ...task('klein'), parentId: a.id };
  const other = task('andere-wortel');
  const orphan = { ...task('wees'), parentId: 'ontbreekt' };
  const tasks = [root, a, b, small, other, orphan];
  const before = JSON.stringify(tasks);
  const shape = (options: ViewRowOpts) => visibleRows.computeViewRows(tasks, options, ctx)
    .flatMap(row => row.kind === 'task' ? [[row.rowKey, row.depth]] : []);
  eq('19 boomrijen volgen childIds met dezelfde diepte en wees-terugval', shape(opts()),
    [['wortel', 0], ['b', 1], ['a', 1], ['klein', 2], ['andere-wortel', 0], ['wees', 0]]);
  const sorted = opts();
  sorted.sort = [{ field: { src: 'builtin', key: 'name' }, dir: 'asc' }];
  eq('20 sortering blijft per siblinggroep', shape(sorted),
    [['andere-wortel', 0], ['wortel', 0], ['a', 1], ['klein', 2], ['b', 1], ['wees', 0]]);
  const collapsed = opts();
  collapsed.collapsedTaskIds.add(root.id);
  eq('21 verborgen nakomelingen verschijnen niet opnieuw via wees-terugval', shape(collapsed),
    [['wortel', 0], ['andere-wortel', 0], ['wees', 0]]);
  eq('22 rijafleiding verandert de bronboom niet', JSON.stringify(tasks), before);
}

if (diffs.length === 0) {
  console.log(`OK  view-row-key: alle checks groen (${checks})`);
  checkVoltooid();
  process.exit(0);
}

console.log(`XX  view-row-key: ${diffs.length} afwijking(en) van ${checks}`);
for (const diff of diffs) console.log(`   - ${diff}`);
process.exit(1);
