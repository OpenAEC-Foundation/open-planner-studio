import { normalizeTaskDates } from '@/state/migrations/minuteModel';
import './domStub';
import { saveTaskDialog } from '@/state/taskDialogSave';
import { solveProject } from '@/engine/scheduler/solveProject';
import { solveOptionsFor } from '@/engine/scheduler/solveInput';
import { useAppStore } from '@/state/appStore';
import { createTaskGridAdapter, type TaskGridAdapter } from '@/engine/taskGrid/taskGridAdapter';
import { commitTaskCellEditorValue } from '@/components/task-grid/TaskCellEditor';
import { taskColumnId } from '@/engine/taskGrid/fieldIds';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { builtInProfile } from '@/engine/scheduler/conventions/registry';
import { varianceWorkDays } from '@/engine/variance';
import { effectiveCalendarOf, effHoursPerDay } from '@/utils/taskDuration';
import { shownStart } from '@/utils/taskDates';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { readIFC } from '@/services/ifc/ifcReader';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import type { WorkCalendar } from '@/types/calendar';
import type { Task } from '@/types/task';
import type { CellEditIntent } from '@/types/taskGrid';
import {
  constraintBlockingStart,
  constraintForDraggedStart,
  predecessorDrivenTaskIds,
  startConstraintAfterEdit,
} from '@/engine/startEditConstraint';
import { startEditNotifications } from '@/state/startConstraintNotice';
import i18next from 'i18next';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LOCALES as I18N_LOCALES } from '../../scripts/i18n-tools';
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
const task = (id: string): Task => S().tasks.find(candidate => candidate.id === id)!;
const notices = () => S().ui.notifications.map(n => ({ key: n.messageKey, params: n.params }));
const clearNotices = () => useAppStore.setState(state => { state.ui.notifications = []; });

function adapter(): TaskGridAdapter {
  const s = S();
  const engine = new CalendarEngine(s.calendar);
  return createTaskGridAdapter({
    surfaceId: 'full-task-grid',
    projectId: s.project.id, tasks: s.tasks, sequences: s.sequences, cpmResult: s.cpmResult,
    assignments: s.assignments, resources: s.resources, baselines: s.baselines,
    activityCodeTypes: s.activityCodeTypes, customFieldDefs: s.customFieldDefs,
    customTaskTypes: s.customTaskTypes, scheduleStale: s.scheduleStale,
    wbsAutoNumber: s.project.wbsAutoNumber === true, dateNotation: 'dmy',
    effectiveHoursPerDay: t => effHoursPerDay(effectiveCalendarOf(t, s.calendar, s.calendars)),
    effectiveCalendar: t => effectiveCalendarOf(t, s.calendar, s.calendars),
    baselineVarianceDays: (a, b, side) => varianceWorkDays(engine, a, b, side),
    labelForColumn: key => key,
    rows: s.viewRows,
    selectedTaskIds: [],
    callbacks: {
      onPrepareEdit: () => true,
      onCommitEdit: (_target, intents) => S().runGridMutation(intents),
    },
  });
}

function rowKey(taskId: string): string {
  const row = S().viewRows.find(candidate => candidate.kind === 'task' && candidate.task.id === taskId);
  return row && row.kind === 'task' ? row.rowKey : '';
}

function type(taskId: string, column: string, text: string) {
  return commitTaskCellEditorValue({
    adapter: adapter(),
    cell: { rowKey: rowKey(taskId), columnId: taskColumnId(column) },
    text,
    messageForError: key => key,
  });
}

function setup(): { a: string; b: string } {
  S().newProject();
  S().setCalendar({ ...S().calendar, workDays: [1, 2, 3, 4, 5], holidays: [] } as WorkCalendar);
  S().setProject({ startDate: '2026-06-01', name: 'Start wordt SNET' });
  S().setUI({ dateNotation: 'dmy' });
  const a = S().addTask({ name: 'A', time: { scheduleDuration: 5 } as Task['time'] });
  const b = S().addTask({ name: 'B', time: { scheduleDuration: 3 } as Task['time'] });
  S().addSequence({ predecessorId: a, successorId: b, type: 'FINISH_START', lagDays: 0 });
  S().runCPM();
  clearNotices();
  return { a, b };
}

