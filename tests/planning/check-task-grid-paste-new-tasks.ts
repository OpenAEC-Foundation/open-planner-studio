import { useAppStore } from '@/state/appStore';
import { buildTaskColumnRegistry } from '@/engine/taskGrid/taskColumnRegistry';
import { buildTaskRelationIndex } from '@/engine/taskGrid/relationIndex';
import { taskColumnId } from '@/engine/taskGrid/fieldIds';
import { createTaskGridRowIndex } from '@/engine/taskGrid/rowIndex';
import { createEmptyGridSelection, updateGridSelection } from '@/engine/taskGrid/selection';
import { planTaskGridClear, planTaskGridPaste, type TaskGridClipboardEnvironment } from '@/engine/taskGrid/clipboard';
import { copyGridEditorValue } from '@/engine/taskGrid/editors';
import { appendGhostRow, GHOST_ROW_KEY, GHOST_TASK_ID } from '@/engine/taskGrid/ghostRow';
import { newRowTemplate, runGridMutationWithNewTasks } from '@/state/gridNewTasks';
import { snapshotsEqual } from '@/state/transaction';
import { createSnapshot } from '@/state/snapshot';
import type { Task } from '@/types/task';
import type { TaskColumnContext, TaskColumnId } from '@/types/taskGrid';
import { checkVoltooid } from './checkKit';

const diffs: string[] = [];
let checks = 0;
function eq(label: string, got: unknown, want: unknown): void {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    diffs.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
  }
}

const S = () => useAppStore.getState();
const wbs = taskColumnId('task.wbsCode');
const name = taskColumnId('task.name');
const duration = taskColumnId('task.time.scheduleDuration');
const start = taskColumnId('task.time.start');
const finish = taskColumnId('task.time.finish');
const completion = taskColumnId('task.time.completion');
const columns = [wbs, name, duration, start, finish, completion];
const TODAY = { progressEntry: { today: '2027-03-01' } };
const NEW_NAME = 'Nieuwe taak';

function columnRuntime(withTemplate: boolean) {
  const state = S();
  const template = newRowTemplate({
    calendar: state.calendar,
    constructionMode: state.ui.constructionMode,
    project: state.project,
    tasks: state.tasks,
    viewRows: state.viewRows,
  });
  const tasks = withTemplate ? [...state.tasks, template] : state.tasks;
  const context: TaskColumnContext = {
    projectId: state.project.id,
    tasksById: new Map(tasks.map(task => [task.id, task])),
    relationIndex: buildTaskRelationIndex(tasks, state.sequences, state.cpmResult),
    assignmentsByTaskId: new Map(),
    resourcesById: new Map(),
    baselinesById: new Map(),
    scheduleStale: state.scheduleStale,
    wbsAutoNumber: state.project.wbsAutoNumber === true,
    effectiveHoursPerDay: () => 8,
  };
  const descriptors = new Map(buildTaskColumnRegistry({
    projectId: state.project.id, activityCodeTypes: [], customFieldDefs: [], baselines: [],
  }).map(descriptor => [descriptor.id, descriptor]));
  return { template, context, descriptors };
}

function environment(
  active: { rowKey: string; columnId: TaskColumnId },
  options: { end?: { rowKey: string; columnId: TaskColumnId }; withTemplate?: boolean } = {},
): TaskGridClipboardEnvironment {
  const withTemplate = options.withTemplate !== false;
  const { template, context, descriptors } = columnRuntime(withTemplate);
  const rows = withTemplate ? appendGhostRow(S().viewRows, template) : [...S().viewRows];
  const rowIndex = createTaskGridRowIndex(rows);
  let selection = updateGridSelection(createEmptyGridSelection(), active, rowIndex, columns, 'replace');
  if (options.end) selection = updateGridSelection(selection, options.end, rowIndex, columns, 'extend');
  return {
    selection, rowIndex, columns, descriptors, context, dateNotation: 'dmy',
    booleanLabels: { true: 'Ja', false: 'Nee' },
    ...(withTemplate ? { newTaskTemplate: template } : {}),
  };
}

function cell(taskId: string, columnId: TaskColumnId): string {
  const { context, descriptors } = columnRuntime(false);
  const task = S().tasks.find(candidate => candidate.id === taskId)!;
  return copyGridEditorValue(descriptors.get(columnId)!, task, context, 'dmy', { true: 'Ja', false: 'Nee' });
}

function paste(text: string, env: TaskGridClipboardEnvironment) {
  const planned = planTaskGridPaste(text, env, { skipReadOnlyCells: true });
  if (!planned.ok) return { planned: planned.errors.map(error => error.code) };
  const created = runGridMutationWithNewTasks([planned.value], planned.value.newTaskIds ?? [], NEW_NAME, TODAY);
  return created.ok ? { created: created.value } : { failed: created.errors.map(error => error.code) };
}

function childNames(parentId: string | null): string[] {
  const tasks = S().tasks;
  const ids = parentId
    ? tasks.find(task => task.id === parentId)!.childIds
    : tasks.filter(task => !task.parentId).map(task => task.id);
  return ids.map(id => tasks.find(task => task.id === id)!.name);
}

