import { useAppStore } from '@/state/appStore';
import { builtInProfile, effectiveSchedulingOptions } from '@/engine/scheduler/conventions/registry';
import { createDefaultCalendar } from '@/engine/calendar/defaultCalendar';
import { effectiveCalendarOf, effHoursPerDay } from '@/utils/taskDuration';
import { buildTaskColumnRegistry } from '@/engine/taskGrid/taskColumnRegistry';
import { buildTaskRelationIndex } from '@/engine/taskGrid/relationIndex';
import { taskColumnId } from '@/engine/taskGrid/fieldIds';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { createTaskGridRowIndex } from '@/engine/taskGrid/rowIndex';
import { createEmptyGridSelection, updateGridSelection } from '@/engine/taskGrid/selection';
import {
  copyTaskGridSelection,
  copyTaskGridSelectionWithExactLags,
  parseTaskGridTsv,
  planTaskGridClear,
  planTaskGridPaste,
  serializeTaskGridTsv,
  type TaskGridClipboardEnvironment,
} from '@/engine/taskGrid/clipboard';
import {
  copyGridEditorValue,
  formatGridDate,
  formatGridDateTime,
  parseGridDate,
  parseGridDateTime,
} from '@/engine/taskGrid/editors';
import type { Task } from '@/types/task';
import type { GridIntent, TaskColumnContext, TaskColumnId } from '@/types/taskGrid';
import type { ViewRow } from '@/engine/view/visibleRows';
import { readTaskGridExactLags } from '@/engine/taskGrid/exactLagClipboard';
import { appendGhostRow, GHOST_ROW_KEY, GHOST_TASK_ID } from '@/engine/taskGrid/ghostRow';
import { newRowNames, newRowTemplate, runGridMutationWithNewTasks } from '@/state/gridNewTasks';
import { snapshotsEqual } from '@/state/transaction';
import { createSnapshot } from '@/state/snapshot';
import { checkVoltooid } from './checkKit';

const diffs: string[] = [];
let checks = 0;
function eq(label: string, got: unknown, want: unknown): void {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    diffs.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
  }
}
function ok(label: string, value: boolean): void {
  checks++;
  if (!value) diffs.push(`${label}: verwacht waar, kreeg onwaar`);
}

function releasedParseTaskGridTsv(text: string): string[][] | 'tsvQuote' | 'tsvRectangle' {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let afterQuote = false;
  const endCell = () => { row.push(cell); cell = ''; afterQuote = false; };
  const endRow = () => { endCell(); rows.push(row); row = []; };
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') { cell += '"'; index++; }
        else { inQuotes = false; afterQuote = true; }
      } else {
        cell += char;
      }
      continue;
    }
    if (afterQuote && char !== '\t' && char !== '\r' && char !== '\n') return 'tsvQuote';
    if (char === '"') {
      if (cell !== '') return 'tsvQuote';
      inQuotes = true;
    } else if (char === '\t') {
      endCell();
    } else if (char === '\n') {
      endRow();
    } else if (char === '\r') {
      if (text[index + 1] !== '\n') return 'tsvQuote';
      endRow();
      index++;
    } else {
      cell += char;
    }
  }
  if (inQuotes) return 'tsvQuote';
  endRow();
  const width = rows[0]?.length ?? 0;
  return rows.some(candidate => candidate.length !== width) ? 'tsvRectangle' : rows;
}

{
  const matrix = [
    ['', 'a\tb', 'regel 1\nregel 2'],
    ['"tekst"', 'cr\rinhoud', ''],
    ['', '', ''],
  ];
  const serialized = serializeTaskGridTsv(matrix);
  eq('TSV schrijft CRLF buiten quotes', serialized.includes('\r\n'), true);
  eq('TSV quote tab en verdubbelt quotes', serialized.includes('"a\tb"') && serialized.includes('"""tekst"""'), true);
  const parsed = parseTaskGridTsv(serialized);
  eq('TSV roundtrip met tabs/newlines/quotes/trailing lege rij', parsed.ok ? parsed.value : parsed.errors, matrix);
  eq('TSV accepteert LF als rijgrens', parseTaskGridTsv('a\tb\nc\td'), { ok: true, value: [['a', 'b'], ['c', 'd']] });
  eq('TSV behoudt CRLF binnen quotes', parseTaskGridTsv('"a\r\nb"\tc'), { ok: true, value: [['a\r\nb', 'c']] });
  eq('TSV: één regeleinde aan het slot sluit het blok af, een lege rij ervoor blijft',
    parseTaskGridTsv('a\r\n\r\n'), { ok: true, value: [['a'], ['']] });
  const finalEmpty = serializeTaskGridTsv([['Install frame'], ['']]);
  eq('TSV: een kolom met een lege slotcel schrijft die cel als "" en komt heel terug',
    [finalEmpty, parseTaskGridTsv(finalEmpty)], ['Install frame\r\n""', { ok: true, value: [['Install frame'], ['']] }]);
  eq('TSV: de lezer van v2026.48.0 leest die kopie ook als een waarde en een lege cel',
    releasedParseTaskGridTsv(finalEmpty), [['Install frame'], ['']]);
  eq('TSV: zonder lege slotcel blijft de kopie zonder regeleinde aan het slot',
    [serializeTaskGridTsv([['Ruwbouw']]), serializeTaskGridTsv([['a', ''], ['', '']])], ['Ruwbouw', 'a\t\r\n\t']);
  eq('TSV: één lege cel blijft één lege cel', parseTaskGridTsv(serializeTaskGridTsv([['']])), { ok: true, value: [['']] });
  for (const [source, text] of [
    ['Excel', 'A\t1\r\nB\t2\r\n'], ['LibreOffice', 'A\t1\nB\t2\n'], ['VS Code', 'A\t1\nB\t2'],
  ] as const) {
    eq(`TSV: een blok uit ${source} leest als twee rijen`, parseTaskGridTsv(text), { ok: true, value: [['A', '1'], ['B', '2']] });
  }
  const twoByThree = [['a', '', 'c'], ['d', 'e', 'f']];
  eq('TSV roundtript een exacte 2x3-rechthoek', parseTaskGridTsv(serializeTaskGridTsv(twoByThree)), {
    ok: true, value: twoByThree,
  });
  eq('Ongesloten quote weigert hele TSV', parseTaskGridTsv('"open'), {
    ok: false, errors: [{ code: 'tsvQuote', messageKey: 'taskGrid.validation.tsvQuote', value: '"open' }],
  });
  eq('Ragged TSV weigert rechthoek', parseTaskGridTsv('a\tb\r\nc'), {
    ok: false, errors: [{ code: 'tsvRectangle', messageKey: 'taskGrid.validation.tsvRectangle', value: 'c' }],
  });
}

eq('Datum dmy naar ISO', parseGridDate('31-12-2026', 'dmy'), '2026-12-31');
eq('Datum mdy naar ISO', parseGridDate('12/31/2026', 'mdy'), '2026-12-31');
eq('Datum ymd naar ISO', parseGridDate('2026.12.31', 'ymd'), '2026-12-31');
eq('Niet-bestaande persoonlijke datum weigert', parseGridDate('31-02-2026', 'dmy'), null);
eq('Datumtijd dmy naar ISO-minuut', parseGridDateTime('31-12-2026 08:45', 'dmy'), '2026-12-31T08:45');
eq('Datumtijd met ongeldige tijd weigert', parseGridDateTime('31-12-2026 24:00', 'dmy'), null);
eq('ISO-datum naar mdy-weergave', formatGridDate('2026-12-31', 'mdy'), '12-31-2026');
eq('ISO-datumtijd naar dmy-weergave', formatGridDateTime('2026-12-31T08:45', 'dmy', '24h'), '31-12-2026 08:45');

const S = () => useAppStore.getState();
S().newProject();
const firstId = S().addTask({ name: 'Eerste' });
const secondId = S().addTask({ name: 'Tweede' });
const firstBase = S().tasks.find(task => task.id === firstId)!;
const secondBase = S().tasks.find(task => task.id === secondId)!;
const first: Task = {
  ...firstBase,
  description: 'A\tB',
  time: { ...firstBase.time, totalFloat: 2, scheduleStart: '2026-12-31T08:45' },
};
const second: Task = { ...secondBase, description: 'Regel 1\nRegel 2' };
const descriptors = buildTaskColumnRegistry({
  projectId: S().project.id, activityCodeTypes: [], customFieldDefs: [], baselines: [],
});
const context: TaskColumnContext = {
  projectId: S().project.id,
  tasksById: new Map([[first.id, first], [second.id, second]]),
  relationIndex: buildTaskRelationIndex([first, second], []),
  assignmentsByTaskId: new Map(), resourcesById: new Map(), baselinesById: new Map(),
  scheduleStale: true, effectiveHoursPerDay: () => 8,
};
const descriptorMap = new Map(descriptors.map(descriptor => [descriptor.id, descriptor]));
const taskRow = (task: Task, rowKey = task.id): ViewRow => ({
  kind: 'task', rowKey, task, depth: 0, dimmed: false,
});
const groupRow: ViewRow = {
  kind: 'group', rowKey: 'groep', key: 'groep', label: 'Band', count: 2,
  depth: 0, levelIndex: 0, collapsed: false,
};
const columns = [taskColumnId('task.name'), taskColumnId('task.description')];

function environment(
  rows: readonly ViewRow[],
  visibleColumns: readonly TaskColumnId[],
  start: { rowKey: string; columnId: TaskColumnId },
  end = start,
): TaskGridClipboardEnvironment {
  const rowIndex = createTaskGridRowIndex(rows);
  let selection = updateGridSelection(createEmptyGridSelection(), start, rowIndex, visibleColumns, 'replace');
  if (end.rowKey !== start.rowKey || end.columnId !== start.columnId) {
    selection = updateGridSelection(selection, end, rowIndex, visibleColumns, 'extend');
  }
  return {
    selection, rowIndex, columns: visibleColumns, descriptors: descriptorMap,
    context, dateNotation: 'dmy', booleanLabels: { true: 'Oui', false: 'Non' },
  };
}

function liveEnvironment(
  taskId: string,
  visibleColumns: readonly TaskColumnId[],
): TaskGridClipboardEnvironment {
  const state = S();
  const task = state.tasks.find(candidate => candidate.id === taskId)!;
  const liveDescriptors = buildTaskColumnRegistry({
    projectId: state.project.id,
    activityCodeTypes: state.activityCodeTypes,
    customFieldDefs: state.customFieldDefs,
    baselines: state.baselines,
  });
  const assignmentsByTaskId = new Map<string, typeof state.assignments>();
  for (const assignment of state.assignments) {
    const current = assignmentsByTaskId.get(assignment.taskId);
    if (current) current.push(assignment);
    else assignmentsByTaskId.set(assignment.taskId, [assignment]);
  }
  const liveContext: TaskColumnContext = {
    projectId: state.project.id,
    tasksById: new Map(state.tasks.map(candidate => [candidate.id, candidate])),
    relationIndex: buildTaskRelationIndex(state.tasks, state.sequences, state.cpmResult),
    assignmentsByTaskId,
    resourcesById: new Map(state.resources.map(resource => [resource.id, resource])),
    baselinesById: new Map(state.baselines.map(baseline => [baseline.id, baseline])),
    scheduleStale: state.scheduleStale,
    wbsAutoNumber: state.project.wbsAutoNumber === true,
    effectiveHoursPerDay: () => 8,
  };
  const rows = [taskRow(task)];
  const rowIndex = createTaskGridRowIndex(rows);
  const start = { rowKey: task.id, columnId: visibleColumns[0] };
  const end = { rowKey: task.id, columnId: visibleColumns[visibleColumns.length - 1] };
  let selection = updateGridSelection(createEmptyGridSelection(), start, rowIndex, visibleColumns, 'replace');
  if (visibleColumns.length > 1) selection = updateGridSelection(selection, end, rowIndex, visibleColumns, 'extend');
  return {
    selection,
    rowIndex,
    columns: visibleColumns,
    descriptors: new Map(liveDescriptors.map(descriptor => [descriptor.id, descriptor])),
    context: liveContext,
    dateNotation: 'dmy',
    booleanLabels: { true: 'Oui', false: 'Non' },
  };
}

function liveMultiRowEnvironment(
  taskIds: readonly string[],
  visibleColumns: readonly TaskColumnId[],
): TaskGridClipboardEnvironment {
  const state = S();
  const liveDescriptors = buildTaskColumnRegistry({
    projectId: state.project.id,
    activityCodeTypes: state.activityCodeTypes,
    customFieldDefs: state.customFieldDefs,
    baselines: state.baselines,
  });
  const assignmentsByTaskId = new Map<string, typeof state.assignments>();
  for (const assignment of state.assignments) {
    const current = assignmentsByTaskId.get(assignment.taskId);
    if (current) current.push(assignment);
    else assignmentsByTaskId.set(assignment.taskId, [assignment]);
  }
  const liveContext: TaskColumnContext = {
    projectId: state.project.id,
    tasksById: new Map(state.tasks.map(candidate => [candidate.id, candidate])),
    relationIndex: buildTaskRelationIndex(state.tasks, state.sequences, state.cpmResult),
    assignmentsByTaskId,
    resourcesById: new Map(state.resources.map(resource => [resource.id, resource])),
    baselinesById: new Map(state.baselines.map(baseline => [baseline.id, baseline])),
    scheduleStale: state.scheduleStale,
    wbsAutoNumber: state.project.wbsAutoNumber === true,
    effectiveHoursPerDay: task => effHoursPerDay(effectiveCalendarOf(task, state.calendar, state.calendars)),
    taskTypesUnlocked: state.ui.showTaskTypes || state.taskTypesVisible,
  };
  const rows = taskIds.map(taskId => taskRow(state.tasks.find(candidate => candidate.id === taskId)!));
  const rowIndex = createTaskGridRowIndex(rows);
  const start = { rowKey: rows[0].rowKey, columnId: visibleColumns[0] };
  const end = { rowKey: rows[rows.length - 1].rowKey, columnId: visibleColumns[visibleColumns.length - 1] };
  const selection = updateGridSelection(
    updateGridSelection(createEmptyGridSelection(), start, rowIndex, visibleColumns, 'replace'),
    end, rowIndex, visibleColumns, 'extend',
  );
  return {
    selection,
    rowIndex,
    columns: visibleColumns,
    descriptors: new Map(liveDescriptors.map(descriptor => [descriptor.id, descriptor])),
    context: liveContext,
    dateNotation: 'dmy',
    booleanLabels: { true: 'Oui', false: 'Non' },
  };
}

function planAndCommitPaste(
  taskId: string,
  visibleColumns: readonly TaskColumnId[],
  text: string,
): { planned: boolean; committed: boolean } {
  const planned = planTaskGridPaste(text, liveEnvironment(taskId, visibleColumns));
  if (!planned.ok) return { planned: false, committed: false };
  return { planned: true, committed: S().runGridMutation([planned.value]).ok };
}

