import './domStub';
import { createAppStoreContext } from '@/state/appStore';
import { builtInProfile } from '@/engine/scheduler/conventions/registry';
import type { BuiltInProfileId } from '@/types/project';
import type { Task } from '@/types/task';
import { createCheckKit } from './checkKit';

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

finish('check-duureenheid-omzetten');
