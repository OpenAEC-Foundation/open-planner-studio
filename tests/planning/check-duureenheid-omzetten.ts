import './domStub';
import { createAppStoreContext } from '@/state/appStore';
import { builtInProfile } from '@/engine/scheduler/conventions/registry';
import type { BuiltInProfileId } from '@/types/project';
import type { Task } from '@/types/task';
import type { CellEditIntent } from '@/types/taskGrid';
import { createCheckKit } from './checkKit';
import { createTaskDialogSave, dialogUnitConversion } from '@/state/taskDialogSave';
import { placementOf } from '@/state/currentPlacement';
import { buildWriteIFCInput } from '@/state/ifcSaveInput';
import { writeIFC } from '@/services/ifc/ifcWriter';
import { readIFC } from '@/services/ifc/ifcReader';
import { workDaySlotsToPeriods } from '@/engine/contour/contourEdit';
import { durationUnitChange, durationUnitPatch } from '@/utils/durationUnitChange';
import { effectiveCalendarOf, profileCountsWorkdays } from '@/utils/taskDuration';
import type { TaskDurationUnit } from '@/types/task';

const { eq, finish } = createCheckKit();

function fixture(profile: BuiltInProfileId) {
  const ctx = createAppStoreContext();
  const S = ctx.store.getState;
  S().setProject({ startDate: '2027-06-07', statusDate: '2027-06-09', schedulingProfile: builtInProfile(profile) });
  const taskOf = (id: string): Task => S().tasks.find(t => t.id === id)!;
  const sixId = S().addCalendar({ ...S().calendar, name: '6 uur', hoursPerDay: 6 });
  const day = (name: string, days: number, calendarId?: string): string => {
    const id = S().addTask({ name });
    if (calendarId) S().setTaskCalendar(id, calendarId);
    S().updateTask(id, { time: { ...taskOf(id).time, durationUnit: 'days', scheduleDuration: days, durationMinutes: undefined } });
    return id;
  };
  const hour = (name: string, minutes: number, calendarId?: string): string => {
    const id = S().addTask({ name });
    if (calendarId) S().setTaskCalendar(id, calendarId);
    const hpd = calendarId ? 6 : 8;
    S().updateTask(id, { time: { ...taskOf(id).time, durationUnit: 'hours', durationMinutes: minutes, scheduleDuration: minutes / (hpd * 60) } });
    return id;
  };

  const ids = {
    dayProject: day('Fundering', 3),
    daySix: day('Metselwerk', 2.5, sixId),
    hourProject: hour('Kraan', 12 * 60),
    hourSix: hour('Stort', 9 * 60, sixId),
    phase: '',
    child: '',
    milestone: day('Oplevering', 0),
    hammock: day('Bouwplaats', 1),
    fixedWork: hour('Installatie', 16 * 60),
    running: day('Dak', 4),
  };
  ids.phase = S().addTask({ name: 'Ruwbouw' });
  ids.child = S().addTask({ name: 'Kolommen', parentId: ids.phase });
  S().updateTask(ids.child, { time: { ...taskOf(ids.child).time, durationUnit: 'hours', durationMinutes: 6 * 60, scheduleDuration: 6 / 8 } });
  S().updateTask(ids.milestone, { isMilestone: true });
  S().updateTask(ids.hammock, { isHammock: true });
  S().setTaskWorkRule(ids.fixedWork, 'FIXED_WORK');
  const crew = S().addResource({ name: 'Ploeg', type: 'LABOR', description: '', maxUnits: 2 });
  for (const id of [ids.dayProject, ids.daySix, ids.hourProject, ids.hourSix, ids.fixedWork, ids.running, ids.child]) {
    S().assignResource(id, crew, 2);
  }
  S().setTaskWorkRule(ids.daySix, 'FIXED_DURATION_WORK');
  S().runCPM();
  S().setTaskProgress(ids.running, 0.5);
  S().runCPM();
  ctx.store.setState(state => {
    state.historyEvents = [];
    state.nextHistorySequence = 1;
    state.ui.notifications = [];
  });
  return { ctx, S, taskOf, ids };
}

type Fixture = ReturnType<typeof fixture>;