{
  const { a, b } = setup();
  S().applySchedulingSettings({ profile: builtInProfile('p6'), options: undefined });
  S().setProject({ statusDate: '2026-06-01' });
  const changeDuration = (days: number) => {
    S().updateTask(a, { time: { ...task(a).time, scheduleDuration: days } });
    S().recalculate();
    return shownStart(task(b));
  };
  type(b, 'task.time.start', '15-06-2026');
  S().recalculate();
  eq('P6: afspraak blijft gelden', shownStart(task(b)), '2026-06-15T07:00');
  S().updateTask(b, {
    constraint: { type: 'ASAP' },
    time: { ...task(b).time, scheduleFinish: '2026-06-17T16:00' },
  });
  S().recalculate();
  eq('P6: zonder afspraak mag de montage op 8 juni beginnen', shownStart(task(b)), '2026-06-08T07:00');
  eq('P6: de montage schuift mee bij vertraging', changeDuration(15), '2026-06-22T07:00');
  eq('P6: de montage kan ook weer terug', changeDuration(5), '2026-06-08T07:00');
  eq('P6: de berekening overschrijft het eerdere plan niet', task(b).time.scheduleStart, '2026-06-15T07:00');
  S().applySchedulingSettings({ profile: builtInProfile('p6'), options: { keepPlannedStartForAsap: true } });
  eq('P6: op verzoek geldt de oorspronkelijke start', shownStart(task(b)), '2026-06-15T07:00');
  eq('P6: een latere voorganger gaat voor', changeDuration(15), '2026-06-22T07:00');
  eq('P6: terug tot de oorspronkelijke start', changeDuration(5), '2026-06-15T07:00');
  const saved = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly')));
  S().applyOpenedImport(saved, { filePath: null, recompute: true });
  eq('P6: na openen van het IFC geldt de bewaarde start', shownStart(task(b)), '2026-06-15T07:00');
  S().applySchedulingSettings({ profile: builtInProfile('p6'), options: undefined });
  eq('P6: na uitzetten geldt weer de voorganger', shownStart(task(b)), '2026-06-08T07:00');
  S().updateTask(b, { time: { ...task(b).time, scheduleStart: '2026-06-09T07:00', scheduleFinish: '2026-06-11T16:00' } });
  S().applySchedulingSettings({ profile: builtInProfile('p6'), options: { keepPlannedStartForAsap: true } });
  eq('P6: de gekozen ondergrens geldt ook bij één dag verschil', shownStart(task(b)), '2026-06-09T07:00');
  S().applySchedulingSettings({ profile: builtInProfile('p6'), options: undefined });
  eq('P6: zonder de ondergrens kan de montage een dag eerder beginnen', shownStart(task(b)), '2026-06-08T07:00');
  S().updateTask(b, { time: { ...task(b).time, scheduleStart: '2026-06-15T07:00', scheduleFinish: '2026-06-17T16:00' } });
  type(a, 'task.time.start', '17-06-2026');
  S().recalculate();
  eq('P6: een zelf gekozen start zonder voorganger blijft staan', shownStart(task(a)), '2026-06-17T07:00');
  eq('P6: die handmatige datum is een expliciete afspraak', task(a).constraint?.type, 'SNET');
  S().applySchedulingSettings({ profile: builtInProfile('p6'), options: { keepPlannedStartForAsap: true } });
  await saveTaskDialog({ opened: task(a), draft: task(a), startEdit: { date: '2026-06-10T07:00', completion: 0 }, today: '2026-06-01', session: null });
  S().recalculate();
  eq('P6: startafspraak aanpassen bij behouden start', shownStart(task(a)), '2026-06-10T07:00');
  S().applySchedulingSettings({ profile: builtInProfile('p6'), options: undefined });
  S().updateTask(a, { constraint: { type: 'ASAP' } });
  S().setProject({ statusDate: '2026-06-03' });
  S().recalculate();
  eq('P6: zonder voorganger of afspraak vanaf de statusdatum', shownStart(task(a)), '2026-06-03T07:00');
  eq('P6: de oude start van de eerste taak begrenst de opvolger niet', shownStart(task(b)), '2026-06-10T07:00');
}

