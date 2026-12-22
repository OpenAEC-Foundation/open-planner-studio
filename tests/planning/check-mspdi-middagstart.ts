import { createCheckKit } from './checkKit';
import { installDOMParser } from './xmldom-shim';
import { SUBSET_FIXTURES, anchors, assignment, assignments, snapshotMspdi, timephased, wrap } from './mspdiHandmatigFixtures';
import { createAppStoreContext, type AppState } from '@/state/appStore';
import { parseOpenedFile } from '@/services/formatRegistry';
import { activeImportResult } from '@/services/importTypes';
import { writeMSPDI, writeMSPDIWithReport } from '@/services/msproject/mspdiWriter';
import { absoluteItemsToContourPeriods, contourPeriodsToDayItems, type AbsoluteWorkItem } from '@/services/contourIo';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { calendarForEngine } from '@/utils/effectiveWorkTime';
import { makeBands } from '@/utils/effectiveWorkTime';
import { createDefaultTaskTime } from '@/utils/taskDefaults';
import type { WorkCalendar } from '@/types/calendar';
import type { Resource, ResourceAssignment } from '@/types/resource';
import type { Task, TaskTime, TimephasedContourPeriod } from '@/types/task';

installDOMParser();
const { eq, finish } = createCheckKit();

const task = (name: string, start: string, finish: string, duration: string, extra = '') =>
  `<Task><UID>1</UID><ID>1</ID><Name>${name}</Name>
  <OutlineLevel>1</OutlineLevel><Start>${start}</Start><Finish>${finish}</Finish>
  <Duration>${duration}</Duration>${extra}</Task>`;

const STARTED_AFTERNOON = wrap(
  task('Middag gestart', '2026-03-02T13:00:00', '2026-03-03T16:00:00', 'PT11H0M0S',
    '<ActualStart>2026-03-02T13:00:00</ActualStart><PercentComplete>27</PercentComplete>'),
  assignments(assignment(1, 1, 'PT3H0M0S', 'PT8H0M0S',
    `${timephased(2, '2026-03-02', '13:00', '16:00', 'PT3H0M0S')}${timephased(1, '2026-03-03')}`)),
  '2026-03-02T16:00:00',
);

const SPLIT_AFTERNOON = wrap(
  task('Middag met onderbreking', '2026-03-09T13:00:00', '2026-03-11T16:00:00', 'PT11H0M0S',
    anchors('2026-03-09T13:00:00', '2026-03-11T16:00:00')),
  assignments(assignment(1, 1, 'PT0H0M0S', 'PT11H0M0S',
    `${timephased(1, '2026-03-09', '13:00', '16:00', 'PT3H0M0S')}${timephased(1, '2026-03-11')}`)),
);

const WEEKDAYS = [1, 2, 3, 4, 5];
const calendarWith = (byWeekday: WorkCalendar['workTime'], start: number, end: number): WorkCalendar => ({
  id: 'c', name: 'c', description: '', workDays: WEEKDAYS, workStartHour: start, workEndHour: end, hoursPerDay: 8,
  holidays: [], workTime: byWeekday,
});
const DAY_SHIFT = calendarWith(makeBands(WEEKDAYS, [{ start: 480, end: 960 }]), 8, 16);
const SHORT_TUESDAY = calendarWith({
  byWeekday: { ...makeBands(WEEKDAYS, [{ start: 480, end: 960 }]).byWeekday, 2: [{ start: 480, end: 720 }] },
}, 8, 16);
const NIGHT_SHIFT = calendarWith(makeBands(WEEKDAYS, [{ start: 1320, end: 1800 }]), 22, 6);
const ONE_WEEK_ONLY: WorkCalendar = {
  ...DAY_SHIFT,
  workDays: [],
  workTime: undefined,
  boundedWorkingTimes: [{
    name: 'Alleen deze drie dagen', startDate: '2026-03-02', endDate: '2026-03-04', weekdays: WEEKDAYS,
    bands: [{ start: 480, end: 960 }],
  }],
};
const RESOURCE: Resource = { id: 'r', name: 'Timmerman', description: '', type: 'LABOR', maxUnits: 1 };
const ASSIGNMENT: ResourceAssignment = { id: 'a', taskId: 't', resourceId: 'r', unitsPerDay: 1 };
const remaining = (afterMinutes: number, minutes: number, workMinutes: number): TimephasedContourPeriod =>
  ({ afterMinutes, minutes, workMinutes, kind: 'remaining' });