const timeOf = (f: Fixture, id: string) => JSON.stringify(f.taskOf(id).time);
const snapshot = (f: Fixture) => JSON.stringify({ tasks: f.S().tasks, assignments: f.S().assignments });

for (const profile of ['ops', 'p6', 'msproject'] as const) {
  for (const unit of ['days', 'hours'] as const) {
    const label = `${profile} → ${unit}`;
    const bulk = fixture(profile);
    const single = fixture(profile);
    const keys = Object.keys(bulk.ids) as (keyof Fixture['ids'])[];
    const all = keys.map(key => bulk.ids[key]);
    const before = snapshot(bulk);
    const timesBefore = new Map(all.map(id => [id, timeOf(bulk, id)]));

    eq(`${label}: voorwaarde Dak loopt`, [bulk.taskOf(bulk.ids.running).time.completion, !!bulk.taskOf(bulk.ids.running).time.actualStart], [0.5, true]);
    eq(`${label}: voorwaarde vast werk in uren`, bulk.taskOf(bulk.ids.fixedWork).time.durationUnit, 'hours');
    eq(`${label}: voorwaarde toewijzingen, één met opgeslagen werk`,
      [bulk.S().assignments.length, bulk.S().assignments.filter(a => a.taskId === bulk.ids.daySix && (a.remainingWorkMinutes ?? 0) > 0).length], [7, 1]);

    const outcome = bulk.S().setTasksDurationUnit(all, unit);
    eq(`${label}: één ongedaan-stap`, bulk.S().historyEvents.length, 1);
    eq(`${label}: planning verouderd`, bulk.S().scheduleStale, true);
    eq(`${label}: mijlpaal en hammock overgeslagen, de fase niet`, outcome.derived.map(t => t.id).sort(),
      [bulk.ids.milestone, bulk.ids.hammock].sort());
    eq(`${label}: vast werk alleen bij dagen overgeslagen`, outcome.fixedWork.map(t => t.id),
      unit === 'days' ? [bulk.ids.fixedWork] : []);
    eq(`${label}: niets onomzetbaar`, outcome.notExact, []);
    const wantConverted = unit === 'days'
      ? [bulk.ids.hourProject, bulk.ids.hourSix, bulk.ids.child]
      : [bulk.ids.dayProject, bulk.ids.daySix, bulk.ids.running];
    eq(`${label}: omgezette taken`, [...outcome.converted].sort(), [...wantConverted].sort());
    for (const id of outcome.converted) {
      eq(`${label}: ${bulk.taskOf(id).name} in ${unit}`, bulk.taskOf(id).time.durationUnit, unit);
    }
    for (const id of [bulk.ids.phase, bulk.ids.milestone, bulk.ids.hammock]) {
      eq(`${label}: ${bulk.taskOf(id).name} onaangeroerd`, timeOf(bulk, id), timesBefore.get(id));
    }

    for (const key of keys) single.S().setTasksDurationUnit([single.ids[key]], unit);
    for (const key of keys) {
      eq(`${label}: ${key} gelijk aan per taak`, timeOf(bulk, bulk.ids[key]), timeOf(single, single.ids[key]));
    }
    eq(`${label}: werk van de toewijzingen gelijk aan per taak`,
      bulk.S().assignments.map(a => [a.remainingWorkMinutes, a.unitsPerDay]), single.S().assignments.map(a => [a.remainingWorkMinutes, a.unitsPerDay]));
    eq(`${label}: per taak een stap per omgezette taak`, single.S().historyEvents.length, wantConverted.length);

    bulk.S().undo();
    eq(`${label}: ongedaan maken herstelt alles`, snapshot(bulk), before);
  }
}

{
  const f = fixture('ops');
  f.S().setTasksDurationUnit([f.ids.dayProject, f.ids.daySix], 'hours');
  eq('ops: 3 dagen op 8 u/dag = 24 uur', f.taskOf(f.ids.dayProject).time.durationMinutes, 24 * 60);
  eq('ops: 2,5 dagen op 6 u/dag = 15 uur', f.taskOf(f.ids.daySix).time.durationMinutes, 15 * 60);
  f.S().setTasksDurationUnit([f.ids.dayProject, f.ids.daySix], 'days');
  eq('ops: terug naar 3 dagen', [f.taskOf(f.ids.dayProject).time.durationUnit, f.taskOf(f.ids.dayProject).time.scheduleDuration], ['days', 3]);
  eq('ops: terug naar 2,5 dagen', [f.taskOf(f.ids.daySix).time.durationUnit, f.taskOf(f.ids.daySix).time.scheduleDuration], ['days', 2.5]);
}