{
  const { a } = setup();
  S().applySchedulingSettings({ profile: builtInProfile('p6'), options: undefined });
  const draft = { ...task(a), id: '', name: 'Inmeten' };
  await saveTaskDialog({ opened: null, draft, startEdit: { date: '2026-06-17T07:00', completion: 0 }, today: '2026-06-01', session: null });
  await saveTaskDialog({ opened: null, draft: { ...draft, name: 'Ongewijzigd' }, today: '2026-06-01', session: null });
  S().recalculate();
  const added = S().tasks.find(t => t.name === 'Inmeten')!;
  eq('P6: nieuwe taak met ingevulde start na F5', shownStart(added), '2026-06-17T07:00');
  eq('P6: nieuwe taak met ingevulde start krijgt afspraak', added.constraint?.type, 'SNET');
  eq('P6: de standaarddatum legt niets vast', S().tasks.find(t => t.name === 'Ongewijzigd')?.constraint?.type ?? 'ASAP', 'ASAP');

  const band = [{ start: 480, end: 960 }];
  const weekdays = { 1: band, 2: band, 3: band, 4: band, 5: band, 6: [], 7: [] };
  const calendar = { ...S().calendar, hoursPerDay: 8, workTime: { byWeekday: weekdays } };
  const weekend = { ...calendar, id: 'weekend', workDays: [6, 7],
    workTime: { byWeekday: { 1: [], 2: [], 3: [], 4: [], 5: [], 6: band, 7: band } } };
  const run = (start: string, root: Task, dataDate?: string) => {
    const result = solveProject({ tasks: [root], sequences: [], calendar, calendars: [weekend],
      projectStartDate: start, dataDate, schedulingOptions: solveOptionsFor(S().project).schedulingOptions });
    if (result.error) throw new Error(result.error);
    return result.tasks.get(root.id)!;
  };
  const root = { ...draft, id: a, time: { ...draft.time, scheduleDuration: 1,
    scheduleStart: '2026-06-17T08:00', scheduleFinish: '2026-06-17T16:00' } };
  const june = '2026-06-01T08:00';
  eq('P6: weekendploeg na statusdatum maandag begint zaterdag',
    run(june, { ...root, calendarId: weekend.id, time: { ...root.time, scheduleStart: '2026-06-20T08:00',
      scheduleFinish: '2026-06-20T16:00' } }, '2026-06-08T08:00').earlyStart, '2026-06-13T08:00');
  const elapsed = run('2026-06-06T08:00', { ...root, time: { ...root.time, durationType: 'ELAPSEDTIME',
    scheduleStart: '2026-06-07T08:00', scheduleFinish: '2026-06-08T08:00' } });
  eq('P6: doorlooptijd loopt in het weekend', [elapsed.earlyStart, elapsed.earlyFinish],
    ['2026-06-06T08:00', '2026-06-07T08:00']);
  eq('P6: gefaseerde eindgrens rekt de taak niet op',
    run(june, { ...root, timephasedFinishFloor: root.time.scheduleFinish }).earlyStart, root.time.scheduleStart);
}