const contourRows = (periods: readonly TimephasedContourPeriod[] | undefined) =>
  (periods ?? []).map(p => [p.afterMinutes, p.minutes, p.kind, p.workMinutes]);

function timeOf(unit: 'days' | 'hours', amount: number, start: string, finish: string): TaskTime {
  return {
    ...createDefaultTaskTime(start.slice(0, 10), amount, unit),
    scheduleStart: start, scheduleFinish: finish, earlyStart: start, earlyFinish: finish, lateStart: start, lateFinish: finish,
  };
}

function storeWith(calendar: WorkCalendar, time: TaskTime, periods: TimephasedContourPeriod[], extra: Partial<Task> = {}): () => AppState {
  const { store } = createAppStoreContext();
  const task = {
    id: 't', name: 'Taak', description: '', wbsCode: '1', taskType: 'CONSTRUCTION', status: 'NOT_STARTED',
    isMilestone: false, priority: 500, parentId: null, childIds: [], resourceIds: ['r'], time,
    timephasedContours: [{ resourceUid: null, resourceId: 'r', periods }], ...extra,
  } as Task;
  store.setState({
    calendar, calendars: [], tasks: [task], resources: [{ ...RESOURCE }], assignments: [{ ...ASSIGNMENT }], sequences: [],
    project: { ...store.getState().project, startDate: '2026-03-02' },
  });
  return store.getState;
}

function loadOf(S: () => AppState): Record<string, number> {
  S().recomputeResourceLoad();
  const id = S().resources[0]?.id ?? '';
  const units = S().resourceLoadResult?.load[id] ?? {};
  return Object.fromEntries(Object.entries(units).filter(([, u]) => u > 0)
    .map(([iso, u]) => [iso, Math.round(u * S().calendar.hoursPerDay * 100) / 100]));
}

const timephasedRows = (xml: string) =>
  [...xml.matchAll(/<TimephasedData>\s*<Type>(\d)<\/Type>[\s\S]*?<Start>([^<]*)<\/Start>\s*<Finish>([^<]*)<\/Finish>[\s\S]*?<Value>([^<]*)<\/Value>/g)]
    .map(m => [m[2], m[3], m[1] === '2' ? 'actual' : 'remaining', m[4]]);

const exportXml = (S: () => AppState) =>
  writeMSPDI(S().project, S().calendar, S().tasks, S().sequences, S().resources, S().assignments, S().calendars);
const report = (S: () => AppState) =>
  writeMSPDIWithReport(S().project, S().calendar, S().tasks, S().sequences, S().resources, S().assignments, S().calendars);

async function open(xml: string) {
  const parsed = await parseOpenedFile({ name: 'terug.xml', text: xml });
  const { store } = createAppStoreContext();
  store.getState().applyOpenedImport(parsed, { filePath: null, recompute: false, fit: false, linkedOpen: true });
  return {
    S: store.getState,
    reopened: contourRows(activeImportResult(parsed).tasks[0]?.timephasedContours?.[0]?.periods),
    load: loadOf(store.getState),
  };
}

async function exportAndReopen(S: () => AppState) {
  const xml = exportXml(S);
  const back = await open(xml);
  return { exported: timephasedRows(xml), reopened: back.reopened, load: back.load };
}

function countingEngine(calendar: WorkCalendar): { engine: CalendarEngine; calls: () => number } {
  let calls = 0;
  const engine = new Proxy(new CalendarEngine(calendarForEngine(calendar)), {
    get(target, key, receiver) {
      const value: unknown = Reflect.get(target, key, receiver);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => { calls++; return (value as (...a: unknown[]) => unknown).apply(receiver, args); };
    },
  });
  return { engine, calls: () => calls };
}

