import './domStub';
import { useAppStore } from '@/state/appStore';
import { runGridMutation } from '@/state/gridTransaction';
import { computedFinish, computedStart, shownFinish } from '@/utils/taskDates';
import { readIFC } from '@/services/ifc/ifcReader';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { buildTaskColumnRegistry } from '@/engine/taskGrid/taskColumnRegistry';
import { buildTaskRelationIndex } from '@/engine/taskGrid/relationIndex';
import { taskColumnId } from '@/engine/taskGrid/fieldIds';
import { createTaskGridRowIndex } from '@/engine/taskGrid/rowIndex';
import { createEmptyGridSelection, updateGridSelection } from '@/engine/taskGrid/selection';
import { copyTaskGridSelection, planTaskGridPaste, type TaskGridClipboardEnvironment } from '@/engine/taskGrid/clipboard';
import { formatGridDateTime } from '@/engine/taskGrid/editors';
import type { Task } from '@/types/task';
import type { CellEditIntent, TaskColumnContext, TaskColumnId } from '@/types/taskGrid';
import { CPMSolver } from '@/engine/scheduler/CPMSolver';
import { createCheckKit } from './checkKit';

const { eq, finish } = createCheckKit();
const S = () => useAppStore.getState();
const taskOf = (id: string): Task => S().tasks.find(t => t.id === id)!;
const historyCount = () => S().historyEvents.length;
const noticeKeys = () => S().ui.notifications.map(n => (n as { messageKey?: string }).messageKey);

function reset(): void {
  S().newProject();
  S().setProject({ startDate: '2026-06-01' });
  useAppStore.setState(state => {
    state.historyEvents = [];
    state.nextHistorySequence = 1;
    state.ui.notifications = [];
  });
}

function leaf(name: string, days: number): string {
  const id = S().addTask({ name });
  S().updateTask(id, { time: { ...taskOf(id).time, scheduleDuration: days } });
  return id;
}

function settle(): void {
  S().runCPM();
  useAppStore.setState(state => {
    state.historyEvents = [];
    state.nextHistorySequence = 1;
    state.ui.notifications = [];
  });
}

function manualEdit(taskId: string, value: unknown): CellEditIntent {
  return { kind: 'cell-edit', taskId, columnId: 'task.manuallyScheduled' as CellEditIntent['columnId'], route: 'task-schedule', value };
}

{
  reset();
  const a = leaf('Fundering', 5);
  const b = leaf('Ruwbouw', 3);
  S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });
  settle();
  const autoStart = computedStart(taskOf(b));

  const on = S().setTasksManuallyScheduled([b], true);
  eq('aan: taak veranderd', on.changed, [b]);
  eq('aan: niets geweigerd', on.refused, []);
  eq('aan: vlag gezet', taskOf(b).manuallyScheduled, true);
  eq('aan: start vastgelegd op de berekende start', taskOf(b).time.scheduleStart, autoStart);
  eq('aan: planning verouderd', S().scheduleStale, true);
  eq('aan: één ongedaan-stap', historyCount(), 1);

  S().runCPM();
  eq('aan: berekenen houdt de balk op zijn plek', computedStart(taskOf(b)), autoStart);

  S().updateTask(a, { time: { ...taskOf(a).time, scheduleDuration: 10 } });
  S().runCPM();
  eq('aan: langere voorganger verschuift de handmatige taak niet', computedStart(taskOf(b)), autoStart);

  const again = S().setTasksManuallyScheduled([b], true);
  eq('aan op een handmatige taak: niets te doen', again.changed, []);

  settle();
  const off = S().setTasksManuallyScheduled([b], false);
  eq('uit: taak veranderd', off.changed, [b]);
  eq('uit: vlag weg', taskOf(b).manuallyScheduled, undefined);
  eq('uit: planning verouderd', S().scheduleStale, true);
  S().runCPM();
  eq('uit: de taak volgt de relatie weer', computedStart(taskOf(b)) > autoStart, true);

  S().undo();
  eq('ongedaan maken van uit: weer handmatig', taskOf(b).manuallyScheduled, true);
}

{
  reset();
  const c = leaf('Gevel', 4);
  const d = leaf('Dak', 2);
  const phase = leaf('Afbouw', 1);
  const child = leaf('Schilderwerk', 2);
  S().indentTasks([child]);
  const hammock = S().addTask({ name: 'Bouwkeet', isHammock: true });
  settle();
  eq('fixture: fase heeft een kind', taskOf(phase).childIds, [child]);

  const outcome = S().setTasksManuallyScheduled([c, d, phase, hammock], true);
  eq('selectie: bladtaken veranderd', outcome.changed, [c, d]);
  eq('selectie: fase en hamertaak geweigerd', outcome.refused.map(r => [r.id, r.refusal]), [[phase, 'summary'], [hammock, 'hammock']]);
  eq('selectie: één ongedaan-stap voor de hele selectie', historyCount(), 1);
  eq('selectie: geweigerde taken onaangeroerd', [taskOf(phase).manuallyScheduled, taskOf(hammock).manuallyScheduled], [undefined, undefined]);
  eq('selectie: een melding per reden', noticeKeys(), ['notifications.manualSchedulingRefusedSummary', 'notifications.manualSchedulingRefusedHammock']);

  S().undo();
  eq('selectie: ongedaan maken zet alles terug', [taskOf(c).manuallyScheduled, taskOf(d).manuallyScheduled], [undefined, undefined]);

  settle();
  S().updateTask(phase, { manuallyScheduled: true });
  eq('updateTask: fase blijft automatisch', taskOf(phase).manuallyScheduled, undefined);
  eq('updateTask: weigering gemeld', noticeKeys(), ['notifications.manualSchedulingRefusedSummary']);
  eq('updateTask: geweigerd maakt geen stap', historyCount(), 0);

  useAppStore.setState(state => {
    const t = state.tasks.find(x => x.id === phase)!;
    t.manuallyScheduled = true;
  });
  const offPhase = S().setTasksManuallyScheduled([phase], false);
  eq('uit mag altijd, ook op een ingelezen handmatige fase', offPhase.changed, [phase]);
  eq('uit op de fase: vlag weg', taskOf(phase).manuallyScheduled, undefined);
}