{
  const env = environment(
    [taskRow(first), groupRow, taskRow(second)], columns,
    { rowKey: first.id, columnId: columns[0] },
    { rowKey: second.id, columnId: columns[1] },
  );
  const copied = copyTaskGridSelection(env);
  eq('Kopie slaat groepskop over en quote tekstinhoud', copied.ok ? copied.value : copied.errors,
    'Eerste\t"A\tB"\r\nTweede\t"Regel 1\nRegel 2"');
}

{
  const range = environment(
    [taskRow(first), taskRow(second)], columns,
    { rowKey: first.id, columnId: columns[0] },
    { rowKey: second.id, columnId: columns[1] },
  );
  const filled = planTaskGridPaste('x', range);
  eq('1x1 vult grotere 2x2-selectie', filled.ok ? filled.value.writes.length : filled.errors, 4);
  const exact = planTaskGridPaste('Naam 1\tOmschrijving 1\r\nNaam 2\tOmschrijving 2', range);
  eq('2x2 plakt exact op 2x2-selectie', exact.ok ? exact.value.writes.length : exact.errors, 4);
  const mismatch = planTaskGridPaste('a\tb\tc\r\nd\te\tf', range);
  eq('2x3 mag niet tilen of afkappen op 2x2-selectie', mismatch.ok, false);

  const fromActive = environment(
    [taskRow(first), taskRow(second)], columns,
    { rowKey: first.id, columnId: columns[0] },
  );
  eq('Grotere bron plakt eenmaal vanaf active als hij past',
    planTaskGridPaste('n1\td1\r\nn2\td2', fromActive).ok, true);
  const atEdge = environment(
    [taskRow(first), taskRow(second)], columns,
    { rowKey: second.id, columnId: columns[1] },
  );
  eq('Grotere bron buiten beschikbare taakcellen weigert volledig',
    planTaskGridPaste('n1\td1\r\nn2\td2', atEdge).ok, false);
}

{
  const duplicateRows = [taskRow(first, 'band-a/eerste'), taskRow(first, 'band-b/eerste')];
  const oneColumn = [taskColumnId('task.description')];
  const env = environment(
    duplicateRows, oneColumn,
    { rowKey: duplicateRows[0].rowKey, columnId: oneColumn[0] },
    { rowKey: duplicateRows[1].rowKey, columnId: oneColumn[0] },
  );
  const equal = planTaskGridPaste('zelfde\r\nzelfde', env);
  eq('Gelijke duplicate-occurrencewrites dedupliceren', equal.ok ? equal.value.writes.length : equal.errors, 1);
  const conflict = planTaskGridPaste('links\r\nrechts', env);
  eq('Tegenstrijdige duplicate-occurrencewrites weigeren alles', conflict.ok, false);
  eq('Conflict noemt eerste doeladres en bronwaarde', conflict.ok ? null : conflict.errors[0], {
    code: 'conflictingDuplicate', messageKey: 'taskGrid.validation.conflictingDuplicate',
    taskId: first.id, rowKey: 'band-b/eerste', columnId: oneColumn[0], value: 'rechts',
  });

  const optionalDate = taskColumnId('task.constraint.date');
  const emptyOptional = planTaskGridPaste('\r\n', environment(
    duplicateRows, [optionalDate],
    { rowKey: duplicateRows[0].rowKey, columnId: optionalDate },
    { rowKey: duplicateRows[1].rowKey, columnId: optionalDate },
  ));
  eq('Gelijke undefined-writes uit lege optionele cellen verdwijnen als gezamenlijke no-op',
    emptyOptional.ok ? emptyOptional.value.writes.length : emptyOptional.errors, 0);
}

{
  const rows = [taskRow(first)];
  const parsedCases: Array<[string, TaskColumnId, string, unknown]> = [
    ['tekst', taskColumnId('task.description'), 'letterlijk', 'letterlijk'],
    ['percentage', taskColumnId('task.time.completion'), '25%', 0.25],
    ['percentage met spatie en komma', taskColumnId('task.time.completion'), '12,5 %', 0.125],
    ['boolean', taskColumnId('task.isMilestone'), 'ja', true],
    ['enum', taskColumnId('task.taskType'), 'installation', 'INSTALLATION'],
    ['datum', taskColumnId('task.constraint.date'), '31-12-2026', '2026-12-31'],
    ['datumtijd', taskColumnId('task.time.scheduleStart'), '30-12-2026 08:45', '2026-12-30T08:45'],
    ['duur', taskColumnId('task.time.scheduleDuration'), '2d 4u', 1200],
    ['leeg', taskColumnId('task.description'), '', ''],
  ];
  for (const [label, columnId, source, expected] of parsedCases) {
    const env = environment(rows, [columnId], { rowKey: first.id, columnId });
    const planned = planTaskGridPaste(source, env);
    eq(`${label} wordt vóór PasteIntent naar interne waarde geparsed`,
      planned.ok && planned.value.writes[0]?.kind === 'cell-edit'
        ? planned.value.writes[0].value
        : planned.ok ? planned.value.writes : planned.errors,
      expected);
  }

  for (const bad of ['5%0', '50%%']) {
    const completion = taskColumnId('task.time.completion');
    const planned = planTaskGridPaste(bad, environment(rows, [completion], { rowKey: first.id, columnId: completion }));
    eq(`percentage '${bad}' wordt geweigerd`, planned.ok, false);
  }

  const localizedBoolean = taskColumnId('task.isMilestone');
  const localizedBooleanEnv = environment(rows, [localizedBoolean], {
    rowKey: first.id, columnId: localizedBoolean,
  });
  eq('Gelokaliseerde boolean wordt in dezelfde taal gekopieerd',
    copyTaskGridSelection(localizedBooleanEnv), { ok: true, value: 'Non' });
  const localizedBooleanPaste = planTaskGridPaste('Oui', localizedBooleanEnv);
  eq('Gelokaliseerde boolean wordt vanuit het klembord teruggeparsed',
    localizedBooleanPaste.ok && localizedBooleanPaste.value.writes[0]?.kind === 'cell-edit'
      ? localizedBooleanPaste.value.writes[0].value
      : localizedBooleanPaste,
    true);

  const predecessors = taskColumnId('relation.predecessors');
  const relationEnv = environment(rows, [predecessors], { rowKey: first.id, columnId: predecessors });
  const relationPaste = planTaskGridPaste('1.2 FS+2d', relationEnv);
  eq('Niet-celplanner blijft als atomische write in PasteIntent behouden',
    relationPaste.ok ? relationPaste.value.writes : relationPaste.errors,
    [{
      kind: 'relation-set', taskId: first.id, direction: 'predecessor', value: [{
        kind: 'internal', wbsCode: '1.2', relType: 'FS', lagText: '+2d',
        source: { index: 0, start: 0, end: 9, text: '1.2 FS+2d' },
      }],
    }]);

  const resources = taskColumnId('assignment.resources');
  const assignmentEnv = environment(rows, [resources], { rowKey: first.id, columnId: resources });
  const assignmentClear = planTaskGridPaste('', assignmentEnv);
  eq('Lege assignment op een al lege taak verdwijnt als no-op vóór PasteIntent',
    assignmentClear.ok ? assignmentClear.value.writes : assignmentClear.errors,
    []);

  const computed = taskColumnId('task.time.totalFloat');
  const computedEnv = environment(rows, [computed], { rowKey: first.id, columnId: computed });
  eq('Verouderde berekende cel kopieert canonieke waarde',
    copyTaskGridSelection(computedEnv), { ok: true, value: '2' });
  const calculatedPaste = planTaskGridPaste('3', computedEnv);
  eq('Berekende cel weigert paste', calculatedPaste.ok, false);
  eq('Read-onlyfout bevat exact doeladres en bronwaarde', calculatedPaste.ok ? null : calculatedPaste.errors[0], {
    code: 'readOnly', messageKey: 'taskGrid.validation.readOnly', taskId: first.id,
    rowKey: first.id, columnId: computed, value: '3',
  });
}

{
  const mixed = environment(
    [taskRow(first)], columns,
    { rowKey: first.id, columnId: columns[0] },
    { rowKey: first.id, columnId: columns[1] },
  );
  eq('Niet-leegbare naam blokkeert clear van hele gemengde selectie', planTaskGridClear(mixed).ok, false);
  const descriptions = environment(
    [taskRow(first), taskRow(second)], [columns[1]],
    { rowKey: first.id, columnId: columns[1] },
    { rowKey: second.id, columnId: columns[1] },
  );
  const cleared = planTaskGridClear(descriptions);
  ok('Clear van schrijfbare beschrijvingen plant één PasteIntent', cleared.ok);
  eq('Clear plant twee lege waarden', cleared.ok
    ? cleared.value.writes.map(write => write.kind === 'cell-edit' ? write.value : write)
    : cleared.errors, ['', '']);
}