{
  const { b } = setup();
  eq('Opzet: B begint na A op 08-06', shownStart(task(b)), "2026-06-08T07:00");
  const typed = type(b, 'task.time.start', '15-06-2026');
  eq('Start → 15-06: commit slaagt', typed.ok, true);
  eq('Start → 15-06: beperking SNET met de getypte datum', task(b).constraint, { type: 'SNET', date: "2026-06-15T07:00" });
  eq('Start → 15-06: anker = getypte datum', task(b).time.scheduleStart, "2026-06-15T07:00");
  eq('Start → 15-06: melding via het ene meldkanaal', notices(),
    [{ key: 'notifications.startSnetCreated', params: { name: 'B', date: '15-06-2026' } }]);
  S().runCPM();
  eq('Start na F5 = getypte datum (niet terug achter de voorganger)', shownStart(task(b)), "2026-06-15T07:00");

  S().undo();
  eq('Undo (1×): beperking weg', task(b).constraint, undefined);
  eq('Undo (1×): anker terug', task(b).time.scheduleStart, "2026-06-01T07:00");
  S().redo();
  eq('Redo: beperking en anker samen terug', [task(b).constraint, task(b).time.scheduleStart],
    [{ type: 'SNET', date: "2026-06-15T07:00" }, "2026-06-15T07:00"]);
}

{
  const { b } = setup();
  const typed = type(b, 'task.time.start', '03-06-2026');
  eq('Start → 03-06 (vóór A klaar is): commit slaagt', typed.ok, true);
  eq('Start → 03-06: toch SNET 03-06', task(b).constraint, { type: 'SNET', date: "2026-06-03T07:00" });
  S().runCPM();
  eq('Start → 03-06 na F5: de voorganger wint (08-06)', shownStart(task(b)), "2026-06-08T07:00");
}

{
  const { b } = setup();
  S().updateTask(b, { constraint: { type: 'SNET', date: '2026-06-10' } });
  S().runCPM();
  clearNotices();
  eq('Opzet: SNET 10-06 bepaalt de start', shownStart(task(b)), "2026-06-10T07:00");
  const typed = type(b, 'task.time.start', '17-06-2026');
  eq('Start → 17-06: commit slaagt', typed.ok, true);
  eq('Start → 17-06: SNET-datum bijgewerkt', task(b).constraint, { type: 'SNET', date: "2026-06-17T07:00" });
  eq('Start → 17-06: melding "bijgewerkt"', notices(),
    [{ key: 'notifications.startSnetUpdated', params: { name: 'B', date: '17-06-2026' } }]);
  S().runCPM();
  eq('Start na F5 = nieuwe SNET-datum', shownStart(task(b)), "2026-06-17T07:00");
}

const dmyOf = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
const OTHER_CONSTRAINTS: readonly Task['constraint'][] = [
  { type: 'ALAP' },
  { type: 'SNLT', date: '2026-06-20' },
  { type: 'FNET', date: '2026-06-15' },
  { type: 'FNLT', date: '2026-06-30' },
  { type: 'MSO', date: '2026-06-10' },
  { type: 'MFO', date: '2026-06-12' },
  { type: 'MSO', date: '2026-06-10', hard: true },
  { type: 'MFO', date: '2026-06-12', hard: true },
];
for (const constraint of OTHER_CONSTRAINTS) {
  const label = `${constraint!.type}${constraint!.hard ? ' (hard)' : ''}`;
  const { b } = setup();
  S().updateTask(b, { constraint: { ...constraint! } });
  S().runCPM();
  clearNotices();
  const before = { start: shownStart(task(b)), finish: task(b).time.earlyFinish, anchor: task(b).time.scheduleStart };

  for (const anchor of ['2026-06-17', '2026-05-25']) {
    S().updateTask(b, { time: { ...task(b).time, scheduleStart: anchor } });
    S().runCPM();
    eq(`${label}: anker ${anchor} heeft na F5 geen effect`,
      { start: shownStart(task(b)), finish: task(b).time.earlyFinish }, { start: before.start, finish: before.finish });
  }
  S().updateTask(b, { time: { ...task(b).time, scheduleStart: before.anchor } });
  S().runCPM();
  clearNotices();

  const expected = constraint!.date
    ? [{ key: 'notifications.startBlockedByConstraint', params: { name: 'B', type: constraint!.type, date: dmyOf(constraint!.date) } }]
    : [{ key: 'notifications.startBlockedByConstraintNoDate', params: { name: 'B', type: constraint!.type } }];
  for (const column of ['task.time.start', 'task.time.scheduleStart']) {
    clearNotices();
    const typed = type(b, column, '17-06-2026');
    eq(`${label} via ${column}: commit slaagt (geen celfout)`, typed.ok, true);
    eq(`${label} via ${column}: constraint onaangeroerd`, task(b).constraint, normalizeTaskDates({ ...task(b), constraint }, S()).constraint);
    eq(`${label} via ${column}: geen dood anker weggeschreven`, task(b).time.scheduleStart, before.anchor);
    eq(`${label} via ${column}: planning niet verouderd`, S().scheduleStale, false);
    eq(`${label} via ${column}: melding met type en datum`, notices(), expected);
  }
}