function freshPlan(): { phase: string; last: string } {
  S().newProject();
  S().addTask({ name: 'Voorbereiding' });
  const phase = S().addTask({ name: 'Ontwerp' });
  const first = S().addTask({ name: 'Schetsontwerp', parentId: phase });
  const last = S().addTask({ name: 'Voorlopig ontwerp', position: { anchorId: first, where: 'below' } });
  S().runCPM();
  useAppStore.setState({ isDirty: false });
  return { phase, last };
}

const EXAMPLE = '3.1 Vorprojekt\t5d\t31.03.27\t06.04.27\r\n3.2 Bauprojekt\t5d\t07.04.27\t13.04.27';

{
  const { phase } = freshPlan();
  const before = createSnapshot(S());
  const historyBefore = S().historyEvents.length;
  const result = paste(EXAMPLE, environment({ rowKey: GHOST_ROW_KEY, columnId: name }));
  const created = 'created' in result ? result.created ?? [] : [];
  eq('Plakken in de spookregel maakt een taak per rij', created.length, 2);
  eq('De nieuwe taken staan onder de laatste rij, op haar niveau en in volgorde',
    childNames(phase), ['Schetsontwerp', 'Voorlopig ontwerp', '3.1 Vorprojekt', '3.2 Bauprojekt']);
  eq('De eerste kolom van het blok landt in de kolom van de cursor',
    created.map(id => cell(id, name)), ['3.1 Vorprojekt', '3.2 Bauprojekt']);
  eq('Het plakken is één stap in de geschiedenis', S().historyEvents.length, historyBefore + 1);
  eq('De planning is verouderd na het plakken', S().scheduleStale, true);
  eq('Het document is gewijzigd', S().isDirty, true);
  S().undo();
  eq('Ongedaan maken haalt beide taken in één keer weg', snapshotsEqual(createSnapshot(S()), before)
    || S().tasks.map(task => task.name).join('|') === before.tasks.map(task => task.name).join('|'), true);
  eq('Na ongedaan maken bestaat geen nieuwe taak meer',
    created.filter(id => S().tasks.some(task => task.id === id)), []);
  S().redo();
  eq('Opnieuw brengt beide taken terug', childNames(phase).slice(2), ['3.1 Vorprojekt', '3.2 Bauprojekt']);
}

{
  freshPlan();
  const result = paste('3.1 Vorprojekt\t5d\t31.03.27\r\n3.2 Bauprojekt\t5d\t07.04.27',
    environment({ rowKey: GHOST_ROW_KEY, columnId: name }));
  const created = 'created' in result ? result.created ?? [] : [];
  S().runCPM();
  eq('Naam, duur en begin uit het blok geven na Bereken het begin en einde van het blok (gids)',
    created.map(id => [cell(id, start).slice(0, 10), cell(id, finish).slice(0, 10), cell(id, duration)]),
    [['31-03-2027', '06-04-2027', '5d'], ['07-04-2027', '13-04-2027', '5d']]);
}

{
  const { phase, last } = freshPlan();
  const result = paste('Definitief ontwerp\t3d\r\nBestek\t4d\r\nAanbesteding\t6d',
    environment({ rowKey: last, columnId: name }));
  eq('Een blok langer dan de rijen eronder vult de bestaande rij en voegt de rest toe',
    'created' in result ? result.created?.length : result, 2);
  eq('De bestaande rij krijgt de eerste rij van het blok, de rest komt eronder',
    childNames(phase), ['Schetsontwerp', 'Definitief ontwerp', 'Bestek', 'Aanbesteding']);
  eq('Ook de duur van de nieuwe taken komt uit het blok',
    S().tasks.filter(task => task.parentId === phase).map(task => cell(task.id, duration)),
    ['5d', '3d', '4d', '6d']);
}

{
  const shape = (task: Task) => ({ ...task, id: '', wbsCode: '', globalId: '', parentId: '' });
  freshPlan();
  const result = paste(EXAMPLE, environment({ rowKey: GHOST_ROW_KEY, columnId: name }));
  const pasted = ('created' in result ? result.created ?? [] : []).map(id => shape(S().tasks.find(task => task.id === id)!));
  const { last } = freshPlan();
  const first = S().addTask({ name: NEW_NAME, position: { anchorId: last, where: 'below' } });
  S().addTask({ name: NEW_NAME, position: { anchorId: first, where: 'below' } });
  useAppStore.setState({ isDirty: false });
  const existing = S().viewRows.find(row => row.kind === 'task' && row.task.id === first)!.rowKey;
  paste(EXAMPLE, environment({ rowKey: existing, columnId: name }));
  const filled = S().tasks.filter(task => task.name.endsWith('projekt')).map(shape);
  eq('Nieuwe rijen krijgen precies wat dezelfde plakactie op bestaande nieuwe taken schrijft', pasted, filled);
  eq('Die vergelijking loopt over beide rijen', filled.length, 2);
}