{
  S().newProject();
  const ordinaryNoop = S().addTask({ name: 'Ongewijzigd doel' });
  S().setWbsAutoNumber(true);
  const noopCases = [
    {
      label: 'auto-WBS en naam',
      columns: [taskColumnId('task.wbsCode'), taskColumnId('task.name')],
    },
    {
      label: 'mijlpaalmetadata zonder mijlpaalkolom',
      columns: [taskColumnId('task.milestoneKind'), taskColumnId('task.mandatory')],
    },
    {
      label: 'harde pin zonder constrainttypekolom',
      columns: [taskColumnId('task.constraint.hard')],
    },
  ];
  for (const noopCase of noopCases) {
    const env = liveEnvironment(ordinaryNoop, noopCase.columns);
    const copied = copyTaskGridSelection(env);
    const planned = copied.ok ? planTaskGridPaste(copied.value, env) : copied;
    eq(`${noopCase.label}: ongewijzigde conditionele cellen plannen nul writes`,
      planned.ok ? planned.value.writes.length : planned.errors, 0);
    const beforeHistory = S().historyEvents.length;
    const committed = planned.ok ? S().runGridMutation([planned.value]) : planned;
    eq(`${noopCase.label}: no-op paste commit zonder fout`, committed.ok, true);
    eq(`${noopCase.label}: no-op paste maakt geen historyevent`,
      S().historyEvents.length, beforeHistory);
  }

  const changedMetadata = planTaskGridPaste(
    'START',
    liveEnvironment(ordinaryNoop, [taskColumnId('task.milestoneKind')]),
  );
  const changedMetadataCommit = changedMetadata.ok
    ? S().runGridMutation([changedMetadata.value])
    : changedMetadata;
  eq('Mijlpaalmetadata mag zichzelf zonder controller niet schrijfbaar maken',
    changedMetadataCommit.ok, false);
  eq('Zelf-openende mijlpaalmetadata blijft readOnly',
    changedMetadataCommit.ok ? null : changedMetadataCommit.errors[0]?.code, 'readOnly');

  S().newProject();
  const milestoneTask = S().addTask({ name: 'Wordt mijlpaal' });
  const milestoneColumns = [
    taskColumnId('task.isMilestone'),
    taskColumnId('task.milestoneKind'),
    taskColumnId('task.mandatory'),
  ];
  eq('Gewone taak → mijlpaal plant en commit via de echte clipboardketen',
    planAndCommitPaste(milestoneTask, milestoneColumns, 'Oui\tSTART\tOui'),
    { planned: true, committed: true });
  eq('Clipboardketen levert de gezamenlijke mijlpaaleindtoestand', (() => {
    const task = S().tasks.find(candidate => candidate.id === milestoneTask)!;
    return [task.isMilestone, task.milestoneKind, task.mandatory, task.time.scheduleDuration];
  })(), [true, 'START', true, 0]);

  for (const reverse of [false, true]) {
    S().newProject();
    const taskId = S().addTask({ name: `Volledige mijlpaalrij ${reverse}` });
    const columns = reverse ? [
      taskColumnId('task.mandatory'),
      taskColumnId('task.milestoneKind'),
      taskColumnId('task.isMilestone'),
      taskColumnId('assignment.resources'),
      taskColumnId('task.isHammock'),
      taskColumnId('task.time.scheduleDuration'),
    ] : [
      taskColumnId('task.time.scheduleDuration'),
      taskColumnId('task.isHammock'),
      taskColumnId('assignment.resources'),
      taskColumnId('task.isMilestone'),
      taskColumnId('task.milestoneKind'),
      taskColumnId('task.mandatory'),
    ];
    const text = reverse
      ? 'Oui\tSTART\tOui\t\tNon\t0d'
      : '0d\tNon\t\tOui\tSTART\tOui';
    eq(`Volledige mijlpaalrij met duur, hammock en lege assignments ${reverse}`,
      planAndCommitPaste(taskId, columns, text), { planned: true, committed: true });
    const task = S().tasks.find(candidate => candidate.id === taskId)!;
    eq(`Volledige mijlpaalrij eindtoestand ${reverse}`,
      [task.isMilestone, task.milestoneKind, task.mandatory, task.isHammock ?? false,
        task.time.scheduleDuration, S().assignments.filter(item => item.taskId === taskId).length],
      [true, 'START', true, false, 0, 0]);
  }

  for (const reverse of [false, true]) {
    S().newProject();
    const taskId = S().addTask({ name: `Constraint ${reverse}` });
    const columns = reverse
      ? [taskColumnId('task.constraint.hard'), taskColumnId('task.constraint.type')]
      : [taskColumnId('task.constraint.type'), taskColumnId('task.constraint.hard')];
    const text = reverse ? 'Oui\tMSO' : 'MSO\tOui';
    eq(`Constrainttype + hard commit onafhankelijk van kolomvolgorde ${reverse}`,
      planAndCommitPaste(taskId, columns, text), { planned: true, committed: true });
    eq(`Constrainttype + hard gezamenlijke eindtoestand ${reverse}`,
      S().tasks.find(candidate => candidate.id === taskId)?.constraint,
      { type: 'MSO', date: S().tasks.find(candidate => candidate.id === taskId)?.time.scheduleStart, hard: true });
  }

  const constraintOrders = [
    ['type', 'date', 'hard'], ['type', 'hard', 'date'],
    ['date', 'type', 'hard'], ['date', 'hard', 'type'],
    ['hard', 'type', 'date'], ['hard', 'date', 'type'],
  ] as const;
  for (const [index, order] of constraintOrders.entries()) {
    S().newProject();
    const taskId = S().addTask({ name: `Volledige constraint ${index}` });
    const values = { type: 'MSO', date: '27-08-2026', hard: 'Oui' };
    const ids = {
      type: taskColumnId('task.constraint.type'),
      date: taskColumnId('task.constraint.date'),
      hard: taskColumnId('task.constraint.hard'),
    };
    eq(`Constraint type/datum/hard permutatie ${index} commit`,
      planAndCommitPaste(taskId, order.map(key => ids[key]), order.map(key => values[key]).join('\t')),
      { planned: true, committed: true });
    eq(`Constraint type/datum/hard permutatie ${index} eindtoestand`,
      S().tasks.find(candidate => candidate.id === taskId)?.constraint,
      { type: 'MSO', date: '2026-08-27T07:00', hard: true });
  }

  for (const reverse of [false, true]) {
    S().newProject();
    const taskId = S().addTask({ name: `Mijlpaal naar hammockveld ${reverse}`, isMilestone: true });
    const columns = reverse
      ? [taskColumnId('task.isHammock'), taskColumnId('task.isMilestone')]
      : [taskColumnId('task.isMilestone'), taskColumnId('task.isHammock')];
    eq(`Mijlpaal uit + hammock uit commit onafhankelijk van kolomvolgorde ${reverse}`,
      planAndCommitPaste(taskId, columns, 'Non\tNon'), { planned: true, committed: true });
    const task = S().tasks.find(candidate => candidate.id === taskId)!;
    eq(`Mijlpaal/hammock eindtoestand ${reverse}`,
      [task.isMilestone, task.isHammock ?? false], [false, false]);
  }

  for (const reverse of [false, true]) {
    S().newProject();
    const taskId = S().addTask({ name: `Hangmat uit met duur ${reverse}`, isHammock: true });
    const columns = reverse
      ? [taskColumnId('task.time.scheduleDuration'), taskColumnId('task.isHammock')]
      : [taskColumnId('task.isHammock'), taskColumnId('task.time.scheduleDuration')];
    const text = reverse ? '5d\tNon' : 'Non\t5d';
    eq(`Hangmat uit + duur commit onafhankelijk van kolomvolgorde ${reverse}`,
      planAndCommitPaste(taskId, columns, text), { planned: true, committed: true });
    const task = S().tasks.find(candidate => candidate.id === taskId)!;
    eq(`Hangmat uit + duur eindtoestand ${reverse}`,
      [task.isHammock ?? false, task.time.scheduleDuration], [false, 5]);
  }

  for (const reverse of [false, true]) {
    S().newProject();
    const resourceId = S().addResource({
      name: `Hangmatploeg ${reverse}`, type: 'LABOR', description: '', maxUnits: 4,
    });
    const taskId = S().addTask({ name: `Hangmat aan zonder resources ${reverse}` });
    S().assignResource(taskId, resourceId, 1);
    const columns = reverse
      ? [taskColumnId('task.isHammock'), taskColumnId('assignment.resources')]
      : [taskColumnId('assignment.resources'), taskColumnId('task.isHammock')];
    const text = reverse ? 'Oui\t' : '\tOui';
    eq(`Resources leeg + hangmat aan commit onafhankelijk van kolomvolgorde ${reverse}`,
      planAndCommitPaste(taskId, columns, text), { planned: true, committed: true });
    const task = S().tasks.find(candidate => candidate.id === taskId)!;
    eq(`Resources leeg + hangmat aan eindtoestand ${reverse}`,
      [task.isHammock ?? false, S().assignments.filter(item => item.taskId === taskId).length],
      [true, 0]);
  }

  S().newProject();
  const resourceId = S().addResource({ name: 'Ploeg', type: 'LABOR', description: '', maxUnits: 4 });
  const sourceTaskId = S().addTask({ name: 'Bron met assignment' });
  const emptyTargetId = S().addTask({ name: 'Leeg doel' });
  S().assignResource(sourceTaskId, resourceId, 2, 'BELL');
  const assignmentColumns = [
    taskColumnId('assignment.resources'),
    taskColumnId('assignment.unitsPerDay'),
    taskColumnId('assignment.curve'),
  ];
  const copiedAssignments = copyTaskGridSelection(liveEnvironment(sourceTaskId, assignmentColumns));
  const assignmentPaste = copiedAssignments.ok
    ? planAndCommitPaste(emptyTargetId, assignmentColumns, copiedAssignments.value)
    : { planned: false, committed: false };
  eq('Resources + units + curve plakken naar lege taak doorloopt de echte keten',
    assignmentPaste, { planned: true, committed: true });
  eq('Assignment-eindtoestand bewaart resource, tempo en curve',
    S().assignments.filter(assignment => assignment.taskId === emptyTargetId)
      .map(assignment => [assignment.resourceId, assignment.unitsPerDay, assignment.curve]),
    [[resourceId, 2, 'BELL']]);

  const existingTargetId = S().addTask({ name: 'Bestaand doel' });
  S().assignResource(existingTargetId, resourceId, 0.5);
  const existingPaste = copiedAssignments.ok
    ? planAndCommitPaste(existingTargetId, assignmentColumns, copiedAssignments.value)
    : { planned: false, committed: false };
  eq('Resources + units + curve vervangen een bestaande assignment als één eindtoestand',
    existingPaste, { planned: true, committed: true });
  eq('Bestaande assignment krijgt bronwaarden zonder bron-id over te nemen',
    S().assignments.filter(assignment => assignment.taskId === existingTargetId)
      .map(assignment => [assignment.resourceId, assignment.unitsPerDay, assignment.curve]),
    [[resourceId, 2, 'BELL']]);

  for (const column of [taskColumnId('assignment.unitsPerDay'), taskColumnId('assignment.curve')]) {
    const emptyId = S().addTask({ name: `Leeg doel voor ${column}` });
    const copied = copyTaskGridSelection(liveEnvironment(sourceTaskId, [column]));
    const before = JSON.stringify({
      task: S().tasks.find(task => task.id === emptyId),
      assignments: S().assignments,
      history: S().historyEvents,
    });
    const planned = copied.ok ? planTaskGridPaste(copied.value, liveEnvironment(emptyId, [column])) : copied;
    const committed = planned.ok ? S().runGridMutation([planned.value]) : planned;
    eq(`${column} alleen naar lege taak wordt geweigerd`, committed.ok, false);
    eq(`${column} alleen rolt taak, assignments en history byte-identiek terug`, JSON.stringify({
      task: S().tasks.find(task => task.id === emptyId),
      assignments: S().assignments,
      history: S().historyEvents,
    }), before);
  }

  const assignmentOrders = [
    assignmentColumns,
    [assignmentColumns[0], assignmentColumns[2], assignmentColumns[1]],
    [assignmentColumns[1], assignmentColumns[0], assignmentColumns[2]],
    [assignmentColumns[1], assignmentColumns[2], assignmentColumns[0]],
    [assignmentColumns[2], assignmentColumns[0], assignmentColumns[1]],
    [assignmentColumns[2], assignmentColumns[1], assignmentColumns[0]],
  ];
  for (const [index, order] of assignmentOrders.entries()) {
    const targetId = S().addTask({ name: `Assignmentvolgorde ${index}` });
    const copied = copyTaskGridSelection(liveEnvironment(sourceTaskId, order));
    const result = copied.ok
      ? planAndCommitPaste(targetId, order, copied.value)
      : { planned: false, committed: false };
    eq(`Assignmentkolomvolgorde ${index} commit`, result, { planned: true, committed: true });
    eq(`Assignmentkolomvolgorde ${index} eindtoestand`,
      S().assignments.filter(assignment => assignment.taskId === targetId)
        .map(assignment => [assignment.resourceId, assignment.unitsPerDay, assignment.curve]),
      [[resourceId, 2, 'BELL']]);
  }

  const conflictingTarget = S().addTask({ name: 'Atomair conflict' });
  const beforeConflict = JSON.stringify({
    task: S().tasks.find(candidate => candidate.id === conflictingTarget),
    assignments: S().assignments,
  });
  const assignmentCell = copiedAssignments.ok ? copiedAssignments.value.split('\t')[0] : '';
  const conflictColumns = [taskColumnId('task.isMilestone'), taskColumnId('assignment.resources')];
  const conflict = planTaskGridPaste(`Oui\t${assignmentCell}`, liveEnvironment(conflictingTarget, conflictColumns));
  const committedConflict = conflict.ok ? S().runGridMutation([conflict.value]) : null;
  eq('Tegenstrijdige mijlpaal + assignment wordt door de transactielaag geweigerd',
    committedConflict?.ok, false);
  eq('Tegenstrijdige samengestelde paste rolt taak en assignments volledig terug',
    JSON.stringify({
      task: S().tasks.find(candidate => candidate.id === conflictingTarget),
      assignments: S().assignments,
    }), beforeConflict);
}

{
  S().newProject();
  const descColumn = [taskColumnId('task.description')];

  {
    const ids = [0, 1, 2, 3].map(index => S().addTask({ name: `Rijherhaling ${index}` }));
    const env = liveMultiRowEnvironment(ids, descColumn);
    const planned = planTaskGridPaste('A\r\nB', env);
    eq('2×1-bron plant 4 writes op een 4×1-selectie (tegelherhaling)',
      planned.ok ? planned.value.writes.length : planned.errors, 4);
    const committed = planned.ok ? S().runGridMutation([planned.value]) : planned;
    eq('Rijherhaling committeert', committed.ok, true);
    eq('Rijherhaling herhaalt de bron A,B,A,B over de vier rijen',
      ids.map(id => S().tasks.find(task => task.id === id)?.description), ['A', 'B', 'A', 'B']);
  }

  {
    const ids = [0, 1].map(index => S().addTask({ name: `Blokherhaling ${index}` }));
    const blockColumns = [
      taskColumnId('task.name'), taskColumnId('task.notes'),
      taskColumnId('task.description'), taskColumnId('task.color'),
    ];
    const env = liveMultiRowEnvironment(ids, blockColumns);
    const planned = planTaskGridPaste('N1\tD1\r\nN2\tD2', env);
    eq('2×2-bron plant 8 writes op een 2×4-selectie (blok tegelt horizontaal)',
      planned.ok ? planned.value.writes.length : planned.errors, 8);
    const committed = planned.ok ? S().runGridMutation([planned.value]) : planned;
    eq('Blokherhaling committeert', committed.ok, true);
    const first = S().tasks.find(task => task.id === ids[0]);
    const second = S().tasks.find(task => task.id === ids[1]);
    eq('Blok herhaalt zijn bronkolommen in het tweede tegelpaar',
      [first?.name, first?.notes?.[0]?.text, first?.description, first?.color],
      ['N1', 'D1', 'N1', 'D1']);
    eq('Blokherhaling geldt ook voor de tweede rij',
      [second?.name, second?.notes?.[0]?.text, second?.description, second?.color],
      ['N2', 'D2', 'N2', 'D2']);
  }

  {
    const ids = [0, 1, 2].map(index => S().addTask({ name: `Nietpassend ${index}` }));
    const env = liveMultiRowEnvironment(ids, descColumn);
    const planned = planTaskGridPaste('A\r\nB', env);
    eq('2×1-bron op een 3×1-selectie (geen geheel veelvoud) wordt geweigerd', planned.ok, false);
    eq('Geen van de drie taken is aangeraakt door de geweigerde plak (blijft de verse lege waarde)',
      ids.map(id => S().tasks.find(task => task.id === id)?.description), ['', '', '']);
  }

  {
    useAppStore.setState(state => { state.ui.notifications = []; });
    S().setWbsAutoNumber(true);
    const ids = [0, 1].map(index => S().addTask({ name: `AutoWBS ${index}` }));
    const wbsBefore = ids.map(id => S().tasks.find(task => task.id === id)?.wbsCode);
    const wbsColumns = [taskColumnId('task.wbsCode'), taskColumnId('task.description')];
    const env = liveMultiRowEnvironment(ids, wbsColumns);
    const planned = planTaskGridPaste('999\tKlaar 1\r\n999\tKlaar 2', env, { skipReadOnlyCells: true });
    eq('Auto-WBS-plak plant nog steeds beide beschrijvingswrites', planned.ok, true);
    const committed = planned.ok ? S().runGridMutation([planned.value]) : planned;
    eq('Auto-WBS-plak committeert (geen volledige weigering meer)', committed.ok, true);
    eq('De WBS-code zelf blijft onaangeraakt (auto-nummering, niet de geplakte "999")',
      ids.map(id => S().tasks.find(task => task.id === id)?.wbsCode), wbsBefore);
    eq('De niet-read-only kolom (omschrijving) gaat wél door',
      ids.map(id => S().tasks.find(task => task.id === id)?.description), ['Klaar 1', 'Klaar 2']);
    eq('Precies één geaggregeerde melding over overgeslagen cellen',
      S().ui.notifications.filter(n => n.messageKey === 'notifications.pasteSkippedReadOnly').length, 1);
    eq('De melding telt beide overgeslagen WBS-cellen samen',
      S().ui.notifications.find(n => n.messageKey === 'notifications.pasteSkippedReadOnly')?.params?.count, 2);
    const skippedNote = S().ui.notifications.find(n => n.messageKey === 'notifications.pasteSkippedReadOnly');
    eq('Deels gelukte plak: de melding is een rode weigering', [skippedNote?.severity, skippedNote?.refusal], ['error', true]);
    eq('De melding noemt de taken als "niet toegepast bij" (een andere cel is wél geschreven)', skippedNote?.detailLines,
      [{ messageKey: 'notifications.notAppliedTaskNames', params: { names: 'AutoWBS 0, AutoWBS 1' } }]);

    useAppStore.setState(state => { state.ui.notifications = []; });
    const wbsOnly = liveMultiRowEnvironment(ids, [taskColumnId('task.wbsCode')]);
    const plannedWbs = planTaskGridPaste('999\r\n999', wbsOnly, { skipReadOnlyCells: true });
    if (plannedWbs.ok) S().runGridMutation([plannedWbs.value]);
    const untouchedNote = S().ui.notifications.find(n => n.messageKey === 'notifications.pasteSkippedReadOnly');
    eq('Niets geschreven: rode weigering', [untouchedNote?.severity, untouchedNote?.refusal], ['error', true]);
    eq('Niets geschreven: de melding noemt de taken als "niet aangepast"', untouchedNote?.detailLines,
      [{ messageKey: 'notifications.refusedTaskNames', params: { names: 'AutoWBS 0, AutoWBS 1' } }]);
  }

  {
    useAppStore.setState(state => { state.ui.notifications = []; });
    const targetId = S().addTask({ name: 'Mijlpaalmetadata voor' });
    const metadataColumns = [
      taskColumnId('task.name'), taskColumnId('task.milestoneKind'), taskColumnId('task.mandatory'),
    ];
    const env = liveMultiRowEnvironment([targetId], metadataColumns);
    const planned = planTaskGridPaste('Mijlpaalmetadata na\tStart\tOui', env, { skipReadOnlyCells: true });
    eq('Mijlpaalmetadata-plak plant zonder isMilestone in dezelfde paste', planned.ok, true);
    const committed = planned.ok ? S().runGridMutation([planned.value]) : planned;
    eq('Mijlpaalmetadata-plak committeert (naam gaat door, metadata wordt overgeslagen)', committed.ok, true);
    const after = S().tasks.find(task => task.id === targetId);
    eq('De naam is bijgewerkt', after?.name, 'Mijlpaalmetadata na');
    eq('milestoneKind/mandatory blijven ongemoeid: de taak is nog geen mijlpaal',
      [after?.isMilestone, after?.milestoneKind, after?.mandatory], [false, null, null]);
    eq('De melding telt beide overgeslagen mijlpaalmetadatacellen samen',
      S().ui.notifications.find(n => n.messageKey === 'notifications.pasteSkippedReadOnly')?.params?.count, 2);
    eq('Conditioneel overgeslagen cellen: de naam is wél geschreven ⇒ "niet toegepast bij"',
      S().ui.notifications.find(n => n.messageKey === 'notifications.pasteSkippedReadOnly')?.detailLines,
      [{ messageKey: 'notifications.notAppliedTaskNames', params: { names: 'Mijlpaalmetadata na' } }]);
  }

  {
    S().setWbsAutoNumber(true);
    const targetId = S().addTask({ name: 'Clear blijft hard' });
    const before = S().tasks.find(task => task.id === targetId);
    const clearColumns = [taskColumnId('task.wbsCode'), taskColumnId('task.description')];
    const env = liveMultiRowEnvironment([targetId], clearColumns);
    const cleared = planTaskGridClear(env);
    eq('Delete via planTaskGridClear weigert nog steeds volledig op een read-only WBS-cel',
      cleared.ok ? S().runGridMutation([cleared.value]).ok : cleared.ok, false);
    eq('Clear-weigering raakt de taak niet', S().tasks.find(task => task.id === targetId), before);
  }
}