{
  const f = fixture('ops');
  f.S().setTasksDurationUnit([f.ids.hourProject, f.ids.hourSix], 'days');
  eq('ops: 12 uur op 8 u/dag = 1,5 dag', f.taskOf(f.ids.hourProject).time.scheduleDuration, 1.5);
  eq('ops: 9 uur op 6 u/dag = 1,5 dag', f.taskOf(f.ids.hourSix).time.scheduleDuration, 1.5);
}

{
  const f = fixture('ops');
  const keys = () => f.S().ui.notifications.map(n => n.messageKey);
  f.S().setTasksDurationUnit([f.ids.dayProject], 'hours');
  eq('melding: één omgezette taak zonder overslaan meldt niets', keys(), []);
  f.S().setTasksDurationUnit([f.ids.hourProject, f.ids.hourSix], 'days');
  eq('melding: meer taken meldt het aantal', keys(), ['notifications.durationUnitConvertedToDays']);
  eq('melding: aantal', f.S().ui.notifications[0]?.params, { count: 2 });
  f.ctx.store.setState(state => { state.ui.notifications = []; });
  const steps = f.S().historyEvents.length;
  const once = f.S().setTasksDurationUnit([f.ids.child, f.ids.phase], 'days');
  eq('kind direct en via de fase: één keer omgezet', once.converted, [f.ids.child]);
  eq('kind direct en via de fase: één stap, geen melding', [f.S().historyEvents.length - steps, keys()], [1, []]);
  eq('kind direct en via de fase: kind in dagen', f.taskOf(f.ids.child).time.durationUnit, 'days');
  f.S().setTasksDurationUnit([f.ids.dayProject, f.ids.milestone, f.ids.hammock], 'days');
  eq('melding: omgezet met overgeslagen mijlpaal en hammock', keys(), ['notifications.durationUnitConvertedToDays']);
  eq('melding: regel over mijlpaal en hammock',
    f.S().ui.notifications[0]?.detailLines?.map(line => [line.messageKey, line.params]),
    [['notifications.durationUnitSkippedDerived', { count: 2 }]]);
  f.ctx.store.setState(state => { state.ui.notifications = []; });
  const keuring = f.S().addTask({ name: 'Keuring', parentId: f.ids.phase });
  f.S().updateTask(keuring, { isMilestone: true, time: { ...f.taskOf(keuring).time, durationUnit: 'days', scheduleDuration: 0, durationMinutes: undefined } });
  const steiger = f.S().addTask({ name: 'Steiger', parentId: f.ids.phase });
  f.S().updateTask(steiger, { isHammock: true });
  const phaseOutcome = f.S().setTasksDurationUnit([f.ids.phase], 'hours');
  eq('fase: zet haar subtaak om', phaseOutcome.converted, [f.ids.child]);
  eq('fase: subtaak in uren', f.taskOf(f.ids.child).time.durationUnit, 'hours');
  eq('fase: mijlpaal eronder overgeslagen, hammock eronder valt buiten de uitbreiding zoals bij Voortgang',
    phaseOutcome.derived.map(t => t.id), [keuring]);
  eq('fase: melding met de overgeslagen mijlpaal',
    f.S().ui.notifications.map(n => [n.messageKey, n.detailLines?.map(line => [line.messageKey, line.params])]),
    [['notifications.durationUnitConvertedToHours', [['notifications.durationUnitSkippedDerived', { count: 1 }]]]]);
  f.ctx.store.setState(state => { state.ui.notifications = []; });
  const history = f.S().historyEvents.length;
  const outcome = f.S().setTasksDurationUnit([f.ids.milestone, f.ids.hammock], 'hours');
  eq('alleen mijlpaal en hammock: niets omgezet', outcome.converted, []);
  eq('alleen mijlpaal en hammock: geen ongedaan-stap', f.S().historyEvents.length, history);
  eq('alleen mijlpaal en hammock: weigering', f.S().ui.notifications.map(n => [n.messageKey, n.refusal]), [['notifications.durationUnitNoneToHours', true]]);
  f.ctx.store.setState(state => { state.ui.notifications = []; });
  f.S().setTasksDurationUnit([f.ids.fixedWork], 'days');
  eq('vast werk naar dagen: weigering met reden',
    f.S().ui.notifications.map(n => [n.messageKey, n.detailLines?.map(line => line.messageKey)]),
    [['notifications.durationUnitNoneToDays', ['notifications.durationUnitSkippedFixedWork']]]);
  eq('vast werk blijft in uren', f.taskOf(f.ids.fixedWork).time.durationUnit, 'hours');
  f.ctx.store.setState(state => { state.ui.notifications = []; });
  f.S().setTasksDurationUnit([f.ids.daySix, f.ids.hourProject], 'days');
  eq('al in dagen: niets te melden en geen stap', [keys(), f.S().historyEvents.length], [[], history]);
}