{
  const { a } = setup();
  const typed = type(a, 'task.time.start', '03-06-2026');
  eq('Zonder voorganger: commit slaagt', typed.ok, true);
  eq('Zonder voorganger: geen beperking', task(a).constraint, undefined);
  eq('Zonder voorganger: anker = getypte datum', task(a).time.scheduleStart, "2026-06-03T07:00");
  eq('Zonder voorganger: geen SNET-melding', notices(), []);
  S().runCPM();
  eq('Zonder voorganger na F5: start = anker', shownStart(task(a)), "2026-06-03T07:00");
}

{
  const { b } = setup();
  const typed = type(b, 'task.time.start', '08-06-2026');
  eq('Zelfde datum teruggetypt: commit slaagt', typed.ok, true);
  eq('Zelfde datum teruggetypt: geen beperking', task(b).constraint, undefined);
  eq('Zelfde datum teruggetypt: anker blijft', task(b).time.scheduleStart, '2026-06-01T07:00');
  eq('Zelfde datum teruggetypt: niet verouderd', S().scheduleStale, false);
}

{
  const { a } = setup();
  const phase = S().addTask({ name: 'Fase' });
  const c = S().addTask({ name: 'C', time: { scheduleDuration: 2 } as Task['time'] });
  S().moveTask(c, phase);
  S().addSequence({ predecessorId: a, successorId: phase, type: 'FINISH_START', lagDays: 0 });
  S().runCPM();
  clearNotices();
  eq('Opzet: C wacht via de fase op A', shownStart(task(c)), "2026-06-08T07:00");
  type(c, 'task.time.start', '15-06-2026');
  eq('Kind van fase met voorganger: SNET', task(c).constraint, { type: 'SNET', date: "2026-06-15T07:00" });
  S().runCPM();
  eq('Kind van fase na F5 = getypte datum', shownStart(task(c)), "2026-06-15T07:00");
}

{
  const { b } = setup();
  S().updateTask(b, { manuallyScheduled: true, time: { ...task(b).time, scheduleFinish: '2026-06-10' } });
  S().runCPM();
  clearNotices();
  type(b, 'task.time.start', '04-06-2026');
  eq('Handmatig gepland: geen beperking', task(b).constraint, undefined);
  eq('Handmatig gepland: anker = getypte datum', task(b).time.scheduleStart, "2026-06-04T07:00");
}

{
  const { b } = setup();
  const typed = type(b, 'task.time.scheduleStart', '16-06-2026');
  eq('Geplande start → 16-06: commit slaagt', typed.ok, true);
  eq('Geplande start → 16-06: SNET', task(b).constraint, { type: 'SNET', date: "2026-06-16T07:00" });
  S().runCPM();
  eq('Geplande start na F5 = getypte datum', shownStart(task(b)), "2026-06-16T07:00");
}