const HOUR_TASK = { time: { durationUnit: 'hours' as const, durationType: 'WORKTIME' as const } };
const DAY_TASK = { time: { durationUnit: 'days' as const, durationType: 'WORKTIME' as const } };
const OPS_MEASURE = { workdayDurationMeasure: true };
const MONDAY = new Date('2026-03-02T08:00:00Z');

function exportCalls(days: number, task: typeof HOUR_TASK | typeof DAY_TASK): number {
  const { engine, calls } = countingEngine(DAY_SHIFT);
  const periods = Array.from({ length: days }, (_, k) => remaining(k * 480, 480, 240));
  const unit = task.time.durationUnit;
  const placed = { time: timeOf(unit, unit === 'hours' ? days * 8 : days, '2026-03-02T08:00', '2026-03-02T08:00') };
  const out = contourPeriodsToDayItems({ engine, task: placed, taskStart: MONDAY, options: OPS_MEASURE }, DAY_SHIFT, periods);
  return out.items.length === days && !out.lostWork ? calls() : -1;
}

function importCalls(days: number, task: typeof HOUR_TASK | typeof DAY_TASK): number {
  const { engine, calls } = countingEngine(DAY_SHIFT);
  const plain = new CalendarEngine(calendarForEngine(DAY_SHIFT));
  const items: AbsoluteWorkItem[] = [];
  for (let day = new Date('2026-03-02T00:00:00Z'); items.length < days; day = new Date(day.getTime() + 86_400_000)) {
    if (!plain.isWorkDay(day)) continue;
    items.push({ start: new Date(day.getTime() + 8 * 3_600_000), finish: new Date(day.getTime() + 16 * 3_600_000), workMinutes: 240, kind: 'remaining' });
  }
  const periods = absoluteItemsToContourPeriods({ engine, task, taskStart: MONDAY, options: OPS_MEASURE }, items);
  return periods.length === days ? calls() : -1;
}