function weekContext(bands: Record<1 | 2 | 3 | 4 | 5, [number, number]>, startDate: string, statusDate?: string) {
  const ctx = createAppStoreContext();
  const S = ctx.store.getState;
  S().setProject({ startDate, ...(statusDate ? { statusDate } : {}), schedulingProfile: builtInProfile('ops') });
  const day = (weekday: 1 | 2 | 3 | 4 | 5) => [{ start: bands[weekday][0], end: bands[weekday][1] }];
  const calendarId = S().addCalendar({
    ...S().calendar, name: 'Week', hoursPerDay: 8, workDays: [1, 2, 3, 4, 5],
    workTime: { byWeekday: { 1: day(1), 2: day(2), 3: day(3), 4: day(4), 5: day(5), 6: [], 7: [] } },
  });
  const taskOf = (id: string): Task => S().tasks.find(t => t.id === id)!;
  const addDays = (name: string, days: number): string => {
    const id = S().addTask({ name });
    S().setTaskCalendar(id, calendarId);
    S().updateTask(id, { time: { ...taskOf(id).time, durationUnit: 'days', scheduleDuration: days, durationMinutes: undefined } });
    return id;
  };
  return { ctx, S, taskOf, addDays };
}

const FULL: [number, number] = [420, 900];
const SHORT: [number, number] = [420, 600];

type Week = ReturnType<typeof weekContext>;

function saveViaTaskDialog(w: Week, id: string, unit: TaskDurationUnit, calendarId?: string): boolean {
  const state = w.S();
  const live = w.taskOf(id);
  const draft = calendarId ? { ...live, calendarId } : live;
  const change = durationUnitChange(draft, unit, {
    calendar: effectiveCalendarOf(draft, state.calendar, state.calendars),
    countsWorkdays: profileCountsWorkdays(state.project),
    defaultWorkRule: state.project.defaultWorkRule,
    placement: placementOf(state)(id),
  });
  if (change.kind !== 'change') return false;
  const converted = { ...draft, ...durationUnitPatch(change.conversion), unitConversion: dialogUnitConversion(draft, change.conversion) };
  const initialDuration = { unit: live.time.durationUnit, scheduleDuration: live.time.scheduleDuration, durationMinutes: live.time.durationMinutes };
  return createTaskDialogSave(w.ctx)({ editingTaskId: id, draft: converted, initialDuration, today: '2027-06-11' });
}

const reopened = (w: Week, name: string): Task => readIFC(writeIFC(buildWriteIFCInput(w.S(), 'planOnly'))).tasks.find(t => t.name === name)!;
const hoursOf = (task: Task) => [task.time.durationUnit, task.time.durationMinutes, task.time.completion, task.time.remainingMinutes ?? null, task.time.actualFinish ?? null];