{
  const { a, b } = setup();
  const c = S().addTask({ name: 'C', time: { scheduleDuration: 2 } as Task['time'] });
  S().addSequence({ predecessorId: a, successorId: c, type: 'FINISH_START', lagDays: 0 });
  S().runCPM();
  clearNotices();
  const edit = (taskId: string, value: string): CellEditIntent => ({
    kind: 'cell-edit', taskId, columnId: taskColumnId('task.time.start'), route: 'task-schedule', value,
  });
  const pasted = S().runGridMutation([{ kind: 'paste', writes: [edit(b, '2026-06-15'), edit(c, '2026-06-16')] }]);
  eq('Plakken: slaagt', pasted.ok, true);
  eq('Plakken: beide taken SNET', [task(b).constraint, task(c).constraint],
    [{ type: 'SNET', date: "2026-06-15T07:00" }, { type: 'SNET', date: "2026-06-16T07:00" }]);
  eq('Plakken: één melding met aantal', notices(), [{ key: 'notifications.startSnetMany', params: { count: 2 } }]);
  S().undo();
  eq('Plakken: één undo-stap haalt beide beperkingen weg', [task(b).constraint, task(c).constraint], [undefined, undefined]);
}

{
  const { b } = setup();
  const pasted = S().runGridMutation([{ kind: 'paste', writes: [
    { kind: 'cell-edit', taskId: b, columnId: taskColumnId('task.time.start'), route: 'task-schedule', value: '2026-06-15' },
    { kind: 'cell-edit', taskId: b, columnId: taskColumnId('task.constraint.type'), route: 'task-constraint', value: 'ASAP' },
  ] }]);
  eq('Start + Constraint ASAP in één rij: slaagt', pasted.ok, true);
  eq('Start + Constraint ASAP in één rij: de expliciete keuze wint', task(b).constraint, undefined);
  eq('Start + Constraint ASAP in één rij: geen SNET-melding', notices(), []);
}

{
  const { a, b } = setup();
  const c = S().addTask({ name: 'C', time: { scheduleDuration: 2 } as Task['time'] });
  S().addSequence({ predecessorId: a, successorId: c, type: 'FINISH_START', lagDays: 0 });
  S().updateTask(c, { constraint: { type: 'MSO', date: '2026-06-10' } });
  S().runCPM();
  clearNotices();
  const edit = (taskId: string, value: string): CellEditIntent => ({
    kind: 'cell-edit', taskId, columnId: taskColumnId('task.time.start'), route: 'task-schedule', value,
  });
  const cAnchor = task(c).time.scheduleStart;
  const pasted = S().runGridMutation([{ kind: 'paste', writes: [edit(b, '2026-06-15'), edit(c, '2026-06-16')] }]);
  eq('Plakken gemengd: slaagt', pasted.ok, true);
  eq('Plakken gemengd: B SNET, C onaangeroerd', [task(b).constraint, task(c).constraint, task(c).time.scheduleStart],
    [{ type: 'SNET', date: '2026-06-15T07:00' }, { type: 'MSO', date: '2026-06-10T07:00' }, cAnchor]);
  eq('Plakken gemengd: één SNET-melding en één blokkeermelding', notices(), [
    { key: 'notifications.startSnetCreated', params: { name: 'B', date: '15-06-2026' } },
    { key: 'notifications.startBlockedByConstraint', params: { name: 'C', type: 'MSO', date: '10-06-2026' } },
  ]);
}

{
  const { b } = setup();
  type(b, 'task.time.start', '15-06-2026');
  const back = readIFC(writeIFC(buildWriteIFCInput(S(), 'planOnly')));
  const reread = back.tasks.find(candidate => candidate.name === 'B');
  eq('IFC-round-trip: SNET met datum blijft', reread?.constraint, { type: 'SNET', date: '2026-06-15' });
  eq('IFC-round-trip: anker blijft', reread?.time.scheduleStart, '2026-06-15');
}