{
  reset();
  const e = leaf('Installaties', 6);
  const phase = leaf('Casco', 1);
  const child = leaf('Vloeren', 2);
  S().indentTasks([child]);
  settle();
  const autoStart = computedStart(taskOf(e));

  const result = runGridMutation([manualEdit(e, true)]);
  eq('raster: cel aan slaagt', result.ok, true);
  eq('raster: vlag gezet', taskOf(e).manuallyScheduled, true);
  eq('raster: start vastgelegd', taskOf(e).time.scheduleStart, autoStart);
  eq('raster: planning verouderd', S().scheduleStale, true);

  const refused = runGridMutation([manualEdit(phase, true)]);
  eq('raster: fase geweigerd', refused.ok, false);
  eq('raster: fase met eigen reden', refused.ok ? null : refused.errors[0]?.code, 'manualSchedulingSummary');
  eq('raster: fase blijft automatisch', taskOf(phase).manuallyScheduled, undefined);

  const back = runGridMutation([manualEdit(e, false)]);
  eq('raster: cel uit slaagt', back.ok, true);
  eq('raster: vlag weg', taskOf(e).manuallyScheduled, undefined);
}

function gridEnvironment(taskId: string, columnIds: readonly string[]): TaskGridClipboardEnvironment {
  const state = S();
  const task = taskOf(taskId);
  const columns = columnIds.map(id => taskColumnId(id));
  const descriptors = buildTaskColumnRegistry({
    projectId: state.project.id, activityCodeTypes: [], customFieldDefs: [], baselines: [],
  });
  const context: TaskColumnContext = {
    projectId: state.project.id,
    tasksById: new Map(state.tasks.map(candidate => [candidate.id, candidate])),
    relationIndex: buildTaskRelationIndex(state.tasks, state.sequences, state.cpmResult),
    assignmentsByTaskId: new Map(), resourcesById: new Map(), baselinesById: new Map(),
    scheduleStale: state.scheduleStale, effectiveHoursPerDay: () => 8,
  };
  const rowIndex = createTaskGridRowIndex([{ kind: 'task', rowKey: task.id, task, depth: 0, dimmed: false }]);
  let selection = updateGridSelection(createEmptyGridSelection(), { rowKey: task.id, columnId: columns[0] }, rowIndex, columns, 'replace');
  if (columns.length > 1) {
    selection = updateGridSelection(selection, { rowKey: task.id, columnId: columns[columns.length - 1] }, rowIndex, columns, 'extend');
  }
  return {
    selection, rowIndex, columns: columns as readonly TaskColumnId[],
    descriptors: new Map(descriptors.map(descriptor => [descriptor.id, descriptor])),
    context, dateNotation: 'dmy', booleanLabels: { true: 'Ja', false: 'Nee' },
  };
}

function paste(
  text: string, taskId: string, columnIds: readonly string[], skipReadOnlyCells = false,
): { planned: boolean; committed: boolean } {
  const planned = planTaskGridPaste(text, gridEnvironment(taskId, columnIds), { skipReadOnlyCells });
  if (!planned.ok) return { planned: false, committed: false };
  return { planned: true, committed: runGridMutation([planned.value]).ok };
}

const guidanceOf = (task: Task) => ({
  anchor: task.timephasedStartAnchor, floor: task.timephasedFinishFloor, walks: task.timephasedDurationWalks?.length ?? 0,
});

{
  reset();
  const a = leaf('Grondwerk', 5);
  const b = leaf('Heien', 3);
  S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });
  settle();
  const guidance = { anchor: '2026-06-08T08:00', floor: '2026-06-12T17:00', walks: 1 };
  const withGuidance = (id: string) => useAppStore.setState(state => {
    const t = state.tasks.find(x => x.id === id)!;
    t.timephasedStartAnchor = guidance.anchor;
    t.timephasedFinishFloor = guidance.floor;
    t.timephasedDurationWalks = [{ anchor: guidance.anchor, resourceCalendarId: 'standaard', workMinutes: 480 }];
  });
  withGuidance(b);
  eq('sturing: berekende start wijkt af van het planningsanker', computedStart(taskOf(b)) !== taskOf(b).time.scheduleStart, true);
  const pinned = { start: computedStart(taskOf(b)), finish: computedFinish(taskOf(b)) };

  S().setTasksManuallyScheduled([b], true);
  eq('sturing: aanzetten legt de berekende datums vast', [taskOf(b).time.scheduleStart, taskOf(b).time.scheduleFinish], [pinned.start, pinned.finish]);
  eq('sturing: aanzetten bewaart het startanker, de eindvloer en de duurwandelingen', guidanceOf(taskOf(b)), guidance);

  const reopened = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly'))).tasks.find(t => t.name === 'Heien')!;
  eq('sturing: IFC-heen-en-terug houdt de vlag', reopened.manuallyScheduled, true);
  eq('sturing: IFC-heen-en-terug houdt het venster', [reopened.timephasedStartAnchor, reopened.timephasedFinishFloor], [guidance.anchor, guidance.floor]);

  S().setTasksManuallyScheduled([b], false);
  eq('sturing: uitzetten vindt de sturing terug', guidanceOf(taskOf(b)), guidance);

  S().updateTask(b, { manuallyScheduled: true });
  eq('sturing: paneelroute bewaart de sturing', guidanceOf(taskOf(b)), guidance);
  S().updateTask(b, { manuallyScheduled: undefined });

  const grid = runGridMutation([manualEdit(b, true)]);
  eq('sturing: rastercel aan slaagt', grid.ok, true);
  eq('sturing: rastercel bewaart de sturing', guidanceOf(taskOf(b)), guidance);

  S().updateTask(b, { time: { ...taskOf(b).time, scheduleFinish: '2026-06-19T17:00' } });
  eq('sturing: een echte einddatumbewerking ruimt het venster nog op', [taskOf(b).timephasedStartAnchor, taskOf(b).timephasedFinishFloor], [undefined, undefined]);
}