{
  const w = weekContext({ 1: FULL, 2: FULL, 3: FULL, 4: FULL, 5: [420, 780] }, '2027-06-11', '2027-06-11T11:30');
  const id = w.addDays('Afwerken', 1);
  w.S().runCPM();
  w.S().setTaskProgress(id, 0.75);
  w.S().runCPM();
  eq('lopend: voorwaarde 75 % op een vrijdag van 6 uur', [w.taskOf(id).time.completion, !!w.taskOf(id).time.actualStart], [0.75, true]);
  const viaCell = weekContext({ 1: FULL, 2: FULL, 3: FULL, 4: FULL, 5: [420, 780] }, '2027-06-11', '2027-06-11T11:30');
  const cellId = viaCell.addDays('Afwerken', 1);
  viaCell.S().runCPM();
  viaCell.S().setTaskProgress(cellId, 0.75);
  viaCell.S().runCPM();

  w.S().setTasksDurationUnit([id], 'hours');
  const time = w.taskOf(id).time;
  eq('lopend: 1 dag op de vrijdag wordt 6 uur, voortgang blijft 75 % en de rest 1,5 uur',
    [time.durationUnit, time.durationMinutes, time.completion, time.remainingMinutes, time.actualFinish ?? null],
    ['hours', 360, 0.75, 90, null]);
  w.S().runCPM();
  eq('lopend: na F5 nog niet voltooid', [w.taskOf(id).time.completion, w.taskOf(id).time.actualFinish ?? null, w.taskOf(id).status], [0.75, null, 'STARTED']);
  w.S().setTasksDurationUnit([id], 'days');
  eq('lopend: terug naar 1 dag met 75 %', [w.taskOf(id).time.durationUnit, w.taskOf(id).time.scheduleDuration, w.taskOf(id).time.completion], ['days', 1, 0.75]);

  const cell = { kind: 'cell-edit', taskId: cellId, columnId: 'task.time.durationUnit', route: 'task-schedule', value: 'hours' } as unknown as CellEditIntent;
  const res = viaCell.S().runGridMutation([cell]);
  const cellTime = viaCell.taskOf(cellId).time;
  eq('lopend via de tabelcel: dezelfde omzetting',
    [res.ok, cellTime.durationMinutes, cellTime.completion, cellTime.remainingMinutes, cellTime.actualFinish ?? null], [true, 360, 0.75, 90, null]);
}

{
  const short: [number, number] = [420, 600];
  const w = weekContext({ 1: FULL, 2: FULL, 3: FULL, 4: short, 5: short }, '2027-06-10');
  const id = w.addDays('Gevel', 2);
  w.S().runCPM();
  eq('onderbreking: voorwaarde', w.S().setTaskSplits(id, [{ kind: 'work', minutes: 480 }, { kind: 'gap', minutes: 480, source: 'user' }, { kind: 'work', minutes: 480 }]), null);
  w.S().runCPM();
  const finish = w.taskOf(id).time.earlyFinish;
  w.S().setTasksDurationUnit([id], 'hours');
  eq('onderbreking: do 3 u werk, vr 3 u pauze, ma 8 u werk',
    [w.taskOf(id).time.durationMinutes, w.taskOf(id).splitGaps?.map(g => [g.afterMinutes, g.gapMinutes, g.source])],
    [660, [[180, 180, 'user']]]);
  w.S().runCPM();
  eq('onderbreking: het einde blijft maandag', w.taskOf(id).time.earlyFinish, finish);
  w.S().setTasksDurationUnit([id], 'days');
  eq('onderbreking: terug naar dagen', [w.taskOf(id).time.scheduleDuration, w.taskOf(id).splitGaps?.map(g => [g.afterMinutes, g.gapMinutes])], [2, [[480, 480]]]);
}

{
  const friday: [number, number] = [420, 720];
  const stale = weekContext({ 1: FULL, 2: FULL, 3: FULL, 4: FULL, 5: friday }, '2027-06-10');
  const fresh = weekContext({ 1: FULL, 2: FULL, 3: FULL, 4: FULL, 5: friday }, '2027-06-10');
  const moveToFriday = (w: ReturnType<typeof weekContext>, id: string) => {
    const cell = { kind: 'cell-edit', taskId: id, columnId: 'task.time.start', route: 'task-schedule', value: '2027-06-11' } as unknown as CellEditIntent;
    return w.S().runGridMutation([cell]).ok;
  };
  const a = stale.addDays('Stort', 1);
  stale.S().runCPM();
  const b = fresh.addDays('Stort', 1);
  fresh.S().runCPM();
  eq('verouderd: voorwaarde start naar vrijdag', [moveToFriday(stale, a), moveToFriday(fresh, b)], [true, true]);
  fresh.S().runCPM();
  eq('verouderd: voorwaarde getoonde start nog donderdag, na F5 vrijdag',
    [stale.S().scheduleStale, stale.taskOf(a).time.earlyStart?.slice(0, 10), fresh.taskOf(b).time.earlyStart?.slice(0, 10)],
    [true, '2027-06-10', '2027-06-11']);
  stale.S().setTasksDurationUnit([a], 'hours');
  fresh.S().setTasksDurationUnit([b], 'hours');
  eq('verouderd: rekent met de plek na F5, 5 uur op vrijdag',
    [stale.taskOf(a).time.durationMinutes, fresh.taskOf(b).time.durationMinutes], [300, 300]);
}