{
  S().newProject();
  const fastCalendarId = S().addCalendar({ ...createDefaultCalendar(), name: 'Kalender4u', hoursPerDay: 4 });
  const taskId = S().addTask({ name: 'Kalender + duur' });
  S().updateTask(taskId, { time: { ...S().tasks.find(t => t.id === taskId)!.time, scheduleDuration: 5 } });

  const columns = [taskColumnId('task.calendarId'), taskColumnId('task.time.scheduleDuration')];
  const env = liveMultiRowEnvironment([taskId], columns);
  const planned = planTaskGridPaste(`${fastCalendarId}\t5d`, env);
  eq('Kalender+duur-plak laat de transactie de duur na de kalenderwissel beoordelen',
    planned.ok ? planned.value.writes.map(write => write.kind === 'cell-edit' ? String(write.columnId) : write) : planned.errors,
    ['task.calendarId', 'task.time.scheduleDuration']);
  const committed = planned.ok ? S().runGridMutation([planned.value]) : planned;
  eq('Kalender+duur-plak committeert', committed.ok, true);
  const after = S().tasks.find(task => task.id === taskId);
  eq('De kalender is gewijzigd', after?.calendarId, fastCalendarId);
  eq('De duur blijft letterlijk 5 (tekstgetrouw, kalenderrelatief) — niet stil herrekend naar 10',
    after?.time.scheduleDuration, 5);
}

{
  const calendar = taskColumnId('task.calendarId');
  const duration = taskColumnId('task.time.scheduleDuration');
  const paste = (taskId: string, columns: readonly TaskColumnId[], text: string) => {
    const planned = planTaskGridPaste(text, liveMultiRowEnvironment([taskId], columns), { skipReadOnlyCells: true });
    return planned.ok ? S().runGridMutation([planned.value]) : planned;
  };
  for (const resetCalendar of [false, true]) {
    S().newProject();
    const shortCalendar = S().addCalendar({
      ...createDefaultCalendar(), name: 'Vier uur', hoursPerDay: 4, workStartHour: 8, workEndHour: 12,
    });
    const makeTask = () => {
      const id = S().addTask({ name: 'Kalenderwissel' });
      if (resetCalendar) S().updateTask(id, { calendarId: shortCalendar });
      return id;
    };
    const target = resetCalendar ? '' : shortCalendar;
    const sequential = makeTask();
    eq('Losse kalenderplak slaagt', paste(sequential, [calendar], target).ok, true);
    eq('Losse duurplak slaagt', paste(sequential, [duration], '2d 4u').ok, true);
    const read = (id: string) => {
      const task = S().tasks.find(candidate => candidate.id === id)!;
      return [task.calendarId, task.time.scheduleDuration];
    };
    eq('Losse plak gebruikt het aantal uren per dag van de nieuwe kalender',
      read(sequential), [target || undefined, resetCalendar ? 2.5 : 3]);
    for (const durationFirst of [false, true]) {
      const combined = makeTask();
      const before = read(combined);
      S().runCPM();
      const history = S().historyEvents.length;
      const columns = durationFirst ? [duration, calendar] : [calendar, duration];
      const text = durationFirst ? `2d 4u\t${target}` : `${target}\t2d 4u`;
      eq('Kalender en gemengde duur samen plakken lukt', paste(combined, columns, text).ok, true);
      eq('Gemengde duur volgt de nieuwe kalender, ongeacht kolomvolgorde', read(combined), read(sequential));
      eq('Kalender en duur delen één geschiedenisstap en maken de berekening verouderd',
        [S().historyEvents.length - history, S().scheduleStale], [1, true]);
      S().undo();
      eq('Eén keer ongedaan maken herstelt kalender en duur', read(combined), before);
    }
  }
}

{
  S().newProject();
  S().setUI({ showTaskTypes: true });
  const taskId = S().addTask({ name: 'Oud' });
  const crew = S().addResource({ name: 'Ploeg', type: 'LABOR', description: '', maxUnits: 1 });
  S().assignResource(taskId, crew, 1);
  const task = () => S().tasks.find(candidate => candidate.id === taskId)!;
  S().updateTask(taskId, { time: { ...task().time, durationType: 'ELAPSEDTIME' } });
  S().runCPM();
  useAppStore.setState(state => { state.ui.notifications = []; });
  const history = S().historyEvents.length;
  const assignment = () => S().assignments.find(candidate => candidate.taskId === taskId)!;
  const before = assignment().remainingWorkMinutes;
  const work = taskColumnId('assignment.remainingWork');
  const columns = [taskColumnId('task.name'), work];
  const env = liveMultiRowEnvironment([taskId], columns);
  const strict = planTaskGridPaste('Strikt\tPloeg: 10', env);
  const refused = strict.ok ? S().runGridMutation([strict.value]) : strict;
  eq('Zonder overslaan weigert de rastertransactie restwerk in kalendertijd',
    refused.ok ? undefined : refused.errors.map(error => error.code), ['readOnly']);
  eq('Bij de weigering blijft ook de naam staan', task().name, 'Oud');
  const planned = planTaskGridPaste('Nieuw\tPloeg: 10', env, { skipReadOnlyCells: true });
  eq('De gewone plakactie slaagt', planned.ok && S().runGridMutation([planned.value]).ok, true);
  eq('Naam is toegepast en restwerk is ongemoeid', [task().name, assignment().remainingWorkMinutes], ['Nieuw', before]);
  const notices = S().ui.notifications.filter(notice => notice.messageKey === 'notifications.pasteSkippedReadOnly');
  eq('Eén rode weigering noemt de taak en de ene overgeslagen cel',
    notices.map(({ severity, refusal, params, detailLines }) => ({ severity, refusal, params, detailLines })),
    [{ severity: 'error', refusal: true, params: { count: 1 },
      detailLines: [{ messageKey: 'notifications.notAppliedTaskNames', params: { names: 'Nieuw' } }] }]);
  eq('De geaccepteerde naam krijgt één geschiedenisstap', S().historyEvents.length - history, 1);
  S().undo();
  eq('Undo herstelt de naam en behoudt restwerk', [task().name, assignment().remainingWorkMinutes], ['Oud', before]);

  useAppStore.setState(state => { state.ui.notifications = []; });
  const durationType = taskColumnId('task.time.durationType');
  const reopened = planTaskGridPaste('Ploeg: 10\tWORKTIME', liveMultiRowEnvironment([taskId], [work, durationType]),
    { skipReadOnlyCells: true });
  eq('Restwerk plakken slaagt als dezelfde rij overgaat op werktijd',
    reopened.ok && S().runGridMutation([reopened.value]).ok, true);
  eq('De taak in werktijd krijgt het geplakte restwerk', [task().time.durationType, assignment().remainingWorkMinutes],
    ['WORKTIME', 600]);
  eq('Schrijfbaar restwerk geeft geen weigering',
    S().ui.notifications.some(notice => notice.messageKey === 'notifications.pasteSkippedReadOnly'), false);
}

{
  const calendar = taskColumnId('task.calendarId');
  const duration = taskColumnId('task.time.scheduleDuration');
  S().newProject();
  S().setProject({ schedulingProfile: builtInProfile('msproject') });
  const short = S().addCalendar({ ...createDefaultCalendar(), name: 'Vier uur vast dagprofiel', hoursPerDay: 4,
    workStartHour: 8, workEndHour: 12 });
  const full = S().addCalendar({ ...createDefaultCalendar(), name: 'Andere achtuurskalender' });
  const makeTask = () => {
    const id = S().addTask({ name: 'Vijf dagen' });
    const task = S().tasks.find(t => t.id === id)!;
    S().updateTask(id, { time: { ...task.time, durationUnit: 'days', durationMinutes: undefined, scheduleDuration: 5 } });
    return id;
  };
  const profileEnvironment = (id: string, columns: readonly TaskColumnId[]) => {
    const env = liveMultiRowEnvironment([id], columns);
    env.context.workdayDurationMeasure = effectiveSchedulingOptions(S().project).workdayDurationMeasure;
    return env;
  };
  const paste = (id: string, columns: readonly TaskColumnId[], text: string) => {
    const planned = planTaskGridPaste(text, profileEnvironment(id, columns), { skipReadOnlyCells: true });
    return planned.ok ? S().runGridMutation([planned.value]).ok : false;
  };
  const durationOf = (id: string) => {
    const task = S().tasks.find(t => t.id === id)!;
    return [
      task.calendarId, task.time.scheduleDuration,
      task.time.durationMinutes ?? task.time.scheduleDuration * effHoursPerDay(effectiveCalendarOf(task, S().calendar, S().calendars)) * 60,
    ];
  };
  const separate = makeTask();
  eq('Vast dagprofiel: losse kalender en 10d plakken lukt',
    [paste(separate, [calendar], short), paste(separate, [duration], '10d')], [true, true]);
  eq('Vast dagprofiel: 10 dagen op 4 uur telt 2400 minuten', durationOf(separate), [short, 10, 2400]);
  for (const durationFirst of [true, false]) {
    const combined = makeTask();
    const before = durationOf(combined);
    const history = S().historyEvents.length;
    const cols = durationFirst ? [duration, calendar] : [calendar, duration];
    const text = durationFirst ? ['10d', short].join('\t') : [short, '10d'].join('\t');
    eq('Vast dagprofiel: kalender en duur samen plakken lukt', paste(combined, cols, text), true);
    eq('Vast dagprofiel: gelijke minuten vóór kalenderwissel wissen de duurwrite niet', durationOf(combined), durationOf(separate));
    eq('Vast dagprofiel: kalender en duur krijgen één historiestap', S().historyEvents.length - history, 1);
    S().undo();
    eq('Vast dagprofiel: ongedaan maken herstelt kalender en duur', durationOf(combined), before);
  }

  const durationType = taskColumnId('task.time.durationType');
  for (const durationFirst of [true, false]) {
    const elapsed = makeTask();
    const columns = durationFirst ? [duration, calendar, durationType] : [calendar, durationType, duration];
    const text = durationFirst ? ['20h', short, 'ELAPSEDTIME'] : [short, 'ELAPSEDTIME', '20h'];
    eq('Kalender, kalendertijd en duur plakken slaagt: ' + durationFirst, paste(elapsed, columns, text.join('\t')), true);
    const target = S().tasks.find(t => t.id === elapsed)!;
    eq('De geplakte duur blijft twintig klokuren: ' + durationFirst,
      [target.calendarId, target.time.durationType, target.time.durationUnit, target.time.durationMinutes],
      [short, 'ELAPSEDTIME', 'hours', 1200]);
  }

  const durationUnitOf = (id: string) => S().tasks.find(t => t.id === id)!.time.durationUnit;
  const original = makeTask();
  const copied = copyTaskGridSelection(profileEnvironment(original, [duration]));
  eq('Vast dagprofiel: vijf dagen kopieert als 40 uur', copied.ok && copied.value, '40h');
  if (copied.ok) {
    eq('Vast dagprofiel: losse kalender en gekopieerde duur plakken lukt',
      [paste(original, [calendar], full), paste(original, [duration], copied.value)], [true, true]);
    eq('Vast dagprofiel: losse plak behoudt de dagen', [durationUnitOf(original), durationOf(original)],
      ['days', [full, 5, 2400]]);
    for (const durationFirst of [true, false]) {
      const combined = makeTask();
      const columns = durationFirst ? [duration, calendar] : [calendar, duration];
      const text = durationFirst ? [copied.value, full] : [full, copied.value];
      eq('Vast dagprofiel: kalender en ongewijzigde gekopieerde duur plakken lukt',
        paste(combined, columns, text.join('\t')), true);
      eq('Vast dagprofiel: gezamenlijke plak houdt dezelfde duur en eenheid als losse plak',
        [durationUnitOf(combined), durationOf(combined)], [durationUnitOf(original), durationOf(original)]);
    }
  }
  for (const skipReadOnlyCells of [false, true]) {
    const summary = makeTask();
    S().addTask({ name: 'Onderdeel', parentId: summary });
    const copiedSummary = copyTaskGridSelection(profileEnvironment(summary, [duration]));
    if (!copiedSummary.ok) throw new Error('Samenvattingsduur kopiëren mislukt');
    useAppStore.setState(state => { state.ui.notifications = []; });
    const planned = planTaskGridPaste([short, copiedSummary.value].join('	'),
      profileEnvironment(summary, [calendar, duration]), { skipReadOnlyCells });
    const result = planned.ok ? S().runGridMutation([planned.value]) : planned;
    eq('Ongewijzigde samenvattingsduur laat de kalenderwissel toe',
      [result.ok, durationOf(summary)[0]], [true, short]);
    eq('Ongewijzigde samenvattingsduur geeft geen weigering',
      S().ui.notifications.filter(notice => notice.messageKey === 'notifications.pasteSkippedReadOnly').length, 0);
  }

  const milestone = S().addTask({ name: 'Mijlpaal', isMilestone: true });
  const copiedMilestone = copyTaskGridSelection(profileEnvironment(milestone, [duration]));
  eq('Mijlpaalduur kan worden gekopieerd', copiedMilestone.ok, true);
  if (copiedMilestone.ok) {
    for (const skipReadOnlyCells of [false, true]) {
      useAppStore.setState(state => { state.ui.notifications = []; });
      const target = skipReadOnlyCells ? full : short;
      const planned = planTaskGridPaste([target, copiedMilestone.value].join('\t'),
        profileEnvironment(milestone, [calendar, duration]), { skipReadOnlyCells });
      const result = planned.ok ? S().runGridMutation([planned.value]) : planned;
      eq('Ongewijzigde mijlpaalduur belemmert de kalenderwissel niet',
        [result.ok, durationOf(milestone)], [true, [target, 0, 0]]);
      eq('Ongewijzigde mijlpaalduur geeft geen melding',
        S().ui.notifications.filter(notice => notice.messageKey === 'notifications.pasteSkippedReadOnly').length, 0);
    }
  }
}