{
  reset();
  const auto = leaf('Kozijnen', 2);
  const manual = leaf('Glas', 2);
  settle();
  S().setTasksManuallyScheduled([manual], true);
  settle();

  const copied = copyTaskGridSelection(gridEnvironment(auto, ['task.description', 'task.manuallyScheduled']));
  eq('plakken: automatisch kopieert als expliciet nee', copied.ok ? copied.value.split('\t')[1] : copied.errors, 'Nee');
  S().updateTask(auto, { description: 'Gekopieerd' });
  const copiedAgain = copyTaskGridSelection(gridEnvironment(auto, ['task.description', 'task.manuallyScheduled']));
  const pasted = paste(copiedAgain.ok ? copiedAgain.value : '', manual, ['task.description', 'task.manuallyScheduled']);
  eq('plakken: rij van een automatische taak op een handmatige slaagt', pasted, { planned: true, committed: true });
  eq('plakken: omschrijving overgenomen', taskOf(manual).description, 'Gekopieerd');
  eq('plakken: de taak wordt automatisch', taskOf(manual).manuallyScheduled, undefined);

  S().setTasksManuallyScheduled([manual], true);
  settle();
  const blank = paste('Leeg\t', manual, ['task.description', 'task.manuallyScheduled']);
  eq('plakken: een lege handmatig-cel breekt het plakken niet af', blank, { planned: true, committed: true });
  eq('plakken: leeg betekent automatisch', taskOf(manual).manuallyScheduled, undefined);
}

{
  reset();
  const a = leaf('Stelwerk', 4);
  const b = leaf('Afmontage', 3);
  S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });
  settle();
  const newStart = '2026-06-22T08:00';
  const newFinish = '2026-06-26T17:00';
  const fmt = (iso: string) => formatGridDateTime(iso, 'dmy', '24h');
  const columns = ['task.time.scheduleStart', 'task.manuallyScheduled', 'task.time.scheduleFinish'];
  const pasted = paste(`${fmt(newStart)}\tJa\t${fmt(newFinish)}`, b, columns);
  eq('plakken met datums: slaagt', pasted, { planned: true, committed: true });
  eq('plakken met datums: handmatig', taskOf(b).manuallyScheduled, true);
  eq('plakken met datums: geplakte start blijft staan', taskOf(b).time.scheduleStart, newStart);
  eq('plakken met datums: geplakt einde ontgrendeld en geschreven', taskOf(b).time.scheduleFinish, newFinish);
  S().runCPM();
  eq('plakken met datums: na berekenen op de geplakte plek', [computedStart(taskOf(b)), computedFinish(taskOf(b))], [newStart, newFinish]);

  S().undo();
  S().undo();
  settle();
  const reversed = paste(`Ja\t${fmt(newStart)}`, b, ['task.manuallyScheduled', 'task.time.scheduleStart']);
  eq('plakken met datums: omgekeerde kolomvolgorde slaagt', reversed, { planned: true, committed: true });
  eq('plakken met datums: omgekeerde volgorde houdt dezelfde start', taskOf(b).time.scheduleStart, newStart);
}

{
  reset();
  const site = leaf('Bouwplaats inrichten', 5);
  settle();
  const floor = '2026-12-31T17:00';
  useAppStore.setState(state => { state.tasks.find(t => t.id === site)!.timephasedFinishFloor = floor; });
  S().setTasksManuallyScheduled([site], true);
  settle();
  const pinnedFinish = taskOf(site).time.scheduleFinish;
  const fmt = (iso: string) => formatGridDateTime(iso, 'dmy', '24h');
  const pasted = paste(`Nee\t${fmt('2027-01-08T17:00')}`, site, ['task.manuallyScheduled', 'task.time.scheduleFinish'], true);
  eq('plakken automatisch met gepland einde: slaagt', pasted, { planned: true, committed: true });
  eq('plakken automatisch met gepland einde: de taak wordt automatisch', taskOf(site).manuallyScheduled, undefined);
  eq('plakken automatisch met gepland einde: het einde is na de wissel alleen-lezen en blijft staan', taskOf(site).time.scheduleFinish, pinnedFinish);
  eq('plakken automatisch met gepland einde: de ingelezen eindvloer blijft', taskOf(site).timephasedFinishFloor, floor);
  eq('plakken automatisch met gepland einde: overgeslagen cel gemeld', noticeKeys().includes('notifications.pasteSkippedReadOnly'), true);
  const reopened = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly'))).tasks.find(t => t.name === 'Bouwplaats inrichten')!;
  eq('plakken automatisch met gepland einde: eindvloer overleeft opslaan en heropenen', reopened.timephasedFinishFloor, floor);

  S().setTasksManuallyScheduled([site], true);
  settle();
  const strict = runGridMutation([
    manualEdit(site, false),
    { kind: 'cell-edit', taskId: site, columnId: 'task.time.scheduleFinish' as CellEditIntent['columnId'], route: 'task-schedule', value: '2027-01-08T17:00' },
  ]);
  eq('celbewerking automatisch met gepland einde: geweigerd', strict.ok ? null : strict.errors[0]?.code, 'scheduleFinishNotManual');
  eq('celbewerking automatisch met gepland einde: taak blijft handmatig met haar vloer', [taskOf(site).manuallyScheduled, taskOf(site).timephasedFinishFloor], [true, floor]);
}