{
  const { a, b } = setup();
  const base = task(b);
  const driven = predecessorDrivenTaskIds(S().tasks, S().sequences);
  eq('Voorgangerset: B wel, A niet', [driven.has(b), driven.has(a)], [true, false]);
  eq('Regel: ASAP + voorganger ⇒ nieuwe SNET',
    startConstraintAfterEdit(base, '2026-06-15', true), { constraint: { type: 'SNET', date: '2026-06-15' }, change: 'created' });
  eq('Regel: geen voorganger ⇒ niets', startConstraintAfterEdit(base, '2026-06-15', false), undefined);
  eq('Regel: SNET met dezelfde datum ⇒ niets',
    startConstraintAfterEdit({ ...base, constraint: { type: 'SNET', date: '2026-06-15' } }, '2026-06-15', true), undefined);
  eq('Regel: SNET ⇒ alleen de datum',
    startConstraintAfterEdit({ ...base, constraint: { type: 'SNET', date: '2026-06-10' } }, '2026-06-15', true),
    { constraint: { type: 'SNET', date: '2026-06-15' }, change: 'updated' });
  eq('Regel: gestart (werkelijke start) ⇒ niets',
    startConstraintAfterEdit({ ...base, time: { ...base.time, actualStart: '2026-06-08', completion: 0.2 } }, '2026-06-15', true), undefined);
  eq('Regel: hangmat ⇒ niets', startConstraintAfterEdit({ ...base, isHammock: true }, '2026-06-15', true), undefined);
  eq('Regel: samenvatting ⇒ niets', startConstraintAfterEdit({ ...base, childIds: [a] }, '2026-06-15', true), undefined);

  const mso = { type: 'MSO', date: '2026-06-10' } as const;
  eq('Blokkade: MSO + voorganger ⇒ die MSO', constraintBlockingStart({ ...base, constraint: mso }, true), mso);
  eq('Blokkade: MSO zonder voorganger ⇒ niets', constraintBlockingStart({ ...base, constraint: mso }, false), undefined);
  eq('Blokkade: ASAP/SNET ⇒ niets', [
    constraintBlockingStart(base, true),
    constraintBlockingStart({ ...base, constraint: { type: 'SNET', date: '2026-06-10' } }, true),
  ], [undefined, undefined]);
  eq('Blokkade: handmatig gepland ⇒ niets (het anker is daar de planning)',
    constraintBlockingStart({ ...base, constraint: mso, manuallyScheduled: true }, true), undefined);
  eq('Blokkade: gestart ⇒ niets', constraintBlockingStart(
    { ...base, constraint: mso, time: { ...base.time, actualStart: '2026-06-08', completion: 0.2 } }, true), undefined);

  eq('Sleep: naar 15-06 ⇒ SNET', constraintForDraggedStart(base, '2026-06-15', true),
    { constraint: { type: 'SNET', date: '2026-06-15' }, change: 'created' });
  eq('Sleep: terug op de getoonde start ⇒ oorspronkelijke constraint', constraintForDraggedStart(base, shownStart(base), true), undefined);

  eq('Melding: geen taken ⇒ geen melding', startEditNotifications([], 'dmy', '24h'), []);
  eq('Melding: urentaak toont de tijd',
    startEditNotifications([{ kind: 'snet', name: 'U', date: '2026-06-15T13:00', change: 'created' }], 'ymd', '24h')[0]?.params,
    { name: 'U', date: '2026-06-15 13:00' });
  eq('Melding: urentaak volgt de tijdnotatie (12 uur)',
    startEditNotifications([{ kind: 'snet', name: 'U', date: '2026-06-15T13:00', change: 'created' }], 'ymd', '12h')[0]?.params,
    { name: 'U', date: '2026-06-15 1:00 PM' });
  eq('Melding: tegengehouden zonder datum (ALAP)',
    startEditNotifications([{ kind: 'blocked', name: 'B', constraint: { type: 'ALAP' }, taskId: 'b' }], 'dmy', '24h')
      .map(n => ({ key: n.messageKey, params: n.params })),
    [{ key: 'notifications.startBlockedByConstraintNoDate', params: { name: 'B', type: 'ALAP' } }]);
  eq('Melding: meerdere tegengehouden ⇒ één melding met aantal',
    startEditNotifications([
      { kind: 'blocked', name: 'B', constraint: mso, taskId: 'b' }, { kind: 'blocked', name: 'C', constraint: { type: 'FNLT', date: '2026-06-30' }, taskId: 'c' },
    ], 'dmy', '24h').map(n => ({ key: n.messageKey, params: n.params })),
    [{ key: 'notifications.startBlockedByConstraintMany', params: { count: 2 } }]);
  const help = startEditNotifications([{ kind: 'snet', name: 'B', date: '2026-06-15', change: 'created' }], 'dmy', '24h')[0]?.helpArticleId;
  eq('Melding: tegengehouden linkt naar dezelfde gids',
    startEditNotifications([{ kind: 'blocked', name: 'B', constraint: mso, taskId: 'b' }], 'dmy', '24h')[0]?.helpArticleId, help);
  const manifestPath = fileURLToPath(new URL('../../public/docs/manifest.json', import.meta.url));
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { articles: { id: string }[] };
  eq('Melding: "Lees meer" wijst naar een bestaande gids', manifest.articles.some(article => article.id === help), true);
}