{
  const { last } = freshPlan();
  eq('Zonder spookregel (geen boomweergave) weigert een blok voorbij de laatste rij zoals altijd',
    paste('A\r\nB', environment({ rowKey: last, columnId: name }, { withTemplate: false })),
    { planned: ['pasteBounds'] });
  eq('Zonder spookregel kan ook de spookregel zelf geen doel zijn',
    planTaskGridPaste('A', { ...environment({ rowKey: GHOST_ROW_KEY, columnId: name }), newTaskTemplate: undefined })
      .ok, false);
}

{
  const { phase, last } = freshPlan();
  const result = paste('Herhaald\t2d', environment(
    { rowKey: last, columnId: name }, { end: { rowKey: GHOST_ROW_KEY, columnId: duration } },
  ));
  eq('Een selectie tot en met de spookregel herhaalt het blok en maakt voor de spookregel één taak',
    'created' in result ? result.created?.length : result, 1);
  eq('Beide rijen van de selectie krijgen het blok', childNames(phase).slice(1), ['Herhaald', 'Herhaald']);
  const { last: again } = freshPlan();
  eq('Een selectie die geen veelvoud van het blok is blijft geweigerd', paste('A\r\nB', environment(
    { rowKey: again, columnId: name }, { end: { rowKey: GHOST_ROW_KEY, columnId: name } },
  )).planned, undefined);
  const { last: third } = freshPlan();
  const rowsOfThree = environment({ rowKey: third, columnId: name }, { end: { rowKey: GHOST_ROW_KEY, columnId: name } });
  eq('De veelvoudregel telt de spookregel als rij', planTaskGridPaste('A\r\nB\r\nC', rowsOfThree, { skipReadOnlyCells: true }).ok
    ? 'geplakt' : 'geweigerd', 'geweigerd');
}

{
  const { phase } = freshPlan();
  const result = paste('3.1\tVorprojekt\t5d', environment({ rowKey: GHOST_ROW_KEY, columnId: wbs }));
  const created = 'created' in result ? result.created ?? [] : [];
  eq('Plakken vanaf de WBS-kolom schuift niets op: de naam landt in Naam', created.map(id => cell(id, name)), ['Vorprojekt']);
  eq('De nieuwe taak staat onder de fase', childNames(phase).at(-1), 'Vorprojekt');
}

{
  freshPlan();
  const before = createSnapshot(S());
  const historyBefore = S().historyEvents.length;
  const result = paste('Gestart\t5d\t\t\t50%\r\nOok gestart\t5d\t\t\t40%',
    environment({ rowKey: GHOST_ROW_KEY, columnId: name }));
  eq('Een rij die bij het vastleggen weigert, weigert het hele blok', 'failed' in result, true);
  eq('Na de weigering staan er geen half aangemaakte taken', snapshotsEqual(createSnapshot(S()), before), true);
  eq('Na de weigering is er geen stap in de geschiedenis', S().historyEvents.length, historyBefore);
  eq('Na de weigering is het document niet gewijzigd', S().isDirty, false);
  eq('Na de weigering is de planning niet verouderd', S().scheduleStale, false);
  eq('Een cel die niet te lezen is weigert vóór er iets gebeurt',
    paste('Goed\t5d\r\nFout\tgeen duur', environment({ rowKey: GHOST_ROW_KEY, columnId: name })).planned?.length, 1);
  eq('Ook dan blijft alles zoals het was', snapshotsEqual(createSnapshot(S()), before), true);
}

{
  freshPlan();
  const cleared = planTaskGridClear(environment({ rowKey: GHOST_ROW_KEY, columnId: name }));
  eq('Wissen op de spookregel maakt geen taak en schrijft niets',
    cleared.ok ? [cleared.value.writes.length, 'newTaskIds' in cleared.value] : cleared.errors, [0, false]);
}

{
  const { phase } = freshPlan();
  const result = runGridMutationWithNewTasks([{
    kind: 'cell-edit', taskId: GHOST_TASK_ID, columnId: name, route: 'task-field', value: 'Getypt',
  }], [GHOST_TASK_ID], NEW_NAME, TODAY);
  eq('Typen in de spookregel loopt door dezelfde aanmaak', result.ok ? childNames(phase).at(-1) : result.errors, 'Getypt');
  const typed = S().tasks.find(task => task.name === 'Getypt') as Task;
  const pasted = (() => {
    freshPlan();
    const created = paste('Geplakt', environment({ rowKey: GHOST_ROW_KEY, columnId: name }));
    return S().tasks.find(task => 'created' in created && task.id === created.created?.[0]) as Task;
  })();
  const shape = (task: Task) => ({ ...task, id: '', name: '', wbsCode: '', globalId: '', parentId: '' });
  eq('Een geplakte taak is niet te onderscheiden van een getypte', shape(pasted), shape(typed));
}

if (diffs.length > 0) {
  console.error(`FAIL task-grid-paste-new-tasks: ${diffs.length}/${checks} afwijkingen`);
  for (const diff of diffs) console.error(`  - ${diff}`);
  process.exitCode = 1;
} else {
  console.log(`OK  task-grid-paste-new-tasks: ${checks}/${checks}`);
}
checkVoltooid();