{
  const name = taskColumnId('task.name');
  const work = taskColumnId('assignment.remainingWork');
  const durationType = taskColumnId('task.time.durationType');
  const resources = taskColumnId('assignment.resources');
  S().newProject();
  S().setUI({ showTaskTypes: true });
  const crew = S().addResource({ name: 'Ploeg', type: 'LABOR', description: '', maxUnits: 1 });
  const paste = (id: string, columns: readonly TaskColumnId[], text: string, skipReadOnlyCells = true) => {
    const planned = planTaskGridPaste(text, liveMultiRowEnvironment([id], columns), { skipReadOnlyCells });
    return planned.ok ? S().runGridMutation([planned.value]) : planned;
  };
  const task = (id: string) => S().tasks.find(t => t.id === id)!;
  const skips = () => S().ui.notifications.filter(n => n.messageKey === 'notifications.pasteSkippedReadOnly');
  const clearNotices = () => useAppStore.setState(s => { s.ui.notifications = []; });

  for (const elapsed of [true, false]) {
    const id = S().addTask({ name: 'Oud' });
    if (elapsed) {
      S().assignResource(id, crew, 1);
      S().updateTask(id, { time: { ...task(id).time, durationType: 'ELAPSEDTIME' } });
    }
    const workText = elapsed ? '' : 'Ploeg: 10';
    const history = S().historyEvents.length;
    clearNotices();
    const strict = paste(id, [name, work], ['Strikt', workText].join('\t'), false);
    eq('Ongeldige tekst in alleen-lezen restwerk: strikte plak weigert als read-only',
      strict.ok ? null : strict.errors.map(error => [error.code, error.columnId, error.value]),
      [['readOnly', work, workText]]);
    eq('Strikte plak houdt naam en historie intact', [task(id).name, S().historyEvents.length], ['Oud', history]);
    eq('Alleen-lezen restwerk blokkeert de overige plak niet', paste(id, [name, work], ['Nieuw', workText].join('\t')).ok, true);
    eq('Naam en melding worden samen verwerkt', [task(id).name, skips().map(m => m.params?.count), S().historyEvents.length - history],
      ['Nieuw', [1], 1]);
  }

  const newlyAssigned = S().addTask({ name: 'Voeg toewijzing toe' });
  clearNotices();
  eq('Restwerk ziet de resource die in dezelfde rij wordt toegevoegd',
    paste(newlyAssigned, [work, resources], 'Ploeg: 10\tPloeg').ok, true);
  eq('De toegevoegde resource krijgt 600 minuten zonder weigering',
    [S().assignments.find(a => a.taskId === newlyAssigned)?.remainingWorkMinutes, skips().length], [600, 0]);

  const unchangedHistory = S().historyEvents.length;
  const copied = copyTaskGridSelection(liveMultiRowEnvironment([newlyAssigned], [work]));
  eq('Gelijk restwerk is na validatie een no-op',
    copied.ok && paste(newlyAssigned, [work], copied.value).ok, true);
  eq('Gelijk restwerk maakt geen historie of weigeringsmelding',
    [S().historyEvents.length, skips().length], [unchangedHistory, 0]);

  const becomesReadOnly = S().addTask({ name: 'Werktijd' });
  S().assignResource(becomesReadOnly, crew, 1);
  clearNotices();
  eq('Een overgang naar kalendertijd slaat ongeldige restwerktekst over',
    paste(becomesReadOnly, [name, work, durationType], 'Kalendertijd met naam\t\tELAPSEDTIME').ok, true);
  eq('Naam en kalendertijd zijn verwerkt met één overgeslagen cel',
    [task(becomesReadOnly).name, task(becomesReadOnly).time.durationType, skips().map(m => m.params?.count)],
    ['Kalendertijd met naam', 'ELAPSEDTIME', [1]]);

  const invalid = S().addTask({ name: 'Kalendertijd' });
  S().assignResource(invalid, crew, 1);
  S().updateTask(invalid, { time: { ...task(invalid).time, durationType: 'ELAPSEDTIME' } });
  const history = S().historyEvents.length;
  const validation = paste(invalid, [name, work, durationType], 'Mag niet wijzigen\t\tWORKTIME');
  eq('Een door dezelfde rij schrijfbaar geworden restwerkcel valideert de tekst alsnog',
    validation.ok ? null : validation.errors.map(error => [error.code, error.rowKey, error.columnId, error.value]),
    [['assignmentWork', invalid, work, '']]);
  eq('Een parsefout in schrijfbaar restwerk draait de hele plak terug',
    [task(invalid).name, task(invalid).time.durationType, S().historyEvents.length], ['Kalendertijd', 'ELAPSEDTIME', history]);

  clearNotices();
  const groupedRows = [taskRow(task(invalid), 'groep-a'), taskRow(task(invalid), 'groep-b')];
  const rowIndex = createTaskGridRowIndex(groupedRows);
  const selection = updateGridSelection(
    updateGridSelection(createEmptyGridSelection(), { rowKey: 'groep-a', columnId: work }, rowIndex, [work], 'replace'),
    { rowKey: 'groep-b', columnId: work }, rowIndex, [work], 'extend',
  );
  const groupedPaste = planTaskGridPaste('Ploeg: 10\nPloeg: 20', {
    ...liveMultiRowEnvironment([invalid], [work]), rowIndex, selection,
  }, { skipReadOnlyCells: true });
  eq('Herhaalde alleen-lezen restwerkcellen worden allebei overgeslagen',
    groupedPaste.ok && S().runGridMutation([groupedPaste.value]).ok, true);
  eq('De melding telt beide broncellen', skips().map(m => m.params?.count), [2]);
}