{
  reset();
  const a = leaf('Kanaalplaat', 5);
  const b = leaf('Druklaag', 3);
  S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });
  settle();
  const stored = { start: '2026-06-01T08:00', finish: '2026-06-05T17:00' };
  useAppStore.setState(state => {
    const t = state.tasks.find(x => x.id === b)!;
    t.time.scheduleStart = stored.start;
    t.time.scheduleFinish = stored.finish;
  });
  S().runCPM();
  settle();
  eq('plakken handmatig met de opgeslagen datums: berekend wijkt af', computedStart(taskOf(b)) !== stored.start, true);
  const fmt = (iso: string) => formatGridDateTime(iso, 'dmy', '24h');
  const pasted = paste(`${fmt(stored.start)}\tJa\t${fmt(stored.finish)}`, b,
    ['task.time.scheduleStart', 'task.manuallyScheduled', 'task.time.scheduleFinish']);
  eq('plakken handmatig met de opgeslagen datums: slaagt', pasted, { planned: true, committed: true });
  eq('plakken handmatig met de opgeslagen datums: handmatig op de geplakte datums',
    [taskOf(b).manuallyScheduled, taskOf(b).time.scheduleStart, taskOf(b).time.scheduleFinish], [true, stored.start, stored.finish]);
  S().runCPM();
  eq('plakken handmatig met de opgeslagen datums: na berekenen op de geplakte plek',
    [computedStart(taskOf(b)), computedFinish(taskOf(b))], [stored.start, stored.finish]);
}

{
  reset();
  const phase = leaf('Gevelbekleding', 3);
  const child = leaf('Regelwerk', 10);
  S().setTasksManuallyScheduled([phase], true);
  settle();
  S().indentTasks([child]);
  eq('fase door inspringen: krijgt een kind', taskOf(phase).childIds, [child]);
  eq('fase door inspringen: handmatig vervalt', taskOf(phase).manuallyScheduled, undefined);
  eq('fase door inspringen: melding', noticeKeys().includes('notifications.manualSchedulingClearedOnPhase'), true);
  eq('fase door inspringen: één ongedaan-stap', historyCount(), 1);
  S().undo();
  eq('fase door inspringen: ongedaan maken zet handmatig terug', [taskOf(phase).manuallyScheduled, taskOf(phase).childIds], [true, []]);
  S().redo();
  S().runCPM();
  eq('fase door inspringen: fase eindigt met haar kind', computedFinish(taskOf(phase)), computedFinish(taskOf(child)));

  const other = leaf('Plinten', 2);
  S().setTasksManuallyScheduled([other], true);
  settle();
  const added = S().addTask({ name: 'Isolatie', parentId: other });
  eq('fase door toevoegen: kind toegevoegd', taskOf(other).childIds, [added]);
  eq('fase door toevoegen: handmatig vervalt', taskOf(other).manuallyScheduled, undefined);

  reset();
  const hammock = leaf('Steiger', 2);
  S().setTasksManuallyScheduled([hammock], true);
  settle();
  S().updateTask(hammock, { isHammock: true });
  eq('hamertaak via updateTask: hamertaak', taskOf(hammock).isHammock, true);
  eq('hamertaak via updateTask: handmatig vervalt', taskOf(hammock).manuallyScheduled, undefined);
  eq('hamertaak via updateTask: één stap', historyCount(), 1);

  const gridHammock = leaf('Bouwlift', 2);
  S().setTasksManuallyScheduled([gridHammock], true);
  settle();
  const viaGrid = runGridMutation([{ kind: 'cell-edit', taskId: gridHammock, columnId: 'task.isHammock' as CellEditIntent['columnId'], route: 'task-hammock', value: true }]);
  eq('hamertaak via raster: slaagt', viaGrid.ok, true);
  eq('hamertaak via raster: handmatig vervalt', [taskOf(gridHammock).isHammock, taskOf(gridHammock).manuallyScheduled], [true, undefined]);

  const both = leaf('Bouwweg', 2);
  settle();
  S().updateTask(both, { isHammock: true, manuallyScheduled: true });
  eq('hamertaak en handmatig tegelijk: handmatig geweigerd', [taskOf(both).isHammock, taskOf(both).manuallyScheduled], [undefined, undefined]);
}

{
  reset();
  const wbs = S().addTask({ name: 'WBS-kop' });
  useAppStore.setState(state => { state.tasks.find(t => t.id === wbs)!.isSummary = true; });
  settle();
  const outcome = S().setTasksManuallyScheduled([wbs], true);
  eq('lege samenvattingsrij: geweigerd als samenvatting', outcome.refused.map(r => r.refusal), ['summary']);
  eq('lege samenvattingsrij: blijft automatisch', taskOf(wbs).manuallyScheduled, undefined);
}

{
  reset();
  const leafTask = leaf('Schoorsteen', 2);
  settle();
  S().updateTask(leafTask, { isSummary: true, manuallyScheduled: true });
  eq('extensie: samenvatting en handmatig tegelijk geweigerd', [taskOf(leafTask).isSummary, taskOf(leafTask).manuallyScheduled], [undefined, undefined]);
  eq('extensie: weigering gemeld als samenvatting', noticeKeys().includes('notifications.manualSchedulingRefusedSummary'), true);

  const manualLeaf = leaf('Dakkapel', 2);
  S().setTasksManuallyScheduled([manualLeaf], true);
  settle();
  S().updateTask(manualLeaf, { isSummary: true });
  eq('extensie: handmatige taak samenvatting maken zet handmatig uit', [taskOf(manualLeaf).isSummary, taskOf(manualLeaf).manuallyScheduled], [true, undefined]);

  const manualHammock = leaf('Bouwhek', 2);
  S().setTasksManuallyScheduled([manualHammock], true);
  settle();
  S().updateTask(manualHammock, { isHammock: true, manuallyScheduled: true });
  eq('extensie: hamertaak met expliciet handmatig op een handmatige taak geweigerd',
    [taskOf(manualHammock).isHammock, taskOf(manualHammock).manuallyScheduled], [undefined, true]);

  const imported = leaf('Ingelezen fase', 2);
  useAppStore.setState(state => {
    const t = state.tasks.find(x => x.id === imported)!;
    t.isSummary = true;
    t.manuallyScheduled = true;
  });
  settle();
  S().updateTask(imported, { name: 'Ingelezen fase (hernoemd)' });
  eq('ingelezen handmatige fase: andere bewerking laat de modus staan', [taskOf(imported).name, taskOf(imported).manuallyScheduled], ['Ingelezen fase (hernoemd)', true]);
  S().updateTask(imported, { manuallyScheduled: undefined });
  eq('ingelezen handmatige fase: automatisch zetten mag', taskOf(imported).manuallyScheduled, undefined);
}

