import { createCheckKit } from './checkKit';
import { installDOMParser } from './xmldom-shim';
import { SUBSET_FIXTURES, anchors, assignment, assignments, snapshotMspdi, timephased, wrap } from './mspdiHandmatigFixtures';
import { createAppStoreContext, type AppState } from '@/state/appStore';
import { parseOpenedFile } from '@/services/formatRegistry';
import { activeImportResult } from '@/services/importTypes';
import { writeMSPDI } from '@/services/msproject/mspdiWriter';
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

function storeWith(calendar: WorkCalendar, time: TaskTime, periods: TimephasedContourPeriod[]): () => AppState {
  const { store } = createAppStoreContext();
  const task = {
    id: 't', name: 'Taak', description: '', wbsCode: '1', taskType: 'CONSTRUCTION', status: 'NOT_STARTED',
    isMilestone: false, priority: 500, parentId: null, childIds: [], resourceIds: ['r'], time,
    timephasedContours: [{ resourceUid: null, resourceId: 'r', periods }],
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

async function exportAndReopen(S: () => AppState) {
  const xml = writeMSPDI(S().project, S().calendar, S().tasks, S().sequences, S().resources, S().assignments, S().calendars);
  const parsed = await parseOpenedFile({ name: 'terug.xml', text: xml });
  const { store } = createAppStoreContext();
  store.getState().applyOpenedImport(parsed, { filePath: null, recompute: false, fit: false, linkedOpen: true });
  return {
    exported: timephasedRows(xml),
    reopened: contourRows(activeImportResult(parsed).tasks[0]?.timephasedContours?.[0]?.periods),
    load: loadOf(store.getState),
  };
}

async function main(): Promise<void> {
  const started = await snapshotMspdi(STARTED_AFTERNOON);
  eq('1a gestart om 13:00: de export houdt het werk op de dagen uit het bestand', started.exported, [[
    ['2026-03-02T13:00:00', '2026-03-02T16:00:00', 'actual', 'PT3H0M0S'],
    ['2026-03-03T07:00:00', '2026-03-03T16:00:00', 'remaining', 'PT8H0M0S'],
  ]]);
  eq('1b heropend: dezelfde perioden', started.reopened['Middag gestart'], started.read['Middag gestart'].contour);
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

  finish('mspdi-middagstart');
}

void main();