{
  const completion = taskColumnId('task.time.completion');
  const duration = taskColumnId('task.time.scheduleDuration');
  const remaining = taskColumnId('assignment.remainingWork');
  S().newProject();
  S().setProject({ startDate: '2026-03-02', statusDate: '2026-03-13' });
  S().setUI({ showTaskTypes: true });
  const alpha = S().addResource({ name: 'Alpha', type: 'LABOR', description: '', maxUnits: 1 });
  const beta = S().addResource({ name: 'Beta', type: 'LABOR', description: '', maxUnits: 1 });
  const task = (id: string) => S().tasks.find(t => t.id === id)!;
  const makeTask = (workRule: 'FIXED_DURATION_RATE' | 'FIXED_RATE' = 'FIXED_DURATION_RATE') => {
    const id = S().addTask({ name: 'Vijf dagen', workRule });
    S().updateTask(id, { time: { ...task(id).time, durationUnit: 'days', scheduleDuration: 5 } });
    S().assignResource(id, alpha, 1);
    if (workRule === 'FIXED_DURATION_RATE') S().assignResource(id, beta, 1);
    return id;
  };
  const paste = (id: string, columns: readonly TaskColumnId[], text: string) => {
    const planned = planTaskGridPaste(text, liveMultiRowEnvironment([id], columns), { skipReadOnlyCells: true });
    return planned.ok ? S().runGridMutation([planned.value]) : planned;
  };

  const control = makeTask();
  const complete = makeTask();
  const invalid = makeTask();
  eq('Voortgang alleen kan de taak afronden', paste(control, [completion], '100%').ok, true);
  eq('Afronden en alleen Alpha noemen lukt als Beta inmiddels nul restwerk heeft',
    paste(complete, [completion, remaining], '100%\tAlpha: 40').ok, true);
  eq('Afronden laat beide toewijzingen bestaan', [
    task(complete).time.completion, S().assignments.filter(a => a.taskId === complete).map(a => a.resourceId),
  ], [1, [alpha, beta]]);
  const betaWork = (id: string) => S().assignments.find(a => a.taskId === id && a.resourceId === beta)?.remainingWorkMinutes;
  eq('Niet genoemde Beta volgt alleen de gevolgen van voortgang', betaWork(complete), betaWork(control));
  const rejected = paste(invalid, [remaining, completion], 'Alpha: 0\t100%');
  eq('Expliciet nul restwerk blijft ongeldig',
    rejected.ok ? null : rejected.errors.map(error => error.code), ['assignmentWork']);
  eq('Expliciet ongeldige invoer draait ook de voortgang terug', task(invalid).time.completion, 0);

  const shorter = makeTask();
  eq('Duur inkorten en alleen Alpha noemen lukt', paste(shorter, [duration, remaining], '3d\tAlpha: 10').ok, true);
  const betaAfterShortening = S().assignments.find(a => a.taskId === shorter && a.resourceId === beta)!;
  eq('Inkorten zet voor niet genoemde Beta geen restwerk of nieuwe eenheden vast',
    [task(shorter).time.scheduleDuration, betaAfterShortening.unitsPerDay, betaAfterShortening.remainingWorkMinutes],
    [3, 1, undefined]);
  for (const source of ['tekst', 'kopie', 'gemengd'] as const) {
    const id = source === 'gemengd' ? makeTask() : makeTask('FIXED_RATE');
    const copied = copyTaskGridSelection(liveMultiRowEnvironment([id], [remaining]));
    const workText = source === 'tekst' ? 'Alpha: 40'
      : source === 'gemengd' ? 'Alpha: 40; Beta: 12'
      : copied.ok ? copied.value : '';
    eq('Duur inkorten met restwerk slaagt: ' + source,
      paste(id, [duration, remaining], ['3d', workText].join('\t')).ok, true);
    const assignments = S().assignments.filter(assignment => assignment.taskId === id);
    eq('Oude getoonde uren blijven afgeleid na inkorten: ' + source,
      [task(id).time.scheduleDuration, assignments.find(assignment => assignment.resourceId === alpha)?.remainingWorkMinutes],
      [3, undefined]);
    eq('Alleen echt gewijzigde uren worden vastgelegd: ' + source,
      assignments.find(assignment => assignment.resourceId === beta)?.remainingWorkMinutes,
      source === 'gemengd' ? 720 : undefined);
  }

  const resources = taskColumnId('assignment.resources');
  const units = taskColumnId('assignment.unitsPerDay');
  const gamma = S().addResource({ name: 'Gamma', type: 'LABOR', description: '', maxUnits: 1 });
  const assignmentsOf = (id: string) => S().assignments.filter(a => a.taskId === id);
  const ownWorkCopy = (id: string) => {
    const copied = copyTaskGridSelection(liveMultiRowEnvironment([id], [remaining]));
    if (!copied.ok) throw new Error('Restwerk kopiëren mislukt');
    return copied.value;
  };

  for (const structured of [false, true]) {
    const id = makeTask();
    const copied = structured ? ownWorkCopy(id) : 'Alpha: 40; Beta: 40.0';
    eq('Ongewijzigd restwerk staat verwijderen van Beta toe: ' + structured,
      paste(id, [resources, remaining], ['Alpha', copied].join('	')).ok, true);
    eq('Na verwijderen blijft alleen Alpha met afgeleid restwerk staan: ' + structured,
      assignmentsOf(id).map(a => [a.resourceId, a.remainingWorkMinutes]), [[alpha, undefined]]);
  }

  const replaced = makeTask();
  eq('Dezelfde rij kan Beta verwijderen en nieuw restwerk aan Gamma geven',
    paste(replaced, [remaining, resources], 'Alpha: 40; Beta: 40; Gamma: 12	Alpha; Gamma').ok, true);
  eq('Alleen Gamma krijgt eigen restwerk',
    assignmentsOf(replaced).map(a => [a.resourceId, a.remainingWorkMinutes]), [[alpha, undefined], [gamma, 720]]);

  const changedSource = makeTask();
  eq('De bronkopie bevat een wijziging in Beta', paste(changedSource, [remaining], 'Beta: 12').ok, true);
  for (const source of ['Alpha: 40; Beta: 12', ownWorkCopy(changedSource)]) {
    const id = makeTask();
    const history = S().historyEvents.length;
    eq('Gewijzigd restwerk voor verwijderde Beta weigert de plak',
      paste(id, [resources, remaining], ['Alpha', source].join('	')).ok, false);
    eq('Een weigering behoudt beide resources en maakt geen historiestap',
      [assignmentsOf(id).map(a => a.resourceId), S().historyEvents.length - history], [[alpha, beta], 0]);
  }

  const makeFixedRate = (name: string, rows: readonly (readonly [string, number])[]) => {
    const id = S().addTask({ name, workRule: 'FIXED_RATE' });
    const minutes = Math.max(...rows.map(([, work]) => work));
    S().updateTask(id, { time: { ...task(id).time, durationUnit: 'hours', durationMinutes: minutes } });
    for (const [resourceId] of rows) S().assignResource(id, resourceId, 1);
    const workByResource = new Map(rows);
    useAppStore.setState(s => {
      for (const assignment of s.assignments) {
        if (assignment.taskId === id) assignment.remainingWorkMinutes = workByResource.get(assignment.resourceId);
      }
    });
    return id;
  };
  const copiedWork = ownWorkCopy(makeFixedRate('Bron restwerk', [[beta, 4800], [alpha, 3600]]));
  const readBackNames: string[] = [];
  for (const [source, sourceLabel] of [[copiedWork, 'Kopie'], ['Beta: 80; Alpha: 60', 'Tekst']] as const) {
    for (const unchangedAlpha of [true, false]) {
      const label = sourceLabel + (unchangedAlpha ? ' behoudt Alpha' : ' volgt bronvolgorde');
      const target = makeFixedRate(label, unchangedAlpha ? [[beta, 3600], [alpha, 3600]] : [[alpha, 1200], [beta, 1200]]);
      const workFor = (id: string) => assignmentsOf(target).find(a => a.resourceId === id)?.remainingWorkMinutes;
      eq(label + ': plakken slaagt', paste(target, [remaining], source).ok, true);
      eq(label + ': beide waarden zijn exact', [workFor(beta), workFor(alpha)], [4800, 3600]);
      readBackNames.push(label);
    }
  }
  const storedTargets = [[beta, 3600], [alpha, 3600]] as const;
  const reverseCopy = ownWorkCopy(makeFixedRate('Bron Alpha eerst', [[alpha, 3600], [beta, 4800]]));
  for (const [label, source] of [
    ['Alleen Beta', 'Beta: 80'], ['Alpha eerst als tekst', 'Alpha: 60; Beta: 80'], ['Alpha eerst als kopie', reverseCopy],
  ] as const) {
    const target = makeFixedRate(label, storedTargets);
    eq(label + ': plakken slaagt', paste(target, [remaining], source).ok, true);
    eq(label + ': Beta verandert, Alpha behoudt haar restwerk',
      assignmentsOf(target).map(assignment => assignment.remainingWorkMinutes), [4800, 3600]);
    readBackNames.push(label);
  }

  const derived = makeFixedRate('Ongenoemd afgeleid restwerk', storedTargets);
  useAppStore.setState(s => {
    const assignment = s.assignments.find(item => item.taskId === derived && item.resourceId === alpha)!;
    delete assignment.remainingWorkMinutes;
  });
  eq('Alleen Beta bewerken slaagt naast afgeleid restwerk', paste(derived, [remaining], 'Beta: 80').ok, true);
  eq('Ongenoemd afgeleid restwerk blijft onvastgelegd',
    assignmentsOf(derived).map(assignment => assignment.remainingWorkMinutes), [4800, undefined]);

  const makeStarted = (name: string) => {
    const id = makeFixedRate(name, storedTargets);
    useAppStore.setState(s => {
      const target = s.tasks.find(item => item.id === id)!;
      const days = 60 / effHoursPerDay(effectiveCalendarOf(target, s.calendar, s.calendars));
      target.status = 'STARTED';
      Object.assign(target.time, {
        durationUnit: 'hours', scheduleDuration: days, durationMinutes: 3600,
        completion: 0, remainingTime: days, remainingMinutes: 3600, actualStart: '2026-03-02T07:00',
      });
    });
    return id;
  };
  const completedTime = (task: Task) => [task.time.completion, task.time.durationMinutes, task.time.remainingMinutes];
  const completionControlName = 'Afgerond met alleen voortgang';
  const completionControl = makeStarted(completionControlName);
  eq('Alleen voortgang plakken rondt de proeftaak af', paste(completionControl, [completion], '100%').ok, true);
  eq('De controle rondt zestig uur af met nul resterende duur', completedTime(task(completionControl)), [1, 3600, 0]);
  const completionReadBack: string[] = [];
  for (const copy of [true, false]) {
    const label = copy ? 'Afgerond met werk uit kopie' : 'Afgerond met werk uit tekst';
    const target = makeStarted(label);
    eq(label + ': de begonnen taak toont zestig uur restwerk per resource',
      assignmentsOf(target).map(assignment => assignment.remainingWorkMinutes), [3600, 3600]);
    const work = copy ? ownWorkCopy(target) : 'Beta: 60; Alpha: 60';
    eq(label + ': plakken slaagt', paste(target, [completion, remaining], ['100%', work].join('\t')).ok, true);
    eq(label + ': de afronding houdt dezelfde duur als voortgang alleen',
      completedTime(task(target)), completedTime(task(completionControl)));
    eq(label + ': het restwerk blijft nul', assignmentsOf(target).map(assignment => assignment.remainingWorkMinutes), [0, 0]);
    completionReadBack.push(label);
  }

  const reopened = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly')));
  const reopenedResource = (name: string) => reopened.resources.find(resource => resource.name === name)?.id;
  for (const name of readBackNames) {
    const id = reopened.tasks.find(t => t.name === name)?.id;
    const workFor = (resource: string) => reopened.assignments.find(a => a.taskId === id
      && a.resourceId === reopenedResource(resource))?.remainingWorkMinutes;
    eq(name + ': beide waarden blijven exact in IFC', [workFor('Beta'), workFor('Alpha')], [4800, 3600]);
  }

  const savedCompletionControl = reopened.tasks.find(t => t.name === completionControlName)!;
  for (const name of completionReadBack) {
    const saved = reopened.tasks.find(t => t.name === name)!;
    eq(name + ': de duur en voltooiing blijven na IFC gelijk aan de controle', completedTime(saved), completedTime(savedCompletionControl));
    eq(name + ': nul restwerk overleeft IFC',
      reopened.assignments.filter(assignment => assignment.taskId === saved.id).map(assignment => assignment.remainingWorkMinutes), [0, 0]);
  }

  const workText = 'Alpha: 24; Beta: 36';
  const unitsText = 'Alpha: 2; Beta: 3';
  const fixedWork = () => {
    const id = makeTask();
    S().setTaskWorkRule(id, 'FIXED_WORK');
    return id;
  };
  const outcome = (id: string) => [
    task(id).time.durationMinutes,
    assignmentsOf(id).map(a => [a.unitsPerDay, a.remainingWorkMinutes]),
  ];
  for (const workFirst of [true, false]) {
    const control = fixedWork();
    const combined = fixedWork();
    const [first, second] = workFirst ? [remaining, units] : [units, remaining];
    const [firstText, secondText] = workFirst ? [workText, unitsText] : [unitsText, workText];
    eq('Los plakken van restwerk en inzet slaagt: ' + workFirst,
      [paste(control, [first], firstText).ok, paste(control, [second], secondText).ok], [true, true]);
    eq('Samen plakken van restwerk en inzet slaagt: ' + workFirst,
      paste(combined, [first, second], [firstText, secondText].join('	')).ok, true);
    eq('Samen plakken bewaart de celvolgorde van restwerk en inzet: ' + workFirst,
      outcome(combined), outcome(control));
    if (workFirst) {
      eq('Restwerk gevolgd door inzet geeft 12 uur met de gevraagde inzet en uren',
        outcome(combined), [720, [[2, 1440], [3, 2160]]]);
    }
  }

  const nameColumn = taskColumnId('task.name');
  const finishedSource = makeTask();
  eq('Voortgang plakken rondt de bron af', paste(finishedSource, [completion], '100%').ok, true);
  const finishedCopy = copyTaskGridSelection(liveMultiRowEnvironment([finishedSource], [nameColumn, remaining]));
  const finishedText = finishedCopy.ok ? finishedCopy.value : '';
  const renamed = finishedText.replace(/^[^\t]*/, 'Nieuwe naam');
  const renamedPaste = paste(finishedSource, [nameColumn, remaining], renamed);
  eq('Het gekopieerde nul-restwerk van een voltooide taak blokkeert een nieuwe naam niet',
    [renamedPaste.ok ? true : renamedPaste.errors.map(error => error.code), task(finishedSource).name], [true, 'Nieuwe naam']);

  const progressName = 'Voortgang na geplakt restwerk';
  const progressId = makeTask();
  S().updateTask(progressId, { name: progressName });
  useAppStore.setState(s => {
    const target = s.tasks.find(item => item.id === progressId)!;
    target.status = 'STARTED';
    Object.assign(target.time, {
      durationUnit: 'days', scheduleDuration: 10, completion: 0.25, remainingTime: 7.5,
      actualStart: '2026-03-02T07:00',
    });
  });
  const workPair = (assignment: { actualWorkMinutes?: number; remainingWorkMinutes?: number } | undefined) =>
    [assignment?.actualWorkMinutes, assignment?.remainingWorkMinutes];
  eq('Voor het plakken heeft de gestarte taak afgeleid werk voor beide resources',
    assignmentsOf(progressId).map(workPair), [[undefined, undefined], [undefined, undefined]]);
  eq('Alleen Alpha krijgt expliciet geplakt restwerk', paste(progressId, [remaining], 'Alpha: 44').ok, true);
  eq('Beta behoudt het volledige werkpaar naast Alpha',
    assignmentsOf(progressId).map(workPair), [[1200, 2640], [1200, 3600]]);

  S().openAsDocument(readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly'))), { name: 'resterend-werk.ifc', ref: null });
  const resumed = S().tasks.find(item => item.name === progressName)!;
  const betaId = S().resources.find(resource => resource.name === 'Beta')!.id;
  eq('Na heropenen heeft Beta nog het volledige werkpaar',
    workPair(assignmentsOf(resumed.id).find(assignment => assignment.resourceId === betaId)), [1200, 3600]);
  S().setTaskProgress(resumed.id, 1);
  eq('Voltooien boekt al het werk van Beta als werkelijk werk',
    workPair(assignmentsOf(resumed.id).find(assignment => assignment.resourceId === betaId)), [4800, 0]);

  const finished = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly')));
  const finishedTask = finished.tasks.find(item => item.name === progressName)!;
  const finishedBeta = finished.resources.find(resource => resource.name === 'Beta')!.id;
  eq('Het voltooide werk van Beta overleeft een tweede IFC-rondgang', [
    finishedTask.time.completion,
    workPair(finished.assignments.find(assignment => assignment.taskId === finishedTask.id && assignment.resourceId === finishedBeta)),
  ], [1, [4800, 0]]);
}

{
  const predecessors = taskColumnId('relation.predecessors');
  S().newProject();
  const a = S().addTask({ name: 'A' });
  const b = S().addTask({ name: 'B' });
  S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0, lagMinutes: 7.5 });
  const copied = copyTaskGridSelectionWithExactLags(liveEnvironment(b, [predecessors]));
  if (!copied.ok) throw new Error('Relatiecel kopiëren mislukt');
  const pasteInNewRow = (text: string, withClipboardData = true) => {
    const c = S().addTask({ name: 'Doel' });
    const exactLags = withClipboardData ? readTaskGridExactLags(JSON.stringify(copied.value.exactLags ?? null), text) : undefined;
    const planned = planTaskGridPaste(text, liveEnvironment(c, [predecessors]), { exactLags });
    if (!planned.ok) return planned.errors.map(error => error.code);
    return S().runGridMutation([planned.value]).ok
      ? S().sequences.filter(seq => seq.successorId === c).map(seq => [seq.predecessorId, seq.lagMinutes])
      : 'niet vastgelegd';
  };
  eq('Een P6-lag van 0,125 uur kopieert en plakt exact in een andere rij', pasteInNewRow(copied.value.text), [[a, 7.5]]);
  eq('De platte tekst van de kopie blijft de gewone syntaxis', / FS\+0[.,]13[uh]$/.test(copied.value.text), true);
  eq('Zonder de bijbehorende klemborddata plakt de tekst zoals altijd', pasteInNewRow(copied.value.text, false), [[a, 8]]);
  const edited = copied.value.text.replace(/13([uh])$/, '14$1');
  eq('Een bewerkte tekst gebruikt de exacte lag niet', pasteInNewRow(edited), [[a, 8]]);
}

{
const nrWbs = taskColumnId('task.wbsCode');
const nrName = taskColumnId('task.name');
const nrDuration = taskColumnId('task.time.scheduleDuration');
const nrStart = taskColumnId('task.time.start');
const nrFinish = taskColumnId('task.time.finish');
const nrCompletion = taskColumnId('task.time.completion');
const nrColumns = [nrWbs, nrName, nrDuration, nrStart, nrFinish, nrCompletion];
const TODAY = { progressEntry: { today: '2027-03-01' } };
const NEW_NAME = 'Nieuwe taak';

function newRowRuntime(withTemplate: boolean) {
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
    assignmentsByTaskId: new Map(state.tasks.map(task => [
      task.id, state.assignments.filter(assignment => assignment.taskId === task.id),
    ] as const)),
    resourcesById: new Map(state.resources.map(resource => [resource.id, resource])),
    baselinesById: new Map(),
    scheduleStale: state.scheduleStale,
    wbsAutoNumber: state.project.wbsAutoNumber === true,
    effectiveHoursPerDay: () => 8,
    taskTypesUnlocked: state.ui.showTaskTypes || state.taskTypesVisible,
    numberLocale: 'nl-NL',
  };
  const descriptors = new Map(buildTaskColumnRegistry({
    projectId: state.project.id, activityCodeTypes: [], customFieldDefs: [], baselines: [],
  }).map(descriptor => [descriptor.id, descriptor]));
  return { template, context, descriptors };
}