{
  const w = weekContext({ 1: SHORT, 2: FULL, 3: FULL, 4: SHORT, 5: FULL }, '2027-06-10', '2027-06-14T07:00');
  const id = w.addDays('Hervat', 2);
  w.S().runCPM();
  w.S().setTaskProgress(id, 0.5);
  w.S().runCPM();
  const finishBefore = w.taskOf(id).time.earlyFinish;
  eq('hervat: voorwaarde do gedaan, de rest maandag 07:00 tot 10:00',
    [w.taskOf(id).time.completion, w.taskOf(id).time.actualStart?.slice(0, 10), finishBefore], [0.5, '2027-06-10', '2027-06-14T10:00']);
  w.S().setTasksDurationUnit([id], 'hours');
  eq('hervat: 3 uur gedaan op donderdag en 3 uur rest op maandag, niet 8 uur van vrijdag',
    hoursOf(w.taskOf(id)), ['hours', 360, 0.5, 180, null]);
  w.S().runCPM();
  eq('hervat: het einde blijft maandag 10:00', w.taskOf(id).time.earlyFinish, finishBefore);
  eq('hervat: na opslaan en heropenen dezelfde uren', hoursOf(reopened(w, 'Hervat')), ['hours', 360, 0.5, 180, null]);
}

{
  const w = weekContext({ 1: FULL, 2: FULL, 3: FULL, 4: FULL, 5: [420, 780] }, '2027-06-11', '2027-06-11T11:30');
  const id = w.addDays('Afwerken', 1);
  w.S().runCPM();
  w.S().setTaskProgress(id, 0.75);
  w.S().runCPM();
  const steps = w.S().historyEvents.length;
  eq('Taak bewerken lopend: opslaan lukt', saveViaTaskDialog(w, id, 'hours'), true);
  eq('Taak bewerken lopend: 6 uur, 75 % en 1,5 uur rest, geen werkelijk einde', hoursOf(w.taskOf(id)), ['hours', 360, 0.75, 90, null]);
  eq('Taak bewerken lopend: één ongedaan-stap', w.S().historyEvents.length - steps, 1);
  w.S().runCPM();
  eq('Taak bewerken lopend: na F5 nog bezig', [w.taskOf(id).time.completion, w.taskOf(id).time.actualFinish ?? null], [0.75, null]);
  eq('Taak bewerken lopend: na heropenen gelijk', hoursOf(reopened(w, 'Afwerken')), ['hours', 360, 0.75, 90, null]);
}

{
  const w = weekContext({ 1: FULL, 2: FULL, 3: FULL, 4: SHORT, 5: SHORT }, '2027-06-10');
  const id = w.addDays('Gevel', 2);
  w.S().runCPM();
  w.S().setTaskSplits(id, [{ kind: 'work', minutes: 480 }, { kind: 'gap', minutes: 480, source: 'user' }, { kind: 'work', minutes: 480 }]);
  w.S().runCPM();
  const finishBefore = w.taskOf(id).time.earlyFinish;
  eq('Taak bewerken onderbreking: opslaan lukt', saveViaTaskDialog(w, id, 'hours'), true);
  const gaps = (task: Task) => task.splitGaps?.map(g => [g.afterMinutes, g.gapMinutes]);
  eq('Taak bewerken onderbreking: 11 uur met de pauze op vrijdag', [w.taskOf(id).time.durationMinutes, gaps(w.taskOf(id))], [660, [[180, 180]]]);
  w.S().runCPM();
  eq('Taak bewerken onderbreking: het einde blijft maandag 15:00', [w.taskOf(id).time.earlyFinish, finishBefore], [finishBefore, '2027-06-14T15:00']);
  const back = reopened(w, 'Gevel');
  eq('Taak bewerken onderbreking: na heropenen gelijk', [back.time.durationMinutes, gaps(back)], [660, [[180, 180]]]);
}