{
  const LOCALES = I18N_LOCALES;
  const readLocale = (locale: string, ns: string) => JSON.parse(readFileSync(
    fileURLToPath(new URL(`../../src/i18n/locales/${locale}/${ns}.json`, import.meta.url)), 'utf8')) as Record<string, unknown>;
  const enTask = readLocale('en', 'task') as { constraintType: Record<string, string> };
  const optional = (locale: string) => locale !== 'nl' && locale !== 'en';
  for (const locale of LOCALES) {
    const read = (ns: string) => readLocale(locale, ns);
    const common = read('common') as { notifications?: Record<string, unknown> };
    const task = read('task') as { constraintType?: Record<string, string> };
    const label = (type: string) => task.constraintType?.[type] ?? (optional(locale) ? enTask.constraintType[type] : undefined);
    const instance = i18next.createInstance();
    await instance.init({
      lng: locale, fallbackLng: optional(locale) ? 'en' : false, ns: ['common', 'task'], defaultNS: 'common',
      interpolation: { escapeValue: false },
      resources: { [locale]: { common, task }, ...(optional(locale) ? { en: { task: enTask } } : {}) },
    });
    if (common.notifications?.startBlockedByConstraint !== undefined || !optional(locale)) {
      const withDate = instance.t('notifications.startBlockedByConstraint', { name: 'B', type: 'MFO', date: '12-06-2026' });
      eq(`${locale}: tegenhoudmelding noemt het eigen MFO-label en de datum`,
        [withDate.includes(label('MFO') ?? '\u0000'), withDate.includes('12-06-2026'), withDate.includes('$t(')], [true, true, false]);
    }
    if (common.notifications?.startBlockedByConstraintNoDate !== undefined || !optional(locale)) {
      const noDate = instance.t('notifications.startBlockedByConstraintNoDate', { name: 'B', type: 'ALAP' });
      eq(`${locale}: tegenhoudmelding zonder datum noemt het eigen ALAP-label`,
        [noDate.includes(label('ALAP') ?? '\u0000'), noDate.includes('$t(')], [true, false]);
    }
  }
}

if (diffs.length) {
  for (const diff of diffs) console.log(`XX  ${diff}`);
  console.log(`XX  check-start-snet: ${diffs.length}/${checks} afwijkingen`);
  process.exit(1);
}
console.log(`OK  check-start-snet: ${checks} controles groen`);
checkVoltooid();