{
  reset();
  const m = leaf('Kozijnen leveren', 5);
  settle();
  S().setTasksManuallyScheduled([m], true);
  settle();
  const span = () => [computedStart(taskOf(m)), computedFinish(taskOf(m)), taskOf(m).time.scheduleDuration];
  const edit = (columnId: string, value: unknown): boolean => runGridMutation([{
    kind: 'cell-edit', taskId: m, columnId: columnId as CellEditIntent['columnId'], route: 'task-schedule', value,
  }]).ok;
  eq('handmatig: uitgangspunt maandag tot en met vrijdag, vijf dagen', span(), ['2026-06-01T07:00', '2026-06-05T16:00', 5]);
  edit('task.time.finish', '2026-06-03T16:00');
  settle();
  eq('handmatig: een getypt einde maakt de duur korter', span(), ['2026-06-01T07:00', '2026-06-03T16:00', 3]);
  paste('09.06.26', m, ['task.time.finish']);
  settle();
  eq('handmatig: een geplakt einde maakt de duur langer', span(), ['2026-06-01T07:00', '2026-06-09T16:00', 7]);
  edit('task.time.scheduleFinish', '2026-06-04T16:00');
  settle();
  eq('handmatig: het geplande einde telt net zo', span(), ['2026-06-01T07:00', '2026-06-04T16:00', 4]);
  edit('task.time.scheduleDuration', 960);
  settle();
  eq('handmatig: een kortere duur haalt het einde naar voren', span(), ['2026-06-01T07:00', '2026-06-02T16:00', 2]);
  edit('task.time.scheduleStart', '2026-06-08T07:00');
  settle();
  eq('handmatig: een later begin neemt het einde mee en houdt de duur', span(), ['2026-06-08T07:00', '2026-06-09T16:00', 2]);
  S().updateTask(m, { time: { ...taskOf(m).time, scheduleDuration: 3 } });
  settle();
  eq('handmatig: de duur in het paneel verplaatst het einde ook', span(), ['2026-06-08T07:00', '2026-06-10T16:00', 3]);
  S().setTasksManuallyScheduled([m], false);
  settle();
  eq('handmatig: weer automatisch blijft de taak waar ze stond', span(), ['2026-06-08T07:00', '2026-06-10T16:00', 3]);
}