{
  const w = weekContext({ 1: FULL, 2: FULL, 3: FULL, 4: SHORT, 5: SHORT }, '2027-06-10');
  const id = w.addDays('Gevel', 2);
  w.S().runCPM();
  w.S().setTaskSplits(id, [{ kind: 'work', minutes: 480 }, { kind: 'gap', minutes: 480, source: 'user' }, { kind: 'work', minutes: 480 }]);
  const crew = w.S().addResource({ name: 'Ploeg', type: 'LABOR', description: '', maxUnits: 2 });
  w.S().assignResource(id, crew, 1);
  const assignment = () => w.S().assignments.find(a => a.taskId === id)!;
  w.S().setAssignmentContour(assignment().id, workDaySlotsToPeriods([480, 240], w.taskOf(id).splitGaps, 480));
  w.S().runCPM();
  const finishBefore = w.taskOf(id).time.earlyFinish;
  const periods = (task: Task) => task.timephasedContours?.[0]?.periods.map(p => [p.afterMinutes, p.minutes, p.workMinutes]);
  const workOf = (task: Task) => task.timephasedContours?.[0]?.periods.reduce((sum, p) => sum + p.workMinutes, 0);
  eq('contour: voorwaarde 1 inzet op donderdag en een halve op maandag, 12 uur',
    [periods(w.taskOf(id)), workOf(w.taskOf(id))], [[[0, 480, 480], [960, 480, 240]], 720]);
  const workBefore = assignment().remainingWorkMinutes;
  w.S().setTasksDurationUnit([id], 'hours');
  const after = w.taskOf(id);
  eq('contour: de pauze één keer omgezet, 3 uur na 3 uur werk', after.splitGaps?.map(g => [g.afterMinutes, g.gapMinutes]), [[180, 180]]);
  eq('contour: de periodes op dezelfde dagen, het werk blijft 12 uur',
    [periods(after), workOf(after)], [[[0, 180, 480], [360, 480, 240]], 720]);
  eq('contour: het werk van de toewijzing blijft', assignment().remainingWorkMinutes, workBefore);
  w.S().runCPM();
  eq('contour: het einde blijft maandag 15:00', [w.taskOf(id).time.earlyFinish, finishBefore], [finishBefore, '2027-06-14T15:00']);
  const back = reopened(w, 'Gevel');
  eq('contour: na heropenen dezelfde pauze en hetzelfde werk',
    [back.splitGaps?.map(g => [g.afterMinutes, g.gapMinutes]), workOf(back)], [[[180, 180]], 720]);
}

{
  const w = weekContext({ 1: FULL, 2: FULL, 3: FULL, 4: FULL, 5: FULL }, '2027-06-07', '2027-06-09T12:00');
  const id = w.addDays('Uitharden', 1);
  w.S().updateTask(id, { time: { ...w.taskOf(id).time, durationType: 'ELAPSEDTIME', durationUnit: 'hours', durationMinutes: 48 * 60, scheduleDuration: 6 } });
  w.S().runCPM();
  w.S().setTaskProgress(id, 0.5);
  w.S().runCPM();
  const finishBefore = w.taskOf(id).time.earlyFinish;
  eq('kalendertijd: voorwaarde 48 uur, 50 %, einde donderdag', [w.taskOf(id).time.remainingMinutes, finishBefore?.slice(0, 10)], [24 * 60, '2027-06-10']);
  w.S().setTasksDurationUnit([id], 'days');
  const time = w.taskOf(id).time;
  eq('kalendertijd: 2 dagen met 1 dag rest, geen restminuten uit de urenstand',
    [time.durationUnit, time.scheduleDuration, time.completion, time.remainingTime, time.remainingMinutes ?? null], ['days', 2, 0.5, 1, null]);
  w.S().runCPM();
  eq('kalendertijd: het einde blijft donderdag', w.taskOf(id).time.earlyFinish, finishBefore);
  const back = reopened(w, 'Uitharden');
  eq('kalendertijd: na heropenen dezelfde rest',
    [back.time.durationUnit, back.time.scheduleDuration, back.time.remainingTime, back.time.remainingMinutes ?? null], ['days', 2, 1, null]);
}