async function main(): Promise<void> {
  const started = await snapshotMspdi(STARTED_AFTERNOON);
  eq('1a gestart om 13:00: de export houdt het werk op de dagen van de belasting, binnen de plaatsing (tot 15:02)', started.exported, [[
    ['2026-03-02T13:00:00', '2026-03-02T16:00:00', 'actual', 'PT3H0M0S'],
    ['2026-03-03T07:00:00', '2026-03-03T15:02:00', 'remaining', 'PT8H0M0S'],
  ]]);
  eq('1b heropend: hetzelfde werk per dag', started.reopened['Middag gestart'],
    [[0, 180, 'actual', 180], [180, 482, 'remaining', 480]]);
  eq('1c belasting op de dagen uit het bestand', started.load, { '2026-03-02': 3, '2026-03-03': 8 });

  const manual = await snapshotMspdi(SUBSET_FIXTURES.afternoon);
  eq('2a handmatig om 13:00: de export houdt het werk op de dagen uit het bestand', manual.exported, [[
    ['2026-03-09T13:00:00', '2026-03-09T16:00:00', 'remaining', 'PT3H0M0S'],
    ['2026-03-10T07:00:00', '2026-03-10T16:00:00', 'remaining', 'PT8H0M0S'],
  ]]);
  eq('2b heropend: dezelfde perioden', manual.reopened.Middag, manual.read.Middag.contour);

  const split = await snapshotMspdi(SPLIT_AFTERNOON);
  eq('3a onderbreking na een middagstart: geen werk op de dag ertussen', split.exported, [[
    ['2026-03-09T13:00:00', '2026-03-09T16:00:00', 'remaining', 'PT3H0M0S'],
    ['2026-03-11T07:00:00', '2026-03-11T16:00:00', 'remaining', 'PT8H0M0S'],
  ]]);
  eq('3b heropend: dezelfde perioden', split.reopened['Middag met onderbreking'], split.read['Middag met onderbreking'].contour);

  const shortTuesday = storeWith(SHORT_TUESDAY, timeOf('days', 3, '2026-03-02T08:00', '2026-03-04T16:00'),
    [remaining(0, 480, 240), remaining(480, 480, 240), remaining(960, 480, 0)]);
  const shortLoad = loadOf(shortTuesday);
  eq('4a korte dinsdag in de dagenmaat: de urenverdeling boekt 4 en 4 uur', shortLoad, { '2026-03-02': 4, '2026-03-03': 4 });
  const short = await exportAndReopen(shortTuesday);
  eq('4b de export houdt dinsdag op dinsdag, ook met een dag zonder werk erna', short.exported, [
    ['2026-03-02T08:00:00', '2026-03-02T16:00:00', 'remaining', 'PT4H0M0S'],
    ['2026-03-03T08:00:00', '2026-03-03T12:00:00', 'remaining', 'PT4H0M0S'],
  ]);
  eq('4c heropend: dezelfde belasting', short.load, shortLoad);

  const night = await exportAndReopen(storeWith(NIGHT_SHIFT, timeOf('hours', 4, '2026-03-03T02:00', '2026-03-03T06:00'),
    [remaining(0, 240, 240)]));
  eq('5a start na middernacht in een nachtdienst: het werk staat in die dienst', night.exported, [
    ['2026-03-03T02:00:00', '2026-03-03T06:00:00', 'remaining', 'PT4H0M0S'],
  ]);
  eq('5b heropend: begint op het begin van de taak', night.reopened, [[0, 240, 'remaining', 240]]);

  const zeroRun = await exportAndReopen(storeWith(DAY_SHIFT, timeOf('hours', 4, '2026-03-02T08:00', '2026-03-02T12:00'),
    [remaining(0, 60, 60), remaining(60, 60, 0), remaining(120, 120, 120)]));
  eq('6a een stuk zonder werk binnen een dag blijft apart', zeroRun.exported, [
    ['2026-03-02T08:00:00', '2026-03-02T09:00:00', 'remaining', 'PT1H0M0S'],
    ['2026-03-02T09:00:00', '2026-03-02T10:00:00', 'remaining', 'PT0H0M0S'],
    ['2026-03-02T10:00:00', '2026-03-02T12:00:00', 'remaining', 'PT2H0M0S'],
  ]);
  eq('6b heropend: dezelfde perioden', zeroRun.reopened,
    [[0, 60, 'remaining', 60], [60, 60, 'remaining', 0], [120, 120, 'remaining', 120]]);

  const seconds = await exportAndReopen(storeWith(DAY_SHIFT, timeOf('hours', 1, '2026-03-02T08:00', '2026-03-02T09:00'),
    [remaining(0, 0.5, 0.5), remaining(30, 30, 30)]));
  eq('7a een periode korter dan een minuut: grenzen op de seconde', seconds.exported, [
    ['2026-03-02T08:00:00', '2026-03-02T08:00:30', 'remaining', 'PT0H0M30S'],
    ['2026-03-02T08:30:00', '2026-03-02T09:00:00', 'remaining', 'PT0H30M0S'],
  ]);
  eq('7b heropend: de korte periode blijft', seconds.reopened, [[0, 0.5, 'remaining', 0.5], [30, 30, 'remaining', 30]]);

  const older = storeWith(SHORT_TUESDAY, timeOf('days', 3, '2026-03-02T08:00', '2026-03-04T16:00'),
    [remaining(0, 480, 240), remaining(480, 480, 240), remaining(960, 480, 120)]);
  const OLDER_ROWS = [
    ['2026-03-02T08:00:00', '2026-03-02T16:00:00', 'remaining', 'PT4H0M0S'],
    ['2026-03-03T08:00:00', '2026-03-03T12:00:00', 'remaining', 'PT4H0M0S'],
    ['2026-03-04T08:00:00', '2026-03-04T16:00:00', 'remaining', 'PT2H0M0S'],
  ];
  const OLDER_LOAD = { '2026-03-02': 4, '2026-03-03': 4, '2026-03-04': 2 };
  eq('8a korte dinsdag met werk op woensdag: de urenverdeling boekt 4, 4 en 2 uur', loadOf(older), OLDER_LOAD);
  let xml = exportXml(older);
  eq('8b de export schrijft de records van de uitgebrachte writer', timephasedRows(xml), OLDER_ROWS);
  for (const round of [1, 2, 3]) {
    const opened = await open(xml);
    eq(`8c openen ronde ${round}: dezelfde perioden als de urenverdeling`, opened.reopened,
      [[0, 480, 'remaining', 240], [480, 480, 'remaining', 240], [960, 480, 'remaining', 120]]);
    eq(`8d openen ronde ${round}: de belasting is 4, 4 en 2 uur`, opened.load, OLDER_LOAD);
    xml = exportXml(opened.S);
    eq(`8e opnieuw exporteren ronde ${round}: dezelfde records`, timephasedRows(xml), OLDER_ROWS);
  }

  const daySeconds = await exportAndReopen(storeWith(DAY_SHIFT, timeOf('days', 1, '2026-03-02T08:00', '2026-03-02T16:00'),
    [remaining(0, 0.25, 0.25)]));
  eq('9a dagenmaat, 15 seconden werk: grenzen op de seconde', daySeconds.exported, [
    ['2026-03-02T08:00:00', '2026-03-02T08:00:15', 'remaining', 'PT0H0M15S'],
  ]);
  eq('9b heropend: het werk blijft', daySeconds.reopened, [[0, 0.25, 'remaining', 0.25]]);

  const finite = storeWith(ONE_WEEK_ONLY, timeOf('days', 3, '2026-03-02T08:00', '2026-03-04T16:00'),
    [remaining(0, 480, 240), remaining(480, 480, 240), remaining(960, 480, 240)]);
  const FINITE_LOAD = { '2026-03-02': 4, '2026-03-03': 4, '2026-03-04': 4 };
  eq('11a eindige kalender, dagenmaat: de urenverdeling boekt 4 uur op elk van de drie dagen', loadOf(finite), FINITE_LOAD);
  const finiteRound = await exportAndReopen(finite);
  eq('11b de export schrijft een record per dag, ook zonder werkdag na de taak', finiteRound.exported, [
    ['2026-03-02T08:00:00', '2026-03-02T16:00:00', 'remaining', 'PT4H0M0S'],
    ['2026-03-03T08:00:00', '2026-03-03T16:00:00', 'remaining', 'PT4H0M0S'],
    ['2026-03-04T08:00:00', '2026-03-04T16:00:00', 'remaining', 'PT4H0M0S'],
  ]);
  eq('11c heropend: dezelfde belasting', finiteRound.load, FINITE_LOAD);
  eq('11d alles past op de dagen van de taak: geen verlies gemeld', report(finite).contourWorkLost, 0);
  const overflowing = storeWith(ONE_WEEK_ONLY, timeOf('days', 3, '2026-03-02T08:00', '2026-03-04T16:00'),
    [remaining(0, 480, 240), remaining(480, 480, 240), remaining(960, 480, 240), remaining(1440, 480, 240)]);
  const OVERFLOW_LOAD = { '2026-03-02': 4, '2026-03-03': 4, '2026-03-04': 8 };
  eq('11e werk na de laatste dag van de taak: de urenverdeling boekt het op de laatste dag', loadOf(overflowing), OVERFLOW_LOAD);
  const overflow = report(overflowing);
  eq('11f de export schrijft dat werk ook op de laatste dag, zonder verlies', [timephasedRows(overflow.xml), overflow.contourWorkLost], [[
    ['2026-03-02T08:00:00', '2026-03-02T16:00:00', 'remaining', 'PT4H0M0S'],
    ['2026-03-03T08:00:00', '2026-03-03T16:00:00', 'remaining', 'PT4H0M0S'],
    ['2026-03-04T08:00:00', '2026-03-04T16:00:00', 'remaining', 'PT8H0M0S'],
  ], 0]);
  eq('11g heropend: dezelfde belasting', (await open(overflow.xml)).load, OVERFLOW_LOAD);
  const unplaceable = storeWith(ONE_WEEK_ONLY, timeOf('days', 5, '2026-03-02T08:00', '2026-03-06T16:00'),
    [remaining(0, 2400, 1200)]);
  eq('11h een taak die niet op de kalender past: de urenverdeling boekt niets', loadOf(unplaceable), {});
  const lost = report(unplaceable);
  eq('11i de export schrijft geen records en meldt het verlies', [timephasedRows(lost.xml), lost.contourWorkLost], [[], 1]);

  const intoSplit = storeWith(DAY_SHIFT, timeOf('days', 3, '2026-03-02T08:00', '2026-03-05T16:00'),
    [remaining(0, 720, 600), remaining(1440, 480, 480)], { splitGaps: [{ afterMinutes: 480, gapMinutes: 480 }] });
  const SPLIT_LOAD = { '2026-03-02': 6.67, '2026-03-04': 3.33, '2026-03-05': 8 };
  eq('12a periode die in de onderbreking eindigt: de belasting boekt dat deel op de eerste werkdag erna', loadOf(intoSplit), SPLIT_LOAD);
  const intoSplitRound = report(intoSplit);
  eq('12b de export schrijft het op dezelfde dag als de belasting, zonder verlies', [timephasedRows(intoSplitRound.xml), intoSplitRound.contourWorkLost], [[
    ['2026-03-02T08:00:00', '2026-03-02T16:00:00', 'remaining', 'PT6H40M0S'],
    ['2026-03-02T16:00:00', '2026-03-04T08:00:00', 'remaining', 'PT0H0M0S'],
    ['2026-03-04T08:00:00', '2026-03-04T16:00:00', 'remaining', 'PT3H20M0S'],
    ['2026-03-05T08:00:00', '2026-03-05T16:00:00', 'remaining', 'PT8H0M0S'],
  ], 0]);
  eq('12c heropend: dezelfde belasting per dag', (await open(intoSplitRound.xml)).load, SPLIT_LOAD);

  const RECORDS = 200_000;
  const many: AbsoluteWorkItem[] = Array.from({ length: RECORDS }, (_, i) => {
    const day = Date.UTC(2026, 2, 2 + 7 * Math.floor(i / 72_000) + Math.floor((i % 72_000) / 14_400));
    const start = day + 8 * 3_600_000 + (i % 14_400) * 2_000;
    return { start: new Date(start), finish: new Date(start + 2_000), workMinutes: 1 / 30, kind: 'remaining' };
  });
  const manyPeriods = absoluteItemsToContourPeriods(
    { engine: new CalendarEngine(calendarForEngine(DAY_SHIFT)), task: HOUR_TASK, taskStart: MONDAY, options: OPS_MEASURE }, many);
  eq('12d een toewijzing met 200.000 records leest in zonder de argumentgrens van de runtime',
    [manyPeriods.length, Math.round(manyPeriods.reduce((sum, p) => sum + p.workMinutes, 0))], [RECORDS, Math.round(RECORDS / 30)]);

  for (const [name, task] of [['uren', HOUR_TASK], ['dagen', DAY_TASK]] as const) {
    const exp500 = exportCalls(500, task);
    const exp1000 = exportCalls(1000, task);
    eq(`10a export (${name}): 1000 dagen kost hoogstens 2,2 keer 500 dagen kalenderstappen`,
      [exp500 > 0, exp1000 > 0, exp1000 <= 2.2 * exp500], [true, true, true]);
    const imp500 = importCalls(500, task);
    const imp1000 = importCalls(1000, task);
    eq(`10b import (${name}): 1000 dagen kost hoogstens 2,2 keer 500 dagen kalenderstappen`,
      [imp500 > 0, imp1000 > 0, imp1000 <= 2.2 * imp500], [true, true, true]);
  }

  finish('mspdi-middagstart');
}

void main();