{
  const fmt = (iso: string) => formatGridDateTime(iso, 'dmy', '24h');
  const manualTask = (days: number): string => {
    reset();
    const id = leaf('Gevel', days);
    settle();
    S().setTasksManuallyScheduled([id], true);
    settle();
    return id;
  };
  const span = (id: string) => [taskOf(id).time.scheduleStart, taskOf(id).time.scheduleFinish, taskOf(id).time.scheduleDuration];
  const row = (id: string, cells: readonly (readonly [string, unknown])[]) => runGridMutation([{
    kind: 'paste',
    writes: cells.map(([columnId, value]) => ({
      kind: 'cell-edit' as const, taskId: id, columnId: columnId as CellEditIntent['columnId'],
      route: (['task.time.actualFinish', 'task.time.completion'].includes(columnId) ? 'task-progress' : 'task-schedule') as CellEditIntent['route'], value,
    })),
  }]);
  const failed = (result: ReturnType<typeof row>) => result.ok ? 'ok' : result.errors[0]?.code;

  const sixHours = [{ start: 360, end: 720 }];
  const morning = (): string => {
    S().addCalendar({
      name: 'Ochtend', description: '', workDays: [1, 2, 3, 4, 5], workStartHour: 6, workEndHour: 12,
      hoursPerDay: 6, holidays: [],
      workTime: { byWeekday: { 1: sixHours, 2: sixHours, 3: sixHours, 4: sixHours, 5: sixHours, 6: [], 7: [] } },
    });
    return S().calendars.find(c => c.name === 'Ochtend')!.id;
  };
  const staffed = (): { id: string; calendar: string } => {
    const id = manualTask(4);
    const worker = S().addResource({ name: 'Timmerman', type: 'LABOR', description: '', maxUnits: 1 });
    S().assignResource(id, worker, 1);
    S().updateTask(id, { workRule: 'FIXED_RATE' });
    settle();
    return { id, calendar: morning() };
  };
  const viaPanel = staffed();
  S().setTaskCalendar(viaPanel.id, viaPanel.calendar);
  const panel = span(viaPanel.id);
  const viaGrid = staffed();
  row(viaGrid.id, [['task.calendarId', viaGrid.calendar]]);
  eq('handmatig 1: een andere kalender in de tabel geeft hetzelfde einde en dezelfde duur als in het paneel',
    span(viaGrid.id), panel);
  eq('handmatig 1: de duur volgt de werkregel en het einde volgt de duur', panel[2] !== 4 && panel[1] !== '2026-06-04T16:00', true);

  reset();
  const auto = leaf('Kozijnen', 5);
  settle();
  row(auto, [['task.manuallyScheduled', true], ['task.time.scheduleDuration', 1440]]);
  eq('handmatig 2: handmatig en een duur in één rij', span(auto), ['2026-06-01T07:00', '2026-06-03T16:00', 3]);
  reset();
  const auto2 = leaf('Kozijnen', 5);
  settle();
  row(auto2, [['task.manuallyScheduled', true], ['task.time.scheduleStart', '2026-06-08T07:00']]);
  eq('handmatig 2: handmatig en een begin in één rij', span(auto2), ['2026-06-08T07:00', '2026-06-12T16:00', 5]);

  let id = manualTask(5);
  paste(`${fmt('2026-06-10T16:00')}\t${fmt('2026-06-08T07:00')}`, id, ['task.time.scheduleFinish', 'task.time.scheduleStart']);
  eq('handmatig 3: gepland einde vóór gepland begin in de rij', span(id), ['2026-06-08T07:00', '2026-06-10T16:00', 3]);
  id = manualTask(5);
  paste(`${fmt('2026-06-08T07:00')}\t${fmt('2026-06-10T16:00')}`, id, ['task.time.scheduleStart', 'task.time.scheduleFinish']);
  eq('handmatig 3: gepland begin vóór gepland einde in de rij', span(id), ['2026-06-08T07:00', '2026-06-10T16:00', 3]);
  id = manualTask(5);
  paste(`${fmt('2026-06-03T07:00')}\t${fmt('2026-06-05T16:00')}`, id, ['task.time.scheduleStart', 'task.time.scheduleFinish']);
  eq('handmatig 3: een ongewijzigd gepland einde naast een nieuw begin blijft staan', span(id), ['2026-06-03T07:00', '2026-06-05T16:00', 3]);

  id = manualTask(5);
  row(id, [['task.time.finish', '2026-06-03T16:00'], ['task.time.scheduleDuration', 1920]]);
  eq('handmatig 4: een einde wint van een duur erachter', span(id), ['2026-06-01T07:00', '2026-06-03T16:00', 3]);
  id = manualTask(5);
  row(id, [['task.time.scheduleDuration', 1920], ['task.time.finish', '2026-06-03T16:00']]);
  eq('handmatig 4: een einde wint van een duur ervoor', span(id), ['2026-06-01T07:00', '2026-06-03T16:00', 3]);

  id = manualTask(1);
  row(id, [['task.time.durationType', 'ELAPSEDTIME']]);
  row(id, [['task.time.finish', '2026-06-01T07:30']]);
  settle();
  row(id, [['task.time.scheduleStart', '2026-06-02T07:00']]);
  settle();
  eq('handmatig 5: kalendertijd van een half uur blijft een half uur na verplaatsen',
    [taskOf(id).time.scheduleStart, taskOf(id).time.scheduleFinish], ['2026-06-02T07:00', '2026-06-02T07:30']);

  id = manualTask(5);
  useAppStore.setState(state => {
    const done = state.tasks.find(t => t.id === id)!;
    done.status = 'COMPLETED';
    Object.assign(done.time, { actualStart: '2026-06-01T07:00', actualFinish: '2026-06-05T16:00', completion: 1 });
  });
  const corrected = row(id, [['task.time.scheduleFinish', '2026-06-04T16:00']]);
  eq('handmatig 7: een afgeronde taak houdt haar gepland einde bewerkbaar',
    [failed(corrected), taskOf(id).time.scheduleFinish, taskOf(id).time.actualFinish], ['ok', '2026-06-04T16:00', '2026-06-05T16:00']);

  const hourSpan = (taskId: string) => [taskOf(taskId).time.scheduleStart, taskOf(taskId).time.scheduleFinish,
    taskOf(taskId).time.durationUnit, taskOf(taskId).time.durationMinutes];
  id = manualTask(5);
  row(id, [['task.time.durationUnit', 'hours']]);
  eq('handmatig eenheid: omzetten naar uren houdt begin en einde', hourSpan(id),
    ['2026-06-01T07:00', '2026-06-05T16:00', 'hours', 2400]);
  id = manualTask(5);
  S().setTasksDurationUnit([id], 'hours');
  eq('handmatig eenheid: omzetten via de selectie houdt begin en einde', hourSpan(id),
    ['2026-06-01T07:00', '2026-06-05T16:00', 'hours', 2400]);
  id = manualTask(5);
  row(id, [['task.time.durationUnit', 'hours'], ['task.time.scheduleStart', '2026-06-08T07:00']]);
  eq('handmatig eenheid: een nieuw begin na het omzetten schuift het einde mee', hourSpan(id),
    ['2026-06-08T07:00', '2026-06-12T16:00', 'hours', 2400]);
  id = manualTask(5);
  row(id, [['task.time.scheduleDuration', 1440], ['task.time.durationUnit', 'hours']]);
  eq('handmatig eenheid: een duur vóór het omzetten schuift het einde, het omzetten niet', hourSpan(id),
    ['2026-06-01T07:00', '2026-06-03T16:00', 'hours', 1440]);
  id = manualTask(5);
  row(id, [['task.time.finish', '2026-06-03T16:00'], ['task.time.durationUnit', 'hours'], ['task.time.scheduleStart', '2026-06-02T07:00']]);
  eq('handmatig eenheid: een einde vóór het omzetten meet vanaf het laatste begin', hourSpan(id),
    ['2026-06-02T07:00', '2026-06-03T16:00', 'hours', 960]);
  id = manualTask(5);
  row(id, [['task.time.scheduleStart', '2026-06-03T07:00'], ['task.time.durationUnit', 'hours'], ['task.time.scheduleFinish', '2026-06-05T16:00']]);
  eq('handmatig eenheid: een ongewijzigd einde naast een nieuw begin blijft staan', hourSpan(id),
    ['2026-06-03T07:00', '2026-06-05T16:00', 'hours', 1440]);

  id = manualTask(5);
  const eight = [{ start: 420, end: 900 }];
  S().addCalendar({
    name: 'Korte vrijdag', description: '', workDays: [1, 2, 3, 4, 5], workStartHour: 7, workEndHour: 15,
    hoursPerDay: 8, holidays: [],
    workTime: { byWeekday: { 1: eight, 2: eight, 3: eight, 4: eight, 5: [{ start: 420, end: 720 }], 6: [], 7: [] } },
  });
  row(id, [['task.calendarId', S().calendars.find(c => c.name === 'Korte vrijdag')!.id], ['task.time.durationUnit', 'hours']]);
  row(id, [['task.time.finish', '2026-06-05T12:00']]);
  settle();
  const daysBack = row(id, [['task.time.durationUnit', 'days']]);
  eq('handmatig eenheid: terug naar dagen in de dagenmaat houdt het einde op een korte vrijdag',
    [failed(daysBack), S().project.schedulingProfile ?? 'ops', taskOf(id).time.scheduleStart, taskOf(id).time.scheduleFinish,
      taskOf(id).time.durationUnit, taskOf(id).time.scheduleDuration],
    ['ok', 'ops', '2026-06-01T07:00', '2026-06-05T12:00', 'days', 5]);

  const progressOf = (taskId: string) => {
    const time = taskOf(taskId).time;
    return [time.scheduleStart, time.scheduleFinish, time.scheduleDuration, Number(time.completion.toFixed(4)),
      time.remainingTime === undefined ? undefined : Number(time.remainingTime.toFixed(4))];
  };
  const halfDone = (): string => {
    const started = manualTask(5);
    S().setProject({ statusDate: '2026-06-03' });
    row(started, [['task.time.completion', 0.5]]);
    settle();
    return started;
  };
  for (const pasted of [1440, 480]) {
    id = halfDone();
    const result = row(id, [['task.time.finish', '2026-06-04T16:00'], ['task.time.scheduleDuration', pasted]]);
    eq(`handmatig r2-1: een einde wint van ${pasted / 480}d en houdt het gedane werk`, [failed(result), ...progressOf(id)],
      ['ok', '2026-06-01T07:00', '2026-06-04T16:00', 4, 0.625, 1.5]);
  }

  for (const completion of [0.5, 1]) {
    id = manualTask(5);
    S().setProject({ statusDate: '2026-06-05' });
    const result = row(id, [['task.time.finish', '2026-06-03T16:00'], ['task.time.completion', completion]]);
    eq(`handmatig r2-2: einde en ${completion * 100}% in één rij rekenen met de nieuwe duur`,
      [failed(result), taskOf(id).time.scheduleFinish, taskOf(id).time.scheduleDuration, taskOf(id).time.remainingTime],
      ['ok', '2026-06-03T16:00', 3, completion === 1 ? 0 : 1.5]);
  }

  for (const order of ['einde eerst', 'eenheid eerst'] as const) {
    id = manualTask(5);
    useAppStore.setState(state => {
      const done = state.tasks.find(t => t.id === id)!;
      done.status = 'COMPLETED';
      Object.assign(done.time, { actualStart: '2026-06-01T07:00', actualFinish: '2026-06-05T16:00', completion: 1 });
    });
    const cells: [string, unknown][] = [['task.time.scheduleFinish', '2026-06-04T16:00'], ['task.time.durationUnit', 'hours']];
    const result = row(id, order === 'einde eerst' ? cells : [...cells].reverse());
    eq(`handmatig r2-3: een gepland einde op een voltooide taak overleeft het omzetten (${order})`,
      [failed(result), taskOf(id).time.scheduleFinish, taskOf(id).time.durationUnit, taskOf(id).time.actualFinish],
      ['ok', '2026-06-04T16:00', 'hours', '2026-06-05T16:00']);
  }

  const fridayTask = (): string => {
    const friday = manualTask(1);
    S().addCalendar({
      name: 'Korte vrijdag', description: '', workDays: [1, 2, 3, 4, 5], workStartHour: 7, workEndHour: 15,
      hoursPerDay: 8, holidays: [],
      workTime: { byWeekday: { 1: eight, 2: eight, 3: eight, 4: eight, 5: [{ start: 420, end: 720 }], 6: [], 7: [] } },
    });
    row(friday, [['task.calendarId', S().calendars.find(c => c.name === 'Korte vrijdag')!.id]]);
    settle();
    return friday;
  };
  const together = fridayTask();
  row(together, [['task.time.scheduleStart', '2026-06-05T07:00'], ['task.time.durationUnit', 'hours']]);
  const inOneRow = hourSpan(together);
  const apart = fridayTask();
  row(apart, [['task.time.scheduleStart', '2026-06-05T07:00']]);
  row(apart, [['task.time.durationUnit', 'hours']]);
  eq('handmatig r2-4: begin en eenheid in één rij geven hetzelfde als na elkaar', inOneRow, hourSpan(apart));
  eq('handmatig r2-4: de korte vrijdag duurt vijf uur', inOneRow, ['2026-06-05T07:00', '2026-06-05T12:00', 'hours', 300]);

  id = manualTask(5);
  row(id, [['task.time.scheduleDuration', 1440]]);
  const shown = shownFinish(taskOf(id));
  const confirmed = row(id, [['task.time.finish', shown]]);
  eq('handmatig r2-5: het getoonde einde bevestigen verandert niets', [failed(confirmed), ...span(id)],
    ['ok', '2026-06-01T07:00', '2026-06-03T16:00', 3]);

  for (const column of ['task.time.scheduleFinish', 'task.time.finish'] as const) {
    id = manualTask(5);
    const done = paste(`${fmt('2026-06-05T16:00')}\t3`, id, [column, 'task.time.scheduleDuration']);
    eq(`handmatig r2-6: een ongewijzigd ${column === 'task.time.finish' ? 'einde' : 'gepland einde'} wint van een geplakte duur`,
      [done.committed, ...span(id)], [true, '2026-06-01T07:00', '2026-06-05T16:00', 5]);
  }

  const floored = (): { id: string; calendar: string } => {
    const made = staffed();
    useAppStore.setState(state => { state.tasks.find(t => t.id === made.id)!.timephasedFinishFloor = '2026-06-08T12:00'; });
    return made;
  };
  const viaPanelFloor = floored();
  S().setTaskCalendar(viaPanelFloor.id, viaPanelFloor.calendar);
  const panelFloor = span(viaPanelFloor.id);
  const viaGridFloor = floored();
  row(viaGridFloor.id, [['task.calendarId', viaGridFloor.calendar]]);
  eq('handmatig r2-7: met ingelezen sturing geeft een kalender in de tabel hetzelfde als in het paneel',
    span(viaGridFloor.id), panelFloor);

  id = halfDone();
  row(id, [['task.time.scheduleDuration', 1440], ['task.time.finish', '2026-06-05T16:00'], ['task.time.completion', 0.4]]);
  eq('handmatig combinatie: duur, einde en voortgang in één rij', progressOf(id),
    ['2026-06-01T07:00', '2026-06-05T16:00', 5, 0.4, 3]);
  id = manualTask(5);
  row(id, [['task.time.finish', '2026-06-04T16:00'], ['task.time.durationUnit', 'hours'], ['task.time.scheduleFinish', '2026-06-03T16:00']]);
  eq('handmatig combinatie: twee einden met een eenheid ertussen, het laatste wint', hourSpan(id),
    ['2026-06-01T07:00', '2026-06-03T16:00', 'hours', 1440]);
  id = manualTask(5);
  row(id, [['task.time.finish', '2026-06-04T16:00'], ['task.time.scheduleFinish', '2026-06-05T16:00']]);
  eq('handmatig combinatie: een gewijzigd einde wint van een ongewijzigd gepland einde', span(id),
    ['2026-06-01T07:00', '2026-06-04T16:00', 4]);
  settle();
  eq('handmatig combinatie: berekenen laat het handmatige einde staan', span(id), ['2026-06-01T07:00', '2026-06-04T16:00', 4]);

  for (const column of ['task.time.finish', 'task.time.scheduleFinish'] as const) {
    id = manualTask(5);
    const result = row(id, [['task.calendarId', morning()], [column, '2026-06-05T16:00']]);
    eq(`handmatig r3-1: een ongewijzigd einde naast een andere kalender blijft staan (${column})`,
      [failed(result), taskOf(id).time.scheduleStart, taskOf(id).time.scheduleFinish], ['ok', '2026-06-01T07:00', '2026-06-05T16:00']);
  }

  id = manualTask(5);
  S().setProject({ statusDate: '2026-06-05' });
  row(id, [['task.time.completion', 1]]);
  settle();
  const reopened = row(id, [['task.time.scheduleFinish', '2026-06-03T16:00'], ['task.time.completion', 0.5]]);
  eq('handmatig r3-2: een voltooide taak heropenen met een nieuw gepland einde meet de duur',
    [failed(reopened), ...progressOf(id), taskOf(id).time.actualFinish],
    ['ok', '2026-06-01T07:00', '2026-06-03T16:00', 3, 0.5, 1.5, undefined]);

  id = halfDone();
  const lowered = row(id, [['task.time.scheduleFinish', '2026-06-02T16:00'], ['task.time.completion', 0.25]]);
  eq('handmatig r3-3: een einde met een lager percentage in dezelfde rij wordt niet geweigerd',
    [failed(lowered), ...progressOf(id)], ['ok', '2026-06-01T07:00', '2026-06-02T16:00', 2, 0.25, 1.5]);

  for (const column of ['task.time.finish', 'task.time.scheduleFinish'] as const) {
    reset();
    id = leaf('Gesplitst', 2);
    S().setTaskSplits(id, [{ kind: 'work', minutes: 480 }, { kind: 'gap', minutes: 480, source: 'user' }, { kind: 'work', minutes: 480 }]);
    S().setTasksManuallyScheduled([id], true);
    settle();
    const finishBefore = taskOf(id).time.scheduleFinish;
    const converted = row(id, [[column, finishBefore], ['task.time.durationUnit', 'hours']]);
    eq(`handmatig r3-4: een ongewijzigd einde naast alleen een eenheid zet gewoon om (${column})`,
      [failed(converted), taskOf(id).time.durationUnit, taskOf(id).time.durationMinutes, taskOf(id).time.scheduleFinish,
        taskOf(id).splitGaps?.length], ['ok', 'hours', 960, finishBefore, 1]);
  }

  id = manualTask(5);
  const automatic = row(id, [['task.manuallyScheduled', undefined], ['task.time.finish', '2026-06-04T16:00'],
    ['task.time.scheduleDuration', 960]]);
  eq('handmatig r3-5: een lege handmatig-cel maakt de rij automatisch en de geplakte duur blijft',
    [failed(automatic), taskOf(id).manuallyScheduled, taskOf(id).time.scheduleDuration], ['ok', undefined, 2]);

  reset();
  const many = Array.from({ length: 80 }, (_, n) => leaf(`Taak ${n + 1}`, 2));
  S().setTasksManuallyScheduled(many, true);
  settle();
  const solve = CPMSolver.prototype.solve;
  let solves = 0;
  CPMSolver.prototype.solve = function countedSolve(this: CPMSolver) {
    solves++;
    return solve.call(this);
  };
  const renamed = runGridMutation([{
    kind: 'paste',
    writes: many.flatMap(taskId => [
      { kind: 'cell-edit' as const, taskId, columnId: 'task.name' as CellEditIntent['columnId'], route: 'task-field' as const, value: `Nieuw ${taskId}` },
      { kind: 'cell-edit' as const, taskId, columnId: 'task.time.durationUnit' as CellEditIntent['columnId'], route: 'task-schedule' as const, value: 'hours' },
    ]),
  }]);
  CPMSolver.prototype.solve = solve;
  eq('handmatig r3-6: namen en uren plakken rekent de planning niet per rij door',
    [renamed.ok, taskOf(many[79]).time.durationMinutes, solves], [true, 960, 0]);

  for (const unit of ['days', 'hours'] as const) {
    id = manualTask(1);
    if (unit === 'hours') row(id, [['task.time.durationUnit', 'hours']]);
    row(id, [['task.time.scheduleStart', '2026-06-06T07:00']]);
    const weekend = row(id, [['task.time.finish', '2026-06-07T16:00']]);
    eq(`handmatig 8: een weekend zonder werktijd in de ${unit === 'days' ? 'dagen' : 'uren'}maat`,
      [failed(weekend), taskOf(id).time.scheduleFinish, taskOf(id).time.scheduleDuration], ['ok', '2026-06-07T16:00', 0]);
  }
}

finish('check-handmatig-plannen');