{
  const w = weekContext({ 1: FULL, 2: FULL, 3: FULL, 4: FULL, 5: FULL }, '2027-06-10', '2027-06-10T13:00');
  const id = w.addDays('Schilderen', 1);
  w.S().runCPM();
  w.S().setTaskProgress(id, 0.75);
  w.S().runCPM();
  const morning = w.S().addCalendar({
    ...w.S().calendar, name: 'Ochtend', hoursPerDay: 5, workDays: [1, 2, 3, 4, 5],
    workTime: { byWeekday: { 1: [{ start: 420, end: 720 }], 2: [{ start: 420, end: 720 }], 3: [{ start: 420, end: 720 }], 4: [{ start: 420, end: 720 }], 5: [{ start: 420, end: 720 }], 6: [], 7: [] } },
  });
  eq('Taak bewerken kalender en eenheid: opslaan lukt', saveViaTaskDialog(w, id, 'hours', morning), true);
  const task = w.taskOf(id);
  eq('Taak bewerken kalender en eenheid: beide opgeslagen, 5 uur en 75 % zoals getoond',
    [task.calendarId === morning, task.time.durationUnit, task.time.durationMinutes, task.time.completion], [true, 'hours', 300, 0.75]);
}

{
  const w = weekContext({ 1: FULL, 2: FULL, 3: FULL, 4: FULL, 5: FULL }, '2027-06-10');
  const id = w.addDays('Drogen', 1);
  w.S().runCPM();
  const cell = (columnId: string, value: string) => ({ kind: 'cell-edit', taskId: id, columnId, route: 'task-schedule', value }) as unknown as CellEditIntent;
  const res = w.S().runGridMutation([cell('task.time.durationType', 'ELAPSEDTIME'), cell('task.time.durationUnit', 'hours')]);
  const time = w.taskOf(id).time;
  eq('rij met duursoort en eenheid: eerst kalendertijd, dan 24 klokuren',
    [res.ok, time.durationType, time.durationUnit, time.durationMinutes], [true, 'ELAPSEDTIME', 'hours', 24 * 60]);
  w.S().runCPM();
  eq('rij met duursoort en eenheid: einde de volgende dag 07:00', w.taskOf(id).time.earlyFinish, '2027-06-11T07:00');
  eq('rij met duursoort en eenheid: na heropenen 24 uur', reopened(w, 'Drogen').time.durationMinutes, 24 * 60);
}

{
  const row = (withUnit: boolean) => {
    const w = weekContext({ 1: FULL, 2: FULL, 3: FULL, 4: FULL, 5: FULL }, '2027-06-07');
    const id = w.addDays('Stelwerk', 5);
    w.S().runCPM();
    const cell = (columnId: string, value: string) => ({ kind: 'cell-edit', taskId: id, columnId, route: 'task-schedule', value }) as unknown as CellEditIntent;
    const edits = [cell('task.time.start', '2027-06-08'), ...(withUnit ? [cell('task.time.durationUnit', 'hours')] : []), cell('task.time.finish', '2027-06-10')];
    const res = w.S().runGridMutation(edits);
    w.S().runCPM();
    const time = w.taskOf(id).time;
    return { ok: res.ok, unit: time.durationUnit, minutes: time.durationMinutes, days: time.scheduleDuration, start: time.earlyStart, finish: time.earlyFinish };
  };
  const days = row(false);
  const hours = row(true);
  eq('rij met begin, eenheid en einde: zonder eenheid drie dagen van dinsdag tot donderdag',
    [days.ok, days.days, days.start?.slice(0, 10), days.finish?.slice(0, 10)], [true, 3, '2027-06-08', '2027-06-10']);
  eq('rij met begin, eenheid en einde: het einde telt vanaf het geplakte begin, ook met de eenheid ertussen',
    [hours.ok, hours.unit, hours.minutes, hours.start, hours.finish], [true, 'hours', 3 * 480, days.start, days.finish]);
}

finish('check-duureenheid-omzetten');