function newRowEnvironment(
  active: { rowKey: string; columnId: TaskColumnId },
  options: { end?: { rowKey: string; columnId: TaskColumnId }; withTemplate?: boolean; columns?: TaskColumnId[] } = {},
): TaskGridClipboardEnvironment {
  const withTemplate = options.withTemplate !== false;
  const columns = options.columns ?? nrColumns;
  const { template, context, descriptors } = newRowRuntime(withTemplate);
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

function newRowCell(taskId: string, columnId: TaskColumnId): string {
  const { context, descriptors } = newRowRuntime(false);
  const task = S().tasks.find(candidate => candidate.id === taskId)!;
  return copyGridEditorValue(descriptors.get(columnId)!, task, context, 'dmy', { true: 'Ja', false: 'Nee' });
}

function newRowPaste(text: string, env: TaskGridClipboardEnvironment) {
  const planned = planTaskGridPaste(text, env, { skipReadOnlyCells: true });
  if (!planned.ok) return { planned: planned.errors.map(error => error.code) };
  const created = runGridMutationWithNewTasks([planned.value], planned.value.newTaskIds ?? [], NEW_NAME, TODAY);
  return created.ok ? { created: created.value } : { failed: created.errors.map(error => error.code) };
}

function newRowChildNames(parentId: string | null): string[] {
  const tasks = S().tasks;
  const ids = parentId
    ? tasks.find(task => task.id === parentId)!.childIds
    : tasks.filter(task => !task.parentId).map(task => task.id);
  return ids.map(id => tasks.find(task => task.id === id)!.name);
}

function newRowPlan(): { phase: string; last: string } {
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
  const { phase } = newRowPlan();
  const before = createSnapshot(S());
  const historyBefore = S().historyEvents.length;
  const result = newRowPaste(EXAMPLE, newRowEnvironment({ rowKey: GHOST_ROW_KEY, columnId: nrName }));
  const created = 'created' in result ? result.created ?? [] : [];
  eq('Plakken in de spookregel maakt een taak per rij', created.length, 2);
  eq('De nieuwe taken staan onder de laatste rij, op haar niveau en in volgorde',
    newRowChildNames(phase), ['Schetsontwerp', 'Voorlopig ontwerp', '3.1 Vorprojekt', '3.2 Bauprojekt']);
  eq('De eerste kolom van het blok landt in de kolom van de cursor',
    created.map(id => newRowCell(id, nrName)), ['3.1 Vorprojekt', '3.2 Bauprojekt']);
  eq('Het plakken is één stap in de geschiedenis', S().historyEvents.length, historyBefore + 1);
  eq('De planning is verouderd na het plakken', S().scheduleStale, true);
  eq('Het document is gewijzigd', S().isDirty, true);
  S().undo();
  eq('Ongedaan maken haalt beide taken in één keer weg', snapshotsEqual(createSnapshot(S()), before)
    || S().tasks.map(task => task.name).join('|') === before.tasks.map(task => task.name).join('|'), true);
  eq('Na ongedaan maken bestaat geen nieuwe taak meer',
    created.filter(id => S().tasks.some(task => task.id === id)), []);
  S().redo();
  eq('Opnieuw brengt beide taken terug', newRowChildNames(phase).slice(2), ['3.1 Vorprojekt', '3.2 Bauprojekt']);
}

{
  newRowPlan();
  const result = newRowPaste('3.1 Vorprojekt\t5d\t31.03.27\r\n3.2 Bauprojekt\t5d\t07.04.27',
    newRowEnvironment({ rowKey: GHOST_ROW_KEY, columnId: nrName }));
  const created = 'created' in result ? result.created ?? [] : [];
  S().runCPM();
  eq('Naam, duur en begin uit het blok geven na Bereken het begin en einde van het blok',
    created.map(id => [newRowCell(id, nrStart).slice(0, 10), newRowCell(id, nrFinish).slice(0, 10), newRowCell(id, nrDuration)]),
    [['31-03-2027', '06-04-2027', '5d'], ['07-04-2027', '13-04-2027', '5d']]);
}

{
  const dates = (ids: readonly string[]) => ids.map(id => [
    newRowCell(id, nrStart).slice(0, 10), newRowCell(id, nrFinish).slice(0, 10), newRowCell(id, nrDuration)]);
  const expected = [['31-03-2027', '06-04-2027', '5d'], ['07-04-2027', '13-04-2027', '5d']];
  newRowPlan();
  S().setProject({ startDate: '2026-12-07' });
  S().runCPM();
  const result = newRowPaste(EXAMPLE, newRowEnvironment({ rowKey: GHOST_ROW_KEY, columnId: nrName }));
  const created = 'created' in result ? result.created ?? [] : [];
  eq('Vóór Bereken tonen de rijen nog hun oude datums, maar al de duur tussen het geplakte begin en einde',
    dates(created), [['07-12-2026', '11-12-2026', '5d'], ['07-12-2026', '11-12-2026', '5d']]);
  S().runCPM();
  eq('Na Bereken staan begin, einde en duur van het blok uit het issue', dates(created), expected);

  const { last } = newRowPlan();
  const second = S().addTask({ name: 'Definitief ontwerp', position: { anchorId: last, where: 'below' } });
  S().runCPM();
  newRowPaste(EXAMPLE, newRowEnvironment({ rowKey: last, columnId: nrName }));
  S().runCPM();
  eq('Op bestaande rijen geeft hetzelfde blok hetzelfde begin, einde en dezelfde duur', dates([last, second]), expected);

  newRowPlan();
  const reversed = newRowPaste('3.1 Vorprojekt\t06.04.27\t31.03.27\r\n3.2 Bauprojekt\t13.04.27\t07.04.27',
    newRowEnvironment({ rowKey: GHOST_ROW_KEY, columnId: nrName }, { columns: [nrName, nrFinish, nrStart] }));
  S().runCPM();
  eq('Staat het einde links van het begin, dan telt het einde toch vanaf het geplakte begin',
    dates('created' in reversed ? reversed.created ?? [] : []), expected);
}

{
  const scheduleStart = taskColumnId('task.time.scheduleStart');
  const plan = () => {
    S().newProject();
    S().setProject({ startDate: '2026-12-07' });
    const id = S().addTask({ name: 'Ruwbouw' });
    S().runCPM();
    useAppStore.setState({ isDirty: false });
    return id;
  };
  const span = (id: string) => [
    newRowCell(id, nrStart).slice(0, 10), newRowCell(id, nrFinish).slice(0, 10), newRowCell(id, nrDuration)];
  const pasteDates = (id: string, text: string, columns: TaskColumnId[]) => {
    const pasted = newRowPaste(text, newRowEnvironment({ rowKey: id, columnId: columns[0] }, { columns }));
    if (!('created' in pasted)) return pasted;
    S().runCPM();
    return span(id);
  };
  let id = plan();
  eq('Uitgangspunt: een taak van vijf dagen van maandag 7 tot vrijdag 11 december', span(id),
    ['07-12-2026', '11-12-2026', '5d']);
  eq('Een later begin met hetzelfde einde maakt de taak korter',
    pasteDates(id, '08.12.26\t11.12.26', [nrStart, nrFinish]), ['08-12-2026', '11-12-2026', '4d']);
  id = plan();
  eq('Ook als het einde precies zo geplakt wordt als de cel het kopieert',
    pasteDates(id, `08.12.26\t${newRowCell(id, nrFinish)}`, [nrStart, nrFinish]), ['08-12-2026', '11-12-2026', '4d']);
  id = plan();
  S().updateTask(id, { constraint: { type: 'MSO', date: '2026-12-07', hard: true } });
  S().runCPM();
  eq('Met een harde Moet beginnen op blijft het begin staan en telt het einde vanaf dat begin',
    pasteDates(id, '15.12.26\t17.12.26', [nrStart, nrFinish]), ['07-12-2026', '17-12-2026', '9d']);
  id = plan();
  eq('Een geplakt gepland begin met een einde telt het einde vanaf dat begin',
    pasteDates(id, '15.12.26\t17.12.26', [scheduleStart, nrFinish]), ['15-12-2026', '17-12-2026', '3d']);
  id = plan();
  S().updateTask(id, { constraint: { type: 'MSO', date: '2026-12-07' } });
  S().runCPM();
  eq('Een zachte Moet beginnen op houdt het geplakte begin niet tegen, dus telt het einde vanaf dat begin',
    pasteDates(id, '15.12.26\t17.12.26', [nrStart, nrFinish]), ['15-12-2026', '17-12-2026', '3d']);
  id = plan();
  S().updateTask(id, { constraint: { type: 'MSO', date: '2026-12-07', hard: true } });
  S().runCPM();
  eq('Wie in dezelfde rij de harde vastzetting op Zo snel mogelijk zet, krijgt het einde vanaf het geplakte begin',
    pasteDates(id, '15.12.26\t17.12.26\tASAP', [nrStart, nrFinish, taskColumnId('task.constraint.type')]),
    ['15-12-2026', '17-12-2026', '3d']);
  const startedPlan = () => {
    const started = plan();
    useAppStore.setState(s => {
      const task = s.tasks.find(item => item.id === started)!;
      task.status = 'STARTED';
      Object.assign(task.time, { actualStart: '2026-12-07T08:00', completion: 20 });
    });
    S().runCPM();
    return started;
  };
  id = startedPlan();
  pasteDates(id, '18.12.26', [scheduleStart]);
  const oneByOne = pasteDates(id, '17.12.26', [nrFinish]);
  id = startedPlan();
  eq('Bij een gestarte taak telt het einde vanaf het werkelijke begin, ook als het geplande begin mee geplakt wordt',
    pasteDates(id, '18.12.26\t17.12.26', [scheduleStart, nrFinish]), oneByOne);
  const constraintType = taskColumnId('task.constraint.type');
  const constraintDate = taskColumnId('task.constraint.date');
  const constraintHard = taskColumnId('task.constraint.hard');
  id = plan();
  S().updateTask(id, { constraint: { type: 'MSO', date: '2026-12-15' } });
  S().runCPM();
  eq('Een zachte Moet beginnen op na het geplakte begin houdt het begin tegen, dus telt het einde vanaf die datum',
    pasteDates(id, '07.12.26\t17.12.26', [nrStart, nrFinish]), ['15-12-2026', '17-12-2026', '3d']);
  id = plan();
  eq('Een harde vastzetting die in dezelfde rij wordt gezet, bepaalt het begin waarvan het einde telt',
    pasteDates(id, '15.12.26\t17.12.26\tMSO\t15.12.26\tJa',
      [nrStart, nrFinish, constraintType, constraintDate, constraintHard]), ['15-12-2026', '17-12-2026', '3d']);
  id = plan();
  S().updateTask(id, { constraint: { type: 'MSO', date: '2026-12-15', hard: true } });
  S().runCPM();
  eq('Wie in dezelfde rij een harde vastzetting verplaatst, krijgt het einde vanaf de nieuwe vastzetting',
    pasteDates(id, '10.12.26\t17.12.26\t10.12.26', [nrStart, nrFinish, constraintDate]),
    ['10-12-2026', '17-12-2026', '6d']);
  id = plan();
  S().updateTask(id, { constraint: { type: 'MSO', date: '2026-12-15', hard: true } });
  S().runCPM();
  eq('Wie in dezelfde rij Vast uitzet, maakt van de vastzetting een zachte ondergrens voor het geplakte begin',
    pasteDates(id, '07.12.26\t17.12.26\tNee', [nrStart, nrFinish, constraintHard]), ['15-12-2026', '17-12-2026', '3d']);
  id = plan();
  S().updateTask(id, { manuallyScheduled: true, constraint: { type: 'MSO', date: '2026-12-07', hard: true } });
  S().runCPM();
  eq('Zet de rij een handmatige taak op automatisch, dan telt het einde vanaf de harde vastzetting',
    pasteDates(id, 'Nee\t15.12.26\t17.12.26', [taskColumnId('task.manuallyScheduled'), nrStart, nrFinish]),
    ['07-12-2026', '17-12-2026', '9d']);
  id = plan();
  S().updateTask(id, { manuallyScheduled: true });
  S().runCPM();
  const alreadyManual = pasteDates(id, '15.12.26\t17.12.26', [nrStart, nrFinish]);
  id = plan();
  S().updateTask(id, { constraint: { type: 'MSO', date: '2026-12-07', hard: true } });
  S().runCPM();
  eq('Zet de rij een vastgezette taak op handmatig, dan plakt het als in een taak die al handmatig is',
    pasteDates(id, 'Ja\t15.12.26\t17.12.26', [taskColumnId('task.manuallyScheduled'), nrStart, nrFinish]),
    alreadyManual);
  id = startedPlan();
  eq('Zet de rij een gestarte taak op Niet gestart, dan telt het einde vanaf het geplakte geplande begin',
    pasteDates(id, '15.12.26\t17.12.26\tNOT_STARTED', [scheduleStart, nrFinish, taskColumnId('task.status')]),
    ['15-12-2026', '17-12-2026', '3d']);
  id = plan();
  S().updateTask(id, { constraint: { type: 'MFO', date: '2026-12-11' } });
  S().runCPM();
  eq('Een zachte Moet eindigen op verandert niets aan het begin waarvan het einde telt',
    pasteDates(id, '08.12.26\t11.12.26', [nrStart, nrFinish]), ['08-12-2026', '11-12-2026', '4d']);
  id = plan();
  const dateOnly = pasteDates(id, '11.12.26\tELAPSEDTIME\t08.12.26',
    [nrFinish, taskColumnId('task.time.durationType'), nrStart]);
  id = plan();
  eq('Een gekopieerd einde houdt zijn plek in de rij, ook voor een duursoort erachter',
    pasteDates(id, `${newRowCell(id, nrFinish)}\tELAPSEDTIME\t08.12.26`,
      [nrFinish, taskColumnId('task.time.durationType'), nrStart]), dateOnly);
}

{
  const { phase, last } = newRowPlan();
  const result = newRowPaste('Definitief ontwerp\t3d\r\nBestek\t4d\r\nAanbesteding\t6d',
    newRowEnvironment({ rowKey: last, columnId: nrName }));
  eq('Een blok langer dan de rijen eronder vult de bestaande rij en voegt de rest toe',
    'created' in result ? result.created?.length : result, 2);
  eq('De bestaande rij krijgt de eerste rij van het blok, de rest komt eronder',
    newRowChildNames(phase), ['Schetsontwerp', 'Definitief ontwerp', 'Bestek', 'Aanbesteding']);
  eq('Ook de duur van de nieuwe taken komt uit het blok',
    S().tasks.filter(task => task.parentId === phase).map(task => newRowCell(task.id, nrDuration)),
    ['5d', '3d', '4d', '6d']);
}

{
  const shape = (task: Task) => ({ ...task, id: '', wbsCode: '', globalId: '', parentId: '' });
  newRowPlan();
  const result = newRowPaste(EXAMPLE, newRowEnvironment({ rowKey: GHOST_ROW_KEY, columnId: nrName }));
  const pasted = ('created' in result ? result.created ?? [] : []).map(id => shape(S().tasks.find(task => task.id === id)!));
  const { last } = newRowPlan();
  const first = S().addTask({ name: NEW_NAME, position: { anchorId: last, where: 'below' } });
  S().addTask({ name: NEW_NAME, position: { anchorId: first, where: 'below' } });
  useAppStore.setState({ isDirty: false });
  const existing = S().viewRows.find(row => row.kind === 'task' && row.task.id === first)!.rowKey;
  newRowPaste(EXAMPLE, newRowEnvironment({ rowKey: existing, columnId: nrName }));
  const filled = S().tasks.filter(task => task.name.endsWith('projekt')).map(shape);
  eq('Nieuwe rijen krijgen precies wat dezelfde plakactie op bestaande nieuwe taken schrijft', pasted, filled);
  eq('Die vergelijking loopt over beide rijen', filled.length, 2);
}

{
  const { last } = newRowPlan();
  eq('Zonder spookregel (geen boomweergave) weigert een blok voorbij de laatste rij zoals altijd',
    newRowPaste('A\r\nB', newRowEnvironment({ rowKey: last, columnId: nrName }, { withTemplate: false })),
    { planned: ['pasteBounds'] });
  eq('Zonder spookregel kan ook de spookregel zelf geen doel zijn',
    planTaskGridPaste('A', { ...newRowEnvironment({ rowKey: GHOST_ROW_KEY, columnId: nrName }), newTaskTemplate: undefined })
      .ok, false);
}

{
  const { phase, last } = newRowPlan();
  const result = newRowPaste('Herhaald\t2d', newRowEnvironment(
    { rowKey: last, columnId: nrName }, { end: { rowKey: GHOST_ROW_KEY, columnId: nrDuration } },
  ));
  eq('Een selectie tot en met de spookregel herhaalt het blok en maakt voor de spookregel één taak',
    'created' in result ? result.created?.length : result, 1);
  eq('Beide rijen van de selectie krijgen het blok', newRowChildNames(phase).slice(1), ['Herhaald', 'Herhaald']);
  const { phase: exactPhase, last: again } = newRowPlan();
  const exact = newRowPaste('A\r\nB', newRowEnvironment(
    { rowKey: again, columnId: nrName }, { end: { rowKey: GHOST_ROW_KEY, columnId: nrName } },
  ));
  eq('Een blok dat precies op de selectie tot en met de spookregel past, maakt één taak',
    'created' in exact ? exact.created?.length : exact, 1);
  eq('De bestaande rij krijgt de eerste rij en de nieuwe taak de tweede',
    newRowChildNames(exactPhase).slice(1), ['A', 'B']);
  const { last: third } = newRowPlan();
  const rowsOfTwo = newRowEnvironment({ rowKey: third, columnId: nrName }, { end: { rowKey: GHOST_ROW_KEY, columnId: nrName } });
  const tasksBefore = S().tasks.length;
  eq('De veelvoudregel telt de spookregel als rij: drie rijen op twee geselecteerde weigert',
    newRowPaste('A\r\nB\r\nC', rowsOfTwo), { planned: ['pasteDimensions'] });
  eq('Na die weigering is er geen taak bijgekomen', S().tasks.length, tasksBefore);
}

{
  const { phase } = newRowPlan();
  const result = newRowPaste('3.1\tVorprojekt\t5d', newRowEnvironment({ rowKey: GHOST_ROW_KEY, columnId: nrWbs }));
  const created = 'created' in result ? result.created ?? [] : [];
  eq('Plakken vanaf de WBS-kolom schuift niets op: de naam landt in Naam', created.map(id => newRowCell(id, nrName)), ['Vorprojekt']);
  eq('De nieuwe taak staat onder de fase', newRowChildNames(phase).at(-1), 'Vorprojekt');
}

{
  newRowPlan();
  S().setProject({ startDate: '2027-04-12', statusDate: '2027-04-05' });
  S().runCPM();
  useAppStore.setState({ isDirty: false });
  const before = createSnapshot(S());
  const historyBefore = S().historyEvents.length;
  const result = newRowPaste('Gestart\t5d\t\t\t50%\r\nOok gestart\t5d\t\t\t40%',
    newRowEnvironment({ rowKey: GHOST_ROW_KEY, columnId: nrName }));
  eq('Een rij die bij het vastleggen weigert, weigert het hele blok', 'failed' in result, true);
  eq('Na de weigering staan er geen half aangemaakte taken', snapshotsEqual(createSnapshot(S()), before), true);
  eq('Na de weigering is er geen stap in de geschiedenis', S().historyEvents.length, historyBefore);
  eq('Na de weigering is het document niet gewijzigd', S().isDirty, false);
  eq('Na de weigering is de planning niet verouderd', S().scheduleStale, false);
  eq('Een cel die niet te lezen is weigert vóór er iets gebeurt',
    newRowPaste('Goed\t5d\r\nFout\tgeen duur', newRowEnvironment({ rowKey: GHOST_ROW_KEY, columnId: nrName })).planned?.length, 1);
  eq('Ook dan blijft alles zoals het was', snapshotsEqual(createSnapshot(S()), before), true);
}

{
  S().newProject();
  S().addTask({ name: 'Ruwbouw' });
  const inspect = S().addTask({ name: 'Keuring', isMilestone: true, time: { durationUnit: 'days', scheduleDuration: 0 } as Task['time'] });
  const handover = S().addTask({ name: 'Oplevering', isMilestone: true, time: { durationUnit: 'days', scheduleDuration: 0 } as Task['time'] });
  S().collapseTasks([inspect]);
  eq('De mijlpalenreeks onderaan is ingeklapt', S().viewRows.at(-1)?.kind, 'milestones');
  const wbsBefore = [inspect, handover].map(id => S().tasks.find(task => task.id === id)!.wbsCode);
  newRowPaste('Opruimen\r\nAfsluiten', newRowEnvironment({ rowKey: GHOST_ROW_KEY, columnId: nrName }));
  eq('Onder een ingeklapte mijlpalenreeks komen de nieuwe taken na de reeks',
    newRowChildNames(null), ['Ruwbouw', 'Keuring', 'Oplevering', 'Opruimen', 'Afsluiten']);
  eq('De WBS van de mijlpalen blijft staan',
    [inspect, handover].map(id => S().tasks.find(task => task.id === id)!.wbsCode), wbsBefore);
}

{
  newRowPlan();
  const tasksBefore = S().tasks.length;
  const description = taskColumnId('task.description');
  const blank = planTaskGridPaste('', newRowEnvironment({ rowKey: GHOST_ROW_KEY, columnId: description },
    { columns: [description, nrName] }), { skipReadOnlyCells: true });
  eq('Een lege cel in de spookregel maakt geen taak',
    blank.ok ? [blank.value.writes.length, blank.value.newTaskIds ?? null] : blank.errors, [0, null]);
  eq('Er is geen taak bijgekomen', S().tasks.length, tasksBefore);
}

{
  const { phase } = newRowPlan();
  S().setProject({ wbsAutoNumber: true });
  const result = newRowPaste('\tVorprojekt\t3d', newRowEnvironment({ rowKey: GHOST_ROW_KEY, columnId: nrWbs }));
  eq('Een lege cel in de automatische WBS-kolom slaat de app over in plaats van het blok te weigeren',
    'created' in result ? result.created?.map(id => [newRowCell(id, nrName), newRowCell(id, nrDuration)]) : result,
    [['Vorprojekt', '3d']]);
  eq('De taak staat onder de fase', newRowChildNames(phase).at(-1), 'Vorprojekt');
}

{
  newRowPlan();
  const excel = 'Kozijnen\t3d\r\nAfbouw\t4d\r\n';
  const result = newRowPaste(excel, newRowEnvironment({ rowKey: GHOST_ROW_KEY, columnId: nrName }));
  eq('Een blok uit een spreadsheet of editor met een regeleinde aan het slot plakt twee taken',
    'created' in result ? result.created?.map(id => newRowCell(id, nrName)) : result, ['Kozijnen', 'Afbouw']);
  const gaps = newRowPaste('Gevel\t2d\r\n\t\r\nDak\t3d', newRowEnvironment({ rowKey: GHOST_ROW_KEY, columnId: nrName }));
  eq('Een lege rij midden in het blok wordt geen taak',
    'created' in gaps ? gaps.created?.map(id => newRowCell(id, nrName)) : gaps, ['Gevel', 'Dak']);
}

{
  const { last } = newRowPlan();
  const description = taskColumnId('task.description');
  const second = S().addTask({ name: 'Definitief ontwerp', position: { anchorId: last, where: 'below' } });
  const third = S().addTask({ name: 'Bestek', position: { anchorId: second, where: 'below' } });
  const fourth = S().addTask({ name: 'Aanbesteding', position: { anchorId: third, where: 'below' } });
  S().updateTask(last, { description: 'Install frame' });
  S().updateTask(third, { description: 'Oud' });
  S().updateTask(fourth, { description: 'Ook oud' });
  const columns = [description, nrName];
  const copied = copyTaskGridSelection(newRowEnvironment(
    { rowKey: last, columnId: description }, { columns, end: { rowKey: second, columnId: description } }));
  const pasted = copied.ok ? newRowPaste(copied.value, newRowEnvironment(
    { rowKey: third, columnId: description }, { columns, end: { rowKey: fourth, columnId: description } })) : copied;
  eq('Twee eigen cellen met een lege tweede plakken als een waarde en een lege cel, ook vanuit een andere app',
    ['created' in pasted, newRowCell(third, description), newRowCell(fourth, description)], [true, 'Install frame', '']);
}

{
  const { last } = newRowPlan();
  newRowPaste('2d', newRowEnvironment({ rowKey: last, columnId: nrDuration }));
  const result = newRowPaste('5d\r\n5d', newRowEnvironment({ rowKey: last, columnId: nrDuration }));
  eq('Een overlooprij met de standaardduur van een nieuwe taak wordt toch een taak',
    ['created' in result ? result.created?.map(id => newRowCell(id, nrDuration)) : result, newRowCell(last, nrDuration)],
    [['5d'], '5d']);
}

{
  const { last } = newRowPlan();
  S().updateTask(last, { isHammock: true });
  const hammock = taskColumnId('task.isHammock');
  const manual = taskColumnId('task.manuallyScheduled');
  const scheduleFinish = taskColumnId('task.time.scheduleFinish');
  const env = newRowEnvironment({ rowKey: last, columnId: hammock }, { columns: [hammock, manual, scheduleFinish] });
  const converted = planTaskGridPaste('Nee\tJa\tTBD', env, { skipReadOnlyCells: true });
  eq('Wordt een hamocktaak in hetzelfde blok handmatig, dan meldt de app een onleesbaar gepland einde',
    converted.ok ? 'geplakt' : converted.errors.map(error => error.columnId), [scheduleFinish]);
  eq('Blijft de taak een hamock, dan slaat de app dat einde over',
    planTaskGridPaste('Ja\tJa\tTBD', env, { skipReadOnlyCells: true }).ok, true);
}

{
  const { last } = newRowPlan();
  useAppStore.setState(state => { state.ui.showTaskTypes = true; });
  const labor = S().addResource({ name: 'Timmerman', type: 'LABOR', description: '', maxUnits: 1 });
  S().assignResource(last, labor, 1);
  S().runCPM();
  const resources = taskColumnId('assignment.resources');
  const work = taskColumnId('assignment.remainingWork');
  const columns = [nrName, resources, work];
  const workOnly = copyTaskGridSelection(newRowEnvironment({ rowKey: last, columnId: work }, { columns }));
  const planned = workOnly.ok
    ? planTaskGridPaste(workOnly.value, newRowEnvironment({ rowKey: GHOST_ROW_KEY, columnId: work }, { columns }),
      { skipReadOnlyCells: true })
    : workOnly;
  eq('Alleen resterend werk in de spookregel maakt geen taak zonder toewijzing',
    planned.ok ? [planned.value.newTaskIds ?? [], planned.value.writes.length] : planned.errors, [[], 0]);
  const both = copyTaskGridSelection(newRowEnvironment(
    { rowKey: last, columnId: resources }, { columns, end: { rowKey: last, columnId: work } }));
  const together = both.ok
    ? newRowPaste(both.value, newRowEnvironment({ rowKey: GHOST_ROW_KEY, columnId: resources }, { columns }))
    : both;
  const created = 'created' in together ? together.created?.[0] : undefined;
  eq('Resource en werk samen maken de taak met haar toewijzing',
    [created !== undefined, S().assignments.filter(assignment => assignment.taskId === created).map(a => a.resourceId)],
    [true, [labor]]);
  useAppStore.setState(state => { state.ui.showTaskTypes = false; });
}

{
  const { last } = newRowPlan();
  S().setProject({ wbsAutoNumber: true });
  const milestone = taskColumnId('task.isMilestone');
  const kind = taskColumnId('task.milestoneKind');
  const result = newRowPaste('\tInspect\tNee', newRowEnvironment(
    { rowKey: last, columnId: nrWbs }, { columns: [nrWbs, nrName, milestone] }));
  eq('Met de mijlpaalkolom in het blok slaat de app een lege automatische WBS-cel nog steeds over',
    ['created' in result, newRowCell(last, nrName)], [true, 'Inspect']);
  const kindEnv = newRowEnvironment({ rowKey: last, columnId: milestone }, { columns: [milestone, kind] });
  eq('Blijft een taak geen mijlpaal, dan slaat de app een onleesbare mijlpaalsoort over',
    planTaskGridPaste('Nee\tonzin', kindEnv, { skipReadOnlyCells: true }).ok, true);
  const becomes = planTaskGridPaste('Ja\tonzin', kindEnv, { skipReadOnlyCells: true });
  eq('Wordt de taak in hetzelfde blok een mijlpaal, dan meldt de app een onleesbare mijlpaalsoort',
    becomes.ok ? 'geplakt' : becomes.errors.map(error => error.columnId), [kind]);
}

{
  const { last } = newRowPlan();
  S().setProject({ startDate: '2027-04-12', statusDate: '2027-04-05' });
  S().runCPM();
  useAppStore.setState({ isDirty: false });
  const env = newRowEnvironment({ rowKey: last, columnId: nrCompletion }, { columns: [nrCompletion, nrName] });
  const planned = planTaskGridPaste('50%\tVoorlopig ontwerp\r\n40%\tNieuw', env, { skipReadOnlyCells: true });
  const newIds = planned.ok ? planned.value.newTaskIds ?? [] : [];
  eq('Het blok maakt één nieuwe taak', newIds.length, 1);
  const historyBefore = S().historyEvents.length;
  const today = { progressEntry: { today: '2027-04-05' } };
  const first = planned.ok ? runGridMutationWithNewTasks([planned.value], newIds, NEW_NAME, today) : planned;
  const asked = first.ok ? [] : first.errors;
  eq('Een blok voorbij de laatste rij vraagt de werkelijke start van de bestaande en de nieuwe taak',
    asked.map(error => [error.code, error.taskId]), [['actualStartRequired', last], ['actualStartRequired', newIds[0]]]);
  eq('De vraag noemt de nieuwe taak bij de geplakte naam',
    planned.ok ? [...newRowNames(planned.value, NEW_NAME)] : [], [[newIds[0], 'Nieuw']]);
  const starts = asked.map((error): GridIntent => ({
    kind: 'cell-edit', taskId: error.taskId!, columnId: taskColumnId('task.time.actualStart'), route: 'task-progress',
    value: (error.value as { latest: string }).latest,
  }));
  const retried = planned.ok
    ? runGridMutationWithNewTasks([planned.value, ...starts], newIds, NEW_NAME, today)
    : planned;
  eq('Met de antwoorden slaagt het hele blok', retried.ok ? retried.value.length : retried.errors, 1);
  eq('Ook dan is het één stap in de geschiedenis', S().historyEvents.length, historyBefore + 1);
  const created = retried.ok ? retried.value[0] : '';
  eq('Beide taken hebben hun voortgang en een werkelijke start',
    [newRowCell(last, nrCompletion), newRowCell(created, nrCompletion), newRowCell(created, nrName),
      !!S().tasks.find(task => task.id === created)?.time.actualStart],
    ['50%', '40%', 'Nieuw', true]);
}

{
  newRowPlan();
  const cleared = planTaskGridClear(newRowEnvironment({ rowKey: GHOST_ROW_KEY, columnId: nrName }));
  eq('Wissen op de spookregel maakt geen taak en schrijft niets',
    cleared.ok ? [cleared.value.writes.length, 'newTaskIds' in cleared.value] : cleared.errors, [0, false]);
}

{
  const { phase } = newRowPlan();
  const result = runGridMutationWithNewTasks([{
    kind: 'cell-edit', taskId: GHOST_TASK_ID, columnId: nrName, route: 'task-field', value: 'Getypt',
  }], [GHOST_TASK_ID], NEW_NAME, TODAY);
  eq('Typen in de spookregel loopt door dezelfde aanmaak', result.ok ? newRowChildNames(phase).at(-1) : result.errors, 'Getypt');
  const typed = S().tasks.find(task => task.name === 'Getypt') as Task;
  const pasted = (() => {
    newRowPlan();
    const created = newRowPaste('Geplakt', newRowEnvironment({ rowKey: GHOST_ROW_KEY, columnId: nrName }));
    return S().tasks.find(task => 'created' in created && task.id === created.created?.[0]) as Task;
  })();
  const shape = (task: Task) => ({ ...task, id: '', name: '', wbsCode: '', globalId: '', parentId: '' });
  eq('Een geplakte taak is niet te onderscheiden van een getypte', shape(pasted), shape(typed));
}

}

if (diffs.length > 0) {
  console.error(`FAIL task-grid-clipboard: ${diffs.length}/${checks} afwijkingen`);
  for (const diff of diffs) console.error(`  - ${diff}`);
  process.exitCode = 1;
} else {
  console.log(`OK  task-grid-clipboard: ${checks}/${checks}`);
}
checkVoltooid();
